---
book: "java"
number: 25
title: "Logging avec SLF4J et Logback"
goal: "Logger correctement en Java : niveaux, paramètres, configuration et bonnes pratiques."
part: "Outillage et qualité"
---

Côté front-end, la journalisation se résume souvent à `console.log`, `console.warn` et `console.error`, que l'on retire avant de livrer, et à un service de suivi d'erreurs qui capte les exceptions dans le navigateur. Côté Node, on adopte assez vite une bibliothèque comme Pino ou Winston pour obtenir des niveaux, un horodatage et une sortie JSON. Dans une application Java côté serveur, les journaux sont la principale source d'information en production : ils sont collectés, indexés, filtrés et corrélés entre services. Java a construit pour cela une organisation en deux étages, une **façade** qu'on appelle dans le code et une **implémentation** qui décide où et comment écrire. Ce chapitre présente cette séparation entre SLF4J et Logback, la façon d'obtenir un logger, les niveaux et leur usage, les messages paramétrés, l'API fluide de SLF4J 2, la configuration de Logback, le MDC pour corréler les lignes d'une même requête, les journaux JSON en production, les règles de sécurité et les formes anciennes qu'on rencontre encore dans du code existant.

## Façade et implémentation

Une bibliothèque comme un client HTTP ou un pilote de base de données a besoin de journaliser, mais elle ne peut pas imposer son propre système à l'application qui l'utilise. Si chaque bibliothèque choisissait le sien, une application en embarquerait cinq, chacun configuré différemment. La réponse de l'écosystème est **SLF4J** (Simple Logging Facade for Java) : une API minimale, composée surtout des interfaces `Logger` et `LoggerFactory`, que tout le monde appelle. Au démarrage, SLF4J cherche dans le classpath, présenté au chapitre 4, une implémentation et lui délègue tout le travail.

L'implémentation la plus répandue est **Logback**, écrite par le même auteur que SLF4J et qui l'implémente nativement. L'autre grande option est **Log4j 2**, de la fondation Apache, qui fournit un pont vers SLF4J. Le code applicatif n'en dépend pas : il importe uniquement `org.slf4j.Logger`. Changer d'implémentation revient à changer une dépendance dans le build et un fichier de configuration.

Une analogie front-end aide à fixer l'idée : la façade joue le rôle d'une interface `Logger` qu'on injecterait dans tous ses modules, et l'implémentation celui de l'adaptateur concret, console en développement, envoi vers un collecteur en production. C'est exactement la séparation entre port et adapter décrite au chapitre 7, appliquée à la journalisation.

```xml
<!-- Maven : la façade et son implémentation -->
<dependency>
    <groupId>org.slf4j</groupId>
    <artifactId>slf4j-api</artifactId>
</dependency>
<dependency>
    <groupId>ch.qos.logback</groupId>
    <artifactId>logback-classic</artifactId>
    <scope>runtime</scope>
</dependency>
```

Si aucune implémentation n'est trouvée, SLF4J affiche un avertissement au démarrage et ignore tous les messages. Si plusieurs sont présentes, il en choisit une et le signale : c'est un problème de dépendances transitives à régler avec les outils du chapitre 3. Dans une application Spring Boot, le starter de base inclut déjà SLF4J et Logback, configurés par défaut ; le livre consacré à Spring Boot détaille ces réglages.

## Obtenir un logger

Chaque classe déclare son logger dans un champ constant, initialisé avec la classe elle-même.

```java
package com.exemple.commande;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

public class ConfirmationCommande {

    private static final Logger log = LoggerFactory.getLogger(ConfirmationCommande.class);

    public void confirmer(String numero) {
        log.info("Confirmation de la commande {}", numero);
        // ...
    }
}
```

Le champ est `private` parce qu'il ne concerne que cette classe, `static` parce qu'un seul logger suffit pour toutes les instances, et `final` parce qu'il ne change jamais. Le nom du logger est le nom complet de la classe, ici `com.exemple.commande.ConfirmationCommande`. Ce nom n'est pas décoratif : les loggers forment une hiérarchie qui suit les paquets, et c'est grâce à elle qu'on peut régler le niveau de tout `com.exemple.commande` d'un seul coup dans la configuration. On rencontre les noms `log`, `logger` ou `LOG` selon les conventions d'équipe ; Lombok génère ce champ avec l'annotation `@Slf4j`, comme le montre le chapitre 26.

## Les niveaux et leur usage

SLF4J définit cinq niveaux, du plus bavard au plus grave. La configuration fixe un seuil : tous les messages d'un niveau inférieur sont ignorés.

