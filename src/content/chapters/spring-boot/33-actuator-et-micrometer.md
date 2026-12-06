---
book: "spring-boot"
number: 33
title: "Actuator et Micrometer"
goal: "Exposer la santé, les métriques et les traces d'une application Spring en production."
part: "Tests et production"
---

Une fois l'application front en production, on ne la regarde plus dans les outils de développement du navigateur : on s'appuie sur Sentry ou un outil équivalent pour remonter les erreurs JavaScript avec leur contexte, sur des mesures comme les Core Web Vitals pour suivre les performances ressenties, parfois sur une trace qui relie un clic à l'appel réseau qu'il a déclenché. Un service Spring en production pose les mêmes questions, avec des réponses plus outillées : est-il vivant, prêt à recevoir du trafic, rapide, en train de saturer, et que s'est-il passé pour cette requête précise ? Spring Boot répond avec deux briques. **Actuator** expose des points d'accès techniques sur l'état de l'application. **Micrometer** mesure ce qui s'y passe et transmet ces mesures, ainsi que les traces, à l'outil de supervision choisi. Ce chapitre présente les trois piliers de l'observabilité, puis ces deux briques, et termine par le tableau de bord minimal à suivre pour la boutique.

## Les trois piliers : journaux, métriques, traces

L'**observabilité** désigne la capacité à comprendre l'état interne d'un système à partir de ce qu'il émet. On distingue trois types de signaux, complémentaires.

| Signal | Question | Exemple dans la boutique | Équivalent front |
| --- | --- | --- | --- |
| Journaux | que s'est-il passé, en détail ? | « paiement refusé pour la commande 42 » | console et fil d'Ariane de Sentry |
| Métriques | combien, à quelle vitesse, en tendance ? | 120 requêtes par seconde, 95 % en moins de 300 ms | Core Web Vitals agrégés |
| Traces | par où est passée cette requête, et où a-t-elle perdu du temps ? | front, API, base, transporteur | trace de performance Sentry |

Les **journaux** sont des événements individuels, riches mais volumineux ; le livre consacré à Java a présenté SLF4J et Logback, qui restent le socle. Les **métriques** sont des nombres agrégés dans le temps : peu coûteuses à stocker, elles alimentent les graphiques et les alertes, mais ne disent rien d'une requête particulière. Les **traces** suivent une requête à travers les services, découpée en **spans**, un span par étape : elles expliquent une lenteur que la métrique a seulement signalée. Sentry mélange ces signaux pour le front, et propose d'ailleurs un SDK Java ; côté serveur, l'usage courant les sépare entre des outils spécialisés, reliés par des identifiants communs.

## Spring Boot Actuator et ses endpoints

Actuator s'ajoute avec le starter `spring-boot-starter-actuator`. Il fournit une série d'**endpoints**, accessibles par HTTP sous le préfixe `/actuator` et, pour certains, par JMX.

| Endpoint | Rôle |
| --- | --- |
| `health` | état de santé global et par composant |
| `info` | informations libres : version, commit Git, build |
| `metrics` | liste des métriques et valeur de chacune |
| `prometheus` | toutes les métriques au format attendu par Prometheus |
| `loggers` | consulter et modifier les niveaux de journalisation à chaud |
| `env` | propriétés de configuration et leur source, valeurs masquées par défaut |
| `beans` | liste des beans du contexte et de leurs dépendances |
| `mappings` | liste des routes HTTP et des méthodes qui les traitent |
| `conditions` | rapport d'auto-configuration : ce qui a été activé et pourquoi |

Par défaut, seul `health` est exposé par HTTP. On choisit explicitement les autres, ce qui est la bonne attitude : chacun révèle une partie du fonctionnement interne.

```yaml
management:
  endpoints:
    web:
      exposure:
        include: health, info, prometheus, loggers
  endpoint:
    health:
      show-details: when-authorized
      roles: OPS
  info:
    git:
      mode: simple
```

L'endpoint `loggers` illustre l'intérêt d'Actuator en exploitation. Pour diagnostiquer un problème sur la passerelle de paiement, on passe un paquetage au niveau `DEBUG` sans redémarrer, puis on le remet à son niveau initial.

```shell
curl -u ops:secret -X POST http://localhost:8081/actuator/loggers/com.boutique.paiement \
  -H "Content-Type: application/json" \
  -d '{"configuredLevel": "DEBUG"}'

curl -u ops:secret -X POST http://localhost:8081/actuator/loggers/com.boutique.paiement \
  -H "Content-Type: application/json" \
  -d '{"configuredLevel": null}'
```

