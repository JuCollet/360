---
book: "java"
number: 29
title: "Qualité de code"
goal: "Utiliser Sonar, SpotBugs, Checkstyle et la Javadoc comme on utilise ESLint et Prettier côté front."
part: "Outillage et qualité"
---

Un projet front-end moderne arrive avec son outillage de qualité : Prettier formate à l'enregistrement, ESLint signale les erreurs probables et impose des conventions, `tsc` en mode strict refuse les accès non sûrs, et la CI échoue si l'un d'eux proteste. Sans ces garde-fous, une base de code partagée par plusieurs personnes se dégrade vite. Java dispose des mêmes catégories d'outils, souvent plus anciens et plus nombreux, mais répartis entre des projets distincts qu'il faut choisir et brancher soi-même sur le build. Ce chapitre fait correspondre chaque habitude front-end à son équivalent : le formatage avec Spotless, les conventions avec Checkstyle, la détection de bugs avec SpotBugs, Error Prone et PMD, la nullabilité avec NullAway, l'analyse continue avec SonarQube, les règles d'architecture avec ArchUnit, la documentation avec Javadoc et les avertissements du compilateur. Il termine par l'intégration dans la CI et par une approche pragmatique pour introduire ces outils sur un code existant.

## Le paysage des outils

| Côté front-end | Côté Java | Rôle |
| --- | --- | --- |
| Prettier | Spotless avec google-java-format ou palantir-java-format | formatage automatique |
| `.editorconfig` | `.editorconfig`, formateur d'IntelliJ | réglages communs aux éditeurs |
| ESLint, règles de style | Checkstyle | conventions de nommage et de structure |
| ESLint, règles de bugs | SpotBugs, Error Prone, PMD | détection d'erreurs probables |
| `tsc --strict`, `strictNullChecks` | NullAway, avertissements de `javac` | vérifications supplémentaires à la compilation |
| SonarQube ou Codecov | SonarQube, SonarCloud, JaCoCo | suivi de la qualité et de la couverture |
| dependency-cruiser, règles d'import | ArchUnit | règles d'architecture |
| JSDoc, TSDoc | Javadoc | documentation des API |

Une différence de culture mérite d'être notée : en JavaScript, ESLint couvre à la fois le style et la détection de bugs grâce à ses plugins. En Java, ces rôles sont séparés, et une équipe en choisit rarement plus de trois ou quatre. Un ensemble courant est Spotless pour le formatage, Error Prone avec NullAway à la compilation, et SonarQube dans la CI.

## Le formatage

Comme avec Prettier, le formatage ne se discute pas, il s'applique. **Spotless** est un plugin Maven et Gradle qui applique un formateur et vérifie que le code le respecte. Les deux formateurs les plus répandus sont **google-java-format**, qui suit le guide de style de Google avec une indentation de deux espaces et n'offre volontairement presque aucun réglage, et **palantir-java-format**, une variante avec quatre espaces et des lignes plus longues, mieux adaptée aux chaînes de lambdas et de streams.

```kotlin
// build.gradle.kts
plugins {
    java
    id("com.diffplug.spotless") version "7.0.2"
}

spotless {
    java {
        palantirJavaFormat()
        removeUnusedImports()
        importOrder()
    }
}
```

```shell
./gradlew spotlessApply   # reformate tout le code
./gradlew spotlessCheck   # échoue si un fichier n'est pas formaté
./mvnw spotless:apply     # équivalent Maven
```

La tâche `spotlessCheck` est rattachée à `check`, si bien que le build échoue sur un fichier mal formaté, comme un `prettier --check` en CI. Pour éviter les allers-retours, on configure le formateur d'IntelliJ de façon cohérente, avec le plugin google-java-format ou palantir-java-format disponible pour l'IDE, et un fichier `.editorconfig` à la racine pour les réglages de base communs à tous les éditeurs : encodage, fin de ligne, indentation. Le numéro de version de l'exemple est indicatif.

