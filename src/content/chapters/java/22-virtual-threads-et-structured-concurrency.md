---
book: "java"
number: 22
title: "Virtual threads et structured concurrency"
goal: "Comprendre ce que changent les virtual threads de Java 21 et quand les utiliser."
part: "Concurrence"
---

Un serveur Node.js sert des milliers de connexions simultanées avec un seul thread, parce que ses attentes réseau ne bloquent rien : elles rendent la main à la boucle d'événements. Un serveur Java classique attribue un thread à chaque requête, ce qui permet un code séquentiel simple, mais chaque requête qui attend une base de données immobilise un thread du système d'exploitation, une ressource coûteuse et limitée. Pendant des années, la seule issue a été la programmation réactive, efficace mais exigeante. Java 21 a apporté une autre réponse : les **virtual threads**, qui conservent le style bloquant tout en tenant la charge comme un serveur Node. Ce chapitre explique le problème des threads plateforme, le prix de la réponse réactive, le fonctionnement des virtual threads, leurs bons usages et leurs pièges, puis deux compléments : les scoped values, finalisées en Java 25, et la concurrence structurée, encore en préversion. Il se termine par une comparaison avec `async`/`await` et par leur activation dans Spring Boot.

## Le plafond des threads plateforme

Jusqu'à Java 21, chaque `Thread` était un **thread plateforme** : une fine enveloppe autour d'un thread du système d'exploitation, dans une correspondance un pour un. Ce thread réserve une pile, de l'ordre du mégaoctet par défaut sur les systèmes 64 bits courants, sa création coûte un appel système, et c'est le noyau qui l'ordonnance. En pratique, une JVM gère confortablement quelques milliers de threads, rarement davantage.

Or la plupart des requêtes d'une application de gestion passent leur temps à attendre. Une requête qui dure 100 ms en consacre peut-être 95 à attendre la base et un service distant. Avec deux cents threads, le serveur plafonne autour de deux mille requêtes par seconde, alors que le processeur reste presque inactif. La **loi de Little** formalise ce constat : le nombre de requêtes en cours est égal au débit multiplié par la durée moyenne. Pour servir dix mille requêtes par seconde de 100 ms, il faut mille requêtes simultanées, donc mille threads ; si un service distant ralentit et que les requêtes durent une seconde, il en faut dix mille. Ce ne sont pas les cœurs qui manquent, ce sont les threads.

## La réponse réactive et son prix

La première réponse de l'écosystème a été la **programmation réactive** : Spring WebFlux, construit sur la bibliothèque Project Reactor, avec des pilotes non bloquants pour la base de données et les appels HTTP. Quelques threads, à peu près un par cœur, font tourner des boucles d'événements, exactement comme Node. Le code manipule des flux asynchrones, `Mono` pour zéro ou un élément et `Flux` pour plusieurs.

```java
public Mono<Recapitulatif> recapitulatif(String idClient) {
    return clients.charger(idClient)
            .zipWith(commandes.parClient(idClient).collectList())
            .map(paire -> new Recapitulatif(paire.getT1(), paire.getT2()));
}
```

Ce modèle tient très bien la charge, mais son coût est élevé. Tout doit être non bloquant : un seul appel JDBC classique ou un `Thread.sleep` égaré fige une boucle d'événements et toutes les requêtes qu'elle sert. Le style contamine toutes les signatures, comme `async` contamine les fonctions JavaScript : c'est le problème de la **coloration des fonctions**. Les piles d'appels deviennent illisibles, le débogage pas à pas perd son sens, et le contexte stocké dans des `ThreadLocal` doit être propagé par des mécanismes dédiés. La programmation réactive garde des usages légitimes, comme le streaming ou la gestion fine de la contre-pression, mais elle est disproportionnée pour une application qui veut simplement tenir plus de requêtes simultanées.

## Les virtual threads

Un **virtual thread** est un `Thread` géré par la JVM et non par le système d'exploitation. Pour s'exécuter, il est **monté** sur un **thread porteur** (carrier thread), un thread plateforme issu d'un pool dédié qui compte par défaut autant de threads que de cœurs. Lorsqu'un virtual thread effectue une opération bloquante prise en charge par le JDK (lecture sur une socket, `Thread.sleep`, attente sur une `BlockingQueue` ou sur un verrou de `java.util.concurrent`), la JVM le **démonte** : elle copie sa pile, généralement petite, dans le tas, et libère le thread porteur pour un autre virtual thread. Quand les données arrivent, le virtual thread est remonté, éventuellement sur un autre porteur, et reprend exactement là où il s'était arrêté.

Pour le développeur, rien ne change : le code appelle une méthode bloquante et obtient son résultat à la ligne suivante. Pour la machine, l'attente ne coûte plus qu'un peu de mémoire dans le tas. Une JVM peut ainsi faire vivre des centaines de milliers, voire des millions de virtual threads. On peut voir le mécanisme comme un `await` implicite placé par la JVM à chaque opération bloquante : elle fait ce que le moteur JavaScript fait à chaque `await`, sans mot-clé ni changement de signature. Les virtual threads sont une fonctionnalité finale depuis Java 21, après deux préversions en Java 19 et 20.

