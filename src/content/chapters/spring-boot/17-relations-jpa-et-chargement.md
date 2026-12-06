---
book: "spring-boot"
number: 17
title: "Relations JPA et chargement"
goal: "Modéliser les relations, choisir entre lazy et eager, et détecter et corriger le N+1."
part: "Les données"
---

L'entité `Commande` du chapitre 16 stockait l'identifiant de son client dans un simple champ et ignorait ses lignes. Un vrai modèle relie les entités : une commande appartient à un client, contient des lignes, et chaque ligne désigne un produit. JPA sait représenter ces relations par des références entre objets, et c'est là que l'ORM rend le plus de services : on écrit `commande.getLignes()` et les lignes arrivent. C'est aussi là qu'il cause le plus de dégâts, car chaque navigation peut déclencher une requête que personne n'a écrite. Côté Prisma, on demande explicitement les relations avec `include` ; avec JPA, elles se chargent à la demande, et l'oubli ne produit pas une erreur mais une lenteur. Ce chapitre présente les annotations de relation, la gestion des deux côtés d'une association et des cascades, puis le chargement différé, le célèbre problème N+1 et ses remèdes.

## Rappel : clés étrangères et jointures

Dans une base relationnelle, une relation se matérialise par une **clé étrangère** : la table `ligne_commande` possède une colonne `id_commande` qui référence la clé primaire de `commande`. La relation n'existe que d'un côté, celui qui porte la colonne. Une relation plusieurs-à-plusieurs, comme entre produits et catégories, exige une **table d'association** contenant deux clés étrangères. Pour lire des données liées en une seule requête, on utilise une **jointure** : `join` ne garde que les lignes qui ont une correspondance, `left join` garde aussi celles qui n'en ont pas.

```sql
create table ligne_commande (
    id bigint primary key,
    id_commande bigint not null references commande (id),
    id_produit bigint not null references produit (id),
    quantite int not null,
    prix_unitaire numeric(10, 2) not null
);
create index ligne_commande_id_commande_idx on ligne_commande (id_commande);

select c.id, c.statut, l.id_produit, l.quantite
from commande c
left join ligne_commande l on l.id_commande = c.id
where c.statut = 'PAYEE';
```

PostgreSQL crée automatiquement un index pour une clé primaire ou une contrainte d'unicité, mais pas pour une clé étrangère. Un **index**, structure qui permet de retrouver des lignes sans parcourir toute la table, est pourtant presque toujours souhaitable sur une colonne de jointure : sans lui, charger les lignes d'une commande impose de parcourir toute la table `ligne_commande`.

## @ManyToOne et @OneToMany

Côté Java, la clé étrangère devient une référence. Plusieurs lignes appartiennent à une même commande : c'est un `@ManyToOne` sur `LigneCommande`. Une commande a plusieurs lignes : c'est un `@OneToMany` sur `Commande`. Voici les entités de la boutique avec leurs relations.

