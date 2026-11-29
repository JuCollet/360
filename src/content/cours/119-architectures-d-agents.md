---
numero: 119
titre: "Architectures d'agents"
objectif: "Workflows vs agents, orchestrateur et sous-agents, planification, quand un agent est une mauvaise idée."
partie: "XIII"
---

Le chapitre 111 a introduit la distinction entre un workflow, où le code fixe la suite des étapes, et un agent, où le modèle décide lui-même de la prochaine action. Le chapitre 115 a présenté les sous-agents comme moyen de protéger la fenêtre de contexte, le chapitre 116 les chaînes de prompts, et le chapitre 117 a construit la boucle agentique en code. Ce chapitre assemble ces briques en architectures : les motifs de workflows les plus utiles, l'agent autonome et sa planification, l'orchestrateur qui délègue à des sous-agents, les systèmes à plusieurs agents, et surtout la question qui devrait précéder toutes les autres : faut-il vraiment un agent ?

## Un spectre plutôt qu'une catégorie

Il n'y a pas deux catégories étanches mais un continuum d'autonomie. À une extrémité, un appel unique au modèle, enrichi par une récupération de documents ou un outil, comme le RAG du chapitre 110. Ensuite, les workflows : plusieurs appels enchaînés selon un plan écrit dans le code. Plus loin, l'agent qui choisit ses outils et le nombre d'étapes, dans une boucle bornée. À l'autre extrémité, plusieurs agents qui se coordonnent et délèguent.

Chaque cran d'autonomie apporte de la souplesse face aux tâches imprévues, et coûte en prévisibilité, en latence, en tokens et en difficulté de test. Le bon niveau est le plus bas qui résout le problème. La plupart des applications qui fonctionnent bien en production sont des workflows, éventuellement avec un petit agent à un endroit précis.

## Le workflow : le code tient la séquence

Dans un workflow, le développeur décide de l'ordre des étapes, des conditions et des sorties. Chaque appel au modèle a un rôle étroit, un prompt spécialisé et souvent une sortie structurée, comme au chapitre 116. Le résultat est prévisible : on connaît à l'avance le nombre d'appels, donc le coût et la latence au pire, et chaque étape se teste et s'évalue isolément avec les méthodes du chapitre 112. Quand une étape échoue, on sait laquelle.

Quelques motifs reviennent constamment. Ils se combinent librement, et chacun est une forme de composition de fonctions comme au chapitre 65, à ceci près que certaines fonctions appellent un modèle.

## Enchaîner des prompts

Le motif le plus simple découpe une tâche en étapes successives, chacune nourrie par la sortie de la précédente : extraire les informations d'un document, puis les vérifier, puis rédiger un résumé, puis le traduire. Entre deux étapes, le code peut insérer une **porte de contrôle** : une vérification programmatique qui arrête la chaîne ou la redirige si la sortie ne convient pas.

```javascript
async function traiterReclamation(texte: string) {
  const faits = await extraire(texte);   // sortie Zod
  if (!faits.numeroCommande) {
    return demanderPrecision("numéro de commande");
  }
  const commande = await chargerCommande(
    faits.numeroCommande);
  const analyse = await analyser(faits, commande);
  if (analyse.montant > 500) {
    return transmettreAUnHumain(analyse);
  }
  return rediger(analyse);
}
```

Chaque appel a une tâche simple, que le modèle réussit mieux qu'une tâche composite décrite dans un seul long prompt. On échange un peu de latence contre une fiabilité nettement meilleure et des points de mesure à chaque étape.

## Router

Le routage confie à un premier appel, souvent un petit modèle rapide, la classification d'une demande, puis l'envoie vers un traitement spécialisé : question de facturation, problème technique, demande de remboursement, hors sujet. Chaque branche a son prompt, ses outils, voire son modèle. Le routage évite le prompt fourre-tout qui tente de tout couvrir et devient fragile à chaque ajout. Il permet aussi d'orienter les questions simples vers un modèle bon marché et les questions difficiles vers un modèle plus capable, ce que le chapitre 123 reprendra. La classification gagne à proposer une catégorie « autre » et un seuil de confiance en dessous duquel on bascule vers un traitement générique ou un humain.

