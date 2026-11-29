---
numero: 72
titre: "Saga et transactions distribuées"
objectif: "Gérer une opération qui touche plusieurs services sans transaction globale."
partie: "VII"
---

Dans une base de données unique, une opération qui touche plusieurs tables s'enveloppe dans une transaction : tout réussit ou rien ne change. Dès que l'opération traverse plusieurs services, chacun avec sa propre base, cette protection disparaît. Le chapitre 46 a introduit la saga avec compensation comme réponse, et le chapitre 52 a comparé chorégraphie et orchestration ; le chapitre 66 a annoncé ce chapitre pour les opérations qui touchent plusieurs systèmes. Il s'agit ici d'aller plus loin : comprendre pourquoi la transaction globale est rarement une option, concevoir une saga qui tient face aux pannes, ordonner ses étapes, et traiter le problème que l'on oublie le plus souvent, l'absence d'isolation.

## Pourquoi pas une transaction globale

La solution classique au problème porte un nom : la **validation à deux phases**. Un coordinateur demande d'abord à chaque participant de se **préparer**, c'est-à-dire de tout vérifier, de verrouiller les données concernées et de promettre qu'il pourra valider. Si tous répondent oui, il leur ordonne de **valider** ; si un seul répond non, il leur ordonne d'annuler.

```javascript
  coordinateur        stock           paiement
       |-- préparer ->  |                |
       |-- préparer ------------------>  |
       |<-- prêt ------ |                |
       |<-- prêt ----------------------- |
       |-- valider -->  |                |
       |-- valider ------------------->  |
```

Le protocole est correct, mais ses défauts le rendent rare entre services. Il est **bloquant** : si le coordinateur tombe après la préparation, les participants restent avec des verrous posés, incapables de décider seuls, jusqu'à son retour. Il **tient des verrous** pendant au moins deux allers-retours réseau, ce qui réduit fortement le débit. Il exige que **tous les participants le parlent** : une base relationnelle oui, une API HTTP d'un prestataire de paiement ou un courtier de messages généralement non. Enfin, il couple la disponibilité de l'opération à celle de chaque participant, à l'opposé de l'autonomie recherchée avec les microservices du chapitre 46. On le réserve à des cas fermés, comme deux bases d'un même système qui le prennent en charge nativement.

## La saga, rappel et vocabulaire

Une **saga** découpe l'opération en une suite de **transactions locales**, chacune validée immédiatement dans la base d'un seul service. À chaque étape correspond une **compensation**, une action qui en annule l'effet métier. Si une étape échoue, on exécute les compensations des étapes déjà réalisées, dans l'ordre inverse.

```javascript
  T1 réserver stock   -> T2 débiter client  -> T3 planifier
       |                     |                  livraison
  C1 libérer stock    <- C2 rembourser      <- (échec de T3)
```

La différence fondamentale avec une transaction est que les effets intermédiaires sont **visibles** : entre T1 et T2, le stock est réellement réservé, et un autre utilisateur peut constater qu'il a baissé. La saga garantit que l'ensemble finit dans un état acceptable, tout réalisé ou tout compensé, mais pas que personne ne voit les étapes. C'est la cohérence à terme du chapitre 68, appliquée à un processus métier.

## Compenser n'est pas annuler

Une compensation n'efface pas le passé, elle ajoute une nouvelle action qui en neutralise l'effet. Un débit se compense par un **remboursement**, qui apparaît sur le relevé du client ; une réservation se compense par une libération ; un courriel de confirmation déjà parti ne peut pas être rappelé, il se compense au mieux par un second courriel d'excuse. Concevoir une saga, c'est donc d'abord concevoir ses compensations avec le métier, pas seulement avec la base de données.

Les compensations doivent obéir à deux règles. Elles doivent être **idempotentes**, car elles seront parfois exécutées deux fois après un nouvel essai, comme toute opération du chapitre 43. Et elles **ne doivent pas pouvoir échouer définitivement** : si le remboursement échoue, on ne peut pas « compenser la compensation ». On la réessaie donc jusqu'au succès, avec une attente exponentielle, et l'on alerte un humain si cela dure.

## Ordonner les étapes : le point de non-retour

Toutes les étapes ne se valent pas. On distingue les étapes **compensables**, qui peuvent être annulées ; l'étape **pivot**, après laquelle la saga ne revient plus en arrière ; et les étapes **réessayables**, qui suivent le pivot et doivent réussir tôt ou tard, quitte à réessayer longtemps. Une saga bien conçue place les étapes compensables et les plus susceptibles d'échouer **avant** le pivot, et seulement des étapes sûres après.

