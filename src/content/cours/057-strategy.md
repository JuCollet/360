---
numero: 57
titre: "Strategy"
objectif: "Remplacer des conditions par des comportements interchangeables."
partie: "VI"
---

Le pattern Strategy est souvent le premier que l'on rencontre, et celui qui rend le plus de services au quotidien. Son idée tient en une phrase : quand un même traitement peut se faire de plusieurs façons, on isole chaque façon dans un objet (ou une fonction) interchangeable, et le code appelant reçoit celle qui convient au lieu de choisir lui-même dans une cascade de conditions. Le chapitre 56 a montré que ce pattern se réduit souvent à une fonction passée en paramètre dans les langages modernes. Ce chapitre part du problème concret qu'il résout, montre ses deux formes, orientée objet en Java et fonctionnelle en JavaScript, puis s'intéresse aux questions pratiques : où choisir la stratégie, comment la tester, et quand le pattern est de trop.

## Le problème : des conditions qui se répètent

Un service de commande calcule des frais de livraison. Au départ, il n'existe qu'un mode de livraison standard, et le calcul tient en une ligne. Puis arrivent la livraison express, le retrait en point relais, la livraison gratuite au-delà d'un montant. Le code se remplit de conditions :

```java
public Montant fraisDeLivraison(Commande commande) {
    switch (commande.modeLivraison()) {
        case STANDARD: return Montant.euros(4.90);
        case EXPRESS:  return Montant.euros(9.90).plus(commande.poids().fois(0.5));
        case RELAIS:   return commande.total().depasse(50) ? Montant.zero() : Montant.euros(2.90);
        default: throw new IllegalArgumentException("Mode inconnu");
    }
}
```

Ce code n'est pas mauvais en soi. Il devient problématique quand trois symptômes apparaissent. D'abord, le même `switch` sur le mode de livraison se retrouve ailleurs : pour estimer le délai, pour choisir le transporteur, pour afficher un libellé. Ajouter un mode oblige alors à modifier chacun de ces endroits, et l'oubli de l'un d'eux est un bogue garanti. Ensuite, chaque branche grossit et dépend de choses différentes (un tarif de transporteur, une grille de poids, un partenaire de points relais), si bien que la classe accumule des dépendances qui ne concernent qu'une branche. Enfin, tester une branche oblige à construire tout le contexte des autres. Ce sont les signes qu'une variation du métier est éparpillée dans le code au lieu d'être nommée.

## La structure du pattern

Le pattern Strategy répond en trois éléments. Une **interface de stratégie** déclare l'opération qui varie. Des **stratégies concrètes** implémentent chacune une variante. Un **contexte**, la classe qui a besoin du calcul, détient une référence vers une stratégie et lui délègue le travail sans savoir laquelle il utilise.

```java
public interface TarifLivraison {
    Montant calculer(Commande commande);
}

public class TarifStandard implements TarifLivraison {
    public Montant calculer(Commande c) { return Montant.euros(4.90); }
}

public class TarifExpress implements TarifLivraison {
    public Montant calculer(Commande c) {
        return Montant.euros(9.90).plus(c.poids().fois(0.5));
    }
}

public class ServiceCommande {
    public Montant fraisDeLivraison(Commande commande, TarifLivraison tarif) {
        return tarif.calculer(commande);
    }
}
```

Le `switch` n'a pas disparu par magie : il est remplacé par le **polymorphisme**. C'est l'objet reçu qui sait comment se comporter, et le code appelant n'a plus à connaître la liste des variantes. Ajouter le retrait en consigne revient à écrire une nouvelle classe, sans toucher aux autres. C'est l'application directe du principe ouvert/fermé présenté au chapitre 48 : le service est ouvert à l'extension (de nouveaux tarifs) et fermé à la modification (son code ne change pas).

Les stratégies peuvent regrouper plusieurs opérations liées à la même variation. Si le délai et le transporteur dépendent aussi du mode de livraison, l'interface devient `ModeLivraison` avec trois méthodes, et chaque implémentation rassemble tout ce qui concerne un mode. On passe alors de conditions éparpillées dans plusieurs méthodes à une classe par variante, cohérente au sens du chapitre 47.

## La forme fonctionnelle en JavaScript

En JavaScript et en TypeScript, une fonction est une valeur comme une autre. Quand la stratégie ne contient qu'une opération, une interface et une hiérarchie de classes sont de la cérémonie inutile : un type de fonction suffit.

```javascript
type TarifLivraison = (commande: Commande) => number;

const standard: TarifLivraison = () => 4.9;
const express: TarifLivraison = (c) => 9.9 + c.poids * 0.5;
const relais: TarifLivraison = (c) => (c.total > 50 ? 0 : 2.9);

function fraisDeLivraison(commande: Commande, tarif: TarifLivraison) {
  return tarif(commande);
}
```

