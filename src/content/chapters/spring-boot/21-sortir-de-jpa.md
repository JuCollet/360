---
book: "spring-boot"
number: 21
title: "Sortir de JPA"
goal: "Savoir quand préférer JdbcClient ou jOOQ à JPA, et comment les utiliser."
part: "Les données"
---

JPA brille pour charger un agrégat, le modifier en mémoire et laisser Hibernate écrire les changements : passer une commande, ajuster un stock, modifier une fiche client. Mais une boutique ne fait pas que cela. Le tableau de bord de l'équipe commerciale veut le chiffre d'affaires par mois et par catégorie, le classement des meilleurs clients, le cumul des ventes ; la comptabilité veut exporter des centaines de milliers de lignes ; l'entrepôt envoie chaque nuit un fichier de mouvements de stock à intégrer. Pour ces besoins, faire passer chaque ligne par une entité gérée coûte cher, et JPQL ne sait pas exprimer tout ce que PostgreSQL permet. Côté Node, on connaît ce partage : un ORM comme Prisma pour le quotidien, et `$queryRaw` ou un query builder comme Kysely ou Drizzle dès que la requête devient sérieuse. Ce chapitre présente les outils de Spring pour écrire du SQL quand c'est le bon choix, et la façon de les faire cohabiter avec JPA.

## Quand JPA n'est pas le bon outil

Les chapitres 16 à 18 ont montré ce que JPA apporte : le contexte de persistance, le dirty checking, le chargement des relations, les repositories. Ces mécanismes ont un coût, justifié quand on modifie des objets métier, beaucoup moins dans les cas suivants.

- **Rapports et agrégations** : un tableau de bord n'a que faire d'entités ; il veut des sommes, des moyennes, des regroupements, directement en DTO.
- **Requêtes complexes** : les expressions de table communes (CTE, la clause `WITH`), les fonctions de fenêtrage (`OVER (PARTITION BY ...)`), les `LATERAL`, les opérateurs JSON de PostgreSQL ou la recherche plein texte dépassent JPQL. Hibernate 7 en couvre une partie croissante, mais le SQL reste la forme la plus directe.
- **Traitements en masse** : insérer cent mille mouvements de stock en passant par `persist` remplit le contexte de persistance et multiplie les allers-retours ; une insertion par lots est bien plus rapide.
- **Lecture seule à haut volume** : exporter un gros résultat sans le charger entièrement en mémoire.
- **Schéma imposé** : une base existante, partagée avec d'autres applications, dont la structure ne se prête pas au mapping objet.

Aucun de ces cas ne justifie d'abandonner JPA pour toute l'application. On choisit l'outil requête par requête.

## JdbcClient avancé : SQL nommé et records

Le chapitre 15 a présenté `JdbcClient`, l'API fluide apparue avec Spring Framework 6.1, que Spring Boot configure automatiquement. Elle suffit à la majorité des requêtes de lecture. Voici une requête de rapport qui combine une CTE et deux fonctions de fenêtrage : le chiffre d'affaires mensuel de chaque client, son cumul depuis la date de début, et son rang parmi les clients du mois.