## Paralléliser

Quand une tâche se découpe en parties indépendantes, on les traite en parallèle et l'on agrège les résultats. Le **sectionnement** répartit le travail : analyser chaque chapitre d'un contrat séparément, ou faire vérifier une même réponse par plusieurs critères distincts, chacun dans son appel. Le **vote** exécute plusieurs fois la même tâche et compare : on retient la réponse majoritaire, ou l'on ne déclenche une alerte que si plusieurs exécutions concordent. Le parallélisme réduit la latence par rapport à une chaîne, mais multiplie le coût ; il se borne avec un sémaphore comme les appels d'outils du chapitre 117.

## Évaluer et corriger

Le motif évaluateur et optimiseur fait produire une réponse par un premier appel, la fait critiquer par un second selon des critères explicites, puis renvoie la critique au premier pour qu'il corrige, jusqu'à ce que l'évaluateur soit satisfait ou qu'un nombre maximal d'itérations soit atteint. Il convient quand les critères de qualité sont clairs et qu'une critique améliore réellement le résultat : traduction fidèle, code qui doit passer des tests, texte qui doit respecter une charte. L'évaluateur peut d'ailleurs être du code plutôt qu'un modèle : un compilateur, une suite de tests, un validateur de schéma. C'est alors le motif le plus fiable de tous, car le retour est objectif.

## L'agent : le modèle tient la séquence

Un agent est la boucle du chapitre 117 avec une liberté réelle : le modèle reçoit un objectif et des outils, choisit lui-même quoi appeler, observe le résultat et décide de la suite, jusqu'à estimer la tâche terminée. Cette autonomie se justifie quand le chemin ne peut pas être écrit à l'avance : corriger un bogue dans une base de code inconnue, enquêter sur un incident, mener une recherche dont chaque résultat oriente la suivante. Le nombre d'étapes varie d'une demande à l'autre, et un workflow devrait prévoir trop de branches.

Le prix est connu : coût et latence variables, résultats moins reproductibles, erreurs qui s'accumulent, et tests plus difficiles. Un agent se conçoit donc avec ses garde-fous dès le départ : limite de tours et budget, outils au moindre privilège, confirmation humaine pour les actions sensibles, environnement isolé, traces complètes. Le meilleur investissement reste la qualité des outils et de leurs descriptions, car c'est à travers eux que l'agent perçoit et agit.

## Planifier avant d'agir

Laisser l'agent improviser étape par étape fonctionne pour des tâches courtes. Pour des tâches longues, on obtient de meilleurs résultats en lui demandant d'abord un **plan** explicite : une liste d'étapes, écrite dans le contexte ou dans un outil de liste de tâches, qu'il coche au fur et à mesure et qu'il révise quand un résultat contredit ses hypothèses. Le plan a trois effets. Il oblige le modèle à réfléchir à la tâche entière avant de se lancer. Il sert de mémoire de travail qui survit à la compaction du contexte, comme les notes externes du chapitre 115. Et il rend l'agent observable : l'utilisateur voit où il en est et peut corriger le plan avant l'exécution.

Le motif planifier puis exécuter du chapitre 113 pousse l'idée plus loin pour la sécurité : le plan est figé avant que l'agent ne lise des contenus non fiables, si bien qu'une injection dans un résultat d'outil ne peut plus en changer le cours. Entre les deux, une variante fréquente fait valider le plan par l'utilisateur, puis laisse l'agent l'exécuter avec une autonomie limitée à ce plan.

## Orchestrateur et sous-agents

