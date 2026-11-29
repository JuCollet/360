---
number: 74
title: "Processus, threads et scheduler"
goal: "Comprendre comment l'OS partage le CPU entre les programmes."
part: "VIII"
---

La partie consacrée aux systèmes distribués s'est achevée sur des services qui s'appellent à travers le réseau. Cette partie descend d'un étage, vers le système d'exploitation sur lequel ces services tournent. Un serveur d'applications, une base de données ou un navigateur ne sont, pour le noyau Linux, que des processus et des fils d'exécution qui se disputent quelques cœurs de processeur. Ce chapitre explique ce que sont ces processus et ces fils, comment ils naissent et meurent, et comment l'ordonnanceur du noyau leur distribue le temps de calcul. Ces notions éclairent des situations très concrètes : un serveur dont la charge grimpe sans raison apparente, un conteneur bridé par sa limite de processeur, un processus « zombie » dans la sortie de `ps`, ou une page web qui se fige.

## Programme et processus

Un **programme** est un fichier inerte sur le disque : du code machine, ou du code interprété par un autre programme. Un **processus** est un programme en cours d'exécution, avec tout ce qu'il faut pour s'exécuter : de la mémoire, un état, des ressources ouvertes. Le même programme peut donner naissance à plusieurs processus simultanés, comme plusieurs onglets d'un éditeur lancés séparément, ou plusieurs instances d'un même service.

Le noyau donne à chaque processus un identifiant numérique, le **PID** (Process Identifier), et retient son parent, le **PPID**. Tous les processus descendent ainsi d'un ancêtre commun, le processus de PID 1, lancé par le noyau au démarrage ; sur la plupart des distributions actuelles, c'est systemd, présenté au chapitre 79. La commande `ps` permet d'observer cette arborescence.

```bash
$ ps -eo pid,ppid,user,stat,ni,cmd --forest | head
  PID  PPID USER  STAT  NI CMD
    1     0 root  Ss     0 /sbin/init
  812     1 root  Ss     0 /usr/sbin/sshd -D
 4210   812 root  Ss     0  \_ sshd: admin [priv]
 4235  4210 admin S      0      \_ -bash
 5120  4235 admin R+     0          \_ ps -eo pid,ppid,...
  950     1 app   Ssl    0 java -jar commandes.jar
```

## Ce que contient un processus

Un processus est d'abord une **isolation** : il croit disposer de toute la mémoire pour lui seul, et ne peut pas lire celle de ses voisins. Cet espace d'adressage, détaillé au chapitre 75, contient le code, les données globales, le tas et la pile. Le noyau tient en plus, pour chaque processus, une fiche descriptive : son PID, son utilisateur et son groupe (qui déterminent ses droits, chapitre 76), son répertoire courant, ses variables d'environnement, sa priorité, et sa table de **descripteurs de fichiers**. Un descripteur est un petit entier qui désigne une ressource ouverte : un fichier, mais aussi une connexion réseau, un tube ou un terminal. Les descripteurs 0, 1 et 2 sont l'entrée standard, la sortie standard et la sortie d'erreur, que le chapitre 77 exploite pour combiner les commandes.

Linux expose tout cela sous forme de fichiers virtuels dans le répertoire `/proc`. Le dossier `/proc/950` décrit le processus 950 : `/proc/950/status` donne son état et sa mémoire, `/proc/950/fd` liste ses descripteurs ouverts, `/proc/950/environ` ses variables d'environnement. Les outils comme `ps` ou `top` ne font que lire ces fichiers, et le chapitre 80 s'en servira pour diagnostiquer une machine.

## Créer un processus : fork et exec

Sous Unix, un processus en crée un autre en deux temps. L'appel système `fork` duplique le processus courant : l'enfant est une copie presque exacte du parent, avec la même mémoire et les mêmes descripteurs ouverts, mais un nouveau PID. Puis l'enfant appelle `exec`, qui remplace son programme par un autre, en conservant le PID et les descripteurs. C'est ce que fait le shell à chaque commande : il se duplique, puis l'enfant devient `ls` ou `grep`, et le parent attend sa fin avec `wait`.

