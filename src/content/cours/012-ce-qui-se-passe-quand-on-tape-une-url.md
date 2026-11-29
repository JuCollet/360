---
numero: 12
titre: "Ce qui se passe quand on tape une URL"
objectif: "Synthèse : raconter tout le trajet d'une requête, du clavier au rendu."
partie: "I"
---

Ce dernier chapitre de la partie présente peu de notions nouvelles. Il assemble les pièces des chapitres précédents en suivant un seul geste : taper `exemple.be` dans la barre d'adresse et appuyer sur Entrée. Chaque étape renvoie au chapitre qui la détaille. Le parcours décrit une première visite ; une section montre ensuite ce qui change à la visite suivante.

## 1. Le navigateur interprète la saisie

Le navigateur décide d'abord s'il s'agit d'une adresse ou d'une recherche. `exemple.be` ressemble à un nom de domaine : il construit l'URL complète. Si le domaine figure dans sa liste **HSTS**, préchargée ou mémorisée lors d'une visite antérieure, il passe directement en `https://` sans même tenter HTTP, ce qui ferme la porte à une interception de la première requête (chapitre 6).

Il vérifie ensuite s'il peut éviter le réseau. Une page déjà visitée peut être servie par un **service worker** ou par le **cache HTTP**, si ses en-têtes l'autorisent (chapitre 8). Pour un document HTML, c'est rarement le cas : il est généralement servi en `no-cache` et revalidé à chaque visite. Souvent, le navigateur a même commencé à travailler avant l'appui sur Entrée : les suggestions de la barre d'adresse déclenchent une résolution DNS ou une préconnexion anticipées.

## 2. Trouver l'adresse : le DNS

Il faut ensuite l'adresse IP du serveur. Le navigateur consulte son cache, puis celui du système, puis interroge le **résolveur** configuré par DHCP, éventuellement par une connexion chiffrée (DoH). Le résolveur remonte si nécessaire la hiérarchie : racine, TLD `.be`, serveur faisant autorité (chapitre 5). Si le site est derrière un **CDN**, la réponse désigne souvent le point de présence le plus proche de l'utilisateur. Le résultat est mis en cache selon son TTL, à tous les niveaux. Le navigateur demande souvent à la fois les enregistrements A et AAAA, et peut apprendre au passage, par un enregistrement de type HTTPS, que le serveur parle HTTP/3.

## 3. Ouvrir la connexion

Avec l'adresse en main, le navigateur ouvre une connexion :

- en **HTTP/1.1 ou HTTP/2**, d'abord un **handshake TCP** (un aller-retour, chapitre 3), puis un **handshake TLS 1.3** (un aller-retour de plus). La version de HTTP est choisie pendant ce handshake grâce à ALPN ;
- en **HTTP/3**, si le serveur l'a annoncé, un seul handshake **QUIC** qui intègre TLS, sur UDP (chapitres 4 et 7).

Pendant la négociation TLS, le navigateur envoie le nom du site (SNI), reçoit le **certificat**, remonte la **chaîne de confiance** jusqu'à une autorité racine connue, et vérifie le nom, la date et la signature du serveur (chapitre 6). Client et serveur conviennent d'une clé de chiffrement par Diffie-Hellman, sans qu'elle circule. Au total, une première visite en HTTP/2 coûte au minimum trois allers-retours avant le premier octet de HTML (DNS, TCP, TLS) ; en HTTP/3, deux (DNS, QUIC).

## 4. Le voyage des paquets

La requête part, chiffrée :

```javascript
GET / HTTP/2
Host: exemple.be
Accept: text/html
Cookie: ...
```

Elle est **encapsulée** couche après couche : HTTP dans TLS, dans TCP (ou QUIC dans UDP), dans IP, dans une trame Wi-Fi ou Ethernet (chapitre 1). La machine constate que la destination n'est pas dans son sous-réseau et envoie la trame à sa **passerelle**, la box, dont elle a obtenu l'adresse MAC par ARP (chapitre 2). La box réécrit l'adresse et le port source grâce au **NAT** et note la correspondance dans sa table. Puis les routeurs se passent le paquet de proche en proche, chacun choisissant la route au préfixe le plus long, décrémentant le TTL, et remplaçant à chaque saut l'enveloppe de couche 2 mais jamais l'enveloppe IP.

Pendant ce voyage, TCP ou QUIC veillent à la fiabilité : numéros de séquence, accusés de réception, retransmission des paquets perdus, et contrôle de congestion qui démarre prudemment (chapitre 3).

## 5. Côté serveur : une chaîne d'intermédiaires

La requête n'arrive presque jamais directement à l'application. Elle traverse souvent :

1. le **point de présence du CDN**, qui termine TLS au plus près de l'utilisateur. S'il a une copie fraîche, c'est un **hit** et la réponse repart immédiatement ; sinon, c'est un miss, et il transmet à l'origine, éventuellement via un bouclier d'origine (chapitre 8) ;
2. un **load balancer**, en couche 4 ou 7, qui choisit une instance en bonne santé grâce aux **health checks** (chapitre 10) ;
3. un **reverse proxy**, qui route selon le chemin ou le domaine : les fichiers statiques d'un côté, `/api` vers le backend de l'autre, et transmet l'adresse d'origine du visiteur dans `X-Forwarded-For` (chapitre 10) ;
4. enfin l'**application**, qui lit le cookie de session, interroge peut-être une base de données, un cache ou d'autres services, avant de construire la réponse.

Chacun de ces sauts internes ajoute quelques millisecondes, négligeables à l'échelle d'un aller-retour intercontinental, mais qui s'additionnent si l'application enchaîne des dizaines d'appels vers sa base ou ses voisins.

