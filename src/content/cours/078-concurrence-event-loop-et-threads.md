---
numero: 78
titre: "Concurrence : event loop et threads"
objectif: "Comparer le modèle de Node avec celui de Java et savoir où chacun brille."
partie: "VIII"
---

Le chapitre 74 a montré que l'ordonnanceur fait avancer de nombreux fils d'exécution sur quelques cœurs, et que les fils d'un même processus partagent leur mémoire. Ce chapitre traite des conséquences de ce partage et des deux grandes façons d'organiser un serveur qui doit traiter des milliers de requêtes à la fois. La première, celle de Java et de Spring dans sa forme classique, attribue un fil à chaque requête et protège l'état partagé par des verrous. La seconde, celle de Node, n'exécute le code que sur un seul fil et ne bloque jamais, grâce à une boucle d'événements. Chacune a ses forces et ses pièges, et les fils virtuels de Java ont récemment rapproché les deux mondes.

## Le problème : l'état partagé

Deux fils qui lisent la même donnée ne posent aucun problème. Les difficultés commencent quand au moins l'un d'eux la modifie. L'opération la plus simple, incrémenter un compteur, n'est pas atomique : elle se décompose en une lecture, un calcul et une écriture, et l'ordonnanceur peut interrompre un fil entre ces étapes.

```javascript
  fil A                 fil B              compteur
  lit 41                                   41
                        lit 41             41
  écrit 42                                 42
                        écrit 42           42  (attendu : 43)
```

Une incrémentation est perdue. C'est une **condition de course** (race condition) : le résultat dépend de l'ordre, imprévisible, dans lequel les fils s'entrelacent. Ce bogue est d'autant plus redoutable qu'il est rare : il peut passer tous les tests, n'apparaître qu'en production sous forte charge, et disparaître dès qu'on ajoute un message de journal qui modifie le minutage. La même forme, « lire, décider, écrire », produit la mise à jour perdue rencontrée en base de données avec le contrôle de version optimiste des chapitres 52 et 63.

```java
public class Compteur {
  private long valeur = 0;
  public void incrementer() { valeur++; } // non atomique
}
// 1000 fils x 1000 appels : le total final est presque
// toujours inférieur à 1 000 000
```

## Sections critiques et verrous

La solution classique consiste à délimiter une **section critique**, un morceau de code qu'un seul fil à la fois peut exécuter, protégé par un **verrou** (lock ou mutex, pour exclusion mutuelle). Un fil qui trouve le verrou pris attend qu'il soit libéré.

```java
public class Compteur {
  private long valeur = 0;
  public synchronized void incrementer() { valeur++; }
  public synchronized long lire() { return valeur; }
}
```

Le mot-clé `synchronized` utilise le verrou intrinsèque de l'objet ; les classes de `java.util.concurrent.locks` offrent des verrous plus riches, avec délai d'attente maximal ou séparation entre lecteurs et écrivains. Les verrous ont un coût : les fils qui attendent ne travaillent pas, et un verrou très disputé transforme un programme parallèle en programme séquentiel. La **granularité** est un compromis : un verrou global est simple mais devient un goulot d'étranglement, des verrous fins augmentent le parallélisme mais multiplient les risques d'erreur. Et il faut que la lecture soit protégée autant que l'écriture, sans quoi un fil peut lire une valeur à moitié mise à jour ou périmée.

## Interblocages et autres pathologies

Dès qu'un fil prend plusieurs verrous, un nouveau danger apparaît : l'**interblocage** (deadlock). Le fil A tient le verrou du compte X et attend celui du compte Y ; le fil B tient Y et attend X. Aucun ne lâchera prise, et les deux restent bloqués indéfiniment, sans erreur ni consommation de processeur. La parade la plus simple est d'**acquérir toujours les verrous dans le même ordre**, par exemple par identifiant croissant de compte ; on peut aussi utiliser des tentatives avec délai maximal, qui transforment l'attente infinie en échec explicite. Les bases de données détectent elles-mêmes leurs interblocages et annulent l'une des transactions, comme on l'a vu dans la partie consacrée aux bases de données.

D'autres pathologies existent. La **famine** survient quand un fil n'obtient jamais le verrou parce que d'autres passent toujours avant lui. L'**interblocage actif** (livelock) voit deux fils qui se cèdent poliment la place à l'infini sans jamais progresser. Un instantané des piles de tous les fils, obtenu avec `jstack` ou `jcmd PID Thread.print`, montre qui attend quel verrou et révèle les interblocages, que la JVM signale d'ailleurs explicitement.

