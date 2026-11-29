---
number: 15
title: "Lire un plan d'exécution (EXPLAIN)"
goal: "Diagnostiquer une requête lente en lisant ce que fait vraiment la base."
part: "II"
---

SQL est un langage **déclaratif** : on décrit le résultat voulu, pas la manière de l'obtenir. C'est le même principe que JSX : on décrit l'interface, et la bibliothèque décide comment mettre à jour le DOM. Dans une base, c'est le **planificateur** (ou optimiseur) qui choisit le chemin : quel index utiliser, dans quel ordre joindre les tables, avec quel algorithme. La même requête peut prendre un millième de seconde ou plusieurs minutes selon ce choix. `EXPLAIN` permet de voir la décision prise, et c'est l'outil numéro un pour comprendre une requête lente. Les exemples de ce chapitre suivent la syntaxe de PostgreSQL ; les autres bases proposent des commandes équivalentes, avec un vocabulaire proche.

## Comment le planificateur décide

Pour une même requête, il existe souvent des dizaines, voire des milliers de plans possibles : chaque table peut être lue de plusieurs façons, et trois tables peuvent être jointes dans six ordres différents avec trois algorithmes chacun. Le planificateur les compare grâce à un **modèle de coût** : il estime combien de pages chaque plan lira, séquentiellement ou au hasard, et combien de lignes il manipulera, puis retient le plan le moins coûteux.

Ces estimations reposent sur des **statistiques** que la base tient sur chaque table et chaque colonne : le nombre de lignes et de pages, le nombre de valeurs distinctes, la proportion de valeurs nulles, la liste des **valeurs les plus fréquentes** avec leur fréquence, et un **histogramme** qui découpe le reste des valeurs en tranches de taille égale. Avec ces informations, la base peut estimer qu'une condition `pays = 'BE'` retiendra 12 % des lignes, ou qu'un intervalle de dates en retiendra 3 %.

Les statistiques sont calculées sur un échantillon par la commande `ANALYZE`, lancée automatiquement en arrière-plan quand une table a suffisamment changé. Si elles sont obsolètes, par exemple juste après un gros import ou sur une table temporaire fraîchement remplie, le planificateur raisonne sur une image fausse de la table et peut choisir un très mauvais plan. Le modèle de coût lui-même dépend de quelques paramètres, comme le coût relatif d'une lecture aléatoire par rapport à une lecture séquentielle. Les valeurs par défaut de PostgreSQL ont été pensées pour des disques mécaniques ; sur des SSD, on réduit souvent ce ratio pour que la base ose davantage utiliser les index.

## EXPLAIN et EXPLAIN ANALYZE

`EXPLAIN` affiche le plan choisi et les **estimations**, sans exécuter la requête. C'est instantané et sans risque, mais cela ne montre que ce que la base croit.

`EXPLAIN ANALYZE` **exécute réellement** la requête et ajoute les mesures réelles : temps, nombre de lignes, nombre de boucles. L'option `BUFFERS` indique en plus combien de pages ont été trouvées dans le cache (`shared hit`) ou lues depuis le disque (`read`), ce qui distingue une requête lente parce qu'elle calcule beaucoup d'une requête lente parce qu'elle lit beaucoup. Mesurée deux fois de suite, une même requête peut d'ailleurs être bien plus rapide la seconde fois, simplement parce que ses pages sont entre-temps entrées en cache.

Attention : comme `EXPLAIN ANALYZE` exécute la requête, l'utiliser sur un `UPDATE` ou un `DELETE` modifie vraiment les données. On l'encadre alors d'une transaction annulée :

```sql
BEGIN;
EXPLAIN ANALYZE DELETE FROM sessions WHERE expire < now();
ROLLBACK;
```

## Lire un plan : un arbre de nœuds

Un plan est un **arbre**. Chaque nœud est une opération qui reçoit des lignes de ses enfants et en produit pour son parent, un peu comme une chaîne de `filter`, `map` et `sort` sur un tableau, à ceci près que les lignes circulent au fil de l'eau : un nœud parent peut commencer à travailler dès que son enfant produit la première ligne. On le lit de l'intérieur, les nœuds les plus indentés, qui fournissent les données, vers l'extérieur.

