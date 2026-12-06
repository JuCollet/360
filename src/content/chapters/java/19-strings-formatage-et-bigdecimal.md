---
book: "java"
number: 19
title: "Strings, formatage et BigDecimal"
goal: "Travailler efficacement avec les chaînes et manipuler des montants avec BigDecimal plutôt qu'avec double."
part: "Collections et style fonctionnel"
---

Côté front-end, les chaînes de caractères se manipulent sans y penser : littéraux de gabarit, `trim`, `split`, `toLocaleString`, et `Intl.NumberFormat` pour afficher « 1 234,56 € ». Quant aux montants, on apprend tôt que `0.1 + 0.2` vaut `0.30000000000000004` et l'on s'en accommode avec des centimes entiers ou une bibliothèque comme decimal.js. Java partage une partie de ces réflexes, mais il a ses propres pièges : la comparaison de chaînes par `==`, la concaténation dans une boucle, une méthode `split` qui attend une expression régulière, des caractères qui ne sont pas des caractères. Il a aussi un avantage décisif pour les calculs financiers : un type décimal exact dans la bibliothèque standard, `BigDecimal`. Ce chapitre couvre la classe `String` et ses méthodes utiles, `StringBuilder`, le formatage, Unicode, la comparaison selon la langue, les expressions régulières en survol, puis `BigDecimal` : construction, échelle, arrondis, division, comparaison et affichage localisé.

## Une String immuable

Comme en JavaScript, une `String` Java est immuable. Aucune méthode ne la modifie : `toUpperCase`, `strip` ou `replace` renvoient une nouvelle chaîne. L'erreur classique consiste à ignorer ce résultat.

```java
String reference = "  cmd-042 ";
reference.strip();                      // sans effet : le résultat est perdu
reference = reference.strip().toUpperCase(Locale.ROOT); // "CMD-042"
```

La différence majeure avec JavaScript concerne la comparaison. `String` est une classe, et `==` compare des références, pas des contenus, comme l'a montré le chapitre 12. Deux chaînes identiques peuvent être deux objets distincts, par exemple si l'une vient d'une requête HTTP. Le code `if (statut == "PAYEE")` semble fonctionner en test, car les littéraux identiques sont partagés par la JVM dans un réservoir de chaînes, puis échoue avec une valeur lue ailleurs. On compare toujours avec `equals`, en plaçant le littéral à gauche pour se protéger d'un `null` : `"PAYEE".equals(statut)`.

Les littéraux de gabarit n'ont pas d'équivalent direct. Un aperçu de *string templates* est apparu en Java 21 et 22, puis a été retiré : on ne doit pas l'utiliser. Pour les chaînes sur plusieurs lignes, comme du JSON ou du SQL, les blocs de texte délimités par `"""` sont présentés au chapitre 13.

## Concaténation et StringBuilder

L'opérateur `+` concatène, et le compilateur l'optimise très bien dans une expression isolée. Le problème apparaît dans une boucle : chaque `+=` crée une nouvelle chaîne en recopiant toute la précédente, ce qui rend la construction quadratique sur de grands volumes.

```java
// à éviter dans une boucle : chaque itération recopie tout le texte
String csv = "";
for (Commande c : commandes) {
    csv += c.numero() + ";" + c.montant() + "\n";
}

// correct : un tampon modifiable
StringBuilder sb = new StringBuilder();
for (Commande c : commandes) {
    sb.append(c.numero()).append(';').append(c.montant()).append('\n');
}
String resultat = sb.toString();

// souvent plus simple : joindre directement
String numeros = String.join(", ", List.of("CMD-1", "CMD-2", "CMD-3"));
String depuisStream = commandes.stream().map(Commande::numero).collect(Collectors.joining(", "));
```

`StringBuilder` est un tampon modifiable avec `append`, `insert`, `reverse` et `setLength`. Dans du code ancien, on rencontre son prédécesseur `StringBuffer`, synchronisé et donc plus lent sans bénéfice dans la grande majorité des cas : on le remplace par `StringBuilder`. `String.join` et `Collectors.joining`, présenté au chapitre 17, correspondent à `Array.prototype.join`.

