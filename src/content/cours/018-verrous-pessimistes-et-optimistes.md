---
numero: 18
titre: "Verrous pessimistes et optimistes"
objectif: "Résoudre les accès concurrents : SELECT FOR UPDATE, versions, updates atomiques."
partie: "II"
---

Le chapitre précédent a montré que les niveaux d'isolation par défaut laissent passer des conflits entre transactions simultanées. Ce chapitre présente les outils concrets pour les résoudre. Il y en a trois grandes familles, de la plus simple à la plus élaborée : laisser la base faire le calcul en une seule opération, verrouiller avant de modifier, ou vérifier au moment d'écrire que personne n'a modifié entre-temps. S'y ajoutent les contraintes, déjà rencontrées, et quelques outils spécialisés.

## La première option : l'update atomique

Beaucoup de conflits disparaissent si l'on cesse de lire une valeur dans l'application pour la réécrire ensuite. Au lieu de :

```sql
SELECT stock FROM produits WHERE id = 7;   -- l'application lit 10
UPDATE produits SET stock = 9 WHERE id = 7;
```

on écrit :

```sql
UPDATE produits SET stock = stock - 1
WHERE id = 7 AND stock > 0
RETURNING stock;
```

La base lit et modifie la ligne en une seule opération, en la verrouillant le temps de l'écriture. Deux ventes simultanées sont appliquées l'une après l'autre : la seconde attend la première, puis travaille sur la valeur à jour. La condition `stock > 0` garantit en plus qu'on ne descend jamais sous zéro : si aucune ligne n'a été modifiée, l'application sait que le stock était épuisé. La clause `RETURNING` renvoie la nouvelle valeur sans seconde requête.

Le même esprit s'applique à la création : plutôt que de vérifier qu'une ligne n'existe pas avant de l'insérer, schéma qui laisse passer deux insertions simultanées, on s'appuie sur une contrainte d'unicité et on laisse la base trancher. L'**upsert** combine les deux cas en une instruction :

```sql
INSERT INTO compteurs (page, vues) VALUES ('/accueil', 1)
ON CONFLICT (page) DO UPDATE SET vues = compteurs.vues + 1;
```

C'est la solution à privilégier chaque fois que la modification peut s'exprimer en SQL : compteurs, soldes, quotas, créations uniques. Elle est simple, rapide, et ne demande aucun mécanisme supplémentaire. Les ORM tendent malheureusement à pousser vers le schéma lire, modifier l'objet en mémoire, sauvegarder : il faut alors savoir sortir de ce schéma pour les opérations sensibles.

## Le verrouillage pessimiste

Quand la logique est trop complexe pour tenir dans une instruction SQL, par exemple parce qu'elle dépend de plusieurs lignes ou d'un calcul applicatif, on peut **verrouiller la ligne au moment de la lire**, pour que personne d'autre ne puisse la modifier avant la fin de la transaction :

```sql
BEGIN;
SELECT * FROM comptes WHERE id = 1 FOR UPDATE;
-- logique applicative : calculs, vérifications...
UPDATE comptes SET solde = ... WHERE id = 1;
COMMIT;  -- le verrou est libéré
```

Toute autre transaction qui tente un `SELECT ... FOR UPDATE`, un `UPDATE` ou un `DELETE` sur la même ligne **attend** que la première se termine. Les lectures simples, elles, continuent sans attendre grâce au MVCC et voient la dernière version validée. Les verrous de ligne sont toujours libérés à la fin de la transaction, jamais avant : on ne peut pas les relâcher en cours de route.

On parle de verrouillage **pessimiste** parce qu'on suppose que le conflit est probable et qu'on préfère l'empêcher à l'avance. C'est le bon choix quand les conflits sont fréquents, par exemple sur un objet très sollicité, et quand la transaction est courte. Verrouiller les lignes lues est aussi l'une des parades au write skew du chapitre précédent : si chaque transaction verrouille toutes les lignes sur lesquelles repose sa décision, la seconde attend puis relit une situation à jour.

Quelques variantes utiles :

