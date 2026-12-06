---
book: "java"
number: 13
title: "Java moderne"
goal: "Utiliser switch expressions, pattern matching, record patterns, text blocks et var pour écrire du Java concis."
part: "Le langage vu depuis TypeScript"
---

Java a longtemps eu la réputation d'un langage verbeux, et cette réputation était méritée : tester le type d'un objet demandait un `instanceof` suivi d'un transtypage, un `switch` pouvait oublier un `break` et exécuter le cas suivant par erreur, une requête SQL sur plusieurs lignes se construisait par concaténations. Les versions 14 à 25 ont profondément allégé l'écriture du langage. Le pattern matching, combiné aux records et aux types scellés des chapitres 7 et 8, a introduit en Java ce que les développeurs TypeScript pratiquent avec les unions discriminées : décrire un ensemble fermé de cas, les traiter un par un, et laisser le compilateur vérifier qu'aucun n'est oublié. Ce chapitre fait le tour de ces nouveautés et montre comment elles changent l'écriture du code au quotidien.

## var, l'inférence locale

Depuis Java 10, le mot-clé `var` laisse le compilateur déduire le type d'une variable locale à partir de son initialisation.

```java
var commandes = new ArrayList<Commande>();
var parClient = new HashMap<String, List<Commande>>();
for (var entree : parClient.entrySet()) { /* ... */ }
```

Le type reste statique et ne change jamais : `var` n'est pas le `var` de JavaScript, c'est l'équivalent d'une déclaration TypeScript dont on laisse le type s'inférer. Quelques règles le limitent. Il ne s'applique qu'aux variables locales, jamais aux champs, aux paramètres de méthode ni aux types de retour. La variable doit être initialisée, et pas avec `null` seul, qui ne dit rien de son type. La règle d'usage partagée par la plupart des équipes : utiliser `var` quand le type est évident à la lecture de la ligne, comme après un `new` ou un appel au nom explicite, et l'écrire en entier quand il apporte une information utile au lecteur.

## Les expressions switch

Le `switch` historique de Java, hérité du C, a deux défauts. Chaque cas doit se terminer par un `break`, faute de quoi l'exécution continue dans le cas suivant, et il s'agit d'une instruction qui ne produit pas de valeur. Depuis Java 14, une nouvelle forme utilise des flèches et devient une **expression**.

```java
int delaiLivraison = switch (pays) {
    case "BE", "LU" -> 1;
    case "FR", "NL", "DE" -> 3;
    default -> {
        journal.info("Livraison internationale vers {}", pays);
        yield 7;
    }
};
```

Avec les flèches, il n'y a plus de passage d'un cas au suivant. Plusieurs valeurs peuvent partager un même cas, séparées par des virgules. Le résultat de l'expression s'affecte directement à une variable ou se renvoie avec `return`. Quand un cas a besoin de plusieurs instructions, on ouvre un bloc et on produit la valeur avec `yield`. Une expression `switch` doit être **exhaustive** : sur une enum, elle doit couvrir toutes les constantes ou prévoir un `default`, et le compilateur signale tout oubli. C'est l'équivalent du `switch` TypeScript suivi d'une vérification `never` pour garantir l'exhaustivité.

## Le pattern matching avec instanceof

Avant Java 16, tester puis utiliser le type d'un objet imposait de répéter ce type.

```java
// Avant Java 16
if (paiement instanceof Carte) {
    Carte carte = (Carte) paiement;
    verifier(carte.expiration());
}

// Depuis Java 16
if (paiement instanceof Carte carte) {
    verifier(carte.expiration());
}
```

La nouvelle forme déclare directement une variable typée, appelée variable de motif, disponible là où le test est vrai. On peut l'utiliser dans la suite de la condition : `if (paiement instanceof Carte carte && carte.expiration().isBefore(aujourdhui))`. C'est le même mécanisme que le rétrécissement de type de TypeScript après un test, mais explicite.

## Le pattern matching dans switch

Java 21 a étendu ces motifs au `switch`, et c'est là qu'ils prennent toute leur valeur. Reprenons l'interface scellée `MoyenPaiement` du chapitre 7, implémentée par les records `Carte`, `Virement` et `Bancontact`.

```java
BigDecimal frais(MoyenPaiement moyen, BigDecimal montant) {
    return switch (moyen) {
        case Carte carte when carte.estEtrangere() -> montant.multiply(new BigDecimal("0.03"));
        case Carte carte -> montant.multiply(new BigDecimal("0.015"));
        case Virement virement -> BigDecimal.ZERO;
        case Bancontact bancontact -> new BigDecimal("0.25");
    };
}
```

Chaque cas teste un type et déclare une variable. La clause `when` ajoute une condition, appelée garde : le premier cas ne s'applique qu'aux cartes étrangères. Les cas sont examinés dans l'ordre, et le compilateur refuse un cas plus général placé avant un cas plus précis qu'il rendrait inaccessible. Surtout, comme `MoyenPaiement` est scellée, le compilateur connaît toutes ses implémentations : le `switch` est exhaustif sans `default`. Ajouter un quatrième moyen de paiement provoquera une erreur de compilation dans chaque `switch` qui ne le traite pas, et c'est exactement ce que l'on veut. Un `default` dans un tel `switch` serait d'ailleurs contre-productif, car il ferait taire cette vérification.

