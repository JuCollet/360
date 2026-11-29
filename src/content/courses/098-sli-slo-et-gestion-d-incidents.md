---
number: 98
title: "SLI, SLO et gestion d'incidents"
goal: "Définir la fiabilité attendue et bien réagir lors d'un incident."
part: "XI"
---

Les chapitres 96 et 97 ont montré comment mesurer ce que fait un système. Reste à décider ce qui compte comme « suffisamment bien », et quoi faire quand ce n'est plus le cas. Sans objectif explicite, la fiabilité se discute à l'humeur : l'équipe produit veut livrer plus vite, l'exploitation veut ne rien toucher, et chaque incident relance le débat. Les **SLI** et les **SLO** transforment cette discussion en chiffres partagés, le **budget d'erreur** en fait un outil de décision, et une **gestion d'incident** structurée limite les dégâts quand l'objectif est menacé. Ce chapitre présente ces pratiques, issues de l'ingénierie de la fiabilité des sites, et leur mise en œuvre concrète.

## Viser une fiabilité chiffrée

La tentation naturelle est de viser 100 % de disponibilité. C'est un mauvais objectif, pour trois raisons. Il est **impossible** : le réseau de l'utilisateur, son fournisseur d'accès, son navigateur et les services dont on dépend échouent tous parfois. Il est **inutile** au-delà d'un certain point : un utilisateur dont la connexion mobile échoue une fois sur cent ne remarque pas qu'un service passe de 99,99 % à 99,999 %. Il est surtout **coûteux** : chaque neuf supplémentaire demande davantage de redondance, de tests et de prudence, donc moins de nouveautés livrées.

La fiabilité se compose aussi : un service qui dépend en série de cinq autres services disponibles à 99,9 % ne peut pas dépasser environ 99,5 %. On choisit donc un niveau **suffisant** pour que les utilisateurs soient satisfaits, on le mesure, et l'on accepte explicitement l'écart restant comme une marge de manœuvre.

## Les SLI : mesurer ce que vit l'utilisateur

Un **SLI** (indicateur de niveau de service) est une mesure de la qualité du service telle que la perçoit l'utilisateur. La forme recommandée est un **rapport** : le nombre d'événements bons divisé par le nombre total d'événements, ce qui donne un pourcentage entre 0 et 100. Quatre familles couvrent la plupart des besoins. La **disponibilité** compte les requêtes servies sans erreur serveur. La **latence** compte les requêtes servies en moins d'un seuil, par exemple 300 millisecondes. La **qualité** compte les réponses complètes plutôt que dégradées par un repli (chapitre 73). La **fraîcheur** compte, pour un traitement asynchrone ou une projection (chapitre 53), les données mises à jour en moins d'un délai donné.

Le choix du **point de mesure** compte autant que la formule. Mesurer au niveau du service lui-même ignore les pannes du répartiteur de charge ; mesurer au répartiteur ou à la passerelle est plus fidèle ; mesurer dans le navigateur l'est encore plus, mais inclut le réseau de l'utilisateur. On choisit aussi quelles requêtes comptent : les erreurs 4xx dues au client ne sont pas des échecs du service, les sondes de vitalité ne sont pas des utilisateurs. Un bon SLI porte sur un **parcours** qui a du sens : afficher le catalogue, valider une commande, se connecter.

## Les SLO et les SLA

Un **SLO** (objectif de niveau de service) fixe une cible pour un SLI sur une **fenêtre** de temps, en général glissante sur 28 ou 30 jours : « 99,9 % des requêtes de validation de commande réussissent sur 30 jours glissants », « 95 % des pages du catalogue répondent en moins de 300 millisecondes ». La fenêtre glissante évite l'effet de remise à zéro du début de mois. Chaque neuf réduit fortement l'indisponibilité tolérée.

```javascript
Objectif     Indisponibilité tolérée
             sur 30 jours      sur un an
99 %         7 h 12 min        3 j 15 h
99,5 %       3 h 36 min        1 j 20 h
99,9 %       43 min            8 h 46 min
99,95 %      22 min            4 h 23 min
99,99 %      4 min 19 s        52 min
```

