---
book: "spring-boot"
number: 9
title: "JSON avec Jackson, DTO contre entités"
goal: "Contrôler la sérialisation JSON et séparer le contrat d'API du modèle de données."
part: "Construire une API web"
---

En JavaScript, passer d'un objet à du JSON ne demande aucune réflexion : `JSON.stringify` produit le texte, `JSON.parse` le relit, et TypeScript se contente de supposer que la forme reçue correspond au type déclaré. Côté Java, il faut une bibliothèque qui sache transformer un objet typé en JSON et, surtout, reconstruire un objet typé à partir d'un texte arbitraire venu du réseau. Dans l'écosystème Spring, cette bibliothèque est **Jackson**. Elle travaille en silence derrière chaque `@RequestBody` et chaque valeur renvoyée par un `@RestController`, comme l'a montré le chapitre 7 avec les `HttpMessageConverter`. Ce chapitre explique comment Jackson décide de la forme du JSON, comment l'ajuster avec des annotations ou une configuration globale, comment traiter correctement les dates et les montants, ce qui change avec Jackson 3, adopté par Spring Boot 4, et pourquoi le contrat d'une API doit reposer sur des objets dédiés, les DTO, plutôt que sur les entités de la base de données.

## Le rôle de Jackson

Jackson assure deux opérations. La **sérialisation** transforme un objet Java en JSON : c'est le `JSON.stringify` du serveur. La **désérialisation** fait l'inverse : elle lit un texte JSON et construit un objet du type demandé, en convertissant chaque valeur et en échouant si la forme ne correspond pas. Contrairement à `JSON.parse`, qui accepte n'importe quel JSON valide et renvoie un objet sans garantie, la désérialisation Jackson est guidée par le type cible : un champ `int` qui reçoit `"abc"` produit une erreur, que Spring traduit en réponse 400.

L'objet central de Jackson est le **mapper**, de type `ObjectMapper` ou de sa spécialisation pour JSON, `JsonMapper`. Spring Boot en crée un, le configure selon les propriétés de l'application, et l'enregistre comme bean ; c'est celui qu'utilise le convertisseur JSON de Spring MVC. On peut l'injecter pour sérialiser à la main, par exemple pour écrire un message dans une file ou un champ JSON en base.

```java
@Service
public class JournalEvenements {

    private final ObjectMapper mapper;
    private final EvenementRepository repository;

    public JournalEvenements(ObjectMapper mapper, EvenementRepository repository) {
        this.mapper = mapper;
        this.repository = repository;
    }

    public void enregistrer(CommandeReponse commande) {
        String json = mapper.writeValueAsString(commande);
        repository.ajouter("commande-creee", json);
    }

    public CommandeReponse relire(String json) {
        return mapper.readValue(json, CommandeReponse.class);
    }
}
```

On injecte toujours ce mapper configuré plutôt que d'en créer un avec `new` : un mapper créé à la main ignore la configuration de l'application et produirait un JSON différent de celui de l'API.

## Records et conventions de nommage

Jackson découvre les propriétés d'un objet par convention. Pour une classe ordinaire, chaque accesseur `getNom()` produit une propriété `nom`, et la désérialisation utilise un constructeur sans argument suivi des setters, ou un constructeur annoté. Pour un **record**, c'est plus simple encore : chaque composant devient une propriété du même nom, sérialisée par son accesseur `nom()`, et la désérialisation passe par le **constructeur canonique**, celui qui reçoit tous les composants. Le record est ainsi le support idéal d'un DTO : immuable, concis, et sans aucune annotation nécessaire dans le cas courant.

```java
public record ProduitResume(long id, String nom, BigDecimal prix, boolean disponible, LocalDate ajouteLe) {}
```

```json
{"id": 12, "nom": "Théière en fonte", "prix": 29.90, "disponible": true, "ajouteLe": "2026-02-14"}
```

Comme le livre consacré à Java l'a montré, un record peut valider ses données dans un constructeur compact. Jackson appelant ce constructeur, une valeur incohérente est rejetée dès la désérialisation, et l'exception produite se traduit par une réponse 400. Une propriété JSON absente reçoit la valeur par défaut du type : `null` pour un objet, `0` ou `false` pour un primitif. C'est un piège classique : un `int quantite` absent vaut silencieusement 0. Pour détecter l'absence, on préfère un type objet comme `Integer`, que la validation du chapitre 10 pourra déclarer obligatoire.

## Les annotations utiles

Quand la convention ne suffit pas, quelques annotations du paquet `com.fasterxml.jackson.annotation` permettent d'ajuster le JSON. Ce paquet n'a pas changé de nom avec Jackson 3, si bien que ces annotations s'écrivent de la même façon dans un projet Boot 3 ou Boot 4.

