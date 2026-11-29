---
number: 62
title: "Command"
goal: "Transformer une action en objet : undo/redo, files d'attente, historique."
part: "VI"
---

Dans la plupart du code, une action est un appel de méthode : elle s'exécute immédiatement, puis disparaît. On ne peut ni la mettre de côté pour plus tard, ni l'envoyer à un autre processus, ni l'annuler, ni la retrouver dans un historique. Le pattern Command change cela en transformant une action en **objet** : une valeur qui décrit ce qu'il faut faire, que l'on peut stocker, transmettre, journaliser, rejouer ou défaire. Cette idée simple est derrière l'annuler et rétablir des éditeurs, les files de tâches, les actions Redux et les commandes du CQRS. Ce chapitre part des besoins qui la motivent, montre ses deux formes, comportement en Java et données en JavaScript, puis détaille ses usages et ses limites.

## Le problème : une action qui disparaît

Un éditeur de documents propose des boutons « Gras », « Insérer une image », « Supprimer le paragraphe ». La version la plus directe relie chaque bouton à un appel qui modifie le document. Puis viennent de nouvelles exigences : pouvoir annuler les dernières actions, les déclencher aussi depuis un raccourci clavier et une palette de commandes, enregistrer les macros de l'utilisateur, synchroniser les modifications avec d'autres collaborateurs. Un simple appel de méthode ne permet rien de tout cela, parce qu'il ne laisse aucune trace : une fois exécuté, il n'existe plus.

