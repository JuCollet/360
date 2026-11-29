---
number: 71
title: "Kafka et le streaming d'événements"
goal: "Topics, partitions, consumer groups : le modèle mental de Kafka."
part: "VII"
---

Les chapitres 42 et 58 ont présenté deux façons de faire circuler des messages entre services : la file de travail, où chaque message est traité une fois puis disparaît, et le pub/sub, où un événement est diffusé à tous les abonnés présents. Kafka propose un troisième modèle, plus puissant et souvent mal compris : le **journal distribué**. Les événements n'y sont pas consommés mais conservés, dans l'ordre, et chaque lecteur avance à son rythme dans cet historique. Le chapitre 58 avait annoncé ce point : la conservation des messages et la relecture de l'historique par chaque groupe d'abonnés. Ce chapitre construit le modèle mental de Kafka, topic, partition, groupe de consommateurs et position, et montre ce qu'il garantit vraiment.

## Le journal comme abstraction

Au cœur de Kafka se trouve une structure très simple : un **journal** en ajout seul. Chaque nouvel enregistrement est écrit à la fin et reçoit un numéro croissant, sa **position** (offset). Rien n'est modifié ni supprimé au moment de la lecture. Un lecteur se contente de retenir jusqu'où il a lu, et demande la suite.

```javascript
  position :   0     1     2     3     4     5     6
            [ e0 ][ e1 ][ e2 ][ e3 ][ e4 ][ e5 ][ e6 ] <- écriture
                         ^                 ^
              facturation (lu jusqu'à 2)   statistiques (5)
```

Cette différence avec une file classique change tout. Dans une file, un message traité est retiré : un seul consommateur en profite, et l'historique est perdu. Dans un journal, deux lecteurs indépendants peuvent lire les mêmes événements, chacun à sa vitesse, et un nouveau lecteur ajouté six mois plus tard peut repartir du début. Le journal devient une **source de vérité rejouable**, ce que le chapitre 52 recherchait avec l'event sourcing et le chapitre 53 avec la reconstruction des projections. C'est aussi le journal ordonné du chapitre 70, appliqué cette fois aux données métier plutôt qu'à la coordination.

## Topics et partitions

Les enregistrements sont rangés dans des **topics**, un par catégorie d'événements : commandes, paiements, clics. Un topic n'est pas un seul journal mais un ensemble de **partitions**, chacune étant un journal indépendant avec ses propres positions. Les partitions sont réparties sur les différentes machines du groupe, appelées **brokers**, ce qui permet à un topic de dépasser la capacité d'une seule machine.

La partition est à la fois l'**unité d'ordre** et l'**unité de parallélisme**. L'ordre n'est garanti qu'à l'intérieur d'une partition : deux enregistrements d'une même partition sont toujours lus dans l'ordre d'écriture, mais rien n'ordonne deux enregistrements de partitions différentes. Et le nombre de partitions fixe le nombre maximal de lecteurs qui peuvent traiter un topic en parallèle au sein d'un même groupe.

## La clé de partition

Chaque enregistrement peut porter une **clé**. Par défaut, le producteur calcule une empreinte de la clé et choisit la partition en conséquence : tous les enregistrements de même clé tombent dans la même partition, donc sont ordonnés entre eux. C'est l'**ordre par clé de partition** déjà évoqué au chapitre 52 : en prenant l'identifiant de la commande comme clé, tous les événements d'une commande, créée, payée, expédiée, sont lus dans le bon ordre, tandis que des commandes différentes sont traitées en parallèle.

Le choix de la clé est une décision de conception importante. Une clé trop grossière, comme le pays, concentre le trafic sur quelques partitions et crée des **partitions chaudes**. Une absence de clé répartit bien la charge, mais supprime toute garantie d'ordre entre les événements d'une même entité. Enfin, ajouter des partitions à un topic modifie la correspondance entre clés et partitions : les nouveaux événements d'une commande peuvent atterrir ailleurs que les anciens, ce qui casse l'ordre pendant la transition. On dimensionne donc le nombre de partitions avec une marge dès le départ.

## Produire de façon fiable

Le producteur choisit le niveau de confirmation qu'il attend. Avec `acks=0`, il n'attend rien et peut perdre des messages sans le savoir. Avec `acks=1`, il attend que le broker leader de la partition ait écrit l'enregistrement. Avec `acks=all`, il attend que toutes les répliques à jour l'aient reçu, ce qui est le réglage à retenir pour des événements métier.

```java
Properties p = new Properties();
p.put("acks", "all");
p.put("enable.idempotence", "true"); // pas de doublon
p.put("linger.ms", "5");             // regrouper les envois
var producteur = new KafkaProducer<String, String>(p);

producteur.send(new ProducerRecord<>(
    "commandes", commande.id(), json(evenement)));
```

