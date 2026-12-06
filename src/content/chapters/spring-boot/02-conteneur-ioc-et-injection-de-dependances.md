---
book: "spring-boot"
number: 2
title: "Conteneur IoC et injection de dépendances"
goal: "Comprendre les beans, @Component, @Bean et l'injection par constructeur, le cœur de Spring."
part: "Les fondations"
---

Dans une application React, un composant profond qui a besoin d'un client d'API ou de l'utilisateur connecté ne l'importe pas toujours directement : il le reçoit par ses props ou le lit dans un contexte fourni plus haut par un `Provider`. Ce découplage permet de remplacer le client par une version factice dans un test ou dans Storybook. Spring généralise cette idée à toute l'application. Aucune classe ne crée elle-même les objets dont elle dépend : elle les déclare dans son constructeur, et un **conteneur** se charge de les construire et de les lui passer. C'est l'**injection de dépendances**, le principe sur lequel repose tout le reste de Spring. Ce chapitre décrit le conteneur, la façon de déclarer des beans, les différentes formes d'injection, le cas des interfaces à plusieurs implémentations, le lien avec l'architecture ports et adapters et la lecture des erreurs de démarrage.

## Inverser le contrôle

Sans framework, une classe qui a besoin d'un collaborateur le crée elle-même.

```java
public class ServiceCommandes {

    private final CommandeRepository depot = new CommandeJdbcRepository(new PoolConnexions("jdbc:postgresql://..."));
    private final Notificateur notificateur = new NotificateurEmail(new ClientSmtp("smtp.exemple.be"));
}
```

Cette classe connaît trop de choses : quelle implémentation utiliser, comment la construire, avec quels paramètres. Elle est impossible à tester sans base de données ni serveur de courriel. L'**inversion de contrôle** renverse la situation : la classe se contente de déclarer ce dont elle a besoin, et c'est un acteur extérieur qui décide quoi lui fournir.

```java
public class ServiceCommandes {

    private final CommandeRepository depot;
    private final Notificateur notificateur;

    public ServiceCommandes(CommandeRepository depot, Notificateur notificateur) {
        this.depot = depot;
        this.notificateur = notificateur;
    }
}
```

Dans Spring, cet acteur extérieur est l'**`ApplicationContext`**, le conteneur créé par `SpringApplication.run`. Il tient un registre de **définitions de beans** : pour chaque bean, sa classe, son nom, sa portée et la manière de le construire. Au démarrage, il résout le graphe des dépendances, crée chaque bean dans le bon ordre et passe à chacun ceux qu'il réclame. Un **bean** n'est rien d'autre qu'un objet Java ordinaire dont le conteneur gère la création et la durée de vie.

## Déclarer des beans : stéréotypes et scan

La façon la plus courante de déclarer un bean est d'annoter sa classe. Spring propose une annotation générique et trois spécialisations, appelées **stéréotypes**.

| Annotation | Rôle | Particularité |
| --- | --- | --- |
| `@Component` | composant générique | annotation de base |
| `@Service` | logique métier ou applicative | purement descriptive |
| `@Repository` | accès aux données | traduit les exceptions techniques en exceptions Spring |
| `@Controller`, `@RestController` | point d'entrée web | détecté par Spring MVC pour le routage |

Les trois spécialisations sont elles-mêmes annotées `@Component` : ce sont des méta-annotations, comme le livre consacré à Java l'a expliqué dans son chapitre 14. Pour le conteneur, elles reviennent au même ; elles documentent le rôle de la classe et permettent à certains mécanismes de cibler une couche précise.

Pour trouver ces classes, Spring effectue un **scan des composants** au démarrage. `@SpringBootApplication` contient `@ComponentScan`, qui parcourt le paquet de la classe principale et tous ses sous-paquets. Une classe annotée `@Service` placée dans `com.boutique.commandes.facturation` est trouvée si la classe principale est dans `com.boutique.commandes` ; placée dans `com.boutique.outils`, elle est ignorée, sans erreur jusqu'à ce qu'un autre bean la réclame. Chaque bean reçoit un nom, par défaut le nom simple de la classe avec une minuscule initiale : `serviceCommandes` pour `ServiceCommandes`.

## @Configuration et @Bean pour le code tiers

On ne peut pas annoter une classe qu'on n'a pas écrite, comme un client d'une bibliothèque externe ou un `Clock` du JDK. Pour ces cas, on déclare le bean dans une **classe de configuration**.

```java
@Configuration
public class ConfigurationHorloge {

    @Bean
    public Clock horloge() {
        return Clock.system(ZoneId.of("Europe/Brussels"));
    }

    @Bean
    public ClientTransporteur clientTransporteur(RestClient.Builder builder) {
        return new ClientTransporteur(builder.baseUrl("https://api.transporteur.exemple").build());
    }
}
```

