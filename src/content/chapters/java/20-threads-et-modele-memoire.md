---
book: "java"
number: 20
title: "Threads et modèle mémoire"
goal: "Comprendre le modèle multi-thread de Java, opposé à l'event loop de JavaScript, et ses risques."
part: "Concurrence"
---

Dans un navigateur, un gestionnaire de clic, la résolution d'un `fetch` et un `setTimeout` ne s'exécutent jamais en même temps : la boucle d'événements les traite l'un après l'autre sur un unique thread, et une fonction qui a commencé va jusqu'au bout sans qu'aucun autre code JavaScript ne vienne modifier les mêmes variables entre deux instructions. Node.js applique le même modèle côté serveur. La JVM fonctionne autrement : plusieurs threads exécutent réellement du code au même instant, sur plusieurs cœurs, et partagent les mêmes objets en mémoire. Cette puissance a un prix. Deux threads peuvent lire et modifier le même champ simultanément, et ce qu'un thread écrit n'est pas forcément visible tout de suite par les autres. Ce chapitre présente les threads et leur cycle de vie, les deux grandes familles de bugs de concurrence (conditions de course et problèmes de visibilité), les règles du modèle mémoire de Java qui permettent de raisonner sur ces bugs, et les réflexes qui en évitent la plupart : immuabilité, services sans état, interruption bien gérée. Les chapitres 21 à 23 bâtissent sur ces bases.

## Une boucle d'événements contre des threads réels

En JavaScript, la concurrence est coopérative. Le code ne cède la main qu'à un `await` ou à la fin d'un callback ; entre deux `await`, une fonction est donc indivisible du point de vue du reste du programme. Une attente réseau ne bloque pas le thread : elle est confiée au navigateur ou à la bibliothèque d'entrées-sorties de Node, qui planifie un callback quand la réponse arrive.

Un serveur Java classique suit un autre modèle : **un thread par requête**. Le serveur web embarqué (Tomcat dans une application Spring MVC) dispose d'un ensemble de threads, deux cents par défaut dans une configuration Spring Boot standard, et confie chaque requête entrante à l'un d'eux. Pendant que ce thread attend la réponse de la base de données, il est bloqué, mais d'autres threads servent d'autres requêtes. Le code s'écrit donc de façon séquentielle et bloquante, sans `async` ni `await`. En contrepartie, deux requêtes peuvent exécuter la même méthode du même objet au même moment, et l'ordonnanceur du système d'exploitation peut suspendre un thread entre deux instructions quelconques pour en faire avancer un autre : la concurrence est **préemptive**.

| Aspect | JavaScript (navigateur, Node) | Java (JVM) |
| --- | --- | --- |
| Threads qui exécutent le code applicatif | un seul | plusieurs, en parallèle sur plusieurs cœurs |
| Changement de tâche | seulement à un `await` ou entre deux callbacks | n'importe quand, entre deux instructions |
| Attente d'une entrée-sortie | non bloquante, callback planifié | bloquante, le thread attend |
| Mémoire | non partagée entre workers | tas partagé par tous les threads |
| Bug typique | état modifié pendant un `await` | état modifié par un autre thread à tout instant |

## Créer un thread : Thread et Runnable

La classe `Thread` représente un fil d'exécution. Le travail à effectuer se décrit avec `Runnable`, une interface fonctionnelle dont l'unique méthode `void run()` ne renvoie rien et ne déclare aucune exception vérifiée ; une lambda suffit donc, comme l'a montré le chapitre 16.

```java
Runnable envoiRecapitulatifs = () -> {
    System.out.println("Envoi depuis " + Thread.currentThread().getName());
    notificateur.envoyerRecapitulatifs();
};

Thread thread = new Thread(envoiRecapitulatifs, "envoi-recapitulatifs");
thread.start();   // crée un nouveau fil d'exécution qui appellera run()

preparerRapport(); // le thread courant continue immédiatement

thread.join();    // attend la fin du thread (lève InterruptedException)
```

La distinction entre `start()` et `run()` est une source d'erreur classique. `start()` crée un nouveau thread système qui appellera `run()`. Appeler directement `run()` exécute simplement la méthode dans le thread courant, comme n'importe quel appel : aucune concurrence, et le code semble fonctionner. Un thread ne peut être démarré qu'une fois ; un second `start()` lève une `IllegalThreadStateException`.