```javascript
Limit  (cost=0.43..8.95 rows=20) (actual time=0.05..0.21 rows=20 loops=1)
  ->  Index Scan Backward using idx_cmd_date on commandes
        (cost=0.43..42150.12 rows=99000) (actual time=0.04..0.19 rows=20 loops=1)
        Filter: (statut = 'payée')
        Rows Removed by Filter: 3
Planning Time: 0.2 ms
Execution Time: 0.3 ms
```

Les informations clés de chaque nœud :

- **cost=début..total** : le coût estimé, dans une unité arbitraire, jusqu'à la première ligne puis jusqu'à la dernière. Utile pour comparer deux plans, pas comme une durée ;
- **rows** : le nombre de lignes estimé, puis, dans la partie `actual`, le nombre réel ;
- **actual time** : le temps réel en millisecondes, jusqu'à la première ligne puis jusqu'à la dernière ;
- **loops** : combien de fois le nœud a été exécuté. Les temps et lignes affichés sont **par boucle** : il faut les multiplier ;
- **Rows Removed by Filter** : les lignes lues puis jetées, signe de travail inutile.

Dans l'exemple, l'index sur la date est parcouru à l'envers, les lignes non payées sont filtrées au passage, et le nœud `Limit` arrête tout après vingt lignes : le coût total estimé du parcours (42 150) n'est jamais payé, car l'exécution s'interrompt bien avant. C'est pourquoi le coût de début compte autant que le coût total pour les requêtes avec `LIMIT`.

Le temps d'un nœud **inclut celui de ses enfants**. Pour savoir où le temps se passe vraiment, on soustrait le temps des enfants de celui du parent.

## Les méthodes d'accès

Pour lire une table, on rencontre principalement :

- **Seq Scan** : parcours séquentiel de toute la table. Normal sur une petite table ou une requête peu sélective, suspect sur une grosse table pour une requête censée ramener peu de lignes ;
- **Index Scan** : descente dans l'index puis lecture de chaque ligne dans la table, dans l'ordre de l'index ;
- **Index Only Scan** : réponse depuis l'index seul, grâce à un index couvrant. La ligne `Heap Fetches` indique combien de fois la base a malgré tout dû consulter la table ;
- **Bitmap Index Scan suivi d'un Bitmap Heap Scan** : un compromis pour les requêtes moyennement sélectives. La base collecte d'abord, via l'index, la liste des pages concernées, puis les lit dans l'ordre physique, ce qui évite les sauts aléatoires. Plusieurs bitmaps issus d'index différents peuvent être combinés par `BitmapAnd` ou `BitmapOr`, ce qui permet d'exploiter deux index pour une seule condition.

## Les algorithmes de jointure

Pour joindre deux tables, trois stratégies existent :

- **Nested Loop** : pour chaque ligne de la première table, on cherche les correspondances dans la seconde, idéalement via un index. Excellent quand la première table ne fournit que peu de lignes, désastreux quand elle en fournit des millions ;
- **Hash Join** : on construit en mémoire une table de hachage sur la plus petite des deux tables, puis on parcourt l'autre en cherchant chaque clé dans cette table. Très efficace pour de gros volumes avec une condition d'égalité. C'est le principe d'une `Map` construite avant une boucle, plutôt qu'un `find` à chaque itération ;
- **Merge Join** : on parcourt deux flux déjà triés sur la clé de jointure en avançant en parallèle, comme l'étape de fusion du tri fusion. Intéressant quand des index fournissent déjà les deux côtés dans l'ordre.

Aucun n'est mauvais en soi : chacun est optimal dans sa situation. Le problème survient quand le planificateur choisit l'un en se basant sur une estimation erronée.

## Les autres nœuds à connaître

Quelques nœuds reviennent souvent et méritent un coup d'œil :

- **Sort** : un tri. La ligne `Sort Method` indique s'il a tenu en mémoire (`quicksort`, `top-N heapsort` pour un tri avec limite) ou s'il a débordé sur le disque (`external merge`). La mémoire allouée à chaque tri ou table de hachage est limitée par le paramètre `work_mem` ; un débordement ralentit fortement l'opération ;
- **HashAggregate** et **GroupAggregate** : les deux façons de calculer un `GROUP BY`, par table de hachage ou sur des données triées ;
- **Gather** : le point de rassemblement d'une exécution **parallèle**, où plusieurs processus ont lu chacun une partie de la table ;
- **Materialize** : un résultat intermédiaire gardé en mémoire pour être relu plusieurs fois ;
- **SubPlan** : une sous-requête réexécutée pour chaque ligne, souvent le signe d'une requête à réécrire en jointure.

