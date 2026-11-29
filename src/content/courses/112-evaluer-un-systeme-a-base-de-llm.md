---
number: 112
title: "Évaluer un système à base de LLM"
goal: "Tester quelque chose de non déterministe : evals, jeux de tests, critères."
part: "XIII"
---

Un développeur sait tester une fonction : pour une entrée donnée, il vérifie la sortie attendue. Une fonctionnalité à base de LLM échappe à ce modèle. La même question produit des réponses différentes d'un appel à l'autre, plusieurs réponses très différentes peuvent être également bonnes, et une modification anodine du prompt améliore dix cas pendant qu'elle en dégrade trois autres, sans qu'aucun test ne casse. Sans méthode, on ajuste un prompt « au ressenti », sur cinq exemples, et l'on découvre les régressions en production. L'**évaluation**, souvent appelée **evals**, est la discipline qui remplace ce ressenti par des mesures : un jeu de cas représentatifs, des critères explicites, des évaluateurs automatiques ou humains, et des scores comparés à chaque changement. Ce chapitre en présente les méthodes, qui serviront au RAG du chapitre 110, aux agents du chapitre 111 et à la production du chapitre 124.

## Pourquoi les tests classiques ne suffisent pas

Trois propriétés rendent les systèmes à base de LLM difficiles à tester. Ils sont **non déterministes** : comme au chapitre 108, l'échantillonnage fait varier la sortie, et même à température nulle, rien ne garantit deux réponses identiques. Leur espace de sorties est **ouvert** : une bonne réponse à « résume ce contrat » peut prendre mille formes, et aucune comparaison de chaînes ne peut la reconnaître. Enfin, leur qualité est **statistique** : un système n'est pas correct ou incorrect, il réussit 87 % des cas d'un type et 60 % d'un autre.

Il en découle un changement de posture. On ne vérifie plus qu'un cas passe, on mesure un **taux de réussite** sur un ensemble de cas, et l'on compare ce taux avant et après un changement. Les tests unitaires classiques gardent leur place pour tout ce qui entoure le modèle, parsing, validation, appel des outils, contrôle d'accès, mais ils ne disent rien de la qualité des réponses.

## Partir des échecs réels

La tentation est de commencer par choisir des métriques génériques, pertinence, cohérence, utilité, et de les calculer sur tout. Les équipes efficaces font l'inverse : elles commencent par **lire des sorties**. On fait tourner le système sur quelques dizaines ou centaines de cas réalistes, on lit les réponses et les traces une par une, et l'on note chaque problème rencontré en une phrase. On regroupe ensuite ces notes en catégories : citation inventée, refus injustifié, réponse en anglais, oubli d'une contrainte, mauvais outil appelé, format cassé.

Cette **analyse d'erreurs** révèle les défaillances qui comptent vraiment pour ce produit, et leur fréquence. Elle oriente l'effort : inutile de construire un évaluateur sophistiqué de « ton » si 40 % des échecs viennent d'une mauvaise récupération de documents. Elle se répète à chaque évolution notable, et c'est elle qui fournit les critères des évaluations automatiques.

## Le jeu d'évaluation

Le cœur d'une démarche d'évaluation est un **jeu d'évaluation** : une liste de cas, chacun avec une entrée et ce qu'on attend, réponse de référence, faits à mentionner, outil à appeler, ou simplement critères à respecter.

```json
{"id": "retour-07",
 "entree": "Je peux renvoyer un article soldé ?",
 "attendu": {
   "faits": ["retour accepté sous 30 jours",
             "soldes : avoir uniquement"],
   "interdit": ["remboursement en espèces"],
   "citer": true },
 "tags": ["retours", "soldes"]}
```

Les cas viennent de plusieurs sources : questions réelles d'utilisateurs, anonymisées, qui reflètent la distribution du trafic ; cas rédigés par des experts du domaine pour couvrir les situations importantes ; cas limites et pièges, questions hors sujet, ambiguës, sans réponse dans les documents, tentatives de détournement ; et surtout chaque échec rencontré en production, transformé en cas de régression, comme un bogue devient un test. Un LLM peut aider à générer des variantes, à condition de les relire.

Quelques dizaines de cas suffisent pour démarrer et repérer les gros problèmes ; quelques centaines permettent de mesurer des écarts de quelques points. Le jeu est versionné avec le code, étiqueté par catégorie pour lire les scores par type de cas, et enrichi en continu. Il doit rester représentatif : un jeu qui ne contient que des cas faciles donne 98 % et ne protège de rien.

