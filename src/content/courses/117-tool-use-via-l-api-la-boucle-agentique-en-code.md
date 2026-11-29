---
number: 117
title: "Tool use via l'API : la boucle agentique en code"
goal: "Déclarer des outils, recevoir un appel, renvoyer le résultat : coder soi-même la boucle que les applications d'IA exécutent en coulisses."
part: "XIII"
---

Le chapitre 111 a posé le principe de l'appel d'outil : le modèle ne fait rien lui-même, il demande qu'une fonction soit exécutée, et c'est l'application qui l'exécute puis lui rend le résultat. Il a aussi esquissé la boucle agentique qui répète ce cycle jusqu'à ce que le modèle réponde sans demander d'outil. Les assistants grand public, les agents de programmation et les intégrations MCP reposent tous sur cette boucle, cachée derrière leur interface. Ce chapitre la construit en code, avec l'API d'un fournisseur de modèles : déclaration des outils, lecture des blocs d'appel, renvoi des résultats, appels parallèles, gestion des erreurs, garde-fous, confirmation humaine et streaming. Les exemples suivent la forme de message la plus répandue ; les noms de champs varient d'un fournisseur à l'autre, mais la mécanique est la même partout.

## Le contrat entre l'application et le modèle

Un échange avec outils suit toujours le même schéma. L'application envoie la conversation et la liste des outils disponibles. Le modèle répond soit par du texte final, soit par une ou plusieurs demandes d'appel. L'application exécute chaque demande, ajoute les résultats à la conversation et rappelle le modèle. Le modèle n'a aucune mémoire entre deux appels, comme le rappelait le chapitre 108 : c'est l'historique renvoyé à chaque tour qui lui permet de savoir qu'il a demandé un outil et ce que cet outil a répondu.

```javascript
Application                         Modèle
    │ messages + outils               │
    ├────────────────────────────────►│
    │      demande : meteo(Lille)     │
    │◄────────────────────────────────┤
 exécute meteo("Lille")               │
    │ messages + appel + résultat     │
    ├────────────────────────────────►│
    │      texte final                │
    │◄────────────────────────────────┤
```

## Déclarer les outils

Chaque outil se déclare par un nom, une description et un schéma d'entrée en JSON Schema. La description est la seule documentation que le modèle lira : elle dit ce que fait l'outil, quand l'utiliser et quand ne pas l'utiliser, ce que signifie chaque paramètre et à quoi ressemble le résultat, selon les principes de conception du chapitre 111.

```javascript
const outils = [{
  name: "chercher_commandes",
  description:
    "Liste les commandes du client connecté. " +
    "Utiliser pour toute question sur une commande " +
    "passée. Renvoie au plus 10 commandes, récentes " +
    "d'abord, avec numéro, date, statut et montant.",
  input_schema: {
    type: "object",
    properties: {
      statut: { type: "string",
        enum: ["en_cours", "livree", "annulee"] },
      depuis: { type: "string", format: "date",
        description: "Date minimale, AAAA-MM-JJ" },
    },
    required: [],
  },
}];
```

Le paramètre de choix d'outil précise le comportement attendu : le modèle décide librement, il doit appeler au moins un outil, il doit appeler un outil précis, ou il ne doit en appeler aucun. Forcer un outil précis sert notamment à obtenir une sortie structurée, comme au chapitre 116. On remarque que l'outil ne prend pas d'identifiant de client : celui-ci vient de l'authentification, jamais d'un argument choisi par le modèle, pour les raisons de sécurité du chapitre 113.

## La réponse du modèle

Quand le modèle décide d'appeler un outil, sa réponse contient un ou plusieurs **blocs d'appel**, souvent précédés d'un bloc de texte où il annonce ce qu'il va faire. Chaque bloc porte un identifiant unique, le nom de l'outil et les arguments sous forme d'objet. La raison d'arrêt, présentée au chapitre 114, indique que la génération s'est interrompue pour laisser l'application exécuter les outils.

```json
{
  "stop_reason": "tool_use",
  "content": [
    {"type": "text",
     "text": "Je regarde vos commandes en cours."},
    {"type": "tool_use", "id": "appel_01",
     "name": "chercher_commandes",
     "input": {"statut": "en_cours"}}
  ]
}
```

