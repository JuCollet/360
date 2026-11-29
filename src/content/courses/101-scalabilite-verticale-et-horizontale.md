---
number: 101
title: "Scalabilité verticale et horizontale"
goal: "Savoir comment une application grandit, et ce qui l'empêche de grandir."
part: "XI"
---

Une application qui fonctionne pour cent utilisateurs ne fonctionne pas forcément pour cent mille. Quand la charge augmente, deux voies s'offrent : donner plus de puissance à chaque machine, ou ajouter des machines. La première est simple mais bornée ; la seconde est presque illimitée en théorie, mais elle impose des contraintes de conception et déplace les difficultés vers l'état partagé, la base de données et la coordination. Ce chapitre, qui clôt la partie consacrée à l'observabilité et à la performance, présente les deux formes de mise à l'échelle, l'application sans état qui rend la seconde possible, les limites théoriques de la mise à l'échelle, la base de données comme goulot habituel, le rôle du cache et des files, l'autoscaling, les limites cachées et le coût.

## Scalabilité, performance et élasticité

Trois notions voisines se confondent souvent. La **performance** décrit la rapidité d'un système pour une charge donnée : une requête traitée en 50 millisecondes. La **scalabilité** décrit sa capacité à absorber une charge croissante en ajoutant des ressources, idéalement de façon proportionnelle : doubler les ressources double le débit, à latence constante. L'**élasticité**, vue au chapitre 92, est la capacité à ajouter et à retirer ces ressources automatiquement, au rythme de la demande, pour ne payer que ce qui sert.

Un système peut être rapide et peu scalable, comme un serveur unique très optimisé qui sature à un certain débit, ou scalable et lent, comme une architecture distribuée dont chaque requête traverse dix services. La scalabilité se mesure avec les tests de capacité du chapitre 100 : on relève la capacité utile pour une, deux, quatre instances, et l'on regarde si elle progresse en proportion.

## Monter en taille

La **mise à l'échelle verticale** consiste à donner plus de ressources à une même machine : plus de cœurs, plus de mémoire, des disques plus rapides. Elle a de sérieux avantages. Elle ne demande aucun changement de code ni d'architecture ; elle évite toute la complexité des systèmes distribués de la partie qui leur est consacrée ; et les machines actuelles sont très grandes, avec des centaines de cœurs et des téraoctets de mémoire. Beaucoup de bases de données relationnelles tiennent des charges considérables sur un seul serveur bien dimensionné.

Ses limites sont tout aussi nettes. Il existe une **plus grosse machine**, et son prix croît plus vite que sa puissance. Le changement de taille impose souvent un **redémarrage**, donc une interruption, sauf à basculer sur une réplique. La machine unique reste un **point unique de défaillance** : sa panne arrête tout. Enfin, un programme n'exploite pas forcément les cœurs supplémentaires : un processus Node mono-fil ou une section protégée par un verrou global ne va pas plus vite sur une machine de 64 cœurs (chapitre 78). La mise à l'échelle verticale reste pourtant le premier réflexe raisonnable, en particulier pour la base de données, avant d'entreprendre une refonte.

## Monter en nombre

La **mise à l'échelle horizontale** ajoute des instances identiques derrière un répartiteur de charge (chapitre 10). Elle apporte une capacité presque sans limite, un coût proportionnel au nombre d'instances, et surtout la **redondance** : la perte d'une instance réduit la capacité sans interrompre le service, et les instances se répartissent sur plusieurs zones de disponibilité (chapitre 93). Elle permet aussi les mises à jour progressives du chapitre 87, qui remplacent les instances une à une.

Son prix est une contrainte de conception : n'importe quelle instance doit pouvoir traiter n'importe quelle requête. Tout ce qu'une instance garde en mémoire et dont une autre aurait besoin devient un problème. C'est pourquoi la mise à l'échelle horizontale commence par la question de l'état.

## L'application sans état

Une application **sans état** ne conserve entre deux requêtes aucune donnée propre à un utilisateur dans la mémoire ou sur le disque de l'instance. Les principes de l'application à douze facteurs (chapitre 92) et les Deployments de Kubernetes (chapitre 85) reposent sur cette propriété. Rendre une application sans état consiste à déplacer chaque forme d'état vers un service partagé.