- `FOR UPDATE NOWAIT` échoue immédiatement si la ligne est déjà verrouillée, au lieu d'attendre ;
- `FOR UPDATE SKIP LOCKED` ignore les lignes verrouillées. C'est la base des **files de tâches en SQL** : plusieurs workers prennent chacun la prochaine tâche libre sans se marcher dessus ;
- `FOR SHARE` pose un verrou partagé : d'autres peuvent lire avec le même verrou, mais personne ne peut modifier. Utile pour s'assurer qu'une ligne référencée ne disparaît pas pendant qu'on travaille.

```sql
-- Un worker prend la prochaine tâche disponible
SELECT * FROM taches WHERE etat = 'en_attente'
ORDER BY cree_le LIMIT 1
FOR UPDATE SKIP LOCKED;
```

Le worker traite ensuite la tâche, la marque comme terminée et valide. S'il plante, sa transaction est annulée, le verrou tombe et la tâche redevient disponible pour un autre. Pour des volumes modestes, ce mécanisme évite d'ajouter un système de messagerie séparé.

## Les risques du verrouillage pessimiste

Verrouiller a un prix :

- **l'attente** : les transactions concurrentes font la file. Une transaction lente bloque toutes celles qui veulent la même ligne, et les requêtes en attente occupent chacune une connexion. Un délai maximal d'attente, comme `lock_timeout` dans PostgreSQL, évite qu'une file ne s'allonge indéfiniment ;
- **l'interblocage** (deadlock) : A verrouille la ligne 1 puis veut la 2, pendant que B verrouille la 2 puis veut la 1. Chacune attend l'autre indéfiniment. La base détecte le cycle au bout d'un court délai et annule l'une des deux transactions avec une erreur dédiée, que l'application peut traiter par un réessai. La prévention classique consiste à **toujours verrouiller dans le même ordre**, par exemple par identifiant croissant : un virement entre les comptes 7 et 3 verrouille d'abord le 3, quel que soit le sens du virement ;
- **l'impossibilité de verrouiller pendant une interaction humaine** : on ne peut pas garder une transaction et ses verrous ouverts pendant qu'un utilisateur modifie un formulaire pendant dix minutes.

Il faut aussi savoir que certaines opérations posent des verrous sur des **tables entières** : modifier la structure d'une table avec `ALTER TABLE` demande souvent un verrou exclusif qui bloque toutes les lectures et écritures, et qui doit lui-même attendre la fin des transactions en cours. Le chapitre consacré aux migrations de schéma sans interruption revient sur ce piège.

## Verrous et niveau d'isolation

Le comportement d'une transaction qui attend un verrou dépend du niveau d'isolation, et ce détail explique bien des surprises. En Read Committed, quand la ligne attendue est enfin libérée, PostgreSQL relit sa dernière version validée, vérifie à nouveau la condition du `WHERE` sur cette version, puis poursuit : si la ligne ne correspond plus au critère, elle est simplement ignorée. C'est ce qui rend l'update atomique fiable à ce niveau, sans aucune erreur.

En Repeatable Read ou Serializable, la transaction travaille sur un instantané figé. Si la ligne qu'elle voulait modifier a été changée par une transaction validée entre-temps, elle ne peut pas faire comme si de rien n'était : elle échoue avec une erreur de sérialisation, et toute la transaction doit être rejouée. Un code qui fonctionne parfaitement au niveau par défaut peut donc se mettre à lever des erreurs si l'on relève le niveau d'isolation sans prévoir de réessai.

Retenons enfin qu'un verrou ne protège que les transactions qui le demandent. Une transaction qui lit la ligne sans `FOR UPDATE`, calcule puis écrit, contourne la protection. Le verrouillage pessimiste n'est fiable que si tout le code qui modifie ces données suit la même discipline, ce qu'une contrainte en base, elle, n'exige pas.

Reste la limite de l'interaction humaine, déjà évoquée : c'est elle qui mène à l'approche optimiste.

## Le verrouillage optimiste

L'approche **optimiste** part du principe que les conflits sont rares. On ne verrouille rien : on lit librement, et au moment d'écrire, on vérifie que la donnée n'a pas changé depuis la lecture. On ajoute pour cela une colonne `version` :

