// The day's pages, linked from the bottom left of every page but the ride (the front page), with "how it works" under them on the pages that
// have one (above the gallery's footer). `h` hides them; ?clean and ?film (shots, films) leave them out.
const QUERY = new URLSearchParams(location.search);
const pages: [string, string, string][] = [
  // href, name, what it is
  ["index.html", "ride", "summer: under the pylons, to the castle in the sky"],
  ["studio.html", "studio", "the creature alone, to judge it by"],
  ["pile.html", "pile", "balls of plush, piled and giggling"],
  ["race.html", "race", "day, through cotton wool"],
  ["race.html?floor=clouds", "· clouds", "a cartoon cloud"],
  ["race.html?floor=feathers", "· feathers", "down feathers"],
  ["race.html?floor=poms", "· poms", "a pit of soft balls"],
  ["race.html?floor=ivory", "· ivory", "the pit in ivory, many stuffs"],
  ["dusk.html", "dusk", "lanterns on stalks, the leap at the lens"],
  ["glow.html", "glow", "night shore of glowing plankton"],
  ["fibre.html", "fibres", "a forest of glass fibres"],
  ["powder.html", "powder", "crowns of powder, MPM"],
  ["zen.html", "zen", "a raked sand garden they spoil"],
  ["crown.html", "crown", "two of them, the sand lit from behind"],
  ["moon.html", "moon", "in ink, under the moon"],
  ["pixel.html", "pixel", "an old game: the sand bulges over them"],
  ["dig.html", "dig", "side on, every pixel a grain"],
  ["ps1.html", "ps1", "a 1997 game: wobbling polygons in the moonlight"],
  ["felt.html", "felt", "stop motion: felted fluff in a tabletop garden"],
  ["felt2.html", "felt2", "stop motion with real grains, grit on the felt, a pond"],
  ["print.html", "print", "after Hokusai: the great wave of sand"],
];
if (!QUERY.has("clean") && !QUERY.has("film")) {
  const file = location.pathname.split("/").pop() || "index.html";
  const floor = QUERY.get("floor");
  const here = file === "race.html" && floor && floor !== "wool" ? `race.html?floor=${floor}` : file;
  const style = document.createElement("style");
  style.textContent = `
#nav{position:fixed;left:10px;bottom:10px;z-index:20;display:flex;flex-direction:column;gap:1px;font:11px/1.4 ui-monospace,Menlo,monospace;
  background:rgba(58,40,92,.5);padding:7px 10px 8px;border-radius:8px;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}
#nav a{color:#f4dcef;text-decoration:none;white-space:nowrap}
#nav a span{color:#c6aee0;margin-left:.7em}
#nav a:hover,#nav a:hover span{color:#fff6c8}
#nav a.here{color:#ffc27a}
#nav a.here span{color:#f0b6a0}
#nav.hide,#how.hide{display:none}
#nav.over{bottom:76px}
#how{position:fixed;left:12px;bottom:40px;z-index:20;font:13px/1.4 ui-sans-serif,system-ui,sans-serif;color:#f4ecd6;
  text-decoration:none;padding:5px 12px;background:#1d2433cc;border:1px solid #6d7fa6;border-radius:14px;transition:border-color .2s}
#how:hover{border-color:#f2c14e}
#how:focus-visible{outline:2px solid #f2c14e;outline-offset:2px}`;
  document.head.appendChild(style);
  const nav = document.createElement("nav");
  nav.id = "nav";
  for (const [href, name, about] of pages) {
    const a = document.createElement("a");
    a.href = `./${href}`;
    a.append(name, Object.assign(document.createElement("span"), { textContent: about }));
    if (href === here) a.className = "here";
    nav.appendChild(a);
  }
  // the ride is the day's front page: there only "how it works" is shown, the other pages stay
  // listed on each other (and are linked from the notes)
  const solo = file === "index.html";
  if (!solo) document.body.appendChild(nav);
  // pages with a page that explains them
  const notes: Record<string, string> = { "index.html": "notes.html" };
  let how: HTMLAnchorElement | null = null;
  if (notes[file]) {
    how = Object.assign(document.createElement("a"), { id: "how", href: `./${notes[file]}`, textContent: "how it works →" });
    if (!solo) nav.classList.add("over");
    document.body.appendChild(how);
  }
  addEventListener("keydown", (e) => {
    if (e.key === "h" && !(e.target instanceof HTMLInputElement)) {
      nav.classList.toggle("hide");
      how?.classList.toggle("hide");
    }
  });
}
export {};
