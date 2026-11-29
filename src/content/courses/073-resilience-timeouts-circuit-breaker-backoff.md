---
number: 73
title: "Résilience : timeouts, circuit breaker, backoff"
goal: "Empêcher une panne locale de faire tomber tout le système."
part: "VII"
---

Le chapitre 66 a posé le constat : dans un système distribué, une partie peut tomber pendant que le reste fonctionne, et une machine lente est indiscernable d'une machine morte. Ce chapitre traite de la conséquence la plus redoutée de ce constat : la **panne en cascade**, où la défaillance d'un service secondaire finit par rendre indisponible tout le système. Il présente les mécanismes qui la contiennent, annoncés au chapitre 66 : le délai maximal, les nouveaux essais maîtrisés, le disjoncteur, l'isolation des ressources et le délestage. Pris séparément, chacun est simple ; leur intérêt vient de leur combinaison. Le chapitre se termine par un bilan de la partie consacrée aux systèmes distribués.

## Anatomie d'une panne en cascade

Un service de commandes appelle un service de recommandations pour enrichir sa page. Un jour, la base du service de recommandations ralentit : ses réponses passent de 50 millisecondes à 30 secondes. Le service de commandes, lui, traite chaque requête avec un fil d'exécution pris dans un ensemble de 200. Chaque appel aux recommandations bloque désormais un fil pendant 30 secondes. En quelques secondes, les 200 fils sont occupés à attendre, et le service de commandes ne peut plus répondre à personne, même aux requêtes qui n'ont rien à voir avec les recommandations. Ses propres appelants commencent à attendre à leur tour.

```javascript
  passerelle -> commandes -> recommandations (lent : 30 s)
                   |
           200 fils bloqués en attente
                   v
  toutes les pages de commandes tombent, puis la passerelle
```

Cet exemple montre une vérité contre-intuitive : **la lenteur est plus dangereuse que la panne**. Un service arrêté répond par une erreur immédiate, que l'appelant traite et oublie. Un service lent retient les ressources de ses appelants, connexions, fils, mémoire, et propage sa défaillance vers le haut. Tous les mécanismes de ce chapitre visent à transformer une lenteur en échec rapide et contenu.

## Le délai maximal, première défense

La première règle, posée au chapitre 66, est qu'**aucun appel distant ne doit attendre sans limite**. Beaucoup de clients HTTP et de pilotes de base de données ont par défaut un délai infini ou de plusieurs minutes. Il faut distinguer le délai de **connexion**, court car établir une connexion est rapide quand tout va bien, et le délai de **réponse**, fixé d'après la latence normale du service : typiquement un peu au-dessus du 99e centile observé. Un service qui répond en 80 millisecondes dans 99 % des cas n'a aucune raison d'être attendu 30 secondes.

Dans une chaîne d'appels, les délais doivent aussi être **cohérents** : un appelant qui attend 2 secondes ne gagne rien à ce que son appelé attende 5 secondes une dépendance, car il aura abandonné bien avant. La bonne pratique est de propager une **échéance** : la requête entrante porte le temps restant, et chaque appel sortant reçoit au plus ce temps, moins une marge.

```javascript
async function traiter(req: Requete, echeance: number) {
  const reste = () => echeance - Date.now();
  const stock = await fetch(urlStock, {
    signal: AbortSignal.timeout(Math.min(300, reste() - 50)),
  });
  // l'appel suivant ne reçoit que le temps qui reste
  const prix = await fetch(urlPrix, {
    signal: AbortSignal.timeout(Math.min(300, reste() - 50)),
  });
}
```

## Réessayer sans aggraver

Le chapitre 43 a présenté l'attente exponentielle avec gigue et les tempêtes de nouveaux essais ; il en découle quelques règles de conduite. On ne réessaie que les **erreurs transitoires** : délai dépassé, connexion refusée, réponses 503 ou 429. Une erreur 400 ou 404 se reproduira à l'identique. On ne réessaie que les opérations **idempotentes**, ou rendues telles par une clé d'idempotence. Et l'on respecte l'en-tête `Retry-After` quand le serveur l'envoie.

