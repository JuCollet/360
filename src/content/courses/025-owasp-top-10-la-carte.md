---
number: 25
title: "OWASP Top 10 : la carte"
goal: "Avoir une vue d'ensemble des grandes familles de failles web actuelles."
part: "III"
---

Avant d'entrer dans le détail des failles, il est utile d'avoir une carte du territoire. L'**OWASP** (Open Worldwide Application Security Project) est une fondation à but non lucratif qui publie des guides, des outils et des référentiels ouverts sur la sécurité des applications. Sa publication la plus connue est le **Top 10** : un classement des risques les plus critiques pour les applications web. Ce chapitre, qui ouvre la partie consacrée à la sécurité, parcourt cette carte sans tout approfondir : les chapitres suivants reprennent les familles les plus importantes une par une, du contrôle d'accès au chapitre 26 jusqu'à la modélisation des menaces au chapitre 36.

## Ce qu'est, et ce que n'est pas, le Top 10

Le Top 10 est construit à partir de deux sources. D'une part, des données réelles : des entreprises d'audit et des éditeurs d'outils fournissent les résultats de tests menés sur des centaines de milliers d'applications, et l'OWASP mesure, pour chaque faiblesse, la proportion d'applications touchées. D'autre part, une enquête auprès des praticiens, qui permet de faire remonter des risques émergents que les données, toujours un peu en retard, ne montrent pas encore. Le classement pondère ensuite la fréquence, la facilité d'exploitation et l'impact. Il est mis à jour tous les trois ou quatre ans : 2017, 2021, puis 2025.

Ce n'est **pas** une norme ni une checklist exhaustive. C'est un document de sensibilisation : il indique où se trouvent statistiquement les problèmes, pour orienter l'attention des équipes, des formations et des revues de code. Une application qui ne présente aucune des dix catégories peut très bien rester vulnérable à une faille absente du classement. Pour vérifier une application de façon systématique, l'OWASP publie un autre référentiel, l'**ASVS** (Application Security Verification Standard), qui liste plusieurs centaines d'exigences vérifiables, réparties en trois niveaux : le niveau 1 pour toute application, le niveau 2 pour la plupart des applications manipulant des données sensibles, le niveau 3 pour les applications les plus critiques. Les **cheat sheets** de l'OWASP, enfin, donnent pour chaque sujet (stockage des mots de passe, CSP, autorisation) des recommandations concrètes et à jour.

Chaque entrée du Top 10 n'est pas une faille unique mais une **catégorie** qui regroupe plusieurs faiblesses référencées dans le catalogue **CWE** (Common Weakness Enumeration). Une CWE décrit un type d'erreur, indépendamment de tout produit : « neutralisation incorrecte des éléments spéciaux dans une commande SQL », par exemple. Les vulnérabilités concrètes, trouvées dans un logiciel précis et une version précise, reçoivent un identifiant **CVE** (Common Vulnerabilities and Exposures), accompagné d'un score de gravité **CVSS** (Common Vulnerability Scoring System) compris entre 0 et 10. La CWE est le genre de maladie, la CVE est le cas diagnostiqué chez un patient donné. Les outils d'audit de dépendances, comme `npm audit`, s'appuient sur les CVE pour signaler qu'une bibliothèque installée est vulnérable.

L'OWASP publie aussi des classements spécialisés, construits sur le même principe : un Top 10 pour les API, un autre pour les applications mobiles, et un plus récent pour les applications fondées sur les grands modèles de langage, où l'injection de prompt occupe la première place. Les familles se recoupent largement, mais chaque contexte met en avant ses propres faiblesses.

## Vulnérabilité, menace, risque

Le vocabulaire de la sécurité est précis, et le Top 10 parle de **risques**, pas de failles. Une **vulnérabilité** est une faiblesse exploitable dans un système : une route qui ne vérifie pas le propriétaire d'une ressource. Une **menace** est ce qui pourrait l'exploiter : un client curieux, un concurrent, un groupe criminel. Un **exploit** est la technique ou le code qui tire parti de la vulnérabilité. Le **risque** combine la probabilité qu'une menace exploite une vulnérabilité et l'impact si cela arrive. Une faille grave sur une application interne sans données sensibles peut représenter un risque plus faible qu'une faille modeste sur un service de paiement.

L'impact se mesure souvent selon trois propriétés, la triade **CIA** : la **confidentialité** (les données ne sont lues que par ceux qui y ont droit), l'**intégrité** (elles ne sont modifiées que par ceux qui y ont droit) et la **disponibilité** (le service répond quand on en a besoin). Une injection SQL qui lit la table des comptes atteint la confidentialité, une affectation de masse qui change un prix atteint l'intégrité, une requête qui sature la base atteint la disponibilité.

