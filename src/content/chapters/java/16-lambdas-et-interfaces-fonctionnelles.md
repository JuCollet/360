---
book: "java"
number: 16
title: "Lambdas et interfaces fonctionnelles"
goal: "Écrire des lambdas et des références de méthodes, et comprendre Function, Supplier, Consumer et Predicate."
part: "Collections et style fonctionnel"
---

Un développeur React passe des fonctions partout : un gestionnaire `onClick`, un callback à `useEffect`, une fonction de tri à `sort`, une transformation à `map`. En JavaScript, une fonction est une valeur comme une autre, et son type TypeScript s'écrit directement : `(commande: Commande) => boolean`. Java n'a pas de type fonction. Pendant longtemps, passer un comportement en paramètre demandait une classe anonyme de cinq lignes. Depuis Java 8, les **lambdas** offrent une syntaxe aussi concise que les fonctions fléchées, mais elles reposent sur un mécanisme différent : une lambda est toujours l'implémentation d'une interface ne comportant qu'une méthode abstraite. Ce chapitre explique ce mécanisme, présente les interfaces fonctionnelles standard, la composition, les références de méthodes, et les trois différences qui surprennent le plus en venant de JavaScript : la capture des variables, le sens de `this` et les exceptions vérifiées.

## De la fonction fléchée à la lambda

La syntaxe est presque identique. La flèche est `->` au lieu de `=>`, les parenthèses sont facultatives pour un paramètre unique, et un corps entre accolades exige un `return` explicite.

```typescript
const estPayee = (c: Commande) => c.statut === "PAYEE";
const total = (a: number, b: number) => a + b;
const log = () => console.log("prêt");
```

```java
Predicate<Commande> estPayee = c -> c.statut() == StatutCommande.PAYEE;
BinaryOperator<Integer> total = (a, b) -> a + b;
Runnable log = () -> System.out.println("prêt");

Function<Commande, BigDecimal> totalTtc = c -> {
    BigDecimal ht = c.totalHt();
    return ht.add(ht.multiply(c.tauxTva()));
};
```

La différence de fond se voit à gauche du signe égal : la variable n'a pas un type fonction mais un type d'interface, `Predicate<Commande>`, `BinaryOperator<Integer>`, `Runnable`. Une lambda n'a pas de type propre ; c'est le contexte qui le lui donne. On parle de **typage par la cible** (*target typing*) : le compilateur regarde le type attendu à l'endroit où la lambda apparaît (variable, paramètre, valeur de retour), vérifie que c'est une interface fonctionnelle, et déduit les types des paramètres de sa méthode. Pour la même raison, on ne peut pas écrire `var f = x -> x * 2;` : sans cible, le compilateur ne sait pas quelle interface implémenter.

Pour appeler une lambda, on appelle la méthode de son interface : `estPayee.test(commande)`, `totalTtc.apply(commande)`, `log.run()`. Il n'y a pas d'appel direct `estPayee(commande)` comme en JavaScript, ce qui est sans doute la différence la plus déroutante au début.

## Les interfaces fonctionnelles

Une **interface fonctionnelle** est une interface qui déclare exactement une méthode abstraite. Elle peut contenir autant de méthodes `default` et `static` que voulu, comme l'a montré le chapitre 7 : seules les méthodes abstraites comptent. Toute interface qui respecte cette règle peut recevoir une lambda, y compris des interfaces bien antérieures à Java 8 comme `Runnable`, `Comparator` ou `Callable`.

```java
@FunctionalInterface
public interface RegleDeRemise {
    BigDecimal appliquer(Panier panier);

    // combine deux règles en gardant la remise la plus avantageuse
    default RegleDeRemise ouMeilleure(RegleDeRemise autre) {
        return panier -> this.appliquer(panier).max(autre.appliquer(panier));
    }
}

RegleDeRemise remiseFidelite = panier -> panier.total().multiply(new BigDecimal("0.05"));
```

L'annotation `@FunctionalInterface` est facultative, mais elle documente l'intention et fait échouer la compilation si quelqu'un ajoute une seconde méthode abstraite. Définir sa propre interface plutôt qu'utiliser une interface générique comme `Function<Panier, BigDecimal>` a deux avantages : un nom métier qui se lit dans les signatures, et la possibilité d'y ajouter des méthodes par défaut. En contrepartie, une interface maison n'est pas interchangeable avec `Function`, même si les signatures coïncident : le typage de Java est nominal, comme l'a expliqué le chapitre 5, là où TypeScript accepterait toute fonction de forme compatible.

