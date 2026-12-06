---
book: "java"
number: 12
title: "Identité et égalité"
goal: "Maîtriser == contre equals, hashCode, toString et Comparable, et éviter les bugs classiques qui en découlent."
part: "Le langage vu depuis TypeScript"
---

En JavaScript, `===` appliqué à deux objets compare leurs références : deux objets de même contenu ne sont égaux que s'il s'agit du même objet. Pour comparer des contenus, on écrit une fonction ou on utilise une bibliothèque, et React se contente de comparer des références pour décider d'un nouveau rendu. Java a le même opérateur de comparaison de références, `==`, mais il ajoute un véritable protocole d'égalité, la méthode `equals`, sur lequel reposent toutes les collections. Mal compris, ce protocole produit des bugs particulièrement sournois : un élément introuvable dans un ensemble qui le contient pourtant, deux chaînes identiques jugées différentes, un montant de deux euros qui n'est pas égal à deux euros. Ce chapitre explique l'identité et l'égalité, le contrat qui lie `equals` et `hashCode`, la représentation textuelle avec `toString`, et l'ordre entre objets avec `Comparable` et `Comparator`.

## Identité et égalité

Pour les types primitifs, `==` compare des valeurs : `3 == 3` est vrai. Pour les types références, `==` compare des **références** : il est vrai seulement si les deux variables désignent le même objet en mémoire. C'est l'**identité**. La méthode `equals` exprime l'**égalité** logique : deux objets distincts peuvent être égaux s'ils représentent la même chose. Par défaut, la méthode `equals` héritée d'`Object` se contente de comparer les références ; c'est à chaque classe de la redéfinir si elle veut une égalité fondée sur son contenu.

Trois cas classiques illustrent le piège.

```java
String a = "Ath";
String b = new StringBuilder("At").append("h").toString();
a == b;          // false : deux objets distincts
a.equals(b);     // true

Integer x = 127, y = 127;
x == y;          // true, par hasard
Integer p = 128, q = 128;
p == q;          // false
p.equals(q);     // true
```

Les chaînes écrites littéralement dans le code sont partagées par la JVM, si bien que `"Ath" == "Ath"` est souvent vrai, ce qui donne l'illusion que `==` fonctionne. Dès qu'une chaîne est calculée, lue dans un fichier ou reçue d'une requête, c'est un objet distinct. De même, la JVM garde en cache les objets `Integer` de -128 à 127 : la comparaison par `==` fonctionne pour les petits nombres et échoue au-delà, ce qui produit des bugs qui n'apparaissent qu'en production, avec de vraies données. La règle est donc simple : **on compare les objets avec `equals`**, et on réserve `==` aux primitifs, aux constantes d'enum, uniques par construction, et aux cas où l'on veut réellement tester l'identité. Pour comparer deux références qui peuvent être nulles, `Objects.equals(a, b)` évite la `NullPointerException`.

## Le contrat d'equals

Redéfinir `equals` impose de respecter un contrat, sur lequel comptent toutes les collections. La relation doit être **réflexive**, un objet est égal à lui-même ; **symétrique**, si `a` est égal à `b` alors `b` est égal à `a` ; **transitive**, si `a` égale `b` et `b` égale `c` alors `a` égale `c` ; **cohérente**, le résultat ne change pas tant que les objets ne changent pas ; et `x.equals(null)` doit renvoyer `false`.

```java
public final class CodePostal {

    private final String valeur;

    public CodePostal(String valeur) {
        this.valeur = valeur;
    }

    @Override
    public boolean equals(Object autre) {
        return autre instanceof CodePostal code && valeur.equals(code.valeur);
    }

    @Override
    public int hashCode() {
        return valeur.hashCode();
    }
}
```

La symétrie est la propriété la plus fragile en présence d'héritage. Si une sous-classe ajoute un champ et redéfinit `equals` pour le comparer, un objet parent peut se déclarer égal à un objet enfant sans que l'inverse soit vrai. C'est une des raisons pour lesquelles on déclare `final` les classes dont on redéfinit l'égalité, et pour lesquelles les records, implicitement finaux, sont si pratiques.

## Le contrat de hashCode

Toute classe qui redéfinit `equals` doit aussi redéfinir `hashCode`, en respectant une règle : **deux objets égaux doivent avoir le même code de hachage**. L'inverse n'est pas exigé, deux objets différents pouvant partager un code.

Cette règle découle du fonctionnement des tables de hachage. Un `HashMap` ou un `HashSet` range chaque élément dans un compartiment déterminé par son code de hachage. Pour retrouver un élément, il calcule le code de la clé recherchée, va directement au compartiment correspondant, puis compare avec `equals` les quelques éléments qui s'y trouvent. Si deux objets égaux avaient des codes différents, la recherche irait dans le mauvais compartiment et ne trouverait jamais l'élément.

```java
var vus = new HashSet<CodePostalSansHashCode>();
vus.add(new CodePostalSansHashCode("7800"));
vus.contains(new CodePostalSansHashCode("7800")); // false, très probablement
```

Une seconde règle découle de la première : un objet utilisé comme clé ne doit pas être modifié après son insertion. Si un champ qui participe au calcul du code change, l'objet reste rangé dans son ancien compartiment et devient introuvable. Les objets immuables du chapitre 8 éliminent ce risque.