Une règle est moins connue : **réessayer à un seul niveau**. Si la passerelle, le service de commandes et le client de base de données réessaient chacun trois fois, une seule requête utilisateur peut provoquer jusqu'à 27 appels sur la base au moment précis où elle est en difficulté. On réessaie donc au plus près de l'utilisateur, ou au plus près de la dépendance, mais pas à chaque étage. Certains systèmes ajoutent un **budget de nouveaux essais** : les nouveaux essais ne doivent pas dépasser, par exemple, 10 % du nombre total de requêtes. Au-delà, la dépendance est manifestement malade, et réessayer ne ferait qu'aggraver son état.

## Le disjoncteur

Même avec des délais courts, appeler un service qui échoue à chaque fois gaspille des ressources et retarde chaque réponse de la durée du délai. Le **disjoncteur** (circuit breaker), popularisé par Michael Nygard, s'inspire du dispositif électrique : quand trop d'appels échouent, il **s'ouvre** et fait échouer immédiatement les appels suivants, sans même contacter la dépendance. Il a trois états.

```javascript
                échecs > seuil
   [ FERMÉ ] ------------------> [ OUVERT ]
       ^                             |
       | essais réussis              | délai écoulé
       |                             v
       +-------------------- [ SEMI-OUVERT ]
              (un essai échoue -> retour à OUVERT)
```

À l'état **fermé**, les appels passent normalement, et le disjoncteur compte les échecs sur une fenêtre glissante, par exemple les 100 derniers appels ou les 10 dernières secondes. Quand le taux d'échec dépasse un seuil, par exemple 50 % avec un minimum de 20 appels pour éviter de réagir à trois échecs isolés, il passe **ouvert** : tous les appels échouent aussitôt, avec une erreur explicite. Après un délai, par exemple 30 secondes, il passe **semi-ouvert** et laisse passer quelques appels d'essai. S'ils réussissent, il se referme ; sinon, il se rouvre pour une nouvelle période. Les appels lents peuvent aussi compter comme des échecs, ce qui protège contre la lenteur et pas seulement contre les erreurs.

```javascript
class Disjoncteur {
  private etat: "ferme" | "ouvert" | "semi" = "ferme";
  private echecs = 0;
  private ouvertA = 0;

  async appeler<T>(f: () => Promise<T>): Promise<T> {
    if (this.etat === "ouvert") {
      if (Date.now() - this.ouvertA < 30_000)
        throw new Error("disjoncteur ouvert");
      this.etat = "semi";
    }
    try {
      const r = await f();
      this.etat = "ferme"; this.echecs = 0;
      return r;
    } catch (e) {
      if (this.etat === "semi" || ++this.echecs >= 5) {
        this.etat = "ouvert"; this.ouvertA = Date.now();
      }
      throw e;
    }
  }
}
```

Ce code simplifié compte des échecs consécutifs ; les bibliothèques réelles utilisent des fenêtres glissantes et limitent le nombre d'essais en état semi-ouvert. Le disjoncteur rend deux services à la fois : il protège l'appelant, qui ne bloque plus ses ressources, et il **laisse respirer** la dépendance, qui n'est plus assaillie de requêtes pendant qu'elle tente de se rétablir. C'est une machine à états au sens du chapitre 63, et un décorateur au sens du chapitre 61.

## Prévoir un repli

Échouer vite ne suffit pas : il faut décider quoi faire à la place. La **réponse de repli** dépend de la fonctionnalité. Pour des recommandations, on peut afficher une liste générique des produits les plus vendus, ou rien du tout. Pour un prix, on peut servir la dernière valeur en cache en la signalant, si le métier le tolère. Pour un envoi non urgent, on peut l'inscrire dans une file pour plus tard. Pour un paiement, en revanche, il n'existe pas de repli honnête : on renvoie une erreur claire.

Cette **dégradation gracieuse** suppose de distinguer les dépendances **critiques**, sans lesquelles la requête n'a pas de sens, des dépendances **accessoires**, qui enrichissent la réponse. Une page produit sans recommandations reste utile ; une page produit sans prix ne l'est pas. Cette distinction se fait à la conception, avec le métier, et non dans l'urgence d'un incident.

## Isoler les ressources : les cloisons

