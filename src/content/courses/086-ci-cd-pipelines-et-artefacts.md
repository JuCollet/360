---
number: 86
title: "CI/CD : pipelines et artefacts"
goal: "Comprendre ce qui se passe entre un merge et la mise en production."
part: "IX"
---

Entre le moment où une modification est fusionnée et celui où elle tourne en production, une suite d'étapes doit se produire : compiler, tester, analyser, empaqueter, publier, déployer. Faites à la main, ces étapes sont lentes, oubliées une fois sur dix et différentes selon la personne qui les exécute. Un **pipeline CI/CD** les automatise et les rend reproductibles. Ce chapitre précise ce que recouvrent intégration, livraison et déploiement continus, décrit les étapes d'un pipeline et la notion d'artefact, puis les leviers de rapidité, la sécurité de la chaîne, la promotion entre environnements et les pratiques de branches qui rendent le tout efficace.

## Intégration, livraison et déploiement continus

L'**intégration continue** (CI) consiste à fusionner souvent, au moins une fois par jour, les modifications de chacun dans la branche principale, chaque fusion étant vérifiée automatiquement par une construction et des tests. Elle répond à un problème ancien : des branches qui vivent des semaines divergent, et leur fusion tardive produit des conflits et des régressions que personne ne sait plus attribuer. Avec des intégrations fréquentes et vérifiées, une régression est détectée dans l'heure, quand la modification fautive est petite et fraîche dans les esprits.

La **livraison continue** (CD, pour continuous delivery) prolonge l'idée : chaque version qui passe le pipeline est **prête à être déployée** en production, et le déploiement se fait d'un geste, souvent une approbation. Le **déploiement continu** (continuous deployment) supprime ce geste : toute version qui passe tous les contrôles part en production sans intervention humaine. Les deux partagent l'abréviation CD, ce qui entretient la confusion. Le déploiement continu exige une confiance élevée dans les tests et des mécanismes de retour en arrière rapides (chapitre 87) ; beaucoup d'équipes s'arrêtent volontairement à la livraison continue.

L'enjeu commun est la **taille des lots**. Déployer une modification à la fois rend chaque déploiement petit, compréhensible et facile à annuler ; déployer trois mois de travail d'un coup en fait un événement risqué, qu'on repousse, ce qui grossit encore le lot suivant.

## Les étapes d'un pipeline

Un pipeline est une suite d'étapes, certaines en parallèle, déclenchées par un événement : une poussée sur une branche, l'ouverture d'une demande de fusion, une étiquette de version.

```javascript
  poussée ─► installation ─┬─► lint et types ──┐
                           ├─► tests unitaires ├─► construction
                           └─► analyse deps ───┘        │
                                                         ▼
     déploiement ◄─ tests d'intégration ◄─ image + analyse
     (test, puis production)               publication
```

Chaque étape doit pouvoir **échouer et arrêter** la suite : un pipeline n'a de valeur que s'il bloque une version défectueuse. On place les vérifications rapides et fréquemment en échec, comme le lint et les tests unitaires, au début, pour donner une réponse en quelques minutes ; les étapes lentes, comme les tests de bout en bout, viennent ensuite. Les étapes indépendantes s'exécutent en parallèle.

## Un exemple de pipeline

Les outils de CI décrivent le pipeline dans un fichier versionné avec le code. Voici un pipeline au format de GitHub Actions, que GitLab CI ou Jenkins expriment de façon voisine.

```yaml
name: ci
on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read

jobs:
  verifier:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-java@v4
        with: { distribution: temurin, java-version: "21",
                cache: maven }
      - run: ./mvnw -B verify

  image:
    needs: verifier
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-24.04
    permissions: { contents: read, packages: write,
                   id-token: write }
    steps:
      - uses: actions/checkout@v4
      - run: hadolint Dockerfile
      - uses: docker/setup-buildx-action@v3
      - run: |
          docker buildx build --push \
            --cache-from type=gha --cache-to type=gha,mode=max \
            -t registre.exemple.test/api:${GITHUB_SHA} .
      - run: |
          trivy image --exit-code 1 --severity CRITICAL \
            registre.exemple.test/api:${GITHUB_SHA}
```

