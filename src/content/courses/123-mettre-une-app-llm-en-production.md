---
number: 123
title: "Mettre une app LLM en production"
goal: "Latence, coûts, limites de débit, routage entre modèles, repli et cache : les compromis d'une application d'IA réelle."
part: "XIII"
---

Un prototype qui appelle un modèle de langage fonctionne souvent en une après-midi. Le transformer en service fiable pour des milliers d'utilisateurs pose des questions que le prototype ignorait : combien coûte une requête et qui la paie, que faire quand le fournisseur renvoie une erreur de limite de débit, comment garder un temps de réponse acceptable, comment survivre au retrait d'un modèle, et comment empêcher qu'un utilisateur ou une boucle ne vide le budget. Ce chapitre rassemble ces compromis. Il s'appuie sur l'inférence et son coût (chapitre 114), la mise en cache du prompt (chapitre 115), le routage de requêtes (chapitre 119) et la sécurité (chapitre 113), et prépare l'observabilité du chapitre 124.

## Ce qui change en production

Une application à base de LLM reste une application web : elle hérite de tout ce que les parties précédentes ont présenté, de la limitation de débit (chapitre 41) aux files de traitement (chapitre 42), des nouveaux essais idempotents (chapitre 43) aux disjoncteurs (chapitre 73). Trois caractéristiques la distinguent pourtant. Chaque appel est lent, de quelques centaines de millisecondes à plusieurs minutes pour un agent. Chaque appel coûte de l'argent, proportionnellement aux tokens, et ce coût varie d'un facteur cent selon le modèle et la longueur du contexte. Enfin, le composant central est un service externe dont on ne maîtrise ni la capacité, ni les versions, ni la disponibilité. L'architecture de production consiste à encadrer ce composant : une couche dédiée, souvent appelée **passerelle LLM**, centralise les appels, les clés, le routage, les limites, les caches, les nouveaux essais et la journalisation, au lieu de laisser chaque fonctionnalité appeler le fournisseur directement.

## Le budget de latence

La latence perçue d'une réponse se décompose. Avant le modèle, il y a l'authentification, la construction du contexte, souvent une récupération RAG (chapitre 110) de 50 à 300 ms, parfois une réécriture de requête qui est elle-même un appel de modèle. Vient ensuite le temps jusqu'au premier token du chapitre 114, qui dépend de la taille du prompt et de la charge du fournisseur, puis la durée de génération, proportionnelle au nombre de tokens produits. Pour un agent, chaque tour de boucle (chapitre 117) répète l'ensemble, auquel s'ajoute l'exécution des outils.

Quatre leviers réduisent cette latence. Le streaming ne raccourcit pas le traitement mais fait apparaître le texte dès le premier token, ce qui change complètement la perception. Un modèle plus petit génère plus vite. Une sortie plus courte, obtenue par consigne ou par une limite de tokens adaptée, réduit la génération. Et la mise en cache du prompt diminue le temps de préremplissage pour les longs préfixes stables. Il faut aussi paralléliser ce qui peut l'être : récupération et vérifications préalables en même temps, appels d'outils indépendants en parallèle. Un budget de latence explicite par fonctionnalité, par exemple premier token en moins d'une seconde au 95e centile pour une conversation, guide ces choix et devient un SLO au sens du chapitre 98.

## Le coût par requête

Le chapitre 114 a montré comment calculer le coût d'un appel. En production, ce qui compte est le coût par requête utilisateur, qui agrège plusieurs appels, puis le coût par utilisateur actif et par fonctionnalité, rapporté au revenu, dans l'esprit du coût unitaire du chapitre 95. Avec des prix fictifs :

```javascript
prix fictifs pour 10^6 tokens  entrée   sortie
modele-petit-2026               0,25 €   1,25 €
modele-moyen-2026               3,00 €  15,00 €

assistant RAG, une question
  réécriture (petit)   800 in /  50 out  ≈ 0,0003 €
  réponse (moyen)    6 000 in / 400 out  ≈ 0,0240 €
  total par question                     ≈ 0,0243 €

20 questions par jour, 10 000 utilisateurs actifs
  ≈ 4 860 € par jour, ≈ 146 000 € par mois
```

