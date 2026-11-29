---
numero: 95
titre: "Les coûts du cloud"
objectif: "Savoir ce qui coûte cher et pourquoi la facture surprend souvent."
partie: "X"
---

Le cloud a transformé l'achat de serveurs en une dépense de fonctionnement payée à l'usage (chapitre 92). Cette souplesse a un revers : n'importe quel développeur peut créer en une minute une ressource qui coûtera chaque mois autant qu'un serveur physique, et la facture n'arrive qu'à la fin du mois, ventilée sur des centaines de lignes difficiles à relier aux décisions qui les ont produites. Ce chapitre décrit ce qui coûte réellement dans le cloud, pourquoi la facture surprend si souvent, et comment la maîtriser sans sacrifier la fiabilité ni la vitesse des équipes.

## Pourquoi la facture surprend

Trois propriétés du modèle expliquent la plupart des surprises. La première est la **facturation à plusieurs dimensions** : une même ressource se paie à l'heure, au gigaoctet stocké, au million de requêtes, au gigaoctet transféré et parfois à l'opération d'entrée-sortie. Une file de messages coûte peu en stockage mais beaucoup si un consommateur l'interroge en boucle ; un compartiment coûte peu en stockage mais beaucoup en transfert sortant. La deuxième est la **séparation entre décideur et payeur** : l'équipe qui choisit une architecture voit rarement la facture, et l'équipe financière qui la voit ne sait pas quelle décision l'explique. La troisième est l'**absence de limite naturelle** : un serveur physique saturé ralentit, alors qu'un service élastique continue de servir et de facturer, qu'il s'agisse d'un pic légitime, d'une boucle infinie ou d'un robot qui aspire un site.

La conséquence est qu'il faut traiter le coût comme une **propriété du système**, au même titre que la latence ou la disponibilité : on le mesure, on lui fixe des objectifs, on surveille ses dérives et on l'intègre dans les choix d'architecture.

## Les grands postes de coût

Une facture cloud se décompose presque toujours en quelques grands postes. Leur poids relatif dépend de l'application, mais l'ordre suivant est fréquent pour une application web classique.

```javascript
Poste           Facturation               Piège typique
calcul          heure ou seconde          surdimensionnement
bases managées  heure, stockage, E/S      instance trop grosse
stockage objet  Go-mois, requêtes         données jamais purgées
stockage bloc   Go-mois provisionné       disques orphelins
réseau          Go sortant, entre zones   NAT, frais de sortie
services gérés  requêtes, débit, heures   interrogations en boucle
observabilité   Go de journaux ingérés    journaux trop bavards
support         part de la facture        oublié du budget
```

Le **calcul** et les **bases managées** dominent souvent. Le **réseau** est le poste le plus mal compris, parce qu'il n'apparaît dans aucun schéma d'architecture. L'**observabilité** est le poste qui grossit le plus vite sans que personne ne l'ait décidé : chaque ligne de journal, chaque métrique à forte cardinalité se paie à l'ingestion puis au stockage, ce que la partie consacrée à l'observabilité reprendra.

## Le calcul : dimensionner sur la mesure

Le gaspillage le plus courant est le **surdimensionnement** : une instance de 16 Go de mémoire choisie « pour être tranquille » qui en utilise 3, un pod qui demande deux processeurs et en consomme un dixième. Dans Kubernetes, ce sont les **requêtes de ressources** (chapitre 85) qui déterminent le nombre de nœuds, pas la consommation réelle : des requêtes gonflées remplissent le cluster de capacité réservée et inutilisée. Le **redimensionnement** consiste à comparer l'utilisation mesurée sur plusieurs semaines, en regardant les pics et le 95e centile plutôt que la moyenne, à la taille allouée, puis à réduire par étapes en surveillant la latence.

La **mise à l'échelle automatique** complète le redimensionnement : un groupe de mise à l'échelle ou un HPA ajuste le nombre d'instances à la charge, ce qui évite de payer la nuit la capacité du pic de midi. Les environnements hors production peuvent aller plus loin et s'**arrêter** le soir et le week-end : une machine qui tourne 50 heures par semaine au lieu de 168 coûte 70 % de moins. Enfin, le choix de la **famille d'instance** compte : les processeurs ARM offrent souvent un meilleur rapport performance par euro, à condition d'avoir des images multi-architectures (chapitre 83).

## Les modes d'achat

