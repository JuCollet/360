---
numero: 41
titre: "Pagination, filtrage et rate limiting"
objectif: "Offset vs curseur, et comment protéger une API contre les abus."
partie: "IV"
---

Une collection renvoyée par une API ne reste jamais petite. Une liste de commandes qui en contient vingt au lancement en contient deux millions trois ans plus tard, et un endpoint qui les renvoie toutes d'un coup finit par saturer la mémoire du serveur, la base de données et le navigateur du client. Paginer, filtrer et limiter le débit relèvent d'une même préoccupation : borner ce que coûte chaque requête, pour le serveur comme pour le client, et garder ce coût prévisible quand le volume de données et le nombre d'appelants augmentent. Pour un développeur frontend, ces mécanismes se retrouvent directement dans le code : un défilement infini construit avec une requête paginée, des filtres reflétés dans l'URL, une gestion d'erreur qui doit traiter un refus pour excès de requêtes autrement qu'une panne.

## La pagination par décalage

La forme la plus intuitive est la pagination par **décalage**, ou offset : le client demande `?page=3&taille=20`, ce que le serveur traduit en `LIMIT 20 OFFSET 40`. Elle est simple à implémenter, permet d'aller directement à n'importe quelle page et s'accorde bien avec une interface numérotée, « page 3 sur 57 ».

Elle a pourtant deux défauts sérieux. Le premier est le coût. Pour exécuter `OFFSET 100000`, la base doit parcourir les cent mille premières lignes dans l'ordre demandé, puis les jeter. Le plan d'exécution, que le chapitre 15 a appris à lire, le montre bien : plus on avance dans les pages, plus la requête est lente, et les robots d'indexation qui parcourent les dernières pages d'un catalogue suffisent à charger la base. Le second défaut est l'instabilité. Si une commande est créée pendant que l'utilisateur lit la page 1, toutes les lignes se décalent d'un rang, et la première ligne de la page 2 est celle qu'il vient de voir en bas de la page 1. À l'inverse, une suppression fait disparaître une ligne entre deux pages sans que personne ne la voie. Pour un défilement infini sur des données vivantes, ces doublons et ces trous sont visibles.

S'y ajoute souvent le coût du total. Afficher « 57 pages » demande un `COUNT(*)` sur l'ensemble filtré, qui parcourt lui aussi toutes les lignes concernées. Sur de gros volumes, on renonce au total exact au profit d'une estimation, d'un plafond (« plus de 10 000 résultats ») ou de l'absence de total.

## La pagination par curseur

La pagination par **curseur**, appelée aussi pagination par clé, ne demande pas « la page 3 » mais « les vingt éléments qui suivent celui-ci ». Le serveur mémorise la position du dernier élément renvoyé, par exemple sa date de création et son identifiant, et la requête suivante repart de là :

```sql
SELECT id, cree_le, montant
FROM commandes
WHERE client_id = 42
  AND (cree_le, id) < ('2026-11-10 14:03:00', 98765)
ORDER BY cree_le DESC, id DESC
LIMIT 21;
```

Trois détails font la solidité de cette requête. L'identifiant sert de départage : deux commandes peuvent avoir la même date, et sans critère unique dans le tri, des lignes seraient sautées ou répétées. Un index composite sur `(client_id, cree_le, id)`, dans le sens du tri, permet à la base de se positionner directement sur la bonne entrée au lieu de parcourir ce qui précède, comme le chapitre 14 l'a montré : le coût est le même pour la première page et pour la millième. Enfin, demander vingt et un éléments pour en renvoyer vingt indique s'il existe une page suivante, sans requête supplémentaire.

Le curseur est stable face aux insertions et aux suppressions, puisqu'il désigne une position dans l'ordre et non un rang. En contrepartie, il ne permet pas de sauter directement à la page 40, ni d'afficher facilement un total. C'est le bon choix pour les flux, les journaux d'activité, les défilements infinis et les API consommées par des programmes qui parcourent toute une collection. Le décalage reste acceptable pour de petites collections, ou pour une interface d'administration où l'accès direct à une page compte plus que la performance.

## Un curseur opaque et une enveloppe de réponse

Le curseur transmis au client doit être **opaque** : une chaîne, souvent du JSON encodé en base64, que le client renvoie telle quelle sans chercher à l'interpréter ni à la fabriquer. Cette opacité laisse le serveur libre de changer de colonne de tri ou d'implémentation sans casser personne, ce qui rejoint les règles d'évolution du chapitre 40. Le curseur peut aussi embarquer les filtres et le tri de la requête d'origine : si le client le réutilise avec d'autres filtres, le serveur détecte l'incohérence et répond `400`. Certaines API le signent, pour qu'il ne puisse pas être forgé, ou lui donnent une durée de vie. C'est exactement le jeton de page des API gRPC, le `page_token` présenté au chapitre 39, et le principe des connexions de GraphQL, où chaque page expose un `endCursor` et un indicateur `hasNextPage`.

