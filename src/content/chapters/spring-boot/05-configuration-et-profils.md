---
book: "spring-boot"
number: 5
title: "Configuration et profils"
goal: "Configurer une application avec application.yml, les profils, @ConfigurationProperties et les variables d'environnement."
part: "Les fondations"
---

Une application front-end construite avec Vite lit sa configuration dans des fichiers `.env`, `.env.local` ou `.env.production`, et n'expose au navigateur que les variables préfixées `VITE_`. Un serveur Node lit `process.env`, souvent alimenté par un fichier `.env` en développement et par la plateforme d'hébergement en production. Spring Boot répond au même besoin avec un système plus riche : des fichiers de propriétés, une quinzaine de sources de configuration classées par priorité, des profils pour chaque environnement, et des objets de configuration typés et validés. Ce chapitre présente les formats de fichiers, les propriétés standard, l'ordre de priorité des sources, les profils, les deux façons de lire une propriété dans le code, l'import de fichiers additionnels et la gestion des secrets, selon le principe d'une même image déployée dans tous les environnements.

## `application.properties` ou `application.yml`

La configuration principale se place dans `src/main/resources/application.properties` ou `application.yml`. Les deux formats sont équivalents ; le choix relève de la convention d'équipe.

```
spring.application.name=commandes
server.port=8081
spring.datasource.url=jdbc:postgresql://localhost:5432/boutique
spring.datasource.username=boutique
logging.level.com.boutique=DEBUG
```

```yaml
spring:
  application:
    name: commandes
  datasource:
    url: jdbc:postgresql://localhost:5432/boutique
    username: boutique
server:
  port: 8081
logging:
  level:
    com.boutique: DEBUG
```

Le format `.properties` est plat et sans piège d'indentation ; il se prête bien à la recherche d'une clé précise. Le YAML évite de répéter les préfixes et lit mieux les listes et les structures imbriquées, mais une erreur d'indentation change silencieusement le sens d'une clé. Si les deux fichiers existent, les deux sont lus, ce qui sème la confusion : mieux vaut en choisir un seul.

## Les propriétés standard

Spring Boot définit plusieurs centaines de propriétés documentées, toutes lues par l'auto-configuration décrite au chapitre 4. Quelques familles reviennent constamment :

- `server.*` : port, chemin de contexte, compression, arrêt gracieux ;
- `spring.datasource.*` : URL, identifiants, réglages du pool HikariCP sous `spring.datasource.hikari.*` ;
- `spring.jpa.*` : comportement de JPA et d'Hibernate ;
- `logging.level.*` : niveau de journalisation par paquet, par exemple `logging.level.org.springframework.web=DEBUG` pour suivre le routage des requêtes ;
- `management.*` : configuration d'Actuator, présentée au chapitre 33.

Avant d'écrire une classe de configuration pour ajuster un comportement de Boot, on cherche toujours d'abord la propriété correspondante : l'IDE la propose par autocomplétion, et la documentation de référence de Spring Boot en contient la liste complète.

## Ordre de priorité et liaison souple

Une même propriété peut être définie à plusieurs endroits. Spring Boot les rassemble dans un **`Environment`** composé de sources classées par priorité. Dans l'ordre décroissant, les principales sont :

1. les arguments de ligne de commande, comme `--server.port=9000` ;
2. les propriétés système de la JVM, comme `-Dserver.port=9000` ;
3. les variables d'environnement du système ;
4. les fichiers `application-{profil}` puis `application` placés à côté du jar, dans le répertoire courant ou un sous-répertoire `config/` ;
5. les fichiers `application-{profil}` puis `application` inclus dans le jar ;
6. les valeurs par défaut prévues dans le code.

La règle pratique : le fichier dans le jar fournit des valeurs par défaut raisonnables, l'environnement d'exécution les surcharge. Une propriété définie à un niveau plus élevé l'emporte, clé par clé ; les autres clés du fichier restent valables.

Les variables d'environnement ne peuvent pas contenir de points. Boot applique donc une **liaison souple** (relaxed binding) : il convertit les clés en majuscules, remplace les points par des tirets bas et supprime les tirets. `spring.datasource.url` se surcharge par `SPRING_DATASOURCE_URL`, et `spring.main.lazy-initialization` par `SPRING_MAIN_LAZYINITIALIZATION`.

