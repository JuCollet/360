---
book: "spring-boot"
number: 26
title: "Sécurité par méthode, CSRF et CORS"
goal: "Appliquer des règles d'accès fines avec @PreAuthorize et régler CSRF et CORS selon le type de client."
part: "La sécurité"
---

Les chapitres 24 et 25 ont protégé l'API à l'entrée : la chaîne de filtres authentifie la requête et vérifie des règles fondées sur l'URL et la méthode HTTP. Ces règles ne suffisent pas toujours. « Seul un administrateur peut supprimer un produit » s'exprime bien par URL ; « un client ne peut consulter que ses propres commandes » ne le peut pas, car l'URL `/api/commandes/{id}` est la même pour tous et la décision dépend de la commande demandée. Ce chapitre présente d'abord la **sécurité par méthode**, qui place des règles sur les méthodes des beans, et la question de l'autorisation métier fine. Il traite ensuite deux sujets que tout développeur front a croisés sans toujours les voir du côté serveur : **CSRF**, une attaque qui exploite les cookies, et **CORS**, dont l'interaction avec Spring Security produit des erreurs déroutantes. Il se termine par une liste de vérifications de sécurité pour une API.

## Activer la sécurité par méthode

L'annotation `@EnableMethodSecurity`, posée sur une classe de configuration, active les annotations de sécurité sur les méthodes des beans. Elle remplace l'ancienne `@EnableGlobalMethodSecurity`, qu'on rencontre encore dans le code antérieur à Spring Security 6 et dont l'option `prePostEnabled = true` est désormais implicite.

```java
@Configuration
@EnableMethodSecurity
class ConfigurationSecuriteMethodes {
}
```

L'annotation principale est `@PreAuthorize`, qui évalue une expression **avant** l'appel de la méthode et lève une exception de refus d'accès si elle est fausse.

```java
@Service
public class GestionCatalogueService {

    @PreAuthorize("hasRole('ADMIN')")
    public void supprimerProduit(long idProduit) {
        // ...
    }

    @PreAuthorize("hasAuthority('SCOPE_catalogue:ecrire') and hasRole('CATALOGUE')")
    public void modifierPrix(long idProduit, BigDecimal nouveauPrix) {
        // ...
    }
}
```

Les expressions sont écrites en **SpEL**, le langage d'expressions de Spring, et disposent des mêmes fonctions que les règles d'URL : `hasRole`, `hasAnyRole`, `hasAuthority`, `isAuthenticated`, combinables avec `and`, `or` et `not`. Elles peuvent aussi accéder à `authentication`, l'objet `Authentication` courant, et à `principal`, son principal. La sécurité par méthode **complète** les règles d'URL, elle ne les remplace pas : on garde une règle large à l'entrée, comme `anyRequest().authenticated()`, et l'on affine sur les méthodes. Elle a un avantage décisif : la règle protège la méthode quel que soit son appelant, contrôleur REST, listener de messages ou tâche planifiée.

## Expressions, paramètres et beans d'autorisation

Une expression peut lire les **paramètres** de la méthode en les préfixant par `#`. Cela fonctionne parce que le build de Spring Boot compile avec l'option `-parameters`, comme pour les contrôleurs du chapitre 8.

```java
@PreAuthorize("#idClient == T(java.lang.Long).parseLong(principal.getClaimAsString('id_client')) or hasRole('SUPPORT')")
public List<ApercuCommande> commandesDuClient(long idClient) {
    // ...
}
```

Cette expression fonctionne, mais elle est difficile à lire, impossible à déboguer pas à pas, et elle ne sera vérifiée qu'à l'exécution. Dès qu'une règle dépasse un test de rôle, on la déplace dans un **bean d'autorisation**, une classe Java ordinaire que l'expression appelle avec la syntaxe `@nomDuBean`.

