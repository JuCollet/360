---
number: 53
title: "CQRS"
goal: "Séparer lecture et écriture : pourquoi, quand, et quand surtout pas."
part: "V"
---

CQRS (Command Query Responsibility Segregation), la séparation des responsabilités entre commandes et requêtes, est souvent présenté avec un schéma impressionnant : une base d'écriture, un bus d'événements, plusieurs bases de lecture, des projections. Cette image a valu au motif une réputation de complexité, et beaucoup d'équipes l'ont adopté pour de mauvaises raisons ou rejeté pour de mauvaises raisons. L'idée de départ est pourtant modeste : les opérations qui modifient l'état et celles qui le lisent ont des besoins différents, et il est souvent plus simple de leur donner des modèles différents que de forcer un modèle unique à tout faire. Ce chapitre présente cette idée, ses niveaux d'application, du plus léger au plus lourd, les conséquences de la cohérence à terme sur l'expérience utilisateur, et surtout les situations où le CQRS est une mauvaise idée. Il prolonge le chapitre 52, où les projections de l'event sourcing en donnaient un premier aperçu.

## Du principe CQS au motif CQRS

Le point de départ est un principe de programmation plus ancien, la **séparation commande et requête** (CQS, Command Query Separation) : une méthode doit soit modifier l'état et ne rien renvoyer, soit renvoyer une information sans rien modifier, mais pas les deux. Une fonction `getSolde()` qui incrémente discrètement un compteur de consultations viole ce principe et surprend celui qui l'appelle. Le respect de CQS rend le code prévisible : on peut appeler une requête autant de fois qu'on le souhaite sans effet de bord.

Le CQRS applique cette idée à l'échelle d'un composant ou d'un contexte : au lieu de séparer les méthodes, on sépare les **modèles**. Le côté écriture reçoit des commandes, applique les règles métier et modifie l'état. Le côté lecture répond aux requêtes, avec des structures pensées pour l'affichage. Les deux côtés peuvent partager la même base de données ou non : c'est une décision distincte, qui définit les niveaux présentés plus loin.

## Pourquoi lecture et écriture divergent

Dans une application de gestion, les besoins des deux côtés sont asymétriques. L'écriture se concentre sur la cohérence : charger un agrégat au sens du chapitre 51, vérifier ses invariants, enregistrer une modification, souvent sur un seul objet à la fois. La lecture se concentre sur la présentation : un tableau de bord qui combine des commandes, des clients, des statistiques et des statuts, avec filtres, tris, pagination et recherche plein texte. Les volumes diffèrent aussi : il est courant qu'une application lise cent fois plus qu'elle n'écrit.

Un modèle unique, pensé pour l'écriture, sert mal la lecture. On charge des agrégats complets, avec leurs collections, pour n'afficher que trois champs. On enchaîne les requêtes N+1 vues dans la partie consacrée aux bases de données. On ajoute aux entités des champs calculés, des relations inverses et des annotations de sérialisation qui n'ont rien à voir avec les règles métier. À l'inverse, un modèle pensé pour l'affichage, aplati et dénormalisé, est incapable de protéger les invariants. Le CQRS accepte simplement que ces deux usages aient deux modèles.

## Niveau 1 : séparer les modèles dans le code

Le niveau le plus simple, et de loin le plus utile, ne demande aucune infrastructure supplémentaire. La base reste unique et la cohérence immédiate. Les commandes passent par le domaine : un cas d'utilisation charge l'agrégat, appelle sa méthode métier et l'enregistre, comme au chapitre 50. Les requêtes, elles, contournent le domaine : elles lisent directement la base avec du SQL ou une projection de l'ORM, et renvoient des objets de lecture taillés pour l'écran.

```java
// Côté écriture : passe par l'agrégat et ses règles
public void validerCommande(CommandeId id) {
    Commande commande = commandes.trouver(id).orElseThrow();
    commande.valider();
    commandes.enregistrer(commande);
}

// Côté lecture : requête directe vers un objet d'affichage
public record LigneTableauCommandes(String numero, String client,
                                    BigDecimal total, String statut) { }

public List<LigneTableauCommandes> commandesRecentes(int limite) {
    return jdbc.query("""
        SELECT c.numero, cl.nom, c.total, c.statut
        FROM commande c JOIN client cl ON cl.id = c.client_id
        ORDER BY c.date_creation DESC LIMIT ?""",
        (rs, i) -> new LigneTableauCommandes(rs.getString(1), rs.getString(2),
                                             rs.getBigDecimal(3), rs.getString(4)),
        limite);
}
```

