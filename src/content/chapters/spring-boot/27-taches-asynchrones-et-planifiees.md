---
book: "spring-boot"
number: 27
title: "Tâches asynchrones et planifiées"
goal: "Exécuter du travail en arrière-plan avec @Async, @Scheduled et les virtual threads."
part: "Au-delà du CRUD"
---

Une boutique en ligne travaille aussi quand personne ne clique. L'e-mail de confirmation part pendant que le client voit déjà la page de remerciement ; la facture PDF se génère sans faire attendre la réponse HTTP ; chaque nuit, les paniers expirés sont purgés ; chaque matin de semaine, un rapport des ventes part vers l'équipe commerciale ; toutes les dix minutes, les paniers abandonnés depuis un jour reçoivent une relance. Côté Node, on écrirait un `setTimeout` pour différer un traitement, un `setInterval` pour le répéter et une tâche `node-cron` pour l'heure fixe. Spring offre deux annotations pour ces besoins : `@Async` exécute une méthode dans un autre thread, `@Scheduled` la déclenche selon un calendrier. Leur simplicité apparente cache plusieurs pièges, qui tiennent presque tous à une même réalité : en Java, le travail en arrière-plan s'exécute dans de vrais threads, en parallèle, et l'application tourne souvent en plusieurs instances. Ce chapitre présente les deux annotations, leurs exécuteurs, leurs limites et les solutions quand une tâche ne doit s'exécuter qu'une fois.

## Du thread unique de Node aux threads de Spring

En Node, un `setTimeout` ne crée aucun parallélisme : la fonction est rangée dans la file de la boucle d'événements et s'exécute plus tard, sur le même thread que tout le reste. Deux callbacks ne s'exécutent donc jamais en même temps, et une variable partagée ne risque pas d'être modifiée par deux traitements simultanés. Le prix est connu : un calcul long bloque tout le serveur.

En Java, une méthode annotée `@Async` est confiée à un **exécuteur**, c'est-à-dire un pool de threads, et s'exécute réellement en parallèle de l'appelant. Le livre consacré à Java a présenté ces notions dans son chapitre 21, avec `ExecutorService` et `CompletableFuture` : un exécuteur reçoit des tâches, les place dans une file et les distribue à ses threads. Spring ne fait qu'ajouter une couche déclarative au-dessus. Les règles de la concurrence s'appliquent donc pleinement : un bean singleton appelé depuis plusieurs threads ne doit pas porter d'état modifiable sans synchronisation, comme le chapitre 3 l'a déjà souligné pour les requêtes web.

On active les deux mécanismes sur une classe de configuration.

```java
@Configuration
@EnableAsync
@EnableScheduling
public class ConfigurationTaches {
}
```

## `@Async` : exécuter une méthode dans un autre thread

Une méthode annotée `@Async`, sur un bean Spring, rend la main à l'appelant immédiatement : le proxy décrit au chapitre 6 intercepte l'appel, soumet l'exécution réelle à l'exécuteur et retourne aussitôt. Le cas le plus simple est une méthode qui ne renvoie rien.

```java
@Service
public class NotificationsClients {

    private static final Logger log = LoggerFactory.getLogger(NotificationsClients.class);

    private final ServiceEmails emails;

    public NotificationsClients(ServiceEmails emails) {
        this.emails = emails;
    }

    @Async
    public void envoyerConfirmation(long idCommande, String emailClient) {
        log.info("Envoi de la confirmation de la commande {} depuis {}", idCommande, Thread.currentThread().getName());
        emails.envoyerConfirmation(emailClient, idCommande);
    }
}
```

Le contrôleur qui appelle `envoyerConfirmation` n'attend pas le serveur SMTP. Les paramètres sont des valeurs simples, un identifiant et une adresse, et non l'entité `Commande` : la méthode s'exécute dans un autre thread, hors de la transaction et de la session Hibernate de l'appelant, et une entité transmise y serait détachée, avec ses associations paresseuses inaccessibles.

