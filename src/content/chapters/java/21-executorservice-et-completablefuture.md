---
book: "java"
number: 21
title: "ExecutorService et CompletableFuture"
goal: "Lancer et composer des traitements asynchrones avec CompletableFuture, la Promise de Java."
part: "Concurrence"
---

En front-end, lancer trois appels réseau en parallèle puis attendre leurs résultats tient en une ligne : `await Promise.all([...])`. Le navigateur ou Node gère les connexions, et le code applicatif ne crée aucun thread. En Java, chaque tâche concurrente a besoin d'un thread pour s'exécuter, et la question devient : quels threads, combien, et qui les arrête ? Le chapitre 20 a montré comment créer un `Thread` à la main. Ce chapitre explique pourquoi on ne le fait presque jamais dans du code applicatif, et présente les deux abstractions qui le remplacent : l'`ExecutorService`, qui gère un ensemble de threads réutilisables, et le `CompletableFuture`, l'équivalent le plus proche d'une `Promise`. Il se termine par un tableau de correspondance entre les deux mondes et par les limites de ce style, qui motivent le chapitre 22.

## Pourquoi ne pas créer des threads à la main

Créer un `Thread` par tâche paraît simple, mais pose quatre problèmes. Un thread plateforme correspond à un thread du système d'exploitation : sa création coûte du temps et il réserve de la mémoire pour sa pile. Rien ne limite leur nombre : une rafale de dix mille requêtes crée dix mille threads, et l'application s'effondre sous la mémoire consommée et les changements de contexte. Un `Runnable` ne renvoie aucun résultat et ses exceptions se perdent. Enfin, personne ne sait quels threads tournent encore au moment d'arrêter l'application.

L'interface `ExecutorService`, du paquet `java.util.concurrent`, répond à ces problèmes en séparant **ce qu'il faut faire**, la tâche, de **comment l'exécuter**, les threads. On lui soumet des tâches ; elle les place dans une file et les confie à un ensemble de threads qu'elle crée, réutilise et arrête elle-même. C'est un **pool de threads** : quelques ouvriers permanents qui piochent dans une file de travail.

## Les pools de threads et leur dimensionnement

La classe utilitaire `Executors` fabrique les configurations courantes.

- `Executors.newFixedThreadPool(n)` : exactement `n` threads, et une file d'attente pour les tâches en excès. C'est le choix par défaut.
- `Executors.newSingleThreadExecutor()` : un seul thread, donc des tâches exécutées strictement l'une après l'autre.
- `Executors.newScheduledThreadPool(n)` : exécution différée ou périodique avec `schedule` et `scheduleAtFixedRate`, l'équivalent de `setTimeout` et `setInterval`.
- `Executors.newCachedThreadPool()` : crée autant de threads que nécessaire et réutilise les threads inactifs. Fréquent dans du code ancien, il n'a aucune limite et reproduit le problème de la création à la main sous forte charge.
- `Executors.newVirtualThreadPerTaskExecutor()` : un virtual thread par tâche, présenté au chapitre 22.

La file d'un pool fixe n'est pas bornée : si les tâches arrivent plus vite qu'elles ne sont traitées, elles s'accumulent en mémoire. Pour une file bornée et une politique de rejet explicite, on construit directement un `ThreadPoolExecutor`, la classe qui se cache derrière ces méthodes de fabrique.

