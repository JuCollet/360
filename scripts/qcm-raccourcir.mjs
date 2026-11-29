// Applique un lot { "numero.question": "nouvelle bonne réponse" } et signale les dépassements.
import fs from "node:fs";
const lot = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
let n = 0, rang3 = 0;
for (const [id, texte] of Object.entries(lot)) {
  const [numero, q] = id.split(".").map(Number);
  const f = `src/data/qcm/${String(numero).padStart(3, "0")}.json`;
  const qcm = JSON.parse(fs.readFileSync(f, "utf8"));
  qcm.questions[q].bonne = texte;
  if (qcm.questions[q].distracteurs.filter((d) => d.length > texte.length).length >= 2) rang3++;
  fs.writeFileSync(f, JSON.stringify(qcm, null, 2) + "\n");
  n++;
}
console.log(`${n} bonnes réponses raccourcies, ${rang3} désormais 3e ou 4e en longueur`);
