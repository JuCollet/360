#!/usr/bin/env node
// Importe le contenu du livre (../livre-360 par défaut, ou LIVRE_DIR) dans le site :
//   src/content/cours/NNN-slug.md   cours sans le quiz, encadré « À retenir » en <aside>
//   src/data/parties.json           parties du livre avec la liste de leurs cours
//   src/data/quiz-livre/NNN.json    questions et réponses rédigées du livre (source des QCM)
//   src/data/glossaire.json         glossaire global
// Les QCM (src/data/qcm/NNN.json) ne sont jamais touchés par ce script.
import fs from "node:fs";
import path from "node:path";

const RACINE = path.resolve(import.meta.dirname, "..");
const LIVRE = path.resolve(process.env.LIVRE_DIR ?? path.join(RACINE, "../livre-360"));

const lire = (p) => fs.readFileSync(path.join(LIVRE, p), "utf8");
const ecrire = (p, contenu) => {
  const cible = path.join(RACINE, p);
  fs.mkdirSync(path.dirname(cible), { recursive: true });
  fs.writeFileSync(cible, typeof contenu === "string" ? contenu : JSON.stringify(contenu, null, 2) + "\n");
};
const slugifier = (s) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/&/g, " et ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const livre = JSON.parse(lire("livre.json"));

// Cours
const coursDir = path.join(RACINE, "src/content/cours");
fs.rmSync(coursDir, { recursive: true, force: true });
const cours = [];
for (const fichier of fs.readdirSync(path.join(LIVRE, "chapitres")).filter((f) => f.endsWith(".md")).sort()) {
  const texte = lire(path.join("chapitres", fichier));
  const m = texte.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) throw new Error(`Front matter absent : ${fichier}`);
  const meta = Object.fromEntries(
    m[1].split("\n").map((l) => { const i = l.indexOf(":"); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }),
  );
  const numero = Number(meta.numero);
  const partie = livre.parties.find((p) => numero >= p.premier && numero <= p.dernier);
  let corps = m[2];

  // Quiz : extrait puis retiré du cours
  const quiz = corps.match(/<section class="quiz" markdown="1">([\s\S]*?)<\/section>/);
  if (!quiz) throw new Error(`Quiz absent : ${fichier}`);
  const questions = [];
  for (const ligne of quiz[1].split("\n")) {
    const q = ligne.match(/^\d+\.\s+(.*)$/);
    const r = ligne.match(/^\s+>\s?(.*)$/);
    if (q) questions.push({ question: q[1].trim(), reponse: "" });
    else if (r && questions.length) {
      const d = questions.at(-1);
      d.reponse = (d.reponse ? d.reponse + " " : "") + r[1].trim();
    }
  }
  if (questions.length !== 5) throw new Error(`${fichier} : ${questions.length} questions`);
  corps = corps.replace(quiz[0], "");

  // « À retenir » : <p markdown="1"> devient un <aside> dont le contenu reste du Markdown
  corps = corps.replace(/<p class="retenir" markdown="1">([\s\S]*?)<\/p>/, (_, t) =>
    `<aside class="retenir">\n\n${t.replace(/^\*\*À retenir\.\*\*\s*/, "").trim()}\n\n</aside>`);

  const slug = fichier.replace(/\.md$/, "");
  const yaml = (s) => JSON.stringify(s); // JSON est un sous-ensemble valide de YAML
  ecrire(`src/content/cours/${slug}.md`,
    `---\nnumero: ${numero}\ntitre: ${yaml(meta.titre)}\nobjectif: ${yaml(meta.objectif)}\npartie: ${yaml(partie.numero)}\n---\n${corps.trimEnd()}\n`);
  ecrire(`src/data/quiz-livre/${String(numero).padStart(3, "0")}.json`, { numero, titre: meta.titre, questions });
  cours.push({ numero, slug, titre: meta.titre, objectif: meta.objectif, partie: partie.numero });
}

// Registre de publication : date d'apparition de chaque cours et chapitre sur le site.
// Tout ce qui existe au premier import reçoit la date de lancement (jamais « nouveau ») ;
// un cours ou chapitre absent du registre reçoit la date du jour et sera affiché « Nouveau ».
const LANCEMENT = "2026-12-01";
const cheminRegistre = path.join(RACINE, "src/data/publication.json");
const premierImport = !fs.existsSync(cheminRegistre);
const registre = premierImport ? { lancement: LANCEMENT, chapitres: {}, cours: {} } : JSON.parse(fs.readFileSync(cheminRegistre, "utf8"));
const aujourdhui = new Date().toISOString().slice(0, 10);
const datePour = (table, cle) => (registre[table][cle] ??= premierImport ? registre.lancement : aujourdhui);
for (const p of livre.parties) datePour("chapitres", p.numero);
for (const c of cours) datePour("cours", String(c.numero));
ecrire("src/data/publication.json", registre);

// Parties
ecrire("src/data/parties.json", livre.parties.map((p) => ({
  numero: p.numero,
  nom: p.nom,
  slug: slugifier(p.nom),
  presentation: p.presentation,
  publieLe: registre.chapitres[p.numero],
  cours: cours.filter((c) => c.partie === p.numero).map(({ partie, ...c }) => ({ ...c, publieLe: registre.cours[String(c.numero)] })),
})));

// Glossaire : « Terme :: Définition :: chapitres »
const glossaire = lire("glossaire.txt").split("\n")
  .filter((l) => l.includes("::") && !l.startsWith("#"))
  .map((l) => {
    const [terme, definition, chapitres] = l.split("::").map((s) => s.trim());
    return { terme, definition, chapitres: chapitres ? chapitres.split(",").map(Number) : [] };
  });
ecrire("src/data/glossaire.json", glossaire);

console.log(`${cours.length} cours, ${livre.parties.length} parties, ${glossaire.length} termes importés depuis ${LIVRE}`);
