---
numero: 75
titre: "Mémoire : pile, tas, mémoire virtuelle"
objectif: "Savoir où vivent les données d'un programme et ce qu'est vraiment une fuite mémoire."
partie: "VIII"
---

Le chapitre 74 a décrit le processus comme une isolation : chacun croit disposer de toute la mémoire pour lui seul. Ce chapitre ouvre cette boîte. Il montre comment le noyau donne cette illusion grâce à la mémoire virtuelle, comment un processus organise son espace entre la pile et le tas, comment les langages modernes libèrent la mémoire avec un ramasse-miettes, et ce qu'est vraiment une fuite mémoire dans un langage qui en possède un. Il se termine sur les situations où la mémoire vient à manquer, sur les chiffres trompeurs que montrent les outils, et sur le cas particulier de la JVM et de Node dans un conteneur.

## La mémoire virtuelle

Un programme ne manipule jamais directement les adresses physiques de la mémoire vive. Il manipule des **adresses virtuelles**, que le processeur traduit à la volée en adresses physiques. La mémoire est découpée en **pages**, généralement de 4 Ko, et le noyau tient pour chaque processus une **table des pages** qui associe chaque page virtuelle utilisée à un **cadre** de mémoire physique. Un composant du processeur, la **MMU** (Memory Management Unit), fait la traduction à chaque accès, aidée d'un petit cache des traductions récentes, le **TLB** (Translation Lookaside Buffer).

```javascript
  Processus A                 Mémoire physique
  page 0  ------------------> cadre 7
  page 1  ------------------> cadre 2   <---- page 5 de B
  page 2  --> (sur le disque)            (bibliothèque partagée)
  page 3  --> (non allouée : erreur de segmentation)

  Processus B
  page 5  ------------------> cadre 2
```

Cette indirection apporte quatre avantages. L'**isolation** : deux processus peuvent utiliser la même adresse virtuelle sans conflit, puisque leurs tables pointent vers des cadres différents, et un accès hors des pages autorisées provoque une erreur de segmentation au lieu de corrompre un voisin. Le **partage** : une bibliothèque commune ou le code d'un même programme peuvent être chargés une seule fois en mémoire physique et apparaître dans plusieurs processus, ce qui rend aussi possible la copie sur écriture du chapitre 74. La **paresse** : une page réservée n'occupe de mémoire physique qu'au premier accès. Enfin la **souplesse** : une page peu utilisée peut être déplacée sur le disque et rechargée plus tard, sans que le programme s'en aperçoive.

Quand un processus touche une page qui n'est pas en mémoire physique, le processeur déclenche un **défaut de page**. Le noyau le traite : il alloue un cadre pour une page jamais touchée (défaut mineur, rapide), ou relit la page depuis le disque (défaut majeur, beaucoup plus lent). De nombreux défauts majeurs sont le signe d'une machine qui manque de mémoire.

## L'espace d'adressage d'un processus

L'espace virtuel d'un processus est organisé en régions aux rôles distincts. Le fichier `/proc/PID/maps` les liste.

```javascript
  adresses hautes
  +-----------------------------+
  | pile du fil principal       |  grandit vers le bas
  |             v               |
  |                             |
  | bibliothèques, mmap,        |
  | piles des autres fils       |
  |                             |
  |             ^               |
  | tas                         |  grandit vers le haut
  +-----------------------------+
  | données globales            |
  | code du programme           |  lecture seule
  +-----------------------------+
  adresses basses
```

Le **code** du programme est en lecture seule et partagé entre les processus qui exécutent le même programme. Les **données globales** contiennent les variables statiques. Le **tas** accueille les allocations dynamiques. La région des **projections** (mmap) reçoit les bibliothèques partagées, les fichiers projetés en mémoire et les grandes allocations. Enfin chaque fil d'exécution a sa propre **pile**.

## La pile

La **pile** (stack) mémorise les appels de fonctions en cours. À chaque appel, on y empile un **cadre** contenant les paramètres, l'adresse de retour et les variables locales ; au retour, on le dépile. Allouer sur la pile ne coûte presque rien, puisqu'il suffit de déplacer un pointeur, et la libération est automatique à la sortie de la fonction. La pile fonctionne en dernier entré, premier sorti, exactement comme la pile d'appels qu'affiche un débogueur ou une trace d'exception.

Sa taille est limitée et fixée à la création du fil : 8 Mo par défaut pour le fil principal sous Linux, souvent 512 Ko à 1 Mo pour les autres fils de la JVM. Une récursion trop profonde la remplit et provoque un **débordement de pile** : `StackOverflowError` en Java, « Maximum call stack size exceeded » en JavaScript. Ce n'est presque jamais un manque de mémoire de la machine, mais une récursion sans condition d'arrêt ou trop profonde pour les données, qu'on transforme alors en boucle.

