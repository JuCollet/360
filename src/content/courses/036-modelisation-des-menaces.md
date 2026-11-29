---
number: 36
title: "Modélisation des menaces"
goal: "Analyser une fonctionnalité comme un attaquant, avec une méthode simple comme STRIDE."
part: "III"
---

Les chapitres précédents de cette partie ont passé en revue des familles de failles une par une : contrôle d'accès cassé, injections, XSS, CSRF, jetons mal validés, secrets exposés, dépendances piégées. Chacune a ses parades, mais une application ne se protège pas en cochant une liste. Les failles les plus coûteuses viennent souvent d'une décision de conception que personne n'a examinée sous l'angle d'un attaquant : un identifiant prévisible, une vérification confiée au client, un flux qui contourne l'authentification. La **modélisation des menaces** est la pratique qui consiste à se demander, de façon systématique et pendant la conception, ce qui pourrait mal tourner. C'est la réponse directe à la catégorie « conception non sécurisée » du Top 10 de l'OWASP présenté au chapitre 25.

## Pourquoi pendant la conception

Une faille de conception ne se corrige pas avec un correctif de dix lignes. Si un lien de partage repose sur un identifiant séquentiel, ou si le montant d'une commande est calculé côté navigateur, la correction touche le modèle de données, l'API, les clients déjà déployés, parfois des liens envoyés par courriel à des milliers de personnes. Sur un schéma au tableau blanc, la même correction coûte une ligne effacée. C'est le même raisonnement que pour un composant d'interface : changer une maquette coûte moins cher que réécrire un écran en production, et beaucoup moins que de migrer les utilisateurs qui s'y sont habitués.

La modélisation des menaces n'est pas un audit réservé aux experts. C'est un exercice d'équipe, mené par ceux qui conçoivent la fonctionnalité, parce qu'ils sont les seuls à savoir comment elle doit fonctionner, et donc à pouvoir imaginer comment la détourner.

## Les quatre questions

La méthode la plus répandue se résume à quatre questions, popularisées par le manifeste de la modélisation des menaces :

1. **Sur quoi travaille-t-on ?** Décrire le système ou la fonctionnalité, ses composants, ses données et ses flux.
2. **Qu'est-ce qui peut mal tourner ?** Chercher les menaces, avec une grille de lecture pour ne rien oublier.
3. **Que fait-on à ce sujet ?** Décider d'une réponse pour chaque menace retenue.
4. **A-t-on fait du bon travail ?** Vérifier que les mesures existent réellement et que le modèle reste à jour.

Pas besoin d'outil ni de document volumineux pour commencer : une heure avec un tableau blanc, sur une fonctionnalité précise plutôt que sur tout le système, produit déjà beaucoup. Le périmètre restreint est une force : « le partage de document par lien » se modélise en une réunion, « toute la plateforme » ne se modélise jamais.

## Décrire le système : le diagramme de flux de données

La première question se traite avec un **diagramme de flux de données**, qui ne compte que quatre types d'éléments : les **entités externes** (un utilisateur, un navigateur, un service tiers), les **processus** (l'API, un worker, une fonction serverless), les **stockages** (une base, un bucket, un cache) et les **flux** qui les relient, annotés avec ce qui transite : identifiants, données personnelles, fichiers.

L'élément le plus important du diagramme est ce qu'on y trace par-dessus : les **frontières de confiance**. Une frontière de confiance sépare deux zones qui n'ont pas le même niveau de confiance. Chaque fois qu'un flux la traverse, des données passent d'une zone moins fiable à une zone plus fiable, et c'est là que se concentrent les attaques. Les frontières typiques sont :

- entre le navigateur et l'API : tout ce qui vient du client est contrôlé par l'utilisateur, y compris les champs cachés, les en-têtes et les valeurs calculées en JavaScript ;
- entre l'API et un service tiers, dans les deux sens : un webhook entrant peut être forgé, une réponse d'un fournisseur peut être malveillante ;
- entre un utilisateur ordinaire et un administrateur, ou entre deux clients d'une application multi-locataire ;
- entre l'application et son infrastructure : un conteneur compromis ne devrait pas pouvoir lire les secrets des autres, comme le détaillera la partie consacrée au cloud.

Pour un développeur frontend, le réflexe est familier : on ne fait jamais confiance aux données d'un formulaire avant validation. La modélisation des menaces généralise ce réflexe à chaque frontière, dans les deux directions.

```javascript
[Navigateur] --(identifiants, requêtes)--> | frontière | --> [API] --> [(Base)]
                                                              |
[Fournisseur de paiement] --(webhook)--> | frontière | -------+
```

## Chercher les menaces avec STRIDE

