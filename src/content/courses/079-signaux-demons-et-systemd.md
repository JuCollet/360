---
number: 79
title: "Signaux, démons et systemd"
goal: "Comprendre comment un service démarre, s'arrête proprement et redémarre."
part: "VIII"
---

Un serveur ne se contente pas de traiter des requêtes : il doit démarrer au bon moment, après le réseau et la base de données, s'arrêter sans perdre le travail en cours, redémarrer seul après une panne et laisser une trace de ce qu'il a fait. Sous Linux, deux mécanismes portent ces responsabilités. Les **signaux** sont la façon dont le noyau et les autres processus parlent à un programme en cours d'exécution, pour lui demander de s'arrêter, de recharger sa configuration ou pour le tuer net. **systemd**, le PID 1 de la plupart des distributions présenté au chapitre 74, lance les services, les surveille et les relance. Ce chapitre relie les deux, et pose les bases que la partie consacrée à l'infrastructure et au DevOps reprendra pour les conteneurs et Kubernetes.

## Les signaux : des interruptions envoyées aux processus

Un **signal** est une notification asynchrone, réduite à un simple numéro, envoyée à un processus. Elle peut venir du noyau (le programme a lu une adresse mémoire invalide, un processus fils s'est terminé), d'un autre processus (la commande `kill`, le gestionnaire de services) ou du terminal (la combinaison Ctrl+C). Le processus ne choisit pas le moment où il la reçoit : le noyau interrompt son exécution normale pour la lui livrer, un peu comme un événement du DOM interrompt l'attente de la boucle d'événements pour déclencher un écouteur.

Pour chaque signal, un processus a trois réactions possibles. Il peut laisser l'**action par défaut**, qui est le plus souvent de se terminer, parfois d'écrire une image mémoire (core dump), de s'arrêter ou de reprendre. Il peut **ignorer** le signal. Il peut enfin installer un **gestionnaire**, une fonction appelée à la réception. Deux signaux échappent à cette liberté : SIGKILL et SIGSTOP ne peuvent être ni ignorés ni interceptés. C'est leur raison d'être : ils donnent au système un moyen de reprendre la main sur n'importe quel processus, même bloqué ou mal écrit.

## Les signaux à connaître

```javascript
  Nom      N°  Action par défaut   Usage courant
  SIGHUP    1  terminer            fermeture du terminal,
                                   rechargement de configuration
  SIGINT    2  terminer            Ctrl+C dans le terminal
  SIGQUIT   3  terminer + image    Ctrl+\ ; vidage des fils (JVM)
  SIGKILL   9  terminer            arrêt forcé, non interceptable
  SIGSEGV  11  terminer + image    accès mémoire invalide
  SIGPIPE  13  terminer            écriture dans un tube fermé
  SIGTERM  15  terminer            demande polie d'arrêt
  SIGCHLD  17  ignorer             un processus fils a changé
  SIGSTOP  19  suspendre           pause, non interceptable
  SIGCONT  18  reprendre           reprise après une pause
  SIGUSR1  10  terminer            libre pour l'application
```

Les numéros indiqués sont ceux de Linux sur les processeurs courants ; on désigne de préférence les signaux par leur nom. Quelques-uns ont déjà été croisés. SIGCHLD prévient un parent que son fils s'est terminé, ce qui lui permet d'appeler `wait` et d'éviter les zombies du chapitre 74. SIGPIPE est envoyé à un programme qui écrit dans un tube dont le lecteur est parti : c'est ainsi que `head` interrompt la commande en amont d'un tube, comme l'a montré le chapitre 77. SIGSTOP et SIGCONT correspondent à l'état T du chapitre 74.

## Envoyer et recevoir un signal

La commande `kill` porte mal son nom : elle envoie un signal quelconque, SIGTERM par défaut. Ses variantes visent un processus par son nom.

```bash
$ kill 4321              # SIGTERM au PID 4321
$ kill -HUP 4321         # demande de rechargement
$ kill -9 4321           # SIGKILL, en dernier recours
$ pkill -TERM -f appli.jar   # par motif de ligne de commande
$ kill -l                # liste des signaux
```

Un programme intercepte les signaux qui l'intéressent. En shell, la commande `trap` déjà rencontrée au chapitre 77 sert à nettoyer les fichiers temporaires. En Java, on ne manipule pas les signaux directement : la JVM traduit SIGTERM, SIGINT et SIGHUP en un arrêt ordonné qui exécute les **crochets d'arrêt** (shutdown hooks) enregistrés par l'application. Spring s'en sert pour fermer proprement son contexte. Node expose les signaux comme des événements du processus.

```java
Runtime.getRuntime().addShutdownHook(new Thread(() -> {
  journal.info("Arrêt demandé, fermeture des ressources");
  pool.close();
}));
```

```javascript
process.on("SIGTERM", () => {
  console.log("SIGTERM reçu, arrêt en cours");
  serveur.close(() => process.exit(0));
});
```

Un gestionnaire doit rester court. Il interrompt le programme à un instant arbitraire, potentiellement au milieu d'une opération ; en C, seules quelques fonctions peuvent y être appelées sans risque. Les environnements de haut niveau contournent la difficulté en transformant le signal en événement traité par la boucle (Node) ou en confiant l'arrêt à un fil dédié (JVM), ce qui ramène le problème aux règles de concurrence du chapitre 78.

## L'arrêt en deux temps : SIGTERM puis SIGKILL

Tous les gestionnaires d'arrêt sérieux procèdent de la même façon. Ils envoient d'abord **SIGTERM**, la demande polie, puis attendent un délai de grâce. Si le processus vit encore à l'expiration du délai, ils envoient **SIGKILL**, que le noyau applique sans discussion. systemd attend 90 secondes par défaut, Docker 10 secondes, Kubernetes 30 secondes.

Le code de retour garde la trace de la manière dont le processus est mort. Un processus tué par un signal n'a pas choisi son code ; par convention, le shell et les outils d'orchestration affichent alors **128 plus le numéro du signal**. Un 137 signifie donc 128 + 9, un SIGKILL : soit l'OOM killer du chapitre 75, soit un arrêt qui a dépassé son délai de grâce. Un 143 signifie 128 + 15 : le processus n'a pas intercepté SIGTERM et l'action par défaut l'a terminé. Un 130 correspond à un Ctrl+C. Savoir lire ces trois nombres fait gagner beaucoup de temps quand un service redémarre en boucle.

SIGKILL a un coût. Le processus n'exécute ni ses crochets d'arrêt, ni ses blocs `finally`, ni le vidage de ses tampons. Les requêtes en cours sont coupées, les messages pris dans une file mais non validés seront relivrés, les fichiers en cours d'écriture restent à moitié écrits. Les mécanismes d'idempotence et de reprise des chapitres 42 et 43 existent précisément parce qu'on ne peut jamais exclure un arrêt brutal, mais un service bien conçu fait en sorte que SIGKILL reste l'exception.

## L'arrêt propre d'un serveur

À la réception de SIGTERM, un serveur bien élevé suit une séquence que le chapitre 73 a esquissée à propos du délestage.

1. **Cesser d'accepter du nouveau travail** : fermer le port d'écoute ou, derrière un répartiteur de charge, signaler qu'il n'est plus prêt (sonde de disponibilité en échec) pour que le trafic aille ailleurs.
2. **Terminer le travail en cours** : laisser les requêtes en vol se terminer, finir le message en traitement et valider sa position.
3. **Libérer les ressources** : fermer les connexions à la base, vider les journaux et les métriques, relâcher les verrous et les baux.
4. **Sortir avec le code 0**, avant l'expiration du délai de grâce.

Spring Boot fournit cette séquence avec la propriété `server.shutdown=graceful` et une durée maximale par phase. En Node, `serveur.close()` arrête d'accepter de nouvelles connexions mais attend que les connexions existantes se ferment, ce qui peut ne jamais arriver avec des connexions maintenues ouvertes ; il faut alors les fermer explicitement après un délai. Le délai interne de l'application doit rester **inférieur** au délai de grâce de l'orchestrateur, sans quoi SIGKILL tranchera avant la fin.

## SIGHUP, nohup et le rechargement

Le nom SIGHUP vient de l'époque des terminaux reliés par modem : « hang up », la ligne a raccroché. Aujourd'hui encore, c'est **le signal envoyé à la fermeture du terminal** à tous les processus lancés depuis celui-ci, qui se terminent par défaut. Un long traitement lancé à la main sur un serveur meurt donc avec la connexion SSH qui l'a lancé. La commande `nohup` y échappe en démarrant le programme avec SIGHUP ignoré et en redirigeant sa sortie vers un fichier ; un multiplexeur de terminal comme tmux offre une solution plus confortable, en gardant un espace de travail vivant après la déconnexion.

Comme un démon n'a pas de terminal, la convention s'est installée de réutiliser SIGHUP pour un tout autre usage : **recharger la configuration** sans redémarrer. Nginx relit sa configuration, démarre de nouveaux processus de travail et laisse les anciens finir leurs requêtes, sans couper une seule connexion. C'est le principe que systemd expose sous la commande `systemctl reload`.

## Les démons

Un **démon** est un processus de fond, sans terminal, qui rend un service en permanence : serveur web, base de données, planificateur. Historiquement, un programme devenait démon par lui-même : il se dupliquait par `fork` pour rendre la main au shell, se détachait du groupe de processus du terminal, se dupliquait une seconde fois pour ne jamais pouvoir en reprendre un, changeait de répertoire courant, fermait ses descripteurs 0, 1 et 2 et écrivait son PID dans un fichier pour qu'on puisse lui envoyer des signaux. Chaque programme réimplémentait ce rituel, avec ses bogues, et les scripts de démarrage devaient deviner si le service tournait encore en lisant ce fichier de PID, parfois périmé.

L'approche moderne inverse les rôles : le programme reste **au premier plan**, écrit ses journaux sur la sortie standard et laisse un **superviseur** s'occuper du reste. C'est le modèle de systemd, des conteneurs et de Kubernetes, et c'est celui qu'il faut adopter pour une application : ne jamais se transformer soi-même en démon.

## systemd, le premier processus

Au démarrage, le noyau lance un seul programme, le PID 1, dont tous les autres descendent. Sur la plupart des distributions, c'est **systemd**. Il démarre les services en parallèle en respectant leurs dépendances, les surveille grâce aux cgroups (chaque service a le sien, ce qui permet de retrouver et de tuer tous ses processus, même ceux qui se sont détachés), les relance en cas de panne, collecte leurs journaux et adopte les orphelins.

systemd manipule des **unités**, décrites par des fichiers texte. Les plus courantes sont les services (`nginx.service`), les minuteries (`.timer`), les sockets (`.socket`), les points de montage et les **cibles** (`.target`), qui regroupent des unités pour former un état du système : `multi-user.target` correspond à un serveur démarré, prêt à accueillir des connexions. Les fichiers fournis par les paquets vivent dans `/usr/lib/systemd/system`, ceux de l'administrateur dans `/etc/systemd/system`, qui a priorité.

## Écrire une unité de service

Voici une unité pour une application Java, placée dans `/etc/systemd/system/appli.service`.

```bash
[Unit]
Description=API des commandes
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
Type=exec
User=appli
Group=appli
WorkingDirectory=/opt/appli
EnvironmentFile=/etc/appli/env
ExecStart=/usr/bin/java -Xmx512m -jar /opt/appli/appli.jar
ExecReload=/bin/kill -HUP $MAINPID
Restart=on-failure
RestartSec=5
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
```

La section `[Unit]` décrit l'ordre : `After=` impose de démarrer après d'autres unités, tandis que `Wants=` et `Requires=` expriment la dépendance elle-même (faible ou forte) ; les deux notions sont distinctes, et l'oubli de `After=` lance les services en parallèle malgré la dépendance. La section `[Service]` dit comment lancer le programme. `Type=exec` ou `Type=simple` conviennent à un programme qui reste au premier plan ; `Type=forking` existe pour les anciens démons qui se dupliquent ; `Type=notify` permet au programme de prévenir systemd quand il est réellement prêt, ce qui évite de considérer comme démarré un service qui charge encore sa configuration. La section `[Install]` indique à quelle cible rattacher le service quand on l'active.

Les commandes de base pilotent tout le cycle de vie.

```bash
$ sudo systemctl daemon-reload     # relire les unités
$ sudo systemctl enable --now appli
$ systemctl status appli
● appli.service - API des commandes
     Active: active (running) since lun. 09:12:03
   Main PID: 1842 (java)
     Memory: 412.3M
$ sudo systemctl restart appli
$ sudo systemctl reload appli      # ExecReload, donc SIGHUP
```

`enable` crée le lien qui lance le service au démarrage, `start` le lance maintenant ; `--now` combine les deux. Oublier `daemon-reload` après une modification du fichier est un classique : systemd continue d'utiliser l'ancienne version.

## Redémarrer et journaliser

`Restart=on-failure` relance le service s'il se termine avec un code non nul ou par un signal, `Restart=always` le relance dans tous les cas. Pour éviter une boucle infinie, systemd limite les redémarrages rapprochés (`StartLimitIntervalSec=` et `StartLimitBurst=`) et abandonne au-delà, en marquant l'unité en échec. Le redémarrage automatique soigne les pannes transitoires, pas les bogues : un service qui plante au démarrage replantera à chaque tentative.

Tout ce que le service écrit sur sa sortie standard et sa sortie d'erreur est capté par le **journal** de systemd, horodaté et rattaché à l'unité. Il se consulte avec `journalctl`, qui se combine avec les tubes du chapitre 77.

```bash
$ journalctl -u appli -f                # suivre en direct
$ journalctl -u appli --since "1 hour ago"
$ journalctl -u appli -p err -b         # erreurs, depuis le boot
$ journalctl -u appli -o json | jq -r .MESSAGE
```

L'application n'a donc ni à gérer de fichiers de journaux, ni à les faire tourner : elle écrit sur sa sortie standard, de préférence en JSON, et l'environnement s'occupe du reste. Les conteneurs reprennent exactement le même principe.

## Durcir un service

Le chapitre 76 a recommandé de faire tourner chaque service sous un compte dédié, avec le moins de droits possible. Une unité systemd permet de le déclarer sans toucher au code, et d'aller beaucoup plus loin.

```bash
[Service]
User=appli
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=/var/lib/appli
ProtectHome=yes
PrivateTmp=yes
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
AmbientCapabilities=CAP_NET_BIND_SERVICE
MemoryMax=1G
CPUQuota=200%
```

`NoNewPrivileges` interdit tout gain de droits, y compris par un programme setuid. `ProtectSystem=strict` monte tout le système de fichiers en lecture seule, sauf les chemins listés dans `ReadWritePaths`. `PrivateTmp` donne au service son propre `/tmp`. Les deux lignes de capacités accordent uniquement le droit d'écouter sur un port inférieur à 1024, sans être root. `MemoryMax` et `CPUQuota` posent des limites par les cgroups, les mêmes que celles des conteneurs ; dépasser `MemoryMax` déclenche l'OOM killer à l'intérieur du groupe seulement. La commande `systemd-analyze security appli` attribue une note d'exposition à une unité et liste les protections manquantes. Ces options transforment un service ordinaire en un processus presque aussi isolé qu'un conteneur.

## Minuteries et activation par socket

systemd remplace aussi avantageusement cron. Une unité `.timer` déclenche une unité de service selon un calendrier (`OnCalendar=daily`) ou un délai (`OnBootSec=`, `OnUnitActiveSec=`). Par rapport à cron, la tâche bénéficie du journal, des limites, du durcissement et du suivi d'état ; l'option `Persistent=yes` rattrape une exécution manquée pendant que la machine était éteinte, et `RandomizedDelaySec=` étale les déclenchements pour éviter que mille machines lancent la même tâche à la même seconde.

L'**activation par socket** va plus loin : systemd ouvre lui-même le port d'écoute et ne lance le service qu'à la première connexion, en lui transmettant le descripteur déjà ouvert. Le service peut alors redémarrer sans qu'aucune connexion soit refusée, car le noyau met les nouvelles en attente sur le socket que systemd garde ouvert.

## Les signaux dans un conteneur

Dans un conteneur, le programme principal devient le PID 1 de son propre espace de processus, et ce rôle a deux particularités. D'une part, le noyau n'applique **aucune action par défaut** aux signaux reçus par un PID 1 qui ne les intercepte pas : un programme qui ignore SIGTERM ne s'arrête pas, attend le délai de grâce, puis meurt par SIGKILL avec le code 137. D'autre part, le PID 1 doit ramasser les zombies, comme l'a signalé le chapitre 74.

Le piège le plus courant vient de la forme de la commande de démarrage. Écrite comme une simple chaîne, elle est lancée par un shell (`/bin/sh -c "java -jar appli.jar"`) : c'est le shell qui devient le PID 1, et il ne relaie pas SIGTERM à Java. La forme en tableau lance directement le programme. Un petit processus d'initialisation, comme l'option `--init` de Docker, relaie les signaux et ramasse les zombies. Le chapitre consacré au Dockerfile reprend ces règles.

## Pièges courants

Le premier piège est le réflexe du **`kill -9` d'emblée**, qui prive le programme de toute chance de s'arrêter proprement ; on commence toujours par SIGTERM. Le deuxième est un **délai d'arrêt applicatif plus long que le délai de grâce** de l'orchestrateur. Le troisième est le **service qui se démonise** alors que l'unité déclare `Type=simple` : systemd croit que le programme s'est terminé et le relance en boucle. Le quatrième est de confondre **`After=` et `Requires=`**. Le cinquième est le **script intermédiaire qui ne relaie pas les signaux**, en conteneur comme dans `ExecStart` ; la commande `exec` en fin de script remplace le shell par le programme et règle le problème. Le dernier est d'**écrire les journaux dans des fichiers** que personne ne fait tourner, jusqu'à remplir le disque.

## Côté frontend

Les outils de développement frontend vivent au milieu de ces signaux. Un Ctrl+C dans le terminal envoie SIGINT à tout le groupe de processus au premier plan : le serveur de développement, le compilateur en mode surveillance et les processus qu'ils ont lancés. Un script de `package.json` qui lance plusieurs outils en parallèle doit relayer ce signal à chacun, sans quoi un processus orphelin garde le port 5173 occupé et le lancement suivant échoue avec l'erreur EADDRINUSE. Un serveur Node de rendu côté serveur ou un BFF déployé en conteneur doit gérer SIGTERM comme n'importe quel backend : fermer le serveur HTTP, attendre les requêtes en cours, puis sortir.

Le navigateur offre un équivalent à l'arrêt propre. L'événement `visibilitychange`, quand la page passe en arrière-plan, et l'événement `pagehide` sont les derniers moments fiables pour sauvegarder un brouillon ou envoyer des métriques, avec `navigator.sendBeacon`, qui confie l'envoi au navigateur. Comme pour un processus, rien ne garantit qu'ils seront appelés : un onglet peut être tué sans préavis, l'équivalent d'un SIGKILL. Enfin, l'`AbortController` joue dans le code le rôle de SIGTERM : une demande d'arrêt coopérative, que chaque opération doit écouter et respecter.

```javascript
const ctrl = new AbortController();
window.addEventListener("pagehide", () => {
  ctrl.abort(); // demande d'arrêt coopérative
  navigator.sendBeacon("/metriques", JSON.stringify(stats));
});
```

<aside class="key-takeaways">

Un signal est une notification asynchrone envoyée à un processus, qui peut l'intercepter, l'ignorer ou subir l'action par défaut, sauf SIGKILL et SIGSTOP qui s'imposent. L'arrêt se fait en deux temps : SIGTERM, un délai de grâce, puis SIGKILL ; un code de retour de 128 + N révèle le signal N, 137 pour SIGKILL, 143 pour SIGTERM non intercepté. Un serveur arrêté proprement cesse d'accepter du travail, termine l'existant, libère ses ressources et sort avant la fin du délai. SIGHUP est le signal de la fermeture du terminal, auquel nohup permet d'échapper, et sert par convention au rechargement de configuration. Une application moderne reste au premier plan, écrit sur sa sortie standard et laisse un superviseur la gérer. systemd, PID 1 de la plupart des distributions, décrit chaque service par une unité qui fixe ses dépendances, son compte, ses limites, ses protections et sa politique de redémarrage, et centralise ses journaux. En conteneur, le programme devient PID 1 : il doit intercepter SIGTERM lui-même et être lancé sans shell intermédiaire.

</aside>
