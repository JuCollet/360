---
book: "spring-boot"
number: 6
title: "Proxies et AOP"
goal: "Comprendre les proxies Spring et pourquoi certaines annotations ne marchent pas sur un appel interne."
part: "Les fondations"
---

Dans une application Spring, on écrit `@Transactional` au-dessus d'une méthode et elle s'exécute dans une transaction ; on écrit `@Cacheable` et son résultat est mis en cache ; on écrit `@PreAuthorize` et l'appel est refusé à un utilisateur sans le bon rôle. Aucune de ces annotations ne contient de code, et la méthode elle-même ne fait rien de tout cela. Côté front-end, on obtient ce genre d'effet en enveloppant une fonction : un middleware Express s'exécute avant le gestionnaire de route, un intercepteur Axios ajoute un jeton à chaque requête, un composant d'ordre supérieur ajoute un comportement autour d'un composant. Spring procède de la même façon, mais de manière invisible : il glisse un **proxy** entre l'appelant et le bean. Ce chapitre explique comment ces proxies sont fabriqués, comment la **programmation orientée aspect** permet d'écrire ses propres comportements transverses, et surtout quelles sont les limites du mécanisme, à l'origine de bogues parmi les plus déroutants de Spring.

## Ce que Spring glisse entre l'appelant et le bean

Quand un contrôleur reçoit un `ServiceFacturation` par injection, il ne reçoit pas toujours l'objet créé par le constructeur. Si ce bean porte des annotations qui demandent un comportement supplémentaire, le conteneur crée, juste après l'initialisation décrite au chapitre 3, un **proxy** : un objet du même type, qui s'intercale devant le bean d'origine, appelé la **cible**. Chaque appel passe d'abord par le proxy, qui exécute une chaîne d'**intercepteurs** (ouvrir la transaction, consulter le cache, vérifier les droits), puis délègue l'appel à la cible, et reprend la main au retour pour valider la transaction ou mémoriser le résultat.

```java
@RestController
public class ControleurFactures {

    private final ServiceFacturation service;

    public ControleurFactures(ServiceFacturation service) {
        this.service = service;
        System.out.println(service.getClass().getName());
        // com.boutique.facturation.ServiceFacturation$$SpringCGLIB$$0
    }
}
```

Le nom de classe affiché trahit le proxy. L'appelant ne voit aucune différence de type, et c'est voulu : le mécanisme est transparent tant qu'on ne bute pas sur ses limites.

## Proxy JDK ou sous-classe générée

Le livre consacré à Java a présenté au chapitre 14 les deux techniques de proxy, qu'on rappelle ici. Le **proxy dynamique du JDK**, avec `java.lang.reflect.Proxy`, crée à l'exécution un objet qui implémente une ou plusieurs **interfaces** ; il ne peut se faire passer que pour une interface, jamais pour une classe. La seconde technique **génère une sous-classe** de la classe cible à l'exécution, en bytecode, et redéfinit chacune de ses méthodes pour y insérer l'appel aux intercepteurs. Spring utilise pour cela une copie intégrée de la bibliothèque CGLIB, d'où le suffixe `$$SpringCGLIB$$` dans le nom des classes générées ; dans du code ou des journaux plus anciens, on rencontre aussi `$$EnhancerBySpringCGLIB$$`.

Spring Framework seul choisit le proxy JDK quand le bean implémente une interface, et la sous-classe sinon. Spring Boot, lui, utilise **par défaut la sous-classe** dans tous les cas, ce qui permet d'injecter un bean par sa classe concrète même s'il implémente une interface. La propriété `spring.aop.proxy-target-class=false` rétablit le comportement du framework, ce qu'on fait rarement. Le mécanisme de génération crée l'instance de la sous-classe sans appeler le constructeur de la cible : le proxy est une coquille vide, dont les champs ne sont jamais initialisés, qui transmet tous les appels à la vraie instance.

## Les préoccupations transverses

