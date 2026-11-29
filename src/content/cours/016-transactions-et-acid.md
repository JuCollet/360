---
numero: 16
titre: "Transactions et ACID"
objectif: "Savoir ce qu'une transaction garantit vraiment, et ce qu'elle ne garantit pas."
partie: "II"
---

Un virement bancaire consiste à retirer 100 euros d'un compte et à les ajouter sur un autre. Si le serveur plante entre les deux opérations, l'argent disparaît. Si deux virements touchent le même compte au même moment, le solde final peut être faux. La **transaction** est la réponse des bases de données à ces problèmes : regrouper plusieurs opérations en un tout indivisible et protégé. L'acronyme **ACID** résume ses garanties, mais chacune des quatre lettres mérite d'être lue avec précision, car elles promettent souvent moins, ou autre chose, que ce que l'on imagine.

## La transaction en pratique

```sql
BEGIN;
UPDATE comptes SET solde = solde - 100 WHERE id = 1;
UPDATE comptes SET solde = solde + 100 WHERE id = 2;
COMMIT;
```

Entre `BEGIN` et `COMMIT`, les modifications sont provisoires et invisibles des autres connexions. `COMMIT` les rend définitives et visibles, `ROLLBACK` les annule toutes. Si la connexion se coupe ou si le serveur s'arrête avant le `COMMIT`, la base annule d'elle-même.

Sans `BEGIN` explicite, la plupart des bases fonctionnent en **autocommit** : chaque instruction est sa propre transaction. Deux `UPDATE` successifs ne sont alors pas liés : si le second échoue, le premier reste appliqué.

Une transaction est liée à une **connexion**. Toutes les instructions qui doivent en faire partie passent par la même connexion, ce qui a une conséquence pratique avec les pools de connexions : une transaction ouverte immobilise une connexion du pool jusqu'à sa fin.

Côté code, les frameworks backend exposent souvent les transactions de façon déclarative, par exemple une annotation `@Transactional` : la méthode entière s'exécute dans une transaction, validée si elle se termine normalement et annulée si elle lève une exception. C'est pratique, mais cela rend les frontières de la transaction invisibles dans le code, et il faut savoir où elles se trouvent : une méthode transactionnelle qui appelle un service externe garde la transaction ouverte pendant tout l'appel.

## A comme atomicité

**Tout ou rien.** Soit toutes les opérations de la transaction sont appliquées, soit aucune. Il n'existe pas d'état intermédiaire visible où seule la moitié du virement aurait eu lieu, ni pour les autres utilisateurs, ni après un redémarrage.

Le mot est un peu trompeur : « atomique » ne parle pas ici de concurrence, comme une opération atomique en programmation parallèle, mais de la **possibilité d'annuler**. On pourrait l'appeler « abandonnabilité ». Techniquement, elle repose sur le journal et sur les versions de lignes : InnoDB garde dans un journal d'annulation (undo log) de quoi défaire chaque modification, tandis que PostgreSQL écrit de nouvelles versions de lignes qui restent simplement invisibles si la transaction n'est jamais validée. Dans les deux cas, après un plantage, le WAL vu au chapitre 13 permet de retrouver exactement les transactions validées, et seulement elles.

L'équivalent frontend le plus proche serait une mise à jour optimiste avec retour en arrière : si la requête échoue, on restaure l'état précédent en entier, pas à moitié.

Une particularité de PostgreSQL illustre bien ce principe : dès qu'une instruction échoue dans une transaction, toute la transaction est marquée en échec, et les instructions suivantes sont refusées avec l'erreur « current transaction is aborted » jusqu'au `ROLLBACK`. La base refuse de continuer sur un état dont une partie a échoué.

## C comme cohérence

La **cohérence** signifie que la transaction fait passer la base d'un état valide à un autre état valide. Mais valide selon qui ? La base ne vérifie que ce qu'on lui a déclaré : clés primaires, clés étrangères, contraintes `NOT NULL`, `UNIQUE` et `CHECK`.

```sql
ALTER TABLE comptes ADD CONSTRAINT solde_positif CHECK (solde >= 0);
```

Avec cette contrainte, un virement qui rendrait un solde négatif échoue et la transaction est annulée. Sans elle, la base l'accepte sans broncher. Les règles métier plus complexes, comme « le total des débits égale le total des crédits », relèvent de l'application.

Les contraintes sont normalement vérifiées instruction par instruction. Certaines peuvent être déclarées **différables** (`DEFERRABLE`) : la vérification est alors reportée au `COMMIT`, ce qui permet de traverser un état provisoirement invalide à l'intérieur de la transaction, par exemple pour échanger deux valeurs uniques ou insérer deux lignes qui se référencent mutuellement.

Le C d'ACID est donc à part : c'est surtout une propriété de **l'application**, que la base aide à faire respecter grâce à l'atomicité, à l'isolation et aux contraintes déclarées. D'où une bonne pratique : déclarer dans la base toutes les contraintes qu'on peut y déclarer, comme on écrit des types stricts, plutôt que de compter uniquement sur la validation du code. Une contrainte protège contre tous les chemins d'écriture : l'application, un script de reprise de données, une intervention manuelle.

## I comme isolation

L'**isolation** décrit ce qui se passe quand plusieurs transactions s'exécutent en même temps. L'idéal théorique, appelé **sérialisabilité**, est que le résultat soit le même que si les transactions s'étaient exécutées l'une après l'autre, dans un certain ordre.

