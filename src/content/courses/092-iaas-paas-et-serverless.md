---
number: 92
title: "IaaS, PaaS et serverless"
goal: "Savoir ce qu'on délègue au fournisseur dans chaque modèle."
part: "X"
---

Les chapitres précédents ont décrit comment empaqueter une application, l'orchestrer et décrire son infrastructure en code. Reste à savoir sur quoi elle tourne. Le cloud propose une gamme de modèles, de la machine virtuelle nue à la fonction exécutée à la demande, qui diffèrent par une seule question : qu'est-ce qu'on délègue au fournisseur, et qu'est-ce qu'on garde ? Ce chapitre, qui ouvre la partie consacrée au cloud, définit le cloud, présente la pile de responsabilités, détaille l'IaaS, les conteneurs managés, le PaaS, le serverless et ses contraintes, l'exécution en périphérie et le SaaS, puis le modèle de responsabilité partagée, les critères de choix et la dépendance au fournisseur.

## Ce que « cloud » veut dire

Le mot est flou, mais une définition de référence, publiée par l'institut américain de normalisation, retient cinq caractéristiques. Le **libre-service à la demande** : on obtient une machine, une base ou un compartiment de stockage par une API ou une console, en quelques secondes, sans intervention humaine du fournisseur. L'**accès par le réseau**, depuis n'importe quel client. La **mutualisation** des ressources : les machines physiques sont partagées entre de nombreux clients, isolés par la virtualisation. L'**élasticité** : la capacité augmente et diminue selon le besoin, parfois automatiquement. Enfin, le **service mesuré** : on paie à l'usage, à la seconde de calcul, au gigaoctet stocké ou transféré, à la requête.

Cette dernière caractéristique change l'économie de l'informatique. Au lieu d'acheter des serveurs dimensionnés pour le pic de charge des trois prochaines années, on loue la capacité au moment où on en a besoin : la dépense d'investissement devient une dépense de fonctionnement. Le revers est qu'une ressource oubliée ou mal dimensionnée coûte chaque mois, sujet du chapitre 95. On distingue aussi le **cloud public**, partagé entre clients d'un fournisseur, le **cloud privé**, la même approche sur une infrastructure dédiée à une organisation, et le **cloud hybride**, qui combine les deux.

## La pile de responsabilités

Faire tourner une application suppose une pile de couches, du matériel jusqu'au code. Chaque modèle de service déplace la frontière entre ce que gère le fournisseur et ce que gère le client.

```javascript
                 Sur site  IaaS   CaaS   PaaS   FaaS   SaaS
Données métier     C        C      C      C      C      C
Code applicatif    C        C      C      C      C      F
Exécution, runtime C        C      C      F      F      F
Conteneurs         C        C      F*     F      F      F
Système exploit.   C        C      F      F      F      F
Virtualisation     C        F      F      F      F      F
Serveurs, réseau   C        F      F      F      F      F
Bâtiment, énergie  C        F      F      F      F      F

C = client   F = fournisseur
* le client décrit ses conteneurs, le fournisseur les exécute
```

Plus on monte vers la droite, moins on a de choses à gérer, et moins on a de contrôle. Deux lignes ne bougent jamais complètement : les **données** et leur protection restent la responsabilité du client dans tous les modèles, de même que la configuration des droits d'accès. L'analogie frontend est celle des niveaux d'abstraction d'une application web : écrire soi-même son serveur HTTP, utiliser un framework, ou déléguer l'hébergement à une plateforme qui ne demande que le code ; chaque niveau supprime du travail et une part de liberté.

## IaaS : l'infrastructure à la demande

L'**IaaS** (infrastructure as a service) fournit les briques de base : des **machines virtuelles** de taille choisie, des **disques** réseau, des **réseaux virtuels** avec leurs sous-réseaux, routes et pare-feu, des adresses IP publiques. Le fournisseur gère les centres de données, le matériel, l'hyperviseur et le réseau physique. Le client gère tout ce qui se trouve dans la machine : le système d'exploitation et ses **correctifs de sécurité**, le durcissement (chapitres 76 et 79), le runtime, l'application, la supervision, les sauvegardes, la mise à l'échelle et la haute disponibilité.

