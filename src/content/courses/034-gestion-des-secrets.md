---
number: 34
title: "Gestion des secrets"
goal: "Savoir où et comment stocker clés et mots de passe, et gérer leur rotation."
part: "III"
---

Un **secret** est toute information qui, à elle seule, donne un accès : mot de passe de base de données, clé d'API d'un fournisseur de paiement, clé privée de signature, secret de client OAuth, jeton d'accès à un registre de paquets, clé SSH de déploiement. Contrairement à un mot de passe d'utilisateur, un secret applicatif est utilisé par des programmes, souvent avec des droits étendus, et rarement surveillé de près. Une clé oubliée dans un dépôt public est trouvée par des robots en quelques minutes, et exploitée dans l'heure, par exemple pour lancer des machines de minage sur le compte cloud concerné. La gestion des secrets répond à quatre questions : où les stocker, comment les remettre à l'application, comment les remplacer, et que faire quand ils fuient.

## Les mauvaises places

- **Le code source.** C'est l'erreur la plus courante et la plus durable : la clé reste dans l'**historique Git**, même après la suppression de la ligne dans un commit suivant. Tous les clones du dépôt, les copies de travail des développeurs, les miroirs et les caches de la plateforme la conservent.
- **Le bundle frontend.** Les variables préfixées `VITE_`, `NEXT_PUBLIC_` ou `REACT_APP_` sont remplacées par leur valeur au moment du build et intégrées au JavaScript livré au navigateur. N'importe qui peut les lire dans les outils de développement. Ces préfixes existent précisément pour signaler qu'une variable est publique. Une clé réellement secrète passe donc par un backend, qui fait l'appel au service tiers et expose seulement le résultat. Une application mobile n'est pas mieux protégée : son code peut être décompilé.
- **Les journaux.** Un en-tête `Authorization` journalisé, une chaîne de connexion complète dans le message d'une exception, un objet de configuration affiché au démarrage : les journaux sont copiés vers des outils centralisés, accessibles à beaucoup de monde et conservés longtemps.
- **L'image Docker.** Un `COPY .env` ou un argument de build `ARG` contenant un secret reste lisible dans les couches de l'image, même si une instruction ultérieure supprime le fichier. Toute personne qui peut télécharger l'image peut extraire le secret.
- **Les canaux de discussion, les tickets, les wikis**, où l'on colle une clé « juste pour débloquer un collègue », et où elle reste indexée et consultable des années plus tard.

## Les variables d'environnement, un progrès limité

Passer les secrets par des **variables d'environnement** est la recommandation classique des applications « twelve-factor » : la configuration est séparée du code, et la même image peut tourner dans plusieurs environnements. C'est un progrès net par rapport au code, mais pas une solution complète. Les variables d'environnement fuient facilement : pages de diagnostic d'un framework en mode débogage, rapports d'erreur qui joignent tout l'environnement, processus enfants qui en héritent, commande de description d'un conteneur qui les affiche en clair. Elles ne sont ni chiffrées, ni auditées, ni renouvelées automatiquement.

En local, le fichier `.env` doit être exclu du dépôt par le `.gitignore`. On partage à la place un `.env.example` qui liste les variables attendues, sans valeurs réelles, ce qui documente la configuration sans rien divulguer.

## Les gestionnaires de secrets

Un **gestionnaire de secrets** centralise le stockage et la distribution : HashiCorp Vault ou OpenBao, AWS Secrets Manager, Azure Key Vault, Google Secret Manager. L'application ne connaît plus la valeur du secret à l'avance : elle la demande au démarrage ou à la volée. Les apports sont nombreux :

- le **chiffrement au repos**, généralement par chiffrement d'enveloppe avec une clé maîtresse gardée dans un KMS, comme au chapitre 33 ;
- des **droits fins** : tel service peut lire tel secret, et rien d'autre ;
- un **journal d'audit** qui indique qui a lu quel secret et quand, indispensable pour mesurer l'étendue d'un incident ;
- la **rotation** automatisée, que l'on verra plus loin ;
- les **secrets dynamiques** : au lieu d'un mot de passe de base de données fixe, partagé et éternel, le gestionnaire crée à la demande un compte dédié, valable une heure, avec des droits limités, et le supprime à l'expiration. Si ce compte fuit, il ne vaut plus rien peu après, et le journal indique précisément quelle instance l'avait obtenu.

## Le problème du secret zéro

Un gestionnaire de secrets déplace la question sans la supprimer : pour lire ses secrets, l'application doit s'authentifier auprès du gestionnaire, et donc posséder un premier secret. Si ce secret initial est lui-même dans une variable d'environnement, on n'a pas gagné grand-chose. C'est le **problème du secret zéro**.

La réponse moderne est l'**identité de charge de travail** : l'application s'authentifie par ce qu'elle **est**, attesté par la plateforme qui l'exécute, plutôt que par ce qu'elle **sait**. Une machine virtuelle dans le cloud obtient des identifiants temporaires auprès d'un service de métadonnées local ; un pod Kubernetes reçoit un jeton signé par le cluster, lié à son compte de service, qu'il peut échanger contre des droits cloud ou un accès au gestionnaire. Aucun secret de longue durée n'est stocké nulle part : les identifiants sont délivrés pour quelques minutes et renouvelés automatiquement. La partie consacrée au cloud reviendra sur ces mécanismes d'identité et de moindre privilège.

## Kubernetes et ses secrets

Un objet `Secret` de Kubernetes porte un nom trompeur : ses valeurs sont seulement **encodées en Base64** dans etcd, la base du cluster, pas chiffrées. Il faut donc activer le chiffrement au repos d'etcd, restreindre par RBAC qui peut lire les secrets d'un espace de noms, et ne jamais committer de manifeste contenant des valeurs réelles.

