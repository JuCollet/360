---
book: "spring-boot"
number: 12
title: "OpenAPI avec springdoc"
goal: "Documenter l'API et générer les types TypeScript du front à partir du contrat OpenAPI."
part: "Construire une API web"
---

Quand un développeur front-end commence à consommer une API, sa première question est souvent : « Où est le Swagger ? ». Derrière ce raccourci se trouve **OpenAPI**, un format standard qui décrit une API HTTP en JSON ou en YAML : ses chemins, ses méthodes, ses paramètres, les schémas de ses corps de requête et de réponse, ses codes d'erreur et sa sécurité. Swagger UI n'est qu'une page web qui affiche ce document et permet d'essayer les appels. Ce document a une valeur bien plus grande qu'une documentation : c'est un **contrat** entre le serveur et ses clients, à partir duquel on peut générer des types TypeScript, des clients complets et même des hooks TanStack Query. Ce chapitre montre comment Spring Boot produit ce contrat automatiquement avec springdoc-openapi, comment l'enrichir, comment choisir entre écrire le code ou le contrat en premier, puis comment l'exploiter côté front et le protéger contre les régressions.

## OpenAPI vu depuis le front

Un document OpenAPI 3 s'organise autour de quelques sections. `info` donne le titre et la version de l'API ; `servers` liste les URL de base ; `paths` décrit chaque opération, identifiée par une méthode et un chemin ; `components` regroupe les éléments réutilisables, notamment les `schemas` des objets échangés et les `securitySchemes`. Chaque opération peut porter un `operationId`, nom unique qui deviendra le nom de la fonction générée côté client.

```yaml
openapi: 3.1.0
info:
  title: API Boutique
  version: 1.4.0
paths:
  /api/commandes/{id}:
    get:
      tags: [Commandes]
      operationId: detailCommande
      parameters:
        - name: id
          in: path
          required: true
          schema: { type: integer, format: int64 }
      responses:
        "200":
          description: La commande
          content:
            application/json:
              schema: { $ref: "#/components/schemas/CommandeReponse" }
        "404":
          description: Commande introuvable
components:
  schemas:
    CommandeReponse:
      type: object
      required: [id, statut, total]
      properties:
        id: { type: integer, format: int64 }
        statut: { type: string, enum: [EN_ATTENTE, PAYEE, EXPEDIEE, LIVREE, ANNULEE] }
        total: { type: number }
```

Pour le front, ce document répond à toutes les questions habituelles : quels champs sont obligatoires, quelles valeurs prend un statut, quelles erreurs prévoir. Le nom « Swagger » désigne historiquement la version 2 de la spécification, rebaptisée OpenAPI lors de son passage à la fondation Linux ; il survit dans les outils Swagger UI et Swagger Editor.

## springdoc-openapi : un contrat généré depuis le code

Spring ne produit pas de document OpenAPI par lui-même. La bibliothèque de référence pour le faire est **springdoc-openapi**, un projet communautaire indépendant de l'équipe Spring. Elle s'ajoute avec un seul starter, qui inclut aussi Swagger UI.

```xml
<dependency>
    <groupId>org.springdoc</groupId>
    <artifactId>springdoc-openapi-starter-webmvc-ui</artifactId>
    <version>${springdoc.version}</version>
</dependency>
```

Sa version n'est pas gérée par Spring Boot : il faut la fixer soi-même, et elle doit correspondre à la version de Boot. La ligne majeure de springdoc suit celle de Spring Boot : la ligne 2.x accompagne Spring Boot 3, et une nouvelle ligne majeure accompagne Spring Boot 4. Avant toute montée de version, on consulte la matrice de compatibilité publiée dans la documentation du projet, car un mauvais appariement se traduit souvent par une erreur au démarrage ou par une page Swagger vide. Il existe aussi un starter sans interface, `springdoc-openapi-starter-webmvc-api`, qui ne publie que le document.

