---
number: 23
title: "Partitionnement et sharding"
goal: "Savoir comment on répartit les données sur plusieurs machines et ce que cela complique."
part: "II"
---

La réplication, vue au chapitre précédent, copie les mêmes données sur plusieurs machines. Le **partitionnement** fait l'inverse : il **découpe** les données pour que chaque morceau vive à un endroit différent. Quand le découpage se fait entre plusieurs serveurs, on parle de **sharding**, et chaque morceau est un **shard**. C'est la réponse aux volumes de données ou d'écritures que plus aucune machine ne peut absorber, mais c'est aussi l'une des décisions d'architecture les plus difficiles à défaire. Les deux techniques se combinent d'ailleurs presque toujours : chaque shard est lui-même répliqué pour rester disponible.

## Avant de sharder : les étapes intermédiaires

Le sharding a un coût de complexité très élevé, qui touche le code, l'exploitation et l'équipe. Avant d'y arriver, on épuise généralement les options plus simples :

1. **optimiser** : index, requêtes, cache. Une seule requête lente, un N+1 ou un index manquant peuvent faire croire que la base est saturée, alors qu'un plan d'exécution lu comme au chapitre 15 règle le problème ;
2. **grossir la machine** (scaling vertical) : un serveur moderne avec des centaines de gigaoctets de mémoire et des disques NVMe tient des téraoctets et des dizaines de milliers de transactions par seconde. C'est souvent moins cher que le temps d'ingénierie d'un sharding ;
3. **ajouter des répliques en lecture**, si la charge est surtout en lecture, en gérant le retard de réplication ;
4. **partitionner à l'intérieur d'une seule base**, pour rendre les très grosses tables plus maniables ;
5. **séparer par domaine** : mettre les données de facturation et celles du catalogue dans des bases différentes. On parle parfois de partitionnement fonctionnel. Il découle souvent naturellement d'un découpage en services ;
6. **archiver** : déplacer les données anciennes et rarement consultées vers un stockage moins coûteux.

Beaucoup d'applications n'ont jamais besoin d'aller plus loin. Le sharding se justifie quand le volume d'écritures, la taille des données ou les exigences de disponibilité géographique dépassent durablement ce qu'un seul primaire peut offrir.

## Le partitionnement dans une seule base

PostgreSQL et MySQL permettent de découper une table en **partitions** tout en continuant à l'interroger comme une seule table. L'application ne voit aucune différence ; le moteur aiguille chaque ligne vers la bonne partition. Le cas le plus courant est le découpage **par intervalle de dates** :

```sql
CREATE TABLE evenements (id bigint, cree_le timestamptz, ...)
  PARTITION BY RANGE (cree_le);

CREATE TABLE evenements_2026_10 PARTITION OF evenements
  FOR VALUES FROM ('2026-10-01') TO ('2026-11-01');
```

Les avantages sont immédiats. Une requête filtrée sur octobre ne lit que la partition d'octobre : c'est l'**élagage de partitions** (partition pruning), visible dans le plan d'exécution. Les index de chaque partition restent petits et tiennent mieux en mémoire. Et supprimer les données de plus de deux ans revient à détacher ou supprimer une partition entière, instantanément, au lieu d'un `DELETE` de millions de lignes qui gonfle le journal, sollicite la réplication et laisse des pages à nettoyer.

Il existe deux autres modes : le partitionnement **par liste** (une partition par pays ou par région) et **par hachage** (répartition uniforme sur un nombre fixe de partitions). Quelques contraintes accompagnent ces mécanismes. Les requêtes qui ne filtrent pas sur la clé de partitionnement parcourent toutes les partitions. Une contrainte d'unicité ou une clé primaire doit inclure la clé de partitionnement, puisque chaque partition ne vérifie l'unicité que chez elle. Enfin, les partitions futures doivent être créées à l'avance, généralement par une tâche planifiée ou une extension dédiée, sinon les insertions échouent le premier jour du mois.

## Le sharding : répartir entre machines

Avec le sharding, chaque shard est une base indépendante sur son propre serveur, avec ses propres ressources. Toute la question est de savoir **où va chaque donnée**, et comment le retrouver à la lecture. On choisit pour cela une **clé de partitionnement** (shard key), par exemple l'identifiant du client, et une méthode de répartition.

**Par intervalle** : les clients de A à F sur le shard 1, de G à M sur le shard 2, et ainsi de suite. Les requêtes par intervalle sont efficaces, puisque des clés voisines sont stockées ensemble, et l'on peut découper un intervalle trop gros en deux. Mais la répartition peut être très déséquilibrée : si la clé est une date ou un identifiant croissant, toutes les écritures du moment tombent sur le même shard, pendant que les autres se tournent les pouces.

**Par hachage** : on calcule un hash de la clé et on en déduit le shard. La répartition est uniforme, même avec des clés croissantes, mais les requêtes par intervalle doivent interroger tous les shards, puisque des clés voisines sont dispersées. Et la formule naïve `hash(clé) % nombre_de_shards` a un défaut majeur : en passant de 4 à 5 shards, le reste de la division change pour presque toutes les clés, et presque toutes les données doivent changer de place.

D'où deux techniques pour ajouter des machines sans tout déplacer :

- **beaucoup de partitions logiques** : on découpe dès le départ en, par exemple, 1 024 partitions logiques, réparties sur les serveurs. La correspondance entre clé et partition ne change jamais ; ajouter un serveur revient à lui transférer quelques partitions entières, et seule la table qui associe partitions et serveurs est modifiée ;
- **le hachage cohérent** (consistent hashing) : les serveurs et les clés sont placés sur un anneau de valeurs de hachage, et chaque clé appartient au premier serveur rencontré en tournant sur l'anneau. Ajouter un serveur ne déplace que les clés d'une petite portion de l'anneau. On place en général chaque serveur à plusieurs endroits de l'anneau, par des nœuds virtuels, pour lisser la répartition.

