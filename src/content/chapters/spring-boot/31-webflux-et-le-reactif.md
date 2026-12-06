---
book: "spring-boot"
number: 31
title: "WebFlux et le réactif"
goal: "Comprendre la programmation réactive avec WebFlux, quand elle vaut le coup et pourquoi souvent non."
part: "Au-delà du CRUD"
---

Pour qui vient du front, la programmation réactive n'a rien d'exotique. RxJS et ses Observables ont longtemps structuré les applications Angular, et l'idée de composer des flux asynchrones avec `map`, `mergeMap` ou `catchError` est familière. Spring propose la même approche côté serveur avec **Spring WebFlux**, bâti sur la bibliothèque **Project Reactor**. Pendant des années, c'était le seul moyen de servir un très grand nombre de connexions simultanées avec peu de threads. L'arrivée des threads virtuels a changé la donne : la plupart des applications obtiennent désormais la même capacité avec du code impératif ordinaire. Ce chapitre explique pourquoi le réactif existe, présente Reactor en le comparant étroitement à RxJS, montre WebFlux, `WebClient` et l'accès aux données réactif, détaille les règles qui rendent ce modèle exigeant, puis aide à décider quand il reste pertinent.

## Pourquoi le réactif existe

Le modèle classique de Spring MVC associe un thread à chaque requête : le thread lit la requête, interroge la base, appelle le transporteur, attend les réponses, puis écrit le résultat. Pendant les attentes, il ne fait rien, mais il reste occupé. Avec des threads de plateforme, coûteux en mémoire et limités à quelques centaines par serveur, une application qui attend beaucoup le réseau atteint vite son plafond : les requêtes suivantes patientent dans une file, même si le processeur est inactif.

Node a résolu ce problème autrement : un seul thread, une boucle d'événements, et des entrées-sorties non bloquantes. Le thread n'attend jamais ; il enregistre un callback et passe à la suite. Le modèle réactif transpose cette idée en Java : un petit nombre de threads, souvent un par cœur, traite toutes les requêtes, à condition qu'aucun code ne bloque. Le prix est un style de programmation différent, où l'on décrit une chaîne de transformations au lieu d'écrire des instructions séquentielles, exactement comme on enchaîne des promesses ou des opérateurs RxJS.

Les **threads virtuels** de Java 21, présentés au chapitre 22 du livre consacré à Java, attaquent le même problème par l'autre bout : ils rendent le blocage presque gratuit. Un thread virtuel qui attend une réponse réseau libère son thread porteur, et l'on peut en créer des centaines de milliers. Le code reste impératif, lisible et débogable, tout en tenant une charge comparable. C'est la toile de fond de tout ce chapitre.

## Mono et Flux : paresse et abonnement

Reactor définit deux types. Un `Mono<T>` produit au plus une valeur, puis se termine, ou échoue : c'est l'équivalent d'une promesse. Un `Flux<T>` produit de zéro à une infinité de valeurs : c'est l'équivalent d'un Observable. Tous deux implémentent l'interface `Publisher` de la spécification Reactive Streams, partagée par plusieurs bibliothèques Java.

Point capital, et différence majeure avec une promesse : un `Mono` ou un `Flux` est **paresseux**. Le construire ne déclenche rien ; seul l'**abonnement** lance le travail, comme un Observable RxJS froid.

```java
Mono<Produit> produit = produitRepository.findById(42L); // aucune requête SQL n'est encore partie
produit.subscribe(p -> log.info("Reçu {}", p));     // la requête part maintenant
```

Dans une application WebFlux, on n'appelle presque jamais `subscribe` soi-même : le contrôleur renvoie le `Mono` ou le `Flux`, et c'est le framework qui s'abonne et écrit le résultat dans la réponse. Cette paresse produit un bug classique : une méthode qui appelle `produitRepository.save(produit)` sans renvoyer ni composer le résultat n'enregistre rien, car personne ne s'abonne. Toute opération doit faire partie de la chaîne renvoyée.

## Les opérateurs, de RxJS à Reactor

Les opérateurs de Reactor portent souvent le même nom que ceux de RxJS, mais s'enchaînent par des appels de méthode au lieu de `pipe`.