L'**état de connexion** de l'utilisateur, gardé en mémoire par certains frameworks, se déplace dans un magasin partagé comme Redis ou se transporte dans un jeton signé (chapitre 30). Les **fichiers téléversés** vont dans le stockage objet (chapitre 93), pas sur le disque local. Les **caches locaux** restent possibles s'ils ne contiennent que des données reconstructibles, en acceptant que chaque instance ait le sien et que leurs contenus divergent un moment. Les **tâches planifiées** ne doivent s'exécuter qu'une fois, pas une fois par instance : on les confie à un ordonnanceur externe, comme un CronJob (chapitre 85), ou à une instance élue par un verrou distribué (chapitre 70).

L'**affinité de connexion**, qui renvoie un même client vers la même instance, permet de contourner le problème sans le résoudre : l'état reste perdu si l'instance disparaît, la charge se répartit mal quand quelques clients sont très actifs, et l'ajout d'instances ne soulage pas les clients déjà attachés. On la réserve aux cas où elle sert la performance, comme un cache chaud, plutôt que la correction.

## Les limites théoriques

Ajouter des instances n'apporte jamais un gain parfaitement proportionnel. La loi d'Amdahl (chapitre 74) rappelle qu'une part séquentielle, même faible, plafonne le gain : avec 5 % de travail non parallélisable, le gain ne dépasse jamais vingt fois. La **loi de scalabilité universelle** ajoute un second terme, le **coût de cohérence** : chaque nœud supplémentaire doit se coordonner avec les autres (verrous partagés, invalidation de caches, consensus, diffusion de messages), et ce coût croît avec le carré du nombre de nœuds. Au-delà d'un certain point, ajouter des nœuds fait **baisser** le débit total.

```javascript
Nœuds   Idéal   Amdahl (5 % séquentiel)   Avec coordination
1       1       1,0                       1,0
2       2       1,9                       1,9
4       4       3,5                       3,4
8       8       5,9                       5,3
16      16      9,1                       6,5
32      32      12,5                      5,8
64      64      15,4                      3,9
```

Ces chiffres illustrent un ordre de grandeur, pas une loi universelle. Ils expliquent pourquoi les architectures qui passent bien à l'échelle cherchent à **éviter la coordination** : partitionner les données pour que chaque nœud travaille seul sur sa part (chapitre 23), préférer la cohérence à terme quand le métier l'accepte (chapitre 68), garder les services sans état et repousser l'état partagé vers des systèmes conçus pour lui.

## La base de données, goulot habituel

Les instances sans état se multiplient facilement ; la base de données, elle, concentre l'état et devient le premier goulot. Les remèdes s'appliquent dans un ordre qui va du moins coûteux au plus structurant. On commence par **réduire le travail** : requêtes N+1 (chapitre 20), index manquants (chapitre 14), requêtes lentes trouvées avec EXPLAIN (chapitre 15). On **évite les lectures** avec le cache (chapitre 44). On **monte en taille** la machine de la base. On répartit les lectures sur des **répliques** (chapitre 22), en tenant compte du retard de réplication et de la lecture de ses propres écritures (chapitre 68). En dernier recours seulement, on **partitionne** les écritures (chapitre 23), avec un coût élevé sur les requêtes transverses et les transactions.

Un goulot plus discret apparaît dès qu'on ajoute des instances : le **nombre de connexions**. Chaque instance ouvre son propre ensemble de connexions, et leur total peut dépasser ce que la base accepte.

```javascript
Instances de l'API              20
Connexions par instance       x 30
Total demandé                 = 600
Limite de la base               max_connections = 200
```

L'autoscaling qui ajoute des instances pendant un pic aggrave alors la situation au lieu de la résoudre. Les remèdes sont de dimensionner les ensembles de connexions en fonction du nombre maximal d'instances, souvent avec quelques connexions par instance seulement, et de placer un **mandataire de connexions** entre l'application et la base, qui multiplexe des milliers de connexions applicatives sur quelques dizaines de connexions réelles (chapitre 93). Une base n'exécute de toute façon efficacement qu'un nombre de requêtes simultanées proche de son nombre de cœurs.

## Le cache et les files

