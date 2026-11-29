---
numero: 54
titre: "Architecture frontend : micro-frontends et BFF"
objectif: "Connaître les options d'architecture à l'échelle d'une organisation."
partie: "V"
---

Les chapitres précédents de cette partie ont surtout parlé du backend : découpage en modules ou en services, contextes délimités, événements. Le frontend connaît pourtant les mêmes tensions dès qu'une application grandit et que plusieurs équipes y travaillent. Une seule base de code React partagée par six équipes devient un lieu de conflits : déploiements bloqués par l'équipe la plus lente, dépendances impossibles à mettre à jour, tests qui cassent pour des raisons étrangères. Deux réponses architecturales s'adressent à ces problèmes à l'échelle d'une organisation. Les **micro-frontends** découpent l'interface en morceaux développés et déployés indépendamment. Le **BFF** (Backend For Frontend), annoncé au chapitre 48, place entre l'interface et les services un backend dédié à une expérience utilisateur. Ce chapitre présente les deux, leurs techniques, leurs coûts réels et les situations où une organisation plus simple suffit.

## Le problème à l'échelle d'une organisation

Le chapitre 46 a montré que le découpage d'un système est d'abord une réponse à un problème d'organisation : la loi de Conway veut que l'architecture reflète la structure des équipes. Le frontend n'y échappe pas. Quand une équipe « catalogue », une équipe « panier » et une équipe « compte client » livrent toutes dans la même application, elles partagent un pipeline, une version de chaque dépendance, un processus de relecture et un calendrier de mise en production. Chaque équipe dépend des autres pour livrer, exactement comme dans un monolithe backend sans frontières.

Il faut cependant distinguer deux problèmes. Le premier est un problème de **code** : des frontières floues, des imports croisés, un état global partagé. Il se résout par une meilleure organisation interne. Le second est un problème d'**autonomie de livraison** : des équipes qui doivent pouvoir mettre en production sans se coordonner. Seul ce second problème justifie les micro-frontends. Les confondre conduit à adopter une architecture distribuée pour résoudre un problème de rangement.

## Avant les micro-frontends : le frontend modulaire

La réponse par défaut est l'équivalent du monolithe modulaire du chapitre 46. Une seule application, un seul déploiement, mais un code découpé en modules alignés sur les domaines métier, à la manière des contextes délimités du chapitre 51. Un monorepo outillé (espaces de travail, outils de construction incrémentale) permet de donner à chaque domaine son propre paquet, avec une API publique explicite, un propriétaire déclaré et des règles d'import vérifiées automatiquement : le module « panier » n'importe que l'index public du module « catalogue », jamais ses fichiers internes. Les tests et la construction ne portent que sur ce qui a changé.

Cette organisation résout la plupart des problèmes de code à un coût très faible. Elle garde un seul exemplaire de React, une expérience utilisateur cohérente et des performances maîtrisées. Ce qu'elle ne résout pas, c'est le déploiement commun : une erreur dans le module catalogue bloque la mise en production du module compte.

## Les micro-frontends

Un micro-frontend est une partie de l'interface, alignée sur un domaine métier, dont une équipe est propriétaire de bout en bout, de la base de données jusqu'à l'écran, et qu'elle construit, teste et déploie indépendamment. Une application **hôte** (ou coquille) assemble ces morceaux à l'exécution : elle fournit la mise en page générale, la navigation, l'authentification, et charge le bon micro-frontend selon la route ou la zone de la page.

Le découpage suit les domaines, pas les composants techniques. Un micro-frontend « bouton » ou « en-tête » n'a pas de sens : ce sont des éléments d'un design system partagé. Un micro-frontend « recherche de produits », « tunnel de commande » ou « espace client » en a un, car il correspond à une capacité métier et à une équipe.

## Les techniques d'intégration

L'assemblage peut se faire à plusieurs moments. L'intégration **à la construction**, où chaque partie est publiée comme un paquet npm importé par l'hôte, n'est pas vraiment un micro-frontend : elle impose de reconstruire et redéployer l'hôte à chaque changement, ce qui annule l'autonomie recherchée. L'intégration **côté serveur** assemble des fragments HTML produits par différentes équipes, au niveau d'un serveur ou d'un réseau de diffusion de contenu ; elle est performante et favorable au référencement, mais limite l'interactivité partagée.

