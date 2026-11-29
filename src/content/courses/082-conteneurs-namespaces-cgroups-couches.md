---
number: 82
title: "Conteneurs : namespaces, cgroups, couches"
goal: "Comprendre ce qu'est vraiment un conteneur et une image."
part: "IX"
---

Un conteneur est souvent présenté comme une machine virtuelle légère. L'image est commode mais trompeuse : un conteneur n'est pas une machine, c'est un **processus Linux ordinaire**, lancé par le noyau de l'hôte, auquel on a restreint ce qu'il voit et ce qu'il peut consommer, et qui démarre sur un système de fichiers préparé à l'avance. Trois mécanismes du noyau suffisent à le construire : les **espaces de noms** pour l'isolation, les **cgroups** pour les limites, et un **système de fichiers en couches** pour l'image. Ce chapitre ouvre la partie consacrée à l'infrastructure et au DevOps en démontant ces trois pièces ; les chapitres suivants les utiliseront pour écrire des images, assembler des environnements et les orchestrer.

## Machine virtuelle ou conteneur

Une machine virtuelle émule un ordinateur complet : un hyperviseur présente à chaque invité un processeur, de la mémoire et des disques virtuels, et chaque invité fait tourner son propre noyau. Un conteneur partage le noyau de l'hôte : il n'y a rien à démarrer, seulement un processus à lancer.

```javascript
  Machines virtuelles               Conteneurs
  ┌─────────┐ ┌─────────┐           ┌─────────┐ ┌─────────┐
  │ appli   │ │ appli   │           │ appli   │ │ appli   │
  │ biblio. │ │ biblio. │           │ biblio. │ │ biblio. │
  │ noyau   │ │ noyau   │           └─────────┘ └─────────┘
  └─────────┘ └─────────┘           ┌─────────────────────┐
  ┌─────────────────────┐           │ noyau de l'hôte     │
  │ hyperviseur         │           │ (espaces de noms,   │
  └─────────────────────┘           │  cgroups)           │
  ┌─────────────────────┐           └─────────────────────┘
  │ matériel            │           ┌─────────────────────┐
  └─────────────────────┘           │ matériel            │
                                    └─────────────────────┘
```

Les conséquences découlent du schéma. Un conteneur démarre en quelques dizaines de millisecondes au lieu de dizaines de secondes, consomme la mémoire de son seul processus et non celle d'un système entier, et une image pèse des mégaoctets plutôt que des gigaoctets. En contrepartie, l'isolation est plus faible : tous les conteneurs dépendent du même noyau, et une faille de celui-ci les expose tous. Un conteneur Linux ne peut pas non plus faire tourner un autre noyau ; sur un poste macOS ou Windows, Docker lance discrètement une machine virtuelle Linux pour héberger les conteneurs.

## Les espaces de noms : restreindre ce que l'on voit

Un **espace de noms** (namespace) donne à un processus sa propre vue d'une ressource globale du système. Le noyau en propose plusieurs sortes, et un conteneur les combine.

- **PID** : le processus voit ses propres numéros de processus, et le premier d'entre eux porte le PID 1, avec les responsabilités décrites aux chapitres 74 et 79 (ramasser les zombies, gérer lui-même les signaux).
- **Réseau** : interfaces, adresses, routes, règles de pare-feu et ports propres, comme l'a annoncé le chapitre 81 ; deux conteneurs peuvent écouter chacun sur le port 80.
- **Montage** : une arborescence de fichiers propre, dont la racine est le système de fichiers de l'image.
- **UTS** : un nom de machine propre.
- **IPC** : des files de messages et une mémoire partagée propres.
- **Utilisateurs** : une correspondance entre les UID vus dans le conteneur et ceux de l'hôte, qui permet d'être root à l'intérieur sans l'être à l'extérieur.
- **Cgroup** : une vue limitée à son propre groupe de contrôle.

Ces espaces sont visibles dans `/proc`, et l'on peut en créer sans aucun outil de conteneur, ce qui montre bien qu'ils appartiennent au noyau et non à Docker.

```bash
$ sudo unshare --pid --fork --mount-proc bash
# ps aux
USER  PID %CPU %MEM  COMMAND
root    1  0.0  0.0  bash
root    8  0.0  0.0  ps aux
$ ls -l /proc/1842/ns      # sur l'hôte, pour un PID donné
net -> net:[4026532301]
pid -> pid:[4026532298]
```

