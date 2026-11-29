---
number: 106
title: "Garbage collection"
goal: "Comprendre comment la mémoire est libérée et pourquoi ça cause des pauses."
part: "XII"
---

Le chapitre 75 a posé les bases de la gestion automatique de la mémoire : le ramasse-miettes part des racines, considère comme vivant tout objet accessible, libère le reste, et organise le tas en générations ; G1 et ZGC y ont été cités, ainsi que les pauses, le réglage `-Xmx` et les fuites dues à des références oubliées. Ce chapitre ouvre la boîte. Il reprend les algorithmes qui permettent de libérer la mémoire, la raison d'être des générations, les compromis entre débit, latence et mémoire que fait chaque collecteur, puis les conséquences pratiques : lire un journal du ramasse-miettes, relier le taux d'allocation aux centiles élevés de latence annoncés au chapitre 100, dimensionner un tas dans un conteneur et écrire un code qui ménage le collecteur, côté serveur comme dans le navigateur.

## Le problème à résoudre

Libérer la mémoire à la main, comme en C, expose à deux familles d'erreurs : oublier de libérer, ce qui fait fuir la mémoire, et libérer trop tôt ou deux fois, ce qui corrompt la mémoire et ouvre des failles de sécurité. Rust résout le problème à la compilation par la notion de propriété. Les autres langages confient la tâche à l'environnement d'exécution, selon deux grandes approches.

Le **comptage de références** associe à chaque objet le nombre de références qui pointent vers lui, et le libère dès que ce compteur tombe à zéro. La libération est immédiate et prévisible, sans pause globale ; Python, Swift et les pointeurs partagés de C++ ou de Rust l'utilisent. Mais chaque copie de référence coûte une mise à jour du compteur, et surtout, deux objets qui se référencent mutuellement gardent un compteur positif même quand plus rien ne les atteint : les **cycles** fuient. Python ajoute pour cette raison un détecteur de cycles, et Swift demande de marquer certaines références comme faibles.

Le **ramasse-miettes traçant**, celui de la JVM, de V8, de Go et de .NET, part au contraire des racines, pile des fils, variables globales et statiques, registres, et suit les références pour trouver tout ce qui est encore accessible. Tout le reste est mort, cycles compris. C'est l'approche dominante, et le reste du chapitre s'y consacre.

## Marquer, puis balayer, compacter ou copier

Un ramasse-miettes traçant a toujours une phase de **marquage**, qui parcourt le graphe des objets depuis les racines et marque chaque objet atteint. Ce parcours est un parcours de graphe au sens du chapitre 103, et son coût est proportionnel au nombre d'objets vivants, pas au nombre d'objets morts. Pour récupérer la place des objets morts, trois techniques existent.

```javascript
Avant      [A][x][B][x][x][C][x][D]   x = objet mort
Balayage   [A][ ][B][ ][ ][C][ ][D]   trous réutilisables
Compactage [A][B][C][D][          ]   vivants regroupés
Copie      zone 1 : [A][x][B][x]...   vivants copiés vers
           zone 2 : [A][B][C][D]      une zone vide
```

Le **balayage** parcourt le tas et ajoute la place des objets morts à des listes de blocs libres. Il ne déplace rien, mais le tas se fragmente : il peut rester assez de mémoire au total sans bloc assez grand pour un gros objet. Le **compactage** déplace les objets vivants pour les regrouper et met à jour toutes les références vers eux, ce qui supprime la fragmentation au prix d'un travail supplémentaire. La **copie** divise une zone en deux moitiés et recopie les vivants de l'une vers l'autre ; elle ne touche jamais les morts, ce qui la rend très rapide quand peu d'objets survivent, mais elle réserve la moitié de la zone.

Le compactage et la copie ont un avantage décisif : ils laissent une grande zone libre contiguë, où l'allocation se résume à **avancer un pointeur**. Chaque fil dispose même de son propre tampon d'allocation dans la JVM, si bien qu'un `new` coûte quelques instructions, sans verrou. Allouer est donc très bon marché ; ce qui coûte, c'est de retrouver et de déplacer ce qui survit.

## L'hypothèse générationnelle

L'observation qui structure tous les collecteurs modernes est l'**hypothèse générationnelle** : la plupart des objets meurent jeunes. Les objets temporaires d'une requête, les itérateurs, les chaînes intermédiaires, les objets de transfert vivent quelques microsecondes ; quelques objets, comme les caches, la configuration ou les connexions, vivent aussi longtemps que le processus.

