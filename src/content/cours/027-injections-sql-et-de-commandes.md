---
numero: 27
titre: "Injections SQL et de commandes"
objectif: "Savoir comment elles fonctionnent et pourquoi les requêtes paramétrées les bloquent."
partie: "III"
---

Une injection se produit quand une donnée fournie par l'utilisateur est insérée dans un texte qui sera ensuite **interprété** comme du code : une requête SQL, une commande shell, un filtre LDAP, un modèle de page. Le principe est toujours le même, seul l'interpréteur change. Longtemps en tête du Top 10 de l'OWASP, l'injection a reculé à la cinquième place en 2025, comme on l'a vu au chapitre 25, grâce aux frameworks qui protègent par défaut. Elle reste pourtant redoutable dès qu'on sort des chemins balisés, et ses conséquences sont souvent maximales : lecture de toute la base, modification des données, voire prise de contrôle du serveur.

## Le mécanisme

Le code vulnérable construit la requête par concaténation de chaînes :

```java
String sql = "SELECT * FROM comptes WHERE email = '"
           + email + "'";
```

Si l'utilisateur saisit `' OR '1'='1`, la requête devient :

```sql
SELECT * FROM comptes WHERE email = '' OR '1'='1'
```

La condition est toujours vraie et la requête renvoie tous les comptes. L'apostrophe a fait sortir la saisie de son rôle de **valeur** pour la faire entrer dans la **structure** de la requête. Le développeur pensait écrire une requête avec un trou à remplir ; il a en réalité laissé l'utilisateur écrire une partie de la requête.

Avec d'autres charges, on va beaucoup plus loin. Sur un formulaire de connexion, la saisie `admin' --` transforme la fin de la requête en commentaire et supprime la vérification du mot de passe. Un `UNION SELECT` ajoute aux résultats ceux d'une autre requête, par exemple le contenu de la table des utilisateurs. Si le pilote accepte plusieurs instructions à la suite, un point-virgule permet d'enchaîner un `UPDATE` ou un `DROP TABLE`. Et sur certaines bases mal configurées, des fonctions permettent de lire des fichiers du serveur ou d'exécuter des commandes système.

Une analogie frontend aide à saisir le problème : construire du SQL par concaténation revient à construire du HTML avec `innerHTML` et des chaînes, là où JSX sépare naturellement la structure et les valeurs. Le chapitre 28 montre que le XSS est exactement la même faille, dans le navigateur.

## Les variantes d'injection SQL

- **Classique**, ou « en bande » : le résultat détourné s'affiche directement dans la page ou la réponse de l'API. Le `UNION SELECT` en est l'exemple type.
- **Basée sur les erreurs** : les messages d'erreur détaillés renvoyés au client révèlent la structure de la requête, le nom des tables, voire des valeurs. C'est pourquoi une trace de pile affichée en production est déjà une faille.
- **À l'aveugle** (blind) : rien ne s'affiche, mais la réponse change selon qu'une condition est vraie ou fausse (version booléenne), ou met plus de temps à arriver (version temporelle, avec une fonction comme `SLEEP(5)` ou `pg_sleep(5)`). En posant des milliers de questions du type « la première lettre du mot de passe de l'administrateur est-elle un a ? », l'attaquant reconstitue les données caractère par caractère. Des outils comme sqlmap automatisent entièrement ce travail : il ne faut donc jamais considérer une injection « invisible » comme inoffensive.
- **De second ordre** : la charge est d'abord stockée sans dommage, par exemple dans un nom d'utilisateur correctement inséré avec une requête paramétrée, puis réutilisée plus tard par un autre traitement qui la concatène dans une nouvelle requête, comme un rapport nocturne. Les données lues depuis sa propre base ne sont pas plus sûres que celles reçues du client.
- **Hors bande** : la base est amenée à envoyer les données vers l'extérieur, par une requête DNS ou HTTP, quand aucune réponse directe n'est observable.

## La vraie correction : les requêtes paramétrées

```java
PreparedStatement ps = conn.prepareStatement(
    "SELECT * FROM comptes WHERE email = ?");
