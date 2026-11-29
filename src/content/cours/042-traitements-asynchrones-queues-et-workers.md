---
numero: 42
titre: "Traitements asynchrones : queues et workers"
objectif: "Savoir quand sortir un traitement de la requête HTTP et comment."
partie: "IV"
---

Une requête HTTP est faite pour être courte. Le client attend, une connexion reste ouverte, un fil d'exécution ou une place dans la boucle d'événements est occupé, et chaque intermédiaire, répartiteur de charge, passerelle, proxy, applique son propre délai d'expiration, souvent de trente à soixante secondes. Or beaucoup de traitements ne tiennent pas dans ce cadre : générer un PDF de deux cents pages, transcoder une vidéo, envoyer dix mille courriels, produire un export comptable, appeler un service tiers lent ou capricieux. Les exécuter pendant la requête, c'est faire attendre l'utilisateur, risquer l'expiration au milieu du travail et perdre le résultat au premier incident. La réponse consiste à sortir ces traitements de la requête : la requête enregistre le travail à faire, et des processus séparés, les **workers**, l'exécutent à leur rythme. L'analogie frontend est directe : on ne bloque pas le fil principal du navigateur avec un calcul lourd, on le confie à un Web Worker et on affiche un indicateur de progression.

## Quand sortir un traitement de la requête

Plusieurs critères conduisent à rendre un traitement asynchrone.

- **La durée.** Au-delà de quelques centaines de millisecondes, ou quand la durée est imprévisible, l'attente pèse sur l'expérience et sur les ressources du serveur.
- **Le besoin de résultat immédiat.** Si la réponse n'a pas besoin du résultat, il n'y a aucune raison d'attendre. Après une inscription, l'utilisateur a besoin de savoir que son compte existe, pas que le courriel de bienvenue est parti.
- **La tolérance aux pannes.** Un traitement asynchrone peut être réessayé automatiquement, plus tard, sans que l'utilisateur ait à recommencer.
- **Le lissage de la charge.** Une file absorbe les pics : mille demandes d'export arrivées en une minute sont traitées progressivement par dix workers, au lieu de saturer la base en même temps.
- **Le découplage.** L'appel à un service tiers lent ou instable ne fait plus dépendre la disponibilité de l'API de la sienne.

À l'inverse, tout rendre asynchrone a un coût : plus de composants à exploiter, des états intermédiaires à exposer, des erreurs qui surviennent loin de l'utilisateur, une cohérence qui n'est plus immédiate. Un traitement rapide, nécessaire à la réponse et fiable reste dans la requête.

## Producteurs, file et workers

Le modèle compte trois rôles. Le **producteur**, en général le code de l'API, dépose un message dans une **file**. Le message décrit le travail : « générer la facture de la commande 42 ». La file le conserve de façon durable jusqu'à ce qu'un **worker**, un processus qui tourne en permanence et écoute la file, le prenne, l'exécute, puis confirme son traitement par un **acquittement**. Tant que l'acquittement n'est pas reçu, la file considère le message comme en cours ; si le worker meurt ou dépasse un délai, appelé délai de visibilité dans certains services, le message redevient disponible pour un autre worker.

Les outils se répartissent en quelques familles. Les courtiers de messages classiques comme RabbitMQ ou les files gérées des fournisseurs de cloud, comme Amazon SQS, distribuent chaque message à un consommateur et le suppriment une fois acquitté. Des bibliothèques de tâches s'appuient sur Redis ou sur la base de données elle-même, comme BullMQ dans l'écosystème Node.js ou Sidekiq en Ruby, et ajoutent des fonctions pratiques : priorités, tâches différées, tableaux de bord. Kafka, enfin, est d'une autre nature : un journal d'événements persistant que plusieurs consommateurs relisent chacun à leur rythme ; la partie consacrée aux systèmes distribués le présente en détail. Pour des volumes modestes, une simple table de tâches en base, lue avec `SELECT ... FOR UPDATE SKIP LOCKED`, suffit souvent et évite un composant supplémentaire : chaque worker verrouille une ligne que les autres ignorent, mécanisme qui prolonge les verrous du chapitre 18.

## Le contrat HTTP d'un traitement asynchrone

Côté API, le traitement mis en file se traduit par le code `202 Accepted`, comme l'avait annoncé le chapitre 37 : la demande est acceptée, mais pas encore exécutée. La réponse indique où suivre l'avancement, en général une ressource qui représente la tâche, désignée par l'en-tête `Location` :

