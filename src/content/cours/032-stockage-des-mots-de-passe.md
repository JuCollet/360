---
numero: 32
titre: "Stockage des mots de passe"
objectif: "Savoir pourquoi on hache avec bcrypt ou argon2, ce qu'est un sel et pourquoi SHA-256 ne suffit pas."
partie: "III"
---

Les bases de données finissent par fuiter : une sauvegarde mal protégée, une injection SQL comme au chapitre 27, un accès d'administration compromis, un export oublié sur un espace de stockage public. La question n'est pas de savoir si la table des utilisateurs sera un jour copiée, mais ce que l'attaquant pourra en faire ce jour-là. L'objectif du stockage des mots de passe est que, même avec une copie complète de la base, les mots de passe restent inutilisables, ou au moins très coûteux à retrouver. L'enjeu dépasse l'application elle-même : la plupart des gens réutilisent leurs mots de passe, et un mot de passe retrouvé chez un petit site ouvre souvent une messagerie ou un compte bancaire.

## Pourquoi ni le clair ni le chiffrement

Stocker les mots de passe **en clair** livre tout à la première fuite, et les expose aussi aux administrateurs, aux journaux et aux sauvegardes. Les **chiffrer** paraît plus sûr, mais le chiffrement est réversible par définition : la clé de déchiffrement doit se trouver quelque part sur le serveur pour que l'application puisse s'en servir, et un attaquant qui a compromis le serveur au point de lire la base a de bonnes chances de trouver aussi la clé. Un site capable de renvoyer à un utilisateur son mot de passe oublié par courriel révèle, par ce seul fait, qu'il le stocke de manière réversible.

Or le serveur n'a jamais besoin de connaître le mot de passe : il lui suffit de **vérifier** qu'une saisie est correcte. C'est exactement ce que permet une **fonction de hachage**, à sens unique : à l'inscription, on calcule l'empreinte du mot de passe et on ne stocke qu'elle ; à la connexion, on calcule l'empreinte de la saisie avec les mêmes paramètres et on compare. On ne peut pas remonter de l'empreinte au mot de passe ; la seule attaque possible consiste à essayer des candidats, un par un, et à comparer leurs empreintes.

## Le sel

Une fonction de hachage est déterministe : un même mot de passe donne toujours la même empreinte. Sans autre précaution, cela pose deux problèmes. D'abord, deux utilisateurs qui ont le même mot de passe ont la même empreinte, et en casser une casse l'autre ; dans une grande base, les empreintes les plus fréquentes désignent immédiatement les mots de passe les plus courants. Ensuite, l'attaquant peut **précalculer** les empreintes de millions de mots de passe probables une fois pour toutes, puis les retrouver instantanément dans n'importe quelle base volée. Les **tables arc-en-ciel** sont une forme compacte de ces dictionnaires précalculés.

Le **sel** résout les deux problèmes. C'est une valeur aléatoire, d'au moins seize octets, générée pour chaque utilisateur au moment où il définit son mot de passe, ajoutée avant le hachage et stockée à côté de l'empreinte. Deux mots de passe identiques produisent désormais des empreintes différentes, et un précalcul n'a plus de sens, puisqu'il faudrait le refaire pour chaque sel. Le sel **n'est pas secret** : son rôle n'est pas de cacher quoi que ce soit, mais d'obliger l'attaquant à attaquer chaque compte séparément, en recommençant tout le travail à chaque fois.

## Pourquoi SHA-256 ne suffit pas

SHA-256 est une excellente fonction de hachage pour ce pour quoi elle a été conçue : vérifier l'intégrité de données, comme on le verra au chapitre 33. Elle est conçue pour être **rapide**, et c'est précisément ce qui la disqualifie ici. Une carte graphique grand public calcule plusieurs milliards d'empreintes SHA-256 par seconde. Les mots de passe humains, eux, sont tirés d'un espace minuscule : des mots du dictionnaire, des prénoms, des dates, avec quelques substitutions prévisibles. Un dictionnaire de quelques milliards de candidats, enrichi de règles de transformation, retrouve en quelques minutes la majorité des mots de passe d'une base, même salée, puisque le sel n'empêche pas d'attaquer chaque compte, il oblige seulement à le faire un par un.

