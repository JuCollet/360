---
numero: 35
titre: "Sécurité de la supply chain"
objectif: "Comprendre les risques des dépendances npm et les protections possibles."
partie: "III"
---

Une application moderne contient très peu de code écrit par l'équipe qui la développe. Un projet React ordinaire installe des centaines, souvent plus d'un millier de paquets, dont la plupart sont des dépendances **transitives** : les dépendances des dépendances, que personne dans l'équipe n'a choisies ni même regardées. Chaque paquet, chaque mainteneur, chaque compte de publication, mais aussi chaque image Docker de base, chaque action de CI et chaque outil de build fait partie de la **chaîne d'approvisionnement logicielle**. Un attaquant qui compromet un seul maillon atteint d'un coup tous ceux qui en dépendent. Le risque est devenu assez important pour former une catégorie à part entière du Top 10 de l'OWASP, présenté au chapitre 25.

## Deux familles de risques

La première famille est celle des **vulnérabilités involontaires** : un bogue de sécurité dans une bibliothèque légitime, publié de bonne foi. L'exemple le plus marquant est **Log4Shell**, en 2021 : la bibliothèque de journalisation Java Log4j interprétait certaines chaînes présentes dans les messages journalisés, et un simple en-tête HTTP bien choisi permettait d'exécuter du code à distance sur des millions de serveurs. Le plus difficile, pour beaucoup d'organisations, a été de savoir où Log4j était utilisé, souvent enfoui plusieurs niveaux sous des dépendances.

La seconde famille, celle qui progresse le plus, est celle des **paquets malveillants** : du code écrit délibérément pour nuire, qui vole des identifiants, installe une porte dérobée ou détourne des transactions. Ces attaques visent autant les postes des développeurs et les pipelines de CI que les applications en production, parce que c'est là que se trouvent les secrets les plus précieux.

## Les attaques par paquet malveillant

- **Le typosquatting** : publier un paquet au nom proche d'un paquet populaire, à une lettre près ou avec un tiret en plus, en comptant sur une faute de frappe dans un `npm install`. Une variante récente exploite les assistants de code qui suggèrent des noms de paquets inexistants : un attaquant publie un paquet sous ce nom inventé.
- **Le compte de mainteneur compromis** : l'attaquant vole les identifiants d'un mainteneur, souvent par hameçonnage, et publie une version piégée d'un paquet légitime et très téléchargé. Tous les projets qui acceptent automatiquement les nouvelles versions mineures l'installent dans les heures qui suivent. En 2025, plusieurs campagnes sur npm ont touché des paquets utilitaires installés des milliards de fois, et l'une d'elles se propageait comme un ver : le code malveillant volait les jetons de publication trouvés sur la machine et s'en servait pour piéger d'autres paquets.
- **Le mainteneur malveillant ou la cession** : un projet abandonné est repris par un inconnu bienveillant en apparence, ou un nom de domaine expiré est racheté. L'affaire **xz-utils**, en 2024, est le cas d'école : un contributeur a gagné la confiance du mainteneur pendant deux ans avant d'introduire une porte dérobée visant les serveurs SSH, découverte de justesse avant sa diffusion dans les distributions stables.
- **La confusion de dépendances** : une entreprise utilise un paquet interne, par exemple `utils-facturation`, publié sur son registre privé. Un attaquant publie sur le registre public un paquet du même nom avec un numéro de version plus élevé. Si l'outil d'installation consulte les deux registres et choisit la version la plus récente, il installe le paquet de l'attaquant.
- **Les scripts d'installation** : les champs `preinstall`, `install` et `postinstall` du `package.json` s'exécutent automatiquement dès le `npm install`, avec les droits de l'utilisateur. Ils ont accès aux fichiers, aux variables d'environnement, aux clés SSH, aux jetons npm et aux identifiants cloud du poste ou du pipeline. C'est le vecteur favori des paquets malveillants, car l'attaque réussit avant même que le code soit importé.

## Les scripts tiers et les CDN

