---
number: 93
title: "Les services cloud de base"
goal: "Compute, stockage objet, bases managées, files : les briques communes à AWS, Azure et GCP."
part: "X"
---

Les trois grands fournisseurs de cloud public proposent chacun plusieurs centaines de services, avec des noms différents et une documentation abondante. Derrière cette profusion, une poignée de briques reviennent dans presque toutes les architectures : des régions et des zones, un réseau virtuel, du calcul, du stockage objet, des disques, des bases managées, des files et des bus, un cache, un DNS, un CDN, des répartiteurs de charge, des services de clés et de secrets. Ce chapitre décrit ces briques indépendamment du fournisseur, ce qu'elles délèguent et ce qu'elles laissent à la charge de l'équipe, puis les assemble dans une architecture type.

## Régions et zones de disponibilité

Un fournisseur répartit son infrastructure en **régions**, des zones géographiques comme l'Europe de l'Ouest ou l'Est des États-Unis, chacune indépendante des autres. Une région se divise en plusieurs **zones de disponibilité**, en général trois : des centres de données distincts, distants de quelques kilomètres, avec leur propre alimentation, leur refroidissement et leur réseau, reliés entre eux par des liaisons à très faible latence, de l'ordre de la milliseconde. Une panne d'électricité, un incendie ou une coupure réseau touche en principe une seule zone.

Ce découpage dicte la conception de la haute disponibilité. Une application répartie sur **plusieurs zones** d'une même région survit à la perte d'une zone : c'est le niveau de base recommandé pour la production, que les bases managées et les répartiteurs de charge proposent par une simple option. Une application répartie sur **plusieurs régions** survit à la perte d'une région entière, mais au prix d'une complexité bien supérieure : la latence entre régions, de dizaines à centaines de millisecondes, rend la réplication synchrone coûteuse et ramène aux compromis de CAP et PACELC du chapitre 67. Le choix de la région dépend aussi de la **latence** vers les utilisateurs (chapitre 11), du **prix**, qui varie d'une région à l'autre, des services disponibles, et des contraintes de **résidence des données** imposées par la réglementation sur les données personnelles.

Un détail économique compte : le trafic entre zones d'une même région est en général facturé, alors que le trafic à l'intérieur d'une zone ne l'est pas. Une architecture bavarde entre services placés dans des zones différentes peut coûter cher, ce que le chapitre 95 détaillera.

## Le réseau virtuel

Chaque client dispose d'un ou plusieurs **réseaux virtuels privés**, isolés de ceux des autres clients, dans lesquels il définit une plage d'adresses privées (chapitre 2) et la découpe en **sous-réseaux**, chacun rattaché à une zone. Les sous-réseaux **publics** ont une route vers une passerelle Internet : leurs ressources peuvent recevoir une adresse publique et être jointes depuis l'extérieur. Les sous-réseaux **privés** n'ont pas de route entrante depuis Internet ; leurs ressources sortent, quand c'est nécessaire, par une **passerelle NAT** placée dans un sous-réseau public. La règle de conception est simple : seuls les répartiteurs de charge et éventuellement un bastion vivent en sous-réseau public ; applications, bases et caches vivent en sous-réseau privé.

Le filtrage se fait à deux niveaux. Les **groupes de sécurité** sont des pare-feu à état (chapitre 81) attachés aux ressources elles-mêmes : on autorise par exemple le port 5432 de la base uniquement depuis le groupe de sécurité de l'application, et non depuis une plage d'adresses, ce qui reste juste quand les instances changent. Les **listes de contrôle d'accès réseau**, sans état, s'appliquent à un sous-réseau entier et servent de seconde barrière. Pour accéder aux services managés du fournisseur sans passer par Internet, les **points de terminaison privés** les rendent joignables par une adresse du réseau virtuel ; ils évitent à la fois l'exposition et les frais de la passerelle NAT. Enfin, l'**appairage** relie deux réseaux virtuels, et des liaisons VPN ou dédiées relient le réseau virtuel au réseau d'une entreprise.

## Le calcul

