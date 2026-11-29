// Espaces fines insécables de la typographie française, hors code.
const FINE = " ";

export function typo(texte) {
  return texte
    .replace(/(\p{L})(?:'|&#39;)(?=\p{L})/gu, "$1’")
    .replace(/[  ]([:;?!»])/g, `${FINE}$1`)
    .replace(/«[  ]/g, `«${FINE}`)
    .replace(/(\d) (\d{3})(?!\d)/g, `$1${FINE}$2`);
}

export default function typoFrancaise() {
  const parcourir = (noeud) => {
    if (noeud.type === "element" && (noeud.tagName === "code" || noeud.tagName === "pre")) return;
    if (noeud.type === "text") noeud.value = typo(noeud.value);
    noeud.children?.forEach(parcourir);
  };
  return (arbre) => parcourir(arbre);
}

/** Même traitement sur une chaîne HTML, sans toucher au contenu des balises <code>. */
export function typoHtml(html) {
  return html.split(/(<code>[\s\S]*?<\/code>|<[^>]+>)/).map((morceau, i) => (i % 2 ? morceau : typo(morceau))).join("");
}
