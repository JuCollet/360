---
number: 100
title: "Profiling et tests de charge"
goal: "Mesurer avant d'optimiser, et savoir combien d'utilisateurs une application encaisse."
part: "XI"
---

Deux questions reviennent dans la vie de toute application. La première : pourquoi ce traitement est-il lent, et où le temps passe-t-il exactement ? La seconde : combien d'utilisateurs simultanés le système encaisse-t-il avant de se dégrader, et comment se comporte-t-il au-delà ? Le **profilage** répond à la première en observant l'intérieur d'un programme ; les **tests de charge** répondent à la seconde en observant le système de l'extérieur, sous un trafic contrôlé. Les deux reposent sur le même principe : mesurer avant d'agir. Ce chapitre présente les profileurs et la lecture d'un graphe en flammes, le profilage de la mémoire et le profilage continu, les différents types de tests de charge, les modèles de génération de trafic et leurs pièges, puis la lecture des résultats et leur place dans le pipeline.

## Mesurer avant d'optimiser

L'intuition sur la performance est presque toujours fausse. Un développeur soupçonne la boucle qu'il vient d'écrire ; le profil montre que 60 % du temps passe dans la sérialisation JSON, dans une expression régulière recompilée à chaque appel ou dans la journalisation. Optimiser sans mesurer, c'est rendre le code plus complexe à un endroit qui ne compte pas.

La loi d'Amdahl du chapitre 74 donne la mesure du gain possible : accélérer infiniment une partie qui représente 5 % du temps total ne fait gagner que 5 %. On commence donc par localiser où le temps passe réellement, on agit sur la plus grosse part, puis on mesure de nouveau, car la répartition change après chaque correction. La démarche suit la méthode du chapitre 80 : observer, formuler une hypothèse, vérifier, corriger, vérifier encore. Elle suppose aussi un **objectif** : sans SLO (chapitre 98) ni budget de performance (chapitre 99), on ne sait pas quand s'arrêter.

## Le profilage : principes

Un **profileur** observe un programme en cours d'exécution et attribue le temps ou les ressources consommés à des fonctions. Deux techniques existent. L'**instrumentation** ajoute du code à l'entrée et à la sortie de chaque fonction : le résultat est exact mais le surcoût est important et fausse les mesures des petites fonctions. L'**échantillonnage** interrompt le programme à intervalle régulier, par exemple cent fois par seconde, et relève la pile d'appels en cours : une fonction présente dans 30 % des échantillons consomme environ 30 % du temps. Le surcoût est faible, ce qui rend l'échantillonnage utilisable en production.

Il faut aussi distinguer le **temps processeur** du **temps mur**. Un profil processeur ne voit que les fils en train de calculer ; une requête qui passe 400 millisecondes à attendre la base n'y apparaît presque pas. Pour ces attentes, on utilise un profil du temps mur, qui échantillonne aussi les fils bloqués, ou un profil des verrous, ou simplement la trace distribuée du chapitre 97, qui montre où une requête attend. Choisir le bon type de profil selon que le traitement est lié au processeur ou aux entrées-sorties (chapitre 74) évite de chercher au mauvais endroit.

## Lire un graphe en flammes

Le **graphe en flammes** est la représentation standard d'un profil par échantillonnage. Chaque rectangle est une fonction ; la fonction appelante est en dessous, les fonctions appelées au-dessus. La **largeur** d'un rectangle est proportionnelle au nombre d'échantillons où cette fonction apparaît dans la pile, donc au temps passé dans la fonction et dans tout ce qu'elle appelle. L'axe horizontal n'est pas le temps : les fonctions sont triées par ordre alphabétique pour regrouper les piles identiques.

```javascript
                 [formatDate          ]
[requeteSql    ] [serialiserJson             ][journal]
[chargerProduits][traiterRequete                      ]
[main                                                 ][gc    ]
```

On lit d'abord les **plateaux** : les rectangles larges au sommet, qui consomment du temps par eux-mêmes sans rien appeler. Ici, `formatDate` occupe une grande partie de `serialiserJson` : la mise en forme de dates, appelée pour chaque champ de chaque produit, domine la sérialisation. La largeur de `gc` signale par ailleurs un ramasse-miettes très sollicité, symptôme d'allocations excessives. Le **graphe en glaçons** est la même figure inversée, et le **graphe différentiel** colore les écarts entre deux profils, ce qui montre directement ce qu'une nouvelle version a ajouté ou supprimé.

## Les outils de profilage

