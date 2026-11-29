---
numero: 65
titre: "Patterns fonctionnels"
objectif: "Immutabilité, composition, Result/Option : l'essentiel sans théorie des catégories."
partie: "VI"
---

Les patterns du Gang of Four ont été pensés pour des langages orientés objet où les fonctions n'étaient pas des valeurs. Depuis, Java a reçu les lambdas, les streams, les records et les interfaces scellées, et JavaScript s'écrit de plus en plus avec des fonctions pures et des données immuables, sous l'influence de React et de Redux. Une partie des patterns des chapitres précédents s'y réduit à une simple fonction, comme l'a montré le chapitre 56. Ce dernier chapitre de la partie présente les idées fonctionnelles qui ont le plus d'impact au quotidien : l'immutabilité, les fonctions pures, la composition, et les types `Option` et `Result` pour représenter l'absence et l'échec. Le tout sans théorie des catégories, en partant à chaque fois du problème résolu.

## Le problème : l'état partagé qui change sous nos pieds

Une fonction reçoit une liste de produits, la trie pour l'afficher, et renvoie le premier. Quelques semaines plus tard, un autre écran affiche la même liste dans un ordre inattendu : le tri s'est fait sur place, et la liste d'origine, partagée, a été modifiée. Ce genre de bogue est difficile à trouver parce que la cause et le symptôme sont éloignés dans le code et dans le temps. Il devient redoutable quand plusieurs threads ou plusieurs callbacks asynchrones touchent le même objet.

La programmation fonctionnelle répond par deux principes. Les données ne changent pas après leur création : pour « modifier », on crée une nouvelle version. Et les fonctions qui font le travail principal n'ont pas d'effets cachés : leur résultat ne dépend que de leurs arguments. Ces deux principes rendent le code plus facile à raisonner, à tester et à paralléliser, au prix de quelques habitudes à prendre.

## L'immutabilité

Une valeur **immuable** ne peut plus changer une fois créée. Il faut distinguer cette propriété de la simple constance d'une variable : en JavaScript, `const liste = []` empêche de réaffecter `liste`, mais pas d'y ajouter des éléments. De même, un champ `final` en Java empêche de changer la référence, pas de modifier l'objet référencé.

En Java, les **records** donnent des objets valeur immuables en une ligne, et les méthodes de modification renvoient une nouvelle instance. En TypeScript, les types en lecture seule et la décomposition produisent le même effet.

```java
public record Adresse(String rue, String ville, String cp) {
    public Adresse avecVille(String nouvelle) {
        return new Adresse(rue, nouvelle, cp);
    }
}
List<String> villes = List.of("Lyon", "Lille");  // immuable
```

```javascript
type Panier = Readonly<{ lignes: readonly Ligne[] }>;

function ajouter(p: Panier, l: Ligne): Panier {
  return { ...p, lignes: [...p.lignes, l] };
}
const trie = produits.toSorted((a, b) => a.prix - b.prix);
```

Les bénéfices sont concrets. Un objet immuable peut être partagé sans copie défensive, entre threads comme entre composants. Comparer deux versions devient une comparaison de références : si l'objet n'a pas changé, c'est le même objet, ce sur quoi reposent la mémoïsation de React et les sélecteurs de Redux. Et l'historique devient gratuit : garder les versions précédentes suffit pour annuler, comme l'avait annoncé le chapitre 62.

## Copier sans tout copier : le partage structurel

L'objection habituelle est le coût : recréer un objet à chaque modification semble gaspiller mémoire et temps. En pratique, la nouvelle version ne recopie que le chemin modifié et **partage** le reste avec l'ancienne. Ajouter une ligne à un panier crée un nouveau panier et un nouveau tableau de lignes, mais les lignes existantes, l'adresse et le client sont les mêmes objets en mémoire. C'est le **partage structurel**, au cœur des structures de données persistantes utilisées par les langages fonctionnels.

En JavaScript, Immer, rencontré au chapitre 60, permet d'écrire du code d'apparence mutable sur un brouillon, et produit une nouvelle version qui partage tout ce qui n'a pas été touché. C'est ce qui rend l'instantané du pattern Memento (chapitre 62) bon marché : conserver cent versions d'un document ne coûte que les différences entre elles.

## Fonctions pures et effets aux bords

Une **fonction pure** renvoie toujours le même résultat pour les mêmes arguments et n'a aucun effet observable : pas d'écriture en base, pas de lecture de l'horloge, pas de modification de ses arguments. Elle se teste sans préparation ni faux, se met en cache sans risque et se comprend en lisant sa signature.

Un programme utile doit pourtant produire des effets. La démarche fonctionnelle ne les supprime pas, elle les **repousse aux bords**. Le principe du noyau fonctionnel et de l'enveloppe impérative (functional core, imperative shell) place la logique de décision dans des fonctions pures, et confie à une fine couche extérieure la lecture des données, l'appel au noyau, puis l'écriture du résultat.

