---
number: 76
title: "Fichiers, permissions et utilisateurs"
goal: "Lire et régler des permissions sans chmod 777."
part: "VIII"
---

« Permission denied » est l'un des messages les plus fréquents sous Linux, et la tentation est grande d'y répondre par `chmod 777` ou par `sudo` devant chaque commande. Ces réflexes font disparaître le message en ouvrant une brèche. Ce chapitre explique le modèle de droits d'Unix : ce qu'est un fichier pour le noyau, comment les utilisateurs et les groupes sont représentés, comment se lisent et se règlent les permissions, quels bits spéciaux existent, et comment un processus hérite de ses droits. Il applique ensuite ces notions à des cas concrets, des fichiers de secrets aux volumes de conteneurs. Le principe de moindre privilège, rencontré dans la partie consacrée à la sécurité, trouve ici sa forme la plus élémentaire.

## Tout est fichier

Sous Unix, presque tout se présente comme un fichier : les documents et les programmes, mais aussi les répertoires, les périphériques (`/dev/sda`), les terminaux, les tubes, et même les informations du noyau sous `/proc`, rencontré au chapitre 74. Cette uniformité permet de lire un périphérique ou l'état d'un processus avec les mêmes outils qu'un fichier texte.

Le nom d'un fichier n'est pas le fichier. Le contenu et les métadonnées (taille, propriétaire, permissions, dates) sont stockés dans un **inode**, identifié par un numéro. Un répertoire n'est qu'une table qui associe des noms à des numéros d'inode. D'où deux sortes de liens.

- Un **lien dur** est un second nom pour le même inode. Les deux noms sont parfaitement équivalents, et le contenu n'est supprimé que quand le dernier nom disparaît et qu'aucun processus ne garde le fichier ouvert.
- Un **lien symbolique** est un petit fichier qui contient un chemin vers un autre. Il peut pointer vers un répertoire ou un autre système de fichiers, et devient « cassé » si sa cible disparaît.

```bash
$ ln -s /opt/app/versions/2.4 /opt/app/courante
$ ls -li /opt/app
1834 lrwxrwxrwx 1 deploy deploy 21 mars 3 courante -> versions/2.4
1790 drwxr-xr-x 4 deploy deploy 4096 mars 3 versions
```

Le lien symbolique `courante` est une technique de déploiement classique : on installe la nouvelle version à côté de l'ancienne, puis on bascule le lien d'un seul coup, et le retour en arrière consiste à le rebasculer. La règle de l'inode explique aussi un piège fréquent : supprimer un fichier journal volumineux qu'un processus garde ouvert ne libère pas l'espace disque, puisque l'inode reste référencé par le descripteur ouvert. Le chapitre 80 montre comment repérer ces fichiers fantômes.

## Utilisateurs et groupes

Pour le noyau, un utilisateur est un nombre, l'**UID** (User Identifier), et un groupe aussi, le **GID** (Group Identifier). Les noms ne sont qu'une correspondance stockée dans `/etc/passwd` pour les utilisateurs et `/etc/group` pour les groupes ; les mots de passe chiffrés vivent à part, dans `/etc/shadow`, lisible par le seul administrateur. Chaque utilisateur a un groupe principal et peut appartenir à des groupes secondaires.

```bash
$ id deploy
uid=1001(deploy) gid=1001(deploy) groups=1001(deploy),998(app)
$ grep app /etc/passwd
app:x:998:998::/srv/app:/usr/sbin/nologin
```

L'utilisateur d'UID 0, **root**, est l'administrateur : le noyau ne vérifie presque aucune permission pour lui. Les autres comptes se répartissent entre les personnes et les **comptes de service**, créés pour faire tourner un logiciel précis, sans mot de passe et souvent sans shell de connexion (`/usr/sbin/nologin`). Chaque service important tourne sous son propre compte, de sorte qu'une faille dans l'un ne donne accès qu'à ses propres fichiers. C'est la mise en œuvre la plus simple du moindre privilège.

## Lire les permissions

La commande `ls -l` affiche les permissions sous forme de dix caractères.

```javascript
  -rw-r-----  1  app  app  2048  config/secrets.env
  | \_/\_/\_/
  |  |  |  +-- autres : aucun droit
  |  |  +----- groupe app : lecture
  |  +-------- propriétaire app : lecture, écriture
  +----------- type : - fichier, d répertoire, l lien
```