## Méthodes utiles et piège de split

L'API de `String` s'est beaucoup enrichie depuis Java 11.

```java
"  Ath  ".strip();            // "Ath" : retire les espaces Unicode, contrairement à l'ancien trim()
"   ".isBlank();              // true : vide ou seulement des espaces
"".isEmpty();                 // true
"ab".repeat(3);               // "ababab"
"ligne 1\nligne 2".lines();   // Stream<String> des lignes
"CMD-042".startsWith("CMD");  // true
"CMD-042".substring(4);       // "042"
"CMD-042".indexOf('-');       // 3, -1 si absent
"a-b-c".replace("-", "/");    // "a/b/c" : remplacement littéral de toutes les occurrences
```

`strip` est préférable à `trim`, la forme historique, qui ne retire que les caractères de code inférieur ou égal à l'espace et ignore les espaces Unicode comme l'espace insécable. Attention au nom de `replace` et `replaceAll` : `replace` remplace déjà toutes les occurrences, de façon littérale, alors que `replaceAll` attend une **expression régulière**. C'est l'inverse de l'intuition qu'on a en JavaScript.

`split` attend lui aussi une expression régulière, ce qui produit des surprises.

```java
"192.168.1.1".split(".");         // tableau vide : "." signifie « n'importe quel caractère »
"192.168.1.1".split("\\.");       // ["192", "168", "1", "1"]
"A|B|C".split(Pattern.quote("|"));  // ["A", "B", "C"] : quote neutralise les caractères spéciaux
"a,b,,".split(",");               // ["a", "b"] : les chaînes vides finales sont supprimées
"a,b,,".split(",", -1);           // ["a", "b", "", ""] : limite négative, tout est conservé
```

Les caractères `.`, `|`, `$`, `*`, `+`, `?`, `(`, `[` et `\` ont un sens dans une expression régulière. On les échappe avec deux barres obliques inverses, l'une pour Java et l'autre pour le moteur d'expressions, ou on utilise `Pattern.quote`. La suppression silencieuse des champs vides en fin de ligne est particulièrement dangereuse lors de la lecture d'un fichier CSV : on passe une limite de `-1` pour conserver toutes les colonnes. Enfin, `split` renvoie un tableau (`String[]`), pas une liste.

## Formater du texte

`String.format` et sa variante d'instance `formatted`, disponible depuis Java 15, reprennent la syntaxe de `printf` du langage C.

```java
String ligne = String.format("%-10s %5d %10.2f", "CMD-042", 3, 59.97);
String message = "Commande %s : %d article(s), total %s".formatted(numero, quantite, total);

String.format("%.2f", 1234.5);                 // "1234,50" si la locale par défaut est française
String.format(Locale.ROOT, "%.2f", 1234.5);    // "1234.50" quelle que soit la machine
String.format("%05d", 42);                     // "00042"
```

Les spécificateurs les plus courants sont `%s` (toute valeur, via `toString`), `%d` (entier), `%f` (nombre décimal, `%.2f` pour deux décimales), `%n` (fin de ligne de la plateforme) et `%%` (signe pourcentage). Le formatage des nombres dépend de la locale par défaut de la JVM : `%.2f` produit une virgule sur une machine configurée en français et un point sur un serveur en anglais. Pour un format technique (fichier, identifiant, protocole), on passe `Locale.ROOT` explicitement ; pour un affichage destiné à un utilisateur, on passe sa locale, ou mieux on utilise `NumberFormat`, présenté plus loin.

## Unicode : un char n'est pas un caractère

Le type `char` de Java représente une unité de code UTF-16 sur 16 bits, exactement comme un élément d'une chaîne JavaScript. Les caractères hors du plan multilingue de base, dont la plupart des emojis, occupent deux unités, appelées paire de substitution. Java et JavaScript donnent donc les mêmes résultats surprenants.

```java
String avis = "Top 👍";
avis.length();                           // 6 : l'emoji compte pour deux char
avis.codePointCount(0, avis.length());   // 5 : nombre de points de code
avis.charAt(4);                          // une moitié d'emoji, inutilisable seule

