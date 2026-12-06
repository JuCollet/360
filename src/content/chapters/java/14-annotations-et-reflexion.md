---
book: "java"
number: 14
title: "Annotations et réflexion"
goal: "Comprendre comment fonctionnent les annotations et la réflexion, la base de toute la magie de Spring."
part: "Le langage vu depuis TypeScript"
---

En ouvrant une application Spring, un développeur front-end remarque d'abord les annotations : `@RestController`, `@Service`, `@Transactional`, `@Entity`, `@Test`. Elles ressemblent aux décorateurs de TypeScript, utilisés par exemple par Angular ou NestJS, et semblent déclencher des comportements par magie : une classe annotée `@Service` est créée sans qu'aucun `new` n'apparaisse, une méthode annotée `@Transactional` s'exécute dans une transaction. Cette magie a une explication simple, et la connaître change la façon dont on lit et dont on débogue une application Java. Les annotations ne font rien par elles-mêmes : ce sont des métadonnées, lues par le compilateur, par des outils au moment de la compilation, ou par des frameworks pendant l'exécution grâce à la **réflexion**. Ce chapitre explique ce mécanisme, base de presque tous les frameworks Java.

## Des métadonnées passives

Une annotation attache une information à un élément du code : une classe, une méthode, un champ, un paramètre. Certaines sont lues par le compilateur lui-même.

- `@Override` demande de vérifier qu'une méthode redéfinit bien une méthode existante, comme l'a montré le chapitre 7.
- `@Deprecated` signale un élément obsolète ; ses attributs `since` et `forRemoval` précisent depuis quand et s'il va disparaître, et le compilateur avertit les codes qui l'utilisent.
- `@SuppressWarnings("unchecked")` fait taire un avertissement précis du compilateur.
- `@FunctionalInterface` vérifie qu'une interface ne déclare qu'une seule méthode abstraite, condition pour l'utiliser avec des lambdas, comme le montrera le chapitre 16.

La grande majorité des annotations sont toutefois destinées à d'autres programmes : JUnit cherche les méthodes `@Test`, Spring les classes `@Service`, Jackson les champs `@JsonProperty`. La différence avec les décorateurs TypeScript est fondamentale. Un décorateur est une **fonction** qui s'exécute et peut modifier ou envelopper la classe ou la méthode décorée. Une annotation Java est une **donnée** inerte : tant qu'aucun code ne la lit, elle n'a strictement aucun effet. Une classe annotée `@Service` dans un projet sans Spring est une classe ordinaire.

## Déclarer une annotation

Une annotation se déclare avec `@interface`.

```java
@Retention(RetentionPolicy.RUNTIME)
@Target({ElementType.FIELD, ElementType.RECORD_COMPONENT})
public @interface Obligatoire {
    String message() default "Ce champ est obligatoire";
}
```

Deux méta-annotations, des annotations sur une annotation, en précisent l'usage. `@Target` indique sur quels éléments elle peut être posée. `@Retention` indique jusqu'où elle survit : `SOURCE` pour une annotation lue seulement par le compilateur et absente du bytecode, `CLASS` pour une annotation conservée dans les fichiers `.class` mais invisible à l'exécution, et `RUNTIME` pour une annotation lisible pendant l'exécution, indispensable aux frameworks. Une annotation peut avoir des attributs, avec des valeurs par défaut. Un attribut nommé `value` peut être renseigné sans son nom : `@SuppressWarnings("unchecked")` équivaut à `@SuppressWarnings(value = "unchecked")`.

## La réflexion

La **réflexion** permet à un programme d'examiner et de manipuler sa propre structure pendant l'exécution : lister les champs et les méthodes d'une classe, lire leurs annotations, créer des objets, appeler des méthodes, lire et écrire des champs, y compris privés. Tout part d'un objet `Class`, qu'on obtient de trois façons : `objet.getClass()`, `Commande.class`, ou `Class.forName("be.exemple.Commande")` à partir d'un nom.

L'exemple suivant écrit un petit validateur, qui lit l'annotation `@Obligatoire` sur les composants d'un record et vérifie qu'ils ne sont pas vides.

```java
public record Inscription(@Obligatoire String email, @Obligatoire String nom, String societe) {}

public final class Validateur {

    public static List<String> erreurs(Record objet) throws ReflectiveOperationException {
        var erreurs = new ArrayList<String>();
        for (RecordComponent composant : objet.getClass().getRecordComponents()) {
            Obligatoire regle = composant.getAnnotation(Obligatoire.class);
            if (regle == null) {
                continue;
            }
            Object valeur = composant.getAccessor().invoke(objet);
            if (valeur == null || valeur.toString().isBlank()) {
                erreurs.add(composant.getName() + " : " + regle.message());
            }
        }
        return erreurs;
    }
}
```

`getRecordComponents()` liste les composants du record, `getAnnotation` lit l'annotation sur chacun, et `getAccessor().invoke(objet)` appelle l'accesseur par réflexion pour obtenir la valeur. En une vingtaine de lignes, on a reproduit le principe de Bean Validation, la bibliothèque de validation par annotations que le livre consacré à Spring Boot présente avec ses `@NotBlank` et `@Email`. Les opérations de réflexion lèvent des exceptions vérifiées, regroupées sous `ReflectiveOperationException`, qu'un vrai framework convertirait en exceptions non vérifiées comme l'a montré le chapitre 11.