```java
public record VenteMensuelleClient(long idClient, OffsetDateTime mois, BigDecimal montant,
                                   BigDecimal cumul, long rang) {}

@Repository
public class LecturesVentes {

    private static final String VENTES_MENSUELLES = """
            WITH ventes AS (
                SELECT c.id_client,
                       date_trunc('month', c.creee_le) AS mois,
                       sum(l.quantite * l.prix_unitaire) AS montant
                FROM commande c
                JOIN ligne_commande l ON l.id_commande = c.id
                WHERE c.statut = 'PAYEE' AND c.creee_le >= :debut
                GROUP BY c.id_client, date_trunc('month', c.creee_le)
            )
            SELECT id_client, mois, montant,
                   sum(montant) OVER (PARTITION BY id_client ORDER BY mois) AS cumul,
                   rank() OVER (PARTITION BY mois ORDER BY montant DESC) AS rang
            FROM ventes
            ORDER BY mois, rang
            """;

    private final JdbcClient jdbc;

    public LecturesVentes(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public List<VenteMensuelleClient> ventesMensuelles(OffsetDateTime debut) {
        return jdbc.sql(VENTES_MENSUELLES)
                .param("debut", debut)
                .query(VenteMensuelleClient.class)
                .list();
    }

    public void consigner(EvenementAudit evenement) {
        jdbc.sql("""
                INSERT INTO evenement_audit (action, id_commande, detail)
                VALUES (:action, :idCommande, :detail)
                """)
                .paramSource(evenement)
                .update();
    }
}

public record EvenementAudit(String action, long idCommande, String detail) {}
```

Les paramètres nommés comme `:debut` rendent les requêtes longues lisibles et évitent toute concaténation, donc toute injection SQL. `query(VenteMensuelleClient.class)` associe chaque colonne au composant du record de même nom, en convertissant `id_client` en `idClient`. `paramSource` fait l'inverse : il lit les composants d'un record pour alimenter les paramètres de même nom. Selon le besoin, on termine par `list()`, `single()` pour exactement une ligne, `optional()` pour zéro ou une, ou `stream()`. Quand le mapping demande de la logique, on passe un `RowMapper` sous la forme d'une lambda `(rs, numero) -> ...`. On range souvent les requêtes longues dans des blocs de texte, comme ici, ou dans des fichiers `.sql` chargés au démarrage.

## Traitements en masse et gros volumes

Pour écrire beaucoup de lignes, on regroupe les ordres dans un **lot** (batch) : le pilote envoie plusieurs jeux de paramètres pour une même requête préparée, au lieu d'un aller-retour par ligne. `NamedParameterJdbcTemplate`, que Spring Boot configure aussi et sur lequel repose `JdbcClient`, offre cette opération.

```java
public record MouvementStock(long idProduit, int delta, String motif) {}

@Repository
public class EcrituresStock {

    private final NamedParameterJdbcTemplate jdbc;

    public EcrituresStock(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Transactional
    public void enregistrer(List<MouvementStock> mouvements) {
        SqlParameterSource[] lot = mouvements.stream()
                .map(SimplePropertySqlParameterSource::new)
                .toArray(SqlParameterSource[]::new);
        jdbc.batchUpdate("""
                INSERT INTO mouvement_stock (id_produit, delta, motif)
                VALUES (:idProduit, :delta, :motif)
                """, lot);
        jdbc.update("""
                UPDATE produit p
                SET stock = p.stock + m.total
                FROM (SELECT id_produit, sum(delta) AS total
                      FROM mouvement_stock WHERE traite = false GROUP BY id_produit) m
                WHERE p.id = m.id_produit
                """, Map.of());
        jdbc.update("UPDATE mouvement_stock SET traite = true WHERE traite = false", Map.of());
    }
}
```

Une seule requête `UPDATE ... FROM` met à jour tous les stocks concernés, là où JPA chargerait et écrirait chaque produit. Pour de très gros volumes, on découpe la liste en lots de quelques milliers d'éléments, et le paramètre `reWriteBatchedInserts=true` de l'URL JDBC permet au pilote PostgreSQL de réécrire les insertions par lots en insertions multi-lignes, nettement plus rapides. Une mise à jour en masse contourne bien sûr le verrou optimiste `@Version` du chapitre 19 : elle se réserve aux traitements qui ont l'exclusivité des données concernées.

À l'inverse, pour **lire** un gros résultat, `list()` charge toutes les lignes en mémoire. `stream()` renvoie un `Stream` qui parcourt le résultat au fil de l'eau, à deux conditions avec PostgreSQL : le pilote ne lit par paquets que dans une transaction, sinon il charge tout ; et il faut lui indiquer une taille de paquet, la **fetch size**. Le flux tient une connexion et un curseur ouverts : il se ferme toujours avec un `try`-with-resources.