Les neuf caractères suivant le type forment trois triplets : les droits du **propriétaire**, ceux du **groupe** du fichier et ceux de tous les **autres**. Chaque triplet combine trois droits : **r** (lecture), **w** (écriture) et **x** (exécution). Le noyau applique un seul triplet, le premier qui correspond : si l'on est le propriétaire, ce sont ses droits qui comptent, même si le groupe en a davantage.

Sur un **répertoire**, ces droits changent de sens, ce qui surprend souvent :

- **r** permet de lister les noms qu'il contient ;
- **w** permet de créer, renommer et supprimer des entrées, quelles que soient les permissions des fichiers eux-mêmes ;
- **x** permet de le traverser, c'est-à-dire d'accéder à ce qu'il contient par son chemin.

Pour lire `/srv/app/config/secrets.env`, il faut donc le droit x sur chacun des répertoires du chemin, puis le droit r sur le fichier. Un répertoire en r sans x laisse voir les noms mais pas atteindre les fichiers ; en x sans r, on peut ouvrir un fichier dont on connaît le nom sans pouvoir lister les autres. Et le droit de supprimer un fichier dépend du répertoire, pas du fichier.

## Notation octale et chmod

Chaque triplet se code par un chiffre : r vaut 4, w vaut 2 et x vaut 1, que l'on additionne. Une permission complète s'écrit ainsi en trois chiffres, en **notation octale**. Quelques combinaisons couvrent la plupart des besoins.

```javascript
  644  rw-r--r--  fichier ordinaire lisible par tous
  640  rw-r-----  fichier lisible par le groupe seulement
  600  rw-------  secret : propriétaire seul
  755  rwxr-xr-x  programme ou répertoire public
  750  rwxr-x---  répertoire réservé au groupe
  700  rwx------  répertoire privé (~/.ssh)
```

La commande `chmod` accepte cette notation ou une forme symbolique, plus lisible pour un changement ponctuel : `u` pour le propriétaire, `g` pour le groupe, `o` pour les autres, `a` pour tous, suivis de `+`, `-` ou `=`.

```bash
$ chmod 640 config/secrets.env
$ chmod u+x scripts/deployer.sh   # rendre exécutable
$ chmod -R g-w,o-rwx /srv/app      # récursif : prudence
```

L'option récursive mérite une prudence particulière : appliquer `755` à tout un arbre rend aussi exécutables les fichiers de données, et `644` rend les répertoires infranchissables. On distingue fichiers et répertoires avec `find`, ou avec la lettre `X` majuscule, qui n'ajoute x qu'aux répertoires et aux fichiers déjà exécutables.

## Pourquoi pas chmod 777

`777` donne lecture, écriture et exécution à tout le monde. Sur un fichier, n'importe quel compte de la machine, y compris celui d'un service compromis, peut le lire et le modifier ; s'il s'agit d'un script exécuté par un autre compte ou par root, le modifier revient à exécuter son propre code avec ces droits. Sur un répertoire, n'importe qui peut supprimer ou remplacer les fichiers des autres. La commande fait disparaître le message d'erreur, mais la cause reste inconnue et le système est plus vulnérable qu'avant.

La bonne démarche consiste à se demander **qui** a besoin de **quel** accès. Le message « Permission denied » vient presque toujours de l'une de ces causes : le processus ne tourne pas sous le compte attendu, le fichier n'appartient pas au bon propriétaire ou au bon groupe, ou un répertoire du chemin n'est pas traversable. La correction consiste alors à changer le propriétaire, à ajouter le compte au bon groupe ou à accorder un droit précis, jamais à tout ouvrir.

## Propriétaire, groupe et masque

La commande `chown` change le propriétaire et le groupe d'un fichier ; seul root peut donner un fichier à quelqu'un d'autre. `chgrp` ne change que le groupe, ce qu'un utilisateur peut faire vers un groupe dont il est membre.

```bash
$ sudo chown -R app:app /srv/app/donnees
$ sudo usermod -aG app deploy   # ajouter deploy au groupe app
```

