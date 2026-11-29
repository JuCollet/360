---
number: 108
title: "Comment fonctionne un LLM"
goal: "Tokens, attention, entraînement : le modèle mental sans les maths."
part: "XIII"
---

Un grand modèle de langage, ou **LLM** (Large Language Model), donne l'impression de comprendre, de raisonner et de converser. Pour l'utiliser correctement dans une application, il faut pourtant un modèle mental plus sobre : un LLM est un programme qui, à partir d'une suite de morceaux de texte, calcule une distribution de probabilités sur le morceau suivant. Tout le reste, la conversation, le code produit, l'appel d'outils, découle de cette opération répétée des milliers de fois. Ce chapitre ouvre la partie consacrée à l'IA et aux LLM en posant ce modèle mental, sans les mathématiques : les tokens, les vecteurs, l'attention, l'entraînement, la génération, et les conséquences pratiques pour un développeur. Les chapitres suivants s'appuient tous sur ces notions.

## Prédire le token suivant

Le principe tient en une phrase : on donne au modèle un texte, il renvoie, pour chaque morceau possible de son vocabulaire, la probabilité que ce morceau vienne ensuite. Après « La capitale de la Belgique est », le morceau « Bruxelles » reçoit une probabilité très élevée, « Liège » une probabilité faible, « banane » une probabilité quasi nulle. On choisit un morceau, on l'ajoute au texte, et on recommence. Une réponse de trois cents mots correspond à quelques centaines de passages successifs dans le modèle.

Cette formulation paraît modeste, mais elle est exigeante. Pour bien prédire la suite d'un texte de physique, d'un programme Java ou d'un dialogue, le modèle doit avoir capté la grammaire, des faits sur le monde, des conventions de code et des schémas de raisonnement présents dans ses données. Ce qu'on appelle compréhension est la capacité, acquise à grande échelle, de produire des suites plausibles et souvent justes. La nuance compte : plausible et juste coïncident souvent, mais pas toujours.

## Les tokens

Le modèle ne lit ni des caractères ni des mots, mais des **tokens** : des morceaux de texte issus d'un découpage appris sur un grand corpus. L'algorithme le plus courant, le codage par paires d'octets, part des octets du texte, en UTF-8 comme au chapitre 104, puis fusionne progressivement les paires les plus fréquentes. Les mots courants deviennent un seul token, les mots rares sont découpés en sous-mots, et n'importe quelle chaîne reste représentable puisqu'on peut toujours redescendre aux octets.

```javascript
"Le développeur déploie"   →  ["Le", " dévelop", "peur",
                                " dé", "ploie"]
"function useCart()"       →  ["function", " use", "Cart",
                                "()"]
"12345678"                 →  ["123", "456", "78"]
```

Le découpage exact dépend du modèle, mais ses conséquences sont générales. Un vocabulaire compte de quelques dizaines à quelques centaines de milliers de tokens. En anglais, un token correspond en moyenne à trois ou quatre caractères ; le français en consomme un peu plus pour le même contenu, et les écritures non latines beaucoup plus, ce qui se paie en coût et en place dans le contexte. Les limites, les prix et les vitesses s'expriment en tokens, comme on le verra au chapitre 114. Enfin, le modèle ne voit pas les lettres d'un mot : compter les « r » d'un mot ou inverser une chaîne lui est difficile, et les nombres découpés en groupes arbitraires expliquent une partie de ses erreurs de calcul.

## Des tokens aux vecteurs

Chaque token est d'abord remplacé par un identifiant entier, puis par un **vecteur** : une liste de quelques milliers de nombres à virgule, apprise pendant l'entraînement. Ces vecteurs placent les tokens dans un espace où les sens voisins se trouvent proches : « chat » près de « chien », « Paris » près de « Lyon ». Le chapitre 109 exploite cette idée pour représenter le sens de phrases entières et rechercher des documents par proximité.

Comme l'ordre des mots compte, le modèle ajoute à chaque vecteur une information de position. Le texte d'entrée devient ainsi une matrice : une ligne par token, quelques milliers de colonnes. Tout le travail du modèle consiste à transformer cette matrice, couche après couche, jusqu'à obtenir pour la dernière position une représentation à partir de laquelle on calcule les probabilités du token suivant.

