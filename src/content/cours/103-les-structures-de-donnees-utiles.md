---
numero: 103
titre: "Les structures de données utiles"
objectif: "Hash map, arbre, tas, graphe : savoir laquelle choisir et pourquoi."
partie: "XII"
---

Le chapitre 102 a montré qu'un même problème peut coûter O(n²) ou O(n) selon la façon dont on range les données. Le choix d'une **structure de données** est souvent la décision qui fixe la complexité d'un programme : une recherche dans une liste ou dans une table de hachage, un tri complet ou un tas, un parcours de tableau ou un graphe. Ce chapitre passe en revue les structures qu'un développeur rencontre réellement, des plus simples aux plus spécialisées, en insistant sur la question pratique : quelles opérations rend-elle rapides, lesquelles rend-elle lentes, et où la trouve-t-on déjà, dans les bibliothèques standard, les bases de données et le navigateur.

## Choisir par les opérations

Une structure de données n'est ni bonne ni mauvaise dans l'absolu : elle rend certaines opérations rapides au prix d'autres. Le choix part donc des opérations dont le programme a besoin, et de leur fréquence : accès par position, recherche par clé, insertion, suppression, parcours dans l'ordre, extraction du minimum, recherche par préfixe.

```javascript
Structure          Recherche    Ajout         Ordre conservé
Tableau            O(n)         fin O(1)*     insertion
Tableau trié       O(log n)     O(n)          trié
Liste chaînée      O(n)         tête O(1)     insertion
Table de hachage   O(1)*        O(1)*         aucun
Arbre équilibré    O(log n)     O(log n)      trié
Tas                min O(1)     O(log n)      partiel
Trie               O(k)         O(k)          par préfixe
* en moyenne ou amorti ; k = longueur de la clé
```

Dans la pratique, le tableau et la table de hachage couvrent l'immense majorité des besoins. Les autres structures interviennent quand un besoin précis apparaît : données triées, priorités, préfixes, relations.

## Le tableau

Le **tableau** range ses éléments de façon contiguë en mémoire. L'accès par indice est en O(1), puisque l'adresse se calcule directement, et le parcours profite pleinement des caches du processeur grâce à la localité vue au chapitre 102. L'ajout en fin est en O(1) amorti pour un tableau dynamique comme `ArrayList` ou un tableau JavaScript. En revanche, l'insertion ou la suppression au début ou au milieu décale tous les éléments suivants, en O(n), et la recherche d'une valeur impose un parcours.

Un tableau **trié** permet la recherche dichotomique en O(log n), au prix d'insertions en O(n). C'est un bon choix pour des données lues souvent et modifiées rarement, comme une table de référence chargée au démarrage. Pour la plupart des collections d'un programme, le tableau reste le choix par défaut : simple, compact et rapide pour de petites ou moyennes tailles.

## La liste chaînée, les piles et les files

La **liste chaînée** relie des nœuds dispersés en mémoire par des pointeurs. Elle insère ou supprime en O(1) à un endroit connu, mais accède au k-ième élément en O(k) et parcourt lentement à cause des défauts de cache. Dans les langages de haut niveau, elle est rarement le bon choix : `LinkedList` en Java est presque toujours battue par `ArrayList` ou `ArrayDeque`. On la retrouve surtout à l'intérieur d'autres structures, comme les compartiments d'une table de hachage ou la liste d'un cache LRU.

La **pile** (dernier entré, premier sorti) et la **file** (premier entré, premier sorti) sont des comportements plus que des structures. La pile sert à la pile d'appels (chapitre 75), à l'annulation du chapitre 62, au parcours en profondeur et à l'analyse d'expressions imbriquées. La file sert au parcours en largeur, aux tâches en attente et, à l'échelle d'un système, aux files de messages du chapitre 42. Une file s'implémente avec un tampon circulaire, comme `ArrayDeque` en Java. En JavaScript, `shift` sur un tableau décale tous les éléments, en O(n) : une file de milliers d'éléments vidée par `shift` devient quadratique, et l'on préfère un indice de tête qui avance.

