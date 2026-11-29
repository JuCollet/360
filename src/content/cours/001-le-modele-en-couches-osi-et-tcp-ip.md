---
numero: 1
titre: "Le modèle en couches (OSI et TCP/IP)"
objectif: "Situer n'importe quel protocole dans la pile et comprendre ce que chaque couche apporte."
partie: "I"
---

## Pourquoi découper en couches ?

Afficher une page web demande de résoudre une foule de problèmes à la fois. Il faut transformer des bits en signaux électriques, lumineux ou radio, trouver la bonne machine sur un réseau local, traverser des dizaines de routeurs jusqu'à l'autre bout du monde, livrer les données au bon programme, dans l'ordre et sans trou, puis enfin comprendre ce qu'elles veulent dire.

Plutôt que d'écrire un énorme protocole qui ferait tout, on découpe le problème en **couches**. Chaque couche résout un seul problème, s'appuie sur la couche du dessous sans connaître ses détails, et offre un service à la couche du dessus. Elle ne parle, conceptuellement, qu'à la couche équivalente de l'autre machine : le TCP du client dialogue avec le TCP du serveur, le HTTP du navigateur avec le HTTP du serveur, chacun en ignorant comment les couches inférieures transportent ses messages.

C'est exactement le principe d'une bonne architecture frontend. Un composant n'a pas besoin de savoir comment la bibliothèque de requêtes met ses données en cache, et cette bibliothèque ignore à son tour comment `fetch` ouvre une connexion. Le bénéfice est le même : **on peut remplacer une couche sans toucher aux autres**. Le Wi-Fi a remplacé le câble, IPv6 se déploie progressivement, HTTP/3 a remplacé TCP par QUIC, et le code des applications web n'a pas eu à changer.

## Les sept couches du modèle OSI

Le modèle **OSI** (Open Systems Interconnection) est la référence théorique, publiée dans les années 1980. Il décrit sept couches, de la plus physique à la plus proche de l'application. Le moyen mnémotechnique classique pour les retenir dans l'ordre : « **P**our **L**e **R**éseau, **T**out **S**e **P**asse **A**utomatiquement ».

1. **Physique** : transmettre des bits sous forme de signaux sur un support (câble cuivre, fibre optique, ondes radio). On y parle de tensions, de fréquences et de débit brut.
2. **Liaison** : faire communiquer deux machines directement reliées, sur le même réseau local. On y trouve Ethernet, le Wi-Fi et les adresses **MAC**, gravées dans chaque carte réseau.
3. **Réseau** : acheminer un paquet de bout en bout, à travers plusieurs réseaux successifs. C'est le domaine d'**IP** et des routeurs.
4. **Transport** : livrer les données au bon programme sur la machine de destination, avec ou sans garantie de fiabilité. On y trouve **TCP**, **UDP** et les **ports**.
5. **Session** : organiser le dialogue dans la durée, par exemple reprendre un échange interrompu.
6. **Présentation** : gérer le format des données (encodage des caractères, compression, chiffrement).
7. **Application** : le protocole qui a un sens pour l'application elle-même : **HTTP**, **DNS**, SMTP pour les e-mails, SSH pour l'administration à distance.

Chaque couche donne aussi un nom différent à son unité de données : on parle de **trame** en couche 2, de **paquet** en couche 3, de **segment** pour TCP et de **datagramme** pour UDP en couche 4, et de **message** ou de requête en couche 7. Ces mots se retrouvent dans la documentation et les outils d'analyse.

## Le modèle TCP/IP, celui qu'on utilise vraiment

Internet ne suit pas OSI à la lettre. Le modèle réellement utilisé, dit **TCP/IP**, est né en parallèle et fusionne certaines couches. Les couches 5, 6 et 7 n'en forment qu'une, l'application, car dans la pratique ce sont les protocoles applicatifs qui gèrent eux-mêmes leur dialogue et leurs formats. Les couches 1 et 2 sont souvent regroupées sous le nom d'accès réseau.

Certains protocoles ne rentrent proprement dans aucune case. **TLS**, par exemple, chiffre les données (un rôle de présentation) mais se place juste au-dessus de TCP et sous HTTP. QUIC, lui, réimplémente des fonctions de transport par-dessus UDP. Le modèle est un outil pour raisonner, pas une loi.

En pratique, les développeurs parlent surtout de quatre couches, désignées par leur numéro OSI :

- **couche 2** : le réseau local et les adresses MAC ;
- **couche 3** : IP et l'acheminement de bout en bout ;
- **couche 4** : TCP ou UDP, et les ports ;
- **couche 7** : HTTP, DNS et les autres protocoles applicatifs.

Quand on entend « un load balancer L4 », « un pare-feu L7 » ou « un switch L2 », c'est de ces numéros qu'il s'agit.

## L'encapsulation : des enveloppes dans des enveloppes

Quand un navigateur envoie une requête HTTP, chaque couche ajoute ses propres informations, un **en-tête**, autour des données qu'elle reçoit de la couche du dessus :

```javascript
[ Ethernet [ IP [ TCP [ HTTP : GET /index.html ] ] ] ]
  couche 2   3     4     7
```

