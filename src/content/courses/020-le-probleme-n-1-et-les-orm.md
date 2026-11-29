---
number: 20
title: "Le problème N+1 et les ORM"
goal: "Comprendre ce que fait un ORM en coulisses et éviter ses pièges classiques."
part: "II"
---

Un **ORM** (Object-Relational Mapper) fait le lien entre les objets du code et les tables de la base : Hibernate et JPA en Java, Entity Framework en .NET, Prisma, TypeORM ou Drizzle en TypeScript, SQLAlchemy en Python, ActiveRecord en Ruby. Il permet d'écrire `client.getCommandes()` au lieu d'une requête SQL. C'est un gain de productivité réel, à condition de savoir quelles requêtes il génère, car c'est là que se cachent la plupart des problèmes de performance d'un backend. Ce chapitre décrit ce que fait un ORM en coulisses, son piège le plus célèbre, le problème N+1, et les autres erreurs classiques.

## Ce que fait un ORM

Un ORM rend plusieurs services :

- il **associe** chaque classe (ou modèle) à une table et chaque propriété à une colonne, y compris les relations, déclarées par des annotations ou un fichier de schéma ;
- il **génère le SQL** des opérations courantes : chercher par identifiant, insérer, mettre à jour, supprimer, filtrer selon des critères ;
- il **navigue dans les relations** : à partir d'un client, accéder à ses commandes comme à une simple propriété ;
- il **suit les modifications** : dans JPA, un objet chargé est surveillé, et ses changements sont écrits automatiquement à la fin de la transaction ;
- il gère souvent les **migrations** de schéma, sujet du chapitre 24.

Les ORM complets, comme Hibernate, reposent sur deux mécanismes à connaître. Le **contexte de persistance** (identity map) garantit qu'au sein d'une même unité de travail, une ligne donnée correspond à un seul objet en mémoire : charger deux fois le client 7 renvoie le même objet, sans seconde requête. L'**unité de travail** (unit of work) accumule les modifications des objets suivis et les envoie à la base en une fois, au moment de la validation ou d'un flush. C'est pratique, mais cela signifie que le moment où le SQL part réellement vers la base n'est pas celui où la ligne de code s'exécute.

D'autres outils, souvent plus récents, se contentent d'un rôle plus léger : construire des requêtes typées et transformer les lignes en objets, sans suivi des modifications. Prisma et Drizzle sont plutôt de cette famille. Le problème N+1, lui, guette les deux.

Il existe un décalage fondamental entre les deux mondes, souvent appelé impedance mismatch : le code pense en graphe d'objets que l'on parcourt, la base pense en ensembles de lignes que l'on joint et que l'on filtre. L'ORM masque ce décalage, et c'est précisément ce masquage qui peut coûter cher.

## Le problème N+1

Le piège le plus célèbre se produit avec le **chargement paresseux** (lazy loading), où les relations ne sont chargées qu'au moment où on y accède :

```java
List<Client> clients = clientRepository.findAll();   // 1 requête
for (Client c : clients) {
    System.out.println(c.getCommandes().size());     // 1 requête par client
}
```

Pour 100 clients, le code exécute **1 requête pour la liste, puis 100 requêtes** pour les commandes : N+1 requêtes au lieu d'une ou deux. Chaque requête est rapide, quelques millisecondes, mais l'ensemble additionne cent allers-retours réseau vers la base, cent analyses de requête, cent mises en forme de résultat. Avec une latence de deux millisecondes par aller-retour, la boucle coûte déjà 200 millisecondes de pure attente. Pire, le problème est invisible en développement avec dix lignes de test et une base locale, et éclate en production avec dix mille lignes et une base distante.

Le N+1 peut aussi s'imbriquer : pour chaque client, ses commandes ; pour chaque commande, ses lignes ; pour chaque ligne, son produit. Un écran apparemment simple peut alors déclencher des milliers de requêtes. Et il se cache souvent loin de la boucle visible : dans un sérialiseur JSON qui parcourt toutes les propriétés d'une entité, dans un template qui affiche `commande.client.nom` pour chaque ligne d'un tableau, ou dans une méthode utilitaire appelée depuis une boucle.