Le frontend a sa propre chaîne d'approvisionnement à l'exécution : les scripts chargés depuis un CDN ou un service tiers, comme un outil d'analyse, un widget de discussion ou une bibliothèque de polyfills. Un tel script s'exécute avec tous les droits de la page. En 2024, le domaine d'un service de polyfills très utilisé a été racheté, et le script servi à des dizaines de milliers de sites a été modifié pour rediriger certains visiteurs. Deux protections existent : héberger soi-même les fichiers, ou ajouter l'attribut **`integrity`**, la Subresource Integrity, qui contient l'empreinte attendue du fichier ; le navigateur refuse de l'exécuter si le contenu a changé. Une CSP stricte, vue au chapitre 28, limite en outre les origines autorisées.

## Les protections de base

- **Un fichier de verrouillage commité.** Le `package.json` déclare souvent des plages de versions, comme `^4.17.0`, qui acceptent automatiquement toute nouvelle version mineure. Le `package-lock.json`, ou son équivalent pour pnpm et Yarn, fige la version exacte et l'**empreinte d'intégrité** de chaque paquet, transitif compris. En CI, on utilise **`npm ci`**, qui installe exactement le contenu du fichier de verrouillage, vérifie les empreintes et échoue en cas d'incohérence, alors que `npm install` peut résoudre de nouvelles versions et réécrire le fichier.
- **L'audit des vulnérabilités connues** : `npm audit`, Dependabot, Renovate, Snyk ou OSV-Scanner comparent les dépendances à des bases de vulnérabilités publiées. Le volume d'alertes est souvent élevé ; il faut les trier selon l'**exploitabilité réelle** : une faille dans un outil de build qui ne traite que des fichiers du projet n'a pas la même gravité qu'une faille dans le code qui reçoit les requêtes des utilisateurs.
- **Moins de dépendances.** Chaque paquet ajouté élargit la surface d'attaque, avec toutes ses dépendances transitives. Une fonction de dix lignes s'écrit souvent plus sûrement qu'elle ne s'importe, et les API natives du navigateur et de Node.js couvrent aujourd'hui beaucoup de besoins autrefois délégués à des bibliothèques.
- **Évaluer avant d'ajouter** : activité du projet, nombre de mainteneurs, présence de scripts d'installation, ancienneté, pratiques de sécurité. Des outils comme OpenSSF Scorecard ou Socket automatisent une partie de cette analyse et signalent les comportements suspects, comme un accès réseau dans un script d'installation.

## Les protections renforcées

Les protections de base ne suffisent pas contre une version piégée publiée ce matin. Plusieurs mesures complémentaires réduisent ce risque :

```bash
# .npmrc : ne pas exécuter les scripts d'installation des dépendances
ignore-scripts=true

npm ci                        # installation reproductible depuis le fichier de verrouillage
npm audit signatures          # vérifie les signatures et attestations de provenance du registre
npm rebuild paquet-autorise   # exécute explicitement les scripts d'un paquet approuvé
```

- **Désactiver les scripts d'installation** par défaut et les autoriser paquet par paquet, pour les quelques dépendances qui compilent du code natif. pnpm n'exécute plus par défaut les scripts des dépendances, sauf pour une liste explicite.
- **Un délai avant adoption** : ne pas installer une version publiée depuis moins de quelques jours. La plupart des versions malveillantes sont détectées et retirées en quelques heures ; attendre suffit à éviter l'essentiel des attaques par compte compromis. Renovate et certains gestionnaires de paquets proposent ce réglage d'âge minimal.
- **Des portées privées et un registre interne** contre la confusion de dépendances : les paquets internes sont publiés sous une portée réservée, comme `@entreprise/`, que le registre public ne permet pas d'usurper, et un proxy interne sert de point d'entrée unique.
- **Côté éditeurs de paquets** : double authentification obligatoire, et **publication de confiance** depuis la CI par fédération OIDC, comme au chapitre 34, plutôt qu'un jeton de longue durée qui traîne sur un poste.

## Provenance et signatures

