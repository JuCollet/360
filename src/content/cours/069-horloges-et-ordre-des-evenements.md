---
numero: 69
titre: "Horloges et ordre des événements"
objectif: "Comprendre pourquoi on ne peut pas faire confiance à l'heure d'une machine."
partie: "VII"
---

Sur une seule machine, l'ordre des événements va de soi : un programme lit l'heure, et un événement daté de 10 h 00 min 01 s s'est produit avant un événement daté de 10 h 00 min 02 s. Dans un système distribué, cette évidence disparaît. Chaque machine a sa propre horloge, aucune n'est exacte, et elles ne sont jamais parfaitement d'accord entre elles. Le chapitre 66 l'avait annoncé : il n'existe pas d'horloge commune. Ce chapitre explique pourquoi l'heure d'une machine ne mérite qu'une confiance limitée, quels bogues naissent de cette confiance, et comment ordonner des événements sans dépendre d'elle, grâce aux horloges logiques.

## Deux horloges dans chaque machine

Un système d'exploitation offre deux horloges très différentes. L'**horloge murale** donne la date et l'heure du calendrier : c'est elle que renvoient `Date.now()` en JavaScript ou `Instant.now()` en Java. Elle peut être corrigée à tout moment, et donc reculer ou faire un bond en avant. L'**horloge monotone** compte le temps écoulé depuis un point arbitraire, par exemple le démarrage de la machine : `performance.now()` côté navigateur, `System.nanoTime()` en Java. Elle ne recule jamais, mais sa valeur n'a aucun sens en dehors de la machine qui l'a produite.

La règle qui en découle est simple : pour **mesurer une durée** sur une machine, on utilise l'horloge monotone ; pour **dater** un événement destiné à être lu par un humain ou stocké, on utilise l'horloge murale, en sachant qu'elle peut être fausse.

```java
long debut = System.nanoTime();
traiter(commande);
long dureeMs = (System.nanoTime() - debut) / 1_000_000;

// à éviter : un réglage d'horloge pendant le traitement
// peut donner une durée négative ou énorme
long faux = System.currentTimeMillis() - debutMural;
```

## Pourquoi l'horloge murale se trompe

L'horloge d'un ordinateur repose sur un oscillateur à quartz, dont la fréquence varie avec la température et la qualité du composant. Une **dérive** de quelques dizaines de millionièmes est courante, soit plusieurs secondes par jour si rien ne la corrige. On synchronise donc les machines avec des serveurs de temps grâce au protocole **NTP** (Network Time Protocol), qui estime le décalage en tenant compte du temps de trajet des messages.

NTP réduit l'écart sans l'annuler. Sur un réseau local bien réglé, la précision est de l'ordre de la milliseconde ; à travers Internet, de quelques dizaines de millisecondes ; et bien davantage si un serveur de temps est mal configuré, injoignable ou si le réseau est encombré. Quand l'écart est grand, la correction peut se faire par un saut brutal, qui fait reculer l'horloge. Les secondes intercalaires, ajoutées occasionnellement pour suivre la rotation de la Terre, ont provoqué par le passé des pannes spectaculaires. Une machine virtuelle mise en pause puis relancée peut découvrir que son horloge a plusieurs secondes de retard.

Enfin, même avec une horloge parfaite, un programme peut être suspendu longtemps entre la lecture de l'heure et son utilisation : une pause du ramasse-miettes, une machine surchargée ou un processus mis en attente par le système suffisent. L'heure lue était juste au moment de la lecture, et fausse au moment de l'action.

## Les bogues qui en découlent

Le premier est celui que le chapitre 67 avait annoncé : la règle **« la dernière écriture gagne »**. Deux répliques reçoivent chacune une écriture, datée par l'horloge locale. À la réconciliation, on garde celle qui porte l'heure la plus tardive. Si l'horloge d'une réplique avance de 200 millisecondes, ses écritures gagnent systématiquement, même lorsqu'elles sont réellement antérieures : une modification faite après une autre peut être écrasée par celle-ci, sans aucune erreur visible.

```javascript
  réplique A (horloge juste)   : écrit "rouge" à 10:00:00.300
  réplique B (avance de 500 ms): écrit "bleu"  à 10:00:00.600
                                 (heure réelle : 10:00:00.100)
  réconciliation : "bleu" gagne, alors qu'il est le plus ancien
```

Le deuxième concerne les **baux et les verrous à durée limitée**. Un processus obtient un verrou valable dix secondes, puis subit une pause de quinze secondes. À son réveil, il croit toujours détenir le verrou et écrit, alors qu'un autre processus l'a obtenu entre-temps. Le troisième concerne l'**expiration des jetons** : un jeton signé valable une heure peut être refusé par un serveur dont l'horloge avance, ou accepté trop longtemps par un serveur en retard. C'est pourquoi les bibliothèques de vérification acceptent une petite tolérance, de l'ordre de quelques dizaines de secondes. Le dernier, plus discret, concerne les **journaux** : fusionner les journaux de plusieurs machines et les trier par heure peut faire apparaître un effet avant sa cause.