ps.setString(1, email);
ResultSet rs = ps.executeQuery();
```

La base analyse d'abord la requête avec son emplacement `?`, puis reçoit la valeur séparément. La structure est figée avant que la donnée n'arrive : quoi que contienne `email`, ce sera toujours une chaîne comparée à une colonne, jamais du SQL. Ce n'est pas un échappement plus malin, c'est une séparation complète du code et des données. Le même principe existe dans tous les langages :

```javascript
await client.query(
  "SELECT * FROM comptes WHERE email = $1",
  [email]
);
```

Pourquoi ne pas simplement échapper les apostrophes ? Parce que l'échappement est fragile : il dépend du jeu de caractères, du mode de la base, du contexte (une valeur numérique n'a pas d'apostrophes à échapper, et `1 OR 1=1` passe sans en contenir une seule). Chaque oubli ou cas particulier rouvre la faille. Les requêtes paramétrées éliminent la question au lieu de chercher à y répondre correctement.

## ORM et requêtes brutes

Les ORM, comme Hibernate en Java ou Prisma en TypeScript, utilisent des requêtes paramétrées en interne : une recherche par critères est sûre par construction. Le danger réapparaît dès qu'on écrit une requête « brute » par concaténation, pour un cas trop complexe pour l'ORM. En JPQL, `"WHERE nom = '" + nom + "'"` est aussi vulnérable que du SQL, et l'on parle alors d'injection HQL ou JPQL.

Certaines bibliothèques JavaScript utilisent élégamment les gabarits étiquetés (tagged templates) pour paramétrer automatiquement. Avec Prisma, `` $queryRaw`SELECT * FROM comptes WHERE email = ${email}` `` transforme chaque `${}` en paramètre, alors que `$queryRawUnsafe` prend une chaîne déjà assemblée et ne protège rien. La différence entre les deux tient à un nom de fonction : c'est le genre de détail que l'on vérifie en revue de code.

Les **procédures stockées** sont parfois présentées comme une protection. Elles le sont quand elles reçoivent leurs valeurs en paramètres et les utilisent telles quelles. Mais une procédure qui assemble une chaîne pour l'exécuter dynamiquement, avec `EXECUTE` ou `sp_executesql`, reproduit exactement la faille, simplement déplacée dans la base. Ce qui compte n'est pas l'endroit où la requête est écrite, mais le fait qu'une valeur ne soit jamais recollée dans le texte d'une requête. Il en va de même pour les constructeurs de requêtes comme Knex ou jOOQ : ils paramètrent les valeurs, mais proposent presque tous une échappatoire « brute » pour du SQL libre, qu'il faut traiter avec la même prudence.

## Ce que les paramètres ne couvrent pas

Les paramètres ne fonctionnent que pour les **valeurs**. Un nom de table, un nom de colonne pour un tri, ou le mot-clé `ASC` ou `DESC` font partie de la structure et ne peuvent pas être passés en paramètre. Pour ces éléments, on utilise une **liste blanche** : on fait correspondre le choix de l'utilisateur à une valeur connue, et on refuse tout le reste.

```java
Map<String, String> tris = Map.of(
    "date", "date_creation",
    "montant", "montant_ttc");
String colonne = tris.getOrDefault(choix, "date_creation");
String sens = "desc".equals(ordre) ? "DESC" : "ASC";
String sql = "SELECT * FROM factures ORDER BY "
           + colonne + " " + sens;
