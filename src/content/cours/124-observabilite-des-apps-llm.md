---
numero: 124
titre: "Observabilité des apps LLM"
objectif: "Tracer les appels, prompts et outils, mesurer la qualité en production, détecter les régressions quand on change un prompt ou un modèle."
partie: "XIII"
---

Le chapitre 96 a présenté les trois signaux de l'observabilité, logs, métriques et traces, et le chapitre 97 leur collecte avec OpenTelemetry. Ces outils restent indispensables pour une application à base de LLM, mais ils ne suffisent pas : une requête peut renvoyer un code 200 en 800 millisecondes et contenir une réponse fausse, une citation inventée ou un appel d'outil inutile qui a coûté dix fois le prix normal. Observer une telle application, c'est pouvoir répondre à trois questions supplémentaires : qu'a vu exactement le modèle, qu'a-t-il fait et combien cela a coûté, et la qualité tient-elle dans le temps. Ce chapitre montre ce qu'il faut tracer, comment mesurer la qualité en production et comment détecter les régressions quand on change un prompt ou un modèle.

## Pourquoi les signaux classiques ne suffisent pas

Une application classique échoue en général bruyamment : exception, délai dépassé, code 500. Une application à base de LLM échoue souvent en silence. Le modèle répond, dans les temps, avec une réponse plausible mais incorrecte, ou ignore un passage pertinent, ou boucle sur un outil pendant quinze tours avant d'aboutir. Les métriques de disponibilité et de latence restent vertes. Les causes sont aussi d'une autre nature : un passage mal récupéré, un prompt trop long où l'information se perd au milieu (chapitre 115), un changement de version du prompt, une entrée utilisateur inhabituelle, une injection indirecte (chapitre 113). Pour diagnostiquer, il faut donc conserver le contenu des échanges, pas seulement leurs durées, et mesurer la qualité, pas seulement le bon fonctionnement technique.

## La trace d'un appel de modèle

L'unité de base est la **trace d'un appel de modèle** : un span, au sens du chapitre 96, qui enregistre tout ce qui permet de rejouer et comprendre l'appel. Elle contient l'identifiant du modèle et sa version exacte, les paramètres d'échantillonnage du chapitre 114, la version du prompt utilisée, le contexte complet envoyé, la sortie complète, la raison d'arrêt, l'usage en tokens détaillé et les durées, dont le temps jusqu'au premier token.

```json
{
  "trace_id": "4bf92f3577b34da6",
  "span": "appel_modele",
  "modele": "modele-moyen-2026-03-01",
  "prompt_version": "assistant-support@14",
  "parametres": { "temperature": 0.2, "max_tokens": 800 },
  "usage": {
    "entree": 6120,
    "lecture_cache": 4800,
    "ecriture_cache": 0,
    "sortie": 412
  },
  "stop_reason": "end_turn",
  "premier_token_ms": 640,
  "duree_ms": 5310,
  "cout_eur": 0.0143
}
```

Le contenu des messages, souvent volumineux, est stocké à part ou en événements attachés au span, et soumis aux règles de protection décrites plus loin. Le coût est calculé au moment de l'enregistrement à partir de l'usage et de la table de prix en vigueur, pour pouvoir l'agréger sans recalcul.

## Voir exactement ce que le modèle a reçu

Le chapitre 115 a insisté sur le fait que le modèle ne voit que son contexte. Pour comprendre une réponse, il faut donc voir le **prompt rendu**, c'est-à-dire le texte réellement envoyé après assemblage, et non le gabarit du code. Le gabarit dit « insérer les passages récupérés » ; le prompt rendu montre lesquels, dans quel ordre, tronqués ou non, avec quel historique, quel profil de mémoire et quelles définitions d'outils. Beaucoup de bugs ne se voient qu'à ce niveau : un passage dupliqué, un historique qui n'a pas été compacté, une variable restée vide, un document injecté qui contient des instructions malveillantes. Une bonne trace permet d'ouvrir un appel, de lire son prompt rendu tel quel, et de le rejouer dans un environnement de test avec un autre prompt ou un autre modèle.