Pour la deuxième question, une grille évite de ne penser qu'aux attaques déjà vues. **STRIDE**, proposée chez Microsoft à la fin des années 1990, associe six catégories de menaces à six propriétés de sécurité. On passe chaque élément ou chaque flux qui traverse une frontière au crible des six lettres.

- **Spoofing**, l'usurpation d'identité, s'oppose à l'**authentification**. Exemple : un webhook accepté sans vérifier sa signature, que n'importe qui peut forger pour marquer une commande comme payée.
- **Tampering**, l'altération, s'oppose à l'**intégrité**. Exemple : un prix ou une quantité envoyés dans la requête de commande et repris tels quels par le serveur.
- **Repudiation**, la répudiation, s'oppose à la **non-répudiation**. Exemple : un administrateur supprime un compte et nie l'avoir fait, faute de journal d'audit.
- **Information disclosure**, la divulgation d'informations, s'oppose à la **confidentialité**. Exemple : une API qui renvoie l'objet utilisateur complet, empreinte du mot de passe comprise, en comptant sur le frontend pour n'afficher que le nom.
- **Denial of service**, le déni de service, s'oppose à la **disponibilité**. Exemple : un export sans limite de taille, qu'une seule requête suffit à rendre coûteux pour toute la base.
- **Elevation of privilege**, l'élévation de privilèges, s'oppose à l'**autorisation**. Exemple : une affectation de masse qui accepte un champ `role` dans la mise à jour du profil.

Chaque catégorie renvoie à des chapitres de cette partie : l'usurpation aux jetons et à OAuth des chapitres 30 et 31, l'altération aux signatures du chapitre 33, la divulgation et l'élévation au contrôle d'accès et aux IDOR du chapitre 26. STRIDE ne remplace pas ces connaissances, il garantit qu'on se pose chaque question au bon endroit.

## Un exemple : le partage de document par lien

Prenons une fonctionnalité courante : un utilisateur génère un lien qui permet à une personne extérieure de consulter un document sans compte. Le diagramme montre un flux qui traverse une frontière forte, puisque le visiteur n'est pas authentifié. STRIDE fait apparaître :

- **Usurpation** : si le lien contient un identifiant séquentiel, comme `/partage/1042`, un visiteur devine les autres en incrémentant. On utilise un jeton aléatoire long, d'au moins 128 bits, généré par un générateur cryptographique.
- **Altération** : le lien ne doit donner que la lecture. Le serveur vérifie, pour chaque requête faite avec ce jeton, que l'opération demandée est une lecture du document concerné, et ne se fie pas à l'absence de bouton « modifier » dans l'interface.
- **Répudiation** : on journalise la création du lien, par qui, et chaque accès, avec la date et l'adresse IP, pour pouvoir répondre à la question « qui a vu ce document ? ».
- **Divulgation** : le jeton peut fuir par l'historique, une capture d'écran ou l'en-tête `Referer` envoyé à des sites tiers. On prévoit une expiration, une révocation, et une `Referrer-Policy` restrictive. On évite aussi que le lien soit indexé par les moteurs de recherche.
- **Déni de service** : un document volumineux partagé publiquement peut être téléchargé en boucle. Limitation de débit et cache CDN, comme au chapitre 8.
- **Élévation de privilèges** : le jeton est lié à un seul document et à un seul droit. Il ne doit jamais ouvrir l'accès aux autres documents du propriétaire, ni à son compte.

Ce que l'exercice produit n'est pas une liste de bonnes intentions, mais des exigences testables : « un jeton de partage expire au bout de trente jours », « une requête d'écriture avec un jeton de partage renvoie 403 ».

## Décider des mesures

Pour la troisième question, chaque menace reçoit une des quatre réponses classiques :

- **Atténuer** : ajouter un contrôle qui réduit la probabilité ou l'impact, comme une signature, une limite de débit ou une vérification d'autorisation.
- **Éliminer** : supprimer la fonctionnalité ou le flux à l'origine du risque. Ne pas stocker une donnée est la meilleure façon de ne pas la divulguer.
- **Transférer** : confier le risque à un tiers mieux armé, comme un prestataire de paiement qui gère les numéros de carte, ou une assurance.
- **Accepter** : décider en connaissance de cause que le risque est tolérable, et le **documenter**, avec la personne qui a pris la décision et la date à laquelle la réévaluer.

Toutes les menaces ne se valent pas. On les priorise selon deux axes, la **probabilité** et l'**impact**, éventuellement avec une grille de notation simple de un à trois. Une menace probable et grave passe avant une menace théorique et bénigne. L'essentiel est de transformer les décisions en travail concret : des tâches dans le gestionnaire de projet, des critères d'acceptation dans les tickets, des tests automatisés. Un modèle de menaces dont aucune ligne ne devient une tâche n'a servi à rien.

