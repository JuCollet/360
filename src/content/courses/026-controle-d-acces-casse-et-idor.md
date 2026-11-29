---
number: 26
title: "Contrôle d'accès cassé et IDOR"
goal: "Comprendre la faille n°1 de l'OWASP et pourquoi le frontend ne protège rien."
part: "III"
---

Le contrôle d'accès répond à une question simple : **cet utilisateur a-t-il le droit de faire cette action sur cette ressource ?** Il occupe la première place du Top 10 de l'OWASP présenté au chapitre 25, et ce n'est pas un hasard. Contrairement à l'injection ou au XSS, il ne peut pas être automatisé par un framework : les règles dépendent du métier (qui peut voir quelle facture, qui peut valider quelle commande), et chaque nouvelle route est une occasion de les oublier. Une seule route oubliée suffit à exposer toutes les données d'une table.

## Authentification et autorisation

Deux notions sont souvent confondues, alors qu'elles répondent à des questions différentes :

- l'**authentification** établit **qui** est l'utilisateur, par un mot de passe, un jeton, un certificat ou une clé d'API ;
- l'**autorisation** décide **ce qu'il a le droit de faire**, une fois son identité connue.

Une API peut avoir une authentification irréprochable et une autorisation inexistante : chaque requête vient bien d'un utilisateur connecté, avec un jeton valide et signé, mais personne ne vérifie que les données demandées lui appartiennent. C'est exactement la situation que l'on rencontre dans la majorité des failles de contrôle d'accès.

Les codes HTTP reflètent cette distinction. Le code **401 Unauthorized**, malgré son nom, signifie « non authentifié » : l'identité est absente ou invalide, il faut se connecter. Le code **403 Forbidden** signifie « authentifié, mais pas autorisé » : le serveur sait qui fait la demande et refuse. Le code **404 Not Found** peut aussi servir à masquer l'existence d'une ressource, comme on le verra plus loin.

## L'IDOR, la forme la plus courante

Une **IDOR** (Insecure Direct Object Reference) se produit quand l'application utilise un identifiant fourni par le client pour accéder à un objet, sans vérifier que l'utilisateur y a droit.

```javascript
GET /api/factures/1042     → la facture de l'utilisateur connecté
GET /api/factures/1043     → la facture d'un autre client
```

Le serveur a reçu un jeton valide, il cherche la facture 1043 en base et la renvoie. Il suffit à l'attaquant de faire défiler les numéros avec un petit script pour récupérer toutes les factures. L'OWASP appelle aussi ce cas **BOLA** (Broken Object Level Authorization) : c'est la première entrée de son Top 10 dédié aux API. L'identifiant peut se trouver dans le chemin, dans un paramètre de requête, dans le corps JSON ou dans un en-tête : la faille est la même.

Le code fautif ressemble souvent à ceci, dans un contrôleur Spring :

```java
@GetMapping("/api/factures/{id}")
public Facture lire(@PathVariable Long id) {
    return factures.findById(id).orElseThrow(NotFound::new);
}
```

La correction consiste à **filtrer par propriétaire dans la requête elle-même**, à partir de l'identité établie par le serveur et non d'un paramètre envoyé par le client :

```java
@GetMapping("/api/factures/{id}")
public Facture lire(@PathVariable Long id, Authentication auth) {
    Long client = utilisateurCourant(auth).clientId();
    return factures.findByIdAndClientId(id, client)
                   .orElseThrow(NotFound::new);
}
```

```sql
SELECT * FROM factures
WHERE id = :id AND client_id = :client_courant
```

Filtrer dans la requête plutôt que charger l'objet puis comparer a deux avantages : on ne peut pas oublier la comparaison, et l'objet d'un autre utilisateur ne transite jamais par la mémoire de l'application.

## 403 ou 404 ?

Quand la ligne n'existe pas pour ce client, on répond **404**. Répondre 403 confirmerait à l'attaquant que la facture 1043 existe, ce qui lui permet de cartographier les ressources, d'estimer le nombre de clients ou de cibler un compte précis. Avec un 404, une ressource inexistante et une ressource interdite sont indiscernables. Le 403 reste approprié quand l'existence de la ressource n'est pas un secret, par exemple une page d'administration connue de tous, ou quand l'utilisateur a besoin de comprendre qu'il lui manque un droit pour le demander.

