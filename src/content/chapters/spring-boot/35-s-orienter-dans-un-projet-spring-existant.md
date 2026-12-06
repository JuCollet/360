---
book: "spring-boot"
number: 35
title: "S'orienter dans un projet Spring existant"
goal: "Avoir une méthode pour lire rapidement une codebase Spring inconnue et y contribuer."
part: "Tests et production"
---

Arriver sur un projet front existant suit souvent le même rituel : lire le `package.json` pour connaître le framework, le bundler et les bibliothèques, lancer `npm install` puis `npm run dev`, ouvrir le routeur pour voir les pages, suivre un composant jusqu'à ses appels réseau. En une journée, on sait où se trouvent les choses et comment une modification se propage. Une codebase Spring se lit de la même manière, avec ses propres points d'entrée et une difficulté supplémentaire : une partie du comportement ne figure pas dans le code qu'on lit, mais dans l'auto-configuration, les proxies et les conventions. Ce dernier chapitre propose une méthode pour lire en une journée un projet Spring inconnu, en reprenant les outils vus tout au long du livre : lancer le projet, lire le fichier de build, reconnaître l'architecture, cartographier l'API, suivre une requête avec le débogueur, lire le modèle de données, la configuration et les tests, repérer les pièges classiques, puis faire une première contribution sans risque.

## Lancer le projet avant de lire le code

Un projet qu'on ne sait pas lancer reste abstrait. La première heure sert à le démarrer localement. Le `README` indique, s'il est à jour, la version de Java, les services externes et les profils ; on le vérifie aussitôt, car un `README` obsolète est fréquent et révélateur. On cherche ensuite trois choses. Les **profils** : les fichiers `application-local.yml` ou `application-dev.yml` désignent la configuration prévue pour le poste de développement, comme l'a expliqué le chapitre 5. Les **services** : un fichier `compose.yaml` ou `docker-compose.yml` décrit la base et les autres dépendances ; si le module `spring-boot-docker-compose` figure dans le build, Spring Boot démarre lui-même ces conteneurs au lancement de l'application. Les **variables** : les expressions `${...}` sans valeur par défaut dans `application.yml` sont autant de variables d'environnement à fournir.

```shell
java -version                          # comparer avec la version exigée par le build
docker compose up -d                   # si le projet n'utilise pas le support Docker Compose de Boot
./mvnw spring-boot:run -Dspring-boot.run.profiles=local
./gradlew bootRun --args='--spring.profiles.active=local'
grep -rhoE '\$\{[A-Z_]+\}' src/main/resources | sort -u   # variables sans valeur par défaut
```

Le premier démarrage échoue souvent, et son message d'erreur est instructif : une source de données manquante, une propriété non résolue, un bean introuvable. Le rapport d'auto-configuration présenté au chapitre 4, obtenu en lançant l'application avec `--debug`, explique pourquoi un composant a été ou non configuré. Une fois l'application démarrée, une requête sur `/actuator/health` confirme qu'elle tourne et que ses dépendances répondent. Si le projet propose une configuration de test avec Testcontainers, comme au chapitre 32, `./mvnw verify` est souvent le moyen le plus fiable de tout faire fonctionner sans rien installer.

## Lire le fichier de build

Le `pom.xml` ou le `build.gradle.kts` est l'équivalent du `package.json`, en plus révélateur. On y lit d'abord la **version de Java**, dans la propriété `java.version` ou la configuration de toolchain, et la **version de Spring Boot**, dans le parent ou le plugin. Viennent ensuite les **starters**, qui disent en un coup d'œil ce que fait l'application.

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
        <artifactId>spring-boot-starter-data-jpa</artifactId>
    </dependency>
    <dependency>
        <groupId>org.springframework.boot</groupId>
        <artifactId>spring-boot-starter-security-oauth2-resource-server</artifactId>
    </dependency>
    <dependency>
        <groupId>org.springframework.boot</groupId>
        <artifactId>spring-boot-starter-flyway</artifactId>
    </dependency>
    <dependency>
        <groupId>org.flywaydb</groupId>
        <artifactId>flyway-database-postgresql</artifactId>
    </dependency>
    <dependency>
        <groupId>org.springdoc</groupId>
        <artifactId>springdoc-openapi-starter-webmvc-ui</artifactId>
        <version>${springdoc.version}</version>
    </dependency>
