---
number: 118
title: "Serveurs MCP distants : transports et OAuth"
goal: "JSON-RPC, Streamable HTTP, serveurs avec ou sans état, flux OAuth et conception des outils : les serveurs MCP accessibles à distance."
part: "XIII"
---

Le chapitre 111 a présenté MCP du point de vue de son architecture : un hôte, des clients, des serveurs qui exposent des outils, des ressources et des prompts, le tout porté par des messages JSON-RPC. Il a aussi distingué deux transports, stdio pour un serveur lancé sur la machine de l'utilisateur et Streamable HTTP pour un serveur joignable par le réseau. Ce chapitre s'attarde sur le second cas, celui des serveurs distants : comment les messages circulent sur HTTP, ce que change le fait de garder ou non un état de connexion côté serveur, comment un tel serveur s'intègre derrière un répartiteur ou un proxy inverse, et surtout comment il authentifie ses utilisateurs avec OAuth 2.1. On termine par la conception des outils d'un serveur exposé à des inconnus et par les pièges les plus fréquents.

## Du serveur local au serveur distant

Un serveur stdio est un simple processus enfant de l'hôte. Il hérite des droits de l'utilisateur, lit ses fichiers et utilise les identifiants déjà présents sur la machine. Il n'a pas besoin d'authentification, puisqu'il ne parle qu'à son parent par l'entrée et la sortie standard, au sens du chapitre 77. Ce modèle convient aux outils de développement, mais il impose d'installer et de mettre à jour le serveur sur chaque poste, et il ne fonctionne pas pour un assistant utilisé depuis un navigateur ou un téléphone.

Un serveur distant inverse ces propriétés. Il est installé une fois, mis à jour en un seul endroit et utilisable depuis n'importe quel hôte compatible. En contrepartie, il est exposé au réseau : il doit savoir qui l'appelle, au nom de qui, avec quels droits, et résister aux requêtes de clients qu'il ne connaît pas. C'est exactement le problème d'une API publique, avec une particularité : le client est un programme piloté par un modèle de langage, ce qui ajoute les risques du chapitre 113.

## Rappel : les messages JSON-RPC

Quel que soit le transport, les messages restent les mêmes. Une requête porte un identifiant, une méthode et des paramètres ; la réponse reprend l'identifiant avec un résultat ou une erreur ; une notification n'a pas d'identifiant et n'attend pas de réponse. La conversation commence par une initialisation où client et serveur négocient la version du protocole et leurs capacités, puis le client liste les outils et les appelle.

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "method": "tools/call",
  "params": {
    "name": "chercher_recettes",
    "arguments": {"ingredient": "poireau", "max": 5}
  }
}
```

Le serveur peut aussi envoyer ses propres requêtes au client, par exemple pour demander une précision à l'utilisateur ou pour solliciter le modèle de l'hôte, et des notifications, comme une progression ou un changement de la liste d'outils. Le transport doit donc permettre les échanges dans les deux sens, ce qui est naturel avec stdio et demande un peu d'ingénierie avec HTTP.

## Le transport Streamable HTTP

Streamable HTTP, introduit dans la spécification en 2025, remplace un premier transport qui imposait deux points d'entrée, un pour envoyer et un flux Server-Sent Events permanent pour recevoir. Le serveur expose désormais un seul point d'entrée, par exemple `/mcp`. Le client y envoie chaque message JSON-RPC par une requête POST et annonce qu'il accepte deux formats de réponse.

```javascript
POST /mcp HTTP/1.1
Host: recettes.exemple.test
Content-Type: application/json
Accept: application/json, text/event-stream
MCP-Protocol-Version: 2025-06-18
Authorization: Bearer eyJhbGciOiJSUzI1NiIs...

