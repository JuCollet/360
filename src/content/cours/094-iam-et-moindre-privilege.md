---
numero: 94
titre: "IAM et moindre privilège"
objectif: "Comprendre les rôles et politiques d'accès, source de beaucoup d'incidents."
partie: "X"
---

Dans le cloud, tout passe par une API. Créer une machine, lire un objet, supprimer une base, modifier une règle de pare-feu : chaque action est un appel authentifié, puis autorisé ou refusé. Le service qui décide s'appelle l'**IAM** (gestion des identités et des accès). Il est au cœur de la sécurité d'un compte cloud, et il est aussi la source d'un grand nombre d'incidents : une clé d'accès publiée par erreur, un rôle trop large réutilisé par un attaquant, un compartiment ouvert à tous par une politique mal écrite. Ce chapitre décrit les identités, le langage des politiques et la façon dont elles sont évaluées, puis la mise en pratique du **moindre privilège** : n'accorder à chaque identité que les droits dont elle a besoin, sur les ressources dont elle a besoin, pour la durée dont elle a besoin.

## Authentifier puis autoriser

La Partie III a distingué l'authentification, qui établit qui fait la demande, et l'autorisation, qui décide si cette demande est permise (chapitres 26 et 30). L'IAM d'un fournisseur reprend exactement cette séparation. Chaque requête porte une signature calculée avec des identifiants ; le fournisseur en déduit un **principal**, c'est-à-dire l'identité qui agit, puis évalue toutes les politiques applicables pour l'action demandée sur la ressource visée, dans le contexte de la requête : heure, adresse d'origine, présence d'une authentification multifacteur, étiquettes de la ressource.

Il faut distinguer deux grandes familles de principaux. Les **identités humaines** sont les développeurs, les opérateurs, les administrateurs qui utilisent la console ou la ligne de commande. Les **identités de charge de travail** sont les applications, les fonctions, les pipelines de CI et les outils qui appellent l'API sans intervention humaine. Les deux ont des besoins différents, et les bonnes pratiques modernes les traitent différemment : fédération et authentification forte pour les humains, rôles et identifiants temporaires pour les machines. Dans les deux cas, l'objectif est le même : qu'aucun identifiant permanent ne traîne dans un fichier, un dépôt ou une variable d'environnement.

## Utilisateurs, groupes, rôles et comptes de service

Un **utilisateur** IAM est une identité permanente, avec un mot de passe pour la console et éventuellement des **clés d'accès** pour l'API : un identifiant et un secret qui restent valables jusqu'à leur révocation. C'est historiquement le premier mécanisme, et c'est aussi le plus dangereux, car une clé d'accès copiée sur un poste, dans un dépôt Git ou dans une image Docker donne les mêmes droits à quiconque la trouve, pendant des mois. Un **groupe** rassemble des utilisateurs pour leur attribuer des droits en une fois.

Un **rôle** est une identité sans identifiants permanents. Personne ne se connecte « en tant que » rôle avec un mot de passe : on l'**endosse**, et le fournisseur délivre alors des identifiants temporaires, valables de quelques minutes à quelques heures. Un rôle porte deux politiques distinctes : une **politique d'approbation**, qui dit qui a le droit de l'endosser, et des politiques de permissions, qui disent ce qu'il peut faire une fois endossé. Les autres fournisseurs parlent de **compte de service** pour une identité de machine, avec la même idée : une identité attribuée à une charge de travail, dont les identifiants sont fournis et renouvelés par la plateforme.

La règle actuelle découle de ces définitions : les rôles pour presque tout, les utilisateurs avec clés d'accès pour presque rien. Les humains passent par un fournisseur d'identité fédéré et endossent des rôles ; les machines reçoivent un rôle de la plateforme qui les exécute.

## Le langage des politiques

