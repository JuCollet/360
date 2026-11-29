---
number: 43
title: "Idempotence et retries"
goal: "Rendre une opération rejouable sans effets en double, comme un paiement."
part: "IV"
---

Sur un réseau, l'échec n'est pas toujours franc. Un client envoie une requête de paiement, et le délai d'expiration tombe avant la réponse. Deux scénarios sont alors possibles, et le client ne peut pas les distinguer : soit la requête n'est jamais arrivée et rien n'a été débité, soit le serveur a bien débité la carte mais la réponse s'est perdue en route. Ne pas réessayer risque de perdre un paiement ; réessayer risque de débiter deux fois. Le même dilemme se pose pour un worker qui traite un message livré « au moins une fois », comme au chapitre 42, ou pour un utilisateur impatient qui clique deux fois sur « Payer ». La solution tient en deux notions complémentaires : rendre les opérations **idempotentes**, pour qu'un doublon soit sans effet, et encadrer les **nouveaux essais**, pour qu'ils réparent les pannes passagères sans aggraver les pannes sérieuses.

## Ce qu'est l'idempotence

Une opération est idempotente si l'exécuter plusieurs fois produit le même effet sur l'état du serveur que l'exécuter une seule fois. En mathématiques, f(f(x)) = f(x). « Fixer le solde à 50 euros » est idempotent ; « ajouter 10 euros au solde » ne l'est pas. L'idempotence porte sur l'effet, pas sur la réponse : supprimer une ressource renvoie `204` la première fois et `404` la seconde, mais l'état final est identique, la ressource n'existe plus, et l'opération reste idempotente.

HTTP classe ses méthodes selon cette propriété. `GET`, `HEAD` et `OPTIONS` sont **sûres** : elles ne modifient rien, et sont donc idempotentes. `PUT` et `DELETE` sont idempotentes sans être sûres : remplacer une ressource par la même représentation deux fois, ou la supprimer deux fois, donne le même résultat. `POST` n'est pas idempotente : deux `POST /commandes` créent normalement deux commandes. `PATCH` ne l'est pas par définition, même si un patch particulier peut l'être, par exemple « mettre le statut à `annulee` ». Ces garanties ne valent que si le serveur les respecte : un `GET` qui incrémente un compteur de vues ou un `PUT` qui ajoute une ligne à un historique trahissent le contrat, et les intermédiaires, caches, proxies, bibliothèques clientes qui réessaient automatiquement les méthodes idempotentes, produiront des effets inattendus.

## Rendre idempotent par conception

La meilleure idempotence est celle qui découle de la forme même des opérations.

- **Des valeurs absolues plutôt que des incréments.** « Le stock de cet article est de 12 » se rejoue sans risque ; « retirer 3 du stock » non. Quand un incrément est indispensable, on le rattache à un identifiant d'opération unique.
- **Un identifiant choisi par le client.** Au lieu de `POST /commandes`, le client génère un UUID et appelle `PUT /commandes/3f2a...` : la création devient un remplacement, idempotent par nature. Un second appel trouve la commande déjà présente et ne crée rien.
- **Des contraintes d'unicité.** Une contrainte unique en base sur un identifiant métier, comme le numéro de facture ou le couple « utilisateur, offre » d'une inscription, transforme un doublon en erreur de violation plutôt qu'en ligne en double. Une insertion du type `INSERT ... ON CONFLICT DO NOTHING` rend même le doublon silencieux.
- **Des mises à jour conditionnelles.** Une modification qui précise la version attendue, avec l'en-tête `If-Match` et l'ETag de la ressource, ou une colonne de version comme le verrou optimiste du chapitre 18, échoue si la ressource a déjà changé. Le serveur répond `412 Precondition Failed`, et un second envoi de la même modification ne s'applique pas deux fois.

## La clé d'idempotence pour POST

Certaines opérations ne se reformulent pas aussi facilement : un paiement, l'envoi d'un virement, la création d'une commande dont l'identifiant est attribué par le serveur. Pour elles, on utilise une **clé d'idempotence**, comme l'avait annoncé le chapitre 37. Le client génère un identifiant unique, en général un UUID, pour chaque intention de l'utilisateur, et l'envoie dans un en-tête, souvent nommé `Idempotency-Key`, popularisé par Stripe et en cours de normalisation à l'IETF. Le point essentiel est que la clé identifie l'intention, pas la tentative : tous les nouveaux essais d'un même paiement réutilisent la même clé, et un nouveau paiement en reçoit une nouvelle.

