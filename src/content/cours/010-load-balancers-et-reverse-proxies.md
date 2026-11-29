---
numero: 10
titre: "Load balancers et reverse proxies"
objectif: "Différencier L4 et L7, comprendre nginx, sticky sessions et health checks."
partie: "I"
---

## Proxy et reverse proxy

Un **proxy** est un intermédiaire qui reçoit des requêtes et les transmet à quelqu'un d'autre. Tout dépend de qui il représente.

Un **proxy classique** (ou forward proxy) agit pour le compte des **clients**. C'est par exemple le proxy d'une entreprise, par lequel passent toutes les requêtes des employés vers Internet, pour les filtrer, les journaliser ou les mettre en cache. Les sites visités voient le proxy, pas l'employé. Le client sait qu'il passe par un proxy : il est configuré pour cela.

Un **reverse proxy** agit pour le compte des **serveurs**. Il se place devant eux et reçoit toutes les requêtes venant d'Internet. Le client croit parler au site, alors qu'il parle au reverse proxy, qui transmet ensuite à un ou plusieurs serveurs internes, invisibles de l'extérieur. Cette fois, c'est le client qui ignore l'existence de l'intermédiaire.

Une même technologie peut jouer les deux rôles ; c'est la position dans l'architecture qui fait la différence. Un CDN, par exemple, est un immense reverse proxy distribué.

## Ce que fait un reverse proxy

Placé en première ligne, un reverse proxy décharge les applications de nombreuses tâches transversales :

- **la terminaison TLS** : il détient les certificats et gère le chiffrement, puis parle en clair (ou en rechiffrant) aux serveurs internes. Les applications n'ont plus à s'en occuper, et le renouvellement des certificats est centralisé ;
- **le routage** : `/api` vers le backend, `/` vers les fichiers statiques du frontend, `admin.exemple.be` vers une autre application. Un seul point d'entrée peut ainsi servir de nombreux services ;
- **la compression** des réponses en gzip ou Brotli ;
- **le cache** de certaines réponses, comme un petit CDN local ;
- **la protection** : limitation du nombre de requêtes par client (rate limiting), taille maximale des requêtes, filtrage, masquage de l'architecture interne, et absorption des clients lents qui monopoliseraient sinon un serveur applicatif ;
- **la répartition de charge** entre plusieurs serveurs : c'est là qu'il devient un load balancer.

**nginx** est l'exemple le plus répandu, aux côtés de HAProxy, Caddy ou Traefik. Une configuration typique ressemble à ceci :

```javascript
server {
    listen 443 ssl;
    server_name exemple.be;

    location /api/ {
        proxy_pass http://backend:8080;
    }
    location / {
        root /var/www/app;
        try_files $uri /index.html;
    }
}
```

La dernière directive est familière aux développeurs d'applications monopages. Les URL comme `/profil` ou `/commandes/42` n'existent pas sous forme de fichiers sur le serveur : elles sont gérées par le routeur côté client. `try_files` cherche d'abord un fichier réel, puis renvoie `index.html` pour toute URL inconnue, afin que l'application démarre et que son routeur prenne le relais. Sans cette ligne, recharger la page sur `/profil` produirait une erreur 404.

Un **tunnel**, comme ceux proposés par certains CDN, fonctionne sur le même principe vu de l'extérieur : un petit agent installé sur le serveur ouvre une connexion sortante vers le CDN, qui joue ensuite le rôle de reverse proxy public et lui relaie les requêtes. Aucun port n'a besoin d'être ouvert sur le routeur du réseau local, et l'adresse réelle du serveur reste cachée.

## Répartir la charge

Un **load balancer** distribue les requêtes entre plusieurs instances d'une même application. Il apporte à la fois de la **capacité** (plus de serveurs, plus de trafic absorbé, c'est la mise à l'échelle horizontale) et de la **résilience** (si un serveur tombe, les autres prennent le relais, et on peut redéployer les instances une par une sans interruption).

Plusieurs algorithmes de répartition existent :