```java
try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
    for (int i = 0; i < 10_000; i++) {
        int numero = i;
        executor.submit(() -> {
            Thread.sleep(Duration.ofSeconds(1)); // simule un appel réseau d'une seconde
            return numero;
        });
    }
} // dix mille tâches terminées en un peu plus d'une seconde
```

Avec un pool fixe de deux cents threads plateforme, le même programme prendrait une cinquantaine de secondes.

## Créer des virtual threads

Plusieurs points d'entrée existent, tous dans l'API standard.

- `Executors.newVirtualThreadPerTaskExecutor()` crée un `ExecutorService` qui démarre un nouveau virtual thread pour chaque tâche. C'est la forme la plus courante, compatible avec tout ce que montre le chapitre 21, y compris `CompletableFuture.supplyAsync(..., executor)`.
- `Thread.startVirtualThread(tache)` démarre directement un virtual thread.
- `Thread.ofVirtual().name("notification-", 0).start(tache)` utilise le constructeur fluide, ici avec des noms numérotés ; `Thread.ofVirtual().factory()` fournit une `ThreadFactory` pour les frameworks qui en attendent une.

```java
Thread envoi = Thread.ofVirtual()
        .name("envoi-facture")
        .start(() -> notificateur.envoyerFacture(idCommande));

envoi.join();
System.out.println(envoi.isVirtual()); // true
```

Un virtual thread est toujours un thread démon et sa priorité ne se règle pas. Pour le reste, c'est un `Thread` ordinaire : `join`, l'interruption, `synchronized` et les règles du modèle mémoire du chapitre 20 s'appliquent à l'identique. Les virtual threads ne suppriment aucune condition de course : ce sont de vrais threads, exécutés en parallèle sur plusieurs porteurs.

## Bons usages : pas de pool, et seulement pour les attentes

Un pool sert à réutiliser une ressource coûteuse. Un virtual thread ne coûte presque rien : on en crée un par tâche et on le laisse disparaître. Le mettre en pool n'apporte aucun gain et réintroduit les limites qu'on cherchait à supprimer. Si le pool servait en réalité à **limiter la concurrence**, par exemple à ne jamais envoyer plus de dix appels simultanés à un service partenaire fragile, on exprime cette limite directement avec un `Semaphore`, que présente le chapitre 23.

```java
private final Semaphore appelsPartenaire = new Semaphore(10);

public Tarif tarif(String reference) throws InterruptedException {
    appelsPartenaire.acquire(); // attend qu'une des dix places se libère
    try {
        return partenaire.tarif(reference);
    } finally {
        appelsPartenaire.release();
    }
}
```

Les virtual threads augmentent le **débit**, pas la vitesse : une requête isolée ne s'exécute pas plus vite. Ils aident quand de nombreuses tâches passent l'essentiel de leur temps à attendre des entrées-sorties. Ils n'aident pas pour du calcul intensif : un virtual thread qui calcule occupe son porteur sans jamais le libérer, et le nombre de cœurs reste la limite. Pour ces tâches, un pool fixe dimensionné sur le nombre de cœurs reste le bon outil. Enfin, les ressources en aval ne disparaissent pas : avec dix mille requêtes simultanées et un pool de vingt connexions à la base, c'est ce pool qui devient le goulot d'étranglement.

## L'épinglage

Un virtual thread est **épinglé** (pinned) quand il ne peut pas être démonté pendant une opération bloquante : il immobilise alors son porteur, et si tous les porteurs sont épinglés, l'application cesse d'avancer. Les appels de méthodes natives en sont une cause durable. Une autre cause concernait les versions 21 à 23 : un blocage à l'intérieur d'un bloc ou d'une méthode `synchronized` épinglait le virtual thread, car le verrou était associé au thread porteur. La recommandation de l'époque était de remplacer `synchronized` par un `ReentrantLock` autour des opérations d'entrées-sorties, et on retrouve cette modification dans de nombreuses bibliothèques et bases de code.

Java 24 a revu l'implémentation des moniteurs pour que `synchronized` ne provoque plus d'épinglage dans la grande majorité des cas. Sur une version récente, ce n'est donc plus une raison de réécrire du code ; sur Java 21, la précaution reste pertinente. Dans tous les cas, l'enregistreur d'événements de la JVM (JFR) signale les épinglages, ce qui permet de vérifier plutôt que de supposer.

## ThreadLocal et scoped values

`ThreadLocal` fonctionne avec les virtual threads, mais deux de ses usages perdent leur sens. Avec des millions de threads, une valeur par thread multiplie la mémoire consommée. Et l'astuce consistant à mettre en cache un objet coûteux par thread, fréquente avec les pools, ne sert plus à rien puisque chaque virtual thread ne vit que le temps d'une tâche. Le chapitre 20 a aussi montré la fragilité de `set` et `remove`.

