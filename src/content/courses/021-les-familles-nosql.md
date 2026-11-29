---
number: 21
title: "Les familles NoSQL"
goal: "Document, clé-valeur, colonnes, graphe : savoir quand chacune a du sens."
part: "II"
---

« NoSQL » est un mot mal choisi. Il ne désigne pas une technologie, mais un ensemble de bases très différentes, popularisées à la fin des années 2000 avec un point commun : s'écarter du modèle relationnel pour répondre à un besoin précis, souvent la répartition sur de nombreuses machines ou un modèle de données plus souple. On l'interprète aujourd'hui plutôt comme « Not only SQL ». Ce chapitre présente les quatre grandes familles, quelques bases spécialisées qui les complètent, et le raisonnement pour choisir.

## Ce que le relationnel fait bien, et ce qui a motivé NoSQL

Une base relationnelle offre beaucoup : un schéma qui protège les données, des contraintes, des jointures, des transactions ACID, et un langage de requête capable de répondre à des questions qu'on n'avait pas prévues. Ce dernier point est souvent sous-estimé : le modèle relationnel est **neutre vis-à-vis des requêtes**. On modélise les données d'après ce qu'elles sont, normalisées comme au chapitre 19, et on les interroge ensuite comme on veut. Une nouvelle question métier demande au pire un nouvel index, pas une refonte.

Les bases NoSQL sont nées de besoins que ce modèle servait mal à l'époque. Les grands services du web devaient répartir automatiquement des volumes énormes sur des centaines de serveurs bon marché, encaisser des écritures massives, rester disponibles même quand des machines tombaient, ou stocker des données dont la forme varie d'un enregistrement à l'autre. Les bases relationnelles d'alors étaient conçues pour un seul gros serveur, et les répartir demandait un sharding manuel, avec toutes les difficultés que décrira le chapitre 23.

En échange de la répartition et de la souplesse, les bases NoSQL renoncent souvent à une partie des garanties : jointures, transactions portant sur plusieurs enregistrements, schéma imposé, parfois cohérence immédiate des lectures. On a longtemps opposé les garanties **ACID** du relationnel à l'approche dite **BASE** (Basically Available, Soft state, Eventually consistent) de certaines bases réparties, qui privilégient la disponibilité et acceptent qu'une lecture renvoie temporairement une valeur ancienne. Cette **cohérence à terme** sera détaillée au chapitre 22, consacré à la réplication. Le théorème CAP, qui formalise le compromis entre cohérence et disponibilité en cas de coupure réseau, est traité dans la partie consacrée aux systèmes distribués.

## Clé-valeur

Le modèle le plus simple : un immense dictionnaire. On range une valeur sous une clé, on la récupère par cette clé, et c'est à peu près tout. La base ne regarde pas l'intérieur de la valeur, qui peut être un texte, un objet sérialisé ou un fichier binaire.

- **Exemples** : Redis, Valkey, Memcached, DynamoDB dans son usage le plus simple, etcd.
- **Forces** : rapidité extrême (Redis tient tout en mémoire et répond en une fraction de milliseconde), simplicité, répartition facile puisque chaque clé peut vivre sur n'importe quel nœud.
- **Usages typiques** : cache, état de connexion des utilisateurs, compteurs, limitation de débit, files simples, verrous distribués, configuration partagée.
- **Limites** : impossible de chercher « tous les utilisateurs de Namur » sans avoir prévu une clé pour cela. Toute question se ramène à « quelle clé faut-il lire ? ».

C'est le `Map` de JavaScript, à l'échelle d'un serveur. Redis va un peu plus loin en proposant des structures : listes, ensembles, ensembles triés pour les classements, tables de hachage, flux d'événements, avec des opérations atomiques sur chacune. On peut ainsi incrémenter un compteur ou insérer un score dans un classement sans conflit, à la manière des updates atomiques du chapitre 18. L'accès reste néanmoins guidé par la clé, et le choix des noms de clés (`utilisateur:42:panier`) tient lieu de modélisation. Comme Redis travaille en mémoire, il faut aussi décider de sa durabilité : instantanés périodiques, journal des écritures, ou acceptation de perdre le contenu en cas de redémarrage quand il ne s'agit que d'un cache.

## Document

Chaque enregistrement est un **document**, généralement en JSON ou dans un format binaire proche comme BSON, qui peut contenir des objets et des tableaux imbriqués. Les documents d'une même collection n'ont pas besoin d'avoir exactement la même structure.