Certaines exigences concernent des dizaines de méthodes réparties dans toute l'application sans appartenir à aucune : les **transactions**, la **sécurité**, le **cache**, les **métriques**, la **journalisation**, les nouvelles tentatives après erreur. Les écrire à la main dans chaque méthode mélangerait le code métier et le code technique, et créerait une duplication considérable. On les appelle des **préoccupations transverses**, et la **programmation orientée aspect** (AOP) est la technique qui permet de les écrire une seule fois et de les appliquer par déclaration. Spring l'utilise pour la quasi-totalité de ses annotations comportementales : `@Transactional`, que détaille le chapitre 19, `@Async`, sujet du chapitre 27, `@Cacheable`, présentée au chapitre 30, `@PreAuthorize`, que montrera le chapitre 26, ou encore `@Retryable` pour les nouvelles tentatives.

## Le vocabulaire de l'AOP

L'AOP a un vocabulaire propre, qu'on retrouve dans la documentation et les messages d'erreur.

- Un **aspect** est un module qui regroupe une préoccupation transverse, par exemple la mesure des durées.
- Un **join point** (point de jonction) est un point de l'exécution où un aspect peut intervenir. Dans Spring AOP, c'est toujours l'exécution d'une méthode d'un bean.
- Un **pointcut** (point de coupe) est une expression qui sélectionne des join points : toutes les méthodes d'un paquet, toutes les méthodes portant une annotation.
- Un **advice** (greffon) est le code exécuté aux join points sélectionnés. Il en existe plusieurs sortes : `@Before` avant l'appel, `@AfterReturning` après un retour normal, `@AfterThrowing` après une exception, `@After` dans tous les cas, et `@Around` qui enveloppe complètement l'appel et décide de l'exécuter ou non.

Spring AOP reprend la syntaxe des annotations d'AspectJ, une bibliothèque d'AOP plus complète, mais n'en utilise que la partie qui se réalise avec des proxies. AspectJ peut aussi modifier directement le bytecode des classes, à la compilation ou au chargement, ce qui lève les limites décrites plus loin ; cette option existe dans Spring mais reste peu utilisée.

## Un aspect maison : mesurer la durée des méthodes

Supposons qu'on veuille journaliser la durée de certaines méthodes, choisies explicitement. On commence par une annotation, qui ne fait rien par elle-même, comme toute annotation Java.

```java
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.METHOD)
public @interface Chronometre {
    String value() default "";
}
```

On écrit ensuite l'aspect, qui est un bean ordinaire annoté `@Aspect`.

```java
@Aspect
@Component
public class AspectChronometre {

    private static final Logger log = LoggerFactory.getLogger(AspectChronometre.class);

    @Around("@annotation(chronometre)")
    public Object mesurer(ProceedingJoinPoint point, Chronometre chronometre) throws Throwable {
        long debut = System.nanoTime();
        try {
            return point.proceed();
        } finally {
            long dureeMs = (System.nanoTime() - debut) / 1_000_000;
            String nom = chronometre.value().isBlank()
                    ? point.getSignature().toShortString()
                    : chronometre.value();
            log.info("{} exécutée en {} ms", nom, dureeMs);
        }
    }
}
```

Le pointcut `@annotation(chronometre)` sélectionne toutes les méthodes portant l'annotation du type du paramètre `chronometre`, et lie cette annotation au paramètre, ce qui donne accès à son attribut. `ProceedingJoinPoint` représente l'appel intercepté : `proceed()` exécute la méthode réelle, et `getSignature()` ou `getArgs()` décrivent l'appel. Il suffit maintenant d'annoter une méthode.

```java
@Service
public class ServiceExpeditions {

    @Chronometre("calcul des tournées")
    public List<Tournee> planifier(LocalDate jour) {
        // ...
    }
}
```

Au démarrage, Spring repère que `ServiceExpeditions` a une méthode sélectionnée par un aspect et l'enveloppe dans un proxy. L'aspect exige la présence d'AspectJ dans le classpath, apportée par le starter AOP de Spring Boot : `spring-boot-starter-aspectj` depuis Boot 4, qui l'a renommé, et `spring-boot-starter-aop` en 3.x.

