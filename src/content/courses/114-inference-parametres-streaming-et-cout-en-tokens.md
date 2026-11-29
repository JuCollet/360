---
number: 114
title: "Inférence : paramètres, streaming et coût en tokens"
goal: "Température, top-p, max tokens, streaming : ce qui se passe quand on appelle un modèle par API, et comment se calcule la facture."
part: "XIII"
---

Le chapitre 108 a décrit ce qui se passe à l'intérieur d'un modèle : il calcule, pour chaque position, une distribution de probabilités sur le token suivant, en tire un, l'ajoute au texte et recommence. Du côté du développeur, tout cela se résume à un appel HTTP vers l'API d'un fournisseur de modèles ou vers un serveur d'inférence local. Cet appel porte des paramètres qui modifient la façon dont les tokens sont tirés, une limite de longueur, un mode d'envoi progressif de la réponse, et il revient avec un décompte précis des tokens consommés, qui détermine la facture. Ce chapitre présente ces paramètres, le streaming et la mesure de la latence qui l'accompagne, puis le calcul et la maîtrise du coût. Il prolonge le coût unitaire du chapitre 95 et prépare la mise en production du chapitre 123.

## Anatomie d'un appel

Les API des différents fournisseurs se ressemblent beaucoup. La requête désigne un modèle, fournit un prompt système et une liste de messages alternant les rôles de l'utilisateur et de l'assistant, comme au chapitre 108, et fixe quelques paramètres de génération. Le modèle étant sans état, toute la conversation est renvoyée à chaque appel.

```json
{
  "model": "modele-moyen-2026",
  "system": "Tu réponds en français, en trois phrases.",
  "messages": [
    {"role": "user", "content": "Qu'est-ce qu'un index ?"}
  ],
  "max_tokens": 400,
  "temperature": 0.3
}
```

La réponse contient le texte généré, une **raison d'arrêt** qui indique pourquoi la génération s'est terminée, et un bloc d'**usage** qui compte les tokens d'entrée et de sortie.

```json
{
  "content": [{"type": "text", "text": "Un index est..."}],
  "stop_reason": "end_turn",
  "usage": {"input_tokens": 31, "output_tokens": 87}
}
```

Les noms exacts des champs varient d'un fournisseur à l'autre, mais ces trois éléments, paramètres, raison d'arrêt et usage, se retrouvent partout. Des bibliothèques d'abstraction permettent d'écrire un seul code pour plusieurs fournisseurs, au prix de quelques fonctionnalités propres à chacun.

## Des scores aux probabilités

À chaque étape, la dernière couche du modèle produit un score brut pour chacun des tokens du vocabulaire, plusieurs dizaines de milliers de nombres appelés **logits**. Une fonction appelée softmax transforme ces scores en probabilités qui somment à un : les tokens aux scores élevés reçoivent l'essentiel de la masse, les autres une part minuscule mais non nulle. L'échantillonnage tire ensuite un token selon cette distribution. Les paramètres d'inférence agissent tous sur cette étape : ils déforment ou tronquent la distribution avant le tirage, sans rien changer au modèle lui-même.

```javascript
Après « Le chat dort sur le » :
  canapé   ████████████████████  0,41
  lit      ███████████            0,22
  tapis    ██████                 0,12
  rebord   ███                    0,06
  ...      (des milliers d'autres, chacun minuscule)
```

## La température

La **température** divise les logits avant la softmax. Une température inférieure à 1 creuse les écarts : le token le plus probable devient encore plus dominant, et la sortie se rapproche d'un choix systématique du meilleur token, qu'on appelle décodage glouton. Une température supérieure à 1 aplatit la distribution : les tokens improbables gagnent des chances, la sortie devient plus variée, puis incohérente si l'on monte trop.

Une température nulle donne en principe une sortie déterministe, mais le chapitre 112 l'a rappelé : les calculs en virgule flottante sur processeur graphique, le regroupement des requêtes de plusieurs clients dans un même lot et les mises à jour du modèle côté fournisseur font que deux appels identiques peuvent quand même diverger. Une température basse rend la sortie plus stable, jamais reproductible au token près. Certains modèles qui raisonnent avant de répondre imposent d'ailleurs leur propre température et ignorent ce paramètre.

## Top-p, top-k et autres paramètres

