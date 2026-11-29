---
numero: 89
titre: "Git en profondeur"
objectif: "Objets, commits, rebase vs merge, et se sortir de n'importe quelle situation."
partie: "IX"
---

Git est l'outil que tout développeur utilise chaque jour, souvent avec une douzaine de commandes apprises par cœur et une certaine appréhension dès qu'un rebase tourne mal. Cette appréhension vient presque toujours d'un modèle mental flou. Or le modèle de Git est petit : quelques types d'objets immuables, un graphe de commits et des références qui pointent dans ce graphe. Ce chapitre décrit ce modèle, en déduit le comportement de la fusion et du rebase, puis montre comment se sortir des situations qui semblent désespérées, avant de revenir sur les distants, la recherche dans l'historique et l'hygiène d'un dépôt d'équipe.

## Un magasin d'objets adressés par leur contenu

Au cœur de Git se trouve une base de données clé-valeur rangée dans le répertoire `.git/objects`. Chaque objet y est stocké sous une clé égale à l'**empreinte** de son contenu : historiquement un SHA-1 de 40 caractères hexadécimaux, et SHA-256 pour les dépôts créés dans ce format plus récent. Deux contenus identiques ont la même empreinte et ne sont stockés qu'une fois ; un contenu modifié, même d'un octet, produit une autre empreinte. C'est le même principe que le nommage des fichiers par empreinte des bundlers ou que les couches d'image du chapitre 82.

Il existe quatre types d'objets. Le **blob** contient le contenu brut d'un fichier, sans son nom ni ses droits. L'**arbre** (tree) représente un répertoire : une liste d'entrées associant un nom, un mode (fichier normal, exécutable, lien symbolique, sous-répertoire) et l'empreinte d'un blob ou d'un autre arbre. Le **commit** pointe vers l'arbre racine du projet et contient l'empreinte de son ou ses parents, l'auteur, le validateur, les dates et le message. L'**étiquette annotée** (tag) pointe vers un commit et ajoute un nom, un message, un auteur et éventuellement une signature.

```bash
$ git cat-file -p HEAD
tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904
parent 9f2c1e7a3d...
author Alice <alice@exemple.test> 1731900000 +0100
committer Alice <alice@exemple.test> 1731900000 +0100

Ajoute la pagination des commandes
$ git cat-file -p 4b825dc
100644 blob a1b2c3...    package.json
040000 tree d4e5f6...    src
```

La commande `git cat-file -p` affiche n'importe quel objet : c'est le meilleur moyen de vérifier que le modèle décrit ici n'est pas une abstraction pédagogique, mais ce que Git stocke réellement. Pour économiser l'espace, Git regroupe régulièrement les objets dans des fichiers compressés où les versions proches sont stockées sous forme de différences ; mais cette compression est un détail de stockage, invisible dans le modèle.

## Le commit est un instantané

Un commit ne contient pas une différence : il désigne un **instantané complet** du projet, à travers son arbre racine. Comme les fichiers inchangés gardent la même empreinte, l'instantané suivant réutilise les mêmes blobs et les mêmes sous-arbres ; seuls les objets modifiés sont nouveaux. C'est exactement le partage structurel des données immuables du chapitre 65 : chaque version paraît complète, mais ne coûte que ce qui a changé. Les différences affichées par `git diff` ou `git show` sont calculées à la demande en comparant deux arbres.

Chaque commit référence son ou ses parents par leur empreinte, et cette empreinte dépend elle-même du contenu, parents compris. Les commits forment donc un **graphe orienté acyclique** dont l'intégrité est garantie par construction : modifier un ancien commit changerait son empreinte, donc celle de tous ses descendants. On ne modifie jamais un commit ; on en crée de nouveaux. Un commit ordinaire a un parent, le premier commit n'en a aucun, et un **commit de fusion** en a deux ou plus.

## Branches, HEAD et références

Une **branche** n'est qu'une référence mobile : un petit fichier qui contient l'empreinte d'un commit. Créer une branche coûte donc quelques octets, et « être sur une branche » signifie simplement que le prochain commit fera avancer cette référence. **HEAD** désigne la position courante : en temps normal, c'est une référence symbolique vers une branche (`ref: refs/heads/main`). Quand HEAD pointe directement sur un commit, après un `git switch --detach` ou au milieu d'un rebase, on parle de **HEAD détaché** : on peut travailler, mais les nouveaux commits ne sont rattachés à aucune branche et deviennent difficiles à retrouver si l'on change de position sans créer de branche.

