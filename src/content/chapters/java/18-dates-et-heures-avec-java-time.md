---
book: "java"
number: 18
title: "Dates et heures avec java.time"
goal: "Manipuler dates, heures, fuseaux et durées avec java.time, et reconnaître l'ancienne API Date."
part: "Collections et style fonctionnel"
---

Tout développeur front-end a un jour vu une date de livraison s'afficher avec un jour de décalage. La cause est presque toujours la même : `new Date("2026-12-05")` est interprétée comme minuit en UTC, puis affichée dans le fuseau du navigateur, qui peut tomber la veille. Les dates sont difficiles dans tous les langages, et l'objet `Date` de JavaScript, mutable, aux mois numérotés à partir de zéro et sans notion de date sans heure, n'aide pas. Java a connu exactement les mêmes problèmes avec ses classes historiques, puis les a réglés en Java 8 avec le paquet `java.time`, conçu à partir de l'expérience de la bibliothèque Joda-Time. Cette API distingue soigneusement un instant, une date de calendrier, une heure murale et un fuseau, et tous ses types sont immuables. Ce chapitre explique pourquoi abandonner l'ancienne API, présente les types de `java.time` et leurs équivalents côté JavaScript, les calculs de durées, le passage à l'heure d'été, le formatage, l'injection d'une horloge pour les tests, et les bons choix pour la base de données et les API JSON.

## L'héritage à éviter : Date, Calendar, SimpleDateFormat

Le code existant regorge de `java.util.Date`, de `Calendar` et de `SimpleDateFormat`. Ces classes ont des défauts graves.

- **`Date` porte mal son nom.** Elle représente un instant, un nombre de millisecondes depuis le 1er janvier 1970 en UTC, et non une date. Sa méthode `toString` l'affiche pourtant dans le fuseau par défaut de la machine, ce qui laisse croire qu'elle en contient un. Ses anciennes méthodes `getYear` et `getMonth`, dépréciées, renvoient l'année moins 1900 et un mois de 0 à 11.
- **Elles sont mutables.** `date.setTime(...)` ou `calendar.add(Calendar.DAY_OF_MONTH, 1)` modifient l'objet en place. Une date passée en paramètre ou renvoyée par un accesseur peut être modifiée par n'importe qui, ce qui oblige à des copies défensives partout, comme celles que décrit le chapitre 8.
- **`SimpleDateFormat` n'est pas sûr entre fils d'exécution.** Il garde un état interne pendant le formatage. Le partager dans une constante statique, ce qui semble naturel, produit dans un serveur des dates aléatoirement corrompues sous charge, un bug très difficile à reproduire.
- **Les dérivés SQL compliquent tout.** `java.sql.Date`, `java.sql.Time` et `java.sql.Timestamp` héritent de `java.util.Date` avec des comportements différents.

On ne crée plus ces objets dans du code neuf. Quand une API ancienne les impose, on convertit à la frontière et on travaille en `java.time` partout ailleurs.

```java
Instant instant = ancienneDate.toInstant();              // Date vers Instant
Date pourApiLegacy = Date.from(instant);                  // Instant vers Date
LocalDate dateSql = resultSet.getDate("echeance").toLocalDate(); // java.sql.Date vers LocalDate
```

## Le parallèle avec JavaScript et Temporal

