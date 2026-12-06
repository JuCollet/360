---
book: "spring-boot"
number: 13
title: "Versionnement d'API et CORS"
goal: "Utiliser le versionnement d'API natif de Spring Framework 7 et configurer CORS correctement."
part: "Construire une API web"
---

Une application front déployée sur un serveur statique semble toujours à jour : à chaque déploiement, les utilisateurs reçoivent la nouvelle version au prochain chargement. La réalité est moins nette. Un onglet resté ouvert depuis la veille exécute l'ancien bundle ; une application mobile publiée dans les magasins reste installée pendant des mois chez certains utilisateurs ; un partenaire qui consomme l'API la met à jour à son propre rythme. Le serveur, lui, n'existe qu'en une version à la fois. Faire évoluer une API sans casser ces clients est l'objet du **versionnement**. Ce chapitre traite aussi d'un autre sujet qui se manifeste dans le navigateur dès que le front et l'API ne sont pas servis depuis la même origine : **CORS**. Les deux ont un point commun : ce sont des contrats entre le serveur et des clients qu'il ne contrôle pas, et c'est le serveur qui en fixe les règles.

## Changements compatibles et changements cassants

Avant de versionner, on cherche à ne pas en avoir besoin. Beaucoup d'évolutions sont **compatibles** : un client existant continue de fonctionner sans modification. Ajouter une opération, ajouter un champ dans une réponse, ajouter un paramètre optionnel ou accepter une nouvelle valeur en entrée en font partie, à condition que les clients ignorent les champs inconnus, ce que font JavaScript par nature et Jackson avec la configuration par défaut de Spring Boot, comme le chapitre 9 l'a montré.

D'autres sont **cassantes** : supprimer ou renommer un champ, changer son type (un identifiant numérique devenu chaîne), rendre obligatoire un champ de requête, ajouter une valeur d'énumération qu'un client traite avec un `switch` exhaustif, modifier le sens d'un code de statut ou d'un champ. Pour ces changements, on dispose de deux stratégies : les étaler dans le temps (ajouter le nouveau champ, laisser les clients migrer, retirer l'ancien) ou publier une **nouvelle version** de l'opération qui coexiste avec l'ancienne. Le diff de contrat en CI présenté au chapitre 12 sert précisément à détecter les changements cassants avant qu'ils ne partent en production.

## Où porter la version : quatre stratégies

Il n'existe pas de norme pour indiquer la version demandée par un client. Quatre conventions dominent.

| Stratégie | Exemple | Avantages | Inconvénients |
| --- | --- | --- | --- |
| segment de chemin | `GET /api/v2/commandes` | visible, facile à tester, simple à router et à mettre en cache | l'URL d'une ressource change avec la version |
| en-tête de requête | `API-Version: 2` | URL stables, version découplée de la ressource | invisible dans un lien, oublié facilement, cache à configurer avec `Vary` |
| paramètre de requête | `GET /api/commandes?version=2` | simple à essayer dans un navigateur | mélange la version aux filtres, rarement apprécié |
| type de média | `Accept: application/vnd.boutique+json;version=2` | conforme à l'esprit de la négociation de contenu HTTP | verbeux, peu familier, outillage moins direct |

Le segment de chemin reste le choix le plus répandu pour les API publiques, parce qu'il est lisible et ne demande rien de particulier aux clients ni aux proxys. L'en-tête est apprécié des équipes qui considèrent qu'une commande reste la même ressource quelle que soit la représentation demandée. Dans tous les cas, on versionne le moins souvent possible et avec un numéro majeur simple ; une API qui change de version à chaque sprint devient vite impossible à maintenir.

## L'approche manuelle de Spring Boot 3

Jusqu'à Spring Framework 6, et donc avec Spring Boot 3, Spring ne connaissait pas la notion de version : on la simulait avec les outils de mapping du chapitre 8. Pour un versionnement par chemin, on préfixe les contrôleurs.