Le calcul révèle immédiatement où agir. Ici, l'appel principal représente presque tout : réduire ses 6 000 tokens d'entrée grâce à moins de passages ou à la mise en cache du prompt, ou router une partie des questions vers le petit modèle, a bien plus d'effet que d'optimiser la réécriture. Il faut aussi compter ce que le calcul naïf oublie : les nouveaux essais facturés, les tours supplémentaires des agents, les évaluations automatiques en production (chapitre 112) et les tokens de raisonnement étendu (chapitre 116), facturés comme des tokens de sortie.

## Le routage entre modèles

Toutes les requêtes ne demandent pas le meilleur modèle. Le **routage entre modèles** applique le routage de requêtes du chapitre 119 au choix du modèle : un petit modèle rapide et bon marché traite les cas simples, un modèle plus capable les cas difficiles. Le routeur peut être une règle (type de fonctionnalité, longueur de la demande, présence de pièces jointes), un classifieur, éventuellement lui-même un petit modèle, ou une cascade : le petit modèle répond d'abord, et l'on escalade vers le grand si une vérification échoue, par exemple une sortie structurée invalide ou un score de confiance trop bas.

```javascript
type Niveau = "petit" | "moyen";

function choisirModele(req: Requete): Niveau {
  if (req.fonction === "classement") return "petit";
  if (req.outils.length > 3) return "moyen";
  if (req.texte.length > 4_000) return "moyen";
  return "petit";
}

async function repondreEnCascade(req: Requete) {
  const brouillon = await appeler("petit", req);
  if (schemaReponse.safeParse(brouillon).success) {
    return brouillon;
  }
  return appeler("moyen", req); // escalade
}
```

Le routage se valide comme tout changement de modèle : on mesure, sur le jeu d'évaluation, la qualité obtenue pour chaque catégorie routée, et l'on suit en production la part des requêtes escaladées. Une cascade réduit le coût moyen mais augmente la latence des cas escaladés, qui paient deux appels.

## La mise en cache du prompt en production

La mise en cache du prompt présentée au chapitre 115 devient, en production, un levier de coût majeur. Elle ne fonctionne que si le début du prompt est strictement identique d'un appel à l'autre. L'architecture doit donc ordonner le contexte du plus stable au plus variable : définitions d'outils et prompt système d'abord, documents partagés ensuite, historique de la conversation, et enfin la question. Un horodatage, un identifiant de requête ou une liste d'outils dans un ordre aléatoire placés en tête suffisent à annuler le cache pour tout ce qui suit. Le taux de lecture en cache, suivi au chapitre 124, est l'indicateur qui révèle ce genre de régression. Il faut aussi tenir compte de la durée de vie limitée du cache côté fournisseur : un trafic trop faible ou trop dispersé n'en profite pas, et l'écriture en cache coûte parfois un peu plus qu'une lecture normale.

## Cache de réponses exact et cache sémantique

La mise en cache du prompt réutilise un calcul, mais le modèle génère toujours une réponse. Un **cache de réponses** va plus loin : il renvoie une réponse déjà produite sans appeler le modèle. Le cache exact, indexé par un hachage de la requête complète, convient aux appels déterministes et répétés, comme la classification d'un même texte ou le résumé d'un document inchangé. Il s'implémente avec Redis comme le cache serveur du chapitre 44.

Le cache sémantique du chapitre 109 compare l'embedding de la question aux questions déjà traitées et renvoie la réponse si la similarité dépasse un seuil. Il peut absorber une part importante d'une foire aux questions, mais ses risques sont réels. Deux questions proches peuvent appeler des réponses différentes : « comment annuler ma commande » et « comment ne pas annuler ma commande » sont très similaires en embedding. Une réponse personnalisée, qui dépend de l'utilisateur, de ses droits ou de sa mémoire (chapitre 120), ne doit jamais être servie à un autre : la clé de cache doit inclure tout ce qui influence la réponse, ou le cache doit être réservé aux contenus publics. Les réponses vieillissent quand les documents changent, d'où une invalidation liée à l'ingestion. Enfin, un cache empoisonné sert la même mauvaise réponse à tous. On règle donc le seuil sur un jeu de paires annotées, on limite le cache aux fonctionnalités sans personnalisation, et l'on mesure la qualité des réponses servies depuis le cache comme les autres.

## Limites de débit et files d'attente