## Les pièges courants

Plusieurs erreurs reviennent souvent et vident l'exercice de son intérêt :

- **Modéliser trop large** : un diagramme de toute l'architecture produit des menaces génériques, comme « un attaquant pourrait compromettre la base », sans réponse actionnable. Mieux vaut plusieurs petits modèles, un par fonctionnalité ou par flux sensible.
- **S'arrêter aux attaques extérieures** : les menaces viennent aussi d'utilisateurs légitimes qui abusent de leurs droits, d'un locataire qui cherche à lire les données d'un autre, d'un employé, d'un service interne compromis. Le modèle doit considérer que le réseau interne n'est pas une zone de confiance.
- **Oublier la chaîne de construction** : la CI, les dépendances et les comptes de publication sont des composants du système, comme l'a montré le chapitre 35. Un pipeline qui détient des secrets de production mérite sa propre frontière de confiance.
- **Confondre menace et vulnérabilité** : la menace est ce que l'attaquant cherche à faire ; la vulnérabilité est le défaut qui le lui permet. Partir des menaces aide à trouver des vulnérabilités qu'aucun scanner ne détecte, parce qu'elles relèvent de la logique métier.
- **Faire l'exercice une fois** : un modèle rédigé au lancement et jamais relu décrit un système qui n'existe plus.

## D'autres approches

STRIDE est un bon point de départ, mais d'autres méthodes complètent ou remplacent la grille selon le contexte :

- les **arbres d'attaque** partent d'un objectif de l'attaquant, comme « lire les factures d'un autre client », et le décomposent en chemins possibles, chacun avec ses conditions. Ils sont utiles pour évaluer la défense en profondeur : combien de barrières faut-il franchir sur chaque chemin ?
- **LINDDUN** se concentre sur la vie privée : traçabilité, identification d'une personne à partir de données anonymes, divulgation, non-respect du consentement. Il est pertinent dès qu'on traite des données personnelles soumises au RGPD.
- **PASTA** est une méthode plus lourde, orientée vers les risques métier, qui part des objectifs de l'organisation et va jusqu'à la simulation d'attaques.
- les **histoires d'abus**, symétriques des histoires d'utilisateur : « en tant qu'attaquant, je veux réutiliser un lien de réinitialisation de mot de passe déjà utilisé ». Elles s'intègrent naturellement dans un backlog agile.

## L'intégrer à la pratique

La modélisation des menaces est utile quand elle devient un réflexe plutôt qu'un événement. Les déclencheurs naturels sont une nouvelle fonctionnalité qui manipule des données sensibles, une nouvelle intégration avec un tiers, un nouveau type d'utilisateur ou de rôle, et toute nouvelle frontière de confiance, comme l'ouverture d'une API à des partenaires. Une question dans le modèle de description des tickets ou des demandes de fusion, « cette modification change-t-elle une frontière de confiance ? », suffit souvent à déclencher l'exercice au bon moment.

Le modèle est un **document vivant**, versionné avec le code ou rangé à côté de la documentation d'architecture. Certaines équipes le décrivent même sous forme de fichier texte, pour que les modifications passent en revue comme le reste. La quatrième question se traite en vérifiant que chaque mesure décidée existe : un test d'intégration qui tente l'accès interdit, une alerte qui se déclenche, une revue de code qui vérifie le point. Les tests d'intrusion et les programmes de primes aux bogues viennent ensuite confirmer, ou contredire, les hypothèses du modèle. Quand un incident survient, la question à se poser est aussi : la menace figurait-elle dans le modèle, et sinon, pourquoi ?

Au fond, la compétence visée est un état d'esprit : **penser comme un attaquant** avant que quelqu'un d'autre le fasse. Les chapitres de cette partie fournissent le vocabulaire et les parades ; la modélisation des menaces est la méthode qui permet de les appliquer là où elles comptent.

<aside class="key-takeaways">

La modélisation des menaces cherche les failles de conception avant qu'elles soient codées, quand elles coûtent peu à corriger. On répond à quatre questions : sur quoi travaille-t-on, qu'est-ce qui peut mal tourner, que fait-on, a-t-on bien travaillé. On décrit la fonctionnalité par un diagramme de flux de données et ses frontières de confiance, on passe chaque flux qui traverse une frontière au crible de STRIDE (usurpation, altération, répudiation, divulgation, déni de service, élévation de privilèges), puis on atténue, élimine, transfère ou accepte chaque menace en le documentant, et on transforme les décisions en tâches et en tests. Le modèle reste petit, ciblé et vivant.

</aside>
