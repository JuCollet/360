---
book: "java"
number: 3
title: "Maven et Gradle"
goal: "Lire et modifier un pom.xml ou un build.gradle comme on le fait d'un package.json : dépendances, scopes, BOM, plugins, cycle de build."
part: "L'écosystème"
---

Côté front-end, un seul fichier décrit le projet : le `package.json`. Il liste les dépendances, les scripts de build et de test, et le gestionnaire de paquets se charge du reste. En Java, ce rôle revient à l'outil de build, et deux outils se partagent l'essentiel du terrain : **Maven**, avec son fichier `pom.xml`, et **Gradle**, avec son fichier `build.gradle` ou `build.gradle.kts`. Ils gèrent les dépendances, compilent le code, lancent les tests et produisent l'archive finale. Ce chapitre décrit leur fonctionnement à partir de ce qu'on connaît déjà avec npm, en insistant sur les différences qui surprennent le plus : une seule version par bibliothèque, des versions gérées par des listes de référence, et un cycle de build fait de phases.

## Les coordonnées d'une dépendance

Une bibliothèque Java est identifiée par trois **coordonnées** : un `groupId`, qui désigne l'organisation, souvent sous la forme d'un nom de domaine inversé ; un `artifactId`, le nom de la bibliothèque ; et une `version`. On les écrit souvent à la suite, séparées par deux-points : `org.slf4j:slf4j-api:2.0.17`. Le `groupId` joue un rôle comparable au scope `@organisation` d'un paquet npm.

Les bibliothèques sont publiées sur **Maven Central**, l'équivalent du registre npm, sous forme d'archives JAR accompagnées d'un fichier qui décrit leurs propres dépendances. Une entreprise ajoute souvent un dépôt interne, comme Nexus ou Artifactory, qui sert de miroir et héberge ses bibliothèques privées. Les fichiers téléchargés ne sont pas copiés dans chaque projet comme dans `node_modules` : ils sont rangés une seule fois dans un cache local partagé par tous les projets du poste, `~/.m2/repository` pour Maven, et l'outil les référence depuis là.

Une version qui se termine par `-SNAPSHOT`, comme `1.0.0-SNAPSHOT`, désigne une version en cours de développement, susceptible de changer ; une version sans ce suffixe est considérée comme figée et ne doit plus jamais être republiée.

## Le fichier pom.xml

Maven décrit le projet dans un fichier XML, le **POM**, pour Project Object Model.

```xml
<project>
  <modelVersion>4.0.0</modelVersion>

  <groupId>be.exemple</groupId>
  <artifactId>catalogue</artifactId>
  <version>1.0.0-SNAPSHOT</version>

  <properties>
    <maven.compiler.release>21</maven.compiler.release>
  </properties>

  <dependencyManagement>
    <dependencies>
      <dependency>
        <groupId>org.junit</groupId>
        <artifactId>junit-bom</artifactId>
        <version>5.12.2</version>
        <type>pom</type>
        <scope>import</scope>
      </dependency>
    </dependencies>
  </dependencyManagement>

  <dependencies>
    <dependency>
      <groupId>org.slf4j</groupId>
      <artifactId>slf4j-api</artifactId>
      <version>2.0.17</version>
    </dependency>
    <dependency>
      <groupId>org.junit.jupiter</groupId>
      <artifactId>junit-jupiter</artifactId>
      <scope>test</scope>
    </dependency>
  </dependencies>
</project>
```

Le projet a lui-même des coordonnées, car tout projet Maven peut devenir une dépendance d'un autre. La propriété `maven.compiler.release` fixe la version de Java visée. La section `dependencies` liste les bibliothèques utilisées. La dépendance JUnit n'a pas de version : elle vient de la section `dependencyManagement`, expliquée plus loin. Les versions de l'exemple sont illustratives.

## Les portées

Chaque dépendance a une **portée**, ou scope, qui indique dans quels contextes elle est disponible. C'est une version plus fine de la distinction entre `dependencies` et `devDependencies` de npm.

- `compile`, la portée par défaut : la bibliothèque sert à compiler, à tester et à exécuter.
- `test` : uniquement pour compiler et exécuter les tests, comme JUnit ou Mockito. C'est l'équivalent le plus direct d'une `devDependency`.
- `runtime` : inutile pour compiler, nécessaire à l'exécution, typiquement un pilote de base de données qu'on n'appelle qu'à travers une interface standard.
- `provided` : nécessaire pour compiler, mais fournie par l'environnement d'exécution, par exemple un serveur d'applications. Elle n'est pas embarquée dans l'archive finale.

