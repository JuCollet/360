---
book: "spring-boot"
number: 3
title: "Scopes et cycle de vie des beans"
goal: "Savoir quand un bean est créé, combien d'instances existent et comment intervenir dans son cycle de vie."
part: "Les fondations"
---

Côté front-end, la durée de vie des objets suit celle des composants. Un état créé avec `useState` naît au montage, disparaît au démontage, et chaque instance d'un composant a le sien. Un `useEffect` ouvre une connexion WebSocket et sa fonction de nettoyage la ferme. Dans une application Spring, la question se pose différemment : un serveur traite des milliers de requêtes simultanées pendant des semaines, et le conteneur doit décider combien d'instances de chaque bean créer, quand les créer, quand les détruire et qui les partage. Ce chapitre décrit les **scopes** (portées) des beans, à commencer par le singleton, la règle qui en découle pour écrire des beans sûrs, puis le **cycle de vie** d'un bean, de sa création à sa destruction, l'initialisation paresseuse, l'exécution de code au démarrage et l'arrêt gracieux de l'application.

## Le singleton par défaut

Par défaut, chaque bean est un **singleton** : le conteneur en crée une seule instance au démarrage et la fournit à tous ceux qui la demandent, pendant toute la vie de l'application. Si dix contrôleurs dépendent de `ServiceCommandes`, ils reçoivent tous le même objet.

Ce singleton n'a rien à voir avec le patron de conception du même nom, qui impose une instance unique par un constructeur privé et une méthode statique. Un bean singleton est une classe ordinaire : on peut l'instancier autant de fois qu'on veut dans un test. C'est le conteneur qui décide de n'en créer qu'une instance, et l'unicité vaut par contexte d'application, pas pour toute la JVM.

Ce choix par défaut est logique : la plupart des beans sont des services sans état, des dépôts ou des clients HTTP, et les recréer à chaque requête gaspillerait du temps et de la mémoire.

## Pas d'état mutable partagé

La conséquence est capitale. Un serveur web traite plusieurs requêtes en parallèle, chacune sur son propre thread. Toutes passent par la même instance de chaque singleton. Un champ modifiable dans un bean est donc partagé entre toutes les requêtes en cours, ce qui provoque des bogues de concurrence parmi les plus difficiles à reproduire.

```java
@Service
public class ServicePanier {

    private final PanierRepository depot;
    private Panier panierCourant; // partagé entre toutes les requêtes : à proscrire

    public ServicePanier(PanierRepository depot) {
        this.depot = depot;
    }

    public void ajouter(long idClient, Article article) {
        panierCourant = depot.trouver(idClient);
        panierCourant.ajouter(article); // un autre thread peut avoir remplacé panierCourant entre-temps
        depot.enregistrer(panierCourant);
    }
}
```

Deux clients qui ajoutent un article au même instant peuvent voir leurs paniers mélangés. La correction consiste à garder les données de la requête dans des variables locales, propres à chaque appel et donc à chaque thread.

```java
public void ajouter(long idClient, Article article) {
    var panier = depot.trouver(idClient);
    panier.ajouter(article);
    depot.enregistrer(panier);
}
```

La règle à retenir : un singleton ne contient que des dépendances `final` et des données immuables ; l'état propre à une requête vit dans des variables locales, des paramètres ou la base de données. Quand un état partagé est vraiment nécessaire, comme un compteur ou un cache en mémoire, on utilise des structures conçues pour la concurrence, comme `AtomicLong` ou `ConcurrentHashMap`, présentées dans les chapitres 20 et 23 du livre consacré à Java. L'injection par constructeur avec des champs `final`, recommandée au chapitre 2, pousse naturellement dans cette direction.

## Le scope prototype

Le scope **prototype** produit une nouvelle instance à chaque fois que le bean est demandé au conteneur.

```java
@Component
@Scope(ConfigurableBeanFactory.SCOPE_PROTOTYPE)
public class GenerateurRapport {

    private final StringBuilder contenu = new StringBuilder();

    public GenerateurRapport ajouterLigne(String ligne) {
        contenu.append(ligne).append('\n');
        return this;
    }

    public String produire() {
        return contenu.toString();
    }
}
```

Le piège est qu'un prototype injecté dans un singleton n'est demandé qu'une fois, à la création du singleton : celui-ci garde la même instance pour toujours, et le scope prototype ne sert à rien. Pour obtenir une instance neuve à chaque utilisation, on injecte un `ObjectProvider` et on demande l'objet au moment voulu.