```javascript
POST /v1/exports HTTP/1.1
Content-Type: application/json

{"format": "csv", "periode": "2026-10"}

HTTP/1.1 202 Accepted
Location: /v1/exports/7f3c9a
Content-Type: application/json

{"id": "7f3c9a", "statut": "en_attente"}
```

Le client a ensuite trois manières de connaître le résultat. Il peut **interroger** régulièrement la ressource de tâche, qui passe par les statuts `en_attente`, `en_cours`, puis `terminee`, avec un lien vers le fichier produit, ou `echouee`, avec une description de l'erreur ; dans une application React, une requête TanStack Query avec un intervalle de rafraîchissement qui s'arrête quand le statut est final fait exactement cela. Il peut recevoir une **notification poussée**, par WebSocket ou Server-Sent Events comme au chapitre 9, ce qui évite l'interrogation répétée. Un système tiers, enfin, peut fournir une URL de **rappel**, un webhook, que le serveur appelle à la fin du traitement. L'interrogation est la plus simple et la plus robuste ; les deux autres sont plus réactives mais demandent davantage d'infrastructure.

## Les garanties de livraison

Une file ne peut pas garantir qu'un message sera traité exactement une fois. Elle offre l'une de deux garanties. Avec **au plus une fois**, le message est acquitté dès sa réception, avant le traitement : si le worker plante ensuite, le travail est perdu. Avec **au moins une fois**, le message est acquitté après le traitement : si le worker plante entre la fin du travail et l'acquittement, le message est redistribué et le travail est refait. La seconde garantie est presque toujours celle qu'on choisit, parce qu'un traitement perdu est en général pire qu'un traitement en double. Elle impose en contrepartie que les workers soient **idempotents**, c'est-à-dire qu'un message traité deux fois produise le même effet qu'une seule fois, sujet du chapitre 43. Un worker qui envoie un courriel, débite un compte ou incrémente un compteur doit donc vérifier, d'une manière ou d'une autre, qu'il ne l'a pas déjà fait.

L'ordre n'est pas garanti non plus, sauf dans des files explicitement ordonnées, et alors seulement au sein d'un même groupe ou d'une même partition, au prix d'un débit moindre. Un worker ne doit donc pas supposer que « commande créée » arrive avant « commande payée ».

## Gérer les échecs

Un traitement échoue pour des raisons passagères, un service tiers indisponible, une base momentanément surchargée, ou définitives, un fichier corrompu, une commande supprimée entre-temps. Les échecs passagers se réessaient, avec un délai qui augmente à chaque tentative et un nombre maximal d'essais. Au-delà, le message part dans une **file de messages morts**, ou dead letter queue : une file à part où il est conservé, avec la cause de l'échec, pour être examiné. Sans cette file, un **message empoisonné**, qui fait planter le worker à chaque tentative, serait redistribué indéfiniment et bloquerait parfois la file entière. Une fois le défaut corrigé, on réinjecte les messages morts dans la file principale. Un nombre de messages morts qui augmente déclenche une alerte : c'est souvent le seul signe visible d'une panne qui ne touche aucun utilisateur directement.

Chaque tâche doit aussi avoir une durée maximale. Un worker bloqué indéfiniment sur un appel réseau sans délai d'expiration occupe une place pour rien et peut faire croire à tort que la file est vide de travail.

## La double écriture et le motif outbox

Un piège classique guette le producteur. Le code de l'API enregistre une commande en base, puis publie un message « facturer la commande 42 ». Ces deux écritures touchent deux systèmes différents, la base et la file, et aucune transaction ne les englobe. Si le processus s'arrête entre les deux, la commande existe mais ne sera jamais facturée. Si l'on publie d'abord, le worker peut chercher une commande que la transaction n'a pas encore validée, ou qui a finalement été annulée par un retour arrière.

Le motif de la **boîte d'envoi transactionnelle**, ou outbox, résout ce problème. Le message n'est pas envoyé directement : il est inséré dans une table `outbox` de la même base, dans la même transaction que la commande, ce qui garantit, grâce aux propriétés ACID du chapitre 16, que les deux existent ou qu'aucun n'existe. Un processus relais lit ensuite cette table et publie les messages dans la file, en les marquant comme publiés. Le relais peut publier deux fois un même message s'il plante au mauvais moment, ce qui est acceptable puisque les consommateurs sont idempotents.

