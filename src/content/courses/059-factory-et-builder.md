---
number: 59
title: "Factory et Builder"
goal: "Savoir quand encapsuler la création d'objets, et quand c'est inutile en JS."
part: "VI"
---

Créer un objet semble être l'opération la plus banale de la programmation : un appel à `new`, quelques arguments, et c'est fait. Pourtant, la création concentre souvent des décisions qui méritent d'être isolées : quelle classe instancier selon le contexte, comment garantir qu'un objet est valide dès sa naissance, comment construire un objet qui compte quinze paramètres dont la plupart sont facultatifs. Les patterns de création répondent à ces questions. Ce chapitre se concentre sur les deux plus utiles, Factory et Builder, en partant des problèmes qu'ils résolvent. Il montre leur forme en Java, où ils restent très courants, puis explique pourquoi JavaScript en rend une bonne partie inutile, et où ils gardent malgré tout leur intérêt, notamment dans les tests.

## Les problèmes de la création

Trois difficultés reviennent. La première est le **choix de la classe**. Un service de notification doit envoyer un message par courriel, par SMS ou par notification push selon les préférences de l'utilisateur. Si chaque appelant fait lui-même `new NotificateurSms(...)` après avoir testé la préférence, la logique de choix est dupliquée partout, et l'appelant dépend de toutes les classes concrètes.

La deuxième est la **validité**. Un constructeur Java ne peut pas avoir de nom, ne peut renvoyer qu'une instance de sa propre classe, et doit soit réussir, soit lever une exception. Quand la création implique une normalisation (une adresse électronique mise en minuscules), une vérification (un montant positif) ou la réutilisation d'instances existantes, le constructeur est un outil limité.

La troisième est la **complexité** : un objet avec de nombreux paramètres, dont certains facultatifs, produit des appels illisibles comme `new Requete("GET", url, null, null, 30, true, false, null)`, où plus personne ne sait quel argument correspond à quoi.

## La méthode de fabrique statique

La réponse la plus simple et la plus répandue en Java n'est pas un pattern du Gang of Four, mais une convention : la **méthode de fabrique statique**. Au lieu d'exposer le constructeur, la classe propose des méthodes statiques nommées qui créent les instances.

```java
public final class Email {
    private final String valeur;

    private Email(String valeur) { this.valeur = valeur; }

    public static Email of(String brut) {
        String normalise = brut.trim().toLowerCase();
        if (!normalise.matches("^[^@\\s]+@[^@\\s]+$")) {
            throw new EmailInvalide(brut);
        }
        return new Email(normalise);
    }
}

Montant prix = Montant.euros(19.90);
List<String> codes = List.of("A", "B");
Duration delai = Duration.ofSeconds(30);
```

Les avantages sont nombreux. La méthode porte un **nom** qui explique l'intention (`Montant.euros`, `Duration.ofSeconds`), ce qui permet plusieurs façons de créer un objet sans surcharger le constructeur. Elle peut **valider et normaliser** avant de construire, garantissant qu'aucun objet invalide n'existe : c'est la façon naturelle de créer les objets valeur du chapitre 51. Elle peut **réutiliser** des instances existantes, comme `Boolean.valueOf` ou un cache de petites valeurs. Enfin, elle peut renvoyer un **sous-type** caché : `List.of` renvoie une liste immuable dont la classe concrète n'est pas exposée. Les conventions de nommage du JDK sont devenues un vocabulaire partagé : `of` pour assembler des valeurs, `from` pour convertir, `valueOf`, `parse` pour lire un texte, `create` ou `newInstance` pour garantir une nouvelle instance.

## Factory : déléguer le choix de la classe

Quand le problème est de choisir quelle classe instancier, on isole ce choix dans une **fabrique** (Factory), un objet ou une fonction dont le seul rôle est de créer le bon objet à partir de paramètres.

```java
@Component
public class FabriqueNotificateur {
    private final ClientSms sms;
    private final ClientCourriel courriel;
    private final ClientPush push;

    public Notificateur pour(Canal canal) {
        return switch (canal) {
            case SMS      -> new NotificateurSms(sms);
            case COURRIEL -> new NotificateurCourriel(courriel);
            case PUSH     -> new NotificateurPush(push);
        };
    }
}
```