## La table de hachage

La **table de hachage**, `HashMap` en Java, `Map` en JavaScript, `dict` en Python, associe des clés à des valeurs avec un accès moyen en O(1). Une **fonction de hachage** transforme la clé en un entier, qui désigne un compartiment dans un tableau. Deux clés différentes peuvent tomber dans le même compartiment : c'est une **collision**, gérée par une petite liste ou un petit arbre par compartiment. Quand le **facteur de charge**, rapport entre le nombre d'entrées et le nombre de compartiments, dépasse un seuil (0,75 en Java), la table double de taille et redistribue ses entrées, d'où le coût amorti.

Le bon fonctionnement repose sur un contrat : deux clés égales doivent avoir la même empreinte. En Java, une classe utilisée comme clé doit redéfinir `equals` et `hashCode` de façon cohérente, ce que les records font automatiquement.

```java
// Un record définit equals et hashCode à partir des champs
record CleStock(String produit, String entrepot) {}

Map<CleStock, Integer> stock = new HashMap<>();
stock.put(new CleStock("P42", "Lille"), 12);
Integer qte = stock.get(new CleStock("P42", "Lille")); // 12
```

Deux pièges reviennent. Modifier un objet après l'avoir utilisé comme clé change son empreinte : l'entrée devient introuvable, d'où l'intérêt des clés immuables (chapitre 65). En JavaScript, `Map` compare les objets par référence : deux objets `{ id: 1 }` distincts sont deux clés différentes, et l'on utilise une clé primitive comme une chaîne. Enfin, une table de hachage alimentée par des clés choisies par un attaquant peut être saturée de collisions ; les langages modernes y répondent par des empreintes aléatoires ou des compartiments en arbre.

## Les ensembles

Un **ensemble** est une table de hachage sans valeurs : il garantit l'unicité et teste l'appartenance en O(1). C'est la correction habituelle du quadratique caché du chapitre 102. `HashSet` en Java et `Set` en JavaScript couvrent ce besoin ; `LinkedHashSet` et le `Set` de JavaScript conservent en plus l'ordre d'insertion. Les opérations ensemblistes, union, intersection, différence, se calculent en temps linéaire, ce qui permet par exemple de comparer deux listes de permissions ou de détecter les éléments ajoutés et retirés entre deux versions d'une liste.

## Les arbres équilibrés et l'arbre B

Un **arbre binaire de recherche** range chaque valeur de façon que les plus petites soient à gauche et les plus grandes à droite. La recherche descend l'arbre en O(hauteur). Si les valeurs arrivent déjà triées, l'arbre dégénère en liste et la hauteur devient n ; les **arbres équilibrés**, comme les arbres rouge-noir, se réorganisent à chaque insertion pour garder une hauteur en O(log n). En Java, `TreeMap` et `TreeSet` en sont l'implémentation : un peu plus lents qu'une table de hachage, ils conservent les clés triées et répondent aux requêtes que le hachage ne sait pas traiter, comme la plus petite clé supérieure à une valeur, ou toutes les clés d'une plage.

L'**arbre B**, présenté au chapitre 14, adapte cette idée au disque : chaque nœud occupe une page et contient des centaines de clés, si bien qu'un arbre de trois ou quatre niveaux indexe des milliards de lignes. Les arbres LSM du chapitre 13 font un autre compromis, favorable aux écritures. Les arbres sont aussi partout sous forme hiérarchique : arborescence de fichiers, DOM, arbre syntaxique d'un compilateur, objets Git du chapitre 89.

## Le tas et la file de priorité

Un **tas** est un arbre binaire presque complet, rangé dans un tableau, où chaque parent est plus petit que ses enfants. Le minimum est toujours à la racine, en O(1) ; l'insertion et l'extraction du minimum coûtent O(log n). Il implémente la **file de priorité** : `PriorityQueue` en Java, les ordonnanceurs de tâches, les minuteries d'une boucle d'événements, l'algorithme de plus court chemin de Dijkstra.

