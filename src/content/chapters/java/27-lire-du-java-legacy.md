---
book: "java"
number: 27
title: "Lire du Java legacy"
goal: "Comprendre les conventions d'avant Java 8 (JavaBeans, getters et setters, code verbeux) pour travailler sur du code existant."
part: "Outillage et qualité"
---

Le front-end connaît bien le code d'une autre époque : composants React en classes avec `componentWillMount`, mixins, jQuery qui manipule le DOM à la main, `var` partout, callbacks imbriqués au lieu de `async`/`await`. On sait le lire, on sait pourquoi il a été écrit ainsi, et on sait qu'on ne le réécrit pas d'un coup. Java a une histoire bien plus longue, près de trente ans, et une compatibilité ascendante très forte, comme l'a montré le chapitre 2 : du code écrit pour Java 1.4 compile encore aujourd'hui, et beaucoup d'applications en production ont été commencées bien avant les lambdas, les records ou `var`. Ce chapitre donne les clés pour lire ce code : les conventions JavaBeans et les classes qu'elles ont produites, les constructions syntaxiques d'avant Java 8, les API remplacées, le passage de `javax` à `jakarta` et la configuration XML, les patrons de conception d'époque, puis une méthode pour moderniser progressivement sans casser, illustrée par un exemple complet, et les limites de l'exercice.

## Les conventions JavaBeans

À la fin des années 1990, la spécification **JavaBeans** a défini des conventions pour que des outils puissent manipuler des objets sans les connaître à l'avance : un constructeur public sans argument, des champs privés, et des accesseurs nommés selon un schéma fixe. Une propriété `client` est lue par `getClient()` et modifiée par `setClient(...)` ; une propriété booléenne `actif` est lue par `isActif()`.

```java
public class Client implements Serializable {

    private String nom;
    private String email;
    private boolean actif;

    public Client() {
    }

    public String getNom() { return nom; }
    public void setNom(String nom) { this.nom = nom; }

    public String getEmail() { return email; }
    public void setEmail(String email) { this.email = email; }

    public boolean isActif() { return actif; }
    public void setActif(boolean actif) { this.actif = actif; }
}
```

Ces conventions ne sont pas arbitraires : les frameworks et les sérialiseurs en dépendaient. Pour transformer un JSON en objet, une bibliothèque comme Jackson crée l'instance avec le constructeur sans argument, puis appelle `setNom`, `setEmail`, etc., par réflexion, comme l'a montré le chapitre 14, en déduisant le nom des méthodes à partir des clés. Les moteurs de templates, les anciens frameworks web, les outils de persistance faisaient de même. C'est pour cela que des générations de classes sont mutables et exposent un setter pour chaque champ, même quand rien ne justifie de modifier ce champ après construction. Les bibliothèques modernes savent aujourd'hui utiliser des constructeurs et des records, mais certaines conservent cette exigence, notamment pour les entités JPA.

## POJO et classes anémiques

Le terme **POJO** (Plain Old Java Object) est apparu en réaction aux composants très lourds de l'époque, qui devaient hériter de classes du serveur d'applications. Un POJO est une classe ordinaire, sans dépendance à un framework. Le mot désigne aujourd'hui toute classe simple, souvent une classe JavaBeans.

Combinées à une architecture en couches stricte, ces classes ont produit le **modèle anémique** : des objets qui ne contiennent que des données et des accesseurs, sans aucun comportement, et des classes `Service` qui manipulent ces données de l'extérieur. Une commande ne sait ni calculer son total ni vérifier qu'elle peut être annulée : c'est `CommandeService` qui lit ses lignes une à une avec des getters et décide pour elle. Le code fonctionne, mais les règles métier sont dispersées et rien n'empêche de mettre un objet dans un état incohérent par un setter. Les chapitres 6 et 8 ont montré l'approche inverse : des objets qui protègent leurs invariants et exposent des opérations métier.

