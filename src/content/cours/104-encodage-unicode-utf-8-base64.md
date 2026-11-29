---
numero: 104
titre: "Encodage : Unicode, UTF-8, base64"
objectif: "Comprendre les octets derrière le texte et déjouer les pièges des caractères invisibles."
partie: "XII"
---

Pour un ordinateur, le texte n'existe pas : il n'y a que des octets. Un fichier, une colonne de base de données, le corps d'une requête HTTP ou une chaîne en mémoire ne deviennent du texte que lorsqu'on sait comment interpréter leurs octets. Cette règle d'interprétation est un **encodage**. Tant que tous les maillons d'une chaîne de traitement s'accordent sur le même, tout fonctionne et personne n'y pense. Le jour où deux maillons divergent, des « Ã© » apparaissent à la place des « é », une comparaison échoue sans raison visible, une chaîne dépasse la longueur d'une colonne qu'elle semblait respecter. Ce chapitre reprend la façon dont on passe des caractères aux octets avec Unicode et UTF-8, la particularité des chaînes JavaScript, les caractères invisibles, puis base64 et l'encodage des URL, deux encodages qui servent à transporter des données plutôt qu'à représenter du texte.

## Des octets, pas du texte

Un octet vaut de 0 à 255. Pour écrire du texte, il faut une table qui associe chaque caractère à un ou plusieurs octets, et la même table pour relire. Un fichier ne contient en général aucune indication de l'encodage utilisé pour l'écrire : cette information voyage à côté, dans un en-tête HTTP, une déclaration dans le document, une option de connexion à la base, ou une convention implicite. Toute la difficulté vient de là. Deux mots résument la mécanique : **encoder**, c'est transformer des caractères en octets ; **décoder**, c'est l'opération inverse. Une chaîne en mémoire est du texte ; dès qu'elle sort du programme, vers un fichier, le réseau ou une base, elle devient une suite d'octets, et l'encodage doit être choisi explicitement à cet endroit.

## ASCII et les pages de code

**ASCII** a fixé dans les années 1960 une table de 128 caractères, codés de 0 à 127 sur sept bits : lettres latines sans accent, chiffres, ponctuation et caractères de contrôle comme le retour chariot et le saut de ligne. Le huitième bit restait libre, et chaque région l'a utilisé à sa façon. Les **pages de code** comme Latin-1 (ISO 8859-1) ou Windows-1252 ajoutaient les lettres accentuées d'Europe occidentale entre 128 et 255, d'autres pages servaient le cyrillique, le grec ou l'hébreu. Le même octet 0xE9 vaut « é » en Latin-1 et « щ » dans une page cyrillique. Un document ne pouvait pas mélanger plusieurs alphabets, et un fichier lu avec la mauvaise page de code devenait illisible. C'est l'héritage qu'Unicode est venu remplacer, mais qu'on rencontre encore dans les vieux systèmes, les exports de tableurs et certains formats d'échange.

## Unicode : un numéro par caractère

**Unicode** sépare deux questions que les pages de code confondaient. La première est l'identité d'un caractère : Unicode attribue à chacun un numéro unique, le **point de code**, noté U+ suivi de chiffres hexadécimaux. « A » est U+0041, « é » est U+00E9, « € » est U+20AC, et l'espace des points de code va jusqu'à U+10FFFF, soit plus d'un million de positions, dont environ 150 000 sont attribuées aux écritures du monde, aux symboles et aux émojis. La seconde question est la représentation en octets, confiée à des formats de transformation : UTF-8, UTF-16 et UTF-32. Unicode est donc un catalogue, et UTF-8 une façon de l'écrire.

Les 65 536 premiers points de code forment le **plan multilingue de base**, qui contient la quasi-totalité des écritures courantes. Les points de code au-delà de U+FFFF, dans les plans supplémentaires, regroupent notamment les émojis, des idéogrammes rares et des symboles mathématiques. Cette frontière compte, parce qu'elle explique la plupart des surprises de JavaScript et de Java.

## UTF-8

**UTF-8** encode chaque point de code sur un à quatre octets, selon sa valeur. Les 128 caractères d'ASCII gardent exactement leur octet d'origine, ce qui rend tout texte ASCII valide en UTF-8 sans conversion. Les caractères accentués latins, le grec, le cyrillique, l'arabe et l'hébreu prennent deux octets, la plupart des écritures asiatiques trois, et les plans supplémentaires quatre.