Quand l'appelant a besoin du résultat, la méthode renvoie un `CompletableFuture`. Le corps de la méthode est synchrone : il calcule la valeur et l'enveloppe avec `CompletableFuture.completedFuture`. C'est le proxy qui crée le vrai futur, complété quand l'exécution se termine dans l'autre thread.

```java
@Service
public class GenerateurDocuments {

    private final CommandeRepository commandeRepository;
    private final MoteurPdf moteurPdf;

    public GenerateurDocuments(CommandeRepository commandeRepository, MoteurPdf moteurPdf) {
        this.commandeRepository = commandeRepository;
        this.moteurPdf = moteurPdf;
    }

    @Async("executeurDocuments")
    @Transactional(readOnly = true)
    public CompletableFuture<byte[]> genererFacture(long idCommande) {
        Commande commande = commandeRepository.findById(idCommande)
                .orElseThrow(() -> new CommandeIntrouvableException(idCommande));
        return CompletableFuture.completedFuture(moteurPdf.facture(commande));
    }

    @Async("executeurDocuments")
    @Transactional(readOnly = true)
    public CompletableFuture<byte[]> genererBonLivraison(long idCommande) {
        Commande commande = commandeRepository.findById(idCommande)
                .orElseThrow(() -> new CommandeIntrouvableException(idCommande));
        return CompletableFuture.completedFuture(moteurPdf.bonLivraison(commande));
    }
}
```

L'intercepteur asynchrone est placé avant l'intercepteur transactionnel : la transaction en lecture seule s'ouvre donc dans le thread de l'exécuteur, ce qui est exactement ce qu'on souhaite. L'appelant combine les deux futurs comme le livre consacré à Java l'a montré, à la manière d'un `Promise.all`.

```java
public DocumentsCommande preparerDocuments(long idCommande) {
    CompletableFuture<byte[]> facture = generateur.genererFacture(idCommande);
    CompletableFuture<byte[]> bon = generateur.genererBonLivraison(idCommande);
    return facture.thenCombine(bon, DocumentsCommande::new)
            .orTimeout(10, TimeUnit.SECONDS)
            .join();
}

public record DocumentsCommande(byte[] facture, byte[] bonLivraison) {}
```

Si la méthode asynchrone lève une exception, le futur est complété en erreur, et `join` la relance enveloppée dans une `CompletionException`. Les autres types de retour acceptés sont `void` et `Future` ; tout autre type est inutilisable, car l'appelant reçoit sa réponse avant que la méthode ait calculé quoi que ce soit.

## Configurer l'exécuteur

Spring Boot auto-configure un exécuteur, un `ThreadPoolTaskExecutor` nommé `applicationTaskExecutor`, que `@Async` utilise par défaut. On le règle par des propriétés.

```yaml
spring:
  task:
    execution:
      thread-name-prefix: async-
      pool:
        core-size: 8
        max-size: 16
        queue-capacity: 500
      shutdown:
        await-termination: true
        await-termination-period: 30s
```

Le fonctionnement d'un pool Java surprend souvent : le pool démarre avec `core-size` threads ; les tâches supplémentaires vont dans la file ; des threads au-delà du nombre de base ne sont créés que lorsque la file est **pleine**, jusqu'à `max-size`. Par défaut, Spring Boot utilise huit threads et une file de capacité illimitée : `max-size` n'a alors aucun effet, et un afflux de tâches s'accumule en mémoire sans jamais être refusé. Fixer une capacité de file oblige à décider de ce qui se passe quand tout est plein : par défaut, la soumission échoue avec une `TaskRejectedException`. Les propriétés `shutdown` demandent à l'arrêt d'attendre la fin des tâches en cours, pour ne pas couper un envoi d'e-mail en plein milieu lors d'un redéploiement.

Tous les traitements n'ont pas les mêmes besoins. La génération de PDF consomme du processeur et de la mémoire ; mieux vaut lui réserver un exécuteur dédié et borné, pour qu'une rafale de factures n'empêche pas l'envoi des e-mails.

