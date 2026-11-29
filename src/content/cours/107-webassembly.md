---
numero: 107
titre: "WebAssembly"
objectif: "Savoir ce que WASM permet dans le navigateur et au-delà."
partie: "XII"
---

Pendant vingt ans, JavaScript a été le seul langage exécuté nativement par les navigateurs. Les tentatives pour en ajouter d'autres, applets Java, Flash, plugins natifs, sont tombées pour des raisons de sécurité et de portabilité. **WebAssembly**, abrégé Wasm, a pris un autre chemin : ce n'est pas un langage qu'on écrit, mais un format d'instructions binaire, portable et sûr, vers lequel on compile du C, du C++, du Rust, du Go ou d'autres langages, et que tous les navigateurs exécutent à une vitesse proche du code natif. Le format s'est ensuite échappé du navigateur pour servir de format de plugins, de fonctions en périphérie et d'exécutables portables. Ce dernier chapitre de la partie consacrée aux fondamentaux s'appuie sur les précédents : la compilation du chapitre 105, l'encodage des chaînes du chapitre 104, le fil principal du chapitre 74, les isolats du chapitre 92 et le multi-architecture du chapitre 83.

## Un format, pas un langage

Un module WebAssembly est un fichier binaire qui contient des fonctions, des déclarations de mémoire et des listes d'**imports** et d'**exports**. Les instructions s'adressent à une machine virtuelle à pile, avec quatre types numériques de base : entiers et flottants sur 32 et 64 bits. Le format est volontairement bas niveau, proche des instructions d'un processeur, ce qui permet à un compilateur comme LLVM d'y produire un code déjà optimisé, et au moteur de le traduire très vite en code machine. Un format texte, le WAT, sert à lire et à déboguer.

```javascript
(module
  (func $somme (export "somme")
        (param $a i32) (param $b i32) (result i32)
    local.get $a      ;; empile a
    local.get $b      ;; empile b
    i32.add)          ;; dépile deux valeurs, empile a + b
)
```

En pratique, on n'écrit presque jamais de WAT. On compile un langage existant : Rust avec la cible `wasm32`, C et C++ avec Emscripten, Go avec sa cible dédiée, ou AssemblyScript, un sous-ensemble de TypeScript pensé pour Wasm. Le module obtenu tourne sans modification sur tous les navigateurs, tous les systèmes et toutes les architectures de processeur.

## Le modèle d'exécution

Avant d'exécuter un module, le moteur le **valide** : il vérifie que les types de la pile sont cohérents à chaque instruction, que chaque fonction appelée existe avec la bonne signature, que les sauts restent dans leur fonction. Un module invalide est rejeté entièrement. Cette vérification, rapide et faite une fois, permet ensuite de compiler sans les contrôles qu'exige JavaScript.

La compilation reprend les idées du chapitre 105, mais avec moins d'incertitude. Les types sont connus d'avance, il n'y a ni formes d'objets ni désoptimisation : V8 compile d'abord le module avec Liftoff, un compilateur de base très rapide, pendant même le téléchargement grâce à la compilation en flux, puis recompile les fonctions chaudes avec TurboFan. Les performances sont prévisibles dès les premiers appels, sans échauffement long, et se situent généralement entre une et deux fois le temps du code natif équivalent. Le binaire est aussi compact, et son décodage bien plus rapide que l'analyse d'un JavaScript de même taille.

## Un bac à sable et une mémoire linéaire

La sécurité de WebAssembly repose sur deux principes. D'abord, un module n'a **aucune capacité** par défaut : il ne peut ni lire un fichier, ni ouvrir une connexion, ni toucher au DOM. Tout ce qu'il peut faire hors de son calcul passe par les fonctions que l'hôte lui fournit explicitement en imports. Un module de compression qui ne reçoit qu'une fonction de journalisation ne peut rien faire d'autre, même compromis.