Chaque méthode annotée `@Bean` produit un bean dont le nom est celui de la méthode. Ses paramètres sont eux-mêmes injectés par le conteneur, comme ceux d'un constructeur. C'est l'équivalent Java de l'ancienne configuration XML, mais vérifié par le compilateur. Un service qui a besoin de l'heure courante reçoit alors un `Clock` dans son constructeur, ce qui permet de figer le temps dans les tests.

Un détail de fonctionnement mérite d'être connu : une classe `@Configuration` est par défaut enveloppée dans une sous-classe générée, si bien qu'un appel d'une méthode `@Bean` à une autre renvoie le bean unique du conteneur et non un nouvel objet. Le chapitre 6 explique ce mécanisme de proxy.

## L'injection par constructeur

La forme recommandée d'injection est l'**injection par constructeur** : les dépendances sont des paramètres du constructeur, stockées dans des champs `final`.

```java
@Service
public class ServiceCommandes {

    private final CommandeRepository depot;
    private final Notificateur notificateur;
    private final Clock horloge;

    public ServiceCommandes(CommandeRepository depot, Notificateur notificateur, Clock horloge) {
        this.depot = depot;
        this.notificateur = notificateur;
        this.horloge = horloge;
    }

    public Commande confirmer(long idCommande) {
        var commande = depot.trouver(idCommande).orElseThrow();
        commande.confirmer(Instant.now(horloge));
        depot.enregistrer(commande);
        notificateur.envoyer(commande.emailClient(), "Votre commande est confirmée.");
        return commande;
    }
}
```

Depuis Spring 4.3, quand une classe n'a qu'un seul constructeur, l'annotation `@Autowired` est implicite : on ne l'écrit plus. Cette forme présente plusieurs avantages. Un objet ne peut pas exister sans ses dépendances : il est complet dès sa construction. Les champs `final` garantissent qu'elles ne changeront pas. Les dépendances sont visibles dans la signature, et un constructeur qui en reçoit huit signale clairement une classe qui en fait trop. Enfin, la classe ne dépend d'aucune annotation de Spring pour fonctionner : c'est une classe Java ordinaire, qu'on peut instancier dans un test.

L'analogie avec les props React est directe. Un composant qui reçoit tout par ses props est facile à tester et à réutiliser ; un composant qui va chercher ses données lui-même l'est beaucoup moins.

## Setter et champ : les autres formes

Deux autres formes existent. L'**injection par setter** passe la dépendance par une méthode annotée `@Autowired` après la construction. Elle se justifie pour une dépendance réellement optionnelle ou modifiable, ce qui est rare. L'**injection par champ** pose `@Autowired` directement sur un champ.

```java
@Service
public class ServiceFactures {

    @Autowired
    private FactureRepository depot;
}
```

Elle est concise, et on la rencontre beaucoup dans du code ancien et dans des tutoriels, mais elle est à éviter dans le code de production. Le champ ne peut pas être `final`, la dépendance est cachée, et la classe ne peut être testée qu'à l'aide de Spring ou de la réflexion, puisqu'aucun constructeur ne permet de lui passer ses collaborateurs. Spring y parvient en écrivant dans un champ privé par réflexion, après la construction. Dans les classes de test, en revanche, l'injection par champ reste courante et acceptable, comme le montrera le chapitre 32.

## Plusieurs implémentations d'une interface

Quand un service demande un `Notificateur` et que deux beans implémentent cette interface, Spring ne peut pas choisir seul. Plusieurs solutions existent.

`@Primary` désigne l'implémentation par défaut :

```java
@Component
@Primary
public class NotificateurEmail implements Notificateur { /* ... */ }

@Component
public class NotificateurSms implements Notificateur { /* ... */ }
```

`@Qualifier` désigne explicitement un bean par son nom au point d'injection :

```java
@Service
public class ServiceLivraisons {

    private final Notificateur notificateur;

    public ServiceLivraisons(@Qualifier("notificateurSms") Notificateur notificateur) {
        this.notificateur = notificateur;
    }
}
```

Enfin, on peut demander **toutes** les implémentations, sous la forme d'une `List<Notificateur>` ou d'une `Map<String, Notificateur>` dont les clés sont les noms des beans.

```java
@Service
public class DiffusionAlertes {

    private final List<Notificateur> notificateurs;

    public DiffusionAlertes(List<Notificateur> notificateurs) {
        this.notificateurs = notificateurs;
    }

    public void diffuser(String destinataire, String message) {
        notificateurs.forEach(n -> n.envoyer(destinataire, message));
    }
}
```

Cette forme permet d'ajouter un canal en créant simplement une nouvelle classe, sans toucher au service. L'ordre de la liste se contrôle avec `@Order`. La variante en `Map` sert à choisir une stratégie à l'exécution, par exemple un calculateur de frais de port selon le transporteur choisi.

## Ports et adapters avec l'injection