La structure est exactement la même : un contrat (le type), des variantes (les fonctions) et un contexte qui délègue. Les fonctions natives du langage en sont pleines. Le comparateur passé à `Array.prototype.sort` est une stratégie de tri, le prédicat de `filter` une stratégie de sélection, la fonction de `reduce` une stratégie d'agrégation. Quand la stratégie a besoin de plusieurs opérations, on utilise un objet littéral qui respecte un type, sans classe :

```javascript
type ModeLivraison = {
  tarif: (c: Commande) => number;
  delaiEnJours: (c: Commande) => number;
};

const modes: Record<string, ModeLivraison> = {
  standard: { tarif: () => 4.9, delaiEnJours: () => 3 },
  express: { tarif: (c) => 9.9 + c.poids * 0.5, delaiEnJours: () => 1 },
};
```

## Stratégies paramétrées et fermetures

Une stratégie a souvent besoin de paramètres : un taux de remise, un seuil de gratuité, une devise. En orienté objet, on les passe au constructeur de la stratégie concrète (`new RemisePourcentage(10)`). En style fonctionnel, on utilise une **fonction d'ordre supérieur** qui fabrique la stratégie et capture ses paramètres dans une **fermeture** :

```javascript
const remisePourcentage = (taux: number) => (montant: number) => montant * (1 - taux / 100);
const remiseFixe = (valeur: number) => (montant: number) => Math.max(0, montant - valeur);

const strategie = client.estFidele ? remisePourcentage(10) : remiseFixe(5);
```

Il faut distinguer les stratégies **sans état**, qui ne dépendent que de leurs paramètres d'entrée, et les stratégies **avec état**, qui gardent des informations entre deux appels (un compteur, un cache). Les premières sont de loin préférables : une seule instance peut être partagée par tous les appels et tous les threads, et leur comportement est prévisible. Une stratégie avec état partagée entre plusieurs requêtes est une source classique de bogues de concurrence.

## Où choisir la stratégie

Le pattern déplace la question sans la supprimer : quelqu'un doit bien décider quelle stratégie utiliser. L'erreur serait de remettre le `switch` partout où l'on a besoin d'une stratégie. La bonne pratique consiste à faire ce choix **une seule fois**, le plus près possible de la frontière du système. Plusieurs mécanismes existent.

Le plus simple est un **registre** : une table qui associe une clé (le mode de livraison, le moyen de paiement) à la stratégie correspondante. Le `Record` de l'exemple précédent en est un. Avec Spring, le conteneur d'injection présenté au chapitre 45 peut construire ce registre automatiquement : il suffit de demander toutes les implémentations d'une interface.

```java
@Service
public class SelecteurTarif {
    private final Map<ModeLivraison, TarifLivraison> tarifs;

    public SelecteurTarif(List<TarifLivraison> implementations) {
        this.tarifs = implementations.stream()
            .collect(Collectors.toMap(TarifLivraison::mode, t -> t));
    }

    public TarifLivraison pour(ModeLivraison mode) {
        TarifLivraison tarif = tarifs.get(mode);
        if (tarif == null) throw new ModeNonSupporte(mode);
        return tarif;
    }
}
```

Chaque stratégie annotée `@Component` s'enregistre d'elle-même ; ajouter un mode ne touche à aucune classe existante. D'autres choix se font par **configuration** (l'algorithme de hachage des mots de passe, le fournisseur d'envoi de courriels selon l'environnement), ou sont laissés à l'**appelant**, qui passe la stratégie en paramètre comme dans l'exemple du tri. Dans tous les cas, le reste du code manipule l'interface et ignore les variantes.

## Strategy, State et patron de méthode

Trois patterns voisins sont souvent confondus. Le chapitre 56 a rappelé que **Strategy** et **State** ont la même structure : un objet délègue à un autre qui peut être remplacé. La différence tient à qui fait le changement. Avec Strategy, c'est l'extérieur qui choisit le comportement, et il reste généralement stable pendant l'opération. Avec State, présenté au chapitre 63, l'objet change lui-même de comportement au fil de ses transitions, et chaque état décide du suivant.

Le **patron de méthode** (Template Method) résout un problème proche par l'héritage : une classe abstraite fixe l'enchaînement d'un algorithme et laisse certaines étapes à ses sous-classes. Strategy résout le même problème par la composition : l'étape variable est un objet reçu. La composition est généralement préférée, car elle permet de changer de comportement à l'exécution, de combiner plusieurs stratégies indépendantes (un tarif et une politique de remise) et d'éviter les hiérarchies profondes. Le patron de méthode reste pertinent quand l'enchaînement est rigide et que les variantes sont peu nombreuses, comme dans `JdbcTemplate`, qui combine d'ailleurs les deux en recevant des callbacks.

