---
numero: 68
titre: "Cohérence forte et cohérence à terme"
objectif: "Savoir ce que l'utilisateur voit selon le modèle de cohérence."
partie: "VII"
---

Le chapitre 67 a posé le compromis : dès que les données sont répliquées, il faut arbitrer entre cohérence, disponibilité et latence. Mais « cohérence » n'est pas un mot binaire. Entre la linéarisabilité, où tout se passe comme s'il n'existait qu'une copie, et la cohérence à terme, où les copies finissent seulement par se rejoindre, il existe toute une gamme de garanties intermédiaires. Chacune répond à une question simple : qu'est-ce que l'utilisateur peut voir, et dans quel ordre ? Ce chapitre parcourt cette gamme, montre les anomalies que chaque modèle autorise, et présente les techniques qui permettent d'obtenir une garantie utile sans payer le prix de la plus forte.

## Un modèle de cohérence est un contrat

Un **modèle de cohérence** est un contrat entre un système de stockage et ceux qui le lisent : il dit quelles valeurs une lecture a le droit de renvoyer, compte tenu des écritures passées. Plus le contrat est strict, plus il est simple à utiliser pour le développeur, et plus il coûte cher en latence et en disponibilité. Plus il est souple, plus le système est rapide et tolérant aux pannes, et plus le code applicatif doit gérer lui-même les situations étranges.

La meilleure façon de comparer les modèles est de regarder les **anomalies** qu'ils autorisent. Une lecture qui renvoie une valeur plus ancienne que la précédente, une réponse visible avant la question à laquelle elle répond, une modification qui disparaît après un rechargement : chaque modèle interdit certaines de ces situations et en tolère d'autres. Choisir un modèle, c'est choisir les anomalies que l'application sait absorber.

## La cohérence forte : la linéarisabilité

La garantie la plus forte, présentée au chapitre 67, est la **linéarisabilité**. Chaque opération semble s'exécuter instantanément, à un moment situé entre son envoi et sa réponse, et toutes les opérations s'ordonnent sur une seule ligne de temps compatible avec le temps réel. Concrètement, dès qu'une écriture a été confirmée, toute lecture qui commence ensuite, depuis n'importe quel client et sur n'importe quelle réplique, voit cette écriture ou une plus récente.

```javascript
  client A :  [ écrit x = 2 ]
  client B :                    [ lit x ] -> doit renvoyer 2
  client C :           [ lit x ]         -> 1 ou 2 (chevauche)
```

La lecture de B commence après la confirmation de l'écriture : elle doit voir 2. La lecture de C chevauche l'écriture : elle peut renvoyer l'ancienne ou la nouvelle valeur, mais une fois qu'un client a vu 2, plus personne ne doit voir 1. C'est ce qui rend la linéarisabilité indispensable pour un verrou, une élection de leader ou une contrainte d'unicité : deux clients ne peuvent pas croire tous les deux avoir obtenu le verrou. Son coût est connu : chaque opération doit se coordonner avec une majorité de répliques, ce qui ajoute au moins un aller-retour réseau et rend le système indisponible pour la minorité en cas de partition.

## Sérialisabilité et cohérence séquentielle

Deux notions voisines sont souvent confondues avec la linéarisabilité. La **sérialisabilité** est une garantie sur les transactions : le résultat de transactions concurrentes est le même que si elles s'étaient exécutées l'une après l'autre, dans un certain ordre. C'est le niveau d'isolation le plus élevé des bases relationnelles, vu dans la partie consacrée aux bases de données. Mais cet ordre n'a pas besoin de respecter le temps réel : une base sérialisable peut placer une transaction lue après une écriture confirmée avant celle-ci dans l'ordre logique. La linéarisabilité, elle, porte sur des opérations isolées et respecte le temps réel. La combinaison des deux s'appelle la **sérialisabilité stricte**, garantie par les bases distribuées les plus exigeantes.

La **cohérence séquentielle** est un cran en dessous de la linéarisabilité : toutes les opérations s'ordonnent sur une seule ligne de temps, que tous les clients voient dans le même ordre, et les opérations de chaque client y apparaissent dans l'ordre où il les a faites. Mais cet ordre global peut s'écarter du temps réel : une lecture peut renvoyer une valeur légèrement en retard, pourvu que tout le monde voie les changements dans le même ordre.

## La cohérence causale

La **cohérence causale** relâche encore la contrainte : elle n'impose un ordre qu'entre les opérations liées par une relation de cause à effet. Si une écriture a pu influencer une autre, parce que son auteur l'avait lue avant d'écrire, tout le monde doit voir la première avant la seconde. Les écritures sans lien entre elles, dites concurrentes, peuvent apparaître dans des ordres différents selon les répliques.

L'exemple classique est un fil de commentaires. Une personne publie une question ; une autre la lit et publie une réponse. Sans cohérence causale, un troisième lecteur, servi par une réplique en retard, peut voir la réponse sans la question, ce qui n'a aucun sens. Avec la cohérence causale, la réponse ne devient visible qu'avec la question. En revanche, deux commentaires indépendants publiés au même moment peuvent apparaître dans un ordre différent pour deux lecteurs, ce qui ne gêne personne.