Il faut donc une fonction **volontairement lente**, dont le coût est **réglable**. Le principe est un déséquilibre favorable : le serveur ne calcule qu'une empreinte par connexion, et une centaine de millisecondes passe inaperçue pour l'utilisateur ; l'attaquant doit en calculer des milliards, et chaque milliseconde est multipliée d'autant. Passer de quelques nanosecondes à cent millisecondes par empreinte transforme quelques minutes d'attaque en plusieurs siècles pour un mot de passe correct.

## Les fonctions dédiées

- **bcrypt** : la référence historique, encore très répandue. Un **facteur de coût** fixe le nombre d'itérations, et chaque incrément double le temps de calcul. Sa limite principale est qu'il ne prend en compte que les **72 premiers octets** du mot de passe.
- **scrypt** : ajoute un **coût en mémoire**. Les cartes graphiques et les circuits spécialisés disposent de beaucoup d'unités de calcul, mais de peu de mémoire rapide par unité : exiger plusieurs dizaines de mégaoctets par calcul réduit fortement leur avantage.
- **Argon2id** : vainqueur d'une compétition internationale dédiée au hachage de mots de passe, il règle séparément le temps, la mémoire et le parallélisme. C'est la recommandation actuelle de l'OWASP.
- **PBKDF2** : plus ancien, sans coût en mémoire, il reste utilisé dans les contextes qui exigent des algorithmes certifiés, avec un nombre d'itérations très élevé, de l'ordre de plusieurs centaines de milliers.

Ces fonctions gèrent elles-mêmes le sel et produisent une chaîne **autodescriptive**, qui contient tout le nécessaire à la vérification :

```javascript
$argon2id$v=19$m=19456,t=2,p=1$c2VsYWxlYXRvaXJl$ZW1wcmVpbnRlLWRlLXRyZW50ZS1kZXV4
 algorithme  version  mémoire en Kio, itérations, parallélisme  sel  empreinte

$2b$12$R9h/cIPz0gi.URNNX3kh2OPST9/PgBkqquzi.Ss7KIUgO2t0jWMUW
 bcrypt, facteur de coût 12, puis sel et empreinte
```

Côté code, l'usage se réduit à deux appels, `hash` et `verify`, fournis par une bibliothèque éprouvée. La comparaison finale doit se faire en **temps constant**, ce que ces bibliothèques garantissent, pour qu'on ne puisse pas déduire d'information de la durée de la vérification.

## Calibrer et faire évoluer le coût

On choisit les paramètres pour qu'une vérification prenne de l'ordre de cent à quelques centaines de millisecondes sur le matériel de production, en tenant compte du nombre de connexions simultanées : un coût en mémoire élevé, multiplié par cent connexions parallèles, peut saturer un serveur. Les valeurs minimales recommandées évoluent avec le matériel, et doivent être revues régulièrement.

Comme les paramètres sont stockés dans chaque empreinte, on peut les **augmenter progressivement** sans connaître les mots de passe. À chaque connexion réussie, le serveur dispose brièvement du mot de passe en clair : après la vérification, s'il constate que l'empreinte a été calculée avec des paramètres inférieurs à la cible, il recalcule une empreinte avec les nouveaux paramètres et la remplace. Les comptes actifs migrent ainsi naturellement.

Pour une base héritée qui contient de vieilles empreintes rapides, MD5 ou SHA-1 par exemple, attendre la connexion de chaque utilisateur laisse les comptes inactifs vulnérables. On peut alors **envelopper** les anciennes empreintes : calculer immédiatement `argon2id(ancienne_empreinte)` pour tous les comptes, en notant le schéma utilisé, puis, à la connexion suivante, vérifier avec ce schéma composé et remplacer par une empreinte Argon2id directe du mot de passe. Plus aucune empreinte rapide ne reste en base, même pour les comptes dormants.

## Le poivre