## Les conventions avec Checkstyle

**Checkstyle** vérifie des règles de style au-delà de la mise en forme : conventions de nommage, longueur des méthodes, imports avec joker, présence de Javadoc sur les API publiques, nombre de paramètres. Il est fourni avec deux configurations de référence, celle de Google et celle de Sun, qu'on adapte dans un fichier XML. Une partie de ses règles fait doublon avec un formateur automatique : quand Spotless est en place, on désactive les règles de mise en forme pour éviter qu'ils se contredisent, et on garde Checkstyle pour les conventions qu'un formateur ne peut pas imposer, comme le nommage. Beaucoup d'équipes modernes s'en passent entièrement, en s'appuyant sur le formateur et sur SonarQube.

## La détection de bugs

Trois outils cherchent des erreurs probables, chacun à sa façon.

- **SpotBugs**, successeur de FindBugs, analyse le **bytecode** compilé. Il détecte par exemple un `equals` sans `hashCode`, une comparaison de chaînes avec `==`, une ressource jamais fermée, une valeur de retour ignorée ou un champ mutable exposé.
- **Error Prone**, développé par Google, s'insère **dans le compilateur** `javac` comme un plugin. Ses vérifications s'exécutent pendant la compilation et produisent des erreurs ou des avertissements au même titre que les erreurs de type, avec souvent une suggestion de correction. Il repère des erreurs subtiles comme un format de chaîne qui ne correspond pas aux arguments ou un `Optional` comparé avec `==`.
- **PMD** analyse le **code source** à partir de règles configurables : code mort, blocs `catch` vides, complexité excessive. Il inclut un détecteur de code dupliqué, CPD.

Error Prone est le plus proche de l'expérience ESLint dans l'éditeur, puisque les problèmes apparaissent dès la compilation ; SpotBugs et PMD sont plutôt exécutés dans le build ou en CI.

## La nullabilité avec NullAway

Le chapitre 10 a présenté les annotations JSpecify, `@Nullable` et `@NullMarked`, qui documentent quelles références peuvent être nulles. **NullAway**, un plugin d'Error Prone développé par Uber, transforme cette documentation en vérification : dans les paquets déclarés, il refuse à la compilation tout déréférencement d'une valeur `@Nullable` non vérifiée, et tout passage de `null` là où il n'est pas permis. C'est l'équivalent le plus proche de `strictNullChecks` en TypeScript.

```kotlin
// build.gradle.kts, avec le plugin net.ltgt.errorprone
import net.ltgt.gradle.errorprone.CheckSeverity
import net.ltgt.gradle.errorprone.errorprone

dependencies {
    errorprone(libs.errorprone.core)
    errorprone(libs.nullaway)
    implementation(libs.jspecify)
}

tasks.withType<JavaCompile>().configureEach {
    options.compilerArgs.addAll(listOf("-Xlint:all", "-Werror"))
    options.errorprone {
        check("NullAway", CheckSeverity.ERROR)
        option("NullAway:AnnotatedPackages", "com.exemple")
    }
}
```

Les dépendances sont ici déclarées par un catalogue de versions Gradle, un fichier `gradle/libs.versions.toml` qui centralise les numéros de version du projet. Les lignes `-Xlint:all` et `-Werror` sont détaillées plus loin.

```java
@NullMarked
package com.exemple.livraison;
```

```java
public String villeDeLivraison(Commande commande) {
    @Nullable Adresse adresse = commande.adresseLivraison();
    return adresse.ville(); // refusé par NullAway : adresse peut être nulle
}
```

## SonarQube et SonarCloud

**SonarQube**, auto-hébergé, et **SonarCloud**, son équivalent en service en ligne, analysent le code à chaque build de CI et conservent l'historique. Ils combinent des centaines de règles de bugs, de vulnérabilités et de « code smells », la mesure de la duplication, et la couverture de tests calculée par JaCoCo, comme l'a montré le chapitre 24 : le plugin JaCoCo produit un rapport XML que l'analyse Sonar importe.

