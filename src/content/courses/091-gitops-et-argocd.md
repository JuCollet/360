---
number: 91
title: "GitOps et ArgoCD"
goal: "Comprendre le déploiement piloté par Git et le rôle d'ArgoCD dans la chaîne CI/CD."
part: "IX"
---

Le chapitre 86 a distingué deux façons de livrer une application à un environnement : le pipeline qui pousse le changement vers le cluster, et un agent placé dans le cluster qui tire lui-même l'état souhaité. Le **GitOps** généralise le second modèle : Git devient la source de vérité de ce qui doit tourner, et un contrôleur réconcilie en permanence le cluster avec le dépôt. Ce chapitre décrit ses principes, compare les modèles poussé et tiré, présente ArgoCD, l'outil le plus répandu, avec son objet Application, la synchronisation, l'autoréparation et le retour en arrière, puis l'organisation des dépôts, la promotion entre environnements, les secrets, le passage à l'échelle et l'utilisation sur une petite machine.

## Les principes du GitOps

Le GitOps repose sur quatre principes, formalisés par un groupe de travail de la fondation qui héberge Kubernetes. L'état souhaité est **déclaratif** : on décrit ce qui doit exister, comme les manifestes du chapitre 85, et non les commandes pour y parvenir. Il est **versionné et immuable** : il vit dans Git, avec un historique complet, et chaque version est identifiée par l'empreinte de son commit (chapitre 89). Il est **tiré automatiquement** : un agent récupère les changements lui-même, sans qu'un humain ou un pipeline n'intervienne sur le système cible. Enfin, il est **réconcilié en continu** : l'agent compare sans cesse l'état réel à l'état souhaité et corrige les écarts.

L'analogie avec le frontend est directe. Git joue le rôle de l'état d'un composant contrôlé, le cluster celui du DOM, et l'agent GitOps celui de la réconciliation de React : on ne modifie pas le DOM à la main, on modifie l'état, et le moteur fait converger l'affichage. La conséquence est la même : toute modification faite directement sur le résultat sera écrasée au prochain rendu.

## Poussé ou tiré

Dans le **modèle poussé**, le pipeline de CI, après avoir construit et publié l'image, exécute lui-même `kubectl apply` ou `helm upgrade` contre le cluster. C'est simple, mais le pipeline doit détenir des **identifiants d'administration du cluster**, ce qui en fait une cible de choix (chapitre 35) ; le cluster doit être joignable depuis la CI, ce qui impose souvent d'exposer son API ; et rien ne garantit que le cluster reste ensuite conforme à ce qui a été appliqué, puisque personne ne vérifie après le déploiement.

Dans le **modèle tiré**, un agent installé dans le cluster surveille le dépôt de configuration et applique les changements. La CI se contente de construire l'image et de modifier un fichier dans Git ; elle n'a aucun accès au cluster. Le cluster, lui, n'a besoin que d'un accès sortant en lecture vers le dépôt et le registre d'images, ce qui fonctionne aussi derrière un pare-feu ou sur une machine sans adresse publique.

```javascript
Modèle poussé
  CI ──build──► registre
  CI ──kubectl apply (droits admin)──► cluster

Modèle tiré (GitOps)
  CI ──build──► registre
  CI ──commit de la nouvelle étiquette──► dépôt Git
  cluster : agent ◄──lecture── dépôt Git
            agent ──applique──► objets du cluster
```

Le modèle tiré apporte en plus la **détection de dérive** et l'**audit** : la question « qu'est-ce qui tourne en production, et depuis quand ? » se répond en lisant Git, et toute modification passe par une demande de fusion relue, comme pour l'infrastructure as code du chapitre 88.

## ArgoCD et ses composants

ArgoCD est un contrôleur GitOps pour Kubernetes, lui-même déployé dans le cluster sous forme de plusieurs composants. Le **serveur** fournit l'interface web, l'API et l'outil en ligne de commande. Le **serveur de dépôts** clone les dépôts Git et génère les manifestes finaux, en appliquant au besoin Kustomize ou Helm. Le **contrôleur d'applications** est le cœur du système : il compare en permanence les manifestes générés aux objets présents dans le cluster et applique les différences. Un **Redis** sert de cache aux deux précédents. Le **contrôleur d'ensembles d'applications** génère plusieurs applications à partir d'un modèle. Deux composants sont facultatifs : **Dex**, qui assure la connexion par authentification unique auprès d'un fournisseur d'identité (chapitre 31), et le contrôleur de **notifications**, qui envoie des alertes sur une messagerie lors des synchronisations ou des échecs.

