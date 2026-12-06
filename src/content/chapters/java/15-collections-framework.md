---
book: "java"
number: 15
title: "Collections Framework"
goal: "Choisir entre List, Set et Map et leurs implémentations, et utiliser les collections immuables."
part: "Collections et style fonctionnel"
---

En JavaScript, trois structures suffisent à presque tout : le tableau, qui sert à la fois de liste, de pile et de file, l'objet littéral ou la `Map` pour associer des clés à des valeurs, et le `Set` pour les valeurs uniques. On ne se demande jamais comment un tableau est implémenté : le moteur s'en charge. Java fait le choix inverse. Sa bibliothèque standard, le **Collections Framework**, sépare clairement les contrats (des interfaces comme `List`, `Set` et `Map`) des implémentations (`ArrayList`, `HashSet`, `TreeMap`…), et c'est au développeur de choisir l'implémentation dont les performances et les garanties d'ordre conviennent. Ce chapitre présente les trois familles et leurs implémentations courantes, leurs complexités, la différence entre collection immuable et vue non modifiable, l'API moderne des `Map`, les collections séquencées de Java 21 et les pièges de l'itération.

## Interfaces et implémentations

Le framework repose sur une hiérarchie d'interfaces. `Collection<E>` regroupe ce qui est commun à tout groupe d'éléments : `size`, `isEmpty`, `contains`, `add`, `remove`, l'itération. `List<E>` ajoute l'accès par position, `Set<E>` garantit l'unicité, `Queue<E>` et `Deque<E>` modélisent les files. `Map<K, V>` est à part : elle n'hérite pas de `Collection`, car elle contient des paires et non des éléments.

La convention est de déclarer les variables, les paramètres et les types de retour avec l'interface, et de ne nommer l'implémentation qu'au moment de la création.

```java
List<Commande> commandes = new ArrayList<>();
Set<String> codesPromo = new HashSet<>();
Map<String, Client> clientsParId = new HashMap<>();

public List<Commande> commandesEnRetard(List<Commande> commandes) {
    // le code appelant ne dépend pas de l'implémentation choisie ici
    ...
}
```

Le losange `<>` laisse le compilateur déduire les paramètres de type, vus au chapitre 9. Rappel du chapitre 5 : les génériques n'acceptent pas les types primitifs. On écrit `List<Integer>` et non `List<int>`, et chaque valeur est emballée dans un objet `Integer`, ce qui a un coût en mémoire pour de très grandes collections.

Les tableaux Java (`int[]`, `String[]`) existent toujours, mais ils ont une taille fixe et peu de méthodes. Ils servent dans du code de bas niveau, dans les signatures de `main` ou d'API anciennes. L'équivalent du tableau JavaScript dans le code applicatif est `ArrayList`.

| JavaScript | Java | Remarque |
| --- | --- | --- |
| `Array` | `ArrayList` | Taille variable, accès par index rapide |
| `Set` | `LinkedHashSet` | Le `Set` JS conserve l'ordre d'insertion |
| `Map` | `LinkedHashMap` | La `Map` JS conserve l'ordre d'insertion |
| objet littéral comme dictionnaire | `HashMap` | Clés de n'importe quel type en Java |
| tableau utilisé avec `push` et `pop` | `ArrayDeque` | Pile ou file efficace |

Le tableau montre une première surprise : l'équivalent le plus fidèle de `Map` et `Set` en JavaScript n'est pas `HashMap` et `HashSet`, dont l'ordre de parcours n'est pas spécifié, mais leurs variantes `Linked`.

## Les listes : ArrayList et LinkedList

`ArrayList` stocke ses éléments dans un tableau interne qu'elle agrandit au besoin. L'accès par index (`get(i)`) est en temps constant, l'ajout en fin (`add`) l'est aussi en moyenne (temps constant amorti, car le tableau est parfois recopié dans un plus grand), mais l'insertion ou la suppression au début ou au milieu oblige à décaler tous les éléments suivants, en O(n).

`LinkedList` est une liste doublement chaînée. Elle insère et supprime en temps constant aux extrémités, mais l'accès par index exige de parcourir les maillons, en O(n), et chaque élément occupe un nœud séparé en mémoire, ce qui la rend peu favorable au cache du processeur. Dans la pratique, `ArrayList` est plus rapide dans l'immense majorité des cas, même pour des insertions fréquentes, et `ArrayDeque` est meilleure pour une file. On rencontre `LinkedList` dans du code ancien ; il n'y a presque jamais de raison d'en créer.