avis.codePoints()                        // IntStream de points de code, comme [...chaine] en JS
    .filter(Character::isLetter)
    .count();                            // 3
avis.chars();                            // IntStream d'unités UTF-16, à éviter pour du texte libre
```

Pour compter ou parcourir des caractères dans un texte saisi par un utilisateur, on utilise `codePoints()` plutôt que `chars()` ou `charAt`. Couper une chaîne avec `substring` au milieu d'une paire produit un texte invalide, un bug courant dans les fonctions qui tronquent un commentaire à 100 caractères. Même un point de code ne correspond pas toujours à ce que l'utilisateur perçoit comme un caractère : un emoji de famille ou un drapeau combine plusieurs points de code, et un « é » peut être écrit en un ou deux points de code. `java.text.Normalizer` uniformise cette dernière différence avant une comparaison, comme `normalize("NFC")` en JavaScript.

## Comparer sans casse et selon la langue

Pour une comparaison insensible à la casse, `equalsIgnoreCase` et `compareToIgnoreCase` suffisent. Pour convertir la casse d'un identifiant technique, on précise toujours `Locale.ROOT` : sans argument, `toLowerCase` utilise la locale par défaut, et en turc, `"TITLE".toLowerCase()` produit un « i » sans point qui casse les comparaisons.

Trier des noms pour un affichage est une autre affaire. L'ordre naturel des `String` compare les valeurs numériques des unités de code : les majuscules passent avant les minuscules, et « Émile » se retrouve après « Zoé ». L'équivalent de `localeCompare` ou de `Intl.Collator` est `java.text.Collator`.

```java
Collator collateur = Collator.getInstance(Locale.FRENCH);
collateur.setStrength(Collator.PRIMARY);     // ignore la casse et les accents

List<String> noms = new ArrayList<>(List.of("Zoé", "émile", "Agathe", "Éloïse"));
noms.sort(collateur);                        // [Agathe, Éloïse, émile, Zoé]

boolean memeNom = collateur.compare("Elise", "élise") == 0; // true
```

Un `Collator` est un `Comparator<Object>`, donc utilisable directement avec `sort` ou `Comparator.comparing(Client::nom, collateur)`. Il n'est pas sûr entre fils d'exécution : on en crée un par usage ou par fil, plutôt qu'une constante partagée.

## Expressions régulières en survol

Java n'a pas de littéral d'expression régulière comme `/^CMD-\d+$/`. On compile un `Pattern` à partir d'une chaîne, ce qui impose de doubler les barres obliques inverses, puis on obtient un `Matcher` pour une chaîne donnée.

```java
private static final Pattern REFERENCE = Pattern.compile("^CMD-(?<annee>\\d{4})-(?<numero>\\d+)$");

Matcher m = REFERENCE.matcher("CMD-2026-0042");
if (m.matches()) {                           // toute la chaîne doit correspondre
    String annee = m.group("annee");         // "2026"
    int numero = Integer.parseInt(m.group("numero")); // 42
}

Matcher dansTexte = Pattern.compile("\\d+").matcher("3 colis, 12 articles");
while (dansTexte.find()) {                   // occurrences successives, comme matchAll en JS
    System.out.println(dansTexte.group());
}
```

`matches` exige que toute la chaîne corresponde, `find` cherche l'occurrence suivante. Compiler un `Pattern` est coûteux : on le déclare en constante, car il est immuable et sûr entre fils. Les raccourcis `String.matches`, `replaceAll` et `split` recompilent l'expression à chaque appel, ce qui compte dans une boucle. Les blocs de texte du chapitre 13 ne simplifient pas l'échappement, mais permettent de commenter les expressions longues avec le drapeau `Pattern.COMMENTS`.

## BigDecimal : pourquoi ne jamais calculer un montant en double

`double` est un nombre à virgule flottante binaire, identique au `number` de JavaScript. Il ne peut pas représenter exactement `0.1`, et les erreurs d'arrondi s'accumulent.

```java
System.out.println(0.1 + 0.2);                    // 0.30000000000000004
System.out.println(1.10 * 3);                     // 3.3000000000000003

