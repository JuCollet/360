---
number: 19
title: "Modélisation et normalisation"
goal: "Concevoir un schéma propre et savoir quand dénormaliser."
part: "II"
---

Un schéma de base de données dure beaucoup plus longtemps que le code qui l'utilise. Les interfaces sont réécrites, les frameworks changent, les équipes se renouvellent, mais les tables et leurs relations restent, avec des années de données dedans. Un bon schéma rend les requêtes simples et les incohérences impossibles ; un mauvais schéma se paie en bugs, en scripts de correction et en contournements pendant toute la vie de l'application. Ce chapitre rassemble les principes qui guident la conception : identifier les entités et leurs relations, choisir les clés, normaliser, puis dénormaliser à bon escient.

## Entités, attributs, relations

Modéliser, c'est d'abord identifier les **entités** du domaine (client, commande, produit), leurs **attributs** (nom, date, prix) et les **relations** entre elles. Un bon point de départ consiste à écouter le vocabulaire du métier : les noms deviennent souvent des entités, les adjectifs et les mesures des attributs, et les verbes des relations. « Un client passe des commandes qui contiennent des produits » donne déjà trois tables et deux relations.

Les relations ont une **cardinalité** :

- **un à un** : un utilisateur a un profil. Souvent une seule table suffit, sauf si une partie des données est optionnelle, volumineuse, sensible ou rarement lue, auquel cas une table séparée partageant la même clé reste légitime ;
- **un à plusieurs** : un client passe plusieurs commandes. On place une **clé étrangère** du côté « plusieurs » : la table `commandes` contient `client_id` ;
- **plusieurs à plusieurs** : une commande contient plusieurs produits, un produit figure dans plusieurs commandes. Il faut une **table d'association**, ici `lignes_commande (commande_id, produit_id, quantite, prix_unitaire)`.

La table d'association porte souvent des informations propres à la relation : la quantité et le prix au moment de l'achat n'appartiennent ni à la commande ni au produit, mais à leur rencontre. Quand une table d'association accumule ainsi des attributs et des règles, c'est souvent le signe qu'elle représente en réalité une entité à part entière du domaine, avec son propre nom métier : une inscription, une affectation, une ligne de commande.

```sql
CREATE TABLE lignes_commande (
  commande_id  bigint  NOT NULL REFERENCES commandes(id) ON DELETE CASCADE,
  produit_id   bigint  NOT NULL REFERENCES produits(id),
  quantite     integer NOT NULL CHECK (quantite > 0),
  prix_unitaire numeric(10,2) NOT NULL,
  PRIMARY KEY (commande_id, produit_id)
);
```

## Les clés

Chaque table a une **clé primaire** qui identifie chaque ligne de façon unique et stable. Deux écoles s'opposent :

- la **clé naturelle**, issue du domaine : numéro de TVA, code ISBN, adresse e-mail ;
- la **clé de substitution** (surrogate key), sans signification : un entier auto-incrémenté ou un UUID.

En pratique, on choisit presque toujours une clé de substitution, parce que les clés naturelles changent plus souvent qu'on ne le croit : un utilisateur change d'adresse e-mail, une norme de numérotation évolue, un identifiant réputé unique ne l'est finalement pas. Or une clé primaire est recopiée dans toutes les clés étrangères qui la référencent : la modifier oblige à mettre à jour toutes les tables liées. On garde quand même une **contrainte d'unicité** sur la clé naturelle, pour empêcher les doublons métier. Les tables d'association, elles, utilisent volontiers une clé composée des deux clés étrangères, comme dans l'exemple ci-dessus, ce qui interdit naturellement de lier deux fois les mêmes éléments.

Entre entier et UUID : l'entier est compact, ordonné et lisible, mais il révèle le volume (une commande n° 1042 indique la taille de l'activité), il est devinable, et il impose de passer par la base pour l'obtenir. L'UUID peut être généré n'importe où, y compris côté client avant même l'envoi au serveur, ce qui simplifie les créations hors ligne et les fusions de données. Mais un UUID aléatoire (version 4) disperse les insertions dans tout l'index B-tree décrit au chapitre 13, ce qui fragmente les pages et dégrade le cache. Les **UUID v7**, qui commencent par un horodatage, combinent les deux avantages : générés partout, mais insérés à peu près dans l'ordre.

La **clé étrangère** garantit qu'une commande ne référence pas un client inexistant. Elle précise aussi ce qui arrive à la suppression : refuser (`RESTRICT`), supprimer en cascade (`CASCADE`) ou mettre à `NULL`. Ce choix est une décision métier, pas un détail technique : supprimer un client doit-il effacer ses factures, être interdit tant qu'il en possède, ou les conserver sans client associé ? Les clés étrangères ont un coût modeste à l'écriture et des avantages durables ; les retirer « pour la performance » est rarement justifié. Il faut en revanche penser à indexer la colonne de clé étrangère, que la plupart des bases n'indexent pas automatiquement, faute de quoi chaque suppression côté parent parcourt toute la table enfant.

## La normalisation : chaque fait à un seul endroit