L'intégration **côté client** est la plus répandue. Dans sa forme la plus simple, chaque domaine est une application à part entière, montée par l'hôte selon la route. La **fédération de modules** (Module Federation), proposée par webpack puis reprise par d'autres outils, permet à une application de charger à l'exécution du code exposé par une autre, en partageant les dépendances communes.

```javascript
// Configuration de l'hôte : charge à l'exécution le micro-frontend du panier
new ModuleFederationPlugin({
  name: "hote",
  remotes: {
    panier: "panier@https://panier.exemple.test/remoteEntry.js",
  },
  shared: {
    react: { singleton: true, requiredVersion: "^18.2.0" },
    "react-dom": { singleton: true, requiredVersion: "^18.2.0" },
  },
});

// Dans l'hôte
const Panier = React.lazy(() => import("panier/Panier"));
```

Deux autres techniques complètent la panoplie. Les **Web Components** encapsulent un micro-frontend derrière un élément personnalisé du navigateur, ce qui le rend indépendant du framework de l'hôte. Les **iframes** offrent l'isolation la plus forte, utile pour intégrer une application tierce ou ancienne, au prix d'une intégration visuelle et d'une navigation difficiles.

## Les difficultés réelles

Les micro-frontends déplacent la complexité plus qu'ils ne la suppriment. Les **dépendances partagées** sont le premier sujet : si chaque partie embarque sa propre copie de React, la page télécharge plusieurs fois la même bibliothèque, et deux instances de React ne partagent ni contexte ni hooks. On déclare donc les dépendances communes comme singletons, ce qui réintroduit une coordination des versions entre équipes. La **performance** souffre aussi : plus de requêtes, plus de code, des chargements en cascade, et un budget de performance difficile à faire respecter par plusieurs équipes.

La **cohérence de l'expérience** exige un design system partagé et versionné, sans quoi les boutons, les marges et les messages d'erreur divergent d'un écran à l'autre. La **communication entre micro-frontends** doit rester minimale et explicite : l'URL, des événements personnalisés du navigateur avec un contrat documenté, ou des données relues depuis le backend. Un store global partagé entre micro-frontends recrée le couplage qu'on voulait éviter. Enfin, l'authentification, le routage, la gestion des erreurs et les tests de bout en bout doivent être pensés au niveau de l'hôte, ce qui demande une équipe responsable de la plateforme.

## Quand adopter les micro-frontends

Les micro-frontends se justifient quand plusieurs équipes, souvent plus de trois ou quatre, travaillent sur une même interface, avec de vrais besoins de livraison indépendante, et que l'organisation peut financer une équipe de plateforme et un design system. Ils sont aussi utiles pour migrer progressivement une ancienne application : la nouvelle interface remplace les écrans un par un, à la manière du motif de l'étrangleur du chapitre 46. Pour une ou deux équipes, ou une application dont toutes les parties évoluent au même rythme, le frontend modulaire est presque toujours le meilleur choix.

## Le BFF : un backend par expérience

Le second motif part d'un autre constat. Une API générique, conçue pour servir tous les clients, convient rarement à chacun. L'application mobile veut des réponses compactes et peu d'allers-retours sur un réseau lent ; l'application web affiche des écrans riches qui combinent les données de cinq services ; un partenaire veut un format stable et documenté. Face à une API générique, chaque client finit par enchaîner les appels, filtrer des réponses trop lourdes et recomposer les données lui-même.

Le **BFF** (Backend For Frontend) est un backend dédié à une expérience utilisateur précise, développé de préférence par l'équipe qui développe cette interface. Il expose exactement ce dont l'interface a besoin, sous la forme dont elle a besoin, et s'occupe de parler aux services internes. Il y a un BFF pour l'application web et un autre pour l'application mobile, et non un BFF pour toute l'entreprise. C'est l'application, au niveau d'un système, du principe de ségrégation des interfaces du chapitre 48 : aucun client ne doit dépendre de ce qu'il n'utilise pas.

