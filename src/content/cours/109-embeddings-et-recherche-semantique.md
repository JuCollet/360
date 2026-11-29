---
numero: 109
titre: "Embeddings et recherche sémantique"
objectif: "Comprendre comment on représente le sens en vecteurs et les bases vectorielles."
partie: "XIII"
---

Une recherche classique trouve les documents qui contiennent les mots tapés. Elle échoue dès que l'utilisateur et le document ne parlent pas la même langue de mots : « remboursement » ne trouve pas une page intitulée « obtenir un avoir », « ordinateur lent » ne trouve pas « optimiser les performances du poste ». Les **embeddings** résolvent ce problème en représentant le sens d'un texte par une liste de nombres, de façon que deux textes qui veulent dire la même chose soient proches, même sans mot commun. Ce chapitre montre comment on obtient ces vecteurs, comment on mesure leur proximité, comment on les indexe à grande échelle et ce que valent les bases vectorielles. Il prépare le RAG du chapitre 110, qui s'appuie entièrement sur cette recherche.

## Représenter le sens par un vecteur

Le chapitre 108 a montré qu'un LLM transforme chaque token en vecteur, et que ces vecteurs placent les sens voisins à proximité. Un **embedding** applique la même idée à un texte entier, une phrase, un paragraphe ou une page : un modèle le transforme en un vecteur de taille fixe, quelques centaines à quelques milliers de nombres, qui résume son sens.

L'intuition géométrique suffit. Chaque texte devient un point dans un espace à mille dimensions ou plus. Les textes qui parlent de remboursement se regroupent dans une région, ceux qui parlent de livraison dans une autre, et une question sur un avoir tombe près des premiers. Les dimensions n'ont pas de signification lisible, il n'y a pas de « dimension du remboursement » : seule la position relative des points compte.

```javascript
"Comment obtenir un avoir ?"      → [ 0.021, -0.113, 0.087, ...]
"Procédure de remboursement"      → [ 0.019, -0.098, 0.091, ...]
"Délais de livraison en Belgique" → [-0.064,  0.042, 0.010, ...]

proximité(avoir, remboursement) = 0,86   ← même intention
proximité(avoir, livraison)     = 0,21
```

## Les modèles d'embedding

On n'obtient pas ces vecteurs avec un modèle génératif ordinaire, mais avec un **modèle d'embedding**, entraîné spécifiquement pour cette tâche. L'entraînement le plus courant est contrastif : on lui présente des paires de textes qui vont ensemble, une question et sa réponse, un titre et son article, deux reformulations, et on l'ajuste pour rapprocher leurs vecteurs tout en éloignant ceux des textes sans rapport.

Ces modèles sont beaucoup plus petits et moins chers que les LLM génératifs : quelques centaines de millions de paramètres suffisent souvent, et le prix d'un appel hébergé se compte en fractions de centime pour des milliers de textes. Plusieurs caractéristiques guident le choix. La **dimension** du vecteur influe sur la place occupée et la vitesse de recherche. La longueur maximale d'entrée, quelques centaines à quelques milliers de tokens, fixe la taille des morceaux qu'on peut encoder. La couverture des langues compte pour un contenu en français, et certains modèles sont multilingues au point de rapprocher une question en néerlandais d'un document en français. Enfin, certains modèles distinguent l'encodage d'une requête de celui d'un document, parce qu'une question courte et un paragraphe de réponse ne se ressemblent pas en surface.

Des classements publics comparent les modèles sur des tâches standard, mais le seul juge fiable reste une évaluation sur ses propres données, comme le décrira le chapitre 112.

## Mesurer la proximité

La mesure la plus utilisée est la **similarité cosinus** : le cosinus de l'angle entre deux vecteurs, qui vaut 1 pour deux vecteurs de même direction, 0 pour deux vecteurs sans rapport. Elle ignore la longueur des vecteurs et ne regarde que leur direction. Quand les vecteurs sont normalisés à une longueur de 1, ce que font la plupart des modèles, le cosinus se réduit au **produit scalaire**, plus rapide à calculer, et l'ordre des résultats est le même qu'avec la distance euclidienne.

