---
book: "java"
number: 17
title: "Streams API"
goal: "Transformer des données avec map, filter, reduce et les collectors, et éviter les pièges des streams."
part: "Collections et style fonctionnel"
---

Enchaîner `filter`, `map` et `reduce` sur un tableau est un réflexe de tout développeur front-end : on filtre les commandes payées, on extrait leurs montants, on les additionne, en trois lignes et sans boucle. Java offre la même expressivité avec la **Streams API**, introduite en Java 8 en même temps que les lambdas présentées au chapitre 16. Les noms des opérations sont souvent identiques, mais le modèle d'exécution diffère profondément. Un stream n'est pas une collection : c'est une description de traitement, paresseuse, qui ne s'exécute qu'au moment où on demande un résultat, et qui ne se consomme qu'une fois. Les regroupements, que l'on écrit en JavaScript avec `reduce` ou `Object.groupBy`, passent par les **collecteurs**. Ce chapitre compare les deux mondes, présente les opérations et collecteurs les plus utiles, les streams de primitifs, les gatherers de Java 24, et les pièges qui font préférer parfois une simple boucle.

## Du tableau JavaScript au pipeline Java

Voici le même traitement dans les deux langages : le total des commandes payées d'un client.

```typescript
const total = commandes
  .filter(c => c.clientId === "C42" && c.statut === "PAYEE")
  .map(c => c.montant)
  .reduce((a, b) => a + b, 0);
```

```java
BigDecimal total = commandes.stream()
        .filter(c -> c.clientId().equals("C42"))
        .filter(c -> c.statut() == StatutCommande.PAYEE)
        .map(Commande::montant)
        .reduce(BigDecimal.ZERO, BigDecimal::add);
```

La structure est identique, avec deux différences visibles. Il faut d'abord ouvrir un stream à partir de la collection avec `stream()` : les méthodes ne sont pas définies sur `List` elle-même. Ensuite, un pipeline se compose de trois parties : une **source** (la collection), des **opérations intermédiaires** (`filter`, `map`) qui renvoient un nouveau stream, et une **opération terminale** (`reduce`) qui produit le résultat. Les montants sont des `BigDecimal`, que le chapitre 19 justifie : on les additionne avec `reduce` et la référence `BigDecimal::add`.

En JavaScript, chaque appel de `filter` ou `map` construit un tableau intermédiaire complet. En Java, aucun stockage intermédiaire n'est créé : chaque élément traverse toute la chaîne avant que le suivant ne commence.

## Paresse et opérations terminales

Une opération intermédiaire ne fait rien par elle-même : elle enregistre une étape. Sans opération terminale, le pipeline ne s'exécute jamais.

```java
Stream<Commande> payees = commandes.stream()
        .filter(c -> {
            System.out.println("test de " + c.numero());
            return c.estPayee();
        });
// rien n'est affiché à ce stade

Optional<Commande> premiere = payees.findFirst(); // le filtrage commence ici
```

Cette paresse permet le **court-circuit** : `findFirst`, `anyMatch` ou `limit` arrêtent le traitement dès que le résultat est connu. Dans l'exemple, si la première commande est payée, une seule ligne est affichée, quelle que soit la taille de la liste. C'est aussi ce qui permet de manipuler des streams infinis, comme on le verra avec `Stream.iterate`. Les versions récentes de JavaScript ont ajouté des méthodes comparables sur les itérateurs (`Iterator.prototype.map`, `filter`, `take`), elles aussi paresseuses : c'est le modèle mental le plus proche des streams.

Un stream se consomme **une seule fois**. Une fois l'opération terminale exécutée, toute nouvelle utilisation lève une `IllegalStateException` : « stream has already been operated upon or closed ». On ne stocke donc pas un stream dans un champ ou une variable pour le réutiliser : on conserve la collection source, ou un `Supplier<Stream<T>>` si l'on a vraiment besoin de recréer le pipeline.

## Les opérations intermédiaires courantes

```java
List<String> references = commandes.stream()
        .flatMap(c -> c.lignes().stream())         // aplatit les lignes de toutes les commandes
        .map(Ligne::reference)
        .distinct()                                 // s'appuie sur equals et hashCode
        .sorted()                                   // ordre naturel
        .limit(10)
        .toList();

List<Client> clientsTries = clients.stream()
        .sorted(Comparator.comparing(Client::ville).thenComparing(Client::nom))
        .skip(20)                                   // pagination : sauter 20 éléments
        .limit(10)
        .toList();
```

