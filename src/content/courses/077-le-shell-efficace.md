---
number: 77
title: "Le shell efficace"
goal: "Pipes, redirections, grep, awk, jq : combiner les outils pour gagner du temps."
part: "VIII"
---

Le shell est l'interface la plus ancienne et la plus durable d'Unix. Sur un serveur, dans un conteneur ou dans un pipeline d'intégration continue, c'est souvent la seule disponible. Sa force ne vient pas d'une commande en particulier, mais d'un principe : de petits outils qui font chacun une chose, et que l'on combine en faisant couler la sortie de l'un dans l'entrée du suivant. Ce chapitre présente les mécanismes de cette combinaison (flux standard, redirections, tubes, codes de retour), les outils de texte les plus utiles (grep, sort, uniq, awk, sed) et jq pour le JSON, puis les règles qui rendent un script fiable. L'objectif n'est pas de tout retenir, mais de savoir assembler en une ligne ce qui prendrait sinon un petit programme.

## Flux standard et redirections

Le chapitre 74 a présenté les descripteurs de fichiers. Tout processus en reçoit trois à sa naissance : l'**entrée standard** (0), la **sortie standard** (1) et la **sortie d'erreur** (2). Par défaut, les trois sont reliés au terminal. Un programme bien conçu écrit ses résultats sur la sortie standard et ses messages d'erreur ou de progression sur la sortie d'erreur, ce qui permet de les séparer.

Les **redirections** rebranchent ces descripteurs avant que la commande ne démarre.

```bash
$ commande > sortie.txt        # sortie standard vers un fichier
$ commande >> journal.txt      # en ajoutant à la fin
$ commande 2> erreurs.txt      # sortie d'erreur seule
$ commande > tout.txt 2>&1     # les deux dans le même fichier
$ commande < entree.txt        # entrée standard depuis un fichier
$ commande 2> /dev/null        # jeter les erreurs
```

La forme `2>&1` signifie « brancher le descripteur 2 au même endroit que le descripteur 1 ». L'ordre compte : dans `> tout.txt 2>&1`, la sortie standard est d'abord dirigée vers le fichier, puis la sortie d'erreur la rejoint ; dans `2>&1 > tout.txt`, la sortie d'erreur est branchée sur l'ancienne destination de la sortie standard, le terminal, avant que celle-ci ne soit redirigée. Le fichier spécial `/dev/null` absorbe tout ce qu'on y écrit. Enfin, la redirection est faite par le shell, avec les droits de l'utilisateur : `sudo commande > /etc/fichier` échoue, car c'est le shell non privilégié qui ouvre le fichier ; on écrit plutôt `commande | sudo tee /etc/fichier`.

## Le tube

Le **tube** (pipe), noté `|`, relie la sortie standard d'une commande à l'entrée standard de la suivante. Chaque commande de la chaîne est un processus distinct, et toutes s'exécutent en même temps : les données circulent au fil de l'eau, par petits morceaux, dans un tampon du noyau. Un tube peut ainsi traiter un fichier de plusieurs gigaoctets avec très peu de mémoire, et la première ligne de résultat peut apparaître avant que la lecture du fichier ne soit terminée.

```bash
$ journalctl -u commandes --since today | grep ERROR | wc -l
```

Ce fonctionnement en flux a une conséquence utile : quand une commande en fin de chaîne s'arrête, par exemple `head` après dix lignes, les commandes en amont reçoivent un signal à leur prochaine écriture et s'arrêtent à leur tour, sans lire le reste. La philosophie d'Unix tient en une phrase : écrire des programmes qui font une seule chose et la font bien, qui collaborent, et qui traitent des flux de texte, l'interface universelle.

L'analogie avec le code est directe. Une chaîne de commandes reliées par des tubes ressemble à une chaîne de `filter`, `map` et `reduce` sur un tableau, ou à la composition de fonctions (`pipe`) du chapitre 65 : chaque étape transforme les données sans connaître les autres. La différence est que le tube traite un flux paresseux, comme un itérateur, et non un tableau entièrement chargé.

## Codes de retour et enchaînements

Chaque commande renvoie un code de retour, 0 en cas de succès (chapitre 74). Le shell l'expose dans la variable `$?` et s'en sert pour enchaîner les commandes.