```javascript
POST /v1/paiements HTTP/1.1
Idempotency-Key: 8e1d7c52-4b0a-4f6e-9a51-2c7d3e9b1f04
Content-Type: application/json

{"commandeId": 42, "montant": 4990, "devise": "EUR"}
```

Côté serveur, le traitement suit un schéma précis. À la réception, le serveur cherche la clé dans une table dédiée. Si elle est absente, il l'enregistre avec le statut « en cours » et une empreinte du corps de la requête, exécute l'opération, puis stocke le code et le corps de la réponse. Si la clé est présente et l'opération terminée, il renvoie la réponse enregistrée sans rien refaire : le client obtient exactement ce qu'il aurait reçu la première fois. Si la clé est présente mais l'opération encore en cours, parce que deux tentatives sont arrivées presque en même temps, il répond `409 Conflict` pour que le client réessaie un peu plus tard. Si la clé est présente avec une empreinte différente, le client réutilise par erreur une clé pour une autre opération, et le serveur répond `422`.

```sql
CREATE TABLE cles_idempotence (
  cle           UUID        NOT NULL,
  client_id     BIGINT      NOT NULL,
  empreinte     TEXT        NOT NULL,
  statut        TEXT        NOT NULL,
  code_reponse  INT,
  corps_reponse JSONB,
  cree_le       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, cle)
);
```

La clé est rangée par client, pour qu'un appelant ne puisse ni rejouer ni deviner la réponse d'un autre, et elle est conservée pendant une durée bornée, souvent vingt-quatre heures, au-delà de laquelle aucun nouvel essai légitime n'arrive plus. L'enregistrement de la clé et l'effet de l'opération doivent être atomiques : s'ils vivent dans la même base, une seule transaction les englobe. Quand l'effet est externe, comme un appel au prestataire de paiement, on transmet à ce prestataire une clé d'idempotence dérivée de la sienne, pour que la garantie se propage tout au long de la chaîne.

## L'idempotence côté consommateur de messages

Un worker qui reçoit des messages livrés au moins une fois applique le même principe. Chaque message porte un identifiant unique. Le worker l'enregistre dans une table des messages traités, souvent appelée boîte de réception ou inbox, dans la même transaction que l'effet du traitement. Avant de traiter un message, il vérifie qu'il n'est pas déjà dans la table ; s'il y est, il l'acquitte sans rien faire. C'est le pendant, côté réception, du motif outbox du chapitre 42 : l'outbox garantit que le message part, l'inbox garantit qu'il ne s'applique qu'une fois.

Certains effets échappent à toute transaction, comme l'envoi d'un courriel ou d'une notification. On réduit alors le risque en enregistrant l'envoi juste avant ou juste après, en transmettant un identifiant de déduplication au prestataire quand il en accepte un, ou en acceptant qu'un doublon rare reste tolérable. La garantie « exactement une fois » de bout en bout n'existe pas dans un système distribué ; ce qui existe, c'est « au moins une fois » combiné à l'idempotence, qui produit un effet **en pratique une seule fois**.

## Quand réessayer, et quoi

Un nouvel essai n'a de sens que pour une erreur passagère. On réessaie les erreurs réseau, les délais dépassés, les codes `502 Bad Gateway`, `503 Service Unavailable` et `504 Gateway Timeout`, ainsi que le `429 Too Many Requests` du chapitre 41, en respectant son `Retry-After`. On ne réessaie pas les erreurs du client, `400`, `401`, `403`, `404`, `409` dans la plupart des cas, `422` : la même requête échouera de la même façon. Un `500` est ambigu : il peut venir d'un incident ponctuel ou d'un défaut permanent, et ne mérite au plus qu'un ou deux essais.

Surtout, on ne réessaie automatiquement que les opérations idempotentes ou protégées par une clé d'idempotence, comme l'avait annoncé le chapitre 39 pour les politiques de nouvel essai de gRPC, qui se déclarent méthode par méthode. Réessayer un `POST` non protégé après un délai dépassé, c'est parier que la première tentative n'est jamais arrivée.

