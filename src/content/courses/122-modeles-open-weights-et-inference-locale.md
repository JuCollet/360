---
number: 122
title: "Modèles open-weights et inférence locale"
goal: "Quantization, VRAM, CPU vs GPU, Ollama et llama.cpp : ce qu'on peut faire tourner chez soi, et à quel prix en qualité."
part: "XIII"
---

Les chapitres précédents ont surtout considéré le modèle comme un service distant, appelé par l'API d'un fournisseur. Il existe une autre voie : télécharger les poids d'un modèle et l'exécuter sur sa propre machine, un serveur de l'entreprise ou même le navigateur de l'utilisateur. Ce chapitre explique ce que cela demande réellement : combien de mémoire occupent les poids et le cache KV, comment la quantification réduit cette mémoire et ce qu'elle coûte en qualité, pourquoi la bande passante mémoire décide de la vitesse, quels logiciels utiliser, et dans quels cas l'inférence locale a du sens.

## Open-weights, open source et modèle hébergé

Un modèle **open-weights** est un modèle dont les poids sont publiés et téléchargeables, sous une licence qui en autorise l'usage, parfois avec des restrictions : seuil d'utilisateurs au-delà duquel une licence commerciale est exigée, interdiction de certains usages, obligation de mentionner l'origine. Il ne faut pas le confondre avec un modèle open source au sens strict, qui publierait aussi les données et le code d'entraînement, ce qui reste rare. Les poids suffisent pour exécuter le modèle, l'affiner comme au chapitre 121 et l'inspecter, mais pas pour le reproduire.

Face à un modèle hébergé, la différence essentielle est le contrôle. Les données ne quittent pas l'infrastructure, la version du modèle ne change jamais sans qu'on le décide, et le coût ne dépend plus du nombre de tokens mais du matériel. En contrepartie, les meilleurs modèles hébergés restent en général devant les modèles open-weights de taille exécutable chez soi, et l'exploitation devient l'affaire de l'équipe.

## La mémoire, première contrainte

Exécuter un modèle, c'est d'abord le charger en mémoire. Comme l'a montré le chapitre 108, chaque token généré exige de lire tous les poids du modèle (ou ceux des experts actifs pour un mélange d'experts). La taille des poids se calcule simplement : nombre de paramètres multiplié par le nombre d'octets par paramètre.

```javascript
taille des poids = paramètres × bits par paramètre / 8

modèle de 8 milliards (8·10^9)
  16 bits (demi-précision)  8·10^9 × 2     =  16 Go
   8 bits                   8·10^9 × 1     =   8 Go
   4 bits (~4,5 effectifs)  8·10^9 × 0,56  ≈ 4,5 Go

modèle de 70 milliards
  16 bits                                  = 140 Go
   4 bits                                  ≈  40 Go
```

À ces poids s'ajoutent le cache KV, des tampons de calcul et la mémoire du système. Un modèle de 8 milliards de paramètres en demi-précision ne tient donc pas sur une carte graphique de 12 Go, alors que sa version 4 bits y entre avec de la place pour le contexte. Cette arithmétique simple explique la plupart des choix d'inférence locale.

## Le cache KV et la longueur du contexte

Le cache KV du chapitre 108 conserve, pour chaque token déjà traité, les clés et les valeurs de chaque couche. Sa taille croît linéairement avec le contexte. Pour un modèle de 8 milliards de paramètres typique, avec 32 couches, 8 têtes de clés et de valeurs partagées et des têtes de dimension 128, le calcul donne :

```javascript
par token = 2 (K et V) × 32 couches × 8 têtes × 128 × 2 octets
          = 131 072 octets ≈ 128 Ko

  8 192 tokens  ≈  1 Go
 32 768 tokens  ≈  4 Go
131 072 tokens  ≈ 16 Go   (plus que les poids en 4 bits)
```

Un long contexte peut donc coûter plus de mémoire que le modèle lui-même. C'est pourquoi les serveurs d'inférence locaux démarrent avec une fenêtre réduite par défaut, et qu'il faut la régler explicitement si l'on veut exploiter toute la fenêtre annoncée. Le cache KV peut lui aussi être quantifié en 8 bits pour diviser son coût par deux, au prix d'une légère perte de précision. Enfin, servir plusieurs conversations en parallèle multiplie cette mémoire par le nombre de conversations actives.

## La quantification d'un modèle

La **quantification d'un modèle** consiste à stocker ses poids avec moins de bits que la demi-précision d'entraînement. On découpe chaque matrice en petits blocs, par exemple 32 valeurs, et l'on stocke pour chaque bloc un facteur d'échelle en haute précision et des entiers sur 4, 5 ou 8 bits. Au moment du calcul, chaque poids est reconstruit en multipliant son entier par le facteur du bloc. Le principe ressemble à la quantification des vecteurs du chapitre 109, mais il s'applique aux paramètres du modèle et non aux embeddings stockés.