## L'ordre qui compte : « s'est produit avant »

En 1978, Leslie Lamport a proposé de raisonner autrement : plutôt que de chercher l'heure exacte, se demander quels événements ont pu en influencer d'autres. Il définit la relation **« s'est produit avant »**. Un événement A s'est produit avant B si A et B ont lieu sur la même machine et que A vient en premier ; ou si A est l'envoi d'un message et B sa réception ; ou, par transitivité, s'il existe une chaîne de tels liens de A vers B.

Deux événements qu'aucune chaîne ne relie sont dits **concurrents**. Cela ne veut pas dire qu'ils se sont produits au même instant, mais qu'aucun n'a pu influencer l'autre. Pour la plupart des besoins, c'est exactement l'ordre qui compte : la cohérence causale du chapitre 68 repose sur lui. Une réponse doit être vue après la question qu'elle cite, parce que la question a été lue avant d'écrire la réponse ; l'ordre entre deux commentaires indépendants n'a pas d'importance.

## Les horloges de Lamport

Une **horloge de Lamport** est un simple compteur entier tenu par chaque machine, qui respecte cet ordre sans aucune référence au temps physique. Les règles tiennent en trois lignes : avant chaque événement local, incrémenter le compteur ; joindre la valeur du compteur à chaque message envoyé ; à la réception, prendre le maximum entre son compteur et celui du message, puis incrémenter.

```javascript
class HorlogeLamport {
  private compteur = 0;

  evenementLocal(): number {
    return ++this.compteur;
  }

  envoyer(): number {
    return ++this.compteur; // valeur jointe au message
  }

  recevoir(recu: number): number {
    this.compteur = Math.max(this.compteur, recu) + 1;
    return this.compteur;
  }
}
```

Garantie obtenue : si A s'est produit avant B, alors l'horloge de A est strictement inférieure à celle de B. En départageant les égalités par l'identifiant de la machine, on obtient un **ordre total** que toutes les machines peuvent calculer de la même façon. En revanche, la réciproque est fausse : une horloge plus petite ne prouve pas que A a précédé B, les deux événements peuvent être concurrents. Les horloges de Lamport ordonnent, mais ne détectent pas la concurrence.

## Les horloges vectorielles

Pour savoir si deux événements sont concurrents, il faut une **horloge vectorielle** : chaque machine tient un compteur par machine du système. Elle incrémente sa propre case à chaque événement, joint le vecteur entier à ses messages, et à la réception prend le maximum case par case. Comparer deux vecteurs donne alors trois réponses possibles : A précède B si chaque case de A est inférieure ou égale à celle de B ; B précède A dans le cas inverse ; sinon, A et B sont concurrents.

```javascript
type Vecteur = Record<string, number>;

function comparer(a: Vecteur, b: Vecteur)
  : "avant" | "apres" | "concurrents" | "egaux" {
  const ids = new Set([...Object.keys(a), ...Object.keys(b)]);
  let inf = false, sup = false;
  for (const id of ids) {
    if ((a[id] ?? 0) < (b[id] ?? 0)) inf = true;
    if ((a[id] ?? 0) > (b[id] ?? 0)) sup = true;
  }
  if (inf && sup) return "concurrents";
  return inf ? "avant" : sup ? "apres" : "egaux";
}
```

C'est l'outil qui remplace avantageusement « la dernière écriture gagne ». Quand une réplique reçoit une écriture dont le vecteur succède au sien, elle remplace sa valeur sans hésiter ; quand les vecteurs sont concurrents, elle sait qu'il y a conflit et conserve les deux versions, pour que l'application les fusionne ou demande à l'utilisateur de choisir. Les bases inspirées de Dynamo utilisent des variantes de ce mécanisme, souvent appelées vecteurs de versions. Leur inconvénient est la taille : un compteur par participant, ce qui oblige à élaguer quand les participants sont nombreux ou changent souvent.

## Horloges hybrides et intervalles d'incertitude

Les horloges logiques perdent tout lien avec l'heure réelle, ce qui est gênant pour interroger les données « telles qu'elles étaient à 10 h ». Les **horloges logiques hybrides** combinent les deux : une partie physique, proche de l'horloge murale, et un petit compteur logique qui garantit le respect de la causalité même quand les horloges physiques divergent légèrement. Plusieurs bases distribuées s'en servent pour dater leurs transactions.

Une autre approche consiste à rendre l'incertitude explicite. Certains systèmes, équipés d'horloges atomiques et de récepteurs GPS dans chaque centre de données, ne renvoient pas une heure mais un **intervalle** : l'heure réelle est certainement comprise entre deux bornes, distantes de quelques millisecondes. Avant de confirmer une transaction, le système attend que l'intervalle soit écoulé, ce qui garantit que toute transaction ultérieure recevra une date plus tardive. Le prix de la cohérence se paie ici en millisecondes d'attente, illustration directe du compromis entre latence et cohérence du chapitre 67.