```javascript
Point de code        Octets  Forme binaire
U+0000 à U+007F      1       0xxxxxxx
U+0080 à U+07FF      2       110xxxxx 10xxxxxx
U+0800 à U+FFFF      3       1110xxxx 10xxxxxx 10xxxxxx
U+10000 à U+10FFFF   4       11110xxx 10xxxxxx 10xxxxxx ...

"é"  U+00E9   ->  C3 A9
"€"  U+20AC   ->  E2 82 AC
```

Les premiers bits de chaque octet disent son rôle : un octet qui commence par 0 est un caractère complet, un octet qui commence par 11 ouvre une séquence et annonce sa longueur, un octet qui commence par 10 est une suite. Cette construction rend UTF-8 **autosynchronisant** : en partant de n'importe quel octet, on retrouve le début du caractère suivant, et une erreur de transmission n'abîme qu'un caractère. Elle garantit aussi qu'un octet ASCII, comme une barre oblique ou un guillemet, n'apparaît jamais au milieu d'un caractère multioctet, si bien que les outils qui découpent sur ces octets fonctionnent sans connaître UTF-8. Ces propriétés expliquent qu'UTF-8 soit devenu l'encodage par défaut du Web, des systèmes Unix, de JSON et de la plupart des formats récents.

Une suite d'octets n'est pas forcément de l'UTF-8 valide : un octet de suite isolé ou une séquence tronquée sont des erreurs. Un décodeur tolérant les remplace par le caractère de remplacement U+FFFD, le losange avec un point d'interrogation. Sa présence dans un texte signale que des octets ont été décodés avec le mauvais encodage, ou qu'une chaîne a été coupée au milieu d'un caractère.

## UTF-16 et la longueur des chaînes JavaScript

Java, JavaScript, C# et l'API de Windows représentent leurs chaînes en mémoire en **UTF-16**, par unités de seize bits. Un caractère du plan de base tient dans une unité ; un caractère des plans supplémentaires en occupe deux, appelées **paire de substitution**. Or `length` en JavaScript, comme `length()` en Java, compte des unités de seize bits, pas des caractères.

```javascript
"café".length;                  // 4
"\u{1F600}".length;             // 2 : un émoji, deux unités
[..."\u{1F600}"].length;        // 1 : itération par point de code
new TextEncoder()
  .encode("café").length;       // 5 octets en UTF-8
```

Trois longueurs coexistent donc pour une même chaîne : le nombre d'unités UTF-16, le nombre de points de code et le nombre d'octets une fois encodée en UTF-8. Couper une chaîne avec `slice` ou `substring` peut séparer les deux moitiés d'une paire et produire une chaîne invalide, qui s'affiche avec un losange. L'itération avec `for...of`, l'opérateur de décomposition ou `Array.from` avancent par point de code, et les expressions régulières avec le drapeau `u` font de même.

## Graphèmes et normalisation

Même le point de code n'est pas toujours ce qu'un utilisateur appelle un caractère. Un **graphème** est l'unité perçue à l'écran, et il peut combiner plusieurs points de code : une lettre suivie d'un accent combinant, un drapeau formé de deux indicateurs régionaux, ou un émoji de famille composé de plusieurs personnes reliées par un caractère de liaison invisible. Pour compter ou couper ce que l'utilisateur voit, il faut segmenter par graphème, ce que fait `Intl.Segmenter` en JavaScript et `BreakIterator` en Java.

Plusieurs suites de points de code peuvent aussi représenter le même texte. « é » existe en une forme précomposée, U+00E9, et en une forme décomposée, « e » suivi de l'accent aigu combinant U+0301. Les deux s'affichent à l'identique, mais une comparaison octet par octet les juge différentes. La **normalisation** Unicode ramène le texte à une forme canonique : NFC compose les caractères quand c'est possible, NFD les décompose. Les systèmes de fichiers de macOS ont longtemps stocké les noms en forme décomposée, et du texte copié depuis certains documents arrive dans l'une ou l'autre forme.

```javascript
const a = String.fromCodePoint(0xe9);        // précomposé
const b = "e" + String.fromCodePoint(0x301); // décomposé
a === b;                                   // false
a.normalize("NFC") === b.normalize("NFC"); // true
```

