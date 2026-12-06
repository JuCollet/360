---
book: "spring-boot"
number: 25
title: "Resource server OAuth2 et JWT"
goal: "Protéger une API appelée par un front React avec des jetons JWT émis par un fournisseur d'identité."
part: "La sécurité"
---

Dans beaucoup d'architectures actuelles, l'API ne gère plus elle-même les mots de passe. La SPA React délègue la connexion à un **fournisseur d'identité** compatible OpenID Connect, comme Keycloak, Microsoft Entra ID ou Auth0 : l'utilisateur s'authentifie chez lui, la SPA reçoit un jeton d'accès, et l'envoie à l'API dans l'en-tête `Authorization: Bearer ...`. Côté front, on connaît bien ce parcours, souvent pris en charge par une bibliothèque comme `oidc-client-ts` : redirection vers le fournisseur, retour avec un code, échange contre des jetons, renouvellement silencieux. Ce chapitre se place de l'autre côté : l'API qui reçoit ce jeton. Il rappelle les rôles d'OAuth 2.0, détaille la structure d'un JWT et sa vérification, configure Spring Security en **resource server**, transforme les claims en autorités, puis aborde les jetons opaques, la propagation vers d'autres services, le patron BFF qui gagne du terrain pour les SPA, les erreurs courantes et les tests.

## Le scénario et les rôles d'OAuth 2.0

OAuth 2.0 est un cadre de **délégation d'autorisation** ; OpenID Connect, ou OIDC, y ajoute une couche d'**identité**, avec un jeton d'identité et des informations standard sur l'utilisateur. Le vocabulaire d'OAuth distingue quatre rôles.

| Rôle | Définition | Dans le scénario |
| --- | --- | --- |
| Resource owner | propriétaire des données, qui consent | l'utilisateur de la boutique |
| Client | application qui demande l'accès au nom de l'utilisateur | la SPA React |
| Authorization server | serveur qui authentifie et délivre les jetons | Keycloak, Entra ID, Auth0 |
| Resource server | API qui protège les ressources et vérifie les jetons | l'API Spring Boot |

Pour une SPA, le flux recommandé est l'**Authorization Code avec PKCE**. La SPA génère un secret aléatoire, le `code_verifier`, et en envoie l'empreinte, le `code_challenge`, en redirigeant l'utilisateur vers le serveur d'autorisation. Après connexion, le navigateur revient sur la SPA avec un code à usage unique, que la SPA échange contre les jetons en présentant le `code_verifier` d'origine. Un code intercepté est inutilisable sans ce secret. L'ancien flux implicite, qui renvoyait directement le jeton dans l'URL, est aujourd'hui déconseillé.

La SPA reçoit trois jetons possibles : un **jeton d'identité**, destiné à la SPA elle-même pour connaître l'utilisateur ; un **jeton d'accès**, destiné à l'API ; et éventuellement un **jeton de rafraîchissement**, pour en obtenir de nouveaux. Seul le jeton d'accès doit être envoyé à l'API. Du point de vue du resource server, tout le flux de connexion est invisible : il reçoit une requête avec un jeton, et doit décider s'il lui fait confiance.

## Anatomie d'un JWT et vérification par JWKS

Le jeton d'accès est très souvent un **JWT** (JSON Web Token) : trois parties encodées en Base64URL et séparées par des points, l'en-tête, la charge utile et la signature.

```json
{
  "alg": "RS256",
  "typ": "JWT",
  "kid": "cle-2026-01"
}
```

```json
{
  "iss": "https://auth.boutique.exemple/realms/boutique",
  "sub": "4f1c2a9e-7b3d-4c8e-9a51-2d6f0e8b1c73",
  "aud": "api-boutique",
  "exp": 1767261600,
  "iat": 1767261300,
  "scope": "openid commandes:lire commandes:ecrire",
  "email": "client@exemple.be",
  "realm_access": { "roles": ["client", "support"] }
}
```

Les **claims** standard ont des rôles précis : `iss` désigne l'émetteur, `sub` l'identifiant stable de l'utilisateur chez cet émetteur, `aud` le ou les destinataires prévus, `exp` et `iat` les instants d'expiration et d'émission en secondes depuis l'époque Unix, et `scope` les permissions accordées au client. Les autres claims, comme `email` ou `realm_access`, dépendent du fournisseur.

