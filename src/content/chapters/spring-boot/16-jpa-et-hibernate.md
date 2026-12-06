---
book: "spring-boot"
number: 16
title: "JPA et Hibernate"
goal: "Mapper des entités et comprendre le persistence context et le dirty checking."
part: "Les données"
---

Le chapitre précédent a montré comment lire et écrire des commandes avec `JdbcClient` : on écrit le SQL, on mappe chaque colonne. C'est précis et transparent, mais répétitif dès que le modèle grossit. Un **ORM** (Object-Relational Mapping) propose une autre approche : décrire une fois la correspondance entre des classes et des tables, puis manipuler des objets et laisser l'outil produire le SQL. Côté Node, Prisma, TypeORM ou Drizzle occupent cette place. Dans l'écosystème Java, la référence est **JPA**, aujourd'hui appelée Jakarta Persistence, avec Hibernate pour implémentation. JPA va plus loin que la plupart des ORM JavaScript : elle suit l'état des objets chargés et synchronise elle-même leurs modifications avec la base. Ce chapitre présente ce modèle, la déclaration d'une entité, le contexte de persistance qui en est le cœur, et les réglages qui évitent les mauvaises surprises en production.

## Le principe d'un ORM et ses compromis

Un ORM résout le décalage entre deux mondes : d'un côté des objets reliés par des références, de l'autre des tables reliées par des clés étrangères. Il apporte un vrai confort : pas de mapping colonne par colonne, des requêtes exprimées sur le modèle objet, des insertions et mises à jour générées, une portabilité entre bases. Le prix est une couche d'abstraction qui génère du SQL qu'on n'a pas écrit, et qui peut en générer beaucoup trop ou du mauvais si l'on ignore son fonctionnement. Le chapitre 17 montrera l'exemple le plus célèbre, le problème N+1.

Les ORM de l'écosystème Node se répartissent sur un spectre. Prisma décrit le modèle dans un fichier de schéma et génère un client typé ; chaque opération est un appel explicite, comme `prisma.commande.update({ where, data })`, et les objets renvoyés sont de simples données. Drizzle reste très proche du SQL. TypeORM est le plus proche de JPA : des classes d'entité décorées de `@Entity` et `@Column`, dont il s'inspire ouvertement, mais il faut appeler `save` pour écrire chaque modification. JPA ajoute une notion que ces outils n'ont pas sous cette forme : le **contexte de persistance**, qui connaît les objets chargés dans la transaction en cours et écrit automatiquement leurs changements. C'est puissant, et c'est la source de la plupart des malentendus.

## Jakarta Persistence et Hibernate

JPA est une **spécification** : un ensemble d'interfaces et d'annotations, du paquetage `jakarta.persistence`, et un document qui décrit leur comportement. Historiquement nommée Java Persistence API, elle fait partie de Jakarta EE depuis que la plateforme a quitté Oracle, d'où le changement de paquetage de `javax.persistence` à `jakarta.persistence` lors du passage à Spring Boot 3. Spring Boot 4 s'appuie sur Jakarta EE 11 et donc sur Jakarta Persistence 3.2.

Hibernate est l'**implémentation** utilisée par défaut, la plus répandue. Spring Boot 4 embarque Hibernate ORM 7, quand Spring Boot 3 utilisait Hibernate 6. Pour le code applicatif écrit avec les annotations standard, la migration est le plus souvent transparente ; les différences concernent surtout des API propres à Hibernate. Par exemple, les anciennes méthodes `save`, `update` et `saveOrUpdate` de la `Session` Hibernate, dépréciées en version 6, ont été retirées en version 7 au profit des opérations standard `persist` et `merge`. On écrit donc du code JPA standard, et l'on ne descend vers les API d'Hibernate que pour des besoins précis.

Un seul starter apporte JPA, Hibernate, Spring Data JPA, auquel est consacré le chapitre 18, le pool HikariCP et la gestion des transactions.

```xml
<dependency>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-data-jpa</artifactId>
</dependency>
<dependency>
    <groupId>org.postgresql</groupId>
    <artifactId>postgresql</artifactId>
    <scope>runtime</scope>
</dependency>
```