```sql
-- Lecture : l'application obtient version = 5
SELECT id, titre, contenu, version FROM articles WHERE id = 42;

-- Écriture : seulement si personne n'a modifié entre-temps
UPDATE articles
SET contenu = '...', version = version + 1
WHERE id = 42 AND version = 5;
```

Si la mise à jour modifie une ligne, tout va bien. Si elle n'en modifie **aucune**, quelqu'un d'autre a écrit entre-temps : la version vaut maintenant 6. L'application décide alors quoi faire : réessayer automatiquement en relisant la donnée, fusionner les modifications si elles portent sur des champs différents, ou signaler le conflit à l'utilisateur.

On utilise parfois une date de dernière modification à la place d'un numéro de version. C'est plus fragile : deux écritures dans la même milliseconde, ou des horloges désynchronisées entre serveurs, peuvent laisser passer un conflit. Un entier incrémenté reste le choix le plus sûr.

Les ORM le proposent directement : l'annotation `@Version` en JPA, par exemple, ajoute la condition à chaque mise à jour et lève une exception en cas de conflit. Il suffit alors de capturer cette exception au bon endroit.

C'est le mécanisme idéal pour l'édition par un humain. Il se prolonge naturellement jusqu'au frontend : le formulaire garde la version lue, la renvoie avec la modification, et l'API répond par un code **409 Conflict** si la version ne correspond plus. Le protocole HTTP prévoit même ce mécanisme avec les en-têtes `ETag` et `If-Match` : le serveur fournit un identifiant de version de la ressource, le client le renvoie lors de la modification, et la réponse **412 Precondition Failed** signale que la ressource a changé. Côté interface, on propose alors de recharger la fiche, d'afficher les différences, ou de conserver la saisie de l'utilisateur pour qu'il puisse la réappliquer.

## Choisir entre les approches

Les critères sont assez simples :

- **la modification tient en SQL** : update atomique ou upsert, presque toujours ;
- **règle d'unicité ou d'invariant exprimable en contrainte** : la contrainte en base, qui protège quel que soit le code qui écrit ;
- **conflits fréquents, transaction courte, logique côté serveur** : verrou pessimiste ;
- **conflits rares, ou temps de réflexion humain entre lecture et écriture** : verrou optimiste.

Avec le verrouillage optimiste, le coût d'un conflit est une tentative à refaire. Avec le pessimiste, c'est de l'attente. Si les conflits sont très fréquents, l'optimiste gaspille beaucoup de travail en réessais successifs ; s'ils sont rares, le pessimiste fait attendre pour rien et multiplie les risques d'interblocage. Les deux approches ne s'excluent pas : une application peut utiliser une version pour l'édition des fiches et un `FOR UPDATE` pour le traitement des paiements.

## Les verrous consultatifs

Parfois, ce qu'on veut protéger n'est pas une ligne : « une seule génération du rapport mensuel à la fois », ou « une seule instance de la tâche planifiée, même si l'application tourne sur trois serveurs ». PostgreSQL propose des **verrous consultatifs** (advisory locks), identifiés par un nombre choisi par l'application :

```sql
SELECT pg_try_advisory_lock(2026);  -- true si obtenu, false si déjà pris
```

La base ne les associe à aucune donnée : c'est un simple verrou d'exclusion mutuelle partagé entre toutes les instances de l'application, qui ne vaut que si tout le code concerné le respecte. Ils peuvent être tenus le temps d'une transaction ou le temps d'une session, et sont libérés automatiquement si la connexion se coupe, ce qui évite les verrous orphelins. Pour coordonner des processus qui n'utilisent pas la même base, on se tourne vers des verrous distribués, sujet délicat traité dans la partie consacrée aux systèmes distribués.

<aside class="retenir">

D'abord l'update atomique, l'upsert et les contraintes, qui règlent la majorité des cas sans mécanisme supplémentaire. Ensuite, SELECT FOR UPDATE quand les conflits sont fréquents et la transaction courte, en verrouillant toujours dans le même ordre pour éviter les interblocages. Enfin, une colonne version vérifiée à l'écriture quand un humain réfléchit entre lecture et modification, prolongée jusqu'au client par un 409 ou un 412.

</aside>
