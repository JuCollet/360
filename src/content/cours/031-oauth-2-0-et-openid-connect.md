---
numero: 31
titre: "OAuth 2.0 et OpenID Connect"
objectif: "Comprendre les flows, PKCE, et la différence entre autorisation et authentification."
partie: "III"
---

Le bouton « Se connecter avec Google » et l'écran « Cette application souhaite accéder à votre agenda » reposent sur deux protocoles empilés. **OAuth 2.0** délègue un accès : il permet à une application d'agir sur des données d'un utilisateur, dans des limites précises. **OpenID Connect**, construit au-dessus, ajoute l'identité : il permet à l'application de savoir qui s'est connecté. La confusion entre les deux est à l'origine de failles réelles, et la plupart des difficultés du sujet viennent du fait que tout se passe à travers des redirections du navigateur, un canal que l'attaquant peut observer ou manipuler.

## Le problème que résout OAuth

Avant OAuth, une application qui voulait lire les contacts d'un utilisateur lui demandait simplement son mot de passe de messagerie. Elle obtenait alors un accès total, impossible à limiter à la lecture des contacts, impossible à retirer sans changer le mot de passe, et le mot de passe lui-même circulait et était stocké chez un tiers. **OAuth 2.0** est un protocole de **délégation d'autorisation** : l'utilisateur accorde à une application un accès limité à ses ressources, sans jamais lui donner son mot de passe. L'accès est matérialisé par un **jeton d'accès**, borné par des **scopes** qui décrivent ce qui est permis (lire l'agenda, mais pas le modifier) et par une durée de vie. L'utilisateur peut retirer cet accès à tout moment depuis son compte, sans toucher à son mot de passe.

L'analogie habituelle est la clé de voiturier : elle permet de démarrer et de garer la voiture, mais pas d'ouvrir le coffre ni la boîte à gants. Le propriétaire ne prête pas son trousseau complet.

## Les quatre rôles

- **Le propriétaire de la ressource** : l'utilisateur, qui possède les données et donne son consentement.
- **Le client** : l'application qui veut accéder aux données. Le terme désigne l'application, pas le navigateur.
- **Le serveur d'autorisation** : il authentifie l'utilisateur, recueille son consentement et délivre les jetons. Google, Microsoft Entra ID, Keycloak, Auth0 ou Okta jouent ce rôle.
- **Le serveur de ressources** : l'API qui accepte les jetons d'accès et sert les données.

Le client doit être **enregistré** auprès du serveur d'autorisation : il reçoit un identifiant (`client_id`), éventuellement un secret, et déclare les URL de retour autorisées. Cet enregistrement est le socle de la confiance : le serveur d'autorisation ne renverra jamais de code vers une URL qui n'a pas été déclarée.

## Authorization Code avec PKCE

Le flow recommandé aujourd'hui pour presque tous les cas impliquant un utilisateur est l'**Authorization Code**, complété par **PKCE** :

1. Le client génère deux valeurs aléatoires, un `state` et un `code_verifier`, et calcule le `code_challenge`, empreinte SHA-256 du `code_verifier`. Il redirige ensuite le navigateur vers le serveur d'autorisation avec son identifiant, les scopes demandés, l'URL de retour, le `state` et le `code_challenge`.
2. L'utilisateur s'authentifie chez le serveur d'autorisation, qui lui affiche l'écran de consentement. Le client ne voit jamais le mot de passe.
3. Le serveur d'autorisation redirige le navigateur vers l'URL de retour avec un **code d'autorisation** court, à usage unique, et le `state`.
4. Le client vérifie que le `state` est celui qu'il a émis, puis échange le code contre les jetons par un **appel direct** au serveur d'autorisation, de serveur à serveur ou depuis l'application, en joignant le `code_verifier`.

```javascript
GET /authorize?response_type=code&client_id=app-agenda
    &redirect_uri=https://app.exemple.com/retour
    &scope=openid%20calendar.read&state=Xy7...&code_challenge=E9Mel...
    &code_challenge_method=S256

POST /token
grant_type=authorization_code&code=SplxlO...&redirect_uri=https://app.exemple.com/retour
&client_id=app-agenda&code_verifier=dBjftJ...
```

L'intérêt de ce découpage en deux temps est que les jetons ne passent jamais par l'URL. Seul le code y transite, et ce code ne vaut rien seul. Les URL fuient de nombreuses manières : historique du navigateur, journaux des serveurs et des proxys, en-tête `Referer`, extensions installées, applications mobiles capables d'intercepter un schéma d'URL personnalisé.

