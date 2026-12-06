---
book: "java"
number: 1
title: "JDK, JVM et bytecode"
goal: "Comprendre le chemin du code Java, de javac au bytecode exécuté par la JVM, et ce que ça change par rapport à Node."
part: "L'écosystème"
---

Un développeur front-end a l'habitude d'un monde où le code source part presque tel quel vers son environnement d'exécution : TypeScript est transpilé en JavaScript, le bundler assemble les fichiers, et le moteur du navigateur ou de Node.js lit ce JavaScript et l'exécute. Java suit un autre chemin. Le code source est d'abord compilé dans un format intermédiaire, le bytecode, puis exécuté par une machine virtuelle, la JVM, qui le transforme à son tour en instructions pour le processeur. Ce double étage explique beaucoup de choses qu'on rencontre au quotidien en Java : pourquoi une application met quelques secondes à démarrer puis devient très rapide, pourquoi les bibliothèques se distribuent sous forme de fichiers compilés, pourquoi les types existent encore à l'exécution. Ce chapitre décrit ce chemin de bout en bout et les outils qui l'accompagnent.

## Du code source au bytecode

Un programme Java est un ensemble de fichiers `.java`. Le compilateur `javac` les lit, vérifie les types et produit pour chaque classe un fichier `.class` contenant du **bytecode** : une suite d'instructions destinées non pas à un processeur réel, mais à une machine abstraite définie par la spécification de la JVM.

```java
// Bonjour.java
public class Bonjour {
    public static void main(String[] args) {
        System.out.println("Bonjour, " + args.length + " argument(s)");
    }
}
```

```shell
javac Bonjour.java    # produit Bonjour.class
java Bonjour          # démarre une JVM et exécute la méthode main
javap -c Bonjour      # affiche le bytecode de la classe
```

La commande `javap -c` montre des instructions comme `getstatic`, `ldc` ou `invokevirtual`. La machine virtuelle de Java fonctionne avec une pile : les instructions empilent des valeurs, puis une opération les consomme. On n'a jamais besoin d'écrire ni de lire ce bytecode au quotidien, mais savoir qu'il existe aide à comprendre la suite.

La comparaison avec TypeScript est instructive. `tsc` vérifie aussi les types, mais produit du JavaScript, c'est-à-dire du texte source, et efface toutes les informations de type. Le moteur JavaScript reçoit un code sans types et doit tout découvrir à l'exécution. `javac`, lui, produit un format binaire qui conserve les noms des classes, les signatures des méthodes et les types des champs. La JVM s'en sert pour vérifier le code avant de l'exécuter, et le programme peut les interroger à l'exécution, par le mécanisme de réflexion décrit au chapitre 14. Une exception notable : les paramètres des types génériques, comme le `String` de `List<String>`, sont effacés à la compilation, ce que le chapitre 9 détaille.

## La JVM

La **JVM**, pour Java Virtual Machine, est le programme qui exécute le bytecode. Son implémentation de référence s'appelle **HotSpot**. Elle accomplit plusieurs tâches.

- **Charger les classes.** Les classes ne sont pas toutes chargées au démarrage. Un **chargeur de classes** va chercher le fichier `.class` d'une classe la première fois qu'elle est utilisée, dans les répertoires et les archives listés par le classpath, présenté au chapitre 4.
- **Vérifier le bytecode.** Avant d'exécuter une classe, la JVM contrôle que son bytecode est bien formé et respecte les règles de typage : pas de saut au milieu d'une instruction, pas d'entier utilisé comme référence d'objet. Un fichier `.class` corrompu ou malveillant est rejeté.
- **Exécuter.** Le bytecode est d'abord interprété, instruction par instruction. Pendant ce temps, la JVM compte combien de fois chaque méthode est appelée. Les méthodes les plus utilisées sont compilées en code machine natif par un compilateur **JIT**, pour Just-In-Time. HotSpot en possède deux : un compilateur rapide, qui produit vite un code correct, et un compilateur optimisant, qui prend plus de temps mais produit un code très efficace en s'appuyant sur ce qu'il a observé, par exemple le type réel des objets passés à une méthode. Si une hypothèse se révèle fausse plus tard, la JVM peut revenir au bytecode interprété et recompiler.
- **Gérer la mémoire.** Les objets sont alloués dans un tas, le heap, et un ramasse-miettes libère ceux qui ne sont plus référencés. Le chapitre 28 montre comment cette mémoire se dimensionne en pratique, notamment dans un conteneur.
- **Gérer les fils d'exécution.** Contrairement à Node.js et à sa boucle d'événements, une JVM exécute réellement du code en parallèle sur plusieurs fils, ce qui fait l'objet de la partie IV.

Le moteur V8 de Chrome et de Node.js utilise lui aussi un interpréteur et des compilateurs JIT : l'idée n'est pas propre à Java. La différence tient au point de départ. V8 part d'un texte source sans types, la JVM d'un bytecode déjà vérifié et typé, ce qui facilite certaines optimisations.

## La montée en température

Ce fonctionnement a une conséquence pratique : une application Java démarre relativement lentement et n'atteint sa pleine vitesse qu'après un certain temps d'exécution, quand les méthodes importantes ont été compilées et optimisées. On parle de **montée en température**, ou warm-up. Pour un serveur qui tourne pendant des semaines, ce coût initial est négligeable et la performance en régime établi est excellente. Pour un outil en ligne de commande lancé mille fois par jour, ou pour une fonction serverless qui démarre à chaque appel, il devient pénalisant.

