---
numero: 14
titre: "Les index en profondeur"
objectif: "Savoir quand un index aide, quand il nuit, et comment marchent les index composites."
partie: "II"
---

Le chapitre précédent a présenté le B-tree comme la structure qui permet de trouver une ligne sans lire toute la table. Un index, c'est exactement cela : un B-tree construit sur une ou plusieurs colonnes, maintenu automatiquement par la base. La difficulté n'est pas de créer un index, une seule ligne de SQL suffit, mais de savoir lequel créer, dans quel ordre mettre ses colonnes, et surtout lesquels ne pas créer.

## Ce qu'est vraiment un index

Un index est une **copie triée** d'une ou plusieurs colonnes, accompagnée pour chaque valeur d'un pointeur vers la ligne correspondante. L'analogie la plus juste reste l'index à la fin d'un livre : une liste triée de mots, chacun suivi des pages où il apparaît. Pour trouver « TCP », on ne relit pas le livre, on cherche dans la liste triée puis on saute à la bonne page.

Deux conséquences importantes en découlent :

- un index est une **structure séparée** de la table, qui prend de la place sur le disque et dans le buffer pool ;
- chaque `INSERT`, `UPDATE` ou `DELETE` doit mettre à jour **tous** les index concernés, en plus de la table.

Un index accélère donc certaines lectures et ralentit toujours les écritures. Ce n'est jamais gratuit. Un index est aussi une donnée **redondante** : on pourrait le supprimer sans rien perdre, seulement de la vitesse. C'est ce qui permet de le créer, le supprimer ou le reconstruire à tout moment sans toucher au contenu de la table.

## Index clusterisé ou non

Dans InnoDB, le moteur de MySQL, la table elle-même est un B-tree trié par clé primaire : les feuilles contiennent les lignes complètes. On parle d'**index clusterisé**. Les autres index, dits **secondaires**, contiennent la valeur indexée et la clé primaire de la ligne. Une recherche par un index secondaire passe donc par deux arbres : l'index secondaire pour obtenir la clé primaire, puis l'arbre de la table pour obtenir la ligne. Conséquence pratique : une clé primaire large, par exemple une longue chaîne, alourdit tous les index secondaires, puisqu'elle y est recopiée.

Dans PostgreSQL, la table est un tas non trié, et tous les index, y compris celui de la clé primaire, pointent vers l'emplacement physique de la ligne dans ce tas. Le résultat pratique est proche : trouver une entrée dans l'index, puis aller chercher la ligne dans la table. Cette deuxième étape a un coût, et c'est elle qui explique la plupart des comportements surprenants des index.

Le choix de la clé primaire a d'ailleurs un effet sur l'index lui-même. Une clé qui croît régulièrement, comme un entier auto-incrémenté ou un UUID version 7, qui commence par un horodatage, ajoute toujours ses nouvelles valeurs à l'extrémité droite de l'arbre : les mêmes pages restent chaudes en mémoire et se remplissent proprement. Un UUID version 4, entièrement aléatoire, insère au contraire partout dans l'arbre, provoque des divisions de pages dispersées et force à garder tout l'index en mémoire pour écrire vite.

## Sélectivité : quand un index aide

Un index est utile quand la requête est **sélective**, c'est-à-dire qu'elle ne ramène qu'une petite fraction de la table. Les cas typiques :

- une recherche d'égalité sur une valeur rare : `WHERE email = 'a@exemple.be'` ;
- un intervalle étroit : `WHERE created_at > now() - interval '1 day'` ;
- un tri avec limite : `ORDER BY created_at DESC LIMIT 20`, où l'index fournit les lignes déjà triées et la base s'arrête après vingt ;
- une jointure : l'index sur la clé étrangère permet de retrouver vite les lignes liées à une ligne donnée.

À l'inverse, pour `WHERE statut = 'actif'` sur une table où 90 % des lignes sont actives, l'index ne sert à rien. Passer par l'index pour chaque ligne provoquerait des millions d'accès aléatoires vers la table, souvent plusieurs fois à la même page, alors qu'un parcours séquentiel lit toutes les pages dans l'ordre, une seule fois chacune. Le **planificateur** de la base le sait et ignore l'index. Ce n'est pas un bug, c'est la bonne décision.