## Des outils de plus haut niveau

Écrire du code correct avec des verrous bruts est difficile ; on préfère des outils qui encapsulent cette difficulté.

- Les **variables atomiques** (`AtomicLong`, `AtomicReference`) s'appuient sur une instruction du processeur, la comparaison suivie d'échange : « écris la nouvelle valeur seulement si la valeur actuelle est toujours celle que j'ai lue », et recommence sinon. C'est le contrôle optimiste, appliqué à une case mémoire.
- Les **collections concurrentes** comme `ConcurrentHashMap` gèrent leur synchronisation interne, avec des opérations composées atomiques comme `computeIfAbsent` ou `merge`.
- Le **sémaphore**, déjà rencontré comme cloison au chapitre 73, limite le nombre de fils qui accèdent simultanément à une ressource.
- Les **files bloquantes** relient des producteurs et des consommateurs : chaque fil travaille sur ses propres données et ne communique que par la file.

Deux stratégies évitent le problème à la racine. L'**immutabilité**, présentée au chapitre 65 : un objet qui ne change jamais peut être partagé sans verrou par autant de fils qu'on veut. Le **confinement** : une donnée qui n'appartient qu'à un seul fil n'a pas besoin de protection. La devise du langage Go résume cette philosophie : ne pas communiquer en partageant la mémoire, mais partager la mémoire en communiquant.

## Visibilité et modèle mémoire

Un dernier piège est moins intuitif. Pour aller vite, le processeur et le compilateur gardent des valeurs dans des caches ou des registres et réordonnent certaines instructions. Sans précaution, un fil peut ne **jamais voir** une écriture faite par un autre fil, par exemple un drapeau d'arrêt qui reste indéfiniment à `false` pour la boucle qui le lit. Le modèle mémoire de Java définit quand une écriture devient visible : la sortie d'un bloc `synchronized`, l'écriture d'une variable `volatile` ou le démarrage d'un fil établissent une relation d'antériorité, parente de la relation « s'est produit avant » du chapitre 69. Les outils de haut niveau cités plus haut gèrent cette visibilité pour le développeur, ce qui est une raison de plus de les préférer aux variables partagées nues.

## Le modèle à fils : un fil par requête

Un serveur Spring classique, adossé à Tomcat, dispose d'un ensemble de fils, 200 par défaut. Chaque requête entrante prend un fil, qui l'accompagne de bout en bout : il lit la requête, interroge la base, appelle un autre service, écrit la réponse. Pendant chaque attente, le fil est bloqué, endormi par le noyau.

Ce modèle a une grande qualité : le code est **séquentiel et lisible**. On écrit `var client = depot.trouver(id);` et la ligne suivante s'exécute quand le résultat est là. Les traces d'exception sont complètes, le débogueur suit naturellement le fil, et l'état propre à une requête peut vivre dans des variables locales. Il exploite aussi naturellement plusieurs cœurs pour le calcul.

Sa limite est le nombre de fils. Chacun réserve sa pile, de l'ordre du mégaoctet, et coûte des changements de contexte (chapitre 74). Avec 200 fils, le serveur ne peut traiter que 200 requêtes simultanées, même si toutes ne font qu'attendre. Le chapitre 73 a montré la conséquence : une dépendance lente bloque les fils un à un, jusqu'à la panne en cascade. Pour des services qui attendent beaucoup et calculent peu, le modèle gaspille ses fils à dormir.

## Le modèle à boucle d'événements

Node fait le pari inverse : un seul fil exécute tout le code JavaScript, et ce fil **ne doit jamais attendre**. Quand le code lance une opération d'entrée-sortie, une requête HTTP, une lecture de base ou de fichier, Node la confie au système, ou au petit ensemble de fils de libuv vu au chapitre 74, enregistre la fonction à rappeler, et passe immédiatement à autre chose. Le noyau signale ensuite que des données sont arrivées, par des mécanismes comme epoll sous Linux, et la **boucle d'événements** exécute les rappels correspondants, un par un.

```javascript
          +---------------------------+
          |     boucle d'événements   |
          |  1. minuteries échues     |
          |  2. entrées-sorties prêtes|<-- noyau (epoll)
          |  3. setImmediate          |
          |  4. fermetures            |
          +-------------+-------------+
                        |  entre chaque rappel :
                        v
          microtâches (promesses résolues)
```