La brique de calcul la plus ancienne est la **machine virtuelle**, choisie dans un catalogue de **types d'instances** organisés en familles : usage général, optimisée pour le calcul, optimisée pour la mémoire, avec processeurs graphiques, avec stockage local rapide. Les processeurs ARM, souvent moins chers à performance égale, sont proposés à côté des processeurs x86, d'où l'intérêt des images multi-architectures du chapitre 83. Une machine démarre à partir d'une **image** système, idéalement construite par la CI avec le logiciel déjà installé, conformément à l'infrastructure immuable du chapitre 88.

Les **groupes de mise à l'échelle** maintiennent un nombre d'instances identiques, réparties sur plusieurs zones, en remplaçant celles qui échouent à leur contrôle de santé et en ajustant leur nombre selon une métrique comme l'utilisation du processeur. Le prix dépend du mode d'achat. Le **paiement à la demande** est le plus souple et le plus cher. Les **engagements** sur un ou trois ans réduisent fortement le prix pour la capacité de base. Les **instances ponctuelles**, prises sur la capacité inutilisée du fournisseur, coûtent beaucoup moins cher mais peuvent être reprises avec un préavis très court ; elles conviennent aux traitements interruptibles, aux exécuteurs de CI et aux nœuds sans état d'un cluster, jamais à une base de données.

Chaque instance peut interroger un **service de métadonnées**, accessible à une adresse locale, qui fournit sa configuration et surtout des **identifiants temporaires** liés au rôle attribué à la machine. C'est la bonne façon de donner des droits à une application : jamais de clé permanente dans un fichier, mais un rôle dont les identifiants sont renouvelés automatiquement, sujet du chapitre 94. Au-dessus de la machine virtuelle, le calcul se décline en conteneurs managés, Kubernetes managé, PaaS et fonctions, présentés au chapitre 92.

## Le stockage objet

Le **stockage objet** est sans doute le service le plus emblématique du cloud. On y crée des **compartiments**, dans lesquels on dépose des **objets** : un contenu binaire de quelques octets à plusieurs téraoctets, identifié par une **clé**, accompagné de métadonnées. Ce n'est pas un système de fichiers : il n'y a pas de répertoires, seulement des clés qui contiennent des barres obliques et que les outils présentent comme des dossiers ; on ne modifie pas un objet en place, on le remplace entièrement ; on y accède par une API HTTP, avec des requêtes PUT, GET, DELETE et des listes paginées par préfixe. L'API d'un des fournisseurs est devenue un standard de fait, implémenté par de nombreux concurrents et logiciels libres.

```bash
$ aws s3 cp rapport.pdf s3://exports-prod/2026/11/rapport.pdf
$ aws s3 ls s3://exports-prod/2026/11/
2026-11-19 10:02:11     184320 rapport.pdf
$ aws s3 presign s3://exports-prod/2026/11/rapport.pdf \
    --expires-in 900
https://exports-prod.s3.amazonaws.com/2026/11/...&X-Amz-Si...
```

Le stockage objet offre une **durabilité** extrême, annoncée à onze neuf, obtenue en répliquant chaque objet sur plusieurs zones, et une capacité pratiquement illimitée, facturée au gigaoctet stocké, aux requêtes et au transfert sortant. Les **classes de stockage** échangent prix de stockage contre prix et délai d'accès : une classe standard pour les données fréquemment lues, des classes moins chères pour les données rarement lues, et des classes d'archive très bon marché dont la lecture demande des minutes ou des heures. Des **règles de cycle de vie** déplacent automatiquement les objets vers une classe moins chère après un certain âge, ou les suppriment. Le **versionnement** conserve les versions précédentes d'un objet remplacé ou supprimé, et le **verrouillage** en écriture unique empêche toute modification pendant une durée donnée, une protection efficace contre les rançongiciels pour les sauvegardes.

Deux fonctions sont particulièrement utiles aux applications. Les **URL présignées** donnent, pour une durée limitée, le droit de lire ou d'écrire un objet précis à quelqu'un qui n'a pas d'identifiants : l'application signe l'URL, le client l'utilise directement. Les **notifications d'événements** déclenchent une fonction ou publient un message quand un objet est créé, par exemple pour générer des miniatures. Côté sécurité, le blocage de l'accès public doit rester activé par défaut, au niveau du compte, et le chiffrement au repos est aujourd'hui systématique.

## Stockage bloc et stockage de fichiers