## Une tâche agentique en spans

Une requête utilisateur déclenche rarement un seul appel. Avec le RAG et les agents, elle devient un arbre : récupération, appels de modèle successifs, appels d'outils, éventuellement sous-agents (chapitre 119). La trace distribuée du chapitre 97 s'y applique naturellement, chaque étape devenant un span enfant.

```javascript
requête utilisateur                         7,9 s   0,031 €
├── récupération (embedding + recherche)    0,2 s
├── appel modèle, tour 1                    1,4 s   stop: tool_use
│   └── outil chercher_commande             0,3 s
├── appel modèle, tour 2                    1,1 s   stop: tool_use
│   └── outil serveur MCP facturation       0,6 s
├── sous-agent analyse                      3,2 s   0,012 €
│   ├── appel modèle, tour 1                1,5 s
│   └── appel modèle, tour 2                1,6 s
└── appel modèle, tour 3                    1,1 s   stop: end_turn
```

Cette vue rend visibles des informations qu'aucune métrique isolée ne donne : le nombre de tours de la boucle du chapitre 117, l'outil qui a pris le plus de temps, le sous-agent qui a coûté le plus, ou l'appel répété avec les mêmes arguments qui trahit une boucle. OpenTelemetry définit des conventions sémantiques pour l'IA générative, avec des attributs comme `gen_ai.request.model`, `gen_ai.usage.input_tokens` ou `gen_ai.response.finish_reasons`, ce qui permet d'utiliser l'infrastructure de traces existante plutôt qu'un outil isolé.

```javascript
const span = tracer.startSpan("appel_modele", {
  attributes: {
    "gen_ai.operation.name": "chat",
    "gen_ai.request.model": modele,
    "app.prompt.version": versionPrompt,
  },
});
const rep = await client.messages.create(requete);
span.setAttributes({
  "gen_ai.usage.input_tokens": rep.usage.input_tokens,
  "gen_ai.usage.output_tokens": rep.usage.output_tokens,
  "gen_ai.response.finish_reasons": [rep.stop_reason],
});
span.end();
```

## Tokens, cache et coût

Le champ d'usage renvoyé par l'API, présenté au chapitre 114, distingue souvent les tokens d'entrée ordinaires, les tokens lus depuis le cache de prompt, les tokens écrits en cache et les tokens de sortie, raisonnement étendu compris. Il faut enregistrer chaque catégorie séparément, car leur prix diffère et chacune raconte quelque chose. Le **taux de lecture en cache**, rapport entre les tokens lus en cache et le total des tokens d'entrée, mesure l'efficacité de la mise en cache décrite au chapitre 123 : une chute brutale après un déploiement signale presque toujours qu'un élément variable s'est glissé au début du prompt. Une hausse des tokens de sortie peut révéler un prompt qui encourage la verbosité ; une hausse des tokens d'entrée, un historique qui n'est plus compacté.

Agrégés par fonctionnalité, par version de prompt, par modèle et par client, ces chiffres donnent le coût réel de chaque partie du produit. Une requête sur les traces suffit souvent :

```sql
SELECT prompt_version,
       count(*)                              AS appels,
       avg(usage_entree)                     AS entree_moy,
       sum(usage_lecture_cache) * 1.0
         / sum(usage_entree)                 AS taux_cache,
       sum(cout_eur)                         AS cout_total
FROM appels_modele
WHERE fonction = 'assistant-support'
  AND debut >= now() - interval '7 days'
GROUP BY prompt_version
ORDER BY prompt_version;
```

## Outils et serveurs MCP

