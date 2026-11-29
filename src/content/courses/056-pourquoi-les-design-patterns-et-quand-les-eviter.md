---
number: 56
title: "Pourquoi les design patterns (et quand les éviter)"
goal: "Voir les patterns comme un vocabulaire commun, pas comme des recettes à appliquer."
part: "VI"
---

Les design patterns, ou patrons de conception, occupent une place ambiguë dans la culture des développeurs. Pour certains, ils sont la marque du code professionnel, et un entretien technique n'est pas complet sans une question sur le Singleton ou la Factory. Pour d'autres, ils symbolisent la sur-ingénierie des années 2000 : des classes `AbstractStrategyFactory` et des couches d'indirection pour des problèmes qui tenaient en dix lignes. Les deux camps ont en partie raison. Un pattern n'est ni une recette à appliquer ni une relique : c'est un nom donné à une solution récurrente, avec ses forces et ses coûts. Ce chapitre ouvre la partie consacrée aux design patterns ; il explique d'où ils viennent, ce qu'ils sont réellement, pourquoi beaucoup ont disparu dans les langages modernes, comment reconnaître leur abus, et comment les utiliser comme un vocabulaire plutôt que comme un catalogue.

## D'où viennent les patterns

L'idée vient de l'architecture du bâtiment. À la fin des années 1970, l'architecte Christopher Alexander décrit des « patterns » récurrents de la conception urbaine et domestique : une fenêtre sur deux côtés d'une pièce, un passage couvert entre deux bâtiments. Chacun décrit un problème qui revient, le cœur d'une solution, et les conditions dans lesquelles elle convient. Le monde du logiciel reprend cette idée, et en 1994 quatre auteurs, surnommés le **Gang of Four** (GoF), publient un catalogue de 23 patterns orientés objet qui reste la référence.

Ces 23 patterns se répartissent en trois familles. Les patterns de **création** s'occupent de la fabrication des objets (Factory, Builder, Singleton, Prototype). Les patterns de **structure** s'occupent de la façon d'assembler des objets (Adapter, Facade, Proxy, Decorator, Composite). Les patterns de **comportement** s'occupent de la répartition des responsabilités et de la communication entre objets (Strategy, Observer, Command, State, Iterator, Template Method). D'autres catalogues ont suivi, pour l'architecture d'entreprise (Repository, Unit of Work), l'intégration de systèmes (files, routage de messages) ou les systèmes distribués.

## Ce qu'est vraiment un pattern

Un pattern n'est pas un morceau de code à copier. C'est une description en quatre éléments : un **nom**, un **problème** (la situation et les forces en tension), une **solution** (une structure de collaboration entre objets, assez abstraite pour s'adapter) et des **conséquences** (ce que la solution apporte et ce qu'elle coûte). Les conséquences sont aussi importantes que la solution : un pattern sans ses coûts est une publicité, pas un outil de conception.

Cette définition explique un fait souvent déroutant : plusieurs patterns ont presque la même structure de code. Adapter, Proxy et Decorator enveloppent tous un objet derrière une interface. Ce qui les distingue est l'**intention** : l'Adapter change l'interface pour la rendre compatible, le Proxy garde la même interface pour contrôler l'accès, le Decorator garde la même interface pour ajouter un comportement. Deux implémentations identiques peuvent donc porter des noms différents, et c'est le nom qui communique l'intention au lecteur. De même, Strategy et State ont la même structure, mais l'un est choisi par l'appelant et l'autre change selon l'état interne de l'objet.

## Un vocabulaire commun

Le bénéfice le plus durable des patterns est linguistique. Dire « on met un adaptateur devant l'API du prestataire » ou « le panier notifie ses observateurs » transmet en une phrase une structure entière, avec ses implications. En revue de code, un nom comme `TarificationStrategy` ou `PaiementAdapter` annonce immédiatement le rôle d'une classe. Le langage commun réduit les malentendus, comme le langage ubiquitaire du chapitre 51 le fait pour le métier, et permet de discuter de conception à un niveau plus élevé que les lignes de code.