## Les constructions d'avant Java 8

Plusieurs formes syntaxiques trahissent l'âge d'un code.

```java
// Classe anonyme au lieu d'une lambda
Collections.sort(commandes, new Comparator<Commande>() {
    @Override
    public int compare(Commande a, Commande b) {
        return a.getDate().compareTo(b.getDate());
    }
});

// Boucle avec index au lieu d'un for-each ou d'un stream
List<String> numeros = new ArrayList<String>();
for (int i = 0; i < commandes.size(); i++) {
    Commande c = (Commande) commandes.get(i);
    if (c.isPayee()) {
        numeros.add(c.getNumero());
    }
}

// Iterator explicite, souvent pour supprimer pendant le parcours
Iterator<Commande> it = commandes.iterator();
while (it.hasNext()) {
    if (it.next().isAnnulee()) {
        it.remove();
    }
}
```

La **classe anonyme** est l'ancêtre de la lambda : on implémente une interface en ligne, avec toute sa cérémonie. Elle se remplace par `commandes.sort(Comparator.comparing(Commande::getDate))`, comme l'ont montré les chapitres 16 et 17. La boucle avec index se lit comme un `for (let i = 0; ...)` en JavaScript, et devient un for-each ou un stream. L'`Iterator` explicite servait surtout à supprimer pendant le parcours : `commandes.removeIf(Commande::isAnnulee)` fait la même chose depuis Java 8. On remarque aussi `new ArrayList<String>()` : l'opérateur diamant `<>` n'est arrivé qu'avec Java 7.

Le cast `(Commande) commandes.get(i)` signale souvent des **types bruts** : une `List` déclarée sans paramètre de type, héritage d'avant Java 5 et des generics. Le chapitre 9 explique pourquoi ces types désactivent les vérifications du compilateur et comment les reconnaître.

## Les API remplacées

| API ancienne | Remplacement | Pourquoi |
| --- | --- | --- |
| `Date`, `Calendar`, `SimpleDateFormat` | `java.time` : `Instant`, `LocalDate`, `ZonedDateTime`, `DateTimeFormatter` | objets mutables, mois numérotés à partir de zéro dans `Calendar`, formateur non sûr entre threads |
| `StringBuffer` | `StringBuilder` | synchronisation inutile dans l'immense majorité des cas |
| `Vector`, `Hashtable` | `ArrayList`, `HashMap`, ou `ConcurrentHashMap` en concurrence | synchronisation méthode par méthode, coûteuse et insuffisante pour les opérations composées |
| `Enumeration` | `Iterator`, for-each | interface d'avant le framework de collections |
| `new Integer(5)` | `Integer.valueOf(5)` ou l'autoboxing | constructeurs dépréciés, instances inutiles |

Le chapitre 18 détaille `java.time` et la conversion depuis `Date`, le chapitre 15 les collections modernes. Le piège le plus courant est `SimpleDateFormat` stocké dans un champ statique et partagé entre threads : il produit des dates fausses sous charge, sans erreur. Ces classes ne sont pas supprimées du JDK, ce qui explique qu'elles survivent dans le code ; le compilateur et les outils d'analyse du chapitre 29 les signalent.

## javax, jakarta, XML et serveurs d'applications

Comme l'a expliqué le chapitre 2, les API d'entreprise de Java ont été transférées à la fondation Eclipse sous le nom de Jakarta EE, et leurs paquets ont été renommés de `javax.*` en `jakarta.*` : `javax.persistence.Entity` est devenu `jakarta.persistence.Entity`, `javax.servlet` est devenu `jakarta.servlet`. Un import `javax.persistence` ou `javax.validation` situe donc un code avant Spring Boot 3. Attention, tout `javax` n'est pas concerné : `javax.crypto` ou `javax.net` font partie du JDK et n'ont pas changé.

