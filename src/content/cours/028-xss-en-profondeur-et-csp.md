---
numero: 28
titre: "XSS en profondeur et CSP"
objectif: "Connaître les types de XSS, les pièges en React et comment configurer une CSP."
partie: "III"
---

Le **XSS** (Cross-Site Scripting) est une injection dans le navigateur : l'attaquant fait exécuter son JavaScript dans la page d'un site légitime. C'est la même faille que l'injection SQL du chapitre 27, avec un autre interpréteur : une donnée insérée dans du HTML devient du code. Le script injecté tourne avec tous les droits du site, dans son origine. Il lit le DOM, y compris les données personnelles affichées, appelle l'API avec les cookies et les jetons de la victime, modifie l'affichage pour afficher un faux formulaire de connexion, enregistre les frappes au clavier, ou lit ce que le site a rangé dans le stockage local du navigateur. Pour l'utilisateur, rien ne distingue la page piégée de la page normale : l'adresse est la bonne, le cadenas aussi.

## Les trois types

- **XSS stocké** : la charge est enregistrée côté serveur, dans un commentaire, un nom de profil, le titre d'un ticket, puis affichée à tous les visiteurs de la page. C'est le plus dangereux, car il n'exige aucune action particulière de la victime et peut toucher un administrateur qui consulte le contenu à modérer.
- **XSS réfléchi** : la charge est dans la requête, souvent un paramètre d'URL comme `?recherche=...`, et le serveur la renvoie telle quelle dans la page (« Aucun résultat pour ... »). Il faut amener la victime à cliquer sur un lien piégé, envoyé par courriel ou caché derrière un raccourcisseur d'URL.
- **XSS basé sur le DOM** : la faille est entièrement dans le JavaScript du client. Un script du site lit une **source** contrôlée par l'attaquant (`location.hash`, `location.search`, `document.referrer`, un message reçu par `postMessage`) et l'écrit dans un **puits** dangereux (`innerHTML`, `outerHTML`, `document.write`, `eval`, un attribut `href`). Le serveur ne voit jamais la charge, surtout si elle se trouve après le `#` de l'URL, qui n'est pas envoyé au serveur : aucun filtre côté serveur ne peut l'arrêter. C'est le type le plus fréquent dans les applications monopages.

On parle aussi de XSS **muté** (mXSS) quand un HTML apparemment inoffensif est transformé par le navigateur, lors de son analyse, en une forme dangereuse. C'est l'une des raisons pour lesquelles écrire son propre filtre de HTML est une mauvaise idée.

## Le principe de la défense : encoder selon le contexte

Une donnée insérée dans une page doit être **encodée pour le contexte où elle atterrit**. Une même valeur peut être inoffensive dans un contexte et dangereuse dans un autre :

- dans du **texte HTML**, on encode `<`, `>`, `&` en entités (`&lt;`, `&gt;`, `&amp;`) ;
- dans un **attribut**, on encode aussi les guillemets, et l'on met toujours l'attribut entre guillemets ;
- dans une **URL**, on encode les composants avec `encodeURIComponent`, et l'on vérifie le **schéma** : `javascript:alert(1)` est une URL valide, sans aucun caractère spécial à encoder ;
- dans du **JavaScript** ou du **CSS**, l'encodage est délicat, et la meilleure option est de ne jamais y insérer de données dynamiques directement.

Les moteurs de modèles modernes encodent automatiquement le contexte texte, et c'est pourquoi le XSS a reculé. Les failles restantes se trouvent presque toujours là où l'on contourne cet encodage.

## Ce que React fait pour vous

```javascript
// affiché comme texte, jamais interprété
<p>{commentaire}</p>
```

Si `commentaire` contient `<img src=x onerror=alert(1)>`, l'utilisateur voit ce texte tel quel. React ne fabrique pas de HTML à partir de chaînes : il crée des nœuds de texte avec l'API du DOM, ce qui est sûr par construction. Les valeurs des attributs passent aussi par l'API du DOM, et non par une chaîne de HTML. C'est la séparation entre code et données, appliquée au navigateur.