L'injection de dépendances est l'outil qui rend l'architecture ports et adapters naturelle avec Spring. Le cœur de l'application définit une interface selon ses besoins, le **port** : `CommandeRepository`, `Notificateur`. Les **adapters** l'implémentent avec une technologie précise et sont déclarés comme beans : `CommandeJpaRepository` annoté `@Repository`, `NotificateurEmail` annoté `@Component`. Le service métier reçoit le port dans son constructeur et ignore totalement quel adapter le conteneur lui fournit. Changer de base de données ou de fournisseur de courriels revient à remplacer un bean. Le chapitre 22 construit une application complète selon ce principe, en allant jusqu'à garder le cœur métier libre de toute annotation Spring grâce à des classes `@Configuration` qui déclarent les services avec `@Bean`.

## Tester sans Spring, et ce qui se passe en coulisses

Puisque `ServiceCommandes` est une classe ordinaire, un test unitaire n'a pas besoin de Spring : il appelle le constructeur.

```java
class ServiceCommandesTest {

    @Test
    void confirmerPrevientLeClient() {
        var depot = new CommandesEnMemoire();
        var notificateur = new NotificateurEnMemoire();
        var horloge = Clock.fixed(Instant.parse("2026-03-01T10:00:00Z"), ZoneOffset.UTC);
        depot.enregistrer(Commande.nouvelle(42L, "client@exemple.be"));

        var service = new ServiceCommandes(depot, notificateur, horloge);
        service.confirmer(42L);

        assertThat(notificateur.envoyes).containsExactly("client@exemple.be : Votre commande est confirmée.");
    }
}
```

Le test démarre en quelques millisecondes, sans contexte Spring. C'est un argument majeur en faveur de l'injection par constructeur.

En coulisses, le conteneur procède en plusieurs étapes, toutes fondées sur la réflexion décrite au chapitre 14 du livre consacré à Java. Le scan lit les métadonnées des classes et enregistre une définition de bean pour chaque classe annotée. Le conteneur examine ensuite le constructeur de chaque classe, déduit le type de chacun de ses paramètres, cherche les beans compatibles, les crée d'abord si besoin, puis invoque le constructeur. Le graphe des dépendances est ainsi parcouru en profondeur. Des **post-processeurs** peuvent ensuite enrichir ou envelopper les beans créés, ce qui permet notamment la création des proxies du chapitre 6.

## Lire les erreurs de démarrage

Comme ces opérations se déroulent au démarrage, les erreurs de configuration apparaissent à ce moment-là, et Spring Boot les résume dans un rapport lisible.

```shell
***************************
APPLICATION FAILED TO START
***************************

Description:

Parameter 1 of constructor in com.boutique.commandes.ServiceCommandes required a bean of type 'com.boutique.commandes.Notificateur' that could not be found.

Action:

Consider defining a bean of type 'com.boutique.commandes.Notificateur' in your configuration.
```

Ce message correspond à une `NoSuchBeanDefinitionException` : aucun bean ne correspond. Les causes habituelles sont une annotation oubliée sur l'implémentation, une classe placée hors du paquet scanné, ou une auto-configuration qui ne s'est pas déclenchée faute de dépendance ou de propriété. Le message inverse, « required a single bean, but 2 were found », correspond à une `NoUniqueBeanDefinitionException` et se résout avec `@Primary` ou `@Qualifier`.

Un troisième cas est la **dépendance circulaire** : A a besoin de B, qui a besoin de A. Avec l'injection par constructeur, aucun des deux ne peut être créé en premier. Depuis Spring Boot 2.6, ces cycles sont refusés par défaut, et le rapport affiche le cycle sous forme de schéma. Une propriété permet de les réautoriser, mais c'est presque toujours une mauvaise idée : un cycle révèle un problème de conception. On le résout en extrayant la partie commune dans un troisième bean, ou en remplaçant l'appel direct par un événement, comme le montrera le chapitre 28.

<aside class="key-takeaways">

L'inversion de contrôle confie la création et l'assemblage des objets à un conteneur, l'`ApplicationContext`, qui gère des beans. On déclare un bean avec un stéréotype (`@Component`, `@Service`, `@Repository`, `@Controller`) trouvé par le scan à partir du paquet de la classe principale, ou avec une méthode `@Bean` dans une classe `@Configuration` pour le code tiers. L'injection par constructeur, avec des champs `final` et un `@Autowired` implicite, est la forme recommandée : elle rend les dépendances explicites et permet de tester la classe sans Spring. Quand plusieurs beans implémentent une interface, `@Primary`, `@Qualifier`, ou l'injection d'une `List` ou d'une `Map` lèvent l'ambiguïté. L'interface injectée joue le rôle de port et le bean qui l'implémente celui d'adapter. Les erreurs de câblage apparaissent au démarrage, et les dépendances circulaires, refusées par défaut, signalent un défaut de conception.

</aside>
