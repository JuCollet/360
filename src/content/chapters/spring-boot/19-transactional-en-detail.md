---
book: "spring-boot"
number: 19
title: "@Transactional en détail"
goal: "Maîtriser la propagation, l'isolation et les règles de rollback des transactions Spring."
part: "Les données"
---

Passer une commande dans la boutique ne se résume pas à une requête SQL. Il faut créer la commande, insérer ses lignes, décrémenter le stock de chaque produit, parfois enregistrer l'utilisation d'un code promo. Si le stock d'un produit se révèle insuffisant à la troisième ligne, les deux premières décrémentations ne doivent pas rester en base. Côté Node, on a peut-être déjà écrit `prisma.$transaction(async (tx) => { ... })` pour obtenir ce « tout ou rien ». Spring offre la même garantie de manière déclarative : une annotation `@Transactional`, posée sur la bonne méthode, suffit à ouvrir une transaction, à la valider en cas de succès et à l'annuler en cas d'erreur. Ce chapitre détaille ce que fait réellement cette annotation, ses règles parfois surprenantes, et les outils qui l'accompagnent : propagation, isolation, verrous, événements après validation et forme programmatique.

## Rappel : ce que garantit une transaction

Une transaction est une suite d'opérations que la base traite comme une unité. Ses garanties se résument par l'acronyme **ACID**.

- **Atomicité** : toutes les opérations sont appliquées, ou aucune. Un `ROLLBACK` efface tout ce qui a été fait depuis le `BEGIN`.
- **Cohérence** : la transaction fait passer la base d'un état valide à un autre ; les contraintes (clés étrangères, `NOT NULL`, `CHECK`) sont respectées à la validation.
- **Isolation** : les transactions concurrentes ne se voient pas, ou seulement dans une mesure définie par le niveau d'isolation, détaillé plus loin.
- **Durabilité** : une fois le `COMMIT` confirmé, les données survivent à une panne.

En SQL brut, on écrit `BEGIN`, les requêtes, puis `COMMIT` ou `ROLLBACK`. Le chapitre 15 a montré qu'en JDBC une connexion est par défaut en mode « autocommit », chaque requête formant sa propre transaction. Ouvrir une transaction revient donc à désactiver l'autocommit sur une connexion, exécuter les requêtes sur cette même connexion, puis valider ou annuler. C'est exactement ce que Spring automatise.

## Transactions déclaratives sur la couche service

Voici le service qui passe une commande, avec les entités et les repositories des chapitres 16 à 18.

```java
public record LigneDemande(long idProduit, int quantite) {}

public class StockInsuffisantException extends RuntimeException {

    public StockInsuffisantException(long idProduit) {
        super("Stock insuffisant pour le produit " + idProduit);
    }
}

@Service
public class ServiceCommandes {

    private final CommandeRepository commandeRepository;
    private final ProduitRepository produitRepository;

    public ServiceCommandes(CommandeRepository commandeRepository, ProduitRepository produitRepository) {
        this.commandeRepository = commandeRepository;
        this.produitRepository = produitRepository;
    }

    @Transactional
    public Commande passerCommande(long idClient, List<LigneDemande> lignes) {
        var commande = new Commande(idClient);
        for (LigneDemande ligne : lignes) {
            Produit produit = produitRepository.findById(ligne.idProduit())
                    .orElseThrow(() -> new ProduitIntrouvableException(ligne.idProduit()));
            produit.retirerDuStock(ligne.quantite()); // lève StockInsuffisantException
            commande.ajouterLigne(produit, ligne.quantite());
        }
        return commandeRepository.save(commande);
    }
}
```

L'annotation fonctionne grâce au proxy décrit au chapitre 6 : le contrôleur appelle le proxy, dont l'intercepteur transactionnel obtient une connexion du pool, ouvre la transaction, appelle la méthode réelle, puis valide au retour ou annule si une exception s'échappe. Les modifications des produits sont détectées par le dirty checking présenté au chapitre 16 et écrites au moment du flush, juste avant le `COMMIT`. Le même chapitre 6 a décrit le piège de l'auto-invocation : un appel `this.passerCommande(...)` depuis une autre méthode de la classe ne traverse pas le proxy et s'exécute sans transaction.

