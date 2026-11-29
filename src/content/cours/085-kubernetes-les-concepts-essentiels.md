---
numero: 85
titre: "Kubernetes : les concepts essentiels"
objectif: "Pods, deployments, services, ingress : savoir de quoi parlent les ops."
partie: "IX"
---

Le chapitre 84 a montré les limites de Docker Compose : une seule machine, aucune reprise quand elle tombe, pas de mise à l'échelle. **Kubernetes** répond à ces besoins. C'est un orchestrateur de conteneurs : il répartit des applications sur un ensemble de machines, les relance quand elles échouent, les met à jour progressivement et les rend joignables par le réseau. Son vocabulaire est abondant et peut intimider ; ce chapitre se concentre sur les objets essentiels, ceux dont parlent quotidiennement les équipes d'exploitation : pod, Deployment, Service, Ingress, ConfigMap et Secret, sondes, ressources et namespaces, avec le principe qui les relie tous.

## L'état souhaité et la réconciliation

On ne dit pas à Kubernetes « lance ce conteneur ». On lui décrit un **état souhaité** : trois exemplaires de telle image, avec au plus 512 Mo de mémoire chacun, joignables sous tel nom. Des **contrôleurs** comparent en permanence cet état à la réalité et agissent pour réduire l'écart : si un exemplaire disparaît, ils en créent un autre ; si l'image change, ils remplacent les anciens exemplaires par des nouveaux. Cette **boucle de réconciliation** tourne sans fin, ce qui rend le système autoréparant.

L'analogie avec React est exacte. Un composant décrit l'interface voulue pour un état donné, et React réconcilie le DOM réel avec cette description, sans qu'on écrive les opérations de modification une à une. Kubernetes fait de même avec l'infrastructure : on décrit, il converge. Le chapitre 84 a montré une version minuscule du principe avec `docker compose up` ; Kubernetes l'applique en continu, à grande échelle et à tous ses objets.

## L'architecture d'un cluster

Un **cluster** se compose d'un plan de contrôle et de **nœuds**, les machines qui exécutent les applications.

```javascript
  Plan de contrôle
  ┌──────────────────────────────────────────────┐
  │ serveur d'API ── etcd (état du cluster)      │
  │ ordonnanceur     gestionnaire de contrôleurs │
  └──────────────────────────────────────────────┘
          │ API
  Nœud 1 ─┼──────────────── Nœud 2 ─────────────
  kubelet, containerd      kubelet, containerd
  kube-proxy               kube-proxy
  [pod] [pod]              [pod] [pod] [pod]
```

Le **serveur d'API** est la porte d'entrée unique : toute lecture et toute modification passent par lui. Il conserve l'état du cluster dans **etcd**, la base clé-valeur répliquée par Raft présentée au chapitre 70. L'**ordonnanceur** choisit le nœud de chaque nouveau pod selon les ressources disponibles et les contraintes. Le **gestionnaire de contrôleurs** fait tourner les boucles de réconciliation. Sur chaque nœud, le **kubelet** reçoit les pods qui lui sont attribués, les fait démarrer par l'environnement d'exécution, généralement containerd (chapitre 82), et rapporte leur état ; **kube-proxy** programme les règles réseau des Services. Tous ces composants communiquent par l'API : aucun ne parle directement à un autre, ce qui rend l'ensemble extensible.

## kubectl et les manifestes

L'outil en ligne de commande `kubectl` est la télécommande du cluster : chaque commande se traduit en appels à l'API. Il trouve l'adresse du cluster et ses identifiants dans un fichier **kubeconfig**, qui peut décrire plusieurs clusters ; le contexte courant indique lequel on pilote, et une erreur de contexte est une cause classique de commande lancée sur la production au lieu du test.

Les objets se décrivent dans des **manifestes Kubernetes**, des fichiers YAML qui portent chacun un `apiVersion`, un `kind`, des `metadata` (nom, namespace, étiquettes) et une `spec`, l'état souhaité. On les applique avec `kubectl apply -f`, qui crée ou met à jour l'objet. Le cluster complète l'objet d'un champ `status`, l'état observé. Ces fichiers versionnés dans Git sont le point de départ du GitOps (chapitre 91).

## Le pod