L'IaaS offre le contrôle maximal : n'importe quel logiciel, n'importe quelle configuration du noyau, n'importe quelle version. Il convient aux logiciels qui ne rentrent pas dans un moule plus abstrait, aux migrations d'applications existantes sans réécriture (le « lift and shift »), aux charges qui demandent du matériel particulier comme des processeurs graphiques, et aux équipes qui ont les compétences d'exploitation. Son coût caché est le **temps d'exploitation** : chaque machine est un système à maintenir. Les bonnes pratiques du chapitre 88 s'appliquent pleinement : machines décrites en code, construites à partir d'images, remplacées plutôt que modifiées, regroupées en groupes de mise à l'échelle qui recréent automatiquement une instance défaillante.

## Les conteneurs managés

Entre l'IaaS et le PaaS se place l'exécution de **conteneurs managés**, parfois appelée CaaS. Deux formes coexistent. Le **Kubernetes managé** fournit un cluster dont le plan de contrôle (serveur d'API, etcd, ordonnanceur, chapitre 85) est opéré par le fournisseur, avec sa haute disponibilité et ses mises à jour ; le client gère encore les nœuds, ou les délègue à leur tour dans un mode où le fournisseur les crée à la demande des pods. Les **services de conteneurs sans cluster** vont plus loin : on fournit une image, des ressources et un nombre d'instances, et le fournisseur exécute les conteneurs sans exposer de nœuds ni d'API Kubernetes.

Le conteneur est un bon niveau d'abstraction parce qu'il est **portable** : la même image tourne sur un poste, dans un cluster sur site, dans un Kubernetes managé ou dans un service de conteneurs, ce qui limite la dépendance au fournisseur. Le Kubernetes managé apporte toute la richesse de l'écosystème au prix de sa complexité ; le service sans cluster apporte la simplicité au prix d'une configuration plus limitée.

## PaaS : la plateforme d'exécution

Le **PaaS** (platform as a service) prend en charge l'exécution elle-même. Le développeur fournit son code, ou une image, et quelques paramètres ; la plateforme construit l'application, souvent grâce à des **buildpacks** qui détectent le langage et produisent une image, la déploie, la répartit sur plusieurs instances, termine TLS, collecte les journaux, redémarre les instances défaillantes et ajuste leur nombre selon la charge. Le système d'exploitation, ses correctifs et le runtime sont gérés par le fournisseur.

En échange, l'application doit respecter les **contraintes de la plateforme**. Elle doit être sans état local, puisque les instances sont créées et détruites à tout moment ; écouter sur le port fourni par une variable d'environnement ; écrire ses journaux sur la sortie standard ; lire sa configuration dans l'environnement ; démarrer vite et s'arrêter proprement sur SIGTERM (chapitre 79). Ces règles ont été formalisées sous le nom d'**application à douze facteurs**, une méthode qui reste une bonne référence pour toute application conteneurisée, sur PaaS ou non.

Le PaaS ne concerne pas seulement le calcul. Les **bases managées**, les caches managés ou les files de messages managées appliquent le même principe aux données : on choisit une capacité et des options, et le fournisseur gère installation, correctifs, sauvegardes et réplication. Le chapitre 93 les détaille.

## Le serverless et les fonctions

Le **serverless** pousse la délégation encore plus loin : il n'y a plus de serveur, de machine ou même d'instance visible. Sous sa forme la plus connue, la **fonction en tant que service** (FaaS), on déploie une fonction associée à un **déclencheur** : une requête HTTP, un message dans une file, un fichier déposé dans un compartiment de stockage, une planification horaire, un événement d'une base. Le fournisseur crée des environnements d'exécution à la demande, autant que nécessaire pour absorber les appels simultanés, et les supprime quand ils ne servent plus. On paie au nombre d'invocations et à la durée d'exécution, à la milliseconde près, multipliée par la mémoire allouée ; une fonction qui ne reçoit aucun appel ne coûte rien. C'est la **mise à l'échelle jusqu'à zéro**.

```javascript
// Fonction déclenchée par une requête HTTP
export async function handler(evenement: EvenementHttp) {
  const id = evenement.parametres.id;
  const commande = await depot.trouver(id);
  if (!commande) {
    return { statut: 404 };
  }
  return { statut: 200, corps: JSON.stringify(commande) };
}

// Initialisé une fois par environnement d'exécution,
// réutilisé par les appels suivants
const depot = creerDepot(process.env.URL_BASE);
```

Ce modèle a des contraintes propres. Le **démarrage à froid** est la première : quand aucun environnement n'est disponible, le fournisseur doit en créer un, charger le runtime et le code, et exécuter l'initialisation, ce qui ajoute de quelques dizaines de millisecondes à plusieurs secondes selon le langage et la taille du code. Une JVM avec un framework lourd souffre davantage qu'une fonction Node légère ; on réduit l'effet par un code de démarrage minimal, des techniques d'instantané de l'environnement initialisé, ou des instances maintenues au chaud contre paiement. Le code d'initialisation placé hors du gestionnaire, comme la création du dépôt ci-dessus, n'est exécuté qu'au démarrage à froid et profite aux appels suivants dans le même environnement.

La deuxième contrainte est l'**absence d'état local durable** : un environnement peut être détruit à tout moment, et deux appels successifs d'un même utilisateur arrivent sur des environnements différents. Tout état vit dans une base, un cache ou un stockage externe. La troisième est la **durée maximale** d'exécution, de l'ordre de quelques minutes à un quart d'heure : un traitement long doit être découpé ou confié à un autre service. La quatrième concerne les **connexions aux bases** : mille fonctions simultanées ouvrent mille connexions, ce qu'une base relationnelle supporte mal (chapitre 74 pour le coût d'un processus par connexion) ; on passe par un mandataire de connexions managé ou par une base accessible en HTTP.