L'analogie front-end est directe. Un `@Around` est un middleware Express : il reçoit l'appel, exécute du code avant, appelle `next()` (ici `proceed()`), puis exécute du code après. C'est aussi l'équivalent d'un intercepteur Axios qui encadre chaque requête, ou d'un composant d'ordre supérieur qui enveloppe un composant pour lui ajouter un comportement. La différence est que l'enveloppement n'apparaît nulle part dans le code appelant : c'est le conteneur qui l'opère lors de l'injection.

## Le piège de l'auto-invocation

Puisque tout repose sur un objet placé **devant** le bean, seuls les appels qui passent par ce proxy sont interceptés. Or un appel d'une méthode à une autre méthode de la même classe, `this.methode()`, se fait directement sur la cible, sans passer par le proxy.

```java
@Service
public class ServiceFacturation {

    private final FactureRepository depot;

    public ServiceFacturation(FactureRepository depot) {
        this.depot = depot;
    }

    public void facturerLot(List<Long> idsCommandes) {
        idsCommandes.forEach(this::facturer); // appel interne : le proxy n'intervient pas
    }

    @Transactional
    public void facturer(long idCommande) {
        // créer la facture, mettre à jour la commande, enregistrer les lignes
    }
}
```

Le contrôleur appelle `facturerLot` sur le proxy ; cette méthode n'étant pas transactionnelle, le proxy délègue simplement à la cible. À l'intérieur, `facturer` est appelée sur `this`, c'est-à-dire la cible elle-même, et l'annotation `@Transactional` est **silencieusement ignorée** : aucune transaction n'est ouverte, et une erreur au milieu laisse des données à moitié écrites. Le même phénomène touche `@Cacheable`, dont le cache n'est jamais consulté, et `@Async`, dont la méthode s'exécute de façon synchrone. Aucun message d'erreur ne prévient du problème.

Plusieurs solutions existent, de la plus recommandée à la moins élégante :

1. **extraire** la méthode annotée dans un autre bean, injecté dans le premier : l'appel traverse alors un proxy ;
2. **repenser** la frontière : souvent, c'est la méthode publique d'entrée qui doit porter l'annotation, par exemple une transaction par lot, ou au contraire chaque appel doit venir de l'extérieur ;
3. pour les transactions, utiliser la forme programmatique `TransactionTemplate`, présentée au chapitre 19, qui ne dépend d'aucun proxy ;
4. injecter le bean dans lui-même, de façon paresseuse, pour appeler la méthode à travers le proxy. Cela fonctionne mais brouille la conception, et on le réserve aux cas désespérés.

```java
@Service
public class ServiceFacturation {

    private final FacturationUnitaire facturationUnitaire;

    public ServiceFacturation(FacturationUnitaire facturationUnitaire) {
        this.facturationUnitaire = facturationUnitaire;
    }

    public void facturerLot(List<Long> idsCommandes) {
        idsCommandes.forEach(facturationUnitaire::facturer); // passe par le proxy de l'autre bean
    }
}

@Service
public class FacturationUnitaire {

    @Transactional
    public void facturer(long idCommande) {
        // ...
    }
}
```

## Ce que le proxy ne peut pas intercepter

La technique de la sous-classe générée impose d'autres limites, toutes liées aux règles de l'héritage en Java.

- Les **méthodes `private`** ne peuvent pas être redéfinies : une annotation `@Transactional` sur une méthode privée est sans effet. Les méthodes `static` ne le sont pas davantage.
- Les **méthodes `final`** ne peuvent pas être redéfinies non plus. Pire, un appel à une méthode `final` sur le proxy s'exécute sur la coquille vide, dont les champs valent `null`, ce qui provoque une `NullPointerException` difficile à comprendre.
- Les **classes `final`**, dont les **records**, ne peuvent pas avoir de sous-classe : si un record nécessitait un proxy, le démarrage échouerait. C'est une raison de plus pour réserver les records aux données (DTO, propriétés de configuration, objets de valeur) et écrire les services comme des classes ordinaires.