## L'objet Application

ArgoCD étend l'API de Kubernetes avec ses propres types d'objets. Le principal est l'**Application**, qui relie une source dans Git à une destination dans un cluster.

```yaml
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: boutique-prod
  namespace: argocd
spec:
  project: boutique
  source:
    repoURL: https://git.exemple.test/ops/deploiements.git
    targetRevision: main
    path: boutique/overlays/prod
  destination:
    server: https://kubernetes.default.svc
    namespace: boutique
  syncPolicy:
    automated:
      prune: true
      selfHeal: true
    syncOptions:
      - CreateNamespace=true
```

La **source** désigne le dépôt, la révision suivie (une branche, une étiquette ou une empreinte de commit) et le répertoire des manifestes. La **destination** désigne le cluster et le namespace Kubernetes. La **politique de synchronisation** décide du comportement : sans le bloc `automated`, ArgoCD se contente de signaler les écarts et attend qu'un humain lance la synchronisation ; avec lui, il applique automatiquement. L'option `prune` supprime du cluster les objets qui ont disparu de Git ; sans elle, un Deployment retiré du dépôt continuerait de tourner indéfiniment. L'option `selfHeal` corrige les modifications faites directement dans le cluster.

Le fait que l'Application soit elle-même un objet Kubernetes décrit en YAML a une conséquence intéressante : la configuration d'ArgoCD peut à son tour être versionnée dans Git et gérée par ArgoCD.

## Synchronisation et santé

ArgoCD affiche deux états indépendants pour chaque application. L'**état de synchronisation** indique si le cluster correspond à Git : `Synced` ou `OutOfSync`, avec le détail des différences, objet par objet et champ par champ. L'**état de santé** indique si les objets fonctionnent : `Healthy`, `Progressing` pendant une mise à jour progressive, `Degraded` si des pods échouent ou si un Deployment n'atteint pas le nombre de répliques disponibles, `Missing` si un objet attendu n'existe pas. Une application peut être synchronisée mais dégradée, par exemple quand la nouvelle image démarre en boucle (CrashLoopBackOff, chapitre 85) : Git a bien été appliqué, mais le résultat ne fonctionne pas.

Par défaut, ArgoCD interroge les dépôts toutes les trois minutes environ ; un **webhook** envoyé par la plateforme Git à chaque push déclenche une vérification immédiate. L'ordre d'application se règle par des **vagues de synchronisation** : une annotation numérote les objets, et ArgoCD attend que chaque vague soit en bonne santé avant de passer à la suivante, par exemple un ConfigMap, puis la base, puis l'application. Les **crochets de synchronisation** exécutent un Job avant ou après l'application des manifestes ; c'est l'endroit naturel pour lancer les migrations de schéma, à condition qu'elles soient compatibles avec l'ancienne version encore en service (expansion puis contraction, chapitre 87).

## Modification manuelle et autoréparation

Que se passe-t-il si quelqu'un modifie un Deployment à la main avec `kubectl edit`, par exemple pour augmenter la mémoire pendant un incident ? ArgoCD détecte aussitôt l'écart et marque l'application `OutOfSync`. Si l'**autoréparation** est active, il réapplique la version de Git en quelques secondes et la modification disparaît ; sinon, l'écart reste visible jusqu'à la prochaine synchronisation, qui l'écrasera. Dans les deux cas, la bonne pratique est la même que pour Terraform : toute modification passe par Git, y compris en urgence, avec un commit direct si la procédure d'incident l'autorise.

Certains champs sont légitimement modifiés par d'autres acteurs. Le nombre de répliques d'un Deployment piloté par un HPA (chapitre 85) change en fonction de la charge ; si le manifeste fixe `replicas`, ArgoCD et l'autoscaler se battraient en permanence. On retire alors ce champ du manifeste, ou l'on déclare à ArgoCD de l'ignorer dans la comparaison, exactement comme l'attribut ignoré de Terraform pour la dérive.