```bash
$ npm test && npm run build   # build si les tests passent
$ ping -c1 base || echo "base injoignable"
$ cd /srv/app; ls             # enchaîne dans tous les cas
```

Le code de retour d'un tube est, par défaut, celui de sa **dernière** commande. Dans `curl $URL | jq .`, si `curl` échoue mais que `jq` réussit sur une entrée vide, la chaîne entière passe pour un succès. L'option `pipefail` corrige ce comportement : le tube échoue si l'une de ses commandes échoue. Elle fait partie de l'en-tête recommandé pour les scripts, présenté plus loin.

## Chercher : find et grep

La commande `find` parcourt une arborescence et sélectionne des fichiers selon leur nom, leur type, leur taille, leur date ou leurs permissions. `grep` cherche des lignes correspondant à un motif dans des fichiers ou dans un flux.

```bash
$ find /var/log -name '*.log' -mtime +7 -size +100M
$ find . -type f -perm -o+w     # modifiables par tous
$ grep -rn 'TODO' src/                # récursif, avec numéros
$ grep -i 'timeout' app.log | grep -v 'health'
$ grep -E 'HTTP/1.1" (5[0-9]{2})' acces.log
$ grep -c ERROR app.log               # compter les lignes
$ grep -l 'password' -r config/       # lister les fichiers
```

Les options les plus utiles de `grep` sont `-i` pour ignorer la casse, `-v` pour inverser la sélection, `-r` pour chercher récursivement, `-n` pour afficher les numéros de ligne, `-E` pour les expressions régulières étendues, `-o` pour n'afficher que la partie trouvée, `-c` pour compter et `-l` pour lister les fichiers. L'option `-A 3` ou `-B 3` affiche aussi les lignes qui suivent ou précèdent, très utile pour voir la trace d'une exception. Des outils plus récents comme `rg` (ripgrep) offrent la même chose, plus vite et en respectant les fichiers ignorés par Git.

## Trier, compter, découper

Une poignée de commandes transforment un flux de lignes en statistiques.

- `sort` trie les lignes, `-n` numériquement, `-r` en ordre inverse, `-k2` selon la deuxième colonne, `-u` en supprimant les doublons.
- `uniq` fusionne les lignes identiques **consécutives**, d'où la nécessité de trier avant ; `uniq -c` les compte.
- `wc -l` compte les lignes, `head` et `tail` gardent les premières ou les dernières, et `tail -f` suit un fichier qui grandit, comme un journal en direct.
- `cut` extrait des colonnes selon un séparateur, `tr` remplace ou supprime des caractères.

La combinaison `sort | uniq -c | sort -rn | head` est l'un des idiomes les plus utiles du shell : elle donne le classement des valeurs les plus fréquentes d'un flux, qu'il s'agisse d'adresses IP, de codes d'erreur ou d'URL.

```bash
$ cut -d' ' -f1 acces.log | sort | uniq -c | sort -rn | head -3
   8412 203.0.113.7
   1290 198.51.100.23
    877 192.0.2.44
```

## awk et sed

Quand `cut` ne suffit plus, **awk** prend le relais. C'est un petit langage orienté colonnes : pour chaque ligne, il découpe les champs (`$1`, `$2`, ..., `$NF` pour le dernier), applique des conditions et des actions, et peut cumuler des valeurs jusqu'à la fin du flux.

```bash
# afficher URL et durée des requêtes de plus d'une seconde
$ awk '$NF > 1.0 { print $7, $NF }' acces.log

# somme des octets envoyés par code de statut
$ awk '{ total[$9] += $10 }
       END { for (c in total) print c, total[c] }' acces.log
```

**sed** est un éditeur de flux : il applique des transformations ligne par ligne, la plus courante étant la substitution `s/motif/remplacement/g`. Avec l'option `-i`, il modifie un fichier sur place, ce qui mérite une sauvegarde préalable ou un passage en revue avec Git.

```bash
$ sed 's/localhost:5432/base:5432/g' config.yml > config.prod.yml
$ sed -n '120,140p' app.log     # lignes 120 à 140
```

## jq pour le JSON

Les API et de plus en plus de journaux produisent du JSON, que les outils ligne par ligne traitent mal. **jq** est l'équivalent de `sed` et `awk` pour le JSON : il lit un flux de documents, applique un filtre et produit du JSON ou du texte.