La règle pratique consiste à normaliser en NFC à l'entrée du système, avant de stocker, d'indexer ou de comparer, en particulier pour les identifiants et les noms d'utilisateur. Les formes NFKC et NFKD vont plus loin en rapprochant des caractères de compatibilité, comme la ligature « ﬁ » et les lettres « f » et « i », utiles pour une recherche tolérante mais trop agressives pour stocker un texte. La comparaison sans tenir compte de la casse réserve aussi des surprises : le « i » turc a une majuscule pointée, et l'allemand « ß » devient « SS » en majuscules. Pour des comparaisons et des tris qui respectent une langue, on utilise une collation, comme `Intl.Collator` ou celle de la base de données.

## Le mojibake

Le **mojibake** est le texte corrompu par un décodage avec le mauvais encodage. Le cas le plus courant en français est un texte écrit en UTF-8 et relu en Latin-1 ou en Windows-1252 : les deux octets C3 A9 de « é » sont lus comme deux caractères distincts, « Ã » et « © ». L'erreur inverse, un texte Latin-1 relu en UTF-8, produit des losanges, car l'octet E9 seul n'est pas une séquence valide.

```javascript
// "é" encodé en UTF-8 puis relu en Windows-1252
const octets = new TextEncoder().encode("é"); // C3 A9
new TextDecoder("windows-1252").decode(octets); // "Ã©"
// Réencodé en UTF-8 puis relu encore : "ÃƒÂ©"
```

Le **double encodage** aggrave le problème : un texte déjà corrompu est réencodé en UTF-8, et chaque passage ajoute une couche de caractères parasites. On le reconnaît à des séquences comme « ÃƒÂ© ». La correction après coup est délicate, car il faut savoir exactement quelles conversions ont eu lieu ; la prévention consiste à déclarer l'encodage à chaque frontière. Une réponse HTTP précise `charset=utf-8` dans son en-tête Content-Type, une page HTML déclare `<meta charset="utf-8">` en tête de document, la connexion à la base indique son encodage, et le code qui lit ou écrit un fichier passe l'encodage explicitement au lieu de s'en remettre à la valeur par défaut de la plateforme, qui a longtemps varié entre Windows et Linux en Java.

Le **BOM** (Byte Order Mark), le caractère U+FEFF placé en tête de fichier, sert à indiquer l'ordre des octets en UTF-16. En UTF-8, où l'ordre ne varie pas, il n'apporte rien, mais certains éditeurs et tableurs l'ajoutent, sous la forme des octets EF BB BF. Il fait alors échouer un analyseur JSON, ajoute un caractère invisible au premier nom de colonne d'un CSV ou casse la première ligne d'un script shell.

## Les caractères invisibles

Une partie des heures perdues sur l'encodage vient de caractères qui ne se voient pas. L'**espace insécable** U+00A0 ressemble à une espace mais ne correspond pas à la recherche d'une espace ordinaire ; on le trouve dans le texte copié depuis un traitement de texte ou une page Web, et dans les nombres formatés en français par `Intl.NumberFormat`, qui utilise même une espace fine insécable U+202F. Les caractères de **largeur nulle**, comme U+200B, s'insèrent dans un identifiant copié depuis un message ou une documentation et font échouer une comparaison ou une recherche dans le code. Le BOM en milieu de fichier, après une concaténation, produit le même effet.

Les **fins de ligne** sont un autre classique : Unix utilise le saut de ligne seul, Windows le couple retour chariot et saut de ligne. Un script shell enregistré avec des fins de ligne Windows échoue avec un message obscur sur un interpréteur introuvable, et un diff signale chaque ligne comme modifiée. Git normalise les fins de ligne selon le fichier `.gitattributes` vu au chapitre 89, avec par exemple `* text=auto eol=lf`. Enfin, les **homoglyphes**, des caractères d'écritures différentes qui se ressemblent comme le « а » cyrillique et le « a » latin, servent à fabriquer des noms de domaine ou des identifiants trompeurs ; les navigateurs affichent les noms de domaine suspects sous leur forme technique en `xn--` pour cette raison.

Pour enquêter, il faut regarder les octets plutôt que le texte affiché. `xxd` ou `hexdump -C` montrent le contenu d'un fichier, `file` devine son encodage, et en JavaScript, une boucle sur les points de code affiche leur numéro.

```bash
$ printf 'prix\xc2\xa0: 12\r\n' | xxd
00000000: 7072 6978 c2a0 3a20 3132 0d0a  prix..: 12..
# c2a0 : espace insécable ; 0d0a : fin de ligne Windows
```

