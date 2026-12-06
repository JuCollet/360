---
book: "spring-boot"
number: 10
title: "Validation"
goal: "Valider les entrées avec Bean Validation, comme on le fait avec react-hook-form et un schéma côté front."
part: "Construire une API web"
---

Côté front, un formulaire de commande bien construit valide ses champs avant l'envoi : avec react-hook-form et un schéma Zod, l'utilisateur voit immédiatement que l'adresse est trop courte ou que la quantité doit être positive, sans aller-retour réseau. Cette validation est un **confort** : elle améliore l'expérience, mais n'importe qui peut la contourner en appelant l'API avec `curl`, en modifiant une requête dans les outils de développement, ou simplement avec une ancienne version de l'application encore ouverte dans un onglet. Côté serveur, la validation est une **obligation** : c'est la seule qui protège réellement les données. Le serveur ne peut faire aucune hypothèse sur ce qu'il reçoit. Ce chapitre présente l'outil standard de Java pour cela, Jakarta Bean Validation, son intégration dans Spring MVC, les contraintes disponibles, la validation des objets imbriqués et des paramètres, l'écriture de contraintes personnalisées, les messages d'erreur, et la frontière entre ce qui relève de la validation d'entrée et ce qui relève des règles métier.

## De Zod à Bean Validation

Avec Zod, on décrit la forme attendue dans un schéma, séparé du type, dont on dérive ensuite le type avec `z.infer`. Bean Validation adopte l'approche inverse : on part du type, ici un record, et on pose les contraintes directement sur ses composants sous forme d'annotations. Voici un même DTO de création de commande dans les deux mondes.

```typescript
const ligneSchema = z.object({
  idProduit: z.number().int().positive(),
  quantite: z.number().int().min(1).max(99),
});

const creationCommandeSchema = z.object({
  idClient: z.number().int().positive(),
  lignes: z.array(ligneSchema).min(1).max(50),
  adresseLivraison: z.string().trim().min(5).max(200),
  codePostal: z.string().regex(/^[1-9]\d{3}$/),
  emailContact: z.string().email(),
  livraisonSouhaitee: z.string().date().optional(),
});
```

```java
public record LigneDemande(
        @NotNull @Positive Long idProduit,
        @NotNull @Min(1) @Max(99) Integer quantite) {}

public record CreationCommande(
        @NotNull @Positive Long idClient,
        @NotEmpty @Size(max = 50) List<@Valid LigneDemande> lignes,
        @NotBlank @Size(min = 5, max = 200) String adresseLivraison,
        @NotNull @Pattern(regexp = "[1-9]\\d{3}") String codePostal,
        @NotBlank @Email String emailContact,
        @FutureOrPresent LocalDate livraisonSouhaitee) {}
```

On reprend ici le DTO du chapitre 8 en remplaçant les types primitifs par des types objets. Comme l'a signalé le chapitre 9, un `int` absent du JSON vaut silencieusement 0, alors qu'un `Integer` absent vaut `null` et peut être refusé par `@NotNull`. Une différence de philosophie est à noter : dans Zod, tout champ est obligatoire sauf s'il est marqué `.optional()` ; dans Bean Validation, tout champ est facultatif, et la plupart des contraintes considèrent `null` comme valide. `@Size(min = 5)` sur une chaîne nulle ne signale rien : c'est le rôle de `@NotNull` ou `@NotBlank`. On combine donc presque toujours une contrainte de présence avec les contraintes de forme.

## Jakarta Bean Validation et Hibernate Validator

**Jakarta Bean Validation** est une spécification : elle définit les annotations standard du paquet `jakarta.validation.constraints`, l'interface `Validator` et le mécanisme d'extension. **Hibernate Validator** en est l'implémentation de référence, et c'est elle qu'on utilise en pratique ; malgré son nom, elle n'a aucun lien avec la base de données ou avec Hibernate ORM. Dans un projet Spring Boot, on ajoute le starter `spring-boot-starter-validation`, qui apporte Hibernate Validator et ce dont il a besoin. Il n'est pas inclus dans le starter web : sans lui, les annotations de contrainte compilent si l'API est présente par ailleurs, mais aucune validation ne s'exécute, ce qui est un piège classique.

