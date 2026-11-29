---
numero: 50
titre: "Clean architecture et architecture hexagonale"
objectif: "Comprendre ces modèles et savoir quand ils sont excessifs."
partie: "V"
---

L'architecture hexagonale, la clean architecture et l'architecture en oignon sont souvent présentées comme trois écoles concurrentes, avec leurs schémas en cercles concentriques et leurs dossiers aux noms imposants. Elles disent pourtant presque la même chose : le métier est au centre, il ne dépend de rien de technique, et toutes les dépendances pointent vers lui. Le chapitre 49 a posé le mécanisme qui rend cela possible, l'inversion des dépendances et les ports et adaptateurs. Ce chapitre s'intéresse à l'architecture qui en résulte à l'échelle d'une application : comment elle s'organise, ce qu'est un cas d'utilisation, où placer la validation, les transactions ou la sécurité, ce que coûtent les correspondances entre couches, et surtout dans quels cas tout cela est excessif. Car ces modèles, appliqués à une application qui ne fait que lire et écrire des formulaires, produisent beaucoup de fichiers pour peu de bénéfices.

## Une même famille de modèles

L'**architecture hexagonale** (2005) a posé l'idée centrale : un cœur applicatif entouré d'adaptateurs qui le relient au monde extérieur à travers des ports, sans distinction de nature entre l'interface utilisateur et la base de données. L'**architecture en oignon** (2008) a ajouté une organisation concentrique du cœur : le modèle du domaine au centre, puis les services du domaine, puis les services applicatifs, et l'infrastructure à l'extérieur. La **clean architecture** (2012) a synthétisé ces approches dans un schéma devenu célèbre, avec une règle unique et quatre cercles.

Leur point commun est de rompre avec l'architecture en couches traditionnelle, où la présentation dépend du métier, qui dépend de l'accès aux données. Dans ce modèle classique, le métier dépend de la base : le schéma des tables façonne les objets métier, et l'on finit par concevoir l'application à partir de la base de données. Les trois modèles inversent cette dernière flèche, de sorte que la base devient un détail branché sur le métier, au même titre que l'interface web.

## Les cercles de la clean architecture

La clean architecture organise le code en cercles concentriques, du plus stable au plus changeant. Au centre, les **entités** portent les règles métier fondamentales, celles qui existeraient même sans logiciel : une commande ne peut pas être expédiée avant d'être payée, une remise ne peut pas dépasser le prix. Autour, les **cas d'utilisation** orchestrent ces entités pour réaliser une opération propre à l'application : passer une commande, annuler un abonnement. Ils définissent les ports dont ils ont besoin. Plus loin, les **adaptateurs d'interface** traduisent entre le format des cas d'utilisation et celui du monde extérieur : contrôleurs, présentateurs, passerelles vers la base. Enfin, la couche la plus externe contient les **frameworks et pilotes** : le framework web, l'ORM, le pilote de la base, les bibliothèques des prestataires.

Le nombre de cercles n'est pas sacré ; leur auteur précise qu'on peut en avoir plus ou moins. Ce qui compte, c'est leur ordre : du plus abstrait et stable au centre au plus concret et volatil à l'extérieur. On reconnaît le principe des dépendances stables du chapitre 47, appliqué à toute l'application.

## La règle de dépendance

Le schéma se résume à une seule **règle de dépendance** : le code source ne peut dépendre que de cercles plus intérieurs. Une entité ne connaît pas les cas d'utilisation ; un cas d'utilisation ne connaît pas le contrôleur qui l'appelle ni la base qui stocke ses données ; aucun nom défini dans un cercle extérieur, classe, fonction, annotation ou format de données, n'apparaît dans un cercle intérieur.

Cette règle a des conséquences concrètes. Une entité métier ne porte pas d'annotations JPA ou Jackson, puisque ce sont des détails des cercles externes. Un cas d'utilisation ne reçoit pas un objet `HttpServletRequest` ni ne renvoie un `ResponseEntity`. Quand le flux de contrôle doit aller de l'intérieur vers l'extérieur, par exemple pour enregistrer une commande, le cas d'utilisation appelle un port qu'il définit, et l'adaptateur extérieur l'implémente : c'est exactement l'inversion du chapitre 49. Comme au chapitre 46 pour les modules, cette règle ne tient que si elle est vérifiée automatiquement, par des tests d'architecture qui échouent quand un paquet du domaine importe un paquet d'infrastructure.

