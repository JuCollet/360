---
number: 90
title: "Monorepos : outils et compromis"
goal: "Comprendre Nx, Turborepo, le cache de build et les frontières entre packages."
part: "IX"
---

Une organisation qui développe plusieurs applications et bibliothèques doit décider où vit leur code : chacun dans son dépôt, ou tous dans un seul. Le second choix, le **monorepo**, s'est répandu des très grandes entreprises jusqu'aux petites équipes frontend, portées par des outils comme Nx et Turborepo. Il apporte des changements atomiques et un partage de code sans friction, mais il ne passe l'échelle qu'avec un outillage qui sait ne reconstruire et ne tester que ce qui a changé. Ce chapitre présente les compromis, les espaces de travail, le graphe de projets, le cache de construction, l'exécution limitée aux projets touchés annoncée au chapitre 86, puis les frontières entre packages, le versionnement et la CI.

## Monorepo, polyrepo et monolithe

Un **monorepo** est un dépôt unique qui contient plusieurs projets distincts : des applications, des services, des bibliothèques partagées, chacun avec ses propres dépendances, ses tâches de construction et souvent son propre cycle de déploiement. L'organisation inverse, le **polyrepo**, donne à chaque projet son dépôt. Il ne faut pas confondre monorepo et monolithe (chapitre 46) : le monolithe est une architecture d'exécution, un seul déployable ; le monorepo est une organisation du code source. Un monorepo peut contenir vingt microservices déployés séparément, et un monolithe peut très bien vivre seul dans son dépôt. À l'inverse, un dépôt unique où tout dépend de tout, sans structure, n'est pas un monorepo réussi mais un monolithe déguisé.

## Ce que le monorepo apporte

Le premier avantage est le **changement atomique**. Modifier l'API d'une bibliothèque et tous ses consommateurs se fait dans une seule demande de fusion, relue et testée d'un bloc. En polyrepo, le même changement demande de publier une nouvelle version de la bibliothèque, puis d'ouvrir une demande de fusion dans chaque dépôt consommateur, souvent sur des semaines, pendant lesquelles plusieurs versions coexistent.

Le deuxième avantage est le **partage de code** sans cérémonie : une fonction utilitaire, un type, un composant d'interface se placent dans un package interne et s'importent immédiatement, sans registre ni publication. Le troisième est la **cohérence** : une seule version de chaque dépendance externe, une seule configuration de linter, de formatage, de TypeScript et de tests, une seule façon de lancer les tâches. Le quatrième est la **visibilité** : on voit qui utilise une bibliothèque avant de la modifier, et une refactorisation globale, comme le renommage d'une fonction très utilisée, se fait avec les outils de l'éditeur et se vérifie par la CI.

## Ce qu'il coûte

Ces avantages ont un prix. Sans outillage, la **CI devient lente** : chaque demande de fusion reconstruit et teste tout le dépôt, même pour une faute de frappe dans une application isolée. Le **dépôt grossit** et les clones, l'indexation de l'éditeur et certaines commandes Git ralentissent ; les clones partiels et l'extraction clairsemée du chapitre 89 deviennent utiles. Les **droits d'accès** sont plus difficiles à cloisonner : un dépôt donne en général accès à tout son contenu, ce qui ne convient pas si certaines équipes ne doivent pas voir certains projets.

Surtout, le monorepo rend le **couplage facile**. Puisque tout est importable, rien n'empêche une application d'aller chercher un fichier interne d'une autre, ou une bibliothèque de bas niveau d'importer du code métier. Sans règles explicites, on obtient un graphe de dépendances enchevêtré, où chaque modification déclenche la reconstruction de presque tout et où plus personne ne sait ce qu'il peut changer sans risque. Enfin, la **propriété** du code se dilue si l'on ne déclare pas quelle équipe est responsable de quel répertoire. Un monorepo réussi est donc avant tout une question d'outillage et de discipline.

## Les espaces de travail

