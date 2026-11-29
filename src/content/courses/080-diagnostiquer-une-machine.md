---
number: 80
title: "Diagnostiquer une machine"
goal: "top, lsof, strace, df : trouver ce qui ne va pas sur un serveur."
part: "VIII"
---

Un service répond lentement, une alerte signale un disque plein, une machine ne répond plus qu'avec peine à une connexion SSH. Dans ces moments, la tentation est d'essayer des remèdes au hasard : redémarrer, ajouter de la mémoire, augmenter le nombre d'instances. Diagnostiquer une machine, c'est au contraire remonter du symptôme à sa cause, en interrogeant le système avec méthode. Les chapitres précédents de cette partie ont présenté les notions (processus et états au chapitre 74, mémoire au chapitre 75, fichiers au chapitre 76, tubes au chapitre 77, verrous et fils au chapitre 78). Ce chapitre rassemble les outils qui les rendent visibles et propose une démarche pour s'en servir.

## Une méthode avant les outils

La méthode la plus utile tient en trois mots. Pour chaque ressource de la machine (processeur, mémoire, disque, réseau, mais aussi descripteurs de fichiers ou connexions à une base), on regarde son **utilisation** (quelle part du temps ou de la capacité est occupée), sa **saturation** (du travail attend-il qu'elle se libère ?) et ses **erreurs**. Cette grille, connue sous le nom de méthode USE (Utilization, Saturation, Errors), évite deux écueils : s'arrêter au premier chiffre inquiétant, et oublier une ressource parce qu'on ne pensait pas à elle.

La distinction entre utilisation et saturation est essentielle. Un processeur utilisé à 100 % n'est pas forcément un problème : il travaille. Il le devient quand des tâches font la queue pour l'obtenir. Un disque occupé à 90 % de sa capacité peut tenir des mois ; un disque dont les requêtes attendent 200 millisecondes en moyenne ralentit déjà tout le service. La même idée vaut pour un ensemble de connexions à une base, rencontré au chapitre 73 : ce qui compte est la file d'attente devant lui.

Une autre règle fait gagner beaucoup de temps : **noter ce qu'on observe avant de le modifier**. Redémarrer un service fait disparaître le symptôme et la preuve en même temps. Un instantané des processus, de la mémoire et des journaux, pris avant toute action, permet de comprendre après coup ce qui s'est passé.

## Le premier coup d'œil

Quelques commandes donnent en une minute une vue d'ensemble. Elles s'enchaînent toujours dans le même ordre, du plus général au plus précis.

```bash
$ uptime
 10:42:17 up 41 days, load average: 7.92, 6.10, 3.05
$ nproc
4
$ dmesg -T | tail -5
[lun. nov. 16 10:39:58] Out of memory: Killed process 2914
$ journalctl -p err --since "1 hour ago"
$ df -h /var
Filesystem  Size  Used Avail Use% Mounted on
/dev/sda2    50G   49G  1.0G  98% /
```

La **charge moyenne** sur 1, 5 et 15 minutes, présentée au chapitre 74, se lit rapportée au nombre de cœurs : 7,9 sur 4 cœurs signifie que deux fois plus de tâches veulent s'exécuter que la machine ne peut en servir. La comparaison des trois valeurs donne la tendance : ici la charge monte. Comme elle compte aussi les processus en état D, bloqués sur une entrée-sortie, une charge élevée avec un processeur peu occupé oriente vers le disque ou un système de fichiers réseau.

Le **tampon du noyau**, lu avec `dmesg`, garde les événements que les applications ne voient pas : interventions de l'OOM killer (chapitre 75), erreurs de disque, cartes réseau qui tombent, processus tués pour une violation mémoire. Les **journaux** de systemd (chapitre 79) complètent le tableau côté services. Enfin `df` vérifie qu'aucun système de fichiers n'est plein, cause fréquente de pannes étranges : une base qui refuse les écritures, un service qui ne démarre plus faute de pouvoir écrire son fichier de verrou.

## Le processeur : top et vmstat

`top`, ou sa version plus lisible `htop`, affiche en continu les processus triés par consommation. Sa ligne de synthèse décompose le temps processeur, et c'est elle qu'il faut lire en premier.

```bash
%Cpu(s): 62.1 us, 8.3 sy, 0.0 ni, 4.2 id, 24.9 wa, 0.5 st
  PID USER   %CPU %MEM   RES S COMMAND
 1842 appli 187.0 31.2  1.2g S java
  977 postgr 35.1 12.0  480m D postgres
```

`us` est le temps passé dans le code des applications, `sy` celui passé dans le noyau pour leur compte (appels système, gestion de la mémoire), `id` le temps libre. `wa` mesure le temps où le processeur n'avait rien à faire parce que des tâches attendaient le disque : une valeur élevée désigne les entrées-sorties, pas le calcul. `st`, le temps volé, n'existe que sur une machine virtuelle : c'est le temps où l'hyperviseur a servi d'autres machines ; une valeur durable au-dessus de quelques pour cent signale un hôte surchargé, sur lequel on ne peut rien depuis l'intérieur. Un pourcentage par processus supérieur à 100, comme les 187 % de Java ici, signifie simplement que plusieurs cœurs travaillent pour lui.

`vmstat` donne une ligne par intervalle et montre la saturation mieux que `top`.

```bash
$ vmstat 1 5
procs ---memory--- --swap-- ---io--- ---system--- ----cpu----
 r  b  free  cache  si  so   bi   bo   in    cs us sy id wa
 9  3 81200 902100   0   0  120 5400 2100 18900 61  9  4 26
```

La colonne `r` compte les tâches prêtes à s'exécuter qui attendent un cœur : au-delà du nombre de cœurs, le processeur est saturé. La colonne `b` compte les tâches bloquées en état D. `si` et `so` montrent l'activité de l'espace d'échange : des valeurs non nulles et régulières signalent une machine qui manque de mémoire et pagine, ce qui ralentit tout. `cs` compte les changements de contexte par seconde ; un nombre très élevé révèle souvent trop de fils qui se disputent des verrous, le scénario du chapitre 78.

## La mémoire

Le chapitre 75 a détaillé les pièges de lecture : `free` doit se lire par sa colonne `available` et non `free`, car le cache de pages occupe volontairement la mémoire libre. Pour trouver qui consomme, on trie les processus par mémoire résidente.

```bash
$ free -h
       total   used   free  shared  buff/cache  available
Mem:    7.7G   6.9G   120M     12M        700M       410M
$ ps -eo pid,rss,comm --sort=-rss | head -4
  PID   RSS COMMAND
 1842 2541200 java
  977  491520 postgres
```

Une mémoire disponible qui s'effondre, une activité d'échange soutenue et des traces de l'OOM killer dans `dmesg` racontent la même histoire. Le diagnostic se poursuit alors dans le processus lui-même, avec les deux instantanés du tas comparés présentés au chapitre 75.

## Le disque : espace et inodes

Quand `df` signale un disque plein, `du` trouve où est l'espace, en descendant niveau par niveau.

```bash
$ du -xh --max-depth=1 /var | sort -rh | head -5
41G  /var
38G  /var/log
2.1G /var/lib
$ df -i /var        # nombre d'inodes utilisés
$ lsof +L1          # fichiers supprimés mais encore ouverts
```

Deux cas trompent régulièrement. Le premier est un système de fichiers **à court d'inodes** alors qu'il reste de l'espace : des millions de petits fichiers (fichiers de cache, files de courrier, fichiers d'état d'une application PHP) épuisent la table des inodes vue au chapitre 76, et toute création de fichier échoue avec « No space left on device ». `df -i` le révèle. Le second est l'écart entre `df` et `du` : `df` annonce 49 Go utilisés, `du` n'en trouve que 20. La différence est presque toujours un **fichier supprimé mais encore ouvert**, typiquement un journal effacé à la main pendant que le service continuait d'y écrire. Le chapitre 76 a expliqué pourquoi l'espace n'est libéré qu'à la fermeture du dernier descripteur ; `lsof +L1` liste ces fichiers, et redémarrer ou recharger le service qui les tient rend l'espace.

## Le disque : les entrées-sorties

Un disque peut avoir de la place et rester le goulot. `iostat`, du paquet sysstat, mesure son activité.

```bash
$ iostat -x 2
Device  r/s   w/s  rkB/s   wkB/s  r_await w_await aqu-sz %util
sda    12.0 880.0  96.0 41200.0     3.1   187.4   38.2  99.6
```

`r_await` et `w_await` donnent le temps moyen d'une lecture et d'une écriture, file d'attente comprise : quelques millisecondes sur un SSD, et 187 ms ici, signe de saturation. `aqu-sz` est la longueur moyenne de la file. `%util` indique la part du temps où le disque était occupé ; il est trompeur sur les SSD et les volumes réseau, capables de traiter de nombreuses requêtes en parallèle, et la latence est un meilleur indicateur. `iotop` ou `pidstat -d` désignent ensuite le processus responsable. Sur un volume réseau d'un fournisseur cloud, une latence qui grimpe d'un coup signale souvent l'épuisement d'un quota d'opérations par seconde, sujet que reprendra la partie consacrée au cloud.

## Fichiers ouverts et descripteurs

Chaque connexion réseau, chaque fichier, chaque tube occupe un descripteur, et le nombre de descripteurs par processus est limité, souvent à 1 024 par défaut pour un processus lancé à la main. Quand la limite est atteinte, le service échoue avec « Too many open files », et refuse toute nouvelle connexion. `lsof` liste tout ce qu'un processus tient ouvert, et le répertoire `/proc/PID/fd` du chapitre 74 en donne le compte exact.

```bash
$ ls /proc/1842/fd | wc -l
1019
$ grep "open files" /proc/1842/limits
Max open files    1024    1024    files
$ lsof -p 1842 | awk '{print $5}' | sort | uniq -c
    611 IPv4
    388 REG
```

Le tube du chapitre 77 répond immédiatement à la question suivante : quel type de descripteur s'accumule ? Des connexions réseau qui ne se ferment pas désignent un client HTTP sans délai maximal ou un ensemble de connexions mal configuré ; des fichiers ordinaires, un flux ouvert sans être fermé. On peut relever la limite (`LimitNOFILE=` dans l'unité systemd), mais seulement après avoir vérifié qu'il ne s'agit pas d'une fuite, qui ne ferait que repousser la panne.

