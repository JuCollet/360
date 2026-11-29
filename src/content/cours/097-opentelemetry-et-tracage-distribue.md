---
numero: 97
titre: "OpenTelemetry et traçage distribué"
objectif: "Suivre une requête à travers plusieurs services, du navigateur à la base."
partie: "XI"
---

Le chapitre 96 a présenté la trace comme le signal qui montre où le temps est passé pour une requête. Encore faut-il la produire : chaque service doit créer ses spans, transmettre le contexte au suivant, envoyer le tout quelque part, et cela à travers des langages, des bibliothèques et des protocoles différents. Pendant des années, chaque outil de supervision avait ses propres agents et formats, et changer d'outil voulait dire réinstrumenter tout le code. **OpenTelemetry** a mis fin à cette fragmentation en proposant un standard ouvert pour produire et transporter traces, métriques et journaux. Ce chapitre décrit le modèle d'une trace, la propagation du contexte, l'instrumentation automatique et manuelle, le collecteur et l'échantillonnage.

## Une requête, dix services

Dans une architecture de microservices (chapitre 46), une action de l'utilisateur, comme valider un panier, traverse la passerelle, le service des commandes, celui des stocks, celui des paiements, un fournisseur externe, une file et un worker. Chaque service a ses journaux et ses métriques, mais aucun ne voit la requête entière. Quand la validation prend huit secondes, les journaux de chaque service montrent des durées normales ou ambiguës, et il faut reconstruire à la main l'enchaînement des appels à partir des horodatages, ce qui est fragile puisque les horloges des machines divergent (chapitre 69).

Le **traçage distribué** résout ce problème en attribuant un identifiant à la requête dès son entrée, en le transmettant à chaque appel, et en faisant enregistrer par chaque service les opérations qu'il réalise pour cette requête, avec leur parent. Un système central rassemble ensuite ces morceaux en un arbre unique, affiché en cascade.

## Le modèle d'une trace

Une **trace** est un arbre de **spans**. Chaque span porte un identifiant de trace, commun à toute la requête, son propre identifiant, l'identifiant de son parent, un nom, une heure de début et une durée. Il porte aussi un **type** qui précise son rôle : serveur pour une requête reçue, client pour un appel sortant, producteur et consommateur pour l'envoi et la réception d'un message, interne pour une opération locale. Ce type permet aux outils de reconstruire la carte des dépendances entre services.

Un span s'enrichit d'**attributs** (méthode HTTP, route, code de réponse, nom de la base, taille du lot), d'**événements** datés à l'intérieur de sa durée (une exception levée, un nouvel essai) et d'un **statut** : non renseigné, correct ou en erreur. Il peut enfin porter des **liens** vers d'autres spans qui ne sont pas son parent, ce qui sert aux traitements par lots et aux messages asynchrones. La durée d'un span se mesure avec une horloge monotone (chapitre 69), ce qui évite les durées négatives quand l'horloge murale est ajustée.

## Propager le contexte

Pour que les spans de plusieurs services forment une seule trace, le **contexte** de la trace doit voyager avec la requête. Le standard du W3C définit pour cela l'en-tête `traceparent`, que tous les outils modernes comprennent.

```javascript
GET /stocks/reservations HTTP/1.1
Host: stocks.interne.test
traceparent: 00-4bf92f35...0e4736-00f067aa0ba902b7-01
tracestate: fournisseur=valeur
baggage: client.offre=premium
```

L'identifiant de trace est abrégé ici ; décomposé, l'en-tête complet se lit ainsi :

```javascript
version        00
id de trace    4bf92f3577b34da6a3ce929d0e0e4736  (16 octets)
id du parent   00f067aa0ba902b7                  (8 octets)
drapeaux       01                                (échantillonnée)
```

L'en-tête contient donc une version, l'identifiant de trace sur 16 octets, l'identifiant du span appelant, qui deviendra le parent, et des drapeaux dont le dernier bit indique si la trace est échantillonnée. L'en-tête `tracestate` transporte des informations propres à un fournisseur. Le **bagage** transporte des paires clé et valeur choisies par l'application, comme l'offre du client ou l'identifiant d'un test, qui suivent la requête dans tous les services et peuvent être ajoutées aux attributs. Le bagage est transmis à chaque appel, y compris vers des services externes si l'on n'y prend garde : il ne doit contenir ni secret ni donnée personnelle, et rester petit.

