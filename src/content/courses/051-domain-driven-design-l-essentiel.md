---
number: 51
title: "Domain-Driven Design : l'essentiel"
goal: "Bounded contexts, langage ubiquitaire, agrégats : les idées utiles sans le jargon."
part: "V"
---

Le Domain-Driven Design (DDD), ou conception pilotée par le domaine, a la réputation d'une méthode lourde, chargée d'un vocabulaire intimidant : agrégats, objets valeur, couches anticorruption, cartes des contextes. Le livre fondateur (2003) est épais, et beaucoup d'équipes n'en ont retenu que des motifs de code appliqués mécaniquement. Pourtant, ses idées les plus utiles sont simples et s'appliquent bien au-delà des projets qui se réclament du DDD : parler le même langage que le métier, reconnaître qu'un même mot n'a pas le même sens partout, et tracer des frontières de cohérence explicites autour des données qui doivent changer ensemble. Le chapitre 46 avait annoncé que ce chapitre formaliserait les contextes délimités ; le chapitre 50 avait placé les entités et leurs invariants au centre de l'architecture. Ce chapitre relie les deux : il présente d'abord le volet stratégique du DDD, qui découpe un système, puis son volet tactique, qui structure le code à l'intérieur d'un contexte.

## Le problème que le DDD adresse

Le DDD part d'un constat : dans les logiciels de gestion, la difficulté principale n'est pas technique mais métier. Les règles de tarification, les cycles de vie d'un contrat, les exceptions accumulées au fil des années forment une complexité qui ne disparaît pas avec un meilleur framework. Le danger est que cette complexité se disperse dans le code : un peu dans les contrôleurs, un peu dans les requêtes SQL, un peu dans des services utilitaires, jusqu'à ce que personne ne puisse dire où se trouve une règle.

La réponse du DDD est de construire un **modèle du domaine** : une représentation simplifiée et utile du métier, partagée entre experts métier et développeurs, et exprimée directement dans le code. Le modèle n'est pas un diagramme exhaustif de la réalité ; c'est un choix de ce qui compte pour résoudre les problèmes du logiciel. Une carte routière et une carte géologique décrivent le même territoire de façon différente, et aucune n'est plus vraie que l'autre : chacune sert un usage. Ce modèle s'affine au fil des conversations, des erreurs et des nouveaux besoins, et le code doit pouvoir suivre.

## Le langage ubiquitaire

Le premier outil du DDD est le **langage ubiquitaire** : un vocabulaire commun aux experts métier et à l'équipe technique, utilisé partout, dans les réunions, les tickets, la documentation, les tests et le code. Si les gestionnaires parlent de « souscription » et de « résiliation », le code contient une classe `Souscription` et une méthode `resilier`, et non un `ContratEntity` modifié par un `updateStatus(3)`.

Ce langage a deux effets. Il réduit les traductions, donc les erreurs : quand un expert dit qu'une souscription « suspendue » peut être « réactivée » mais qu'une souscription « résiliée » ne le peut pas, la règle se retrouve presque mot pour mot dans le code. Il révèle aussi les ambiguïtés : quand deux personnes utilisent le même mot pour deux choses différentes, ou deux mots pour la même chose, la discussion le fait apparaître, et le modèle s'améliore. Un glossaire partagé, tenu à jour par l'équipe, matérialise ce langage. Il est plus utile qu'il n'y paraît, à condition que les noms du code en soient réellement tirés.

## Les contextes délimités

La découverte la plus importante du DDD est qu'un modèle unique pour toute une organisation est une illusion. Le mot « client » n'a pas le même sens pour l'équipe commerciale (un prospect avec un historique d'échanges), pour la facturation (une entité avec une adresse de facturation, un numéro de TVA et des conditions de paiement) et pour le support (une personne avec des tickets et un niveau de service). Vouloir une classe `Client` qui satisfait tout le monde produit un objet énorme, aux champs à moitié remplis, que personne n'ose modifier.

Le **contexte délimité** (bounded context) est la frontière à l'intérieur de laquelle un modèle et son langage sont cohérents. Dans le contexte de la facturation, « client » a un sens précis ; dans celui du support, il en a un autre, et c'est normal. Chaque contexte a son propre modèle, souvent sa propre base de données, et idéalement une seule équipe responsable. Les contextes se correspondent par des identifiants communs et des échanges explicites, pas par un modèle partagé.

C'est la notion qui donne un fondement aux découpages du chapitre 46. Un module d'un monolithe modulaire ou un microservice bien découpé correspond en général à un contexte délimité, ou à une partie de contexte. L'inverse est faux : un contexte délimité n'impose pas un service séparé, et découper un contexte en plusieurs microservices qui partagent le même modèle produit le monolithe distribué décrit au chapitre 46. La loi de Conway y apparaît aussi : des frontières de contexte qui suivent les frontières d'équipes sont plus faciles à maintenir.

## La carte des contextes

