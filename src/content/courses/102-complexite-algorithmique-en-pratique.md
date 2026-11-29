---
number: 102
title: "Complexité algorithmique en pratique"
goal: "Lire un Big O et repérer un code qui explosera avec le volume."
part: "XII"
---

Un code qui répond en 20 millisecondes avec cent éléments peut mettre trois heures avec un million. Ce n'est pas une question de machine plus rapide ou de langage plus efficace : c'est la forme de la croissance du travail avec la taille des données. La **complexité algorithmique** décrit cette forme. Ce chapitre ouvre la partie consacrée aux fondamentaux ; il ne cherche pas à démontrer des théorèmes, mais à lire rapidement un code pour savoir comment il se comportera quand le volume grandira, à repérer les quadratiques cachés qui passent les tests et cassent en production, et à faire le lien avec ce qui a été vu sur les bases de données, le réseau et la performance.

## Ce que mesure le grand O

La **notation grand O** décrit comment le nombre d'opérations, ou la mémoire utilisée, croît en fonction de la taille de l'entrée, notée n. Dire qu'un algorithme est en O(n) signifie que son travail croît au plus proportionnellement à n : deux fois plus de données, environ deux fois plus de travail. En O(n²), deux fois plus de données donnent quatre fois plus de travail ; dix fois plus, cent fois plus.

Trois conventions simplifient la lecture. On **ignore les constantes** : un parcours qui fait trois opérations par élément est en O(n), comme un parcours qui en fait une seule. On **garde le terme dominant** : n² + 100n + 5 000 s'écrit O(n²), car pour n grand le reste devient négligeable. On raisonne en général sur le **pire cas**, parfois sur le cas moyen, qu'il faut alors préciser : une table de hachage répond en O(1) en moyenne mais en O(n) dans le pire cas. Le grand O ne dit donc pas combien de temps prend un code, mais comment ce temps évolue ; il s'applique aussi bien au temps (**complexité temporelle**) qu'à la mémoire (**complexité spatiale**).

## Les classes courantes

Quelques classes couvrent l'essentiel des situations. Le tableau donne un ordre de grandeur du nombre d'opérations pour mille et pour un million d'éléments.

```javascript
Classe      Exemple typique             n = 1 000   n = 1 000 000
O(1)        accès par indice ou clé     1           1
O(log n)    recherche dichotomique      10          20
O(n)        parcours d'une liste        1 000       1 000 000
O(n log n)  tri efficace                10 000      20 000 000
O(n²)       deux boucles imbriquées     1 000 000   10^12
O(2^n)      tous les sous-ensembles     10^301      hors de portée
```

À raison d'environ cent millions d'opérations simples par seconde dans un langage courant, O(n log n) sur un million d'éléments prend une fraction de seconde, alors que O(n²) prend des heures. L'écart entre les classes écrase toutes les optimisations de détail : passer d'un algorithme quadratique à un algorithme quasi linéaire gagne bien plus que n'importe quel réglage du compilateur ou que des machines deux fois plus rapides.

## Lire la complexité d'un code

Quelques règles suffisent dans la plupart des cas. Des étapes **successives** s'additionnent : un parcours suivi d'un autre reste en O(n). Des boucles **imbriquées** se multiplient : une boucle sur n qui contient une boucle sur m donne O(n × m), donc O(n²) si les deux portent sur la même collection. Une boucle qui **divise** le problème par deux à chaque tour est en O(log n).

La difficulté vient des boucles **cachées** dans les appels de bibliothèque. `includes`, `indexOf`, `find` sur un tableau, `contains` sur une liste Java, `remove` au milieu d'une liste, la copie d'un tableau par décomposition ou la concaténation de chaînes parcourent tous leurs données. Une ligne d'apparence innocente dans une boucle peut donc cacher un second niveau d'imbrication. Lire la complexité d'un code consiste d'abord à connaître le coût des opérations des structures utilisées, que le chapitre 103 détaillera.

## Le quadratique caché

Le cas le plus fréquent en pratique est un test d'appartenance dans une boucle. Filtrer des commandes selon une liste de clients actifs semble linéaire, mais `includes` parcourt toute la liste à chaque commande.