Côté serveur, le même manque apparaît quand un traitement doit être différé (générer un rapport la nuit), réparti (confier l'envoi de dix mille courriels à des workers), réessayé après un échec, ou audité (savoir qui a demandé quoi, et quand). Dans tous ces cas, il faut que l'action devienne une chose que l'on peut manipuler, et pas seulement un événement fugace de la pile d'appels.

## La structure du pattern

Le Gang of Four décrit quatre rôles. La **commande** encapsule une action et tout ce qui est nécessaire pour l'exécuter. Le **récepteur** est l'objet qui fait réellement le travail (le document, le service). L'**invocateur** déclenche les commandes sans savoir ce qu'elles font (le bouton, le raccourci, la file). Le **client** crée les commandes et les associe à leur récepteur.

```java
public interface Commande {
    void executer();
    void annuler();
}

public class MettreEnGras implements Commande {
    private final Document document;
    private final Selection selection;
    private List<Style> stylesPrecedents;

    public void executer() {
        stylesPrecedents = document.styles(selection);   // mémorise l'état utile
        document.appliquerStyle(selection, Style.GRAS);
    }

    public void annuler() {
        document.restaurerStyles(selection, stylesPrecedents);
    }
}

// L'invocateur ne connaît que l'interface
bouton.surClic(() -> historique.executer(new MettreEnGras(document, selection)));
```

Le bouton, le raccourci clavier et la palette de commandes peuvent tous déclencher la même commande : l'action est découplée de la façon dont on la demande. On reconnaît la proximité avec Strategy du chapitre 57, puisque les deux encapsulent du comportement dans un objet. La différence est d'intention : une stratégie décrit **comment** faire un traitement que l'appelant a déjà décidé, une commande décrit **quoi** faire, comme une demande autonome qui peut vivre indépendamment de son émetteur.

## Annuler et rétablir

L'annulation s'implémente avec deux piles. Chaque commande exécutée est empilée dans l'historique d'annulation ; annuler dépile la dernière, appelle sa méthode `annuler` et l'empile dans l'historique de rétablissement ; exécuter une nouvelle commande vide ce dernier, car on ne peut plus rétablir une branche abandonnée.

```javascript
type Commande = { executer(): void; annuler(): void; libelle: string };

function creerHistorique() {
  const passe: Commande[] = [];
  const futur: Commande[] = [];
  return {
    executer(c: Commande) { c.executer(); passe.push(c); futur.length = 0; },
    annuler() { const c = passe.pop(); if (c) { c.annuler(); futur.push(c); } },
    retablir() { const c = futur.pop(); if (c) { c.executer(); passe.push(c); } },
  };
}
```

Deux stratégies existent pour écrire `annuler`. La première est l'**opération inverse** : la commande sait défaire ce qu'elle a fait, en mémorisant juste ce qu'il faut (les styles précédents, la position du texte supprimé). Elle est économe en mémoire mais exige d'écrire l'inverse de chaque opération sans erreur. La seconde est l'**instantané** : on sauvegarde l'état avant la commande et on le restaure pour annuler, ce que le Gang of Four nomme le pattern Memento. Elle est plus simple et plus sûre, mais coûteuse si l'état est gros. Avec des structures immuables, comme celles qu'encourage le chapitre 65, l'instantané devient très bon marché, car les versions successives partagent l'essentiel de leurs données.

Les commandes peuvent aussi se regrouper en **macro-commandes** : une commande composée exécute une liste de commandes et les annule dans l'ordre inverse. C'est ainsi qu'un « rechercher et remplacer tout » s'annule en une seule fois.

## Commande comportement, commande données

En JavaScript, la forme la plus légère d'une commande est une **fermeture** : `() => document.appliquerStyle(selection, "gras")` capture l'action et ses paramètres. C'est suffisant pour différer un appel ou le passer à un invocateur, mais une fermeture ne se sérialise pas : impossible de l'enregistrer en base, de l'envoyer sur le réseau ou de la relire après un redémarrage.

D'où la seconde forme, devenue dominante dans les systèmes modernes : la **commande comme donnée**. La commande n'est plus un objet qui sait s'exécuter, mais un message qui décrit l'intention, et un **gestionnaire** séparé sait la traiter.

```javascript
type CommandeEditeur =
  | { type: "mettreEnGras"; selection: Plage }
  | { type: "insererImage"; position: number; url: string }
  | { type: "supprimerParagraphe"; index: number };

function traiter(doc: Document, cmd: CommandeEditeur): Document {
  switch (cmd.type) {
    case "mettreEnGras": return appliquerStyle(doc, cmd.selection, "gras");
    case "insererImage": return insererImage(doc, cmd.position, cmd.url);
    case "supprimerParagraphe": return supprimer(doc, cmd.index);
  }
}
```

Les actions Redux et la fonction passée à `useReducer` suivent exactement ce modèle : l'action est une commande sérialisable, le réducteur est son gestionnaire. TypeScript vérifie, grâce à l'union discriminée, que chaque type de commande est traité. Cette forme se transmet, s'enregistre et se rejoue, ce qui ouvre la voie aux usages suivants.

## Files, exécution différée et réessais

Une commande sérialisée peut être placée dans une **file** et exécutée plus tard, ailleurs, par un worker, selon le schéma présenté au chapitre 42 : l'API accepte la demande, répond 202 Accepted, et un worker consomme la commande `GenererRapport { clientId, periode }` quand il est disponible. La commande devient l'unité de travail, avec tout ce que l'infrastructure de file apporte : répartition de charge, priorités, planification, réessais, file de messages morts pour les échecs répétés.

Ce découplage dans le temps a des conséquences. La commande doit contenir **tout ce qui est nécessaire** à son exécution, car le contexte de la requête d'origine n'existera plus : l'identité de l'utilisateur qui l'a demandée, la langue, les identifiants plutôt que des objets entiers qui pourraient être périmés. Elle doit être **idempotente** ou porter un identifiant unique, car la garantie « au moins une fois » des files implique qu'elle peut être exécutée deux fois, comme l'a montré le chapitre 43. Enfin, il faut distinguer la **validation** au moment de la création (les paramètres sont-ils corrects ?) de la vérification au moment de l'exécution (le client existe-t-il toujours ?), car le monde a pu changer entre les deux.

## Le bus de commandes et le CQRS

Le chapitre 53 a présenté le CQRS, qui sépare les commandes, qui modifient l'état, des requêtes, qui le lisent. Dans ce contexte, une commande est un objet nommé à l'impératif (`PasserCommande`, `AnnulerReservation`) qui exprime une intention métier, et chaque type de commande a exactement un **gestionnaire**. Un **bus de commandes** reçoit la commande, trouve le gestionnaire correspondant et le déclenche.

```java
public record AnnulerReservation(ReservationId id, UtilisateurId demandeur, String motif) {}

@Component
public class GestionnaireAnnulation implements GestionnaireCommande<AnnulerReservation> {
    @Transactional
    public void traiter(AnnulerReservation cmd) {
        Reservation r = reservations.trouver(cmd.id()).orElseThrow();
        r.annuler(cmd.demandeur(), cmd.motif());
        reservations.enregistrer(r);
    }
}
```

L'intérêt du bus est de pouvoir entourer tous les gestionnaires de comportements communs, avec les middlewares du chapitre 61 : journalisation de chaque commande, vérification des autorisations, ouverture de transaction, mesure de durée. Le chapitre 42 a rappelé la distinction entre commande et événement, qu'il faut garder en tête : la commande est une demande adressée à un destinataire unique, qui peut la refuser ; l'événement est un fait accompli, annoncé à qui veut l'entendre.

## Historique et audit

Puisque chaque action est un objet, il suffit de les enregistrer pour obtenir un **journal d'audit** : qui a demandé quoi, quand, avec quels paramètres. C'est une exigence courante dans les domaines réglementés, et elle devient presque gratuite quand toutes les modifications passent par des commandes. Rejouer ce journal permet aussi de reproduire un bogue, de construire des données de test réalistes ou, dans un éditeur collaboratif, de transmettre à chaque participant la suite des opérations plutôt que le document entier. Il faut toutefois distinguer ce journal de commandes de l'event sourcing du chapitre 52, qui enregistre les événements produits, c'est-à-dire les faits validés, et non les demandes, dont certaines ont pu être refusées.

## Pièges courants

Le premier piège est l'**annulation impossible**. Une commande qui a envoyé un courriel, débité une carte ou appelé un service externe ne peut pas être défaite par une opération inverse locale. On la compense par une nouvelle action (un courriel de correction, un remboursement), comme dans la saga du chapitre 46, ou l'on exclut ces commandes de l'historique d'annulation et on le signale clairement à l'utilisateur.

Le deuxième est la **commande non autonome** : une commande mise en file qui contient une fermeture, une référence à un objet en mémoire ou un objet entier qui sera périmé à l'exécution. Le troisième est la **multiplication des classes** : une classe de commande par action, avec son gestionnaire, son validateur et ses tests, est justifiée dans un domaine riche, mais devient de la cérémonie pour un CRUD simple, où un appel de service direct suffit. Enfin, une commande qui renvoie de nombreuses données mélange commande et requête ; selon la séparation du CQS du chapitre 53, elle renvoie au plus un identifiant ou un statut, et l'on lit ensuite ce dont on a besoin.

## Côté frontend

Le développeur React utilise le pattern Command sans forcément le nommer. Chaque `dispatch({ type: "ajouterArticle", produitId })` envoie une commande sérialisable à un réducteur, ce qui explique pourquoi les outils de développement de Redux peuvent rejouer et remonter le temps : ils manipulent l'historique des actions. Les bibliothèques d'annulation pour Redux conservent simplement la liste des états passés, en s'appuyant sur l'immutabilité.

Les **palettes de commandes**, ouvertes par un raccourci et qui proposent toutes les actions de l'application, reposent sur un registre de commandes avec un identifiant, un libellé, un raccourci et une fonction d'exécution, partagé entre les menus, les boutons et le clavier. Enfin, la mise à jour optimiste d'une mutation, qui modifie le cache avant la réponse du serveur et revient en arrière en cas d'erreur, est une commande avec son annulation : on mémorise l'état précédent dans le rappel `onMutate`, et on le restaure dans `onError`.

<aside class="key-takeaways">

Command transforme une action en objet que l'on peut stocker, transmettre, rejouer et défaire. Dans sa forme orientée objet, la commande sait s'exécuter et s'annuler, ce qui permet l'annuler et rétablir avec deux piles, par opération inverse ou par instantané. Dans sa forme données, elle décrit une intention qu'un gestionnaire traite : c'est l'action Redux, le message mis en file pour un worker, la commande du CQRS distribuée par un bus de commandes entouré de middlewares. Une commande différée doit être autonome, sérialisable et idempotente, et sa validation se refait à l'exécution. Les actions aux effets externes ne s'annulent pas : elles se compensent. Le pattern se justifie quand on a besoin de différer, d'annuler, de journaliser ou de rejouer, pas pour un simple appel.

</aside>