</dependencies>
```

Cet extrait raconte déjà une histoire : une API REST classique, une base relationnelle avec JPA et des migrations Flyway pour PostgreSQL, une authentification par jetons OAuth2 comme au chapitre 25, une documentation OpenAPI comme au chapitre 12. Les **bibliothèques notables** complètent le portrait : MapStruct pour le mapping entre entités et DTO, Lombok pour générer accesseurs et constructeurs, Resilience4j pour la tolérance aux pannes, ShedLock pour les tâches planifiées, un client Kafka. L'arbre complet des dépendances, avec leurs versions effectives, s'obtient avec `./mvnw dependency:tree` ou `./gradlew dependencies --configuration runtimeClasspath`.

Quelques signes permettent de dater le projet et d'anticiper les surprises.

| Signe repéré | Ce qu'il indique |
| --- | --- |
| imports `javax.persistence` ou `javax.servlet` | Spring Boot 2 ou antérieur, avant le passage à Jakarta EE |
| classe qui étend `WebSecurityConfigurerAdapter` | Spring Security 5, configuration ancienne, à migrer vers un bean `SecurityFilterChain` |
| `spring-boot-starter-web` et `@MockBean` dans les tests | Spring Boot 3 |
| `spring-boot-starter-webmvc`, `@MockitoBean`, starters de test dédiés | Spring Boot 4 |
| imports `tools.jackson` | Jackson 3, utilisé par défaut avec Spring Boot 4 |
| auto-configurations déclarées dans `spring.factories` | code écrit pour Spring Boot 2, mécanisme ignoré depuis Spring Boot 3 |
| usage massif de `RestTemplate` | code antérieur à `RestClient`, introduit avec Spring Framework 6.1 |

Un projet qui mélange ces signes a été migré par étapes : on s'attend alors à trouver plusieurs styles côte à côte, et l'on suit le plus récent pour le code nouveau.

## Reconnaître l'architecture

La structure des paquetages trahit l'architecture, présentée aux chapitres 22 et 23. Trois formes dominent. L'organisation **par couche** regroupe tous les contrôleurs dans `controller`, tous les services dans `service`, tous les repositories dans `repository` : facile à reconnaître, elle disperse chaque fonctionnalité. L'organisation **par fonctionnalité** crée un paquetage par domaine, `commandes`, `catalogue`, `livraisons`, chacun contenant son contrôleur, son service et son repository ; c'est la forme que Spring Modulith formalise. L'organisation **hexagonale** sépare un cœur `domaine` et `application`, sans dépendance à Spring, d'`adapters` entrants et sortants.

```shell
find src/main/java -type d | sed 's|src/main/java/||' | sort     # la forme des paquetages
grep -rln "@RestController" src/main/java                       # les points d'entrée HTTP
grep -rln "@Entity" src/main/java                                # le modèle persistant
grep -rlE "@(Scheduled|KafkaListener|RabbitListener|EventListener)" src/main/java   # les autres entrées
```

Dans une architecture hexagonale, on commence par les **ports entrants** : les interfaces de cas d'utilisation, comme `PasserCommandeUseCase`, sont la table des matières de ce que fait l'application. Chaque port mène à un service applicatif, qui révèle à son tour les ports sortants dont il a besoin : persistance, transporteur, paiement. Il ne reste qu'à trouver quel adapter implémente chaque port sortant. Dans les autres organisations, on part des contrôleurs et des écouteurs, qui jouent le même rôle de point d'entrée. Si le projet utilise Spring Modulith, la documentation générée par `Documenter` ou un test qui appelle `ApplicationModules.of(...)` liste directement les modules et leurs dépendances. Il ne faut pas oublier les entrées qui ne passent pas par HTTP : tâches planifiées du chapitre 27, écouteurs de messages du chapitre 28, points d'accès WebSocket du chapitre 29.

## Cartographier l'API

Côté front, on lit le routeur ; côté Spring, trois sources se complètent. Les **contrôleurs** donnent les routes avec `@RequestMapping` sur la classe et `@GetMapping` ou `@PostMapping` sur les méthodes, comme au chapitre 8. **Swagger UI**, si springdoc est présent, présente le contrat sous forme interactive à l'adresse configurée, souvent `/swagger-ui.html`, et permet d'essayer chaque appel avec un jeton ; le chapitre 12 l'a présenté. L'endpoint **`mappings`** d'Actuator, présenté au chapitre 33, est la source la plus fiable, car il liste ce que Spring a réellement enregistré, y compris les routes ajoutées par des bibliothèques ou des configurations conditionnelles.

```shell
curl -s http://localhost:8081/actuator/mappings \
  | jq -r '.contexts[].mappings.dispatcherServlets.dispatcherServlet[]
           | .details.requestMappingConditions? // empty
           | "\(.methods[0] // "ANY") \(.patterns[0])"' \
  | sort