Une **politique** est un document, en général en JSON, composé d'énoncés. Chaque énoncé combine un **effet** (autoriser ou refuser), des **actions** (les opérations de l'API, comme lire un objet ou lancer une instance), des **ressources** (désignées par un identifiant unique, avec d'éventuels caractères génériques) et des **conditions** facultatives sur le contexte de la requête.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "LireEtEcrireLesExports",
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject"],
      "Resource": "arn:aws:s3:::exports-prod/factures/*"
    },
    {
      "Sid": "ChiffrerAvecLaCleDesExports",
      "Effect": "Allow",
      "Action": ["kms:Encrypt", "kms:GenerateDataKey"],
      "Resource": "arn:aws:kms:eu-west-1:111122223333:key/abcd",
      "Condition": {
        "StringEquals": {
          "kms:ViaService": "s3.eu-west-1.amazonaws.com"
        }
      }
    }
  ]
}
```

Cette politique permet de lire et d'écrire des objets sous un préfixe précis d'un compartiment, et d'utiliser une clé de chiffrement seulement quand l'appel passe par le service de stockage. Elle ne permet ni de lister le compartiment, ni de supprimer des objets, ni de toucher à d'autres préfixes. Écrire des politiques de cette précision est fastidieux, mais c'est précisément ce que demande le moindre privilège. À l'inverse, un énoncé qui autorise l'action `*` sur la ressource `*` équivaut à donner les clés de tout le compte.

Les fournisseurs proposent aussi des **politiques gérées**, prêtes à l'emploi, comme « lecture seule sur tout le stockage » ou « administrateur des bases ». Elles sont pratiques pour démarrer, mais presque toujours plus larges que le besoin réel d'une application donnée.

## Comment une demande est évaluée

L'évaluation suit trois règles simples, qu'il faut connaître par cœur pour diagnostiquer un refus inattendu. D'abord, tout est **refusé par défaut** : sans énoncé qui l'autorise, une action est interdite. Ensuite, une **autorisation explicite** lève ce refus implicite. Enfin, un **refus explicite** l'emporte toujours, quel que soit le nombre d'autorisations : c'est ce qui permet de poser des garde-fous impossibles à contourner.

Plusieurs couches de politiques participent à la décision : les politiques attachées à l'identité, les politiques attachées à la ressource, les garde-fous fixés au niveau de l'organisation, les limites de permissions d'une identité. L'action n'est permise que si aucune couche ne la refuse et si les couches concernées l'autorisent. Ce modèle ressemble au contrôle d'accès cassé du chapitre 26 vu de l'autre côté : le serveur doit vérifier chaque demande au lieu de faire confiance à l'appelant, et la vérification suit un ordre déterministe. Les fournisseurs proposent un simulateur de politiques et des messages d'erreur qui indiquent quelle couche a refusé ; il vaut mieux s'en servir que d'élargir une politique au hasard jusqu'à ce que l'erreur disparaisse.

## Politiques d'identité et politiques de ressource

Une **politique d'identité** est attachée à un utilisateur, un groupe ou un rôle et dit ce que cette identité peut faire. Une **politique de ressource** est attachée à la ressource elle-même, comme un compartiment, une file ou une clé de chiffrement, et dit qui peut agir sur elle. La politique de ressource sert surtout à l'accès **entre comptes** : un compartiment du compte de production peut autoriser un rôle précis du compte d'analyse à lire un préfixe donné, sans créer d'identité supplémentaire.

C'est aussi par une politique de ressource qu'un compartiment devient public, quand elle autorise le principal `*`, c'est-à-dire n'importe qui. D'où le blocage de l'accès public au niveau du compte, évoqué au chapitre 93, qui refuse ce type de politique même si quelqu'un l'écrit par erreur. Quand un service du fournisseur agit pour le compte d'un client, par exemple une notification qui publie dans une file, la politique de ressource doit en plus vérifier le compte ou la ressource d'origine par une condition ; sinon, un autre client du même service pourrait l'utiliser comme intermédiaire. C'est le problème de l'**adjoint confus** : un service légitime, trompé, qui exerce ses droits au profit de quelqu'un d'autre.

## Endosser un rôle

Endosser un rôle consiste à demander au service de jetons du fournisseur des identifiants temporaires : un identifiant d'accès, un secret et un jeton temporaire, avec une date d'expiration. La politique d'approbation du rôle désigne les principaux autorisés à le faire.

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": {
      "AWS": "arn:aws:iam::444455556666:role/deploiement"
    },
    "Action": "sts:AssumeRole",
    "Condition": {
      "Bool": { "aws:MultiFactorAuthPresent": "true" }
    }
  }]
}
```

Ces identifiants expirent d'eux-mêmes : une fuite a une portée limitée dans le temps, et la révocation se fait en retirant le droit d'endosser le rôle. La durée de validité des identifiants se règle sur le rôle ; une heure est une valeur courante. La ligne de commande et les SDK savent endosser un rôle et renouveler les identifiants automatiquement. Pour vérifier sous quelle identité on agit réellement, une commande dédiée renvoie le principal courant, ce qui évite bien des confusions entre comptes.

```bash
$ aws sts get-caller-identity
{
  "Account": "111122223333",
  "Arn": "arn:aws:sts::111122223333:assumed-role/lecture/ana"
}
```

## Les identités des machines

Une application qui tourne dans le cloud ne devrait jamais contenir de clé d'accès. Sur une machine virtuelle, on attache un **rôle d'instance** ; l'application, par son SDK, interroge le service de métadonnées (chapitre 93) et obtient des identifiants temporaires renouvelés automatiquement. Une fonction serverless et un conteneur managé reçoivent de même un rôle d'exécution. Dans un Kubernetes managé, l'**identité de charge de travail** associe un compte de service Kubernetes (chapitre 85) à un rôle du fournisseur : chaque pod obtient les droits de son propre rôle, et non ceux, trop larges, du nœud qui l'héberge.

