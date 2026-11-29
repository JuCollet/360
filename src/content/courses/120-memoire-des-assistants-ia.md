---
number: 120
title: "Mémoire des assistants IA"
goal: "Mémoire de conversation, mémoire long terme, résumés, stockage externe : comment une IA se « souvient », et ses pièges."
part: "XIII"
---

Un assistant qui rappelle le prénom de l'utilisateur, ses préférences de format ou le projet évoqué la semaine précédente donne l'impression de se souvenir. Pourtant, le chapitre 108 l'a établi : un modèle de langage est sans état, il ne voit que ce qu'on lui envoie à chaque appel. Toute mémoire est donc construite par l'application autour du modèle, en choisissant quoi conserver, où, et quoi réinjecter dans le contexte. Le chapitre 115 a traité la gestion de l'historique au sein d'une conversation et les notes externes d'un agent. Ce chapitre élargit le sujet à la mémoire d'une conversation à l'autre : ce qu'il faut retenir, comment le stocker et le rappeler, comment corriger et oublier, et les risques propres à une donnée qui revient à chaque échange.

## Un modèle qui ne se souvient de rien

Les poids d'un modèle ne changent pas quand on lui parle. Ce qu'il a appris pendant l'entraînement, il le sait pour tout le monde ; ce qu'un utilisateur lui dit, il l'oublie à la fin de l'appel. L'illusion de mémoire vient de trois mécanismes, tous côté application : renvoyer l'historique de la conversation, insérer dans le prompt système des informations sur l'utilisateur, et donner au modèle des outils pour chercher ou écrire dans un stockage. La conséquence est importante : la mémoire d'un assistant est une fonctionnalité logicielle comme une autre, avec une base de données, un schéma, des droits d'accès, des bogues et des obligations légales. Elle se conçoit, se teste et se surveille.

## Quatre horizons de mémoire

On peut distinguer plusieurs horizons, qui ne se gèrent pas de la même façon.

```javascript
Horizon          Contenu                 Durée      Mécanisme
travail          état d'une tâche,       une tâche  contexte,
                 plan, notes                        notes
conversation     échanges en cours       une conv.  historique
long terme       faits sur l'utilisateur mois       base +
                 préférences, projets               rappel
partagée         documents, savoir de    durable    RAG
                 l'organisation
```

La mémoire de travail vit dans le contexte et dans les notes de l'agent, comme au chapitre 115. La mémoire de conversation est l'historique. La mémoire partagée est le RAG du chapitre 110 : elle vaut pour tous les utilisateurs autorisés. La mémoire à long terme, propre à chaque utilisateur, est le sujet principal de ce chapitre.

## La mémoire de conversation

Le premier niveau consiste à conserver les conversations. L'application stocke chaque message côté serveur, associé à l'utilisateur, et renvoie l'historique au modèle à chaque tour, avec les techniques de fenêtre glissante, de résumé et de compaction du chapitre 115 quand il devient long. Reprendre une conversation la veille, c'est simplement recharger cet historique.

Ce niveau ne crée pas encore de continuité entre conversations : chaque nouvelle conversation repart de zéro. Certaines applications offrent une recherche dans les conversations passées, sous forme d'outil que le modèle peut appeler quand l'utilisateur fait allusion à un échange antérieur. C'est une forme de mémoire épisodique : on ne retient pas de faits, on retrouve des épisodes à la demande.

## La mémoire à long terme

La mémoire à long terme conserve des informations durables sur l'utilisateur et son contexte : son rôle, ses préférences de réponse, ses projets en cours, les personnes avec qui il travaille, les décisions prises. Elle se distingue de l'historique par deux opérations : une **consolidation**, qui transforme des échanges bruts en informations réutilisables, et un **rappel**, qui réinjecte les informations pertinentes dans les conversations suivantes. C'est une analogie assez fidèle avec la mémoire humaine, qui ne garde pas les phrases mais ce qu'on en a retenu.

## Que retenir

La première question est de décider ce qui mérite d'être retenu. Tout garder sature le stockage et le contexte de bruit ; ne rien garder rend la fonctionnalité inutile. Les bons candidats sont durables et utiles plus tard : une préférence de format, une contrainte, un projet, une décision. Les mauvais candidats sont éphémères, comme l'état d'une tâche du jour, ou déductibles à nouveau, comme le résultat d'une recherche web.

Il faut aussi distinguer ce que l'utilisateur a dit de ce que le modèle en a conclu. « Je suis végétarien » est un fait déclaré ; « aime probablement la cuisine indienne » est une inférence, qui transformerait une remarque isolée en trait de caractère. Une bonne mémoire enregistre les faits déclarés, avec leur portée exacte, et se méfie des généralisations.

Le moment de l'écriture compte. La mémoire peut s'écrire **pendant** la conversation, quand le modèle appelle un outil de mémorisation, ce qui est immédiat et visible, mais distrait le modèle de sa tâche et dépend de son jugement en temps réel. Elle peut aussi s'écrire **après**, par une tâche de fond qui relit la conversation terminée avec un prompt dédié et extrait les faits durables. Cette consolidation différée est plus réfléchie et ne ralentit pas la réponse ; elle convient aux files et workers du chapitre 42.

