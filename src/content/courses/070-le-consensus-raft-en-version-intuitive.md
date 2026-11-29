---
number: 70
title: "Le consensus (Raft) en version intuitive"
goal: "Comprendre comment plusieurs machines se mettent d'accord malgré les pannes."
part: "VII"
---

Plusieurs chapitres précédents ont buté sur la même exigence : un verrou que deux processus ne peuvent pas détenir à la fois, un leader unique pour une base répliquée, un numéro croissant délivré sans doublon. Le chapitre 67 a montré que les systèmes CP comme etcd ou ZooKeeper y parviennent en ne laissant écrire que le groupe majoritaire ; le chapitre 69 a montré que les horloges ne peuvent pas trancher. Reste à comprendre comment un groupe de machines, dont certaines tombent et dont les messages se perdent, peut se mettre d'accord de façon fiable. C'est le problème du **consensus**. Ce chapitre en donne une version intuitive à travers Raft, l'algorithme conçu en 2014 pour être compréhensible, et montre comment s'en servir sans jamais l'implémenter soi-même.

## Le problème du consensus

Le consensus consiste à faire choisir une valeur à un groupe de machines, avec trois exigences. L'**accord** : toutes les machines qui décident choisissent la même valeur. La **validité** : la valeur choisie a été proposée par l'une d'elles, et non inventée. La **terminaison** : toute machine qui fonctionne finit par décider. Les deux premières sont des propriétés de sûreté, qui ne doivent jamais être violées ; la troisième est une propriété de vivacité, que l'on accepte de suspendre pendant une panne grave.

Ces exigences paraissent modestes, mais un résultat théorique célèbre, dit FLP, montre que dans un réseau totalement asynchrone, où un message peut être retardé indéfiniment, aucun algorithme ne peut garantir les trois à la fois si une seule machine peut tomber. Les algorithmes pratiques contournent cette impossibilité en garantissant toujours la sûreté, et en assurant la terminaison dès que le réseau se comporte raisonnablement, ce qui est presque toujours le cas.

Raft, comme Paxos avant lui, suppose des **pannes franches** : une machine fonctionne correctement ou s'arrête, mais ne ment pas. Tolérer des machines malveillantes, qui envoient des messages contradictoires, est le problème des **généraux byzantins**, bien plus coûteux, que l'on réserve aux systèmes où les participants ne se font pas confiance.

## La machine à états répliquée

Choisir une seule valeur est rarement utile. Ce qu'on veut, c'est une base de données ou un service de configuration qui reste cohérent sur plusieurs machines. L'idée centrale est la **machine à états répliquée** : si plusieurs machines partent du même état et appliquent exactement la même suite d'opérations, dans le même ordre, elles obtiennent le même état. Il suffit donc de se mettre d'accord sur un **journal** ordonné d'opérations, entrée par entrée.

L'analogie avec un réducteur Redux, déjà rencontrée au chapitre 52, est directe : un état dérivé d'une suite d'actions par une fonction déterministe. Si deux magasins reçoivent les mêmes actions dans le même ordre, ils affichent le même état. Le consensus garantit que toutes les répliques voient la même suite d'actions, malgré les pannes et les messages perdus.

## Pourquoi la majorité

Le principe qui rend tout cela possible est arithmétique. Une décision n'est prise que lorsqu'une **majorité** de machines l'a acceptée. Or deux majorités d'un même groupe ont toujours au moins une machine en commun. Une décision prise par une majorité sera donc toujours connue d'au moins un membre de n'importe quelle majorité future, ce qui empêche deux décisions contradictoires.

```javascript
  machines   majorité   pannes tolérées
     1          1            0
     3          2            1
     4          3            1   (pas mieux que 3)
     5          3            2
     7          4            3
```

Pour tolérer f pannes, il faut 2f + 1 machines. Un nombre pair n'apporte rien : quatre machines tolèrent une seule panne, comme trois, tout en ajoutant une machine qui peut tomber. C'est pourquoi les groupes de consensus comptent presque toujours trois ou cinq membres. Au-delà, chaque écriture doit attendre davantage de confirmations, sans gain proportionné en fiabilité.

## Raft : rôles et mandats

Raft découpe le problème en sous-problèmes simples. À tout moment, chaque machine a l'un de trois rôles : **suiveur**, qui reçoit les ordres et vote ; **candidat**, qui sollicite des votes pour devenir leader ; **leader**, qui reçoit les requêtes des clients et dirige la réplication. En fonctionnement normal, il y a exactement un leader et tous les autres sont suiveurs.

Le temps est découpé en **mandats** numérotés, qui jouent le rôle d'une horloge logique au sens du chapitre 69. Chaque mandat commence par une élection et compte au plus un leader. Chaque message porte le numéro de mandat de son émetteur. Une machine qui reçoit un numéro plus grand que le sien comprend qu'elle est en retard : elle adopte ce numéro et redevient suiveuse. Un leader isolé qui revient après une coupure découvre ainsi immédiatement qu'il a été remplacé.

