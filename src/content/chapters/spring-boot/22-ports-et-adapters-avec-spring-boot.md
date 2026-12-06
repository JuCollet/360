---
book: "spring-boot"
number: 22
title: "Ports et adapters avec Spring Boot"
goal: "Construire une application Spring en architecture hexagonale : un domaine sans Spring, des ports définis par des interfaces, des adapters web et JPA, le câblage, les tests et le contrôle des dépendances avec ArchUnit."
part: "Architecture"
---

Les chapitres précédents ont, à plusieurs reprises, laissé entrevoir une même idée. Le chapitre 14 a caché l'API du transporteur derrière un `TransporteurPort` ; le chapitre 18 a placé un repository Spring Data derrière un port de persistance et renommé l'entité en `CommandeJpa`. Ce chapitre assemble ces pièces en une architecture complète : l'architecture **hexagonale**, ou **ports et adapters**, formulée par Alistair Cockburn. Le livre consacré à Java l'a introduite au chapitre 7 à partir des interfaces : un cœur qui déclare ses besoins sous forme d'interfaces, et des implémentations techniques branchées de l'extérieur. On la met ici en œuvre dans une application Spring Boot réelle, sur un cas d'utilisation de bout en bout, « passer une commande », depuis la requête HTTP jusqu'à la base de données, au prestataire de paiement et à l'envoi d'un e-mail. On verra aussi comment Spring câble l'ensemble, où placer les transactions, comment tester chaque couche, comment faire respecter les règles avec ArchUnit, et quand cette architecture coûte plus qu'elle ne rapporte.

## Le problème des couches classiques

L'organisation la plus répandue dans les projets Spring est en trois couches : contrôleur, service, repository. Elle est simple et suffit souvent, mais elle cache un défaut. Le service, qui contient les règles métier, manipule directement l'entité JPA, avec son constructeur sans argument, ses setters, ses relations chargées à la demande et ses annotations de mapping. Il reçoit parfois le DTO HTTP du contrôleur, lève des exceptions qui portent un statut HTTP, appelle `RestClient` pour payer. Les règles métier se retrouvent mêlées aux détails techniques.

Les conséquences sont concrètes. Tester une règle de calcul du total impose de démarrer un contexte Spring et une base de données, ou de simuler un `EntityManager`. Changer de prestataire de paiement oblige à modifier le service métier. Une modification du schéma de base se répercute jusque dans la réponse JSON, car c'est la même classe qui circule partout. Et les dépendances pointent toutes vers le bas : le métier dépend de la persistance, alors que c'est la partie la plus stable et la plus précieuse de l'application.

Côté front, on connaît ce problème : un composant qui appelle `fetch` directement, analyse la réponse, applique des règles de gestion et affiche le résultat est difficile à tester et à faire évoluer. On le découpe en extrayant l'accès aux données dans un hook ou un service injecté, et la logique dans des fonctions pures.

## Principes et vocabulaire

L'architecture hexagonale repose sur un principe : **le domaine est au centre et ne dépend de rien de technique**. Il ne connaît ni Spring, ni JPA, ni HTTP, ni JSON. Tout ce qui est technique se trouve à l'extérieur et dépend du centre, jamais l'inverse : **les dépendances pointent vers l'intérieur**. Pour que le centre puisse malgré tout enregistrer une commande ou débiter une carte, il déclare ses besoins sous forme d'interfaces, que l'extérieur implémente. C'est l'inversion de dépendances que le livre consacré à Java a présentée avec les interfaces.

Le vocabulaire distingue deux sens de circulation.

| Élément | Rôle | Exemples |
| --- | --- | --- |
| Port entrant | ce que l'application offre au monde, un cas d'utilisation | `PasserCommandeUseCase`, `AnnulerCommandeUseCase` |
| Port sortant | ce dont l'application a besoin du monde | `CommandeRepositoryPort`, `PaiementPort`, `NotificationPort` |
| Adapter entrant | traduit un stimulus externe en appel d'un port entrant | contrôleur REST, listener de messages, tâche planifiée |
| Adapter sortant | implémente un port sortant avec une technologie | persistance JPA, client HTTP, envoi d'e-mails |

Le port entrant est implémenté par un **service applicatif** qui orchestre le cas d'utilisation : il charge des objets du domaine par les ports sortants, leur demande d'appliquer leurs règles, puis enregistre et notifie. Le port sortant est implémenté par un adapter. Un adapter entrant et un adapter sortant ne se connaissent jamais : un contrôleur n'appelle pas un repository, il appelle un cas d'utilisation. L'hexagone n'a rien de géométrique ; il évoque seulement un centre entouré de plusieurs faces, une par interaction avec l'extérieur. On croise aussi les noms d'architecture en oignon ou de clean architecture, qui partagent la même règle des dépendances avec quelques variations de vocabulaire.

