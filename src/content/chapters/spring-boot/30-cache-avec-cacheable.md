---
book: "spring-boot"
number: 30
title: "Cache avec @Cacheable"
goal: "Mettre en cache des résultats côté serveur et gérer leur invalidation."
part: "Au-delà du CRUD"
---

La fiche d'un produit est consultée des milliers de fois par jour et modifiée une fois par semaine. La liste des catégories ne change presque jamais. Le tarif de livraison pour un code postal et un poids donnés, obtenu auprès de l'API du transporteur, reste valable des heures. Recalculer ces informations à chaque requête coûte des requêtes SQL, des appels réseau et du temps de réponse. Côté front, on connaît bien la réponse : TanStack Query garde les résultats en mémoire, les considère frais pendant `staleTime`, les invalide après une mutation. Le serveur a le même besoin, avec ses propres outils. Spring fournit une **abstraction de cache** : quelques annotations posées sur des méthodes, et un fournisseur interchangeable en mémoire ou distribué. Ce chapitre la présente en détail, puis s'attarde sur ce qui rend le cache difficile : l'invalidation, les pièges propres à Java et à JPA, et l'articulation avec le cache HTTP, que le navigateur et TanStack Query exploitent déjà.

## Les couches de cache

Entre le clic de l'utilisateur et la base de données, une même donnée peut être mise en cache à plusieurs endroits, chacun avec sa portée et ses règles.

| Couche | Où | Contrôlé par | Portée |
| --- | --- | --- | --- |
| Cache applicatif du client | mémoire de l'onglet | TanStack Query, `staleTime` et invalidations | un utilisateur, une page |
| Cache HTTP du navigateur | disque et mémoire du navigateur | en-têtes `Cache-Control` et `ETag` du serveur | un utilisateur |
| CDN et proxys | serveurs intermédiaires | mêmes en-têtes, réglages du CDN | tous les utilisateurs, ressources publiques |
| Cache applicatif du serveur | mémoire de l'instance ou Redis | annotations `@Cacheable` | toute l'application |
| Cache de second niveau Hibernate | mémoire, sous la session JPA | configuration d'Hibernate | entités par identifiant |

Les trois premières couches sont pilotées par les réponses HTTP de l'API, et la fin du chapitre y revient. Le cache de second niveau d'Hibernate garde des entités entre les sessions, configuré entité par entité avec un fournisseur compatible ; il accélère les chargements par identifiant mais reste délicat à maîtriser et ne se justifie que pour des données de référence très lues. Le cœur de ce chapitre est la quatrième couche : le cache applicatif côté serveur.

## L'abstraction de cache de Spring

Spring ne fournit pas lui-même de cache : il définit une abstraction, les interfaces `Cache` et `CacheManager`, et des annotations qui s'appuient dessus. On l'active explicitement sur une classe de configuration.

```java
@Configuration
@EnableCaching
public class ConfigurationCache {
}
```

L'annotation principale, `@Cacheable`, se pose sur une méthode dont le résultat dépend uniquement de ses paramètres.

```java
public record FicheProduit(long id, String reference, String nom, BigDecimal prix, List<String> categories) {}

@Service
public class ServiceCatalogue {

    private final ProduitRepository produitRepository;

    public ServiceCatalogue(ProduitRepository produitRepository) {
        this.produitRepository = produitRepository;
    }

    @Cacheable(cacheNames = "fiches-produits", key = "#idProduit")
    @Transactional(readOnly = true)
    public FicheProduit fiche(long idProduit) {
        Produit produit = produitRepository.findById(idProduit)
                .orElseThrow(() -> new ProduitIntrouvableException(idProduit));
        return versFiche(produit);
    }

    @Cacheable("categories")
    @Transactional(readOnly = true)
    public List<String> categories() {
        return produitRepository.listerNomsDeCategories();
    }

    private static FicheProduit versFiche(Produit produit) {
        return new FicheProduit(produit.getId(), produit.getReference(), produit.getNom(), produit.getPrix(),
                produit.getCategories().stream().map(Categorie::getNom).toList());
    }
}
```

