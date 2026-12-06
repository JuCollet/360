---
book: "java"
number: 24
title: "Tests avec JUnit, AssertJ et Mockito"
goal: "Écrire des tests unitaires Java en transposant ses habitudes Vitest."
part: "Outillage et qualité"
---

Côté front-end, un test Vitest tient en quelques lignes : `describe` regroupe, `it` décrit un cas, `expect` vérifie, `vi.fn` et `vi.mock` remplacent ce qui gêne, et `vi.useFakeTimers` fige l'horloge. L'écosystème Java répartit ces rôles entre trois bibliothèques. **JUnit** est le framework de test et le moteur d'exécution, **AssertJ** fournit des assertions fluides, et **Mockito** crée des doublures. Ce trio est si répandu que le starter de test de Spring Boot l'inclut d'office. Ce chapitre transpose les habitudes de Vitest : organisation des fichiers et exécution, écriture et structuration des tests avec JUnit Jupiter, tests paramétrés, assertions AssertJ, doublures Mockito, puis les pratiques qui rendent les tests robustes : préférer des fakes pour les ports, ne pas simuler ce qu'on ne possède pas, maîtriser le temps avec `Clock`. La couverture de code est abordée en survol, et les tests d'intégration sont renvoyés au livre consacré à Spring Boot.

## Où vivent les tests et comment les lancer

Les tests ne côtoient pas le code testé comme un `panier.test.ts` à côté de `panier.ts`. Ils vivent dans une arborescence parallèle, `src/test/java`, qui reproduit les paquets de `src/main/java`, comme l'a décrit le chapitre 4. La classe `com.exemple.commande.Panier` est testée par `com.exemple.commande.PanierTest`, dans le même paquet, ce qui donne accès à ses membres de visibilité paquet. Les classes de test ne sont pas incluses dans l'artefact livré, et leurs dépendances sont déclarées avec la portée `test`.

Le suffixe `Test` n'est pas qu'une convention de lisibilité. Sous Maven, c'est le plugin **Surefire**, présenté au chapitre 3, qui exécute les tests pendant la phase `test`, et il retient par défaut les classes dont le nom commence par `Test` ou se termine par `Test`, `Tests` ou `TestCase` : une classe nommée `VerificationPanier` serait silencieusement ignorée. Les tests d'intégration, suffixés `IT`, sont confiés à un plugin voisin, Failsafe, pendant `mvn verify`.

```bash
./mvnw test                                  # tous les tests
./mvnw test -Dtest=PanierTest                # une classe
./mvnw test -Dtest='PanierTest#total*'       # certaines méthodes
./gradlew test                               # avec Gradle
./gradlew test --tests '*PanierTest'
```

Avec Gradle, la tâche `test` doit être configurée avec `useJUnitPlatform()` pour exécuter des tests JUnit Jupiter ; les projets générés par Spring Initializr le font déjà. Une précision de version : JUnit 6 est sorti en 2025 et exige Java 17. Il prolonge l'API **Jupiter** introduite par JUnit 5, dans le paquet `org.junit.jupiter.api`, et les exemples de ce chapitre s'écrivent de la même façon avec les deux versions. On reconnaît en revanche du code JUnit 4 à ses imports `org.junit.Test`, à ses annotations `@Before` et `@RunWith`, et à ses classes et méthodes obligatoirement publiques.

## Écrire un test avec JUnit Jupiter

| Vitest | JUnit Jupiter et compagnie |
| --- | --- |
| `describe` | classe de test, ou classe `@Nested` |
| `it`, `test` | méthode annotée `@Test` |
| `beforeEach`, `afterEach` | `@BeforeEach`, `@AfterEach` |
| `beforeAll`, `afterAll` | `@BeforeAll`, `@AfterAll`, sur des méthodes `static` |
| `it.skip` | `@Disabled` |
| `it.each` | `@ParameterizedTest` |
| `expect` | `assertThat` d'AssertJ |
| `vi.fn`, `vi.mock` | `mock`, `@Mock` de Mockito, ou un fake |
| `vi.useFakeTimers` | `Clock` injectée |

