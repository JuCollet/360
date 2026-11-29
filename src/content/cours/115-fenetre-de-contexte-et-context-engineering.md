---
numero: 115
titre: "Fenêtre de contexte et context engineering"
objectif: "Limites du contexte, dégradation sur les longues conversations, prompt caching, compaction : choisir ce que le modèle voit."
partie: "XIII"
---

Le chapitre 108 a présenté la fenêtre de contexte comme la mémoire de travail du modèle : tout ce qu'il sait d'une conversation tient dans les tokens qu'on lui envoie à chaque appel, et rien d'autre. Les fenêtres ont beaucoup grandi, de quelques milliers de tokens à plusieurs centaines de milliers, voire un million, et il est tentant d'en conclure qu'il suffit d'y verser tout ce qui pourrait servir. C'est une erreur : un contexte plus long coûte plus cher, répond plus lentement, et dégrade souvent la qualité des réponses. Choisir ce que le modèle voit, dans quel ordre et sous quelle forme, est devenu une compétence à part entière, qu'on appelle **context engineering**. Ce chapitre en présente les principes, la mise en cache du prompt qui en réduit le coût, et les techniques qui empêchent une longue conversation ou une boucle agentique de déborder.

## Ce que contient le contexte

À chaque appel, la fenêtre de contexte se remplit de plusieurs catégories de contenus, qui se partagent le même budget de tokens avec la réponse à produire.

```javascript
┌────────────────────────────────────────────────┐
│ prompt système            stable,  1 à 5 k     │
│ définitions d'outils      stable,  2 à 30 k    │
│ documents de référence    stable ou par tâche  │
│ historique des messages   croît à chaque tour  │
│ résultats d'outils        croît vite           │
│ message courant           variable             │
├────────────────────────────────────────────────┤
│ sortie à produire         réservée             │
└────────────────────────────────────────────────┘
```

Le context engineering consiste à décider, pour chaque appel, ce qui entre dans chacune de ces cases. Le prompting, traité au chapitre 116, porte sur la façon d'écrire les instructions ; le context engineering porte sur la sélection et l'organisation de tout le reste, en particulier dans les systèmes qui enchaînent des dizaines d'appels.

## Plus grand n'est pas mieux

Les tests de type « aiguille dans une botte de foin », où l'on cache une phrase dans un long texte et où l'on demande au modèle de la retrouver, sont aujourd'hui bien réussis sur toute la fenêtre. Ils mesurent pourtant la tâche la plus facile : retrouver un passage qui ressemble à la question. Dès que la tâche demande de combiner plusieurs informations dispersées, de raisonner sur l'ensemble ou d'ignorer des passages trompeurs, la qualité baisse à mesure que le contexte s'allonge.

Plusieurs effets s'additionnent. Les informations placées au milieu d'un long contexte sont souvent moins bien exploitées que celles du début et de la fin, effet décrit sous le nom de « perdu au milieu ». Les passages non pertinents distraient le modèle, surtout quand ils ressemblent à la réponse attendue. Une erreur ou une hypothèse fausse présente dans l'historique se propage : le modèle la reprend comme un fait établi. Enfin, les consignes du prompt système perdent de leur poids à mesure que des dizaines de milliers de tokens s'accumulent après elles. On parle parfois de dégradation du contexte pour désigner cette perte progressive de qualité. La conséquence pratique est simple : le meilleur contexte est le plus petit ensemble de tokens pertinents qui permet de réussir la tâche.

## Le coût et la latence du contexte

Le chapitre 114 a montré que chaque token d'entrée est facturé à chaque appel, et que le temps jusqu'au premier token croît avec la longueur du prompt, puisque le modèle doit tout traiter avant de répondre. Le calcul de l'attention, décrit au chapitre 108, a de plus un coût qui croît plus vite que la longueur. Un contexte de 100 000 tokens envoyé à chaque tour d'une conversation de vingt tours représente deux millions de tokens facturés, et plusieurs secondes d'attente avant chaque réponse. Certains fournisseurs appliquent en outre un tarif plus élevé au-delà d'un certain seuil de longueur. Réduire le contexte améliore donc à la fois la qualité, le coût et la latence, ce qui est rare.

