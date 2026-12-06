---
book: "spring-boot"
number: 24
title: "Spring Security"
goal: "Comprendre la chaîne de filtres de sécurité, l'authentification et l'autorisation."
part: "La sécurité"
---

Côté front, la sécurité se vit surtout à travers ses effets : une redirection vers la page de connexion, un jeton à joindre aux requêtes, une erreur 401 à intercepter, un bouton masqué pour un utilisateur sans droit. Mais masquer un bouton ne protège rien : la seule protection réelle est celle du serveur, qui doit refuser la requête quel que soit le client qui l'envoie. Dans l'écosystème Spring, cette protection est assurée par **Spring Security**, un framework puissant, réputé difficile parce qu'il fait beaucoup de choses implicitement. Ce chapitre en donne le modèle mental : ce que fait le starter dès son ajout, la chaîne de filtres qui traite chaque requête, les objets qui représentent l'utilisateur authentifié, la configuration moderne par beans `SecurityFilterChain`, la gestion des utilisateurs et des mots de passe, le choix entre session et API sans état, la distinction entre 401 et 403, les en-têtes ajoutés par défaut, et la façon de tester et de déboguer. Les chapitres 25 et 26 s'appuieront sur ces bases pour les jetons JWT, la sécurité par méthode, CSRF et CORS.

## Authentification, autorisation et comportement par défaut

Deux questions distinctes structurent toute la sécurité. L'**authentification** répond à « qui es-tu ? » : vérifier un mot de passe, un jeton, un certificat. L'**autorisation** répond à « as-tu le droit ? » : cet utilisateur authentifié peut-il supprimer cette commande ? Une requête doit franchir les deux étapes, dans cet ordre. On les confond souvent, et les codes HTTP correspondants aussi : on y reviendra.

Il suffit d'ajouter la dépendance `spring-boot-starter-security` pour que l'application change radicalement de comportement. L'auto-configuration du chapitre 4 applique des réglages prudents par défaut :

- **toutes** les routes exigent une authentification, y compris celles qui fonctionnaient librement la veille ;
- un utilisateur unique nommé `user` est créé en mémoire, avec un mot de passe aléatoire affiché dans les journaux au démarrage ;
- une page de connexion par formulaire est générée à l'adresse `/login`, avec une déconnexion à `/logout`, et l'authentification HTTP Basic est acceptée ;
- la protection CSRF, les en-têtes de sécurité et la protection contre la fixation de session sont actifs.

L'utilisateur généré ne sert qu'aux premiers essais ; les propriétés `spring.security.user.name` et `spring.security.user.password` permettent de le fixer, et il disparaît dès que l'application déclare sa propre source d'utilisateurs. Cette posture « tout est fermé » est volontaire : on ouvre ensuite explicitement ce qui doit l'être, plutôt que d'oublier de fermer une route sensible.

## Une chaîne de filtres dans la chaîne de servlet

Le chapitre 7 a montré qu'une requête traverse une chaîne de **filtres de servlet** avant d'atteindre le `DispatcherServlet` de Spring MVC. Spring Security s'insère à cet endroit, et c'est essentiel à comprendre : la sécurité agit **avant** les contrôleurs, au niveau des filtres, et non dans Spring MVC.

Le conteneur de servlets ne connaît pas les beans Spring. Spring Boot y enregistre donc un unique filtre, un `DelegatingFilterProxy`, dont le seul rôle est de déléguer à un bean nommé `springSecurityFilterChain`. Ce bean est un `FilterChainProxy`, qui contient une ou plusieurs `SecurityFilterChain`. Pour chaque requête, il choisit la **première** chaîne dont le critère correspond, puis fait passer la requête par les filtres de sécurité de cette chaîne, dans un ordre précis.

```
Requête HTTP
  └── filtres de servlet
        └── DelegatingFilterProxy
              └── FilterChainProxy (bean springSecurityFilterChain)
                    ├── SecurityFilterChain n° 1 : /api/**
                    │     SecurityContextHolderFilter
                    │     HeaderWriterFilter
                    │     CorsFilter
                    │     CsrfFilter
                    │     BasicAuthenticationFilter
                    │     AnonymousAuthenticationFilter
                    │     ExceptionTranslationFilter
                    │     AuthorizationFilter
                    └── SecurityFilterChain n° 2 : toutes les autres requêtes
  └── DispatcherServlet
        └── contrôleur
```

