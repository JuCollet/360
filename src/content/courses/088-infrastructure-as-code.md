---
number: 88
title: "Infrastructure as Code"
goal: "Comprendre Terraform et pourquoi on décrit l'infra en code."
part: "IX"
---

Les chapitres précédents ont décrit comme du code l'image d'une application (chapitre 83), son environnement local (chapitre 84), son déploiement dans un cluster (chapitre 85) et son pipeline (chapitre 86). Reste ce sur quoi tout cela repose : les réseaux, les machines, les bases managées, les répartiteurs de charge, les zones DNS, les comptes et leurs droits. L'**infrastructure as code** (IaC) applique à ces ressources les mêmes principes : les décrire dans des fichiers versionnés, relus et appliqués automatiquement. Ce chapitre explique pourquoi, présente Terraform, l'outil le plus répandu, avec son cycle plan et apply, son fichier d'état, ses modules et ses pièges, puis la place de l'IaC dans la CI et les alternatives.

## L'infrastructure faite à la main

Sans IaC, l'infrastructure se crée en cliquant dans la console d'un fournisseur cloud ou en tapant des commandes sur des serveurs. Cette méthode pose quatre problèmes. Elle n'est **pas reproductible** : recréer l'environnement de test à l'identique de la production, ou la production elle-même après un sinistre, dépend de la mémoire de quelqu'un. Elle n'est **pas relue** : un groupe de sécurité ouvert sur Internet par erreur passe inaperçu, puisqu'aucune demande de fusion ne l'a montré. Elle n'est **pas traçable** : personne ne sait qui a modifié tel paramètre, ni quand, ni pourquoi. Enfin, elle produit des **serveurs flocons de neige**, chacun unique, modifié au fil des années par des interventions successives, que personne n'ose plus toucher.

Avec l'IaC, l'infrastructure se décrit dans des fichiers texte stockés dans Git. Une modification passe par une demande de fusion, est relue, vérifiée par la CI, puis appliquée par un outil. L'historique Git devient le journal des changements, et recréer un environnement revient à appliquer les mêmes fichiers avec d'autres paramètres.

## Déclaratif ou impératif

On pourrait automatiser l'infrastructure par des scripts : une suite de commandes « crée ce réseau, puis cette machine, puis ce disque ». Ces scripts **impératifs** fonctionnent la première fois, mais que faire la seconde ? Le réseau existe déjà, la création échoue ou crée un doublon. Il faudrait tester l'existence de chaque ressource et prévoir chaque cas de modification.

Les outils **déclaratifs** inversent la logique : on décrit l'état souhaité, et l'outil calcule les actions nécessaires pour y parvenir à partir de l'état réel. Appliquer deux fois la même description ne change rien la seconde fois : l'opération est **idempotente**. C'est le même principe que la réconciliation de Kubernetes (chapitre 85) et, côté frontend, que le rendu de React, qui calcule les modifications minimales du DOM à partir d'une description de l'interface.

On distingue aussi deux familles d'outils. Les outils de **provisionnement**, comme Terraform, créent les ressources elles-mêmes : réseaux, machines, bases, comptes. Les outils de **gestion de configuration**, comme Ansible, configurent l'intérieur de machines existantes : paquets installés, fichiers de configuration, services systemd. Avec les conteneurs et les images immuables, la seconde famille a perdu du terrain : on ne configure plus une machine en place, on la remplace par une nouvelle construite à partir d'une image.

## Terraform : fournisseurs et ressources

Terraform décrit l'infrastructure dans un langage dédié, le HCL, réparti dans des fichiers d'extension `.tf`. Des **fournisseurs** (providers), des greffons téléchargés à l'initialisation, traduisent ces descriptions en appels aux API d'un cloud, d'un service DNS, d'un cluster Kubernetes ou d'un outil de supervision.

