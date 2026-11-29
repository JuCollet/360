---
numero: 84
titre: "Docker Compose et environnements locaux"
objectif: "Monter une stack complète en local : app, base, cache."
partie: "IX"
---

Les chapitres 82 et 83 ont montré ce qu'est un conteneur et comment construire une bonne image. Une application réelle ne tourne pourtant jamais seule : un backend a besoin d'une base de données, souvent d'un cache, parfois d'un broker de messages, d'un serveur de courriels factice ou d'un service d'authentification. Lancer chacun avec une longue commande `docker run`, en se souvenant des ports, des variables, des volumes et du réseau, devient vite ingérable. **Docker Compose** décrit cet ensemble dans un seul fichier déclaratif et le pilote avec quelques commandes. Ce chapitre présente le fichier Compose, le réseau et les volumes qu'il crée, l'ordre de démarrage fondé sur l'état de santé, la configuration, le développement avec rechargement et les limites de l'outil.

## Le problème : une pile complète sur un poste

Sans outil, préparer un poste de développement consiste à installer à la main PostgreSQL, Redis et le reste, dans des versions qui diffèrent d'un développeur à l'autre et de la production. Le document d'installation vieillit, chaque nouvel arrivant perd une journée, et les bogues « qui ne se produisent que chez moi » se multiplient. Avec Compose, le dépôt contient un fichier `compose.yaml` ; après un clonage, une seule commande démarre exactement les mêmes versions de tous les services, isolées du reste de la machine, et une autre les supprime sans laisser de trace. L'environnement local devient du code, versionné et relu comme le reste.

L'analogie frontend est directe : le fichier `package.json` et son verrou décrivent les dépendances d'une application, et `npm ci` les reproduit à l'identique ; `compose.yaml` décrit les dépendances d'exécution, et `docker compose up` les reproduit.

## Le fichier Compose

Le fichier liste des **services**. Chacun donne naissance à un ou plusieurs conteneurs, à partir d'une image existante ou d'un Dockerfile du projet.

```yaml
services:
  api:
    build: .
    ports:
      - "127.0.0.1:8080:8080"
    environment:
      BASE_URL: jdbc:postgresql://db:5432/appli
      CACHE_HOTE: cache
    depends_on:
      db:
        condition: service_healthy
      cache:
        condition: service_started

  db:
    image: postgres:17
    environment:
      POSTGRES_DB: appli
      POSTGRES_USER: appli
      POSTGRES_PASSWORD: local-uniquement
    volumes:
      - donnees-db:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD", "pg_isready", "-U", "appli"]
      interval: 5s
      timeout: 3s
      retries: 10

  cache:
    image: redis:7

volumes:
  donnees-db:
```

On reconnaît les options de `docker run`, mais écrites une fois pour toutes. `build` construit l'image à partir du Dockerfile du répertoire, `image` utilise une image publiée. `ports` publie un port du conteneur sur la machine hôte. `environment` fixe les variables. `volumes` monte un stockage. `depends_on` exprime un ordre de démarrage. Le nom du répertoire sert de **nom de projet** : tous les conteneurs, réseaux et volumes créés en portent le préfixe, ce qui permet de faire tourner deux projets côte à côte sans collision.

Le fichier s'appelait historiquement `docker-compose.yml`, et l'outil était un programme séparé, `docker-compose`, écrit en Python. Il est aujourd'hui intégré à Docker sous la forme d'une sous-commande, `docker compose`, et le nom de fichier recommandé est `compose.yaml`. La ligne `version:` en tête des anciens fichiers est devenue inutile.

## Le réseau : chaque service porte un nom

Compose crée un **réseau dédié au projet** et y attache tous les services. Ce réseau dispose d'un DNS interne : chaque service est joignable par son nom. Dans l'exemple, l'API se connecte à `db:5432` et à `cache:6379`, sans connaître aucune adresse IP. Si le service `db` est recréé et change d'adresse, le nom continue de fonctionner.

Le piège le plus fréquent vient de `localhost`. À l'intérieur d'un conteneur, `localhost` désigne le conteneur lui-même, pas la machine hôte ni les autres services : chaque conteneur a sa propre pile réseau, grâce aux espaces de noms du chapitre 82. Une configuration qui fonctionne quand l'API tourne directement sur le poste (`localhost:5432`) échoue une fois l'API conteneurisée ; il faut alors utiliser le nom du service. Inversement, un programme lancé sur l'hôte, comme un client graphique de base de données ou un test exécuté dans l'environnement de développement, joint un service par le port publié sur l'hôte.

