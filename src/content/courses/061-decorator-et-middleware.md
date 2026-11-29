---
number: 61
title: "Decorator et middleware"
goal: "Ajouter du comportement sans modifier le code d'origine, d'Express aux HOC."
part: "VI"
---

Un service fonctionne correctement, mais on voudrait qu'il journalise ses appels, mesure leur durée, mette ses résultats en cache et réessaie en cas d'erreur réseau. Modifier son code pour y ajouter tout cela mélangerait des préoccupations techniques à la logique métier ; créer des sous-classes pour chaque combinaison serait pire encore. Le pattern Decorator propose une autre voie : envelopper l'objet dans un autre objet de même interface, qui ajoute un comportement avant ou après avoir délégué l'appel, et empiler ces enveloppes comme des couches. Les middlewares des frameworks web en sont la forme la plus répandue, et les composants d'ordre supérieur de React en sont une variante. Ce chapitre présente le pattern en Java et en JavaScript, explique comment fonctionne une chaîne de middlewares, et termine sur les pièges liés à l'ordre et à l'invisibilité des couches.

## Le problème : ajouter sans modifier

Un dépôt de produits lit les données en base. On veut ajouter un cache, puis une journalisation des appels lents, puis, pour certains usages seulement, une mesure de métriques. Trois approches naïves existent, et toutes posent problème. Modifier `DepotProduits` mélange cache, journalisation et accès aux données dans une même classe, à l'encontre du principe de responsabilité unique du chapitre 48. Créer des sous-classes (`DepotProduitsAvecCache`, `DepotProduitsAvecCacheEtJournal`) mène à une **explosion combinatoire** : avec trois comportements optionnels, il faudrait sept sous-classes pour couvrir toutes les combinaisons. Ajouter des conditions (`if (cacheActive)`) dans le code charge la classe de configuration qui ne la concerne pas.

Ce que l'on veut, c'est ajouter des comportements à un objet sans toucher à sa classe, en choisissant lesquels et dans quel ordre au moment de l'assemblage.

## La structure du pattern

Un **décorateur** implémente la même interface que l'objet qu'il enveloppe, détient une référence vers lui, et délègue chaque appel en ajoutant son propre comportement avant ou après.

```java
public interface DepotProduits {
    Optional<Produit> trouver(ProduitId id);
}

public class DepotProduitsEnCache implements DepotProduits {
    private final DepotProduits cible;
    private final Cache<ProduitId, Produit> cache;

    public Optional<Produit> trouver(ProduitId id) {
        Produit enCache = cache.get(id);
        if (enCache != null) return Optional.of(enCache);
        Optional<Produit> produit = cible.trouver(id);
        produit.ifPresent(p -> cache.put(id, p));
        return produit;
    }
}

public class DepotProduitsJournalise implements DepotProduits {
    private final DepotProduits cible;

    public Optional<Produit> trouver(ProduitId id) {
        long debut = System.nanoTime();
        try { return cible.trouver(id); }
        finally { journal.debug("trouver({}) en {} µs", id, (System.nanoTime() - debut) / 1000); }
    }
}

// Assemblage dans la racine de composition
DepotProduits depot = new DepotProduitsJournalise(
    new DepotProduitsEnCache(new DepotProduitsJpa(em), cache));
```

Chaque classe a une seule responsabilité, et l'on combine les comportements par simple imbrication, dans la racine de composition décrite au chapitre 49. Le code qui utilise `DepotProduits` ne sait pas combien de couches l'entourent. Ajouter une mesure de métriques revient à écrire un quatrième décorateur, sans toucher aux trois autres. C'est la composition préférée à l'héritage, appliquée au comportement plutôt qu'à la structure.

## Le décorateur fonctionnel en JavaScript

En JavaScript, un décorateur est une **fonction d'ordre supérieur** qui reçoit une fonction et renvoie une nouvelle fonction de même signature, enrichie.

```javascript
type Fn<A extends unknown[], R> = (...args: A) => Promise<R>;

const avecReessais = <A extends unknown[], R>(fn: Fn<A, R>, essais = 3): Fn<A, R> =>
  async (...args) => {
    for (let i = 1; ; i++) {
      try { return await fn(...args); }
      catch (e) { if (i >= essais) throw e; await attendre(200 * 2 ** i); }
    }
  };

const avecChrono = <A extends unknown[], R>(fn: Fn<A, R>, nom: string): Fn<A, R> =>
  async (...args) => {
    const debut = performance.now();
    try { return await fn(...args); }
    finally { console.debug(`${nom} : ${Math.round(performance.now() - debut)} ms`); }
  };

const chargerProduit = avecChrono(avecReessais(appelApiProduit), "chargerProduit");
```

La mécanique est identique à la version Java : même contrat, délégation, empilement. Le gain est la concision, et la possibilité de décorer n'importe quelle fonction sans qu'elle implémente une interface déclarée. La mémoïsation (`memoize`), le limiteur de fréquence (`debounce`, `throttle`) ou l'enveloppe qui ajoute un jeton d'authentification à chaque appel sont tous des décorateurs de fonctions. Les réessais montrés ici utilisent l'attente exponentielle du chapitre 43, et ne conviennent qu'à des opérations idempotentes.

