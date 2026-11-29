---
numero: 60
titre: "Adapter, Facade et Proxy"
objectif: "Isoler du code externe ou complexe derrière une interface propre."
partie: "VI"
---

Toute application dépend de code qu'elle ne maîtrise pas : le SDK d'un prestataire de paiement, une bibliothèque de génération de PDF, une API héritée aux conventions étranges, un sous-système interne devenu trop complexe. Laisser ce code se répandre partout a un coût : chaque appelant doit connaître ses particularités, et le jour où il change ou doit être remplacé, des dizaines de fichiers sont touchés. Trois patterns structurels répondent à ce problème en plaçant un objet intermédiaire devant le code difficile. Le chapitre 56 a montré qu'ils ont presque la même structure et se distinguent par leur intention : l'Adapter **traduit** une interface, la Facade la **simplifie**, le Proxy la **contrôle**. Ce chapitre les présente tour à tour, en Java et en JavaScript, avec les pièges propres à chacun.

## Le problème : du code externe qui fuit partout

Un service de commande utilise directement le SDK d'un prestataire de paiement. Les types du SDK (`ChargeX`, `ChargeParamsX`) apparaissent dans les signatures, ses exceptions remontent jusqu'aux contrôleurs, ses montants sont exprimés en centimes alors que le reste de l'application manipule des objets `Montant`. Au bout de quelques mois, vingt classes connaissent le SDK. Changer de prestataire, ou simplement passer à une version majeure du SDK, devient un chantier.

Le même phénomène touche les sous-systèmes internes. Pour inscrire un utilisateur, il faut créer le compte, initialiser ses préférences, l'abonner à la lettre d'information et envoyer un courriel de bienvenue, dans le bon ordre. Si chaque point d'entrée (formulaire web, import en masse, API partenaire) refait cette séquence, elle finit par diverger. Dans les deux cas, la solution consiste à placer un objet intermédiaire qui concentre la connaissance du code difficile.

## Adapter : traduire une interface

L'**Adapter** rend un objet existant compatible avec l'interface qu'attend le code client. Le client définit ce dont il a besoin, dans ses propres termes ; l'adaptateur implémente cette interface en appelant le code externe et en traduisant dans les deux sens.

```java
// Interface définie par l'application, dans ses termes
public interface PasserellePaiement {
    ResultatPaiement debiter(Montant montant, MoyenPaiement moyen);
}

// Adaptateur : la seule classe qui connaît le SDK
public class PasserelleFournisseurX implements PasserellePaiement {
    private final ClientFournisseurX sdk;

    public ResultatPaiement debiter(Montant montant, MoyenPaiement moyen) {
        try {
            ChargeX charge = sdk.charges().create(
                new ChargeParamsX(montant.enCentimes(), montant.devise().code(), moyen.jeton()));
            return ResultatPaiement.accepte(charge.getId());
        } catch (CardDeclinedExceptionX e) {
            return ResultatPaiement.refuse(e.getDeclineCode());
        } catch (ApiConnectionExceptionX e) {
            throw new PasserelleIndisponible(e);
        }
    }
}
```

On reconnaît l'adaptateur secondaire de l'architecture hexagonale du chapitre 49 : l'interface est un port possédé par l'application, et l'adaptateur est le seul endroit qui connaît le prestataire. La traduction porte sur trois choses. Les **données** : centimes et codes de devise d'un côté, objets valeur de l'autre. Les **erreurs** : les exceptions techniques du SDK deviennent des résultats métier (un paiement refusé) ou des exceptions de l'application (une passerelle indisponible). Les **concepts** : quand le modèle du prestataire diffère profondément de celui de l'application, l'adaptateur devient une véritable couche anticorruption au sens du chapitre 51.

## L'Adapter en JavaScript

En JavaScript, un adaptateur est souvent une simple fonction de conversion. Le cas le plus courant côté frontend est l'adaptation d'une réponse d'API au modèle utilisé par l'interface :

```javascript
type CommandeApi = { order_id: string; total_cents: number; created_at: string; status: "P" | "S" | "C" };

function versCommande(api: CommandeApi): Commande {
  return {
    id: api.order_id,
    total: api.total_cents / 100,
    creeeLe: new Date(api.created_at),
    statut: { P: "en_attente", S: "expediee", C: "annulee" }[api.status],
  };
}
```

Placée dans la couche d'accès aux données, cette fonction évite que des noms comme `total_cents` ou des codes comme `"S"` se répandent dans les composants. Le jour où l'API change, une seule fonction est modifiée. Node fournit un autre adaptateur célèbre : `util.promisify`, qui transforme une fonction à callback en fonction renvoyant une promesse, pour l'utiliser avec `await`.

