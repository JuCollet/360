# QCM : format et règles de rédaction

Chaque cours a un fichier `src/data/qcm/NNN.json`, écrit à partir des questions et réponses du livre
(`src/data/quiz-livre/NNN.json`, produit par `npm run import`). Le script d'import ne touche jamais
aux QCM.

```json
{
  "numero": 62,
  "questions": [
    { "question": "…", "bonne": "…", "distracteurs": ["…", "…", "…"] }
  ]
}
```

- 5 questions, dans l'ordre et avec l'énoncé du livre (la réponse rédigée du livre est affichée
  comme explication après chaque réponse, d'où l'appariement par position).
- Les choix sont mélangés dans le navigateur ; Markdown inline autorisé (`code`, **gras**).

## Règles

1. **Bonne réponse** : condensé fidèle de la réponse du livre, une ou deux idées clés, sans rien
   ajouter qui n'y figure pas.
2. **Distracteurs** : faux au regard du cours, mais plausibles pour quelqu'un qui l'a lu en
   diagonale (idée inversée, confusion avec une notion voisine du livre, piège cité dans le cours,
   cause et effet intervertis).
3. **Forme parallèle** : même structure grammaticale et longueur proche de la bonne réponse ; la
   bonne réponse ne doit pas être systématiquement la plus longue ni la plus nuancée.
4. Pas d'indice gratuit : ni « toujours / jamais » réservés aux distracteurs, ni « toutes les
   réponses », ni reprise mot pour mot de l'énoncé dans la seule bonne réponse.
5. Une seule réponse défendable : un distracteur partiellement vrai doit contenir une erreur nette.

`npm run qcm:controle` vérifie la structure et signale les questions où la bonne réponse se
distingue trop par sa longueur.
