---
number: 96
title: "Logs, métriques et traces"
goal: "Connaître les trois piliers de l'observabilité et quand utiliser chacun."
part: "XI"
---

Une application en production est une boîte noire tant qu'elle ne dit rien d'elle-même. Les chapitres précédents ont multiplié les composants : services, files, bases managées, fonctions, conteneurs répartis sur plusieurs zones. Quand un utilisateur signale que « c'est lent », il faut pouvoir répondre à des questions précises : lent pour qui, depuis quand, à quelle étape, à cause de quoi. Ce chapitre ouvre la partie consacrée à l'observabilité et à la performance avec les trois signaux qui permettent d'y répondre : les **journaux**, les **métriques** et les **traces**. Il décrit ce que chacun sait faire, ce qu'il coûte, et comment les relier.

## Supervision et observabilité

La **supervision** classique vérifie des choses connues à l'avance : le serveur répond-il, le disque est-il plein, le taux d'erreur dépasse-t-il un seuil. Elle répond bien aux pannes qu'on a déjà imaginées. L'**observabilité** est une propriété du système : la capacité à comprendre son état interne à partir de ce qu'il émet, y compris face à une panne que personne n'avait prévue. Dans un système distribué, les pannes nouvelles sont la règle : une combinaison particulière de version, de région, de client et de charge qui ne se produit qu'une fois. Un système observable permet de poser après coup des questions qu'on n'avait pas prévues, en découpant les données selon n'importe quelle dimension : version, client, route, zone.

Les deux notions se complètent. La supervision dit **qu'il y a** un problème, en déclenchant une alerte ; l'observabilité aide à trouver **pourquoi**. Les trois signaux servent les deux usages, avec des forces différentes.

## Trois signaux, trois questions

Chaque signal répond à une question différente. Les **métriques** répondent à « combien et à quelle tendance » : nombre de requêtes par seconde, taux d'erreur, latence au 99e centile, utilisation de la mémoire. Ce sont des nombres agrégés, peu coûteux, idéaux pour les tableaux de bord et les alertes, mais qui ne disent rien d'une requête particulière. Les **journaux** répondent à « que s'est-il passé exactement » : un événement daté et détaillé, avec un message et un contexte. Ils sont précis mais volumineux. Les **traces** répondent à « où le temps est-il passé » pour une requête donnée, à travers tous les services qu'elle a traversés.

```javascript
Signal    Question              Volume   Usage principal
métrique  combien, tendance     faible   alertes, tableaux de bord
journal   quoi, en détail       élevé    enquête, audit
trace     où, dans quel ordre   moyen    latence, dépendances
```

Le parcours typique d'une enquête les utilise dans cet ordre : une **alerte** sur une métrique signale un symptôme, le tableau de bord le situe dans le temps et par dimension, une **trace** représentative montre l'étape lente ou en échec, et les **journaux** de cette étape donnent le détail de l'erreur.

## Les journaux structurés

Un journal en texte libre, pensé pour être lu par un humain, devient inexploitable à grande échelle : extraire un identifiant de commande ou une durée demande des expressions régulières fragiles. Un **journal structuré** écrit chaque événement sous forme d'objet, en général une ligne JSON, avec des champs nommés que l'outil de recherche peut filtrer et agréger.

```json
{
  "horodatage": "2026-11-19T10:42:07.318Z",
  "niveau": "ERROR",
  "service": "api-commandes",
  "version": "2.14.1",
  "message": "échec du paiement",
  "id_trace": "4bf92f3577b34da6a3ce929d0e0e4736",
  "id_commande": "c-81723",
  "fournisseur": "paiement-x",
  "duree_ms": 5003,
  "erreur": "délai dépassé"
}
```

Les **niveaux** classent les événements : DEBUG pour le détail utile au développement, INFO pour les événements normaux significatifs, WARN pour une anomalie gérée, ERROR pour un échec qui demande attention. En production, le niveau DEBUG est désactivé, ou activé ponctuellement et pour un seul service. Un ERROR doit signifier quelque chose : un journal où chaque erreur réseau réessayée avec succès est en ERROR habitue les équipes à ignorer ce niveau.

## Que mettre dans un journal