```java
@Service
public class ServiceRapports {

    private final ObjectProvider<GenerateurRapport> generateurs;

    public ServiceRapports(ObjectProvider<GenerateurRapport> generateurs) {
        this.generateurs = generateurs;
    }

    public String rapportDuJour(List<Commande> commandes) {
        var generateur = generateurs.getObject(); // nouvelle instance à chaque appel
        commandes.forEach(c -> generateur.ajouterLigne(c.numero() + " " + c.montant()));
        return generateur.produire();
    }
}
```

Le conteneur crée les prototypes mais ne les suit pas ensuite : il n'appelle pas leurs méthodes de destruction. En pratique, les prototypes sont rares ; un simple `new` dans une méthode suffit souvent.

## Les scopes web et le proxy de scope

Une application web dispose de scopes supplémentaires : **request**, une instance par requête HTTP, et **session**, une instance par session HTTP, avec les raccourcis `@RequestScope` et `@SessionScope`. Ils servent par exemple à porter des informations sur la requête en cours, comme un identifiant de corrélation pour les journaux.

```java
@Component
@RequestScope
public class ContexteRequete {

    private String identifiantCorrelation;

    public String identifiantCorrelation() { return identifiantCorrelation; }

    public void definir(String identifiant) { this.identifiantCorrelation = identifiant; }
}
```

Comment injecter un tel bean dans un singleton créé au démarrage, alors qu'aucune requête n'existe encore ? Spring injecte en réalité un **proxy de scope** : un objet qui a le type de `ContexteRequete` mais ne contient aucune donnée. À chaque appel de méthode, il retrouve l'instance associée à la requête en cours et lui délègue l'appel. Les annotations `@RequestScope` et `@SessionScope` activent ce proxy automatiquement ; avec `@Scope`, on le demande par l'attribut `proxyMode`. Le chapitre 6 détaille le fonctionnement des proxies. Appeler un bean de scope request en dehors d'une requête, par exemple dans une tâche planifiée, provoque une erreur indiquant qu'aucune requête n'est active.

Ces scopes sont moins utilisés dans une API REST sans état que dans une application web traditionnelle : la session HTTP est généralement remplacée par un jeton, comme le montrera le chapitre 25.

## Ordre de création et graphe de dépendances

Au démarrage, le conteneur crée les singletons en suivant le graphe des dépendances : un bean est toujours créé après ceux qu'il reçoit dans son constructeur. On n'a donc presque jamais à se soucier de l'ordre. Quand une dépendance n'est pas visible dans le constructeur, par exemple un bean qui doit attendre qu'un autre ait initialisé une ressource partagée, l'annotation `@DependsOn("nomDuBean")` impose l'ordre. À l'arrêt, les beans sont détruits dans l'ordre inverse : un bean est détruit avant ceux dont il dépend, qui restent donc utilisables pendant son nettoyage.

## Le cycle de vie d'un bean

Un singleton traverse les étapes suivantes :

1. **instanciation** : le conteneur appelle le constructeur, avec les dépendances injectées ;
2. **injection complémentaire** : les éventuels setters et champs annotés `@Autowired` sont renseignés ;
3. **post-traitement et initialisation** : la méthode annotée `@PostConstruct` est appelée, puis des post-processeurs peuvent envelopper le bean dans un proxy ;
4. **utilisation** pendant toute la vie de l'application ;
5. **destruction** à l'arrêt du contexte : la méthode annotée `@PreDestroy` est appelée.

```java
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;

@Component
public class CatalogueEnMemoire {

    private final ProduitRepository depot;
    private volatile Map<String, Produit> produits = Map.of();

    public CatalogueEnMemoire(ProduitRepository depot) {
        this.depot = depot;
    }

    @PostConstruct
    void charger() {
        produits = depot.tous().stream().collect(Collectors.toUnmodifiableMap(Produit::reference, p -> p));
    }

    @PreDestroy
    void liberer() {
        produits = Map.of();
    }
}
```

Les deux annotations viennent de `jakarta.annotation`, comme le rappelle la migration de Boot 3 ; du code ancien importe `javax.annotation`. Une méthode `@PostConstruct` s'exécute quand toutes les dépendances sont disponibles, ce qui n'est pas le cas dans le constructeur pour l'injection par setter ou par champ. Avec l'injection par constructeur, on peut souvent faire le travail directement dans le constructeur, mais `@PostConstruct` reste utile pour séparer la construction d'une initialisation coûteuse. Attention : comme un éventuel proxy n'est créé qu'après cette étape, la méthode `@PostConstruct` s'exécute sur l'objet brut, et une annotation comme `@Transactional` y est sans effet ; un traitement qui en a besoin trouve mieux sa place dans un écouteur d'`ApplicationReadyEvent`, présenté plus bas.

L'analogie avec React est parlante : `@PostConstruct` correspond au corps d'un `useEffect` exécuté au montage, et `@PreDestroy` à sa fonction de nettoyage.

