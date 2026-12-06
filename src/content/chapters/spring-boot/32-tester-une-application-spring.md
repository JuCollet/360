---
book: "spring-boot"
number: 32
title: "Tester une application Spring"
goal: "Choisir entre tests de tranche, @SpringBootTest, MockMvc et Testcontainers selon ce qu'on veut vérifier."
part: "Tests et production"
---

Côté front, la boîte à outils est familière : Vitest pour les fonctions et les hooks, Testing Library pour rendre un composant et l'interroger comme le ferait un utilisateur, MSW pour intercepter les appels réseau, Playwright pour piloter un vrai navigateur sur l'application déployée. Chaque outil répond à une question différente, et un bon projet les combine sans demander à l'un de faire le travail de l'autre. Spring Boot propose la même gradation : des tests unitaires qui ignorent Spring, des tests « de tranche » qui démarrent seulement une partie de l'application, et des tests d'intégration qui démarrent tout, base de données comprise. Le livre consacré à Java a présenté JUnit 5, AssertJ et Mockito ; ce chapitre montre comment Spring s'appuie sur eux, comment choisir le bon niveau pour chaque vérification, et comment garder une suite de tests rapide en intégration continue, en reprenant la boutique et son architecture ports et adapters.

## La pyramide des tests appliquée à Spring

La pyramide classique place à la base beaucoup de tests unitaires rapides, au milieu des tests d'intégration plus coûteux, au sommet quelques tests de bout en bout. Avec l'architecture ports et adapters du chapitre 22, chaque étage trouve naturellement sa cible.

| Étage | Cible dans la boutique | Outil Spring | Équivalent front |
| --- | --- | --- | --- |
| Unitaire | domaine et services applicatifs, avec des fakes des ports | aucun : JUnit, AssertJ | Vitest sur une fonction ou un hook |
| Tranche web | contrôleurs, validation, erreurs, sécurité | `@WebMvcTest` avec MockMvc | Testing Library sur un composant |
| Tranche données | repositories et requêtes | `@DataJpaTest` avec Testcontainers | aucun équivalent direct |
| Tranche client HTTP | adapters sortants | `@RestClientTest`, WireMock | MSW |
| Intégration | application complète sur un port réel | `@SpringBootTest` | Playwright sur un environnement local |

Le principe directeur est simple : on teste chaque règle au niveau le plus bas où elle peut être vérifiée. La règle « une commande est refusée si le stock est insuffisant » appartient au domaine et se teste sans Spring. Le fait que cette erreur devienne une réponse 409 au format Problem Details appartient au contrôleur et au gestionnaire d'erreurs du chapitre 11 : c'est un test de tranche web. Le fait que la requête de chargement des lignes ne déclenche pas de N+1 appartient au repository : c'est un test de tranche données. Il ne reste au sommet que quelques scénarios qui vérifient que l'ensemble est correctement assemblé.

Côté dépendances, Spring Boot 4 découpe le support de test comme il découpe les starters : à côté de `spring-boot-starter-webmvc`, on ajoute `spring-boot-starter-webmvc-test`, et chaque technologie dispose ainsi de son starter de test, qui apporte JUnit, AssertJ, Mockito et les annotations de tranche correspondantes. Ces modules ont aussi déplacé plusieurs annotations dans de nouveaux paquetages : un projet migré depuis Boot 3 doit souvent corriger ses imports, ce que l'IDE fait sans peine.

```xml
<dependency>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-webmvc-test</artifactId>
    <scope>test</scope>
</dependency>
<dependency>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-testcontainers</artifactId>
    <scope>test</scope>
</dependency>
<dependency>
    <groupId>org.testcontainers</groupId>
    <artifactId>testcontainers-postgresql</artifactId>
    <scope>test</scope>
</dependency>
<!-- Testcontainers 2 préfixe ses modules par testcontainers- : l'ancien artefact org.testcontainers:postgresql de la 1.x -->
```

## Le domaine sans Spring : des fakes pour les ports