Au premier appel de `fiche(42)`, le proxy cherche la clé `42` dans le cache `fiches-produits`, ne la trouve pas, appelle la méthode et range le résultat. Aux appels suivants, il renvoie directement la valeur, sans exécuter la méthode, ni ouvrir de transaction, ni interroger la base. C'est un mécanisme de proxy, celui du chapitre 6, avec ses limites habituelles : un appel interne `this.fiche(42)` contourne le cache, la méthode doit être publique et appelée depuis un autre bean. Si un cache est vide de façon inexplicable, l'auto-invocation est le premier suspect. Le cache stocke un `FicheProduit`, un record immuable, et non l'entité `Produit` : la raison sera détaillée dans la section consacrée aux pièges.

## Clés, conditions et synchronisation

Sans attribut `key`, Spring construit la clé à partir des paramètres : aucun paramètre donne une clé vide unique, un seul paramètre sert de clé tel quel, plusieurs paramètres forment une clé composite. Cela suppose des paramètres dotés de `equals` et `hashCode` corrects, ce que les records garantissent. L'attribut `key` accepte une expression SpEL, le langage d'expression de Spring, où `#nom` désigne un paramètre par son nom ; les noms des paramètres sont disponibles parce que le parent Maven et le plugin Gradle de Spring Boot compilent avec l'option `-parameters`.

```java
@Cacheable(cacheNames = "recherches",
        key = "#terme.toLowerCase() + ':' + #page",
        condition = "#terme.length() >= 3",
        unless = "#result.isEmpty()")
public List<FicheProduit> rechercher(String terme, int page) {
    return moteurRecherche.rechercher(terme, page);
}
```

`condition` est évaluée **avant** l'appel, sur les paramètres : une recherche de moins de trois lettres n'utilise pas le cache du tout. `unless` est évaluée **après**, sur le résultat `#result` : une recherche sans résultat n'est pas mémorisée. Quand une même logique de clé se répète, on peut déclarer un bean `KeyGenerator` et le référencer par son nom avec l'attribut `keyGenerator`, mais une clé explicite reste plus lisible. La clé doit contenir **tout** ce qui influence le résultat : si la fiche dépend de la langue de l'utilisateur, la langue fait partie de la clé, sans quoi un client néerlandophone recevra la fiche française mise en cache par un autre.

Lorsque de nombreuses requêtes demandent simultanément une clé absente, chacune constate l'absence et lance le calcul : c'est la **ruée sur le cache** (cache stampede), particulièrement violente à l'expiration d'une entrée très demandée. L'attribut `sync = true` demande au fournisseur qu'un seul thread calcule la valeur pendant que les autres attendent le résultat. Cette synchronisation reste locale à une instance et n'est pas compatible avec `unless`.

```java
@Cacheable(cacheNames = "fiches-produits", key = "#idProduit", sync = true)
```

## Mettre à jour et invalider

Deux annotations complètent `@Cacheable`. `@CachePut` exécute **toujours** la méthode et range son résultat dans le cache, ce qui convient à une modification qui renvoie la nouvelle valeur. `@CacheEvict` retire une entrée, ou toutes avec `allEntries = true`.

```java
@CachePut(cacheNames = "fiches-produits", key = "#result.id()")
@Transactional
public FicheProduit modifierPrix(long idProduit, BigDecimal nouveauPrix) {
    Produit produit = produitRepository.findById(idProduit)
            .orElseThrow(() -> new ProduitIntrouvableException(idProduit));
    produit.changerPrix(nouveauPrix);
    return versFiche(produit);
}

@Caching(evict = {
        @CacheEvict(cacheNames = "fiches-produits", key = "#idProduit"),
        @CacheEvict(cacheNames = "recherches", allEntries = true)
})
@Transactional
public void retirerDuCatalogue(long idProduit) {
    produitRepository.deleteById(idProduit);
}
```

`@Caching` regroupe plusieurs opérations sur la même méthode, et `@CacheConfig`, posée sur la classe, évite de répéter les noms de caches. Par défaut, l'éviction a lieu après l'exécution réussie de la méthode ; `beforeInvocation = true` l'avance, de sorte qu'une exception n'empêche pas le nettoyage.

Un détail sépare un cache correct d'un cache presque correct : la relation avec la transaction. Le cache est mis à jour au retour de la méthode, mais la transaction peut encore échouer au moment du `COMMIT`, et une autre requête peut relire l'ancienne valeur en base puis la remettre en cache juste avant la validation. Spring propose un décorateur, `TransactionAwareCacheManagerProxy`, qui diffère les écritures et les évictions jusqu'à la validation, et certains gestionnaires de cache offrent la même option. Une alternative consiste à publier un événement et à invalider dans un écouteur `@TransactionalEventListener`, comme au chapitre 28. Côté front, c'est l'équivalent de l'appel à `invalidateQueries` dans le `onSuccess` d'une mutation, et non avant sa réponse.