## Base64 : des octets en texte

Base64 répond à un problème différent : faire passer des octets arbitraires, une image, une clé, un document binaire, par un canal qui n'accepte que du texte, comme un en-tête HTTP, un document JSON, un courriel ou un attribut HTML. Il découpe les octets en groupes de six bits, et associe chacun des 64 valeurs possibles à un caractère sûr : lettres majuscules et minuscules, chiffres, « + » et « / ». Trois octets donnent quatre caractères, d'où une taille augmentée d'environ un tiers ; quand la longueur n'est pas un multiple de trois, des signes « = » complètent la fin.

```javascript
Texte        M         a         n
Octets       4D        61        6E
Bits         01001101  01100001  01101110
Groupes      010011 010110 000101 101110
Base64       T      W      F      u        -> "TWFu"
```

La variante **base64url** remplace « + » et « / » par « - » et « _ » et omet souvent le remplissage, pour pouvoir figurer dans une URL ou un nom de fichier sans échappement. C'est elle qu'utilisent les trois parties d'un JWT, vues au chapitre 30 : n'importe qui peut décoder l'en-tête et la charge utile d'un jeton, seule la signature en garantit l'intégrité. Les URL de données (`data:image/png;base64,...`) embarquent de même une image dans une feuille de style ou un document, au prix du tiers supplémentaire et de l'absence de cache séparé.

Base64 n'est **pas un chiffrement**. Le chapitre 33 distinguait trois opérations qu'on confond souvent. L'encodage change la représentation, il est réversible par tout le monde et ne protège rien. Le hachage produit une empreinte de taille fixe, impossible à inverser. Le chiffrement rend les données illisibles sans la clé. Les valeurs des Secrets Kubernetes du chapitre 85 sont stockées en base64, ce qui les rend transportables dans un manifeste YAML, mais pas confidentielles : c'est le chiffrement au repos et le contrôle d'accès qui les protègent. Une clé d'API « cachée » en base64 dans un fichier de configuration ou dans le code d'une application frontend est en clair pour qui s'y intéresse.

## Encodage des URL et échappement selon le contexte

Une URL n'accepte qu'un jeu restreint de caractères, et certains ont un sens réservé : « / » sépare les segments, « ? » ouvre la chaîne de requête, « & » sépare les paramètres, « # » ouvre le fragment. L'**encodage pourcent** représente tout autre octet par « % » suivi de sa valeur hexadécimale, après encodage du texte en UTF-8 : une espace devient `%20` et « é » devient `%C3%A9`. Dans les formulaires HTML, l'espace s'écrit aussi « + », une convention héritée qui ne vaut que dans la chaîne de requête.

En JavaScript, `encodeURIComponent` encode une valeur destinée à un paramètre ou à un segment, y compris « & », « = » et « / » ; `encodeURI` encode une URL entière et laisse ces séparateurs intacts, ce qui le rend dangereux pour une valeur isolée. Le plus sûr est de laisser `URL` et `URLSearchParams` construire l'adresse.

```javascript
const url = new URL("https://api.exemple.test/recherche");
url.searchParams.set("q", "thé & café");
url.toString();
// ".../recherche?q=th%C3%A9+%26+caf%C3%A9"
```

Cette logique se généralise : chaque contexte de destination a ses caractères spéciaux et son propre échappement. Le HTML transforme « &lt; » et « & » en entités, un attribut doit aussi échapper les guillemets, une chaîne JSON échappe les guillemets et les barres obliques inverses, SQL passe par des requêtes paramétrées. Le chapitre 28 montrait qu'une donnée insérée dans une page sans l'échappement de son contexte ouvre la porte au XSS, et le chapitre 27 que la même erreur en SQL produit une injection. Encoder deux fois produit l'inverse : un `%2520` dans une URL, ou un `&amp;lt;` affiché tel quel dans une page, signale une valeur déjà encodée qu'on a encodée à nouveau.

## L'encodage de bout en bout

