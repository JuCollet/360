---
numero: 52
titre: "Architecture événementielle et event sourcing"
objectif: "Comprendre les systèmes pilotés par événements et ce qu'ils coûtent."
partie: "V"
---

« Architecture événementielle » est l'une des expressions les plus floues du vocabulaire de l'architecture. Elle désigne tour à tour un service qui prévient les autres qu'il s'est passé quelque chose, un système où chaque service garde une copie locale des données des autres, une base dont la source de vérité est une suite d'événements, ou encore une séparation entre lecture et écriture. Ces approches partagent la notion d'événement, mais leurs coûts et leurs bénéfices sont très différents. Le chapitre 42 a posé les fondations techniques : files et brokers, garanties au moins une fois, motif outbox, distinction entre commande et événement, registre de schémas. Le chapitre 43 a traité l'idempotence côté consommateur, et le chapitre 51 a présenté les événements du domaine. Ce chapitre s'intéresse à ce qu'on construit avec ces briques : les styles d'architecture pilotés par les événements, et l'event sourcing, qui pousse l'idée jusqu'à faire du journal des événements la base de données elle-même.

## Quatre idées sous un même nom

Il est utile de distinguer quatre usages, que l'on confond souvent. La **notification d'événement** : un service annonce qu'un fait s'est produit, avec peu de données, et les intéressés réagissent. Le **transfert d'état porté par l'événement** : l'événement contient toutes les données utiles, si bien que les consommateurs peuvent tenir leur propre copie sans rappeler l'émetteur. L'**event sourcing** : l'état d'un objet n'est plus stocké, il est reconstruit à partir de la suite de ses événements. Enfin, la séparation entre modèle d'écriture et modèle de lecture, le CQRS, souvent associée à l'event sourcing mais indépendante de lui, fait l'objet du chapitre 53.

Une équipe peut adopter la première idée sans jamais toucher aux autres. Beaucoup de déceptions viennent d'un projet qui voulait « passer à l'événementiel » pour découpler deux services et s'est retrouvé avec un event sourcing complet, beaucoup plus exigeant.

## La notification d'événement

Dans sa forme la plus simple, l'émetteur publie un événement mince : `CommandeValidee` avec l'identifiant de la commande et quelques informations. Les consommateurs qui ont besoin de détails rappellent l'API de l'émetteur. Le bénéfice principal est l'**inversion du couplage** : le service des commandes n'a plus besoin de connaître le service de facturation, celui des notifications ou celui de la fidélité. Il annonce un fait, et chacun s'y abonne. Ajouter un nouveau consommateur ne demande aucune modification de l'émetteur, ce qui respecte le principe ouvert et fermé du chapitre 48 à l'échelle d'un système.

Ce découplage a un prix. Le flux d'un processus n'est plus lisible en un seul endroit : pour savoir ce qui se passe quand une commande est validée, il faut chercher tous les abonnés. Le couplage n'a pas disparu, il est devenu implicite : si l'émetteur renomme un champ ou cesse de publier un événement, des consommateurs inconnus cassent. Enfin, les rappels vers l'émetteur réintroduisent un couplage temporel, au sens du chapitre 47 : si l'émetteur est indisponible, le consommateur ne peut pas traiter l'événement.

## Le transfert d'état porté par l'événement

La variante plus riche consiste à mettre dans l'événement toutes les données dont les consommateurs ont besoin : l'adresse de livraison, les lignes, les montants. Le service d'expédition garde alors sa propre copie des informations utiles, mise à jour au fil des événements, et n'appelle plus jamais le service des commandes. Chaque service devient **autonome** : il continue de fonctionner quand les autres sont en panne, et répond à ses requêtes avec ses propres données, sans appel réseau.

En échange, les données sont dupliquées, et chaque copie est en **cohérence à terme** : pendant quelques secondes, ou davantage en cas d'incident, le service d'expédition peut connaître une ancienne adresse. Il faut aussi prévoir comment initialiser une nouvelle copie, par exemple en rejouant l'historique d'un journal persistant comme Kafka, présenté dans la partie consacrée aux systèmes distribués, ou en important un état initial. Ce style convient bien aux données qui changent peu et sont lues souvent, comme un catalogue ou un référentiel de clients.

## Chorégraphie et orchestration

