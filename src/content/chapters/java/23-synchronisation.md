---
book: "java"
number: 23
title: "Synchronisation"
goal: "Protéger un état partagé avec synchronized, les locks, les atomics et les collections concurrentes."
part: "Concurrence"
---

En JavaScript, protéger un état partagé est rarement nécessaire : un seul thread exécute le code, et seul un `await` placé au milieu d'une opération peut laisser un autre traitement s'intercaler. Les rares bibliothèques de mutex asynchrones servent justement à protéger une séquence qui traverse un `await`. En Java, le chapitre 20 a montré que `compteur++` ou un « vérifier puis agir » sur un stock sont corrompus dès que deux threads les exécutent en même temps. Ce chapitre présente les outils qui rendent ces opérations sûres : le mot-clé `synchronized`, les verrous explicites, les variables atomiques, les collections concurrentes et quelques outils de coordination. Il décrit aussi l'interblocage, le piège propre aux verrous, et propose une hiérarchie des solutions, de la plus sûre à la plus délicate. Il rappelle enfin que tous ces outils s'arrêtent aux frontières d'une JVM.

## La section critique

Une **section critique** est une portion de code qui accède à un état partagé et qui doit s'exécuter comme un tout indivisible, par un seul thread à la fois. Reprenons la réservation de stock.

```java
public class Stock {

    private int disponible;

    public boolean reserver(int quantite) {
        if (disponible >= quantite) { // vérifier
            disponible -= quantite;   // puis agir
            return true;
        }
        return false;
    }
}
```

Le test et la décrémentation forment une section critique : si deux threads passent le test avant que l'un d'eux ne décrémente, le stock devient négatif. Protéger une section critique apporte deux garanties distinctes. L'**exclusion mutuelle** empêche deux threads d'y entrer en même temps, ce qui rend la séquence atomique. La **visibilité**, au sens du modèle mémoire du chapitre 20, garantit que le thread qui entre voit tout ce qu'a écrit le thread précédent avant de sortir. Un outil de synchronisation qui n'apporterait que la première serait insuffisant.

## synchronized

Le mot-clé `synchronized` est l'outil historique et le plus simple. Chaque objet Java possède un verrou intrinsèque, appelé **moniteur**. Une méthode `synchronized` prend le moniteur de `this` (ou de la classe pour une méthode `static`) ; un bloc `synchronized (objet)` prend celui de l'objet indiqué. Un seul thread à la fois détient un moniteur ; les autres attendent dans l'état `BLOCKED`.

```java
public class Stock {

    private final Object verrou = new Object();
    private int disponible;

    public boolean reserver(int quantite) {
        synchronized (verrou) {
            if (disponible < quantite) {
                return false;
            }
            disponible -= quantite;
            return true;
        }
    }

    public int disponible() {
        synchronized (verrou) { // la lecture aussi, pour la visibilité
            return disponible;
        }
    }
}
```

Plusieurs points méritent attention. Le verrou est libéré automatiquement à la sortie du bloc, y compris par une exception : impossible de l'oublier. Le moniteur est **réentrant** : un thread qui le détient déjà peut y entrer de nouveau, par exemple quand une méthode synchronisée en appelle une autre sur le même objet, sans se bloquer lui-même. Utiliser un objet verrou privé plutôt que `synchronized (this)` évite qu'un code extérieur, qui a accès à l'instance, prenne le même verrou et interfère. Les lectures doivent être protégées par le même verrou que les écritures, faute de quoi la visibilité n'est pas garantie. Enfin, une section critique doit rester courte : pas d'appel réseau ni d'accès à la base à l'intérieur, car tous les autres threads attendent pendant ce temps.