Le premier travail vérifie chaque demande de fusion ; le second, seulement sur la branche principale, construit, analyse et publie l'image. On y retrouve les éléments annoncés au chapitre 83 : hadolint vérifie le Dockerfile, buildx construit avec un cache conservé entre deux exécutions, et Trivy fait échouer le pipeline si l'image contient une vulnérabilité critique. Les **permissions** sont réduites au strict nécessaire, travail par travail.

## L'artefact : construire une fois, déployer partout

Le produit d'un pipeline est un **artefact** : une image de conteneur, une archive Java, un paquet npm, un dossier de fichiers statiques. La règle centrale est de **construire une seule fois** et de promouvoir ce même artefact d'environnement en environnement. Reconstruire pour la production, même à partir du même commit, produit un artefact différent : une dépendance a pu changer, un outil a pu être mis à jour. Ce qu'on a testé n'est alors plus ce qu'on déploie.

L'artefact porte donc un identifiant **immuable** et traçable. Pour une image, on l'étiquette avec l'empreinte du commit et, le cas échéant, un numéro de version sémantique, et on la déploie par son empreinte de contenu (chapitre 82). Une étiquette qu'on déplace, comme `latest` ou `prod`, ne dit pas quelle version tourne. Les artefacts sont stockés dans un **registre** ou un dépôt d'artefacts, avec une politique de conservation qui garde les versions déployées et purge les autres. La configuration propre à chaque environnement reste hors de l'artefact et lui est fournie à l'exécution, comme l'ont montré les chapitres 83 et 85.

## Un pipeline rapide

Un pipeline lent change les comportements : on attend, on enchaîne les modifications sans attendre le résultat, on finit par fusionner sans regarder. L'objectif courant est une réponse en **moins de dix minutes** pour une demande de fusion. Plusieurs leviers y contribuent. Le **cache des dépendances**, indexé par l'empreinte du fichier de verrouillage, évite de tout retélécharger. Le **cache des couches** d'image évite de reconstruire ce qui n'a pas changé. Le **parallélisme** répartit les étapes indépendantes, et une suite de tests longue peut être découpée en fragments exécutés sur plusieurs machines. Les **tests ciblés** n'exécutent que ce qui est concerné par la modification, ce que les outils de monorepo savent calculer (chapitre 90). Enfin, l'annulation des exécutions périmées arrête l'analyse d'un commit dès qu'un plus récent est poussé sur la même branche.

## Les vérifications de qualité

Le cœur de la CI est la suite de tests, organisée selon la **pyramide des tests** : beaucoup de tests unitaires, rapides et précis ; moins de tests d'intégration, qui vérifient l'application contre de vrais services démarrés par des conteneurs (chapitre 84) ; quelques tests de bout en bout, lents et plus fragiles, réservés aux parcours critiques. S'y ajoutent le lint, la vérification des types, le formatage et l'analyse statique, qui détectent sans exécution des catégories entières d'erreurs. La **couverture de code** est un indicateur utile pour repérer les zones jamais testées, mais un mauvais objectif : une couverture élevée obtenue par des tests sans assertion ne protège de rien.

Un **test instable**, qui échoue de temps en temps sans raison liée au code, est plus nuisible qu'il n'y paraît : l'équipe apprend à relancer le pipeline sans lire l'erreur, et le jour où l'échec est réel, il passe inaperçu. On le met en quarantaine et on le corrige rapidement, souvent en supprimant une dépendance au temps, à l'ordre d'exécution ou à un service extérieur.

## La sécurité de la chaîne

