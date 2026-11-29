---
number: 47
title: "Couplage et cohésion"
goal: "Avoir un vocabulaire précis pour juger une architecture."
part: "V"
---

Les débats d'architecture tournent vite à l'affrontement de goûts personnels : « ce code est propre », « ce découpage est mauvais ». Deux notions permettent de les ramener sur un terrain plus objectif : le couplage, qui mesure à quel point les parties d'un système dépendent les unes des autres, et la cohésion, qui mesure à quel point les éléments d'une même partie vont ensemble. Elles sont anciennes, formulées dès les années 1970, et pourtant elles expliquent presque tout ce que le chapitre 46 a dit des monolithes et des microservices, ce que les chapitres suivants diront de SOLID ou de l'architecture hexagonale, et ce qu'un développeur frontend ressent quand une modification d'apparence anodine casse trois écrans. Ce chapitre donne un vocabulaire précis pour les nommer, les mesurer et les réduire sans tomber dans l'excès inverse.

## Deux faces d'une même question

Le **couplage** décrit les dépendances entre modules : deux modules sont couplés quand une modification de l'un peut obliger à modifier l'autre. La **cohésion** décrit la relation entre les éléments à l'intérieur d'un module : un module est cohésif quand ses éléments servent un même but et changent pour les mêmes raisons. L'objectif classique se résume en une formule : **couplage faible, cohésion forte**.

Les deux notions sont liées. Si l'on regroupe dans un même module tout ce qui change ensemble, la cohésion augmente et, mécaniquement, le couplage entre modules diminue, puisque les modifications ne débordent plus. À l'inverse, éparpiller une même responsabilité dans plusieurs modules fait baisser la cohésion de chacun et crée du couplage entre eux. Une règle pratique en découle : on juge un découpage en se demandant combien de modules il faut toucher pour réaliser une modification typique. Si la réponse est « presque tous », le découpage est mauvais, quelle que soit son élégance apparente.

Il faut aussi rappeler qu'un couplage nul n'existe pas : des modules qui ne dépendent de rien ne collaborent pas et ne forment pas un système. Le but n'est pas de supprimer le couplage, mais de le rendre faible, explicite et orienté dans le bon sens.

## Les degrés de cohésion

La littérature classique distingue plusieurs degrés de cohésion, du pire au meilleur. La **cohésion accidentelle** regroupe des éléments sans aucun rapport : le fameux fichier `utils` où cohabitent formatage de dates, calcul de TVA et appel au stockage local. La **cohésion logique** regroupe des éléments de même nature technique mais de buts différents : un module `validators` qui contient la validation des adresses, des paiements et des mots de passe. La **cohésion temporelle** regroupe ce qui s'exécute au même moment : une fonction `initialiser` qui configure les journaux, charge les traductions et ouvre la connexion à la base. La **cohésion séquentielle** enchaîne des étapes dont la sortie de l'une alimente la suivante. La **cohésion fonctionnelle**, la meilleure, regroupe tout ce qui contribue à une seule tâche bien définie, et seulement cela.

Le découpage par couche technique, avec un dossier `controllers`, un dossier `services` et un dossier `repositories`, produit de la cohésion logique : chaque dossier contient des éléments de même nature qui servent des fonctionnalités sans rapport. Le rangement par fonctionnalité évoqué au chapitre 45 produit de la cohésion fonctionnelle : le dossier `commande` contient tout ce qui concerne la commande. C'est la raison profonde pour laquelle il passe mieux à l'échelle. En frontend, la même évolution a eu lieu : on est passé de dossiers `components`, `reducers` et `actions` à des dossiers par fonctionnalité qui regroupent composants, hooks et appels d'API d'un même écran.

## Les formes de couplage

Toutes les dépendances ne se valent pas. Du plus fort au plus faible, on distingue classiquement plusieurs formes. Le **couplage de contenu** apparaît quand un module accède directement aux détails internes d'un autre : il lit ses champs privés par réflexion, ou il interroge les tables d'un autre module. Le **couplage commun** passe par un état global partagé que plusieurs modules lisent et écrivent ; un store global où n'importe quel composant modifie n'importe quelle clé en est la version frontend. Le **couplage de contrôle** consiste à passer un indicateur qui dicte à l'appelé ce qu'il doit faire : l'appelant connaît alors la logique interne de l'appelé.

