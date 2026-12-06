---
book: "spring-boot"
number: 34
title: "Packaging et déploiement"
goal: "Construire un jar et une image Docker, déployer sur Kubernetes et maîtriser démarrage et mémoire."
part: "Tests et production"
---

Déployer une SPA construite avec Vite revient à publier un dossier `dist` de fichiers statiques : un CDN ou un serveur web les distribue, aucun processus applicatif ne tourne côté serveur, et revenir en arrière consiste à remettre les fichiers précédents. Un service Spring Boot est d'une autre nature : c'est un processus Java qui tourne en continu, consomme de la mémoire, ouvre des connexions à la base, et doit démarrer, signaler qu'il est prêt, puis s'arrêter proprement quand on le remplace. Ce chapitre suit le chemin d'une version de la boutique, du code source jusqu'au cluster : le jar exécutable et ses couches, l'image Docker, construite à la main ou par les Cloud Native Buildpacks, la configuration et les secrets, le dimensionnement de la JVM dans un conteneur, les options pour démarrer plus vite, le déploiement sur Kubernetes, les contraintes d'un service à plusieurs instances, et enfin la chaîne d'intégration et de déploiement continus.

## Le fat jar exécutable

La commande `./mvnw package`, ou `./gradlew bootJar` avec Gradle, produit un **fat jar** : une seule archive qui contient le code de l'application, toutes ses dépendances, et un petit chargeur capable de les lire. Le plugin de Spring Boot réorganise pour cela le jar standard.

```
boutique.jar
├── META-INF/
│   └── MANIFEST.MF            Main-Class: org.springframework.boot.loader.launch.JarLauncher
│                              Start-Class: com.boutique.BoutiqueApplication
├── BOOT-INF/
│   ├── classes/               classes compilées et ressources (application.yml, migrations)
│   ├── lib/                   jars des dépendances, conservés tels quels
│   ├── classpath.idx          ordre du classpath
│   └── layers.idx             répartition en couches
└── org/springframework/boot/loader/...   le chargeur de Spring Boot
```

Le manifeste désigne le chargeur comme classe principale ; celui-ci construit un classpath à partir des jars imbriqués dans `BOOT-INF/lib`, ce que la JVM ne sait pas faire seule, puis appelle la méthode `main` de la classe indiquée par `Start-Class`. On lance l'ensemble avec une seule commande, qui n'exige qu'un JRE de la bonne version.

```shell
java -jar target/boutique.jar --spring.profiles.active=prod
```

Spring Boot 4 a retiré les scripts de lancement qui rendaient le jar « pleinement exécutable » sous Linux, utilisables comme service système : on lance désormais toujours le jar avec `java -jar`, depuis un conteneur ou une unité systemd. Le nom de l'archive se fixe dans le `pom.xml` avec l'élément `finalName`, ce qui simplifie les scripts qui la manipulent.

```xml
<build>
    <finalName>boutique</finalName>
    <plugins>
        <plugin>
            <groupId>org.springframework.boot</groupId>
            <artifactId>spring-boot-maven-plugin</artifactId>
        </plugin>
    </plugins>
</build>
```

## Des couches pour des images Docker efficaces

Une image Docker est un empilement de couches, chacune mise en cache et transférée séparément. Copier le fat jar entier dans une seule couche gaspille ce mécanisme : à chaque modification d'une ligne de code, les quelque cent mégaoctets de dépendances sont reconstruits, poussés au registre et téléchargés par chaque nœud. Le fichier `layers.idx` répartit le contenu du jar en quatre couches, de la plus stable à la plus changeante : `dependencies`, `spring-boot-loader`, `snapshot-dependencies` et `application`. Le mode `tools` du jar les extrait dans des répertoires distincts.

```shell
java -Djarmode=tools -jar target/boutique.jar extract --layers --destination extrait
ls extrait
# application  dependencies  snapshot-dependencies  spring-boot-loader
```

Chaque répertoire devient une instruction `COPY`, donc une couche d'image. Une modification du code ne touche que la dernière, de quelques centaines de kilooctets. L'extraction a un second intérêt : le jar extrait démarre un peu plus vite que le fat jar, car les dépendances ne sont plus imbriquées.

## Un Dockerfile multi-étapes

Comme pour une application front, où une première étape installe les dépendances et exécute `vite build` avant de copier `dist` dans une image Nginx, on sépare la construction de l'exécution. La première étape dispose d'un JDK et de Maven ; la seconde ne contient qu'un JRE et l'application extraite.