- **Exemples** : MongoDB, Couchbase, Firestore, CouchDB.
- **Forces** : le document correspond directement à l'objet manipulé dans le code, sans traduction. On charge une commande et toutes ses lignes en une seule lecture, sans jointure. Le schéma peut évoluer sans migration bloquante. Contrairement au clé-valeur, la base comprend la structure du document : on peut filtrer et indexer n'importe quel champ, y compris imbriqué.
- **Usages typiques** : catalogues de produits aux attributs variables, contenus éditoriaux, profils, journaux d'activité, données lues d'un bloc.
- **Limites** : les relations entre documents sont mal servies. Si les mêmes données sont référencées par de nombreux documents, il faut choisir entre les dupliquer, avec le risque d'incohérence décrit au chapitre 19, ou faire des jointures côté application, avec le risque de N+1 décrit au chapitre 20.

La question clé en modélisation documentaire est : **incorporer ou référencer ?** On incorpore ce qui est lu ensemble, appartient au parent et reste de taille bornée : les lignes d'une commande, les adresses d'un client. On référence ce qui est partagé, évolue indépendamment ou peut croître sans limite : le client d'une commande, les commentaires d'un article populaire. Un document qui grossit indéfiniment, comme un tableau de tous les événements d'un utilisateur, finit par dépasser les limites de taille et par ralentir chaque lecture.

Les bases documentaires ont longtemps limité l'atomicité au document unique, ce qui pousse justement à regrouper dans un document ce qui doit changer ensemble. MongoDB propose désormais des transactions sur plusieurs documents, mais leur usage intensif est souvent le signe qu'un modèle relationnel conviendrait mieux.

Et l'absence de schéma est trompeuse : le schéma existe toujours, il est simplement **dans le code** plutôt que dans la base. On parle de schéma à la lecture (schema on read) plutôt qu'à l'écriture (schema on write). Chaque partie du code qui lit les documents doit gérer les anciennes formes, les champs manquants, les variantes de type. Comme en TypeScript, on finit souvent par rendre ce schéma explicite quand le projet grandit : validation de schéma dans la base, bibliothèque de validation comme Zod côté application, et scripts de migration des documents anciens.

## Colonnes larges

Les bases **à colonnes larges** (wide-column) organisent les données en lignes regroupées par une clé de partition, chaque partition pouvant contenir un grand nombre de lignes triées par une clé de tri. Elles sont conçues dès le départ pour être réparties sur de nombreux nœuds et utilisent généralement des LSM-trees, décrits au chapitre 13, qui transforment les écritures en ajouts séquentiels.

- **Exemples** : Cassandra, ScyllaDB, HBase, Bigtable.
- **Forces** : débit d'écriture énorme, répartition quasi linéaire (ajouter des machines ajoute de la capacité), haute disponibilité même en cas de perte de nœuds ou d'un centre de données entier.
- **Usages typiques** : séries temporelles, journaux d'événements, mesures de capteurs, historiques de messages, suivi d'activité à très grande échelle.
- **Limites** : on modélise **à partir des requêtes**. Chaque table est conçue pour une requête précise, et une nouvelle question demande souvent une nouvelle table, alimentée en double par l'application. Pas de jointures, peu de requêtes ad hoc, et des mises à jour ou suppressions qui coûtent plus cher qu'on ne le pense.

Concrètement, si l'application doit afficher « les messages d'une conversation, du plus récent au plus ancien », on crée une table partitionnée par identifiant de conversation et triée par date décroissante. Si elle doit aussi afficher « les messages envoyés par un utilisateur », on crée une seconde table, partitionnée par utilisateur, et chaque message est écrit dans les deux. C'est l'opposé exact de la normalisation : la duplication est assumée, puisque l'écriture est bon marché et que chaque lecture doit toucher une seule partition.

À ne pas confondre avec les bases **orientées colonne** évoquées au chapitre 13, comme ClickHouse ou BigQuery : ce sont des bases analytiques qui stockent chaque colonne séparément pour agréger rapidement des milliards de lignes, et qui s'interrogent en SQL. La ressemblance des noms est source de confusions fréquentes.

## Graphe

Les bases **graphe** stockent des **nœuds** (personnes, produits, lieux) et des **relations** entre eux, avec des propriétés sur les deux. Les relations sont des citoyens de premier rang, stockées comme des pointeurs directs : parcourir un lien coûte le même prix quelle que soit la taille de la base, là où une jointure relationnelle passe par un index.