La cohérence causale a une propriété remarquable : c'est le modèle le plus fort qui reste disponible pendant une partition. Elle se met en œuvre en accompagnant chaque écriture de ses dépendances, sous forme de numéros de version ou d'horloges logiques, que le chapitre 69 présente en détail.

## La cohérence à terme

À l'autre extrémité se trouve la **cohérence à terme** (eventual consistency) : si l'on cesse d'écrire, toutes les répliques finissent par converger vers la même valeur. C'est tout. Le modèle ne dit ni quand la convergence arrive, ni ce qu'une lecture peut renvoyer en attendant. Une lecture peut renvoyer une valeur ancienne, puis une plus récente, puis de nouveau l'ancienne si le client est servi par une autre réplique.

Cette faiblesse apparente est aussi sa force. Chaque réplique peut répondre seule, sans coordination, ce qui donne la latence la plus faible et la disponibilité la plus forte : c'est le choix PA/EL du chapitre 67. Et dans la plupart des cas, le retard réel se mesure en millisecondes. Le DNS, les caches de contenu, les compteurs de mentions « j'aime », les index de recherche ou les vues dénormalisées d'un CQRS sont à terme, et cela suffit largement.

Le problème n'est pas tant le retard que les **anomalies visibles** qu'il provoque pour un utilisateur donné. Ces anomalies se corrigent sans renoncer à la cohérence à terme globale, grâce à des garanties limitées au point de vue de chaque client.

## Les garanties propres à un client

Quatre garanties, définies au début des années 1990, rendent un système à terme acceptable du point de vue d'un client, sans imposer d'ordre global :

- **Lire ses propres écritures** : après avoir écrit une valeur, un client ne lit jamais une valeur plus ancienne. L'utilisateur qui modifie son profil le voit modifié au rechargement.
- **Lectures monotones** : après avoir lu une valeur, un client ne lit jamais une valeur plus ancienne. Un message affiché ne disparaît pas au rafraîchissement suivant.
- **Écritures monotones** : les écritures d'un même client sont appliquées dans l'ordre où il les a faites, sur toutes les répliques. Un renommage suivi d'une suppression ne s'inverse pas.
- **Écritures qui suivent les lectures** : une écriture faite après une lecture est ordonnée après l'écriture qui a produit la valeur lue. Une réponse ne précède jamais la question qu'elle cite.

Ces garanties ne concernent que ce qu'un client observe de ses propres actions. Deux utilisateurs différents peuvent toujours voir des états différents, mais chacun voit une histoire qui avance et qui tient compte de ce qu'il a fait. C'est souvent exactement ce que l'interface a besoin de promettre.

## Mettre en œuvre ces garanties

La technique la plus répandue consiste à faire porter au client une **position** : un numéro de version, un horodatage logique ou la position dans le journal de réplication de la dernière écriture qu'il a faite ou vue. À chaque lecture, le client envoie cette position, et la réplique ne répond que si elle est au moins aussi avancée ; sinon, elle attend un instant, ou la requête est redirigée vers le leader.

```javascript
type Position = number; // version ou position dans le journal

async function lire(cle: string, vue: Position) {
  const r = choisirReplique();
  if (r.positionAppliquee() >= vue) return r.lire(cle);
  const ok = await r.attendrePosition(vue, 50); // 50 ms max
  return ok ? r.lire(cle) : leader.lire(cle);
}
```

Côté serveur, après une écriture, la position renvoyée par la base principale est transmise au client, par exemple dans un en-tête de réponse ou un cookie, puis renvoyée à chaque requête suivante. Pour les lectures monotones, il suffit que le client garde la position la plus élevée qu'il a observée. Une variante plus simple, présentée au chapitre 67, consiste à lire sur la base principale pendant quelques secondes après une écriture ; elle fonctionne bien tant que le retard de réplication reste inférieur à cette durée.

Une autre approche est l'**affinité** : servir toutes les requêtes d'un même client par la même réplique. Ses lectures deviennent monotones tant que la réplique ne change pas, mais la garantie tombe au premier basculement, et l'équilibrage de charge en souffre. On la réserve aux cas simples.

## Comment les copies convergent

La cohérence à terme suppose un mécanisme de convergence. Les systèmes de type Dynamo en combinent plusieurs. La **réparation à la lecture** : quand une lecture interroge plusieurs répliques et constate un écart, elle renvoie la valeur la plus récente et met à jour les répliques en retard. L'**anti-entropie** : un processus de fond compare périodiquement les répliques, souvent à l'aide d'arbres d'empreintes qui localisent rapidement les écarts, et recopie ce qui manque. Le **transfert différé** : une écriture destinée à une réplique injoignable est conservée par une autre, qui la lui transmet à son retour.

Converger suppose aussi de savoir quelle valeur garder quand deux écritures concurrentes se rencontrent. La règle « la dernière écriture gagne » est la plus simple, mais elle perd silencieusement l'une des deux écritures, et dépend d'horloges dont le chapitre 69 montre les limites. Les alternatives sont de conserver les versions concurrentes pour que l'application les fusionne, ou d'utiliser des CRDT, présentés au chapitre 67, dont les opérations convergent par construction.