- **round robin** : chacun son tour, simple et efficace quand les requêtes se ressemblent et que les serveurs sont identiques. Une variante pondérée envoie plus de trafic aux machines plus puissantes ;
- **least connections** : vers le serveur qui a le moins de connexions en cours, mieux adapté quand certaines requêtes sont longues, comme des téléchargements ou des connexions durables ;
- **par hachage** : le même client, ou la même clé (adresse IP, identifiant d'utilisateur), va toujours vers le même serveur, utile pour profiter d'un cache local. Le **hachage cohérent** limite les déplacements quand on ajoute ou retire un serveur ;
- **le choix entre deux au hasard** : on tire deux serveurs au hasard et on prend le moins chargé, une méthode étonnamment efficace pour les grandes flottes.

La répartition ne se fait d'ailleurs pas toujours dans un équipement dédié. Elle peut avoir lieu dès le **DNS**, qui renvoie plusieurs adresses ou une adresse différente selon la région du visiteur : c'est grossier, car les caches DNS retardent tout changement, mais cela permet de répartir entre plusieurs centres de données. Elle peut aussi se faire **côté client** : dans certaines architectures de microservices, chaque service connaît la liste des instances de ses voisins et choisit lui-même à qui parler. Chez les fournisseurs de cloud, enfin, le load balancer est un service géré, que l'on configure sans jamais voir la machine qui le fait tourner.

## L4 ou L7 ?

Un load balancer peut travailler à deux niveaux du modèle en couches :

- **en couche 4**, il ne voit que des connexions TCP ou UDP : adresses IP et ports. Il choisit un serveur à l'ouverture de la connexion et transmet ensuite les octets sans les lire, chiffrés ou non. C'est extrêmement rapide, cela fonctionne pour n'importe quel protocole (une base de données, un serveur de jeu), mais il ne peut prendre aucune décision fondée sur le contenu, et toutes les requêtes d'une même connexion vont au même serveur ;
- **en couche 7**, il comprend HTTP. Il termine la connexion TLS, lit chaque requête, et peut router selon l'URL, le nom de domaine, un en-tête ou un cookie, réécrire des en-têtes, répondre lui-même à certaines requêtes, ou répartir les requêtes d'une même connexion entre plusieurs serveurs. Plus puissant, mais plus coûteux en calcul, et il doit détenir les certificats.

Dans les architectures modernes, on combine souvent les deux : un load balancer L4 en tête, très rapide, éventuellement réparti sur plusieurs machines partageant une même adresse, devant une rangée de reverse proxies L7 qui font le routage fin. Dans Kubernetes, ce rôle d'entrée L7 est tenu par un **Ingress** (ou par la Gateway API, plus récente) : un reverse proxy qui route le trafic entrant vers les bons services du cluster.

## Les health checks

Un load balancer ne doit envoyer du trafic qu'à des serveurs en bonne santé. Il les interroge donc régulièrement, par exemple avec une requête vers `/health` toutes les quelques secondes. Après plusieurs échecs consécutifs, le serveur est **retiré** de la rotation ; il y revient quand il répond de nouveau correctement plusieurs fois de suite. Ces seuils évitent qu'un seul raté isolé ne fasse osciller le serveur.

Une nuance importante : un serveur peut être **vivant** (le processus tourne) sans être **prêt** (il démarre encore, charge son cache, ou sa base de données est injoignable). Kubernetes distingue d'ailleurs les deux, avec les sondes *liveness*, qui redémarrent un processus bloqué, et *readiness*, qui retirent simplement l'instance du trafic. Un bon endpoint de santé vérifie ce dont l'application a réellement besoin pour répondre, sans être trop lourd ni dépendre de services non essentiels : sinon, la panne d'un service secondaire peut faire retirer toutes les instances à la fois.

Lors d'un arrêt planifié, on pratique le **drainage** : l'instance est d'abord retirée de la rotation, termine les requêtes en cours, puis s'arrête. C'est ce qui permet des déploiements sans erreur visible.

## Les sticky sessions, et pourquoi les éviter

Si une application garde des données en mémoire (une session utilisateur, un panier), envoyer la requête suivante à un autre serveur fait perdre ces données. La solution de facilité s'appelle les **sticky sessions** : le load balancer, souvent grâce à un cookie qu'il dépose, renvoie toujours le même client vers le même serveur.

Cela fonctionne, mais au prix de défauts sérieux : la charge se répartit mal, puisque de gros utilisateurs restent collés à un serveur, et si le serveur tombe ou est redéployé, tous ses utilisateurs perdent leur session. La bonne pratique est de rendre les serveurs **sans état** (stateless) : les sessions vont dans un stockage partagé (Redis, une base de données) ou dans un jeton signé porté par le client, et n'importe quel serveur peut traiter n'importe quelle requête. On peut alors ajouter, retirer ou redémarrer des instances librement.

Les sticky sessions restent utiles dans des cas précis, comme les connexions WebSocket, qui par nature restent attachées à un serveur, ou certains protocoles qui enchaînent plusieurs requêtes liées.

## En pratique : ce que voit le backend

Derrière un reverse proxy, le backend ne voit plus l'adresse IP du visiteur, mais celle du proxy, et reçoit souvent du HTTP en clair alors que le visiteur utilisait HTTPS. Le proxy ajoute donc des en-têtes comme **`X-Forwarded-For`** (l'IP d'origine, à laquelle chaque proxy traversé ajoute la sienne), **`X-Forwarded-Proto`** (`https`) et `X-Forwarded-Host`, ou leur équivalent normalisé `Forwarded`. L'application doit les lire pour journaliser correctement, limiter les abus par IP, ou générer des URL et des redirections en HTTPS.

À condition de n'y faire confiance que s'ils viennent bien du proxy : un client peut parfaitement envoyer lui-même un faux `X-Forwarded-For` pour se faire passer pour une autre adresse. Les frameworks proposent un réglage qui indique quels proxys sont de confiance et combien de niveaux d'en-têtes lire.

<aside class="retenir">

Un proxy classique représente les clients, un reverse proxy représente les serveurs : il termine TLS, route, compresse, met en cache, protège et répartit la charge. Un load balancer L4 transmet des connexions sans les lire, un L7 comprend HTTP et route finement. Les health checks retirent les instances défaillantes, en distinguant vivant et prêt. On préfère des serveurs sans état aux sticky sessions, et on ne fait confiance aux en-têtes `X-Forwarded-*` que s'ils viennent du proxy.

</aside>
