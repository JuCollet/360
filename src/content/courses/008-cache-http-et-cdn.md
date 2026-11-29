---
number: 8
title: "Cache HTTP et CDN"
goal: "Maîtriser Cache-Control, ETag, et le rôle d'un CDN dans la performance."
part: "I"
---

## La requête la plus rapide est celle qu'on ne fait pas

Chaque requête coûte au minimum un aller-retour sur le réseau, souvent bien plus quand il faut ouvrir une connexion. Le moyen le plus efficace d'accélérer un site n'est donc pas de rendre les requêtes plus rapides, mais d'en faire moins. C'est le rôle du **cache HTTP** : garder une copie d'une réponse pour la réutiliser plus tard.

Ce cache existe à plusieurs endroits sur le trajet : dans le **navigateur**, en mémoire et sur disque ; dans d'éventuels **proxys** intermédiaires, comme celui d'une entreprise ; dans les **CDN** et les reverse proxies placés devant les serveurs. On distingue le **cache privé**, propre à un utilisateur (celui du navigateur), des **caches partagés**, qui servent la même copie à de nombreux utilisateurs. Tous obéissent aux mêmes règles, que le serveur exprime dans les en-têtes de ses réponses. C'est donc le serveur qui décide, ressource par ressource, de ce qui peut être gardé, par qui et combien de temps.

## Cache-Control : les consignes du serveur

L'en-tête **`Cache-Control`** porte une ou plusieurs directives :

- **`max-age=3600`** : la réponse est considérée comme **fraîche** pendant 3 600 secondes. Pendant ce délai, elle est réutilisée sans même contacter le serveur ;
- **`no-cache`** : contrairement à ce que son nom laisse croire, la réponse peut être stockée, mais elle doit être **revalidée** auprès du serveur avant chaque réutilisation ;
- **`no-store`** : la réponse ne doit être stockée nulle part, ni sur disque ni dans un cache partagé. C'est la directive des données sensibles, comme un relevé bancaire ;
- **`private`** : seul le cache du navigateur peut la garder, jamais un cache partagé comme un CDN. Indispensable pour toute réponse propre à un utilisateur connecté ;
- **`public`** : les caches partagés peuvent la garder, même si la requête comportait une authentification ;
- **`s-maxage`** : une durée spécifique aux caches partagés, qui prime pour eux sur `max-age`. On peut ainsi garder une page une minute dans le navigateur et une heure dans le CDN ;
- **`immutable`** : le contenu ne changera jamais à cette adresse, inutile de revalider, même quand l'utilisateur recharge la page.

Quand aucune directive n'est fournie, les navigateurs appliquent une **fraîcheur heuristique**, souvent une fraction du temps écoulé depuis la dernière modification. C'est une source classique de comportements surprenants : mieux vaut toujours être explicite.

Les bibliothèques de requêtes côté frontend reprennent exactement ce modèle. La durée pendant laquelle une donnée est considérée comme fraîche (le `staleTime` de TanStack Query, par exemple) joue le rôle de `max-age` : tant que la donnée est fraîche, on la sert sans rien demander ; une fois périmée, on vérifie auprès de la source.

## La revalidation : ETag et 304

Quand une réponse en cache est périmée, il serait dommage de tout retélécharger si elle n'a pas changé. D'où la **revalidation**, ou requête conditionnelle :

1. Avec la première réponse, le serveur envoie un **`ETag`**, une empreinte du contenu (par exemple `"a3f9c2"`), ou une date `Last-Modified`.
2. Pour revalider, le navigateur renvoie la requête avec **`If-None-Match: "a3f9c2"`** (ou `If-Modified-Since` avec la date).
3. Si le contenu n'a pas changé, le serveur répond **`304 Not Modified`**, sans corps : le navigateur réutilise sa copie, dont la fraîcheur repart pour un nouveau cycle. Sinon, il renvoie la nouvelle version avec un `200` et un nouvel ETag.

La revalidation économise la bande passante et le travail de génération du corps, mais **pas l'aller-retour**. C'est pourquoi une ressource fraîche, servie sans aucune requête, reste bien plus rapide qu'une ressource revalidée. Sur un réseau mobile, la différence se compte en centaines de millisecondes par ressource.

Une variante utile : **`stale-while-revalidate=60`** autorise à servir immédiatement une réponse un peu périmée, tout en la revalidant en arrière-plan pour la fois suivante. L'utilisateur n'attend jamais, et la donnée se met à jour discrètement. C'est précisément le comportement par défaut des bibliothèques de requêtes modernes. Son cousin **`stale-if-error`** permet de continuer à servir une ancienne version si le serveur est en panne.

## La stratégie gagnante pour une application web

Il existe une tension : on voudrait des durées de cache très longues pour la performance, mais pouvoir déployer une nouvelle version à tout moment, sans qu'un utilisateur reste bloqué sur l'ancienne. La solution utilisée par tous les outils de build modernes consiste à séparer deux types de fichiers :

- **les ressources versionnées** (`app.4f8a2c.js`, `style.91bd0e.css`) : leur nom contient une empreinte de leur contenu. Si le contenu change, le nom change. On peut donc les mettre en cache pour un an, avec `max-age=31536000, immutable` ;
- **le point d'entrée** (`index.html`) : son nom ne change jamais, et c'est lui qui référence les fichiers versionnés. Il doit donc être servi avec **`no-cache`**, pour être revalidé à chaque visite.

