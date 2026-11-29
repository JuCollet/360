#!/usr/bin/env node
// Contrôle des QCM : structure, appariement avec le livre, biais de longueur de la bonne réponse.
import fs from "node:fs";
import path from "node:path";
const RACINE = path.resolve(import.meta.dirname, "..");
const dossier = path.join(RACINE, "src/data/qcm");
const livreDir = path.join(RACINE, "src/data/quiz-livre");
let erreurs = 0, alertes = 0, plusLongue = 0, total = 0;
const manquants = [];
for (const f of fs.readdirSync(livreDir).sort()) {
  const livre = JSON.parse(fs.readFileSync(path.join(livreDir, f), "utf8"));
  const chemin = path.join(dossier, f);
  if (!fs.existsSync(chemin)) { manquants.push(livre.numero); continue; }
  const qcm = JSON.parse(fs.readFileSync(chemin, "utf8"));
  const err = (m) => { erreurs++; console.log(`✗ ${f} ${m}`); };
  if (qcm.numero !== livre.numero) err("numéro incohérent");
  if (qcm.questions?.length !== 5) { err(`${qcm.questions?.length} questions`); continue; }
  qcm.questions.forEach((q, i) => {
    total++;
    if (q.question.trim() !== livre.questions[i].question.trim()) err(`Q${i + 1} énoncé différent du livre`);
    if (!q.bonne || q.distracteurs?.length !== 3) return err(`Q${i + 1} structure`);
    const choix = [q.bonne, ...q.distracteurs].map((s) => s.trim());
    if (new Set(choix).size !== 4) err(`Q${i + 1} choix en double`);
    const lg = choix.map((s) => s.length);
    const maxD = Math.max(...lg.slice(1));
    if (lg[0] > maxD) plusLongue++;
    if (lg[0] > maxD * 1.5) { alertes++; console.log(`⚠ ${f} Q${i + 1} bonne réponse nettement plus longue (${lg[0]} vs ${maxD})`); }
  });
}
console.log(`\n${total} questions contrôlées, ${erreurs} erreur(s), ${alertes} alerte(s) de longueur`);
if (total) console.log(`bonne réponse la plus longue dans ${Math.round((plusLongue / total) * 100)} % des cas (idéal ≈ 25 %)`);
if (manquants.length) console.log(`QCM manquants (${manquants.length}) : ${manquants.join(", ")}`);
process.exit(erreurs ? 1 : 0);