La **normalisation** vise une règle simple : **chaque fait doit être enregistré une seule fois**. Quand une information est dupliquée, ses copies finissent par diverger, et l'on ne sait plus laquelle croire. C'est le même principe que la « source unique de vérité » en React : on ne stocke pas dans l'état d'un composant ce qui peut être dérivé d'un autre état, sous peine de devoir synchroniser les deux à la main.

Les formes normales formalisent cette règle par étapes :

- **première forme normale (1NF)** : chaque cellule contient une seule valeur atomique, et il n'y a pas de groupes répétés. Pas de colonne `telephones` contenant plusieurs numéros séparés par des virgules, pas de colonnes `produit1`, `produit2`, `produit3`. Une liste de valeurs devient une table liée ;
- **deuxième forme normale (2NF)** : dans une table à clé composée, chaque attribut dépend de la clé entière. Dans `lignes_commande (commande_id, produit_id, ...)`, le nom du produit dépend seulement de `produit_id` : il appartient à la table `produits` ;
- **troisième forme normale (3NF)** : aucun attribut ne dépend d'un autre attribut non clé. Si `commandes` contient `client_id` et `client_ville`, la ville dépend du client, pas de la commande : elle doit vivre dans `clients`.

Le résumé traditionnel : chaque attribut dépend « de la clé, de toute la clé, et de rien d'autre que la clé ». Il existe des formes plus strictes, comme la forme normale de Boyce-Codd (BCNF), qui traite certains cas où plusieurs clés candidates se chevauchent, et des formes au-delà, qui concernent des dépendances plus rares. En pratique, viser la troisième forme normale couvre l'essentiel ; les formes suivantes servent surtout à comprendre pourquoi un schéma étrange se comporte mal.

Le vocabulaire sous-jacent est celui des **dépendances fonctionnelles** : on dit que B dépend fonctionnellement de A quand connaître A suffit à connaître B. Le code postal détermine la commune, l'identifiant du produit détermine son nom. Normaliser revient à placer chaque attribut dans la table dont la clé le détermine.

## Ce que la normalisation évite

Un schéma non normalisé souffre de trois **anomalies** :

- **de mise à jour** : changer l'adresse d'un client oblige à modifier toutes ses commandes, et en oublier une crée une incohérence silencieuse ;
- **d'insertion** : impossible d'enregistrer un nouveau produit tant qu'il n'a pas été commandé, si les produits n'existent que dans les lignes de commande ;
- **de suppression** : supprimer la dernière commande d'un client fait disparaître ses coordonnées, alors qu'on voulait seulement retirer la commande.

Ces anomalies ne provoquent pas d'erreur immédiate : elles produisent des données fausses qui s'accumulent et ne se découvrent que plus tard, dans un rapport incohérent ou une facture erronée. C'est ce qui les rend coûteuses.

## Ce qu'il ne faut pas normaliser

Normaliser ne veut pas dire tout relier. Une erreur courante consiste à « corriger » une copie volontaire. Le prix d'un produit change ; le prix payé par un client à une date donnée, lui, ne doit jamais changer. Copier le prix dans la ligne de commande n'est pas une duplication, c'est **l'enregistrement d'un fait historique** différent : « ce client a payé 24,90 euros ce jour-là ». Même chose pour l'adresse de livraison d'une commande, qui ne doit pas changer si le client déménage ensuite, ou pour le taux de TVA appliqué à une facture.

La question à se poser est toujours la même : si la source change, la copie doit-elle changer aussi ? Si oui, c'est une duplication à éliminer. Si non, c'est un fait distinct, qui mérite sa propre colonne. Les données qui doivent garder la trace de leurs valeurs passées, comme un tarif ou un statut, peuvent aussi être modélisées explicitement avec des périodes de validité (colonnes `valide_du` et `valide_au`), ce qui permet de répondre à la question « quel était le prix au 1er mars ? ».

## Quelques structures récurrentes

Certaines formes reviennent dans presque tous les projets.

Les **hiérarchies** (catégories et sous-catégories, organigrammes, commentaires en fil) se modélisent le plus simplement par une **liste d'adjacence** : chaque ligne référence son parent dans la même table. Les requêtes récursives du SQL permettent ensuite de parcourir l'arbre :

```sql
WITH RECURSIVE arbre AS (
  SELECT id, nom, parent_id FROM categories WHERE id = 3
  UNION ALL
  SELECT c.id, c.nom, c.parent_id
  FROM categories c JOIN arbre a ON c.parent_id = a.id
)
SELECT * FROM arbre;
```

Pour des arbres très lus et rarement modifiés, on rencontre aussi le stockage du chemin complet (`/1/3/12/`), qui rend la recherche de descendants triviale au prix de mises à jour plus lourdes quand un nœud se déplace.

L'**héritage** pose une autre question : un paiement peut être par carte, par virement ou par bon d'achat, avec des attributs communs et des attributs propres. Trois options existent. Une **table unique** avec toutes les colonnes et un discriminant `type` est simple et rapide, mais laisse beaucoup de colonnes vides et affaiblit les contraintes. **Une table par type concret** évite les colonnes vides, mais complique les requêtes sur tous les paiements. **Une table commune plus une table par spécialisation**, liées par la même clé, est la plus propre mais demande des jointures. Le choix dépend des requêtes dominantes, et les ORM proposent généralement les trois stratégies.

