---
numero: 22
titre: "Réplication"
objectif: "Comprendre primaire et réplique, le replication lag et ses effets visibles côté utilisateur."
partie: "II"
---

La **réplication** consiste à garder une copie des mêmes données sur plusieurs machines. Elle répond à trois besoins : continuer à fonctionner si une machine tombe (**disponibilité**), répartir les lectures sur plusieurs serveurs (**capacité**), et rapprocher les données des utilisateurs situés loin du serveur principal (**latence**). Elle introduit aussi un problème nouveau et très visible : les copies ne sont pas toujours à jour en même temps. Ce chapitre décrit le modèle le plus courant, ses variantes, les effets du retard de réplication côté utilisateur et la façon de les maîtriser.

## Le modèle primaire-réplique

Le schéma le plus répandu, utilisé par défaut dans PostgreSQL et MySQL, désigne un **primaire** (autrefois appelé master, ou leader) qui reçoit toutes les écritures, et une ou plusieurs **répliques** (replicas, ou followers) qui reçoivent une copie de ces écritures et peuvent servir les lectures.

Le mécanisme réutilise le journal d'écriture anticipée vu au chapitre 13 : le primaire envoie son **WAL** aux répliques, qui le rejouent pour appliquer exactement les mêmes modifications. Les répliques sont donc en permanence en train de « rattraper » le primaire. Une réplique qui a été déconnectée un moment reprend là où elle s'était arrêtée, à condition que le primaire ait conservé la portion de journal nécessaire ; sinon, il faut la reconstruire à partir d'une copie complète.

```javascript
                 écritures
   application ───────────► PRIMAIRE
        │                      │  flux du WAL
        │ lectures             ├──────────► Réplique 1
        └──────────────────────┴──────────► Réplique 2
```

Une réplique ne refuse pas seulement les écritures de l'application : elle ne peut rien modifier du tout, puisque son contenu doit rester identique octet pour octet à celui du primaire. Les requêtes qu'elle exécute sont donc en lecture seule, et une longue requête analytique sur une réplique peut même entrer en conflit avec le rejeu du journal, qui veut supprimer des versions de lignes encore lues. Les bases proposent des réglages pour arbitrer entre retarder le rejeu et annuler la requête.

## Réplication physique et logique

La réplication décrite ci-dessus est dite **physique** : elle transmet des modifications de pages et produit une copie exacte de toute la base, sur la même version du logiciel. C'est le mécanisme idéal pour la haute disponibilité et les répliques de lecture.

La réplication **logique** transmet plutôt des changements de lignes : « insertion de telle ligne dans telle table », « mise à jour de telle colonne ». Elle permet de ne répliquer que certaines tables, de répliquer entre versions différentes de la base, ce qui sert aux mises à jour majeures sans interruption, ou d'alimenter un autre système. Elle est à la base de la **capture des changements** (Change Data Capture, ou CDC) : des outils comme Debezium lisent le journal de la base et publient chaque modification dans un flux d'événements, que d'autres systèmes consomment pour mettre à jour un moteur de recherche, un cache ou un entrepôt de données. C'est la façon la plus fiable de synchroniser plusieurs bases dans une architecture polyglotte, car on ne risque pas d'oublier une écriture faite par un autre chemin que l'application.

## Synchrone ou asynchrone

La question décisive est : **quand le primaire confirme-t-il l'écriture** à l'application ?

- **Réplication asynchrone** : le primaire confirme dès que l'écriture est durable chez lui, et l'envoie aux répliques ensuite. C'est rapide, et une réplique lente ou injoignable ne ralentit pas les écritures. Mais si le primaire meurt, les dernières transactions qui n'avaient pas encore été transmises sont perdues, alors même que l'application les a vues confirmées.
- **Réplication synchrone** : le primaire attend qu'au moins une réplique ait reçu, voire appliqué, l'écriture avant de confirmer. Aucune perte en cas de panne du primaire, mais chaque écriture paie un aller-retour réseau supplémentaire, et si la réplique synchrone tombe, les écritures sont bloquées.

En pratique, on combine souvent : une réplique synchrone proche, dans un autre bâtiment de la même région, pour ne rien perdre, et d'autres répliques asynchrones pour les lectures ou dans une région éloignée. PostgreSQL permet aussi d'exiger la confirmation d'un nombre donné de répliques parmi plusieurs, ce qui évite qu'une seule panne bloque les écritures. Les services managés des fournisseurs cloud proposent ces configurations sous des noms comme « multi-zones ».

