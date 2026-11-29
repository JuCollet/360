---
number: 116
title: "Prompting pour développeurs"
goal: "System prompts, exemples, raisonnement étendu, sorties structurées en JSON : écrire des prompts qu'un programme peut exploiter de façon fiable."
part: "XIII"
---

Dans une conversation avec un assistant, un prompt approximatif se rattrape : on reformule, on précise, on relance. Dans une application, le prompt est écrit une fois et exécuté des milliers de fois sur des entrées que le développeur n'a jamais vues, et sa sortie est lue par un programme qui attend un format précis. Une réponse correcte mais présentée autrement fait planter l'analyse ; une consigne ambiguë donne 95 % de bons résultats et 5 % de surprises en production. Le prompting pour développeurs consiste à écrire des prompts qui se comportent comme des fonctions fiables : entrées délimitées, comportement spécifié, sortie structurée et vérifiable. Ce chapitre en présente les techniques, du prompt système aux sorties en JSON validées par schéma, en passant par les exemples, le raisonnement avant la réponse et la décomposition en étapes. Il s'appuie sur le contexte du chapitre 115 et sur les évaluations du chapitre 112, sans lesquelles aucune de ces techniques ne peut être jugée.

## Un prompt est une spécification

Un bon point de départ consiste à imaginer que le prompt est destiné à un collègue très compétent qui vient d'arriver : il connaît son métier mais ignore tout du produit, des utilisateurs, des conventions de l'équipe et de ce qu'on fera de sa réponse. Tout ce qui n'est pas écrit, il devra le deviner. Un modèle est dans la même situation, avec une différence : il ne posera pas de question, il choisira l'interprétation la plus probable.

Un prompt d'application est donc une spécification. Il dit qui est l'utilisateur, ce qu'on attend, dans quel cas, sous quelle forme, et ce qu'il faut faire quand l'entrée ne correspond pas au cas prévu. Les modèles récents suivent les consignes de façon de plus en plus littérale : ils font ce qui est demandé, pas ce qu'on avait en tête. « Propose des améliorations » produit une liste de suggestions ; « modifie le texte pour l'améliorer » produit un texte modifié. La précision du verbe compte.

## Le prompt système

Le prompt système, présenté au chapitre 108, porte ce qui est stable d'un appel à l'autre : le rôle, le public, les règles, le ton et le format. Il gagne à être organisé en sections courtes plutôt qu'en un long paragraphe.

```javascript
Tu es l'assistant du service client d'une boutique en
ligne d'articles de sport. Tu réponds à des clients
particuliers, souvent sur mobile.

Règles :
- Réponds en français, en quatre phrases au plus.
- Appuie-toi uniquement sur les extraits fournis dans
  <politique>. Si la réponse n'y figure pas, dis-le et
  propose de contacter le service client.
- N'invente jamais de délai, de prix ni de référence.
- Ne promets aucun remboursement : seul un conseiller
  peut l'accorder.

Format : texte simple, sans titres ni listes.
```

Chaque règle répond à un échec observé ou prévisible. On évite les règles contradictoires, les majuscules et les « TRÈS IMPORTANT » répétés, qui conduisent les modèles récents à surappliquer une consigne au détriment des autres. Une règle formulée positivement, « réponds en texte simple », fonctionne mieux qu'une interdiction, « n'utilise pas de Markdown », qui attire l'attention sur ce qu'on veut éviter.

## Expliquer le pourquoi

Une consigne accompagnée de sa raison se généralise mieux. « Réponds en quatre phrases au plus » sera suivie ; « réponds en quatre phrases au plus, car la réponse s'affiche dans une bulle sur un écran de téléphone » permet en plus au modèle d'en déduire qu'il ne faut pas de tableau ni de longue liste. « Ne cite jamais de prix » est respecté ; « ne cite jamais de prix, car ils changent chaque jour et ceux des extraits peuvent être périmés » aide le modèle à traiter de la même façon les frais de livraison, que la règle ne mentionnait pas. Le modèle ne peut pas deviner l'intention derrière une règle arbitraire ; il peut raisonner à partir d'une intention explicite.