```xml
<dependency>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-validation</artifactId>
</dependency>
```

L'auto-configuration crée alors un bean `Validator`, que Spring MVC utilise pour valider les arguments des contrôleurs, et qu'on peut aussi injecter pour valider un objet à la main.

## Les contraintes standard

Les contraintes les plus utiles se répartissent en quelques familles.

| Contrainte | Vérifie | Types usuels |
| --- | --- | --- |
| `@NotNull` | la valeur n'est pas nulle | tout type |
| `@NotEmpty` | non nulle et de taille au moins 1 | chaîne, collection, map, tableau |
| `@NotBlank` | non nulle et au moins un caractère non blanc | chaîne uniquement |
| `@Size(min, max)` | taille comprise dans l'intervalle | chaîne, collection, map, tableau |
| `@Min`, `@Max` | valeur entière minimale ou maximale | nombres entiers, `BigDecimal` |
| `@Positive`, `@PositiveOrZero` | strictement positif, ou positif ou nul | nombres |
| `@Digits(integer, fraction)` | nombre de chiffres avant et après la virgule | `BigDecimal`, nombres |
| `@Email` | forme d'une adresse de courriel | chaîne |
| `@Pattern(regexp)` | correspondance avec une expression régulière | chaîne |
| `@Past`, `@Future` et leurs variantes `OrPresent` | date dans le passé ou dans le futur | types `java.time` |

La distinction entre les trois contraintes de présence mérite d'être retenue. Pour la chaîne `"   "`, `@NotNull` et `@NotEmpty` sont satisfaites, `@NotBlank` ne l'est pas. Pour une liste vide, `@NotNull` est satisfaite, `@NotEmpty` ne l'est pas. On utilise donc `@NotBlank` pour les textes saisis, `@NotEmpty` pour les collections, et `@NotNull` pour les autres types. Pour un prix, `@NotNull @Positive @Digits(integer = 7, fraction = 2) BigDecimal prix` refuse un prix nul, négatif ou avec trois décimales. Enfin, `@Email` ne vérifie qu'une forme générale, assez permissive : seul l'envoi d'un courriel de confirmation prouve qu'une adresse existe.

Les contraintes d'expression régulière portent sur la chaîne entière : `@Pattern(regexp = "[1-9]\\d{3}")` exige exactement quatre chiffres, sans qu'il soit nécessaire d'ajouter `^` et `$`. L'antislash doit être doublé dans une chaîne Java.

## @Valid sur le corps et la validation en cascade

Poser des contraintes sur un record ne déclenche rien par soi-même. C'est l'annotation `@Valid`, placée sur le paramètre du contrôleur, qui demande à Spring MVC de valider l'objet après sa désérialisation.

```java
@PostMapping
public ResponseEntity<CommandeReponse> creer(@Valid @RequestBody CreationCommande demande) {
    CommandeReponse creee = service.creer(demande);
    URI emplacement = ServletUriComponentsBuilder.fromCurrentRequest()
            .path("/{id}")
            .buildAndExpand(creee.id())
            .toUri();
    return ResponseEntity.created(emplacement).body(creee);
}
```

Si une contrainte échoue, la méthode n'est jamais appelée : Spring lève une `MethodArgumentNotValidException`, qui contient la liste de toutes les erreurs, et non seulement la première, chacune avec le chemin du champ et un message. Le résultat par défaut est une réponse 400.

La validation ne descend pas automatiquement dans les objets imbriqués. Pour que chaque `LigneDemande` soit elle-même validée, il faut l'annoter `@Valid` : c'est la **validation en cascade**. Dans `List<@Valid LigneDemande> lignes`, l'annotation porte sur les éléments de la liste ; on rencontre aussi la forme `@Valid List<LigneDemande> lignes`, équivalente dans ce cas. Les erreurs des éléments sont alors rapportées avec leur indice, comme `lignes[1].quantite`, ce qui permet au front de placer le message sous le bon champ d'un `useFieldArray` de react-hook-form.