```javascript
// O(n × m) : includes parcourt la liste à chaque commande
const actives = commandes.filter(
  (c) => idsClientsActifs.includes(c.clientId));

// O(n + m) : le Set répond en temps constant
const clientsActifs = new Set(idsClientsActifs);
const actives2 = commandes.filter(
  (c) => clientsActifs.has(c.clientId));
```

Avec dix mille commandes et cinq mille clients, la première version fait cinquante millions de comparaisons, la seconde quinze mille opérations. La même erreur existe en Java, avec une déduplication par `contains` sur une `ArrayList`, et la même correction s'applique.

```java
// O(n²) : contains parcourt la liste à chaque élément
List<String> uniques = new ArrayList<>();
for (String email : emails) {
    if (!uniques.contains(email)) uniques.add(email);
}

// O(n) : un ensemble haché, qui garde l'ordre d'insertion
Set<String> uniques2 = new LinkedHashSet<>(emails);
```

D'autres formes reviennent souvent : construire un tableau dans un `reduce` en le recopiant à chaque tour avec la décomposition, ce qui recopie 1, puis 2, puis 3 éléments, soit n²/2 copies ; concaténer une chaîne dans une boucle en Java sans `StringBuilder` ; chercher l'élément correspondant d'une autre liste avec `find` pour faire une jointure en mémoire. Le remède est presque toujours le même : construire une fois un **index** en mémoire, `Map` ou `Set`, puis l'interroger en temps constant.

## Le logarithme et diviser pour régner

O(log n) est la classe des algorithmes qui éliminent une fraction des candidats à chaque étape. La **recherche dichotomique** dans un tableau trié compare la valeur cherchée à l'élément du milieu, puis ne garde que la moitié qui peut la contenir : vingt comparaisons suffisent pour un million d'éléments, trente pour un milliard. C'est le principe des index en arbre B du chapitre 14, qui trouvent une ligne parmi des milliards en quelques lectures de pages, et de `git bisect` au chapitre 89, qui trouve le commit fautif parmi mille en dix essais.

La stratégie **diviser pour régner** généralise l'idée : découper le problème en sous-problèmes, les résoudre séparément, puis combiner les résultats. Le tri par fusion découpe le tableau en deux, trie chaque moitié et fusionne les deux moitiés triées en un parcours : log n niveaux de découpage, chacun en O(n), soit O(n log n).

## Le tri

Les tris des bibliothèques standard sont en O(n log n) et c'est, pour un tri par comparaison, la meilleure complexité possible. Ils sont aussi **stables** dans les langages courants (Java pour les objets, JavaScript depuis 2019) : deux éléments égaux gardent leur ordre relatif, ce qui permet de trier par date puis par client sans perdre le premier ordre.

Trois réflexes évitent les erreurs coûteuses. On ne trie pas **dans une boucle** : un tri répété à chaque itération donne O(n² log n). On ne trie pas tout pour obtenir **les k premiers** : un tas, présenté au chapitre 103, les extrait en O(n log k). Enfin, une donnée qu'on interroge souvent par plage gagne à être **gardée triée**, ou confiée à la base avec un index, plutôt que triée à chaque lecture.

## La complexité amortie

Certaines opérations sont presque toujours rapides mais parfois coûteuses. Ajouter un élément à la fin d'un tableau dynamique, comme un tableau JavaScript ou une `ArrayList`, prend un temps constant tant qu'il reste de la place ; quand la capacité est atteinte, le tableau est réalloué au double de sa taille et tous les éléments sont copiés. Cette copie coûte O(n), mais elle se produit si rarement que le coût total de n ajouts reste O(n). On dit que l'ajout est en O(1) **amorti**.

La table de hachage fonctionne de la même façon : quand elle se remplit, elle se redimensionne et répartit à nouveau toutes ses entrées. L'amortissement garantit un bon débit moyen, mais pas une latence constante pour chaque opération : un ajout tombe occasionnellement sur une réallocation. Pour un système sensible aux centiles élevés de latence, on préalloue la capacité quand la taille finale est connue.

## Le compromis entre temps et mémoire

