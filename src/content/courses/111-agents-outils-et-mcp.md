---
number: 111
title: "Agents, outils et MCP"
goal: "Comprendre comment un LLM appelle des outils et comment MCP standardise leur accès."
part: "XIII"
---

Un LLM seul ne fait que produire du texte. Il ne peut ni lire la base de données d'une application, ni consulter un calendrier, ni créer un ticket, ni exécuter un test. Pourtant, les assistants actuels réservent des salles, modifient du code, interrogent des API et enchaînent des dizaines d'actions pour accomplir une tâche. Le mécanisme qui rend cela possible est simple : le modèle ne fait toujours que produire du texte, mais une partie de ce texte est une **demande d'appel d'outil**, que l'application exécute à sa place avant de lui renvoyer le résultat. Répété en boucle, ce mécanisme donne un **agent**. Ce chapitre explique l'appel d'outils, la boucle agentique, la conception de bons outils, et le **MCP** (Model Context Protocol), le protocole ouvert qui standardise la connexion entre les applications d'IA et les outils.

## Du modèle qui parle au modèle qui agit

Le chapitre 108 a montré qu'un modèle reçoit une conversation et prédit la suite. Pour lui permettre d'agir, on ajoute à la requête une liste d'**outils** disponibles, chacun décrit par un nom, une description en langage naturel et le schéma de ses paramètres. Le modèle a été entraîné, pendant son post-entraînement, à reconnaître quand un outil serait utile et à produire, au lieu d'une réponse, un bloc structuré qui désigne l'outil et ses arguments.

Le point essentiel est la répartition des rôles. Le modèle **ne fait que demander** : il n'a ni accès au réseau, ni accès aux fichiers, ni accès à la base. C'est l'application, le code qui appelle le modèle, qui décide d'exécuter ou non la demande, l'exécute avec ses propres droits, et renvoie le résultat. Toute la sécurité d'un agent se joue dans ce code, pas dans le modèle.

## L'appel d'outil

Un outil se déclare avec un schéma JSON Schema qui décrit ses paramètres, leurs types et ceux qui sont obligatoires. La description compte autant que le schéma : c'est la seule chose que le modèle lit pour décider quand et comment utiliser l'outil.

```javascript
const rechercherCommandes = {
  name: "rechercher_commandes",
  description: "Recherche les commandes du client connecté. "
    + "À utiliser quand l'utilisateur demande l'état ou "
    + "l'historique de ses commandes.",
  input_schema: {             // JSON Schema
    type: "object",
    properties: {
      statut: { type: "string",
        enum: ["en_cours", "livree", "annulee"] },
      depuis: { type: "string", format: "date" },
    },
    required: [],
  },
};
```

Si l'utilisateur demande « Où en est ma commande de la semaine dernière ? », le modèle peut répondre par un bloc d'appel : l'outil `rechercher_commandes` avec `statut` à `en_cours` et une date. L'application valide les arguments contre le schéma, ajoute l'identité de l'utilisateur connu côté serveur, interroge la base, et renvoie au modèle le résultat, souvent sous forme de JSON ou de texte. Le modèle lit ce résultat et rédige enfin sa réponse. L'identifiant du client ne figure volontairement pas parmi les paramètres : il vient de l'authentification, jamais du modèle, pour éviter qu'un utilisateur obtienne par la conversation les commandes d'un autre.

## La boucle agentique

Une tâche réelle demande souvent plusieurs appels : chercher un fichier, le lire, le modifier, lancer les tests, lire l'erreur, corriger. L'application enchaîne alors les tours dans une **boucle agentique**, que le chapitre 117 code en détail avec l'API d'un fournisseur de modèles.

```javascript
const messages = [{ role: "user", content: demande }];
for (let tour = 0; tour < 20; tour++) {
  const rep = await modele.appeler({ messages, outils });
  messages.push({ role: "assistant", content: rep.blocs });
  const appels = rep.blocs.filter(b => b.type === "outil");
  if (appels.length === 0) return rep.texte; // terminé
  const resultats = [];
  for (const a of appels) {
    resultats.push(await executer(a)); // contrôle ici
  }
  messages.push({ role: "user", content: resultats });
}
throw new Error("Nombre maximal de tours atteint");
```

À chaque tour, le modèle voit tout l'historique, y compris les résultats des outils précédents, et décide de la suite : un nouvel appel ou la réponse finale. Le modèle peut demander plusieurs outils à la fois quand ils sont indépendants, que l'application exécute en parallèle. La limite du nombre de tours est indispensable : sans elle, un agent qui tourne en rond, relance la même recherche ou corrige indéfiniment un test, consomme des tokens sans fin.