Un bon événement porte le **contexte** nécessaire pour être compris seul : le service, sa version, l'environnement, l'identifiant de la requête ou de la trace, l'identifiant métier concerné (commande, utilisateur pseudonymisé), la durée et le résultat. L'identifiant de corrélation du chapitre 66, propagé d'un service à l'autre, est ce qui permet de retrouver tous les événements d'une même requête. En Java, le contexte de diagnostic de la bibliothèque de journalisation l'ajoute automatiquement à chaque ligne ; en Node, un stockage local asynchrone joue le même rôle.

Certaines données ne doivent **jamais** apparaître dans un journal : mots de passe, jetons, clés d'API, numéros de carte, et en règle générale les données personnelles au-delà du strict nécessaire. Les journaux sont copiés, indexés, conservés et consultés par beaucoup de monde ; un jeton dans un journal est un jeton publié. On filtre donc à la source, avec une liste de champs masqués, et on journalise des identifiants plutôt que des contenus. Enfin, on journalise les **événements**, pas chaque ligne de code : une ligne par requête, enrichie de tous les champs utiles, vaut mieux que vingt lignes éparses.

## La chaîne de collecte

Dans un environnement conteneurisé, l'application écrit ses journaux sur la **sortie standard** (chapitre 77), sans gérer de fichiers ni de rotation. Le moteur de conteneurs les capture ; un **agent** déployé sur chaque nœud, souvent en DaemonSet (chapitre 85), les lit, les enrichit de métadonnées (pod, namespace, nœud) et les envoie vers un **collecteur** central, qui filtre, échantillonne et route vers le stockage.

Deux familles de stockage existent. Les moteurs qui **indexent le contenu** complet de chaque ligne permettent des recherches plein texte rapides, mais l'index coûte cher en stockage et en mémoire. Les moteurs qui n'indexent que **quelques étiquettes**, comme Loki, stockent les lignes compressées et filtrent au moment de la requête : beaucoup moins chers, un peu plus lents sur les grandes plages de temps. Dans les deux cas, la **rétention** se règle par niveau et par usage : quelques jours en stockage chaud pour l'enquête, des mois en stockage froid pour l'audit, ce qui reprend les classes de stockage du chapitre 93.

## Les métriques et leurs types

Une **métrique** est une série temporelle : un nom, un ensemble d'**étiquettes** (paires clé et valeur) et une suite de valeurs datées. Trois types couvrent l'essentiel des besoins. Le **compteur** ne fait qu'augmenter, comme le nombre total de requêtes ; on s'intéresse à son **taux** de variation. La **jauge** monte et descend, comme la mémoire utilisée ou la profondeur d'une file. L'**histogramme** répartit des mesures, typiquement des durées, dans des intervalles prédéfinis, ce qui permet de calculer des centiles sur l'ensemble des instances.

Prometheus, le système de référence dans l'écosystème Kubernetes, vient **chercher** les métriques : chaque application expose une page texte que le serveur interroge toutes les quinze ou trente secondes.

```bash
# TYPE http_requests_total counter
http_requests_total{route="/commandes",code="200"} 18342
http_requests_total{route="/commandes",code="500"} 27
# TYPE http_request_duration_seconds histogram
http_request_duration_seconds_bucket{le="0.1"} 15120
http_request_duration_seconds_bucket{le="0.5"} 18011
http_request_duration_seconds_bucket{le="+Inf"} 18369
```

D'autres systèmes fonctionnent en mode **poussé** : l'application envoie ses mesures à un collecteur. Le mode tiré facilite la découverte des cibles et détecte l'absence d'une instance ; le mode poussé convient mieux aux traitements éphémères et aux fonctions serverless, qui ne vivent pas assez longtemps pour être interrogées.

## Interroger les métriques

Les métriques brutes servent peu ; on les interroge pour obtenir des taux et des centiles. Le langage de Prometheus, PromQL, en donne une bonne idée.

```bash
# requêtes par seconde, sur 5 minutes, par route
sum by (route) (rate(http_requests_total[5m]))

# part des réponses en erreur
sum(rate(http_requests_total{code=~"5.."}[5m]))
  / sum(rate(http_requests_total[5m]))

# latence au 99e centile, toutes instances confondues
histogram_quantile(0.99,
  sum by (le) (rate(http_request_duration_seconds_bucket[5m])))
```

Deux règles évitent les erreurs d'interprétation. La première : une **moyenne** de latence ne décrit presque rien, car quelques requêtes très lentes disparaissent dans la masse ; on regarde la médiane, le 95e et le 99e centile. La deuxième : on ne fait **pas la moyenne de centiles** calculés par instance, ce qui n'a pas de sens mathématique ; on agrège d'abord les histogrammes, puis on calcule le centile, comme dans la requête ci-dessus.

