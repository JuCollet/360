---
book: "spring-boot"
number: 18
title: "Spring Data JPA"
goal: "Écrire des repositories avec query methods, @Query, projections et pagination."
part: "Les données"
---

Les chapitres 16 et 17 ont manipulé l'`EntityManager` directement : `find`, `persist`, des requêtes JPQL écrites dans le service. Cela fonctionne, mais chaque entité appelle le même code de base, et les requêtes se dispersent. **Spring Data JPA** supprime ce code répétitif : on déclare une interface, et Spring en fournit l'implémentation au démarrage, avec les opérations CRUD, la pagination, et des requêtes déduites du nom des méthodes. Côté Prisma, le client généré offre `findMany`, `findUnique`, `count` pour chaque modèle ; Spring Data offre l'équivalent, en partant d'une interface Java plutôt que d'un schéma. Ce chapitre présente les repositories, leurs méthodes dérivées, les requêtes explicites, la pagination, les projections, les filtres dynamiques, la sémantique parfois surprenante de `save`, l'audit, et la place du repository dans une architecture ports et adapters.

## Le repository : une interface, une implémentation générée

Un **repository** est une interface qui étend l'une des interfaces de Spring Data, paramétrée par le type de l'entité et celui de son identifiant.

```java
public interface CommandeRepository extends JpaRepository<Commande, Long> {
}
```

La hiérarchie est simple. `CrudRepository` déclare les opérations de base : `save`, `findById`, `existsById`, `count`, `deleteById`, `findAll`, ces dernières renvoyant des `Iterable`. `ListCrudRepository`, apparue avec Spring Data 3, renvoie des `List`, plus pratiques. `JpaRepository` réunit ces opérations, la pagination et le tri, et ajoute des méthodes propres à JPA comme `flush`, `saveAndFlush`, `deleteAllInBatch` et `getReferenceById`, qui renvoie un proxy sans exécuter de requête. Pour un repository JPA, on étend presque toujours `JpaRepository`. Si l'on veut exposer moins d'opérations, par exemple interdire la suppression, on peut étendre la simple interface marqueur `Repository` et ne déclarer que les méthodes souhaitées.

Il n'y a aucune classe à écrire. Au démarrage, Spring Data détecte les interfaces de repository dans le paquetage de l'application et crée pour chacune un bean : un proxy, selon le mécanisme du chapitre 6, qui délègue les opérations standard à une classe générique, `SimpleJpaRepository`, et les autres méthodes à des requêtes construites à partir de leur déclaration. Ces requêtes sont analysées au démarrage : une méthode mal nommée ou une requête JPQL invalide empêche l'application de démarrer, ce qui est préférable à une erreur en production. Le repository s'injecte par constructeur comme n'importe quel bean. Les méthodes de `SimpleJpaRepository` sont transactionnelles, en lecture seule pour les lectures, ce qui permet de les appeler hors d'une transaction de service ; le chapitre 19 explique comment ces transactions s'articulent avec celles du service.

## Méthodes dérivées du nom

Spring Data sait déduire une requête du nom d'une méthode. Le nom commence par un préfixe (`find`, `count`, `exists`, `delete`), suivi de `By` et de critères portant sur les propriétés de l'entité, combinés par `And` et `Or`, avec des mots-clés comme `After`, `Between`, `In`, `Like`, `IsNull`, et un tri final avec `OrderBy`.

```java
public interface CommandeRepository extends JpaRepository<Commande, Long> {

    List<Commande> findByStatutAndCreeeLeAfter(StatutCommande statut, Instant depuis);

    long countByStatut(StatutCommande statut);

    boolean existsByClientIdAndStatut(Long idClient, StatutCommande statut);

    List<Commande> findTop5ByClientIdOrderByCreeeLeDesc(Long idClient);

    Optional<Commande> findFirstByClientIdOrderByCreeeLeDesc(Long idClient);

    @EntityGraph(attributePaths = "lignes")
    Optional<Commande> findAvecLignesById(Long id);
}
```

