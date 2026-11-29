---
number: 121
title: "Prompting, RAG ou fine-tuning ?"
goal: "Les trois façons d'adapter un modèle à son besoin, ce que chacune coûte et quand choisir laquelle (LoRA, distillation en concept)."
part: "XIII"
---

Un modèle généraliste ne connaît ni les documents internes d'une entreprise, ni son jargon, ni le format exact attendu par une application. Trois familles de moyens permettent de l'adapter à un besoin : le **prompting**, qui agit sur ce qu'on lui demande, le **RAG**, qui agit sur ce qu'on lui donne à lire, et le **fine-tuning**, qui modifie ses poids. Les chapitres 110 et 116 ont détaillé les deux premières. Ce chapitre présente la troisième, avec ses variantes, LoRA, l'optimisation par préférences et la distillation, puis compare les trois approches : ce que chacune résout, ce qu'elle coûte, et dans quel ordre les essayer.

## Deux questions différentes

La confusion la plus fréquente consiste à traiter comme un seul problème deux besoins distincts. Le premier est un besoin de **connaissances** : le modèle ignore des faits, parce qu'ils sont privés, récents ou trop spécialisés. Le second est un besoin de **comportement** : le modèle sait ce qu'il faut, mais ne le fait pas de la bonne manière, avec le bon ton, le bon format, le bon raisonnement propre au domaine, ou pas assez vite et assez bon marché.

```javascript
                    connaissances      comportement
prompting           peu (contexte)     beaucoup
RAG                 oui, à jour        peu
fine-tuning         mal et figées      oui, en profondeur
```

Le prompting agit surtout sur le comportement, et sur les connaissances dans la limite de ce qu'on peut placer dans le prompt. Le RAG est le moyen naturel d'apporter des connaissances, à jour et citables. Le fine-tuning agit sur le comportement, mais il est un mauvais moyen d'apprendre des faits. Répondre d'abord à la question « connaissances ou comportement ? » évite la plupart des mauvais choix.

## Le prompting d'abord

Le prompting est toujours le premier levier, parce qu'il est immédiat, gratuit à modifier et réversible. Un prompt système structuré, des exemples few-shot, des balises, une demande de raisonnement avant la réponse et une sortie structurée, comme au chapitre 116, résolvent une grande partie des besoins de format, de ton et de règles métier. Les modèles récents suivent bien des instructions longues et précises, et les fenêtres de contexte permettent d'inclure des dizaines d'exemples ou un document de référence complet, mis en cache comme au chapitre 115.

Ses limites apparaissent quand le prompt devient énorme et coûteux à chaque appel, quand un comportement subtil ne se décrit pas bien en mots, quand le volume impose un modèle plus petit que celui qui réussit avec un long prompt, ou quand la latence exige de retirer des milliers de tokens d'instructions.

## Le RAG pour les connaissances

Quand le problème est un manque de connaissances, le RAG du chapitre 110 est presque toujours la bonne réponse. Il apporte au modèle les passages pertinents au moment de la question, ce qui garantit des informations à jour, permet de citer les sources, respecte les droits d'accès de chaque utilisateur puisqu'on filtre à la recherche, et permet de supprimer une information en supprimant le document. Aucune de ces propriétés ne s'obtient avec des poids modifiés. Son coût est surtout d'ingénierie : ingestion, découpage, récupération et évaluation demandent un vrai travail, et la qualité dépend de la récupération.

## Le fine-tuning pour le comportement

Le fine-tuning poursuit l'entraînement d'un modèle existant sur un jeu de données propre au besoin. C'est la même opération que le post-entraînement du chapitre 108, à une échelle bien plus petite : quelques centaines à quelques milliers d'exemples plutôt que des millions. Le modèle obtenu intègre dans ses poids un comportement que l'on aurait autrement dû décrire à chaque appel.

Ses usages légitimes sont précis. Il fixe un format ou un style difficile à obtenir par instructions, comme des comptes rendus médicaux selon une structure maison ou un ton de marque constant. Il enseigne un raisonnement propre au domaine, par exemple classer des documents selon une nomenclature interne subtile. Il améliore l'usage d'outils spécifiques. Et surtout, il permet de **remplacer un grand modèle par un petit** : un petit modèle affiné sur une tâche étroite peut égaler un grand modèle généraliste sur cette tâche, pour une fraction du coût et de la latence.

## Ce que le fine-tuning n'apporte pas

Le fine-tuning apprend mal les faits. Le modèle retient des tendances de forme bien plus facilement que des informations précises, et un fait vu quelques fois dans un jeu d'entraînement sera restitué de façon approximative, voire mélangé à d'autres : on obtient une source supplémentaire d'hallucinations plutôt qu'une base de connaissances. Ces faits sont en outre figés à la date de l'entraînement, impossibles à citer, impossibles à retirer sans réentraîner, et accessibles à tous les utilisateurs du modèle, sans contrôle d'accès. Pour des connaissances, le RAG l'emporte presque toujours ; on peut en revanche affiner un modèle pour qu'il **utilise mieux** les passages récupérés.

