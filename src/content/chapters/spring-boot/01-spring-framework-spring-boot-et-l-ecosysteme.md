---
book: "spring-boot"
number: 1
title: "Spring Framework, Spring Boot et l'écosystème"
goal: "Situer Spring Framework, Spring Boot et les projets Spring, leurs versions et le passage à Jakarta."
part: "Les fondations"
---

Un développeur front-end qui ouvre pour la première fois un projet Spring Boot trouve un fichier `pom.xml` de quelques dizaines de lignes, une classe annotée `@SpringBootApplication` qui ne contient qu'une méthode `main`, et quelques classes annotées `@RestController` ou `@Service`. Aucune configuration de serveur, aucun routeur déclaré, aucun `new` pour relier les objets entre eux. Pourtant, une commande suffit pour démarrer un serveur HTTP qui répond en JSON. L'impression rappelle celle d'un premier projet Next.js : on pose des fichiers aux bons endroits, en respectant des conventions, et le framework fait le reste. Ce chapitre situe les pièces du puzzle : Spring Framework, Spring Boot et les nombreux projets de l'écosystème, leur histoire, leurs versions, puis la création et le lancement d'un premier projet. Les chapitres suivants ouvriront chaque boîte noire une par une.

## Spring Framework : un conteneur et des modules

Au cœur de Spring se trouve un **conteneur d'inversion de contrôle**. Au démarrage, il découvre les classes de l'application, les instancie, leur fournit les objets dont elles dépendent et gère leur durée de vie. Ces objets gérés s'appellent des **beans**. Le chapitre 2 détaille ce mécanisme, qui rappelle la façon dont un composant React reçoit ses dépendances par un contexte au lieu de les créer lui-même.

Autour de ce conteneur, Spring Framework fournit une série de modules :

- **spring-core** et **spring-beans** pour le conteneur lui-même ;
- **spring-context** pour le contexte d'application, les événements, la planification et le cache ;
- **spring-aop** pour les proxies et la programmation orientée aspect, présentés au chapitre 6 ;
- **spring-webmvc** pour les applications web classiques fondées sur l'API Servlet, et **spring-webflux** pour le modèle réactif ;
- **spring-jdbc**, **spring-tx** et **spring-orm** pour l'accès aux données et les transactions ;
- **spring-test** pour les tests d'intégration.

Spring Framework seul est une boîte à outils puissante mais exigeante : il faut choisir les modules, les versions compatibles, configurer le serveur, la source de données, la conversion JSON. C'est exactement ce que Spring Boot automatise.

## Spring Boot : des opinions par défaut

Spring Boot n'est pas un autre framework posé à côté de Spring : c'est une couche au-dessus de Spring Framework, qui l'utilise et le configure. Il apporte quatre idées principales.

- Les **starters** : des dépendances qui en regroupent d'autres. Ajouter le starter web apporte Spring MVC, un serveur Tomcat embarqué et Jackson pour le JSON, dans des versions qui fonctionnent ensemble.
- L'**auto-configuration** : au démarrage, Boot examine ce qui est présent dans le classpath et dans la configuration, et crée les beans correspondants. Un pilote PostgreSQL et une URL de base de données suffisent pour obtenir un pool de connexions prêt à l'emploi. Le chapitre 4 démonte ce mécanisme.
- Le **serveur embarqué** : l'application contient son propre serveur HTTP au lieu d'être déployée dans un serveur d'applications externe.
- Le **fat jar** : le build produit un unique fichier `.jar` exécutable qui contient le code, toutes les dépendances et le serveur. On le lance avec `java -jar`, sur un poste comme dans un conteneur Docker.

Toutes ces décisions sont des **opinions** : des choix par défaut raisonnables, qu'on peut remplacer. Boot choisit Tomcat, mais on peut prendre Jetty ; il choisit HikariCP comme pool de connexions, mais on peut en déclarer un autre. L'analogie avec Next.js tient bien : un framework à conventions, qui fonctionne immédiatement et qu'on ajuste là où ses choix ne conviennent pas.

## Du XML aux annotations, puis à Boot

Spring est né au début des années 2000, en réaction à la lourdeur de J2EE et de ses EJB. Sa première version stable date de 2004. À l'époque, toute la configuration s'écrivait en XML : chaque bean était déclaré dans un fichier, avec ses dépendances.

```xml
<bean id="serviceCommandes" class="com.boutique.ServiceCommandes">
    <constructor-arg ref="commandeRepository"/>
</bean>
```

À partir de Spring 2.5, les annotations comme `@Component` et `@Autowired` ont permis de déclarer les beans directement dans le code. Spring 3 a ajouté la configuration en Java, avec `@Configuration` et `@Bean`, qui remplace le XML par des méthodes ordinaires, vérifiées par le compilateur. Restait un problème : même sans XML, une application web demandait beaucoup de configuration répétitive. Spring Boot, sorti en 2014, a répondu à ce problème par l'auto-configuration. Le XML n'a pas disparu du framework, mais on ne le rencontre plus que dans des applications anciennes.

