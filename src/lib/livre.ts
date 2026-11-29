import parties from "../data/parties.json";
import publication from "../data/publication.json";

export type CoursResume = { numero: number; slug: string; titre: string; objectif: string; publieLe: string };
export type Partie = { numero: string; nom: string; slug: string; presentation: string; publieLe: string; cours: CoursResume[] };

export const PARTIES = parties as Partie[];
export const TOUS_LES_COURS = PARTIES.flatMap((p) => p.cours);

export const urlPartie = (p: Partie) => `/${p.slug}/`;
export const urlCours = (c: { slug: string }) => `/cours/${c.slug}/`;
export const urlQuiz = (c: { slug: string }) => `/cours/${c.slug}/quiz/`;

export const partieDe = (numero: number) =>
  PARTIES.find((p) => p.cours.some((c) => c.numero === numero))!;

/** Index léger embarqué dans les pages pour le script de progression. */
export const INDEX_COURS = TOUS_LES_COURS.map((c) => ({
  n: c.numero,
  t: c.titre,
  u: urlCours(c),
  p: partieDe(c.numero).numero,
}));

/** Un contenu est « nouveau » s'il a été publié après le lancement et depuis moins de 60 jours (au moment du build). */
const DUREE_NOUVEAU_JOURS = 60;
export function estNouveau(publieLe: string) {
  if (publieLe <= publication.lancement) return false;
  const age = (Date.now() - new Date(publieLe).getTime()) / 86_400_000;
  return age <= DUREE_NOUVEAU_JOURS;
}
/** Un chapitre déjà publié qui contient au moins un nouveau cours. */
export const aDesNouveauxCours = (p: Partie) => !estNouveau(p.publieLe) && p.cours.some((c) => estNouveau(c.publieLe));