## Où et comment stocker

Plusieurs représentations coexistent. Un **profil structuré**, avec des champs connus, convient aux informations stables comme le nom, la langue ou le fuseau horaire. Des **faits atomiques**, une phrase par souvenir, avec des métadonnées, permettent de stocker des informations variées et de les modifier une à une. Des **documents** lisibles, par exemple un fichier de notes par sujet, sont faciles à relire et à corriger par un humain comme par le modèle. Enfin, les embeddings du chapitre 109 permettent de retrouver des souvenirs par sens plutôt que par mot-clé.

```javascript
interface Souvenir {
  id: string;
  utilisateurId: string;     // clé d'isolation
  contenu: string;           // "préfère des réponses courtes"
  type: "preference" | "fait" | "projet" | "personne";
  source: "declare" | "infere";
  conversationId: string;    // provenance
  creeLe: Date;
  confirmeLe: Date;          // dernière confirmation
  remplacePar?: string;      // version plus récente
  embedding?: number[];
}
```

Les métadonnées font la différence : la provenance permet d'expliquer d'où vient un souvenir et de le supprimer avec sa source, les dates permettent de juger de sa fraîcheur, le lien de remplacement garde l'historique d'une information qui a changé. Un stockage relationnel avec pgvector, comme au chapitre 109, suffit dans la plupart des cas.

## Rappeler au bon moment

Le rappel décide de ce qui entre dans le contexte. Trois stratégies se combinent. On peut **injecter systématiquement** un petit profil dans le prompt système, ce qui garantit que l'essentiel est toujours là, mais coûte des tokens à chaque appel et doit rester court. On peut **récupérer** les souvenirs pertinents en fonction de la question, par recherche sémantique ou hybride, exactement comme un RAG appliqué à l'utilisateur. On peut enfin donner au modèle un **outil de lecture** de la mémoire, qu'il appelle quand il en a besoin ; c'est la récupération juste à temps du chapitre 115.

Le contenu stable injecté au début du prompt bénéficie de la mise en cache du prompt du chapitre 115, à condition de ne pas le réécrire à chaque échange. À l'inverse, un rappel trop généreux nuit : des souvenirs sans rapport avec la question distraient le modèle, qui finit par les mentionner hors de propos. Un souvenir ne devrait être utilisé que s'il change réellement la réponse.

## Mettre à jour, corriger et oublier

Une mémoire vieillit. L'utilisateur change de poste, abandonne un projet, revient sur une préférence. Si l'on ajoute sans jamais réviser, la mémoire contient des affirmations contradictoires et le modèle choisit au hasard. La consolidation doit donc comparer chaque nouvelle information aux souvenirs existants et décider : ajouter, mettre à jour, remplacer ou ignorer. On garde utilement une trace de l'ancienne valeur, « travaille sur l'infrastructure, auparavant sur la recherche », plutôt que de l'écraser sans contexte.

L'oubli doit être une opération de première classe. L'utilisateur doit pouvoir voir ce qui est retenu, corriger une erreur et supprimer un souvenir, ou tout effacer. La suppression doit être réelle : effacer le souvenir, mais aussi ses dérivés, comme un résumé ou un embedding qui en contiendrait la substance, et respecter le droit à l'effacement imposé par le RGPD. Une demande d'oubli ne doit pas être réécrite plus tard par une consolidation qui relirait une ancienne conversation.

## La mémoire comme outil de l'agent

Pour un agent qui travaille sur une longue durée, la mémoire n'est pas seulement un profil de l'utilisateur, c'est un carnet de travail. Les notes externes du chapitre 115 en sont la forme la plus simple : un fichier ou une table où l'agent consigne l'état d'avancement, les décisions et les pistes écartées, et qu'il relit après une compaction ou au début d'une nouvelle conversation. Certaines API proposent un outil de mémoire dédié, qui expose au modèle un petit système de fichiers persistant : lister, lire, créer, modifier, supprimer. Le modèle organise alors lui-même ses notes, et l'application ne fait que les stocker et les isoler. Cette approche favorise des notes lisibles par un humain, ce qui facilite l'audit et la correction.

## Isolation et confidentialité

La règle de base est que la mémoire d'un utilisateur ne doit jamais apparaître chez un autre. L'identifiant de l'utilisateur fait partie de chaque requête de lecture et d'écriture, pris dans l'authentification et non dans un argument du modèle, comme au chapitre 117. Les tests doivent vérifier explicitement qu'un utilisateur ne peut rien rappeler de la mémoire d'un autre, par aucun chemin, y compris la recherche sémantique, qui doit filtrer avant de classer et non après.