## Anatomie d'un cas d'utilisation

Le cas d'utilisation est la pièce caractéristique de ces architectures. Il représente une intention de l'utilisateur et en orchestre l'exécution, sans contenir lui-même les règles métier, qui restent dans les entités.

```java
public class AnnulerCommande {

    private final Commandes commandes;          // port secondaire
    private final Remboursements remboursements; // port secondaire
    private final Horloge horloge;               // port secondaire

    public AnnulerCommande(Commandes c, Remboursements r, Horloge h) {
        this.commandes = c; this.remboursements = r; this.horloge = h;
    }

    public ResultatAnnulation executer(AnnulerCommandeDemande demande) {
        Commande commande = commandes.trouver(demande.commandeId())
            .orElseThrow(() -> new CommandeIntrouvable(demande.commandeId()));
        commande.annuler(horloge.maintenant());   // règle métier dans l'entité
        commandes.enregistrer(commande);
        if (commande.etaitPayee()) {
            remboursements.demander(commande.id(), commande.total());
        }
        return new ResultatAnnulation(commande.id(), commande.statut());
    }
}
```

Plusieurs détails sont révélateurs. Le cas d'utilisation reçoit un objet de demande propre et renvoie un objet de résultat propre, sans rien savoir du HTTP. Il délègue la règle « une commande expédiée ne peut plus être annulée » à l'entité, dans la méthode `annuler`. Même l'heure courante passe par un port, ce qui rend le comportement testable de façon déterministe. Le contrôleur, adaptateur primaire, se limite à traduire la requête HTTP en demande et le résultat en réponse. Le même cas d'utilisation peut être déclenché par un consommateur de messages ou une tâche planifiée sans modification.

Il existe deux styles d'organisation : une classe par cas d'utilisation, comme ci-dessus, qui rend chaque intention visible dans l'arborescence et facile à tester, ou un service applicatif qui regroupe plusieurs cas d'utilisation d'un même domaine. Le second est plus compact, le premier évite les services fourre-tout de plusieurs centaines de lignes.

## Les correspondances entre couches

Le coût le plus visible de ces architectures est la **correspondance** (mapping) entre les représentations de chaque couche. Une commande peut exister en quatre versions : le DTO de la requête HTTP, la demande du cas d'utilisation, l'entité du domaine et l'entité JPA de persistance, avec le code de conversion entre chacune. C'est fastidieux, et c'est souvent ce qui décourage les équipes.

Il faut distinguer les correspondances utiles des correspondances rituelles. Séparer le DTO de l'API de l'entité est presque toujours justifié, pour les raisons de sécurité et de contrat vues au chapitre 45. Séparer l'entité du domaine de l'entité de persistance est plus discutable : c'est le prix d'un domaine totalement indépendant de l'ORM, mais beaucoup d'équipes acceptent un compromis, en annotant directement les entités du domaine avec JPA, en sachant que l'ORM influence alors un peu leur forme (constructeur sans argument, champs non `final`, collections modifiables). Ce compromis enfreint la règle de dépendance, mais il est souvent raisonnable : l'important est qu'il soit conscient et que les règles métier restent dans les entités. Des bibliothèques de génération de correspondances réduisent le code répétitif, au prix d'erreurs parfois silencieuses quand un champ est renommé.

## Où placer quoi