```java
@RestController
@RequestMapping("/api/v1/commandes")
public class ControleurCommandesV1 {

    private final ServiceCommandes service;

    public ControleurCommandesV1(ServiceCommandes service) {
        this.service = service;
    }

    @GetMapping("/{id}")
    public ResponseEntity<CommandeReponseV1> detail(@PathVariable long id) {
        return ResponseEntity.of(service.trouver(id).map(CommandeReponseV1::depuis));
    }
}

@RestController
@RequestMapping("/api/v2/commandes")
public class ControleurCommandesV2 {

    private final ServiceCommandes service;

    public ControleurCommandesV2(ServiceCommandes service) {
        this.service = service;
    }

    @GetMapping("/{id}")
    public ResponseEntity<CommandeReponseV2> detail(@PathVariable long id) {
        return ResponseEntity.of(service.trouver(id).map(CommandeReponseV2::depuis));
    }
}
```

Pour un versionnement par en-tête, on utilisait l'attribut `headers` du mapping, par exemple `@GetMapping(path = "/{id}", headers = "API-Version=2")`. Cela fonctionne, mais chaque équipe réinvente ses règles : que faire si la version est absente, comment refuser une version inconnue, comment signaler une dépréciation. Le point important reste valable dans toutes les versions : seule la couche web est dupliquée. Les deux contrôleurs appellent le même service et ne diffèrent que par leurs DTO, ce qui confirme l'intérêt de séparer DTO et modèle métier.

## Le versionnement intégré de Spring Framework 7

Spring Framework 7, donc Spring Boot 4, intègre le versionnement d'API dans Spring MVC et WebFlux. On commence par choisir une stratégie de résolution dans la configuration MVC.

```java
@Configuration
public class ConfigurationWeb implements WebMvcConfigurer {

    @Override
    public void configureApiVersioning(ApiVersionConfigurer configurer) {
        configurer
                .useRequestHeader("API-Version")
                .addSupportedVersions("1.0", "2.0")
                .setDefaultVersion("1.0")
                .setVersionRequired(false);
    }
}
```

`ApiVersionConfigurer` propose aussi `useQueryParam`, `useMediaTypeParameter` et `usePathSegment`, qui reçoit l'index du segment portant la version ; dans ce dernier cas, le segment doit être une variable d'URI des mappings, comme `/api/{version}/commandes`. Spring Boot 4 permet aussi de régler la stratégie par des propriétés de configuration ; on se reportera à sa documentation pour leurs noms exacts.

Les annotations de mapping reçoivent ensuite un attribut `version`.

```java
@RestController
@RequestMapping("/api/commandes")
public class ControleurCommandes {

    private final ServiceCommandes service;

    public ControleurCommandes(ServiceCommandes service) {
        this.service = service;
    }

    @GetMapping(path = "/{id}", version = "1.0")
    public ResponseEntity<CommandeReponseV1> detailV1(@PathVariable long id) {
        return ResponseEntity.of(service.trouver(id).map(CommandeReponseV1::depuis));
    }

    @GetMapping(path = "/{id}", version = "2.0+")
    public ResponseEntity<CommandeReponseV2> detail(@PathVariable long id) {
        return ResponseEntity.of(service.trouver(id).map(CommandeReponseV2::depuis));
    }

    @GetMapping
    public List<CommandeResumeDto> lister() {
        return service.lister().stream().map(CommandeResumeDto::depuis).toList();
    }
}
```

Une version fixe comme `"1.0"` ne correspond qu'à elle-même ; une version de base comme `"2.0+"` correspond à cette version et aux versions supportées supérieures ; un mapping sans version correspond à toutes les versions, mais cède la place à un mapping plus précis. Quand plusieurs méthodes conviennent, Spring retient la plus haute version inférieure ou égale à celle demandée. Ainsi, le jour où l'on ajoute une version `3.0` pour une seule opération, les autres opérations marquées `"2.0+"` continuent de répondre en 3.0 sans être dupliquées. Par défaut, les versions sont analysées comme des versions sémantiques (majeure, mineure, correctif).

Les cas d'erreur sont pris en charge : une version non supportée provoque une `InvalidApiVersionException` traduite en 400, et une version absente alors qu'elle est obligatoire une `MissingApiVersionException`, également en 400. Avec le gestionnaire du chapitre 11, ces erreurs arrivent au client sous forme de `ProblemDetail`. Côté client, `RestClient`, présenté au chapitre 14, sait insérer la version dans chaque requête.

## Déprécier et retirer une version

Une version ne vit pas éternellement, et sa fin se prépare. Une politique raisonnable annonce la dépréciation, laisse un délai connu à l'avance (souvent plusieurs mois pour une application mobile), mesure l'usage restant grâce aux métriques, puis retire la version. Deux en-têtes HTTP normalisés aident les clients à le savoir : `Deprecation` (RFC 9745) indique qu'une ressource est dépréciée, avec une date, et `Sunset` (RFC 8594) annonce la date à laquelle elle cessera de répondre. Un en-tête `Link` peut pointer vers la documentation de migration.