La méthode `join()` attend la fin du thread, un peu comme un `await` sur une promesse, à une différence près : elle bloque réellement le thread appelant. Une variante avec délai, `join(Duration)`, existe depuis Java 19. Depuis Java 21, des constructeurs fluides s'ajoutent à `new Thread(...)` : `Thread.ofPlatform().name("envoi").start(tache)`. Dans du code ancien, on croise aussi des sous-classes de `Thread` qui redéfinissent `run()`, ou des classes anonymes `new Runnable() { ... }` : elles font la même chose avec plus de cérémonie.

Deux comportements surprennent en venant de JavaScript. D'abord, une exception non capturée dans un thread ne termine que ce thread : elle est affichée sur la sortie d'erreur mais ne remonte jamais au thread qui l'a lancé, contrairement à une promesse rejetée qui remonte au `await`. Ensuite, la JVM ne s'arrête que lorsque tous les threads non **démons** sont terminés ; un thread marqué `setDaemon(true)` avant son démarrage n'empêche pas l'arrêt. En pratique, le code applicatif crée rarement ses threads à la main : le chapitre 21 explique pourquoi et présente les executors.

## Le cycle de vie d'un thread

L'énumération `Thread.State` décrit les états possibles, que l'on retrouve dans les outils de diagnostic.

- `NEW` : l'objet `Thread` existe mais `start()` n'a pas encore été appelé.
- `RUNNABLE` : le thread s'exécute ou attend qu'un cœur se libère. Un thread bloqué dans une lecture de socket apparaît aussi dans cet état, car l'attente se fait dans le code natif.
- `BLOCKED` : le thread attend de pouvoir entrer dans une section protégée par `synchronized`, mot-clé que présente le chapitre 23.
- `WAITING` : le thread attend indéfiniment une action d'un autre thread, par exemple dans `join()`.
- `TIMED_WAITING` : même chose avec une limite de temps, comme `Thread.sleep(...)` ou `join(Duration)`.
- `TERMINATED` : `run()` est terminée, normalement ou par une exception.

Ces états apparaissent dans un **thread dump**, l'instantané de tous les threads d'une JVM avec leur pile d'appels, obtenu avec `jcmd <pid> Thread.print` ou `jstack`. C'est l'outil de base pour comprendre une application figée : on y voit quel thread attend quoi.

## Les conditions de course

Une **condition de course** survient quand le résultat dépend de l'ordre, imprévisible, dans lequel des threads accèdent à un état partagé. L'exemple canonique est un compteur.

```java
public class CompteurVisites {

    private int total = 0;

    public void incrementer() {
        total++; // trois opérations : lire, ajouter 1, écrire
    }

    public int total() {
        return total;
    }
}

public static void main(String[] args) throws InterruptedException {
    var compteur = new CompteurVisites();
    Runnable tache = () -> {
        for (int i = 0; i < 100_000; i++) {
            compteur.incrementer();
        }
    };
    var t1 = new Thread(tache);
    var t2 = new Thread(tache);
    t1.start();
    t2.start();
    t1.join();
    t2.join();
    System.out.println(compteur.total()); // rarement 200000, et différent à chaque exécution
}
```

L'instruction `total++` n'est pas **atomique** : elle lit la valeur, calcule la nouvelle et l'écrit. Si deux threads lisent tous deux 41, ils écrivent tous deux 42, et une incrémentation est perdue. Le programme affiche un total inférieur à 200 000, qui varie d'une exécution à l'autre.

La même famille de bugs prend la forme « vérifier puis agir » : `if (stock >= quantite) { stock -= quantite; }`. Deux threads peuvent passer le test avant que l'un ou l'autre ne décrémente, et la boutique vend un article qu'elle n'a plus. Un développeur JavaScript connaît ce bug sous une autre forme : lire une valeur, faire un `await`, puis écrire en supposant que la valeur n'a pas changé. La différence est qu'en JavaScript il ne peut survenir qu'autour d'un `await`, alors qu'en Java il peut survenir entre deux instructions quelconques. Les classes courantes comme `ArrayList` ou `HashMap` ne sont pas conçues pour être modifiées par plusieurs threads : un accès concurrent peut perdre des éléments ou corrompre leur structure interne. Le chapitre 23 présente les remèdes : verrous, atomics et collections concurrentes.