Le disjoncteur réagit après un certain nombre d'échecs ; pendant ce temps, la dépendance lente peut encore épuiser les fils de l'appelant. Le motif des **cloisons** (bulkhead), emprunté aux compartiments étanches d'un navire, limite les dégâts : on attribue à chaque dépendance un **ensemble de ressources séparé**, fils, connexions ou nombre d'appels simultanés. Si le service de recommandations ralentit, il ne peut bloquer que les 20 appels qui lui sont réservés ; les 180 autres fils continuent de servir le reste.

La forme la plus simple est un **sémaphore** qui limite le nombre d'appels simultanés vers une dépendance : au-delà, l'appel échoue immédiatement plutôt que d'attendre. La même idée s'applique à plus grande échelle : des instances distinctes pour les clients importants et pour les traitements par lots, des bases de données séparées par fonction, ou des files distinctes pour les tâches urgentes et les tâches de fond. Une erreur dans un compartiment ne coule pas le navire.

## Délester plutôt que s'effondrer

Les mécanismes précédents protègent un appelant contre ses dépendances. Un service doit aussi se protéger contre **ses propres appelants** quand la demande dépasse sa capacité. Sans protection, une surcharge allonge toutes les files d'attente, toutes les réponses arrivent trop tard, et le service sert tout le monde mal plutôt que certains bien. Le **délestage** consiste à refuser une partie des requêtes, le plus tôt possible, avec une réponse 503 et un en-tête `Retry-After`, pour garder un temps de réponse correct sur les autres. La limitation de débit du chapitre 41 en est une forme, appliquée par client.

Deux principes guident le délestage. **Borner les files** : une file d'attente infinie ne fait que différer l'échec en consommant de la mémoire, alors qu'une file bornée refuse rapidement ce qu'elle ne pourra pas traiter à temps. **Prioriser** : en surcharge, on préfère servir les paiements plutôt que les statistiques, les utilisateurs connectés plutôt que les robots d'indexation. Plus généralement, la **contre-pression** permet à un consommateur débordé de signaler à son producteur de ralentir, plutôt que d'accumuler sans fin.

## Assembler les mécanismes

En Java, une bibliothèque comme Resilience4j fournit ces mécanismes sous forme de décorateurs combinables, que Spring permet de poser par annotations. L'ordre d'empilement compte, comme pour les middlewares du chapitre 61 : le délai s'applique à chaque tentative, le nouvel essai enveloppe le délai, le disjoncteur compte les échecs de l'ensemble, et la cloison limite le nombre d'appels simultanés.

```java
@CircuitBreaker(name = "recommandations",
                fallbackMethod = "produitsPopulaires")
@Bulkhead(name = "recommandations")
@Retry(name = "recommandations")
public List<Produit> recommander(String clientId) {
  return client.recommandations(clientId); // délai configuré
}

List<Produit> produitsPopulaires(String id, Throwable e) {
  return cache.populaires(); // repli : liste générique
}
```

Les seuils se règlent dans la configuration, dépendance par dépendance, et l'état de chaque disjoncteur doit être **visible** : une métrique et une alerte quand un disjoncteur s'ouvre valent souvent mieux qu'un journal d'erreurs. Dans une architecture à base de maillage de services, une partie de ces mécanismes peut être assurée par l'infrastructure plutôt que par le code, ce que la partie consacrée à l'infrastructure et au DevOps reprendra.

## Tester la résilience

Ces mécanismes ne servent qu'en cas de panne, donc rarement, et une configuration erronée peut rester cachée des mois. On les vérifie par **injection de pannes** : dans les tests, un faux qui répond lentement, renvoie des erreurs ou coupe la connexion ; en préproduction, voire en production avec prudence, l'ingénierie du chaos présentée au chapitre 66, qui ajoute délibérément de la latence ou arrête une instance pour observer le comportement réel. La question à poser est toujours la même : si cette dépendance devient lente, que voit l'utilisateur, et combien de temps faut-il pour revenir à la normale ?

## Pièges courants