Le service de métadonnées est lui-même une cible. Une faille de falsification de requête côté serveur, qui fait émettre à l'application une requête vers une adresse choisie par l'attaquant, peut viser l'adresse locale du service et récupérer les identifiants du rôle. Les versions récentes du service exigent d'abord d'obtenir un jeton par une requête PUT avec un en-tête particulier, ce qui bloque la plupart de ces attaques ; il faut les imposer, et limiter le nombre de sauts réseau autorisés pour que les conteneurs ne puissent pas atteindre le service de l'hôte. Plus le rôle est étroit, moins la fuite coûte.

## Les identités humaines

Pour les humains, la bonne pratique est la **fédération** : l'identité vient du fournisseur d'identité de l'entreprise, par SAML ou OpenID Connect (chapitre 31), et donne accès à des rôles dans les différents comptes. Le départ d'un collaborateur se gère en un seul endroit, l'authentification multifacteur est imposée par le fournisseur d'identité, et les identifiants obtenus en ligne de commande sont temporaires. On évite ainsi les dizaines d'utilisateurs IAM créés à la main, dont les clés d'accès survivent au départ de leur propriétaire.

Les droits humains suivent eux aussi le moindre privilège. Les accès quotidiens se font en **lecture seule** ; les droits d'écriture en production sont obtenus **juste à temps**, pour une durée limitée et après approbation, et chaque élévation est tracée. Le compte racine, qui a tous les droits et ne peut pas être restreint, est protégé par une authentification multifacteur matérielle et n'est jamais utilisé au quotidien. Un ou deux **comptes de secours** existent pour le cas où la fédération tomberait en panne : leurs identifiants sont scellés, et toute utilisation déclenche une alerte.

## La CI sans secret

Le chapitre 86 a présenté la fédération OIDC en CI : au lieu de stocker une clé d'accès dans les secrets du pipeline, la plateforme de CI émet pour chaque exécution un jeton signé décrivant le dépôt, la branche et l'environnement, que le fournisseur de cloud échange contre les identifiants temporaires d'un rôle. Tout repose sur les conditions de la politique d'approbation, qui doivent être précises.

```json
"Condition": {
  "StringEquals": {
    "token.actions.githubusercontent.com:aud":
      "sts.amazonaws.com",
    "token.actions.githubusercontent.com:sub":
      "repo:exemple/api:environment:production"
  }
}
```

Une condition qui accepte n'importe quel dépôt de l'organisation, ou n'importe quelle branche, permettrait à une simple demande de fusion de déployer en production. On restreint donc le sujet au dépôt et à l'environnement protégé, et l'on sépare un rôle de lecture pour les vérifications (comme le plan Terraform du chapitre 88) d'un rôle d'écriture réservé à l'application des changements après approbation.

## Le moindre privilège en pratique

Accorder le minimum dès le départ est difficile, parce qu'on ne connaît pas toujours la liste exacte des actions nécessaires. La démarche réaliste procède par itérations. On part d'une politique étroite, centrée sur les ressources de l'application ; on observe les refus en préproduction ; on ajoute les actions manquantes une par une, jamais par caractère générique. Les fournisseurs aident dans les deux sens : certains outils génèrent une politique à partir des actions réellement observées dans le journal d'audit, et d'autres signalent les permissions, les rôles et les clés **inutilisés** depuis des semaines, qu'il faut retirer.

Deux modèles d'attribution coexistent. Le contrôle d'accès **par rôle** attribue des droits selon la fonction : lecteur, déployeur, administrateur des bases. Le contrôle d'accès **par attributs** s'appuie sur des étiquettes : un rôle peut agir sur les ressources dont l'étiquette d'équipe correspond à la sienne. Le second évite de multiplier les politiques quand les équipes et les ressources se multiplient, à condition que les étiquettes elles-mêmes soient protégées, sinon modifier une étiquette suffit à s'octroyer un accès. Enfin, les **limites de permissions** plafonnent ce qu'une identité peut recevoir : une équipe peut créer ses propres rôles sans pouvoir leur donner plus que la limite fixée.

## Organisation, comptes et garde-fous

Le compte cloud est la frontière d'isolation la plus forte. Les organisations sérieuses utilisent donc **plusieurs comptes** : un par environnement (développement, préproduction, production), souvent un par équipe ou par produit, un compte dédié à la journalisation et à l'audit, un autre à la sécurité. Une erreur ou une compromission dans le compte de développement n'atteint pas la production, et les coûts se répartissent naturellement.

Au-dessus des comptes, l'organisation applique des **garde-fous** sous forme de refus explicites que personne, même l'administrateur d'un compte, ne peut lever : interdire les régions non utilisées, empêcher la désactivation du journal d'audit, interdire la sortie de l'organisation, imposer le chiffrement ou le blocage de l'accès public. Ces garde-fous ne donnent jamais de droits ; ils bornent ce que les politiques de chaque compte peuvent accorder.