On croise dans du code ancien plusieurs formes à reconnaître. Les méthodes `wait`, `notify` et `notifyAll` de `Object` permettaient de coordonner des threads autour d'un moniteur ; elles sont remplacées par les outils de `java.util.concurrent`. Les classes `Vector`, `Hashtable` et `StringBuffer` synchronisent chacune de leurs méthodes, ce qui coûte cher sans rendre sûres les opérations composées. `Collections.synchronizedList` et `Collections.synchronizedMap` ont la même limite : chaque appel est protégé, mais une séquence comme « si absent, ajouter » ne l'est pas, et l'itération doit être synchronisée à la main.

## ReentrantLock et ReadWriteLock

Le paquet `java.util.concurrent.locks` propose des verrous explicites. `ReentrantLock` offre la même sémantique que `synchronized`, réentrance et visibilité comprises, avec des possibilités supplémentaires : essayer d'acquérir le verrou sans attendre avec `tryLock()`, attendre au plus un certain temps, attendre de façon interruptible avec `lockInterruptibly()`, ou demander l'**équité** avec `new ReentrantLock(true)`, qui sert les threads à peu près dans leur ordre d'arrivée au prix d'un débit plus faible.

```java
private final ReentrantLock verrou = new ReentrantLock();
private int disponible;

public boolean reserver(int quantite) throws InterruptedException {
    if (!verrou.tryLock(200, TimeUnit.MILLISECONDS)) {
        throw new StockIndisponibleException("Stock trop sollicité, réessayer plus tard");
    }
    try {
        if (disponible < quantite) {
            return false;
        }
        disponible -= quantite;
        return true;
    } finally {
        verrou.unlock(); // toujours dans un finally
    }
}
```

La contrepartie est que la libération devient manuelle : un `unlock()` oublié, ou placé hors d'un `finally`, bloque définitivement tous les autres threads. Par défaut, on choisit `synchronized` pour sa simplicité, et `ReentrantLock` quand on a besoin d'une de ses possibilités.

`ReadWriteLock`, implémenté par `ReentrantReadWriteLock`, distingue un verrou de lecture, que plusieurs threads peuvent détenir ensemble, et un verrou d'écriture, exclusif. Il convient à une structure lue très souvent et modifiée rarement, quand les lectures sont assez longues pour que le parallélisme compense son coût de gestion. Dans les autres cas, un verrou simple ou une collection concurrente fait mieux.

## Les variables atomiques

Le paquet `java.util.concurrent.atomic` fournit `AtomicInteger`, `AtomicLong`, `AtomicBoolean` et `AtomicReference`. Elles s'appuient sur une instruction du processeur, le **compare-and-swap**, qui modifie une valeur seulement si elle n'a pas changé depuis sa lecture, sans aucun verrou. Le compteur du chapitre 20 devient correct en une ligne.

```java
private final AtomicInteger visites = new AtomicInteger();

public void enregistrerVisite() {
    visites.incrementAndGet(); // lecture, addition et écriture indivisibles
}
```

Les méthodes `addAndGet`, `updateAndGet` et `accumulateAndGet` couvrent les mises à jour courantes. Pour une règle métier, on utilise directement `compareAndSet(attendu, nouveau)` dans une boucle.

```java
private final AtomicInteger disponible = new AtomicInteger(100);

public boolean reserver(int quantite) {
    while (true) {
        int actuel = disponible.get();
        if (actuel < quantite) {
            return false;
        }
        if (disponible.compareAndSet(actuel, actuel - quantite)) {
            return true;
        }
        // un autre thread a modifié la valeur entre-temps : on relit et on recommence
    }
}
```

C'est une approche **optimiste** : on suppose qu'aucun conflit n'aura lieu, et on recommence si c'est le cas. Pour la même raison, la fonction passée à `updateAndGet` peut être exécutée plusieurs fois et doit être sans effet de bord, règle déjà posée pour les lambdas au chapitre 16. Pour un compteur très sollicité, comme une métrique incrémentée par des centaines de threads, `LongAdder` répartit les incréments sur plusieurs cellules et ne les additionne qu'à la lecture avec `sum()`, ce qui réduit fortement la contention. La limite des atomics est qu'ils protègent une seule variable : si deux valeurs doivent rester cohérentes entre elles, il faut un verrou, ou un objet immuable regroupant les deux, remplacé d'un bloc dans une `AtomicReference`.