Le chapitre 93 a présenté trois modes d'achat. Le **paiement à la demande** est le plus souple et le plus cher. Les **engagements**, sous forme de réservation d'un type d'instance ou d'un montant horaire minimal sur un ou trois ans, réduisent le prix de 30 à 70 % selon la durée et les conditions. Les **instances ponctuelles** offrent des réductions comparables ou supérieures, mais peuvent être reprises à tout moment.

La bonne stratégie combine les trois selon la forme de la charge.

```javascript
capacité
   ▲            ┌──┐               pics : à la demande
   │     ┌──────┘  └───┐
   │ ────┘  variable   └─────      variable : ponctuelles
   │ ═════════════════════════     base stable : engagement
   └───────────────────────────► temps
```

La **base stable**, la capacité utilisée en permanence, se couvre par des engagements. La partie **variable et interruptible** (workers de files, exécuteurs de CI, nœuds sans état) se place sur des instances ponctuelles, réparties sur plusieurs types pour réduire le risque de reprise simultanée. Les **pics** imprévisibles restent à la demande. Deux erreurs sont symétriques : s'engager avant d'avoir redimensionné, et payer des engagements pour une capacité qu'on a ensuite supprimée. On suit donc deux indicateurs : le **taux de couverture**, la part de l'usage stable couverte par des engagements, et le **taux d'utilisation** des engagements achetés.

## Le stockage

Le stockage coûte peu à l'unité, mais il s'accumule. Les **classes de stockage** et les **règles de cycle de vie** du chapitre 93 sont l'outil principal : les journaux et les exports passent en classe peu fréquente après 30 jours, en archive après 90, puis sont supprimés à la fin de leur durée de conservation légale. Le **versionnement** d'un compartiment conserve chaque version remplacée : sans règle qui expire les anciennes versions, un fichier réécrit chaque jour multiplie son coût par 365 en un an. Les téléversements multiparties abandonnés occupent de l'espace facturé et invisible dans les listes ordinaires ; une règle de cycle de vie doit les nettoyer.

Le stockage bloc a ses propres pièges : les **disques orphelins**, restés après la suppression de la machine qui les utilisait, et les **instantanés** accumulés sans politique de rétention. Le stockage bloc se paie à la capacité provisionnée, pas à la capacité utilisée : un disque de 1 To rempli à 10 % se paie pour 1 To. Côté bases managées, la durée de rétention des sauvegardes et la taille des répliques en lecture entrent aussi dans la facture.

## Le réseau

Le trafic **entrant** est en général gratuit, et le trafic **sortant** vers Internet est facturé au gigaoctet : ce sont les **frais de sortie** du chapitre 92, qui rendent coûteuse la migration d'un grand volume de données hors d'un fournisseur. Plusieurs flux moins visibles s'ajoutent. Le trafic **entre zones** d'une même région est facturé dans les deux sens : un service qui interroge une base ou un cache placé dans une autre zone paie chaque requête, et une réplication bavarde entre zones se paie en continu. Le trafic **entre régions** coûte davantage encore.

La **passerelle NAT** facture à l'heure et au gigaoctet traité. Des conteneurs en sous-réseau privé qui téléchargent leurs images depuis un registre public, ou une application qui écrit dans le stockage objet du même fournisseur en passant par la passerelle, peuvent générer une facture NAT supérieure à celle du calcul. Les **points de terminaison privés** vers le stockage objet et les registres suppriment ce trafic. Enfin, le **CDN** réduit les frais de sortie depuis l'origine, puisque les fichiers sont servis depuis le cache, et son prix au gigaoctet est souvent inférieur à celui de la sortie directe.

## Les ressources oubliées

Une part importante du gaspillage vient de ressources que plus personne n'utilise : un environnement de démonstration créé pour un client, une base de test restée allumée, une adresse IP publique réservée, un répartiteur de charge sans cible, un cluster de preuve de concept, des environnements d'aperçu jamais détruits. Chacune coûte peu, l'ensemble coûte beaucoup, et personne n'ose supprimer ce qu'il n'a pas créé.

Trois pratiques limitent ce problème. D'abord, tout créer par l'**infrastructure en code** (chapitre 88) : une ressource absente du code est suspecte par définition, et la détection de dérive la signale. Ensuite, porter des **étiquettes** obligatoires de propriétaire, d'équipe, d'environnement et, pour les ressources temporaires, de date d'expiration. Enfin, automatiser le **nettoyage** : un travail planifié liste les ressources sans propriétaire ou expirées, prévient l'équipe, puis les arrête et les supprime après un délai. Les environnements éphémères créés par la CI doivent être détruits par la CI, à la fermeture de la demande de fusion.