## Protéger un verrou : le jeton de clôture

Revenons au processus qui se réveille en croyant détenir un verrou expiré. Aucune horloge ne peut l'en empêcher : il a été suspendu, il ne le sait pas. La parade consiste à déplacer la vérification vers la ressource protégée. À chaque attribution, le service de verrous délivre un **jeton de clôture**, un numéro qui augmente à chaque fois. Le détenteur joint ce numéro à chaque écriture, et la ressource refuse tout numéro inférieur au plus grand qu'elle a déjà vu.

```sql
UPDATE fichiers
SET contenu = :contenu, jeton = :jeton
WHERE id = :id AND jeton < :jeton;
-- 0 ligne modifiée : un détenteur plus récent est déjà passé
```

C'est le même principe que le contrôle de version optimiste des chapitres 52 et 63 : une écriture n'est acceptée que si elle se fonde sur l'état attendu. Le service de verrous lui-même doit être linéarisable pour délivrer des numéros strictement croissants, ce qui demande un consensus, sujet du chapitre 70.

## Ordonner en pratique

Dans une application courante, la solution la plus robuste est souvent de ne pas comparer d'horloges du tout, mais de confier l'ordre à un **point unique** : une séquence dans une base de données, la position d'un message dans une partition de journal, que le chapitre 71 présentera avec Kafka, ou la version d'un agrégat. Ce point unique ordonne tout ce qui passe par lui, et l'ordre est le même pour tous les lecteurs.

Les identifiants triés dans le temps, comme les UUID de version 7 ou les identifiants composés d'un horodatage, d'un numéro de machine et d'un compteur, sont pratiques pour indexer et trier approximativement par date de création. Mais leur ordre hérite des défauts de l'horloge murale : deux identifiants créés sur deux machines différentes peuvent être inversés par rapport à l'ordre réel. Ils conviennent pour paginer une liste, pas pour décider quelle écriture l'emporte.

## Pièges courants

Le premier piège est de **mesurer une durée avec l'horloge murale** : un délai d'expiration calculé par différence de dates peut devenir négatif ou démesuré lors d'une correction NTP. Le deuxième est de **comparer des dates produites par des machines différentes** pour décider d'un ordre, que ce soit pour résoudre un conflit, trier des événements ou vérifier qu'un message est « plus récent ». Le troisième est de **se fier à un délai d'expiration côté client** pour protéger une ressource, sans vérification par la ressource elle-même. Le quatrième est d'**oublier la tolérance** dans la vérification des dates d'expiration, ce qui provoque des refus aléatoires selon la machine qui traite la requête. Le dernier est de **ne pas surveiller la synchronisation** : un décalage d'horloge sur un serveur est une panne silencieuse, qui ne se voit qu'à ses conséquences ; il mérite une alerte comme le disque plein.

## Côté frontend

L'horloge du navigateur est celle de l'appareil de l'utilisateur, réglée à la main, en retard de plusieurs minutes ou dans un autre fuseau horaire. Il ne faut jamais s'en servir pour une décision de sécurité ou d'ordre : l'expiration d'un jeton se vérifie côté serveur, et l'ordre des messages d'une discussion vient du serveur, qui leur attribue une position ou un numéro de séquence. Pour afficher un compte à rebours fiable, on peut estimer le décalage entre l'appareil et le serveur à partir de l'heure renvoyée par celui-ci, et le corriger.

```javascript
async function decalageServeur(): Promise<number> {
  const t0 = performance.now();
  const rep = await fetch("/api/heure");
  const t1 = performance.now();
  const { maintenant } = await rep.json(); // ms, côté serveur
  const milieu = Date.now() - (t1 - t0) / 2;
  return maintenant - milieu; // à ajouter à Date.now()
}
```

Pour mesurer une durée, une animation ou un temps de réponse, `performance.now()` est l'horloge monotone du navigateur. Et pour les éditions concurrentes hors connexion, les CRDT présentés au chapitre 67 embarquent justement des horloges logiques qui permettent de fusionner sans dépendre de l'heure des appareils.

<aside class="retenir">

L'horloge murale d'une machine dérive, est corrigée par sauts et peut reculer ; l'horloge monotone ne sert qu'à mesurer des durées localement. Comparer les heures de machines différentes pour ordonner des événements conduit à des pertes silencieuses, notamment avec « la dernière écriture gagne ». L'ordre qui compte est celui de Lamport, « s'est produit avant », fondé sur la causalité. Les horloges de Lamport donnent un ordre total compatible avec la causalité, les horloges vectorielles détectent en plus la concurrence et donc les conflits. Pour protéger une ressource, on utilise un jeton de clôture croissant vérifié par la ressource ; pour ordonner simplement, un point unique comme une séquence ou un journal.

</aside>
