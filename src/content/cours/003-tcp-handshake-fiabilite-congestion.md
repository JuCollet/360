---
numero: 3
titre: "TCP : handshake, fiabilité, congestion"
objectif: "Expliquer comment TCP garantit l'ordre et la livraison, et ce que cela coûte."
partie: "I"
---

## Le problème : IP ne garantit rien

IP sait acheminer un paquet d'une machine à une autre, mais seulement « au mieux ». Un paquet peut se perdre, parce qu'un routeur saturé l'a jeté. Il peut arriver en double, ou arriver après un paquet envoyé plus tard, parce qu'il a pris une autre route. Il peut même être corrompu en chemin.

Or un navigateur veut recevoir un fichier HTML complet, dans l'ordre, sans trou. **TCP** (Transmission Control Protocol), en couche 4, s'intercale entre IP et l'application pour transformer ces paquets peu fiables en un **flux d'octets fiable et ordonné**. Le code appelle `fetch()` et lit une réponse complète ; TCP s'est occupé de tout le reste.

TCP ajoute aussi les **ports**. L'adresse IP désigne la machine, le port désigne le programme qui écoute dessus : 443 pour HTTPS, 5432 pour PostgreSQL, 5173 pour un serveur de développement. Une connexion TCP est identifiée par quatre valeurs : adresse et port du client, adresse et port du serveur. C'est ce qui permet à un même serveur de gérer des milliers de connexions sur le même port 443. Une erreur `ECONNREFUSED` est donc une erreur de couche 4 : la machine répond, mais rien n'écoute sur ce port.

## Le handshake : se mettre d'accord avant de parler

À l'ouverture de la connexion, et **une seule fois par connexion**, client et serveur échangent trois messages :

1. **SYN** : le client annonce qu'il veut se connecter, et le numéro à partir duquel il numérotera ses octets ;
2. **SYN-ACK** : le serveur accepte, confirme avoir reçu ce numéro, et annonce à son tour son propre numéro de départ ;
3. **ACK** : le client confirme avoir reçu le numéro du serveur.

L'enjeu est que chacun connaisse le point de départ de la numérotation de l'autre. Le handshake sert aussi à négocier quelques options, comme la taille maximale de segment que chacun accepte (la **MSS**, environ 1 460 octets sur Ethernet) ou un facteur d'échelle qui autorise des fenêtres de réception plus grandes que les 64 Ko prévus à l'origine. Le coût est **un aller-retour complet (RTT) avant de pouvoir envoyer la première requête**. Ce temps vient de la distance et de la latence du réseau, pas de la puissance du serveur : si l'aller-retour prend 50 ms, aucun serveur, si rapide soit-il, ne fera mieux. En HTTPS, le handshake TLS ajoute encore un aller-retour avec TLS 1.3, ou deux avec TLS 1.2.

Ce coût est visible dans l'onglet Network des outils de développement du navigateur, dans le détail « Timing » d'une requête : les lignes *Initial connection* et *SSL* mesurent ces handshakes. Sur une connexion déjà ouverte et réutilisée, elles disparaissent.

À la fin, la connexion est fermée par un échange de messages **FIN**, chaque côté indiquant qu'il n'a plus rien à envoyer.

## La fiabilité : numéroter et accuser réception

TCP repose sur trois idées simples.

**Chaque côté numérote ses propres octets**, indépendamment de l'autre. On compte des octets, pas des paquets : un segment qui porte le numéro 5001 et 1 460 octets de données couvre les octets 5001 à 6460.

**Le numéro de départ est tiré au hasard**, il ne commence pas à 0. Sinon, un attaquant pourrait deviner les numéros en cours et injecter de faux paquets dans une connexion. Cela évite aussi de confondre une nouvelle connexion avec des paquets égarés d'une ancienne. Les outils d'analyse comme Wireshark affichent des numéros relatifs qui partent de 0, uniquement pour la lisibilité.

**L'accusé de réception (ACK)** n'est pas un nouveau handshake : c'est un simple champ de l'en-tête de chaque segment, renvoyé au fil de l'eau. Il annonce **le prochain octet attendu**, et il est **cumulatif** : un seul ACK confirme tout ce qui précède.

```javascript
Handshake
  Client  -> SYN       seq=1000
  Serveur -> SYN-ACK   seq=5000  ack=1001
  Client  -> ACK       ack=5001

Données
  Serveur -> 1460 octets  seq=5001
  Serveur -> 1460 octets  seq=6461
  Client  -> ACK          ack=7921
```

Grâce aux numéros, le destinataire peut **remettre dans l'ordre** (les segments arrivés en avance attendent dans un tampon), **éliminer les doublons** et **détecter les pertes**. Supposons que le segment 5001 se perde mais que 6461 arrive. Le destinataire garde 6461 de côté et continue de répondre `ack=5001`, ce qui revient à dire « j'attends toujours 5001 ». Après environ trois ACK identiques, l'expéditeur comprend qu'il y a un trou et retransmet 5001 sans attendre : c'est la **retransmission rapide**. Le trou comblé, le destinataire possède tout jusqu'à l'octet 7920 et saute directement à `ack=7921`.