Dans l'exemple de la commande, le débit du client est un bon pivot : une fois l'argent encaissé, on veut aller jusqu'au bout. Les vérifications et la réservation du stock, qui peuvent échouer, viennent avant ; la planification de la livraison et l'envoi du courriel de confirmation, qu'on peut réessayer, viennent après. Placer l'envoi du courriel avant le débit serait une erreur classique : en cas de refus de paiement, le client aurait reçu une confirmation pour une commande qui n'existe pas.

## Orchestrer avec une machine à états

Le chapitre 52 a présenté les deux styles de coordination. La chorégraphie, où chaque service réagit aux événements des autres, convient aux sagas courtes ; au-delà de trois ou quatre étapes, le déroulement devient difficile à suivre, et les compensations encore plus. L'orchestration confie le déroulement à un **orchestrateur** qui envoie les commandes et attend les réponses. Cet orchestrateur est une **machine à états** au sens du chapitre 63, et son état doit être **persisté** : s'il redémarre au milieu d'une saga, il doit savoir où il en était.

```java
public void surReponse(Saga s, Reponse r) {
  switch (s.etat()) {
    case STOCK_DEMANDE -> {
      if (r.ok()) envoyer(s.avancer(PAIEMENT_DEMANDE),
                          new DebiterClient(s.id()));
      else s.terminer(ECHOUEE);
    }
    case PAIEMENT_DEMANDE -> {
      if (r.ok()) envoyer(s.avancer(LIVRAISON_DEMANDEE),
                          new PlanifierLivraison(s.id()));
      else envoyer(s.avancer(COMPENSATION_STOCK),
                   new LibererStock(s.id()));
    }
    case LIVRAISON_DEMANDEE -> s.terminer(TERMINEE);
    case COMPENSATION_STOCK -> s.terminer(ANNULEE);
  }
}
```

Chaque transition enregistre le nouvel état et la commande à envoyer dans la même transaction locale, puis l'outbox du chapitre 42 publie la commande. Les réponses portent l'identifiant de la saga, qui sert aussi d'identifiant de corrélation, et l'orchestrateur ignore une réponse qui ne correspond pas à l'état courant, ce qui le protège des doublons. Après le pivot, une réponse négative de la livraison ne déclenche pas de compensation mais un nouvel essai.

## Survivre aux pannes

Une saga dure de quelques millisecondes à plusieurs jours, et toutes les pannes du chapitre 66 peuvent l'interrompre. Trois mécanismes la rendent robuste. D'abord, chaque commande et chaque événement passent par l'**outbox**, pour ne jamais perdre un message entre la base et le courtier. Ensuite, chaque participant traite les commandes de façon **idempotente**, avec la saga et l'étape comme clé d'idempotence. Enfin, chaque étape a un **délai maximal** : si la réponse n'arrive pas, l'orchestrateur ne conclut pas à l'échec, puisqu'il ne sait pas si l'action a eu lieu, mais réinterroge le participant ou renvoie la commande, ce que l'idempotence rend sans danger.

Écrire soi-même un orchestrateur fiable demande du soin. Des **moteurs de flux de travail durables** existent pour cela : on y écrit la saga comme une fonction ordinaire, et le moteur enregistre chaque étape pour reprendre exactement au même point après un redémarrage, avec nouveaux essais et minuteries intégrés. Ils se justifient dès que les sagas sont nombreuses ou longues.

## Le problème oublié : l'isolation

Une saga est **ACD** plutôt qu'ACID : atomique au sens où tout finit réalisé ou compensé, cohérente à terme, durable, mais **sans isolation**. Les étapes intermédiaires sont visibles, et deux sagas concurrentes peuvent se gêner. Une saga lit un solde, une autre le modifie, la première écrit à partir d'une valeur périmée : c'est une mise à jour perdue. Un client voit une commande « payée » qui sera annulée une seconde plus tard : c'est une lecture d'un état provisoire.

Plusieurs contre-mesures limitent ces anomalies. Le **verrou sémantique** consiste à marquer les données touchées d'un statut provisoire, par exemple « en attente de paiement », que les autres opérations respectent : elles attendent, refusent ou traitent ce cas explicitement. Les **mises à jour commutatives**, qui donnent le même résultat quel que soit leur ordre, comme ajouter ou retirer une quantité plutôt qu'écrire une valeur absolue, rendent l'ordre indifférent. La **relecture** vérifie, avant d'écrire, que la donnée n'a pas changé depuis la lecture, grâce au contrôle de version optimiste des chapitres 52 et 63. Enfin, on place les étapes qui exposent un état aux utilisateurs le plus tard possible, après le pivot.

## Réserver, puis confirmer

Une forme particulièrement robuste de saga est la **réservation** : chaque participant réserve d'abord la ressource de façon provisoire, avec une date d'expiration, puis la confirme ou l'annule. Ce schéma, parfois appelé essayer, confirmer, annuler, donne au participant un verrou sémantique naturel, et la date d'expiration libère automatiquement les réservations abandonnées si l'orchestrateur disparaît.

