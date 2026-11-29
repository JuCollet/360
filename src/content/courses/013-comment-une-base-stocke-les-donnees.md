---
number: 13
title: "Comment une base stocke les données"
goal: "Comprendre pages, B-trees et LSM-trees, et pourquoi certaines bases écrivent plus vite."
part: "II"
---

Une base de données relationnelle donne l'illusion d'un tableau infini de lignes que l'on interroge en SQL. Sous cette illusion se cache une contrainte très physique : les données vivent sur un disque, et un disque se lit par blocs, beaucoup plus lentement que la mémoire. Presque toutes les décisions de conception d'un moteur de base de données découlent de cette contrainte.

## Mémoire, disque, séquentiel et aléatoire

Quelques ordres de grandeur suffisent à comprendre l'enjeu. Lire une donnée en mémoire vive prend une centaine de nanosecondes. Lire un bloc sur un SSD prend de l'ordre de cent microsecondes, soit mille fois plus. Sur un disque dur mécanique, où une tête doit se déplacer au-dessus d'un plateau, un accès isolé coûte plusieurs millisecondes, dix mille fois plus encore qu'en mémoire.

La seconde distinction est celle entre accès **séquentiel** et **aléatoire**. Lire ou écrire des blocs qui se suivent est bien plus rapide que de sauter d'un endroit à l'autre : sur un disque dur, l'écart est énorme ; sur un SSD, il est moins spectaculaire mais reste réel, car le matériel est optimisé pour les gros blocs contigus. Les moteurs de base de données sont donc conçus pour deux objectifs : toucher le moins de blocs possible, et transformer autant que possible les accès aléatoires en accès séquentiels.

## La page, unité de base

Une base ne lit jamais « une ligne » sur le disque. Elle lit une **page**, un bloc de taille fixe : 8 Ko dans PostgreSQL, 16 Ko dans InnoDB, le moteur par défaut de MySQL. Une page contient un en-tête, plusieurs lignes, et un petit répertoire qui indique où commence chaque ligne dans la page. Les valeurs trop grandes, comme un long texte ou un document JSON volumineux, sont déplacées dans une zone annexe et remplacées par un pointeur.

Conséquence directe : lire une ligne de 100 octets coûte autant que lire la page entière qui la contient. Les performances d'une base se mesurent donc moins en lignes qu'en **pages lues**. Une requête rapide est une requête qui touche peu de pages, et des lignes plus compactes signifient plus de lignes par page, donc moins de pages à lire.

Pour éviter de retourner sur le disque à chaque fois, la base garde en mémoire les pages récemment utilisées, dans un **buffer pool** (les *shared buffers* de PostgreSQL). C'est un cache, exactement comme celui d'une bibliothèque de requêtes côté frontend : on sert depuis la mémoire tant que c'est possible, et on va chercher à la source seulement quand il le faut. Quand le cache est plein, les pages les moins utilisées sont évincées ; une page modifiée en mémoire, dite **sale**, doit d'abord être écrite sur le disque. Une base bien dimensionnée sert l'essentiel de ses lectures depuis ce cache, et le taux de succès du buffer pool est l'un des premiers indicateurs que l'on surveille.

## Le tas : des lignes sans ordre

Dans PostgreSQL, une table est stockée comme un **tas** (heap) : une suite de pages où les lignes sont rangées là où il y a de la place, sans ordre particulier. Chaque ligne est repérée par une adresse physique, le numéro de page et la position dans la page. Retrouver la ligne dont l'identifiant vaut 42 sans aide obligerait à lire toutes les pages : c'est le **parcours séquentiel**, ou full scan. Sur une petite table, ce n'est pas grave, et c'est même souvent le choix le plus rapide. Sur une table de cent millions de lignes, c'est catastrophique.

D'où la nécessité d'une structure qui permette de trouver une ligne sans tout lire : l'index. Notons qu'InnoDB fait un autre choix : la table elle-même est rangée dans l'arbre de sa clé primaire (on parle d'**index clusterisé**), si bien que les lignes sont physiquement triées par clé primaire.

## Le B-tree, structure reine

Le **B-tree** (en pratique, sa variante B+tree) est la structure d'index utilisée par défaut dans presque toutes les bases relationnelles. C'est un arbre très large et très peu profond :

- chaque nœud est une page, qui contient des centaines de clés triées ;
- les nœuds internes servent d'aiguillage : « les clés inférieures à 500 sont à gauche, entre 500 et 1 000 au milieu » ;
- les feuilles contiennent les clés et un pointeur vers la ligne (ou la ligne elle-même dans un index clusterisé), et sont chaînées entre elles dans l'ordre.

Comme chaque page contient des centaines d'entrées, l'arbre reste très plat : **trois ou quatre niveaux suffisent pour des centaines de millions de lignes**. Avec 300 entrées par page, trois niveaux couvrent déjà 27 millions de clés, quatre niveaux 8 milliards. Trouver une valeur coûte donc trois ou quatre lectures de pages, dont les premières, la racine et les niveaux internes, sont presque toujours déjà en mémoire.

```javascript
                 [ 1000 | 5000 ]
               /        |        \
     [200|600]    [2000|3500]    [7000|9000]
      /  |  \        ...            ...
  feuilles triées et chaînées : 1 2 3 ... 199 -> 200 ... 599 -> ...
```

Le chaînage des feuilles rend aussi les **intervalles** efficaces : pour `WHERE date BETWEEN '2026-01-01' AND '2026-01-31'`, on descend une fois jusqu'à la première date, puis on avance de feuille en feuille. Le tri est même gratuit : un `ORDER BY` sur la colonne indexée peut lire les feuilles dans l'ordre sans trier.