Le tas est surtout utile pour garder les **k meilleurs** éléments d'un grand ensemble sans tout trier. On garde un tas de taille k ; chaque nouvel élément y entre et le plus petit en sort.

```java
// Les 10 ventes les plus importantes parmi n : O(n log 10)
PriorityQueue<Vente> tas = new PriorityQueue<>(
    Comparator.comparingLong(Vente::quantite));
for (Vente v : ventes) {
    tas.offer(v);
    if (tas.size() > 10) tas.poll(); // retire la plus petite
}
```

La mémoire reste en O(k), ce qui permet de traiter un flux de données sans le charger entièrement.

## Le trie

Un **trie**, ou arbre préfixe, range des chaînes caractère par caractère : chaque nœud correspond à un préfixe, et tous les mots qui partagent un début partagent un chemin. La recherche d'un mot coûte O(k), où k est la longueur du mot, indépendamment du nombre de mots stockés, et l'énumération de tous les mots commençant par un préfixe est directe. C'est la structure de l'**autocomplétion**, des tables de routage IP (chapitre 2) et des routeurs HTTP qui associent `/produits/:id` à un gestionnaire. Pour une autocomplétion sur quelques milliers de termes côté navigateur, un tableau trié avec recherche dichotomique suffit souvent ; le trie devient intéressant pour de gros volumes ou des recherches très fréquentes.

## Les graphes

Un **graphe** est un ensemble de sommets reliés par des arêtes, orientées ou non, éventuellement pondérées. Il modélise tout ce qui est relation : dépendances entre packages ou projets (chapitre 90), réseau de services, liens entre pages, relations sociales, itinéraires. On le représente le plus souvent par une **liste d'adjacence**, une table qui associe à chaque sommet la liste de ses voisins, économe pour les graphes peu denses ; la **matrice d'adjacence**, tableau n × n, convient aux graphes denses.

Quelques algorithmes reviennent constamment. Le **parcours en largeur** utilise une file et trouve le plus court chemin en nombre d'arêtes ; le **parcours en profondeur** utilise une pile ou la récursion et détecte les cycles. Le **tri topologique** ordonne un graphe orienté sans cycle de façon que chaque sommet vienne après ceux dont il dépend : c'est l'ordre de construction d'un monorepo, d'installation de packages, ou d'application des ressources de Terraform (chapitre 88).

```javascript
// Ordre de construction : chaque projet après ses dépendances
function ordreTopologique(
  deps: Map<string, string[]>,
): string[] {
  const restants = new Map<string, number>();
  const dependants = new Map<string, string[]>();
  for (const [projet, liste] of deps) {
    restants.set(projet, liste.length);
    for (const d of liste) {
      if (!dependants.has(d)) dependants.set(d, []);
      dependants.get(d)!.push(projet);
    }
  }
  const prets = [...deps.keys()]
    .filter((p) => restants.get(p) === 0);
  const ordre: string[] = [];
  while (prets.length > 0) {
    const p = prets.pop()!;
    ordre.push(p);
    for (const suivant of dependants.get(p) ?? []) {
      const r = restants.get(suivant)! - 1;
      restants.set(suivant, r);
      if (r === 0) prets.push(suivant);
    }
  }
  if (ordre.length < deps.size) throw new Error("cycle");
  return ordre;
}
```

L'algorithme compte pour chaque projet ses dépendances non encore traitées, part des projets qui n'en ont aucune, et libère les suivants au fur et à mesure. Il s'exécute en O(sommets + arêtes) ; s'il reste des projets non traités à la fin, le graphe contient un cycle.

## Les structures probabilistes

Certaines structures acceptent une petite erreur en échange d'une mémoire minuscule. Le **filtre de Bloom** répond à la question « cet élément a-t-il déjà été vu ? » avec deux réponses possibles : « certainement pas » ou « probablement ». Quelques bits par élément suffisent. Les bases de données à arbres LSM l'utilisent pour éviter de lire sur disque les fichiers qui ne contiennent pas une clé ; un service peut l'utiliser pour écarter rapidement les identifiants inconnus avant une requête coûteuse. **HyperLogLog**, disponible dans Redis, estime le nombre d'éléments distincts d'un ensemble, comme le nombre de visiteurs uniques, avec environ 1 % d'erreur et douze kilooctets de mémoire, quelle que soit la taille de l'ensemble. Ces structures conviennent aux statistiques et aux filtres préalables, jamais aux décisions qui exigent une réponse exacte.

