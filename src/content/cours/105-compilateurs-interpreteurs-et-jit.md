---
numero: 105
titre: "Compilateurs, interpréteurs et JIT"
objectif: "Savoir comment V8 ou la JVM exécutent le code."
partie: "XII"
---

Un processeur n'exécute que des instructions machine, propres à son architecture. Entre le code qu'on écrit et ces instructions, il y a toujours un traducteur : un **compilateur**, qui traduit le programme à l'avance, un **interpréteur**, qui l'exécute instruction par instruction, ou, dans la JVM et dans V8, une combinaison des deux avec un compilateur **à la volée** (JIT, Just-In-Time) qui optimise le code pendant qu'il tourne. Plusieurs chapitres précédents ont rencontré les conséquences de ces choix sans les détailler : l'échauffement des micro-benchmarks au chapitre 100, le démarrage lent de la JVM pendant une mise à l'échelle au chapitre 101, les isolats de V8 en périphérie au chapitre 92. Ce chapitre reprend la chaîne qui va du texte source à l'exécution, puis la façon dont la JVM et V8 rendent rapide un code qui ne l'est pas au départ, et ce que cela implique pour mesurer, déployer et écrire du code.

## Du texte source au code exécutable

Un compilateur, quel qu'il soit, enchaîne les mêmes grandes étapes. L'**analyse lexicale** découpe le texte en jetons : mots-clés, identifiants, nombres, opérateurs. L'**analyse syntaxique** assemble ces jetons selon la grammaire du langage et produit un arbre. L'**analyse sémantique** vérifie ce que la grammaire ne voit pas : variables déclarées, types compatibles, appels conformes aux signatures. Le compilateur traduit ensuite l'arbre en une **représentation intermédiaire**, plus proche de la machine mais indépendante d'un processeur, sur laquelle il applique ses optimisations. La dernière étape génère le code de la cible : instructions x86 ou ARM, bytecode d'une machine virtuelle, ou même un autre langage source.

```javascript
Source      prix * (1 + taux)
   │  analyse lexicale
Jetons      prix  *  (  1  +  taux  )
   │  analyse syntaxique
Arbre       Multiplication
            ├── Identifiant prix
            └── Addition
                ├── Nombre 1
                └── Identifiant taux
   │  analyse sémantique, optimisation, génération
Cible       instructions machine ou bytecode
```

Cette séparation explique pourquoi un même langage peut avoir plusieurs compilateurs, et pourquoi une même infrastructure comme LLVM sert de fondation à des langages différents : chacun fournit son analyseur, et partage l'optimisation et la génération de code.

## L'arbre syntaxique abstrait

L'**arbre syntaxique abstrait** (AST, Abstract Syntax Tree) est la forme sous laquelle presque tous les outils manipulent du code. Il ne garde que la structure : les parenthèses, les espaces et les points-virgules ont disparu, chaque nœud représente une construction du langage, appel, affectation, condition. Le compilateur TypeScript vérifie les types en parcourant l'AST ; ESLint signale un problème en cherchant des motifs dans l'arbre ; Prettier jette la mise en forme d'origine et réimprime l'arbre selon ses règles ; Babel et les codemods transforment un arbre en un autre, puis régénèrent le texte. Un outil qui travaille sur l'AST plutôt que sur le texte distingue un identifiant d'une chaîne qui contient le même mot, ce qu'aucune expression régulière ne fait de façon fiable.

Les explorateurs d'AST en ligne affichent l'arbre de n'importe quel extrait, et l'écriture d'une règle de lint personnalisée se résume souvent à décrire le motif d'arbre à repérer et le message à afficher.

## La compilation anticipée

Les langages comme C, C++, Rust et Go sont compilés **à l'avance** (AOT, Ahead-Of-Time) : le compilateur produit un exécutable en code machine pour une architecture et un système donnés. Le programme démarre immédiatement à pleine vitesse, consomme peu de mémoire au repos et n'a besoin d'aucun environnement d'exécution sur la machine cible, d'où des images de conteneur minuscules au chapitre 83. En contrepartie, le compilateur ne connaît pas les données réelles : il optimise pour tous les cas possibles. Il faut aussi produire un binaire par architecture, ce que la compilation croisée et les images multi-architectures du chapitre 83 prennent en charge. Les erreurs de typage et beaucoup d'erreurs de logique sont détectées à la compilation, ce qui allonge le cycle de construction mais raccourcit celui du débogage.

## L'interpréteur et le bytecode

