---
book: "java"
number: 26
title: "Lombok"
goal: "Savoir ce que Lombok génère, le lire dans du code existant, et peser le pour et le contre face aux records."
part: "Outillage et qualité"
---

En TypeScript, une classe de données s'écrit en quelques lignes : les paramètres du constructeur précédés de `private readonly` déclarent et initialisent les champs d'un coup, et un simple objet littéral avec un type suffit souvent. En ouvrant un projet Java existant, on tombe régulièrement sur des classes qui semblent incomplètes : des champs privés, aucun getter, aucun constructeur, et pourtant le reste du code appelle `commande.getNumero()` ou `Commande.builder()`. Ces méthodes existent bel et bien, mais elles sont écrites par **Lombok**, une bibliothèque qui génère pendant la compilation le code répétitif que Java imposait avant les records. Ce chapitre explique ce que fait Lombok et comment l'installer, détaille ses annotations les plus courantes et leurs pièges, montre comment lire une classe Lombok sans s'y perdre, puis compare Lombok aux records du chapitre 8 et résume le débat qui l'entoure. L'objectif premier est de savoir le lire, car il est omniprésent dans le code existant.

## Ce que fait Lombok

Le chapitre 14 a présenté les processeurs d'annotations : des programmes exécutés par le compilateur, qui lisent les annotations et peuvent **générer de nouveaux fichiers source**. L'API standard ne permet pas de modifier une classe existante. Lombok franchit cette limite : il se présente comme un processeur d'annotations, mais utilise des API internes du compilateur pour modifier directement l'arbre syntaxique de la classe en cours de compilation. Le getter n'apparaît dans aucun fichier : il est ajouté au bytecode de la classe elle-même.

```java
@Getter
@RequiredArgsConstructor
public class Facture {
    private final String numero;
    private final BigDecimal montant;
}
```

Après compilation, le fichier `Facture.class` contient un constructeur `Facture(String, BigDecimal)` et les méthodes `getNumero()` et `getMontant()`, exactement comme si on les avait écrits. Lombok n'existe plus à l'exécution : c'est une dépendance de compilation uniquement. La comparaison la plus juste côté front-end serait un plugin Babel ou une transformation de compilateur TypeScript qui réécrirait les classes avant de produire le JavaScript : puissant, mais dépendant des entrailles de l'outil.

## Installation

Lombok se déclare comme dépendance limitée à la compilation, et comme processeur d'annotations.

```xml
<dependency>
    <groupId>org.projectlombok</groupId>
    <artifactId>lombok</artifactId>
    <scope>provided</scope>
</dependency>

<!-- dans la configuration du maven-compiler-plugin -->
<annotationProcessorPaths>
    <path>
        <groupId>org.projectlombok</groupId>
        <artifactId>lombok</artifactId>
        <version>${lombok.version}</version>
    </path>
</annotationProcessorPaths>
```

```kotlin
// Gradle, build.gradle.kts
dependencies {
    compileOnly("org.projectlombok:lombok:1.18.36")
    annotationProcessor("org.projectlombok:lombok:1.18.36")
    testCompileOnly("org.projectlombok:lombok:1.18.36")
    testAnnotationProcessor("org.projectlombok:lombok:1.18.36")
}
```

La portée `provided` de Maven et la configuration `compileOnly` de Gradle, présentées au chapitre 3, signifient que la bibliothèque sert à compiler mais n'est pas embarquée dans l'artefact. La déclaration explicite comme processeur d'annotations est devenue nécessaire : depuis Java 23, le compilateur n'exécute plus par défaut les processeurs simplement présents dans le classpath. Le numéro de version de l'exemple est indicatif ; on prend la dernière version publiée, ou celle gérée par Spring Boot.

Côté éditeur, IntelliJ IDEA intègre le support de Lombok dans ses versions récentes : l'autocomplétion propose les méthodes générées et l'analyse ne signale pas d'erreur. Il faut en revanche activer le traitement des annotations dans les réglages du compilateur si l'IDE le demande. Sans ce support, l'éditeur soulignerait en rouge chaque appel à un getter généré.

## Accesseurs, toString, equals et constructeurs

`@Getter` et `@Setter` génèrent les accesseurs, sur toute la classe ou sur un seul champ. Les noms suivent les conventions JavaBeans décrites au chapitre 27 : `getNumero()`, `setNumero(...)`, et `isActif()` pour un champ `boolean actif`.

`@ToString` génère une méthode `toString` qui liste tous les champs. C'est précisément le danger : un champ ajouté plus tard, comme un mot de passe ou un numéro de carte, apparaîtra dans les journaux dès qu'un objet sera journalisé, comme le signale le chapitre 25. On exclut ces champs explicitement, ou on inverse la logique en n'incluant que ce qui est utile.