Enfin, les déclencheurs asynchrones, comme les files, livrent les événements **au moins une fois** et réessaient en cas d'échec : une fonction doit donc être **idempotente** (chapitre 43), et une file de messages morts (chapitre 42) doit recueillir les événements qui échouent durablement.

## Le serverless au-delà des fonctions

Le terme serverless désigne aujourd'hui plus largement tout service où l'on **ne gère pas de capacité** : pas de nombre d'instances ni de taille de machine à choisir, une facturation à l'usage et une mise à l'échelle automatique, souvent jusqu'à zéro. Le stockage objet, les files de messages managées, certaines bases de données documentaires ou relationnelles et les **conteneurs serverless**, qui exécutent une image arbitraire à la demande et descendent à zéro instance quand il n'y a pas de trafic, entrent dans cette catégorie. Ces derniers combinent la portabilité du conteneur et l'économie du serverless : on garde son Dockerfile (chapitre 83) et son framework, avec un démarrage à froid à surveiller.

Une application entièrement serverless assemble ainsi des services managés reliés par des événements : une passerelle d'API, des fonctions, une base, une file, un stockage objet. Cette architecture est très économique à faible trafic et absorbe bien les pics, mais elle disperse la logique dans de nombreux petits éléments, ce qui rend le traçage distribué indispensable, sujet de la partie consacrée à l'observabilité.

## L'exécution en périphérie

Les **fonctions en périphérie** (edge) s'exécutent dans les points de présence du CDN (chapitre 8), au plus près des utilisateurs, plutôt que dans une région centrale. Elles reposent souvent sur des **isolats** de moteur JavaScript, comme ceux de V8, plutôt que sur des conteneurs : le démarrage prend quelques millisecondes, mais l'environnement est restreint, avec des API proches de celles du navigateur, une mémoire et un temps de calcul limités, et pas d'accès à tout l'écosystème Node. Elles conviennent à la redirection, à la réécriture d'URL, à l'authentification légère d'une requête, à la personnalisation selon le pays, aux tests A/B (chapitre 87) et à certaines formes de rendu. Elles conviennent mal à un traitement qui interroge une base centrale à chaque requête : la latence gagnée près de l'utilisateur est reperdue sur le trajet jusqu'aux données.

