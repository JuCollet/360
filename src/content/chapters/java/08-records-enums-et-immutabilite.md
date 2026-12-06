---
book: "java"
number: 8
title: "Records, enums et immutabilité"
goal: "Modéliser des données immuables avec les records et des enums riches, l'équivalent des types et unions TypeScript."
part: "Le langage vu depuis TypeScript"
---

Un développeur React manipule des données immuables toute la journée. On ne modifie jamais un état directement : on crée un nouvel objet avec l'opérateur de propagation, `{ ...commande, statut: "payee" }`, et React compare les références pour savoir quoi rafraîchir. En TypeScript, on décrit ces données avec des `type` ou des `interface`, et on représente un ensemble fermé de valeurs par une union de chaînes littérales. Java a longtemps été bien plus verbeux pour tout cela : une simple structure de données demandait des dizaines de lignes de champs, de constructeur, d'accesseurs et de méthodes d'égalité. Les **records**, finalisés en Java 16, et les **enums**, présentes depuis Java 5 mais bien plus riches que leurs homologues TypeScript, ont changé la donne. Ce chapitre les présente, puis montre comment construire des objets réellement immuables.

## Les records

Un record déclare une structure de données immuable en une ligne.

```java
public record Adresse(String rue, String codePostal, String ville) {}
```

Cette déclaration suffit à générer un champ privé et final pour chaque composant, un constructeur qui les reçoit tous, appelé constructeur canonique, un accesseur par composant, et les méthodes `equals`, `hashCode` et `toString`. Les accesseurs portent le nom du composant, sans préfixe `get` : `adresse.ville()`. L'égalité est structurelle : deux adresses sont égales si tous leurs composants le sont, et `toString` produit une chaîne lisible comme `Adresse[rue=Rue Haute 12, codePostal=7800, ville=Ath]`. L'équivalent sous forme de classe classique demanderait une cinquantaine de lignes.

Un record reste une classe à part entière. Il peut avoir des méthodes, des méthodes statiques, des constantes, implémenter des interfaces et être générique. Il a aussi des limites voulues : il est implicitement `final`, ne peut hériter d'aucune classe, et ne peut pas déclarer d'autres champs d'instance que ses composants.

## Valider dans le constructeur compact

Un record doit, comme toute classe, garantir sa cohérence. Le **constructeur compact** permet de valider et de normaliser les composants sans répéter leur liste ni les affectations, que le compilateur ajoute à la fin.

```java
public record Email(String valeur) {

    public Email {
        Objects.requireNonNull(valeur, "valeur");
        valeur = valeur.strip().toLowerCase(Locale.ROOT);
        if (!valeur.contains("@")) {
            throw new IllegalArgumentException("Adresse invalide : " + valeur);
        }
    }

    public String domaine() {
        return valeur.substring(valeur.indexOf('@') + 1);
    }
}
```

Le paramètre `valeur` peut être réaffecté dans le constructeur compact : c'est la valeur normalisée qui est stockée. Un `Email` mal formé ne peut tout simplement pas exister.

## Objets valeur et obsession des primitifs

L'exemple de l'`Email` illustre une pratique importante. Représenter une adresse électronique, un montant, un code postal ou un identifiant par une simple `String` ou un `long` est tentant, mais chaque méthode qui en reçoit doit alors se demander si la valeur est valide, et rien n'empêche de passer un code postal là où un identifiant client est attendu. On appelle ce travers l'**obsession des primitifs**. Un petit record par concept métier, appelé **objet valeur**, règle les deux problèmes : la validation a lieu une seule fois à la construction, et le typage nominal du chapitre 5 empêche les confusions.

```java
public record Montant(BigDecimal valeur, Currency devise) {

    public Montant {
        Objects.requireNonNull(valeur, "valeur");
        Objects.requireNonNull(devise, "devise");
        if (valeur.signum() < 0) {
            throw new IllegalArgumentException("Montant négatif");
        }
    }

    public Montant plus(Montant autre) {
        if (!devise.equals(autre.devise)) {
            throw new IllegalArgumentException("Devises différentes");
        }
        return new Montant(valeur.add(autre.valeur), devise);
    }
}
```

La méthode `plus` ne modifie pas l'objet : elle en renvoie un nouveau. C'est le comportement attendu d'un objet immuable.

## Modifier un record : la copie

Java n'a pas d'opérateur de propagation. Pour obtenir une copie d'un record avec un composant différent, on appelle le constructeur avec les valeurs voulues. Quand l'opération est fréquente, on ajoute des méthodes de copie, souvent préfixées par `with` :

```java
public record Adresse(String rue, String codePostal, String ville) {

    public Adresse avecVille(String nouvelleVille) {
        return new Adresse(rue, codePostal, nouvelleVille);
    }
}
```

C'est l'équivalent explicite de `{ ...adresse, ville: "Mons" }`. Des propositions sont à l'étude pour ajouter une syntaxe dédiée au langage, mais on écrit pour l'instant ces méthodes à la main.

## Les enums

Une **enum** déclare un ensemble fermé de constantes. Elle remplace l'union de chaînes littérales de TypeScript, comme `"brouillon" | "envoyee" | "payee" | "annulee"`.

