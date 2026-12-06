---
book: "spring-boot"
number: 14
title: "Appeler d'autres services"
goal: "Appeler des API externes avec RestClient et les HTTP interfaces, avec timeouts et résilience."
part: "Construire une API web"
---

Une API de boutique ne vit pas seule. Pour afficher le suivi d'une livraison, elle interroge l'API du transporteur ; pour encaisser une commande, celle du prestataire de paiement ; pour calculer la TVA d'un client professionnel, un service de vérification des numéros d'entreprise. Côté front, appeler une API est un geste quotidien : `fetch` ou axios, un `await`, un `try`/`catch`, parfois un `AbortController` pour abandonner une requête trop lente. Côté serveur, le geste est le même, mais les enjeux changent : un service tiers lent ralentit toutes les requêtes de la boutique, une panne peut se propager en cascade, et chaque appel doit être tracé. Ce chapitre présente les clients HTTP de Spring, détaille `RestClient` et les clients déclaratifs, puis montre comment intégrer proprement un service externe : derrière un port, avec des délais, une stratégie de résilience, de la traçabilité et des tests.

## De fetch à RestClient : le panorama

Spring propose plusieurs clients HTTP, apparus à des époques différentes.

| Client | Style | Situation |
| --- | --- | --- |
| `RestTemplate` | synchrone, méthodes utilitaires comme `getForObject` | historique, en voie d'abandon au profit de `RestClient` |
| `WebClient` | réactif, API fluide, renvoie des `Mono` et des `Flux` | adapté aux applications WebFlux et au streaming |
| `RestClient` | synchrone, API fluide inspirée de `WebClient` | client recommandé pour Spring MVC depuis Spring Framework 6.1 |
| interfaces `@HttpExchange` | déclaratif, une interface annotée | s'appuie sur l'un des clients précédents |

`RestTemplate` a servi pendant plus de quinze ans et reste omniprésent dans le code existant. L'équipe Spring a annoncé son abandon progressif : la documentation de Spring Framework 7 recommande de migrer vers `RestClient`, et sa suppression est prévue pour une version majeure future. On le lit donc sans l'écrire. `WebClient` appartient au monde réactif que présentera le chapitre 31 ; l'utiliser dans une application Spring MVC en appelant `.block()` à chaque requête cumule les contraintes des deux modèles sans en tirer le bénéfice. Pour une application Spring MVC, le choix par défaut est `RestClient`.

La comparaison avec le front est immédiate. `RestClient` ressemble à une instance axios configurée avec `axios.create({ baseURL, headers, timeout })` ; les intercepteurs de requête existent dans les deux mondes ; la principale différence est que l'appel est **bloquant** : le thread attend la réponse, au lieu de rendre une promesse.

## RestClient en détail

Spring Boot auto-configure un `RestClient.Builder` déjà réglé : convertisseurs JSON utilisant le `ObjectMapper` de l'application, choix de la bibliothèque HTTP sous-jacente selon le classpath, instrumentation pour les métriques et les traces. Ce builder est déclaré avec une portée prototype, notion vue au chapitre 3 : chaque injection reçoit une nouvelle instance, qu'on peut personnaliser sans affecter les autres clients. On l'injecte donc plutôt que d'appeler `RestClient.create()`, qui produirait un client sans cette configuration.

```java
var client = builder
        .baseUrl("https://api.transporteur.exemple")
        .defaultHeader("X-Api-Key", cleApi)
        .defaultHeader(HttpHeaders.ACCEPT, MediaType.APPLICATION_JSON_VALUE)
        .build();
```

Un client construit est immuable et réutilisable par tous les threads : on le crée une fois, au démarrage, et non à chaque appel. Les requêtes s'écrivent ensuite de façon fluide.