| Niveau | Usage |
| --- | --- |
| `TRACE` | détail très fin, comme l'entrée dans une méthode ou le contenu d'une boucle ; désactivé partout sauf en enquête ponctuelle |
| `DEBUG` | information utile au diagnostic par un développeur : valeurs intermédiaires, décisions prises, requêtes envoyées |
| `INFO` | événement métier ou technique significatif : démarrage, commande confirmée, lot importé avec son volume |
| `WARN` | situation anormale mais gérée : nouvelle tentative, valeur par défaut appliquée, ressource proche de sa limite |
| `ERROR` | échec qui demande une intervention : opération abandonnée, exception non récupérée |

Le niveau habituel en production est `INFO`. La question à se poser pour chaque message est : « qui va lire cette ligne, et que doit-il en faire ? ». Un `ERROR` doit pouvoir déclencher une alerte et justifier qu'on s'y intéresse ; un client qui saisit un mot de passe erroné n'est pas une erreur de l'application, c'est au mieux un `INFO` ou un `WARN`. À l'inverse, un `INFO` dans une boucle qui traite cent mille lignes noie les journaux et coûte cher en stockage. Contrairement à `console.debug`, qui s'affiche selon les réglages du navigateur, le seuil est décidé côté serveur et peut être modifié sans toucher au code.

## Messages paramétrés

La façon idiomatique d'inclure des valeurs dans un message est d'utiliser des accolades `{}`, remplacées par les arguments dans l'ordre.

```java
// À éviter : la chaîne est construite même si DEBUG est désactivé
log.debug("Calcul du total pour " + commande.numero() + " : " + total);

// Idiomatique : la chaîne n'est construite que si DEBUG est actif
log.debug("Calcul du total pour {} : {}", commande.numero(), total);
```

La différence n'est pas qu'esthétique. Avec la concaténation, la chaîne est assemblée et les `toString` sont appelés à chaque passage, même quand le message est finalement ignoré. Avec les accolades, le formatage n'a lieu qu'après la vérification du niveau. Les arguments eux-mêmes restent évalués : `log.debug("Détail : {}", calculerResumeCouteux())` appelle la méthode dans tous les cas. Pour un argument vraiment coûteux, on protège l'appel par `if (log.isDebugEnabled())` ou on passe par l'API fluide, qui accepte un fournisseur.

Les exceptions obéissent à une règle simple : on les passe **en dernier argument**, sans accolade correspondante. SLF4J reconnaît qu'il s'agit d'un `Throwable` et imprime sa trace complète, causes comprises.

```java
try {
    passerelle.debiter(facture);
} catch (PaiementRefuseException e) {
    log.warn("Paiement refusé pour la facture {} du client {}", facture.numero(), facture.clientId(), e);
}
```

Écrire `log.error("Erreur : " + e.getMessage())` est une erreur fréquente : le message seul ne dit ni où l'exception s'est produite ni quelle en était la cause. Le chapitre 11 montre comment lire la trace complète qu'on obtient en passant l'exception elle-même.

## L'API fluide de SLF4J 2

SLF4J 2.0 a ajouté une API fluide, construite par les méthodes `atTrace()` à `atError()`. Elle permet d'attacher des paires clé-valeur à un événement, qui deviennent des champs distincts dans une sortie structurée au lieu d'être noyés dans le texte.

```java
log.atInfo()
   .setMessage("Livraison planifiée")
   .addKeyValue("commande", commande.numero())
   .addKeyValue("transporteur", livraison.transporteur())
   .addKeyValue("delaiJours", livraison.delai().toDays())
   .log();

log.atDebug()
   .setMessage("Panier recalculé : {}")
   .addArgument(() -> panier.resumeDetaille()) // évalué seulement si DEBUG est actif
   .log();
```

Le second exemple montre l'intérêt pour les arguments coûteux : `addArgument` accepte un `Supplier`, appelé uniquement si le niveau est actif. L'API classique reste parfaitement valable et beaucoup plus répandue ; l'API fluide se justifie quand on veut des données structurées ou une évaluation paresseuse. Elle demande une implémentation compatible avec SLF4J 2, comme les versions récentes de Logback.

## Configurer Logback

Logback lit au démarrage un fichier `logback.xml` placé dans `src/main/resources`, et `logback-test.xml` en priorité pendant les tests. La configuration combine trois notions : des **appenders**, qui décident où écrire, des **encoders** et leurs **patterns**, qui décident de la forme de chaque ligne, et des **loggers**, qui fixent un niveau par nom de paquet.

