---
numero: 46
titre: "Monolithe, monolithe modulaire, microservices"
objectif: "Connaître les vrais compromis de chaque approche, au-delà de la mode."
partie: "V"
---

Peu de débats techniques ont été aussi marqués par la mode que celui qui oppose le monolithe aux microservices. Pendant une décennie, découper une application en dizaines de petits services a semblé être la marque d'une architecture moderne ; depuis, de nombreuses équipes ont fait le chemin inverse après avoir découvert ce que coûtait ce découpage. La bonne réponse dépend moins de la technique que de la taille de l'organisation, de la maturité de l'outillage et de la stabilité du domaine. Ce chapitre ouvre la partie consacrée à l'architecture en posant les trois grandes options, le monolithe, le monolithe modulaire et les microservices, avec leurs compromis réels, la question des données qui décide de presque tout, et la manière de passer de l'une à l'autre sans tout réécrire.

## Ce que l'on découpe vraiment

Avant de comparer, il faut distinguer deux découpages que l'on confond souvent. Le **découpage logique** sépare le code en parties ayant chacune une responsabilité, avec des frontières qu'on s'interdit de franchir. Le **découpage physique** sépare les unités de déploiement : des programmes distincts, lancés dans des processus distincts, qui communiquent par le réseau. Un monolithe peut être très bien découpé logiquement ; des microservices peuvent être très mal découpés logiquement. La plupart des déceptions viennent d'avoir payé le prix du découpage physique en espérant obtenir les bénéfices du découpage logique.

L'unité de déploiement a une conséquence simple et lourde : ce qui est déployé ensemble change ensemble, échoue ensemble et passe à l'échelle ensemble. Tout le débat revient à décider quelles parties du système doivent pouvoir évoluer, tomber en panne et monter en charge indépendamment des autres.

## Le monolithe

Un **monolithe** est une application déployée comme une seule unité : un seul artefact, un seul processus (éventuellement répliqué derrière un répartiteur de charge), en général une seule base de données. Les applications Spring du chapitre 45 sont très souvent des monolithes. Le mot a pris une connotation péjorative qu'il ne mérite pas, car ses avantages sont considérables. Un appel entre deux parties du code est un appel de fonction : il prend quelques nanosecondes, ne peut pas se perdre en route et ne nécessite ni sérialisation ni gestion d'erreur réseau. Une opération qui touche plusieurs tables s'exécute dans une transaction ACID unique, comme au chapitre 16. Le refactoring est assisté par le compilateur et l'éditeur, qui retrouvent tous les appelants. On débogue avec un point d'arrêt, on lit une trace d'appel complète, on lance l'application entière sur un poste de développement.

L'analogie frontend est l'application React classique, construite en un seul paquet et déployée d'un bloc : personne ne trouve cela archaïque, et c'est la bonne solution tant que l'équipe et le produit tiennent dans ce cadre.

## Les vraies limites du monolithe

Les problèmes du monolithe apparaissent avec la taille, et surtout avec le nombre de personnes qui travaillent dessus. Sans frontières internes, n'importe quelle classe peut appeler n'importe quelle autre et lire n'importe quelle table : au fil des années, le code devient un enchevêtrement où chaque modification a des effets imprévus, ce qu'on appelle familièrement le « plat de spaghettis ». Le déploiement devient un goulot : une seule équipe bloquée par un test rouge empêche toutes les autres de livrer, et les mises en production se font rares, donc grosses, donc risquées. La montée en charge est globale : si seule la génération de rapports consomme beaucoup de mémoire, il faut répliquer l'application entière. Une fuite mémoire dans un recoin fait tomber tout le reste. Enfin, le choix technologique est unique : une partie qui gagnerait à être écrite dans un autre langage ne peut pas l'être.

Il faut noter que le premier de ces problèmes, l'enchevêtrement, n'est pas une propriété du monolithe mais du manque de discipline de découpage. Les microservices ne le résolvent pas : ils le déplacent sur le réseau, où il coûte beaucoup plus cher.

## Le monolithe modulaire

Le **monolithe modulaire** garde une seule unité de déploiement mais impose des frontières logiques strictes. L'application est divisée en **modules** alignés sur les domaines métier, par exemple catalogue, commandes, facturation et expédition, et non sur les couches techniques. Chaque module expose une interface publique réduite et cache tout le reste ; les autres modules ne peuvent passer que par cette interface. Chaque module possède ses tables, idéalement dans un schéma séparé, et aucun autre module ne les lit directement.