Plusieurs familles de méthodes existent. Les plus simples arrondissent les poids bloc par bloc. D'autres, comme GPTQ ou AWQ, s'appuient sur un petit jeu de données de calibration pour mesurer quels poids comptent le plus et les protéger. Les formats de `llama.cpp` nomment leurs variantes par le nombre de bits et la méthode : `Q8_0`, `Q6_K`, `Q5_K_M`, `Q4_K_M`, `Q3_K_M`. Les variantes « K » mélangent les précisions selon les couches, en gardant plus de bits pour les tenseurs les plus sensibles, d'où une taille effective d'environ 4,5 à 5 bits par poids pour `Q4_K_M`.

## Ce que coûte la quantification en qualité

La quantification n'est pas gratuite, mais sa perte est très inégale selon le nombre de bits.

```javascript
précision    taille relative   perte de qualité typique
16 bits      100 %             référence
8 bits        50 %             imperceptible
6 bits        40 %             négligeable
5 bits        34 %             très faible
4 bits        30 %             faible, bon compromis
3 bits        24 %             visible sur les tâches dures
2 bits        18 %             forte, souvent inutilisable
```

On mesure la perte par la perplexité, qui indique à quel point le modèle est surpris par un texte de référence, et surtout par ses propres évaluations, comme au chapitre 112, car la perplexité ne dit pas tout : le raisonnement en plusieurs étapes, le code, les langues peu représentées et le respect d'un format structuré se dégradent souvent avant la perplexité. Deux règles pratiques en découlent. À mémoire égale, un grand modèle quantifié en 4 bits bat en général un petit modèle en 16 bits. Et en dessous de 4 bits, la qualité chute vite, surtout pour les petits modèles, qui ont moins de redondance à sacrifier.

## CPU, GPU et mémoire unifiée

La génération token par token est limitée par la **bande passante mémoire** bien plus que par la puissance de calcul : pour chaque token, il faut faire transiter tous les poids depuis la mémoire jusqu'aux unités de calcul, pour peu d'opérations par octet lu. Une borne supérieure du débit se calcule donc ainsi :

```javascript
débit max ≈ bande passante / taille des poids lus par token

modèle 8 milliards en 4 bits (4,5 Go)
  PC, mémoire DDR5 double canal  ~  80 Go/s  →  ~ 18 tokens/s
  mémoire unifiée haut de gamme  ~ 400 Go/s  →  ~ 90 tokens/s
  carte graphique (VRAM)         ~ 900 Go/s  →  ~200 tokens/s
```

Un processeur central suffit donc pour un petit modèle, à un débit lisible mais lent. Une carte graphique apporte une bande passante bien plus élevée, mais sa **VRAM** limitée borne la taille du modèle. Les machines à **mémoire unifiée**, où processeur central et graphique partagent une grande mémoire rapide, permettent de charger de gros modèles avec un débit intermédiaire. Quand le modèle ne tient pas entièrement en VRAM, on peut répartir les couches entre carte graphique et processeur central, mais le débit chute vers celui de la partie la plus lente.

Le mélange d'experts du chapitre 108 change le calcul : tous les experts doivent tenir en mémoire, mais seuls les experts actifs sont lus pour chaque token. Un modèle de 30 milliards de paramètres dont 3 milliards sont actifs demande la mémoire d'un gros modèle et génère presque à la vitesse d'un petit. C'est une architecture particulièrement adaptée aux machines à grande mémoire unifiée.

## Préremplissage et génération en local

Le chapitre 114 a distingué le préremplissage, qui traite le prompt, et la génération, qui produit les tokens un par un. En local, les deux phases se comportent très différemment. Le préremplissage traite tous les tokens du prompt en parallèle : il est limité par la puissance de calcul, et c'est là qu'une carte graphique écrase un processeur central, souvent d'un facteur dix ou plus. La génération, limitée par la bande passante, montre un écart plus modéré.

Conséquence pratique : sur une machine sans carte graphique, un prompt de 8 000 tokens, par exemple un document injecté par un RAG, peut prendre des dizaines de secondes avant le premier token, alors que la génération elle-même reste supportable. Le temps jusqu'au premier token est donc souvent le vrai problème de l'inférence locale sur processeur central, et la mise en cache du préfixe du prompt, que proposent les serveurs locaux comme les fournisseurs (chapitre 115), y est encore plus précieuse.

## Un moteur libre et le format GGUF