```java
@Configuration
public class ConfigurationExecuteurs {

    @Bean
    ThreadPoolTaskExecutor executeurDocuments() {
        var executeur = new ThreadPoolTaskExecutor();
        executeur.setThreadNamePrefix("documents-");
        executeur.setCorePoolSize(2);
        executeur.setMaxPoolSize(2);
        executeur.setQueueCapacity(100);
        executeur.setRejectedExecutionHandler(new ThreadPoolExecutor.CallerRunsPolicy());
        executeur.setWaitForTasksToCompleteOnShutdown(true);
        return executeur;
    }
}
```

Le nom du bean est celui qu'on passe à `@Async("executeurDocuments")`. La politique `CallerRunsPolicy` fait exécuter la tâche par le thread appelant quand la file est pleine : la requête HTTP ralentit au lieu d'échouer, une forme simple de contre-pression. Le préfixe de nom rend les journaux lisibles : on voit immédiatement quel exécuteur a traité quoi. Attention à un effet de bord documenté : dès qu'un bean de type `Executor` est déclaré, comme `executeurDocuments` ici, l'exécuteur auto-configuré de Spring Boot se retire, et les propriétés `spring.task.execution.*` ne s'appliquent plus à rien. Les `@Async` sans nom d'exécuteur utilisent alors ce bean, s'il est le seul de son type, ou un bean `Executor` nommé `taskExecutor` : l'envoi des e-mails partirait ainsi dans le pool des documents. On déclare donc explicitement un second exécuteur pour les tâches ordinaires, de préférence nommé `taskExecutor` et construit à partir du `ThreadPoolTaskExecutorBuilder` auto-configuré pour conserver les propriétés, et l'on nomme l'exécuteur dans chaque `@Async` qui en a besoin.

## Les pièges de `@Async`

Le premier piège est celui de l'**auto-invocation**, détaillé au chapitre 6. Un appel `this.envoyerConfirmation(...)` depuis une autre méthode de la même classe ne passe pas par le proxy : la méthode s'exécute de façon synchrone, sans aucun message d'erreur. La méthode asynchrone doit être appelée depuis un autre bean. Pour la même raison, elle doit être publique et la classe ne doit pas être finale.

Le deuxième piège concerne les **exceptions d'une méthode `void`**. Aucun futur ne les transporte : l'appelant est déjà reparti. Par défaut, Spring se contente de les journaliser. Pour réagir davantage, par exemple incrémenter une métrique ou enregistrer l'échec pour une nouvelle tentative, on déclare un `AsyncUncaughtExceptionHandler` en implémentant `AsyncConfigurer`.

```java
@Configuration
@EnableAsync
@EnableScheduling
public class ConfigurationTaches implements AsyncConfigurer {

    private static final Logger log = LoggerFactory.getLogger(ConfigurationTaches.class);

    @Override
    public AsyncUncaughtExceptionHandler getAsyncUncaughtExceptionHandler() {
        return (exception, methode, parametres) -> log.error(
                "Échec de la tâche asynchrone {} avec les paramètres {}",
                methode.getName(), Arrays.toString(parametres), exception);
    }
}
```

Le troisième piège est la **perte du contexte**. Plusieurs informations de Spring sont attachées au thread courant par des `ThreadLocal` : la transaction et sa connexion, comme le chapitre 19 l'a expliqué ; le contexte de sécurité de Spring Security, présenté au chapitre 24 ; le MDC des journaux, qui porte l'identifiant de corrélation du chapitre 11. Dans le thread de l'exécuteur, tout cela est absent. Une méthode asynchrone qui appelle `SecurityContextHolder.getContext()` n'y trouve aucun utilisateur, et une méthode protégée par `@PreAuthorize` refuse l'accès. Pour la transaction, il n'y a pas de remède : le traitement asynchrone ouvre la sienne si besoin, et l'appelant doit avoir validé ses données avant, sans quoi le thread asynchrone risque de ne pas les voir. C'est pourquoi on déclenche souvent ce type de traitement après validation, avec l'écouteur `@TransactionalEventListener` présenté au chapitre 19. Pour la sécurité et le MDC, on recopie le contexte au moment de la soumission avec un `TaskDecorator`, que Spring Boot applique automatiquement à son exécuteur auto-configuré.

