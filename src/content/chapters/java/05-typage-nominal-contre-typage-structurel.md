---
book: "java"
number: 5
title: "Typage nominal contre typage structurel"
goal: "Comprendre pourquoi deux types identiques en forme ne sont pas interchangeables en Java, et ce que ça implique au quotidien."
part: "Le langage vu depuis TypeScript"
---

TypeScript et Java sont tous deux des langages à typage statique : le compilateur vérifie les types avant l'exécution. On pourrait donc croire que les réflexes acquis en TypeScript se transposent directement. Ce n'est vrai qu'en partie, parce que les deux langages ne répondent pas de la même façon à une question fondamentale : quand un type est-il compatible avec un autre ? TypeScript regarde la **forme** des valeurs, Java regarde leur **nom**. Cette différence, entre typage structurel et typage nominal, explique une bonne partie des surprises des premières semaines en Java : l'absence d'objets littéraux, l'obligation de déclarer qu'une classe implémente une interface, la disparition des unions de types. Ce chapitre la décrit, puis passe en revue les autres différences du système de types qui comptent au quotidien.

## Structurel contre nominal

En TypeScript, deux types sont compatibles s'ils ont la même forme. Un objet qui possède les propriétés attendues convient, peu importe d'où il vient.

```typescript
interface Identifiable {
  id: number;
}

class Client {
  constructor(public id: number, public nom: string) {}
}

const element: Identifiable = new Client(1, "Dupont"); // accepté
const autre: Identifiable = { id: 2 };                 // accepté aussi
```

`Client` n'a jamais déclaré qu'il était `Identifiable`, mais il en a la forme : TypeScript l'accepte. En Java, ce raisonnement n'existe pas. Un type n'est compatible avec un autre que s'il le **déclare** explicitement, par `implements` pour une interface ou `extends` pour une classe.

```java
interface Identifiable {
    long id();
}

class Client {
    private final long id;
    Client(long id) { this.id = id; }
    public long id() { return id; }
}

Identifiable element = new Client(1); // erreur de compilation
```

Même si `Client` possède exactement la méthode `id()` attendue, il n'est pas `Identifiable` tant qu'il ne l'écrit pas : `class Client implements Identifiable`. Les relations entre types forment un graphe explicite, déclaré dans le code, et le compilateur ne déduit jamais de compatibilité à partir d'une ressemblance.

## Ce que le typage nominal change en pratique

Plusieurs habitudes de TypeScript n'ont pas d'équivalent direct.

- **Pas d'objet littéral typé à la volée.** On ne peut pas écrire `{ id: 2 }` pour satisfaire un type. Il faut une classe, un record ou une classe anonyme. Les records, présentés au chapitre 8, rendent cette contrainte légère : une ligne suffit à déclarer une structure de données.
- **Pas de compatibilité accidentelle avec du code tiers.** Une classe d'une bibliothèque qui a la bonne forme ne satisfait pas une interface de l'application. Il faut écrire un adaptateur, une petite classe qui implémente l'interface en déléguant à la classe tierce.
- **Des relations visibles.** En lisant une classe, on voit immédiatement quels contrats elle remplit, et l'IDE liste toutes les implémentations d'une interface en un clic.

Le typage nominal protège aussi contre une famille d'erreurs que le typage structurel laisse passer. Deux types qui ont la même forme mais pas le même sens, comme un montant en euros et une température en degrés, tous deux réduits à une valeur numérique, sont interchangeables en TypeScript. Les développeurs TypeScript contournent ce problème avec des « types marqués », en ajoutant une propriété fictive pour distinguer les types. En Java, deux records distincts suffisent : ils ne seront jamais confondus.

```java
record Montant(java.math.BigDecimal valeur) {}
record Temperature(double degres) {}

void payer(Montant montant) { /* ... */ }

payer(new Temperature(21.5)); // erreur de compilation
```

## Types primitifs et types références

Java distingue deux grandes familles de types, ce que TypeScript ne fait pas. Les **types primitifs** représentent des valeurs simples, stockées directement : `int` et `long` pour les entiers sur 32 et 64 bits, `double` et `float` pour les nombres à virgule flottante, `boolean`, `char` pour un caractère, plus `byte` et `short`, rarement utilisés. Tous les autres types sont des **types références** : une variable contient une référence vers un objet, comme une variable JavaScript qui contient un objet.

Quelques conséquences surprennent quand on vient de JavaScript, où tout nombre est un `number`.

- **La division entière.** `7 / 2` vaut `3`, car les deux opérandes sont des `int`. Pour obtenir `3.5`, au moins un opérande doit être un `double` : `7 / 2.0`.
- **Le débordement silencieux.** Un `int` va jusqu'à environ 2,1 milliards. Au-delà, la valeur repasse dans les négatifs sans erreur. Pour des identifiants ou des durées en millisecondes, on utilise `long`, avec le suffixe `L` sur les littéraux : `3_000_000_000L`.
- **Pas de `null` pour les primitifs.** Un `int` vaut toujours un nombre, `0` par défaut pour un champ. Seuls les types références peuvent valoir `null`.
- **Les nombres décimaux exacts.** `double` souffre des mêmes imprécisions que le `number` de JavaScript : `0.1 + 0.2` ne vaut pas exactement `0.3`. Pour l'argent, on utilise `BigDecimal`, présenté au chapitre 19.

