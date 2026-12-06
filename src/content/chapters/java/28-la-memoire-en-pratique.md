---
book: "java"
number: 28
title: "La mémoire en pratique"
goal: "Comprendre heap et stack, diagnostiquer une OutOfMemoryError et régler une JVM dans un conteneur."
part: "Outillage et qualité"
---

Côté front-end, la mémoire se rappelle rarement à nous : un onglet qui ralentit après des heures d'utilisation, un instantané de tas dans l'onglet Memory des DevTools pour trouver un écouteur jamais retiré, parfois un processus Node qui s'arrête sur « JavaScript heap out of memory » et qu'on relance avec `--max-old-space-size`. Une application Java côté serveur vit plusieurs semaines sans redémarrer, traite des milliers de requêtes par minute et s'exécute le plus souvent dans un conteneur dont la mémoire est strictement limitée. La gestion de la mémoire y devient une question d'exploitation quotidienne. Le principe est le même qu'en JavaScript, un ramasse-miettes libère les objets devenus inaccessibles, mais la JVM expose beaucoup plus de réglages et d'outils. Ce chapitre décrit l'organisation de la mémoire de la JVM, le fonctionnement des ramasse-miettes, le dimensionnement dans un conteneur, les différentes `OutOfMemoryError`, les fuites de mémoire possibles malgré le ramasse-miettes, et les outils de diagnostic.

## Pile, tas et métaspace

La mémoire d'un processus Java se répartit en plusieurs zones. La **pile** (stack) appartient à un thread : chaque appel de méthode y empile un cadre qui contient ses variables locales et ses paramètres, et ce cadre disparaît au retour de la méthode. Une variable locale de type primitif, au sens du chapitre 5, y stocke directement sa valeur ; une variable de type objet y stocke une **référence**, et l'objet lui-même vit dans le **tas** (heap), partagé par tous les threads.

```java
public BigDecimal totalCommande(Commande commande) {
    int nombreLignes = commande.lignes().size();   // valeur sur la pile
    var total = BigDecimal.ZERO;                     // référence sur la pile
    for (var ligne : commande.lignes()) {
        total = total.add(ligne.montant());          // nouveaux BigDecimal dans le tas
    }
    return total;
}
```

À la fin de la méthode, `nombreLignes` et la référence `total` disparaissent avec le cadre. Les objets `BigDecimal` intermédiaires restent dans le tas jusqu'à ce que le ramasse-miettes constate qu'aucune référence ne les atteint plus. Une récursion trop profonde épuise la pile du thread et provoque une `StackOverflowError`, l'équivalent du « Maximum call stack size exceeded » de JavaScript.

Une troisième zone, la **métaspace**, contient les métadonnées des classes chargées : leur structure, leurs méthodes, le code compilé à la volée. Elle se situe hors du tas et grandit avec le nombre de classes, ce qui compte pour une application qui charge beaucoup de bibliothèques ou génère des classes à l'exécution, comme le font les frameworks par réflexion et proxys, décrits au chapitre 14. Dans le code ou la documentation anciens, on croise son prédécesseur, la **PermGen**, supprimée avec Java 8.

## Le ramasse-miettes

Comme le moteur V8, la JVM s'appuie sur l'**hypothèse générationnelle** : la plupart des objets meurent jeunes. Les objets temporaires d'une requête HTTP, les `BigDecimal` intermédiaires d'un calcul ou les chaînes construites pour une réponse deviennent inutiles en quelques millisecondes. Le tas est donc divisé en une **jeune génération**, où sont créés les nouveaux objets, et une **vieille génération**, où sont promus ceux qui survivent à plusieurs collectes. Collecter la jeune génération est rapide, car on ne parcourt que les objets vivants, peu nombreux ; collecter la vieille génération est plus coûteux et plus rare.

Le JDK propose plusieurs ramasse-miettes, choisis au démarrage.

| Ramasse-miettes | Option | Usage |
| --- | --- | --- |
| G1 | `-XX:+UseG1GC` | choix par défaut, bon compromis entre débit et pauses |
| ZGC | `-XX:+UseZGC` | pauses très courtes, quelle que soit la taille du tas |
| Parallel | `-XX:+UseParallelGC` | débit maximal pour des traitements par lots, pauses plus longues |
| Serial | `-XX:+UseSerialGC` | un seul thread, adapté aux très petites machines |