- `@JsonProperty("nom_json")` renomme une propriété, utile quand un service externe impose une autre convention.
- `@JsonIgnore` exclut une propriété de la sérialisation comme de la désérialisation.
- `@JsonInclude(JsonInclude.Include.NON_NULL)` omet les propriétés nulles au lieu d'écrire `null`.
- `@JsonFormat` fixe la forme d'une valeur, par exemple le motif d'une date ou l'écriture d'un nombre sous forme de chaîne.
- `@JsonCreator` désigne le constructeur ou la méthode de fabrique à utiliser pour désérialiser, et `@JsonValue` la méthode qui fournit la représentation d'un objet.

```java
@JsonInclude(JsonInclude.Include.NON_NULL)
public record ClientReponse(
        long id,
        @JsonProperty("nom_complet") String nomComplet,
        String email,
        String numeroTva,
        @JsonFormat(pattern = "dd/MM/yyyy") LocalDate clientDepuis) {}
```

Pour un client particulier, `numeroTva` vaut `null` et n'apparaît pas du tout dans le JSON ; côté TypeScript, la propriété se déclare alors optionnelle, `numeroTva?: string`. Le motif de date est montré ici à titre d'exemple : comme on le verra, il vaut mieux conserver le format ISO dans une API.

`@JsonCreator` sert notamment aux objets de valeur qui se représentent par une simple chaîne.

```java
public record CodeProduit(String valeur) {

    public CodeProduit {
        if (valeur == null || !valeur.matches("[A-Z]{3}-\\d{4}")) {
            throw new IllegalArgumentException("Code produit invalide : " + valeur);
        }
    }

    @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
    public static CodeProduit de(String valeur) {
        return new CodeProduit(valeur);
    }

    @JsonValue
    public String valeur() {
        return valeur;
    }
}
```

Un `CodeProduit` s'écrit alors `"THE-0012"` dans le JSON, et non `{"valeur": "THE-0012"}`, et un code mal formé est refusé dès la lecture.

Pour une hiérarchie de types, comme un type scellé décrit dans le livre consacré à Java, Jackson doit savoir quelle sous-classe instancier. On ajoute une propriété discriminante, à la manière d'une union discriminée TypeScript.

```java
@JsonTypeInfo(use = JsonTypeInfo.Id.NAME, property = "type")
@JsonSubTypes({
        @JsonSubTypes.Type(value = PaiementCarte.class, name = "carte"),
        @JsonSubTypes.Type(value = PaiementVirement.class, name = "virement")
})
public sealed interface Paiement permits PaiementCarte, PaiementVirement {}

public record PaiementCarte(String derniersChiffres, String reseau) implements Paiement {}

public record PaiementVirement(String iban) implements Paiement {}
```

```json
{"type": "carte", "derniersChiffres": "4242", "reseau": "VISA"}
```

Côté front, ce JSON correspond exactement à `type Paiement = { type: "carte"; derniersChiffres: string; reseau: string } | { type: "virement"; iban: string }`, et un `switch` sur `type` affine le type comme un `switch` Java sur le type scellé.

## Dates et montants

Le chapitre 18 du livre consacré à Java a présenté l'API `java.time` et la norme ISO 8601. Spring Boot configure Jackson pour écrire les dates sous forme de chaînes ISO, en 3.x comme en 4 : un `Instant` donne `"2026-03-01T10:00:00Z"`, un `LocalDate` `"2026-03-01"`, un `OffsetDateTime` `"2026-03-01T11:00:00+01:00"`. C'est le format qu'on veut dans une API : lisible, triable, et compris directement par `new Date(...)` ou par une bibliothèque de dates côté front. On choisit le type selon le sens : `Instant` ou `OffsetDateTime` pour un moment précis comme la création d'une commande, `LocalDate` pour une date sans heure comme une date de livraison souhaitée. Mieux vaut éviter `LocalDateTime` dans une API, car il n'indique pas de fuseau et chaque côté risque de l'interpréter différemment.

Les montants posent un problème plus subtil. En Java, on les représente avec `BigDecimal`, qui conserve une précision décimale exacte, là où `double` produit des erreurs d'arrondi. Par défaut, Jackson écrit un `BigDecimal` comme un nombre JSON : `59.80`. Mais côté navigateur, `JSON.parse` convertit ce nombre en `number`, un flottant double précision : le zéro final disparaît (`59.8`), les calculs réintroduisent les erreurs d'arrondi, et au-delà d'environ quinze chiffres significatifs la valeur elle-même est altérée. Deux approches sont courantes. La première sérialise les montants en chaîne, que le front traite avec une bibliothèque décimale ou se contente d'afficher.

```java
public record LigneFacture(
        String libelle,
        int quantite,
        @JsonFormat(shape = JsonFormat.Shape.STRING) BigDecimal prixUnitaire,
        @JsonFormat(shape = JsonFormat.Shape.STRING) BigDecimal total) {}
```