Une fois les contextes identifiés, il reste à décrire leurs relations. La **carte des contextes** (context map) recense les contextes et la nature de chaque relation, qui est autant organisationnelle que technique. Plusieurs relations types reviennent souvent :

- **Client et fournisseur** : le contexte en aval dépend du contexte en amont, qui tient compte de ses besoins dans ses priorités.
- **Conformiste** : l'aval adopte tel quel le modèle de l'amont, faute de pouvoir l'influencer. C'est fréquent face à un grand fournisseur externe.
- **Couche anticorruption** : l'aval traduit le modèle de l'amont dans son propre langage à travers une couche dédiée, pour ne pas laisser un modèle étranger ou ancien contaminer le sien. C'est l'adaptateur du chapitre 49 appliqué à la frontière entre deux modèles.
- **Noyau partagé** : deux contextes partagent une petite partie du modèle, avec le coût de coordination que cela implique.
- **Service hôte ouvert et langage publié** : l'amont expose un protocole stable et documenté, un format d'échange pensé pour être consommé par plusieurs contextes, plutôt que son modèle interne.

La carte rend visibles les dépendances et les rapports de force. Une couche anticorruption autour d'un ancien progiciel, par exemple, permet de construire un modèle propre sans attendre que l'ancien système disparaisse, ce qui rejoint le motif de l'étrangleur du chapitre 46.

## Sous-domaines : où investir

Tous les domaines d'une organisation ne méritent pas le même effort. Le DDD distingue trois types de **sous-domaines**. Le **cœur** (core domain) est ce qui différencie l'organisation de ses concurrents : un moteur de tarification, un algorithme de recommandation, une gestion fine des contrats. C'est là que se concentrent la modélisation soignée, les meilleurs développeurs et les architectures du chapitre 50. Les sous-domaines de **support** sont nécessaires et spécifiques, mais sans avantage concurrentiel : un développement simple, éventuellement CRUD, suffit. Les sous-domaines **génériques** sont les mêmes partout (authentification, envoi de courriels, comptabilité générale) : on les achète ou on utilise une solution existante.

Cette distinction est peut-être l'apport le plus rentable du DDD, car elle évite deux erreurs symétriques : appliquer toute la cérémonie tactique à un formulaire d'administration, et traiter le cœur du métier comme un simple CRUD.

## Entités et objets valeur

À l'intérieur d'un contexte, le volet tactique fournit des briques de modélisation. Une **entité**, au sens du DDD, est un objet défini par son identité, qui persiste à travers ses changements d'état : une commande reste la même commande quand on y ajoute une ligne ou qu'on change son statut. C'est l'entité du domaine du chapitre 50, qui porte des règles et des invariants, avec en plus cette notion d'identité stable.

Un **objet valeur** (value object), à l'inverse, est défini uniquement par ses attributs : deux montants de 10 euros sont interchangeables, et une adresse identique est la même adresse. Un objet valeur est immuable ; pour le modifier, on en crée un nouveau. Il valide ses données à la construction et porte les opérations qui lui sont propres.

```java
public record Montant(BigDecimal valeur, Devise devise) {
    public Montant {
        if (valeur.signum() < 0) throw new IllegalArgumentException("Montant négatif");
    }
    public Montant ajouter(Montant autre) {
        if (!devise.equals(autre.devise)) throw new DevisesDifferentes();
        return new Montant(valeur.add(autre.valeur), devise);
    }
}
```

Les objets valeur sont sous-utilisés. Remplacer des `BigDecimal`, des `String` et des `long` nus par `Montant`, `AdresseEmail` ou `CommandeId` élimine une catégorie entière d'erreurs (additionner des euros et des dollars, passer un identifiant de client à la place d'un identifiant de commande) et rassemble la validation en un seul endroit. C'est souvent la première pratique du DDD à adopter, car elle ne coûte presque rien.

## Les agrégats

L'**agrégat** est la notion tactique la plus importante et la plus souvent mal comprise. C'est un groupe d'objets, entités et objets valeur, traité comme une unité de cohérence : ses invariants sont garantis à la fin de chaque transaction. Une commande et ses lignes forment typiquement un agrégat, parce que la règle « le total ne dépasse pas le plafond de crédit » porte sur l'ensemble. L'agrégat a une **racine**, la seule entité accessible de l'extérieur ; on ne modifie jamais une ligne directement, on passe par la commande.

```java
public class Commande {                       // racine de l'agrégat
    private final CommandeId id;
    private final ClientId clientId;          // référence par identifiant
    private final List<LigneCommande> lignes = new ArrayList<>();
    private StatutCommande statut = StatutCommande.BROUILLON;

    public void ajouterLigne(ProduitId produit, int quantite, Montant prix) {
        if (statut != StatutCommande.BROUILLON) throw new CommandeFigee(id);
        if (lignes.size() >= 50) throw new TropDeLignes(id);
        lignes.add(new LigneCommande(produit, quantite, prix));
    }
}
```

