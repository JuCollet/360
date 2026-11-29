---
numero: 58
titre: "Observer et pub/sub"
objectif: "Reconnaître ce pattern partout, des events DOM à Kafka."
partie: "VI"
---

Un clic sur un bouton, une modification dans un store, un paiement confirmé qui déclenche l'envoi d'une facture et la mise à jour d'un tableau de bord : derrière ces situations se cache la même idée. Un objet signale qu'il s'est passé quelque chose, et d'autres réagissent, sans que le premier sache qui ils sont ni ce qu'ils font. C'est le pattern Observer, et sa généralisation à l'échelle d'un système, le publish/subscribe (pub/sub). Ce chapitre part du problème qu'ils résolvent, montre la forme orientée objet en Java et la forme idiomatique en JavaScript, puis suit le même principe de l'événement du DOM jusqu'aux brokers de messages, en s'arrêtant sur les pièges qu'il introduit : fuites de mémoire, flux invisibles et cascades d'événements.

## Le problème : un objet qui connaît trop de monde

Un service de paiement confirme une transaction. Il faut ensuite envoyer un reçu, mettre à jour la comptabilité, alimenter les statistiques et, depuis peu, attribuer des points de fidélité. La version naïve appelle chaque traitement directement :

```java
public void confirmer(Paiement paiement) {
    paiement.marquerConfirme();
    serviceRecu.envoyer(paiement);
    comptabilite.enregistrer(paiement);
    statistiques.incrementer(paiement);
    fidelite.crediterPoints(paiement);
}
```

Chaque nouvelle réaction oblige à modifier le service de paiement, qui dépend désormais de quatre modules qui ne le concernent pas. Le couplage va dans le mauvais sens : un module central et stable dépend de modules périphériques et changeants, à l'inverse du principe des dépendances stables du chapitre 47. Le paiement n'a pourtant qu'une responsabilité : confirmer la transaction. Ce qui se passe ensuite est l'affaire des autres.

## La structure du pattern

Observer inverse la dépendance. Le **sujet** (ou observable) tient une liste d'**observateurs** qui se sont abonnés, et les **notifie** quand son état change. Il ne connaît d'eux qu'une interface minimale.

```java
public interface ObservateurPaiement {
    void paiementConfirme(Paiement paiement);
}

public class ServicePaiement {
    private final List<ObservateurPaiement> observateurs = new CopyOnWriteArrayList<>();

    public void abonner(ObservateurPaiement o)    { observateurs.add(o); }
    public void desabonner(ObservateurPaiement o) { observateurs.remove(o); }

    public void confirmer(Paiement paiement) {
        paiement.marquerConfirme();
        observateurs.forEach(o -> o.paiementConfirme(paiement));
    }
}
```

Ajouter les points de fidélité revient à écrire un nouvel observateur et à l'abonner, sans toucher au service. Le sujet dépend d'une abstraction qu'il possède, comme l'interface possédée par le consommateur du chapitre 49, et ce sont les modules périphériques qui dépendent de lui. La liste utilise ici une `CopyOnWriteArrayList` pour qu'un observateur puisse se désabonner pendant une notification sans provoquer d'erreur de modification concurrente.

## La forme JavaScript

JavaScript fournit l'Observer en natif : `addEventListener` sur un élément du DOM, `EventTarget` utilisable sur n'importe quel objet, ou `EventEmitter` dans Node. Écrire un émetteur minimal montre qu'il ne s'agit que d'une liste de fonctions :

```javascript
type Ecouteur<T> = (valeur: T) => void;

function creerSujet<T>() {
  const ecouteurs = new Set<Ecouteur<T>>();
  return {
    abonner(ecouteur: Ecouteur<T>) {
      ecouteurs.add(ecouteur);
      return () => ecouteurs.delete(ecouteur); // fonction de désabonnement
    },
    notifier(valeur: T) {
      ecouteurs.forEach((e) => e(valeur));
    },
  };
}

const paiements = creerSujet<Paiement>();
const arreter = paiements.abonner((p) => envoyerRecu(p));
```

Deux choix idiomatiques méritent l'attention. L'observateur est une simple fonction plutôt qu'un objet implémentant une interface. Et `abonner` renvoie la **fonction de désabonnement**, plutôt que d'obliger l'appelant à conserver une référence à l'écouteur pour le retirer plus tard. C'est exactement la convention de `useEffect` en React, dont la fonction de nettoyage sert le plus souvent à se désabonner.

## Pousser ou tirer