La `DataSource` reste configurée par les propriétés `spring.datasource.*` du chapitre 15 ; JPA vient se poser au-dessus.

## Déclarer une entité

Une **entité** est une classe dont les instances correspondent aux lignes d'une table. Voici l'entité `Commande` de la boutique, dans une version encore sans relations : le client est représenté par son identifiant, et le chapitre 17 le remplacera par une vraie association.

```java
@Entity
@Table(name = "commande")
public class Commande {

    @Id
    @GeneratedValue(strategy = GenerationType.SEQUENCE, generator = "commande_seq")
    @SequenceGenerator(name = "commande_seq", sequenceName = "commande_seq", allocationSize = 50)
    private Long id;

    @Column(name = "id_client", nullable = false)
    private Long idClient;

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
        // exigé par JPA
    }

    public Commande(Long idClient, String adresseLivraison, BigDecimal total) {
        this.idClient = idClient;
        this.adresseLivraison = adresseLivraison;
        this.total = total;
        this.statut = StatutCommande.EN_ATTENTE;
        this.creeeLe = Instant.now();
    }

    public void payer() {
        if (statut != StatutCommande.EN_ATTENTE) {
            throw new IllegalStateException("Seule une commande en attente peut être payée");
        }
        statut = StatutCommande.PAYEE;
    }

    public Long getId() { return id; }
    public Long getIdClient() { return idClient; }
    public StatutCommande getStatut() { return statut; }
    public String getAdresseLivraison() { return adresseLivraison; }
    public BigDecimal getTotal() { return total; }
    public Instant getCreeeLe() { return creeeLe; }
}
```

`@Entity` déclare la classe comme entité, `@Table` précise le nom de la table, `@Id` désigne la clé primaire. `@Column` règle le nom de la colonne et des métadonnées (nullabilité, longueur, précision) qui servent à la génération de schéma et à la documentation ; elles ne remplacent pas les contraintes réelles de la base. Sans `@Column`, un champ est tout de même persisté, sous un nom dérivé de celui du champ ; dans Spring Boot, la stratégie de nommage par défaut convertit d'ailleurs `idClient` en `id_client`, mais nommer explicitement les colonnes rend le mapping lisible.

`@Enumerated(EnumType.STRING)` stocke le nom de la constante, `PAYEE`, et non sa position. Le défaut de JPA est `ORDINAL`, qui stocke 0, 1, 2 : il suffit d'insérer une nouvelle constante au milieu de l'énumération pour que toutes les données existantes changent de sens, comme l'a souligné le livre consacré à Java à propos des énumérations. On n'utilise jamais `ORDINAL`.

Les types `java.time` sont pris en charge nativement : `LocalDate` pour une date, `Instant` ou `OffsetDateTime` pour un instant, stocké dans une colonne `timestamp with time zone`. Les montants utilisent `BigDecimal` avec une colonne `numeric`, jamais `double`. Enfin, `@Version` déclare un champ de version, incrémenté à chaque mise à jour et vérifié dans la clause `WHERE` : c'est le **verrouillage optimiste**, qui détecte qu'une autre transaction a modifié la même commande entre la lecture et l'écriture. Le chapitre 19 l'étudie en détail.

## Générer les identifiants : IDENTITY ou SEQUENCE

`@GeneratedValue` confie la génération de l'identifiant à la base. Deux stratégies dominent avec PostgreSQL. `IDENTITY` s'appuie sur une colonne auto-incrémentée, comme celle du chapitre 15. `SEQUENCE` s'appuie sur une séquence, un objet de la base qui distribue des nombres croissants.

Avec `IDENTITY`, la valeur n'est connue qu'après l'`INSERT`. Hibernate doit donc exécuter l'insertion immédiatement lors de `persist`, pour connaître l'identifiant, et ne peut plus regrouper plusieurs insertions en un seul envoi par lots JDBC. Avec `SEQUENCE`, Hibernate obtient l'identifiant avant l'insertion, ce qui lui permet de retarder et de regrouper les écritures. Mieux : avec `allocationSize = 50`, il réserve 50 identifiants par appel à la séquence et les distribue en mémoire, ce qui divise d'autant les allers-retours. La séquence doit alors être créée avec le même pas.