```javascript
  bash (PID 4235)
     | fork()
     +-------------> bash (PID 5200, copie)
     |                  | exec("/usr/bin/grep")
     | wait()           v
     |               grep (PID 5200)
     |                  | exit(0)
     v  <---------------+  code de retour : 0
  bash reprend la main
```

Dupliquer toute la mémoire serait coûteux ; le noyau utilise donc la **copie sur écriture** : parent et enfant partagent les mêmes pages de mémoire tant qu'aucun des deux ne les modifie, et une page n'est réellement copiée qu'au moment où l'un d'eux y écrit. Comme `exec` suit presque toujours `fork` de près, la plupart des pages ne sont jamais copiées. Le principe rappelle le partage structurel du chapitre 65 : on partage tant que rien ne change.

L'enfant hérite des descripteurs ouverts du parent, ce qui explique la redirection : le shell ouvre un fichier sur le descripteur 1 de l'enfant avant `exec`, et le programme écrit dans ce fichier sans le savoir. Il hérite aussi de l'environnement, ce qui fait des variables d'environnement le moyen le plus simple de configurer un programme lancé par un autre.

## Les états d'un processus

Un processus n'est pas toujours en train de calculer. La colonne `STAT` de `ps` en montre l'état, désigné par une lettre.

- **R** (running) : en cours d'exécution sur un cœur, ou prêt et en attente de son tour.
- **S** (sleeping) : endormi en attente d'un événement, une donnée réseau, une touche, un délai. C'est l'état de loin le plus courant : un serveur web passe l'essentiel de son temps à attendre des requêtes.
- **D** : endormi de façon non interruptible, en général en attente du disque ou d'un système de fichiers réseau. Il ne réagit même pas aux signaux ; beaucoup de processus en D signalent un stockage en difficulté.
- **T** : arrêté, par exemple par Ctrl+Z dans un terminal ou par un débogueur.
- **Z** (zombie) : terminé, mais pas encore « ramassé » par son parent.

Le **zombie** intrigue souvent. Quand un processus se termine, le noyau libère sa mémoire et ses ressources, mais garde une petite fiche contenant son code de retour, jusqu'à ce que le parent le lise avec `wait`. Un zombie ne consomme donc presque rien, mais il occupe un PID. Un parent mal écrit qui ne ramasse jamais ses enfants peut accumuler des milliers de zombies et finir par épuiser les PID disponibles. Tuer un zombie ne sert à rien, puisqu'il est déjà mort : il faut corriger ou arrêter le parent. À l'inverse, un **orphelin**, dont le parent est mort avant lui, est adopté par le processus de PID 1, qui le ramassera à sa fin. Ce rôle de ramasseur explique pourquoi un conteneur dont le PID 1 est une application ordinaire peut accumuler des zombies, point repris dans la partie consacrée à l'infrastructure et au DevOps.

Le **code de retour**, enfin, est un entier entre 0 et 255 : 0 signifie le succès, toute autre valeur un échec. C'est sur lui que reposent les enchaînements du shell (`&&`, `||`) et les étapes d'un pipeline d'intégration continue.

## Threads : partager la mémoire

Un processus peut contenir plusieurs **fils d'exécution** (threads). Chaque fil a sa propre pile et ses propres registres, donc sa propre position dans le code, mais tous les fils d'un processus partagent la même mémoire, les mêmes descripteurs de fichiers et le même PID. Sous Linux, un fil est en réalité une « tâche » du noyau comme une autre, créée par l'appel `clone` avec l'option de partager la mémoire : l'ordonnanceur ne fait pas de différence entre un processus à un seul fil et un fil parmi d'autres. Chaque fil a son propre identifiant, le TID, visible dans `/proc/PID/task` ou avec `ps -L`.

```javascript
                  Processus             Fils d'un processus
  Mémoire         séparée               partagée
  Création        plus coûteuse         plus légère
  Communication   tubes, sockets        variables communes
  Panne           les autres survivent  tout le processus tombe
```

