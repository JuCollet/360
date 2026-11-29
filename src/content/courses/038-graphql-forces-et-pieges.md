---
number: 38
title: "GraphQL : forces et pièges"
goal: "Savoir quand GraphQL aide vraiment et ce qu'il complique côté serveur."
part: "IV"
---

**GraphQL** est né chez Facebook en 2012, pour un problème très concret : l'application mobile affichait un fil d'actualité composé de dizaines de types d'objets imbriqués, et chaque écran nécessitait plusieurs allers-retours vers des API REST qui renvoyaient trop de données, ou pas assez. Ouvert au public en 2015, GraphQL propose une autre répartition des rôles : le serveur publie un **schéma typé** de tout ce qui est disponible, et c'est le client qui décrit, dans une requête, exactement la forme des données dont il a besoin. Pour un développeur frontend, l'idée est séduisante : chaque composant déclare ses besoins, et une seule requête remplit tout l'écran. Côté serveur, en revanche, cette liberté se paie, et c'est ce compromis que ce chapitre examine.

## Le modèle : un schéma, trois opérations

Le schéma est écrit dans un langage de définition, le SDL. Il déclare des types, leurs champs et les relations entre eux, ainsi que trois points d'entrée : `Query` pour les lectures, `Mutation` pour les écritures et `Subscription` pour les notifications en temps réel.

```javascript
type Client {
  id: ID!
  nom: String!
  commandes(premier: Int = 10): [Commande!]!
}

type Commande {
  id: ID!
  total: Int!
  statut: StatutCommande!
  client: Client!
}

enum StatutCommande { EN_ATTENTE PAYEE EXPEDIEE }

type Query {
  client(id: ID!): Client
}

type Mutation {
  annulerCommande(id: ID!): Commande
}
```

Le point d'exclamation marque un champ non nullable. Le client envoie ensuite une requête qui reprend la forme du graphe, et la réponse a exactement la même forme :

```javascript
query EcranClient($id: ID!) {
  client(id: $id) {
    nom
    commandes(premier: 3) {
      total
      statut
    }
  }
}
```

Toutes les requêtes passent en général par un seul endpoint, `POST /graphql`, avec la requête et ses variables dans le corps JSON. La réponse contient un champ `data` et, en cas de problème, un champ `errors`.

## Ce que GraphQL apporte vraiment

- **Ni trop, ni trop peu.** Le client ne reçoit que les champs demandés : c'est la fin du sur-chargement, quand une API renvoie quarante champs pour en afficher trois, et du sous-chargement, quand il faut enchaîner plusieurs appels pour assembler un écran. Sur mobile ou sur une connexion lente, la différence se voit.
- **Une seule requête par écran.** Les données de plusieurs ressources liées arrivent en un aller-retour, ce qui évite les cascades de requêtes, ces chargements successifs où chaque composant attend que son parent ait reçu ses données.
- **Un contrat typé et introspectable.** Le schéma est interrogeable par le client lui-même. Les outils en tirent l'autocomplétion dans l'éditeur, la validation des requêtes à la compilation et la génération de types TypeScript, ce qui rend les erreurs de forme rares.
- **Des fragments colocalisés.** Avec des clients comme Relay ou Apollo, chaque composant déclare dans un fragment les champs qu'il utilise, et le parent assemble les fragments en une requête. Le composant et ses besoins en données vivent dans le même fichier, comme ses styles.
- **Une agrégation naturelle.** Une passerelle GraphQL peut assembler plusieurs services backend derrière un schéma unique. C'est le rôle de la **fédération** : chaque équipe publie un sous-graphe, et un routeur compose le supergraphe exposé aux clients.

GraphQL brille donc là où beaucoup de clients différents, aux besoins variés, consomment un modèle de données riche et très relié : une application mobile et un site web, des écrans composés de nombreux objets imbriqués, une plateforme qui expose ses données à des partenaires.

## Les résolveurs et le problème N+1

