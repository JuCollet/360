---
book: "java"
number: 9
title: "Generics"
goal: "Écrire et lire des génériques Java, comprendre l'effacement de type et les wildcards ? extends et ? super."
part: "Le langage vu depuis TypeScript"
---

Les génériques sont probablement la partie de Java où un développeur TypeScript se sent le plus vite chez lui. La syntaxe est presque identique : `List<String>`, `Map<String, Commande>`, des méthodes avec des paramètres de type. Les différences sont pourtant profondes et se révèlent dès qu'on sort des cas simples. Les génériques Java ne s'appliquent qu'aux types références, leurs paramètres sont effacés à la compilation, et ils sont **invariants** : une liste d'entiers n'est pas une liste de nombres. Pour retrouver de la souplesse, Java propose les **wildcards**, ces `? extends` et `? super` qui rendent certaines signatures de bibliothèques si intimidantes. Ce chapitre explique ces mécanismes, de façon à pouvoir écrire ses propres types génériques et surtout lire sans crainte les signatures du JDK et de Spring.

## Classes et méthodes génériques

Une classe générique déclare un ou plusieurs paramètres de type entre chevrons, utilisables ensuite comme des types ordinaires.

```java
public record Resultat<T>(T valeur, List<String> avertissements) {

    public static <T> Resultat<T> ok(T valeur) {
        return new Resultat<>(valeur, List.of());
    }

    public <R> Resultat<R> map(Function<T, R> transformation) {
        return new Resultat<>(transformation.apply(valeur), avertissements);
    }
}
```

Une **méthode générique** déclare ses propres paramètres de type avant son type de retour, comme `<T>` dans `ok` ou `<R>` dans `map`. À l'appel, le compilateur les déduit en général des arguments : `Resultat.ok(commande)` donne un `Resultat<Commande>`. On peut les préciser explicitement si l'inférence échoue, avec une syntaxe un peu inattendue : `Resultat.<Commande>ok(null)`. Par convention, les paramètres de type sont des lettres majuscules uniques : `T` pour un type, `E` pour un élément, `K` et `V` pour une clé et une valeur, `R` pour un résultat.

## Pas de types primitifs

Un paramètre de type ne peut recevoir qu'un type référence. On écrit `List<Integer>` et non `List<int>`, avec l'autoboxing décrit au chapitre 5. Pour de grands volumes de nombres, cette conversion a un coût, car chaque `Integer` est un objet distinct en mémoire. C'est pourquoi l'API Stream propose des variantes spécialisées comme `IntStream` ou `LongStream`, qui manipulent directement des primitifs. Des travaux de longue haleine visent à lever cette limite dans une future version de Java.

## Les bornes

Comme en TypeScript avec `T extends Comparable`, un paramètre de type peut être **borné** pour exiger certaines capacités.

```java
public static <T extends Comparable<T>> T maximum(List<T> elements) {
    T max = elements.getFirst();
    for (T element : elements) {
        if (element.compareTo(max) > 0) {
            max = element;
        }
    }
    return max;
}
```

Grâce à la borne, le compilateur sait que tout `T` possède une méthode `compareTo`. Une borne peut combiner une classe et des interfaces avec `&` : `<T extends Number & Comparable<T>>`. C'est la seule forme d'intersection de types que connaît Java.

## L'effacement de type

Comme l'a annoncé le chapitre 1, les types existent à l'exécution en Java, avec une exception de taille : les paramètres des génériques sont **effacés** à la compilation. Le compilateur vérifie les types, insère les conversions nécessaires, puis remplace `T` par sa borne, `Object` par défaut. À l'exécution, une `List<String>` et une `List<Integer>` sont toutes deux une simple `ArrayList`. Ce choix, fait en 2004 avec Java 5, a permis aux nouvelles bibliothèques génériques de rester compatibles avec le code existant.

L'effacement a plusieurs conséquences concrètes.

- **Pas de `new T()`.** Le type réel n'est pas connu à l'exécution, on ne peut donc ni l'instancier, ni créer un tableau `new T[10]`.
- **Pas de test `instanceof List<String>`.** On peut seulement tester `instanceof List<?>`.
- **Pas de surcharge sur le seul paramètre de type.** Deux méthodes `traiter(List<String>)` et `traiter(List<Integer>)` ont la même signature une fois effacées, et le compilateur les refuse.
- **Des jetons de type pour les bibliothèques.** Quand une bibliothèque a besoin du type réel, par exemple pour convertir du JSON en objets, on le lui passe explicitement sous forme d'objet `Class<T>` : `lecteur.readValue(json, Commande.class)`. Pour un type générique imbriqué comme une liste de commandes, `Class` ne suffit plus, et les bibliothèques comme Jackson proposent une astuce appelée `TypeReference`, qui capture le type complet grâce à une sous-classe anonyme.

L'effacement rapproche finalement Java de TypeScript sur ce point précis : dans les deux cas, les paramètres de type n'existent que pour le compilateur.

On croise parfois dans du code ancien des **types bruts**, comme `List` sans paramètre, hérités d'avant Java 5. Le compilateur les accepte mais émet des avertissements, car ils désactivent toute vérification. On ne les écrit jamais dans du code nouveau.