Les **étiquettes** marquent un commit de façon fixe, typiquement une version publiée. Une étiquette légère est une simple référence ; une étiquette annotée est un objet à part entière, qui peut être signé. Contrairement à une branche, une étiquette ne doit pas bouger : la déplacer après publication revient à changer silencieusement ce que désigne un nom, avec les mêmes risques que l'étiquette mobile d'une image de conteneur (chapitre 82). Enfin, les **branches de suivi** comme `origin/main` mémorisent la dernière position connue des branches d'un dépôt distant ; elles ne bougent qu'au moment d'un `git fetch`.

## Les trois zones

Git distingue trois emplacements. Le **répertoire de travail** contient les fichiers tels qu'on les édite. L'**index**, ou zone de préparation, contient l'instantané du prochain commit en cours de construction. Le **dépôt** contient les commits. `git add` copie l'état d'un fichier vers l'index ; `git commit` transforme l'index en arbre et crée un commit. Cette étape intermédiaire permet de composer un commit précis : `git add -p` sélectionne des portions d'un fichier, ce qui aide à séparer une correction et une refactorisation faites en même temps.

```bash
$ git diff             # travail comparé à l'index
$ git diff --staged    # index comparé au dernier commit
$ git restore fichier  # annule les modifs non indexées
$ git restore --staged fichier   # retire de l'index
$ git switch -c correctif        # crée une branche et y va
```

Les commandes `git switch` et `git restore` ont été introduites pour séparer les deux rôles historiquement mêlés dans `git checkout` : changer de branche d'un côté, restaurer des fichiers de l'autre. Elles réduisent les erreurs de manipulation, en particulier l'écrasement accidentel de modifications locales.

## La fusion

Fusionner une branche consiste à créer un état qui combine les modifications des deux côtés. Deux cas se présentent. Si la branche courante n'a pas avancé depuis la création de l'autre, la fusion se fait en **avance rapide** (fast-forward) : la référence est simplement déplacée vers le commit le plus récent, sans nouveau commit. Sinon, Git effectue une **fusion à trois voies** : il cherche l'**ancêtre commun** le plus récent des deux branches, calcule ce que chaque côté a changé par rapport à lui, et combine ces changements dans un commit de fusion à deux parents.

```javascript
            C───D  fonctionnalite
           /     \
  A───B───E───F───M  main        M a deux parents : F et D
          ancêtre commun : B
```

Quand les deux côtés ont modifié les mêmes lignes, Git ne peut pas décider seul : c'est un **conflit**. Il marque les zones concernées dans le fichier avec les marqueurs `<<<<<<<`, `=======` et `>>>>>>>`, et attend une résolution manuelle suivie d'un `git add` et d'un `git commit`. Le réglage `merge.conflictStyle` à la valeur `zdiff3` affiche aussi la version de l'ancêtre commun entre les deux côtés, ce qui rend la plupart des conflits beaucoup plus lisibles : on voit ce que chacun a changé, et pas seulement le résultat. L'option `--no-ff` force un commit de fusion même quand l'avance rapide est possible, pour conserver dans l'historique la trace du regroupement d'une fonctionnalité.

## Le rebase

Le **rebase** obtient un autre résultat : au lieu de relier deux lignes par un commit de fusion, il rejoue les commits de la branche courante, un par un, au-dessus d'une nouvelle base. Comme un commit est immuable et que son empreinte dépend de son parent, rejouer un commit crée un **nouveau commit**, avec le même message et les mêmes modifications, mais une autre empreinte.

```javascript
avant :        C───D  fonctionnalite
              /
     A───B───E───F  main

après git rebase main :
                     C'───D'  fonctionnalite
                    /
     A───B───E───F  main       C et D restent, orphelins
```

L'historique obtenu est linéaire, comme si la fonctionnalité avait été commencée après F. Les conflits se résolvent commit par commit, puis `git rebase --continue` passe au suivant ; `git rebase --abort` revient à l'état initial. Le réglage `rerere` mémorise la résolution d'un conflit et la réapplique s'il se représente, ce qui évite de résoudre plusieurs fois le même conflit lors de rebases successifs.

La conséquence pratique tient en une **règle d'or** : on ne rebase pas des commits que d'autres ont déjà récupérés. Pour eux, les anciens commits C et D existent toujours ; les nouveaux C' et D' sont des commits différents qui contiennent les mêmes modifications, et la prochaine fusion produira des doublons et des conflits incompréhensibles. Sur sa propre branche de travail, en revanche, le rebase est sans danger, à condition de pousser ensuite avec `git push --force-with-lease`, qui refuse d'écraser le distant si quelqu'un y a ajouté des commits entre-temps, contrairement à `--force` qui écrase sans vérifier.