La charge utile n'est **pas chiffrée** : n'importe qui peut la décoder, comme le fait un outil en ligne de décodage de JWT. Sa valeur tient à la **signature**. Le serveur d'autorisation signe le jeton avec sa clé privée, ici en RS256 ; l'API vérifie la signature avec la clé publique correspondante. Si un seul caractère de la charge utile change, la vérification échoue. L'API n'a donc besoin d'aucun secret partagé, ni d'appeler le serveur d'autorisation à chaque requête : la vérification est locale.

Les clés publiques sont publiées par le serveur d'autorisation dans un document **JWKS** (JSON Web Key Set), à une adresse découverte via son document de métadonnées OIDC, servi sous le chemin `/.well-known/openid-configuration`. Le champ `kid` de l'en-tête indique quelle clé a signé le jeton, ce qui permet au fournisseur de faire tourner ses clés : l'API recharge le JWKS quand elle rencontre un `kid` inconnu.

## Configurer le resource server

Spring Security fournit un support complet du resource server, apporté par le starter dédié de Spring Boot : `spring-boot-starter-security-oauth2-resource-server` depuis Spring Boot 4, qui a renommé plusieurs starters, et `spring-boot-starter-oauth2-resource-server` en 3.x, ancien nom toujours accepté mais déprécié dans Boot 4. Le starter client utilisé plus loin par le BFF suit la même règle : `spring-boot-starter-security-oauth2-client` en Boot 4. La configuration minimale tient en une propriété.

```yaml
spring:
  security:
    oauth2:
      resourceserver:
        jwt:
          issuer-uri: https://auth.boutique.exemple/realms/boutique
          audiences: api-boutique
```

À partir de `issuer-uri`, Spring Security lit les métadonnées du fournisseur, y trouve l'adresse du JWKS, et configure un `JwtDecoder` qui, pour chaque requête, vérifie automatiquement la **signature**, l'**expiration** et la date de début de validité avec une tolérance d'une minute par défaut, ainsi que l'**émetteur**, qui doit être exactement celui configuré. La propriété `audiences` ajoute la vérification de l'**audience**, indispensable : sans elle, un jeton émis par le même fournisseur pour une tout autre application serait accepté par l'API. Si l'on préfère ne pas dépendre de la découverte au démarrage, la propriété `jwk-set-uri` indique directement l'adresse du JWKS, mais la vérification de l'émetteur doit alors être ajoutée explicitement.

La chaîne de sécurité active ensuite le mode resource server.

```java
@Configuration
@EnableWebSecurity
class ConfigurationSecurite {

    @Bean
    SecurityFilterChain securiteApi(HttpSecurity http) throws Exception {
        http
                .authorizeHttpRequests(autorisations -> autorisations
                        .requestMatchers(HttpMethod.GET, "/api/produits/**").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/commandes/**").hasAuthority("SCOPE_commandes:lire")
                        .requestMatchers("/api/admin/**").hasRole("ADMIN")
                        .anyRequest().authenticated())
                .oauth2ResourceServer(oauth2 -> oauth2.jwt(Customizer.withDefaults()))
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .csrf(csrf -> csrf.disable());
        return http.build();
    }
}
```

Un `BearerTokenAuthenticationFilter` s'ajoute à la chaîne du chapitre 24 : il extrait le jeton de l'en-tête `Authorization`, le fait décoder et valider, puis place une `JwtAuthenticationToken` dans le `SecurityContext`. Un jeton absent ou invalide produit une réponse 401 avec un en-tête `WWW-Authenticate` qui précise l'erreur, par exemple `Bearer error="invalid_token"`. L'API étant sans état et sans cookie, la désactivation de CSRF est ici légitime, comme l'expliquera le chapitre 26.

Pour une validation sur mesure, par exemple exiger un claim particulier, on déclare son propre `JwtDecoder` en ajoutant des validateurs à ceux par défaut.