Le **stockage bloc** fournit des **disques réseau** attachés à une machine, qui les voit comme des disques locaux et y crée un système de fichiers. Il est rattaché à une zone, et un disque n'est en général attaché qu'à une machine à la fois. Ses performances se mesurent en opérations par seconde et en débit, souvent plafonnés selon la taille ou la classe du disque : c'est le quota d'opérations dont le chapitre 80 montrait les symptômes, des temps d'attente qui montent sans que le disque paraisse saturé. Les **instantanés** sauvegardent un disque de façon incrémentale dans le stockage objet. Dans Kubernetes, ce sont ces disques qui se cachent derrière une PersistentVolumeClaim (chapitre 85). Le **stockage de fichiers** managé fournit enfin un système de fichiers réseau, partageable entre plusieurs machines, utile pour des logiciels existants qui l'exigent, mais plus cher et plus lent que les deux autres.

## Les bases de données managées

Une **base managée** confie au fournisseur tout ce qui est répétitif dans l'exploitation d'une base. Il installe et met à jour le moteur, applique les correctifs pendant une **fenêtre de maintenance** choisie, réalise des **sauvegardes** automatiques et permet la **restauration à un instant donné**, à la seconde près dans la période de rétention, grâce à l'archivage continu du journal. Il propose la **haute disponibilité multi-zones** : une réplique synchrone dans une autre zone prend le relais en cas de panne, en général en une à deux minutes, avec une bascule transparente pour le client grâce à un nom DNS qui pointe vers la nouvelle instance primaire. Il fournit des **répliques en lecture** asynchrones (chapitre 22), avec leur retard de réplication, et des métriques de performance.

Restent à la charge de l'équipe le **schéma**, les **index** (chapitre 14), les requêtes et leurs plans d'exécution (chapitre 15), le dimensionnement, les migrations sans interruption (chapitre 24) et la vérification régulière que les sauvegardes se restaurent réellement. Il faut aussi gérer le nombre de **connexions** : une base managée a une limite liée à sa taille, et une application très répartie ou des fonctions serverless la dépassent vite ; un mandataire de connexions managé ou un ensemble de connexions côté application résout le problème. Les applications doivent enfin supporter la **bascule** : réessayer les connexions et ne pas mettre en cache l'adresse IP résolue trop longtemps, comme le cache DNS de la JVM évoqué au chapitre 81.

À côté des bases relationnelles, les fournisseurs proposent des bases **NoSQL** managées (chapitre 21), clé-valeur, documentaires ou en colonnes larges, souvent en mode serverless, facturées à la requête ou à la capacité provisionnée, ainsi que des entrepôts de données analytiques qui séparent stockage et calcul. Une base managée est presque toujours préférable à une base installée soi-même dans une machine virtuelle ou un StatefulSet, sauf besoin particulier ou contrainte de coût à grande échelle.

## Files, bus et flux

La communication asynchrone (chapitre 42) dispose de trois familles de services managés. La **file de messages** stocke des messages jusqu'à ce qu'un consommateur les traite. Un message reçu devient invisible pendant un **délai de visibilité** ; si le consommateur ne le supprime pas avant la fin du délai, parce qu'il a planté ou parce que le traitement est trop long, le message réapparaît et sera retraité : la livraison est au moins une fois, d'où l'exigence d'idempotence. Après un nombre de tentatives configuré, le message part dans une **file de messages morts**. Certaines files garantissent l'ordre et la déduplication, au prix d'un débit plus faible.

Le **pub/sub** managé (chapitre 58) publie un message sur un **sujet** auquel s'abonnent plusieurs files ou fonctions, chacune recevant sa copie : c'est la diffusion. Le **bus d'événements** ajoute des **règles** de filtrage et de routage sur le contenu des événements, et reçoit aussi les événements émis par les services du fournisseur eux-mêmes. Enfin, les services de **flux** (streaming) managés offrent un journal partitionné et rejouable comme Kafka (chapitre 71), parfois Kafka lui-même opéré par le fournisseur, pour les volumes élevés et les consommateurs multiples qui relisent l'historique.

## Cache, DNS, CDN et certificats