Chaque type primitif a une **classe enveloppe** : `Integer` pour `int`, `Long` pour `long`, `Double`, `Boolean`, et ainsi de suite. Elles sont nécessaires partout où Java attend un objet, en particulier dans les collections et les génériques : on écrit `List<Integer>`, jamais `List<int>`. Le compilateur convertit automatiquement dans les deux sens, c'est l'**autoboxing**. Cette conversion a deux pièges. Une variable `Integer` peut valoir `null`, et sa conversion automatique en `int` lève alors une `NullPointerException`. Et comparer deux `Integer` avec `==` compare des références, pas des valeurs, ce que le chapitre 12 détaille.

## Ni unions, ni types littéraux

TypeScript permet de combiner librement les types : `string | number`, `"brouillon" | "envoyee"`, `Client & Horodate`, `Partial<Commande>`, `Pick<Commande, "id">`. Java n'a rien de tout cela. Chaque besoin a sa réponse propre.

| Besoin en TypeScript | Réponse en Java |
| --- | --- |
| Union de chaînes littérales, comme `"brouillon"` ou `"envoyee"` | une `enum`, présentée au chapitre 8 |
| Union discriminée de formes différentes | une interface scellée implémentée par des records, comme le montrent les chapitres 7 et 13 |
| Valeur pouvant être `null` ou `undefined` | `Optional<T>` ou une annotation de nullabilité, sujets du chapitre 10 |
| Paramètre `string \| number` | surcharge de méthode, deux méthodes de même nom |
| `Partial<T>`, `Pick<T, K>`, `Omit<T, K>` | un DTO dédié écrit à la main, ou généré par un outil |
| Type d'objet anonyme | un record, éventuellement local à une méthode |

L'absence de types utilitaires comme `Partial` ou `Omit` est probablement le manque le plus ressenti. En Java, on écrit plus de types, chacun explicite : une classe pour la création d'une commande, une autre pour sa mise à jour, une troisième pour sa représentation dans l'API. Des bibliothèques comme MapStruct génèrent ensuite le code qui copie les champs d'un type vers un autre.

## La surcharge de méthodes

Java autorise plusieurs méthodes de même nom dans une classe, à condition que leurs paramètres diffèrent en nombre ou en type. C'est la **surcharge**.

```java
String formater(LocalDate date) { return date.format(FORMAT_DATE); }
String formater(BigDecimal montant) { return montant.setScale(2) + " €"; }
String formater(BigDecimal montant, Locale langue) { /* ... */ }
```

Le compilateur choisit la méthode à appeler selon le type **statique** des arguments, au moment de la compilation. En TypeScript, les signatures de surcharge ne font que décrire une seule implémentation qui teste ses arguments à l'exécution ; en Java, ce sont de vraies méthodes distinctes. La surcharge remplace aussi les paramètres optionnels et les valeurs par défaut, qui n'existent pas : on écrit une version courte qui appelle la version complète avec une valeur par défaut.

## L'inférence de type, plus limitée

TypeScript infère presque tout, y compris le type de retour d'une fonction. Java infère moins. Les types des paramètres, des champs et des valeurs de retour se déclarent toujours. L'inférence existe pour les variables locales avec `var`, pour les paramètres des lambdas, et pour les paramètres de type d'un constructeur générique avec l'opérateur diamant : `Map<String, List<Commande>> parClient = new HashMap<>();`. Ce surcroît de déclarations est voulu : la signature d'une méthode sert de documentation et de frontière stable, et une modification à l'intérieur d'une méthode ne change jamais son contrat par inférence.

## Des types vérifiés à l'exécution

Enfin, comme l'a montré le chapitre 1, les types Java existent à l'exécution. On peut tester le type réel d'un objet avec `instanceof`, et une conversion explicite est vérifiée : convertir un objet vers une classe qu'il n'est pas lève une `ClassCastException`. En TypeScript, `valeur as Commande` est une simple promesse faite au compilateur ; en Java, `(Commande) valeur` est un contrôle effectué par la JVM. Depuis Java 16, le test et la conversion se combinent : `if (valeur instanceof Commande commande)` déclare directement une variable typée, utilisable dans le bloc.

<aside class="key-takeaways">

Java pratique un typage nominal : un type n'est compatible avec un autre que s'il le déclare avec `implements` ou `extends`, jamais par ressemblance de forme. Il faut donc des classes ou des records là où TypeScript accepte des objets littéraux, et des adaptateurs pour faire entrer du code tiers dans une interface, mais deux types de même forme et de sens différent ne sont jamais confondus. Java distingue les types primitifs, sans `null`, de leurs classes enveloppes, utilisées dans les collections, avec des pièges de division entière, de débordement et d'autoboxing. Il n'y a ni unions, ni types littéraux, ni types utilitaires : on utilise des enums, des interfaces scellées, `Optional`, la surcharge et des DTO explicites. L'inférence se limite aux variables locales, aux lambdas et au diamant, et les conversions de type sont vérifiées à l'exécution.

</aside>