## Ce que fait un BFF

Le premier rôle d'un BFF est l'**agrégation** : un écran de tableau de bord qui demandait cinq appels depuis le navigateur n'en demande plus qu'un, et les cinq appels internes se font en parallèle, sur le réseau rapide du centre de données.

```javascript
// BFF web (Node, TypeScript) : un seul appel pour l'écran d'accueil du client
app.get("/bff/accueil", async (req, res) => {
  const clientId = req.utilisateur.id;
  const [profil, commandes, recommandations] = await Promise.all([
    clients.profil(clientId),
    commandesApi.recentes(clientId, 5),
    recoApi.pour(clientId).catch(() => []), // dégradation acceptable
  ]);
  res.json({
    nom: profil.prenom,
    commandes: commandes.map(c => ({ numero: c.numero, statut: c.statut })),
    recommandations,
  });
});
```

Le BFF **adapte les formats** : il renomme, aplatit, traduit les codes en libellés, et protège ainsi l'interface des changements des services internes, comme une couche anticorruption au sens du chapitre 51. Il gère la **dégradation** : si le service de recommandations est indisponible, l'écran s'affiche sans elles, au lieu d'échouer. Il peut aussi porter un cache adapté à l'écran.

Son rôle en matière de **sécurité** est devenu central. Plutôt que de stocker des jetons d'accès dans le navigateur, exposés au XSS comme l'a montré le chapitre 30, le BFF mène lui-même l'échange OpenID Connect, conserve les jetons côté serveur et ne remet au navigateur qu'un cookie d'authentification `HttpOnly`, `Secure` et `SameSite`. Ce motif, parfois appelé « jeton géré par le backend », est aujourd'hui la recommandation pour les applications web qui accèdent à des API protégées.

## Les risques du BFF

Le principal risque est la **fuite de la logique métier** vers le BFF. Le BFF doit rester une couche de présentation côté serveur : composer, adapter, sécuriser. Dès qu'il calcule un prix, décide d'une règle d'éligibilité ou valide un invariant, cette règle risque d'être dupliquée, différemment, dans le BFF mobile, et elle échappe aux services propriétaires du domaine. Le deuxième risque est le **BFF partagé** par plusieurs interfaces, qui redevient une API générique aux réponses chargées de champs que chacun ignore. Le troisième est opérationnel : un saut réseau supplémentaire, un service de plus à surveiller, et un point de défaillance pour toute l'interface s'il tombe.

GraphQL, présenté au chapitre 38, est parfois vu comme une alternative : le client compose lui-même ses requêtes à partir d'un schéma unique, éventuellement fédéré à partir de plusieurs services. Les deux approches se combinent souvent, un BFF pouvant exposer un schéma GraphQL taillé pour son interface.

## Micro-frontends et BFF ensemble

Les deux motifs se rejoignent naturellement. Une équipe propriétaire d'un domaine de bout en bout peut posséder à la fois son micro-frontend et son BFF, qui évoluent ensemble sans coordination avec les autres équipes. La frontière d'un domaine traverse alors toute la pile : données, services, BFF et interface. C'est l'idée de l'équipe alignée sur un flux de valeur, appliquée jusqu'à l'écran. Elle n'a de sens que si les domaines sont réellement indépendants ; sinon, on multiplie les composants à déployer sans gagner d'autonomie.

<aside class="retenir">

À l'échelle d'une organisation, il faut distinguer un problème de code, résolu par un frontend modulaire (monorepo, modules par domaine, API publiques, règles d'import vérifiées), d'un besoin de livraison indépendante, qui seul justifie les micro-frontends. Ceux-ci découpent l'interface par domaine métier, chaque équipe déployant sa partie, assemblée par une application hôte à la construction, côté serveur ou côté client (fédération de modules, Web Components, iframes). Leurs coûts : dépendances partagées à coordonner, performance, cohérence visuelle, communication à limiter, équipe de plateforme. Le BFF est un backend dédié à une interface, qui agrège, adapte, dégrade proprement et garde les jetons côté serveur ; il ne doit pas contenir de règles métier ni être partagé entre interfaces.

</aside>
