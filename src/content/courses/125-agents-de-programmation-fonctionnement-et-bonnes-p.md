---
number: 125
title: "Agents de programmation : fonctionnement et bonnes pratiques"
goal: "Outils de fichiers et de shell, fichier d'instructions du dépôt, permissions, bac à sable, sous-agents : comprendre un agent de programmation pour mieux travailler avec lui."
part: "XIII"
---

Les agents de programmation sont l'application la plus aboutie de tout ce que la partie consacrée à l'IA et aux LLM a présenté. Un agent de programmation en ligne de commande lit un dépôt, cherche dans le code, modifie des fichiers, lance les tests et itère jusqu'à ce que la tâche soit terminée. Il n'y a pourtant rien de magique : c'est la boucle agentique du chapitre 117, un jeu d'outils bien conçus, un prompt système complété par un fichier d'instructions du dépôt, une gestion soigneuse du contexte, des permissions et un bac à sable. Ce chapitre décrit ce fonctionnement pour mieux travailler avec ces outils, puis dresse le bilan de la partie.

## Un agent dans le terminal

Un agent de programmation se compose de deux parties. Le modèle décide de l'action suivante. Le **harnais**, c'est-à-dire le programme qui tourne sur la machine du développeur, déclare les outils, exécute les appels que le modèle demande, applique les permissions, gère le contexte et affiche le déroulement. À chaque tour, le harnais envoie au modèle le prompt système, les instructions du dépôt, l'historique et les résultats d'outils ; le modèle répond par du texte ou par des appels d'outils ; le harnais les exécute et recommence, jusqu'à une réponse sans appel d'outil, exactement comme la boucle codée au chapitre 117.

```javascript
demande : « corrige le test de calcul de TVA qui échoue »
tour 1  rechercher « tva » dans src et tests      → 4 fichiers
tour 2  lire tests/tva.test.ts, src/tva.ts         → contenu
tour 3  exécuter « npm test -- tva »               → 1 échec
tour 4  modifier src/tva.ts (remplacement exact)   → ok
tour 5  exécuter « npm test -- tva »               → succès
tour 6  réponse : cause, correctif, tests passés
```

La qualité d'un agent dépend donc autant du harnais que du modèle : les mêmes modèles donnent des résultats très différents selon les outils proposés, leurs descriptions, leurs messages d'erreur et la façon dont le contexte est géré.

## Les outils d'un agent de programmation

Le jeu d'outils est réduit et générique. Des outils de **lecture** de fichiers, avec plages de lignes pour les gros fichiers. Des outils de **recherche** : recherche de fichiers par motif de nom, recherche de texte par expression régulière dans tout le dépôt. Des outils d'**édition**, le plus souvent par remplacement exact : le modèle fournit un extrait existant, qui doit être unique dans le fichier, et son remplacement. Ce choix évite de réécrire des fichiers entiers, ce qui coûterait des tokens de sortie et risquerait d'altérer des parties non concernées, et il échoue proprement si l'extrait ne correspond pas, ce qui oblige le modèle à relire le fichier plutôt qu'à écrire à l'aveugle. Un outil d'**écriture** crée les nouveaux fichiers. Un outil **shell** exécute des commandes : tests, compilation, linter, Git. S'y ajoutent souvent la recherche et la lecture web, une liste de tâches et le lancement de sous-agents.

Le shell est à la fois l'outil le plus puissant et le plus dangereux : il donne accès à tout ce que l'utilisateur peut faire, y compris supprimer des fichiers, pousser du code ou lire des secrets. C'est lui que les permissions et le bac à sable encadrent en priorité.

## Explorer plutôt que tout charger

Un dépôt de taille moyenne contient des millions de tokens : impossible de tout placer dans la fenêtre de contexte, et contre-productif à cause de la dégradation des longs contextes (chapitre 115). Les agents de programmation appliquent donc la récupération juste à temps du chapitre 115 : ils explorent le code comme un développeur, en listant l'arborescence, en cherchant un nom de fonction, en ouvrant les fichiers pertinents, en suivant les imports. Beaucoup se passent même d'index vectoriel : la recherche textuelle exacte, guidée par un modèle qui sait quoi chercher, suffit sur du code où les identifiants sont précis, et elle est toujours à jour. Cette exploration consomme des tours et des tokens, d'où l'intérêt des instructions du dépôt, qui indiquent d'emblée où se trouve quoi, et des sous-agents, qui explorent sans encombrer le contexte principal.

## Le fichier d'instructions du dépôt