`findByStatutAndCreeeLeAfter` produit l'équivalent de `where c.statut = ?1 and c.creeeLe > ?2`. `ClientId` traverse la relation vers le client et compare son identifiant. `Top5` et `First` limitent le nombre de résultats. Le texte placé entre `find` et `By`, comme `AvecLignes`, est ignoré : il sert seulement à distinguer deux méthodes, ici une variante qui charge les lignes avec l'entity graph présenté au chapitre 17.

Une méthode qui renvoie au plus un résultat déclare un `Optional`, comme `findById` : on évite ainsi les `null`, selon les principes que le livre consacré à Java a exposés à propos d'`Optional`. Une méthode qui renvoie plusieurs résultats déclare une `List`, vide si rien ne correspond, jamais un `Optional` de liste.

Les méthodes dérivées sont idéales pour les requêtes simples, avec un ou deux critères. Au-delà, leur nom devient illisible, comme `findByStatutAndClientIdAndCreeeLeBetweenAndTotalGreaterThanOrderByCreeeLeDesc`, et elles ne savent exprimer ni agrégation, ni jointure particulière, ni sous-requête. On passe alors à une requête explicite.

## @Query : JPQL, SQL natif et mises à jour en masse

L'annotation `@Query` associe une requête explicite à une méthode, en JPQL par défaut.

```java
@Query("""
        select c from Commande c
        where c.client.id = :idClient and c.total >= :montantMinimum
        order by c.creeeLe desc
        """)
List<Commande> grossesCommandesDuClient(Long idClient, BigDecimal montantMinimum);
```

Les paramètres nommés `:idClient` sont liés aux paramètres Java de même nom. Cela fonctionne parce que le build de Spring Boot compile avec l'option `-parameters`, comme pour les contrôleurs du chapitre 8 ; sans elle, on annote chaque paramètre avec `@Param("idClient")`. Comme les méthodes dérivées, la requête est validée au démarrage.

Avec `nativeQuery = true`, la requête est écrite en SQL et transmise telle quelle à la base, ce qui permet d'utiliser des fonctionnalités propres à PostgreSQL, ici la recherche insensible à la casse `ilike`.

```java
@Query(value = """
        select * from commande
        where adresse_livraison ilike concat('%', :texte, '%')
        """, nativeQuery = true)
List<Commande> rechercherParAdresse(String texte);
```

Une requête native n'est pas vérifiée au démarrage et lie le code à PostgreSQL : on la réserve aux cas qui le justifient. Pour des requêtes SQL complexes, le chapitre 21 présente des outils plus adaptés.

Pour modifier ou supprimer en masse, on ajoute `@Modifying` à une requête `update` ou `delete`.

```java
@Transactional
@Modifying(flushAutomatically = true, clearAutomatically = true)
@Query("""
        update Commande c set c.statut = :nouveau
        where c.statut = :ancien and c.creeeLe < :avant
        """)
int changerStatutEnMasse(StatutCommande ancien, StatutCommande nouveau, Instant avant);
```

Une seule instruction SQL met à jour toutes les lignes concernées, au lieu de charger chaque commande et de compter sur le dirty checking. Mais cette instruction **contourne le contexte de persistance** : les entités déjà chargées ne voient pas la modification, et les modifications en attente risquent d'être écrasées ou d'écraser. `flushAutomatically` écrit les modifications en attente avant la requête, `clearAutomatically` vide le contexte après, pour que les lectures suivantes repartent de la base. Une mise à jour en masse ne passe pas non plus par les entités : le champ `@Version` n'est pas incrémenté, et l'audit présenté plus loin ne s'applique pas. Enfin, une méthode modifiante exige une transaction en écriture, d'où le `@Transactional` sur la méthode, que le chapitre 19 détaille.

## Pagination et tri

Le chapitre 8 a présenté `Pageable` côté contrôleur ; c'est le repository qui l'exploite. Il suffit d'ajouter un paramètre `Pageable` et de renvoyer une `Page`.