**G1** est le ramasse-miettes par défaut sur les machines serveur depuis Java 9. Il découpe le tas en régions et cherche à respecter un objectif de durée de pause, de l'ordre de 200 millisecondes par défaut. **ZGC** effectue l'essentiel de son travail en parallèle de l'application et vise des pauses de l'ordre de la milliseconde. Sa version **générationnelle**, introduite avec Java 21, en a amélioré l'efficacité et en est devenue le mode normal dans les versions suivantes. Une précision utile : dans un conteneur doté de très peu de mémoire ou d'un seul processeur, la JVM peut choisir d'elle-même Serial plutôt que G1. On fixe donc le ramasse-miettes explicitement quand on veut un comportement prévisible.

Une **pause** est un moment où les threads de l'application sont arrêtés pour que le ramasse-miettes travaille en sécurité. Pour une API web, ce sont des pauses qui allongent les temps de réponse les plus lents. Pour la grande majorité des applications, G1 sans réglage particulier convient ; on n'envisage ZGC que si des mesures montrent que les pauses posent un problème de latence.

## Dimensionner la JVM

Deux options fixent la taille du tas : `-Xms` sa taille initiale, `-Xmx` sa taille maximale.

```shell
java -Xms512m -Xmx2g -jar commandes.jar
```

Sans ces options, la JVM choisit seule, en fonction de la mémoire disponible : par défaut, un quart pour le tas maximal. Dans un conteneur, la question est de savoir ce que signifie « mémoire disponible ». Les anciennes JVM lisaient la mémoire de la machine hôte et dimensionnaient le tas en conséquence, bien au-delà de la limite du conteneur. Les JVM modernes sont **conscientes des conteneurs** : elles lisent les limites imposées par les cgroups du noyau Linux, mémoire et processeurs, et s'y adaptent. Dans un conteneur, on raisonne donc plutôt en pourcentage :

```shell
java -XX:MaxRAMPercentage=75.0 -XX:InitialRAMPercentage=50.0 -jar commandes.jar
```