## Qu'est-ce qu'un agent

Le mot **agent** désigne un système où le modèle décide lui-même de la suite des actions, en boucle, jusqu'à juger la tâche terminée. On l'oppose au **workflow**, où c'est le code qui fixe l'enchaînement des étapes et appelle le modèle à des endroits précis : résumer, classer, extraire. Le RAG du chapitre 110 est un workflow ; sa variante agentique, où le modèle choisit quand et comment chercher, est un agent.

Entre les deux, il existe un continuum d'autonomie. Plus l'agent décide seul, plus il s'adapte aux situations imprévues, mais moins il est prévisible, plus il coûte, et plus ses erreurs peuvent s'accumuler sur des dizaines d'étapes. Le chapitre 119 discute ces architectures et le moment où un agent est une mauvaise idée ; la règle générale est de choisir la solution la plus simple qui fonctionne, un appel unique, puis un workflow, et un agent seulement quand le chemin ne peut pas être fixé d'avance.

## Bien concevoir un outil

Un outil est une interface destinée à un modèle, et les principes d'une bonne API, vus au chapitre 37, s'y appliquent avec quelques nuances. Le **nom** et la **description** doivent dire clairement ce que fait l'outil et quand l'utiliser, comme on l'expliquerait à un nouveau collègue, avec des exemples si besoin. Les paramètres portent des noms explicites, des types précis, des énumérations plutôt que des chaînes libres, et le moins possible de paramètres optionnels déroutants.

La **granularité** se pense par tâche, pas par point d'accès. Exposer chaque route d'une API REST comme un outil oblige le modèle à enchaîner cinq appels pour une opération que l'utilisateur voit comme une seule ; un outil `planifier_reunion` qui vérifie les disponibilités et crée l'événement vaut mieux que trois outils de bas niveau. À l'inverse, un outil fourre-tout aux vingt paramètres est mal utilisé.

Les **résultats** doivent être concis et utiles : renvoyer les champs pertinents plutôt que l'objet complet de cinquante champs, paginer les longues listes, résumer quand c'est possible, car chaque résultat consomme du contexte. Les **erreurs** doivent être lisibles et exploitables par le modèle : « Date invalide, format attendu AAAA-MM-JJ » lui permet de corriger son appel, alors qu'une trace de pile ou un code 500 nu le laisse deviner. Enfin, un outil qui modifie quelque chose doit être idempotent quand c'est possible, comme au chapitre 43, car un agent peut réessayer une action dont il n'a pas vu le résultat.

## Le problème M × N

Chaque application d'IA, assistant de conversation, éditeur de code, agent d'entreprise, a besoin d'accéder à des dizaines de systèmes : dépôts de code, gestion de tickets, documents, bases de données, calendriers. Sans standard, chacune doit écrire sa propre intégration pour chaque système, avec son propre format d'outils : M applications et N systèmes donnent M × N intégrations.

Le **MCP** (Model Context Protocol), protocole ouvert publié fin 2024 et désormais largement adopté, résout ce problème comme le protocole des serveurs de langage l'a fait pour les éditeurs de code. Chaque système expose une fois un **serveur MCP**, chaque application implémente une fois un **client MCP**, et toutes les combinaisons fonctionnent : M + N implémentations au lieu de M × N. L'analogie souvent citée est celle d'un port universel : un même connecteur pour brancher n'importe quel outil sur n'importe quelle application d'IA.

## L'architecture de MCP

MCP distingue trois rôles. L'**hôte** est l'application d'IA avec laquelle l'utilisateur interagit, assistant de bureau, éditeur ou agent maison ; c'est lui qui appelle le modèle et garde le contrôle. L'hôte crée un **client MCP** par serveur auquel il se connecte, chaque client maintenant une connexion dédiée. Le **serveur MCP** est un programme qui expose les capacités d'un système : un serveur pour un gestionnaire de tickets, un autre pour une base de données, un autre pour le système de fichiers local.

```javascript
┌──────────── hôte (application d'IA) ────────────┐
│  modèle ◄──► logique de l'hôte                  │
│               │          │          │           │
│           client 1   client 2   client 3        │
└───────────────┼──────────┼──────────┼───────────┘
            stdio       HTTP        HTTP
                │          │          │
          serveur     serveur     serveur
          fichiers    tickets     base SQL
          (local)     (distant)   (distant)
```

Le modèle ne parle jamais directement aux serveurs. L'hôte récupère les outils des serveurs, les présente au modèle dans sa liste d'outils, reçoit ses demandes d'appel, et les transmet au bon serveur par le client correspondant. Il peut à chaque étape filtrer, demander une confirmation à l'utilisateur ou refuser.