Un **poivre** est un secret global, identique pour tous les comptes, combiné au mot de passe avant hachage ou, plus proprement, utilisé comme clé d'un HMAC appliqué au résultat. Contrairement au sel, il est **secret** et conservé **hors** de la base, dans un gestionnaire de secrets ou un module matériel, comme on le verra au chapitre 34. Si seule la base fuite, par une injection SQL ou une sauvegarde volée, les empreintes sont inexploitables sans lui. C'est une défense en profondeur facultative, avec un coût : si le poivre est perdu, tous les mots de passe le sont, et sa rotation impose de conserver l'ancien jusqu'à ce que tous les comptes aient été recalculés.

## Pièges d'implémentation

Quelques erreurs reviennent dans les implémentations réelles. La limite de 72 octets de bcrypt surprend : deux mots de passe très longs qui partagent leurs 72 premiers octets sont équivalents. La tentation est alors de pré-hacher le mot de passe avec SHA-256 avant bcrypt, mais si l'empreinte binaire contient un octet nul, certaines implémentations tronquent l'entrée à cet endroit ; on encode donc le pré-hachage en Base64, ou l'on choisit Argon2id, qui n'a pas cette limite. À l'inverse, accepter des mots de passe de plusieurs mégaoctets avec une fonction lente ouvre un **déni de service** : on fixe une longueur maximale raisonnable, de l'ordre de quelques centaines de caractères.

Le parcours de connexion lui-même peut trahir des informations. Si le serveur répond plus vite quand l'utilisateur n'existe pas, parce qu'il n'a rien à hacher, un attaquant peut **énumérer** les comptes existants ; on calcule alors une empreinte factice dans ce cas, et l'on renvoie le même message d'erreur dans les deux situations. Enfin, les mots de passe ne doivent jamais apparaître dans les journaux, y compris dans les traces d'une requête en erreur.

## La réinitialisation du mot de passe

Le parcours de « mot de passe oublié » est souvent plus faible que le stockage lui-même. Le lien envoyé par courriel contient un jeton qui équivaut temporairement au mot de passe : il doit être long et aléatoire, à usage unique, valable peu de temps, et stocké en base sous forme d'**empreinte**, pour qu'une fuite de la table ne donne pas des liens utilisables. Le lien doit être construit à partir d'un nom d'hôte configuré, et non de l'en-tête `Host` de la requête, qu'un attaquant peut modifier pour recevoir le jeton. Après la réinitialisation, on ferme les connexions existantes et l'on prévient l'utilisateur.

## Ce qui compte autour du stockage

Le hachage protège les mots de passe après une fuite ; d'autres mesures protègent les comptes au quotidien :

- **limiter les tentatives** par compte et par adresse IP, et surveiller le **bourrage d'identifiants** (credential stuffing), qui rejoue des couples identifiant et mot de passe issus d'autres fuites ;
- **refuser les mots de passe déjà compromis**. Le service Have I Been Pwned permet de le vérifier sans divulguer le mot de passe : on envoie les cinq premiers caractères de son empreinte SHA-1 et l'on reçoit toutes les empreintes qui commencent ainsi, la comparaison se faisant localement ;
- **privilégier la longueur** plutôt que des règles de composition. Les recommandations du NIST demandent une longueur minimale, l'acceptation des phrases de passe et des gestionnaires de mots de passe, et l'abandon des changements forcés périodiques, qui produisent des variantes prévisibles ;
- **proposer la double authentification**, et de plus en plus les **passkeys**, fondées sur WebAuthn : le serveur ne stocke plus qu'une clé publique, il n'y a plus de secret partagé à voler, et la signature est liée au domaine, ce qui neutralise l'hameçonnage.

<aside class="retenir">

On ne stocke ni ne chiffre les mots de passe : on les hache, car le serveur n'a besoin que de vérifier. Le sel, aléatoire et unique par utilisateur, empêche les tables précalculées et les empreintes identiques ; il n'est pas secret. SHA-256 est trop rapide ; on utilise une fonction lente et réglable, Argon2id de préférence, ou bcrypt, scrypt, PBKDF2, dont on augmente le coût au fil des connexions. Le poivre, secret et hors base, est une défense supplémentaire. Le parcours de réinitialisation, la limitation des tentatives, le refus des mots de passe fuités et la double authentification complètent le dispositif.

</aside>