La place de l'annotation compte. On la pose sur la **couche service**, qui porte le cas d'utilisation : c'est elle qui sait que la commande, ses lignes et le stock forment un tout. Sur le **contrôleur**, la transaction engloberait la sérialisation JSON et la gestion HTTP, et resterait ouverte plus longtemps que nécessaire. Sur le **repository**, elle serait trop fine : chaque appel aurait sa propre transaction, et un échec à la troisième ligne laisserait les deux premières validées. Les méthodes des repositories Spring Data sont d'ailleurs déjà transactionnelles par elles-mêmes, ce qui ne sert que lorsqu'on les appelle hors de tout service transactionnel. On utilise l'annotation `org.springframework.transaction.annotation.Transactional`, plus riche que `jakarta.transaction.Transactional`, également reconnue.

Comment les repositories savent-ils qu'ils participent à la transaction ouverte par le service, alors qu'on ne leur passe rien ? Spring attache la transaction, et sa connexion, au **thread** courant. C'est la grande différence avec Prisma.

```typescript
const commande = await prisma.$transaction(
  async (tx) => {
    const produit = await tx.produit.update({
      where: { id: idProduit },
      data: { stock: { decrement: quantite } },
    });
    if (produit.stock < 0) throw new Error("Stock insuffisant"); // annule la transaction
    return tx.commande.create({ data: { clientId, lignes: { create: [{ produitId: idProduit, quantite }] } } });
  },
  { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 5000 },
);
```

Prisma passe un client transactionnel `tx` explicite, qu'il faut transmettre à chaque fonction appelée ; Spring rend la transaction implicite. Le revers est qu'un traitement lancé dans un autre thread, avec `@Async` ou un `CompletableFuture`, ne voit pas la transaction de l'appelant : le chapitre 27 y reviendra.

## Les règles de rollback

Par défaut, Spring annule la transaction lorsqu'une exception **non vérifiée** s'échappe de la méthode : une `RuntimeException` ou une `Error`. Une exception **vérifiée**, qui hérite de `Exception` sans passer par `RuntimeException`, provoque au contraire un `COMMIT`. Cette règle, héritée des EJB, part de l'idée qu'une exception vérifiée représente un résultat métier prévu. Le livre consacré à Java a présenté ces deux familles d'exceptions ; ici, la différence change le sort des données.

```java
public class PaiementRefuseException extends Exception {

    public PaiementRefuseException(String motif) {
        super(motif);
    }
}

@Service
public class ServiceValidation {

    private final CommandeRepository commandeRepository;
    private final CarteCadeauRepository carteCadeauRepository;

    public ServiceValidation(CommandeRepository commandeRepository, CarteCadeauRepository carteCadeauRepository) {
        this.commandeRepository = commandeRepository;
        this.carteCadeauRepository = carteCadeauRepository;
    }

    @Transactional(rollbackFor = PaiementRefuseException.class)
    public void validerAvecCarteCadeau(long idCommande, String codeCarte) throws PaiementRefuseException {
        Commande commande = commandeRepository.findById(idCommande).orElseThrow();
        CarteCadeau carte = carteCadeauRepository.findByCode(codeCarte)
                .orElseThrow(() -> new PaiementRefuseException("Carte cadeau inconnue"));
        commande.marquerValidee();
        carte.debiter(commande.getTotal()); // lève PaiementRefuseException si le solde est insuffisant
    }
}
```

La carte cadeau est une entité de la boutique : tout se passe en base, dans la même transaction. Sans `rollbackFor`, un solde insuffisant laisserait la commande marquée validée. L'attribut inverse, `noRollbackFor`, demande de valider malgré une exception non vérifiée donnée, par exemple `@Transactional(noRollbackFor = CodePromoExpireException.class)` si l'expiration d'un code ne doit pas empêcher d'enregistrer le reste. Beaucoup d'équipes évitent la question en n'utilisant que des exceptions non vérifiées pour les erreurs métier.