```java
@Component("autorisationCommandes")
public class AutorisationCommandes {

    private final CommandeJpaRepository commandes;

    public AutorisationCommandes(CommandeJpaRepository commandes) {
        this.commandes = commandes;
    }

    public boolean peutConsulter(UUID idCommande, Jwt utilisateur) {
        if (aLeRole(utilisateur, "support")) {
            return true;
        }
        long idClient = Long.parseLong(utilisateur.getClaimAsString("id_client"));
        return commandes.existsByIdAndIdClient(idCommande, idClient);
    }

    private static boolean aLeRole(Jwt utilisateur, String role) {
        Map<String, Object> realmAccess = utilisateur.getClaimAsMap("realm_access");
        return realmAccess != null && realmAccess.get("roles") instanceof List<?> roles && roles.contains(role);
    }
}
```

```java
@PreAuthorize("@autorisationCommandes.peutConsulter(#id, principal)")
public DetailCommandeDto consulter(UUID id) {
    // ...
}
```

Le repository déclare simplement la méthode dérivée `boolean existsByIdAndIdClient(UUID id, long idClient)`, à la manière du chapitre 18 : il s'agit du `CommandeJpaRepository` du chapitre 22, dont l'entité `CommandeJpa` a pour clé l'UUID de `CommandeId`, tandis que l'identifiant du client y reste un `long`. Le bean d'autorisation se teste unitairement comme n'importe quelle classe, et sa logique se lit en Java plutôt qu'en SpEL.

`@PostAuthorize` évalue son expression **après** l'exécution, avec accès à la valeur renvoyée sous le nom `returnObject`. Elle sert quand la décision dépend de l'objet chargé : `@PostAuthorize("returnObject.idClient() == ...")`. Mais la méthode s'est alors exécutée : on la réserve aux lectures sans effet de bord. Les annotations `@PreFilter` et `@PostFilter` filtrent les éléments d'une collection en paramètre ou en retour, ce qui est pratique mais coûteux sur de grandes listes : filtrer dans la requête SQL est préférable. Enfin, `@Secured("ROLE_ADMIN")`, propre à Spring, et `@RolesAllowed("ADMIN")`, issue de Jakarta EE, sont des formes plus anciennes et moins expressives, qui ne vérifient que des rôles ; elles doivent être activées explicitement par les attributs `securedEnabled` et `jsr250Enabled` de `@EnableMethodSecurity`.

Un refus lève une `AccessDeniedException`. Comme elle survient dans le contrôleur ou le service, donc à l'intérieur du `DispatcherServlet`, elle traverse les gestionnaires d'exceptions de Spring MVC avant de remonter à l'`ExceptionTranslationFilter` du chapitre 24, qui produit un 403. Piège classique : un `@ExceptionHandler(Exception.class)` générique, tel qu'on en écrit au chapitre 11, intercepte ce refus et le transforme en 500. On ajoute alors un gestionnaire explicite pour `AccessDeniedException`, qui renvoie un `ProblemDetail` 403.

## Un mécanisme à base de proxy

La sécurité par méthode repose sur les **proxies** présentés au chapitre 6, comme `@Transactional`. Le bean injecté n'est pas l'objet réel mais un proxy qui évalue l'expression, puis délègue. Les mêmes limites s'appliquent donc, et elles sont ici plus graves, car une transaction oubliée provoque un bug alors qu'une vérification oubliée ouvre une faille.

- **Auto-invocation** : une méthode qui en appelle une autre de la même classe passe par `this`, pas par le proxy, et l'annotation de la méthode appelée est ignorée.
- **Méthodes privées** : un proxy ne peut pas intercepter une méthode privée ; l'annotation y est sans effet, sans aucun avertissement.
- **Objets hors du conteneur** : une instance créée avec `new` n'a pas de proxy.

```java
@Service
public class CommandeService {

    public void traiterLot(List<UUID> ids) {
        ids.forEach(this::annuler); // appel interne : @PreAuthorize n'est PAS évaluée
    }

    @PreAuthorize("hasRole('ADMIN')")
    public void annuler(UUID id) {
        // ...
    }
}
```