```java
public record LigneExport(long idCommande, OffsetDateTime creeeLe, String reference, int quantite,
                          BigDecimal prixUnitaire) {}

@Service
public class ExportComptable {

    private final JdbcClient jdbc;

    public ExportComptable(DataSource dataSource) {
        var template = new JdbcTemplate(dataSource);
        template.setFetchSize(1_000);
        this.jdbc = JdbcClient.create(template);
    }

    @Transactional(readOnly = true)
    public long exporter(OffsetDateTime debut, Writer sortie) throws IOException {
        long nombre = 0;
        try (Stream<LigneExport> lignes = jdbc.sql("""
                        SELECT c.id AS id_commande, c.creee_le, p.reference, l.quantite, l.prix_unitaire
                        FROM commande c
                        JOIN ligne_commande l ON l.id_commande = c.id
                        JOIN produit p ON p.id = l.id_produit
                        WHERE c.creee_le >= :debut
                        ORDER BY c.id
                        """)
                .param("debut", debut)
                .query(LigneExport.class)
                .stream()) {
            Iterator<LigneExport> iterateur = lignes.iterator();
            while (iterateur.hasNext()) {
                LigneExport ligne = iterateur.next();
                sortie.write(ligne.idCommande() + ";" + ligne.creeeLe() + ";" + ligne.reference() + ";"
                        + ligne.quantite() + ";" + ligne.prixUnitaire() + "\n");
                nombre++;
            }
        }
        return nombre;
    }
}
```

Le `JdbcTemplate` créé ici utilise la même `DataSource` que le reste de l'application et participe donc aux transactions Spring ; seule sa fetch size diffère.

## jOOQ : du SQL typé généré depuis le schéma

`JdbcClient` laisse le SQL dans des chaînes : une colonne renommée dans une migration n'est détectée qu'à l'exécution. **jOOQ** comble ce manque. Il lit le schéma de la base et génère des classes Java pour chaque table et colonne, puis offre une API qui reproduit la grammaire SQL avec ces classes. Une requête jOOQ se lit comme du SQL, et une faute de frappe ou un type incompatible devient une erreur de compilation. C'est exactement la promesse de Kysely, dont les types sont générés depuis la base par un outil comme `kysely-codegen`, ou de Drizzle, dont les tables sont déclarées en TypeScript.

Spring Boot fournit le starter `spring-boot-starter-jooq`, qui configure un `DSLContext`, point d'entrée de l'API, branché sur la `DataSource` de l'application : les requêtes jOOQ participent aux transactions `@Transactional` comme celles de JPA, et les erreurs SQL sont traduites dans la hiérarchie d'exceptions de Spring. Deux points de licence et de version sont à connaître. L'édition open source de jOOQ, sous licence Apache 2.0, prend en charge les bases open source comme PostgreSQL ; les bases commerciales, comme Oracle ou SQL Server, exigent une édition payante. Et jOOQ 3.20 requiert Java 21 dans son édition open source, ce qui convient aux exemples de ce livre.

La génération de code part d'une base ou de scripts. Une option élégante consiste à la faire partir des migrations Flyway du chapitre 20, qui sont la source de vérité du schéma. Le module `jooq-meta-extensions` fournit pour cela un lecteur de scripts DDL.