## La carte, édition 2025

1. **Contrôle d'accès défaillant** (Broken Access Control). Un utilisateur fait ce qu'il ne devrait pas pouvoir faire : lire la facture d'un autre client en changeant un identifiant dans l'URL, appeler une route d'administration. Numéro un depuis 2021, car aucune bibliothèque ne peut connaître les règles métier à la place du développeur. La **SSRF** (Server-Side Request Forgery), où le serveur est forcé à appeler une adresse choisie par l'attaquant, souvent un service interne, y est désormais rattachée. Le chapitre 26 y est consacré.
2. **Mauvaise configuration de sécurité**. Comptes et mots de passe par défaut, messages d'erreur qui affichent une trace de pile, en-têtes de sécurité absents, console d'administration exposée sur Internet, stockage cloud ouvert au public, fonctionnalités de débogage laissées actives. La montée de cette catégorie reflète la complexité croissante des plateformes : chaque service géré, chaque conteneur, chaque option a ses réglages par défaut, et ils ne sont pas toujours sûrs.
3. **Défaillances de la chaîne d'approvisionnement logicielle**. Dépendances vulnérables, paquets malveillants publiés sous un nom proche d'un paquet populaire, mainteneur compromis, pipeline de build détourné. Une application moderne contient bien plus de code tiers que de code écrit par l'équipe. Le chapitre 35 y revient.
4. **Défaillances cryptographiques**. Données sensibles transmises ou stockées en clair, algorithmes dépassés, mots de passe hachés avec une fonction rapide, clés codées en dur ou jamais renouvelées. Les chapitres 32, 33 et 34 traitent respectivement des mots de passe, de la cryptographie pratique et de la gestion des secrets.
5. **Injection**. Des données de l'utilisateur interprétées comme du code par un interpréteur : SQL, commandes système, requêtes NoSQL, mais aussi le XSS, qui est une injection dans le navigateur. Les chapitres 27 et 28 les détaillent.
6. **Conception non sécurisée**. Le défaut n'est pas dans le code mais dans le modèle : un parcours de réinitialisation de mot de passe fondé sur des questions dont la réponse se trouve sur les réseaux sociaux, un système de bons de réduction cumulables à l'infini, une absence de limite sur un envoi de SMS facturé. Aucune implémentation parfaite ne corrige une conception fautive : le code fait exactement ce qui a été prévu, et c'est ce qui a été prévu qui pose problème. La modélisation des menaces du chapitre 36 vise précisément cette catégorie.
7. **Défaillances d'authentification**. Force brute non limitée, mots de passe faibles ou déjà compromis acceptés, identifiants de connexion qui n'expirent jamais, jetons prévisibles, absence de double authentification sur les comptes sensibles. Les chapitres 30 et 31 couvrent les jetons, les cookies, OAuth et OpenID Connect.
8. **Défaillances d'intégrité des logiciels ou des données**. Faire confiance à du code ou à des données sans vérifier leur provenance : un script chargé depuis un CDN sans empreinte d'intégrité, une mise à jour non signée, un objet désérialisé directement depuis une entrée utilisateur.
9. **Défaillances de journalisation et d'alerte**. Une attaque qui n'est ni enregistrée ni signalée peut durer des mois. Les études sur les fuites de données montrent régulièrement des délais de détection de plusieurs mois, et la découverte vient souvent d'un tiers plutôt que de l'équipe elle-même. Le mot « alerte » a remplacé « surveillance » dans le titre : journaliser ne sert à rien si personne n'est prévenu.
10. **Mauvaise gestion des situations exceptionnelles**. Nouvelle catégorie en 2025 : erreurs non traitées, exceptions qui laissent une opération à moitié faite, et surtout comportement « fail open » au lieu de « fail closed ». Si le service d'autorisation ne répond pas, l'application doit refuser l'accès, pas l'accorder par défaut.

## Ce qui a changé entre 2021 et 2025

La comparaison des deux éditions raconte une évolution. Les problèmes de code classiques reculent : l'injection passe de la troisième à la cinquième place, parce que les frameworks modernes protègent par défaut. Les ORM utilisent des requêtes paramétrées, React encode le texte affiché, les moteurs de modèles échappent automatiquement. À l'inverse, les problèmes de **configuration**, de **dépendances** et de **conception** montent. La catégorie sur les composants vulnérables s'élargit en « chaîne d'approvisionnement » et grimpe à la troisième place, après plusieurs attaques retentissantes visant des outils de build et des registres de paquets.