Quelques règles de conception découlent de cette définition. Les agrégats doivent rester **petits** : un agrégat qui englobe le client, toutes ses commandes et leurs factures sera chargé en entier à chaque modification et deviendra un point de contention. Les agrégats se **référencent par identifiant**, comme `clientId` ci-dessus, et non par des liens d'objets qui inviteraient à modifier plusieurs agrégats à la fois. Une transaction ne modifie en principe **qu'un seul agrégat** ; quand une action doit en affecter plusieurs, on accepte une cohérence à terme, en propageant le changement par un événement. Le dépôt (repository) charge et enregistre un agrégat entier, par sa racine : on a un dépôt de commandes, pas de lignes de commande. Spring Data, vu au chapitre 45, s'y prête bien, et la partie consacrée aux design patterns reviendra sur ce motif.

La question pratique est de savoir quelles règles doivent être vraies immédiatement et lesquelles peuvent l'être quelques secondes plus tard. « Une commande ne dépasse pas cinquante lignes » doit être vraie à tout instant : elle appartient à l'agrégat. « Le stock est décrémenté après la commande » peut attendre : elle passe par un événement vers un autre agrégat, voire un autre contexte.

## Événements du domaine et services du domaine

Un **événement du domaine** est un fait passé, significatif pour le métier, nommé dans le langage ubiquitaire : `CommandeValidee`, `SouscriptionResiliee`. Il permet aux agrégats et aux contextes de réagir sans se connaître, et c'est le mécanisme naturel de la cohérence à terme entre agrégats. Publié de façon fiable avec le motif outbox du chapitre 42, il devient la brique de base de l'architecture événementielle étudiée au chapitre 52.

Certaines règles ne relèvent naturellement d'aucune entité : le calcul d'un prix qui combine un catalogue, une grille de remises et un contrat, par exemple. On les place dans un **service du domaine**, une opération sans état nommée dans le langage du métier. Il ne faut pas le confondre avec le cas d'utilisation du chapitre 50, qui orchestre une intention de l'utilisateur sans contenir de règle métier ; un cas d'utilisation peut appeler un service du domaine.

## Découvrir le domaine : l'event storming

Le DDD est d'abord une pratique de collaboration. L'**event storming** en est l'atelier le plus répandu : experts métier et développeurs collent sur un long mur des notes représentant les événements du domaine, dans l'ordre chronologique, puis ajoutent les commandes qui les déclenchent, les acteurs, les règles et les points de friction. En quelques heures, le flux réel du métier apparaît, avec ses zones floues. Les frontières entre contextes se repèrent là où le vocabulaire change, où les équipes changent, ou là où un événement fait passer le relais d'un processus à un autre.

## Pièges courants

Le premier piège est le **DDD tactique sans DDD stratégique** : des agrégats, des objets valeur et des dépôts partout, mais un modèle unique pour toute l'application et aucun travail sur le langage. On obtient la cérémonie sans le bénéfice. Le deuxième est le **modèle anémique** : des entités réduites à des accesseurs, dont toutes les règles vivent dans des services ; le code ressemble à du DDD, mais les invariants ne sont protégés nulle part. Le troisième est l'**agrégat géant**, construit en suivant les relations de la base plutôt que les règles de cohérence, avec des conflits de verrouillage et des chargements coûteux. Le quatrième est d'assimiler automatiquement chaque contexte à un microservice, ou d'appliquer le DDD à un sous-domaine générique ou de support, où il coûte plus qu'il ne rapporte.

## Côté frontend

Les idées stratégiques du DDD s'appliquent aussi au frontend. Une grande application gagne à être découpée en zones fonctionnelles alignées sur les contextes du backend (commandes, catalogue, compte), chacune avec ses composants, ses hooks et ses types, plutôt qu'en dossiers techniques globaux. Les types du langage ubiquitaire (`Souscription`, `StatutSouscription` en union de littéraux) rendent l'interface plus lisible que des objets génériques. Une couche anticorruption a aussi sa place côté client : une fonction qui transforme la réponse d'une API ancienne ou externe en types propres à l'application, pour que les composants ne dépendent pas du format reçu. Le chapitre 54 prolonge ces idées à l'échelle d'une organisation avec les micro-frontends.

<aside class="key-takeaways">

Le DDD place le modèle du métier au centre et se divise en deux volets. Le volet stratégique, le plus rentable, repose sur le langage ubiquitaire partagé avec les experts, les contextes délimités où un modèle et son vocabulaire restent cohérents, la carte des contextes qui décrit leurs relations (client et fournisseur, conformiste, couche anticorruption) et la distinction entre sous-domaines cœur, de support et génériques. Le volet tactique fournit les entités définies par leur identité, les objets valeur immuables, les agrégats qui forment des frontières de cohérence petites, référencées par identifiant et modifiées une à la fois, et les événements du domaine qui propagent les changements. On réserve l'effort de modélisation au cœur du métier.

</aside>