Le `switch` existe encore, mais il est à un seul endroit, et le reste du code ne manipule que l'interface `Notificateur`. On reconnaît la logique du registre du chapitre 57 : une fabrique sert souvent à choisir une stratégie. Le Gang of Four décrit deux variantes plus élaborées. Le **Factory Method** laisse une sous-classe décider de la classe concrète à créer, en redéfinissant une méthode de création. L'**Abstract Factory** fournit une famille d'objets cohérents (par exemple tous les composants d'un thème graphique, ou tous les clients d'un même fournisseur de cloud) derrière une interface unique, pour garantir qu'on ne mélange pas des objets de familles différentes. Ces deux variantes sont aujourd'hui rares dans le code applicatif, mais on les rencontre dans les frameworks et les bibliothèques.

## La fabrique et l'injection de dépendances

Un conteneur d'injection comme celui de Spring, présenté au chapitre 45, est en réalité une immense fabrique : il sait instancier chaque bean, résoudre ses dépendances et décider s'il faut une instance unique ou une nouvelle à chaque fois. Il remplace donc la plupart des fabriques écrites à la main pour les objets à longue durée de vie, comme les services et les dépôts.

Une fabrique explicite reste utile dans un cas précis : quand l'objet à créer dépend d'une **information connue seulement à l'exécution**, comme le canal choisi par l'utilisateur, un identifiant de locataire ou le format d'un fichier reçu. Le conteneur injecte alors la fabrique, qui détient les dépendances stables, et le code appelant lui fournit le paramètre variable. C'est la séparation à retenir : le conteneur s'occupe de l'assemblage au démarrage, la fabrique des décisions prises requête par requête.

## En JavaScript : la fonction fabrique

En JavaScript, une fonction qui renvoie un objet est une fabrique, sans classe ni cérémonie. Ce style est courant au point de servir de convention de nommage : `createStore`, `createContext`, `createBrowserRouter`, `createSlice`.

```javascript
function creerCompteur(depart = 0) {
  let valeur = depart; // privé grâce à la fermeture
  return {
    incrementer: () => ++valeur,
    lire: () => valeur,
  };
}

function creerNotificateur(canal: Canal): Notificateur {
  const fabriques = { sms: notifierParSms, courriel: notifierParCourriel, push: notifierParPush };
  return fabriques[canal];
}
```

La fonction fabrique offre ce que la méthode statique offrait en Java : un nom, une validation possible, la liberté de renvoyer n'importe quelle forme d'objet. Elle apporte en plus l'**encapsulation par fermeture** : la variable `valeur` est inaccessible de l'extérieur, sans besoin de champ privé. Elle évite aussi les pièges de `this` et de `new`. Pour les objets simples, une fabrique n'est même pas nécessaire : un objet littéral construit sur place suffit, et l'enrober dans une fonction n'ajoute rien.

## Builder : construire pas à pas

Le **Builder** répond au problème des objets complexes. Au lieu d'un constructeur à dix paramètres, on utilise un objet intermédiaire qui accumule les valeurs par des méthodes nommées, puis produit l'objet final par un appel à `build()`.

```java
Requete requete = Requete.builder()
    .methode("POST")
    .url("https://api.exemple.test/commandes")
    .entete("Content-Type", "application/json")
    .delai(Duration.ofSeconds(5))
    .build();
```

Chaque paramètre est nommé, l'ordre n'a pas d'importance, et les paramètres facultatifs prennent une valeur par défaut. Le pattern a aussi un intérêt pour la **validité** : l'objet final peut être immuable, avec tous ses champs `final`, et `build()` est l'endroit naturel pour vérifier la cohérence de l'ensemble (une URL obligatoire, un corps interdit pour une requête `GET`). On évite ainsi les objets construits vides puis complétés par des setters, qui passent par des états intermédiaires invalides. En Java, ce code répétitif est souvent généré par l'annotation `@Builder` de Lombok, et les records, pour les objets simples, réduisent encore le besoin.

## Pourquoi le Builder est souvent inutile en JavaScript

Le Builder compense une limite de Java : l'absence de paramètres nommés et de valeurs par défaut. JavaScript et TypeScript disposent des deux grâce aux objets littéraux et à la déstructuration. Un objet d'options remplit le rôle du Builder en une ligne :

```javascript
type OptionsRequete = { methode?: string; url: string; entetes?: Record<string, string>; delaiMs?: number };

function creerRequete({ methode = "GET", url, entetes = {}, delaiMs = 30000 }: OptionsRequete) {
  if (methode === "GET" && "corps" in entetes) throw new Error("Pas de corps en GET");
  return Object.freeze({ methode, url, entetes, delaiMs });
}

const requete = creerRequete({ url: "/commandes", methode: "POST", delaiMs: 5000 });
```