```sql
BEGIN;
INSERT INTO commandes (id, client_id, montant, statut)
VALUES (42, 7, 4990, 'payee');
INSERT INTO outbox (id, type, charge, cree_le)
VALUES (gen_random_uuid(), 'CommandePayee',
        '{"commandeId": 42, "version": 1}', now());
COMMIT;
```

Une variante remplace le relais par la capture des changements de la base, en lisant directement son journal de réplication, ce qui rejoint le mécanisme présenté au chapitre 22.

## Commandes et événements

Deux sortes de messages circulent dans les files, et la distinction compte. Une **commande** demande à un destinataire précis de faire quelque chose : « envoyer le courriel de confirmation ». Elle a un seul consommateur, et l'émetteur attend que le travail soit fait. Un **événement** annonce que quelque chose s'est produit : « la commande 42 a été payée ». L'émetteur ne sait pas qui l'écoute ; la facturation, l'entrepôt et le programme de fidélité peuvent chacun s'y abonner, sans que le service de commande ne change. Les événements sont publiés selon le modèle publication et abonnement, et c'est sur eux que se construit l'architecture événementielle, que la partie consacrée à l'architecture approfondit.

Un événement publié est un contrat, au même titre qu'une API, et un consommateur peut lire des jours plus tard un message produit avec un ancien format. Comme l'avait annoncé le chapitre 40, on applique donc les mêmes règles d'évolution : ajouts compatibles, consommateurs tolérants, champ de version dans chaque message. Dans les systèmes importants, un **registre de schémas** conserve les schémas de chaque type d'événement, décrits en Avro, en Protobuf ou en JSON Schema, et refuse à la publication toute modification incompatible avec les versions précédentes, exactement comme une vérification de contrat en CI.

## Dimensionner et observer

L'indicateur le plus important d'une file n'est pas sa longueur mais l'**âge du plus ancien message** : une file de dix mille messages traités en trente secondes va bien, une file de cent messages dont le plus ancien attend depuis deux heures signale un problème. Le nombre de workers s'ajuste sur ces mesures, souvent automatiquement. Augmenter le nombre de workers n'est cependant pas gratuit : cinquante workers qui écrivent tous dans la même base peuvent la saturer, et l'on borne donc la concurrence pour protéger les ressources en aval. On sépare aussi les files par priorité, pour qu'un export massif ne retarde pas les courriels de réinitialisation de mot de passe.

Les tâches planifiées, comme un rapport chaque nuit, relèvent de la même infrastructure. Avec plusieurs instances, il faut s'assurer qu'une seule déclenche la tâche, grâce à un verrou partagé ou à un planificateur unique qui dépose un message dans la file.

## Les pièges courants

Le message doit contenir des identifiants plutôt que des objets complets : un worker qui reçoit `{"commandeId": 42}` relit l'état à jour, alors qu'une copie de la commande peut être périmée quand le message est enfin traité. Les gros contenus, comme un fichier à analyser, sont déposés dans un stockage d'objets et le message ne transporte que leur référence. Les déploiements doivent laisser aux workers le temps de finir la tâche en cours : à la réception du signal d'arrêt, un worker cesse de prendre de nouveaux messages et termine le sien, sans quoi chaque déploiement interrompt des traitements. Enfin, un traitement asynchrone qui échoue sans que personne ne le voie est le pire des cas : chaque tâche doit laisser une trace, un statut consultable et des journaux corrélés à la requête d'origine.

<aside class="retenir">

Un traitement long, non nécessaire à la réponse ou dépendant d'un tiers instable sort de la requête HTTP : l'API dépose un message dans une file, répond `202 Accepted` avec l'adresse d'une ressource de suivi, et des workers l'exécutent en acquittant chaque message après traitement. La livraison est au moins une fois, donc les workers doivent être idempotents, et l'ordre n'est pas garanti. Les échecs passagers sont réessayés avec un délai croissant, les autres finissent dans une file de messages morts surveillée. Le motif outbox écrit le message dans la même transaction que les données pour éviter la double écriture. Les événements, contrairement aux commandes, ont plusieurs abonnés et se versionnent comme une API, avec un registre de schémas. On surveille l'âge du plus ancien message.

</aside>