Ensuite, sa mémoire est une **mémoire linéaire** : un grand tableau d'octets contigu, que le module adresse par des indices, et qu'il peut agrandir par pages de 64 Kio. Chaque accès est vérifié par rapport aux bornes de ce tableau ; sortir des bornes déclenche une erreur, jamais la lecture de la mémoire du navigateur ou d'un autre module. La pile d'appels et le code ne sont pas adressables. Un dépassement de tampon dans du C compilé en Wasm reste possible, mais il ne corrompt que la mémoire du module lui-même : le bogue existe toujours, son rayon d'action est confiné.

## Dialoguer avec JavaScript

Dans le navigateur, un module ne vit pas seul : JavaScript le télécharge, l'instancie en lui passant ses imports, puis appelle ses exports. Les appels entre les deux mondes sont rapides pour des nombres, mais seuls les nombres traversent directement la frontière. Une chaîne, un tableau ou un objet doit être copié dans la mémoire linéaire du module, et le module doit savoir où le trouver.

```javascript
const { instance } = await WebAssembly.instantiateStreaming(
  fetch("/wasm/texte.wasm"),
  { env: { journal: (n: number) => console.log(n) } },
);
const { memory, allouer, compterMots } = instance.exports;

const octets = new TextEncoder().encode("un deux trois");
const ptr = allouer(octets.length);   // place dans le module
new Uint8Array(memory.buffer, ptr, octets.length)
  .set(octets);                       // copie de la chaîne
compterMots(ptr, octets.length);      // 3
```

La chaîne JavaScript, en UTF-16, est encodée en UTF-8 comme au chapitre 104, copiée dans la mémoire du module, puis désignée par une adresse et une longueur. Des outils génèrent ce code de liaison automatiquement : wasm-bindgen pour Rust, Emscripten pour C et C++. Ils masquent la copie, mais pas son coût. Un module appelé des milliers de fois avec de petites chaînes peut être plus lent que du JavaScript pur, parce que le temps passe à traverser la frontière plutôt qu'à calculer. La règle est de passer de gros volumes en peu d'appels : une image entière, un fichier, un lot de calculs.

## Ce que WebAssembly accélère vraiment

WebAssembly ne rend pas une application web plus rapide par défaut. Les moteurs JavaScript du chapitre 105 sont déjà très performants sur du code ordinaire, et l'essentiel du temps d'une interface se passe dans le DOM, le rendu et le réseau, que Wasm ne touche pas directement. Il apporte un gain net dans deux situations.

La première est le **calcul intensif et régulier** : traitement d'images et de vidéo, codecs audio, compression, cryptographie, simulation physique, analyse de gros fichiers, rendu de PDF, moteurs de jeu. Les types fixes, l'absence de pauses du ramasse-miettes pour un code en Rust ou en C, et la mémoire contiguë donnent des performances stables là où JavaScript varie selon le profil et les formes d'objets.

La seconde, souvent plus décisive, est le **portage** de bibliothèques existantes. Des décennies de code C et C++ éprouvé, une base SQLite, un moteur de rendu de polices, un décodeur vidéo, un outil de géométrie, deviennent utilisables dans le navigateur sans réécriture. Des logiciels de création graphique, de retouche photo ou de conception assistée tournent ainsi dans un onglet avec le même cœur que leur version de bureau. Avant de choisir Wasm, on mesure, avec les outils du chapitre 100, le gain réel sur le cas d'usage, en tenant compte du poids du module à télécharger et du coût des passages de frontière.

## Fils, SIMD et extensions

Le format de base s'est enrichi d'extensions désormais disponibles dans les navigateurs courants. Les **fils** reposent sur des workers qui partagent la même mémoire linéaire, adossée à un `SharedArrayBuffer`, avec des opérations atomiques ; ils permettent de porter des bibliothèques multifils. Pour des raisons de sécurité liées aux attaques par canal auxiliaire, la mémoire partagée exige que la page soit isolée des autres origines, ce qui passe par deux en-têtes HTTP, `Cross-Origin-Opener-Policy` et `Cross-Origin-Embedder-Policy`, dont la mise en place peut casser l'intégration de ressources tierces. Les instructions **SIMD** traitent plusieurs valeurs en une seule instruction, utiles pour l'image, l'audio et l'algèbre linéaire.