## L'invariance

Voici la différence qui surprend le plus. Un `Integer` est un `Number`. Pourtant, une `List<Integer>` n'est **pas** une `List<Number>`, et le compilateur refuse de la passer à une méthode qui attend une `List<Number>`.

```java
void ajouterZero(List<Number> nombres) {
    nombres.add(0.0);
}

List<Integer> entiers = new ArrayList<>(List.of(1, 2, 3));
ajouterZero(entiers); // erreur de compilation
```

L'exemple montre pourquoi cette règle est nécessaire : si l'appel était accepté, la méthode pourrait ajouter un `Double` dans une liste d'entiers, et une erreur surgirait bien plus tard, loin de sa cause. Les génériques Java sont dits **invariants**. TypeScript fait un autre choix : il considère un tableau de chiens comme un tableau d'animaux, ce qui est pratique mais permet exactement cette erreur sans avertissement. Les tableaux Java, plus anciens que les génériques, sont eux covariants, et paient ce choix par une vérification à l'exécution : stocker un mauvais type dans un tableau lève une `ArrayStoreException`. C'est une des raisons pour lesquelles on préfère les listes aux tableaux.

## Les wildcards

L'invariance est sûre mais rigide. Une méthode qui additionne des nombres devrait accepter aussi bien une `List<Integer>` qu'une `List<Double>`. Les **wildcards**, notés `?`, assouplissent la règle en précisant ce que la méthode fait de la collection.

```java
double somme(List<? extends Number> nombres) {
    double total = 0;
    for (Number nombre : nombres) {
        total += nombre.doubleValue();
    }
    return total;
}
```

`List<? extends Number>` signifie « une liste d'un certain type qui est un `Number` ou un sous-type ». La méthode accepte une `List<Integer>`, une `List<Double>` ou une `List<Number>`. En échange, elle peut **lire** des `Number` dans la liste, mais ne peut rien y **ajouter**, à part `null`, puisqu'elle ignore le type exact des éléments.

```java
void remplirDeZeros(List<? super Integer> cible, int nombre) {
    for (int i = 0; i < nombre; i++) {
        cible.add(0);
    }
}
```

`List<? super Integer>` signifie « une liste d'un type qui est `Integer` ou un de ses parents ». La méthode accepte une `List<Integer>`, une `List<Number>` ou une `List<Object>`, et peut y **ajouter** des `Integer` en toute sécurité. En revanche, ce qu'elle lit n'est garanti que comme `Object`.

Une règle mnémotechnique résume l'usage : **PECS**, pour Producer Extends, Consumer Super. Une collection qui **produit** des valeurs pour la méthode, qu'on lit, prend `? extends`. Une collection qui **consomme** les valeurs de la méthode, où l'on écrit, prend `? super`. La méthode `Collections.copy` du JDK l'illustre parfaitement : `copy(List<? super T> destination, List<? extends T> source)`. Enfin, `List<?>` sans borne signifie une liste de type inconnu, qu'on peut seulement parcourir comme des `Object`.

## Lire les signatures des bibliothèques

Avec ces règles, les signatures qui paraissaient obscures deviennent lisibles. La méthode `map` de l'API Stream s'écrit ainsi :

```java
<R> Stream<R> map(Function<? super T, ? extends R> transformation)
```

La fonction **consomme** un élément du stream, d'où `? super T` : une fonction capable de traiter n'importe quel parent de `T` convient aussi. Elle **produit** un résultat, d'où `? extends R` : elle peut renvoyer un sous-type de `R`. Les wildcards ne changent rien pour l'appelant dans les cas courants : on passe une lambda et le compilateur s'occupe du reste. Ils servent à rendre une API plus accueillante, en acceptant des arguments que l'invariance stricte aurait refusés. Dans son propre code d'application, on en écrit rarement ; dans le code d'une bibliothèque, on les applique selon la règle PECS.

## Ce que Java ne sait pas faire

Les génériques Java s'arrêtent là où TypeScript ne fait que commencer. Il n'existe ni types conditionnels, ni types mappés, ni `keyof`, ni inférence de types littéraux. Les génériques servent à écrire des conteneurs et des algorithmes réutilisables, pas à calculer des types à partir d'autres types. Ce qui serait un type utilitaire en TypeScript devient en Java une classe explicite, éventuellement générée par un outil.

<aside class="key-takeaways">

Les génériques Java ressemblent à ceux de TypeScript : classes et méthodes paramétrées, déduites par le compilateur, avec des bornes `extends` et des intersections dans les bornes. Ils n'acceptent que des types références, d'où `List<Integer>` et les streams spécialisés pour les primitifs. Leurs paramètres sont effacés à la compilation : pas de `new T()`, pas d'`instanceof` paramétré, et des jetons `Class<T>` ou `TypeReference` quand une bibliothèque a besoin du type réel. Ils sont invariants, une `List<Integer>` n'étant pas une `List<Number>`, pour empêcher d'y insérer un mauvais type. Les wildcards assouplissent cette règle selon PECS : `? extends` pour une source qu'on lit, `? super` pour une destination où l'on écrit.

</aside>
