---
book: "java"
number: 11
title: "Exceptions"
goal: "Distinguer exceptions checked et unchecked, utiliser try-with-resources et savoir quoi lever et quand."
part: "Le langage vu depuis TypeScript"
---

En JavaScript, n'importe quelle valeur peut être levée avec `throw`, n'importe quelle fonction peut lever n'importe quoi, et rien dans une signature n'indique ce qui peut échouer. Le bloc `catch` reçoit une valeur de type `unknown`, qu'il faut inspecter. Java structure beaucoup plus les erreurs : seuls des objets d'une hiérarchie précise peuvent être levés, et une partie d'entre eux doivent être déclarés dans la signature des méthodes, sous peine d'erreur de compilation. Cette particularité, les **exceptions vérifiées**, est l'une des plus discutées du langage. Ce chapitre présente la hiérarchie des exceptions, la différence entre exceptions vérifiées et non vérifiées, la gestion des ressources avec try-with-resources, et les bonnes pratiques pour lever, attraper et lire une exception.

## La hiérarchie des exceptions

Tout ce qui peut être levé hérite de la classe `Throwable`, qui se divise en deux branches.

- **Error** représente des problèmes graves de la JVM elle-même, comme `OutOfMemoryError` ou `StackOverflowError`. Une application ne tente normalement pas de les attraper : il n'y a en général rien de raisonnable à faire.
- **Exception** représente des erreurs que l'application peut traiter. Elle se subdivise à son tour. Les sous-classes de `RuntimeException`, comme `NullPointerException`, `IllegalArgumentException` ou `IllegalStateException`, sont des **exceptions non vérifiées**. Toutes les autres, comme `IOException` ou `SQLException`, sont des **exceptions vérifiées**.

Chaque exception porte un message, une **trace d'appels**, la liste des méthodes en cours au moment où elle a été créée, et éventuellement une **cause**, l'exception qui l'a provoquée.

## Exceptions vérifiées et non vérifiées

Une exception vérifiée doit être traitée explicitement. Une méthode qui peut en lever une doit soit l'attraper, soit la déclarer avec `throws` dans sa signature, et le compilateur le vérifie à chaque appel.

```java
public String lireConfiguration(Path fichier) throws IOException {
    return Files.readString(fichier);
}
```

Tout code qui appelle `lireConfiguration` doit à son tour attraper `IOException` ou la déclarer. L'idée de départ était séduisante : rendre visibles dans les signatures les erreurs prévisibles, comme un fichier absent ou un réseau coupé, et forcer à y penser. En pratique, l'expérience a montré des inconvénients. Les déclarations `throws` se propagent sur des dizaines de méthodes qui n'ont rien à faire de l'erreur, les développeurs pressés les étouffent avec des `catch` vides, et elles s'accordent mal avec les lambdas : l'interface `Function` utilisée par `Stream.map` ne déclare aucune exception, si bien qu'une lambda qui appelle une méthode levant une `IOException` ne compile pas.

La tendance moderne est donc nette. Les frameworks comme Spring, les bibliothèques récentes et la plupart des équipes utilisent des **exceptions non vérifiées** pour leurs propres erreurs, et convertissent les exceptions vérifiées dès qu'elles apparaissent. Le JDK lui-même fournit `UncheckedIOException` pour envelopper une `IOException`. Les exceptions vérifiées restent présentes dans l'API du JDK, qu'on rencontre donc régulièrement en manipulant des fichiers, le réseau ou des flux.

## Attraper une exception

La syntaxe ressemble à celle de JavaScript, avec une différence notable : on attrape par **type**.

```java
try {
    var configuration = lireConfiguration(chemin);
    appliquer(configuration);
} catch (NoSuchFileException e) {
    journal.warn("Configuration absente, valeurs par défaut utilisées");
    appliquer(Configuration.parDefaut());
} catch (IOException e) {
    throw new UncheckedIOException("Lecture impossible : " + chemin, e);
} finally {
    compteur.incrementer();
}
```

Les blocs `catch` sont examinés dans l'ordre, et le premier dont le type correspond s'exécute : on place donc les types les plus précis en premier. Un seul bloc peut attraper plusieurs types sans lien entre eux, en les séparant par une barre verticale, par exemple `catch (TimeoutException | ConnectException e)`. Le bloc `finally` s'exécute dans tous les cas, avec ou sans exception.

## try-with-resources

Un fichier ouvert, une connexion réseau ou une connexion à une base de données doivent être fermés, même en cas d'erreur. Avant Java 7, cela demandait un `finally` verbeux et facile à rater. La construction **try-with-resources** règle le problème : toute ressource déclarée entre les parenthèses du `try` est fermée automatiquement à la fin du bloc, dans l'ordre inverse de son ouverture, qu'une exception ait été levée ou non.

```java
try (var lecteur = Files.newBufferedReader(fichier);
     var connexion = source.getConnection()) {
    importer(lecteur, connexion);
}
```