## Ce que fait un processus : strace

Quand un processus semble bloqué ou anormalement lent sans que les compteurs l'expliquent, `strace` montre ses **appels système**, c'est-à-dire chaque demande qu'il adresse au noyau : ouvrir un fichier, lire sur une connexion, attendre un verrou.

```bash
$ strace -f -tt -p 1842 -e trace=network,file
10:43:01.118 connect(87, {sa_family=AF_INET,
               sin_port=htons(5432), ...}) = -1 ETIMEDOUT
$ strace -c -f -p 1842     # Ctrl+C : résumé par appel
% time  seconds  calls errors syscall
 71.20 3.218     1204        futex
 18.04 0.815      412    37  read
```

`-p` s'attache à un processus en cours, `-f` suit ses fils, `-e` filtre les appels, `-c` produit un résumé statistique. Les découvertes typiques sont un `connect` qui expire vers une adresse inattendue, des milliers d'`open` sur des fichiers inexistants (un chemin de recherche mal configuré), ou un processus figé sur une lecture réseau sans délai maximal. Dans un programme multifil, une large part du temps passé dans `futex` signale des fils qui attendent des verrous. `strace` ralentit fortement le processus observé et doit être utilisé brièvement en production. Pour une application Java, le vidage des fils avec `jstack` ou `jcmd PID Thread.print`, présenté au chapitre 78, est souvent plus parlant, car il montre les piles en termes de code applicatif ; pour la consommation de processeur, un profileur par échantillonnage comme `perf` indique quelles fonctions occupent les cœurs.

