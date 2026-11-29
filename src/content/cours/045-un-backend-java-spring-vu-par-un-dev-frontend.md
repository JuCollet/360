---
numero: 45
titre: "Un backend Java/Spring vu par un dev frontend"
objectif: "Lire et comprendre la structure d'une app Spring : controllers, services, repositories, injection."
partie: "IV"
---

Une grande partie des backends d'entreprise est écrite en Java avec Spring, et un développeur frontend finit tôt ou tard par ouvrir un tel projet : pour comprendre pourquoi un endpoint renvoie une erreur, vérifier le format exact d'une réponse, proposer une petite correction ou simplement discuter d'égal à égal avec l'équipe backend. Le code paraît d'abord déroutant, couvert d'annotations, découpé en couches, avec des objets qui apparaissent sans qu'on voie jamais de `new`. Ce chapitre donne les clés pour lire une application Spring Boot : son organisation, le mécanisme d'injection qui relie ses composants, le chemin d'une requête de bout en bout, et les pièges qu'on retrouve d'un projet à l'autre. Le but n'est pas d'écrire du Java, mais de savoir où chercher et de comprendre ce qu'on lit.

## Spring et Spring Boot

**Spring Framework** est, au cœur, un **conteneur d'inversion de contrôle** : au lieu que le code crée lui-même ses objets et les relie entre eux, il les déclare, et le conteneur les instancie, les assemble et gère leur cycle de vie. Autour de ce noyau gravitent de nombreux modules : web, accès aux données, sécurité, messagerie. **Spring Boot** est une surcouche qui rend tout cela utilisable sans configuration fastidieuse. Il apporte des **starters**, des dépendances groupées par usage comme `spring-boot-starter-web` ou `spring-boot-starter-data-jpa`, une **configuration automatique** qui détecte ce qui est présent et le configure avec des valeurs par défaut raisonnables, et un serveur web embarqué, Tomcat le plus souvent : l'application se lance comme un simple programme, sans serveur d'applications à installer.

Pour un développeur frontend, l'analogie la plus juste est celle d'un framework à conventions comme Next.js : la structure attendue, les conventions de nommage et la configuration par défaut font une bonne partie du travail, à condition de les connaître. Le fichier `pom.xml` de Maven, ou `build.gradle` de Gradle, joue le rôle du `package.json` : dépendances, version de Java, extensions de build. Le point d'entrée est une classe annotée `@SpringBootApplication` dont la méthode `main` démarre tout.

## L'injection de dépendances

Le mécanisme central est l'**injection de dépendances**. Les objets gérés par le conteneur s'appellent des **beans**. Une classe devient un bean quand elle porte une annotation de stéréotype : `@Component` de façon générique, ou ses variantes qui indiquent le rôle, `@RestController`, `@Service`, `@Repository`. Au démarrage, Spring parcourt les paquets de l'application, crée une instance de chaque bean et fournit à chacun les beans dont il a besoin, en général par son constructeur.

```java
@Service
public class CommandeService {

    private final CommandeRepository commandes;
    private final PaiementClient paiements;

    public CommandeService(CommandeRepository commandes, PaiementClient paiements) {
        this.commandes = commandes;
        this.paiements = paiements;
    }
}
```

Le service ne crée ni son dépôt ni son client de paiement : il les déclare dans son constructeur, et Spring les lui passe. C'est ce qui explique l'absence de `new` dans le code applicatif. L'analogie frontend est le Context de React : un composant ne construit pas le client d'API qu'il utilise, il le reçoit d'un fournisseur placé plus haut, ce qui permet d'en substituer un autre dans les tests. De la même façon, un test unitaire du service lui passe un faux dépôt, sans base de données.

Quand une dépendance est une interface avec plusieurs implémentations, l'annotation `@Primary` désigne celle par défaut et `@Qualifier` choisit explicitement. Les objets qui ne viennent pas du code de l'application, comme un client HTTP configuré, se déclarent dans une classe `@Configuration` par des méthodes annotées `@Bean`. On rencontre parfois l'injection directe dans un champ avec `@Autowired` ; l'injection par constructeur est préférée, parce qu'elle rend les dépendances visibles, permet des champs `final` et facilite les tests. Dans beaucoup de projets, l'annotation `@RequiredArgsConstructor` de la bibliothèque Lombok génère ce constructeur automatiquement : si un service n'a pas de constructeur visible mais des champs `final`, c'est probablement elle. Lombok génère aussi les accesseurs avec `@Getter` et `@Setter`, ou une classe de données complète avec `@Data`.

Un point capital : par défaut, chaque bean est un **singleton**, une seule instance partagée par toutes les requêtes, traitées en parallèle par plusieurs fils d'exécution. Un service ne doit donc conserver aucun état propre à une requête dans ses champs. Un champ `utilisateurCourant` dans un service, modifié à chaque requête, serait écrasé par les requêtes concurrentes et ferait fuiter les données d'un utilisateur vers un autre.

## L'organisation en couches

Une application Spring classique se découpe en trois couches, dont chacune ne parle qu'à la suivante.