```xml
<plugin>
    <groupId>org.jooq</groupId>
    <artifactId>jooq-codegen-maven</artifactId>
    <executions>
        <execution>
            <id>generer-jooq</id>
            <phase>generate-sources</phase>
            <goals>
                <goal>generate</goal>
            </goals>
        </execution>
    </executions>
    <dependencies>
        <dependency>
            <groupId>org.jooq</groupId>
            <artifactId>jooq-meta-extensions</artifactId>
            <version>${jooq.version}</version>
        </dependency>
    </dependencies>
    <configuration>
        <generator>
            <database>
                <name>org.jooq.meta.extensions.ddl.DDLDatabase</name>
                <properties>
                    <property>
                        <key>scripts</key>
                        <value>src/main/resources/db/migration/*.sql</value>
                    </property>
                    <property>
                        <key>sort</key>
                        <value>flyway</value>
                    </property>
                </properties>
            </database>
            <target>
                <packageName>com.boutique.jooq</packageName>
            </target>
        </generator>
    </configuration>
</plugin>
```

Ce lecteur interprète le SQL avec l'analyseur de jOOQ, sans vraie base : une syntaxe très spécifique à PostgreSQL peut lui échapper. L'alternative robuste consiste, pendant la construction, à démarrer un PostgreSQL éphémère avec Testcontainers, à y appliquer les migrations avec Flyway, puis à générer le code depuis cette base réelle ; des plugins Maven existent pour automatiser cet enchaînement.

## Une agrégation avec jOOQ, derrière un port

Le domaine exprime son besoin par un port, selon l'architecture que détaillera le chapitre 22 : le classement des produits les plus vendus sur un mois.

```java
public record VenteProduit(String reference, String libelle, BigDecimal chiffreAffaires) {}

public interface RapportsVentes {

    List<VenteProduit> meilleuresVentes(YearMonth mois, int limite);
}
```

L'adapter jOOQ implémente ce port avec les classes générées.

```java
import static com.boutique.jooq.Tables.COMMANDE;
import static com.boutique.jooq.Tables.LIGNE_COMMANDE;
import static com.boutique.jooq.Tables.PRODUIT;
import static org.jooq.impl.DSL.sum;

@Repository
public class RapportsVentesJooq implements RapportsVentes {

    private final DSLContext dsl;

    public RapportsVentesJooq(DSLContext dsl) {
        this.dsl = dsl;
    }

    @Override
    @Transactional(readOnly = true)
    public List<VenteProduit> meilleuresVentes(YearMonth mois, int limite) {
        var debut = mois.atDay(1).atStartOfDay().atOffset(ZoneOffset.UTC);
        var fin = mois.plusMonths(1).atDay(1).atStartOfDay().atOffset(ZoneOffset.UTC);
        var chiffreAffaires = sum(LIGNE_COMMANDE.PRIX_UNITAIRE.mul(LIGNE_COMMANDE.QUANTITE));

        return dsl.select(PRODUIT.REFERENCE, PRODUIT.LIBELLE, chiffreAffaires)
                .from(LIGNE_COMMANDE)
                .join(COMMANDE).on(COMMANDE.ID.eq(LIGNE_COMMANDE.ID_COMMANDE))
                .join(PRODUIT).on(PRODUIT.ID.eq(LIGNE_COMMANDE.ID_PRODUIT))
                .where(COMMANDE.STATUT.eq("PAYEE"))
                .and(COMMANDE.CREEE_LE.ge(debut))
                .and(COMMANDE.CREEE_LE.lt(fin))
                .groupBy(PRODUIT.REFERENCE, PRODUIT.LIBELLE)
                .orderBy(chiffreAffaires.desc())
                .limit(limite)
                .fetch(Records.mapping(VenteProduit::new));
    }
}
```

`Records.mapping` vérifie à la compilation que les trois colonnes sélectionnées ont les types attendus par le constructeur du record. La même requête en Kysely montre la parenté des deux approches.

```typescript
const meilleuresVentes = await db
  .selectFrom("ligne_commande as l")
  .innerJoin("commande as c", "c.id", "l.id_commande")
  .innerJoin("produit as p", "p.id", "l.id_produit")
  .select(["p.reference", "p.libelle"])
  .select((eb) => eb.fn.sum<string>(eb("l.prix_unitaire", "*", eb.ref("l.quantite"))).as("chiffre_affaires"))
  .where("c.statut", "=", "PAYEE")
  .where("c.creee_le", ">=", debut)
  .where("c.creee_le", "<", fin)
  .groupBy(["p.reference", "p.libelle"])
  .orderBy("chiffre_affaires", "desc")
  .limit(limite)
  .execute();
```