## Fusion ou rebase : choisir

Les deux approches produisent le même contenu final ; elles diffèrent par l'historique. La fusion conserve fidèlement ce qui s'est passé, y compris les branches parallèles, au prix d'un graphe plus touffu. Le rebase produit un historique linéaire, plus facile à lire et à parcourir avec `git bisect`, au prix d'une réécriture. Une troisième voie, très répandue sur les plateformes de revue, est la **fusion avec écrasement** (squash and merge) : tous les commits de la demande de fusion sont réduits à un seul commit sur la branche principale. L'historique principal devient une suite de changements complets et relus, mais le détail des étapes disparaît.

Le choix relève d'une convention d'équipe, inscrite dans la configuration de la **branche protégée** (chapitre 86) : interdiction de pousser directement, demande de fusion obligatoire, vérifications de la CI, méthode de fusion imposée. Une équipe qui pratique le **développement sur tronc** avec des branches de courte durée et une **file de fusion** obtient naturellement un historique quasi linéaire : la file reconstruit chaque demande au-dessus de la branche principale à jour et ne fusionne que si la CI passe sur ce résultat combiné, ce qui évite qu'une branche principale verte devienne rouge après deux fusions compatibles séparément mais incompatibles ensemble.

## Réécrire son historique local

Avant de partager une branche, il est courant de la nettoyer. `git commit --amend` remplace le dernier commit par un nouveau, avec l'index courant et éventuellement un nouveau message. Le **rebase interactif** (`git rebase -i`) ouvre la liste des commits à rejouer et permet, pour chacun, de le garder (`pick`), de changer son message (`reword`), de le fusionner avec le précédent (`squash` ou `fixup`), de s'arrêter pour le modifier (`edit`), de le supprimer (`drop`) ou de changer l'ordre des lignes.

```bash
$ git commit --fixup=a1b2c3d     # correctif destiné à a1b2c3d
$ git rebase -i --autosquash main
pick   a1b2c3d Ajoute le filtre par statut
fixup  f00ba12 fixup! Ajoute le filtre par statut
pick   9e8d7c6 Ajoute les tests du filtre
```

La combinaison de `--fixup` et `--autosquash` est particulièrement utile pendant une revue : chaque correction demandée devient un petit commit rattaché au commit qu'elle corrige, puis le rebase les range automatiquement à la bonne place avant la fusion.

## Se sortir de n'importe quelle situation

La propriété qui rend Git rassurant est qu'un commit créé n'est presque jamais perdu. Le **reflog** enregistre chaque déplacement de HEAD et des branches locales : commit, rebase, reset, changement de branche. Même après un rebase raté ou un reset brutal, les anciens commits restent dans le magasin d'objets et le reflog permet de les retrouver, en général pendant 90 jours avant que le ramasse-miettes de Git ne nettoie les objets inaccessibles.

```bash
$ git reflog
3c4d5e6 HEAD@{0}: rebase (finish): returning to main
8f9a0b1 HEAD@{1}: rebase (pick): Ajoute les tests
a1b2c3d HEAD@{5}: commit: Ajoute le filtre par statut
$ git branch sauvetage a1b2c3d   # récupère l'état d'avant
```

La commande `git reset` déplace la branche courante vers un autre commit, avec trois niveaux. `--soft` déplace seulement la référence : les modifications des commits « retirés » restent dans l'index, prêtes à être recommitées autrement. `--mixed`, le comportement par défaut, vide aussi l'index mais garde les fichiers modifiés. `--hard` remet aussi le répertoire de travail à l'état du commit cible et détruit les modifications non commitées, les seules que le reflog ne peut pas rendre.

Pour un historique déjà partagé, on n'efface pas : `git revert` crée un nouveau commit qui applique l'inverse d'un commit précédent. L'historique reste vrai, personne n'a à réécrire sa copie, et c'est la méthode de retour en arrière qu'utilisent les approches pilotées par Git comme le GitOps du chapitre 91. Le tableau suivant résume les cas les plus fréquents.

```javascript
Situation                         Remède
dernier message à corriger        git commit --amend
commit fait sur la mauvaise       git branch bonne ; puis
  branche (non poussé)              git reset --hard HEAD~1
commit poussé à annuler           git revert <empreinte>
rebase ou reset raté              git reflog puis git reset
branche supprimée par erreur      git reflog puis git branch
travail en cours à mettre         git stash push -m "wip"
  de côté                           puis git stash pop
fichier modifié à rétablir        git restore fichier
```

