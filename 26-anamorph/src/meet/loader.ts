// The cover the page wears while it loads (the marks and the script that cuts the word are in the page, the look in
// loader.css). `?loader` keeps it on, to look at.
const cover = () => document.getElementById("loader");

/** What is being waited for, under the word */
export function say(what: string) {
  const note = cover()?.querySelector("small");
  if (note && note.textContent !== what && !cover()?.classList.contains("failed")) note.textContent = what;
}

/** All is there and the light has settled: the word comes whole from wherever its sway was, and the cover goes */
export function ready() {
  const el = cover();
  if (!el || el.dataset.going || new URLSearchParams(location.search).has("loader")) return;
  el.dataset.going = "1";
  say("");
  const sway = el.querySelector<HTMLElement>(".sway");
  if (sway) {
    // (from where it is: the place it has now is kept as it is taken off its sway, then let go to the end)
    sway.style.transform = getComputedStyle(sway).transform;
    el.classList.add("meeting");
    void sway.offsetWidth;
    sway.style.transform = "";
  }
  setTimeout(() => el.classList.add("done"), 650);
  setTimeout(() => el.remove(), 1900);
}

/** It will not start: say so, rather than go on for ever */
export function stuck(why: string) {
  const el = cover();
  if (!el) return;
  el.classList.add("failed");
  const note = el.querySelector("small");
  if (note) note.textContent = why;
}