Voici une requête invalide et les erreurs qu'elle produit, telles qu'on peut les lire dans l'exception.

```
POST /api/commandes HTTP/1.1
Content-Type: application/json

{"idClient": 7, "lignes": [{"idProduit": 12, "quantite": 0}], "adresseLivraison": "  ", "codePostal": "75001", "emailContact": "pas-un-email"}
```

```
lignes[0].quantite : doit être supérieur ou égal à 1
adresseLivraison : ne doit pas être vide
codePostal : doit correspondre à "[1-9]\d{3}"
emailContact : doit être une adresse électronique syntaxiquement correcte
```

Par défaut, Spring Boot renvoie une réponse 400 générique qui ne détaille pas ces erreurs. Le chapitre 11 montre comment les transformer en une réponse `ProblemDetail` structurée, avec la liste des champs fautifs, que le front peut injecter dans son formulaire avec `setError`.

## Valider les paramètres de chemin et de requête

Les paramètres simples, `@PathVariable` et `@RequestParam`, peuvent aussi porter des contraintes. Deux mécanismes coexistent, selon l'âge du code.

Historiquement, il fallait annoter la classe du contrôleur avec `@Validated`. Spring enveloppe alors le contrôleur dans un proxy, sur le principe du chapitre 6, qui valide les paramètres de chaque appel et lève une `ConstraintViolationException` en cas d'échec. Cette exception n'étant pas propre au web, elle produit une erreur 500 tant qu'aucun gestionnaire ne la traduit en 400 : on la rencontre souvent dans du code existant.

Depuis Spring Framework 6.1, Spring MVC sait valider lui-même les paramètres de méthode de contrôleur dès qu'ils portent des annotations de contrainte, sans `@Validated` sur la classe. Une erreur se traduit par une `HandlerMethodValidationException` et une réponse 400. La documentation de Spring recommande alors de ne pas cumuler cette validation intégrée avec `@Validated` au niveau de la classe, pour éviter de valider deux fois.

```java
@RestController
@RequestMapping("/api/produits")
public class ControleurProduits {

    private final ServiceProduits service;

    public ControleurProduits(ServiceProduits service) {
        this.service = service;
    }

    @GetMapping("/{id}")
    public ProduitReponse detail(@PathVariable @Positive long id) {
        return service.detail(id);
    }

    @GetMapping("/recherche")
    public List<ProduitReponse> rechercher(@RequestParam @Size(min = 2, max = 50) String texte,
                                           @RequestParam(defaultValue = "20") @Max(100) int limite) {
        return service.rechercher(texte, limite);
    }
}
```

Un point de prudence : quand cette validation de méthode s'applique à une méthode qui reçoit aussi un `@Valid @RequestBody`, les erreurs du corps peuvent être signalées par une `HandlerMethodValidationException` plutôt que par une `MethodArgumentNotValidException`. Un gestionnaire d'erreurs global doit donc traiter les deux, ce que fait le chapitre 11. En cas de doute sur le comportement précis d'une version, un test avec `MockMvc` lève toute ambiguïté.

## Groupes de validation

Il arrive qu'un même DTO serve dans deux contextes avec des règles différentes, par exemple un identifiant interdit à la création mais obligatoire dans une autre opération. Les **groupes de validation** répondent à ce besoin : chaque contrainte peut indiquer les groupes auxquels elle appartient, sous forme d'interfaces vides, et l'appelant choisit les groupes à vérifier avec `@Validated(Creation.class)` sur le paramètre. Les contraintes sans groupe explicite appartiennent au groupe `Default`. Le mécanisme fonctionne, mais rend vite les DTO difficiles à lire. Avec des records, il est presque toujours plus clair de définir des DTO distincts par opération, comme l'a recommandé le chapitre 9, et de réserver les groupes aux rares cas où la duplication serait vraiment pénible.

## Une contrainte personnalisée : le numéro de TVA belge