Un **interpréteur** exécute le programme sans le traduire entièrement en code machine. Les interpréteurs les plus simples parcourent directement l'AST ; la plupart compilent d'abord le source en **bytecode**, une suite d'instructions compactes pour une machine virtuelle, puis exécutent ce bytecode dans une boucle qui lit chaque instruction et effectue l'opération correspondante. Python fonctionne ainsi, comme Ruby, PHP, et les premières étapes de V8 et de la JVM. Le démarrage est rapide, puisqu'il n'y a presque rien à compiler, et le même bytecode tourne sur toutes les architectures où la machine virtuelle existe. Le prix est la vitesse : chaque instruction passe par la boucle de l'interpréteur, avec un coût de répartition et sans optimisation selon le contexte, d'où un facteur de dix à cinquante par rapport au code machine optimisé sur du calcul pur.

Java occupe une position intermédiaire : `javac` compile le source en bytecode à l'avance, avec vérification des types, et la JVM exécute ce bytecode, d'abord en l'interprétant, puis en compilant à la volée les parties qui le méritent.

## Le compilateur à la volée

L'idée du **JIT** est de compiler pendant l'exécution, et seulement ce qui compte. La machine virtuelle commence par interpréter, en comptant le nombre d'appels de chaque fonction et d'itérations de chaque boucle, et en notant les types réellement rencontrés. Quand un fragment devient **chaud**, elle le compile en code machine, en s'appuyant sur ce **profil** : si une fonction n'a jamais reçu que des entiers, le code généré suppose des entiers ; si une branche n'a jamais été prise, elle est reléguée hors du chemin rapide. Ce pari sur le comportement observé permet des optimisations qu'un compilateur anticipé n'ose pas faire, et explique qu'un programme Java ou JavaScript bien échauffé rivalise souvent avec du code compilé à l'avance.

Le pari peut perdre. Si la fonction reçoit soudain une chaîne, l'hypothèse ne tient plus : la machine virtuelle abandonne le code optimisé et revient à l'interpréteur ou à un code moins spécialisé. C'est la **désoptimisation**. Elle préserve la justesse du programme, au prix d'un ralentissement temporaire et, si les hypothèses changent sans cesse, d'un cycle d'optimisations et de désoptimisations.

## La JVM : compilation par paliers

La JVM HotSpot combine un interpréteur et deux compilateurs. C1, rapide, produit vite un code correct et instrumenté pour affiner le profil ; C2, plus lent, produit un code fortement optimisé à partir de ce profil. La **compilation par paliers** fait passer une méthode de l'interpréteur à C1 après quelques milliers d'appels, puis à C2 quand elle est vraiment chaude. Les compilations s'exécutent sur des fils dédiés, en parallèle de l'application, qui continue avec l'ancienne version jusqu'à ce que la nouvelle soit prête. L'option `-XX:+PrintCompilation` montre ce travail en direct.

```bash
$ java -XX:+PrintCompilation -jar app.jar | grep calculer
  412  215    3   Tarifs::calculer (48 bytes)
  987  388    4   Tarifs::calculer (48 bytes)
 1203  388    4   Tarifs::calculer (48 bytes) made not entrant
# palier 3 : C1 avec profil ; palier 4 : C2
# made not entrant : version abandonnée (désoptimisation)
```

Il existe aussi une voie anticipée pour Java : GraalVM Native Image compile l'application entière en exécutable natif, avec un démarrage en quelques dizaines de millisecondes et une mémoire réduite, au prix d'une construction longue, de restrictions sur la réflexion et le chargement dynamique de classes, et d'un débit de pointe souvent inférieur au JIT, faute de profil réel. Entre les deux, le partage de données de classes (CDS) et la sauvegarde d'un processus déjà échauffé (CRaC) réduisent le temps de démarrage sans renoncer au JIT.

## V8 : un pipeline à plusieurs étages

V8, le moteur de Chrome et de Node, suit la même logique avec plus d'étages. L'analyseur produit l'AST, en différant l'analyse complète des fonctions qui ne sont pas encore appelées. Ignition, l'interpréteur, exécute un bytecode compact et collecte le profil. Sparkplug traduit ce bytecode en code machine sans optimisation, très vite ; Maglev produit un code moyennement optimisé ; TurboFan, le compilateur optimisant, génère le code le plus rapide pour les fonctions très chaudes. Le moteur arbitre en permanence entre le temps passé à compiler et le temps gagné à l'exécution.

En JavaScript, où un objet peut recevoir n'importe quelle propriété à tout moment, l'optimisation repose sur les **formes** d'objets, appelées classes cachées. Le moteur associe à chaque objet une forme qui décrit ses propriétés et leur position en mémoire ; deux objets construits de la même façon partagent la même forme. Chaque accès à une propriété est accompagné d'un **cache en ligne** qui retient les formes déjà rencontrées à cet endroit du code. Un site qui ne voit qu'une forme est **monomorphe** et devient un simple accès mémoire ; quelques formes le rendent polymorphe ; au-delà d'un seuil, il devient **mégamorphe** et retombe sur une recherche générique, bien plus lente.