```java
List<String> references = new ArrayList<>();
references.add("CMD-001");
references.add("CMD-002");
references.add(0, "CMD-000");          // insertion en tête, O(n)
String premiere = references.get(0);   // O(1)
references.set(1, "CMD-001-bis");      // remplacement
references.remove("CMD-002");          // suppression par valeur, O(n)
boolean presente = references.contains("CMD-000"); // parcours, O(n)
```

Un piège classique concerne `List<Integer>` : `remove` existe en deux versions, `remove(int index)` et `remove(Object o)`. L'appel `quantites.remove(3)` supprime l'élément d'index 3, pas la valeur 3. Pour retirer la valeur, il faut écrire `quantites.remove(Integer.valueOf(3))`.

## Les ensembles : HashSet, LinkedHashSet, TreeSet

Un `Set` refuse les doublons. Pour savoir si deux éléments sont identiques, il s'appuie sur `equals` et `hashCode`, dont le chapitre 12 détaille le contrat. Contrairement au `Set` JavaScript, qui compare les objets par référence, un `Set` Java compare par valeur dès que la classe redéfinit ces méthodes, ce que font les records. Deux `new Adresse("Rue Haute 12", "7800", "Ath")` distinctes ne comptent donc qu'une fois.

- `HashSet` : ajout, suppression et recherche en temps constant en moyenne. L'ordre de parcours n'est pas spécifié et peut changer quand l'ensemble grandit.
- `LinkedHashSet` : mêmes performances, avec un chaînage supplémentaire qui conserve l'ordre d'insertion. C'est le comportement du `Set` JavaScript.
- `TreeSet` : éléments maintenus triés, selon leur ordre naturel (`Comparable`) ou un `Comparator` fourni. Les opérations sont en O(log n). Il offre des méthodes de navigation comme `first`, `last`, `ceiling` (le plus petit élément supérieur ou égal) ou `headSet`.

```java
Set<String> categories = new LinkedHashSet<>(List.of("livres", "jeux", "livres", "musique"));
// [livres, jeux, musique] : doublon éliminé, ordre d'insertion conservé

NavigableSet<LocalDate> joursDeLivraison = new TreeSet<>(dates);
LocalDate prochaine = joursDeLivraison.ceiling(LocalDate.now()); // null si aucune
```

Attention : un `TreeSet` n'utilise pas `equals` mais le résultat de la comparaison. Si le `Comparator` renvoie 0 pour deux éléments différents, par exemple deux clients de même nom, le second est considéré comme un doublon et ignoré.

## Les tables associatives : HashMap, LinkedHashMap, TreeMap

Les trois implémentations de `Map` suivent la même logique que les ensembles : `HashMap` pour la performance sans ordre garanti, `LinkedHashMap` pour l'ordre d'insertion, `TreeMap` pour des clés triées et des méthodes de navigation (`firstKey`, `floorEntry`, `subMap`). Les clés obéissent aux mêmes règles que les éléments d'un `Set` : `equals` et `hashCode` cohérents, et surtout des clés qui ne changent pas après leur insertion. Une clé modifiable dont le `hashCode` change devient introuvable, comme l'explique le chapitre 12.

L'API de `Map` s'est beaucoup enrichie depuis Java 8, et les méthodes modernes remplacent avantageusement les vieilles séquences « tester puis insérer ».

```java
Map<String, Integer> stock = new HashMap<>();
stock.put("SKU-1", 10);

int quantite = stock.getOrDefault("SKU-2", 0);  // 0 si la clé est absente
stock.putIfAbsent("SKU-2", 0);                  // n'écrase pas une valeur existante

// compter des occurrences : ajoute 1, ou initialise à 1 si la clé est absente
stock.merge("SKU-1", 1, Integer::sum);

// regrouper : crée la liste au premier accès, puis la renvoie
Map<String, List<Commande>> parClient = new HashMap<>();
for (Commande c : commandes) {
    parClient.computeIfAbsent(c.clientId(), id -> new ArrayList<>()).add(c);
}

// mettre à jour seulement si la clé existe
stock.computeIfPresent("SKU-1", (sku, q) -> q - 1);

// parcourir les paires
for (Map.Entry<String, Integer> entree : stock.entrySet()) {
    System.out.println(entree.getKey() + " : " + entree.getValue());
}
stock.forEach((sku, q) -> System.out.println(sku + " : " + q));
```

Sans `computeIfAbsent`, le regroupement s'écrivait en quatre lignes avec un `get`, un test de `null` et un `put`, forme qu'on croise encore souvent dans du code existant. Une subtilité de `merge` et des méthodes `compute` : si la fonction renvoie `null`, la clé est supprimée. Enfin, `get` renvoie `null` aussi bien pour une clé absente que pour une clé associée à `null` (que `HashMap` accepte) : `containsKey` lève l'ambiguïté, mais le plus simple est de ne jamais stocker de `null` dans une `Map`.