Ce vocabulaire aide aussi à lire du code existant. Les frameworks sont remplis de patterns, et les reconnaître rend leur fonctionnement moins mystérieux. Le `@Transactional` de Spring présenté au chapitre 45 repose sur un proxy ; `JdbcTemplate` applique le patron de méthode (Template Method), qui fixe l'enchaînement d'un algorithme en laissant certaines étapes au code appelant ; les middlewares d'Express sont une chaîne de responsabilité ; les intercepteurs de requêtes HTTP sont des décorateurs.

## Les patterns absorbés par les langages

Le catalogue de 1994 a été écrit pour C++ et Smalltalk, à une époque où les fonctions n'étaient pas des valeurs comme les autres dans les langages majoritaires. Beaucoup de patterns compensaient cette limite. Dans un langage où l'on peut passer une fonction en paramètre, la Strategy se réduit souvent à un callback ; la Command devient une fermeture ; l'Iterator est intégré au langage avec `for...of` et les générateurs ; l'Observer est fourni par `addEventListener` ou une bibliothèque de flux. Une analyse célèbre de la fin des années 1990 estimait que 16 des 23 patterns devenaient invisibles ou beaucoup plus simples dans un langage dynamique.

```javascript
// Strategy « à la GoF » : une interface et une classe par comportement
class TriParPrix { comparer(a, b) { return a.prix - b.prix; } }
class TriParNom  { comparer(a, b) { return a.nom.localeCompare(b.nom); } }
produits.sort((a, b) => new TriParPrix().comparer(a, b));

// La même idée en JavaScript moderne : une fonction suffit
const parPrix = (a, b) => a.prix - b.prix;
produits.sort(parPrix);
```

Il ne faut pas en conclure que les patterns sont morts. L'idée subsiste : remplacer une condition par un comportement interchangeable reste la Strategy, même quand elle tient en une fonction. Ce qui disparaît, c'est la cérémonie. Connaître le pattern aide à reconnaître l'idée et à la nommer, tout en l'exprimant dans la forme la plus légère que permet le langage. Les chapitres suivants montreront systématiquement les deux formes, orientée objet en Java et fonctionnelle en JavaScript.

## Le cas du Singleton

Le Singleton, qui garantit qu'une classe n'a qu'une instance accessible globalement, est le pattern le plus connu et le plus critiqué. Le besoin est légitime : une seule configuration, un seul pool de connexions. Mais l'implémentation classique, avec une méthode statique `getInstance()`, crée un état global caché. Toute classe peut l'atteindre sans le déclarer, ce qui rend les dépendances invisibles, et les tests ne peuvent pas le remplacer facilement par un faux, au sens du chapitre 49. Les tests qui se partagent un Singleton modifié deviennent dépendants de leur ordre d'exécution.

La solution moderne consiste à séparer les deux idées. « Une seule instance » est une décision de configuration, prise par le conteneur d'injection de dépendances : les beans de Spring sont des singletons par défaut, sans que leurs classes le sachent. « Accessible globalement » est en revanche à éviter : la dépendance doit être injectée, donc visible dans le constructeur. En JavaScript, un module ES est évalué une seule fois et son export joue déjà le rôle de singleton, avec les mêmes risques pour les tests si l'on y place un état modifiable.

## Les signes du sur-design

L'abus de patterns est un défaut aussi réel que leur ignorance. On le reconnaît à plusieurs symptômes. Des **interfaces à implémentation unique** sans perspective d'en avoir une seconde. Des **factories qui fabriquent des factories**. Des noms qui empilent les patterns (`DefaultPaymentStrategyFactoryProvider`) et ne disent plus rien du métier. Des modifications simples qui obligent à traverser cinq fichiers d'indirection. Des abstractions conçues pour des besoins futurs imaginés, ce que le principe **YAGNI** (You Aren't Gonna Need It) recommande d'éviter : on n'ajoute la flexibilité que lorsqu'elle devient nécessaire.

La cause est souvent la même : partir du pattern pour chercher un problème, au lieu de partir du problème. Un développeur qui vient de découvrir le Visitor ou l'Abstract Factory est tenté de les appliquer partout, ce qu'on appelle parfois la « patternite ». Chaque indirection a un coût de lecture : le lecteur doit suivre une interface pour trouver l'implémentation, puis un conteneur pour trouver qui l'a injectée. Ce coût n'est justifié que si l'indirection achète quelque chose de concret : un comportement réellement variable, une dépendance externe à isoler, un test rendu possible.