## Revenir en arrière

Avec le GitOps, revenir à la version précédente est d'abord une opération Git : un `git revert` du commit qui a changé l'étiquette de l'image (chapitre 89) crée un nouveau commit qui rétablit l'ancienne valeur, et ArgoCD l'applique comme n'importe quel changement. L'historique reste vrai et l'annulation est elle-même tracée et relue. ArgoCD propose aussi un bouton de retour à une révision précédemment synchronisée ; il est utile en urgence, mais il désactive la synchronisation automatique, puisque le cluster ne correspond alors plus à Git, et il faut ensuite reporter le retour dans le dépôt. La règle reste que Git doit décrire ce qui tourne.

Ce retour en arrière ne concerne que les manifestes. Une migration de base déjà appliquée, des messages déjà publiés ou des courriels déjà envoyés ne reviennent pas en arrière ; c'est pourquoi le chapitre 87 insistait sur la compatibilité entre versions et sur la correction en avant pour les actions irréversibles.

## Organiser les dépôts

La pratique recommandée sépare le **dépôt de code** de l'application et le **dépôt de configuration**, qui contient les manifestes de déploiement. La séparation évite qu'un commit de déploiement déclenche à nouveau la CI de l'application, en boucle ; elle permet des droits différents, puisque tous les développeurs ne doivent pas pouvoir modifier la production ; et elle donne un historique des déploiements lisible, sans le bruit des commits de code. Pour une petite équipe, un répertoire dédié dans le même dépôt peut suffire, à condition d'exclure ce répertoire des déclencheurs de la CI.

Dans le dépôt de configuration, les différences entre environnements se gèrent avec **Kustomize** ou **Helm**. Kustomize part d'une **base** commune et applique des **surcouches** par environnement qui ne contiennent que les différences : nombre de répliques, ressources, étiquette d'image, noms de domaine. Helm produit les manifestes à partir de **modèles** et d'un fichier de valeurs par environnement, et sert surtout à installer des logiciels tiers empaquetés en charts.

```javascript
deploiements/
└── boutique/
    ├── base/
    │   ├── deployment.yaml
    │   ├── service.yaml
    │   └── kustomization.yaml
    └── overlays/
        ├── preprod/
        │   └── kustomization.yaml   1 réplique
        └── prod/
            └── kustomization.yaml   3 répliques, limites
```

Une erreur fréquente est d'utiliser une **branche Git par environnement**, `preprod` et `prod`, et de promouvoir par fusion entre elles. Ces branches divergent vite, les fusions emportent des changements non voulus, et les différences entre environnements deviennent invisibles. Des répertoires par environnement sur une seule branche rendent ces différences explicites et relisibles.

## Promotion entre environnements

Le GitOps applique naturellement le principe de l'artefact construit une fois et promu (chapitre 86). La CI construit l'image, la publie avec une étiquette immuable, idéalement l'empreinte du commit, puis ouvre une demande de fusion, ou fait directement un commit, qui modifie l'étiquette dans la surcouche de préproduction. ArgoCD déploie. Après validation, une seconde demande de fusion reporte la même étiquette dans la surcouche de production. La promotion est donc une modification de fichier, relue et tracée, qui fait passer d'un environnement à l'autre exactement la même image.

```bash
$ cd deploiements/boutique/overlays/preprod
$ kustomize edit set image \
    registre.exemple.test/boutique=registre.exemple.test/\
boutique:3f9c2a1
$ git commit -am "boutique : preprod en 3f9c2a1"
$ git push
```

Des outils automatisent cette étape : un composant comme Argo CD Image Updater surveille le registre et met à jour l'étiquette dans Git quand une nouvelle image correspond à une règle. Il convient bien aux environnements de développement ; pour la production, une demande de fusion explicite reste préférable, parce qu'elle laisse une décision humaine et une trace relue.

## La chaîne complète

Une chaîne de livraison GitOps typique pour un service conteneurisé enchaîne ces étapes :