La remise de côté (`git stash`) mérite une remarque : elle est pratique pour quelques minutes, mais les entrées accumulées s'oublient vite. Pour un travail qui doit durer, un commit temporaire sur une branche est plus sûr et plus visible.

## Chercher dans l'historique

L'historique n'est pas seulement une archive ; c'est un outil d'enquête. `git log --oneline --graph --all` affiche le graphe de toutes les branches. `git blame` indique, pour chaque ligne d'un fichier, le dernier commit qui l'a modifiée, et `git log -S texte` retrouve les commits qui ont ajouté ou retiré une chaîne donnée, même si elle a disparu depuis. Le plus puissant est `git bisect`, qui cherche par dichotomie le commit ayant introduit une régression : on indique un commit correct et un commit fautif, Git en propose un au milieu, on le teste, et ainsi de suite. Sur mille commits, une dizaine d'étapes suffisent.

```bash
$ git bisect start
$ git bisect bad HEAD
$ git bisect good v2.3.0
$ git bisect run npm test -- --run filtre
...
f00ba12 is the first bad commit
$ git bisect reset
```

Avec `git bisect run`, Git automatise la recherche à partir du code de retour d'une commande (chapitre 77) : 0 signifie correct, une autre valeur signifie fautif. Cette recherche suppose que chaque commit de la branche principale soit construisible et testable, ce qui est un argument de plus pour des commits atomiques et pour une branche principale toujours verte.

## Les dépôts distants

Un dépôt distant n'est qu'un autre dépôt Git avec lequel on échange des objets. `git fetch` télécharge les objets manquants et met à jour les branches de suivi, sans toucher aux branches locales ni aux fichiers. `git pull` enchaîne un fetch et une fusion de la branche de suivi dans la branche courante ; avec `git pull --rebase` ou le réglage `pull.rebase`, il rebase les commits locaux au-dessus du distant, ce qui évite les commits de fusion parasites du type « Merge branch main of origin ». `git push` envoie les commits locaux et déplace la branche distante, à condition que ce déplacement soit une avance rapide ; sinon, il est refusé, et c'est une protection, pas un obstacle.

Pour de très gros dépôts, Git propose des clones allégés : le **clone partiel** (`--filter=blob:none`) ne télécharge les contenus de fichiers qu'à la demande, le **clone superficiel** (`--depth`) limite l'historique, et l'**extraction clairsemée** (sparse checkout) ne place dans le répertoire de travail qu'une partie de l'arborescence. Ces techniques prennent tout leur sens dans un monorepo, sujet du chapitre 90, et dans les pipelines de CI qui n'ont besoin que du dernier état.

## Ce que Git conserve et ce qu'il ignore

Git suit le contenu des fichiers et un mode réduit : fichier normal, exécutable ou lien symbolique. Le **bit d'exécution** est donc conservé, ce qui explique qu'un script rendu exécutable avec `chmod +x` apparaisse comme modifié (chapitre 76) ; les autres permissions, le propriétaire et les dates ne le sont pas. Un répertoire vide n'existe pas pour Git, puisqu'un arbre ne contient que des fichiers ; d'où la convention d'y placer un fichier vide.

Les **fins de ligne** posent un problème classique entre systèmes : les fichiers en CRLF d'un poste et en LF d'un autre produisent des différences sur toutes les lignes. Le fichier `.gitattributes`, versionné, fixe la règle pour tout le dépôt (`* text=auto eol=lf`), plutôt que de dépendre du réglage de chaque poste. Les **fichiers volumineux**, comme les vidéos ou les jeux de données, alourdissent tous les clones pour toujours, puisque chaque version reste dans l'historique ; une extension comme Git LFS les remplace par des pointeurs et les stocke à part.

Enfin, un **secret commité** reste dans l'historique même après sa suppression dans un commit suivant. Réécrire l'historique avec un outil comme `git filter-repo` ne suffit pas, car des copies existent déjà sur les postes, les plateformes et les caches : la seule réponse fiable est de **révoquer et remplacer** le secret immédiatement (chapitre 34), puis de nettoyer si nécessaire. Un analyseur de secrets en crochet de pré-commit et dans la CI évite la plupart de ces accidents.

## Intégrité et hygiène

