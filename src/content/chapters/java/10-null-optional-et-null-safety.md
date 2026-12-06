---
book: "java"
number: 10
title: "null, Optional et null-safety"
goal: "Gérer l'absence de valeur sans strictNullChecks : Optional, annotations JSpecify et bonnes pratiques."
part: "Le langage vu depuis TypeScript"
---

Avec l'option `strictNullChecks`, TypeScript distingue un `string` d'un `string | null` et refuse d'appeler une méthode sur une valeur qui pourrait être nulle. On s'y habitue vite, au point d'oublier qu'une grande partie des erreurs JavaScript venaient autrefois d'un `undefined is not a function`. Java n'a rien d'équivalent dans son système de types : toute variable de type référence peut valoir `null`, et le compilateur ne dit rien. L'erreur se révèle à l'exécution, sous forme de `NullPointerException`, l'exception la plus célèbre de Java. Son inventeur, Tony Hoare, a lui-même qualifié la référence nulle d'erreur à un milliard de dollars. Ce chapitre présente les outils dont dispose un développeur Java pour vivre avec : la classe `Optional`, des pratiques de conception, et les annotations de nullabilité qui, couplées à un outil d'analyse, offrent enfin une vérification proche de celle de TypeScript.

## La NullPointerException

Appeler une méthode ou lire un champ sur une référence nulle lève une `NullPointerException`, souvent abrégée NPE.

```java
String ville = commande.client().adresse().ville();
```

Si le client n'a pas d'adresse, cette ligne échoue. Pendant longtemps, le message d'erreur se contentait d'indiquer la ligne, sans dire quel maillon de la chaîne était nul. Depuis Java 14, et par défaut depuis Java 15, la JVM produit des messages explicites, comme « Cannot invoke "Adresse.ville()" because the return value of "Client.adresse()" is null », qui désignent précisément le coupable.

Java n'a ni opérateur de chaînage optionnel comme `?.`, ni opérateur de coalescence comme `??`. Pour écrire l'équivalent de `commande.client()?.adresse()?.ville() ?? "Inconnue"`, il faut soit des tests explicites, soit `Optional`, présenté plus loin. Quelques méthodes de la classe `Objects` couvrent les cas simples : `Objects.requireNonNull(valeur, "message")` lève une exception claire si la valeur est nulle, et `Objects.requireNonNullElse(valeur, parDefaut)` remplace une valeur nulle par une valeur par défaut, comme `??`.

## Optional

`Optional<T>`, introduit en Java 8, est un conteneur qui contient soit une valeur, soit rien. Il rend l'absence explicite dans la signature d'une méthode : une méthode qui renvoie `Optional<Client>` annonce clairement qu'il peut ne pas y avoir de client, et oblige l'appelant à traiter ce cas.

```java
public Optional<Client> trouverParEmail(String email) {
    return Optional.ofNullable(clientsParEmail.get(email));
}
```

On crée un `Optional` avec `Optional.of(valeur)` quand la valeur est certainement présente, `Optional.ofNullable(valeur)` quand elle peut être nulle, et `Optional.empty()` pour l'absence. On le consomme ensuite de façon fonctionnelle, comme une collection d'au plus un élément.

```java
String ville = trouverParEmail(email)
        .map(Client::adresse)
        .map(Adresse::ville)
        .orElse("Inconnue");
```

Cette chaîne est l'équivalent exact de `client?.adresse?.ville ?? "Inconnue"`. `map` transforme la valeur si elle est présente, et un `null` renvoyé par la transformation donne un `Optional` vide. `flatMap` s'utilise quand la transformation renvoie elle-même un `Optional`. `filter` vide l'`Optional` si la valeur ne satisfait pas une condition. Pour en sortir, plusieurs méthodes existent.

- `orElse(valeurParDefaut)` renvoie la valeur ou la valeur par défaut. Attention, la valeur par défaut est toujours calculée, même si elle n'est pas utilisée.
- `orElseGet(() -> calculer())` ne calcule la valeur par défaut que si nécessaire. On la préfère dès que le calcul a un coût, comme un appel à une base.
- `orElseThrow()` renvoie la valeur ou lève une `NoSuchElementException` ; une variante accepte une fonction qui fournit l'exception à lever, comme `orElseThrow(() -> new ClientIntrouvable(email))`.
- `ifPresent(action)` et `ifPresentOrElse(action, alternative)` exécutent du code selon la présence de la valeur.

La méthode `get()` renvoie la valeur ou lève une exception si l'`Optional` est vide. L'appeler sans vérification revient à réintroduire le problème qu'`Optional` devait résoudre : on lui préfère `orElseThrow()`, qui dit la même chose de façon explicite.

## Bien utiliser Optional

`Optional` a été conçu dans un but précis : servir de **type de retour** pour une méthode qui peut ne rien trouver. Ses concepteurs déconseillent les autres usages.

- **Pas en champ.** Un champ `Optional<String>` alourdit la classe et n'est pas sérialisable ; un champ simplement nullable, privé et bien documenté, suffit.
- **Pas en paramètre.** Une méthode qui reçoit un `Optional` oblige l'appelant à l'emballer. On préfère une surcharge sans le paramètre, ou un paramètre nullable.
- **Pas pour les collections.** Une méthode qui renvoie une liste renvoie une liste vide quand il n'y a rien, jamais `null` ni `Optional<List<...>>`.
- **Jamais nul lui-même.** Une méthode qui renvoie `Optional` ne renvoie jamais `null` : ce serait le pire des deux mondes.