Le service métier ne connaît que `RapportsVentes`. Que l'adapter utilise jOOQ, `JdbcClient` ou une requête native, c'est un détail d'implémentation, qu'on peut changer sans toucher au domaine ni aux contrôleurs.

## Les voies intermédiaires : requêtes natives et Spring Data JDBC

Avant de quitter Spring Data JPA, deux solutions intermédiaires méritent d'être envisagées. La première, présentée au chapitre 18, consiste à écrire une requête SQL native dans un repository, avec `@Query(nativeQuery = true)`, et à en recevoir le résultat sous forme de **projection** : une interface ou un record ne contenant que les colonnes utiles, sans entité gérée. On garde ainsi les repositories, la pagination et la traduction des exceptions, avec toute la puissance du SQL de PostgreSQL. Cette voie convient à quelques requêtes isolées ; quand elles se multiplient, `JdbcClient` ou jOOQ deviennent plus lisibles.

La seconde est **Spring Data JDBC**, un module distinct de Spring Data JPA, qui garde le modèle des repositories mais renonce à toute la machinerie d'Hibernate : pas de contexte de persistance, pas de dirty checking, pas de chargement paresseux. On pense en **agrégats**, au sens du Domain-Driven Design : une racine et les objets qu'elle possède, chargés et enregistrés ensemble.

```java
@Table("commande")
public record CommandeJdbc(@Id Long id, long idClient, String statut,
                           @MappedCollection(idColumn = "id_commande") Set<LigneCommandeJdbc> lignes) {}

@Table("ligne_commande")
public record LigneCommandeJdbc(long idProduit, int quantite, BigDecimal prixUnitaire) {}

public interface CommandeJdbcRepository extends ListCrudRepository<CommandeJdbc, Long> {}
```

`findById` charge la commande et toutes ses lignes ; `save` écrit l'agrégat entier, explicitement, au moment de l'appel. Le produit, qui appartient à un autre agrégat, est référencé par son identifiant et non par un objet. Le modèle est plus simple et plus prévisible que celui de JPA, sans problème N+1 caché ni `LazyInitializationException`, au prix de fonctionnalités en moins : pas de relations navigables entre agrégats, et une réécriture complète des collections enfants à chaque enregistrement. C'est une option sérieuse pour un nouveau projet qui veut des repositories sans la complexité d'Hibernate.

## Mélanger JPA et JDBC dans la même transaction

Une application réelle combine souvent les deux : JPA pour les écritures métier, SQL pour les lectures. Tant que `JdbcClient`, jOOQ et JPA utilisent la même `DataSource`, ce qui est le cas avec l'auto-configuration de Spring Boot, ils partagent la même connexion au sein d'une transaction `@Transactional` : le gestionnaire de transactions JPA expose sa connexion aux outils JDBC. Un piège subsiste. Hibernate retarde ses écritures jusqu'au flush ; il déclenche un flush automatique avant ses propres requêtes, mais il ignore celles qu'on exécute avec `JdbcClient`. Une requête SQL lancée juste après une modification d'entité ne voit donc pas cette modification, sauf flush explicite.

```java
public record ProduitACommander(long id, String reference, int stock) {}

@Service
public class ServiceReapprovisionnement {

    private final ProduitRepository produitRepository;
    private final EntityManager entityManager;
    private final JdbcClient jdbc;

    public ServiceReapprovisionnement(ProduitRepository produitRepository, EntityManager entityManager, JdbcClient jdbc) {
        this.produitRepository = produitRepository;
        this.entityManager = entityManager;
        this.jdbc = jdbc;
    }

    @Transactional
    public List<ProduitACommander> retirerEtLister(long idProduit, int quantite, int seuil) {
        Produit produit = produitRepository.findById(idProduit)
                .orElseThrow(() -> new ProduitIntrouvableException(idProduit));
        produit.retirerDuStock(quantite);
        entityManager.flush(); // sans flush, la requête SQL lirait l'ancien stock
        return jdbc.sql("SELECT id, reference, stock FROM produit WHERE stock < :seuil ORDER BY stock")
                .param("seuil", seuil)
                .query(ProduitACommander.class)
                .list();
    }
}
```