Un historique utile se construit par des **commits atomiques** : un changement cohérent par commit, construisible et testable, avec un message qui explique le pourquoi plutôt que le quoi, que le diff montre déjà. Une première ligne courte, à l'impératif ou à l'indicatif selon la convention de l'équipe, suivie d'un paragraphe si nécessaire, rend `git log --oneline` lisible. Certaines équipes adoptent des préfixes normalisés comme `feat:` ou `fix:`, ce qui permet de générer automatiquement les notes de version.

L'empreinte d'un commit garantit l'intégrité du contenu, pas l'identité de l'auteur, que n'importe qui peut déclarer. La **signature des commits** et des étiquettes, par une clé GPG ou SSH, prouve qui les a créés ; les plateformes affichent alors un badge de vérification et peuvent l'exiger sur la branche protégée. Cette même propriété explique l'épinglage des actions de CI par **empreinte de commit** plutôt que par étiquette (chapitre 86) : une étiquette peut être déplacée vers un code malveillant, une empreinte désigne un contenu unique et vérifiable. Enfin, les **crochets** (hooks) exécutent des scripts à certains moments, avant un commit ou avant un push ; ils sont pratiques pour un formatage rapide, mais restent contournables par `--no-verify` et ne remplacent pas les vérifications de la CI.

## Pièges courants

Le premier piège est de **rebaser une branche partagée**, ce qui duplique les commits chez les autres. Le deuxième est d'utiliser `git push --force` au lieu de `--force-with-lease`, au risque d'écraser le travail d'un collègue. Le troisième est le `git reset --hard` lancé avec des modifications non commitées, les seules irrécupérables. Le quatrième est de travailler longtemps en **HEAD détaché** sans créer de branche. Le cinquième est la **branche de longue durée**, qui accumule des conflits de plus en plus coûteux. Le sixième est le **commit fourre-tout** qui mélange correction, formatage et refactorisation, rendant la revue, le revert et le bisect difficiles. Le septième est de croire qu'un secret supprimé dans un nouveau commit a disparu. Le dernier est de régler les fins de ligne poste par poste au lieu de les fixer dans le dépôt.

## Côté frontend

Dans un projet frontend, le conflit le plus fréquent porte sur le **fichier de verrouillage** des dépendances (`package-lock.json` ou `pnpm-lock.yaml`). Le résoudre à la main est une mauvaise idée : on garde la version de la branche cible, on réapplique les changements de `package.json`, puis on régénère le fichier avec le gestionnaire de paquets, avant de vérifier que l'installation reproductible (`npm ci`) passe. Les **crochets de pré-commit** sont souvent installés par un outil du projet qui lance le formatage et le linter sur les seuls fichiers indexés : une seconde de vérification locale qui évite un aller-retour avec la CI.

`git bisect run` s'applique très bien aux régressions d'interface : un test de composant ou un test de bout en bout ciblé sert de juge, et Git trouve seul le commit fautif parmi des centaines. Le modèle de Git rappelle aussi des notions familières : l'historique de commits immuables ressemble à la suite d'états d'un magasin Redux avec son débogage par voyage dans le temps, le rebase ressemble à rejouer des actions sur un nouvel état initial, et le partage des objets inchangés est le partage structurel d'Immer. Enfin, les éditeurs affichent `git blame` en ligne : avant de « nettoyer » un code étrange, lire le commit qui l'a introduit révèle souvent le bogue qu'il corrigeait.

<aside class="retenir">

Git est un magasin d'objets immuables adressés par l'empreinte de leur contenu : blobs, arbres, commits et étiquettes annotées. Un commit désigne un instantané complet et ses parents, ce qui forme un graphe acyclique dont l'intégrité est garantie par construction ; les branches et HEAD ne sont que des références mobiles dans ce graphe. Le répertoire de travail, l'index et le dépôt sont trois zones distinctes. La fusion combine deux lignes à partir de leur ancêtre commun, par avance rapide ou par commit de fusion ; le rebase rejoue des commits sur une nouvelle base en créant de nouveaux commits, d'où la règle de ne jamais rebaser des commits partagés et de pousser avec `--force-with-lease`. Le choix entre fusion, rebase et écrasement est une convention d'équipe portée par la branche protégée et la file de fusion. Le reflog permet de retrouver presque tout ; `reset` déplace une branche avec trois niveaux, `revert` annule sans réécrire un historique partagé. `bisect`, `blame` et `log -S` font de l'historique un outil d'enquête. Git conserve le bit d'exécution mais pas les répertoires vides ; un secret commité doit être révoqué. Commits atomiques, messages explicatifs, signatures et épinglage par empreinte rendent l'historique utile et fiable.

</aside>