```javascript
// Même forme : propriétés créées dans le même ordre
const a = { x: 1, y: 2 };
const b = { x: 3, y: 4 };

// Formes différentes pour le même site d'accès
const c = { y: 2, x: 1 };       // ordre inversé
const d = { x: 1 };
d.y = 2;                        // ajout après création
delete a.y;                     // passage en mode dictionnaire

function norme(p: { x: number; y: number }) {
  return Math.hypot(p.x, p.y);  // rapide si toujours une forme
}
```

En pratique, un code TypeScript bien typé produit naturellement des objets de forme stable. Les pièges sont l'ajout conditionnel de propriétés après création, `delete`, et les fonctions utilitaires très génériques appelées avec des objets de toutes les formes.

## Les optimisations du compilateur

Les compilateurs optimisants, anticipés ou à la volée, appliquent un répertoire commun. L'**inlining** remplace l'appel d'une petite fonction par son corps, ce qui supprime le coût de l'appel et ouvre la porte aux autres optimisations ; c'est la plus importante de toutes, et la raison pour laquelle les petites méthodes ne coûtent rien dans du code chaud. La **propagation des constantes** calcule à la compilation ce qui peut l'être. L'**élimination du code mort** supprime les calculs dont le résultat n'est jamais utilisé. La sortie des invariants de boucle déplace hors de la boucle ce qui ne change pas d'une itération à l'autre. L'élimination des vérifications de bornes supprime les contrôles d'indice prouvés inutiles. L'**analyse d'échappement** détecte qu'un objet ne sort jamais d'une méthode et le décompose en variables locales, sans allocation sur le tas, ce qui soulage le ramasse-miettes du chapitre 106. Un compilateur à la volée ajoute l'inlining spéculatif d'appels virtuels : si une interface n'a jamais eu qu'une implémentation chargée, l'appel devient direct, quitte à désoptimiser si une deuxième apparaît.

## Les points de sûreté

Le code optimisé ne peut pas être interrompu n'importe où pour que la machine virtuelle inspecte la pile : les registres contiennent des valeurs intermédiaires, les objets ont peut-être été décomposés par l'analyse d'échappement. La JVM insère donc des **points de sûreté**, des endroits du code compilé où l'état de chaque fil est connu et décrit : retours de méthode, sauts arrière des boucles, appels. Quand la machine virtuelle a besoin d'arrêter tous les fils, pour certaines phases du ramasse-miettes, une désoptimisation, un vidage de pile ou un instantané, elle lève un drapeau, et chaque fil s'arrête au prochain point de sûreté qu'il atteint.

Le délai pour atteindre ce point fait partie de la pause, et il peut surprendre. Une boucle comptée sur un entier, que le compilateur a débarrassée de son point de sûreté pour aller plus vite, peut retarder l'arrêt de tous les autres fils pendant toute sa durée. Les journaux de la JVM distinguent le temps pour atteindre le point de sûreté du temps passé dedans, et un temps d'atteinte élevé désigne un tel fil plutôt que le ramasse-miettes.

## Échauffement et démarrage

Un programme sur JIT a deux régimes : un **échauffement**, pendant lequel il interprète, profile et compile, et un régime établi, rapide. Pour un service, l'échauffement se traduit par des premières requêtes lentes et une consommation de processeur élevée juste après le démarrage. Le chapitre 101 en tirait une conséquence pour la mise à l'échelle : un nouveau pod Java ajouté pour absorber un pic est d'abord lent, et consomme lui-même du processeur pour compiler, au moment où l'on en manque. On atténue l'effet en envoyant du trafic synthétique avant de déclarer le pod prêt, en ne le rendant prêt qu'après l'échauffement via sa sonde du chapitre 85, en démarrant plus tôt grâce à une mise à l'échelle anticipée, ou en réduisant l'échauffement avec CDS, CRaC ou une image native.

L'échauffement fausse aussi les mesures. Le chapitre 100 présentait JMH pour les micro-benchmarks Java ; ses précautions viennent directement du JIT. Il exécute des itérations d'échauffement avant de mesurer, lance plusieurs processus pour ne pas hériter du profil d'un autre test, et fournit un « trou noir » pour empêcher l'élimination du code mort.

```java
@Benchmark
public void calcul(Blackhole bh) {
    // Sans consommation, le JIT peut supprimer le calcul
    bh.consume(tarifs.calculer(panier));
}

@Benchmark
public long calculRetourne() {
    return tarifs.calculer(panier); // retourner suffit aussi
}
```