## Le SaaS

Le **SaaS** (software as a service) est le niveau le plus élevé : un logiciel complet, utilisé par une API ou une interface, sans rien à exploiter. Pour une équipe de développement, la question pertinente est celle du **construire ou acheter** : faut-il développer et opérer soi-même l'authentification des utilisateurs, l'envoi de courriels, la recherche plein texte, le traitement des paiements, la supervision, ou utiliser un service spécialisé ? Acheter évite de recréer et de maintenir un domaine non différenciant, dans le vocabulaire du chapitre 51, un sous-domaine générique ; construire garde le contrôle et évite une dépendance. Dans tous les cas, on isole le service externe derrière un adaptateur (chapitres 49 et 60) pour pouvoir en changer.

## Le modèle de responsabilité partagée

Les fournisseurs résument la répartition des rôles par une formule : le fournisseur est responsable de la sécurité **du** cloud, le client de la sécurité **dans** le cloud. Le fournisseur protège les centres de données, le matériel, l'hyperviseur, le réseau physique et, selon le modèle, le système et le runtime. Le client reste responsable de ses données, de leur chiffrement et de leur classification, des identités et des droits, de la configuration réseau de ses ressources, du code et de ses dépendances, et, en IaaS, du système d'exploitation.

La plupart des incidents de sécurité dans le cloud ne viennent pas d'une faille du fournisseur, mais d'une **mauvaise configuration** du client : un compartiment de stockage rendu public, une base exposée sur Internet, un groupe de sécurité ouvert sur tous les ports, une clé d'accès permanente publiée dans un dépôt, un compte aux droits trop larges. Le chapitre 94 traite des identités et du moindre privilège ; les analyses statiques de l'IaC (chapitre 88) détectent beaucoup de ces erreurs avant leur création.

## Choisir le bon modèle

Le choix dépend de quelques critères. Le **profil de charge** d'abord : une charge irrégulière, avec de longues périodes creuses, favorise le serverless, qui ne coûte rien au repos ; une charge élevée et régulière favorise les instances réservées ou les conteneurs, car le prix à l'unité du serverless devient alors plus élevé que celui d'une capacité occupée en permanence. Les **contraintes techniques** ensuite : latence stricte, connexions persistantes comme les WebSockets (chapitre 9), traitements longs, matériel particulier ou logiciel exigeant poussent vers les conteneurs ou l'IaaS. Les **compétences de l'équipe** comptent autant : opérer un cluster Kubernetes demande un savoir-faire qu'une petite équipe n'a pas forcément, et un PaaS lui rend du temps pour le produit.

```javascript
Besoin                               Modèle souvent adapté
site statique, monopage              stockage objet + CDN
API à trafic irrégulier              fonctions, conteneurs
                                     serverless
traitement d'événements, fichiers    fonctions déclenchées
application web classique            PaaS, conteneurs managés
nombreux services, équipe plateforme Kubernetes managé
logiciel existant, besoins système   IaaS
calcul intensif, GPU                 IaaS, instances dédiées
```

Ces modèles se combinent dans une même architecture : une monopage en stockage objet derrière un CDN, une API en conteneurs managés, des traitements asynchrones en fonctions, une base managée, et quelques machines virtuelles pour un logiciel qui l'exige.

## La dépendance au fournisseur

Plus un service est abstrait, plus il est propre à un fournisseur : une machine virtuelle Linux se déplace facilement, une architecture de fonctions reliées par les files, les bus et les déclencheurs d'un fournisseur beaucoup moins. Cette **dépendance au fournisseur** (lock-in) n'est pas un mal en soi : refuser tout service managé pour rester portable revient souvent à réimplémenter, moins bien, ce que le fournisseur offre, et à payer cette portabilité en temps d'équipe. Il s'agit de la choisir consciemment.