Le shell lancé par `unshare` se croit seul au monde, avec le PID 1, alors que sur l'hôte il porte un numéro ordinaire et apparaît dans `ps` comme n'importe quel processus. Deux processus qui affichent le même identifiant dans `/proc/PID/ns` partagent l'espace correspondant. C'est ainsi que plusieurs conteneurs peuvent partager un même espace réseau, ce que Kubernetes fait pour les conteneurs d'un même pod.

## Un mot, deux sens

Le mot « namespace » désigne deux choses sans rapport technique. Les **espaces de noms Linux** décrits ici sont un mécanisme d'isolation du noyau. Les **namespaces de Kubernetes**, que présentera le chapitre 85, sont de simples dossiers logiques pour ranger les ressources d'un cluster et leur appliquer des droits ou des quotas ; ils n'isolent rien au niveau du noyau. La confusion est fréquente et mérite d'être levée une fois pour toutes.

## Les cgroups : limiter et mesurer

Les espaces de noms décident de ce qu'un processus voit, les **groupes de contrôle** (cgroups) de ce qu'il peut consommer. Un cgroup rassemble des processus, et des **contrôleurs** y appliquent des limites et y tiennent des comptes : mémoire, processeur, entrées-sorties disque, nombre de processus. La version actuelle, cgroups v2, présente une hiérarchie unique sous forme de fichiers dans `/sys/fs/cgroup`.

```bash
$ docker run -d --memory=512m --cpus=1.5 --pids-limit=200 \
    --name api appli:1.4
$ cat /sys/fs/cgroup/system.slice/docker-*/memory.max
536870912
$ cat /sys/fs/cgroup/system.slice/docker-*/cpu.max
150000 100000
$ docker stats --no-stream api
NAME  CPU %   MEM USAGE / LIMIT   PIDS
api   37.4%   301MiB / 512MiB     41
```

Les options de Docker ne font qu'écrire dans ces fichiers. `memory.max` fixe la limite de mémoire : la dépasser déclenche l'OOM killer du chapitre 75 à l'intérieur du groupe seulement, et le conteneur meurt avec le code 137. `cpu.max` exprime un **quota par période** : 150 000 microsecondes de calcul par tranche de 100 000, soit l'équivalent d'un cœur et demi. Le chapitre 74 a montré la conséquence : un processus multifil qui consomme son quota en début de période est **bridé** jusqu'à la suivante, ce qui produit des pics de latence alors que la machine semble peu chargée. `pids.max` empêche un programme d'épuiser la table des processus en se dupliquant sans fin.

C'est ce même mécanisme que systemd utilise pour ranger chaque service dans son propre groupe et appliquer `MemoryMax` (chapitre 79), et que Kubernetes utilise pour faire respecter les limites d'un pod. Sur certaines distributions destinées aux ordinateurs monocartes, le contrôleur mémoire est désactivé par défaut ; il faut l'activer par une option passée au noyau au démarrage (`cgroup_enable=memory`), faute de quoi les orchestrateurs refusent de démarrer ou ne peuvent pas appliquer de limite. On vérifie les contrôleurs disponibles dans le fichier `cgroup.controllers`.

## Ce que le conteneur croit voir

Les espaces de noms n'isolent pas tout. Le fichier `/proc/meminfo` et la commande `free` montrent, dans la plupart des cas, la mémoire de l'**hôte** et non la limite du conteneur ; `nproc` peut annoncer tous les cœurs de la machine. Un programme qui dimensionne ses ressources d'après ces valeurs se trompe. Les JVM récentes lisent les limites des cgroups et dimensionnent leur tas en conséquence, d'où le réglage `MaxRAMPercentage` du chapitre 75 ; Node a longtemps calculé sa taille de tas sans en tenir compte, ce qui justifie de fixer `--max-old-space-size` explicitement. De même, un ensemble de fils dimensionné sur le nombre de cœurs visibles crée trop de fils pour un quota d'un cœur et demi, et aggrave le bridage.

## L'image : un système de fichiers en couches

