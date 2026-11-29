---
number: 24
title: "Migrations de schéma sans interruption"
goal: "Faire évoluer une base en production sans casser l'app ni bloquer les tables."
part: "II"
---

Une application évolue, et son schéma avec elle : nouvelle colonne, table renommée, type modifié, contrainte ajoutée. En développement, il suffit de lancer la migration. En production, deux difficultés apparaissent. D'abord, certaines opérations **verrouillent** une table pendant de longues minutes, et l'application cesse de répondre. Ensuite, pendant un déploiement, **l'ancienne et la nouvelle version du code tournent en même temps** : le schéma doit convenir aux deux. Ce chapitre, qui clôt la partie consacrée aux bases de données, présente les règles qui permettent de faire évoluer une base sans interruption.

## Les migrations versionnées

La première règle est d'outillage : le schéma évolue par **migrations versionnées**, des fichiers numérotés appliqués dans l'ordre et enregistrés dans une table de suivi. Les outils courants s'appellent Flyway ou Liquibase en Java, Prisma Migrate, Knex ou Drizzle Kit en TypeScript, Alembic en Python, Entity Framework Migrations en .NET.

```javascript
V1__creer_clients.sql
V2__ajouter_commandes.sql
V3__ajouter_index_email.sql
```

Chaque migration est appliquée une seule fois, dans le même ordre sur tous les environnements. Le schéma est donc reproductible et versionné avec le code, comme les dépendances dans un `package-lock.json`. On ne modifie jamais une migration déjà appliquée en production : les outils calculent d'ailleurs une somme de contrôle de chaque fichier et refusent de démarrer si elle a changé. Pour corriger, on écrit une nouvelle migration.

Deux approches coexistent. Dans l'approche **impérative**, on écrit soi-même chaque migration, en SQL ou dans le langage de l'outil. Dans l'approche **déclarative**, on décrit le schéma voulu et l'outil calcule la différence avec l'existant pour générer la migration. La seconde est confortable, mais il faut toujours relire le SQL généré : un renommage peut être interprété comme une suppression suivie d'un ajout, ce qui perd les données. Quant aux options qui synchronisent automatiquement le schéma au démarrage de l'application, pratiques en prototype, elles n'ont pas leur place en production.

Reste à décider **qui applique** les migrations. Les lancer au démarrage de chaque instance de l'application pose des problèmes quand plusieurs instances démarrent en même temps ; la plupart des outils prennent un verrou, souvent un verrou consultatif comme ceux du chapitre 18, pour qu'une seule les exécute. Beaucoup d'équipes préfèrent une étape dédiée du pipeline de déploiement, qui applique les migrations avant de lancer le nouveau code, avec des droits plus élevés que ceux de l'application.

## Le problème des verrous

Beaucoup de commandes `ALTER TABLE` prennent un verrou exclusif sur la table. Tant qu'il est tenu, plus aucune lecture ni écriture ne passe. Sur une petite table, quelques millisecondes ; sur une table de cent millions de lignes, l'opération peut **réécrire toute la table**, et l'application est bloquée pendant toute la durée.

Il y a un piège supplémentaire, plus subtil : pour obtenir son verrou, la migration **attend** que les transactions en cours sur la table se terminent. Pendant cette attente, toutes les nouvelles requêtes, même de simples lectures, font la queue **derrière elle**, car le verrou demandé est incompatible avec elles. Une seule requête analytique longue, ou une transaction oubliée ouverte, suffit à transformer une migration instantanée en blocage complet. Les connexions s'accumulent, le pool s'épuise, et l'application tombe sans que la migration ait encore commencé. D'où la bonne pratique de fixer un délai maximal d'attente :

```sql
SET lock_timeout = '3s';
ALTER TABLE commandes ADD COLUMN reference text;
```

Si le verrou n'est pas obtenu en trois secondes, la migration échoue proprement, et on la relance un peu plus tard, éventuellement automatiquement, au lieu de bloquer toute l'application. Un `statement_timeout` protège de la même façon contre une opération qui durerait bien plus longtemps que prévu.

## Ce qui est rapide et ce qui ne l'est pas

Les détails varient selon la base et sa version, et il faut toujours vérifier la documentation de la sienne. Dans PostgreSQL récent :

- **ajouter une colonne nullable**, ou avec une valeur par défaut constante : instantané, car seules les métadonnées changent. Une valeur par défaut calculée, comme un horodatage aléatoire par ligne, provoque en revanche une réécriture ;
- **créer un index** : bloque les écritures pendant toute la construction. La version `CREATE INDEX CONCURRENTLY` construit l'index sans bloquer, en plus de temps. Elle ne peut pas s'exécuter dans une transaction, et si elle échoue, elle laisse un index invalide qu'il faut supprimer avant de recommencer ;
- **ajouter une contrainte `NOT NULL`, `CHECK` ou une clé étrangère** : vérifie toutes les lignes sous verrou. On ajoute d'abord la contrainte en `NOT VALID`, ce qui l'applique immédiatement aux nouvelles lignes sans vérifier les anciennes, puis on la valide séparément avec `VALIDATE CONSTRAINT`, qui parcourt la table sans bloquer les écritures ;
- **changer le type d'une colonne** : réécrit souvent toute la table et ses index, sauf pour quelques conversions compatibles, comme agrandir la longueur d'un texte ;
- **renommer ou supprimer une colonne** : rapide pour la base, mais destructeur pour le code qui l'utilise encore.

```sql
ALTER TABLE commandes
  ADD CONSTRAINT fk_commandes_client
  FOREIGN KEY (client_id) REFERENCES clients(id) NOT VALID;

ALTER TABLE commandes VALIDATE CONSTRAINT fk_commandes_client;
```

Ce dernier point de la liste mène à la règle la plus importante.

