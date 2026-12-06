---
book: "java"
number: 7
title: "Interfaces, classes abstraites et héritage"
goal: "Choisir entre interface, classe abstraite et héritage, et utiliser les méthodes default et les classes sealed."
part: "Le langage vu depuis TypeScript"
---

Avec le typage nominal décrit au chapitre 5, les relations entre types ne se déduisent pas : elles se déclarent. Java offre trois outils pour cela. L'**interface** décrit un contrat qu'une classe s'engage à remplir. La **classe abstraite** fournit une implémentation partielle que des sous-classes complètent. L'**héritage** permet à une classe d'en prolonger une autre. Java 17 a ajouté un quatrième outil, les **types scellés**, qui ferment la liste des implémentations possibles et rapprochent Java des unions discriminées de TypeScript. Ce chapitre décrit ces outils, quand choisir l'un ou l'autre, et comment les interfaces permettent de séparer le cœur d'une application de ses détails techniques, une idée au centre de l'architecture ports et adapters.

## Les interfaces

Une interface déclare des méthodes sans les implémenter. Une classe qui l'implémente s'engage à fournir chacune de ces méthodes, et le compilateur le vérifie.

```java
public interface Notificateur {
    void envoyer(String destinataire, String message);
}

public class NotificateurEmail implements Notificateur {

    private final ClientSmtp smtp;

    public NotificateurEmail(ClientSmtp smtp) {
        this.smtp = smtp;
    }

    @Override
    public void envoyer(String destinataire, String message) {
        smtp.envoyer(destinataire, "Information", message);
    }
}
```

Les méthodes d'une interface sont implicitement publiques et abstraites. L'annotation `@Override` sur l'implémentation est facultative mais vivement recommandée : elle demande au compilateur de vérifier que la méthode correspond bien à une méthode du contrat, et signale une faute de frappe dans le nom ou une erreur de paramètre. Une classe peut implémenter plusieurs interfaces à la fois : `class NotificateurEmail implements Notificateur, AutoCloseable`.

Une variable peut avoir pour type une interface. Elle accepte alors n'importe quel objet dont la classe l'implémente, et l'appel `notificateur.envoyer(...)` exécute la méthode de la classe réelle de l'objet. C'est le **polymorphisme** : le code appelant ne connaît que le contrat.

Depuis Java 8, une interface peut aussi contenir des **méthodes par défaut**, avec le mot-clé `default`, qui fournissent une implémentation que les classes peuvent garder ou redéfinir. Elles ont été introduites pour faire évoluer des interfaces existantes sans casser toutes leurs implémentations, et c'est ainsi que `Iterable`, et donc `List`, a reçu la méthode `forEach`. Une interface peut aussi contenir des méthodes statiques, comme les méthodes de fabrique `List.of`, et depuis Java 9 des méthodes privées qui factorisent le code des méthodes par défaut. Elle ne peut en revanche pas avoir de champs d'instance : pas d'état.

## Dépendre d'une interface plutôt que d'une classe

L'usage le plus important des interfaces n'est pas technique mais architectural. Considérons un service qui confirme une commande et prévient le client.

```java
public class ConfirmationCommande {

    private final Notificateur notificateur;

    public ConfirmationCommande(Notificateur notificateur) {
        this.notificateur = notificateur;
    }

    public void confirmer(Commande commande) {
        commande.confirmer();
        notificateur.envoyer(commande.emailClient(), "Votre commande est confirmée.");
    }
}
```

Le service ne connaît que l'interface `Notificateur`. Il ignore si le message part par courriel, par SMS ou vers une file de messages, et on peut changer de technique sans le modifier. Dans un test, on lui passe une implémentation factice qui se contente d'enregistrer les messages, sans serveur de courriel.

```java
class NotificateurEnMemoire implements Notificateur {

    final List<String> envoyes = new ArrayList<>();

    @Override
    public void envoyer(String destinataire, String message) {
        envoyes.add(destinataire + " : " + message);
    }
}
```

Cette séparation porte un nom en architecture. L'interface, définie par le cœur de l'application selon ses propres besoins, est un **port**. La classe qui la réalise avec une technologie précise, ici le courriel, est un **adapter**. Une application construite ainsi garde son code métier indépendant des bases de données, des API externes et des frameworks, qui se branchent sur ses ports. C'est l'architecture **ports et adapters**, aussi appelée architecture hexagonale, que le livre consacré à Spring Boot met en œuvre dans une application complète. L'analogie front-end la plus proche est celle d'un composant qui reçoit un client d'API par ses props ou par un contexte au lieu d'importer directement `fetch` : on peut lui en fournir un autre dans les tests ou dans Storybook.

## Les classes abstraites

Une classe abstraite, déclarée avec `abstract`, ne peut pas être instanciée. Elle peut contenir des champs, des constructeurs et des méthodes complètes, mais aussi des méthodes abstraites, sans corps, que ses sous-classes doivent implémenter. Elle convient quand plusieurs classes partagent un état et une partie de leur comportement.