Le choix se résume en deux indicateurs connus des équipes d'exploitation : le **RPO** (Recovery Point Objective), la quantité de données qu'on accepte de perdre, et le **RTO** (Recovery Time Objective), la durée d'interruption acceptable. La réplication synchrone vise un RPO nul ; une bascule automatique vise un RTO de quelques secondes ou dizaines de secondes.

## Le replication lag

Avec la réplication asynchrone, une réplique a toujours un léger **retard** sur le primaire : le **replication lag**. Il est habituellement de quelques millisecondes, mais peut grimper à des secondes ou des minutes sous forte charge, pendant un gros traitement par lots, une migration de données, ou si le réseau est perturbé. Il se mesure, soit en temps, soit en écart de position dans le journal, et doit faire partie des indicateurs surveillés.

Ce retard est la source de bugs très concrets dès que l'application lit sur les répliques :

**Ne pas voir sa propre écriture.** Un utilisateur modifie son nom de profil, l'application écrit sur le primaire, puis redirige vers la page de profil, qui lit sur une réplique pas encore à jour. L'utilisateur voit l'ancien nom et croit que l'enregistrement a échoué. Il recommence, ou ouvre un ticket.

**Remonter le temps.** Deux lectures successives tombent sur deux répliques différentes : la première, à jour, montre un nouveau commentaire ; la seconde, en retard, ne l'a pas encore. Le commentaire apparaît puis disparaît.

**Voir une réponse avant la question.** Quand des données liées sont répliquées ou réparties par des chemins différents, on peut lire la réponse à un message avant le message lui-même, ce qui viole la causalité perçue par l'utilisateur.

**Décider sur une donnée périmée.** Un traitement lit un stock ou un statut sur une réplique et prend une décision définitive sur cette base. La valeur avait déjà changé sur le primaire.

Ces situations sont des cas d'**incohérence temporaire** : la cohérence finit par revenir, mais pas instantanément. C'est ce qu'on appelle la **cohérence à terme** (eventual consistency). Elle n'est pas un défaut en soi : beaucoup de lectures la tolèrent très bien, comme un nombre de vues ou une liste d'articles. Le problème vient des lectures qui supposent implicitement une cohérence immédiate.

## Les garanties à mettre en place

Plusieurs techniques limitent ces effets :

- **lire ses propres écritures** (read-your-writes) : pendant quelques secondes après qu'un utilisateur a écrit, lire ses données sur le primaire. Plus finement, mémoriser la position du journal atteinte par son écriture et n'interroger qu'une réplique qui l'a dépassée ;
- **lectures monotones** : faire lire un même utilisateur toujours sur la même réplique, par exemple en choisissant la réplique d'après un hachage de son identifiant, pour qu'il ne remonte jamais le temps ;
- **cohérence causale** : faire en sorte que ce qui dépend d'une donnée ne soit pas visible avant elle, par exemple en lisant une conversation entière au même endroit ;
- **lire sur le primaire ce qui est critique** : un solde avant un paiement, une disponibilité avant une réservation, toute lecture suivie d'une écriture qui en dépend.

Le routage des lectures se fait dans l'application, dans la couche d'accès aux données, ou dans un proxy placé devant la base. Les frameworks proposent souvent de marquer une transaction en lecture seule pour l'envoyer vers une réplique : il faut alors réserver ce marquage aux lectures qui tolèrent le retard.

