---
number: 40
title: "Versionner une API"
goal: "Faire évoluer une API sans casser les clients existants."
part: "IV"
---

Une API publiée devient un contrat. Dès qu'un client l'utilise, une application mobile, un partenaire, un autre service ou simplement le frontend de la même équipe, chaque modification du serveur peut le casser. Le problème n'est pas de faire évoluer l'API, ce qui est inévitable, mais de le faire sans briser ceux qui en dépendent, souvent sans même savoir qui ils sont ni quand ils se mettront à jour. Pour un développeur frontend, la situation rappelle la publication d'un paquet npm : la gestion sémantique de version, le semver, sert exactement à signaler aux consommateurs ce qu'une nouvelle version risque de casser. Une API a besoin de la même discipline, avec une difficulté supplémentaire : on ne peut pas obliger un client à rester sur l'ancienne version d'un serveur, puisqu'il n'existe qu'un serveur.

## Ce qui casse, et ce qui ne casse pas

La première compétence est de savoir reconnaître une **rupture de compatibilité**. Sont en général sans danger, à condition que les clients soient tolérants :

- ajouter un endpoint, une méthode ou une ressource ;
- ajouter un champ dans une réponse ;
- ajouter un paramètre optionnel dans une requête, avec une valeur par défaut qui conserve l'ancien comportement ;
- assouplir une validation, par exemple accepter une chaîne plus longue.

Sont des ruptures :

- supprimer ou renommer un champ, un endpoint ou un paramètre ;
- changer le type d'un champ, même subtilement : un identifiant numérique qui devient une chaîne, une date qui change de format, un montant en euros qui passe en centimes ;
- rendre obligatoire un paramètre qui était optionnel, ou durcir une validation ;
- changer la signification d'une valeur ou le comportement par défaut, par exemple un tri qui devient décroissant ;
- changer les codes de statut ou la structure des erreurs, sur lesquels les clients ont bâti leur gestion d'erreur ;
- rendre nullable un champ qui ne l'était pas.

Certaines modifications sont ambiguës. Ajouter une valeur à une énumération, comme un nouveau statut de commande `REMBOURSEE`, ne change pas le format, mais un client qui fait un `switch` exhaustif sur les statuts plantera ou affichera n'importe quoi. Ajouter une erreur de validation nouvelle peut bloquer un client qui envoyait jusque-là des données acceptées. La règle de prudence est de considérer qu'un comportement observable finit toujours par être utilisé par quelqu'un : c'est la **loi de Hyrum**, formulée chez Google. Même l'ordre des champs ou le texte d'un message d'erreur peut avoir été codé en dur chez un client.

## Des clients tolérants

L'autre moitié du contrat se joue chez le client. Le principe de robustesse, souvent appelé **lecteur tolérant**, demande au client d'ignorer les champs qu'il ne connaît pas, de ne pas dépendre de l'ordre des champs, de prévoir une branche par défaut pour les valeurs d'énumération inconnues, et de ne lire que ce dont il a besoin. Un client TypeScript qui valide la réponse avec un schéma strict refusant les champs supplémentaires transforme chaque ajout côté serveur en panne : mieux vaut un schéma qui laisse passer les champs inconnus. Avec des clients tolérants, l'essentiel des évolutions se fait par ajouts, sans jamais changer de version.

## Éviter la nouvelle version : l'évolution compatible

Une nouvelle version d'API est coûteuse : deux contrats à documenter, à tester et à maintenir, et des clients à faire migrer. La meilleure stratégie est donc de l'éviter le plus longtemps possible, en appliquant à l'API le schéma **étendre puis contracter**, que le chapitre 24 a présenté pour les migrations de schéma de base de données :

1. **Étendre** : ajouter le nouveau champ ou le nouvel endpoint à côté de l'ancien. Par exemple, ajouter `montantCentimes` en conservant `montant`, et renseigner les deux.
2. **Migrer** : faire passer les clients au nouveau champ, en les prévenant et en suivant leur progression.
3. **Contracter** : quand plus personne n'utilise l'ancien champ, le supprimer.

GraphQL, au chapitre 38, et Protobuf, au chapitre 39, sont conçus autour de ce principe : on ajoute, on marque comme déprécié, on observe, on retire. En REST, la même discipline s'applique, à condition de savoir qui utilise quoi.

## Quand il faut une nouvelle version

Certaines refontes ne se font pas par petites touches : un modèle de ressources entièrement revu, une sémantique différente, une authentification incompatible. Il faut alors publier une version majeure distincte, et choisir où la signaler.

- **Dans le chemin** : `/v1/commandes`, `/v2/commandes`. C'est la solution la plus répandue, parce qu'elle est visible, simple à router dans une passerelle ou un répartiteur, facile à tester avec un navigateur ou `curl`, et à mettre en cache. Son défaut théorique est qu'une même ressource change d'URL selon la version.
- **Dans un en-tête** : un en-tête dédié, comme `Api-Version: 2`, ou la négociation de contenu avec un type de média versionné, comme `Accept: application/vnd.exemple.v2+json`. Les URL restent stables, ce qui est plus fidèle à l'esprit de REST, mais la version devient invisible dans les journaux et les outils, et les caches doivent en tenir compte avec l'en-tête `Vary`.
- **Dans un paramètre de requête** : `?version=2`. Simple, mais facile à oublier et mélangé aux filtres.