```shell
SPRING_DATASOURCE_URL=jdbc:postgresql://db-prod:5432/boutique \
SPRING_DATASOURCE_PASSWORD=$(cat /run/secrets/db) \
java -jar commandes.jar --server.port=8080
```

La comparaison avec le front-end est instructive. Dans Vite, les variables sont **intégrées au build** : `import.meta.env.VITE_API_URL` est remplacé par sa valeur au moment de la compilation, et changer d'environnement impose de reconstruire. Dans Spring Boot, comme dans Node avec `process.env`, la configuration est lue **au démarrage** : le même jar tourne dans tous les environnements avec des variables différentes. Une autre différence compte : Vite lit ses fichiers `.env` au lancement du serveur de développement ou du build, alors que Spring Boot ne lit aucun fichier `.env` par défaut.

## Les profils

Un **profil** est un nom qui active un ensemble de configurations. Les fichiers `application-{profil}.yml` ne sont lus que lorsque le profil correspondant est actif, et complètent ou surchargent `application.yml`.

```yaml
# application-dev.yml
spring:
  datasource:
    url: jdbc:postgresql://localhost:5432/boutique_dev
logging:
  level:
    com.boutique: DEBUG
```

On active un ou plusieurs profils avec la propriété `spring.profiles.active`, par exemple par la variable `SPRING_PROFILES_ACTIVE=dev` ou l'argument `--spring.profiles.active=dev,demo`. Sans profil actif, Boot utilise un profil nommé `default`. Un même fichier YAML peut aussi contenir plusieurs documents séparés par `---`, chacun conditionné par `spring.config.activate.on-profile`.

Les profils servent également à activer ou non des beans avec `@Profile`.

```java
@Component
@Profile("!prod")
public class DonneesDemonstration implements ApplicationRunner { /* ... */ }

@Component
@Profile("dev")
public class NotificateurConsole implements Notificateur {

    @Override
    public void envoyer(String destinataire, String message) {
        System.out.println("[notification] " + destinataire + " : " + message);
    }
}
```

Les **groupes de profils** associent un nom à plusieurs profils : avec `spring.profiles.group.prod=postgres,monitoring`, activer `prod` active aussi les deux autres. Une recommandation s'impose toutefois : les profils doivent décrire des **environnements ou des capacités**, pas contenir toute la configuration de production. Les valeurs propres à un déploiement, comme les URL et les mots de passe, viennent de l'environnement, pas d'un fichier `application-prod.yml` versionné.

## Lire une propriété : @Value

La façon la plus directe de lire une propriété dans un bean est `@Value`, avec une expression `${...}` et une valeur par défaut éventuelle après les deux-points.

```java
@Service
public class ServiceLivraisons {

    private final int delaiMaximalJours;

    public ServiceLivraisons(@Value("${boutique.livraison.delai-maximal-jours:5}") int delaiMaximalJours) {
        this.delaiMaximalJours = delaiMaximalJours;
    }
}
```

`@Value` convient pour une valeur isolée. Au-delà, elle montre ses limites : les clés sont des chaînes dispersées dans le code, sans autocomplétion ni validation, une faute de frappe ne se voit qu'à l'exécution, et regrouper des réglages liés devient laborieux.

## Des propriétés typées avec @ConfigurationProperties

Pour un ensemble de réglages, on préfère une classe de propriétés typée, liée à un préfixe. Un record s'y prête parfaitement : Boot le construit par son constructeur avec les valeurs trouvées.

```java
@ConfigurationProperties(prefix = "boutique.livraison")
@Validated
public record ProprietesLivraison(
        @NotNull URI urlTransporteur,
        @DefaultValue("5") @Min(1) int delaiMaximalJours,
        @DefaultValue("10s") Duration delaiAppel,
        @DefaultValue List<String> paysDesservis) {
}
```

```yaml
boutique:
  livraison:
    url-transporteur: https://api.transporteur.exemple
    delai-maximal-jours: 3
    delai-appel: 5s
    pays-desservis: [BE, FR, LU, NL]
```

