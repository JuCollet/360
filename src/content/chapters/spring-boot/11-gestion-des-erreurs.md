---
book: "spring-boot"
number: 11
title: "Gestion des erreurs"
goal: "Centraliser les erreurs avec @ControllerAdvice et renvoyer des ProblemDetail (RFC 9457) exploitables par le front."
part: "Construire une API web"
---

Côté front-end, la gestion des erreurs d'API se résume souvent à un réflexe : si `response.ok` est faux, on lève une erreur, TanStack Query la range dans `error`, et l'interface affiche un toast « Une erreur est survenue ». Ce réflexe atteint vite ses limites. Un formulaire de commande veut savoir quel champ est invalide pour l'afficher sous la bonne saisie ; un écran de détail veut distinguer « cette commande n'existe pas » de « le serveur est en panne » ; un bouton « Annuler la commande » veut afficher la raison métier d'un refus. Tout cela dépend du serveur : il doit choisir le bon code HTTP et renvoyer un corps d'erreur structuré, toujours le même. Ce chapitre part de ce que le client attend, décrit le comportement par défaut de Spring Boot, puis présente les outils qui permettent de transformer une exception Java en réponse HTTP propre : `@ResponseStatus`, `ResponseStatusException`, `@ExceptionHandler` et `@RestControllerAdvice`, jusqu'au format standard `ProblemDetail`.

## Ce que le front attend d'une erreur d'API

Un client front-end a besoin de trois informations pour réagir correctement. D'abord le **code de statut**, qui décide de la stratégie : un 401 déclenche une redirection vers la connexion, un 404 affiche une page « introuvable », un 400 ou un 422 reste sur le formulaire, un 5xx autorise une nouvelle tentative. Ensuite un **identifiant stable de l'erreur**, utilisable comme clé de traduction avec react-i18next, plutôt qu'un message en anglais destiné aux développeurs. Enfin, pour les erreurs de saisie, la **liste des champs** en cause avec leur message, que react-hook-form sait afficher.

```typescript
export type Probleme = {
  type?: string;
  title?: string;
  status: number;
  detail?: string;
  instance?: string;
  code?: string;
  erreurs?: { champ: string; message: string }[];
};

export class ErreurApi extends Error {
  constructor(public readonly probleme: Probleme) {
    super(probleme.title ?? `HTTP ${probleme.status}`);
  }
}

export async function appelerApi<T>(url: string, init?: RequestInit): Promise<T> {
  const reponse = await fetch(url, init);
  if (!reponse.ok) {
    const estProbleme = reponse.headers.get("content-type")?.includes("application/problem+json");
    const probleme: Probleme = estProbleme
      ? await reponse.json()
      : { status: reponse.status, title: reponse.statusText };
    throw new ErreurApi(probleme);
  }
  return reponse.json() as Promise<T>;
}
```

Ce client suppose que toutes les erreurs du serveur ont la même forme. Tout l'objet de ce chapitre est de garantir cette promesse côté Spring, quelle que soit l'origine de l'erreur : exception métier, validation, URL inconnue ou bogue.

## Le comportement par défaut de Spring Boot

Sans aucune configuration, une exception non gérée dans un contrôleur ne fait pas planter l'application. Le chapitre 7 a montré que le `DispatcherServlet` confie les exceptions à une chaîne de `HandlerExceptionResolver`. Si aucun ne la traite, l'exception remonte jusqu'au conteneur de servlets, qui redirige en interne la requête vers le chemin `/error`. Spring Boot y enregistre le `BasicErrorController`, qui produit une page HTML « Whitelabel Error Page » pour un navigateur et une réponse JSON pour un client qui demande du JSON.

```json
{
  "timestamp": "2026-03-01T10:15:30.123+00:00",
  "status": 500,
  "error": "Internal Server Error",
  "path": "/api/commandes/42"
}
```