Une variante remarquable est le **versionnement par date**, popularisé par Stripe. Chaque compte client est figé sur la version de l'API en vigueur à sa première utilisation, comme `2024-06-20`, et peut demander une version plus récente avec un en-tête. Côté serveur, le code ne connaît que la dernière version ; une chaîne de petites transformations, une par changement incompatible, convertit les réponses vers la forme attendue par chaque version plus ancienne. Chaque client avance à son rythme, et le serveur n'entretient pas plusieurs implémentations complètes. Ce modèle demande un investissement important, mais il permet de faire évoluer l'API en continu sans jamais casser un intégrateur.

Quel que soit l'emplacement, une version d'API n'est pas un numéro de déploiement. On ne versionne que les ruptures de contrat, avec un numéro majeur ; les ajouts compatibles se font sans changer de version, exactement comme une version mineure en semver ne demande aucune action des consommateurs.

## Le cycle de dépréciation

Retirer quelque chose demande un processus annoncé, pas une suppression silencieuse :

1. **Annoncer** la dépréciation dans la documentation, le journal des modifications et, pour les API publiques, par courriel aux intégrateurs, avec la date de retrait et le guide de migration.
2. **Signaler dans les réponses** : l'en-tête `Deprecation` indique qu'un endpoint est déprécié, et l'en-tête `Sunset`, défini par la RFC 8594, donne la date à laquelle il cessera de fonctionner. Un lien vers la documentation de migration peut accompagner les deux. Des clients bien écrits journalisent ces en-têtes et alertent leurs développeurs.
3. **Mesurer l'usage** : journaliser les appels à la version dépréciée par client, pour savoir qui contacter et quand le retrait devient possible. Sans cette mesure, on retire à l'aveugle ou l'on ne retire jamais.
4. **Accompagner les retardataires** : des tests de coupure planifiés, quelques minutes puis quelques heures où l'ancienne version renvoie une erreur `410 Gone`, font apparaître les clients oubliés avant la date définitive.
5. **Retirer**, puis répondre durablement `410 Gone` plutôt que `404`, pour que l'erreur soit explicite.

Les délais varient selon les clients : quelques semaines pour un service interne dont on connaît tous les consommateurs, douze à vingt-quatre mois pour une API publique utilisée par des partenaires.

## Le cas particulier des applications mobiles et du frontend

Une application web monopage se met à jour au prochain chargement, mais pas instantanément : un utilisateur qui garde un onglet ouvert depuis trois jours exécute encore l'ancienne version du JavaScript, qui appelle l'API avec l'ancien contrat. Lors d'un déploiement où backend et frontend changent ensemble, il existe donc toujours une période où un ancien frontend parle à un nouveau backend, et parfois l'inverse, si le déploiement du backend est progressif. Chaque déploiement doit rester compatible avec la version précédente de l'autre côté, ce qui revient à appliquer étendre puis contracter même entre deux composants de la même équipe. Certaines applications détectent la nouvelle version et invitent l'utilisateur à recharger la page.

Pour une application mobile, la situation est plus dure : une partie des utilisateurs ne met jamais à jour. Une version installée il y a deux ans continue d'appeler l'API. Les équipes mobiles prévoient donc un mécanisme de **version minimale** : l'application interroge au démarrage un endpoint qui indique la plus ancienne version encore prise en charge, et affiche un écran de mise à jour obligatoire si nécessaire. Sans ce mécanisme, un endpoint ne peut jamais être retiré.

## Vérifier la compatibilité automatiquement

Les ruptures accidentelles se détectent mieux par des outils que par la vigilance :

- **Comparer les contrats** : un outil compare le fichier OpenAPI ou `.proto` de la branche avec celui de la version publiée et fait échouer la CI en cas de rupture, comme un champ supprimé ou un type modifié.
- **Les tests de contrat pilotés par les consommateurs** : avec un outil comme Pact, chaque client publie la liste des interactions dont il dépend, les requêtes qu'il envoie et les champs qu'il lit dans les réponses. Le fournisseur rejoue ces attentes dans sa propre CI avant chaque déploiement. On sait ainsi non seulement qu'un champ a disparu, mais surtout quel client il aurait cassé.
- **Rejouer du trafic réel** sur la nouvelle version, dans un environnement de test, et comparer les réponses à l'ancienne.

```javascript
GET /v1/commandes/42

HTTP/1.1 200 OK
Deprecation: @1735689600
Sunset: Fri, 31 Dec 2027 23:59:59 GMT
Link: <https://docs.exemple.test/migration-v2>; rel="deprecation"
```

## Versionner aussi les événements

Les mêmes questions se posent pour les messages échangés de façon asynchrone, comme les événements publiés dans une file que présentera le chapitre 42 : un consommateur peut lire un événement publié il y a plusieurs jours, avec un ancien format. On y applique les mêmes règles, ajouts compatibles et lecteurs tolérants, avec souvent un champ de version de schéma dans chaque message et un registre de schémas qui refuse les modifications incompatibles.

<aside class="key-takeaways">

Faire évoluer une API, c'est d'abord distinguer les ajouts compatibles, nouveaux endpoints, nouveaux champs, paramètres optionnels, des ruptures, suppression, renommage, changement de type ou de sens, durcissement des validations. Avec des clients tolérants, la plupart des évolutions se font sans nouvelle version, en étendant, migrant puis contractant. Quand une rupture est inévitable, on publie une version majeure, le plus souvent dans le chemin, parfois dans un en-tête ou par date, et l'on retire l'ancienne au terme d'un cycle de dépréciation annoncé, signalé par les en-têtes `Deprecation` et `Sunset`, et mesuré. Frontends restés ouverts et applications mobiles jamais mises à jour imposent de rester compatible avec les anciens clients, et les tests de contrat détectent les ruptures avant le déploiement.

</aside>
