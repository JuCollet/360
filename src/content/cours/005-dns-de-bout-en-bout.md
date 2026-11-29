---
numero: 5
titre: "DNS de bout en bout"
objectif: "Suivre une résolution DNS, comprendre les types d'enregistrements, le TTL et les caches."
partie: "I"
---

## Un annuaire distribué

Les machines communiquent avec des adresses IP, les humains retiennent des noms. Le **DNS** (Domain Name System) fait le lien : il traduit `www.exemple.be` en une adresse comme `93.184.216.34`. C'est souvent la toute première étape de n'importe quelle connexion, avant même le handshake TCP.

Le DNS n'est pas un annuaire central unique. Un tel annuaire serait à la fois un goulot d'étranglement pour des milliards de requêtes par seconde et un point de panne pour toute la planète. C'est un système **hiérarchique et distribué**, fondé sur la **délégation** : chaque niveau du nom de domaine est géré par des acteurs et des serveurs différents, et chacun ne connaît que sa partie.

Un nom se lit de droite à gauche. Dans `www.exemple.be.`, le point final, presque toujours omis, désigne la **racine**. Vient ensuite le domaine de premier niveau `be`, le **TLD** (Top-Level Domain), géré par un registre national. Puis `exemple`, réservé par son propriétaire auprès d'un **registraire** et géré par lui. Enfin `www`, un nom à l'intérieur de ce domaine, que le propriétaire crée librement, tout comme `api`, `mail` ou `staging`.

Le registre du `.be` ne connaît pas l'adresse de `www.exemple.be`. Il sait seulement quels serveurs font autorité pour `exemple.be`, et c'est tout ce dont il a besoin. Cette délégation est ce qui permet au système de passer à l'échelle.

## Le trajet d'une résolution

Quand le navigateur a besoin de l'adresse de `www.exemple.be`, il cherche d'abord dans ses propres caches : celui du navigateur, puis celui du système d'exploitation, qui tient aussi compte du fichier `hosts` local. S'il ne trouve rien, la question part vers un **résolveur récursif** : celui annoncé par DHCP, souvent le résolveur du fournisseur d'accès, ou un résolveur public comme `1.1.1.1` ou `8.8.8.8`.

Le résolveur récursif fait alors tout le travail **à la place du client**, en parcourant la hiérarchie depuis le haut :

1. il demande à un **serveur racine** : « qui gère `.be` ? ». Le serveur racine ne connaît pas la réponse finale, mais il renvoie la liste des serveurs du TLD `.be` ;
2. il demande à l'un des **serveurs du TLD** `.be` : « qui gère `exemple.be` ? ». Celui-ci renvoie la liste des serveurs de noms du domaine ;
3. il demande au **serveur faisant autorité** pour `exemple.be` : « quelle est l'adresse de `www.exemple.be` ? ». Celui-là connaît la réponse et la donne.

Le résolveur renvoie la réponse finale au client et la garde en cache, ainsi que toutes les informations intermédiaires. Le client, lui, n'a posé qu'une seule question et reçu une seule réponse : on dit que sa requête est récursive, tandis que les questions du résolveur aux différents serveurs sont itératives.

En pratique, un résolveur très sollicité connaît déjà les serveurs de `.be`, et souvent la réponse elle-même pour les domaines populaires. La plupart des résolutions se font donc en une seule question, voire aucune. Il n'existe que treize noms de serveurs racines, mais chacun est en réalité répliqué sur des centaines de machines réparties dans le monde, toutes joignables à la même adresse grâce au routage anycast.

Les requêtes DNS passent historiquement par **UDP sur le port 53** : une question tient dans un paquet, la réponse aussi, et un handshake doublerait le temps. Comme ces requêtes circulent en clair, n'importe quel intermédiaire peut voir les sites consultés, voire falsifier les réponses. Les navigateurs et systèmes récents peuvent donc les chiffrer avec **DNS over HTTPS** (DoH) ou **DNS over TLS** (DoT). Une autre extension, **DNSSEC**, signe les réponses pour en garantir l'authenticité, sans les chiffrer.

## Les types d'enregistrements

Un domaine contient des **enregistrements**, regroupés dans sa **zone**. Chacun a un nom, un type, une valeur et une durée de vie :

- **A** : le nom pointe vers une adresse IPv4. Un même nom peut avoir **plusieurs enregistrements A** : le client choisit alors parmi les adresses, ce qui répartit grossièrement la charge et offre une solution de repli si une adresse ne répond pas ;
- **AAAA** : le nom pointe vers une adresse IPv6. Un nom a souvent à la fois des A et des AAAA ;
- **CNAME** : le nom est un alias d'un autre nom. `www.exemple.be` peut être un CNAME vers `exemple.hebergeur.app`, et c'est l'hébergeur qui gère ensuite l'adresse réelle : s'il change ses serveurs, rien n'est à modifier côté domaine. Un CNAME est **exclusif** : il ne peut cohabiter avec aucun autre enregistrement sur le même nom. Il ne peut donc pas être placé sur le domaine nu (`exemple.be` lui-même), qui porte obligatoirement d'autres enregistrements ; certains fournisseurs proposent pour ce cas un pseudo-type (ALIAS, ANAME ou « CNAME flattening ») qu'ils résolvent eux-mêmes ;
- **MX** : les serveurs qui reçoivent les e-mails du domaine, chacun avec une priorité ;
- **TXT** : du texte libre, très utilisé pour prouver qu'on contrôle un domaine (vérification par un service tiers, obtention d'un certificat) et pour la sécurité des e-mails (SPF, DKIM, DMARC) ;
- **NS** : les serveurs de noms qui font autorité pour le domaine. C'est en modifiant les NS chez le registraire qu'on confie la gestion de tout le domaine à un autre service.