- Le **contrôleur** reçoit la requête HTTP, extrait et valide les paramètres, appelle un service et transforme le résultat en réponse. Il ne contient pas de logique métier.
- Le **service** porte la logique métier et délimite les transactions. C'est là que se décide qu'une commande annulée ne peut plus être payée.
- Le **repository**, ou dépôt, accède aux données. Le motif est présenté plus en détail dans la partie consacrée aux design patterns.

Le code peut être rangé par couche, un paquet `controller`, un paquet `service`, un paquet `repository`, ou par fonctionnalité, un paquet `commande` contenant son contrôleur, son service et son dépôt. Le rangement par fonctionnalité passe mieux à l'échelle, parce qu'une modification touche un seul paquet, et prépare les découpages en modules que la partie consacrée à l'architecture approfondit.

## Les contrôleurs

Un contrôleur REST se lit presque comme une table de routage.

```java
@RestController
@RequestMapping("/v1/commandes")
@RequiredArgsConstructor
public class CommandeController {

    private final CommandeService service;

    @GetMapping("/{id}")
    public CommandeDto lire(@PathVariable long id) {
        return service.trouver(id);
    }

    @GetMapping
    public Page<CommandeDto> lister(@RequestParam(defaultValue = "payee") String statut,
                                    Pageable pagination) {
        return service.lister(statut, pagination);
    }

    @PostMapping
    public ResponseEntity<CommandeDto> creer(@Valid @RequestBody NouvelleCommande demande) {
        CommandeDto creee = service.creer(demande);
        return ResponseEntity.created(URI.create("/v1/commandes/" + creee.id())).body(creee);
    }
}
```

`@RequestMapping` fixe le préfixe des chemins, `@GetMapping` et `@PostMapping` associent une méthode à un verbe et à un chemin. `@PathVariable` lit un segment du chemin, `@RequestParam` un paramètre de requête, `@RequestBody` le corps JSON, converti en objet Java par la bibliothèque Jackson ; la valeur de retour est convertie en JSON de la même façon. `ResponseEntity` permet de contrôler le code de statut et les en-têtes, ici un `201 Created` avec `Location`. Le paramètre `Pageable` est rempli automatiquement à partir de `?page=0&size=20&sort=creeLe,desc` : c'est une pagination par décalage, avec les limites décrites au chapitre 41.

La validation s'exprime par des annotations sur l'objet reçu, comme `@NotBlank`, `@Email` ou `@Positive`, et s'active avec `@Valid`. En cas d'échec, Spring lève une exception que l'application transforme en réponse `400`. Les erreurs sont centralisées dans une classe annotée `@RestControllerAdvice`, dont les méthodes `@ExceptionHandler` associent chaque type d'exception à une réponse HTTP, souvent au format `ProblemDetail`, qui implémente le format d'erreur normalisé des API HTTP. C'est là qu'il faut chercher quand on se demande pourquoi une erreur métier se transforme en `404` ou en `409`.

On remarque enfin que le contrôleur renvoie des **DTO**, des objets de transfert, souvent des `record` Java, et jamais directement les entités de la base. Exposer une entité ferait fuiter des champs internes, permettrait au client de modifier des champs qu'il ne devrait pas toucher en les ajoutant au corps de la requête, et pourrait déclencher des chargements de données inattendus pendant la conversion en JSON.

## Les services et les transactions

L'annotation `@Transactional` sur une méthode de service ouvre une transaction au début de la méthode et la valide à la fin, ou l'annule si une exception s'échappe : c'est la traduction directe des transactions du chapitre 16. Deux subtilités surprennent régulièrement. Par défaut, seules les exceptions non vérifiées, celles qui héritent de `RuntimeException`, provoquent l'annulation ; une exception vérifiée laisse la transaction se valider, sauf configuration contraire. Ensuite, Spring implémente cette annotation en enveloppant le bean dans un **proxy**, un objet intermédiaire qui ouvre la transaction avant d'appeler la vraie méthode. Un appel venu de l'extérieur passe par le proxy ; un appel d'une méthode à une autre de la même classe ne passe pas par lui, et l'annotation de la méthode appelée est alors ignorée. Le même mécanisme de proxy explique le comportement de `@Cacheable`, qui applique le cache à côté du chapitre 44, de `@Async` et de `@Retryable`.

Une transaction doit rester courte. Appeler un service tiers lent ou envoyer un courriel à l'intérieur d'une méthode transactionnelle garde une connexion à la base et des verrous ouverts pendant toute la durée de l'appel ; ces effets externes se placent après la validation, ou passent par une file comme au chapitre 42. `@Transactional(readOnly = true)` sur les méthodes de lecture permet quelques optimisations et documente l'intention.

## La persistance avec Spring Data JPA

L'accès aux données passe le plus souvent par **JPA**, la norme Java de correspondance entre objets et tables, implémentée par **Hibernate**. Une classe annotée `@Entity` correspond à une table, `@Id` désigne la clé primaire, et des annotations comme `@ManyToOne` ou `@OneToMany` décrivent les relations. **Spring Data** ajoute une facilité remarquable : il suffit de déclarer une interface qui hérite de `JpaRepository` pour obtenir les opérations courantes, et le nom même des méthodes devient une requête.