En REST, les collections sont renvoyées dans une **enveloppe** plutôt que sous forme de tableau nu, comme l'avait annoncé le chapitre 37. L'enveloppe laisse la place d'ajouter des métadonnées sans rupture de compatibilité :

```json
{
  "donnees": [
    { "id": 98764, "creeLe": "2026-11-10T13:58:00Z", "montant": 4990 },
    { "id": 98760, "creeLe": "2026-11-10T13:41:00Z", "montant": 1250 }
  ],
  "suivant": "eyJjcmVlTGUiOiIyMDI2LTExLTEwVDEzOjQxOjAwWiIsImlkIjo5ODc2MH0"
}
```

Quand `suivant` vaut `null`, la collection est épuisée. Une alternative répandue consiste à placer les liens de navigation dans l'en-tête HTTP `Link`, avec les relations `next` et `prev`, comme le fait par exemple l'API de GitHub. Côté frontend, ce format se branche naturellement sur une requête infinie de TanStack Query : la fonction qui calcule le paramètre de la page suivante renvoie simplement la valeur de `suivant`.

## Filtrer et trier sans s'exposer

Les filtres passent en paramètres de requête, avec des conventions qu'il vaut mieux fixer pour toute l'API : `?statut=payee&creeApres=2026-01-01&tri=-creeLe`, où le signe moins indique un tri décroissant. Plusieurs règles évitent les mauvaises surprises.

- **Une liste blanche** des champs filtrables et triables. Un paramètre de tri recopié tel quel dans une clause `ORDER BY` est une injection SQL, puisque les requêtes préparées du chapitre 27 ne protègent que les valeurs, pas les noms de colonnes. On fait donc correspondre chaque valeur autorisée à une colonne connue, et l'on rejette le reste avec une erreur explicite.
- **Des filtres adossés à des index.** Chaque combinaison de filtre et de tri exposée est une promesse de performance. Autoriser le tri sur n'importe quel champ, c'est autoriser des parcours complets de table. On expose les combinaisons que les index servent, et l'on dirige les recherches libres vers un moteur dédié.
- **Une taille de page bornée**, avec une valeur par défaut raisonnable et un maximum, par exemple cent. Sans maximum, `?taille=1000000` annule toute la pagination.
- **Le contrôle d'accès avant le filtre.** Le filtre `client_id` d'une requête ne doit jamais remplacer la vérification que l'appelant a le droit de voir ces données : c'est la porte ouverte aux IDOR du chapitre 26.

On résiste aussi à la tentation d'exposer un langage de requête générique, où le client enverrait des expressions arbitraires. C'est souple, mais chaque requête devient imprévisible en coût comme en sécurité.

## Pourquoi limiter le débit

La **limitation de débit**, ou rate limiting, plafonne le nombre de requêtes qu'un appelant peut faire dans un intervalle de temps. Elle protège le service contre la surcharge, qu'elle vienne d'une attaque, d'un robot d'aspiration ou simplement d'un client mal écrit qui appelle l'API en boucle. Elle assure l'équité entre clients, pour qu'un seul ne consomme pas toute la capacité partagée. Elle freine les attaques par force brute sur les points d'authentification, ce qui complète le stockage robuste des mots de passe vu au chapitre 32. Elle maîtrise enfin les coûts, quand chaque appel déclenche une dépense, comme un appel à un service payant.

On distingue la limitation de débit, qui raisonne sur quelques secondes ou minutes, du **quota**, qui plafonne un volume sur une longue période, par exemple dix mille appels par mois liés à une offre commerciale, et de la **limite de concurrence**, qui borne le nombre de requêtes simultanées plutôt que leur fréquence.

## Les algorithmes

La **fenêtre fixe** compte les requêtes par tranche de temps, par exemple par minute civile, et refuse au-delà de cent. Elle est triviale, mais elle laisse passer deux cents requêtes en deux secondes, cent à la fin d'une minute et cent au début de la suivante. La **fenêtre glissante** corrige ce défaut en considérant toujours les soixante dernières secondes ; on l'implémente soit en conservant l'horodatage de chaque requête, précis mais gourmand, soit en pondérant le compteur de la minute précédente, approximation suffisante en pratique.

Le **seau à jetons** est l'algorithme le plus utilisé. Chaque client dispose d'un seau d'une capacité donnée, par exemple vingt jetons, qui se remplit à un rythme régulier, par exemple dix jetons par seconde. Chaque requête consomme un jeton ; un seau vide entraîne un refus. Ce modèle autorise des rafales courtes, jusqu'à la capacité du seau, tout en imposant un débit moyen, ce qui correspond bien au comportement d'une interface qui envoie plusieurs requêtes à l'ouverture d'une page puis presque plus rien. Le **seau percé** fait l'inverse : il lisse le trafic en traitant les requêtes à rythme constant, et sert plutôt à protéger un système en aval qui ne supporte aucune rafale.

