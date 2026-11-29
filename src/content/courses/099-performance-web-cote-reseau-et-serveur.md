---
number: 99
title: "Performance web côté réseau et serveur"
goal: "Relier Core Web Vitals, TTFB, cache et architecture serveur."
part: "XI"
---

Une page web lente coûte des utilisateurs, des conversions et du référencement. On attribue souvent cette lenteur au JavaScript du navigateur, et c'est parfois vrai, mais une grande partie du temps se perd avant même que le premier octet n'arrive : résolution DNS, établissement des connexions, attente du serveur, téléchargement de ressources trop lourdes ou mal mises en cache. Ce chapitre relie les indicateurs que mesure le navigateur aux couches vues dans les parties consacrées au réseau, au backend et au cloud. Il part de ce que vit l'utilisateur, décompose le chargement étape par étape, puis passe en revue les leviers côté réseau et côté serveur : réduction des allers-retours, cache et CDN, compression, priorités de chargement et choix du mode de rendu.

## Ce que vit l'utilisateur : les indicateurs essentiels

Les navigateurs exposent un petit ensemble d'indicateurs centrés sur l'utilisateur, regroupés sous le nom de **Core Web Vitals**. Le **LCP** mesure le moment où le plus grand élément visible (image principale, bloc de titre) est affiché : c'est la réponse à « la page est-elle chargée ? ». L'**INP** mesure la réactivité : le délai entre une interaction (clic, frappe, toucher) et l'affichage suivant, en retenant l'une des pires interactions de la visite. Le **CLS** mesure la stabilité visuelle : la somme des déplacements inattendus de contenu, comme un bouton qui glisse quand une bannière se charge au-dessus.

Les seuils recommandés sont un LCP inférieur à 2,5 secondes, un INP inférieur à 200 millisecondes et un CLS inférieur à 0,1. Ils s'évaluent au **75e centile** des visites réelles, segmentées entre mobile et ordinateur : une page est jugée bonne si trois visites sur quatre au moins passent le seuil. D'autres indicateurs aident au diagnostic sans être des objectifs en soi : le **TTFB**, délai jusqu'au premier octet de la réponse, et le **FCP**, premier affichage de contenu.

## Données de laboratoire et données de terrain

Deux familles de mesures se complètent. Les **données de laboratoire** proviennent d'un chargement contrôlé : Lighthouse dans les outils de développement du navigateur ou en CI, WebPageTest avec une machine, un réseau et une localisation choisis. Elles sont reproductibles, détaillées et idéales pour comparer deux versions ou comprendre un problème, mais elles ne représentent qu'un appareil et un réseau. Les tests synthétiques du chapitre 96, qui rejouent un parcours à intervalles réguliers, appartiennent à cette famille.

Les **données de terrain** viennent de la supervision des utilisateurs réels du chapitre 96 : chaque navigateur mesure ses propres indicateurs, par exemple avec la bibliothèque web-vitals, et les envoie à un service de collecte. Elles reflètent la diversité réelle des téléphones, des réseaux et des pays, mais elles sont bruitées et arrivent après la mise en production. Les deux divergent souvent : un Lighthouse parfait sur une machine de développement rapide peut cohabiter avec un LCP de cinq secondes sur les téléphones d'entrée de gamme. Les objectifs se fixent sur le terrain ; le laboratoire sert à diagnostiquer et à empêcher les régressions.

## Décomposer le chargement

Le TTFB additionne plusieurs étapes vues dans la partie consacrée au réseau : résolution DNS (chapitre 5), établissement de la connexion TCP (chapitre 3), négociation TLS (chapitre 6), puis attente de la réponse du serveur. Chaque étape coûte au moins un aller-retour, et la latence domine sur mobile et à grande distance (chapitre 11). La commande `curl` du chapitre 81 permet de voir cette décomposition.

```bash
$ curl -s -o /dev/null -w "dns %{time_namelookup}\n\
tcp %{time_connect}\ntls %{time_appconnect}\n\
ttfb %{time_starttransfer}\ntotal %{time_total}\n" \
  https://www.exemple.test/
dns 0.028
tcp 0.061
tls 0.124
ttfb 0.512
total 0.538
```