```javascript
src/
  catalogue/
    api/            // interface publique : CatalogueApi, DTO exposés
    interne/        // services, entités, dépôts : invisibles de l'extérieur
  commandes/
    api/
    interne/
  facturation/
    api/
    interne/
```

Ces règles ne valent que si elles sont vérifiées automatiquement, faute de quoi elles s'érodent en quelques mois. Plusieurs outils le permettent : des tests d'architecture qui échouent si une classe de `commandes` importe une classe de `facturation.interne`, des modules du langage qui déclarent explicitement ce qu'ils exportent, ou des outils dédiés comme Spring Modulith, qui vérifie les dépendances entre paquets et documente les modules.

```java
@Test
void les_modules_ne_touchent_pas_aux_internes_des_autres() {
    ApplicationModules.of(Application.class).verify();
}
```

Les modules communiquent par appels directs à l'interface publique quand une réponse immédiate est nécessaire, ou par **événements internes** publiés dans le même processus quand l'émetteur n'a pas besoin de connaître ses destinataires : la commande publie « commande payée », la facturation et l'expédition réagissent. L'analogie frontend est le monorepo découpé en paquets avec des règles de lint qui interdisent d'importer les fichiers internes d'un autre paquet.

Le monolithe modulaire conserve presque tous les avantages du monolithe (transactions locales, appels en mémoire, déploiement simple) tout en résolvant le problème de l'enchevêtrement. C'est aujourd'hui le point de départ recommandé pour la plupart des projets, et c'est aussi la meilleure préparation à un éventuel découpage futur : un module bien isolé, qui possède ses données et communique par une interface et des événements, s'extrait en service sans drame.

## Les microservices

Dans une architecture **microservices**, chaque domaine devient un service indépendant : un programme distinct, déployé séparément, avec sa propre base de données, communiquant avec les autres par le réseau, en REST (chapitre 37) ou en gRPC (chapitre 39) ou par messages (chapitre 42). Les bénéfices sont réels quand ils sont recherchés pour de bonnes raisons. Chaque équipe déploie son service à son rythme, sans coordonner une mise en production commune. Chaque service monte en charge selon ses besoins. Une panne reste, en principe, confinée. Chaque service peut choisir sa technologie et sa base de données.

Le mot clé est **indépendance**. Un service qui ne peut pas être déployé sans que trois autres le soient en même temps n'est pas un microservice, c'est un morceau de monolithe relié aux autres par le réseau.

## Ce que coûtent les microservices

Le prix est élevé et souvent sous-estimé. Chaque appel entre services devient un appel réseau, mille fois plus lent qu'un appel de fonction et susceptible d'échouer : il faut des délais d'attente, des nouveaux essais avec attente exponentielle et de l'idempotence (chapitre 43), et des disjoncteurs que la partie consacrée aux systèmes distribués présente. Une chaîne de cinq appels synchrones dont chacun est disponible à 99,9 % n'est plus disponible qu'à environ 99,5 %. La latence s'additionne. Le débogage exige du traçage distribué pour suivre une requête à travers les services, et une journalisation centralisée.

L'exploitation change d'échelle : dix ou cinquante pipelines de déploiement, autant de tableaux de bord, des versions d'API à gérer entre services (chapitre 40), des tests de contrat pour vérifier qu'un fournisseur ne casse pas ses consommateurs, une plateforme d'orchestration comme Kubernetes. Sans une équipe plateforme et une automatisation solide, ce coût fixe écrase une petite organisation. Une règle empirique souvent citée : si l'on n'est pas capable de bien exploiter un monolithe (déploiement automatisé, supervision, alertes), on ne sera pas capable d'exploiter des microservices.

## Les données, le vrai point dur

La règle fondatrice des microservices est que chaque service possède ses données et que personne d'autre n'y accède directement. Une base partagée entre services recrée un couplage fort, plus caché que celui du code : renommer une colonne casse un service qu'on ne connaissait même pas. Mais cette règle a une conséquence majeure : une opération qui touche plusieurs services ne peut plus être une transaction ACID. Passer une commande qui réserve du stock, débite un paiement et planifie une livraison devient une suite d'étapes dans des bases différentes, dont certaines peuvent échouer après que d'autres ont réussi.

On remplace alors la transaction par une **saga** : une suite d'étapes locales, chacune avec une action de compensation qui annule son effet si une étape ultérieure échoue (libérer le stock réservé, rembourser le paiement). La publication fiable des événements qui enchaînent ces étapes passe par le motif outbox du chapitre 42. Le système devient **cohérent à terme** : pendant un court moment, un service peut voir une commande payée alors que le stock n'est pas encore réservé. Les jointures entre domaines disparaissent aussi : afficher une commande avec le nom du client et le titre des produits demande soit plusieurs appels, soit une copie locale des données utiles, entretenue par les événements des autres services. Tout cela est faisable, mais chaque frontière de service a un coût, et une frontière mal placée oblige à des sagas permanentes là où une transaction aurait suffi.