| RxJS | Reactor | Rôle |
| --- | --- | --- |
| `of(x)`, `from(promesse)` | `Mono.just(x)`, `Mono.fromFuture(futur)` | créer un flux |
| `map`, `filter` | `map`, `filter` | transformer, filtrer de façon synchrone |
| `mergeMap` | `flatMap` | enchaîner un appel asynchrone, en parallèle, sans garantie d'ordre |
| `concatMap` | `concatMap` | enchaîner un appel asynchrone en préservant l'ordre |
| `switchMap` | `switchMap` | ne garder que le dernier flux interne |
| `forkJoin`, `zip` | `Mono.zip`, `Flux.zip` | combiner plusieurs résultats |
| `catchError` | `onErrorResume`, `onErrorReturn` | remplacer une erreur par une valeur ou un autre flux |
| `retry` | `retry`, `retryWhen` | réessayer en cas d'erreur |
| `timeout` | `timeout` | échouer si rien n'arrive à temps |
| `tap` | `doOnNext`, `doOnError` | effet de bord sans modifier le flux |

Voici le résumé d'une commande pour l'espace client : on charge la commande, puis, en parallèle, le suivi du colis auprès du transporteur et le solde de points de fidélité auprès d'un autre service.

```java
public record Commande(@Id Long id, long idClient, String numeroColis, BigDecimal montantTotal) {}

public record SuiviColis(String numeroColis, String statut) {

    static SuiviColis indisponible(String numeroColis) {
        return new SuiviColis(numeroColis, "INDISPONIBLE");
    }
}

public record ResumeCommande(Commande commande, SuiviColis suivi, int pointsFidelite) {}

@Service
public class ServiceResumeCommande {

    private final CommandeReactiveRepository commandeRepository;
    private final WebClient transporteur;
    private final WebClient fidelite;

    public ServiceResumeCommande(CommandeReactiveRepository commandeRepository,
                                 WebClient.Builder builder, ProprietesServices proprietes) {
        this.commandeRepository = commandeRepository;
        this.transporteur = builder.clone().baseUrl(proprietes.urlTransporteur()).build();
        this.fidelite = builder.clone().baseUrl(proprietes.urlFidelite()).build();
    }

    public Mono<ResumeCommande> resume(long idCommande) {
        return commandeRepository.findById(idCommande)
                .switchIfEmpty(Mono.error(() -> new CommandeIntrouvableException(idCommande)))
                .flatMap(commande -> Mono.zip(suivre(commande.numeroColis()), points(commande.idClient()))
                        .map(resultats -> new ResumeCommande(commande, resultats.getT1(), resultats.getT2())));
    }

    private Mono<SuiviColis> suivre(String numeroColis) {
        return transporteur.get()
                .uri("/v2/colis/{numero}", numeroColis)
                .retrieve()
                .bodyToMono(SuiviColis.class)
                .timeout(Duration.ofSeconds(2))
                .retryWhen(Retry.backoff(2, Duration.ofMillis(200)))
                .onErrorResume(erreur -> Mono.just(SuiviColis.indisponible(numeroColis)));
    }

    private Mono<Integer> points(long idClient) {
        return fidelite.get()
                .uri("/clients/{id}/points", idClient)
                .retrieve()
                .bodyToMono(Integer.class)
                .onErrorReturn(0);
    }
}

@ConfigurationProperties(prefix = "boutique.services")
public record ProprietesServices(String urlTransporteur, String urlFidelite) {}
```

L'équivalent RxJS montre la proximité des deux mondes.

```typescript
const resume$ = chargerCommande(idCommande).pipe(
  mergeMap((commande) =>
    forkJoin([
      suivre(commande.numeroColis).pipe(
        timeout(2000),
        retry({ count: 2, delay: 200 }),
        catchError(() => of(indisponible(commande.numeroColis))),
      ),
      points(commande.idClient).pipe(catchError(() => of(0))),
    ]).pipe(map(([suivi, pointsFidelite]) => ({ commande, suivi, pointsFidelite }))),
  ),
);
```

Deux subtilités méritent l'attention. `Mono.zip` se termine **vide** si l'un des `Mono` est vide, sans erreur : le résumé disparaîtrait silencieusement si le service de fidélité renvoyait une réponse sans corps. Et l'ordre des opérateurs compte : `timeout` placé avant `retryWhen` limite chaque tentative, placé après il limite l'ensemble. Le `retryWhen` réabonne la chaîne amont, ce qui relance l'appel HTTP, précisément grâce à la paresse.