Avec une approche GitOps, où tout l'état du cluster est décrit dans un dépôt, trois solutions courantes permettent de garder les secrets hors du dépôt ou chiffrés : **Sealed Secrets** chiffre les secrets avec une clé publique dont seul le cluster détient la clé privée ; **SOPS** chiffre les valeurs dans les fichiers en laissant les clés lisibles, ce qui garde des différences compréhensibles en revue de code ; l'**External Secrets Operator** synchronise les secrets depuis un gestionnaire externe, et le dépôt ne contient qu'une référence. La partie consacrée à l'infrastructure et au DevOps détaille ces outils.

## Dans les pipelines CI/CD

Les pipelines manipulent les secrets les plus puissants : identifiants de déploiement en production, jetons de publication de paquets, clés de signature. Les plateformes de CI stockent les secrets chiffrés et les **masquent** dans les journaux, mais ce masquage repose sur une recherche de la valeur exacte : un secret encodé, découpé ou affiché caractère par caractère passe au travers.

La protection la plus efficace est la **fédération OIDC** : le pipeline reçoit de la plateforme un jeton signé qui décrit précisément son contexte (dépôt, branche, environnement), et l'échange auprès du fournisseur cloud contre des identifiants temporaires, valables le temps du job. Aucun secret de longue durée n'est stocké dans la CI, et le fournisseur cloud peut n'accepter que les jetons émis pour la branche principale d'un dépôt donné. Il faut aussi limiter les secrets accessibles aux contributions externes : un pipeline déclenché par une demande de fusion venant d'un dépôt dérivé exécute du code écrit par un inconnu. Le chapitre 35 revient sur la sécurité des pipelines dans la chaîne d'approvisionnement.

## La rotation

Un secret doit pouvoir être remplacé **sans interruption de service**, que ce soit par précaution périodique, au départ d'un collaborateur ou après une fuite. La difficulté est qu'à un instant donné, des instances utilisent l'ancienne valeur. La méthode consiste à passer par une période où **les deux valeurs sont valides** :

```javascript
1. créer le nouveau secret          ancien valide, nouveau valide
2. déployer la nouvelle valeur      les instances basculent progressivement
3. vérifier que l'ancien n'est plus utilisé  (journal d'audit, métriques)
4. révoquer l'ancien                seul le nouveau reste valide
```

Pour un mot de passe de base de données, on utilise deux comptes qui alternent, ou une base qui accepte deux mots de passe pour un même compte. Pour une clé d'API, la plupart des fournisseurs permettent d'avoir deux clés actives. Pour les clés de signature des JWT, on publie plusieurs clés publiques en parallèle dans le JWKS, chacune identifiée par son `kid`, comme au chapitre 30 : on commence à signer avec la nouvelle clé, et l'on ne retire l'ancienne qu'une fois expirés tous les jetons qu'elle a signés.

Une règle de bon sens résume l'enjeu : un secret qu'on n'ose pas changer, parce qu'on ne sait plus qui l'utilise ni ce qui casserait, est déjà un problème, car le jour d'une fuite il faudra le changer en urgence. Automatiser la rotation est la meilleure façon de s'assurer qu'elle fonctionne.

## Détecter et réagir

La prévention passe par l'outillage. Des scanners comme **gitleaks** ou **trufflehog** recherchent des motifs de secrets connus et des chaînes à forte entropie, dans un crochet `pre-commit` sur le poste du développeur, puis dans la CI. Les grandes plateformes Git proposent aussi une détection intégrée, qui peut bloquer la poussée d'un commit contenant un secret reconnu, et prévenir automatiquement certains fournisseurs pour qu'ils révoquent la clé.

```bash
gitleaks git --verbose          # analyse tout l'historique du dépôt
gitleaks git --pre-commit --staged  # vérifie les fichiers prêts à être commités
```

Quand une fuite survient, l'ordre des opérations est crucial. **Révoquer d'abord** : invalider le secret chez le fournisseur, puis le remplacer. Réécrire l'historique Git pour effacer le commit est utile pour la propreté, mais ne remplace jamais la révocation : le secret a pu être copié dès les premières secondes, et il existe dans tous les clones. Ensuite, consulter les journaux d'audit pour savoir s'il a été utilisé, et par qui. Enfin, comprendre comment il est arrivé là pour éviter que cela se reproduise.

## Réduire l'impact d'une fuite

Comme aucune protection n'est parfaite, on limite ce qu'un secret volé permet de faire. Chaque secret porte les **droits minimaux** nécessaires : une clé qui n'a besoin que de lire un bucket ne doit pas pouvoir le supprimer. Chaque environnement a ses propres secrets, pour qu'une fuite en recette n'ouvre pas la production. Les durées de vie sont aussi courtes que possible, l'idéal étant les identifiants temporaires et les secrets dynamiques, qui se périment d'eux-mêmes. Enfin, le poste du développeur fait partie du périmètre : des identifiants cloud de longue durée dans un fichier de configuration local sont une cible de choix pour un paquet malveillant, comme on le verra au chapitre 35.

<aside class="key-takeaways">

Un secret ne va ni dans le code, ni dans le bundle frontend, ni dans les journaux, ni dans une image Docker. Les variables d'environnement sont un minimum, pas une fin ; un gestionnaire de secrets apporte chiffrement, droits fins, audit, rotation et secrets dynamiques. Le problème du secret zéro se résout par l'identité de charge de travail, et la fédération OIDC supprime les secrets de longue durée dans la CI. Les secrets Kubernetes ne sont qu'encodés en Base64. La rotation passe par une période où deux valeurs sont valides. En cas de fuite, on révoque avant tout, puis on enquête.

</aside>