Pour isoler la règle de stock, on utilise ici une version simplifiée du cas d'utilisation du chapitre 22, qui garde ses noms mais remplace le catalogue et le paiement par un port de stock. Le service qui passe une commande dépend de deux ports sortants : `CommandeRepositoryPort`, présenté au chapitre 18 et repris au chapitre 22, dont la méthode `ajouter` renvoie ici le `CommandeId` de la commande créée, et un port de stock. Comme il ne dépend d'aucune classe Spring, on l'instancie avec `new` dans le test, en lui donnant des implémentations en mémoire des ports.

```java
public record LigneDemande(long idProduit, int quantite) {}

public record DemandeCommande(long idClient, String adresseLivraison, List<LigneDemande> lignes) {}

public interface StockPort {
    int disponible(long idProduit);
    void reserver(long idProduit, int quantite);
}

public interface PasserCommandeUseCase {
    CommandeId passer(DemandeCommande commande);
}

public class PasserCommandeService implements PasserCommandeUseCase {

    private final CommandeRepositoryPort commandes;
    private final StockPort stock;

    public PasserCommandeService(CommandeRepositoryPort commandes, StockPort stock) {
        this.commandes = commandes;
        this.stock = stock;
    }

    @Override
    public CommandeId passer(DemandeCommande commande) {
        for (LigneDemande ligne : commande.lignes()) {
            if (stock.disponible(ligne.idProduit()) < ligne.quantite()) {
                throw new StockInsuffisantException(ligne.idProduit());
            }
        }
        commande.lignes().forEach(ligne -> stock.reserver(ligne.idProduit(), ligne.quantite()));
        return commandes.ajouter(commande);
    }
}
```

Un **fake** est une vraie implémentation, simplifiée, d'un port : une `Map` au lieu d'une base. Contrairement à un mock Mockito, il a un comportement réaliste et se réutilise dans tous les tests, ce qui rend les tests plus lisibles et moins fragiles face aux refactorings.

```java
class StockEnMemoire implements StockPort {

    private final Map<Long, Integer> quantites = new HashMap<>();

    void approvisionner(long idProduit, int quantite) {
        quantites.merge(idProduit, quantite, Integer::sum);
    }

    @Override
    public int disponible(long idProduit) {
        return quantites.getOrDefault(idProduit, 0);
    }

    @Override
    public void reserver(long idProduit, int quantite) {
        quantites.merge(idProduit, -quantite, Integer::sum);
    }
}

class CommandesEnMemoire implements CommandeRepositoryPort {

    private final List<DemandeCommande> enregistrees = new ArrayList<>();

    List<DemandeCommande> enregistrees() {
        return List.copyOf(enregistrees);
    }

    @Override
    public CommandeId ajouter(DemandeCommande commande) {
        enregistrees.add(commande);
        return CommandeId.nouveau();
    }

    @Override
    public Optional<Commande> trouver(CommandeId id) {
        throw new UnsupportedOperationException("non utilisé par ces tests");
    }
}
```

Pour construire les données, on évite de répéter des constructeurs à rallonge dans chaque test. Le motif **builder de test** fournit des valeurs par défaut valides et ne demande de préciser que ce qui compte pour le test ; le motif **Object Mother** regroupe des objets types nommés, comme « un client professionnel » ou « une commande payée ».

