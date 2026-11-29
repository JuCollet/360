---
number: 48
title: "Principes SOLID"
goal: "Comprendre chaque principe avec des exemples concrets, frontend et backend."
part: "V"
---

SOLID est l'acronyme de cinq principes de conception orientée objet rassemblés au début des années 2000 : responsabilité unique, ouvert et fermé, substitution de Liskov, ségrégation des interfaces, inversion des dépendances. Ils sont souvent cités en entretien, parfois récités sans être compris, et régulièrement appliqués avec un zèle qui produit l'inverse de l'effet recherché. Bien lus, ils ne sont pas des règles mais cinq façons particulières de viser ce que le chapitre 47 a posé : un couplage faible et une cohésion forte. Ce chapitre reprend chaque principe avec sa formulation exacte, ce qu'il cherche réellement à éviter, un exemple backend et un exemple frontend, puis les excès à éviter. Car ces principes, nés dans le monde des classes Java et C++, s'appliquent tout aussi bien aux fonctions, aux modules, aux composants React et aux hooks.

## Responsabilité unique

Le **principe de responsabilité unique** (Single Responsibility Principle) est le plus cité et le plus mal compris. Il ne dit pas qu'une classe ne doit faire qu'une seule chose, ce qui conduirait à des classes d'une méthode. Sa formulation précise est qu'un module ne doit avoir **qu'une seule raison de changer**, et son auteur l'a reformulée ensuite ainsi : un module ne doit répondre qu'à un seul acteur, c'est-à-dire à un seul groupe de personnes susceptibles de demander une modification.

L'exemple classique est une classe `Employe` qui calcule la paie (demandée par la comptabilité), le temps de travail (demandé par les ressources humaines) et se sauvegarde en base (sujet des administrateurs de données). Si le calcul des heures supplémentaires est partagé entre la paie et le temps de travail, une modification demandée par les ressources humaines peut fausser la paie sans que personne ne s'en aperçoive. Séparer ces responsabilités protège chaque acteur des demandes des autres.

```java
// Trois raisons de changer dans une même classe
class Facture {
    BigDecimal calculerTotal() { ... }     // règles fiscales
    byte[] genererPdf() { ... }            // mise en page
    void envoyerParCourriel() { ... }      // infrastructure d'envoi
}

// Une raison de changer chacune
class Facture { BigDecimal calculerTotal() { ... } }
class RenduFacturePdf { byte[] rendre(Facture f) { ... } }
class EnvoiFacture { void envoyer(Facture f, byte[] pdf) { ... } }
```

En frontend, le symptôme typique est le composant de quatre cents lignes qui appelle l'API, transforme les données, gère l'état du formulaire, applique les règles de validation et affiche le tout. Le découpage habituel sépare un hook qui récupère les données, des fonctions pures qui les transforment et un composant qui les affiche. On peut alors modifier la présentation sans toucher aux appels réseau, et tester la transformation sans rendu.

## Ouvert et fermé

Le **principe ouvert et fermé** (Open/Closed Principle) demande qu'un module soit **ouvert à l'extension mais fermé à la modification** : on doit pouvoir ajouter un comportement sans modifier le code existant, déjà testé et utilisé. Le symptôme qu'il combat est la longue suite de conditions sur un type, qu'il faut rouvrir à chaque nouveau cas, avec le risque de casser les cas existants.

```javascript
// À modifier à chaque nouveau mode de livraison
function frais(commande) {
  if (commande.mode === "standard") return 4.9;
  if (commande.mode === "express") return 9.9;
  if (commande.mode === "relais") return 3.5;
}

// Ouvert à l'extension : un nouveau mode s'ajoute sans toucher à la fonction
const calculsFrais = {
  standard: () => 4.9,
  express: (c) => (c.total > 100 ? 0 : 9.9),
  relais: () => 3.5,
};
const frais = (commande) => calculsFrais[commande.mode](commande);
```

Ce principe s'appuie sur le polymorphisme et sur des motifs comme Strategy ou Decorator, que la partie consacrée aux design patterns présente. En React, la composition en est l'illustration la plus naturelle : un composant `Carte` qui accepte des enfants ou des emplacements nommés peut accueillir des contenus que son auteur n'avait pas prévus, là où un composant qui énumère toutes les variantes par des propriétés booléennes (`avecImage`, `avecBouton`, `compacte`) doit être modifié à chaque nouveau besoin. Les systèmes d'extensions, comme les middlewares d'un serveur ou les greffons d'un outil de build, suivent la même logique.