Les paramètres sont nommés, facultatifs, et TypeScript vérifie à la compilation que les champs obligatoires sont présents, ce qu'un Builder Java ne fait qu'à l'exécution. `Object.freeze` rend l'objet immuable. Le Builder garde son intérêt en JavaScript dans un cas : quand la construction est réellement **progressive** et conditionnelle, comme une requête SQL assemblée selon les filtres choisis (les query builders comme Knex), ou quand l'interface fluide améliore nettement la lecture d'une suite d'étapes.

## Le Builder dans les tests

Un usage du Builder reste précieux dans tous les langages : la **création de données de test**. Un test qui vérifie le calcul d'une remise a besoin d'une commande, mais seul le montant l'intéresse. Construire à la main une commande complète, avec un client, une adresse et des lignes, noie l'intention du test. Le **test data builder** fournit des valeurs par défaut valides et ne laisse au test que ce qui compte :

```javascript
const uneCommande = (surcharges: Partial<Commande> = {}): Commande => ({
  id: "cmd-1",
  client: unClient(),
  lignes: [uneLigne()],
  total: 100,
  statut: "en_attente",
  ...surcharges,
});

it("applique 10 % au-delà de 200 euros", () => {
  expect(remise(uneCommande({ total: 250 }))).toBe(25);
});
```

Le test lit comme sa spécification. Quand le modèle `Commande` gagne un champ obligatoire, seul le builder change, pas les centaines de tests. En Java, on écrit la même chose avec un Builder dont les champs ont des valeurs par défaut, ou avec un « object mother » qui fournit des objets prêts à l'emploi (`Commandes.enAttente()`).

## Pièges courants

Le premier piège est la **fabrique sans décision** : une classe `FabriqueClient` dont la seule méthode fait `return new Client(nom)` n'apporte qu'une indirection. Une fabrique se justifie quand elle choisit, valide, assemble ou cache quelque chose. Le deuxième est la **fabrique de fabriques** spéculative, symptôme classique du sur-design décrit au chapitre 56 : une Abstract Factory pour une seule famille d'objets n'a pas de raison d'être.

Le troisième concerne le Builder : un Builder pour un objet de deux ou trois champs alourdit le code sans rien apporter, et un Builder qui ne valide rien dans `build()` permet de produire des objets incomplets, en perdant le principal intérêt du pattern. Enfin, un Builder **mutable partagé** (réutilisé pour construire plusieurs objets) produit des surprises quand un champ positionné pour le premier objet se retrouve dans le second.

## Côté frontend

Le développeur React manipule des fabriques sans y penser. `createContext`, `createSlice`, `createBrowserRouter` ou `createTheme` sont des fonctions fabriques qui valident une configuration et renvoient un objet prêt à l'emploi. Une convention utile pour les bibliothèques de requêtes est la **fabrique de clés** : un objet qui centralise la création des clés de cache (`cleCommandes.liste(filtres)`, `cleCommandes.detail(id)`), pour que l'invalidation et la lecture utilisent toujours les mêmes clés.

Le Builder, lui, est quasiment absent du code de composants, car les props sont déjà un objet d'options avec des valeurs par défaut. On le retrouve surtout dans les tests, sous la forme de fonctions de fabrication de données factices avec surcharges, exactement comme `uneCommande` plus haut, et dans les outils de simulation d'API qui construisent des réponses réalistes à partir de quelques valeurs.

<aside class="key-takeaways">

La méthode de fabrique statique donne un nom à la création, valide et normalise avant de construire, réutilise des instances et cache les sous-types ; c'est la façon naturelle de créer des objets valeur. La Factory isole le choix de la classe à instancier en un seul endroit, souvent pour sélectionner une stratégie ; le conteneur d'injection la remplace pour les objets stables, mais elle reste utile quand la décision dépend d'une information connue à l'exécution. Le Builder construit pas à pas un objet complexe et immuable, avec validation dans `build()`. En JavaScript, la fonction fabrique et l'objet d'options avec valeurs par défaut rendent ces patterns légers ou inutiles, sauf pour les constructions progressives et les données de test, où le builder avec surcharges reste précieux.

</aside>
