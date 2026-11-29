// French typography: narrow no-break spaces before high punctuation and inside guillemets,
// typographic apostrophes and thousands separators. Never applied inside code.
const NARROW_NBSP = " ";

export function frenchTypography(text) {
  return text
    .replace(/(\p{L})(?:'|&#39;)(?=\p{L})/gu, "$1’")
    .replace(/[  ]([:;?!»])/g, `${NARROW_NBSP}$1`)
    .replace(/«[  ]/g, `«${NARROW_NBSP}`)
    .replace(/(\d) (\d{3})(?!\d)/g, `$1${NARROW_NBSP}$2`);
}

/** Same treatment on an HTML string, leaving tags and the content of <code> elements untouched. */
export function frenchTypographyHtml(html) {
  return html
    .split(/(<code>[\s\S]*?<\/code>|<[^>]+>)/)
    .map((chunk, i) => (i % 2 ? chunk : frenchTypography(chunk)))
    .join("");
}

/** Rehype plugin applying frenchTypography to every text node outside <code> and <pre>. */
export default function rehypeFrenchTypography() {
  const visit = (node) => {
    if (node.type === "element" && (node.tagName === "code" || node.tagName === "pre")) return;
    if (node.type === "text") node.value = frenchTypography(node.value);
    node.children?.forEach(visit);
  };
  return (tree) => visit(tree);
}