## La croissance dans une boucle agentique

Le problème devient aigu dans la boucle agentique du chapitre 111. Chaque tour ajoute la demande d'appel d'outil et son résultat à l'historique, et tout est renvoyé au tour suivant. Un agent qui lit dix fichiers de 3 000 tokens, lance cinq recherches renvoyant chacune 2 000 tokens et exécute quelques commandes dont la sortie est verbeuse accumule plus de 50 000 tokens en une vingtaine de tours, dont la plupart ne servent plus à rien : le fichier lu au troisième tour a déjà été modifié, la recherche du cinquième tour a été exploitée. Sans gestion explicite, l'agent finit par atteindre la limite de la fenêtre ou par se dégrader bien avant. C'est pour ces systèmes que les techniques de ce chapitre sont indispensables.

## Ordonner le contexte

L'ordre compte. Les instructions stables, rôle, règles, format attendu, se placent au début, dans le prompt système. Les documents longs se placent avant la question plutôt qu'après : poser la question à la fin, juste avant la génération, améliore nettement les réponses sur les longs documents. Chaque document est délimité par des balises qui portent son origine et un identifiant, comme les extraits numérotés du chapitre 110, ce qui permet au modèle de citer et au développeur de vérifier.

Les informations critiques gagnent à être répétées à l'endroit où elles servent : une contrainte importante énoncée dans le prompt système peut être rappelée brièvement juste avant la question, dans un long contexte. Enfin, l'ordre doit être stable d'un appel à l'autre pour profiter de la mise en cache décrite plus loin : ce qui ne change pas en premier, ce qui change à la fin.

## Sélectionner plutôt qu'accumuler

La première technique consiste à ne pas faire entrer ce qui n'est pas utile. Plutôt que de charger toute la documentation au départ, on donne au modèle des moyens de chercher ce dont il a besoin au moment où il en a besoin : un outil de recherche, un outil qui lit une section précise, un outil qui liste avant de lire. C'est la **récupération juste à temps**, que les agents de programmation pratiquent naturellement en explorant un dépôt avec des commandes de recherche plutôt qu'en lisant tous les fichiers.

Les outils eux-mêmes doivent renvoyer peu, comme le recommandait le chapitre 111 : des résultats paginés, des champs utiles plutôt que des objets complets, un résumé des erreurs plutôt qu'une trace de pile de deux cents lignes, une sortie de commande tronquée avec une indication du nombre de lignes omises. Un identifiant ou un chemin coûte quelques tokens et permet de recharger le contenu si nécessaire ; le contenu complet en coûte des milliers et reste dans l'historique jusqu'à la fin.

## Les définitions d'outils

Chaque outil déclaré entre dans le contexte avec son nom, sa description et son schéma, à chaque appel. Une cinquantaine d'outils, fréquents quand on branche plusieurs serveurs MCP, peuvent représenter des dizaines de milliers de tokens avant même la première question. Au-delà du coût, un grand nombre d'outils proches les uns des autres augmente les erreurs de choix. Les remèdes sont de n'exposer que les outils utiles à la tâche, de regrouper les outils trop fins, et pour les très grands catalogues, de charger les définitions à la demande : un outil de recherche d'outils renvoie les quelques définitions pertinentes, qui sont alors ajoutées au contexte.

## La mise en cache du prompt

Quand deux appels successifs commencent par exactement le même préfixe, prompt système, outils, documents de référence, historique déjà envoyé, le fournisseur peut réutiliser les calculs faits sur ce préfixe au lieu de les refaire. C'est la **mise en cache du prompt**. Les tokens lus depuis le cache sont facturés une fraction du prix normal, souvent un dixième, et le temps jusqu'au premier token baisse fortement sur les longs préfixes. Selon les fournisseurs, le cache est automatique ou se déclare par des points de cache placés dans la requête ; il a une durée de vie de quelques minutes, prolongée à chaque utilisation, et l'écriture initiale peut coûter un peu plus cher qu'une lecture normale.

