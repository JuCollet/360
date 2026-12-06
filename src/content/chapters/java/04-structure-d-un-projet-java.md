---
book: "java"
number: 4
title: "Structure d'un projet Java"
goal: "S'y retrouver dans les packages, le classpath et les modules, et prendre en main IntelliJ."
part: "L'écosystème"
---

Un projet front-end laisse une grande liberté d'organisation : les fichiers se rangent comme on veut, chaque fichier est un module, et ce qui n'est pas exporté reste privé. Java impose beaucoup plus de conventions. L'emplacement d'un fichier dépend du paquet de sa classe, le nom du fichier dépend du nom de la classe, et la visibilité se règle à l'échelle du paquet. À l'exécution, la JVM cherche les classes dans une liste de répertoires et d'archives, le classpath, dont les erreurs sont parmi les plus déroutantes pour un débutant. Ce chapitre décrit cette organisation, de l'arborescence des dossiers jusqu'aux modules, et donne les premiers réflexes pour travailler efficacement dans IntelliJ IDEA, l'environnement de développement le plus utilisé en Java.

## L'arborescence standard

Maven a fixé une structure de dossiers que Gradle a reprise et que presque tous les projets suivent :

```javascript
catalogue/
├── pom.xml
├── mvnw
└── src/
    ├── main/
    │   ├── java/
    │   │   └── be/exemple/catalogue/
    │   │       ├── CatalogueApplication.java
    │   │       └── produit/
    │   │           ├── Produit.java
    │   │           └── ProduitService.java
    │   └── resources/
    │       └── application.yml
    └── test/
        ├── java/
        │   └── be/exemple/catalogue/produit/
        │       └── ProduitServiceTest.java
        └── resources/
```

Le code de production vit dans `src/main/java`, les fichiers non compilés comme la configuration ou les traductions dans `src/main/resources`, et les tests dans `src/test/java` avec leurs propres ressources. Les tests ne sont pas placés à côté du code testé, comme on le fait souvent avec des fichiers `.test.ts`, mais dans une arborescence parallèle qui reproduit les mêmes paquets. Le résultat du build va dans `target` avec Maven, ou `build` avec Gradle, et ne se versionne jamais.

## Les paquets

Chaque classe appartient à un **paquet**, ou package, déclaré en première ligne du fichier. Par convention, le nom commence par un nom de domaine inversé, pour éviter les collisions entre organisations, puis descend vers le projet et ses sous-parties : `be.exemple.catalogue.produit`. Le nom du paquet doit correspondre exactement au chemin du fichier sous `src/main/java`.

```java
package be.exemple.catalogue.produit;

import java.math.BigDecimal;
import java.util.List;

public class ProduitService {

    public BigDecimal total(List<Produit> produits) {
        return produits.stream()
                .map(Produit::prix)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
    }
}
```

Trois règles complètent celle du chemin. Un fichier contient au plus une classe publique de premier niveau, et le fichier porte exactement le nom de cette classe : `ProduitService.java`. Les classes du même paquet se voient sans import, comme `Produit` dans l'exemple. Les classes du paquet `java.lang`, comme `String`, `Integer` ou `Math`, sont importées implicitement partout. Un import `java.util.*` importe toutes les classes d'un paquet, mais la plupart des équipes préfèrent des imports explicites, que l'IDE gère de toute façon automatiquement. Un `import static` importe directement une méthode ou une constante statique, comme `import static java.lang.Math.max;`.

La différence avec les modules JavaScript est notable : en TypeScript, un import pointe vers un fichier par un chemin relatif ; en Java, il désigne une classe par son nom complet, indépendamment de l'endroit d'où on l'importe. Il n'existe pas de `../../`, et déplacer une classe revient à changer son paquet, ce que l'IDE répercute dans tous les imports.

## La visibilité au niveau du paquet

En TypeScript, la frontière de visibilité est le fichier : ce qui est exporté est public, le reste est privé au module. En Java, la visibilité se déclare sur chaque classe, champ et méthode, avec quatre niveaux.

| Modificateur | Visible depuis |
| --- | --- |
| `public` | partout |
| `protected` | le même paquet et les sous-classes |
| aucun, dit package-private | le même paquet uniquement |
| `private` | la classe elle-même |

Le niveau sans modificateur est le plus mal connu et le plus utile pour organiser un projet. Une classe déclarée sans `public` n'est visible que dans son paquet : elle peut servir de détail d'implémentation, invisible pour le reste de l'application. Si un paquet `produit` expose seulement `ProduitService` en `public` et garde ses classes de calcul en package-private, les autres paquets ne peuvent pas dépendre de ces détails, et on peut les modifier librement. C'est l'équivalent Java d'un fichier `index.ts` qui ne réexporte qu'une partie d'un dossier, mais vérifié par le compilateur.

Attention à une conséquence : les sous-paquets ne sont pas des enfants au sens de la visibilité. `be.exemple.catalogue.produit.calcul` est un paquet distinct de `be.exemple.catalogue.produit`, et n'a pas accès à ses classes package-private.

## Organiser ses paquets

Deux grandes approches existent. Le rangement **par couche** crée des paquets `controller`, `service`, `repository`, `model`. Il est simple au début, mais une fonctionnalité se retrouve éparpillée dans quatre paquets, et toutes les classes doivent être publiques pour se voir entre couches. Le rangement **par fonctionnalité** crée des paquets `produit`, `commande`, `client`, chacun contenant tout ce qui le concerne. Il profite pleinement de la visibilité package-private, rend chaque fonctionnalité lisible d'un coup d'œil et passe mieux à l'échelle. C'est le même débat qu'entre un dossier `components/` global et des dossiers par fonctionnalité dans une application React. Le livre consacré à Spring Boot reprend cette question à l'échelle d'une application complète.