Les ports ne doivent être publiés que lorsqu'on en a besoin depuis l'hôte. Un service joint uniquement par les autres conteneurs, comme le cache dans l'exemple, n'a pas de section `ports` : il reste invisible de l'extérieur. Quand on publie, on précise l'adresse `127.0.0.1` : par défaut, Docker publie sur toutes les interfaces et, comme l'a montré le chapitre 81, ses règles de NAT contournent un pare-feu comme ufw. Une base de données de développement avec un mot de passe trivial se retrouverait alors accessible depuis le réseau du café ou de l'entreprise.

## Les volumes : ce qui survit aux conteneurs

Un conteneur est jetable : sa couche inscriptible disparaît quand on le supprime (chapitre 82). Pour qu'une base de données garde ses tables d'un redémarrage à l'autre, ses fichiers doivent vivre dans un **volume nommé**, déclaré dans la section `volumes` de premier niveau et géré par Docker. Le **montage lié**, lui, expose un répertoire précis de l'hôte dans le conteneur ; il sert surtout à monter le code source pendant le développement ou un fichier de configuration.

```bash
$ docker compose down        # supprime conteneurs et réseau
$ docker compose down -v     # ... et aussi les volumes nommés
$ docker volume ls
DRIVER    VOLUME NAME
local     appli_donnees-db
```

La distinction entre les deux formes de `down` est importante : la première conserve les données, la seconde repart d'une base vide. C'est pratique pour réinitialiser un environnement, et dangereux par réflexe.

## L'ordre de démarrage et l'état de santé

`depends_on` sans condition garantit seulement que le conteneur de la base est **démarré** avant celui de l'API, pas que PostgreSQL est **prêt** à accepter des connexions. Entre le lancement du processus et l'ouverture du port, une base peut mettre plusieurs secondes à initialiser ses fichiers. L'API qui démarre trop tôt échoue avec une connexion refusée.

La réponse est l'état de santé. Le chapitre 83 a présenté l'instruction `HEALTHCHECK` d'un Dockerfile ; Compose permet de déclarer la même vérification dans la section `healthcheck` d'un service, ce qui est utile pour les images officielles qu'on ne reconstruit pas. Le moteur exécute la commande à intervalles réguliers et marque le conteneur `starting`, `healthy` ou `unhealthy`. Avec `condition: service_healthy`, Compose attend que la base soit déclarée saine avant de lancer l'API. La commande doit tester ce qui compte vraiment : `pg_isready` pour PostgreSQL, `redis-cli ping` pour Redis, une requête vers le point d'accès de santé pour une application.

Deux autres conditions existent. `service_started` correspond au comportement par défaut. `service_completed_successfully` attend qu'un conteneur se termine avec le code 0 : c'est le moyen d'exécuter une tâche ponctuelle, comme l'application des migrations de schéma, avant de démarrer l'application.

Cet ordre ne dispense pas l'application d'être robuste. En production, la base peut redémarrer pendant que l'API tourne ; une application qui réessaie sa connexion avec une attente croissante (chapitre 73) se comporte bien dans les deux cas, et la condition de santé sert alors surtout à éviter des journaux d'erreurs inutiles au démarrage.

## La configuration et les secrets

Compose lit automatiquement un fichier `.env` placé à côté de `compose.yaml` et remplace les variables `${NOM}` du fichier, avec une valeur par défaut possible (`${PORT_API:-8080}`). Ce fichier `.env` sert à **paramétrer le fichier Compose** ; il ne transmet rien aux conteneurs par lui-même. Pour passer des variables à un service, on utilise `environment` ou `env_file`, qui pointe vers un fichier de variables.

```yaml
services:
  api:
    image: appli/api:${VERSION_API:-dev}
    env_file: config/api.env
    secrets:
      - cle_fournisseur

secrets:
  cle_fournisseur:
    file: ./secrets/cle-fournisseur.txt
```

Les **secrets** de Compose montent un fichier en lecture seule dans `/run/secrets/` du conteneur, plutôt que d'exposer la valeur dans une variable d'environnement visible dans `docker inspect` et héritée par tous les processus fils. Le fichier source reste hors du dépôt, exclu par `.gitignore`. Pour un environnement local, la plupart des valeurs ne sont d'ailleurs pas de vrais secrets : le mot de passe de la base de développement peut figurer en clair dans le fichier versionné, à condition que rien ne le réutilise ailleurs. Les vraies clés, comme celle d'un compte de test chez un prestataire, suivent les règles du chapitre 34.