## 6. La réponse revient

Le serveur renvoie un statut, des en-têtes et le HTML, compressé :

```javascript
HTTP/2 200
content-type: text/html; charset=utf-8
content-encoding: br
cache-control: no-cache
strict-transport-security: max-age=31536000
```

Le trajet inverse reprend : routeurs, box qui consulte sa table NAT pour retrouver la bonne machine, décapsulation de la couche 1 à la couche 7. Le **slow start** limite le volume envoyé au début : les quelque 14 premiers kilo-octets arrivent dans le premier aller-retour, la suite dans les suivants. D'où l'intérêt de placer l'essentiel du premier affichage en tête du document (chapitre 3).

## 7. Du HTML à l'écran

Le navigateur n'attend pas la fin du téléchargement : il **analyse le HTML au fil de l'eau** et construit le **DOM**. Un analyseur secondaire, le preload scanner, parcourt le document en avance pour repérer et demander au plus tôt les ressources (feuilles de style, scripts, images, polices). Chacune déclenche à son tour le même parcours, mais en beaucoup plus court : DNS en cache, connexion déjà ouverte et multiplexée. Une ressource sur un autre domaine, en revanche, repaie DNS, TCP et TLS, d'où l'intérêt de `preconnect` pour les domaines tiers critiques (chapitre 5).

Certaines ressources bloquent l'affichage. Le CSS est indispensable pour savoir à quoi ressemble la page : le navigateur construit le **CSSOM** et l'attend avant de peindre quoi que ce soit. Un script classique dans le `<head>` bloque même l'analyse du HTML, car il pourrait modifier le document ; d'où les attributs `defer` et `async`, et les scripts de type module, qui laissent l'analyse continuer.

Une fois le DOM et les styles prêts, le navigateur combine les deux, calcule la position et la taille de chaque élément (**layout**), les dessine (**paint**), puis assemble les calques (**composite**), souvent avec l'aide du processeur graphique. Le premier affichage apparaît. Les polices web peuvent encore provoquer un changement de rendu quand elles arrivent, et les images se dessinent au fil de leur téléchargement.

Pour une application monopage, ce n'est souvent qu'un début : le JavaScript est téléchargé, analysé et exécuté, le routeur côté client prend la main, et les premiers appels d'API partent, idéalement en parallèle plutôt qu'en cascade (chapitre 11). Si les données sont poussées en temps réel, une connexion SSE ou WebSocket s'ouvre alors pour la durée de la visite (chapitre 9).

## 8. Et la visite suivante ?

Presque tout ce qui a été fait est réutilisé. L'adresse est en cache DNS. La connexion est peut-être encore ouverte, ou le serveur a annoncé HTTP/3 et une reprise rapide de session TLS. Les fichiers versionnés sont en cache pour un an, et seul `index.html` est revalidé, avec une réponse `304` s'il n'a pas changé. Les données d'API déjà en mémoire s'affichent immédiatement pendant leur rafraîchissement. La seconde visite ne coûte qu'une fraction de la première, et c'est là que se mesure la qualité d'une architecture.

## 9. Le même parcours, vu comme un outil de diagnostic

Ce trajet sert aussi de carte quand une page ne s'affiche pas. Chaque étape a sa façon d'échouer, et le symptôme indique où chercher :

- **l'étape DNS échoue** : `ERR_NAME_NOT_RESOLVED`, souvent un NXDOMAIN (faute de frappe, domaine expiré, sous-domaine absent) ou un résolveur injoignable. On vérifie avec `dig` ;
- **la connexion n'aboutit pas** : un délai dépassé signale une route ou un pare-feu qui jette les paquets ; `ECONNREFUSED` signale qu'aucun programme n'écoute sur le port. `ping`, `traceroute` et `nc` situent le problème ;
- **TLS échoue** : certificat expiré, nom absent du certificat, certificat intermédiaire manquant. `openssl s_client` montre la chaîne réellement envoyée ;
- **un intermédiaire répond à la place de l'application** : un `502` ou un `504` vient du reverse proxy ou du load balancer, qui n'a pas obtenu de réponse correcte ou à temps du backend ; un `503` signale souvent qu'aucune instance n'est jugée en bonne santé ;
- **l'application répond une erreur** : un `4xx` invite à revoir la requête (authentification, chemin, données), un `500` à lire les journaux du serveur ;
- **tout répond mais la page reste blanche** : l'erreur est dans le navigateur, un script qui plante, une ressource bloquée par la politique de sécurité ou du contenu mixte. La console des outils de développement le dit.

En remontant ainsi le parcours dans l'ordre, chaque étape validée écarte toutes celles qui la précèdent.

## Ce qu'il faut retenir du réseau

Le réseau est une pile de couches qui ne s'occupent chacune que d'un problème : IP achemine, TCP et QUIC fiabilisent, TLS protège, HTTP donne un sens, DNS nomme, les caches et les CDN rapprochent, les proxys et les load balancers organisent. Quand quelque chose ne fonctionne pas, le type d'erreur désigne la couche à examiner. Et presque toutes les questions de performance se ramènent à une seule : **combien d'allers-retours, et sur quelle distance ?**

<aside class="retenir">

Une première visite enchaîne interprétation de l'URL et HSTS, résolution DNS, handshakes TCP et TLS (ou QUIC), voyage encapsulé à travers NAT et routeurs, traversée du CDN, du load balancer et du reverse proxy, puis analyse du HTML, chargement des ressources et rendu. La visite suivante réutilise caches DNS et HTTP, connexions et fichiers versionnés.

</aside>