## La loi de Conway

La **loi de Conway** observe que l'architecture d'un système reflète la structure de communication de l'organisation qui le produit. Trois équipes qui se parlent peu produiront trois blocs reliés par des interfaces étroites ; une seule équipe produira naturellement un système d'un seul tenant. Les microservices sont d'abord une réponse organisationnelle : ils permettent à de nombreuses équipes autonomes de livrer sans se coordonner en permanence. Une équipe de huit personnes qui maintient vingt services n'en tire aucun bénéfice d'autonomie, seulement les coûts. On parle de **manœuvre de Conway inverse** quand une organisation structure délibérément ses équipes selon l'architecture qu'elle souhaite obtenir.

Le bon découpage suit les frontières du domaine métier, ce que le chapitre 51 formalise avec les contextes délimités du Domain-Driven Design. Le découpage par couche technique (un service pour l'accès aux données, un pour la logique) est presque toujours une erreur : chaque fonctionnalité traverse alors tous les services.

## Choisir et migrer

En pratique, la recommandation la plus partagée est de commencer par un monolithe modulaire, de laisser les frontières se stabiliser à mesure que le domaine est compris, et de n'extraire un service que pour une raison précise : une équipe qui a besoin de livrer indépendamment, une partie aux besoins de charge très différents, une exigence d'isolation (paiement, données sensibles), une technologie spécifique. Extraire tôt, quand les frontières sont encore mal comprises, conduit à les déplacer plus tard, ce qui coûte beaucoup plus cher entre deux services qu'entre deux modules.

Quand un vieux monolithe doit être découpé, on évite la réécriture complète, qui échoue souvent après des mois sans livraison. Le motif de l'**étrangleur** (strangler fig) procède par petites étapes : une façade, souvent la passerelle d'API ou le proxy inverse, reçoit tout le trafic ; on reconstruit une fonctionnalité dans un nouveau service, puis on redirige uniquement ses routes vers lui ; on recommence jusqu'à ce que l'ancien système, vidé de ses fonctions, puisse être retiré. Les données sont migrées progressivement, souvent en synchronisant ancienne et nouvelle base pendant la transition. Le même principe s'applique en frontend, quand une ancienne application est remplacée page par page derrière un même domaine.

## Pièges courants

Le **monolithe distribué** est le piège le plus fréquent : des services qui partagent une base, s'appellent en chaîne de façon synchrone pour chaque requête et doivent être déployés ensemble. On cumule alors les inconvénients des deux mondes, sans aucun des avantages. Le découpage **trop fin**, un service par entité ou presque, multiplie les appels réseau pour la moindre fonctionnalité ; on parle parfois de nanoservices. Les **appels synchrones en cascade** rendent la disponibilité de chaque service dépendante de celle de tous les autres ; préférer les événements quand l'appelant n'a pas besoin d'une réponse immédiate réduit ce couplage temporel, que le chapitre 47 détaille. Une **bibliothèque partagée** qui contient des modèles métier communs à tous les services force des mises à jour coordonnées et recrée le couplage qu'on voulait supprimer ; on ne partage que des utilitaires techniques stables. Enfin, adopter les microservices sans l'outillage (déploiement automatisé, traçage, supervision) transforme chaque incident en enquête de plusieurs heures.

Il existe aussi un piège inverse : refuser par principe toute extraction et laisser un monolithe sans frontières grossir indéfiniment. Le problème n'est pas le monolithe, mais l'absence de modules.

<aside class="retenir">

Il faut distinguer découpage logique et découpage physique : les bénéfices viennent surtout du premier, les coûts surtout du second. Le monolithe offre transactions locales, appels en mémoire et simplicité d'exploitation ; ses limites viennent de l'absence de frontières et du déploiement commun. Le monolithe modulaire impose des modules alignés sur le métier, propriétaires de leurs données, vérifiés automatiquement : c'est le point de départ recommandé. Les microservices apportent l'indépendance de déploiement et de montée en charge, au prix du réseau, des sagas, de la cohérence à terme et d'une exploitation lourde ; ils répondent d'abord à un besoin d'organisation (loi de Conway). On migre par étapes avec le motif de l'étrangleur, et on se méfie du monolithe distribué.

</aside>