## Visibilité, caches et modèle mémoire

Le second problème est plus déroutant. Chaque cœur dispose de caches et de registres, et le compilateur JIT comme le processeur réordonnent les instructions pour aller plus vite, tant que le résultat reste identique **pour le thread qui les exécute**. Rien ne garantit donc qu'une écriture faite par un thread soit vue par un autre, ni qu'elle soit vue dans l'ordre où elle a été écrite.

```java
public class TraitementLots implements Runnable {

    private boolean arrete = false; // sans volatile : l'arrêt peut ne jamais être vu

    public void arreter() {
        arrete = true; // appelé depuis un autre thread
    }

    @Override
    public void run() {
        while (!arrete) {
            traiterLotSuivant();
        }
    }
}
```

Ce code peut tourner indéfiniment : le JIT a le droit de lire `arrete` une seule fois avant la boucle, puisque rien dans ce thread ne le modifie. Le bug n'apparaît parfois que sous charge, en production, sur un type de processeur particulier.

Pour raisonner, Java définit un **modèle mémoire** (Java Memory Model, JMM), qui précise quelles écritures un thread est garanti de voir. Il repose sur la relation **happens-before** : si une action A « se produit avant » une action B, alors B voit les effets de A et de tout ce qui précédait A. Sans cette relation entre une écriture et une lecture faites par deux threads différents, aucune garantie n'existe. Les règles principales sont les suivantes.

- Dans un même thread, chaque instruction se produit avant les suivantes, dans l'ordre du programme.
- L'appel à `start()` se produit avant toute action du thread démarré, et toutes les actions d'un thread se produisent avant le retour de `join()` sur ce thread.
- La libération d'un verrou se produit avant toute acquisition ultérieure du même verrou, notion détaillée au chapitre 23.
- L'écriture d'un champ `volatile` se produit avant toute lecture ultérieure de ce champ.
- Les champs `final` affectés dans un constructeur sont visibles par tous les threads une fois la construction terminée, à condition que `this` ne se soit pas échappé pendant celle-ci.

Déclarer `private volatile boolean arrete` corrige l'exemple : chaque lecture voit la dernière écriture. Mais `volatile` ne rend pas les opérations composées atomiques ; un `volatile int total` ne corrige pas `total++`. On le réserve aux drapeaux et à la publication d'une référence vers un objet immuable. Dans du code ancien, on croise le singleton paresseux à double vérification (« double-checked locking ») : sans `volatile` sur le champ, il est incorrect. JavaScript n'a pas d'équivalent à tout cela, sauf dans le cas rare de `SharedArrayBuffer` manipulé avec `Atomics`.

## Partager sans risque : immuabilité et services sans état

Le moyen le plus sûr d'éviter ces deux familles de bugs est de ne rien partager de modifiable. Un objet **immuable**, dont tous les champs sont `final` et désignent eux-mêmes des valeurs immuables, comme un record contenant des chaînes et des listes créées avec `List.copyOf` comme au chapitre 8, peut être lu par autant de threads qu'on veut sans aucune synchronisation : personne ne peut le modifier, et la règle des champs `final` garantit sa visibilité.

L'autre réflexe concerne les objets à instance unique. Dans une application Spring, les services sont par défaut des **beans singletons** : une seule instance sert toutes les requêtes, donc tous les threads. Un champ modifiable y devient un état partagé entre requêtes.

```java
public class ServiceFacturation {

    private final GrilleTarifaire grille;  // dépendance immuable : sans danger
    private Commande commandeEnCours;      // état partagé entre toutes les requêtes : bug

    public Facture facturer(Commande commande) {
        this.commandeEnCours = commande;   // une autre requête peut l'écraser ici
        var remise = calculerRemise();
        return genererFacture(remise);     // peut facturer la commande d'un autre client
    }
}
```