## Une arborescence type

Une arborescence fréquente traduit directement ce vocabulaire en paquets.

```
com.boutique
├── BoutiqueApplication.java
├── domain
│   └── model
│       ├── Commande.java
│       ├── CommandeId.java
│       ├── Email.java
│       ├── LigneCommande.java
│       ├── Montant.java
│       ├── StatutCommande.java
│       └── RegleMetierException.java
├── application
│   ├── port
│   │   ├── in
│   │   │   ├── PasserCommandeUseCase.java
│   │   │   └── DemandeCommande.java
│   │   └── out
│   │       ├── CataloguePort.java
│   │       ├── CommandeRepositoryPort.java
│   │       ├── NotificationPort.java
│   │       └── PaiementPort.java
│   └── service
│       └── PasserCommandeService.java
├── adapter
│   ├── in
│   │   └── web
│   │       ├── CommandeController.java
│   │       └── PasserCommandeRequete.java
│   └── out
│       ├── persistence
│       │   ├── CommandeJpa.java
│       │   ├── LigneCommandeJpa.java
│       │   ├── CommandeJpaRepository.java
│       │   └── CommandePersistenceAdapter.java
│       ├── http
│       │   └── PaiementHttpAdapter.java
│       └── email
│           └── NotificationEmailAdapter.java
└── config
    └── ConfigurationCommande.java
```

Les conventions varient d'une équipe à l'autre. Beaucoup regroupent tout ce qui est technique sous `infrastructure`, avec les trois paquets `domain`, `application` et `infrastructure` ; d'autres placent les ports dans `domain` ; d'autres encore découpent d'abord par fonctionnalité, puis appliquent ce schéma à l'intérieur de chacune, ce que montrera le chapitre 23. Le nom des paquets importe moins que la règle : `domain` ne dépend de rien, `application` dépend de `domain`, les adapters dépendent des deux, et `config` assemble le tout.

## Le cœur : modèle de domaine, ports et service applicatif

Le modèle de domaine est écrit en Java pur. Les **objets valeur** encapsulent une donnée et ses invariants : un `Montant` ne peut pas être négatif, une `Email` doit contenir une arobase. Les records s'y prêtent bien, leur constructeur compact servant à valider.

```java
public class RegleMetierException extends RuntimeException {

    public RegleMetierException(String message) {
        super(message);
    }
}

public record CommandeId(UUID valeur) {

    public CommandeId {
        Objects.requireNonNull(valeur, "valeur");
    }

    public static CommandeId nouveau() {
        return new CommandeId(UUID.randomUUID());
    }
}

public record Montant(BigDecimal valeur) {

    public static final Montant ZERO = new Montant(BigDecimal.ZERO);

    public Montant {
        Objects.requireNonNull(valeur, "valeur");
        if (valeur.signum() < 0) {
            throw new RegleMetierException("Un montant ne peut pas être négatif");
        }
        valeur = valeur.setScale(2, RoundingMode.HALF_UP);
    }

    public Montant plus(Montant autre) {
        return new Montant(valeur.add(autre.valeur));
    }

    public Montant fois(int quantite) {
        return new Montant(valeur.multiply(BigDecimal.valueOf(quantite)));
    }
}

public record Email(String valeur) {

    public Email {
        if (valeur == null || !valeur.matches("^[^@\\s]+@[^@\\s]+$")) {
            throw new RegleMetierException("Adresse e-mail invalide");
        }
    }
}

public enum StatutCommande { EN_ATTENTE_PAIEMENT, PAYEE, EXPEDIEE, ANNULEE }

public record LigneCommande(long idProduit, int quantite, Montant prixUnitaire) {

    public LigneCommande {
        if (quantite <= 0) {
            throw new RegleMetierException("La quantité doit être positive");
        }
        Objects.requireNonNull(prixUnitaire, "prixUnitaire");
    }

    public Montant sousTotal() {
        return prixUnitaire.fois(quantite);
    }
}
```

La `Commande` regroupe ses lignes et protège ses règles : au moins une ligne, des lignes non modifiables, et des transitions de statut contrôlées. Plutôt que des setters, elle expose des opérations métier qui renvoient une nouvelle instance.