{"jsonrpc":"2.0","id":7,"method":"tools/call", ...}
```

Le serveur choisit. Pour une réponse rapide, il renvoie un simple corps JSON. Pour un outil long, il ouvre un flux Server-Sent Events, le mécanisme du chapitre 9, sur lequel il peut envoyer des notifications de progression, voire des requêtes au client, avant le message final qui porte la réponse ; le flux se ferme ensuite. Une notification ou une réponse envoyée par le client reçoit un simple 202 Accepted. Le client peut aussi ouvrir, par une requête GET sur le même point d'entrée, un flux d'écoute pour les messages que le serveur voudrait envoyer spontanément. Les événements peuvent porter un identifiant, ce qui permet de reprendre un flux interrompu avec l'en-tête `Last-Event-ID`, comme au chapitre 71.

L'en-tête `MCP-Protocol-Version` rappelle à chaque requête la version négociée à l'initialisation. Il permet au serveur de répondre correctement à des clients de générations différentes et de refuser proprement une version qu'il ne connaît pas.

## Avec ou sans état de connexion

Un serveur Streamable HTTP peut fonctionner de deux façons. Dans le mode **avec état**, il attribue à l'initialisation un identifiant de connexion MCP que le client renvoie ensuite dans un en-tête à chaque requête. Le serveur garde en mémoire ce qui a été négocié, les abonnements aux ressources, les requêtes en cours, et peut retrouver le bon flux pour envoyer une notification. C'est confortable, mais cela rattache le client à une instance précise : derrière un répartiteur, il faut soit l'affinité de connexion du chapitre 101, soit un stockage partagé de cet état, par exemple dans Redis. Un redémarrage ou une mise à jour progressive perd les connexions en cours, et le client doit se réinitialiser.

Dans le mode **sans état**, chaque requête POST se suffit à elle-même : le serveur l'authentifie, la traite et répond, sans rien conserver entre deux requêtes. Il ne peut alors pas envoyer de message spontané au client ni suivre d'abonnement, mais il redevient une application sans état au sens du chapitre 101 : n'importe quelle instance peut répondre, la montée en nombre est triviale, et les déploiements ne coupent rien. Pour un serveur qui expose surtout des outils, ce qui est le cas le plus courant, le mode sans état est le bon choix par défaut. On ne passe au mode avec état que si l'on a vraiment besoin de notifications serveur, d'abonnements ou d'échanges qui s'étendent sur plusieurs requêtes.

## Déployer derrière l'infrastructure HTTP

Un serveur MCP distant est une application web comme les autres, et il hérite des pièges de l'infrastructure HTTP. Les flux Server-Sent Events supportent mal les intermédiaires qui mettent les réponses en mémoire tampon : un proxy inverse ou un CDN qui attend la fin de la réponse avant de la transmettre transforme une progression en silence, puis en tout d'un coup. Il faut désactiver ce tampon pour le point d'entrée, comme pour le streaming des réponses de modèle au chapitre 114. Les délais d'inactivité des répartiteurs, souvent de 60 secondes, coupent les flux longs : on envoie des commentaires de maintien en vie ou l'on allonge le délai pour cette route. La compression peut, elle aussi, retenir les données.

Le serveur doit vérifier l'en-tête `Origin` des requêtes et refuser les origines inattendues. Cette règle protège surtout les serveurs HTTP qui tournent sur le poste de l'utilisateur : sans elle, une page web malveillante pourrait, par une attaque de rebinding DNS, faire envoyer des requêtes à un serveur attaché sur l'interface de bouclage. Pour la même raison, un serveur local s'attache sur `127.0.0.1` et non sur toutes les interfaces, comme au chapitre 81. Enfin, HTTPS est obligatoire pour tout serveur distant.

## Pourquoi OAuth

Un serveur distant agit au nom d'un utilisateur : il lit ses recettes, son agenda, ses tickets. Il faut donc que l'utilisateur prouve son identité et consente à ce que tel client agisse pour lui, sans jamais confier son mot de passe au client. C'est exactement le problème résolu par OAuth, présenté au chapitre 31 : l'utilisateur s'authentifie auprès d'un serveur d'autorisation, qui délivre au client un jeton d'accès limité dans sa portée et dans le temps.

La spécification MCP s'appuie sur OAuth 2.1, qui consolide les bonnes pratiques d'OAuth 2.0 : flux par code d'autorisation obligatoire avec PKCE, disparition du flux implicite, redirections comparées à l'identique. Dans ce schéma, le serveur MCP joue le rôle de **serveur de ressources** : il ne délivre pas les jetons, il les vérifie. Le serveur d'autorisation peut être un fournisseur d'identité existant ou un composant intégré au même service. Le client MCP, lui, est un client OAuth public, sans secret, puisqu'il tourne souvent sur le poste de l'utilisateur ou dans une application qu'on ne peut pas considérer comme confidentielle.

La particularité de MCP est que le client ne connaît pas le serveur à l'avance. Un hôte comme un assistant de bureau peut se connecter à n'importe quel serveur dont l'utilisateur colle l'adresse. Tout doit donc se découvrir automatiquement : où est le serveur d'autorisation, comment s'y enregistrer, quelles portées demander.

## Découvrir le serveur d'autorisation

La découverte commence par un refus. Le client envoie sa première requête sans jeton ; le serveur MCP répond 401 avec un en-tête `WWW-Authenticate` qui indique où trouver ses métadonnées de ressource protégée.

```javascript
HTTP/1.1 401 Unauthorized
WWW-Authenticate: Bearer resource_metadata=
  "https://recettes.exemple.test/.well-known/
  oauth-protected-resource"
