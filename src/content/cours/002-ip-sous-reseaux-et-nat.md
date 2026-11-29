---
numero: 2
titre: "IP, sous-réseaux et NAT"
objectif: "Comprendre comment un paquet trouve sa route, comparer IPv4 et IPv6, et voir pourquoi un routeur domestique fait du NAT."
partie: "I"
---

## L'adresse IP : un réseau et une machine

Une adresse **IPv4** est un nombre de 32 bits, qu'on écrit en quatre nombres de 0 à 255 séparés par des points : `192.168.1.42`. Chacun de ces quatre nombres représente 8 bits, un octet. Ces 32 bits contiennent deux informations : **le réseau** auquel appartient la machine, et **la machine** elle-même dans ce réseau, comme une adresse postale contient une ville et un numéro dans une rue.

La frontière entre les deux est indiquée par la notation **CIDR** (Classless Inter-Domain Routing) : `192.168.1.42/24` signifie que les 24 premiers bits désignent le réseau (`192.168.1`) et que les 8 restants désignent la machine. Avec 8 bits, on peut numéroter 256 adresses, dont deux sont réservées : la première (`192.168.1.0`) désigne le réseau lui-même, la dernière (`192.168.1.255`) est l'adresse de diffusion, qui touche toutes les machines du réseau. Un `/24` accueille donc 254 machines.

Plus le nombre après la barre est grand, plus le réseau est petit. Chaque bit en moins pour le réseau double le nombre d'adresses : un `/23` en contient 512, un `/16` en offre 65 536 (dont 65 534 utilisables), alors qu'un `/30` n'en laisse que deux utilisables, ce qui suffit pour relier deux routeurs entre eux. Découper une plage d'adresses en réseaux plus petits, c'est créer des **sous-réseaux**.

L'ancienne notation du **masque de sous-réseau**, `255.255.255.0`, dit exactement la même chose qu'un `/24` : en binaire, 24 bits à 1 suivis de 8 bits à 0. On la croise encore dans les réglages réseau des systèmes d'exploitation.

## Envoyer un paquet : local ou passerelle ?

Avant d'envoyer un paquet, une machine se pose une seule question : **la destination est-elle dans mon sous-réseau ?** Pour le savoir, elle applique son masque à l'adresse de destination et compare le résultat à sa propre partie réseau.

Si la destination est locale, la machine peut lui parler directement. Mais sur un réseau local, on ne s'adresse pas aux machines par leur IP : on leur envoie des trames de couche 2, avec leur adresse **MAC**. Pour trouver la MAC qui correspond à une IP, la machine utilise **ARP** (Address Resolution Protocol). Elle diffuse à tout le réseau (en broadcast) la question « qui a l'adresse 192.168.1.20 ? », seule la machine concernée répond avec sa MAC, et la réponse est gardée quelques minutes dans un cache, pour ne pas reposer la question à chaque paquet.

Si la destination n'est pas locale, la machine envoie le paquet à sa **passerelle par défaut**, généralement la box ou le routeur du réseau. Le paquet garde comme destination IP le serveur final, mais la trame qui l'emporte est adressée à la MAC de la passerelle, obtenue elle aussi par ARP. C'est l'illustration directe du principe vu au chapitre précédent : la couche 2 fait un saut, la couche 3 fait tout le trajet.

## Le routage de proche en proche

Chaque routeur sur le trajet fait le même raisonnement avec sa **table de routage** : une liste de réseaux de destination et, pour chacun, le prochain routeur vers lequel envoyer le paquet. Une route par défaut, notée `0.0.0.0/0`, attrape tout ce qui ne correspond à aucune autre ligne.

Si plusieurs routes correspondent à une destination, le routeur choisit **la plus précise**, celle qui a le préfixe le plus long. Une route vers `10.1.2.0/24` l'emporte donc sur une route vers `10.0.0.0/8` pour une adresse comme `10.1.2.7`, parce qu'elle décrit le chemin d'un ensemble plus restreint d'adresses. Le paquet avance ainsi de proche en proche, sans qu'aucun routeur ne connaisse le chemin complet : chacun sait seulement à qui le passer ensuite. Les grands opérateurs échangent entre eux ces informations de routage avec le protocole **BGP**, qui permet à Internet de se réorganiser quand un lien tombe.

Chaque paquet porte aussi un compteur, le **TTL** (Time To Live), décrémenté de un à chaque routeur. Arrivé à zéro, le paquet est jeté et un message d'erreur est renvoyé à l'expéditeur. Ce mécanisme empêche un paquet de tourner indéfiniment en cas de boucle de routage. L'outil `traceroute` l'exploite astucieusement : il envoie des paquets avec un TTL de 1, puis 2, puis 3, et chaque routeur qui jette un paquet se dévoile en renvoyant l'erreur, ce qui affiche la liste des routeurs traversés.

## DHCP : la configuration automatique

En rejoignant un réseau, un appareil ne connaît rien : ni son adresse, ni le réseau où il se trouve. Il diffuse une demande **DHCP** (Dynamic Host Configuration Protocol), et le serveur DHCP du réseau, souvent intégré à la box, lui répond avec tout ce dont il a besoin : une adresse IP, le masque du sous-réseau, l'adresse de la passerelle par défaut et celle du serveur DNS à utiliser. L'adresse est prêtée pour une durée limitée, le **bail**, puis renouvelée tant que l'appareil reste présent. Pour qu'un serveur garde toujours la même adresse, on configure une réservation DHCP associée à sa MAC, ou une adresse fixe hors de la plage distribuée.