```sql
create sequence commande_seq start with 1 increment by 50;

create table commande (
    id bigint primary key,
    id_client bigint not null,
    statut varchar(20) not null,
    adresse_livraison varchar(255) not null,
    total numeric(10, 2) not null,
    creee_le timestamp with time zone not null,
    version bigint not null
);
```

La conséquence visible est que les identifiants comportent des trous, par exemple après un redémarrage : ce n'est pas un problème, un identifiant technique n'a pas à être contigu. Pour Hibernate, `SEQUENCE` est donc souvent préférable ; `IDENTITY` reste acceptable pour des tables à faible volume d'insertion. Si l'on laisse la stratégie par défaut, Hibernate choisit une séquence sur PostgreSQL ; depuis Hibernate 6, il utilise une séquence par entité, nommée d'après la table, plutôt qu'une séquence globale unique. Déclarer explicitement le générateur évite de dépendre de ces conventions, et le schéma réel est créé par migration, comme le montre le chapitre 20.

## Les exigences d'une entité, equals et hashCode

Une entité doit respecter quelques contraintes. Elle doit avoir un constructeur sans argument, public ou protégé : Hibernate s'en sert pour instancier l'objet avant de remplir ses champs. Le déclarer `protected` empêche le code applicatif de créer une commande incomplète, tandis que le constructeur public impose les champs obligatoires. La classe ne doit pas être `final`, ni ses méthodes publiques, car Hibernate crée des sous-classes à la volée, des proxies, pour le chargement différé que présente le chapitre 17. Une entité ne peut donc pas être un record : un record est implicitement final, immuable et dépourvu de constructeur sans argument, alors qu'une entité est un objet mutable dont l'état évolue. Le livre consacré à Java a décrit ces caractéristiques des records. Ceux-ci restent utiles autour de JPA, comme DTO ou projections au chapitre 18, et Jakarta Persistence 3.2 les accepte comme objets intégrés (`@Embeddable`).

L'égalité d'une entité demande de la réflexion. Par défaut, `equals` compare les références, ce qui suffit souvent grâce au contexte de persistance décrit plus loin. Si l'on redéfinit `equals` et `hashCode` sur l'identifiant généré, un piège apparaît : avant `persist`, l'identifiant est nul ; après, il a une valeur. Une commande ajoutée dans un `HashSet` avant sa sauvegarde change alors de code de hachage et devient introuvable dans l'ensemble. L'approche couramment recommandée compare les identifiants s'ils sont non nuls, et renvoie un code de hachage constant pour la classe.

```java
@Override
public boolean equals(Object o) {
    if (this == o) {
        return true;
    }
    if (!(o instanceof Commande autre)) {
        return false;
    }
    return id != null && id.equals(autre.getId());
}

@Override
public int hashCode() {
    return Commande.class.hashCode();
}
```

L'opérateur `instanceof` plutôt qu'une comparaison de `getClass()` accepte les proxies Hibernate, qui sont des sous-classes, et l'appel à `getId()` plutôt qu'à `autre.id` passe par le proxy. Le code de hachage constant dégraderait les performances d'un très grand `HashSet`, mais reste sans conséquence pour les collections d'entités de taille raisonnable qu'on manipule en mémoire. Si l'entité possède une clé métier naturelle et immuable, comme une référence de produit, on peut aussi baser l'égalité sur elle.

## L'EntityManager et le contexte de persistance

Toutes les opérations JPA passent par l'**EntityManager** : `persist` pour rendre une nouvelle entité persistante, `find` pour charger par identifiant, `remove` pour supprimer, `merge` pour rattacher un objet détaché, `createQuery` pour une requête JPQL, le langage de requête de JPA, qui s'écrit sur les entités et leurs champs plutôt que sur les tables. Spring injecte un `EntityManager` partagé, un proxy qui délègue à l'`EntityManager` de la transaction en cours.