Côté frontend, c'est l'équivalent exact d'un composant de liste dont chaque élément lance son propre `useQuery` pour charger ses détails : une cascade de requêtes là où un seul appel suffirait. Le problème existe d'ailleurs aussi dans les API GraphQL, où chaque champ résolu peut déclencher sa requête. L'outil DataLoader y répond en collectant les demandes faites pendant un même tour de boucle d'événements, puis en les regroupant en une seule requête `WHERE id IN (...)`.

## Les solutions

Plusieurs techniques règlent le problème, selon les cas :

- **la jointure de chargement** (fetch join) : demander explicitement à l'ORM de charger la relation avec l'entité principale, en une seule requête. En JPQL : `SELECT c FROM Client c JOIN FETCH c.commandes`. Dans Prisma : `include: { commandes: true }`. Les graphes d'entités de JPA permettent de décrire la même chose par requête, sans modifier le mapping ;
- **le chargement par lots** : l'ORM charge les relations de tous les objets en une seconde requête, avec `WHERE client_id IN (1, 2, 3, ...)`. Deux requêtes au total, quelle que soit la taille de la liste. Hibernate le propose avec un réglage de taille de lot, et c'est la stratégie qu'utilisent Prisma et DataLoader ;
- **les projections** : quand on n'a besoin que de quelques champs, demander exactement ceux-là sous forme d'objet de transfert (DTO), plutôt que des entités complètes avec toutes leurs colonnes et relations. Une projection n'est pas suivie par le contexte de persistance, ce qui la rend aussi plus légère en mémoire ;
- **une requête SQL écrite à la main** pour les cas complexes, notamment les rapports et les agrégations. Tout ORM sérieux le permet, et il vaut mieux une requête SQL claire qu'une acrobatie dans le langage de requête de l'ORM.

```sql
-- Ce que produit un chargement par lots : deux requêtes au lieu de N+1
SELECT * FROM clients WHERE actif = true;
SELECT * FROM commandes WHERE client_id IN (1, 2, 3, 4, 5);
```

Attention avec la jointure de chargement sur plusieurs collections à la fois : joindre un client à ses commandes **et** à ses adresses produit le produit cartésien des deux listes. Pour 50 commandes et 3 adresses, 150 lignes reviennent pour un seul client, et l'ORM doit dédoublonner. Hibernate refuse même certaines de ces combinaisons. Pour plusieurs collections, le chargement par lots est souvent préférable : une requête par collection, sans multiplication.

Faut-il alors tout charger immédiatement (eager loading) par défaut ? Non : c'est déplacer le problème. Une relation chargée systématiquement l'est aussi dans les écrans qui n'en ont pas besoin. La bonne pratique consiste à garder les relations paresseuses dans le mapping et à décider, **requête par requête**, de ce qu'il faut charger. C'est la même logique qu'en GraphQL : le besoin de l'écran détermine les données demandées.

## Détecter le problème

Le N+1 ne se voit pas dans le code, il se voit dans les requêtes exécutées. D'où quelques réflexes :

- **activer le journal SQL** de l'ORM en développement et regarder ce qui part réellement vers la base. Une page qui fait défiler des dizaines de requêtes presque identiques se repère immédiatement ;
- **compter les requêtes par requête HTTP**, ce que permettent les outils de traçage (APM) : un appel d'API qui déclenche 200 requêtes SQL est un signal immédiat, tout comme un temps de réponse dominé par une multitude de petites requêtes ;
- regarder les **statistiques de la base** : une requête minuscule exécutée des millions de fois par jour en tête du classement trahit souvent une boucle ;
- écrire des **tests qui vérifient le nombre de requêtes** pour les endpoints critiques, afin qu'une régression soit détectée avant la production. Certains frameworks proposent des outils dédiés qui signalent automatiquement les N+1 pendant les tests.

## Les autres pièges des ORM

Le N+1 n'est pas le seul :

