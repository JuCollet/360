---
book: "spring-boot"
number: 7
title: "Spring MVC de l'intérieur"
goal: "Suivre une requête HTTP dans Spring MVC, du DispatcherServlet aux filtres et intercepteurs."
part: "Construire une API web"
---

Depuis le navigateur, une requête vers une API est une affaire simple : on appelle `fetch`, ou TanStack Query le fait pour nous, et une réponse JSON finit par revenir avec un statut. Côté serveur, cette même requête traverse une série d'étapes bien définies avant d'atteindre la méthode Java qui la traite, puis le chemin inverse pour produire la réponse. Avec Express, ce parcours est explicite : on empile des middlewares avec `app.use`, chacun appelle `next()`, et le gestionnaire de route arrive en dernier. Spring MVC suit la même logique, mais la plupart des étapes sont fournies par le framework et câblées par l'auto-configuration décrite au chapitre 4. Ce chapitre suit une requête `GET /api/commandes/42` de bout en bout : le serveur embarqué qui la reçoit, le thread qui la porte, les filtres qu'elle traverse, le `DispatcherServlet` qui l'aiguille, la résolution des arguments, la conversion en JSON, les intercepteurs et la gestion des erreurs. Connaître ce parcours permet de savoir où placer un traitement transversal et de comprendre les piles d'appels et les journaux de Spring.

## Le serveur embarqué et le modèle un thread par requête

Une application Spring Boot web ne se déploie pas dans un serveur d'applications : elle **embarque** son serveur HTTP. Le starter `spring-boot-starter-webmvc` (qui remplace dans Boot 4 l'ancien `spring-boot-starter-web`, toujours disponible mais déprécié) apporte Spring MVC, Jackson et **Tomcat**, le serveur par défaut. On peut lui substituer Jetty en excluant la dépendance Tomcat ; Undertow, qu'on rencontre dans des projets Boot 3.x, n'est plus pris en charge par Boot 4. Au démarrage, Spring Boot crée le serveur, l'ouvre sur le port configuré (8080 par défaut) et y enregistre les composants web de l'application.

Tomcat traite les requêtes selon le modèle **un thread par requête**. Il dispose d'un pool de threads de travail, 200 au maximum par défaut, et attribue un thread à chaque requête entrante pour toute la durée de son traitement. Ce thread exécute successivement les filtres, le contrôleur, le service, la requête SQL, puis l'écriture de la réponse. Si la base met 300 ms à répondre, le thread attend, bloqué, pendant ces 300 ms. C'est très différent de Node, où un seul thread sert toutes les requêtes grâce à la boucle d'événements et aux `await` : ici, le code est séquentiel et bloquant, et la concurrence vient du nombre de threads.

Ce modèle a une conséquence pratique : tout ce qui est lié au thread courant est lié à la requête courante. Spring en profite pour stocker dans des variables `ThreadLocal` l'utilisateur authentifié, la transaction en cours ou les attributs de la requête, ce qui explique que ces informations soient accessibles partout sans être passées en paramètre.

Sa limite est le nombre de threads : avec 200 threads bloqués sur des appels lents, la 201e requête attend. Les **threads virtuels** de Java 21, présentés au chapitre 22 du livre consacré à Java, lèvent largement cette limite. Ce sont des threads légers gérés par la JVM, qui libèrent le thread système sous-jacent dès qu'ils bloquent sur une entrée-sortie. Spring Boot les active d'une seule propriété, et chaque requête reçoit alors son propre thread virtuel, sans changer une ligne du code applicatif.

```yaml
server:
  port: 8080
  tomcat:
    threads:
      max: 200
spring:
  threads:
    virtual:
      enabled: true
```

Le code reste écrit dans un style bloquant, simple à lire et à déboguer, tout en supportant un grand nombre de requêtes simultanées qui attendent la base ou un service distant. Le chapitre 31 présente l'autre approche, réactive, avec WebFlux.