```java
@ToString(onlyExplicitlyIncluded = true)
public class Client {
    @ToString.Include private final String id;
    @ToString.Include private final String ville;
    private final String email;
    private final String motDePasseHache;
}
```

`@EqualsAndHashCode` génère `equals` et `hashCode` à partir de tous les champs non statiques, avec la même syntaxe d'exclusion. Le chapitre 12 explique pourquoi ces deux méthodes doivent rester cohérentes ; Lombok garantit cette cohérence, mais c'est au développeur de choisir les bons champs.

Trois annotations génèrent des constructeurs. `@NoArgsConstructor` crée un constructeur sans argument, exigé par certains frameworks. `@AllArgsConstructor` en crée un qui prend tous les champs dans l'ordre de déclaration, ce qui rend l'ordre des champs significatif : intervertir deux champs `String` ne provoque aucune erreur de compilation mais inverse silencieusement les valeurs. `@RequiredArgsConstructor` prend les champs `final` et ceux annotés `@NonNull`. C'est de loin le plus répandu dans les applications Spring, où il sert à l'injection par constructeur :

```java
@Service
@RequiredArgsConstructor
public class ExpeditionService {

    private final DepotCommandes depot;
    private final Transporteur transporteur;
    private final Clock horloge;

    public void expedier(String numeroCommande) {
        var commande = depot.trouver(numeroCommande).orElseThrow();
        transporteur.prendreEnCharge(commande, Instant.now(horloge));
    }
}
```

Le constructeur généré reçoit les trois dépendances, et Spring l'utilise automatiquement puisque c'est le seul constructeur de la classe. Ajouter une dépendance revient à ajouter un champ `final`.

## @Data, @Value et leurs pièges

`@Data` combine `@Getter`, `@Setter` sur les champs non finaux, `@ToString`, `@EqualsAndHashCode` et `@RequiredArgsConstructor`. C'est l'annotation la plus visible dans le code existant, et la plus dangereuse. Elle produit un objet entièrement modifiable dont l'égalité dépend de champs modifiables : placé dans un `HashSet` puis modifié, il devient introuvable, comme l'a montré le chapitre 12.

Le piège le plus connu concerne les **entités JPA**, les classes associées aux tables d'une base de données. Une entité a un identifiant attribué à l'enregistrement, et des relations chargées à la demande. Avec `@Data`, `equals` et `hashCode` dépendent de l'identifiant, qui change au moment de la sauvegarde ; `toString` parcourt les relations, ce qui déclenche des requêtes inattendues, et deux entités qui se référencent mutuellement s'appellent l'une l'autre jusqu'à une `StackOverflowError`. Pour une entité, on se limite à `@Getter`, aux setters réellement nécessaires et à un constructeur sans argument protégé, et on écrit `equals` et `hashCode` à la main. Le livre consacré à Spring Boot revient sur la modélisation des entités.

`@Value` est la variante immuable : tous les champs deviennent `private final`, la classe devient `final`, et Lombok génère les getters, un constructeur avec tous les champs, `equals`, `hashCode` et `toString`, sans aucun setter. C'est l'ancêtre direct des records.

## @Builder, @With et @Slf4j

`@Builder` génère le patron de conception Builder : une classe interne qui accumule les valeurs puis construit l'objet. Il rend lisible la création d'objets à nombreux champs, là où TypeScript utiliserait un objet littéral nommé.

```java
@Value
@Builder(toBuilder = true)
public class Livraison {
    String commande;
    String adresse;
    LocalDate datePrevue;
    @Builder.Default
    boolean signatureRequise = false;
}

var livraison = Livraison.builder()
        .commande("C-1042")
        .adresse("12 rue des Lilas, 1000 Bruxelles")
        .datePrevue(LocalDate.of(2026, 3, 20))
        .build();

var reportee = livraison.toBuilder()
        .datePrevue(LocalDate.of(2026, 3, 23))
        .build();
```

Dans une classe `@Value`, les champs sont implicitement `private final`, d'où l'absence de modificateurs. `toBuilder = true` ajoute une méthode qui crée un builder prérempli à partir d'un objet existant, l'équivalent d'un `{ ...livraison, datePrevue: nouvelle }`. Sans `@Builder.Default`, la valeur initiale d'un champ est ignorée par le builder : c'est une source de surprises classique. Le builder ne vérifie pas que tous les champs ont été fournis ; un champ oublié vaut `null`.

`@With` génère des méthodes qui renvoient une copie modifiée sur un seul champ, comme `livraison.withDatePrevue(nouvelleDate)`, utiles pour les objets immuables. `@Slf4j` génère le champ `private static final Logger log` présenté au chapitre 25 ; c'est pour cela qu'on voit des appels à `log.info` sans déclaration visible.

## @SneakyThrows et les annotations à éviter