La limite est qu'on ne peut pas être ouvert à toutes les extensions : il faut choisir les axes de variation. Prévoir des points d'extension partout, par anticipation, produit un code abstrait et difficile à lire. La démarche raisonnable consiste à écrire le cas simple, puis à introduire le point d'extension au deuxième ou au troisième cas, quand l'axe de variation est connu.

## Substitution de Liskov

Le **principe de substitution de Liskov** affirme qu'un sous-type doit pouvoir remplacer son type parent **sans que le programme cesse d'être correct**. Il ne suffit pas que le code compile : le sous-type doit respecter le contrat du parent. Concrètement, il ne doit pas exiger davantage en entrée (renforcer les préconditions), ne doit pas garantir moins en sortie (affaiblir les postconditions), et ne doit pas lever d'exceptions que les appelants du parent n'attendent pas.

L'exemple d'école est le carré qui hérite du rectangle : mathématiquement, un carré est un rectangle, mais si le rectangle permet de modifier indépendamment largeur et hauteur, le carré ne peut pas respecter ce contrat. Un code qui fixe la largeur à 5 et la hauteur à 4 et s'attend à une aire de 20 obtient 16. Un exemple plus réaliste est une collection en lecture seule qui hérite d'une liste modifiable et lève une exception sur `add` : tout code écrit pour la liste se met à échouer quand on lui passe la version en lecture seule.

```java
interface Stockage {
    void enregistrer(Document d);   // contrat : le document est conservé
}

class StockageArchive implements Stockage {
    public void enregistrer(Document d) {
        throw new UnsupportedOperationException("archive en lecture seule");
    }   // viole le contrat : les appelants ne peuvent plus s'y fier
}
```

En frontend, le principe s'applique aux composants qui en enveloppent d'autres. Un composant `BoutonPrincipal` qui enveloppe un bouton natif mais ignore silencieusement `disabled` ou `type`, ou un champ personnalisé qui ne transmet pas `onBlur` et `ref`, casse les formulaires qui comptaient sur le comportement standard. La règle pratique est de transmettre fidèlement les propriétés du composant enveloppé et de respecter sa sémantique. Le principe explique aussi pourquoi l'héritage est délicat : partager du code par héritage engage à respecter un contrat, alors que la composition n'engage à rien de tel.

## Ségrégation des interfaces

Le **principe de ségrégation des interfaces** (Interface Segregation Principle) demande qu'aucun client ne dépende de méthodes qu'il n'utilise pas. Une grosse interface oblige ses implémentations à fournir des méthodes inutiles, souvent remplies d'exceptions, et couple chaque client à des évolutions qui ne le concernent pas. On préfère plusieurs interfaces petites et ciblées.

```javascript
// Le composant dépend de tout l'utilisateur pour afficher un avatar
function Avatar({ utilisateur }) { /* utilise nom et photoUrl */ }

// Il ne dépend que de ce qu'il utilise
type AvatarProps = { nom: string; photoUrl?: string };
function Avatar({ nom, photoUrl }: AvatarProps) { /* ... */ }
```

On retrouve ici le couplage par estampille du chapitre 47. Le composant ciblé se réutilise pour un client, un vendeur ou un membre d'équipe, se teste avec deux valeurs, et ne doit pas être revu quand la forme de l'utilisateur change. Côté backend, un service qui n'a besoin que de lire des commandes peut dépendre d'une interface `LectureCommandes` plutôt que de tout le dépôt avec ses méthodes d'écriture : sa dépendance réelle devient visible, et un faux pour les tests est trivial à écrire. Le principe s'applique aussi aux API : un client mobile qui reçoit une réponse de cinquante champs pour en afficher trois en dépend inutilement, ce que GraphQL (chapitre 38) ou un BFF (chapitre 54) permettent de corriger.

## Inversion des dépendances