Chaque `EntityManager` possède un **contexte de persistance** : un registre des entités qu'il gère, indexé par type et identifiant. C'est le **cache de premier niveau**, et il garantit l'identité : dans une même transaction, une ligne de la base correspond à un seul objet Java.

```java
Commande a = em.find(Commande.class, 42L);
Commande b = em.find(Commande.class, 42L);
// une seule requête SELECT, et a == b est vrai
```

Le second `find` ne touche pas la base : la commande est déjà dans le contexte. Ce cache vit le temps de la transaction, jamais au-delà ; ce n'est pas un cache applicatif partagé, sujet du chapitre 30. Avec Spring, la frontière de la transaction, et donc la durée de vie du contexte, est le plus souvent posée par `@Transactional`, que le chapitre 19 explique en détail.

## Cycle de vie, dirty checking et flush

Une entité passe par quatre états.

| État | Signification | Comment on y arrive |
| --- | --- | --- |
| Transient (nouveau) | Objet Java ordinaire, inconnu du contexte | `new Commande(...)` |
| Managed (géré) | Suivi par le contexte, synchronisé avec la base | `persist`, `find`, résultat d'une requête |
| Detached (détaché) | A une identité en base mais n'est plus suivi | fin de la transaction, `detach`, `clear` |
| Removed (supprimé) | Marqué pour suppression à la prochaine synchronisation | `remove` sur une entité gérée |

L'état géré a une conséquence remarquable : le **dirty checking**. Au chargement, Hibernate garde une copie de l'état de l'entité ; au moment de synchroniser, il compare et génère un `UPDATE` pour chaque entité modifiée. Il n'y a donc rien à appeler pour enregistrer une modification.

```java
@Service
public class PaiementCommandes {

    private final EntityManager em;

    public PaiementCommandes(EntityManager em) {
        this.em = em;
    }

    @Transactional
    public long creer(long idClient, String adresse, BigDecimal total) {
        Commande commande = new Commande(idClient, adresse, total);
        em.persist(commande);
        return commande.getId();
    }

    @Transactional
    public void payer(long id) {
        Commande commande = em.find(Commande.class, id);
        if (commande == null) {
            throw new CommandeIntrouvableException(id);
        }
        commande.payer();
        // aucun appel à save : la modification sera écrite au commit
    }
}
```

Pour `payer`, Hibernate exécute au commit le SQL suivant, où l'on reconnaît le verrou optimiste.

```sql
select c1_0.id, c1_0.adresse_livraison, c1_0.creee_le, c1_0.id_client, c1_0.statut, c1_0.total, c1_0.version
from commande c1_0 where c1_0.id=?

update commande set adresse_livraison=?, creee_le=?, id_client=?, statut=?, total=?, version=?
where id=? and version=?
```

L'écriture n'a pas lieu au moment de la modification mais lors du **flush**, la synchronisation du contexte avec la base. Il se produit au commit, avant l'exécution d'une requête JPQL dont le résultat pourrait dépendre des modifications en attente, ou sur appel explicite de `flush()`. De même, `persist` sur une entité à séquence n'insère rien immédiatement : il obtient l'identifiant, ce qui explique que `getId()` soit déjà renseigné, et l'`INSERT` part au flush.

Ce modèle surprend quand on vient de Prisma : une méthode qui modifie une entité chargée « par curiosité » dans une transaction écrira cette modification. À l'inverse, modifier une entité détachée, par exemple un objet conservé après la fin de la transaction, n'a aucun effet en base. `merge` copie l'état d'un objet détaché sur l'instance gérée correspondante, qu'il charge au besoin, et renvoie cette instance gérée : c'est elle qu'il faut utiliser ensuite.

## Schéma et SQL généré : ddl-auto et journalisation