Chaque environnement d'exécution fournit ses profileurs. Sur la JVM, **JFR** (Java Flight Recorder) enregistre en continu, avec un surcoût d'environ 1 %, l'utilisation du processeur, les allocations, les pauses du ramasse-miettes, les verrous et les entrées-sorties ; on le lit avec Java Mission Control. **async-profiler** produit directement des graphes en flammes du processeur, des allocations ou du temps mur, sans le biais des points de sûreté qui fausse certains profileurs Java. Pour Node, l'option `--cpu-prof` écrit un profil lisible dans l'onglet Performance des outils de développement, et `--inspect` permet de s'attacher au processus en cours (chapitre 80).

```bash
# JVM : enregistrement JFR de 60 s sur le processus 4321
$ jcmd 4321 JFR.start duration=60s filename=/tmp/prof.jfr
# async-profiler : graphe en flammes du processeur, 30 s
$ asprof -d 30 -e cpu -f /tmp/flamme.html 4321
# Node : profil processeur écrit à la sortie du processus
$ node --cpu-prof --cpu-prof-dir=/tmp/profils serveur.js
# Linux : profil de toute la machine, noyau compris
$ perf record -F 99 -a -g -- sleep 30
```

L'outil `perf` du chapitre 80 profile toute la machine, noyau compris, mais demande des informations de symboles pour les langages compilés à la volée comme Java ou JavaScript. On profile de préférence sous une charge représentative : un profil pris sur un serveur au repos montre surtout le ramasse-miettes et les tâches de fond.

## Profiler la mémoire et les allocations

La mémoire se profile sous deux angles. Les **fuites** se trouvent en comparant deux instantanés du tas pris à quelques minutes d'intervalle, comme au chapitre 75 : les objets dont le nombre ne cesse de croître désignent la référence oubliée. Les **allocations** se profilent comme le processeur, par échantillonnage : un graphe en flammes des allocations montre quelles fonctions créent le plus d'objets.

Un fort **taux d'allocation** ne fuit pas forcément, mais il coûte cher : chaque objet créé doit ensuite être examiné et libéré, et le ramasse-miettes consomme alors une part notable du processeur et provoque des pauses qui gonflent les centiles élevés de latence. Le fonctionnement du ramasse-miettes sera détaillé dans la partie consacrée aux fondamentaux. Les remèdes classiques sont de réutiliser des tampons, d'éviter les conversions répétées entre chaînes et objets, de diffuser les gros documents en flux plutôt que de les charger entièrement, et de ne pas construire de chaînes de journalisation qui ne seront jamais écrites.

## Le profilage continu

Le profilage ponctuel répond à un problème connu ; le **profilage continu** enregistre en permanence des profils à faible surcoût sur toutes les instances de production et les conserve, comme on conserve des métriques. Il permet de répondre après coup à des questions comme « qu'est-ce qui consommait le processeur hier à 14 h pendant le pic ? » ou « quelle fonction la version 2.14 a-t-elle rendue plus coûteuse ? », grâce aux graphes différentiels entre versions. Les profils peuvent être reliés aux traces du chapitre 97 : depuis un span lent, on accède aux échantillons pris pendant son exécution. OpenTelemetry intègre désormais les profils comme quatrième signal, aux côtés des journaux, des métriques et des traces. Le gain se mesure aussi en coût : réduire de 20 % le processeur d'un service très sollicité réduit d'autant le nombre d'instances (chapitre 95).

## Les micro-benchmarks et leurs pièges

Pour comparer deux implémentations d'une fonction, on écrit un **micro-benchmark** qui l'exécute des millions de fois. L'exercice est piégeux. Le compilateur à la volée optimise le code après l'avoir vu tourner, ce qui impose une phase d'**échauffement** avant de mesurer ; il peut aussi supprimer un calcul dont le résultat n'est jamais utilisé, et l'on croit alors mesurer une fonction qui ne s'exécute plus. Les données de test trop régulières favorisent la prédiction de branchement et les caches du processeur d'une façon que la production ne reproduira pas. Des outils dédiés, comme JMH pour Java, gèrent l'échauffement, les répétitions et l'élimination du code mort ; en JavaScript, on répète la mesure avec `performance.now()` et on compare des distributions plutôt qu'une seule valeur. Le fonctionnement des compilateurs à la volée sera détaillé dans la partie consacrée aux fondamentaux. Un micro-benchmark répond à une question étroite ; seul un test de charge dit si le gain compte à l'échelle du système.

## Les types de tests de charge

Un **test de charge** envoie au système un trafic artificiel contrôlé et mesure sa réponse : latence, taux d'erreurs, débit, consommation de ressources. Chaque forme de trafic répond à une question différente.