```

Ce document, défini par une norme dédiée aux métadonnées de ressources protégées, dit au client quels serveurs d'autorisation sont acceptés et quelles portées existent.

```json
{
  "resource": "https://recettes.exemple.test/mcp",
  "authorization_servers": ["https://auth.exemple.test"],
  "scopes_supported": ["recettes:lire", "recettes:ecrire"],
  "bearer_methods_supported": ["header"]
}
```

Le client lit ensuite les métadonnées du serveur d'autorisation, publiées sous un chemin `/.well-known/` normalisé, ou le document de découverte d'OpenID Connect : il y trouve l'adresse d'autorisation, l'adresse d'obtention des jetons, les méthodes PKCE acceptées et la façon d'enregistrer un client.

## Enregistrer le client

Dans une intégration OAuth classique, le développeur enregistre son application à la main dans la console du fournisseur et reçoit un identifiant de client. C'est impossible ici, puisque des milliers d'hôtes peuvent rencontrer des milliers de serveurs. Trois mécanismes coexistent. L'**enregistrement dynamique** permet au client de s'inscrire lui-même par un appel d'API, en déclarant son nom et ses adresses de redirection ; simple à mettre en œuvre, il laisse n'importe qui créer des clients et oblige le serveur d'autorisation à les stocker. Les révisions récentes de la spécification privilégient un **document de métadonnées du client** : l'identifiant du client est une URL HTTPS qui pointe vers un document JSON décrivant le client, que le serveur d'autorisation va lire. Il n'y a plus de base de clients à gérer, et l'identité du client est rattachée à un domaine. Enfin, un identifiant préenregistré reste possible quand client et serveur se connaissent, par exemple dans une entreprise.

Quel que soit le mécanisme, l'écran de consentement doit afficher clairement le nom du client et ce qu'il demande, car un client malveillant peut choisir un nom trompeur.

## Le flux d'autorisation complet

Une fois le serveur d'autorisation connu et le client identifié, le flux est celui du code d'autorisation avec PKCE vu au chapitre 31, avec un paramètre supplémentaire, `resource`, qui désigne le serveur MCP visé.

```javascript
Client MCP        Serveur MCP     Serveur d'autorisation
 │ POST /mcp         │                     │
 ├──────────────────►│                     │
 │ 401 + métadonnées │                     │
 │◄──────────────────┤                     │
 │ lit les métadonnées puis s'identifie    │
 │ ouvre le navigateur : authorize         │
 │   code_challenge + resource             │
 ├────────────────────────────────────────►│
 │      connexion et consentement de       │
 │      l'utilisateur                      │
 │ redirection avec un code                │
 │◄────────────────────────────────────────┤
 │ POST token : code + code_verifier       │
 ├────────────────────────────────────────►│
 │ jeton d'accès (aud = serveur MCP)       │
 │◄────────────────────────────────────────┤
 │ POST /mcp + Bearer                      │
 ├──────────────────►│                     │