## Un coup d'œil au réseau

Le réseau fera l'objet du chapitre 81, mais deux commandes trouvent leur place dans un premier diagnostic. `ss -s` résume les connexions par état ; des milliers de connexions en `TIME-WAIT` ou en `CLOSE-WAIT` signalent respectivement des connexions ouvertes et fermées à un rythme excessif, ou des connexions que l'application a oublié de fermer. `ss -tnp` montre qui est connecté à qui, et permet de vérifier qu'un service parle bien à la base attendue.

## Un exemple d'enquête

Une API répond en plusieurs secondes depuis une heure. La démarche suit la grille.

1. `uptime` : charge de 8 sur 4 cœurs, en hausse. Quelque chose sature.
2. `top` : `wa` à 25 %, processeur peu utilisé par ailleurs. Le calcul n'est pas en cause, le disque l'est sans doute ; plusieurs processus sont en état D.
3. `iostat -x` : écritures à 187 ms, file de 38 requêtes. Le disque est saturé en écriture.
4. `pidstat -d 1` : le processus Java écrit 40 Mo par seconde.
5. `lsof -p` et `ls -l` sur ses fichiers : un fichier de journal grossit de plusieurs gigaoctets ; le niveau de journalisation a été passé en mode détaillé lors d'un déploiement précédent.
6. Remède immédiat : rétablir le niveau de journalisation. Remède durable : écrire sur la sortie standard et laisser le journal de systemd ou la plateforme gérer la rotation (chapitre 79), et ajouter une alerte sur la latence du disque.