Les temps sont cumulés : ici, 28 millisecondes de DNS, 33 de TCP, 63 de TLS, puis près de 400 millisecondes d'attente du serveur. Le diagnostic se lit immédiatement : le réseau n'est pas en cause, c'est la génération de la page qui l'est. Dans le navigateur, l'onglet Réseau des outils de développement affiche la même décomposition pour chaque ressource, et l'API Navigation Timing la rend disponible à la supervision des utilisateurs réels.

## Réduire les allers-retours

Le premier levier réseau est de **réutiliser les connexions**. Une connexion déjà établie évite le DNS, TCP et TLS ; les connexions persistantes de HTTP/1.1, puis le **multiplexage** de HTTP/2, qui fait passer de nombreuses requêtes en parallèle sur une seule connexion, réduisent fortement leur nombre (chapitre 7). Regrouper les ressources sur peu d'origines aide aussi : chaque nouveau domaine ajoute sa propre résolution et sa propre négociation.

HTTP/3, fondé sur QUIC au-dessus d'UDP, fusionne la poignée de main de transport et celle de TLS, supprime le blocage en tête de file de TCP et permet la reprise en zéro aller-retour pour un client déjà connu. Le gain est sensible sur les réseaux mobiles qui perdent des paquets. TLS 1.3 réduit déjà la négociation à un seul aller-retour.

Quand une origine tierce est inévitable (CDN d'images, service de polices), le navigateur peut ouvrir la connexion à l'avance avec une indication `<link rel="preconnect">`. Le code d'état **103 Early Hints** va plus loin : le serveur, ou le CDN, envoie immédiatement une réponse provisoire qui liste les ressources critiques, pendant qu'il prépare encore la page. Le navigateur commence ainsi à télécharger la feuille de style et les polices pendant l'attente du serveur.

## Le temps passé dans le serveur

Quand l'attente domine, l'enquête se poursuit côté serveur avec les outils de la partie consacrée à l'observabilité. L'en-tête **Server-Timing** permet au serveur de publier la décomposition de son propre temps, visible dans l'onglet Réseau du navigateur.

```javascript
HTTP/2 200
content-type: text/html; charset=utf-8
server-timing: auth;dur=12, db;dur=287;desc="catalogue",
               rendu;dur=64, cache;desc="miss"
```

Ici, la base de données prend l'essentiel du temps, et la page n'est pas servie depuis le cache. La trace distribuée du chapitre 97 donne le détail : requêtes N+1 (chapitre 20), index manquant (chapitre 14), appels en série vers des services qui pourraient être interrogés en parallèle, ensemble de connexions saturé. Les remèdes sont ceux des chapitres précédents : requêtes groupées, index, cache serveur (chapitre 44), travail lent déplacé dans une file (chapitre 42). Une règle simple guide les priorités : tout ce qui est calculé avant l'envoi du premier octet retarde l'ensemble de la page.

## Le cache HTTP et le CDN

Le meilleur aller-retour est celui qu'on n'a pas besoin de faire. Le cache HTTP et le CDN du chapitre 8 interviennent à deux niveaux. Les **fichiers à empreinte**, dont le nom contient un hachage de leur contenu, se mettent en cache pour un an avec la directive `immutable` : une nouvelle version change de nom, donc l'ancienne ne sera jamais servie à tort (chapitre 87). Le document HTML, lui, garde un nom fixe et une durée courte, ou une revalidation systématique.

```javascript
# Fichier à empreinte : un an, jamais revalidé
cache-control: public, max-age=31536000, immutable

# Document HTML : servi depuis le CDN 60 s,
# puis revalidé en arrière-plan pendant 10 min
cache-control: public, s-maxage=60,
               stale-while-revalidate=600
```

La directive `s-maxage` ne s'applique qu'aux caches partagés comme le CDN, et `stale-while-revalidate` permet de servir immédiatement une copie légèrement périmée pendant qu'une copie fraîche est récupérée. Une page publique peut ainsi être servie depuis un point de présence proche de l'utilisateur avec un TTFB de quelques dizaines de millisecondes, quelle que soit la charge de l'origine. L'indicateur à suivre est le **taux de succès du cache** du CDN : une clé de cache polluée par des paramètres de suivi ou par un cookie inutile peut le faire chuter. Les pages personnalisées restent servies par l'origine, mais leurs fragments communs peuvent souvent être mis en cache séparément.

## Envoyer moins d'octets

La **compression** des ressources textuelles (HTML, CSS, JavaScript, JSON, SVG) divise leur taille par trois à cinq. Brotli compresse mieux que gzip ; on compresse les fichiers statiques à l'avance au niveau maximal, lors de la construction, et les réponses dynamiques à un niveau modéré pour ne pas allonger le temps serveur. Les formats déjà compressés (images, vidéos, polices WOFF2) ne gagnent rien à l'être de nouveau.

Les **images** représentent souvent la majorité des octets et sont souvent l'élément du LCP. Les formats AVIF et WebP réduisent nettement leur poids ; l'attribut `srcset` laisse le navigateur choisir la taille adaptée à l'écran, et un service de redimensionnement à la volée, sur le CDN ou par une fonction (chapitre 93), évite de stocker toutes les variantes. Les dimensions déclarées (`width` et `height`, ou un rapport d'aspect en CSS) réservent l'espace et évitent les décalages comptés par le CLS. Pour les **polices**, un sous-ensemble limité aux caractères utilisés et `font-display: swap` évitent un texte invisible pendant le chargement. Enfin, le JavaScript se découpe par route pour que chaque page ne télécharge que ce qu'elle utilise. Chaque octet évité réduit aussi les frais de sortie du chapitre 95.