```java
final class DemandeCommandeBuilder {

    private long idClient = 7L;
    private String adresseLivraison = "Rue des Tilleuls 12, 1000 Bruxelles";
    private final List<LigneDemande> lignes = new ArrayList<>();

    static DemandeCommandeBuilder uneDemandeCommande() {
        return new DemandeCommandeBuilder();
    }

    DemandeCommandeBuilder pourLeClient(long idClient) {
        this.idClient = idClient;
        return this;
    }

    DemandeCommandeBuilder avecLigne(long idProduit, int quantite) {
        lignes.add(new LigneDemande(idProduit, quantite));
        return this;
    }

    DemandeCommande construire() {
        return new DemandeCommande(idClient, adresseLivraison, List.copyOf(lignes));
    }
}

class PasserCommandeServiceTest {

    private final StockEnMemoire stock = new StockEnMemoire();
    private final CommandesEnMemoire commandes = new CommandesEnMemoire();
    private final PasserCommandeService service = new PasserCommandeService(commandes, stock);

    @Test
    void reserveLeStockEtEnregistreLaCommande() {
        stock.approvisionner(10L, 5);

        CommandeId id = service.passer(uneDemandeCommande().avecLigne(10L, 2).construire());

        assertThat(id).isNotNull();
        assertThat(stock.disponible(10L)).isEqualTo(3);
        assertThat(commandes.enregistrees()).hasSize(1);
    }

    @Test
    void refuseLaCommandeSiUnProduitManque() {
        stock.approvisionner(10L, 1);
        var commande = uneDemandeCommande().avecLigne(10L, 2).construire();

        assertThatThrownBy(() -> service.passer(commande))
                .isInstanceOf(StockInsuffisantException.class);
        assertThat(stock.disponible(10L)).isEqualTo(1);
        assertThat(commandes.enregistrees()).isEmpty();
    }
}
```

Ces tests s'exécutent en quelques millisecondes, comme des tests Vitest. C'est l'argument le plus concret en faveur d'un domaine découplé de Spring : la plupart des règles métier se vérifient sans démarrer quoi que ce soit.

## @SpringBootTest et le cache des contextes

À l'autre extrémité, `@SpringBootTest` démarre le contexte complet, avec toute l'auto-configuration du chapitre 4. Par défaut, l'environnement web est simulé (`MOCK`) : aucun serveur n'écoute, et l'on appelle l'application avec MockMvc. Avec `webEnvironment = RANDOM_PORT`, Tomcat démarre réellement sur un port libre, qu'on récupère avec `@LocalServerPort`.

```java
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import(ConteneursDeTest.class)
class CatalogueIntegrationTest {

    @LocalServerPort
    int port;

    @Autowired
    ProduitJpaRepository produits;

    @BeforeEach
    void viderLeCatalogue() {
        produits.deleteAll();
    }

    @Test
    void exposeLesProduitsDuCatalogue() {
        produits.save(new ProduitJpa("Théière en fonte", new BigDecimal("39.90"), 12));
        RestClient client = RestClient.create("http://localhost:" + port);

        ResponseEntity<String> reponse = client.get().uri("/api/produits")
                .retrieve()
                .toEntity(String.class);

        assertThat(reponse.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(reponse.getBody()).contains("Théière en fonte");
    }
}
```

Dans les classes de test, l'injection par champ avec `@Autowired` reste l'usage, car c'est JUnit qui instancie la classe. Spring Framework 7 propose aussi `RestTestClient`, un client de test fluide pensé pour ce type de vérification ; un simple `RestClient` suffit pour l'exemple.

Démarrer un contexte complet prend plusieurs secondes. Pour ne pas payer ce prix à chaque classe, le framework de test de Spring met les contextes en **cache** : deux classes de test qui demandent exactement la même configuration partagent le même contexte, démarré une seule fois pendant l'exécution de la suite. La clé du cache comprend les classes de configuration, les profils actifs, les propriétés de test, les initialiseurs et les beans remplacés par `@MockitoBean`. La moindre différence crée un nouveau contexte, qui reste en mémoire avec ses connexions et ses conteneurs. Trois habitudes cassent ce cache sans qu'on s'en rende compte : un `@MockitoBean` différent dans chaque classe, des `properties` ou des profils variant d'une classe à l'autre, et `@DirtiesContext`, qui jette le contexte après usage. On les remplace par une classe de base commune, qui porte les annotations partagées, et par un nettoyage explicite des données plutôt que par un redémarrage. Les journaux du framework de test, au niveau `DEBUG` pour le paquetage `org.springframework.test.context.cache`, indiquent les taux de succès du cache.