La propagation repose sur deux opérations : l'**injection**, qui écrit le contexte dans les en-têtes d'un appel sortant, et l'**extraction**, qui le lit dans une requête entrante pour créer le span serveur comme enfant. Si un seul service de la chaîne n'extrait ou n'injecte pas le contexte, la trace se casse en deux morceaux sans lien.

## OpenTelemetry

**OpenTelemetry**, souvent abrégé OTel, est un projet libre de la fondation qui héberge Kubernetes, né de la fusion de deux projets antérieurs. Il se compose de plusieurs couches. La **spécification** définit les concepts et le comportement. L'**API**, disponible dans chaque langage, sert à créer des spans et des mesures ; elle ne fait rien par elle-même, ce qui permet aux bibliothèques de l'utiliser sans imposer de choix. Le **SDK** implémente l'API : échantillonnage, regroupement en lots, export. Les **bibliothèques d'instrumentation** ajoutent des spans aux frameworks courants. Le protocole **OTLP** transporte les signaux, en gRPC (chapitre 39) ou en HTTP. Le **collecteur** reçoit, transforme et réexpédie.

L'intérêt principal est l'**indépendance vis-à-vis du fournisseur** : on instrumente une fois, avec un standard, et l'on choisit ou change le système de stockage et de visualisation sans toucher au code. Jaeger et Tempo sont des systèmes libres de stockage de traces ; la plupart des services de supervision commerciaux et ceux des fournisseurs de cloud acceptent directement OTLP. Les traces sont le signal le plus mûr du projet ; les métriques le sont aussi, et les journaux s'intègrent surtout en reliant les bibliothèques de journalisation existantes au contexte de trace.

## L'instrumentation automatique

L'essentiel de la valeur vient sans écrire de code. L'**instrumentation automatique** intercepte les bibliothèques courantes (serveur HTTP, client HTTP, pilote JDBC ou PostgreSQL, client Redis, client Kafka) et crée les spans, propage le contexte et renseigne les attributs. En Java, un agent se greffe à la JVM au démarrage ; en Node, un module se charge avant l'application.

```bash
# Java : agent ajouté au démarrage de la JVM
export OTEL_SERVICE_NAME=api-commandes
export OTEL_RESOURCE_ATTRIBUTES=deployment.environment=prod
export OTEL_EXPORTER_OTLP_ENDPOINT=http://collecteur:4318
java -javaagent:/opt/otel/opentelemetry-javaagent.jar \
  -jar app.jar

# Node : instrumentation chargée avant le code
node --import @opentelemetry/auto-instrumentations-node/register \
  dist/serveur.js
```

Toute la configuration passe par des variables d'environnement normalisées, ce qui s'intègre bien aux manifestes Kubernetes (chapitre 85). Dans un cluster, un opérateur peut même injecter l'agent dans les pods à partir d'une simple annotation. Cette instrumentation donne immédiatement la cascade des appels HTTP et des requêtes SQL ; elle ne connaît pas en revanche les étapes métier propres à l'application.

## L'instrumentation manuelle

On complète l'instrumentation automatique par des spans **manuels** autour des opérations métier significatives, et par des attributs métier sur les spans existants.

```javascript
import { trace, SpanStatusCode } from "@opentelemetry/api";

const traceur = trace.getTracer("commandes");

async function validerCommande(cmd: Commande) {
  return traceur.startActiveSpan("valider-commande",
    async (span) => {
      span.setAttribute("commande.lignes", cmd.lignes.length);
      span.setAttribute("commande.montant", cmd.total);
      try {
        await reserverStock(cmd);
        await encaisser(cmd);
        return cmd.id;
      } catch (e) {
        span.recordException(e as Error);
        span.setStatus({ code: SpanStatusCode.ERROR });
        throw e;
      } finally {
        span.end();
      }
    });
}
```

Le span est rendu **actif** : les spans créés par les appels HTTP de `reserverStock` et `encaisser` deviennent automatiquement ses enfants. L'exception est enregistrée comme événement et le statut passe en erreur. Le `finally` garantit que le span se termine, sinon il ne serait jamais exporté. En Java, l'annotation `@WithSpan` produit le même résultat sur une méthode. La règle est de créer des spans pour les étapes qui ont un sens pour l'enquête, pas pour chaque fonction : une trace de deux mille spans est aussi illisible qu'un journal trop bavard.