```java
@Entity
@Table(name = "commande")
public class Commande {

    @Id
    @GeneratedValue(strategy = GenerationType.SEQUENCE, generator = "commande_seq")
    @SequenceGenerator(name = "commande_seq", sequenceName = "commande_seq", allocationSize = 50)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "id_client", nullable = false)
    private Client client;

    @OneToMany(mappedBy = "commande", cascade = CascadeType.ALL, orphanRemoval = true)
    private List<LigneCommande> lignes = new ArrayList<>();

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private StatutCommande statut;

    @Column(name = "adresse_livraison", nullable = false)
    private String adresseLivraison;

    @Column(nullable = false, precision = 10, scale = 2)
    private BigDecimal total;

    @Column(name = "creee_le", nullable = false, updatable = false)
    private Instant creeeLe;

    @Version
    private Long version;

    protected Commande() {
    }

    public Commande(Client client, String adresseLivraison) {
        this.client = client;
        this.adresseLivraison = adresseLivraison;
        this.statut = StatutCommande.EN_ATTENTE;
        this.total = BigDecimal.ZERO;
        this.creeeLe = Instant.now();
    }

    public void ajouterLigne(Produit produit, int quantite) {
        lignes.add(new LigneCommande(this, produit, quantite, produit.getPrix()));
        recalculerTotal();
    }

    public void retirerLigne(LigneCommande ligne) {
        if (lignes.remove(ligne)) {
            ligne.detacher();
            recalculerTotal();
        }
    }

    private void recalculerTotal() {
        total = lignes.stream().map(LigneCommande::montant).reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    public Long getId() { return id; }
    public Client getClient() { return client; }
    public List<LigneCommande> getLignes() { return Collections.unmodifiableList(lignes); }
    public StatutCommande getStatut() { return statut; }
    public BigDecimal getTotal() { return total; }
    public Instant getCreeeLe() { return creeeLe; }

    // equals et hashCode sur l'identifiant, comme au chapitre 16
}

@Entity
@Table(name = "ligne_commande")
public class LigneCommande {

    @Id
    @GeneratedValue(strategy = GenerationType.SEQUENCE, generator = "ligne_commande_seq")
    @SequenceGenerator(name = "ligne_commande_seq", sequenceName = "ligne_commande_seq", allocationSize = 50)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "id_commande", nullable = false)
    private Commande commande;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "id_produit", nullable = false)
    private Produit produit;

    @Column(nullable = false)
    private int quantite;

    @Column(name = "prix_unitaire", nullable = false, precision = 10, scale = 2)
    private BigDecimal prixUnitaire;

    protected LigneCommande() {
    }

    LigneCommande(Commande commande, Produit produit, int quantite, BigDecimal prixUnitaire) {
        this.commande = commande;
        this.produit = produit;
        this.quantite = quantite;
        this.prixUnitaire = prixUnitaire;
    }

    void detacher() {
        this.commande = null;
    }

    public BigDecimal montant() {
        return prixUnitaire.multiply(BigDecimal.valueOf(quantite));
    }

    public Long getId() { return id; }
    public Produit getProduit() { return produit; }
    public int getQuantite() { return quantite; }
    public BigDecimal getPrixUnitaire() { return prixUnitaire; }

    // equals et hashCode sur l'identifiant, comme au chapitre 16
}
```

Les entités `Client` et `Produit` sont de simples entités sans relation, construites sur le même modèle que la commande du chapitre 16. `@JoinColumn` nomme la colonne de clé étrangère. Le prix unitaire est copié dans la ligne au moment de la commande : si le prix du produit change, les commandes passées ne doivent pas changer.

## Côté propriétaire, cohérence et cascades

Une relation bidirectionnelle a deux côtés en Java mais une seule colonne en base. JPA doit savoir lequel fait foi : c'est le **côté propriétaire**, celui qui porte la clé étrangère, ici le `@ManyToOne` de `LigneCommande`. L'attribut `mappedBy = "commande"` du `@OneToMany` déclare que la collection n'est qu'un reflet du champ `commande` de la ligne. Conséquence importante : ajouter une ligne à la liste sans renseigner son champ `commande` n'écrit rien en base, car Hibernate ne regarde que le côté propriétaire. Inversement, renseigner seulement `ligne.commande` sans ajouter la ligne à la liste laisse un objet Java incohérent jusqu'au prochain chargement.

D'où les **méthodes utilitaires** `ajouterLigne` et `retirerLigne`, qui maintiennent les deux côtés ensemble. Le constructeur de `LigneCommande` n'est visible que dans le paquetage, et la liste est exposée en lecture seule : on ne peut plus créer de ligne orpheline ni modifier la collection sans passer par la commande. Ces méthodes sont aussi le bon endroit pour les règles métier, comme le recalcul du total.

Les **cascades** propagent une opération de l'`EntityManager` d'une entité vers les entités liées. Avec `cascade = CascadeType.ALL` sur `lignes`, persister la commande persiste ses lignes, la supprimer les supprime. `orphanRemoval = true` va plus loin : une ligne retirée de la collection est supprimée en base. C'est exactement la sémantique d'une commande et de ses lignes, qui n'ont pas d'existence propre.

Les cascades sont dangereuses ailleurs. `CascadeType.REMOVE` sur le `@ManyToOne` vers `Produit` supprimerait le produit du catalogue en même temps qu'une ligne de commande. Sur un `@ManyToMany`, il supprimerait des entités partagées par d'autres. La règle : on ne cascade que d'un parent vers les enfants qu'il possède entièrement, jamais vers une entité référencée par d'autres.

## @OneToOne et @ManyToMany

`@OneToOne` relie deux entités à raison d'une pour une, par exemple une commande et sa facture. Le côté propriétaire porte la clé étrangère. Une forme élégante consiste à partager la clé primaire avec `@MapsId` : la facture a le même identifiant que sa commande, sans colonne supplémentaire. Il faut savoir que Hibernate ne peut pas toujours charger de façon différée le côté inverse d'un `@OneToOne` : ne sachant pas, sans requête, si l'objet associé existe, il le charge souvent immédiatement. On évite donc les `@OneToOne` bidirectionnels.