## Structurer avec des balises

Quand un prompt mélange instructions, documents, exemples et données de l'utilisateur, des balises de type XML les séparent clairement : `<politique>`, `<exemples>`, `<message_client>`. Les modèles ont été entraînés sur beaucoup de texte balisé et exploitent bien cette structure. Les balises permettent aussi de s'y référer dans les consignes, « résume le contenu de `<document>` », et de demander une sortie balisée, plus facile à extraire.

Le chapitre 113 l'a rappelé : ces balises ne protègent pas contre l'injection, puisque le modèle reste libre d'obéir à un texte placé entre elles. Elles améliorent la compréhension, pas la sécurité. Il faut aussi échapper ou neutraliser les balises que l'entrée de l'utilisateur pourrait contenir, pour qu'un texte qui contient `</message_client>` ne ferme pas la section prématurément.

## Les exemples

Montrer quelques exemples d'entrées et de sorties attendues, technique appelée **few-shot**, est l'un des moyens les plus efficaces de fixer un format, un ton ou une façon de traiter les cas limites. Trois à cinq exemples suffisent souvent. Ils doivent être variés, pour que le modèle saisisse le principe plutôt qu'un détail commun à tous, et représentatifs des cas réels, y compris un cas limite ou un cas où la bonne réponse est « information absente ».

```javascript
<exemples>
<exemple>
<message>Mon colis n'est jamais arrivé.</message>
<categorie>livraison</categorie>
</exemple>
<exemple>
<message>Je veux changer la taille de ma commande.</message>
<categorie>modification</categorie>
</exemple>
<exemple>
<message>Vous vendez des vélos d'appartement ?</message>
<categorie>autre</categorie>
</exemple>
</exemples>
```

Les exemples sont puissants au point d'être copiés : si tous font trois lignes, toutes les réponses feront trois lignes ; si tous commencent par la même formule, elle reviendra partout. On les place dans des balises dédiées pour les distinguer de l'entrée réelle, et l'on vérifie sur le jeu d'évaluation qu'ils améliorent les résultats sans introduire de biais.

## Laisser le modèle réfléchir

Le chapitre 108 a montré qu'un modèle produit sa réponse token par token, sans retour en arrière. Pour une tâche qui demande plusieurs étapes, calcul, comparaison, analyse d'un cas compliqué, lui demander de raisonner avant de conclure améliore nettement la qualité : chaque étape écrite devient un appui pour la suivante. On peut le demander explicitement, en séparant la réflexion de la réponse, « raisonne dans `<analyse>`, puis donne ta conclusion dans `<reponse>` », ce qui permet au code de n'extraire que la conclusion.

Beaucoup de modèles proposent aussi un **raisonnement étendu** intégré : une phase de réflexion produite avant la réponse, activée par un paramètre et dotée d'un budget de tokens. Elle améliore surtout les tâches difficiles, mathématiques, programmation, planification, analyse de documents complexes. Elle a un coût : les tokens de réflexion sont facturés comme de la sortie et allongent la latence, comme l'a montré le chapitre 114. Pour une classification simple ou une extraction directe, elle n'apporte rien. Avec ces modèles, des consignes générales, « réfléchis soigneusement avant de répondre », fonctionnent souvent mieux qu'une méthode imposée étape par étape.

## Les sorties structurées