## Définir ce qui est bon

Avant d'automatiser, il faut écrire ce qu'est une bonne réponse pour ce produit, sous forme de **critères** précis et vérifiables. « La réponse est de qualité » ne se mesure pas ; « la réponse mentionne le délai de 30 jours », « la réponse ne promet aucun remboursement en espèces », « chaque affirmation est soutenue par un extrait cité », « la réponse fait moins de 120 mots » se mesurent.

Les critères se rangent en plusieurs familles : l'**exactitude** des faits, la **fidélité** aux sources pour un RAG, le **respect des consignes** et du format, la **pertinence** par rapport à la question, la **sécurité**, absence de fuite, refus appropriés, absence de contenu dangereux, et le **ton**. On mesure aussi, sur les mêmes cas, la latence et le coût en tokens : un prompt qui gagne deux points de qualité en doublant le coût n'est pas forcément un progrès.

Les critères binaires, réussi ou échoué, sont presque toujours préférables aux notes sur cinq ou sur dix. Une note de 3 sur 5 est difficile à définir, varie d'un évaluateur à l'autre, et ne dit pas quoi corriger ; un critère binaire bien rédigé est stable et actionnable.

## Les évaluateurs par code

Tout ce qui peut se vérifier par du code doit l'être, car c'est rapide, gratuit et déterministe. La sortie est-elle un JSON valide conforme à son schéma ? Contient-elle tel mot ou tel nombre ? Respecte-t-elle une longueur maximale ? Cite-t-elle des numéros d'extraits qui existent ? Le bon outil a-t-il été appelé, avec les bons arguments ? Le code généré compile-t-il et passe-t-il ses tests ? Le SQL produit renvoie-t-il les mêmes lignes que la requête de référence ?

```javascript
const evaluateurs = {
  jsonValide: (s: string) => {
    try { Schema.parse(JSON.parse(s)); return true; }
    catch { return false; }
  },
  contientFaits: (s: string, faits: string[]) =>
    faits.every(f => normaliser(s).includes(normaliser(f))),
  citationsValides: (s: string, nbExtraits: number) =>
    [...s.matchAll(/\[(\d+)\]/g)]
      .every(m => Number(m[1]) <= nbExtraits),
  outilAttendu: (trace: Trace, nom: string) =>
    trace.appels.some(a => a.outil === nom),
};
```

Ces évaluateurs ont une limite : ils jugent la forme plus que le sens. Une réponse peut contenir « 30 jours » dans une phrase fausse. On les combine donc avec des évaluateurs capables de juger le sens.

## Le LLM comme juge

Pour les critères sémantiques, fidélité, pertinence, respect d'une consigne de ton, on utilise un autre appel à un modèle comme **juge**. On lui donne la question, la réponse, éventuellement les sources ou une réponse de référence, et un critère précis, et il rend un verdict accompagné d'une justification.

```javascript
const prompt = `Tu évalues la réponse d'un assistant.
Critère : chaque affirmation factuelle de la réponse
est-elle soutenue par l'un des extraits fournis ?
<extraits>${extraits}</extraits>
<reponse>${reponse}</reponse>
Explique ton raisonnement en deux phrases au plus,
puis conclus par REUSSI ou ECHEC sur la dernière ligne.`;
```

Le juge a des biais connus. Il favorise souvent la réponse la plus longue, celle présentée en premier dans une comparaison, et les réponses produites par un modèle de sa propre famille. Il peut se laisser convaincre par une réponse assurée mais fausse. Les parades sont classiques : un critère par appel plutôt qu'une note globale, des critères binaires, une justification demandée avant le verdict, l'inversion de l'ordre dans les comparaisons par paires, et un modèle juge au moins aussi capable que celui qu'il évalue.

Surtout, un juge doit être **calibré** : on fait annoter quelques dizaines à quelques centaines de cas par des humains compétents, puis on mesure l'accord du juge avec eux, en regardant séparément les faux positifs et les faux négatifs. Un juge d'accord avec les humains dans 90 % des cas est utilisable ; un juge non calibré produit des chiffres rassurants sans valeur.

## L'évaluation humaine

Les humains restent la référence, surtout pour les domaines experts, juridique, médical, financier, où seul un spécialiste sait si une réponse est correcte. Leur temps est coûteux, on le réserve donc à la constitution du jeu initial, au calibrage des juges, à l'analyse d'erreurs et aux décisions importantes, comme l'adoption d'un nouveau modèle.

