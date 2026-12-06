---
book: "spring-boot"
number: 28
title: "Événements et messaging"
goal: "Découpler avec les événements applicatifs et comprendre l'intégration de Kafka et RabbitMQ."
part: "Au-delà du CRUD"
---

Quand une commande est confirmée dans la boutique, beaucoup de choses doivent suivre : l'e-mail de confirmation, le crédit des points de fidélité, l'alerte si le stock d'un produit passe sous un seuil, la préparation du colis par le service des livraisons, la mise à jour des statistiques. Si le service des commandes appelle lui-même chacun de ces traitements, il devient le point de passage obligé de toute nouvelle fonctionnalité, et la moindre panne d'un destinataire fait échouer la commande. Côté front, on connaît la solution : plutôt que d'appeler chaque composant intéressé, on émet un événement et chacun s'abonne. En Node, c'est l'`EventEmitter` ; à plus grande échelle, une file de messages comme BullMQ ou un broker comme Kafka. Spring couvre les deux niveaux : des **événements applicatifs** en mémoire, à l'intérieur d'une application, et des intégrations avec les **brokers de messages** pour communiquer entre services. Ce chapitre part des premiers, montre leurs limites, puis présente Kafka, RabbitMQ et le motif outbox qui relie les deux mondes.

## Publier et écouter des événements applicatifs

Un événement est un fait passé, nommé au participe : « commande confirmée », « stock épuisé ». En Java, un record est la forme idéale : immuable, concis, comparable par valeur.

```java
public record CommandeConfirmee(long idCommande, String emailClient) {}
```

Le service publie l'événement avec l'`ApplicationEventPublisher`, que Spring injecte comme n'importe quel bean. Le conteneur IoC du chapitre 2 joue ici le rôle du bus d'événements.

```java
@Service
public class ServiceConfirmation {

    private final CommandeRepository commandeRepository;
    private final ApplicationEventPublisher evenements;

    public ServiceConfirmation(CommandeRepository commandeRepository, ApplicationEventPublisher evenements) {
        this.commandeRepository = commandeRepository;
        this.evenements = evenements;
    }

    @Transactional
    public void confirmer(long idCommande) {
        Commande commande = commandeRepository.findById(idCommande)
                .orElseThrow(() -> new CommandeIntrouvableException(idCommande));
        commande.marquerConfirmee();
        evenements.publishEvent(new CommandeConfirmee(idCommande, commande.getClient().getEmail()));
    }
}
```

Un écouteur est une méthode de bean annotée `@EventListener`, dont le paramètre indique le type d'événement attendu.

```java
@Component
public class AlertesStock {

    private final ServiceStocks stocks;

    public AlertesStock(ServiceStocks stocks) {
        this.stocks = stocks;
    }

    @EventListener
    public void verifierSeuils(CommandeConfirmee evenement) {
        stocks.signalerProduitsSousLeSeuil(evenement.idCommande());
    }

    @EventListener(condition = "@reglesCommandes.estGrosseCommande(#evenement.idCommande())")
    public void signalerGrosseCommande(CommandeConfirmee evenement) {
        stocks.prevenirEntrepot(evenement.idCommande());
    }
}
```

Le service de confirmation ne connaît pas `AlertesStock` : ajouter un nouveau traitement revient à ajouter un écouteur, sans toucher au code existant. L'attribut `condition` filtre les événements avec une expression SpEL, et `@Order` fixe l'ordre d'appel quand plusieurs écouteurs reçoivent le même événement. La correspondance avec Node est directe.

```typescript
import { EventEmitter } from "node:events";

const evenements = new EventEmitter();
evenements.on("commande-confirmee", (e: { idCommande: number }) => verifierSeuils(e.idCommande));
evenements.emit("commande-confirmee", { idCommande: 42 });
```

Spring distingue les événements par leur type Java plutôt que par une chaîne : une faute de frappe dans un nom d'événement devient une erreur de compilation.

## Synchrone par défaut, asynchrone sur demande