Le contenu de la notification est un choix de conception. Dans le modèle **push**, le sujet envoie les données utiles avec la notification (le paiement confirmé, avec son montant et son client). Dans le modèle **pull**, il signale seulement qu'un changement a eu lieu, et chaque observateur vient lire ce qui l'intéresse. Le push est plus simple pour l'observateur mais oblige le sujet à deviner ce dont chacun a besoin ; le pull garde la notification minimale mais multiplie les lectures et expose l'état du sujet.

En pratique, on envoie le plus souvent un **événement** qui décrit ce qui s'est passé, nommé au passé (`PaiementConfirme`), avec les données essentielles et un identifiant permettant d'en lire davantage si besoin. On retrouve la distinction du chapitre 52 entre notification d'événement, qui transporte peu, et transfert d'état porté par l'événement, qui transporte tout ce dont les consommateurs ont besoin.

## Synchrone ou asynchrone

Dans sa forme de base, la notification est **synchrone** : le sujet appelle chaque observateur l'un après l'autre, dans le même thread, et ne termine son opération que lorsque tous ont répondu. Cela a trois conséquences souvent oubliées. Un observateur lent ralentit le sujet et tous les observateurs suivants. Une exception levée par un observateur peut interrompre la boucle et priver les suivants de la notification, voire faire échouer l'opération du sujet. Enfin, l'ordre des notifications dépend de l'ordre d'abonnement, ce qui crée une dépendance implicite si un observateur compte sur le travail d'un autre.

Les remèdes sont connus. On protège chaque appel par une gestion d'erreur qui journalise et continue, pour qu'un observateur défaillant n'affecte pas les autres. On rend la notification **asynchrone** quand le traitement est long, en le confiant à une file ou à un pool de threads, au prix de perdre la garantie que tout est fait quand l'opération se termine. Et l'on évite de faire dépendre un observateur de l'ordre : si deux réactions doivent s'enchaîner, c'est un processus à orchestrer explicitement, pas un effet de bord de l'ordre d'abonnement.

## Les fuites de mémoire et l'observateur oublié

Le sujet garde une référence vers chaque observateur. Tant que cette référence existe, l'observateur ne peut pas être libéré par le ramasse-miettes, même si plus rien d'autre ne l'utilise. C'est le problème de l'**observateur oublié** (lapsed listener) : un composant détruit dont l'écouteur reste abonné continue d'occuper de la mémoire et, pire, de réagir aux notifications, par exemple en tentant de mettre à jour un état qui n'existe plus.

La règle est simple : tout abonnement doit avoir un désabonnement associé, idéalement au même endroit du code. En React, cela se traduit par la fonction de nettoyage de `useEffect` ; dans le DOM, par `removeEventListener` ou par l'option `signal` d'un `AbortController`, qui retire plusieurs écouteurs d'un coup. En Java, les objets à durée de vie courte qui s'abonnent à un sujet à durée de vie longue sont les suspects habituels.

## Du pattern Observer au publish/subscribe

Dans l'Observer classique, l'observateur s'abonne directement auprès du sujet : il doit le connaître. Le **publish/subscribe** ajoute un intermédiaire, souvent appelé **bus d'événements** ou **broker**. Les émetteurs publient des messages sur un **sujet nommé** (topic) ou un canal, et les abonnés s'inscrivent auprès de l'intermédiaire pour un type de message, sans connaître les émetteurs. Le découplage devient total : ni l'un ni l'autre ne se connaissent, seul le nom du canal et le format du message les relient.

Spring propose ce mécanisme au sein d'une application. Le service publie un événement, et n'importe quel bean peut l'écouter :

```java
@Service
public class ServicePaiement {
    private final ApplicationEventPublisher evenements;

    @Transactional
    public void confirmer(Paiement paiement) {
        paiement.marquerConfirme();
        evenements.publishEvent(new PaiementConfirme(paiement.id(), paiement.montant()));
    }
}

@Component
public class EnvoiRecu {
    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void surPaiementConfirme(PaiementConfirme evt) { /* envoyer le reçu */ }
}
```

L'annotation `@TransactionalEventListener` illustre un piège important : sans elle, l'écouteur s'exécuterait avant la validation de la transaction, et un reçu pourrait partir pour un paiement finalement annulé. Avec la phase `AFTER_COMMIT`, il ne s'exécute qu'une fois la transaction validée. Il reste un risque : si l'application s'arrête entre la validation et l'envoi, l'événement est perdu, car il n'existe qu'en mémoire. C'est précisément le problème que résout le motif outbox présenté au chapitre 42.