L'extension de **ramasse-miettes** permet à un module de créer des structures gérées par le collecteur du moteur, celui du chapitre 106, au lieu d'embarquer le sien dans sa mémoire linéaire. Elle ouvre la porte à des langages comme Kotlin, Dart ou Java, qui produisent des modules bien plus légers. D'autres extensions ajoutent les exceptions, les appels terminaux ou la mémoire adressée sur 64 bits.

Dans tous les cas, le fil principal du chapitre 74 reste le point de vigilance : un calcul Wasm de plusieurs centaines de millisecondes bloque l'interface exactement comme un calcul JavaScript. Les traitements lourds s'exécutent dans un worker, qui charge le module et renvoie le résultat par messages.

## Au-delà du navigateur : WASI

Les propriétés de WebAssembly, portabilité, compacité, démarrage rapide et isolation par capacités, intéressent aussi en dehors du navigateur. Il manquait une interface standard pour accéder au système, sans laquelle un module ne pouvait rien faire d'utile seul. **WASI** (WebAssembly System Interface) définit cette interface : fichiers, horloges, nombres aléatoires, sockets, variables d'environnement. Elle conserve le modèle par capacités : un module n'accède qu'aux dossiers et aux ressources que l'environnement d'exécution lui a explicitement ouverts.

```bash
$ cargo build --release --target wasm32-wasip2
$ wasmtime run --dir ./donnees::/donnees \
    target/wasm32-wasip2/release/rapport.wasm
# le module ne voit que le dossier monté en /donnees
$ file rapport.wasm
rapport.wasm: WebAssembly (wasm) binary module version 0x1
```

Des environnements d'exécution comme Wasmtime, WasmEdge ou Wasmer exécutent ces modules sur un serveur, et Node sait aussi les charger. Le **modèle de composants** va plus loin : il décrit les interfaces d'un module dans un langage de définition, avec des types riches comme les chaînes, les listes ou les enregistrements, et génère les liaisons. Des composants écrits dans des langages différents peuvent alors s'assembler sans code de liaison manuel, là où la mémoire linéaire seule ne connaît que des nombres.

## Wasm côté serveur et en périphérie

Trois usages se dégagent côté serveur. Le premier est le **système de plugins** : un proxy, une base de données, un éditeur ou une plateforme de traitement de flux peut accepter des extensions écrites par des tiers dans n'importe quel langage, exécutées dans un bac à sable sans pouvoir planter ni espionner l'hôte. Certains proxys acceptent ainsi des filtres Wasm pour transformer les requêtes, et des bases de données des fonctions définies par l'utilisateur.

Le deuxième est la **périphérie**. Le chapitre 92 présentait les isolats de V8, qui démarrent en quelques millisecondes ; un module Wasm instancié démarre en quelques microsecondes à quelques millisecondes selon sa taille, avec une mémoire de quelques mégaoctets, ce qui permet d'en lancer un par requête et de faire disparaître le démarrage à froid. Plusieurs plateformes de fonctions en périphérie exécutent du Wasm, aux côtés de JavaScript.

Le troisième est la **portabilité**. Le chapitre 83 montrait qu'une image de conteneur se construit par architecture, avec des manifestes multi-architectures pour amd64 et arm64. Un module Wasm est le même binaire sur toutes les architectures : c'est l'environnement d'exécution qui le traduit en code machine local. Les conteneurs ne disparaissent pas pour autant. Un conteneur embarque un système de fichiers complet et n'importe quel programme Linux ; un module Wasm est plus léger, plus isolé et plus rapide à démarrer, mais limité à ce que WASI expose. Les orchestrateurs commencent à exécuter des modules Wasm à côté des conteneurs, chacun pour les charges qui lui conviennent.

## Les limites actuelles