BigDecimal a = new BigDecimal("0.1");
BigDecimal b = new BigDecimal("0.2");
System.out.println(a.add(b));                     // 0.3

System.out.println(new BigDecimal(0.1));          // 0.1000000000000000055511151231257827021181583404541015625
System.out.println(BigDecimal.valueOf(0.1));      // 0.1
```

`BigDecimal` représente un nombre décimal exact : un entier de taille arbitraire et une **échelle**, le nombre de chiffres après la virgule. On le construit toujours depuis une `String`, ou avec `BigDecimal.valueOf` pour un `long` ou un `double` déjà arrondi : le constructeur qui reçoit un `double` capture fidèlement l'erreur binaire, comme le montre l'exemple. Les opérateurs `+`, `-` et `*` ne s'appliquent pas : on utilise `add`, `subtract`, `multiply`, `negate` et `abs`, et comme `BigDecimal` est immuable, chaque opération renvoie un nouvel objet qu'il faut récupérer. Les constantes `BigDecimal.ZERO`, `ONE` et `TEN` évitent des constructions inutiles.

JavaScript n'a pas de type décimal natif. Une proposition d'ajout est à l'étude au TC39 à un stade précoce ; en attendant, on calcule en centimes entiers ou avec une bibliothèque. Par conséquent, un montant envoyé dans une API JSON sous forme de nombre est relu comme un `number` binaire côté navigateur : pour les montants qui seront recalculés côté client, on préfère souvent une chaîne (`"59.97"`) ou un entier en centimes.

## Échelle, arrondis et division

Chaque opération détermine l'échelle de son résultat. Une addition prend l'échelle la plus grande, une multiplication additionne les échelles : un prix à deux décimales multiplié par un taux de TVA à deux décimales donne quatre décimales. On arrondit explicitement avec `setScale` et un `RoundingMode`.

```java
BigDecimal prixHt = new BigDecimal("19.99");
BigDecimal tva = prixHt.multiply(new BigDecimal("0.21"));       // 4.1979 (échelle 4)
BigDecimal tvaArrondie = tva.setScale(2, RoundingMode.HALF_UP);  // 4.20