## Une seule version par bibliothèque

Voici la différence la plus importante avec npm. Quand deux paquets npm dépendent de deux versions différentes d'une même bibliothèque, npm peut installer les deux, chacune dans son propre `node_modules` imbriqué. En Java, toutes les classes sont chargées depuis un même classpath, présenté au chapitre 4, et une classe donnée ne peut y exister qu'une fois. L'outil de build doit donc choisir **une seule version** de chaque bibliothèque pour tout le projet.

Les deux outils ne choisissent pas de la même façon. Maven retient la version la plus proche du projet dans l'arbre des dépendances : une dépendance déclarée directement l'emporte sur une dépendance transitive, et à profondeur égale, la première déclarée gagne. Gradle retient par défaut la version la plus élevée demandée. Dans les deux cas, le choix peut tomber sur une version qu'une autre bibliothèque ne supporte pas. Le symptôme typique apparaît à l'exécution, pas à la compilation : une `NoSuchMethodError` ou une `NoClassDefFoundError`, parce qu'une bibliothèque appelle une méthode qui n'existe pas dans la version retenue.

Pour comprendre ce qui se passe, on affiche l'arbre des dépendances avec `mvn dependency:tree` ou `./gradlew dependencies`, l'équivalent de `npm ls`. On corrige en déclarant explicitement la bonne version, en excluant une dépendance transitive avec une balise `exclusion`, ou mieux, en s'appuyant sur une liste de versions cohérentes.

Autre différence : il n'existe pas de fichier de verrouillage par défaut comme `package-lock.json`. La reproductibilité vient du fait qu'on déclare des versions exactes, les intervalles de versions étant rares en Java, et que les versions publiées ne changent jamais. Gradle propose un verrouillage optionnel pour les projets qui en ont besoin.

## Les BOM

Assortir à la main les versions de dizaines de bibliothèques qui doivent fonctionner ensemble serait fastidieux. Un **BOM**, pour Bill of Materials, est un POM spécial qui ne contient qu'une liste de versions compatibles entre elles. On l'importe dans `dependencyManagement` avec la portée `import`, et on déclare ensuite les dépendances concernées sans version : celle du BOM s'applique. Dans l'exemple, le BOM de JUnit fixe d'un coup la version de tous ses modules.

Spring Boot pousse ce principe très loin : il fournit un BOM qui fixe les versions de plusieurs centaines de bibliothèques testées ensemble. Dans un projet Spring Boot, la plupart des dépendances sont donc déclarées sans version, et monter de version de Spring Boot met à jour tout l'ensemble de façon cohérente. Le livre consacré à Spring Boot y revient.

## Le cycle de vie de Maven

Maven n'a pas de scripts libres comme la section `scripts` d'un `package.json`. Il définit un **cycle de vie** fait de phases ordonnées : `validate`, `compile`, `test`, `package`, `verify`, `install` et `deploy`, pour ne citer que les principales. Demander une phase exécute toutes celles qui la précèdent : `mvn package` compile, lance les tests, puis produit le JAR.

Le travail concret est fait par des **plugins**, dont les tâches, appelées goals, sont rattachées aux phases. Le plugin de compilation est rattaché à `compile`, le plugin Surefire lance les tests unitaires pendant `test`, le plugin Failsafe lance les tests d'intégration pendant `verify`. On peut aussi appeler un goal directement, comme `mvn spring-boot:run` pour démarrer une application Spring Boot. Les commandes les plus courantes sont `mvn clean verify`, qui repart de zéro et exécute toute la chaîne de vérification, et `mvn install`, qui copie en plus l'archive produite dans le cache local, pour qu'un autre projet du poste puisse l'utiliser. Le dossier de sortie s'appelle `target`, l'équivalent du `dist` d'un projet front-end.

## Gradle

Gradle décrit le build avec du code, en Kotlin dans `build.gradle.kts` ou en Groovy dans `build.gradle`. Le même projet s'écrit ainsi :