## Les tranches : @WebMvcTest, @DataJpaTest, @JsonTest, @RestClientTest

Une **tranche** ne charge que l'auto-configuration et les beans utiles à une couche. `@WebMvcTest(ControleurCommandes.class)` démarre Spring MVC, les convertisseurs JSON, la validation, les `@ControllerAdvice` et les filtres, mais aucun service ni repository : les dépendances du contrôleur sont remplacées par des doublures déclarées avec **`@MockitoBean`**. Cette annotation, introduite par Spring Framework 6.2, remplace `@MockBean` et `@SpyBean`, retirés de Spring Boot 4 ; `@MockitoSpyBean` enveloppe un vrai bean dans un espion. Le contrôleur testé est celui de la boutique, qui reçoit le port entrant `PasserCommandeUseCase`.

```java
@RestController
@RequestMapping("/api/commandes")
public class ControleurCommandes {

    private final PasserCommandeUseCase passerCommande;

    public ControleurCommandes(PasserCommandeUseCase passerCommande) {
        this.passerCommande = passerCommande;
    }

    @PostMapping
    public ResponseEntity<CommandeCreeeDto> creer(@Valid @RequestBody PasserCommandeRequete requete) {
        CommandeId id = passerCommande.passer(requete.versDemande());
        return ResponseEntity.created(URI.create("/api/commandes/" + id.valeur()))
                .body(new CommandeCreeeDto(id.valeur().toString()));
    }
}

public record CommandeCreeeDto(String id) {}

public record PasserCommandeRequete(@Positive long idClient, @NotBlank String adresseLivraison,
                                   @NotEmpty List<LigneDemande> lignes) {

    public DemandeCommande versDemande() {
        return new DemandeCommande(idClient, adresseLivraison, lignes);
    }
}
```

Spring Framework 6.2 a ajouté **`MockMvcTester`**, une variante de MockMvc qui s'utilise avec les assertions AssertJ ; il est disponible dans une tranche web dès qu'AssertJ est présent.

```java
@WebMvcTest(ControleurCommandes.class)
@Import(ConfigurationSecurite.class)
class ControleurCommandesTest {

    private static final String CORPS = """
            {"idClient": 7, "adresseLivraison": "Rue des Tilleuls 12",
             "lignes": [{"idProduit": 10, "quantite": 2}]}
            """;

    @Autowired
    MockMvcTester mvc;

    @MockitoBean
    PasserCommandeUseCase passerCommande;

    @MockitoBean
    JwtDecoder jwtDecoder;

    @Test
    void creeUneCommande() {
        given(passerCommande.passer(any()))
                .willReturn(new CommandeId(UUID.fromString("7f3c9a2e-5b1d-4c08-9a6e-2f1d3c4b5a69")));

        assertThat(mvc.post().uri("/api/commandes")
                .with(jwt())
                .contentType(MediaType.APPLICATION_JSON)
                .content(CORPS))
                .hasStatus(HttpStatus.CREATED)
                .bodyJson().extractingPath("$.id").isEqualTo("7f3c9a2e-5b1d-4c08-9a6e-2f1d3c4b5a69");
    }

    @Test
    void refuseUneDemandeSansLigne() {
        assertThat(mvc.post().uri("/api/commandes")
                .with(jwt())
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"idClient": 7, "adresseLivraison": "Rue des Tilleuls 12", "lignes": []}
                        """))
                .hasStatus(HttpStatus.BAD_REQUEST);
        verifyNoInteractions(passerCommande);
    }
}
```

La forme classique de MockMvc, avec `perform` et des `ResultMatcher`, reste très répandue et se lit ainsi.

```java
@Autowired
MockMvc mockMvc;

@Test
void renvoie409SiLeStockEstInsuffisant() throws Exception {
    given(passerCommande.passer(any())).willThrow(new StockInsuffisantException(10L));

    mockMvc.perform(post("/api/commandes").with(jwt())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(CORPS))
            .andExpect(status().isConflict())
            .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON));
}
```

