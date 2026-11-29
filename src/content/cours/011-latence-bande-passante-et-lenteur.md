---
numero: 11
titre: "Latence, bande passante et lenteur"
objectif: "Savoir pourquoi la latence compte souvent plus que le débit, et comment la réduire."
partie: "I"
---

## Deux mesures très différentes

On résume souvent la qualité d'une connexion à un seul chiffre, le débit : « 500 Mb/s ». Mais deux grandeurs distinctes décrivent un réseau :

- la **bande passante** (ou débit) : la quantité de données qui peut passer par seconde, en mégabits ou gigabits par seconde ;
- la **latence** : le temps que met une donnée à faire le trajet, en millisecondes. On la mesure souvent en aller-retour, le **RTT** (Round-Trip Time), car c'est ce que vit une requête qui attend sa réponse.

L'image classique est celle d'une autoroute. La bande passante, c'est le nombre de voies : plus il y en a, plus de voitures passent en même temps. La latence, c'est la longueur du trajet : ajouter des voies ne fait pas arriver une voiture plus vite à destination. Un camion rempli de disques durs traversant le pays offre une bande passante gigantesque, mais une latence de plusieurs heures.

Deux autres notions complètent le tableau. La **gigue** est la variation de la latence d'un paquet à l'autre : peu gênante pour une page web, elle est redoutable pour la voix et la vidéo. Le **taux de perte** mesure la proportion de paquets perdus : chaque perte provoque une retransmission, au moins un aller-retour de plus, et fait chuter le débit de TCP par son contrôle de congestion. Un réseau à fort débit mais à 2 % de pertes peut sembler plus lent qu'un réseau modeste et propre.

## La latence a une limite physique

La lumière dans une fibre optique voyage à environ 200 000 km/s, soit un tiers plus lentement que dans le vide. Entre Bruxelles et New York, à environ 5 900 km, l'aller simple prend donc au minimum 30 ms, et l'aller-retour 60 ms, dans des conditions parfaites. En réalité, les câbles ne suivent pas la ligne droite et chaque routeur ajoute un peu de délai : on mesure plutôt 80 à 90 ms. Vers l'Australie, l'aller-retour dépasse 250 ms.

Aucune amélioration technologique ne fera descendre ces chiffres sous la limite physique. On peut augmenter la bande passante presque à volonté en ajoutant des fibres ou des longueurs d'onde ; on ne peut pas accélérer la lumière. Sur un réseau mobile, il faut en plus compter le trajet radio jusqu'à l'antenne, qui peut ajouter plusieurs dizaines de millisecondes, davantage encore quand le téléphone sort de veille ou que la cellule est saturée.

La latence a aussi une composante moins connue : l'attente dans les files des équipements. Quand un lien est saturé, les paquets s'accumulent dans les tampons des routeurs et de la box avant de passer. Des tampons trop grands peuvent faire grimper la latence de quelques dizaines à plusieurs centaines de millisecondes : c'est le **bufferbloat**, responsable du fait qu'un appel vidéo devient saccadé dès qu'un gros téléchargement démarre sur le même réseau.

## Pourquoi le web est surtout sensible à la latence

Une page web n'est pas un gros fichier unique, c'est une succession d'échanges, dont beaucoup dépendent du précédent. Pour une première visite, avant même de recevoir le premier octet du HTML, il faut une résolution DNS, un handshake TCP et un handshake TLS : plusieurs allers-retours. Puis le navigateur découvre dans le HTML une feuille de style, qui référence une police, et un script qui appelle une API, qui renvoie des données nécessitant une autre requête.

Chacune de ces étapes coûte au moins un aller-retour, et elles s'enchaînent. Avec un RTT de 100 ms, dix allers-retours en série font une seconde d'attente, que la connexion soit à 20 ou à 1 000 Mb/s. Et comme le slow start de TCP limite le débit au début de chaque connexion, une page de taille modeste n'atteint de toute façon jamais le débit maximal : elle a fini de se charger avant que la fenêtre de congestion ait eu le temps de grandir.

C'est pourquoi, au-delà d'une dizaine de Mb/s, augmenter la bande passante n'accélère presque plus le chargement des pages, alors que chaque milliseconde de latence gagnée se ressent directement. La bande passante reste en revanche décisive pour les gros transferts : vidéo, téléchargements, sauvegardes, mises à jour.

Un calcul d'ordre de grandeur rend la chose concrète. Prenons une première visite sur un réseau mobile avec 80 ms d'aller-retour : DNS (1 aller-retour), TCP (1), TLS 1.3 (1), HTML (1, puis 2 ou 3 de plus si le document dépasse le premier envoi du slow start), CSS et script découverts dans le HTML (1 chacun, en parallèle), police découverte dans le CSS (1), appel d'API lancé par le script (1), puis un second appel qui dépend du premier (1). On arrive vite à une dizaine d'allers-retours en série, soit environ 800 ms d'attente pure, avant même de compter le temps de calcul du serveur et du navigateur. Diviser la latence par deux fait gagner 400 ms ; multiplier le débit par dix ne change presque rien.

