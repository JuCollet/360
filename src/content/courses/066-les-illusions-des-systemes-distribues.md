---
number: 66
title: "Les illusions des systèmes distribués"
goal: "Connaître les fausses hypothèses qui font tomber les systèmes en production."
part: "VII"
---

Un système distribué est un ensemble de programmes qui s'exécutent sur des machines différentes et collaborent en s'échangeant des messages par le réseau. Leslie Lamport en a donné une définition restée célèbre, en substance : un système distribué est un système dans lequel la panne d'une machine dont on ignorait l'existence peut rendre votre propre ordinateur inutilisable. Cette partie consacrée aux systèmes distribués commence par les fausses hypothèses qui font tomber ces systèmes en production. Elles ont été rassemblées dans les années 1990 chez Sun Microsystems, par Peter Deutsch puis James Gosling, sous le nom des **huit illusions de l'informatique distribuée**. Chacune paraît évidente une fois énoncée, et pourtant chacune est oubliée, dans le code, à un moment ou à un autre.

## Pourquoi « distribué » concerne tout le monde

On associe volontiers les systèmes distribués aux géants du web, avec leurs milliers de serveurs. En réalité, presque toute application moderne en est un. Un backend modeste parle à une base de données, à un cache, à un service de courriel, à un prestataire de paiement et à une file de messages ; le navigateur de l'utilisateur, à l'autre bout, est lui-même un nœud du système. Le chapitre 46 a montré qu'un découpage en microservices multiplie ces frontières, et qu'un découpage maladroit produit un monolithe distribué qui cumule les défauts des deux mondes.

La différence fondamentale avec un appel de fonction local est simple : un appel local réussit ou lève une erreur, toujours, et immédiatement. Un appel distant a une troisième issue, la plus dangereuse : **on ne sait pas**. La requête est peut-être perdue, peut-être en cours de traitement, peut-être traitée mais sa réponse perdue. Toutes les illusions qui suivent découlent, d'une façon ou d'une autre, de l'oubli de cette troisième issue.

## Première illusion : le réseau est fiable

Les paquets se perdent, les connexions se coupent, un équilibreur de charge redémarre, un câble est débranché, une mise à jour de pare-feu ferme un port. Le protocole TCP, vu dans la partie consacrée au réseau, masque une partie de ces incidents en retransmettant les paquets perdus, mais il ne peut rien contre une connexion qui tombe au milieu d'un échange.

La conséquence la plus subtile concerne l'**ambiguïté** évoquée plus haut. Un client envoie « débiter 50 euros », le serveur exécute le débit, puis la connexion tombe avant que la réponse n'arrive. Le client voit une erreur. S'il réessaie naïvement, le compte est débité deux fois ; s'il ne réessaie pas, il croit à tort que l'opération a échoué. La seule réponse robuste est de rendre l'opération **idempotente**, avec une clé d'idempotence, comme l'a détaillé le chapitre 43 : le serveur reconnaît la répétition et renvoie le résultat du premier traitement.

```java
HttpRequest req = HttpRequest.newBuilder(uri)
    .timeout(Duration.ofSeconds(3))
    .header("Idempotency-Key", operation.id().toString())
    .POST(BodyPublishers.ofString(json))
    .build();
// En cas d'échec réseau : réessayer avec la même clé
```

## Deuxième illusion : la latence est nulle

Un appel de fonction se mesure en nanosecondes ; un aller-retour dans le même centre de données, en centaines de microsecondes ; un aller-retour entre continents, en dizaines voire centaines de millisecondes. Ces ordres de grandeur, que l'on retrouve dans les tableaux de latences souvent cités par les ingénieurs, changent la façon de concevoir.

```javascript
  Accès à la mémoire vive        ~ 100 ns
  Lecture aléatoire sur SSD      ~ 100 µs
  Aller-retour même datacenter   ~ 0,5 ms
  Aller-retour Europe - USA      ~ 80 ms
  Aller-retour réseau mobile     ~ 50 à 500 ms
```

Le piège typique est le code qui traite un appel distant comme un appel local, dans une boucle : charger cent produits un par un auprès d'un service de catalogue, c'est cent allers-retours. C'est le problème des N+1 requêtes du chapitre 60, transposé au réseau. Les remèdes sont connus : regrouper les appels (un point d'accès qui accepte une liste d'identifiants), paralléliser ceux qui sont indépendants, mettre en cache ce qui change peu, et concevoir des API moins bavardes, qui renvoient en une fois ce dont l'écran a besoin.

## Troisième illusion : la bande passante est infinie