Ce format est pauvre mais prudent. La trace d'appels n'est pas incluse par défaut, et le message de l'exception ne l'est plus depuis Spring Boot 2.3. Les propriétés `server.error.include-message`, `server.error.include-stacktrace` et `server.error.include-binding-errors` permettent de les ajouter ; on ne les active jamais en production, car une trace d'appels révèle les noms de classes, les versions de bibliothèques, parfois une requête SQL, autant d'indices pour un attaquant. Le chemin du contrôleur d'erreur se règle avec `server.error.path`, et on peut remplacer le contenu par un bean `ErrorAttributes` personnalisé. En pratique, dans une API REST, on préfère traiter les exceptions plus tôt, dans Spring MVC, pour ne jamais atteindre ce filet de sécurité.

## Associer un statut à une exception : @ResponseStatus et ResponseStatusException

La forme la plus simple consiste à annoter une exception métier avec le statut HTTP qu'elle représente.

```java
@ResponseStatus(HttpStatus.NOT_FOUND)
public class CommandeIntrouvableException extends RuntimeException {

    public CommandeIntrouvableException(long id) {
        super("Commande " + id + " introuvable");
    }
}
```

Quand cette exception traverse un contrôleur, le `ResponseStatusExceptionResolver` lit l'annotation et répond 404. C'est pratique, mais l'exception porte désormais une notion HTTP, ce qui pose problème si elle appartient au domaine, comme on le verra plus loin. Le corps de la réponse reste par ailleurs celui de `/error`.

`ResponseStatusException` fait la même chose sans créer de classe : on la lève directement dans le contrôleur.

```java
@GetMapping("/{id}")
public CommandeReponse detail(@PathVariable long id) {
    return service.trouver(id)
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Commande introuvable"));
}
```

C'est acceptable pour un cas isolé dans un contrôleur, mais multiplier ces lignes disperse la politique d'erreur dans toute l'application. Pour une API cohérente, on centralise.

## @ExceptionHandler et @RestControllerAdvice

Une méthode annotée `@ExceptionHandler` traite les exceptions d'un type donné levées par les méthodes du contrôleur où elle est déclarée. Elle reçoit l'exception en paramètre et renvoie une réponse comme n'importe quelle méthode de contrôleur.

```java
@RestController
@RequestMapping("/api/commandes")
public class ControleurCommandes {

    // ... méthodes de mapping

    @ExceptionHandler(CommandeIntrouvableException.class)
    public ResponseEntity<String> introuvable(CommandeIntrouvableException ex) {
        return ResponseEntity.status(HttpStatus.NOT_FOUND).body(ex.getMessage());
    }
}
```

Ce gestionnaire local ne vaut que pour ce contrôleur. Pour une politique commune, on déplace ces méthodes dans une classe annotée `@RestControllerAdvice`, qui combine `@ControllerAdvice` et `@ResponseBody` : ses gestionnaires s'appliquent à tous les contrôleurs, et leur valeur de retour est sérialisée en JSON. On peut restreindre sa portée avec `basePackages` ou `assignableTypes`. Un gestionnaire local reste prioritaire sur un gestionnaire global, et parmi plusieurs gestionnaires, Spring choisit celui dont le type d'exception est le plus proche de l'exception levée.

En coulisses, c'est l'`ExceptionHandlerExceptionResolver`, premier de la chaîne, qui cherche un `@ExceptionHandler` adapté ; viennent ensuite le `ResponseStatusExceptionResolver`, qui lit `@ResponseStatus` et `ResponseStatusException`, puis le `DefaultHandlerExceptionResolver`, qui traduit les exceptions standard de Spring MVC (méthode non supportée en 405, type de contenu non supporté en 415, paramètre manquant en 400). L'analogie front-end est celle d'un Error Boundary React placé haut dans l'arbre : il attrape ce que les composants n'ont pas géré et affiche un rendu commun.

## ProblemDetail : le format standard RFC 9457

Plutôt que d'inventer un format d'erreur, on peut adopter celui de la **RFC 9457**, « Problem Details for HTTP APIs », qui remplace la RFC 7807 en reprenant le même format. Une réponse d'erreur porte le type de contenu `application/problem+json` et des membres normalisés.

| Membre | Rôle |
| --- | --- |
| `type` | URI qui identifie la catégorie de problème, `about:blank` par défaut |
| `title` | résumé court et stable du type de problème |
| `status` | code HTTP, répété dans le corps |
| `detail` | explication propre à cette occurrence |
| `instance` | URI de l'occurrence, souvent le chemin de la requête |