```dockerfile
# Étape 1 : construction avec un JDK
FROM eclipse-temurin:21-jdk AS construction
WORKDIR /src
COPY .mvn/ .mvn/
COPY mvnw pom.xml ./
RUN ./mvnw -B dependency:go-offline
COPY src/ src/
RUN ./mvnw -B package -DskipTests
RUN java -Djarmode=tools -jar target/boutique.jar extract --layers --destination /extrait

# Étape 2 : exécution avec un JRE seul
FROM eclipse-temurin:21-jre
RUN useradd --system --uid 10001 boutique
WORKDIR /app
COPY --from=construction /extrait/dependencies/ ./
COPY --from=construction /extrait/spring-boot-loader/ ./
COPY --from=construction /extrait/snapshot-dependencies/ ./
COPY --from=construction /extrait/application/ ./
USER boutique
EXPOSE 8080 8081
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75", "-jar", "boutique.jar"]
```

Plusieurs choix méritent explication. Copier le `pom.xml` et télécharger les dépendances avant de copier les sources permet à Docker de réutiliser cette couche tant que le `pom.xml` ne change pas. Les tests sont sautés parce que la chaîne d'intégration continue les a déjà exécutés, avec Docker disponible pour Testcontainers ; on peut aussi les lancer dans l'étape de construction si l'on préfère. L'image finale ne contient ni JDK, ni Maven, ni sources : elle est plus petite et offre moins de surface d'attaque. Le processus tourne sous un **utilisateur non root**, si bien qu'une faille dans l'application ne donne pas les droits du superutilisateur dans le conteneur. La forme JSON de `ENTRYPOINT` fait de la JVM le processus principal du conteneur, qui reçoit directement le signal d'arrêt envoyé par Docker ou Kubernetes ; avec la forme texte, un shell intermédiaire peut l'intercepter et empêcher l'arrêt gracieux. Pour un JRE encore plus réduit, `jlink` permet de construire un environnement d'exécution limité aux modules utilisés, au prix d'un Dockerfile plus complexe.

## Cloud Native Buildpacks

Écrire et maintenir un Dockerfile n'est pas obligatoire. Le plugin de Spring Boot sait construire une image directement, grâce aux **Cloud Native Buildpacks** : des composants qui inspectent le projet, choisissent un JRE, appliquent les couches du jar, configurent un utilisateur non root et calculent les options mémoire de la JVM. Il faut seulement un démon Docker accessible.

```shell
./mvnw spring-boot:build-image -Dspring-boot.build-image.imageName=ghcr.io/exemple/boutique:1.4.0
./gradlew bootBuildImage --imageName=ghcr.io/exemple/boutique:1.4.0
```

L'image obtenue suit les bonnes pratiques sans effort, et les mises à jour de sécurité de l'image de base s'appliquent en reconstruisant. En contrepartie, on contrôle moins finement son contenu, et la première construction télécharge le constructeur, ce qui prend du temps. Pour une équipe qui n'a pas d'exigence particulière sur l'image, c'est souvent le meilleur choix ; un Dockerfile explicite reste préférable quand l'organisation impose ses propres images de base.

## Configuration, secrets et JVM dans un conteneur

Une même image doit servir en recette et en production : seule la configuration change, injectée à l'exécution. C'est une différence de fond avec Vite, où les variables `VITE_` sont figées dans le bundle au moment du build. Le chapitre 5 a montré que Spring lit les variables d'environnement grâce au rattachement souple des noms : `SPRING_DATASOURCE_URL` alimente `spring.datasource.url`, `BOUTIQUE_TRANSPORTEUR_URLBASE` alimente `boutique.transporteur.url-base`. On réserve donc à `application.yml` les valeurs par défaut sans danger, et l'on fournit par l'environnement tout ce qui dépend de l'environnement.

Les **secrets**, mots de passe et clés d'API, ne doivent figurer ni dans le dépôt, ni dans l'image, ni dans les journaux. Sur Kubernetes, ils viennent d'objets `Secret`, présentés plus loin, idéalement alimentés par un gestionnaire de secrets, comme Vault ou l'offre du fournisseur cloud. Spring Boot sait aussi lire des fichiers montés comme propriétés avec `spring.config.import=configtree:/etc/secrets/`, chaque nom de fichier devenant une clé : cette forme évite que les secrets apparaissent dans les variables d'environnement du processus.