## L'API Servlet en bref

Entre Tomcat et Spring se trouve une norme ancienne et stable : l'**API Servlet**, aujourd'hui dans le paquet `jakarta.servlet` (et plus `javax.servlet` depuis Spring Boot 3). Une **servlet** est un objet qui reçoit une requête et produit une réponse, à travers deux interfaces : `HttpServletRequest`, qui donne accès à la méthode, au chemin, aux en-têtes, aux paramètres et au corps, et `HttpServletResponse`, qui permet d'écrire le statut, les en-têtes et le corps. Ce sont les équivalents directs de `req` et `res` dans Express.

Le serveur, appelé ici **conteneur de servlets**, associe des chemins à des servlets et fait passer chaque requête par une **chaîne de filtres** avant de l'atteindre. Spring MVC s'inscrit entièrement dans ce modèle : il ne déclare qu'une seule servlet, le `DispatcherServlet`, associée à tous les chemins, et c'est lui qui distribue ensuite les requêtes aux contrôleurs. On manipule rarement l'API Servlet directement dans un contrôleur, mais on la retrouve dans les filtres, les intercepteurs et les piles d'appels.

## La chaîne de filtres

Un **filtre** (`jakarta.servlet.Filter`) s'exécute avant la servlet, et donc avant toute la mécanique de Spring MVC. Il reçoit la requête, la réponse et la suite de la chaîne, et décide de passer la main avec `chain.doFilter(...)` ou d'interrompre le traitement en écrivant lui-même une réponse. C'est exactement un middleware Express, avec `chain.doFilter` à la place de `next()`. Spring fournit la classe de base `OncePerRequestFilter`, qui garantit une seule exécution par requête même quand celle-ci est redistribuée en interne, par exemple vers la page d'erreur.

Voici un filtre qui attribue un identifiant à chaque requête, le renvoie dans un en-tête et le place dans le contexte de journalisation, pour que toutes les lignes de journal d'une même requête puissent être corrélées.

```java
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class FiltreIdentifiantRequete extends OncePerRequestFilter {

    private static final String EN_TETE = "X-Correlation-Id";

    @Override
    protected void doFilterInternal(HttpServletRequest requete, HttpServletResponse reponse,
                                    FilterChain chaine) throws ServletException, IOException {
        String id = Optional.ofNullable(requete.getHeader(EN_TETE))
                .filter(valeur -> !valeur.isBlank())
                .orElseGet(() -> UUID.randomUUID().toString());
        MDC.put("correlationId", id);
        reponse.setHeader(EN_TETE, id);
        try {
            chaine.doFilter(requete, reponse);
        } finally {
            MDC.remove("correlationId");
        }
    }
}
```

Le même traitement en Express s'écrirait ainsi :

```typescript
app.use((req, res, next) => {
  const id = req.header("X-Correlation-Id") ?? crypto.randomUUID();
  res.setHeader("X-Correlation-Id", id);
  next();
});
```

Spring Boot enregistre automatiquement auprès du serveur tout bean de type `Filter`, pour tous les chemins. L'ordre se règle avec `@Order` ou l'interface `Ordered` : plus la valeur est petite, plus le filtre s'exécute tôt. Pour limiter un filtre à certains chemins ou lui donner un nom, on le déclare plutôt à travers un bean `FilterRegistrationBean`. Le bloc `try`/`finally` est important : le thread retourne au pool après la requête, et une valeur laissée dans un `ThreadLocal` fuirait vers la requête suivante.

La sécurité vit précisément à cet endroit. Spring Security s'insère comme un filtre unique, placé tôt dans la chaîne, qui délègue à sa propre chaîne interne de filtres : lecture du jeton, authentification, contrôle d'accès, CORS. Une requête refusée ne parvient jamais au `DispatcherServlet`. Le chapitre 24 détaille cette architecture.

## Le DispatcherServlet, contrôleur frontal