1. **Push** : le développeur fusionne une demande de fusion dans le dépôt de code.
2. **Construction** : la CI exécute les tests, construit l'image pour les architectures nécessaires, par exemple `linux/amd64` et `linux/arm64` (chapitre 83), et la publie dans un registre.
3. **Mise à jour de la configuration** : la CI modifie l'étiquette de l'image dans le dépôt de configuration.
4. **Synchronisation** : ArgoCD détecte le nouveau commit et applique le Deployment modifié.
5. **Déploiement** : Kubernetes remplace progressivement les anciens pods par les nouveaux, en s'appuyant sur les sondes de disponibilité (chapitre 85).
6. **Exposition** : le trafic arrive au Service par un Ingress, un répartiteur de charge ou un tunnel sortant, qui permet d'exposer un cluster sans adresse publique ni port ouvert.

Chaque maillon a un rôle unique : la CI ne parle jamais au cluster, et le cluster ne fait confiance qu'au dépôt de configuration et au registre.

## Les secrets

Puisque tout l'état souhaité vit dans Git, la question des secrets se pose immédiatement. Un Secret Kubernetes n'est qu'encodé en base64 (chapitre 85) : le versionner en clair revient à publier le mot de passe. Trois approches existent. Les **secrets scellés** chiffrent le secret avec une clé publique dont seul un contrôleur du cluster détient la clé privée ; le fichier chiffré peut être versionné sans risque. **SOPS** chiffre les valeurs d'un fichier YAML avec une clé gérée par un KMS (chapitre 33), et ArgoCD les déchiffre au moment de générer les manifestes grâce à un greffon. L'**opérateur de secrets externes** ne place dans Git qu'une référence vers un gestionnaire de secrets (chapitre 34) et crée le Secret dans le cluster en le lisant à la source ; c'est l'approche qui facilite le plus la rotation, puisque le secret n'est jamais copié dans le dépôt.

## Passer à l'échelle

Quand le nombre d'applications grandit, déclarer chaque Application à la main devient fastidieux. Le motif **app of apps** crée une application racine dont les manifestes sont eux-mêmes des objets Application : ajouter un service revient à ajouter un fichier. L'**ensemble d'applications** (ApplicationSet) va plus loin et génère des applications à partir de **générateurs** : un par répertoire du dépôt, un par cluster enregistré, un par demande de fusion ouverte, ou leur combinaison. Un même modèle déploie ainsi un service dans dix clusters, ou crée un environnement d'aperçu pour chaque demande de fusion et le supprime à sa fermeture.

Les **projets** d'ArgoCD encadrent les droits : un projet limite les dépôts sources autorisés, les clusters et namespaces de destination, et les types d'objets qu'une équipe peut créer, et s'appuie sur le RBAC pour dire qui peut synchroniser quoi. Une même instance d'ArgoCD peut gérer plusieurs clusters, ou l'on peut installer une instance par cluster pour limiter l'impact d'une panne. **Flux**, l'autre grand outil GitOps, suit les mêmes principes avec une approche plus modulaire et sans interface web intégrée.

## Livraison progressive et infrastructure

Le GitOps se combine avec les stratégies de déploiement du chapitre 87. **Argo Rollouts** remplace le Deployment par un objet Rollout qui décrit des étapes de canari ou de bleu-vert, avec analyse automatique des métriques ; ArgoCD synchronise le Rollout depuis Git, et Argo Rollouts pilote la progression et le retour en arrière automatique si les indicateurs se dégradent. Le routage fin du trafic entre versions peut s'appuyer sur un Ingress ou sur un maillage de services, dont les sidecars appliquent aussi délais, nouveaux essais et disjoncteurs (chapitre 73) ; la partie consacrée à l'observabilité reviendra sur les métriques qui alimentent ces décisions.

Le même modèle s'étend à l'infrastructure. Avec **Crossplane** (chapitre 88), une base de données managée ou un compartiment de stockage se décrivent comme des objets Kubernetes ; ArgoCD les synchronise depuis Git, et les contrôleurs de Crossplane les créent et les réconcilient chez le fournisseur cloud. L'application et son infrastructure suivent alors le même flux : demande de fusion, relecture, synchronisation, détection de dérive.

## Sur une petite machine