Point essentiel, et commun avec l'`EventEmitter` : `publishEvent` appelle les écouteurs **de manière synchrone**, dans le thread de l'éditeur, avant de rendre la main. Il en découle trois conséquences. Les écouteurs s'exécutent dans la transaction du service, s'il y en a une. Une exception levée par un écouteur remonte jusqu'à `publishEvent`, puis jusqu'au service, et annule sa transaction : une alerte de stock défaillante empêcherait de confirmer la commande. Enfin, la durée de chaque écouteur s'ajoute au temps de réponse.

Pour un traitement lent ou secondaire, on combine l'écouteur avec `@Async`, présenté au chapitre 27 : l'événement est alors traité dans un thread de l'exécuteur, et ses échecs n'affectent plus l'éditeur.

```java
@Async
@EventListener
public void mettreAJourStatistiques(CommandeConfirmee evenement) {
    statistiques.enregistrerVente(evenement.idCommande());
}
```

Toutes les remarques du chapitre 27 s'appliquent : l'écouteur asynchrone ne voit ni la transaction ni le contexte de sécurité de l'éditeur, et l'événement doit donc transporter des valeurs, pas des entités. Un autre problème surgit : l'écouteur asynchrone peut s'exécuter avant que la transaction de l'éditeur soit validée, et ne pas encore voir la commande confirmée en base.

## Événements et transactions

Le chapitre 19 a présenté `@TransactionalEventListener`, qui diffère l'appel de l'écouteur jusqu'à une phase de la transaction de l'éditeur. Quatre phases existent.

| Phase | Moment de l'appel | Usage typique |
| --- | --- | --- |
| `BEFORE_COMMIT` | juste avant la validation, encore dans la transaction | dernière écriture qui doit être atomique avec le reste |
| `AFTER_COMMIT` (défaut) | après une validation réussie | e-mail, message vers un broker, invalidation de cache |
| `AFTER_ROLLBACK` | après une annulation | journaliser l'échec, prévenir le support |
| `AFTER_COMPLETION` | après la fin, validée ou annulée | libérer une ressource dans tous les cas |

Si l'événement est publié hors de toute transaction, un écouteur transactionnel n'est pas appelé du tout, sauf avec l'attribut `fallbackExecution = true`. Après la validation, la transaction de l'éditeur est terminée : un écouteur `AFTER_COMMIT` qui veut écrire en base doit ouvrir sa propre transaction en `REQUIRES_NEW`, et depuis Spring Framework 6.1, un écouteur transactionnel annoté `@Transactional` n'accepte que les propagations `REQUIRES_NEW` ou `NOT_SUPPORTED` : avec la propagation par défaut, `REQUIRED`, la configuration est refusée au démarrage. La combinaison la plus utile ajoute l'asynchronisme.

```java
@Component
public class PointsFidelite {

    private final ServiceFidelite fidelite;

    public PointsFidelite(ServiceFidelite fidelite) {
        this.fidelite = fidelite;
    }

    @Async
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void crediter(CommandeConfirmee evenement) {
        fidelite.crediterPoints(evenement.idCommande());
    }
}
```

L'écouteur n'est appelé que si la commande est réellement confirmée, il s'exécute en arrière-plan, et il dispose de sa propre transaction. Une faiblesse demeure, et elle est fondamentale : l'événement ne vit qu'en mémoire. Si l'application s'arrête entre la validation et la fin de l'écouteur, à cause d'un redéploiement, d'un manque de mémoire ou d'une panne, les points ne seront jamais crédités, et rien n'en garde la trace. Une file de l'exécuteur pleine ou une exception dans l'écouteur produisent le même résultat.

## Spring Modulith : un registre des publications

Spring Modulith, présenté au chapitre 23 pour structurer une application en modules, apporte une réponse à cette perte : le **registre de publication des événements**. Avec le starter correspondant à la technologie de persistance, par exemple JPA ou JDBC, chaque événement destiné à un écouteur transactionnel est enregistré dans une table de la base, **dans la même transaction** que les données métier. Quand l'écouteur se termine avec succès, la publication est marquée comme terminée. Si l'application s'arrête, ou si l'écouteur échoue, la publication reste incomplète en base et peut être rejouée. C'est une outbox transactionnelle, sans code à écrire.

Spring Modulith fournit une annotation qui regroupe la combinaison précédente : `@ApplicationModuleListener` équivaut à un écouteur transactionnel `AFTER_COMMIT`, asynchrone, exécuté dans une nouvelle transaction.