Quand un processus métier traverse plusieurs services, deux façons de le coordonner s'opposent. Dans la **chorégraphie**, il n'y a pas de chef : chaque service réagit aux événements des autres et publie les siens. La commande est validée, le paiement réagit et publie `PaiementAccepte`, le stock réagit et publie `StockReserve`, l'expédition réagit à son tour. C'est très découplé, mais le processus n'existe nulle part en tant que tel, et il devient difficile de répondre à une question simple : « où en est cette commande, et pourquoi est-elle bloquée ? ».

Dans l'**orchestration**, un composant dédié pilote le processus : il envoie des commandes à chaque service, attend leurs réponses et décide de l'étape suivante, y compris des compensations en cas d'échec. Le processus est explicite, observable et testable, au prix d'un composant central qui connaît tous les participants. On retrouve la saga avec compensation du chapitre 46. En pratique, la chorégraphie convient aux réactions simples et indépendantes (envoyer un courriel, mettre à jour une statistique), et l'orchestration aux processus métier à plusieurs étapes avec des règles d'échec.

## Concevoir de bons événements

Un événement est un contrat public, souvent plus durable que le code qui l'émet. Quelques conventions évitent les difficultés. Un événement se nomme au **passé**, dans le langage du métier : `SouscriptionResiliee`, et non `ResilierSouscription`, qui serait une commande, ni `SouscriptionModifiee`, trop vague pour qu'un consommateur sache quoi en faire. Il porte une enveloppe standard : un identifiant unique pour l'idempotence du chapitre 43, un type, une version de schéma, la date de l'événement, l'identifiant de l'objet concerné, et un identifiant de corrélation pour suivre un processus de bout en bout.

```json
{
  "id": "4f1c2a9e-0b7d-4c55-9a3e-2d8e6f1b7c10",
  "type": "SouscriptionResiliee",
  "version": 2,
  "dateEvenement": "2026-03-14T09:12:44Z",
  "souscriptionId": "SUB-20431",
  "correlationId": "c-88213",
  "donnees": { "motif": "DEMENAGEMENT", "dateEffet": "2026-04-01" }
}
```

Il faut aussi distinguer les **événements internes** d'un contexte, qui peuvent changer librement, des **événements d'intégration** publiés vers les autres contextes, qui forment un langage publié au sens du chapitre 51 et évoluent avec la même prudence qu'une API : ajouts compatibles, versions explicites, registre de schémas. Enfin, l'ordre n'est garanti que dans un périmètre limité : en publiant les événements d'un même objet avec la même clé de partition, on garantit leur ordre pour cet objet, mais pas entre objets différents.

## L'event sourcing

L'event sourcing change la nature du stockage. Dans une base classique, on enregistre l'état courant : la souscription est « résiliée », et l'historique est perdu sauf si l'on a prévu une table d'audit. Avec l'event sourcing, on enregistre uniquement les événements, dans un **magasin d'événements** (event store) en ajout seul : souscription créée, option ajoutée, souscription suspendue, souscription résiliée. L'état courant n'est jamais stocké comme source de vérité ; il est recalculé en appliquant les événements dans l'ordre.

```java
public class Souscription {
    private StatutSouscription statut;
    private final List<Option> options = new ArrayList<>();

    public static Souscription depuis(List<EvenementSouscription> historique) {
        Souscription s = new Souscription();
        historique.forEach(s::appliquer);           // rejoue l'histoire
        return s;
    }

    public SouscriptionResiliee resilier(LocalDate dateEffet) {
        if (statut == StatutSouscription.RESILIEE) throw new DejaResiliee();
        SouscriptionResiliee e = new SouscriptionResiliee(dateEffet);
        appliquer(e);                               // décision puis événement
        return e;                                   // à ajouter au magasin
    }

    private void appliquer(EvenementSouscription e) {
        switch (e) {
            case SouscriptionCreee c -> statut = StatutSouscription.ACTIVE;
            case OptionAjoutee o -> options.add(o.option());
            case SouscriptionResiliee r -> statut = StatutSouscription.RESILIEE;
            default -> { }
        }
    }
}
```

Le schéma est toujours le même : la méthode métier vérifie les règles sur l'état courant, produit un ou plusieurs événements, et l'état évolue uniquement en appliquant ces événements. La sauvegarde ajoute les nouveaux événements au flux de l'agrégat, avec un contrôle de concurrence optimiste : l'écriture précise la version attendue du flux et échoue si un autre processus a ajouté un événement entre-temps.