Dès qu'un programme consomme la sortie, on veut du JSON conforme à un schéma. Trois niveaux de garantie existent. Le plus simple consiste à demander le format dans le prompt avec un exemple ; cela fonctionne la plupart du temps, mais pas toujours, avec des variantes comme un bloc de code Markdown autour du JSON ou une phrase d'introduction. Le deuxième utilise l'appel d'outil du chapitre 111 : on déclare un outil dont le schéma est la structure voulue et l'on force son appel ; les arguments arrivent sous forme d'objet. Le troisième, proposé par de nombreuses API, est le **mode de sortie structurée** : on fournit un JSON Schema et le fournisseur contraint la génération pour que la sortie y soit conforme, en n'autorisant à chaque étape que les tokens compatibles avec le schéma.

```javascript
const Ticket = z.object({
  categorie: z.enum(["livraison", "modification",
                     "retour", "autre"]),
  urgence: z.enum(["basse", "normale", "haute"]),
  numeroCommande: z.string().nullable(),
  resume: z.string().max(200),
});

const rep = await modele.generer({
  system: PROMPT_TRI,
  messages: [{ role: "user", content: message }],
  format: { type: "json_schema",
            schema: z.toJSONSchema(Ticket) },
});
const ticket = Ticket.parse(JSON.parse(rep.texte));
```

Même avec une génération contrainte, on valide côté code : la conformité au schéma ne garantit pas que les valeurs sont justes, et le schéma accepté par le fournisseur peut être plus permissif que celui de l'application.

## Concevoir le schéma

La forme du schéma influence la qualité des réponses. Les **énumérations** fermées valent mieux que du texte libre pour tout ce qui sera traité par du code, avec une valeur « autre » ou « inconnu » pour ne pas forcer un mauvais choix. Les champs qui peuvent manquer sont explicitement **nullables** : sans cette possibilité, le modèle invente un numéro de commande plutôt que de laisser le champ vide. L'ordre des champs compte, puisque la génération est séquentielle : placer un champ de justification avant le champ de décision revient à faire raisonner le modèle avant de conclure. Les noms de champs et leurs descriptions dans le schéma font partie du prompt et méritent le même soin.

Quand la validation échoue, une stratégie courante consiste à renvoyer au modèle sa sortie et le message d'erreur du validateur, en lui demandant de corriger. Une ou deux tentatives suffisent généralement ; au-delà, on journalise l'échec et l'on applique un comportement de repli, comme pour tout appel externe du chapitre 73.

## Dire « je ne sais pas »

Le chapitre 108 a présenté les hallucinations comme une conséquence de la génération : le modèle produit la suite la plus plausible, même quand il ne sait pas. Le prompt peut réduire le phénomène sans l'éliminer. On donne explicitement la permission de ne pas savoir, « si l'information n'est pas dans les extraits, réponds que tu ne sais pas », et l'on prévoit dans le schéma une sortie pour ce cas. On demande de citer la source de chaque affirmation, comme au chapitre 110, ce qui rend les inventions plus rares et plus faciles à détecter. Pour les extractions, on demande de recopier le passage exact qui justifie chaque valeur, puis on vérifie par du code que ce passage figure bien dans le document.

## Décomposer en chaînes de prompts

Un prompt unique qui doit tout faire, comprendre la demande, chercher, analyser, rédiger, vérifier le format, devient vite difficile à mettre au point. Le découper en une **chaîne de prompts**, où chaque étape a une tâche simple et une sortie structurée qui alimente la suivante, apporte les avantages habituels de la décomposition : chaque étape se teste et s'évalue séparément, on peut utiliser un petit modèle pour les étapes faciles et un grand pour les difficiles, et l'on localise un échec. Une étape de vérification, où un appel relit la sortie d'un autre selon des critères précis, rattrape une partie des erreurs. Le chapitre 119 reprend ces enchaînements sous le nom de workflows et les compare aux agents.

## Les prompts dans le code

Un prompt de production est du code. Il vit dans le dépôt, versionné, relu en demande de fusion, avec un historique qui explique pourquoi chaque règle a été ajoutée. Les parties variables sont injectées par un gabarit, avec des noms clairs, plutôt que par des concaténations dispersées. Les données de l'utilisateur ne sont jamais insérées dans la partie instructions, mais dans une section balisée prévue pour elles. Le prompt, le modèle et les paramètres forment un tout : changer de modèle sans réévaluer le prompt revient à changer de compilateur sans relancer les tests.