On peut y ajouter librement des **propriétés d'extension**, comme un code d'erreur métier ou la liste des champs invalides. Spring représente ce format par la classe `ProblemDetail`, que Jackson sérialise en mettant les extensions au premier niveau du JSON, et par l'interface `ErrorResponse`, implémentée par `ResponseStatusException`, `ErrorResponseException` et toutes les exceptions de Spring MVC.

Spring Boot n'utilise pas ce format par défaut pour les exceptions de Spring MVC : on l'active avec une propriété, introduite avec Boot 3.

```yaml
spring:
  mvc:
    problemdetails:
      enabled: true
```

Cette propriété enregistre un `@ControllerAdvice` fourni par Boot, qui hérite de `ResponseEntityExceptionHandler`. Cette classe de base du framework contient un gestionnaire pour chaque exception standard de Spring MVC et produit un `ProblemDetail`. On peut aussi, et c'est le plus courant, écrire soi-même un `@RestControllerAdvice` qui en hérite : on bénéficie des réponses standard et on redéfinit les méthodes à personnaliser. L'auto-configuration de Boot s'efface alors, puisqu'elle ne s'applique qu'en l'absence d'un bean de ce type. Le texte des `title` et `detail` peut aussi être externalisé dans un `MessageSource`, ce qui permet de les traduire.

## Les erreurs de validation, champ par champ

Le chapitre 10 a montré que `@Valid` sur un corps de requête lève une `MethodArgumentNotValidException` quand une contrainte n'est pas respectée. Par défaut, `ResponseEntityExceptionHandler` la traduit en 400 avec un `detail` générique, sans la liste des champs. Pour un formulaire React, on la redéfinit afin d'ajouter une extension `erreurs`.

```java
@Override
protected ResponseEntity<Object> handleMethodArgumentNotValid(
        MethodArgumentNotValidException ex, HttpHeaders headers,
        HttpStatusCode status, WebRequest request) {

    var probleme = ProblemDetail.forStatusAndDetail(status, "Certains champs sont invalides.");
    probleme.setType(URI.create("https://api.boutique.exemple/problemes/validation"));
    probleme.setTitle("Données invalides");
    probleme.setProperty("code", "VALIDATION");
    probleme.setProperty("erreurs", ex.getBindingResult().getFieldErrors().stream()
            .map(e -> new ErreurChamp(e.getField(), e.getDefaultMessage()))
            .toList());
    return handleExceptionInternal(ex, probleme, headers, status, request);
}

public record ErreurChamp(String champ, String message) {}
```

Côté front, les noms de champs du DTO correspondent à ceux du formulaire, et l'affichage devient mécanique.

```typescript
const mutation = useMutation({
  mutationFn: (saisie: CreationCommande) =>
    appelerApi<CommandeReponse>("/api/commandes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(saisie),
    }),
  onError: (erreur) => {
    if (erreur instanceof ErreurApi && erreur.probleme.erreurs) {
      erreur.probleme.erreurs.forEach(({ champ, message }) =>
        setError(champ as keyof CreationCommande, { type: "server", message }),
      );
    } else {
      toast.error(t("erreurs.inattendue"));
    }
  },
});
```

La validation des paramètres de méthode, introduite dans Spring Framework 6.1 et décrite au chapitre 10, lève une autre exception, `HandlerMethodValidationException`, qui dispose de sa propre méthode à redéfinir dans `ResponseEntityExceptionHandler` ; une API soignée la traite de la même manière.

## Exceptions du domaine et codes HTTP

Le cœur métier ne devrait pas savoir qu'il est exposé en HTTP : le même service peut être appelé par un consommateur de messages ou une tâche planifiée. Ses exceptions expriment donc des situations métier, sans `@ResponseStatus`, et c'est l'adapter web, ici le `@RestControllerAdvice`, qui les traduit en codes HTTP. C'est exactement la séparation de l'architecture ports et adapters que détaillera le chapitre 22. Une petite hiérarchie suffit.