```javascript
Type       Forme du trafic            Question posée
Fumée      faible, quelques minutes   script et cible marchent ?
Charge     attendu, 30 à 60 min       les SLO tiennent-ils ?
Stress     croissant jusqu'à rupture  où et comment ça casse ?
Pic        saut brutal                un afflux est-il absorbé ?
Endurance  normal, 4 à 24 h           fuites, dérives ?
Capacité   paliers successifs         débit max sous les SLO ?
```

Le test de **stress** cherche le point de rupture, mais surtout la manière de rompre : un système bien conçu se dégrade proprement en rejetant l'excédent par le délestage du chapitre 73, puis récupère seul quand la charge baisse. Un système fragile s'effondre, enchaîne les nouveaux essais et ne récupère pas. Le test d'**endurance** révèle ce que les tests courts ne voient pas : fuite mémoire, journaux qui remplissent le disque, ensemble de connexions qui s'épuise lentement, table qui grossit sans index adapté.

## Modèle ouvert, modèle fermé

Un générateur de charge peut fonctionner selon deux modèles. Dans le **modèle fermé**, un nombre fixe d'utilisateurs virtuels envoie chacun une requête, attend la réponse, puis recommence. Dans le **modèle ouvert**, de nouvelles requêtes arrivent à un rythme fixé, par exemple 200 par seconde, qu'il y ait ou non des réponses en attente. Le trafic réel d'un site public est ouvert : les utilisateurs arrivent sans se soucier de la lenteur des autres.

La différence devient décisive quand le système ralentit. En modèle fermé, si la latence double, chaque utilisateur virtuel envoie deux fois moins de requêtes : la charge diminue d'elle-même et le système semble tenir. Ce biais porte un nom, l'**omission coordonnée** : le générateur omet d'envoyer précisément les requêtes qui auraient subi la lenteur, et les centiles élevés mesurés sont faussement bons. Le modèle ouvert, appelé taux d'arrivée dans la plupart des outils, reproduit au contraire l'accumulation des requêtes en attente. La **loi de Little** relie les grandeurs : le nombre moyen de requêtes en cours égale le débit multiplié par la durée moyenne. À 200 requêtes par seconde et 250 millisecondes par requête, le système traite en moyenne 50 requêtes simultanées ; si la durée passe à 2 secondes, il en traite 400, et les fils, les connexions et la mémoire doivent suivre.

## Écrire un test de charge

Les outils courants sont k6, Gatling, JMeter et Locust. Un bon script reproduit un **parcours** réaliste plutôt qu'une seule URL, avec des données variées pour éviter de ne mesurer que le cache, et des **seuils** qui reprennent les SLO pour que le test réussisse ou échoue sans interprétation.

```javascript
import http from "k6/http";
import { check } from "k6";

export const options = {
  scenarios: {
    catalogue: {
      executor: "ramping-arrival-rate",
      startRate: 10,
      timeUnit: "1s",
      preAllocatedVUs: 300,
      stages: [
        { target: 200, duration: "5m" },
        { target: 200, duration: "30m" },
        { target: 0, duration: "2m" },
      ],
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.001"],
    http_req_duration: ["p(95)<300", "p(99)<800"],
  },
};

export default function () {
  const page = 1 + Math.floor(Math.random() * 50);
  const res = http.get(
    `https://api.exemple.test/produits?page=${page}`);
  check(res, { "statut 200": (r) => r.status === 200 });
}
```

L'exécuteur à taux d'arrivée applique le modèle ouvert : 200 requêtes par seconde après une montée de cinq minutes, maintenues trente minutes. Les seuils traduisent un SLO de disponibilité et deux SLO de latence ; le code de retour de l'outil devient non nul s'ils sont dépassés, ce qui permet de l'utiliser en CI comme n'importe quel test (chapitre 77).

## Un environnement et une observation réalistes

Un test de charge ne vaut que par son réalisme. L'**environnement** cible doit ressembler à la production : mêmes tailles d'instances, mêmes limites de conteneurs, même configuration de l'ensemble de connexions, et surtout un volume de données comparable, car une requête rapide sur mille lignes peut être catastrophique sur dix millions. Les dépendances externes, comme un prestataire de paiement, se remplacent par des doublures (chapitre 84) dont la latence est simulée. Le **générateur** lui-même ne doit pas être le goulot : s'il sature son processeur ou son réseau, il mesure ses propres limites. On le place dans la même région que la cible et l'on surveille ses ressources.

Pendant le test, on observe le système avec les outils de la partie consacrée à l'observabilité : métriques RED côté service, méthode USE côté machines (chapitre 80), traces des requêtes lentes, profil processeur pris au moment où la latence décroche. Le test de charge dit **quand** le système se dégrade ; l'observation et le profil disent **pourquoi**.

## Lire les résultats

Le résultat le plus parlant est la courbe de la latence en fonction du débit. Tant que la charge reste modérée, la latence est presque constante ; puis apparaît un **coude**, au-delà duquel une ressource sature, les files d'attente se forment et la latence monte brutalement, avant que les erreurs n'apparaissent.

```javascript
latence p99
  │                                        ╱
  │                                      ╱
  │                                   ╱
  │                            ___╱
  │___________________________╱
  └────────────────────────────┬──────────── débit
                               coude
