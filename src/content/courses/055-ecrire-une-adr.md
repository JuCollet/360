---
number: 55
title: "Écrire une ADR"
goal: "Documenter une décision d'architecture pour convaincre et garder la trace du pourquoi."
part: "V"
---

Toute équipe finit par hériter de décisions dont personne ne se souvient de la raison. Pourquoi ce service communique-t-il par une file plutôt que par des appels HTTP ? Pourquoi les montants sont-ils stockés en centimes ? Pourquoi a-t-on renoncé à GraphQL ? Les personnes qui ont tranché sont parties, la discussion s'est perdue dans un fil de messagerie, et il ne reste que le code. Face à cette situation, deux erreurs symétriques guettent : ne rien oser changer par crainte d'une raison cachée, ou tout changer en ignorant une contrainte qui était bien réelle. L'**ADR** (Architecture Decision Record), ou enregistrement de décision d'architecture, est une réponse légère à ce problème : un court document qui consigne une décision, son contexte et ses conséquences, au moment où elle est prise. Ce chapitre, qui clôt la partie consacrée à l'architecture, présente le format, la façon de bien le rédiger, son cycle de vie et son usage pour convaincre, car une ADR sert autant à décider qu'à se souvenir.

## Pourquoi garder la trace des décisions

Une décision d'architecture n'est jamais bonne dans l'absolu ; elle l'est dans un contexte. Le choix d'un monolithe modulaire plutôt que de microservices, discuté au chapitre 46, peut être excellent pour une équipe de huit personnes et inadapté pour une organisation de deux cents. Quand le contexte change, la décision doit pouvoir être réexaminée, et ce réexamen n'est possible que si l'on sait sur quelles hypothèses elle reposait.

Le code dit **ce qui** a été fait, parfois **comment**, mais presque jamais **pourquoi**, ni surtout ce qui a été écarté. Les commentaires se perdent ou se périment, les wikis deviennent des cimetières de pages non maintenues, et les messages de validation sont trop courts. L'ADR comble ce vide avec un document dont la portée est volontairement limitée : une seule décision, rédigée une fois, conservée près du code.

Les bénéfices dépassent la mémoire. Un nouvel arrivant comprend l'architecture en lisant une vingtaine d'ADR plutôt qu'en interrogeant chaque collègue. Une discussion qui tourne en rond depuis des semaines se clôt quand quelqu'un rédige l'ADR et oblige à poser les options côte à côte. Et l'équipe cesse de rouvrir indéfiniment les mêmes débats : on peut contester une décision, mais en apportant un élément nouveau par rapport au contexte écrit.

## Le format de base

Le format le plus répandu, proposé en 2011, tient en cinq rubriques. Le **titre** est une phrase courte qui énonce la décision, précédée d'un numéro séquentiel. Le **statut** indique où en est la décision. Le **contexte** décrit la situation et les forces en présence. La **décision** énonce ce qui est choisi, à la voix active. Les **conséquences** décrivent ce qui en découle, en bien comme en mal.

```javascript
# ADR-0007 : Introduire un BFF pour l'application web

Statut : acceptée (remplace partiellement ADR-0003)
Date : 2026-03-02
Décideurs : équipe web, architecte référent, responsable sécurité

## Contexte
L'écran d'accueil appelle cinq services depuis le navigateur (1,8 s au
95e centile sur mobile). Les jetons d'accès sont stockés dans le navigateur,
ce que l'audit de sécurité a signalé. L'équipe web maîtrise TypeScript,
pas Java. Le service des recommandations est instable (99,0 % de disponibilité).

## Options considérées
1. Statu quo, avec optimisations côté client.
2. Point d'agrégation GraphQL commun à toutes les interfaces.
3. BFF dédié à l'application web, en Node, géré par l'équipe web.

## Décision
Nous introduisons un BFF dédié à l'application web (option 3). Il agrège
les appels, garde les jetons côté serveur et ne contient aucune règle métier.

## Conséquences
+ Un seul appel pour l'accueil ; jetons hors de portée du XSS.
+ L'équipe web livre sans dépendre des équipes backend.
- Un service de plus à exploiter et à surveiller par l'équipe web.
- Risque de fuite de logique métier : revue systématique des ajouts au BFF.
Réexaminer si une application mobile native est lancée.
```