```java
Page<Commande> findByStatut(StatutCommande statut, Pageable pageable);
```

```java
Pageable pageable = PageRequest.of(0, 20, Sort.by(Sort.Direction.DESC, "creeeLe"));
Page<Commande> page = repository.findByStatut(StatutCommande.PAYEE, pageable);
```

Spring Data exécute deux requêtes : la requête paginée, avec `order by` et des clauses de décalage et de limite, et une requête `select count(...)` pour calculer le nombre total d'éléments et de pages. Ce **comptage a un coût** : sur une grande table filtrée, il peut être aussi long que la requête elle-même. Si le client n'a pas besoin du total, par exemple pour un défilement infini consommé avec `useInfiniteQuery`, on renvoie une `Slice` : Spring Data demande un élément de plus que la taille de la page, ce qui suffit à savoir s'il existe une page suivante, sans requête de comptage. Pour les très grands volumes, où le coût de `offset` croît avec le numéro de page, Spring Data propose aussi, depuis la version 3.1, un défilement par clé avec les types `ScrollPosition` et `Window`.

Le tri est exprimé par un `Sort`, inclus dans le `Pageable` ou passé seul en paramètre. Les noms de propriétés sont ceux de l'entité, pas des colonnes. Quand le tri vient de la requête HTTP, une propriété inexistante provoque une exception ; on restreint donc les tris acceptés, comme le recommandait le chapitre 8. Le service convertit enfin la `Page` d'entités en `Page` de DTO avec `page.map(...)`, puis le contrôleur la place dans le format de réponse paginée défini au chapitre 8.

## Projections : ne lire que l'utile

Charger des entités complètes pour afficher un tableau de trois colonnes est un gaspillage : toutes les colonnes sont lues, chaque entité entre dans le contexte de persistance avec une copie pour le dirty checking. Une **projection** ne sélectionne que les colonnes utiles. La forme la plus simple est une interface dont les accesseurs portent les noms des propriétés.

```java
public interface ApercuCommande {
    Long getId();
    StatutCommande getStatut();
    BigDecimal getTotal();
}

List<ApercuCommande> findByClientIdOrderByCreeeLeDesc(Long idClient);
```

Spring Data génère une requête qui ne sélectionne que `id`, `statut` et `total`, et renvoie des objets qui implémentent l'interface. Le même nom de méthode avec un autre type de retour donnerait une autre requête : c'est le type de retour qui choisit la projection.

La seconde forme utilise un record, ce qui donne un DTO immuable, directement sérialisable. Avec `@Query`, on l'écrit avec une expression `select new` qui appelle le constructeur, avec le nom complet de la classe.

```java
public record LigneTableauCommande(Long id, Long idClient, String emailClient,
                                   StatutCommande statut, BigDecimal total, Instant creeeLe) {}

@Query(value = """
        select new com.boutique.commandes.LigneTableauCommande(
            c.id, cl.id, cl.email, c.statut, c.total, c.creeeLe)
        from Commande c join c.client cl
        where c.statut = :statut
        """,
        countQuery = "select count(c) from Commande c where c.statut = :statut")
Page<LigneTableauCommande> tableauParStatut(StatutCommande statut, Pageable pageable);
```

La jointure vers le client est explicite et unique : aucun risque de N+1, et une seule requête SQL qui lit six colonnes. L'attribut `countQuery` fournit la requête de comptage, que Spring Data sait normalement déduire mais qu'il est plus sûr d'écrire quand la requête principale est complexe. Pour les écrans de lecture, la projection est souvent la meilleure solution, et c'est elle que le chapitre 17 recommandait contre le problème N+1.

## Filtres dynamiques : Specification et Query by Example

Un écran de recherche propose des filtres facultatifs : statut, période, montant minimum. Écrire une méthode par combinaison est impossible. Spring Data propose deux mécanismes. Le premier, **Specification**, encapsule un critère de l'API Criteria de JPA dans un objet combinable. Le repository étend `JpaSpecificationExecutor`.