## Décorateurs de langage et programmation par aspects

Plusieurs langages proposent une syntaxe dédiée. TypeScript et JavaScript disposent de décorateurs `@` applicables aux classes et à leurs méthodes, utilisés par des frameworks comme Angular ou NestJS (`@Injectable`, `@Get`). Ils restent des fonctions qui reçoivent la méthode et renvoient une version modifiée.

En Java, les annotations comme `@Cacheable`, `@Transactional` ou `@Retryable` produisent le même effet par un autre chemin : elles ne font rien par elles-mêmes, mais Spring génère au démarrage un proxy, présenté au chapitre 60, qui ajoute le comportement autour de l'appel. Cette technique s'appelle la **programmation orientée aspect** (AOP) : un **aspect** regroupe une préoccupation transversale (transactions, sécurité, journalisation, métriques) et l'applique à toutes les méthodes qui correspondent à un critère, sans modifier leur code. C'est le décorateur industrialisé, avec l'avantage de la déclaration en une ligne et l'inconvénient d'un comportement invisible à la lecture.

## Les middlewares : une chaîne de responsabilité

Un **middleware** est une fonction qui reçoit une requête, peut agir dessus, puis passe la main au suivant, ou interrompt la chaîne en répondant elle-même. Le chapitre 56 a rattaché les middlewares d'Express au pattern **chaîne de responsabilité**, dans lequel une requête traverse une suite de gestionnaires jusqu'à ce que l'un d'eux la traite. Dans un framework web, la chaîne compose plusieurs décorateurs autour du gestionnaire final.

```javascript
app.use(journaliserRequetes);          // toutes les requêtes
app.use(express.json());               // analyse du corps
app.use(authentifier);                 // vérifie le jeton, remplit req.utilisateur

function authentifier(req, res, next) {
  const jeton = req.headers.authorization?.replace("Bearer ", "");
  if (!jeton) return res.status(401).json({ erreur: "non_authentifie" }); // court-circuit
  req.utilisateur = verifierJeton(jeton);
  next();                              // passe au middleware suivant
}

app.get("/commandes", exigerRole("client"), listerCommandes);
```

Chaque middleware a une responsabilité unique, se réutilise d'une route à l'autre, et peut s'appliquer globalement ou à une seule route. Le même modèle se retrouve partout : les filtres de servlets en Java, la chaîne de filtres de Spring Security, les intercepteurs du client HTTP d'Angular ou d'Axios côté navigateur, les middlewares de Redux qui s'intercalent entre l'envoi d'une action et le réducteur.

## Le modèle en oignon et l'ordre des couches

Dans les frameworks modernes comme Koa ou ASP.NET, un middleware peut agir avant et après le reste de la chaîne : il appelle `await next()`, attend que les couches internes et le gestionnaire aient répondu, puis reprend la main. La requête traverse les couches de l'extérieur vers l'intérieur, et la réponse les retraverse en sens inverse, d'où l'image de l'**oignon**.

```javascript
app.use(async (ctx, next) => {
  const debut = Date.now();
  await next();                                   // tout le reste de la chaîne
  ctx.set("X-Duree-Ms", String(Date.now() - debut)); // au retour
});
```

L'**ordre** devient alors une décision de conception, et beaucoup de bogues viennent d'un ordre incorrect. La gestion des erreurs doit envelopper toutes les autres couches pour intercepter leurs exceptions. La gestion du CORS doit intervenir avant l'authentification, sinon les requêtes préliminaires du navigateur, qui ne portent pas de jeton, sont rejetées. L'authentification précède l'autorisation, qui a besoin de connaître l'utilisateur. La compression s'applique à la réponse finale. Avec des décorateurs Java, l'ordre est celui de l'imbrication : dans l'exemple du dépôt, le journal mesure la durée vue de l'extérieur, cache compris ; inverser les deux couches ne mesurerait que les accès réels à la base.

## Côté navigateur : décorer le client HTTP

Le frontend applique le même principe à ses appels réseau. Plutôt que de répéter dans chaque appel l'ajout du jeton, le traitement des erreurs et la conversion JSON, on construit un client par couches successives autour de `fetch`, dont chacune garde la même signature :

```javascript
type Requeteur = (url: string, init?: RequestInit) => Promise<Response>;

const avecJeton = (suivant: Requeteur, lireJeton: () => string | null): Requeteur =>
  (url, init = {}) => {
    const jeton = lireJeton();
    const entetes = new Headers(init.headers);
    if (jeton) entetes.set("Authorization", `Bearer ${jeton}`);
    return suivant(url, { ...init, headers: entetes });
  };

const avecErreursHttp = (suivant: Requeteur): Requeteur => async (url, init) => {
  const reponse = await suivant(url, init);
  if (reponse.status === 401) evenements.notifier("deconnecte");
  if (!reponse.ok) throw new ErreurHttp(reponse.status, await reponse.text());
  return reponse;
};

const requeter = avecErreursHttp(avecJeton(fetch, lireJetonCourant));
```