## Les pièges, même en React

- **`dangerouslySetInnerHTML`** : insère du HTML brut. Son nom est un avertissement volontaire. Si le contenu vient d'un utilisateur, par exemple un éditeur de texte riche ou du Markdown converti en HTML, il faut l'assainir avec **DOMPurify**, qui analyse le HTML et ne garde qu'une liste blanche de balises et d'attributs.

```javascript
import DOMPurify from "dompurify";

<div dangerouslySetInnerHTML={{
  __html: DOMPurify.sanitize(html)
}} />
```

- **Les URL `javascript:`** dans un `href` ou un `src` : React affiche un avertissement en développement, mais l'URL reste dangereuse selon les versions. Une adresse de site web saisie dans un profil doit être vérifiée : on analyse l'URL avec `new URL()` et on n'accepte que les schémas `https:` ou `http:`.
- **L'accès direct au DOM** : `ref.current.innerHTML`, `insertAdjacentHTML`, ou une bibliothèque tierce non React (graphiques, cartes, éditeurs) qui insère du HTML à partir des données fournies. React ne protège que ce qu'il rend lui-même.
- **Le rendu côté serveur** : sérialiser un état initial dans une balise `<script>` avec un simple `JSON.stringify` est dangereux, car une chaîne contenant `</script>` ferme la balise et permet d'en ouvrir une autre. Les frameworks utilisent un sérialiseur qui échappe `<`, ou placent l'état dans un élément `<script type="application/json">` correctement encodé.
- **`eval`, `new Function`, `setTimeout` avec une chaîne** : à proscrire avec toute donnée externe, comme toute construction de code à partir de texte.
- **Les props propagées** : un objet issu d'une API étalé avec `{...props}` sur un élément peut faire passer un attribut inattendu, comme un `href` ou, avec certaines versions, `dangerouslySetInnerHTML` lui-même.

## Où se loge le XSS dans une application moderne

Au-delà du code de l'application, plusieurs portes restent ouvertes. Les **contenus téléversés** : un fichier SVG est un document XML qui peut contenir du JavaScript, et un fichier HTML servi depuis le domaine de l'application s'exécute avec ses droits ; on sert ces fichiers depuis un domaine séparé, ou avec un en-tête `Content-Disposition: attachment`. Les **messages entre fenêtres** : un gestionnaire `postMessage` doit vérifier `event.origin` avant de traiter un message. Les **scripts tiers** (analyse d'audience, widgets, publicité) s'exécutent avec les mêmes droits que le code de l'application ; un fournisseur compromis devient un XSS sur tous ses clients, d'où l'intérêt de l'attribut `integrity` pour les scripts chargés depuis un CDN, qui vérifie une empreinte du fichier.

## La CSP, filet de sécurité

Même avec un code soigné, une faille finit par passer. La **CSP** (Content Security Policy) est un en-tête HTTP qui indique au navigateur quelles ressources la page peut charger et exécuter. Bien configurée, elle empêche l'exécution d'un script injecté même si l'injection a réussi : c'est de la défense en profondeur. Une politique **stricte** repose sur des **nonces** :

```javascript
Content-Security-Policy:
  script-src 'nonce-R4nd0m' 'strict-dynamic';
  object-src 'none';
  base-uri 'none';
```

À chaque réponse, le serveur génère une valeur aléatoire et imprévisible, la place dans l'en-tête et sur chaque `<script nonce="...">` légitime de la page. Le navigateur n'exécute que les scripts qui portent ce nonce. Un script injecté par l'attaquant ne connaît pas le nonce, différent à chaque chargement, et n'est pas exécuté. Par défaut, une CSP qui restreint `script-src` bloque aussi les gestionnaires d'événements en ligne (`onclick="..."`, `onerror="..."`) et les URL `javascript:`, qui sont justement les formes classiques des charges XSS.