```java
@Component
public class PointsFidelite {

    private final ServiceFidelite fidelite;

    public PointsFidelite(ServiceFidelite fidelite) {
        this.fidelite = fidelite;
    }

    @ApplicationModuleListener
    void crediter(CommandeConfirmee evenement) {
        fidelite.crediterPoints(evenement.idCommande());
    }
}
```

La republication peut se faire au redémarrage, en passant à `true` la propriété `spring.modulith.events.republish-outstanding-events-on-restart`, qui vaut `false` par défaut et que la documentation déconseille avec plusieurs instances, d'autres instances pouvant encore traiter ces événements, ou à intervalle régulier grâce au bean `IncompleteEventPublications`, depuis une tâche planifiée du chapitre 27.

```java
@Component
public class RepublicationEvenements {

    private final IncompleteEventPublications publications;

    public RepublicationEvenements(IncompleteEventPublications publications) {
        this.publications = publications;
    }

    @Scheduled(fixedDelay = 5, timeUnit = TimeUnit.MINUTES)
    public void republier() {
        publications.resubmitIncompletePublicationsOlderThan(Duration.ofMinutes(5));
    }
}
```

La garantie change de nature : l'écouteur est appelé **au moins une fois**, et donc parfois deux, par exemple s'il a crédité les points puis que l'application s'est arrêtée avant le marquage. Il doit être idempotent, notion qui reviendra tout au long du chapitre. Spring Modulith sait enfin **externaliser** certains événements vers un broker : un type annoté `@Externalized` est publié automatiquement vers Kafka, RabbitMQ ou d'autres systèmes, à partir du registre, ce qui fournit l'outbox complète décrite plus bas. On ajoute pour cela le module d'externalisation propre au broker visé, dont les noms d'artefacts figurent dans la documentation de Spring Modulith.

## Le messaging entre services : notions clés

Les événements applicatifs restent internes à un processus. Quand la boutique est découpée en plusieurs services, ou qu'un système externe doit réagir, on passe par un **broker de messages**, un serveur intermédiaire qui reçoit les messages des producteurs et les distribue aux consommateurs. Les bénéfices sont de trois ordres. Le **découplage** d'abord : le service des commandes ne connaît pas les consommateurs, et un consommateur arrêté ne bloque pas le producteur, ses messages l'attendent. L'**absorption des pics** ensuite : pendant une promotion, mille commandes par minute peuvent s'accumuler dans le broker, que le service des livraisons traite à son rythme. La **répartition de charge** enfin : plusieurs instances d'un consommateur se partagent les messages.

Deux modèles coexistent. Une **file** (queue) livre chaque message à un seul consommateur parmi ceux qui l'écoutent : c'est une liste de travail. Un **sujet** (topic) diffuse chaque message à tous les abonnés intéressés : c'est une publication. Les brokers modernes combinent les deux, comme on le verra.

Les garanties de livraison méritent une attention particulière. « Au plus une fois » perd des messages en cas de panne ; « au moins une fois », la garantie la plus courante, n'en perd pas mais peut en livrer deux fois, car un consommateur qui a traité un message peut s'arrêter avant de l'acquitter. « Exactement une fois » n'existe que dans des conditions restreintes. La conséquence pratique est la même que pour Spring Modulith : chaque consommateur doit être **idempotent**, par exemple en vérifiant s'il a déjà traité l'identifiant du message ou de la commande.

```java
@Service
public class ServicePreparationColis {

    private final ColisRepository colisRepository;

    public ServicePreparationColis(ColisRepository colisRepository) {
        this.colisRepository = colisRepository;
    }

    @Transactional
    public void preparerColis(long idCommande) {
        if (colisRepository.existsByIdCommande(idCommande)) {
            return; // message déjà traité : on l'ignore
        }
        colisRepository.save(new Colis(idCommande));
    }
}
```

Une contrainte d'unicité sur la colonne `id_commande` protège en dernier recours contre deux traitements simultanés. L'**ordre** n'est garanti que dans un périmètre limité, une file ou une partition, et seulement avec un consommateur unique sur ce périmètre. Enfin, un message qui échoue systématiquement, par exemple parce que son contenu est invalide, ne doit pas bloquer les suivants ni être rejoué indéfiniment : après quelques tentatives, on le déplace dans une **file de lettres mortes** (dead letter queue), qu'un opérateur examinera.

