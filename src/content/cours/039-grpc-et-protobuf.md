---
numero: 39
titre: "gRPC et Protobuf"
objectif: "Comprendre pourquoi les services communiquent souvent en binaire entre eux."
partie: "IV"
---

Entre un navigateur et un backend, le JSON sur HTTP s'impose : il est lisible, universel, et chaque outil sait l'afficher. Entre deux services d'un même système, les priorités changent. Un appel interne peut être répété des milliers de fois par seconde, les deux extrémités sont maîtrisées par la même organisation, et ce qui compte devient la performance, la rigueur du contrat et la génération automatique du code client. C'est le terrain de **gRPC**, un cadre d'appel de procédure à distance publié par Google en 2015, et de **Protocol Buffers**, ou Protobuf, son format de sérialisation binaire. Ce chapitre explique pourquoi tant de services communiquent en binaire entre eux, et ce que ce choix coûte.

## Le principe : appeler une fonction distante

Le **RPC**, Remote Procedure Call, est une idée ancienne : faire en sorte qu'appeler une fonction sur une autre machine ressemble à un appel local. Là où REST pense en ressources et en méthodes HTTP, gRPC pense en **services** et en **méthodes** : un `ServiceCommandes` expose `CreerCommande`, `ObtenirCommande`, `AnnulerCommande`. Le client appelle `client.obtenirCommande({ id: "42" })` comme une fonction asynchrone ordinaire, et la bibliothèque se charge de la sérialisation, du transport, des délais et des erreurs.

Le contrat est écrit dans un fichier `.proto`, qui décrit à la fois les messages échangés et les méthodes du service :

```javascript
syntax = "proto3";

package commandes.v1;

message Commande {
  string id = 1;
  int64 total_centimes = 2;
  Statut statut = 3;
  repeated LigneCommande lignes = 4;
}

message LigneCommande {
  string produit_id = 1;
  int32 quantite = 2;
}

enum Statut {
  STATUT_INCONNU = 0;
  EN_ATTENTE = 1;
  PAYEE = 2;
}

message ObtenirCommandeRequete { string id = 1; }

service ServiceCommandes {
  rpc ObtenirCommande(ObtenirCommandeRequete) returns (Commande);
  rpc SuivreCommandes(SuivreRequete) returns (stream Commande);
}
```

À partir de ce fichier, le compilateur `protoc` et ses greffons génèrent le code client et le squelette serveur dans chaque langage : Java, Go, TypeScript, Python, C#, Rust. Un service écrit en Go et un autre en Java partagent ainsi exactement le même contrat, et une erreur de type est détectée à la compilation plutôt qu'en production. C'est la même promesse que des types TypeScript générés à partir d'un schéma OpenAPI, mais au cœur du cadre plutôt qu'en option.

## Protobuf : pourquoi le binaire

Un message JSON répète le nom de chaque champ dans chaque objet, encode les nombres en texte et doit être analysé caractère par caractère. Protobuf fait autrement. Chaque champ est identifié non par son nom mais par son **numéro de champ**, le `= 1`, `= 2` du fichier `.proto`. Sur le fil, un champ est encodé comme une étiquette compacte, qui combine ce numéro et le type d'encodage, suivie de sa valeur. Les entiers utilisent un encodage à longueur variable : un petit nombre tient sur un seul octet. Les champs absents ou à leur valeur par défaut ne sont pas transmis du tout.

Le résultat est un message souvent trois à dix fois plus petit que son équivalent JSON, et surtout beaucoup plus rapide à sérialiser et à désérialiser, ce qui économise du processeur des deux côtés. Sur un appel isolé, la différence est négligeable ; sur des milliers d'appels par seconde entre des dizaines de services, elle se mesure en serveurs et en millisecondes de latence cumulée.

La contrepartie est que le message n'est plus lisible : sans le fichier `.proto`, une suite d'octets ne dit pas ce qu'elle contient. Il faut des outils dédiés, comme `grpcurl` ou les extensions des clients d'API, pour inspecter un échange.

## Faire évoluer un message sans rien casser

Les numéros de champ sont la clé de la compatibilité. Un décodeur qui rencontre un numéro inconnu l'ignore, et un champ absent prend sa valeur par défaut. Il en découle des règles simples, qui préparent le chapitre 40 :