## La cohérence à terme entre services

La cohérence à terme ne concerne pas que les répliques d'une même base. Dès qu'un service publie des événements que d'autres consomment pour mettre à jour leurs propres données, l'ensemble devient cohérent à terme : c'est le cas du transfert d'état porté par l'événement du chapitre 52 et des projections du CQRS au chapitre 53. Un client créé dans le service des comptes apparaît dans le service de facturation quelques instants plus tard, pas au même moment.

La question utile n'est alors pas « est-ce cohérent ? » mais « quel est le retard, et que se passe-t-il pendant ce retard ? ». Le retard se **mesure** : écart entre la position du dernier événement publié et celle du dernier événement traité par chaque consommateur, ou âge du plus vieil événement non traité. Un tableau de bord qui suit cet écart transforme une inquiétude vague en indicateur surveillé, avec une alerte quand il dépasse quelques secondes. On parle parfois de **cohérence bornée** quand le système garantit un retard maximal, en temps ou en nombre de versions.

## Choisir un modèle

Le choix se fait par cas d'usage, pas pour tout le système. Les opérations qui protègent une ressource unique, comme un verrou, un stock limité, l'unicité d'un identifiant ou un solde qui ne doit jamais devenir négatif, demandent la linéarisabilité ou une transaction sur une seule base. Les échanges entre personnes, comme les commentaires, les messages ou les documents partagés, demandent au moins la cohérence causale. Les données affichées à l'utilisateur qui vient de les modifier demandent la lecture de ses propres écritures. Le reste, qui forme souvent la majorité des lectures, se contente de la cohérence à terme : compteurs, recommandations, statistiques, résultats de recherche.

Une même application combine donc plusieurs modèles, souvent dans le même écran. Le titre d'un document vient d'une lecture forte, sa liste de lecteurs récents d'une vue à terme. Beaucoup de bases permettent d'ailleurs de choisir le niveau requête par requête, comme les niveaux ONE et QUORUM vus au chapitre 67.

## Pièges courants

Le premier piège est de **supposer une cohérence forte sans l'avoir vérifiée**. Ajouter une réplique en lecture ou un cache devant une base forte rend le système à terme, sans que le code qui lit s'en aperçoive. Le test classique est d'écrire puis de relire immédiatement : s'il passe en développement, sur une seule machine, il peut échouer en production.

Le deuxième est de **lire après écrire au travers de deux chemins différents** : l'écriture passe par l'API, la lecture par un index de recherche alimenté par événements, et l'élément créé n'apparaît pas dans la liste. Le troisième est l'**oscillation** : un équilibreur de charge qui envoie les lectures successives d'un même utilisateur à des répliques différentes, qui voit alors les données avancer puis reculer. Le quatrième est de **vérifier un invariant sur une lecture à terme** : contrôler qu'il reste des places en lisant une réplique en retard, puis réserver, c'est accepter la surréservation. Le dernier est de **ne pas mesurer le retard** : une projection bloquée depuis une heure reste cohérente à terme au sens strict, mais l'application est cassée.

## Côté frontend

Le frontend est le premier endroit où les anomalies de cohérence deviennent visibles, et il dispose de ses propres remèdes. Après une mutation, invalider une requête et la relancer aussitôt peut faire revenir l'ancienne valeur si l'API lit sur une réplique en retard. Deux solutions : utiliser la réponse de la mutation pour mettre à jour le cache directement, plutôt que de relire, ou transmettre la position renvoyée par l'écriture pour que la relecture attende la bonne version.

```javascript
const qc = useQueryClient();
const mutation = useMutation({
  mutationFn: enregistrerProfil,
  onSuccess: (profil) => {
    // la réponse fait foi : pas de relecture immédiate
    qc.setQueryData(["profil", profil.id], profil);
  },
});
```

Le cache côté client garantit aussi des lectures monotones à sa façon : il est sage de comparer la version reçue à celle déjà affichée et d'ignorer une réponse plus ancienne, comme on ignore une réponse arrivée dans le désordre au chapitre 66. Enfin, l'interface peut rendre la cohérence à terme explicite : un indicateur « mise à jour en cours », un horodatage « il y a 2 minutes » ou un élément affiché en grisé en attendant sa confirmation disent honnêtement à l'utilisateur ce qu'il regarde.

<aside class="retenir">

Un modèle de cohérence est un contrat sur ce qu'une lecture peut renvoyer, et se compare par les anomalies qu'il autorise. La linéarisabilité respecte le temps réel et convient aux verrous et à l'unicité, au prix d'une coordination à chaque opération ; la sérialisabilité porte sur les transactions et ne respecte pas forcément le temps réel. La cohérence causale ordonne les opérations liées par une cause et reste disponible pendant une partition. La cohérence à terme promet seulement la convergence, mais devient acceptable avec les garanties propres à un client : lire ses propres écritures, lectures monotones, écritures monotones, écritures qui suivent les lectures, obtenues en transmettant une position de version. On choisit le modèle par cas d'usage, on mesure le retard des copies, et l'on évite de vérifier un invariant sur une lecture à terme.

</aside>
