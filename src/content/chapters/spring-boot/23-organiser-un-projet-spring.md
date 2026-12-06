---
book: "spring-boot"
number: 23
title: "Organiser un projet Spring"
goal: "Choisir entre un rangement par couche et par fonctionnalité, découper une application en modules Maven ou Gradle, et vérifier les frontières avec Spring Modulith."
part: "Architecture"
---

Le chapitre 22 a organisé un cas d'utilisation, « passer une commande », en ports et adapters. Une boutique réelle en compte des dizaines, répartis entre plusieurs domaines : catalogue, commandes, paiements, livraisons, clients. La question n'est plus seulement de séparer le métier de la technique, mais de ranger ces domaines pour que l'application reste lisible et modifiable quand elle grandit, et que plusieurs équipes puissent y travailler sans se marcher dessus. Côté front, la question est familière : dossiers `components`, `hooks` et `services` à la racine, ou un dossier par fonctionnalité ; une application unique ou un monorepo avec plusieurs paquets. Ce chapitre compare le rangement par couche et par fonctionnalité, montre comment les combiner avec l'hexagone, présente le monolithe modulaire, le découpage en modules Maven ou Gradle, puis Spring Modulith, qui vérifie et documente les frontières d'un monolithe. Il se termine par la question des microservices, du code partagé et de la configuration.

## Ranger par couche ou par fonctionnalité

Le rangement **par couche** crée un paquet par type technique : `controller`, `service`, `repository`, `dto`, `entity`. C'est le schéma des tutoriels, facile à comprendre au début. Mais une fonctionnalité se retrouve dispersée dans cinq paquets, et toutes les classes doivent être `public`, puisque le contrôleur du paquet `controller` appelle le service d'un autre paquet. Rien n'empêche alors le contrôleur des livraisons d'appeler directement le repository des commandes.

Le rangement **par fonctionnalité** crée un paquet par domaine : `commande`, `catalogue`, `livraison`. Tout ce qui concerne les commandes y vit ensemble. Le livre consacré à Java a montré au chapitre 4 l'intérêt de la visibilité **package-private**, celle qu'on obtient sans modificateur : dans un paquet par fonctionnalité, seules les classes réellement destinées aux autres fonctionnalités sont `public`, et le reste est inaccessible de l'extérieur. Le compilateur devient le gardien de la frontière.

```
com.boutique
├── BoutiqueApplication.java
├── commande
│   ├── CommandeService.java          public : point d'entrée pour les autres
│   ├── CommandeController.java       package-private
│   ├── CommandeJpa.java              package-private
│   └── CommandeJpaRepository.java    package-private
├── catalogue
│   ├── CatalogueService.java
│   └── ...
└── livraison
    └── ...
```

Spring s'accommode parfaitement de classes package-private : l'analyse du classpath du chapitre 2 les trouve, et l'injection par constructeur fonctionne sans qu'elles soient publiques. Le rangement par fonctionnalité est aujourd'hui le choix recommandé pour une application d'une certaine taille, et c'est celui qu'adopte Spring Modulith.

## Combiner fonctionnalités et hexagone

Les deux approches se combinent : on découpe d'abord par fonctionnalité, puis on applique l'hexagone **à l'intérieur** de chacune. Chaque fonctionnalité possède alors son domaine, ses ports et ses adapters.

```
com.boutique
├── BoutiqueApplication.java
├── commande
│   ├── PasserCommandeUseCase.java
│   ├── CommandePayee.java
│   ├── domain
│   ├── application
│   │   ├── port
│   │   └── service
│   └── adapter
│       ├── in
│       └── out
├── catalogue
│   ├── CatalogueApi.java
│   └── ...
└── livraison
    └── ...
```

Une difficulté apparaît. En Java, un sous-paquet est un paquet distinct : `com.boutique.commande.adapter.out` n'a aucun accès privilégié à `com.boutique.commande.application`. Dès qu'on crée des sous-paquets, les classes qui se parlent d'un sous-paquet à l'autre doivent redevenir `public`, et la protection du compilateur disparaît. Deux remèdes existent : vérifier les frontières par des tests, avec ArchUnit comme au chapitre 22 ou avec Spring Modulith ci-dessous, ou les faire garantir par le build en découpant en modules Maven ou Gradle. Le système de modules de Java, avec son fichier `module-info.java`, offre en théorie une troisième voie, mais il est rarement utilisé dans les applications Spring Boot.