Le code ne doit pas supposer qu'il n'y a qu'un bloc, ni que le texte est absent, ni que la réponse contient forcément un appel : il parcourt les blocs et se fie à la raison d'arrêt.

## Renvoyer le résultat

Pour continuer, l'application ajoute à la conversation deux messages : la réponse complète du modèle telle quelle, avec ses blocs d'appel, puis un message qui contient un **bloc de résultat** par appel, chacun rattaché à l'identifiant de l'appel correspondant. Le contenu du résultat est du texte ou du JSON sérialisé ; un indicateur signale si l'outil a échoué.

```json
{"role": "user", "content": [
  {"type": "tool_result", "tool_use_id": "appel_01",
   "content": "[{\"numero\": \"C-1042\", \"montant\": 89.9}]"}
]}
```

Omettre la réponse du modèle dans l'historique, oublier un résultat ou se tromper d'identifiant provoque une erreur de l'API ou, pire, une conversation incohérente pour le modèle. Le format est strict parce que le modèle a été entraîné à lire exactement cette alternance.

## La boucle complète

Assemblées, ces étapes donnent une boucle d'une trentaine de lignes, qui est le cœur de tout agent.

```javascript
async function executerAgent(question: string,
                             ctx: Contexte) {
  const messages: Message[] = [
    { role: "user", content: question }];
  for (let tour = 0; tour < MAX_TOURS; tour++) {
    const rep = await client.messages.create({
      model: MODELE, system: SYSTEME, tools: outils,
      max_tokens: 2000, messages,
    }, { signal: ctx.signal });
    messages.push({ role: "assistant",
                    content: rep.content });
    if (rep.stop_reason !== "tool_use") {
      return { texte: extraireTexte(rep), messages };
    }
    const appels = rep.content
      .filter(b => b.type === "tool_use");
    const resultats = await Promise.all(
      appels.map(a => executerOutil(a, ctx)));
    messages.push({ role: "user", content: resultats });
  }
  throw new Error("Limite de tours atteinte");
}
```

Tout le reste du chapitre consiste à rendre cette boucle robuste : exécuter les outils en sécurité, traiter les erreurs, borner la boucle, insérer l'humain et diffuser la progression.

## Exécuter les outils en sécurité

La fonction `executerOutil` est la frontière entre le modèle et le système. Elle cherche l'outil dans un registre, et refuse tout nom inconnu. Elle **valide les arguments** avec le même schéma que celui déclaré, car le modèle peut produire des valeurs hors schéma, surtout sans génération contrainte. Elle applique les droits de l'utilisateur connecté, pris dans le contexte de la requête. Elle impose un délai maximal à chaque outil, comme pour tout appel externe du chapitre 73. Elle tronque ou pagine les résultats trop longs, pour protéger la fenêtre de contexte comme au chapitre 115.

```javascript
async function executerOutil(a: AppelOutil,
                             ctx: Contexte) {
  const outil = registre.get(a.name);
  if (!outil) return erreur(a.id, "Outil inconnu");
  const args = outil.schema.safeParse(a.input);
  if (!args.success)
    return erreur(a.id, args.error.message);
  try {
    const r = await avecDelai(
      outil.executer(args.data, ctx), 10_000);
    return { type: "tool_result", tool_use_id: a.id,
             content: tronquer(JSON.stringify(r)) };
  } catch (e) {
    return erreur(a.id, messageLisible(e));
  }
}
```

## Les appels parallèles

Un modèle peut demander plusieurs outils dans une même réponse, par exemple la météo de trois villes ou la lecture de quatre fichiers. Ces appels indépendants s'exécutent en parallèle, d'où le `Promise.all` de la boucle, et tous leurs résultats sont renvoyés dans un seul message, chacun avec son identifiant. L'ordre d'exécution n'est pas garanti ; si deux outils ont des effets qui dépendent l'un de l'autre, le modèle doit les demander en deux tours, et la description des outils peut le préciser. Pour les outils qui modifient des données, on limite le parallélisme, voire on l'interdit, avec un sémaphore comme aux chapitres 73 et 78. Les API permettent aussi de désactiver les appels parallèles quand on préfère une exécution strictement séquentielle.