En règle approximative, au-delà de quelques pour cent de la table, le parcours séquentiel redevient compétitif. Le seuil exact dépend de la **corrélation** entre l'ordre de l'index et l'ordre physique des lignes : si les lignes sont rangées sur le disque à peu près dans l'ordre de l'index, comme des lignes insérées chronologiquement et indexées par date, les lignes voisines dans l'index sont aussi voisines sur le disque, et l'index reste intéressant beaucoup plus longtemps. Entre les deux extrêmes, PostgreSQL dispose d'un mode intermédiaire, le **bitmap scan**, qui collecte d'abord via l'index la liste des pages à lire puis les lit dans l'ordre physique ; le chapitre suivant le montre à l'œuvre.

On distingue enfin **sélectivité** et **cardinalité**. La cardinalité est le nombre de valeurs distinctes d'une colonne : forte pour un e-mail, faible pour un booléen. Une colonne de faible cardinalité fait rarement un bon index seule, sauf quand on cherche systématiquement la valeur rare, par exemple les quelques commandes « en erreur » parmi des millions de commandes « livrées ».

## Les index composites et la règle du préfixe

Un **index composite** porte sur plusieurs colonnes, par exemple `(client_id, date)`. Il est trié d'abord par `client_id`, puis, à `client_id` égal, par `date`. Exactement comme un annuaire trié par nom, puis par prénom.

Cet ordre a une conséquence majeure, la **règle du préfixe le plus à gauche** :

- `WHERE client_id = 7` utilise l'index : on cherche le nom dans l'annuaire ;
- `WHERE client_id = 7 AND date > '2026-01-01'` l'utilise pleinement : nom exact, puis intervalle de prénoms ;
- `WHERE date > '2026-01-01'` seul ne peut pas l'utiliser efficacement : chercher tous les « Marie » dans un annuaire trié par nom oblige à tout parcourir.

Certaines bases savent contourner partiellement cette règle par un **skip scan** : elles sautent d'une valeur de la première colonne à la suivante et cherchent la seconde colonne dans chaque groupe. Ce n'est efficace que si la première colonne a très peu de valeurs distinctes, et cela ne remplace pas un index bien ordonné.

L'ordre des colonnes compte donc énormément. La recommandation classique : mettre d'abord les colonnes filtrées par **égalité**, puis celle utilisée pour un **intervalle** ou un **tri**. Une fois qu'une colonne est utilisée en intervalle, les colonnes suivantes de l'index ne servent plus à délimiter la zone à lire : elles peuvent encore filtrer les entrées lues, mais sans réduire leur nombre.

```sql
-- Requête fréquente :
SELECT * FROM commandes
WHERE client_id = 7 AND statut = 'payée'
ORDER BY date DESC LIMIT 10;

-- Index adapté : égalités d'abord, tri ensuite
CREATE INDEX idx_cmd ON commandes (client_id, statut, date);
```

Avec cet index, la base descend directement au groupe « client 7, payée », dont les entrées sont déjà triées par date : elle lit les dix dernières en remontant les feuilles et s'arrête. Aucun tri, aucune ligne lue pour rien.

Deux remarques complètent la règle. Un index `(a, b)` rend inutile un index séparé sur `(a)` seul, puisqu'il en couvre déjà le préfixe. Et pour un tri sur plusieurs colonnes dans des sens différents, comme `ORDER BY client_id ASC, date DESC`, l'index doit être déclaré avec les mêmes sens, `(client_id, date DESC)` : un B-tree se parcourt dans les deux directions, mais pas dans un mélange des deux.

## Les index couvrants

Si toutes les colonnes demandées par une requête se trouvent dans l'index, la base n'a même plus besoin d'aller lire la table : on parle d'**index couvrant** et, dans le plan d'exécution, d'index-only scan. PostgreSQL permet d'ajouter des colonnes « passagères » à un index avec `INCLUDE`, sans qu'elles participent au tri :

```sql
CREATE INDEX idx_cmd_couvrant ON commandes (client_id, date) INCLUDE (montant);
```

Une requête qui ne demande que `client_id`, `date` et `montant` est alors servie par l'index seul. Une subtilité propre à PostgreSQL : à cause du MVCC, l'index ne sait pas si la version de ligne qu'il pointe est visible pour la transaction en cours. La base consulte une **carte de visibilité**, tenue à jour par le nettoyage automatique, qui indique les pages dont toutes les lignes sont visibles. Sur une table très modifiée et mal nettoyée, l'index-only scan doit retourner à la table et perd son avantage.