## La contre-pression

Reactive Streams ajoute une notion absente des Observables RxJS : la **contre-pression** (backpressure). L'abonné indique combien d'éléments il est prêt à recevoir, par une demande, et le producteur n'en envoie pas davantage. Un export de toutes les commandes vers un client lent ne remplit donc pas la mémoire du serveur : la lecture en base avance au rythme où la réponse est écrite sur le réseau.

```java
@GetMapping(path = "/api/admin/commandes/export", produces = MediaType.APPLICATION_NDJSON_VALUE)
public Flux<Commande> exporter() {
    return commandeRepository.findAll().limitRate(500);
}
```

`limitRate` demande les éléments par lots de cinq cents. Quand le producteur ne peut pas ralentir, comme une source d'événements extérieure, des opérateurs comme `onBackpressureBuffer` ou `onBackpressureDrop` décident de ce qu'on fait du surplus : le mettre en tampon jusqu'à une limite, ou l'abandonner. Côté RxJS, ce choix est implicite ; côté Reactor, il est explicite, et c'est l'un des atouts du modèle pour les flux de données.

## Spring WebFlux : contrôleurs et routes fonctionnelles

Spring WebFlux est le pendant réactif de Spring MVC. Avec le starter WebFlux, Spring Boot démarre par défaut un serveur **Netty**, non bloquant, dont quelques threads de boucle d'événements traitent toutes les connexions. Les contrôleurs annotés s'écrivent presque comme au chapitre 8 ; seuls les types de retour changent.

```java
public interface ProduitReactiveRepository extends ReactiveCrudRepository<Produit, Long> {

    Flux<Produit> findByStockLessThan(int seuil);
}

@Table("produit")
public record Produit(@Id Long id, String reference, String nom, BigDecimal prix, int stock) {}

@RestController
@RequestMapping("/api/produits")
public class ControleurProduits {

    private final ProduitReactiveRepository repository;

    public ControleurProduits(ProduitReactiveRepository repository) {
        this.repository = repository;
    }

    @GetMapping("/{id}")
    public Mono<ResponseEntity<Produit>> detail(@PathVariable long id) {
        return repository.findById(id)
                .map(ResponseEntity::ok)
                .defaultIfEmpty(ResponseEntity.notFound().build());
    }

    @GetMapping("/stock-faible")
    public Flux<Produit> stockFaible(@RequestParam(defaultValue = "5") int seuil) {
        return repository.findByStockLessThan(seuil);
    }
}
```

La validation, la gestion des erreurs avec `@RestControllerAdvice` et la sérialisation JSON fonctionnent de la même façon. WebFlux propose aussi un style **fonctionnel**, où les routes sont déclarées comme des fonctions plutôt que par annotations, à la manière d'un routeur Express.

```java
@Configuration
public class RoutesCatalogue {

    @Bean
    RouterFunction<ServerResponse> routesProduits(ProduitReactiveRepository repository) {
        return RouterFunctions.route()
                .GET("/api/v2/produits/{id}", requete -> repository.findById(Long.parseLong(requete.pathVariable("id")))
                        .flatMap(produit -> ServerResponse.ok().bodyValue(produit))
                        .switchIfEmpty(ServerResponse.notFound().build()))
                .build();
    }
}
```

Les deux styles coexistent ; le style annoté reste le plus répandu. On notera qu'une application est soit Spring MVC, soit WebFlux : si les deux starters sont présents, Spring Boot choisit Spring MVC.

## WebClient et accès aux données réactif

`WebClient` est le client HTTP réactif, celui que le chapitre 14 a écarté pour une application Spring MVC. Son API fluide ressemble à celle de `RestClient`, mais renvoie des `Mono` et des `Flux`, comme dans l'exemple du résumé de commande. On l'injecte via le `WebClient.Builder` auto-configuré, qu'on clone pour chaque service. Il est utilisable depuis Spring MVC, ce qui reste pertinent dans un cas précis : consommer un flux, par exemple des Server-Sent Events émis par un autre service. Pour de simples appels requête et réponse dans une application MVC, `RestClient` avec des threads virtuels est plus simple.