Avec une limite de conteneur à 2 Go, le tas pourra atteindre 1,5 Go. Pourquoi pas 100 % ? Parce que `-Xmx` ne borne **que le tas**, et que le processus consomme bien davantage : la métaspace, la pile de chaque thread (de l'ordre du mégaoctet par thread de plateforme), le cache du code compilé, les structures internes du ramasse-miettes, et les **buffers directs** alloués hors tas par les bibliothèques réseau. La mémoire totale d'une JVM dépasse donc toujours, parfois largement, la taille de son tas.

Dans Kubernetes, si le processus dépasse la limite mémoire de son conteneur, le noyau le tue immédiatement : le conteneur s'arrête avec le statut **OOMKilled**, sans `OutOfMemoryError`, sans trace et sans heap dump. C'est le symptôme typique d'un tas réglé trop près de la limite. Une proportion de 70 à 75 % est un point de départ courant, à ajuster selon le nombre de threads et l'usage de mémoire hors tas.

## OutOfMemoryError et ses variantes

Quand la JVM ne peut pas satisfaire une allocation, elle lève une `OutOfMemoryError`, une `Error` que l'application n'attrape pas, comme l'a expliqué le chapitre 11. Son message indique la zone épuisée.

- **Java heap space** : le tas est plein et le ramasse-miettes ne libère plus rien. Soit le tas est trop petit pour la charge, soit une fuite le remplit.
- **GC overhead limit exceeded** : la JVM passe presque tout son temps à collecter pour ne récupérer presque rien. C'est souvent une fuite en phase finale.
- **Metaspace** : trop de classes chargées, souvent à cause de classes générées dynamiquement en boucle ou de redéploiements successifs dans un serveur d'applications.
- **unable to create native thread** : le système refuse un nouveau thread, en général parce que l'application en crée sans limite, ce que le chapitre 21 apprend à éviter.
- **Direct buffer memory** : la mémoire hors tas réservée aux buffers directs est épuisée.

Après une `OutOfMemoryError`, l'état de l'application est incertain : un thread a pu s'arrêter au milieu d'une opération. Dans un conteneur, on préfère souvent l'option `-XX:+ExitOnOutOfMemoryError`, qui arrête le processus pour que l'orchestrateur le redémarre proprement.

## Les fuites de mémoire malgré le ramasse-miettes

Le ramasse-miettes libère les objets **inaccessibles**, pas les objets inutiles. Un objet qu'on n'utilisera plus jamais mais qui reste référencé quelque part ne sera jamais libéré. C'est exactement le même mécanisme qu'en JavaScript, où une closure capturée par un écouteur `addEventListener` jamais retiré garde en vie tout un composant démonté. Les causes en Java sont connues.

```java
public class CatalogueTarifs {

    // Fuite : grossit à chaque nouveau client et n'est jamais vidé
    private static final Map<String, List<Tarif>> CACHE = new HashMap<>();

    public List<Tarif> tarifsPour(String clientId) {
        return CACHE.computeIfAbsent(clientId, this::chargerTarifs);
    }
}
```

- **Caches statiques sans limite.** Un champ `static` vit aussi longtemps que la classe, c'est-à-dire en général toute la vie de l'application. Une `Map` qui sert de cache sans taille maximale ni expiration grossit indéfiniment. On utilise une bibliothèque de cache comme Caffeine, avec une taille maximale et une durée de vie.
- **Écouteurs jamais désinscrits.** Un objet qui s'abonne à un bus d'événements ou à un service à longue durée de vie reste référencé par celui-ci tant qu'il ne se désabonne pas.
- **ThreadLocal non nettoyés.** Dans un pool, les threads sont réutilisés indéfiniment ; une valeur placée dans un `ThreadLocal` sans appel à `remove` reste attachée au thread, comme l'a montré le chapitre 20.
- **Collections qui grossissent.** Une liste d'historique, une file de tâches qui se remplit plus vite qu'elle ne se vide, une `Map` d'objets en cours de traitement dont on oublie de retirer les entrées terminées.

Le symptôme est caractéristique : après chaque collecte complète, la mémoire occupée par la vieille génération remonte un peu plus haut que la fois précédente, jusqu'à l'erreur, souvent plusieurs jours après le démarrage.

## Diagnostiquer

L'outil de base est `jcmd`, livré avec le JDK, qui envoie des commandes à une JVM en cours d'exécution à partir de son identifiant de processus.

```shell
jcmd                                    # liste les JVM en cours d'exécution
jcmd 4242 GC.heap_info                  # occupation du tas par génération
jcmd 4242 GC.heap_dump /tmp/tas.hprof   # instantané complet du tas
jcmd 4242 JFR.start duration=60s filename=/tmp/profil.jfr
jcmd 4242 VM.native_memory summary      # mémoire hors tas, si le suivi est activé
```

Le **heap dump** est l'équivalent Java de l'instantané de tas des DevTools : un fichier qui contient tous les objets vivants et leurs références. On le capture au bon moment en démarrant la JVM avec `-XX:+HeapDumpOnOutOfMemoryError` et `-XX:HeapDumpPath=/chemin/persistant`, pour obtenir automatiquement l'état du tas au moment de l'erreur. Dans un conteneur, ce chemin doit pointer vers un volume qui survit au redémarrage. Le fichier pèse autant que le tas et contient toutes les données en mémoire, y compris des données personnelles : il se manipule avec précaution.

On l'analyse avec **Eclipse MAT** (Memory Analyzer Tool), dont le rapport de suspects de fuite désigne en général directement la collection qui retient la plus grande quantité de mémoire, ou avec **VisualVM**, qui permet aussi d'observer une JVM en direct. **JFR** (JDK Flight Recorder) enregistre en continu, avec un coût faible, les allocations, les collectes, les verrous et l'activité des threads ; on l'ouvre avec JDK Mission Control. Enfin, les **journaux du ramasse-miettes**, activés par `-Xlog:gc*:file=gc.log`, montrent chaque collecte, sa durée et la mémoire récupérée : c'est là qu'on voit une vieille génération qui ne redescend plus.

Une dernière règle vaut pour tout ce chapitre : **mesurer avant d'optimiser**. Changer de ramasse-miettes, multiplier les options `-XX` trouvées sur internet ou réécrire du code pour économiser des allocations sans données à l'appui produit rarement l'effet espéré, et souvent l'inverse. On commence par observer avec les journaux du ramasse-miettes et JFR, on identifie le problème réel, on modifie une chose et on mesure à nouveau.

<aside class="key-takeaways">

Chaque thread a sa pile, qui contient les variables locales et les références ; les objets vivent dans le tas partagé, et les métadonnées des classes dans la métaspace. Le ramasse-miettes repose sur l'hypothèse générationnelle ; G1 est le choix par défaut, et ZGC, désormais générationnel, vise des pauses très courtes. `-Xmx` ne borne que le tas : dans un conteneur, la JVM lit les limites des cgroups, on règle le tas avec `MaxRAMPercentage` en laissant une marge pour la mémoire hors tas, sous peine d'un arrêt OOMKilled sans trace. Le message d'une `OutOfMemoryError` indique la zone épuisée. Le ramasse-miettes ne libère que les objets inaccessibles : caches statiques sans limite, écouteurs, `ThreadLocal` et collections qui grossissent provoquent des fuites, comme les closures et écouteurs en JavaScript. On diagnostique avec `jcmd`, un heap dump analysé dans Eclipse MAT, JFR et les journaux du ramasse-miettes, et on mesure toujours avant d'optimiser.

</aside>