```javascript
function cosinus(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
```

Les valeurs absolues trompent. Selon le modèle, deux textes sans rapport peuvent obtenir 0,2 ou 0,6, et deux paraphrases 0,8 ou 0,95. Un seuil fixe, « pertinent au-dessus de 0,75 », ne se transpose donc pas d'un modèle à l'autre : il se calibre sur des exemples réels, et l'on raisonne d'abord en classement relatif, les k plus proches.

## Recherche sémantique et recherche lexicale

La **recherche sémantique** compare les vecteurs de la requête et des documents. Elle trouve les synonymes, les reformulations, les questions posées avec d'autres mots, et elle tolère les fautes de frappe et les variations de langue. Mais elle a des angles morts que la recherche classique n'a pas.

La **recherche lexicale**, celle des moteurs plein texte, cherche les termes eux-mêmes et les pondère par leur rareté, avec des algorithmes comme BM25. Elle excelle sur ce que les embeddings captent mal : un code d'erreur `E4021`, une référence de produit, un nom propre rare, un identifiant de ticket, un terme technique précis. Pour un embedding, `E4021` et `E4012` se ressemblent beaucoup ; pour un index plein texte, ce sont deux termes distincts. Elle est aussi explicable, puisqu'on voit quels mots ont correspondu.

Aucune des deux ne domine l'autre. Pour une recherche dans une documentation, un support client ou une base de connaissances, la combinaison des deux, présentée plus loin, donne presque toujours les meilleurs résultats.

## Indexer un corpus

Construire un index sémantique suit trois étapes. On **découpe** les documents en morceaux, parce qu'un modèle d'embedding a une entrée limitée et qu'un vecteur unique pour une page de vingt sections dilue tous ses sujets ; les stratégies de découpage sont détaillées au chapitre 110. On **calcule** l'embedding de chaque morceau, par lots pour amortir les appels. On **stocke** chaque vecteur avec le texte du morceau, un identifiant du document source et des métadonnées utiles au filtrage : langue, date, produit, droits d'accès.

À la requête, on calcule l'embedding de la question avec le même modèle, puis on cherche les morceaux dont les vecteurs sont les plus proches. Le même modèle est une condition stricte : deux modèles différents produisent des espaces incompatibles, et comparer leurs vecteurs n'a aucun sens.

L'indexation est un traitement par lots, idéalement idempotent, qui s'intègre aux files du chapitre 42 : un document modifié produit un événement, un worker recalcule ses morceaux et remplace ses anciens vecteurs. Une empreinte du contenu de chaque morceau évite de recalculer ce qui n'a pas changé.

## Le coût de la recherche exacte

La recherche exacte compare la requête à chaque vecteur stocké. Avec un million de morceaux en dimension 1 024, cela représente un milliard de multiplications par requête : de l'ordre de O(n × d) au sens du chapitre 102. C'est acceptable jusqu'à quelques dizaines ou centaines de milliers de vecteurs, surtout avec des instructions SIMD, mais pas au-delà pour une recherche interactive. La mémoire suit la même logique : un million de vecteurs de 1 024 flottants sur 4 octets occupent 4 Go, avant tout index.

## Les index approchés

Pour aller plus vite, on renonce à la garantie de trouver exactement les plus proches et l'on accepte d'en manquer quelques-uns : c'est la recherche des **plus proches voisins approchés**. Elle repose sur des structures du chapitre 103, comme les graphes et les structures probabilistes, appliquées à la géométrie.

L'index le plus répandu, **HNSW** (Hierarchical Navigable Small World), est un graphe à plusieurs niveaux. Chaque vecteur est relié à quelques voisins proches. Les niveaux supérieurs ne contiennent qu'une fraction des points, reliés par de longues arêtes, comme les autoroutes d'une carte ; les niveaux inférieurs contiennent tous les points, reliés localement. Une recherche part du sommet, descend en se rapprochant à chaque saut, puis explore le voisinage final.