L'accès aux données est le point dur. JDBC est bloquant par nature, et JPA aussi : utiliser un repository Spring Data JPA dans WebFlux bloquerait la boucle d'événements. L'alternative réactive est **R2DBC**, une spécification de pilotes non bloquants pour les bases relationnelles, avec Spring Data R2DBC au-dessus. On y retrouve `ReactiveCrudRepository`, les méthodes dérivées du nom et `@Query`, mais **pas d'ORM complet** : pas de relations gérées, pas de chargement paresseux, pas de dirty checking, pas de cache de premier niveau. Une commande et ses lignes se chargent par deux requêtes, assemblées à la main. Il n'existe pas de JPA réactif standard ; Hibernate Reactive propose une approche réactive de son côté, en dehors de l'écosystème Spring Data. Les transactions fonctionnent avec `@Transactional` sur des méthodes qui renvoient un `Mono` ou un `Flux`, en s'appuyant sur le contexte de Reactor plutôt que sur le thread. Les migrations du chapitre 20, elles, continuent de passer par JDBC. Tout l'acquis des chapitres 16 à 18 est donc à reconsidérer : c'est souvent le premier argument contre WebFlux dans une application de gestion.

## Ne jamais bloquer, et le contexte

La règle d'or de WebFlux est de **ne jamais bloquer un thread de la boucle d'événements**. Ces threads, nommés `reactor-http-nio-...` avec Netty, sont en petit nombre : si l'un d'eux attend une requête JDBC, un appel `RestClient`, un `Thread.sleep` ou un fichier, toutes les connexions qu'il sert sont gelées. C'est l'équivalent exact d'un calcul synchrone qui fige un serveur Node. Quand un appel bloquant est inévitable, par exemple une bibliothèque de génération de PDF, on le déporte sur un ordonnanceur prévu pour cela.

```java
public Mono<byte[]> facture(long idCommande) {
    return Mono.fromCallable(() -> moteurPdf.facture(idCommande))
            .subscribeOn(Schedulers.boundedElastic());
}
```

`Schedulers.boundedElastic()` fournit un pool borné destiné au code bloquant. L'outil **BlockHound**, installé en développement ou en test, détecte les appels bloquants exécutés sur des threads non bloquants et lève une erreur, ce qui débusque les erreurs avant la production. L'appel `block()`, qui attend le résultat d'un `Mono`, relève de la même règle : on ne l'utilise jamais dans un chemin réactif.

Le changement de modèle touche aussi le **contexte**. Un même traitement passe d'un thread à l'autre au fil des opérateurs : les `ThreadLocal` sur lesquels reposent le MDC des journaux, la transaction ou la sécurité de Spring MVC ne fonctionnent plus. Reactor fournit à la place un **Context**, une table immuable attachée à l'abonnement, qui remonte la chaîne depuis l'abonné.

```java
public Mono<ResumeCommande> resumeTrace(long idCommande, String idCorrelation) {
    return Mono.deferContextual(contexte -> {
                log.info("[{}] Résumé de la commande {}", contexte.getOrDefault("idCorrelation", "inconnu"), idCommande);
                return resume(idCommande);
            })
            .contextWrite(Context.of("idCorrelation", idCorrelation));
}
```

Spring Security réactif lit l'utilisateur avec `ReactiveSecurityContextHolder.getContext()`, qui renvoie un `Mono`, et la propagation automatique vers le MDC passe par la bibliothèque de propagation de contexte de Micrometer, que Reactor sait exploiter.

## Streaming, débogage et lisibilité

WebFlux brille quand les données sont naturellement des flux. Un contrôleur peut renvoyer un `Flux` de Server-Sent Events, que le navigateur reçoit avec `EventSource`, sans le registre d'émetteurs qu'exigeait `SseEmitter` au chapitre 29.

```java
@Component
public class DiffusionStocks {

    private final Sinks.Many<StockModifie> puits = Sinks.many().multicast().directBestEffort();

    public synchronized void publier(StockModifie evenement) {
        puits.tryEmitNext(evenement);
    }

    public Flux<StockModifie> flux() {
        return puits.asFlux();
    }
}

@GetMapping(path = "/api/stocks/flux", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
public Flux<ServerSentEvent<StockModifie>> fluxStocks() {
    return diffusion.flux()
            .map(stock -> ServerSentEvent.builder(stock).event("stock").build());
}
```