Ce niveau supprime la plupart des frictions : les entités redeviennent des objets métier, les écrans obtiennent exactement les données dont ils ont besoin en une requête, et chaque côté évolue à son rythme. Beaucoup d'applications n'ont jamais besoin d'aller plus loin. On peut même ne l'appliquer qu'aux écrans complexes, et garder des lectures par l'ORM ailleurs.

## Niveau 2 : des modèles de lecture dans la même base

Quand les requêtes de lecture deviennent coûteuses (agrégations sur de gros volumes, jointures nombreuses, calculs répétés à chaque affichage), on peut préparer les données de lecture à l'avance, toujours dans la même base. Une **vue matérialisée** stocke le résultat d'une requête et se rafraîchit périodiquement ; une **table de lecture** dénormalisée est mise à jour à chaque écriture, dans la même transaction, ce qui garde une cohérence immédiate.

```sql
CREATE MATERIALIZED VIEW synthese_client AS
SELECT cl.id, cl.nom, count(c.id) AS nb_commandes,
       coalesce(sum(c.total), 0) AS chiffre_affaires,
       max(c.date_creation) AS derniere_commande
FROM client cl LEFT JOIN commande c ON c.client_id = cl.id
GROUP BY cl.id, cl.nom;

REFRESH MATERIALIZED VIEW CONCURRENTLY synthese_client;
```

Le compromis porte sur la fraîcheur : une vue rafraîchie toutes les cinq minutes affiche des chiffres légèrement en retard, ce qui convient très bien à un tableau de bord et pas du tout à un solde de compte. La table mise à jour dans la transaction est toujours exacte, mais chaque écriture coûte un peu plus cher et le code d'écriture doit connaître les modèles de lecture.

## Niveau 3 : des bases séparées

Au niveau le plus complet, le côté lecture dispose de ses propres stockages, choisis pour chaque usage : un moteur de recherche pour la recherche plein texte, un magasin clé-valeur pour les pages les plus consultées, une base orientée documents pour des vues composites. Ils sont alimentés de façon asynchrone par les événements publiés côté écriture, avec le motif outbox du chapitre 42, ou par les événements du journal quand on pratique l'event sourcing du chapitre 52. Chaque modèle de lecture est une **projection** qu'on peut reconstruire en rejouant les événements.

Ce niveau apporte une grande liberté : chaque lecture a son stockage optimal, la charge de lecture se répartit indépendamment de l'écriture, et l'on peut ajouter une nouvelle vue sans toucher au côté écriture. Il apporte aussi tous les coûts d'un système distribué : synchronisation à surveiller, projections en retard ou en échec, consommateurs idempotents au sens du chapitre 43, reconstruction à prévoir, et surtout une cohérence à terme visible des utilisateurs.

## Écrire une projection fiable

Une projection asynchrone est un consommateur d'événements comme les autres, et elle hérite de toutes leurs difficultés. Elle reçoit des doublons, puisque la livraison est au moins une fois : elle doit donc être idempotente, soit en enregistrant les identifiants déjà traités, soit en mémorisant la position du dernier événement appliqué et en ignorant tout ce qui est antérieur. Elle doit enregistrer cette position dans la même transaction que la mise à jour du modèle de lecture, faute de quoi un redémarrage au mauvais moment rejoue ou saute des événements. Elle doit aussi tolérer un événement qu'elle ne sait pas traiter, par exemple en l'écartant dans une file de messages morts plutôt qu'en bloquant tout le flux.

```java
@Transactional
public void surCommandeValidee(CommandeValidee e, long position) {
    if (position <= positions.derniere("tableau_commandes")) return; // déjà appliqué
    jdbc.update("""
        UPDATE tableau_commandes SET statut = 'VALIDEE', valide_le = ?
        WHERE commande_id = ?""", e.dateEvenement(), e.commandeId());
    positions.enregistrer("tableau_commandes", position);
}
```

Deux pratiques complètent ce schéma. Mesurer le **retard** de chaque projection, c'est-à-dire l'écart entre le dernier événement publié et le dernier appliqué, et alerter quand il dépasse un seuil. Et prévoir la **reconstruction** : construire une nouvelle version de la projection à côté de l'ancienne, la laisser rattraper l'historique, puis basculer les lectures, plutôt que de vider la table en production.

## Vivre avec le décalage