```java
package com.exemple.commande;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Disabled;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class PanierTest {

    private Panier panier;

    @BeforeEach
    void creerPanier() {
        panier = new Panier();
    }

    @Test
    @DisplayName("un panier neuf ne contient aucun article")
    void panierNeufVide() {
        assertEquals(0, panier.nombreArticles());
    }

    @Test
    void refuseUneQuantiteNegative() {
        var erreur = assertThrows(IllegalArgumentException.class,
                () -> panier.ajouter("LIVRE-42", -1));
        assertEquals("quantité négative : -1", erreur.getMessage());
    }

    @Test
    @Disabled("en attente de la nouvelle grille de remises")
    void appliqueLaRemiseFidelite() {
    }
}
```

Ni la classe ni les méthodes n'ont besoin d'être publiques : la visibilité paquet suffit. Une méthode de test ne renvoie rien et n'a, en général, pas de paramètre. `@DisplayName` remplace le nom de la méthode dans les rapports par une phrase libre, comme la chaîne passée à `it`. `assertThrows` vérifie qu'une exception d'un type donné est levée et la renvoie pour examiner son message.

Une différence de fond avec Vitest : JUnit crée **une nouvelle instance de la classe pour chaque méthode de test**. Les champs repartent donc de zéro à chaque test, sans risque de fuite d'état d'un cas à l'autre, alors que les variables d'un `describe` sont partagées par ses tests. Corollaire : `@BeforeAll` s'applique à une méthode `static`, puisqu'elle s'exécute avant toute instance. Autre piège : `assertEquals` prend la valeur **attendue en premier**, puis la valeur obtenue. Les inverser produit des messages d'échec trompeurs, une raison de plus de préférer AssertJ.

## Structurer avec @Nested

Pour regrouper des cas comme avec des `describe` imbriqués, on déclare des classes internes non statiques annotées `@Nested`. Chacune peut avoir ses propres `@BeforeEach`, exécutés après ceux de la classe englobante.

```java
@DisplayName("Une commande")
class CommandeTest {

    @Nested
    @DisplayName("à l'état brouillon")
    class Brouillon {

        private final Commande commande = Commande.nouvelle("C-1");

        @Test
        @DisplayName("peut être confirmée")
        void peutEtreConfirmee() {
            commande.confirmer();
            assertEquals(StatutCommande.CONFIRMEE, commande.statut());
        }
    }

    @Nested
    @DisplayName("une fois expédiée")
    class Expediee {

        private final Commande commande = Commande.nouvelle("C-2").confirmee().expediee();

        @Test
        @DisplayName("ne peut plus être annulée")
        void nePeutPlusEtreAnnulee() {
            assertThrows(TransitionInterditeException.class, commande::annuler);
        }
    }
}
```

Le rapport affiche alors une arborescence lisible, « Une commande, à l'état brouillon, peut être confirmée », très proche de la sortie de Vitest.

## Les tests paramétrés

`@ParameterizedTest` remplace `it.each`. La source des données se déclare par une seconde annotation : `@ValueSource` pour une liste de valeurs simples, `@EnumSource` pour les constantes d'une énumération, `@CsvSource` pour des lignes de plusieurs valeurs, converties automatiquement vers les types des paramètres, et `@MethodSource` pour des objets construits par une méthode statique.

```java
@ParameterizedTest(name = "{0} articles donnent une remise de {1} %")
@CsvSource({
    "1, 0",
    "5, 5",
    "10, 10",
    "50, 15"
})
void remiseSelonQuantite(int quantite, int remiseAttendue) {
    assertEquals(remiseAttendue, grille.remisePour(quantite));
}

@ParameterizedTest(name = "refuse une commande {1}")
@MethodSource("commandesInvalides")
void refuseLesCommandesInvalides(Commande commande, String motif) {
    assertThrows(CommandeInvalideException.class, () -> validateur.valider(commande));
}

static Stream<Arguments> commandesInvalides() {
    return Stream.of(
            Arguments.of(new Commande("C-1", List.of()), "sans ligne"),
            Arguments.of(new Commande("", List.of(ligneValide())), "sans numéro"));
}
```

Chaque ligne apparaît comme un cas distinct dans le rapport, avec le nom construit à partir du modèle `name`.

## Des assertions lisibles avec AssertJ

Les assertions de JUnit suffisent pour des comparaisons simples, mais l'écosystème a adopté AssertJ, dont l'API fluide ressemble à `expect`. On importe statiquement `org.assertj.core.api.Assertions.assertThat`, et l'éditeur propose ensuite les vérifications adaptées au type de la valeur : une chaîne, une liste, un `Optional` ou un `BigDecimal` n'offrent pas les mêmes méthodes.