```java
public abstract sealed class ExceptionMetier extends RuntimeException
        permits RessourceIntrouvableException, ConflitException, RegleMetierException {

    private final String code;

    protected ExceptionMetier(String code, String message) {
        super(message);
        this.code = code;
    }

    public String code() {
        return code;
    }
}

public final class RessourceIntrouvableException extends ExceptionMetier {
    public RessourceIntrouvableException(String ressource, Object id) {
        super(ressource.toUpperCase() + "_INTROUVABLE", ressource + " " + id + " introuvable");
    }
}

public final class ConflitException extends ExceptionMetier {
    public ConflitException(String code, String message) {
        super(code, message);
    }
}

public final class RegleMetierException extends ExceptionMetier {
    public RegleMetierException(String code, String message) {
        super(code, message);
    }
}
```

Le choix des codes suit des conventions largement partagées.

| Situation | Code | Exemple dans la boutique |
| --- | --- | --- |
| requête mal formée ou champs invalides | 400 Bad Request | quantité négative, JSON illisible |
| ressource absente | 404 Not Found | commande 42 inexistante |
| conflit avec l'état actuel | 409 Conflict | adresse électronique déjà utilisée, version modifiée entre-temps |
| requête valide mais refusée par une règle métier | 422 Unprocessable Content | annuler une commande déjà expédiée |
| erreur imprévue | 500 Internal Server Error | bogue, base de données injoignable |

La frontière entre 400 et 422 fait débat : certaines équipes renvoient 400 pour toute erreur du client. L'important est de choisir une convention, de la documenter, comme le montrera le chapitre 12, et de s'y tenir.

## Journaliser une fois, corréler, ne rien laisser fuir

Une erreur doit être journalisée **une seule fois**, à l'endroit où elle est traitée, et non à chaque couche qu'elle traverse : sinon la même trace apparaît trois fois dans les journaux. Le gestionnaire global est cet endroit. Les erreurs du client (4xx) méritent au plus un niveau `WARN` sans trace ; les 500 un niveau `ERROR` avec la trace complète. Pour relier une erreur affichée à l'utilisateur à sa trace dans les journaux, on utilise un **identifiant de corrélation**, placé dans le MDC de la bibliothèque de journalisation, comme l'a expliqué le livre consacré à Java dans son chapitre 25 : un filtre le lit dans un en-tête entrant ou le génère, et chaque ligne de journal le reprend. Le gestionnaire le renvoie dans le `ProblemDetail`, et le front peut l'afficher (« Référence de l'erreur : … ») pour faciliter le support. Le chapitre 33 montrera que Micrometer Tracing fournit cet identifiant automatiquement.

La réponse d'un 500 reste générique : jamais de message d'exception brut, de nom de classe ou de requête SQL. Voici un gestionnaire complet qui rassemble ces principes.

