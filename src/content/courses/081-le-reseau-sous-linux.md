---
number: 81
title: "Le réseau sous Linux"
goal: "Ports, sockets, pare-feu : voir le réseau depuis la machine."
part: "VIII"
---

La partie consacrée au réseau a décrit les protocoles vus de loin : adresses et sous-réseaux au chapitre 2, TCP au chapitre 3, DNS au chapitre 5, répartiteurs de charge au chapitre 10. Ce chapitre se place sur la machine elle-même, là où un service écoute sur un port, où une connexion sortante est refusée, où un nom ne se résout pas. Il clôt la partie consacrée à Linux en montrant comment le système représente le réseau, quelles commandes permettent de l'observer, et comment interpréter les messages d'erreur les plus courants, qui disent beaucoup plus qu'il n'y paraît.

## Interfaces, adresses et routes

Une machine communique par des **interfaces réseau**. Certaines correspondent à une carte physique (`eth0`, `ens3`), d'autres sont virtuelles : l'interface de bouclage `lo`, qui porte l'adresse 127.0.0.1 et ne sort jamais de la machine, les ponts et les paires d'interfaces que créent Docker et Kubernetes, les tunnels d'un réseau privé virtuel. La commande `ip`, qui remplace l'ancien `ifconfig`, les décrit toutes.

```bash
$ ip -br addr
lo        UNKNOWN  127.0.0.1/8 ::1/128
ens3      UP       10.0.1.12/24 fe80::5054:ff:fe12:3456/64
docker0   UP       172.17.0.1/16
$ ip route
default via 10.0.1.1 dev ens3
10.0.1.0/24 dev ens3 proto kernel scope link src 10.0.1.12
172.17.0.0/16 dev docker0 proto kernel scope link
```

La **table de routage** dit au noyau par où envoyer chaque paquet. Une adresse du réseau local (10.0.1.0/24) part directement par `ens3` ; tout le reste suit la **route par défaut**, vers la passerelle 10.0.1.1. La commande `ip route get 10.20.0.5` indique quelle route sera choisie pour une destination précise, ce qui tranche rapidement les doutes dans un environnement à plusieurs interfaces. L'absence de route par défaut, ou une route mal placée après l'ajout d'un réseau privé virtuel, explique bien des « No route to host ».

## Sockets et ports

Pour un programme, le réseau passe par des **sockets**, des descripteurs de fichiers particuliers au sens du chapitre 74 : on y lit et on y écrit comme dans un fichier. Un serveur crée un socket, l'**attache** (bind) à une adresse et à un port, puis se met à **l'écoute** (listen) ; le noyau accomplit alors seul la poignée de main TCP du chapitre 3 avec les clients et range les connexions établies dans une **file d'attente**, d'où le serveur les retire en les **acceptant** (accept). Chaque connexion acceptée devient un nouveau socket, identifié par le quadruplet adresse et port source, adresse et port destination.

Le choix de l'adresse d'attache est l'une des sources de problèmes les plus fréquentes. Un service attaché à **127.0.0.1** n'est joignable que depuis la machine elle-même. Attaché à **0.0.0.0** (ou `::` en IPv6), il écoute sur toutes les interfaces. Un serveur de développement qui écoute sur 127.0.0.1 à l'intérieur d'un conteneur est donc injoignable depuis l'hôte, même avec le port publié : le trafic arrive par l'interface du conteneur, pas par son bouclage. À l'inverse, une base de données attachée par erreur à 0.0.0.0 sur une machine exposée est accessible depuis Internet si aucun pare-feu ne la protège.

Les ports inférieurs à 1024 sont réservés à root ou à un processus doté de la capacité `CAP_NET_BIND_SERVICE`, présentée au chapitre 79. Côté client, le noyau attribue à chaque connexion sortante un **port éphémère**, pris dans une plage d'environ 28 000 valeurs par défaut, visible dans `/proc/sys/net/ipv4/ip_local_port_range`.

## Voir les sockets : ss

`ss`, qui remplace `netstat`, liste les sockets et leur état. Deux usages couvrent l'essentiel : savoir qui écoute sur quel port, et voir les connexions établies.