Le pipeline a accès au code, aux secrets de publication et souvent à la production : c'est une cible de choix, comme l'a montré le chapitre 35. Plusieurs pratiques le protègent.

- **Analyser** les dépendances (vulnérabilités connues, licences), le code (analyse statique de sécurité), les images (Trivy) et le dépôt lui-même, à la recherche de secrets commis par erreur.
- **Produire** une nomenclature logicielle de chaque artefact et le **signer**, pour que le déploiement puisse vérifier qu'il provient bien du pipeline.
- **Éviter les secrets à longue durée de vie** : plutôt qu'une clé d'accès au cloud stockée dans l'outil de CI, le pipeline obtient un jeton OIDC à durée courte, que le fournisseur cloud échange contre des droits temporaires limités à ce dépôt et à cette branche (chapitre 34).
- **Épingler les actions** et outils tiers par empreinte de commit plutôt que par une étiquette déplaçable, qu'un attaquant ayant compromis le projet pourrait réécrire.
- **Ne jamais exécuter le code d'une contribution externe avec des secrets** : une demande de fusion venue d'un dépôt dérivé peut modifier le pipeline ou les tests pour exfiltrer ce qu'elle trouve.
- **Protéger les exécuteurs** : une machine auto-hébergée qui exécute successivement des travaux de projets différents peut conserver des fichiers ou des processus d'un travail à l'autre ; on préfère des machines éphémères.

## Les environnements et la promotion

Après publication, l'artefact traverse des **environnements** : intégration ou test, préproduction, production. Chaque passage est une **promotion** du même artefact, déclenchée automatiquement ou après une **approbation** manuelle. L'environnement de préproduction doit ressembler le plus possible à la production, en configuration comme en volume de données, sans quoi il rassure à tort. Les migrations de base de données se jouent avant ou pendant le déploiement et doivent rester compatibles avec la version précédente de l'application, qui tourne encore pendant la transition (chapitre 24).

Deux modèles existent pour le déploiement lui-même. Dans le modèle **poussé**, le pipeline dispose d'identifiants sur l'environnement et y applique la nouvelle version. Dans le modèle **tiré**, le pipeline se contente de mettre à jour, dans un dépôt Git, la version souhaitée ; un agent installé dans l'environnement observe ce dépôt et applique le changement. C'est le principe du GitOps, que présente le chapitre 91, avec ArgoCD.

## Branches et flux de travail

La forme des branches conditionne l'efficacité de la CI. Le **développement sur tronc** (trunk-based development) fait vivre les branches quelques heures ou quelques jours au plus, fusionnées dans la branche principale après revue et vérification. Les fonctionnalités inachevées sont fusionnées désactivées, derrière un drapeau de fonctionnalité (chapitre 87). À l'opposé, des modèles à branches longues, avec une branche de développement et des branches de version, multiplient les fusions tardives et les conflits ; ils restent utiles pour un logiciel livré en plusieurs versions maintenues en parallèle, beaucoup moins pour un service en ligne.

La branche principale est **protégée** : pas de poussée directe, une demande de fusion vérifiée par la CI et relue. Quand plusieurs demandes sont fusionnées en même temps, chacune peut être verte isolément et l'ensemble rouge ; une **file de fusion** teste chaque demande combinée aux précédentes avant de l'intégrer. La règle d'or reste de **réparer immédiatement une branche principale cassée**, ou d'annuler la modification fautive, car tout le monde construit dessus.

## Mesurer la chaîne de livraison