Le choix entre les deux est un compromis entre **isolation** et **partage**. Des processus séparés ne peuvent pas se corrompre mutuellement, et le plantage de l'un n'emporte pas les autres : c'est le choix des navigateurs modernes, qui isolent chaque site dans son propre processus, et de PostgreSQL, qui crée un processus par connexion. Des fils partagent leurs données sans copie, mais un accès concurrent mal protégé à une variable commune produit des bogues difficiles à reproduire, et une erreur fatale dans un fil fait tomber tout le processus. Le chapitre 78 traite de ces accès concurrents et des moyens de les maîtriser.

## Le changement de contexte

Un cœur de processeur n'exécute qu'un seul fil à la fois. Pour donner l'illusion que des centaines de fils avancent ensemble, le noyau les alterne très vite : il interrompt un fil, sauvegarde ses registres, restaure ceux d'un autre et le relance. C'est le **changement de contexte**. Il coûte de l'ordre de quelques microsecondes, et surtout il refroidit les caches du processeur : le nouveau fil travaille sur d'autres données, qu'il faut recharger depuis la mémoire. Entre deux processus, il faut en plus changer d'espace d'adressage, ce qui coûte davantage qu'entre deux fils d'un même processus.

Ce coût explique une limite pratique du modèle « un fil par requête » : avec 10 000 connexions simultanées, 10 000 fils passent leur temps à se céder la place, chacun réservant en plus sa pile en mémoire. Les modèles fondés sur une boucle d'événements, comme celui de Node, et les fils virtuels de Java répondent à ce problème ; le chapitre 78 les compare.

## L'ordonnanceur : partager le temps

L'**ordonnanceur** (scheduler) du noyau décide quel fil s'exécute sur quel cœur, et pour combien de temps. Linux pratique la **préemption** : il n'attend pas qu'un fil lui rende la main, il l'interrompt quand sa tranche de temps est écoulée ou quand un fil plus prioritaire devient prêt. Une boucle infinie dans un programme ne bloque donc pas la machine, seulement un cœur, et l'ordonnanceur continue d'y faire passer les autres.

Pour les tâches ordinaires, l'ordonnanceur de Linux cherche l'**équité** : chaque fil prêt doit recevoir une part du processeur proportionnelle à son poids. L'ordonnanceur historique, CFS (Completely Fair Scheduler), mémorisait pour chaque fil le temps de calcul déjà consommé et choisissait toujours celui qui en avait reçu le moins ; son successeur depuis la version 6.6 du noyau, EEVDF (Earliest Eligible Virtual Deadline First), garde ce principe d'équité en y ajoutant une échéance qui favorise les tâches sensibles à la latence. Les fils endormis ne consomment rien et ne sont pas pénalisés : quand un fil se réveille parce qu'une donnée est arrivée, il passe vite devant ceux qui calculent depuis longtemps. C'est ce qui garde un système interactif réactif même quand un calcul lourd tourne en arrière-plan.

Le poids d'un fil se règle par sa **gentillesse** (niceness), de -20, très prioritaire, à 19, très accommodant. Un processus lancé avec `nice -n 10` laisse volontiers sa place aux autres ; seul l'administrateur peut diminuer cette valeur sous zéro. On s'en sert pour les traitements de fond : une sauvegarde ou une compression lancée avec une gentillesse élevée ne ralentit pas le service principal. Il existe aussi des politiques **temps réel**, réservées aux usages où une échéance manquée est une faute, comme l'audio professionnel ou le pilotage de machines : leurs fils passent toujours devant les tâches ordinaires.

```bash
$ nice -n 15 tar czf sauvegarde.tgz /srv/donnees
$ renice -n 10 -p 6120      # baisser la priorité d'un PID
$ ionice -c3 rsync -a /srv/ /mnt/copie/   # idem pour le disque
```

## Liés au calcul ou aux entrées-sorties

On distingue deux profils de travail. Un traitement **lié au processeur** (CPU-bound) calcule sans arrêt : compression, chiffrement, rendu d'images, tri d'un gros volume. Il est limité par le nombre de cœurs ; lui donner plus de fils que de cœurs ne l'accélère pas, et ajoute des changements de contexte. Un traitement **lié aux entrées-sorties** (I/O-bound) passe l'essentiel de son temps à attendre : la base, le réseau, le disque. C'est le cas de la plupart des services web. Pendant qu'il attend, son fil est endormi et ne consomme pas de processeur ; on peut donc en avoir bien plus que de cœurs, ou, mieux, éviter de bloquer un fil pendant l'attente. Cette distinction guide le dimensionnement des ensembles de fils : de l'ordre du nombre de cœurs pour du calcul, davantage pour des attentes, et des ensembles séparés pour ne pas que l'un affame l'autre, ce qui rejoint les cloisons du chapitre 73.