```javascript
const requete = {
  system: [
    { type: "text", text: REGLES },          // stable
    { type: "text", text: DOC_PRODUIT,       // stable
      cache: true },                         // point de cache
  ],
  tools: OUTILS,                             // stable, trié
  messages: [
    ...historique,                           // croît à la fin
    { role: "user", content: question },     // change
  ],
};
```

La règle est que le moindre changement dans le préfixe invalide tout ce qui suit. Une date ou une heure placée au début du prompt système, un identifiant de requête, une liste d'outils dont l'ordre varie, une sérialisation JSON dont l'ordre des clés n'est pas stable suffisent à annuler le bénéfice. On place donc les éléments variables à la fin, on trie ce qui doit l'être, et l'on surveille le taux de lecture en cache dans le champ d'usage, comme on surveille le taux de succès d'un CDN au chapitre 99.

## Gérer l'historique

Pour une conversation qui dure, plusieurs stratégies limitent la croissance de l'historique. La **fenêtre glissante** ne garde que les N derniers échanges : simple, mais elle oublie brutalement le début, souvent là où l'utilisateur a posé le contexte. La **troncature sélective** supprime les éléments les plus volumineux et les moins utiles, en premier lieu les anciens résultats d'outils, que l'on remplace par une mention courte comme « résultat de la lecture du fichier, 3 200 tokens, retiré ». Le **résumé glissant** remplace les échanges anciens par un résumé produit par un modèle, en gardant les derniers échanges intacts.

```javascript
Stratégie            Garde                      Risque
fenêtre glissante    N derniers échanges        oubli du début
troncature           messages, outils récents   perte de détails
résumé glissant      résumé + derniers tours    résumé infidèle
compaction           résumé structuré, notes    coût d'un appel
```

Chaque modification de l'historique ancien casse le préfixe mis en cache. On regroupe donc ces opérations plutôt que de les faire à chaque tour : on laisse l'historique grandir jusqu'à un seuil, puis on le réduit d'un coup.

## La compaction

La **compaction** est la forme la plus complète de cette réduction. Quand le contexte approche d'un seuil, par exemple 70 % de la fenêtre, on demande au modèle de produire un résumé structuré de l'état de la tâche, puis l'on repart d'un contexte neuf qui contient le prompt système, ce résumé et les derniers échanges.

```javascript
async function compacter(etat: Conversation) {
  const resume = await appelerModele({
    system: "Tu résumes l'état d'une tâche en cours.",
    messages: [...etat.messages, { role: "user",
      content: "Résume : objectif, décisions prises, " +
        "fichiers modifiés, problèmes ouverts, " +
        "prochaine étape. Garde les identifiants." }],
  });
  return { ...etat, messages: [
    { role: "user", content: `État : ${resume}` },
    ...etat.messages.slice(-4),
  ]};
}
```

Le résumé doit conserver ce qui ne se retrouve pas ailleurs : l'objectif tel que l'utilisateur l'a formulé, les décisions et leurs raisons, les contraintes découvertes, les identifiants, chemins et numéros nécessaires pour reprendre, les tentatives échouées pour ne pas les répéter. Il peut abandonner ce qui se recharge à la demande, contenus de fichiers, résultats de recherches. Une compaction trop agressive fait perdre le fil ; une compaction trop timide ne libère pas assez. On l'évalue comme le reste, en vérifiant sur des tâches longues du jeu d'évaluation que l'agent les termine aussi bien avec que sans.

## Mémoire externe et notes

Une autre approche consiste à sortir l'information du contexte plutôt qu'à la compresser. L'agent dispose d'un outil pour écrire et relire des notes, un fichier de suivi de tâche, une liste de choses faites et à faire, des décisions consignées. Ces notes survivent à la compaction et même à un redémarrage, et l'agent les relit au besoin. C'est l'équivalent, pour un modèle, du carnet de bord d'un développeur qui reprend un travail le lendemain. La mémoire d'une conversation à l'autre, qui pousse cette idée plus loin, est traitée au chapitre 120.