## Tester des stratégies

Le pattern facilite beaucoup les tests. Chaque stratégie concrète se teste isolément, avec des entrées simples et sans dépendre des autres variantes : le tarif express se vérifie avec une commande d'un poids donné, sans configurer de point relais. Le contexte, de son côté, se teste avec une stratégie factice qui renvoie une valeur fixe, ce qui permet de vérifier qu'il délègue correctement sans dépendre d'un calcul réel. En JavaScript, une simple fonction fléchée suffit comme faux (`() => 10`), sans bibliothèque de simulation.

Un test supplémentaire est utile quand les stratégies sont sélectionnées par un registre : vérifier que chaque valeur de l'énumération possède une stratégie. Ce test transforme un oubli, qui ne se manifesterait qu'en production lors du premier usage du nouveau mode, en échec immédiat de la construction. En TypeScript, le même contrôle peut être confié au compilateur en typant le registre avec `Record<ModeLivraison, TarifLivraison>` : une clé manquante devient une erreur de compilation.

## Pièges courants

Le premier piège est d'introduire le pattern trop tôt. Une interface avec une seule stratégie et aucune seconde variante prévisible est une indirection gratuite : le lecteur doit chercher l'unique implémentation pour comprendre ce qui se passe. Un `if` à deux branches stables est souvent plus lisible qu'une hiérarchie. Le pattern se justifie quand les variantes sont nombreuses, quand elles évoluent indépendamment, ou quand la même condition se répète à plusieurs endroits, selon la démarche de refactorisation décrite au chapitre 56.

Le deuxième piège est l'**interface trop large**. Si certaines stratégies lèvent une exception sur une méthode qu'elles ne savent pas implémenter, ou renvoient une valeur vide par défaut, l'interface mélange plusieurs variations qui n'ont pas la même forme. Il vaut mieux la découper, conformément au principe de ségrégation des interfaces du chapitre 48.

Le troisième piège est la **fuite de connaissance** : un contexte qui teste le type de la stratégie reçue (`instanceof TarifExpress`) pour adapter son comportement réintroduit la condition que le pattern devait supprimer. Si le contexte a besoin d'une information, elle doit être exposée par l'interface. Enfin, des stratégies qui partagent beaucoup de code entre elles signalent qu'une partie de l'algorithme est commune : on l'extrait dans le contexte ou dans une fonction utilitaire, plutôt que de créer une classe mère que toutes les stratégies hériteraient.

## Côté frontend

Le développeur React utilise des stratégies en permanence, souvent sans les nommer. La fonction de validation passée à une bibliothèque de formulaires, le résolveur qui branche un schéma de validation, la fonction `retry` d'une bibliothèque de requêtes qui décide s'il faut réessayer, ou le comparateur fourni à un tableau triable sont des stratégies : le composant délègue une décision à une fonction reçue en prop ou en option. Un composant `Tableau` qui accepte une prop `trierPar` plutôt que de coder chaque tri possible applique exactement le même principe que le `ServiceCommande` de ce chapitre.

Les mêmes précautions valent aussi. Une prop qui reçoit une fonction stable donne un composant prévisible ; une fonction recréée à chaque rendu peut déclencher des recalculs inutiles si elle sert de dépendance à un `useMemo` ou à un `useEffect`, d'où l'usage de `useCallback` ou la définition de la stratégie en dehors du composant quand elle ne dépend pas de ses props. Et un composant qui accepte dix props de stratégie pour couvrir tous les cas imaginables présente la même sur-ingénierie qu'une interface Java à vingt implémentations hypothétiques.

<aside class="retenir">

Strategy isole chaque variante d'un traitement derrière un contrat commun et laisse le code appelant déléguer sans connaître la liste des variantes : le polymorphisme remplace le `switch`, et ajouter une variante ne modifie pas le code existant. En Java, il prend la forme d'une interface et de classes, souvent rassemblées dans un registre construit par l'injection de dépendances ; en JavaScript, d'une fonction ou d'un objet littéral, paramétrés par fermeture. Le choix de la stratégie se fait une seule fois, à la frontière. Le pattern se distingue de State par celui qui change le comportement, et du patron de méthode par la composition plutôt que l'héritage. Il se justifie quand les variantes sont réelles, nombreuses ou répétées, pas pour une condition à deux branches stables.

</aside>