```kotlin
plugins {
    java
}

java {
    toolchain {
        languageVersion = JavaLanguageVersion.of(21)
    }
}

repositories {
    mavenCentral()
}

dependencies {
    implementation("org.slf4j:slf4j-api:2.0.17")
    testImplementation(platform("org.junit:junit-bom:5.12.2"))
    testImplementation("org.junit.jupiter:junit-jupiter")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

tasks.test {
    useJUnitPlatform()
}
```

Les portées s'appellent ici des **configurations** : `implementation` pour une dépendance utilisée par le code principal, `testImplementation` pour les tests, `runtimeOnly` pour l'exécution seule, `compileOnly` pour la compilation seule. Pour une bibliothèque, la configuration `api` expose une dépendance à ceux qui utilisent la bibliothèque, alors que `implementation` la garde interne. Un BOM s'importe avec `platform(...)`. La **toolchain** indique la version de Java à utiliser, et Gradle peut même la télécharger si elle manque.

Gradle raisonne en **tâches** reliées par des dépendances plutôt qu'en phases : `./gradlew build` compile, teste et assemble, `./gradlew test` lance les tests. Il est incrémental, ne refait que ce qui a changé, garde un processus en mémoire entre deux commandes et peut partager un cache de build entre machines, ce qui le rend souvent plus rapide que Maven sur les gros projets. Son dossier de sortie s'appelle `build`.

## Le wrapper

Les deux outils proposent un **wrapper** : un petit script, `mvnw` ou `gradlew`, accompagné d'un fichier qui fixe la version exacte de l'outil. Le script télécharge cette version si besoin puis l'exécute. On le versionne avec le projet et on l'utilise toujours à la place d'une installation globale : tout le monde, y compris le serveur d'intégration continue, utilise ainsi la même version de l'outil. C'est l'équivalent du champ `packageManager` d'un `package.json` combiné à Corepack.

## Les projets multi-modules

Un projet peut regrouper plusieurs modules : une bibliothèque commune, une API, un traitement en arrière-plan. Avec Maven, un POM parent liste ses modules et partage avec eux sa configuration et ses versions ; avec Gradle, le fichier `settings.gradle.kts` déclare les sous-projets avec `include`. Un module peut dépendre d'un autre module du même projet. On retrouve exactement l'idée d'un monorepo avec des workspaces npm ou pnpm : plusieurs paquets dans un même dépôt, construits ensemble et liés entre eux.

## Maven ou Gradle ?

Maven est déclaratif, très prévisible et omniprésent en entreprise : tous les projets se ressemblent, ce qui facilite la lecture d'un projet inconnu. Gradle est plus flexible et plus rapide, mais un fichier de build peut devenir un véritable programme difficile à comprendre ; il est aussi l'outil standard du développement Android. Dans les faits, on n'a pas à choisir : on utilise celui de l'équipe. Les deux suivent la même structure de dossiers et publient dans les mêmes dépôts, et Spring Initializr, le générateur de projets Spring, propose les deux.

| npm | Maven | Gradle |
| --- | --- | --- |
| `package.json` | `pom.xml` | `build.gradle.kts` |
| `dependencies` | portée `compile` | `implementation` |
| `devDependencies` | portée `test` | `testImplementation` |
| `npm ls` | `mvn dependency:tree` | `./gradlew dependencies` |
| scripts `build` et `test` | `mvn package`, `mvn test` | `./gradlew build`, `./gradlew test` |
| `node_modules` | cache `~/.m2/repository` | cache `~/.gradle` |
| `dist` | `target` | `build` |
| workspaces | modules d'un POM parent | sous-projets dans `settings.gradle.kts` |

<aside class="key-takeaways">

Maven et Gradle jouent le rôle du `package.json` et du gestionnaire de paquets réunis. Une dépendance est identifiée par son `groupId`, son `artifactId` et sa version, publiée sur Maven Central et rangée dans un cache local partagé. Les portées, ou configurations, précisent où une dépendance est disponible. Il n'existe qu'une version de chaque bibliothèque pour tout le projet, choisie par l'outil, et les conflits se révèlent à l'exécution ; les BOM, dont celui de Spring Boot, fournissent des listes de versions compatibles. Maven enchaîne des phases exécutées par des plugins, Gradle des tâches incrémentales, et le wrapper fixe la version de l'outil pour toute l'équipe.

</aside>