Le tas est donc découpé. Les nouveaux objets naissent dans la **jeune génération**, collectée souvent et par copie : puisque presque tout y est mort, la collecte ne coûte que la copie des rares survivants, quelle que soit la quantité de déchets. Un objet qui survit à plusieurs collectes mineures est **promu** dans la vieille génération, collectée rarement, par marquage et compactage. Dans la JVM, la jeune génération comprend une zone de naissance et deux zones de survivants qui alternent ; dans V8, c'est un semi-espace copié à chaque collecte.

La difficulté est de collecter la jeune génération sans parcourir la vieille, alors que des objets anciens peuvent référencer des objets jeunes. Le collecteur insère pour cela une **barrière d'écriture** : un petit morceau de code exécuté à chaque écriture de référence, qui note dans une table les zones de la vieille génération modifiées. La collecte mineure traite ces zones comme des racines supplémentaires. C'est l'un des coûts cachés du ramasse-miettes, payé par l'application elle-même à chaque affectation de référence.

## Débit, latence et mémoire

Chaque collecteur arbitre entre trois grandeurs. Le **débit** est la part du temps processeur laissée à l'application plutôt qu'au collecteur. La **latence** est la durée des pauses pendant lesquelles l'application est arrêtée. L'**empreinte** est la mémoire nécessaire en plus des objets vivants pour que le collecteur travaille confortablement. On peut en optimiser deux, rarement les trois : un collecteur qui fait tout pendant des pauses est efficace mais arrête l'application ; un collecteur qui travaille en même temps que l'application réduit les pauses mais consomme du processeur et de la mémoire en plus.

Plusieurs modes de travail coexistent. Une collecte **stop-the-world** arrête tous les fils de l'application, aux points de sûreté du chapitre 105. Une collecte **parallèle** utilise plusieurs fils pour terminer plus vite pendant cet arrêt. Une collecte **concurrente** effectue l'essentiel du marquage, voire du compactage, pendant que l'application continue, ce qui impose des barrières supplémentaires pour suivre les références modifiées pendant le parcours. Une collecte **incrémentale** découpe le travail en petites tranches intercalées dans l'exécution.

## Les collecteurs de la JVM

La JVM propose plusieurs collecteurs, choisis par une option. Serial travaille sur un seul fil, adapté aux petits tas et aux conteneurs d'un seul processeur. Parallel arrête l'application et collecte avec tous les processeurs : le meilleur débit, mais des pauses proportionnelles à la taille du tas, acceptable pour des traitements par lots. **G1**, le collecteur par défaut, découpe le tas en régions de quelques mégaoctets, marque de façon concurrente et collecte en priorité les régions les plus remplies de déchets, en visant un objectif de pause configurable, 200 millisecondes par défaut avec `-XX:MaxGCPauseMillis`. **ZGC**, générationnel depuis Java 21, effectue presque tout son travail en concurrence, compactage compris, grâce à des barrières sur les lectures de références ; ses pauses restent sous la milliseconde quelle que soit la taille du tas, au prix d'un peu de débit et de mémoire. Shenandoah suit une approche comparable.

Le choix découle des objectifs de service du chapitre 98. Un service interactif dont le SLO porte sur le 99e centile gagne souvent à passer de G1 à ZGC ; un traitement nocturne qui ne vise que le temps total préfère Parallel. Dans tous les cas, on part du collecteur par défaut et on ne change qu'après avoir mesuré.

## Le ramasse-miettes de V8

V8 applique les mêmes principes. La jeune génération est collectée par copie entre deux semi-espaces, avec plusieurs fils en parallèle ; la vieille génération par marquage et compactage, dont le marquage se fait largement en concurrence et par tranches, et le balayage en arrière-plan. Le moteur profite aussi des moments d'inactivité du fil principal pour avancer son travail. Dans Node, la taille de la vieille génération se règle avec `--max-old-space-size`, l'équivalent de `-Xmx` ; une valeur par défaut trop faible au regard de la limite du conteneur provoque des collectes fréquentes puis une erreur de mémoire, une valeur trop élevée fait tuer le processus par l'OOM killer du chapitre 75 avant que V8 ne collecte.

## Taux d'allocation et centiles élevés