La bande passante a énormément augmenté, mais la quantité de données envoyées aussi. Une API qui renvoie des objets complets avec toutes leurs relations alors que l'écran n'affiche que trois champs, une liste sans pagination qui grossit avec les années, des images non compressées, des journaux trop bavards envoyés à un service central : tout cela finit par saturer un lien, ralentir les réponses et coûter cher. La pagination du chapitre 41, la sélection des champs que permet GraphQL au chapitre 38, les formats binaires compacts comme Protobuf au chapitre 39 et la compression des réponses sont autant de réponses à cette illusion.

## Quatrième illusion : le réseau est sûr

Supposer que le réseau interne est un lieu de confiance, parce qu'il est derrière un pare-feu, est l'hypothèse qu'exploitent la plupart des attaques après une première intrusion. Un attaquant qui a compromis une machine écoute le trafic non chiffré et appelle directement les services internes qui ne vérifient pas l'identité de l'appelant. La partie consacrée à la sécurité a présenté la réponse moderne : chiffrer tout le trafic, y compris interne, authentifier chaque appel entre services, appliquer le moindre privilège et ne jamais accorder de confiance sur la seule base de la provenance réseau. C'est l'esprit de l'approche dite zéro confiance.

## Cinquième illusion : la topologie ne change pas

Dans un environnement moderne, les machines vont et viennent. Les conteneurs redémarrent avec une nouvelle adresse IP, l'orchestrateur déplace les instances, la mise à l'échelle automatique en ajoute et en retire, une base bascule sur sa réplique. Un client qui a mémorisé une adresse IP, ou qui garde indéfiniment en cache une résolution DNS, finit par appeler une machine qui n'existe plus.

On s'appuie donc sur des noms plutôt que sur des adresses, sur un mécanisme de **découverte de services** qui sait quelles instances sont vivantes, et sur des connexions qui se rétablissent d'elles-mêmes. Les pools de connexions vers une base de données doivent valider leurs connexions et en ouvrir de nouvelles après une bascule. Ces mécanismes seront repris dans la partie consacrée à l'infrastructure et au DevOps, avec Kubernetes.

## Sixième illusion : il y a un seul administrateur

Un système de taille réelle traverse plusieurs équipes, plusieurs fournisseurs et parfois plusieurs entreprises. L'équipe réseau change une règle de pare-feu, le fournisseur cloud modifie une limite de débit, un partenaire met à jour son API sans prévenir, une autre équipe déploie une version de son service le vendredi soir. Personne n'a la vue complète, et personne ne peut tout arrêter pour faire une maintenance coordonnée.

Il faut donc des contrats explicites entre les parties, des versions d'API compatibles comme le prévoit le chapitre 40, des configurations versionnées, une observabilité qui permet de savoir rapidement qui a changé quoi, et la capacité de dégrader le service plutôt que de tomber quand un partenaire est indisponible.

## Septième illusion : le transport ne coûte rien

Envoyer un message a un coût en temps de calcul, pour sérialiser et désérialiser les données, et un coût financier, souvent sous-estimé. Les fournisseurs cloud facturent généralement le trafic sortant de leur réseau et le trafic entre zones de disponibilité. Une architecture qui fait transiter chaque requête par cinq services répartis dans trois zones, avec des charges utiles volumineuses en JSON, voit cette ligne de la facture grimper avec le trafic. Le choix du format de sérialisation, la proximité des services qui se parlent beaucoup et la limitation des allers-retours ont donc un effet direct sur les coûts.

## Huitième illusion : le réseau est homogène

Les clients d'un système ne se ressemblent pas : navigateurs récents et anciens, applications mobiles dont certains utilisateurs n'ont pas fait la mise à jour depuis un an, réseaux 4G instables, Wi-Fi d'hôtel qui coupe les connexions longues, proxys d'entreprise qui modifient les en-têtes. Côté serveur, les services sont écrits dans des langages différents, avec des bibliothèques qui ne sérialisent pas les dates ou les nombres décimaux de la même façon. Les formats d'échange standardisés, les schémas explicites et la tolérance aux champs inconnus, recommandée par le chapitre 40, limitent les surprises.

## Au-delà des huit : pannes partielles et temps

Deux autres réalités complètent la liste. La première est la **panne partielle** : dans un système local, tout fonctionne ou tout est arrêté ; dans un système distribué, une partie peut fonctionner pendant qu'une autre est en panne, lente ou isolée. Le cas le plus difficile n'est pas la machine morte, que l'on détecte assez vite, mais la machine **lente**, qui répond en trente secondes au lieu de cinquante millisecondes. Vue de l'extérieur, une machine lente est indiscernable d'une machine morte tant que la réponse n'est pas arrivée, et les appelants qui l'attendent sans délai maximal immobilisent leurs propres ressources, jusqu'à tomber à leur tour.