```java
public record Commande(CommandeId id, long idClient, Email emailContact, List<LigneCommande> lignes,
                       StatutCommande statut, Instant creeeLe) {

    public Commande {
        Objects.requireNonNull(id, "id");
        Objects.requireNonNull(emailContact, "emailContact");
        Objects.requireNonNull(statut, "statut");
        Objects.requireNonNull(creeeLe, "creeeLe");
        if (lignes == null || lignes.isEmpty()) {
            throw new RegleMetierException("Une commande contient au moins une ligne");
        }
        lignes = List.copyOf(lignes);
    }

    public static Commande nouvelle(long idClient, Email emailContact, List<LigneCommande> lignes, Instant maintenant) {
        return new Commande(CommandeId.nouveau(), idClient, emailContact, lignes,
                StatutCommande.EN_ATTENTE_PAIEMENT, maintenant);
    }

    public Montant total() {
        return lignes.stream().map(LigneCommande::sousTotal).reduce(Montant.ZERO, Montant::plus);
    }

    public Commande marquerPayee() {
        if (statut != StatutCommande.EN_ATTENTE_PAIEMENT) {
            throw new RegleMetierException("Seule une commande en attente de paiement peut être payée");
        }
        return new Commande(id, idClient, emailContact, lignes, StatutCommande.PAYEE, creeeLe);
    }
}
```

L'identifiant est un UUID créé par le domaine lui-même : la commande existe avant d'être enregistrée, sans attendre une séquence de base de données. C'est un changement par rapport aux chapitres 8 à 21, qui utilisaient pour rester simples un identifiant `long` généré par la base. Le domaine veut ici un identifiant typé, `CommandeId`, qu'on ne peut pas confondre avec un identifiant de client ou de produit, et qu'il génère lui-même plutôt que de le recevoir de la base : un UUID se prête à cette génération locale, sans coordination avec PostgreSQL. Le port entrant décrit le cas d'utilisation et sa donnée d'entrée, souvent appelée « commande » au sens du patron Command, ce qui prête à confusion dans une boutique ; on parle donc ici de `DemandeCommande`.

```java
public record ArticleDemande(long idProduit, int quantite) {}

public record DemandeCommande(long idClient, String emailContact, String jetonPaiement, List<ArticleDemande> articles) {}

public interface PasserCommandeUseCase {

    CommandeId passer(DemandeCommande demande);
}
```

Les ports sortants expriment les besoins dans le langage du domaine, sans mention de table, d'URL ou de SMTP.

```java
public interface CataloguePort {
    Optional<Montant> prixDe(long idProduit);
}

public interface CommandeRepositoryPort {
    void enregistrer(Commande commande);
    Optional<Commande> trouver(CommandeId id);
}

public record ResultatPaiement(boolean accepte, String referenceTransaction) {}

public interface PaiementPort {
    ResultatPaiement debiter(CommandeId reference, Montant montant, String jetonPaiement);
}

public interface NotificationPort {
    void confirmerCommande(Commande commande);
}

public class PaiementIndisponibleException extends RuntimeException {

    public PaiementIndisponibleException(String message, Throwable cause) {
        super(message, cause);
    }
}
```

Le service applicatif implémente le port entrant et orchestre le scénario. Il ne contient pas les règles elles-mêmes, qui vivent dans le domaine : il les enchaîne.

```java
public class ProduitIntrouvableException extends RegleMetierException {
    public ProduitIntrouvableException(long idProduit) {
        super("Produit introuvable : " + idProduit);
    }
}

public class PaiementRefuseException extends RegleMetierException {
    public PaiementRefuseException(CommandeId id) {
        super("Paiement refusé pour la commande " + id.valeur());
    }
}

public class PasserCommandeService implements PasserCommandeUseCase {

    private final CataloguePort catalogue;
    private final CommandeRepositoryPort commandes;
    private final PaiementPort paiement;
    private final NotificationPort notifications;
    private final Clock horloge;

    public PasserCommandeService(CataloguePort catalogue, CommandeRepositoryPort commandes, PaiementPort paiement,
                                 NotificationPort notifications, Clock horloge) {
        this.catalogue = catalogue;
        this.commandes = commandes;
        this.paiement = paiement;
        this.notifications = notifications;
        this.horloge = horloge;
    }

    @Override
    @Transactional
    public CommandeId passer(DemandeCommande demande) {
        List<LigneCommande> lignes = demande.articles().stream()
                .map(article -> new LigneCommande(article.idProduit(), article.quantite(),
                        catalogue.prixDe(article.idProduit())
                                .orElseThrow(() -> new ProduitIntrouvableException(article.idProduit()))))
                .toList();

        Commande commande = Commande.nouvelle(demande.idClient(), new Email(demande.emailContact()),
                lignes, Instant.now(horloge));

        ResultatPaiement resultat = paiement.debiter(commande.id(), commande.total(), demande.jetonPaiement());
        if (!resultat.accepte()) {
            throw new PaiementRefuseException(commande.id());
        }

        Commande payee = commande.marquerPayee();
        commandes.enregistrer(payee);
        notifications.confirmerCommande(payee);
        return payee.id();
    }
}
```