Chaque filtre a une responsabilité : restaurer le contexte de sécurité, écrire les en-têtes, traiter CORS, vérifier le jeton CSRF, authentifier selon un mécanisme donné, attribuer une identité anonyme aux requêtes non authentifiées, traduire les exceptions de sécurité en réponses HTTP, et enfin décider de l'autorisation. Les filtres d'authentification présents dépendent de la configuration : formulaire, Basic, jeton Bearer du chapitre 25.

Plusieurs `SecurityFilterChain` permettent de traiter différemment des parties de l'application : une API sans état sous `/api/**`, une console d'administration avec session et formulaire ailleurs. Chaque chaîne déclare son périmètre avec `securityMatcher`, et l'annotation `@Order` fixe l'ordre d'évaluation : la chaîne la plus spécifique passe en premier, la chaîne sans critère en dernier.

## Authentication, SecurityContext et SecurityContextHolder

Une fois l'utilisateur authentifié, Spring Security le représente par un objet `Authentication`. Il contient le **principal**, c'est-à-dire l'identité, souvent un `UserDetails` ou un JWT ; les **credentials**, comme le mot de passe, effacés après authentification ; et les **autorités**, une collection de `GrantedAuthority` comme `ROLE_ADMIN` ou `SCOPE_commandes:lire`. Les filtres d'authentification construisent une `Authentication` non vérifiée à partir de la requête et la confient à un `AuthenticationManager`, qui interroge ses `AuthenticationProvider` jusqu'à ce que l'un d'eux sache la vérifier.

L'`Authentication` vérifiée est placée dans un `SecurityContext`, lui-même accessible par la classe `SecurityContextHolder`.

```java
Authentication authentification = SecurityContextHolder.getContext().getAuthentication();
String nom = authentification.getName();
boolean estAdmin = authentification.getAuthorities().stream()
        .anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN"));
```

Par défaut, `SecurityContextHolder` stocke le contexte dans une variable `ThreadLocal`, notion que le livre consacré à Java a présentée avec les threads et la concurrence au chapitre 20 : chaque thread voit son propre contexte, ce qui fonctionne parce que, dans Spring MVC, une requête est traitée par un thread du début à la fin. Le contexte est vidé à la fin de la requête, pour qu'un thread réutilisé par le pool ne transporte pas l'identité de l'utilisateur précédent. Les threads virtuels, présentés au chapitre 22 du livre consacré à Java, ne changent rien à ce principe : chacun a ses propres variables `ThreadLocal`. Le piège apparaît quand le traitement change de thread, avec une tâche `@Async` ou un `CompletableFuture` : le nouveau thread ne voit pas le contexte. Spring Security fournit des exécuteurs délégués, comme `DelegatingSecurityContextExecutor`, qui le recopient ; le chapitre 27 y reviendra. Dans un contrôleur, on évite d'appeler `SecurityContextHolder` directement : un paramètre annoté `@AuthenticationPrincipal` est plus lisible et plus facile à tester.

## Configurer avec SecurityFilterChain

La configuration moderne déclare un ou plusieurs beans `SecurityFilterChain`, construits à partir d'un `HttpSecurity` fourni par Spring, avec un DSL à base de lambdas.

```java
@Configuration
@EnableWebSecurity
class ConfigurationSecurite {

    @Bean
    SecurityFilterChain securiteApi(HttpSecurity http) throws Exception {
        http
                .securityMatcher("/api/**")
                .authorizeHttpRequests(autorisations -> autorisations
                        .requestMatchers(HttpMethod.GET, "/api/produits/**").permitAll()
                        .requestMatchers("/api/admin/**").hasRole("ADMIN")
                        .requestMatchers(HttpMethod.DELETE, "/api/commandes/**").hasAuthority("commandes:supprimer")
                        .anyRequest().authenticated())
                .httpBasic(Customizer.withDefaults())
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .csrf(csrf -> csrf.disable());
        return http.build();
    }
}
```

