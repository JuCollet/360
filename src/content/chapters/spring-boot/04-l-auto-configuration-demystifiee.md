---
book: "spring-boot"
number: 4
title: "L'auto-configuration démystifiée"
goal: "Comprendre comment les starters et @Conditional décident de ce que Spring Boot configure tout seul."
part: "Les fondations"
---

Il suffit d'ajouter une dépendance au pilote PostgreSQL et trois lignes de configuration pour qu'une application Spring Boot dispose d'un pool de connexions opérationnel, d'un gestionnaire de transactions et, si Spring Data est présent, de dépôts prêts à l'emploi. Aucune classe de l'application ne déclare ces objets. Côté front-end, on connaît ce genre de comportement : Next.js transforme un fichier placé dans `app/` en route sans qu'on écrive de routeur, et un preset de Vite active la prise en charge de JSX ou de TypeScript sans configuration. Dans Spring Boot, ce mécanisme s'appelle l'**auto-configuration**. Il paraît magique tant qu'on ne l'a pas ouvert ; une fois compris, il devient un outil de diagnostic précieux. Ce chapitre explique le problème qu'il résout, son fonctionnement réel, la règle qui permet de le surcharger, les moyens de voir ce qu'il a fait, et la façon d'écrire sa propre auto-configuration.

## Avant Boot : tout configurer à la main

Dans une application Spring sans Boot, chaque brique technique devait être déclarée explicitement. Pour accéder à une base de données, il fallait écrire une classe de configuration comme celle-ci, et une autre pour le serveur, une pour Jackson, une pour les transactions, une pour Spring MVC.

```java
@Configuration
@EnableTransactionManagement
public class ConfigurationBaseDeDonnees {

    @Bean
    public DataSource dataSource() {
        var config = new HikariConfig();
        config.setJdbcUrl("jdbc:postgresql://localhost:5432/boutique");
        config.setUsername("boutique");
        config.setPassword("secret");
        config.setMaximumPoolSize(10);
        return new HikariDataSource(config);
    }

    @Bean
    public PlatformTransactionManager transactionManager(DataSource dataSource) {
        return new DataSourceTransactionManager(dataSource);
    }
}
```

Ce code était presque identique d'un projet à l'autre. Spring Boot l'a factorisé : il contient des centaines de classes de configuration de ce genre, prêtes à l'emploi, qui ne s'activent que lorsqu'elles ont un sens pour l'application.

## Les starters

Le premier étage du dispositif est le **starter**. Un starter est une dépendance qui ne contient presque pas de code : il en regroupe d'autres. Le starter JPA apporte Hibernate, Spring Data JPA, le pool HikariCP et le support des transactions ; le starter de test apporte JUnit, AssertJ, Mockito et les outils de test de Spring. Leurs versions viennent du BOM de Spring Boot présenté au chapitre 1. Un starter ajoute donc des classes dans le classpath, et c'est la présence de ces classes que l'auto-configuration détecte ensuite. Le starter est l'équivalent d'un `npm install` d'un ensemble de paquets cohérents ; l'auto-configuration, celui du plugin qui les branche.

## Le mécanisme : des configurations conditionnelles

Une auto-configuration est une classe de configuration ordinaire, avec des méthodes `@Bean`, annotée `@AutoConfiguration` et protégée par des **conditions**. Rien de plus. Ces classes ne sont pas trouvées par le scan des composants, puisqu'elles vivent dans les jars de Spring Boot et non dans le paquet de l'application. Elles sont **déclarées** dans un fichier texte que chaque jar d'auto-configuration contient :

```
# META-INF/spring/org.springframework.boot.autoconfigure.AutoConfiguration.imports
org.springframework.boot.autoconfigure.jdbc.DataSourceAutoConfiguration
org.springframework.boot.autoconfigure.jdbc.DataSourceTransactionManagerAutoConfiguration
```

Ce fichier liste simplement des noms de classes, une par ligne. Il existe depuis Spring Boot 2.7 ; auparavant, ces classes étaient déclarées dans un fichier `META-INF/spring.factories`, qu'on retrouve dans du code ancien et dans des bibliothèques non migrées. Les noms de paquets ci-dessus sont ceux de Boot 3 ; Boot 4 a déplacé de nombreuses classes d'auto-configuration dans des modules plus petits, avec des paquets différents, ce qui ne change rien au principe.