## Files et piles : ArrayDeque

`Deque` (pour *double-ended queue*) est une file à deux bouts. Son implémentation de référence, `ArrayDeque`, sert à la fois de pile et de file, avec des opérations en temps constant aux extrémités.

```java
Deque<Livraison> aTraiter = new ArrayDeque<>();
aTraiter.offerLast(livraison1);       // enfile en queue
aTraiter.offerLast(livraison2);
Livraison suivante = aTraiter.pollFirst(); // défile en tête, null si vide

Deque<String> historique = new ArrayDeque<>();
historique.push("/panier");           // empile
historique.push("/paiement");
String pagePrecedente = historique.pop(); // "/paiement"
```

Les méthodes vont par paires : `addFirst`, `removeFirst` et `getFirst` lèvent une exception si l'opération est impossible, tandis que `offerFirst`, `pollFirst` et `peekFirst` renvoient `false` ou `null`. `ArrayDeque` refuse les éléments `null`. Pour une file à priorité, comme des tâches traitées par ordre d'urgence, on utilise `PriorityQueue`, qui renvoie toujours le plus petit élément selon un `Comparator`.

## Collections immuables et vues non modifiables

Depuis Java 9, les fabriques `List.of`, `Set.of` et `Map.of` créent des collections **immuables** : toute tentative d'ajout, de suppression ou de remplacement lève une `UnsupportedOperationException`. Java 10 a ajouté `List.copyOf`, `Set.copyOf` et `Map.copyOf`, qui produisent une copie immuable d'une collection existante, et renvoient directement leur argument s'il est déjà immuable.

```java
List<String> statuts = List.of("BROUILLON", "ENVOYEE", "PAYEE");
Map<String, BigDecimal> tauxTva = Map.of("normal", new BigDecimal("0.21"), "reduit", new BigDecimal("0.06"));
Map<String, Integer> grand = Map.ofEntries(Map.entry("a", 1), Map.entry("b", 2));

statuts.add("ANNULEE"); // UnsupportedOperationException à l'exécution
```

Ces collections ont des règles strictes qu'il vaut mieux connaître : elles refusent `null` (en élément, en clé et en valeur), `Set.of` et `Map.of` lèvent une `IllegalArgumentException` en cas de doublon, et l'ordre de parcours de `Set.of` et `Map.of` n'est pas spécifié et peut varier d'une exécution à l'autre. `Map.of` accepte au plus dix paires ; au-delà, on utilise `Map.ofEntries`.

Il ne faut pas les confondre avec les **vues non modifiables** produites par `Collections.unmodifiableList(liste)` et ses variantes. Une vue interdit la modification à travers elle, mais elle reste branchée sur la liste d'origine : si quelqu'un modifie celle-ci, la vue reflète le changement. C'est utile pour exposer l'état interne d'un objet en lecture seule sans le copier, mais ce n'est pas une garantie d'immuabilité. Le chapitre 8 montre comment les copies défensives avec `List.copyOf` rendent un record réellement immuable.

Une troisième forme, héritée de Java 1.2, piège souvent : `Arrays.asList(...)` renvoie une liste de taille fixe, adossée au tableau. On peut remplacer un élément avec `set`, mais `add` et `remove` lèvent une `UnsupportedOperationException`. Le compilateur ne signale rien dans aucun de ces cas : l'interface `List` déclare `add` pour toutes les listes, et c'est l'implémentation qui refuse à l'exécution. Le système de types de Java ne distingue pas lecture seule et modifiable, contrairement à `ReadonlyArray` en TypeScript.

## Collections séquencées (Java 21)

Avant Java 21, obtenir le dernier élément d'une collection ordonnée dépendait de son type : `liste.get(liste.size() - 1)` pour une `List`, `deque.getLast()` pour une `Deque`, `sortedSet.last()` pour un `SortedSet`, et une boucle complète pour un `LinkedHashSet`. Java 21 a introduit des interfaces communes : `SequencedCollection`, `SequencedSet` et `SequencedMap`. `List`, `Deque`, `LinkedHashSet`, `TreeSet`, `LinkedHashMap` et `TreeMap` en héritent.