```

La **capacité utile** se situe avant le coude, à l'endroit où les SLO sont encore respectés, et non au point de rupture. On garde ensuite une **marge** pour les pics et la perte d'une instance ou d'une zone : un service dont la capacité utile est de 1 000 requêtes par seconde réparties sur trois zones ne doit pas dépasser environ 650 requêtes par seconde en temps normal s'il doit survivre à la perte d'une zone. Ces chiffres alimentent la planification de capacité et les seuils d'autoscaling du chapitre 101.

## Les tests de performance dans le pipeline

Le post-mortem modèle du chapitre 98 citait un test de charge absent du pipeline parmi les causes contributives. Un test complet de trente minutes ne trouve pas sa place à chaque fusion, mais plusieurs niveaux se complètent. Un **test de fumée** de charge, court, vérifie à chaque déploiement en préproduction que rien ne s'effondre. Un test de charge plus long tourne chaque nuit ou avant chaque mise en production importante, et ses résultats sont comparés à la référence précédente pour détecter les régressions de 10 ou 20 %. Les tests de stress et d'endurance se planifient avant un événement attendu, comme un lancement ou une période de soldes. Le canari du chapitre 87 complète le dispositif en mesurant la nouvelle version sous le trafic réel.

## Pièges courants

Le premier piège est d'optimiser **sans profil**, sur intuition. Le deuxième est de profiler le processeur pour un problème d'**attente**, qui ne s'y voit pas. Le troisième est de croire un micro-benchmark sans échauffement ni protection contre l'élimination du code mort. Le quatrième est le test de charge en **modèle fermé** qui masque les dégradations par omission coordonnée. Le cinquième est de tester une seule URL toujours identique, donc **le cache** plutôt que le système. Le sixième est l'environnement trop petit ou trop vide, ou le générateur saturé. Le septième est de lire la **moyenne** de latence plutôt que les centiles. Le dernier est de lancer un test de charge contre la production ou un service tiers sans prévenir personne, ce qui ressemble à s'y méprendre à une attaque.

## Côté frontend

L'onglet Performance des outils de développement est un profileur par échantillonnage du fil principal : il affiche un graphe en flammes des tâches, avec les tâches longues signalées, les recalculs de style et de mise en page, et les rendus. On y profile toujours avec un **bridage du processeur** (quatre à six fois plus lent) et du réseau, car la machine du développeur est bien plus rapide que le téléphone médian. Le profileur des outils de développement de React montre quels composants se rendent, combien de fois et pourquoi, ce qui repère les rendus inutiles avant de recourir à `memo` ou `useMemo`. Les marques `performance.mark` et `performance.measure` placées autour d'un traitement apparaissent sur la même chronologie et peuvent être envoyées à la télémétrie.

Côté charge, un BFF ou un serveur de rendu se teste comme n'importe quel service, avec une attention particulière au rendu côté serveur, souvent lié au processeur. Simuler des centaines de vrais navigateurs coûte très cher : on réserve les tests en navigateur réel à quelques parcours, combinés à un test de charge au niveau HTTP pour le volume. Enfin, un traitement lourd identifié par le profil peut quitter le fil principal pour un Web Worker (chapitre 74).

<aside class="key-takeaways">

On mesure avant d'optimiser, et l'on agit sur la plus grosse part du temps, comme l'impose la loi d'Amdahl. Le profilage par échantillonnage, à faible surcoût, attribue le temps aux fonctions ; on distingue temps processeur et temps mur. Le graphe en flammes se lit par la largeur et les plateaux, et sa version différentielle compare deux versions. JFR, async-profiler, `--cpu-prof`, `perf` et l'onglet Performance couvrent les environnements courants ; la mémoire se profile par instantanés comparés et par taux d'allocation ; le profilage continu conserve les profils de production. Les micro-benchmarks exigent échauffement et prudence. Les tests de charge se déclinent en fumée, charge, stress, pic, endurance et capacité ; le modèle ouvert évite l'omission coordonnée, et la loi de Little relie débit, durée et concurrence. Un test utile reproduit des parcours et des volumes réalistes, porte les SLO comme seuils, s'accompagne d'observation, et sa lecture situe la capacité utile avant le coude, avec une marge. Il trouve sa place dans le pipeline à plusieurs niveaux.

</aside>