Le chapitre 100 annonçait le lien entre le **taux d'allocation** et la latence. Plus un programme alloue de mégaoctets par seconde, plus la jeune génération se remplit vite, et plus les collectes sont fréquentes. Chaque collecte mineure provoque une courte pause ; si des objets survivent en nombre, parce qu'ils sont retenus le temps d'une requête lente ou d'un lot, la promotion remplit la vieille génération et déclenche des collectes plus lourdes.

Ces pauses affectent peu la moyenne mais beaucoup la queue de distribution. Une requête qui tombe pendant une pause de 50 millisecondes prend 50 millisecondes de plus ; si les pauses occupent 1 % du temps, environ 1 % des requêtes en souffrent, exactement là où se situe le 99e centile. Avec un éventail d'appels vers plusieurs services, la probabilité qu'au moins l'un d'eux soit en pause augmente encore. Un 99e centile qui se dégrade alors que la médiane reste stable, avec des pics qui coïncident avec les collectes, est la signature d'un problème de ramasse-miettes. Le profilage d'allocation du chapitre 100 désigne les endroits qui allouent le plus, souvent plus utile que le réglage du collecteur.

## Lire un journal du ramasse-miettes

La JVM écrit un journal détaillé avec `-Xlog:gc`, à activer en production car il coûte très peu. Chaque ligne indique le type de collecte, la taille du tas avant et après, et la durée.

```bash
$ java -Xlog:gc -jar app.jar
[12.4s] GC(41) Pause Young (Normal) 412M->96M(1024M) 8.1ms
[13.0s] GC(42) Pause Young (Normal) 418M->101M(1024M) 7.9ms
[45.2s] GC(97) Pause Young (Concurrent Start) 431M->180M 14ms
[45.6s] GC(98) Concurrent Mark Cycle 402.3ms
[46.1s] GC(99) Pause Remark 190M->188M(1024M) 3.2ms
```

Quelques indicateurs suffisent souvent. La part du temps passé en ramasse-miettes, au-delà de quelques pourcents, signale une pression excessive. La fréquence des collectes mineures reflète le taux d'allocation. La taille du tas **après** collecte mesure les objets vivants : si elle monte de collecte en collecte sans redescendre, la mémoire fuit, selon le schéma de la référence oubliée du chapitre 75, et l'instantané du tas indique qui retient les objets. Les métriques exportées vers Prometheus au chapitre 96, comme la durée des pauses et la taille des générations, permettent de corréler ces signaux avec la latence.

## Dimensionner le tas dans un conteneur

Le tas n'est qu'une partie de la mémoire d'un processus. La JVM consomme aussi de la mémoire hors tas pour les classes, le code compilé, les piles des fils, les tampons réseau directs et le collecteur lui-même. Dans un conteneur, la limite du cgroup du chapitre 82 s'applique au total : un `-Xmx` égal à la limite garantit que le processus sera tué par l'OOM killer, avec un statut OOMKilled sans aucune trace dans les journaux de l'application, au lieu d'une `OutOfMemoryError` explicite. La pratique courante est de fixer le tas en proportion de la limite, avec `-XX:MaxRAMPercentage=75` par exemple, et de surveiller la mémoire résidente du processus.

Un tas trop petit fait travailler le collecteur sans arrêt, avec un débit qui s'effondre bien avant l'erreur ; la JVM lève d'ailleurs une erreur spécifique quand elle passe l'essentiel de son temps à collecter pour récupérer presque rien. Un tas trop grand gaspille de la mémoire et, pour certains collecteurs, allonge les pauses. Les conteneurs de petite taille posent un autre piège : avec un seul processeur visible, la JVM peut choisir le collecteur Serial et un nombre réduit de fils.

## Ménager le collecteur

La meilleure optimisation du ramasse-miettes consiste à moins allouer dans le code chaud. Les sources fréquentes sont les objets temporaires créés dans une boucle, la conversion automatique des nombres primitifs en objets dans les collections Java, la concaténation de chaînes répétée, les tableaux intermédiaires créés par des chaînes de `map` et `filter` sur de grands volumes, et les journaux construits même quand leur niveau est désactivé. L'analyse d'échappement du chapitre 105 supprime certaines allocations d'objets qui ne quittent pas une méthode, mais pas toutes.

```java
// Chaque Long ajouté est un objet sur le tas
List<Long> montants = new ArrayList<>();
for (Commande c : commandes) montants.add(c.montant());
long total = 0;
for (Long m : montants) total += m;

// Même calcul sans liste ni objets intermédiaires
long total2 = 0;
for (Commande c : commandes) total2 += c.montant();

// Message construit seulement si le niveau est actif
log.debug("Commande {} traitée", commande.id());
```