Spring Framework 7 fournit `StandardApiVersionDeprecationHandler`, qui ajoute ces en-têtes aux réponses des versions dépréciées.

```java
@Override
public void configureApiVersioning(ApiVersionConfigurer configurer) {
    var deprecation = new StandardApiVersionDeprecationHandler();
    deprecation.configureVersion("1.0")
            .setDeprecationDate(ZonedDateTime.parse("2027-01-01T00:00:00Z"))
            .setSunsetDate(ZonedDateTime.parse("2027-07-01T00:00:00Z"))
            .setDeprecationLink(URI.create("https://docs.boutique.exemple/migration-v2"));

    configurer
            .useRequestHeader("API-Version")
            .addSupportedVersions("1.0", "2.0")
            .setDeprecationHandler(deprecation);
}
```

Côté front, un intercepteur de client HTTP peut détecter ces en-têtes et remonter un avertissement dans la console ou dans l'outil de suivi d'erreurs, pour que l'équipe migre avant la date butoir.

## CORS vu depuis le navigateur

Le navigateur applique la **politique de même origine** : un script chargé depuis une origine ne peut pas lire les réponses d'une autre origine. Une **origine** est le triplet schéma, hôte et port : `http://localhost:5173` et `http://localhost:8080` sont deux origines différentes, tout comme `https://boutique.exemple` et `https://api.boutique.exemple`. **CORS** (Cross-Origin Resource Sharing) est le mécanisme par lequel le **serveur** autorise explicitement certaines origines à lire ses réponses.

Le navigateur distingue deux cas. Une **requête simple** (GET, HEAD ou POST, sans en-tête personnalisé, avec un type de contenu limité à quelques valeurs de formulaire ou texte) est envoyée directement, avec un en-tête `Origin` ; le navigateur ne laisse le script lire la réponse que si elle contient un `Access-Control-Allow-Origin` qui correspond. Toute autre requête, comme un POST en JSON, un PUT, un DELETE ou une requête avec un en-tête `Authorization`, est précédée d'une **requête préliminaire** (preflight) en méthode OPTIONS.

```
OPTIONS /api/commandes HTTP/1.1
Origin: https://boutique.exemple
Access-Control-Request-Method: POST
Access-Control-Request-Headers: content-type, authorization

HTTP/1.1 200 OK
Access-Control-Allow-Origin: https://boutique.exemple
Access-Control-Allow-Methods: GET,POST,PUT,DELETE
Access-Control-Allow-Headers: content-type, authorization
Access-Control-Allow-Credentials: true
Access-Control-Max-Age: 3600
Vary: Origin
```

Si la réponse préliminaire n'autorise pas l'origine, la méthode ou les en-têtes, la vraie requête n'est jamais envoyée, et la console affiche l'erreur CORS bien connue. `Access-Control-Max-Age` permet au navigateur de mémoriser cette autorisation. `Access-Control-Expose-Headers` liste les en-têtes de réponse que le script peut lire en plus des en-têtes de base, par exemple `Location` ou `Deprecation`. Enfin, pour que les cookies ou l'authentification HTTP soient envoyés (`credentials: "include"` avec fetch, `withCredentials` avec axios), le serveur doit répondre `Access-Control-Allow-Credentials: true` et nommer l'origine exacte : le joker `*` est alors interdit.

Ce mécanisme protège l'utilisateur, pas le serveur : un outil comme curl ignore CORS. C'est pourquoi aucun réglage côté front ne peut contourner une erreur CORS en production ; seul le serveur décide, ce que le mode `no-cors` de fetch ne change pas, puisqu'il rend la réponse illisible.

## Configurer CORS dans Spring

Spring offre trois niveaux de configuration. Le plus local est l'annotation `@CrossOrigin`, sur un contrôleur ou une méthode.

```java
@RestController
@RequestMapping("/api/produits")
@CrossOrigin(origins = "https://boutique.exemple", maxAge = 3600)
public class ControleurProduits {
    // ...
}
```

Elle est pratique pour un cas isolé, mais disperse la politique. On préfère une configuration globale dans un `WebMvcConfigurer`, alimentée par la configuration du chapitre 5 pour varier selon l'environnement.