Il suffit que la ressource implémente l'interface `AutoCloseable` et sa méthode `close()`. Si la fermeture lève elle-même une exception alors qu'une exception était déjà en cours, la seconde est attachée à la première comme exception supprimée, au lieu de la masquer. TypeScript a introduit en 2023 un mécanisme analogue avec les déclarations `using`, issues d'une proposition de gestion explicite des ressources pour JavaScript : l'idée est la même, plus de dix ans plus tard.

## Lever une exception

Avant de créer une classe d'exception, on vérifie si une exception standard convient. Le JDK en fournit plusieurs dont le sens est bien établi.

| Exception | Signification |
| --- | --- |
| `IllegalArgumentException` | un argument reçu est invalide |
| `IllegalStateException` | l'objet n'est pas dans un état qui permet l'opération |
| `NullPointerException` | une valeur nulle a été reçue là où elle est interdite |
| `UnsupportedOperationException` | l'opération n'est pas prise en charge, comme modifier une liste immuable |
| `NoSuchElementException` | l'élément demandé n'existe pas |

Pour les erreurs propres au métier, une exception dédiée est plus parlante. On la fait hériter de `RuntimeException`, on lui donne un nom qui décrit la situation et on y range les informations utiles.

```java
public class StockInsuffisant extends RuntimeException {

    private final String produit;
    private final int disponible;

    public StockInsuffisant(String produit, int demande, int disponible) {
        super("Stock insuffisant pour " + produit + " : " + demande
                + " demandés, " + disponible + " disponibles");
        this.produit = produit;
        this.disponible = disponible;
    }

    public String produit() { return produit; }
    public int disponible() { return disponible; }
}
```

Une couche supérieure, comme un contrôleur web, pourra attraper ce type précis et le traduire en réponse HTTP adaptée. Le livre consacré à Spring Boot montre comment centraliser cette traduction.

## Envelopper sans perdre la cause

Quand on convertit une exception en une autre, on transmet toujours l'exception d'origine comme **cause**, en dernier argument du constructeur : `throw new ImportEchoue("Fichier " + nom, e);`. La trace complète conservera ainsi les deux exceptions. Oublier la cause fait disparaître l'information la plus précieuse pour comprendre l'erreur.

## Les mauvaises pratiques

Quelques erreurs reviennent souvent et rendent les problèmes très difficiles à diagnostiquer.

- **Étouffer l'exception.** Un bloc `catch` vide, ou qui se contente d'un `e.printStackTrace()`, fait disparaître l'erreur et laisse le programme continuer dans un état incohérent.
- **Attraper trop large.** `catch (Exception e)` attrape aussi les erreurs de programmation, comme une `NullPointerException`, et les traite comme des erreurs prévues. On attrape les types précis qu'on sait gérer. Un `catch` large n'a sa place qu'au sommet de l'application, pour journaliser et répondre proprement.
- **Journaliser et relancer.** Écrire l'exception dans le journal puis la relancer fait apparaître la même erreur plusieurs fois, à chaque niveau. On fait l'un ou l'autre : on la traite et on la journalise, ou on la laisse remonter.
- **Utiliser les exceptions pour le contrôle de flux.** Lever une exception pour sortir d'une boucle ou signaler un cas tout à fait normal est coûteux, car la trace d'appels est construite à chaque fois, et rend le code difficile à suivre. Pour un résultat métier attendu, comme un paiement refusé, un type de retour explicite, par exemple une interface scellée avec une variante de succès et une variante de refus, exprime mieux l'intention.

## Lire une trace d'appels

Une trace d'appels se lit de haut en bas : la première ligne donne le type et le message de l'exception, les lignes suivantes, préfixées par `at`, la pile des méthodes, de la plus récente à la plus ancienne. On cherche la première ligne qui appartient au code de l'application, plutôt qu'à une bibliothèque : c'est en général là que se trouve le problème. Les sections « Caused by » listent les causes successives ; la dernière est souvent la plus importante, car c'est l'erreur d'origine. La mention « ... 42 more » indique simplement des lignes identiques à celles de l'exception englobante, omises pour la lisibilité. Dans une application Spring, les traces sont longues, car elles traversent de nombreuses couches du framework : savoir aller directement à la cause racine et aux lignes de son propre code fait gagner beaucoup de temps.

<aside class="key-takeaways">

Tout ce qui est levé hérite de `Throwable` : les `Error` signalent des problèmes de la JVM qu'on n'attrape pas, les `Exception` des erreurs traitables. Les exceptions vérifiées doivent être attrapées ou déclarées avec `throws`, ce qui s'accorde mal avec les lambdas ; la pratique moderne privilégie les exceptions non vérifiées, héritant de `RuntimeException`, et convertit les autres. On attrape par type, du plus précis au plus général, et try-with-resources ferme automatiquement toute ressource `AutoCloseable`. On réutilise les exceptions standard, on crée des exceptions métier explicites, on transmet toujours la cause, et on évite les `catch` vides, les `catch` trop larges et la double journalisation. Une trace se lit en cherchant la première ligne de son propre code et la dernière cause.

</aside>