## La cardinalité

Chaque combinaison distincte de valeurs d'étiquettes crée une **série temporelle** séparée, stockée et indexée. Une métrique avec une étiquette de route (50 valeurs), de code de réponse (10 valeurs) et d'instance (20 valeurs) produit jusqu'à 10 000 séries. Ajouter une étiquette d'identifiant d'utilisateur, avec un million de valeurs, multiplie ce nombre par un million : c'est l'**explosion de cardinalité**, qui sature la mémoire du serveur de métriques et fait exploser la facture d'un service managé.

La règle est simple : les étiquettes de métriques prennent des valeurs en **nombre borné** et connu (route modèle comme « /commandes/:id » et non le chemin réel, code de réponse, région, version). Les valeurs à forte cardinalité, comme un identifiant d'utilisateur, de commande ou de requête, vont dans les journaux et les traces, qui sont faits pour cela.

## RED, USE et les signaux essentiels

Plutôt que de mesurer tout et n'importe quoi, on part de méthodes éprouvées. La méthode **RED** s'applique à chaque service qui reçoit des requêtes : le **débit** (rate, requêtes par seconde), les **erreurs** (part des requêtes en échec) et la **durée** (distribution de la latence). La méthode **USE** du chapitre 80 s'applique aux ressources : utilisation, saturation, erreurs du processeur, de la mémoire, des disques, des ensembles de connexions. Les **signaux essentiels** popularisés par les ouvrages sur l'ingénierie de la fiabilité réunissent les deux : latence, trafic, erreurs et saturation.

Ces méthodes donnent un tableau de bord standard pour chaque service, que toute personne d'astreinte sait lire. On y ajoute quelques **métriques métier** (commandes validées par minute, paiements refusés), souvent les premières à révéler une panne silencieuse : un service peut répondre 200 très vite tout en ne validant plus aucune commande.

## Les traces

Une **trace** suit une requête de bout en bout. Elle se compose de **spans**, chacun représentant une opération (une requête HTTP reçue, un appel à un autre service, une requête SQL, une publication dans une file) avec son début, sa durée, son statut, ses attributs et l'identifiant de son span parent. Tous les spans d'une même requête partagent un **identifiant de trace**, propagé d'un service à l'autre dans les en-têtes.

```javascript
id_trace 4bf92f35...                     0 ms         420 ms
GET /commandes/81723 (passerelle)  ███████████████████████
  api-commandes                     ██████████████████████
    SELECT commandes (PostgreSQL)   ██
    GET /clients/12 (api-clients)     ████
    POST /paiements (paiement-x)          ███████████████
      appel fournisseur externe            ██████████████
```

Cette vue en cascade montre d'un coup d'œil où le temps est passé : ici, l'essentiel de la latence vient du fournisseur de paiement, et non de la base. Elle montre aussi les appels en série qui pourraient être parallèles, les N+1 requêtes (chapitre 20) qui apparaissent comme une longue série de petits spans identiques, et les nouveaux essais. Le chapitre 97 détaille l'instrumentation, la propagation du contexte et l'échantillonnage avec OpenTelemetry.

## Relier les trois signaux

Les trois signaux deviennent vraiment utiles quand on passe de l'un à l'autre sans effort. L'**identifiant de trace** inscrit dans chaque ligne de journal permet, depuis un journal d'erreur, d'ouvrir la trace complète, et depuis un span lent, d'afficher les journaux émis pendant cette opération. Les **exemplaires** attachent à un intervalle d'histogramme l'identifiant d'une trace représentative : depuis le pic de latence d'un tableau de bord, on ouvre directement une requête lente concrète.

Des **attributs communs** facilitent ces liens : le même nom de service, de version, d'environnement et de région partout. C'est ce qui permet de comparer avant et après un déploiement grâce à l'étiquette de version du chapitre 87, ou de constater qu'un problème ne touche qu'une zone. Certaines équipes vont plus loin avec des **événements larges** : une seule ligne structurée par requête, avec des dizaines de champs, d'où l'on dérive à la fois des métriques et des recherches détaillées.

## Échantillonnage, rétention et coût

