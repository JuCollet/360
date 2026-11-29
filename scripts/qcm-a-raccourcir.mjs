// Liste les questions dont la bonne réponse peut être raccourcie pour passer 3e en longueur.
// Cible : la longueur de la 2e mauvaise réponse la plus courte, moins 3 caractères.
import fs from "node:fs";
const lignes = [];
for (const f of fs.readdirSync("src/data/qcm").sort()) {
  const { numero, questions } = JSON.parse(fs.readFileSync(`src/data/qcm/${f}`, "utf8"));
  questions.forEach((q, i) => {
    const lg = q.distracteurs.map((d) => d.length).sort((a, b) => a - b);
    const rang = q.distracteurs.filter((d) => d.length > q.bonne.length).length + 1;
    const cible = lg[1] - 3;
    if (rang <= 2 && cible >= 75) lignes.push({ id: `${numero}.${i}`, rang, cible, b: q.bonne, ecart: q.bonne.length - cible });
  });
}
lignes.sort((a, b) => a.ecart - b.ecart); // les plus faciles d'abord
const [debut = 0, nombre = lignes.length] = process.argv.slice(2).map(Number);
console.log(`${lignes.length} candidates`);
for (const l of lignes.slice(debut, debut + nombre)) console.log(`${l.id} [${l.b.length}→≤${l.cible}] ${l.b}`);