`llama.cpp` est le moteur d'inférence libre de référence pour les machines personnelles. Écrit en C et C++, il fonctionne sur processeur central avec les instructions vectorielles SIMD évoquées au chapitre 107, et sur les cartes graphiques via CUDA, Metal ou Vulkan. Il charge des modèles au format **GGUF**, un fichier unique qui contient les poids quantifiés, le tokeniseur, le gabarit de conversation et les métadonnées du modèle. Un fichier comme `modele-8b-q4_k_m.gguf` se télécharge et s'exécute tel quel.

```bash
# serveur HTTP local, contexte de 8 192 tokens,
# toutes les couches sur la carte graphique
llama-server -m modele-8b-q4_k_m.gguf \
  -c 8192 -ngl 99 --port 8080
```

Le serveur expose une API HTTP compatible avec la forme de message la plus répandue, ce qui permet de remplacer un modèle hébergé par un modèle local en changeant seulement l'adresse et le nom du modèle dans le client.

## Ollama, la gestion des modèles

Ollama s'appuie sur `llama.cpp` et ajoute ce qui manque pour un usage quotidien : un catalogue de modèles téléchargeables par leur nom, un service qui tourne en arrière-plan, le chargement et le déchargement automatiques des modèles, et une API locale. Il joue pour les modèles un rôle comparable à celui de Docker pour les images (chapitre 82) : tirer, lister, exécuter.

```bash
ollama pull modele-8b         # télécharge le modèle
ollama run modele-8b          # conversation dans le terminal
ollama ps                     # modèles chargés en mémoire
```

```javascript
const reponse = await fetch("http://localhost:11434/api/chat", {
  method: "POST",
  body: JSON.stringify({
    model: "modele-8b",
    messages: [{ role: "user", content: "Résume ce ticket." }],
    options: { num_ctx: 8192, temperature: 0.2 },
    keep_alive: "10m",
    stream: false,
  }),
});
```

Deux réglages surprennent souvent. La taille de contexte par défaut est modeste et tronque silencieusement les longs prompts si on ne l'augmente pas. Et la durée de maintien du modèle en mémoire après la dernière requête détermine si la requête suivante devra recharger plusieurs gigaoctets depuis le disque, ce qui ajoute plusieurs secondes au premier token.

## Servir plusieurs utilisateurs

`llama.cpp` et Ollama visent avant tout un utilisateur à la fois. Pour servir de nombreuses requêtes simultanées sur un serveur à cartes graphiques, des moteurs comme vLLM appliquent le traitement par lots du chapitre 114 de façon continue : les requêtes entrent et sortent du lot à chaque token, et le cache KV est découpé en pages allouées à la demande, comme la mémoire virtuelle du chapitre 75, pour éviter le gaspillage. Le débit total d'une carte graphique peut ainsi être multiplié par dix ou plus, au prix d'une latence individuelle un peu plus élevée. Le choix suit donc l'usage : un poste de développeur ou un petit service interne avec Ollama, un service à fort trafic avec un moteur de service par lots.

## Choisir un modèle et une quantification

Le choix part du matériel disponible et de la tâche. On vérifie d'abord que poids, cache KV pour le contexte voulu et marge système tiennent en mémoire, puis l'on évalue plusieurs candidats sur son propre jeu d'évaluation.

```javascript
mémoire disponible   ordre de grandeur exécutable (4 bits)
 8 Go                modèle de 3 à 8 milliards, contexte court
16 Go                modèle de 8 à 14 milliards
24 Go                modèle de 24 à 32 milliards
64 Go et plus        modèle de 70 milliards, ou gros mélange
                     d'experts
```

Les petits modèles excellent sur les tâches étroites : classification, extraction, réécriture, résumé court, autocomplétion de code. Ils déçoivent sur le raisonnement long, les instructions complexes et l'appel d'outils en plusieurs tours. Les classements publics donnent une première idée, mais seul un jeu d'évaluation propre à la tâche, comme au chapitre 112, permet de comparer un modèle local à un modèle hébergé.

## Affiner un modèle open-weights

Le chapitre 121 a présenté le fine-tuning et LoRA. Avec un modèle open-weights, on l'exécute soi-même : des bibliothèques libres entraînent un adaptateur LoRA sur un seul processeur graphique, et QLoRA charge le modèle de base quantifié en 4 bits pour réduire encore la mémoire nécessaire, ce qui permet d'affiner un modèle de 8 milliards de paramètres sur une carte de 16 à 24 Go. L'adaptateur obtenu peut être fusionné dans les poids, puis le modèle quantifié et converti en GGUF pour l'inférence locale. C'est souvent la combinaison la plus économique pour une tâche étroite à fort volume : un petit modèle affiné, quantifié et servi sur son propre matériel.

