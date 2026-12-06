// Glossary popup of a lesson page: one popup, opened by the <button class="term"> elements that the
// build inserts in the course text. Tap or click a term to read its definition; tap outside, Escape
// or the close button dismiss it, and the focus goes back to the term.
const popup = document.getElementById("glossary-popup");
const terms = [...document.querySelectorAll<HTMLButtonElement>("button.term")];

if (popup && terms.length) {
  document.body.append(popup); // out of the article, so that nothing clips or positions it
  const title = popup.querySelector<HTMLElement>(".gp-term")!;
  const definition = popup.querySelector<HTMLElement>(".gp-definition")!;
  const link = popup.querySelector<HTMLAnchorElement>(".gp-link")!;
  const sheet = window.matchMedia("(max-width: 719px)");
  let current: HTMLButtonElement | null = null;

  function place(button: HTMLButtonElement) {
    if (sheet.matches) {
      popup!.style.top = popup!.style.left = "";
      // Keep the term visible above the bottom sheet.
      const room = window.innerHeight - popup!.offsetHeight - 16;
      const bottom = button.getBoundingClientRect().bottom;
      if (bottom > room) window.scrollBy({ top: bottom - room, behavior: "instant" });
      return;
    }
    const rect = button.getBoundingClientRect();
    const width = popup!.offsetWidth;
    const height = popup!.offsetHeight;
    const below = rect.bottom + 8;
    const top = below + height > window.innerHeight && rect.top - 8 - height > 0 ? rect.top - 8 - height : below;
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
    popup!.style.top = `${top + window.scrollY}px`;
    popup!.style.left = `${left + window.scrollX}px`;
  }

  function open(button: HTMLButtonElement) {
    if (current && current !== button) current.setAttribute("aria-expanded", "false");
    current = button;
    title.textContent = button.dataset.term ?? button.textContent;
    definition.textContent = button.dataset.definition ?? "";
    link.href = button.dataset.href ?? "#";
    button.setAttribute("aria-expanded", "true");
    popup!.hidden = false;
    place(button);
    popup!.focus({ preventScroll: true });
  }

  function close(returnFocus: boolean) {
    if (!current) return;
    const button = current;
    current = null;
    button.setAttribute("aria-expanded", "false");
    popup!.hidden = true;
    if (returnFocus) button.focus({ preventScroll: true });
  }

  for (const button of terms) {
    button.addEventListener("click", () => (current === button ? close(true) : open(button)));
  }
  popup.querySelector(".gp-close")!.addEventListener("click", () => close(true));

  document.addEventListener("pointerdown", (event) => {
    const target = event.target as Node;
    if (!current || popup.contains(target) || current.contains(target) || (target as Element).closest?.("button.term")) return;
    close(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && current) {
      event.preventDefault();
      close(true);
    }
  });
  // A popup placed for one layout would be misplaced in another one.
  window.addEventListener("resize", () => close(false));
  // Following the link leaves the page: nothing to close.
}