Une ADR tient en une ou deux pages. Plus longue, elle devient un dossier de conception, ce qui est un autre document ; plus courte, elle omet généralement le contexte ou les options, c'est-à-dire précisément ce qui la rend utile.

## Rédiger le contexte

Le contexte est la partie la plus importante et la plus souvent bâclée. Il doit permettre à un lecteur qui arrive dans deux ans de comprendre pourquoi la question se posait. On y décrit le problème, les contraintes (délais, budget, compétences de l'équipe, exigences réglementaires), les faits mesurés (temps de réponse, volumes, taux d'erreur), et les forces qui tirent dans des directions opposées : rapidité de livraison contre maintenabilité, coût contre résilience.

Deux règles améliorent la qualité d'un contexte. D'abord, rester factuel et chiffré quand c'est possible : « les temps de réponse sont trop lents » vaut moins que « 1,8 seconde au 95e centile, pour un objectif de 800 millisecondes ». Ensuite, ne pas y glisser la solution : un contexte rédigé pour rendre une option évidente se repère immédiatement et affaiblit toute l'ADR. Les contraintes non techniques ont toute leur place : « l'équipe ne compte qu'une personne qui connaît Kubernetes » est une information d'architecture.

## Présenter les options honnêtement

De nombreux modèles d'ADR, dont le format MADR (Markdown Architectural Decision Records), ajoutent une rubrique sur les **options considérées** et les **critères de décision**. C'est souvent la partie qui convainc. On y présente au moins deux options réelles, en incluant presque toujours le statu quo, qui est une option comme une autre et a l'avantage de ne rien coûter à mettre en place. Pour chacune, on donne ses avantages et ses inconvénients au regard des critères retenus : performance, sécurité, coût d'exploitation, compétences, réversibilité.

Le piège à éviter est l'**homme de paille** : une option écartée présentée de façon caricaturale pour faire briller celle qu'on préfère. Le lecteur s'en aperçoit, et la décision perd sa crédibilité. Une ADR honnête reconnaît que l'option retenue a des défauts et que l'option écartée avait des mérites ; elle explique pourquoi, dans ce contexte, la balance penche d'un côté. Quand les critères sont nombreux, un petit tableau de comparaison aide, à condition de ne pas transformer un jugement en addition de notes faussement précise.

## La décision et ses conséquences