## L'élection du leader

Le leader envoie régulièrement des **battements de cœur** à ses suiveurs, par exemple toutes les 50 millisecondes. Un suiveur qui n'en reçoit plus pendant un **délai d'élection** suppose que le leader est tombé : il passe candidat, incrémente le numéro de mandat, vote pour lui-même et demande leur vote aux autres.

```javascript
  S1 leader (mandat 4) ----X  tombe
  S2 suiveur : délai expiré (180 ms) -> candidat, mandat 5
  S3 suiveur : délai pas encore expiré (260 ms)
  S2 -> S3 : « vote pour moi, mandat 5 »
  S3 : n'a pas encore voté en 5, journal de S2 à jour -> oui
  S2 : 2 votes sur 3 -> leader du mandat 5
```

Trois règles rendent l'élection sûre. Chaque machine ne vote **qu'une fois par mandat**, pour le premier candidat qui le demande, si bien qu'il ne peut y avoir deux leaders dans le même mandat. Un électeur refuse son vote à un candidat dont le **journal est moins à jour** que le sien, ce qui garantit que le nouveau leader possède toutes les entrées déjà validées. Enfin, le délai d'élection est **tiré au hasard** pour chaque machine, par exemple entre 150 et 300 millisecondes : en général, une seule machine se réveille la première et gagne avant que les autres ne se présentent. Si deux candidats se partagent les votes, aucun n'obtient la majorité, et une nouvelle élection a lieu au mandat suivant avec de nouveaux délais aléatoires.

## La réplication du journal

Une fois élu, le leader reçoit les requêtes d'écriture. Pour chacune, il ajoute une entrée à son journal, avec le numéro de mandat courant, puis l'envoie à ses suiveurs. Dès qu'une majorité, lui compris, l'a enregistrée, l'entrée est **validée** : elle ne sera plus jamais perdue ni modifiée. Le leader l'applique alors à sa machine à états, répond au client, et informe les suiveurs qu'ils peuvent l'appliquer à leur tour.

```javascript
interface AjoutEntrees {
  mandat: number;        // mandat du leader
  indexPrecedent: number;
  mandatPrecedent: number;
  entrees: Entree[];
  indexValide: number;   // jusqu'où appliquer
}
// le suiveur refuse si son journal n'a pas, à indexPrecedent,
// une entrée du mandat mandatPrecedent
```

Chaque envoi précise l'index et le mandat de l'entrée qui précède les nouvelles. Si le suiveur n'a pas cette entrée, il refuse, et le leader recule d'un cran jusqu'à trouver le point commun, puis renvoie tout ce qui suit en écrasant les entrées divergentes du suiveur. Ce mécanisme garantit la propriété essentielle : si deux journaux ont une entrée de même index et de même mandat, ils sont identiques jusqu'à cette entrée. Les entrées écrasées ne sont jamais des entrées validées, puisque le leader élu possède forcément toutes celles-ci.

## Pendant une partition

Imaginons cinq machines coupées en un groupe de deux, qui contient l'ancien leader, et un groupe de trois. Dans le groupe de trois, un suiveur ne reçoit plus de battements de cœur, se présente, obtient trois votes et devient leader d'un nouveau mandat. Il continue d'accepter et de valider des écritures. Dans le groupe de deux, l'ancien leader croit encore l'être et reçoit peut-être des requêtes, mais il ne peut plus réunir de majorité : aucune de ses nouvelles entrées n'est validée, et les clients n'obtiennent pas de confirmation.

À la fin de la coupure, l'ancien leader reçoit un message portant un mandat plus élevé, redevient suiveur, et ses entrées non validées sont écrasées. Aucune écriture confirmée n'est perdue, et il n'y a jamais eu deux leaders capables de valider au même moment : c'est le comportement CP du chapitre 67. Le client dont la requête n'a pas été confirmée ne sait pas si elle a été appliquée ; il réessaie auprès du nouveau leader, ce qui suppose des requêtes idempotentes, comme au chapitre 43.

## Lire de façon linéarisable

Écrire passe par le journal ; lire semble plus simple, puisqu'il suffirait de demander au leader. Mais l'exemple précédent montre le piège : un ancien leader isolé peut se croire encore leader et répondre avec une valeur périmée. Pour une lecture linéarisable, au sens du chapitre 68, le leader doit d'abord **vérifier qu'il l'est toujours**, en échangeant un battement de cœur avec une majorité avant de répondre, ou faire passer la lecture par le journal comme une écriture.

Certaines mises en œuvre évitent cet aller-retour grâce à un **bail de leader** : tant qu'une majorité a confirmé récemment, aucun autre leader n'a pu être élu pendant un délai donné. Cette optimisation dépend de la stabilité des horloges locales, avec les réserves du chapitre 69. Beaucoup de systèmes proposent d'ailleurs deux modes de lecture : linéarisable, plus lente, et locale, plus rapide mais éventuellement en retard.