La seconde réalité est le **temps** : chaque machine a sa propre horloge, qui dérive, et l'on ne peut pas ordonner des événements de machines différentes en comparant leurs heures. Le chapitre 69 est consacré à ce problème. Ces deux réalités fondent les compromis présentés au chapitre 67 avec le théorème CAP.

## Concevoir en conséquence

Accepter ces illusions ne veut pas dire renoncer, mais concevoir chaque appel distant comme un appel qui peut échouer, tarder ou réussir sans qu'on le sache. Cela se traduit par quelques réflexes. Chaque appel a un **délai maximal**, choisi en fonction du besoin, et jamais la valeur infinie par défaut de certaines bibliothèques. Les nouveaux essais se font avec une attente exponentielle et de la gigue, et seulement sur des opérations idempotentes, comme l'a montré le chapitre 43. Le disjoncteur et l'isolation des ressources, présentés au chapitre 73, empêchent une dépendance défaillante d'entraîner tout le système. Les communications qui n'ont pas besoin d'une réponse immédiate passent par une file, comme au chapitre 42, ce qui découple la disponibilité des services.

Il faut enfin pouvoir **observer** le système : un identifiant de corrélation propagé d'un service à l'autre et le traçage distribué permettent de reconstituer le parcours d'une requête. Certaines équipes vont jusqu'à provoquer volontairement des pannes en production, de façon contrôlée, pour vérifier que le système y résiste : c'est l'ingénierie du chaos.

## Pièges courants

Le premier piège est l'**appel distant déguisé** : une bibliothèque qui donne à un appel réseau l'apparence d'une méthode locale, sans exception spécifique ni délai visible, encourage à l'appeler dans une boucle ou au milieu d'une logique complexe. Les anciens frameworks d'appel de procédure distante ont souffert de cette transparence trompeuse. Le deuxième est la **transaction qui englobe un appel distant** : ouvrir une transaction de base, appeler un service externe, puis valider, garde des verrous ouverts pendant toute la latence de l'appel et laisse les deux systèmes incohérents si l'un échoue. Le chapitre 72 présente la saga, qui traite ce problème proprement.

Le troisième piège est le **délai maximal absent ou mal dimensionné**, ou des délais incohérents entre couches : un client qui attend trois secondes un service qui, lui, attend dix secondes sa base, gaspille du travail qui ne sera jamais utilisé. Le quatrième est de tester uniquement le chemin heureux, sur une machine de développement où tous les services tournent en local avec une latence nulle : les pannes réelles ne se découvrent alors qu'en production.

## Côté frontend

Le navigateur est le nœud le plus exposé du système. Il vit sur des réseaux mobiles instables, perd la connexion dans un tunnel, se met en veille au milieu d'une requête. Toutes les illusions s'y appliquent. Un utilisateur qui clique deux fois sur « Payer » parce que rien ne s'affiche envoie deux requêtes : le bouton doit se désactiver, et la requête porter une clé d'idempotence. Deux recherches lancées l'une après l'autre peuvent recevoir leurs réponses dans l'ordre inverse, et la plus ancienne écrase alors la plus récente : il faut annuler la précédente avec un `AbortController`, comme au chapitre 58, ou ignorer les réponses périmées.

```javascript
const reponse = await fetch(url, {
  signal: AbortSignal.any([
    controleur.signal,           // annulation par l'interface
    AbortSignal.timeout(8000),   // délai maximal
  ]),
});
```

Les bibliothèques comme TanStack Query intègrent plusieurs de ces réponses : nouveaux essais avec attente croissante, déduplication des requêtes identiques, revalidation au retour de la connexion. La mise à jour optimiste, qui suppose le succès et revient en arrière en cas d'erreur, est une façon assumée de vivre avec la latence plutôt que de la faire subir à l'utilisateur.

<aside class="key-takeaways">

Un appel distant peut réussir, échouer ou se terminer sans qu'on sache ce qui s'est passé, et cette troisième issue est la source de la plupart des problèmes. Les huit illusions rappellent que le réseau n'est ni fiable, ni instantané, ni illimité, ni sûr, ni stable, ni administré par une seule personne, ni gratuit, ni homogène. S'y ajoutent les pannes partielles, où une machine lente est indiscernable d'une machine morte, et l'absence d'horloge commune. On conçoit donc chaque appel distant avec un délai maximal, des nouveaux essais limités aux opérations idempotentes, un disjoncteur, des communications asynchrones quand c'est possible, et une observabilité qui suit les requêtes d'un service à l'autre. Le navigateur, premier nœud du système, est soumis aux mêmes règles.

</aside>