```javascript
niveau 2   A ─────────────────── F           (peu de points,
           │                     │            grands sauts)
niveau 1   A ───── C ──────── E ─ F
           │       │          │   │
niveau 0   A ─ B ─ C ─ D ─ ★ ─ E ─ F ─ G     (tous les points)
                           ▲
               requête : descendre en se rapprochant
```

La qualité d'un index approché se mesure par son **rappel** : la part des vrais plus proches voisins qu'il retrouve, souvent 95 à 99 % avec de bons réglages. Des paramètres arbitrent entre rappel, vitesse et mémoire, comme le nombre de voisins par point ou la largeur de l'exploration pendant la recherche. Une autre famille, les index par partitions, regroupe les vecteurs en grappes et ne compare la requête qu'aux grappes les plus proches. HNSW donne d'excellentes performances mais occupe beaucoup de mémoire et se construit lentement ; les index par partitions sont plus compacts mais demandent un réglage soigné.

Pour réduire la mémoire, on peut aussi **quantifier** les vecteurs, en stockant chaque composante sur un octet au lieu de quatre, voire sur un bit. La précision baisse un peu, souvent compensée en recalculant la distance exacte sur les meilleurs candidats.

## Les bases vectorielles

Une **base vectorielle** stocke des vecteurs, construit ces index et répond aux requêtes de proximité, avec des filtres sur les métadonnées. Deux voies existent. La première ajoute la recherche vectorielle à une base existante : l'extension pgvector de PostgreSQL, ou les fonctions vectorielles des moteurs de recherche plein texte. La seconde utilise une base dédiée, open source ou managée.

```sql
CREATE EXTENSION vector;
CREATE TABLE morceau (
  id         bigserial PRIMARY KEY,
  document   bigint NOT NULL,
  langue     text NOT NULL,
  contenu    text NOT NULL,
  embedding  vector(1024) NOT NULL
);
CREATE INDEX ON morceau
  USING hnsw (embedding vector_cosine_ops);

SELECT id, contenu, 1 - (embedding <=> :q) AS score
FROM morceau
WHERE langue = 'fr'
ORDER BY embedding <=> :q   -- distance cosinus
LIMIT 10;
```

Pour beaucoup d'applications, rester dans la base relationnelle est le bon choix : une seule base à exploiter, des transactions, des jointures avec les autres tables, et surtout les mêmes contrôles d'accès. Les bases dédiées se justifient à très grande échelle, des centaines de millions de vecteurs, ou quand la recherche vectorielle est le cœur du produit.

Les filtres méritent attention. Filtrer après la recherche approchée peut vider le résultat : si les dix plus proches voisins sont en anglais et que l'on filtre sur le français, il ne reste rien. Les bases sérieuses appliquent le filtre pendant la recherche, mais avec des filtres très sélectifs, le rappel peut chuter. On vérifie ce comportement sur ses propres données.

## Recherche hybride et reclassement

La **recherche hybride** lance en parallèle une recherche lexicale et une recherche sémantique, puis fusionne les deux listes. La méthode la plus simple, la fusion par rang réciproque, additionne pour chaque document l'inverse de son rang dans chaque liste, ce qui évite d'avoir à comparer des scores d'échelles différentes.

On ajoute souvent une seconde étape, le **reclassement**. La recherche ramène quelques dizaines de candidats, puis un modèle de reclassement lit la requête et chaque candidat ensemble et attribue un score de pertinence plus fin. Ce modèle est trop lent pour comparer la requête à un million de documents, mais il est bien plus précis qu'une simple distance entre deux vecteurs calculés séparément. Ce schéma en deux temps, un rappel large et rapide puis un tri précis et coûteux, se retrouve dans la plupart des moteurs de recherche.

## D'autres usages des embeddings