```java
public interface CommandeRepository extends JpaRepository<Commande, Long> {

    Page<Commande> findByStatutOrderByCreeLeDesc(String statut, Pageable pagination);

    @Query("select c from Commande c join fetch c.lignes where c.id = :id")
    Optional<Commande> trouverAvecLignes(long id);
}
```

Aucune implémentation n'est écrite : Spring la génère au démarrage en analysant le nom `findByStatutOrderByCreeLeDesc`. Pour les requêtes plus complexes, `@Query` donne la requête explicitement, en JPQL ou en SQL natif. Ce confort a le revers décrit au chapitre 20 : les relations sont souvent chargées paresseusement, et parcourir les lignes de cent commandes déclenche cent requêtes supplémentaires. Le `join fetch` de l'exemple charge les lignes dans la même requête. Un réglage par défaut de Spring Boot, appelé open-in-view, garde la connexion ouverte jusqu'à la fin du rendu de la réponse, ce qui masque ces chargements paresseux au lieu de les signaler ; beaucoup d'équipes le désactivent. Le schéma de la base évolue par des scripts de migration versionnés, gérés par Flyway ou Liquibase, selon les principes du chapitre 24.

## Configuration et profils

La configuration vit dans `application.yml` ou `application.properties` : port, URL de la base, niveaux de journalisation, paramètres métier. Les **profils** permettent des variantes, `application-dev.yml` et `application-prod.yml`, activées par une variable d'environnement. Toute propriété peut être surchargée par une variable d'environnement, ce qui permet de déployer la même image dans tous les environnements. Le code lit la configuration avec `@Value` pour une valeur isolée, ou de préférence avec une classe `@ConfigurationProperties` typée qui regroupe un ensemble de paramètres. Les secrets n'ont pas leur place dans ces fichiers : ils sont injectés à l'exécution, comme l'a montré le chapitre 34.

## Suivre une requête de bout en bout

Une requête `GET /v1/commandes/42` traverse l'application dans cet ordre. Tomcat la reçoit et lui attribue un fil d'exécution de son pool. Elle traverse une **chaîne de filtres**, dont ceux de Spring Security, qui vérifient par exemple le jeton JWT du chapitre 30 ou du chapitre 31 et refusent la requête avec un `401` avant tout code applicatif. Le `DispatcherServlet`, aiguilleur central de Spring MVC, trouve la méthode de contrôleur correspondant au chemin, convertit les paramètres et lance la validation. Le contrôleur appelle le service à travers son proxy transactionnel, le service appelle le dépôt, Hibernate génère et exécute le SQL. Au retour, Jackson convertit le DTO en JSON, et une exception éventuelle est interceptée par le `@RestControllerAdvice`.

Ce modèle, un fil d'exécution par requête, est simple à lire et à déboguer, mais un fil bloqué sur une base lente ou un service tiers ne fait rien d'autre en attendant. Deux alternatives existent. **Spring WebFlux** adopte un modèle réactif, non bloquant, proche de la boucle d'événements de Node.js, au prix d'un code bien plus difficile à lire. Les **fils virtuels** de Java 21, que Spring Boot sait utiliser, gardent le style bloquant classique tout en rendant les fils si légers qu'on peut en avoir des centaines de milliers ; ils réduisent fortement l'intérêt de WebFlux pour les applications ordinaires.

## Lire un projet inconnu

Face à un projet Spring qu'on découvre, un ordre de lecture efficace consiste à ouvrir d'abord le fichier de build pour connaître la version de Java, de Spring Boot et les starters utilisés, puis la configuration et ses profils, puis le paquet des contrôleurs, qui donne la carte de l'API. Si le projet utilise springdoc, une interface Swagger générée à partir des contrôleurs liste tous les endpoints avec leurs schémas. Les points de terminaison de **Spring Boot Actuator**, comme `/actuator/health`, exposent l'état de l'application et servent de sondes de santé, que la partie consacrée à l'infrastructure et au DevOps reprend avec Kubernetes. Les tests sont aussi une excellente documentation : `@WebMvcTest` teste un contrôleur seul, `@DataJpaTest` un dépôt, `@SpringBootTest` l'application entière, souvent avec Testcontainers pour démarrer une vraie base dans un conteneur.

<aside class="retenir">

Spring est un conteneur d'inversion de contrôle : les classes annotées deviennent des beans, instanciés et reliés par injection, de préférence par le constructeur, ce qui explique l'absence de `new`. Les beans sont des singletons partagés et ne doivent garder aucun état de requête. L'application se découpe en contrôleurs, qui traduisent le HTTP et renvoient des DTO, services, qui portent le métier et les transactions, et dépôts Spring Data, dont les méthodes sont générées à partir de leur nom. `@Transactional`, `@Cacheable` et `@Async` reposent sur des proxies, contournés par les appels internes à une classe. Les erreurs sont centralisées dans un `@RestControllerAdvice`, la configuration dans `application.yml` et ses profils, et le chargement paresseux de JPA reste la première source du problème N+1.

</aside>