```java
@Bean
TaskDecorator propagationContexte() {
    return tache -> {
        Map<String, String> mdc = MDC.getCopyOfContextMap();
        SecurityContext securite = SecurityContextHolder.getContext();
        return () -> {
            if (mdc != null) {
                MDC.setContextMap(mdc);
            }
            SecurityContextHolder.setContext(securite);
            try {
                tache.run();
            } finally {
                MDC.clear();
                SecurityContextHolder.clearContext();
            }
        };
    };
}
```

Le bloc `finally` est indispensable : un thread de pool est réutilisé, et un contexte oublié fuirait vers la tâche suivante, éventuellement celle d'un autre utilisateur. Spring Security fournit aussi des exécuteurs délégués qui propagent le contexte de sécurité, et Spring Framework un `ContextPropagatingTaskDecorator` fondé sur la bibliothèque de propagation de contexte de Micrometer. Dans bien des cas, la solution la plus simple reste de passer en paramètre ce dont la méthode a besoin, comme l'identifiant du client.

## Les threads virtuels

Avec la propriété `spring.threads.virtual.enabled` à `true`, Spring Boot exécute les requêtes web sur des threads virtuels, mais aussi les tâches de plusieurs exécuteurs qu'il gère, dont celui de `@Async` et celui des tâches planifiées. L'exécuteur auto-configuré devient alors un `SimpleAsyncTaskExecutor` qui crée un thread virtuel par tâche, au lieu d'un pool : les propriétés `pool` vues plus haut ne s'appliquent plus.

Le chapitre 22 du livre consacré à Java a expliqué l'intérêt de ces threads : ils sont si légers qu'on peut en créer des centaines de milliers, et un thread virtuel bloqué sur une entrée-sortie libère son thread porteur. Pour des tâches qui attendent surtout le réseau, comme l'envoi d'e-mails ou les appels à des API, c'est idéal. Deux précautions demeurent. D'abord, sans pool, il n'y a plus de limite naturelle : mille tâches soumises d'un coup lancent mille traitements simultanés, qui se disputent les dix connexions du pool HikariCP du chapitre 15 ou saturent une API tierce. On limite alors explicitement la concurrence, par exemple avec l'annotation `@ConcurrencyLimit` de Spring Framework 7 vue au chapitre 14, ou par la limite de concurrence configurable de l'exécuteur. Ensuite, les threads virtuels n'accélèrent pas le calcul : la génération de PDF reste limitée par le nombre de cœurs, et un exécuteur borné dédié garde tout son sens. On se souviendra aussi qu'en Java 21, un thread virtuel qui bloque à l'intérieur d'un bloc `synchronized` reste épinglé à son thread porteur, limitation levée à partir de Java 24.

## `@Scheduled` : fixedRate, fixedDelay et cron

`@Scheduled` déclenche une méthode selon un calendrier. La méthode ne prend pas de paramètre et ne renvoie normalement rien. Trois modes existent.

