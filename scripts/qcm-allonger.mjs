// Applique un lot { "numero.question.distracteur": "nouveau texte" } aux fichiers de QCM.
import fs from "node:fs";
const lot = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
let n = 0, courts = 0;
for (const [id, texte] of Object.entries(lot)) {
  const [numero, q, d] = id.split(".").map(Number);
  const f = `src/data/qcm/${String(numero).padStart(3, "0")}.json`;
  const qcm = JSON.parse(fs.readFileSync(f, "utf8"));
  qcm.questions[q].distracteurs[d] = texte;
  if (texte.length < qcm.questions[q].bonne.length) courts++;
  fs.writeFileSync(f, JSON.stringify(qcm, null, 2) + "\n");
  n++;
}
console.log(`${n} distracteurs remplacés, ${courts} encore plus courts que la bonne réponse`);