## Adresses publiques et privées

Avec 32 bits, IPv4 ne permet qu'environ 4,3 milliards d'adresses, bien moins que le nombre d'appareils connectés. Pour ne pas les épuiser, trois plages ont été réservées à un usage **privé**, à l'intérieur des réseaux locaux :

- `10.0.0.0/8` ;
- `172.16.0.0/12` ;
- `192.168.0.0/16`.

Ces adresses ne sont jamais routées sur Internet : des millions de réseaux domestiques utilisent `192.168.1.10` au même moment sans conflit. Une adresse est publique ou privée selon la plage à laquelle elle appartient, pas selon le découpage CIDR qu'on en fait : `192.168.1.0/24` et `192.168.0.0/16` sont tous deux privés. D'autres plages ont un rôle particulier, comme `127.0.0.0/8` pour la boucle locale de chaque machine.

## Le NAT : partager une seule adresse publique

Si les machines d'une maison ou d'un bureau ont des adresses privées, comment accèdent-elles à Internet ? Grâce au **NAT** (Network Address Translation) du routeur, qui possède, lui, une adresse publique attribuée par le fournisseur d'accès.

Quand un ordinateur envoie une requête vers un serveur, la box remplace l'adresse source privée, et généralement le port source, par sa propre adresse publique et un port libre. Elle note la correspondance dans une **table** :

```javascript
192.168.1.42:51000  ->  81.240.12.7:40001  ->  serveur:443
```

Quand la réponse revient sur le port 40001, la box consulte sa table, retrouve l'ordinateur d'origine, réécrit l'adresse et le port de destination et lui transmet le paquet. Pour le serveur, toute la maison n'est qu'une seule adresse.

Conséquence majeure : **tout paquet entrant qui ne correspond à aucune entrée de la table est jeté**. Une machine derrière un NAT peut contacter Internet, mais Internet ne peut pas la contacter de sa propre initiative. C'est une protection de fait, et c'est aussi la raison pour laquelle héberger un service chez soi demande une configuration particulière : soit une **redirection de port** sur la box, qui envoie tout ce qui arrive sur un port donné vers une machine interne, soit un **tunnel** sortant vers un service extérieur qui relaie ensuite les visiteurs. Le tunnel a l'avantage de ne rien ouvrir sur la box, puisque c'est la machine interne qui initie la connexion.

Les opérateurs mobiles et certains fournisseurs ajoutent parfois un second niveau de NAT dans leur propre réseau (le **CGNAT**). L'adresse « publique » de la box est alors elle-même partagée, et la redirection de port devient impossible : seul le tunnel fonctionne.

## IPv6 : la fin de la pénurie

**IPv6** utilise des adresses de 128 bits, écrites en hexadécimal par groupes de quatre chiffres : `2001:db8:85a3::8a2e:370:7334`, où `::` remplace une suite de groupes nuls. Le nombre d'adresses disponibles est tel que chaque appareil peut recevoir une adresse publique, et chaque foyer reçoit généralement un bloc entier. Le NAT n'y est donc plus nécessaire. La protection repose alors explicitement sur le pare-feu de la box, qui bloque les connexions entrantes non sollicitées : le même résultat que le NAT, mais obtenu par une règle plutôt que par effet de bord.

IPv4 et IPv6 cohabitent depuis des années : la plupart des systèmes ont les deux, et un même nom de domaine peut pointer vers une adresse de chaque type. Le navigateur tente généralement les deux en parallèle et garde la plus rapide.

## En pratique : localhost, 0.0.0.0 et l'adresse de la machine

Une confusion fréquente en développement concerne l'adresse sur laquelle un serveur écoute :

- `127.0.0.1`, ou `localhost`, est l'adresse de **boucle locale** : un serveur qui n'écoute que là n'est joignable que depuis la machine elle-même ;
- `0.0.0.0`, utilisé comme adresse d'écoute, signifie « **toutes les interfaces** » : le serveur accepte les connexions arrivant par n'importe quelle adresse de la machine. C'est ce que fait l'option `--host` d'un serveur de développement comme Vite.

Mais `0.0.0.0` n'est pas une adresse à laquelle on se connecte. Pour tester depuis un téléphone sur le même réseau Wi-Fi, il faut utiliser l'adresse réelle de la machine sur le réseau local, par exemple `192.168.1.42`, qu'on obtient avec `ip addr` sous Linux, `ifconfig` sous macOS ou `ipconfig` sous Windows. Dans un conteneur, le même piège existe : un serveur qui écoute sur `127.0.0.1` à l'intérieur du conteneur est injoignable depuis l'extérieur, il doit écouter sur `0.0.0.0`.

<aside class="retenir">

Le CIDR sépare la partie réseau de la partie machine d'une adresse. Une machine envoie directement (via ARP et la MAC) si la destination est dans son sous-réseau, sinon elle passe par sa passerelle ; les routeurs choisissent la route au préfixe le plus long. DHCP distribue la configuration, le NAT partage une adresse publique et bloque de fait tout trafic entrant non sollicité, IPv6 rend ce partage inutile.

</aside>