On gagne souvent du temps en consommant de la mémoire. Le `Set` de l'exemple précédent coûte O(m) en mémoire pour transformer une recherche linéaire en recherche constante. La **mémoïsation** du chapitre 61 conserve les résultats déjà calculés. Un index de base de données occupe de l'espace disque et ralentit les écritures pour accélérer les lectures (chapitre 14). Un cache (chapitre 44) applique le même principe à l'échelle d'un système.

Le compromis inverse existe aussi : traiter un fichier de dix gigaoctets en flux, ligne par ligne, garde une mémoire constante là où le charger entièrement exigerait dix gigaoctets, au prix d'une seule passe possible. Le chapitre 75 a montré qu'une mémoire qui grossit avec n sans borne finit par l'OOM killer : la complexité spatiale compte autant que la complexité temporelle sur un serveur aux limites fixées.

## Les constantes comptent aussi

Le grand O décrit la croissance, pas la vitesse absolue, et deux algorithmes de même classe peuvent différer d'un facteur dix. Le processeur lit la mémoire par lignes de cache : parcourir un tableau contigu est très rapide, alors que suivre les pointeurs d'une liste chaînée, dispersée en mémoire, provoque un défaut de cache à chaque élément. Les deux parcours sont en O(n), mais le premier peut être dix fois plus rapide grâce à la **localité**.

Pour de petites tailles, la constante domine : un parcours linéaire de vingt éléments bat souvent une table de hachage, qui doit calculer une empreinte. Les bibliothèques en tiennent compte, en passant par exemple à un tri par insertion pour les petits sous-tableaux. Le bon réflexe est donc double : se méfier de la classe de complexité quand n peut devenir grand, et mesurer avec le profileur du chapitre 100 avant d'optimiser une constante.

## La complexité d'un système

Le raisonnement s'applique au-delà d'une fonction. Le problème des **N+1 requêtes** du chapitre 20 est une complexité en O(n) allers-retours vers la base, là où une requête groupée en fait un seul ; avec une latence réseau d'une milliseconde, mille éléments coûtent une seconde. Une requête SQL sans index adapté provoque un **parcours complet** en O(n) de la table, au lieu d'une recherche en O(log n) dans l'index (chapitre 15). Une jointure exécutée par boucles imbriquées sans index se comporte comme un quadratique. La pagination par décalage du chapitre 41 lit et ignore toutes les lignes qui précèdent la page demandée : la page 10 000 coûte bien plus que la page 1, alors que la pagination par curseur reste constante.

Les algorithmes distribués ont leurs propres coûts. Une diffusion où chaque nœud parle à tous les autres échange O(n²) messages, ce qui rejoint le coût de cohérence de la loi de scalabilité universelle du chapitre 101. Raisonner en complexité aide donc aussi à juger une architecture : quel travail grandit avec le nombre d'utilisateurs, de lignes ou de nœuds, et à quelle vitesse ?

## La récursion et l'explosion exponentielle

Une fonction récursive qui s'appelle deux fois sur un problème à peine plus petit explose : le calcul naïf de la suite de Fibonacci recalcule les mêmes valeurs un nombre exponentiel de fois. La mémoïsation la ramène à O(n), car chaque valeur n'est calculée qu'une fois.

```javascript
// O(2^n) : fib(40) fait plus de 300 millions d'appels
const fib = (n: number): number =>
  n < 2 ? n : fib(n - 1) + fib(n - 2);

// O(n) : chaque valeur est calculée une seule fois
const memo = new Map<number, number>();
const fibMemo = (n: number): number => {
  if (n < 2) return n;
  const connu = memo.get(n);
  if (connu !== undefined) return connu;
  const r = fibMemo(n - 1) + fibMemo(n - 2);
  memo.set(n, r);
  return r;
};
```

La récursion profonde consomme aussi la pile, limitée à quelques mégaoctets (chapitre 75) : une récursion sur une liste chaînée de cent mille éléments peut provoquer un débordement de pile, là où une boucle ne poserait aucun problème. Une forme d'explosion exponentielle touche directement la sécurité : certaines **expressions régulières** mal construites, comme `^(a+)+$`, explorent un nombre exponentiel de façons de découper une chaîne qui ne correspond pas. Quelques dizaines de caractères suffisent à bloquer un processeur pendant des minutes ; cette attaque porte le nom de ReDoS et bloque entièrement la boucle d'événements de Node (chapitre 78).