Le réflexe inverse, recycler les objets dans des réserves maison, est rarement utile en Java ou en JavaScript : l'allocation est très bon marché, et un objet gardé longtemps est promu dans la vieille génération, où il coûte davantage et où chaque écriture de référence passe par la barrière. Les réserves se justifient pour des ressources réellement coûteuses, comme les connexions ou les gros tampons.

Les caches sont l'autre grande source de pression : un cache sans borne grossit jusqu'à saturer la vieille génération. Un cache borné, de type LRU comme au chapitre 103, avec une taille ou une durée de vie maximale, garde la mémoire sous contrôle. Les **références faibles** permettent d'associer des données à un objet sans empêcher sa libération, mais elles ne remplacent pas une politique d'éviction.

Enfin, le ramasse-miettes gère la mémoire, pas les ressources. Un fichier, une connexion ou un verrou doivent être libérés explicitement, avec `try-with-resources` en Java ou un bloc `finally` ; les finaliseurs, dépréciés en Java, et `FinalizationRegistry` en JavaScript s'exécutent à un moment imprévisible, voire jamais, et ne doivent servir qu'en filet de sécurité.

## Pièges courants

Le premier piège est de régler le collecteur avant de mesurer, en empilant des options trouvées en ligne. Le deuxième est de fixer `-Xmx` ou `--max-old-space-size` à la limite du conteneur, en oubliant la mémoire hors tas. Le troisième est d'ignorer le taux d'allocation et de chercher la cause d'un 99e centile dégradé uniquement dans le code métier. Le quatrième est de confondre une fuite, où la taille après collecte monte sans cesse, avec un tas simplement trop petit. Le cinquième est de recycler des objets dans des réserves maison qui finissent dans la vieille génération. Le sixième est le cache sans borne. Le septième est d'appeler explicitement le ramasse-miettes, avec `System.gc()`, pour « aider ». Le dernier est de compter sur la finalisation pour fermer des ressources.

## Côté frontend

Dans le navigateur, le ramasse-miettes de V8 partage le fil principal du chapitre 74 avec le rendu et les gestionnaires d'événements. L'essentiel de son travail est concurrent ou incrémental, mais une animation qui alloue des objets à chaque image, dans un rappel de `requestAnimationFrame` ou un gestionnaire de défilement, multiplie les collectes mineures et finit par faire sauter des images. Réutiliser les structures dans ces boucles, éviter de recréer des tableaux et des fermetures à chaque image, et sortir les calculs lourds vers un worker limitent cet effet. L'onglet Performance des outils de développement montre les collectes dans la chronologie, et l'onglet Mémoire compare des instantanés du tas, comme au chapitre 75.

Les fuites typiques d'une application monopage sont des références oubliées : abonnements, minuteries et écouteurs non retirés au démontage d'un composant, nœuds du DOM détachés mais encore référencés par une variable ou une fermeture, caches de données sans limite, état global qui accumule l'historique de navigation. La fonction de nettoyage de `useEffect` existe pour cela, et `WeakMap` ou `WeakRef` permettent d'associer des données à un nœud ou à un objet sans le retenir. Un onglet qui reste ouvert des jours, comme un tableau de bord ou une messagerie, révèle des fuites qu'un parcours court ne montre jamais : le test d'endurance du chapitre 100 a son équivalent côté navigateur.

<aside class="key-takeaways">

Le comptage de références libère immédiatement mais fuit sur les cycles ; le ramasse-miettes traçant part des racines, marque les objets accessibles, puis balaie, compacte ou copie. Le compactage et la copie rendent l'allocation presque gratuite : ce qui coûte, ce sont les survivants. L'hypothèse générationnelle, selon laquelle la plupart des objets meurent jeunes, justifie une jeune génération collectée souvent par copie et une vieille génération collectée rarement, reliées par une barrière d'écriture. Chaque collecteur arbitre entre débit, latence et empreinte : Parallel privilégie le débit, G1 vise un objectif de pause, ZGC garde des pauses sous la milliseconde en travaillant en concurrence. Le taux d'allocation fixe la fréquence des collectes, et les pauses se lisent dans le 99e centile plus que dans la moyenne. Le journal du ramasse-miettes et la taille du tas après collecte distinguent pression et fuite. Le tas se dimensionne en proportion de la limite du conteneur, et le meilleur réglage reste d'allouer moins, de borner les caches et de libérer explicitement les ressources.

</aside>