Au démarrage, springdoc parcourt les mappings enregistrés par Spring MVC, ceux que le chapitre 7 a montrés, et en déduit les opérations. Il analyse les types de paramètres et de retour des contrôleurs, introspecte les records DTO du chapitre 9 en tenant compte des annotations Jackson, et traduit les contraintes de validation du chapitre 10 : `@NotNull` rend un champ obligatoire, `@Size` et `@Min` deviennent des bornes du schéma. Deux URL sont alors disponibles :

- `/v3/api-docs` renvoie le document en JSON, et `/v3/api-docs.yaml` en YAML ;
- `/swagger-ui.html` redirige vers Swagger UI, servie sous `/swagger-ui/index.html`.

Selon la version de springdoc et sa configuration, le document produit suit OpenAPI 3.0 ou 3.1 ; les outils de génération côté front acceptent les deux, mais il vaut mieux connaître la version utilisée.

## Enrichir la spécification

Le document généré est correct mais pauvre : pas de description, des noms d'opérations dérivés des méthodes Java, et seulement les réponses de succès. Les annotations du paquet `io.swagger.v3.oas.annotations` permettent de le compléter.

```java
@RestController
@RequestMapping("/api/commandes")
@Tag(name = "Commandes", description = "Création et suivi des commandes")
public class ControleurCommandes {

    private final ServiceCommandes service;

    public ControleurCommandes(ServiceCommandes service) {
        this.service = service;
    }

    @Operation(operationId = "detailCommande", summary = "Détail d'une commande")
    @ApiResponse(responseCode = "200", description = "La commande")
    @ApiResponse(responseCode = "404", description = "Commande introuvable",
            content = @Content(mediaType = "application/problem+json",
                    schema = @Schema(implementation = ProblemDetail.class)))
    @GetMapping("/{id}")
    public ResponseEntity<CommandeReponse> detail(
            @Parameter(description = "Identifiant de la commande", example = "42") @PathVariable long id) {
        return ResponseEntity.of(service.trouver(id));
    }

    @Operation(operationId = "creerCommande", summary = "Passer une commande")
    @ApiResponse(responseCode = "201", description = "Commande créée")
    @ApiResponse(responseCode = "400", description = "Données invalides",
            content = @Content(mediaType = "application/problem+json",
                    schema = @Schema(implementation = ProblemDetail.class)))
    @PostMapping
    public ResponseEntity<CommandeReponse> creer(@Valid @RequestBody NouvelleCommandeDto saisie) {
        var commande = service.creer(saisie);
        return ResponseEntity.created(URI.create("/api/commandes/" + commande.id())).body(commande);
    }
}
```

`@Tag` regroupe les opérations dans Swagger UI et dans les clients générés ; `@Operation` fixe l'`operationId` et un résumé ; `@ApiResponse`, répétable, documente chaque code, y compris les erreurs `ProblemDetail` du chapitre 11 ; `@Parameter` décrit un paramètre. Sur les DTO, `@Schema` ajoute descriptions et exemples.

```java
@Schema(description = "Saisie d'une nouvelle commande")
public record NouvelleCommandeDto(
        @Schema(description = "Identifiant du client", example = "1287")
        @NotNull Long idClient,

        @Schema(description = "Lignes de la commande")
        @NotEmpty List<@Valid LigneDto> lignes,

        @Schema(description = "Code promotionnel", example = "PRINTEMPS10", nullable = true)
        String codePromo) {
}
```

Les informations générales se déclarent par un bean `OpenAPI`.

```java
@Configuration
public class ConfigurationOpenApi {

    @Bean
    public OpenAPI apiBoutique() {
        return new OpenAPI().info(new Info()
                .title("API Boutique")
                .version("1.4.0")
                .description("API des commandes, produits, clients et livraisons"));
    }
}
```

Ces annotations alourdissent les contrôleurs. Une règle pratique consiste à ne documenter que ce que l'introspection ne peut pas deviner : les codes d'erreur, les `operationId`, les exemples parlants. Fixer explicitement les `operationId` mérite une attention particulière : ils deviennent des noms de fonctions dans le code front, et renommer une méthode Java ne devrait pas casser la compilation d'une autre équipe.