```java
public interface CommandeRepository extends JpaRepository<Commande, Long>, JpaSpecificationExecutor<Commande> {
}

public final class SpecificationsCommande {

    private SpecificationsCommande() {
    }

    public static Specification<Commande> aLeStatut(StatutCommande statut) {
        return (racine, requete, cb) -> cb.equal(racine.get("statut"), statut);
    }

    public static Specification<Commande> creeeDepuis(Instant depuis) {
        return (racine, requete, cb) -> cb.greaterThanOrEqualTo(racine.<Instant>get("creeeLe"), depuis);
    }

    public static Specification<Commande> totalAuMoins(BigDecimal minimum) {
        return (racine, requete, cb) -> cb.greaterThanOrEqualTo(racine.<BigDecimal>get("total"), minimum);
    }
}
```

```java
public record FiltreCommandes(Optional<StatutCommande> statut, Optional<Instant> depuis,
                              Optional<BigDecimal> totalMinimum) {}

public Page<Commande> rechercher(FiltreCommandes filtre, Pageable pageable) {
    List<Specification<Commande>> criteres = new ArrayList<>();
    filtre.statut().ifPresent(s -> criteres.add(SpecificationsCommande.aLeStatut(s)));
    filtre.depuis().ifPresent(d -> criteres.add(SpecificationsCommande.creeeDepuis(d)));
    filtre.totalMinimum().ifPresent(m -> criteres.add(SpecificationsCommande.totalAuMoins(m)));
    return repository.findAll(Specification.allOf(criteres), pageable);
}
```

Seuls les critères présents entrent dans la clause `where`. Les noms de propriétés sous forme de chaînes ne sont pas vérifiés à la compilation ; le métamodèle statique de JPA, généré par un processeur d'annotations, permet d'écrire des références typées si on le souhaite. Le second mécanisme, **Query by Example**, construit la requête à partir d'un objet sonde dont les champs renseignés servent de critères d'égalité, réglés par un `ExampleMatcher` (ignorer les valeurs nulles, comparer en ignorant la casse). Il est très simple pour un formulaire de recherche fait d'égalités, mais ne sait exprimer ni intervalle ni comparaison ; `Specification` est plus général.

## save() et sa sémantique

La méthode `save` de Spring Data cache deux opérations JPA. Son implémentation dans `SimpleJpaRepository` demande d'abord si l'entité est nouvelle : si oui, elle appelle `persist` et renvoie la même instance ; sinon, elle appelle `merge` et renvoie l'instance gérée résultante, qui peut être un autre objet. D'où une première règle : on utilise toujours la valeur renvoyée par `save`.

Pour décider si une entité est nouvelle, Spring Data regarde d'abord le champ `@Version` s'il est d'un type objet comme `Long` : une version nulle signifie une entité nouvelle. Sinon, il regarde l'identifiant : nul, ou zéro pour un type primitif, signifie nouveau. Le piège survient avec un identifiant attribué par l'application, comme un UUID créé dans le constructeur, sans champ de version : l'entité paraît toujours ancienne, `save` appelle `merge`, et Hibernate exécute un `SELECT` inutile avant chaque `INSERT`. On l'évite avec un champ `@Version` de type `Long`, comme dans l'entité `Commande`, ou en implémentant l'interface `Persistable`, dont la méthode `isNew` décide explicitement.

Deuxième règle : appeler `save` sur une entité déjà gérée est inutile. Comme l'a montré le chapitre 16, le dirty checking écrit ses modifications au commit. L'appel ne fait pas de mal, mais il laisse croire que l'écriture a lieu à ce moment-là, ce qui n'est pas le cas. `saveAll` appelle simplement `save` sur chaque élément ; pour que les insertions soient réellement envoyées par lots, il faut des identifiants à séquence, comme au chapitre 16, et régler la taille des lots JDBC avec la propriété `spring.jpa.properties.hibernate.jdbc.batch_size`.

