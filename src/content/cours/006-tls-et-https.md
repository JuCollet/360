---
numero: 6
titre: "TLS et HTTPS"
objectif: "Expliquer le handshake TLS, les certificats, la chaîne de confiance et le certificate pinning."
partie: "I"
---

## Les trois promesses de TLS

Sans protection, tout ce qui circule entre un navigateur et un serveur peut être lu et modifié par n'importe quel intermédiaire : le Wi-Fi public d'une gare, un fournisseur d'accès, un routeur compromis, un logiciel malveillant sur le réseau local. **TLS** (Transport Layer Security) s'intercale entre TCP et HTTP pour apporter trois garanties :

- la **confidentialité** : les données sont chiffrées, un intermédiaire ne voit passer que du bruit. Elle empêche l'écoute d'un mot de passe ou d'un cookie de session sur un réseau public ;
- l'**intégrité** : toute modification en route est détectée et la connexion est interrompue. Elle empêche par exemple l'injection de publicités ou de scripts dans une page par un intermédiaire ;
- l'**authentification** : le client obtient la preuve qu'il parle bien au vrai serveur, et pas à un imposteur qui se serait glissé entre les deux. Elle empêche l'attaque de l'homme du milieu.

**HTTPS**, c'est simplement HTTP transporté dans une connexion TLS, sur le port 443. Le nom **SSL**, encore souvent employé (« certificat SSL »), désigne l'ancêtre de TLS, abandonné depuis longtemps pour ses failles. Les versions encore acceptées aujourd'hui sont TLS 1.2 et TLS 1.3.

Le chiffrement ne cache pas tout : un observateur voit toujours les adresses IP, la quantité de données échangées et, en général, le nom du site visité (on verra pourquoi avec l'extension SNI). Il ne voit en revanche ni le chemin de l'URL, ni les en-têtes, ni le contenu.

## Deux familles de chiffrement

TLS combine deux types de cryptographie, chacune pour ce qu'elle fait de mieux.

Le **chiffrement symétrique** utilise une seule clé partagée pour chiffrer et déchiffrer. Des algorithmes comme AES-GCM ou ChaCha20-Poly1305 sont très rapides, souvent accélérés par le processeur, et assurent à la fois la confidentialité et l'intégrité de chaque message. Ils sont parfaits pour les données de la conversation. Mais ils posent une question délicate : comment deux machines qui ne se sont jamais rencontrées peuvent-elles se mettre d'accord sur une clé secrète, alors que tout ce qu'elles s'envoient peut être lu ?

La **cryptographie asymétrique** utilise une paire de clés liées mathématiquement : une **clé publique**, que tout le monde peut connaître, et une **clé privée**, que seul son propriétaire garde. Ce qui est signé avec la clé privée peut être vérifié par n'importe qui avec la clé publique, et personne ne peut produire une signature valide sans la clé privée. C'est bien plus lent que le symétrique, mais c'est idéal pour prouver une identité et pour établir un secret commun.

TLS utilise donc l'asymétrique au début de la connexion, pour authentifier le serveur et convenir d'une clé, puis le symétrique pour tout le reste. C'est le même principe qu'une lettre recommandée qui sert à échanger un code, après quoi on se parle librement avec ce code.

## Le handshake TLS 1.3

Une fois la connexion TCP établie, le handshake TLS 1.3 se déroule en **un seul aller-retour** :

1. **ClientHello** : le client annonce les algorithmes qu'il sait utiliser, le nom du site visé grâce à l'extension **SNI** (Server Name Indication), et envoie déjà sa part d'un échange de clés. Le SNI permet à un même serveur, avec une seule adresse IP, d'héberger des centaines de domaines et de présenter le bon certificat pour chacun. Il circule en clair, ce qui explique qu'un observateur connaisse le nom du site.
2. **ServerHello** : le serveur choisit les algorithmes, envoie sa propre part de l'échange de clés, puis, déjà chiffrés, son **certificat** et une signature calculée avec sa clé privée sur l'ensemble de l'échange. Cette signature prouve qu'il possède bien la clé privée associée au certificat.
3. Le client vérifie le certificat et la signature. À partir des deux parts échangées, client et serveur calculent chacun de leur côté **la même clé secrète**, sans qu'elle ait jamais circulé sur le réseau : c'est le principe de l'échange **Diffie-Hellman**. Chacun combine sa propre valeur secrète avec la valeur publique de l'autre, et les mathématiques garantissent que les deux résultats coïncident, alors qu'un observateur qui n'a vu que les valeurs publiques ne peut pas le reconstituer.
4. Le client envoie un message de fin, et la première requête HTTP part immédiatement derrière, chiffrée.

Comme une nouvelle paire de valeurs Diffie-Hellman est tirée à chaque connexion, TLS 1.3 offre la **confidentialité persistante** (forward secrecy) : même si la clé privée du serveur est volée un jour, un attaquant qui aurait enregistré d'anciens échanges ne pourra pas les déchiffrer, car la clé privée ne sert qu'à signer, jamais à transporter le secret.

TLS 1.2 demandait deux allers-retours. TLS 1.3 n'en demande qu'un, et permet même, pour un serveur déjà visité, d'envoyer des données dès le premier message grâce à une clé mémorisée : le mode **0-RTT**. Il a un revers : ces premières données peuvent être rejouées par un attaquant, donc on ne l'autorise que pour des requêtes sans effet, comme un GET.

## Le certificat et la chaîne de confiance

Un **certificat** est une carte d'identité numérique au format X.509. Il contient le ou les noms de domaine couverts, la clé publique du serveur, une période de validité, et surtout la **signature d'une autorité de certification** (CA) qui atteste que cette clé appartient bien à ce domaine. Un même certificat peut couvrir plusieurs noms, ou tous les sous-domaines d'un niveau grâce à un nom générique comme `*.exemple.be`.

Mais pourquoi faire confiance à cette autorité ? Parce qu'elle-même est garantie par une autre, jusqu'à une **autorité racine** :

```javascript
Certificat racine          (préinstallé dans le système ou le navigateur)
  └ Certificat intermédiaire   (signé par la racine)
      └ Certificat du site      (signé par l'intermédiaire)
```

Le système d'exploitation et le navigateur embarquent un magasin de quelques dizaines à centaines d'autorités racines de confiance. Les racines, très précieuses, sont gardées hors ligne ; ce sont les intermédiaires qui signent au quotidien. Le client remonte la chaîne : le certificat du site est signé par un intermédiaire, lui-même signé par une racine connue. Il vérifie que chaque signature est valide, que le nom demandé figure dans le certificat, que la date est dans la période de validité, et que le certificat n'a pas été révoqué. Si tout est correct, la connexion est acceptée. Sinon, le navigateur affiche l'écran d'avertissement bien connu.

Une erreur fréquente côté serveur consiste à oublier d'envoyer le certificat intermédiaire. Certains navigateurs s'en sortent en le retrouvant eux-mêmes, d'autres clients (applications mobiles, outils en ligne de commande, bibliothèques HTTP d'un backend) échouent. Le résultat est un site qui « marche sur mon poste » et casse ailleurs.