Le **pod** est la plus petite unité que Kubernetes exécute : un ou plusieurs conteneurs qui partagent le même espace de noms réseau (chapitre 82), donc la même adresse IP et le même `localhost`, et qui peuvent partager des volumes. Le plus souvent, un pod contient un seul conteneur applicatif. Un second conteneur, dit **sidecar**, l'accompagne quand une fonction doit vivre à ses côtés : un agent qui expédie les journaux, un proxy de maillage de services. Un **conteneur d'initialisation** peut s'exécuter jusqu'au bout avant les autres, pour préparer un fichier ou attendre une dépendance.

Le pod est **éphémère** et interchangeable. Il reçoit une adresse IP à sa création et la perd à sa destruction ; s'il est recréé, il en a une autre. On ne crée presque jamais un pod directement : on décrit un objet de plus haut niveau qui les fabrique.

## Deployment et ReplicaSet

Le **Deployment** décrit une application sans état : l'image, le nombre d'exemplaires, la façon de les mettre à jour. Il délègue à un **ReplicaSet** le maintien du bon nombre de pods.

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api
spec:
  replicas: 3
  selector:
    matchLabels: { app: api }
  template:
    metadata:
      labels: { app: api }
    spec:
      containers:
        - name: api
          image: registre.exemple.test/api:1.4.2
          ports:
            - containerPort: 8080
          resources:
            requests: { cpu: 250m, memory: 384Mi }
            limits: { memory: 512Mi }
          readinessProbe:
            httpGet: { path: /sante/pret, port: 8080 }
          livenessProbe:
            httpGet: { path: /sante/vivant, port: 8080 }
```

Les **étiquettes** (`app: api`) relient les objets entre eux : le Deployment reconnaît ses pods par leur étiquette, comme le fera le Service. Si un pod plante, le kubelet redémarre son conteneur, avec une attente croissante en cas d'échecs répétés, l'état `CrashLoopBackOff` bien connu. Si on supprime un pod à la main, le ReplicaSet constate qu'il en manque un et le recrée aussitôt : supprimer un pod est d'ailleurs une façon courante de le redémarrer. Pour vraiment arrêter l'application, on modifie l'état souhaité, par exemple avec `kubectl scale deployment api --replicas=0`.

Quand l'image change, le Deployment crée un nouveau ReplicaSet et procède par **mise à jour progressive** : il démarre de nouveaux pods, attend qu'ils soient prêts, puis retire les anciens, dans la limite des paramètres `maxSurge` et `maxUnavailable`. `kubectl rollout undo` revient à la version précédente. Le chapitre 87 détaille cette stratégie et ses alternatives.

## Le Service et la découverte

Puisque les pods changent d'adresse, les clients ont besoin d'un point d'entrée stable. Le **Service** fournit une adresse IP virtuelle et un nom DNS fixes devant l'ensemble des pods qui portent une étiquette donnée, et répartit les connexions entre ceux qui sont prêts.

```yaml
apiVersion: v1
kind: Service
metadata:
  name: api
spec:
  selector: { app: api }
  ports:
    - port: 80
      targetPort: 8080
```

C'est la **découverte de services** évoquée dès le chapitre 66 : un autre pod du même namespace joint simplement `http://api`, et depuis un autre namespace `api.boutique`, le nom complet étant `api.boutique.svc.cluster.local`. Le DNS interne du cluster, généralement CoreDNS, résout ces noms. Pour que les noms courts fonctionnent, chaque pod reçoit un fichier `/etc/resolv.conf` avec plusieurs domaines de recherche et l'option `ndots:5` : un nom qui contient moins de cinq points est d'abord essayé avec chaque suffixe de recherche (chapitre 81). Un appel à un domaine externe comme `api.fournisseur.test` produit ainsi plusieurs requêtes DNS vaines avant la bonne. Pour les appels externes fréquents, écrire le nom avec un point final, qui le rend absolu, ou réduire `ndots` dans la configuration du pod supprime ces allers-retours.

Le type par défaut, **ClusterIP**, n'est joignable que depuis le cluster. **NodePort** ouvre un port sur chaque nœud, et **LoadBalancer** demande au fournisseur cloud un répartiteur de charge externe (chapitre 10). Une affinité de connexion, qui renvoie un même client vers le même pod, peut être activée, mais une application sans état n'en a pas besoin.

## L'Ingress