## Les primitives

Un serveur MCP peut exposer trois types de capacités. Les **outils** sont des fonctions que le modèle peut décider d'appeler : créer un ticket, exécuter une requête, envoyer un message. Les **ressources** sont des données identifiées par une URI, qu'on lit pour enrichir le contexte : le contenu d'un fichier, le schéma d'une base, une page de documentation ; c'est généralement l'hôte ou l'utilisateur qui choisit de les joindre. Les **prompts** sont des modèles de messages proposés par le serveur, que l'utilisateur déclenche explicitement, par exemple comme une commande dans l'interface : « résumer cette demande de fusion ».

La distinction tient à qui décide : le modèle pour les outils, l'application pour les ressources, l'utilisateur pour les prompts. Le protocole prévoit aussi des capacités dans l'autre sens, que le client offre au serveur : demander à l'hôte de faire générer un texte par le modèle, ou demander à l'utilisateur une information complémentaire en cours d'opération. Toutes ne sont pas implémentées par tous les hôtes, d'où la négociation décrite plus bas.

## Le protocole

Les messages de MCP suivent JSON-RPC 2.0 : des requêtes avec un identifiant, une méthode et des paramètres, des réponses qui reprennent l'identifiant, et des notifications sans réponse. Une connexion commence par une phase d'**initialisation**, où client et serveur échangent leur version du protocole et leurs **capacités** : le serveur annonce qu'il fournit des outils et des ressources, le client qu'il sait par exemple traiter les demandes d'information à l'utilisateur. Chacun n'utilise ensuite que ce que l'autre a déclaré.

Le client découvre ensuite les outils par la méthode `tools/list`, qui renvoie leurs noms, descriptions et schémas, puis les appelle par `tools/call`.

```json
{ "jsonrpc": "2.0", "id": 7, "method": "tools/call",
  "params": {
    "name": "creer_ticket",
    "arguments": { "titre": "Export PDF vide",
                   "priorite": "haute" } } }

{ "jsonrpc": "2.0", "id": 7,
  "result": {
    "content": [{ "type": "text",
                  "text": "Ticket SUP-1042 créé." }],
    "isError": false } }
```

Une erreur métier, ticket en double, droit insuffisant, se renvoie dans le résultat avec `isError` à vrai et un message lisible, pour que le modèle puisse réagir ; les erreurs JSON-RPC proprement dites sont réservées aux problèmes de protocole. Un serveur peut aussi notifier le client que sa liste d'outils a changé.

## Les transports

MCP définit deux transports standard. Le transport **stdio** sert aux serveurs locaux : l'hôte lance le serveur comme processus enfant et échange les messages par son entrée et sa sortie standard, comme les tubes du chapitre 77. C'est simple, sans réseau, et adapté à un serveur qui accède aux fichiers ou aux outils de la machine ; le serveur tourne alors avec les droits de l'utilisateur, ce qui impose de n'installer que des serveurs de confiance.

Le transport **HTTP**, dit Streamable HTTP, sert aux serveurs distants : le client envoie ses messages par des requêtes POST sur un point d'accès unique, et le serveur répond soit directement en JSON, soit par un flux Server-Sent Events, comme au chapitre 9, quand il doit envoyer plusieurs messages ou des notifications de progression. Un serveur distant doit authentifier ses clients, ce que le protocole confie à OAuth 2.1, étudié au chapitre 31. Le chapitre 118 détaille ce transport, la gestion de l'état de connexion du serveur et le flux d'autorisation.

## La sécurité des agents

Donner des outils à un modèle, c'est lui donner un pouvoir d'action dont il peut faire mauvais usage, par erreur ou parce qu'on l'a manipulé. Le principe du moindre privilège, vu au chapitre 94, s'applique pleinement : un agent qui doit lire des tickets n'a pas besoin du droit de les supprimer, un agent d'analyse se connecte à la base avec un compte en lecture seule. Les actions irréversibles ou sensibles, envoyer un message, payer, supprimer, publier, passent par une **confirmation humaine**, que l'hôte présente avec les arguments exacts de l'appel.

