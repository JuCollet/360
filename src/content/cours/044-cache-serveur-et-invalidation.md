---
numero: 44
titre: "Cache serveur et invalidation"
objectif: "Utiliser Redis à bon escient et gérer le problème le plus dur : l'invalidation."
partie: "IV"
---

Un cache conserve le résultat d'une opération coûteuse pour le resservir sans la refaire. Le chapitre 8 a présenté le cache HTTP, dans le navigateur et dans les CDN, piloté par les en-têtes `Cache-Control` et `ETag`. Ce chapitre descend d'un niveau, dans le serveur lui-même : garder en mémoire le résultat d'une requête SQL lourde, d'un calcul de prix, d'un appel à un service tiers, ou une page de catalogue entière. Un développeur frontend connaît déjà le problème sous la forme de TanStack Query : chaque requête a une clé, une durée pendant laquelle la donnée est considérée fraîche, et après une mutation il faut invalider les bonnes clés pour ne pas afficher de données périmées. Le cache serveur pose exactement les mêmes questions, mais pour des milliers d'utilisateurs à la fois, avec plusieurs instances du service et des erreurs qui se voient moins. Une boutade attribuée à Phil Karlton affirme qu'il n'y a que deux choses difficiles en informatique, l'invalidation de cache et le nommage ; la difficulté est réelle, mais elle se maîtrise avec quelques principes.

## Quand mettre en cache

Un cache est utile quand trois conditions sont réunies : la donnée est lue beaucoup plus souvent qu'elle n'est écrite, la produire coûte cher, en temps ou en argent, et l'application tolère qu'elle soit légèrement périmée pendant un moment. Un catalogue de produits, la configuration d'un client, le résultat d'une agrégation recalculée toutes les heures, le profil public d'un utilisateur s'y prêtent bien. Un solde bancaire affiché avant un virement, un stock au moment de valider une commande, des droits d'accès juste après leur révocation s'y prêtent mal.

Un cache ne doit pas non plus masquer un défaut. Avant de mettre en cache une requête lente, on lit son plan d'exécution, comme au chapitre 15, on vérifie les index et l'on traque le problème N+1 du chapitre 20. Un cache posé sur une requête mal écrite accélère le cas courant, mais laisse intacte la lenteur au premier appel, après chaque expiration et après chaque redémarrage, précisément aux moments où la charge est la plus forte. Enfin, un cache ajoute une source de vérité secondaire, donc des incohérences possibles : on le justifie par une mesure, pas par réflexe.

## Cache local ou cache distribué

Le **cache local** vit dans la mémoire du processus : une table de hachage avec une politique d'éviction, comme Caffeine en Java ou un cache LRU en Node.js. Il est extrêmement rapide, sans aller-retour réseau ni sérialisation. Mais chaque instance a le sien : avec dix instances derrière un répartiteur de charge, une même donnée est calculée dix fois, et après une modification, une instance peut servir la nouvelle valeur pendant que sa voisine sert encore l'ancienne, ce qui donne des résultats qui changent d'un rafraîchissement à l'autre. Il disparaît aussi à chaque redémarrage.

Le **cache distribué** est un service partagé par toutes les instances, le plus souvent Redis ou, plus rarement aujourd'hui, Memcached. Toutes les instances voient la même valeur, et une invalidation s'applique partout d'un coup. En contrepartie, chaque lecture coûte un aller-retour réseau, de l'ordre de la milliseconde, plus la sérialisation, et le cache devient un composant à exploiter, surveiller et dimensionner. Les systèmes à fort trafic combinent souvent les deux : un petit cache local à durée de vie très courte devant le cache distribué, avec une notification par publication et abonnement pour invalider les caches locaux quand une donnée change.

## Redis en bref

Redis est un stockage clé-valeur en mémoire. Ses valeurs ne sont pas seulement des chaînes : il offre des tables de hachage, des listes, des ensembles, des ensembles triés par score, et des opérations atomiques sur chacun, comme incrémenter un compteur ou ajouter un élément à un classement. Chaque clé peut recevoir une durée de vie, après laquelle elle disparaît. Quand la mémoire est pleine, une **politique d'éviction** choisit quoi supprimer : les clés les moins récemment utilisées parmi toutes les clés, seulement parmi celles qui ont une durée de vie, ou rien du tout, auquel cas les écritures échouent. Pour un cache, on choisit en général une éviction par ancienneté d'utilisation sur toutes les clés.