Exposer chaque service par son propre répartiteur de charge coûterait cher. L'**Ingress** décrit des règles de routage HTTP : tel nom d'hôte et tel chemin vont vers tel Service, avec la terminaison TLS. Ces règles sont appliquées par un **contrôleur d'Ingress**, un proxy inverse qui tourne dans le cluster (nginx, Traefik ou un équivalent), lui-même exposé par un seul Service de type LoadBalancer. La Gateway API, plus récente, généralise ce modèle en séparant les rôles de l'équipe plateforme et des équipes applicatives. Quand le trafic entre par un autre chemin, par exemple un tunnel sortant vers un service d'accès en périphérie du réseau, qui joint directement les Services internes, l'Ingress n'est pas nécessaire : certaines distributions permettent alors de désactiver le contrôleur fourni par défaut.

## Configuration et secrets

Le **ConfigMap** stocke une configuration non sensible, injectée dans les pods sous forme de variables d'environnement ou de fichiers montés. Le **Secret** fait de même pour les données sensibles, mais son nom est trompeur : ses valeurs sont seulement **encodées en base64**, ce qui n'est pas un chiffrement. Toute personne autorisée à lire les Secrets du namespace les décode avec `base64 -d`, et ils sont stockés en clair dans etcd si le chiffrement au repos n'est pas activé. Leur protection repose donc sur le contrôle d'accès (RBAC), sur le chiffrement d'etcd et, souvent, sur un gestionnaire de secrets externe dont un opérateur synchronise les valeurs dans le cluster (chapitre 34). Un Secret ne doit jamais être versionné tel quel dans Git ; on y place au mieux une version chiffrée.

Comme pour l'application monopage du chapitre 83, cette séparation permet de promouvoir la même image dans tous les environnements : seuls les ConfigMaps et les Secrets diffèrent.

## Ressources : requêtes et limites

Chaque conteneur déclare des **requêtes** et des **limites**. La requête est la quantité garantie : l'ordonnanceur ne place un pod que sur un nœud qui dispose de la somme de ses requêtes. La limite est le plafond, appliqué par les cgroups du chapitre 82. Les deux ressources se comportent différemment. Le processeur est compressible : un conteneur qui atteint sa limite est **bridé**, il ralentit sans mourir, avec les latences imprévisibles décrites au chapitre 74. La mémoire ne l'est pas : un conteneur qui dépasse sa limite est tué par l'OOM killer, le pod affiche `OOMKilled` et le code 137 (chapitre 75), puis il est redémarré.

Les unités se lisent ainsi : `250m` vaut un quart de cœur, `512Mi` vaut 512 mébioctets. Une pratique répandue consiste à fixer une requête de processeur réaliste sans limite de processeur, pour éviter le bridage, et une limite de mémoire égale ou proche de la requête, pour que la consommation reste prévisible. Pour la JVM, le tas se règle en pourcentage de la limite avec `MaxRAMPercentage` (chapitre 75). Selon ces réglages, le pod reçoit une **classe de qualité de service** (garantie, adaptable ou au mieux), qui décide de l'ordre d'éviction quand un nœud manque de mémoire. Un pod sans requête est le premier sacrifié.

## Les sondes

L'instruction `HEALTHCHECK` des images, utile avec Compose (chapitre 84), est ignorée par Kubernetes, qui utilise ses propres **sondes**, déclarées dans le manifeste et exécutées par le kubelet.

- **Sonde de disponibilité** (readiness) : le pod est-il prêt à recevoir du trafic ? Tant qu'elle échoue, le pod est retiré des Services, sans être redémarré. Elle protège le démarrage et les surcharges passagères.
- **Sonde de vitalité** (liveness) : le processus est-il encore capable de fonctionner ? Si elle échoue plusieurs fois, le kubelet redémarre le conteneur. Elle sert à sortir d'un interblocage ou d'un état irrécupérable.
- **Sonde de démarrage** (startup) : tant qu'elle n'a pas réussi, les deux autres sont suspendues, ce qui laisse à une application lente à démarrer le temps de s'initialiser sans être tuée.

Spring Boot Actuator fournit directement deux points d'accès adaptés aux sondes de vitalité et de disponibilité. Le piège classique est une **sonde de vitalité qui vérifie la base de données** : quand la base tombe, tous les pods échouent à la sonde et sont redémarrés en boucle, ce qui ne répare rien et aggrave la panne, une cascade au sens du chapitre 73. La vitalité ne doit vérifier que le processus lui-même ; les dépendances relèvent, avec prudence, de la disponibilité.