Une fonctionnalité a besoin d'une autre ? La commande a besoin des prix du catalogue. Dans l'esprit de l'hexagone, la commande déclare un port sortant, `CataloguePort`, dans ses propres termes, et un petit adapter l'implémente en appelant l'API publique du module catalogue, ici `CatalogueApi`. Les deux domaines restent découplés : le modèle `Produit` du catalogue ne fuit pas dans les commandes.

## Le monolithe modulaire

Un **monolithe modulaire** est une seule application, déployée d'un bloc, avec une seule base de données, mais découpée en modules aux frontières explicites : chaque module expose une API réduite, cache son implémentation, possède ses tables, et communique avec les autres par des appels d'API ou des événements. Il réunit la simplicité opérationnelle du monolithe, un seul déploiement, des transactions locales, un débogage simple, et une partie des avantages des microservices : des équipes qui travaillent sur des modules distincts, un code qu'on comprend module par module, et la possibilité d'extraire un module plus tard si un besoin réel apparaît.

Les règles d'un bon module ressemblent à celles d'un bon paquet npm : une API publique petite et stable, pas de dépendance circulaire, pas d'accès aux tables d'un autre module, et des dépendances orientées. La difficulté n'est pas de poser ces règles mais de les faire respecter dans la durée. Deux outils s'y emploient : le build, avec des modules séparés, et la vérification, avec Spring Modulith.

## Découper en modules Maven ou Gradle

Un projet Maven ou Gradle peut contenir plusieurs **modules de build**, chacun avec ses dépendances et son propre JAR. On peut ainsi traduire l'hexagone en modules : `boutique-domain` sans aucune dépendance à Spring, `boutique-application` qui dépend du domaine, un module par famille d'adapters, et un module de lancement qui contient la classe `@SpringBootApplication` et assemble le tout.

```xml
<project>
    <modelVersion>4.0.0</modelVersion>
    <groupId>com.boutique</groupId>
    <artifactId>boutique-parent</artifactId>
    <version>1.0.0-SNAPSHOT</version>
    <packaging>pom</packaging>

    <parent>
        <groupId>org.springframework.boot</groupId>
        <artifactId>spring-boot-starter-parent</artifactId>
        <version>4.2.0</version>
        <relativePath/>
    </parent>

    <modules>
        <module>boutique-domain</module>
        <module>boutique-application</module>
        <module>boutique-adapter-web</module>
        <module>boutique-adapter-persistence</module>
        <module>boutique-bootstrap</module>
    </modules>
</project>
```

```xml
<project>
    <modelVersion>4.0.0</modelVersion>
    <parent>
        <groupId>com.boutique</groupId>
        <artifactId>boutique-parent</artifactId>
        <version>1.0.0-SNAPSHOT</version>
    </parent>
    <artifactId>boutique-application</artifactId>

    <dependencies>
        <dependency>
            <groupId>com.boutique</groupId>
            <artifactId>boutique-domain</artifactId>
            <version>${project.version}</version>
        </dependency>
        <dependency>
            <groupId>org.springframework</groupId>
            <artifactId>spring-tx</artifactId>
        </dependency>
    </dependencies>
</project>
```

Avec Gradle, le fichier `settings.gradle.kts` déclare les modules, et chaque module déclare ses dépendances vers les autres.

```kotlin
// settings.gradle.kts
rootProject.name = "boutique"
include("boutique-domain", "boutique-application", "boutique-adapter-web",
        "boutique-adapter-persistence", "boutique-bootstrap")

// boutique-adapter-persistence/build.gradle.kts
dependencies {
    implementation(project(":boutique-application"))
    implementation("org.springframework.boot:spring-boot-starter-data-jpa")
}
```