## Le catalogue de java.util.function

Pour éviter que chaque bibliothèque définisse ses propres interfaces, le paquet `java.util.function` en fournit une quarantaine. Six familles couvrent l'essentiel des besoins.

| Interface | Méthode | Équivalent TypeScript | Usage typique |
| --- | --- | --- | --- |
| `Function<T, R>` | `R apply(T t)` | `(t: T) => R` | Transformer une valeur |
| `BiFunction<T, U, R>` | `R apply(T t, U u)` | `(t: T, u: U) => R` | Combiner deux valeurs |
| `Supplier<T>` | `T get()` | `() => T` | Fournir une valeur à la demande |
| `Consumer<T>` | `void accept(T t)` | `(t: T) => void` | Effet de bord sur une valeur |
| `Predicate<T>` | `boolean test(T t)` | `(t: T) => boolean` | Tester une condition |
| `UnaryOperator<T>` | `T apply(T t)` | `(t: T) => T` | Transformer sans changer de type |
| `BinaryOperator<T>` | `T apply(T a, T b)` | `(a: T, b: T) => T` | Réduire deux valeurs en une |

S'y ajoutent `BiConsumer<T, U>` (utilisé par `Map.forEach`) et `BiPredicate<T, U>`. `Runnable`, du paquet `java.lang`, joue le rôle de `() => void`. Il n'existe pas d'interface standard à trois paramètres : au-delà de deux, on crée sa propre interface ou, mieux, on regroupe les paramètres dans un record.

```java
Supplier<List<Commande>> chargement = () -> depot.toutesLesCommandes();
Consumer<Commande> notifier = c -> emailService.envoyerConfirmation(c);
UnaryOperator<String> normaliser = s -> s.strip().toUpperCase(Locale.ROOT);
BiFunction<Panier, CodePromo, Panier> appliquerCode = (panier, code) -> panier.avecRemise(code);
```

`Supplier` mérite une mention particulière : il sert à retarder un calcul. `Optional.orElseGet(() -> valeurParDefautCouteuse())` ou `Objects.requireNonNull(x, () -> "message " + detail)` n'exécutent la lambda que si nécessaire, comme une fonction passée à `useState` pour une initialisation paresseuse.

## Les variantes primitives

Les génériques n'acceptent pas les types primitifs. Une `Function<Integer, Integer>` emballe et déballe donc chaque valeur dans un objet `Integer`, comme l'a montré le chapitre 5, ce qui coûte cher dans un traitement intensif. Le paquet propose des variantes spécialisées pour `int`, `long` et `double` :

- `IntPredicate`, `LongPredicate`, `DoublePredicate` : `boolean test(int valeur)` ;
- `IntFunction<R>` : reçoit un `int`, renvoie un objet ; `ToIntFunction<T>` : reçoit un objet, renvoie un `int`, et sert notamment à `mapToInt`, que présente le chapitre 17 ;
- `IntUnaryOperator`, `IntBinaryOperator` : opérations de `int` vers `int` ;
- `IntSupplier`, `BooleanSupplier`, `IntConsumer`, `ObjIntConsumer<T>`…

```java
ToIntFunction<Ligne> quantite = Ligne::quantite;
IntPredicate estPair = n -> n % 2 == 0;
IntBinaryOperator max = Math::max;
```

Leur nombre décourage de les apprendre par cœur. Il suffit de retenir la logique des noms : le préfixe `Int`, `Long` ou `Double` indique un paramètre primitif, le préfixe `ToInt` un résultat primitif.

## Composer des fonctions

Les interfaces standard portent des méthodes par défaut qui composent des fonctions, ce qu'on écrirait en JavaScript avec des fonctions utilitaires comme `pipe` ou `compose`.

```java
Function<String, String> nettoyer = String::strip;
Function<String, String> majuscules = s -> s.toUpperCase(Locale.ROOT);

Function<String, String> normaliser = nettoyer.andThen(majuscules); // nettoyer, puis majuscules
Function<String, String> memeChose = majuscules.compose(nettoyer);  // majuscules(nettoyer(x))

Predicate<Commande> payee = c -> c.statut() == StatutCommande.PAYEE;
Predicate<Commande> grosse = c -> c.total().compareTo(new BigDecimal("500")) > 0;

Predicate<Commande> aVerifier = payee.and(grosse);
Predicate<Commande> nonPayee = payee.negate();
Predicate<Commande> payeeOuGrosse = payee.or(grosse);

commandes.removeIf(Predicate.not(Commande::estValide)); // Predicate.not depuis Java 11
```