## Les identifiants aléatoires ne suffisent pas

Remplacer les identifiants séquentiels par des UUID aléatoires rend la devinette beaucoup plus difficile : on ne peut plus énumérer 1042, 1043, 1044. C'est une bonne pratique, qui évite aussi de révéler le volume d'activité. Mais cela ne remplace pas la vérification. Les identifiants fuient de bien des manières : dans les journaux, dans les URL partagées par courriel, dans l'historique du navigateur, dans les réponses d'autres routes (une liste de commentaires qui contient l'identifiant de chaque auteur), ou par un ancien collaborateur qui les a conservés. Un UUID protège par l'obscurité, pas par le contrôle d'accès : le jour où il fuit, la ressource est ouverte.

## Les autres variantes

- **Escalade verticale** : un utilisateur ordinaire atteint une fonction réservée à un rôle supérieur. Typiquement, l'interface cache le bouton « Supprimer l'utilisateur », mais la route `DELETE /api/admin/utilisateurs/:id` ne vérifie que l'authentification. L'OWASP parle de **BFLA** (Broken Function Level Authorization) pour les API.
- **Escalade horizontale** : un utilisateur agit sur les données d'un autre utilisateur de même niveau. L'IDOR en est le cas typique.
- **Contrôle seulement sur la liste** : `GET /commandes` filtre bien par utilisateur, mais `GET /commandes/:id`, `PUT /commandes/:id` et `DELETE /commandes/:id` ne le font pas. Les routes de modification et d'export sont les plus souvent oubliées, parce qu'elles sont moins testées que la page principale.
- **Confiance dans un paramètre client** : un champ `isAdmin` dans le corps de la requête, un identifiant d'utilisateur lu dans un paramètre au lieu de l'identité établie côté serveur, ou un rôle lu dans un JWT dont la signature n'est pas vérifiée. Le chapitre 30 revient sur la validation des jetons.
- **Parcours de chemin** (path traversal) : un paramètre `fichier=../../etc/passwd` permet de sortir du dossier autorisé. On résout le chemin final et on vérifie qu'il reste dans le dossier prévu, ou mieux, on n'accepte qu'un identifiant que le serveur associe lui-même à un fichier.
- **Contournement d'un parcours** : une étape d'un processus en plusieurs écrans (paiement, validation) peut être appelée directement sans passer par les précédentes. Le serveur doit vérifier l'état de l'objet, pas supposer que le client a suivi l'ordre prévu.
- **SSRF**, rattachée à cette catégorie depuis 2025 : une fonction qui télécharge une image depuis une URL fournie par l'utilisateur peut être détournée vers `http://localhost:8080/admin` ou vers le service de métadonnées d'un fournisseur cloud, qui distribue des identifiants. Le serveur dispose d'accès réseau que l'utilisateur n'a pas ; on filtre les destinations par liste blanche et on bloque les adresses internes.

## L'affectation de masse

L'**affectation de masse** (mass assignment) mérite une section à part, car elle touche de près le code moderne. Beaucoup de frameworks permettent de recopier tout le corps JSON d'une requête dans un objet en une ligne. L'attaquant n'a alors qu'à ajouter un champ que l'interface n'envoie jamais :

```javascript
PATCH /api/profil
{ "nom": "Dupont", "role": "admin", "credits": 999999 }
```

Si l'API fusionne aveuglément ce corps dans l'utilisateur en base, l'escalade est faite. La protection consiste à n'accepter qu'une **liste explicite de champs** : un DTO dédié en Java, avec seulement les propriétés modifiables, ou un schéma de validation côté Node. Avec Zod, un objet strict rejette tout champ inconnu :

```javascript
const MajProfil = z.object({
  nom: z.string().max(100),
  langue: z.enum(["fr", "nl", "en"]),
}).strict();

const donnees = MajProfil.parse(req.body);
```

Le même raisonnement s'applique aux réponses : renvoyer l'entité complète expose parfois des champs internes (hachage du mot de passe, notes privées, indicateurs). Un DTO de sortie limite ce qui part vers le client.

## Les pièges de l'architecture

Certaines architectures multiplient les occasions d'oublier une vérification. Avec **GraphQL**, une même donnée peut être atteinte par plusieurs chemins : une facture protégée sur la requête `facture(id)` peut rester accessible à travers `client { factures }` ou une relation imbriquée. L'autorisation doit donc se faire au niveau de chaque résolveur, ou mieux dans la couche métier qu'ils appellent tous. Dans une architecture en **microservices**, un service interne fait souvent confiance à tout appel venant du réseau interne ; si la passerelle vérifie les droits mais qu'un service est joignable autrement, ou qu'une SSRF permet de l'appeler, la protection disparaît. Chaque service devrait vérifier l'identité propagée, par exemple un jeton signé transmis de service en service. Enfin, les **caches** peuvent trahir l'autorisation : une réponse personnelle mise en cache par un CDN sans tenir compte de l'utilisateur sera servie au visiteur suivant. Les réponses authentifiées portent un en-tête `Cache-Control: private` ou `no-store`.

## Pourquoi le frontend ne protège rien

En React, il est naturel de masquer un menu d'administration avec une condition sur le rôle, ou de protéger une route avec un composant `<RequireAdmin>` qui redirige vers l'accueil. C'est utile pour l'ergonomie : l'utilisateur ne voit pas d'options qu'il ne peut pas utiliser. Mais le code JavaScript est entièrement sous le contrôle de l'utilisateur. Il peut modifier l'état d'un composant dans les outils de développement, réécrire une réponse avec un proxy pour se faire passer pour administrateur aux yeux de l'interface, ou simplement appeler l'API directement en copiant une requête. Les routes protégées du routeur ne protègent que l'affichage ; le bundle livré contient d'ailleurs souvent le code des pages d'administration.

La règle est simple : le frontend **affiche** les permissions, le backend les **applique**. Une bonne pratique consiste à faire renvoyer par le serveur la liste des actions permises sur une ressource (par exemple un champ `actions: ["lire", "commenter"]`), que l'interface utilise pour afficher ou masquer les boutons. La décision reste ainsi au serveur, et l'interface ne réimplémente pas les règles métier.

## Bien construire l'autorisation

- **Refuser par défaut** : une route sans règle explicite est fermée. Une configuration Spring Security où toute requête exige une authentification et un rôle, sauf exception déclarée, applique ce principe. Le danger d'une approche inverse, où l'on ajoute une vérification route par route, est que l'oubli ouvre la porte.
- **Centraliser** : une couche unique, un service ou une bibliothèque de politiques, qui répond à la question « cet utilisateur peut-il faire X sur Y ? ». Des règles dispersées dans chaque contrôleur finissent par diverger.
- **Choisir un modèle** : le **RBAC** (Role-Based Access Control) attribue les droits par rôle, simple mais rigide ; l'**ABAC** (Attribute-Based Access Control) évalue des règles sur des attributs de l'utilisateur, de la ressource et du contexte (« un manager peut valider les notes de frais de son équipe, sous 5 000 euros, en heures ouvrées ») ; le **ReBAC** (Relationship-Based Access Control) déduit les droits des relations entre objets, comme dans un service de partage de documents où l'on hérite des droits d'un dossier parent. En pratique, on combine souvent un rôle et une vérification de propriété.
- **Isoler les clients** : dans une application multiclient, chaque requête doit être limitée au client courant. Certaines bases, comme PostgreSQL avec la sécurité au niveau des lignes (row-level security), permettent d'appliquer ce filtre dans la base elle-même, en défense en profondeur.
- **Tester** : des tests automatisés qui, pour chaque route, se connectent en tant qu'utilisateur A et tentent de lire, modifier et supprimer les ressources de l'utilisateur B. Ces tests sont faciles à écrire et attrapent la plupart des régressions.
- **Journaliser les refus** : une série de 403 ou de 404 sur des identifiants consécutifs signale une énumération en cours. Sans journal ni alerte, elle passe inaperçue.

<aside class="key-takeaways">

L'authentification dit qui est l'utilisateur, l'autorisation ce qu'il peut faire. L'IDOR consiste à accéder à un objet en changeant son identifiant, faute de vérification de propriété ; les UUID la rendent plus difficile sans la corriger. La correction se fait côté serveur, sur chaque route, en refusant par défaut, en filtrant par propriétaire dans la requête et en répondant 404 pour ne pas révéler l'existence d'une ressource. L'affectation de masse se bloque par une liste explicite de champs acceptés. Masquer un bouton n'a jamais protégé une API : l'interface affiche les droits, le serveur les applique.

</aside>