Les fournisseurs imposent des limites par minute, en requêtes et en tokens d'entrée et de sortie, souvent par organisation et par modèle. Une application qui grandit les atteint, en général lors d'un pic. La réponse est un code 429 avec un délai d'attente conseillé. La première défense est de respecter ce délai avec un recul exponentiel et une gigue, comme au chapitre 43, en gardant à l'esprit que certains échecs partiels sont facturés.

La seconde est de ne pas subir les limites mais de les gérer : une file devant le fournisseur, un limiteur local qui connaît le budget de tokens par minute et qui lisse le trafic, et des priorités. Une requête interactive d'un utilisateur passe avant un traitement en arrière-plan ; un résumé de nuit peut attendre. Les traitements non urgents peuvent utiliser l'API par lots que proposent la plupart des fournisseurs : on dépose un fichier de requêtes, les résultats arrivent dans les heures qui suivent, souvent à moitié prix, et sans peser sur les limites interactives. Côté application, on applique aussi une limite par utilisateur, pour qu'un seul client ne consomme pas toute la capacité partagée.

## Bascule et modèles de secours

Un fournisseur peut être indisponible, saturé ou lent. Une stratégie de bascule définit un **modèle de secours** : un autre modèle du même fournisseur, un modèle d'un autre fournisseur, ou un modèle open-weights servi en interne (chapitre 122). La passerelle détecte les erreurs et les délais dépassés, ouvre un disjoncteur (chapitre 73) pour cesser d'insister, et redirige vers le secours.

```yaml
routes:
  assistant:
    primaire: fournisseur-a/modele-moyen-2026
    secours:
      - fournisseur-a/modele-petit-2026
      - fournisseur-b/modele-equivalent-2026
    delai_premier_token: 4s
    disjoncteur:
      seuil_erreurs: 20%
      fenetre: 60s
      reouverture: 30s
```

La bascule n'est pas transparente. Les modèles diffèrent par le format des appels d'outils, le respect des consignes, la tokenisation, la taille de contexte et le style : un prompt optimisé pour l'un peut mal fonctionner sur l'autre. Chaque modèle de secours doit donc passer le jeu d'évaluation avec son propre prompt si nécessaire, et l'on préfère une version dégradée annoncée, comme « réponses plus courtes en ce moment », à une bascule silencieuse vers un modèle qui se trompe. Une couche d'abstraction interne, qui traduit un format de message commun vers chaque fournisseur, rend la bascule possible sans réécrire l'application.

## Délais, annulation et requêtes longues

Chaque appel doit avoir un délai maximal, distinct pour le premier token et pour la réponse complète, sinon une connexion bloquée immobilise des ressources indéfiniment. Quand l'utilisateur ferme l'onglet ou annule, la requête au fournisseur doit être annulée à son tour, en propageant le signal d'annulation jusqu'à l'appel HTTP : un flux abandonné côté client mais poursuivi côté serveur continue d'être facturé. Pour les tâches longues, comme un agent qui travaille plusieurs minutes, on sort du cycle requête et réponse : la tâche part dans une file (chapitre 42), son état est persisté, et le client suit l'avancement par SSE ou WebSocket (chapitre 9), ce qui permet de reprendre après une coupure réseau.

## Plafonds et déni de portefeuille

Le chapitre 113 a présenté le déni de portefeuille : un attaquant, ou un simple bug, déclenche des appels coûteux en masse. En production, des plafonds à plusieurs niveaux le contiennent. Par appel : une limite de tokens de sortie et une taille maximale d'entrée. Par conversation ou par tâche d'agent : un nombre de tours et un budget en tokens (chapitre 117). Par utilisateur : un quota quotidien en tokens ou en euros, adapté à son offre. Pour l'organisation : un plafond de dépense configuré chez le fournisseur et une alerte bien avant. Ces plafonds se calculent à partir du coût par requête et se surveillent en continu : une hausse brutale du coût par utilisateur est souvent le premier signe d'une boucle d'agent qui ne s'arrête plus ou d'un abus.

## Versions de modèles et retrait