Les règles de `authorizeHttpRequests` sont évaluées **dans l'ordre**, et la première qui correspond l'emporte : on écrit les plus spécifiques d'abord et l'on termine par `anyRequest()`, pour qu'aucune route n'échappe à une décision. `permitAll()` laisse passer tout le monde, `authenticated()` exige une authentification, `hasRole("ADMIN")` vérifie l'autorité `ROLE_ADMIN`, le préfixe `ROLE_` étant ajouté automatiquement, et `hasAuthority` vérifie une autorité exacte, sans préfixe. Une route publique reste soumise aux autres filtres, comme CORS ou les en-têtes. La désactivation de CSRF est ici justifiée parce que cette API est sans état et n'utilise pas de cookie de session ; le chapitre 26 explique pourquoi cette condition est décisive. Avec Spring Boot, `@EnableWebSecurity` est facultatif, l'auto-configuration l'appliquant déjà, mais il rend l'intention visible.

On rencontre encore beaucoup de code écrit dans des **formes legacy**, qu'il faut savoir reconnaître et traduire :

| Forme ancienne | Équivalent moderne |
| --- | --- |
| classe qui étend `WebSecurityConfigurerAdapter` | bean `SecurityFilterChain` |
| méthode `configure(HttpSecurity http)` redéfinie | méthode `@Bean` qui reçoit `HttpSecurity` |
| `authorizeRequests()` | `authorizeHttpRequests()` |
| `antMatchers` ou `mvcMatchers` | `requestMatchers` |
| enchaînement avec `.and()` | DSL à lambdas, une lambda par section |
| `@EnableGlobalMethodSecurity` | `@EnableMethodSecurity` |

`WebSecurityConfigurerAdapter` a disparu depuis Spring Security 6, tout comme le chaînage par `.and()` ; un projet qui les utilise encore date d'avant Spring Boot 3 et devra être migré.

## Utilisateurs et mots de passe

Pour une authentification par identifiant et mot de passe, Spring Security a besoin de deux beans. Le premier, un `UserDetailsService`, charge un utilisateur par son identifiant et renvoie un `UserDetails` : nom, mot de passe haché, autorités, état du compte.

```java
@Service
class UtilisateurDetailsService implements UserDetailsService {

    private final UtilisateurJpaRepository utilisateurs;

    UtilisateurDetailsService(UtilisateurJpaRepository utilisateurs) {
        this.utilisateurs = utilisateurs;
    }

    @Override
    public UserDetails loadUserByUsername(String email) {
        return utilisateurs.findByEmail(email)
                .map(u -> User.withUsername(u.getEmail())
                        .password(u.getMotDePasseHache())
                        .roles(u.getRoles().toArray(String[]::new))
                        .disabled(!u.isActif())
                        .build())
                .orElseThrow(() -> new UsernameNotFoundException("Utilisateur inconnu"));
    }
}
```

Le second, un `PasswordEncoder`, compare le mot de passe saisi au hachage stocké. Règle absolue : **on ne stocke jamais un mot de passe en clair**, ni chiffré de façon réversible, mais haché avec un algorithme lent et salé, conçu pour résister aux attaques par force brute. **BCrypt** est le choix par défaut ; Argon2 et PBKDF2 sont aussi disponibles.

```java
@Bean
PasswordEncoder passwordEncoder() {
    return PasswordEncoderFactories.createDelegatingPasswordEncoder();
}
```

Ce `DelegatingPasswordEncoder` préfixe chaque hachage par l'identifiant de son algorithme, sous la forme `{bcrypt}$2a$10$...`, et hache les nouveaux mots de passe avec BCrypt. Le préfixe permet de faire cohabiter plusieurs algorithmes et de migrer progressivement : un ancien hachage reste vérifiable, et l'on peut le remplacer par un hachage plus robuste à la prochaine connexion réussie. Le `DaoAuthenticationProvider` configuré par Spring utilise ces deux beans. Dans beaucoup d'applications modernes, toutefois, les mots de passe ne sont plus gérés par l'API elle-même mais par un fournisseur d'identité, sujet du chapitre 25.