Le **top-p**, ou échantillonnage par noyau, ne garde que les tokens les plus probables dont la somme des probabilités atteint p, par exemple 0,9, puis renormalise et tire parmi eux. La longue traîne des tokens absurdes est ainsi coupée, quelle que soit la forme de la distribution. Le **top-k** garde simplement les k tokens les plus probables. Les fournisseurs recommandent en général de régler soit la température, soit le top-p, pas les deux à la fois, car leurs effets se combinent de façon peu intuitive.

D'autres paramètres existent selon les API : des **séquences d'arrêt**, chaînes qui interrompent la génération dès qu'elles apparaissent ; des pénalités de répétition, qui réduisent la probabilité des tokens déjà produits ; une graine aléatoire, qui améliore la reproductibilité sans la garantir. Pour la plupart des usages, les valeurs par défaut conviennent, et une bonne consigne dans le prompt a bien plus d'effet que des réglages fins.

```javascript
Usage                          Température   Remarque
extraction, classification     0 à 0,2       stabilité
réponse factuelle, RAG         0,2 à 0,5     fidélité
assistant conversationnel      0,5 à 0,8     naturel
brainstorming, variantes       0,8 à 1,0     diversité
```

## La limite de longueur et la raison d'arrêt

Le paramètre de **nombre maximal de tokens** borne la longueur de la sortie. Il ne raccourcit pas la réponse : le modèle ne sait pas qu'il dispose de 400 tokens, il génère comme d'habitude et la génération est coupée net à la limite. Une réponse tronquée au milieu d'une phrase, ou un JSON tronqué avant son accolade fermante, en est le symptôme. C'est pourquoi le code doit toujours lire la raison d'arrêt : fin naturelle du tour, limite de tokens atteinte, séquence d'arrêt rencontrée, demande d'appel d'outil comme au chapitre 111, ou refus. Une limite atteinte se traite explicitement : on signale la troncature, on augmente la limite ou l'on demande une sortie plus courte dans le prompt.

La somme de l'entrée et de la sortie ne peut pas dépasser la fenêtre de contexte du modèle, et la sortie a souvent son propre plafond, plus bas. Pour les modèles qui raisonnent avant de répondre, les tokens de raisonnement comptent dans ce budget de sortie ; une limite trop serrée peut épuiser le budget avant même le début de la réponse visible.

## Le streaming

Sans streaming, l'API attend la fin de la génération pour tout renvoyer d'un bloc. Une réponse de 800 tokens produite à 60 tokens par seconde fait patienter l'utilisateur plus de treize secondes devant un écran vide. Avec le **streaming**, le serveur envoie chaque fragment dès qu'il est généré, en général sous forme de Server-Sent Events, le flux d'événements texte du chapitre 9.

```javascript
HTTP/1.1 200 OK
Content-Type: text/event-stream

event: message_start
data: {"usage": {"input_tokens": 31}}

event: delta
data: {"text": "Un index"}

event: delta
data: {"text": " est une structure"}

event: message_stop
data: {"stop_reason": "end_turn",
       "usage": {"output_tokens": 87}}
```

Le contenu arrive par petits morceaux, quelques caractères chacun, et les métadonnées, raison d'arrêt et usage final, arrivent dans les derniers événements. Les appels d'outils sont eux aussi diffusés par fragments : les arguments JSON arrivent en morceaux qu'il faut accumuler avant de pouvoir les analyser. Le streaming ne rend pas la génération plus rapide ; il change la latence perçue, puisque le premier mot apparaît en quelques centaines de millisecondes.

## Consommer un flux côté serveur

Un BFF qui relaie la réponse vers le navigateur lit le flux, le découpe en événements et transmet les fragments au fur et à mesure. Les SDK des fournisseurs le font pour le développeur ; le principe se lit facilement avec `fetch`.

```javascript
const rep = await fetch(URL_API, {
  method: "POST",
  headers: entetes,
  body: JSON.stringify({ ...requete, stream: true }),
  signal,
});
const lecteur = rep.body!
  .pipeThrough(new TextDecoderStream())
  .getReader();
let tampon = "";
for (;;) {
  const { value, done } = await lecteur.read();
  if (done) break;
  tampon += value;
  const blocs = tampon.split("\n\n");
  tampon = blocs.pop()!; // dernier bloc peut être partiel
  for (const bloc of blocs) traiterEvenement(bloc);
}
```