La base technique d'un monorepo JavaScript est l'**espace de travail** (workspace) du gestionnaire de paquets : npm, pnpm et Yarn savent traiter plusieurs packages d'un même dépôt comme un ensemble. Chaque package a son propre `package.json` ; le fichier racine déclare où les trouver ; l'installation est faite une fois pour tout le dépôt, avec un seul fichier de verrouillage.

```javascript
depot/
├── package.json          espaces de travail, outils communs
├── pnpm-workspace.yaml   apps/* et packages/*
├── pnpm-lock.yaml        un seul verrouillage
├── apps/
│   ├── boutique/         application React
│   └── backoffice/       application React
└── packages/
    ├── ui/               composants du design system
    ├── api-client/       client typé de l'API
    └── utils/            fonctions partagées
```

Un package en consomme un autre en le déclarant comme dépendance avec le protocole de l'espace de travail, par exemple `"@depot/ui": "workspace:*"`. Le gestionnaire crée alors un lien symbolique dans `node_modules` vers le dossier du package, si bien qu'une modification de `packages/ui` est visible immédiatement dans l'application. pnpm est particulièrement adapté aux monorepos : son stockage par empreinte partage les fichiers entre projets, et sa structure stricte de `node_modules` empêche un package d'importer une dépendance qu'il n'a pas déclarée, une **dépendance fantôme** qui fonctionne par hasard jusqu'au jour où elle casse.

Les autres écosystèmes ont leurs équivalents : les projets multi-modules de Maven et de Gradle pour Java, les espaces de travail de Cargo pour Rust, les modules de Go. Le principe est le même : plusieurs unités de construction, un dépôt, un outil qui connaît leurs relations.

## Le graphe de projets

Les dépendances déclarées entre packages forment un **graphe de projets** orienté, qui doit être acyclique. Ce graphe est l'information centrale de tout outil de monorepo. Il permet d'ordonner les tâches : `utils` doit être construit avant `api-client`, qui doit l'être avant `boutique`. Il permet de paralléliser : `ui` et `api-client`, indépendants l'un de l'autre, se construisent en même temps. Et il permet de raisonner sur l'impact d'un changement : modifier `utils` affecte tous les projets qui en dépendent, directement ou non.

```javascript
          utils
          /    \
     ui        api-client
      | \       /    |
      |  boutique    |
       \             |
        backoffice ──┘

modifier ui      → ui, boutique, backoffice
modifier utils   → tout le graphe
modifier boutique → boutique seule
```

Ce raisonnement est le même que celui du graphe de dépendances de Terraform (chapitre 88) ou de l'ordonnancement d'une feuille de calcul : chaque nœud se recalcule quand l'un de ses prédécesseurs change, et seulement dans ce cas.

## Orchestrer les tâches

Un outil d'orchestration comme Turborepo ou Nx exécute les tâches de chaque package (`build`, `test`, `lint`, `typecheck`) dans le bon ordre et en parallèle. La configuration déclare, pour chaque tâche, ses dépendances et ses sorties.

```json
{
  "tasks": {
    "build": {
      "dependsOn": ["^build"],
      "outputs": ["dist/**"]
    },
    "test": {
      "dependsOn": ["build"],
      "inputs": ["src/**", "tests/**"]
    },
    "lint": {}
  }
}
```

La notation `^build` signifie « la tâche `build` de tous les packages dont je dépends doit être terminée avant ». Une seule commande, comme `turbo run build test lint`, lance alors l'ensemble en respectant le graphe et en occupant tous les cœurs disponibles. Sans cet outil, on écrit des scripts qui enchaînent les packages à la main, dans un ordre figé et sans parallélisme.

## Le cache de construction