```bash
$ sudo ss -tlnp
State  Recv-Q Send-Q Local Address:Port  Process
LISTEN 0      4096       127.0.0.1:5432  users:(("postgres"))
LISTEN 0      511          0.0.0.0:80    users:(("nginx"))
LISTEN 101    100                *:8080  users:(("java"))
$ ss -tn state established '( dport = :5432 )' | wc -l
96
```

Les options se lisent comme une phrase : `-t` pour TCP, `-l` pour les sockets en écoute, `-n` pour garder les numéros sans résolution de noms, `-p` pour afficher le processus. La troisième ligne montre un problème : pour un socket en écoute, `Recv-Q` est le nombre de connexions en attente d'être acceptées et `Send-Q` la taille maximale de cette file, le **backlog**. Une file pleine (101 pour 100) signifie que l'application n'accepte plus assez vite les connexions, souvent parce que tous ses fils sont occupés (chapitre 78) ; les nouveaux clients voient leurs tentatives ignorées puis réessayées, et la latence grimpe sans aucune erreur visible côté serveur. La limite du système se règle par le paramètre `net.core.somaxconn`.

## Les états d'une connexion

Le chapitre 3 a décrit l'ouverture et la fermeture d'une connexion TCP. Sur une machine chargée, deux états de fermeture méritent l'attention.

- **TIME-WAIT** concerne le côté qui a fermé la connexion le premier. Il garde la trace de la connexion pendant une minute environ, pour absorber les paquets retardataires. Des dizaines de milliers de connexions dans cet état signalent un client qui ouvre une nouvelle connexion pour chaque requête au lieu de les réutiliser ; à l'extrême, il épuise ses ports éphémères vers une même destination et ne peut plus se connecter. Le remède est la réutilisation des connexions (keep-alive, ensemble de connexions), pas un réglage du noyau.
- **CLOSE-WAIT** concerne le côté qui a reçu la fermeture et n'a pas encore fermé son propre socket. Une accumulation est presque toujours un **bogue applicatif** : un code qui oublie de fermer une connexion ou une réponse HTTP dont le corps n'est jamais lu. Elle s'accompagne d'une croissance des descripteurs ouverts, et finit en « Too many open files » (chapitre 80).

```bash
$ ss -tan | awk 'NR>1 {print $1}' | sort | uniq -c | sort -rn
  28412 TIME-WAIT
    312 ESTAB
     57 CLOSE-WAIT
```

## Lire les erreurs de connexion

Les messages d'erreur d'une connexion sortante sont précis, à condition de savoir les traduire.

```javascript
  Message                    Cause probable
  Connection refused         rien n'écoute sur ce port, ou un
                             pare-feu rejette activement (REJECT)
  Connection timed out       paquets perdus : pare-feu qui
                             ignore (DROP), machine éteinte,
                             mauvaise route
  No route to host           aucune route, ou rejet ICMP explicite
  Name or service not known  échec de la résolution DNS
  Connection reset by peer   l'autre côté a coupé brutalement
```

La différence entre **refus** et **expiration** est la plus utile. Un refus arrive instantanément : la machine est joignable, mais personne n'écoute sur ce port, ou le service écoute sur une autre adresse. Une expiration prend plusieurs secondes : les paquets disparaissent en chemin, ce qui oriente vers un pare-feu, un groupe de sécurité du fournisseur cloud ou une route. Pour vérifier un port sans écrire de code, `nc -zv hote 5432` tente une connexion et rapporte le résultat ; `curl -v` montre en plus chaque étape d'un échange HTTP, et son option `-w` détaille le temps passé dans chacune.

```bash
$ curl -s -o /dev/null https://api.exemple.test/sante -w \
  "dns %{time_namelookup} tcp %{time_connect}\
 tls %{time_appconnect} total %{time_total}\n"
dns 0.004 tcp 0.021 tls 0.065 total 0.412
```

Cette décomposition répond à la question « où passe le temps ? » du chapitre 11 : ici, la connexion et la négociation TLS sont rapides, et l'essentiel des 412 ms est passé dans le traitement côté serveur.

## La résolution de noms sur la machine