En Java, les variables locales de type primitif vivent dans le cadre ; les objets, eux, vivent sur le tas, et le cadre ne contient qu'une référence vers eux. En JavaScript, le moteur décide lui-même de ce qu'il place où, mais le raisonnement reste le même : les objets survivent à la fonction qui les a créés si quelque chose les référence encore.

## Le tas

Le **tas** (heap) accueille ce dont la durée de vie ne suit pas les appels de fonctions : un objet créé dans une fonction et renvoyé à l'appelant, une liste qui grandit, un cache. On y alloue et libère des blocs de tailles variées, dans un ordre quelconque, ce qui rend la gestion plus coûteuse que celle de la pile : il faut trouver un bloc libre de la bonne taille, et le tas finit par se **fragmenter**, avec de nombreux petits trous inutilisables entre des blocs occupés.

La vraie question du tas est celle de la **libération**. Trois réponses existent.

- **Gestion manuelle**, en C : le programme alloue avec `malloc` et libère avec `free`. Oublier de libérer provoque une fuite ; libérer deux fois ou utiliser un bloc déjà libéré provoque des corruptions, et une grande partie des failles de sécurité historiques.
- **Ramasse-miettes** (garbage collector), en Java, JavaScript, Go ou C# : le moteur libère automatiquement ce qui n'est plus atteignable.
- **Propriété**, en Rust : le compilateur vérifie qui possède chaque valeur et insère la libération quand le propriétaire disparaît, sans ramasse-miettes ni oubli possible.

## Le ramasse-miettes

Un ramasse-miettes ne cherche pas les objets inutiles, il cherche les objets **atteignables**. Il part de **racines** (les variables locales des piles de tous les fils, les variables statiques ou globales) et suit toutes les références ; ce qu'il n'a pas atteint est libéré, même si deux objets se référencent mutuellement. La conséquence est fondamentale : un objet dont on n'aura plus jamais besoin, mais qui reste référencé depuis une racine, ne sera jamais libéré.

Les ramasse-miettes modernes sont **générationnels**. Ils s'appuient sur une observation empirique : la plupart des objets meurent jeunes. Les objets neufs sont alloués dans une jeune génération, nettoyée souvent et rapidement ; ceux qui survivent à plusieurs collectes sont promus dans la vieille génération, nettoyée plus rarement. Une partie du travail exige d'interrompre brièvement les fils de l'application : ce sont les **pauses** du ramasse-miettes, déjà rencontrées au chapitre 69 comme source de comportements temporels surprenants. Dans la JVM, G1 vise des pauses de quelques dizaines de millisecondes, et ZGC des pauses inférieures à la milliseconde au prix d'un peu plus de processeur. Le moteur V8 de Node et de Chrome suit les mêmes principes.

La JVM fixe la taille maximale de son tas au démarrage, avec `-Xmx` ou, mieux en conteneur, avec un pourcentage de la mémoire disponible. Quand le tas est plein et que la collecte ne libère plus assez, la JVM lève `OutOfMemoryError`. Le symptôme qui précède est caractéristique : le ramasse-miettes tourne de plus en plus souvent, consomme une part croissante du processeur, et l'application ralentit avant de s'effondrer.

## Ce qu'est vraiment une fuite mémoire

Dans un langage à ramasse-miettes, une **fuite mémoire** est une référence oubliée : des objets devenus inutiles restent atteignables depuis une racine, donc ne sont jamais libérés, et leur nombre grandit avec le temps. Les causes reviennent toujours aux mêmes formes.

- **Une collection qui ne fait que grandir** : un cache dans une variable statique, sans taille maximale ni expiration, ou une table qui associe des données à chaque requête et qu'on oublie de nettoyer.
- **Un abonnement jamais résilié** : un écouteur inscrit auprès d'un objet de longue durée garde en vie tout ce que sa fermeture capture. C'est l'observateur oublié du chapitre 58.
- **Une fermeture qui capture trop** : une fonction de rappel conservée longtemps retient toutes les variables de sa portée, y compris un gros tableau dont elle n'a pas besoin.
- **Un état attaché à un fil réutilisé** : une variable propre au fil dans un ensemble de fils survit d'une requête à l'autre si on ne la vide pas.
- **Des ressources hors du tas** : connexions, descripteurs de fichiers, tampons natifs non fermés, que le ramasse-miettes ne libère pas à temps.

```java
public class CacheTarifs {
  // fuite : une entrée par client, jamais retirée
  private static final Map<String, Tarif> CACHE =
      new HashMap<>();

  Tarif tarif(String clientId) {
    return CACHE.computeIfAbsent(clientId, this::calculer);
  }
}
```