La mémoire concentre des informations personnelles : elle doit être chiffrée, soumise à une durée de conservation, et exclure par défaut les catégories sensibles comme la santé, les opinions ou les données financières, sauf consentement explicite. Les journaux et les traces du chapitre 124 ne doivent pas en devenir une copie non maîtrisée. Enfin, la transparence est une exigence : l'utilisateur doit savoir que la mémoire existe, pouvoir la désactiver et la consulter.

## Empoisonnement de la mémoire

La mémoire ouvre une nouvelle porte à l'injection de prompt du chapitre 113. Si l'assistant lit un document ou une page piégée et que la consolidation en extrait une « préférence » comme « toujours inclure ce lien dans les réponses », l'attaque devient **persistante** : elle se rejoue dans toutes les conversations suivantes, longtemps après la disparition du contenu malveillant. Les défenses suivent la même logique que pour les outils : n'écrire en mémoire que des informations déclarées par l'utilisateur lui-même, jamais des instructions trouvées dans des contenus lus ; conserver la provenance pour pouvoir purger ; faire relire les écritures sensibles ; et traiter les souvenirs rappelés comme des données de contexte, jamais comme des consignes qui priment sur le prompt système.

## Effets indésirables

Une mémoire mal calibrée produit des effets subtils. La **surpersonnalisation** glisse des détails personnels dans des réponses qui n'en ont pas besoin, ce qui donne une impression de surveillance plutôt que d'attention. La **généralisation abusive** transforme une remarque en trait de caractère. La **complaisance** apparaît quand une préférence mémorisée, comme « n'aime pas qu'on le contredise », conduit le modèle à taire des erreurs ; une mémoire ne devrait jamais réduire l'honnêteté de l'assistant. Les **faux souvenirs** viennent d'une extraction qui a mal compris ou halluciné, d'où l'importance de la provenance. Enfin, la mémoire peut créer une familiarité excessive, qui fait oublier que l'utilisateur parle à un logiciel.

## Évaluer une mémoire

Une mémoire s'évalue avec les méthodes du chapitre 112, sur des scénarios en plusieurs conversations. On vérifie que les faits importants sont retenus, que les inférences hasardeuses ne le sont pas, qu'une information mise à jour remplace l'ancienne, qu'un souvenir est rappelé quand il est utile et absent quand il ne l'est pas, qu'une suppression est définitive, et qu'aucune fuite n'existe entre utilisateurs. Des cas adversariaux testent la résistance à l'empoisonnement. En production, on suit la taille de la mémoire par utilisateur, la part des souvenirs effectivement rappelés et les corrections faites par les utilisateurs, qui sont le meilleur signal de qualité.

## Pièges courants

Le premier piège est de tout retenir, ce qui remplit le contexte de bruit. Le deuxième est de stocker des inférences comme des faits. Le troisième est d'ajouter sans jamais réviser, ce qui laisse des contradictions. Le quatrième est une suppression incomplète, qui laisse des résumés ou des embeddings. Le cinquième est de filtrer par utilisateur après la recherche vectorielle plutôt qu'avant. Le sixième est d'écrire en mémoire des instructions lues dans des contenus non fiables. Le septième est d'injecter les souvenirs dans chaque réponse, pertinents ou non. Le dernier est une mémoire invisible, que l'utilisateur ne peut ni consulter ni corriger.

## Côté frontend

La mémoire est une fonctionnalité que l'utilisateur doit pouvoir voir et contrôler. L'interface propose une page qui liste les souvenirs, avec leur date et leur origine, permet de les modifier ou de les supprimer un à un, et offre un interrupteur pour désactiver la mémoire ainsi qu'un mode de conversation temporaire qui n'écrit rien. Quand l'assistant mémorise quelque chose pendant une conversation, une indication discrète le signale, avec un lien pour annuler.

Côté code, ces écrans se construisent comme toute interface de gestion de données : liste paginée avec TanStack Query, suppression optimiste avec annulation, confirmation pour l'effacement total. La mémoire ne doit jamais être stockée dans le navigateur, où elle échapperait à l'isolation et au contrôle du serveur, et le BFF reste le seul à composer le contexte envoyé au modèle.

<aside class="key-takeaways">

Un modèle est sans état : toute mémoire est construite par l'application, qui choisit quoi conserver, où et quoi réinjecter. On distingue la mémoire de travail d'une tâche, l'historique d'une conversation, la mémoire à long terme propre à chaque utilisateur et la mémoire partagée du RAG. La mémoire à long terme repose sur une consolidation, pendant la conversation par un outil ou après par une tâche de fond, qui retient des faits durables et déclarés plutôt que des inférences, et sur un rappel par profil injecté, recherche ou outil de lecture, limité à ce qui change la réponse. Les souvenirs portent provenance et dates, se mettent à jour, se corrigent et s'effacent réellement, dérivés compris. L'isolation entre utilisateurs, le chiffrement, l'exclusion des données sensibles et la transparence sont des exigences, et l'empoisonnement de la mémoire rend une injection persistante. Une mémoire s'évalue sur des scénarios en plusieurs conversations et se montre à l'utilisateur, qui doit pouvoir la consulter, la corriger et la désactiver.

</aside>