L'horloge est injectée sous forme de `Clock`, ce qui rend la date de création maîtrisable dans les tests. La seule trace de Spring est l'annotation `@Transactional`, discutée plus loin.

## Les adapters entrants et sortants

L'adapter web traduit HTTP vers le cas d'utilisation. Il possède ses propres DTO, validés selon le chapitre 10, et les convertit en `DemandeCommande`. Le domaine n'en sait rien : un changement du format JSON ne touche que cet adapter.

```java
record ArticleRequete(@NotNull Long idProduit, @Positive int quantite) {}

record PasserCommandeRequete(@NotNull Long idClient, @NotBlank String emailContact,
                             @NotBlank String jetonPaiement, @NotEmpty List<@Valid ArticleRequete> articles) {

    DemandeCommande versDemande() {
        return new DemandeCommande(idClient, emailContact, jetonPaiement,
                articles.stream().map(a -> new ArticleDemande(a.idProduit(), a.quantite())).toList());
    }
}

record CommandeCreeeDto(String id) {}

@RestController
@RequestMapping("/api/commandes")
class CommandeController {

    private final PasserCommandeUseCase passerCommande;

    CommandeController(PasserCommandeUseCase passerCommande) {
        this.passerCommande = passerCommande;
    }

    @PostMapping
    ResponseEntity<CommandeCreeeDto> passer(@Valid @RequestBody PasserCommandeRequete requete) {
        CommandeId id = passerCommande.passer(requete.versDemande());
        return ResponseEntity.created(URI.create("/api/commandes/" + id.valeur()))
                .body(new CommandeCreeeDto(id.valeur().toString()));
    }
}

@RestControllerAdvice
class GestionErreursCommande {

    @ExceptionHandler(RegleMetierException.class)
    ProblemDetail regleMetier(RegleMetierException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatusCode.valueOf(422), e.getMessage());
    }

    @ExceptionHandler(PaiementIndisponibleException.class)
    ProblemDetail paiementIndisponible(PaiementIndisponibleException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatusCode.valueOf(503),
                "Le service de paiement est momentanément indisponible");
    }
}
```

La traduction des exceptions du domaine en `ProblemDetail`, vue au chapitre 11, appartient elle aussi à l'adapter web : c'est là, et seulement là, que l'on parle de statuts HTTP. Un listener de messages, que présentera le chapitre 28, ou une tâche planifiée du chapitre 27 seraient d'autres adapters entrants appelant le même `PasserCommandeUseCase` ou un autre cas d'utilisation.

L'adapter de persistance prolonge le chapitre 18. L'entité `CommandeJpa`, ici simplifiée, garde toutes les contraintes de JPA : constructeur protégé sans argument, champs mutables, champ `@Version` de type `Long` pour que Spring Data reconnaisse une entité nouvelle malgré un identifiant attribué par l'application.