La parade est la même qu'au chapitre 6 : placer la méthode protégée dans un autre bean, ou protéger aussi la méthode d'entrée. Un test qui vérifie le refus d'accès, avec les outils du chapitre 32, détecte ce genre d'oubli.

## Autorisation métier fine : où la placer

La question « ce client est-il propriétaire de cette commande ? » peut se traiter à trois endroits, chacun avec ses compromis.

| Emplacement | Avantages | Inconvénients |
| --- | --- | --- |
| Expression SpEL inline | visible sur la méthode, concise pour un test de rôle | illisible au-delà, non vérifiée à la compilation, difficile à tester |
| Bean d'autorisation appelé par l'expression | logique en Java, testable, réutilisable, règle visible sur la méthode | requête supplémentaire pour charger la ressource, dépendance à Spring Security |
| Domaine ou cas d'utilisation | règle métier au cœur, testable sans Spring, impossible à contourner par un autre adapter | l'identité de l'utilisateur doit être transmise en paramètre |

Dans l'architecture du chapitre 22, une règle de propriété est souvent une **règle métier** : « un client consulte ses commandes, le support consulte toutes les commandes ». Elle trouve alors sa place dans le cas d'utilisation, qui reçoit l'identité du demandeur sous forme de type du domaine, extraite du `Jwt` par l'adapter web.

```java
public record Demandeur(long idClient, boolean support) {}

public interface ConsulterCommandeUseCase {
    Commande consulter(CommandeId id, Demandeur demandeur);
}

public class ConsulterCommandeService implements ConsulterCommandeUseCase {

    private final CommandeRepositoryPort commandes;

    public ConsulterCommandeService(CommandeRepositoryPort commandes) {
        this.commandes = commandes;
    }

    @Override
    public Commande consulter(CommandeId id, Demandeur demandeur) {
        return commandes.trouver(id)
                .filter(c -> demandeur.support() || c.idClient() == demandeur.idClient())
                .orElseThrow(() -> new CommandeIntrouvableException(id));
    }
}
```

L'exception `CommandeIntrouvableException`, une exception du domaine, est traduite en 404 par l'adapter web, selon le chapitre 11. Une commande qui appartient à un autre client produit ainsi la même réponse qu'une commande inexistante, un 404, et non un 403 : un attaquant ne peut pas savoir quels identifiants existent. Cette faille, l'accès à une ressource d'autrui en changeant un identifiant dans l'URL, porte un nom, **IDOR** (Insecure Direct Object Reference), et figure parmi les plus fréquentes des API. En pratique, on combine souvent : règles de rôle grossières par URL ou `@PreAuthorize`, règles de propriété dans le domaine ou dans un bean d'autorisation, et filtrage des listes directement dans les requêtes.

## CSRF : l'attaque vue depuis le navigateur

Le **CSRF** (Cross-Site Request Forgery) exploite un comportement du navigateur que le développeur front connaît bien : un cookie est joint automatiquement à toute requête vers le domaine qui l'a déposé, **quelle que soit la page qui la déclenche**. Un utilisateur connecté à la boutique par un cookie de session visite une page malveillante, qui contient un formulaire invisible soumis automatiquement.

```html
<form action="https://boutique.exemple/api/compte/email" method="POST">
  <input type="hidden" name="email" value="attaquant@exemple.net">
</form>
<script>document.forms[0].submit();</script>
```

Le navigateur envoie la requête avec le cookie de session de la victime : pour le serveur, elle est authentique. La politique de même origine empêche la page malveillante de **lire** la réponse, mais pas d'**envoyer** la requête, et l'effet a déjà eu lieu. Tout le problème vient de l'authentification **ambiante** : une preuve que le navigateur joint de lui-même. Une API authentifiée uniquement par un en-tête `Authorization: Bearer`, que le code JavaScript doit ajouter explicitement, n'est pas concernée : la page malveillante ne connaît pas le jeton. L'authentification HTTP Basic mémorisée par le navigateur et les certificats clients, en revanche, sont aussi ambiants.