## Les priorités de chargement

Le navigateur ne peut afficher la page qu'après avoir reçu le HTML, les feuilles de style et les scripts qui bloquent le rendu : c'est le **chemin critique**. Le raccourcir consiste à ne garder bloquant que l'indispensable. Les scripts reçoivent l'attribut `defer`, ou `async` pour ceux qui sont indépendants ; le CSS strictement nécessaire au premier écran peut être intégré au HTML, le reste chargé ensuite. Les ressources découvertes tard, comme une image de fond déclarée dans une feuille de style ou une police référencée par le CSS, peuvent être annoncées tôt avec `<link rel="preload">`.

L'attribut `fetchpriority="high"` sur l'image du LCP la fait passer devant les autres ; à l'inverse, les images situées sous la ligne de flottaison se chargent à la demande avec `loading="lazy"`. Une erreur classique consiste à appliquer `loading="lazy"` à l'image principale, ce qui retarde précisément l'élément mesuré par le LCP. Ces indications sont des signaux de priorité, pas des ordres : en abuser revient à tout déclarer prioritaire, donc rien.

## Les modes de rendu et leur coût

Le choix du **mode de rendu** déplace le travail entre le serveur et le navigateur. Le **rendu côté client** envoie un HTML presque vide et un gros JavaScript qui récupère les données puis construit la page : le TTFB est excellent, mais le LCP attend le téléchargement, l'exécution et les appels d'API. Le **rendu côté serveur** produit le HTML complet à chaque requête : le contenu apparaît dès l'arrivée du document, mais le TTFB inclut la génération, et la page doit ensuite être **hydratée**, c'est-à-dire rendue interactive par le JavaScript, ce qui peut dégrader l'INP pendant les premières secondes.

La **génération statique** produit le HTML lors de la construction et le sert depuis le CDN : c'est le plus rapide pour un contenu identique pour tous, avec une régénération périodique pour les contenus qui changent. Le **rendu en flux** envoie d'abord l'en-tête de la page et ses parties rapides, puis les parties lentes au fil de leur disponibilité, ce qui améliore le TTFB et le premier affichage. Le rendu en **périphérie** (chapitre 92) rapproche le calcul de l'utilisateur, mais ne gagne rien si chaque requête doit ensuite interroger une base située sur un autre continent. Pour le rendu côté serveur en fonctions, le démarrage à froid s'ajoute au TTFB des premières requêtes et se voit directement dans le 75e centile du LCP.

## La réactivité et le serveur

L'INP dépend d'abord du fil principal du navigateur : une tâche longue de JavaScript retarde le traitement de l'interaction suivante (chapitre 74). Le serveur y contribue pourtant de deux façons. Une API lente rend lente toute interaction qui attend sa réponse avant de changer l'affichage ; d'où l'intérêt des retours immédiats (indicateur de chargement, mise à jour optimiste) qui affichent quelque chose sans attendre. Et une hydratation massive, provoquée par une page rendue côté serveur avec beaucoup de composants interactifs, occupe le fil principal au moment même où l'utilisateur commence à cliquer.