Il n'est presque jamais nécessaire d'écrire ces méthodes à la main. Les **records** génèrent `equals` et `hashCode` à partir de tous leurs composants. Pour une classe classique, l'IDE les génère, et `Objects.hash(champ1, champ2)` calcule un code correct à partir de plusieurs champs. Lombok propose aussi une annotation pour les générer, présentée au chapitre 26.

## Quelle égalité pour quel objet ?

Tous les objets n'ont pas besoin d'une égalité fondée sur le contenu. Les **objets valeur**, comme une adresse, un montant ou un code postal, sont définis par leurs valeurs : deux montants de dix euros sont interchangeables, et leur égalité doit comparer leur contenu. Les objets dotés d'une **identité**, comme un client ou une commande, restent le même objet même quand leurs données changent : un client qui déménage reste le même client. Leur égalité repose sur un identifiant stable. Le cas des entités persistées en base, dont l'identifiant n'existe parfois qu'après l'enregistrement, est délicat et sera traité dans le livre consacré à Spring Boot. Enfin, de nombreux objets, comme les services, n'ont aucune raison de redéfinir `equals` : l'identité par défaut leur convient.

## toString

La méthode `toString` produit une représentation textuelle de l'objet. Elle est appelée implicitement lors d'une concaténation avec une chaîne et par les bibliothèques de journalisation. Celle d'`Object` affiche le nom de la classe suivi d'un code peu lisible, comme `CodePostal@1b6d3586`. On la redéfinit pour faciliter le débogage et la lecture des journaux ; les records en génèrent une lisible automatiquement.

Une précaution s'impose : `toString` ne doit pas exposer de données sensibles. Un record `Identifiants(String login, String motDePasse)` afficherait le mot de passe en clair dans le premier journal venu. On redéfinit alors `toString` pour masquer ces champs.

## L'ordre naturel avec Comparable

Pour trier des objets, Java doit savoir les comparer. Une classe qui possède un ordre naturel implémente l'interface `Comparable` et sa méthode `compareTo`, qui renvoie un nombre négatif si l'objet courant vient avant l'autre, zéro s'ils sont équivalents, un nombre positif s'il vient après. C'est le même contrat que la fonction passée à `Array.prototype.sort` en JavaScript. `String`, les nombres, `LocalDate` et les enums implémentent déjà `Comparable`.

L'ordre naturel devrait être **cohérent avec equals** : `compareTo` renvoie zéro exactement quand `equals` renvoie vrai. Le JDK contient un contre-exemple célèbre, `BigDecimal`.

```java
var a = new BigDecimal("2.0");
var b = new BigDecimal("2.00");
a.equals(b);       // false : l'échelle diffère
a.compareTo(b);    // 0 : même valeur numérique
```

Pour `BigDecimal`, `equals` compare la valeur et le nombre de décimales, alors que `compareTo` ne compare que la valeur. Conséquence : un `HashSet` contiendra deux éléments, alors qu'un `TreeSet`, qui s'appuie sur `compareTo`, n'en contiendra qu'un. Pour tester si deux montants sont égaux, on utilise donc `compareTo(...) == 0`, ou on normalise l'échelle à la construction, ce que font volontiers les objets valeur comme `Montant`. Le chapitre 19 revient sur `BigDecimal`.

## Des ordres multiples avec Comparator

Un objet peut avoir plusieurs ordres utiles : des commandes triées par date, par montant ou par client. Un `Comparator` décrit un ordre extérieur à la classe, et ses méthodes de fabrique permettent de les composer de façon très lisible.

```java
var parDateEtNumero = Comparator
        .comparing(Commande::date)
        .thenComparing(Commande::numero);

commandes.sort(parDateEtNumero.reversed());

var parClient = Comparator.comparing(
        Commande::client, Comparator.nullsLast(Comparator.naturalOrder()));
```

`comparing` extrait une clé de tri, `thenComparing` ajoute un critère secondaire, `reversed` inverse l'ordre, et `nullsFirst` ou `nullsLast` précisent où placer les valeurs nulles. On évite d'écrire un comparateur à la main avec une soustraction, comme `a.age() - b.age()`, une astuce courante en JavaScript : en Java, elle peut déborder pour de grandes valeurs entières et produire un ordre faux. `Integer.compare(a, b)` ou `Comparator.comparingInt` sont sûrs.

## Le cas des tableaux

Les tableaux Java ne redéfinissent pas `equals` : deux tableaux de même contenu ne sont pas égaux. On les compare avec `Arrays.equals`, et on les affiche avec `Arrays.toString`. Pour la même raison, un record dont un composant est un tableau a une égalité qui compare les références de ces tableaux, et non leur contenu. On préfère donc une `List` comme composant de record.

<aside class="key-takeaways">

`==` compare des valeurs pour les primitifs et des références pour les objets ; on compare les objets avec `equals`, ou `Objects.equals` s'ils peuvent être nuls, car `==` sur des chaînes ou des `Integer` ne fonctionne que par hasard. Redéfinir `equals` impose de respecter son contrat et de redéfinir `hashCode` pour que deux objets égaux aient le même code, faute de quoi les `HashMap` et `HashSet` ne les retrouvent pas ; une clé ne doit pas changer après son insertion. Les records génèrent tout cela. `toString` sert au débogage et ne doit pas exposer de secret. `Comparable` définit l'ordre naturel, idéalement cohérent avec `equals`, ce que `BigDecimal` ne respecte pas ; `Comparator` compose des ordres multiples avec `comparing`, `thenComparing` et `reversed`.

</aside>