```xml
<configuration>

    <appender name="CONSOLE" class="ch.qos.logback.core.ConsoleAppender">
        <encoder>
            <pattern>%d{ISO8601} %-5level [%thread] %logger{36} [%X{correlationId}] %msg%n</pattern>
        </encoder>
    </appender>

    <appender name="FICHIER" class="ch.qos.logback.core.rolling.RollingFileAppender">
        <file>logs/application.log</file>
        <rollingPolicy class="ch.qos.logback.core.rolling.SizeAndTimeBasedRollingPolicy">
            <fileNamePattern>logs/application.%d{yyyy-MM-dd}.%i.log.gz</fileNamePattern>
            <maxFileSize>50MB</maxFileSize>
            <maxHistory>14</maxHistory>
        </rollingPolicy>
        <encoder>
            <pattern>%d{ISO8601} %-5level %logger %msg%n</pattern>
        </encoder>
    </appender>

    <logger name="com.exemple.commande" level="DEBUG"/>
    <logger name="org.hibernate.SQL" level="WARN"/>

    <root level="INFO">
        <appender-ref ref="CONSOLE"/>
        <appender-ref ref="FICHIER"/>
    </root>
</configuration>
```

Dans le pattern, `%d` imprime la date, `%-5level` le niveau aligné sur cinq caractères, `%thread` le nom du thread, `%logger{36}` le nom du logger abrégé, `%X{correlationId}` une valeur du MDC présentée plus loin, `%msg` le message et `%n` le saut de ligne. Le `root` fixe le niveau par défaut et les appenders ; chaque élément `logger` ajuste un sous-arbre de paquets. Un niveau réglé sur `com.exemple.commande` s'applique à toutes les classes de ce paquet et de ses sous-paquets, ce qui permet de passer un module en `DEBUG` sans inonder les journaux avec ceux des bibliothèques. Dans un conteneur, on écrit en général seulement sur la sortie standard et on laisse la plateforme collecter et archiver ; l'appender de fichier tournant est plus courant sur des serveurs classiques.

## Corréler avec le MDC

Une application serveur traite des centaines de requêtes en parallèle, et leurs lignes de journal s'entremêlent. Pour retrouver toutes les lignes d'une même requête, on leur attache un **identifiant de corrélation** grâce au **MDC** (Mapped Diagnostic Context), une table clé-valeur associée au thread courant que Logback ajoute à chaque ligne.

```java
public void traiter(RequeteLivraison requete) {
    try (var ignored = MDC.putCloseable("correlationId", requete.correlationId())) {
        log.info("Début du traitement de la livraison {}", requete.livraisonId());
        planificateur.planifier(requete);
        log.info("Livraison planifiée");
    }
}
```

`MDC.putCloseable` renvoie un objet `AutoCloseable` qui retire la clé à la fin du bloc try-with-resources ; sans cela, il faut appeler `MDC.remove` dans un `finally`. L'oubli est grave : les threads d'un serveur sont réutilisés, et une valeur restée dans le MDC se retrouverait sur les lignes de la requête suivante. Dans une application web, ce code vit dans un filtre exécuté une fois par requête, qui lit l'identifiant dans un en-tête HTTP ou en génère un.

La limite tient à la nature du MDC : il repose sur un `ThreadLocal`, décrit au chapitre 20. Une tâche confiée à un `ExecutorService` ou à un `CompletableFuture`, outils présentés au chapitre 21, s'exécute sur un autre thread et ne voit pas le MDC de l'appelant : il faut copier le contexte avec `MDC.getCopyOfContextMap()` et le restaurer dans la tâche, ou utiliser un décorateur qui le fait. Les virtual threads et les scoped values du chapitre 22 ne changent pas cette règle : chaque thread, virtuel ou non, a son propre MDC. Le traçage distribué, avec ses identifiants propagés entre services, prolonge cette idée et relève du livre consacré à Spring Boot.

## Des journaux structurés en production

En production, les journaux ne sont plus lus ligne à ligne dans un terminal : ils sont envoyés vers un outil d'agrégation qui permet de filtrer par niveau, par service, par identifiant de commande. Un format texte oblige ces outils à découper chaque ligne avec des expressions régulières fragiles. On préfère donc une sortie **JSON**, une ligne par événement, où chaque information est un champ.

```xml
<appender name="JSON" class="ch.qos.logback.core.ConsoleAppender">
    <encoder class="net.logstash.logback.encoder.LogstashEncoder"/>
</appender>
```

