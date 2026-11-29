---
numero: 83
titre: "Écrire un bon Dockerfile"
objectif: "Multi-stage builds, cache des couches, images légères et sûres, multi-arch."
partie: "IX"
---

Le chapitre 82 a montré ce qu'est une image : une pile de couches en lecture seule et une configuration de démarrage. Le `Dockerfile` est la recette qui la produit, une instruction après l'autre. Écrire un Dockerfile qui fonctionne est facile ; en écrire un bon demande de tenir quatre objectifs à la fois. L'image doit se **construire vite**, en réutilisant le cache quand rien n'a changé. Elle doit être **petite**, pour se télécharger et démarrer rapidement. Elle doit être **sûre** : pas d'outils inutiles, pas de secrets, pas de root. Elle doit enfin être **reproductible** et se comporter correctement à l'exécution, en particulier à l'arrêt. Ce chapitre construit progressivement une image pour une application Java, puis une pour une application frontend, en justifiant chaque choix.

## Un point de départ naïf

Voici un Dockerfile tel qu'on en écrit souvent au début.

```bash
FROM eclipse-temurin:21
COPY . /app
WORKDIR /app
RUN ./mvnw package
CMD java -jar target/appli.jar
```

Il produit une image qui fonctionne, mais tous les défauts sont là. L'image de base contient un JDK complet, des outils de compilation et une distribution entière : l'image finale dépasse 600 Mo. Le `COPY . /app` copie tout le répertoire, y compris l'historique Git, les fichiers de l'éditeur et peut-être un fichier `.env` contenant des secrets. Toute modification d'un fichier source invalide le cache dès cette ligne, et Maven retélécharge toutes les dépendances à chaque construction. Le code de compilation et les sources restent dans l'image. Le programme tourne en root. Enfin, la commande écrite comme une simple chaîne est lancée par un shell, qui devient le PID 1 et ne relaie pas SIGTERM (chapitre 79). Les sections suivantes corrigent ces défauts un par un.

## Le cache de construction

Chaque instruction produit une couche, et le moteur de construction, BuildKit, réutilise une couche déjà construite si l'instruction et ses entrées n'ont pas changé. Pour un `COPY`, l'entrée est le contenu des fichiers copiés ; pour un `RUN`, c'est le texte de la commande et la couche précédente. Dès qu'une couche est invalidée, **toutes les suivantes** le sont aussi. La règle qui en découle est d'ordonner les instructions de la **moins changeante à la plus changeante** : d'abord la base, puis la déclaration des dépendances, leur téléchargement, et seulement ensuite le code source.

```bash
COPY pom.xml mvnw ./
COPY .mvn .mvn
RUN ./mvnw dependency:go-offline   # en cache tant que pom.xml
COPY src src                       # ne change pas
RUN ./mvnw package -DskipTests
```

Une modification du code ne touche plus que les deux dernières couches : les dépendances, longues à télécharger, viennent du cache. C'est exactement le principe du bundler qui sépare les bibliothèques tierces du code applicatif pour que le navigateur garde les premières en cache. Le cache a une limite qu'il faut connaître : une commande comme `RUN apt-get update` est considérée identique tant que son texte ne change pas, et peut donc servir une liste de paquets vieille de plusieurs mois. On regroupe la mise à jour et l'installation dans la même instruction, et l'on reconstruit périodiquement sans cache pour récupérer les correctifs de sécurité.

## Le fichier .dockerignore

Avant toute construction, le client envoie au moteur le **contexte**, c'est-à-dire le répertoire indiqué (souvent `.`). Le fichier `.dockerignore`, de syntaxe proche de celle de `.gitignore`, en exclut ce qui ne doit jamais entrer dans une image.

```bash
.git
**/node_modules
**/target
*.log
.env*
.idea
.vscode
Dockerfile*
```