```java
// Couplage de contrôle : l'appelant pilote la logique interne
facture.generer(commande, true, false);

// Intentions explicites : chaque appel dit ce qu'il veut
facture.genererBrouillon(commande);
facture.genererDefinitive(commande);
```

Le **couplage par estampille** consiste à passer une structure entière quand l'appelé n'en utilise qu'une partie : passer tout l'utilisateur à une fonction qui n'a besoin que de son adresse électronique la rend dépendante de la forme complète de l'objet. En React, c'est le composant qui reçoit tout l'objet `user` pour n'en afficher que le nom. Enfin, le **couplage de données**, le plus faible, ne transmet que les valeurs nécessaires, sous forme de paramètres simples.

## La connascence

La **connascence**, notion formalisée dans les années 1990, affine ce vocabulaire. Deux éléments sont connascents si une modification de l'un impose de modifier l'autre pour que le système reste correct. Elle se décline en formes, de la plus faible à la plus forte. Les formes **statiques** se voient dans le code. La connascence de **nom** est la plus faible : l'appelant doit connaître le nom de la fonction, et un renommage outillé suffit. Celle de **type** impose de s'accorder sur un type. Celle de **signification** apparaît quand deux endroits doivent s'accorder sur le sens d'une valeur magique : le statut `3` signifie « expédiée » partout. Celle de **position** impose l'ordre des arguments. Celle d'**algorithme** impose d'appliquer le même algorithme des deux côtés, comme un même calcul d'empreinte dans le client et dans le serveur.

```javascript
// Connascence de position : l'ordre des arguments doit être connu
creerUtilisateur("Durand", "Alice", true, false);

// Connascence de nom : plus faible, plus lisible
creerUtilisateur({ nom: "Durand", prenom: "Alice", admin: true, actif: false });
```

Les formes **dynamiques** n'apparaissent qu'à l'exécution et sont plus difficiles à détecter : connascence d'**exécution** (il faut appeler `init` avant `utiliser`), de **délai** (deux opérations doivent se produire dans un intervalle donné), de **valeur** (deux valeurs doivent rester cohérentes, comme un total et la somme de ses lignes) et d'**identité** (deux composants doivent référencer le même objet).

L'intérêt de la connascence est de fournir une stratégie : on cherche à transformer les formes fortes en formes faibles, par exemple une valeur magique en constante nommée ou en énumération, un ordre d'arguments en objet nommé. On tolère une connascence forte quand les éléments concernés sont proches, dans la même fonction ou la même classe, et on l'élimine en priorité quand ils sont éloignés, dans deux modules ou deux services. On tient compte enfin du degré, c'est-à-dire du nombre d'éléments impliqués.

## Couplage afférent, couplage efférent et stabilité

À l'échelle des modules, deux mesures simples éclairent la structure d'un système. Le **couplage afférent** d'un module compte les modules qui dépendent de lui ; le **couplage efférent** compte les modules dont il dépend. On en tire l'**instabilité**, égale au couplage efférent divisé par la somme des deux, entre 0 et 1. Un module à instabilité proche de 0 est utilisé par beaucoup d'autres et ne dépend presque de rien : il est difficile à modifier, car toute modification se propage, et il doit donc être stable et abstrait. Un module à instabilité proche de 1 dépend de beaucoup d'autres et n'est utilisé par personne : il est facile à modifier, et c'est là qu'on place ce qui change souvent.

Le **principe des dépendances stables** en découle : un module doit dépendre de modules plus stables que lui. Un composant de bouton d'un système de design, utilisé par cent écrans, ne doit pas importer un hook métier propre à un seul écran ; sinon chaque évolution de cet écran risque de casser toute l'application. C'est aussi pourquoi les **cycles** de dépendances sont si nuisibles : deux modules qui dépendent l'un de l'autre forment en réalité un seul module, qu'on ne peut ni tester, ni déployer, ni comprendre séparément. Le chapitre 49 montre comment l'inversion de dépendances permet de remettre ces flèches dans le bon sens.