```java
ColisApiDto colis = client.get()
        .uri("/v2/colis/{numero}", numeroColis)
        .retrieve()
        .body(ColisApiDto.class);

ResponseEntity<ColisApiDto> entite = client.get()
        .uri("/v2/colis/{numero}", numeroColis)
        .retrieve()
        .toEntity(ColisApiDto.class);

List<ColisApiDto> liste = client.get()
        .uri(uri -> uri.path("/v2/colis").queryParam("client", idClient).build())
        .retrieve()
        .body(new ParameterizedTypeReference<>() {});

ResponseEntity<Void> creation = client.post()
        .uri("/v2/enlevements")
        .contentType(MediaType.APPLICATION_JSON)
        .body(new DemandeEnlevementApiDto(adresse, dateSouhaitee))
        .retrieve()
        .toBodilessEntity();
```

`uri` accepte un gabarit dont les variables sont encodées correctement, ce qui évite de concaténer des chaînes ; `body` à l'émission sérialise un objet en JSON ; `retrieve` déclenche l'appel, puis `body` désérialise la réponse, `toEntity` renvoie aussi le statut et les en-têtes, et `toBodilessEntity` ignore le corps. Pour une liste, le type générique est perdu à l'exécution, comme le livre consacré à Java l'a expliqué à propos de l'effacement des types : `ParameterizedTypeReference` le préserve.

## Gérer les statuts et les erreurs

Contrairement à `fetch`, qui ne rejette sa promesse qu'en cas d'erreur réseau et laisse le code tester `response.ok`, `RestClient` lève une exception pour toute réponse 4xx ou 5xx, à la manière d'axios. La hiérarchie est utile à connaître.

- `RestClientResponseException` couvre toutes les réponses d'erreur et donne accès au statut, aux en-têtes et au corps avec `getResponseBodyAsString()`.
- Ses sous-classes `HttpClientErrorException` (4xx) et `HttpServerErrorException` (5xx) ont elles-mêmes des sous-classes par code, comme `HttpClientErrorException.NotFound`.
- `ResourceAccessException` signale une erreur d'entrée-sortie : connexion refusée, nom d'hôte introuvable, délai dépassé.

On peut remplacer ce comportement pour certains statuts avec `onStatus`, qui reçoit un prédicat et un gestionnaire.

```java
ColisApiDto colis = client.get()
        .uri("/v2/colis/{numero}", numeroColis)
        .retrieve()
        .onStatus(HttpStatusCode::is5xxServerError, (requete, reponse) -> {
            throw new TransporteurIndisponibleException("Erreur " + reponse.getStatusCode() + " du transporteur");
        })
        .body(ColisApiDto.class);
```

Le même réglage peut s'appliquer à tous les appels d'un client avec `defaultStatusHandler` sur le builder. Pour un contrôle total, `exchange` remet la réponse brute à une fonction qui décide de tout, statut compris ; les gestionnaires de statut ne s'appliquent alors plus. Si le service tiers renvoie des erreurs au format `ProblemDetail` du chapitre 11, on peut lire le corps de l'exception avec `getResponseBodyAs(ProblemDetail.class)`.

## Clients déclaratifs avec @HttpExchange

Côté front, on apprécie souvent les clients générés à partir d'un contrat, comme ceux du chapitre 12 : on appelle une fonction typée, sans écrire d'URL. Spring offre un équivalent avec les **interfaces de service HTTP** : on décrit l'API distante par une interface annotée, et Spring génère son implémentation sous la forme d'un proxy, selon le mécanisme du chapitre 6.

```java
@HttpExchange("/v2/colis")
public interface ApiTransporteur {

    @GetExchange("/{numero}")
    ColisApiDto suivre(@PathVariable String numero);

    @PostExchange("/{numero}/instructions")
    void donnerInstruction(@PathVariable String numero, @RequestBody InstructionApiDto instruction);
}
```

Les annotations de paramètres sont celles des contrôleurs : `@PathVariable`, `@RequestParam`, `@RequestHeader`, `@RequestBody`. Avant Spring Framework 7, on créait le proxy à la main à partir d'un `RestClient`.