## Le fine-tuning supervisé en pratique

La forme la plus courante est le fine-tuning supervisé : on fournit des paires d'entrée et de sortie idéale, souvent sous forme de conversations, une par ligne dans un fichier JSON Lines. L'exemple suivant est présenté sur plusieurs lignes pour la lisibilité.

```json
{"messages": [
  {"role": "system",
   "content": "Classe le ticket selon la nomenclature."},
  {"role": "user",
   "content": "Ma facture de mars est en double."},
  {"role": "assistant",
   "content": "{\"categorie\": \"FACT-DOUBLON\"}"}
]}
```

La qualité des exemples compte bien plus que leur nombre : quelques centaines d'exemples justes, variés et cohérents valent mieux que des milliers d'exemples bruités, car le modèle reproduit fidèlement les défauts qu'on lui montre. Les exemples couvrent les cas difficiles et les cas limites, pas seulement les cas faciles. On réserve un jeu de validation, jamais vu à l'entraînement, et l'on compare le modèle affiné au modèle de base avec un bon prompt sur le jeu d'évaluation du chapitre 112 : un fine-tuning qui ne bat pas un prompt bien écrit n'a pas lieu d'être. Les fournisseurs de modèles hébergés proposent ce service par API, sur certains de leurs modèles ; pour les modèles open-weights du chapitre 122, on l'exécute soi-même.

## LoRA et les adaptateurs

Affiner tous les poids d'un modèle de plusieurs milliards de paramètres demande énormément de mémoire : il faut stocker les poids, leurs gradients et l'état de l'optimiseur, soit plusieurs fois la taille du modèle. **LoRA**, pour adaptation de rang faible, contourne le problème. On gèle les poids d'origine et l'on ajoute, à côté de certaines matrices, deux petites matrices dont le produit représente la modification apprise. Pour une matrice de 4 096 sur 4 096, soit environ 16,8 millions de paramètres, une adaptation de rang 8 n'en entraîne que 2 × 4 096 × 8, soit environ 65 000, moins de 0,5 %.

```javascript
sortie = W·x + B·(A·x)
         │       └── A : 8 × 4096, B : 4096 × 8 (entraînés)
         └── W : 4096 × 4096, gelé
```

Les conséquences pratiques sont importantes. L'entraînement tient sur un seul processeur graphique pour des modèles de taille moyenne. L'adaptateur obtenu pèse quelques dizaines de mégaoctets au lieu de plusieurs gigaoctets. Un même modèle de base peut servir plusieurs adaptateurs, un par client ou par tâche, chargés à la demande. La qualité est généralement proche d'un fine-tuning complet pour les tâches d'adaptation de comportement. QLoRA combine LoRA avec un modèle de base quantifié, la technique du chapitre 122, pour réduire encore la mémoire nécessaire.

## Préférences et renforcement

Le fine-tuning supervisé montre la bonne réponse. Il existe des cas où l'on sait plus facilement comparer que rédiger : entre deux réponses, laquelle est meilleure. L'**optimisation directe des préférences** entraîne le modèle sur des paires de réponses préférée et rejetée, sans le modèle de récompense séparé du RLHF présenté au chapitre 108. Elle sert à affiner le ton, la concision ou le refus de certains sujets.

Le **fine-tuning par renforcement** va plus loin : le modèle produit des réponses, un évaluateur les note, souvent du code qui vérifie un résultat, et l'entraînement renforce ce qui obtient de bonnes notes. Il convient aux tâches dont le résultat est vérifiable, comme un calcul, une requête SQL qui doit renvoyer les bonnes lignes ou un classement dont la vérité est connue. Ces méthodes demandent plus de compétence et de calcul ; elles se justifient quand le fine-tuning supervisé plafonne.

## La distillation

La **distillation** transfère le comportement d'un grand modèle, l'enseignant, vers un petit modèle, l'élève. On fait produire par l'enseignant des réponses de qualité sur un grand nombre d'entrées représentatives, éventuellement filtrées par un évaluateur, puis l'on affine l'élève sur ces données synthétiques. L'élève apprend à imiter l'enseignant sur la tâche visée, pour une fraction du coût d'inférence. C'est la voie classique pour passer d'un prototype construit avec un grand modèle coûteux à une production à fort volume. Il faut vérifier les conditions d'utilisation du fournisseur de l'enseignant, dont certaines interdisent d'entraîner des modèles concurrents avec ses sorties, et évaluer l'élève sur des données réelles, car il hérite aussi des erreurs de l'enseignant.

## Les coûts comparés

Chaque approche déplace le coût à un endroit différent.

```javascript
              mise en place     coût par appel    évolution
prompting     heures            tokens du prompt  immédiate
RAG           jours à semaines  récupération +    réindexer
                                passages
fine-tuning   semaines          modèle plus petit réentraîner,
                                et prompt court   réévaluer
```