`@ManyToMany` relie par exemple des produits et des catégories, à travers une table d'association déclarée par `@JoinTable`. C'est pratique tant que la relation ne porte aucune information. Dès qu'il faut une donnée sur le lien, comme l'ordre d'affichage d'un produit dans une catégorie ou la date d'ajout, l'annotation ne suffit plus. On préfère donc d'emblée une **entité d'association**, `ProduitCategorie`, avec deux `@ManyToOne` : le modèle devient explicite, extensible, et l'on maîtrise les requêtes. Si l'on garde un `@ManyToMany`, on utilise un `Set` plutôt qu'une `List`, car Hibernate gère moins efficacement la suppression d'un élément dans une liste non indexée.

## LAZY, EAGER et proxies

Une relation peut être chargée immédiatement, `FetchType.EAGER`, ou à la première utilisation, `FetchType.LAZY`. Les défauts de JPA sont historiques et piégeux : les collections (`@OneToMany`, `@ManyToMany`) sont `LAZY`, mais les relations vers une seule entité (`@ManyToOne`, `@OneToOne`) sont `EAGER`. Charger une ligne de commande chargerait donc sa commande, son produit, le client de la commande, et ainsi de suite. On déclare **systématiquement** `fetch = FetchType.LAZY` sur les `@ManyToOne` et les `@OneToOne`, comme dans le code précédent, et l'on décide du chargement requête par requête.

Pour une référence différée, Hibernate place dans le champ un **proxy** : une sous-classe générée de `Produit` qui ne contient que l'identifiant et se charge à son premier appel de méthode. C'est la raison pour laquelle les entités ne doivent pas être finales. Pour une collection différée, Hibernate place une collection spéciale qui se remplit à son premier parcours. Ce chargement a besoin d'un contexte de persistance ouvert. Si on accède à une relation non chargée après la fin de la transaction, par exemple dans un contrôleur avec `open-in-view` désactivé, on obtient une `LazyInitializationException`, avec un message du type « could not initialize proxy - no Session » ou « failed to lazily initialize a collection ». Ce n'est pas un bug à contourner en repassant en `EAGER` : c'est le signal qu'une donnée nécessaire n'a pas été chargée dans le service.

## Le problème N+1

Voici un service qui liste les commandes payées avec leurs lignes, pour une page de préparation des expéditions.

```java
@Service
public class LectureCommandes {

    private final EntityManager em;

    public LectureCommandes(EntityManager em) {
        this.em = em;
    }

    @Transactional(readOnly = true)
    public List<CommandeReponse> commandesPayees() {
        List<Commande> commandes = em.createQuery(
                        "select c from Commande c where c.statut = :statut", Commande.class)
                .setParameter("statut", StatutCommande.PAYEE)
                .getResultList();
        return commandes.stream().map(LectureCommandes::versReponse).toList();
    }

    private static CommandeReponse versReponse(Commande c) {
        List<LigneDemande> lignes = c.getLignes().stream()
                .map(l -> new LigneDemande(l.getProduit().getId(), l.getQuantite()))
                .toList();
        return new CommandeReponse(c.getId(), c.getClient().getId(), c.getStatut(),
                lignes, c.getTotal(), c.getCreeeLe());
    }
}
```

Le code paraît anodin. Les journaux de Hibernate révèlent pourtant ceci, pour 50 commandes payées :

```sql
select c1_0.id, c1_0.adresse_livraison, c1_0.id_client, c1_0.creee_le, c1_0.statut, c1_0.total, c1_0.version
from commande c1_0 where c1_0.statut=?

select l1_0.id_commande, l1_0.id, l1_0.id_produit, l1_0.prix_unitaire, l1_0.quantite
from ligne_commande l1_0 where l1_0.id_commande=?

select l1_0.id_commande, l1_0.id, l1_0.id_produit, l1_0.prix_unitaire, l1_0.quantite
from ligne_commande l1_0 where l1_0.id_commande=?

-- ... encore 48 fois
```