```java
assertThat(commande.statut()).isEqualTo(StatutCommande.CONFIRMEE);
assertThat(facture.total()).isEqualByComparingTo("59.90"); // ignore l'échelle du BigDecimal

assertThat(commandes)
        .hasSize(3)
        .extracting(Commande::numero)
        .containsExactly("C-1", "C-2", "C-3");

assertThat(clientEnregistre)
        .usingRecursiveComparison()
        .ignoringFields("id", "creeLe")
        .isEqualTo(clientAttendu);

assertThatThrownBy(() -> stock.reserver("LIVRE-42", 1_000))
        .isInstanceOf(StockInsuffisantException.class)
        .hasMessageContaining("LIVRE-42");
```

Les correspondances avec Vitest sont directes. `isEqualTo` s'appuie sur `equals`, dont le chapitre 12 décrit le contrat, là où `isSameAs` compare l'identité comme `toBe`. `usingRecursiveComparison` compare champ par champ, à la manière de `toEqual`, même pour des classes qui ne redéfinissent pas `equals`, et permet d'ignorer des champs générés. `extracting` projette une liste sur une propriété, et `containsExactly` vérifie le contenu et l'ordre, alors que `containsExactlyInAnyOrder` ignore l'ordre. `isEqualByComparingTo` évite le piège de `equals` sur `BigDecimal` décrit au chapitre 19. Dans du code plus ancien, on croise aussi Hamcrest et sa forme `assertThat(valeur, is(attendu))`.

## Des doublures avec Mockito

Mockito crée à l'exécution des objets qui implémentent une interface ou étendent une classe, dont on programme les réponses et dont on vérifie les appels. Avec l'extension JUnit, les annotations évitent le code de mise en place.

```java
@ExtendWith(MockitoExtension.class)
class ConfirmationCommandeTest {

    @Mock
    private DepotCommandes depot;

    @Mock
    private Notificateur notificateur;

    @InjectMocks
    private ConfirmationCommande confirmation; // construit avec les deux mocks

    @Test
    void confirmeEtNotifieLeClient() {
        var commande = Commande.nouvelle("C-1", "client-42");
        when(depot.trouver("C-1")).thenReturn(Optional.of(commande));

        confirmation.confirmer("C-1");

        verify(notificateur).envoyer(eq("client-42"), contains("confirmée"));

        var captor = ArgumentCaptor.forClass(Commande.class);
        verify(depot).enregistrer(captor.capture());
        assertThat(captor.getValue().statut()).isEqualTo(StatutCommande.CONFIRMEE);
    }
}
```

`@Mock` crée la doublure, l'équivalent typé d'un `vi.fn()` pour chaque méthode, et `Mockito.mock(DepotCommandes.class)` fait la même chose sans annotation. `when(...).thenReturn(...)` correspond à `mockReturnValue`, `thenThrow` simule une erreur, et une méthode non programmée renvoie une valeur neutre : `null`, zéro, une collection ou un `Optional` vides. `verify` correspond à `expect(fn).toHaveBeenCalledWith(...)`, avec des variantes comme `verify(mock, times(2))` ou `verify(mock, never())`. Quand un argument utilise un matcher comme `contains`, tous les arguments de l'appel doivent en utiliser, d'où le `eq` autour de la première valeur. `ArgumentCaptor` récupère l'objet réellement passé pour l'examiner avec AssertJ. L'extension est stricte : une réponse programmée mais jamais utilisée fait échouer le test, ce qui signale un test devenu inexact.

La différence majeure avec `vi.mock` est que Mockito ne remplace pas les imports d'un module : il crée des objets qu'il faut pouvoir **injecter**. `@InjectMocks` les passe au constructeur de la classe testée. Un code qui instancie lui-même ses dépendances avec `new` est donc difficile à tester : c'est l'une des raisons pour lesquelles le code Java reçoit ses dépendances par constructeur.

## Fakes, frontières et temps

Un mock vérifie des **interactions** : quelle méthode a été appelée, avec quels arguments. Un test qui en abuse décrit l'implémentation plutôt que le comportement, et casse à chaque refactorisation. Pour les ports de l'architecture ports et adapters, présentée au chapitre 7, on préfère des **fakes** écrits à la main : des implémentations simples mais réelles, comme un dépôt en mémoire.