## Sécurité et groupes

Pour que Swagger UI affiche un bouton « Authorize » et que les clients générés sachent qu'un jeton est attendu, on déclare un schéma de sécurité, ici un jeton porteur JWT comme celui du chapitre 25.

```java
@Configuration
@SecurityScheme(name = "jeton", type = SecuritySchemeType.HTTP, scheme = "bearer", bearerFormat = "JWT")
public class ConfigurationSecuriteOpenApi {
}
```

On applique ensuite ce schéma avec `@SecurityRequirement(name = "jeton")` sur un contrôleur ou une opération. Si Spring Security protège l'application, il faut aussi autoriser l'accès anonyme à `/v3/api-docs/**` et `/swagger-ui/**` dans les environnements où la documentation est publiée, sans quoi la page reste bloquée.

Une même application expose parfois plusieurs API : une API publique pour la boutique en ligne et une API d'administration pour le back-office. Les **groupes** produisent un document distinct pour chacune, sélectionnable dans Swagger UI et disponible sous `/v3/api-docs/{groupe}`.

```java
@Bean
public GroupedOpenApi apiPublique() {
    return GroupedOpenApi.builder()
            .group("publique")
            .pathsToMatch("/api/**")
            .pathsToExclude("/api/admin/**")
            .build();
}

@Bean
public GroupedOpenApi apiAdministration() {
    return GroupedOpenApi.builder()
            .group("administration")
            .pathsToMatch("/api/admin/**")
            .build();
}
```

Chaque équipe front génère alors son client à partir du seul groupe qui la concerne.

## Code-first ou contract-first

L'approche décrite jusqu'ici est dite **code-first** : on écrit les contrôleurs et le contrat en découle. Elle est simple, le contrat ne peut pas diverger du code, et elle convient bien quand une seule équipe maîtrise le serveur et le front. Son défaut est que le contrat arrive tard, une fois le code écrit, et qu'un changement anodin côté Java (renommer un champ de record, changer un type) modifie le contrat sans que personne ne s'en aperçoive.

L'approche **contract-first** inverse l'ordre : on écrit d'abord le document OpenAPI, on le relit avec les équipes clientes, puis on génère le code. Côté serveur, OpenAPI Generator dispose d'un générateur Spring qui produit des interfaces de contrôleur annotées et les DTO ; le développeur implémente ces interfaces.

```java
@RestController
public class ControleurCommandes implements CommandesApi {

    private final ServiceCommandes service;

    public ControleurCommandes(ServiceCommandes service) {
        this.service = service;
    }

    @Override
    public ResponseEntity<CommandeReponse> detailCommande(Long id) {
        return ResponseEntity.of(service.trouver(id).map(CommandeMapper::versDto));
    }
}
```

Le front peut commencer à travailler dès que le contrat est validé, avec un serveur simulé. En contrepartie, le code généré impose ses conventions, demande une configuration de build plus lourde, et sa prise en charge des nouvelles versions de Spring arrive parfois avec un décalage, qu'il faut vérifier avant une migration vers Spring Boot 4. En pratique, beaucoup d'équipes restent en code-first, mais traitent le document généré comme un artefact versionné et vérifié, ce qui apporte l'essentiel des garanties.

## Générer les types et le client TypeScript

Côté front, plusieurs outils transforment le document en code.

| Outil | Ce qu'il génère | Usage typique |
| --- | --- | --- |
| openapi-typescript | des types TypeScript seulement | avec le client léger openapi-fetch ou un fetch maison |
| orval | des fonctions d'appel et des hooks TanStack Query | projets React qui veulent des hooks prêts à l'emploi |
| OpenAPI Generator | des clients complets pour de nombreux langages | équipes multi-langages, générateur typescript-fetch ou typescript-axios |

Avec openapi-typescript, on génère un fichier de types puis on l'utilise avec un client typé.