Une requête pour la liste, puis une par commande pour ses lignes : 1 + N requêtes, d'où le nom de **problème N+1**. Avec 50 commandes, 51 allers-retours vers la base ; avec 1 000, la page devient lente. En développement, sur quelques lignes et une base locale, rien ne se voit. Le même schéma se reproduit à chaque niveau : si l'on avait aussi lu le nom de chaque produit, on aurait ajouté des requêtes par produit. L'équivalent côté front serait un composant de liste dont chaque élément lance sa propre requête au montage.

## Corriger le N+1

La solution la plus directe est la **jointure de chargement**, `join fetch` en JPQL : elle demande à Hibernate de charger la relation dans la même requête.

```java
List<Commande> commandes = em.createQuery("""
                select c from Commande c
                left join fetch c.lignes
                where c.statut = :statut
                """, Commande.class)
        .setParameter("statut", StatutCommande.PAYEE)
        .getResultList();
```

```sql
select c1_0.id, c1_0.adresse_livraison, c1_0.id_client, c1_0.creee_le, c1_0.statut, c1_0.total, c1_0.version,
       l1_0.id_commande, l1_0.id, l1_0.id_produit, l1_0.prix_unitaire, l1_0.quantite
from commande c1_0
left join ligne_commande l1_0 on c1_0.id=l1_0.id_commande
where c1_0.statut=?
```

Une seule requête. Le `left` garde les commandes sans ligne. La jointure duplique chaque commande autant de fois qu'elle a de lignes dans le résultat SQL ; avec Hibernate 5, il fallait ajouter `distinct` pour ne pas obtenir de doublons dans la liste Java, alors que depuis Hibernate 6 la déduplication est automatique. On ne peut en revanche pas charger ainsi deux collections de type `List` dans la même requête : Hibernate refuse avec une `MultipleBagFetchException`, et le produit cartésien serait de toute façon coûteux.

Avec Spring Data, le chapitre 18 montrera qu'on obtient le même effet de façon déclarative avec un **entity graph** : l'annotation `@EntityGraph(attributePaths = "lignes")` sur une méthode de repository indique les relations à charger avec l'entité principale.

Une troisième solution est le **chargement par lots**. Avec `@BatchSize(size = 50)` sur la collection, ou globalement avec la propriété `spring.jpa.properties.hibernate.default_batch_fetch_size`, Hibernate charge les lignes de plusieurs commandes à la fois dès que la première collection est parcourue : la requête porte sur une liste d'identifiants de commandes au lieu d'un seul. On passe de 1 + N requêtes à 1 + N/50. C'est un excellent réglage par défaut, qui atténue les N+1 oubliés sans changer le code.

```yaml
spring:
  jpa:
    properties:
      hibernate:
        default_batch_fetch_size: 50
```

Enfin, pour un écran de lecture, le plus efficace est souvent de ne pas charger d'entités du tout, mais une **projection** vers un DTO qui ne contient que les colonnes utiles, sans contexte de persistance ni dirty checking. Le chapitre 18 présente les projections de Spring Data, et le chapitre 21 les requêtes SQL écrites à la main.

## Pagination, open-in-view et détection

Combiner `join fetch` sur une collection et pagination est un piège classique. La limite SQL porterait sur les lignes du résultat joint, pas sur les commandes : 20 lignes SQL pourraient correspondre à 3 commandes. Hibernate le sait, et il charge alors **tous** les résultats en mémoire pour paginer ensuite, en journalisant un avertissement qui contient « firstResult/maxResults specified with collection fetch; applying in memory ». Sur une grande table, c'est catastrophique. La propriété `hibernate.query.fail_on_pagination_over_collection_fetch` transforme cet avertissement en erreur, ce qui est recommandé. La solution consiste à paginer en deux temps : une première requête paginée ne lit que les identifiants, une seconde charge ces commandes avec leurs lignes. Le chargement par lots est une alternative simple : la requête paginée ne joint rien, et les lignes arrivent ensuite par lots.

```java
List<Long> ids = em.createQuery("""
                select c.id from Commande c
                where c.statut = :statut
                order by c.creeeLe desc
                """, Long.class)
        .setParameter("statut", StatutCommande.PAYEE)
        .setFirstResult(page * taille)
        .setMaxResults(taille)
        .getResultList();

List<Commande> commandes = em.createQuery("""
                select c from Commande c
                left join fetch c.lignes
                where c.id in :ids
                order by c.creeeLe desc
                """, Commande.class)
        .setParameter("ids", ids)
        .getResultList();
```

