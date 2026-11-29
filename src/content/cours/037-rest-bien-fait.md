---
numero: 37
titre: "REST bien fait"
objectif: "Ressources, verbes, codes de statut, idempotence : concevoir une API claire."
partie: "IV"
---

Presque toutes les applications web parlent à leur backend en HTTP, et la plupart de ces échanges se réclament de **REST**. Le terme vient de la thèse de Roy Fielding, en 2000, qui décrivait l'architecture du Web lui-même : des ressources identifiées par des URL, manipulées par un petit ensemble de méthodes uniformes, avec des échanges sans état et des réponses que l'on peut mettre en cache. Dans la pratique, « API REST » désigne surtout une API HTTP qui utilise correctement les ressources, les méthodes et les codes de statut. Ce chapitre ouvre la partie consacrée au backend et aux API en reprenant ces conventions, parce qu'une API qui les respecte se comprend sans documentation, se met en cache, se rejoue en sécurité et s'intègre naturellement aux outils existants : proxys, CDN, bibliothèques comme TanStack Query ou SWR.

## Des ressources, pas des actions

Le premier principe est de modéliser l'API autour de **ressources**, c'est-à-dire de noms, et non d'actions. Une ressource est une chose que le client manipule : une commande, un utilisateur, une facture. Elle est identifiée par une URL, et les opérations sur elle passent par les méthodes HTTP.

```javascript
GET    /commandes              liste des commandes
POST   /commandes              créer une commande
GET    /commandes/42           lire la commande 42
PATCH  /commandes/42           modifier une partie de la commande 42
DELETE /commandes/42           supprimer la commande 42
GET    /clients/7/commandes    commandes du client 7
```

Quelques conventions rendent l'API prévisible : des noms au pluriel pour les collections, des identifiants dans le chemin, des sous-ressources pour les relations fortes, et pas plus de deux niveaux d'imbrication. Au-delà, `/clients/7/commandes/42/lignes/3` devient fragile ; mieux vaut `/lignes-commande/3` ou un filtre. Les paramètres de requête servent à filtrer, trier et paginer une collection, comme `?statut=payee&tri=-date`, pas à identifier une ressource.

L'anti-modèle typique est l'API qui expose des verbes dans les URL : `/creerCommande`, `/getCommande?id=42`, `/supprimerCommande`. Elle fonctionne, mais elle réinvente ce que HTTP fournit déjà, et les intermédiaires ne peuvent rien en déduire : un proxy ne sait pas que `/getCommande` est une lecture qu'il peut mettre en cache.

Certaines opérations ne correspondent pas à une simple modification d'état : annuler une commande, envoyer une facture par courriel, lancer un export. Deux solutions sont acceptables. La première est de **réifier l'action en ressource** : `POST /commandes/42/annulations` crée une annulation, qui peut d'ailleurs avoir sa propre date et son motif. La seconde, plus pragmatique, est un sous-chemin d'action explicite, comme `POST /commandes/42/annuler`. L'important est de ne pas détourner `GET` ou `PATCH` pour déclencher des effets de bord cachés.

## Les méthodes et leurs garanties

Les méthodes HTTP ne sont pas interchangeables : chacune porte des garanties que les clients et les intermédiaires exploitent.

- Une méthode **sûre** ne modifie rien côté serveur. `GET`, `HEAD` et `OPTIONS` sont sûres : un navigateur peut les précharger, un robot d'indexation peut les suivre, un cache peut les servir. Un `GET /commandes/42/supprimer` qui supprime réellement la commande est une faute grave : il suffit qu'un outil de prévisualisation de liens ou un préchargement le suive.
- Une méthode **idempotente** produit le même état final qu'on l'appelle une ou plusieurs fois. `GET`, `PUT` et `DELETE` sont idempotentes : supprimer deux fois la commande 42 la laisse supprimée. `POST` ne l'est pas : deux `POST /commandes` créent deux commandes. `PATCH` ne l'est pas forcément : « ajouter 1 à la quantité » donne un résultat différent à chaque appel.

L'idempotence compte parce que les réseaux perdent des réponses. Quand une requête expire, le client ne sait pas si le serveur l'a traitée. Avec une méthode idempotente, il peut simplement réessayer ; c'est ce que font les bibliothèques HTTP, les proxys et les maillages de services. Pour `POST`, il faut un mécanisme supplémentaire, la **clé d'idempotence**, que le chapitre 43 détaille.

La différence entre `PUT` et `PATCH` est souvent mal comprise. `PUT` **remplace** la ressource entière par la représentation envoyée : un champ absent du corps est effacé ou remis à sa valeur par défaut. `PATCH` applique une **modification partielle** : seuls les champs présents changent. Un formulaire d'édition qui envoie tout l'objet peut utiliser `PUT` ; un interrupteur qui ne change qu'un champ utilise `PATCH`. Il existe deux formats normalisés pour `PATCH` : le JSON Merge Patch, où l'on envoie les champs à changer et `null` pour supprimer, et le JSON Patch, une liste d'opérations comme `add` ou `remove`. La plupart des API se contentent du premier.