```javascript
export const PROMPT_TRI = {
  version: "2026-11-03",
  modele: "modele-petit-2026",
  temperature: 0,
  systeme: lireGabarit("tri-tickets/systeme"),
  utilisateur: (m: string) =>
    `<message_client>${neutraliser(m)}</message_client>`,
};
```

## Itérer avec des évaluations

Chaque modification d'un prompt est une hypothèse : elle corrige les cas qu'on avait en tête et peut en casser d'autres. Le cycle de travail est donc celui du chapitre 112 : analyser des sorties réelles, catégoriser les échecs, modifier le prompt pour une catégorie, mesurer sur le jeu d'évaluation complet, comparer les cas qui ont changé dans les deux sens. Un modèle peut aider à rédiger ou critiquer un prompt, mais seule la mesure tranche. Sans jeu d'évaluation, l'amélioration d'un prompt reste une impression.

## Pièges courants

Le premier piège est le prompt implicite, qui suppose que le modèle connaît le contexte, le public et l'usage de la sortie. Le deuxième est l'accumulation de règles contradictoires ou criées en majuscules, ajoutées au fil des incidents sans relecture d'ensemble. Le troisième est d'utiliser des exemples tous semblables, que le modèle copie servilement. Le quatrième est d'analyser une sortie en texte libre avec des expressions régulières au lieu d'exiger une sortie structurée validée. Le cinquième est un schéma sans valeur nulle ni option « autre », qui force le modèle à inventer. Le sixième est d'activer le raisonnement étendu partout, au prix de la latence et du coût, ou de ne jamais l'essayer sur les tâches difficiles. Le septième est de concaténer l'entrée de l'utilisateur dans les instructions. Le dernier est de modifier un prompt sans mesurer l'effet sur l'ensemble des cas.

## Côté frontend

Les sorties structurées changent la façon dont l'interface utilise un modèle. Au lieu d'afficher un paragraphe, l'application reçoit un objet typé et le rend avec ses propres composants : un formulaire prérempli que l'utilisateur vérifie, des filtres de recherche déduits d'une phrase en langage naturel, une carte de produit, un graphique. Le schéma Zod partagé entre le BFF et le frontend sert à la fois de contrat avec le modèle et de type TypeScript, comme le client d'API généré du chapitre 90.

Le streaming de JSON partiel permet d'afficher les champs au fur et à mesure, à condition d'utiliser un analyseur tolérant aux objets incomplets et de ne valider qu'à la fin. Enfin, l'interface prévoit le cas où le modèle répond « inconnu » ou échoue à produire un objet valide : elle propose une saisie manuelle plutôt qu'un message d'erreur.

<aside class="key-takeaways">

Un prompt d'application est une spécification exécutée sur des entrées imprévues et lue par un programme. Il explicite le rôle, le public, les règles et le format, de préférence avec la raison de chaque règle, sans contradictions ni majuscules criées. Des balises séparent instructions, documents, exemples et données, sans constituer une protection contre l'injection. Trois à cinq exemples variés fixent le format et le traitement des cas limites. Le raisonnement avant la réponse, demandé ou intégré au modèle, améliore les tâches difficiles au prix de la latence et du coût. Les sorties consommées par du code sont du JSON conforme à un schéma, obtenu par appel d'outil ou génération contrainte, puis validé côté code ; le schéma prévoit énumérations, valeurs nulles et option « inconnu ». On autorise explicitement le modèle à ne pas savoir, on décompose les tâches complexes en chaînes de prompts, on versionne les prompts avec le modèle et les paramètres, et l'on juge chaque modification sur le jeu d'évaluation.

</aside>