```java
@RestControllerAdvice
public class GestionnaireErreursApi extends ResponseEntityExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GestionnaireErreursApi.class);
    private static final String BASE_TYPE = "https://api.boutique.exemple/problemes/";

    @ExceptionHandler(RessourceIntrouvableException.class)
    public ProblemDetail introuvable(RessourceIntrouvableException ex, HttpServletRequest requete) {
        return probleme(HttpStatus.NOT_FOUND, "Ressource introuvable", ex, requete);
    }

    @ExceptionHandler(ConflitException.class)
    public ProblemDetail conflit(ConflitException ex, HttpServletRequest requete) {
        return probleme(HttpStatus.CONFLICT, "Conflit", ex, requete);
    }

    @ExceptionHandler(RegleMetierException.class)
    public ProblemDetail regleMetier(RegleMetierException ex, HttpServletRequest requete) {
        return probleme(HttpStatus.UNPROCESSABLE_CONTENT, "Opération refusée", ex, requete);
    }

    @ExceptionHandler(Exception.class)
    public ProblemDetail inattendue(Exception ex, HttpServletRequest requete) {
        log.error("Erreur inattendue sur {} {}", requete.getMethod(), requete.getRequestURI(), ex);
        var probleme = ProblemDetail.forStatusAndDetail(HttpStatus.INTERNAL_SERVER_ERROR,
                "Une erreur inattendue est survenue.");
        probleme.setTitle("Erreur interne");
        probleme.setInstance(URI.create(requete.getRequestURI()));
        probleme.setProperty("correlationId", MDC.get("correlationId"));
        return probleme;
    }

    @Override
    protected ResponseEntity<Object> handleMethodArgumentNotValid(
            MethodArgumentNotValidException ex, HttpHeaders headers,
            HttpStatusCode status, WebRequest request) {
        var probleme = ProblemDetail.forStatusAndDetail(status, "Certains champs sont invalides.");
        probleme.setType(URI.create(BASE_TYPE + "validation"));
        probleme.setTitle("Données invalides");
        probleme.setProperty("code", "VALIDATION");
        probleme.setProperty("erreurs", ex.getBindingResult().getFieldErrors().stream()
                .map(e -> new ErreurChamp(e.getField(), e.getDefaultMessage()))
                .toList());
        return handleExceptionInternal(ex, probleme, headers, status, request);
    }

    private ProblemDetail probleme(HttpStatus statut, String titre, ExceptionMetier ex, HttpServletRequest requete) {
        log.warn("{} sur {} : {}", ex.code(), requete.getRequestURI(), ex.getMessage());
        var probleme = ProblemDetail.forStatusAndDetail(statut, ex.getMessage());
        probleme.setType(URI.create(BASE_TYPE + ex.code().toLowerCase()));
        probleme.setTitle(titre);
        probleme.setInstance(URI.create(requete.getRequestURI()));
        probleme.setProperty("code", ex.code());
        probleme.setProperty("correlationId", MDC.get("correlationId"));
        return probleme;
    }
}
```

Un gestionnaire qui renvoie un `ProblemDetail` voit son statut appliqué à la réponse et son type de contenu fixé à `application/problem+json`. La constante `UNPROCESSABLE_CONTENT` reprend le nom actuel du code 422 ; elle a été ajoutée par Spring Framework 7, qui déprécie l'ancienne constante `UNPROCESSABLE_ENTITY`, seule disponible avec Spring Boot 3. Le gestionnaire de `Exception` attrape tout le reste ; il faut veiller à ce qu'il n'avale pas les exceptions de Spring Security, qui ont leur propre traitement, comme le montrera le chapitre 24. Voici la réponse obtenue pour une annulation refusée.

```
HTTP/1.1 422 Unprocessable Content
Content-Type: application/problem+json

{
  "type": "https://api.boutique.exemple/problemes/commande_deja_expediee",
  "title": "Opération refusée",
  "status": 422,
  "detail": "La commande 42 est déjà expédiée et ne peut plus être annulée.",
  "instance": "/api/commandes/42/annulation",
  "code": "COMMANDE_DEJA_EXPEDIEE",
  "correlationId": "7f3c9a2e5b1d4c08"
}
```

Le front traduit `code` avec react-i18next, affiche `detail` à défaut de traduction, et garde `correlationId` pour le support.

<aside class="key-takeaways">

Un client front-end a besoin d'un code HTTP fiable, d'un identifiant d'erreur stable et, pour les formulaires, de la liste des champs invalides, toujours dans le même format. Par défaut, Spring Boot renvoie les exceptions non gérées vers `/error` et le `BasicErrorController`, qui produit un JSON minimal sans message ni trace, et il faut le laisser ainsi en production. `@ResponseStatus` et `ResponseStatusException` associent rapidement un statut à une erreur, mais la bonne pratique est de centraliser la politique dans un `@RestControllerAdvice` dont les méthodes `@ExceptionHandler` traduisent les exceptions. Le format `ProblemDetail` de la RFC 9457 (`type`, `title`, `status`, `detail`, `instance` et des extensions) s'active par propriété ou en héritant de `ResponseEntityExceptionHandler`, qu'on étend pour exposer les erreurs de validation champ par champ. Les exceptions du domaine restent indépendantes du HTTP et l'adapter web les convertit en 404, 409 ou 422. On journalise une seule fois, avec un identifiant de corrélation renvoyé au client, et un 500 ne laisse fuir aucun détail interne.

</aside>