- `map` et `filter` se comportent comme en JavaScript.
- `flatMap` attend une fonction qui renvoie un **stream** et non une collection : on écrit `c -> c.lignes().stream()`. Le `flatMap` de JavaScript accepte un tableau ; c'est la seule différence.
- `distinct` élimine les doublons selon `equals` et `hashCode`, dont le chapitre 12 décrit le contrat, là où un `new Set(...)` JavaScript compare les objets par référence.
- `sorted()` sans argument utilise l'ordre naturel des éléments, qui doivent implémenter `Comparable` ; sinon on lui passe un `Comparator`. Contrairement à `Array.prototype.sort`, il ne modifie pas la source.
- `limit` et `skip` correspondent à `slice`. `takeWhile` et `dropWhile` gardent ou sautent des éléments tant qu'une condition est vraie.
- `peek` exécute une action sur chaque élément sans le modifier ; il est prévu pour le débogage et ne doit pas porter de logique.

## Les opérations terminales

```java
boolean auMoinsUneEnRetard = livraisons.stream().anyMatch(Livraison::estEnRetard);
boolean toutesLivrees = livraisons.stream().allMatch(Livraison::estLivree);
boolean aucuneAnnulee = livraisons.stream().noneMatch(Livraison::estAnnulee);

Optional<Commande> plusGrosse = commandes.stream().max(Comparator.comparing(Commande::montant));
Optional<Client> premierBelge = clients.stream().filter(c -> c.pays().equals("BE")).findFirst();
long nombre = commandes.stream().filter(Commande::estPayee).count();

List<Commande> payees = commandes.stream().filter(Commande::estPayee).toList();
```

`anyMatch`, `allMatch` et `noneMatch` correspondent à `some`, `every` et à la négation de `some`. `findFirst`, `min` et `max` ne renvoient pas `undefined` quand le stream est vide, mais un `Optional`, sujet du chapitre 10 : `premierBelge.map(Client::nom).orElse("aucun")`.

Pour récupérer une liste, deux formes coexistent. `toList()`, disponible depuis Java 16, renvoie une liste non modifiable. `collect(Collectors.toList())`, la forme historique, renvoie une liste dont la spécification ne garantit ni le type ni la modifiabilité (en pratique une `ArrayList`). Dans du code nouveau, on utilise `toList()` ; si on a besoin d'une liste modifiable, on l'écrit explicitement avec `collect(Collectors.toCollection(ArrayList::new))`. Le changement n'est pas neutre lors d'une migration : un code qui ajoutait des éléments à la liste renvoyée par `Collectors.toList()` lève une `UnsupportedOperationException` avec `toList()`.

`forEach` est aussi une opération terminale, mais si le seul but est d'appliquer une action à chaque élément d'une collection, `commandes.forEach(...)` ou une boucle `for` suffisent : ouvrir un stream n'apporte rien.

## Les collecteurs : regrouper, partitionner, indexer

`collect` reçoit un **collecteur**, une recette d'accumulation fournie par la classe utilitaire `Collectors`. C'est là que les streams dépassent nettement les méthodes de tableau JavaScript.

```java
// Map<String, List<Commande>> : l'équivalent de Object.groupBy
Map<String, List<Commande>> parClient = commandes.stream()
        .collect(Collectors.groupingBy(Commande::clientId));

// collecteur aval : compter, additionner, transformer
Map<StatutCommande, Long> nombreParStatut = commandes.stream()
        .collect(Collectors.groupingBy(Commande::statut, Collectors.counting()));

Map<String, Set<String>> villesParPays = clients.stream()
        .collect(Collectors.groupingBy(Client::pays,
                Collectors.mapping(Client::ville, Collectors.toSet())));

Map<String, BigDecimal> caParClient = commandes.stream()
        .collect(Collectors.groupingBy(Commande::clientId,
                Collectors.reducing(BigDecimal.ZERO, Commande::montant, BigDecimal::add)));

// deux groupes, true et false, toujours présents
Map<Boolean, List<Livraison>> enRetardOuNon = livraisons.stream()
        .collect(Collectors.partitioningBy(Livraison::estEnRetard));

// chaîne : "CMD-1, CMD-2, CMD-3"
String liste = commandes.stream().map(Commande::numero).collect(Collectors.joining(", "));
```