Le B-tree a un coût à l'écriture : insérer une valeur demande de trouver la bonne feuille et de l'écrire en place. Si la page est pleine, elle se divise en deux, et la division peut remonter vers le parent. Ces écritures sont **aléatoires** : elles touchent des pages dispersées sur le disque. Et chaque index supplémentaire sur une table ajoute un arbre de plus à mettre à jour à chaque insertion.

## Le journal d'écriture anticipée

Écrire directement les pages modifiées sur le disque à chaque transaction serait lent et dangereux : une coupure de courant au milieu de l'écriture d'une page laisserait la base corrompue. Les bases utilisent donc un **WAL** (Write-Ahead Log), un journal dans lequel chaque modification est d'abord ajoutée **à la fin**, de façon séquentielle.

La règle est simple : une transaction est considérée comme validée dès que son entrée dans le WAL est écrite et forcée sur le disque. Les pages modifiées, elles, restent en mémoire et sont écrites plus tard, par lots, lors des **checkpoints**. Si la machine plante, la base relit le WAL au redémarrage et rejoue les modifications qui n'avaient pas encore atteint les pages.

Écrire à la fin d'un fichier est l'opération la plus rapide qu'un disque sache faire. Le WAL transforme donc des écritures aléatoires coûteuses en écritures séquentielles bon marché, tout en garantissant la durabilité. Il a d'autres usages précieux : c'est lui qu'on envoie aux répliques pour les tenir à jour, et c'est en l'archivant qu'on peut restaurer une base à un instant précis du passé.

## Le LSM-tree : tout miser sur l'écriture

Certaines bases poussent l'idée du journal jusqu'au bout. Le **LSM-tree** (Log-Structured Merge-tree), utilisé par Cassandra, RocksDB, ScyllaDB ou LevelDB, n'écrit jamais en place :

1. chaque écriture va dans le journal (pour la durabilité) et dans une structure triée en mémoire, la **memtable** ;
2. quand la memtable est pleine, elle est écrite d'un bloc sur le disque sous forme de fichier trié et immuable, une **SSTable** ;
3. en arrière-plan, la **compaction** fusionne les SSTables entre elles, élimine les anciennes versions et les suppressions.

Une mise à jour n'écrase rien : elle ajoute une nouvelle version, plus récente. Une suppression ajoute une marque de suppression, un **tombstone**. Toutes les écritures sur disque sont séquentielles, ce qui donne un débit d'écriture très élevé, idéal pour des flux massifs comme des mesures de capteurs, des journaux d'événements ou des messages.

Le prix se paie à la lecture : une valeur peut se trouver dans la memtable ou dans n'importe laquelle des SSTables, et il faut prendre la version la plus récente. Pour éviter de toutes les ouvrir, chaque SSTable est accompagnée d'un **filtre de Bloom**, une petite structure probabiliste qui répond « la clé n'est certainement pas ici » ou « elle est peut-être ici ». La compaction, elle, consomme du disque et du processeur, et peut ralentir le système si elle prend du retard.

## Les trois amplifications

On compare souvent B-tree et LSM-tree avec trois mesures :

- **l'amplification en lecture** : combien de pages faut-il lire pour une valeur ? Faible pour le B-tree, plus élevée pour le LSM-tree ;
- **l'amplification en écriture** : combien d'octets écrit-on sur le disque pour un octet de donnée ? Le B-tree réécrit des pages entières pour une petite modification, en plus du WAL ; le LSM-tree réécrit les données à chaque compaction ;
- **l'amplification en espace** : combien de place prennent les données par rapport à leur taille utile ? Le LSM-tree garde temporairement des versions obsolètes ; le B-tree laisse des pages à moitié vides après les divisions.

Aucune structure ne gagne sur les trois tableaux. C'est un choix de compromis, à faire selon la charge : beaucoup de lectures ponctuelles et d'intervalles plaident pour le B-tree, un débit d'écriture énorme pour le LSM-tree.

## Ligne ou colonne

Dernière dimension : l'orientation. Les bases transactionnelles (PostgreSQL, MySQL) stockent les données **par ligne** : toutes les colonnes d'une ligne sont côte à côte, idéal pour lire ou modifier une commande entière. Les bases analytiques (ClickHouse, BigQuery, Snowflake, DuckDB) stockent **par colonne** : toutes les valeurs d'une même colonne sont côte à côte.

Pour calculer « le chiffre d'affaires moyen par mois sur trois ans », une base orientée colonne ne lit que les deux colonnes utiles, et des valeurs voisines du même type se compressent extrêmement bien, parfois d'un facteur dix. Pour afficher une fiche client complète ou insérer une commande, elle est en revanche peu adaptée, car il faut toucher autant de fichiers que de colonnes. On parle de charge **OLTP** (transactions courtes et nombreuses) pour la première famille, et **OLAP** (analyses sur de gros volumes) pour la seconde. En pratique, on copie régulièrement les données de la base transactionnelle vers un entrepôt analytique.

<aside class="key-takeaways">

Une base raisonne en pages, pas en lignes, et garde les pages chaudes en mémoire dans son buffer pool. Le B-tree offre des lectures rapides et prévisibles en trois ou quatre niveaux, le LSM-tree des écritures très rapides au prix de lectures et de compactions plus coûteuses. Le WAL rend les écritures durables en les transformant en ajouts séquentiels. Le stockage en ligne sert les transactions, le stockage en colonne les analyses.

</aside>