## Les erreurs

Il faut distinguer deux familles d'erreurs. Les **erreurs d'outil**, argument invalide, commande introuvable, droit refusé, service tiers indisponible, sont des informations utiles au modèle : on les lui renvoie comme résultat, marqué en erreur, avec un message lisible qui dit ce qui s'est passé et comment corriger, « date au format AAAA-MM-JJ attendue, reçu 18/11/2026 ». Le modèle réessaie souvent avec de meilleurs arguments ou change d'approche. Une trace de pile brute, en revanche, consomme des tokens sans l'aider, et peut divulguer des détails internes.

Les **erreurs d'infrastructure**, API du fournisseur indisponible, limite de débit, délai global dépassé, ne concernent pas le modèle : elles se traitent dans le code avec les nouveaux essais du chapitre 114, ou interrompent la boucle avec une erreur pour l'utilisateur. Un outil qui lève une exception non rattrapée ne doit jamais faire planter toute la boucle sans laisser de trace.

## Les garde-fous de la boucle

Une boucle agentique peut tourner longtemps, coûter cher ou s'enfermer dans une répétition. Plusieurs garde-fous se combinent. La **limite de tours** borne le nombre d'appels au modèle ; au-delà, on s'arrête avec un message explicite plutôt que de continuer indéfiniment. Un **budget de tokens** cumulé, calculé à partir du champ d'usage de chaque réponse, interrompt les tâches trop coûteuses. Un **délai global** limite la durée totale. Une **détection de répétition** repère le même outil appelé avec les mêmes arguments plusieurs fois de suite, signe que le modèle tourne en rond. Enfin, un **signal d'annulation**, comme l'`AbortSignal` du chapitre 66, permet à l'utilisateur ou au serveur d'arrêter proprement la boucle, y compris pendant un appel au modèle ou à un outil.

Ces limites dépendent de la tâche : trois ou quatre tours suffisent à un assistant de support, alors qu'un agent de programmation peut légitimement en enchaîner cinquante. On les règle à partir des traces réelles, en regardant la distribution du nombre de tours.

## Confirmation humaine et reprise

Le chapitre 113 a montré que les actions externes ou irréversibles doivent être confirmées par un humain. Dans la boucle, cela signifie qu'avant d'exécuter un outil marqué comme sensible, on suspend le traitement : l'état de la conversation est enregistré, l'interface présente l'action et ses arguments, et la boucle reprend quand la réponse arrive. Si l'utilisateur refuse, on renvoie au modèle un résultat qui le dit, « action refusée par l'utilisateur », et il adapte sa réponse.

Comme la confirmation peut arriver des minutes plus tard, ou après un rechargement de la page, l'état de la boucle doit être sérialisable et stocké côté serveur : les messages, les appels en attente, le compteur de tours. La boucle devient alors une petite machine à états persistée, au sens du chapitre 63, avec des états comme « en cours », « en attente de confirmation », « terminée », « échouée ». Les moteurs de flux de travail durables cités au chapitre 72 servent pour les agents de longue durée.

## Le streaming dans la boucle

Avec le streaming du chapitre 114, le texte du modèle s'affiche au fil de l'eau, et les blocs d'appel arrivent eux aussi par fragments : le nom de l'outil d'abord, puis les arguments JSON par morceaux. On accumule ces morceaux et l'on n'analyse les arguments qu'à la fin du bloc. Entre deux appels au modèle, l'exécution des outils peut prendre plusieurs secondes ; le serveur envoie alors à l'interface des événements de progression, outil démarré, outil terminé, pour que l'utilisateur voie ce qui se passe. Les SDK des fournisseurs proposent des fonctions utilitaires qui reconstituent les blocs complets à partir du flux.

## Outils exécutés par le fournisseur