`groupingBy` accepte un second argument, le **collecteur aval**, appliqué à chaque groupe : `counting`, `summingInt`, `averagingDouble`, `mapping`, `toSet`, `reducing`… Par défaut, le résultat est une `HashMap` sans ordre garanti ; pour des groupes triés, on fournit la fabrique de la table : `groupingBy(Commande::clientId, TreeMap::new, Collectors.toList())`. `partitioningBy` est un `groupingBy` spécialisé sur un prédicat, dont le résultat contient toujours les clés `true` et `false`, même vides.

`toMap` construit un index, et cache le piège le plus fréquent des collecteurs.

```java
// IllegalStateException si deux clients ont le même email
Map<String, Client> parEmail = clients.stream()
        .collect(Collectors.toMap(Client::email, Function.identity()));

// avec une fonction de fusion : on garde le plus récent
Map<String, Client> parEmailSur = clients.stream()
        .collect(Collectors.toMap(
                Client::email,
                Function.identity(),
                (existant, nouveau) -> nouveau.creeLe().isAfter(existant.creeLe()) ? nouveau : existant,
                LinkedHashMap::new));
```

Sans troisième argument, `toMap` lève une `IllegalStateException` (« Duplicate key ») dès que deux éléments produisent la même clé. Le code fonctionne en test avec des données propres, puis échoue en production le jour où un doublon apparaît. Il faut donc se poser la question à chaque `toMap` : les clés sont-elles garanties uniques ? Sinon, on fournit une fonction de fusion, ou on utilise `groupingBy`. `toMap` lève aussi une `NullPointerException` si une valeur est `null`.

## Les streams de primitifs

`Stream<Integer>` emballe chaque nombre dans un objet. Pour les calculs numériques, `IntStream`, `LongStream` et `DoubleStream` travaillent sur des primitifs et offrent des opérations arithmétiques directes.

```java
int articles = commandes.stream()
        .flatMap(c -> c.lignes().stream())
        .mapToInt(Ligne::quantite)      // Stream<Ligne> vers IntStream
        .sum();

OptionalDouble moyenne = livraisons.stream()
        .mapToInt(Livraison::dureeEnJours)
        .average();                     // vide si aucune livraison

IntSummaryStatistics stats = livraisons.stream()
        .mapToInt(Livraison::dureeEnJours)
        .summaryStatistics();           // min, max, moyenne, somme, nombre en un passage

IntStream.range(0, 5).forEach(i -> System.out.println("page " + i));   // 0 à 4
List<Integer> pages = IntStream.rangeClosed(1, 5).boxed().toList();      // 1 à 5
```

`mapToInt`, `mapToLong` et `mapToDouble` passent à un stream primitif, `boxed()` et `mapToObj` en reviennent. `average()` renvoie un `OptionalDouble`, car la moyenne d'un stream vide n'existe pas : JavaScript renverrait `NaN`. `IntStream.range` remplace avantageusement les boucles `for` d'indices quand on veut produire une séquence. Pour les montants, on n'utilise ni `DoubleStream` ni `sum()` : on reste en `BigDecimal` avec `reduce`, comme plus haut.

## Créer des streams et les gatherers de Java 24

Un stream ne vient pas forcément d'une collection.

```java
Stream<String> statuts = Stream.of("BROUILLON", "ENVOYEE", "PAYEE");
IntStream depuisTableau = Arrays.stream(new int[] {3, 1, 2});

// équivalent d'une boucle for : graine, condition de continuation, pas (Java 9)
Stream<LocalDate> echeances = Stream.iterate(
        LocalDate.of(2026, 1, 1),
        d -> d.getYear() == 2026,
        d -> d.plusMonths(1));

// stream infini, borné par limit
List<String> identifiants = Stream.generate(() -> UUID.randomUUID().toString())
        .limit(3)
        .toList();
```