## L'attention

Le mécanisme qui a rendu les LLM possibles s'appelle l'**attention**. Le sens d'un mot dépend de son contexte : dans « la souris est cassée, je la remplace », « souris » désigne un périphérique, et « la » renvoie à la souris. Pour chaque token, l'attention calcule à quel point chacun des tokens précédents est pertinent, puis mélange leurs informations selon ces poids.

Concrètement, chaque token produit trois vecteurs : une **requête**, ce qu'il cherche ; une **clé**, ce qu'il offre ; une **valeur**, l'information qu'il transmet. La pertinence d'un token précédent est la ressemblance entre la requête du token courant et la clé de ce précédent. L'analogie avec un moteur de recherche ou une table de hachage floue aide : on interroge tous les tokens passés avec une requête, et on récupère un mélange pondéré de leurs valeurs.

```javascript
Phrase : « la souris est cassée, je la remplace »

Attention du dernier « la » vers les tokens précédents :
  la      ▏ 0,02
  souris  ████████████ 0,61
  est     ▏ 0,03
  cassée  ███ 0,15
  je      ██ 0,09
  ...
→ la représentation de « la » absorbe surtout « souris »
```

Plusieurs **têtes d'attention** travaillent en parallèle dans chaque couche, chacune apprenant à repérer un type de relation : accord grammatical, référence à un nom, ouverture et fermeture d'une parenthèse dans du code. Un point a des conséquences pratiques : chaque token se compare à tous les précédents, donc le calcul de l'attention croît comme le carré de la longueur du texte, l'O(n²) du chapitre 102. C'est l'une des raisons pour lesquelles le contexte coûte cher et reste limité.

## Le transformer

L'architecture qui assemble ces éléments s'appelle le **transformer**. Un bloc contient une couche d'attention, qui fait circuler l'information entre les positions, suivie d'un petit réseau de neurones appliqué à chaque position séparément, qui transforme l'information localement. Un modèle empile des dizaines de ces blocs. Les premières couches captent plutôt la syntaxe et les relations proches, les suivantes des notions plus abstraites.

Les nombres appris pendant l'entraînement, dans les vecteurs des tokens, les matrices de l'attention et les réseaux de chaque bloc, s'appellent les **paramètres** ou poids. Un petit modèle en compte quelques milliards, les grands modèles hébergés des centaines de milliards ou davantage. Stocker ces poids demande de la mémoire, deux octets par paramètre en demi-précision, et chaque token généré exige de les lire tous ou presque : c'est pourquoi l'inférence tourne sur des processeurs graphiques dotés de beaucoup de mémoire rapide, et pourquoi la quantification du chapitre 122 réduit la taille des poids. Certaines architectures, dites à mélange d'experts, n'activent qu'une partie des réseaux pour chaque token, ce qui réduit le calcul sans réduire la mémoire nécessaire.

## La génération, token par token

La génération est une boucle : on calcule la distribution, on choisit un token, on l'ajoute, on recommence jusqu'à un token de fin ou une limite de longueur. Le choix du token n'est pas forcément le plus probable : on **échantillonne** dans la distribution, selon des paramètres que le chapitre 114 détaille, comme la température, qui aplatit ou accentue les écarts de probabilité.

```javascript
async function generer(prompt: string, max: number) {
  let tokens = tokeniser(prompt);
  for (let i = 0; i < max; i++) {
    const probas = modele.suivant(tokens); // un passage
    const t = echantillonner(probas, { temperature: 0.7 });
    if (t === FIN) break;
    tokens.push(t);
    emettre(detokeniser([t]));  // affichage progressif
  }
}
```

Deux conséquences en découlent. D'abord, le modèle ne revient jamais en arrière : un token émis fait partie du texte et conditionne la suite, ce qui explique qu'une réponse mal partie s'enferre parfois au lieu de se corriger. Ensuite, la même entrée peut produire des sorties différentes : la génération est non déterministe dès qu'on échantillonne, et même à température nulle, de petites variations de calcul sur le matériel peuvent changer un token. Le chapitre 112 en tire les conséquences pour les tests.