## Projections, instantanés et relecture

Reconstruire un état à chaque lecture serait coûteux, et impossible pour des requêtes qui portent sur de nombreux objets (« toutes les souscriptions suspendues de plus de trente jours »). On construit donc des **projections** : des modèles de lecture alimentés par les événements, stockés dans une base adaptée à la requête, qu'on peut supprimer et reconstruire à volonté en rejouant le journal. C'est le lien naturel avec le CQRS du chapitre 53. Pour les agrégats aux historiques longs, un **instantané** (snapshot) enregistre périodiquement l'état calculé, et la reconstruction repart de ce point au lieu du premier événement.

Les bénéfices sont réels. L'historique complet est conservé, ce qui fournit un audit fidèle par construction, précieux en finance, en assurance ou dans les domaines réglementés. On peut répondre après coup à des questions qu'on n'avait pas prévues, en construisant une nouvelle projection sur l'historique existant. On peut reconstituer l'état d'un objet à une date passée pour comprendre un incident. Et les événements, déjà présents, alimentent naturellement les autres contextes.

## Ce que coûte l'event sourcing

Les difficultés sont à la hauteur. L'**évolution des événements** est la première : les événements enregistrés il y a trois ans ne peuvent pas être modifiés, et le code doit continuer à les comprendre. On ajoute des versions, et l'on écrit des fonctions de mise à niveau (upcasting) qui transforment un ancien événement en sa forme actuelle à la lecture. Le **droit à l'effacement** entre en conflit avec un journal immuable : on évite d'y stocker des données personnelles en clair, ou l'on chiffre chaque flux avec une clé propre à la personne qu'il suffit de détruire, une technique appelée effacement cryptographique. Les **projections** sont en cohérence à terme, ce qui oblige à gérer le cas où l'utilisateur ne voit pas immédiatement sa propre modification. La reconstruction d'une projection sur des millions d'événements prend du temps et doit être prévue dans les opérations. Enfin, le **modèle mental** est inhabituel pour la plupart des développeurs, et une erreur de conception des événements coûte cher, car elle reste gravée dans le journal.

## Quand l'utiliser

La notification et le transfert d'état sont des outils courants pour découpler des contextes, à condition d'accepter la cohérence à terme et d'investir dans l'observabilité. L'event sourcing est un choix bien plus lourd, à réserver aux agrégats dont l'historique a une valeur métier en soi (comptes, contrats, mouvements de stock, dossiers réglementés) ou dont les règles s'expriment naturellement en événements. On peut l'appliquer à un seul contexte, voire à un seul agrégat, et garder une persistance classique ailleurs. L'appliquer à toute une application par principe est une erreur fréquente, qui transforme chaque écran CRUD en chaîne d'événements, de projections et de versions.

## Côté frontend

Le frontend pratique ces idées depuis longtemps. Les événements du DOM sont des notifications : un bouton annonce un clic sans savoir qui écoute. Le motif réducteur de Redux ou de `useReducer` est de l'event sourcing en miniature : les actions décrivent ce qui s'est passé, le réducteur les applique une à une à l'état, et les outils de développement rejouent l'historique pour revenir à n'importe quel instant. Les mêmes règles s'y appliquent : nommer les actions comme des faits (`articleAjouteAuPanier`) plutôt que comme des affectations (`setPanier`), garder le réducteur pur, et dériver les vues par des sélecteurs, qui jouent le rôle de projections.

<aside class="retenir">

L'expression « architecture événementielle » recouvre la notification d'événement (découplage, mais flux implicite), le transfert d'état porté par l'événement (services autonomes avec copies locales en cohérence à terme), l'event sourcing et le CQRS. Pour les processus à plusieurs étapes, l'orchestration rend le flux explicite là où la chorégraphie le disperse. Un événement est un contrat : nommé au passé, avec une enveloppe (identifiant, type, version, corrélation) et une évolution prudente. L'event sourcing stocke la suite des événements comme source de vérité, reconstruit l'état en les rejouant et alimente des projections ; il apporte audit et historique au prix d'événements immuables à faire évoluer, de difficultés d'effacement et d'une complexité réelle. On le réserve aux agrégats dont l'historique a une valeur métier.

</aside>