Le réglage `open-in-view`, présenté au chapitre 16, aggrave le problème en le cachant : avec lui, un contrôleur ou Jackson peuvent parcourir les relations après la fin de la transaction, et chaque accès déclenche silencieusement une requête. Sans lui, le même accès lève une `LazyInitializationException` dès le premier test. C'est une raison de plus de le désactiver.

Pour détecter les N+1 avant la production, on compte les requêtes. Les statistiques de Hibernate, activées par la propriété `spring.jpa.properties.hibernate.generate_statistics`, comptent notamment les requêtes préparées, ce qui permet d'écrire un test qui échoue si le nombre de requêtes augmente.

```java
@SpringBootTest(properties = "spring.jpa.properties.hibernate.generate_statistics=true")
class LectureCommandesTest {

    private final LectureCommandes lecture;
    private final Statistics statistiques;

    @Autowired
    LectureCommandesTest(LectureCommandes lecture, EntityManagerFactory emf) {
        this.lecture = lecture;
        this.statistiques = emf.unwrap(SessionFactory.class).getStatistics();
    }

    @Test
    void chargeLesCommandesPayeesEnUneSeuleRequete() {
        statistiques.clear();

        lecture.commandesPayees();

        assertThat(statistiques.getPrepareStatementCount()).isEqualTo(1);
    }
}
```

Avec la première version du service, ce test échoue en comptant 1 + N requêtes ; avec le `left join fetch`, il passe, et il empêchera toute régression future. Il suppose une base contenant plusieurs commandes payées avec leurs lignes, préparée par exemple avec Testcontainers comme le montre le chapitre 32. Des bibliothèques comme datasource-proxy interceptent aussi les requêtes au niveau JDBC pour les compter. En production, les métriques de durée des requêtes HTTP, présentées au chapitre 33, révèlent les endpoints dont le temps augmente avec le volume de données.

## Règles pratiques de modélisation

Quelques règles évitent la plupart des difficultés. Les relations sont **unidirectionnelles par défaut** : une ligne connaît son produit, mais le produit n'a pas besoin de la liste de toutes les lignes qui le référencent, qui grossirait sans fin et ne serait jamais chargée en entier ; pour cela, on écrit une requête. On ajoute le côté inverse seulement quand la navigation est réellement utile, comme pour les lignes d'une commande. Toutes les relations `@ManyToOne` et `@OneToOne` sont en `LAZY`, et chaque cas d'usage choisit explicitement ce qu'il charge.

On raisonne ensuite en **agrégats**, une notion de la conception pilotée par le domaine : un groupe d'entités modifiées ensemble et cohérentes ensemble, avec une racine par laquelle tout passe. La commande et ses lignes forment un agrégat : cascade et `orphanRemoval` y ont leur place, et les lignes ne sont modifiées que par les méthodes de la commande. Le client et le produit sont d'autres agrégats : on les référence, on ne les cascade jamais. Certaines équipes vont jusqu'à référencer les autres agrégats par leur seul identifiant, ce qui supprime toute navigation implicite entre eux. Enfin, on évite les grands graphes d'objets où tout est relié à tout : ils rendent chaque chargement imprévisible et chaque sérialisation dangereuse. Un modèle JPA sobre, avec peu de relations bien choisies, est plus facile à faire fonctionner vite.

<aside class="key-takeaways">

Une relation JPA reflète une clé étrangère : `@ManyToOne` sur le côté qui porte la colonne, `@OneToMany(mappedBy = ...)` pour le côté inverse, `@OneToOne` et `@ManyToMany` avec prudence, en préférant une entité d'association dès que le lien porte une donnée. Seul le côté propriétaire est écrit en base, d'où des méthodes utilitaires qui maintiennent les deux côtés cohérents. Les cascades et `orphanRemoval` conviennent d'un parent vers les enfants qu'il possède, jamais vers une entité partagée. Les `@ManyToOne` et `@OneToOne` sont `EAGER` par défaut et doivent passer en `LAZY` ; une relation différée est un proxy qui exige un contexte ouvert, sans quoi survient une `LazyInitializationException`. Le problème N+1 naît quand on parcourt une relation différée pour chaque élément d'une liste ; on le corrige par `join fetch`, un entity graph, le chargement par lots ou une projection DTO. Paginer avec un `join fetch` sur une collection déclenche une pagination en mémoire, à éviter par une requête en deux temps. On désactive `open-in-view`, on compte les requêtes dans les tests, et l'on modélise des agrégats aux relations unidirectionnelles par défaut.

</aside>