L'idée qui rend un grand monorepo praticable est le **cache de construction**. Une tâche déterministe produit toujours la même sortie pour les mêmes entrées. L'outil calcule donc une **empreinte des entrées** de chaque tâche : contenu des fichiers sources du package, empreintes des sorties de ses dépendances, version des outils, fichier de verrouillage, variables d'environnement déclarées comme pertinentes, configuration de la tâche. Si une tâche de même empreinte a déjà été exécutée, l'outil ne la relance pas : il restitue les fichiers produits et rejoue les journaux affichés à l'époque. C'est la mémoïsation du chapitre 61 appliquée à des processus entiers, et le même principe que le cache de couches d'un Dockerfile (chapitre 83).

Le cache est d'abord **local**, dans un répertoire du poste. Il devient vraiment puissant quand il est **distant** et partagé : la CI exécute la construction de la branche principale, en publie les résultats dans le cache distant, et le développeur qui récupère cette branche obtient instantanément les sorties de tous les packages qu'il n'a pas modifiés. Une tâche de plusieurs minutes devient un téléchargement de quelques secondes.

Le cache exige de la rigueur. Une tâche **non déterministe**, qui écrit la date de construction dans un fichier ou dépend de l'ordre de parcours d'un répertoire, produit des empreintes de sortie différentes à chaque fois et invalide toute la chaîne en aval. Une **entrée non déclarée**, typiquement une variable d'environnement lue par le bundler, est plus grave : deux constructions avec des valeurs différentes partagent la même empreinte, et le cache restitue un résultat faux, par exemple une application construite pour la préproduction déployée en production. Les outils proposent un mode strict qui n'expose aux tâches que les variables explicitement déclarées. Enfin, le cache distant est une surface d'attaque : quiconque peut y écrire peut empoisonner les constructions des autres. On limite donc l'écriture à la CI de confiance, et l'on signe les entrées quand l'outil le permet.

## Ne traiter que ce qui a changé

Le cache évite de refaire un travail déjà fait ; la sélection des **projets touchés** (affected) évite même de le considérer. L'outil compare la branche courante à sa base de fusion avec la branche principale, liste les fichiers modifiés, en déduit les packages qui les contiennent, puis ajoute tous les packages qui en dépendent dans le graphe. Seuls ces projets sont construits, testés et analysés.

```bash
$ npx nx affected -t lint test build --base=origin/main
$ npx turbo run test --filter="...[origin/main]"
```

Dans la seconde commande, le filtre `...[origin/main]` sélectionne les packages modifiés depuis `origin/main` ainsi que leurs dépendants. Ce sont les **tests ciblés** annoncés au chapitre 86 : une correction dans l'application de back-office ne relance pas les tests de la boutique. La limite vient des **fichiers globaux** : une modification du fichier de verrouillage, de la configuration TypeScript racine ou de la configuration de l'outil touche, par prudence, tous les projets. C'est correct, mais cela rappelle de garder ces fichiers stables et de grouper les mises à jour de dépendances.

Les deux mécanismes se combinent. La sélection des projets touchés réduit le périmètre ; le cache évite de recalculer, dans ce périmètre, ce qui l'a déjà été sur une autre branche ou par un collègue. Certains outils vont plus loin avec l'**exécution distribuée**, qui répartit les tâches d'une même exécution sur plusieurs machines de CI en respectant le graphe.

## Nx, Turborepo et les autres

**Turborepo** se concentre sur l'orchestration et le cache : une configuration courte, ajoutée à des espaces de travail existants, sans changer la façon d'écrire les packages. **Nx** couvre un périmètre plus large : un graphe de projets calculé à partir des imports réels et visualisable, des greffons qui configurent automatiquement les tâches des outils courants, des générateurs qui créent des applications et des bibliothèques selon les conventions du dépôt, des **règles de frontières** entre projets et l'exécution distribuée. Le choix dépend de l'ampleur du dépôt et du degré de structure souhaité.