## Les fournisseurs : ConcurrentMap, Caffeine, Redis

Spring Boot choisit le fournisseur selon les bibliothèques présentes, ou selon la propriété `spring.cache.type`. Sans bibliothèque de cache, il utilise un `ConcurrentMapCacheManager` : chaque cache est une simple `ConcurrentHashMap`, créée à la demande. C'est pratique pour démarrer, mais **sans expiration ni limite de taille** : les recherches mises en cache s'accumulent jusqu'à épuiser la mémoire. On ne le garde pas en production.

**Caffeine** est le cache local de référence en Java. Il borne la taille avec un algorithme d'éviction efficace, expire les entrées après écriture ou après le dernier accès, et collecte des statistiques. La configuration la plus simple passe par des propriétés communes à tous les caches.

```yaml
spring:
  cache:
    cache-names: fiches-produits,categories,recherches,tarifs-livraison
    caffeine:
      spec: maximumSize=10000,expireAfterWrite=10m,recordStats
```

Pour des réglages différents par cache, on déclare soi-même le gestionnaire.

```java
@Bean
CacheManager gestionnaireCaches() {
    var gestionnaire = new CaffeineCacheManager();
    gestionnaire.registerCustomCache("fiches-produits", Caffeine.newBuilder()
            .maximumSize(10_000)
            .expireAfterWrite(Duration.ofMinutes(10))
            .recordStats()
            .build());
    gestionnaire.registerCustomCache("tarifs-livraison", Caffeine.newBuilder()
            .maximumSize(2_000)
            .expireAfterWrite(Duration.ofHours(1))
            .recordStats()
            .build());
    return gestionnaire;
}
```

Un cache local est extrêmement rapide, car il ne quitte pas la mémoire de la JVM, mais chaque instance a le sien. Avec trois instances, une éviction faite sur l'une laisse l'ancienne valeur sur les deux autres jusqu'à expiration.

**Redis** fournit un cache **distribué** : toutes les instances partagent les mêmes entrées, une éviction s'applique partout, et le cache survit aux redéploiements. Avec le starter Redis de Spring Data, Spring Boot configure un `RedisCacheManager`.

```yaml
spring:
  cache:
    type: redis
    redis:
      time-to-live: 10m
      key-prefix: "boutique:"
      cache-null-values: false
```

La durée de vie se règle par cache avec un personnaliseur.

```java
@Bean
RedisCacheManagerBuilderCustomizer reglagesCachesRedis() {
    return builder -> builder
            .withCacheConfiguration("tarifs-livraison",
                    RedisCacheConfiguration.defaultCacheConfig().entryTtl(Duration.ofHours(1)))
            .withCacheConfiguration("categories",
                    RedisCacheConfiguration.defaultCacheConfig().entryTtl(Duration.ofHours(6)));
}
```

Une configuration partant de `defaultCacheConfig()` ignore les propriétés `spring.cache.redis.*` pour les caches concernés ; on y reporte donc le préfixe ou le format voulus. Chaque lecture traverse le réseau et implique une **sérialisation**. Par défaut, Spring Data Redis utilise la sérialisation Java native, qui exige des classes `Serializable` et lie le contenu du cache à la version exacte des classes : après un déploiement qui modifie un record, les anciennes entrées deviennent illisibles. Un sérialiseur JSON, fourni par Spring Data Redis et adapté à Jackson 3 dans les versions récentes, est préférable ; la documentation indique comment le déclarer dans la configuration du cache. On combine parfois les deux niveaux : Caffeine pour quelques secondes devant Redis pour quelques minutes.

## L'invalidation : le problème difficile

La phrase attribuée à Phil Karlton est célèbre : il n'y a que deux choses difficiles en informatique, l'invalidation de cache et le nommage. Toute donnée en cache est une copie qui peut devenir fausse ; la question n'est pas d'éviter toute incohérence, mais de choisir combien de temps et pour qui elle est tolérable. Trois stratégies se combinent.