Seule compte l'exception qui **sort** de la méthode. Une exception attrapée à l'intérieur par un `try`/`catch` n'est pas vue par le proxy : la transaction est validée, avec tout ce qui a été écrit avant l'erreur. Un cas plus déroutant survient quand une méthode transactionnelle en appelle une autre, sur un autre bean, qui participe à la même transaction et lève une exception non vérifiée. L'intercepteur de la méthode interne marque alors la transaction entière comme « à annuler uniquement » (rollback-only). Si l'appelant attrape l'exception et continue, le `COMMIT` final échoue avec une `UnexpectedRollbackException`. Le message signale que quelqu'un a décidé d'annuler plus bas dans la pile ; la solution est soit de laisser l'exception remonter, soit de donner à l'opération interne sa propre transaction, comme le montre la section sur la propagation. Pour demander une annulation sans exception, on peut appeler `TransactionAspectSupport.currentTransactionStatus().setRollbackOnly()`, mais une exception explicite est presque toujours plus lisible.

## readOnly = true et ses effets

Une méthode qui ne fait que lire peut déclarer `@Transactional(readOnly = true)`. Ce n'est pas une simple documentation : l'indication se propage à plusieurs niveaux.

- Avec JPA, Spring passe la session Hibernate en mode lecture seule et désactive le flush automatique : Hibernate ne conserve pas de copie des entités chargées pour le dirty checking, ce qui économise de la mémoire et du temps sur les grosses lectures, et une entité modifiée par erreur n'est pas écrite.
- Spring transmet l'indication à la connexion JDBC. Avec sa configuration par défaut, le pilote PostgreSQL ouvre alors une transaction en lecture seule, et la base refuse toute écriture.
- Une infrastructure peut s'en servir pour router les lectures vers une réplique, à condition de l'avoir configurée.

On pose souvent `@Transactional(readOnly = true)` sur la classe du service et `@Transactional` sur les méthodes qui écrivent : l'annotation de méthode l'emporte sur celle de la classe. C'est d'ailleurs le choix fait par l'implémentation des repositories Spring Data. Une transaction en lecture seule garde un intérêt même sans écriture : plusieurs lectures successives s'exécutent sur la même connexion et, à un niveau d'isolation suffisant, voient une image cohérente des données.

## La propagation

La **propagation** définit ce qui se passe quand une méthode transactionnelle est appelée alors qu'une transaction existe déjà, ou non.

| Propagation | Transaction existante | Aucune transaction |
| --- | --- | --- |
| `REQUIRED` (défaut) | rejoint la transaction | en crée une |
| `REQUIRES_NEW` | suspend la transaction et en crée une nouvelle | en crée une |
| `MANDATORY` | rejoint la transaction | lève une `IllegalTransactionStateException` |
| `NESTED` | crée un point de sauvegarde dans la transaction | en crée une |
| `SUPPORTS` | rejoint la transaction | s'exécute sans transaction |
| `NOT_SUPPORTED` | suspend la transaction | s'exécute sans transaction |
| `NEVER` | lève une exception | s'exécute sans transaction |

`REQUIRED` convient presque toujours : un service qui appelle un autre service partage sa transaction, et tout est validé ou annulé ensemble. `REQUIRES_NEW` sert quand une écriture doit survivre à l'échec de la transaction principale. L'exemple classique est le journal d'audit : une tentative de paiement refusée doit rester tracée même si la validation de la commande est annulée.

```java
@Service
public class JournalAudit {

    private final EvenementAuditRepository repository;

    public JournalAudit(EvenementAuditRepository repository) {
        this.repository = repository;
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void consigner(String action, long idCommande, String detail) {
        repository.save(new EvenementAudit(action, idCommande, detail, Instant.now()));
    }
}
```

Le service de validation appelle `journal.consigner("PAIEMENT_REFUSE", idCommande, motif)` avant de lever son exception : l'événement est validé dans sa propre transaction, puis la transaction principale est annulée. `JournalAudit` doit être un bean distinct, sans quoi l'auto-invocation annulerait l'effet de l'annotation. La transaction suspendue garde sa connexion pendant que la nouvelle en prend une seconde dans le pool : sous forte charge, des `REQUIRES_NEW` imbriqués peuvent épuiser le pool HikariCP décrit au chapitre 15, chaque thread attendant une connexion qu'il ne libérera jamais.