Au déploiement suivant, le navigateur revalide `index.html`, découvre de nouveaux noms de fichiers et ne télécharge que ceux qui ont changé ; tous les autres sont encore en cache. L'erreur inverse, mettre `index.html` en cache pour une heure, laisse des utilisateurs sur l'ancienne version pendant une heure, voire avec un HTML qui référence des fichiers supprimés.

Pour les réponses d'API, la bonne valeur dépend du sens de la donnée : `no-store` pour une donnée sensible, `private, no-cache` pour le profil de l'utilisateur, une courte durée partagée pour un catalogue public.

## L'en-tête Vary

Une même URL peut renvoyer des réponses différentes selon la requête : compressée en Brotli ou en gzip selon ce que le navigateur accepte, ou dans une autre langue. L'en-tête **`Vary`** indique aux caches quels en-têtes de requête font varier la réponse (`Vary: Accept-Encoding`), pour qu'ils stockent une copie par variante au lieu de servir la mauvaise. Un `Vary` trop large, par exemple sur un en-tête qui change à chaque requête, revient à fragmenter le cache au point de le rendre inutile.

## Les autres caches du navigateur

Le cache HTTP n'est pas le seul mécanisme de mise en réserve côté client, et il est utile de savoir les distinguer quand une page affiche une version inattendue.

Le **cache mémoire** garde, pour la durée de vie de l'onglet, les ressources déjà chargées par la page : une même image utilisée deux fois n'est demandée qu'une fois. Il disparaît à la fermeture de l'onglet.

Le **back/forward cache** conserve une page entière, avec son état JavaScript, quand l'utilisateur la quitte. Un retour arrière la restaure instantanément, sans aucune requête. Une page qui garde une connexion ouverte ou utilise certains événements de fermeture peut en être exclue, ce qui rend la navigation arrière nettement plus lente.

Le **service worker** est un script installé par le site, qui s'intercale entre la page et le réseau et peut répondre lui-même aux requêtes à partir de son propre stockage, la Cache API. C'est lui qui permet aux applications web progressives de fonctionner hors ligne. Il est très puissant, mais il ignore les en-têtes `Cache-Control` sauf si son code les respecte : un service worker mal écrit peut servir indéfiniment une ancienne version d'un site, même après plusieurs déploiements. Lors d'un diagnostic, l'onglet Application des outils de développement permet de le voir et de le désinscrire.

Enfin, le **cache DNS** et le cache des connexions ouvertes ne gardent pas de contenu, mais évitent de refaire résolutions et handshakes, ce qui contribue tout autant à la vitesse d'une seconde visite.

## Les CDN : rapprocher le contenu de l'utilisateur

Un **CDN** (Content Delivery Network) est un réseau de serveurs répartis dans le monde entier, dans des **points de présence** proches des utilisateurs. Plutôt que d'aller chercher chaque fichier sur le serveur d'origine, peut-être à l'autre bout du monde, l'utilisateur est dirigé vers le point de présence le plus proche, généralement grâce au DNS ou à l'anycast.

Le point de présence agit comme un cache partagé géant :

- s'il a déjà une copie fraîche, c'est un **hit** : la réponse part immédiatement, à quelques millisecondes de l'utilisateur ;
- sinon, c'est un **miss** : il va la chercher sur l'**origine**, la renvoie et la garde pour les suivants.

Le **taux de hit** est l'indicateur clé d'un CDN : plus il est élevé, moins l'origine travaille et plus les utilisateurs sont servis vite. Il dépend directement des en-têtes de cache, et de la **clé de cache** : par défaut l'URL complète, si bien que des paramètres inutiles (un identifiant de campagne marketing, par exemple) créent autant de copies distinctes. Pour éviter que des centaines de points de présence sollicitent tous l'origine en même temps, beaucoup de CDN ajoutent un niveau intermédiaire, le **bouclier d'origine**.

Un CDN apporte aussi d'autres avantages : terminaison TLS au plus près de l'utilisateur (le handshake se fait sur une courte distance), HTTP/2 et HTTP/3, compression, et absorption des pics de trafic et de certaines attaques par déni de service.

Quand un contenu doit changer avant l'expiration de son cache, on peut demander au CDN de l'**invalider** : c'est une purge. Mais avec des fichiers versionnés, c'est rarement nécessaire : il suffit que le point d'entrée soit revalidé.

## En pratique : lire les en-têtes

Dans l'onglet Network des outils de développement, une ressource servie depuis le cache affiche « (memory cache) » ou « (disk cache) » dans la colonne Size, et une revalidation réussie apparaît avec un statut 304. La case « Disable cache » permet de simuler une première visite. Les CDN ajoutent souvent leurs propres en-têtes de diagnostic, comme `cf-cache-status: HIT` ou `x-cache: MISS`, et l'en-tête `Age` indique depuis combien de secondes la copie servie est en cache. En ligne de commande, `curl -I` affiche tous ces en-têtes d'un coup.

<aside class="key-takeaways">

Le serveur pilote tous les caches par `Cache-Control` : `max-age` fixe la fraîcheur, `no-cache` impose une revalidation, `no-store` interdit le stockage, `private` exclut les caches partagés. La revalidation par ETag et 304 évite de retransférer le contenu mais pas l'aller-retour. Les fichiers versionnés se mettent en cache un an avec `immutable`, le point d'entrée en `no-cache`. Un CDN rapproche ces copies des utilisateurs et protège l'origine.

</aside>