```json
{"@timestamp":"2026-03-15T10:00:00.123Z","level":"INFO","logger_name":"com.exemple.livraison.Planificateur","message":"Livraison planifiée","correlationId":"a1b2c3","commande":"C-1042","transporteur":"express"}
```

La bibliothèque `logstash-logback-encoder` est le choix le plus courant ; elle reprend les valeurs du MDC et les paires clé-valeur de l'API fluide comme champs JSON. Logback propose aussi un encodeur JSON intégré, et les versions récentes de Spring Boot savent produire des formats structurés standard par simple propriété de configuration. On garde un format texte lisible en développement et le JSON en production, en choisissant l'appender selon l'environnement.

## Sécurité et discipline

Un journal est une copie des données, souvent conservée longtemps et accessible à beaucoup plus de personnes que la base de données. On n'y écrit **jamais** de mots de passe, de jetons d'accès, de clés d'API, de numéros de carte ni de données personnelles non nécessaires comme une adresse, un numéro de téléphone ou le contenu d'un formulaire. Le piège classique est la journalisation d'un objet entier : `log.debug("Client reçu : {}", client)` imprime tout ce que renvoie `toString`, y compris les champs ajoutés plus tard. On journalise des identifiants techniques plutôt que des objets, et on exclut les champs sensibles des `toString`, comme le montre le chapitre 26 avec Lombok. Une valeur saisie par un utilisateur peut aussi contenir des retours à la ligne destinés à forger de fausses lignes de journal : les encodeurs JSON neutralisent ce risque.

La seconde règle, déjà posée au chapitre 11, est de **journaliser ou relancer, mais pas les deux**. Une exception journalisée à chaque couche qu'elle traverse apparaît cinq fois dans les journaux, avec cinq traces, et masque le vrai nombre d'incidents. On la journalise une seule fois, à l'endroit où on la traite, en général au sommet de l'application.

## Les formes legacy

Plusieurs générations de journalisation cohabitent dans le code existant.

- `System.out.println` et `e.printStackTrace()` écrivent directement sur la console, sans niveau, sans horodatage, sans possibilité de filtrage. On les remplace par un logger.
- `java.util.logging`, souvent abrégé JUL, est intégré au JDK depuis Java 1.4, avec ses propres niveaux (`SEVERE`, `WARNING`, `INFO`, `FINE`…). Il est peu utilisé dans les applications, mais certaines bibliothèques s'en servent.
- **Commons Logging** est une ancienne façade d'Apache, que Spring a toujours utilisée : Spring 5 et 6 passaient par leur propre pont, `spring-jcl`, et Spring 7 revient à Commons Logging 1.3, qui détecte lui-même SLF4J ou Log4j 2.
- **Log4j 1** a été l'implémentation dominante avant Logback ; il n'est plus maintenu depuis 2015 et doit être remplacé.

Pour réunir tout cela dans une seule configuration, SLF4J fournit des ponts : `jul-to-slf4j`, `jcl-over-slf4j` et `log4j-over-slf4j` redirigent ces API vers la façade.

Enfin, un rappel factuel s'impose. En décembre 2021, une vulnérabilité critique surnommée **Log4Shell** a été découverte dans **Log4j 2**. Une fonctionnalité de substitution permettait, en faisant journaliser une chaîne spécialement construite, de déclencher le chargement de code distant. Des correctifs successifs ont été publiés dans les semaines qui ont suivi. Cette faille concernait Log4j 2 et non Logback ni SLF4J, mais elle a rappelé que la bibliothèque de journalisation reçoit des données venant de l'extérieur et doit être tenue à jour comme toute autre dépendance.

<aside class="key-takeaways">

Le code appelle la façade SLF4J, et une implémentation unique, en général Logback, décide de la destination et du format. Chaque classe déclare un `private static final Logger` obtenu par `LoggerFactory.getLogger`, dont le nom suit les paquets et permet de régler les niveaux par sous-arbre. On choisit le niveau selon le lecteur du message, `INFO` étant le seuil habituel en production, et on utilise les accolades plutôt que la concaténation, avec l'exception en dernier argument pour obtenir sa trace. L'API fluide de SLF4J 2 ajoute des paires clé-valeur et l'évaluation paresseuse, et le MDC attache un identifiant de corrélation au thread courant, à nettoyer et à propager explicitement entre threads. En production, on préfère une sortie JSON, on n'écrit jamais de secret ni de donnée personnelle, et on journalise ou on relance, jamais les deux. On remplace `System.out.println`, JUL, Commons Logging et Log4j 1 par SLF4J, et on garde ses bibliothèques de journalisation à jour.

</aside>