## L'arrêt d'un pod

Quand un pod doit s'arrêter, pour une mise à jour ou une réduction du nombre d'exemplaires, Kubernetes le retire des Services et lui envoie SIGTERM. L'application dispose alors d'un **délai de grâce** de 30 secondes par défaut (`terminationGracePeriodSeconds`) pour terminer ses requêtes en cours, après quoi elle reçoit SIGKILL, comme l'a décrit le chapitre 79. Le retrait des Services se propage aux nœuds en parallèle de l'envoi du signal : pendant un court instant, des connexions peuvent encore arriver sur un pod qui s'arrête. Un crochet `preStop` qui attend quelques secondes, ou une application qui continue à servir brièvement après SIGTERM, évite les erreurs pendant les déploiements. Il faut aussi que le programme soit le PID 1 et reçoive le signal, d'où la forme tableau de l'`ENTRYPOINT` (chapitre 83).

## Mise à l'échelle

Le nombre d'exemplaires peut s'ajuster automatiquement. L'**autoscaler horizontal de pods** (HPA) lit l'utilisation du processeur ou de la mémoire, rapportée aux requêtes, via le serveur de métriques du cluster, ou une métrique applicative, et modifie le champ `replicas` du Deployment pour viser une cible, par exemple 70 % du processeur demandé. L'autoscaler de cluster ajoute ou retire des nœuds quand des pods ne trouvent pas de place ou que des nœuds restent vides. La mise à l'échelle horizontale suppose une application sans état, dont l'état de connexion et les données vivent dans une base ou un cache partagés ; la partie consacrée à l'observabilité et à la performance revient sur la scalabilité.

## Stockage et applications avec état

Le système de fichiers d'un conteneur est éphémère. Un **volume** Kubernetes, comme celui du chapitre 82, est un stockage monté dans le pod, qui peut être temporaire et partagé entre ses conteneurs ou persistant. Pour la persistance, le pod réclame un espace par une **PersistentVolumeClaim** (taille, mode d'accès), que le cluster satisfait avec un volume persistant, souvent un disque réseau du fournisseur cloud. Le **StatefulSet** gère les applications avec état, comme une base de données répliquée : chaque pod garde un nom stable (`db-0`, `db-1`) et son propre volume. Exploiter soi-même une base dans Kubernetes reste exigeant ; beaucoup d'équipes préfèrent une base managée, présentée dans la partie consacrée au cloud. D'autres objets complètent la panoplie : le **DaemonSet** place un pod sur chaque nœud (agent de journaux ou de supervision), le **Job** et le **CronJob** exécutent des tâches ponctuelles ou planifiées.

## Namespaces et droits

Un **namespace Kubernetes** est un dossier logique qui regroupe des objets : une application, une équipe ou un environnement. Il délimite les noms, les droits et les quotas de ressources. Il n'a **rien à voir** avec les espaces de noms du noyau Linux du chapitre 82 : ce n'est pas un mécanisme d'isolation des processus, et deux pods de namespaces différents peuvent par défaut communiquer librement, sauf si des politiques réseau l'interdisent. Les commandes s'appliquent au namespace courant ; `kubectl get pods -A` les liste tous, y compris `kube-system`, où vivent les composants du cluster.

Le **RBAC** attribue des droits par rôle : un rôle autorise des verbes (`get`, `list`, `create`, `delete`) sur des types d'objets, et une liaison l'accorde à un utilisateur ou à un compte de service. Un pod s'exécute sous un **compte de service** Kubernetes, dont les droits doivent rester minimaux, selon le principe déjà vu au chapitre 76.

## Distributions et premiers pas

Kubernetes existe sous de nombreuses distributions. Les offres managées des fournisseurs cloud gèrent le plan de contrôle. Pour le poste de développement, kind ou minikube créent un cluster dans des conteneurs ou une machine virtuelle. Pour une petite machine, une distribution allégée comme k3s regroupe tous les composants en un seul programme et peut remplacer etcd par une base plus simple, tout en restant conforme : ce qui s'apprend dessus vaut pour un grand cluster. L'empreinte reste réelle : sur un ordinateur de 4 Go, le serveur k3s et containerd occupent ensemble de l'ordre de 800 Mo avant toute application. Pour accéder ponctuellement à une interface d'administration non exposée, `kubectl port-forward` ouvre un tunnel temporaire entre un port local et un Service ; quand la commande s'arrête, l'accès disparaît.