## Ressource et conventions sémantiques

Chaque signal porte une **ressource** qui décrit son émetteur : nom du service, version, environnement, nom de l'hôte ou du pod, région, zone. Ce sont ces attributs communs qui permettent de relier traces, métriques et journaux et de comparer deux versions pendant un déploiement canari (chapitre 87).

Les **conventions sémantiques** fixent les noms des attributs : `http.request.method`, `http.route`, `http.response.status_code`, `db.system`, `server.address`, `messaging.system`. Grâce à elles, un outil sait qu'un span représente une requête SQL et peut l'afficher en conséquence, quel que soit le langage qui l'a produit. Les attributs métier se nomment avec un préfixe propre à l'organisation pour éviter les collisions. Les règles de cardinalité du chapitre 96 restent valables pour les métriques dérivées des spans : la route modèle, pas l'URL réelle.

## Le collecteur

Les applications peuvent exporter directement vers le système de stockage, mais on intercale presque toujours un **collecteur** OpenTelemetry. Il reçoit les signaux, les traite par une chaîne de processeurs, puis les exporte vers une ou plusieurs destinations.

```yaml
receivers:
  otlp:
    protocols: { grpc: {}, http: {} }
processors:
  memory_limiter: { limit_mib: 512 }
  attributes/nettoyage:
    actions:
      - key: http.request.header.authorization
        action: delete
  batch: {}
exporters:
  otlp/traces:
    endpoint: tempo.observabilite.svc:4317
service:
  pipelines:
    traces:
      receivers: [otlp]
      processors: [memory_limiter, attributes/nettoyage, batch]
      exporters: [otlp/traces]
```

Le collecteur décharge les applications du regroupement et des nouveaux essais, centralise la configuration des destinations, supprime les attributs sensibles avant qu'ils ne quittent l'infrastructure, ajoute les métadonnées Kubernetes et met en œuvre l'échantillonnage en queue. On le déploie souvent en deux niveaux : un **agent** par nœud, en DaemonSet, proche des applications, et une **passerelle** centrale, mise à l'échelle, qui applique les traitements globaux.

## Le contexte dans l'asynchrone

La propagation par en-têtes HTTP couvre les appels synchrones. Pour les **messages**, le producteur injecte le contexte dans les en-têtes du message (chapitre 71), et le consommateur l'extrait. Deux modèles existent alors : rattacher le traitement du message comme enfant du span d'envoi, ce qui donne une trace unique mais parfois très longue dans le temps, ou démarrer une nouvelle trace reliée à l'envoi par un **lien**, ce qui convient aux traitements par lots où un worker consomme cent messages issus de cent traces différentes. L'outbox du chapitre 42 doit stocker le contexte avec l'événement pour que la chaîne ne se rompe pas au relais.

À l'intérieur d'un service, le contexte actif doit suivre l'exécution. En Java, il est attaché au fil d'exécution et doit être transmis explicitement quand le travail passe à un autre fil, par exemple dans un ensemble de fils ; l'agent le fait pour les exécuteurs courants. En Node, le contexte suit la boucle d'événements (chapitre 78) à travers les `await` grâce au stockage local asynchrone, mais certaines bibliothèques à base de rappels le perdent. Une trace où des spans apparaissent comme racines orphelines signale presque toujours une perte de contexte de ce type.

## L'échantillonnage

Conserver chaque trace d'un service à fort trafic coûte cher. L'**échantillonnage en tête** décide au début de la trace, par exemple en gardant 10 % des requêtes selon un calcul sur l'identifiant de trace ; la décision voyage dans le drapeau de `traceparent`, et les services suivants la respectent, ce qui garantit des traces complètes. Il est simple et peu coûteux, mais il décide avant de savoir si la requête sera intéressante : 90 % des erreurs rares sont jetées.

L'**échantillonnage en queue** décide une fois la trace terminée, dans le collecteur qui reçoit tous ses spans : on garde toutes les traces en erreur, toutes celles qui dépassent un seuil de latence, et un petit pourcentage des autres. C'est le meilleur compromis pour l'enquête, au prix d'un collecteur qui garde les spans en mémoire quelques secondes et d'un routage qui envoie tous les spans d'une même trace au même collecteur. Les deux approches se combinent souvent, et les métriques RED se calculent avant l'échantillonnage, pour rester exactes.