Au démarrage, `@EnableAutoConfiguration`, incluse dans `@SpringBootApplication`, lit tous ces fichiers présents dans le classpath, trie les classes selon leurs contraintes d'ordre (`@AutoConfiguration(after = ...)`) et évalue leurs conditions. Point essentiel : les auto-configurations sont traitées **après** les beans de l'application, trouvés par le scan ou déclarés dans ses classes `@Configuration`. C'est ce qui permet la règle de surcharge décrite plus loin.

## Les annotations conditionnelles

Les conditions sont des annotations qu'on pose sur une classe d'auto-configuration ou sur une méthode `@Bean`. Les plus fréquentes sont les suivantes.

| Annotation | La configuration s'applique si... |
| --- | --- |
| `@ConditionalOnClass` | une classe donnée est présente dans le classpath |
| `@ConditionalOnMissingClass` | une classe donnée est absente |
| `@ConditionalOnBean` | un bean d'un type donné existe déjà |
| `@ConditionalOnMissingBean` | aucun bean de ce type n'existe encore |
| `@ConditionalOnProperty` | une propriété a une valeur donnée |
| `@ConditionalOnWebApplication` | l'application est une application web |
| `@ConditionalOnResource` | un fichier donné existe |

Voici, sous une forme **simplifiée** pour la lecture, l'esprit de l'auto-configuration de la source de données.

```java
@AutoConfiguration
@ConditionalOnClass(DataSource.class)
@EnableConfigurationProperties(DataSourceProperties.class)
public class DataSourceAutoConfigurationSimplifiee {

    @Bean
    @ConditionalOnMissingBean(DataSource.class)
    @ConditionalOnClass(HikariDataSource.class)
    @ConditionalOnProperty(name = "spring.datasource.url")
    public HikariDataSource dataSource(DataSourceProperties proprietes) {
        return proprietes.initializeDataSourceBuilder().type(HikariDataSource.class).build();
    }
}
```

Chaque condition se lit comme une phrase : « si JDBC est disponible, si HikariCP est présent, si une URL est configurée, et si l'application n'a pas déjà déclaré sa propre source de données, alors créer un pool Hikari à partir des propriétés `spring.datasource.*` ». La vraie classe est plus riche, puisqu'elle gère aussi les bases embarquées et d'autres pools, mais sa logique est exactement celle-ci. Les conditions sur les classes sont vérifiées sans charger ces classes, en lisant les métadonnées du bytecode : une classe absente ne provoque donc aucune erreur.

## La configuration de l'application gagne

La conséquence de `@ConditionalOnMissingBean` et de l'ordre de traitement est la règle la plus utile de ce chapitre : **déclarer son propre bean remplace celui de Boot**. Si l'application déclare un bean `DataSource`, l'auto-configuration constate qu'il existe déjà et se retire.

```java
@Configuration
public class ConfigurationDonnees {

    @Bean
    public DataSource dataSource() {
        // pool spécifique, par exemple avec un routage lecture/écriture
        return new SourceDonneesRoutee(/* ... */);
    }
}
```

Avant d'en arriver là, on vérifie souvent s'il existe une propriété qui fait l'affaire : la plupart des réglages courants sont exposés sous forme de propriétés, comme le montrera le chapitre 5, et Boot propose de nombreuses interfaces de personnalisation, les **customizers**, qui ajustent le bean auto-configuré sans le remplacer. On dispose donc de trois niveaux d'intervention, du plus léger au plus radical : une propriété, un customizer, un bean de remplacement.

## Quelques exemples concrets

**La source de données.** Dès qu'un pilote JDBC, un pool et une URL sont présents, Boot crée la `DataSource`, puis, en cascade, le gestionnaire de transactions, et, si JPA est là, l'`EntityManagerFactory`. Avec une base embarquée comme H2 dans le classpath, il crée même une base en mémoire sans aucune URL.

**Le JSON.** Quand Jackson est présent, Boot crée le mappeur JSON utilisé par Spring MVC pour convertir les corps de requêtes et de réponses, et le configure à partir des propriétés `spring.jackson.*`. Spring Boot 4 utilise par défaut Jackson 3, dont les paquets et certaines classes diffèrent de Jackson 2 utilisé par Boot 3 ; les noms des customizers correspondants diffèrent donc aussi entre les deux générations. Le chapitre 9 entre dans le détail.

**Le serveur web.** Quand Spring MVC et Tomcat sont présents et que l'application est une application web, Boot crée une fabrique de serveur embarqué, configurée par les propriétés `server.*`, et la démarre à la fin de l'initialisation du contexte. Remplacer Tomcat par Jetty consiste à exclure l'un et ajouter l'autre dans le build : les conditions sur les classes font le reste.