Côté serveur, chaque champ du schéma est associé à un **résolveur**, une fonction qui sait produire sa valeur. Le moteur parcourt la requête et appelle les résolveurs champ par champ. Ce modèle est élégant, mais il reproduit naturellement le problème N+1 du chapitre 20 : pour une liste de cinquante commandes dont on demande le client, le résolveur `Commande.client` est appelé cinquante fois, et chacun déclenche sa propre requête SQL.

La solution standard est le **DataLoader** : au lieu de charger immédiatement, chaque résolveur enregistre l'identifiant qu'il demande ; à la fin du tour de boucle d'événements, le DataLoader regroupe toutes les demandes en une seule requête `WHERE id IN (...)`, puis distribue les résultats. Il met aussi en cache les objets déjà chargés pendant la requête en cours. Le DataLoader doit être créé pour chaque requête HTTP, jamais partagé entre utilisateurs, sous peine de servir à l'un les données mises en cache pour un autre.

```javascript
const chargeurClients = new DataLoader(async (ids) => {
  const lignes = await db.clients.findMany({ where: { id: { in: ids } } });
  return ids.map((id) => lignes.find((c) => c.id === id));
});

const resolveurs = {
  Commande: {
    client: (commande, _args, ctx) => ctx.chargeurClients.load(commande.clientId),
  },
};
```

## Le coût d'une requête imprévisible

En REST, le serveur connaît chaque endpoint et peut l'optimiser. En GraphQL, c'est le client qui compose la requête, et rien ne l'empêche d'écrire une requête monstrueuse : des niveaux d'imbrication en cascade, comme les commandes d'un client, puis le client de chaque commande, puis ses commandes, et ainsi de suite, ou des listes de dix mille éléments. Une seule requête de quelques lignes peut faire tomber la base. C'est un vecteur de déni de service à prendre au sérieux, surtout pour une API publique.

Les protections se combinent :

- **Limiter la profondeur** de la requête, par exemple à sept niveaux.
- **Calculer un coût** avant l'exécution : chaque champ a un poids, multiplié par la taille des listes demandées, et la requête est refusée au-delà d'un plafond. La limitation de débit du chapitre 41 peut alors compter des points de coût plutôt que des requêtes, comme le fait l'API GraphQL de GitHub.
- **Imposer la pagination** sur toutes les listes, avec des arguments obligatoires et un maximum, plutôt que de renvoyer des collections entières.
- **Les requêtes persistées** : en production, le client n'envoie plus le texte de la requête mais un identifiant, ou une empreinte, d'une requête enregistrée à la compilation. Le serveur n'exécute que des requêtes connues, ce qui ferme la porte aux requêtes arbitraires, réduit la taille des échanges et permet de les mettre en cache.
- **Des délais d'expiration** sur l'exécution globale et sur chaque appel aux sources de données.

## Le cache HTTP perd sa prise

Le cache HTTP du chapitre 8 repose sur des URL : un `GET /produits/42` se met en cache dans le navigateur, sur un CDN, dans un proxy. Avec GraphQL, presque tout passe par `POST /graphql`, et les caches HTTP ne mettent pas en cache les `POST`. Le cache se déplace alors dans le client : Apollo et Relay maintiennent un **cache normalisé**, qui découpe les réponses en objets identifiés par leur type et leur identifiant. Quand une mutation renvoie la commande 42 modifiée, toutes les vues qui l'affichent se mettent à jour. C'est puissant, mais plus complexe à maîtriser qu'un cache par requête comme celui de TanStack Query.

Pour retrouver un cache côté serveur ou CDN, on combine les requêtes persistées avec des `GET` : la requête devient une URL stable, comme `/graphql?id=a1b2c3&variables=...`, que les intermédiaires savent mettre en cache. Encore faut-il que la réponse ne dépende pas de l'utilisateur.

## Autorisation et sécurité champ par champ

En REST, on protège un endpoint. En GraphQL, la même donnée est accessible par de nombreux chemins : un client peut lire une commande par `client.commandes`, par `commande(id:)` ou par une recherche. Si la vérification d'autorisation est placée dans le résolveur d'un seul de ces chemins, les autres restent ouverts : c'est l'IDOR du chapitre 26 sous une forme nouvelle. La règle est de placer l'autorisation dans la couche métier, sous les résolveurs, ou au niveau de chaque type, pour qu'elle s'applique quel que soit le chemin.