Certaines API proposent des outils exécutés directement par le fournisseur : recherche web, exécution de code dans un bac à sable, lecture de pages. Le modèle les appelle comme les autres, mais l'application ne voit que le résultat final ; la boucle se déroule en partie chez le fournisseur. C'est pratique, mais cela retire à l'application le contrôle de l'exécution, et les questions de sécurité du chapitre 113 restent posées, notamment l'exposition à des contenus non fiables. Les SDK et les bibliothèques d'agents fournissent aussi des boucles prêtes à l'emploi ; les écrire au moins une fois à la main permet de comprendre ce qu'elles font, et de savoir où ajouter un garde-fou.

## Tester la boucle

Une boucle agentique se teste à plusieurs niveaux. Les outils sont des fonctions ordinaires, testées unitairement, y compris leurs erreurs et leur validation. La boucle elle-même se teste avec un **modèle simulé** qui renvoie une suite de réponses enregistrées, appel d'outil, puis texte final, ce qui vérifie de façon déterministe l'enchaînement, les identifiants, le traitement des erreurs, la limite de tours et la confirmation. Le comportement réel du modèle, enfin, s'évalue avec le jeu d'évaluation du chapitre 112 : résultat final vérifié sur l'état de l'environnement, invariants de la trajectoire, nombre de tours et coût.

## Pièges courants

Le premier piège est d'oublier d'ajouter la réponse du modèle à l'historique avant les résultats, ou de mal rattacher un résultat à son identifiant. Le deuxième est de supposer qu'une réponse ne contient qu'un bloc, ou toujours un appel. Le troisième est d'exécuter les arguments sans les valider, ou de prendre l'identifiant de l'utilisateur dans un argument. Le quatrième est de laisser une exception d'outil faire planter la boucle au lieu de renvoyer une erreur lisible au modèle. Le cinquième est une boucle sans limite de tours, sans budget ni annulation. Le sixième est d'exécuter en parallèle des outils qui modifient les mêmes données. Le septième est de renvoyer des résultats énormes qui saturent le contexte. Le dernier est d'utiliser une bibliothèque d'agents sans savoir quelle boucle elle exécute.

## Côté frontend

L'interface d'un agent affiche bien plus qu'une réponse. Elle montre les étapes, outil appelé, arguments résumés, statut, durée, de façon repliable pour ne pas noyer la réponse. Elle reçoit ces événements du BFF, qui exécute la boucle côté serveur avec les clés et les droits, jamais dans le navigateur. Elle présente les confirmations comme des composants dédiés, et doit pouvoir reprendre une conversation en attente de confirmation après un rechargement, en relisant l'état depuis le serveur avec TanStack Query.

Le bouton d'arrêt envoie une annulation que le BFF propage à la boucle, et l'interface distingue une réponse complète d'une réponse interrompue. Un outil peut aussi s'exécuter dans le navigateur quand il concerne l'interface elle-même, remplir un formulaire, naviguer vers une page, mettre en évidence un élément : le serveur renvoie alors la demande d'appel au client, qui l'exécute et renvoie le résultat. Ces outils côté client se valident avec la même rigueur, puisque leurs arguments viennent du modèle.

<aside class="key-takeaways">

L'application déclare des outils par un nom, une description et un JSON Schema ; le modèle répond par du texte ou par des blocs d'appel portant un identifiant, et la raison d'arrêt indique qu'il attend des résultats. L'application ajoute la réponse du modèle à l'historique, exécute chaque appel, renvoie un bloc de résultat par identifiant dans un même message, et rappelle le modèle : c'est la boucle agentique, une trentaine de lignes. L'exécution des outils valide les arguments, applique les droits de l'utilisateur connecté, impose un délai et tronque les résultats. Les appels indépendants s'exécutent en parallèle, avec prudence pour ceux qui modifient des données. Les erreurs d'outil sont renvoyées au modèle sous une forme lisible, les erreurs d'infrastructure se traitent dans le code. La boucle est bornée par une limite de tours, un budget, un délai, une détection de répétition et un signal d'annulation. Les actions sensibles suspendent la boucle pour une confirmation humaine, avec un état persisté et repris. On teste les outils unitairement, la boucle avec un modèle simulé, et le comportement réel avec des évaluations.

</aside>