La correction consiste à faire circuler les données par les paramètres et les variables locales. Chaque thread a sa propre pile d'appels : les variables locales sont **confinées au thread** et ne posent aucun problème, alors que les champs sont partagés. Un service bien écrit est **sans état** : ses champs se limitent à des dépendances finales, immuables ou elles-mêmes sûres en concurrence. Le parallèle côté front-end existe dans le rendu serveur : une variable déclarée avec `let` au niveau d'un module dans un serveur Next.js est partagée entre toutes les requêtes, avec les mêmes fuites de données d'un utilisateur à l'autre.

## ThreadLocal en survol

`ThreadLocal<T>` donne à chaque thread sa propre valeur d'une même variable. Les frameworks s'en servent abondamment pour transporter un contexte sans le passer en paramètre : transaction en cours, utilisateur authentifié, identifiant de corrélation dans les journaux, sur lequel revient le chapitre 25.

```java
private static final ThreadLocal<String> ID_CORRELATION = new ThreadLocal<>();

public void traiter(Requete requete) {
    ID_CORRELATION.set(requete.idCorrelation());
    try {
        executer(requete); // tout le code appelé peut lire ID_CORRELATION.get()
    } finally {
        ID_CORRELATION.remove(); // indispensable avec un pool de threads
    }
}
```

Le piège tient aux pools de threads : un thread est réutilisé pour la requête suivante, et une valeur oubliée y fuit. L'appel à `remove()` dans un `finally` est donc obligatoire. L'équivalent Node.js est `AsyncLocalStorage`. Le chapitre 22 présente les scoped values, l'alternative moderne mieux adaptée aux virtual threads.

## L'interruption

Java ne permet pas de tuer un thread de l'extérieur : `Thread.stop()` est déprécié depuis longtemps et ne fonctionne plus du tout dans les versions récentes. L'arrêt est **coopératif**, par **interruption**. Appeler `thread.interrupt()` positionne un indicateur sur le thread cible. Les méthodes bloquantes comme `Thread.sleep`, `join` ou `BlockingQueue.take` réagissent en levant `InterruptedException` et en effaçant l'indicateur ; le code qui calcule longtemps peut aussi le consulter lui-même avec `Thread.currentThread().isInterrupted()`.

```java
public void run() {
    while (!Thread.currentThread().isInterrupted()) {
        try {
            traiterLotSuivant();
            Thread.sleep(Duration.ofSeconds(5));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt(); // restaure l'indicateur
            return;                             // et s'arrête proprement
        }
    }
}
```

La règle est de ne jamais étouffer `InterruptedException` avec un `catch` vide : on la propage en la déclarant avec `throws`, ou on restaure l'indicateur avec `interrupt()` avant de terminer. Sinon, la demande d'arrêt est perdue et l'application ne s'arrête pas proprement, par exemple lors d'un redéploiement. L'analogie front-end est `AbortController` : un signal qu'on transmet et que le code appelé doit consulter, sans quoi rien ne s'arrête.

## Et les Web Workers ?

Les Web Workers, comme les `worker_threads` de Node, sont de vrais threads, mais avec une mémoire **isolée** : ils communiquent par `postMessage`, qui copie les données par clonage structuré. Aucun objet n'étant partagé, ni condition de course ni problème de visibilité ne peut survenir sur ces objets ; seul `SharedArrayBuffer` fait exception. En Java, la mémoire est partagée par défaut, et la discipline que les workers imposent par construction doit être appliquée par convention : partager le moins possible, partager de l'immuable, et faire communiquer les threads par des structures prévues pour cela, comme les files bloquantes du chapitre 23.

<aside class="key-takeaways">

La JVM exécute réellement plusieurs threads en parallèle sur un tas partagé, et un serveur classique attribue un thread à chaque requête. On démarre un thread avec `start()`, jamais `run()`, et on attend sa fin avec `join()`. Une opération comme `compteur++` n'est pas atomique, et un « vérifier puis agir » non protégé produit des conditions de course. Sans relation happens-before, une écriture faite par un thread peut rester invisible pour un autre ; `volatile`, les verrous, `start`, `join` et les champs `final` établissent cette relation. Les objets immuables et les services singletons sans état se partagent sans risque, alors qu'un champ modifiable dans un singleton est un bug en attente. `ThreadLocal` exige un `remove()` systématique, et `InterruptedException` ne doit jamais être étouffée.

</aside>
