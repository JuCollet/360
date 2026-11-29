---
number: 29
title: "CSRF, SameSite et CORS"
goal: "Approfondir les limites de chaque protection et ce que CORS ne fait pas."
part: "III"
---

Ces trois sujets sont souvent confondus, parce qu'ils parlent tous de requêtes entre sites. Ils répondent pourtant à des questions différentes : le **CSRF** est une attaque, **SameSite** est un attribut de cookie qui protège contre elle, et **CORS** est un mécanisme qui **assouplit** une règle de sécurité du navigateur. Les confondre mène à deux erreurs fréquentes : croire qu'une configuration CORS protège une API, et croire qu'une API protégée par SameSite n'a plus besoin d'autre chose. Pour les démêler, il faut partir de la règle de base que tous trois concernent.

## Le point de départ : la same-origin policy

Une **origine** est le triplet schéma, hôte, port : `https://app.exemple.com:443`. Deux URL sont de même origine seulement si les trois éléments sont identiques ; `http://` et `https://`, ou `app.exemple.com` et `api.exemple.com`, sont des origines différentes. La **politique de même origine** (same-origin policy) interdit à un script d'une origine de **lire** les réponses d'une autre origine, ou d'accéder à son DOM dans une iframe.

Le point essentiel est que cette politique empêche de **lire**, pas d'**envoyer**. Le Web est fait de liens entre sites : une page peut afficher une image d'un autre domaine, charger un script d'un CDN, soumettre un formulaire vers un autre site. Le navigateur envoie ces requêtes, et il y joint les cookies du site destinataire, conformément à leurs attributs. Ce que la page d'origine ne peut pas faire, c'est lire le contenu de la réponse. C'est précisément dans cet espace, entre envoyer et lire, que se loge le CSRF.

## Le CSRF

Le **CSRF** (Cross-Site Request Forgery) consiste, pour un site malveillant, à faire envoyer par le navigateur de la victime une requête vers un site où elle est connectée :

```html
<form action="https://banque.exemple/virement" method="POST">
  <input type="hidden" name="vers" value="attaquant">
  <input type="hidden" name="montant" value="1000">
</form>
<script>document.forms[0].submit()</script>
```

La victime visite la page piégée, le formulaire s'envoie tout seul, et le navigateur joint le cookie d'authentification de la banque. Le serveur voit une requête authentifiée parfaitement normale, venant du bon navigateur, avec le bon cookie. L'attaquant ne lit jamais la réponse, mais il n'en a pas besoin : l'action a eu lieu. Le formulaire peut être placé dans une iframe invisible, et la victime ne remarque rien.

Trois conditions rendent l'attaque possible. D'abord, une **authentification ambiante**, c'est-à-dire ajoutée automatiquement par le navigateur : cookies, authentification HTTP Basic, certificats client. Ensuite, une action intéressante qui modifie un état : virement, changement d'adresse électronique, ajout d'un administrateur. Enfin, des paramètres **prévisibles** : si la requête exige le mot de passe actuel ou une valeur secrète, l'attaquant ne peut pas la fabriquer.

Il en découle une conséquence importante. Une API qui exige un jeton dans l'en-tête `Authorization`, ajouté explicitement par le JavaScript de l'application, n'est pas exposée de cette manière : un formulaire d'un autre site ne peut pas ajouter cet en-tête, et le script de l'attaquant ne connaît pas le jeton. Le chapitre 30 compare les deux approches, cookies et jetons, avec leurs avantages respectifs, notamment face au XSS.

Deux variantes méritent d'être connues. Le **CSRF sur JSON** : une API qui accepte du JSON se croit souvent protégée, car un formulaire HTML ne sait pas envoyer `application/json` ; mais si le serveur lit le corps sans vérifier le `Content-Type`, un formulaire en `text/plain` peut fabriquer un corps qui ressemble à du JSON. Le **CSRF de connexion** : l'attaquant connecte la victime à **son propre** compte, sans qu'elle s'en aperçoive, puis récupère ce qu'elle y saisit, comme une carte bancaire ou un historique de recherche.

## SameSite

L'attribut `SameSite` d'un cookie indique au navigateur s'il doit l'envoyer avec les requêtes venant d'un **autre site** :