```java
@Component
public class TachesBoutique {

    private final ServicePaniers paniers;
    private final ServiceRapports rapports;
    private final IndicateursBoutique indicateurs;

    public TachesBoutique(ServicePaniers paniers, ServiceRapports rapports, IndicateursBoutique indicateurs) {
        this.paniers = paniers;
        this.rapports = rapports;
        this.indicateurs = indicateurs;
    }

    @Scheduled(fixedRate = 30, timeUnit = TimeUnit.SECONDS)
    public void rafraichirIndicateurs() {
        indicateurs.recalculerStocksFaibles();
    }

    @Scheduled(fixedDelay = 10, initialDelay = 2, timeUnit = TimeUnit.MINUTES)
    public void relancerPaniersAbandonnes() {
        paniers.relancerAbandonnesDepuis(Duration.ofHours(24));
    }

    @Scheduled(cron = "0 30 1 * * *", zone = "Europe/Brussels")
    public void purgerPaniersExpires() {
        paniers.purgerExpiresDepuis(Duration.ofDays(30));
    }

    @Scheduled(cron = "${boutique.rapport-ventes.cron}", zone = "Europe/Brussels")
    public void envoyerRapportVentes() {
        rapports.envoyerRapportDeLaVeille();
    }
}
```

```yaml
boutique:
  rapport-ventes:
    cron: "0 0 6 * * MON-FRI"
```

`fixedRate` vise une fréquence : une exécution démarre toutes les trente secondes, mesurées de début à début. `fixedDelay` vise une pause : le délai de dix minutes court à partir de la **fin** de l'exécution précédente, ce qui garantit qu'une relance lente ne se superpose jamais à la suivante. C'est le choix le plus sûr pour un traitement de durée variable. `initialDelay` retarde la première exécution, pour laisser l'application finir de démarrer. Sans `timeUnit`, les valeurs sont en millisecondes ; les variantes `fixedRateString`, `fixedDelayString` et `initialDelayString` acceptent un espace réservé lu dans la configuration.

L'attribut `cron` suit une syntaxe propre à Spring, à **six champs** : seconde, minute, heure, jour du mois, mois, jour de la semaine. C'est un piège pour qui vient de crontab, qui en compte cinq, minute en premier. Une expression à cinq champs copiée telle quelle est refusée au démarrage ; une expression mal décalée, en revanche, peut être valide et fausse.

| Expression Spring | Signification |
| --- | --- |
| `0 */15 * * * *` | toutes les quinze minutes, à la seconde 0 |
| `0 0 6 * * MON-FRI` | à 6 h, du lundi au vendredi |
| `0 30 1 * * *` | chaque nuit à 1 h 30 |
| `0 0 0 1 * *` | à minuit le premier jour de chaque mois |
| `*/10 * * * * *` | toutes les dix secondes |
| `*` en premier champ, suivi de `0 * * * *` | piège : chaque seconde de la minute 0 de chaque heure, soit soixante exécutions |
| `@daily` | chaque jour à minuit, macro équivalente à `0 0 0 * * *` |

L'attribut `zone` fixe le fuseau dans lequel l'expression est interprétée. Sans lui, c'est le fuseau de la JVM, souvent UTC dans un conteneur : le rapport de 6 h partirait à 7 h ou 8 h heure de Bruxelles selon la saison. Avec `Europe/Brussels`, l'heure suit les changements d'heure ; on évite toutefois de planifier une tâche quotidienne entre 2 h et 3 h, plage qui n'existe pas le jour du passage à l'heure d'été et qui se répète le jour du retour à l'heure d'hiver. La valeur spéciale `"-"` désactive une tâche, pratique pour la couper par configuration dans un profil donné.

Par défaut, Spring Boot exécute toutes les tâches planifiées sur un ordonnanceur à **un seul thread**, préfixé `scheduling-`. Une purge qui dure vingt minutes retarde donc toutes les autres tâches de la même durée. On augmente le nombre de threads avec `spring.task.scheduling.pool.size`, on confie les traitements longs à un exécuteur en les rendant asynchrones, ou on active les threads virtuels, avec lesquels chaque exécution reçoit son propre thread. Une exception levée par une tâche récurrente est journalisée sans arrêter la planification : l'exécution suivante aura lieu normalement.

La comparaison avec Node est directe.

```typescript
import cron from "node-cron";

setInterval(() => rafraichirIndicateurs(), 30_000);

cron.schedule("30 1 * * *", () => purgerPaniersExpires(), { timezone: "Europe/Brussels" });
```

