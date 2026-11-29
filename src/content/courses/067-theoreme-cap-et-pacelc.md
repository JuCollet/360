---
number: 67
title: "Théorème CAP et PACELC"
goal: "Comprendre les compromis fondamentaux, et ce que CAP ne dit pas."
part: "VII"
---

Dès que les données d'un système sont copiées sur plusieurs machines, une question se pose : que faire quand ces machines ne peuvent plus se parler ? Le théorème CAP, énoncé par Eric Brewer en 2000 et démontré par Seth Gilbert et Nancy Lynch en 2002, y répond de façon tranchée : pendant une coupure, il faut choisir entre des réponses cohérentes et des réponses tout court. Ce résultat est l'un des plus cités de l'informatique distribuée, et l'un des plus mal compris, résumé à tort en « choisir deux propriétés sur trois ». Ce chapitre précise ce que dit réellement CAP, ce qu'il ne dit pas, et le complète par PACELC, qui décrit le compromis que l'on fait tous les jours, même quand le réseau fonctionne.

## Le point de départ : la réplication

On copie les données sur plusieurs machines pour trois raisons. La **disponibilité** : si une machine tombe, une autre peut prendre le relais. La **capacité** : plusieurs copies peuvent servir des lectures en parallèle. La **proximité** : une copie en Europe et une en Amérique réduisent la latence pour les utilisateurs de chaque continent. Chaque copie s'appelle une **réplique**.

Le schéma le plus courant est la réplication avec un **leader** : toutes les écritures passent par une réplique principale, qui les transmet aux autres, appelées suiveuses. Cette transmission peut être **synchrone**, le leader attendant la confirmation des suiveuses avant de répondre au client, ou **asynchrone**, le leader répondant tout de suite et propageant ensuite. La première garantit que les copies sont à jour, au prix d'une écriture plus lente et bloquée si une suiveuse ne répond pas ; la seconde est rapide, mais une lecture sur une suiveuse peut renvoyer une donnée périmée. L'écart entre le leader et une suiveuse s'appelle le **retard de réplication**. Tout le débat de ce chapitre est déjà là, en miniature.

## Les trois propriétés

CAP parle de trois propriétés, avec des définitions plus strictes que leur nom ne le laisse penser.

- **Cohérence** (Consistency) : chaque lecture renvoie la valeur de la dernière écriture validée, comme s'il n'existait qu'une seule copie des données. C'est la **linéarisabilité**, la forme la plus forte de cohérence, que le chapitre 68 situera parmi les autres modèles. Ce n'est pas le C d'ACID, qui parle du respect des contraintes d'intégrité.
- **Disponibilité** (Availability) : toute requête adressée à un nœud qui n'est pas en panne reçoit une réponse qui n'est pas une erreur, sans limite de temps imposée mais en un temps fini.
- **Tolérance au partitionnement** (Partition tolerance) : le système continue de fonctionner quand le réseau se coupe en groupes de nœuds qui ne peuvent plus communiquer entre eux, une **partition réseau**.

## Le théorème : pendant une partition, choisir

Imaginons deux répliques, A en Europe et B en Amérique, séparées par une coupure du lien transatlantique. Un client européen écrit une nouvelle valeur sur A. Un client américain lit sur B.

```javascript
   client 1                              client 2
      | écrit x = 2                          | lit x
      v                                      v
  [ Réplique A ]  ----- X coupure X -----  [ Réplique B ]
     x = 2                                    x = 1
```

B n'a que deux options. Soit il répond avec la valeur qu'il connaît, `x = 1`, et le système reste **disponible** mais n'est plus **cohérent** : deux clients voient deux valeurs différentes. Soit il refuse de répondre, ou attend que la coupure se termine, et le système reste **cohérent** mais n'est plus **disponible** pour ce client. Il n'existe pas de troisième option : B ne peut pas connaître une écriture qu'il n'a jamais reçue. C'est tout le contenu du théorème, et sa démonstration n'est guère plus longue que cet exemple.

## Pourquoi « deux sur trois » est trompeur

La formule populaire présente CAP comme un menu : on choisirait CA, CP ou AP. Mais la tolérance au partitionnement n'est pas une option que l'on peut décliner. Dans un système distribué, les coupures arrivent, comme l'a rappelé le chapitre 66 : le réseau n'est pas fiable. Un système « CA » serait un système qui n'a pas de réponse définie en cas de coupure, ce qui ne décrit en réalité qu'une base sur une seule machine.