Les contraintes standard ne connaissent pas les règles propres à un domaine. Un numéro de TVA belge, par exemple, s'écrit `BE` suivi de dix chiffres commençant par 0 ou 1, et ses deux derniers chiffres sont un code de contrôle : ils valent 97 moins le reste de la division des huit premiers par 97. Une contrainte personnalisée se compose de deux éléments. Le premier est l'annotation, qui suit une structure imposée par la spécification.

```java
@Documented
@Constraint(validatedBy = ValidateurNumeroTvaBelge.class)
@Target({ElementType.FIELD, ElementType.PARAMETER, ElementType.RECORD_COMPONENT, ElementType.TYPE_USE})
@Retention(RetentionPolicy.RUNTIME)
public @interface NumeroTvaBelge {

    String message() default "{validation.tva.belge}";

    Class<?>[] groups() default {};

    Class<? extends Payload>[] payload() default {};
}
```

Les trois attributs `message`, `groups` et `payload` sont obligatoires. Le second élément est le validateur, qui implémente `ConstraintValidator` pour l'annotation et le type validé.

```java
public class ValidateurNumeroTvaBelge implements ConstraintValidator<NumeroTvaBelge, String> {

    private static final Pattern FORMAT = Pattern.compile("BE[01]\\d{9}");

    @Override
    public boolean isValid(String valeur, ConstraintValidatorContext contexte) {
        if (valeur == null) {
            return true;
        }
        String normalise = valeur.replaceAll("[\\s.]", "").toUpperCase(Locale.ROOT);
        if (!FORMAT.matcher(normalise).matches()) {
            return false;
        }
        long base = Long.parseLong(normalise.substring(2, 10));
        int controle = Integer.parseInt(normalise.substring(10));
        return 97 - (base % 97) == controle;
    }
}
```

Le validateur renvoie `true` pour une valeur nulle : c'est la convention, qui laisse à `@NotNull` ou `@NotBlank` la responsabilité de la présence et rend la contrainte utilisable sur un champ facultatif. Dans Spring, les validateurs sont créés par une fabrique qui sait leur injecter des beans par constructeur, ce qui permet, si nécessaire, de consulter un service. On garde cependant les validateurs rapides et sans effet de bord : interroger un service distant dans une validation déplace une règle métier au mauvais endroit. La contrainte s'utilise ensuite comme une contrainte standard.

```java
public record CreationClientProfessionnel(
        @NotBlank @Size(max = 120) String raisonSociale,
        @NotBlank @NumeroTvaBelge String numeroTva,
        @NotBlank @Email String email) {}
```

## Validation inter-champs au niveau de la classe

Certaines règles portent sur plusieurs champs à la fois : la date de fin d'une promotion doit suivre sa date de début. Une contrainte de champ ne voit qu'une valeur ; il faut une **contrainte de classe**, posée sur le record lui-même.

```java
@Documented
@Constraint(validatedBy = ValidateurPeriode.class)
@Target(ElementType.TYPE)
@Retention(RetentionPolicy.RUNTIME)
public @interface PeriodeValide {

    String message() default "{validation.periode.fin-avant-debut}";

    Class<?>[] groups() default {};

    Class<? extends Payload>[] payload() default {};
}

public class ValidateurPeriode implements ConstraintValidator<PeriodeValide, CreationPromotion> {

    @Override
    public boolean isValid(CreationPromotion promotion, ConstraintValidatorContext contexte) {
        if (promotion == null || promotion.debut() == null || promotion.fin() == null) {
            return true;
        }
        if (promotion.fin().isAfter(promotion.debut())) {
            return true;
        }
        contexte.disableDefaultConstraintViolation();
        contexte.buildConstraintViolationWithTemplate(contexte.getDefaultConstraintMessageTemplate())
                .addPropertyNode("fin")
                .addConstraintViolation();
        return false;
    }
}

@PeriodeValide
public record CreationPromotion(
        @NotBlank String libelle,
        @NotNull @Positive @Max(90) Integer pourcentage,
        @NotNull LocalDate debut,
        @NotNull LocalDate fin) {}
```

Par défaut, une erreur de classe n'est rattachée à aucun champ, ce qui complique son affichage dans un formulaire. Les lignes qui suivent `disableDefaultConstraintViolation` rattachent l'erreur au champ `fin`, exactement comme le ferait la clé `path` d'un `superRefine` dans Zod.