```java
@Entity
@Table(name = "commande")
public class CommandeJpa {

    @Id
    private UUID id;

    @Version
    private Long version;

    @Column(name = "id_client", nullable = false)
    private long idClient;

    @Column(name = "email_contact", nullable = false)
    private String emailContact;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private StatutCommande statut;

    @Column(name = "creee_le", nullable = false, updatable = false)
    private Instant creeeLe;

    @OneToMany(mappedBy = "commande", cascade = CascadeType.ALL, orphanRemoval = true)
    private List<LigneCommandeJpa> lignes = new ArrayList<>();

    protected CommandeJpa() {
    }

    static CommandeJpa depuis(Commande commande) {
        var entite = new CommandeJpa();
        entite.id = commande.id().valeur();
        entite.idClient = commande.idClient();
        entite.emailContact = commande.emailContact().valeur();
        entite.statut = commande.statut();
        entite.creeeLe = commande.creeeLe();
        commande.lignes().forEach(l -> entite.lignes.add(
                new LigneCommandeJpa(entite, l.idProduit(), l.quantite(), l.prixUnitaire().valeur())));
        return entite;
    }

    CommandeJpa changerStatut(StatutCommande nouveau) {
        this.statut = nouveau;
        return this;
    }

    Commande versDomaine() {
        List<LigneCommande> lignesDomaine = lignes.stream()
                .map(l -> new LigneCommande(l.getIdProduit(), l.getQuantite(), new Montant(l.getPrixUnitaire())))
                .toList();
        return new Commande(new CommandeId(id), idClient, new Email(emailContact), lignesDomaine, statut, creeeLe);
    }
}

@Entity
@Table(name = "ligne_commande")
public class LigneCommandeJpa {

    @Id
    @GeneratedValue(strategy = GenerationType.SEQUENCE)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "id_commande")
    private CommandeJpa commande;

    @Column(name = "id_produit", nullable = false)
    private long idProduit;

    @Column(nullable = false)
    private int quantite;

    @Column(name = "prix_unitaire", nullable = false)
    private BigDecimal prixUnitaire;

    protected LigneCommandeJpa() {
    }

    LigneCommandeJpa(CommandeJpa commande, long idProduit, int quantite, BigDecimal prixUnitaire) {
        this.commande = commande;
        this.idProduit = idProduit;
        this.quantite = quantite;
        this.prixUnitaire = prixUnitaire;
    }

    long getIdProduit() { return idProduit; }
    int getQuantite() { return quantite; }
    BigDecimal getPrixUnitaire() { return prixUnitaire; }
}

interface CommandeJpaRepository extends JpaRepository<CommandeJpa, UUID> {

    @EntityGraph(attributePaths = "lignes")
    Optional<CommandeJpa> findAvecLignesById(UUID id);
}

@Component
class CommandePersistenceAdapter implements CommandeRepositoryPort {

    private final CommandeJpaRepository repository;

    CommandePersistenceAdapter(CommandeJpaRepository repository) {
        this.repository = repository;
    }

    @Override
    public void enregistrer(Commande commande) {
        CommandeJpa entite = repository.findById(commande.id().valeur())
                .map(existante -> existante.changerStatut(commande.statut()))
                .orElseGet(() -> CommandeJpa.depuis(commande));
        repository.save(entite);
    }

    @Override
    public Optional<Commande> trouver(CommandeId id) {
        return repository.findAvecLignesById(id.valeur()).map(CommandeJpa::versDomaine);
    }
}
```

L'entité réutilise l'énumération `StatutCommande` du domaine : c'est permis, car l'adapter dépend du domaine. L'inverse serait interdit. Le repository Spring Data reste invisible du reste de l'application : il est package-private, et seul `CommandeRepositoryPort` est connu du service. L'adapter `CataloguePort` suit le même modèle, avec un `ProduitJpaRepository` qui fournit le prix courant d'un produit ; pour des commandes de nombreuses lignes, on lui ajoutera une méthode qui lit tous les prix en une requête, pour éviter le N+1 du chapitre 17.

L'adapter de paiement reprend la structure du `TransporteurHttpAdapter` du chapitre 14 : DTO propres au prestataire, conversion, traduction des erreurs techniques.

```java
record DebitRequeteDto(BigDecimal amount, String currency, String paymentToken, String reference) {}

record DebitReponseDto(String id, String status) {}

public class PaiementHttpAdapter implements PaiementPort {

    private final RestClient client;

    public PaiementHttpAdapter(RestClient client) {
        this.client = client;
    }

    @Override
    public ResultatPaiement debiter(CommandeId reference, Montant montant, String jetonPaiement) {
        try {
            DebitReponseDto reponse = client.post()
                    .uri("/v1/debits")
                    .header("Idempotency-Key", reference.valeur().toString())
                    .body(new DebitRequeteDto(montant.valeur(), "EUR", jetonPaiement, reference.valeur().toString()))
                    .retrieve()
                    .body(DebitReponseDto.class);
            boolean accepte = reponse != null && "succeeded".equals(reponse.status());
            return new ResultatPaiement(accepte, reponse == null ? null : reponse.id());
        } catch (HttpServerErrorException | ResourceAccessException e) {
            throw new PaiementIndisponibleException("Prestataire de paiement indisponible", e);
        }
    }
}
```

La clé d'idempotence dérivée de l'identifiant de commande, présentée au chapitre 14, protège d'un double débit en cas de nouvelle tentative. L'adapter d'e-mails, enfin, s'appuie sur le `JavaMailSender` auto-configuré par le starter de messagerie de Spring Boot.