Dès que la lecture est alimentée de façon asynchrone, un problème classique apparaît : l'utilisateur modifie son adresse, revient à la liste, et voit l'ancienne adresse. Cette garantie manquante porte un nom, la **lecture de ses propres écritures** (read your writes), que la partie consacrée aux systèmes distribués replacera parmi les modèles de cohérence. Plusieurs techniques la rétablissent pour l'utilisateur concerné. La commande peut renvoyer les données modifiées, que l'interface affiche directement. Elle peut renvoyer un numéro de version, et la requête suivante attend que la projection ait atteint cette version, ou lit exceptionnellement le côté écriture. L'interface peut appliquer une mise à jour optimiste, en affichant la modification avant même la confirmation. Enfin, pour certaines lectures critiques, on lit simplement le modèle d'écriture.

Le décalage est aussi une question de conception de l'interface. Une page qui affiche « Votre demande a été enregistrée, elle apparaîtra dans quelques instants » est souvent acceptable, à condition d'être explicite. Ce qui ne l'est pas, c'est un décalage silencieux qui fait croire à l'utilisateur que son action a échoué et l'incite à recommencer.

## Commandes, requêtes et conception des API

Le CQRS influence la forme des API. Les commandes expriment une intention métier (`validerCommande`, `suspendreSouscription`) plutôt qu'une modification générique de champs, ce qui rejoint les interfaces orientées tâches : au lieu d'un formulaire d'édition qui renvoie tout l'objet, l'écran propose des actions nommées. Une commande renvoie peu de chose : un accusé de réception, un identifiant, une version, éventuellement le résultat utile à l'écran. Les requêtes, elles, sont libres de toute règle métier et peuvent être mises en cache sans risque, avec les techniques du chapitre 44. En HTTP, la correspondance est naturelle : `GET` pour les requêtes, `POST` sur des ressources d'action pour les commandes. GraphQL, vu au chapitre 38, l'exprime même dans sa syntaxe, avec ses `query` et ses `mutation`.

## Quand surtout pas

Le CQRS complet n'est pas une architecture de premier niveau à appliquer à toute une application. Il se décide par contexte délimité, voire par écran. Il est contre-indiqué quand le domaine est essentiellement CRUD, avec des écrans qui affichent ce qu'ils ont saisi : deux modèles pour la même structure doublent le travail sans rien apporter. Il l'est aussi quand l'équipe est petite et ne peut pas absorber l'exploitation de projections asynchrones, ou quand les utilisateurs exigent de voir immédiatement et partout l'effet de leurs actions. Les signes d'un CQRS excessif sont reconnaissables : des modèles de lecture identiques aux modèles d'écriture, des projections qui recopient une table, des incidents dus à des projections bloquées sur des écrans qui n'en avaient pas besoin.

À l'inverse, le niveau 1 est presque toujours bénéfique, et le niveau 2 résout la majorité des problèmes de performance de lecture. Le niveau 3 se justifie pour les lectures très volumineuses, très variées ou très différentes de l'écriture : recherche plein texte, tableaux de bord sur des millions de lignes, vues composées de plusieurs contextes.

## Côté frontend

Le frontend a adopté cette séparation sans la nommer. TanStack Query distingue les `useQuery`, qui lisent, se mettent en cache et se dédupliquent, des `useMutation`, qui modifient et ne sont jamais mises en cache. L'invalidation des requêtes après une mutation est exactement la synchronisation du modèle de lecture, et la mise à jour optimiste avec retour en arrière en cas d'erreur est la technique de lecture de ses propres écritures décrite plus haut. Les sélecteurs d'un store jouent aussi le rôle de modèles de lecture : l'état est stocké sous une forme normalisée pour faciliter les mises à jour, et chaque composant lit une vue dérivée adaptée à son affichage.

<aside class="key-takeaways">

Le CQRS sépare le modèle qui modifie l'état (commandes, règles métier, agrégats) du modèle qui le lit (requêtes, objets taillés pour l'affichage), parce que leurs besoins divergent. Il s'applique par niveaux : modèles séparés dans le code sur une base unique (presque toujours utile), modèles de lecture préparés dans la même base (vues matérialisées, tables dénormalisées), puis bases de lecture séparées alimentées par des événements (liberté maximale, cohérence à terme et coûts d'exploitation). Le décalage se gère en renvoyant le résultat de la commande, en attendant une version ou par mise à jour optimiste. On le décide par contexte, et on l'évite pour les domaines CRUD et les équipes qui ne peuvent pas en assumer l'exploitation.

</aside>