```java
// Noyau pur : décide, sans rien toucher
static Decision evaluerRelance(Facture f, LocalDate aujourdhui) {
    long retard = DAYS.between(f.echeance(), aujourdhui);
    if (f.estPayee() || retard <= 0) return Decision.AUCUNE;
    return retard > 30 ? Decision.MISE_EN_DEMEURE
                       : Decision.RAPPEL;
}

// Enveloppe : lit, appelle le noyau, applique les effets
void relancer() {
    LocalDate jour = horloge.aujourdhui();
    for (Facture f : factures.impayees())
        executer(evaluerRelance(f, jour), f);
}
```

La date du jour est passée en argument au lieu d'être lue à l'intérieur : la règle de relance se teste avec n'importe quelle date, sans manipuler l'horloge. C'est la même idée que l'architecture hexagonale du chapitre 49, appliquée à l'échelle d'une fonction.

## Fonctions d'ordre supérieur et composition

Une **fonction d'ordre supérieur** reçoit ou renvoie une fonction. `map`, `filter` et `reduce` en sont les exemples connus : elles expriment le parcours une fois pour toutes, et l'on ne fournit que l'étape propre au besoin. Le code dit ce qu'il fait (« garder les commandes payées, en extraire le montant, les additionner ») plutôt que comment il boucle.

```java
BigDecimal total = commandes.stream()
    .filter(Commande::estPayee)
    .map(Commande::montant)
    .reduce(BigDecimal.ZERO, BigDecimal::add);
```

La **composition** consiste à assembler de petites fonctions en une plus grande, la sortie de l'une devenant l'entrée de la suivante. En JavaScript, une fonction `pipe` le rend lisible, en attendant un opérateur de pipeline natif.

```javascript
const pipe = <T>(...fns: Array<(x: T) => T>) =>
  (x: T) => fns.reduce((acc, f) => f(acc), x);

const normaliserNom = pipe(
  (s: string) => s.trim(),
  (s) => s.normalize("NFD").replace(/\p{M}/gu, ""),
  (s) => s.toLowerCase(),
);
```

L'**application partielle** fixe une partie des arguments d'une fonction pour en obtenir une nouvelle : `const tvaBelge = calculerTva(0.21)` donne une fonction qui n'attend plus que le montant. Cette technique remplace de nombreuses petites classes de configuration, comme les stratégies paramétrées par fermeture du chapitre 57.

## Option : représenter l'absence

La référence nulle a été qualifiée d'erreur à un milliard de dollars par son propre inventeur, Tony Hoare. Le problème n'est pas l'absence de valeur, qui est une situation métier normale (un client sans adresse de livraison), mais le fait que le type ne la signale pas : n'importe quelle référence peut être nulle, et le compilateur ne force pas à traiter le cas.