Deux détails comptent. Un événement peut arriver coupé entre deux lectures, d'où le tampon qui conserve la fin incomplète. Et le flux peut s'interrompre en cours de route, coupure réseau, délai dépassé par un proxy intermédiaire, erreur du fournisseur : le code doit distinguer une fin normale, signalée par l'événement final, d'une coupure, et ne pas présenter une réponse partielle comme complète. Les proxys et répartiteurs de charge placés devant le BFF doivent aussi être configurés pour ne pas mettre la réponse en mémoire tampon, faute de quoi le streaming disparaît.

## Latence : premier token et débit

Deux mesures décrivent la latence d'un modèle. Le **temps jusqu'au premier token** est le délai entre l'envoi de la requête et l'arrivée du premier fragment ; il dépend surtout de la longueur de l'entrée, car le modèle doit d'abord traiter tout le prompt, phase appelée préremplissage, avant de produire quoi que ce soit, et de la file d'attente chez le fournisseur. Le **débit de génération**, en tokens par seconde, mesure ensuite la vitesse de production ; chaque nouveau token demande un passage complet dans le modèle, accéléré par le cache KV du chapitre 108.

La durée totale vaut à peu près le temps jusqu'au premier token plus le nombre de tokens de sortie divisé par le débit. On en tire deux leviers : raccourcir le prompt réduit le délai initial, raccourcir la sortie réduit tout le reste, et c'est souvent le levier le plus fort. Un petit modèle génère plus vite qu'un grand, et un modèle qui raisonne avant de répondre ajoute ses tokens de réflexion au délai perçu. Ces mesures se suivent en centiles, comme au chapitre 96, car elles varient beaucoup avec la charge du fournisseur.

## Comment se calcule la facture

Les API sont facturées au token, avec un prix par million de tokens qui dépend du modèle. Les tokens d'entrée et de sortie ont des prix différents : la sortie coûte typiquement trois à cinq fois plus cher que l'entrée, car chaque token de sortie exige un passage séquentiel dans le modèle, alors que l'entrée est traitée en parallèle. Les tokens de raisonnement sont facturés comme de la sortie, même quand ils ne sont pas montrés. Les tokens d'entrée servis depuis un cache de prompt, présenté au chapitre 115, sont facturés bien moins cher, avec parfois un surcoût à l'écriture dans le cache.

Le nombre de tokens dépend du texte, pas du nombre de mots : le chapitre 108 a montré qu'une même phrase coûte plus cher dans une écriture non latine, et que le code, le JSON verbeux et les identifiants aléatoires se découpent en beaucoup de tokens. Les images et les documents envoyés au modèle sont convertis en tokens selon leur taille. Les définitions d'outils, le prompt système et tout l'historique sont recomptés à chaque appel, ce qui fait d'une conversation longue ou d'une boucle agentique un poste de coût qui croît vite.

```javascript
// Prix fictifs en dollars par million de tokens
const PRIX = {
  petit: { entree: 0.8, sortie: 4, cache: 0.08 },
  grand: { entree: 15, sortie: 75, cache: 1.5 },
} as const;

function coutAppel(m: keyof typeof PRIX, u: Usage) {
  const p = PRIX[m];
  const nonCache = u.entree - u.lusEnCache;
  return (nonCache * p.entree
        + u.lusEnCache * p.cache
        + u.sortie * p.sortie) / 1_000_000;
}
```

## Estimer et suivre le coût

Le chiffre utile n'est pas le coût d'un appel mais le **coût unitaire** du chapitre 95 : coût par conversation, par document traité, par ticket résolu. Une fonctionnalité qui consomme en moyenne 6 000 tokens d'entrée et 500 de sortie par requête, servie 200 000 fois par mois, se chiffre en multipliant, et la comparaison entre un petit et un grand modèle se fait souvent d'un facteur dix à vingt. Il faut ajouter les appels cachés : réécriture de requête et reclassement d'un RAG, juges du chapitre 112 en production, nouveaux essais après erreur.

Le champ d'usage de chaque réponse est la source de vérité. On l'enregistre dans les traces et les métriques, étiqueté par fonctionnalité, modèle et client, ce qui permet de détecter une dérive, un prompt qui a grossi, une boucle d'outils qui tourne trop, avant la facture mensuelle. Des plafonds par utilisateur et par jour protègent contre les abus et le déni de portefeuille du chapitre 113.

## Réduire le coût