`env`, `beans`, `mappings` et `conditions` servent surtout au diagnostic, en développement ou sur un environnement de recette : le chapitre 4 a montré comment lire le rapport de conditions, et le chapitre 35 utilisera `mappings` pour cartographier une API inconnue. L'endpoint `info` se remplit avec le fichier produit par l'objectif `build-info` du plugin Maven de Spring Boot et avec les informations Git générées par un plugin dédié, ce qui permet de savoir en un appel quelle version tourne réellement.

## health : santé, liveness et readiness

L'endpoint `health` agrège des **indicateurs de santé**. Boot en fournit automatiquement selon les dépendances présentes : base de données, espace disque, Redis, broker de messages. Le statut global est `UP` si tous les indicateurs le sont, `DOWN` sinon, avec un code HTTP 503 dans ce dernier cas. Le paramètre `show-details` décide si la réponse détaille chaque composant : `never`, `when-authorized` ou `always`. Un indicateur maison implémente `HealthIndicator` ; son paquetage a changé avec Spring Boot 4, ce que l'IDE corrige à l'import.

```java
@Component
public class IndicateurTransporteur implements HealthIndicator {

    private final RestClient client;

    public IndicateurTransporteur(RestClient.Builder builder,
                                  @Value("${boutique.transporteur.url-base}") String urlBase) {
        this.client = builder.baseUrl(urlBase).build();
    }

    @Override
    public Health health() {
        try {
            client.get().uri("/api/statut").retrieve().toBodilessEntity();
            return Health.up().build();
        } catch (RestClientException exception) {
            return Health.down().withDetail("erreur", exception.getMessage()).build();
        }
    }
}
```

Kubernetes, présenté au chapitre 34, pose deux questions distinctes à chaque instance. La sonde de **liveness** demande : « le processus est-il dans un état dont il ne se remettra pas seul ? » Une réponse négative provoque le redémarrage du conteneur. La sonde de **readiness** demande : « l'instance peut-elle recevoir du trafic maintenant ? » Une réponse négative la retire temporairement de la répartition de charge, sans la redémarrer. Boot expose ces deux états sous forme de groupes, `/actuator/health/liveness` et `/actuator/health/readiness`, activés automatiquement lorsque l'application détecte Kubernetes et activables partout avec la propriété `management.endpoint.health.probes.enabled`. Pendant le démarrage, la readiness reste négative ; pendant l'arrêt gracieux décrit au chapitre 3, elle redevient négative avant que les requêtes en cours ne se terminent.

La règle essentielle concerne les dépendances externes : **jamais dans la liveness**. Si la base est indisponible et que la liveness la vérifie, Kubernetes redémarre toutes les instances en boucle, ce qui ne répare pas la base et aggrave la situation au moment où elle revient. La readiness peut inclure les dépendances indispensables, avec discernement ; le transporteur, dont l'absence n'empêche pas de consulter le catalogue, n'y a pas sa place.

```yaml
management:
  endpoint:
    health:
      probes:
        enabled: true
      group:
        readiness:
          include: readinessState, db
```

## Exposer et sécuriser Actuator

Actuator révèle des informations sensibles : configuration, routes internes, versions des bibliothèques, et même la possibilité de changer des niveaux de journalisation. Exposer `/actuator/env` ou `/actuator/beans` sur Internet est une faute classique, régulièrement exploitée. Deux mesures se combinent. La première place Actuator sur un **port de management** distinct, que seuls le réseau interne et les sondes atteignent, tandis que l'entrée publique ne route que le port applicatif.

```yaml
server:
  port: 8080
management:
  server:
    port: 8081
```

La seconde protège les endpoints par une chaîne de filtres dédiée, déclarée avant celle de l'API, selon le mécanisme du chapitre 24 : la santé reste ouverte aux sondes, le reste exige un rôle d'exploitation.

```java
@Configuration
public class SecuriteActuator {

    @Bean
    @Order(1)
    SecurityFilterChain chaineActuator(HttpSecurity http) throws Exception {
        http.securityMatcher(EndpointRequest.toAnyEndpoint())
                .authorizeHttpRequests(regles -> regles
                        .requestMatchers(EndpointRequest.to(HealthEndpoint.class)).permitAll()
                        .anyRequest().hasRole("OPS"))
                .httpBasic(Customizer.withDefaults());
        return http.build();
    }
}
```