## Voir ce qui a été configuré

Le grand reproche fait à l'auto-configuration est son opacité. Spring Boot fournit pourtant un outil pour la percer : le **rapport d'évaluation des conditions**. On l'obtient en lançant l'application avec l'option `--debug`, ou avec la propriété `debug=true`.

```shell
java -jar target/commandes.jar --debug
```

Le rapport, affiché dans la console, comporte plusieurs parties : les correspondances positives, c'est-à-dire les configurations appliquées avec la raison, les correspondances négatives avec la condition qui a échoué, les exclusions et les classes sans condition. Une ligne typique ressemble à ceci :

```shell
DataSourceAutoConfiguration matched:
   - @ConditionalOnClass found required classes 'javax.sql.DataSource', ... (OnClassCondition)
```

Face à un bean qui manque, le réflexe est de chercher son auto-configuration dans les correspondances négatives : la condition non satisfaite indique presque toujours la cause, une propriété absente ou une dépendance manquante. Le même rapport est disponible à chaud par l'endpoint `conditions` d'Actuator, présenté au chapitre 33, ce qui évite de redémarrer.

## Exclure une auto-configuration

On peut désactiver explicitement une auto-configuration, par exemple pour une application qui a JDBC dans son classpath pour une bibliothèque mais ne doit pas se connecter à une base.

```java
@SpringBootApplication(exclude = DataSourceAutoConfiguration.class)
public class CommandesApplication { /* ... */ }
```

La même exclusion peut se faire par configuration, avec la propriété `spring.autoconfigure.exclude`, pratique pour ne l'appliquer qu'à un profil ou dans les tests. Comme les paquets de ces classes ont changé avec la modularisation de Boot 4, il vaut mieux laisser l'IDE compléter l'import plutôt que le recopier d'un exemple écrit pour Boot 3.

## Écrire sa propre auto-configuration

Une organisation qui maintient plusieurs applications finit souvent par répéter les mêmes beans : client d'un service interne, format des journaux, en-têtes de sécurité. On peut les regrouper dans un **starter interne**, qui fonctionne exactement comme ceux de Spring Boot. Voici l'esprit d'une auto-configuration pour un client de notifications.

```java
@ConfigurationProperties(prefix = "boutique.notifications")
public record ProprietesNotifications(URI url, Duration delai) {}

@AutoConfiguration
@ConditionalOnClass(ClientNotifications.class)
@EnableConfigurationProperties(ProprietesNotifications.class)
public class NotificationsAutoConfiguration {

    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnProperty(prefix = "boutique.notifications", name = "enabled", havingValue = "true", matchIfMissing = true)
    public ClientNotifications clientNotifications(ProprietesNotifications proprietes) {
        return new ClientNotifications(proprietes.url(), proprietes.delai());
    }
}
```

Il reste à déclarer la classe dans le fichier `META-INF/spring/org.springframework.boot.autoconfigure.AutoConfiguration.imports` du module, à publier le jar dans le dépôt Maven de l'organisation, et chaque application l'obtient en ajoutant une dépendance et deux propriétés. Les bonnes pratiques sont celles de Spring Boot lui-même : toujours `@ConditionalOnMissingBean` pour laisser l'application reprendre la main, une propriété pour désactiver la fonctionnalité, des propriétés typées et documentées comme le montrera le chapitre 5. Les tests d'une auto-configuration se font avec `ApplicationContextRunner`, qui démarre un contexte minimal avec ou sans certaines classes et propriétés.

<aside class="key-takeaways">

L'auto-configuration remplace la configuration manuelle et répétitive des briques techniques. Les starters ajoutent des bibliothèques au classpath ; les classes d'auto-configuration, déclarées dans les fichiers `AutoConfiguration.imports` (anciennement `spring.factories`), sont des classes de configuration ordinaires protégées par des conditions comme `@ConditionalOnClass`, `@ConditionalOnMissingBean`, `@ConditionalOnProperty` ou `@ConditionalOnWebApplication`. Elles sont évaluées après les beans de l'application, si bien que déclarer son propre bean remplace celui de Boot ; avant cela, une propriété ou un customizer suffisent souvent. Le rapport des conditions, obtenu avec `--debug` ou l'endpoint Actuator `conditions`, explique ce qui a été configuré ou non et pourquoi. On peut exclure une auto-configuration et écrire la sienne dans un starter interne ; Boot 4 découpe davantage ces classes en modules sans changer le principe.

</aside>