## Kafka avec Spring for Apache Kafka

Kafka est un **journal distribué** : chaque sujet est une suite de messages conservés sur disque pendant une durée configurée, découpée en **partitions**. Un producteur ajoute des messages ; un consommateur lit à sa position, appelée offset, et peut relire le passé. Les consommateurs s'organisent en **groupes** : au sein d'un groupe, chaque partition est lue par une seule instance, ce qui donne le comportement d'une file ; plusieurs groupes lisent chacun l'intégralité du sujet, ce qui donne une diffusion. La **clé** d'un message détermine sa partition : tous les messages d'une même commande, publiés avec la même clé, arrivent dans la même partition et sont donc lus dans l'ordre.

Spring for Apache Kafka fournit `KafkaTemplate` pour produire et `@KafkaListener` pour consommer ; Spring Boot les configure à partir des propriétés `spring.kafka.*` une fois le starter Kafka ajouté.

```yaml
spring:
  kafka:
    bootstrap-servers: localhost:9092
    producer:
      acks: all
    consumer:
      auto-offset-reset: earliest
```

Les messages voyagent en JSON. Plutôt que de dépendre des sérialiseurs JSON de la bibliothèque, dont les noms de classes ont changé avec le passage à Jackson 3, l'exemple suivant garde les sérialiseurs de chaînes configurés par défaut et convertit explicitement avec le `JsonMapper` que Spring Boot 4 auto-configure. Le message est un DTO dédié, distinct de l'événement interne, qui forme un contrat public entre services, au même titre que les DTO du chapitre 9.

```java
public record CommandeConfirmeeMessage(UUID idMessage, long idCommande, String emailClient) {}

@Component
public class PublicationCommandesKafka {

    private static final Logger log = LoggerFactory.getLogger(PublicationCommandesKafka.class);
    private static final String SUJET = "boutique.commandes.confirmees";

    private final KafkaTemplate<String, String> kafka;
    private final JsonMapper json;

    public PublicationCommandesKafka(KafkaTemplate<String, String> kafka, JsonMapper json) {
        this.kafka = kafka;
        this.json = json;
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void publier(CommandeConfirmee evenement) {
        var message = new CommandeConfirmeeMessage(UUID.randomUUID(), evenement.idCommande(),
                evenement.emailClient());
        kafka.send(SUJET, String.valueOf(evenement.idCommande()), json.writeValueAsString(message))
                .whenComplete((resultat, erreur) -> {
                    if (erreur != null) {
                        log.error("Échec de publication pour la commande {}", evenement.idCommande(), erreur);
                    }
                });
    }
}
```

`send` est asynchrone et renvoie un `CompletableFuture` : l'échec doit être traité, au minimum journalisé. Côté service des livraisons, le consommateur appartient au groupe `service-livraisons` ; si ce service tourne en trois instances, les partitions sont réparties entre elles.

```java
@Component
public class ConsommateurCommandesConfirmees {

    private final ServicePreparationColis preparation;
    private final JsonMapper json;

    public ConsommateurCommandesConfirmees(ServicePreparationColis preparation, JsonMapper json) {
        this.preparation = preparation;
        this.json = json;
    }

    @KafkaListener(topics = "boutique.commandes.confirmees", groupId = "service-livraisons")
    public void recevoir(String contenu) {
        CommandeConfirmeeMessage message = json.readValue(contenu, CommandeConfirmeeMessage.class);
        preparation.preparerColis(message.idCommande());
    }
}
```

Par défaut, l'offset est validé après le traitement réussi du message. En cas d'exception, le gestionnaire d'erreurs de Spring for Apache Kafka retente quelques fois puis passe au message suivant. Pour conserver les messages en échec, on déclare un `DefaultErrorHandler` associé à un `DeadLetterPublishingRecoverer`, qui publie le message fautif dans un sujet de lettres mortes ; Spring Boot l'associe aux écouteurs.

