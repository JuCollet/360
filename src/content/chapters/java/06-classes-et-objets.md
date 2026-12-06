---
book: "java"
number: 6
title: "Classes et objets"
goal: "Écrire des classes Java : constructeurs, visibilité, static, final, et comparer avec les classes TypeScript."
part: "Le langage vu depuis TypeScript"
---

Un développeur React moderne écrit peu de classes : depuis l'arrivée des hooks, les composants sont des fonctions, et l'état vit dans des variables locales et des closures. En Java, tout code vit dans une classe. Il n'existe pas de fonction isolée au niveau d'un fichier : même la méthode `main` qui démarre le programme appartient à une classe. Les classes Java ressemblent à celles de TypeScript, mais avec des règles plus strictes et quelques mots-clés qui n'ont pas d'équivalent direct, comme `static` dans certains de ses usages ou `final`. Ce chapitre décrit comment déclarer et construire des objets, comment protéger leur état, et à quoi servent les membres statiques dans un langage sans fonctions libres.

## Anatomie d'une classe

Une classe déclare des **champs**, qui portent l'état de chaque objet, des **constructeurs**, qui initialisent cet état, et des **méthodes**, qui définissent son comportement.

```java
package be.exemple.boutique;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

public class Panier {

    private final String client;
    private final List<Ligne> lignes = new ArrayList<>();

    public Panier(String client) {
        this.client = Objects.requireNonNull(client, "client");
    }

    public void ajouter(String produit, int quantite, BigDecimal prixUnitaire) {
        if (quantite <= 0) {
            throw new IllegalArgumentException("Quantité invalide : " + quantite);
        }
        lignes.add(new Ligne(produit, quantite, prixUnitaire));
    }

    public BigDecimal total() {
        return lignes.stream()
                .map(Ligne::sousTotal)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    public String client() {
        return client;
    }
}
```

Plusieurs points diffèrent de TypeScript. Il n'existe pas de raccourci pour déclarer un champ dans les paramètres du constructeur, comme `constructor(private readonly client: string)` : on déclare le champ, puis on l'affecte dans le constructeur. Le constructeur porte le nom de la classe. Les validations y ont leur place : `Objects.requireNonNull` lève une exception si la valeur est `null`, et une `IllegalArgumentException` signale un argument invalide. Un objet ne doit jamais pouvoir exister dans un état incohérent.

Un champ non initialisé reçoit une valeur par défaut : `0` pour les nombres, `false` pour un `boolean`, `null` pour une référence. Il n'existe pas de `undefined` en Java, et pas de distinction entre une propriété absente et une propriété nulle.

## Constructeurs multiples

Java n'a ni paramètres optionnels ni valeurs par défaut. Pour offrir plusieurs façons de construire un objet, on surcharge le constructeur, et les versions courtes délèguent à la version complète avec `this(...)`. Jusqu'à Java 24, cet appel devait être la première instruction ; depuis Java 25, des instructions qui n'utilisent pas encore l'objet en construction, comme une validation des paramètres, peuvent le précéder.

```java
public class Pagination {

    private final int page;
    private final int taille;

    public Pagination(int page, int taille) {
        this.page = page;
        this.taille = taille;
    }

    public Pagination(int page) {
        this(page, 20);
    }
}
```

Quand le nombre de paramètres optionnels grandit, la surcharge devient vite illisible. On utilise alors des méthodes de fabrique nommées, présentées plus bas, ou le patron Builder, qui construit l'objet étape par étape avec des appels chaînés comme `Requete.builder().url(...).timeout(...).build()`.

## Encapsulation et accesseurs

Les modificateurs de visibilité présentés au chapitre 4 s'appliquent à chaque membre. La règle d'usage est simple : les champs sont `private`, et l'extérieur passe par des méthodes. Contrairement au `private` de TypeScript, qui n'existe qu'à la compilation et disparaît dans le JavaScript produit, le `private` de Java est appliqué par la JVM.

Pour exposer une valeur, on écrit un accesseur. Deux conventions coexistent. La convention historique des **JavaBeans** préfixe les accesseurs par `get` et `set` : `getClient()`, `setClient(...)`. Beaucoup de bibliothèques et de frameworks s'appuient encore dessus, et le chapitre 27 y revient. La convention plus récente, imposée par les records, nomme l'accesseur comme le champ : `client()`. Dans les deux cas, on évite d'exposer un setter par réflexe pour chaque champ. Une méthode qui exprime une intention, comme `ajouter(...)` ou `annuler()`, protège bien mieux la cohérence de l'objet qu'un `setStatut(...)` ouvert à tous.

## Le mot-clé this

En Java, `this` désigne toujours l'objet courant, sans exception. Il n'est jamais perdu quand une méthode est passée en paramètre ou appelée depuis un gestionnaire d'événement, et il n'existe pas d'équivalent aux problèmes de liaison qui obligent en JavaScript à utiliser des fonctions fléchées ou `bind`. On écrit `this.client` surtout pour distinguer un champ d'un paramètre du même nom, comme dans le constructeur ; ailleurs, le nom du champ suffit.

## Les membres statiques

Un membre déclaré `static` appartient à la classe elle-même et non à chaque objet. Une constante partagée en est l'exemple le plus courant : `public static final int TAILLE_MAX = 100;`. Une méthode statique s'appelle sur la classe, sans instance : `Math.max(a, b)`.