L'ajout à un groupe ne prend effet qu'à la prochaine connexion de l'utilisateur, ce qui explique bien des « ça ne marche toujours pas ». Les nouveaux fichiers, eux, reçoivent des permissions déterminées par le **masque** (umask) du processus qui les crée : un masque de `022` retire l'écriture au groupe et aux autres, d'où les `644` et `755` habituels ; un masque de `027` retire en plus tout droit aux autres. Un service qui écrit des fichiers sensibles gagne à fonctionner avec un masque strict.

## Les bits spéciaux

Trois bits complètent les neuf droits ordinaires.

- Le bit **setuid**, sur un programme, le fait s'exécuter avec les droits de son propriétaire plutôt que de celui qui le lance. C'est ainsi que `passwd` peut modifier `/etc/shadow`. Un programme setuid appartenant à root est une cible de choix pour une attaque : il faut en avoir le moins possible.
- Le bit **setgid**, sur un répertoire, fait hériter aux fichiers créés à l'intérieur le groupe du répertoire, au lieu du groupe principal de leur créateur. C'est l'outil des répertoires partagés par une équipe ou par plusieurs services.
- Le **sticky bit**, sur un répertoire, n'autorise à supprimer un fichier que son propriétaire. C'est lui qui permet à `/tmp` d'être accessible en écriture par tous sans que chacun puisse effacer les fichiers des autres.

```bash
$ ls -ld /tmp /usr/bin/passwd /srv/partage
drwxrwxrwt 18 root root   4096 /tmp
-rwsr-xr-x  1 root root  68208 /usr/bin/passwd
drwxrws---  2 root equipe 4096 /srv/partage
```

Le `t` final de `/tmp`, le `s` à la place du x du propriétaire de `passwd` et le `s` à la place du x du groupe de `/srv/partage` signalent respectivement ces trois bits.

## Le processus et ses droits

Un fichier n'est jamais accédé par un utilisateur, mais par un **processus**, qui porte l'UID et les GID de celui qui l'a lancé ; ses enfants en héritent, comme ils héritent des descripteurs (chapitre 74). Un serveur web lancé sous le compte `app` lit ce que `app` peut lire, et rien d'autre. C'est pourquoi le compte d'exécution d'un service est une décision de sécurité : un service qui tourne sous root offre toute la machine à quiconque exploite une faille dans son code.

Plusieurs mécanismes permettent de n'accorder que ce qui est nécessaire. La commande `sudo` exécute une commande précise sous un autre compte, selon des règles déclarées et journalisées, plutôt que de partager le mot de passe de root. Les **capacités** (capabilities) découpent les pouvoirs de root en morceaux : un serveur peut recevoir la seule capacité d'écouter sur un port inférieur à 1024 sans obtenir tout le reste. Et un service peut démarrer en root pour ouvrir une ressource privilégiée, puis abandonner ses droits pour continuer sous un compte ordinaire. Le chapitre 79 montre comment systemd permet de déclarer le compte, les capacités et les restrictions d'un service.

## Les listes de contrôle d'accès

Le modèle propriétaire, groupe, autres montre ses limites quand plusieurs comptes ont besoin de droits différents sur un même fichier. Les **ACL** (Access Control Lists) permettent d'accorder des droits à des utilisateurs ou groupes supplémentaires, nommément.

```bash
$ setfacl -m u:sauvegarde:r /srv/app/config/app.yml
$ getfacl /srv/app/config/app.yml
user::rw-
user:sauvegarde:r--
group::r--
other::---
```

Un `+` à la fin des permissions dans `ls -l` signale la présence d'une ACL. Elles sont utiles mais plus difficiles à auditer d'un coup d'œil ; on les réserve aux cas où des groupes bien choisis ne suffisent pas.

## Les conteneurs et les volumes

Un conteneur partage le noyau de la machine hôte, et donc sa notion d'UID. Le nom d'utilisateur à l'intérieur du conteneur n'a pas de sens pour l'hôte ; seul le numéro compte. Deux conséquences en découlent. D'abord, un processus qui tourne en **root dans le conteneur** est root pour le noyau, avec des protections supplémentaires mais une marge réduite en cas d'évasion : une image bien écrite déclare un utilisateur non privilégié, point repris dans la partie consacrée à l'infrastructure et au DevOps. Ensuite, un **volume monté** depuis l'hôte garde ses UID d'origine : si les fichiers appartiennent à l'UID 1000 sur l'hôte et que le conteneur tourne sous l'UID 998, l'application reçoit « Permission denied » sur des fichiers qu'elle voit pourtant. La solution est d'aligner les UID, ou de donner au volume le bon propriétaire, et non d'ouvrir le volume à tous.