La parade classique est le **jeton de synchronisation** : le serveur exige, pour toute requête qui modifie l'état, un jeton imprévisible que seule une page de la même origine peut connaître. Spring Security active cette protection **par défaut**, comme il l'a toujours fait : le `CsrfFilter` laisse passer les méthodes sûres, `GET`, `HEAD`, `OPTIONS` et `TRACE`, et refuse avec un 403 toute requête `POST`, `PUT`, `PATCH` ou `DELETE` qui ne présente pas le jeton attendu. C'est la raison pour laquelle les méthodes `GET` ne doivent jamais modifier l'état.

L'attribut **SameSite** des cookies ajoute une défense du navigateur. `SameSite=Strict` n'envoie jamais le cookie sur une requête initiée par un autre site ; `SameSite=Lax`, valeur par défaut des navigateurs récents quand l'attribut est absent, l'envoie seulement lors d'une navigation de premier niveau en `GET`, ce qui bloque le formulaire `POST` ci-dessus ; `SameSite=None` l'envoie toujours et exige l'attribut `Secure`. Spring Boot règle cet attribut pour le cookie de session avec la propriété `server.servlet.session.cookie.same-site`. SameSite est une excellente défense en profondeur, mais pas une protection suffisante : « même site » inclut tous les sous-domaines d'un domaine, si bien qu'un sous-domaine compromis peut encore attaquer, et tous les clients ne l'appliquent pas de la même façon.

## Le jeton CSRF avec une SPA

Avec une SPA qui utilise un cookie de session, notamment derrière le BFF du chapitre 25, la protection doit rester active ; il faut seulement que la SPA puisse lire le jeton et le renvoyer. Le schéma consacré par Angular et axios est le suivant : le serveur dépose le jeton dans un cookie `XSRF-TOKEN` **lisible par JavaScript**, et le client le recopie dans l'en-tête `X-XSRF-TOKEN` de chaque requête modifiante. Une page d'une autre origine ne peut pas lire ce cookie, donc pas forger l'en-tête.

```java
@Bean
SecurityFilterChain securiteSpa(HttpSecurity http) throws Exception {
    http
            .authorizeHttpRequests(autorisations -> autorisations.anyRequest().authenticated())
            .oauth2Login(Customizer.withDefaults())
            .csrf(csrf -> csrf
                    .csrfTokenRepository(CookieCsrfTokenRepository.withHttpOnlyFalse())
                    .csrfTokenRequestHandler(new CsrfTokenRequestAttributeHandler()));
    return http.build();
}
```

`CookieCsrfTokenRepository.withHttpOnlyFalse()` stocke le jeton dans le cookie `XSRF-TOKEN` et l'attend dans l'en-tête `X-XSRF-TOKEN`. Le gestionnaire `CsrfTokenRequestAttributeHandler` accepte la valeur brute du cookie ; le gestionnaire par défaut de Spring Security attend en effet une valeur masquée différente à chaque réponse, une protection utile pour les pages rendues côté serveur mais incompatible avec la recopie directe du cookie. Spring Security 7, celui de Spring Boot 4, propose un raccourci dédié aux SPA, `csrf(csrf -> csrf.spa())`, qui remplace ces deux lignes : il règle le stockage du jeton dans un cookie lisible et sa résolution depuis l'en-tête, et prend en charge les particularités des SPA décrites dans la documentation de référence. On le préfère à la configuration manuelle dès qu'il est disponible ; la forme détaillée reste utile pour comprendre le mécanisme et pour le code écrit avec des versions plus anciennes. Depuis Spring Security 6, le jeton est chargé de façon différée : le cookie n'est écrit que lorsqu'un traitement accède au jeton. Une route dédiée, appelée au démarrage de la SPA, force sa création.