- on peut **ajouter** un champ avec un nouveau numéro : les anciens clients l'ignorent, les nouveaux le lisent ;
- on peut **renommer** un champ : seul le numéro circule sur le fil ;
- on ne doit **jamais réutiliser** le numéro d'un champ supprimé ni changer le type d'un numéro existant, sous peine que d'anciens messages soient décodés de travers, silencieusement. Quand on supprime un champ, on réserve son numéro avec `reserved` ;
- la première valeur d'une énumération doit être un zéro neutre, comme `STATUT_INCONNU`, car c'est la valeur par défaut d'un champ absent.

En proto3, un champ scalaire absent et un champ égal à sa valeur par défaut sont indiscernables : un `quantite` à zéro ne se distingue pas d'une quantité non renseignée. Quand la distinction compte, on marque le champ `optional`, ou l'on utilise des types enveloppes. Ce piège surprend souvent les développeurs habitués à la différence entre `undefined` et `0` en JavaScript.

Des outils comme `buf` vérifient automatiquement, en CI, qu'une modification du fichier `.proto` ne rompt pas la compatibilité, de la même façon qu'un linter de contrat OpenAPI.

## HTTP/2 et les quatre modes d'appel

gRPC repose sur HTTP/2, présenté au chapitre 7. Il en tire le multiplexage, qui fait passer de nombreux appels simultanés sur une seule connexion TCP sans blocage en tête de file au niveau HTTP, la compression des en-têtes, et surtout les flux bidirectionnels. gRPC propose ainsi quatre modes d'appel :

- **unaire** : une requête, une réponse, comme un appel REST classique ;
- **flux serveur** : une requête, une suite de réponses, par exemple pour suivre l'évolution d'une commande ou recevoir un gros résultat par morceaux ;
- **flux client** : une suite de messages envoyés par le client, puis une réponse, par exemple pour téléverser des mesures en continu ;
- **flux bidirectionnel** : les deux côtés envoient des messages indépendamment sur la même connexion, comme un canal de discussion ou une synchronisation en temps réel.

Ces flux sont natifs : pas besoin de passer à WebSocket ou à SSE, vus au chapitre 9, pour pousser des données d'un service à l'autre.

## Délais, annulation et erreurs

gRPC intègre des mécanismes que REST laisse à chaque équipe. Le premier est la **date limite** : le client fixe un délai absolu pour l'appel, par exemple 300 millisecondes, et cette limite est propagée aux appels en aval. Si le service A appelle B avec 300 ms, et que B a déjà consommé 200 ms avant d'appeler C, C sait qu'il ne lui reste que 100 ms. Quand le délai est dépassé, toute la chaîne abandonne le travail inutile, au lieu de continuer à calculer une réponse que personne n'attend plus. L'annulation se propage de la même façon : si le client abandonne, les serveurs en sont informés.

Les erreurs utilisent un ensemble fixe de **codes de statut** propres à gRPC, transmis dans les en-têtes de fin de réponse : `OK`, `INVALID_ARGUMENT`, `NOT_FOUND`, `ALREADY_EXISTS`, `PERMISSION_DENIED`, `UNAUTHENTICATED`, `RESOURCE_EXHAUSTED` pour une limitation de débit, `UNAVAILABLE` pour un service momentanément indisponible, `DEADLINE_EXCEEDED`. Ils jouent le rôle des codes HTTP du chapitre 37, et la même logique s'applique : `UNAVAILABLE` invite à réessayer, `INVALID_ARGUMENT` non. Les bibliothèques gRPC permettent de configurer une politique de nouvel essai par méthode, qui ne doit viser que des méthodes idempotentes ou protégées comme au chapitre 43.

Les **métadonnées**, équivalent des en-têtes HTTP, transportent le jeton d'authentification, l'identifiant de corrélation pour le traçage distribué, ou la langue de l'utilisateur. Entre services, l'authentification se fait souvent par **TLS mutuel**, où chaque service présente un certificat, une extension du TLS du chapitre 6.

## Concevoir un bon service gRPC