Une fois les filtres traversés, la requête atteint le `DispatcherServlet`, que l'auto-configuration de Spring Boot crée et enregistre sur le chemin `/`. Il applique le motif du **contrôleur frontal** : un point d'entrée unique qui reçoit toutes les requêtes et délègue chaque étape à des composants spécialisés, eux-mêmes des beans du contexte. Son travail tient en quelques étapes, que l'on peut retrouver dans sa méthode `doDispatch` :

1. demander aux `HandlerMapping` quelle méthode de contrôleur, le **handler**, doit traiter la requête, avec les intercepteurs applicables ;
2. trouver un `HandlerAdapter` capable d'invoquer ce handler ;
3. appeler les `preHandle` des intercepteurs ;
4. invoquer le handler par l'adapter, qui résout les arguments et traite la valeur de retour ;
5. appeler les `postHandle` ;
6. en cas d'exception, consulter les `HandlerExceptionResolver` ;
7. appeler enfin les `afterCompletion`, qu'il y ait eu une erreur ou non.

L'analogie avec Next.js est utile. Dans Next.js, le routeur examine le chemin, trouve le fichier `route.ts` ou la page correspondante, et appelle la fonction exportée pour la méthode HTTP. Le `DispatcherServlet` joue ce rôle de routeur central, mais au lieu de s'appuyer sur l'arborescence des fichiers, il s'appuie sur des annotations lues au démarrage.

## HandlerMapping : trouver la méthode

Le `HandlerMapping` principal, `RequestMappingHandlerMapping`, parcourt au démarrage tous les beans annotés `@Controller` ou `@RestController`, lit leurs annotations `@RequestMapping`, `@GetMapping` et apparentées, et construit une table de correspondance entre des conditions (méthode HTTP, motif de chemin, en-têtes, type de contenu accepté ou produit) et des méthodes Java.

```java
@RestController
@RequestMapping("/api/commandes")
public class ControleurCommandes {

    private final ServiceCommandes service;

    public ControleurCommandes(ServiceCommandes service) {
        this.service = service;
    }

    @GetMapping("/{id}")
    public ResponseEntity<CommandeReponse> detail(@PathVariable long id) {
        return ResponseEntity.of(service.trouver(id));
    }
}
```

Pour `GET /api/commandes/42`, le mapping retient `ControleurCommandes.detail` et note que la variable de chemin `id` vaut `"42"`. Si plusieurs motifs correspondent, le plus spécifique l'emporte : `/api/commandes/en-attente` passe avant `/api/commandes/{id}`. Si aucun ne correspond, la réponse est un 404 ; si le chemin existe mais pas pour cette méthode HTTP, c'est un 405. Pour observer ce mécanisme, on peut augmenter le niveau de journalisation du paquet web.

```yaml
logging:
  level:
    org.springframework.web: DEBUG
```

Le journal indique alors, pour chaque requête, la méthode de contrôleur retenue, les convertisseurs utilisés et le statut final. Le chapitre 8 détaille l'écriture des contrôleurs eux-mêmes.

## HandlerAdapter, résolution des arguments et conversion JSON

La méthode `detail` attend un `long`, alors que la requête ne contient que du texte. C'est le `HandlerAdapter`, ici `RequestMappingHandlerAdapter`, qui fait le lien. Pour chaque paramètre de la méthode, il interroge une liste de `HandlerMethodArgumentResolver` : l'un sait lire une variable de chemin, un autre un paramètre de requête, un autre un en-tête, un autre le corps JSON, un autre l'utilisateur authentifié. Le résolveur retenu extrait la valeur et la convertit au type attendu, en levant une erreur 400 si `"abc"` ne se convertit pas en `long`. C'est ce qui permet aux contrôleurs Spring de déclarer des paramètres typés, là où un gestionnaire Express lit `req.params.id` et convertit à la main.