D'autres outils existent. Bazel et ses successeurs, venus des très grands dépôts, offrent des constructions hermétiques et reproductibles pour de nombreux langages, au prix d'une configuration exigeante. Gradle gère les projets multi-modules Java avec un cache de construction similaire. Lerna, longtemps utilisé dans l'écosystème JavaScript, se limite aujourd'hui surtout à la publication. Les principes restent les mêmes : un graphe, des entrées déclarées, un cache, une exécution limitée aux projets touchés.

## Les frontières entre packages

Le couplage facile est le principal risque du monorepo ; les frontières explicites en sont le remède. La première frontière est l'**API publique** de chaque package : seul son point d'entrée est importable, jamais ses fichiers internes. Le champ `exports` de `package.json` le garantit côté exécution : une importation du type `@depot/ui/src/interne/Bouton` échoue, comme l'accès à un membre privé d'une classe. Le package choisit ce qu'il expose et peut réorganiser le reste librement, ce qui rejoint la notion de module profond et de couplage maîtrisé du chapitre 47.

La deuxième frontière porte sur les **directions de dépendance**. On classe les projets par types, par exemple application, fonctionnalité, interface, accès aux données et utilitaires, et l'on autorise seulement certaines directions : une application peut dépendre d'une fonctionnalité, une fonctionnalité de l'interface et des utilitaires, mais un utilitaire ne dépend de rien de métier et une bibliothèque d'interface ne fait aucun appel réseau. Nx exprime ces règles par des étiquettes posées sur les projets et une règle de linter qui fait échouer la CI en cas d'import interdit ; ailleurs, des outils d'analyse des dépendances jouent le même rôle. On retrouve la règle de dépendance de la clean architecture (chapitre 50) et les contextes délimités du chapitre 51, cette fois vérifiés par la machine.

La troisième frontière est l'**absence de cycle**. Deux packages qui dépendent l'un de l'autre ne forment plus qu'un seul module de fait, impossible à construire dans un ordre défini. Le remède habituel est d'extraire la partie commune dans un troisième package. Enfin, la **propriété** se déclare dans un fichier `CODEOWNERS`, qui associe chaque répertoire à une équipe : la plateforme demande automatiquement sa relecture pour toute modification qui la concerne.

## Versionnement et publication

Les packages internes, consommés seulement à l'intérieur du dépôt, n'ont pas besoin de version : ils sont toujours utilisés à l'état courant, ce qui est précisément l'intérêt du monorepo. Pour les packages publiés vers un registre, deux stratégies existent. Le **versionnement unique** donne la même version à tous les packages à chaque publication : simple, mais il publie des versions sans changement. Le **versionnement indépendant** fait évoluer chaque package selon ses propres changements, ce qui demande un outil pour calculer les versions et les journaux de modifications. Des outils comme Changesets demandent à chaque demande de fusion de déclarer les packages modifiés et la nature du changement (correctif, ajout, rupture), puis calculent les nouvelles versions et publient au moment voulu.

Pour les **dépendances externes**, la règle la plus saine est une **version unique** par dépendance dans tout le dépôt : une seule version de React, une seule de TypeScript. Deux versions de React dans la même application provoquent des erreurs déroutantes, comme des hooks qui ne fonctionnent plus parce que deux instances coexistent. Les gestionnaires et des outils dédiés permettent de vérifier cette règle et de mettre à jour une dépendance partout en une seule demande de fusion, ce qui est d'ailleurs l'un des grands gains du monorepo.

## La CI d'un monorepo

La CI d'un monorepo combine tout ce qui précède. Elle récupère un historique suffisant pour calculer la base de fusion, ce qui interdit les clones trop superficiels ; elle restaure le cache distant ; elle exécute lint, vérification des types, tests et construction sur les seuls projets touchés, en parallèle ; elle publie les nouveaux résultats dans le cache. Sur la branche principale, chaque application touchée produit son artefact, construit une fois et promu entre environnements (chapitre 86), et se déploie indépendamment des autres. Le déploiement suit donc le graphe lui aussi : une modification de la seule application de back-office ne redéploie pas la boutique.