Les grands services et les CDN exploitent aussi le fait que le serveur faisant autorité choisit sa réponse : il peut renvoyer une adresse différente selon la localisation du résolveur, et diriger ainsi chaque visiteur vers le point de présence le plus proche.

## Le TTL et les caches

Chaque enregistrement porte un **TTL** (Time To Live), exprimé en secondes : la durée pendant laquelle une réponse peut être gardée en cache. Un TTL de 3600 signifie qu'un résolveur réutilisera la même réponse pendant une heure sans redemander.

C'est ce qui rend le DNS rapide et robuste : l'immense majorité des questions trouvent leur réponse dans un cache, à quelques millisecondes. Mais c'est aussi l'origine de la fameuse « propagation DNS ». Rien ne se propage réellement : après une modification, les caches du monde entier continuent de servir l'ancienne valeur jusqu'à l'expiration de leur TTL, chacun à son propre rythme.

D'où une bonne pratique avant une migration de serveur : **baisser le TTL** (par exemple à 300 secondes) un jour ou deux avant le changement, attendre que l'ancien TTL long ait expiré partout, faire la bascule, puis remonter le TTL une fois tout stabilisé. Le choix d'un TTL est un compromis : court, il permet de réagir vite mais multiplie les requêtes ; long, il soulage les serveurs mais fige les changements.

Il existe aussi un cache des **réponses négatives** : si un nom n'existe pas, cette absence est elle aussi mémorisée pendant un certain temps. Interroger un sous-domaine avant de l'avoir créé peut donc retarder son apparition de plusieurs minutes.

## Quand la résolution échoue

Une réponse DNS porte un code de statut, un peu comme une réponse HTTP. Deux codes reviennent souvent dans les diagnostics :

- **NXDOMAIN** : le nom n'existe pas. Le serveur faisant autorité a bien répondu, mais il ne connaît aucun enregistrement à ce nom. C'est le cas d'une faute de frappe, d'un sous-domaine pas encore créé, ou d'un domaine expiré. Dans le navigateur, cela se traduit par `ERR_NAME_NOT_RESOLVED` ;
- **SERVFAIL** : le résolveur n'a pas réussi à obtenir de réponse fiable, parce que les serveurs faisant autorité sont injoignables, mal configurés, ou que la vérification DNSSEC a échoué.

Une réponse vide est un troisième cas, plus subtil : le nom existe, mais pas pour le type demandé, par exemple un domaine qui n'a que des enregistrements A interrogé en AAAA. Enfin, une panne chez un grand fournisseur DNS rend injoignables tous les sites qu'il héberge, même si leurs serveurs web fonctionnent parfaitement. C'est pourquoi les domaines critiques déclarent souvent des serveurs de noms chez deux fournisseurs différents.

## En pratique : observer et accélérer

Pour voir ce que répond le DNS, l'outil de référence est `dig` :

```javascript
dig www.exemple.be           # enregistrements A
dig AAAA www.exemple.be      # enregistrements IPv6
dig +trace www.exemple.be    # tout le trajet depuis la racine
dig @1.1.1.1 exemple.be MX   # interroger un résolveur précis
```

La réponse indique aussi le TTL restant de chaque enregistrement : en interrogeant deux fois de suite le même résolveur, on le voit diminuer. Comparer la réponse de plusieurs résolveurs publics permet de vérifier si un changement est déjà visible partout.

Côté frontend, une résolution DNS peut coûter des dizaines de millisecondes sur un réseau mobile, et chaque domaine tiers (polices, statistiques, API) en demande une. Pour gagner du temps, on peut demander au navigateur de résoudre un domaine à l'avance avec `<link rel="dns-prefetch" href="https://api.exemple.be">`. On peut aller plus loin avec `preconnect`, qui ouvre aussi la connexion TCP et la session TLS. Plus efficace mais plus coûteux, `preconnect` est à réserver aux quelques domaines réellement critiques pour le premier affichage.

<aside class="retenir">

Le DNS est un annuaire hiérarchique et délégué : racine, TLD, puis serveur faisant autorité, parcourus par le résolveur récursif à la place du client. Les enregistrements A et AAAA donnent des adresses (un nom peut en avoir plusieurs), le CNAME crée un alias exclusif, MX, TXT et NS servent au courrier, aux preuves de contrôle et à la délégation. Le TTL fixe la durée de cache : on le baisse avant une migration.

</aside>