La JVM sait depuis longtemps qu'elle tourne dans un conteneur : elle lit la limite de mémoire et le nombre de processeurs attribués par le système de contrôle des ressources. Mais par défaut, elle ne réserve au tas que le quart de la mémoire disponible, prudence pensée pour une machine partagée, pas pour un conteneur qui n'exécute qu'elle. On ajuste donc la proportion avec `-XX:MaxRAMPercentage`, typiquement entre 60 et 75. Comme l'a détaillé le livre consacré à Java, le tas n'est pas la seule consommation : le metaspace, les piles des threads, le cache de code compilé et les tampons hors tas occupent le reste. Fixer le tas à 100 % de la limite conduit à une mort brutale du conteneur par le noyau, sans message d'erreur Java. On passe ces options par la variable `JAVA_TOOL_OPTIONS`, que la JVM lit au démarrage, ce qui permet de les ajuster sans reconstruire l'image ; les images produites par les Buildpacks calculent elles-mêmes ces réglages.

## Démarrer plus vite : CDS, cache AOT, traitement AOT et images natives

Un service Spring démarre en quelques secondes, ce qui suffit pour la plupart des déploiements. Quand le démarrage compte, pour absorber un pic de charge en ajoutant des instances ou pour des fonctions à la demande, plusieurs leviers existent, avec des compromis croissants.

**CDS**, pour Class Data Sharing, enregistre dans une archive les classes déjà chargées et analysées lors d'une exécution d'entraînement, puis les réutilise aux démarrages suivants. Spring Boot facilite l'entraînement : la propriété `spring.context.exit=onRefresh` démarre le contexte puis s'arrête aussitôt.

```shell
java -Djarmode=tools -jar target/boutique.jar extract --destination application
cd application
java -XX:ArchiveClassesAtExit=boutique.jsa -Dspring.context.exit=onRefresh -jar boutique.jar
java -XX:SharedArchiveFile=boutique.jsa -jar boutique.jar
```

Les JDK récents prolongent cette idée par un **cache AOT** de la JVM, qui conserve davantage de travail de l'exécution d'entraînement, selon le même principe ; ses options varient selon la version du JDK, on les vérifie donc dans sa documentation. L'archive doit être produite avec le même JDK et le même classpath que l'exécution, ce qui se fait naturellement pendant la construction de l'image.

Le **traitement AOT de Spring**, lancé par l'objectif `process-aot` du plugin, agit à un autre niveau : il évalue à la compilation une partie de la configuration, comme les conditions d'auto-configuration et les définitions de beans, et génère du code Java équivalent. Sur la JVM, on l'active avec `-Dspring.aot.enabled=true` ; le gain est modéré, et la contrepartie est que la configuration devient en partie figée.

Le traitement AOT est surtout la condition des **images natives GraalVM**, compilées avec le profil Maven `native` et l'objectif `native:compile`. Le résultat est un exécutable autonome, sans JVM, qui démarre en une fraction de seconde et consomme beaucoup moins de mémoire au repos. Les compromis sont réels : une compilation longue et gourmande, une hypothèse de « monde fermé » où tout le code accessible doit être connu à la compilation, des indications à fournir pour la réflexion et les proxies dynamiques quand une bibliothèque ne les fournit pas, des profils et des conditions évalués à la compilation, et des performances de pointe parfois inférieures à celles de la JVM, dont le compilateur optimise à chaud. On réserve donc l'image native aux cas où le démarrage ou la mémoire priment vraiment.

## Déployer sur Kubernetes