Côté performance, deux phases se distinguent. Le traitement du texte d'entrée se fait en parallèle sur tous les tokens et va vite. La génération est séquentielle : chaque nouveau token attend le précédent. Pour ne pas tout recalculer à chaque tour, le moteur conserve les clés et les valeurs déjà calculées dans un **cache KV**, une mémoïsation au sens du chapitre 61, qui grossit avec la longueur du contexte et consomme une part importante de la mémoire du processeur graphique.

## Le préentraînement

Un modèle commence par un **préentraînement** : on lui présente des milliers de milliards de tokens issus du web, de livres, de code et d'autres sources, et on ajuste ses paramètres pour qu'il prédise mieux chaque token suivant. Aucun étiquetage humain n'est nécessaire, puisque le texte lui-même fournit la bonne réponse à chaque position. Cette phase mobilise des milliers de processeurs graphiques pendant des semaines ou des mois, et coûte de quelques millions à plusieurs centaines de millions de dollars.

Le résultat est un **modèle de base** : il complète du texte de façon remarquablement fluide, mais ne suit pas d'instructions. À la question « Quelle est la capitale de la Belgique ? », il peut répondre par une liste d'autres questions de quiz, parce que c'est une suite plausible dans ses données.

## Du modèle de base à l'assistant

Une seconde phase, le **post-entraînement**, transforme ce modèle de base en assistant. On l'entraîne d'abord sur des exemples de conversations rédigés ou validés par des humains : une demande, une bonne réponse. Ce réglage par instructions lui apprend le format du dialogue et l'habitude de répondre à la question posée. On l'affine ensuite par apprentissage par renforcement : des humains, ou un autre modèle guidé par des principes écrits, comparent plusieurs réponses et indiquent les meilleures, et le modèle est ajusté pour produire davantage de réponses du type préféré. Cette phase façonne aussi la prudence, le refus de certaines demandes et le style.

Dans une API, une conversation est donc un texte structuré par des rôles, que le modèle a appris à continuer à la place de l'assistant :

```json
[
  { "role": "system",
    "content": "Tu réponds en français, brièvement." },
  { "role": "user",
    "content": "Quelle est la capitale de la Belgique ?" },
  { "role": "assistant", "content": "Bruxelles." },
  { "role": "user", "content": "Et sa population ?" }
]
```

Cette liste est convertie en une seule suite de tokens, avec des tokens spéciaux qui marquent le début et la fin de chaque message. Le prompt système n'a rien de magique : c'est du texte placé en tête, que le modèle a appris à traiter comme des consignes prioritaires. Les modèles récents ajoutent souvent une phase de raisonnement, entraînée elle aussi par renforcement : avant de répondre, le modèle génère une réflexion intermédiaire qui améliore nettement ses résultats sur les problèmes à plusieurs étapes, au prix de tokens supplémentaires.

## Ce que le modèle sait, et ce qu'il ne sait pas

Les connaissances d'un modèle sont diffuses dans ses paramètres, comme une compression avec pertes de ses données d'entraînement. Il n'y a pas de table de faits qu'on pourrait consulter ou corriger : les faits fréquents sont bien retenus, les faits rares approximativement, les détails précis, un numéro de version, une date, une citation, souvent mal.

Ces connaissances s'arrêtent à une **date de coupure**, celle des données collectées. Un modèle ne connaît pas la dernière version d'une bibliothèque sortie après cette date, et peut proposer une API dépréciée avec assurance. Il ignore aussi tout de vos données privées : votre code, vos documents, votre base. Pour qu'il les utilise, il faut les placer dans son contexte, ce que font le RAG du chapitre 110 et les outils du chapitre 111.

## Les hallucinations

Une **hallucination** est une réponse fausse produite avec la même assurance qu'une réponse juste : une fonction qui n'existe pas, une référence inventée, un chiffre approximatif. Elle découle directement du mécanisme. Le modèle produit la suite la plus plausible ; quand il ne « sait » pas, la suite plausible a la forme d'une bonne réponse, sans en avoir le contenu. Le post-entraînement apprend aux modèles à exprimer leur incertitude et à dire qu'ils ne savent pas, ce qui réduit le phénomène sans l'éliminer.