Depuis l'arrivée de **Let's Encrypt**, les certificats sont gratuits et automatisés grâce au protocole **ACME**. Le serveur prouve qu'il contrôle le domaine, en publiant un fichier à une adresse convenue ou un enregistrement DNS TXT, puis obtient et renouvelle son certificat sans intervention humaine. La validité courte de ces certificats, quelques semaines à quelques mois, limite les dégâts en cas de vol de clé et oblige à automatiser le renouvellement, ce qui évite l'oubli classique du certificat expiré. Tous les certificats émis sont par ailleurs publiés dans des journaux publics, les **Certificate Transparency logs**, où un propriétaire peut repérer un certificat émis à son insu.

## HSTS et contenu mixte

Même avec HTTPS, une première visite tapée sans `https://` commence en HTTP, puis est redirigée. Cette première requête en clair laisse une fenêtre à un attaquant placé sur le réseau pour intercepter l'utilisateur et le maintenir en HTTP. L'en-tête **HSTS** (`Strict-Transport-Security: max-age=31536000`) demande au navigateur de n'utiliser que HTTPS pour ce domaine pendant la durée indiquée, et d'interdire à l'utilisateur de passer outre une erreur de certificat. Les domaines les plus sensibles peuvent même être inscrits dans une liste préchargée dans les navigateurs, ce qui protège dès la toute première visite.

À l'inverse, une page HTTPS qui charge une ressource en HTTP crée du **contenu mixte**. Un seul script non chiffré suffirait à un attaquant pour prendre le contrôle de toute la page, puisqu'il peut le remplacer en route. Les navigateurs bloquent donc les scripts, feuilles de style et requêtes concernés, et tentent de faire passer en HTTPS les images et médias.

## Le certificate pinning

Le **pinning** consiste, pour une application, à ne faire confiance qu'à un certificat ou à une clé publique précise, plutôt qu'à n'importe quelle autorité reconnue par le système. Il protège contre une autorité compromise qui émettrait un faux certificat, ou contre un certificat racine frauduleux installé sur l'appareil, par exemple par un logiciel espion ou un proxy d'inspection.

Sur le web, le pinning a été abandonné. Le mécanisme prévu, un en-tête qui fixait les clés autorisées, était trop dangereux : une erreur de configuration ou une clé perdue pouvait rendre un site inaccessible à ses visiteurs pendant des mois, sans aucun moyen de corriger. La transparence des certificats a pris le relais pour détecter les émissions frauduleuses.

Le pinning reste utilisé dans certaines **applications mobiles** sensibles, comme les applications bancaires ou de paiement, où l'éditeur contrôle à la fois le client et le serveur. Avec un revers important : à chaque changement de certificat ou de clé, il faut avoir publié une mise à jour de l'application avant l'échéance. Sinon, toutes les installations qui ne sont pas à jour cessent de fonctionner d'un coup. On épingle donc plutôt la clé publique que le certificat, et on prévoit toujours une clé de secours.

## En pratique : diagnostiquer TLS

Pour inspecter le certificat et la chaîne qu'envoie réellement un serveur :

```javascript
openssl s_client -connect exemple.be:443 -servername exemple.be
curl -vI https://exemple.be
```

La première commande affiche la chaîne complète et le résultat de la vérification ; l'option `-servername` envoie le SNI, sans lequel le serveur pourrait présenter un autre certificat. La seconde montre la version de TLS négociée, l'algorithme choisi et les dates du certificat. Dans le navigateur, un clic sur le cadenas montre le certificat, l'autorité émettrice et la date d'expiration. Dans l'onglet Network des outils de développement, la ligne *SSL* du détail « Timing » montre le temps passé dans le handshake.

<aside class="retenir">

TLS garantit confidentialité, intégrité et authentification. Il utilise la cryptographie asymétrique pour authentifier le serveur et établir une clé commune par Diffie-Hellman, sans que la clé circule, puis le chiffrement symétrique pour les données. Le certificat est validé en remontant une chaîne de signatures jusqu'à une racine de confiance, et le navigateur vérifie aussi le nom et la date. HSTS impose HTTPS ; le pinning, abandonné sur le web, subsiste dans certaines applications mobiles.

</aside>
