---
book: "spring-boot"
number: 8
title: "Controllers REST"
goal: "Écrire des endpoints REST : mappings, paramètres, body et ResponseEntity."
part: "Construire une API web"
---

Une application React qui gère des commandes parle à son API à travers quelques gestes bien connus : une `useQuery` pour la liste paginée, une autre pour le détail, des `useMutation` pour créer, modifier ou supprimer, avec à chaque fois un statut HTTP à interpréter et un cache à invalider. Ce chapitre se place de l'autre côté du fil et écrit l'API qui répond à ces appels. Le chapitre 7 a montré comment le `DispatcherServlet` trouve une méthode de contrôleur et résout ses arguments ; il s'agit maintenant d'écrire ces méthodes. On construit un CRUD complet de commandes pour une boutique en ligne : déclaration du contrôleur, correspondance des routes, lecture des paramètres et du corps, choix des types de retour et des codes HTTP, pagination, et répartition du travail entre contrôleur et service. Chaque endpoint est mis en regard de l'appel TanStack Query qui le consomme.

## @RestController et le préfixe de classe

Un contrôleur REST est une classe annotée `@RestController`. Cette annotation combine deux choses : `@Controller`, un stéréotype qui en fait un bean détecté par le scan et examiné par Spring MVC, et `@ResponseBody`, qui indique que la valeur renvoyée par chaque méthode doit être écrite dans le corps de la réponse par un `HttpMessageConverter`, et non interprétée comme un nom de vue HTML. Dans une API, on utilise donc toujours `@RestController`.

L'annotation `@RequestMapping` posée sur la classe définit un préfixe commun à toutes ses routes, et les annotations de méthode `@GetMapping`, `@PostMapping`, `@PutMapping`, `@PatchMapping` et `@DeleteMapping` complètent ce chemin pour une méthode HTTP donnée. Ce sont des raccourcis de `@RequestMapping(method = RequestMethod.GET)` et de ses variantes. Voici le squelette du contrôleur, qui reçoit son service par injection par constructeur comme tout bean.

```java
@RestController
@RequestMapping("/api/commandes")
public class ControleurCommandes {

    private final ServiceCommandes service;

    public ControleurCommandes(ServiceCommandes service) {
        this.service = service;
    }

    // les endpoints suivent
}
```

L'équivalent avec les route handlers de Next.js serait un fichier `app/api/commandes/route.ts` exportant `GET` et `POST`, et un fichier `app/api/commandes/[id]/route.ts` exportant `GET`, `PUT`, `PATCH` et `DELETE`. Spring regroupe tout dans une classe et exprime l'arborescence par des annotations.

## Les données échangées

Le contrôleur n'échange pas d'entités de base de données mais des objets dédiés au contrat d'API, des **DTO**, écrits comme des records. Le chapitre 9 explique en détail pourquoi ; on se contente ici de les déclarer.

```java
public enum StatutCommande { EN_ATTENTE, PAYEE, EXPEDIEE, LIVREE, ANNULEE }

public record LigneDemande(long idProduit, int quantite) {}

public record CreationCommande(long idClient, List<LigneDemande> lignes, String adresseLivraison) {}

public record MiseAJourCommande(List<LigneDemande> lignes, String adresseLivraison) {}

public record ChangementStatut(StatutCommande statut) {}

public record CommandeReponse(long id, long idClient, StatutCommande statut,
                              List<LigneDemande> lignes, BigDecimal total, Instant creeeLe) {}
```

Le service expose les opérations métier ; le contrôleur ne fait que traduire HTTP vers ces appels.

```java
public interface ServiceCommandes {
    Page<CommandeReponse> lister(Optional<StatutCommande> statut, Pageable pageable);
    Optional<CommandeReponse> trouver(long id);
    CommandeReponse creer(CreationCommande demande);
    CommandeReponse remplacer(long id, MiseAJourCommande demande);
    CommandeReponse changerStatut(long id, StatutCommande statut);
    void supprimer(long id);
    List<CommandeReponse> rechercher(String client, int limite, Optional<LocalDate> depuis,
                                     String langue, String boutique);
    void joindre(long id, String nomFichier, String typeContenu, InputStream contenu) throws IOException;
}
```

## Lire la requête : chemin, paramètres, corps, en-têtes, cookies

Chaque morceau de la requête HTTP correspond à une annotation de paramètre.