Les **associations polymorphes**, où une colonne `cible_id` pointe tantôt vers un article, tantôt vers une photo selon une colonne `cible_type`, sont tentantes mais privent de clé étrangère : la base ne peut plus garantir que la cible existe. On leur préfère en général des colonnes de clé étrangère distinctes et nullables, avec une contrainte qui exige qu'exactement une soit remplie.

## Dénormaliser, en connaissance de cause

Un schéma très normalisé demande des jointures pour reconstituer une vue complète. La plupart du temps, une base bien indexée les fait très bien, et la crainte des jointures est souvent exagérée. Mais pour certaines lectures très fréquentes ou très lourdes, on choisit de **dénormaliser** : stocker une information dérivée pour éviter de la recalculer.

Exemples courants :

- un compteur `nb_commentaires` sur un article, plutôt qu'un `COUNT` à chaque affichage ;
- un total de commande stocké, plutôt que recalculé à partir des lignes ;
- une **vue matérialisée**, qui stocke le résultat d'une requête complexe et se rafraîchit périodiquement ;
- une table de reporting aplatie, alimentée à partir des tables transactionnelles, voire une base analytique séparée.

Toute dénormalisation crée une copie qu'il faut maintenir synchronisée, et il existe trois façons de le faire. Dans **la même transaction** que l'écriture source, ce qui garantit la cohérence mais alourdit chaque écriture et peut créer de la contention sur la ligne du compteur, comme l'a montré le chapitre 18. Par un **trigger**, qui garantit que la copie suit quel que soit le code qui écrit, au prix d'une logique moins visible. Ou par un **traitement asynchrone**, qui accepte un léger retard en échange d'écritures plus rapides.

```sql
CREATE MATERIALIZED VIEW ventes_par_mois AS
SELECT date_trunc('month', cree_le) AS mois, sum(total) AS montant
FROM commandes GROUP BY 1;

REFRESH MATERIALIZED VIEW CONCURRENTLY ventes_par_mois;
```

La bonne démarche est de **normaliser d'abord**, puis de dénormaliser des points précis quand une mesure en montre le besoin, avec un plan d'exécution à l'appui comme au chapitre 15. L'analogie frontend serait `useMemo` : on mémorise une valeur dérivée quand son calcul coûte, en acceptant de gérer son invalidation. Une valeur dénormalisée doit d'ailleurs pouvoir être recalculée à tout moment à partir de la source, ce qui fournit un moyen de vérifier et de réparer la copie.

## Quelques choix de modélisation récurrents

- **Les types** : utiliser le type exact. `date` pour une date, `timestamptz` pour un instant, `numeric` pour les montants et jamais un nombre à virgule flottante pour de l'argent, puisque 0,1 + 0,2 n'y vaut pas exactement 0,3. Ajouter des contraintes `NOT NULL` et `CHECK` plutôt que des colonnes texte fourre-tout : chaque contrainte est une règle que la base fera respecter à tout le code, présent et futur.
- **Les statuts** : une contrainte `CHECK (statut IN (...))` ou une table de référence, plutôt qu'un texte libre où cohabiteront un jour « Livré », « livre » et « LIVREE ». La table de référence est plus souple quand la liste évolue ou porte des libellés.
- **La suppression logique** : une colonne `supprime_le` plutôt qu'un `DELETE` réel garde l'historique et permet l'annulation, mais oblige à filtrer partout et complique les contraintes d'unicité. Un index partiel, limité aux lignes non supprimées, résout ce dernier point. Il faut aussi vérifier qu'elle reste compatible avec les obligations d'effacement des données personnelles.
- **Le JSON** : les bases relationnelles modernes stockent très bien du JSON (le type `jsonb` de PostgreSQL, indexable). C'est utile pour des attributs vraiment variables, comme des préférences, des métadonnées ou la charge utile brute reçue d'un service externe. Mais tout ce qu'on filtre, joint ou contraint régulièrement mérite une vraie colonne, avec son type et ses contraintes.
- **Les conventions de nommage** : noms cohérents (singulier ou pluriel, une seule langue), clés étrangères nommées d'après la table cible (`client_id`), horodatages de création et de modification sur les tables principales. Ces détails rendent le schéma lisible par quelqu'un qui le découvre.

<aside class="key-takeaways">

Chaque fait à un seul endroit : c'est le cœur de la normalisation, qui évite les anomalies de mise à jour, d'insertion et de suppression. On préfère une clé de substitution en gardant l'unicité de la clé naturelle, et l'on fait des clés étrangères et des contraintes les gardiennes des règles. Une copie d'un fait historique, comme le prix payé, n'est pas une duplication. On normalise d'abord et on dénormalise ensuite, ponctuellement, mesures à l'appui, en prévoyant comment la copie reste synchronisée.

</aside>