On enregistre ces classes avec `@ConfigurationPropertiesScan` sur la classe principale, ou `@EnableConfigurationProperties(ProprietesLivraison.class)` sur une classe de configuration, puis on les injecte comme n'importe quel bean. Les avantages sont nombreux. Les conversions sont automatiques : `5s` devient une `Duration`, une chaîne une `URI`, une liste YAML une `List`. `@Validated`, avec les annotations de Bean Validation présentées au chapitre 10, fait échouer le démarrage avec un message clair si une valeur est absente ou incohérente, au lieu d'une erreur obscure à la première requête. Les clés en kebab-case du fichier correspondent aux noms des composants en camelCase grâce à la liaison souple. Enfin, en ajoutant au build le processeur d'annotations `spring-boot-configuration-processor`, on génère un fichier de métadonnées que l'IDE utilise pour proposer l'autocomplétion et la documentation des propriétés maison, comme pour celles de Boot.

L'analogie front-end la plus proche est la validation des variables d'environnement par un schéma, par exemple avec Zod, au démarrage d'une application Node : on obtient un objet typé et une erreur immédiate si la configuration est invalide.

## Importer d'autres sources : spring.config.import

La propriété `spring.config.import` ajoute des sources de configuration supplémentaires.

```yaml
spring:
  config:
    import:
      - optional:file:./config/local.yml
      - optional:configtree:/run/secrets/
```

Le préfixe `optional:` évite l'échec du démarrage si la source est absente. Le type `configtree:` lit un répertoire dont chaque fichier devient une propriété : son nom est la clé, son contenu la valeur. C'est exactement la forme sous laquelle Kubernetes monte les secrets et les ConfigMaps dans un conteneur, ce qui permet de les lire sans les passer par des variables d'environnement. Le mécanisme est extensible : des projets comme Spring Cloud Config ou Spring Cloud Vault ajoutent leurs propres types de sources.

## Les secrets et le principe « une image, plusieurs environnements »

Un mot de passe de base de données, une clé d'API ou un secret de signature de jetons ne doivent **jamais** se trouver dans le dépôt de code, même dans un fichier de profil, même dans un dépôt privé : l'historique Git les conserve pour toujours. En développement, on utilise des valeurs factices ou un fichier local ignoré par Git, importé de façon optionnelle. En production, les secrets sont injectés par l'environnement d'exécution : variables d'environnement fournies par la plateforme, fichiers montés par Kubernetes et lus avec `configtree:`, ou coffre-fort de secrets comme HashiCorp Vault, interrogé au démarrage grâce à Spring Cloud Vault.

Ces règles découlent d'un principe plus général, issu de la méthode des **douze facteurs** : la configuration, tout ce qui varie entre les déploiements, est stockée dans l'environnement, pas dans le code. On construit **une seule image**, un seul jar, testée une fois, et on la déploie telle quelle en recette puis en production, avec une configuration différente. C'est précisément ce que l'ordre de priorité de Spring Boot rend naturel, et ce que l'intégration des variables au build de Vite rend plus difficile côté front-end, où l'on contourne souvent le problème en servant un fichier de configuration lu au chargement de la page.

<aside class="key-takeaways">

La configuration se place dans `application.properties` ou `application.yml`, et Spring Boot expose des centaines de propriétés standard comme `server.port`, `spring.datasource.*` ou `logging.level.*`. Les sources sont classées par priorité : arguments de ligne de commande, puis variables d'environnement, puis fichiers externes, puis fichiers du jar ; la liaison souple fait correspondre `SPRING_DATASOURCE_URL` à `spring.datasource.url`. Les profils activent des fichiers `application-{profil}` et des beans annotés `@Profile`, et peuvent être regroupés. `@Value` lit une valeur isolée, tandis que `@ConfigurationProperties` sur un record donne des propriétés typées, validées au démarrage et documentées pour l'IDE. `spring.config.import` ajoute des sources comme `configtree:` pour les secrets Kubernetes, et les secrets ne sont jamais versionnés : une seule image, configurée par l'environnement.

</aside>
