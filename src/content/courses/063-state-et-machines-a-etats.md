---
number: 63
title: "State et machines à états"
goal: "Modéliser des états explicites pour éliminer les combinaisons impossibles."
part: "VI"
---

Beaucoup d'objets ont une vie : une commande est créée, payée, expédiée, livrée ou annulée ; une requête réseau est en attente, en cours, réussie ou en échec ; un lecteur vidéo est arrêté, en lecture ou en pause. Selon le moment, les mêmes actions n'ont pas le même sens : on ne rembourse pas une commande qui n'a pas été payée, on ne met pas en pause une vidéo arrêtée. Quand ces règles restent implicites, dispersées dans des conditions et des booléens, le code finit par autoriser des situations absurdes. Ce chapitre montre comment rendre les états explicites, avec le pattern State du Gang of Four en Java, puis avec la machine à états sous sa forme idiomatique en TypeScript, et comment en tirer parti côté serveur comme côté interface.

## Le problème : des booléens qui se contredisent

Le symptôme classique est une collection de drapeaux. Un composant qui charge des données commence avec `isLoading`, puis on ajoute `error`, puis `data`, puis `isRefreshing`. Quatre booléens ou valeurs facultatives donnent seize combinaisons, dont la plupart n'ont aucun sens : chargement en cours avec une erreur et des données, ou ni chargement, ni données, ni erreur après une requête. Le code d'affichage doit alors deviner quelle combinaison prime, et chaque développeur devine un peu différemment.

Le même problème apparaît côté serveur. Une commande porte `payee`, `expediee`, `annulee` et `remboursee`. Rien n'empêche une commande expédiée et annulée à la fois, ou remboursée sans avoir été payée. Chaque méthode commence par une cascade de conditions (`if (annulee) throw…`, `if (!payee) throw…`), et l'oubli d'une seule suffit à corrompre les données. La règle métier, qui tient en une phrase (« on ne peut expédier qu'une commande payée et non annulée »), est éparpillée dans dix méthodes.

L'idée centrale de ce chapitre est de remplacer ces combinaisons par un **état unique**, choisi dans une liste finie, et de décrire explicitement quelles **transitions** sont permises. C'est le sens de l'expression souvent citée dans la communauté TypeScript : rendre les états impossibles impossibles à représenter.

## États, événements et transitions

Une **machine à états finis** se décrit avec trois ingrédients. Les **états** sont les situations possibles, mutuellement exclusives : à tout instant, l'objet est dans un et un seul état. Les **événements** sont ce qui peut arriver : un paiement reçu, un clic, une réponse du serveur. Les **transitions** disent, pour chaque état, quel événement fait passer dans quel nouvel état. Un événement qui n'a pas de transition depuis l'état courant est ignoré ou refusé.

```javascript
  en attente --payer--> payee --expedier--> expediee
      |                   |                    |
   annuler             annuler              livrer
      v                   v                    v
   annulee  <---------- (rembourser)        livree
```

Ce schéma est déjà une documentation précieuse : il répond aux questions des développeurs, des testeurs et du métier sans lire une ligne de code. Il fait aussi apparaître les trous. Que se passe-t-il si le paiement échoue ? Peut-on annuler une commande expédiée ? Les cas oubliés deviennent visibles dès qu'on dessine la machine, alors qu'ils restent invisibles dans une cascade de `if`.

On distingue souvent les **états finaux**, d'où l'on ne sort plus (livrée, annulée), et l'on peut associer à chaque transition une **garde**, condition supplémentaire qui doit être vraie pour qu'elle s'applique (le montant payé couvre le total), et des **actions**, effets déclenchés au passage (envoyer un courriel de confirmation).

## Le pattern State en Java

Le Gang of Four propose de représenter chaque état par une classe. L'objet principal, appelé le contexte, délègue son comportement à son état courant, et c'est l'état qui décide du suivant. Comme l'a souligné le chapitre 57, c'est ce qui distingue State de Strategy : la structure est la même, mais avec Strategy l'appelant choisit l'algorithme de l'extérieur, alors qu'avec State l'objet change lui-même de comportement au fil de ses transitions.