Les fournisseurs publient de nouveaux modèles et retirent les anciens selon un calendrier annoncé, généralement quelques mois à l'avance. Un modèle affiné (chapitre 121) suit le sort de son modèle de base. Trois pratiques limitent la casse. D'abord, épingler une version précise du modèle plutôt qu'un alias qui pointe vers « la dernière », pour que le comportement ne change pas sans décision. Ensuite, tenir un registre des modèles utilisés par fonctionnalité, avec leurs dates de retrait. Enfin, traiter chaque migration comme un déploiement : évaluation hors ligne du nouveau modèle sur le jeu d'évaluation, ajustement du prompt, puis déploiement progressif (chapitre 87) sur une fraction du trafic, en comparant qualité, coût et latence par version grâce aux traces du chapitre 124. Les prompts eux-mêmes sont versionnés comme du code, selon le chapitre 116, et peuvent être activés par un indicateur de fonctionnalité pour revenir en arrière instantanément.

## Sécurité et conformité de l'exploitation

Les clés d'API des fournisseurs sont des secrets à fort enjeu financier : elles restent côté serveur, dans un gestionnaire de secrets (chapitre 34), avec des clés distinctes par environnement et par service pour limiter les dégâts et suivre la consommation. Le navigateur ne parle jamais directement au fournisseur, il passe par le backend ou un BFF (chapitre 54), qui authentifie l'utilisateur et applique quotas et filtres. Il faut connaître la politique de rétention des données du fournisseur, choisir la région de traitement quand c'est possible, et documenter quelles données personnelles quittent l'infrastructure. Les journaux qui contiennent les prompts relèvent des mêmes règles, comme le détaille le chapitre 124.

## Pièges courants

Le premier piège est de laisser chaque fonctionnalité appeler le fournisseur directement, sans passerelle commune pour les clés, les limites et la journalisation. Le deuxième est de ne calculer le coût que de l'appel principal, en oubliant réécritures, tours d'agent, nouveaux essais et évaluations. Le troisième est de casser la mise en cache du prompt avec un élément variable en tête du contexte. Le quatrième est un cache sémantique qui sert la réponse personnalisée d'un utilisateur à un autre, ou une réponse fausse à une question proche. Le cinquième est une bascule vers un modèle de secours jamais évalué. Le sixième est l'absence de délai et d'annulation, qui laisse des flux facturés tourner pour rien. Le septième est d'utiliser un alias de modèle non épinglé et de découvrir un changement de comportement en production. Le dernier est de ne fixer aucun plafond par utilisateur ni par tâche.

## Côté frontend

L'interface participe directement à ces compromis. Le streaming est presque obligatoire pour les réponses longues, avec un indicateur d'activité pendant les phases sans texte, comme la récupération ou l'exécution d'outils. Un bouton d'arrêt doit réellement annuler la requête, en interrompant le flux avec un `AbortController` que le backend propage. Les erreurs de limite de débit ou de quota doivent produire un message clair, éventuellement avec le temps d'attente, plutôt qu'un échec générique, et un mode dégradé annoncé vaut mieux qu'une réponse silencieusement moins bonne. Pour les tâches longues, l'interface affiche l'avancement et permet de quitter la page puis de revenir. Enfin, comme pour tout appel coûteux, on évite les déclenchements involontaires : pas d'appel au modèle à chaque frappe sans anti-rebond, et pas de doublon quand l'utilisateur clique deux fois, grâce à une clé d'idempotence (chapitre 43).

<aside class="key-takeaways">

En production, le modèle est un composant lent, coûteux et externe qu'il faut encadrer par une passerelle commune. La latence se décompose en récupération, premier token et génération ; streaming, modèles plus petits, sorties plus courtes, mise en cache du prompt et parallélisme la réduisent. Le coût se raisonne par requête utilisateur et par utilisateur actif, en comptant tous les appels. Le routage entre modèles envoie les cas simples vers un petit modèle et escalade les autres. La mise en cache du prompt exige un préfixe stable ; le cache de réponses exact convient aux appels répétés, le cache sémantique demande un seuil mesuré et l'exclusion des réponses personnalisées. Les limites de débit se gèrent par recul exponentiel, file, priorités, API par lots et quotas par utilisateur. La bascule vers un modèle de secours suppose un disjoncteur et des secours évalués. Délais, annulation, plafonds à plusieurs niveaux, versions épinglées, migrations progressives et clés protégées complètent le dispositif.

</aside>
