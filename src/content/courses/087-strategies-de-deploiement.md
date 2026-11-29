---
number: 87
title: "Stratégies de déploiement"
goal: "Blue/green, canary, feature flags : déployer sans stress et revenir en arrière vite."
part: "IX"
---

Le pipeline du chapitre 86 produit un artefact validé. Reste le moment le plus redouté : le mettre en production. Un déploiement peut interrompre le service, introduire un bogue que les tests n'ont pas vu, ou casser la compatibilité avec une autre partie du système. Les **stratégies de déploiement** réduisent ces risques de trois façons : éviter l'interruption, exposer la nouvelle version progressivement pour limiter l'impact d'un défaut, et pouvoir revenir en arrière en quelques secondes. Ce chapitre présente les stratégies classiques, recréation, mise à jour progressive, bleu-vert et canari, puis la compatibilité entre versions qui coexistent, les drapeaux de fonctionnalité, le retour en arrière et l'observation d'un déploiement.

## Ce qui rend un déploiement risqué

Un déploiement cumule trois sources de risque. La première est le **changement de code** lui-même : malgré les tests, une partie des défauts n'apparaît qu'avec le trafic réel, ses volumes, ses données inattendues et ses combinaisons de navigateurs. La deuxième est la **transition** : pendant quelques secondes ou quelques minutes, des instances s'arrêtent, d'autres démarrent, et des requêtes peuvent être perdues. La troisième est l'**irréversibilité** de certaines actions : une migration qui supprime une colonne, des courriels envoyés, des messages publiés ne s'annulent pas en redéployant l'ancienne version.

Les stratégies qui suivent traitent surtout les deux premières sources ; la troisième relève de la discipline de compatibilité décrite plus loin. Toutes reposent sur une condition préalable : des instances qui démarrent proprement, se déclarent prêtes au bon moment et s'arrêtent sans couper les requêtes en cours, grâce aux sondes et au délai de grâce présentés aux chapitres 79 et 85.

## Recréer

La stratégie la plus simple arrête toutes les instances de l'ancienne version, puis démarre la nouvelle. Elle garantit qu'une seule version tourne à la fois, ce qui évite toute question de compatibilité, mais elle impose une **interruption de service** pendant le redémarrage, et un retour en arrière demande une nouvelle interruption. Elle convient à un outil interne utilisé aux heures de bureau, à un traitement par lots, ou à une application qui ne peut vraiment pas faire coexister deux versions, par exemple parce qu'elle détient un verrou exclusif sur une ressource.

## La mise à jour progressive

La **mise à jour progressive** (rolling update) remplace les instances par petits groupes : on démarre une instance de la nouvelle version, on attend qu'elle soit prête, on arrête une instance de l'ancienne, et ainsi de suite. C'est la stratégie par défaut d'un Deployment Kubernetes (chapitre 85), réglée par deux paramètres.

```yaml
spec:
  replicas: 6
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxSurge: 2        # instances en plus pendant la transition
      maxUnavailable: 0  # jamais moins de 6 instances prêtes
  minReadySeconds: 10
```

`maxSurge` fixe combien d'instances supplémentaires peuvent exister temporairement, `maxUnavailable` combien peuvent manquer. Avec `maxUnavailable: 0`, la capacité ne baisse jamais, au prix de ressources supplémentaires pendant la transition. La sonde de disponibilité est essentielle : sans elle, Kubernetes considère une instance prête dès son démarrage et lui envoie du trafic alors qu'elle charge encore sa configuration. Si les nouvelles instances n'atteignent jamais l'état prêt, la mise à jour se bloque et les anciennes continuent de servir, ce qui constitue un garde-fou naturel.

La mise à jour progressive ne coûte presque rien et n'interrompt pas le service. Elle a deux limites. Pendant la transition, **deux versions servent le trafic en même temps**, et un même utilisateur peut passer de l'une à l'autre d'une requête à la suivante. Et le retour en arrière est lui-même une mise à jour progressive, qui prend autant de temps que l'aller.

## Le bleu-vert