Le `Sinks.Many` est un point d'entrée où l'on pousse des valeurs, vu comme un `Flux` par les abonnés, à la manière d'un `Subject` RxJS ; la méthode `publier` est synchronisée, car un puits n'accepte pas d'émissions concurrentes. Les autres cas favorables sont les passerelles qui relaient de nombreux appels lents, les flux continus de données, et les applications qui gèrent un très grand nombre de connexions longues.

Le revers est la **lisibilité** et le **débogage**. Une trace d'exception réactive montre surtout les rouages de Reactor, et rarement la ligne du code métier qui a assemblé la chaîne. L'opérateur `checkpoint("résumé commande")` ajoute un repère dans les traces, `log()` affiche les signaux qui traversent un point de la chaîne, et l'agent de débogage de Reactor enrichit les traces à moindre coût. Pas à pas, le débogueur saute d'un lambda à l'autre. Une logique conditionnelle, une boucle ou une gestion d'erreur fine deviennent des compositions d'opérateurs que toute l'équipe doit savoir lire. En Kotlin, les coroutines, que WebFlux accepte directement avec des fonctions `suspend`, rendent un code réactif aussi séquentiel en apparence qu'un `async` et `await` en TypeScript.

## Choisir : Spring MVC avec threads virtuels ou WebFlux

Avec la propriété `spring.threads.virtual.enabled`, une application Spring MVC traite chaque requête sur un thread virtuel : l'attente d'une réponse SQL ou HTTP ne coûte presque plus rien, et l'argument historique du réactif, la capacité à servir beaucoup de requêtes concurrentes avec peu de threads, s'affaiblit nettement.

| Critère | Spring MVC avec threads virtuels | Spring WebFlux |
| --- | --- | --- |
| Style de code | impératif, séquentiel | composition d'opérateurs |
| Accès aux données | JDBC, JPA, Spring Data JPA | R2DBC, sans ORM complet |
| Bibliothèques | tout l'écosystème Java, bloquant compris | uniquement des bibliothèques non bloquantes, ou isolées |
| Débogage et traces | habituels | plus difficiles |
| Contexte | `ThreadLocal`, transactions et sécurité classiques | Context de Reactor, API réactives dédiées |
| Contre-pression | absente | native |
| Streaming et connexions longues massives | possible mais moins naturel | point fort |
| Courbe d'apprentissage pour l'équipe | faible | élevée |

WebFlux reste pertinent pour une passerelle d'API, un service de streaming, une application qui agrège de nombreux appels avec une gestion fine des délais et des replis, ou une équipe déjà à l'aise avec le réactif. Spring MVC peut d'ailleurs renvoyer des `Flux` et utiliser `WebClient` ponctuellement, ce qui couvre bien des besoins de streaming sans tout convertir.

Pour une application de gestion classique comme la boutique, avec ses entités JPA, ses transactions, ses formulaires et ses API REST, **Spring MVC avec les threads virtuels suffit dans la grande majorité des cas**. Il garde un code simple, l'accès à tout l'écosystème présenté dans ce livre, et une capacité de montée en charge qui, autrefois, justifiait seule le passage au réactif.

<aside class="key-takeaways">

Le réactif est né pour servir beaucoup de connexions avec peu de threads, en évitant tout blocage, comme la boucle d'événements de Node. Project Reactor fournit `Mono`, pour zéro ou une valeur, et `Flux`, pour zéro à N valeurs, paresseux jusqu'à l'abonnement, avec des opérateurs très proches de ceux de RxJS : `map`, `flatMap`, `filter`, `zip`, `onErrorResume`, `timeout`, `retryWhen`, en plus d'une contre-pression explicite. Spring WebFlux, sur Netty, accepte des contrôleurs annotés renvoyant ces types ou des routes fonctionnelles, et `WebClient` appelle d'autres services de manière non bloquante. L'accès aux données passe par R2DBC, sans ORM complet ni JPA réactif standard. On ne bloque jamais un thread de la boucle d'événements, en isolant le code bloquant sur `boundedElastic` et en s'aidant de BlockHound, et l'on remplace les `ThreadLocal` par le Context de Reactor. WebFlux excelle pour le streaming et les passerelles, mais complique débogage et lisibilité ; depuis les threads virtuels, Spring MVC suffit à la grande majorité des applications de gestion.

</aside>