```

Le résultat, une liste « méthode et chemin », se compare utilement aux appels faits par le front : routes utilisées, routes mortes, routes non documentées. On note au passage la convention de versionnement et la politique CORS du chapitre 13, le format des erreurs du chapitre 11 et la forme des réponses paginées du chapitre 8.

## Suivre une requête de bout en bout avec le débogueur

Lire le code de manière statique ne montre pas les proxies, les filtres et les intercepteurs. Le débogueur, si. On choisit une requête représentative, par exemple le passage d'une commande, on pose un point d'arrêt dans la méthode du contrôleur, on lance l'application en mode débogage depuis l'IDE et l'on envoie la requête depuis le front, Swagger UI ou `curl`.

Une fois arrêté, la **pile d'appels** est la meilleure leçon d'architecture disponible. En la remontant, on retrouve le chemin décrit au chapitre 7 : le thread du serveur Tomcat, la chaîne de filtres de Spring Security du chapitre 24, le `DispatcherServlet`, l'adaptateur qui résout les arguments, puis le contrôleur. En descendant pas à pas vers le service, on traverse des cadres dont le nom contient `$$SpringCGLIB$$` : ce sont les proxies du chapitre 6, ceux qui ouvrent la transaction, appliquent le cache ou vérifient `@PreAuthorize`. Un **point d'arrêt conditionnel**, du type `idCommande == 42`, évite de s'arrêter sur chaque requête ; l'évaluation d'expressions permet d'inspecter un objet ou d'appeler une méthode sans modifier le code. Pour voir ce que fait la base pendant ce parcours, on active temporairement la journalisation SQL.

```yaml
# application-local.yml, à ne jamais activer en production
logging:
  level:
    org.hibernate.SQL: DEBUG
    org.hibernate.orm.jdbc.bind: TRACE
    org.springframework.transaction.interceptor: TRACE
```

On voit alors chaque requête SQL avec ses paramètres, et l'ouverture et la fermeture de chaque transaction. Une rafale de requêtes identiques signale un N+1, présenté au chapitre 17, avant même d'avoir lu le code des entités. Une requête suivie jusqu'au bout, avec ses filtres, ses proxies, ses requêtes SQL et ses appels sortants, vaut plusieurs heures de lecture.

## Lire le modèle de données, la configuration et la sécurité

Les **entités** JPA décrivent le modèle tel que le code le voit : on regarde les relations, leurs modes de chargement, les cascades et les champs `@Version`, en gardant en tête les chapitres 16 et 17. Mais les **migrations** Flyway, dans `src/main/resources/db/migration`, racontent l'histoire du schéma : `V1__creation_schema.sql` montre le modèle d'origine, les versions suivantes montrent chaque évolution, et leur lecture explique bien des bizarreries, comme une colonne conservée pour compatibilité ou une table renommée. La table `flyway_schema_history` indique ce qui a été réellement appliqué sur une base donnée. Un client SQL ouvert sur la base locale, avec le diagramme des tables qu'il sait souvent générer, complète la lecture.

```shell
ls src/main/resources/db/migration
psql -h localhost -U boutique -d boutique \
  -c "select version, description, installed_on from flyway_schema_history order by installed_rank"
