/* Where the focus goes when the thing that has it leaves. */

const STOPS = "a[href], button, input, select, textarea, summary, audio[controls], video[controls], [tabindex]";

function takes(el: HTMLElement): boolean {
  return el.isConnected && el.tabIndex >= 0 && !el.matches(":disabled") && !el.closest("[inert], [data-edge]") && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
}

/** What Tab stops at inside, in order. */
export const tabStops = (root: HTMLElement): HTMLElement[] =>
  Array.from(root.querySelectorAll<HTMLElement>(STOPS)).filter(takes);

/** A field that would take letters, open a keyboard, or change by an arrow. The focus is never put into one by itself. */
const isField = (el: HTMLElement) => el.matches("select, textarea, input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=reset])");

const go = (el: HTMLElement) => el.focus({ preventScroll: true });

/** A place without a control of its own takes the focus once, unseen, so the next Tab goes on from there. */
function stand(el: HTMLElement) {
  if (!el.matches("[tabindex]")) {
    el.tabIndex = -1;
    el.dataset.stood = "";
    el.addEventListener("blur", () => { el.removeAttribute("tabindex"); delete el.dataset.stood; }, { once: true });
  }
  go(el);
}

/**
 * Remembers where `el` stands. The answer puts the focus there: on `el` itself, or, when that is gone, on what now comes
 * after the control that stood before it. So after "Show all" it is the first new row, and after a row that left the next one.
 */
export function placeOf(el: HTMLElement): () => void {
  // The page itself is no place: nobody was anywhere.
  if (el === document.body) return () => {};
  const region = el.closest<HTMLElement>("[role=dialog], main");
  // A card with keys of its own keeps the focus itself, so Enter stays the card's key and presses no button by surprise.
  const own = el.closest<HTMLElement>("[data-place]");
  const all = Array.from((region ?? document.body).querySelectorAll<HTMLElement>(STOPS));
  const at = all.findIndex((x) => el.contains(x) || !!(x.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING));
  const before = at < 0 ? all : all.slice(0, at);
  return () => {
    if (takes(el)) return go(el);
    if (own?.isConnected && !own.closest("[inert]")) return stand(own);
    const home = region?.isConnected && !region.closest("[inert]") ? region : (Array.from(document.querySelectorAll<HTMLElement>("[data-modal] [role=dialog]")).pop() ?? document.querySelector<HTMLElement>("main"));
    if (!home) return;
    const near = before.findLast((x) => home.contains(x) && takes(x));
    // Everything that stood before it is gone: this is another page or view.
    if (!near && before.length) return stand(home);
    const now = Array.from(home.querySelectorAll<HTMLElement>(STOPS));
    const next = now.slice(near ? now.indexOf(near) + 1 : 0).find((x) => !near?.contains(x) && !isField(x) && takes(x)) ?? near;
    if (next) go(next);
    else stand(home);
  };
}