```shell
npx openapi-typescript http://localhost:8080/v3/api-docs -o src/api/schema.d.ts
```

```typescript
import createClient from "openapi-fetch";
import { useQuery } from "@tanstack/react-query";
import type { paths, components } from "./schema";

export type CommandeReponse = components["schemas"]["CommandeReponse"];

const api = createClient<paths>({ baseUrl: "/" });

export function useCommande(id: number) {
  return useQuery({
    queryKey: ["commandes", id],
    queryFn: async () => {
      const { data, error } = await api.GET("/api/commandes/{id}", {
        params: { path: { id } },
      });
      if (error) throw error;
      return data;
    },
  });
}
```

Le chemin, les paramètres et le type de `data` sont vérifiés par le compilateur : si le serveur renomme `total` en `montantTotal`, le front ne compile plus, au lieu d'afficher `undefined` en production. orval va plus loin et génère directement un hook `useDetailCommande` à partir de l'`operationId`, d'où l'importance de fixer celui-ci.

Pour l'intégration au build, deux options existent. On peut générer depuis un serveur local en développement, mais la CI ne dispose pas toujours d'une application démarrée. Il est plus robuste de publier le document comme artefact : un test d'intégration côté Spring récupère `/v3/api-docs` et l'écrit dans un fichier `openapi.json` commité, ou le plugin Maven de springdoc le produit pendant le build. Le projet front génère ensuite ses types à partir de ce fichier, dans un script `npm run generate:api` lancé avant la compilation.

## Protéger le contrat et désactiver Swagger UI en production

Un contrat qui change sans prévenir casse les clients déjà déployés, sujet du chapitre 13. Pour s'en prémunir, on compare en CI le document de la branche avec celui de la branche principale. Des outils comme oasdiff ou openapi-diff détectent les **changements cassants** : champ de réponse supprimé, champ de requête devenu obligatoire, type modifié, valeur d'énumération retirée.

```shell
oasdiff breaking openapi-main.json openapi.json --fail-on ERR
```

La commande échoue si un changement cassant apparaît, ce qui oblige à en discuter avant la fusion. Les ajouts compatibles, comme un nouveau champ optionnel ou une nouvelle opération, passent sans bruit.

Enfin, Swagger UI et le document exposent la surface complète de l'API. Sur une API interne, ce n'est pas un problème, mais sur une API publique, on préfère souvent les désactiver en production, par exemple dans un profil, comme le chapitre 5 l'a expliqué.

```yaml
# application-prod.yaml
springdoc:
  api-docs:
    enabled: false
  swagger-ui:
    enabled: false
```

Désactiver la documentation n'est pas une mesure de sécurité en soi : une API doit rester protégée par l'authentification et les autorisations, documentées ou non.

<aside class="key-takeaways">

OpenAPI décrit une API HTTP dans un document JSON ou YAML qui sert de contrat entre le serveur et ses clients, et Swagger UI n'en est qu'une visualisation interactive. springdoc-openapi génère ce document depuis les mappings Spring MVC, les DTO et leurs contraintes de validation, et l'expose sous `/v3/api-docs` et `/swagger-ui.html` ; sa ligne majeure doit correspondre à celle de Spring Boot, ce que l'on vérifie dans sa matrice de compatibilité. Les annotations `@Tag`, `@Operation`, `@ApiResponse`, `@Parameter` et `@Schema` complètent ce que l'introspection ne peut deviner, en particulier les `operationId` et les réponses d'erreur, et `@SecurityScheme` déclare le jeton porteur. L'approche code-first est simple et toujours alignée sur le code ; l'approche contract-first permet de valider le contrat avant d'écrire le code, au prix d'une génération plus lourde. Côté front, openapi-typescript, orval ou OpenAPI Generator transforment le contrat en types, en clients et en hooks TanStack Query, ce qui fait échouer la compilation au lieu de l'exécution. Un diff de spécification en CI bloque les changements cassants, et on désactive la documentation en production quand l'API est publique.

</aside>