## Le couplage entre systèmes

Dans un système distribué, le couplage prend des formes supplémentaires. Le **couplage temporel** impose que les deux parties soient disponibles en même temps : un appel HTTP synchrone échoue si le service appelé est en panne, alors qu'un message déposé dans une file, comme au chapitre 42, sera traité plus tard. Le **couplage de localisation** impose à l'appelant de connaître l'adresse de l'appelé ; un annuaire de services ou une file de messages le supprime. Le **couplage de format** impose aux deux parties de s'accorder sur un schéma, d'où les questions de versionnement du chapitre 40 et le registre de schémas du chapitre 42. Le **couplage sémantique**, le plus difficile à éliminer, impose de s'accorder sur le sens métier : si deux services n'entendent pas la même chose par « client actif », aucun format ne les sauvera.

Le couplage le plus dangereux est la **base de données partagée** : deux services qui lisent les mêmes tables sont couplés par le contenu, la forme la plus forte, sans que rien dans leur code ne le signale. Le chapitre 46 en a fait l'une des marques du monolithe distribué.

## Détecter le couplage réel

Le couplage visible dans les imports n'est qu'une partie du couplage réel. Une technique efficace consiste à analyser l'historique du gestionnaire de versions : deux fichiers qui changent presque toujours dans les mêmes commits sont couplés, même s'ils ne s'importent pas mutuellement. On parle de **couplage de changement**. Un fichier de traduction et un composant, un schéma d'API et le client qui le consomme, un service backend et un écran frontend qui en reproduit une règle de calcul sont des exemples typiques. Quand ce couplage traverse les frontières d'équipes ou de dépôts, il signale souvent une frontière mal placée.

D'autres signaux sont faciles à repérer : des modifications qui demandent de toucher de nombreux fichiers dispersés (on parle de chirurgie au fusil de chasse), des tests unitaires qui exigent de construire la moitié de l'application, des cycles détectés par un outil d'analyse des imports, des paramètres booléens qui modifient profondément le comportement d'une fonction, ou une même règle métier recopiée dans plusieurs endroits.

## Pièges et excès

Le premier excès consiste à réduire le couplage en ajoutant des couches d'indirection partout : une interface pour chaque classe, une abstraction pour chaque appel, des événements là où un simple appel suffisait. Chaque indirection a un coût de lecture ; un flux d'événements est plus faiblement couplé qu'un appel direct, mais aussi plus difficile à suivre et à déboguer. Le couplage implicite n'est pas toujours meilleur que le couplage explicite.

Le second excès est une lecture trop zélée du principe « ne pas se répéter ». Deux fragments de code qui se ressemblent aujourd'hui mais qui changeront pour des raisons différentes ne devraient pas être fusionnés : la fonction commune crée un couplage entre deux parties qui n'avaient rien à voir, et se remplit bientôt de paramètres pour distinguer les cas. Une duplication assumée est souvent préférable à une mauvaise abstraction. Le critère n'est pas la ressemblance du code, mais l'identité de la raison de changer.

Enfin, le couplage n'est pas un mal en soi à l'intérieur d'un module cohésif : les éléments d'une même fonctionnalité doivent pouvoir se connaître intimement. Les efforts de découplage se concentrent sur les frontières entre modules, entre équipes et entre services, là où une modification coûte le plus cher.

<aside class="key-takeaways">

Le couplage mesure les dépendances entre modules, la cohésion le fait que les éléments d'un module servent un même but ; on vise un couplage faible et une cohésion forte, et l'on juge un découpage au nombre de modules touchés par une modification typique. Les formes de couplage vont du contenu et de l'état global, les plus fortes, aux simples données ; la connascence aide à remplacer les dépendances fortes (signification, position, algorithme) par des faibles (nom, type), surtout quand les éléments sont éloignés. Les modules dont beaucoup dépendent doivent être stables, et les dépendances aller vers la stabilité, sans cycles. Entre systèmes s'ajoutent les couplages temporel, de localisation, de format et sémantique. On évite enfin les excès : indirections inutiles et factorisation de code qui change pour des raisons différentes.

</aside>
