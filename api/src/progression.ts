// Modèle de progression partagé avec le navigateur, et fusion de deux progressions.
// La fusion est commutative et idempotente : on peut la rejouer sans risque, dans n'importe quel ordre.

export type Progression = {
  valides: Record<string, { score: number; date: string }>;
  ouverts: Record<string, string>;
  dernier: number | null;
  dernierLe: string | null;
};

export const vide = (): Progression => ({ valides: {}, ouverts: {}, dernier: null, dernierLe: null });

const NUMERO_MAX = 9999;
const SCORE_MAX = 5;
const estDate = (v: unknown): v is string => typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v));
const estNumero = (k: string) => /^\d{1,4}$/.test(k) && Number(k) >= 1 && Number(k) <= NUMERO_MAX;

/** Valide et normalise une progression reçue d'un client ; lève une erreur si la forme est invalide. */
export function lireProgression(brut: unknown): Progression {
  if (!brut || typeof brut !== "object") throw new Error("progression attendue");
  const b = brut as Record<string, unknown>;
  const p = vide();
  const valides = (b.valides ?? {}) as Record<string, unknown>;
  const ouverts = (b.ouverts ?? {}) as Record<string, unknown>;
  if (typeof valides !== "object" || typeof ouverts !== "object") throw new Error("forme invalide");
  if (Object.keys(valides).length > NUMERO_MAX || Object.keys(ouverts).length > NUMERO_MAX) throw new Error("trop d'entrées");

  for (const [k, v] of Object.entries(valides)) {
    const e = v as { score?: unknown; date?: unknown };
    if (!estNumero(k) || !e || !Number.isInteger(e.score) || (e.score as number) < 0 || (e.score as number) > SCORE_MAX || !estDate(e.date)) {
      throw new Error(`validation invalide pour ${k}`);
    }
    p.valides[String(Number(k))] = { score: e.score as number, date: new Date(e.date as string).toISOString() };
  }
  for (const [k, v] of Object.entries(ouverts)) {
    if (!estNumero(k) || !estDate(v)) throw new Error(`ouverture invalide pour ${k}`);
    p.ouverts[String(Number(k))] = new Date(v).toISOString();
  }
  if (b.dernier != null) {
    if (!Number.isInteger(b.dernier) || !estNumero(String(b.dernier))) throw new Error("dernier invalide");
    p.dernier = b.dernier as number;
    p.dernierLe = estDate(b.dernierLe) ? new Date(b.dernierLe).toISOString() : new Date(0).toISOString();
  }
  return p;
}

/** Meilleur score pour chaque cours validé, première ouverture, dernier cours le plus récent. */
export function fusionner(a: Progression, b: Progression): Progression {
  const r = vide();
  for (const source of [a, b]) {
    for (const [k, v] of Object.entries(source.valides)) {
      const actuel = r.valides[k];
      if (!actuel || v.score > actuel.score || (v.score === actuel.score && v.date < actuel.date)) r.valides[k] = { ...v };
    }
    for (const [k, d] of Object.entries(source.ouverts)) {
      if (!r.ouverts[k] || d < r.ouverts[k]) r.ouverts[k] = d;
    }
    if (source.dernier != null && (r.dernierLe == null || (source.dernierLe ?? "") > r.dernierLe)) {
      r.dernier = source.dernier;
      r.dernierLe = source.dernierLe;
    }
  }
  return r;
}