Kotlin, dont les classes sont finales par défaut, a d'ailleurs dû ajouter un plugin de compilation qui les ouvre pour Spring ; en Java, il suffit de ne pas déclarer `final` les classes et méthodes de services. Les méthodes interceptées doivent en pratique être publiques : c'est la règle sûre à retenir, même si les versions récentes de Spring acceptent certaines méthodes protégées ou de visibilité paquet avec les proxies de classe.

## Lire une pile d'appels avec des proxies

Les proxies laissent des traces dans les piles d'appels, qu'on apprend vite à reconnaître. Voici, abrégée, la pile d'une exception levée dans une méthode transactionnelle.

```shell
at com.boutique.facturation.FacturationUnitaire.facturer(FacturationUnitaire.java:31)
at java.base/java.lang.reflect.Method.invoke(Method.java)
at org.springframework.aop.support.AopUtils.invokeJoinpointUsingReflection(AopUtils.java)
at org.springframework.aop.framework.ReflectiveMethodInvocation.proceed(ReflectiveMethodInvocation.java)
at org.springframework.transaction.interceptor.TransactionAspectSupport.invokeWithinTransaction(TransactionAspectSupport.java)
at org.springframework.transaction.interceptor.TransactionInterceptor.invoke(TransactionInterceptor.java)
at org.springframework.aop.framework.ReflectiveMethodInvocation.proceed(ReflectiveMethodInvocation.java)
at org.springframework.aop.framework.CglibAopProxy$DynamicAdvisedInterceptor.intercept(CglibAopProxy.java)
at com.boutique.facturation.FacturationUnitaire$$SpringCGLIB$$0.facturer(<generated>)
at com.boutique.facturation.ServiceFacturation.facturerLot(ServiceFacturation.java:18)
```

Elle se lit de bas en haut. `ServiceFacturation` appelle `facturer` sur la classe générée `$$SpringCGLIB$$0`, c'est-à-dire le proxy ; celui-ci passe la main à `CglibAopProxy`, qui déroule la chaîne d'intercepteurs, ici `TransactionInterceptor` ; l'intercepteur ouvre la transaction, puis la méthode réelle est invoquée par réflexion. Toutes les lignes intermédiaires appartiennent à Spring et peuvent être survolées : l'erreur se trouve dans la première ligne de l'application en haut de la pile. Inversement, l'**absence** de ces lignes entre deux méthodes de l'application montre que l'appel n'est pas passé par un proxy, ce qui confirme un cas d'auto-invocation. Les IDE proposent d'ailleurs de replier les lignes des frameworks pour ne garder que celles du projet.

<aside class="key-takeaways">

Quand un bean porte des annotations comportementales ou est visé par un aspect, Spring injecte à sa place un proxy qui exécute une chaîne d'intercepteurs avant de déléguer à la cible. Il s'agit d'un proxy JDK pour une interface ou d'une sous-classe générée, choix par défaut de Spring Boot, reconnaissable au suffixe `$$SpringCGLIB$$`. L'AOP permet d'écrire une fois les préoccupations transverses (transactions, sécurité, cache, métriques) : un aspect regroupe des advices, comme `@Around`, appliqués aux join points sélectionnés par un pointcut, à la manière d'un middleware Express. Seuls les appels qui traversent le proxy sont interceptés : un appel interne `this.methode()` ignore silencieusement `@Transactional`, `@Cacheable` ou `@Async`, et la solution principale consiste à extraire la méthode dans un autre bean. Les méthodes `private` ou `final` et les classes `final`, dont les records, ne peuvent pas être interceptées. Dans une pile d'appels, les lignes de proxy et d'intercepteurs signalent le passage par le mécanisme.

</aside>