Tout conserver coûte cher, et l'observabilité est souvent la deuxième ou la troisième ligne de la facture cloud (chapitre 95). On agit sur trois leviers. Le **volume** : supprimer les journaux inutiles, comme les sondes de vitalité journalisées toutes les dix secondes, et baisser le niveau en production. L'**échantillonnage** : conserver toutes les erreurs et les requêtes lentes, mais seulement une fraction des requêtes normales, pour les traces et parfois pour les journaux de succès. La **rétention** : quelques jours en détail, puis des agrégats. Les métriques, elles, sont peu coûteuses tant que la cardinalité reste maîtrisée, et peuvent être conservées longtemps à résolution réduite.

L'échantillonnage doit rester **cohérent** : si une requête est conservée, tous ses spans et ses journaux doivent l'être, sinon la trace est incomplète. C'est pourquoi la décision se prend une fois, au début de la trace, ou après coup au niveau du collecteur.

## Pièges courants

Le premier piège est de tout journaliser en texte libre, ce qui rend la recherche impossible. Le deuxième est le **secret dans les journaux**. Le troisième est l'**explosion de cardinalité** par une étiquette d'identifiant ou de chemin réel. Le quatrième est de surveiller des **moyennes** au lieu de centiles, ou de faire la moyenne de centiles. Le cinquième est l'absence d'**identifiant de corrélation**, qui laisse des journaux impossibles à relier. Le sixième est le **tableau de bord décoratif** : cinquante graphiques que personne ne sait interpréter, au lieu de quelques indicateurs RED et métier. Le septième est d'ignorer le **coût** jusqu'à la facture. Le dernier est de n'observer que les serveurs, alors que l'expérience réelle se joue dans le navigateur.

## Côté frontend

Le navigateur est le premier endroit où une panne se voit, et souvent le dernier où on la mesure. La **supervision des utilisateurs réels** collecte des mesures dans le navigateur de chaque visiteur : temps de chargement, indicateurs de performance web, erreurs JavaScript, échecs d'appels d'API, avec la version de l'application, le navigateur et la page. Contrairement aux tests synthétiques, elle reflète les vrais réseaux et les vrais appareils. Les erreurs non interceptées se capturent avec les événements `error` et `unhandledrejection`, et les frontières d'erreur de React (chapitre 73) remontent les erreurs de rendu avec la pile de composants.

```javascript
function envoyerMesure(mesure: Record<string, unknown>) {
  const corps = JSON.stringify({
    ...mesure,
    version: import.meta.env.VITE_VERSION,
    page: location.pathname,
  });
  navigator.sendBeacon("/api/telemetrie", corps);
}

window.addEventListener("unhandledrejection", (e) => {
  envoyerMesure({ type: "erreur", message: String(e.reason) });
});
```

L'envoi par `sendBeacon` survit à la fermeture de l'onglet (chapitre 79) ; on regroupe en général plusieurs mesures par envoi pour limiter le nombre de requêtes. Les cartes de sources permettent de retrouver la ligne d'origine d'une erreur dans un fichier minifié, à condition de les téléverser vers l'outil de collecte sans les publier. Enfin, transmettre l'identifiant de trace dans les en-têtes des appels d'API relie une interaction de l'utilisateur à la trace serveur correspondante, sujet du chapitre 97. Les mêmes règles s'appliquent : pas de données personnelles dans la télémétrie, des étiquettes à cardinalité bornée et un échantillonnage des visites.

<aside class="key-takeaways">

La supervision détecte les pannes connues ; l'observabilité permet de comprendre des pannes imprévues à partir de ce que le système émet. Les métriques disent combien et selon quelle tendance, à faible coût, et alimentent alertes et tableaux de bord ; les journaux disent ce qui s'est passé, en détail ; les traces disent où le temps est passé pour une requête, de service en service. Les journaux sont structurés, portent le contexte et l'identifiant de corrélation, jamais de secrets, et sont écrits sur la sortie standard puis collectés. Les métriques sont des compteurs, des jauges et des histogrammes, interrogés en taux et en centiles, avec des étiquettes à cardinalité bornée. Les méthodes RED et USE et quelques métriques métier forment le tableau de bord de base. Les trois signaux se relient par l'identifiant de trace, les exemplaires et des attributs communs. Volume, échantillonnage cohérent et rétention maîtrisent le coût. Côté navigateur, la supervision des utilisateurs réels complète la vue serveur.

</aside>