À 99,99 %, l'équipe dispose de quatre minutes par mois : aucun humain n'a le temps d'être alerté, de comprendre et de corriger. Ce niveau exige une détection et un retour en arrière entièrement automatiques. Le **SLA** (accord de niveau de service) est différent : c'est un **engagement contractuel** envers un client, assorti de pénalités, souvent des avoirs sur la facture. Il est fixé plus bas que le SLO interne, pour que l'équipe soit alertée et réagisse bien avant que le contrat ne soit en jeu. Les SLA des fournisseurs de cloud se lisent avec cette grille : ils disent ce qui sera remboursé, pas ce qui est garanti.

## Le budget d'erreur

Le **budget d'erreur** est le complément du SLO : avec un objectif de 99,9 % sur 30 jours et dix millions de requêtes, l'équipe peut se permettre dix mille requêtes en échec. Ce budget n'est pas un échec à éviter à tout prix, c'est une **ressource à dépenser** : en déploiements, en expérimentations, en migrations, en maintenance. Un service qui termine chaque mois avec tout son budget intact est probablement trop prudent, ou son objectif trop bas pour ses utilisateurs.

Le budget devient un outil de décision quand une **politique** écrite, acceptée par l'équipe produit et l'équipe technique, dit ce qui se passe selon son état. Tant qu'il reste du budget, on livre au rythme habituel. Quand il est épuisé ou se consume trop vite, les mises en production non urgentes sont suspendues, et l'effort va à la fiabilité : corriger les causes des incidents, renforcer les tests, améliorer le retour en arrière. Le débat entre vitesse et stabilité, que les indicateurs DORA du chapitre 86 mesurent, se tranche alors sur des chiffres plutôt que sur des impressions. Les stratégies de déploiement du chapitre 87 utilisent ce même SLO comme seuil : un canari qui consomme le budget trop vite est retiré automatiquement.

## Alerter sur la consommation du budget

Alerter dès qu'une seule requête échoue réveille les équipes pour rien ; alerter sur un taux d'erreur fixe de 1 % pendant cinq minutes manque les dégradations lentes. La méthode recommandée alerte sur le **taux de consommation** du budget : le rythme auquel on le dépense, rapporté au rythme qui l'épuiserait exactement en fin de fenêtre. Un taux de 1 consomme le budget en 30 jours ; un taux de 14,4 consomme 2 % du budget en une heure et l'épuiserait en deux jours ; un taux de 6 l'épuiserait en cinq jours.

```yaml
groups:
  - name: slo-validation-commande
    rules:
      - alert: BudgetErreurConsommationRapide
        expr: |
          taux_erreur:validation:1h > (14.4 * 0.001)
          and
          taux_erreur:validation:5m > (14.4 * 0.001)
        labels: { gravite: page }
      - alert: BudgetErreurConsommationLente
        expr: |
          taux_erreur:validation:6h > (6 * 0.001)
          and
          taux_erreur:validation:30m > (6 * 0.001)
        labels: { gravite: ticket }
```

Chaque alerte combine une **fenêtre longue**, qui garantit que la consommation est significative, et une **fenêtre courte**, qui garantit qu'elle est toujours en cours et permet à l'alerte de s'éteindre vite après la correction. Une consommation rapide déclenche un appel à la personne d'astreinte ; une consommation lente crée un ticket à traiter dans les jours suivants. Les séries comme `taux_erreur:validation:1h` sont des **règles d'enregistrement** précalculées à partir des compteurs du chapitre 96.

## Des alertes qui méritent d'être reçues

Une bonne alerte répond à trois critères. Elle porte sur un **symptôme** ressenti par les utilisateurs, comme la consommation du budget, plutôt que sur une cause supposée, comme un processeur à 90 %, qui peut être sans conséquence. Elle est **actionnable** : la personne réveillée peut faire quelque chose, maintenant. Elle est **documentée** : chaque alerte renvoie vers une **procédure d'intervention** qui explique ce qu'elle signifie, comment vérifier, quelles actions tenter et qui appeler.