Le premier piège est le **délai par défaut**, souvent infini, laissé sur un client HTTP ou un pilote de base. Le deuxième est le **nouvel essai à tous les étages**, qui multiplie la charge sur la dépendance malade. Le troisième est le **disjoncteur mal réglé** : trop sensible, il s'ouvre au moindre incident et provoque lui-même des indisponibilités ; trop tolérant, il ne s'ouvre jamais. Le quatrième est un **repli qui ment**, par exemple un stock affiché comme disponible par défaut, ou un repli qui appelle lui-même une autre dépendance fragile. Le cinquième est la **file non bornée**, qui transforme une surcharge en panne de mémoire. Le dernier est de **traiter la résilience bibliothèque par bibliothèque** sans vue d'ensemble : chaque délai, chaque nouvel essai et chaque seuil doivent être pensés ensemble, le long de la chaîne d'appels.

## Côté frontend

Le navigateur est le premier appelant de la chaîne, et les mêmes principes s'y appliquent. Chaque requête mérite un délai maximal, que `AbortSignal.timeout` rend simple. Les bibliothèques de récupération de données réessaient par défaut avec une attente exponentielle ; il faut veiller à ne pas réessayer les erreurs 4xx, qui ne changeront pas, et à respecter `Retry-After`.

```javascript
const client = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (n, err) => estTransitoire(err) && n < 3,
      retryDelay: (n) =>
        Math.min(1000 * 2 ** n, 10_000) * Math.random(),
    },
  },
});
```

Les **frontières d'erreur** de React jouent le rôle de cloisons dans l'interface : un widget de recommandations qui plante affiche un message à sa place, sans faire tomber toute la page. La dégradation gracieuse s'y traduit naturellement : charger les zones accessoires indépendamment des zones critiques, et masquer une fonctionnalité dont l'API ne répond pas plutôt que de bloquer l'écran entier. Enfin, un client qui interroge périodiquement un serveur doit espacer ses appels quand celui-ci est en difficulté : des milliers de navigateurs qui réessaient toutes les secondes forment exactement la tempête de nouveaux essais du chapitre 43.

## Bilan de la partie

Ce chapitre clôt la partie consacrée aux systèmes distribués. Le chapitre 66 a posé le décor : le réseau n'est pas fiable, la latence n'est pas nulle, une panne peut être partielle et un appel distant peut se terminer par « on ne sait pas ». Le chapitre 67 en a tiré le compromis fondamental entre cohérence, disponibilité et latence, et le chapitre 68 a détaillé la gamme des modèles de cohérence et ce que l'utilisateur voit avec chacun. Le chapitre 69 a montré qu'on ne peut pas ordonner les événements avec les horloges des machines, et présenté les horloges logiques ; le chapitre 70 a expliqué comment un groupe de machines se met d'accord malgré les pannes. Le chapitre 71 a présenté le journal distribué comme colonne vertébrale des échanges d'événements, et le chapitre 72 la saga pour les opérations qui traversent plusieurs services. Ce dernier chapitre a montré comment empêcher une panne locale de devenir générale.

Un même fil traverse ces chapitres : accepter que l'échec et l'incertitude sont normaux, et concevoir pour eux plutôt que contre eux. Idempotence, positions et versions, majorités, compensations, délais et disjoncteurs sont les outils de cette discipline. La partie suivante descend d'un étage, vers le système d'exploitation sur lequel tournent tous ces services.

<aside class="key-takeaways">

Une panne en cascade naît le plus souvent d'une lenteur, qui épuise les ressources des appelants. Chaque appel distant a un délai maximal fondé sur la latence observée, et les délais se propagent sous forme d'échéance le long de la chaîne. On ne réessaie que les erreurs transitoires d'opérations idempotentes, à un seul niveau, avec attente exponentielle et budget. Le disjoncteur passe de fermé à ouvert quand le taux d'échec dépasse un seuil, puis à semi-ouvert pour tester le rétablissement ; il protège l'appelant et soulage la dépendance. Un repli honnête permet la dégradation gracieuse des fonctionnalités accessoires. Les cloisons isolent les ressources par dépendance, et le délestage avec files bornées protège un service de sa propre surcharge. Ces mécanismes se combinent dans un ordre réfléchi, s'observent et se testent par injection de pannes.

</aside>