## Politiques en code et escalade de privilèges

Les politiques IAM se décrivent en code, avec Terraform ou un outil équivalent (chapitre 88), se relisent dans une demande de fusion et passent par des analyses automatiques : Checkov ou les vérifications du fournisseur signalent les caractères génériques, les principaux publics et les politiques d'approbation trop ouvertes. Les politiques en code du chapitre 88 peuvent aller plus loin et refuser le déploiement d'un changement qui élargit les droits sans approbation de l'équipe sécurité.

La relecture doit surtout repérer les chemins d'**escalade de privilèges** : des permissions apparemment anodines qui permettent d'obtenir davantage. Pouvoir modifier une politique, créer une nouvelle version d'une politique, attacher une politique à soi-même, créer des clés d'accès pour un autre utilisateur ou modifier la politique d'approbation d'un rôle revient à pouvoir tout faire. Il en va de même du droit de **transmettre un rôle** à un service, par exemple lancer une instance ou une fonction avec un rôle plus puissant que le sien, puis exécuter du code dessus. Ces permissions doivent être réservées à l'équipe d'administration et restreintes par condition aux rôles prévus.

## Pièges courants

Le premier piège est la **clé d'accès permanente** : dans un dépôt Git, une image, un fichier de configuration d'un poste ou les secrets d'une CI. Des robots parcourent les dépôts publics et exploitent une clé en quelques minutes ; une clé publiée doit être révoquée immédiatement, son effacement de l'historique ne suffit pas (chapitre 89). Le deuxième est la **politique générique** écrite pour débloquer un refus et jamais resserrée. Le troisième est le **rôle partagé** par plusieurs applications, qui additionne leurs besoins et empêche de savoir qui fait quoi. Le quatrième est le **compte racine** utilisé au quotidien ou sans authentification multifacteur. Le cinquième est la **politique d'approbation** trop large, qui laisse n'importe quel dépôt ou n'importe quel compte endosser un rôle. Le sixième est l'oubli des **droits indirects** : transmission de rôle, modification de politiques, étiquettes modifiables. Le dernier est l'absence de **revue** : des identités et des droits qui s'accumulent pendant des années sans que personne ne les retire.

## Côté frontend

Une application frontend ne doit jamais contenir d'identifiants cloud, même en lecture seule, car tout ce qui est livré au navigateur est public. Quand le navigateur doit accéder directement à un service du fournisseur, deux solutions sûres existent. La première, vue au chapitre 93, est l'**URL présignée** : le backend, qui détient un rôle, signe une autorisation limitée à un objet, une action et quelques minutes. La seconde est la **fédération d'identités pour applications clientes** : après connexion de l'utilisateur auprès du fournisseur d'identité (chapitre 31), un service d'échange délivre au navigateur des identifiants temporaires d'un rôle très restreint, dont la politique peut utiliser l'identifiant de l'utilisateur dans une condition, par exemple pour n'autoriser que le préfixe de stockage qui porte son identifiant.

L'IAM du fournisseur ne remplace pas pour autant l'autorisation de l'application. Le rôle utilisé par l'API peut lire toutes les factures du compartiment ; c'est à l'API de vérifier que l'utilisateur connecté n'accède qu'aux siennes (chapitre 26). On retrouve la même distinction que dans une monopage : masquer un bouton selon les droits améliore l'interface, mais seule la vérification côté serveur protège. Enfin, les pipelines de déploiement frontend profitent eux aussi de la fédération OIDC : publier une monopage dans un compartiment et invalider le CDN demande un rôle limité à ces deux actions sur ces deux ressources, sans aucune clé stockée dans la CI.

<aside class="retenir">

Dans le cloud, chaque action est un appel d'API authentifié puis autorisé par l'IAM. Les identités humaines passent par la fédération, l'authentification multifacteur et des rôles endossés juste à temps ; les machines reçoivent un rôle de la plateforme (instance, fonction, identité de charge de travail) et des identifiants temporaires, jamais une clé d'accès permanente. Une politique combine effet, actions, ressources et conditions ; l'évaluation refuse par défaut, une autorisation explicite lève ce refus, un refus explicite l'emporte toujours. Les politiques d'identité disent ce qu'une identité peut faire, les politiques de ressource qui peut agir sur une ressource, notamment entre comptes. Le moindre privilège se construit par itérations, avec l'aide du journal d'audit et des analyses d'accès inutilisés, des limites de permissions et des garde-fous d'organisation sur plusieurs comptes. Les politiques se décrivent en code, se relisent en traquant les caractères génériques, les approbations trop ouvertes et les chemins d'escalade comme la transmission de rôle.

</aside>