## Messages et internationalisation

Chaque contrainte a un message par défaut, fourni par Hibernate Validator dans plusieurs langues, dont le français. Pour personnaliser un message, on indique soit un texte littéral, soit une clé entre accolades, résolue dans un fichier `ValidationMessages.properties` placé à la racine du classpath, dans `src/main/resources`. Les variantes par langue suivent la convention habituelle, avec un suffixe comme `ValidationMessages_fr.properties` ou `ValidationMessages_nl.properties`.

```
validation.tva.belge=Le numéro de TVA doit être au format BE0123456789 et avoir une clé de contrôle valide.
validation.periode.fin-avant-debut=La date de fin doit être postérieure à la date de début.
commande.lignes.taille=Une commande doit contenir entre {min} et {max} lignes.
```

Les messages peuvent reprendre les attributs de la contrainte, comme `{min}` et `{max}` pour `@Size(min = 1, max = 50, message = "{commande.lignes.taille}")`. Dans Spring MVC, la langue retenue est celle de la requête, déterminée par défaut à partir de l'en-tête `Accept-Language`, si bien qu'un client néerlandophone peut recevoir des messages en néerlandais. Une autre stratégie, fréquente dans les applications React internationalisées avec react-i18next, consiste à laisser le front traduire : le serveur renvoie le code de la contrainte et le champ, et le front choisit le texte dans ses propres fichiers de traduction. Les deux approches sont défendables ; l'important est de choisir et de s'y tenir, ce que la structure d'erreur du chapitre 11 permet.

## Validation d'entrée et règles métier

Bean Validation vérifie la **forme** des données qui entrent : présence, longueur, format, intervalle, cohérence entre champs d'un même objet. Ces vérifications ne dépendent que de la requête elle-même et peuvent être faites avant toute logique. Les **règles métier**, elles, dépendent de l'état du système : le produit est-il en stock ? le client est-il bloqué ? une commande expédiée peut-elle encore être annulée ? le code promotionnel est-il déjà utilisé ? Ces règles n'ont pas leur place dans des annotations sur un DTO. Elles appartiennent au service ou, mieux, au modèle du domaine, qui lève des exceptions métier explicites, traduites en 409 ou 422 par le gestionnaire d'erreurs. Le chapitre 22 montre comment un cœur métier protège ainsi ses propres invariants, indépendamment de HTTP.

La frontière n'est pas toujours nette, mais un critère simple aide : si la règle peut être vérifiée en regardant uniquement le JSON reçu, c'est de la validation d'entrée ; si elle nécessite une base de données, l'heure courante d'une manière significative ou un autre service, c'est une règle métier. Les deux niveaux se complètent : la validation d'entrée garantit au service des données bien formées, et le service n'a plus qu'à vérifier ce qui a du sens pour le métier.

<aside class="key-takeaways">

La validation côté client est un confort, celle du serveur une obligation, car toute requête peut être forgée. Jakarta Bean Validation, implémentée par Hibernate Validator et apportée par `spring-boot-starter-validation`, pose les contraintes sous forme d'annotations sur les composants des records, à l'inverse de Zod qui décrit un schéma séparé. La plupart des contraintes acceptent `null`, d'où l'usage combiné de `@NotNull`, `@NotBlank` pour les textes ou `@NotEmpty` pour les collections avec les contraintes de forme. `@Valid` sur un `@RequestBody` déclenche la validation et lève une `MethodArgumentNotValidException`, et `@Valid` sur un champ ou un élément de liste propage la validation aux objets imbriqués. Les paramètres simples sont validés par la validation de méthode intégrée depuis Spring 6.1, qui lève une `HandlerMethodValidationException`, ou dans du code plus ancien par `@Validated` sur la classe. Une contrainte personnalisée associe une annotation et un `ConstraintValidator`, au niveau d'un champ ou de la classe pour les règles inter-champs, et ses messages se traduisent dans `ValidationMessages.properties`. Les règles qui dépendent de l'état du système relèvent du domaine, pas des annotations.

</aside>