Le **cache** est le levier le plus puissant pour les lectures : une donnée servie depuis Redis (chapitre 44) ou depuis le CDN (chapitre 99) ne sollicite ni l'application ni la base. Un taux de succès de 95 % divise par vingt la charge de lecture de la base ; mais il crée une dépendance, car une chute du cache renvoie d'un coup toute la charge vers la base, avec le risque de ruée vu au chapitre 44.

Les **files** (chapitre 42) découplent l'arrivée du travail de son traitement. Un pic de mille commandes par seconde peut être accepté immédiatement, rangé dans une file et traité à cinq cents par seconde pendant quelques secondes de plus : la file **lisse** la charge et protège la base. Les consommateurs se mettent ensuite à l'échelle indépendamment de l'API, en fonction de la profondeur de la file ou de l'âge du plus ancien message. Ce découplage suppose que l'utilisateur accepte un résultat différé, avec le 202 Accepted et le suivi d'état du chapitre 42.

## L'autoscaling

L'**autoscaling** ajuste automatiquement le nombre d'instances. Dans Kubernetes, le HPA (chapitre 85) modifie le nombre de pods d'un Deployment selon une métrique, et l'autoscaler de cluster ajoute des nœuds quand des pods ne trouvent plus de place.

```yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: api-catalogue
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: api-catalogue
  minReplicas: 3
  maxReplicas: 30
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          averageUtilization: 60
  behavior:
    scaleDown:
      stabilizationWindowSeconds: 300
```

Le choix de la **métrique** est décisif. Le processeur convient aux services liés au calcul, mais un service qui attend la base reste à 20 % de processeur pendant que sa latence explose. Le nombre de requêtes par seconde par instance, la latence ou, pour des consommateurs, la profondeur de la file (avec des outils comme KEDA) reflètent souvent mieux la charge réelle. La cible de 60 % laisse une marge pour absorber la hausse pendant que de nouvelles instances démarrent.

Car l'autoscaling est **lent** : il faut détecter la hausse, planifier le pod, télécharger l'image, démarrer l'application, passer la sonde de disponibilité, et pour la JVM attendre que le compilateur à la volée ait optimisé le code. Une minute ou plus peut s'écouler, et un nouveau nœud ajoute encore plusieurs minutes. D'où un **minimum** suffisant pour absorber un pic ordinaire et la perte d'une zone, des images légères (chapitre 83), une mise à l'échelle **planifiée** avant un pic connu, comme l'ouverture des soldes, et une **fenêtre de stabilisation** à la baisse pour ne pas retirer des instances qui seront nécessaires une minute plus tard.

## Les limites cachées

Chaque mise à l'échelle déplace le goulot vers la ressource suivante, souvent inattendue. Les **quotas du fournisseur** de cloud (chapitre 95) bloquent la création d'instances au pire moment. Le **sous-réseau** n'a plus d'adresses IP libres pour de nouveaux pods. La **passerelle NAT** épuise ses ports pour les connexions sortantes. Une **dépendance externe** limite son débit et répond par des 429. Les **descripteurs de fichiers** et les ports éphémères (chapitres 80 et 81) s'épuisent sur chaque machine. Un **verrou** sur une ligne très sollicitée, comme un compteur global, sérialise toutes les écritures quel que soit le nombre d'instances.

Les tests de capacité du chapitre 100, menés avec un nombre croissant d'instances, sont le moyen de découvrir ces limites avant la production. On les documente, on demande à l'avance les relèvements de quotas et l'on surveille chaque limite connue comme une ressource ordinaire, avec la méthode USE.

## Grandir sans s'effondrer

Un système qui grandit doit aussi savoir refuser. Quand la demande dépasse la capacité, même temporairement, en attendant que l'autoscaling réagisse, le **délestage** et la **contre-pression** du chapitre 73 rejettent rapidement l'excédent par des 503 ou des 429 plutôt que de laisser toutes les requêtes ralentir ensemble. Des **limites de débit par client** (chapitre 41) empêchent un seul client ou un robot de consommer la capacité de tous.