Le code ancien s'accompagne souvent de **configuration XML**. Avant les annotations et la configuration Java, une application Spring déclarait ses objets et leurs dépendances dans des fichiers comme `applicationContext.xml`, et une application web décrivait ses servlets et ses filtres dans `WEB-INF/web.xml`.

```xml
<bean id="depotCommandes" class="com.exemple.commande.DepotCommandesJdbc">
    <property name="dataSource" ref="dataSource"/>
</bean>

<bean id="commandeService" class="com.exemple.commande.CommandeService">
    <property name="depot" ref="depotCommandes"/>
</bean>
```

L'injection passe ici par des setters, d'où leur présence systématique. Ces applications étaient livrées sous forme d'archives WAR ou EAR et déployées dans un **serveur d'applications** comme WebLogic, WebSphere ou JBoss, ou dans un conteneur de servlets comme Tomcat, qui fournissait la connexion à la base, les transactions et la sécurité. Spring Boot a inversé le modèle : l'application embarque son serveur et se lance avec `java -jar`, comme le détaille le livre consacré à Spring Boot.

## Les patrons de conception d'époque

Certains patrons revenaient dans tous les projets.

- **Singleton avec getInstance.** Une classe garantit qu'elle n'a qu'une instance, accessible par `Facturation.getInstance()`, avec un constructeur privé et parfois un verrouillage à double vérification fragile. C'est un état global déguisé, difficile à remplacer dans un test. Aujourd'hui, le conteneur d'injection gère des objets uniques, et un vrai singleton s'écrit avec une `enum` à une seule constante.
- **DAO** (Data Access Object). Une classe par table, avec ses méthodes `findById`, `save`, `delete`, écrites en JDBC. L'idée d'isoler l'accès aux données reste bonne : c'est l'ancêtre du port de persistance du chapitre 7.
- **Classes Helper ou Util géantes.** Une `CommandeUtils` de trois mille lignes de méthodes statiques sans rapport entre elles, qui finit par dépendre de tout. Les méthodes y migrent vers les objets concernés.
- **Héritage profond.** `AbstractBaseService` étend `AbstractGenericService`, qui étend `AbstractService` : pour comprendre une méthode, il faut remonter cinq classes. Le chapitre 7 explique pourquoi on préfère la composition.
- **Interface de constantes.** Une interface sans méthode qui ne contient que des constantes, implémentée par des classes pour y accéder sans préfixe. C'est un détournement de l'héritage ; on utilise une `enum`, une classe finale de constantes ou un import statique.

## Exceptions vérifiées et catch vides

Le code ancien porte aussi la trace des exceptions vérifiées décrites au chapitre 11 : des `throws Exception` sur toutes les signatures, des exceptions enveloppées sans leur cause, et surtout des blocs `catch` vides ou réduits à `e.printStackTrace()`. Ces derniers sont les plus dangereux, car ils masquent des pannes réelles. Avant de toucher à quoi que ce soit, on les repère : chacun cache peut-être un comportement dont dépend la production, comme une erreur ignorée volontairement depuis des années.

## Moderniser sans risque

Moderniser du code ancien n'est pas le réécrire. La méthode tient en quelques règles.

1. **Des tests d'abord.** Avant de modifier une classe sans tests, on écrit des **tests de caractérisation** qui figent son comportement actuel, y compris ses bizarreries. Le chapitre 24 présente les outils.
2. **Utiliser les refactorisations de l'IDE.** Renommer, extraire une méthode, remplacer une classe anonyme par une lambda, introduire une variable : IntelliJ effectue ces transformations de façon sûre et propose des inspections de modernisation qui convertissent automatiquement les boucles, les classes anonymes ou les types bruts.
3. **Une modification à la fois.** Une transformation, les tests, un commit. Mélanger un changement de comportement et une refactorisation dans le même commit rend toute régression introuvable.
4. **La règle du boy-scout.** On laisse le code un peu plus propre qu'on l'a trouvé, dans la zone où l'on travaille déjà, plutôt que de lancer un grand chantier séparé.