`@SneakyThrows` permet de lever une exception vérifiée sans la déclarer dans la signature, en contournant la vérification du compilateur par une astuce sur les génériques. L'exception remonte telle quelle, mais aucun code appelant ne sait qu'il doit s'y attendre, et un `catch (IOException e)` placé plus haut peut même être refusé par le compilateur, qui le juge impossible. Le chapitre 11 montre la bonne approche : envelopper l'exception vérifiée dans une exception non vérifiée explicite, avec sa cause. D'autres annotations, comme `@Cleanup` ou `val`, ont des équivalents standard, try-with-resources et `var`, et n'ont plus lieu d'être.

## Lire une classe Lombok sans s'y perdre

Face à une classe annotée, on reconstitue mentalement ce qui est généré à partir de l'annotation. Plusieurs outils aident.

- La **vue Structure** d'IntelliJ liste tous les membres de la classe, y compris ceux générés par Lombok, avec leurs signatures.
- **Delombok** produit le code source équivalent, sans annotations Lombok. IntelliJ propose l'action dans son menu de refactorisation, et l'outil existe aussi en ligne de commande.
- Le fichier **lombok.config**, placé à la racine du projet ou d'un paquet, modifie le comportement des annotations : il faut le consulter quand le code généré ne correspond pas aux attentes.

```shell
java -jar lombok.jar delombok src/main/java -d build/delombok
```

Delombok sert aussi à **sortir** de Lombok : on l'exécute sur une classe, on vérifie le résultat, on retire les annotations. Une option de `lombok.config`, `lombok.addLombokGeneratedAnnotation = true`, marque le code généré pour que les outils de couverture comme JaCoCo, présenté au chapitre 24, l'ignorent.

## Lombok ou record ?

Depuis Java 16, les records couvrent une grande partie de ce que faisaient `@Value` et `@AllArgsConstructor` : champs finaux, constructeur canonique, accesseurs, `equals`, `hashCode` et `toString`, le tout dans le langage, sans outil externe.

```java
public record LigneFacture(String produit, int quantite, BigDecimal prixUnitaire) {
    public LigneFacture {
        if (quantite <= 0) throw new IllegalArgumentException("quantité invalide : " + quantite);
    }
}
```

Le record est le bon choix pour un objet de valeur immuable, un objet de transfert de données ou une réponse d'API. Ses accesseurs s'appellent `produit()` et non `getProduit()`, ce qui compte avec des bibliothèques anciennes attachées aux conventions JavaBeans. Lombok reste utile quand un record ne convient pas : une classe qui doit hériter d'une autre, une entité JPA mutable, un objet qui a besoin d'un builder pour de nombreux champs optionnels, ou l'injection de dépendances avec `@RequiredArgsConstructor`. On peut d'ailleurs placer `@Builder` sur un record. Pour du code neuf, la règle pragmatique est donc : record par défaut pour les données, Lombok pour ce que le langage ne couvre pas, si l'équipe l'a adopté.

## Le débat et la compatibilité

Les partisans de Lombok mettent en avant la réduction du code répétitif, la lisibilité des classes et la cohérence garantie de `equals` et `hashCode`. Ses détracteurs soulignent qu'il ne s'agit pas de Java standard : le code lu n'est pas le code compilé, le débogage passe par des méthodes invisibles, et surtout Lombok s'appuie sur des API internes du compilateur. Chaque nouvelle version du JDK peut le casser, et il faut alors attendre une version compatible de Lombok avant de migrer. L'équipe de Lombok publie en général rapidement ces mises à jour, mais la dépendance existe. Le renforcement de l'encapsulation des API internes du JDK au fil des versions a rendu ce lien plus sensible.

En pratique, le choix appartient à l'équipe et se fait une fois pour tout le projet. Dans un projet qui l'utilise, on suit ses conventions ; dans un projet neuf, les records et les générateurs de l'IDE réduisent beaucoup son intérêt. Dans les deux cas, savoir lire Lombok est indispensable.

<aside class="key-takeaways">

Lombok modifie les classes pendant la compilation au moyen d'API internes du compilateur, au-delà de ce que permettent les processeurs d'annotations standard, et n'existe plus à l'exécution. Il se déclare en portée `provided` ou `compileOnly`, et comme processeur d'annotations. `@Getter`, `@Setter`, `@ToString`, `@EqualsAndHashCode` et les annotations de constructeur génèrent le code répétitif ; `@RequiredArgsConstructor` est omniprésent pour l'injection Spring, et on exclut toujours les champs sensibles de `toString`. `@Data` est risqué, surtout sur les entités JPA, `@Value` produit des objets immuables, `@Builder` des builders avec `toBuilder` pour copier, et `@SneakyThrows` est à éviter. La vue Structure de l'IDE et delombok révèlent le code généré. Pour du code neuf, les records couvrent la plupart des besoins de données ; Lombok reste un choix d'équipe, dépendant des versions du JDK.

</aside>