**PKCE** (Proof Key for Code Exchange) ferme la dernière faille : un code intercepté. Le serveur d'autorisation a mémorisé le `code_challenge` reçu au départ ; à l'échange, il exige le `code_verifier` et vérifie que son empreinte correspond. Comme l'empreinte est à sens unique, l'attaquant qui a vu passer le `code_challenge` et le code ne peut pas en déduire le `code_verifier`, resté dans l'application. PKCE a été créé pour les applications mobiles et monopages, qui ne peuvent pas garder de secret, mais il est désormais recommandé pour tous les clients, y compris ceux qui ont un secret.

Le **`state`**, vérifié au retour, joue le rôle d'un jeton anti-CSRF pour le flow. Sans lui, un attaquant pourrait faire arriver sur l'URL de retour de la victime un code obtenu avec **son propre** compte, et la victime se retrouverait connectée au compte de l'attaquant, la variante de connexion du CSRF vue au chapitre 29.

## L'URL de retour, point sensible

L'URL de retour, `redirect_uri`, est l'endroit où le serveur d'autorisation envoie le code. Si un attaquant peut la modifier, il reçoit le code. Le serveur doit donc la comparer **exactement** à celles déclarées à l'enregistrement, sans motif ni joker : une comparaison par préfixe accepte `https://app.exemple.com/retour/../redirection?vers=...`, et si l'application contient une redirection ouverte, le code finit chez l'attaquant. C'est l'une des failles les plus fréquentes dans les implémentations réelles, et une bonne raison de ne jamais laisser de redirection ouverte dans une application qui utilise OAuth.

## Les flows abandonnés et les autres

- **Implicit** : le serveur renvoyait directement le jeton d'accès dans le fragment de l'URL, sans code ni échange. Il a été conçu à une époque où les applications monopages ne pouvaient pas faire d'appel entre origines vers le serveur d'autorisation. Le jeton exposé dans l'URL, sans possibilité de lier la réponse au client, l'a rendu obsolète : il est abandonné au profit de l'Authorization Code avec PKCE.
- **Resource Owner Password Credentials** : le client recueille lui-même l'identifiant et le mot de passe, et les envoie au serveur d'autorisation. Il réintroduit exactement le problème qu'OAuth devait résoudre, empêche la double authentification et le SSO, et est déconseillé.
- **Client Credentials** : de machine à machine, sans utilisateur. Un service s'authentifie avec ses propres identifiants pour appeler une autre API, par exemple un traitement nocturne qui interroge un service de facturation.
- **Device Code** : pour les appareils sans clavier pratique, comme une télévision ou un outil en ligne de commande. L'appareil affiche un code court et une URL, l'utilisateur termine la connexion sur son téléphone, et l'appareil interroge régulièrement le serveur jusqu'à obtenir ses jetons.

Le flow de **rafraîchissement** complète l'ensemble : le client échange un refresh token contre un nouveau jeton d'accès, avec la rotation décrite au chapitre 30.

## Clients publics et clients confidentiels

Un **client confidentiel** s'exécute sur un serveur et peut garder un secret : il s'authentifie auprès du serveur d'autorisation lors de l'échange du code, avec un secret ou, mieux, une clé privée. Un **client public** s'exécute chez l'utilisateur, application monopage ou mobile : tout ce qu'il contient peut être extrait, en lisant le bundle JavaScript ou en décompilant l'application. Un secret de client dans une application React n'est donc pas un secret.

Cette limite a deux conséquences. D'une part, PKCE est indispensable pour les clients publics, puisque c'est la seule preuve qu'ils peuvent apporter. D'autre part, les jetons obtenus par un client public vivent dans le navigateur, avec les risques de stockage étudiés au chapitre 30. D'où l'architecture **BFF** : un petit backend sur la même origine mène le flow en tant que client confidentiel, garde les jetons, et ne remet au navigateur qu'un cookie d'authentification `HttpOnly`. Pour le frontend, la connexion se résume à une redirection vers une route du backend.

## Autorisation n'est pas authentification

Un jeton d'accès dit « le porteur de ce jeton peut lire tel agenda ». Il ne dit pas de façon fiable **qui** est l'utilisateur, ni **à quelle application** il a été délivré. Certains jetons d'accès sont opaques, d'autres sont des JWT dont le contenu n'est destiné qu'au serveur de ressources, et le client n'est pas censé les interpréter.