`MANDATORY` exprime une précondition : une méthode qui décrémente le stock n'a de sens qu'au sein d'une opération plus large, et l'appeler sans transaction est une erreur de programmation qu'on préfère voir échouer immédiatement. `NESTED` repose sur les points de sauvegarde (`SAVEPOINT`) de la base : un échec annule seulement le travail fait depuis le point de sauvegarde. Il fonctionne bien avec JDBC, mais avec JPA le contexte de persistance n'est pas ramené à l'état du point de sauvegarde, ce qui le rend délicat ; on le croise rarement.

## L'isolation et ses anomalies

Quand deux transactions s'exécutent en même temps, plusieurs **anomalies** peuvent apparaître :

- **lecture sale** : lire une donnée modifiée par une transaction qui n'est pas encore validée, et qui sera peut-être annulée ;
- **lecture non répétable** : relire une ligne dans la même transaction et obtenir une valeur différente, car une autre transaction l'a modifiée et validée entre-temps ;
- **lecture fantôme** : relancer une requête et voir apparaître ou disparaître des lignes, insérées ou supprimées par une autre transaction ;
- **mise à jour perdue** : deux transactions lisent le même stock, chacune le décrémente en mémoire et l'écrit, et la seconde écrase la première.

La norme SQL définit quatre niveaux d'isolation, du plus permissif au plus strict, selon les anomalies qu'ils autorisent.

| Niveau | Lecture sale | Lecture non répétable | Lecture fantôme |
| --- | --- | --- | --- |
| `READ_UNCOMMITTED` | possible | possible | possible |
| `READ_COMMITTED` | impossible | possible | possible |
| `REPEATABLE_READ` | impossible | impossible | possible selon la norme |
| `SERIALIZABLE` | impossible | impossible | impossible |

PostgreSQL utilise **`READ COMMITTED` par défaut** : chaque requête voit les données validées au moment où elle démarre. Il traite `READ UNCOMMITTED` comme `READ COMMITTED`, et son `REPEATABLE READ`, fondé sur une image figée de la base au début de la transaction, empêche aussi les lectures fantômes. En `REPEATABLE READ` ou en `SERIALIZABLE`, PostgreSQL ne bloque pas les conflits : il fait échouer l'une des transactions avec une erreur de sérialisation (code SQLSTATE `40001`), et c'est à l'application de rejouer la transaction entière. Le niveau se choisit par méthode.

```java
@Transactional(isolation = Isolation.SERIALIZABLE)
public void attribuerDernierExemplaire(long idProduit, long idClient) {
    // lecture du stock, vérifications, écriture
}
```

Une nouvelle tentative doit envelopper toute la transaction, jamais une partie : l'annotation `@Retryable` présentée au chapitre 14 se place donc sur un bean appelant, à l'extérieur du proxy transactionnel. En pratique, on garde `READ COMMITTED` et on traite les cas sensibles par un verrou, ce qui est le sujet de la section suivante.

## Concurrence : verrou optimiste ou pessimiste

La mise à jour perdue n'est pas évitée par `READ COMMITTED`. Deux solutions existent. Le **verrou optimiste**, présenté au chapitre 16, ajoute à l'entité un champ annoté `@Version`. Hibernate inclut la version lue dans la clause `WHERE` de chaque `UPDATE` et l'incrémente ; si aucune ligne n'est modifiée, c'est qu'une autre transaction est passée entre-temps, et une exception est levée. Spring la traduit en `ObjectOptimisticLockingFailureException`, de la famille `OptimisticLockingFailureException`. Dans une API REST, le client renvoie la version qu'il a lue, ce qui protège aussi un formulaire resté ouvert plusieurs minutes.

```java
@Transactional
public Produit modifierPrix(long idProduit, BigDecimal nouveauPrix, long versionLue) {
    Produit produit = produitRepository.findById(idProduit)
            .orElseThrow(() -> new ProduitIntrouvableException(idProduit));
    if (produit.getVersion() != versionLue) {
        throw new ObjectOptimisticLockingFailureException(Produit.class, idProduit);
    }
    produit.changerPrix(nouveauPrix);
    return produit;
}
```

Le gestionnaire d'erreurs du chapitre 11 transforme l'exception en réponse 409, que le front traite en proposant de recharger la ressource.

