#!/usr/bin/env node
// Transforme un lot compact { "NNN": [[bonne, faux1, faux2, faux3], … ×5] } en fichiers
// src/data/qcm/NNN.json, en reprenant l'énoncé exact des questions du livre.
import fs from "node:fs";
import path from "node:path";

const RACINE = path.resolve(import.meta.dirname, "..");
const pad = (n) => String(n).padStart(3, "0");

for (const lot of process.argv.slice(2)) {
  const donnees = JSON.parse(fs.readFileSync(lot, "utf8"));
  for (const [n, choix] of Object.entries(donnees)) {
    const numero = Number(n);
    const livre = JSON.parse(fs.readFileSync(path.join(RACINE, "src/data/quiz-livre", `${pad(numero)}.json`), "utf8"));
    if (choix.length !== livre.questions.length) throw new Error(`${n} : ${choix.length} questions au lieu de ${livre.questions.length}`);
    const questions = choix.map(([bonne, ...distracteurs], i) => ({ question: livre.questions[i].question, bonne, distracteurs }));
    fs.writeFileSync(path.join(RACINE, "src/data/qcm", `${pad(numero)}.json`), JSON.stringify({ numero, questions }, null, 2) + "\n");
  }
  console.log(`${path.basename(lot)} : ${Object.keys(donnees).length} cours`);
}