## Serverless ou capacité réservée

Le serverless facture à l'invocation et à la durée d'exécution, et descend à zéro quand rien ne se passe (chapitre 92). La capacité réservée, une machine ou un conteneur toujours allumé, coûte la même chose qu'elle serve une requête ou un million. Le choix dépend donc du **profil de charge**, et le point de bascule se calcule.

```javascript
// Hypothèses fictives, pour illustrer le raisonnement
const prixParMillionInvocations = 0.2; // euros
const prixGoSeconde = 0.0000167;       // euros
const memoireGo = 0.5;
const dureeSecondes = 0.2;

function coutFonctionMensuel(requetesParMois: number) {
  const invocations =
    (requetesParMois / 1e6) * prixParMillionInvocations;
  const calcul =
    requetesParMois * memoireGo * dureeSecondes * prixGoSeconde;
  return invocations + calcul;
}

const coutConteneurMensuel = 30; // deux petits conteneurs
// 1 million de requêtes : environ 2 euros, la fonction gagne
// 20 millions : environ 37 euros, le conteneur gagne
```

À faible trafic ou très irrégulier, la fonction est imbattable. À trafic élevé et régulier, la capacité réservée l'emporte, d'autant plus avec un engagement. Le calcul doit inclure les coûts annexes : passerelle d'API facturée à la requête, journaux ingérés par invocation, et surtout le temps d'exploitation que le serverless économise, qui coûte souvent plus cher que l'écart de facture.

## Rendre le coût visible

On ne maîtrise que ce que l'on voit. La première étape est l'**allocation** : rattacher chaque euro à une équipe, un produit et un environnement. Elle repose sur la séparation en comptes (chapitre 94) et sur les étiquettes, appliquées par défaut dans le code d'infrastructure et rendues obligatoires par un garde-fou ou une politique en code.

```bash
provider "aws" {
  region = "eu-west-1"
  default_tags {
    tags = {
      equipe        = "paiements"
      environnement = "production"
      service       = "api-factures"
      gere_par      = "terraform"
    }
  }
}
```

Certaines ressources partagées (un cluster Kubernetes, une base commune, le support) ne s'étiquettent pas par équipe ; on les répartit selon une clé convenue, par exemple les requêtes de ressources des pods de chaque namespace. La deuxième étape est le **coût unitaire** : rapporter la dépense à une mesure métier, comme le coût par commande, par utilisateur actif ou par millier de requêtes. Une facture qui double est une bonne nouvelle si le nombre de commandes a triplé ; un coût par commande qui monte signale une dérive, même quand la facture totale est stable.

## Budgets, alertes et anomalies

Les fournisseurs permettent de définir des **budgets** par compte, par étiquette ou par service, avec des alertes à 50, 80 et 100 % du montant prévu, et des alertes sur la **prévision** de fin de mois, qui préviennent avant le dépassement. La **détection d'anomalies** compare la dépense quotidienne à son historique et signale un écart inhabituel, par exemple un service dont le coût quotidien triple en une journée. Ces alertes doivent arriver à l'équipe qui possède la ressource, dans son canal habituel, et non dans la boîte d'un service financier qui ne saura pas quoi en faire.

Pour les dérives brutales, la surveillance quotidienne est trop lente. Les vrais garde-fous sont techniques : des **quotas** de service qui plafonnent le nombre d'instances ou de fonctions concurrentes, une **concurrence maximale** sur les fonctions, une **limitation de débit** devant les API publiques (chapitre 41) et des règles de pare-feu applicatif contre les robots. Un budget ne coupe rien par lui-même ; il prévient.

## La démarche FinOps

Le **FinOps** désigne la pratique qui rapproche ingénierie, finance et produit autour du coût du cloud. Son principe central est la **responsabilité distribuée** : chaque équipe voit le coût de ses services, en est responsable et dispose des moyens de l'optimiser, comme elle est responsable de leur fiabilité. La démarche s'organise en un cycle continu : **informer** (allocation, tableaux de bord, coût unitaire), **optimiser** (redimensionnement, engagements, nettoyage, choix d'architecture) et **opérer** (budgets, revues régulières, règles d'étiquetage, intégration du coût dans les décisions).