new BigDecimal("2.345").setScale(2, RoundingMode.HALF_UP);       // 2.35
new BigDecimal("2.345").setScale(2, RoundingMode.HALF_EVEN);     // 2.34 : vers le chiffre pair
new BigDecimal("2.355").setScale(2, RoundingMode.HALF_EVEN);     // 2.36
new BigDecimal("2.345").setScale(2);                             // ArithmeticException : arrondi nécessaire
```

`HALF_UP` est l'arrondi scolaire : un 5 arrondit vers le haut, en valeur absolue. `HALF_EVEN`, dit arrondi bancaire, arrondit un 5 vers le chiffre pair voisin : sur un grand nombre d'opérations, les arrondis vers le haut et vers le bas se compensent, ce qui évite un biais systématique dans les cumuls. Le choix n'est pas technique mais métier, souvent fixé par une réglementation ou un contrat : on le documente et on le centralise. `setScale` sans mode d'arrondi lève une `ArithmeticException` si des chiffres significatifs seraient perdus, ce qui protège contre les arrondis involontaires.

La division demande une attention particulière, car un quotient peut avoir une infinité de décimales.

```java
BigDecimal total = new BigDecimal("100");
total.divide(new BigDecimal("3"));                               // ArithmeticException : développement infini
BigDecimal part = total.divide(new BigDecimal("3"), 2, RoundingMode.HALF_EVEN); // 33.33
BigDecimal precis = total.divide(new BigDecimal("3"), MathContext.DECIMAL128);  // 34 chiffres significatifs
```

`divide` sans échelle ni mode d'arrondi lève une `ArithmeticException` dès que le résultat n'est pas représentable exactement, ce qui arrive constamment avec des données réelles. On passe donc toujours une échelle et un `RoundingMode`, ou un `MathContext` qui fixe le nombre de chiffres significatifs. Le code ancien utilise des constantes entières comme `BigDecimal.ROUND_HALF_UP`, dépréciées depuis Java 9 au profit de l'enum `RoundingMode`.

## Comparer et afficher un BigDecimal

`equals` sur un `BigDecimal` compare la valeur **et** l'échelle. `2.0` et `2.00` sont donc différents pour `equals`, alors que `compareTo` les considère égaux.

```java
BigDecimal x = new BigDecimal("2.0");
BigDecimal y = new BigDecimal("2.00");
x.equals(y);                    // false : échelles différentes
x.compareTo(y) == 0;            // true : même valeur
total.compareTo(BigDecimal.ZERO) > 0;   // total strictement positif
total.signum() > 0;             // même chose, plus court
```

On compare donc toujours les montants avec `compareTo` ou `signum`. Cette incohérence entre `equals` et `compareTo` a des conséquences sur les collections : un `HashSet` contenant `2.0` et `2.00` a deux éléments, un `TreeSet` un seul. Le chapitre 12 détaille ce contrat. Pour une clé, on normalise avec `stripTrailingZeros()` ou avec une échelle fixe.

Pour l'affichage, `toString` peut produire une notation scientifique (`1E+3`) : `toPlainString` l'évite, mais pour un utilisateur, on passe par `NumberFormat`, l'équivalent de `Intl.NumberFormat`.

```java
NumberFormat euros = NumberFormat.getCurrencyInstance(Locale.of("fr", "BE"));
String affiche = euros.format(new BigDecimal("1234.56"));    // "1 234,56 €"

NumberFormat pourcent = NumberFormat.getPercentInstance(Locale.FRENCH);
pourcent.format(new BigDecimal("0.21"));                       // "21 %"
```

```typescript
new Intl.NumberFormat("fr-BE", { style: "currency", currency: "EUR" }).format(1234.56); // "1 234,56 €"
```

Les séparateurs produits sont des espaces insécables, dont une espace fine insécable pour les milliers dans les JDK récents : un test qui compare le résultat à une chaîne tapée avec des espaces ordinaires échoue. Comme `Collator`, `NumberFormat` n'est pas sûr entre fils d'exécution et ne se partage pas en constante. Pour lire une saisie utilisateur, on préfère valider et convertir la chaîne vers `BigDecimal` explicitement plutôt que de parser un affichage localisé.

<aside class="key-takeaways">

Une `String` Java est immuable comme en JavaScript, mais se compare avec `equals` et jamais avec `==` ; dans une boucle, on construit le texte avec `StringBuilder`, `String.join` ou `Collectors.joining`. `strip` et `isBlank` remplacent les vieilles méthodes, `replace` remplace littéralement toutes les occurrences, et `split` et `replaceAll` attendent une expression régulière, d'où les pièges du point et de la barre verticale et la suppression des champs vides finaux. Un `char` est une unité UTF-16, si bien qu'un emoji compte pour deux : on parcourt le texte avec `codePoints()`, on convertit la casse avec `Locale.ROOT` et on trie pour l'affichage avec un `Collator`. Les montants se calculent en `BigDecimal` construit depuis une `String`, avec `add` et `multiply`, puis un `setScale` et un `RoundingMode` explicites, `HALF_UP` ou `HALF_EVEN` selon la règle métier. `divide` exige une échelle et un mode d'arrondi sous peine d'`ArithmeticException`, et l'on compare avec `compareTo` car `equals` tient compte de l'échelle. Enfin, `NumberFormat` avec une `Locale` produit l'affichage « 1 234,56 € » comme `Intl.NumberFormat`.

</aside>