Entre chaque rappel, Node vide la file des **microtâches**, où se trouvent notamment les suites des promesses résolues, c'est-à-dire le code qui suit un `await`. Un seul fil peut ainsi gérer des dizaines de milliers de connexions simultanées, chacune ne coûtant que quelques objets en mémoire et non une pile entière. Aucun verrou n'est nécessaire pour l'état en mémoire : entre deux `await`, un morceau de code s'exécute sans jamais être interrompu par un autre.

## Ce qui bloque la boucle

La contrepartie est brutale : tout calcul long **bloque toutes les requêtes**. Si un gestionnaire calcule pendant 500 millisecondes, aucune autre requête n'avance pendant ce temps, aucune minuterie ne se déclenche, et même la sonde de santé ne répond plus. Les coupables habituels sont le traitement synchrone d'un gros volume (un `JSON.parse` de plusieurs dizaines de mégaoctets, un tri ou une agrégation en mémoire), les fonctions synchrones de l'API de Node (`readFileSync`, les variantes synchrones du chiffrement ou de la compression), le hachage d'un mot de passe dans le fil principal, et une expression régulière mal écrite qui explose sur certaines entrées.

```javascript
// bloque la boucle pendant tout le calcul
app.get("/rapport", (req, res) => {
  res.json(agregerEnMemoire(chargerTout()));
});

// le calcul part dans un autre fil
import { Worker } from "node:worker_threads";
app.get("/rapport", (req, res) => {
  const w = new Worker("./agreger.js");
  w.once("message", (r) => res.json(r));
  w.once("error", () => res.sendStatus(500));
});
```

On mesure le **retard de la boucle** (event loop lag), la différence entre l'instant où une minuterie devait se déclencher et celui où elle se déclenche réellement : c'est l'indicateur de santé principal d'un service Node. Les remèdes sont de déplacer le calcul dans des `worker_threads`, de le découper en morceaux, de le confier à un autre service, et, pour exploiter plusieurs cœurs, de lancer plusieurs processus Node derrière un répartiteur.

## La concurrence existe aussi en JavaScript

Un fil unique ne met pas à l'abri des conditions de course. Chaque `await` est un point où d'autres rappels peuvent s'exécuter, et une séquence « lire, attendre, écrire » qui traverse un `await` est exposée au même entrelacement que deux fils.

```javascript
async function reserver(id: string) {
  const stock = await lireStock(id);   // les deux requêtes
  if (stock > 0) {                     // lisent 1
    await ecrireStock(id, stock - 1);  // les deux réservent
  }
}
```

Deux requêtes simultanées lisent toutes deux un stock de 1, et la dernière unité est vendue deux fois. La correction est la même qu'ailleurs : rendre l'opération atomique là où vit la donnée, par un `UPDATE ... WHERE stock > 0` conditionnel en base, plutôt que de raisonner sur une valeur lue avant une attente. Le fil unique protège les structures en mémoire entre deux `await`, pas les données externes.

## Les fils virtuels et la programmation réactive

Pour échapper à la limite du nombre de fils sans renoncer au code séquentiel, Java a d'abord proposé la **programmation réactive** (Spring WebFlux, Reactor, RxJava) : un petit nombre de fils et des flux asynchrones composés par des opérateurs, sur le modèle de la boucle d'événements. Le modèle est efficace, mais le code devient une chaîne d'opérateurs plus difficile à lire, à tester et à déboguer, et un seul appel bloquant oublié dans la chaîne paralyse un fil partagé.

Les **fils virtuels** de Java 21, présentés au chapitre 74, offrent une autre voie : on écrit du code bloquant ordinaire, mais chaque requête reçoit un fil virtuel très léger, que la JVM détache de son fil porteur à chaque attente. On obtient l'efficacité de la boucle d'événements avec la lisibilité du fil par requête. Dans Spring Boot, une propriété suffit à les activer pour le traitement des requêtes. Deux précautions demeurent : un fil virtuel qui attend à l'intérieur d'un bloc `synchronized` peut rester attaché à son porteur dans les versions antérieures à Java 24, et l'abondance de fils déplace le goulot vers les ressources réelles, comme l'ensemble de connexions à la base, qu'il faut toujours limiter, par exemple avec un sémaphore.

## Comparer et choisir

