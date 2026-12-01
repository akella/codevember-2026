// The bar of links between the day's pages, on every page. Hidden by `h` (and in headless shots).
const pages: [string, string, string][] = [
  // file, name, what it is
  ["index.html", "pixel helix", "a spiral garden in pixel art: lava burns it, it grows back (loop)"],
  ["notes.html", "how it works", "how the pixel helix is made"],
  ["descent.html", "descent", "folds descending, again and again (loop)"],
  ["planet.html", "planet", "A · breathing planet of plates"],
  ["folds.html", "folds", "B · pāhoehoe folding through a gap"],
  ["torus.html", "torus", "C · magma torus, crust circulating"],
  ["star.html", "star", "D · black rock holding a star"],
  ["convection.html", "convection", "E · convection cross-section"],
  ["river.html", "river", "lava river through pāhoehoe"],
  ["rafts.html", "rafts", "top-down rafts, submerged"],
  ["web.html", "web", "red web, path traced"],
  ["channel.html", "channel", "first take: channel sim"],
  ["junction.html", "junction", ""],
  ["front.html", "front", ""],
  ["march.html", "march", ""],
  ["particles.html", "particles", ""],
  ["splats.html", "splats", ""],
];
const here = location.pathname.split("/").pop() || "index.html";
const nav = document.createElement("nav");
nav.id = "nav";
const style = document.createElement("style");
style.textContent = `
#nav{position:fixed;left:8px;bottom:8px;z-index:20;display:flex;flex-direction:column;gap:1px;font:11px/1.35 ui-monospace,Menlo,monospace;
  background:rgba(8,6,5,.62);padding:6px 9px 7px;border-radius:6px;backdrop-filter:blur(4px);max-width:300px}
#nav a{color:#b9a89a;text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#nav a:hover{color:#ffb070}
#nav a.here{color:#ff7a2a}
#nav .sep{height:1px;background:#3a2c24;margin:3px 0}
#nav.hide{display:none}`;
document.head.appendChild(style);
pages.forEach(([file, name, about], i) => {
  if (i === 7) nav.appendChild(Object.assign(document.createElement("div"), { className: "sep" }));
  const a = document.createElement("a");
  a.href = `./${file}`;
  a.textContent = about ? `${name} — ${about}` : name;
  a.title = about;
  if (file === here) a.className = "here";
  nav.appendChild(a);
});
document.body.appendChild(nav);
addEventListener("keydown", (e) => {
  if (e.key === "h" && !(e.target instanceof HTMLInputElement)) nav.classList.toggle("hide");
});
export {};