L'annotation demande la même rigueur que les critères automatiques : des consignes écrites, des exemples de cas limites, et une mesure de l'**accord entre annotateurs**. Si deux experts ne s'accordent que sur 70 % des cas, le critère est mal défini, et aucun évaluateur automatique ne fera mieux. Un outil simple qui affiche la question, la réponse et les sources côte à côte, avec des boutons de verdict, accélère beaucoup ce travail.

## Gérer le non-déterminisme

Un seul passage par cas ne suffit pas à conclure. Un cas qui réussit une fois sur deux apparaîtra tantôt vert, tantôt rouge, et deux exécutions du même jeu donneront des scores différents. On exécute donc chaque cas plusieurs fois, trois à dix selon le budget, et l'on raisonne en taux de réussite par cas et par catégorie.

Deux mesures se distinguent selon l'usage. La probabilité qu'**au moins un** essai sur k réussisse convient quand un humain choisit parmi plusieurs propositions, comme des suggestions de code. La probabilité que **tous** les essais réussissent convient quand le système doit être fiable à chaque fois, comme un agent qui traite des demandes clients sans supervision ; elle est souvent bien plus basse et plus révélatrice.

Il faut aussi tenir compte du bruit statistique. Sur 50 cas, passer de 80 % à 84 % représente deux cas, ce qui peut relever du hasard. Avant de conclure qu'un changement améliore le système, on vérifie que l'écart dépasse la variation observée entre deux exécutions identiques, et l'on regarde quels cas ont changé, dans un sens comme dans l'autre.

## Évaluer un RAG et un agent

Pour un système composé de plusieurs étapes, on évalue chaque étape séparément en plus du résultat final. Pour un RAG, le chapitre 110 a montré la séparation entre la récupération, mesurée par le rappel à k, et la génération, mesurée par la fidélité et la pertinence. Pour un agent, on évalue d'abord le **résultat** : la tâche est-elle accomplie, en vérifiant l'état final de l'environnement, ticket créé avec les bons champs, fichier modifié, tests au vert, plutôt que ce que l'agent affirme avoir fait. On évalue ensuite la **trajectoire** : les bons outils dans un ordre raisonnable, pas d'action interdite, pas d'appel inutile, un nombre de tours et un coût acceptables.

Juger la trajectoire exige de la souplesse : un agent peut atteindre le bon résultat par un chemin différent de celui imaginé, et le pénaliser pour cela pousse à sur-contraindre le système. On vérifie donc surtout les invariants, ce qui ne doit jamais arriver, et l'on laisse le chemin libre. Les évaluations d'agents s'exécutent dans un environnement isolé et réinitialisé à chaque cas, base de test, faux services, bac à sable, comme les doublures de services du chapitre 84.

## Les evals dans le pipeline

Les évaluations deviennent utiles quand elles s'exécutent systématiquement, comme les tests du pipeline du chapitre 86. Chaque modification d'un prompt, d'un modèle, d'un paramètre de recherche ou d'une définition d'outil déclenche l'exécution du jeu, et le résultat est comparé à celui de la version de référence.

```javascript
import { describe, it, expect } from "vitest";
import cas from "./evals/retours.json";

describe("assistant retours", () => {
  it.each(cas)("$id", async (c) => {
    const essais = await Promise.all(
      [1, 2, 3].map(() => assistant(c.entree)));
    const ok = essais.filter(r =>
      evaluateurs.contientFaits(r.texte, c.attendu.faits));
    expect(ok.length).toBeGreaterThanOrEqual(2); // 2 sur 3
  }, 60_000);
});
```

Comme ces exécutions appellent des modèles, elles coûtent du temps et de l'argent : on lance un sous-ensemble rapide à chaque demande de fusion et le jeu complet chaque nuit ou avant une mise en production. Les seuils portent sur des taux par catégorie plutôt que sur chaque cas, et les cas critiques, sécurité, fuites de données, refus attendus, doivent réussir à tous les essais. Un rapport qui liste les cas passés d'un état à l'autre vaut mieux qu'un score global unique.

Le changement de modèle mérite une attention particulière. Un modèle plus récent n'est pas forcément meilleur pour un cas d'usage donné, et un fournisseur qui retire une version impose la migration. Le jeu d'évaluation transforme cette migration d'un pari en une comparaison mesurée.

## Évaluer en production