- `@PathVariable` lit un segment variable du chemin, déclaré entre accolades dans le motif : `/{id}`. Spring retrouve le nom du paramètre Java grâce à l'option `-parameters` du compilateur, que la configuration de build de Spring Boot active ; sans elle, on écrit `@PathVariable("id")`.
- `@RequestParam` lit un paramètre de la chaîne de requête, comme `?statut=PAYEE`. Il est obligatoire par défaut : son absence produit un 400. On le rend facultatif avec `required = false`, en lui donnant une valeur par défaut avec `defaultValue` (ce qui le rend aussi facultatif), ou en le déclarant de type `Optional`.
- `@RequestBody` désérialise le corps JSON dans un objet, à l'aide de Jackson.
- `@RequestHeader` lit un en-tête, `@CookieValue` un cookie, avec les mêmes options `required` et `defaultValue`.

La conversion de type est automatique : un `long`, un `LocalDate` au format ISO ou une valeur d'énumération comme `PAYEE` sont convertis depuis le texte de la requête, et une valeur invalide produit un 400. Pour comparer avec Express, `@PathVariable` correspond à `req.params`, `@RequestParam` à `req.query`, `@RequestBody` à `req.body`, `@RequestHeader` à `req.header()` et `@CookieValue` à `req.cookies`, mais déjà typés et convertis.

```java
@GetMapping("/recherche")
public List<CommandeReponse> rechercher(
        @RequestParam String client,
        @RequestParam(defaultValue = "10") int limite,
        @RequestParam Optional<LocalDate> depuis,
        @RequestHeader(name = "Accept-Language", required = false) String langue,
        @CookieValue(name = "boutique", required = false) String boutique) {
    return service.rechercher(client, limite, depuis, langue, boutique);
}
```

Une requête `GET /api/commandes/recherche?client=dupont&depuis=2026-01-01` remplit `client`, prend 10 pour `limite`, et un `Optional` non vide pour `depuis`.

## Types de retour, ResponseEntity et codes HTTP

Une méthode peut renvoyer directement un objet : Spring l'écrit en JSON avec le statut 200. C'est la forme la plus simple, suffisante pour la plupart des lectures. Quand il faut choisir le statut ou ajouter des en-têtes, on renvoie un **`ResponseEntity`**, qui représente la réponse complète. Ses méthodes de fabrique couvrent les cas courants : `ResponseEntity.ok(corps)`, `ResponseEntity.created(uri).body(corps)`, `ResponseEntity.noContent().build()`, `ResponseEntity.notFound().build()`, ou `ResponseEntity.status(HttpStatus.ACCEPTED)` pour un statut quelconque. Pour un statut fixe sans en-tête particulier, l'annotation `@ResponseStatus` sur la méthode est plus concise.

Choisir le bon code n'est pas un détail : le client s'en sert pour décider de sa logique, et TanStack Query, par l'intermédiaire de la fonction de requête, transforme généralement tout statut hors de la plage 2xx en erreur.

| Opération | Succès | Erreurs fréquentes |
| --- | --- | --- |
| `GET` d'une collection | 200 avec une liste ou une page, éventuellement vide | 400 si un paramètre est invalide |
| `GET` d'une ressource | 200 avec la ressource | 404 si elle n'existe pas |
| `POST` de création | 201 avec l'en-tête `Location` et la ressource créée | 400 si le corps est invalide, 409 en cas de conflit |
| `PUT` de remplacement | 200 avec la ressource, ou 204 sans corps | 400, 404, 409 |
| `PATCH` de modification partielle | 200 avec la ressource | 400, 404, 409 si la transition est interdite |
| `DELETE` | 204 sans corps | 404, ou 204 si l'on considère la suppression comme idempotente |

Les codes 401 et 403 relèvent de la sécurité, et 500 signale une erreur imprévue côté serveur, jamais une erreur du client. Le chapitre 11 montre comment produire ces erreurs proprement à partir d'exceptions.

## Le CRUD des commandes

Voici le contrôleur complet. Il est volontairement **mince** : chaque méthode lit la requête, appelle le service, et choisit la forme de la réponse.

```java
@RestController
@RequestMapping("/api/commandes")
public class ControleurCommandes {

    private final ServiceCommandes service;

    public ControleurCommandes(ServiceCommandes service) {
        this.service = service;
    }

    @GetMapping
    public PageReponse<CommandeReponse> lister(
            @RequestParam Optional<StatutCommande> statut,
            @PageableDefault(size = 20, sort = "creeeLe", direction = Sort.Direction.DESC) Pageable pageable) {
        return PageReponse.de(service.lister(statut, pageable));
    }

    @GetMapping("/{id}")
    public ResponseEntity<CommandeReponse> detail(@PathVariable long id) {
        return ResponseEntity.of(service.trouver(id));
    }

    @PostMapping
    public ResponseEntity<CommandeReponse> creer(@RequestBody CreationCommande demande) {
        CommandeReponse creee = service.creer(demande);
        URI emplacement = ServletUriComponentsBuilder.fromCurrentRequest()
                .path("/{id}")
                .buildAndExpand(creee.id())
                .toUri();
        return ResponseEntity.created(emplacement).body(creee);
    }

    @PutMapping("/{id}")
    public CommandeReponse remplacer(@PathVariable long id, @RequestBody MiseAJourCommande demande) {
        return service.remplacer(id, demande);
    }

    @PatchMapping("/{id}/statut")
    public CommandeReponse changerStatut(@PathVariable long id, @RequestBody ChangementStatut changement) {
        return service.changerStatut(id, changement.statut());
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void supprimer(@PathVariable long id) {
        service.supprimer(id);
    }
}
```