```

La chaîne finale n'est assemblée qu'à partir de valeurs écrites par le développeur ; la saisie de l'utilisateur sert uniquement de clé pour choisir parmi elles. Le même principe vaut pour une clause `IN` de longueur variable : on génère autant d'emplacements `?` que de valeurs, sans jamais concaténer les valeurs elles-mêmes.

## Les défenses complémentaires

Les requêtes paramétrées suffisent à bloquer l'injection SQL. Les mesures suivantes limitent les dégâts si un oubli survient, dans l'esprit de la défense en profondeur :

- **Moindre privilège** pour le compte de base de données de l'application : pas de droit de supprimer des tables, pas d'accès aux tables d'autres applications, pas de fonctions d'administration. Une injection sur un compte en lecture seule est grave ; sur un compte propriétaire de la base, elle est catastrophique.
- **Validation des entrées** : vérifier le type, le format et la longueur est utile, mais ce n'est pas la protection principale. « O'Brien » est un nom de famille valide, et un champ de commentaire doit accepter des apostrophes.
- **Messages d'erreur génériques** côté client, avec le détail réservé aux journaux du serveur.
- **Pare-feu applicatif** (WAF) : il bloque les charges connues, mais se contourne par des variantes d'encodage. C'est une couche en plus, jamais une excuse pour laisser une concaténation.
- **Analyse statique** : les outils SAST repèrent bien les concaténations dans les appels de requête, et les intégrer à l'intégration continue évite les régressions.

## L'injection de commandes

Le même problème touche les commandes système. En Node :

```javascript
exec(`convert ${fichier} sortie.png`);
```

`exec` passe la chaîne entière à un shell, qui interprète ses caractères spéciaux. Si `fichier` vaut `image.jpg; rm -rf /tmp/donnees`, le shell exécute les deux commandes. Les points-virgules, `&&`, `|`, les substitutions `$(...)` et les accents graves offrent autant de façons d'enchaîner une commande. La correction suit le même principe que pour le SQL :

- éviter le shell quand une bibliothèque fait le travail, par exemple une bibliothèque de traitement d'image plutôt qu'un appel à un programme externe ;
- sinon, appeler le programme **sans shell**, avec les arguments passés sous forme de tableau : `execFile("convert", [fichier, "sortie.png"])` en Node, `ProcessBuilder` en Java, `subprocess.run([...])` sans `shell=True` en Python. Chaque élément du tableau devient un argument unique, sans interprétation ;
- valider par liste blanche, et se méfier des arguments qui commencent par un tiret, qu'un programme peut interpréter comme une option. La convention `--` avant les arguments de l'utilisateur indique la fin des options pour beaucoup d'outils.

## Les autres interpréteurs

Les bases NoSQL n'échappent pas au problème, même sans langage textuel. Dans MongoDB, si le serveur transmet directement le corps JSON à une requête, un mot de passe remplacé par l'objet `{"$ne": null}` (« différent de nul ») correspond à n'importe quel mot de passe. On s'en protège en validant strictement les types : un mot de passe doit être une chaîne, pas un objet.

On retrouve la même famille avec les filtres **LDAP**, les expressions **XPath**, les **moteurs de modèles** côté serveur (une saisie interprétée comme une expression du moteur peut mener à l'exécution de code), les en-têtes HTTP (des retours à la ligne insérés dans un en-tête permettent d'en ajouter d'autres), ou même les **journaux**, où un retour à la ligne inséré par l'utilisateur fabrique de fausses entrées. Les applications fondées sur les grands modèles de langage connaissent aujourd'hui l'injection de prompt, où le texte fourni par l'utilisateur ou un document détourne les instructions du modèle ; elle est plus difficile à corriger, car le modèle ne sépare pas strictement instructions et données.

## Le schéma général

Toutes ces failles viennent du **mélange de code et de données dans une même chaîne**, confiée ensuite à un interpréteur. La réponse est toujours une API qui garde les deux séparés : requêtes paramétrées pour le SQL, tableau d'arguments pour les processus, objets typés pour le NoSQL, encodage contextuel pour le HTML. Quand une telle API n'existe pas pour un élément de structure, on choisit parmi des valeurs connues, par liste blanche. Il est rarement nécessaire d'inventer une protection : il suffit de ne pas contourner celle que fournissent les outils.

<aside class="retenir">

Une injection transforme une donnée en code parce qu'elle a été collée dans le texte d'une requête ou d'une commande. Les requêtes paramétrées séparent structure et valeurs, ce qu'aucun échappement ne garantit aussi bien ; les éléments de structure, comme une colonne de tri, passent par une liste blanche. Une injection invisible reste exploitable à l'aveugle, et une donnée lue en base n'est pas plus sûre qu'une donnée reçue. Pour les processus, on passe les arguments en tableau, sans shell. Moindre privilège, erreurs discrètes et analyse statique limitent les dégâts d'un oubli.

</aside>