```java
@Bean
ApiTransporteur apiTransporteur(RestClient.Builder builder) {
    var client = builder.baseUrl("https://api.transporteur.exemple").build();
    var fabrique = HttpServiceProxyFactory.builderFor(RestClientAdapter.create(client)).build();
    return fabrique.createClient(ApiTransporteur.class);
}
```

Spring Framework 7 simplifie cet enregistrement : l'annotation `@ImportHttpServices`, posée sur une classe de configuration, déclare des interfaces regroupées par service distant, et chaque proxy devient un bean injectable par son type. Spring Boot 4 permet de régler par propriétés la configuration de chaque groupe, comme l'URL de base ; on se reportera à la documentation de référence pour les noms exacts. L'interface est plus concise qu'un adapter écrit avec `RestClient`, mais elle reste un détail technique : elle décrit l'API du fournisseur, avec ses DTO, et ne remplace pas le port métier décrit ci-dessous.

## Un adapter sortant derrière un port

Un service externe est un exemple typique d'**adapter sortant** de l'architecture ports et adapters, que détaillera le chapitre 22. Le domaine définit le besoin dans ses propres termes, le port, sans rien savoir de HTTP ni du format du transporteur.

```java
public interface TransporteurPort {

    Optional<SuiviLivraison> suivre(String numeroColis);
}

public record SuiviLivraison(String numeroColis, StatutLivraison statut, Instant misAJourLe, LocalDate livraisonPrevue) {}

public enum StatutLivraison { PRISE_EN_CHARGE, EN_TRANSIT, EN_LIVRAISON, LIVREE, INCONNU }

public class TransporteurIndisponibleException extends RuntimeException {

    public TransporteurIndisponibleException(String message) {
        super(message);
    }

    public TransporteurIndisponibleException(String message, Throwable cause) {
        super(message, cause);
    }
}
```

L'adapter implémente ce port avec `RestClient`, convertit les DTO du transporteur, en anglais et avec ses propres codes, vers le modèle du domaine, et traduit les erreurs techniques en exceptions du domaine.

```java
public record ColisApiDto(String trackingNumber, String status, OffsetDateTime lastUpdate, LocalDate estimatedDelivery) {}

public class TransporteurHttpAdapter implements TransporteurPort {

    private static final Logger log = LoggerFactory.getLogger(TransporteurHttpAdapter.class);

    private final RestClient client;

    public TransporteurHttpAdapter(RestClient client) {
        this.client = client;
    }

    @Override
    public Optional<SuiviLivraison> suivre(String numeroColis) {
        try {
            ColisApiDto dto = client.get()
                    .uri("/v2/colis/{numero}", numeroColis)
                    .retrieve()
                    .body(ColisApiDto.class);
            return Optional.ofNullable(dto).map(TransporteurHttpAdapter::versDomaine);
        } catch (HttpClientErrorException.NotFound e) {
            return Optional.empty();
        } catch (HttpServerErrorException e) {
            log.warn("Réponse {} du transporteur pour le colis {}", e.getStatusCode(), numeroColis);
            throw new TransporteurIndisponibleException("Transporteur en erreur", e);
        } catch (ResourceAccessException e) {
            throw new TransporteurIndisponibleException("Transporteur injoignable", e);
        }
    }

    private static SuiviLivraison versDomaine(ColisApiDto dto) {
        return new SuiviLivraison(dto.trackingNumber(), statut(dto.status()),
                dto.lastUpdate().toInstant(), dto.estimatedDelivery());
    }

    private static StatutLivraison statut(String code) {
        return switch (code) {
            case "PICKED_UP" -> StatutLivraison.PRISE_EN_CHARGE;
            case "IN_TRANSIT" -> StatutLivraison.EN_TRANSIT;
            case "OUT_FOR_DELIVERY" -> StatutLivraison.EN_LIVRAISON;
            case "DELIVERED" -> StatutLivraison.LIVREE;
            default -> StatutLivraison.INCONNU;
        };
    }
}
```