## Mesurer, suivre et protéger

La performance se dégrade progressivement, une dépendance ou une image à la fois. On la suit comme la fiabilité : un **SLI de chargement** compte les chargements dont le LCP est inférieur à 2,5 secondes, un SLI d'interaction les visites dont l'INP est bon, et un SLO fixe une cible au 75e centile, comme annoncé au chapitre 98. Les données de terrain se segmentent par type d'appareil, qualité de réseau, pays et route, car une moyenne globale masque les populations qui souffrent.

En amont, un **budget de performance** vérifié en CI (chapitre 86) bloque les régressions : poids maximal du JavaScript par route, score Lighthouse minimal sur quelques pages clés, nombre de requêtes. L'étiquette de version attachée aux mesures de terrain (chapitre 87) permet de relier une dégradation au déploiement qui l'a introduite.

```javascript
Étape du chargement   Indicateur      Levier principal
DNS, TCP, TLS         TTFB            connexions, HTTP/3, CDN
Attente du serveur    TTFB            cache, base, traces
Ressources critiques  FCP, LCP        compression, preload
Image principale      LCP             format, priorité
Réservation d'espace  CLS             dimensions déclarées
Fil principal         INP             tâches courtes
```

## Pièges courants

Le premier piège est d'optimiser le **score de laboratoire** plutôt que l'expérience réelle, mesurée sur le terrain au 75e centile. Le deuxième est de regarder la **moyenne**, qui cache la queue de distribution. Le troisième est de mettre en cache le HTML pour longtemps, ce qui sert d'anciennes références de fichiers après un déploiement, ou à l'inverse de ne pas mettre en cache les fichiers à empreinte. Le quatrième est de multiplier les **origines tierces** (polices, scripts de suivi, widgets), chacune avec sa connexion et son propre JavaScript. Le cinquième est le **chargement paresseux** appliqué à l'image principale. Le sixième est de choisir le rendu côté serveur ou en périphérie sans regarder où sont les données. Le dernier est de compresser au niveau maximal à chaque requête, ce qui allonge le temps serveur plus que cela n'économise de transfert.

## Côté frontend

Dans une application React, les leviers les plus rentables sont souvent architecturaux. La **cascade de requêtes** est l'ennemi principal : un composant parent récupère ses données, puis s'affiche, puis ses enfants déclenchent leurs propres appels, et ainsi de suite, chaque niveau ajoutant un aller-retour complet. On la casse en lançant les requêtes indépendantes en parallèle, en les déclenchant au niveau de la route plutôt que dans les composants profonds, ou en préchargeant les données au survol d'un lien avec la fonction `prefetchQuery` de TanStack Query.

Le découpage par route avec `lazy` et `Suspense` limite le JavaScript initial, et le préchargement du fragment de la page suivante au survol rend la navigation instantanée. Un BFF (chapitre 54) peut agréger plusieurs appels en un seul, sur la même origine, ce qui supprime à la fois des allers-retours et la pré-vérification CORS. Enfin, la bibliothèque web-vitals, branchée sur la télémétrie existante, fournit les données de terrain avec l'élément responsable du LCP et l'interaction responsable de l'INP, ce qui transforme un indicateur abstrait en tâche précise.

<aside class="key-takeaways">

Les Core Web Vitals mesurent ce que vit l'utilisateur : LCP sous 2,5 secondes, INP sous 200 millisecondes, CLS sous 0,1, au 75e centile des visites réelles. Le laboratoire diagnostique, le terrain fixe les objectifs. Le TTFB se décompose en DNS, TCP, TLS et attente du serveur, que `curl -w` et l'onglet Réseau rendent visibles. On réduit les allers-retours par la réutilisation des connexions, HTTP/2 et HTTP/3, preconnect et Early Hints ; on réduit l'attente du serveur avec Server-Timing, les traces et le cache ; on évite les requêtes avec des fichiers à empreinte immuables, un HTML à courte durée et un CDN. On envoie moins d'octets (Brotli, images modernes et dimensionnées, polices allégées, découpage du JavaScript) et l'on raccourcit le chemin critique avec defer, preload et fetchpriority. Le mode de rendu déplace le coût entre TTFB, LCP et INP, et la périphérie ne sert que si les données suivent. La performance se suit comme un SLO et se protège par un budget en CI.

</aside>