```java
interface EtatLecteur {
    EtatLecteur lire(Lecteur l);
    EtatLecteur pause(Lecteur l);
    EtatLecteur arreter(Lecteur l);
}

final class EnLecture implements EtatLecteur {
    public EtatLecteur lire(Lecteur l) { return this; }
    public EtatLecteur pause(Lecteur l) {
        l.suspendreFlux();
        return new EnPause();
    }
    public EtatLecteur arreter(Lecteur l) {
        l.libererFlux();
        return new Arrete();
    }
}

public class Lecteur {
    private EtatLecteur etat = new Arrete();

    public void lire()    { etat = etat.lire(this); }
    public void pause()   { etat = etat.pause(this); }
    public void arreter() { etat = etat.arreter(this); }
}
```

Les avantages sont ceux du polymorphisme : plus de `switch` sur l'état dans chaque méthode, et le comportement propre à un état se lit au même endroit. L'inconvénient est la dispersion de la vue d'ensemble : pour connaître toutes les transitions, il faut ouvrir toutes les classes. Cette forme convient quand chaque état a un comportement riche et différent, beaucoup moins quand les états ne diffèrent que par les transitions permises.

## La machine à états comme table

Dans la plupart des applications de gestion, les états ne portent pas de comportement complexe : ils servent surtout à dire ce qui est permis. Une représentation plus compacte est alors une **table de transitions**, avec une énumération pour les états. Les transitions se lisent d'un coup d'œil et se testent de façon exhaustive.

```java
public enum StatutCommande {
    EN_ATTENTE, PAYEE, EXPEDIEE, LIVREE, ANNULEE;

    private static final Map<StatutCommande,
        Set<StatutCommande>> PERMIS = Map.of(
            EN_ATTENTE, Set.of(PAYEE, ANNULEE),
            PAYEE,      Set.of(EXPEDIEE, ANNULEE),
            EXPEDIEE,   Set.of(LIVREE),
            LIVREE,     Set.of(),
            ANNULEE,    Set.of());

    public boolean peutPasserA(StatutCommande cible) {
        return PERMIS.get(this).contains(cible);
    }
}
```

Le statut devient alors un champ de l'agrégat du chapitre 51, et chaque transition une méthode métier nommée (`payer`, `expedier`, `annuler`) qui vérifie la table, applique la garde et modifie le statut. Le reste du code n'écrit jamais le statut directement : il demande une transition, ce qui garantit l'invariant au seul endroit où il peut être violé.

## En TypeScript : l'union discriminée

En TypeScript, la forme idiomatique s'appuie sur l'union discriminée, déjà rencontrée au chapitre 62. Chaque état devient une variante qui ne porte que les données qui ont du sens pour lui. Les données n'existent pas tant que la requête n'a pas réussi, l'erreur n'existe que dans l'état d'échec : le compilateur interdit d'y accéder ailleurs.

```javascript
type EtatRequete<T> =
  | { statut: "inactif" }
  | { statut: "chargement" }
  | { statut: "succes"; donnees: T; recuLe: number }
  | { statut: "echec"; erreur: Error };

function afficher(e: EtatRequete<Produit[]>) {
  switch (e.statut) {
    case "inactif":    return "Lancez une recherche";
    case "chargement": return "Chargement...";
    case "succes":     return `${e.donnees.length} produits`;
    case "echec":      return `Erreur : ${e.erreur.message}`;
  }
}
```

Les seize combinaisons de booléens se réduisent à quatre états, tous valides. Si l'on ajoute un état `"rafraichissement"`, chaque `switch` qui ne le traite pas est signalé par le compilateur, à condition d'activer la vérification d'exhaustivité (un cas `default` qui assigne la valeur à une variable de type `never`). La machine est ainsi documentée par les types eux-mêmes.

## Le réducteur comme machine à états