## Les codes de statut

Le code de statut est la première chose qu'un client lit, avant même le corps. Il doit dire la vérité, parce que les bibliothèques, les tableaux de bord et les alertes se fondent dessus. Une API qui répond `200` avec `{"erreur": "introuvable"}` dans le corps casse la gestion d'erreur de chaque client et fausse les statistiques de disponibilité.

- **2xx, succès** : `200 OK` pour une lecture ou une modification qui renvoie un corps ; `201 Created` pour une création, avec l'en-tête `Location` qui donne l'URL de la nouvelle ressource ; `202 Accepted` quand le traitement est mis en file d'attente et se terminera plus tard, comme au chapitre 42 ; `204 No Content` pour une réussite sans corps, typiquement un `DELETE`.
- **3xx, redirections** : `301` et `308` pour un déplacement permanent, `302` et `307` pour un déplacement temporaire, `304 Not Modified` pour une validation de cache réussie, vue au chapitre 8.
- **4xx, erreur du client** : la requête est fautive et la renvoyer à l'identique ne servira à rien. `400 Bad Request` pour une requête mal formée ; `401 Unauthorized` quand l'authentification manque ou a échoué, malgré son nom ; `403 Forbidden` quand le client est authentifié mais n'a pas le droit ; `404 Not Found` ; `405 Method Not Allowed` ; `409 Conflict` pour un conflit avec l'état actuel, comme une adresse de courriel déjà utilisée ; `412 Precondition Failed` quand une précondition comme `If-Match` échoue ; `422 Unprocessable Content` pour une requête bien formée mais invalide sur le plan métier ; `429 Too Many Requests` pour une limitation de débit, avec `Retry-After`, comme au chapitre 41.
- **5xx, erreur du serveur** : la requête était peut-être correcte, et un nouvel essai peut réussir. `500 Internal Server Error` pour un bogue, `502 Bad Gateway` et `504 Gateway Timeout` quand un intermédiaire n'obtient pas de réponse correcte du serveur derrière lui, `503 Service Unavailable` pour une surcharge ou une maintenance.

La frontière entre 4xx et 5xx a une conséquence pratique : les clients et les mécanismes de nouvel essai ne réessaient en général que les 5xx et certains 4xx comme `408` et `429`. Renvoyer `500` pour une validation ratée provoque des nouveaux essais inutiles ; renvoyer `400` pour une panne de base de données empêche le client de réessayer.

Un cas particulier relève de la sécurité : pour une ressource qui existe mais que l'utilisateur n'a pas le droit de voir, renvoyer `404` plutôt que `403` évite de révéler son existence, ce qui complète la protection contre les IDOR du chapitre 26.

## Des erreurs utiles

Le code de statut dit la catégorie d'erreur ; le corps doit dire ce qui s'est passé, de façon lisible par un programme. La RFC 9457, « Problem Details for HTTP APIs », propose un format standard, servi avec le type `application/problem+json` :

```json
{
  "type": "https://api.exemple.test/erreurs/validation",
  "title": "La requête contient des champs invalides",
  "status": 422,
  "detail": "2 champs ne respectent pas les règles.",
  "errors": [
    { "champ": "email", "message": "format invalide" },
    { "champ": "quantite", "message": "doit être supérieure à 0" }
  ]
}
```

Un tel format permet au frontend d'afficher chaque message à côté du bon champ, exactement comme les erreurs de react-hook-form, sans analyser des chaînes de caractères. Il faut en revanche éviter de renvoyer des traces de pile, des requêtes SQL ou des noms de tables : ce sont des fuites d'information qui aident un attaquant.

## Représentations et négociation

Une ressource n'est pas sa représentation. La même commande peut être servie en JSON, en CSV ou en PDF ; le client exprime sa préférence avec l'en-tête `Accept`, le serveur indique ce qu'il renvoie avec `Content-Type`. Le JSON domine, et quelques conventions le rendent agréable : un style de nommage cohérent, en camelCase ou en snake_case mais jamais les deux ; des dates au format ISO 8601 avec fuseau, comme `2026-03-14T09:30:00Z` ; des montants en entiers de centimes ou en chaînes décimales, jamais en nombres à virgule flottante ; des identifiants opaques, en chaînes plutôt qu'en nombres, pour pouvoir changer leur format plus tard.