```

Le paramètre `resource`, issu d'une norme sur les indicateurs de ressource, demande au serveur d'autorisation de délivrer un jeton dont l'audience est ce serveur MCP précis et aucun autre. C'est ce qui empêche un jeton obtenu pour un serveur d'être rejoué sur un autre. Le client conserve ensuite le jeton d'accès, de courte durée, et le jeton de rafraîchissement, et les renouvelle sans réafficher le consentement.

Si un outil demande une portée que le jeton ne possède pas, le serveur répond 403 avec un `WWW-Authenticate` qui précise la portée manquante. Le client peut alors relancer le flux pour obtenir une autorisation élargie, au moment où elle devient nécessaire, plutôt que de tout demander au départ.

## Valider le jeton côté serveur MCP

Le serveur MCP vérifie chaque requête : signature du jeton avec les clés publiques du serveur d'autorisation, expiration, émetteur attendu et surtout **audience** égale à sa propre adresse canonique. Les notions de signature, de claims et de rotation des clés sont celles des chapitres 30 et 34. Un jeton opaque se vérifie de la même façon par un appel d'introspection au serveur d'autorisation.

```javascript
import { createRemoteJWKSet, jwtVerify } from "jose";

const cles = createRemoteJWKSet(
  new URL("https://auth.exemple.test/jwks"));