Utiliser un jeton d'accès comme preuve d'identité crée une faille classique. Une application malveillante, à laquelle la victime s'est connectée pour une raison quelconque, obtient un jeton d'accès légitime au nom de la victime. Elle le présente ensuite à une autre application qui accepte « un jeton d'accès Google valide » comme preuve de connexion. Cette application vérifie que le jeton est valide et que l'API répond, et conclut que c'est bien la victime qui se connecte. Le jeton n'avait pourtant jamais été émis pour elle. C'est précisément le manque qu'OpenID Connect vient combler.

## OpenID Connect

**OIDC** est une couche d'**authentification** au-dessus d'OAuth 2.0. En ajoutant le scope `openid` à la demande, le client reçoit, en plus du jeton d'accès, un **ID token** : un JWT signé par le serveur d'autorisation, appelé dans ce contexte fournisseur d'identité, et **destiné au client**. Ses champs principaux sont :

- `iss` : le fournisseur qui l'a émis ;
- `sub` : l'identifiant **stable** de l'utilisateur chez ce fournisseur. C'est la paire `iss` et `sub`, et non l'adresse électronique qui peut changer ou être réattribuée, qui identifie un compte ;
- `aud` : l'identifiant du client auquel il est destiné ;
- `exp` et `iat` : les dates d'expiration et d'émission ;
- `nonce` : une valeur aléatoire envoyée par le client au départ et renvoyée dans le jeton, qui empêche de rejouer un ID token d'une autre connexion.

Le client vérifie l'ID token comme tout JWT, selon les règles du chapitre 30 : signature avec les clés publiées par le fournisseur, `iss`, `aud` égal à son propre identifiant, expiration et `nonce`. C'est la vérification de `aud` qui bloque l'attaque décrite plus haut : un ID token émis pour une autre application est refusé.

OIDC standardise aussi la **découverte** : le document `/.well-known/openid-configuration` décrit les adresses du fournisseur, les algorithmes acceptés et l'emplacement des clés publiques. Une bibliothèque n'a besoin que de l'URL de l'émetteur pour se configurer. Le point **`userinfo`** renvoie les informations de profil à partir d'un jeton d'accès, et des mécanismes de déconnexion permettent de fermer la connexion chez le fournisseur et de prévenir les applications.

La répartition des rôles est donc claire : l'**ID token** sert au client à savoir qui s'est connecté, et il ne doit jamais être envoyé à une API ; le **jeton d'accès** sert à appeler une API, et le client ne doit pas s'en servir pour identifier l'utilisateur.

## Le SSO et la fédération

Une fois la connexion établie chez le fournisseur d'identité, celui-ci conserve sa propre connexion avec le navigateur. Quand une deuxième application de la même organisation lance le flow, le fournisseur reconnaît l'utilisateur et renvoie immédiatement un code, sans redemander le mot de passe : c'est le **SSO**. Dans les entreprises, OIDC coexiste avec SAML, plus ancien et fondé sur XML, qui remplit le même rôle pour de nombreuses applications métier. Le fournisseur peut lui-même déléguer à un autre, par exemple un Keycloak interne qui accepte les comptes d'un annuaire d'entreprise : on parle de fédération d'identité.

## Pièges fréquents

- **Écrire son propre client OAuth** au lieu d'utiliser une bibliothèque certifiée : les vérifications à faire sont nombreuses et subtiles.
- **Demander trop de scopes** : un client qui n'a besoin que de l'identité ne demande que `openid`, `profile` et `email`. Un jeton aux droits larges est un trophée pour un attaquant.
- **Confondre les audiences** : une API doit vérifier que le jeton d'accès lui est destiné, faute de quoi un jeton obtenu pour un service peu sensible ouvre un service critique.
- **Identifier un utilisateur par son adresse électronique** plutôt que par `iss` et `sub`, ce qui permet de se faire passer pour quelqu'un auprès d'un fournisseur qui ne vérifie pas les adresses.

<aside class="retenir">

OAuth 2.0 délègue un accès limité par des scopes, sans partager le mot de passe ; OpenID Connect ajoute l'identité avec l'ID token, destiné au client. Le flow recommandé est l'Authorization Code avec PKCE : les jetons ne passent jamais par l'URL, et un code intercepté est inutilisable sans le `code_verifier`. Le `state` protège le flow contre le CSRF, le `nonce` protège l'ID token contre le rejeu, et l'URL de retour doit être comparée exactement. Implicit et Password sont abandonnés. Un client public ne garde aucun secret, d'où le BFF. Un jeton d'accès autorise, il n'authentifie pas.

</aside>