Par défaut, un `switch` lève une `NullPointerException` si la valeur testée est nulle. Depuis Java 21, on peut traiter ce cas explicitement avec `case null ->`.

## Les record patterns

Les motifs peuvent aussi **décomposer** un record pour accéder directement à ses composants, un peu comme la décomposition d'objet de JavaScript.

```java
String description(MoyenPaiement moyen) {
    return switch (moyen) {
        case Carte(var numero, var expiration) -> "Carte " + numero + " expirant le " + expiration;
        case Virement(var iban) -> "Virement depuis " + iban;
        case Bancontact(var transaction) -> "Bancontact, transaction " + transaction;
    };
}
```

Les motifs s'imbriquent : si un record contient un autre record, on peut décomposer les deux niveaux d'un coup, comme `case Livraison(Adresse(var rue, var cp, var ville), var date)`. Ils fonctionnent aussi avec `instanceof` : `if (objet instanceof Point(int x, int y))`. Depuis Java 22, le caractère `_` désigne une variable sans nom, pour les composants dont on n'a pas besoin : `case Virement(_) -> "Virement"`. Le même caractère sert pour un paramètre de lambda ou une exception attrapée qu'on n'utilise pas.

Cette combinaison d'interfaces scellées, de records et de `switch` à motifs constitue une façon nouvelle de modéliser en Java, qu'on appelle souvent programmation orientée données. Au lieu de répartir le comportement dans des méthodes redéfinies par chaque classe, on décrit des données simples et on écrit les traitements à part, dans des `switch` exhaustifs. Les deux approches coexistent : le polymorphisme classique convient quand on ajoute souvent de nouvelles variantes, les `switch` à motifs quand on ajoute souvent de nouveaux traitements sur un ensemble stable de variantes.

## Les blocs de texte

Depuis Java 15, les **blocs de texte**, délimités par trois guillemets, permettent d'écrire des chaînes sur plusieurs lignes sans concaténation ni caractères d'échappement.

```java
String requete = """
        SELECT c.numero, c.montant
        FROM commande c
        WHERE c.statut = 'PAYEE'
          AND c.cree_le >= ?
        ORDER BY c.cree_le DESC
        """;
```

L'indentation commune à toutes les lignes, déterminée par la position des guillemets fermants, est retirée automatiquement. Les blocs de texte n'offrent en revanche pas d'interpolation comme les gabarits de JavaScript avec `${...}`. Une fonctionnalité de gabarits de chaînes a été proposée en préversion, puis retirée en Java 23 pour être repensée. On insère donc des valeurs avec `String.format` ou la méthode `formatted` : `"Bonjour %s, votre commande %s est prête".formatted(nom, numero)`. Pour du SQL, on n'insère jamais de valeurs dans le texte de la requête : on utilise des paramètres, comme le `?` de l'exemple, pour se protéger des injections.

## Les petits ajouts qui changent le quotidien

Au fil des versions, de nombreuses méthodes pratiques sont apparues dans la bibliothèque standard.

- **Chaînes (Java 11)** : `isBlank()`, `strip()`, qui gère correctement les espaces Unicode contrairement à l'ancien `trim()`, `lines()`, qui découpe en lignes, et `repeat(n)`.
- **Collections immuables (Java 9 et 10)** : `List.of`, `Set.of`, `Map.of` et `List.copyOf`, présentées au chapitre 15.
- **Streams (Java 16)** : `toList()` directement sur un stream, à la place de `collect(Collectors.toList())`.
- **Collections séquencées (Java 21)** : `getFirst()`, `getLast()` et `reversed()` sur les listes et les ensembles ordonnés, là où il fallait écrire `liste.get(liste.size() - 1)`.
- **Petits programmes (Java 25)** : fichiers source sans classe explicite et méthodes `main` d'instance, présentés au chapitre 1, ainsi que l'import d'un module entier avec `import module java.base;`.

## Moderniser sans tout réécrire

Ces nouveautés sont des améliorations d'écriture, pas des obligations. Un code de style ancien fonctionne parfaitement sur une JVM récente. Lors d'une modification, IntelliJ IDEA propose d'ailleurs souvent de lui-même de transformer un `instanceof` suivi d'un transtypage en motif, un `switch` classique en expression ou une classe de données en record. On modernise ainsi progressivement, au fil des modifications, plutôt que par une grande réécriture.

<aside class="key-takeaways">

`var` infère le type des variables locales, qui reste statique, et s'utilise quand le type est évident. Les expressions `switch` à flèches renvoient une valeur, n'ont plus de passage involontaire au cas suivant, regroupent plusieurs valeurs par cas et doivent être exhaustives. `instanceof` déclare directement une variable typée. Depuis Java 21, un `switch` peut tester des types, ajouter des gardes avec `when`, traiter `null` et décomposer des records, y compris imbriqués ; sur une interface scellée, il est exhaustif sans `default`, et le compilateur signale toute variante oubliée. Les blocs de texte simplifient les chaînes sur plusieurs lignes, sans interpolation, et de nombreuses méthodes récentes, comme `toList()`, `getLast()` ou `isBlank()`, allègent le quotidien.

</aside>
