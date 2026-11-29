---
numero: 9
titre: "WebSockets, SSE et long polling"
objectif: "Choisir la bonne technique de temps réel et connaître leurs limites."
partie: "I"
---

## Le problème : HTTP ne parle que quand on lui parle

HTTP fonctionne en requête-réponse : c'est toujours le client qui demande, et le serveur qui répond. Le serveur ne peut pas, de lui-même, prévenir le navigateur qu'un message est arrivé, qu'une commande a changé de statut ou qu'un autre utilisateur vient de modifier un document partagé. Et le navigateur, de son côté, ne peut pas recevoir de connexion entrante : il se trouve généralement derrière un NAT et un pare-feu, et n'écoute sur aucun port.

Pour obtenir du temps réel, il faut donc que ce soit toujours le client qui ouvre le canal, puis trouver un moyen pour que le serveur puisse s'en servir au moment où il a quelque chose à dire. Quatre techniques existent, de la plus simple à la plus puissante. Aucune n'est meilleure dans l'absolu : chacune représente un compromis entre réactivité, coût et complexité.

## Le polling : demander régulièrement

La solution la plus naïve : le client redemande toutes les quelques secondes « y a-t-il du nouveau ? ». C'est ce que proposent par exemple les options d'intervalle de rafraîchissement des bibliothèques de requêtes côté frontend.

C'est simple, robuste, compatible avec toute l'infrastructure existante (caches, load balancers, authentification), et parfaitement adapté quand un léger retard est acceptable. Mais c'est un compromis permanent : un intervalle court gaspille des requêtes, dont la plupart répondent « rien de neuf », et charge inutilement le serveur ; un intervalle long ajoute du retard. Avec dix mille utilisateurs interrogeant toutes les deux secondes, le serveur reçoit cinq mille requêtes par seconde pour, la plupart du temps, ne rien dire. On adoucit souvent ce coût en ralentissant le rythme quand l'onglet n'est pas visible.

## Le long polling : faire attendre la réponse

Le **long polling** améliore l'idée : le client envoie une requête, et le serveur **ne répond pas tout de suite**. Il garde la requête ouverte jusqu'à ce qu'il ait quelque chose à dire, ou jusqu'à un délai maximal (par exemple 30 secondes), après lequel il renvoie une réponse vide. Dès qu'il reçoit une réponse, quelle qu'elle soit, le client relance aussitôt une nouvelle requête.

L'information arrive presque instantanément, avec du HTTP tout à fait ordinaire, qui passe partout. Le coût : une requête complète (en-têtes, cookies) pour chaque message, un petit trou entre deux requêtes pendant lequel un événement peut arriver (le serveur doit alors le mettre de côté), et un serveur qui doit garder beaucoup de requêtes en attente, ce qui pèse lourd pour un serveur qui consacre un fil d'exécution par requête. C'est une technique de repli, longtemps utilisée par les bibliothèques de temps réel quand les WebSockets n'étaient pas disponibles.

## Server-Sent Events : un flux du serveur vers le client

Avec les **Server-Sent Events** (SSE), le client ouvre une requête HTTP ordinaire, et le serveur y répond avec le type `text/event-stream` sans jamais la terminer. Il y écrit des événements au fil de l'eau, sous une forme textuelle très simple :

```javascript
id: 41
event: commande
data: {"id": 42, "statut": "expédiée"}

id: 42
event: commande
data: {"id": 43, "statut": "payée"}
```

Côté navigateur, l'API est minimale :

```javascript
const source = new EventSource("/api/evenements");
source.addEventListener("commande", (e) => console.log(e.data));
```

Les SSE ont de vrais atouts. C'est du **HTTP standard**, qui passe à travers les proxys, les CDN et les pare-feu, et qui profite de l'authentification par cookie existante. `EventSource` gère **la reconnexion automatique** : en cas de coupure, il se reconnecte seul et envoie l'en-tête `Last-Event-ID` avec l'identifiant du dernier événement reçu, ce qui permet au serveur de renvoyer ce qui a été manqué. Le serveur peut même indiquer le délai de reconnexion souhaité.

Leurs limites : la communication est **à sens unique**, du serveur vers le client (le client utilise des requêtes classiques pour parler), et seul le texte est transmis, du JSON en pratique. Avec HTTP/1.1, chaque flux occupe l'une des six connexions par domaine, ce qui devient gênant avec plusieurs onglets ouverts ; avec HTTP/2, tous les flux partagent une connexion et ce n'est plus un problème. Il faut aussi veiller à ce qu'aucun intermédiaire ne mette la réponse en tampon, ce qui retarderait les événements : certains proxys demandent une configuration explicite.

C'est la technique idéale pour des notifications, un tableau de bord, un fil d'actualité, la progression d'une tâche longue, ou la réponse d'un modèle de langage qui s'affiche mot à mot.

## Les WebSockets : un canal bidirectionnel

Les **WebSockets** ouvrent un véritable canal dans les deux sens. La connexion commence comme une requête HTTP qui demande à changer de protocole :

```javascript
GET /discussion HTTP/1.1
Host: exemple.be
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==
```