```java
@Component
class NotificationEmailAdapter implements NotificationPort {

    private final JavaMailSender mailSender;

    NotificationEmailAdapter(JavaMailSender mailSender) {
        this.mailSender = mailSender;
    }

    @Override
    public void confirmerCommande(Commande commande) {
        var message = new SimpleMailMessage();
        message.setTo(commande.emailContact().valeur());
        message.setSubject("Confirmation de votre commande");
        message.setText("Votre commande " + commande.id().valeur() + " d'un montant de "
                + commande.total().valeur() + " euros est confirmée.");
        mailSender.send(message);
    }
}
```

## Câblage Spring et transactions

Deux écoles s'opposent pour transformer ces classes en beans. La première pose des **stéréotypes** partout : `@Service` sur `PasserCommandeService`, `@Component` sur les adapters. C'est simple, l'analyse du classpath du chapitre 2 trouve tout, et le service applicatif dépend légèrement de Spring par ses annotations. La seconde garde le **cœur sans annotation** et le déclare dans une classe de configuration du paquet `config`.

```java
@Configuration
class ConfigurationCommande {

    @Bean
    Clock horloge() {
        return Clock.systemUTC();
    }

    @Bean
    PasserCommandeUseCase passerCommande(CataloguePort catalogue, CommandeRepositoryPort commandes,
                                         PaiementPort paiement, NotificationPort notifications, Clock horloge) {
        return new PasserCommandeService(catalogue, commandes, paiement, notifications, horloge);
    }

    @Bean
    PaiementPort paiement(RestClient.Builder builder,
                          @Value("${boutique.paiement.url-base}") String urlBase) {
        return new PaiementHttpAdapter(builder.baseUrl(urlBase).build());
    }
}
```

Le second style rend le câblage explicite et lisible en un seul endroit, et permet de compiler le domaine sans Spring sur le classpath, ce que le chapitre 23 exploitera avec des modules séparés. Il coûte une méthode `@Bean` par service. En pratique, beaucoup d'équipes combinent : adapters annotés, puisqu'ils sont techniques par nature, et cœur déclaré par `@Bean`. L'important est la cohérence au sein d'un projet. Dans tous les cas, le contrôleur reçoit un `PasserCommandeUseCase` sans savoir quelle classe l'implémente, comme un composant React reçoit une fonction par props.

Le chapitre 19 a montré que `@Transactional` délimite une unité de travail. Sa place naturelle est le **service applicatif** : un cas d'utilisation est une unité de travail, et c'est lui qui sait que l'enregistrement et les autres écritures doivent réussir ou échouer ensemble. Placer les transactions sur les adapters, comme au chapitre 18 par simplicité, ouvrirait une transaction par appel de port, sans cohérence d'ensemble. Le prix est une dépendance du service à l'annotation de `spring-tx`, que la plupart des équipes acceptent. Les puristes l'évitent en enveloppant le cas d'utilisation dans un décorateur déclaré dans `config`, qui utilise un `TransactionTemplate`. Une méthode `@Bean` qui renvoie un service annoté reste bien enveloppée par le proxy transactionnel du chapitre 6 : les post-processeurs s'appliquent à tous les beans, quelle que soit leur déclaration.

Deux précautions s'imposent sur cet exemple. L'appel au prestataire de paiement se fait à l'intérieur de la transaction : une connexion à la base reste occupée pendant l'appel HTTP, et un paiement réussi suivi d'un échec du commit laisse un débit sans commande enregistrée. Pour un système réel, on enregistre d'abord la commande en attente de paiement, puis on paie hors transaction, et l'on met à jour le statut ensuite. De même, l'e-mail est envoyé avant le commit : on préfère publier un événement traité après validation de la transaction, mécanisme que présentera le chapitre 28.

## Mapping entre couches et tests par couche

L'architecture hexagonale multiplie les représentations d'une même notion : `PasserCommandeRequete` pour HTTP, `DemandeCommande` pour le cas d'utilisation, `Commande` pour le domaine, `CommandeJpa` pour la base, `DebitRequeteDto` pour le prestataire. Chaque frontière demande une conversion. C'est le prix principal de cette architecture, et il faut le regarder en face : du code à écrire, à tester et à faire évoluer à chaque nouveau champ.

Les méthodes de fabrique et de conversion écrites à la main, comme `versDemande`, `depuis` et `versDomaine`, restent la solution la plus lisible : on voit exactement ce qui est copié, et le compilateur signale un champ ajouté à un record. Pour de nombreux objets proches, **MapStruct** génère ces conversions à la compilation à partir d'une interface annotée, sans réflexion à l'exécution.

```java
@Mapper(componentModel = "spring")
interface ArticleMapper {

    ArticleDemande versDemande(ArticleRequete requete);
}
```