```bash
terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 5.0" }
  }
}

provider "aws" {
  region = var.region
}

resource "aws_s3_bucket" "site" {
  bucket = "site-${var.environnement}"
}

resource "aws_cloudfront_distribution" "cdn" {
  origin {
    domain_name = aws_s3_bucket.site.bucket_regional_domain_name
    origin_id   = "site"
  }
  # ... comportement de cache, certificat, etc.
}
```

Chaque bloc `resource` déclare une ressource avec un type (`aws_s3_bucket`) et un nom local (`site`). Une ressource peut faire référence aux attributs d'une autre : la distribution CDN utilise le nom du compartiment de stockage. Ces références forment un **graphe de dépendances** : Terraform en déduit l'ordre de création, crée en parallèle ce qui est indépendant, et détruit dans l'ordre inverse.

## Le cycle plan et apply

Le travail avec Terraform suit un cycle en trois commandes.

```bash
$ terraform init      # télécharge fournisseurs et modules
$ terraform plan
  # aws_s3_bucket.site will be created
  + resource "aws_s3_bucket" "site" { ... }
  # aws_db_instance.base must be replaced
-/+ resource "aws_db_instance" "base" {
      ~ engine_version = "15.4" -> "16.2" # forces replacement
    }
Plan: 1 to add, 0 to change, 1 to destroy.
$ terraform apply     # applique après confirmation
```

Le **plan** compare la description, l'état connu et la réalité, puis affiche ce qui sera créé (`+`), modifié (`~`), détruit (`-`) ou **remplacé** (`-/+`), c'est-à-dire détruit puis recréé parce que l'attribut changé ne peut pas être modifié en place. Lire le plan est l'étape la plus importante : un « 1 to destroy » sur une base de données signifie une perte de données. Dans une équipe, le plan est produit par la CI sur la demande de fusion et relu comme du code ; `apply` applique ensuite exactement ce plan, enregistré dans un fichier, pour qu'aucun changement survenu entre-temps ne s'y glisse.

## L'état

Pour savoir qu'un bloc `resource` correspond à tel compartiment réel, Terraform tient un **fichier d'état** (`terraform.tfstate`), qui associe chaque ressource déclarée à l'identifiant de l'objet réel et mémorise ses attributs. C'est le point le plus délicat de l'outil.

L'état contient souvent des **secrets** en clair : mots de passe générés pour une base, clés créées par Terraform. Il ne doit donc jamais être versionné dans Git. On le place dans un **état distant**, un stockage partagé, chiffré et à accès restreint, qui offre aussi un **verrou** : deux personnes ou deux pipelines qui lanceraient `apply` en même temps corrompraient l'état ou créeraient des ressources en double, et le verrou l'empêche, comme les verrous du chapitre 78. On ne modifie jamais l'état à la main ; des commandes dédiées permettent d'**importer** une ressource créée hors de Terraform, de déclarer qu'une ressource a été **déplacée** ou renommée dans le code (bloc `moved`) sans la détruire, ou de retirer une ressource de la gestion de Terraform sans la supprimer.

La taille de l'état compte aussi. Un état unique pour toute l'infrastructure d'une entreprise rend chaque plan lent et chaque erreur potentiellement globale. On le découpe par domaine et par environnement : réseau, données, application, chacun avec son état, son cycle de vie et ses droits. Une ressource qui change rarement et dont la perte serait grave, comme le réseau ou une base, n'a pas intérêt à partager l'état d'une application qu'on modifie chaque jour.

## Variables, sorties et modules

Une configuration se paramètre par des **variables** (`var.region`, `var.environnement`), avec types, valeurs par défaut et règles de validation, et expose des **sorties** (`output`), comme l'adresse d'un répartiteur de charge, lisibles par d'autres configurations ou par le pipeline. Les **sources de données** (`data`) lisent des objets existants sans les gérer, par exemple l'identifiant de la dernière image système publiée ou une zone DNS créée par une autre équipe.

Les **modules** regroupent des ressources en un composant réutilisable, comme une fonction ou un composant React : un module « site statique » crée le compartiment, le CDN, le certificat et l'enregistrement DNS à partir de quelques paramètres.