Le fichier d'instructions placé à la racine du dépôt est lu au début de chaque conversation et ajouté au contexte, comme un complément du prompt système du chapitre 116. Il donne à l'agent ce qu'un nouveau développeur apprendrait lors de son arrivée : les commandes pour installer, compiler, tester et vérifier le style, l'organisation du dépôt, les conventions, les pièges connus et ce qu'il ne faut jamais faire.

```javascript
# Projet : application de facturation (monorepo)

## Commandes
- Installer : npm ci
- Tests d'un paquet : npm test -w paquets/factures
- Vérification complète : npm run verifier

## Conventions
- TypeScript strict, pas de any.
- Composants React dans src/composants, un par fichier.
- Requêtes serveur via TanStack Query uniquement.

## À ne pas faire
- Ne jamais modifier les migrations déjà appliquées.
- Ne pas ajouter de dépendance sans le signaler.
```

Les règles du chapitre 116 s'appliquent : être précis et concret, expliquer le pourquoi d'une règle inhabituelle, rester court car chaque ligne est payée à chaque appel et dilue l'attention. Le fichier est versionné avec le code et relu comme lui. Les agents combinent souvent plusieurs niveaux : préférences personnelles de l'utilisateur, instructions du dépôt, instructions propres à un sous-dossier chargées quand l'agent y travaille. Un fichier d'instructions est aussi une surface d'attaque : dans un dépôt tiers, il peut contenir des consignes malveillantes, ce que le chapitre 113 appelle une injection indirecte.

## La boucle de travail

Les bons résultats suivent un cycle en quatre temps : explorer, planifier, coder, vérifier. L'exploration construit la compréhension du code concerné. La planification, explicite pour les tâches non triviales, produit un plan que l'utilisateur peut valider, comme au chapitre 119 ; beaucoup d'agents proposent un mode où ils ne peuvent que lire et proposer un plan, sans rien modifier. L'agent tient ensuite une liste de tâches qu'il coche, ce qui structure le travail sur plusieurs dizaines de tours et le rend visible. Enfin, la vérification est ce qui distingue un agent utile d'un générateur de code : compilateur, vérificateur de types, linter et tests fournissent une rétroaction objective que le modèle lit et corrige. Plus cette rétroaction est rapide et fiable, meilleur est l'agent ; un dépôt sans tests prive l'agent de son meilleur juge.

## Les permissions

Chaque action de l'agent n'a pas le même risque. Lire un fichier est anodin ; modifier un fichier est réversible avec Git ; exécuter une commande arbitraire, pousser une branche ou appeler une API externe peut avoir des conséquences durables. Les agents de programmation proposent donc un système de **permissions** à plusieurs niveaux : actions autorisées sans confirmation, actions soumises à confirmation, actions interdites, souvent exprimées par outil et par motif de commande. Le format suivant est illustratif, chaque outil ayant le sien.

```json
{
  "permissions": {
    "autoriser": ["lire:**", "shell:npm test*", "shell:git diff"],
    "demander": ["modifier:**", "shell:git push*"],
    "interdire": ["lire:.env*", "shell:rm -rf*", "web:*"]
  }
}
```

S'y ajoutent des modes globaux : tout confirmer, accepter automatiquement les modifications de fichiers, planification seule. C'est le moindre privilège du chapitre 94 appliqué à un agent, combiné à la confirmation humaine du chapitre 113. Le piège est la fatigue de confirmation : à force de valider des dizaines de demandes anodines, l'utilisateur finit par valider sans lire. Mieux vaut autoriser largement ce qui est sans danger, comme la lecture et les tests, et réserver la confirmation aux actions réellement sensibles.

## Le bac à sable

Les permissions reposent sur des motifs de commandes, que l'agent peut contourner involontairement, par exemple avec un script qui fait ce qu'une commande interdite aurait fait. Le **bac à sable d'un agent de programmation** ajoute une barrière au niveau du système : l'agent et ses commandes s'exécutent avec un accès en écriture limité au dossier du projet, un accès réseau restreint à une liste de domaines autorisés, et sans accès aux secrets de l'utilisateur. Selon les outils, cela s'appuie sur les mécanismes d'isolation du système d'exploitation ou sur un conteneur (chapitre 82), voire sur une machine virtuelle distante jetable.

Le bac à sable répond directement à la triade dangereuse du chapitre 113. Un agent de programmation lit du contenu non fiable en permanence : dépendances, tickets, pages de documentation, fichiers d'un dépôt tiers. Il a accès à des données privées, le code et parfois des secrets. Et le shell lui donne un moyen de communiquer vers l'extérieur. Couper le réseau, ou le limiter aux registres de paquets, supprime la troisième branche et rend une injection beaucoup moins dangereuse. C'est ce qui permet, dans un bac à sable, de laisser l'agent travailler longtemps sans confirmation.