## Deux versions du code en même temps

Pendant un déploiement progressif (rolling update, déploiement bleu-vert ou canary), certaines instances exécutent l'ancienne version du code et d'autres la nouvelle, parfois pendant de longues minutes. Même avec un déploiement plus simple, la migration et le démarrage du nouveau code ne se font jamais au même instant exact, et un retour arrière du code peut survenir après la migration. Le schéma doit donc être **compatible avec les deux versions** à chaque moment.

Renommer `nom` en `nom_complet` en une seule migration casse immédiatement l'ancien code, qui cherche encore `nom`. Ajouter une colonne `NOT NULL` sans valeur par défaut casse l'ancien code, qui insère des lignes sans la renseigner. Supprimer une colonne casse l'ancien code qui la lit, et parfois même celui qui fait `SELECT *` à travers un ORM ayant mis en cache la liste des colonnes. C'est le même problème qu'une API publique qui change un champ : les clients existants cassent. Et la solution est la même : faire évoluer de façon **rétrocompatible**, par étapes.

## Le pattern expand / contract

Le pattern **expand / contract** (élargir, puis resserrer), aussi appelé parallel change, découpe un changement cassant en étapes compatibles. Pour renommer `nom` en `nom_complet` :

1. **Expand** : ajouter la colonne `nom_complet`, nullable. L'ancien code l'ignore, rien ne casse.
2. **Double écriture** : déployer un code qui écrit dans les deux colonnes, et lit encore `nom`. Un trigger peut assurer cette double écriture si plusieurs applications écrivent dans la table.
3. **Rattrapage** (backfill) : copier les valeurs existantes de `nom` vers `nom_complet`, **par petits lots**, pour ne pas créer une énorme transaction ni saturer la réplication.
4. **Basculer la lecture** : déployer un code qui lit `nom_complet`, et continue d'écrire dans les deux.
5. **Contract** : déployer un code qui n'utilise plus `nom`, puis, une fois toutes les anciennes instances disparues et le retour arrière devenu inutile, supprimer la colonne.

Le rattrapage de l'étape 3 ressemble à ceci, répété par un script jusqu'à la dernière ligne :

```sql
UPDATE clients SET nom_complet = nom
WHERE id BETWEEN 1 AND 10000 AND nom_complet IS NULL;
-- puis 10001 à 20000, etc.
```

Pourquoi des lots ? Un seul `UPDATE` de cent millions de lignes tiendrait des verrous sur toutes ces lignes jusqu'à la fin, bloquant les écritures concurrentes, générerait d'un coup un volume de journal énorme que les répliques mettraient longtemps à rejouer, augmentant le retard décrit au chapitre 22, et devrait tout annuler en cas d'échec à 95 %. Des lots courts, avec une petite pause entre eux, laissent respirer la base et peuvent être interrompus puis repris. La condition `nom_complet IS NULL` rend le script rejouable sans effet de bord.

Chaque étape est un déploiement séparé et peut être annulée sans perte. C'est plus long qu'un `RENAME`, mais aucun utilisateur ne voit d'erreur. Les drapeaux de fonctionnalité (feature flags) aident à piloter la bascule de lecture, par exemple en l'activant d'abord pour une petite part du trafic.

Le même schéma s'applique à de nombreux changements : changer le type d'une colonne (nouvelle colonne du bon type, double écriture, rattrapage, bascule), séparer une table en deux, rendre obligatoire une colonne existante (rattrapage, puis contrainte `NOT VALID`, puis validation), ou renommer une table, en passant éventuellement par une vue portant l'ancien nom pendant la transition. Ajouter, alimenter, basculer, retirer.

## Quelques règles complémentaires

- **Séparer migration de schéma et migration de données** : les grosses transformations de données se font en tâche de fond, par lots, pas dans le script de migration qui bloque le déploiement et s'exécute dans une transaction.
- **Ne jamais supprimer dans le même déploiement** que celui qui arrête d'utiliser une colonne : l'ancien code tourne peut-être encore, et un retour arrière le ferait revenir.
- **Prévoir le retour arrière** : avec expand / contract, revenir à la version précédente du code reste possible tant que l'étape de contraction n'a pas eu lieu. Les migrations inverses automatiques (« down ») sont rarement fiables sur des données réelles : une colonne supprimée ne revient pas avec ses valeurs. On préfère avancer par une nouvelle migration corrective.
- **Une migration, une intention** : de petites migrations, chacune facile à relire, à tester et à diagnostiquer, plutôt qu'un gros script qui mélange tout.
- **Faire relire les migrations** comme du code sensible, avec une attention particulière aux verrous et aux réécritures de table. Des outils d'analyse statique signalent automatiquement les opérations dangereuses.
- **Tester les migrations sur un volume réaliste** : une migration qui prend 50 millisecondes sur une base de développement peut prendre 40 minutes en production. Une copie anonymisée de la production, ou au moins un jeu de données de taille comparable, évite les mauvaises surprises.
- **Pour les très grosses tables MySQL**, des outils comme gh-ost ou pt-online-schema-change créent une copie de la table avec le nouveau schéma, la synchronisent en continu, puis échangent les deux en un instant. Certaines bases distribuées appliquent elles-mêmes les changements de schéma en arrière-plan.

<aside class="key-takeaways">

Le schéma évolue par migrations versionnées, jamais modifiées une fois appliquées. Une migration doit éviter les longs verrous (`lock_timeout`, index en `CONCURRENTLY`, contraintes `NOT VALID` puis validées) et rester compatible avec l'ancienne et la nouvelle version du code. Les changements cassants se découpent en étapes : élargir, écrire en double, rattraper par petits lots, basculer la lecture, puis seulement retirer l'ancien, chaque étape étant un déploiement réversible.

</aside>