L'optimisation suit un ordre de rentabilité. On supprime d'abord ce qui ne sert à rien, on redimensionne ensuite ce qui sert, on achète enfin des engagements pour ce qui reste stable. Les changements d'architecture, comme passer en serverless, déplacer des traitements hors des heures de pointe ou réduire le trafic entre zones, viennent après, parce qu'ils coûtent du temps d'ingénierie. Ce temps est lui aussi un coût : économiser 50 euros par mois au prix de deux semaines de travail est rarement une bonne affaire.

## Estimer avant de construire

Le meilleur moment pour agir sur le coût est la conception. Une architecture se chiffre avant d'être construite, à l'aide du calculateur du fournisseur et d'hypothèses de volume : requêtes par seconde, taille des données, trafic sortant, rétention des journaux. Dans la CI, des outils libres estiment le coût d'un plan Terraform et publient dans la demande de fusion la variation mensuelle attendue : « +412 euros par mois », visible au moment de la relecture, au même titre qu'une régression de performance. Les décisions d'architecture importantes consignent leur estimation de coût dans l'ADR (chapitre 55), ce qui permet de la comparer plus tard à la réalité.

## Pièges courants

Le premier piège est de regarder la **facture totale** au lieu du coût unitaire et de la tendance. Le deuxième est de s'**engager trop tôt**, avant d'avoir redimensionné, ou sur une technologie qu'on quittera. Le troisième est le **trafic invisible** : passerelle NAT, trafic entre zones, réplication. Le quatrième est l'**observabilité sans budget** : journaux en mode débogage laissés en production, métriques à forte cardinalité. Le cinquième est le **versionnement sans expiration** et les instantanés sans rétention. Le sixième est l'absence d'**étiquettes**, qui rend toute analyse impossible. Le septième est l'**environnement oublié**. Le dernier est l'économie qui dégrade la fiabilité : supprimer la haute disponibilité multi-zones d'une base de production pour réduire la facture déplace le coût vers le prochain incident.

## Côté frontend

Le frontend influence directement plusieurs lignes de la facture. Le **poids des ressources** se paie en transfert : une image non compressée de 3 Mo affichée sur une page d'accueil visitée un million de fois par mois représente 3 To de sortie. Des formats modernes, des tailles adaptées par `srcset`, la compression Brotli des fichiers JavaScript et un cache long sur les fichiers à empreinte (chapitre 87) réduisent à la fois le temps de chargement et la facture du CDN. Le **rendu côté serveur** et les fonctions en périphérie se facturent à l'invocation : une page qui pourrait être statique ou mise en cache, mais qui est recalculée à chaque visite, coûte à chaque visite.

Les appels d'API comptent aussi : un `refetchInterval` de deux secondes sur un tableau de bord ouvert dans des centaines d'onglets oubliés génère des millions de requêtes facturées par la passerelle et les fonctions. Suspendre l'interrogation quand l'onglet est masqué, ce que TanStack Query fait par défaut avec `refetchIntervalInBackground` à false, augmenter l'intervalle ou passer à une notification poussée (chapitre 9) change l'ordre de grandeur. Enfin, les environnements d'aperçu par demande de fusion (chapitre 86) sont précieux mais doivent être légers, partager une base de test et disparaître automatiquement à la fusion.

<aside class="retenir">

La facture cloud surprend parce qu'elle combine plusieurs dimensions de facturation, sépare ceux qui décident de ceux qui paient et n'a pas de limite naturelle. Les grands postes sont le calcul, les bases, le stockage, le réseau et l'observabilité. On réduit le calcul en redimensionnant sur la mesure, en mettant à l'échelle et en arrêtant les environnements hors production, puis en combinant engagements pour la base stable, instances ponctuelles pour le variable interruptible et paiement à la demande pour les pics. Le stockage se maîtrise par les classes, le cycle de vie et l'expiration des versions et des instantanés ; le réseau par la réduction du trafic entre zones, des points de terminaison privés à la place de la passerelle NAT et un CDN. Les ressources oubliées disparaissent grâce à l'infrastructure en code, aux étiquettes obligatoires et au nettoyage automatique. Serverless et capacité réservée se départagent par le profil de charge. Le FinOps rend chaque équipe responsable de ses coûts : allocation, coût unitaire, budgets, détection d'anomalies et estimation dès la conception.

</aside>