Un benchmark écrit à la main, qui chronomètre une boucle dont le résultat n'est pas utilisé, mesure souvent une boucle vide après optimisation, ou l'interpréteur avant compilation. Les mêmes biais existent en JavaScript : une fonction mesurée dans une boucle serrée avec des entrées toujours identiques est monomorphe et entièrement optimisée, alors que le code réel voit des formes variées.

## Les isolats et le démarrage à froid

Le chapitre 92 évoquait les plateformes de périphérie qui exécutent du JavaScript dans des **isolats** de V8 plutôt que dans des conteneurs. Un isolat est une instance indépendante du moteur, avec son propre tas et son propre état, au sein d'un même processus. En créer un coûte quelques millisecondes, contre des centaines pour démarrer un conteneur et un environnement d'exécution complets, ce qui supprime presque le démarrage à froid. Le code de chaque client est isolé par les frontières du moteur plutôt que par celles du système d'exploitation, et les plateformes peuvent même conserver le code déjà compilé pour accélérer les démarrages suivants. La contrepartie est un environnement restreint : pas d'accès arbitraire au système de fichiers, des limites de processeur et de mémoire strictes, et seulement les API prévues par la plateforme.

## Pièges courants

Le premier piège est de mesurer un code Java ou JavaScript sans échauffement, ou avec un résultat inutilisé que le compilateur supprime. Le deuxième est de déclarer prêt un service sur JIT dès son démarrage et de lui envoyer d'emblée tout son trafic. Le troisième est de juger un langage sur un démarrage ou un script court, là où le JIT n'a pas eu le temps d'agir, ou à l'inverse de juger une image native sur son seul démarrage sans regarder le débit établi. Le quatrième est de casser les formes d'objets en JavaScript, par des propriétés ajoutées après coup, `delete` ou des utilitaires appelés avec tout et n'importe quoi. Le cinquième est d'optimiser à la main ce que le compilateur fait déjà, comme éviter de petites méthodes, au détriment de la lisibilité. Le dernier est d'attribuer au ramasse-miettes une pause dont la cause est un long délai d'atteinte du point de sûreté.

## Côté frontend

Le frontend est rempli de compilateurs. TypeScript vérifie les types sur l'AST puis efface les annotations pour produire du JavaScript ; Babel transpile une syntaxe récente vers une plus ancienne ; JSX est une syntaxe que le compilateur transforme en appels de fonctions ; esbuild et SWC, écrits en Go et en Rust, compilés à l'avance, font le même travail bien plus vite que des outils écrits en JavaScript, ce qui explique la rapidité des outils de construction récents. Les minifieurs renomment et suppriment le code mort, et l'élimination des exports inutilisés par le bundler est une élimination du code mort à l'échelle des modules. Les **cartes de sources** relient le code généré au source d'origine pour le débogage et les traces d'erreurs, comme les informations de débogage d'un compilateur natif. Le compilateur de React applique même des optimisations de mémoïsation automatique à la construction.

Dans le navigateur, V8 ou son équivalent doit d'abord analyser et compiler le JavaScript reçu avant de l'exécuter, sur le fil principal du chapitre 74 : un paquet de plusieurs mégaoctets coûte du temps de traitement bien après son téléchargement, surtout sur un téléphone modeste. Réduire le code envoyé, le découper par route et charger le reste à la demande améliorent donc à la fois le réseau et la compilation. Le moteur met en cache le code compilé des scripts souvent chargés, ce qui rend les visites suivantes plus rapides. Enfin, un composant appelé avec des props de formes stables profite des mêmes caches en ligne que n'importe quelle fonction chaude.

<aside class="retenir">

Un compilateur passe par l'analyse lexicale, l'analyse syntaxique, l'analyse sémantique, une représentation intermédiaire, l'optimisation et la génération de code ; l'AST est la structure que manipulent aussi les linters, les formateurs et les transpileurs. La compilation anticipée donne un démarrage immédiat et un binaire par architecture ; l'interprétation d'un bytecode démarre vite mais exécute lentement. Le JIT interprète d'abord, profile, puis compile le code chaud en pariant sur les types et les chemins observés, et désoptimise si le pari échoue. La JVM passe par paliers de l'interpréteur à C1 puis à C2 ; V8 enchaîne Ignition, Sparkplug, Maglev et TurboFan, et s'appuie sur les formes d'objets et les caches en ligne. L'inlining, l'élimination du code mort et l'analyse d'échappement sont les optimisations clés. Les points de sûreté permettent d'arrêter les fils, et leur délai d'atteinte compte dans les pauses. L'échauffement impose des benchmarks rigoureux et une mise en service progressive des instances, et les isolats réduisent presque à rien le démarrage à froid.

</aside>