L'option d'**idempotence du producteur** attribue un numéro de séquence à chaque envoi, ce qui permet au broker d'ignorer les doublons créés par un nouvel essai après une réponse perdue. Les envois sont regroupés en lots, au prix de quelques millisecondes d'attente, ce qui améliore fortement le débit. Reste un problème que Kafka ne résout pas seul : publier un événement et modifier sa base de données dans la même transaction. C'est le rôle du motif outbox présenté au chapitre 42, dont un connecteur peut lire la table pour alimenter Kafka.

## Les groupes de consommateurs

Les lecteurs s'organisent en **groupes de consommateurs**, identifiés par un nom. Au sein d'un groupe, chaque partition est attribuée à un seul consommateur à la fois : les consommateurs se partagent le travail, comme les consommateurs concurrents du chapitre 58. Entre groupes différents, en revanche, tout est indépendant : chaque groupe lit l'intégralité du topic, avec ses propres positions, ce qui réalise la diffusion.

```javascript
  topic commandes : P0  P1  P2  P3

  groupe facturation (2 instances) : A <- P0,P1   B <- P2,P3
  groupe statistiques (1 instance) : C <- P0,P1,P2,P3
  groupe emails (5 instances)      : 4 actives, 1 inoccupée
```

Un même topic sert donc à la fois de file de travail répartie et de canal de diffusion, selon la façon dont on regroupe les lecteurs. La conséquence pratique est directe : un groupe ne peut pas avoir plus de consommateurs actifs que le topic n'a de partitions. Quand une instance rejoint ou quitte un groupe, ou cesse de donner signe de vie, Kafka **rééquilibre** les partitions entre les membres restants. Pendant ce rééquilibrage, la lecture est suspendue sur les partitions concernées.

## Positions et garanties de livraison

Chaque groupe enregistre dans Kafka la position atteinte sur chaque partition : on parle de **valider la position** (commit). Le moment où l'on valide détermine la garantie obtenue. Valider après le traitement donne une livraison **au moins une fois** : si le consommateur tombe entre le traitement et la validation, son remplaçant reprendra à l'ancienne position et retraitera les derniers enregistrements. Valider avant le traitement donne une livraison **au plus une fois** : une panne pendant le traitement fait perdre les enregistrements concernés.

```java
consommateur.subscribe(List.of("commandes"));
while (actif) {
  var lot = consommateur.poll(Duration.ofMillis(500));
  for (var r : lot) {
    traiterSiNouveau(r.key(), r.value()); // idempotent
  }
  consommateur.commitSync(); // après traitement
}
```

La règle courante est donc : valider après traitement, et rendre le traitement **idempotent**, par exemple avec la table de messages reçus (inbox) du chapitre 43 ou une écriture conditionnelle sur la version de l'entité. Kafka propose aussi une forme d'**exactement une fois**, au moyen de transactions qui lient la lecture d'un topic, l'écriture dans un autre et la validation des positions. Elle ne vaut qu'à l'intérieur de Kafka : dès que le traitement écrit dans une base externe ou appelle une API, c'est l'idempotence du consommateur qui protège des doublons.

## Réplication et durabilité

Chaque partition est répliquée sur plusieurs brokers, typiquement trois. L'une des copies est le **leader** de la partition, qui reçoit toutes les écritures et lectures ; les autres le suivent, comme dans la réplication avec leader du chapitre 67. L'ensemble des répliques suffisamment à jour forme les **répliques synchronisées**. Avec `acks=all`, une écriture n'est confirmée que lorsqu'elles l'ont toutes reçue, et le réglage `min.insync.replicas=2` impose qu'au moins deux copies soient à jour, faute de quoi l'écriture est refusée : Kafka choisit alors la cohérence plutôt que la disponibilité.

Si le broker leader tombe, une réplique synchronisée prend le relais. La décision de qui devient leader est prise par un contrôleur, lui-même répliqué grâce à un protocole de consensus dérivé de Raft, présenté au chapitre 70. Les versions récentes de Kafka intègrent ce contrôleur et se passent ainsi de ZooKeeper.

## Rétention, compaction et relecture

Un topic conserve ses enregistrements selon une **politique de rétention** : sept jours, un mois, une taille maximale, ou indéfiniment. La lecture ne supprime rien. Une autre politique, la **compaction**, conserve pour chaque clé seulement le dernier enregistrement : un topic compacté devient l'équivalent d'une table, qui donne l'état actuel de chaque entité tout en restant un flux de modifications. Une valeur vide pour une clé sert de marqueur de suppression.

La relecture est l'un des grands atouts du modèle. Pour construire une nouvelle projection, il suffit de créer un nouveau groupe de consommateurs et de lire le topic depuis le début. Pour corriger un bogue dans un consommateur, on le corrige, on remet ses positions en arrière, et on retraite l'historique. Ce que le chapitre 53 présentait comme la reconstruction d'une projection devient une opération courante, à condition que le traitement soit idempotent et que la rétention couvre la période voulue.