**Par annuaire** : une table de correspondance indique explicitement où se trouve chaque client. C'est le plus souple, puisqu'on peut déplacer un gros client sur un shard dédié ou rapprocher un client de sa région, mais l'annuaire devient un composant critique, à rendre rapide et hautement disponible.

```javascript
   requête (client 4817)
          │
          ▼
   routage : hash(4817) → partition 211 → shard B
          │
   ┌──────┼──────────┬──────────┐
   ▼      ▼          ▼          ▼
 shard A  shard B   shard C   shard D
```

Le routage lui-même peut se faire dans une bibliothèque de l'application, dans un proxy placé devant les bases (c'est le rôle de Vitess pour MySQL), ou dans la base elle-même quand elle est conçue pour être distribuée.

## Bien choisir la clé de partitionnement

La clé de partitionnement est la décision la plus importante, et elle est presque impossible à changer plus tard, puisque la changer revient à redistribuer toutes les données. Une bonne clé :

- **répartit la charge uniformément**, en volume de données comme en trafic, ce qui demande une grande variété de valeurs ;
- **regroupe ce qui est lu et écrit ensemble** : si la grande majorité des requêtes concernent un seul client, cas typique d'une application SaaS où chaque entreprise cliente est un **tenant**, partitionner par tenant garde toutes ses données sur le même shard. Ses requêtes, ses jointures et ses transactions restent alors locales ;
- **évite les points chauds** : une clé comme la date du jour, ou un tenant cent fois plus gros que les autres, concentre la charge sur un seul shard. Un compte de célébrité sur un réseau social est l'exemple classique de **clé chaude** (hot key). On y répond en isolant les gros tenants sur des shards dédiés, ou en ajoutant un suffixe aléatoire à la clé pour répartir ses écritures, au prix de lectures qui doivent rassembler les morceaux.

Les applications multi-tenant ont d'ailleurs trois modèles d'isolation, qui se combinent avec le sharding : toutes les données dans les mêmes tables avec une colonne `tenant_id`, le plus économique ; un schéma par tenant dans une même base ; ou une base par tenant, la plus isolée et la plus coûteuse à exploiter. Le premier modèle se shard naturellement par `tenant_id`.

## Ce que le sharding complique

Une fois les données dispersées, beaucoup de choses simples deviennent difficiles :

- **les requêtes sans clé de partitionnement** : chercher une commande par numéro alors qu'on a partitionné par client oblige à interroger **tous** les shards et à fusionner les résultats (scatter-gather). C'est lent, coûteux, et le shard le plus lent impose son temps de réponse à toute la requête. On ajoute parfois un **index global**, qui associe numéro de commande et client, mais il doit lui-même être maintenu à jour ;
- **les jointures entre shards** : impossibles en SQL classique, elles se font dans l'application, ou sont évitées en dupliquant les petites tables de référence (pays, catégories) sur chaque shard ;
- **les transactions entre shards** : une opération qui modifie deux clients situés sur deux shards n'est plus couverte par une transaction locale. Il faut une validation en deux phases, lente et fragile, ou une saga avec des actions de compensation, ou mieux, une conception qui l'évite. Ces mécanismes sont détaillés dans la partie consacrée aux systèmes distribués ;
- **l'unicité globale** : une contrainte `UNIQUE` ne vaut que dans un shard. Les identifiants doivent être générés sans collision : UUID, ou identifiants de type Snowflake, qui combinent horodatage, numéro de machine et compteur pour rester triables. Une adresse e-mail unique sur tout le système demande une table dédiée, elle-même partitionnée par adresse ;
- **les agrégations globales** : un chiffre d'affaires total ou un classement général doit être calculé sur chaque shard puis combiné, ou délégué à une base analytique alimentée par capture de changements ;
- **le rééquilibrage** : déplacer des données vers un nouveau shard pendant que l'application tourne, sans perte ni double écriture, demande de copier, de rattraper les modifications survenues pendant la copie, puis de basculer le routage au bon moment ;
- **l'exploitation** : sauvegardes, migrations de schéma, surveillance, montées de version, tout est multiplié par le nombre de shards, et une migration doit réussir partout.

## Les solutions qui le font pour nous

Plusieurs systèmes intègrent le sharding pour qu'il soit en grande partie transparent : Citus, extension de PostgreSQL, Vitess pour MySQL, né pour absorber la croissance de YouTube, MongoDB et Cassandra, qui répartissent nativement, et les bases distribuées comme CockroachDB, Spanner, YugabyteDB ou TiDB, qui découpent les données en plages, les répliquent et les déplacent automatiquement selon la charge. Elles offrent même des transactions entre shards, au prix d'une latence accrue.

Ces solutions retirent beaucoup de travail, mais pas la question centrale : **le choix de la clé** et la forme des requêtes restent déterminants pour les performances. Une requête qui traverse tous les shards reste coûteuse, même si la base la rend possible.

<aside class="key-takeaways">

On ne sharde qu'après avoir épuisé optimisation, machine plus puissante, répliques, partitionnement local et séparation par domaine. Le partitionnement par date dans une seule base apporte déjà élagage, petits index et purge instantanée. La clé de partitionnement doit répartir la charge, éviter les clés chaudes et garder ensemble ce qui est utilisé ensemble, souvent le tenant. Un découpage en nombreuses partitions logiques ou un hachage cohérent évitent de tout déplacer en ajoutant des machines. Le sharding complique tout ce qui traverse les shards : requêtes sans la clé, jointures, transactions, unicité et agrégations.

</aside>