Dans la réalité, cet idéal coûte cher, et la plupart des bases utilisent par défaut un niveau plus faible : Read Committed dans PostgreSQL, Oracle et SQL Server, Repeatable Read dans MySQL. Ces niveaux autorisent certaines anomalies, que le chapitre suivant détaille. C'est la lettre d'ACID la plus mal comprise : **une transaction ne protège pas automatiquement de toutes les interférences** entre utilisateurs simultanés. Elle garantit l'indivisibilité de ses propres écritures, pas que les données lues au début sont encore vraies au moment d'écrire.

## D comme durabilité

Une fois le `COMMIT` confirmé à l'application, les données survivent à un plantage du serveur ou à une coupure de courant. C'est le rôle du WAL : la validation n'est confirmée qu'après l'écriture du journal sur le disque, forcée par un appel système `fsync` qui oblige le système d'exploitation à vider ses tampons. Pour amortir ce coût, les bases regroupent les écritures de journal de plusieurs transactions simultanées en un seul `fsync`.

La durabilité a ses limites :

- elle ne protège pas d'un disque détruit, d'une machine perdue ou d'une suppression accidentelle : il faut des répliques et des sauvegardes testées ;
- certaines configurations la relâchent volontairement pour gagner en vitesse. Dans PostgreSQL, `synchronous_commit = off` confirme le commit avant l'écriture effective du journal, au risque de perdre les dernières centaines de millisecondes de transactions en cas de panne, sans jamais corrompre la base ;
- avec de la réplication, la question devient : le commit est-il confirmé quand le journal est écrit sur le primaire seul, ou aussi sur une réplique ? Le chapitre consacré à la réplication y revient ;
- enfin, du matériel qui ment, comme un disque dont le cache d'écriture n'est pas protégé contre les coupures, peut annuler toutes ces précautions.

## Ce qu'une transaction ne garantit pas

Plusieurs malentendus reviennent régulièrement :

- **une transaction ne s'étend pas au-delà de la base.** Si le code envoie un e-mail ou appelle une API de paiement à l'intérieur d'une transaction, puis que celle-ci est annulée, l'e-mail est déjà parti. Le `ROLLBACK` n'annule que ce qui est dans la base. À l'inverse, si l'on envoie l'e-mail après le commit et que le processus plante entre les deux, l'e-mail n'est jamais envoyé. Pour coordonner base et effets externes, on utilise le pattern **outbox** : on écrit dans une table, dans la même transaction que les données métier, l'intention d'envoyer le message ; un processus séparé lit cette table et envoie les messages après coup, en réessayant si nécessaire ;
- **une transaction ne couvre qu'une base.** Une opération qui touche deux services avec deux bases différentes n'est pas atomique. Les transactions distribuées classiques, avec validation en deux phases, existent mais sont lourdes et fragiles ; on leur préfère souvent des approches comme les sagas, traitées dans la partie consacrée aux systèmes distribués ;
- **lire puis écrire dans une transaction n'empêche pas les conflits** aux niveaux d'isolation par défaut, comme le montre le chapitre suivant ;
- **un commit réussi côté base peut être inconnu côté client** : si la connexion tombe juste après l'envoi du `COMMIT`, l'application ne sait pas s'il a réussi. Réessayer peut créer un doublon, ne pas réessayer peut perdre une opération. D'où l'intérêt des opérations **idempotentes**, qui peuvent être rejouées sans effet supplémentaire, par exemple grâce à une clé d'idempotence unique enregistrée avec l'opération : la seconde tentative se heurte à la contrainte d'unicité et l'on sait que la première avait réussi.

## Garder les transactions courtes

Une transaction ouverte retient des ressources : des verrous sur les lignes modifiées, une connexion du pool, et, avec le MVCC, d'anciennes versions de lignes que la base ne peut pas nettoyer tant qu'une transaction en cours pourrait encore les lire. Une transaction qui reste ouverte pendant une attente réseau, pendant un traitement long ou pendant qu'un utilisateur remplit un formulaire bloque d'autres requêtes, épuise le pool et fait gonfler les tables.

PostgreSQL signale ces connexions par l'état `idle in transaction` : une transaction commencée, puis plus rien. C'est l'un des premiers éléments à surveiller, et un délai maximal peut être configuré pour les interrompre automatiquement.

La règle pratique : préparer tout ce qui peut l'être avant le `BEGIN`, faire uniquement le travail en base dans la transaction, puis valider aussitôt. Les appels externes se font avant ou après, jamais au milieu. Une transaction devrait durer des millisecondes, rarement plus d'une seconde.

## Les savepoints

À l'intérieur d'une transaction, un **savepoint** marque un point de retour partiel :

```sql
BEGIN;
INSERT INTO commandes ...;
SAVEPOINT avant_options;
INSERT INTO options ...;   -- échoue
ROLLBACK TO avant_options; -- la commande est conservée
COMMIT;
```

C'est aussi le moyen de poursuivre une transaction PostgreSQL après une erreur attendue, puisque le retour au savepoint efface l'état d'échec. Les frameworks s'en servent pour implémenter des transactions imbriquées : une méthode transactionnelle appelée depuis une autre peut, selon sa configuration, rejoindre la transaction existante, en ouvrir une nouvelle ou poser un savepoint. Les savepoints ont un coût, et en multiplier des milliers dans une même transaction dégrade les performances.

<aside class="retenir">

Atomicité : tout ou rien, grâce au journal. Cohérence : seulement les règles déclarées, d'où l'intérêt des contraintes. Isolation : rarement totale par défaut. Durabilité : survivre à un plantage, pas à la perte du disque, et seulement si la configuration ne la relâche pas. Une transaction n'annule jamais un e-mail envoyé ni un appel à un autre service, et elle doit rester courte.

</aside>