## Sessions avec cookie ou API sans état

Après une authentification par formulaire, Spring Security enregistre le `SecurityContext` dans la **session HTTP** ; le navigateur reçoit un cookie `JSESSIONID` et le renvoie automatiquement à chaque requête, ce qui permet de restaurer l'utilisateur sans redemander le mot de passe. C'est le modèle des applications web classiques. Spring Security change l'identifiant de session à la connexion pour contrer la **fixation de session**, une attaque où l'on impose à la victime un identifiant connu à l'avance.

Une **API sans état** ne crée pas de session : chaque requête porte ses propres preuves d'authentification, en général un jeton dans l'en-tête `Authorization`. C'est le rôle de la politique `SessionCreationPolicy.STATELESS` de l'exemple précédent. Le serveur n'a rien à mémoriser entre deux requêtes, ce qui facilite la répartition de charge sur plusieurs instances.

| Critère | Session avec cookie | API sans état |
| --- | --- | --- |
| Preuve envoyée | cookie de session, joint par le navigateur | jeton joint explicitement par le client |
| État côté serveur | session en mémoire ou dans un stockage partagé | aucun |
| Exposition au CSRF | oui, protection nécessaire | non, si aucun cookie n'authentifie |
| Révocation | immédiate, en invalidant la session | délicate, le jeton reste valide jusqu'à expiration |
| Clients visés | navigateur | navigateur, mobile, autres services |

Le choix n'est pas idéologique. Une SPA servie par le même domaine que son API peut très bien utiliser une session et un cookie ; le chapitre 25 montrera d'ailleurs que le patron BFF revient précisément à ce modèle pour éviter de garder des jetons dans le navigateur.

## Réponses 401 et 403, vues depuis le front

Les deux codes d'erreur de sécurité ont des sens distincts, malgré le nom trompeur du premier. **401 Unauthorized** signifie en réalité « non authentifié » : aucune identité valide n'a été fournie, ou le jeton a expiré. La réponse porte un en-tête `WWW-Authenticate` qui indique le mécanisme attendu. **403 Forbidden** signifie « authentifié mais non autorisé » : l'identité est connue, mais elle n'a pas le droit d'effectuer l'opération.

C'est l'`ExceptionTranslationFilter` qui produit ces réponses. Face à une requête anonyme refusée, il appelle un `AuthenticationEntryPoint` : avec un formulaire de connexion, celui-ci redirige vers `/login` par un code 302, ce qui est déroutant pour une SPA qui attend du JSON. Face à un utilisateur authentifié refusé, il appelle un `AccessDeniedHandler`, qui renvoie 403. Pour une API, on remplace la redirection par une réponse 401 explicite.

```java
http.exceptionHandling(erreurs -> erreurs
        .authenticationEntryPoint(new HttpStatusEntryPoint(HttpStatus.UNAUTHORIZED)));
```

On peut aussi écrire un point d'entrée qui renvoie un `ProblemDetail`, pour rester cohérent avec le format d'erreur du chapitre 11. Comme ces exceptions surviennent dans les filtres, avant le `DispatcherServlet`, un `@RestControllerAdvice` ne les intercepte pas : c'est une source de confusion fréquente.

Côté front, les deux codes appellent des réactions différentes. Un 401 signifie qu'il faut renouveler la session ou le jeton, puis rediriger vers la connexion si c'est impossible. Un 403 ne doit surtout pas déclencher de nouvelle connexion, qui ne changerait rien : on affiche un message d'accès refusé.

```typescript
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    if (axios.isAxiosError(error)) {
      if (error.response?.status === 401) {
        window.location.assign("/connexion");
      } else if (error.response?.status === 403) {
        notifier("Vous n'avez pas les droits nécessaires pour cette action.");
      }
    }
    return Promise.reject(error);
  },
);
```

## En-têtes de sécurité ajoutés par défaut

Le `HeaderWriterFilter` ajoute à chaque réponse des en-têtes qui activent des protections du navigateur :