Une requête MockMvc ne passe pas par le réseau : elle est remise directement au `DispatcherServlet` décrit au chapitre 7, ce qui rend ces tests rapides tout en couvrant le routage, la désérialisation, la validation du chapitre 10 et la traduction des erreurs du chapitre 11.

`@DataJpaTest` fait de même pour la persistance : entités, repositories Spring Data, `TestEntityManager`, migrations Flyway, et rien d'autre. Chaque test s'exécute dans une transaction annulée à la fin, comme on le verra plus loin. La tranche ne charge pas les classes `@Configuration` de l'application : si l'audit du chapitre 18 est activé dans une classe dédiée, il faut l'importer, faute de quoi `creeeLe` reste nul et l'insertion échoue.

```java
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Import({ConteneursDeTest.class, ConfigurationJpa.class})
class CommandeJpaRepositoryTest {

    @Autowired
    CommandeJpaRepository commandes;

    @Autowired
    TestEntityManager em;

    @Test
    void chargeLesLignesAvecLaCommande() {
        var client = em.persist(new ClientJpa("alice@exemple.test"));
        var produit = em.persist(new ProduitJpa("Théière en fonte", new BigDecimal("39.90"), 12));
        var commande = new CommandeJpa(client, "Rue des Tilleuls 12");
        commande.ajouterLigne(produit, 2);
        long id = em.persistAndFlush(commande).getId();
        em.clear();

        CommandeJpa trouvee = commandes.findAvecLignesById(id).orElseThrow();

        assertThat(Hibernate.isInitialized(trouvee.getLignes())).isTrue();
        assertThat(trouvee.getLignes()).hasSize(1);
    }
}
```

Le `clear` vide le contexte de persistance pour que la lecture reparte réellement de la base, et `Hibernate.isInitialized` vérifie que l'entity graph du chapitre 17 charge bien les lignes en une requête. `Replace.NONE` demande de ne pas substituer une base embarquée à la source de données ; les versions récentes savent reconnaître une base fournie par un conteneur, mais l'écrire rend l'intention explicite.

Deux autres tranches complètent la panoplie. `@JsonTest` ne démarre que Jackson et fournit des `JacksonTester` pour vérifier la forme exacte d'un DTO sérialisé, le contrat que consomme le front, comme le chapitre 9 l'a décrit. `@RestClientTest` cible un adapter sortant : il prépare un `RestClient.Builder` relié à un `MockRestServiceServer`, présenté plus loin.

## Testcontainers et @ServiceConnection : une vraie base PostgreSQL

Il est tentant de tester la persistance sur H2, une base Java en mémoire. C'est une fausse économie. H2 ne connaît ni `ilike`, ni les types JSON, ni les verrous de PostgreSQL ; son mode de compatibilité n'émule qu'une partie du dialecte ; les migrations Flyway du chapitre 20, écrites pour PostgreSQL, ne s'y exécutent pas toujours. Un test vert sur H2 prouve que le code fonctionne sur H2. **Testcontainers** démarre à la place un vrai PostgreSQL dans un conteneur Docker, le temps des tests.

Depuis Spring Boot 3.1, l'annotation **`@ServiceConnection`** relie un conteneur à l'auto-configuration : Boot lit l'adresse, le port, l'utilisateur et le mot de passe du conteneur démarré et configure la source de données en conséquence, sans propriété à écrire. La forme la plus pratique déclare le conteneur comme bean dans une configuration de test.

```java
@TestConfiguration(proxyBeanMethods = false)
public class ConteneursDeTest {

    @Bean
    @ServiceConnection
    PostgreSQLContainer postgres() {
        // Testcontainers 2 : org.testcontainers.postgresql.PostgreSQLContainer, sans paramètre générique ;
        // en 1.x : org.testcontainers.containers.PostgreSQLContainer<?>.
        return new PostgreSQLContainer(DockerImageName.parse("postgres:17-alpine"));
    }
}
```

