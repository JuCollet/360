---
number: 33
title: "Cryptographie pratique"
goal: "Symétrique, asymétrique, signatures, hachage : qui sert à quoi dans la vraie vie."
part: "III"
---

La cryptographie a la réputation d'être réservée aux mathématiciens. En pratique, un développeur n'a ni à comprendre les courbes elliptiques ni à implémenter AES : il doit savoir **quel outil répond à quel besoin**, reconnaître les combinaisons dangereuses et laisser l'implémentation à des bibliothèques éprouvées. La plupart des failles cryptographiques réelles ne viennent pas d'algorithmes cassés, mais de mauvais usages : le mauvais outil pour le besoin, un paramètre mal choisi, une vérification oubliée. Ce chapitre passe en revue les briques de base, puis montre comment elles s'assemblent.

## Les propriétés recherchées

Chaque outil cryptographique garantit une ou plusieurs propriétés, et c'est en partant du besoin qu'on choisit l'outil :

- la **confidentialité** : seul le destinataire prévu peut lire le message ;
- l'**intégrité** : toute modification, même d'un seul bit, est détectée ;
- l'**authenticité** : on sait qui a produit le message ;
- la **non-répudiation** : l'auteur ne peut pas nier l'avoir produit, et un tiers peut le vérifier.

Une erreur fréquente consiste à croire qu'un message chiffré est forcément intègre, ou qu'un message signé est confidentiel. Ce sont des propriétés distinctes, assurées par des mécanismes distincts.

## Encodage n'est pas chiffrement

Avant d'aborder les outils, une confusion à écarter. Base64, l'hexadécimal ou l'encodage d'URL sont des **encodages** : ils changent la représentation des données pour les faire passer dans un canal qui n'accepte que du texte, et n'importe qui peut les inverser sans clé. Un mot de passe « protégé » en Base64 dans un fichier de configuration, ou la charge d'un JWT, sont lisibles par quiconque y accède. Le chiffrement, lui, exige une clé pour revenir au message.

## L'aléatoire

Presque tous les mécanismes reposent sur des valeurs **imprévisibles** : clés, sels, nonces, jetons, identifiants de connexion. Elles doivent venir d'un générateur cryptographiquement sûr, alimenté par l'entropie du système d'exploitation. `Math.random()` en JavaScript, ou `java.util.Random`, sont conçus pour la simulation : leur sortie peut être prédite après en avoir observé quelques valeurs. On utilise `crypto.getRandomValues()` ou `crypto.randomUUID()` dans le navigateur et Node.js, `SecureRandom` en Java. Un jeton de réinitialisation généré avec un générateur prévisible est une faille, même si tout le reste est parfait.

## Le hachage

Une fonction de **hachage cryptographique**, comme SHA-256, SHA-3 ou BLAKE3, transforme une entrée de taille quelconque en une **empreinte** de taille fixe. Elle est à sens unique, et il est impossible en pratique de trouver deux entrées qui produisent la même empreinte. Elle n'utilise **aucune clé**.