La **charge moyenne** (load average), affichée par `uptime` ou `top` sur 1, 5 et 15 minutes, compte les fils prêts à s'exécuter ou en attente non interruptible. Elle se lit par rapport au nombre de cœurs : une charge de 4 est confortable sur 8 cœurs et saturée sur 2. Comme elle inclut les fils en état D, une charge élevée avec un processeur peu occupé désigne souvent le disque ou le stockage réseau plutôt que le calcul, piste que le chapitre 80 suivra.

```bash
$ nproc
4
$ uptime
 10:42:07 up 12 days,  load average: 7.85, 6.10, 3.42
```

Ici, une charge de près de 8 pour 4 cœurs, en hausse sur les dernières minutes : des fils attendent leur tour, ou attendent le disque.

## Plusieurs cœurs : concurrence et parallélisme

Deux mots sont souvent confondus. La **concurrence** désigne le fait de gérer plusieurs tâches dont les exécutions se chevauchent dans le temps, même sur un seul cœur, en les alternant. Le **parallélisme** désigne leur exécution réellement simultanée, sur plusieurs cœurs. Un serveur Node gère des milliers de requêtes concurrentes avec un seul fil JavaScript ; un calcul matriciel réparti sur huit cœurs est parallèle. La concurrence est une question de structure, le parallélisme une question de matériel.

Sur une machine à plusieurs cœurs, l'ordonnanceur répartit les fils entre les cœurs, en essayant de garder un fil sur le même cœur pour profiter de ses caches, et en équilibrant la charge quand un cœur est surchargé. On peut imposer cette **affinité** avec `taskset`, ce qui sert surtout pour des mesures de performance ou des usages très spécialisés. La **loi d'Amdahl** rappelle la limite du parallélisme : si 10 % d'un traitement reste séquentiel, aucun nombre de cœurs ne le rendra plus de dix fois plus rapide.

## Les fils dans la JVM et dans Node

Dans la JVM, chaque fil Java classique correspond à un fil du noyau : `top -H` ou `ps -L` les montrent, et l'ordonnanceur de Linux les traite comme les autres. Un serveur Spring traditionnel prend un fil dans un ensemble pour chaque requête, et ce fil reste bloqué pendant les appels à la base. Les **fils virtuels**, stables depuis Java 21, changent la donne : ce sont des fils légers gérés par la JVM elle-même, qui les fait tourner sur un petit nombre de fils du noyau et les détache de leur fil porteur dès qu'ils attendent une entrée-sortie. On peut ainsi en créer des centaines de milliers.

```java
try (var exec = Executors.newVirtualThreadPerTaskExecutor()) {
  for (var id : identifiants) {
    exec.submit(() -> client.charger(id)); // un fil léger
  }
} // attend la fin de toutes les tâches
```

Node fait le choix inverse : un seul fil exécute le code JavaScript, et les attentes ne bloquent jamais ce fil, grâce à la boucle d'événements. La bibliothèque libuv dispose toutefois d'un petit ensemble de fils (4 par défaut) pour les opérations qui n'ont pas d'équivalent non bloquant, comme certaines lectures de fichiers, la résolution DNS ou des fonctions de chiffrement. Pour exploiter plusieurs cœurs, Node lance plusieurs processus, ou utilise des `worker_threads` pour du calcul. Le chapitre 78 développe la comparaison.

## Conteneurs et limites de processeur