## Les structures immuables

Les structures **persistantes** du chapitre 65 ne modifient jamais une version existante : chaque modification produit une nouvelle version qui partage la plus grande partie de sa structure avec l'ancienne. Une liste ou une table immuable bien conçue, généralement fondée sur des arbres à fort facteur de branchement, offre des mises à jour en O(log n) avec une base très grande, donc presque constantes, et un instantané gratuit de chaque état. Immer obtient un effet comparable en copiant uniquement le chemin modifié d'un objet. Ce partage structurel explique pourquoi la comparaison par référence de React, qui teste `ancien !== nouveau`, suffit à détecter un changement sans parcourir les données.

## Pièges courants

Le premier piège est le tableau utilisé comme ensemble ou comme index, avec des recherches linéaires répétées. Le deuxième est la clé de hachage mutable, ou une classe Java utilisée comme clé sans `equals` et `hashCode`. Le troisième est l'objet JavaScript utilisé comme clé de `Map`, comparé par référence. Le quatrième est la file vidée par `shift`, qui devient quadratique. Le cinquième est de trier entièrement une collection pour en extraire les premiers éléments, là où un tas suffit. Le sixième est de supposer un ordre d'itération à une table de hachage qui n'en garantit aucun. Le septième est de choisir une structure sophistiquée pour quelques dizaines d'éléments, où un tableau serait plus rapide et plus lisible. Le dernier est d'utiliser une structure probabiliste pour une décision qui exige l'exactitude.

## Côté frontend

Le **DOM** est un arbre, et React en maintient une représentation qu'il compare à chaque rendu. L'algorithme de réconciliation évite une comparaison générale d'arbres, coûteuse, grâce à deux hypothèses : des éléments de types différents produisent des arbres différents, et les **clés** identifient les enfants d'une liste. Une clé stable permet de retrouver chaque élément en temps constant, comme dans une table de hachage ; un indice de tableau utilisé comme clé casse cette correspondance dès qu'on insère ou trie.

Les données d'une application gagnent à être **normalisées** : une table par type d'entité, indexée par identifiant, avec des listes d'identifiants pour l'ordre, comme le recommandent Redux et les caches de données. Un `Map` remplace un objet pour des clés dynamiques nombreuses, et conserve l'ordre d'insertion, ce qui permet d'écrire un cache LRU en quelques lignes. Un `Set` gère une sélection multiple. Les dépendances entre champs d'un formulaire, les étapes d'un parcours ou les modules d'une application forment des graphes, et le tri topologique donne l'ordre de calcul ou de chargement. Enfin, le `WeakMap` du chapitre 75 associe des données à des objets sans empêcher leur libération.

<aside class="retenir">

On choisit une structure par les opérations dont on a besoin. Le tableau, contigu et rapide à parcourir, est le choix par défaut ; trié, il permet la recherche dichotomique. La liste chaînée est rarement utile seule ; pile et file sont des comportements, et une file se vide sans `shift`. La table de hachage offre un accès moyen en O(1) grâce à une fonction de hachage, des compartiments et un redimensionnement amorti, à condition de respecter le contrat entre égalité et empreinte et d'utiliser des clés immuables. L'ensemble teste l'appartenance en temps constant. Les arbres équilibrés gardent les clés triées en O(log n), l'arbre B les adapte au disque. Le tas implémente la file de priorité et extrait les k meilleurs sans tri complet. Le trie sert l'autocomplétion et le routage. Les graphes modélisent les relations, avec parcours en largeur et en profondeur et tri topologique. Les structures probabilistes échangent un peu d'exactitude contre très peu de mémoire, et les structures persistantes partagent leur structure entre versions.

</aside>
