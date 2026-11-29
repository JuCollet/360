// Liste les questions où la bonne réponse est la plus longue, triées par écart décroissant.
// Usage : node scripts/qcm-desequilibres.mjs [début] [nombre]
import fs from "node:fs";
const lignes = [];
for (const f of fs.readdirSync("src/data/qcm").sort()) {
  const { numero, questions } = JSON.parse(fs.readFileSync(`src/data/qcm/${f}`, "utf8"));
  questions.forEach((q, i) => {
    const lg = q.distracteurs.map((d) => d.length);
    const max = Math.max(...lg);
    if (q.bonne.length > max) lignes.push({ id: `${numero}.${i}.${lg.indexOf(max)}`, ratio: q.bonne.length / max, cible: q.bonne.length, d: q.distracteurs[lg.indexOf(max)] });
  });
}
lignes.sort((a, b) => b.ratio - a.ratio);
const [debut = 0, nombre = lignes.length] = process.argv.slice(2).map(Number);
console.log(`${lignes.length} questions déséquilibrées`);
for (const l of lignes.slice(debut, debut + nombre)) console.log(`${l.id} [${l.d.length}→${l.cible + 8}] ${l.d}`);