Plusieurs préoccupations transversales trouvent leur place naturelle dans ce découpage. La **validation de format** (champ obligatoire, adresse électronique bien formée, longueur maximale) se fait dans l'adaptateur primaire, à l'entrée, avec les annotations de validation du chapitre 45. Les **invariants métier** (le total d'une commande est la somme de ses lignes, une date de fin suit une date de début) sont garantis par les entités elles-mêmes, qui refusent d'entrer dans un état invalide ; on les crée au moyen de constructeurs ou de méthodes de fabrique qui vérifient leurs paramètres. Les **règles d'application** (un client ne peut annuler que ses propres commandes) relèvent du cas d'utilisation.

La **frontière transactionnelle** correspond en général au cas d'utilisation : tout ce qu'il fait réussit ou échoue ensemble. On l'exprime souvent par un `@Transactional` sur le cas d'utilisation ou sur un adaptateur qui l'enveloppe, selon le degré de pureté recherché. Les effets externes, comme le remboursement de l'exemple, gagnent à passer par un événement publié avec le motif outbox du chapitre 42, pour ne pas être exécutés si la transaction échoue. L'**authentification** est traitée par l'adaptateur primaire et la chaîne de filtres ; l'**autorisation** fine, qui dépend des données métier, appartient au cas d'utilisation. Les **erreurs** métier sont des exceptions ou des résultats du domaine, que l'adaptateur primaire traduit en codes HTTP.

## Combiner avec le découpage par fonctionnalité

Une erreur fréquente consiste à appliquer ces cercles comme des dossiers techniques au niveau de toute l'application : un dossier `domain`, un dossier `application`, un dossier `infrastructure`, chacun contenant toutes les fonctionnalités. On retombe dans la cohésion logique dénoncée au chapitre 47. La combinaison qui fonctionne le mieux applique d'abord le découpage par module métier du chapitre 46, puis, à l'intérieur de chaque module qui le justifie, l'organisation en cercles.

```javascript
commandes/
  domaine/          // Commande, LigneCommande, règles métier
  application/      // AnnulerCommande, PasserCommande, ports
  infrastructure/   // CommandesJpa, RemboursementsHttp, CommandeController
catalogue/          // module simple : organisation directe, sans cercles
```

Une approche voisine, l'**architecture en tranches verticales** (vertical slice architecture), pousse le découpage par fonctionnalité jusqu'au bout : chaque opération (annuler une commande, lister les commandes) forme une tranche autonome, du contrôleur à la requête SQL, avec le minimum d'abstraction partagée. Elle accepte un peu de duplication entre tranches en échange de modifications très localisées, et réserve les abstractions aux endroits où la logique métier est réellement riche.

## Quand ces modèles sont excessifs

Ces architectures protègent un métier riche et durable contre l'évolution des technologies. Quand le métier est mince, elles coûtent plus qu'elles ne rapportent. Une application essentiellement CRUD, où chaque écran lit et écrit une table avec peu de règles, gagne peu à avoir des entités du domaine distinctes, des cas d'utilisation qui ne font que relayer l'appel au dépôt et quatre représentations de chaque objet. On reconnaît l'excès à plusieurs signes : des cas d'utilisation d'une ligne qui appellent un dépôt, des entités sans aucun comportement, des interfaces qui ont une seule implémentation et aucune perspective d'en avoir une autre, et des modifications simples, comme l'ajout d'un champ, qui touchent huit fichiers.

L'argument souvent avancé, « cela permettra de changer de base de données », est rarement décisif : ces changements sont rares, et la difficulté réside surtout dans les données et les requêtes, que l'architecture ne fait pas disparaître. Les vrais bénéfices sont ailleurs : tester les règles métier sans infrastructure, isoler le métier des prestataires externes qui changent, brancher plusieurs points d'entrée sur les mêmes cas d'utilisation, et rendre les règles lisibles en un seul endroit. La décision raisonnable se prend module par module : architecture en cercles pour les modules au métier riche (tarification, facturation, gestion de contrats), organisation directe pour les modules simples.

## Côté frontend

Le frontend connaît les mêmes tensions. Certaines équipes appliquent la clean architecture à leurs applications React, avec des entités, des cas d'utilisation, des dépôts et des présentateurs, et obtiennent souvent beaucoup de cérémonie pour une logique qui tient dans quelques hooks. La version pragmatique en reprend l'esprit : garder la logique métier et les transformations dans des fonctions pures, indépendantes de React ; isoler l'accès aux API derrière des fonctions ou des hooks dédiés, injectables par un Context pour les tests ; laisser les composants se concentrer sur l'affichage et les interactions. La règle de dépendance s'énonce alors simplement : les fonctions métier n'importent ni React, ni la bibliothèque de composants, ni le client HTTP.

<aside class="retenir">

Architecture hexagonale, en oignon et clean architecture partagent une idée : le métier au centre, indépendant des détails, et toutes les dépendances pointant vers lui, à l'inverse des couches traditionnelles où le métier dépend de la base. La clean architecture distingue entités (règles fondamentales), cas d'utilisation (orchestration d'une intention, définition des ports), adaptateurs d'interface et frameworks, sous une seule règle : ne dépendre que des cercles intérieurs. Le cas d'utilisation reçoit une demande, s'appuie sur les entités et les ports, renvoie un résultat, et délimite en général la transaction. Les correspondances entre couches ont un coût ; séparer DTO et entité est presque toujours utile, séparer domaine et persistance est un choix. On combine ces cercles avec le découpage par module métier, et on les réserve aux modules dont le métier est riche.

</aside>