Deux précautions complètent le dispositif. La file de fusion (chapitres 86 et 89) est encore plus utile dans un monorepo, où de nombreuses demandes de fusion arrivent en parallèle. Et une exécution complète, sans filtre ni cache, lancée régulièrement, par exemple chaque nuit, détecte les erreurs que la sélection aurait manquées à cause d'une entrée non déclarée.

## Pièges courants

Le premier piège est d'adopter un monorepo **sans outillage**, ce qui rend chaque demande de fusion lente. Le deuxième est l'**entrée non déclarée** dans le cache, qui restitue des résultats faux. Le troisième est l'**import profond** dans les fichiers internes d'un autre package, qui recrée un couplage invisible. Le quatrième est le **package fourre-tout**, un « commun » ou « partagé » dont tout dépend et que tout le monde modifie, si bien que chaque changement touche le dépôt entier. Le cinquième est la **dépendance fantôme**, qui fonctionne par hasard grâce au hissage des paquets. Le sixième est d'autoriser **plusieurs versions** d'une même bibliothèque majeure. Le septième est l'absence de **propriété déclarée**, qui laisse des répertoires sans responsable. Le dernier est de confondre monorepo et monolithe, en déployant ensemble des applications qui pourraient être indépendantes.

## Côté frontend

Le monorepo est aujourd'hui très courant côté frontend, souvent pour trois raisons. La première est le **design system** : les composants vivent dans un package interne consommé par plusieurs applications, et une modification d'un bouton se vérifie immédiatement dans toutes, avec les tests de régression visuelle du chapitre 86. La deuxième est le **partage de types** entre frontend et backend Node, ou d'un client d'API généré à partir du contrat de l'API : une rupture de contrat se voit à la compilation, dans la même demande de fusion. La troisième est la cohabitation de plusieurs applications, éventuellement assemblées en micro-frontends (chapitre 54), qui gardent des déploiements indépendants tout en partageant outillage et dépendances.

Pour les packages internes, deux approches existent. Les **packages construits** produisent un dossier compilé que les applications consomment, ce qui profite au cache mais ajoute une étape. Les **packages en source**, dont le point d'entrée pointe directement vers les fichiers TypeScript, sont compilés par le bundler de l'application : plus simples et plus rapides en développement, ils reportent le coût de compilation sur chaque application. Les **références de projets** de TypeScript permettent de vérifier les types package par package, de façon incrémentale, au lieu de tout recompiler. Enfin, la règle d'API publique s'applique aussi à l'éditeur : configurer les alias de chemins pour pointer vers les points d'entrée des packages, jamais vers leurs dossiers internes, évite que l'autocomplétion propose des imports qui contournent les frontières.

<aside class="key-takeaways">

Un monorepo réunit plusieurs projets dans un dépôt ; c'est une organisation du code, pas une architecture d'exécution, et il ne doit pas devenir un monolithe déguisé. Il apporte changements atomiques, partage de code, cohérence des dépendances et de l'outillage, et visibilité ; il coûte en temps de CI, en taille de dépôt, en cloisonnement des droits, et rend le couplage facile. Les espaces de travail du gestionnaire de paquets relient les packages ; le graphe de projets, acyclique, permet d'ordonner, de paralléliser et de mesurer l'impact d'un changement. Turborepo et Nx orchestrent les tâches, déclarées avec leurs dépendances et leurs sorties. Le cache de construction restitue les résultats d'une tâche dont l'empreinte des entrées est connue, localement ou à distance, à condition que les tâches soient déterministes et toutes les entrées déclarées. La sélection des projets touchés limite le travail aux packages modifiés et à leurs dépendants. Les frontières reposent sur une API publique par package, des directions de dépendance vérifiées automatiquement, l'absence de cycle et une propriété déclarée. Packages internes sans version, version unique des dépendances externes, CI qui combine projets touchés, cache, parallélisme et déploiements indépendants complètent le dispositif.

</aside>
