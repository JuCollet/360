---
numero: 64
titre: "Repository et Unit of Work"
objectif: "Comprendre comment le backend isole l'accès aux données."
partie: "VI"
---

Toute application de gestion lit et écrit des données. La question n'est pas de savoir s'il faut une base, mais où placer le code qui lui parle. Quand les requêtes SQL ou les appels à l'ORM se retrouvent dans les contrôleurs, les services et parfois les objets métier eux-mêmes, chaque changement de schéma devient une chasse au trésor et aucune règle métier ne se teste sans base. Deux patterns, décrits par Martin Fowler dans son catalogue des patterns d'architecture d'entreprise et repris par le DDD, organisent cette frontière : le **Repository**, qui donne au code métier l'illusion d'une collection d'objets en mémoire, et l'**Unit of Work**, qui regroupe les modifications d'une opération pour les écrire d'un coup. Le chapitre 45 a présenté le dépôt de Spring Data JPA sous un angle pratique ; ce chapitre en donne la logique, les deux formes en Java et en TypeScript, et les pièges.

## Le problème : l'accès aux données dispersé

Dans un code qui a grandi sans structure, la même entité est chargée de cinq façons différentes : une requête SQL écrite à la main dans un contrôleur, un appel à l'ORM dans un service, une jointure copiée dans un traitement de nuit. Chaque copie a ses propres filtres, et l'une d'elles oublie d'exclure les lignes supprimées logiquement. Le code métier manipule des détails de persistance (noms de colonnes, curseurs, transactions), et les règles qu'il contient ne peuvent être testées qu'en démarrant une base.

L'objectif des deux patterns est double. D'une part, **isoler** la persistance derrière une frontière claire, pour que le métier s'exprime en termes du domaine (« trouver la commande », « enregistrer le client ») et non en termes de tables. D'autre part, **coordonner** les écritures d'une opération, pour qu'elle soit appliquée entièrement ou pas du tout, sans que chaque fonction ouvre sa propre transaction.

## Le Repository : une collection d'agrégats

Un dépôt se présente comme une collection : on peut y ajouter un objet, le retrouver par son identifiant, le retirer, ou chercher ceux qui satisfont un critère métier. Le code qui l'utilise ne sait pas si les objets viennent d'une base relationnelle, d'un magasin de documents, d'un service distant ou d'une simple liste en mémoire.

```java
public interface Commandes {
    Optional<Commande> parId(CommandeId id);
    List<Commande> enAttenteDepuisPlusDe(Duration duree);
    void ajouter(Commande commande);
    void retirer(Commande commande);
}
```