Le **déploiement bleu-vert** maintient deux environnements de production complets. L'un, disons le bleu, sert le trafic ; on déploie la nouvelle version sur l'autre, le vert, sans qu'aucun utilisateur ne la voie. On la vérifie tranquillement, par des tests de fumée et des contrôles manuels, puis on **bascule** le répartiteur de charge ou le routage DNS du bleu vers le vert, d'un seul coup.

```javascript
  avant :  utilisateurs ─► routeur ─► BLEU  (v1.4)
                                      VERT  (v1.5, testée)

  après :  utilisateurs ─► routeur ─► VERT  (v1.5)
                                      BLEU  (v1.4, en attente)
```

L'avantage principal est le **retour en arrière instantané** : si un problème apparaît, on rebascule vers le bleu, toujours en marche. Une seule version sert le trafic à un instant donné. Les inconvénients sont le coût, puisqu'il faut deux fois la capacité pendant le déploiement, et la gestion de l'état partagé : les deux environnements utilisent en général la même base de données, que la nouvelle version ne doit donc pas rendre incompatible avec l'ancienne. Une bascule par DNS est aussi moins nette qu'une bascule de répartiteur, car les caches DNS des clients prolongent l'usage de l'ancienne adresse jusqu'à l'expiration de leur durée de vie (chapitre 5).

## Le canari

Le nom vient des canaris que les mineurs emportaient pour détecter les gaz : un petit être exposé en premier. Le **déploiement canari** envoie d'abord une petite fraction du trafic, par exemple 1 % ou 5 %, vers la nouvelle version, et **observe** ses indicateurs : taux d'erreurs, latence, consommation de ressources, indicateurs métier comme le taux de commandes validées. Si tout est conforme, on augmente progressivement la part, 25 %, 50 %, 100 % ; à la moindre dérive, on ramène tout le trafic vers l'ancienne version. Un défaut n'atteint ainsi qu'une petite partie des utilisateurs pendant peu de temps.

```yaml
# Étapes d'un canari piloté par un contrôleur
# de déploiement progressif
steps:
  - setWeight: 5
  - pause: { duration: 10m }
  - analysis: { template: taux-erreurs-et-latence }
  - setWeight: 25
  - pause: { duration: 10m }
  - setWeight: 50
  - pause: { duration: 10m }
```

Le canari demande un routage capable de répartir le trafic selon un pourcentage, offert par un contrôleur d'Ingress, un maillage de services ou un répartiteur de charge cloud, et surtout une **observabilité** suffisante pour comparer les deux versions. Des contrôleurs spécialisés, comme Argo Rollouts ou Flagger, automatisent la progression et l'**analyse** : ils interrogent le système de métriques à chaque étape et annulent le déploiement si un seuil est franchi, sans intervention humaine. Une précaution utile consiste à rendre l'affectation stable par utilisateur, en hachant son identifiant plutôt qu'en tirant au sort chaque requête : un même utilisateur voit toujours la même version, ce qui évite les incohérences d'une requête à l'autre et rend les comparaisons plus fiables.

Une variante, le **déploiement fantôme**, envoie à la nouvelle version une copie du trafic réel, dont les réponses sont comparées puis jetées. Aucun utilisateur n'est exposé, mais la technique ne convient qu'aux requêtes sans effet de bord : une copie d'un paiement serait un second paiement.

## Comparer les stratégies

```javascript
  Stratégie     Interruption  Retour      Coût     Versions
                              arrière     infra    simultanées
  Recréer       oui           lent        1x       non
  Progressive   non           lent        ~1x      oui
  Bleu-vert     non           immédiat    2x       non
  Canari        non           rapide      ~1x      oui
```

Le choix dépend du risque et des moyens. La mise à jour progressive suffit à beaucoup de services, surtout combinée aux drapeaux de fonctionnalité. Le bleu-vert convient quand un retour instantané est indispensable et que la double capacité est abordable. Le canari s'impose pour les services à fort trafic, où un défaut touchant tous les utilisateurs coûterait cher, à condition de disposer des métriques pour en juger.

## Faire coexister deux versions