La requête HTTP est glissée dans une enveloppe TCP, qui indique les ports de départ et d'arrivée ainsi que les numéros de séquence. Ce segment est lui-même glissé dans une enveloppe IP, qui indique les adresses IP source et destination. Le tout est enfin placé dans une trame Ethernet ou Wi-Fi, qui indique l'adresse MAC du prochain appareil sur le trajet et se termine par un code de contrôle d'erreurs.

L'expéditeur **encapsule** de la couche 7 vers la couche 1. Le destinataire **décapsule** dans l'autre sens, de la couche 1 vers la couche 7 : chaque couche lit l'en-tête qui la concerne, le retire, puis passe le contenu à la couche du dessus en s'aidant de l'en-tête pour savoir à qui le confier (le champ « protocole » d'IP dit s'il s'agit de TCP ou d'UDP, le port TCP dit quel programme attend les données).

Ces enveloppes ont un coût. Une trame Ethernet transporte au plus 1 500 octets de données (la **MTU**). Après les en-têtes IP et TCP, il reste environ 1 460 octets pour la requête elle-même. Une réponse HTTP de plusieurs centaines de kilo-octets est donc découpée en centaines de segments, chacun avec son propre jeu d'enveloppes.

Un détail est essentiel. À chaque routeur traversé, l'enveloppe de couche 2 est retirée puis remplacée par une nouvelle, adaptée au réseau suivant : l'adresse MAC de destination devient celle du prochain routeur, et le réseau suivant n'est d'ailleurs pas forcément de l'Ethernet. L'enveloppe IP, elle, garde les mêmes adresses source et destination du début à la fin du voyage (à l'exception de la traduction d'adresses faite par une box, vue au chapitre suivant). **La couche 2 sert à faire un saut, la couche 3 à faire tout le trajet.**

## Chaque équipement remonte juste assez haut

Un équipement réseau n'ouvre que les enveloppes dont il a besoin pour faire son travail :

- un **switch** travaille en couche 2 : il lit l'adresse MAC de destination et transmet la trame sur le bon port physique, sans s'intéresser à IP ;
- un **routeur** travaille en couche 3 : il lit l'adresse IP de destination et choisit le prochain saut dans sa table de routage ;
- un **pare-feu** classique filtre en couches 3 et 4 (adresses et ports), un pare-feu applicatif remonte jusqu'en couche 7 pour inspecter les requêtes ;
- un **load balancer** peut travailler en couche 4, en répartissant les connexions TCP sans lire leur contenu, ou en couche 7, en lisant la requête HTTP pour router selon l'URL, un en-tête ou un cookie.

Plus un équipement remonte haut, plus il peut prendre des décisions fines, mais plus il doit travailler pour chaque paquet. Remonter en couche 7 sur une connexion HTTPS impose en plus de déchiffrer le trafic, donc de détenir le certificat du site : c'est pourquoi les load balancers L7 sont souvent l'endroit où se termine le chiffrement.

## En pratique : les erreurs trahissent la couche

Le modèle en couches est surtout un formidable outil de diagnostic. Quand « ça ne marche pas », le type d'erreur indique souvent la couche en cause :

- **le nom ne se résout pas** (`ERR_NAME_NOT_RESOLVED`, `ENOTFOUND`) : problème DNS, avant même de chercher à contacter le serveur ;
- **un délai dépassé** (timeout) : les paquets partent mais aucune réponse ne revient. C'est souvent un problème de route, ou un pare-feu qui jette les paquets en silence (couche 3) ;
- **`ECONNREFUSED`** : la machine est joignable et répond, mais aucun programme n'écoute sur ce port, ou le pare-feu de la machine refuse activement (couche 4) ;
- **une erreur de certificat** : la connexion TCP est établie, mais la négociation TLS échoue (certificat expiré, nom qui ne correspond pas, chaîne incomplète) ;
- **un code 404 ou 500** : tout le réseau fonctionne parfaitement, c'est l'application qui répond, et c'est elle qu'il faut examiner (couche 7).

Le bon réflexe consiste à remonter les couches du bas vers le haut. Chaque étape validée élimine toutes celles du dessous : une réponse 500 prouve que le DNS, la route, le port et TLS fonctionnent. À l'inverse, si la machine ne répond même pas, inutile de relire le code du serveur. Des outils simples correspondent à chaque niveau : `ping` et `traceroute` pour la couche 3, `nc` ou `telnet` pour vérifier qu'un port est ouvert, `openssl s_client` pour TLS, `curl -v` pour voir tout l'échange HTTP.

<aside class="retenir">

Chaque couche résout un seul problème et s'appuie sur celle du dessous sans en connaître les détails, ce qui permet de faire évoluer l'une sans toucher aux autres. En pratique, on retient les couches 2 (MAC, réseau local), 3 (IP, de bout en bout), 4 (ports, TCP et UDP) et 7 (HTTP, DNS). L'expéditeur encapsule de 7 vers 1, le destinataire décapsule de 1 vers 7, et à chaque routeur seule l'enveloppe de couche 2 change. Face à une panne, le type d'erreur désigne la couche à examiner.

</aside>