## Le premier réflexe : comparer estimé et réel

Le signal le plus révélateur d'un plan est un **écart important entre les lignes estimées et les lignes réelles**. Si le planificateur pensait obtenir 10 lignes et en reçoit 500 000, tout ce qu'il a décidé ensuite repose sur une hypothèse fausse : un Nested Loop choisi pour 10 lignes devient une boucle de 500 000 itérations, un tri prévu en mémoire déborde sur le disque. On cherche donc le nœud le plus profond où l'écart apparaît : c'est là que l'erreur naît, et elle se propage vers le haut.

Les causes habituelles :

- des statistiques obsolètes, que l'on corrige avec `ANALYZE` ;
- des colonnes **corrélées** que la base croit indépendantes, par exemple `ville = 'Bruges'` et `province = 'Flandre-Occidentale'`. La base multiplie les deux probabilités et sous-estime fortement le résultat. PostgreSQL permet de déclarer des **statistiques étendues** sur un groupe de colonnes pour ce cas ;
- une condition que la base ne sait pas estimer, comme une fonction appliquée à une colonne ou une comparaison entre deux colonnes, pour laquelle elle se rabat sur une sélectivité par défaut ;
- une valeur très inégalement répartie : un client qui possède la moitié des commandes alors que les autres en ont dix.

## Requêtes paramétrées et plans génériques

Une application n'envoie pas `WHERE client_id = 7` mais une requête préparée avec un paramètre, `WHERE client_id = $1`. Pour gagner du temps, la base peut finir par réutiliser un **plan générique**, calculé sans connaître la valeur du paramètre. Ce plan convient à la majorité des clients, mais peut être désastreux pour le gros client qui possède la moitié des commandes. Une requête rapide dans un outil SQL, où l'on tape la valeur en dur, et lente dans l'application vient souvent de là. Pour reproduire fidèlement, on prépare la requête de la même façon que l'application, ou on capture le plan réellement utilisé en production.

## Une démarche de diagnostic

Face à une requête lente, une démarche simple fonctionne la plupart du temps :

1. lancer `EXPLAIN (ANALYZE, BUFFERS)` sur la requête avec des paramètres réalistes et un volume de données proche de la production ;
2. chercher le nœud où le temps se concentre, en tenant compte de `loops` et en retirant le temps des enfants ;
3. comparer lignes estimées et réelles sur ce nœud et ses enfants ;
4. repérer les Seq Scan sur de grosses tables avec beaucoup de lignes filtrées, les tris qui débordent sur le disque et les boucles exécutées des milliers de fois ;
5. agir : ajouter ou ajuster un index, réécrire la condition pour qu'elle puisse utiliser un index, rafraîchir les statistiques, ou réduire les données demandées ;
6. mesurer à nouveau, de la même manière.

Les plans longs se lisent plus facilement avec un visualiseur en ligne, qui colore les nœuds les plus coûteux. En production, l'extension `pg_stat_statements` agrège le temps total consommé par chaque forme de requête, et le module `auto_explain` enregistre automatiquement le plan des requêtes qui dépassent un seuil de durée. Le premier sert à choisir quoi optimiser : une requête de 5 ms exécutée un million de fois par jour pèse bien plus qu'une requête de 2 secondes lancée une fois. C'est le même raisonnement qu'avec le profileur d'un navigateur : on optimise ce qui coûte le plus au total, pas ce qui paraît le plus lent isolément.

<aside class="key-takeaways">

Le planificateur choisit un plan à partir de statistiques et d'un modèle de coût. EXPLAIN montre ce plan, EXPLAIN ANALYZE l'exécute et le mesure, BUFFERS montre les pages lues. Un plan se lit de l'intérieur vers l'extérieur, en multipliant par loops. Le premier signal à chercher est un écart important entre lignes estimées et lignes réelles, car toutes les décisions suivantes en découlent.

</aside>