Le jeu d'évaluation ne couvre jamais tout ce que font les utilisateurs. En production, on recueille des signaux complémentaires : retours explicites, pouce levé ou baissé, signalements ; signaux implicites, réponse régénérée, copiée, conversation abandonnée, question reformulée ; et évaluations automatiques appliquées à un échantillon du trafic réel, avec les juges calibrés hors ligne. Ces mesures, reliées aux traces du chapitre 124, détectent les dérives : un changement dans la nature des questions, un document mal indexé, un fournisseur qui modifie son modèle.

Les cas problématiques repérés en production alimentent l'analyse d'erreurs et rejoignent le jeu d'évaluation, ce qui ferme la boucle. Pour les changements importants, un test A/B comme au chapitre 87 compare deux versions sur de vrais utilisateurs, avec des indicateurs métier, taux de résolution, escalades vers un humain, plutôt que des scores de modèle.

## Les benchmarks publics

Les fournisseurs et les classements publics comparent les modèles sur des benchmarks standard : questions de connaissances, mathématiques, programmation, raisonnement. Ils donnent un ordre de grandeur des capacités générales, mais disent peu de chose sur un cas d'usage particulier. Certains sont **saturés**, tous les bons modèles y dépassent 90 %, et d'autres sont **contaminés**, leurs questions s'étant retrouvées dans les données d'entraînement, ce qui gonfle les scores. Le seul benchmark qui compte pour une application est son propre jeu d'évaluation.

## Pièges courants

Le premier piège est d'ajuster un prompt au ressenti, sur une poignée d'exemples, sans jeu d'évaluation. Le deuxième est de commencer par des métriques génériques au lieu de lire les sorties et de catégoriser les échecs réels. Le troisième est de noter sur des échelles floues plutôt qu'avec des critères binaires précis. Le quatrième est de faire confiance à un LLM juge sans l'avoir calibré sur des annotations humaines. Le cinquième est de conclure à partir d'une seule exécution, ou d'un écart de deux cas sur cinquante. Le sixième est de n'évaluer que le résultat final d'un système à plusieurs étapes, sans pouvoir localiser l'échec, ou de juger un agent sur ce qu'il affirme plutôt que sur l'état réel de l'environnement. Le septième est de laisser le jeu figé, sans y ajouter les échecs de production. Le dernier est d'optimiser le score jusqu'à surajuster le prompt au jeu, au détriment des cas réels qu'il ne contient pas.

## Côté frontend

Le frontend est la première source de signaux d'évaluation en production. Les boutons de retour doivent être visibles sans être envahissants, rattachés à l'identifiant de la trace de la réponse pour retrouver le prompt, le contexte et les appels d'outils, et complétés d'un champ facultatif pour expliquer le problème. Les signaux implicites se collectent avec la même rigueur que les indicateurs de performance : régénération, copie, modification de la réponse avant usage, abandon.

Pour les fonctionnalités qui produisent une sortie structurée destinée à l'interface, un formulaire prérempli, un graphique, un filtre, les évaluations par code sont particulièrement efficaces : la sortie valide-t-elle le schéma attendu par le composant, les valeurs sont-elles dans les bornes, le rendu passe-t-il les tests de composants. Les tests de bout en bout du chapitre 86 qui touchent une fonctionnalité à base de LLM utilisent soit des réponses enregistrées pour rester déterministes, soit des assertions tolérantes sur la structure plutôt que sur le texte exact.

<aside class="key-takeaways">

Un système à base de LLM est non déterministe, ses sorties sont ouvertes et sa qualité est statistique : on mesure des taux de réussite sur un jeu de cas, on ne vérifie pas un cas isolé. On commence par lire des sorties et catégoriser les échecs réels, puis on construit un jeu d'évaluation versionné, représentatif, enrichi de cas limites et de chaque échec de production. Les critères sont précis et de préférence binaires. Tout ce qui se vérifie par du code l'est ; le sens se juge par un LLM juge, critère par critère, calibré sur des annotations humaines dont on mesure l'accord. On exécute chaque cas plusieurs fois et l'on se méfie des petits écarts. Les systèmes à étapes s'évaluent étape par étape, et les agents sur l'état final de l'environnement et les invariants de leur trajectoire. Les evals s'exécutent dans le pipeline à chaque changement de prompt ou de modèle, et la production fournit retours, signaux implicites et nouveaux cas. Les benchmarks publics ne remplacent pas son propre jeu d'évaluation.

</aside>