Le prompting coûte à chaque appel, proportionnellement à sa longueur, ce que le cache atténue. Le RAG coûte une infrastructure et des tokens de passages. Le fine-tuning coûte surtout en préparation des données, en entraînement, en évaluation et en maintenance : chaque nouveau modèle de base publié par le fournisseur oblige à refaire le travail, et le retrait d'un modèle affiné, évoqué au chapitre 123, peut obliger à migrer. Il peut en revanche réduire fortement le coût par appel, grâce à un modèle plus petit et un prompt plus court, ce qui compte au-delà d'un certain volume, selon le calcul de coût unitaire des chapitres 95 et 114.

## Un ordre de décision

Une démarche raisonnable suit un ordre. On commence par le meilleur modèle disponible avec un bon prompt, et l'on construit un jeu d'évaluation. Si le problème est un manque de connaissances, on ajoute un RAG. Si le problème est un comportement que le prompt n'obtient pas de façon fiable, on enrichit les exemples, on structure la sortie, on découpe en workflow comme au chapitre 119. Si le système fonctionne mais coûte trop cher ou répond trop lentement à fort volume, on envisage la distillation vers un petit modèle affiné. Le fine-tuning arrive donc en dernier, quand les données d'évaluation montrent que les autres leviers plafonnent ou qu'il apporte un gain économique mesuré.

## Combiner les approches

Les trois approches ne s'excluent pas. Un système mature combine souvent un modèle affiné pour le format et le raisonnement du domaine, un RAG pour les connaissances à jour, et un prompt court pour les consignes qui changent. On peut affiner un modèle pour qu'il cite les passages récupérés et dise « je ne sais pas » quand ils ne suffisent pas. Chaque couche se mesure séparément avec ses propres évaluations, comme au chapitre 112, pour savoir laquelle améliorer.

## Les risques du fine-tuning

Le fine-tuning introduit des risques propres. L'**oubli catastrophique** dégrade des capacités générales que l'on ne mesurait pas, parce que l'entraînement les a écrasées. Un fine-tuning peut aussi affaiblir les protections de sécurité apprises au post-entraînement, même avec des données anodines ; on réexécute donc les tests de sécurité du chapitre 113 sur le modèle affiné. Les données d'entraînement peuvent contenir des informations personnelles que le modèle restituera à n'importe quel utilisateur, d'où un nettoyage préalable. Enfin, l'empoisonnement des données du chapitre 113 devient un risque direct : quelques exemples malveillants dans le jeu d'entraînement suffisent à implanter un comportement caché, ce qui impose de contrôler la provenance de chaque exemple.

## Pièges courants

Le premier piège est d'affiner un modèle pour lui apprendre des faits. Le deuxième est de se lancer dans le fine-tuning sans avoir essayé un bon prompt, ni construit de jeu d'évaluation. Le troisième est un jeu d'entraînement bruité ou limité aux cas faciles. Le quatrième est de ne pas comparer au modèle de base, ou d'évaluer sur des exemples vus à l'entraînement. Le cinquième est d'oublier le coût de maintenance à chaque nouveau modèle de base. Le sixième est de négliger les régressions de capacités générales et de sécurité. Le dernier est de distiller sans vérifier les conditions d'utilisation de l'enseignant.

## Côté frontend

Le choix entre ces approches se voit peu dans l'interface, mais il influence ce qu'elle doit montrer. Un système fondé sur un RAG peut afficher ses sources, ce qu'un modèle affiné seul ne peut pas faire ; c'est un argument de confiance pour l'utilisateur. Les retours des utilisateurs, pouce levé ou baissé, corrections, réponse choisie entre deux propositions, sont la matière première des jeux d'évaluation et des données de préférence : l'interface doit les collecter proprement, reliés à la trace de la réponse, comme au chapitre 112, et avec le consentement nécessaire pour les réutiliser.

Côté développement, la même logique s'applique aux outils de génération de code : on améliore d'abord les instructions et les exemples fournis, avant d'envisager un modèle spécialisé.

<aside class="key-takeaways">

Adapter un modèle répond à deux besoins distincts : des connaissances qui lui manquent, ou un comportement qu'il n'adopte pas. Le prompting agit vite et sans coût fixe sur le comportement ; c'est toujours le premier levier. Le RAG apporte des connaissances à jour, citables, filtrées par utilisateur et supprimables. Le fine-tuning modifie les poids : il fixe un format, un style ou un raisonnement de domaine et permet de remplacer un grand modèle par un petit, mais il apprend mal les faits. Le fine-tuning supervisé repose sur quelques centaines d'exemples de qualité et une comparaison honnête avec un bon prompt ; LoRA n'entraîne que de petites matrices à côté de poids gelés, ce qui réduit mémoire et taille et permet plusieurs adaptateurs. L'optimisation des préférences et le renforcement servent quand comparer ou vérifier est plus facile que rédiger, et la distillation transfère le comportement d'un grand modèle vers un petit. On procède dans l'ordre prompt, RAG, workflow, puis fine-tuning, on combine les approches, et l'on surveille oubli catastrophique, sécurité, données personnelles et provenance des exemples.

</aside>
