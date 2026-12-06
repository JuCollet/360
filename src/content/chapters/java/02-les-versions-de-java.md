---
book: "java"
number: 2
title: "Les versions de Java"
goal: "Situer Java 8, 17, 21 et 25, le rythme des LTS, et reconnaître du code legacy au premier coup d'œil."
part: "L'écosystème"
---

En arrivant sur un projet Java, on découvre vite que deux codes Java peuvent sembler écrits dans deux langages différents. L'un regorge de classes anonymes, de boucles avec index, de getters et de setters, de `Date` et de `Calendar`. L'autre enchaîne des lambdas, des `record`, des `switch` avec des flèches et du pattern matching. Les deux sont du Java ; ils n'ont simplement pas le même âge. C'est un peu la distance qui sépare un JavaScript écrit en 2012 avec jQuery et des `var` d'un TypeScript moderne. Ce chapitre retrace les grandes étapes du langage, explique le rythme actuel des versions et donne des repères pour dater un code au premier coup d'œil et choisir la version d'un nouveau projet.

## Le rythme des versions

Pendant longtemps, Java a évolué par grandes versions espacées de plusieurs années : Java 6 en 2006, Java 7 en 2011, Java 8 en 2014, Java 9 en 2017. Chaque version embarquait beaucoup de nouveautés, et chacune se faisait attendre. Depuis Java 10, en mars 2018, le rythme est fixe : **une nouvelle version tous les six mois**, en mars et en septembre. Chaque version apporte moins de changements, mais ils arrivent plus vite.

Toutes ces versions ne se valent pas. Certaines sont désignées **LTS**, pour Long-Term Support : les distributeurs les maintiennent et publient des correctifs de sécurité pendant plusieurs années. Les autres ne sont maintenues que jusqu'à la version suivante, six mois plus tard. Depuis Java 17, une LTS sort tous les deux ans, en septembre : Java 17 en 2021, Java 21 en 2023, Java 25 en 2025, et la suivante est prévue avec Java 29 en septembre 2027. En entreprise, on utilise presque toujours une LTS. Le parallèle avec Node.js est direct : les versions paires de Node.js deviennent LTS et servent en production, les versions impaires servent surtout à essayer les nouveautés.

## Java 8, la grande rupture

Java 8, sorti en 2014, est la version qui a le plus changé la manière d'écrire du Java. Elle a introduit les **lambdas** et les références de méthodes, qui permettent de passer une fonction en paramètre aussi naturellement qu'en JavaScript, l'**API Stream** pour transformer des collections avec `map`, `filter` et `reduce`, la classe `Optional` pour représenter une valeur éventuellement absente, la nouvelle API de dates **java.time** et les méthodes par défaut dans les interfaces. Ces sujets occupent la partie III de ce livre.

Java 8 est resté extrêmement répandu pendant des années, parce que le passage à Java 9 a cassé certaines bibliothèques. On croise donc encore beaucoup de code de style Java 8, et parfois du code plus ancien encore.

## De Java 9 à Java 17

Les versions suivantes ont modernisé le langage par petites touches.

- **Java 9 (2017)** introduit le système de modules, présenté au chapitre 4, la console `jshell`, et des méthodes de fabrique pour créer des collections immuables, comme `List.of(1, 2, 3)`.
- **Java 10 (2018)** ajoute `var`, l'inférence de type pour les variables locales : `var commandes = new ArrayList<Commande>();`. Le type reste statique, il est simplement déduit, comme avec `const` en TypeScript.
- **Java 11 (2018, LTS)** apporte un client HTTP moderne dans la bibliothèque standard et le lancement direct d'un fichier source.
- **Java 14 à 16** finalisent les expressions `switch` avec des flèches, les blocs de texte sur plusieurs lignes délimités par trois guillemets, les **records**, des classes de données immuables en une ligne, et le pattern matching avec `instanceof`, qui évite un transtypage après un test de type.
- **Java 17 (2021, LTS)** finalise les **classes scellées**, qui limitent les sous-classes autorisées et rapprochent Java des unions de types de TypeScript.

## Java 21

Java 21, LTS de 2023, est la version de référence actuelle de beaucoup de projets. Elle apporte deux évolutions majeures. La première est le **pattern matching complet** : un `switch` peut tester le type d'une valeur, déstructurer un record et ajouter des conditions, et le compilateur vérifie que tous les cas d'une hiérarchie scellée sont couverts, à la manière d'un `switch` exhaustif sur une union discriminée en TypeScript. Le chapitre 13 y est consacré. La seconde est l'arrivée des **fils virtuels**, des fils d'exécution très légers qui permettent de traiter des centaines de milliers de tâches concurrentes avec un code bloquant classique, sujet du chapitre 22. Java 21 a aussi ajouté les collections séquencées, qui donnent enfin des méthodes comme `getFirst()` et `getLast()` aux listes.

## Java 25

Java 25, LTS de septembre 2025, poursuit dans la même direction. Les **fichiers source compacts** et les méthodes `main` d'instance permettent d'écrire un petit programme sans déclarer de classe, ce qui allège les scripts et l'apprentissage. Les **corps de constructeur flexibles** autorisent du code, par exemple une validation des paramètres, avant l'appel au constructeur parent. Les **déclarations d'import de module** importent d'un coup tous les paquets publics d'un module. Les **scoped values** offrent une alternative plus sûre aux variables locales à un fil d'exécution pour transmettre un contexte, comme l'utilisateur courant, à travers une chaîne d'appels. Enfin, plusieurs améliorations internes réduisent l'empreinte mémoire des objets et accélèrent le démarrage, sans changement dans le code.