Kubernetes décrit l'état voulu dans des fichiers YAML et s'efforce de le maintenir. Un **Deployment** déclare l'image, le nombre de réplicas et la stratégie de mise à jour ; Kubernetes crée les **pods** correspondants et remplace progressivement les anciens lors d'un changement de version. Un **Service** donne une adresse stable devant ces pods et répartit le trafic entre ceux qui sont prêts. Une **ConfigMap** porte la configuration non sensible, un **Secret** la configuration sensible.

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: boutique
spec:
  replicas: 3
  selector:
    matchLabels:
      app: boutique
  template:
    metadata:
      labels:
        app: boutique
    spec:
      terminationGracePeriodSeconds: 45
      containers:
        - name: boutique
          image: ghcr.io/exemple/boutique:1.4.0
          ports:
            - name: http
              containerPort: 8080
            - name: management
              containerPort: 8081
          envFrom:
            - configMapRef:
                name: boutique-config
            - secretRef:
                name: boutique-secrets
          env:
            - name: JAVA_TOOL_OPTIONS
              value: "-XX:MaxRAMPercentage=75"
          resources:
            requests:
              cpu: 500m
              memory: 768Mi
            limits:
              memory: 768Mi
          startupProbe:
            httpGet:
              path: /actuator/health/liveness
              port: management
            periodSeconds: 5
            failureThreshold: 30
          livenessProbe:
            httpGet:
              path: /actuator/health/liveness
              port: management
            periodSeconds: 10
          readinessProbe:
            httpGet:
              path: /actuator/health/readiness
              port: management
            periodSeconds: 5
          lifecycle:
            preStop:
              exec:
                command: ["sh", "-c", "sleep 5"]
---
apiVersion: v1
kind: Service
metadata:
  name: boutique
spec:
  selector:
    app: boutique
  ports:
    - name: http
      port: 80
      targetPort: http
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: boutique-config
data:
  SPRING_PROFILES_ACTIVE: prod
  SPRING_DATASOURCE_URL: jdbc:postgresql://postgres:5432/boutique
  BOUTIQUE_TRANSPORTEUR_URLBASE: https://api.transporteur.exemple
---
apiVersion: v1
kind: Secret
metadata:
  name: boutique-secrets
type: Opaque
stringData:
  SPRING_DATASOURCE_USERNAME: boutique
  SPRING_DATASOURCE_PASSWORD: a-remplacer-par-le-gestionnaire-de-secrets
```

Les sondes s'appuient directement sur les groupes Actuator du chapitre 33, sur le port de management. La sonde de démarrage laisse jusqu'à deux minutes et demie à l'application pour démarrer avant que la liveness ne prenne le relais, ce qui évite qu'une instance lente à démarrer soit tuée en boucle. Le Service ne cible que le port applicatif : Actuator reste invisible de l'extérieur.

L'**arrêt gracieux**, détaillé au chapitre 3, s'articule avec Kubernetes. Lors d'une mise à jour, Kubernetes envoie le signal d'arrêt au conteneur ; Spring passe la readiness à l'état « refuse le trafic », cesse d'accepter de nouvelles requêtes et laisse finir celles en cours, dans la limite de `spring.lifecycle.timeout-per-shutdown-phase`. Le retrait du pod des points d'accès du Service se propage avec un léger délai : la courte pause du `preStop` évite que des requêtes arrivent sur une instance déjà en train de s'arrêter. Le délai `terminationGracePeriodSeconds` doit couvrir cette pause et le délai d'arrêt de Spring, sans quoi Kubernetes tue le processus.

Les **requests** réservent des ressources et guident le placement du pod ; les **limits** fixent un plafond. Pour la mémoire, on aligne en général la request sur la limit, et `MaxRAMPercentage` se calcule par rapport à cette limite. Pour le processeur, une limite trop basse bride la JVM au démarrage, gros consommateur de calcul, et de nombreuses équipes se contentent d'une request.

## Plusieurs instances : rester sans état

Avec trois réplicas, une requête peut arriver sur n'importe quelle instance, et une instance peut disparaître à tout moment. L'application doit donc être **sans état** : rien d'important ne doit vivre uniquement dans la mémoire d'une instance. Plusieurs points demandent une attention particulière.

- **Sessions** : une API authentifiée par JWT, comme au chapitre 25, est naturellement sans état. Une application à sessions stocke celles-ci dans Redis ou en base avec Spring Session, plutôt que de compter sur l'affinité de session du répartiteur.
- **Caches locaux** : le cache du chapitre 30 diffère d'une instance à l'autre ; c'est acceptable pour des données qui tolèrent un léger décalage, sinon on passe à un cache partagé.
- **Tâches planifiées** : un `@Scheduled` s'exécute sur chaque instance, donc trois fois. Le chapitre 27 a présenté le verrou partagé, avec ShedLock par exemple, qui garantit une seule exécution.
- **Migrations au démarrage** : Flyway, présenté au chapitre 20, pose un verrou en base, si bien que les instances qui démarrent ensemble appliquent les migrations une seule fois. Mais pendant une mise à jour progressive, l'ancienne et la nouvelle version tournent simultanément sur le nouveau schéma : chaque migration doit rester compatible avec la version précédente, en procédant par étapes, par exemple ajouter une colonne, la remplir, puis supprimer l'ancienne lors d'une version ultérieure. Certaines équipes sortent les migrations du démarrage et les exécutent dans un Job Kubernetes dédié, avant le déploiement.
- **Fichiers** : un fichier écrit sur le disque d'un pod disparaît avec lui ; les documents téléversés vont dans un stockage objet.

## CI/CD et GitOps

La chaîne d'**intégration continue** construit et teste chaque modification ; celle de **déploiement continu** publie une image et met à jour l'environnement. Avec GitHub Actions, un flux minimal ressemble au suivant.

```yaml
name: ci
on:
  push:
    branches: [main]
  pull_request:

jobs:
  construire:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      packages: write
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: "21"
          cache: maven
      - name: Construire et tester
        run: ./mvnw -B verify
      - name: Se connecter au registre
        if: github.ref == 'refs/heads/main'
        uses: docker/login-action@v3
        with:
          registry: ghcr.io
          username: ${{ github.actor }}
          password: ${{ secrets.GITHUB_TOKEN }}
      - name: Construire et publier l'image
        if: github.ref == 'refs/heads/main'
        run: |
          ./mvnw -B spring-boot:build-image -DskipTests \
            -Dspring-boot.build-image.imageName=ghcr.io/exemple/boutique:${{ github.sha }}
          docker push ghcr.io/exemple/boutique:${{ github.sha }}
```

`verify` exécute les tests unitaires et d'intégration, Testcontainers compris, comme le décrivait le chapitre 32. L'image n'est construite que sur la branche principale et porte l'identifiant du commit : chaque version déployée renvoie à un état précis du code, ce qui rend un retour arrière trivial.

Reste à déployer. Plutôt que de lancer `kubectl apply` depuis la CI, l'approche **GitOps** décrit l'état voulu du cluster dans un dépôt Git de manifestes. Un outil comme **Argo CD**, installé dans le cluster, surveille ce dépôt et applique tout écart. Déployer une version revient à modifier l'étiquette d'image dans ce dépôt, par une demande de fusion ou un commit automatique ; revenir en arrière revient à annuler ce commit. L'historique Git devient l'historique des déploiements, et la CI n'a pas besoin d'accès direct au cluster.

| Aspect | SPA statique | Service Spring Boot |
| --- | --- | --- |
| Artefact | dossier de fichiers statiques | jar exécutable ou image Docker |
| Exécution | servie par un CDN ou un serveur web | processus JVM permanent |
| Configuration | figée au build par les variables `VITE_` | injectée au démarrage par l'environnement |
| Mise à jour | remplacement atomique des fichiers | remplacement progressif des instances, sondes, arrêt gracieux |
| Données | aucune côté serveur | migrations de schéma compatibles entre versions |
| Ressources | négligeables | mémoire et processeur à dimensionner |
| Retour arrière | republier les fichiers précédents | revenir à l'image précédente, si le schéma le permet |

<aside class="key-takeaways">

Spring Boot produit un fat jar exécutable par `java -jar`, dont le chargeur lit les dépendances imbriquées dans `BOOT-INF/lib` ; Boot 4 ne fournit plus de script de lancement intégré. Le mode `tools` extrait le jar en couches, de la plus stable à la plus changeante, pour des images Docker qui ne reconstruisent que le code modifié. Un Dockerfile multi-étapes construit avec un JDK et exécute sur un JRE seul, sous un utilisateur non root, avec un `ENTRYPOINT` en forme JSON ; les Cloud Native Buildpacks produisent une image équivalente sans Dockerfile. La configuration vient de l'environnement et les secrets d'un gestionnaire dédié, tandis que `MaxRAMPercentage` adapte le tas à la limite du conteneur en laissant de la place au reste de la JVM. CDS, le cache AOT de la JVM, le traitement AOT de Spring et les images natives GraalVM accélèrent le démarrage, avec des compromis croissants. Sur Kubernetes, un Deployment branche ses sondes sur les groupes Actuator, coordonne arrêt gracieux et délai d'arrêt, et reçoit sa configuration d'une ConfigMap et d'un Secret ; plusieurs instances imposent une application sans état, des tâches planifiées verrouillées et des migrations compatibles avec la version précédente. GitHub Actions construit, teste et publie l'image, et une approche GitOps avec Argo CD fait du dépôt de manifestes la source de vérité des déploiements.

</aside>