Les parades sont d'ordre architectural. On fournit les faits dans le contexte au lieu de compter sur la mémoire du modèle, on demande de citer ses sources, on vérifie automatiquement ce qui est vérifiable, la compilation d'un code, la validité d'un JSON, l'existence d'une référence, et l'on réserve une validation humaine aux décisions qui comptent.

## Un modèle sans état

Le modèle lui-même ne garde rien d'un appel à l'autre. À chaque requête, l'application renvoie tout l'historique de la conversation, que le modèle relit intégralement avant de produire la suite. Cette absence d'état rappelle le serveur HTTP sans état du chapitre 101 : la « mémoire » d'un assistant est entièrement gérée par l'application autour du modèle, comme le détaillera le chapitre 120.

La quantité de texte qu'un modèle peut traiter en une fois s'appelle la **fenêtre de contexte** : de quelques dizaines de milliers à un ou plusieurs millions de tokens selon les modèles, en comptant l'entrée et la sortie. Elle n'est pas extensible à volonté, et la qualité tend à baisser quand elle se remplit, l'information noyée au milieu d'un long contexte étant moins bien exploitée. Le chapitre 115 traite de l'art de choisir ce qu'on y met.

## Pièges courants

Le premier piège est de prêter au modèle une mémoire ou une intention : il ne se souvient de rien hors de ce qu'on lui renvoie, et il n'a pas d'objectif caché, seulement des tendances acquises. Le deuxième est de lui faire confiance sur des faits précis ou récents sans les lui fournir ni les vérifier. Le troisième est d'oublier le non-déterminisme et d'écrire des tests qui comparent une sortie à une chaîne exacte. Le quatrième est de compter en mots ou en caractères alors que les limites, les coûts et la latence s'expriment en tokens. Le cinquième est de lui confier des tâches mal adaptées à son fonctionnement, compter des caractères, faire de l'arithmétique exacte sur de grands nombres, trier des milliers d'éléments, alors qu'un bout de code le fera sans erreur. Le dernier est de juger un modèle sur une poignée d'essais réussis : le chapitre 112 montre comment l'évaluer sérieusement.

## Côté frontend

Pour une interface, le mécanisme de génération explique plusieurs choix. Comme les tokens arrivent un par un, on affiche la réponse progressivement, par un flux comme les Server-Sent Events du chapitre 9 : l'utilisateur lit les premiers mots au bout de quelques centaines de millisecondes au lieu d'attendre la réponse complète. Le temps jusqu'au premier token devient l'indicateur de réactivité, et la vitesse de génération en tokens par seconde l'indicateur de fluidité. Le rendu du Markdown reçu par morceaux doit tolérer des blocs incomplets, une liste ou un bloc de code ouvert mais pas encore fermé.

L'interface doit aussi assumer la nature probabiliste du modèle : un bouton pour régénérer une réponse, l'affichage des sources quand il y en a, une mention invitant à vérifier les informations importantes, et un traitement sûr de la sortie, qui reste du texte non fiable à échapper avant insertion dans le DOM, comme au chapitre 28. Enfin, la clé d'API d'un fournisseur de modèles ne doit jamais se trouver dans le navigateur : les appels passent par un BFF, qui garde le secret, applique les limites de débit par utilisateur et contrôle les coûts.

<aside class="key-takeaways">

Un LLM prédit le token suivant d'un texte, puis recommence : toute réponse est une suite de prédictions. Les tokens sont des morceaux de texte appris, dont le nombre fixe les limites, les coûts et la latence. Chaque token devient un vecteur, et l'attention mélange l'information entre positions selon des requêtes, des clés et des valeurs, avec un coût qui croît comme le carré de la longueur. Le transformer empile des blocs d'attention et de réseaux dont les paramètres se comptent en milliards. Le préentraînement sur d'immenses corpus produit un modèle de base, que le post-entraînement transforme en assistant qui suit des instructions et raisonne. La génération échantillonne, donc varie, et ne revient jamais en arrière. Les connaissances du modèle sont compressées, s'arrêtent à une date de coupure, et peuvent produire des hallucinations : on lui fournit les faits dans le contexte et on vérifie ce qui compte. Le modèle est sans état, et sa fenêtre de contexte, limitée, contient tout ce qu'il voit.

</aside>