Le nombre de threads dépend de la nature des tâches. Une tâche **liée au processeur** (calcul, compression, chiffrement) occupe un cœur en permanence : au-delà du nombre de cœurs, `Runtime.getRuntime().availableProcessors()`, ajouter des threads n'apporte rien et ajoute des changements de contexte. Une tâche **liée aux entrées-sorties** passe l'essentiel de son temps à attendre une base de données ou un service distant ; on peut alors avoir bien plus de threads que de cœurs. Une estimation classique est nombre de cœurs × (1 + temps d'attente ÷ temps de calcul). Avec huit cœurs et des tâches qui attendent 90 ms pour 10 ms de calcul, on obtient 8 × (1 + 9) = 80 threads. Ce chiffre reste un point de départ à valider par la mesure, et une ressource partagée, comme un pool de connexions à la base, impose souvent une limite plus basse.

## Soumettre des tâches et récupérer un Future

La méthode `submit` accepte un `Runnable` ou un `Callable<T>`. Ce dernier est l'interface fonctionnelle `T call() throws Exception` : contrairement à `Runnable`, elle renvoie une valeur et peut lever une exception vérifiée. `submit` renvoie immédiatement un `Future<T>`, une poignée sur le résultat à venir.

```java
ExecutorService executor = Executors.newFixedThreadPool(4);

Future<Facture> futureFacture = executor.submit(() -> facturation.generer(commande));
Future<?> futureEnvoi = executor.submit(() -> notificateur.envoyer(idClient, "Commande reçue"));

preparerBonDeLivraison(commande); // le thread courant continue pendant ce temps

try {
    Facture facture = futureFacture.get(5, TimeUnit.SECONDS); // bloque jusqu'au résultat
    archiver(facture);
} catch (ExecutionException e) {
    // la tâche a levé une exception : la cause réelle est dans getCause()
    throw new FacturationException("Échec de la génération", e.getCause());
} catch (TimeoutException e) {
    futureFacture.cancel(true); // interrompt le thread qui exécute la tâche
    throw new FacturationException("Génération trop lente", e);
} catch (InterruptedException e) {
    Thread.currentThread().interrupt(); // voir le chapitre 20
    throw new FacturationException("Attente interrompue", e);
}
```

Un `Future` ressemble à une promesse, mais en plus pauvre : on ne peut rien lui enchaîner. La seule façon d'obtenir le résultat est `get()`, qui **bloque** le thread appelant. Les exceptions de la tâche sont enveloppées dans une `ExecutionException`, et `get` déclare aussi `InterruptedException`, ce qui alourdit chaque appel. `isDone()` permet de savoir si le résultat est prêt, et `cancel(true)` demande l'interruption de la tâche. La méthode `execute(Runnable)`, héritée de l'interface `Executor`, lance une tâche sans renvoyer de `Future` ; `invokeAll` soumet une collection de `Callable` et attend qu'ils soient tous terminés.

## Arrêter proprement un executor

Les threads d'un pool fixe ne sont pas des threads démons : un executor oublié empêche un programme de se terminer. On l'arrête en deux temps. `shutdown()` refuse les nouvelles tâches mais laisse finir celles qui sont en cours ou en file. `awaitTermination` attend cette fin pendant une durée maximale. `shutdownNow()` interrompt les tâches en cours et renvoie la liste de celles qui n'avaient pas démarré.

```java
executor.shutdown();
try {
    if (!executor.awaitTermination(30, TimeUnit.SECONDS)) {
        executor.shutdownNow(); // on a assez attendu
    }
} catch (InterruptedException e) {
    executor.shutdownNow();
    Thread.currentThread().interrupt();
}
```

Depuis Java 19, `ExecutorService` implémente `AutoCloseable`. Sa méthode `close()` appelle `shutdown()` puis attend la fin de toutes les tâches, et passe à `shutdownNow()` si le thread qui attend est lui-même interrompu. L'executor s'utilise alors avec un try-with-resources, présenté au chapitre 11, ce qui délimite clairement sa durée de vie.

```java
try (var executor = Executors.newFixedThreadPool(8)) {
    commandes.forEach(commande -> executor.submit(() -> expedier(commande)));
} // close() attend ici que toutes les expéditions soient terminées
```

Dans une application Spring, les executors partagés sont des beans gérés par le conteneur, qui les arrête à la fermeture de l'application ; le livre consacré à Spring Boot y revient.

## CompletableFuture, la Promise de Java

Introduit en Java 8, `CompletableFuture<T>` implémente `Future<T>` et l'interface `CompletionStage<T>`, qui définit les opérations d'enchaînement. C'est l'équivalent le plus direct d'une promesse.

```typescript
const nomClient: Promise<string> = chargerClient(idClient).then((client) => client.nom);
```

```java
CompletableFuture<String> nomClient = CompletableFuture
        .supplyAsync(() -> clients.charger(idClient), executor)
        .thenApply(Client::nom);
```

`supplyAsync(Supplier)` exécute le calcul sur un thread de l'executor fourni et renvoie immédiatement un `CompletableFuture` ; `runAsync(Runnable)` fait de même pour une tâche sans résultat. La différence de fond avec JavaScript est qu'aucun moteur n'attend « en arrière-plan » : le calcul occupe réellement un thread du pool, y compris pendant ses attentes réseau. Les fonctions passées à `thenApply` s'exécutent sur le thread qui termine l'étape précédente, ou sur le thread appelant si le résultat est déjà disponible ; les variantes suffixées `Async`, comme `thenApplyAsync`, les confient à un executor.

On peut aussi créer un `CompletableFuture` vide et le compléter plus tard avec `complete(valeur)` ou `completeExceptionally(erreur)`, comme on appelle `resolve` et `reject` dans un `new Promise(...)`. `CompletableFuture.completedFuture(valeur)` et `CompletableFuture.failedFuture(erreur)` correspondent à `Promise.resolve` et `Promise.reject`.

## Enchaîner et combiner

En JavaScript, `then` aplatit automatiquement : si la fonction renvoie une promesse, on obtient une promesse simple. Java distingue deux méthodes, car le typage l'exige. `thenApply` transforme la valeur, comme `map`. `thenCompose` enchaîne une étape qui renvoie elle-même un `CompletableFuture`, comme `flatMap` ou comme deux `await` successifs. Utiliser `thenApply` dans ce cas produirait un `CompletableFuture<CompletableFuture<Paiement>>`.

```java
CompletableFuture<Paiement> paiement = commandes.chargerAsync(idCommande)
        .thenCompose(commande -> paiements.chargerAsync(commande.idPaiement()));
```

`thenAccept` consomme la valeur sans rien renvoyer et `thenRun` exécute une action sans la recevoir. Pour combiner deux calculs **indépendants** lancés en parallèle, on utilise `thenCombine`.

```java
CompletableFuture<Client> client =
        CompletableFuture.supplyAsync(() -> clients.charger(idClient), executor);
CompletableFuture<List<Commande>> historique =
        CompletableFuture.supplyAsync(() -> commandes.parClient(idClient), executor);

CompletableFuture<TableauDeBord> tableau = client.thenCombine(historique, TableauDeBord::new);
```

Pour un nombre quelconque de tâches, `CompletableFuture.allOf(...)` joue le rôle de `Promise.all`, avec une différence d'ergonomie : il renvoie un `CompletableFuture<Void>` qui signale seulement la fin de toutes les tâches. On récupère ensuite les valeurs une par une, sans risque de blocage puisqu'elles sont toutes disponibles.

```java
List<CompletableFuture<Stock>> stocks = produits.stream()
        .map(produit -> CompletableFuture.supplyAsync(() -> entrepot.stock(produit), executor))
        .toList();

CompletableFuture<List<Stock>> tousLesStocks = CompletableFuture
        .allOf(stocks.toArray(CompletableFuture[]::new))
        .thenApply(fin -> stocks.stream().map(CompletableFuture::join).toList());
```

Autre nuance : `Promise.all` échoue dès le premier rejet, alors que le résultat de `allOf` n'est terminé que lorsque toutes les tâches le sont, et en échec si l'une d'elles a échoué. `CompletableFuture.anyOf(...)` se termine avec le premier résultat disponible, succès ou échec, comme `Promise.race`, et renvoie un `CompletableFuture<Object>` qu'il faut convertir. Il n'existe pas d'équivalent direct de `Promise.any`.

## Gérer les erreurs et les délais

`exceptionally` correspond à `catch` : la fonction reçoit l'erreur et fournit une valeur de remplacement. `handle` reçoit à la fois la valeur et l'erreur, dont une seule est non nulle, comme les deux arguments de `then(onFulfilled, onRejected)`. `whenComplete` correspond à `finally` : il observe le résultat sans le modifier.

```java
CompletableFuture<BigDecimal> prix = CompletableFuture
        .supplyAsync(() -> tarification.prixActuel(produit), executor)
        .orTimeout(2, TimeUnit.SECONDS)
        .exceptionally(erreur -> {
            log.warn("Tarification indisponible, prix catalogue utilisé", erreur);
            return produit.prixCatalogue();
        });
```

Depuis Java 9, `orTimeout` termine le `CompletableFuture` en échec avec une `TimeoutException` si le résultat n'est pas arrivé à temps, et `completeOnTimeout(valeur, délai, unité)` le termine avec une valeur par défaut. Comme un `Promise.race` avec un minuteur, aucune des deux n'arrête le calcul sous-jacent, qui continue d'occuper son thread ; même `cancel(true)` n'interrompt pas la tâche d'un `CompletableFuture`. Un détail surprend souvent : l'erreur reçue par `exceptionally` après une étape intermédiaire est enveloppée dans une `CompletionException`, et l'exception d'origine se trouve dans `getCause()`.

## Choisir l'executor, et join ou get

Sans executor explicite, `supplyAsync`, `runAsync` et les variantes `Async` utilisent le **pool commun** `ForkJoinPool.commonPool()`. Ce pool est partagé par toute la JVM, y compris par les streams parallèles du chapitre 17, et il est dimensionné pour le calcul, avec généralement un thread de moins que le nombre de cœurs. Y placer des appels bloquants, comme une requête HTTP ou JDBC, peut l'épuiser et ralentir des parties de l'application sans rapport. La règle est simple : pour toute tâche d'entrées-sorties, on passe un executor dédié en dernier argument.

Pour obtenir le résultat de façon bloquante, `CompletableFuture` propose deux méthodes. `get()` vient de `Future` et déclare les exceptions vérifiées `InterruptedException` et `ExecutionException`. `join()` ne déclare rien et lève une `CompletionException` non vérifiée, ce qui la rend plus pratique dans une lambda ou un stream. `getNow(valeurParDefaut)` renvoie la valeur si elle est prête, sans attendre. Dans un serveur à un thread par requête, bloquer à la fin du traitement pour assembler la réponse est normal ; bloquer à l'intérieur d'une fonction passée à `thenApply` est en revanche un signe de conception à revoir.

## Correspondance et limites

| JavaScript | Java |
| --- | --- |
| `new Promise((resolve, reject) => ...)` | `new CompletableFuture<>()` puis `complete` ou `completeExceptionally` |
| `Promise.resolve(v)` | `CompletableFuture.completedFuture(v)` |
| `Promise.reject(e)` | `CompletableFuture.failedFuture(e)` |
| fonction `async` | `supplyAsync(fournisseur, executor)` |
| `then` avec une valeur | `thenApply` |
| `then` avec une promesse | `thenCompose` |
| `then` sans valeur de retour | `thenAccept` ou `thenRun` |
| `catch` | `exceptionally` |
| `then(succès, échec)` | `handle` |
| `finally` | `whenComplete` |
| `Promise.all` | `allOf` puis `join` sur chaque tâche |
| `Promise.race` | `anyOf` |
| délai avec `Promise.race` | `orTimeout` ou `completeOnTimeout` |
| `await` | `join` ou `get`, qui bloquent le thread |

Ce style a des limites que tout développeur JavaScript a connues avant `async`/`await`. Dès que la logique comporte des conditions, des boucles ou des reprises sur erreur, les chaînes de `thenCompose` deviennent difficiles à lire. Les piles d'appels d'une exception montrent les threads du pool et non le code qui a lancé l'opération, ce qui complique le diagnostic. Les exceptions arrivent enveloppées, un `try`/`catch` ordinaire ne s'applique plus, et le contexte stocké dans des `ThreadLocal` se perd en changeant de thread. JavaScript a résolu ce problème avec `async`/`await`. Java a choisi une autre voie : plutôt que d'ajouter des mots-clés, rendre l'attente bloquante si peu coûteuse qu'on peut de nouveau écrire du code séquentiel. C'est l'objet du chapitre 22.

<aside class="key-takeaways">

On ne crée pas de threads à la main : on soumet des tâches à un `ExecutorService`, qui gère un pool de threads réutilisables, dimensionné selon la nature des tâches, proche du nombre de cœurs pour le calcul et plus large pour les entrées-sorties. `submit` renvoie un `Future` dont le seul moyen d'obtenir le résultat est un `get` bloquant. Un executor s'arrête explicitement, avec `shutdown` et `awaitTermination`, ou depuis Java 19 avec un try-with-resources. `CompletableFuture` est la `Promise` de Java : `thenApply` transforme, `thenCompose` enchaîne, `thenCombine` et `allOf` combinent, `exceptionally` et `handle` gèrent les erreurs, `orTimeout` borne l'attente. Pour les entrées-sorties, on passe toujours un executor dédié plutôt que le pool commun. Ce style reste verbeux et difficile à déboguer, ce qui ouvre la voie aux virtual threads.

</aside>