`setInterval` correspond à `fixedRate`, et une suite de `setTimeout` réarmés à la fin du traitement correspond à `fixedDelay`. `node-cron` accepte cinq champs, la seconde étant facultative ; Spring en exige six. La différence de fond tient au modèle d'exécution : en Node, une tâche planifiée partage le thread unique avec les requêtes, alors qu'en Spring elle s'exécute en parallèle, avec les mêmes précautions de concurrence que `@Async`.

Du point de vue de l'architecture, une classe comme `TachesBoutique` est un **adapter entrant**, au même titre qu'un contrôleur : l'horloge remplace la requête HTTP comme déclencheur, et l'adapter appelle un cas d'utilisation du domaine. Le chapitre 22 a détaillé cette organisation. La logique de relance vit donc dans `ServicePaniers`, testable sans attendre dix minutes, et la classe planifiée se limite à une ligne par tâche.

## Plusieurs instances : la tâche s'exécute N fois

En production, l'application tourne souvent en plusieurs instances derrière un répartiteur de charge, par exemple trois réplicas dans Kubernetes. Chaque instance démarre son propre ordonnanceur : la purge nocturne s'exécute trois fois, et le rapport des ventes part trois fois. Spring ne coordonne rien entre les instances. Trois familles de solutions existent.

La première est un **verrou partagé**. La bibliothèque ShedLock, très répandue, enregistre dans une table de la base qui exécute quelle tâche et jusqu'à quand. Une instance qui trouve le verrou pris saute simplement son tour.

```java
@Configuration
@EnableSchedulerLock(defaultLockAtMostFor = "PT30M")
public class ConfigurationVerrous {

    @Bean
    LockProvider fournisseurVerrous(DataSource dataSource) {
        return new JdbcTemplateLockProvider(dataSource);
    }
}

@Scheduled(cron = "0 30 1 * * *", zone = "Europe/Brussels")
@SchedulerLock(name = "purgerPaniersExpires", lockAtMostFor = "PT20M", lockAtLeastFor = "PT1M")
public void purgerPaniersExpires() {
    paniers.purgerExpiresDepuis(Duration.ofDays(30));
}
```

`lockAtMostFor` libère le verrou si l'instance qui le détient meurt en cours de route ; il doit dépasser largement la durée normale de la tâche. `lockAtLeastFor` garde le verrou un minimum de temps, pour qu'une instance dont l'horloge est légèrement décalée ne relance pas la tâche juste après. La table du verrou se crée par une migration, comme au chapitre 20. ShedLock n'est pas un ordonnanceur : il empêche seulement les exécutions simultanées.

La deuxième solution consiste à **répartir le travail** au lieu de l'exclure. Pour la relance des paniers, chaque instance peut prendre un lot différent grâce à la clause PostgreSQL `FOR UPDATE SKIP LOCKED`, qui saute les lignes déjà verrouillées par une autre transaction.

```java
public interface PanierRepository extends JpaRepository<Panier, Long> {

    @Query(value = """
            select * from panier
            where statut = 'ABANDONNE' and relance_envoyee_le is null
            order by id
            limit 100
            for update skip locked
            """, nativeQuery = true)
    List<Panier> verrouillerLotARelancer();
}
```

Dans une méthode `@Transactional`, chaque instance verrouille ses cent paniers, les marque comme relancés et enregistre les messages à envoyer, par exemple dans l'outbox du chapitre 19 ; les autres instances passent aux suivants.

La troisième solution sort la planification de l'application. Kubernetes propose l'objet `CronJob`, qui lance un conteneur à heure fixe, une seule fois quel que soit le nombre de réplicas de l'application. Le chapitre 34 reviendra sur le déploiement.