MapStruct sait aussi signaler les champs cibles non renseignés. On le réserve aux conversions mécaniques ; une conversion qui applique une règle reste plus claire écrite à la main.

En contrepartie, chaque couche se teste avec l'outil qui lui convient. Le **domaine** se teste par des tests unitaires purs, sans Spring ni simulacre : on crée une `Commande`, on vérifie son total, on vérifie qu'une commande payée ne peut pas l'être à nouveau. Le **service applicatif** se teste avec des **fakes** des ports sortants, des implémentations en mémoire, plus lisibles qu'une configuration Mockito ; les ports à une seule méthode s'écrivent même avec une lambda.

```java
class CommandesEnMemoire implements CommandeRepositoryPort {

    private final Map<CommandeId, Commande> donnees = new HashMap<>();

    @Override
    public void enregistrer(Commande commande) {
        donnees.put(commande.id(), commande);
    }

    @Override
    public Optional<Commande> trouver(CommandeId id) {
        return Optional.ofNullable(donnees.get(id));
    }

    List<Commande> toutes() {
        return List.copyOf(donnees.values());
    }
}

class PasserCommandeServiceTest {

    private final CommandesEnMemoire commandes = new CommandesEnMemoire();
    private final List<Commande> notifiees = new ArrayList<>();
    private final Clock horloge = Clock.fixed(Instant.parse("2026-03-01T10:00:00Z"), ZoneOffset.UTC);
    private final DemandeCommande demande = new DemandeCommande(42L, "client@exemple.be", "jeton-test",
            List.of(new ArticleDemande(7L, 2)));

    private PasserCommandeService service(PaiementPort paiement) {
        CataloguePort catalogue = idProduit -> Optional.of(new Montant(new BigDecimal("12.50")));
        return new PasserCommandeService(catalogue, commandes, paiement, notifiees::add, horloge);
    }

    @Test
    void enregistreEtNotifieUneCommandePayee() {
        var service = service((reference, montant, jeton) -> new ResultatPaiement(true, "tx-1"));

        CommandeId id = service.passer(demande);

        assertThat(commandes.trouver(id)).hasValueSatisfying(c -> {
            assertThat(c.statut()).isEqualTo(StatutCommande.PAYEE);
            assertThat(c.total()).isEqualTo(new Montant(new BigDecimal("25.00")));
        });
        assertThat(notifiees).hasSize(1);
    }

    @Test
    void nEnregistreRienSiLePaiementEstRefuse() {
        var service = service((reference, montant, jeton) -> new ResultatPaiement(false, null));

        assertThatThrownBy(() -> service.passer(demande)).isInstanceOf(PaiementRefuseException.class);
        assertThat(commandes.toutes()).isEmpty();
        assertThat(notifiees).isEmpty();
    }
}
```

Ces tests s'exécutent en quelques millisecondes. Les **adapters**, eux, se testent avec la technologie réelle : l'adapter web avec une tranche web qui simule le cas d'utilisation, l'adapter de persistance avec une tranche JPA sur une vraie base PostgreSQL lancée par Testcontainers, l'adapter de paiement avec `MockRestServiceServer` ou WireMock comme au chapitre 14. Le chapitre 32 détaillera ces outils. La pyramide qui en résulte est saine : beaucoup de tests rapides sur le cœur, des tests ciblés sur chaque adapter, et quelques tests de bout en bout.

## Garder les règles avec ArchUnit

Une règle d'architecture qui n'est pas vérifiée finit par être enfreinte : un import ajouté par l'autocomplétion suffit à faire dépendre le domaine de JPA. Le livre consacré à Java a présenté ArchUnit au chapitre 29 : une bibliothèque qui analyse le bytecode et exprime des règles de dépendance sous forme de tests JUnit. Voici les règles de l'hexagone.

```java
@AnalyzeClasses(packages = "com.boutique", importOptions = ImportOption.DoNotIncludeTests.class)
class ArchitectureTest {

    @ArchTest
    static final ArchRule domaineIndependant = noClasses()
            .that().resideInAPackage("..domain..")
            .should().dependOnClassesThat().resideInAnyPackage(
                    "..application..", "..adapter..", "..config..",
                    "org.springframework..", "jakarta.persistence..");

    @ArchTest
    static final ArchRule applicationSansAdapter = noClasses()
            .that().resideInAPackage("..application..")
            .should().dependOnClassesThat().resideInAnyPackage("..adapter..", "jakarta.persistence..");

    @ArchTest
    static final ArchRule adaptersIndependants = noClasses()
            .that().resideInAPackage("..adapter.in..")
            .should().dependOnClassesThat().resideInAPackage("..adapter.out..");
}
```