`f.andThen(g)` applique `f` puis `g`, `f.compose(g)` applique `g` puis `f`. `Function.identity()` renvoie la fonction qui rend son argument, utile comme valeur neutre ou avec `Collectors.toMap`, que détaille le chapitre 17. Les combinateurs de `Comparator` (`comparing`, `thenComparing`, `reversed`), qui reposent sur le même principe, sont détaillés au chapitre 12.

## Les références de méthodes

Quand une lambda se contente d'appeler une méthode existante, une **référence de méthode** l'écrit plus brièvement avec l'opérateur `::`. Il en existe quatre formes.

```java
// 1. Méthode statique : Classe::methodeStatique
Function<String, Integer> parser = Integer::parseInt;        // s -> Integer.parseInt(s)

// 2. Méthode d'une instance précise : objet::methode
Consumer<String> afficher = System.out::println;              // s -> System.out.println(s)
Predicate<String> estConnu = codesPromo::contains;            // c -> codesPromo.contains(c)

// 3. Méthode d'une instance quelconque du type : Classe::methodeDInstance
Function<String, String> enMajuscules = String::toUpperCase;  // s -> s.toUpperCase()
Function<Commande, String> numero = Commande::numero;         // c -> c.numero()
BiFunction<String, String, Boolean> commencePar = String::startsWith; // (s, p) -> s.startsWith(p)

// 4. Constructeur : Classe::new
Supplier<List<Ligne>> nouvelleListe = ArrayList::new;          // () -> new ArrayList<>()
Function<String, Email> creerEmail = Email::new;              // v -> new Email(v)
```

Les formes 2 et 3 se ressemblent mais diffèrent : dans `codesPromo::contains`, l'objet est fixé au moment où la référence est créée ; dans `String::toUpperCase`, l'objet est le premier argument fourni à l'appel. Le compilateur choisit selon l'interface cible, ce qui rend parfois une référence ambiguë, par exemple quand une méthode statique et une méthode d'instance portent le même nom. Dans ce cas, ou quand la référence nuit à la lisibilité, on revient à une lambda explicite.

À noter : `System.out::println` évalue `System.out` une seule fois, à la création de la référence, alors qu'une lambda `s -> System.out.println(s)` le relit à chaque appel. La nuance est rarement visible, mais elle existe pour toute référence de forme 2 : si l'expression à gauche de `::` vaut `null`, l'exception survient dès la création de la référence.

## Capture de variables : effectivement finales

En JavaScript, une closure capture la variable elle-même. Elle voit ses changements ultérieurs et peut la modifier.

```typescript
let total = 0;
lignes.forEach(l => { total += l.prix; }); // fonctionne
```

En Java, une lambda ne peut utiliser une variable locale de la méthode englobante que si celle-ci est **effectivement finale** : déclarée `final`, ou jamais réaffectée après son initialisation.

```java
int total = 0;
lignes.forEach(l -> total += l.prix()); // erreur de compilation

String devise = "EUR";
lignes.forEach(l -> System.out.println(l.prix() + " " + devise)); // correct : devise n'est jamais réaffectée
```

La raison est que Java capture la valeur et non la variable. La lambda peut survivre à la méthode qui l'a créée, être stockée, ou s'exécuter sur un autre fil d'exécution, alors que les variables locales vivent sur la pile de la méthode et disparaissent avec elle. Copier la valeur est sûr à condition qu'elle ne change jamais, d'où la règle : elle évite qu'un code semble modifier une variable alors qu'il modifie une copie.

On voit parfois des contournements, comme un tableau d'un élément (`int[] total = {0};`) ou un `AtomicInteger`, dont la référence est finale mais le contenu modifiable. Ils compilent, mais ils signalent presque toujours un problème de conception : la bonne réponse est une boucle `for` classique, ou une réduction avec un stream, présentée au chapitre 17, qui calcule le résultat sans état partagé.

```java
BigDecimal total = lignes.stream()
        .map(Ligne::prix)
        .reduce(BigDecimal.ZERO, BigDecimal::add);
```

