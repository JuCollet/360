// Folding used to compare course text with glossary terms: lower case, no accents, plain
// apostrophes and hyphens, every kind of space collapsed to one regular space.
// Each folded code unit remembers where it comes from in the original string, so a match found on
// the folded text can be cut out of the original one.
export function fold(text) {
  let out = "";
  const start = [];
  const end = [];
  let i = 0;
  for (const char of text) {
    const next = i + char.length;
    const folded = char
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[’‘ʼ]/g, "'")
      .replace(/[‐‑–]/g, "-")
      .replace(/\s/gu, " ");
    for (let k = 0; k < folded.length; k++) {
      out += folded[k];
      start.push(i);
      end.push(next);
    }
    i = next;
  }
  return { text: out, start, end };
}

/** Anchor of a term on its glossary page: "0-RTT (Zero Round-Trip Time)" -> "t-0-rtt-zero-round-trip-time". */
export function termSlug(term) {
  return "t-" + fold(term).text.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
}

/** Anchors of a whole glossary, in the order of its terms; a repeated slug gets "-2", "-3"… */
export function termSlugs(terms) {
  const seen = new Map();
  return terms.map((term) => {
    const slug = termSlug(term);
    const n = (seen.get(slug) ?? 0) + 1;
    seen.set(slug, n);
    return n === 1 ? slug : `${slug}-${n}`;
  });
}