## Cas pratiques

Quelques situations reviennent sans cesse.

- **Un fichier de secrets** : propriété du compte de service, permissions `600` ou `640` avec un groupe dédié, dans un répertoire non listable par les autres. Il n'a aucune raison d'être lisible par tous.
- **Une clé SSH** : le client refuse d'utiliser une clé privée lisible par d'autres que son propriétaire, et le serveur refuse les connexions si le répertoire `~/.ssh` ou le fichier `authorized_keys` sont trop ouverts. Il faut `700` sur le répertoire et `600` sur les fichiers.
- **Un répertoire partagé entre services** : un groupe commun, le bit setgid sur le répertoire pour que les nouveaux fichiers héritent du groupe, et un masque de `002` pour les comptes qui y écrivent.
- **Un script qui refuse de s'exécuter** : il manque le droit x, ou le système de fichiers est monté avec l'option qui interdit l'exécution, comme c'est souvent le cas de `/tmp`.

## Pièges courants

Le premier piège est le **`chmod 777` de dépannage**, qui masque la cause et ouvre une faille. Le deuxième est d'**oublier les répertoires du chemin** : le fichier est lisible, mais un répertoire parent n'est pas traversable. Le troisième est le **`sudo` réflexe**, par exemple pour installer des paquets globaux, qui crée des fichiers appartenant à root dans des répertoires utilisateur et provoque d'autres erreurs ensuite. Le quatrième est l'**application récursive** d'une même permission à des fichiers et des répertoires. Le cinquième est de **faire tourner un service en root** par commodité. Le dernier est d'**oublier que l'ajout à un groupe** ne vaut qu'à la connexion suivante.

## Côté frontend

Le développeur frontend croise ces notions plus souvent qu'il n'y paraît. L'erreur `EACCES` lors d'une installation globale de paquets vient d'un répertoire système appartenant à root ; la réponse n'est pas `sudo`, qui sème des fichiers appartenant à root, mais un gestionnaire de versions de Node installé dans le répertoire de l'utilisateur, ou un préfixe d'installation personnel. Un script de construction ou un crochet Git qui refuse de s'exécuter a souvent perdu son droit x lors d'une copie ou d'un passage par un système de fichiers qui ne le conserve pas ; Git mémorise d'ailleurs ce bit et peut le restaurer.

Le modèle de droits éclaire aussi une règle de conception déjà vue dans la partie consacrée à la sécurité. Masquer un bouton dans l'interface quand l'utilisateur n'a pas le droit d'agir est une commodité, comparable à un répertoire sans droit r dont on devine pourtant les noms : la vraie vérification se fait côté serveur, comme le noyau vérifie chaque accès au fichier. Enfin, les fichiers servis par un serveur web statique doivent être lisibles par le compte de ce serveur, mais rien de plus : un fichier de configuration ou de variables d'environnement placé par erreur dans le répertoire public est servi à quiconque le demande, quelles que soient ses permissions sur la machine.

```javascript
// la vérification côté interface n'est qu'une commodité
{peut("commande:annuler") && (
  <Bouton onClick={annuler}>Annuler la commande</Bouton>
)}
// le serveur revérifie le droit à chaque appel
```

<aside class="key-takeaways">

Sous Unix, presque tout est fichier ; un nom pointe vers un inode qui porte le contenu et les métadonnées, d'où les liens durs et symboliques. Utilisateurs et groupes sont des numéros, UID et GID ; root, d'UID 0, contourne les permissions, et chaque service mérite son propre compte. Les permissions forment trois triplets rwx pour le propriétaire, le groupe et les autres, codés en octal ; sur un répertoire, x permet de traverser et w de créer ou supprimer. `chmod 777` ne corrige rien : on cherche qui a besoin de quel accès, puis on ajuste propriétaire, groupe ou droit précis. Le masque fixe les droits des nouveaux fichiers ; setuid, setgid et le sticky bit ont des usages précis. Un processus agit avec l'UID de son compte, que l'on choisit le moins privilégié possible, avec `sudo`, les capacités ou les ACL pour les besoins ciblés. Dans un conteneur, seul l'UID numérique compte, y compris sur les volumes montés.

</aside>