Un paquet publié sur un registre peut ne pas correspondre au code visible sur son dépôt : rien n'empêche un mainteneur, ou un attaquant qui a volé son jeton, de publier depuis sa machine un contenu différent. La **provenance** répond à ce problème : une attestation signée, produite par le pipeline de build, indique de quel dépôt, de quel commit et de quel workflow provient le paquet. Les signatures reposent sur **Sigstore**, qui délivre des certificats de courte durée liés à l'identité du pipeline, sans clé à gérer, et les inscrit dans un journal public de transparence, sur le modèle des certificats du chapitre 33. Le cadre **SLSA** définit des niveaux de garantie croissants sur l'intégrité du build : build scripté, provenance signée, plateforme de build isolée et durcie.

## Savoir ce qu'on embarque : le SBOM

Un **SBOM** (Software Bill of Materials) est l'inventaire complet des composants d'un logiciel, avec leurs versions, leurs licences et leurs relations, dans un format standard comme CycloneDX ou SPDX. On le génère automatiquement à chaque build. Son intérêt apparaît le jour où une faille comme Log4Shell est annoncée : au lieu de fouiller chaque dépôt et chaque image pendant des jours, on interroge l'ensemble des SBOM et l'on sait en quelques minutes quelles applications sont touchées. Le Cyber Resilience Act européen impose progressivement ce type d'inventaire aux produits comportant des éléments numériques vendus dans l'Union.

## Réagir à un paquet compromis

Quand une version malveillante d'un paquet utilisé est annoncée, la réaction suit un ordre précis. D'abord, déterminer l'exposition : le SBOM et les fichiers de verrouillage disent quels projets ont résolu la version piégée, et l'historique des pipelines dit quand elle a été installée. Ensuite, considérer que **tous les secrets présents** sur les machines concernées, postes de développeurs et exécuteurs de CI, sont compromis : jetons npm et Git, clés SSH, identifiants cloud, variables des pipelines. On les révoque et on les remplace, comme au chapitre 34, sans attendre de preuve d'exploitation, car un script d'installation a pu les exfiltrer en quelques millisecondes. Enfin, on fixe une version saine dans le fichier de verrouillage, on purge les caches de paquets et l'on reconstruit les artefacts. Le réflexe de simplement mettre à jour la dépendance laisse en place les secrets déjà volés.

## Au-delà de npm

Tout ce qui est téléchargé et exécuté pendant le build ou le déploiement fait partie de la chaîne :

- les **images Docker de base** : une étiquette comme `node:22` désigne une image qui change au fil du temps. On la fixe par son **empreinte** (`node:22@sha256:...`) et l'on met à jour délibérément, par exemple avec Renovate ;
- les **actions de CI** : une étiquette comme `v4` peut être déplacée vers un autre commit par quiconque contrôle le dépôt de l'action. En 2025, une action GitHub très utilisée a été compromise de cette façon, et son code modifié affichait les secrets des pipelines dans leurs journaux publics. On épingle les actions tierces par **empreinte de commit** ;
- les **pipelines eux-mêmes** : droits minimaux du jeton fourni au job, séparation stricte entre les workflows qui traitent des contributions externes et ceux qui accèdent aux secrets, et protection des branches qui déclenchent un déploiement ;
- les **outils de build et les extensions** de l'éditeur de code, qui s'exécutent eux aussi avec les droits du développeur.

<aside class="retenir">

La plupart du code d'une application vient de dépendances, souvent transitives, et chaque maillon de la chaîne peut être compromis. Les risques sont les failles connues et, de plus en plus, les paquets malveillants : typosquatting, comptes de mainteneurs compromis, cessions, confusion de dépendances, scripts d'installation. On se protège avec un fichier de verrouillage et `npm ci`, un audit trié selon l'exploitabilité, moins de dépendances, des scripts d'installation désactivés, un délai avant adoption, des portées privées, la provenance signée et un SBOM. Images, actions de CI et scripts tiers chargés par le navigateur s'épinglent par empreinte.

</aside>