Le remède est presque toujours de **borner** ou de **lier la durée de vie** : un cache avec taille maximale et expiration (comme ceux du chapitre 44), un désabonnement systématique, une fermeture des ressources dans un bloc `try` avec ressources. Les références faibles (`WeakReference` en Java, `WeakMap` en JavaScript) permettent d'associer des données à un objet sans le maintenir en vie, mais ne remplacent pas une politique d'expiration claire.

## Mémoire virtuelle et mémoire réelle

Les outils affichent plusieurs chiffres de mémoire par processus, souvent mal interprétés.

```bash
$ ps -o pid,vsz,rss,cmd -p 950
  PID    VSZ    RSS CMD
  950 9.8g   1.2g java -Xmx768m -jar commandes.jar
```

La **taille virtuelle** (VSZ ou VIRT) est l'ensemble des pages réservées dans l'espace d'adressage, touchées ou non. Elle est souvent énorme et presque sans signification : la JVM réserve d'emblée de larges plages qu'elle n'utilisera peut-être jamais. La **mémoire résidente** (RSS ou RES) compte les pages réellement présentes en mémoire physique ; c'est le chiffre qui compte, avec une nuance : elle inclut les pages partagées avec d'autres processus, comme les bibliothèques communes, qui sont donc comptées plusieurs fois si l'on additionne les RSS de tous les processus.

L'exemple montre aussi qu'un processus Java consomme bien plus que son tas. Au-delà des 768 Mo de tas, la JVM utilise de la mémoire pour les métadonnées des classes, le code compilé à la volée, la pile de chaque fil, les tampons natifs des entrées-sorties et les structures du ramasse-miettes. Une règle pratique est de réserver au tas environ 70 à 75 % de la mémoire allouée au conteneur. Node présente le même écart entre son tas JavaScript, réglable avec `--max-old-space-size`, et sa mémoire totale, qui inclut notamment les tampons binaires.

Linux pratique en outre la **surallocation** : il accepte de réserver plus de mémoire virtuelle qu'il n'y a de mémoire physique, en pariant que tout ne sera pas touché. Une allocation réussit donc presque toujours ; c'est l'accès aux pages qui peut, plus tard, échouer.

## Quand la mémoire manque

La commande `free` résume l'état de la machine, et sa lecture surprend souvent.

```bash
$ free -h
        total   used   free  shared  buff/cache  available
Mem:     15Gi  6.1Gi  0.4Gi   120Mi       8.9Gi      8.8Gi
Swap:   2.0Gi  0.1Gi  1.9Gi
```

Une colonne `free` presque vide n'est pas une alerte. Linux utilise la mémoire inoccupée comme **cache de pages** pour les fichiers lus récemment, ce qui accélère les lectures suivantes, et il rend cette mémoire dès qu'un processus en a besoin. Le bon indicateur est la colonne `available` : l'estimation de ce qui peut être alloué sans recourir au disque. La mémoire inutilisée est de la mémoire gaspillée, et le noyau la met à profit.

Quand la mémoire disponible s'épuise vraiment, le noyau commence par vider le cache, puis déplace des pages peu utilisées dans l'**espace d'échange** (swap) sur le disque. Un peu d'échange est sans conséquence ; un échange intense, où les pages font sans cesse l'aller-retour, provoque un effondrement des performances, car un accès disque est des milliers de fois plus lent qu'un accès mémoire. Si rien ne suffit, le noyau déclenche l'**OOM killer** (Out Of Memory) : il choisit un processus, en général le plus gros consommateur, et le tue d'un signal SIGKILL, sans lui laisser le temps de se terminer proprement. Le journal du noyau, lisible avec `dmesg`, garde la trace de ces exécutions.

## Les limites de mémoire des conteneurs

Dans un conteneur, la mémoire est limitée par les cgroups, comme le processeur au chapitre 74, mais avec une différence de taille : on ne peut pas « brider » la mémoire. Un conteneur qui dépasse sa limite est tué par l'OOM killer de son cgroup, même si la machine a de la mémoire libre. Le processus se termine alors avec le code 137, soit 128 plus 9, le numéro du signal SIGKILL ; le chapitre 79 détaille les signaux. Dans un orchestrateur, l'état du conteneur indique explicitement qu'il a été tué pour dépassement de mémoire.

Deux erreurs de réglage sont classiques. La première est un tas configuré trop près de la limite du conteneur : le tas tient, mais la mémoire hors tas fait dépasser la limite, et le conteneur est tué sans la moindre `OutOfMemoryError` dans les journaux. La seconde est l'inverse : un environnement qui ne lit pas la limite du cgroup et dimensionne son tas sur la mémoire de la machine entière. Les JVM récentes lisent cette limite, et l'option `-XX:MaxRAMPercentage` fixe le tas en proportion ; pour Node, on règle explicitement la taille du tas.