Seules les erreurs 5xx et les erreurs réseau deviennent une indisponibilité du transporteur, susceptible d'être temporaire. Les autres réponses 4xx signalent une requête mal construite par la boutique elle-même : elles remontent telles quelles et finissent en 500 journalisé, car aucune nouvelle tentative ne les corrigerait. La branche `default` est délibérée : si le transporteur ajoute un statut, la boutique continue de fonctionner. C'est la règle de robustesse du chapitre 13 vue du côté client. Le service métier reçoit un `TransporteurPort` par injection et ignore tout du transporteur ; en changer revient à écrire un autre adapter. Le gestionnaire d'erreurs du chapitre 11 peut traduire `TransporteurIndisponibleException` en 503, plutôt qu'en 500 générique.

## Toujours fixer des délais

Le réglage le plus important d'un client HTTP est le plus souvent oublié. Sans délai, un appel vers un service qui ne répond plus peut attendre très longtemps ; chaque requête de la boutique qui en dépend occupe alors un thread, et quand tous sont occupés, l'application entière cesse de répondre alors qu'elle n'a elle-même aucun problème. Côté front, on connaît le symptôme d'un spinner éternel ; côté serveur, c'est une panne en cascade. On distingue deux délais : le **délai de connexion**, temps maximal pour établir la connexion TCP et TLS, généralement court (une à deux secondes), et le **délai de lecture**, temps maximal d'attente de la réponse, à choisir selon le service.

L'adapter est déclaré dans une classe de configuration qui construit son client, avec des valeurs lues dans la configuration du chapitre 5.

```yaml
boutique:
  transporteur:
    url-base: https://api.transporteur.exemple
    cle-api: ${TRANSPORTEUR_CLE_API}
    delai-connexion: 2s
    delai-lecture: 5s
```

```java
@ConfigurationProperties(prefix = "boutique.transporteur")
public record ProprietesTransporteur(String urlBase, String cleApi, Duration delaiConnexion, Duration delaiLecture) {}

@Configuration
@EnableConfigurationProperties(ProprietesTransporteur.class)
public class ConfigurationTransporteur {

    @Bean
    TransporteurPort transporteur(RestClient.Builder builder, ProprietesTransporteur proprietes) {
        var httpClient = HttpClient.newBuilder()
                .connectTimeout(proprietes.delaiConnexion())
                .build();
        var fabrique = new JdkClientHttpRequestFactory(httpClient);
        fabrique.setReadTimeout(proprietes.delaiLecture());

        var client = builder
                .baseUrl(proprietes.urlBase())
                .defaultHeader("X-Api-Key", proprietes.cleApi())
                .requestFactory(fabrique)
                .requestInterceptor(new PropagationCorrelation())
                .build();
        return new TransporteurHttpAdapter(client);
    }
}
```

Ici, la fabrique de requêtes s'appuie sur le client HTTP intégré au JDK, dont le délai de connexion se règle sur le `HttpClient` et le délai de lecture sur la fabrique. Spring Boot sait aussi fixer ces délais globalement, pour tous les clients construits à partir du builder auto-configuré, par des propriétés dont les noms ont évolué entre Spring Boot 3 et 4 : la documentation de la version utilisée fait foi. L'essentiel est de ne jamais laisser les valeurs par défaut, qui sont souvent infinies.

## Résilience : nouvelles tentatives et disjoncteur

Un appel qui échoue de façon transitoire, par exemple un 503 ou une connexion interrompue, réussit souvent à la tentative suivante. Une **nouvelle tentative** n'est toutefois sûre que pour une opération **idempotente** : relire un suivi de colis peut se répéter sans risque, mais répéter un paiement dont la réponse s'est perdue risque de débiter deux fois le client, sauf si l'API fournit une clé d'idempotence. On espace les tentatives avec un **backoff** exponentiel, assorti d'une part aléatoire, pour ne pas assaillir un service déjà en difficulté, et on limite leur nombre : trois nouvelles tentatives avec un délai de lecture de cinq secondes, c'est déjà jusqu'à vingt secondes d'attente pour l'utilisateur.