## Personnaliser un repository et auditer

Une interface de repository peut contenir des méthodes par défaut, utiles pour des raccourcis.

```java
default Commande obtenir(Long id) {
    return findById(id).orElseThrow(() -> new CommandeIntrouvableException(id));
}
```

Pour du code qu'aucune requête déclarative n'exprime, on écrit un **fragment** : une interface et une classe d'implémentation dont le nom est celui de l'interface suivi de `Impl`. Le repository étend l'interface du fragment, et Spring Data branche l'implémentation dans le proxy. Le fragment est un bean : il reçoit ses dépendances par constructeur, ici le `JdbcClient` du chapitre 15 pour une statistique en SQL.

```java
public record VentesDuJour(LocalDate jour, long nombre, BigDecimal montant) {}

public interface StatistiquesCommandes {
    List<VentesDuJour> ventesParJour(LocalDate depuis);
}

class StatistiquesCommandesImpl implements StatistiquesCommandes {

    private final JdbcClient jdbc;

    StatistiquesCommandesImpl(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public List<VentesDuJour> ventesParJour(LocalDate depuis) {
        return jdbc.sql("""
                select cast(creee_le as date) as jour, count(*) as nombre, sum(total) as montant
                from commande
                where statut = 'PAYEE' and creee_le >= :depuis
                group by cast(creee_le as date)
                order by jour
                """)
                .param("depuis", depuis)
                .query((rs, numeroLigne) -> new VentesDuJour(
                        rs.getObject("jour", LocalDate.class), rs.getLong("nombre"), rs.getBigDecimal("montant")))
                .list();
    }
}

public interface CommandeRepository extends JpaRepository<Commande, Long>,
        JpaSpecificationExecutor<Commande>, StatistiquesCommandes {
}
```

L'**audit** remplit automatiquement des champs de suivi. On l'active avec `@EnableJpaAuditing` sur une classe de configuration, on déclare l'écouteur sur l'entité, et l'on annote les champs.

```java
@Configuration
@EnableJpaAuditing
public class ConfigurationJpa {
}

@Entity
@Table(name = "commande")
@EntityListeners(AuditingEntityListener.class)
public class Commande {

    @CreatedDate
    @Column(name = "creee_le", nullable = false, updatable = false)
    private Instant creeeLe;

    @LastModifiedDate
    @Column(name = "modifiee_le", nullable = false)
    private Instant modifieeLe;

    // autres champs et méthodes comme au chapitre 17, sans l'initialisation de creeeLe dans le constructeur
}
```

`@CreatedDate` est renseigné à l'insertion, `@LastModifiedDate` à chaque mise à jour, avec les types `java.time` comme `Instant`. `@CreatedBy` et `@LastModifiedBy` enregistrent l'auteur, à condition de fournir un bean `AuditorAware` qui le lit dans le contexte de sécurité du chapitre 24. Rappel : les mises à jour en masse avec `@Modifying` ne déclenchent pas l'audit.

## Le repository comme adapter derrière un port

Dans l'architecture ports et adapters, que développera le chapitre 22, le cœur métier ne dépend ni de JPA ni de Spring Data. Il déclare ce dont il a besoin sous la forme d'un port, avec ses propres types. Le repository Spring Data devient un détail d'implémentation d'un **adapter sortant**, au même titre que le client HTTP du chapitre 14. Dans une telle organisation, l'entité JPA est souvent renommée, par exemple `CommandeJpa`, pour la distinguer de la `Commande` du domaine.

```java
// Cœur métier : aucune dépendance à JPA
public record Ligne(long idProduit, int quantite, BigDecimal prixUnitaire) {}

public record Commande(long id, long idClient, StatutCommande statut, List<Ligne> lignes,
                       BigDecimal total, Instant creeeLe) {}

public record NouvelleCommande(long idClient, String adresseLivraison, List<LigneDemande> lignes) {}

public interface CommandeRepositoryPort {
    Optional<Commande> trouver(long id);
    long ajouter(NouvelleCommande commande);
}
```

