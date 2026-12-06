# Quizzes: format and writing rules

Each lesson has a quiz file written from the book's questions and answers, produced by
`npm run import`. The import script never touches the quizzes.

| Book | Quiz | Book questions and answers |
| --- | --- | --- |
| Le tour de l'IT (360) | `src/data/quizzes/NNN.json` | `src/data/book-quiz/NNN.json` |
| Other books (`java`, `spring-boot`, …) | `src/data/quizzes/<book>/NN.json` | `src/data/book-quiz/<book>/NN.json` |

```json
{
  "number": 62,
  "questions": [
    { "question": "…", "correct": "…", "distractors": ["…", "…", "…"] }
  ]
}
```

- Five questions, in the order and with the wording of the book (the book's written answer is shown
  as the explanation after each answer, hence the pairing by position).
- Choices are shuffled in the browser; inline Markdown is allowed (`code`, **bold**).
- Quiz text is French, like all user-facing content.

## Rules

1. **Correct answer**: a faithful summary of the book's answer, one or two key ideas, adding
   nothing that is not in it.
2. **Distractors**: wrong according to the course, but plausible for someone who skimmed it
   (reversed idea, confusion with a nearby notion of the book, a pitfall mentioned in the course,
   cause and effect swapped).
3. **Parallel form**: same grammatical structure and similar length as the correct answer; the
   correct answer must not systematically be the longest, nor the shortest.
4. No free hints: no "always / never" reserved to distractors, no "all of the above", no wording
   copied from the question only in the correct answer.
5. Only one defensible answer: a partly true distractor must contain a clear error.

`npm run quiz:check` checks the structure and reports, per book, how often the correct answer is the
longest, second longest, etc. choice (ideally about 25 % each).
