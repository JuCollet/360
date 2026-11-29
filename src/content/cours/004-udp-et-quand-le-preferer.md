---
numero: 4
titre: "UDP et quand le préférer"
objectif: "Savoir pourquoi la vidéo, les jeux, le DNS et QUIC utilisent UDP."
partie: "I"
---

## UDP en une phrase

Une fois TCP connu, **UDP** (User Datagram Protocol) se comprend vite : c'est essentiellement un protocole de transport qui renonce à presque tout ce que fait TCP. UDP, c'est IP, plus les ports, plus une somme de contrôle. Et c'est à peu près tout.

Il ajoute aux paquets IP les numéros de port source et destination, pour savoir à quel programme livrer les données, et une somme de contrôle, pour détecter un paquet corrompu, qui sera simplement jeté. Son en-tête fait 8 octets, contre 20 au minimum pour TCP.

Ce qu'il n'a **pas** :

- pas de handshake : on envoie directement, dès le premier paquet ;
- pas de numéros de séquence, donc aucune remise en ordre ;
- pas d'accusé de réception ni de retransmission : un paquet perdu est perdu ;
- pas de contrôle de flux ni de contrôle de congestion ;
- pas de notion de connexion : chaque paquet, appelé **datagramme**, est indépendant des autres.

Une conséquence moins visible : UDP préserve les frontières des messages. Là où TCP livre un flux continu d'octets que l'application doit elle-même découper, chaque datagramme UDP envoyé arrive (s'il arrive) comme un bloc distinct, de la même taille. Pour éviter qu'un datagramme soit fragmenté en route, on le garde en général sous la taille d'une trame, autour de 1 200 à 1 400 octets.

L'image classique : TCP ressemble à un appel téléphonique, où l'on établit la ligne, échange dans l'ordre puis raccroche. UDP ressemble à l'envoi de cartes postales : rapide et sans formalité, mais certaines n'arrivent pas, et pas forcément dans l'ordre d'envoi.

## Pourquoi voudrait-on moins de garanties ?

Chaque garantie de TCP a un prix. Le handshake coûte un aller-retour avant le premier octet utile. La retransmission ajoute de l'attente, au minimum un aller-retour supplémentaire. La remise en ordre provoque le blocage en tête de file : tout ce qui suit un paquet perdu attend son remplacement. Le contrôle de congestion, enfin, ralentit l'envoi au moindre signe de perte.

Pour certaines données, ce prix est pire que la perte elle-même. UDP laisse alors l'application décider de ce qui mérite d'être garanti, et de quelle façon.

## Les données périssables : voix, vidéo, jeux

Dans un appel vidéo, retransmettre un morceau de son 200 ms plus tard ne sert à rien : la conversation est déjà passée à la suite. Mieux vaut un bref grésillement, que le logiciel masque souvent par interpolation, qu'une image figée qui attend un paquet devenu obsolète.

Dans un jeu en ligne, la position d'un joueur est envoyée des dizaines de fois par seconde. Une mise à jour perdue est rendue inutile par la suivante, qui arrive quelques millisecondes plus tard. Attendre sa retransmission ne ferait que geler l'affichage pour une information périmée.

Le critère est simple : **quand la donnée suivante remplace la précédente, retransmettre est une perte de temps.** Ces applications ajoutent souvent par-dessus UDP leurs propres mécanismes : numéros de séquence pour détecter l'ordre, tampon de lissage pour absorber les variations de délai (la gigue), et fiabilité réservée aux seuls messages importants.

## Les petits échanges question-réponse : le DNS

Une requête DNS tient dans un seul paquet, la réponse aussi la plupart du temps. Avec TCP, il faudrait un handshake complet avant même de poser la question, ce qui doublerait au minimum le temps de l'échange. Avec UDP, on envoie la question, on reçoit la réponse, et c'est terminé.

Si la réponse ne vient pas, le client repose simplement la question après un court délai, éventuellement à un autre serveur. **L'application gère elle-même la fiabilité, de façon beaucoup plus légère que TCP.** Le DNS bascule d'ailleurs sur TCP quand une réponse est trop grosse pour un datagramme. D'autres protocoles d'infrastructure suivent la même logique, comme NTP pour la synchronisation des horloges ou DHCP pour la configuration des appareils.

## La diffusion sur le réseau local

TCP relie deux machines précises, après un handshake entre elles. UDP, qui n'a pas de connexion, peut envoyer un même paquet à toutes les machines du réseau local d'un coup (**broadcast**) ou à un groupe de machines abonnées (**multicast**).

C'est le mécanisme qu'utilisent souvent les protocoles de **découverte** : un téléphone qui cherche un téléviseur ou une enceinte pour y diffuser du contenu, un système domotique qui détecte un nouvel appareil, une imprimante qui s'annonce. Le principe est toujours une question du type « qui est là ? » envoyée à tout le réseau, à laquelle chaque appareil concerné répond.

## Une page blanche pour construire son protocole : QUIC

UDP est si minimaliste qu'il sert de **page blanche** pour bâtir de nouveaux protocoles. Le plus important est **QUIC**, sur lequel repose HTTP/3. QUIC réimplémente par-dessus UDP ce qu'il veut garder de TCP, la fiabilité et le contrôle de congestion, tout en corrigeant ses défauts :

- des flux indépendants à l'intérieur d'une même connexion, si bien qu'une perte ne bloque que le flux concerné ;
- le chiffrement TLS intégré dès le handshake, ce qui économise un aller-retour à l'ouverture ;
- des connexions identifiées par un numéro plutôt que par les adresses, ce qui leur permet de survivre au passage du Wi-Fi au réseau mobile.

Pourquoi ne pas simplement améliorer TCP ? Parce que TCP est implémenté dans le noyau des systèmes d'exploitation et que d'innombrables équipements réseau (pare-feu, routeurs d'entreprise, box) l'inspectent et s'attendent à un comportement précis. Le faire évoluer prend des décennies. UDP, lui, passe presque partout, et QUIC vit dans l'application ou dans une bibliothèque : il peut être mis à jour aussi souvent qu'un navigateur.

## Le revers de la médaille

Choisir UDP, c'est accepter des responsabilités.

- **La fiabilité devient l'affaire de l'application.** Si certaines données doivent absolument arriver, c'est à elle de gérer accusés de réception et renvois.
- **La congestion aussi.** Un programme UDP mal écrit peut inonder le réseau sans jamais ralentir, au détriment de tous les autres flux. Les protocoles sérieux (QUIC, les logiciels de visioconférence) ajoutent leur propre régulation du débit.
- **Le NAT est moins accommodant.** La box garde une table des connexions pour renvoyer les réponses à la bonne machine. Avec TCP, elle voit l'ouverture et la fermeture. Avec UDP, il n'y a pas de connexion à observer : elle conserve l'entrée quelques dizaines de secondes après le dernier paquet, puis l'efface. D'où les petits paquets réguliers de maintien (keepalive) qu'envoient les applications UDP pour garder le passage ouvert.
- **Une porte pour certaines attaques.** Sans handshake, rien ne vérifie que l'adresse source d'un paquet est la vraie. Un attaquant peut envoyer une petite requête à un serveur DNS mal configuré en usurpant l'adresse de sa victime : le serveur envoie une réponse bien plus grosse à la victime. Répété sur des milliers de serveurs, c'est une **attaque par amplification**, une forme de déni de service distribué (DDoS).

## Et côté navigateur ?

Le JavaScript d'une page web n'a **pas accès à UDP directement**, pour des raisons de sécurité : une page pourrait sinon envoyer n'importe quoi à n'importe quelle machine. On en profite indirectement par trois voies :

- **HTTP/3**, de façon totalement transparente pour le code ;
- **WebRTC**, pour la visioconférence et les appels dans le navigateur, qui peut aussi ouvrir des canaux de données non fiables entre deux navigateurs ;
- **WebTransport**, plus récent, qui donne accès depuis JavaScript à des flux et des datagrammes QUIC vers un serveur.

## En pratique : observer UDP

Quelques commandes suffisent pour voir UDP à l'œuvre sur une machine Linux ou macOS :

```javascript
ss -uln                      # ports UDP en écoute (Linux)
dig exemple.be               # une requête DNS, envoyée en UDP
nc -u 192.168.1.20 9999      # envoyer des datagrammes à la main
```

Avec `nc -u`, on constate une différence frappante avec TCP : l'envoi « réussit » toujours, même si aucun programme n'écoute de l'autre côté, puisqu'il n'y a ni handshake ni accusé de réception pour signaler le problème. Au mieux, la machine distante renvoie un message ICMP « port injoignable », que l'expéditeur peut ou non remarquer. Dans un outil de capture comme Wireshark, on voit aussi qu'une conversation UDP n'a ni début ni fin : seulement des datagrammes isolés, dans un sens puis dans l'autre.

## Choisir entre TCP et UDP

La question décisive : **la donnée suivante remplace-t-elle la précédente ?** Pour un vote, un message de discussion, une transaction ou l'appui sur un bouton dans une application interactive, la réponse est non : chaque événement compte, et en perdre un fausserait le résultat. TCP, directement ou via HTTP et les WebSockets, est alors le bon choix. Sur un réseau local, où les pertes sont rares et les allers-retours de l'ordre de la milliseconde, ses inconvénients sont d'ailleurs presque invisibles. UDP brille au contraire pour un flux continu en temps réel : un son, une vidéo, des positions, un curseur partagé.

<aside class="retenir">

UDP, c'est IP plus les ports et une somme de contrôle, sans handshake, ordre, retransmission ni contrôle de congestion. On le préfère quand la fraîcheur compte plus que l'exhaustivité (voix, vidéo, jeux), pour les échanges d'un seul aller-retour (DNS), pour la diffusion locale, ou comme base d'un protocole sur mesure comme QUIC. TCP reste le choix quand chaque octet compte.

</aside>