Le **principe d'inversion des dépendances** (Dependency Inversion Principle) affirme que les modules de haut niveau, qui portent les règles métier, ne doivent pas dépendre des modules de bas niveau, qui portent les détails techniques ; les deux doivent dépendre d'**abstractions**, et ces abstractions ne doivent pas dépendre des détails. Concrètement, le service de commande ne devrait pas importer directement le client d'un prestataire de paiement, mais une interface `Paiement` qu'il définit lui-même, implémentée par un adaptateur propre au prestataire. Le métier ne change plus quand on change de prestataire, et se teste avec une fausse implémentation.

Ce principe est la base de l'architecture hexagonale et de la clean architecture. Le chapitre 49 lui est entièrement consacré, avec la question décisive de savoir qui doit posséder l'interface. Il ne faut pas le confondre avec l'injection de dépendances du chapitre 45, qui est un mécanisme de construction : on peut injecter des implémentations concrètes sans rien inverser, et inverser des dépendances en construisant les objets à la main.

## SOLID au-delà des classes

Les cinq principes se transposent sans difficulté hors de la programmation objet. Une fonction a une responsabilité unique si elle a une seule raison de changer. Un module a une interface publique qu'on garde petite. Un hook React respecte la ségrégation des interfaces s'il ne renvoie que ce que ses appelants utilisent, et l'inversion des dépendances si la logique d'un écran reçoit son client d'API par un Context plutôt que d'importer directement une instance globale. Un service respecte Liskov si une nouvelle version de son API peut remplacer l'ancienne sans casser les consommateurs : c'est exactement la question de la compatibilité ascendante du chapitre 40.

À l'échelle des architectures, la responsabilité unique devient le découpage par contexte métier, l'ouvert et fermé devient le système d'extensions, la ségrégation des interfaces devient les API taillées pour leurs consommateurs, et l'inversion des dépendances devient la règle qui protège le domaine des détails techniques.

## Excès et critiques

Appliqués mécaniquement, les principes SOLID produisent un code éclaté en dizaines de petites classes, chacune derrière une interface qui n'a qu'une implémentation, avec des fabriques et des stratégies là où une condition aurait suffi. Le lecteur doit ouvrir dix fichiers pour suivre un comportement simple. Plusieurs critiques reviennent régulièrement : la responsabilité unique est floue (qu'est-ce qu'une raison de changer ?), l'ouvert et fermé pousse à l'abstraction prématurée, et l'ensemble est très lié à l'héritage de classes, moins central aujourd'hui.

Ces critiques sont justes contre l'application dogmatique, pas contre les idées. Une démarche saine consiste à écrire d'abord le code le plus simple, puis à appliquer un principe quand une douleur concrète apparaît : une classe modifiée pour des raisons sans rapport, une condition qui grossit à chaque nouveau cas, un sous-type qui surprend ses appelants, un client qui subit les évolutions d'une interface trop large, un métier impossible à tester sans base de données. Une interface à une seule implémentation est justifiée si elle protège une frontière (le métier contre l'infrastructure) ou facilite les tests, et superflue sinon.

## Utiliser SOLID en revue de code

Plutôt que de citer les sigles, on gagne à poser les questions qu'ils recouvrent. Combien de raisons de changer a cette classe, et qui les demanderait ? Ajouter un nouveau cas obligera-t-il à modifier ce code, ou seulement à en ajouter ? Cette implémentation peut-elle remplacer l'abstraction partout sans surprise ? Ce composant ou ce service dépend-il de choses qu'il n'utilise pas ? Les règles métier importent-elles un détail technique qu'elles pourraient ignorer ? Ces questions s'appliquent aussi bien à un contrôleur Spring qu'à un composant React, et mènent à des discussions concrètes plutôt qu'à des débats de doctrine.

<aside class="key-takeaways">

SOLID décline la recherche d'un couplage faible et d'une cohésion forte. Responsabilité unique : une seule raison de changer, un seul acteur demandeur. Ouvert et fermé : ajouter un comportement sans modifier l'existant, par polymorphisme ou composition, en choisissant les axes de variation. Substitution de Liskov : un sous-type respecte le contrat du parent (pas de préconditions renforcées, de postconditions affaiblies ni d'exceptions inattendues), y compris pour les composants qui en enveloppent d'autres. Ségrégation des interfaces : ne dépendre que de ce qu'on utilise. Inversion des dépendances : le métier définit des abstractions que les détails implémentent. Ces principes s'appliquent aux fonctions, hooks, modules et API, et s'utilisent en réponse à une douleur concrète, pas par anticipation.

</aside>