```java
@Bean
JwtDecoder jwtDecoder(@Value("${spring.security.oauth2.resourceserver.jwt.issuer-uri}") String emetteur) {
    NimbusJwtDecoder decodeur = JwtDecoders.fromIssuerLocation(emetteur);
    OAuth2TokenValidator<Jwt> audience = new JwtClaimValidator<List<String>>(
            JwtClaimNames.AUD, aud -> aud != null && aud.contains("api-boutique"));
    decodeur.setJwtValidator(new DelegatingOAuth2TokenValidator<>(
            JwtValidators.createDefaultWithIssuer(emetteur), audience));
    return decodeur;
}
```

## Des claims aux autorités

Par défaut, Spring Security transforme chaque valeur du claim `scope`, ou `scp` chez certains fournisseurs, en autorité préfixée par `SCOPE_` : le jeton précédent donne `SCOPE_openid`, `SCOPE_commandes:lire` et `SCOPE_commandes:ecrire`, d'où la règle `hasAuthority("SCOPE_commandes:lire")`. Les **scopes** décrivent ce que le client a le droit de faire au nom de l'utilisateur ; les **rôles** décrivent ce que l'utilisateur a le droit de faire. Les deux sont utiles, et les rôles ne sont pas convertis automatiquement, car chaque fournisseur les place à un endroit différent.

On fournit pour cela un `JwtAuthenticationConverter`. Si les rôles se trouvent dans un claim de premier niveau, le convertisseur standard suffit.

```java
@Bean
JwtAuthenticationConverter jwtAuthenticationConverter() {
    var autorites = new JwtGrantedAuthoritiesConverter();
    autorites.setAuthoritiesClaimName("roles");
    autorites.setAuthorityPrefix("ROLE_");
    var convertisseur = new JwtAuthenticationConverter();
    convertisseur.setJwtGrantedAuthoritiesConverter(autorites);
    return convertisseur;
}
```

Keycloak place les rôles du realm dans un claim imbriqué, `realm_access.roles`. On écrit alors un convertisseur qui combine scopes et rôles.

```java
class ConvertisseurRolesKeycloak implements Converter<Jwt, Collection<GrantedAuthority>> {

    private final JwtGrantedAuthoritiesConverter scopes = new JwtGrantedAuthoritiesConverter();

    @Override
    public Collection<GrantedAuthority> convert(Jwt jwt) {
        List<GrantedAuthority> autorites = new ArrayList<>(scopes.convert(jwt));
        Map<String, Object> realmAccess = jwt.getClaimAsMap("realm_access");
        if (realmAccess != null && realmAccess.get("roles") instanceof List<?> roles) {
            roles.forEach(role -> autorites.add(
                    new SimpleGrantedAuthority("ROLE_" + role.toString().toUpperCase(Locale.ROOT))));
        }
        return autorites;
    }
}

@Bean
SecurityFilterChain securiteApi(HttpSecurity http) throws Exception {
    var convertisseur = new JwtAuthenticationConverter();
    convertisseur.setJwtGrantedAuthoritiesConverter(new ConvertisseurRolesKeycloak());
    convertisseur.setPrincipalClaimName("email");

    http
            .authorizeHttpRequests(autorisations -> autorisations
                    .requestMatchers("/api/support/**").hasRole("SUPPORT")
                    .anyRequest().authenticated())
            .oauth2ResourceServer(oauth2 -> oauth2.jwt(jwt -> jwt.jwtAuthenticationConverter(convertisseur)))
            .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            .csrf(csrf -> csrf.disable());
    return http.build();
}
```

Le jeton d'exemple produit ainsi les autorités `ROLE_CLIENT` et `ROLE_SUPPORT` en plus des scopes. `setPrincipalClaimName` choisit le claim utilisé comme nom de l'utilisateur, `sub` par défaut. On garde ces conversions centralisées : ce sont elles qui font le lien entre le vocabulaire du fournisseur et les règles de l'application, et un changement de fournisseur ne doit toucher qu'elles.

## Accéder à l'utilisateur, jetons opaques et propagation

Dans un contrôleur, l'annotation `@AuthenticationPrincipal` injecte directement le `Jwt` de l'utilisateur courant, sans passer par `SecurityContextHolder`.

```java
@RestController
@RequestMapping("/api/moi")
class MonCompteController {

    @GetMapping
    ProfilDto profil(@AuthenticationPrincipal Jwt jwt) {
        return new ProfilDto(jwt.getSubject(), jwt.getClaimAsString("email"));
    }
}
```