Le **cache managé** fournit Redis ou un équivalent compatible (chapitre 44), avec réplication entre zones et bascule automatique. Le **DNS managé** héberge les zones DNS (chapitre 5) avec une haute disponibilité mondiale et ajoute des politiques de routage : selon la latence, la géolocalisation ou la santé des cibles, ce qui permet de basculer d'une région à l'autre. Le **CDN** (chapitre 8) met en cache le contenu dans des points de présence répartis dans le monde, termine TLS au plus près des utilisateurs, absorbe une partie des attaques par déni de service et peut exécuter des fonctions en périphérie (chapitre 92). Un service de **certificats** délivre et renouvelle automatiquement les certificats TLS (chapitre 6) des répartiteurs de charge et du CDN, ce qui supprime une cause classique de panne : le certificat expiré.

## Les répartiteurs de charge

Le **répartiteur de charge** managé (chapitre 10) existe en deux variantes. Le répartiteur de **couche 7** comprend HTTP : il termine TLS, route selon l'hôte ou le chemin, gère HTTP/2 et les WebSockets, et peut s'associer à un pare-feu applicatif web qui filtre les attaques connues (chapitre 25). Le répartiteur de **couche 4** transmet des connexions TCP ou UDP sans les interpréter, avec une très faible latence et des adresses fixes. Tous deux sont répartis sur plusieurs zones, vérifient la santé de leurs cibles et retirent celles qui échouent. Dans Kubernetes, un Service de type LoadBalancer ou un contrôleur d'Ingress (chapitre 85) crée et configure automatiquement l'un de ces répartiteurs.

## Clés, secrets et journal d'audit

Le **service de gestion de clés** (chapitre 33) conserve des clés de chiffrement qui ne quittent jamais le service : on lui demande de chiffrer, déchiffrer ou signer, et chaque usage est journalisé. Les autres services s'en servent pour le chiffrement au repos, avec des clés gérées par le fournisseur ou par le client. Le **gestionnaire de secrets** (chapitre 34) stocke mots de passe et clés d'API, contrôle leur accès par les droits de chaque rôle, et automatise leur rotation, par exemple celle du mot de passe d'une base managée.

Le **journal d'audit** enregistre chaque appel à l'API du fournisseur : qui a fait quoi, quand, depuis où. Il est indispensable pour enquêter après un incident de sécurité et doit être conservé dans un compte séparé, en écriture unique. Les services de **supervision** du fournisseur collectent métriques et journaux de toutes les ressources ; la partie consacrée à l'observabilité les replacera dans une démarche d'ensemble.

## Correspondance entre fournisseurs

Les noms changent d'un fournisseur à l'autre, mais les concepts sont presque identiques. Le tableau suivant donne les principaux équivalents.

```javascript
Brique            AWS            Azure            GCP
réseau virtuel    VPC            VNet             VPC
machine virtuelle EC2            Virtual Machines Compute Engine
Kubernetes managé EKS            AKS              GKE
conteneurs gérés  ECS, Fargate   Container Apps   Cloud Run
fonctions         Lambda         Functions        Cloud Run fn.
stockage objet    S3             Blob Storage     Cloud Storage
disques           EBS            Managed Disks    Persistent Disk
base SQL          RDS, Aurora    Azure SQL,       Cloud SQL,
                                 PostgreSQL       AlloyDB
NoSQL             DynamoDB       Cosmos DB        Firestore
file de messages  SQS            Service Bus      Pub/Sub
pub/sub           SNS            Event Grid       Pub/Sub
cache             ElastiCache    Cache for Redis  Memorystore
DNS               Route 53       Azure DNS        Cloud DNS
CDN               CloudFront     Front Door       Cloud CDN
clés              KMS            Key Vault        Cloud KMS
secrets           Secrets Mgr    Key Vault        Secret Mgr
identité, droits  IAM            Entra ID, RBAC   IAM
```

Ce tableau aide à lire une architecture décrite chez un autre fournisseur, mais les détails diffèrent : limites, garanties de cohérence, modèles de prix et intégrations ne sont jamais strictement équivalents. Migrer d'un service à son équivalent demande toujours de relire ces détails.

## Une architecture type

Ces briques s'assemblent dans une architecture que l'on retrouve, à quelques variantes près, dans un grand nombre d'applications web.

```javascript
utilisateurs
    │
    ▼
DNS managé ──► CDN ──► stockage objet (monopage)
                │
                ▼  /api
répartiteur de charge couche 7    sous-réseaux publics
    │                             (3 zones)
────┼─────────────────────────────────────────────
    ▼                             sous-réseaux privés
conteneurs de l'API (3 zones)
    │        │          │
    ▼        ▼          ▼
base       cache      file ──► workers ──► stockage
managée    managé                          objet
multi-zones
    sortie vers Internet : passerelle NAT
    secrets : gestionnaire de secrets, rôle par service
```