Ce découpage apporte une **garantie du compilateur**, plus forte qu'un test : le module de domaine ne déclare aucune dépendance à Spring ou à JPA, donc une annotation `@Entity` ajoutée par erreur ne compile tout simplement pas ; le module d'application ne voit pas les adapters, puisqu'il n'en dépend pas ; et Maven refuse les dépendances circulaires entre modules. Le plugin Spring Boot, qui produit le JAR exécutable, ne s'applique qu'au module de lancement. Le prix est une structure de build plus lourde, des versions à aligner et une navigation plus complexe. On peut aussi découper par fonctionnalité plutôt que par couche, un module de build par domaine métier, ou combiner les deux pour les seules parties qui le justifient.

## Spring Modulith : des modules vérifiés

Spring Modulith, projet officiel de l'écosystème Spring, outille le monolithe modulaire sans changer la structure du build. Il s'ajoute par une nomenclature `spring-modulith-bom` et des starters, dans la génération compatible avec Spring Boot 4. Sa convention est simple : **chaque sous-paquet direct du paquet principal**, celui de la classe `@SpringBootApplication`, est un **module applicatif**. Dans l'arborescence précédente, `commande`, `catalogue` et `livraison` sont trois modules.

Par défaut, les types publics du **paquet racine** d'un module forment son **API exposée** ; tout ce qui se trouve dans ses sous-paquets est **interne**, même si c'est `public` au sens de Java. Spring Modulith redonne ainsi la protection que les sous-paquets avaient fait perdre. Un module peut exposer explicitement un sous-paquet comme interface nommée avec `@NamedInterface`, et restreindre les modules dont il a le droit de dépendre avec `@ApplicationModule`, deux annotations posées dans le fichier `package-info.java` du paquet.

```java
@org.springframework.modulith.ApplicationModule(allowedDependencies = "catalogue")
package com.boutique.commande;
```

La vérification se fait dans un test, qui analyse le code avec ArchUnit sous le capot.

```java
class ModularityTest {

    private final ApplicationModules modules = ApplicationModules.of(BoutiqueApplication.class);

    @Test
    void verifieLesFrontieresDesModules() {
        modules.verify();
    }

    @Test
    void genereLaDocumentation() {
        new Documenter(modules).writeDocumentation();
    }
}
```

`verify()` échoue si un module accède à un type interne d'un autre, s'il existe un cycle de dépendances entre modules, ou si une dépendance non autorisée apparaît. Le message d'erreur nomme la classe fautive et la dépendance interdite. Le second test produit une **documentation générée** : des diagrammes de composants au format PlantUML, qui montrent les modules et leurs dépendances, et une fiche par module qui liste ses beans, ses événements publiés et écoutés et ses propriétés de configuration. Cette documentation, régénérée à chaque build, ne peut pas devenir obsolète.

## Événements entre modules, registre de publication et tests

Quand le module des commandes doit déclencher la préparation d'une expédition, il peut appeler une API du module des livraisons. Mais la commande dépend alors de la livraison, et chaque nouveau module intéressé par une commande payée alourdit le cas d'utilisation. Les **événements** inversent la relation : le module des commandes publie un fait, « commande payée », et les modules intéressés l'écoutent, sans que l'émetteur les connaisse. C'est le mécanisme d'événements de Spring, que le chapitre 28 détaillera.

```java
package com.boutique.commande;

public record CommandePayee(UUID idCommande, long idClient, BigDecimal total) {}
```

```java
package com.boutique.livraison;

@Component
class PreparationExpedition {

    private final ExpeditionService expeditions;

    PreparationExpedition(ExpeditionService expeditions) {
        this.expeditions = expeditions;
    }

    @ApplicationModuleListener
    void surCommandePayee(CommandePayee evenement) {
        expeditions.preparer(evenement.idCommande());
    }
}
```

L'événement vit dans le paquet racine du module des commandes : il fait partie de son API. Le module des commandes le publie avec l'`ApplicationEventPublisher` de Spring ; dans une organisation hexagonale stricte, il le fait derrière un port sortant implémenté par un petit adapter. `@ApplicationModuleListener` est un raccourci de Spring Modulith : l'écouteur est appelé **après le commit** de la transaction qui a publié l'événement, de façon asynchrone, dans sa propre transaction. Ainsi, une erreur dans la préparation de l'expédition n'annule pas la commande.