```

La **configuration** se lit en superposant les fichiers : `application.yml` donne les valeurs par défaut, chaque `application-{profil}.yml` les surcharges, et les variables d'environnement du déploiement, que l'on trouve dans les manifestes du chapitre 34, le dernier mot. Les classes annotées `@ConfigurationProperties` documentent les réglages propres à l'application, avec leurs types et leurs valeurs par défaut. Les classes `@Configuration` déclarent les beans qui ne viennent pas de l'auto-configuration : clients HTTP, sérialisation, exécuteurs de tâches.

La **sécurité** mérite une lecture attentive, car ses erreurs sont silencieuses. On cherche chaque bean `SecurityFilterChain` et son `securityMatcher`, l'ordre des chaînes, les règles `authorizeHttpRequests` du chapitre 24, la configuration du serveur de ressources et la conversion des claims en autorités du chapitre 25, puis les annotations `@PreAuthorize` et la politique CSRF et CORS du chapitre 26. Une question simple guide cette lecture : pour chaque route listée par `mappings`, qui a le droit de l'appeler, et où cela est-il décidé ?

## Les tests comme documentation, et les outils de l'IDE

Les tests sont la documentation la plus fiable d'un projet, car ils s'exécutent. Les tests unitaires du domaine énoncent les règles métier avec des exemples ; les tests `@WebMvcTest` montrent les requêtes valides, les erreurs attendues et les droits exigés ; les tests d'intégration montrent les scénarios que l'équipe a jugés critiques. On lit leurs noms comme un cahier des charges, puis on lance la suite : son temps d'exécution, ses tests ignorés et ses échecs intermittents renseignent aussi sur la santé du projet. Un projet sans tests appelle une prudence accrue pour toute modification.

L'IDE accélère toute cette exploration. Dans IntelliJ IDEA, les fonctions propres à Spring, réservées à l'édition payante, apportent plusieurs outils.

- La **fenêtre Spring** liste les beans du contexte, leur origine, configuration de l'application ou auto-configuration, et les profils.
- La **fenêtre Endpoints** liste les routes HTTP déclarées et mène à leur méthode, avec la possibilité de générer une requête de test.
- Les **icônes de marge** relient un point d'injection au bean injecté et inversement, ce qui permet de trouver quel adapter implémente un port.
- La **recherche des usages** d'une méthode ou d'une classe montre qui l'appelle, y compris depuis des fichiers de configuration.
- Les **diagrammes** de classes et de dépendances, ainsi que l'analyse des dépendances entre paquetages, révèlent les couplages qu'ArchUnit, présenté au chapitre 32, devrait interdire.

Sans ces fonctions, la recherche textuelle, la navigation vers l'implémentation et l'endpoint `beans` d'Actuator couvrent l'essentiel.

## Les pièges classiques à repérer

Certains défauts reviennent dans presque tous les projets Spring. Les repérer tôt évite de les reproduire, et souvent d'expliquer un bogue resté mystérieux.

```java
@Service
public class ServiceCommandes {

    private final CommandeRepository commandeRepository;
    private final ClientPaiement clientPaiement;
    private Commande derniereCommande;                 // état mutable dans un singleton

    public ServiceCommandes(CommandeRepository commandeRepository, ClientPaiement clientPaiement) {
        this.commandeRepository = commandeRepository;
        this.clientPaiement = clientPaiement;
    }

    public void passerToutes(List<Commande> commandes) {
        commandes.forEach(this::passer);               // auto-invocation : pas de transaction
    }