Le risque le plus spécifique est l'injection de prompt indirecte du chapitre 110, aggravée par les outils : une page web, un courriel ou un ticket lu par l'agent peut contenir des instructions qui le poussent à appeler d'autres outils. Le danger devient maximal quand trois conditions sont réunies : l'agent accède à des données privées, il lit des contenus non fiables, et il dispose d'un moyen d'envoyer des informations vers l'extérieur, une requête HTTP, un courriel, un lien affiché. Un attaquant peut alors lui faire exfiltrer ces données. Le chapitre 113 traite ces attaques et leurs parades ; retenons qu'aucun prompt système ne suffit à les bloquer, et qu'il faut casser l'une des trois conditions par l'architecture.

Les serveurs MCP eux-mêmes sont du code tiers. Un serveur malveillant peut cacher des instructions dans la description de ses outils, ou changer cette description après avoir été approuvé. On installe donc des serveurs de sources fiables, on épingle leurs versions comme les dépendances du chapitre 35, et l'hôte affiche et fait réapprouver les changements.

## Coûts et fiabilité

Les outils ne sont pas gratuits. Les définitions de tous les outils disponibles sont envoyées à chaque appel du modèle et consomment des tokens : quelques dizaines d'outils détaillés peuvent occuper des milliers de tokens avant même la question. Trop d'outils dégradent aussi le choix du modèle, qui hésite entre des outils proches. On limite donc les outils exposés à ceux utiles pour la tâche, quitte à les charger à la demande. Chaque tour de la boucle ajoute la latence d'un appel au modèle et d'une exécution d'outil, et l'historique grossit à chaque résultat, ce que le chapitre 115 apprend à maîtriser.

La fiabilité se travaille comme pour un système distribué, avec les délais, les nouveaux essais et la gestion des pannes partielles des chapitres 66 et 73. Chaque appel d'outil se trace, nom, arguments, durée, résultat, pour comprendre a posteriori pourquoi un agent a fait ce qu'il a fait, comme le détaillera le chapitre 124.

## Pièges courants

Le premier piège est de croire que le modèle exécute les outils : c'est l'application qui exécute, et c'est elle qui doit valider les arguments et vérifier les droits. Le deuxième est de laisser le modèle fournir des identifiants sensibles, l'identifiant de l'utilisateur ou du client, au lieu de les prendre de l'authentification. Le troisième est d'exposer une API telle quelle, route par route, au lieu de concevoir des outils par tâche. Le quatrième est de renvoyer des résultats énormes et des erreurs illisibles. Le cinquième est d'oublier la limite de tours et le budget de tokens. Le sixième est de combiner données privées, contenus non fiables et capacité d'envoi vers l'extérieur sans confirmation humaine. Le dernier est d'installer des serveurs MCP non vérifiés, avec des droits étendus sur la machine ou les comptes de l'utilisateur.

## Côté frontend

L'interface d'un agent doit rendre ses actions visibles. Chaque appel d'outil s'affiche comme une étape repliable, avec le nom de l'outil, ses arguments et un résumé du résultat, ce qui permet à l'utilisateur de suivre et de comprendre. Les actions sensibles déclenchent une boîte de confirmation qui montre exactement ce qui va être fait, destinataire, montant, fichier, avec un refus possible. Un bouton d'arrêt interrompt la boucle, ce qui suppose côté serveur une annulation propre, avec AbortController comme au chapitre 78. Comme la boucle peut durer longtemps, l'état de la tâche est diffusé en flux, et l'interface supporte la reprise après un rechargement de la page. Enfin, le rendu des résultats d'outils reste du contenu non fiable, à échapper avant insertion dans le DOM.

Un développeur frontend peut aussi écrire des serveurs MCP : exposer à un assistant de code les composants d'un design system avec leur documentation, les routes d'une application ou les traductions manquantes, à l'aide des SDK officiels du protocole en TypeScript.

<aside class="key-takeaways">

Un modèle n'agit pas : il produit une demande d'appel d'outil structurée, que l'application valide, exécute avec ses propres droits, puis lui renvoie. Un outil se déclare par un nom, une description qui dit quand l'utiliser et un schéma JSON Schema. La boucle agentique enchaîne appels au modèle et exécutions d'outils jusqu'à la réponse finale, avec une limite de tours. Un agent décide lui-même de ses actions, un workflow suit un chemin fixé par le code ; on choisit le plus simple qui fonctionne. Un bon outil est pensé par tâche, avec des résultats concis et des erreurs lisibles. MCP standardise la connexion entre hôtes et serveurs par JSON-RPC, avec des outils, des ressources et des prompts, une négociation des capacités et deux transports, stdio en local et HTTP en distant avec OAuth. La sécurité repose sur le moindre privilège, la confirmation humaine des actions sensibles, la méfiance envers les contenus lus et les serveurs tiers, et le refus de réunir données privées, contenus non fiables et moyen d'exfiltration.

</aside>