Un risque subsiste : si l'application s'arrête entre le commit et le traitement de l'événement, celui-ci est perdu. Le **registre de publication** de Spring Modulith, activé par un starter JPA ou JDBC, enregistre chaque publication dans une table, au sein de la transaction métier, et la marque comme terminée quand l'écouteur a réussi. Les publications incomplètes peuvent être relancées, au redémarrage ou par programme. C'est une mise en œuvre du patron **outbox transactionnelle** : l'écriture métier et l'intention de notifier sont validées ensemble, puis la notification est délivrée au moins une fois, ce qui impose des écouteurs idempotents. Spring Modulith sait aussi externaliser certains événements vers un courtier de messages, comme Kafka.

Les **tests par module** démarrent un contexte limité à un seul module, ce qui est plus rapide qu'un test de toute l'application et vérifie au passage que le module ne dépend pas de beans qu'il n'a pas le droit de voir.

```java
@ApplicationModuleTest
class CommandeModuleTest {

    @Autowired
    PasserCommandeUseCase passerCommande;

    @MockitoBean
    CataloguePort catalogue;

    @MockitoBean
    PaiementPort paiement;

    @Test
    void publieUnEvenementQuandLaCommandeEstPayee(AssertablePublishedEvents evenements) {
        when(catalogue.prixDe(7L)).thenReturn(Optional.of(new Montant(new BigDecimal("12.50"))));
        when(paiement.debiter(any(), any(), any())).thenReturn(new ResultatPaiement(true, "tx-1"));
        var demande = new DemandeCommande(42L, "client@exemple.be", "jeton-test", List.of(new ArticleDemande(7L, 2)));

        var id = passerCommande.passer(demande);

        assertThat(evenements).contains(CommandePayee.class)
                .matching(CommandePayee::idCommande, id.valeur());
    }
}
```

Le mode de démarrage par défaut n'inclut que le module testé ; d'autres modes ajoutent ses dépendances directes ou toutes ses dépendances. On suppose ici que le service du chapitre 22 publie désormais l'événement `CommandePayee` après le paiement. Les ports qui mènent hors du module, vers le catalogue ou le prestataire de paiement, sont remplacés par des simulacres avec `@MockitoBean`, et l'on procède de même pour toute autre dépendance externe, comme l'envoi d'e-mails ; le chapitre 32 détaillera ces outils. `AssertablePublishedEvents`, injecté en paramètre de la méthode de test, recueille les événements publiés pendant le test.

## Microservices : quand, et pourquoi souvent pas

Les **microservices** découpent l'application en services déployés séparément, chacun avec sa base de données, communiquant par le réseau. Ils répondent à de vrais besoins : des équipes nombreuses qui doivent livrer indépendamment, des parties aux besoins de montée en charge très différents, des exigences d'isolement fortes, des technologies hétérogènes. Mais ils ont un coût élevé : chaque appel devient un appel réseau qui peut échouer, avec les délais et la résilience du chapitre 14 ; les transactions locales disparaissent au profit de la cohérence à terme ; il faut déployer, superviser, tracer et versionner des dizaines de services ; et un découpage mal placé produit un « monolithe distribué », qui cumule les défauts des deux mondes.

Pour une équipe de quelques développeurs, le monolithe modulaire est presque toujours le meilleur point de départ. Ses modules, s'ils sont bien isolés et communiquent par événements, sont précisément les candidats naturels à une extraction future : on pourra transformer un module en service le jour où un besoin mesurable le justifie, en remplaçant ses événements internes par des messages et ses appels d'API par des appels HTTP derrière les mêmes ports. Découper trop tôt fige des frontières avant qu'on comprenne vraiment le domaine.

## Nommage, code partagé et configuration par module