`EndpointRequest` construit des correspondances qui suivent la configuration d'Actuator, y compris un préfixe ou un port modifié. Avec un port séparé, Prometheus interroge `/actuator/prometheus` depuis l'intérieur du cluster ; on peut alors l'autoriser par adresse réseau ou par une authentification propre au collecteur.

## Micrometer : compteurs, jauges, timers et distributions

**Micrometer** est à la supervision ce que SLF4J est à la journalisation : une façade. Le code enregistre des mesures dans un `MeterRegistry`, et un registre concret les transmet au système choisi, Prometheus, Datadog, OTLP ou d'autres, selon la dépendance ajoutée. Boot fournit le registre par injection. Micrometer propose quatre types d'instruments principaux.

- Un **compteur** (`Counter`) ne fait que croître : nombre de commandes passées, de paiements refusés.
- Une **jauge** (`Gauge`) mesure une valeur instantanée qui monte et descend : nombre de messages en attente dans l'outbox du chapitre 19, taille d'une file.
- Un **timer** (`Timer`) mesure des durées et compte les occurrences : durée d'un appel au transporteur.
- Un **distribution summary** (`DistributionSummary`) mesure la distribution d'une valeur qui n'est pas une durée : montant des commandes, taille des paniers.

Dans une architecture ports et adapters, le domaine ne dépend pas de Micrometer : on mesure dans les services applicatifs, les adapters, ou à travers un port dédié. Voici un composant qui regroupe les mesures des commandes, appelé par les services applicatifs.

```java
@Component
class MesuresCommandes {

    private final MeterRegistry registre;
    private final DistributionSummary montants;

    MesuresCommandes(MeterRegistry registre, OutboxRepository outbox) {
        this.registre = registre;
        this.montants = DistributionSummary.builder("boutique.commandes.montant")
                .baseUnit("euros")
                .publishPercentiles(0.5, 0.95)
                .register(registre);
        Gauge.builder("boutique.outbox.en_attente", outbox, OutboxRepository::countByEnvoyeFalse)
                .description("Messages de l'outbox pas encore envoyés")
                .register(registre);
    }

    void commandePassee(String canal, BigDecimal montant) {
        registre.counter("boutique.commandes.passees", "canal", canal).increment();
        montants.record(montant.doubleValue());
    }

    <T> T chronometrerAppelTransporteur(Supplier<T> appel) {
        return registre.timer("boutique.transporteur.appels").record(appel);
    }
}
```

Une jauge ne stocke pas de valeur : elle interroge la fonction donnée à chaque collecte, ici une requête de comptage, qu'on garde donc légère. Chaque mesure porte des **tags**, des paires clé et valeur comme `canal="web"`, qui permettent de filtrer et de regrouper. Le piège majeur est la **cardinalité** : chaque combinaison de valeurs de tags crée une série temporelle distincte. Un tag `canal` à trois valeurs est sain ; un tag `idClient` ou `idCommande` crée une série par client, fait exploser la mémoire de l'application et le stockage de Prometheus. Les identifiants vont dans les journaux et les traces, jamais dans les tags de métriques.

Plutôt que d'appeler le registre à la main, on peut annoter une méthode. `@Timed` crée un timer, à condition d'avoir déclaré un bean `TimedAspect`. `@Observed` va plus loin en s'appuyant sur l'**Observation API**, l'abstraction commune à Micrometer et à Micrometer Tracing : une seule observation produit à la fois un timer et un span de trace.

```java
@Configuration
public class ConfigurationObservation {

    @Bean
    ObservedAspect observedAspect(ObservationRegistry registre) {
        return new ObservedAspect(registre);
    }
}

@Service
public class ServiceExpedition {

    private final TransporteurPort transporteur;
    private final ObservationRegistry observations;

    public ServiceExpedition(TransporteurPort transporteur, ObservationRegistry observations) {
        this.transporteur = transporteur;
        this.observations = observations;
    }

    @Observed(name = "boutique.expedition.preparation")
    public void preparer(long idCommande) {
        // contrôles et préparation du colis
    }

    public Optional<SuiviLivraison> suivreColis(String numeroColis, String mode) {
        return Observation.createNotStarted("boutique.expedition.suivi", observations)
                .lowCardinalityKeyValue("mode", mode)
                .highCardinalityKeyValue("colis", numeroColis)
                .observe(() -> transporteur.suivre(numeroColis));
    }
}
```

