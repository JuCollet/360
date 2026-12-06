---
book: "spring-boot"
number: 29
title: "WebSocket"
goal: "Construire une communication temps réel entre un front et un backend Spring."
part: "Au-delà du CRUD"
---

Le modèle requête et réponse de HTTP a une limite évidente : le serveur ne parle que lorsqu'on l'interroge. Pour afficher en direct le statut d'une commande qui passe de « préparée » à « expédiée », le tableau de bord des stocks pendant une vente flash ou la conversation avec le service client, interroger le serveur toutes les cinq secondes gaspille des requêtes et ajoute du retard. Côté front, on connaît les alternatives : l'API `WebSocket` du navigateur, `socket.io`, ou `EventSource` pour les Server-Sent Events. Ce chapitre montre comment le backend Spring tient l'autre bout de la connexion. On verra d'abord le WebSocket brut, puis STOMP, le protocole de messagerie que Spring privilégie au-dessus de WebSocket, la sécurité, la montée en charge sur plusieurs instances, et enfin `SseEmitter`, alternative plus simple quand le serveur est le seul à parler.

## Rappel côté navigateur

Une connexion WebSocket commence par une requête HTTP ordinaire, la **poignée de main** (handshake), qui demande à passer au protocole WebSocket avec l'en-tête `Upgrade: websocket`. Si le serveur accepte, il répond 101 et la même connexion TCP devient un canal bidirectionnel, permanent, où chaque côté envoie des messages, appelés trames, quand il le souhaite.

```typescript
const socket = new WebSocket("wss://boutique.exemple/ws/stocks");

socket.addEventListener("open", () => socket.send(JSON.stringify({ type: "abonnement", categorie: "chaussures" })));
socket.addEventListener("message", (evenement) => {
  const stock = JSON.parse(evenement.data) as StockModifie;
  mettreAJourTableau(stock);
});
socket.addEventListener("close", (evenement) => console.info("Connexion fermée", evenement.code));
```

L'API du navigateur est minimale : elle transporte du texte ou du binaire, sans notion de canal, de destinataire ni d'accusé de réception, et ne se reconnecte pas toute seule. `socket.io` comble ces manques, avec des salles, des acquittements, une reconnexion automatique et un repli sur le long polling. Mais `socket.io` n'est **pas du WebSocket pur** : il utilise son propre protocole, transporté par WebSocket ou par HTTP. Un client `socket.io` ne peut pas dialoguer avec un serveur WebSocket standard, et inversement ; un backend Spring ne parle pas `socket.io` sans bibliothèque tierce. L'équivalent Spring de ce que `socket.io` apporte est STOMP, avec un client JavaScript dédié.

## Cas d'usage et alternatives

WebSocket se justifie quand les échanges sont fréquents, à faible latence, et surtout **dans les deux sens** : messagerie et support client, édition collaborative, tableaux de bord interactifs, ou jeu de quiz multijoueur en temps réel, où chaque joueur envoie ses réponses et reçoit aussitôt le classement mis à jour. Pour beaucoup d'autres besoins, une technique plus simple suffit.

| Technique | Sens | Points forts | Limites |
| --- | --- | --- | --- |
| Polling régulier | client vers serveur | trivial, compatible avec tout, mise en cache possible | retard et requêtes inutiles |
| Long polling | serveur vers client, par requêtes successives | fonctionne partout, sans protocole particulier | une requête par message, complexe à bien faire |
| Server-Sent Events | serveur vers client | HTTP standard, reconnexion automatique, simple côté serveur | unidirectionnel, texte uniquement |
| WebSocket | bidirectionnel | latence minimale, faible surcoût par message | connexion permanente à gérer, sécurité et montée en charge plus délicates |

Pour le suivi d'une commande, le serveur est le seul à parler : SSE suffit, comme on le verra en fin de chapitre. Côté front, le polling de TanStack Query avec `refetchInterval` reste d'ailleurs une option honorable quand quelques secondes de retard sont acceptables.

## WebSocket brut dans Spring

Le module WebSocket de Spring s'ajoute avec le starter WebSocket de Spring Boot. Au plus bas niveau, on écrit un `WebSocketHandler`, le plus souvent en héritant de `TextWebSocketHandler`, et on le déclare sur un chemin. Voici la diffusion des variations de stock vers le tableau de bord de l'administration.