Les causes restent utiles, mais sur les tableaux de bord et en tickets : un disque qui sera plein dans trois jours mérite un ticket, pas un réveil à trois heures du matin. La **fatigue des alertes** est le principal ennemi : une équipe qui reçoit cinquante alertes par semaine, dont quarante-huit sans suite, finit par ignorer les deux qui comptent. Chaque alerte qui s'est déclenchée sans action utile doit être corrigée ou supprimée.

## L'astreinte

L'**astreinte** organise la disponibilité d'une personne capable de réagir en dehors des heures de travail. Elle tourne sur une **rotation** d'au moins quatre à six personnes pour rester soutenable, avec un remplaçant et un chemin d'**escalade** vers un expert ou un responsable quand le problème dépasse la personne d'astreinte. Les équipes réparties sur plusieurs fuseaux horaires peuvent se relayer pour que personne ne soit réveillé la nuit.

La charge se mesure : nombre d'alertes par période d'astreinte, nombre de réveils, temps passé en intervention. Une astreinte saine reçoit peu d'appels, chacun justifié. Les équipes qui développent un service et en assurent l'astreinte ont un intérêt direct à le rendre fiable et observable ; c'est l'un des arguments du principe « qui le construit le fait tourner ».

## La gestion d'un incident

Un **incident** est une dégradation du service qui demande une réponse coordonnée. La gestion d'incident structurée, inspirée des services de secours, distingue des **rôles** clairs dès que l'incident dépasse une personne. Le **responsable de l'incident** coordonne, décide et délègue, mais ne tape pas lui-même les commandes. Les **opérateurs** enquêtent et agissent. Le **responsable de la communication** informe les parties prenantes internes et les utilisateurs. Un **scribe** tient la chronologie des observations, des hypothèses et des actions, avec leurs heures.

On déclare l'incident tôt, avec un niveau de **gravité** défini à l'avance selon l'impact (par exemple, de « fonctionnalité secondaire dégradée » à « service totalement indisponible pour tous »), ce qui détermine qui est mobilisé et à quelle fréquence on communique. On ouvre un canal dédié, unique, où toute l'information converge. Déclarer un incident qui s'avère mineur ne coûte presque rien ; en déclarer un trop tard coûte cher. La communication externe passe par une **page de statut** hébergée hors de l'infrastructure concernée, mise à jour à intervalles réguliers, même quand il n'y a rien de nouveau.

## Atténuer avant de comprendre

La priorité d'un incident est de **rétablir le service**, pas de trouver la cause. Les actions d'atténuation sont connues à l'avance et rapides : revenir à la version précédente si un déploiement récent coïncide (chapitre 87), désactiver un drapeau de fonctionnalité, basculer vers une autre zone ou région, augmenter la capacité, activer le délestage ou un mode dégradé (chapitre 73), bloquer un client ou un robot qui sature le service. La question « qu'est-ce qui a changé récemment ? » est la plus rentable : déploiements, changements de configuration, de trafic, de dépendances.

On évite pendant l'incident les corrections risquées en production et les modifications non tracées. Chaque action est annoncée dans le canal avant d'être exécutée, et son effet vérifié sur les mêmes indicateurs qui ont déclenché l'alerte. La cause profonde, elle, se cherche une fois le service rétabli, avec la chronologie et les données conservées.

## Le post-mortem sans reproche

Après chaque incident significatif, l'équipe rédige un **post-mortem** : un document qui décrit ce qui s'est passé, pourquoi, et ce qui va changer. Le principe fondateur est l'absence de **reproche** : on part du fait que chacun a agi raisonnablement avec les informations dont il disposait. Chercher un coupable apprend aux équipes à cacher leurs erreurs ; chercher pourquoi le système a permis l'erreur apprend à le rendre plus robuste.