Quelques points méritent attention. `ResponseEntity.of` transforme un `Optional` vide en 404 et un `Optional` rempli en 200 ; c'est pratique pour une lecture, et le chapitre 11 montre l'alternative plus générale, une exception métier traduite en 404. Pour la création, `ServletUriComponentsBuilder.fromCurrentRequest()` part de l'URL de la requête en cours, y compris le schéma, l'hôte et le port, et y ajoute l'identifiant : la réponse porte l'en-tête `Location: http://localhost:8080/api/commandes/42`. Derrière un proxy inverse, il faut configurer la prise en compte des en-têtes `Forwarded` pour que l'URL soit celle vue par le client, ce que le chapitre 34 aborde. Le `PATCH` vise ici une sous-ressource, le statut, ce qui évite d'avoir à interpréter un document de modification partielle générique. Enfin, les corps reçus ne sont pas encore validés : le chapitre 10 ajoute `@Valid` et des contraintes sur les records.

Voici l'échange vu depuis le client pour une création :

```
POST /api/commandes HTTP/1.1
Content-Type: application/json

{"idClient": 7, "lignes": [{"idProduit": 12, "quantite": 2}], "adresseLivraison": "Rue Haute 5, 1000 Bruxelles"}

HTTP/1.1 201 Created
Location: http://localhost:8080/api/commandes/42
Content-Type: application/json

{"id": 42, "idClient": 7, "statut": "EN_ATTENTE", "lignes": [{"idProduit": 12, "quantite": 2}], "total": 59.80, "creeeLe": "2026-03-01T10:00:00Z"}
```

## Pagination : Pageable et Page

Renvoyer toutes les commandes d'une boutique en une seule réponse n'est pas envisageable. Spring Data fournit deux types que Spring MVC sait exploiter. Un paramètre de type **`Pageable`** est construit automatiquement à partir des paramètres de requête `page` (numéroté à partir de 0), `size` et `sort`, par exemple `?page=2&size=20&sort=creeeLe,desc`. L'annotation `@PageableDefault` fixe les valeurs en l'absence de paramètres, et une taille maximale, réglable avec la propriété `spring.data.web.pageable.max-page-size`, protège le serveur contre un `size=1000000`. Le service renvoie une **`Page`**, qui contient les éléments de la page et les informations de pagination : numéro, taille, nombre total d'éléments et de pages. Le chapitre 18 montre comment un dépôt Spring Data produit directement une `Page` à partir d'une requête SQL paginée.

Sérialiser l'objet `Page` tel quel est déconseillé : sa forme JSON dépend de l'implémentation interne, et les versions récentes de Spring Data émettent d'ailleurs un avertissement à ce sujet et proposent un mode de sérialisation stable. La solution la plus explicite consiste à définir son propre format de réponse paginée, qui devient une partie documentée du contrat d'API.

```java
public record PageReponse<T>(List<T> contenu, int page, int taille, long totalElements, int totalPages) {

    public static <T> PageReponse<T> de(Page<T> page) {
        return new PageReponse<>(page.getContent(), page.getNumber(), page.getSize(),
                page.getTotalElements(), page.getTotalPages());
    }
}
```

```json
{
  "contenu": [{"id": 42, "idClient": 7, "statut": "PAYEE", "lignes": [], "total": 59.80, "creeeLe": "2026-03-01T10:00:00Z"}],
  "page": 0,
  "taille": 20,
  "totalElements": 134,
  "totalPages": 7
}
```

Côté client, cette forme se consomme naturellement avec une clé de requête qui inclut la page et les filtres.

```typescript
const { data } = useQuery({
  queryKey: ["commandes", { page, statut }],
  queryFn: async () => {
    const params = new URLSearchParams({ page: String(page), size: "20", sort: "creeeLe,desc" });
    if (statut) params.set("statut", statut);
    const reponse = await fetch(`/api/commandes?${params}`);
    if (!reponse.ok) throw new Error(`Erreur ${reponse.status}`);
    return (await reponse.json()) as PageReponse<CommandeReponse>;
  },
  placeholderData: keepPreviousData,
});
```