Dans ce motif, un agent principal, l'**orchestrateur**, décompose la tâche et confie des sous-tâches à des sous-agents. Chaque sous-agent démarre avec un contexte neuf qui ne contient que sa mission, ses outils et ses instructions, travaille de son côté, éventuellement longtemps, puis rend un résultat condensé.

```javascript
                 ┌──────────────────────┐
                 │    Orchestrateur     │
                 │ plan, délégation,    │
                 │ synthèse             │
                 └──────────┬───────────┘
          mission           │          résultat condensé
     ┌──────────────────────┼──────────────────────┐
     ▼                      ▼                      ▼
┌──────────┐          ┌──────────┐           ┌──────────┐
│ Sous-    │          │ Sous-    │           │ Sous-    │
│ agent A  │          │ agent B  │           │ agent C  │
│ contexte │          │ contexte │           │ contexte │
│ propre   │          │ propre   │           │ propre   │
└──────────┘          └──────────┘           └──────────┘
```

Les avantages sont ceux annoncés au chapitre 115. Le contexte de l'orchestrateur reste propre : il ne reçoit pas les centaines de résultats de recherche ou de fichiers lus, seulement une synthèse. Les sous-agents indépendants peuvent travailler en parallèle. Chacun peut recevoir des outils restreints et un modèle adapté, plus petit pour une tâche de lecture.

Les inconvénients sont tout aussi réels. Le coût est multiplié, car chaque sous-agent relit ses instructions, explore et produit ses propres tokens ; les systèmes de recherche à plusieurs agents consomment couramment plusieurs fois plus de tokens qu'un agent seul. L'information se perd dans la synthèse : l'orchestrateur ne sait que ce que le sous-agent a jugé bon de lui rapporter. Et la qualité dépend de la mission rédigée par l'orchestrateur : une consigne vague produit un travail en double, un périmètre mal défini, ou un sous-agent qui s'arrête trop tôt. La mission doit donc préciser l'objectif, le format attendu du résultat, les limites du périmètre et un critère d'arrêt. Le motif convient aux tâches larges et parallélisables, comme une recherche documentaire sur plusieurs pistes ; il convient mal aux tâches où chaque partie dépend étroitement des autres, comme la modification cohérente d'un même module.

## Systèmes multi-agents : ce qui coince

Au-delà de l'orchestrateur, on peut imaginer des agents pairs qui se répartissent des rôles, discutent entre eux et se passent la main. Ces architectures séduisent sur le papier et déçoivent souvent en pratique. Chaque transmission entre agents est une occasion de perdre du contexte ou de mal interpréter une consigne. Les agents peuvent tourner en rond, se contredire ou attendre l'un l'autre. Le débogage devient une enquête de systèmes distribués, avec ses problèmes d'ordre et d'état partagé, dans l'esprit des chapitres 66 et 72.

Surtout, les erreurs se composent. Si chaque étape réussit avec une probabilité de 95 %, une chaîne de vingt étapes dépendantes ne réussit qu'environ une fois sur trois :

```javascript
réussite par étape   10 étapes   20 étapes   50 étapes
95 %                    60 %        36 %         8 %
99 %                    90 %        82 %        61 %
```

Cette arithmétique explique pourquoi les agents réussissent mieux avec des étapes vérifiables, comme du code qui compile et des tests qui passent, et pourquoi un point de contrôle humain ou programmatique au milieu d'une longue tâche vaut mieux que davantage d'autonomie.

## Quand un agent est une mauvaise idée

Un agent est une mauvaise idée quand le chemin est connu : si l'on peut dessiner le diagramme des étapes, un workflow fera la même chose pour moins cher, plus vite et de façon testable. Il l'est aussi quand l'erreur coûte cher et ne se détecte pas : un agent qui modifie des données financières sans vérification possible accumule des fautes silencieuses. Quand la latence doit rester faible et constante, une boucle de durée variable est un mauvais choix. Quand le volume est élevé et la marge faible, le coût par tâche d'un agent ruine le modèle économique. Quand la conformité exige d'expliquer chaque décision, une séquence fixée par le code se justifie mieux qu'une trajectoire générée. Enfin, quand le problème se résout sans modèle du tout, par une règle, une requête SQL ou une expression régulière, aucune architecture d'agent ne fera mieux.