## Les collections concurrentes

`ConcurrentHashMap` est la table d'association à utiliser quand plusieurs threads la partagent. Elle supporte les lectures et écritures simultanées sans verrou global, et refuse les clés et valeurs `null`. Son piège principal est d'utiliser deux appels là où un seul est atomique : `if (!map.containsKey(cle)) { map.put(cle, valeur); }` reste une condition de course. Les méthodes `putIfAbsent`, `computeIfAbsent`, `compute` et `merge` effectuent au contraire l'opération composée de façon atomique pour une clé.

```java
private final ConcurrentHashMap<String, LongAdder> ventesParProduit = new ConcurrentHashMap<>();
private final ConcurrentHashMap<String, Integer> quantitesReservees = new ConcurrentHashMap<>();

public void enregistrerVente(String reference, int quantite) {
    // crée le compteur une seule fois par référence, même si plusieurs threads arrivent ensemble
    ventesParProduit.computeIfAbsent(reference, r -> new LongAdder()).increment();
    // additionne atomiquement à la valeur existante, ou insère si absente
    quantitesReservees.merge(reference, quantite, Integer::sum);
}
```

La fonction passée à `computeIfAbsent` doit rester courte et ne pas modifier la table elle-même. L'itération est faiblement cohérente : elle ne lève jamais de `ConcurrentModificationException` et peut refléter ou non les modifications en cours, et `size()` n'est qu'une approximation sous forte concurrence.

`CopyOnWriteArrayList` copie tout son tableau à chaque modification. Les lectures et itérations sont donc sans verrou et jamais perturbées, mais chaque écriture coûte cher. Elle convient aux listes lues très souvent et modifiées rarement, comme une liste d'abonnés à des événements.

`BlockingQueue` est la structure du modèle **producteur-consommateur** : des threads déposent du travail, d'autres le retirent. `put` bloque quand la file est pleine et `take` bloque quand elle est vide. Une file bornée comme `ArrayBlockingQueue` freine naturellement les producteurs trop rapides.

```java
BlockingQueue<Notification> file = new ArrayBlockingQueue<>(1_000);

// côté producteur, par exemple dans le traitement d'une commande
file.put(new Notification(idClient, "Votre commande est expédiée"));

// côté consommateur, dans un thread dédié
Runnable expedition = () -> {
    try {
        while (true) {
            Notification notification = file.take();
            expediteur.envoyer(notification);
        }
    } catch (InterruptedException e) {
        Thread.currentThread().interrupt(); // arrêt demandé : on sort de la boucle
    }
};
```

Ce modèle rappelle les Web Workers : les threads ne partagent pas d'état, ils échangent des messages par une structure conçue pour cela. D'autres structures complètent la famille, comme `ConcurrentLinkedQueue` ou `ConcurrentSkipListMap`, une table triée concurrente.

## L'interblocage

Un **interblocage** (deadlock) survient quand deux threads attendent chacun un verrou détenu par l'autre : aucun ne peut avancer, pour toujours. L'exemple classique est un virement entre deux comptes.

```java
public void transferer(Compte source, Compte destination, BigDecimal montant) {
    synchronized (source) {
        synchronized (destination) {
            source.debiter(montant);
            destination.crediter(montant);
        }
    }
}
```

Si un thread exécute un virement de A vers B pendant qu'un autre exécute un virement de B vers A, le premier détient A et attend B, le second détient B et attend A. Le remède principal est d'imposer un **ordre global d'acquisition des verrous**, par exemple selon l'identifiant du compte.