## Comment les frameworks s'en servent

Une fois ce mécanisme compris, les frameworks perdent leur mystère.

- **JUnit** parcourt les classes de test, cherche par réflexion les méthodes annotées `@Test`, crée une instance de la classe et invoque chacune de ces méthodes.
- **Jackson**, la bibliothèque de conversion JSON, examine les champs, les accesseurs ou les composants d'un record pour savoir quelles propriétés écrire et lire, en tenant compte d'annotations comme `@JsonProperty` ou `@JsonIgnore`.
- **Spring** parcourt les paquets de l'application au démarrage, repère les classes annotées `@Component` ou ses variantes, examine leurs constructeurs, crée les objets dans le bon ordre et passe à chacun ceux dont il dépend. C'est l'injection de dépendances, sujet central du livre consacré à Spring Boot.
- **JPA** lit les annotations `@Entity`, `@Id` ou `@Column` pour savoir comment faire correspondre une classe à une table.

Les frameworks combinent souvent plusieurs annotations en une seule, grâce aux méta-annotations. `@RestController` de Spring est elle-même annotée `@Controller` et `@ResponseBody` : Spring, en lisant les annotations d'une classe, lit aussi les annotations de ses annotations. Pour comprendre ce que fait une annotation de framework, un réflexe utile consiste à ouvrir sa déclaration dans l'IDE, avec Cmd ou Ctrl et B, et à regarder ses méta-annotations et sa documentation.

## Les proxies

Certaines annotations modifient le comportement d'une méthode, comme `@Transactional`, qui ouvre une transaction avant l'appel et la valide après. Une annotation inerte ne peut pas faire cela seule. Le framework crée à l'exécution un **proxy** : un objet qui a la même interface que l'objet d'origine, s'intercale devant lui, exécute un traitement avant et après chaque appel, et lui délègue le vrai travail. Le JDK sait créer des proxies pour des interfaces avec `java.lang.reflect.Proxy`. Pour des classes, les frameworks génèrent à l'exécution une sous-classe en bytecode grâce à des bibliothèques comme Byte Buddy. Ce mécanisme explique un piège bien connu de Spring, détaillé dans le livre qui lui est consacré : un appel d'une méthode à une autre méthode de la même classe ne passe pas par le proxy, et l'annotation est alors ignorée.

## Le traitement à la compilation

La réflexion n'est pas le seul moyen d'exploiter des annotations. Un **processeur d'annotations** est un programme branché sur le compilateur qui lit les annotations pendant la compilation et génère du code source supplémentaire, compilé avec le reste. MapStruct génère ainsi le code de conversion entre deux types à partir d'une interface annotée, et d'autres bibliothèques génèrent du code d'injection de dépendances sans aucune réflexion. Le code généré est visible, se débogue comme du code ordinaire, et ses erreurs apparaissent dès la compilation. Lombok, présenté au chapitre 26, occupe une place à part : il modifie directement les classes en cours de compilation, ce qui va au-delà de ce que permet officiellement l'API des processeurs d'annotations.

## Les coûts de la réflexion

La réflexion a un prix. Elle est plus lente qu'un appel direct, même si la JVM l'optimise bien. Surtout, elle déplace les erreurs de la compilation vers l'exécution : une annotation mal configurée, un constructeur ambigu ou une méthode mal nommée ne se révèlent qu'au démarrage de l'application, parfois dans un message d'erreur de plusieurs dizaines de lignes. Elle rend aussi le code moins explicite, ce qu'on appelle familièrement la magie des frameworks. Elle se heurte enfin à l'encapsulation forte du JDK, décrite au chapitre 4, et complique la compilation native avec GraalVM, qui doit connaître à l'avance toutes les classes manipulées par réflexion. Spring Boot répond à cette dernière contrainte par une phase de traitement anticipé qui précalcule au build une partie de ce qu'il faisait au démarrage.

Dans le code d'une application, on écrit donc rarement de la réflexion soi-même : on la laisse aux frameworks et aux bibliothèques. Comprendre son fonctionnement sert surtout à lire et à déboguer, et à garder en tête qu'une annotation n'a d'effet que si quelque chose la lit.

<aside class="key-takeaways">

Une annotation Java est une métadonnée inerte, contrairement à un décorateur TypeScript qui est une fonction exécutée : elle n'a d'effet que si le compilateur, un outil ou un framework la lit. `@Retention(RUNTIME)` la rend lisible à l'exécution, `@Target` précise où la poser, et les méta-annotations permettent de composer des annotations. La réflexion permet d'examiner classes, méthodes, champs et annotations, de créer des objets et d'invoquer des méthodes pendant l'exécution ; JUnit, Jackson, Spring et JPA reposent sur elle, et des proxies générés à l'exécution ajoutent du comportement autour des méthodes annotées. Les processeurs d'annotations génèrent du code à la compilation. La réflexion déplace les erreurs vers l'exécution et rend le code moins explicite : on la laisse aux frameworks.

</aside>