Deux notions structurent l'outil. La **dette technique** estime le temps nécessaire pour corriger les problèmes relevés : c'est un ordre de grandeur, pas une mesure précise. La **quality gate** est un ensemble de conditions qui décident si le build passe, par exemple aucun nouveau bug, une couverture d'au moins 80 % sur le code nouveau, moins de 3 % de duplication. La pratique recommandée applique ces conditions au **code nouveau** uniquement : on ne bloque pas une équipe à cause de dix ans d'historique, mais on exige que chaque modification soit propre. Une extension pour l'IDE, longtemps appelée SonarLint, affiche les mêmes règles pendant l'écriture, comme ESLint dans l'éditeur.

## Des règles d'architecture avec ArchUnit

Le chapitre 7 a présenté l'architecture ports et adapters : le domaine ne doit dépendre ni de l'infrastructure ni d'un framework. Cette règle est facile à énoncer et facile à violer par un import ajouté distraitement. **ArchUnit** permet de l'écrire sous forme de test JUnit, exécuté avec les autres.

```java
package com.exemple;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;

import com.tngtech.archunit.core.importer.ImportOption;
import com.tngtech.archunit.junit.AnalyzeClasses;
import com.tngtech.archunit.junit.ArchTest;
import com.tngtech.archunit.lang.ArchRule;

@AnalyzeClasses(packages = "com.exemple", importOptions = ImportOption.DoNotIncludeTests.class)
class ArchitectureTest {

    @ArchTest
    static final ArchRule le_domaine_ignore_l_infrastructure = noClasses()
            .that().resideInAPackage("..domaine..")
            .should().dependOnClassesThat()
            .resideInAnyPackage("..infrastructure..", "org.springframework..", "jakarta.persistence..")
            .because("le domaine ne connaît que ses propres ports");

    @ArchTest
    static final ArchRule les_adapters_ne_se_connaissent_pas = noClasses()
            .that().resideInAPackage("..infrastructure.web..")
            .should().dependOnClassesThat().resideInAPackage("..infrastructure.persistance..");
}
```

Si une classe de `com.exemple.commande.domaine` importe un dépôt JPA ou une annotation Spring, le test échoue en citant la classe et la dépendance fautives. ArchUnit propose aussi des règles prêtes à l'emploi pour les architectures en couches et en oignon, et des vérifications de nommage ou d'annotations. C'est un excellent moyen de rendre une décision d'architecture exécutable plutôt que de la laisser dans un document.

## La Javadoc

La **Javadoc** est l'ancêtre de JSDoc : un commentaire `/** ... */` placé avant une classe ou une méthode, avec des balises standard, à partir duquel l'outil `javadoc` génère une documentation HTML. Les IDE l'affichent au survol.

```java
/**
 * Calcule les frais de livraison d'une commande.
 *
 * <p>Les commandes dont le total dépasse le seuil de gratuité ne paient
 * aucun frais. Le poids est arrondi au kilogramme supérieur.
 *
 * @param commande la commande à livrer, avec au moins une ligne
 * @param zone la zone de destination
 * @return les frais en euros, jamais négatifs
 * @throws ZoneNonDesservieException si aucun transporteur ne couvre la zone
 * @see GrilleTarifaire
 */
public BigDecimal fraisDeLivraison(Commande commande, Zone zone) { ... }
```

`@param` décrit chaque paramètre, `@return` la valeur renvoyée, `@throws` les exceptions possibles, y compris non vérifiées quand elles font partie du contrat. `{@link Commande}` crée un lien et `{@code null}` met en forme du code. Le contenu est en HTML, d'où les balises `<p>`. Depuis Java 23, on peut aussi écrire des commentaires de documentation en **Markdown**, introduits par `///` sur chaque ligne ; cette forme reste peu répandue dans le code existant. On documente les API publiques et le « pourquoi » des choix non évidents, pas ce que le nom d'une méthode dit déjà.