```java
public record StockModifie(long idProduit, String reference, int quantiteDisponible) {}

@Component
public class DiffusionStocks extends TextWebSocketHandler {

    private static final Logger log = LoggerFactory.getLogger(DiffusionStocks.class);

    private final Map<String, WebSocketSession> sessions = new ConcurrentHashMap<>();
    private final JsonMapper json;

    public DiffusionStocks(JsonMapper json) {
        this.json = json;
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) {
        sessions.put(session.getId(), new ConcurrentWebSocketSessionDecorator(session, 5_000, 64 * 1024));
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus statut) {
        sessions.remove(session.getId());
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) {
        log.debug("Message ignoré de {} : {}", session.getId(), message.getPayload());
    }

    @TransactionalEventListener
    public void diffuser(StockModifie evenement) {
        var trame = new TextMessage(json.writeValueAsString(evenement));
        for (WebSocketSession session : sessions.values()) {
            try {
                session.sendMessage(trame);
            } catch (IOException e) {
                log.warn("Envoi impossible vers la session {}", session.getId(), e);
            }
        }
    }
}

@Configuration
@EnableWebSocket
public class ConfigurationWebSocket implements WebSocketConfigurer {

    private final DiffusionStocks diffusionStocks;

    public ConfigurationWebSocket(DiffusionStocks diffusionStocks) {
        this.diffusionStocks = diffusionStocks;
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(diffusionStocks, "/ws/stocks")
                .setAllowedOrigins("https://admin.boutique.exemple");
    }
}
```

Plusieurs points méritent l'attention. Le handler est un singleton partagé par toutes les connexions : le **registre des sessions** est une `ConcurrentHashMap`, car connexions et déconnexions surviennent depuis plusieurs threads, et on le nettoie à chaque fermeture pour ne pas garder de sessions mortes. L'événement `StockModifie`, publié par le service des stocks selon le mécanisme du chapitre 28, n'est diffusé qu'après la validation de la transaction. Surtout, une `WebSocketSession` **n'accepte pas les envois concurrents** : deux threads qui écrivent en même temps sur la même session provoquent une erreur. Le décorateur `ConcurrentWebSocketSessionDecorator` sérialise les envois et protège contre les clients lents, avec un délai maximal d'envoi et une taille maximale de tampon ; au-delà, la session est fermée plutôt que de bloquer la diffusion vers tous les autres.

Ce niveau convient à un protocole simple et maîtrisé. Dès qu'il faut des canaux, des destinataires individuels ou des messages de types variés, on réinvente vite un protocole : c'est le rôle de STOMP.

## STOMP sur WebSocket

STOMP (Simple Text Oriented Messaging Protocol) est un protocole de messagerie textuel, proche de HTTP dans sa forme, qui définit des commandes comme `CONNECT`, `SUBSCRIBE`, `SEND` et `MESSAGE`, chacune vers une **destination**. Spring l'utilise au-dessus de WebSocket et fournit un broker de messages intégré qui route les messages entre les clients et l'application.

```java
@Configuration
@EnableWebSocketMessageBroker
public class ConfigurationStomp implements WebSocketMessageBrokerConfigurer {

    @Override
    public void registerStompEndpoints(StompEndpointRegistry registry) {
        registry.addEndpoint("/ws").setAllowedOrigins("https://boutique.exemple");
    }

    @Override
    public void configureMessageBroker(MessageBrokerRegistry registry) {
        registry.setApplicationDestinationPrefixes("/app");
        registry.enableSimpleBroker("/topic", "/queue");
    }
}
```

L'endpoint `/ws` est l'adresse de la poignée de main. Les destinations se répartissent selon leur préfixe. Un message envoyé par le client vers `/app/...` est dirigé vers une méthode de l'application. Une destination `/topic/...` ou `/queue/...` est gérée par le broker : les clients s'y abonnent et reçoivent tout ce qui y est publié. Par convention, `/topic` désigne une diffusion à plusieurs abonnés et `/queue` des messages destinés à un utilisateur. Les méthodes d'application s'écrivent comme des contrôleurs, avec `@MessageMapping`.

```java
public record MessageSupportRecu(String texte) {}

public record MessageSupport(long idConversation, String auteur, String texte, Instant envoyeLe) {}

@Controller
public class ControleurSupport {

    private final ServiceSupport support;

    public ControleurSupport(ServiceSupport support) {
        this.support = support;
    }

    @MessageMapping("/support/{idConversation}")
    @SendTo("/topic/support/{idConversation}")
    public MessageSupport envoyer(@DestinationVariable long idConversation, MessageSupportRecu recu, Principal auteur) {
        support.enregistrer(idConversation, auteur.getName(), recu.texte());
        return new MessageSupport(idConversation, auteur.getName(), recu.texte(), Instant.now());
    }
}
```