Trois des quatre stratégies font coexister deux versions, ne serait-ce que quelques minutes, et toutes partagent la même base de données. La règle est donc que **chaque version doit fonctionner avec l'état laissé par l'autre**. Pour le schéma de base, cela impose le motif **expansion puis contraction** du chapitre 24 : on ajoute d'abord la nouvelle colonne, sans retirer l'ancienne, on déploie le code qui écrit dans les deux, on migre les données, puis, dans un déploiement ultérieur, on retire l'ancienne colonne. Pour les API, les changements doivent être compatibles avec les anciens clients (chapitre 40) : ajouter un champ est sans danger, en supprimer ou en renommer un ne l'est pas. Pour les messages et événements, un consommateur de l'ancienne version doit pouvoir lire ceux de la nouvelle, ce qu'un registre de schémas peut vérifier (chapitre 71).

Cette discipline a un coût : une modification qui casse la compatibilité se découpe en plusieurs déploiements successifs. C'est le prix d'un retour en arrière toujours possible.

## Déployer n'est pas mettre en service

Les **drapeaux de fonctionnalité** (feature flags) dissocient deux gestes que l'on confond souvent : **déployer** du code et **activer** une fonctionnalité. Le code de la nouvelle fonctionnalité part en production désactivé, derrière une condition évaluée à l'exécution ; on l'active ensuite pour l'équipe interne, puis pour 5 % des utilisateurs, puis pour tous, sans aucun redéploiement.

```java
public Panier calculer(Panier panier, Utilisateur u) {
    if (drapeaux.estActif("nouveau-calcul-remises", u)) {
        return nouveauCalcul.appliquer(panier);
    }
    return ancienCalcul.appliquer(panier);
}
```

Le service de drapeaux évalue chaque drapeau selon des règles : utilisateur, groupe, pays, pourcentage stable par identifiant. On distingue plusieurs usages. Les **drapeaux de livraison** cachent une fonctionnalité inachevée, ce qui permet le développement sur tronc du chapitre 86 ; ils doivent disparaître une fois la fonctionnalité généralisée. Les **drapeaux d'expérience** servent aux tests A/B, en mesurant l'effet de deux variantes. Les **interrupteurs d'urgence** coupent instantanément une fonctionnalité coûteuse ou défaillante, par exemple une recommandation qui surcharge la base, ce qui rejoint la dégradation gracieuse du chapitre 73. Les **drapeaux de permission** réservent une fonctionnalité à certains clients.

Les drapeaux ont un coût : chaque drapeau double les chemins possibles dans le code et dans les tests. Un drapeau de livraison oublié devient de la **dette**, et l'accumulation de conditions imbriquées rend le comportement réel difficile à prévoir. On donne donc à chaque drapeau un propriétaire et une date de retrait, et l'on supprime le code mort dès la généralisation.

## Revenir en arrière ou corriger en avant

Quand un déploiement se passe mal, deux options existent. Le **retour en arrière** (rollback) redéploie la version précédente : c'est le réflexe le plus sûr, à condition qu'il soit rapide, répété et automatisé, et que la version précédente soit compatible avec l'état actuel, ce que garantit la discipline d'expansion et contraction. La **correction en avant** (roll forward) déploie rapidement une nouvelle version qui corrige le défaut ; elle s'impose quand le retour est impossible, par exemple après une migration de données irréversible, mais elle suppose un pipeline rapide et met l'équipe sous pression. La règle pratique est de revenir d'abord en arrière, puis de diagnostiquer au calme.

Certaines actions ne s'annulent par aucune de ces deux voies : des courriels partis, des appels à un prestataire facturés, des données corrompues par la version fautive. Pour elles, les drapeaux d'interruption, le déploiement progressif et la détection rapide limitent les dégâts ; une compensation métier, au sens du chapitre 72, traite le reste.

## Observer un déploiement

Un déploiement n'est terminé que lorsqu'on a vérifié que la nouvelle version se comporte bien. On surveille les signaux essentiels : le taux d'erreurs, la latence au 99e centile, le débit, la saturation des ressources et quelques indicateurs métier. On les compare entre l'ancienne et la nouvelle version, ou avant et après le déploiement, grâce à une **étiquette de version** attachée à chaque métrique et à chaque ligne de journal. Les tableaux de bord affichent une **annotation** à chaque déploiement, ce qui permet de relier immédiatement une dérive à un changement. La partie consacrée à l'observabilité détaille ces outils et la notion d'objectif de niveau de service, qui sert de seuil naturel pour décider d'un retour en arrière.