## Schémas et évolution

Un topic est un contrat entre des producteurs et des consommateurs qui ne se connaissent pas toujours, et qui peuvent relire des événements écrits des mois auparavant. Le format des événements doit donc évoluer avec prudence. Le registre de schémas présenté au chapitre 42 vérifie que chaque nouvelle version d'un schéma reste compatible avec les précédentes : ajouter un champ facultatif est sans risque, en supprimer un ou en changer le type casse les consommateurs. Les conventions du chapitre 52 s'appliquent pleinement : nom au passé, enveloppe avec identifiant, type, version et identifiant de corrélation.

## Du message au flux

Kafka ne sert pas seulement à transporter des messages : il permet de traiter des **flux** en continu. Une bibliothèque de traitement de flux lit un ou plusieurs topics, filtre, transforme, agrège sur des **fenêtres** de temps (le nombre de commandes par minute), joint un flux d'événements avec une table d'état (enrichir chaque commande avec les données du client), et écrit le résultat dans d'autres topics. Cette **dualité entre flux et table** est centrale : une table est l'état obtenu en appliquant un flux de modifications, et un flux est l'historique des modifications d'une table. C'est la même idée qu'un réducteur qui transforme une suite d'actions en état.

## Quand choisir Kafka

Kafka se justifie quand on a besoin de **conserver** les événements pour les relire, de **plusieurs consommateurs indépendants** sur les mêmes données, d'un **ordre par entité** à grande échelle, ou d'un **débit élevé**, de l'ordre de centaines de milliers d'enregistrements par seconde. Pour distribuer des tâches entre quelques workers, avec des nouveaux essais et une file de messages morts, une file classique est plus simple : Kafka n'a pas de notion native de message refusé ou de délai avant nouvel essai par message, et un enregistrement dont le traitement échoue bloque sa partition tant qu'on ne l'a pas écarté. Kafka est aussi un système exigeant à exploiter, que beaucoup d'équipes préfèrent consommer comme service géré.

## Pièges courants

Le premier piège est de **mal choisir la clé** : sans clé, l'ordre par entité est perdu ; avec une clé trop grossière, quelques partitions concentrent la charge. Le deuxième est de **sous-dimensionner les partitions**, ce qui plafonne le parallélisme, ou d'en ajouter plus tard en cassant l'ordre des clés existantes. Le troisième est un **traitement trop long** entre deux lectures : Kafka croit le consommateur mort, rééquilibre le groupe, et les mêmes enregistrements sont traités deux fois, en boucle. Le quatrième est de **ne pas surveiller le retard des consommateurs**, l'écart entre la dernière position écrite et la dernière position validée, qui est l'indicateur de santé principal, comme au chapitre 68. Le cinquième est le **message empoisonné** : un enregistrement qui fait échouer le traitement à chaque essai bloque toute sa partition, d'où la nécessité de l'écarter dans un topic dédié après quelques tentatives. Le dernier est d'**envoyer de gros fichiers** dans Kafka plutôt qu'une référence vers un stockage d'objets.

## Côté frontend

Un navigateur ne se connecte jamais directement à Kafka : il n'en parle pas le protocole, et exposer les brokers serait un risque de sécurité. Le schéma courant place un service intermédiaire, souvent le BFF du chapitre 54, qui consomme les topics utiles et pousse les événements vers les clients par WebSocket ou par Server-Sent Events. Ce dernier protocole offre une analogie directe avec la position : chaque événement porte un identifiant, et le navigateur, en se reconnectant, renvoie le dernier identifiant reçu pour reprendre là où il s'était arrêté.

```javascript
const source = new EventSource("/api/flux/commandes");
source.addEventListener("commande-expediee", (e) => {
  const evt = JSON.parse(e.data);
  qc.setQueryData(["commande", evt.id], evt.commande);
});
// à la reconnexion, le navigateur envoie Last-Event-ID
```

La relecture du journal a aussi son équivalent familier : les outils de débogage d'un magasin d'état, qui permettent de revenir en arrière et de rejouer les actions une à une, reposent exactement sur l'idée d'un état dérivé d'un historique conservé.

<aside class="key-takeaways">

Kafka est un journal distribué en ajout seul : les enregistrements sont conservés selon une politique de rétention, et chaque lecteur retient sa position. Un topic est découpé en partitions, unités d'ordre et de parallélisme ; la clé de partition garantit l'ordre par entité. Au sein d'un groupe de consommateurs, chaque partition est lue par un seul membre ; des groupes différents lisent tout indépendamment. Valider la position après traitement donne une livraison au moins une fois, qui impose un traitement idempotent. Les partitions sont répliquées, et `acks=all` avec un minimum de répliques synchronisées protège les écritures. La compaction transforme un topic en table, et la relecture permet de reconstruire des projections. On surveille le retard des consommateurs et l'on écarte les messages empoisonnés.

</aside>