```bash
$ curl -s $API/commandes | jq '.donnees[0]'
$ jq -r '.donnees[] | select(.statut == "ECHEC") | .id' rep.json
$ jq '[.donnees[] | .montant] | add' rep.json
$ jq -c '{id, client: .client.nom}' rep.json
$ jq '.dependencies | keys' package.json
```

Le point `.` désigne le document courant, `.donnees[]` déplie un tableau en une suite d'éléments, `|` enchaîne les filtres comme le tube du shell, `select` filtre, et les accolades construisent un nouvel objet. L'option `-r` produit du texte brut, sans guillemets, prêt à être repris par d'autres commandes ; `-c` produit un objet par ligne. Pour des journaux au format JSON, une ligne par événement, `jq` remplace avantageusement `grep` : `jq -c 'select(.niveau == "error")'` filtre sur un champ précis plutôt que sur un texte qui pourrait apparaître ailleurs.

## Variables, substitution et guillemets

Le shell remplace `$VAR` par la valeur de la variable, et `$(commande)` par la sortie de la commande : c'est la **substitution de commande**. Ces remplacements se combinent avec une règle qui cause une grande partie des bogues de scripts : sans guillemets, le résultat est découpé sur les espaces et les caractères génériques comme `*` sont développés.

```bash
FICHIER="rapport final.pdf"
rm $FICHIER     # supprime « rapport » et « final.pdf »
rm "$FICHIER"      # supprime le bon fichier

VERSION=$(git describe --tags)
echo "Déploiement de la version $VERSION"
echo 'Pas de remplacement ici : $VERSION'
```

La règle est simple : **entourer de guillemets doubles** toute variable et toute substitution, sauf raison précise. Les guillemets simples empêchent tout remplacement ; on les utilise pour les motifs de `grep`, les programmes `awk` et les filtres `jq`, où le `$` ne doit pas être interprété par le shell.

## xargs et les boucles

Certaines commandes n'acceptent pas leurs arguments sur l'entrée standard. `xargs` lit des éléments sur son entrée et les transmet comme arguments à une commande, en plusieurs lots si nécessaire. Pour les noms de fichiers, qui peuvent contenir des espaces, on sépare les éléments par le caractère nul avec `-print0` et `-0`.

```bash
$ find . -name '*.tmp' -print0 | xargs -0 rm -f
$ cat ids.txt | xargs -n1 -P4 ./retraiter.sh   # 4 en parallèle

$ while read -r id; do
>   curl -s "$API/commandes/$id" | jq -r .statut
> done < ids.txt
```

L'option `-P` de `xargs` lance plusieurs exécutions en parallèle, ce qui accélère un traitement lié aux entrées-sorties (chapitre 74). La boucle `while read -r` lit un fichier ligne par ligne de façon sûre, là où `for x in $(cat fichier)` découpe sur les espaces.

## Écrire un script robuste

Un script de quelques lignes devient vite un outil dont dépend un déploiement. Quelques règles le rendent fiable.

```bash
#!/usr/bin/env bash
set -euo pipefail

CIBLE="${1:?usage : $0 <répertoire>}"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT     # nettoyage même en cas d'erreur

tar czf "$TMP/archive.tgz" -C "$CIBLE" .
mv "$TMP/archive.tgz" "/sauvegardes/$(date +%F).tgz"
```

L'en-tête `set -euo pipefail` arrête le script à la première commande en échec (`-e`), refuse les variables non définies au lieu de les remplacer par une chaîne vide (`-u`), et fait échouer un tube dont une étape échoue (`pipefail`). La forme `${1:?message}` impose un argument. La commande `trap` garantit le nettoyage à la sortie, comme un bloc `finally`. On vise aussi l'**idempotence** : un script relancé après une interruption doit pouvoir reprendre sans dégât, par exemple avec `mkdir -p` plutôt que `mkdir`. Enfin, l'outil d'analyse **ShellCheck** détecte la plupart des erreurs classiques, guillemets oubliés en tête ; il a sa place dans un pipeline d'intégration continue. Au-delà d'une centaine de lignes ou de structures de données complexes, un langage de programmation devient plus lisible que le shell.