## Des brokers en mémoire aux brokers distribués

Quand émetteurs et abonnés vivent dans des processus différents, le bus devient un service réseau, et ses garanties deviennent essentielles. Le pub/sub de Redis diffuse les messages aux abonnés connectés à l'instant de la publication, sans les conserver : un abonné déconnecté manque les messages, ce qui convient à des notifications éphémères (un rafraîchissement d'écran) mais pas à des faits métier. Les files de messages vues au chapitre 42 conservent les messages jusqu'à leur traitement et offrent une garantie de livraison au moins une fois, avec ses conséquences sur l'idempotence traitées au chapitre 43. Les journaux d'événements comme Kafka, présentés au chapitre 71, conservent les messages pendant une durée configurable et permettent à chaque groupe d'abonnés de relire l'historique à son rythme.

On distingue souvent deux modes de distribution. En **diffusion** (fan-out), chaque abonné reçoit une copie de chaque message : la comptabilité et les statistiques voient toutes deux chaque paiement. En **consommateurs concurrents**, plusieurs instances d'un même service se partagent les messages pour répartir la charge, et chaque message n'est traité que par l'une d'elles. Les brokers modernes combinent les deux : diffusion entre groupes, répartition au sein d'un groupe.

## Pièges courants

Le découplage a un prix : le **flux devient invisible**. En lisant `confirmer`, on ne voit plus ce qui se passe après une confirmation ; il faut chercher tous les écouteurs de `PaiementConfirme`. Quand les réactions sont nombreuses et indépendantes, c'est acceptable. Quand elles forment un processus métier avec un ordre et des étapes de compensation, mieux vaut un orchestrateur explicite, comme le discute le chapitre 52 à propos de la chorégraphie et de l'orchestration.

Les **cascades d'événements** sont un autre danger : un observateur réagit en modifiant un autre sujet, qui notifie ses propres observateurs, dont l'un modifie le premier sujet. On obtient des boucles infinies ou des mises à jour en rafale difficiles à déboguer. Les événements **trop génériques** (`EntiteModifiee` avec un champ `type`) recréent le `switch` côté abonné ; un événement par fait métier est plus lisible. Enfin, utiliser un événement pour obtenir une réponse (« quelqu'un peut-il me calculer ce prix ? ») est un détournement : si l'émetteur a besoin d'un résultat, c'est un appel, pas une notification.

## Côté frontend

Le frontend est probablement l'environnement où l'Observer est le plus présent. Les événements du DOM en sont la forme la plus visible, avec une particularité : la **propagation**. Un clic sur un bouton est notifié à ses écouteurs, puis remonte vers les ancêtres, ce qui permet la délégation d'événements, un seul écouteur sur une liste au lieu d'un par élément. Les stores d'état sont aussi des sujets : un store Redux ou Zustand expose une méthode d'abonnement, et `useSyncExternalStore` est le hook prévu par React pour qu'un composant s'abonne à une source externe et se rende à nouveau quand elle change. Le cache d'une bibliothèque comme TanStack Query fonctionne de la même manière : chaque `useQuery` est un observateur d'une entrée du cache, et l'invalidation d'une requête notifie tous les composants qui l'observent.

Les bibliothèques réactives comme RxJS poussent l'idée plus loin : un **observable** est un flux de valeurs dans le temps, que l'on peut filtrer, combiner et transformer avec des opérateurs, à la manière d'un tableau qui se remplirait progressivement. Les mêmes précautions s'appliquent partout : se désabonner au démontage, éviter les cascades de mises à jour, et préférer un flux explicite quand plusieurs réactions dépendent les unes des autres.

<aside class="retenir">

Observer permet à un sujet de notifier ses observateurs sans les connaître, ce qui inverse la dépendance : ce sont les modules périphériques qui s'abonnent au module central. En Java, il prend la forme d'une interface d'observateur ; en JavaScript, d'une liste de fonctions, l'abonnement renvoyant la fonction de désabonnement. La notification synchrone propage les lenteurs et les erreurs, et tout abonnement oublié devient une fuite de mémoire. Le pub/sub ajoute un intermédiaire qui découple totalement émetteurs et abonnés, dans l'application ou à travers le réseau, avec des garanties qui vont de la diffusion éphémère au journal persistant. Le prix à payer est un flux moins visible, à réserver aux réactions indépendantes plutôt qu'aux processus ordonnés.

</aside>