```java
@Configuration
public class ConfigurationCors implements WebMvcConfigurer {

    private final List<String> originesAutorisees;

    public ConfigurationCors(@Value("${boutique.cors.origines}") List<String> originesAutorisees) {
        this.originesAutorisees = originesAutorisees;
    }

    @Override
    public void addCorsMappings(CorsRegistry registry) {
        registry.addMapping("/api/**")
                .allowedOrigins(originesAutorisees.toArray(String[]::new))
                .allowedMethods("GET", "POST", "PUT", "PATCH", "DELETE")
                .allowedHeaders("Content-Type", "Authorization", "API-Version")
                .exposedHeaders("Location", "Deprecation", "Sunset")
                .allowCredentials(true)
                .maxAge(3600);
    }
}
```

```yaml
boutique:
  cors:
    origines:
      - https://boutique.exemple
      - https://admin.boutique.exemple
```

Quand Spring Security est présent, cette configuration ne suffit plus : la chaîne de filtres de sécurité intercepte la requête OPTIONS avant Spring MVC et la rejette faute d'authentification, puisque le navigateur n'envoie jamais de jeton dans une requête préliminaire. Il faut alors activer CORS dans la sécurité avec `http.cors(Customizer.withDefaults())` et fournir un bean `CorsConfigurationSource`, que le filtre CORS de Spring Security applique avant l'authentification. Le chapitre 26 détaille cette configuration.

## Erreurs fréquentes et alternative sans CORS

Quelques erreurs reviennent souvent. Combiner `allowedOrigins("*")` et `allowCredentials(true)` est refusé par Spring, qui lève une exception, car le navigateur rejetterait de toute façon la réponse ; si l'on a besoin de motifs, `allowedOriginPatterns("https://*.boutique.exemple")` renvoie l'origine exacte qui correspond. Oublier un en-tête personnalisé comme `API-Version` dans `allowedHeaders` fait échouer la requête préliminaire. Oublier `exposedHeaders` rend un en-tête de réponse invisible pour le script, alors qu'il apparaît bien dans l'onglet réseau. Enfin, une erreur 500 ou 401 renvoyée sans en-têtes CORS apparaît dans la console comme une erreur CORS : il faut regarder la réponse dans l'onglet réseau avant de modifier la configuration.

La meilleure configuration CORS reste souvent de ne pas en avoir besoin. En développement, le serveur de Vite peut relayer les appels à l'API : le navigateur ne voit qu'une origine.

```typescript
// vite.config.ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": { target: "http://localhost:8080", changeOrigin: true },
    },
  },
});
```

En production, un reverse proxy comme Nginx, un équilibreur de charge ou un CDN sert le front et relaie `/api` vers le service Spring sous le même domaine. Il n'y a alors plus de requête cross-origin, plus de requête préliminaire, donc une latence moindre, et les cookies de session fonctionnent sans réglage particulier. CORS reste nécessaire quand l'API est réellement consommée par d'autres origines : un back-office sur un autre domaine, des partenaires ou des widgets intégrés.

<aside class="key-takeaways">

On versionne une API parce que ses clients, onglets ouverts, applications mobiles ou partenaires, se mettent à jour à des rythmes différents ; on évite d'abord les changements cassants en privilégiant les ajouts compatibles. La version peut se porter dans le chemin, un en-tête, un paramètre ou le type de média, le chemin étant le plus courant et l'en-tête le plus découplé. Avec Spring Boot 3, on versionne à la main par préfixe de chemin ou attribut `headers` ; Spring Framework 7 intègre le versionnement : stratégie choisie dans `configureApiVersioning`, attribut `version` sur les mappings avec versions fixes ou de base comme `"2.0+"`, erreurs 400 pour une version invalide ou manquante, et en-têtes `Deprecation` et `Sunset` pour annoncer la fin d'une version. CORS est une règle du navigateur : le serveur autorise des origines par les en-têtes `Access-Control-*`, éventuellement après une requête préliminaire OPTIONS, et aucun réglage côté front ne peut s'y substituer. Dans Spring, on préfère une configuration globale par `addCorsMappings`, ou par `CorsConfigurationSource` avec Spring Security, en évitant le joker avec les credentials. Un proxy de développement Vite et un reverse proxy en production servent front et API sous la même origine et rendent CORS inutile.

</aside>