Le `Date` de JavaScript partage la plupart de ces défauts : il est mutable (`setDate` modifie l'objet), numérote les mois à partir de zéro, et représente un instant tout en s'affichant dans le fuseau local. C'est pourquoi les projets front-end s'appuient sur date-fns, Luxon ou Day.js. La réponse standard est **Temporal**, une proposition du TC39 qui commence à être disponible dans les versions récentes de certains navigateurs. Son découpage est très proche de celui de `java.time`, ce qui rend la correspondance facile à mémoriser.

| Java (`java.time`) | Temporal | Représente |
| --- | --- | --- |
| `Instant` | `Temporal.Instant` | Un point précis sur la ligne du temps, en UTC |
| `LocalDate` | `Temporal.PlainDate` | Une date de calendrier sans heure ni fuseau |
| `LocalTime` | `Temporal.PlainTime` | Une heure murale sans date ni fuseau |
| `LocalDateTime` | `Temporal.PlainDateTime` | Une date et une heure sans fuseau |
| `ZonedDateTime` | `Temporal.ZonedDateTime` | Une date et une heure dans un fuseau nommé |
| `Duration` et `Period` | `Temporal.Duration` | Une quantité de temps |

Une différence notable : Temporal réunit en un seul type `Duration` ce que Java sépare en `Duration` et `Period`.

## Les types de java.time

Le choix du type est la décision la plus importante. Il dépend de ce que la donnée signifie dans le domaine.

```java
Instant paiementRecu = Instant.now();                              // 2026-12-05T09:30:12.345Z
LocalDate dateDeNaissance = LocalDate.of(1990, 4, 17);             // mois de 1 à 12
LocalTime ouvertureMagasin = LocalTime.of(9, 0);
LocalDateTime saisie = LocalDateTime.of(2026, 12, 5, 10, 30);
ZonedDateTime livraisonPrevue = ZonedDateTime.of(2026, 12, 8, 14, 0, 0, 0, ZoneId.of("Europe/Brussels"));
OffsetDateTime horodatageApi = OffsetDateTime.parse("2026-12-05T10:30:00+01:00");
```

- **`Instant`** est un instant absolu, indépendant de tout fuseau : le moment où un paiement a été reçu, où une commande a été créée, où un événement s'est produit. C'est le type des horodatages techniques.
- **`LocalDate`** est une date de calendrier : une date de naissance, une date d'échéance de facture, un jour férié. Elle ne correspond à aucun instant précis, car le 5 décembre ne commence pas au même moment à Bruxelles et à Montréal. C'est le type qui manque cruellement à JavaScript.
- **`LocalTime`** est une heure murale : l'heure d'ouverture d'un magasin, valable chaque jour.
- **`LocalDateTime`** combine les deux, sans fuseau. Ce n'est **pas** un instant : « le 5 décembre à 10 h 30 » ne désigne aucun moment précis tant qu'on ne sait pas où. On l'utilise rarement seul, le plus souvent comme étape de calcul.
- **`ZonedDateTime`** associe une date et une heure à un fuseau géographique (`ZoneId`) et à ses règles, heure d'été comprise. C'est le type des rendez-vous et des créneaux de livraison exprimés dans l'heure locale.
- **`OffsetDateTime`** associe une date et une heure à un décalage fixe par rapport à UTC (`+01:00`), sans connaître les règles du fuseau. C'est la forme qu'on lit dans les chaînes ISO 8601 et dans certaines colonnes de base de données.

Tous ces types sont immuables : chaque opération renvoie un nouvel objet. L'erreur la plus fréquente en venant de `Date` est d'ignorer le résultat.

```java
LocalDate echeance = LocalDate.of(2026, 12, 5);
echeance.plusDays(30);              // ne fait rien : le résultat est perdu
echeance = echeance.plusDays(30);   // correct
```

## Fuseaux horaires et conversions

Un `ZoneId` désigne un fuseau par son identifiant de la base IANA, comme `Europe/Brussels` ou `America/Montreal`, et connaît son historique de changements d'heure. Un `ZoneOffset` est un simple décalage fixe, comme `+01:00` ou `Z` pour UTC. On préfère toujours un `ZoneId` géographique pour représenter un lieu : le décalage de Bruxelles est `+01:00` en hiver et `+02:00` en été.

```java
ZoneId bruxelles = ZoneId.of("Europe/Brussels");

Instant creation = Instant.parse("2026-12-05T09:30:00Z");
ZonedDateTime aBruxelles = creation.atZone(bruxelles);           // 2026-12-05T10:30+01:00[Europe/Brussels]
LocalDate jourLocal = aBruxelles.toLocalDate();                  // 2026-12-05

ZonedDateTime aMontreal = aBruxelles.withZoneSameInstant(ZoneId.of("America/Montreal")); // 04:30 le même jour
Instant retour = LocalDateTime.of(2026, 12, 8, 14, 0).atZone(bruxelles).toInstant();
```

Les méthodes `now()` sans argument et les conversions implicites utilisent le fuseau par défaut de la JVM, qui dépend de la configuration de la machine. Un serveur est souvent réglé en UTC, un poste de développement en heure locale : le même code donne alors des résultats différents selon l'endroit où il tourne. On passe donc toujours le fuseau explicitement, ou mieux une horloge, comme on le verra plus loin.

## Duration, Period et calculs de calendrier

Java distingue deux sortes de quantités de temps. Une **`Duration`** est une durée physique exacte, en secondes et nanosecondes : le temps de traitement d'une requête, un délai d'expiration de session. Une **`Period`** est une quantité de calendrier, en années, mois et jours : un abonnement d'un mois, un délai de paiement de 30 jours, un âge.

```java
Duration expiration = Duration.ofMinutes(15);
Duration traitement = Duration.between(debut, fin);              // entre deux Instant
long millis = traitement.toMillis();

Period abonnement = Period.ofMonths(1);
Period age = Period.between(dateDeNaissance, LocalDate.of(2026, 12, 5)); // P36Y7M18D
long joursRestants = ChronoUnit.DAYS.between(LocalDate.now(clock), echeance);

LocalDate finDeMois = LocalDate.of(2026, 1, 31).plusMonths(1);   // 2026-02-28 : ajusté au dernier jour valide
LocalDate dernierJour = echeance.with(TemporalAdjusters.lastDayOfMonth());
LocalDate lundiSuivant = echeance.with(TemporalAdjusters.next(DayOfWeek.MONDAY));
```

La distinction n'est pas théorique : « un jour » ne dure pas toujours 24 heures, et « un mois » n'a pas un nombre fixe de jours. L'ajout d'un mois au 31 janvier donne le 28 février, et l'ajout d'un nouveau mois au 28 février donne le 28 mars, pas le 31 : pour des échéances mensuelles, on calcule toujours à partir de la date d'origine (`debut.plusMonths(n)`) plutôt que de cumuler. Les représentations textuelles suivent la norme ISO 8601 : `PT15M` pour quinze minutes, `P1M` pour un mois, `P30D` pour trente jours.

## Le passage à l'heure d'été

En Belgique, en 2026, on passe à l'heure d'été le dimanche 29 mars à 2 h, où les horloges sautent directement à 3 h, et on revient à l'heure d'hiver le dimanche 25 octobre à 3 h, où elles reviennent à 2 h. Le premier jour dure 23 heures, le second 25. `ZonedDateTime` applique ces règles automatiquement, à condition de connaître la différence entre ajouter une période et ajouter une durée.

```java
ZoneId bruxelles = ZoneId.of("Europe/Brussels");
ZonedDateTime samedi = ZonedDateTime.of(2026, 3, 28, 12, 0, 0, 0, bruxelles); // 12:00+01:00

ZonedDateTime plusUnJour = samedi.plusDays(1);                  // 2026-03-29T12:00+02:00 : même heure murale
ZonedDateTime plus24h = samedi.plus(Duration.ofHours(24));      // 2026-03-29T13:00+02:00 : 24 heures exactes
Duration ecart = Duration.between(samedi, plusUnJour);          // PT23H

// une heure qui n'existe pas : 2 h 30 le 29 mars
ZonedDateTime inexistante = ZonedDateTime.of(2026, 3, 29, 2, 30, 0, 0, bruxelles); // ajustée à 03:30+02:00

// une heure qui existe deux fois : 2 h 30 le 25 octobre
ZonedDateTime ambigue = ZonedDateTime.of(2026, 10, 25, 2, 30, 0, 0, bruxelles);   // 02:30+02:00 par défaut
ZonedDateTime secondePassage = ambigue.withLaterOffsetAtOverlap();               // 02:30+01:00
```

`plusDays` conserve l'heure murale, ce qu'on attend pour un rappel quotidien à 9 h. `plus(Duration)` ajoute un temps physique exact, ce qu'on attend pour une expiration. Pour une heure inexistante, Java la décale de la durée du saut ; pour une heure ambiguë, il retient par défaut le premier passage. C'est un argument fort pour planifier les traitements automatiques en `Instant` ou en UTC, et réserver `ZonedDateTime` à ce qui s'exprime en heure locale pour un humain.

## Formater et analyser avec DateTimeFormatter

Tous les types savent se convertir en chaîne ISO 8601 avec `toString()` et se relire avec `parse`. Pour d'autres formats, on utilise `DateTimeFormatter`, qui est immuable et sûr entre fils d'exécution : on peut, et on doit, le déclarer en constante.

```java
private static final DateTimeFormatter FORMAT_FACTURE =
        DateTimeFormatter.ofPattern("dd/MM/yyyy", Locale.FRENCH);
private static final DateTimeFormatter FORMAT_LONG =
        DateTimeFormatter.ofPattern("EEEE d MMMM yyyy", Locale.FRENCH);

LocalDate jour = LocalDate.parse("2026-12-05");                 // ISO par défaut
String court = jour.format(FORMAT_FACTURE);                     // "05/12/2026"
String enLettres = jour.format(FORMAT_LONG);                    // "samedi 5 décembre 2026"
LocalDate saisie = LocalDate.parse("24/12/2026", FORMAT_FACTURE); // DateTimeParseException si invalide

String iso = DateTimeFormatter.ISO_LOCAL_DATE.format(jour);     // "2026-12-05"
String localise = jour.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.LONG)
        .withLocale(Locale.of("fr", "BE")));                    // format long selon la locale
```

Les motifs ressemblent à ceux de date-fns, avec des pièges de casse : `MM` désigne le mois et `mm` les minutes, `HH` l'heure de 0 à 23 et `hh` l'heure de 1 à 12. Le plus traître est `YYYY`, qui désigne l'année de la semaine et non l'année civile : dans les derniers jours de décembre, il peut afficher l'année suivante. On écrit toujours `yyyy`. La `Locale` détermine la langue des noms de jours et de mois ; `Locale.of`, disponible depuis Java 19, remplace le constructeur `new Locale(...)` déprécié.

## Une horloge injectable pour les tests

Un code qui appelle `LocalDate.now()` ou `Instant.now()` directement dépend de l'heure réelle : impossible de tester proprement qu'une facture devient en retard après 30 jours, ou qu'une promotion expire à minuit. `java.time` prévoit une solution : toutes les méthodes `now` acceptent une `Clock`, que l'on injecte comme n'importe quelle dépendance.

```java
public class ServiceFacturation {

    private final Clock clock;

    public ServiceFacturation(Clock clock) {
        this.clock = clock;
    }

    public boolean estEnRetard(Facture facture) {
        return LocalDate.now(clock).isAfter(facture.echeance());
    }
}

// en production
var service = new ServiceFacturation(Clock.system(ZoneId.of("Europe/Brussels")));

// en test : horloge figée
Clock figee = Clock.fixed(Instant.parse("2026-12-05T10:00:00Z"), ZoneId.of("Europe/Brussels"));
var serviceDeTest = new ServiceFacturation(figee);
```

`Clock.fixed` fige le temps, `Clock.offset` décale une horloge existante pour simuler un avenir. L'interface `InstantSource`, apparue en Java 17, offre une abstraction plus réduite quand seul l'instant compte. Le chapitre 24 montre comment écrire ces tests, et le livre consacré à Spring Boot comment déclarer l'horloge comme un composant injectable. C'est l'équivalent, en plus simple, de `vi.useFakeTimers()` et `vi.setSystemTime()` côté Vitest.

## Quel type stocker en base et dans une API JSON

Les règles suivantes évitent la majorité des bugs de dates entre un serveur et une interface.

- **Un moment précis** (création, paiement, connexion) : `Instant` en Java, une colonne de type horodatage avec fuseau en base, comme `timestamp with time zone` dans PostgreSQL, et une chaîne ISO 8601 en UTC dans le JSON : `"2026-12-05T09:30:00Z"`. Selon le pilote de base de données, la colonne se lit en `Instant` ou en `OffsetDateTime`.
- **Une date de calendrier** (naissance, échéance, jour de livraison) : `LocalDate`, une colonne `date`, et une chaîne `"2026-12-05"` dans le JSON. On ne la transforme jamais en instant à minuit UTC : c'est précisément le bug du jour de décalage. Côté front-end, on évite donc `new Date("2026-12-05")`, interprétée en UTC, et on manipule la chaîne telle quelle ou une `Temporal.PlainDate`.
- **Un événement futur en heure locale** (un rendez-vous dans six mois) : on stocke la date et l'heure locales et l'identifiant de fuseau, car les règles d'heure d'été peuvent changer d'ici là, ce qui fausserait un instant calculé à l'avance.
- **`LocalDateTime` seul** est à proscrire pour représenter un moment : il perd l'information de fuseau, et l'interprétation dépend ensuite de la machine qui le lit.

Dans les API JSON, on préfère les chaînes ISO 8601 aux nombres de millisecondes depuis 1970 : elles sont lisibles dans les journaux et dans les outils réseau du navigateur, et elles distinguent naturellement une date d'un instant. Avec Jackson, la bibliothèque JSON la plus répandue, la prise en charge de `java.time` passe par un module dédié ; Spring Boot le configure pour produire de l'ISO 8601, comme le détaille le livre consacré à Spring Boot.

<aside class="key-takeaways">

`Date`, `Calendar` et `SimpleDateFormat` sont mutables, trompeurs et, pour le dernier, dangereux entre fils d'exécution : on les convertit à la frontière avec `toInstant` et `Date.from`. `java.time` sépare `Instant` (un moment), `LocalDate` (une date de calendrier), `LocalTime`, `LocalDateTime` (sans fuseau, donc pas un moment), `ZonedDateTime` (avec les règles d'un `ZoneId` comme `Europe/Brussels`) et `OffsetDateTime` (avec un décalage fixe), sur un découpage très proche de celui de Temporal. Tous ces types sont immuables, et il faut récupérer le résultat de chaque opération. `Duration` mesure un temps physique, `Period` une quantité de calendrier, et la différence devient visible lors du passage à l'heure d'été, où un jour dure 23 ou 25 heures. `DateTimeFormatter` est sûr entre fils, se déclare en constante, et ses motifs exigent `yyyy` plutôt que `YYYY`. Enfin, on injecte une `Clock` pour tester, et on échange les moments en ISO 8601 UTC et les dates en `"aaaa-mm-jj"`, sans jamais les confondre.

</aside>