Les leviers se classent par efficacité. Le premier est le **choix du modèle** : beaucoup de tâches, classification, extraction, résumé court, réussissent aussi bien avec un petit modèle, ce que le jeu d'évaluation du chapitre 112 permet de vérifier ; le routage entre modèles selon la difficulté est traité au chapitre 123. Le deuxième est la **réduction du contexte** : moins d'extraits mais mieux choisis, historique résumé, définitions d'outils limitées à celles utiles, sujets du chapitre 115. Le troisième est la **mise en cache du prompt** pour les préfixes répétés. Le quatrième est la **sortie plus courte**, obtenue par la consigne et le format, puisque la sortie est le poste le plus cher au token. Le dernier est le **traitement par lots** : pour les tâches qui n'attendent pas de réponse immédiate, enrichissement d'une base, évaluations nocturnes, les fournisseurs proposent des API asynchrones qui traitent les requêtes en quelques heures avec une réduction de prix importante.

## Erreurs, limites et nouveaux essais

Les fournisseurs imposent des limites de débit en requêtes et en tokens par minute, signalées par un code 429 et souvent un en-tête `Retry-After`, comme au chapitre 41. Ils renvoient aussi des erreurs de surcharge temporaire et des erreurs serveur. La stratégie est celle du chapitre 73 : nouveaux essais avec attente exponentielle et gigue, budget de réessais limité, délai maximal adapté à des réponses longues, qui se comptent en dizaines de secondes, et disjoncteur ou bascule vers un autre modèle si le fournisseur est en panne. Une requête de génération n'a pas d'effet de bord, la réessayer est sûr, mais chaque essai qui a produit des tokens avant d'échouer est facturé.

## Pièges courants

Le premier piège est de croire qu'une température nulle rend les sorties reproductibles. Le deuxième est de régler température et top-p ensemble sans comprendre leur interaction. Le troisième est d'utiliser le nombre maximal de tokens pour raccourcir les réponses, ce qui produit des textes coupés, et de ne pas lire la raison d'arrêt. Le quatrième est d'oublier que tout l'historique et les définitions d'outils sont refacturés à chaque appel. Le cinquième est de raisonner sur le coût d'un appel plutôt que sur le coût unitaire, et d'oublier les appels cachés. Le sixième est de présenter un flux interrompu comme une réponse complète, ou de laisser un proxy mettre le flux en mémoire tampon. Le dernier est de choisir le plus gros modèle par défaut sans avoir mesuré qu'un plus petit ne suffit pas.

## Côté frontend

Le streaming est d'abord une affaire d'interface. Le navigateur reçoit les fragments depuis le BFF, par Server-Sent Events ou par un flux lu avec `fetch`, et les ajoute à l'affichage. Comme au chapitre 108, le Markdown arrive incomplet, une liste ou un bloc de code ouvert mais pas encore fermé, et le rendu doit le tolérer. Mettre à jour l'état à chaque fragment peut provoquer des dizaines de rendus par seconde ; on regroupe les fragments à chaque image avec `requestAnimationFrame`, ou l'on utilise `useDeferredValue` comme au chapitre 102.

Un bouton d'arrêt annule la requête avec un `AbortController`. Le BFF doit propager cette annulation jusqu'au fournisseur en fermant sa propre connexion, sans quoi le modèle continue de générer, et de facturer, une réponse que personne ne lira. L'interface distingue enfin les états : en attente du premier token, génération en cours, terminé, tronqué par la limite, interrompu par une erreur, avec la possibilité de régénérer.

<aside class="key-takeaways">

Un appel d'inférence envoie un modèle, un prompt système, toute la conversation et quelques paramètres, et reçoit le texte, une raison d'arrêt et l'usage en tokens. La température et le top-p déforment ou tronquent la distribution des probabilités avant le tirage : basse température pour l'extraction et le factuel, plus haute pour la variété, et jamais de reproductibilité garantie. Le nombre maximal de tokens coupe la sortie sans la raccourcir : on lit toujours la raison d'arrêt. Le streaming envoie les fragments au fil de l'eau par Server-Sent Events ; il améliore la latence perçue, mesurée par le temps jusqu'au premier token et le débit de génération. La facture compte les tokens d'entrée, de sortie, plus chers, de raisonnement et de cache, recomptés à chaque appel avec tout l'historique. On suit le coût unitaire à partir du champ d'usage, et l'on réduit d'abord en choisissant un modèle plus petit, puis en allégeant le contexte, en cachant le prompt, en raccourcissant la sortie et en traitant par lots ce qui peut attendre.

</aside>