```java
public abstract class Export {

    private final String nomFichier;

    protected Export(String nomFichier) {
        this.nomFichier = nomFichier;
    }

    public final byte[] produire(List<Commande> commandes) {
        var contenu = new StringBuilder(entete());
        commandes.forEach(commande -> contenu.append(ligne(commande)));
        return contenu.toString().getBytes(StandardCharsets.UTF_8);
    }

    protected abstract String entete();

    protected abstract String ligne(Commande commande);
}
```

La méthode `produire` fixe l'algorithme général et laisse les sous-classes fournir les étapes variables, `entete` et `ligne`. C'est le patron **Template Method**. La méthode est déclarée `final` pour qu'aucune sous-classe ne modifie l'algorithme lui-même.

## L'héritage

Une classe en prolonge une autre avec `extends`. Elle hérite de ses champs et méthodes accessibles, peut en ajouter et peut **redéfinir** des méthodes, toujours avec `@Override`. Le constructeur de la sous-classe appelle celui de la classe parente avec `super(...)`.

```java
public class ExportCsv extends Export {

    public ExportCsv() {
        super("commandes.csv");
    }

    @Override
    protected String entete() {
        return "numero;client;montant\n";
    }

    @Override
    protected String ligne(Commande commande) {
        return commande.numero() + ";" + commande.client() + ";" + commande.montant() + "\n";
    }
}
```

Java n'autorise l'héritage que d'**une seule classe**, mais l'implémentation d'autant d'interfaces qu'on veut. Le mot-clé `super` sert aussi à appeler la version parente d'une méthode redéfinie : `super.toString()`. Historiquement, l'appel à `super(...)` devait être la toute première instruction du constructeur ; depuis Java 25, on peut placer avant lui des instructions qui n'utilisent pas l'objet en construction, comme la validation des paramètres.

L'héritage est l'outil le plus puissant et le plus dangereux des trois. Une sous-classe dépend des détails internes de sa classe parente, et une modification anodine du parent peut casser ses descendants : c'est le problème de la classe de base fragile. La recommandation classique est de **préférer la composition à l'héritage** : plutôt qu'hériter d'une classe pour réutiliser son code, on la reçoit en champ et on lui délègue le travail. Les développeurs React connaissent ce principe : la documentation de React l'a toujours recommandé pour les composants, et l'héritage entre composants y est quasiment inexistant.

## Interface ou classe abstraite ?

| Critère | Interface | Classe abstraite |
| --- | --- | --- |
| Nombre par classe | plusieurs | une seule |
| État, champs d'instance | non | oui |
| Constructeur | non | oui |
| Implémentation partagée | méthodes par défaut | méthodes complètes |
| Usage typique | contrat, port, capacité | base commune avec état, Template Method |

Par défaut, on commence par une interface. On passe à une classe abstraite seulement quand plusieurs implémentations partagent vraiment de l'état et du code.

## Les types scellés

Une interface classique est ouverte : n'importe quelle classe peut l'implémenter, y compris dans un autre module. Parfois, on veut au contraire une liste fermée de variantes, comme les moyens de paiement acceptés par une boutique. En TypeScript, on écrirait une union discriminée. En Java, depuis la version 17, on déclare un **type scellé**.

```java
public sealed interface MoyenPaiement permits Carte, Virement, Bancontact {}

public record Carte(String numeroMasque, YearMonth expiration) implements MoyenPaiement {}
public record Virement(String iban) implements MoyenPaiement {}
public record Bancontact(String identifiantTransaction) implements MoyenPaiement {}
```

La clause `permits` liste les seuls sous-types autorisés. Chacun doit être `final`, `sealed` à son tour ou explicitement `non-sealed` ; les records sont implicitement finaux. Le compilateur connaît donc toutes les variantes possibles et peut vérifier qu'un `switch` les traite toutes, exactement comme TypeScript vérifie l'exhaustivité d'un `switch` sur une union discriminée. Ajouter une quatrième variante provoque une erreur de compilation à chaque `switch` qui l'ignore. Le chapitre 13 montre ce `switch` en détail. Interfaces scellées et records forment ensemble ce qu'on appelle des **types algébriques**, et remplacent avantageusement de longues chaînes de `instanceof`.

## Les conflits de méthodes par défaut

Une classe qui implémente deux interfaces définissant la même méthode par défaut doit lever l'ambiguïté en la redéfinissant elle-même. Elle peut alors choisir l'une des versions avec la syntaxe `NomInterface.super.methode()`. Le compilateur refuse le code tant que le conflit n'est pas résolu : Java ne choisit jamais arbitrairement.

<aside class="key-takeaways">

Une interface est un contrat qu'une classe déclare implémenter ; une classe peut en implémenter plusieurs, et une interface peut proposer des méthodes par défaut mais pas d'état. Faire dépendre le code d'interfaces plutôt que de classes concrètes permet de changer d'implémentation et de tester avec des versions factices : l'interface définie par le cœur de l'application est un port, son implémentation technique un adapter. Une classe abstraite partage état et code entre sous-classes, par exemple avec le patron Template Method. L'héritage se limite à une classe parente et rend les sous-classes fragiles : on lui préfère la composition. Les types scellés ferment la liste des implémentations et permettent des `switch` exhaustifs, comme les unions discriminées de TypeScript.

</aside>