Chaque élément porte un principe vu plus tôt : seul le répartiteur est exposé, la base n'accepte que le groupe de sécurité de l'API, tout est réparti sur trois zones, les traitements lents passent par une file et des workers, les fichiers vont dans le stockage objet, chaque service obtient ses droits par un rôle, et l'ensemble est décrit en code et déployé par la CI.

## Pièges courants

Le premier piège est de tout placer dans **une seule zone**, ou au contraire de viser le multirégion sans en avoir besoin. Le deuxième est la **base dans un sous-réseau public** ou ouverte à une large plage d'adresses. Le troisième est le **compartiment public** par erreur, ou des URL présignées de très longue durée. Le quatrième est d'ignorer le **délai de visibilité** d'une file, plus court que le traitement, qui provoque des doublons. Le cinquième est de supposer que les **sauvegardes** fonctionnent sans jamais tester une restauration. Le sixième est l'**instance ponctuelle** pour une charge avec état. Le septième est le **trafic inutile** à travers la passerelle NAT ou entre zones, qui coûte sans que personne ne le voie. Le dernier est la **clé d'accès permanente** dans une application au lieu d'un rôle.

## Côté frontend

Le stockage objet modifie la façon de gérer les **téléversements** de fichiers. Au lieu de faire transiter un fichier volumineux par l'API, qui le recopierait ensuite dans le stockage, le frontend demande à l'API une URL présignée d'écriture, valable quelques minutes pour une clé précise et un type de contenu donné, puis envoie le fichier directement au compartiment avec un PUT. L'API reste légère, le transfert est plus rapide, et une notification d'événement peut ensuite déclencher le traitement du fichier. Il faut alors configurer le **CORS** du compartiment (chapitre 29) pour autoriser l'origine de l'application, et valider côté serveur le type et la taille du fichier.

```javascript
async function televerser(fichier: File) {
  const reponse = await fetch("/api/televersements", {
    method: "POST",
    body: JSON.stringify({ type: fichier.type }),
  });
  const { url, cle } = await reponse.json();
  await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": fichier.type },
    body: fichier,
  });
  return cle;
}
```

L'hébergement d'une monopage reprend aussi ces briques : stockage objet privé, CDN qui seul peut le lire, certificat géré, DNS managé, et règles de cache différenciées entre fichiers à empreinte et `index.html` (chapitre 87). Lors d'un déploiement, une **invalidation** du CDN, limitée à `index.html`, suffit, puisque les autres fichiers changent de nom à chaque construction. Enfin, une fonction déclenchée par le dépôt d'une image dans un compartiment peut produire automatiquement les différentes tailles utilisées par les attributs `srcset`, ce qui décharge le frontend de ce travail.

<aside class="key-takeaways">

Les fournisseurs se découpent en régions indépendantes, elles-mêmes divisées en zones de disponibilité ; la production se répartit au moins sur plusieurs zones. Le réseau virtuel isole les ressources : répartiteurs en sous-réseau public, applications et données en sous-réseau privé, sortie par une passerelle NAT, filtrage par groupes de sécurité et points de terminaison privés vers les services managés. Le calcul va de la machine virtuelle, en groupes de mise à l'échelle et avec plusieurs modes d'achat, jusqu'aux fonctions ; les droits passent par des rôles et des identifiants temporaires. Le stockage objet, adressé par clé et accessible en HTTP, est durable, bon marché, organisé en classes avec cycle de vie, versionnement et URL présignées ; le stockage bloc fournit des disques zonaux limités en opérations par seconde. Les bases managées délèguent installation, correctifs, sauvegardes, restauration à un instant donné et bascule multi-zones, mais pas le schéma, les index, les requêtes ni les connexions. Files avec délai de visibilité et file de messages morts, pub/sub, bus d'événements et flux couvrent l'asynchrone ; cache, DNS, CDN, certificats, répartiteurs de couche 4 et 7, clés, secrets et journal d'audit complètent la boîte à outils. Les noms changent d'un fournisseur à l'autre, les concepts restent.

</aside>