Chaque segment porte enfin une **somme de contrôle** calculée sur son contenu : un segment corrompu en route est détecté et simplement jeté, ce qui le ramène au cas d'une perte, traitée par la retransmission.

Il existe aussi un filet de sécurité : si aucun ACK n'arrive dans un certain délai, l'expéditeur retransmet de lui-même, en espaçant de plus en plus les tentatives, sur le principe du backoff exponentiel qu'on retrouve dans les politiques de nouvelle tentative des bibliothèques de requêtes.

## Le contrôle de flux : protéger le destinataire

Le destinataire dispose d'un tampon de réception limité, que l'application vide à son rythme. Dans chaque ACK, il annonce la place qu'il lui reste : la **fenêtre de réception**. L'expéditeur n'envoie jamais plus de données non confirmées que cette fenêtre. Si l'application qui lit est lente, la fenêtre se réduit, jusqu'à zéro si nécessaire, et l'expéditeur patiente. C'est l'idée de *backpressure* des streams : le consommateur dicte le rythme au producteur.

## Le contrôle de congestion : protéger le réseau

Le contrôle de flux protège le destinataire ; il reste à protéger le réseau entre les deux. L'expéditeur ne connaît pas la capacité des liens traversés, alors il la teste, en limitant la quantité de **données en vol**, c'est-à-dire envoyées mais pas encore confirmées. Cette limite est la **fenêtre de congestion**.

- **Slow start** : au départ, elle vaut environ 10 segments, soit à peu près **14 Ko**.
- Ce n'est pas un envoi par blocs successifs. Chaque ACK qui revient libère de la place, et l'expéditeur renvoie aussitôt de nouvelles données : c'est une **fenêtre glissante**, un flux continu.
- Tant qu'aucune perte n'est constatée, la fenêtre **double à chaque aller-retour** : 14, 28, 56, 112 Ko, puis la croissance ralentit à l'approche de la capacité estimée.
- À la moindre perte, l'expéditeur considère que le réseau sature et **réduit fortement** sa fenêtre, avant de remonter progressivement.

À chaque instant, l'expéditeur respecte la plus petite des deux fenêtres, celle de réception et celle de congestion. Les deux mécanismes jouent dans les deux sens de la connexion : on parle d'expéditeur et de destinataire, pas de client et de serveur. Lors d'un envoi de fichier, c'est le navigateur qui fait le slow start.

Conséquence pratique : **une connexion neuve est lente**, même sur la fibre, car il lui faut plusieurs allers-retours pour atteindre son plein débit. D'où la « règle des 14 Ko » en performance web : ce qui est indispensable au premier affichage (le HTML et le CSS critique) gagne à tenir dans le premier aller-retour.

## Ce que ça coûte, et comment le web contourne

**Le coût des connexions.** Handshake TCP, handshake TLS, slow start : ouvrir une connexion est cher. Le web a donc multiplié les moyens de l'éviter :

- le **keep-alive** garde la connexion ouverte pour les requêtes suivantes, qui profitent d'une fenêtre de congestion déjà élargie ;
- **HTTP/2** fait passer toutes les requêtes vers un domaine dans une seule connexion, en parallèle (le multiplexage) ;
- `<link rel="preconnect">` ouvre la connexion à l'avance, avant même que la ressource soit demandée ;
- les **WebSockets** sont des connexions TCP gardées ouvertes longtemps : handshakes et slow start sont payés une seule fois, puis chaque message part immédiatement.

**Le blocage en tête de file.** Comme TCP livre tout dans l'ordre, un segment perdu retient tout ce qui le suit, même des données appartenant à d'autres requêtes. Avec HTTP/2, une seule perte bloque donc toutes les requêtes de la connexion, ce qui se ressent sur un réseau instable comme un réseau mobile en déplacement. **HTTP/3** passe par **QUIC**, construit sur UDP, qui réimplémente fiabilité et contrôle de congestion, mais **flux par flux** : une perte ne bloque plus que le flux concerné.

## Et UDP ?

L'autre protocole de couche 4 fait le choix inverse : pas de handshake, pas d'ordre, pas de retransmission, pas de contrôle de congestion. Il est utile quand la fraîcheur compte plus que l'exhaustivité (visioconférence, jeux en ligne) ou pour des échanges très courts comme le DNS. Le chapitre suivant lui est consacré.

<aside class="retenir">

TCP transforme des paquets IP non fiables en un flux d'octets fiable et ordonné, au prix d'un handshake d'un aller-retour par connexion. Chaque côté numérote ses octets à partir d'un nombre aléatoire ; l'ACK, cumulatif, annonce le prochain octet attendu et permet réordonnancement et retransmission. Le contrôle de flux protège le destinataire, le contrôle de congestion protège le réseau en démarrant à environ 14 Ko et en doublant à chaque aller-retour. Réutiliser une connexion évite handshakes et slow start.

</aside>