Le client envoie vers `/app/support/42` ; Spring appelle la méthode, convertit le corps JSON en record grâce à Jackson, injecte l'utilisateur authentifié, puis publie la valeur de retour vers `/topic/support/42`, que l'agent et le client écoutent. Le parallèle avec un contrôleur REST du chapitre 8 est voulu : `@MessageMapping` remplace `@PostMapping`, `@DestinationVariable` remplace `@PathVariable`. Une exception peut être traitée par une méthode `@MessageExceptionHandler`, à la manière d'un `@ExceptionHandler`.

## Pousser depuis un service et consommer côté front

Le cas le plus fréquent n'est pas la réponse à un message du client, mais une notification déclenchée côté serveur. `SimpMessagingTemplate`, injectable partout, publie vers n'importe quelle destination, et vers un utilisateur précis avec `convertAndSendToUser`.

```java
public record StatutCommandeModifie(long idCommande, String identifiantClient, StatutCommande nouveauStatut) {}

public record NotificationCommande(long idCommande, StatutCommande statut) {}

@Component
public class NotificationsSuiviCommande {

    private final SimpMessagingTemplate messagerie;

    public NotificationsSuiviCommande(SimpMessagingTemplate messagerie) {
        this.messagerie = messagerie;
    }

    @TransactionalEventListener
    public void notifier(StatutCommandeModifie evenement) {
        messagerie.convertAndSendToUser(evenement.identifiantClient(), "/queue/commandes",
                new NotificationCommande(evenement.idCommande(), evenement.nouveauStatut()));
    }
}
```

Le message part vers toutes les sessions de cet utilisateur, et vers elles seulement : le client s'abonne à `/user/queue/commandes`, et Spring traduit cette destination en une destination propre à chaque session. Côté front, la bibliothèque `@stomp/stompjs` fournit le client.

```typescript
import { Client } from "@stomp/stompjs";

const client = new Client({
  brokerURL: "wss://boutique.exemple/ws",
  connectHeaders: { Authorization: `Bearer ${jeton}` },
  reconnectDelay: 5000,
  onConnect: () => {
    client.subscribe("/user/queue/commandes", (message) => {
      const notification = JSON.parse(message.body) as NotificationCommande;
      queryClient.invalidateQueries({ queryKey: ["commandes", notification.idCommande] });
    });
    client.subscribe("/topic/support/42", (message) => ajouterMessage(JSON.parse(message.body)));
  },
});

client.activate();

function envoyerAuSupport(texte: string) {
  client.publish({ destination: "/app/support/42", body: JSON.stringify({ texte }) });
}
```

La reconnexion automatique est assurée par `reconnectDelay`. Plutôt que de recopier les données reçues dans un état local, la notification invalide ici la requête TanStack Query correspondante, qui se recharge par l'API REST : le canal temps réel signale un changement, l'API reste la source de vérité. Ce choix évite aussi de perdre des données lors d'une coupure, puisqu'un rechargement complet a lieu au retour.

## Sécurité

La poignée de main étant une requête HTTP, elle traverse la chaîne de filtres de Spring Security du chapitre 24, et une session authentifiée par cookie y est reconnue. Mais l'API `WebSocket` du navigateur **ne permet pas d'ajouter d'en-tête** à cette requête : impossible d'y placer le `Authorization: Bearer` du chapitre 25. Trois solutions existent. Un cookie de session fonctionne, mais impose les protections CSRF du chapitre 26. Un jeton dans l'URL, en paramètre de requête, est simple mais risque de finir dans les journaux des serveurs et des proxys ; on le réserve à un jeton à usage unique et de courte durée. La solution la plus propre avec STOMP consiste à transmettre le JWT dans les en-têtes de la trame `CONNECT`, comme le fait le client ci-dessus, et à le vérifier avec un intercepteur du canal entrant.