## Lire une trace

Une cascade bien instrumentée révèle des motifs reconnaissables. Des appels **en série** vers des services indépendants, qui pourraient partir en parallèle, apparaissent comme un escalier. Le motif **N+1** (chapitre 20) se voit comme une longue suite de spans SQL identiques et courts. Les **nouveaux essais** apparaissent comme plusieurs spans clients pour un même appel, souvent séparés par les délais de l'attente exponentielle (chapitre 43). Un **trou** entre deux spans signale du temps passé dans du code non instrumenté, une attente de verrou, une file d'attente d'un ensemble de connexions ou une pause du ramasse-miettes (chapitre 75).

Les outils agrègent aussi les traces en une **carte des services**, construite à partir des types de spans, et calculent pour chaque arc le débit, les erreurs et la latence. Cette carte révèle souvent des dépendances que personne n'avait documentées.

## Pièges courants

Le premier piège est la **trace cassée** par un service qui ne propage pas le contexte, souvent un mandataire, une passerelle ou une bibliothèque maison. Le deuxième est le **span jamais terminé**, qui n'est jamais exporté. Le troisième est l'**excès de spans** autour de chaque fonction. Le quatrième est l'**attribut sensible** : en-tête d'autorisation, corps de requête, paramètre de requête SQL contenant des données personnelles. Le cinquième est l'**échantillonnage incohérent**, chaque service décidant pour lui-même, qui produit des traces trouées. Le sixième est le nom de service différent d'un environnement à l'autre, qui empêche toute comparaison. Le dernier est d'oublier que l'instrumentation a un coût : elle reste faible, quelques pour cent, mais un exportateur synchrone sans lot peut ralentir chaque requête.

## Côté frontend

La trace la plus complète commence dans le navigateur. Le SDK web d'OpenTelemetry instrumente le chargement du document, les appels `fetch` et `XMLHttpRequest` et les interactions de l'utilisateur, puis injecte `traceparent` dans les requêtes vers l'API. Le span serveur devient enfant du span navigateur, et la cascade montre enfin le temps total vu par l'utilisateur, réseau compris.

```javascript
const fournisseur = new WebTracerProvider({
  resource: resourceFromAttributes({
    "service.name": "monopage-boutique",
  }),
  spanProcessors: [new BatchSpanProcessor(
    new OTLPTraceExporter({ url: "/api/otel/traces" }))],
});
fournisseur.register();
registerInstrumentations({
  instrumentations: [new FetchInstrumentation({
    propagateTraceHeaderCorsUrls: [/api\.exemple\.test/],
  })],
});
```

Deux précautions s'imposent. L'injection de l'en-tête vers une autre origine déclenche une requête de pré-vérification CORS (chapitre 29) : il faut lister explicitement les API autorisées et ajouter `traceparent` aux en-têtes acceptés par le serveur, et ne jamais propager le contexte vers des tiers. L'export se fait vers un point d'entrée de la même origine, relayé par le BFF ou le collecteur, pour éviter d'exposer le collecteur et de subir les bloqueurs de publicité. Le volume doit être échantillonné, et les attributs ne doivent contenir aucune donnée personnelle, comme pour la télémétrie du chapitre 96.

<aside class="retenir">

Le traçage distribué attribue un identifiant à chaque requête, le propage à chaque appel et fait enregistrer par chaque service ses opérations sous forme de spans reliés à leur parent. Un span a un type, des attributs, des événements, un statut et parfois des liens. Le contexte voyage dans l'en-tête `traceparent` du W3C, avec le bagage pour les valeurs applicatives ; une seule rupture d'injection ou d'extraction casse la trace. OpenTelemetry standardise l'API, le SDK, l'instrumentation, le protocole OTLP et le collecteur, et rend l'instrumentation indépendante de l'outil de stockage. L'instrumentation automatique couvre HTTP, SQL et les clients courants ; les spans manuels ajoutent les étapes métier. La ressource et les conventions sémantiques rendent les signaux comparables. Le collecteur regroupe, nettoie, enrichit et échantillonne. Dans l'asynchrone, le contexte passe par les en-têtes des messages et les liens de spans. L'échantillonnage en tête est simple, celui en queue garde les traces intéressantes. Côté navigateur, la trace commence au clic, sous réserve de CORS et de données maîtrisées.

</aside>