La règle ne s'applique qu'aux variables locales et aux paramètres. Une lambda peut lire et modifier les champs de l'objet englobant, car elle capture alors la référence `this`, qui elle ne change pas. C'est permis, mais cela réintroduit un état partagé qu'on cherche justement à éviter.

## this dans une lambda

Les fonctions fléchées de JavaScript n'ont pas leur propre `this` : elles reprennent celui du contexte englobant. Les lambdas Java se comportent de la même manière. `this` y désigne l'instance de la classe dans laquelle la lambda est écrite, et non la lambda elle-même.

```java
public class ServiceCommande {
    private final String nom = "service";

    public Runnable tache() {
        return () -> System.out.println(this.nom); // "service"
    }
}
```

La différence apparaît avec les **classes anonymes**, la forme legacy qu'on croise dans tout code antérieur à Java 8 et encore dans certains cas où une interface a plusieurs méthodes.

```java
// forme legacy : classe anonyme
Collections.sort(clients, new Comparator<Client>() {
    @Override
    public int compare(Client a, Client b) {
        return a.nom().compareTo(b.nom());
    }
});

// forme moderne
clients.sort(Comparator.comparing(Client::nom));
```

Dans une classe anonyme, `this` désigne l'instance anonyme, comme `this` dans une `function` classique de JavaScript, et il faut écrire `ServiceCommande.this` pour atteindre l'objet englobant. Une classe anonyme crée aussi une nouvelle portée : elle peut redéclarer une variable du même nom qu'une variable locale. Une lambda ne le peut pas : `String c = "x"; liste.forEach(c -> ...)` ne compile pas, car le paramètre `c` masquerait la variable locale. Depuis Java 22, on peut nommer `_` un paramètre inutilisé, comme `(_, valeur) -> ...`, ce qui évite d'inventer un nom.

## Lambdas et exceptions vérifiées

Les méthodes des interfaces standard, `apply`, `accept`, `test`, ne déclarent aucune exception vérifiée, comme l'a signalé le chapitre 11. Une lambda qui appelle une méthode déclarant `throws IOException` ne compile donc pas dans une `Function`.

```java
// ne compile pas : Files.readString lève IOException
List<String> contenus = chemins.stream()
        .map(chemin -> Files.readString(chemin))
        .toList();
```

Trois solutions existent. La plus courante consiste à attraper l'exception dans la lambda et à la relancer sous une forme non vérifiée, de préférence l'exception dédiée `UncheckedIOException` pour les entrées-sorties.

```java
List<String> contenus = chemins.stream()
        .map(chemin -> {
            try {
                return Files.readString(chemin);
            } catch (IOException e) {
                throw new UncheckedIOException(e);
            }
        })
        .toList();
```

La deuxième consiste à extraire ce bloc dans une méthode privée nommée, `lireFichier(Path)`, et à utiliser une référence de méthode : le pipeline reste lisible. La troisième consiste à définir sa propre interface fonctionnelle dont la méthode déclare l'exception, par exemple `interface FonctionRisquee<T, R> { R appliquer(T t) throws IOException; }`, utile pour ses propres API mais inutilisable avec les streams standard. Certaines bibliothèques proposent des utilitaires pour envelopper automatiquement les exceptions ; ils masquent le problème plus qu'ils ne le résolvent, et on les réserve à des cas ponctuels.

<aside class="key-takeaways">

Une lambda Java ressemble à une fonction fléchée mais implémente toujours une interface fonctionnelle, c'est-à-dire une interface à une seule méthode abstraite, que le compilateur déduit du contexte ; on l'appelle par cette méthode (`apply`, `test`, `accept`, `get`). Le paquet `java.util.function` fournit `Function`, `BiFunction`, `Supplier`, `Consumer`, `Predicate` et les opérateurs, avec des variantes primitives qui évitent l'autoboxing ; une interface maison annotée `@FunctionalInterface` donne un nom métier. `andThen`, `compose`, `and`, `or`, `negate` et `Predicate.not` composent des fonctions, et les références de méthodes existent sous quatre formes : statique, instance précise, instance quelconque et constructeur. Une lambda ne capture que des variables locales effectivement finales, contrairement aux closures JavaScript, et son `this` est celui de la classe englobante, contrairement aux classes anonymes. Enfin, les interfaces standard ne déclarent aucune exception vérifiée : il faut les convertir en exceptions non vérifiées ou extraire une méthode.

</aside>