Chaque appel d'outil mérite son propre span : nom de l'outil, arguments, résultat ou résumé du résultat, erreur éventuelle, durée et, pour un serveur MCP (chapitres 111 et 118), l'identité du serveur et de sa version. Cette journalisation sert d'abord au diagnostic : un outil qui renvoie une erreur peu explicite et pousse le modèle à réessayer en boucle se repère immédiatement. Elle sert aussi la sécurité : le chapitre 113 a montré que l'injection indirecte arrive souvent par le résultat d'un outil, et qu'une exfiltration passe par les arguments d'un autre. Conserver arguments et résultats permet de détecter des schémas suspects, comme une adresse inconnue dans un argument d'envoi ou des instructions dans un résultat de recherche, et d'enquêter après coup. Côté serveur MCP, la même journalisation, reliée par l'identifiant de trace propagé, montre ce que chaque client a demandé.

## Métriques agrégées et SLO

À partir des traces, on dérive des métriques suivies en continu, dans l'esprit du chapitre 96 : temps jusqu'au premier token et durée totale aux 50e et 95e centiles, débit de génération, taux d'erreur par fournisseur et par code, taux de bascule vers un modèle de secours, nombre moyen et maximal de tours par tâche, coût par requête et par utilisateur, taux de lecture en cache, et répartition des raisons d'arrêt. Cette dernière est précieuse : une hausse des arrêts sur limite de tokens indique des réponses tronquées, une hausse des refus du modèle indique un changement de comportement ou un prompt mal formulé. Certaines de ces métriques deviennent des SLO au sens du chapitre 98, par exemple premier token en moins de 1,5 seconde pour 95 % des requêtes, ou moins de 1 % de réponses tronquées, avec un budget d'erreur et des alertes.

## Mesurer la qualité en production

La qualité ne se lit pas dans une métrique technique ; elle se mesure par plusieurs sources complémentaires. Les **retours explicites** des utilisateurs, pouce levé ou baissé, correction, signalement, sont précieux mais rares et biaisés vers les mécontents ; ils doivent être enregistrés avec l'identifiant de trace de la réponse concernée, pour pouvoir ouvrir le contexte exact qui l'a produite. Les **signaux implicites** sont plus nombreux : l'utilisateur reformule immédiatement sa question, copie la réponse, abandonne la conversation, clique sur une source citée, ou annule l'action proposée par un agent.

Les **évaluations sur échantillon de production** complètent ces signaux : on prélève régulièrement un pourcentage des traces et on les fait noter par un LLM juge, comme au chapitre 112, sur des critères précis tels que la fidélité aux passages récupérés, le respect du format ou la pertinence. Une annotation humaine d'un plus petit échantillon calibre le juge et repère ce qu'il manque. Enfin, les traces problématiques deviennent de nouveaux cas du jeu d'évaluation hors ligne : la production alimente les tests, et chaque erreur réelle corrigée reste couverte.

## Détecter les régressions

Une régression peut venir de nombreux changements : une nouvelle version du prompt, un changement de modèle ou de paramètres, une mise à jour de l'index de documents, un nouvel outil, ou un modèle non épinglé qui évolue côté fournisseur. La première barrière reste le jeu d'évaluation exécuté dans le pipeline (chapitre 112). La seconde est l'observation en production : chaque trace porte la version du prompt, du modèle et de la configuration, ce qui permet de comparer les métriques de qualité, de coût et de latence par version lors d'un déploiement progressif (chapitre 87), voire d'un test A/B. Une baisse du score du juge, une hausse des reformulations ou des tours par tâche sur la nouvelle version justifie un retour arrière.

Il existe aussi des régressions sans déploiement, dues à une **dérive des entrées** : les utilisateurs posent de nouvelles questions, une nouvelle catégorie de documents apparaît, une langue inattendue se répand. Suivre la répartition des sujets, par regroupement des embeddings des questions par exemple, et la qualité par sujet permet de voir apparaître ces zones mal couvertes.

## Données personnelles et mémoire dans les traces