Les annotations reposent sur l'AOP du chapitre 6 et exigent le starter correspondant ; selon la version de Boot, une propriété peut aussi activer ces aspects sans déclarer le bean. Elles subissent le piège de l'auto-invocation. L'Observation API distingue explicitement les valeurs de faible cardinalité, qui deviennent des tags de métriques, et celles de forte cardinalité, qui ne vont que dans les spans.

## Les métriques fournies d'office, Prometheus et Grafana

Sans écrire une ligne, Boot instrumente l'essentiel. Les requêtes HTTP entrantes produisent le timer `http.server.requests`, avec les tags `method`, `uri` (le modèle de route, comme `/api/commandes/{id}`, jamais l'URL brute), `status`, `outcome` et `exception`. Les appels sortants faits avec un `RestClient` construit à partir du `RestClient.Builder` de Boot produisent `http.client.requests`. La JVM publie la mémoire par zone, les pauses du ramasse-miettes présentées dans le livre consacré à Java, les threads et le chargement des classes. HikariCP, présenté au chapitre 15, publie les connexions actives, inactives, en attente, et le temps d'acquisition. Les caches du chapitre 30 publient succès et échecs s'ils ont été déclarés auprès de Boot.

**Prometheus** est la base de séries temporelles la plus répandue dans l'écosystème Kubernetes. Il fonctionne en mode « pull » : il interroge périodiquement chaque instance. On ajoute la dépendance `io.micrometer:micrometer-registry-prometheus`, on expose l'endpoint `prometheus`, et l'on déclare la cible.

```yaml
# prometheus.yml
scrape_configs:
  - job_name: boutique
    metrics_path: /actuator/prometheus
    scrape_interval: 15s
    static_configs:
      - targets: ["boutique:8081"]
```

Dans le format Prometheus, les points deviennent des soulignés et les unités s'ajoutent au nom : `http.server.requests` devient `http_server_requests_seconds_count`, `_sum` et, si l'on active les histogrammes, `_bucket`. On ajoute à toutes les métriques un tag commun qui identifie l'application, avec la propriété `management.metrics.tags.application`, et l'on active les histogrammes de latence pour calculer des percentiles agrégés sur toutes les instances.

```yaml
management:
  metrics:
    tags:
      application: boutique
    distribution:
      percentiles-histogram:
        http.server.requests: true
```

**Grafana** se branche sur Prometheus et affiche des tableaux de bord écrits dans son langage de requête, PromQL ; des tableaux tout faits pour la JVM et Spring Boot existent et constituent un bon point de départ.

## Traçage distribué avec Micrometer Tracing et OpenTelemetry

Une commande lente peut l'être à cause de la base, du transporteur ou du réseau. La trace répond. **Micrometer Tracing** est la façade de traçage de l'écosystème, et **OpenTelemetry** le standard ouvert qui définit le format des traces, leur propagation et le protocole d'export OTLP. Le montage classique associe un pont entre Micrometer Tracing et OpenTelemetry et un exportateur OTLP vers un collecteur, puis vers un outil comme Tempo, Jaeger ou un service commercial. Spring Boot 4 regroupe ces dépendances dans un starter dédié, `spring-boot-starter-opentelemetry`, qui apporte le pont et l'export OTLP ; l'adresse du collecteur et les réglages d'export se définissent par des propriétés `management.*` décrites dans la documentation de référence. En Boot 3.x, on ajoutait à la main `micrometer-tracing-bridge-otel` et `opentelemetry-exporter-otlp`. Par défaut, seule une fraction des requêtes est échantillonnée, réglable avec `management.tracing.sampling.probability` ; en développement, on la passe à `1.0`.

Deux mécanismes rendent la trace utile. D'abord, Boot place l'identifiant de trace et de span dans le contexte de journalisation, si bien que chaque ligne de journal émise pendant une requête porte son `traceId` : depuis une ligne d'erreur, on retrouve la trace complète, et inversement. Ensuite, l'identifiant **se propage** d'un service à l'autre dans un en-tête HTTP, au format W3C Trace Context par défaut.

```
traceparent: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01
```

Les quatre champs sont la version, l'identifiant de trace sur 32 caractères hexadécimaux, l'identifiant du span parent, et les options, dont l'indicateur d'échantillonnage. Le `RestClient` construit à partir du builder de Boot ajoute cet en-tête aux appels sortants, et le serveur le lit à l'entrée. La trace peut même commencer dans le navigateur : le SDK web d'OpenTelemetry, ou Sentry configuré à cet effet, ajoute un `traceparent` aux appels `fetch`. Il faut alors autoriser cet en-tête dans la configuration CORS du chapitre 13, sans quoi la requête préliminaire échoue.