## Faire vivre le groupe

Deux questions pratiques complètent l'algorithme. Le journal grossit indéfiniment : chaque machine prend donc régulièrement un **instantané** de sa machine à états et supprime les entrées antérieures. Un suiveur trop en retard reçoit directement l'instantané, puis la suite du journal. La composition du groupe change aussi, quand on remplace une machine ou qu'on passe de trois à cinq membres : Raft traite ce changement comme une entrée particulière du journal, appliquée progressivement, pour qu'il n'existe jamais deux majorités disjointes pendant la transition.

## S'en servir sans l'implémenter

Implémenter Raft soi-même est une mauvaise idée hors d'un contexte de recherche : les cas limites sont nombreux, et les bogues ne se révèlent que lors de pannes rares. On utilise plutôt un système qui l'embarque : etcd, qui stocke l'état de Kubernetes, Consul, ZooKeeper avec un algorithme voisin, ou les bases et courtiers qui l'intègrent, comme Kafka depuis qu'il se passe de ZooKeeper. Ces systèmes offrent des primitives prêtes à l'emploi : **élection de leader** entre plusieurs instances d'un service, **verrous distribués** avec un numéro de révision utilisable comme jeton de clôture, **configuration partagée** avec notification des changements.

```javascript
// une seule instance exécute les tâches planifiées
const election = coordination.election("ordonnanceur");
await election.candidater(idInstance); // attend d'être élu
const jeton = election.revision();      // croissant
await executerTaches({ jeton });         // vérifié par la cible
```

Le consensus a un coût : chaque écriture attend la confirmation d'une majorité, donc au moins un aller-retour réseau, et tout le débit passe par un seul leader. Ces systèmes sont faits pour des données petites et précieuses, comme la configuration, les verrous ou les métadonnées, pas pour stocker des téraoctets de données métier. Répartir un groupe de consensus entre continents est possible, mais chaque écriture paie alors la latence intercontinentale.

## Pièges courants

Le premier piège est de **choisir un nombre pair de membres**, ou d'en mettre trop, ce qui ralentit les écritures sans améliorer la tolérance. Le deuxième est de **placer tous les membres au même endroit** : trois machines dans le même centre de données ne tolèrent pas la panne de ce centre. Le troisième est de **lire sur un suiveur en croyant lire la dernière valeur**, alors que seule une lecture linéarisable le garantit. Le quatrième est de **se servir d'un verrou distribué sans jeton de clôture**, en oubliant qu'un détenteur suspendu peut se réveiller après l'expiration de son bail. Le cinquième est d'**utiliser le service de consensus comme une base de données**, en y stockant de gros volumes ou en y écrivant à haute fréquence : il devient le goulet d'étranglement de tout le système.

## Côté frontend

Un navigateur avec plusieurs onglets ouverts sur la même application pose une version miniature du problème : quel onglet doit tenir la connexion WebSocket, rafraîchir le jeton d'authentification ou synchroniser les données hors connexion ? Si chacun le fait, les connexions se multiplient et les rafraîchissements se marchent dessus. La solution est d'élire un onglet leader. Le navigateur fournit pour cela l'API Web Locks, dont le verrou est garanti exclusif entre les onglets d'une même origine, parce qu'un arbitre unique, le navigateur, le tient.

```javascript
navigator.locks.request("leader-synchro", async () => {
  // seul cet onglet arrive ici ; les autres attendent
  const ws = ouvrirConnexion();
  canal.postMessage({ type: "leader", onglet: idOnglet });
  await new Promise(() => {}); // garder le verrou
});
```

Quand l'onglet leader est fermé, le verrou est libéré et l'onglet suivant en attente devient leader, comme un suiveur qui se présente après la disparition des battements de cœur. La différence est essentielle : ici, un arbitre central existe et ne peut pas être coupé des onglets, ce qui rend le problème simple. Le consensus est justement ce qui permet de se passer d'un tel arbitre quand il n'existe pas.

<aside class="key-takeaways">

Le consensus permet à un groupe de machines de choisir une même valeur malgré des pannes franches, en garantissant toujours l'accord et la validité. En se mettant d'accord sur un journal ordonné d'opérations, on obtient une machine à états répliquée. Tout repose sur la majorité : deux majorités se chevauchent, et 2f + 1 machines tolèrent f pannes. Raft élit un leader par mandat, avec des délais d'élection aléatoires, un vote par mandat et un refus des candidats en retard ; le leader réplique le journal et une entrée est validée dès qu'une majorité l'a enregistrée. Une minorité isolée ne peut rien valider, et une lecture linéarisable exige que le leader confirme son rôle. On n'implémente pas Raft : on utilise etcd, ZooKeeper ou Consul pour l'élection, les verrous avec jeton de clôture et la configuration.

</aside>