Quelques pratiques limitent son coût. Le **conteneur** comme unité de déploiement et Kubernetes comme orchestrateur sont disponibles partout. Les protocoles standards, comme SQL pour les bases, l'API de stockage objet devenue un standard de fait, OpenTelemetry pour l'observabilité ou OIDC pour l'identité, rendent les remplacements possibles. Les **adaptateurs** isolent le code métier des SDK des fournisseurs. L'infrastructure en code documente précisément ce qui est utilisé. Il faut aussi compter avec les **frais de sortie** : sortir ses données d'un fournisseur se paie au volume transféré (chapitre 66 pour le coût du transport), et ce coût croît avec les années. Enfin, des considérations de **souveraineté** et de réglementation, comme la localisation des données personnelles, peuvent imposer un fournisseur, une région ou un cloud privé.

## Pièges courants

Le premier piège est de choisir l'IaaS par réflexe et de **sous-estimer l'exploitation** : correctifs, sauvegardes, supervision, haute disponibilité. Le deuxième est le **serverless pour une charge constante et forte**, plus cher qu'une capacité réservée. Le troisième est d'ignorer le **démarrage à froid** sur un chemin sensible à la latence. Le quatrième est l'**état local** dans une fonction ou une instance de PaaS, perdu au prochain recyclage. Le cinquième est la **tempête de connexions** de fonctions vers une base relationnelle. Le sixième est de croire que le fournisseur **sécurise tout**, alors que la configuration reste à la charge du client. Le septième est la **portabilité à tout prix**, qui prive des services managés les plus utiles. Le dernier est la **dispersion** d'une logique métier en dizaines de fonctions sans traçage ni vision d'ensemble.

## Côté frontend

L'hébergement d'une application monopage est l'exemple le plus abouti du serverless : des fichiers statiques dans un stockage objet, servis par un CDN, sans aucun serveur à gérer, pour un coût qui suit le trafic. Les plateformes d'hébergement frontend vont plus loin en combinant fichiers statiques, **fonctions serverless** pour les routes d'API et le rendu côté serveur, et **fonctions en périphérie** pour les redirections, l'authentification légère ou les tests A/B ; elles appliquent de fait le modèle PaaS et serverless aux applications frontend, avec des environnements d'aperçu par demande de fusion.

Ces choix ont des effets visibles par l'utilisateur. Une route de rendu côté serveur en fonction subit le démarrage à froid : la première visite après une période creuse est plus lente, ce que mesurent les indicateurs de performance web. Un BFF (chapitre 54) déployé en fonctions doit garder ses jetons dans un stockage externe et non en mémoire. Le choix entre exécution en périphérie et exécution régionale dépend de l'endroit où se trouvent les données : une page personnalisée qui interroge une base centrale gagne souvent à être rendue dans la région de la base, près des données, plutôt qu'en périphérie, près de l'utilisateur.

<aside class="key-takeaways">

Le cloud se définit par le libre-service, l'accès réseau, la mutualisation, l'élasticité et le paiement à l'usage, qui transforme l'investissement en dépense de fonctionnement. Les modèles de service déplacent la frontière de responsabilité : l'IaaS fournit machines, disques et réseaux et laisse au client le système et tout ce qui est au-dessus ; les conteneurs managés exécutent des images, avec ou sans Kubernetes visible ; le PaaS exécute le code d'une application sans état qui respecte les douze facteurs ; le serverless retire toute gestion de capacité, facture à l'usage et descend à zéro, au prix du démarrage à froid, de l'absence d'état local, d'une durée limitée, de la gestion des connexions et d'une exigence d'idempotence ; l'exécution en périphérie rapproche le calcul des utilisateurs dans un environnement restreint ; le SaaS fournit un logiciel complet. Dans tous les modèles, le client reste responsable de ses données, de ses droits et de sa configuration. Le choix dépend du profil de charge, des contraintes techniques et des compétences de l'équipe, et les modèles se combinent. La dépendance au fournisseur se choisit consciemment et se limite par les conteneurs, les standards et les adaptateurs.

</aside>