ArgoCD fonctionne aussi sur une distribution allégée comme k3s installée sur une petite machine, par exemple un ordinateur monocarte. La mémoire devient alors la ressource rare : une installation complète d'ArgoCD occupe plusieurs centaines de mégaoctets, et ses composants s'ajoutent à ceux du cluster lui-même. On réduit l'empreinte en ramenant à zéro les répliques des composants facultatifs, Dex et les notifications, inutiles pour un seul utilisateur, et en fixant des requêtes et limites modestes. Il existe aussi un mode minimal, sans interface web ni gestion multi-utilisateur, piloté uniquement par l'outil en ligne de commande.

L'interface web n'a pas besoin d'être exposée sur Internet : un `kubectl port-forward` vers le Service du serveur (chapitre 85) la rend accessible depuis le poste local le temps d'une consultation. Le mot de passe administrateur initial est stocké dans un Secret du namespace d'ArgoCD ; on le lit une fois, on le change, puis on supprime ce Secret.

## Pièges courants

Le premier piège est la **modification manuelle** du cluster, écrasée à la prochaine synchronisation. Le deuxième est d'activer la synchronisation automatique **sans `prune`**, ce qui laisse des objets orphelins tourner indéfiniment, ou au contraire d'activer `prune` sans comprendre qu'un fichier supprimé par erreur supprime l'objet en production. Le troisième est le **secret en clair** dans le dépôt. Le quatrième est la **branche par environnement**. Le cinquième est le combat entre ArgoCD et un **autoscaler** sur le nombre de répliques. Le sixième est l'étiquette d'image **mobile** comme `latest`, qui rend le contenu de Git ambigu : le dépôt ne change pas, mais ce qui tourne change. Le septième est de **confondre synchronisé et sain**. Le dernier est de laisser la CI garder des droits sur le cluster « au cas où », ce qui annule le bénéfice de sécurité du modèle tiré.

## Côté frontend

Une application monopage servie par un conteneur nginx (chapitre 83) se déploie par GitOps comme n'importe quel service : la CI construit l'image, met à jour son étiquette dans le dépôt de configuration, et ArgoCD la déploie. Le fichier `config.json` chargé à l'exécution se génère à partir d'un ConfigMap par environnement, défini dans la surcouche Kustomize correspondante : l'adresse de l'API de préproduction et celle de production sont visibles côte à côte dans Git, et la même image est promue d'un environnement à l'autre.

Les **environnements d'aperçu** du chapitre 86 trouvent une mise en œuvre élégante avec un ensemble d'applications dont le générateur suit les demandes de fusion : chaque demande ouverte obtient son déploiement, avec une adresse dédiée, et la fermeture de la demande le supprime. Enfin, l'analogie fondatrice mérite d'être retenue : un développeur React qui accepte de ne jamais modifier le DOM directement a déjà adopté l'état d'esprit du GitOps, appliqué ici à un cluster entier.

<aside class="key-takeaways">

Le GitOps fait de Git la source de vérité de l'état souhaité, déclaratif, versionné, tiré automatiquement et réconcilié en continu. Le modèle tiré retire à la CI tout accès au cluster, fonctionne derrière un pare-feu, détecte la dérive et fait de l'historique Git le journal des déploiements. ArgoCD se compose d'un serveur, d'un serveur de dépôts, d'un contrôleur d'applications, d'un cache Redis, d'un contrôleur d'ensembles d'applications et de composants facultatifs (Dex, notifications). L'objet Application relie une source Git à une destination ; la synchronisation automatique, `prune` et `selfHeal` règlent son comportement. L'état de synchronisation et l'état de santé sont distincts. Les modifications manuelles sont écrasées ; les champs gérés par un autoscaler doivent être ignorés. Le retour en arrière se fait par un `git revert`. On sépare code et configuration, on gère les environnements par Kustomize ou Helm dans des répertoires et non des branches, et l'on promeut la même image par un changement d'étiquette relu. Les secrets passent par des secrets scellés, SOPS ou un opérateur de secrets externes. App of apps, ensembles d'applications et projets permettent de passer à l'échelle ; Argo Rollouts et Crossplane étendent le modèle à la livraison progressive et à l'infrastructure.

</aside>