```java
@RestControllerAdvice
public class GestionnaireConflits {

    @ExceptionHandler(OptimisticLockingFailureException.class)
    ProblemDetail conflit(OptimisticLockingFailureException exception) {
        var probleme = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT,
                "La ressource a été modifiée entre-temps. Rechargez-la puis réessayez.");
        probleme.setTitle("Conflit de modification");
        return probleme;
    }
}
```

Le **verrou pessimiste** bloque la ligne dès la lecture : les autres transactions qui veulent la verrouiller attendent la fin de la première. Dans un repository Spring Data, on l'obtient avec `@Lock`.

```java
public interface StockRepository extends JpaRepository<Stock, Long> {

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select s from Stock s where s.produit.id = :idProduit")
    Optional<Stock> verrouillerParProduit(@Param("idProduit") long idProduit);
}
```

Hibernate génère alors une requête terminée par une clause de verrouillage du type `FOR UPDATE`, dont le verrou dure jusqu'à la fin de la transaction. La méthode doit donc être appelée dans une transaction, sinon JPA lève une exception. Quand plusieurs lignes sont verrouillées, on les prend toujours dans le même ordre, par exemple par identifiant de produit croissant, pour éviter les interblocages, que PostgreSQL détecte en annulant l'une des transactions.

| Critère | Verrou optimiste | Verrou pessimiste |
| --- | --- | --- |
| Conflits attendus | rares | fréquents, sur peu de lignes très sollicitées |
| Coût sans conflit | quasi nul | attente et verrou en base |
| En cas de conflit | exception, à rejouer ou à signaler en 409 | les transactions attendent leur tour |
| Durée couverte | peut couvrir plusieurs requêtes HTTP via la version | limitée à une transaction |
| Exemple | modification d'une fiche produit | décrément du stock d'un article en promotion |

## Garder les transactions courtes

Une transaction ouverte occupe une connexion du pool et peut détenir des verrous. Tout ce qui la prolonge sans toucher à la base est suspect, en premier lieu les appels réseau. Appeler le prestataire de paiement avec le `RestClient` du chapitre 14 au milieu d'une méthode transactionnelle immobilise une connexion pendant toute la durée de l'appel, jusqu'au délai de lecture ; pire, si le paiement réussit puis que le `COMMIT` échoue, le client est débité pour une commande qui n'existe pas. Envoyer l'e-mail de confirmation dans la transaction pose le problème inverse : l'e-mail part, puis la transaction est annulée.

Pour déclencher un effet **après** la validation, Spring propose les événements transactionnels. Le service publie un événement, et un écouteur annoté `@TransactionalEventListener` est différé jusqu'à la phase demandée.

```java
public record CommandeConfirmee(long idCommande, String emailClient) {}

@Service
public class ServiceConfirmation {

    private final CommandeRepository commandeRepository;
    private final ApplicationEventPublisher evenements;

    public ServiceConfirmation(CommandeRepository commandeRepository, ApplicationEventPublisher evenements) {
        this.commandeRepository = commandeRepository;
        this.evenements = evenements;
    }

    @Transactional
    public void confirmer(long idCommande) {
        Commande commande = commandeRepository.findById(idCommande).orElseThrow();
        commande.marquerConfirmee();
        evenements.publishEvent(new CommandeConfirmee(idCommande, commande.getClient().getEmail()));
    }
}

@Component
public class NotificationCommandes {

    private final ServiceEmails emails;

    public NotificationCommandes(ServiceEmails emails) {
        this.emails = emails;
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void envoyerConfirmation(CommandeConfirmee evenement) {
        emails.envoyerConfirmation(evenement.emailClient(), evenement.idCommande());
    }
}
```

Si la transaction est annulée, l'écouteur n'est jamais appelé. `AFTER_COMMIT` est d'ailleurs la phase par défaut ; d'autres phases existent, comme `AFTER_ROLLBACK` ou `BEFORE_COMMIT`. L'écouteur s'exécute dans le thread de l'appelant, après la validation : un écouteur qui doit lui-même écrire en base a besoin d'une nouvelle transaction, en `REQUIRES_NEW`. Le chapitre 28 approfondira les événements et la messagerie.