## Pièges courants

Le premier piège est l'**absence de sonde de disponibilité**, qui envoie du trafic à des instances pas encore prêtes. Le deuxième est la **migration incompatible** jouée avant ou pendant le déploiement, qui casse l'ancienne version encore en service et rend le retour impossible. Le troisième est le **canari sans métriques** comparables, où l'on regarde vaguement un tableau de bord sans seuil défini. Le quatrième est le **retour en arrière jamais répété**, qui échoue le jour où l'on en a besoin. Le cinquième est l'**accumulation de drapeaux** jamais retirés. Le sixième est de **déployer le vendredi soir** ou juste avant un événement, sans personne pour surveiller. Le septième est de **confondre déploiement réussi et version saine** : un pipeline vert signifie seulement que les pods ont démarré. Le dernier est l'**arrêt brutal** des anciennes instances, qui coupe les requêtes en cours si l'application ignore SIGTERM.

## Côté frontend

Une application monopage se déploie en publiant de nouveaux fichiers statiques : les fichiers nommés par empreinte, mis en cache longtemps, et `index.html`, servi sans cache (chapitre 8). On publie d'abord les nouveaux fichiers à empreinte, puis `index.html`, ce qui constitue une sorte de bascule bleu-vert : tant que le nouvel `index.html` n'est pas servi, personne ne charge la nouvelle version. On **conserve les anciens fichiers** quelque temps, car un utilisateur dont l'onglet est resté ouvert sur l'ancienne version demandera encore ses fragments chargés à la demande ; s'ils ont disparu, l'import dynamique échoue. L'application peut intercepter cette erreur et proposer un rechargement.

Les utilisateurs gardent parfois un onglet ouvert pendant des jours. Une application peut interroger périodiquement un petit fichier `version.json` et afficher un bandeau « nouvelle version disponible » quand le numéro change, plutôt que de recharger brutalement la page en cours de saisie. Un service worker qui met l'application en cache ajoute une couche supplémentaire : la nouvelle version n'est activée qu'à la fermeture de tous les onglets, sauf demande explicite.

Les drapeaux de fonctionnalité sont très utilisés côté frontend, avec une bibliothèque qui charge les drapeaux de l'utilisateur au démarrage et les expose par un hook.

```javascript
function Paiement() {
  const nouveauParcours = useDrapeau("parcours-paiement-v2");
  return nouveauParcours ? <ParcoursV2 /> : <ParcoursV1 />;
}
```

Deux précautions s'imposent. Un drapeau côté client n'est **pas une protection** : le code de la fonctionnalité cachée est présent dans le bundle et lisible, et l'API doit vérifier elle-même les droits. Et l'évaluation des drapeaux doit éviter le **scintillement**, l'affichage fugace de l'ancienne interface avant la nouvelle, en chargeant les drapeaux avant le premier rendu ou en les faisant évaluer par le serveur de rendu ou le BFF.

<aside class="key-takeaways">

Une stratégie de déploiement vise à éviter l'interruption, limiter l'impact d'un défaut et revenir en arrière vite. Recréer est simple mais interrompt le service. La mise à jour progressive remplace les instances par groupes (`maxSurge`, `maxUnavailable`), s'appuie sur la sonde de disponibilité et fait coexister deux versions. Le bleu-vert prépare la nouvelle version sur un second environnement et bascule le routage d'un coup, avec un retour instantané au prix d'une double capacité. Le canari expose d'abord une petite part du trafic, observe les métriques et progresse ou annule, idéalement de façon automatique ; le fantôme copie le trafic sans exposer d'utilisateur. Comme deux versions coexistent et partagent la base, chaque changement doit rester compatible (expansion puis contraction, API et messages rétrocompatibles). Les drapeaux de fonctionnalité séparent déploiement et activation, servent aux livraisons progressives, aux expériences et aux interrupteurs d'urgence, et doivent être retirés une fois inutiles. En cas de problème, on revient d'abord en arrière, puis on corrige. Un déploiement s'observe avec des métriques étiquetées par version. Côté frontend, on publie les fichiers à empreinte avant `index.html`, on garde les anciens fragments, et un drapeau client n'est jamais une protection.

</aside>