Spring démarre le conteneur avant les beans qui en dépendent et l'arrête avec le contexte. Comme le contexte est mis en cache, toutes les classes de test qui importent `ConteneursDeTest` avec la même configuration partagent un seul conteneur. Entre deux exécutions de la suite, on peut aller plus loin avec la réutilisation de Testcontainers : `withReuse(true)` sur le conteneur et l'option `testcontainers.reuse.enable=true` dans le fichier `.testcontainers.properties` du répertoire personnel gardent le conteneur vivant d'un lancement à l'autre, ce qui est appréciable en local et inutile en CI. La même configuration sert enfin au développement : une classe principale de test qui appelle `SpringApplication.from(BoutiqueApplication::main).with(ConteneursDeTest.class).run(args)` lance l'application sur une base jetable, sans installation locale de PostgreSQL.

## Tester la sécurité et les clients HTTP

Le module `spring-security-test` fournit de quoi simuler un utilisateur, sans serveur d'autorisation. L'annotation `@WithMockUser` place un utilisateur authentifié dans le contexte de sécurité du chapitre 24, avec les rôles demandés. Le post-processeur `jwt()`, vu dans les tests précédents, fabrique une authentification JWT comme celle du chapitre 25, à laquelle on peut ajouter des autorités ou des claims ; d'où le `JwtDecoder` remplacé par une doublure, nécessaire au démarrage de la configuration de serveur de ressources mais jamais appelé. L'`@Import(ConfigurationSecurite.class)` est indispensable : une tranche web ne charge pas les classes de configuration, et sans lui on testerait la sécurité par défaut de Boot plutôt que la sienne.

```java
@Test
@WithMockUser(roles = "CLIENT")
void unClientNAccedePasAuTableauDesCommandes() {
    assertThat(mvc.get().uri("/api/admin/commandes")).hasStatus(HttpStatus.FORBIDDEN);
}

@Test
void unAppelAnonymeEstRefuse() {
    assertThat(mvc.get().uri("/api/admin/commandes")).hasStatus(HttpStatus.UNAUTHORIZED);
}

@Test
void unAdministrateurAvecLeBonScopePeutAnnuler() {
    assertThat(mvc.post().uri("/api/admin/commandes/42/annulation")
            .with(jwt().authorities(new SimpleGrantedAuthority("SCOPE_commandes:ecrire")))
            .with(csrf()))
            .hasStatus(HttpStatus.NO_CONTENT);
}
```

`csrf()` ajoute un jeton CSRF valide : il n'est utile que si la chaîne de filtres active cette protection, comme pour une application à sessions selon le chapitre 26, mais tester explicitement qu'un `POST` sans jeton reçoit un 403 est un bon garde-fou. Les règles portées par `@PreAuthorize` se testent de la même façon, au niveau du contrôleur ou d'un service chargé dans un `@SpringBootTest`.

Pour l'adapter qui appelle le transporteur, présenté au chapitre 14, `@RestClientTest` fournit un `MockRestServiceServer` qui joue le rôle de MSW : il attend des requêtes précises et renvoie des réponses préparées.

```java
@RestClientTest
class TransporteurHttpAdapterTest {

    @TestConfiguration(proxyBeanMethods = false)
    static class AdapterDeTest {

        @Bean
        TransporteurHttpAdapter adapter(RestClient.Builder builder) {
            return new TransporteurHttpAdapter(builder.baseUrl("http://transporteur.test").build());
        }
    }

    @Autowired
    TransporteurHttpAdapter adapter;

    @Autowired
    MockRestServiceServer serveur;

    @Test
    void litLeSuiviDuColis() {
        serveur.expect(requestTo("http://transporteur.test/v2/colis/XY123456BE"))
                .andExpect(method(HttpMethod.GET))
                .andRespond(withSuccess("""
                        {"trackingNumber": "XY123456BE", "status": "IN_TRANSIT",
                         "lastUpdate": "2026-03-01T08:30:00+01:00", "estimatedDelivery": "2026-03-02"}
                        """, MediaType.APPLICATION_JSON));

        var suivi = adapter.suivre("XY123456BE");

        assertThat(suivi).hasValueSatisfying(s -> assertThat(s.statut()).isEqualTo(StatutLivraison.EN_TRANSIT));
        serveur.verify();
    }
}
```