Une donnée traverse plusieurs couches entre la saisie et l'affichage : le formulaire du navigateur, la requête HTTP, le serveur, le pilote de base de données, la colonne, puis le chemin inverse. Chaque couche doit utiliser UTF-8 et le dire. Les bases de données ajoutent leurs propres pièges. MySQL a longtemps proposé sous le nom `utf8` un encodage limité à trois octets par caractère, incapable de stocker les émojis ; le véritable UTF-8 s'y appelle `utf8mb4`. Dans PostgreSQL, l'encodage se choisit à la création de la base, et la **collation** décide de l'ordre de tri et de l'égalité des chaînes, ce qui influence aussi les index.

La longueur pose un problème analogue à celui de JavaScript. Selon la base, une colonne `VARCHAR(50)` limite le nombre de caractères ou le nombre d'octets, et certains formats et protocoles limitent la taille en octets : un nom de 50 caractères accentués peut dépasser 50 octets. La validation côté client, qui compte des unités UTF-16, et la contrainte côté base, qui compte des caractères ou des octets, peuvent donc diverger. Il vaut mieux connaître l'unité de chaque limite et valider côté serveur avec la même unité que la base. La compression vue au chapitre 99 opère sur les octets encodés : un texte en UTF-8 se compresse bien, et un contenu déjà encodé en base64 se compresse moins bien que les octets d'origine.

## Pièges courants

Le premier piège est de lire ou d'écrire un fichier sans préciser l'encodage, en comptant sur la valeur par défaut de la machine. Le deuxième est l'en-tête ou la connexion de base sans `charset`, qui laisse chaque couche deviner. Le troisième est de compter les caractères avec `length` et de couper une chaîne au milieu d'une paire de substitution, ou de tronquer des octets UTF-8 au milieu d'une séquence. Le quatrième est de comparer des identifiants sans les normaliser. Le cinquième est le BOM en tête d'un fichier JSON, CSV ou d'un script. Le sixième est de confondre base64 et chiffrement, ou d'oublier la variante base64url dans une URL. Le septième est d'utiliser `encodeURI` pour une valeur de paramètre, ou d'encoder deux fois. Le dernier est de « réparer » un mojibake par des remplacements de chaînes au lieu de corriger la conversion qui l'a produit.

## Côté frontend

Le navigateur fournit les outils de conversion : `TextEncoder` transforme une chaîne en octets UTF-8 et `TextDecoder` fait l'inverse, avec l'option `fatal` pour lever une erreur sur une séquence invalide au lieu d'insérer des losanges. `btoa` et `atob` ne traitent que des caractères Latin-1 : `btoa("é")` fonctionne par accident, mais `btoa("€")` lève une exception. Pour encoder du texte quelconque en base64, on encode d'abord en UTF-8.

```javascript
function versBase64(texte: string): string {
  const octets = new TextEncoder().encode(texte);
  let binaire = "";
  for (const o of octets) binaire += String.fromCharCode(o);
  return btoa(binaire);
}
versBase64("€");  // "4oKs"
```

Pour l'affichage, un compteur de caractères sous un champ gagne à compter les graphèmes avec `Intl.Segmenter` plutôt que `length`, sans quoi un émoji compte double. L'attribut `maxlength` d'un champ compte des unités UTF-16, ce qui le rend incohérent avec une limite en octets côté serveur. Les noms de fichiers reçus d'un champ de téléversement peuvent arriver en forme décomposée selon le système, d'où l'intérêt de normaliser avant de les comparer ou de les envoyer. Enfin, le stockage du navigateur conserve des chaînes, et les données binaires y passent souvent en base64, avec le tiers supplémentaire qui rapproche plus vite des quotas.

<aside class="retenir">

Un fichier ou un message ne contient que des octets ; l'encodage est la règle qui en fait du texte, et il doit être déclaré à chaque frontière. Unicode attribue un point de code à chaque caractère ; UTF-8 l'écrit sur un à quatre octets, compatible avec ASCII et autosynchronisant, et c'est l'encodage par défaut. JavaScript et Java stockent les chaînes en UTF-16 : `length` compte des unités de seize bits, un caractère des plans supplémentaires en occupe deux, et un graphème peut réunir plusieurs points de code. Normaliser en NFC avant de comparer évite les doublons invisibles. Le mojibake vient d'un décodage avec le mauvais encodage, le losange U+FFFD d'octets invalides, et les caractères invisibles se traquent en regardant les octets. Base64 transporte des octets dans du texte au prix d'un tiers de taille en plus, sans rien protéger ; l'encodage pourcent et les échappements de chaque contexte protègent la structure d'une URL, d'une page ou d'une requête.

</aside>