Au retour, des `HandlerMethodReturnValueHandler` traitent la valeur renvoyée. Pour un `@RestController`, la valeur est écrite dans le corps de la réponse par un **`HttpMessageConverter`**. Spring en enregistre plusieurs, chacun spécialisé dans un type de contenu : texte, tableau d'octets, JSON, et d'autres selon les bibliothèques présentes. Le choix dépend de l'en-tête `Accept` envoyé par le client et du type de la valeur. Pour un objet Java et un client qui accepte `application/json`, c'est le convertisseur fondé sur **Jackson** qui sérialise l'objet. Le chemin inverse est identique : un paramètre annoté `@RequestBody` est lu par le convertisseur qui accepte le `Content-Type` de la requête. Le chapitre 9 est consacré à Jackson et à la forme des objets échangés.

Côté client, ce mécanisme explique deux erreurs familières : un 415 quand on envoie un corps sans `Content-Type: application/json`, et un 406 quand l'en-tête `Accept` demande un format qu'aucun convertisseur ne sait produire.

## HandlerInterceptor ou Filter : quand utiliser lequel

Spring MVC propose un second point d'extension, l'**intercepteur**, qui s'exécute à l'intérieur du `DispatcherServlet`, une fois le handler connu. L'interface `HandlerInterceptor` définit trois méthodes, toutes optionnelles :

- `preHandle` s'exécute avant le handler ; si elle renvoie `false`, le traitement s'arrête et l'intercepteur doit avoir écrit la réponse ;
- `postHandle` s'exécute après le handler, sauf en cas d'exception ;
- `afterCompletion` s'exécute toujours à la fin, avec l'éventuelle exception, ce qui en fait l'endroit des mesures et du nettoyage.

```java
@Component
public class IntercepteurDuree implements HandlerInterceptor {

    private static final Logger log = LoggerFactory.getLogger(IntercepteurDuree.class);
    private static final String DEBUT = IntercepteurDuree.class.getName() + ".debut";

    @Override
    public boolean preHandle(HttpServletRequest requete, HttpServletResponse reponse, Object handler) {
        requete.setAttribute(DEBUT, System.nanoTime());
        return true;
    }

    @Override
    public void afterCompletion(HttpServletRequest requete, HttpServletResponse reponse,
                                Object handler, Exception ex) {
        long dureeMs = (System.nanoTime() - (long) requete.getAttribute(DEBUT)) / 1_000_000;
        if (handler instanceof HandlerMethod methode) {
            log.info("{} {} traitée par {} : statut {} en {} ms", requete.getMethod(),
                    requete.getRequestURI(), methode.getMethod().getName(), reponse.getStatus(), dureeMs);
        }
    }
}

@Configuration
public class ConfigurationWeb implements WebMvcConfigurer {

    private final IntercepteurDuree intercepteurDuree;

    public ConfigurationWeb(IntercepteurDuree intercepteurDuree) {
        this.intercepteurDuree = intercepteurDuree;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(intercepteurDuree).addPathPatterns("/api/**");
    }
}
```

Contrairement aux filtres, un intercepteur n'est pas enregistré automatiquement : on l'ajoute dans une classe qui implémente `WebMvcConfigurer`, en précisant les chemins concernés. Un piège classique concerne `postHandle` : avec un `@RestController`, le corps JSON est déjà écrit quand elle s'exécute, et il est souvent trop tard pour ajouter un en-tête. On le fait dans `preHandle`, ou dans un filtre.

Le choix entre les deux se résume ainsi.

| Critère | Filter | HandlerInterceptor |
| --- | --- | --- |
| Niveau | API Servlet, avant Spring MVC | dans le `DispatcherServlet` |
| Connaît le handler | non | oui, la méthode et ses annotations |
| Voit toutes les requêtes | oui, y compris fichiers statiques et requêtes rejetées | seulement celles routées vers un handler |
| Peut remplacer la requête ou la réponse | oui, en les enveloppant | non |
| Usages typiques | sécurité, CORS, identifiant de corrélation, compression | règles liées au contrôleur, mesures par méthode, contexte métier |