```java
public void transferer(Compte source, Compte destination, BigDecimal montant) {
    Compte premier = source.id().compareTo(destination.id()) < 0 ? source : destination;
    Compte second = premier == source ? destination : source;
    synchronized (premier) {
        synchronized (second) {
            source.debiter(montant);
            destination.crediter(montant);
        }
    }
}
```

D'autres précautions complètent cette règle : ne tenir qu'un verrou à la fois quand c'est possible, utiliser `tryLock` avec un délai pour abandonner au lieu d'attendre indéfiniment, et ne jamais appeler du code inconnu (callback, écouteur, méthode redéfinissable) en détenant un verrou, car ce code peut en prendre d'autres. Un thread dump d'une application figée signale explicitement les interblocages entre moniteurs, avec les threads et les verrous concernés.

## Semaphore et CountDownLatch en survol

`Semaphore` gère un nombre fixe de permis : `acquire()` en prend un, en attendant si aucun n'est libre, et `release()` le rend. Il sert à limiter le nombre d'accès simultanés à une ressource, comme le montre le chapitre 22 avec les virtual threads. `CountDownLatch` est un compte à rebours à usage unique : des threads appellent `countDown()` en terminant leur part, et `await()` bloque jusqu'à ce que le compteur atteigne zéro. On l'utilise pour attendre qu'un ensemble de tâches d'initialisation soit terminé, ou dans des tests pour synchroniser plusieurs threads. `CyclicBarrier` et `Phaser` couvrent des scénarios de coordination plus rares.

## Une hiérarchie des solutions

Tous ces outils ne se valent pas. Plus on descend dans la liste suivante, plus le risque d'erreur augmente ; on choisit donc la première solution qui convient.

1. **Éviter l'état partagé** : variables locales, services sans état, échange de messages par une file, comme le recommande le chapitre 20.
2. **Immuabilité** : records et collections immuables partagés librement ; pour un état qui évolue, un nouvel instantané immuable remplacé d'un coup dans une `AtomicReference`.
3. **Structures concurrentes** : `ConcurrentHashMap` et ses méthodes atomiques, `BlockingQueue`.
4. **Variables atomiques** pour un compteur ou une valeur isolée.
5. **Verrous**, `synchronized` puis `ReentrantLock`, pour les invariants qui portent sur plusieurs valeurs.

Une dernière limite est essentielle : tous ces mécanismes ne protègent que les threads d'une même JVM. En production, une application tourne souvent en plusieurs instances, dans plusieurs conteneurs, et deux réservations simultanées arrivées sur deux instances contournent tout `synchronized`. L'état réellement partagé vit alors en base de données, et c'est là que se gère la concurrence : transactions, **verrouillage optimiste** par colonne de version, verrouillage pessimiste avec `SELECT ... FOR UPDATE`, contraintes d'unicité, ou mise à jour conditionnelle en une seule requête, comme `UPDATE stock SET disponible = disponible - ? WHERE reference = ? AND disponible >= ?`. Le livre consacré à Spring Boot détaille ces techniques.

<aside class="key-takeaways">

Une section critique doit garantir à la fois l'exclusion mutuelle et la visibilité. `synchronized` est l'outil le plus simple : verrou réentrant, libéré automatiquement, à poser de préférence sur un objet privé et à garder court. `ReentrantLock` ajoute `tryLock`, délais et équité, au prix d'un `unlock` à placer dans un `finally`. Les atomics et `LongAdder` protègent une variable isolée sans verrou, selon une logique optimiste de compare-and-swap. `ConcurrentHashMap` n'est sûre que si l'on utilise ses opérations atomiques comme `computeIfAbsent` et `merge`, et `BlockingQueue` met en œuvre le modèle producteur-consommateur. Un ordre global d'acquisition des verrous prévient l'interblocage. On préfère toujours éviter l'état partagé ou le rendre immuable, et la concurrence entre plusieurs instances d'une application se règle en base de données.

</aside>