La première règle interdit au domaine toute dépendance vers l'extérieur et vers Spring ou JPA ; la deuxième autorise l'application à dépendre de Spring, pour `@Transactional`, mais pas des adapters ; la troisième empêche un contrôleur d'appeler directement un repository. ArchUnit propose aussi une règle prédéfinie, `Architectures.onionArchitecture()`, qui décrit d'un bloc les paquets de modèle, de services et d'adapters. Ces tests tournent avec les autres à chaque build : la règle devient exécutable. Le chapitre 23 présentera Spring Modulith, qui vérifie d'autres frontières, celles entre fonctionnalités.

## Excès, lecture d'un projet existant et analogie front

L'architecture hexagonale n'est pas gratuite. Pour un service essentiellement CRUD, qui lit et écrit des formulaires sans règle métier notable, elle produit cinq classes pour chaque notion et des conversions qui recopient les mêmes champs : les couches classiques, voire un contrôleur qui appelle directement un repository, suffisent. L'**explosion du nombre de classes** est le reproche le plus fréquent ; on la limite en ne créant pas de port sans raison, en regroupant les cas d'utilisation proches dans un même service, et en acceptant qu'un cas de lecture simple renvoie directement une projection. Les **ports trop fins**, une interface par requête SQL, sont un autre excès : un port doit exprimer un besoin du domaine, à la granularité d'un rôle comme « le stock des commandes », pas une opération technique. À l'inverse, un domaine anémique, réduit à des records sans comportement pendant que toutes les règles vivent dans les services, garde le coût de l'architecture sans son bénéfice principal. Elle se justifie quand le métier est riche, durable, et que les technologies autour risquent de changer.

Pour **lire rapidement un projet hexagonal existant**, on part des ports entrants : le paquet `port.in`, ou les interfaces suffixées `UseCase`, donne la liste de ce que fait l'application, comme un sommaire. On suit ensuite un cas d'utilisation jusqu'à son service, qui révèle les ports sortants dont il a besoin, puis on cherche les implémentations de ces ports, la fonction « aller à l'implémentation » de l'IDE suffisant. La classe de configuration montre enfin comment tout est assemblé. Le chapitre 35 reviendra sur l'orientation dans un projet inconnu.

Côté front, cette architecture a des équivalents familiers. Un composant qui reçoit ses services par props ou par un Context React, plutôt que d'importer directement un module qui appelle `fetch`, applique le même principe : le composant déclare ce dont il a besoin, et l'application racine fournit l'implémentation réelle, tandis que les tests fournissent une implémentation en mémoire. Une architecture par fonctionnalités où chaque fonctionnalité expose des hooks d'accès aux données interchangeables, avec un hook `useCommandes` dont l'implémentation peut passer de REST à GraphQL sans toucher les composants, est un adapter sortant. Et les fonctions pures de calcul, testées sans rendu, jouent le rôle du domaine. La différence tient surtout à l'outillage : en Java, le compilateur, l'injection de dépendances de Spring et ArchUnit rendent ces frontières explicites et vérifiables.

<aside class="key-takeaways">

L'architecture hexagonale place au centre un domaine écrit en Java pur, sans Spring ni JPA, et fait pointer toutes les dépendances vers l'intérieur. Les ports entrants, comme `PasserCommandeUseCase`, décrivent ce que l'application offre et sont implémentés par des services applicatifs qui orchestrent le domaine ; les ports sortants, comme `CommandeRepositoryPort`, `PaiementPort` ou `NotificationPort`, décrivent ses besoins et sont implémentés par des adapters JPA, HTTP ou e-mail, tandis que les adapters entrants traduisent HTTP, messages ou tâches planifiées en appels de cas d'utilisation. Le modèle de domaine utilise des records et des objets valeur qui protègent leurs invariants, et chaque frontière convertit ses propres DTO ou entités, à la main ou avec MapStruct. Spring câble l'ensemble par stéréotypes ou par des méthodes `@Bean` qui gardent le cœur sans annotation, et `@Transactional` se place sur le service applicatif. Chaque couche se teste avec l'outil adapté : tests unitaires purs pour le domaine, fakes des ports pour le service, tranches et Testcontainers pour les adapters, et ArchUnit fait respecter les règles de dépendance à chaque build. Cette architecture est disproportionnée pour un simple CRUD et se lit en partant des ports entrants.

</aside>