En pratique, ce qui doit s'appliquer à toute requête HTTP, ou avant toute logique applicative, va dans un filtre ; ce qui dépend de la méthode appelée, par exemple d'une annotation posée sur elle, va dans un intercepteur. Pour ce qui concerne un bean métier plutôt que la requête, les aspects du chapitre 6 restent l'outil adapté.

## Gestion des exceptions et vue d'ensemble

Quand le handler lève une exception, le `DispatcherServlet` ne la laisse pas remonter directement : il interroge sa liste de `HandlerExceptionResolver`. Le premier cherche une méthode annotée `@ExceptionHandler` dans le contrôleur ou dans une classe `@RestControllerAdvice` ; un autre respecte l'annotation `@ResponseStatus` posée sur une exception ; un dernier traduit les exceptions propres à Spring MVC en statuts standard, comme le 400 pour un paramètre illisible ou le 405 pour une méthode non supportée. Une exception que personne ne traite remonte jusqu'au serveur, qui redirige en interne vers le chemin `/error`, servi par un contrôleur d'erreur de Spring Boot. Attention : une exception levée dans un **filtre** échappe à tous ces résolveurs, puisqu'elle survient hors du `DispatcherServlet`. Le chapitre 11 montre comment transformer toutes ces erreurs en réponses `ProblemDetail` cohérentes.

Le parcours complet de la requête se résume dans ce schéma.

```
Client (fetch, TanStack Query)
  │  GET /api/commandes/42   Accept: application/json
  ▼
Tomcat : un thread du pool (ou un thread virtuel)
  ▼
Chaîne de filtres : identifiant de corrélation, Spring Security, CORS...
  ▼
DispatcherServlet
  ├─ HandlerMapping       → ControleurCommandes.detail + intercepteurs
  ├─ preHandle des intercepteurs
  ├─ HandlerAdapter       → résolveurs d'arguments : id = 42
  │     └─ appel de detail(42) → service → dépôt → base
  ├─ valeur de retour     → HttpMessageConverter (Jackson) → corps JSON
  ├─ postHandle
  ├─ en cas d'exception   → HandlerExceptionResolver
  └─ afterCompletion
  ▼
Retour à travers les filtres, puis réponse 200 au client
```

Spring MVC sait aussi produire des pages HTML : un `@Controller` renvoie alors un nom de vue, qu'un `ViewResolver` transforme en page avec un moteur de gabarits comme Thymeleaf. C'est le « MVC » d'origine du nom, où le modèle et la vue sont rendus côté serveur. Pour une API consommée par une application React, ce volet est hors sujet : le rendu est fait par le front, et le serveur ne produit que du JSON.

<aside class="key-takeaways">

Une application Spring Boot embarque son serveur, Tomcat par défaut, qui attribue un thread à chaque requête pour toute la durée de son traitement ; les threads virtuels de Java 21, activés par une propriété, lèvent la limite du pool sans changer le style bloquant du code. La requête traverse d'abord une chaîne de filtres de l'API Servlet, équivalents des middlewares Express, où vivent la sécurité et les traitements valables pour toute requête. Elle atteint ensuite le `DispatcherServlet`, contrôleur frontal unique, qui demande au `HandlerMapping` la méthode à appeler, puis au `HandlerAdapter` de l'invoquer en résolvant et convertissant ses arguments. La valeur renvoyée est écrite par un `HttpMessageConverter`, Jackson pour le JSON, selon les en-têtes `Accept` et `Content-Type`. Les intercepteurs encadrent l'appel du handler avec `preHandle`, `postHandle` et `afterCompletion`, et conviennent aux règles qui dépendent de la méthode appelée. Les exceptions du handler sont confiées aux `HandlerExceptionResolver`, tandis que celles des filtres leur échappent.

</aside>