## Préversions et modules en incubation

Une nouveauté de Java arrive rarement finalisée du premier coup. Elle apparaît d'abord comme **fonctionnalité en préversion** : elle est complète, mais son API peut encore changer, et il faut l'activer explicitement avec l'option `--enable-preview` à la compilation et à l'exécution. Après une ou plusieurs préversions, elle est finalisée ou abandonnée. Certaines API passent aussi par des modules en incubation. La concurrence structurée, présentée au chapitre 22, est par exemple encore en préversion dans Java 25. On évite les préversions dans un code de production, mais elles montrent ce que les prochaines LTS apporteront.

## javax et jakarta

Un changement de nom déroute souvent quand on lit du code d'âges différents. Les spécifications de Java côté serveur, regroupées sous le nom **Java EE**, ont été confiées par Oracle à la fondation Eclipse en 2017 et renommées **Jakarta EE**. À partir de Jakarta EE 9, en 2020, leurs paquets sont passés de `javax.*` à `jakarta.*`. Un import `javax.persistence.Entity` signale donc un code antérieur à ce changement, `jakarta.persistence.Entity` un code récent. Spring Boot a basculé avec sa version 3, ce qui a imposé une migration à toutes les applications.

Attention à ne pas généraliser : seuls les paquets issus de Java EE ont changé de nom. Des paquets du JDK lui-même, comme `javax.crypto` ou `javax.sql`, gardent leur nom et sont parfaitement actuels.

## Reconnaître l'âge d'un code

Quelques indices permettent de dater un code Java en quelques secondes.

| Style ancien | Style moderne | Depuis |
| --- | --- | --- |
| Classe anonyme `new Comparator<>() { ... }` | Lambda `(a, b) -> ...` | Java 8 |
| Boucle `for` avec index et liste résultat | Stream avec `map`, `filter`, `toList()` | Java 8 et 16 |
| `Date`, `Calendar`, `SimpleDateFormat` | `LocalDate`, `Instant`, `DateTimeFormatter` | Java 8 |
| `Collections.unmodifiableList(...)` | `List.of(...)` | Java 9 |
| Type explicite répété à gauche | `var` pour les variables locales | Java 10 |
| Classe avec champs, constructeur, getters, `equals` et `hashCode` | `record` | Java 16 |
| `instanceof` suivi d'un transtypage | `if (x instanceof Commande c)` | Java 16 |
| `switch` avec `case` et `break` | `switch` avec flèches et pattern matching | Java 14 et 21 |
| Imports `javax.persistence`, `javax.servlet` | Imports `jakarta.persistence`, `jakarta.servlet` | Jakarta EE 9 |

Voici la même opération écrite dans les deux styles : retrouver les noms des clients dont la commande dépasse cent euros.

```java
// Style Java 7
List<String> noms = new ArrayList<String>();
for (int i = 0; i < commandes.size(); i++) {
    Commande commande = commandes.get(i);
    if (commande.getMontant().compareTo(new BigDecimal("100")) > 0) {
        noms.add(commande.getClient().getNom());
    }
}

// Style Java 21
var seuil = new BigDecimal("100");
List<String> noms = commandes.stream()
        .filter(commande -> commande.montant().compareTo(seuil) > 0)
        .map(commande -> commande.client().nom())
        .toList();
```

Dans la seconde version, `montant()` et `client()` sans préfixe `get` trahissent des records, et `toList()` directement sur le stream date d'au moins Java 16.

## Choisir sa version

Pour un nouveau projet, la règle est simple : prendre la **LTS la plus récente** que supportent les bibliothèques et l'infrastructure utilisées. Spring Boot 4 exige au minimum Java 17 et recommande Java 21 ou plus ; certaines fonctionnalités, comme les fils virtuels, n'ont de sens qu'à partir de Java 21. Pour un projet existant, monter de LTS en LTS est en général peu risqué depuis Java 11, et le gain en performance et en confort est réel.

La version visée se déclare dans le fichier de build, par exemple avec la propriété `maven.compiler.release` dans Maven ou une toolchain dans Gradle, comme le montre le chapitre 3. Le compilateur refuse alors toute API plus récente que cette version, même si le JDK installé est plus récent. Il faut distinguer ces deux notions : on peut compiler avec un JDK 25 un code destiné à tourner sur Java 21.

<aside class="key-takeaways">

Java publie une version tous les six mois et une LTS tous les deux ans : 17, 21, 25, puis 29 en 2027. Java 8 a introduit lambdas, streams, `Optional` et `java.time` ; les versions suivantes ont ajouté `var`, les records, les classes scellées, le pattern matching et les fils virtuels, puis Java 25 a allégé la syntaxe des petits programmes et des constructeurs. Les nouveautés passent souvent par une préversion à activer explicitement. Le passage de `javax` à `jakarta` date le code serveur, et les records, le `switch` à flèches ou `toList()` signalent un code moderne. Un nouveau projet vise la LTS la plus récente compatible avec son écosystème.

</aside>