```java
@RestController
class CsrfController {

    @GetMapping("/api/csrf")
    CsrfToken csrf(CsrfToken jeton) {
        return jeton;
    }
}
```

Côté client, axios gère ce schéma nativement pour les requêtes de même origine : il lit le cookie `XSRF-TOKEN` et ajoute l'en-tête `X-XSRF-TOKEN`. Avec `fetch`, on le fait soi-même.

```typescript
function lireCookie(nom: string): string | undefined {
  return document.cookie
    .split("; ")
    .find((c) => c.startsWith(`${nom}=`))
    ?.split("=")[1];
}

export async function appelerApi(url: string, init: RequestInit = {}): Promise<Response> {
  const methode = (init.method ?? "GET").toUpperCase();
  const entetes = new Headers(init.headers);
  if (!["GET", "HEAD", "OPTIONS"].includes(methode)) {
    const jeton = lireCookie("XSRF-TOKEN");
    if (jeton) {
      entetes.set("X-XSRF-TOKEN", decodeURIComponent(jeton));
    }
  }
  return fetch(url, { ...init, headers: entetes, credentials: "same-origin" });
}

await fetch("/api/csrf", { credentials: "same-origin" });
```

On peut **désactiver** CSRF en connaissance de cause dans un cas précis : une API purement Bearer, sans état, où aucun cookie ni mécanisme ambiant n'authentifie la requête, comme celles des chapitres 24 et 25. On l'écrit explicitement avec `csrf(csrf -> csrf.disable())`, idéalement avec un commentaire qui justifie ce choix. Dès qu'un cookie authentifie, même en partie, la protection doit rester active.

## CORS avec Spring Security

Le chapitre 13 a présenté CORS : le navigateur bloque la lecture d'une réponse d'une autre origine sauf si le serveur l'autorise par des en-têtes `Access-Control-Allow-*`, et, pour les requêtes non simples, comme un `POST` en JSON ou une requête avec un en-tête `Authorization`, il envoie d'abord une **requête préliminaire** `OPTIONS`. CORS n'est pas une protection du serveur mais un assouplissement contrôlé de la politique de même origine du navigateur.

Avec Spring Security, l'ordre compte. La requête préliminaire ne porte **ni cookie ni en-tête `Authorization`** : le navigateur ne les joint qu'à la requête réelle. Si la chaîne de sécurité exige une authentification avant que CORS ne soit traité, l'`OPTIONS` reçoit un 401 sans en-têtes CORS, et le navigateur affiche une erreur CORS alors que la vraie cause est l'authentification. C'est l'une des erreurs les plus déroutantes vues du front. La solution est d'activer CORS **dans** Spring Security : le `CorsFilter` est placé avant les filtres d'authentification, répond lui-même aux requêtes préliminaires valides et ajoute les en-têtes aux réponses.

```java
@Bean
SecurityFilterChain securiteApi(HttpSecurity http) throws Exception {
    http
            .cors(Customizer.withDefaults())
            .authorizeHttpRequests(autorisations -> autorisations.anyRequest().authenticated())
            .oauth2ResourceServer(oauth2 -> oauth2.jwt(Customizer.withDefaults()))
            .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            .csrf(csrf -> csrf.disable());
    return http.build();
}

@Bean
CorsConfigurationSource corsConfigurationSource() {
    var configuration = new CorsConfiguration();
    configuration.setAllowedOrigins(List.of("https://boutique.exemple", "http://localhost:5173"));
    configuration.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE"));
    configuration.setAllowedHeaders(List.of("Authorization", "Content-Type"));
    configuration.setExposedHeaders(List.of("Location"));
    configuration.setMaxAge(Duration.ofHours(1));

    var source = new UrlBasedCorsConfigurationSource();
    source.registerCorsConfiguration("/api/**", configuration);
    return source;
}
```