```java
@Configuration
@EnableWebSocketMessageBroker
public class ConfigurationStomp implements WebSocketMessageBrokerConfigurer {

    private final JwtDecoder decodeurJwt;

    public ConfigurationStomp(JwtDecoder decodeurJwt) {
        this.decodeurJwt = decodeurJwt;
    }

    // registerStompEndpoints et configureMessageBroker comme précédemment

    @Override
    public void configureClientInboundChannel(ChannelRegistration registration) {
        registration.interceptors(new ChannelInterceptor() {
            @Override
            public Message<?> preSend(Message<?> message, MessageChannel canal) {
                StompHeaderAccessor entetes = MessageHeaderAccessor.getAccessor(message, StompHeaderAccessor.class);
                if (entetes != null && StompCommand.CONNECT.equals(entetes.getCommand())) {
                    String autorisation = entetes.getFirstNativeHeader("Authorization");
                    if (autorisation == null || !autorisation.startsWith("Bearer ")) {
                        throw new BadCredentialsException("Jeton absent");
                    }
                    Jwt jwt = decodeurJwt.decode(autorisation.substring("Bearer ".length()));
                    entetes.setUser(new JwtAuthenticationToken(jwt));
                }
                return message;
            }
        });
    }
}
```

L'utilisateur associé à la session est ensuite celui qu'on retrouve dans le paramètre `Principal` des méthodes `@MessageMapping` et dans les destinations `/user`. Spring Security propose aussi une sécurité au niveau des messages, qui autorise ou refuse l'envoi et l'abonnement selon la destination ; sa documentation détaille ses règles, notamment ses exigences CSRF sur la trame `CONNECT`. Il faut enfin **vérifier l'origine**. Un site malveillant peut ouvrir une connexion WebSocket vers la boutique depuis le navigateur d'un client connecté, cookies compris : c'est le détournement de WebSocket intersite. CORS ne s'applique pas à WebSocket ; seule la vérification de l'en-tête `Origin` lors de la poignée de main protège, d'où `setAllowedOrigins` avec une liste explicite. Spring n'autorise par défaut que la même origine.

## Montée en charge

Avec le broker simple, les abonnements vivent **dans la mémoire** de chaque instance. Si l'application tourne en trois instances, un client connecté à l'instance A ne reçoit pas un message publié par l'instance B. Deux solutions existent. La première remplace le broker simple par un **relais** vers un broker externe qui parle STOMP, comme RabbitMQ avec son greffon STOMP, grâce à `registry.enableStompBrokerRelay("/topic", "/queue")` : toutes les instances partagent alors les mêmes destinations. La seconde garde le broker simple et fait circuler les événements entre instances par un système de publication partagé, comme Kafka ou Redis, vu au chapitre 28 : chaque instance consomme tous les événements et les pousse à ses propres clients. Dans ce cas, chaque instance doit lire l'intégralité du flux, et donc utiliser un groupe de consommateurs qui lui est propre.

Le répartiteur de charge doit accepter la montée en protocole et des connexions longues, sans les couper au bout de trente secondes d'inactivité ; les battements de cœur de STOMP, des trames vides échangées régulièrement, maintiennent la connexion active. Les sessions collantes ne sont nécessaires qu'avec un repli sur HTTP comme SockJS, où plusieurs requêtes successives doivent atteindre la même instance ; une connexion WebSocket, elle, reste par nature sur l'instance qui l'a acceptée. Un redéploiement coupe toutes les connexions d'une instance : les clients doivent savoir se reconnecter et se resynchroniser, ce que fait l'invalidation TanStack Query présentée plus haut.

Côté ressources, une connexion WebSocket inactive n'occupe pas de thread sur un serveur comme Tomcat : seule l'arrivée d'un message mobilise un thread. Le traitement des messages STOMP passe par des canaux dotés de leurs propres exécuteurs, qu'on dimensionne selon la charge. Les threads virtuels, activés par `spring.threads.virtual.enabled`, rendent peu coûteux un traitement bloquant, comme un accès à la base dans une méthode `@MessageMapping`, mais ne dispensent pas de surveiller la mémoire consommée par des dizaines de milliers de sessions et leurs tampons.

## SSE avec SseEmitter

Quand seul le serveur parle, les Server-Sent Events offrent une solution plus légère. C'est une simple réponse HTTP de type `text/event-stream`, jamais terminée, dans laquelle le serveur écrit des événements au fil de l'eau. Le navigateur fournit `EventSource`, qui se reconnecte automatiquement. Spring MVC propose `SseEmitter`.