Tracer le contenu des échanges a un prix : les traces contiennent des données personnelles, parfois sensibles, des documents internes, et le contenu de la mémoire des utilisateurs (chapitre 120). Elles doivent donc être traitées avec au moins autant de soin que la base de production. On masque ou pseudonymise les données identifiantes avant stockage quand c'est possible, on limite la durée de conservation du contenu, plus courte que celle des métriques, et l'on restreint l'accès aux contenus à quelques personnes, avec journalisation de cet accès. On peut aussi n'enregistrer le contenu complet que pour un échantillon des traces, et toujours pour celles qui ont reçu un retour négatif. Le droit à l'effacement s'applique aussi aux traces : supprimer les souvenirs d'un utilisateur sans supprimer ses traces ne tient pas. Enfin, les traces envoyées à une plateforme d'observabilité externe sont une sortie de données comme une autre, soumise aux mêmes accords.

## Regroupement par conversation et recherche

Une trace isolée montre une requête ; un problème se comprend souvent sur toute une conversation. Les outils d'observabilité des LLM proposent donc un **regroupement par conversation** : toutes les traces portant le même identifiant de conversation forment un fil de conversation que l'on relit dans l'ordre, avec les retours de l'utilisateur au bon endroit. Il faut pouvoir filtrer par utilisateur, par version, par raison d'arrêt, par outil appelé, par score du juge ou par coût, et chercher dans le contenu, pour retrouver par exemple toutes les conversations où un outil a échoué ou où une réponse dépasse un certain coût. Ces outils existent sous forme de logiciels libres, souvent compatibles OpenTelemetry, ou de plateformes hébergées ; le choix suit les mêmes critères que pour l'observabilité classique, avec une attention particulière au lieu de stockage des contenus.

## Pièges courants

Le premier piège est de ne journaliser que les durées et les codes de statut, sans le contenu, ce qui rend toute enquête sur la qualité impossible. Le deuxième, inverse, est de tout journaliser sans masquage ni limite de rétention. Le troisième est de tracer le gabarit plutôt que le prompt rendu. Le quatrième est d'omettre la version du prompt et du modèle dans les traces, ce qui empêche toute comparaison. Le cinquième est d'enregistrer un total de tokens sans distinguer cache, entrée et sortie. Le sixième est de traiter les appels d'une même tâche comme des traces indépendantes, sans arbre de spans. Le septième est de collecter des retours utilisateurs sans identifiant de trace. Le dernier est de ne jamais réinjecter les échecs observés dans le jeu d'évaluation.

## Côté frontend

Le frontend est la source principale des signaux de qualité. Il reçoit l'identifiant de trace avec la réponse, par exemple dans un en-tête ou dans le premier événement du flux, et le renvoie avec chaque retour : pouce, correction, copie, clic sur une source, régénération. Il mesure aussi la latence perçue, comme le suivi de l'expérience réelle du chapitre 99 : temps entre l'envoi et l'affichage du premier mot, durée totale, abandons pendant la génération. Ces mesures côté client complètent celles du serveur, car un premier token rapide côté serveur peut arriver tard à l'écran si un proxy tamponne le flux. Le formulaire de retour doit être léger et facultatif, et préciser à l'utilisateur ce qui sera conservé.

<aside class="retenir">

Une application à base de LLM échoue souvent en silence, d'où une observabilité qui conserve le contenu et mesure la qualité. La trace d'un appel de modèle enregistre modèle, version du prompt, paramètres, prompt rendu, sortie, raison d'arrêt, usage détaillé, durées et coût. Une tâche agentique devient un arbre de spans qui montre tours, outils et sous-agents, avec les conventions sémantiques d'OpenTelemetry pour l'IA générative. L'usage séparé en entrée, lecture et écriture de cache et sortie donne le coût réel et le taux de lecture en cache. Les appels d'outils et de serveurs MCP sont journalisés pour le diagnostic et la sécurité. La qualité se mesure par les retours explicites liés à l'identifiant de trace, les signaux implicites, les évaluations sur échantillon et l'annotation humaine, et les échecs nourrissent le jeu d'évaluation. Les régressions se détectent en comparant les métriques par version et en suivant la dérive des entrées. Les traces contiennent des données personnelles : masquage, rétention courte, accès restreint et effacement.

</aside>