## L'attente exponentielle avec gigue

Réessayer immédiatement ne sert à rien : le service qui vient de répondre `503` sera probablement encore indisponible dix millisecondes plus tard, et des milliers de clients qui réessaient en boucle l'empêchent de se relever. On espace donc les tentatives selon une **attente exponentielle** : 100 millisecondes, puis 200, 400, 800, avec un plafond, par exemple dix secondes, et un nombre maximal de tentatives. On y ajoute une **gigue**, une part aléatoire dans chaque délai. Sans elle, tous les clients qui ont échoué au même instant réessaient au même instant, et la vague de requêtes revient à chaque palier ; avec elle, les tentatives s'étalent.

```javascript
async function avecNouveauxEssais(appel, { essais = 5, base = 100, plafond = 10_000 } = {}) {
  for (let tentative = 0; ; tentative++) {
    try {
      return await appel();
    } catch (erreur) {
      if (!estPassagere(erreur) || tentative + 1 >= essais) throw erreur;
      const attenteMax = Math.min(plafond, base * 2 ** tentative);
      const attente = erreur.retryAfterMs ?? Math.random() * attenteMax; // gigue complète
      await new Promise((resoudre) => setTimeout(resoudre, attente));
    }
  }
}
```

Le nombre de tentatives se borne aussi en durée totale : une requête utilisateur qui a déjà attendu huit secondes n'a plus de raison d'être réessayée, l'utilisateur est parti. Cette **échéance** se propage idéalement d'un service à l'autre, chacun sachant combien de temps il lui reste, comme le font les échéances de gRPC.

## Les tempêtes de nouveaux essais

Les nouveaux essais mal maîtrisés transforment un incident en panne générale. Le cas typique est l'**amplification** : un frontend réessaie trois fois, la passerelle réessaie trois fois chaque appel, le service réessaie trois fois chaque requête vers la base. Une seule action utilisateur produit jusqu'à vingt-sept requêtes sur une base déjà en difficulté. La règle est de ne réessayer qu'à un seul niveau de la chaîne, en général au plus près de l'appel qui échoue, et de laisser les autres niveaux échouer franchement.

D'autres protections complètent ce dispositif. Un **budget de nouveaux essais** limite les tentatives supplémentaires à une fraction du trafic, par exemple dix pour cent : au-delà, on considère que le service en aval est en panne et l'on cesse de réessayer. Le **disjoncteur**, qui coupe temporairement les appels vers un service défaillant pour le laisser récupérer, est présenté dans la partie consacrée aux systèmes distribués. Enfin, après une panne, le retour simultané de tous les clients forme un **troupeau tonitruant** que la gigue et une remontée progressive de la charge permettent d'absorber.

## Côté frontend

L'interface participe à l'idempotence. On génère la clé d'idempotence à l'ouverture du formulaire de paiement, ou au premier clic, et on la conserve pour tous les essais de cette même intention, au lieu d'en créer une à chaque appel. On désactive le bouton pendant l'envoi, ce qui réduit les doubles clics sans suffire à les empêcher tous : seule la clé côté serveur offre une garantie. Dans TanStack Query, les mutations ne sont pas réessayées par défaut, à juste titre ; si on active les nouveaux essais pour une mutation, la clé doit être fixée en dehors de la fonction de mutation pour rester la même d'une tentative à l'autre. Une application qui met des actions en attente hors connexion pour les rejouer au retour du réseau a besoin de la même discipline : chaque action en attente porte sa clé.

<aside class="key-takeaways">

Une opération est idempotente quand la répéter laisse l'état du serveur inchangé après la première fois ; `GET`, `PUT` et `DELETE` le sont, `POST` non. On obtient l'idempotence par conception, valeurs absolues, identifiants choisis par le client, contraintes d'unicité, mises à jour conditionnelles, ou par une clé d'idempotence, générée par intention et non par tentative, que le serveur mémorise avec la réponse pour la renvoyer aux doublons. Les consommateurs de messages dédupliquent par identifiant de message. On ne réessaie que les erreurs passagères et les opérations idempotentes ou protégées, avec une attente exponentielle, de la gigue, une échéance, à un seul niveau de la chaîne et dans un budget limité.

</aside>