Le chapitre 5 a décrit le DNS sur Internet ; sur la machine, la résolution suit un chemin propre. La bibliothèque C consulte l'ordre défini dans `/etc/nsswitch.conf`, habituellement le fichier `/etc/hosts` puis le DNS. Les serveurs DNS à interroger et les **domaines de recherche** sont lus dans `/etc/resolv.conf`. Les domaines de recherche ont un effet surprenant : avec l'option `ndots:5` que pose Kubernetes, un nom externe comme `api.exemple.test` est d'abord essayé avec chaque suffixe interne, ce qui multiplie les requêtes DNS ; la partie consacrée à l'infrastructure y reviendra.

```bash
$ getent hosts api.exemple.test   # comme les applications
10.0.4.21       api.exemple.test
$ dig +short api.exemple.test     # interroge le DNS seul
10.0.4.21
```

La distinction entre ces deux commandes est importante : `dig` interroge directement le serveur DNS et ignore `/etc/hosts`, alors que `getent` suit exactement le même chemin que les applications. Un écart entre les deux révèle une entrée locale oubliée. Enfin, les applications ont souvent leur propre cache : la JVM garde les résolutions en mémoire selon sa configuration de sécurité, ce qui explique qu'un service Java continue d'appeler une ancienne adresse après un changement d'enregistrement DNS.

## Suivre le chemin et capturer les paquets

Quand le problème est entre deux machines, `traceroute` ou `mtr` montrent les routeurs traversés et la latence de chacun ; `mtr` répète la mesure et met en évidence les pertes. Pour voir ce qui passe réellement sur le fil, `tcpdump` capture les paquets selon un filtre.

```bash
$ sudo tcpdump -i ens3 -nn 'tcp port 5432 and tcp[tcpflags] \
  & tcp-syn != 0'
10:51:02.10 IP 10.0.1.12.48122 > 10.0.2.7.5432: Flags [S]
10:51:03.11 IP 10.0.1.12.48122 > 10.0.2.7.5432: Flags [S]
10:51:05.13 IP 10.0.1.12.48122 > 10.0.2.7.5432: Flags [S]
```

Cette capture montre des demandes d'ouverture de connexion (SYN) répétées à intervalles croissants, sans jamais de réponse : les paquets partent bien de la machine mais sont ignorés plus loin, signature d'un pare-feu qui les écarte en silence. Pour une analyse détaillée, on enregistre la capture dans un fichier avec `-w` et on l'ouvre dans Wireshark. Le chiffrement TLS limite ce qu'on voit du contenu, mais les en-têtes TCP suffisent à la plupart des diagnostics.

## Le pare-feu

Le noyau Linux filtre les paquets grâce à **netfilter**. Les règles, autrefois écrites avec `iptables`, le sont aujourd'hui avec **nftables**, et des outils simplifiés comme ufw ou firewalld les génèrent. Le principe reste le même : des chaînes de règles examinées dans l'ordre, pour les paquets qui entrent, qui sortent ou qui traversent la machine, et une **politique par défaut** pour ceux qu'aucune règle ne retient.

```bash
$ sudo ufw default deny incoming
$ sudo ufw allow 22/tcp
$ sudo ufw allow from 10.0.1.0/24 to any port 5432 proto tcp
$ sudo nft list ruleset | head
```

La bonne pratique est de **tout refuser en entrée** puis d'ouvrir explicitement, de la source la plus étroite possible, les ports nécessaires : le moindre privilège du chapitre 76 appliqué au réseau. Une règle peut **rejeter** (REJECT, le client reçoit un refus immédiat) ou **ignorer** (DROP, le client attend jusqu'à l'expiration) ; le premier facilite le diagnostic, le second ne donne aucune information à un attaquant. Le pare-feu suit aussi l'état des connexions : une règle qui accepte les paquets d'une connexion déjà établie permet les réponses sans ouvrir tous les ports.

Netfilter assure enfin la **traduction d'adresses** (NAT) du chapitre 2. C'est par elle que Docker publie un port : une règle redirige le trafic arrivant sur le port 8080 de l'hôte vers l'adresse privée du conteneur. Ces règles s'insèrent avant celles d'ufw, si bien qu'un port publié par Docker peut rester accessible depuis l'extérieur alors que le pare-feu semble le bloquer, un piège classique. Publier sur l'adresse de bouclage (`127.0.0.1:8080:8080`) l'évite quand le port ne doit servir qu'à un relais local.