Spring Framework 7 a intégré au cœur du framework des fonctions de résilience qui relevaient auparavant du projet séparé Spring Retry : l'annotation `@Retryable` pour les nouvelles tentatives et `@ConcurrencyLimit` pour limiter le nombre d'appels simultanés, à activer sur une classe de configuration comme l'explique la documentation de référence.

```java
@Override
@Retryable(includes = TransporteurIndisponibleException.class, maxRetries = 2, delay = 200, multiplier = 2)
public Optional<SuiviLivraison> suivre(String numeroColis) {
    // même corps que précédemment
}
```

Ces annotations reposent sur des proxies : les limites du chapitre 6 s'appliquent, à commencer par l'auto-invocation. Pour une description plus fine, `RetryTemplate` offre une forme programmatique.

Le **disjoncteur** (circuit breaker) va plus loin : après un certain taux d'échecs, il « s'ouvre » et fait échouer immédiatement les appels suivants pendant un temps, sans même contacter le service, puis laisse passer quelques appels d'essai pour vérifier son rétablissement. La boutique peut alors afficher « suivi momentanément indisponible » instantanément, au lieu de faire attendre chaque utilisateur. La bibliothèque de référence dans l'écosystème Spring est **Resilience4j**, qui fournit disjoncteur, nouvelles tentatives, limitation de débit et cloisonnement, configurables par propriétés et applicables par annotations comme `@CircuitBreaker(name = "transporteur", fallbackMethod = "...")`. Spring Cloud Circuit Breaker propose une abstraction au-dessus d'elle.

## Propagation, observabilité et threads virtuels

Un appel sortant transporte souvent un contexte. L'**identifiant de corrélation** du chapitre 11 doit suivre la requête jusqu'au service appelé, pour retrouver un même parcours dans les journaux des deux systèmes. Un intercepteur s'en charge, à la manière d'un intercepteur axios.

```java
public class PropagationCorrelation implements ClientHttpRequestInterceptor {

    @Override
    public ClientHttpResponse intercept(HttpRequest requete, byte[] corps, ClientHttpRequestExecution execution)
            throws IOException {
        String id = MDC.get("correlationId");
        if (id != null) {
            requete.getHeaders().set("X-Correlation-Id", id);
        }
        return execution.execute(requete, corps);
    }
}
```

L'authentification se propage de la même façon : clé d'API par en-tête par défaut, ou jeton OAuth2 obtenu par l'application elle-même, que le chapitre 25 montrera. On évite en revanche de relayer tel quel le jeton de l'utilisateur vers un service tiers qui n'en est pas le destinataire.

Le builder auto-configuré est instrumenté par Micrometer : chaque appel produit une métrique de durée étiquetée par hôte, méthode et statut, et, si le traçage est activé, l'en-tête de trace standard est ajouté automatiquement, ce qui rend souvent l'intercepteur précédent superflu. Le chapitre 33 détaillera ces métriques. C'est une raison supplémentaire de partir du builder injecté.

Enfin, un appel `RestClient` bloque le thread qui l'exécute. Avec les threads de plateforme classiques, un serveur dispose de quelques centaines de threads, et des appels sortants lents peuvent les épuiser. Les **threads virtuels** de Java 21, présentés au chapitre 22 du livre consacré à Java, rendent le blocage peu coûteux : un thread virtuel bloqué libère son thread porteur. Spring Boot les active avec la propriété `spring.threads.virtual.enabled`, et le code synchrone de `RestClient` garde alors sa simplicité tout en tenant la charge. Les threads virtuels ne dispensent pas des délais : ils évitent l'épuisement des threads, pas l'attente de l'utilisateur.