Redis traite les commandes une par une, ce qui rend chaque opération atomique sans verrou, et peut exécuter un petit script de façon atomique. Ces propriétés en font un outil polyvalent : compteurs de limitation de débit comme au chapitre 41, files de tâches comme au chapitre 42, verrous distribués simples, classements en temps réel. Il peut persister ses données sur disque, mais on le traite par défaut comme un stockage qu'on peut perdre : toute donnée en cache doit pouvoir être reconstruite à partir de la source de vérité.

## Les stratégies de lecture et d'écriture

La stratégie la plus répandue est le **cache à côté**, ou cache-aside. L'application cherche d'abord la donnée dans le cache ; en cas d'absence, elle la lit dans la base, l'écrit dans le cache avec une durée de vie, et la renvoie.

```java
public Produit trouver(long id) {
    String cle = "v2:produit:" + id;
    Produit enCache = cache.lire(cle, Produit.class);
    if (enCache != null) {
        return enCache;
    }
    Produit produit = depot.trouverParId(id)
        .orElseThrow(() -> new ProduitIntrouvable(id));
    cache.ecrire(cle, produit, Duration.ofMinutes(10));
    return produit;
}

@Transactional
public void modifierPrix(long id, long nouveauPrix) {
    depot.modifierPrix(id, nouveauPrix);
    apresValidation(() -> cache.supprimer("v2:produit:" + id));
}
```

Le cache ne contient ainsi que ce qui est réellement lu, et une panne du cache dégrade les performances sans rendre le service indisponible. D'autres stratégies existent. En **lecture traversante**, c'est le cache lui-même qui va chercher la donnée manquante, ce qui simplifie le code appelant. En **écriture traversante**, chaque écriture passe par le cache, qui met à jour la base de façon synchrone : le cache est toujours à jour, mais chaque écriture paie les deux coûts. En **écriture différée**, le cache accepte l'écriture et la reporte plus tard en base, ce qui est rapide mais fait perdre des données si le cache tombe avant la synchronisation ; on la réserve aux compteurs ou aux statistiques dont la perte partielle est acceptable.

## Invalider : durée de vie et suppression explicite

Le moyen d'invalidation le plus simple est la **durée de vie**, ou TTL : une donnée expire au bout de dix minutes, et l'on accepte qu'elle soit périmée pendant au plus ce temps. C'est grossier mais robuste, et c'est le filet de sécurité de toutes les autres techniques : même si une invalidation explicite est oubliée, la donnée finit par se corriger. Le choix de la durée est un compromis métier, pas technique : combien de temps un prix périmé est-il acceptable ?

Pour une fraîcheur meilleure, on invalide explicitement à chaque modification. Il vaut mieux **supprimer** la clé que la **mettre à jour** avec la nouvelle valeur. Si deux requêtes modifient le même produit presque en même temps, leurs mises à jour du cache peuvent arriver dans l'ordre inverse de leurs écritures en base, et le cache garde durablement l'ancienne valeur. Une suppression, elle, est sans ordre : la prochaine lecture rechargera la valeur à jour. La suppression doit intervenir **après la validation** de la transaction, comme dans l'exemple : supprimer avant, c'est laisser une lecture concurrente recharger l'ancienne valeur, encore visible en base, juste avant le commit.

Même ainsi, une course subsiste. Une lecture manque le cache et lit l'ancienne valeur en base ; une écriture modifie la base et supprime la clé ; la lecture, plus lente, écrit enfin l'ancienne valeur dans le cache. La fenêtre est étroite mais réelle. On la ferme en partie par une seconde suppression différée de quelques secondes, ou par des clés qui embarquent la version de la donnée, et l'on compte sur la durée de vie pour borner le reste.

## Concevoir les clés

Une clé de cache doit contenir tout ce qui fait varier le résultat. Si la réponse dépend de la langue, du client organisationnel, de la devise ou des droits de l'utilisateur, ces éléments font partie de la clé. L'oublier n'est pas qu'un défaut de fraîcheur : mettre en cache sous la clé `tableau-de-bord` une page calculée pour un utilisateur, puis la servir au suivant, est une fuite de données. C'est la même erreur que l'oubli de l'en-tête `Vary` ou d'une directive `private` dans le cache HTTP du chapitre 8.