Il protège à la fois la sécurité (pas de `.env` ni de clés), la rapidité (le contexte d'un projet avec `node_modules` peut peser des centaines de mégaoctets) et le cache (un fichier de journal qui change à chaque exécution invaliderait le `COPY`).

## La construction en plusieurs étapes

L'amélioration la plus importante est la **construction en plusieurs étapes** (multi-stage build). Un même Dockerfile déclare plusieurs `FROM` : une première étape, riche en outils, compile l'application ; une étape finale, minimale, ne reçoit que le résultat. Tout ce qui a servi à la compilation, JDK, Maven, sources, cache de dépendances, reste dans l'étape intermédiaire et n'apparaît pas dans l'image publiée.

```bash
# syntax=docker/dockerfile:1
FROM eclipse-temurin:21-jdk AS build
WORKDIR /src
COPY pom.xml mvnw ./
COPY .mvn .mvn
RUN --mount=type=cache,target=/root/.m2 \
    ./mvnw -q dependency:go-offline
COPY src src
RUN --mount=type=cache,target=/root/.m2 \
    ./mvnw -q package -DskipTests

FROM eclipse-temurin:21-jre AS run
WORKDIR /app
RUN useradd --system --uid 10001 appli
COPY --from=build /src/target/appli.jar appli.jar
USER 10001
EXPOSE 8080
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75", \
            "-jar", "appli.jar"]
```

L'image finale ne contient plus qu'un environnement d'exécution Java et l'archive de l'application, soit environ 250 Mo au lieu de 600. Les montages de cache (`--mount=type=cache`) gardent le dépôt local de Maven d'une construction à l'autre sans qu'il entre dans une couche : même quand le `pom.xml` change, seules les dépendances nouvelles sont téléchargées. Le même principe vaut pour npm, pip ou Gradle.

Pour une application Spring Boot, on peut aller plus loin en découpant l'archive en couches : dépendances, dépendances de pré-version, chargeur et classes de l'application. Spring Boot fournit cet outil d'extraction ; avec une couche par catégorie, une modification du code ne republie que quelques centaines de kilooctets au lieu de toute l'archive.

## Choisir l'image de base

L'image de base fixe la taille, la surface d'attaque et la compatibilité.

```javascript
  Base                 Taille   Contenu
  debian, ubuntu       75 Mo+   distribution complète, shell,
                                gestionnaire de paquets
  variantes slim       30 Mo+   distribution réduite
  alpine               ~8 Mo    musl au lieu de glibc, busybox
  distroless           20 Mo+   bibliothèques d'exécution
                                seules, sans shell
  scratch              0        rien : binaire statique seul
```

**Alpine** est très petite, mais elle utilise la bibliothèque C musl au lieu de glibc : certains modules natifs (de Node ou de Python) doivent être recompilés, et des comportements subtils diffèrent, notamment pour la résolution DNS et les performances de l'allocateur mémoire. Les images **distroless** ne contiennent que l'environnement d'exécution et ses bibliothèques, sans shell ni gestionnaire de paquets : un attaquant qui prend pied dans le conteneur n'a aucun outil à sa disposition, et un analyseur de vulnérabilités trouve beaucoup moins de paquets à signaler. En contrepartie, on ne peut pas ouvrir de shell dans le conteneur pour diagnostiquer ; on utilise alors un conteneur de débogage temporaire attaché au même espace de processus. **scratch**, l'image vide, convient aux binaires statiques, comme ceux que produit Go.

La base doit être **épinglée**. Une étiquette comme `21-jre` évolue au fil des correctifs, ce qui est souhaitable pour la sécurité mais rend deux constructions non identiques. Le compromis courant consiste à épingler l'empreinte (`eclipse-temurin:21-jre@sha256:…`) et à confier sa mise à jour à un outil automatique qui ouvre une demande de fusion à chaque nouvelle version, testée par l'intégration continue.

## Un utilisateur non privilégié

Comme l'ont annoncé les chapitres 76 et 82, l'image doit déclarer un utilisateur non privilégié avec l'instruction `USER`. On préfère un **UID numérique** (10001) à un nom : certains orchestrateurs vérifient que le conteneur ne tourne pas en root et ne peuvent le faire qu'avec un numéro. Les fichiers copiés appartiennent à root par défaut, ce qui est souhaitable pour le code (l'application ne peut pas se modifier elle-même) ; seuls les répertoires où l'application doit écrire lui sont attribués, avec `COPY --chown` ou un `chown` ciblé. Les images distroless fournissent un utilisateur `nonroot` prêt à l'emploi. Un port inférieur à 1024 nécessiterait des droits supplémentaires : on fait écouter l'application sur 8080 et l'on laisse l'orchestrateur exposer le port voulu.

## ENTRYPOINT, CMD et les signaux

`ENTRYPOINT` fixe le programme lancé, `CMD` fournit des arguments par défaut, que l'on peut remplacer au lancement. Les deux ont deux formes. La **forme tableau** (`["java", "-jar", "appli.jar"]`) lance directement le programme, qui devient le PID 1 et reçoit SIGTERM. La **forme chaîne** (`java -jar appli.jar`) passe par `/bin/sh -c` : le shell devient le PID 1, ne relaie pas les signaux, et le conteneur finit tué par SIGKILL au bout du délai de grâce, avec le code 137 (chapitre 79). Quand un script de démarrage est nécessaire, pour préparer une configuration par exemple, il se termine par `exec`, qui remplace le shell par le programme.

```bash
#!/bin/sh
set -eu
envsubst < /modele.conf > /tmp/appli.conf
exec java -jar /app/appli.jar --config=/tmp/appli.conf
```

Si l'application lance elle-même des processus fils, un petit processus d'initialisation comme tini, déclaré en `ENTRYPOINT` ou activé par l'option `--init`, relaie les signaux et ramasse les zombies.

## Les secrets pendant la construction

Une construction a parfois besoin d'un secret : un jeton pour un registre de paquets privé, une clé SSH pour un dépôt. Le passer par `ARG` ou `ENV`, ou le copier puis le supprimer, le laisse dans l'image : dans l'historique des couches ou dans les métadonnées, lisibles avec `docker history`. BuildKit fournit des **montages de secrets**, disponibles le temps d'une seule instruction et jamais écrits dans une couche.

```bash
RUN --mount=type=secret,id=npmrc,target=/root/.npmrc \
    npm ci
# docker build --secret id=npmrc,src=$HOME/.npmrc .
```

À l'exécution, les secrets ne sont pas non plus dans l'image : ils sont injectés par l'environnement, sous forme de variables ou de fichiers montés, comme l'a présenté le chapitre 34.

## Vérifier l'état de santé

L'instruction `HEALTHCHECK` déclare une commande que le moteur exécute périodiquement pour savoir si l'application répond. Elle sert surtout avec Docker seul ou Docker Compose (chapitre 84) ; Kubernetes l'ignore et utilise ses propres sondes, que présentera le chapitre 85. Elle suppose qu'un outil comme `curl` soit présent dans l'image, ce qui n'est pas le cas d'une image distroless : on préfère alors une sonde fournie par l'application elle-même, comme le point d'accès de santé d'Actuator dans Spring.

## Plusieurs architectures

Les serveurs à processeur ARM se sont répandus, chez les fournisseurs cloud pour leur rapport performance sur prix, sur les postes de développement récents et sur les ordinateurs monocartes. Une image construite sur x86 ne s'exécute pas sur ARM, et inversement : le conteneur échoue avec une erreur « exec format error ». `docker buildx` construit une image par architecture et publie un **index** qui les regroupe sous une seule étiquette, comme l'a décrit le chapitre 82.

```bash
$ docker buildx build --platform linux/amd64,linux/arm64 \
    -t registre.exemple.test/appli:1.4 --push .
```

Pour l'architecture étrangère, BuildKit peut émuler le processeur avec QEMU, ce qui est simple mais lent, parfois dix fois plus, sur une compilation. Pour Java ou Node, le problème est modeste : le code compilé est indépendant de l'architecture, seule l'image de base change. Pour du code natif, on préfère la **compilation croisée**, en exécutant l'étape de construction sur l'architecture de la machine (`FROM --platform=$BUILDPLATFORM`) et en produisant un binaire pour la cible, ou des machines de construction natives pour chaque architecture.

## Analyser et étiqueter

Une image se vérifie comme du code. Un analyseur de vulnérabilités, comme Trivy, compare les paquets de l'image à une base de failles connues ; un outil de lint comme hadolint signale les mauvaises pratiques du Dockerfile. Les deux s'intègrent à l'intégration continue (chapitre 86). Les **étiquettes OCI** (`LABEL org.opencontainers.image.revision=…`) consignent dans l'image la révision Git, la date et la source, ce qui permet de remonter d'un conteneur en production au code exact. La génération d'une nomenclature logicielle et la signature de l'image complètent la chaîne d'approvisionnement présentée au chapitre 35.

## Pièges courants

Le premier piège est l'**ordre des instructions** qui copie le code avant de télécharger les dépendances et invalide le cache à chaque modification. Le deuxième est l'**absence de `.dockerignore`**, qui envoie secrets et `node_modules` dans le contexte. Le troisième est de **supprimer dans une couche** ce qu'une couche précédente a ajouté, en croyant réduire l'image ou effacer un secret. Le quatrième est la **forme chaîne** de `CMD` ou `ENTRYPOINT`, qui casse l'arrêt propre. Le cinquième est de **garder les outils de construction** dans l'image finale faute d'étapes multiples. Le sixième est l'**étiquette `latest`** comme base, qui change sans prévenir. Le septième est de choisir **Alpine par réflexe** pour une application qui dépend de modules natifs compilés pour glibc. Le dernier est d'**oublier l'architecture** de la machine cible.

## Côté frontend

Une application monopage se prête parfaitement à la construction en plusieurs étapes : Node sert à compiler, mais l'image finale n'a besoin que d'un serveur de fichiers statiques.

```bash
FROM node:22-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . .
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/dist /usr/share/nginx/html
```

L'image finale pèse une vingtaine de mégaoctets, sans Node ni `node_modules`. La configuration du serveur renvoie `index.html` pour toute route inconnue, afin que le routage côté client fonctionne au rechargement d'une page, et sert les fichiers nommés par empreinte avec un cache long et `index.html` sans cache (chapitre 8). L'image nginx non privilégiée écoute sur le port 8080 sous un utilisateur ordinaire.

Un piège propre au frontend est la **configuration figée à la construction** : les variables d'environnement lues par le bundler sont inscrites en dur dans les fichiers JavaScript, si bien qu'il faudrait une image par environnement. Le principe des conteneurs est au contraire de promouvoir **la même image** du test à la production. La solution consiste à charger la configuration à l'exécution : un fichier `config.json` servi par le serveur et généré au démarrage du conteneur à partir des variables d'environnement, ou injecté par l'orchestrateur, que l'application lit avant de démarrer. Enfin, `npm ci` respecte strictement le fichier de verrouillage, ce qui rend la construction reproductible, à la différence de `npm install`.

<aside class="retenir">

Un bon Dockerfile produit une image rapide à construire, petite, sûre et reproductible. Le cache réutilise une couche tant que l'instruction et ses entrées n'ont pas changé, et invalide toutes les suivantes : on copie la déclaration des dépendances et on les installe avant de copier le code, et les montages de cache évitent les téléchargements répétés. Le `.dockerignore` écarte du contexte l'historique, les secrets et les dépendances locales. La construction en plusieurs étapes compile dans une image riche et ne livre que le résultat dans une image minimale ; la base se choisit entre slim, Alpine (musl), distroless (sans shell) et scratch, et s'épingle par empreinte avec une mise à jour automatisée. L'image déclare un utilisateur non privilégié par UID numérique, et sa commande de démarrage en forme tableau ou avec `exec`, pour que le programme soit PID 1 et reçoive SIGTERM. Les secrets de construction passent par des montages BuildKit, jamais par `ARG`, `ENV` ou une couche supprimée. `buildx` publie une image par architecture sous une même étiquette. Analyse de vulnérabilités, lint et étiquettes OCI complètent la chaîne. Une application monopage se compile avec Node et se sert avec un serveur statique, avec une configuration chargée à l'exécution pour promouvoir la même image partout.

</aside>