## Isoler le contexte par des sous-agents

Une tâche qui exige beaucoup d'exploration, lire trente fichiers pour trouver où une fonction est utilisée, peut être confiée à un **sous-agent** qui dispose de son propre contexte. Il fait le travail, consomme ses dizaines de milliers de tokens, puis renvoie à l'agent principal un résultat condensé de quelques centaines de tokens. Le contexte principal reste propre et centré sur la tâche. Cette séparation a un coût, plusieurs appels et une perte d'information entre les deux, et elle est discutée avec les autres architectures d'agents au chapitre 119.

## Mesurer le contexte

Comme pour la performance, on mesure avant d'optimiser. On enregistre pour chaque appel la répartition des tokens par catégorie, système, outils, historique, résultats d'outils, ainsi que le taux de lecture en cache. On repère les appels anormalement longs, les outils qui renvoient trop, les conversations qui atteignent la limite. Les traces du chapitre 124 permettent de rejouer un appel et de voir exactement ce que le modèle a reçu, ce qui explique souvent une mauvaise réponse mieux que n'importe quelle hypothèse. Chaque changement de stratégie, nombre d'extraits, seuil de compaction, outils exposés, se valide sur le jeu d'évaluation du chapitre 112, en comparant qualité, coût et latence.

## Pièges courants

Le premier piège est de remplir la fenêtre parce qu'elle est grande, en supposant que plus de contexte donne de meilleures réponses. Le deuxième est de juger les longs contextes sur des tests de recherche d'aiguille, qui ne mesurent pas le raisonnement. Le troisième est de laisser les résultats d'outils s'accumuler dans une boucle agentique. Le quatrième est d'exposer des dizaines d'outils inutiles à la tâche. Le cinquième est de placer un élément variable, date, identifiant, ordre instable, au début du prompt, ce qui annule le cache. Le sixième est de modifier l'historique ancien à chaque tour, ce qui casse aussi le cache. Le septième est une compaction qui perd l'objectif initial, les décisions ou les identifiants nécessaires pour reprendre. Le dernier est de ne jamais regarder ce que le modèle a réellement reçu.

## Côté frontend

Le frontend décide souvent de ce qui part dans le contexte. Un assistant intégré à une application peut envoyer l'état de la page courante, la sélection de l'utilisateur, le contenu du formulaire en cours : c'est précieux, à condition d'envoyer une représentation compacte, des champs utiles plutôt que tout l'arbre du DOM ou tout le cache de TanStack Query. Les pièces jointes volumineuses, images en haute résolution, PDF de cent pages, se redimensionnent ou se découpent avant l'envoi, ou passent par un traitement côté serveur.

L'interface peut aussi rendre la gestion du contexte visible : indicateur de remplissage de la conversation, message clair quand une compaction a eu lieu, bouton pour démarrer une nouvelle conversation sur un nouveau sujet plutôt que de prolonger indéfiniment la même. Une longue conversation qui change trois fois de sujet donne de moins bonnes réponses que trois conversations courtes, et l'interface peut le suggérer.

<aside class="retenir">

Le context engineering consiste à choisir ce que le modèle voit à chaque appel : prompt système, outils, documents, historique, résultats d'outils. Un contexte plus long coûte plus cher, répond plus lentement et dégrade souvent la qualité, informations du milieu moins bien exploitées, distractions, erreurs propagées : le meilleur contexte est le plus petit ensemble pertinent. On place le stable au début et le variable à la fin, les documents avant la question, et l'on récupère l'information juste à temps avec des outils qui renvoient peu. La mise en cache du prompt réutilise un préfixe identique à prix réduit, à condition qu'aucun élément variable ne le précède. L'historique se gère par fenêtre glissante, troncature des anciens résultats d'outils, résumé ou compaction structurée qui garde objectif, décisions et identifiants. Les notes externes et les sous-agents sortent l'information du contexte principal. On mesure la répartition des tokens et l'on valide chaque stratégie sur le jeu d'évaluation.

</aside>