```typescript
useEffect(() => {
  const socket = new WebSocket(url);
  return () => socket.close();
}, [url]);
```

On rencontre aussi deux formes plus anciennes : les interfaces `InitializingBean`, avec sa méthode `afterPropertiesSet`, et `DisposableBean`, avec `destroy`, qui lient la classe à Spring et n'ont plus de raison d'être dans du code nouveau. Pour un bean déclaré avec `@Bean`, les attributs `initMethod` et `destroyMethod` désignent les méthodes à appeler ; Spring appelle d'ailleurs automatiquement une méthode publique `close` ou `shutdown` à la destruction, ce qui ferme proprement les clients et pools issus de bibliothèques.

## Initialisation paresseuse

Par défaut, tous les singletons sont créés au démarrage. Cela allonge le démarrage mais présente un avantage important : une erreur de configuration fait échouer l'application immédiatement, et non lors de la première requête qui touche le bean fautif. L'annotation `@Lazy` sur un bean, ou la propriété `spring.main.lazy-initialization=true` pour toute l'application, retarde la création jusqu'à la première utilisation.

Le compromis est réel. Le démarrage est plus rapide, ce qui est appréciable en développement ou pour des tests, mais la première requête est plus lente, les erreurs apparaissent tard, et les problèmes de mémoire ne se révèlent qu'en charge. En production, on garde en général l'initialisation immédiate et on réserve `@Lazy` à quelques beans coûteux et rarement utilisés.

## Exécuter du code au démarrage

Pour exécuter un traitement une fois l'application prête, comme vérifier une connexion, charger des données de démonstration ou afficher un résumé de configuration, deux mécanismes existent. Le premier est l'interface `CommandLineRunner`, ou sa variante `ApplicationRunner` qui reçoit les arguments déjà analysés.

```java
@Component
public class DonneesDemonstration implements ApplicationRunner {

    private final ProduitRepository depot;

    public DonneesDemonstration(ProduitRepository depot) {
        this.depot = depot;
    }

    @Override
    public void run(ApplicationArguments args) {
        if (depot.compter() == 0) {
            depot.enregistrer(new Produit("CAFE-250", "Café moulu 250 g", new BigDecimal("4.90")));
        }
    }
}
```

Le second est l'écoute des **événements de l'application** avec `@EventListener`. Spring publie une série d'événements pendant le démarrage ; `ApplicationReadyEvent` est publié en dernier, après l'exécution des runners, quand l'application est prête à recevoir du trafic.

```java
@Component
public class AnnonceDemarrage {

    private static final Logger log = LoggerFactory.getLogger(AnnonceDemarrage.class);

    @EventListener(ApplicationReadyEvent.class)
    void applicationPrete() {
        log.info("Service des commandes prêt");
    }
}
```

On évite en revanche de placer des traitements longs dans `@PostConstruct` : ils bloquent la création des autres beans et retardent tout le démarrage. Le chapitre 28 montre comment publier et écouter ses propres événements.

## Arrêt gracieux

Quand on arrête l'application, par exemple lors d'un déploiement qui remplace une instance par une autre, des requêtes peuvent être en cours. Avec l'**arrêt gracieux**, le serveur cesse d'accepter de nouvelles requêtes, laisse les requêtes en cours se terminer pendant un délai maximal, puis ferme le contexte, ce qui déclenche les méthodes `@PreDestroy`. Ce comportement est activé par défaut depuis Spring Boot 3.4 ; dans les versions antérieures, il fallait le demander avec `server.shutdown=graceful`.

```
server.shutdown=graceful
spring.lifecycle.timeout-per-shutdown-phase=20s
```

Le délai doit rester inférieur à celui que la plateforme accorde avant de tuer le processus, par exemple la période de grâce de Kubernetes, comme le détaillera le chapitre 34.

<aside class="key-takeaways">

Un bean est un singleton par défaut : une seule instance par contexte, partagée par toutes les requêtes et tous les threads. Il ne doit donc contenir aucun état mutable lié à une requête : dépendances `final`, variables locales, et structures concurrentes si un état partagé est indispensable. Le scope prototype crée une instance par demande, à obtenir avec un `ObjectProvider` depuis un singleton ; les scopes request et session s'injectent grâce à un proxy de scope qui retrouve la bonne instance à chaque appel. Le cycle de vie enchaîne instanciation, injection, `@PostConstruct`, utilisation et `@PreDestroy`, comme un `useEffect` et sa fonction de nettoyage. L'initialisation paresseuse accélère le démarrage au prix d'erreurs tardives. Les runners et `ApplicationReadyEvent` exécutent du code au démarrage, et l'arrêt gracieux laisse les requêtes en cours se terminer.

</aside>