Le type **Option** (`Optional` en Java, `Maybe` dans d'autres langages) rend l'absence explicite dans la signature. On ne peut pas utiliser la valeur sans traiter les deux cas, et l'on enchaîne les transformations sans tests de nullité imbriqués.

```java
String ville = clients.parId(id)
    .flatMap(Client::adresseLivraison)
    .map(Adresse::ville)
    .orElse("non renseignée");
```

`map` transforme la valeur si elle est présente, `flatMap` enchaîne une étape qui peut elle-même renvoyer une absence. En TypeScript, le compilateur strict joue le même rôle avec les types `T | undefined`, complétés par le chaînage optionnel (`client?.adresse?.ville`) et la coalescence (`?? "non renseignée"`). `Optional` est conçu pour les valeurs de retour : en faire un champ d'entité ou un paramètre de méthode est déconseillé.

## Result : l'échec comme valeur

Les exceptions ont deux défauts pour les erreurs métier attendues : elles sont invisibles dans la signature (en particulier en TypeScript et pour les exceptions non vérifiées de Java), et elles interrompent le flux de façon non locale, ce qui complique leur traitement. Le type **Result** (ou `Either`) représente le résultat d'une opération qui peut échouer : soit un succès avec une valeur, soit un échec avec une erreur typée.

```javascript
type Result<T, E> =
  | { ok: true; valeur: T }
  | { ok: false; erreur: E };

type ErreurInscription =
  | { type: "emailInvalide" }
  | { type: "emailDejaUtilise"; email: string };

function validerEmail(
  s: string,
): Result<Email, ErreurInscription> {
  return /^[^@\s]+@[^@\s]+$/.test(s)
    ? { ok: true, valeur: s as Email }
    : { ok: false, erreur: { type: "emailInvalide" } };
}
```

L'appelant voit dans la signature toutes les façons dont l'opération peut échouer, et le compilateur l'oblige à traiter l'échec avant d'accéder à la valeur. Enchaîner plusieurs étapes qui peuvent échouer donne ce qu'on appelle parfois la programmation ferroviaire : tant que tout réussit, on reste sur la voie du succès ; à la première erreur, on bascule sur la voie de l'échec et les étapes suivantes sont sautées. Des bibliothèques fournissent les fonctions `map` et `andThen` qui rendent ces enchaînements lisibles.

La règle pratique est de réserver `Result` aux **échecs métier attendus** (validation, règle non respectée, ressource introuvable) et de garder les exceptions pour l'**exceptionnel** (base injoignable, bogue, mémoire épuisée), que l'on ne sait de toute façon pas traiter localement et que l'on laisse remonter jusqu'au gestionnaire global.

## Données algébriques et filtrage

L'union discriminée des chapitres 62 et 63 est la forme TypeScript d'un **type somme** : une valeur est l'une de plusieurs variantes. Java dispose aujourd'hui de l'équivalent avec les interfaces scellées et les records, et le `switch` avec filtrage par motif vérifie que toutes les variantes sont traitées.

```java
sealed interface Paiement
    permits Carte, Virement, BonAchat {}
record Carte(String jeton) implements Paiement {}
record Virement(String iban) implements Paiement {}
record BonAchat(String code, BigDecimal solde)
    implements Paiement {}

String libelle(Paiement p) {
    return switch (p) {
        case Carte c -> "Carte";
        case Virement v -> "Virement";
        case BonAchat b -> "Bon (" + b.solde() + ")";
    };
}
```

Ajouter une variante fait échouer la compilation de chaque `switch` incomplet. C'est l'inverse du compromis du pattern Visitor ou du polymorphisme classique : ajouter une opération est facile (un nouveau `switch`), ajouter une variante oblige à revoir toutes les opérations, ce qui est souhaitable quand l'ensemble des variantes est stable et connu.

## Pièges courants

Le premier piège est l'**immutabilité de façade** : un objet déclaré immuable qui expose une liste modifiable, ou un `Object.freeze` qui ne gèle que le premier niveau. Le deuxième est la **chaîne illisible** : une suite de vingt opérations enchaînées sans nom intermédiaire, ou des `reduce` qui construisent des objets complexes là où une boucle claire aurait suffi. Nommer les étapes intermédiaires reste une bonne pratique.

Le troisième piège est le **mélange des styles d'erreur** : une partie du code renvoie des `Result`, une autre lève des exceptions, une troisième renvoie `null`, et chaque appelant doit gérer les trois. Mieux vaut une convention claire par couche. Le quatrième est l'**excès de théorie** : importer une bibliothèque complète de programmation fonctionnelle, avec son vocabulaire, dans une équipe qui n'en a pas l'usage, rend le code hermétique. Enfin, l'immutabilité n'est pas gratuite dans les boucles très chaudes : recréer un tableau à chaque itération d'une boucle d'un million de tours se mesure, et une mutation locale, invisible de l'extérieur, reste parfaitement acceptable.

## Côté frontend

React est construit sur ces idées. Un composant est censé être une fonction pure de ses props et de son état : même entrée, même rendu, ce que le mode strict vérifie en appelant certaines fonctions deux fois en développement. L'état se met à jour en créant une nouvelle valeur, jamais en modifiant l'ancienne, parce que React compare les références pour savoir s'il doit refaire le rendu : un `push` sur un tableau d'état ne déclenche rien. Les effets sont repoussés dans `useEffect` et les gestionnaires d'événements, aux bords du rendu, exactement comme l'enveloppe impérative.

Les réducteurs de Redux et de `useReducer` sont des fonctions pures, les sélecteurs mémoïsés reposent sur l'égalité de références, et les hooks personnalisés se composent comme des fonctions. Côté données, typer le retour d'un appel d'API comme un `Result` plutôt que de laisser une exception remonter jusqu'au composant permet d'afficher des messages précis selon le type d'erreur, tout en laissant un périmètre d'erreur intercepter les vrais imprévus.

## Bilan de la partie

Les chapitres 56 à 65 ont montré qu'un pattern est d'abord une intention : encapsuler un algorithme, notifier, construire, adapter, décorer, différer, modéliser des états, isoler la persistance. Chaque intention prend une forme orientée objet et une forme fonctionnelle, et le bon choix dépend du langage, de l'équipe et du problème. Les patterns servent surtout de vocabulaire commun : dire « c'est un décorateur » ou « c'est une machine à états » transmet en un mot une structure entière. Ils se justifient quand le problème qu'ils résolvent est présent, et deviennent de la cérémonie quand on les applique par principe.

<aside class="retenir">

Les patterns fonctionnels répondent aux bogues de l'état partagé. L'immutabilité interdit la modification après création : on crée de nouvelles versions, que le partage structurel rend peu coûteuses, ce qui facilite le partage, la comparaison par référence et l'historique. Les fonctions pures concentrent la logique de décision, et les effets sont repoussés aux bords, selon le principe du noyau fonctionnel et de l'enveloppe impérative. Les fonctions d'ordre supérieur, la composition et l'application partielle remplacent de nombreuses petites classes. `Option` rend l'absence explicite, `Result` fait de l'échec métier une valeur typée, et les exceptions restent pour l'exceptionnel. Les types sommes, unions discriminées ou interfaces scellées, garantissent par le compilateur que chaque variante est traitée.

</aside>
