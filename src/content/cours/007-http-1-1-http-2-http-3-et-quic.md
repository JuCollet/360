---
numero: 7
titre: "HTTP/1.1, HTTP/2, HTTP/3 et QUIC"
objectif: "Comprendre l'évolution de HTTP et le head-of-line blocking à chaque niveau."
partie: "I"
---

## HTTP, le langage du web

**HTTP** (HyperText Transfer Protocol) est un protocole de couche 7 très simple dans son principe. Le client envoie une **requête** : une méthode (`GET`, `POST`, `PUT`, `DELETE`...), un chemin, des en-têtes et parfois un corps. Le serveur renvoie une **réponse** : un code de statut (`200`, `404`, `500`...), des en-têtes et un corps. Chaque échange est indépendant : HTTP est **sans état**, et c'est aux cookies ou aux jetons de rappeler au serveur qui l'on est.

Ce modèle, la **sémantique** de HTTP, n'a pratiquement pas changé depuis les années 1990. Ce qui a changé, c'est la façon de transporter ces messages, pour répondre à un web devenu beaucoup plus lourd : une page moderne charge des dizaines, parfois des centaines de ressources (scripts, feuilles de style, images, polices, appels d'API). Chaque version de HTTP s'attaque au même ennemi, le **blocage en tête de file**, à un niveau différent.

## Méthodes et codes de statut

Les méthodes ne sont pas de simples étiquettes : elles portent des promesses que les navigateurs, les caches et les proxys exploitent. Une méthode est dite **sûre** si elle ne modifie rien côté serveur : c'est le cas de `GET` et `HEAD`, que l'on peut donc mettre en cache ou précharger sans risque. Elle est dite **idempotente** si la répéter produit le même résultat qu'une seule exécution : `GET`, `PUT` et `DELETE` le sont, `POST` ne l'est pas. Supprimer deux fois la même ressource laisse le même état ; envoyer deux fois le même formulaire de commande crée deux commandes. C'est pourquoi un client ou un proxy peut rejouer sans crainte une requête idempotente après une coupure, et pourquoi le navigateur demande confirmation avant de renvoyer un formulaire.

Les codes de statut se lisent par familles :

- **2xx**, succès : `200 OK`, `201 Created` après une création, `204 No Content` quand il n'y a rien à renvoyer ;
- **3xx**, redirection ou cache : `301` et `308` pour un déplacement définitif, `302` et `307` pour un déplacement temporaire, `304 Not Modified` pour dire que la copie en cache est toujours bonne ;
- **4xx**, erreur du client : `400` pour une requête mal formée, `401` quand l'authentification manque, `403` quand elle ne suffit pas, `404` pour une ressource introuvable, `429` pour un excès de requêtes ;
- **5xx**, erreur du serveur : `500` pour une erreur interne, `502` et `504` quand un intermédiaire n'a pas obtenu de réponse correcte ou à temps du serveur qu'il protège, `503` pour un service momentanément indisponible.

Distinguer un 4xx d'un 5xx est souvent la première étape d'un diagnostic : le premier invite à corriger la requête, le second à regarder du côté du serveur ou de son infrastructure.

## HTTP/1.1 : une requête à la fois

En HTTP/1.1, les messages sont du **texte lisible** :

```javascript
GET /index.html HTTP/1.1
Host: www.exemple.be
Accept: text/html
```

L'en-tête `Host`, obligatoire, permet à un même serveur d'héberger plusieurs sites sur une même adresse. Grâce au **keep-alive**, une même connexion TCP peut servir à plusieurs requêtes successives, ce qui évite de repayer handshake et slow start à chaque fois.

Mais sur une connexion donnée, une requête doit attendre que la réponse précédente soit entièrement reçue avant de partir. Si une réponse est lente (une image lourde, une API qui calcule longtemps), toutes les suivantes attendent derrière elle : c'est le **blocage en tête de file au niveau HTTP**. Une tentative de correction, le pipelining, qui permettait d'envoyer plusieurs requêtes sans attendre, imposait quand même de recevoir les réponses dans l'ordre ; mal supportée, elle n'a jamais été activée par les navigateurs.

Pour contourner le problème, les navigateurs ouvrent jusqu'à **six connexions** en parallèle par domaine, chacune avec son propre handshake TCP et TLS et son propre slow start. Et les développeurs ont inventé toute une panoplie de bricolages :

- **concaténer** les scripts et les feuilles de style en un seul gros fichier, pour faire moins de requêtes ;
- regrouper les petites icônes dans une seule image, un **sprite**, découpée ensuite en CSS ;
- **intégrer** des ressources directement dans le HTML ou le CSS, par exemple des images encodées en base64 ;
- répartir les ressources sur plusieurs sous-domaines, le **domain sharding**, pour obtenir six connexions de plus par sous-domaine.

Ces techniques ont un coût caché : un gros fichier concaténé est invalidé dans le cache à la moindre modification, et une ressource intégrée dans le HTML ne peut pas être mise en cache séparément.

## HTTP/2 : le multiplexage

HTTP/2, standardisé en 2015, garde exactement la même sémantique (méthodes, codes, en-têtes), mais change le transport :

- les messages sont découpés en **trames binaires**, plus compactes et plus faciles à analyser que du texte ;
- chaque requête devient un **flux** numéroté, et les trames de plusieurs flux s'entrelacent librement dans **une seule connexion TCP** : c'est le **multiplexage**. Une réponse lente ne bloque plus les autres au niveau HTTP ;
- les en-têtes, très répétitifs d'une requête à l'autre (cookies, user-agent, langue), sont **compressés** avec HPACK, qui mémorise ceux déjà envoyés et n'en transmet qu'une référence ;
- le client peut indiquer des **priorités** entre ses flux, pour que le CSS critique passe avant les images en bas de page.

Le **server push**, qui permettait au serveur d'envoyer des ressources avant qu'on les demande, était la grande promesse de HTTP/2. Il s'est révélé difficile à bien utiliser (le serveur poussait souvent des fichiers déjà en cache) et a été retiré des navigateurs. On lui préfère l'indice `103 Early Hints` ou les balises `preload`, qui laissent le navigateur décider.

Dans la pratique, les navigateurs n'utilisent HTTP/2 qu'au-dessus de TLS : un site en HTTP/2 est donc toujours en HTTPS. La version est négociée pendant le handshake TLS, grâce à l'extension ALPN, sans aller-retour supplémentaire.

Conséquence pour le frontend : plusieurs bricolages de l'ère HTTP/1.1 deviennent inutiles, voire nuisibles. Le domain sharding empêche de profiter de la connexion unique et rajoute des handshakes. Un énorme bundle unique invalide tout le cache à chaque déploiement. On découpe plutôt le code en morceaux raisonnables, chargés à la demande, dont chacun peut rester en cache tant qu'il ne change pas.

## Le problème qui reste : TCP

HTTP/2 a résolu le blocage en tête de file au niveau HTTP, mais il l'a déplacé un étage plus bas. Tous les flux passent dans une seule connexion TCP, et TCP livre tout dans l'ordre. **Si un seul paquet se perd, tous les flux attendent sa retransmission**, même ceux dont les données sont déjà arrivées et attendent dans le tampon.

Sur un bon réseau fixe, l'effet est négligeable. Sur un réseau qui perd des paquets, comme un réseau mobile en déplacement, HTTP/2 peut même se comporter moins bien que HTTP/1.1 : avec six connexions indépendantes, une perte n'en bloquait qu'une. En outre, une seule connexion ne subit qu'un seul contrôle de congestion, qui réduit le débit de tous les flux à la fois à chaque perte.

## HTTP/3 : changer de transport avec QUIC

La seule façon de sortir de ce problème était de quitter TCP, gravé dans les systèmes d'exploitation et impossible à faire évoluer rapidement. **HTTP/3** repose sur **QUIC**, un protocole de transport construit au-dessus d'UDP, qui réimplémente ce qu'il faut de TCP en corrigeant ses défauts :

- **des flux indépendants au niveau du transport** : QUIC sait à quel flux appartient chaque paquet, et une perte ne bloque que le flux concerné ;
- **TLS 1.3 intégré** au handshake : connexion et chiffrement s'établissent en un seul aller-retour, voire zéro pour un serveur déjà visité, contre deux ou trois avec TCP et TLS ;
- **la migration de connexion** : une connexion QUIC est identifiée par un identifiant de connexion, pas par le quadruplet adresses IP et ports. Quand un téléphone passe du Wi-Fi au réseau mobile et change d'adresse, la connexion survit au lieu d'être recréée de zéro ;
- **un chiffrement quasi total** : même les en-têtes de transport sont en grande partie chiffrés, ce qui empêche les équipements intermédiaires de s'y fier et donc de figer le protocole ;
- des en-têtes HTTP toujours compressés, avec QPACK, une variante de HPACK adaptée aux flux qui arrivent dans le désordre.

Un navigateur ne peut pas deviner qu'un serveur parle HTTP/3. La première connexion se fait en HTTP/2 ou HTTP/1.1 sur TCP, et le serveur annonce sa capacité dans l'en-tête **`Alt-Svc`**, ou à l'avance dans un enregistrement DNS de type HTTPS. Les visites suivantes passent en HTTP/3. Si UDP est bloqué, ce qui arrive sur certains réseaux d'entreprise, le navigateur se replie simplement sur TCP, sans que l'utilisateur s'en aperçoive.

## Récapitulatif

```javascript
HTTP/1.1   texte, une requête à la fois par connexion, environ 6 connexions
HTTP/2     binaire, multiplexé sur une seule connexion TCP
HTTP/3     binaire, multiplexé sur QUIC (UDP), flux indépendants
```

À chaque étape, la sémantique reste la même : un appel `fetch()` s'écrit pareil quelle que soit la version, et les mêmes codes de statut et en-têtes s'appliquent. C'est le modèle en couches qui fait son travail : seule la couche de transport change.

## En pratique : voir la version utilisée

Dans l'onglet Network des outils de développement, un clic droit sur l'en-tête des colonnes permet d'afficher la colonne **Protocol** : `http/1.1`, `h2` ou `h3`. C'est un bon réflexe pour vérifier qu'un serveur ou un CDN sert bien les versions récentes, et pour comprendre pourquoi un site se comporte différemment selon le réseau. En ligne de commande, `curl --http2` ou `curl --http3` permettent de forcer une version et de comparer.

<aside class="retenir">

La sémantique de HTTP (méthodes, codes, en-têtes) ne change pas d'une version à l'autre ; seul le transport évolue. HTTP/1.1 ne traite qu'une requête à la fois par connexion, d'où six connexions et de nombreux bricolages. HTTP/2 multiplexe les requêtes sur une seule connexion TCP, mais une perte de paquet bloque alors tous les flux. HTTP/3 s'appuie sur QUIC, sur UDP, avec des flux indépendants, TLS intégré et une connexion qui survit au changement de réseau.

</aside>