On identifie l'utilisateur par le claim `sub`, stable et unique chez un émetteur, plutôt que par l'adresse e-mail, qui peut changer. Pour les cas d'utilisation du chapitre 22, l'adapter web extrait ces informations et les passe au cas d'utilisation sous forme de types du domaine : le cœur métier ne doit pas recevoir un `Jwt`.

Certains fournisseurs émettent des **jetons opaques** : une simple chaîne aléatoire sans contenu lisible. L'API ne peut pas les vérifier localement ; elle doit interroger le point d'**introspection** du serveur d'autorisation à chaque requête, ou mettre la réponse en cache. Spring Security le prend en charge avec `oauth2.opaqueToken(...)` et des propriétés indiquant l'adresse d'introspection et les identifiants de l'API. Le jeton opaque se révoque instantanément, mais chaque requête coûte un appel réseau ; le JWT est plus rapide mais reste valide jusqu'à expiration, d'où des durées de vie courtes, de l'ordre de quelques minutes.

Quand l'API appelle un autre service interne, avec le `RestClient` du chapitre 14, deux situations se présentent. Si le service appelé agit **au nom de l'utilisateur** et accepte le même jeton, c'est-à-dire s'il fait partie de son audience, on peut **propager** le jeton reçu avec un intercepteur.

```java
class PropagationJeton implements ClientHttpRequestInterceptor {

    @Override
    public ClientHttpResponse intercept(HttpRequest requete, byte[] corps, ClientHttpRequestExecution execution)
            throws IOException {
        Authentication authentification = SecurityContextHolder.getContext().getAuthentication();
        if (authentification instanceof JwtAuthenticationToken jeton) {
            requete.getHeaders().setBearerAuth(jeton.getToken().getTokenValue());
        }
        return execution.execute(requete, corps);
    }
}
```

Si le service appelé n'est pas destinataire de ce jeton, ou si l'appel n'est pas lié à un utilisateur, comme une tâche planifiée, l'API obtient **son propre jeton** avec le flux **client credentials**, en tant que client OAuth2 confidentiel. Le support client de Spring Security gère l'obtention, le cache et le renouvellement de ces jetons, et fournit un intercepteur pour `RestClient` ; certains fournisseurs proposent aussi l'échange de jeton, qui produit un nouveau jeton destiné au service appelé. Comme le rappelait le chapitre 14, on ne relaie jamais un jeton utilisateur vers un tiers qui n'en est pas le destinataire.

## Le patron BFF

Garder des jetons dans le navigateur présente un risque : une faille XSS, ou une dépendance npm compromise, peut lire un jeton stocké dans `localStorage`, voire en mémoire, et l'utiliser depuis ailleurs. Les recommandations récentes de l'IETF pour les applications dans le navigateur mettent donc en avant le patron **BFF** (Backend for Frontend) : un petit serveur, servi depuis le même site que la SPA, joue le rôle de client OAuth2 **confidentiel**, conserve les jetons côté serveur, et ne donne au navigateur qu'un **cookie de session** `HttpOnly`, inaccessible à JavaScript.

Avec Spring, le BFF active `oauth2Login()`, qui implémente tout le flux Authorization Code côté serveur, et déclare le fournisseur par propriétés.

```yaml
spring:
  security:
    oauth2:
      client:
        registration:
          keycloak:
            client-id: boutique-bff
            client-secret: ${BFF_CLIENT_SECRET}
            scope: openid, profile, email, commandes:lire, commandes:ecrire
        provider:
          keycloak:
            issuer-uri: https://auth.boutique.exemple/realms/boutique
```

```java
@Bean
SecurityFilterChain securiteBff(HttpSecurity http) throws Exception {
    http
            .authorizeHttpRequests(autorisations -> autorisations
                    .requestMatchers("/", "/assets/**").permitAll()
                    .anyRequest().authenticated())
            .oauth2Login(Customizer.withDefaults())
            .logout(deconnexion -> deconnexion.logoutSuccessUrl("/"))
            .csrf(csrf -> csrf
                    .csrfTokenRepository(CookieCsrfTokenRepository.withHttpOnlyFalse())
                    .csrfTokenRequestHandler(new CsrfTokenRequestAttributeHandler()));
    return http.build();
}
```