```json
{"libelle": "Théière en fonte", "quantite": 2, "prixUnitaire": "29.90", "total": "59.80"}
```

La seconde exprime les montants en centimes, sous forme d'entiers. Dans les deux cas, l'important est que les calculs financiers soient faits par le serveur, et que le front n'effectue pas d'arithmétique sur des flottants.

## Propriétés inconnues et configuration globale

Que faire si le client envoie une propriété que le DTO ne connaît pas ? L'option de désérialisation `FAIL_ON_UNKNOWN_PROPERTIES` en décide. Spring Boot la désactive traditionnellement : les propriétés inconnues sont ignorées. Ce choix rend l'API **robuste** face à des clients légèrement en avance ou en retard, ce qui facilite l'évolution du contrat, à l'image du principe « strict dans ce qu'on envoie, tolérant dans ce qu'on accepte ». Le revers est qu'une faute de frappe côté client, `adresseLivriason`, passe inaperçue : la propriété attendue est simplement absente, et c'est la validation du chapitre 10 qui le signalera. Certaines équipes préfèrent au contraire réactiver l'option pour détecter ces erreurs au plus tôt.

Ces réglages globaux s'expriment dans `application.yml`, sous le préfixe `spring.jackson`. Les écrire explicitement documente le comportement attendu, plutôt que de dépendre de valeurs par défaut qui ont pu évoluer entre versions.

```yaml
spring:
  jackson:
    default-property-inclusion: non_null
    deserialization:
      fail-on-unknown-properties: false
```

Pour des réglages que les propriétés ne couvrent pas, Spring Boot permet de déclarer un bean de personnalisation, un **customizer**, qui reçoit l'objet de construction du mapper (son builder) avant sa création et peut y ajouter des modules ou des options. Le nom de l'interface à implémenter diffère entre Boot 3, qui configure Jackson 2, et Boot 4, qui configure Jackson 3 : il faut se référer à la documentation de la version utilisée. Le principe, lui, est identique, et il est préférable à la déclaration d'un mapper entièrement personnalisé, qui remplacerait celui de Spring Boot et ferait perdre toute la configuration automatique.

## Jackson 3 dans Spring Boot 4

Spring Boot 4 adopte Jackson 3 par défaut, et le code d'un projet Boot 3 que l'on lit ou que l'on migre présente quelques différences visibles. Les paquets du cœur ont changé : on importe `tools.jackson.databind.ObjectMapper` au lieu de `com.fasterxml.jackson.databind.ObjectMapper`, et de même pour les autres classes du cœur. Les annotations, elles, restent dans `com.fasterxml.jackson.annotation`, si bien que les DTO annotés ne changent pas. Les exceptions de Jackson 3 sont non vérifiées : `writeValueAsString` ne déclare plus d'exception vérifiée, ce qui explique l'absence de `throws` dans l'exemple de ce chapitre, alors qu'un code Boot 3 doit gérer une `JsonProcessingException`. La prise en charge des types `java.time` est intégrée au cœur, sans module à ajouter. Les mappers de Jackson 3 sont immuables et se créent à l'aide d'un builder, ce qui explique que la personnalisation passe par un customizer. Enfin, certains noms de classes de configuration de Spring et de Spring Boot liées à Jackson ont changé. En lisant du code, le paquet `com.fasterxml.jackson.databind` dans les imports signale donc du Jackson 2, et `tools.jackson` du Jackson 3.

## Ne jamais exposer une entité JPA

Il est tentant de renvoyer directement l'objet lu en base. Prenons une entité JPA, que le chapitre 16 présentera en détail.

```java
@Entity
public class Client {

    @Id
    @GeneratedValue
    private Long id;
    private String email;
    private String motDePasseHash;
    private boolean administrateur;
    private BigDecimal plafondCredit;

    @OneToMany(mappedBy = "client", fetch = FetchType.LAZY)
    private List<Commande> commandes;

    // constructeur protégé, accesseurs et setters
}
```

L'exposer dans un contrôleur pose quatre problèmes.

1. **Fuite de champs** : le JSON contient `motDePasseHash`, `administrateur` et `plafondCredit`, et toute colonne ajoutée demain sera exposée sans que personne ne l'ait décidé.
2. **Affectation de masse** (mass assignment) : si l'entité sert aussi en entrée, un client malveillant envoie `"administrateur": true` dans sa mise à jour de profil, et Jackson remplit docilement le champ.
3. **Chargement paresseux** : la sérialisation appelle `getCommandes()`, ce qui déclenche une requête SQL par client, ou échoue si la session de base est fermée ; avec une relation bidirectionnelle, `Commande` référence `Client` qui référence ses commandes, et la sérialisation boucle sans fin.
4. **Couplage au schéma** : renommer une colonne casse le contrat d'API, et inversement l'API ne peut pas évoluer sans toucher la base.

