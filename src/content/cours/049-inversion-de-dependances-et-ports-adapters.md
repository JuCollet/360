---
numero: 49
titre: "Inversion de dépendances et ports & adapters"
objectif: "Savoir qui doit posséder une interface et comment isoler le métier des détails techniques."
partie: "V"
---

Le chapitre 48 a présenté le principe d'inversion des dépendances en quelques lignes : le métier ne doit pas dépendre des détails techniques, ce sont les détails qui doivent dépendre d'abstractions définies par le métier. Ce principe est pourtant le pivot de toute la suite de cette partie : l'architecture hexagonale, la clean architecture et une bonne partie du Domain-Driven Design en découlent. Ce chapitre l'examine en profondeur. Il montre pourquoi la direction naturelle des dépendances pose problème, comment l'inverser, quelle question décide de la réussite de l'opération (qui possède l'interface), comment le modèle des ports et adaptateurs généralise l'idée à toute une application, et comment éviter les abstractions qui ne protègent de rien.

## La dépendance qui suit le flux d'exécution

Dans un code écrit sans y penser, les dépendances suivent le flux d'exécution. Le contrôleur appelle le service, le service appelle le dépôt et le client du prestataire de paiement : chaque module importe celui qu'il appelle. Le résultat est que le module le plus important, celui qui porte les règles métier, dépend de modules techniques qui changent pour des raisons sans rapport avec le métier : une nouvelle version de l'ORM, un changement de prestataire de paiement, le passage d'une API REST à une file de messages.

```java
// Le métier importe directement un détail technique
import com.prestataire.paiement.ClientPaiementV3;

public class ServiceCommande {
    private final ClientPaiementV3 client = new ClientPaiementV3(cleApi);

    public void payer(Commande c) {
        var r = client.createCharge(c.totalEnCentimes(), "EUR", c.id().toString());
        if (!"succeeded".equals(r.getStatus())) throw new PaiementRefuse();
        c.marquerPayee();
    }
}
```

Ce code a trois défauts. Le métier connaît le vocabulaire du prestataire (`createCharge`, `succeeded`, montants en centimes). Il est impossible de tester la règle « une commande refusée n'est pas marquée payée » sans appeler le prestataire ou recourir à des bibliothèques de simulation intrusives. Et changer de prestataire impose de modifier le cœur de l'application. Selon le vocabulaire du chapitre 47, le module stable, celui dont tout dépend, dépend lui-même d'un module instable.

## Inverser la flèche

L'inversion consiste à introduire une abstraction entre les deux modules et à changer le sens de la dépendance du code source, sans changer le sens de l'appel à l'exécution. Le métier définit une interface qui exprime ce dont il a besoin, dans ses propres termes ; un adaptateur, placé du côté technique, implémente cette interface en appelant le prestataire.

```java
// Dans le module métier
public interface Paiements {
    ResultatPaiement debiter(CommandeId commande, Montant montant);
}

public class ServiceCommande {
    private final Paiements paiements;

    public ServiceCommande(Paiements paiements) { this.paiements = paiements; }

    public void payer(Commande c) {
        if (paiements.debiter(c.id(), c.total()) instanceof ResultatPaiement.Refuse) {
            throw new PaiementRefuse();
        }
        c.marquerPayee();
    }
}

// Dans le module d'infrastructure
public class PaiementsPrestataire implements Paiements {
    private final ClientPaiementV3 client;
    // traduit Montant en centimes, appelle createCharge, traduit le statut
}
```

À l'exécution, le service appelle toujours le prestataire, à travers l'adaptateur. Mais dans le code source, la flèche s'est retournée : c'est l'infrastructure qui importe le module métier pour implémenter son interface, et le métier n'importe plus rien de technique. Le module métier peut être compilé, lu et testé seul.

## Qui possède l'interface

C'est le point décisif, souvent manqué. Introduire une interface ne suffit pas : il faut qu'elle appartienne au **consommateur**, c'est-à-dire au module qui en a besoin, et qu'elle soit exprimée dans son vocabulaire. Si le module d'infrastructure définit une interface `IClientPaiementV3` qui reproduit les méthodes du prestataire et que le métier l'importe, la dépendance n'est pas inversée : le métier dépend toujours du module technique et de ses concepts, simplement à travers une interface. On parle parfois d'**interface requise** pour souligner que c'est le besoin du consommateur qui la façonne, et non les capacités du fournisseur.

Plusieurs conséquences pratiques en découlent. L'interface vit dans le paquet du métier. Elle porte un nom métier (`Paiements`, `CatalogueProduits`, `Notifications`) plutôt qu'un nom technique (`StripeService`, `PostgresDao`, `SmtpClient`). Ses méthodes expriment des intentions (`debiter`, `notifierExpedition`) plutôt que des opérations du fournisseur. Ses types sont ceux du domaine (`Montant`, `CommandeId`), et jamais ceux du prestataire ou de l'ORM. Enfin, elle est aussi petite que le besoin, ce qui rejoint la ségrégation des interfaces du chapitre 48. L'analogie frontend est la différence entre un composant qui déclare les propriétés dont il a besoin, et un composant qui accepte l'objet brut renvoyé par une bibliothèque tierce.

## Ports et adaptateurs

En 2005, Alistair Cockburn a généralisé cette idée à toute une application sous le nom de **ports et adaptateurs**, aussi appelé architecture hexagonale (l'hexagone n'est qu'une image, le nombre de côtés n'a pas d'importance). Le cœur de l'application contient le métier et ne connaît aucune technologie. Il communique avec l'extérieur uniquement par des **ports**, qui sont des interfaces qu'il définit. Autour, des **adaptateurs** relient chaque port à une technologie concrète.

Il existe deux familles de ports. Les **ports primaires**, ou pilotants, décrivent ce que l'application offre : les cas d'utilisation, comme « passer une commande » ou « annuler une commande ». Ils sont appelés par des **adaptateurs primaires** : un contrôleur REST, un consommateur de messages, une commande en ligne, une tâche planifiée, un test. Les **ports secondaires**, ou pilotés, décrivent ce dont l'application a besoin : enregistrer des commandes, débiter un paiement, envoyer une notification. Ils sont implémentés par des **adaptateurs secondaires** : un dépôt JPA, un client HTTP, un producteur de messages.

```javascript
          adaptateurs primaires                 adaptateurs secondaires
   [contrôleur REST] ─┐                         ┌─> [dépôt JPA]
   [consommateur]  ───┼─> port primaire ─> CŒUR ─> port secondaire ─┼─> [client de paiement]
   [test]          ───┘   (cas d'utilisation)   (Paiements, Commandes) └─> [envoi de courriels]
```

Toutes les dépendances de code pointent vers le cœur. Le cœur ignore s'il est appelé par HTTP ou par un test, et s'il enregistre dans PostgreSQL ou en mémoire. Un même cas d'utilisation peut être déclenché par une API REST et par un consommateur de messages sans duplication, puisque seuls les adaptateurs diffèrent.

## La racine de composition

Si le métier ne connaît que des interfaces, quelqu'un doit bien choisir les implémentations et les brancher. Ce rôle revient à la **racine de composition**, l'endroit unique, au démarrage de l'application, où l'on assemble tous les objets. C'est le seul point qui connaît à la fois le métier et l'infrastructure. Dans une application Spring, le conteneur d'injection du chapitre 45 joue ce rôle : il trouve l'implémentation de `Paiements` annotée `@Component` dans l'infrastructure et la passe au constructeur du service. Sans framework, c'est une fonction `main` ou un module d'assemblage qui crée les adaptateurs et les passe aux services.

Cette séparation permet de composer différemment selon le contexte : l'adaptateur réel du prestataire en production, un adaptateur vers son environnement de test en recette, une implémentation en mémoire pour les tests automatisés ou pour une démonstration hors ligne. Les profils Spring du chapitre 45 servent souvent à choisir entre ces variantes.

## Tester grâce aux ports

Le bénéfice le plus immédiat est la testabilité. Les règles métier se testent en passant au service des implémentations en mémoire de ses ports secondaires : un dépôt qui range les commandes dans une table de hachage, un faux service de paiement qu'on peut configurer pour accepter ou refuser. Ces tests sont rapides, déterministes et n'ont besoin ni de base de données, ni de réseau, ni de bibliothèque de simulation. Ce sont des **faux** (fakes), des implémentations simplifiées mais fonctionnelles, plus robustes que des simulacres qui vérifient des appels précis et cassent au moindre refactoring.

Les adaptateurs, eux, se testent séparément, contre la vraie technologie : le dépôt contre une vraie base démarrée dans un conteneur, le client de paiement contre l'environnement de test du prestataire ou un serveur simulé. Une bonne pratique consiste à écrire une même suite de **tests de contrat** pour le port, exécutée à la fois contre le faux et contre l'adaptateur réel : on s'assure ainsi que le faux se comporte comme la réalité, et que les tests métier ne mentent pas.

## Le même principe en frontend

Le frontend applique ce principe plus souvent qu'il ne le nomme. Un hook `useCommandes` qui obtient son client d'API par un Context, plutôt que d'importer une instance globale d'un client HTTP, est un port secondaire : les tests et les stories lui passent un client factice, l'application le vrai. Une interface `Analytique` avec une méthode `suivre(evenement)`, implémentée par un adaptateur propre à l'outil de mesure choisi, permet de changer d'outil sans toucher aux composants. Un module `stockageLocal` qui enveloppe `localStorage` derrière deux fonctions `lire` et `ecrire` rend le code testable et prépare un éventuel passage à IndexedDB. Des outils comme MSW, qui interceptent les requêtes au niveau du réseau, offrent une autre stratégie, complémentaire : ils remplacent l'extérieur sans exiger de port explicite.

Les composants eux-mêmes sont des adaptateurs primaires : ils traduisent des clics et des saisies en appels à la logique de l'écran. Garder cette logique dans des hooks ou des fonctions qui ne connaissent ni le DOM ni la bibliothèque de composants permet de la tester sans rendu.

## Pièges courants

Le piège le plus fréquent est l'**interface miroir** : une interface qui reproduit fidèlement l'API du fournisseur, avec ses noms et ses types. Elle donne l'illusion du découplage, mais changer de fournisseur obligerait quand même à modifier le métier. Le test simple consiste à imaginer un second fournisseur : si l'interface ne pourrait pas être implémentée raisonnablement avec lui, elle est trop liée au premier.

Le piège inverse est le **plus petit dénominateur commun** : une abstraction si générique qu'elle interdit d'utiliser les capacités utiles de la technologie choisie, comme une interface de stockage qui ne permet pas les requêtes efficaces dont l'application a besoin. Une abstraction doit refléter le besoin réel, y compris ses exigences de performance.

Les **abstractions qui fuient** sont un troisième écueil : l'interface cache le prestataire, mais ses exceptions, ses délais ou ses particularités transactionnelles remontent quand même jusqu'au métier. L'adaptateur doit traduire les erreurs techniques en résultats ou exceptions du domaine, et gérer lui-même les nouveaux essais et délais d'attente (chapitre 43). Les transactions méritent une attention particulière : la frontière transactionnelle se place en général au niveau du cas d'utilisation, et un appel au prestataire de paiement n'en fait pas partie.

Enfin, inverser toutes les dépendances par principe est un excès. Une interface pour chaque classe, y compris pour des utilitaires stables comme le calcul de dates, ajoute des fichiers sans rien protéger. On inverse les dépendances aux frontières qui comptent : là où se trouvent les technologies susceptibles de changer, les systèmes externes, et tout ce qui rend les tests lents ou instables.

<aside class="retenir">

Sans précaution, les dépendances suivent le flux d'exécution et le métier finit par dépendre de détails techniques. L'inversion des dépendances introduit une interface qui retourne la flèche dans le code source sans changer le sens des appels. Cette interface doit appartenir au consommateur : définie dans le module métier, dans son vocabulaire et avec ses types, aussi petite que le besoin. Les ports et adaptateurs généralisent l'idée : des ports primaires pour les cas d'utilisation, appelés par des adaptateurs comme un contrôleur ou un consommateur, et des ports secondaires pour les besoins, implémentés par des adaptateurs comme un dépôt ou un client HTTP. La racine de composition assemble le tout. Le métier se teste avec des faux, les adaptateurs contre la vraie technologie, et l'on se méfie des interfaces miroirs, des abstractions qui fuient et de l'inversion systématique.

</aside>