Les conventions de nommage rendent un projet navigable : un module porte le nom d'un domaine métier, au singulier ou au pluriel mais de façon constante ; les suffixes `UseCase`, `Port`, `Adapter`, `Jpa`, `Dto` et `Requete` indiquent le rôle d'une classe sans l'ouvrir. On évite les noms vagues comme `Manager`, `Helper` ou `Utils`, qui accueillent n'importe quoi.

Le piège classique est le paquet **`common`** ou `shared`, créé pour accueillir ce qui sert à plusieurs modules. Il grossit sans fin, attire du code métier, et tous les modules finissent par en dépendre : une modification touche toute l'application, et les frontières patiemment construites se dissolvent. On le limite à ce qui est réellement transverse et stable : des objets valeur génériques comme `Montant` ou `Email`, des utilitaires techniques. Un concept métier partagé appartient à un module, qui l'expose dans son API. Spring Modulith permet d'ailleurs de déclarer un module partagé, accessible à tous, ce qui le rend visible et explicite dans la documentation. Un peu de duplication entre modules est souvent préférable à un couplage.

La **configuration par module** suit la même logique. Chaque module définit son propre préfixe de propriétés et sa propre classe `@ConfigurationProperties`, selon le chapitre 5, avec sa classe de configuration dans son paquet.

```yaml
boutique:
  commande:
    delai-annulation: 30m
  paiement:
    url-base: https://api.paiement.exemple
    delai-lecture: 5s
  livraison:
    transporteur-par-defaut: express
```

```java
@ConfigurationProperties(prefix = "boutique.commande")
record ProprietesCommande(Duration delaiAnnulation) {}

@Configuration
@EnableConfigurationProperties(ProprietesCommande.class)
class ConfigurationModuleCommande {
}
```

Chaque module reste ainsi autonome : ses réglages se lisent d'un coup d'œil, et la documentation de Spring Modulith liste les propriétés propres à chaque module.

## Comparaison avec un monorepo front

Tout ceci a un équivalent direct dans les monorepos front. Les **workspaces** de npm, pnpm ou Yarn découpent un dépôt en paquets qui déclarent leurs dépendances dans leur `package.json`, exactement comme les modules Maven ou Gradle déclarent les leurs ; un paquet qui n'en déclare pas un autre ne peut pas l'importer proprement. Le champ `exports` du `package.json` restreint les chemins importables d'un paquet, comme le paquet racine d'un module Spring Modulith définit son API exposée, tandis que les fichiers internes restent inaccessibles. Les règles de lint d'import, comme `no-restricted-imports` d'ESLint, le plugin `eslint-plugin-boundaries` ou la règle `@nx/enforce-module-boundaries` de Nx, jouent le rôle d'ArchUnit et de la vérification de Spring Modulith : elles échouent quand une fonctionnalité importe l'intérieur d'une autre. Les graphes de dépendances générés par Nx ou Turborepo correspondent à la documentation de Spring Modulith. Et le dossier `shared` qui gonfle jusqu'à tout coupler est un piège bien connu des deux côtés.

<aside class="key-takeaways">

Le rangement par fonctionnalité, avec des classes package-private, est préférable au rangement par couche dès qu'une application grandit, et il se combine avec l'hexagone en plaçant ports et adapters à l'intérieur de chaque fonctionnalité. Comme un sous-paquet ne bénéficie pas de la visibilité de paquet, les frontières se font alors garantir par le build ou vérifier par des tests. Les modules Maven ou Gradle offrent la garantie la plus forte : un module de domaine sans dépendance à Spring ne peut pas compiler une annotation JPA. Spring Modulith traite chaque sous-paquet direct du paquet principal comme un module applicatif, dont le paquet racine est l'API et les sous-paquets l'intérieur, vérifie les frontières avec `ApplicationModules.of(...).verify()`, génère la documentation et permet des tests par module. Les événements découplent les modules, et le registre de publication les rend fiables à la manière d'une outbox transactionnelle. Le monolithe modulaire est le bon point de départ, les microservices une étape à franchir seulement sur un besoin mesuré. On se méfie du paquet `common`, et chaque module porte sa propre configuration.

</aside>