Plusieurs réponses existent. La JVM peut sauvegarder une partie du travail de démarrage, comme le chargement et la liaison des classes, dans un cache réutilisé au lancement suivant ; Java 24 et 25 ont nettement étendu ce mécanisme de cache anticipé. **GraalVM Native Image** va plus loin en compilant toute l'application en un exécutable natif avant son exécution : le démarrage devient quasi instantané et la mémoire consommée diminue, au prix d'un temps de build important et de restrictions sur la réflexion. Le chapitre 34 du livre consacré à Spring Boot y revient. Pour mesurer la performance d'un code Java, il faut aussi tenir compte de ce phénomène : un chronométrage fait sur les premières exécutions mesure surtout l'interpréteur.

## JDK, JRE et distributions

Le **JDK**, pour Java Development Kit, rassemble tout ce qu'il faut pour développer : le compilateur `javac`, le lanceur `java`, l'outil d'archivage `jar`, le générateur de documentation `javadoc`, l'interpréteur interactif `jshell`, et des outils de diagnostic comme `jcmd`. Historiquement, on distinguait le **JRE**, pour Java Runtime Environment, qui ne contenait que de quoi exécuter un programme. Depuis Java 11, le JRE n'est plus distribué séparément : on installe un JDK, et pour produire une image de déploiement légère, l'outil `jlink` construit un environnement d'exécution réduit aux seuls modules dont l'application a besoin.

Java est développé en open source dans le projet **OpenJDK**. Plusieurs organisations en publient des versions compilées et maintenues, construites à partir du même code : Eclipse Temurin, Amazon Corretto, Microsoft Build of OpenJDK, Azul Zulu, ainsi que l'Oracle JDK, dont les conditions de licence ont varié au fil des versions et qu'il faut vérifier avant un usage en entreprise. Ces distributions sont pratiquement interchangeables ; ce qui compte surtout, c'est la version de Java, sujet du chapitre 2. Pour jongler entre plusieurs versions sur un même poste, un outil comme SDKMAN! joue le rôle que nvm joue pour Node.js. La variable d'environnement `JAVA_HOME` indique aux outils quel JDK utiliser, et `java -version` affiche celui qui est actif.

## Les archives JAR

Une application ou une bibliothèque Java se distribue sous forme de **JAR**, pour Java ARchive : un fichier ZIP contenant les fichiers `.class`, des ressources comme des fichiers de configuration ou de traduction, et un répertoire `META-INF` avec un fichier manifeste. Si ce manifeste indique une classe principale, l'archive se lance directement avec `java -jar application.jar`.

La différence avec un paquet npm est importante. Un paquet npm contient du JavaScript, donc du code source lisible, éventuellement minifié. Un JAR contient du bytecode compilé. Les bibliothèques publient souvent, à côté, une archive `-sources.jar` que l'IDE télécharge pour afficher le code d'origine ; à défaut, l'IDE décompile le bytecode, avec un résultat généralement très lisible. Les applications Spring Boot sont empaquetées dans un **fat JAR**, une archive unique qui embarque aussi toutes les bibliothèques dont elles dépendent, ce qui simplifie le déploiement.

## Lancer du Java sans cérémonie

Pour expérimenter, il n'est pas nécessaire de créer un projet complet. `jshell`, disponible depuis Java 9, est une console interactive comparable au REPL de Node.js : on y tape des expressions et on voit immédiatement leur résultat. Depuis Java 11, la commande `java Bonjour.java` compile le fichier en mémoire et l'exécute en une seule étape, et depuis Java 22 ce mode accepte un programme réparti sur plusieurs fichiers. Java 25 a enfin finalisé les fichiers source compacts, qui suppriment la cérémonie de la classe et de la méthode statique pour les petits programmes :

```java
void main() {
    IO.println("Bonjour depuis Java 25");
}
```

Ces facilités servent pour des scripts, des essais ou l'apprentissage. Un vrai projet passe par un outil de build, Maven ou Gradle, présenté au chapitre 3.

## Ce que ça change pour un développeur front-end

Plusieurs réflexes acquis avec TypeScript sont à ajuster.

- **La compilation est obligatoire et stricte.** Un code qui ne compile pas ne s'exécute pas du tout, il n'existe pas d'équivalent à un `// @ts-ignore` qui laisse passer une erreur de type. En contrepartie, des familles entières d'erreurs sont détectées avant l'exécution, et les outils de refactorisation de l'IDE sont d'une fiabilité remarquable.
- **Les types existent à l'exécution.** Un objet sait de quelle classe il est. Une conversion de type incorrecte ne passe pas silencieusement comme un `as` TypeScript mal placé : elle lève une `ClassCastException` au moment où elle se produit.
- **Le processus est long et partagé.** Un serveur Java est un seul processus qui vit longtemps, traite de nombreuses requêtes en parallèle et garde son état en mémoire. Ses réglages de mémoire et de fils d'exécution comptent davantage que ceux d'un serveur Node.js.
- **La JVM accueille d'autres langages.** Kotlin, Scala ou Groovy produisent aussi du bytecode et peuvent utiliser directement toutes les bibliothèques Java. On croise souvent du Kotlin, ne serait-ce que dans les fichiers de build Gradle.

<aside class="key-takeaways">

`javac` compile le code source en bytecode, rangé dans des fichiers `.class` et distribué dans des archives JAR. La JVM charge les classes à la demande, vérifie leur bytecode, l'interprète puis compile en code natif les méthodes les plus utilisées grâce au JIT, ce qui explique un démarrage plus lent suivi d'une excellente performance en régime établi. Le JDK contient tous les outils, le JRE séparé a disparu depuis Java 11, et les distributions issues d'OpenJDK sont interchangeables. Contrairement à TypeScript, les types Java existent à l'exécution, à l'exception des paramètres des génériques.

</aside>