Dans un conteneur, un processus voit souvent tous les cœurs de la machine, mais n'a le droit d'en utiliser qu'une fraction, fixée par les **cgroups** du noyau. Une limite de « 0,5 processeur » ne signifie pas un demi-cœur réservé, mais un **quota de temps** : 50 millisecondes de calcul par période de 100 millisecondes, tous fils confondus. Un processus multifil qui consomme son quota en 20 millisecondes est ensuite suspendu jusqu'à la période suivante : c'est le **bridage** (throttling), qui se traduit par des pics de latence de plusieurs dizaines de millisecondes, invisibles dans un taux d'utilisation moyen. Un ramasse-miettes parallèle ou un ensemble de fils dimensionné sur le nombre de cœurs de la machine, et non sur le quota, aggrave le phénomène. Les JVM récentes lisent la limite du cgroup pour se dimensionner ; il faut le vérifier pour les autres environnements. La partie consacrée à l'infrastructure et au DevOps détaille les cgroups.

## Pièges courants

Le premier piège est de **dimensionner les ensembles de fils au hasard** : trop peu, les requêtes attendent alors que le processeur est libre ; beaucoup trop, la mémoire des piles et les changements de contexte coûtent plus qu'ils ne rapportent. Le deuxième est de **lire la charge moyenne sans la rapporter au nombre de cœurs**, ou sans penser qu'elle inclut les attentes disque. Le troisième est de **tuer un zombie** au lieu de corriger son parent. Le quatrième est d'**ignorer le bridage** dans un conteneur, en cherchant la cause d'une latence dans le code alors qu'elle vient du quota. Le cinquième est de **croire qu'ajouter des fils accélère un calcul** : au-delà du nombre de cœurs, et à cause de la partie séquentielle, le gain s'annule. Le dernier est d'**ignorer les codes de retour** dans les scripts, ce qui laisse une étape échouée passer pour un succès.

## Côté frontend

Le navigateur reproduit ces notions à son échelle. Chaque onglet, ou chaque site, vit dans son propre processus de rendu, pour qu'une page qui plante ou qui est malveillante n'atteigne pas les autres : c'est le choix de l'isolation. Dans une page, le **fil principal** exécute le JavaScript, calcule la mise en page et peint l'écran. Il n'y a pas de préemption entre ces tâches : une fonction qui calcule pendant 300 millisecondes empêche le navigateur de répondre aux clics pendant ce temps. C'est l'équivalent d'un ordonnanceur coopératif, où chaque tâche doit rendre la main d'elle-même.

Les outils de performance signalent les **tâches longues** de plus de 50 millisecondes. Pour les éviter, on découpe le travail et l'on rend la main entre deux morceaux, ou l'on déplace le calcul dans un **Web Worker**, un vrai fil séparé qui ne partage pas la mémoire de la page et communique par messages.

```javascript
async function traiterParLots<T>(
  elements: T[],
  traiter: (e: T) => void,
) {
  for (let i = 0; i < elements.length; i++) {
    traiter(elements[i]);
    if (i % 500 === 0) {
      // rendre la main au navigateur entre deux lots
      await new Promise((r) => setTimeout(r, 0));
    }
  }
}
```

Le rendu concurrent de React suit la même idée : il découpe le rendu en petites unités et peut interrompre un rendu peu urgent, lancé avec `startTransition`, pour traiter d'abord une saisie de l'utilisateur. C'est une forme de priorité, appliquée par la bibliothèque au-dessus d'un fil unique.

<aside class="key-takeaways">

Un processus est un programme en cours d'exécution, isolé dans son propre espace mémoire, identifié par un PID, avec ses descripteurs de fichiers et ses droits. Sous Unix, il naît par `fork` puis `exec`, grâce à la copie sur écriture, et se termine par un code de retour que son parent doit lire, sans quoi il reste zombie. Les fils d'un même processus partagent la mémoire : plus légers et plus rapides à faire communiquer, mais moins isolés. L'ordonnanceur de Linux alterne les fils sur les cœurs par préemption, en visant l'équité pondérée par la gentillesse ; chaque changement de contexte a un coût. On distingue les traitements liés au calcul, limités par les cœurs, et ceux liés aux entrées-sorties, limités par l'attente. La charge moyenne se lit par rapport au nombre de cœurs. Dans un conteneur, la limite de processeur est un quota de temps qui peut brider un processus multifil. Dans le navigateur, le fil principal est coopératif : il faut découper les tâches longues ou les confier à un Web Worker.

</aside>