La forme à deux arguments de `Stream.iterate`, sans condition, produit un stream infini qu'il faut borner avec `limit` ou `takeWhile`. `Files.lines(chemin)` produit les lignes d'un fichier ; il tient un fichier ouvert et doit être fermé, idéalement avec un `try` avec ressources, comme le montre le chapitre 11.

Java 24 a finalisé les **gatherers**, des opérations intermédiaires personnalisables qu'on branche avec `gather`. Ils comblent un manque ancien : les opérations qui dépendent des éléments précédents, comme le découpage en fenêtres ou les cumuls, n'avaient pas d'équivalent simple. La classe `Gatherers` en fournit quelques-uns prêts à l'emploi.

```java
// Java 24 et suivants : lots de 100 commandes à envoyer
List<List<Commande>> lots = commandes.stream()
        .gather(Gatherers.windowFixed(100))
        .toList();

// fenêtres glissantes de 3 jours, puis cumul des ventes
Stream<List<Integer>> fenetres = ventesParJour.stream().gather(Gatherers.windowSliding(3));
Stream<Integer> cumul = ventesParJour.stream().gather(Gatherers.scan(() -> 0, Integer::sum));
```

`windowFixed`, `windowSliding`, `scan`, `fold` et `mapConcurrent` couvrent la plupart des besoins. Sur un projet en Java 21, ces opérations s'écrivent encore avec une boucle classique.

## Les pièges des streams

**Les effets de bord.** Une lambda de stream ne devrait pas modifier un état extérieur. Le code suivant fonctionne, mais il détourne l'outil et casse dès que le stream devient parallèle.

```java
List<String> emails = new ArrayList<>();
clients.stream().filter(Client::estActif).forEach(c -> emails.add(c.email())); // à éviter

List<String> emailsCorrect = clients.stream().filter(Client::estActif).map(Client::email).toList();
```

Pour la même raison, on ne met pas de logique dans `peek` : l'implémentation peut sauter des étapes. Depuis Java 9, `count()` peut ainsi ne pas exécuter le pipeline du tout si la taille est connue d'avance, et les `peek` ne s'exécutent alors jamais.

**Les streams parallèles.** Remplacer `stream()` par `parallelStream()` répartit le travail sur plusieurs fils d'exécution du pool commun. Dans une application serveur qui traite déjà de nombreuses requêtes en parallèle, le gain est rarement au rendez-vous et le pool commun est partagé avec le reste de l'application. Le parallélisme n'aide que pour des calculs coûteux sur de gros volumes, sans entrée-sortie, et se mesure. Les chapitres 21 et 22 présentent de meilleurs outils pour la concurrence.

**La lisibilité.** Un pipeline de trois ou quatre étapes est plus lisible qu'une boucle. Un pipeline de quinze lignes avec des collecteurs imbriqués, des `Optional` dépliés et des lambdas de dix lignes ne l'est plus. Une boucle `for` reste préférable quand il faut sortir tôt avec plusieurs conditions, modifier plusieurs accumulateurs à la fois, gérer des exceptions vérifiées, difficulté décrite au chapitre 16, ou déboguer pas à pas. Extraire les lambdas longues en méthodes nommées et les références de méthodes rendent la plupart des pipelines lisibles.

<aside class="key-takeaways">

Un stream décrit un traitement en trois parties, une source, des opérations intermédiaires et une opération terminale ; il est paresseux, ne crée aucune collection intermédiaire et ne se consomme qu'une fois. `map`, `filter`, `flatMap` (qui attend un stream), `distinct`, `sorted` et `limit` ressemblent aux méthodes de tableau JavaScript, et `findFirst`, `min` et `max` renvoient un `Optional`. `toList()` produit une liste non modifiable, contrairement à l'ancien `Collectors.toList()`. Les collecteurs `groupingBy`, `partitioningBy`, `toMap` et `joining` couvrent regroupements et index, avec des collecteurs aval comme `counting` ou `mapping` ; `toMap` échoue sur une clé dupliquée sans fonction de fusion. Les streams primitifs `IntStream` et consorts évitent l'emballage et offrent `sum`, `average` et `range`, et Java 24 ajoute les gatherers pour les fenêtres et les cumuls. On évite les effets de bord et les streams parallèles par défaut, et on revient à une boucle quand le pipeline devient illisible.

</aside>