La décision s'énonce en une ou deux phrases claires, à la voix active : « Nous adoptons… », « Nous n'utiliserons pas… ». On évite les formulations molles (« il serait souhaitable d'envisager ») qui laissent chacun libre d'interpréter. Si la décision comporte des limites, on les précise : périmètre (un seul module, une seule équipe), durée (pour l'expérimentation des trois prochains mois), conditions.

Les conséquences doivent inclure les mauvaises. Toute décision d'architecture a un coût, et l'écrire noir sur blanc a deux vertus : cela montre que l'option a été choisie en connaissance de cause, et cela prépare les actions nécessaires (surveillance supplémentaire, formation, règle de revue). Une bonne pratique consiste à ajouter des **conditions de réexamen** : les signaux qui indiqueraient que la décision n'est plus adaptée. « Réexaminer si le volume dépasse dix mille messages par seconde » transforme une décision figée en hypothèse surveillée.

## Le cycle de vie d'une ADR

Une ADR passe par des statuts : **proposée** pendant la discussion, puis **acceptée** ou **rejetée**, et plus tard éventuellement **dépréciée** ou **remplacée** par une ADR plus récente. La règle essentielle est l'**immuabilité** : une fois acceptée, une ADR ne se réécrit pas. Si la décision change, on rédige une nouvelle ADR qui explique le nouveau contexte, et l'on marque l'ancienne comme remplacée, avec un lien dans les deux sens. Le journal des ADR forme ainsi une histoire de l'architecture, où l'on voit non seulement l'état actuel mais aussi le chemin parcouru. On corrige une faute de frappe, pas une décision.

Les ADR rejetées se conservent aussi. Elles évitent de reproposer tous les six mois la même idée, et, si quelqu'un la repropose, elles montrent quels arguments il faudra dépasser.

## Où et comment les tenir

La pratique la plus efficace consiste à stocker les ADR dans le dépôt de code, sous forme de fichiers Markdown numérotés, par exemple dans `docs/adr/`. Elles sont alors versionnées avec le code, visibles par les développeurs là où ils travaillent, et soumises au même processus de revue : une ADR proposée est une demande de fusion, et la discussion a lieu dans les commentaires de revue. Le statut passe à « acceptée » au moment de la fusion. Pour des décisions qui touchent plusieurs dépôts, un dépôt dédié aux décisions transverses fait l'affaire. De petits outils en ligne de commande génèrent les fichiers à partir d'un modèle et tiennent un index à jour.

L'ADR se distingue de la **RFC** (Request For Comments) en usage dans de nombreuses organisations. La RFC est une proposition détaillée, soumise à une large consultation avant une décision importante ; l'ADR est la trace concise de la décision prise. Les deux se combinent bien : la discussion se fait sur la RFC, et sa conclusion est consignée dans une ADR qui y renvoie.

## Quelles décisions méritent une ADR

Toutes les décisions ne méritent pas d'être enregistrées. Une décision mérite une ADR quand elle est **structurante** (elle contraint de nombreuses décisions futures), **coûteuse à inverser** (choix d'une base de données, d'un style de communication, d'un découpage en services), **débattue** (des personnes compétentes ont défendu des options différentes) ou **surprenante** (un nouvel arrivant la jugera probablement étrange). Le choix d'une bibliothèque de dates n'en mérite généralement pas ; le choix de passer à une architecture événementielle, ou d'y renoncer, certainement. Le critère le plus simple reste la question : « dans un an, quelqu'un se demandera-t-il pourquoi ? ».

Les décisions frontend sont concernées au même titre que les autres : stratégie de gestion de l'état, adoption d'un monorepo, choix entre rendu côté serveur et rendu côté client, adoption de micro-frontends au sens du chapitre 54, politique de compatibilité des navigateurs.

## Convaincre avec une ADR

Une ADR proposée est aussi un outil de persuasion, et sa rédaction obéit alors à quelques principes. Le lecteur est souvent pressé : la décision proposée et sa justification principale doivent apparaître dès les premières lignes. Les arguments gagnent à être reliés aux préoccupations de ceux qui décideront : un responsable de produit sera sensible aux délais de livraison, un responsable de sécurité au risque, un responsable financier au coût d'exploitation. Les données valent mieux que les opinions : une mesure, un prototype, un essai limité dans le temps sont plus persuasifs qu'une conviction. Enfin, reconnaître ouvertement les inconvénients de sa propre proposition renforce la confiance au lieu de l'affaiblir, et proposer une décision réversible ou limitée dans le temps facilite souvent l'accord.

Il faut aussi associer tôt les personnes concernées. Une ADR découverte au moment de la revue suscite des objections de principe ; une ADR rédigée après avoir écouté les réserves des uns et des autres les intègre déjà dans les options et les conséquences.

## Pièges courants

Le premier piège est l'**ADR rédigée après coup** pour justifier une décision déjà imposée : elle ne présente qu'une option et n'apporte aucune information. Le deuxième est l'**ADR fleuve**, qui se transforme en document de conception de quinze pages que personne ne lit. Le troisième est l'**excès** : une ADR pour chaque petite décision noie les décisions importantes et décourage l'équipe. Le quatrième est l'**ADR modifiée en place**, qui efface l'historique et rend impossible de comprendre ce qui avait été décidé à l'époque. Le dernier est l'**ADR orpheline**, rangée dans un outil que personne ne consulte : tenir les ADR dans le dépôt et y renvoyer depuis le code ou la documentation d'accueil évite cet écueil.

<aside class="key-takeaways">

Une ADR consigne une décision d'architecture significative avec son contexte, les options considérées, la décision et ses conséquences, pour qu'on sache plus tard pourquoi elle a été prise et quand la réexaminer. Le contexte, factuel et chiffré, ne présuppose pas la solution ; les options incluent le statu quo et sont présentées honnêtement ; les conséquences mentionnent les coûts et des conditions de réexamen. Une ADR acceptée est immuable : on la remplace par une nouvelle, et l'on garde aussi les ADR rejetées. On les stocke dans le dépôt, on les fait relire comme du code, et on les réserve aux décisions structurantes, coûteuses à inverser, débattues ou surprenantes.

</aside>