## Les versions : Boot 2, 3 et 4

Trois générations de Spring Boot cohabitent dans le code existant.

| Génération | Spring Framework | Java minimum | Espace de noms Jakarta |
| --- | --- | --- | --- |
| Boot 2.x | 5.x | 8 | `javax.*` |
| Boot 3.x | 6.x | 17 | `jakarta.*` |
| Boot 4.x | 7.x | 17 | `jakarta.*`, Jakarta EE 11 |

Le passage de Boot 2 à Boot 3 a été la migration la plus douloureuse. Java EE a été transféré à la fondation Eclipse sous le nom Jakarta EE, et ses paquets ont été renommés de `javax.persistence`, `javax.servlet` ou `javax.validation` en `jakarta.persistence`, `jakarta.servlet` et `jakarta.validation`. Toute application devait modifier ses imports, et toute bibliothèque publier une nouvelle version. Dans un projet, un import `javax.persistence.Entity` signale donc immédiatement du code écrit pour Boot 2.

Spring Boot 4, sorti fin 2025, repose sur Spring Framework 7 et Jakarta EE 11. Le minimum reste Java 17, mais Java 21 ou plus récent est recommandé, notamment pour les threads virtuels ; les exemples de ce livre supposent Java 21. Parmi les changements notables, Boot 4 découpe davantage ses starters et son auto-configuration en modules plus petits, adopte Jackson 3 comme bibliothèque JSON par défaut, annote toute son API avec les annotations de nullabilité JSpecify, intègre le versionnement d'API, que présente le chapitre 13, et facilite les clients HTTP déclaratifs, décrits au chapitre 14. La migration de 3.x vers 4.x est bien moins brutale que celle de 2.x vers 3.x, mais beaucoup de projets en production restent en 3.x : ce livre signale les différences là où elles comptent.

Spring Boot publie une version mineure tous les six mois, au printemps et à l'automne. Chaque version mineure reçoit des correctifs gratuits pendant une durée limitée, de l'ordre d'un an, puis seul un support commercial payant la maintient. En pratique, une équipe doit monter de version régulièrement, comme on le fait avec React ou Next.js, sous peine de se retrouver sans correctifs de sécurité.

## L'écosystème Spring

Autour du framework et de Boot gravitent de nombreux projets, chacun avec son starter.

- **Spring Data** simplifie l'accès aux données : on déclare une interface de dépôt, Spring génère l'implémentation. Il existe des variantes pour JPA, JDBC, MongoDB, Redis et d'autres. Le chapitre 18 présente Spring Data JPA.
- **Spring Security** gère l'authentification et l'autorisation, de la connexion par formulaire aux jetons OAuth2 et JWT, comme le montrent les chapitres 24 à 26.
- **Spring Cloud** outille les architectures distribuées : configuration centralisée, découverte de services, passerelle d'API, résilience.
- **Spring Batch** traite de gros volumes de données par lots, avec reprise sur erreur.
- **Spring Modulith** aide à structurer une application unique en modules bien séparés et vérifie leurs dépendances.
- **Spring AI** fournit une abstraction commune pour appeler des modèles de langage et des bases vectorielles.

Tous partagent les mêmes principes : beans, injection, auto-configuration. Une fois les fondations de cette partie maîtrisées, chacun de ces projets se lit avec la même grille.

## Créer un projet avec Spring Initializr

Le point d'entrée habituel est Spring Initializr, à l'adresse `start.spring.io`, l'équivalent de `npm create vite@latest`. On y choisit l'outil de build (Maven ou Gradle), le langage, la version de Boot, les coordonnées du projet et les dépendances, puis on télécharge une archive prête à l'emploi. IntelliJ IDEA et VS Code intègrent le même assistant. On peut aussi l'appeler en ligne de commande :

```shell
curl https://start.spring.io/starter.zip \
  -d type=maven-project \
  -d javaVersion=21 \
  -d groupId=com.boutique \
  -d artifactId=commandes \
  -d dependencies=web,validation,actuator \
  -o commandes.zip
```

L'archive contient un script `mvnw` (ou `gradlew`), le wrapper qui télécharge la bonne version de l'outil de build, un fichier de build, une classe principale, un fichier `application.properties` vide et une classe de test.

## Lire le fichier de build

Voici l'essentiel d'un `pom.xml` généré.

```xml
<parent>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-parent</artifactId>
    <version>4.2.0</version>
</parent>

<properties>
    <java.version>21</java.version>
</properties>

<dependencies>
    <dependency>
        <groupId>org.springframework.boot</groupId>
        <artifactId>spring-boot-starter-webmvc</artifactId>
    </dependency>
    <dependency>
        <groupId>org.springframework.boot</groupId>
        <artifactId>spring-boot-starter-validation</artifactId>
    </dependency>
    <dependency>
        <groupId>org.springframework.boot</groupId>
        <artifactId>spring-boot-starter-test</artifactId>
        <scope>test</scope>
    </dependency>
</dependencies>

<build>
    <plugins>
        <plugin>
            <groupId>org.springframework.boot</groupId>
            <artifactId>spring-boot-maven-plugin</artifactId>
        </plugin>
    </plugins>
</build>
```