WebAssembly n'a toujours pas d'accès direct au DOM : chaque manipulation de la page passe par JavaScript, d'où l'intérêt limité de Wasm pour du code d'interface. Les frameworks d'interface écrits en Rust et compilés en Wasm existent, mais ils paient cette frontière à chaque mise à jour. Le débogage s'améliore avec les cartes de sources et les informations de débogage DWARF dans les outils de développement, mais reste moins confortable qu'en JavaScript. La taille des modules peut surprendre : un programme Go embarque son environnement d'exécution et son ramasse-miettes, un programme C++ une partie de sa bibliothèque standard, et un module de plusieurs mégaoctets pèse sur le chargement d'une page. Enfin, WASI et le modèle de composants évoluent encore, et toutes les bibliothèques ne compilent pas vers WASI, faute de certaines fonctions système.

## Pièges courants

Le premier piège est de choisir WebAssembly en espérant accélérer une interface dont le temps se passe dans le DOM, le rendu ou le réseau. Le deuxième est de multiplier les petits appels entre JavaScript et Wasm, en copiant des chaînes à chaque fois, jusqu'à perdre tout le gain. Le troisième est d'exécuter un calcul long sur le fil principal, en oubliant qu'un module bloque l'interface comme du JavaScript. Le quatrième est d'ignorer la taille du module et de le charger d'emblée sur toutes les pages. Le cinquième est de croire que le bac à sable corrige les bogues mémoire du code compilé : il les confine, il ne les supprime pas. Le sixième est d'activer la mémoire partagée sans mesurer l'effet des en-têtes d'isolation sur les ressources tierces. Le dernier est de voir dans Wasm un remplaçant des conteneurs pour toute charge serveur, alors que WASI n'expose qu'une partie du système.

## Côté frontend

Pour une application frontend, l'intégration passe par le bundler, qui sait importer un module et générer le chargement asynchrone, ou par le code de liaison produit par wasm-bindgen ou Emscripten. Le serveur doit envoyer le module avec le type MIME `application/wasm`, sans quoi `instantiateStreaming` refuse la compilation en flux. Une politique de sécurité du contenu stricte, comme au chapitre 28, doit autoriser la compilation de WebAssembly avec la source `'wasm-unsafe-eval'`, plus étroite que l'autorisation générale d'évaluer du code.

Le module se charge à la demande, au moment où la fonctionnalité qui en a besoin est utilisée, comme un découpage de code par route : un éditeur d'image ne télécharge son codec qu'à l'ouverture d'un fichier. Le cache HTTP du chapitre 8, avec un nom de fichier à empreinte, évite de le télécharger à nouveau, et le moteur conserve le code compilé des modules déjà vus. Le module tourne idéalement dans un worker, avec une interface de messages ou une bibliothèque qui expose le worker comme un objet ordinaire. Les cas d'usage typiques côté navigateur sont le traitement d'images avant téléversement, la lecture de formats de fichiers complexes, une base SQLite locale persistée dans le stockage du navigateur pour un fonctionnement hors ligne, la visualisation de gros volumes et, comme on le verra dans la partie consacrée à l'IA et aux LLM, l'exécution de modèles directement dans le navigateur.

<aside class="retenir">

WebAssembly est un format d'instructions binaire, portable et typé, cible de compilation pour C, C++, Rust, Go et d'autres, et non un langage qu'on écrit à la main. Le moteur valide le module puis le compile vite, sans désoptimisation, pour des performances proches du natif et prévisibles. La sécurité repose sur l'absence de capacités par défaut, tout passant par des imports, et sur une mémoire linéaire vérifiée aux bornes, qui confine les bogues du code compilé. Seuls les nombres traversent directement la frontière avec JavaScript : chaînes et tableaux sont copiés, d'où la règle de passer de gros volumes en peu d'appels. Wasm accélère le calcul intensif et permet surtout de porter des bibliothèques existantes, mais n'accède pas au DOM et bloque le fil principal comme JavaScript. Les fils, SIMD et le ramasse-miettes du moteur étendent ses usages. Hors du navigateur, WASI et le modèle de composants en font un format de plugins, de fonctions en périphérie au démarrage quasi instantané et d'exécutables identiques sur toutes les architectures, complémentaire des conteneurs.

</aside>