## Les commandes du quotidien

```bash
$ docker compose up -d             # démarre en arrière-plan
$ docker compose ps                # état et santé
$ docker compose logs -f api       # suit les journaux
$ docker compose exec db psql -U appli
$ docker compose run --rm api ./migrer.sh
$ docker compose up -d --build api # reconstruit puis relance
$ docker compose stop              # arrête sans supprimer
$ docker compose down              # supprime le projet
```

`up` est idempotent : il compare l'état souhaité décrit dans le fichier à l'état réel et ne recrée que les conteneurs dont la configuration ou l'image a changé. On retrouve, à petite échelle, le principe de réconciliation que Kubernetes généralise (chapitre 85). `exec` lance une commande dans un conteneur déjà en marche, `run` crée un conteneur temporaire du service pour une tâche ponctuelle. `docker compose config` affiche le fichier final, après substitution des variables et fusion des fichiers multiples : c'est le premier réflexe quand une valeur ne correspond pas à ce qu'on attend.

## Développer avec rechargement

Reconstruire l'image à chaque modification du code serait trop lent pour développer. On monte donc le code source dans le conteneur avec un montage lié et l'on lance le serveur de développement en mode rechargement.

```yaml
services:
  web:
    image: node:22-slim
    working_dir: /app
    command: ["npm", "run", "dev", "--", "--host", "0.0.0.0"]
    ports:
      - "127.0.0.1:5173:5173"
    volumes:
      - ./:/app
      - /app/node_modules
```

Deux détails comptent. Le serveur doit écouter sur `0.0.0.0` et non sur `127.0.0.1`, sinon il n'accepte que les connexions venant de l'intérieur du conteneur et le port publié ne répond pas (chapitre 81). La seconde ligne de `volumes` déclare un volume anonyme sur `node_modules` : il masque le répertoire de l'hôte à cet endroit, si bien que le conteneur garde ses propres dépendances, compilées pour Linux, au lieu d'utiliser celles du poste, compilées pour macOS ou Windows, comme l'a expliqué le chapitre 82.

Sur macOS et Windows, les conteneurs tournent dans une machine virtuelle, et les notifications de modification de fichiers traversent mal la frontière du montage lié : le serveur ne voit pas les changements. On active alors la scrutation périodique du système de fichiers dans l'outil de développement, au prix d'un peu de processeur. Compose propose aussi une section `develop` avec des règles `watch` : à chaque modification, il synchronise les fichiers concernés dans le conteneur, ou reconstruit l'image si c'est un fichier de dépendances qui a changé, sans dépendre des notifications à travers la machine virtuelle.

## Plusieurs fichiers et profils

Un même projet a souvent besoin de variantes. Compose fusionne automatiquement `compose.yaml` et `compose.override.yaml` s'il existe : le premier décrit la base commune, le second les ajustements du développement (montages du code, ports de débogage). D'autres combinaisons se choisissent avec `-f`, par exemple un fichier propre à l'intégration continue. Les **profils** rendent un service facultatif : un service marqué `profiles: ["outils"]`, comme une interface d'administration de la base ou un faux serveur de courriels, ne démarre qu'avec `docker compose --profile outils up`. Chacun lance ainsi la pile minimale par défaut et les outils lourds à la demande.

## Initialiser les données

Les images officielles de bases de données exécutent au premier démarrage les scripts placés dans un répertoire d'initialisation, comme `/docker-entrypoint-initdb.d/` pour PostgreSQL. C'est commode pour créer des rôles ou des extensions, mais ces scripts ne s'exécutent que si le volume est vide : une modification ultérieure n'a aucun effet tant qu'on n'a pas supprimé le volume. Le schéma applicatif est mieux géré par l'outil de migration du projet (chapitre 24), lancé par un service ponctuel ou par l'application au démarrage, exactement comme en production. Des données de démonstration se chargent par un script dédié et idempotent, que chaque développeur peut relancer.

## Compose pour les tests et la CI

Compose sert aussi aux **tests d'intégration** : la suite démarre une vraie base et un vrai cache, s'exécute contre eux, puis tout est supprimé. Les tests vérifient alors le comportement réel de PostgreSQL plutôt que celui d'une base en mémoire aux règles différentes. En intégration continue, on attend la santé des services avec `docker compose up --wait`, on lance les tests, et `docker compose down -v` nettoie systématiquement, même en cas d'échec. Des bibliothèques comme Testcontainers poussent l'idée plus loin en démarrant les conteneurs depuis le code des tests lui-même, avec un port aléatoire par test pour éviter les conflits entre exécutions parallèles.