```javascript
                  Fil par requête   Boucle d'évts   Fils virtuels
  Code            séquentiel        async/await     séquentiel
  Connexions      centaines         dizaines de k   dizaines de k
  Calcul lourd    tous les cœurs    bloque tout     tous les cœurs
  État partagé    verrous           sans verrou*    verrous
  Mémoire/conn.   une pile          quelques objets petite pile
  * entre deux await seulement
```

La boucle d'événements brille pour les services qui attendent beaucoup et calculent peu : passerelles, BFF (chapitre 54), serveurs de WebSocket ou de flux d'événements, outils qui orchestrent des appels. Le modèle à fils, surtout avec des fils virtuels, convient à des services métier riches qui mêlent accès aux données et calcul, et qui profitent des transactions et de l'écosystème de la JVM. Pour du calcul pur, seuls des fils réels ou des processus multiples exploitent tous les cœurs. Dans tous les cas, la question à poser est la même : où le service passe-t-il son temps, à attendre ou à calculer ?

## Pièges courants

Le premier piège est de **partager un état mutable sans protection**, par exemple un formateur de dates non conçu pour les accès concurrents placé dans un champ statique. Le deuxième est le **« vérifier puis agir »** sur une donnée externe, en Java comme en JavaScript, au lieu d'une opération atomique. Le troisième est l'**ordre incohérent des verrous**, source d'interblocages. Le quatrième est de **bloquer la boucle d'événements** par un calcul ou une fonction synchrone. Le cinquième est d'**oublier un `await`**, ce qui laisse une promesse s'exécuter sans que ses erreurs soient traitées. Le dernier est de croire que les fils virtuels rendent les ressources illimitées : la base de données, elle, ne l'est pas.

## Côté frontend

Le navigateur fonctionne exactement sur le modèle de Node : un fil principal, une boucle d'événements, des tâches et des microtâches. Les tâches longues du chapitre 74 sont l'équivalent du blocage de la boucle côté serveur. Et les conditions de course y sont fréquentes, sous la forme de **réponses dans le désordre** : un utilisateur tape rapidement dans un champ de recherche, la requête pour « rea » revient après celle pour « react », et l'écran affiche des résultats périmés. Le chapitre 66 a présenté le phénomène ; dans un composant React, la parade consiste à ignorer ou annuler la réponse d'un effet devenu obsolète.

```javascript
useEffect(() => {
  const ctrl = new AbortController();
  rechercher(terme, { signal: ctrl.signal })
    .then(setResultats)
    .catch((e) => {
      if (e.name !== "AbortError") setErreur(e);
    });
  return () => ctrl.abort(); // la réponse obsolète est jetée
}, [terme]);
```

Les bibliothèques de récupération de données comme TanStack Query règlent ce problème en associant chaque réponse à sa clé de requête. Les **fermetures périmées** sont une autre forme du même thème : un rappel qui capture une ancienne valeur d'état et l'utilise plus tard, quand elle a changé ; les mises à jour fonctionnelles, `setCompteur((c) => c + 1)`, sont l'équivalent d'une opération atomique sur l'état. Enfin, les Web Workers apportent de vrais fils au navigateur, sans mémoire partagée par défaut : ils communiquent par messages, selon la devise du confinement. Un `SharedArrayBuffer` permet de partager de la mémoire entre fils, avec les opérations `Atomics` pour la protéger, mais il est réservé à des cas très spécialisés.

<aside class="retenir">

Dès que plusieurs fils modifient une même donnée, une séquence « lire, décider, écrire » non protégée produit des conditions de course, rares et difficiles à reproduire. Les verrous protègent les sections critiques au prix d'attentes ; plusieurs verrous pris dans un ordre incohérent mènent à l'interblocage. Variables atomiques, collections concurrentes, sémaphores, files, immutabilité et confinement évitent de manipuler des verrous bruts. Le modèle à fils par requête offre un code séquentiel lisible mais limite le nombre de requêtes simultanées et gaspille des fils qui attendent. La boucle d'événements de Node gère des dizaines de milliers de connexions sur un seul fil sans verrou, mais tout calcul long bloque toutes les requêtes ; on surveille le retard de la boucle et l'on déplace le calcul dans des workers. Un `await` est un point d'entrelacement : les données externes se protègent par des opérations atomiques. Les fils virtuels de Java combinent la lisibilité du code bloquant et l'efficacité de la boucle d'événements, sans rendre les ressources illimitées. Le navigateur suit le modèle de Node, avec ses réponses dans le désordre à annuler.

</aside>