## Dans le navigateur

Le chapitre 107 a présenté WebAssembly et l'exécution dans un worker. Les mêmes briques, complétées par WebGPU, qui donne accès à la carte graphique depuis le navigateur, permettent d'exécuter un petit modèle directement chez l'utilisateur. Les cas d'usage réalistes restent limités par la taille du téléchargement et la mémoire : petits modèles d'embedding pour une recherche sémantique hors ligne, classification, détection de langue, correction ou complétion de texte, ou modèle de langage d'un à trois milliards de paramètres. Le premier chargement de plusieurs centaines de mégaoctets doit être mis en cache par le navigateur, et l'inférence doit tourner dans un worker pour ne pas bloquer l'interface.

## Quand l'inférence locale a du sens

L'inférence locale se justifie dans plusieurs situations : des données qui ne doivent pas quitter l'infrastructure pour des raisons légales ou contractuelles, un usage hors ligne ou en périphérie, un volume élevé et régulier sur une tâche étroite où le coût du matériel devient inférieur à celui des tokens, ou un besoin de stabilité absolue du modèle. Elle convient aussi à l'expérimentation et à l'apprentissage.

Elle a ses coûts : du matériel coûteux et vite démodé, sous-utilisé si le trafic est irrégulier, une exploitation à assurer (mises à jour, supervision, capacité), une qualité en retrait sur les tâches difficiles, et des risques propres, comme des poids téléchargés depuis une source non vérifiée, qui relèvent de la sécurité de la chaîne d'approvisionnement du chapitre 35. Le calcul de coût du chapitre 95 s'applique : un serveur à carte graphique allumé en permanence pour quelques requêtes par heure coûte bien plus cher qu'une API facturée au token.

## Pièges courants

Le premier piège est d'oublier le cache KV dans le calcul de mémoire, puis de s'étonner d'un débordement avec un long contexte. Le deuxième est de garder la taille de contexte par défaut d'un serveur local et de voir ses prompts tronqués sans erreur. Le troisième est de choisir une quantification de 2 ou 3 bits pour faire entrer un modèle trop gros, au lieu d'un modèle plus petit mieux quantifié. Le quatrième est de juger un modèle sur un classement public plutôt que sur son propre jeu d'évaluation. Le cinquième est d'utiliser un mauvais gabarit de conversation, ce qui dégrade fortement les réponses ; le format GGUF l'embarque, mais une conversion manuelle peut le perdre. Le sixième est de sous-estimer le temps jusqu'au premier token sur processeur central avec de longs prompts. Le dernier est d'exposer un serveur d'inférence local sur le réseau sans authentification, alors qu'il écoute souvent sur toutes les interfaces.

## Côté frontend

L'inférence locale touche le frontend de deux façons. Côté outillage, un modèle local exécuté par Ollama peut servir d'autocomplétion de code ou d'assistant dans l'éditeur sans envoyer le code de l'entreprise à un tiers, ce qui lève souvent un blocage de conformité. Côté produit, un modèle exécuté dans le navigateur offre une confidentialité totale et zéro coût d'inférence, mais impose de gérer un téléchargement initial lourd, une détection de WebGPU avec repli sur WebAssembly, une barre de progression, et une interface qui reste fluide pendant le calcul grâce au worker. Dans les deux cas, la même interface de client compatible permet de basculer d'un modèle hébergé à un modèle local par simple configuration, ce qui facilite les comparaisons.

<aside class="key-takeaways">

Un modèle open-weights publie ses poids, ce qui permet de l'exécuter, de l'affiner et de le figer chez soi. La mémoire nécessaire se calcule : paramètres multipliés par octets par paramètre pour les poids, plus un cache KV qui croît avec le contexte et peut dépasser les poids. La quantification stocke les poids sur 4 à 8 bits par blocs avec un facteur d'échelle ; la perte est négligeable jusqu'à 5 bits, faible à 4 bits, forte en dessous, et un grand modèle en 4 bits bat souvent un petit en 16 bits. La génération est limitée par la bande passante mémoire, le préremplissage par la puissance de calcul : processeur central pour les petits modèles, carte graphique pour la vitesse, mémoire unifiée pour les gros modèles, mélange d'experts pour concilier les deux. `llama.cpp` et le format GGUF couvrent les machines personnelles, Ollama ajoute la gestion des modèles, et un moteur de service par lots s'impose pour de nombreux utilisateurs. L'inférence locale se justifie pour la confidentialité, le hors ligne, la stabilité ou un fort volume régulier, en acceptant une qualité en retrait et une exploitation à assurer.

</aside>