```java
@Bean
DefaultErrorHandler gestionnaireErreursKafka(KafkaTemplate<String, String> kafka) {
    var recuperateur = new DeadLetterPublishingRecoverer(kafka);
    return new DefaultErrorHandler(recuperateur, new FixedBackOff(1_000L, 3));
}
```

## RabbitMQ avec Spring AMQP

RabbitMQ suit un autre modèle. Le producteur n'écrit pas dans une file mais dans un **échange** (exchange), avec une **clé de routage** ; des **liaisons** (bindings) relient l'échange à des files selon des règles. Un échange de type `topic` route selon des motifs : la file des e-mails peut recevoir `commande.confirmee`, la file des statistiques tout ce qui correspond à `commande.#`. Chaque file est consommée comme une liste de travail, et un message acquitté disparaît : RabbitMQ ne conserve pas d'historique à relire.

Spring AMQP fournit `RabbitTemplate` et `@RabbitListener` ; Spring Boot déclare automatiquement les échanges, files et liaisons définis comme beans.

```java
@Configuration
public class ConfigurationRabbit {

    public static final String ECHANGE = "boutique.evenements";
    public static final String ECHANGE_LETTRES_MORTES = "boutique.lettres-mortes";
    public static final String FILE_EMAILS = "boutique.emails.commandes-confirmees";

    @Bean
    TopicExchange echangeBoutique() {
        return new TopicExchange(ECHANGE);
    }

    @Bean
    TopicExchange echangeLettresMortes() {
        return new TopicExchange(ECHANGE_LETTRES_MORTES);
    }

    @Bean
    Queue fileEmails() {
        return QueueBuilder.durable(FILE_EMAILS)
                .deadLetterExchange(ECHANGE_LETTRES_MORTES)
                .build();
    }

    @Bean
    Queue fileLettresMortes() {
        return QueueBuilder.durable("boutique.emails.lettres-mortes").build();
    }

    @Bean
    Binding liaisonEmails() {
        return BindingBuilder.bind(fileEmails()).to(echangeBoutique()).with("commande.confirmee");
    }

    @Bean
    Binding liaisonLettresMortes() {
        return BindingBuilder.bind(fileLettresMortes()).to(echangeLettresMortes()).with("#");
    }
}
```

La publication et la consommation reprennent le même principe que pour Kafka.

```java
@Component
public class PublicationCommandesRabbit {

    private final RabbitTemplate rabbit;
    private final JsonMapper json;

    public PublicationCommandesRabbit(RabbitTemplate rabbit, JsonMapper json) {
        this.rabbit = rabbit;
        this.json = json;
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void publier(CommandeConfirmee evenement) {
        var message = new CommandeConfirmeeMessage(UUID.randomUUID(), evenement.idCommande(),
                evenement.emailClient());
        rabbit.convertAndSend(ConfigurationRabbit.ECHANGE, "commande.confirmee", json.writeValueAsString(message));
    }
}

@Component
public class ConsommateurEmails {

    private final ServiceEmails emails;
    private final JsonMapper json;

    public ConsommateurEmails(ServiceEmails emails, JsonMapper json) {
        this.emails = emails;
        this.json = json;
    }

    @RabbitListener(queues = ConfigurationRabbit.FILE_EMAILS)
    public void recevoir(String contenu) {
        CommandeConfirmeeMessage message = json.readValue(contenu, CommandeConfirmeeMessage.class);
        emails.envoyerConfirmationSiAbsente(message.idMessage(), message.idCommande());
    }
}
```

Un piège classique concerne les échecs : par défaut, un message dont l'écouteur lève une exception est remis dans la file, puis relivré aussitôt, en boucle. On active quelques nouvelles tentatives locales et on demande de ne pas remettre en file les messages rejetés, qui partent alors vers l'échange de lettres mortes.

```yaml
spring:
  rabbitmq:
    host: localhost
    listener:
      simple:
        default-requeue-rejected: false
        retry:
          enabled: true
          max-attempts: 3
```

Spring Kafka comme Spring AMQP proposent aussi des convertisseurs de messages JSON prêts à l'emploi, qui évitent la conversion manuelle ; leurs classes ont été adaptées à Jackson 3, et la documentation de la version utilisée indique lesquelles déclarer.

## Choisir, fiabiliser et tester

Le choix entre les deux brokers dépend de l'usage.