## Facade : simplifier un sous-système

La **Facade** fournit une interface simple et unifiée à un ensemble de classes complexe. Elle ne change pas une interface pour la rendre compatible ; elle en offre une nouvelle, de plus haut niveau, qui cache la coordination de plusieurs éléments.

```java
@Service
public class Inscription {
    private final Comptes comptes;
    private final Preferences preferences;
    private final LettreInformation lettre;
    private final Courriels courriels;

    @Transactional
    public CompteId inscrire(DemandeInscription demande) {
        CompteId id = comptes.creer(demande.email(), demande.motDePasse());
        preferences.initialiserParDefaut(id, demande.langue());
        if (demande.accepteLettre()) lettre.abonner(demande.email());
        courriels.envoyerBienvenue(demande.email(), demande.langue());
        return id;
    }
}
```

Chaque point d'entrée appelle `inscrire`, et la séquence n'existe qu'à un endroit. La Facade ne supprime pas l'accès aux classes sous-jacentes : un code qui a un besoin particulier peut toujours les utiliser directement. On remarque que cette façade ressemble beaucoup à un cas d'utilisation de la clean architecture présentée au chapitre 50, ce qui n'est pas un hasard : un service applicatif est souvent une façade sur le domaine. La façade s'applique aussi aux bibliothèques : une classe `GenerateurPdf` qui expose `genererFacture(facture)` cache les dizaines d'appels nécessaires à une bibliothèque de mise en page.

À l'échelle d'un système, le BFF du chapitre 54 est une façade réseau : il offre au frontend une API taillée pour ses écrans, qui cache plusieurs services en arrière-plan.

## Proxy : contrôler l'accès

Le **Proxy** se place devant un objet en exposant exactement la même interface, pour contrôler l'accès à cet objet sans que le client s'en aperçoive. Il existe plusieurs familles de proxies, selon ce qu'ils contrôlent :

- **Proxy virtuel** : il retarde la création ou le chargement d'un objet coûteux jusqu'à son premier usage (chargement différé).
- **Proxy de protection** : il vérifie les autorisations avant de transmettre l'appel.
- **Proxy distant** : il représente localement un objet situé sur une autre machine, comme le stub d'un client gRPC présenté au chapitre 39, qui transforme un appel de méthode en requête réseau.
- **Proxy de cache** : il renvoie un résultat déjà calculé au lieu de rappeler l'objet réel, sur le principe du cache à côté du chapitre 44.
- **Proxy technique** : il entoure l'appel d'un comportement transversal, comme l'ouverture et la validation d'une transaction.

La frontière avec le Decorator du chapitre 61 est mince, puisque les deux gardent la même interface. La différence est d'intention : le Proxy contrôle l'accès à l'objet (s'il est appelé, quand, par qui), le Decorator enrichit ce qu'il fait.

## Les proxies de Spring et de JPA

Spring et JPA reposent massivement sur des proxies générés à l'exécution, et les comprendre explique plusieurs bogues classiques. Quand un bean porte `@Transactional`, `@Cacheable` ou `@PreAuthorize`, Spring n'injecte pas l'objet lui-même mais un proxy qui l'entoure : le proxy ouvre la transaction, appelle la vraie méthode, puis valide ou annule. Le piège le plus connu est l'**auto-invocation** :

```java
@Service
public class ServiceCommande {
    public void traiterLot(List<Commande> lot) {
        lot.forEach(this::traiter); // appel interne : le proxy est contourné
    }

    @Transactional
    public void traiter(Commande c) { /* aucune transaction ouverte ici ! */ }
}
```

L'appel `this.traiter` part de l'objet réel, pas du proxy, si bien que l'annotation est ignorée. La solution consiste à déplacer la méthode transactionnelle dans un autre bean, ou à placer la transaction sur la méthode appelée de l'extérieur. Le même mécanisme explique pourquoi `@Transactional` n'a pas d'effet sur une méthode privée.

JPA utilise des proxies virtuels pour le chargement différé : une relation `@ManyToOne(fetch = LAZY)` renvoie un proxy qui ne charge l'entité qu'au premier accès. Si ce premier accès a lieu après la fermeture de la transaction, par exemple lors de la sérialisation en JSON dans le contrôleur, on obtient une `LazyInitializationException`. C'est l'une des raisons de convertir les entités en DTO à l'intérieur de la transaction, comme le recommande le chapitre 45.

## Le Proxy natif de JavaScript

JavaScript dispose d'un objet `Proxy` intégré au langage, qui intercepte les opérations fondamentales sur un objet : lecture et écriture de propriétés, appel de fonction, suppression.