## Tester les appels sortants

On ne teste pas un adapter en appelant le vrai transporteur : le test serait lent, instable et dépendant d'un compte. `MockRestServiceServer`, fourni par Spring, remplace la couche HTTP d'un client par un serveur simulé qui vérifie les requêtes et renvoie des réponses préparées.

```java
class TransporteurHttpAdapterTest {

    private MockRestServiceServer serveur;
    private TransporteurHttpAdapter adapter;

    @BeforeEach
    void preparer() {
        var builder = RestClient.builder().baseUrl("https://api.transporteur.exemple");
        serveur = MockRestServiceServer.bindTo(builder).build();
        adapter = new TransporteurHttpAdapter(builder.build());
    }

    @Test
    void convertitLeSuiviDuTransporteur() {
        serveur.expect(requestTo("https://api.transporteur.exemple/v2/colis/XY123"))
                .andExpect(method(HttpMethod.GET))
                .andRespond(withSuccess("""
                        {"trackingNumber": "XY123", "status": "OUT_FOR_DELIVERY",
                         "lastUpdate": "2026-03-01T08:30:00+01:00", "estimatedDelivery": "2026-03-01"}
                        """, MediaType.APPLICATION_JSON));

        var suivi = adapter.suivre("XY123");

        assertThat(suivi).hasValueSatisfying(s -> assertThat(s.statut()).isEqualTo(StatutLivraison.EN_LIVRAISON));
        serveur.verify();
    }

    @Test
    void renvoieVideSiLeColisEstInconnu() {
        serveur.expect(requestTo("https://api.transporteur.exemple/v2/colis/INCONNU"))
                .andRespond(withResourceNotFound());

        assertThat(adapter.suivre("INCONNU")).isEmpty();
    }

    @Test
    void traduitUneErreurServeur() {
        serveur.expect(requestTo("https://api.transporteur.exemple/v2/colis/XY123"))
                .andRespond(withServerError());

        assertThatThrownBy(() -> adapter.suivre("XY123"))
                .isInstanceOf(TransporteurIndisponibleException.class);
    }
}
```

Ce test n'a besoin d'aucun contexte Spring, grâce à un adapter qui reçoit son client par constructeur. Pour tester aussi les délais, les en-têtes réels et le comportement réseau, on préfère **WireMock**, un vrai serveur HTTP local qu'on programme pour répondre lentement, couper la connexion ou renvoyer des erreurs ; c'est l'équivalent serveur de MSW côté front. Le chapitre 32 replacera ces deux approches dans une stratégie de tests complète.

<aside class="key-takeaways">

Spring propose `RestTemplate`, historique et en voie d'abandon, `WebClient`, réservé au monde réactif, et `RestClient`, le client synchrone recommandé avec une API fluide proche d'axios. On construit chaque client une fois à partir du `RestClient.Builder` auto-configuré, qui apporte la sérialisation JSON et l'instrumentation, puis on enchaîne `uri`, `retrieve` et `body` ou `toEntity` ; les réponses 4xx et 5xx lèvent des `RestClientResponseException`, les erreurs réseau des `ResourceAccessException`, et `onStatus` permet de personnaliser ce comportement. Les interfaces `@HttpExchange` offrent un client déclaratif, dont Spring Framework 7 simplifie l'enregistrement. Un service externe s'intègre comme un adapter sortant qui implémente un port du domaine, convertit les DTO externes et traduit les erreurs techniques en exceptions métier. On fixe toujours un délai de connexion et un délai de lecture, on ne retente que les opérations idempotentes avec un backoff, avec `@Retryable` de Spring Framework 7 ou Resilience4j qui ajoute le disjoncteur. On propage l'identifiant de corrélation, on profite des métriques du builder instrumenté, on s'appuie sur les threads virtuels pour les appels bloquants, et on teste l'adapter avec `MockRestServiceServer` ou WireMock.

</aside>