Les intercepteurs d'Axios ou du client HTTP d'Angular offrent exactement ce mécanisme sous une forme déclarative. Chaque couche se teste isolément en lui passant un faux `suivant`, et l'on choisit les couches selon le contexte : un client pour l'API authentifiée, un autre, sans jeton, pour les ressources publiques. Les mêmes précautions sur l'ordre s'appliquent : la couche qui rafraîchit un jeton expiré doit envelopper celle qui ajoute le jeton, pour pouvoir rejouer la requête avec le nouveau.

## Les composants d'ordre supérieur en React

Avant les hooks, React utilisait largement les **composants d'ordre supérieur** (HOC, Higher-Order Components) : des fonctions qui reçoivent un composant et renvoient un composant enrichi, exactement comme un décorateur de fonction.

```javascript
function avecAuthentification<P extends object>(Composant: React.ComponentType<P>) {
  return function ComposantProtege(props: P) {
    const { utilisateur, chargement } = useAuthentification();
    if (chargement) return <Chargement />;
    if (!utilisateur) return <Navigate to="/connexion" />;
    return <Composant {...props} />;
  };
}

export default avecAuthentification(PageCommandes);
```

Le `connect` de React Redux ou le `withRouter` de React Router étaient des HOC. Leur empilement produisait toutefois un arbre de composants profond, difficile à déboguer (le « wrapper hell »), des conflits de noms de props et un typage laborieux. Les hooks personnalisés les ont largement remplacés : au lieu d'envelopper le composant, on appelle `useAuthentification()` à l'intérieur. Les HOC restent pertinents pour les comportements qui doivent vraiment entourer le rendu, comme une garde de route ou une frontière d'erreur, et l'on retrouve la même idée dans les composants de mise en page qui enveloppent leurs enfants.

## Decorator, Proxy et héritage

Le Decorator et le Proxy ont la même structure. Le chapitre 60 a posé la distinction : le Proxy contrôle l'accès à l'objet (s'il est appelé, quand, par qui), le Decorator enrichit ce qu'il fait, et se conçoit pour être empilé. En pratique, la frontière est floue : un proxy de cache est aussi un décorateur. Ce qui compte est le nom choisi, qui annonce au lecteur l'intention.

Par rapport à l'héritage, le Decorator a trois avantages : il se combine librement sans explosion de sous-classes, il s'applique à l'exécution selon la configuration, et il fonctionne même sur des classes que l'on ne peut pas modifier ou qui sont déclarées `final`. Son coût est un objet supplémentaire par couche et une pile d'appels plus profonde.

## Pièges courants

Le premier piège est l'**ordre implicite**, déjà évoqué : une chaîne de middlewares déclarée dans plusieurs fichiers, ou des aspects dont l'ordre d'application n'est pas précisé, produisent des comportements qui changent selon l'ordre de chargement. On rend l'ordre explicite et on le documente.

Le deuxième est le **décorateur qui change le contrat**. Un décorateur doit respecter la sémantique de l'interface qu'il implémente, au sens du principe de substitution de Liskov du chapitre 48 : un cache qui renvoie des données vieilles de plusieurs heures sur un écran qui exige des données fraîches, ou un décorateur de réessais placé devant une opération non idempotente (un débit bancaire), modifient le comportement de façon dangereuse. Le troisième concerne l'**identité** : l'objet décoré n'est plus l'objet d'origine, si bien que les comparaisons d'identité, les tests `instanceof` sur la classe concrète ou l'accès à des méthodes absentes de l'interface ne fonctionnent plus.

Enfin, un middleware qui oublie d'appeler `next()` sans répondre laisse la requête suspendue jusqu'au délai d'expiration, et un middleware asynchrone qui ne propage pas ses erreurs peut faire disparaître une exception. Ces deux défauts sont parmi les plus fréquents dans les applications Express.

<aside class="key-takeaways">

Le Decorator enveloppe un objet dans un autre de même interface, qui délègue l'appel en ajoutant un comportement avant ou après ; on empile ces couches à l'assemblage, ce qui évite l'explosion combinatoire des sous-classes et garde chaque classe centrée sur une responsabilité. En JavaScript, c'est une fonction d'ordre supérieur qui renvoie une fonction de même signature (réessais, mémoïsation, chronométrage) ; en Java, les annotations de Spring l'industrialisent par des proxies et la programmation orientée aspect. Les middlewares forment une chaîne de responsabilité où chaque couche peut agir, passer la main avec `next()` ou court-circuiter ; dans le modèle en oignon, elle agit aussi au retour. L'ordre des couches est une décision de conception, et un décorateur ne doit jamais trahir le contrat de l'interface qu'il implémente. En React, les HOC appliquent le même principe aux composants, et les hooks les ont largement remplacés.

</aside>