```java
public enum StatutCommande {
    BROUILLON, ENVOYEE, PAYEE, ANNULEE
}
```

Chaque constante est un objet unique, créé au chargement de la classe. On compare donc deux valeurs d'enum avec `==` sans risque. Les enums fournissent quelques méthodes utiles : `values()` renvoie toutes les constantes, `valueOf("PAYEE")` retrouve une constante par son nom et lève une exception si le nom est inconnu, `name()` renvoie le nom. Un `switch` sous forme d'expression sur une enum doit couvrir toutes les constantes, et le compilateur signale un oubli.

La grande différence avec TypeScript est qu'une enum Java est une vraie classe. Elle peut avoir des champs, un constructeur et des méthodes, ce qui permet de rattacher des données et du comportement à chaque constante.

```java
public enum StatutCommande {

    BROUILLON("Brouillon"),
    ENVOYEE("Envoyée"),
    PAYEE("Payée"),
    ANNULEE("Annulée");

    private final String libelle;

    StatutCommande(String libelle) {
        this.libelle = libelle;
    }

    public String libelle() {
        return libelle;
    }

    public boolean peutPasserA(StatutCommande suivant) {
        return switch (this) {
            case BROUILLON -> suivant == ENVOYEE || suivant == ANNULEE;
            case ENVOYEE -> suivant == PAYEE || suivant == ANNULEE;
            case PAYEE, ANNULEE -> false;
        };
    }
}
```

Les règles de transition vivent à côté des statuts, au lieu d'être dispersées dans le code qui les manipule. Pour des ensembles et des tables indexés par une enum, `EnumSet` et `EnumMap` sont des collections spécialisées très efficaces.

Un piège mérite d'être signalé : la méthode `ordinal()` renvoie la position de la constante dans la déclaration. Il ne faut jamais l'enregistrer en base de données ni l'envoyer dans une API, car insérer une nouvelle constante au milieu décalerait toutes les valeurs. On persiste le nom de la constante. Le livre consacré à Spring Boot y revient, car c'est précisément le comportement par défaut de JPA qu'il faut changer.

## Pourquoi l'immuabilité

Un objet **immuable** ne change jamais d'état après sa construction. Les développeurs React en connaissent déjà un avantage : on peut comparer deux versions par référence et savoir qu'une donnée reçue ne sera pas modifiée dans son dos. En Java, s'y ajoutent des avantages propres au langage.

- **La sûreté entre fils d'exécution.** Un objet immuable peut être partagé entre plusieurs fils sans aucune synchronisation, ce qui élimine une grande partie des difficultés décrites dans la partie IV.
- **Des clés fiables.** Un objet utilisé comme clé d'un `HashMap` ne doit pas changer après son insertion, sinon on ne le retrouve plus. Un record immuable est une clé idéale.
- **Des invariants garantis.** Si la validation a eu lieu dans le constructeur et que rien ne peut modifier l'objet ensuite, il reste valide pour toujours.

## Les pièges de l'immuabilité superficielle

Un record n'est immuable qu'en surface. Ses champs sont finaux, mais si un composant est lui-même un objet modifiable, comme une `ArrayList`, son contenu peut encore changer, depuis l'extérieur si l'appelant a gardé une référence vers la liste passée au constructeur.

```java
public record Commande(String numero, List<Ligne> lignes) {

    public Commande {
        lignes = List.copyOf(lignes);
    }
}
```

`List.copyOf` crée une copie immuable : toute tentative de modification lève une `UnsupportedOperationException`, et la liste d'origine peut évoluer sans affecter la commande. On appelle cette technique une **copie défensive**. Il faut distinguer les collections immuables, créées par `List.of`, `Set.of`, `Map.of` ou `List.copyOf`, des vues non modifiables comme `Collections.unmodifiableList(...)` : une vue interdit la modification à travers elle, mais reflète les changements de la liste sous-jacente. Le chapitre 15 revient sur ces collections.

## Records ou classes ?

Les records conviennent à tout ce qui est d'abord une donnée : les objets valeur, les DTO échangés avec une API, les résultats intermédiaires, les clés composites, les messages et événements. Une classe classique reste nécessaire pour un objet dont l'état évolue au cours de sa vie avec des règles, comme le panier du chapitre 6, ou quand un framework impose un objet modifiable avec un constructeur sans paramètre. C'est le cas des entités JPA, qui ne peuvent pas être des records : le livre consacré à Spring Boot montre comment combiner les deux.

<aside class="key-takeaways">

Un record déclare en une ligne une structure immuable dotée d'un constructeur, d'accesseurs nommés comme ses composants et de méthodes `equals`, `hashCode` et `toString` fondées sur ses valeurs ; son constructeur compact valide et normalise les données. Les records servent d'objets valeur, qui remplacent les chaînes et nombres bruts par des types métier valides par construction. Faute d'opérateur de propagation, on modifie un record en créant une copie, souvent par une méthode `avecX`. Une enum Java est une vraie classe à constantes uniques, qui peut porter données et comportement ; on n'enregistre jamais sa position ordinale. L'immuabilité facilite la concurrence, fiabilise les clés et garantit les invariants, à condition de faire des copies défensives des composants modifiables avec `List.copyOf`.

</aside>