```sql
-- Étape compensable : réserver si le stock le permet
UPDATE stocks SET reserve = reserve + :qte
WHERE produit_id = :id AND disponible - reserve >= :qte;

INSERT INTO reservations (saga_id, produit_id, qte, expire)
VALUES (:saga, :id, :qte, now() + interval '15 minutes');
```

La mise à jour conditionnelle vérifie l'invariant sur la source de vérité, comme le recommandait le chapitre 68, et la réservation est elle-même idempotente si l'identifiant de la saga y est unique. Une tâche périodique libère les réservations expirées. Les sites de billetterie et de réservation d'hôtels fonctionnent tous ainsi : la place est bloquée pendant le paiement, puis libérée si le délai est dépassé.

## Surveiller et intervenir

Une saga peut rester bloquée : un participant hors service pendant des heures, une compensation qui échoue sans cesse, une réponse qui n'arrive jamais. Il faut donc pouvoir **voir** les sagas en cours, leur état, leur âge et leur dernière erreur, retrouver toutes les traces d'une saga par son identifiant de corrélation, et alerter quand une saga dépasse une durée anormale. Certaines situations ne se règlent qu'avec une **intervention humaine** : un tableau de bord qui permet de relancer une étape, de forcer une compensation ou de clore manuellement une saga fait partie de la solution, pas d'un aveu d'échec.

## Et si l'on évitait la saga ?

Une saga a un coût réel : plus de code, plus d'états, plus de cas à tester. Avant d'en écrire une, il vaut la peine de vérifier que les frontières entre services sont les bonnes. Si deux services doivent presque toujours être modifiés ensemble et de façon atomique, ils appartiennent peut-être au même contexte délimité, au sens du chapitre 51, et une transaction locale dans un seul service serait plus simple et plus sûre. La saga est la bonne réponse quand l'opération traverse réellement des domaines autonomes ou des systèmes externes.

## Pièges courants

Le premier piège est de **concevoir les compensations après coup**, en découvrant qu'une étape ne peut pas être annulée. Le deuxième est de **mal placer le pivot**, en exécutant une action irréversible, comme un envoi de courriel ou un appel à un partenaire, avant une étape qui peut encore échouer. Le troisième est de **conclure à l'échec sur un délai dépassé**, puis de compenser une action qui a en réalité réussi, sans idempotence pour s'en protéger. Le quatrième est d'**ignorer l'isolation**, en laissant deux sagas modifier les mêmes données sans verrou sémantique ni contrôle de version. Le cinquième est de **ne pas persister l'état de l'orchestrateur**, si bien qu'un redémarrage laisse des sagas à moitié faites, que personne ne voit. Le dernier est la **chorégraphie trop longue**, où personne ne sait plus quel événement déclenche quoi.

## Côté frontend

Pour l'utilisateur, une saga se traduit par une opération qui n'est pas terminée quand la page répond. L'API renvoie souvent `202 Accepted` avec l'identifiant de l'opération, comme au chapitre 42, et l'interface doit afficher un état intermédiaire honnête, « paiement en cours de vérification », plutôt qu'un succès prématuré. Elle suit ensuite l'avancement par interrogation périodique ou par un flux d'événements.

```javascript
const { data } = useQuery({
  queryKey: ["commande", id],
  queryFn: () => lireCommande(id),
  refetchInterval: (q) =>
    q.state.data?.statut === "EN_COURS" ? 2000 : false,
});
// EN_COURS -> « Vérification du paiement… »
// ANNULEE  -> expliquer pourquoi et proposer de réessayer
```

L'interface doit aussi prévoir l'issue négative : une commande affichée comme confirmée puis compensée doit être expliquée, pas simplement disparaître. Côté soumission, désactiver le bouton et envoyer une clé d'idempotence évite de lancer deux sagas pour un double clic, comme au chapitre 66. Une mise à jour optimiste suivie d'un retour arrière en cas d'erreur est d'ailleurs une saga miniature, dont la compensation est le retour à l'état précédent.

<aside class="retenir">

La validation à deux phases garantit l'atomicité entre plusieurs bases, mais elle est bloquante, tient des verrous et suppose que tous les participants la prennent en charge : on l'évite entre services. La saga enchaîne des transactions locales, chacune associée à une compensation métier, idempotente et réessayée jusqu'au succès. On place les étapes compensables et risquées avant le pivot, et seulement des étapes réessayables après. L'orchestrateur est une machine à états persistée, qui publie ses commandes par l'outbox, attend des réponses idempotentes et ne conclut jamais à l'échec sur un simple délai dépassé. Une saga n'a pas d'isolation : verrous sémantiques, réservations avec expiration, mises à jour commutatives et contrôle de version limitent les anomalies. On surveille les sagas bloquées et l'on prévoit l'intervention humaine.

</aside>