À l'inverse, l'agent se justifie quand la tâche est ouverte, que le nombre d'étapes varie, que les résultats intermédiaires sont vérifiables et que l'on peut confiner les actions dans un environnement où une erreur reste réparable.

## Choisir et faire évoluer

La démarche recommandée est progressive. On commence par un seul appel bien construit, avec un bon prompt et éventuellement une récupération ; on mesure avec un jeu d'évaluation. Si les résultats sont insuffisants, on découpe en workflow et l'on mesure chaque étape. On n'introduit un agent qu'à l'endroit où le chemin ne peut vraiment pas être prédit, et des sous-agents seulement quand le contexte ou le parallélisme l'exigent. Chaque complexité ajoutée doit être justifiée par un gain mesuré, comme une optimisation de performance au chapitre 100. Les cadres d'agents prêts à l'emploi accélèrent le démarrage, mais ajoutent des couches qui cachent les prompts et la boucle ; il est souvent plus simple d'écrire directement les quelques dizaines de lignes du chapitre 117.

## Pièges courants

Le premier piège est de construire un système multi-agents pour une tâche qu'un workflow résolvait. Le deuxième est de donner à un agent des outils trop puissants ou trop nombreux, qui élargissent ses erreurs possibles. Le troisième est une mission de sous-agent vague, sans format de retour ni critère d'arrêt. Le quatrième est d'ignorer la multiplication du coût par les sous-agents et le parallélisme. Le cinquième est une longue chaîne autonome sans aucun point de vérification, où les erreurs se composent. Le sixième est de ne mesurer que le résultat final, sans savoir quelle étape échoue. Le dernier est de choisir l'architecture avant d'avoir un jeu d'évaluation pour comparer les options.

## Côté frontend

L'architecture choisie se voit dans l'interface. Un workflow peut afficher une progression déterministe, avec des étapes nommées et une durée prévisible, comme un formulaire en plusieurs temps. Un agent demande une interface qui montre le plan, l'étape en cours, les outils appelés et les résultats intermédiaires, repliables, et qui permet d'intervenir : corriger le plan, valider une action, arrêter. Avec des sous-agents, on affiche des tâches parallèles, chacune avec son statut, plutôt qu'un flux de texte unique. La machine à états du chapitre 63 reste le bon modèle pour cette interface : en planification, en attente de validation, en exécution, en attente de confirmation, terminé, échoué.

L'interface doit aussi rendre le coût et la durée visibles quand ils sont variables, et proposer une sortie élégante : un agent interrompu doit pouvoir rendre ce qu'il a déjà trouvé plutôt que rien.

<aside class="retenir">

L'autonomie forme un continuum, de l'appel unique au système multi-agents, et le bon niveau est le plus bas qui résout le problème. Dans un workflow, le code tient la séquence : chaînes de prompts avec portes de contrôle, routage vers des traitements spécialisés, parallélisation par sectionnement ou vote, boucle d'évaluation et de correction, de préférence avec un évaluateur objectif. Dans un agent, le modèle tient la séquence ; il se justifie quand le chemin ne peut pas être écrit à l'avance, avec garde-fous, outils de qualité et plan explicite qui structure la tâche et la rend observable. L'orchestrateur délègue à des sous-agents au contexte propre, ce qui protège son contexte et permet le parallélisme, au prix d'un coût multiplié et d'une perte d'information dans les synthèses. Les erreurs se composent sur les longues chaînes, d'où l'intérêt des étapes vérifiables et des points de contrôle. On commence simple, on mesure, et l'on n'ajoute de l'autonomie que lorsqu'un gain mesuré la justifie.

</aside>