## Les limites de Compose

Compose orchestre des conteneurs **sur une seule machine**. Il ne répartit pas les services sur plusieurs serveurs, ne déplace pas un conteneur quand sa machine tombe, n'offre ni déploiement progressif ni mise à l'échelle automatique selon la charge. L'option `restart: unless-stopped` relance un conteneur qui s'arrête, ce qui suffit pour un petit outil interne ou un serveur personnel, mais ce n'est pas une plateforme de production à haute disponibilité. Ce rôle revient à un orchestrateur comme Kubernetes, objet du chapitre 85. La frontière n'est pas toujours nette : certains outils convertissent un fichier Compose en manifestes Kubernetes, et l'on peut exécuter un cluster Kubernetes local, mais pour la majorité des équipes, Compose reste l'outil du poste de développement et de la CI, Kubernetes celui des environnements partagés.

## Pièges courants

Le premier piège est **`localhost` dans un conteneur**, qui désigne le conteneur lui-même : on utilise le nom du service. Le deuxième est de croire que **`depends_on` attend que le service soit prêt** ; sans condition de santé, il attend seulement son démarrage. Le troisième est la **publication de ports sur toutes les interfaces**, qui expose des bases sans protection sur le réseau. Le quatrième est **`down -v` par habitude**, qui efface les données locales. Le cinquième est le script d'initialisation **modifié sans effet**, parce que le volume existait déjà. Le sixième est l'**étiquette `latest`** pour les images de services, qui fait diverger les postes au gré des nouvelles versions : on épingle les versions majeures et mineures, alignées sur la production. Le septième est la **confusion entre `.env` et `env_file`**, le premier paramétrant le fichier Compose, le second les conteneurs. Le dernier est d'**écrire des chemins absolus** propres à un poste dans le fichier versionné, au lieu de chemins relatifs au projet.

## Côté frontend

Pour un développeur frontend, Compose sert d'abord à disposer d'un **backend local complet** sans l'installer : l'équipe backend publie un fichier Compose qui démarre l'API, sa base et ses dépendances, et le serveur de développement du frontend tourne sur le poste, avec son rechargement instantané. Le serveur de développement relaie alors les appels vers l'API publiée sur `127.0.0.1:8080`, grâce à son proxy intégré : le navigateur parle à une seule origine, ce qui évite les problèmes CORS en développement (chapitre 29).

On peut aussi lancer des **doublures de services** : un faux serveur de courriels qui capture les messages et les affiche dans une interface web, un faux fournisseur d'identité pour tester la connexion, un serveur de bouchons qui renvoie des réponses prévues pour une API tierce. Les tests de bout en bout gagnent à démarrer la pile entière avec Compose, frontend compilé compris, servi par la même image nginx qu'en production (chapitre 83), pour tester ce qui sera réellement livré. Enfin, les environnements de développement en conteneur, déjà évoqués au chapitre 82, s'appuient souvent sur un fichier Compose pour décrire à la fois l'espace de travail de l'éditeur et les services dont il dépend.

<aside class="retenir">

Docker Compose décrit dans un fichier `compose.yaml` versionné une pile de services (application, base, cache) et la pilote avec quelques commandes : `up`, `ps`, `logs`, `exec`, `run`, `down`. Compose crée un réseau par projet où chaque service est joignable par son nom ; `localhost` y désigne le conteneur lui-même. On ne publie que les ports utiles, sur `127.0.0.1`. Les données persistantes vivent dans des volumes nommés, que `down -v` supprime ; le code monté en développement passe par un montage lié, avec un volume propre au conteneur pour `node_modules` et la scrutation des fichiers si les notifications ne passent pas. `depends_on` ne garantit qu'un ordre de démarrage ; avec un `healthcheck` et `condition: service_healthy`, Compose attend que le service soit réellement prêt, et `service_completed_successfully` enchaîne une tâche ponctuelle comme les migrations. Le fichier `.env` paramètre le fichier Compose, `environment` et `env_file` configurent les conteneurs, et les secrets se montent en fichiers. Les fichiers d'ajustement et les profils gèrent les variantes. Compose sert au développement, aux tests d'intégration et à la CI, sur une seule machine ; la production distribuée relève d'un orchestrateur comme Kubernetes.

</aside>