- **Exemples** : Neo4j, Amazon Neptune, Memgraph, avec des langages comme Cypher ou Gremlin.
- **Forces** : les requêtes qui suivent des chemins de longueur variable : amis d'amis, recommandations, plus court chemin, dépendances transitives, détection de fraude par réseaux de comptes liés.
- **Usages typiques** : réseaux sociaux, graphes de connaissances, analyse de dépendances logicielles, droits d'accès hérités à travers des groupes imbriqués, logistique.
- **Limites** : moins adaptée aux agrégations massives, aux usages tabulaires classiques et à la répartition sur de nombreuses machines, puisqu'un graphe se découpe mal sans couper des relations.

```javascript
// Cypher : les amis d'amis d'Alice qu'elle ne connaît pas encore
MATCH (a:Personne {nom: 'Alice'})-[:AMI]->()-[:AMI]->(suggestion)
WHERE NOT (a)-[:AMI]->(suggestion) AND suggestion <> a
RETURN DISTINCT suggestion.nom
```

En SQL, une question comme « trouver tous les liens entre deux personnes jusqu'à six niveaux » demande des requêtes récursives, vues au chapitre 19, qui deviennent vite lourdes à écrire et à exécuter. En graphe, elle s'écrit en une ligne. Pour des hiérarchies simples et peu profondes, en revanche, une base relationnelle suffit largement.

## Les bases spécialisées

Au-delà des quatre familles classiques, plusieurs moteurs répondent à un usage précis et complètent souvent une base principale :

- les **moteurs de recherche** comme Elasticsearch ou OpenSearch, fondés sur un **index inversé** qui associe chaque mot aux documents qui le contiennent. Ils excellent en recherche plein texte, tolérance aux fautes, pertinence et filtres à facettes, mais ne sont pas faits pour être la source de vérité ;
- les **bases de séries temporelles** comme InfluxDB, Prometheus ou l'extension TimescaleDB de PostgreSQL, optimisées pour des mesures horodatées : compression, agrégation par intervalles, expiration automatique des anciennes données ;
- les **bases vectorielles**, ou les extensions vectorielles comme pgvector, qui stockent des vecteurs numériques et retrouvent les plus proches d'un vecteur donné. Elles servent à la recherche par similarité de sens, notamment dans les applications d'IA, abordées dans la partie qui leur est consacrée.

## Choisir, en pratique

Quelques constats aident à trancher :

- **le relationnel reste le choix par défaut** pour la plupart des applications de gestion : il couvre la majorité des besoins, protège les données par ses contraintes et supporte des volumes bien plus grands qu'on ne l'imagine souvent ;
- **les frontières se sont brouillées** : PostgreSQL stocke et indexe très bien du JSON, fait de la recherche plein texte et des vecteurs, MongoDB propose des transactions multi-documents et un langage d'agrégation riche, et des bases dites NewSQL (CockroachDB, Spanner, YugabyteDB, TiDB) offrent SQL et transactions sur des clusters répartis ;
- **beaucoup de systèmes combinent plusieurs bases** : PostgreSQL pour les données métier, Redis pour le cache et les compteurs, Elasticsearch pour la recherche. On parle de **persistance polyglotte**. Le prix : chaque base supplémentaire est un système de plus à exploiter, sauvegarder, surveiller, sécuriser, et à garder synchronisé avec les autres. La synchronisation se fait généralement à partir de la base principale, par exemple en captant son journal de modifications, technique présentée au chapitre 22.

La bonne question n'est pas « SQL ou NoSQL ? », mais : **quelles sont les requêtes principales, quels volumes et quel débit, quelles garanties de cohérence sont nécessaires, et qui va exploiter la base ?** Une équipe qui maîtrise PostgreSQL et n'a pas de contrainte d'échelle particulière gagne rarement à ajouter une base de plus.

<aside class="key-takeaways">

Clé-valeur pour l'accès ultra-rapide par clé, document pour des objets lus d'un bloc et des structures variables, colonnes larges pour d'énormes volumes d'écritures réparties avec une table par requête, graphe pour les relations à profondeur variable. Moteurs de recherche, séries temporelles et bases vectorielles complètent une base principale sans la remplacer. Le relationnel reste le choix par défaut, et un schéma absent de la base vit en réalité dans le code.

</aside>