On retrouve `Optional` dans de nombreuses API : `Stream.findFirst()`, `Stream.max()`, et dans Spring Data, où `findById(id)` renvoie un `Optional`. Des variantes spécialisées, `OptionalInt`, `OptionalLong` et `OptionalDouble`, évitent l'autoboxing pour les valeurs numériques.

## Concevoir pour éviter null

Les meilleurs remèdes contre `null` sont des choix de conception, appliqués de façon systématique.

- **Valider aux frontières.** Les constructeurs et les méthodes publiques rejettent les `null` inattendus avec `Objects.requireNonNull`. Un objet construit est alors complet, et le code qui l'utilise n'a pas à se méfier. Les records et leurs constructeurs compacts, présentés au chapitre 8, s'y prêtent particulièrement bien.
- **Des collections vides plutôt que nulles.** `List.of()` et les collections vides éliminent une source majeure de tests défensifs.
- **Des valeurs par défaut explicites.** Un statut `INCONNU` dans une enum ou un objet neutre qui ne fait rien, appelé objet nul, remplacent souvent avantageusement une référence nulle.
- **Optional pour les retours.** Les méthodes qui peuvent ne rien trouver le disent dans leur type.

## Les annotations de nullabilité

Ces pratiques reposent sur la discipline. Pour obtenir une vérification par l'outillage, comme avec `strictNullChecks`, Java s'appuie sur des **annotations de nullabilité** : on marque ce qui peut être nul, et un outil d'analyse vérifie le reste. Pendant des années, plusieurs jeux d'annotations concurrents ont coexisté, proposés par JetBrains, par Spring, par d'anciennes spécifications ou par des outils d'analyse, ce qui rendait l'ensemble confus. **JSpecify**, publié en version 1.0 en 2024 par un groupe réunissant les principaux acteurs de l'écosystème, a mis fin à cette dispersion avec un standard commun.

```java
@NullMarked
package be.exemple.boutique;

import org.jspecify.annotations.NullMarked;
```

```java
public class ServiceClient {

    public @Nullable Client chercher(String email) { /* ... */ }

    public String nomAffiche(Client client) {
        return client.prenom() + " " + client.nom();
    }
}
```

L'annotation `@NullMarked`, posée sur un paquet ou une classe, change la règle par défaut : dans cette portée, tout type est considéré comme **non nul** sauf s'il est explicitement annoté `@Nullable`. C'est exactement le modèle de TypeScript strict, où `string` exclut `null` et où il faut écrire `string | null` pour l'accepter. Ici, `chercher` peut renvoyer `null`, alors que `nomAffiche` exige un client non nul.

Les annotations seules ne font rien à l'exécution : il faut un outil qui les lise. IntelliJ IDEA les comprend et souligne les déréférencements dangereux dans l'éditeur. Pour une vérification bloquante, un analyseur comme **NullAway**, qui s'intègre au compilateur, fait échouer le build quand on appelle une méthode sur une valeur `@Nullable` sans l'avoir testée, ou qu'on passe une valeur potentiellement nulle là où une valeur non nulle est attendue. On obtient alors une sécurité très proche de celle de TypeScript.

L'écosystème a largement adopté JSpecify. Spring Framework 7 et Spring Boot 4 annotent toutes leurs API avec, ce qui permet à l'IDE et aux outils de savoir précisément quelles méthodes de Spring peuvent renvoyer `null`. Kotlin lit aussi ces annotations et traduit les types Java en types nullables ou non nuls de son propre système. Des travaux sont en cours pour intégrer un jour la nullabilité dans le langage lui-même, mais en attendant, `@NullMarked` et un analyseur constituent la meilleure approximation.

## Une stratégie cohérente

Dans un projet moderne, ces outils se combinent. Le code est `@NullMarked` par paquet, les rares valeurs nullables sont annotées, un analyseur vérifie le tout au build. Les méthodes de recherche renvoient des `Optional`, les collections ne sont jamais nulles, et les constructeurs valident leurs paramètres. Dans un projet existant qui n'utilise pas ces annotations, on applique au moins les pratiques de conception, et on lit avec attention les messages de `NullPointerException`, qui désignent désormais précisément la référence en cause.

<aside class="key-takeaways">

En Java, toute référence peut valoir `null`, et le compilateur ne le vérifie pas : l'erreur arrive à l'exécution sous forme de `NullPointerException`, dont les messages désignent la référence nulle par défaut depuis Java 15. Il n'existe ni `?.` ni `??` ; `Optional` et ses méthodes `map`, `orElse`, `orElseGet` et `orElseThrow` jouent ce rôle. `Optional` sert de type de retour, jamais de champ, de paramètre ni de remplacement d'une collection vide. On évite `null` par la validation aux frontières, les collections vides et les valeurs par défaut explicites. Les annotations JSpecify, `@NullMarked` et `@Nullable`, vérifiées par l'IDE et par un analyseur comme NullAway, apportent une sécurité proche de `strictNullChecks`, et Spring 7 les utilise dans toutes ses API.

</aside>