## Refactoriser vers un pattern

La démarche la plus saine consiste à **laisser émerger** les patterns. On écrit d'abord le code le plus simple qui résout le problème. Quand une douleur apparaît, comme un `switch` sur le type de client qui se retrouve dans quatre méthodes, une classe qui doit se brancher sur un nouveau prestataire, ou un constructeur qui prend onze paramètres, on reconnaît le problème qu'un pattern résout, et l'on **refactorise vers** ce pattern. La **règle de trois** donne un repère : on tolère une duplication la deuxième fois, on factorise la troisième, une fois que les variations réelles sont connues.

Cette approche a un avantage décisif : l'abstraction est taillée sur des cas réels plutôt que sur des hypothèses, ce qui évite les mauvaises abstractions évoquées au chapitre 47 à propos des excès du « ne pas se répéter ». Le chemin inverse existe aussi : quand un pattern n'apporte plus rien, parce qu'il n'existe plus qu'une stratégie ou qu'un adaptateur ne fait que transmettre les appels, le supprimer est une amélioration.

## Les anti-patterns

Le vocabulaire des patterns a un pendant négatif : les **anti-patterns**, des solutions récurrentes qui semblent raisonnables mais produisent plus de problèmes qu'elles n'en résolvent. L'**objet divin** (God object) concentre des centaines de méthodes et connaît tout le système. Le **marteau doré** applique la même technologie ou le même pattern à tous les problèmes parce qu'on la maîtrise. La **coulée de lave** désigne du code mort ou expérimental qui s'est solidifié et que personne n'ose plus retirer. Le **copier-coller** duplique la logique au lieu de la partager. Nommer ces situations a la même utilité que nommer les bonnes solutions : on les repère plus vite, et l'on peut en discuter sans viser personne.

## Ce que couvre cette partie

Les chapitres suivants présentent les patterns les plus utiles au quotidien, toujours sous l'angle du problème qu'ils résolvent. Le chapitre 57 traite de Strategy, pour remplacer des conditions par des comportements interchangeables. Le chapitre 58 traite d'Observer et du pub/sub, des événements du DOM aux brokers de messages. Le chapitre 59 traite de Factory et de Builder, et des cas où ils sont inutiles en JavaScript. Le chapitre 60 traite d'Adapter, de Facade et de Proxy, qui isolent du code externe ou complexe. Le chapitre 61 traite de Decorator et des middlewares. Le chapitre 62 traite de Command, qui transforme une action en objet. Le chapitre 63 traite de State et des machines à états. Le chapitre 64 traite de Repository et de Unit of Work, prolongeant le dépôt vu au chapitre 45. Le chapitre 65 conclut avec les patterns fonctionnels : immutabilité, composition, types Result et Option.

## Côté frontend

Le frontend a ses propres patterns, nés de React et de ses contraintes : la séparation entre composants conteneurs et composants de présentation, les composants composés (compound components) qui partagent un état implicite, comme un `Tabs` avec ses `Tabs.Liste` et `Tabs.Panneau`, les props de rendu, les fournisseurs de contexte, et surtout les hooks personnalisés, qui sont devenus le principal outil de réutilisation de logique. Les mêmes principes s'y appliquent : ces patterns sont des noms pour des solutions, pas des obligations. Un composant de vingt lignes n'a pas besoin d'être découpé en conteneur et présentation, et un hook personnalisé utilisé une seule fois est parfois une indirection de trop.

<aside class="key-takeaways">

Un design pattern est un nom donné à une solution récurrente, décrite par son problème, sa structure et ses conséquences ; les 23 patterns du Gang of Four se répartissent en création, structure et comportement. Leur valeur principale est un vocabulaire commun, qui communique l'intention, puisque des patterns de même structure (Adapter, Proxy, Decorator) se distinguent par leur but. Beaucoup ont été absorbés par les langages modernes, où une fonction remplace une hiérarchie de classes, et le Singleton global cède la place à l'injection. On les laisse émerger d'un besoin réel par refactorisation, en se méfiant des signes de sur-design : interfaces à implémentation unique, indirections empilées, flexibilité spéculative.

</aside>