- **`Strict`** : le cookie n'est jamais envoyé depuis un autre site. C'est la protection la plus forte, mais elle a un coût d'ergonomie : en suivant un lien externe vers le site, depuis un courriel par exemple, on arrive déconnecté, car la première requête part sans cookie.
- **`Lax`** : le cookie est envoyé lors d'une navigation de premier niveau en GET, quand l'utilisateur clique sur un lien, mais pas pour un POST venant d'un autre site, ni pour les requêtes en arrière-plan (images, iframes, `fetch`). C'est le compromis habituel, et la valeur appliquée par défaut par les navigateurs fondés sur Chromium quand l'attribut est absent.
- **`None`** : le cookie est toujours envoyé, y compris depuis d'autres sites. Il exige l'attribut `Secure`. On l'utilise pour les cas légitimes de contexte tiers, comme un widget intégré dans d'autres sites.

Avec `Lax`, le formulaire POST de l'exemple ne transporte plus le cookie, et l'attaque échoue. Mais `Lax` a des limites qu'il faut connaître :

- **« même site » n'est pas « même origine »**. Un site est défini par le domaine enregistrable, par exemple `exemple.com`, en s'appuyant sur une liste publique des suffixes comme `.com` ou `.co.uk`. `blog.exemple.com` et `app.exemple.com` sont donc le même site : une faille XSS ou une page malveillante sur n'importe quel sous-domaine contourne SameSite ;
- **une route qui modifie des données en GET n'est pas protégée**, puisque `Lax` envoie le cookie lors d'un clic sur un lien. La règle de HTTP prend ici tout son sens : jamais d'effet de bord sur un GET ;
- **les valeurs par défaut varient selon les navigateurs**, et certains appliquent des exceptions temporaires à `Lax` pour ne pas casser d'anciens parcours de connexion. On définit donc toujours l'attribut explicitement plutôt que de compter sur un défaut.

SameSite est une excellente couche de défense, mais ce n'est pas une garantie complète à elle seule.

## Les jetons anti-CSRF

La protection classique consiste à exiger, sur chaque requête qui modifie un état, une valeur que le site malveillant ne peut pas connaître. Dans le modèle du **jeton synchronisé**, le serveur génère un jeton aléatoire associé à l'utilisateur connecté, l'insère dans chaque formulaire sous forme de champ caché, et vérifie qu'il revient avec la requête. La politique de même origine empêche le site malveillant de lire la page pour récupérer ce jeton. Les frameworks côté serveur, comme Spring Security, l'appliquent par défaut aux formulaires.

Pour les applications monopages, on utilise souvent le **double-submit cookie** : le serveur dépose le jeton dans un cookie lisible par JavaScript, et l'application le recopie dans un en-tête, par exemple `X-CSRF-Token`, à chaque requête. Le serveur vérifie que les deux valeurs concordent. Un site tiers peut faire envoyer le cookie, mais ne peut ni le lire ni ajouter l'en-tête. Pour résister à un sous-domaine capable d'écrire des cookies, la version recommandée **signe** le jeton et le lie à l'utilisateur connecté.

## Les vérifications côté serveur

D'autres mécanismes s'appuient sur les en-têtes que le navigateur ajoute lui-même et qu'un script ne peut pas falsifier :

- **l'en-tête `Origin`**, envoyé avec les requêtes POST et les requêtes entre origines : le serveur vérifie qu'il correspond à l'une de ses propres origines ;
- **les en-têtes Fetch Metadata**, notamment `Sec-Fetch-Site`, qui indique si la requête vient de la même origine, du même site ou d'un autre site. Une règle simple, refuser toute requête modifiante dont la valeur est `cross-site`, bloque la plupart des attaques entre sites, CSRF compris ;
- **un en-tête personnalisé obligatoire**, comme `X-Requested-With` : un formulaire HTML ne peut pas en ajouter, et un `fetch` d'un autre site qui en ajoute déclenche une pré-vérification CORS que le serveur refusera.

Combiner `SameSite=Lax` ou `Strict`, la vérification de `Origin` ou de `Sec-Fetch-Site`, et un jeton pour les actions les plus sensibles constitue une défense solide.

## CORS : ce qu'il fait

**CORS** (Cross-Origin Resource Sharing) permet à un serveur d'**autoriser** des origines précises à lire ses réponses, en dérogeant à la politique de même origine. C'est indispensable dès qu'une application servie depuis `app.exemple.com` appelle une API sur `api.exemple.com`, qui est une autre origine.