Au chapitre 14, l'adapter n'est pas un composant détecté par le scan : il est construit par la classe `ConfigurationTransporteur`, qui lui fixe aussi sa propre fabrique de requêtes et le détacherait ainsi du serveur simulé. La configuration de test imbriquée le construit donc à partir du `RestClient.Builder` préparé par la tranche, déjà relié au `MockRestServiceServer`. `MockRestServiceServer` agit au niveau du client Spring, sans réseau. **WireMock**, lui, démarre un vrai serveur HTTP local : il vérifie aussi les délais, les en-têtes réels et le comportement de la bibliothèque HTTP sous-jacente, ce qui en fait l'outil préféré des tests d'intégration avec `@SpringBootTest`.

```java
@SpringBootTest
@Import(ConteneursDeTest.class)
class TransporteurHttpAdapterIT {

    @RegisterExtension
    static WireMockExtension transporteur = WireMockExtension.newInstance()
            .options(wireMockConfig().dynamicPort())
            .build();

    @DynamicPropertySource
    static void urlDuTransporteur(DynamicPropertyRegistry registre) {
        registre.add("boutique.transporteur.url-base", transporteur::baseUrl);
        registre.add("boutique.transporteur.cle-api", () -> "cle-de-test");
    }

    @Autowired
    TransporteurPort adapter;

    @Test
    void demandeLeSuiviAvecLaCleApi() {
        transporteur.stubFor(WireMock.get("/v2/colis/XY123456BE")
                .willReturn(WireMock.okJson("""
                        {"trackingNumber": "XY123456BE", "status": "IN_TRANSIT",
                         "lastUpdate": "2026-03-01T08:30:00+01:00", "estimatedDelivery": "2026-03-02"}
                        """)));

        assertThat(adapter.suivre("XY123456BE")).isPresent();
        transporteur.verify(WireMock.getRequestedFor(WireMock.urlEqualTo("/v2/colis/XY123456BE"))
                .withHeader("X-Api-Key", WireMock.equalTo("cle-de-test")));
    }

    @Test
    void abandonneSiLeTransporteurEstTropLent() {
        transporteur.stubFor(WireMock.get("/v2/colis/XY123456BE")
                .willReturn(WireMock.okJson("{}").withFixedDelay(10_000)));

        // suppose un délai de lecture inférieur à dix secondes, comme les cinq secondes réglées au chapitre 14
        assertThatThrownBy(() -> adapter.suivre("XY123456BE"))
                .isInstanceOf(TransporteurIndisponibleException.class);
    }
}
```

Le second test vérifie ce qu'aucun mock en mémoire ne peut montrer : que le délai d'expiration configuré sur le client est réellement appliqué, et que l'adapter traduit bien la `ResourceAccessException` du délai dépassé en `TransporteurIndisponibleException`, comme au chapitre 14. La propriété dynamique fait partie de la clé du cache : on regroupe donc les tests qui utilisent WireMock dans une même classe de base pour qu'ils partagent un contexte.

## Le piège de @Transactional dans les tests

Le chapitre 19 l'a signalé : une classe de test annotée `@Transactional` exécute chaque test dans une transaction annulée à la fin. C'est le comportement par défaut de `@DataJpaTest`, et c'est commode : la base reste propre. Mais la transaction du test englobe celle du code testé. Le service ne valide jamais réellement ; sans `flush` explicite, une contrainte violée ne se manifeste pas ; un chargement paresseux qui lèverait une `LazyInitializationException` en production réussit, la session restant ouverte ; les écouteurs `@TransactionalEventListener` en phase `AFTER_COMMIT` ne sont jamais appelés.