Il reste un trou : si l'application s'arrête entre le `COMMIT` et l'envoi, l'e-mail est perdu. Le motif **outbox** le comble : dans la même transaction que la commande, on insère une ligne dans une table `outbox` qui décrit le message à envoyer ; un traitement séparé lit cette table, envoie les messages et marque ceux qui sont partis. L'écriture métier et l'intention d'envoyer sont ainsi atomiques, au prix d'envois possiblement répétés, que le destinataire doit savoir dédoublonner.

## Contrôle programmatique et tests

L'annotation couvre une méthode entière. Pour découper un traitement long en plusieurs transactions, ou pour contourner l'auto-invocation, `TransactionTemplate` offre une forme programmatique, sans proxy. Spring Boot en déclare un bean, mais on peut aussi en construire un réglé pour un usage précis.

```java
@Service
public class ImportTarifs {

    private static final int TAILLE_LOT = 500;

    private final TransactionTemplate transactions;
    private final ProduitRepository produitRepository;

    public ImportTarifs(PlatformTransactionManager gestionnaire, ProduitRepository produitRepository) {
        this.transactions = new TransactionTemplate(gestionnaire);
        this.transactions.setTimeout(30);
        this.produitRepository = produitRepository;
    }

    public void importer(List<NouveauTarif> tarifs) {
        for (int debut = 0; debut < tarifs.size(); debut += TAILLE_LOT) {
            List<NouveauTarif> lot = tarifs.subList(debut, Math.min(debut + TAILLE_LOT, tarifs.size()));
            transactions.executeWithoutResult(statut -> lot.forEach(tarif ->
                    produitRepository.findById(tarif.idProduit())
                            .ifPresent(produit -> produit.changerPrix(tarif.prix()))));
        }
    }
}

public record NouveauTarif(long idProduit, BigDecimal prix) {}
```

Chaque lot est validé séparément : une erreur n'annule que le lot en cours, et aucune transaction ne reste ouverte pendant tout l'import. `execute` renvoie une valeur, `executeWithoutResult` n'en renvoie pas, et `statut.setRollbackOnly()` annule sans exception.

Côté tests, un piège répandu consiste à annoter une classe de test `@Transactional`. Spring ouvre alors une transaction autour de chaque test et l'**annule à la fin**, ce qui laisse la base propre. Mais cela masque des problèmes réels : le service participe à la transaction du test au lieu d'ouvrir la sienne ; sans flush, une violation de contrainte n'apparaît jamais ; un chargement paresseux qui échouerait en production avec une `LazyInitializationException` fonctionne, puisque la session reste ouverte ; et les écouteurs `AFTER_COMMIT` ne sont jamais appelés. Pour tester le comportement transactionnel d'un service, on l'appelle depuis un test non transactionnel et on nettoie la base explicitement. Le chapitre 32 détaillera ces stratégies avec Testcontainers.

<aside class="key-takeaways">

Une transaction garantit l'atomicité, la cohérence, l'isolation et la durabilité d'un ensemble d'opérations ; Spring l'ouvre par un proxy autour des méthodes annotées `@Transactional`, de préférence sur la couche service, et la lie au thread courant au lieu de passer un objet `tx` comme Prisma. Par défaut, seules les exceptions non vérifiées qui sortent de la méthode provoquent un rollback : `rollbackFor` et `noRollbackFor` ajustent la règle, et une exception attrapée n'annule rien, sauf si la transaction a déjà été marquée rollback-only. `readOnly = true` allège Hibernate et protège contre les écritures. La propagation `REQUIRED` partage la transaction existante, `REQUIRES_NEW` en ouvre une indépendante, utile pour un journal d'audit mais gourmande en connexions, `MANDATORY` exige une transaction existante. PostgreSQL travaille en `READ COMMITTED`, qui n'empêche pas la mise à jour perdue : on la traite par un verrou optimiste `@Version`, transformé en 409, ou par un verrou pessimiste `PESSIMISTIC_WRITE` sur les lignes très disputées. Enfin, on garde les transactions courtes en sortant les appels réseau et les e-mails, déclenchés après validation par `@TransactionalEventListener` ou une outbox, on découpe les traitements longs avec `TransactionTemplate`, et on se méfie des tests annotés `@Transactional`.

</aside>