| Critère | Kafka | RabbitMQ |
| --- | --- | --- |
| Modèle | journal conservé, relisible | files dont les messages disparaissent une fois acquittés |
| Routage | par sujet et par clé de partition | riche, par échanges, clés et motifs |
| Débit | très élevé, conçu pour les flux massifs | élevé, suffisant pour la plupart des applications |
| Ordre | garanti dans une partition | garanti dans une file avec un seul consommateur |
| Relecture du passé | native, en déplaçant l'offset | absente |
| Cas typique | flux d'événements partagés par de nombreux services, analytique | distribution de tâches, intégrations, routage fin |

Il reste un trou dans les exemples précédents : la publication se fait après la validation, et si l'application s'arrête entre les deux, ou si le broker est indisponible à cet instant, le message est perdu. Le motif **outbox**, introduit au chapitre 19, le comble. Dans la même transaction que la confirmation de commande, on insère une ligne dans une table `outbox` décrivant le message. Un processus distinct, le relais, lit les lignes non publiées, les envoie au broker et les marque comme envoyées. Ce relais peut être une tâche planifiée, ou un outil de capture des changements comme Debezium, qui lit le journal de la base. L'écriture métier et l'intention de publier deviennent atomiques ; en contrepartie, un message peut partir deux fois si le relais s'arrête entre l'envoi et le marquage, ce que les consommateurs idempotents absorbent. Le registre de Spring Modulith associé à l'externalisation implémente exactement ce motif.

Du point de vue de l'architecture du chapitre 22, les rôles sont nets. Un `@KafkaListener` ou un `@RabbitListener` est un **adapter entrant**, comme un contrôleur : il traduit le message en appel d'un cas d'utilisation, ici `preparerColis`. Un éditeur vers un broker est un **adapter sortant** : le domaine publie un événement ou appelle un port, et l'adapter le traduit en message. Le domaine ne dépend ainsi ni de Kafka ni de RabbitMQ.

Pour les tests, les événements en mémoire se vérifient avec `@RecordApplicationEvents`, qui injecte dans le test un objet `ApplicationEvents` listant les événements publiés. Pour les brokers, on démarre un vrai Kafka ou un vrai RabbitMQ dans un conteneur avec Testcontainers, puis on publie et on attend la réception, comme le détaillera le chapitre 32.

Côté Node, l'équivalent d'une file de tâches persistante est souvent BullMQ, appuyé sur Redis.

```typescript
import { Queue, Worker } from "bullmq";

const connection = { host: "localhost", port: 6379 };
const file = new Queue("emails", { connection });
await file.add("confirmation", { idCommande: 42 }, { attempts: 3, backoff: { type: "exponential", delay: 1000 } });

new Worker("emails", async (job) => envoyerConfirmation(job.data.idCommande), { connection });
```

On y retrouve les mêmes notions : persistance hors du processus, nouvelles tentatives, traitement au moins une fois. Spring n'invente rien de fondamental ; il offre des annotations et une configuration par propriétés au-dessus des mêmes principes.

<aside class="key-takeaways">

Les événements applicatifs découplent les traitements d'une même application : on publie un record avec `ApplicationEventPublisher` et on l'écoute avec `@EventListener`, de manière synchrone par défaut, comme un `EventEmitter`, donc dans la transaction de l'éditeur et avec propagation des exceptions. `@Async` rend l'écoute asynchrone et `@TransactionalEventListener` la diffère après la validation, mais l'événement reste en mémoire et se perd si l'application s'arrête. Le registre de publication de Spring Modulith enregistre les événements dans la transaction, les rejoue s'ils n'ont pas abouti et peut les externaliser vers un broker, avec une garantie au moins une fois. Entre services, un broker apporte découplage, absorption des pics et répartition ; Kafka conserve un journal partitionné, lu par des groupes de consommateurs, où la clé garantit l'ordre par partition, tandis que RabbitMQ route des messages par échanges vers des files. Dans tous les cas, les consommateurs sont idempotents, les messages en échec finissent dans une file de lettres mortes, et le motif outbox rend la publication atomique avec les données. Les listeners sont des adapters entrants, les éditeurs des adapters sortants, et on teste avec `@RecordApplicationEvents` et Testcontainers.

</aside>