```bash
module "site_preprod" {
  source        = "./modules/site-statique"
  nom           = "boutique-preprod"
  domaine       = "preprod.boutique.exemple.test"
  cache_court   = true
}
```

Les modules partagés entre équipes se versionnent, et chaque utilisateur épingle une version, comme une dépendance npm. Pour les **environnements**, la pratique la plus lisible consiste à avoir un répertoire par environnement, chacun appelant les mêmes modules avec ses propres valeurs et possédant son propre état. Les différences entre test et production sont alors visibles dans le code, et une erreur dans l'un ne touche pas l'autre.

## La dérive

La **dérive** est l'écart entre la description et la réalité, apparu quand quelqu'un modifie une ressource en dehors de Terraform, souvent dans l'urgence d'un incident. Au plan suivant, Terraform propose d'annuler la modification manuelle, ce qui peut surprendre et réintroduire le problème. La règle est que toute modification passe par le code ; en cas d'intervention manuelle urgente, on la reporte aussitôt dans le code. Exécuter régulièrement un plan, par exemple chaque nuit, et alerter s'il n'est pas vide permet de détecter la dérive tôt. Pour un attribut légitimement modifié par un autre système, comme le nombre d'instances ajusté par un autoscaler, on indique à Terraform de l'ignorer.

## Les pièges du cycle de vie

Certains changements d'apparence anodine **remplacent** une ressource au lieu de la modifier : renommer un compartiment, changer la zone d'une base, modifier certains paramètres d'un réseau. Pour une ressource sans état, c'est sans conséquence ; pour une base de données, c'est la perte de ses données. Plusieurs protections existent. L'option `prevent_destroy` fait échouer tout plan qui détruirait la ressource. La protection contre la suppression, proposée par la plupart des services de base de données, ajoute un second verrou côté fournisseur. L'option `create_before_destroy` crée la nouvelle ressource avant de supprimer l'ancienne, pour éviter une interruption quand un remplacement est inévitable. Enfin, renommer une ressource dans le code sans bloc `moved` est vu comme la suppression de l'ancienne et la création d'une nouvelle.

## L'IaC dans la CI

Le flux habituel reprend celui du code applicatif (chapitre 86). Sur une demande de fusion, la CI formate et valide les fichiers, exécute une **analyse statique** de sécurité, avec des outils comme Trivy ou Checkov qui signalent un stockage public, un chiffrement absent ou une règle réseau ouverte sur Internet, puis produit le plan et le publie en commentaire. Après relecture et fusion, le pipeline applique le plan. Les droits nécessaires sont élevés, puisque Terraform crée et détruit des ressources : le pipeline les obtient par une fédération OIDC à durée courte plutôt que par une clé permanente (chapitre 34), et seul le pipeline de la branche principale peut appliquer en production.

Des règles d'organisation peuvent s'exprimer elles aussi en code, sous forme de **politiques** vérifiées sur le plan : interdire les ressources sans étiquette de propriétaire, refuser certaines régions, plafonner la taille des machines. La partie consacrée au cloud reviendra sur les droits et sur les coûts, deux domaines où ces contrôles évitent des surprises.

## Infrastructure immuable

L'IaC s'accompagne souvent d'un principe : l'**infrastructure immuable**. Plutôt que de modifier un serveur en place, on construit une nouvelle image, on crée de nouvelles instances et on supprime les anciennes, exactement comme on remplace un conteneur au lieu de le modifier. L'image citée par les équipes d'exploitation oppose les **animaux de compagnie**, des serveurs uniques que l'on soigne individuellement, au **bétail**, des serveurs interchangeables que l'on remplace sans état d'âme. L'immutabilité supprime la dérive au niveau des machines et rend chaque déploiement identique au précédent, comme l'immutabilité des données du chapitre 65 supprime les modifications surprises.

## Les alternatives