Les **scoped values**, finalisées en Java 25 après plusieurs préversions, offrent une alternative. Une `ScopedValue` est liée à une valeur pour la durée d'un appel, lisible par tout le code appelé, immuable pendant ce temps, et automatiquement oubliée à la sortie. Elle est aussi transmise aux sous-tâches de la concurrence structurée.

```java
public final class ContexteRequete {
    public static final ScopedValue<String> ID_CORRELATION = ScopedValue.newInstance();
}

// à l'entrée de la requête
ScopedValue.where(ContexteRequete.ID_CORRELATION, idCorrelation)
        .run(() -> traitement.executer(commande));

// n'importe où plus bas dans la pile d'appels
String id = ContexteRequete.ID_CORRELATION.get();
```

Le parallèle avec `AsyncLocalStorage.run(valeur, callback)` de Node est presque exact. Les frameworks reposent encore largement sur `ThreadLocal` et la transition sera progressive ; dans du code nouveau sur Java 25, on privilégie les scoped values.

## La concurrence structurée

Avec un executor ou des `CompletableFuture`, les sous-tâches échappent à la méthode qui les lance. Si l'une échoue, les autres continuent pour rien ; si la méthode est interrompue, ses sous-tâches ne le sont pas ; rien n'oblige à attendre leur fin. La **concurrence structurée** applique aux threads le principe de la programmation structurée : la durée de vie des sous-tâches est confinée à un bloc de code. Quand le bloc se termine, toutes ses sous-tâches sont terminées. Si l'une échoue, les autres sont annulées, et l'erreur remonte au code parent. Les thread dumps montrent en plus la hiérarchie entre tâche parente et sous-tâches.

L'API correspondante, `StructuredTaskScope`, est en préversion depuis Java 21 et a été remaniée plusieurs fois ; elle reste en préversion en Java 25, exige l'option `--enable-preview` et peut encore changer. L'exemple suivant utilise la forme de Java 25 et sert surtout à illustrer les principes. Des articles plus anciens montrent une autre forme, construite avec `new StructuredTaskScope.ShutdownOnFailure()`.

```java
// API en préversion (Java 25, --enable-preview) : susceptible de changer
Recapitulatif recapitulatif(String idClient) throws InterruptedException {
    try (var scope = StructuredTaskScope.open()) {
        Subtask<Client> client = scope.fork(() -> clients.charger(idClient));
        Subtask<List<Commande>> historique = scope.fork(() -> commandes.parClient(idClient));

        scope.join(); // attend les deux ; si l'une échoue, l'autre est annulée et join lève une exception

        return new Recapitulatif(client.get(), historique.get());
    }
}
```

Chaque `fork` démarre la sous-tâche dans un nouveau virtual thread. Le code reste séquentiel et lisible, l'équivalent de `Promise.all` accompagné d'un `AbortController` qui annulerait automatiquement les requêtes restantes au premier échec.

## Comparaison avec async/await, et activation dans Spring Boot

| Aspect | `async`/`await` en JavaScript | Virtual threads en Java |
| --- | --- | --- |
| Marquage dans le code | `await` explicite à chaque attente | aucun, l'appel bloquant suffit |
| Signatures | `async` se propage aux appelants | inchangées |
| Pendant l'attente | la fonction rend la main à la boucle d'événements | le virtual thread est démonté de son porteur |
| Exécution | un seul thread | plusieurs porteurs en parallèle sur plusieurs cœurs |
| État partagé | indivisible entre deux `await` | exposé aux conditions de course, voir chapitres 20 et 23 |
| Piles d'appels | reconstituées par le moteur | piles ordinaires et lisibles |

Dans Spring Boot, à partir de la version 3.2 et sur Java 21 ou plus, la propriété `spring.threads.virtual.enabled=true` fait traiter les requêtes du serveur web embarqué par des virtual threads, ainsi que plusieurs exécuteurs gérés par Spring. Le code des contrôleurs et des services ne change pas : c'est tout l'intérêt de l'approche. Le livre consacré à Spring Boot détaille ce réglage, ses effets sur les pools de connexions et la façon de mesurer le gain.

<aside class="key-takeaways">

Un thread plateforme correspond à un thread du système, coûteux et limité à quelques milliers, alors que les applications de gestion passent l'essentiel de leur temps à attendre. La programmation réactive résout ce problème au prix d'un code non bloquant partout, difficile à lire et à déboguer. Les virtual threads de Java 21 sont démontés de leur thread porteur pendant les attentes, ce qui permet d'en créer des millions tout en écrivant du code bloquant ordinaire. On en crée un par tâche, sans pool, on limite la concurrence avec un `Semaphore`, et on les réserve aux tâches d'entrées-sorties. L'épinglage dû à `synchronized` a été largement corrigé en Java 24, les scoped values finalisées en Java 25 remplacent avantageusement `ThreadLocal`, et la concurrence structurée, encore en préversion, confine la durée de vie des sous-tâches à un bloc. Dans Spring Boot, une propriété suffit à les activer.

</aside>