```bash
$ java -XX:MaxRAMPercentage=70 -jar commandes.jar
$ node --max-old-space-size=384 serveur.js  # conteneur de 512 Mo
```

## Diagnostiquer une fuite

Une fuite se reconnaît à la forme de la courbe de mémoire au fil du temps. Une application saine dessine des **dents de scie** : la mémoire monte au fil des allocations, redescend à chaque collecte, et les creux restent au même niveau. Une fuite fait monter les **creux** eux-mêmes, lentement, jusqu'à l'erreur ou au redémarrage. Un redémarrage régulier qui « règle le problème » est un pansement qui masque une fuite.

Pour trouver la cause, on prend un **instantané du tas** (heap dump) et on l'examine avec un outil d'analyse, en cherchant les plus gros ensembles d'objets retenus et le chemin de références qui les relie à une racine. La méthode la plus efficace consiste à prendre deux instantanés à quelques minutes d'intervalle, sous charge, et à les comparer : la catégorie d'objets dont le nombre ne cesse de croître désigne la fuite. En Java, `jcmd PID GC.heap_dump` produit l'instantané ; la JVM peut aussi en écrire un automatiquement au moment d'une `OutOfMemoryError`, option à activer en production. Pour Node, l'inspecteur de Chrome lit les instantanés de V8.

## Pièges courants

Le premier piège est de **regarder la taille virtuelle** au lieu de la mémoire résidente, et de s'alarmer d'un processus qui « occupe 10 Go ». Le deuxième est de **s'inquiéter d'une colonne `free` vide**, alors que la mémoire sert de cache. Le troisième est de **régler le tas sur toute la limite du conteneur**, en oubliant la mémoire hors tas. Le quatrième est de **confondre fuite et consommation élevée** : un tas qui monte puis se stabilise n'est pas une fuite, seuls des creux qui montent en sont une. Le cinquième est de **redémarrer au lieu de diagnostiquer**. Le dernier est de **compter sur le ramasse-miettes pour fermer les ressources** : fichiers, connexions et tampons natifs se ferment explicitement.

## Côté frontend

Une application monopage vit longtemps dans le même onglet, et ses fuites s'y accumulent comme sur un serveur. Les causes sont les mêmes, sous une autre forme : un écouteur ajouté sur `window` ou `document` et jamais retiré, un intervalle qui tourne encore après la disparition du composant, un abonnement à un flux ou à un magasin d'état non résilié, une requête dont la réponse arrive après le démontage. Les **nœuds DOM détachés** en sont une forme typique : des éléments retirés de la page mais encore référencés par une variable JavaScript, qui gardent en mémoire tout leur sous-arbre.

En React, la fonction de nettoyage renvoyée par `useEffect` est le moyen de lier une ressource à la durée de vie du composant, et un `AbortController` permet de retirer plusieurs écouteurs ou d'annuler une requête d'un seul geste.

```javascript
useEffect(() => {
  const ctrl = new AbortController();
  const surRedim = () => setLargeur(window.innerWidth);
  window.addEventListener("resize", surRedim, {
    signal: ctrl.signal,
  });
  fetch(url, { signal: ctrl.signal }).then(traiter);
  return () => ctrl.abort(); // tout est libéré au démontage
}, [url]);
```

L'onglet Mémoire des outils de développement applique la méthode des deux instantanés : on en prend un, on ouvre et ferme plusieurs fois l'écran suspect, on en prend un second, et l'on compare. Un nombre de composants ou de nœuds détachés qui augmente à chaque aller-retour désigne la fuite.

<aside class="retenir">

Chaque processus manipule des adresses virtuelles, traduites par la MMU en adresses physiques page par page ; cette indirection apporte l'isolation, le partage, l'allocation paresseuse et l'échange sur disque. La pile, propre à chaque fil, contient les cadres d'appel, est rapide, limitée en taille et libérée automatiquement ; le tas accueille les objets à durée de vie libre. Un ramasse-miettes libère ce qui n'est plus atteignable depuis les racines, par générations, avec des pauses. Une fuite mémoire, dans un langage à ramasse-miettes, est une référence oubliée vers des objets inutiles : collection sans borne, abonnement non résilié, fermeture trop large. La mémoire résidente compte plus que la taille virtuelle, et `available` plus que `free`. Quand la mémoire manque, le noyau vide le cache, échange sur disque, puis tue un processus. En conteneur, le dépassement de la limite tue le processus avec le code 137 : le tas doit laisser de la place à la mémoire hors tas. Une fuite se repère aux creux de la courbe qui montent, et se trouve en comparant deux instantanés du tas.

</aside>