## Où compter, et sur quelle clé

La clé de limitation doit identifier l'appelant de façon fiable : la clé d'API, l'utilisateur authentifié ou le client organisationnel. L'adresse IP n'est qu'un repli pour le trafic anonyme, avec ses pièges. Derrière un NAT, comme le chapitre 2 l'a montré, des centaines d'utilisateurs d'une entreprise ou d'un opérateur mobile partagent une adresse et se bloquent mutuellement ; en IPv6, un attaquant dispose au contraire d'un bloc entier d'adresses et on limite donc par préfixe. Derrière un répartiteur de charge, il faut lire l'adresse d'origine dans un en-tête comme `X-Forwarded-For`, en ne faisant confiance qu'à la valeur ajoutée par sa propre infrastructure.

La limitation peut se faire à l'entrée, dans la passerelle d'API ou le reverse proxy présentés au chapitre 10, ce qui écarte le trafic abusif avant qu'il ne coûte quoi que ce soit, ou dans l'application, qui connaît mieux l'utilisateur et le coût réel de chaque opération. Les deux se combinent souvent : une limite large par IP en entrée, des limites fines par utilisateur dans l'application.

Avec plusieurs instances du service, un compteur en mémoire locale ne suffit plus : dix instances qui autorisent chacune cent requêtes laissent passer mille requêtes. Le compteur est alors partagé, le plus souvent dans Redis, que le chapitre 44 présente plus en détail. Une incrémentation atomique avec expiration suffit pour une fenêtre fixe ; un petit script exécuté atomiquement côté Redis implémente un seau à jetons.

Toutes les requêtes ne coûtent pas autant. Une recherche complexe ou un export pèse plus qu'une simple lecture. Les API les plus fines comptent donc des **points de coût** plutôt que des requêtes, comme l'avait annoncé le chapitre 38 pour GraphQL, où une requête profonde et large est évaluée avant exécution et débitée en conséquence.

## Répondre au client

Un refus pour excès de requêtes renvoie le code `429 Too Many Requests`, accompagné de l'en-tête `Retry-After`, qui indique en secondes, ou par une date, quand réessayer. De nombreuses API exposent aussi l'état du compteur sur chaque réponse, pour que les clients ralentissent avant d'être bloqués, avec des en-têtes du type `RateLimit-Limit`, `RateLimit-Remaining` et `RateLimit-Reset`, ou leurs anciennes variantes préfixées par `X-`.

```javascript
GET /v1/commandes?suivant=eyJjcmVlTGUi... HTTP/1.1
Host: api.exemple.test
Authorization: Bearer eyJhbGciOi...

HTTP/1.1 429 Too Many Requests
Retry-After: 12
RateLimit-Limit: 100
RateLimit-Remaining: 0
RateLimit-Reset: 12
Content-Type: application/problem+json

{"type": "https://docs.exemple.test/erreurs/debit", "title": "Trop de requêtes", "status": 429}
```

Il faut distinguer le `429`, qui dit « vous, ralentissez », du `503 Service Unavailable`, qui dit « le service est surchargé pour tout le monde », éventuellement lui aussi avec `Retry-After`. Côté client, un `429` ne se traite ni comme une erreur fatale, ni par un nouvel essai immédiat : on attend la durée indiquée, puis on réessaie avec un délai croissant et aléatoire, mécanique que le chapitre 43 détaille. Dans une interface, on réduit aussi le nombre d'appels à la source, par exemple en temporisant les requêtes d'une recherche au fil de la frappe.

## Les pièges courants

Une limite appliquée après un travail coûteux, comme la vérification d'un mot de passe ou une requête lourde en base, ne protège pas grand-chose : la limitation se place le plus tôt possible. Sur l'écran de connexion, on limite à la fois par compte et par adresse, pour bloquer l'attaque d'un compte depuis de nombreuses adresses comme celle de nombreux comptes depuis une seule. Il faut décider à l'avance du comportement si le stockage des compteurs tombe : laisser tout passer garde le service disponible mais sans protection, tout refuser le rend indisponible. Enfin, des clients qui réessaient tous au même instant après un blocage recréent la surcharge qu'on voulait éviter, d'où l'importance du délai aléatoire.

<aside class="retenir">

La pagination par décalage est simple et permet l'accès direct à une page, mais son coût croît avec la profondeur et elle produit doublons et trous sur des données vivantes. La pagination par curseur repart de la position du dernier élément, avec un critère de tri unique et un index adapté : coût constant, stabilité, mais pas d'accès direct. Le curseur reste opaque pour le client et la collection est renvoyée dans une enveloppe avec un champ `suivant`. Filtres et tris passent par une liste blanche adossée aux index, avec une taille de page bornée. La limitation de débit, le plus souvent par seau à jetons, compte par client identifié, de préférence dans un stockage partagé, éventuellement en points de coût, et répond `429` avec `Retry-After`.

</aside>