```typescript
import { WebTracerProvider } from "@opentelemetry/sdk-trace-web";
import { FetchInstrumentation } from "@opentelemetry/instrumentation-fetch";
import { registerInstrumentations } from "@opentelemetry/instrumentation";

const fournisseur = new WebTracerProvider();
fournisseur.register();

registerInstrumentations({
  instrumentations: [
    new FetchInstrumentation({
      // n'ajouter traceparent qu'aux appels vers l'API de la boutique
      propagateTraceHeaderCorsUrls: [/^https:\/\/api\.boutique\.exemple\//],
    }),
  ],
});
```

## Journaux structurés et tableau de bord minimal

Un journal en texte libre se lit bien dans un terminal, mais mal dans un outil d'agrégation. Depuis Spring Boot 3.4, Boot sait produire des **journaux structurés** en JSON, sans configuration Logback, dans des formats reconnus comme ECS ou Logstash. Chaque ligne devient un objet avec l'horodatage, le niveau, le logger, le message, les identifiants de trace et les valeurs du MDC.

```yaml
logging:
  structured:
    format:
      console: ecs
```

On garde souvent le format texte en local, par un profil, et le JSON en production, où un collecteur lit la sortie standard du conteneur.

Reste à décider quoi regarder. La méthode **RED**, pour Rate, Errors, Duration, suffit pour un service HTTP, complétée par la **saturation** des ressources critiques.

```
# Débit, en requêtes par seconde
sum(rate(http_server_requests_seconds_count{application="boutique"}[5m]))

# Taux d'erreurs serveur
sum(rate(http_server_requests_seconds_count{application="boutique", outcome="SERVER_ERROR"}[5m]))
  / sum(rate(http_server_requests_seconds_count{application="boutique"}[5m]))

# Latence au 95e percentile, toutes instances confondues
histogram_quantile(0.95,
  sum by (le) (rate(http_server_requests_seconds_bucket{application="boutique"}[5m])))

# Saturation du pool de connexions
max(hikaricp_connections_pending{application="boutique"})
sum(hikaricp_connections_active{application="boutique"}) / sum(hikaricp_connections_max{application="boutique"})
```

| Panneau | Pourquoi | Alerte typique |
| --- | --- | --- |
| Débit HTTP | repérer une chute ou un pic de trafic | chute brutale par rapport à la semaine précédente |
| Taux d'erreurs 5xx | première mesure de la santé ressentie | au-delà de 1 % pendant 5 minutes |
| Latence p95 et p99 par route | la moyenne masque les requêtes lentes | p95 au-delà de l'objectif fixé |
| Connexions en attente HikariCP | signe d'épuisement du pool, souvent lié à des transactions longues | supérieur à zéro de façon durable |
| Mémoire du tas et pauses GC | anticiper une fuite ou une JVM sous-dimensionnée | tas proche du maximum après collecte |
| Indicateurs métier | commandes passées, paiements refusés, outbox en attente | outbox qui croît sans redescendre |

On alerte sur ce que ressent l'utilisateur, les erreurs et la latence, et l'on garde les autres panneaux pour le diagnostic : une alerte qui sonne sans conséquence finit par être ignorée.

<aside class="key-takeaways">

L'observabilité repose sur trois signaux complémentaires : les journaux pour le détail, les métriques pour les tendances et les alertes, les traces pour suivre une requête à travers les services. Spring Boot Actuator expose des endpoints comme `health`, `info`, `metrics`, `prometheus`, `loggers`, `env`, `beans`, `mappings` et `conditions`, dont seul `health` est publié par défaut ; on les place sur un port de management séparé, protégé par sa propre chaîne de sécurité, et on ne les expose jamais tous publiquement. Les groupes liveness et readiness alimentent les sondes Kubernetes, et les dépendances externes n'entrent jamais dans la liveness. Micrometer fournit compteurs, jauges, timers et distribution summaries derrière une façade, avec des tags dont la cardinalité doit rester faible ; `@Timed`, `@Observed` et l'Observation API mesurent sans code répétitif, et Boot instrumente d'office HTTP, la JVM, HikariCP et les caches. Prometheus collecte, Grafana affiche, et Micrometer Tracing avec OpenTelemetry propage l'en-tête W3C `traceparent` du front jusqu'à la base tout en inscrivant l'identifiant de trace dans des journaux JSON structurés. Un tableau de bord minimal suit le débit, les erreurs, la latence et la saturation du pool.

</aside>