L'ajout et le retrait d'instances ont aussi leurs effets de bord. Une nouvelle instance au cache vide envoie une rafale de requêtes vers la base ; mieux vaut lui donner progressivement sa part de trafic, ce que permettent certains répartiteurs avec une phase de démarrage lent. Une instance retirée doit terminer ses requêtes en cours grâce à l'arrêt propre du chapitre 79. Le maillage de services du chapitre 91, avec ses délais, ses nouveaux essais bornés et ses disjoncteurs, aide à garder ce comportement homogène entre tous les services.

## Le coût de la mise à l'échelle

Scalable ne veut pas dire gratuit. L'indicateur pertinent est le **coût unitaire** du chapitre 95 : le coût par requête, par commande ou par utilisateur actif. Une architecture bien conçue garde ce coût stable, voire décroissant, quand la charge augmente ; une architecture qui passe mal à l'échelle le voit croître, signe qu'une coordination ou une dépendance consomme de plus en plus de ressources. Optimiser une requête coûteuse, comme le montre le profilage du chapitre 100, réduit souvent plus la facture que tout réglage d'autoscaling. À l'inverse, réduire les instances la nuit ou le week-end, ou passer à des processeurs ARM, diminue le coût sans toucher au code.

## Pièges courants

Le premier piège est de distribuer trop tôt : une machine plus grosse aurait suffi pour des années, sans la complexité des systèmes distribués. Le deuxième est de garder un **état local** caché (fichiers, mémoire, tâches planifiées) qui casse dès la deuxième instance. Le troisième est de s'appuyer sur l'**affinité de connexion** pour masquer cet état. Le quatrième est d'oublier la base : multiplier les instances de l'API **multiplie les connexions** et sature la base. Le cinquième est l'autoscaling sur une **mauvaise métrique**, ou sans minimum suffisant, qui réagit trop tard. Le sixième est de découvrir les **quotas** et les limites réseau en pleine montée de charge. Le septième est de mettre à l'échelle sans délestage, ce qui transforme un pic en effondrement. Le dernier est d'ignorer le coût unitaire.

## Côté frontend

Le frontend servi de façon statique depuis un CDN (chapitre 99) est la partie la plus facile à mettre à l'échelle : chaque point de présence sert des fichiers identiques pour tous, sans état et sans calcul. Un serveur de rendu ou un BFF, en revanche, suit les mêmes règles que tout service : sans état, ensemble de connexions dimensionné, arrêt propre.

Le navigateur est surtout une **source de charge** dont le comportement se multiplie par le nombre d'utilisateurs. Un rafraîchissement automatique toutes les cinq secondes avec `refetchInterval`, une requête par frappe dans un champ de recherche sans `debounce`, un `refetchOnWindowFocus` sur des dizaines de requêtes : chacun semble anodin pour un utilisateur, mais devient des milliers de requêtes par seconde à grande échelle. Après une panne, des milliers de clients qui se reconnectent en même temps à un serveur WebSocket créent une tempête : on espace les reconnexions avec une attente exponentielle et une gigue (chapitre 43). Enfin, plusieurs instances de serveur WebSocket doivent partager les messages entre elles, par exemple avec le pub/sub de Redis (chapitre 58), car un utilisateur connecté à l'instance A doit recevoir un événement produit sur l'instance B.

<aside class="key-takeaways">

La performance est la rapidité à charge donnée, la scalabilité la capacité à absorber plus de charge en ajoutant des ressources, l'élasticité l'ajustement automatique de ces ressources. Monter en taille est simple et souvent suffisant, mais borné, coûteux en haut de gamme et sans redondance. Monter en nombre apporte capacité et redondance, à condition que l'application soit sans état : état de connexion, fichiers, caches et tâches planifiées déplacés vers des services partagés, l'affinité de connexion n'étant qu'un palliatif. Amdahl et la loi de scalabilité universelle montrent que la part séquentielle et la coordination plafonnent, voire font baisser, le gain ; on évite donc la coordination. La base est le goulot habituel : réduire le travail, mettre en cache, monter en taille, répliquer, partitionner en dernier, et dimensionner les connexions avec un mandataire. Les files lissent les pics. L'autoscaling exige une bonne métrique, un minimum, des démarrages rapides et une stabilisation. Les quotas et limites cachées se découvrent par des tests de capacité. Le délestage protège pendant la montée, et le coût unitaire juge l'ensemble.

</aside>