Une **image** contient tout ce dont le processus a besoin pour démarrer : les fichiers d'une distribution minimale, les bibliothèques, l'environnement d'exécution (JVM, Node) et l'application, plus quelques métadonnées (commande de démarrage, variables d'environnement, utilisateur, ports). Elle est formée de **couches** empilées, chacune contenant les fichiers ajoutés, modifiés ou supprimés par rapport à la précédente.

```javascript
  couche inscriptible   (propre au conteneur, éphémère)
  ─────────────────────────────────────────────────────
  couche 4  appli.jar                   12 Mo
  couche 3  dépendances                 85 Mo
  couche 2  environnement Java          140 Mo   lecture
  couche 1  distribution de base        30 Mo    seule
```

Au lancement, un **système de fichiers d'union**, OverlayFS sous Linux, superpose ces couches en une seule arborescence. Les couches de l'image restent en **lecture seule** ; une couche **inscriptible**, propre au conteneur, est ajoutée au sommet. Quand le conteneur modifie un fichier d'une couche inférieure, celui-ci est d'abord copié dans la couche inscriptible : c'est la **copie sur écriture**, le même principe que pour la mémoire après un `fork` au chapitre 74. Supprimer un fichier y dépose seulement une marque qui le masque ; l'octet reste présent dans la couche d'origine, ce qui explique qu'un secret effacé dans une étape de construction reste lisible dans l'image.

Chaque couche est identifiée par l'**empreinte** de son contenu (une somme SHA-256). Deux images qui partagent la même base partagent physiquement ses couches, sur le disque comme lors des téléchargements : on ne transfère que les couches manquantes. Cent conteneurs lancés depuis la même image n'occupent sur le disque que leurs couches inscriptibles. Le chapitre 83 montrera comment ordonner un Dockerfile pour tirer parti de ce partage et du cache de construction.

## Image, conteneur et registre

Une image est un modèle, un conteneur en est une instance en cours d'exécution, comme une classe et ses objets. Les images sont stockées dans un **registre**, qui les sert par nom et par étiquette (`appli:1.4`). Le format est normalisé par l'OCI (Open Container Initiative) : une image se compose d'un **manifeste**, qui liste les couches par leur empreinte, et d'une configuration. Une étiquette est un pointeur **mobile** : `appli:latest` ou même `appli:1.4` peuvent désigner une autre image demain. L'empreinte du manifeste (`appli@sha256:3f1c…`) désigne au contraire un contenu immuable, et c'est elle qu'on épingle quand la reproductibilité compte, par exemple dans un déploiement ou un audit de la chaîne d'approvisionnement (chapitre 35). Un manifeste peut aussi être un **index** qui pointe vers une image par architecture de processeur (x86 et ARM) : le moteur choisit celle qui convient à la machine, sujet que reprend le chapitre 83.

## Du lancement au processus

La commande `docker run` traverse plusieurs composants, chacun remplaçable, qui finissent par un appel au noyau.

```javascript
  docker run ──> dockerd ──> containerd ──> runc
   (client)      (API)       (images,       (crée les
                             cycle de vie)   espaces de noms
                                             et le cgroup,
                                             change la racine,
                                             exec du programme)
```

Le client parle au démon Docker par une API ; le démon délègue à **containerd** le téléchargement des images et le cycle de vie des conteneurs ; containerd invoque **runc**, un petit programme qui lit une spécification OCI, crée les espaces de noms et le cgroup, monte le système de fichiers en couches, change la racine du processus, abaisse ses droits et finit par exécuter la commande de l'image. Une fois le programme lancé, runc s'efface : il ne reste qu'un processus de l'hôte, visible dans `ps`. Kubernetes parle directement à containerd ou à un équivalent, sans démon Docker ; Podman lance les conteneurs sans démon du tout. Tous produisent les mêmes conteneurs, à partir des mêmes images.

## Les données : volumes et montages

La couche inscriptible disparaît avec le conteneur, et elle est lente pour des écritures intensives. Toute donnée qui doit survivre (fichiers d'une base, téléversements) va dans un **volume**, un répertoire géré par le moteur et monté dans le conteneur, ou dans un **montage lié** (bind mount) d'un répertoire de l'hôte, pratique en développement pour voir le code modifié sans reconstruire l'image. Le chapitre 76 a signalé le piège associé : les droits sur ces fichiers s'appliquent aux UID numériques, partagés entre l'hôte et le conteneur sans espace de noms utilisateur, si bien qu'un fichier créé par root dans le conteneur appartient à root sur l'hôte.

## Sécurité : un noyau partagé

Un conteneur n'est pas une frontière de sécurité aussi forte qu'une machine virtuelle. Par défaut, le root d'un conteneur est le **root de l'hôte**, privé de certaines capacités (chapitre 76) et filtré par seccomp, un filtre qui interdit les appels système dangereux, mais root tout de même : une faille du noyau ou une erreur de configuration suffit à en sortir. D'où des règles simples. Faire tourner l'application sous un **utilisateur non privilégié**, déclaré dans l'image (chapitre 83). Éviter l'option `--privileged`, qui rend presque toutes les capacités et l'accès aux périphériques. Ne jamais monter le socket du démon Docker dans un conteneur : qui peut parler au démon peut lancer un conteneur privilégié et prendre le contrôle de l'hôte. Les modes **sans root** de Docker et de Podman utilisent les espaces de noms utilisateur pour que le root du conteneur corresponde à un utilisateur ordinaire de l'hôte. Pour exécuter du code non fiable, des environnements plus isolés (gVisor, qui intercepte les appels système, ou Kata Containers, qui place chaque conteneur dans une micro-machine virtuelle) renforcent la frontière.

## Pièges courants

Le premier piège est de **traiter un conteneur comme une machine** : s'y connecter pour le modifier à la main, y installer des outils, y laisser des données ; tout disparaît au prochain déploiement. Le deuxième est de **laisser des données dans la couche inscriptible** au lieu d'un volume. Le troisième est de **dimensionner l'application d'après les ressources visibles** au lieu des limites du cgroup. Le quatrième est l'**étiquette mobile** en production, qui rend un déploiement non reproductible. Le cinquième est de **croire qu'un fichier supprimé dans une couche ultérieure a disparu** de l'image. Le sixième est de **lancer en root** et, pire, avec `--privileged` ou le socket Docker monté. Le dernier est d'oublier que le programme est **PID 1** et doit gérer SIGTERM lui-même (chapitre 79).

## Côté frontend

Le développeur frontend rencontre surtout les conteneurs pour les environnements de développement, les tests de bout en bout et le service des fichiers statiques. Un piège typique vient des montages liés : le répertoire `node_modules` installé sur un poste macOS contient des modules natifs compilés pour ce système, inutilisables dans un conteneur Linux ; on le garde dans un volume propre au conteneur plutôt que de le monter depuis l'hôte. Un autre est la surveillance des fichiers : les notifications de modification traversent mal certains montages entre l'hôte et la machine virtuelle de Docker, et le serveur de développement doit alors interroger périodiquement le disque (option de scrutation), au prix d'un peu de processeur. Les conteneurs de développement (devcontainers) décrivent l'environnement complet d'un projet, versions de Node et outils compris, pour que chacun travaille dans le même.

La logique des couches est familière à qui connaît les outils de construction frontend. Un bundler nomme ses fichiers d'après l'empreinte de leur contenu pour que le navigateur réutilise ceux qui n'ont pas changé ; un registre et un moteur de conteneurs font exactement de même avec les couches. Dans les deux cas, séparer ce qui change souvent (le code applicatif) de ce qui change rarement (les dépendances) est la clé d'un cache efficace.

<aside class="key-takeaways">

Un conteneur est un processus Linux ordinaire, isolé et limité, qui partage le noyau de l'hôte ; il démarre vite et pèse peu, mais isole moins qu'une machine virtuelle. Les espaces de noms (PID, réseau, montage, UTS, IPC, utilisateurs, cgroup) restreignent ce qu'il voit ; ils n'ont rien à voir avec les namespaces de Kubernetes. Les cgroups limitent et mesurent ce qu'il consomme : `memory.max` déclenche l'OOM killer dans le groupe, `cpu.max` impose un quota par période qui peut brider l'application. Les ressources visibles dans `/proc` ne reflètent pas toujours ces limites. Une image est une pile de couches en lecture seule, adressées par empreinte et partagées entre images, superposées par OverlayFS avec une couche inscriptible éphémère en copie sur écriture ; un fichier supprimé dans une couche ultérieure reste dans l'image. Une étiquette est mobile, une empreinte immuable. runc, piloté par containerd, crée espaces de noms et cgroup puis exécute la commande. Les données durables vont dans des volumes. Le root d'un conteneur est le root de l'hôte sauf mode sans root : on lance l'application sous un utilisateur non privilégié, sans `--privileged` ni socket Docker monté.

</aside>