```java
@RestController
public class ControleurSuiviCommande {

    private final RegistreFluxSuivi registre;

    public ControleurSuiviCommande(RegistreFluxSuivi registre) {
        this.registre = registre;
    }

    @GetMapping(path = "/api/commandes/{id}/suivi", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter suivre(@PathVariable long id) {
        return registre.ouvrir(id);
    }
}

@Component
public class RegistreFluxSuivi {

    private final Map<Long, List<SseEmitter>> abonnes = new ConcurrentHashMap<>();

    public SseEmitter ouvrir(long idCommande) {
        var emetteur = new SseEmitter(Duration.ofMinutes(30).toMillis());
        abonnes.computeIfAbsent(idCommande, id -> new CopyOnWriteArrayList<>()).add(emetteur);
        Runnable retirer = () -> {
            List<SseEmitter> liste = abonnes.get(idCommande);
            if (liste != null) {
                liste.remove(emetteur);
            }
        };
        emetteur.onCompletion(retirer);
        emetteur.onTimeout(retirer);
        emetteur.onError(erreur -> retirer.run());
        return emetteur;
    }

    @TransactionalEventListener
    public void publier(StatutCommandeModifie evenement) {
        for (SseEmitter emetteur : abonnes.getOrDefault(evenement.idCommande(), List.of())) {
            try {
                emetteur.send(SseEmitter.event().name("statut").data(evenement.nouveauStatut()));
            } catch (IOException e) {
                emetteur.completeWithError(e);
            }
        }
    }
}
```

```typescript
const source = new EventSource("/api/commandes/42/suivi", { withCredentials: true });
source.addEventListener("statut", (evenement) => afficherStatut(JSON.parse(evenement.data)));
```

La méthode du contrôleur rend la main aussitôt : la requête reste ouverte de manière asynchrone, sans bloquer de thread entre deux envois. Les rappels `onCompletion`, `onTimeout` et `onError` nettoient le registre. Les contrôles d'accès du chapitre 26 s'appliquent comme pour toute requête GET, à condition de reposer sur un cookie, car `EventSource` ne permet pas non plus d'ajouter d'en-tête. Les mêmes contraintes de montée en charge que pour le broker simple s'appliquent : le registre est local à l'instance. Le chapitre 31 montrera que WebFlux exprime ces flux de façon encore plus naturelle.

## Tester et situer dans l'architecture

Un test d'intégration démarre l'application sur un port aléatoire avec `@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)`, puis connecte un vrai client : `WebSocketStompClient` pour STOMP, ou un `StandardWebSocketClient` pour un handler brut. Le test s'abonne, déclenche l'action, puis attend le message avec un délai, par exemple à l'aide d'une file bloquante. La logique métier, elle, se teste sans WebSocket, puisque les méthodes `@MessageMapping` et les écouteurs se contentent d'appeler des services. Le chapitre 32 replacera ces tests dans une stratégie complète.

Dans l'architecture du chapitre 22, l'endpoint WebSocket et les méthodes `@MessageMapping` sont des **adapters entrants**, au même titre que les contrôleurs REST : ils traduisent des messages en appels de cas d'utilisation. Les composants qui poussent des notifications, avec `SimpMessagingTemplate` ou `SseEmitter`, jouent le rôle d'adapters sortants : le domaine publie un événement ou appelle un port de notification, sans savoir si le client est relié par WebSocket, SSE ou e-mail.

<aside class="key-takeaways">

WebSocket transforme une requête HTTP en canal bidirectionnel permanent ; `socket.io` utilise son propre protocole et ne dialogue pas avec un serveur WebSocket standard. Spring permet d'écrire un `TextWebSocketHandler` brut, qui oblige à gérer un registre de sessions concurrent et à sérialiser les envois avec `ConcurrentWebSocketSessionDecorator`, ou d'utiliser STOMP avec `@EnableWebSocketMessageBroker` : les messages vers `/app` atteignent les méthodes `@MessageMapping`, les abonnements à `/topic` et `/queue` sont servis par le broker, et `SimpMessagingTemplate` pousse des messages depuis n'importe quel service, y compris vers un utilisateur précis. Côté front, `@stomp/stompjs` gère abonnements et reconnexion, et une notification qui invalide une requête TanStack Query garde l'API REST comme source de vérité. La sécurité passe par l'authentification à la poignée de main ou dans la trame `CONNECT`, et par une liste explicite d'origines autorisées. En plusieurs instances, le broker simple ne suffit plus : on relaie vers un broker externe ou on partage les événements entre instances. Quand seul le serveur parle, `SseEmitter` et `EventSource` offrent une solution plus simple, sur du HTTP standard.

</aside>