Le serveur répond `101 Switching Protocols`, en prouvant par un calcul sur la clé reçue qu'il comprend bien le protocole. À partir de là, la connexion TCP n'est plus du HTTP : client et serveur s'échangent des **messages**, texte ou binaires, dans les deux sens, à tout moment, chacun précédé d'un en-tête de quelques octets seulement. On utilise `ws://` ou, chiffré par TLS, `wss://`, qui est le seul choix raisonnable en production : il protège les données et passe mieux à travers les proxys.

C'est la technique la plus réactive et la plus économe pour des échanges intenses dans les deux sens : jeux, édition collaborative, chat, tableaux blancs partagés, cours de bourse. Une fois la connexion ouverte, envoyer un message ne coûte presque rien : ni en-têtes HTTP, ni cookies, ni handshake.

En contrepartie, le protocole est très bas niveau. Il transporte des messages, sans dire ce qu'ils signifient : c'est à l'application de définir leur format, de distinguer les types de messages, de corréler une réponse à une demande. Les en-têtes d'authentification habituels ne peuvent pas être ajoutés depuis l'API du navigateur : on s'appuie sur les cookies ou on envoie un jeton dans le premier message. Le serveur doit aussi vérifier l'en-tête `Origin`, car une page malveillante pourrait sinon ouvrir une connexion au nom de l'utilisateur.

## Les limites d'une connexion qui dure

Garder une connexion ouverte longtemps pose des problèmes qu'une requête HTTP classique ne connaît pas :

- **les coupures silencieuses** : un proxy, un pare-feu ou un NAT peut fermer une connexion inactive sans prévenir, et TCP ne s'en aperçoit qu'au prochain envoi. On envoie donc régulièrement de petits messages de vie, des **heartbeats** (ping et pong), pour maintenir la connexion et détecter rapidement une coupure ;
- **la reconnexion** : contrairement à `EventSource`, l'API WebSocket ne se reconnecte pas toute seule. Il faut la gérer soi-même, avec un délai croissant entre les tentatives et un peu d'aléa, et prévoir de **resynchroniser** l'état manqué pendant la coupure, par exemple en redemandant tout ce qui s'est passé depuis le dernier message reçu ;
- **la montée en charge** : une connexion WebSocket est liée à un serveur précis. Avec plusieurs serveurs derrière un load balancer, un message reçu par le serveur A doit atteindre des clients connectés au serveur C. On ajoute alors un système de diffusion entre serveurs, comme le pub/sub de Redis ou un bus de messages : chaque serveur publie ce qu'il reçoit et relaie à ses propres clients ce que publient les autres ;
- **le déploiement** : redémarrer un serveur coupe toutes ses connexions, et tous les clients se reconnectent en même temps. Il faut étaler ces reconnexions, grâce à l'aléa dans les délais, pour ne pas créer un pic de charge qui ferait tomber les serveurs restants ;
- **les ressources** : chaque connexion ouverte consomme un peu de mémoire et un descripteur de fichier. Un serveur conçu pour des requêtes courtes doit être configuré, voire choisi, pour tenir des dizaines de milliers de connexions simultanées.

Les SSE partagent une partie de ces contraintes (coupures, montée en charge), mais la reconnexion intégrée et l'usage de HTTP simplifient le reste.

## Les autres pistes : streaming et WebTransport

Deux techniques plus récentes complètent ce panorama. La première est simplement le **streaming de réponse** avec `fetch` : le corps d'une réponse est exposé comme un flux, que le code peut lire morceau par morceau au fur et à mesure de son arrivée. C'est une alternative légère aux SSE quand on veut un format libre ou une requête `POST`, comme pour afficher progressivement la réponse d'une API d'intelligence artificielle. La reconnexion et la reprise sont alors à la charge du code.

La seconde est **WebTransport**, qui s'appuie sur HTTP/3 et QUIC. Elle offre, comme les WebSockets, un canal bidirectionnel, mais avec plusieurs flux indépendants dans une même connexion, sans blocage en tête de file, et la possibilité d'envoyer des datagrammes non fiables, utiles pour un jeu ou de la vidéo. Encore peu répandue côté serveur, elle vise à terme les usages où les WebSockets montrent leurs limites.

## Comment choisir ?

```javascript
Polling        un léger retard est acceptable, simplicité maximale
Long polling   repli quand rien d'autre ne passe
SSE            le serveur pousse, le client écoute
WebSockets     échanges fréquents dans les deux sens
```

Le bon choix est souvent le plus simple qui répond au besoin. Beaucoup d'applications dites temps réel n'ont besoin que de SSE : le serveur pousse les nouveautés, et les rares actions de l'utilisateur passent par des requêtes ordinaires. Un polling bien réglé suffit parfois. Les WebSockets se justifient quand le client envoie lui aussi beaucoup de messages, ou quand la latence de chaque échange compte, comme dans un jeu ou une édition collaborative.

<aside class="retenir">

HTTP ne permet pas au serveur de parler en premier, d'où quatre techniques. Le polling redemande à intervalles, le long polling fait patienter la requête, les SSE gardent une réponse HTTP ouverte pour pousser des événements du serveur vers le client, avec reconnexion automatique. Les WebSockets transforment la connexion en canal bidirectionnel après un `101 Switching Protocols`. Une connexion durable exige heartbeats, reconnexion avec resynchronisation et diffusion entre serveurs.

</aside>