`'strict-dynamic'` permet aux scripts de confiance, ceux qui portent le nonce, de charger eux-mêmes leurs dépendances, ce qui évite de lister chaque fichier. `object-src 'none'` interdit les anciens plugins, et `base-uri 'none'` empêche une balise `<base>` injectée de rediriger tous les chemins relatifs vers le serveur de l'attaquant.

## Nonces, empreintes et listes de domaines

Les politiques à **listes de domaines** (`script-src https://cdn.exemple.com https://analytics.exemple.com`) sont plus anciennes et plus intuitives, mais souvent contournables. Les grands domaines autorisés hébergent des milliers de scripts, dont certains réutilisables par l'attaquant : une ancienne bibliothèque qui évalue du code, ou un point d'accès JSONP qui renvoie du JavaScript construit à partir d'un paramètre. Des études à grande échelle ont montré que la grande majorité des politiques de ce type ne protégeaient pas réellement contre le XSS.

Le nonce exige que le serveur modifie le HTML à chaque réponse. Pour une application monopage servie comme fichiers statiques, sans serveur pour générer le nonce, on utilise des **empreintes** : `'sha256-...'` calculées au build pour chaque script en ligne, les fichiers externes étant chargés par un script de confiance grâce à `'strict-dynamic'`. Plusieurs outils de build savent générer ces empreintes automatiquement.

D'autres directives sont utiles au-delà du XSS : `frame-ancestors 'none'` interdit l'affichage de la page dans une iframe d'un autre site, ce qui protège contre le **clickjacking**, où l'attaquant superpose une page invisible sous un faux bouton ; `upgrade-insecure-requests` transforme les ressources en HTTP en HTTPS ; `report-to` indique où envoyer les rapports de violation.

## Déployer une CSP sans tout casser

Sur une application existante, imposer d'emblée une CSP stricte casse presque toujours quelque chose : un script en ligne oublié, un widget tiers, un style injecté par une bibliothèque. On commence donc avec l'en-tête **`Content-Security-Policy-Report-Only`** : le navigateur applique la politique « à blanc », signale chaque violation à l'adresse de rapport, mais ne bloque rien. On analyse les rapports, on corrige le code (déplacer les gestionnaires `onclick` en ligne dans le JavaScript, ajouter le nonce aux scripts), on ajuste la politique, puis on passe en mode bloquant. Les deux en-têtes peuvent coexister, ce qui permet de tester une politique plus stricte pendant qu'une politique plus souple protège déjà.

Certaines valeurs rendent la CSP presque inutile et doivent alerter : `'unsafe-inline'` autorise tous les scripts en ligne, donc les scripts injectés ; `'unsafe-eval'` autorise `eval` ; `*` ou `https:` autorisent n'importe quel domaine. Une CSP qui les contient donne une fausse impression de sécurité.

## Trusted Types

Les **Trusted Types**, activés par la directive CSP `require-trusted-types-for 'script'` dans les navigateurs fondés sur Chromium, s'attaquent au XSS basé sur le DOM. Les puits comme `innerHTML` n'acceptent plus de chaînes simples, seulement des objets créés par une politique déclarée par l'application, par exemple une politique qui passe tout HTML par DOMPurify. Toute affectation directe d'une chaîne lève une erreur. Les usages dangereux deviennent ainsi visibles, peu nombreux et centralisés, à la manière d'un typage strict en TypeScript qui interdit de passer une chaîne là où un type précis est attendu.

<aside class="retenir">

Le XSS fait exécuter le script de l'attaquant avec tous les droits du site, en version stockée, réfléchie ou basée sur le DOM, cette dernière restant invisible pour le serveur. La défense est l'encodage selon le contexte, que React applique par défaut au texte et aux attributs ; `dangerouslySetInnerHTML` sans DOMPurify, les URL `javascript:`, l'accès direct au DOM et la sérialisation d'état en rendu serveur restent des portes ouvertes. Une CSP stricte à base de nonces ou d'empreintes sert de filet, bien plus fiable qu'une liste de domaines : on la déploie d'abord en mode rapport, puis en mode bloquant, sans `'unsafe-inline'`. Les Trusted Types verrouillent enfin les puits du DOM.

</aside>