Terraform a changé de licence en 2023 ; la communauté a créé **OpenTofu**, une version libre compatible, gérée par une fondation. **Pulumi** et les CDK des fournisseurs décrivent l'infrastructure dans un vrai langage de programmation, TypeScript, Python ou Java : on gagne les boucles, les types et les tests, au risque de mêler logique et description. Chaque grand fournisseur cloud propose son propre outil déclaratif, limité à ses services. **Crossplane** gère des ressources cloud comme des objets Kubernetes, réconciliés en continu par des contrôleurs, ce qui rejoint le GitOps du chapitre 91. Ansible reste utilisé pour configurer des machines et orchestrer des opérations ponctuelles. Les principes, état souhaité, plan relu, état partagé et verrouillé, petits périmètres, valent pour tous.

## Pièges courants

Le premier piège est l'**état local** ou versionné dans Git, perdu, désynchronisé ou porteur de secrets. Le deuxième est le **plan non relu**, qui laisse passer une destruction de base. Le troisième est la **modification manuelle** non reportée dans le code, qui sera annulée au prochain `apply`. Le quatrième est l'**état géant** partagé par toute l'infrastructure. Le cinquième est de **renommer une ressource** sans bloc `moved`. Le sixième est de ne pas **épingler les versions** des fournisseurs et des modules, si bien qu'une nouvelle version change le comportement sans prévenir. Le septième est de donner au pipeline des **droits d'administration permanents**. Le dernier est de copier-coller la configuration de chaque environnement au lieu de passer par des modules, ce qui fait diverger test et production.

## Côté frontend

L'hébergement d'une application monopage se prête parfaitement à l'IaC : un compartiment de stockage pour les fichiers statiques, une distribution CDN avec ses règles de cache, un certificat TLS, un enregistrement DNS, éventuellement des en-têtes de sécurité comme la CSP (chapitre 28). Décrit dans un module, cet ensemble se recrée à l'identique pour chaque environnement, et la règle de réécriture qui renvoie `index.html` pour les routes inconnues ne dépend plus d'un réglage oublié dans une console. Les **environnements d'aperçu** du chapitre 86 s'appuient souvent sur ce mécanisme : la CI applique le module avec le numéro de la demande de fusion comme paramètre, puis le détruit à la fermeture.

Pour une équipe frontend, Pulumi ou le CDK en TypeScript rendent l'infrastructure plus familière : mêmes types, même éditeur, mêmes tests. Les fichiers de configuration d'un hébergeur de sites statiques, qui décrivent redirections, en-têtes et fonctions en périphérie, sont aussi une forme d'IaC, versionnée avec le code de l'application. Enfin, les sorties de Terraform, comme l'adresse de l'API ou l'identifiant du client d'authentification, alimentent le fichier `config.json` chargé à l'exécution (chapitre 83), ce qui relie la description de l'infrastructure à la configuration de l'application sans copie manuelle.

<aside class="key-takeaways">

L'infrastructure as code décrit réseaux, machines, bases, DNS et droits dans des fichiers versionnés, relus et appliqués par un outil, ce qui rend l'infrastructure reproductible, relue et traçable, et évite les serveurs flocons de neige. Les outils déclaratifs comme Terraform calculent les actions à partir de l'état souhaité et sont idempotents ; le provisionnement crée les ressources, la gestion de configuration configure des machines existantes. Terraform utilise des fournisseurs, des ressources reliées en graphe de dépendances, des variables, sorties, sources de données et modules versionnés. Le cycle `init`, `plan`, `apply` repose sur la relecture du plan, qui signale créations, modifications, destructions et remplacements. Le fichier d'état associe le code aux objets réels : il se garde dans un état distant chiffré et verrouillé, découpé par domaine et par environnement, et ne se modifie qu'avec les commandes prévues (import, `moved`). La dérive se détecte par des plans réguliers et se corrige dans le code. `prevent_destroy` et la protection contre la suppression protègent les ressources avec état. En CI, analyse statique, plan publié sur la demande de fusion, application après fusion et fédération OIDC encadrent les changements. L'infrastructure immuable remplace plutôt que de modifier. OpenTofu, Pulumi, les CDK et Crossplane appliquent les mêmes principes.

</aside>