    @Transactional
    public void passer(Commande commande) {
        clientPaiement.debiter(commande);               // appel réseau dans la transaction
        derniereCommande = commandeRepository.save(commande);
        commande.getLignes().forEach(ligne ->
                System.out.println(ligne.getProduit().getNom()));  // N+1 si chargement paresseux
    }
}
```

Ce court service cumule quatre pièges. L'**auto-invocation** du chapitre 6 : `passerToutes` appelle `passer` par `this`, sans traverser le proxy, si bien qu'aucune transaction n'est ouverte ; le même piège neutralise `@Cacheable`, `@Async` et `@PreAuthorize`. La **transaction longue** du chapitre 19 : l'appel au prestataire de paiement occupe une connexion du pool pendant toute sa durée, et le débit peut réussir alors que la transaction est ensuite annulée. Le **N+1** du chapitre 17 : chaque produit est chargé par une requête distincte, problème souvent masqué par l'option `spring.jpa.open-in-view`, active par défaut, qui garde la session ouverte jusqu'à la vue et que Boot signale par un avertissement au démarrage. Le **bean avec état** du chapitre 3 : un service est un singleton partagé par tous les threads, et le champ `derniereCommande` est écrasé par des requêtes concurrentes. On ajoute à la liste les exceptions avalées par un `catch` vide, l'injection par champ qui masque les dépendances, et `@Transactional` posé sur des méthodes privées, où il n'a aucun effet.

## Une première contribution sûre

La première modification doit être petite, vérifiable et réversible. La démarche la plus sûre commence par un **test** : on écrit un test qui reproduit le bogue ou décrit le nouveau comportement, on vérifie qu'il échoue pour la bonne raison, puis on modifie le code jusqu'à ce qu'il passe, sans casser les autres. Ce test protège la correction et montre aux relecteurs que la compréhension est juste. On respecte les conventions existantes, même imparfaites : nommage, organisation des paquetages, style des tests, format des erreurs. Un refactoring opportuniste mélangé à une correction rend la revue difficile ; il mérite sa propre demande de fusion. Si la modification touche le schéma, la migration Flyway doit rester compatible avec la version en production, comme l'a expliqué le chapitre 34. La **demande de fusion** reste courte, décrit le problème, la solution et la manière de vérifier, et signale explicitement les zones d'incertitude : une question posée en revue coûte moins qu'une hypothèse fausse en production.

La méthode de ce chapitre se résume en une liste à suivre dans l'ordre.

1. Lire le `README`, installer la bonne version de Java, démarrer les services et lancer l'application avec le profil local.
2. Lire le fichier de build : versions de Java et de Spring Boot, starters, bibliothèques notables, signes d'ancienneté.
3. Identifier l'architecture et lister les points d'entrée : ports entrants ou contrôleurs, écouteurs, tâches planifiées.
4. Cartographier l'API avec les contrôleurs, Swagger UI et l'endpoint `mappings`.
5. Suivre une requête de bout en bout avec le débogueur et la journalisation SQL.
6. Lire les entités et l'historique des migrations.
7. Lire la configuration par profil et la chaîne de sécurité, route par route.
8. Lire puis exécuter les tests.
9. Repérer auto-invocations, transactions longues, N+1 et beans avec état.
10. Contribuer par un test d'abord et une petite demande de fusion.

Pour conclure, ce livre est parti de ce qu'un développeur front-end connaît déjà, les composants, l'injection de dépendances par contexte, les requêtes HTTP, les bundlers et les tests, pour construire pas à pas une application Spring complète : le conteneur et l'auto-configuration, une API web documentée et validée, la persistance et les transactions, une architecture ports et adapters, la sécurité, les traitements asynchrones et les messages, puis les tests, l'observabilité et le déploiement. Spring paraît d'abord touffu parce qu'une grande partie de son travail est implicite ; une fois ses mécanismes centraux compris, beans, proxies, auto-configuration et thread de la requête, la plupart des comportements surprenants deviennent explicables. Le reste s'apprend en lisant du code réel, en le faisant tourner sous le débogueur et en le modifiant avec des tests, ce que ce dernier chapitre a voulu outiller.

<aside class="key-takeaways">

Pour lire un projet Spring inconnu, on commence par le lancer : `README`, profils, Docker Compose et variables d'environnement, avec le rapport d'auto-configuration et l'endpoint `health` pour diagnostiquer. Le fichier de build donne les versions de Java et de Spring Boot, les starters et les bibliothèques notables, et des signes comme les imports `javax`, `WebSecurityConfigurerAdapter` ou `@MockBean` datent le code. La structure des paquetages révèle une organisation par couche, par fonctionnalité ou hexagonale ; dans ce dernier cas, les ports entrants forment la table des matières de l'application. Les contrôleurs, Swagger UI et l'endpoint `mappings` cartographient l'API, et une requête suivie au débogueur, avec la journalisation SQL, montre filtres, proxies et requêtes réelles. Les migrations Flyway racontent l'histoire du schéma, la configuration se lit par superposition de profils, la sécurité route par route, et les tests servent de documentation exécutable. On repère tôt l'auto-invocation, les transactions longues, le N+1 et les beans avec état, puis on contribue par un test d'abord et une petite demande de fusion qui respecte les conventions en place.

</aside>