## Le classpath

À l'exécution, la JVM doit trouver le fichier compilé de chaque classe utilisée. Elle le cherche dans le **classpath** : une liste ordonnée de répertoires et d'archives JAR. On peut le passer à la main, `java -cp target/classes:lib/slf4j-api.jar be.exemple.catalogue.Main`, mais en pratique Maven, Gradle et l'IDE le construisent à partir des dépendances déclarées. Dans un fat JAR, un chargeur de classes spécial lit les archives embarquées.

Les fichiers de `src/main/resources` sont copiés dans le classpath à côté des classes. On les lit donc par leur chemin dans le classpath, et non sur le disque, ce qui fonctionne aussi bien depuis l'IDE que depuis une archive :

```java
try (var flux = getClass().getResourceAsStream("/messages.properties")) {
    var messages = new java.util.Properties();
    messages.load(flux);
}
```

Trois erreurs liées au classpath reviennent souvent et méritent d'être distinguées.

- **ClassNotFoundException** : le code a demandé une classe par son nom, souvent par réflexion ou par un chargement dynamique, et elle n'est pas dans le classpath. Typiquement, un pilote de base de données oublié.
- **NoClassDefFoundError** : la classe existait à la compilation mais manque à l'exécution, ou son initialisation a échoué. Le signe d'une dépendance absente de l'archive finale ou d'une portée mal choisie.
- **NoSuchMethodError** : la classe est présente, mais pas dans la version attendue. C'est le symptôme classique d'un conflit de versions, présenté au chapitre 3.

## Les modules en survol

Java 9 a introduit un système de **modules**, souvent appelé JPMS. Un module est un ensemble de paquets accompagné d'un fichier `module-info.java` qui déclare les modules dont il dépend, avec `requires`, et les paquets qu'il expose, avec `exports`. Les paquets non exportés deviennent inaccessibles de l'extérieur, même pour leurs classes publiques : c'est une encapsulation plus forte que la visibilité package-private.

```java
module be.exemple.catalogue {
    requires org.slf4j;
    exports be.exemple.catalogue.produit;
}
```

Le JDK lui-même est découpé en modules, ce qui permet à `jlink` de construire un environnement d'exécution réduit. Les applications, en revanche, restent très majoritairement sur le classpath, sans `module-info.java`, et Spring Boot fonctionne ainsi. On rencontre surtout les modules à travers leurs effets : depuis Java 16 et 17, le JDK interdit par défaut l'accès par réflexion à ses classes internes. Une vieille bibliothèque qui tente cet accès provoque une `InaccessibleObjectException`, avec un message du type « module java.base does not open java.lang to unnamed module ». La vraie solution est de mettre à jour la bibliothèque ; l'option `--add-opens` sert de contournement temporaire.

## Prendre en main IntelliJ IDEA

IntelliJ IDEA, de JetBrains, est l'IDE de référence pour Java. Visual Studio Code fonctionne aussi avec les extensions Java, mais l'outillage d'IntelliJ reste plus complet. On ouvre un projet en ouvrant son `pom.xml` ou son `build.gradle.kts` : l'IDE importe la structure, télécharge les dépendances et indexe tout le code, ce qui peut prendre quelques minutes la première fois. Il faut ensuite vérifier le JDK du projet dans la structure du projet. Après toute modification du fichier de build, l'IDE propose de recharger le projet ; si une dépendance semble introuvable alors qu'elle est déclarée, c'est le premier réflexe.

Quelques gestes rendent rapidement productif.

- **Naviguer.** Deux appuis sur Maj ouvrent une recherche universelle dans les classes, fichiers, actions et réglages. Cmd ou Ctrl avec B, ou un clic avec Cmd ou Ctrl enfoncé, va à la déclaration d'un symbole, y compris dans les bibliothèques, que l'IDE décompile si les sources ne sont pas disponibles. Alt ou Option avec F7 liste tous les usages.
- **Corriger.** Alt ou Option avec Entrée propose des actions sur l'élément sous le curseur : ajouter un import, créer une méthode manquante, transformer une boucle en stream ou une classe en record. C'est aussi un excellent moyen de découvrir les idiomes modernes du langage.
- **Refactoriser.** Maj avec F6 renomme un symbole partout. Grâce au typage statique, les refactorisations d'IntelliJ sont sûres : renommer une méthode ou déplacer une classe dans un autre paquet met à jour tout le projet sans rien casser.
- **Déboguer.** On lance une application ou un test en mode débogage depuis la marge de l'éditeur. Les points d'arrêt conditionnels, l'évaluation d'expressions pendant une pause et l'affichage de la valeur des variables directement dans le code rendent le débogueur bien plus utile que des journaux temporaires.

<aside class="key-takeaways">

Un projet Java suit l'arborescence `src/main/java`, `src/main/resources` et `src/test/java`, avec des tests dans des paquets parallèles. Le paquet d'une classe correspond à son chemin, le fichier porte le nom de sa classe publique, et les imports désignent des classes par leur nom complet. La visibilité se règle sur quatre niveaux, dont le niveau package-private qui permet de cacher les détails d'une fonctionnalité rangée dans son propre paquet. La JVM cherche les classes et les ressources dans le classpath, construit par l'outil de build, et ses erreurs signalent une classe absente ou une mauvaise version. Les modules existent mais la plupart des applications restent sur le classpath. IntelliJ IDEA offre une navigation, des corrections et des refactorisations sûres grâce au typage statique.

</aside>