```yaml
apiVersion: batch/v1
kind: CronJob
metadata:
  name: boutique-purge-paniers
spec:
  schedule: "30 1 * * *"
  timeZone: "Europe/Brussels"
  concurrencyPolicy: Forbid
  jobTemplate:
    spec:
      backoffLimit: 2
      template:
        spec:
          restartPolicy: Never
          containers:
            - name: purge
              image: registre.exemple/boutique:1.4.0
              args: ["--spring.profiles.active=prod,purge"]
```

L'expression revient ici à cinq champs, au format crontab. `concurrencyPolicy: Forbid` empêche une exécution de démarrer tant que la précédente n'est pas terminée. Le conteneur démarre l'application avec un profil qui désactive le serveur web et lance la purge depuis un `CommandLineRunner`, puis s'arrête. Cette solution apporte un historique des exécutions et des relances en cas d'échec, au prix d'un démarrage complet de l'application à chaque fois.

## Tâches longues, idempotence et persistance des jobs

Quelle que soit la solution, une tâche planifiée doit être **idempotente** : l'exécuter deux fois ne doit pas produire deux effets. Un verrou expiré trop tôt, un redémarrage au milieu d'un traitement ou une relance manuelle par un opérateur suffisent à provoquer une double exécution. La relance des paniers note donc la date d'envoi sur chaque panier et ne traite que ceux qui n'en ont pas ; la purge supprime selon un critère de date, qu'on peut rejouer sans dommage ; le rapport des ventes porte sur « la veille » et enregistre qu'il a été envoyé pour cette date. Une tâche longue se découpe en lots validés séparément, avec le `TransactionTemplate` du chapitre 19 : un arrêt au milieu ne perd que le lot en cours, et la reprise repart de là où le marquage s'est arrêté.

`@Scheduled` et `@Async` ne conservent rien : une tâche asynchrone en file au moment d'un arrêt brutal est perdue, et une exécution planifiée manquée pendant un redémarrage n'est pas rattrapée. Quand il faut de la persistance, d'autres outils prennent le relais. **Spring Batch** est conçu pour les traitements de volumes importants, découpés en étapes de lecture, transformation et écriture, avec un état d'avancement en base qui permet de reprendre un traitement interrompu. **JobRunr** enregistre en base des tâches d'arrière-plan, immédiates, différées ou récurrentes, les répartit entre les instances, les retente en cas d'échec et fournit un tableau de bord. **Quartz**, plus ancien, offre un ordonnanceur riche dont le stockage en base permet un fonctionnement en grappe. Côté Node, ces outils jouent le rôle que tient BullMQ avec Redis : une file de tâches persistante plutôt qu'un simple minuteur en mémoire.

<aside class="key-takeaways">

`@EnableAsync` et `@Async` exécutent une méthode dans un thread d'un exécuteur, en vrai parallèle, contrairement au `setTimeout` de Node ; la méthode renvoie `void` ou un `CompletableFuture` construit avec `completedFuture`, et reçoit des identifiants plutôt que des entités. L'exécuteur auto-configuré se règle par les propriétés `spring.task.execution.*`, en se souvenant que les threads au-delà de `core-size` ne naissent que lorsque la file est pleine, et un exécuteur dédié nommé isole les traitements gourmands. Les pièges sont l'auto-invocation, les exceptions des méthodes `void` à confier à un `AsyncUncaughtExceptionHandler`, et la perte de la transaction, du contexte de sécurité et du MDC, que l'on recopie avec un `TaskDecorator`. Les threads virtuels remplacent les pools mais imposent de limiter explicitement la concurrence. `@Scheduled` propose `fixedRate`, `fixedDelay` et `cron` à six champs, avec `zone = "Europe/Brussels"`, sur un ordonnanceur à un seul thread par défaut. En plusieurs instances, chaque tâche s'exécute autant de fois qu'il y a d'instances : on utilise un verrou comme ShedLock, une répartition par `SKIP LOCKED` ou un `CronJob` Kubernetes, et on écrit toujours des tâches idempotentes, en se tournant vers Spring Batch, JobRunr ou Quartz quand les tâches doivent survivre à un redémarrage.

</aside>
