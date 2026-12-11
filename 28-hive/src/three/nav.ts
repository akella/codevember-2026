// The day's versions as one pill at the top of the page, the one shown lit, and "how it works" at its end:
// as the switch at the top of the day before's page (on a narrow screen at the bottom, over the gallery's
// footer, since the panel has the top). `h` hides it; ?clean (stills, films) leaves it out.
const QUERY = new URLSearchParams(location.search);
const pages: [string, string, string][] = [
  // href, name, what it is (shown when the pointer rests on it)
  ["", "hive", "the walk; move the pointer to look about"],
  ["?view=split", "split", "the triangles beside the picture they start"],
  ["hybrid.html", "63 kB", "the same with no library, every pass by hand"],
];
if (!QUERY.has("clean")) {
  const here = QUERY.get("view") === "split" ? "?view=split" : "";
  const style = document.createElement("style");
  style.textContent = `
#nav{position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:20;display:flex;align-items:center;gap:3px;padding:3px;
  background:#2a0c0eb8;border:1px solid #a8473a66;border-radius:20px;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
  box-shadow:0 6px 24px #14040433;white-space:nowrap}
#nav a{padding:6px 15px;border-radius:16px;color:#f3d3c2;text-decoration:none;
  font:600 12.5px/1 ui-sans-serif,system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;transition:background .2s,color .2s,transform .15s}
#nav a:hover{background:#ffffff14}
#nav a:active{transform:scale(.96)}
#nav a.here{background:linear-gradient(90deg,#ffd9b0,#ffe9c4);color:#2a0c0e;box-shadow:0 0 14px #ff9a5066}
#nav i{width:1px;height:16px;margin:0 4px;background:#a8473a99}
#nav #how{text-transform:none;letter-spacing:.02em;font-weight:500;color:#ffe7d6}
#nav #how:hover{color:#ffc23d}
#nav a:focus-visible{outline:2px solid #ffc23d;outline-offset:2px}
#nav.hide{display:none}
@media (max-width:640px){#nav{top:auto;bottom:42px}#nav a{padding:6px 10px;font-size:11.5px}}`;
  document.head.appendChild(style);
  const nav = document.createElement("nav");
  nav.id = "nav";
  nav.setAttribute("aria-label", "The day's versions");
  for (const [href, name, about] of pages) {
    const a = Object.assign(document.createElement("a"), { href: `./${href}`, textContent: name, title: about });
    if (href === here) {
      a.className = "here";
      a.setAttribute("aria-current", "page");
    }
    nav.appendChild(a);
  }
  nav.append(document.createElement("i"), Object.assign(document.createElement("a"), { id: "how", href: "./notes.html", textContent: "how it works →" }));
  document.body.append(nav);
  addEventListener("keydown", (e) => {
    if (e.key === "h" && !(e.target instanceof HTMLInputElement)) nav.classList.toggle("hide");
  });
}
export {};