Ses usages sont partout : vérifier l'intégrité d'un fichier téléchargé, identifier un contenu par son empreinte (les commits Git, les champs d'intégrité du `package-lock.json`, l'attribut `integrity` d'une balise `<script>`, les noms de fichiers avec empreinte produits par un bundler pour le cache), et servir de base aux signatures. MD5 et SHA-1 sont **cassés** : on sait fabriquer des collisions, et ils ne doivent plus servir à des fins de sécurité.

Seul, le hachage ne prouve pas l'**authenticité**. Si un site publie un fichier avec son empreinte SHA-256 sur la même page, un attaquant capable de remplacer le fichier peut aussi remplacer l'empreinte. Il faut une clé quelque part. Pour les mots de passe, le chapitre 32 a montré qu'il faut en outre une fonction volontairement lente.

## Le HMAC

Un **HMAC** combine une fonction de hachage et une **clé secrète partagée**. Seul celui qui connaît la clé peut produire ou vérifier le code d'authentification : le HMAC garantit donc l'intégrité et l'authenticité entre deux parties qui partagent un secret. On l'utilise pour signer les **webhooks** (le fournisseur calcule un HMAC du corps avec un secret convenu, le destinataire le recalcule et compare), pour les JWT en `HS256`, pour les cookies signés ou les liens de téléchargement temporaires.

Deux détails comptent. La comparaison doit se faire en **temps constant**, avec une fonction prévue pour, car une comparaison qui s'arrête au premier octet différent laisse deviner le bon code octet par octet en mesurant les temps de réponse. Et l'on n'invente pas son propre HMAC en concaténant le secret et le message avant un SHA-256 : cette construction naïve est vulnérable à l'extension de longueur, que la construction HMAC normalisée évite.

Le HMAC n'apporte pas la non-répudiation : les deux parties connaissent la même clé, donc chacune aurait pu produire le code.

## Le chiffrement symétrique

Dans le chiffrement **symétrique**, une seule clé chiffre et déchiffre. Il est très rapide, souvent accéléré par le processeur, et sert à chiffrer des volumes importants : trafic réseau, disques, champs sensibles en base, sauvegardes. La référence est **AES**, avec une clé de 128 ou 256 bits, et **ChaCha20**, plus rapide sur les processeurs sans accélération AES, comme ceux de nombreux téléphones.

L'algorithme seul ne suffit pas : il faut un **mode** qui dit comment chiffrer un message plus long qu'un bloc. Les modes modernes sont **authentifiés**, on parle d'**AEAD** : **AES-GCM** et **ChaCha20-Poly1305** chiffrent et produisent en même temps une étiquette d'authentification. Au déchiffrement, toute modification du message chiffré est détectée et le déchiffrement échoue. Sans authentification, un attaquant peut modifier le texte chiffré de façon à changer le texte clair de manière prévisible, par exemple inverser un bit qui transforme un montant, sans connaître la clé.

Deux pièges classiques. Le mode **ECB** chiffre chaque bloc indépendamment : deux blocs identiques donnent le même chiffré, et les motifs du message restent visibles. Il ne doit jamais être utilisé. En GCM, le **nonce**, une valeur de douze octets fournie à chaque chiffrement, ne doit **jamais être réutilisé** avec la même clé : une seule réutilisation permet de retrouver des informations sur les deux messages et de forger des messages valides. On le génère aléatoirement ou par compteur, et l'on change de clé avant d'approcher les limites d'usage.

```javascript
const cle = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
const iv = crypto.getRandomValues(new Uint8Array(12));          // nonce unique par message
const chiffre = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, cle, donnees);
// on stocke iv + chiffre ; decrypt échoue si un seul octet a été modifié
```

Le problème du symétrique est la **distribution des clés** : pour communiquer, les deux parties doivent partager la même clé, sans pouvoir l'envoyer en clair sur le réseau qu'elles cherchent justement à protéger.

## Le chiffrement asymétrique et l'échange de clés

La cryptographie **asymétrique** utilise une **paire de clés** liées mathématiquement : une clé **publique**, que l'on peut diffuser à tous, et une clé **privée**, gardée secrète. Ce qui est chiffré avec la clé publique ne peut être déchiffré qu'avec la clé privée. Les familles principales sont RSA et les courbes elliptiques (X25519, P-256).

L'asymétrique est lent et limité en taille de message. On ne s'en sert donc pas pour chiffrer des données volumineuses, mais pour **convenir d'une clé symétrique**. L'**échange de clés Diffie-Hellman**, aujourd'hui sur courbe elliptique (ECDHE), permet à deux parties qui ne se sont jamais rencontrées de calculer une même clé secrète en n'échangeant que des valeurs publiques : un observateur qui voit passer tout l'échange ne peut pas en déduire la clé. On chiffre ensuite les données en symétrique avec cette clé. C'est le **chiffrement hybride**, utilisé par TLS, SSH, PGP et les messageries chiffrées de bout en bout.

## La signature numérique

La **signature** inverse le rôle des clés : on signe avec la **clé privée**, et n'importe qui vérifie avec la **clé publique**. Concrètement, on signe l'empreinte du message. Une signature valide prouve que le message n'a pas été modifié et qu'il a été produit par le détenteur de la clé privée. Comme personne d'autre ne détient cette clé, elle apporte aussi la non-répudiation, sans aucun secret partagé entre les parties. Les algorithmes courants sont RSA-PSS, ECDSA et Ed25519.

Les usages sont nombreux : JWT en `RS256` ou `ES256` vérifiés par plusieurs services sans qu'aucun puisse en émettre (chapitre 30), signature de code et de paquets (chapitre 35), commits Git signés, mises à jour logicielles, certificats. La différence avec le HMAC tient en une phrase : le HMAC suppose un secret partagé entre deux parties qui se font confiance, la signature permet à un nombre illimité de vérificateurs de contrôler l'origine sans pouvoir la contrefaire.

## Les certificats et la confiance

Une signature prouve que le message vient du détenteur d'une clé privée. Reste à savoir **à qui appartient la clé publique**. Si un attaquant peut substituer sa propre clé publique à celle d'un site, il peut tout déchiffrer et tout signer à sa place. Un **certificat** X.509 répond à cette question : il lie une clé publique à une identité, par exemple un nom de domaine, et il est signé par une **autorité de certification**. Le navigateur et le système d'exploitation font confiance à un petit ensemble d'autorités racines ; ils vérifient la chaîne qui va du certificat du site à l'une de ces racines, en passant par des autorités intermédiaires, ainsi que les dates de validité et le nom. Cet ensemble d'autorités, de règles et de certificats forme la **PKI**. La transparence des certificats complète le dispositif : chaque certificat émis est inscrit dans des journaux publics, ce qui permet de repérer un certificat émis à tort pour un domaine.

## Assembler les briques : HTTPS

Une connexion **TLS**, détaillée au chapitre 6, assemble toutes ces briques. Le serveur présente son certificat, que le client vérifie grâce à la PKI ; il signe une partie de l'échange avec sa clé privée, ce qui prouve qu'il détient bien la clé du certificat. Les deux parties réalisent un échange de clés ECDHE, d'où elles dérivent des clés symétriques. Le trafic est ensuite chiffré en AES-GCM ou ChaCha20-Poly1305, qui apportent confidentialité et intégrité. Parce que l'échange de clés est **éphémère**, avec de nouvelles valeurs à chaque connexion, le vol ultérieur de la clé privée du serveur ne permet pas de déchiffrer les échanges passés : c'est la **confidentialité persistante**.

## Chiffrer des données au repos

Pour chiffrer des données stockées, champs sensibles, fichiers ou sauvegardes, la question centrale n'est plus l'algorithme mais la **clé** : où elle vit et qui peut s'en servir. Le schéma courant est le **chiffrement d'enveloppe** : chaque donnée est chiffrée avec une clé de données, elle-même chiffrée par une clé maîtresse conservée dans un service de gestion de clés (KMS) ou un module matériel (HSM), qui ne la laisse jamais sortir. Faire tourner la clé maîtresse ne demande alors que de rechiffrer les clés de données, pas les données. Le chapitre 34 revient sur la gestion de ces secrets.

## La règle d'or

On n'invente ni algorithme ni protocole, et l'on évite d'assembler soi-même des primitives de bas niveau, même éprouvées : le choix des modes, des nonces, des paramètres et de l'ordre des opérations est l'endroit où les failles se créent. On utilise des bibliothèques de haut niveau aux paramètres sûrs par défaut, comme libsodium, Tink, l'API Web Crypto ou les bibliothèques standard des langages, et des protocoles normalisés comme TLS ou les JWT plutôt que des formats maison. Enfin, on garde de l'**agilité** : pouvoir changer d'algorithme sans tout réécrire. Les algorithmes asymétriques actuels seraient menacés par un ordinateur quantique suffisamment puissant, et des algorithmes post-quantiques, comme ML-KEM pour l'échange de clés, commencent déjà à être déployés dans TLS, en combinaison avec les algorithmes classiques.

<aside class="key-takeaways">

Le hachage vérifie l'intégrité sans clé, et ne prouve pas l'origine ; le HMAC y ajoute l'authenticité grâce à un secret partagé. Le symétrique (AES-GCM, ChaCha20-Poly1305) chiffre vite et, en mode authentifié, détecte toute modification, à condition de ne jamais réutiliser un nonce ; il pose la question du partage de clé. L'asymétrique résout ce partage par l'échange de clés et sert surtout à convenir d'une clé ou à signer. La signature, faite avec la clé privée et vérifiée avec la publique, prouve l'origine sans secret partagé, et le certificat lie la clé publique à une identité. TLS assemble toutes ces briques. Les valeurs aléatoires viennent d'un générateur cryptographique, et l'on s'en remet à des bibliothèques de haut niveau.

</aside>