async function authentifier(req: Request) {
  const jeton = req.headers.get("authorization")
    ?.replace(/^Bearer /, "");
  if (!jeton) throw new NonAuthentifie();
  const { payload } = await jwtVerify(jeton, cles, {
    issuer: "https://auth.exemple.test",
    audience: "https://recettes.exemple.test/mcp",
  });
  return { utilisateur: payload.sub,
           portees: String(payload.scope).split(" ") };
}
```

L'identité ainsi obtenue alimente le contexte de chaque appel d'outil. Comme au chapitre 117, les outils ne prennent jamais l'identifiant de l'utilisateur en argument : il vient du jeton, et chaque outil vérifie les portées et les droits sur les données qu'il touche, ce qui évite les IDOR du chapitre 26.

## Le serveur MCP qui appelle d'autres API

Un serveur MCP sert souvent de façade à une autre API : un service de tickets, un agenda, une base de recettes. La tentation est de faire suivre tel quel le jeton reçu du client. La spécification l'interdit : ce jeton a pour audience le serveur MCP, pas l'API en aval, et l'accepter ailleurs reviendrait à ignorer la vérification d'audience. Le serveur MCP qui transmet les jetons qu'il reçoit devient en outre un adjoint confus, au sens du chapitre 94 : il prête son autorité à des requêtes qu'il ne contrôle pas.

Le serveur doit donc obtenir ses propres jetons pour l'API en aval, soit par un échange de jeton auprès du serveur d'autorisation, soit par un second flux OAuth où l'utilisateur autorise le serveur MCP auprès de cette API. Il les stocke chiffrés, associés à l'utilisateur, comme tout secret du chapitre 34.

## Concevoir les outils d'un serveur distant

Les principes du chapitre 111 s'appliquent, avec quelques accents propres aux serveurs publics. Les outils sont orientés tâche et peu nombreux, car chaque définition coûte des tokens à chaque appel du modèle, chez tous les utilisateurs. Leurs descriptions sont stables : un client prudent épingle la liste des outils approuvés et signale tout changement, comme le recommandait le chapitre 113, et un serveur qui modifie souvent ses descriptions habitue les utilisateurs à tout accepter. Les outils indiquent s'ils sont en lecture seule, destructifs ou idempotents grâce aux annotations prévues par le protocole, que l'hôte peut utiliser pour décider d'une confirmation, sans s'y fier aveuglément puisqu'elles viennent du serveur.

Les résultats sont concis et paginés, avec des erreurs lisibles qui expliquent comment corriger. Les outils qui modifient des données acceptent une clé d'idempotence ou sont conçus pour supporter un nouvel essai, puisque le client peut renvoyer une requête dont il n'a pas reçu la réponse. Le serveur applique une limitation de débit par utilisateur et par client, comme au chapitre 41, car un agent en boucle peut l'appeler des centaines de fois. Enfin, il journalise chaque appel avec l'utilisateur, le client, l'outil, la durée et le résultat, ce qui servira à l'observabilité du chapitre 124.

## Héberger un petit serveur MCP

Un serveur MCP sans état est léger : un processus Node ou Java, quelques dizaines de mégaoctets de mémoire, une base de données. Il peut tourner sur une petite machine personnelle, dans un conteneur, exposé par un proxy inverse qui termine TLS ou par un tunnel sortant qui évite d'ouvrir des ports entrants. Les points d'attention sont alors ceux vus plus haut : désactiver le tampon du proxy pour les flux, régler les délais d'inactivité, publier les métadonnées sous la bonne adresse publique, et vérifier que l'adresse canonique utilisée comme audience est bien celle que voient les clients, et non une adresse interne. Le serveur d'autorisation peut être un fournisseur d'identité hébergé, ce qui évite de gérer soi-même mots de passe et écrans de consentement.

## Pièges courants

Le premier piège est d'exposer un serveur distant sans authentification, en comptant sur l'obscurité de son adresse. Le deuxième est d'accepter tout jeton valide sans vérifier l'audience, ou de faire suivre le jeton du client à une API en aval. Le troisième est de choisir le mode avec état par habitude, puis de découvrir derrière le répartiteur que les requêtes arrivent sur la mauvaise instance. Le quatrième est un proxy qui met les flux en mémoire tampon ou les coupe au bout d'une minute. Le cinquième est d'oublier la vérification de l'origine pour un serveur HTTP local. Le sixième est de demander toutes les portées au premier consentement. Le septième est de publier des métadonnées avec une adresse interne, ce qui rend la découverte impossible pour les clients. Le dernier est de modifier les descriptions d'outils à chaque version sans raison.

## Côté frontend

Pour un développeur frontend, ce chapitre se lit à travers deux situations. La première est celle d'une application web qui joue le rôle d'hôte MCP et se connecte à des serveurs distants. Les appels au modèle et aux serveurs se font alors depuis le BFF, qui garde les jetons OAuth côté serveur, associés à l'utilisateur, et les rafraîchit ; le navigateur ne voit qu'un cookie HttpOnly, comme au chapitre 54. Le flux d'autorisation se lance dans une fenêtre ou une redirection, et l'interface doit gérer le retour, l'échec et la demande d'autorisation supplémentaire au moment où un outil en a besoin.

La seconde est celle d'une application existante qu'on veut rendre accessible aux assistants en publiant un serveur MCP. Le serveur réutilise alors le fournisseur d'identité de l'application et ses API internes, avec ses propres jetons, et expose un petit nombre d'outils orientés tâche plutôt que la totalité de l'API REST. L'écran de consentement, enfin, est un composant d'interface comme un autre, mais sa clarté est une mesure de sécurité.

<aside class="key-takeaways">

Un serveur MCP distant échange les mêmes messages JSON-RPC qu'un serveur local, mais sur Streamable HTTP : un seul point d'entrée, des requêtes POST, une réponse JSON ou un flux Server-Sent Events, un en-tête qui rappelle la version du protocole. Le mode sans état, où chaque requête se suffit à elle-même, se met à l'échelle comme n'importe quelle application ; le mode avec état n'a d'intérêt que pour les notifications serveur et les abonnements, et demande affinité ou stockage partagé. Derrière un proxy, on désactive la mise en mémoire tampon et l'on règle les délais ; un serveur local vérifie l'origine et s'attache à l'interface de bouclage. L'authentification repose sur OAuth 2.1 : le serveur MCP est un serveur de ressources, il répond 401 avec l'adresse de ses métadonnées, le client découvre le serveur d'autorisation, s'identifie par enregistrement dynamique ou document de métadonnées, puis suit le flux par code avec PKCE et le paramètre `resource`. Le serveur vérifie signature, expiration, émetteur et audience, ne fait jamais suivre le jeton reçu, et tire l'identité de l'utilisateur du jeton, jamais des arguments des outils.

</aside>