Le piège inverse existe aussi : après un `UPDATE` exécuté en SQL, les entités déjà chargées dans le contexte de persistance gardent leurs anciennes valeurs. On appelle alors `entityManager.refresh(entite)`, ou `entityManager.clear()` pour vider le contexte, avant de les relire.

Cette cohabitation mène naturellement à une forme légère de **CQRS** (Command Query Responsibility Segregation, séparation des commandes et des requêtes) : les **commandes**, qui modifient l'état, passent par les entités JPA et leurs invariants ; les **requêtes**, qui alimentent les écrans et les rapports, lisent directement en SQL vers des DTO taillés pour chaque écran. On n'a besoin ni de deux bases ni d'événements : le même schéma sert les deux côtés. Côté front, c'est l'équivalent d'un backend-for-frontend qui renvoie à chaque vue exactement les données qu'elle affiche.

## Choisir l'outil

| Besoin | Outil conseillé | Raison |
| --- | --- | --- |
| Créer et modifier des agrégats métier | Spring Data JPA | dirty checking, relations, verrou optimiste |
| Quelques lectures en SQL spécifique | requête native et projection | reste dans les repositories |
| Rapports, CTE, fenêtrage, SQL dynamique fréquent | jOOQ | SQL vérifié à la compilation |
| Requêtes SQL ponctuelles, scripts, rétroremplissages | `JdbcClient` | aucune dépendance, API simple |
| Insertions et mises à jour en masse | `NamedParameterJdbcTemplate` en lots | un aller-retour pour de nombreuses lignes |
| Export de gros volumes | `JdbcClient` en flux avec fetch size | mémoire constante |
| Repositories sans la complexité d'Hibernate | Spring Data JDBC | agrégats explicites, pas de lazy loading |

Ces choix ne s'excluent pas. Une même application peut écrire ses commandes avec JPA, servir ses tableaux de bord avec jOOQ et alimenter ses imports avec des lots JDBC, à condition que chaque usage reste confiné dans un adapter derrière un port du domaine : le chapitre 22 montrera comment cette discipline rend la technologie de persistance remplaçable sans toucher au métier.

<aside class="key-takeaways">

JPA convient aux écritures sur des agrégats, mais devient coûteux ou insuffisant pour les rapports, les requêtes SQL avancées comme les CTE et les fonctions de fenêtrage, les traitements en masse, les lectures volumineuses et les schémas imposés. `JdbcClient` couvre la plupart de ces besoins avec des paramètres nommés, un mapping direct vers des records et une lecture en flux, à condition d'ouvrir une transaction et de régler la fetch size avec PostgreSQL ; les lots passent par `NamedParameterJdbcTemplate`. jOOQ génère des classes depuis le schéma, idéalement depuis les migrations Flyway, et rend le SQL vérifiable à la compilation, comme Kysely ou Drizzle ; son édition open source couvre PostgreSQL et sa version 3.20 exige Java 21. Les requêtes natives avec projections de Spring Data JPA et Spring Data JDBC offrent des voies intermédiaires. JPA et JDBC partagent la connexion d'une même transaction, mais il faut appeler `flush` avant une requête SQL qui doit voir les modifications d'entités, et rafraîchir les entités après une mise à jour SQL. On en tire un CQRS léger, JPA pour écrire et SQL pour lire, chaque technologie restant un détail d'adapter derrière un port.

</aside>
