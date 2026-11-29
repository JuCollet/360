// Progression de l'utilisateur : toujours gardée dans le localStorage (fonctionne sans compte),
// et synchronisée avec l'API quand l'utilisateur est connecté avec Google.
const CLE = "360:progression:v1";
export const EVENEMENT_MAJ = "360:progression-maj";
export const EVENEMENT_COMPTE = "360:compte";

export type Progression = {
  valides: Record<string, { score: number; date: string }>;
  ouverts: Record<string, string>;
  dernier: number | null;
  dernierLe: string | null;
};
export type Compte = { nom: string | null; email: string; photo: string | null };

const vide = (): Progression => ({ valides: {}, ouverts: {}, dernier: null, dernierLe: null });

export function lire(): Progression {
  try {
    const brut = localStorage.getItem(CLE);
    return brut ? { ...vide(), ...JSON.parse(brut) } : vide();
  } catch {
    return vide();
  }
}

function enregistrer(p: Progression) {
  try {
    localStorage.setItem(CLE, JSON.stringify(p));
  } catch {
    /* navigation privée ou stockage plein : la progression locale n'est simplement pas gardée */
  }
  window.dispatchEvent(new CustomEvent(EVENEMENT_MAJ));
}

export function marquerOuvert(numero: number) {
  const p = lire();
  const maintenant = new Date().toISOString();
  p.ouverts[numero] ??= maintenant;
  p.dernier = numero;
  p.dernierLe = maintenant;
  enregistrer(p);
  void pousser();
}

/** Enregistre un essai ; garde le meilleur score d'un cours déjà validé. */
export function enregistrerQuiz(numero: number, score: number, valide: boolean) {
  const p = lire();
  const avant = p.valides[numero];
  if (valide && (!avant || score > avant.score)) p.valides[numero] = { score, date: new Date().toISOString() };
  p.dernier = numero;
  p.dernierLe = new Date().toISOString();
  enregistrer(p);
  void pousser();
}

export const estValide = (p: Progression, numero: number) => Boolean(p.valides[numero]);
export const aCommence = (p: Progression) => Object.keys(p.valides).length > 0 || Object.keys(p.ouverts).length > 0;

export type CoursIndex = { n: number; t: string; u: string; p: string };

/** Premier cours non validé après le dernier cours ouvert, en repartant du début si besoin. */
export function prochainCours(p: Progression, index: CoursIndex[]): CoursIndex | null {
  const depart = p.dernier == null ? 0 : Math.max(0, index.findIndex((c) => c.n === p.dernier));
  for (let i = 0; i < index.length; i++) {
    const c = index[(depart + i) % index.length];
    if (!estValide(p, c.n)) return c;
  }
  return null;
}

export function reinitialiser() {
  try {
    localStorage.removeItem(CLE);
  } catch {}
}

// --- Compte et synchronisation -------------------------------------------------------------

let compte: Compte | null = null;
let compteCharge: Promise<Compte | null> | null = null;

export const compteActuel = () => compte;

/** Envoie la progression locale à l'API, qui la fusionne avec celle du compte et renvoie le résultat. */
async function pousser() {
  if (!compte) return;
  try {
    const reponse = await fetch("/api/progression", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(lire()),
      credentials: "same-origin",
    });
    if (reponse.status === 401) {
      compte = null;
      window.dispatchEvent(new CustomEvent(EVENEMENT_COMPTE));
      return;
    }
    if (reponse.ok) enregistrerSansPousser(await reponse.json());
  } catch {
    /* hors ligne : la progression reste locale et sera fusionnée au prochain chargement */
  }
}

function enregistrerSansPousser(p: Progression) {
  try {
    localStorage.setItem(CLE, JSON.stringify(p));
  } catch {}
  window.dispatchEvent(new CustomEvent(EVENEMENT_MAJ));
}

/** Au chargement de chaque page : détecte la session puis fusionne la progression locale avec le compte. */
export function initialiserCompte(): Promise<Compte | null> {
  compteCharge ??= (async () => {
    try {
      const reponse = await fetch("/api/moi", { credentials: "same-origin" });
      compte = reponse.ok ? await reponse.json() : null;
    } catch {
      compte = null;
    }
    window.dispatchEvent(new CustomEvent(EVENEMENT_COMPTE));
    if (compte) await pousser();
    return compte;
  })();
  return compteCharge;
}

export const urlConnexion = () => `/api/auth/google?retour=${encodeURIComponent(location.pathname)}`;

/** Déconnexion : la progression reste sur le compte et est retirée de ce navigateur. */
export async function deconnecter() {
  await fetch("/api/auth/deconnexion", { method: "POST", credentials: "same-origin" }).catch(() => {});
  compte = null;
  reinitialiser();
  location.reload();
}