- **L'expiration (TTL)** borne la durée pendant laquelle une valeur fausse peut être servie. C'est le filet de sécurité indispensable : même si une éviction est oubliée, la donnée se corrige seule. On choisit le TTL selon le métier : quelques minutes pour un prix, une heure pour un tarif de livraison, plusieurs heures pour les catégories.
- **L'éviction à l'écriture**, avec `@CacheEvict` ou `@CachePut`, corrige immédiatement, à condition que toutes les écritures passent par les méthodes annotées. Une mise à jour faite par un script SQL, une migration ou un autre service échappe au mécanisme.
- **L'invalidation par événements** traite ces cas : quand un autre service modifie un produit, il publie un événement sur Kafka ou RabbitMQ, et chaque instance de la boutique évince l'entrée concernée. C'est aussi la solution pour invalider des caches Caffeine locaux sur toutes les instances, chacune consommant l'événement dans son propre groupe, selon le principe du chapitre 28.

Plus une donnée est sensible, plus le TTL est court, voire nul : on ne met pas en cache un stock disponible au moment de passer commande, seulement pour l'afficher dans une liste, et la vérification finale se fait toujours en base, sous verrou, comme au chapitre 19.

## Les pièges

Mettre en cache des **entités JPA** est le piège le plus fréquent. Une entité renvoyée par le cache est détachée de toute session : accéder à une association paresseuse lève une `LazyInitializationException`, et ses proxies Hibernate se sérialisent mal vers Redis. Pire, une entité en cache modifiée puis passée à `save` peut écraser des données plus récentes. On met en cache des DTO ou des records construits dans la transaction, avec les données utiles déjà chargées.

Les **objets mutables** posent un problème propre aux caches locaux : `ConcurrentMapCacheManager` et Caffeine renvoient la même instance à chaque appel, par référence. Un appelant qui trie la liste renvoyée ou modifie un champ modifie le cache pour tous les autres. Des records et des listes immuables, comme celles que renvoie `Stream.toList()`, écartent le risque. Redis, qui désérialise à chaque lecture, renvoie au contraire une copie : changer de fournisseur peut révéler ou masquer ce type de bug.

La **ruée sur le cache**, décrite plus haut, se combat avec `sync = true` en local et, pour un cache distribué, en évitant que de nombreuses entrées expirent au même instant, par exemple en ajoutant une part aléatoire aux durées de vie ou en rafraîchissant les entrées chaudes avant leur expiration.

Les **données personnelles** enfin réclament une vigilance particulière. Une méthode qui renvoie « mon panier » sans paramètre explicite, parce qu'elle lit l'utilisateur dans le contexte de sécurité, produira une clé identique pour tous les clients : le premier panier mis en cache sera servi à tout le monde. La clé doit inclure l'identifiant de l'utilisateur, et l'on se demande si ces données doivent être en cache tout court. Dans Redis, elles quittent l'application : il faut sécuriser l'accès, les chiffrer si nécessaire, et penser à les supprimer quand un client exerce son droit à l'effacement.

## Le cache HTTP côté API

Le cache le plus efficace est celui qui évite la requête. Une API peut guider le navigateur, les CDN et indirectement TanStack Query grâce aux en-têtes HTTP. `Cache-Control` indique combien de temps une réponse peut être réutilisée sans revenir au serveur, avec `max-age`, et par qui : `public` autorise les caches partagés, `private` réserve la réponse au navigateur de l'utilisateur, `no-store` interdit tout stockage. L'`ETag` est une empreinte de la version de la ressource : le navigateur la renvoie dans l'en-tête `If-None-Match`, et si elle n'a pas changé, le serveur répond `304 Not Modified` sans corps.

```java
@GetMapping("/api/produits/{id}")
public ResponseEntity<FicheProduit> fiche(@PathVariable long id) {
    FicheProduit fiche = catalogue.fiche(id);
    return ResponseEntity.ok()
            .cacheControl(CacheControl.maxAge(Duration.ofSeconds(60)).cachePublic())
            .eTag(Integer.toHexString(fiche.hashCode()))
            .body(fiche);
}
```

Quand un `ResponseEntity` porte un `ETag`, Spring MVC compare lui-même la valeur avec `If-None-Match` pour une requête GET et transforme la réponse en 304 si elles correspondent. Combiné avec `@Cacheable`, le serveur évite à la fois la base et l'envoi du corps. Le filtre `ShallowEtagHeaderFilter`, déclarable comme bean, généralise le mécanisme : il calcule un ETag à partir du corps de toute réponse et répond 304 quand il correspond. Il économise de la bande passante, mais pas le travail du serveur, puisque la réponse complète est d'abord produite.