- `X-Content-Type-Options: nosniff` empêche le navigateur de deviner un type de contenu différent de celui annoncé ;
- `X-Frame-Options: DENY` interdit l'affichage de la page dans une iframe, contre le détournement de clic ;
- `Cache-Control: no-cache, no-store, max-age=0, must-revalidate`, accompagné de `Pragma` et `Expires`, empêche la mise en cache de réponses potentiellement sensibles ;
- `Strict-Transport-Security`, uniquement sur les requêtes HTTPS, demande au navigateur de n'utiliser que HTTPS pour ce domaine ;
- `X-XSS-Protection: 0` désactive un ancien filtre des navigateurs, jugé plus dangereux qu'utile.

La **Content Security Policy**, très efficace contre les injections de script, n'est pas ajoutée par défaut car elle dépend de chaque application ; on la configure avec `headers(h -> h.contentSecurityPolicy(csp -> csp.policyDirectives("default-src 'self'")))`. Le cache désactivé peut surprendre pour des ressources publiques : on le réactive au cas par cas, par exemple avec des en-têtes `Cache-Control` explicites dans le contrôleur. Ces en-têtes concernent surtout les pages servies au navigateur ; pour une API JSON pure, ils restent inoffensifs et utiles.

## Tester, lire et déboguer

La sécurité se teste comme le reste, et c'est indispensable : une règle d'autorisation mal ordonnée ne se voit pas en développement. Le module `spring-security-test` fournit l'annotation `@WithMockUser`, qui place un utilisateur fictif dans le contexte de sécurité d'un test, et des post-processeurs pour MockMvc qui simulent un utilisateur, une authentification Basic ou un jeton CSRF. Le chapitre 32 montrera ces outils en détail, avec un principe simple : pour chaque route sensible, un test vérifie l'accès autorisé, un test vérifie le 401 sans authentification, et un test vérifie le 403 avec un rôle insuffisant.

Pour **lire** une configuration existante, on commence par lister les beans `SecurityFilterChain` et leur `securityMatcher`, puis on lit les règles d'autorisation de haut en bas. Pour **déboguer**, on augmente le niveau de journalisation de Spring Security.

```yaml
logging:
  level:
    org.springframework.security: TRACE
```

Au démarrage, les journaux listent chaque chaîne de filtres avec ses filtres dans l'ordre. Pour chaque requête, ils indiquent quelle chaîne a été choisie, quels filtres ont été traversés, quelle authentification a été établie et pourquoi l'accès a été accordé ou refusé. Ce niveau est très bavard : on le réserve au développement. Les causes les plus fréquentes d'un refus inattendu sont une règle trop large placée avant une règle spécifique, une chaîne qui intercepte des requêtes qui ne lui étaient pas destinées, un préfixe `ROLE_` en trop ou manquant, et un CSRF actif sur une API appelée en `POST` qui renvoie alors 403.

<aside class="key-takeaways">

L'authentification établit l'identité, l'autorisation vérifie les droits ; ajouter le starter de Spring Security ferme toutes les routes, crée un utilisateur de test et une page de connexion. La sécurité s'exécute dans les filtres de servlet, avant Spring MVC : un `DelegatingFilterProxy` délègue au `FilterChainProxy`, qui choisit la première `SecurityFilterChain` correspondante et fait traverser ses filtres dans un ordre précis. L'utilisateur authentifié est une `Authentication`, avec principal et autorités, rangée dans un `SecurityContext` lié au thread par `SecurityContextHolder`. On configure des beans `SecurityFilterChain` avec `authorizeHttpRequests`, des règles évaluées dans l'ordre, et l'on reconnaît les formes legacy comme `WebSecurityConfigurerAdapter` et `.and()`. Les mots de passe sont hachés avec BCrypt via un `DelegatingPasswordEncoder` et chargés par un `UserDetailsService`. On choisit entre session avec cookie et API sans état, on distingue 401 et 403 côté serveur comme côté front, on profite des en-têtes ajoutés par défaut, et l'on teste et débogue avec `spring-security-test` et la journalisation en `TRACE`.

</aside>