```javascript
Post-mortem : échec des paiements, 19 novembre
Impact      : 38 % des validations en échec pendant 47 min,
              18 % du budget d'erreur mensuel consommé
Détection   : alerte de consommation rapide, 6 min après
Chronologie : 10:02 déploiement 2.14.0 de l'API paiements
              10:08 alerte, déclaration de l'incident
              10:21 hypothèse du déploiement écartée à tort
              10:43 délai du fournisseur identifié dans les traces
              10:49 retour à 2.13.2, rétablissement
Causes      : délai d'appel divisé par dix dans la configuration
              test de charge absent du pipeline
Actions     : valider la configuration en CI (équipe paiements)
              ajouter le délai à l'analyse du canari (plateforme)
```

On parle de **causes contributives** au pluriel, plutôt que d'une cause racine unique : un incident résulte presque toujours de plusieurs facteurs, techniques et organisationnels. Les **actions** ont un responsable et une échéance, et leur suivi compte davantage que la qualité du document. Partager les post-mortems largement fait profiter toute l'organisation des leçons d'une équipe.

## Pièges courants

Le premier piège est de viser **100 %** ou un nombre de neuf hors de portée. Le deuxième est le SLI mesuré **au mauvais endroit**, qui affiche 100 % pendant que les utilisateurs voient des erreurs. Le troisième est d'avoir des SLO **sans politique** de budget : un chiffre que personne ne consulte. Le quatrième est l'alerte sur les **causes** plutôt que sur les symptômes, et la fatigue qui s'ensuit. Le cinquième est l'alerte **sans procédure**. Le sixième est de chercher la cause avant d'atténuer. Le septième est le post-mortem **accusateur**, ou sans actions suivies. Le dernier est de confondre SLO et SLA, et de s'engager contractuellement sur sa cible interne.

## Côté frontend

L'expérience de l'utilisateur se mesure le mieux dans le navigateur. Un SLI frontend peut compter les **chargements de page** dont l'indicateur de plus grand affichage est inférieur à 2,5 secondes, les **interactions** dont la réactivité est bonne, ou les **parcours** complets réussis, comme l'ajout au panier suivi d'une validation sans erreur. Ces SLI s'appuient sur la supervision des utilisateurs réels du chapitre 96 et seront détaillés dans le chapitre 99 consacré à la performance web.

Le frontend participe aussi à la réponse aux incidents. Un **bandeau** alimenté par la page de statut ou par un drapeau de fonctionnalité informe les utilisateurs d'une dégradation en cours, ce qui réduit les tickets de support. Les **modes dégradés** prévus à l'avance, comme masquer les recommandations quand leur service est en panne ou permettre de consulter les commandes sans pouvoir en passer, transforment une panne totale en panne partielle. Un **interrupteur d'urgence** côté client (chapitre 87) permet de désactiver une fonctionnalité défaillante sans déployer. Enfin, les erreurs JavaScript et les échecs d'appels d'API remontés par la télémétrie sont souvent le premier signal d'un incident qui ne touche qu'un navigateur ou une version de l'application.

<aside class="key-takeaways">

On vise une fiabilité suffisante et chiffrée, jamais 100 %. Un SLI mesure la qualité vécue par l'utilisateur sous forme d'un rapport d'événements bons sur le total : disponibilité, latence, qualité, fraîcheur, mesurées au plus près de l'utilisateur et sur des parcours significatifs. Un SLO fixe une cible sur une fenêtre glissante ; un SLA est un engagement contractuel, plus lâche. Le budget d'erreur, complément du SLO, est une ressource à dépenser, et une politique écrite dit quoi faire quand il s'épuise. On alerte sur le taux de consommation du budget avec deux fenêtres, sur des symptômes, avec une procédure pour chaque alerte, et l'on combat la fatigue des alertes. L'astreinte tourne sur une rotation soutenable avec escalade. Un incident se gère avec des rôles clairs, une gravité, un canal unique et une page de statut ; on atténue d'abord, on comprend ensuite. Le post-mortem sans reproche identifie les causes contributives et des actions suivies.

</aside>