Pour une tranche de persistance qui vérifie des requêtes, cette transaction est acceptable, à condition d'appeler `flush` et `clear` comme dans l'exemple précédent. Pour un test d'intégration qui vérifie le comportement transactionnel d'un service, on retire `@Transactional`, on laisse le service ouvrir et valider ses transactions, et on nettoie la base explicitement dans un `@BeforeEach`, par des `deleteAll` dans l'ordre des clés étrangères ou par un `TRUNCATE ... CASCADE` exécuté avec le `JdbcClient` du chapitre 15. Un test qui appelle un contrôleur sur un port réel avec `RANDOM_PORT` n'est de toute façon jamais couvert par la transaction du test : la requête s'exécute dans un autre thread, celui du serveur.

## Tests d'architecture et organisation en CI

Une architecture ports et adapters se dégrade par petites touches : un import de `jakarta.persistence` dans le domaine, un contrôleur qui appelle directement un repository. Le livre consacré à Java a présenté **ArchUnit**, qui exprime ces règles sous forme de tests.

```java
@AnalyzeClasses(packages = "com.boutique", importOptions = ImportOption.DoNotIncludeTests.class)
class ArchitectureTest {

    @ArchTest
    static final ArchRule leDomaineIgnoreLesFrameworks = noClasses()
            .that().resideInAPackage("..domain..")
            .should().dependOnClassesThat()
            .resideInAnyPackage("org.springframework..", "jakarta.persistence..");

    @ArchTest
    static final ArchRule lesControleursPassentParLesPortsEntrants = noClasses()
            .that().resideInAPackage("..adapter.in.web..")
            .should().dependOnClassesThat().resideInAPackage("..adapter.out.persistence..");
}
```

Avec Spring Modulith, présenté au chapitre 23, un seul test vérifie que les modules ne dépendent que des API publiques les uns des autres : `ApplicationModules.of(BoutiqueApplication.class).verify()`. Le module de test de Modulith permet en outre de démarrer un seul module avec `@ApplicationModuleTest`.

Reste la vitesse. Avec Maven, la convention sépare les tests unitaires, nommés `*Test` et exécutés par Surefire pendant la phase `test`, des tests d'intégration, nommés `*IT` et exécutés par Failsafe pendant la phase `verify`. En CI, `./mvnw verify` lance tout ; en local, `./mvnw test` donne un retour rapide. Les exécuteurs Linux de GitHub Actions disposent de Docker, donc Testcontainers y fonctionne sans configuration. Les leviers de performance sont, dans l'ordre : respecter la pyramide, préserver le cache des contextes, partager les conteneurs, et seulement ensuite paralléliser, avec prudence, car des tests parallèles sur la même base doivent travailler sur des données distinctes.

<aside class="key-takeaways">

On teste chaque règle au niveau le plus bas possible : le domaine et les services applicatifs sans Spring, avec des fakes des ports, des builders et des Object Mothers ; les contrôleurs, la validation, les erreurs et la sécurité avec `@WebMvcTest` et `MockMvc` ou `MockMvcTester` ; les repositories avec `@DataJpaTest` ; la forme du JSON avec `@JsonTest` ; les adapters HTTP avec `@RestClientTest` et `MockRestServiceServer`, ou WireMock. `@MockitoBean` remplace un bean par une doublure et succède à `@MockBean`, retiré de Spring Boot 4. `@SpringBootTest` démarre tout, sur un port réel avec `RANDOM_PORT`, et son coût est amorti par le cache des contextes, qu'on préserve en uniformisant la configuration des tests et en évitant `@DirtiesContext`. Testcontainers et `@ServiceConnection` fournissent un vrai PostgreSQL, plus fiable que H2, partagé entre les classes de test. `spring-security-test` simule utilisateurs et jetons avec `@WithMockUser`, `jwt()` et `csrf()`. Enfin, `@Transactional` sur un test masque des erreurs réelles, ArchUnit et Spring Modulith gardent l'architecture sous contrôle, et la séparation entre Surefire et Failsafe organise la CI.

</aside>