Une notion relie les deux : le **produit débit-délai**, c'est-à-dire la quantité de données « en vol » nécessaire pour remplir un lien. Sur un lien à 1 Gb/s avec 100 ms d'aller-retour, il faut environ 12 Mo en vol pour l'exploiter pleinement. Une connexion TCP qui démarre à 14 Ko a donc beaucoup de chemin à faire avant d'en profiter.

## Les moyennes mentent : percentiles et latence de queue

Mesurer la lenteur demande aussi de bien choisir l'indicateur. Une moyenne de 200 ms peut cacher une majorité de réponses à 100 ms et une minorité à plusieurs secondes. On regarde donc les **percentiles** : le **p50** (la médiane, l'expérience typique), le **p95** et le **p99** (le temps sous lequel se trouvent 95 % et 99 % des réponses, c'est-à-dire ce que vivent les 5 % et 1 % les plus mal servis).

Ces mauvais cas, la **latence de queue**, comptent plus qu'il n'y paraît. Une page qui déclenche vingt appels d'API attend le plus lent des vingt. Même si chaque appel n'a qu'un risque sur cent d'être lent, la probabilité qu'au moins un des vingt le soit est d'environ 18 % : près d'un chargement sur cinq subit la lenteur du p99. Plus une page ou un service agrège de sous-appels, plus son temps de réponse est gouverné par la queue de ses dépendances. Et les utilisateurs les plus actifs, qui font le plus de requêtes, sont ceux qui la rencontrent le plus souvent.

Côté navigateur, on mesure l'expérience réelle avec des indicateurs centrés sur l'utilisateur, comme le **TTFB** (temps jusqu'au premier octet de la réponse) ou le **LCP** (temps d'affichage du plus grand élément visible), suivis eux aussi en percentiles.

## Comment réduire la lenteur

Puisqu'on ne peut pas accélérer la lumière, on agit sur trois leviers.

**Faire moins d'allers-retours :**

- réutiliser les connexions (keep-alive, HTTP/2) et profiter de TLS 1.3 et HTTP/3, qui raccourcissent les handshakes ;
- ouvrir les connexions en avance avec `preconnect`, et précharger les ressources critiques avec `preload` ;
- éviter les **cascades de requêtes**. C'est le piège classique des applications à composants : un composant parent charge ses données, puis s'affiche, puis un enfant monté ensuite charge les siennes, et ainsi de suite. Chaque niveau ajoute un aller-retour complet. On lance plutôt les requêtes indépendantes en parallèle, au plus tôt, par exemple dans les loaders du routeur ou en préchargeant les données avant le rendu ;
- regrouper ce qui va ensemble, quitte à créer un endpoint qui renvoie en une fois ce dont un écran a besoin, ou à utiliser une couche d'agrégation côté serveur.

**Raccourcir la distance :**

- servir le contenu depuis un **CDN**, au plus près des utilisateurs, y compris pour terminer TLS ;
- héberger les serveurs dans la région où se trouvent les utilisateurs, et rapprocher aussi la base de données de l'application, car des dizaines de requêtes SQL à quelques millisecondes chacune s'additionnent vite ;
- exécuter certains traitements en périphérie du réseau (edge), dans les points de présence eux-mêmes.

**Ne rien demander du tout :**

- mettre en cache tout ce qui peut l'être, côté navigateur comme côté CDN ;
- afficher immédiatement des données en cache, puis les rafraîchir en arrière-plan ;
- mettre à jour l'interface de façon optimiste, avant la confirmation du serveur, quand l'action a toutes les chances de réussir.

Réduire la taille des ressources aide aussi : moins de données, c'est moins d'allers-retours pendant le slow start, et moins de temps de transfert sur les réseaux lents.

## En pratique : mesurer et simuler

`ping` donne une première mesure du RTT vers une machine, et `traceroute` montre où le délai s'accumule le long du chemin. Mais un développeur travaille généralement sur une excellente connexion, à quelques millisecondes de son serveur local, et ne ressent jamais ce que vivent ses utilisateurs. Les outils de développement du navigateur permettent de simuler un réseau lent (throttling), avec une latence ajoutée et un débit réduit.

C'est le meilleur moyen de découvrir les cascades de requêtes : dans la vue en cascade de l'onglet Network, des barres qui démarrent les unes après les autres, en escalier, signalent des requêtes qui auraient pu partir en parallèle. En production, les outils de mesure de l'expérience réelle (RUM) collectent ces temps chez les vrais utilisateurs et révèlent les percentiles que le poste du développeur ne montrera jamais.

<aside class="retenir">

La bande passante mesure combien de données passent par seconde, la latence combien de temps met un trajet ; la seconde a une limite physique. Le web enchaîne de nombreux allers-retours, si bien que la latence compte bien plus que le débit au-delà de quelques dizaines de Mb/s. On mesure en percentiles, car la latence de queue domine dès qu'on agrège plusieurs appels. Pour accélérer : moins d'allers-retours, des trajets plus courts, et du cache.

</aside>