- **charger trop** : récupérer des entités complètes, avec leurs gros champs texte et leurs relations chargées immédiatement, alors qu'une liste n'affiche que trois colonnes ;
- **filtrer en mémoire** : charger tous les enregistrements puis filtrer dans le code (`findAll()` suivi d'un `filter`), au lieu de laisser la base filtrer avec un index. Le résultat est juste, mais le coût croît avec la table entière au lieu du résultat ;
- **paginer en mémoire** : même problème, pire encore, quand la pagination est combinée à une jointure de chargement de collection. La base ne peut pas appliquer `LIMIT` à des lignes multipliées par la jointure, et l'ORM charge tout pour découper ensuite, souvent avec un simple avertissement dans les journaux ;
- **les écritures implicites** : avec le suivi automatique des modifications, changer une propriété d'un objet chargé suffit à déclencher un `UPDATE` au commit, parfois sans qu'on l'ait voulu, par exemple en normalisant une valeur pour l'affichage ;
- **les transactions mal délimitées** : une relation paresseuse accédée hors transaction provoque une erreur (la célèbre `LazyInitializationException` de Hibernate). La fausse solution qui consiste à garder l'accès à la base ouvert jusqu'à la fin du rendu de la réponse, motif connu sous le nom d'open-in-view, fait disparaître l'erreur mais cache des requêtes partout, y compris pendant la sérialisation. À l'inverse, une transaction ouverte trop longtemps garde ses verrous et une connexion du pool ;
- **les insertions une par une** : sauver 10 000 objets en boucle produit 10 000 requêtes, alors que l'insertion par lots (batch insert), un `INSERT` multi-lignes ou un `COPY` en fait une poignée. Il en va de même des mises à jour et suppressions de masse, qui s'écrivent mieux en une seule instruction SQL qu'en chargeant chaque objet ;
- **les lectures puis écritures concurrentes** : le schéma « charger l'objet, modifier, sauvegarder » est exactement celui qui provoque les mises à jour perdues décrites au chapitre 17. Les opérations sensibles demandent une colonne de version ou un update atomique, comme l'a montré le chapitre 18.

## Garder la maîtrise du SQL généré

Quelques habitudes permettent de profiter de l'ORM sans subir ses effets cachés. Lire régulièrement le SQL produit pour les requêtes importantes, et le passer à `EXPLAIN` comme au chapitre 15 : une requête générée peut être correcte mais ne pas utiliser l'index attendu. Concevoir les méthodes d'accès aux données autour des besoins des écrans (« les commandes du client avec leurs lignes ») plutôt qu'en exposant des entités que chaque appelant parcourt librement. Et surveiller la taille du pool de connexions : un code qui multiplie les petites requêtes ou garde des transactions ouvertes l'épuise plus vite qu'il ne surcharge la base.

## ORM ou SQL ?

Le débat n'a pas de vainqueur universel. L'ORM est excellent pour les opérations courantes sur des entités : créer, lire, modifier une fiche, appliquer des règles métier sur un objet. Le SQL écrit à la main, ou un générateur de requêtes typé (query builder) comme jOOQ, Kysely ou Drizzle, est plus adapté aux requêtes analytiques, aux agrégations et aux traitements de masse, où la forme de la requête compte autant que son résultat. La plupart des projets matures utilisent les deux, chacun là où il est le plus clair.

Le point important n'est pas le choix de l'outil, mais la règle suivante : **savoir quel SQL est réellement exécuté**. Un ORM est une abstraction qui fuit : il fait gagner du temps tant qu'on comprend ce qu'il fait à la place du développeur, et en fait perdre beaucoup quand on le découvre en production.

<aside class="key-takeaways">

Le N+1 survient quand une relation paresseuse est chargée dans une boucle : une requête pour la liste, puis une par élément. On le corrige par une jointure de chargement (en évitant d'en combiner plusieurs sur des collections), un chargement par lots ou une projection, en décidant requête par requête de ce qu'il faut charger. On se méfie aussi du filtrage et de la pagination en mémoire, des écritures implicites et des insertions une à une. Le réflexe essentiel reste de regarder le SQL réellement exécuté.

</aside>