La SPA appelle alors le BFF avec de simples requêtes `fetch` accompagnées du cookie ; le BFF relaie les appels vers les API en y joignant le jeton d'accès qu'il détient, souvent à l'aide d'une passerelle comme Spring Cloud Gateway, qui offre un filtre de relais de jeton. Le front n'a plus de bibliothèque OIDC à gérer, ni de rafraîchissement de jeton. En contrepartie, on revient à un modèle à cookie : la protection CSRF redevient obligatoire, d'où la configuration ci-dessus que le chapitre 26 détaillera, et le BFF devient un composant de plus à déployer. Les API derrière le BFF restent des resource servers configurés comme précédemment.

## Erreurs courantes et tests

La plupart des échecs d'un resource server se ramènent à quelques causes, que les journaux de Spring Security en niveau `DEBUG` et l'en-tête `WWW-Authenticate` de la réponse 401 aident à diagnostiquer.

- **Mauvais émetteur** : le claim `iss` doit être identique, caractère pour caractère, à la valeur configurée. Une barre oblique finale, un nom d'hôte interne au réseau Docker différent de l'adresse publique, ou un fournisseur derrière un proxy qui annonce une autre URL suffisent à tout refuser.
- **Audience** : un jeton émis pour un autre client, ou sans audience configurée chez le fournisseur, est refusé dès que la vérification d'audience est active. On configure le fournisseur pour inclure l'API dans `aud`.
- **Horloge** : un serveur dont l'horloge dérive rejette des jetons à peine émis ou accepte des jetons expirés au-delà de la tolérance. On synchronise les horloges plutôt que d'augmenter la tolérance.
- **Autorités** : un 403 inattendu vient souvent d'un préfixe `SCOPE_` ou `ROLE_` mal compris, ou de rôles non convertis ; on journalise les autorités obtenues pour vérifier.
- **Jeton d'identité envoyé à la place du jeton d'accès** : il est destiné à la SPA, son audience est l'identifiant du client et non l'API.

Pour les tests, `spring-security-test` fournit le post-processeur `jwt()` pour MockMvc. Il place directement une `JwtAuthenticationToken` dans le contexte, sans signature ni appel au fournisseur, avec les claims et les autorités voulus.

```java
mockMvc.perform(get("/api/moi")
                .with(jwt().jwt(j -> j.subject("utilisateur-42").claim("email", "client@exemple.be"))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.email").value("client@exemple.be"));

mockMvc.perform(get("/api/support/tickets")
                .with(jwt().authorities(new SimpleGrantedAuthority("ROLE_CLIENT"))))
        .andExpect(status().isForbidden());
```

Ce raccourci teste les règles d'autorisation et les contrôleurs ; il ne teste ni la validation du jeton ni le convertisseur d'autorités, qu'on vérifie par des tests unitaires dédiés ou par un test d'intégration avec un vrai Keycloak lancé par Testcontainers. Le chapitre 32 complétera ces techniques.

<aside class="key-takeaways">

Dans le scénario courant, une SPA obtient un jeton d'accès auprès d'un fournisseur OIDC par le flux Authorization Code avec PKCE, et l'API Spring joue le rôle de resource server qui le vérifie. Un JWT se compose d'un en-tête, d'une charge utile lisible et d'une signature ; ses claims `iss`, `sub`, `aud`, `exp` et `scope` sont vérifiés localement grâce aux clés publiques du JWKS. Avec `issuer-uri`, Spring Security valide automatiquement signature, expiration et émetteur, et la propriété `audiences` ou un validateur ajoute la vérification indispensable de l'audience. Les scopes deviennent des autorités `SCOPE_`, et un `JwtAuthenticationConverter` transforme les rôles propres au fournisseur, comme ceux de Keycloak, en autorités `ROLE_`. `@AuthenticationPrincipal Jwt` donne accès à l'utilisateur, les jetons opaques exigent une introspection, et les appels vers d'autres services propagent le jeton ou utilisent le flux client credentials. Le patron BFF, avec `oauth2Login` et un cookie de session, évite de garder des jetons dans le navigateur au prix d'une protection CSRF. Émetteur, audience et horloge expliquent la plupart des erreurs, et `jwt()` simplifie les tests.

</aside>