`cors(Customizer.withDefaults())` utilise le bean `CorsConfigurationSource` déclaré. On liste les origines exactes : un joker `*` est interdit avec `setAllowCredentials(true)`, nécessaire si la SPA envoie des cookies vers une autre origine, et il ouvrirait l'API à n'importe quel site. `setExposedHeaders` rend lisibles par JavaScript des en-têtes comme `Location`. `setMaxAge` permet au navigateur de mettre en cache le résultat de la requête préliminaire. L'origine de développement est mieux placée dans la configuration d'un profil, selon le chapitre 5, que codée en dur. Enfin, si la SPA et l'API partagent la même origine, par exemple derrière un proxy inverse ou un BFF, CORS n'a tout simplement pas lieu d'être.

## Checklist de sécurité d'une API

Les mécanismes de Spring Security ne couvrent qu'une partie des risques. Une API sérieuse vérifie aussi les points suivants, dont beaucoup renvoient à des chapitres précédents.

| Domaine | Vérification |
| --- | --- |
| Validation | toutes les entrées sont validées par Bean Validation, comme au chapitre 10, et les DTO n'exposent que les champs modifiables, contre l'affectation de masse |
| Autorisation | chaque route a une règle explicite, `anyRequest()` ferme le reste, et la propriété des ressources est vérifiée contre les IDOR |
| Erreurs | les réponses suivent le format `ProblemDetail` du chapitre 11, sans trace de pile, message SQL ni détail interne |
| Limitation de débit | les routes sensibles, connexion et création de compte en tête, sont limitées par une passerelle, un proxy inverse ou une bibliothèque comme Bucket4j |
| En-têtes | les en-têtes par défaut du chapitre 24 sont conservés, HTTPS est imposé, une Content Security Policy protège les pages servies |
| Secrets | aucun secret dans le dépôt Git ; ils viennent de variables d'environnement ou d'un coffre, selon les chapitres 5 et 34 |
| Journaux | aucun jeton, mot de passe ou donnée personnelle inutile dans les journaux |
| Dépendances | les bibliothèques sont mises à jour et analysées automatiquement pour les vulnérabilités connues |
| Exposition technique | les points de terminaison d'Actuator, présentés au chapitre 33, et la documentation OpenAPI du chapitre 12 ne sont pas publics en production sans raison |
| CSRF et CORS | CSRF est actif dès qu'un cookie authentifie, et CORS n'autorise que des origines listées |

Cette liste reprend l'esprit du Top 10 des risques des API publié par l'OWASP, qu'on consultera pour une revue complète. Aucune case ne se coche une fois pour toutes : la sécurité se vérifie par des tests automatisés et se revoit à chaque évolution de l'API.

<aside class="key-takeaways">

`@EnableMethodSecurity`, qui remplace `@EnableGlobalMethodSecurity`, active `@PreAuthorize` et `@PostAuthorize`, dont les expressions SpEL utilisent `hasRole`, `hasAuthority`, les paramètres préfixés par `#` et des beans d'autorisation appelés par `@nom` ; `@Secured` et `@RolesAllowed` sont des formes plus anciennes limitées aux rôles. Comme `@Transactional`, ces annotations reposent sur des proxies et sont ignorées en auto-invocation et sur les méthodes privées. L'autorisation métier fine, comme la propriété d'une commande, se place dans un bean d'autorisation ou dans le domaine, en renvoyant 404 plutôt que 403 pour éviter de révéler l'existence des ressources. CSRF exploite l'envoi automatique des cookies ; Spring Security le bloque par défaut, une SPA à cookie utilise un cookie `XSRF-TOKEN` lisible et l'en-tête `X-XSRF-TOKEN`, et seule une API purement Bearer peut désactiver la protection. SameSite renforce cette défense sans la remplacer. CORS doit être activé dans Spring Security avec un `CorsConfigurationSource`, pour que les requêtes préliminaires `OPTIONS`, dépourvues d'authentification, ne soient pas rejetées. Une checklist couvrant validation, erreurs, limitation de débit, en-têtes et secrets complète ces mécanismes.

</aside>