La recherche n'est qu'un usage parmi d'autres. On détecte les **doublons** et quasi-doublons, tickets de support ou fiches produit, en cherchant les paires très proches. On **classe** des textes en catégories en les comparant à quelques exemples par catégorie, sans entraîner de modèle spécifique. On **regroupe** des retours d'utilisateurs en thèmes pour les analyser. On **recommande** des articles proches de ceux qu'un utilisateur a lus. On repère des anomalies, un texte loin de tous les autres. Enfin, un **cache sémantique** réutilise la réponse d'un LLM quand une nouvelle question est très proche d'une question déjà traitée, avec le risque de servir une réponse à une question subtilement différente, comme le discutera le chapitre 123.

## Changer de modèle

Les vecteurs d'un modèle sont incompatibles avec ceux d'un autre, et même avec ceux d'une nouvelle version du même modèle. Changer de modèle d'embedding impose donc de recalculer tout l'index. On enregistre le nom et la version du modèle avec chaque vecteur, on construit le nouvel index en parallèle de l'ancien, on compare la qualité des deux sur un jeu de requêtes de référence, puis on bascule, à la manière du déploiement bleu-vert du chapitre 87. Un fournisseur qui retire un modèle hébergé force cette migration : c'est une forme de dépendance au fournisseur à anticiper.

## Pièges courants

Le premier piège est de comparer des vecteurs produits par deux modèles différents, ou d'encoder la requête et les documents avec des réglages différents. Le deuxième est de croire que la recherche sémantique remplace la recherche lexicale, et de perdre les codes, les références et les noms propres. Le troisième est de fixer un seuil de similarité sans le calibrer. Le quatrième est de tout encoder en morceaux trop gros, dont le vecteur moyen ne ressemble plus à rien, ou trop petits, privés de contexte. Le cinquième est d'oublier les droits d'accès : un index commun qui renvoie à un utilisateur des morceaux de documents qu'il n'a pas le droit de voir est une faille de contrôle d'accès, l'IDOR du chapitre 26. Le sixième est de ne pas mesurer le rappel d'un index approché, ni la qualité de la recherche sur des requêtes réelles. Le dernier est d'oublier qu'un embedding se périme avec son document : sans réindexation, la recherche renvoie un contenu obsolète.

## Côté frontend

Pour une barre de recherche, la recherche sémantique change l'expérience : l'utilisateur peut taper une question en langage naturel plutôt que des mots-clés. Chaque frappe ne doit pas déclencher un appel au modèle d'embedding : on applique un debounce, comme au chapitre 61, et l'on garde les résultats lexicaux pour l'autocomplétion instantanée, réservant la recherche sémantique à la validation. Les requêtes récentes et leurs résultats se mettent en cache, par exemple avec TanStack Query. Afficher le passage qui correspond, plutôt que le seul titre du document, aide l'utilisateur à juger la pertinence, puisqu'aucun mot surligné n'explique le résultat.

Des modèles d'embedding compacts tournent aussi directement dans le navigateur, en WebAssembly comme au chapitre 107 ou sur le processeur graphique : on peut alors rechercher hors ligne dans un petit corpus local, ou encoder une requête sans l'envoyer à un serveur, ce que le chapitre 122 reprend avec l'inférence locale.

<aside class="retenir">

Un embedding est un vecteur de taille fixe qui représente le sens d'un texte, produit par un modèle entraîné à rapprocher les textes de même sens. On compare deux vecteurs par similarité cosinus ou produit scalaire, en raisonnant sur le classement plutôt que sur des seuils absolus, et toujours avec le même modèle pour la requête et les documents. La recherche sémantique trouve les reformulations, la recherche lexicale les codes et les noms propres : la recherche hybride combine les deux, et un reclassement affine les meilleurs candidats. Au-delà de quelques centaines de milliers de vecteurs, des index approchés comme HNSW échangent un peu de rappel contre une grande vitesse. Une extension vectorielle de la base relationnelle suffit souvent, avec les mêmes filtres et les mêmes droits d'accès. Changer de modèle impose de tout réindexer, et un index doit suivre les modifications de ses documents.

</aside>