```bash
$ kubectl get pods -n boutique
NAME                   READY  STATUS            RESTARTS
api-7d9f8c6b5d-4kq2x   1/1    Running           0
api-7d9f8c6b5d-9wz7m   0/1    CrashLoopBackOff  6
$ kubectl describe pod api-7d9f8c6b5d-9wz7m -n boutique
$ kubectl logs api-7d9f8c6b5d-9wz7m --previous
$ kubectl port-forward svc/argocd-server 8443:443 -n argocd
```

`describe` affiche les événements du pod (image introuvable, sonde en échec, mémoire dépassée), et `logs --previous` les journaux du conteneur avant son dernier redémarrage : ce sont les deux premiers réflexes de diagnostic.

## Pièges courants

Le premier piège est l'**absence de requêtes et de limites**, qui rend l'ordonnancement aveugle et fait des pods les premières victimes d'éviction. Le deuxième est la **sonde de vitalité qui teste les dépendances** et redémarre tout le parc quand la base faiblit. Le troisième est l'**absence de sonde de disponibilité**, qui envoie du trafic à un pod encore en démarrage. Le quatrième est de **croire un Secret chiffré**. Le cinquième est l'étiquette **`latest`** dans un Deployment, qui empêche de savoir quelle version tourne et de revenir en arrière. Le sixième est l'**arrêt brutal** d'une application qui ignore SIGTERM ou dont le délai de grâce est trop court. Le septième est la **limite de processeur trop basse**, source de bridage et de latences. Le dernier est le **mauvais contexte kubeconfig**, qui envoie une commande destructrice au mauvais cluster.

## Côté frontend

Une application monopage se déploie dans Kubernetes comme n'importe quel service : un Deployment de l'image nginx non privilégiée du chapitre 83, un Service, et une règle d'Ingress qui envoie `/` au frontend et `/api` au backend, sous la même origine, ce qui supprime le besoin de CORS. La configuration propre à l'environnement se monte depuis un ConfigMap sous forme de fichier `config.json`, lu par l'application au démarrage : la même image passe du test à la production. Pour un serveur de rendu ou un BFF en Node, les sondes et l'arrêt propre s'appliquent comme pour un backend Java : un point d'accès de disponibilité, et un gestionnaire de SIGTERM qui ferme le serveur HTTP. Enfin, la mise à jour progressive fait coexister pendant quelques instants l'ancienne et la nouvelle version : un navigateur qui a chargé l'ancien `index.html` peut demander un fragment JavaScript qui n'existe plus. Garder les fichiers à empreinte de la version précédente disponibles, ou proposer un rechargement quand un fragment est introuvable, évite les erreurs pendant les déploiements.

<aside class="retenir">

Kubernetes est un orchestrateur déclaratif : on décrit un état souhaité dans des manifestes, et des contrôleurs réconcilient sans cesse la réalité avec cette description, comme React réconcilie le DOM. Le plan de contrôle (serveur d'API, etcd, ordonnanceur, contrôleurs) pilote des nœuds où le kubelet fait tourner les pods. Le pod, éphémère, regroupe des conteneurs qui partagent le réseau ; le Deployment maintient le nombre d'exemplaires et fait des mises à jour progressives ; le Service donne un nom et une adresse stables devant des pods sélectionnés par étiquette, résolus par le DNS du cluster avec `ndots:5` ; l'Ingress route le HTTP depuis l'extérieur. ConfigMaps et Secrets portent la configuration, les Secrets étant seulement encodés en base64. Les requêtes servent à l'ordonnancement, les limites s'appliquent par les cgroups : bridage pour le processeur, OOMKilled pour la mémoire. Les sondes de disponibilité, de vitalité et de démarrage remplacent `HEALTHCHECK`, et la vitalité ne doit pas tester les dépendances. L'arrêt passe par SIGTERM et un délai de grâce de 30 secondes. L'HPA ajuste le nombre de pods, les PersistentVolumeClaims et StatefulSets gèrent l'état, et les namespaces Kubernetes, simples dossiers logiques, délimitent noms et droits RBAC.

</aside>