## Le point de vue du client : queries et mutations

Le découpage du contrôleur suit exactement celui du code client. Les `GET` alimentent des queries, mises en cache par clé ; les `POST`, `PUT`, `PATCH` et `DELETE` sont des mutations, après lesquelles on met à jour ou invalide le cache.

```typescript
const queryClient = useQueryClient();

const creerCommande = useMutation({
  mutationFn: async (demande: CreationCommande) => {
    const reponse = await fetch("/api/commandes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(demande),
    });
    if (reponse.status !== 201) throw new Error(`Erreur ${reponse.status}`);
    return (await reponse.json()) as CommandeReponse;
  },
  onSuccess: (creee) => {
    queryClient.setQueryData(["commande", creee.id], creee);
    queryClient.invalidateQueries({ queryKey: ["commandes"] });
  },
});
```

Ce code montre pourquoi les choix côté serveur comptent. Parce que le `POST` renvoie la ressource créée, le client peut garnir le cache du détail sans nouvel appel. Parce que le `PATCH` du statut renvoie la commande à jour, `setQueryData` suffit là aussi. Un `DELETE` qui répond 204 sans corps impose de ne pas appeler `reponse.json()`, qui échouerait sur un corps vide. Un contrat d'API cohérent, avec les bons statuts et des corps prévisibles, rend le code client plus simple.

## Un contrôleur mince qui délègue

Toute la logique est dans le service : calculer le total à partir des prix, vérifier que le client existe, refuser l'annulation d'une commande expédiée. Le contrôleur ne contient aucune règle métier, aucun accès à la base, aucune transaction. Cette séparation a plusieurs bénéfices : le service est testable sans HTTP, il peut être appelé depuis un autre point d'entrée (un message, une tâche planifiée), et le contrôleur reste un simple adaptateur entre le protocole HTTP et l'application. Dans l'architecture ports et adapters, c'est exactement son rôle : un adapter entrant, qui appelle un port exposé par le cœur métier, comme le développera le chapitre 22.

Cette minceur facilite aussi les tests. Un test de contrôleur avec `MockMvc`, apporté par le starter `spring-boot-starter-webmvc-test`, démarre uniquement la couche web, remplace le service par un double, envoie de fausses requêtes HTTP et vérifie statuts, en-têtes et JSON. Le chapitre 32 détaille cette technique.

## Recevoir un fichier

Un formulaire qui envoie un fichier utilise le type de contenu `multipart/form-data`. Spring le représente par l'interface `MultipartFile`, qu'on reçoit avec `@RequestParam` ou `@RequestPart`.

```java
@PostMapping(path = "/{id}/pieces-jointes", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
public ResponseEntity<Void> joindre(@PathVariable long id,
                                    @RequestParam("fichier") MultipartFile fichier) throws IOException {
    if (fichier.isEmpty()) {
        return ResponseEntity.badRequest().build();
    }
    service.joindre(id, fichier.getOriginalFilename(), fichier.getContentType(), fichier.getInputStream());
    return ResponseEntity.noContent().build();
}
```

Côté client, on envoie un `FormData` sans fixer soi-même l'en-tête `Content-Type`, que le navigateur complète avec la frontière entre les parties. La taille est limitée par défaut, à 1 Mo par fichier et 10 Mo par requête ; les propriétés `spring.servlet.multipart.max-file-size` et `spring.servlet.multipart.max-request-size` ajustent ces seuils. Le nom et le type de fichier fournis par le client ne sont pas fiables : on ne s'en sert jamais tels quels pour construire un chemin sur le disque.

<aside class="key-takeaways">

Un contrôleur REST est une classe `@RestController`, soit `@Controller` et `@ResponseBody` réunis, dont le `@RequestMapping` de classe fixe le préfixe et dont les annotations `@GetMapping`, `@PostMapping`, `@PutMapping`, `@PatchMapping` et `@DeleteMapping` déclarent les routes. Les paramètres annotés `@PathVariable`, `@RequestParam`, `@RequestBody`, `@RequestHeader` et `@CookieValue` lisent chaque partie de la requête, déjà converties au bon type. Une méthode renvoie un objet pour un 200 simple, un `ResponseEntity` pour maîtriser le statut et les en-têtes, comme un 201 avec `Location` construit par `ServletUriComponentsBuilder`, ou utilise `@ResponseStatus` pour un statut fixe comme 204. La pagination repose sur `Pageable` en entrée et `Page` en sortie, de préférence convertie dans un format de réponse paginé propre au contrat. Le contrôleur reste mince et délègue au service, ce qui le rend facile à tester et en fait un simple adapter HTTP. Des statuts justes et des corps prévisibles simplifient directement les queries et mutations du client.

</aside>
