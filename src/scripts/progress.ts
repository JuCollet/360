// User progress: always kept in localStorage (works without an account), and synced with the API
// when the user is signed in with Google.
const STORAGE_KEY = "360:progress:v2";
const LEGACY_STORAGE_KEY = "360:progression:v1";
export const PROGRESS_UPDATED = "360:progress-updated";
export const ACCOUNT_CHANGED = "360:account-changed";

// Keys of completed and opened: the course number in the 360 book ("12"), "book:number" in the
// other books ("java:12"). last is the last 360 course opened; other books start from their most
// recently opened chapter.
export type Progress = {
  completed: Record<string, { score: number; at: string }>;
  opened: Record<string, string>;
  last: number | null;
  lastAt: string | null;
};
export type Account = { name: string | null; email: string; picture: string | null };

const empty = (): Progress => ({ completed: {}, opened: {}, last: null, lastAt: null });

/** Converts progress saved by the first version of the site (French keys). */
function migrateLegacy(): Progress | null {
  const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
  if (!raw) return null;
  const old = JSON.parse(raw);
  const progress: Progress = {
    completed: Object.fromEntries(
      Object.entries(old.valides ?? {}).map(([n, v]: [string, any]) => [n, { score: v.score, at: v.date }]),
    ),
    opened: old.ouverts ?? {},
    last: old.dernier ?? null,
    lastAt: old.dernierLe ?? null,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  localStorage.removeItem(LEGACY_STORAGE_KEY);
  return progress;
}

export function readProgress(): Progress {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return { ...empty(), ...JSON.parse(raw) };
    return migrateLegacy() ?? empty();
  } catch {
    return empty();
  }
}

function store(p: Progress) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
  } catch {
    /* private browsing or full storage: local progress is simply not kept */
  }
  window.dispatchEvent(new CustomEvent(PROGRESS_UPDATED));
}

const legacyNumber = (key: string) => (/^\d+$/.test(key) ? Number(key) : null);

export function markOpened(key: string) {
  const p = readProgress();
  const now = new Date().toISOString();
  p.opened[key] ??= now;
  if (legacyNumber(key) != null) {
    p.last = legacyNumber(key);
    p.lastAt = now;
  }
  store(p);
  void push();
}

/** Records a quiz attempt; keeps the best score of an already completed course. */
export function recordQuiz(key: string, score: number, passed: boolean) {
  const p = readProgress();
  const previous = p.completed[key];
  if (passed && (!previous || score > previous.score)) p.completed[key] = { score, at: new Date().toISOString() };
  if (legacyNumber(key) != null) {
    p.last = legacyNumber(key);
    p.lastAt = new Date().toISOString();
  }
  store(p);
  void push();
}

export const isCompleted = (p: Progress, key: string) => Boolean(p.completed[key]);

/** Index of one book, embedded in pages: key, number, title, URL of each lesson. */
export type CourseIndexEntry = { k: string; n: number; t: string; u: string };

/** Whether the user has opened or completed at least one lesson of this book. */
export const hasStarted = (p: Progress, index: CourseIndexEntry[]) => index.some((c) => p.completed[c.k] || p.opened[c.k]);

/** The lesson the user was last on in this book: the last 360 course, or the most recently opened chapter. */
function lastLesson(p: Progress, index: CourseIndexEntry[]) {
  const legacy = index.findIndex((c) => p.last != null && c.k === String(p.last));
  if (legacy >= 0) return legacy;
  let best = -1;
  index.forEach((c, i) => {
    if (p.opened[c.k] && (best < 0 || p.opened[c.k] > p.opened[index[best].k])) best = i;
  });
  return Math.max(0, best);
}

/** First lesson not completed after the last opened one, wrapping around to the beginning. */
export function nextCourse(p: Progress, index: CourseIndexEntry[]): CourseIndexEntry | null {
  const start = lastLesson(p, index);
  for (let i = 0; i < index.length; i++) {
    const c = index[(start + i) % index.length];
    if (!isCompleted(p, c.k)) return c;
  }
  return null;
}

export function resetProgress() {
  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {}
}

// --- Account and sync --------------------------------------------------------------------

let account: Account | null = null;
let accountLoading: Promise<Account | null> | null = null;

export const currentAccount = () => account;

/** Sends the local progress to the API, which merges it into the account and returns the result. */
async function push() {
  if (!account) return;
  try {
    const response = await fetch("/api/progress", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(readProgress()),
      credentials: "same-origin",
    });
    if (response.status === 401) {
      account = null;
      window.dispatchEvent(new CustomEvent(ACCOUNT_CHANGED));
      return;
    }
    if (response.ok) store(await response.json());
  } catch {
    /* offline: progress stays local and is merged on the next page load */
  }
}

/** On every page load: detects the session, then merges local progress with the account. */
export function initAccount(): Promise<Account | null> {
  accountLoading ??= (async () => {
    try {
      const response = await fetch("/api/me", { credentials: "same-origin" });
      account = response.ok ? await response.json() : null;
    } catch {
      account = null;
    }
    window.dispatchEvent(new CustomEvent(ACCOUNT_CHANGED));
    if (account) await push();
    return account;
  })();
  return accountLoading;
}

export const signInUrl = () => `/api/auth/google?returnTo=${encodeURIComponent(location.pathname)}`;

/** Sign out: progress stays on the account and is removed from this browser. */
export async function signOut() {
  await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
  account = null;
  resetProgress();
  location.reload();
}