Côté frontend, une technique bien connue masque aussi le problème : la **mise à jour du cache après une mutation** (avec TanStack Query, `setQueryData` à partir de la réponse d'une modification réussie), plutôt qu'une invalidation suivie d'un rechargement immédiat qui risquerait de tomber sur une réplique en retard. La réponse du serveur, issue du primaire, devient la source de l'affichage.

## La bascule (failover)

Quand le primaire tombe, une réplique doit devenir le nouveau primaire : c'est la **bascule**. Elle peut être manuelle ou automatique, avec des outils comme Patroni pour PostgreSQL, Orchestrator pour MySQL, ou les services managés des fournisseurs cloud. Elle soulève des questions délicates :

- **détecter la panne** : un primaire qui ne répond plus est-il mort, ou simplement lent, ou isolé par une coupure réseau ? Un délai trop court provoque des bascules inutiles, un délai trop long allonge l'indisponibilité ;
- **choisir la bonne réplique** : celle qui a reçu le plus de journal, pour perdre le moins de données ;
- **perdre des données** : en asynchrone, les écritures confirmées mais pas encore transmises disparaissent avec l'ancien primaire. Si l'ancien primaire revient, ces transactions doivent être écartées, ce qui peut créer des incohérences avec d'autres systèmes qui les avaient déjà vues ;
- **le cerveau divisé** (split brain) : si l'ancien primaire n'était pas mort mais isolé du réseau, il peut continuer à accepter des écritures en se croyant toujours primaire. Deux nœuds divergent alors. Les systèmes sérieux l'empêchent en isolant formellement l'ancien primaire (fencing) et en s'appuyant sur un quorum, une majorité de nœuds qui doit s'accorder sur l'identité du primaire ;
- **rediriger les applications** vers le nouveau primaire, via une adresse virtuelle, un enregistrement DNS à durée de vie courte ou un proxy. Les applications doivent aussi savoir rétablir leurs connexions et rejouer les transactions interrompues.

Une bascule qui n'a jamais été testée ne fonctionne en général pas le jour où l'on en a besoin. Les équipes rigoureuses la provoquent régulièrement, en dehors de toute panne, pour vérifier qu'elle se déroule comme prévu.

## Les autres topologies

Le modèle primaire-réplique n'est pas le seul :

- **multi-primaire** (multi-leader) : plusieurs nœuds acceptent des écritures, par exemple un par région. Utile pour la latence ou le travail hors ligne, mais deux écritures contradictoires sur la même donnée créent des **conflits** à résoudre : dernière écriture gagnante, ce qui perd silencieusement une des deux, fusion par une règle métier, ou structures de données conçues pour fusionner automatiquement (CRDT). Une application mobile qui fonctionne hors ligne puis se synchronise est en réalité un système multi-primaire, et vit exactement ce problème, tout comme les éditeurs collaboratifs ;
- **sans primaire** (leaderless), comme Cassandra ou DynamoDB : le client, ou un nœud coordinateur, écrit sur plusieurs nœuds à la fois et lit sur plusieurs nœuds. Avec N copies, si l'on attend la confirmation de W nœuds à l'écriture et qu'on lit sur R nœuds tels que **W + R > N**, les ensembles de nœuds écrits et lus se chevauchent : au moins un nœud lu possède la dernière écriture, et l'on garde la valeur la plus récente. Par exemple N = 3, W = 2, R = 2 tolère la perte d'un nœud tout en garantissant des lectures à jour. Des mécanismes de réparation à la lecture et en tâche de fond remettent ensuite les copies en retard à niveau.

## Réplication n'est pas sauvegarde

Un dernier point essentiel : la réplication copie **tout**, y compris les erreurs. Un `DELETE` sans `WHERE` exécuté sur le primaire est rejoué fidèlement sur toutes les répliques en quelques millisecondes. Une corruption logique introduite par un bug suit le même chemin. Seules des **sauvegardes** indépendantes protègent de ce type d'accident.

La pratique courante combine une sauvegarde complète périodique et l'archivage continu du journal. Elle permet la **restauration à un instant précis** (point-in-time recovery) : on restaure la sauvegarde complète, puis on rejoue le journal jusqu'à la seconde qui précède l'erreur. Certaines bases proposent aussi des répliques volontairement retardées, par exemple d'une heure, qui laissent le temps de réagir. Enfin, une sauvegarde n'est fiable que si l'on a déjà testé sa restauration, idéalement de façon automatisée et régulière, en mesurant combien de temps elle prend.

<aside class="retenir">

Le primaire reçoit les écritures et envoie son journal aux répliques. La réplication synchrone évite les pertes au prix de la latence, l'asynchrone est rapide mais laisse un retard qui provoque des effets visibles : ne pas voir sa propre modification, voir des données disparaître. On y répond en lisant ses écritures et les données critiques sur le primaire et en gardant un utilisateur sur la même réplique. Une bascule doit éviter le cerveau divisé et être testée. La réplication ne remplace jamais une sauvegarde restaurable à un instant précis.

</aside>