## Repérer les problèmes avant la production

Les tests unitaires utilisent de petites données, où un quadratique passe inaperçu. Plusieurs pratiques comblent ce manque. En revue de code, la question décisive est « quelle taille peut atteindre n ? » : dix éléments de configuration ne posent jamais problème, la liste des commandes d'un client depuis dix ans peut en poser. Un test avec un **volume réaliste**, par exemple cent mille éléments générés, révèle les comportements non linéaires ; mesurer le temps pour n, puis 2n, puis 4n indique la classe : un temps qui quadruple quand n double signale un quadratique. Les tests de charge et le profilage du chapitre 100 complètent ces vérifications à l'échelle du système, et les données réelles de production, qui grossissent avec le temps, finissent toujours par trouver ce que les tests ont manqué. On borne enfin les entrées : une API qui accepte une liste doit en limiter la taille, faute de quoi un client peut imposer le pire cas.

## Pièges courants

Le premier piège est le test d'appartenance sur une liste dans une boucle, avec `includes`, `indexOf` ou `contains`. Le deuxième est la copie dans une boucle : décomposition dans un `reduce`, concaténation de chaînes, `slice` répété. Le troisième est le tri ou la recherche répétés au lieu d'un index construit une fois. Le quatrième est d'oublier le coût réseau et base de données : un O(n) en allers-retours est bien pire qu'un O(n) en mémoire. Le cinquième est la récursion exponentielle sans mémoïsation et l'expression régulière vulnérable au retour arrière. Le sixième est d'optimiser une constante sans avoir mesuré, ou de choisir une structure complexe pour vingt éléments. Le dernier est de ne jamais tester avec des volumes réalistes ni borner la taille des entrées.

## Côté frontend

Le rendu d'une liste est en O(n) composants, et le navigateur doit créer, mettre en page et peindre autant de nœuds DOM. Au-delà de quelques centaines de lignes, la **virtualisation** ne rend que les éléments visibles, ce qui ramène le coût du rendu à la taille de l'écran plutôt qu'à celle des données. Une sélection multiple stockée dans un tableau et testée par `includes` pour chaque ligne rend chaque affichage quadratique : un `Set` d'identifiants la rend linéaire.

Les calculs dérivés méritent la même attention. Un tri ou un filtre recalculé à chaque rendu, sur des milliers d'éléments, occupe le fil principal et dégrade l'INP du chapitre 99 ; `useMemo`, avec des dépendances stables, l'évite. Les données normalisées dans le cache, indexées par identifiant comme dans Redux, transforment les recherches en accès constants. Un champ de recherche qui filtre localement une grande liste à chaque frappe gagne à être différé avec `useDeferredValue` ou limité par un `debounce`. Enfin, un composant qui en contient un autre, lui-même rendu dans une boucle, reproduit exactement le problème des boucles imbriquées.

<aside class="key-takeaways">

Le grand O décrit la croissance du travail ou de la mémoire avec la taille des données, en ignorant constantes et termes secondaires, généralement dans le pire cas. Les classes O(1), O(log n), O(n), O(n log n), O(n²) et O(2^n) se séparent de façon spectaculaire pour un million d'éléments. Les étapes successives s'additionnent, les boucles imbriquées se multiplient, et les appels de bibliothèque cachent des boucles. Le quadratique caché le plus courant, un test d'appartenance sur une liste dans une boucle, se corrige avec un `Set` ou une `Map`. Le logarithme vient de la division du problème, comme dans la recherche dichotomique et les index. Le tri coûte O(n log n), et l'ajout dans un tableau dynamique est en O(1) amorti. On échange souvent mémoire contre temps, et les constantes, comme la localité, comptent pour un n donné. La même lecture s'applique aux systèmes : N+1 requêtes, parcours complets, pagination par décalage. La récursion naïve et certaines expressions régulières explosent exponentiellement. On teste avec des volumes réalistes et l'on borne les entrées.

</aside>
