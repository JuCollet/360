---
numero: 17
titre: "Niveaux d'isolation et anomalies"
objectif: "Reconnaître lost update, write skew, lectures fantômes, et choisir le bon niveau."
partie: "II"
---

Le chapitre précédent a laissé une question en suspens : que se passe-t-il quand deux transactions s'exécutent en même temps sur les mêmes données ? La réponse dépend du **niveau d'isolation**, et les niveaux par défaut des bases courantes laissent passer des anomalies bien réelles. Les connaître, c'est pouvoir reconnaître des bugs qui n'apparaissent qu'en production, sous charge, quand deux requêtes arrivent à quelques millisecondes d'intervalle, et qu'aucun test unitaire ne reproduit.

## Comment les bases isolent : le MVCC

Historiquement, les bases isolaient les transactions par des verrous : lire une ligne posait un verrou partagé, l'écrire un verrou exclusif, et chacun attendait son tour. Simple, mais les lecteurs et les écrivains se bloquaient sans cesse.

La plupart des bases modernes (PostgreSQL, InnoDB, Oracle) utilisent aujourd'hui le **MVCC** (Multi-Version Concurrency Control). Au lieu d'écraser une ligne lors d'une modification, la base en crée une nouvelle version et garde l'ancienne tant que quelqu'un peut en avoir besoin. Chaque version porte l'identifiant de la transaction qui l'a créée et, le cas échéant, de celle qui l'a remplacée. Chaque transaction lit un **instantané** (snapshot) : la liste des transactions validées au moment où il a été pris. Une version est visible si elle a été créée par une transaction présente dans l'instantané et n'a pas été remplacée par l'une d'elles.

La conséquence la plus appréciable : **les lectures ne bloquent pas les écritures, et les écritures ne bloquent pas les lectures**. Seules deux écritures sur la même ligne doivent s'attendre : la seconde patiente jusqu'à ce que la première soit validée ou annulée.

Le prix : les anciennes versions s'accumulent et doivent être nettoyées, ce que fait le processus `VACUUM` dans PostgreSQL, ou la purge de l'undo log dans InnoDB. Une transaction qui reste ouverte des heures empêche ce nettoyage pour toute la base, puisque son instantané pourrait encore avoir besoin des vieilles versions : les tables gonflent et ralentissent.

On peut penser au MVCC comme à l'immutabilité dans un store d'état : on ne modifie pas l'objet existant, on en produit une nouvelle version, et chaque composant voit une version cohérente pendant son rendu.

## Les anomalies, de la plus évidente à la plus subtile

**La lecture sale** (dirty read) : lire des données modifiées par une autre transaction qui n'a pas encore été validée, et qui sera peut-être annulée. Aucune base courante ne l'autorise en pratique, même au niveau le plus faible.

**La lecture non répétable** : lire deux fois la même ligne dans une transaction et obtenir deux valeurs différentes, parce qu'une autre transaction l'a modifiée et validée entre les deux lectures. Un rapport qui lit le total d'un compte, puis le détail des opérations, peut ainsi afficher deux chiffres incompatibles.

**La lecture fantôme** (phantom read) : relancer la même requête de recherche et obtenir des lignes en plus ou en moins, parce qu'une autre transaction en a inséré ou supprimé qui correspondent au critère.

**La mise à jour perdue** (lost update) : deux transactions lisent la même valeur, la modifient chacune de leur côté dans l'application, et écrivent. La seconde écriture écrase la première, qui est perdue.

```javascript
Transaction A                  Transaction B
lit stock = 10
                               lit stock = 10
écrit stock = 10 - 1 = 9
COMMIT
                               écrit stock = 10 - 1 = 9
                               COMMIT
-> deux ventes, stock = 9 au lieu de 8
```

C'est exactement le schéma « lire dans le state, calculer, écrire » qui pose problème en React avec `setCount(count + 1)` appelé deux fois dans le même rendu, et que l'on corrige avec la forme fonctionnelle `setCount(c => c + 1)`. En SQL, la correction équivalente est de laisser la base faire le calcul : `UPDATE produits SET stock = stock - 1 WHERE id = 7`.

**Le write skew** : l'anomalie la plus sournoise. Deux transactions lisent le même ensemble de données, vérifient une condition, puis modifient chacune des lignes **différentes**. Prise isolément, chaque modification respecte la règle ; ensemble, elles la violent.

L'exemple classique : un hôpital exige qu'au moins un médecin soit de garde. Deux médecins de garde demandent en même temps à se retirer. Chaque transaction compte les médecins de garde, en trouve deux, conclut qu'elle peut en retirer un, et met à jour **sa propre** ligne. Résultat : plus personne de garde. Aucune ligne n'a été modifiée par les deux transactions, donc rien ne les a fait s'attendre. Le même schéma se retrouve dans la double réservation d'une salle (chacun vérifie que le créneau est libre, puis insère sa réservation), dans les noms d'utilisateur pris deux fois ou dans les dépassements de quota.

## Les quatre niveaux du standard SQL

Le standard SQL définit quatre niveaux, chacun interdisant davantage d'anomalies :

```
Niveau            Lecture sale  Non répétable  Fantôme
────────────────  ────────────  ─────────────  ────────
Read Uncommitted  possible      possible       possible
Read Committed    non           possible       possible
Repeatable Read   non           non            possible
Serializable      non           non            non
```