```java
// Adapter : Spring Data JPA derrière le port
@Component
class CommandePersistenceAdapter implements CommandeRepositoryPort {

    private final CommandeJpaRepository commandes;
    private final ClientJpaRepository clients;
    private final ProduitJpaRepository produits;

    CommandePersistenceAdapter(CommandeJpaRepository commandes, ClientJpaRepository clients,
                        ProduitJpaRepository produits) {
        this.commandes = commandes;
        this.clients = clients;
        this.produits = produits;
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<Commande> trouver(long id) {
        return commandes.findAvecLignesById(id).map(CommandePersistenceAdapter::versDomaine);
    }

    @Override
    @Transactional
    public long ajouter(NouvelleCommande nouvelle) {
        List<Long> ids = nouvelle.lignes().stream().map(LigneDemande::idProduit).toList();
        Map<Long, ProduitJpa> parId = produits.findAllById(ids).stream()
                .collect(Collectors.toMap(ProduitJpa::getId, p -> p));

        var entite = new CommandeJpa(clients.getReferenceById(nouvelle.idClient()), nouvelle.adresseLivraison());
        for (LigneDemande ligne : nouvelle.lignes()) {
            ProduitJpa produit = parId.get(ligne.idProduit());
            if (produit == null) {
                throw new ProduitIntrouvableException(ligne.idProduit());
            }
            entite.ajouterLigne(produit, ligne.quantite());
        }
        return commandes.save(entite).getId();
    }

    private static Commande versDomaine(CommandeJpa e) {
        List<Ligne> lignes = e.getLignes().stream()
                .map(l -> new Ligne(l.getProduit().getId(), l.getQuantite(), l.getPrixUnitaire()))
                .toList();
        return new Commande(e.getId(), e.getClient().getId(), e.getStatut(), lignes,
                e.getTotal(), e.getCreeeLe());
    }
}
```

Les produits sont chargés en une seule requête avec `findAllById`, plutôt qu'un `findById` par ligne qui recréerait un N+1. `getReferenceById` renvoie un proxy du client sans le lire : seul son identifiant est nécessaire pour la clé étrangère. Le mapping entre entité et domaine a un coût, du code à écrire et à tester, et certaines équipes acceptent d'utiliser directement l'entité JPA comme modèle du domaine. Le bénéfice de la séparation est un domaine testable sans base, protégé des contraintes de JPA (constructeur sans argument, mutabilité, proxies), et une persistance remplaçable. Le chapitre 22 discute ce compromis, ainsi que le placement des transactions, posées ici sur l'adapter par simplicité.

<aside class="key-takeaways">

Spring Data JPA génère au démarrage l'implémentation d'une interface qui étend `JpaRepository`, sous la forme d'un proxy qui délègue à `SimpleJpaRepository` et valide les requêtes dès le lancement. Les méthodes dérivées comme `findByStatutAndCreeeLeAfter`, `countBy`, `existsBy` ou `findTop5By...OrderBy` couvrent les requêtes simples et renvoient un `Optional` pour un résultat unique ; au-delà, `@Query` accepte du JPQL avec des paramètres nommés ou du SQL natif, et `@Modifying` exécute des mises à jour en masse qui contournent le contexte de persistance, la version et l'audit. Un paramètre `Pageable` produit une `Page`, au prix d'une requête de comptage, ou une `Slice` qui s'en dispense. Les projections par interface ou par record ne lisent que les colonnes utiles et constituent la meilleure réponse pour les écrans de lecture. `Specification` et Query by Example construisent des filtres dynamiques. `save` appelle `persist` ou `merge` selon `isNew`, il faut utiliser son résultat, et il est inutile sur une entité gérée. Méthodes par défaut, fragments `Impl` et audit avec `@EnableJpaAuditing` complètent l'outil, et le repository trouve sa place comme adapter sortant derrière un port du domaine.

</aside>
