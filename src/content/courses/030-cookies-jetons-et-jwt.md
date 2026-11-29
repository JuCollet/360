---
number: 30
title: "Cookies, jetons et JWT"
goal: "Comparer les modèles d'authentification, révocation, refresh tokens et stockage."
part: "III"
---

Après la connexion, le serveur doit reconnaître l'utilisateur à chaque requête, sans lui redemander son mot de passe. HTTP étant sans état, il faut que le navigateur présente à chaque fois une preuve. Deux grandes familles de solutions existent. Dans la première, le serveur conserve un **état de connexion** et ne donne au client qu'un identifiant opaque, le plus souvent dans un cookie. Dans la seconde, le serveur remet au client un **jeton autoportant**, qui contient lui-même les informations nécessaires et que l'on peut vérifier sans rien consulter ; le **JWT** en est le format le plus répandu. Ces deux familles sont souvent présentées comme l'ancienne et la moderne. Ce n'est pas le cas : ce sont deux compromis différents, qui se distinguent surtout sur trois points, la révocation, le passage à l'échelle et l'exposition aux attaques du navigateur.

## L'état de connexion côté serveur

À la connexion, le serveur crée un enregistrement qui décrit l'utilisateur connecté : son identifiant, ses rôles, la date de connexion, parfois l'appareil. Cet enregistrement vit en mémoire, en base ou dans un magasin clé-valeur comme Redis. Le serveur renvoie au navigateur un **identifiant de connexion** aléatoire, long et imprévisible, qui sert de clé pour retrouver l'enregistrement. À chaque requête, le navigateur renvoie l'identifiant, et le serveur relit l'état correspondant.

Ce modèle a des avantages nets. L'identifiant ne contient rien : le voler permet d'usurper la connexion, mais pas d'apprendre quoi que ce soit sur l'utilisateur. La **révocation** est immédiate : supprimer l'enregistrement suffit, et la requête suivante est refusée. On peut lister les connexions actives d'un utilisateur, en fermer une à distance, ou toutes les fermer après un changement de mot de passe. Les droits sont toujours à jour, puisqu'ils sont relus à chaque requête.

L'inconvénient est le coût de cette relecture. Chaque requête implique une lecture du stockage, et quand l'application tourne sur plusieurs instances derrière un répartiteur de charge, comme au chapitre 10, toutes doivent partager le même stockage. L'affinité de connexion, qui renvoie un utilisateur toujours vers la même instance, contourne le problème mais fragilise la répartition. En pratique, un Redis partagé absorbe sans difficulté des dizaines de milliers de lectures par seconde, et ce coût est rarement le facteur limitant d'une application web classique.

## Le cookie d'authentification

L'identifiant voyage presque toujours dans un cookie, et la sécurité du modèle dépend largement de ses attributs :

```javascript
Set-Cookie: __Host-auth=k3J9x...; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=28800
```

- `HttpOnly` interdit au JavaScript de lire le cookie : une faille XSS ne peut pas l'exfiltrer ;
- `Secure` limite son envoi aux connexions HTTPS ;
- `SameSite` limite son envoi depuis d'autres sites, comme l'a montré le chapitre 29 ;
- le préfixe `__Host-` impose `Secure`, `Path=/` et l'absence d'attribut `Domain` : le cookie est lié à l'hôte exact, et un sous-domaine compromis ne peut pas l'écraser ;
- une durée de vie raisonnable, complétée côté serveur par une expiration en cas d'inactivité et une durée maximale absolue.

Un piège classique est la **fixation de l'identifiant** : si le serveur garde, après la connexion, l'identifiant attribué au visiteur anonyme, un attaquant qui a réussi à imposer cet identifiant à la victime, par exemple par un lien ou un sous-domaine, se retrouve connecté avec elle. La règle est simple : on génère un nouvel identifiant à chaque connexion et à chaque élévation de privilèges, et l'on détruit l'ancien.

## Les jetons autoportants et le JWT

Un **JWT** (JSON Web Token) contient lui-même les informations, en trois parties encodées en Base64URL et séparées par des points :

```javascript
en-tête.charge.signature

en-tête   {"alg":"RS256","typ":"JWT","kid":"cle-2026-10"}
charge    {"iss":"https://auth.exemple.com","sub":"42","aud":"api-commandes",
           "role":"user","iat":1767222000,"exp":1767222900}
signature (octets signés sur en-tête.charge, encodés en Base64URL)
```