## Les sous-agents

Le chapitre 115 a présenté les sous-agents comme un moyen de protéger le contexte, et le chapitre 119 leur place dans une architecture d'orchestrateur. Les agents de programmation les utilisent abondamment. L'agent principal confie une mission bien délimitée, comme trouver tous les appels à une fonction dépréciée ou analyser comment un module gère les erreurs, à un sous-agent qui dispose de son propre contexte, explore en lisant des dizaines de fichiers, et ne renvoie qu'un résumé. Plusieurs sous-agents peuvent travailler en parallèle sur des parties indépendantes. Certains outils permettent de définir des sous-agents spécialisés, avec leur propre prompt, leurs propres outils et parfois un modèle plus petit, par exemple un relecteur de code ou un rédacteur de tests. Le coût est multiplié et une partie de l'information se perd dans le résumé : on réserve les sous-agents à l'exploration large et aux tâches réellement parallèles.

## Gérer le contexte d'une longue tâche

Une tâche de plusieurs heures dépasse la fenêtre de contexte. Les agents appliquent les techniques du chapitre 115 : compaction automatique de l'historique quand la fenêtre se remplit, en conservant décisions, fichiers modifiés et travail restant ; résultats d'outils volumineux tronqués ou résumés ; notes externes écrites dans des fichiers de progression que l'agent relit. Du côté de l'utilisateur, les bonnes pratiques en découlent : une conversation par tâche, une nouvelle conversation quand le sujet change plutôt qu'un historique qui accumule des informations obsolètes, et des tâches découpées en étapes vérifiables. Pour un travail long, demander à l'agent de tenir une note d'avancement et une liste de tâches dans le dépôt permet de reprendre dans une conversation neuve sans tout réexpliquer.

## La mémoire d'une conversation à l'autre

Le modèle ne se souvient de rien entre deux conversations, comme l'a rappelé le chapitre 120. Ce qui en tient lieu chez un agent de programmation est volontairement simple et visible : le fichier d'instructions du dépôt, enrichi au fil du temps des leçons apprises, éventuellement un fichier de préférences personnelles, et les notes de progression. Certains agents proposent d'ajouter une règle à ces fichiers quand l'utilisateur corrige un comportement. Cette mémoire en texte clair, versionnée et relue, évite la plupart des pièges de la mémoire implicite : on voit exactement ce que l'agent sait, et on peut le corriger.

## Étendre l'agent

Trois mécanismes étendent un agent de programmation. Les **serveurs MCP** des chapitres 111 et 118 lui donnent accès à d'autres systèmes : gestionnaire de tickets, base de données de développement, documentation interne, navigateur piloté pour tester une interface. Les **commandes personnalisées** et les compétences empaquettent des instructions réutilisables, comme une procédure de revue de code ou de préparation d'une version. Les **crochets** sont des scripts que le harnais exécute à des moments précis, avant ou après un appel d'outil, à la fin d'une tâche : formater automatiquement chaque fichier modifié, lancer le linter, bloquer l'écriture dans certains dossiers, notifier l'utilisateur. Contrairement aux instructions, que le modèle peut oublier, un crochet s'exécute toujours, ce qui en fait l'outil des règles non négociables.

```bash
#!/bin/sh
# crochet après modification : formater le fichier modifié
fichier="$1"
case "$fichier" in
  *.ts|*.tsx) npx prettier --write "$fichier" ;;
esac
```

Chaque extension élargit la surface d'attaque : un serveur MCP non vérifié ou une compétence téléchargée relèvent de la sécurité de la chaîne d'approvisionnement du chapitre 35.

## Mode non interactif et intégration continue

Les agents de programmation peuvent aussi tourner sans interface, lancés par un script avec une consigne et un ensemble d'outils autorisés. Dans un pipeline d'intégration continue (chapitre 86), ils relisent une demande de fusion, corrigent un échec de lint, mettent à jour une documentation ou traitent un ticket simple et ouvrent une demande de fusion. Les règles sont plus strictes qu'en local : permissions réduites au minimum, jeton aux droits limités au dépôt, bac à sable sans réseau sortant, plafonds de tours et de coût (chapitres 117 et 123), traces conservées (chapitre 124), et jamais de fusion sans relecture humaine. Une demande de fusion ouverte par un contributeur externe est un contenu non fiable : un agent qui la relit avec des droits d'écriture est une cible d'injection.

## Bien travailler avec un agent