Les transitions s'expriment naturellement sous la forme d'un réducteur : une fonction pure qui reçoit l'état courant et un événement, et renvoie le nouvel état. Le réducteur du chapitre 62, qui traitait des commandes, devient ici une machine dès qu'il commence par regarder l'état courant avant l'événement.

```javascript
type Evenement =
  | { type: "LANCER" }
  | { type: "REPONSE"; donnees: Produit[] }
  | { type: "ERREUR"; erreur: Error };

function transition(
  e: EtatRequete<Produit[]>, ev: Evenement,
): EtatRequete<Produit[]> {
  switch (e.statut) {
    case "inactif":
    case "echec":
      return ev.type === "LANCER" ? { statut: "chargement" } : e;
    case "chargement":
      if (ev.type === "REPONSE")
        return { statut: "succes", donnees: ev.donnees,
                 recuLe: Date.now() };
      if (ev.type === "ERREUR")
        return { statut: "echec", erreur: ev.erreur };
      return e;
    case "succes":
      return ev.type === "LANCER" ? { statut: "chargement" } : e;
  }
}
```

Deux propriétés sont importantes. D'abord, un événement inattendu dans un état donné ne fait rien : une réponse qui arrive alors que l'utilisateur a déjà relancé la recherche, ou un double clic sur « Envoyer », est absorbé sans effet. Ensuite, la fonction est pure : elle se teste sans navigateur ni serveur, en enchaînant des événements et en comparant l'état obtenu. Elle se branche directement sur `useReducer` en React.

## Gardes, actions et effets de bord

Une machine utile ne fait pas que changer d'étiquette : certaines transitions déclenchent des effets (appeler l'API, envoyer un courriel, démarrer un minuteur). La bonne pratique est de garder la fonction de transition pure et de déclencher les effets **en réaction au changement d'état**, pas à l'intérieur du calcul. En React, un effet qui observe l'entrée dans l'état `chargement` lance la requête ; côté serveur, la méthode `expedier` de l'agrégat change le statut et enregistre un événement du domaine `CommandeExpediee`, et c'est un gestionnaire séparé qui envoie le courriel, idéalement via l'outbox du chapitre 42 pour ne pas perdre l'effet si la transaction échoue.

Les gardes, de leur côté, restent des conditions explicites attachées à une transition : « expédier n'est permis que si l'adresse est validée ». Les isoler dans des fonctions nommées les rend lisibles et testables, et évite de les confondre avec la structure de la machine.

## États hiérarchiques et statecharts

Les machines plates montrent leurs limites dès que les états se multiplient. Un formulaire en plusieurs étapes, avec pour chaque étape un sous-état de validation et un envoi possible à tout moment, ferait exploser le nombre d'états et de transitions. Les **statecharts**, formalisés par David Harel dans les années 1980, ajoutent deux notions. Les **états hiérarchiques** regroupent des sous-états sous un état parent : une transition définie sur le parent (« annuler le formulaire ») s'applique à tous ses enfants sans être répétée. Les **états parallèles** décrivent des dimensions indépendantes, comme le statut de connexion et l'onglet actif, sans multiplier leurs combinaisons.

Des bibliothèques comme XState implémentent les statecharts en JavaScript, avec une définition déclarative, des gardes, des actions, des minuteurs et un visualiseur qui dessine la machine à partir du code. Elles se justifient pour des flux réellement complexes (tunnel de paiement, assistant de configuration, lecteur multimédia, connexion temps réel avec reconnexion). Pour un état de requête à quatre variantes, une union et un réducteur suffisent largement.

## Côté serveur : le statut persisté

Dans une base de données, l'état d'une entité est généralement une colonne `statut`, contrainte par une liste de valeurs autorisées (une énumération ou une contrainte `CHECK`). Plusieurs points demandent de l'attention. Deux requêtes concurrentes peuvent tenter deux transitions incompatibles, par exemple annuler et expédier au même instant : le contrôle de version optimiste vu au chapitre 52, ou une mise à jour conditionnelle, évite que la seconde écrase la première.