```java
List<Commande> historique = chargerHistorique();
Commande plusAncienne = historique.getFirst();
Commande plusRecente = historique.getLast();       // NoSuchElementException si vide
List<Commande> inverse = historique.reversed();    // vue inversée, sans copie

LinkedHashMap<String, Panier> paniers = new LinkedHashMap<>();
Map.Entry<String, Panier> premierPanier = paniers.firstEntry();
paniers.putLast("client-42", panier);              // place la paire en fin d'ordre
```

`reversed()` renvoie une vue : elle ne copie rien et reflète les modifications de la collection d'origine. Ces méthodes rendent le code plus lisible et plus proche de `at(-1)` en JavaScript, sans index négatif.

## Itérer et modifier : ConcurrentModificationException

Les collections se parcourent avec la boucle `for` améliorée, l'équivalent de `for...of`, ou avec `forEach` et une lambda, que présente le chapitre 16. Le piège vient de la modification pendant le parcours.

```java
// ConcurrentModificationException à l'exécution
for (Commande c : commandes) {
    if (c.estAnnulee()) {
        commandes.remove(c);
    }
}
```

Les itérateurs des collections standard sont dits *fail-fast* : la collection tient un compteur de modifications, et l'itérateur lève une `ConcurrentModificationException` dès qu'il détecte un changement qui ne passe pas par lui. Le nom trompe : aucun fil d'exécution concurrent n'est en jeu, il suffit d'une boucle. La détection est faite au mieux et n'est pas garantie dans tous les cas, ce qui rend le bug d'autant plus sournois. Les solutions correctes sont `removeIf`, l'itérateur explicite ou la construction d'une nouvelle collection.

```java
commandes.removeIf(Commande::estAnnulee);

Iterator<Commande> it = commandes.iterator();
while (it.hasNext()) {
    if (it.next().estAnnulee()) {
        it.remove(); // passe par l'itérateur, donc autorisé
    }
}

stock.entrySet().removeIf(e -> e.getValue() == 0);
liste.replaceAll(String::strip); // transforme chaque élément en place
```

Les collections présentées ici ne sont pas conçues pour être modifiées par plusieurs fils d'exécution à la fois. Les versions concurrentes, comme `ConcurrentHashMap`, sont traitées au chapitre 23.

## Formes legacy et choix en pratique

Le code ancien contient des classes antérieures au framework : `Vector` (une liste dont chaque méthode est synchronisée), `Hashtable` (son équivalent pour les tables), `Stack` (une pile qui hérite de `Vector`) et `Enumeration` (l'ancêtre de `Iterator`). Elles fonctionnent toujours, mais on les remplace par `ArrayList`, `HashMap` et `ArrayDeque`. On croise aussi des types bruts sans paramètre (`List liste = new ArrayList();`), antérieurs aux génériques, que le chapitre 9 décrit.

| Besoin | Implémentation | Complexité typique |
| --- | --- | --- |
| Liste ordonnée, accès par index | `ArrayList` | O(1) en lecture et ajout en fin |
| Unicité sans ordre | `HashSet` | O(1) en moyenne |
| Unicité avec ordre d'insertion | `LinkedHashSet` | O(1) en moyenne |
| Unicité et tri | `TreeSet` | O(log n) |
| Dictionnaire sans ordre | `HashMap` | O(1) en moyenne |
| Dictionnaire avec ordre d'insertion | `LinkedHashMap` | O(1) en moyenne |
| Dictionnaire trié, recherche par intervalle | `TreeMap` | O(log n) |
| Pile ou file | `ArrayDeque` | O(1) aux extrémités |
| Donnée constante ou copie défensive | `List.of`, `List.copyOf` | Immuable |

<aside class="key-takeaways">

Le Collections Framework sépare les interfaces `List`, `Set`, `Map` et `Deque` de leurs implémentations ; on déclare avec l'interface et on choisit l'implémentation à la création. `ArrayList`, `HashSet`, `HashMap` et `ArrayDeque` sont les choix par défaut, les variantes `Linked` conservent l'ordre d'insertion comme les `Map` et `Set` JavaScript, et les variantes `Tree` maintiennent un tri en O(log n). Les ensembles et les clés reposent sur `equals` et `hashCode`, et les clés ne doivent jamais changer après insertion. `List.of` et `List.copyOf` créent des collections immuables qui refusent `null`, alors qu'une vue non modifiable reflète toujours la collection d'origine. Les méthodes `getOrDefault`, `computeIfAbsent` et `merge` remplacent les séquences « tester puis insérer », et Java 21 apporte `getFirst`, `getLast` et `reversed` à toutes les collections ordonnées. Enfin, on ne supprime jamais un élément dans une boucle `for` : on utilise `removeIf` ou l'itérateur.

</aside>