C'est une optimisation puissante pour des requêtes très fréquentes, à utiliser avec parcimonie, puisque l'index grossit à chaque colonne ajoutée.

## Ce qui empêche un index de servir

Plusieurs écritures de requêtes rendent un index inutilisable, souvent sans que l'on s'en rende compte :

- **appliquer une fonction à la colonne** : `WHERE lower(email) = '...'` ne peut pas utiliser un index sur `email`, car l'index est trié sur `email`, pas sur `lower(email)`. Il faut soit un **index sur expression** (`CREATE INDEX ON users (lower(email))`), soit stocker la valeur normalisée. Même piège avec `WHERE date_trunc('day', created_at) = ...`, que l'on réécrit en intervalle : `created_at >= '2026-03-01' AND created_at < '2026-03-02'` ;
- **un LIKE qui commence par un joker** : `LIKE 'dupont%'` peut utiliser l'index, puisque c'est un préfixe, `LIKE '%dupont'` non. La recherche à l'intérieur d'un texte relève d'autres outils, la recherche plein texte ou les index de trigrammes ;
- **une conversion de type implicite** : comparer une colonne texte à un nombre peut forcer une conversion ligne par ligne et neutraliser l'index ;
- **un OR entre colonnes différentes**, que certaines bases gèrent mal. Une réécriture en `UNION` de deux requêtes, chacune servie par son index, est parfois nécessaire.

L'analogie frontend est celle d'un sélecteur mémoïsé : il ne sert que si la question posée correspond exactement à la clé sur laquelle il a été calculé.

## Quelques variantes utiles

Au-delà du B-tree standard, PostgreSQL propose des outils ciblés :

- **l'index partiel**, qui n'indexe qu'une partie des lignes : `CREATE INDEX ON taches (date) WHERE terminee = false`. Petit, rapide, parfait quand on interroge toujours le même sous-ensemble. Il permet aussi des contraintes ciblées, comme un e-mail unique parmi les comptes non supprimés seulement ;
- **l'index unique**, qui sert aussi de contrainte : la base refuse un doublon, quel que soit le code qui écrit ;
- **GIN**, pour chercher à l'intérieur de valeurs composées : tableaux, documents JSONB, recherche plein texte ;
- **GiST**, pour les données géométriques, les plages de dates et les recherches de proximité ;
- **BRIN**, minuscule, qui ne retient que la valeur minimale et maximale de chaque groupe de pages : idéal pour d'énormes tables naturellement ordonnées, comme des journaux horodatés ;
- **le hash**, limité à l'égalité.

## Le coût caché des index

Chaque index supplémentaire :

- ralentit les écritures, puisqu'il faut le mettre à jour, avec des écritures supplémentaires dans le WAL ;
- occupe de la place sur le disque et dans le buffer pool, au détriment des données utiles ;
- empêche certaines optimisations : dans PostgreSQL, une mise à jour qui ne touche aucune colonne indexée peut rester dans la même page sans modifier les index (mise à jour dite HOT), mais indexer une colonne souvent modifiée supprime ce raccourci ;
- donne au planificateur un chemin de plus à évaluer.

Une table avec quinze index « au cas où » écrit lentement et n'est pas forcément plus rapide à lire. La bonne démarche est de partir des **requêtes réelles** et de leur fréquence, puis de créer les index qui les servent, et de supprimer ceux que les statistiques d'utilisation de la base, comme la vue `pg_stat_user_indexes` dans PostgreSQL, montrent inutilisés. Côté frontend, l'analogie serait `useMemo` : utile au bon endroit, contre-productif partout ailleurs.

Créer un index sur une grosse table en production demande aussi une précaution : un `CREATE INDEX` ordinaire bloque les écritures sur la table pendant toute la construction. La variante `CREATE INDEX CONCURRENTLY` de PostgreSQL construit l'index sans bloquer, au prix d'une construction plus longue. Le chapitre consacré aux migrations de schéma sans interruption revient sur ces opérations.

<aside class="retenir">

Un index est une copie triée et redondante qui accélère les lectures sélectives et ralentit toujours les écritures. Au-delà de quelques pour cent de la table, le parcours séquentiel redevient compétitif. Dans un index composite, l'ordre des colonnes est décisif : égalités d'abord, intervalle ou tri ensuite. Une fonction appliquée à une colonne ou un joker en tête de LIKE neutralise l'index. On crée les index à partir des requêtes réelles, pas par précaution.

</aside>