```java
class DepotCommandesEnMemoire implements DepotCommandes {

    private final Map<String, Commande> commandes = new HashMap<>();

    @Override
    public Optional<Commande> trouver(String numero) {
        return Optional.ofNullable(commandes.get(numero));
    }

    @Override
    public void enregistrer(Commande commande) {
        commandes.put(commande.numero(), commande);
    }
}
```

Le test vérifie alors un **état** : après la confirmation, la commande relue depuis le dépôt est confirmée. Il survit aux changements internes, se lit facilement, et le fake se réutilise dans tous les tests. Les mocks restent utiles quand l'interaction est le comportement attendu, comme l'envoi d'une notification, ou pour simuler une erreur rare.

Une règle complète la précédente : **ne pas mocker ce qu'on ne possède pas**. Simuler un client HTTP, un pilote JDBC ou un SDK tiers revient à figer dans le test des suppositions sur leur comportement, qui peuvent être fausses ou devenir fausses à la prochaine version. On encapsule plutôt la bibliothèque derrière un port qui nous appartient, on remplace ce port par un fake dans les tests métier, et on teste l'adapter contre la vraie technologie dans un test d'intégration. De même, on ne simule pas les objets de valeur comme les records : on les construit.

Le temps suit la même logique. Plutôt que `vi.useFakeTimers` et `vi.setSystemTime`, qui remplacent une horloge globale, Java fait **injecter** une `Clock` dans les classes qui ont besoin de l'heure, comme l'a montré le chapitre 18. Le test leur fournit une horloge fixe.

```java
@Test
void unPanierDePlusDe24HeuresEstExpire() {
    var horloge = Clock.fixed(Instant.parse("2026-03-15T10:00:00Z"), ZoneOffset.UTC);
    var expiration = new ExpirationPaniers(horloge);
    var panier = Panier.creeLe(Instant.parse("2026-03-14T09:00:00Z"));

    assertThat(expiration.estExpire(panier)).isTrue();
}
```

Pour faire avancer le temps au cours d'un test, on écrit une petite sous-classe de `Clock` dont l'instant est modifiable : quelques lignes, réutilisées partout.

## Couverture et tests d'intégration en survol

**JaCoCo** mesure la couverture de code en instrumentant le bytecode pendant l'exécution des tests, comme les fournisseurs de couverture de Vitest. Avec Maven, le plugin `jacoco-maven-plugin` prépare l'agent avant les tests et produit un rapport HTML dans `target/site/jacoco` ; il peut aussi faire échouer le build sous un seuil. La couverture indique les lignes jamais exécutées, ce qui est précieux, mais une ligne exécutée n'est pas pour autant vérifiée : c'est un indicateur, pas un objectif.

Les tests de ce chapitre sont des tests unitaires, rapides et sans infrastructure. Vérifier qu'un adapter parle correctement à une vraie base de données, démarrer un contexte Spring avec `@SpringBootTest` ou l'une de ses tranches, lancer une base PostgreSQL éphémère dans Docker avec **Testcontainers** : tout cela relève des tests d'intégration, traités dans le livre consacré à Spring Boot.

<aside class="key-takeaways">

Les tests vivent dans `src/test/java`, dans le même paquet que le code testé, et leur nom doit se terminer par `Test` pour que Surefire les exécute avec `mvn test`. JUnit Jupiter fournit `@Test`, `@BeforeEach`, `@DisplayName`, `@Nested`, `@Disabled`, `assertThrows` et les tests paramétrés avec `@CsvSource` ou `@MethodSource`, et crée une nouvelle instance de la classe pour chaque test ; ces exemples sont valables avec JUnit 5 comme avec JUnit 6. AssertJ remplace `expect` avec une API fluide : `extracting`, `containsExactly`, `usingRecursiveComparison`, `assertThatThrownBy`. Mockito crée des doublures avec `@Mock` et `@InjectMocks`, programmées par `when` et vérifiées par `verify` ou un `ArgumentCaptor`, mais n'agit que sur des dépendances injectées. Pour les ports, des fakes écrits à la main donnent des tests plus robustes, on ne mocke pas les bibliothèques tierces, et le temps se contrôle en injectant une `Clock`. JaCoCo mesure la couverture, et les tests d'intégration relèvent de Spring Boot et Testcontainers.

</aside>