Comment savoir si une chaîne de livraison s'améliore ? Les travaux de recherche du programme DORA ont dégagé quatre indicateurs, devenus une référence. La **fréquence de déploiement** compte combien de fois par jour, par semaine ou par mois on met en production. Le **délai de mise en production** mesure le temps entre un commit et son arrivée en production. Le **taux d'échec des changements** est la proportion de déploiements qui provoquent un incident ou un retour en arrière. Le **temps de restauration** mesure la durée nécessaire pour rétablir le service après un tel incident. Les deux premiers mesurent la vitesse, les deux derniers la stabilité, et l'observation clé de ces travaux est que les meilleures équipes progressent **sur les deux à la fois** : des déploiements petits et fréquents sont aussi plus sûrs, parce que chacun change peu de choses et s'annule facilement. Ces indicateurs servent à orienter les efforts d'une équipe, pas à comparer des équipes entre elles ni à évaluer des personnes, sans quoi ils seraient vite manipulés.

## Pièges courants

Le premier piège est le **pipeline trop lent**, qui pousse à le contourner. Le deuxième est de **reconstruire l'artefact pour chaque environnement**, ce qui déploie autre chose que ce qui a été testé. Le troisième est de **tolérer les tests instables** et le réflexe de relance. Le quatrième est de **stocker des clés permanentes** dans l'outil de CI, avec des droits larges. Le cinquième est la **dépendance à des actions tierces non épinglées**. Le sixième est de laisser la **branche principale rouge** pendant des heures. Le septième est un pipeline qui **diffère du poste de développement**, avec des scripts présents uniquement dans la configuration de la CI : les mêmes commandes, définies dans le projet, doivent pouvoir s'exécuter localement. Le dernier est de confondre **livraison et déploiement continus** dans les discussions, et de promettre l'un en n'ayant que l'autre.

## Côté frontend

Le pipeline d'une application frontend suit le même schéma : installation reproductible avec `npm ci`, lint et vérification des types, tests unitaires (Vitest ou Jest), construction, tests de bout en bout dans un vrai navigateur (Playwright ou Cypress), puis publication de l'artefact, une image nginx ou un dossier de fichiers statiques envoyé vers un stockage et un CDN. Les commandes vivent dans les scripts de `package.json`, si bien que le pipeline appelle `npm run lint` comme le ferait un développeur (chapitre 77), et leur code de retour non nul fait échouer l'étape.

Plusieurs pratiques sont propres au frontend. Un **environnement d'aperçu** par demande de fusion déploie la version modifiée à une adresse temporaire, que les relecteurs, designers ou responsables produit peuvent ouvrir avant la fusion. Un **budget de taille** fait échouer le pipeline si un fichier JavaScript dépasse un seuil, ce qui évite les régressions silencieuses de performance ; une mesure de type Lighthouse peut compléter ce contrôle. Les **tests de régression visuelle** comparent des captures d'écran des composants à des références. Enfin, la règle de l'artefact unique s'applique avec la configuration chargée à l'exécution, présentée au chapitre 83 : sans elle, il faudrait reconstruire l'application pour chaque environnement, et l'on ne déploierait plus ce qui a été testé.

<aside class="key-takeaways">

L'intégration continue fusionne souvent et vérifie chaque fusion automatiquement ; la livraison continue rend chaque version déployable d'un geste ; le déploiement continu supprime ce geste. Le pipeline enchaîne, avec arrêt au premier échec, des étapes rapides en tête (lint, types, tests unitaires) puis construction, analyse, publication et déploiement, en parallélisant ce qui est indépendant. On construit l'artefact une seule fois, avec un identifiant immuable (empreinte du commit, empreinte de contenu), et on promeut ce même artefact d'environnement en environnement, la configuration étant fournie à l'exécution. Caches de dépendances et de couches, parallélisme et tests ciblés visent une réponse en moins de dix minutes ; les tests suivent la pyramide, et les tests instables se corrigent vite. La chaîne se protège par l'analyse des dépendances et des images (Trivy, hadolint), la nomenclature et la signature, des jetons OIDC à durée courte, des actions épinglées et des exécuteurs éphémères. Le déploiement est poussé par le pipeline ou tiré par un agent (GitOps). Le développement sur tronc, avec des branches courtes, une branche principale protégée et réparée immédiatement, rend l'ensemble fluide.

</aside>