La lecture correcte est donc conditionnelle : **quand une partition survient**, il faut choisir entre cohérence et disponibilité. Le reste du temps, CAP ne dit rien. Et ce choix n'est pas forcément global : un même système peut privilégier la cohérence pour certaines opérations (débiter un compte) et la disponibilité pour d'autres (afficher le nombre de vues d'une vidéo).

## Systèmes CP et AP en pratique

Un système **CP** refuse de répondre plutôt que de risquer une incohérence. Les magasins de configuration et de coordination comme etcd ou ZooKeeper en sont l'exemple type : ils servent à élire un leader ou à poser des verrous, et une réponse fausse y serait catastrophique. Pendant une partition, seul le groupe qui contient la majorité des nœuds continue d'accepter les écritures, selon le principe de consensus présenté au chapitre 70 ; la minorité refuse. Une base relationnelle avec une réplique synchrone se comporte de la même manière : si la réplique ne répond plus, les écritures se bloquent, à moins de basculer en mode asynchrone.

Un système **AP** continue de répondre de chaque côté de la coupure, quitte à servir des données périmées ou à accepter des écritures concurrentes qu'il faudra réconcilier ensuite. Le DNS en est un exemple ancien : les serveurs répondent avec ce qu'ils ont en cache, même si l'enregistrement a changé. Les bases inspirées de Dynamo, comme Cassandra, sont conçues pour rester disponibles, et réconcilient les copies après la coupure. La réconciliation demande une règle : garder l'écriture la plus récente (avec les risques liés aux horloges que décrit le chapitre 69), fusionner les valeurs, ou conserver les versions concurrentes et laisser l'application trancher.

## Ce que CAP ne dit pas

Le théorème a une portée plus étroite que sa réputation. Il ne parle que des **partitions**, pas des pannes de machines ni de la lenteur. Il utilise la définition la plus stricte de la cohérence, la linéarisabilité, alors que beaucoup de systèmes visent des garanties intermédiaires parfaitement utiles. Sa disponibilité est absolue, alors qu'en pratique un système qui répond à 99,99 % des requêtes est jugé disponible, même s'il n'est pas « A » au sens de CAP.

Surtout, CAP ignore la **latence**. Or, du point de vue d'un client, une partition est indiscernable d'une réponse très lente : on ne sait qu'il y a coupure qu'après avoir attendu assez longtemps. Le choix entre cohérence et disponibilité se fait donc concrètement au moment d'un délai maximal : quand il expire, renvoie-t-on une erreur, ou une valeur peut-être périmée ? Enfin, CAP ne dit rien du fonctionnement normal, qui représente pourtant l'immense majorité du temps.

## PACELC : le compromis de tous les jours

Daniel Abadi a proposé en 2010 une extension qui comble ce manque. Son nom se lit comme une phrase : s'il y a une **P**artition, choisir entre **A**vailability et **C**onsistency ; sinon (**E**lse), choisir entre **L**atency et **C**onsistency.

La seconde moitié est la plus utile au quotidien. Même sans coupure, garantir que toutes les copies sont à jour avant de répondre exige d'attendre que les autres répliques confirment, parfois sur un autre continent. Répondre tout de suite à partir d'une seule copie est rapide, mais risque de servir une valeur périmée. Ce compromis se paie à chaque requête, pas seulement lors d'incidents rares.

On classe alors les systèmes en deux lettres doubles. Un système **PA/EL** privilégie la disponibilité pendant une partition et la latence le reste du temps : c'est le réglage par défaut des bases de type Dynamo. Un système **PC/EC** privilégie la cohérence dans les deux cas, comme les bases distribuées qui garantissent des transactions sérialisables entre régions, au prix de latences d'écriture plus élevées. D'autres combinaisons existent, et beaucoup de systèmes permettent de régler ce choix opération par opération.

## Les quorums : un réglage concret

Dans les systèmes sans leader unique, le compromis se règle avec des **quorums**. Avec N copies de chaque donnée, on choisit W, le nombre de répliques qui doivent confirmer une écriture, et R, le nombre de répliques interrogées pour une lecture. Si W + R est strictement supérieur à N, chaque lecture touche au moins une réplique qui a reçu la dernière écriture.

```javascript
async function lireQuorum(cle: string, repliques: Replique[]) {
  const R = Math.floor(repliques.length / 2) + 1;
  const reponses = await premieresReponses(
    repliques.map((r) => r.lire(cle)), R);
  // garder la version la plus récente parmi les R réponses
  return reponses.reduce((a, b) =>
    b.version > a.version ? b : a);
}
```

Avec N = 3, W = 2 et R = 2, on tolère la perte d'une réplique tout en lisant toujours la dernière valeur écrite. Avec W = 1 et R = 1, on obtient la latence la plus faible et la disponibilité la plus forte, mais des lectures possiblement périmées. Certaines bases exposent ce choix requête par requête :

```sql
-- Lecture rapide, éventuellement périmée
CONSISTENCY ONE;
SELECT * FROM vues_video WHERE video_id = ?;

-- Lecture qui reflète les écritures en quorum
CONSISTENCY QUORUM;
SELECT solde FROM comptes WHERE compte_id = ?;
```

Les quorums ne suffisent pas toujours à obtenir une linéarisabilité stricte, notamment avec des écritures concurrentes, mais ils montrent que la cohérence n'est pas un interrupteur : c'est un curseur, dont on paie chaque cran en latence et en disponibilité.

## Choisir selon le métier

Le bon choix ne se décide pas dans l'absolu, mais selon le coût d'une incohérence pour le métier. Un panier d'achat qui affiche brièvement un article supprimé, un compteur de vues approximatif ou un fil d'actualité légèrement en retard ne gênent personne : la disponibilité et la latence comptent davantage. Un solde bancaire, un stock de places limitées ou l'attribution d'un identifiant unique ne tolèrent pas de valeur périmée au moment de la décision.

Beaucoup de métiers fonctionnent d'ailleurs déjà avec des incohérences temporaires et des mécanismes de rattrapage. Une compagnie aérienne vend plus de places qu'elle n'en a et gère les surréservations ; une banque autorise parfois un découvert imprévu et le régularise ensuite. Accepter une écriture pendant une coupure, puis **compenser** si elle se révèle impossible, est souvent plus rentable que de refuser des clients. C'est la logique de la saga du chapitre 72.

## Dans une application courante

Une application ordinaire avec une base relationnelle et des répliques en lecture rencontre ces compromis sans les nommer. Envoyer les lectures vers une réplique asynchrone allège la base principale, mais un utilisateur qui vient d'enregistrer une modification et recharge la page peut ne pas la voir. C'est le problème de la lecture de ses propres écritures, rencontré au chapitre 53 avec le CQRS et replacé parmi les modèles de cohérence au chapitre 68. Les remèdes courants consistent à lire sur la base principale juste après une écriture, ou pendant quelques secondes, ou pour les seules données de l'utilisateur concerné.

Le réglage de la réplication elle-même relève du même arbitrage. PostgreSQL, par exemple, permet de choisir avec `synchronous_commit` si une validation attend la confirmation d'une réplique, et peut même le régler transaction par transaction : on paie la latence d'une réplication synchrone pour un paiement, pas pour l'enregistrement d'une préférence d'affichage.

## Pièges courants

Le premier piège est de **cocher une case** : classer un système « AP » ou « CP » une fois pour toutes, alors que la plupart offrent des réglages par opération et que leur comportement réel dépend de la configuration. Le deuxième est de **confondre les cohérences** : la cohérence de CAP, la linéarisabilité, n'a rien à voir avec celle d'ACID, et un système peut respecter toutes ses contraintes d'intégrité tout en servant des lectures périmées.

Le troisième piège est d'**ignorer le fonctionnement normal** : se concentrer sur les partitions, rares, en oubliant que le compromis entre latence et cohérence de PACELC se paie à chaque requête. Le quatrième est de **ne pas prévoir la réconciliation** : choisir la disponibilité sans définir ce qui se passe quand deux écritures concurrentes se rencontrent conduit à des pertes silencieuses, la règle « la dernière écriture gagne » écrasant sans bruit une modification valide.

## Côté frontend

Une application web qui fonctionne hors connexion est un système AP assumé. Pendant que l'appareil est coupé du serveur, elle continue d'accepter les modifications de l'utilisateur dans un stockage local, puis les synchronise au retour du réseau, en réglant les éventuels conflits. Les applications de notes, de listes de tâches ou de documents partagés suivent ce modèle, parfois appelé local-first. Pour fusionner automatiquement des modifications concurrentes sans perte, certaines s'appuient sur des **CRDT**, des structures de données conçues pour que toutes les copies convergent vers le même état, quel que soit l'ordre d'arrivée des modifications.

À plus petite échelle, la mise à jour optimiste est un choix de type EL : afficher immédiatement le résultat supposé plutôt que d'attendre la confirmation du serveur, en privilégiant la latence perçue sur la certitude. Et le cache de données côté client, avec sa notion de données périmées et de revalidation, rend explicite le fait que l'écran montre une copie, éventuellement en retard, de l'état du serveur.

<aside class="key-takeaways">

Dès que les données sont répliquées, une partition oblige à choisir : répondre avec une valeur peut-être périmée, et rester disponible, ou refuser de répondre pour rester cohérent. C'est le contenu exact de CAP, où la tolérance au partitionnement n'est pas une option et où la cohérence désigne la linéarisabilité, sans rapport avec le C d'ACID. CAP ne dit rien de la latence ni du fonctionnement normal ; PACELC complète en rappelant qu'en l'absence de partition, on arbitre en permanence entre latence et cohérence. Les quorums, avec W + R supérieur à N, et les réglages par requête transforment ce compromis en curseur. Le bon réglage dépend du coût métier d'une incohérence, et choisir la disponibilité impose de prévoir la réconciliation des écritures concurrentes.

</aside>