Quelques habitudes font une grande différence. Donner une demande précise avec le contexte utile, les fichiers concernés et un critère de réussite vérifiable, idéalement un test. Pour une tâche complexe, demander d'abord une exploration et un plan, les relire, puis lancer l'implémentation. Avancer par petits incréments, chacun vérifié et validé dans Git (chapitre 89), pour pouvoir revenir en arrière facilement. Relire le diff comme on relirait celui d'un collègue, en vérifiant particulièrement les tests modifiés, car un agent peut « corriger » un test plutôt que le code. Interrompre tôt quand l'agent part dans une mauvaise direction plutôt que de le laisser s'enfoncer. Et consigner dans le fichier d'instructions toute correction qui revient.

## Pièges courants

Le premier piège est d'accepter un diff sans le lire, en particulier les modifications de tests ou de configuration. Le deuxième est un fichier d'instructions trop long, vague ou obsolète. Le troisième est de travailler dans un dépôt sans tests ni vérification de types, où l'agent n'a aucun retour objectif. Le quatrième est de tout autoriser sans bac à sable, ou au contraire de tout confirmer jusqu'à la fatigue. Le cinquième est de garder une seule conversation interminable pour plusieurs sujets. Le sixième est de confier une tâche vague et immense en une seule demande. Le septième est d'ouvrir un dépôt non fiable avec des permissions larges et le réseau ouvert. Le dernier est d'installer des serveurs MCP ou des extensions sans en vérifier la provenance.

## Côté frontend

Le développement frontend se prête bien aux agents, à condition de leur donner des moyens de vérification adaptés. Les tests de composants et les tests de bout en bout fournissent la rétroaction ; un navigateur piloté via un serveur MCP permet à l'agent d'ouvrir la page, de cliquer, de lire la console et de prendre une capture d'écran pour comparer avec la maquette. Le fichier d'instructions précise les conventions qui ne se devinent pas : bibliothèque de composants du design system, gestion de l'état serveur, organisation des traductions, règles d'accessibilité. Les points faibles restent la fidélité visuelle fine et les interactions complexes, que seul un regard humain valide vraiment.

## Bilan de la partie consacrée à l'IA et aux LLM

Cette partie est partie du fonctionnement d'un LLM (chapitre 108) : tokens, attention, génération autorégressive, post-entraînement et fenêtre de contexte. Elle a présenté les embeddings et la recherche sémantique (chapitre 109), puis le RAG, qui branche un modèle sur des documents (chapitre 110), les outils, les agents et MCP (chapitre 111), l'évaluation de systèmes non déterministes (chapitre 112) et les failles propres à ces systèmes, dont l'injection de prompt (chapitre 113). Elle est ensuite descendue au niveau de l'API : paramètres d'inférence et coût (chapitre 114), context engineering (chapitre 115), prompting pour développeurs (chapitre 116), boucle agentique en code (chapitre 117) et serveurs MCP distants avec OAuth (chapitre 118). Elle a abordé les architectures d'agents (chapitre 119), la mémoire (chapitre 120), le choix entre prompting, RAG et fine-tuning (chapitre 121), l'inférence locale (chapitre 122), la production (chapitre 123) et l'observabilité (chapitre 124), avant ce dernier chapitre qui les assemble. Le fil conducteur est constant : un modèle ne voit que son contexte, il se trompe de façon plausible, et tout système fiable repose sur un contexte choisi, des outils bien conçus, des garde-fous, des évaluations et des traces. Ce sont les mêmes principes d'ingénierie que dans le reste de cet ouvrage, appliqués à un composant probabiliste.

<aside class="key-takeaways">

Un agent de programmation est la boucle agentique du chapitre 117 exécutée par un harnais local, avec un jeu d'outils réduit : lecture, recherche, édition par remplacement exact, écriture, shell. Il explore le dépôt juste à temps plutôt que de tout charger. Le fichier d'instructions du dépôt complète le prompt système avec commandes, conventions et interdits ; il doit rester court, précis et versionné. Le cycle explorer, planifier, coder, vérifier s'appuie sur une liste de tâches et sur la rétroaction des compilateurs, linters et tests. Les permissions appliquent le moindre privilège avec confirmation des actions sensibles, et le bac à sable limite fichiers, réseau et secrets, ce qui casse la triade dangereuse. Sous-agents, compaction et notes protègent le contexte des longues tâches ; serveurs MCP, commandes personnalisées et crochets étendent l'agent. En intégration continue, permissions minimales, plafonds et relecture humaine s'imposent. On travaille avec un agent par demandes précises, petits incréments vérifiés et relecture systématique du diff.

</aside>