Ce tableau, encore très cité, est insuffisant : il ne parle ni de mise à jour perdue ni de write skew, et il a été écrit en pensant aux verrous plutôt qu'au MVCC. Les bases réelles s'en écartent, et il vaut mieux connaître le comportement concret de la sienne :

- **Read Committed** (défaut de PostgreSQL) : chaque instruction voit les données validées au moment où elle démarre, avec un nouvel instantané à chaque instruction. Deux requêtes successives d'une même transaction peuvent donc voir des données différentes. Les mises à jour perdues sont possibles avec le schéma lire-calculer-écrire ;
- **Repeatable Read** dans PostgreSQL, qui correspond à ce qu'on appelle le **snapshot isolation** : toute la transaction voit le même instantané, pris à sa première instruction. Les fantômes y sont même évités. Si deux transactions modifient la même ligne, la seconde échoue avec une erreur de sérialisation : les mises à jour perdues sont détectées. Mais le write skew passe, puisque les lignes modifiées sont différentes ;
- **Serializable** : PostgreSQL utilise le **SSI** (Serializable Snapshot Isolation). Il suit en plus les lectures de chaque transaction et repère les dépendances dangereuses : A a lu ce que B modifie, et B a lu ce que A modifie. Il annule alors l'une des deux. Le write skew est évité.

Le Repeatable Read d'InnoDB ne se comporte pas exactement comme celui de PostgreSQL. Les lectures simples utilisent un instantané, mais les écritures et les lectures verrouillantes travaillent sur la dernière version validée et posent des verrous sur des intervalles d'index (gap locks) pour empêcher certaines insertions. Une mise à jour perdue n'y provoque pas d'erreur : la seconde écriture attend puis s'applique. Les noms sont standards, les comportements ne le sont pas tout à fait.

Le niveau se choisit par transaction :

```sql
BEGIN ISOLATION LEVEL SERIALIZABLE;
-- lectures, vérifications, écritures
COMMIT;
```

## Le prix de Serializable

Le niveau sérialisable n'est pas lent au sens où il bloquerait tout : dans PostgreSQL, il laisse les transactions avancer et vérifie les conflits. Le surcoût de suivi des lectures est modéré. Mais il **annule** des transactions en conflit, avec une erreur de sérialisation, parfois au moment du `COMMIT` seulement. L'application doit donc être prête à **réessayer** la transaction entière, depuis le début, en relisant les données : réexécuter seulement la dernière instruction n'a pas de sens, puisque les décisions prises reposaient sur des lectures désormais périmées.

Cela suppose que la transaction soit rejouable sans effet de bord, sans e-mail déjà envoyé par exemple, et qu'on encapsule la logique dans une fonction réexécutable, avec un nombre limité de tentatives. Sous forte concurrence sur les mêmes données, ces réessais peuvent devenir nombreux et faire chuter le débit. Le SSI fonctionne aussi d'autant mieux que les transactions sont courtes et lisent peu de données : une transaction qui parcourt toute une table entre en conflit avec presque tout.

## Choisir en pratique

Il n'est pas nécessaire de passer toute une application en sérialisable. Une approche raisonnable :

- garder le niveau par défaut pour la grande majorité des requêtes, qui lisent ou écrivent sans prendre de décision sur des données concurrentes ;
- utiliser Repeatable Read pour les lectures qui doivent être cohérentes entre elles, comme un rapport ou un export composé de plusieurs requêtes ;
- repérer les opérations du type **lire, vérifier une condition, puis écrire** : réservations, stocks, soldes, plannings, quotas ;
- pour celles-ci, choisir une protection adaptée : une mise à jour atomique en SQL, un verrou explicite, une contrainte en base, un contrôle de version, ou le niveau sérialisable avec réessai. Le chapitre suivant détaille ces options.

Pour le write skew en particulier, deux parades classiques existent en dehors du niveau sérialisable. La première consiste à verrouiller explicitement les lignes lues, par exemple toutes les lignes des médecins de garde, pour que la seconde transaction attende la première puis relise une situation à jour. La seconde, quand il n'existe aucune ligne à verrouiller, consiste à **matérialiser le conflit** : créer une ligne qui représente la ressource disputée, par exemple une ligne par salle et par jour, que chaque transaction verrouille ou modifie.

Une contrainte bien choisie reste souvent la protection la plus simple et la plus robuste. Un index unique sur `(salle, créneau)` rend une double réservation impossible quel que soit le niveau d'isolation, quand les créneaux sont fixes. Quand ils sont libres, avec des heures de début et de fin quelconques, PostgreSQL propose une **contrainte d'exclusion**, qui interdit que deux réservations d'une même salle aient des plages qui se chevauchent :

```sql
ALTER TABLE reservations ADD CONSTRAINT pas_de_chevauchement
  EXCLUDE USING gist (salle WITH =, plage WITH &&);
```

La seconde transaction échoue alors avec une erreur claire, et l'application peut afficher « créneau déjà pris ».

<aside class="retenir">

Le MVCC donne à chaque transaction un instantané cohérent sans bloquer les lectures, mais impose de nettoyer les anciennes versions. Les niveaux par défaut laissent passer des anomalies : mise à jour perdue avec lire-calculer-écrire, write skew quand deux transactions vérifient la même règle et modifient des lignes différentes. Serializable les évite, au prix de transactions annulées à réessayer en entier. Une contrainte en base protège quel que soit le niveau.

</aside>