Hibernate sait créer ou modifier le schéma à partir des entités, selon la propriété `spring.jpa.hibernate.ddl-auto`. Spring Boot choisit `create-drop` pour une base embarquée et `none` sinon. La valeur `update` est tentante en développement, mais elle ne fait qu'ajouter, sans jamais renommer ni supprimer, ne gère pas les données, et produit un schéma dont personne ne connaît l'historique : on ne l'utilise jamais sur une base qui compte. En production, le schéma est géré par des migrations versionnées, présentées au chapitre 20, et l'on règle `ddl-auto` sur `validate` : au démarrage, Hibernate vérifie que les tables et colonnes attendues par les entités existent avec des types compatibles, et refuse de démarrer sinon. C'est un filet de sécurité précieux.

Voir le SQL généré est indispensable pour comprendre ce que fait l'ORM. La propriété `spring.jpa.show-sql` l'affiche, mais directement sur la sortie standard, sans passer par le système de journalisation et sans les valeurs des paramètres. On préfère activer les journaux d'Hibernate.

```yaml
spring:
  jpa:
    hibernate:
      ddl-auto: validate
    open-in-view: false
    properties:
      hibernate:
        format_sql: true
logging:
  level:
    org.hibernate.SQL: DEBUG
    org.hibernate.orm.jdbc.bind: TRACE
```

La catégorie `org.hibernate.SQL` journalise chaque requête, et `org.hibernate.orm.jdbc.bind` les valeurs liées aux paramètres, depuis Hibernate 6 ; les anciens tutoriels écrits pour Hibernate 5 citent d'autres catégories, qui ne fonctionnent plus. Comme pour JDBC, les valeurs des paramètres sont à réserver au développement.

## Open-in-view : à désactiver

La configuration précédente désactive aussi `spring.jpa.open-in-view`. Ce réglage, activé par défaut, applique le motif Open Session in View : un intercepteur ouvre l'`EntityManager` au début de chaque requête HTTP et ne le ferme qu'à la fin, après la sérialisation de la réponse. Le but est de permettre le chargement différé de données hors de la transaction, pendant que le contrôleur ou Jackson parcourent les entités. Spring Boot affiche d'ailleurs un avertissement au démarrage tant qu'on n'a pas fait de choix explicite.

Ce confort a deux coûts. Il masque les problèmes de chargement : des requêtes partent depuis le contrôleur ou la sérialisation, souvent en grand nombre, sans que le code du service le laisse voir ; le chapitre 17 montre comment cela cache le problème N+1. Et une connexion peut rester attachée à la requête jusqu'à sa fin, y compris pendant un appel lent à un service externe, ce qui pèse sur le pool du chapitre 15. Désactiver `open-in-view` impose une discipline saine : le service charge, dans sa transaction, tout ce dont la réponse a besoin, et le contrôleur ne reçoit que des DTO, comme le recommandait le chapitre 9. Une erreur de chargement apparaît alors immédiatement en développement, au lieu de se transformer en lenteur en production.

<aside class="key-takeaways">

Un ORM fait correspondre des classes et des tables et génère le SQL ; JPA, aujourd'hui Jakarta Persistence 3.2, en est la spécification standard en Java, et Hibernate 7, embarqué par Spring Boot 4 avec le starter `spring-boot-starter-data-jpa`, son implémentation. Une entité est une classe non finale annotée `@Entity`, avec un constructeur sans argument protégé, un `@Id` généré de préférence par une séquence avec un pas d'allocation, des énumérations en `EnumType.STRING`, des montants en `BigDecimal`, des dates `java.time` et un champ `@Version` pour le verrouillage optimiste ; ce ne peut pas être un record. Son `equals` compare l'identifiant non nul et son `hashCode` reste constant. L'`EntityManager` gère un contexte de persistance qui garantit une instance unique par ligne dans une transaction et suit les entités gérées. Grâce au dirty checking, toute modification d'une entité gérée est écrite au flush, sans appel explicite, alors qu'une entité détachée n'est plus suivie. En production, `ddl-auto` vaut `validate` et le schéma vient des migrations ; on observe le SQL par les journaux `org.hibernate.SQL` et `org.hibernate.orm.jdbc.bind`, et l'on désactive `open-in-view`.

</aside>