D'autres points méritent attention. L'**introspection**, qui permet d'interroger le schéma, est utile en développement mais révèle toute la surface de l'API ; on la désactive souvent en production pour les API privées. Les **messages d'erreur** ne doivent pas révéler de détails internes. Enfin, le **regroupement de requêtes**, qui permet d'envoyer plusieurs opérations dans un seul appel HTTP, peut servir à contourner une limitation de débit par requête, par exemple pour tester des milliers de mots de passe en un seul appel.

## Les erreurs et les codes de statut

Une réponse GraphQL est souvent renvoyée avec un statut `200`, même quand une partie a échoué : le champ `data` contient ce qui a pu être résolu, et le champ `errors` décrit les échecs, avec le chemin du champ concerné. Cette réponse partielle est utile, puisqu'un écran peut s'afficher même si un bloc secondaire a échoué, mais elle casse les habitudes : les outils de supervision qui comptent les erreurs par code HTTP ne voient rien, et le client doit inspecter `errors` à chaque réponse. Beaucoup d'équipes modélisent en outre les erreurs métier prévisibles, comme un stock insuffisant, directement dans le schéma, sous forme de types de résultat, plutôt que dans `errors`, qui reste réservé aux pannes et aux erreurs inattendues.

## Faire évoluer le schéma

GraphQL décourage le versionnement par URL que le chapitre 40 présentera pour REST. Comme le client ne reçoit que ce qu'il demande, ajouter un champ ou un type ne casse personne. Pour retirer un champ, on le marque `@deprecated` avec un message, on observe dans les journaux quels clients l'utilisent encore, puis on le supprime quand il n'est plus demandé. Cette observation champ par champ est un avantage réel : on sait précisément ce qui est utilisé. En revanche, rendre nullable un champ qui ne l'était pas, ou changer son type, reste une rupture de contrat.

## Les abonnements

Les `Subscription` permettent au serveur de pousser des événements au client, généralement par WebSocket, comme au chapitre 9. Elles conviennent à des notifications ciblées, comme un nouveau message ou un changement de statut. Elles introduisent cependant un état côté serveur, avec des connexions longues à répartir entre les instances, et pour beaucoup de cas une simple invalidation de cache suivie d'un nouveau chargement suffit.

## Quand choisir GraphQL

GraphQL est un bon choix quand plusieurs clients aux besoins différents consomment un modèle de données riche et très relié, quand les équipes frontend doivent avancer sans attendre un nouvel endpoint pour chaque écran, ou quand une passerelle doit agréger plusieurs services. Il est souvent un mauvais choix pour une API simple, de type CRUD, consommée par un seul frontend : REST, avec un ou deux endpoints taillés pour les écrans, ou un modèle de « backend pour le frontend », donne le même résultat avec moins de machinerie. Il convient mal aussi au transfert de fichiers et aux API publiques très ouvertes, où le contrôle des coûts devient central. Pour la communication entre services internes, gRPC, au chapitre 39, est généralement plus adapté.

Dans tous les cas, GraphQL ne fait pas disparaître la complexité : il la déplace du client vers le serveur. Le frontend gagne en liberté et en confort ; le backend doit maîtriser le N+1, le coût des requêtes, l'autorisation sur tous les chemins et le cache.

<aside class="key-takeaways">

GraphQL expose un schéma typé et laisse le client décrire exactement les données voulues, en une seule requête : fin du sur-chargement et des cascades d'appels, contrat introspectable, types générés, fragments colocalisés avec les composants. Côté serveur, les résolveurs champ par champ provoquent des N+1 que le DataLoader regroupe, des requêtes arbitraires imposent de limiter profondeur et coût et de privilégier les requêtes persistées, le cache HTTP cède la place à un cache normalisé côté client, et l'autorisation doit s'appliquer quel que soit le chemin d'accès. Le schéma évolue par ajouts et dépréciations plutôt que par versions.

</aside>