Des annotations comme `@JsonIgnore` atténuent certains symptômes, mais mélangent deux responsabilités dans une même classe. La solution est de séparer le modèle de persistance du contrat d'API.

## DTO d'entrée et DTO de sortie

Un **DTO** (Data Transfer Object) est un objet dédié au transport de données à travers une frontière, ici HTTP. On en définit en général plusieurs par ressource, chacun ne contenant que ce qui a du sens pour son usage.

```java
public record CreationProduit(String nom, String description, BigDecimal prix, CodeProduit code) {}

public record MiseAJourProduit(String nom, String description, BigDecimal prix) {}

public record ProduitReponse(long id, CodeProduit code, String nom, String description,
                             BigDecimal prix, boolean disponible, Instant creeLe) {}
```

Le DTO de création ne contient ni identifiant ni date de création, que le serveur attribue. Celui de mise à jour exclut le code produit, non modifiable. Seul le DTO de réponse contient les champs calculés ou attribués par le serveur. C'est la même discipline que côté front, où l'on distingue souvent le type des valeurs d'un formulaire de celui de la ressource renvoyée par l'API. L'affectation de masse devient impossible : un champ qui n'existe pas dans le DTO d'entrée ne peut pas être rempli, et une propriété inconnue est ignorée.

## Convertir entre entité et DTO

La conversion se fait à la frontière, dans le contrôleur ou le service selon l'architecture. La forme la plus simple est une **méthode statique de fabrique** dans le DTO.

```java
public record ProduitReponse(long id, CodeProduit code, String nom, String description,
                             BigDecimal prix, boolean disponible, Instant creeLe) {

    public static ProduitReponse depuis(Produit produit) {
        return new ProduitReponse(produit.getId(), produit.getCode(), produit.getNom(),
                produit.getDescription(), produit.getPrix(), produit.getStock() > 0, produit.getCreeLe());
    }
}
```

Quand les conversions se multiplient ou nécessitent d'autres beans, par exemple pour construire une URL d'image, on les regroupe dans un **mapper** dédié, un bean ordinaire.

```java
@Component
public class MapperProduits {

    private final ServiceImages images;

    public MapperProduits(ServiceImages images) {
        this.images = images;
    }

    public ProduitReponse versReponse(Produit produit) {
        return ProduitReponse.depuis(produit);
    }

    public Produit versEntite(CreationProduit demande) {
        return new Produit(demande.code(), demande.nom(), demande.description(), demande.prix());
    }

    public URI urlVignette(Produit produit) {
        return images.vignette(produit.getCode());
    }
}
```

Pour les projets qui comptent beaucoup de DTO, la bibliothèque **MapStruct** génère ce code à la compilation à partir d'une interface annotée `@Mapper(componentModel = "spring")` : les propriétés de même nom sont recopiées automatiquement, et les différences se déclarent par annotations. Le code généré est un Java ordinaire, sans réflexion, que l'on peut lire dans le dossier des sources générées. On le rencontre souvent dans les projets existants ; pour quelques DTO, des méthodes écrites à la main restent plus lisibles.

Enfin, les records Java et les types TypeScript du front décrivent le même contrat, et les maintenir à la main en double est une source d'erreurs. Le chapitre 12 montre comment générer une description OpenAPI de l'API, puis les types TypeScript à partir d'elle.

<aside class="key-takeaways">

Jackson sérialise les objets Java en JSON et les désérialise en se laissant guider par le type cible, ce qui en fait un `JSON.parse` typé et validant ; Spring Boot configure un mapper unique qu'on injecte plutôt que de le créer. Les records sont les DTO naturels : leurs composants deviennent les propriétés et leur constructeur canonique sert à la désérialisation. Les annotations `@JsonProperty`, `@JsonIgnore`, `@JsonInclude`, `@JsonFormat`, `@JsonCreator` et `@JsonTypeInfo` ajustent le JSON au cas par cas, tandis que `spring.jackson` et un customizer règlent le comportement global. Les dates s'échangent en ISO 8601, et les montants `BigDecimal` gagnent à être envoyés en chaîne ou en centimes pour échapper au `number` flottant de JavaScript. Spring Boot 4 utilise Jackson 3 : paquets `tools.jackson` pour le cœur, annotations inchangées, exceptions non vérifiées. Une entité JPA ne doit jamais être exposée, car elle provoque fuites de champs, affectation de masse, problèmes de chargement paresseux et couplage au schéma : on définit des DTO d'entrée et de sortie distincts, convertis par des méthodes de fabrique, un mapper dédié ou MapStruct.

</aside>