Le message est clair : les erreurs ne se trouvent plus seulement dans les lignes de code que l'on écrit, mais dans tout ce qui les entoure, les bibliothèques choisies, la plateforme qui les exécute et le modèle métier lui-même. La sécurité devient une propriété du système entier plutôt qu'une qualité du code pris isolément.

## Les fils conducteurs

Derrière la diversité des catégories, quelques principes reviennent sans cesse, et ils permettent de raisonner sur une faille qu'aucun classement ne mentionne.

- **Ne jamais faire confiance à ce qui vient du client.** Paramètres, en-têtes, cookies, corps de requête, noms de fichiers : tout ce qui traverse le réseau peut être fabriqué. Une validation côté frontend améliore l'expérience utilisateur, elle ne protège rien.
- **Séparer les données du code.** Les injections naissent toutes du mélange des deux dans une même chaîne. Les requêtes paramétrées, l'encodage contextuel et les appels de programme sans shell appliquent ce principe.
- **Refuser par défaut.** Une route sans règle d'autorisation explicite est fermée, une origine absente de la liste n'est pas autorisée, un service qui échoue refuse. C'est le principe inverse d'une liste noire, qui oublie toujours un cas.
- **Moindre privilège.** Chaque composant reçoit uniquement les droits dont il a besoin : le compte de base de données de l'application ne peut pas supprimer de tables, un jeton d'API ne couvre qu'un périmètre précis, un conteneur ne tourne pas en administrateur.
- **Défense en profondeur.** Aucune protection n'est parfaite, alors on les empile : requêtes paramétrées et compte de base restreint, encodage par React et CSP, contrôle d'accès et journalisation des refus. Chaque couche limite les dégâts quand la précédente cède.
- **Réduire la surface d'attaque.** Chaque route, chaque dépendance, chaque port ouvert est une porte supplémentaire. Supprimer ce qui ne sert pas est souvent la mesure la plus rentable.

## Où se situe le développeur frontend

Plusieurs catégories touchent directement le frontend : le XSS, le stockage des jetons dans le navigateur, les dépendances npm qui se comptent par centaines dans un projet React, les en-têtes comme la CSP, ou encore l'intégrité des scripts tiers chargés depuis un CDN. Le développeur frontend est donc un acteur de la sécurité à part entière.

Mais la leçon la plus importante est inverse : **le frontend n'est pas une frontière de sécurité**. Tout le code JavaScript est livré à l'utilisateur, qui peut le lire, le modifier dans les outils de développement ou l'ignorer complètement. L'attaquant ne passe d'ailleurs pas par l'interface : il parle directement à l'API avec curl, ou intercepte et modifie chaque requête avec un proxy comme Burp Suite. Un bouton masqué, un champ désactivé ou une limite de longueur sur un formulaire n'existent pas pour lui. Toute règle qui compte doit être vérifiée côté serveur. L'interface affiche les règles ; le serveur les applique.

## Utiliser la carte au quotidien

Le Top 10 sert de vocabulaire commun entre développeurs, auditeurs et responsables. En pratique, il s'intègre au cycle de développement de plusieurs façons. Les revues de code peuvent s'appuyer sur ses catégories. Les outils d'analyse statique, ou **SAST** (Static Application Security Testing), lisent le code source et repèrent des motifs dangereux comme une concaténation dans une requête SQL. Les outils d'analyse dynamique, ou **DAST** (Dynamic Application Security Testing), attaquent l'application en fonctionnement, comme le ferait un scanner externe. L'analyse de composition logicielle repère les dépendances porteuses de CVE connues. Enfin, les tests d'intrusion menés par des spécialistes et les programmes de bug bounty, qui rémunèrent les chercheurs signalant une faille, trouvent ce que les outils automatiques ne voient pas, en particulier les défauts de contrôle d'accès et de conception, qui dépendent du métier.

<aside class="key-takeaways">

Le Top 10 de l'OWASP est une carte des risques les plus fréquents, construite sur des données réelles, et non une checklist complète : pour vérifier une application, on s'appuie sur l'ASVS. Les catégories regroupent des CWE, tandis que les vulnérabilités concrètes portent des CVE. Le contrôle d'accès arrive en tête, et la tendance va vers les problèmes de configuration, de dépendances et de conception. Les principes communs restent les mêmes : ne pas faire confiance au client, séparer données et code, refuser par défaut, accorder le moindre privilège, empiler les défenses et réduire la surface d'attaque. Le frontend participe à la sécurité, mais il n'en est jamais la frontière.

</aside>