Les méthodes statiques comblent l'absence de fonctions libres. Une **classe utilitaire** regroupe des fonctions sans état sous forme de méthodes statiques, avec un constructeur privé pour empêcher son instanciation. Le JDK en contient beaucoup, comme `Objects`, `Collections` ou `Math`. Les méthodes statiques servent aussi de **méthodes de fabrique** : `List.of(...)`, `LocalDate.of(2026, 12, 5)`, `Duration.ofMinutes(30)`. Elles ont sur les constructeurs l'avantage de porter un nom explicite, de pouvoir renvoyer une instance existante ou une sous-classe, et de valider les paramètres avant la construction.

```java
public final class Pourcentage {

    private final int valeur;

    private Pourcentage(int valeur) {
        this.valeur = valeur;
    }

    public static Pourcentage de(int valeur) {
        if (valeur < 0 || valeur > 100) {
            throw new IllegalArgumentException("Hors limites : " + valeur);
        }
        return new Pourcentage(valeur);
    }
}
```

Un champ statique modifiable est en revanche à proscrire, sauf raison très précise : il est partagé par tout le programme et par tous les fils d'exécution, ce qui en fait une variable globale déguisée.

## Le mot-clé final

`final` signifie « affecté une seule fois », et s'applique à plusieurs éléments.

- **Un champ `final`** doit être affecté exactement une fois, dans sa déclaration ou dans chaque constructeur, et le compilateur le vérifie. C'est l'équivalent de `readonly` en TypeScript, mais garanti à l'exécution.
- **Une variable locale `final`** ne peut pas être réaffectée, comme un `const`. Les lambdas, présentées au chapitre 16, ne peuvent d'ailleurs capturer que des variables locales qui ne sont jamais réaffectées, dites effectivement finales.
- **Une classe `final`** ne peut pas avoir de sous-classe. `String` est finale, par exemple.
- **Une méthode `final`** ne peut pas être redéfinie par une sous-classe.

Comme `const` en JavaScript, `final` protège la variable, pas l'objet référencé. Dans la classe `Panier`, le champ `lignes` est `final`, mais la liste elle-même reste modifiable : on peut y ajouter des éléments. Le chapitre 8 montre comment obtenir de véritables objets immuables.

## Références et passage de paramètres

Une variable de type référence contient une référence vers un objet, exactement comme une variable JavaScript qui contient un objet. Affecter cette variable à une autre ne copie pas l'objet : les deux variables désignent le même. Les paramètres sont toujours passés par valeur, mais pour un objet, cette valeur est la référence. Une méthode peut donc modifier l'objet reçu, ce que l'appelant verra, mais réaffecter le paramètre n'a aucun effet à l'extérieur. Le comportement est identique à celui de JavaScript.

Il n'existe ni décomposition d'objet avec `const { a, b } = objet`, ni opérateur de propagation pour copier un objet en modifiant un champ. Le chapitre 13 montre comment les record patterns offrent une forme de décomposition, et le chapitre 8 comment créer une copie modifiée d'un objet immuable.

## La classe Object

Toute classe hérite implicitement de `Object`, la racine de la hiérarchie. Elle fournit notamment trois méthodes que les classes redéfinissent souvent : `toString()`, qui produit une représentation textuelle, utilisée par exemple dans les journaux ; `equals(...)`, qui définit l'égalité de deux objets ; et `hashCode()`, qui doit être cohérente avec `equals` pour que l'objet fonctionne dans un `HashMap` ou un `HashSet`. Par défaut, deux objets ne sont égaux que s'ils sont le même objet en mémoire. Le chapitre 12 traite ce sujet en détail.

## Les classes imbriquées

Une classe peut en déclarer une autre à l'intérieur d'elle-même. Une **classe imbriquée statique** est une classe ordinaire rangée dans une autre pour des raisons d'organisation, comme la classe `Ligne` d'un `Panier`. Une **classe interne**, sans `static`, est liée à une instance de la classe englobante et garde une référence cachée vers elle. Cette référence surprend et peut retenir en mémoire des objets qu'on croyait libérés : par défaut, une classe imbriquée se déclare `static`, ou mieux, sous forme de record, implicitement statique.

```java
public class Panier {
    // ...
    private record Ligne(String produit, int quantite, BigDecimal prixUnitaire) {
        BigDecimal sousTotal() {
            return prixUnitaire.multiply(BigDecimal.valueOf(quantite));
        }
    }
}
```

<aside class="key-takeaways">

En Java, tout code vit dans une classe, faite de champs, de constructeurs et de méthodes. Les champs se déclarent puis s'affectent dans le constructeur, qui valide les paramètres pour qu'aucun objet n'existe dans un état incohérent ; un champ non initialisé vaut `0`, `false` ou `null`. L'absence de paramètres optionnels se compense par la surcharge des constructeurs, les méthodes de fabrique statiques ou un Builder. Les champs sont privés, le `private` est appliqué à l'exécution, et `this` désigne toujours l'objet courant. `static` rattache un membre à la classe et remplace les fonctions libres, `final` interdit la réaffectation sans rendre l'objet immuable. Les objets se manipulent par référence comme en JavaScript, toute classe hérite de `Object`, et les classes imbriquées se déclarent statiques.

</aside>