La **charge** porte des affirmations appelées *claims* : `sub` identifie l'utilisateur, `iss` l'émetteur, `aud` le destinataire prévu, `exp` l'expiration, `iat` la date d'émission. La **signature** garantit que rien n'a été modifié depuis l'émission. Point essentiel : un JWT est **signé, pas chiffré**. Base64URL est un encodage, pas une protection, et n'importe qui peut lire la charge. On n'y met donc ni donnée confidentielle ni information personnelle superflue. Le format chiffré existe (JWE), mais il est rarement nécessaire.

L'avantage du jeton autoportant est qu'il se vérifie **localement** : chaque service qui connaît la clé de vérification valide le jeton sans appel réseau ni stockage partagé. C'est précieux quand plusieurs services indépendants, parfois développés par des équipes différentes, doivent reconnaître le même utilisateur, ou quand le jeton est émis par un fournisseur d'identité externe, comme on le verra au chapitre 31.

## Bien vérifier un JWT

La vérification d'un JWT a été la source de nombreuses failles, presque toujours parce que le serveur faisait confiance à l'en-tête du jeton, c'est-à-dire à une donnée fournie par l'attaquant :

- **imposer l'algorithme attendu** et refuser tout autre. L'algorithme `none`, qui signifie « pas de signature », a été accepté par des bibliothèques mal configurées ;
- **éviter la confusion d'algorithmes** : si un serveur attend `RS256` mais accepte `HS256`, un attaquant peut signer un jeton en HMAC avec la clé **publique** du serveur comme secret, et la bibliothèque le validera ;
- **vérifier les claims** : `exp` (avec une petite tolérance de décalage d'horloge), `nbf` s'il est présent, `iss` pour l'émetteur attendu et `aud` pour que le jeton soit bien destiné à ce service. Sans contrôle de `aud`, un jeton émis pour un autre service est accepté ;
- **traiter `kid` avec prudence** : cet identifiant de clé sert à choisir la clé publique dans un ensemble publié (JWKS). Il doit désigner une clé de la liste connue, jamais un fichier ou une URL arbitraire.

Quand plusieurs services vérifient les jetons, on préfère une **signature asymétrique** (`RS256`, `ES256`, `EdDSA`) : seul l'émetteur détient la clé privée, les services n'ont que la clé publique et ne peuvent pas fabriquer de jetons. Avec `HS256`, tous les vérificateurs partagent le secret de signature, et chacun peut donc en émettre. Le fonctionnement des signatures est détaillé au chapitre 33.

## Le problème de la révocation

L'inconvénient majeur du JWT découle de son principal avantage. Puisque le serveur ne consulte rien, il ne peut pas apprendre qu'un jeton a été retiré : un JWT reste **valide jusqu'à son expiration**, même après la déconnexion de l'utilisateur, le changement de son mot de passe ou la suppression de son compte. Les rôles inscrits dans la charge peuvent aussi être périmés : un administrateur rétrogradé le reste tant que son jeton vit.

Plusieurs parades existent, et toutes réintroduisent un peu d'état. On peut tenir une **liste de refus** des identifiants de jetons révoqués (claim `jti`), consultée à chaque requête et conservée jusqu'à l'expiration des jetons concernés. On peut stocker une **version** par utilisateur, incrémentée à chaque déconnexion globale, et refuser les jetons portant une version plus ancienne. On peut enfin **interroger l'émetteur** : avec un jeton opaque, le service appelle un point d'introspection qui dit si le jeton est actif. Mais à chaque fois, on revient vers une consultation par requête, ce qui retire une partie de l'intérêt du jeton autoportant. La parade la plus courante reste donc de **raccourcir la durée de vie**.

## Jeton d'accès court et refresh token

La combinaison habituelle sépare deux rôles :

- un **jeton d'accès** de courte durée, de cinq à quinze minutes, envoyé avec chaque requête et vérifié localement. S'il est volé, la fenêtre d'exploitation est limitée ;
- un **refresh token** de longue durée, enregistré côté serveur donc révocable, utilisé uniquement auprès de l'émetteur pour obtenir un nouveau jeton d'accès.

La révocation n'est plus immédiate, mais elle prend effet au plus tard à l'expiration du jeton d'accès en cours, ce qui est acceptable dans la plupart des contextes. Le refresh token, lui, est consulté à chaque renouvellement : c'est là que l'état revient, une fois toutes les quelques minutes plutôt qu'à chaque requête.

La **rotation** renforce ce schéma : chaque utilisation du refresh token en délivre un nouveau et invalide l'ancien. Si un ancien refresh token est présenté à nouveau, c'est que deux parties le détiennent, l'utilisateur légitime et un voleur. Le serveur ne sait pas laquelle est légitime, alors il révoque **toute la chaîne** issue de la même connexion, et l'utilisateur doit se reconnecter. Il faut prévoir une courte tolérance pour les requêtes parallèles d'un même client, qui peuvent présenter le même jeton à quelques millisecondes d'intervalle.

## Où stocker les jetons dans le navigateur

Côté frontend, la question du stockage se pose dès qu'une application monopage manipule elle-même des jetons :

- **`localStorage`** : simple et persistant, mais lisible par tout JavaScript exécuté sur la page. Une seule faille XSS, ou une dépendance compromise, suffit pour exfiltrer le jeton, que l'attaquant pourra utiliser depuis sa propre machine jusqu'à son expiration ;
- **la mémoire de l'application**, par exemple une variable dans un module ou un contexte React : moins exposée, car un script injecté doit trouver la variable au lieu de lire une clé connue, mais le jeton est perdu au rechargement et doit être renouvelé, généralement grâce à un refresh token placé dans un cookie ;
- **un cookie `HttpOnly`** : le JavaScript ne peut pas le lire, donc un XSS ne peut pas l'exfiltrer. En revanche, l'authentification redevient **ambiante** : le navigateur joint le cookie automatiquement, et la protection contre le CSRF du chapitre 29 redevient nécessaire.

Aucune option ne protège complètement contre le XSS. Avec un cookie `HttpOnly`, le script injecté ne vole pas le jeton, mais il peut toujours envoyer des requêtes depuis la page de la victime, avec ses droits, tant qu'elle reste ouverte. La différence porte sur la durée et le lieu de l'attaque : dans un cas l'attaquant repart avec un jeton réutilisable, dans l'autre il doit agir pendant que la victime est sur la page. La vraie défense contre le XSS reste celle du chapitre 28 : échappement, CSP, hygiène des dépendances.

## Le BFF

L'architecture **BFF** (Backend For Frontend) tranche la question en sortant les jetons du navigateur. Un petit backend, servi sur la même origine que l'application, mène les échanges avec le fournisseur d'identité, conserve les jetons d'accès et de rafraîchissement côté serveur, et ne donne au navigateur qu'un cookie d'authentification `HttpOnly`, `Secure`, `SameSite`. Les appels à l'API passent par ce backend, qui ajoute le jeton d'accès avant de relayer la requête. Pour le frontend, cela ressemble à un proxy de développement qui serait resté en production : le code React appelle des routes relatives et ne voit jamais de jeton. C'est l'approche aujourd'hui recommandée pour les applications monopages qui manipulent des jetons sensibles.

## Pièges d'architecture

Quelques erreurs reviennent souvent. La première consiste à adopter des JWT de longue durée pour une application web servie par un seul backend : on paie la difficulté de révocation sans profiter de la vérification distribuée. La deuxième est de faire grossir la charge, avec les permissions détaillées, le profil ou les préférences : le jeton alourdit chaque requête, peut dépasser la taille maximale d'un en-tête ou d'un cookie, et fige des informations qui changent. La troisième est de confondre déconnexion et suppression locale : effacer le jeton dans le navigateur ne l'invalide pas, et une copie volée reste utilisable. Une déconnexion sérieuse révoque le refresh token côté serveur. Enfin, un jeton ne doit jamais apparaître dans une URL, où il finit dans l'historique, les journaux des serveurs et l'en-tête `Referer`.

## Comment choisir

Pour une application web servie par son propre backend, l'authentification par cookie avec état côté serveur reste le choix le plus simple et le plus sûr : révocation immédiate, rien de lisible côté client, et une protection CSRF que les frameworks fournissent. Les JWT trouvent leur intérêt quand plusieurs services indépendants doivent vérifier l'identité sans dépendre d'un stockage commun, quand l'identité vient d'un fournisseur externe, ou pour des clients non navigateurs comme les applications mobiles et les appels entre services. Dans ce cas, on les garde courts, on les vérifie strictement, et on confie la durée longue à un refresh token révocable.

<aside class="key-takeaways">

Un état de connexion côté serveur se révoque instantanément mais impose une lecture par requête ; un JWT se vérifie localement mais reste valide jusqu'à son expiration. Le JWT est signé, pas chiffré : sa charge est lisible par tous. Le serveur impose l'algorithme et vérifie `exp`, `iss` et `aud`. Le couple jeton d'accès court et refresh token révocable, avec rotation et détection de réutilisation, limite le problème de révocation. Dans le navigateur, un cookie `HttpOnly` empêche l'exfiltration par XSS au prix d'une protection CSRF, et le BFF retire complètement les jetons du navigateur.

</aside>