Le serveur indique son accord dans les en-têtes de réponse : `Access-Control-Allow-Origin` donne l'origine autorisée, et `Access-Control-Allow-Credentials: true` autorise la lecture des réponses à des requêtes envoyées avec cookies. Pour les requêtes dites **simples** (GET, HEAD ou POST avec un type de contenu de formulaire et sans en-tête particulier), le navigateur envoie la requête directement, puis bloque la lecture de la réponse si le serveur ne l'autorise pas. Pour les autres requêtes (`PUT`, `DELETE`, en-tête `Authorization`, corps `application/json`), il envoie d'abord une **pré-vérification**, une requête `OPTIONS` qui demande la permission, et n'envoie la vraie requête que si la réponse l'autorise.

```javascript
OPTIONS /api/commandes HTTP/1.1
Origin: https://app.exemple.com
Access-Control-Request-Method: DELETE
Access-Control-Request-Headers: authorization

HTTP/1.1 204 No Content
Access-Control-Allow-Origin: https://app.exemple.com
Access-Control-Allow-Methods: GET, POST, DELETE
Access-Control-Allow-Headers: authorization, content-type
Access-Control-Max-Age: 600
```

`Access-Control-Max-Age` permet au navigateur de garder la réponse en cache, ce qui évite une pré-vérification avant chaque appel. Quand le serveur adapte `Access-Control-Allow-Origin` à l'origine reçue, il doit ajouter `Vary: Origin`, pour qu'un cache intermédiaire ne serve pas la réponse destinée à une origine à une autre.

## Ce que CORS ne fait pas

- **CORS n'est pas une protection, c'est une ouverture.** Sans aucun en-tête CORS, la politique de même origine s'applique pleinement : c'est la configuration la plus fermée. Chaque en-tête ajouté ouvre une porte.
- **CORS ne protège pas du CSRF.** Une requête simple, comme le formulaire POST de l'exemple, part sans pré-vérification ; seule la lecture de la réponse est bloquée, une fois l'action effectuée. Le serveur exécute donc la requête quoi qu'il arrive.
- **CORS ne protège pas l'API contre les clients hors navigateur.** curl, Postman ou un script serveur ignorent totalement ces en-têtes. CORS protège les utilisateurs d'un navigateur contre des sites tiers, pas l'API contre ses appelants.
- **CORS ne remplace ni l'authentification ni l'autorisation**, qui restent à vérifier sur chaque requête, comme au chapitre 26.

## Les pièges de configuration

Le piège classique consiste à **renvoyer l'origine reçue**, quelle qu'elle soit, dans `Access-Control-Allow-Origin`, avec `Access-Control-Allow-Credentials: true`. Cette configuration apparaît souvent pour « faire marcher » un environnement de développement, puis part en production. N'importe quel site peut alors lire les réponses authentifiées de l'API avec les cookies de la victime : son profil, ses données, et même un jeton anti-CSRF, ce qui annule cette protection. Le navigateur interdit le joker `*` avec les cookies justement pour éviter ce cas ; renvoyer l'origine reçue revient à le contourner.

D'autres erreurs sont plus subtiles : comparer l'origine avec une expression régulière mal ancrée, qui accepte `https://exemple.com.attaquant.net` ou `https://attaquant-exemple.com` ; autoriser l'origine `null`, envoyée par des documents locaux ou des iframes isolées, que l'attaquant peut produire à volonté ; ou autoriser tous les sous-domaines alors que l'un d'eux héberge du contenu peu sûr. La règle est de comparer l'origine reçue à une **liste exacte** d'origines autorisées, sans motif ni joker.

<aside class="key-takeaways">

La politique de même origine empêche de lire, pas d'envoyer : c'est ce qui permet le CSRF dès que l'authentification passe par des cookies ou une autre forme ambiante. SameSite Lax bloque la plupart des cas, mais pas les GET avec effet de bord ni les attaques depuis un sous-domaine du même site ; un jeton anti-CSRF, la vérification de l'en-tête `Origin` ou de `Sec-Fetch-Site` complètent la défense. Une API authentifiée par un en-tête `Authorization` n'est pas exposée au CSRF classique. CORS ouvre la lecture à des origines choisies : il ne protège ni du CSRF ni des clients hors navigateur, et renvoyer l'origine reçue avec les cookies autorisés expose toutes les réponses authentifiées.

</aside>