## Les espaces de noms réseau

Le noyau sait créer plusieurs piles réseau indépendantes sur la même machine, chacune avec ses interfaces, ses routes, ses règles de pare-feu et ses ports. Ces **espaces de noms réseau** sont ce qui permet à deux conteneurs d'écouter tous deux sur le port 80 sans conflit. Une paire d'interfaces virtuelles relie l'espace d'un conteneur à un pont de l'hôte, comme un câble entre deux machines. Le chapitre 82 les présente avec les autres espaces de noms qui forment un conteneur ; il suffit ici de retenir qu'un conteneur a son propre 127.0.0.1, distinct de celui de l'hôte.

## Pièges courants

Le premier piège est le **service attaché à 127.0.0.1** dans un conteneur ou une machine virtuelle, injoignable de l'extérieur. Le deuxième est l'inverse, une **base attachée à 0.0.0.0** sans pare-feu. Le troisième est de confondre **refus et expiration**, et de chercher un service arrêté quand c'est un pare-feu qui écarte les paquets. Le quatrième est d'utiliser **`dig` pour reproduire un problème d'application**, alors que celle-ci passe par `/etc/hosts` et ses propres caches. Le cinquième est de **régler le noyau contre TIME-WAIT** au lieu de réutiliser les connexions. Le sixième est de **croire qu'ufw protège les ports publiés par Docker**. Le dernier est d'ignorer une **file d'écoute pleine**, symptôme d'une application saturée qui ne laisse aucune trace dans ses journaux.

## Côté frontend

Le frontend rencontre ces mécanismes au quotidien. Depuis la version 17, Node résout `localhost` dans l'ordre renvoyé par le système, souvent d'abord en IPv6 (`::1`) : un proxy de développement qui vise `localhost:8080` reçoit alors « ECONNREFUSED ::1:8080 » si le backend n'écoute qu'en IPv4. Viser explicitement `127.0.0.1` dans la configuration du proxy règle le problème.

```javascript
// configuration du serveur de développement
export default {
  server: {
    host: "0.0.0.0", // joignable depuis le réseau local
    proxy: { "/api": "http://127.0.0.1:8080" },
  },
};
```

L'option d'écoute sur toutes les interfaces est celle qui permet de tester l'application depuis un téléphone sur le même réseau, et celle qu'il faut activer dans un conteneur ; elle expose aussi le serveur de développement à toutes les machines du réseau, à réserver aux réseaux de confiance. Le fichier `/etc/hosts` permet de donner un nom local à un environnement (`app.exemple.test` vers 127.0.0.1), utile pour tester des cookies liés à un domaine. Enfin, une erreur CORS (chapitre 29) n'est pas une erreur réseau : la requête a bien atteint le serveur, c'est le navigateur qui refuse de livrer la réponse ; l'onglet Réseau des outils de développement et `curl -v` permettent de distinguer les deux.

<aside class="key-takeaways">

Une machine communique par des interfaces, physiques ou virtuelles, et la table de routage dit au noyau par laquelle passer ; `ip addr` et `ip route` les montrent. Un serveur attache un socket à une adresse et un port : 127.0.0.1 le rend local, 0.0.0.0 le rend joignable par toutes les interfaces, ce qui explique bien des services injoignables en conteneur. `ss -tlnp` dit qui écoute où ; une file d'écoute pleine révèle une application saturée. Les accumulations de TIME-WAIT appellent la réutilisation des connexions, celles de CLOSE-WAIT un bogue de fermeture. Un refus de connexion signale un port sans service ou un rejet actif, une expiration des paquets ignorés en chemin. `getent` résout comme les applications, `dig` interroge le DNS seul, et les applications ont leurs caches. `curl -w`, `nc`, `mtr` et `tcpdump` localisent le problème. Le pare-feu netfilter se configure en refusant tout par défaut ; il assure aussi le NAT des ports publiés par Docker, qui contourne les règles d'ufw. Chaque conteneur a son propre espace de noms réseau.

</aside>