On organise les clés en espaces de noms, `produit:42`, `client:7:config`, et l'on y ajoute un **préfixe de version** lié au format des données : `v2:produit:42`. Quand un déploiement change la structure de l'objet mis en cache, on passe à `v3`, et les anciennes valeurs, devenues illisibles, ne sont plus jamais lues ; elles expirent d'elles-mêmes. Sans ce préfixe, un nouveau code qui désérialise un ancien format plante ou, pire, interprète mal les données.

Les collections sont plus difficiles à invalider que les éléments. Quand un produit change de prix, il faut invalider sa fiche, mais aussi toutes les pages de liste, de recherche et de catégorie où il apparaît, y compris des pages paginées comme au chapitre 41. On recourt alors à des **étiquettes**, chaque entrée de cache étant associée aux éléments qu'elle contient pour pouvoir invalider en groupe, ou à des durées de vie courtes sur les listes et longues sur les éléments. Une autre approche consiste à faire porter l'invalidation par les événements du chapitre 42 : chaque modification publie un événement, et un consommateur dédié supprime les clés concernées, ce qui centralise la logique au lieu de la disperser dans chaque écriture.

## La ruée sur le cache

Une clé très demandée, comme la page d'accueil d'un site, expire. Dans la milliseconde suivante, des centaines de requêtes la trouvent absente et lancent toutes en même temps le calcul coûteux qu'elle protégeait. La base, dimensionnée pour quelques requêtes par seconde sur ce calcul, en reçoit des centaines, ralentit, et les requêtes suivantes, qui ne trouvent toujours rien en cache, s'ajoutent à la file. C'est la **ruée sur le cache**, ou cache stampede.

Plusieurs parades existent. La **coalescence** des requêtes fait qu'une seule requête recalcule la valeur pendant que les autres attendent son résultat, grâce à un verrou court par clé ; c'est ce que fait TanStack Query côté navigateur quand plusieurs composants demandent la même clé. Le **recalcul anticipé** rafraîchit la valeur avant son expiration, soit par une tâche de fond, soit de façon probabiliste, une requête sur cent recalculant la valeur quand elle approche de son terme. Le **service de la valeur périmée pendant la revalidation**, le principe de `stale-while-revalidate` en HTTP et de la bibliothèque SWR en React, renvoie immédiatement l'ancienne valeur tout en déclenchant un recalcul en arrière-plan. Enfin, ajouter une part aléatoire aux durées de vie évite que des milliers de clés créées en même temps, par exemple au démarrage, expirent toutes à la même seconde.

Le démarrage à froid pose un problème voisin : après un redémarrage du cache ou un vidage complet, toutes les lectures vont en base. On réchauffe donc le cache avec les clés les plus demandées avant de lui envoyer du trafic, ou l'on redémarre les nœuds un par un.

## Les autres pièges

Une requête pour un identifiant qui n'existe pas ne trouve rien en cache ni en base, et retourne en base à chaque fois. Un attaquant qui enchaîne des identifiants inexistants contourne ainsi tout le cache. On met alors en cache l'absence elle-même, avec une durée de vie courte : c'est le **cache négatif**. À l'inverse, il ne faut pas mettre en cache une erreur passagère, comme l'indisponibilité d'un service tiers, au risque de la servir bien après que le service est revenu.

Une clé très sollicitée concentre toute la charge sur le seul nœud Redis qui la détient, même dans une grappe de dix nœuds : on la duplique sous plusieurs noms, ou on la place aussi en cache local. Les valeurs volumineuses, plusieurs mégaoctets, ralentissent tout le monde, puisque Redis traite les commandes une à une. Enfin, un cache sans métriques est une boîte noire : on suit le **taux de succès**, la latence, le nombre d'évictions et l'occupation mémoire. Un cache qui ne sert que vingt pour cent des lectures coûte souvent plus qu'il ne rapporte, et un taux d'évictions élevé signale une mémoire sous-dimensionnée ou des durées de vie mal choisies.

<aside class="retenir">

Un cache serveur se justifie pour des données lues souvent, coûteuses à produire et tolérant un peu de retard, et jamais pour masquer une requête mal écrite. Le cache local est rapide mais propre à chaque instance ; le cache distribué, souvent Redis, est partagé au prix d'un aller-retour réseau. Le cache à côté est la stratégie par défaut. On invalide par durée de vie, toujours, et par suppression explicite après la validation de la transaction, plutôt que par mise à jour. Les clés contiennent tout ce qui fait varier le résultat et un préfixe de version. On se protège de la ruée par coalescence, recalcul anticipé ou service de la valeur périmée, et l'on surveille le taux de succès.

</aside>