## Le compilateur et la CI

Le compilateur `javac` lui-même émet des avertissements, mais n'en affiche qu'une partie par défaut. L'option `-Xlint:all` les active tous : types bruts, conversions non vérifiées, API dépréciées, cas manquants dans un `switch`. L'option `-Werror` transforme les avertissements en erreurs, l'équivalent d'un `tsc` strict qui refuse de compiler.

```xml
<plugin>
    <groupId>org.apache.maven.plugins</groupId>
    <artifactId>maven-compiler-plugin</artifactId>
    <configuration>
        <release>21</release>
        <compilerArgs>
            <arg>-Xlint:all</arg>
            <arg>-Werror</arg>
        </compilerArgs>
    </configuration>
</plugin>
```

L'ensemble de ces outils se branche sur les phases du build décrites au chapitre 3 : avec Maven, les vérifications sont rattachées à `verify`, et `./mvnw verify` exécute compilation, tests, couverture et analyses ; avec Gradle, `./gradlew check` joue le même rôle. La CI lance cette commande unique et échoue au moindre problème, puis envoie l'analyse à SonarQube. Le développeur lance la même commande avant de pousser : il n'y a pas de différence entre ce qui est vérifié localement et en CI.

## Pragmatisme sur un code existant

Activer `-Werror`, NullAway et toutes les règles de Checkstyle sur un projet de cinq cent mille lignes produit des milliers d'erreurs et un build rouge pour des semaines. On procède par étapes. On reformate tout le code en une seule fois, dans un commit isolé que l'on déclare dans `.git-blame-ignore-revs` pour ne pas polluer l'historique. On active les règles d'abord en avertissement, on les durcit paquet par paquet, NullAway se limitant aux paquets annotés. Sonar se règle sur le code nouveau. Une règle qui génère surtout du bruit se désactive plutôt que d'être contournée partout.

Ces outils servent la revue de code, ils ne la remplacent pas. En automatisant le formatage et les erreurs mécaniques, ils libèrent la revue pour ce qu'aucun outil ne vérifie : la justesse métier, la lisibilité, la pertinence d'une abstraction, la qualité des tests.

Ce chapitre clôt le tour de Java vu depuis TypeScript : l'écosystème et la JVM, le langage et son typage nominal, les collections et le style fonctionnel, la concurrence, puis l'outillage qui accompagne le code au quotidien. La plupart des applications Java côté serveur s'appuient toutefois sur un framework qui organise tout cela : injection de dépendances, configuration, accès aux données, API web, sécurité, tests d'intégration. Le livre consacré à Spring Boot reprend là où celui-ci s'arrête, en s'appuyant sur les notions posées ici, des annotations aux ports et adapters en passant par la journalisation et les tests.

<aside class="key-takeaways">

Chaque outil front-end a son équivalent Java, mais les rôles sont répartis entre des projets distincts à brancher sur le build. Spotless applique google-java-format ou palantir-java-format comme Prettier, et Checkstyle vérifie des conventions qu'un formateur ne couvre pas. SpotBugs analyse le bytecode, Error Prone s'insère dans le compilateur, PMD analyse le source, et NullAway, plugin d'Error Prone, vérifie la nullabilité déclarée avec JSpecify comme `strictNullChecks`. SonarQube suit bugs, dette technique et couverture JaCoCo, avec une quality gate appliquée de préférence au code nouveau, et ArchUnit transforme les règles d'architecture en tests. La Javadoc documente les API avec `@param`, `@return` et `@throws`, et `-Xlint:all` avec `-Werror` durcit le compilateur. Tout s'exécute par `mvn verify` ou `gradle check` en local comme en CI, et s'introduit progressivement sur un code existant.

</aside>