```javascript
function avecJournal<T extends object>(cible: T): T {
  return new Proxy(cible, {
    get(objet, propriete, recepteur) {
      const valeur = Reflect.get(objet, propriete, recepteur);
      if (typeof valeur !== "function") return valeur;
      return (...args: unknown[]) => {
        console.debug(`appel de ${String(propriete)}`, args);
        return valeur.apply(objet, args);
      };
    },
  });
}

const api = avecJournal(clientApi);
```

Ce mécanisme est au cœur de plusieurs bibliothèques que les développeurs frontend utilisent tous les jours. La réactivité de Vue et de MobX repose sur des proxies qui détectent les lectures (pour savoir de quoi dépend un composant) et les écritures (pour déclencher un nouveau rendu). Immer, utilisé par Redux Toolkit, fournit un brouillon sous forme de proxy : on écrit `brouillon.total = 10` comme si l'on mutait l'objet, et le proxy enregistre les modifications pour produire une nouvelle version immuable.

## Tester derrière la frontière

Isoler le code externe derrière une interface a un bénéfice immédiat pour les tests. Puisque le service de commande ne connaît que `PasserellePaiement`, ses tests peuvent utiliser un faux en mémoire, au sens du chapitre 49, qui accepte ou refuse les paiements selon le scénario voulu, sans réseau ni compte de test chez le prestataire. Les cas difficiles à provoquer avec le vrai service, comme une passerelle indisponible ou un refus pour fraude, deviennent triviaux à simuler.

L'adaptateur lui-même mérite des tests différents. Comme il est le seul endroit qui connaît le SDK, c'est lui qu'il faut vérifier contre le vrai comportement du prestataire, en environnement de test ou contre un serveur simulé qui rejoue des réponses enregistrées. On contrôle surtout les traductions : un code de refus donné produit bien le bon résultat métier, un délai dépassé produit bien `PasserelleIndisponible`. Un test de contrat, joué à la fois contre le faux et contre l'adaptateur réel, garantit que les deux se comportent de la même façon, et donc que les tests du service restent représentatifs. Côté frontend, des outils d'interception des requêtes réseau jouent le même rôle : les composants sont testés contre des réponses simulées, et la fonction d'adaptation est testée séparément avec des exemples de réponses réelles.

## Choisir entre les trois

Une question suffit souvent à trancher. Si l'objet intermédiaire **change l'interface** pour la rendre conforme à ce qu'attend le client, c'est un Adapter. S'il **offre une interface nouvelle et plus simple** sur plusieurs éléments, c'est une Facade. S'il **garde la même interface** pour contrôler l'accès, c'est un Proxy. Les patterns se combinent d'ailleurs naturellement : une façade `GenerateurPdf` peut s'appuyer sur un adaptateur vers la bibliothèque, lui-même entouré d'un proxy de cache. Nommer chaque rôle séparément aide à garder chaque classe simple.

## Pièges courants

Le piège principal de l'Adapter est l'**adaptateur qui fuit** : une interface qui expose les types du SDK (`ChargeX` en valeur de retour) ou laisse passer ses exceptions n'isole rien, et le changement de prestataire touchera quand même les appelants. Un autre écueil est l'interface miroir, déjà décrite au chapitre 49 : une interface qui recopie méthode par méthode l'API du prestataire, au lieu d'exprimer le besoin de l'application.

La Facade, elle, peut devenir un **objet divin** : à force d'y ajouter des méthodes pratiques, elle finit par connaître tout le système. On la découpe alors par cas d'utilisation. Le Proxy a le défaut de ses qualités : son comportement est **invisible** à la lecture du code. Un appel qui semble anodin ouvre une transaction, déclenche une requête de chargement différé ou consulte un cache périmé. Les problèmes de performance du type « N+1 requêtes », où le parcours d'une liste déclenche une requête par élément, viennent souvent de proxies de chargement différé dont personne n'avait conscience.

<aside class="retenir">

Adapter, Facade et Proxy placent un objet intermédiaire devant du code externe ou complexe, mais avec des intentions différentes. L'Adapter traduit une interface étrangère vers celle que définit l'application, en convertissant données, erreurs et concepts ; c'est l'adaptateur des ports du chapitre 49, et la fonction de conversion des réponses d'API côté frontend. La Facade offre une interface simple sur un sous-système, qu'il s'agisse d'une séquence de services ou d'une bibliothèque, et ressemble souvent à un cas d'utilisation. Le Proxy garde la même interface pour contrôler l'accès : chargement différé, autorisation, appel distant, cache, transaction. Les proxies de Spring expliquent le piège de l'auto-invocation, ceux de JPA la `LazyInitializationException`, et le `Proxy` natif de JavaScript fonde la réactivité de plusieurs bibliothèques.

</aside>