Le nom compte. Une interface nommée `Commandes`, avec des méthodes exprimées dans le langage ubiquitaire du chapitre 51, se lit comme une phrase du métier. Un `CommandeDao` avec `selectByStatusAndDate` décrit la base, pas le domaine. Le **DAO** (objet d'accès aux données), plus ancien, est orienté table : une méthode par requête, des paramètres techniques, souvent un DAO par table. Le dépôt est orienté domaine : il manipule des objets métier complets, et ses méthodes correspondent à des besoins métier.

Le DDD ajoute une règle importante : **un dépôt par agrégat**, et seulement pour la racine. Les lignes d'une commande ne sont jamais chargées ni enregistrées seules : on charge la commande entière, on la modifie par ses méthodes, on l'enregistre entière. C'est ce qui permet à l'agrégat de garantir ses invariants, puisque personne ne peut modifier une ligne sans passer par lui.

## L'interface dans le domaine, l'implémentation à l'extérieur

Le dépôt est l'exemple type du port secondaire du chapitre 49. L'interface appartient au domaine, qui l'exprime selon ses besoins ; l'implémentation vit dans l'infrastructure, qui dépend du domaine et non l'inverse, conformément à la règle de dépendance du chapitre 50.

```java
@Repository
class CommandesJpa implements Commandes {
    private final CommandeJpaRepository jpa;
    private final CommandeMapper mapper;

    public Optional<Commande> parId(CommandeId id) {
        return jpa.findById(id.valeur()).map(mapper::versDomaine);
    }

    public void ajouter(Commande c) {
        jpa.save(mapper.versEntite(c));
    }
    // ...
}
```

Cette séparation a un coût : une correspondance entre l'objet du domaine et l'entité de persistance, comme le montre le chapitre 50. Beaucoup d'équipes acceptent un compromis et annotent directement les objets du domaine avec JPA, en gardant l'interface du dépôt dans le domaine. Le domaine dépend alors d'annotations, mais la logique reste testable avec un faux, et l'on économise une couche de conversion. Le choix dépend de la complexité du modèle et de la probabilité de changer de persistance.

## Spring Data et le dépôt dérivé

Spring Data JPA génère l'implémentation d'un dépôt à partir d'une interface : il suffit d'étendre `JpaRepository` pour obtenir `findById`, `save`, `findAll`, `delete` et la pagination, et de déclarer des méthodes dont le nom décrit la requête.

```java
public interface CommandeJpaRepository
        extends JpaRepository<CommandeEntite, UUID> {

    List<CommandeEntite> findByStatutAndCreeeLeBefore(
        Statut statut, Instant limite);

    @Query("select c from CommandeEntite c "
         + "join fetch c.lignes where c.id = :id")
    Optional<CommandeEntite> chargerAvecLignes(UUID id);
}
```

C'est très productif, avec deux limites. D'abord, l'interface générée expose tout, y compris `deleteAll` et `findAll` sur une table de dix millions de lignes : n'importe quel service peut les appeler. Envelopper ce dépôt technique dans une interface du domaine, comme ci-dessus, ou au minimum n'étendre que `Repository` et déclarer les seules méthodes utiles, restreint ce qui est permis. Ensuite, les noms de méthodes dérivées deviennent illisibles au-delà de deux ou trois critères ; on passe alors à une requête explicite ou à une spécification.

## Requêtes, spécifications et lecture

Un dépôt qui accumule `parStatut`, `parStatutEtClient`, `parStatutEtClientEtPeriode` finit par grossir sans fin. Deux réponses existent. Le pattern **Specification** encapsule un critère métier dans un objet combinable (`enRetard().et(pourClient(id))`), que le dépôt sait traduire en requête. La seconde réponse, souvent plus simple, est de reconnaître que la plupart de ces méthodes servent des écrans de consultation, et non des opérations métier.

Le chapitre 53 a montré que lectures et écritures n'ont pas les mêmes besoins. Le dépôt sert avant tout le côté écriture : charger un agrégat complet, le modifier, l'enregistrer. Les écrans de recherche, de liste et de tableau de bord ont intérêt à passer par des requêtes de lecture dédiées, qui renvoient directement des DTO ou des projections, sans reconstituer des agrégats entiers. Cette séparation évite au dépôt de devenir un moteur de recherche, et aux écrans de payer le coût d'objets métier dont ils n'ont pas besoin.

## Unit of Work : valider en une fois

Une opération métier modifie souvent plusieurs objets : annuler une commande change son statut, recrédite le stock et crée un avoir. Si chaque modification est écrite immédiatement, une erreur au milieu laisse les données dans un état intermédiaire. L'**Unit of Work** résout ce problème : il garde la liste des objets nouveaux, modifiés et supprimés pendant l'opération, puis, au moment de valider, écrit tous les changements dans une seule transaction, dans le bon ordre, et seulement ce qui a réellement changé.

```javascript
class UniteDeTravail {
  private nouveaux = new Set<Entite>();
  private modifies = new Set<Entite>();
  private supprimes = new Set<Entite>();

  enregistrerNouveau(e: Entite) { this.nouveaux.add(e); }
  enregistrerModifie(e: Entite) { this.modifies.add(e); }
  enregistrerSupprime(e: Entite) { this.supprimes.add(e); }

  async valider(db: Connexion) {
    await db.transaction(async (tx) => {
      for (const e of this.nouveaux) await tx.inserer(e);
      for (const e of this.modifies) await tx.mettreAJour(e);
      for (const e of this.supprimes) await tx.supprimer(e);
    });
    this.nouveaux.clear(); this.modifies.clear();
    this.supprimes.clear();
  }
}
```

Le dépôt et l'Unit of Work travaillent ensemble : le dépôt enregistre les objets qu'il charge ou ajoute auprès de l'unité de travail courante, et le service applicatif valide l'unité à la fin du cas d'utilisation. Le code métier, lui, ne voit que des objets qu'il modifie.

## Dans JPA : le contexte de persistance

En Java, on écrit rarement un Unit of Work à la main, car JPA en fournit un : le **contexte de persistance**, géré par l'`EntityManager`. Toute entité chargée pendant une transaction y est suivie. À la validation, JPA compare chaque entité à l'instantané pris au chargement (c'est le **dirty checking**) et génère les `UPDATE` nécessaires, puis les `INSERT` et `DELETE`, dans une seule transaction. Le `flush` envoie ces ordres à la base, en général juste avant la validation ou avant une requête qui pourrait en dépendre.

```java
@Transactional
public void annuler(CommandeId id, String motif) {
    Commande c = commandes.parId(id).orElseThrow();
    c.annuler(motif);              // simple appel de méthode
    stock.recrediter(c.lignes());  // autre agrégat modifié
}   // fin de transaction : dirty checking, flush, commit
```

Il n'y a aucun appel à `save` pour la commande : l'entité chargée est suivie, ses changements sont détectés et écrits. C'est l'origine d'une surprise fréquente, une modification « accidentelle » d'une entité chargée qui finit en base sans qu'on l'ait demandé. L'annotation `@Transactional`, présentée au chapitre 45, délimite l'unité de travail ; son fonctionnement par proxy explique les pièges de l'auto-invocation vus au chapitre 60.

## La table d'identité

Le contexte de persistance joue un second rôle, décrit par Fowler sous le nom d'**identity map** : au sein d'une même unité de travail, charger deux fois la même ligne renvoie le même objet en mémoire. Sans ce mécanisme, deux parties du code pourraient modifier deux copies d'une même commande, et la dernière écriture effacerait la première. La table d'identité sert aussi de petit cache : la seconde lecture par identifiant ne touche pas la base. Elle ne vit que le temps de la transaction, ce qui la distingue d'un cache applicatif comme celui du chapitre 44.

## Tester avec un dépôt en mémoire

L'interface du dépôt permet d'écrire un faux, comme le recommande le chapitre 49 : une implémentation en mémoire, appuyée sur une `Map`, qui respecte le même contrat. Les tests du domaine et des cas d'utilisation s'exécutent alors en millisecondes, sans base ni conteneur. Le test data builder du chapitre 59 prépare les agrégats à y placer.

```javascript
class CommandesEnMemoire implements Commandes {
  private parIdentifiant = new Map<string, Commande>();

  async parId(id: string) {
    const c = this.parIdentifiant.get(id);
    return c ? structuredClone(c) : undefined;
  }
  async ajouter(c: Commande) {
    this.parIdentifiant.set(c.id, structuredClone(c));
  }
}
```

La copie à l'entrée et à la sortie n'est pas un détail : sans elle, le test modifie l'objet stocké par référence et passe, alors que l'implémentation réelle aurait exigé un enregistrement explicite. Le faux doit imiter la sémantique du vrai, pas seulement sa signature. L'implémentation réelle, elle, se vérifie par des tests d'intégration contre une vraie base, lancée dans un conteneur, et un test de contrat commun aux deux implémentations garantit qu'elles se comportent de la même façon.

## Pièges courants

Le premier piège est le **dépôt générique fourre-tout** : une seule interface `Repository<T>` avec `findAll`, `findBy(champ, valeur)` et `query(sql)` pour toutes les entités. Elle supprime l'intérêt du pattern, puisque n'importe quel code peut à nouveau exprimer n'importe quelle requête. Le deuxième est la **fuite de la requête** : un dépôt qui renvoie un objet de requête encore ouvert (un `Stream` lié à la connexion, un constructeur de requête) laisse les appelants composer du SQL hors de la frontière.

Le troisième piège concerne le chargement : un agrégat chargé avec ses associations paresseuses provoque les N+1 requêtes et la `LazyInitializationException` décrites au chapitre 60 si l'on y accède hors transaction. Le dépôt doit charger l'agrégat complet dont le cas d'utilisation a besoin, avec une jointure explicite. Le quatrième est la **transaction trop large** : une unité de travail qui englobe un appel réseau lent ou l'envoi d'un courriel garde des verrous et une connexion ouverts pendant toute la durée. Enfin, appeler `save` sur une entité déjà suivie est inutile, mais révèle souvent une incompréhension du contexte de persistance qui mène tôt ou tard aux écritures surprises évoquées plus haut.

## Côté frontend

Le frontend a ses propres dépôts. Regrouper les appels HTTP d'une ressource dans un module (`produitsApi.lister`, `produitsApi.parId`, `produitsApi.modifier`) plutôt que de disperser des `fetch` dans les composants applique la même idée : une frontière unique, nommée selon le domaine, facile à remplacer par un faux dans les tests. Le cache de TanStack Query joue un rôle proche de la table d'identité : une même clé désigne une seule donnée partagée par tous les composants, au lieu de copies divergentes. Les magasins normalisés, avec une table d'entités indexée par identifiant, poussent l'analogie plus loin.

L'Unit of Work a lui aussi son équivalent : un formulaire d'édition est une unité de travail. Les modifications s'accumulent dans un brouillon local, les bibliothèques de formulaires savent lesquelles ont réellement changé (les champs modifiés), et la soumission envoie l'ensemble en une seule requête, qui réussit ou échoue d'un bloc. Annuler le formulaire revient à abandonner l'unité de travail sans rien écrire.

<aside class="retenir">

Le Repository présente au code métier une collection d'agrégats, avec une interface exprimée dans le langage du domaine et une implémentation reléguée à l'infrastructure : un dépôt par agrégat, chargé et enregistré entier. Il se distingue du DAO, orienté table. Spring Data génère des dépôts productifs, mais trop permissifs s'ils sont exposés tels quels. Les écrans de consultation gagnent à passer par des requêtes de lecture dédiées plutôt que de gonfler le dépôt. L'Unit of Work suit les objets créés, modifiés et supprimés pendant une opération et les écrit dans une seule transaction ; en JPA, c'est le contexte de persistance, avec son dirty checking et sa table d'identité. Un dépôt en mémoire, qui copie les objets comme le ferait une base, rend les tests rapides.

</aside>