Voici une méthode typique d'avant Java 8, puis sa version modernisée.

```java
// Avant
public class RapportService {

    private static final SimpleDateFormat FORMAT = new SimpleDateFormat("dd/MM/yyyy");

    public List getFacturesEnRetard(List factures, Date aujourdhui) {
        List resultat = new ArrayList();
        for (int i = 0; i < factures.size(); i++) {
            Facture f = (Facture) factures.get(i);
            if (f != null && !f.isPayee() && f.getEcheance().before(aujourdhui)) {
                resultat.add(f.getNumero() + " (échéance " + FORMAT.format(f.getEcheance()) + ")");
            }
        }
        Collections.sort(resultat, new Comparator() {
            public int compare(Object a, Object b) {
                return ((String) a).compareTo((String) b);
            }
        });
        return resultat;
    }
}
```

```java
// Après
public class RapportService {

    private static final DateTimeFormatter FORMAT = DateTimeFormatter.ofPattern("dd/MM/yyyy");

    public List<String> facturesEnRetard(List<Facture> factures, LocalDate aujourdhui) {
        return factures.stream()
                .filter(Objects::nonNull)
                .filter(facture -> facture.estEnRetard(aujourdhui))
                .map(facture -> facture.getNumero() + " (échéance " + FORMAT.format(facture.getEcheance()) + ")")
                .sorted()
                .toList();
    }
}
```

La version modernisée corrige plusieurs problèmes : les types bruts et les casts disparaissent, le formateur partagé devient sûr entre threads, la règle « en retard » rejoint la classe `Facture` sous forme de méthode `estEnRetard`, et le résultat est une liste immuable. Mais elle s'obtient en plusieurs étapes, chacune protégée par les tests : d'abord paramétrer les types, puis remplacer la classe anonyme, puis passer à `java.time` (ce qui change la signature et donc les appelants), enfin déplacer la règle métier. Le changement de signature, de `Date` vers `LocalDate`, est le plus risqué : on peut garder temporairement l'ancienne méthode, qui convertit et délègue à la nouvelle, et la marquer `@Deprecated` le temps de migrer les appelants.

## Ce qu'il ne faut pas réécrire

Tout code ancien n'est pas à moderniser. Un module stable, testé en production depuis des années, qu'on ne modifie jamais, ne gagne rien à être réécrit : le risque est réel, le bénéfice nul. La réécriture complète d'une application est un piège bien connu, car le code ancien contient des années de corrections de cas particuliers que personne n'a documentées. On modernise là où l'on travaille, là où les bugs se concentrent, et là où le code ancien bloque une évolution, par exemple une montée de version de Java ou de Spring. Une cohérence locale compte aussi : dans un fichier entièrement écrit à l'ancienne, une modification ponctuelle peut suivre le style existant plutôt que d'en mélanger deux.

<aside class="key-takeaways">

Le code Java ancien est courant parce que le langage préserve la compatibilité depuis près de trente ans. Les conventions JavaBeans, constructeur sans argument et getters et setters, existaient pour que les frameworks et sérialiseurs manipulent les objets par réflexion, et ont produit des classes mutables et des modèles anémiques. Classes anonymes, boucles avec index, `Iterator` explicites, types bruts et casts signalent du code d'avant Java 5 ou 8, tout comme `Date`, `StringBuffer`, `Vector` et `Hashtable`. Les imports `javax` d'entreprise, la configuration XML et les serveurs d'applications datent d'avant Spring Boot 3, et les singletons, DAO, classes utilitaires géantes, héritages profonds et interfaces de constantes sont les patrons de cette époque. On modernise avec des tests de caractérisation, les refactorisations de l'IDE, une modification à la fois et la règle du boy-scout. On ne réécrit pas un code stable qu'on ne touche pas.

</aside>