```sql
UPDATE commande
   SET statut = 'EXPEDIEE', version = version + 1
 WHERE id = :id
   AND statut = 'PAYEE'
   AND version = :version;
-- 0 ligne modifiée : transition refusée ou conflit
```

Il est souvent utile de garder un **historique des transitions** (ancien état, nouvel état, date, auteur), soit dans une table dédiée, soit sous forme d'événements. Il répond aux questions de support (« quand cette commande a-t-elle été annulée, et par qui ? ») et facilite le diagnostic. Enfin, faire évoluer une machine en production demande de la prudence : ajouter un état est simple, mais en supprimer ou en renommer un impose de migrer les lignes existantes qui s'y trouvent encore.

## Tester une machine à états

La structure explicite rend les tests systématiques. Pour une table de transitions, on peut parcourir toutes les paires d'états et vérifier que seules les transitions prévues sont permises : la table de vérité devient un test paramétré. Pour un réducteur, chaque test décrit un scénario sous la forme d'une suite d'événements et de l'état attendu à la fin, ce qui se lit presque comme une spécification. Les cas les plus précieux sont les événements inattendus : une réponse tardive après une annulation, un double paiement, une expédition d'une commande annulée. Ce sont précisément les bogues que les booléens laissaient passer.

## Pièges courants

Le premier piège est de **cumuler machine et drapeaux** : on introduit un statut, mais on garde `isLoading` à côté « pour la compatibilité », et les deux finissent par diverger. L'état doit être la seule source de vérité. Le deuxième est la **transition écrite en dehors de la machine** : un script de correction ou un écran d'administration qui modifie directement la colonne `statut` contourne toutes les gardes ; il vaut mieux exposer une transition explicite, même réservée aux administrateurs.

Le troisième piège est d'oublier les **états transitoires** : entre « payée » et « expédiée », il existe souvent un « en préparation » que le métier connaît et que le code ignore, d'où des contournements. Le quatrième est inverse : la **machine surdimensionnée**, avec une bibliothèque de statecharts et vingt états pour un bouton qui bascule. Enfin, il faut se méfier des états qui portent des données incohérentes avec leur nom, comme un état `succes` dont les données sont nulles : c'est le signe que les variantes de l'union sont mal découpées.

## Côté frontend

Le développeur React manipule des machines à états en permanence. Les bibliothèques de récupération de données comme TanStack Query exposent un `status` qui vaut `pending`, `error` ou `success`, plus un indicateur distinct de récupération en arrière-plan : c'est une machine à deux dimensions parallèles, le statut des données et l'activité réseau. Un bouton d'envoi qui se désactive pendant la soumission, un modal avec ses phases d'ouverture et de fermeture animées, un assistant en plusieurs étapes où l'on ne peut avancer qu'après validation, un lecteur audio : tous gagnent à être décrits par un état unique plutôt que par plusieurs `useState` indépendants.

Le réflexe à prendre est simple : dès que deux `useState` doivent rester cohérents entre eux, les remplacer par une union discriminée gérée par `useReducer`. Le composant devient plus court, les états impossibles disparaissent, et le rendu se lit comme un `switch` sur l'état courant.

<aside class="key-takeaways">

Une machine à états remplace des booléens qui se contredisent par un état unique choisi dans une liste finie, et rend explicites les transitions permises, leurs gardes et leurs actions. Le pattern State du Gang of Four confie à chaque état sa propre classe, qui décide du suivant ; une table de transitions associée à une énumération convient mieux quand les états ne diffèrent que par ce qu'ils autorisent. En TypeScript, l'union discriminée rend les états impossibles irreprésentables et un réducteur pur décrit les transitions, en ignorant les événements inattendus. Les effets se déclenchent en réaction aux changements d'état, pas dans le calcul. Côté serveur, le statut persisté se protège par des mises à jour conditionnelles ou un contrôle de version, et gagne à garder un historique. Les statecharts, avec leurs états hiérarchiques et parallèles, sont réservés aux flux réellement complexes.

</aside>