Quelques conventions, issues notamment du guide de conception d'API publié par Google, évitent les erreurs les plus coûteuses. Chaque méthode reçoit son **propre message de requête et de réponse**, même s'il ne contient qu'un champ au départ : `ObtenirCommandeRequete` plutôt qu'une simple chaîne. On pourra ainsi ajouter un paramètre plus tard sans changer la signature. Le **paquetage porte une version**, comme `commandes.v1`, pour pouvoir publier un `v2` incompatible à côté de l'ancien pendant la migration. Les listes sont **paginées** dès la première version, avec un `page_size` et un jeton de page opaque renvoyé par le serveur, comme la pagination par curseur que présentera le chapitre 41. Les méthodes restent orientées ressources quand c'est possible, avec des noms comme `Obtenir`, `Lister`, `Creer`, `MettreAJour` et `Supprimer`, ce qui rapproche gRPC du vocabulaire de REST et facilite la traduction par une passerelle.

Enfin, une modification partielle utilise un **masque de champs**, `FieldMask`, qui liste les champs à mettre à jour : sans lui, le serveur ne peut pas distinguer un champ volontairement remis à zéro d'un champ que le client n'a pas renseigné, à cause des valeurs par défaut de proto3. C'est l'équivalent gRPC du `PATCH` du chapitre 37.

## Les limites de gRPC

**Le navigateur.** Un navigateur ne donne pas à JavaScript un contrôle suffisant sur HTTP/2 pour parler gRPC directement : il ne peut pas lire les en-têtes de fin de réponse, par exemple. Il faut passer par **gRPC-Web**, une variante qui transite par un proxy de traduction, comme Envoy, ou par des protocoles compatibles comme Connect, qui acceptent aussi du JSON sur HTTP ordinaire. Le flux client et le flux bidirectionnel restent limités dans ce contexte. C'est pourquoi gRPC est surtout utilisé entre services, et rarement directement depuis le frontend.

**La répartition de charge.** Une connexion HTTP/2 est longue et transporte de nombreux appels. Un répartiteur de niveau 4, comme ceux du chapitre 10, répartit des connexions TCP, pas des requêtes : tous les appels d'un client finissent alors sur la même instance du serveur, et les nouvelles instances ajoutées pour absorber la charge ne reçoivent rien. Il faut un répartiteur de niveau 7 qui comprend HTTP/2 et distribue chaque appel, un maillage de services, ou une répartition côté client, où le client connaît la liste des instances et répartit lui-même ses appels.

**La lisibilité et l'outillage.** Pas de `curl` simple, pas de lecture directe dans l'onglet réseau des outils de développement, et la nécessité de distribuer les fichiers `.proto` à tous les consommateurs, souvent via un dépôt ou un registre de schémas dédié.

**Le couplage.** Le style RPC pousse à exposer des fonctions plutôt que des ressources, et donc à lier fortement les services entre eux. Un appel distant n'est jamais un appel local : il peut être lent, échouer ou être exécuté sans que la réponse arrive. Masquer cette réalité derrière une interface de fonction ordinaire est la critique historique adressée à tous les systèmes RPC.

## REST, GraphQL ou gRPC

Les trois approches ne sont pas en concurrence directe ; elles occupent des terrains différents, et un même système les combine souvent :

- **REST** pour les API publiques et les échanges avec le navigateur : universel, lisible, compatible avec les caches HTTP et tous les outils ;
- **GraphQL**, présenté au chapitre 38, quand plusieurs clients frontend aux besoins variés consomment un modèle de données riche, souvent comme passerelle devant des services internes ;
- **gRPC** pour les communications internes entre services à fort volume, entre équipes qui partagent un contrat strict, et pour les flux de données continus.

Une architecture courante place un REST ou un GraphQL en façade, devant le navigateur et les partenaires, et fait communiquer les services internes en gRPC. La passerelle traduit d'un monde à l'autre, et des outils peuvent même générer une API REST à partir des annotations d'un fichier `.proto`.

<aside class="retenir">

gRPC est un cadre de RPC où le contrat, écrit en Protobuf dans un fichier `.proto`, génère le code client et serveur dans chaque langage. Protobuf encode les messages en binaire avec des numéros de champ : messages compacts, sérialisation rapide, évolution compatible tant qu'on n'en réutilise jamais un numéro. Sur HTTP/2, gRPC offre le multiplexage et quatre modes d'appel, dont des flux bidirectionnels, ainsi que des dates limites propagées, des codes d'erreur standard et des métadonnées. Ses limites sont le navigateur, qui impose gRPC-Web, la répartition de charge, qui doit se faire par appel et non par connexion, et la lisibilité. Il s'impose surtout entre services internes.

</aside>
