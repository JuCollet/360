// Part de questions où la bonne réponse est la plus longue, par plage de cours : node scripts/qcm-biais.mjs 25 36
import fs from "node:fs";
const [a, b] = process.argv.slice(2).map(Number);
let n = 0, l = 0;
for (let i = a; i <= b; i++) {
  const f = `src/data/qcm/${String(i).padStart(3, "0")}.json`;
  if (!fs.existsSync(f)) continue;
  for (const q of JSON.parse(fs.readFileSync(f, "utf8")).questions) {
    n++; if (q.bonne.length > Math.max(...q.distracteurs.map((d) => d.length))) l++;
  }
}
console.log(`cours ${a}-${b} : bonne réponse la plus longue dans ${Math.round((100 * l) / n)} % des ${n} questions`);