Trois éléments méritent l'attention. Le **parent** `spring-boot-starter-parent` hérite du **BOM** de Spring Boot, la nomenclature qui fixe les versions de plusieurs centaines de bibliothèques testées ensemble, comme l'a présenté le livre consacré à Java dans son chapitre 3. C'est pourquoi les dépendances n'ont pas de numéro de version : il vient du BOM, et monter la version de Boot fait monter toutes les autres de façon cohérente. Les **starters** déclarent les fonctionnalités voulues. Avec Boot 4, certains ont reçu des noms plus précis, comme le starter web MVC ci-dessus, qu'on trouvait sous le nom `spring-boot-starter-web` en 3.x ; le plus sûr est de reprendre ce que génère Initializr pour la version choisie. Enfin, le **plugin** Spring Boot sait lancer l'application et produire le fat jar. Avec Gradle, le plugin `org.springframework.boot` et le plugin de gestion des dépendances jouent le même rôle.

## La classe principale et le démarrage

```java
package com.boutique.commandes;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication
public class CommandesApplication {

    public static void main(String[] args) {
        SpringApplication.run(CommandesApplication.class, args);
    }
}
```

`@SpringBootApplication` est une méta-annotation qui en combine trois :

- `@SpringBootConfiguration`, une variante de `@Configuration`, qui fait de cette classe une source de déclarations de beans ;
- `@EnableAutoConfiguration`, qui active l'auto-configuration du chapitre 4 ;
- `@ComponentScan`, qui demande de parcourir le paquet de cette classe et ses sous-paquets à la recherche de composants.

La position de cette classe compte donc : elle doit se trouver dans le paquet racine, au-dessus de tout le reste du code. `SpringApplication.run` crée le contexte d'application, déclenche le scan, l'auto-configuration, la création des beans, puis démarre le serveur embarqué.

On lance l'application de deux façons :

```shell
./mvnw spring-boot:run

./mvnw package
java -jar target/commandes-0.0.1-SNAPSHOT.jar
```

La première est pratique en développement ; la seconde correspond à ce qui tourne en production. Le fat jar a une structure propre à Boot : le code de l'application dans `BOOT-INF/classes`, les dépendances sous forme de jars imbriqués dans `BOOT-INF/lib`, et un petit lanceur qui sait charger ces jars imbriqués. Le chapitre 34 revient sur le packaging et les images de conteneur.

## DevTools et ce que Spring n'est pas

Le module `spring-boot-devtools`, ajouté comme dépendance de développement, redémarre automatiquement l'application quand des classes compilées changent. Il utilise deux chargeurs de classes : l'un pour les dépendances, qui ne bougent pas, l'autre pour le code de l'application, jeté et recréé à chaque redémarrage. Le redémarrage prend une ou deux secondes au lieu d'un démarrage complet. Ce n'est pas le HMR de Vite : l'état en mémoire est perdu et tout le contexte est reconstruit, mais le confort est comparable. DevTools désactive aussi certains caches utiles en production et n'est jamais inclus dans le fat jar.

Pour finir, quelques idées reçues à écarter. Spring n'est pas un serveur d'applications : il en embarque un. Ce n'est pas une bibliothèque de rendu côté serveur, même s'il sait en intégrer ; dans la plupart des architectures modernes, il expose une API consommée par une application React. Ce n'est pas non plus un ORM : la persistance passe par JPA et Hibernate, que Spring intègre. Et ce n'est pas de la magie : derrière chaque comportement automatique se trouvent de la réflexion, des proxies et des conditions qu'on peut lire, comme le montrent les chapitres de cette première partie.

<aside class="key-takeaways">

Spring Framework est un conteneur d'inversion de contrôle entouré de modules (web, données, transactions, AOP, tests). Spring Boot s'ajoute par-dessus avec des starters, une auto-configuration, un serveur embarqué et un fat jar exécutable, autant d'opinions par défaut qu'on peut remplacer. Boot 3 a imposé Java 17 et le passage de `javax` à `jakarta` ; Boot 4 repose sur Spring Framework 7 et Jakarta EE 11, avec une modularisation plus fine, Jackson 3 et des annotations de nullabilité. Une version mineure sort tous les six mois et le support gratuit est limité, d'où la nécessité de monter de version régulièrement. Spring Initializr génère un projet dont les versions viennent du BOM de Boot, et `@SpringBootApplication` combine configuration, auto-configuration et scan des composants à partir du paquet de la classe principale.

</aside>