La réponse d'une collection gagne à être un objet plutôt qu'un tableau nu, comme `{"donnees": [...], "suivant": "..."}`, pour pouvoir ajouter des métadonnées de pagination sans casser les clients ; le chapitre 41 y revient. Plus généralement, la représentation est un contrat public, distinct du modèle de base de données : exposer directement les entités de l'ORM fait fuiter des champs internes et lie le schéma de la base à celui de l'API.

## Sans état, cache et concurrence

REST demande que chaque requête soit **sans état** côté serveur : elle contient tout ce qu'il faut pour être traitée, notamment les informations d'authentification, que ce soit un cookie ou un jeton, comme au chapitre 30. N'importe quelle instance du serveur peut donc la traiter, ce qui simplifie la répartition de charge du chapitre 10. L'état métier, lui, vit dans la base ; c'est l'état de conversation entre deux requêtes qui est proscrit.

Les réponses aux `GET` peuvent porter des en-têtes de cache, `Cache-Control` et `ETag`, que le chapitre 8 a détaillés. L'`ETag` sert aussi à un problème moins connu : la **mise à jour perdue**. Deux personnes ouvrent la même fiche, chacune la modifie et enregistre ; la seconde écrase silencieusement le travail de la première. Avec un verrouillage optimiste, comme au chapitre 18, le client renvoie l'`ETag` qu'il a lu dans l'en-tête `If-Match` ; si la ressource a changé entre-temps, le serveur répond `412 Precondition Failed` au lieu d'écraser, et l'interface peut proposer de recharger.

```javascript
PATCH /commandes/42
If-Match: "v7"
Content-Type: application/merge-patch+json

{"adresseLivraison": "12 rue des Lilas"}

HTTP/1.1 412 Precondition Failed
```

## HATEOAS et niveaux de maturité

Le modèle de maturité de Richardson décrit quatre niveaux : le niveau 0 envoie tout sur une seule URL, comme du RPC sur HTTP ; le niveau 1 introduit les ressources ; le niveau 2 utilise correctement méthodes et codes de statut ; le niveau 3 ajoute **HATEOAS**, l'hypermédia comme moteur de l'état de l'application : chaque réponse contient des liens vers les actions possibles, comme `"annuler": "/commandes/42/annulations"`, et le client suit ces liens au lieu de construire les URL. En théorie, le client découvre l'API comme un navigateur découvre un site. En pratique, très peu d'API publiques vont au-delà du niveau 2, parce que les clients sont écrits pour une API connue et générés à partir d'un contrat. Les liens restent utiles ponctuellement, par exemple pour la pagination ou pour indiquer quelles actions sont permises dans l'état courant d'une ressource.

## Documenter le contrat : OpenAPI

Une API se décrit aujourd'hui avec **OpenAPI**, anciennement Swagger : un fichier YAML ou JSON qui liste les chemins, les méthodes, les paramètres, les schémas des corps et les codes de réponse. Ce contrat sert à générer une documentation interactive, des clients typés, par exemple des types TypeScript et des hooks de requête pour le frontend, des serveurs de bouchons pour développer avant que le backend existe, et des tests de conformité. Deux approches s'opposent : écrire le contrat d'abord et générer le code, ou générer le contrat à partir des annotations du code. La première favorise la discussion entre équipes frontend et backend avant l'implémentation ; la seconde garantit que le contrat ne s'écarte jamais du code.

## Les pièges courants

- **Le `GET` qui modifie** : une lecture qui incrémente un compteur ou marque une notification comme lue, déclenchée par un préchargement ou un robot.
- **Le `200` pour tout** : le client doit fouiller le corps pour savoir si l'appel a réussi.
- **Les API bavardes** : un écran qui nécessite vingt appels, un par élément, reproduit au niveau HTTP le problème N+1 du chapitre 20. On ajoute des paramètres d'inclusion, comme `?inclure=client`, ou une ressource agrégée pour l'écran ; c'est aussi l'une des motivations de GraphQL, au chapitre 38.
- **L'affectation de masse** : accepter n'importe quel champ dans un `PATCH` et le copier dans l'entité permet à un client de modifier `role` ou `prix`. On liste explicitement les champs modifiables.
- **Les incohérences** : un endpoint en camelCase, un autre en snake_case, des dates dans trois formats. Un guide de style et un linter de contrat évitent cette dérive.

<aside class="retenir">

Une API REST bien faite modélise des ressources nommées par des URL et les manipule avec les méthodes HTTP selon leurs garanties : `GET` est sûre, `PUT` et `DELETE` sont idempotentes, `POST` ne l'est pas, `PATCH` modifie partiellement. Les codes de statut disent la vérité, en distinguant erreurs du client (4xx) et du serveur (5xx), et les erreurs suivent un format structuré comme les Problem Details. Les requêtes sont sans état, les lectures se mettent en cache, et l'`ETag` avec `If-Match` évite les mises à jour perdues. Le contrat, décrit en OpenAPI, est public et distinct du modèle de données.

</aside>