Côté front, ces couches s'empilent. TanStack Query décide **quand** refaire une requête, selon `staleTime` et les invalidations ; le navigateur décide ensuite si `fetch` part réellement sur le réseau, selon `Cache-Control`. Un `max-age` de dix minutes peut ainsi empêcher un `invalidateQueries` de voir la modification qu'on vient de faire, puisque le navigateur resservira sa copie. Pour les données que l'utilisateur modifie, on préfère `no-cache`, qui oblige à revalider à chaque fois et laisse l'ETag éviter le transfert, et l'on réserve les `max-age` longs aux données publiques et stables comme les catégories ou les images.

## Mesurer et placer le cache dans l'architecture

Un cache se juge à son **taux de succès**, la proportion de lectures servies par le cache. Avec Actuator et Micrometer, Spring Boot publie pour chaque cache connu au démarrage des métriques de lectures réussies et manquées, d'insertions et d'évictions, à condition que le fournisseur collecte des statistiques, d'où l'option `recordStats` de Caffeine. Le chapitre 33 montrera comment les consulter. Un taux faible signale une clé trop fine, un TTL trop court ou un cache inutile ; un cache plein en permanence avec beaucoup d'évictions signale une taille insuffisante.

Reste à choisir **où** poser les annotations. Dans l'architecture du chapitre 22, le cache est une préoccupation technique : il n'a pas sa place dans le domaine, qui doit rester ignorant de Spring. Le meilleur emplacement est souvent un adapter sortant, là où se trouve la ressource coûteuse. Pour les tarifs de livraison, c'est l'adapter HTTP du transporteur, construit comme au chapitre 14.

```java
public record TarifLivraison(String codePostal, int poidsEnGrammes, BigDecimal montant) {}

public interface TarifsLivraisonPort {

    TarifLivraison tarif(String codePostal, int poidsEnGrammes);
}

public class TarifsTransporteurHttpAdapter implements TarifsLivraisonPort {

    private final RestClient client;

    public TarifsTransporteurHttpAdapter(RestClient client) {
        this.client = client;
    }

    @Override
    @Cacheable(cacheNames = "tarifs-livraison", key = "#codePostal + ':' + #poidsEnGrammes")
    public TarifLivraison tarif(String codePostal, int poidsEnGrammes) {
        TarifApiDto dto = client.get()
                .uri(uri -> uri.path("/v2/tarifs").queryParam("zip", codePostal).queryParam("weight", poidsEnGrammes).build())
                .retrieve()
                .body(TarifApiDto.class);
        return new TarifLivraison(codePostal, poidsEnGrammes, dto.amount());
    }
}

public record TarifApiDto(BigDecimal amount, String currency) {}
```

L'adapter est déclaré comme bean dans une classe de configuration, ce qui lui donne son proxy de cache. Le domaine appelle simplement le port, sans savoir qu'un cache existe ; un test du domaine n'en dépend pas, et changer de stratégie de cache ne touche que l'infrastructure.

<aside class="key-takeaways">

Une donnée peut être mise en cache par TanStack Query, par le navigateur, par un CDN, par l'application et par Hibernate ; le cache applicatif de Spring s'active avec `@EnableCaching` et s'utilise avec `@Cacheable`, `@CachePut` et `@CacheEvict`, qui reposent sur des proxies et ignorent donc l'auto-invocation. La clé, par défaut construite à partir des paramètres, se précise en SpEL et doit contenir tout ce qui influence le résultat ; `condition` filtre avant l'appel, `unless` après, et `sync` évite la ruée sur une clé absente. Le fournisseur par défaut n'a ni expiration ni limite ; Caffeine offre un cache local borné et instrumenté, Redis un cache distribué partagé, avec une sérialisation à choisir et des durées de vie par cache. L'invalidation combine TTL, éviction à l'écriture alignée sur la transaction et événements entre instances. On met en cache des records immuables plutôt que des entités JPA, on inclut l'utilisateur dans les clés des données personnelles, et on pilote le cache HTTP avec `Cache-Control` et `ETag` en pensant à son interaction avec TanStack Query. Enfin, on mesure le taux de succès et l'on place le cache dans un adapter sortant plutôt que dans le domaine.

</aside>