Ce scénario illustre la valeur de la méthode : sans elle, la charge élevée aurait pu mener à ajouter des cœurs, sans aucun effet.

## Pièges courants

Le premier piège est de **redémarrer avant d'observer**, ce qui efface les indices. Le deuxième est de **lire la charge sans le nombre de cœurs**, ou d'oublier qu'elle inclut l'état D. Le troisième est de s'alarmer de la **colonne `free`** de la mémoire au lieu de `available`. Le quatrième est de **supprimer un gros journal** encore ouvert, sans libérer l'espace, au lieu de le vider (`truncate -s 0`) ou de faire recharger le service. Le cinquième est d'**oublier les inodes** quand un disque « plein » affiche de l'espace libre. Le sixième est de **relever une limite** (descripteurs, mémoire) pour masquer une fuite. Le dernier est d'**analyser une machine isolée** quand le problème est réparti : dans un système distribué, la machine lente est souvent la victime d'une dépendance, et le traçage distribué de la partie consacrée à l'observabilité prend le relais.

## Côté frontend

Le développeur frontend applique la même démarche sans toujours la nommer. L'onglet Performance des outils de développement est un `top` de la page : il montre le temps passé à exécuter du JavaScript, à calculer les styles et la mise en page, et les tâches longues qui saturent le fil principal (chapitre 74). L'onglet Réseau joue le rôle d'`iostat` : on y lit la latence de chaque requête et les files d'attente. Un serveur Node se diagnostique avec les outils de ce chapitre, complétés par l'option `--inspect`, qui ouvre le profileur et l'analyse du tas des outils de développement sur le processus serveur, et par la mesure du retard de la boucle d'événements (chapitre 78).

Les machines de développement rencontrent elles aussi ces pannes. Un serveur de développement qui surveille des milliers de fichiers peut épuiser la limite du noyau sur les surveillances de fichiers (inotify) et échouer avec l'erreur ENOSPC, sans aucun rapport avec l'espace disque : la limite `fs.inotify.max_user_watches` se relève avec `sysctl`. Les répertoires `node_modules` de nombreux projets accumulent des centaines de milliers de petits fichiers, qui consomment espace et inodes ; `du -sh */node_modules | sort -rh` désigne les plus gros. Et un processus `node` resté actif après un arrêt brutal du terminal se retrouve avec `lsof -i :5173` avant d'être arrêté par SIGTERM.

```bash
$ lsof -i :5173
COMMAND  PID  USER  FD  TYPE NODE NAME
node    8812  dev   23u IPv6 TCP  *:5173 (LISTEN)
$ kill 8812
```

<aside class="key-takeaways">

Diagnostiquer, c'est remonter du symptôme à la cause en examinant chaque ressource selon trois axes : utilisation, saturation et erreurs. On observe et on note avant d'agir. `uptime`, `dmesg`, les journaux et `df` donnent la vue d'ensemble ; la charge se lit rapportée au nombre de cœurs et inclut l'état D. Dans `top`, `wa` désigne l'attente du disque et `st` le temps volé par l'hyperviseur ; dans `vmstat`, `r` mesure la saturation du processeur et `si`/`so` la pagination. La mémoire se lit par sa colonne `available`. Un disque plein se diagnostique avec `du`, `df -i` pour les inodes et `lsof +L1` pour les fichiers supprimés mais ouverts ; sa saturation se lit dans la latence d'`iostat`. « Too many open files » se diagnostique par le compte des descripteurs dans `/proc` et leur type avec `lsof`, avant de relever une limite. `strace` montre les appels système d'un processus bloqué, `jstack` les piles d'une JVM. Les outils de développement du navigateur appliquent la même démarche à la page.

</aside>