## Une analyse pas à pas

Un service renvoie des erreurs depuis une heure, et il faut savoir lesquelles et pour qui. On construit la commande progressivement, en regardant le résultat à chaque étape, comme on testerait une expression dans une console.

```bash
$ grep '" 50[0-9] ' acces.log | head -2      # 1. voir la forme
$ grep '" 50[0-9] ' acces.log | awk '{print $7}' \
    | cut -d'?' -f1 | sort | uniq -c | sort -rn | head
    412 /api/commandes/export
     37 /api/paiements
$ grep '/api/commandes/export' acces.log \
    | awk '{print $1}' | sort | uniq -c | sort -rn | head -3
```

En trois commandes, on sait que les erreurs viennent presque toutes d'un même point d'accès, et l'on voit si elles proviennent d'un seul client. Cette démarche incrémentale, une étape à la fois, est la clé : chaque tube ajouté se vérifie avant le suivant, et l'historique du shell (rappel avec la flèche haut, recherche avec Ctrl+R) permet de raffiner sans retaper.

## Pièges courants

Le premier piège est l'**oubli des guillemets** autour des variables, qui casse tout dès qu'un nom contient une espace. Le deuxième, plus grave, est une commande destructrice construite sur une variable vide : `rm -rf "$DOSSIER/"` devient `rm -rf /` si la variable n'est pas définie, ce que `set -u` empêche. Le troisième est d'**analyser la sortie de `ls`**, pensée pour l'œil humain, au lieu d'utiliser `find` ou les motifs du shell. Le quatrième est d'**oublier `pipefail`**, ce qui laisse passer l'échec d'une étape intermédiaire. Le cinquième est de ne pas **trier avant `uniq`**, ce qui donne des comptes faux. Le dernier est d'utiliser `sed -i` sans filet sur un fichier important.

## Côté frontend

Les scripts de `package.json` sont des commandes shell, exécutées par `sh` sous Linux et macOS, et par un autre interpréteur sous Windows : les redirections, `&&` et les variables d'environnement s'y comportent différemment selon la plateforme, d'où les petits utilitaires qui assurent la portabilité. Un script de construction qui enchaîne avec `&&` s'arrête à la première erreur ; un pipeline d'intégration continue repose de la même façon sur les codes de retour, et une commande de test qui renvoie 0 malgré des échecs laisse passer une régression.

Le shell est aussi un outil d'enquête rapide sur un projet frontend. Trouver les fichiers qui importent encore un module obsolète, compter les usages d'un composant, lister les dépendances d'un paquet ou repérer les fichiers les plus souvent modifiés tiennent chacun en une ligne.

```bash
$ grep -rl "from 'moment'" src/ | wc -l
$ grep -rho '<Bouton[A-Z][a-zA-Z]*' src/ | sort | uniq -c
$ jq -r '.dependencies | to_entries[] | "\(.key) \(.value)"' \
    package.json
$ git log --since=3.months --name-only --format= \
    | sort | uniq -c | sort -rn | head
```

La dernière commande donne les fichiers les plus modifiés depuis trois mois : souvent les plus fragiles, et les premiers candidats à un découpage. Et la ressemblance entre une chaîne de tubes et une chaîne de `filter`, `map` et `reduce` rend la logique familière à qui manipule des tableaux en JavaScript.

<aside class="key-takeaways">

Tout processus dispose d'une entrée standard, d'une sortie standard et d'une sortie d'erreur, que les redirections rebranchent vers des fichiers, dans un ordre qui compte. Le tube relie la sortie d'une commande à l'entrée de la suivante, en flux, chaque étape étant un processus. Les codes de retour pilotent les enchaînements `&&` et `||`, et `pipefail` fait échouer un tube dont une étape échoue. `find` et `grep` cherchent, `sort`, `uniq -c`, `cut` et `wc` comptent et découpent, `awk` traite des colonnes et `sed` substitue ; `jq` fait de même pour le JSON. Les variables s'entourent de guillemets doubles, les motifs de guillemets simples. Un script robuste commence par `set -euo pipefail`, nettoie avec `trap`, vise l'idempotence et passe par ShellCheck. On construit une analyse étape par étape, en vérifiant chaque tube avant d'ajouter le suivant.

</aside>
