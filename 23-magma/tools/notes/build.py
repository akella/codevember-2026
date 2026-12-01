# python3 tools/notes/build.py : fills page.html's diagrams and palette from the scene's constants -> notes.html
import math, re, os
here = os.path.dirname(os.path.abspath(__file__))
root = os.path.abspath(os.path.join(here, "..", ".."))
page = open(os.path.join(here, "page.html")).read()

# ---- the spiral, from the side: turn n at depth H0*k^n below the apex, radius r0*k^n (width exaggerated) ----
k = 1.14
W, H = 900, 330
cx, apexY = 300, 16
A, B = 92.0, 26.0  # depth and radius of turn 0 on the drawing
s = ['<svg class="diagram" viewBox="0 0 %d %d" role="img" aria-label="A cone seen from the side, apex at the top, with nine rings for the turns of the spiral, each bigger and lower than the one above; three of them are marked as the built period, and an arrow shows turn 3 moving up onto turn 0">' % (W, H)]
s.append('<line class="axis" x1="%d" y1="%d" x2="%d" y2="%d"/>' % (cx, apexY, cx, H - 8))
s.append('<circle cx="%d" cy="%d" r="3.5" fill="currentColor" style="fill:var(--ink)"/><text x="%d" y="%d">apex</text>' % (cx, apexY, cx + 10, apexY + 5))
for n in range(-2, 8):
    y = apexY + A * k ** n * 1.0
    y = apexY + (A * k ** n - A * k ** -2) * 2.3 + 34
    r = B * k ** n * 3.0
    if y > H - 6:
        break
    cls = "ring built" if 0 <= n <= 2 else "ring"
    s.append('<ellipse class="%s" cx="%d" cy="%.1f" rx="%.1f" ry="%.1f"/>' % (cls, cx, y, r, r * 0.16))
    s.append('<text x="%.0f" y="%.1f" class="%s">turn %d</text>' % (cx + r + 10, y + 4, "" if 0 <= n <= 2 else "soft", n))
    if n == 0:
        y0, r0 = y, r
    if n == 3:
        y3, r3 = y, r
s.append('<path class="arrow" d="M %.1f %.1f C %.1f %.1f, %.1f %.1f, %.1f %.1f"/>' % (cx - r3 - 8, y3, cx - r3 - 70, y3 - 20, cx - r0 - 70, y0 + 20, cx - r0 - 10, y0 + 2))
s.append('<path class="arrow" d="M %.1f %.1f l -9 -3 m 9 3 l -6 7"/>' % (cx - r0 - 10, y0 + 2))
s.append('<text x="%.0f" y="%.1f" text-anchor="end">one loop: ×1/1.48</text>' % (cx - r3 - 40, (y0 + y3) / 2 + 4))
tx = 560
for i, line in enumerate(["each turn is the turn above it", "1.14 times bigger, about the apex", "", "turns 0 to 2: the period that is built", "the rest: copies of it, ×1.48 apart", "", "lower down, fog: the stack never", "shows its last copy"]):
    s.append('<text x="%d" y="%d" class="%s">%s</text>' % (tx, 70 + i * 22, "soft" if i in (6, 7) else "", line))
s.append("</svg>")
spiral = "\n    ".join(s)

# ---- the wave, along the spiral: radians behind the front ----
WAVE = dict(body=1.7, ahead=0.35, burn=0.5, bare=2.1, regrow=3.6)
PER = 3 * 2 * math.pi
x0, x1, lo = 90, 845, -0.6
X = lambda d: x0 + (d - lo) / (PER - lo) * (x1 - x0)
rows = [
    ("stream", [(-0.6, 0.0, "var(--sand)", "water"), (0.0, WAVE["body"], "var(--c-bar)", "lava"), (WAVE["body"], PER, "var(--sand)", "water")]),
    ("plants", [(-0.6, -WAVE["ahead"], "var(--c-fixed)", ""), (-WAVE["ahead"], 0.0, "#fcbe4b", ""), (0.0, WAVE["burn"], "#cf4f20", ""), (WAVE["burn"], WAVE["burn"] + WAVE["bare"], "#5d7885", "bare stone"),
                (WAVE["burn"] + WAVE["bare"], WAVE["burn"] + WAVE["bare"] + WAVE["regrow"], "url(#grow)", "growing back"), (WAVE["burn"] + WAVE["bare"] + WAVE["regrow"], PER, "var(--c-fixed)", "green")]),
]
v = ['<svg class="diagram" viewBox="0 0 900 190" role="img" aria-label="Two bars along the spiral from the lava front to the next front. Stream: lava for the first 1.7, then water. Plants: glowing just ahead of the front, burnt by 0.5, bare stone to 2.6, growing back to 6.2, then green until the next front">']
v.append('<defs><linearGradient id="grow" x1="0" x2="1"><stop offset="0" stop-color="#5d7885"/><stop offset="1" stop-color="var(--c-fixed)"/></linearGradient></defs>')
for i, (name, segs) in enumerate(rows):
    y = 34 + i * 52
    v.append('<text x="0" y="%d">%s</text>' % (y + 19, name))
    for a, b, col, lab in segs:
        v.append('<rect x="%.1f" y="%d" width="%.1f" height="28" style="fill:%s"/>' % (X(a), y, X(b) - X(a), col))
        if lab and X(b) - X(a) > 60:
            v.append('<text x="%.1f" y="%d" style="fill:#fff;font-size:12px">%s</text>' % (X(a) + 6, y + 19, lab))
# ticks: the front, each turn behind it
for d, lab in [(0, "front"), (WAVE["burn"] + WAVE["bare"], "2.6"), (WAVE["burn"] + WAVE["bare"] + WAVE["regrow"], "6.2"), (2 * math.pi * 2, "2 turns"), (PER, "next")]:
    v.append('<line class="tick" x1="%.1f" y1="24" x2="%.1f" y2="146"/>' % (X(d), X(d)))
    v.append('<text x="%.1f" y="166" text-anchor="middle" class="soft">%s</text>' % (X(d), lab))
v.append('<text x="%.1f" y="16" class="soft">glow ahead · burnt by 0.5</text>' % (X(-0.6)))
v.append('<text x="880" y="186" text-anchor="end" class="soft">radians behind the front →</text>')
v.append("</svg>")
wave = "\n    ".join(v)

# ---- the palette, read from ramps.ts ----
src = open(os.path.join(root, "src/pixel-helix/pixel/ramps.ts")).read()
block = src[src.index("export const RAMPS"):src.index("} as const")]
ramps = re.findall(r'(\w+): \[([^\]]+)\]', block)
cells = []
for name, cols in ramps:
    cells.append('<span class="name">%s</span>' % name)
    for c in re.findall(r'"(#[0-9a-f]{6})"', cols):
        cells.append('<span class="sw" style="background:%s" title="%s"></span>' % (c, c))
assert len(ramps) == 16, len(ramps)
out = page.replace("{SPIRAL}", spiral).replace("{WAVE}", wave).replace("{RAMPS}", "".join(cells))
open(os.path.join(root, "notes.html"), "w").write(out)
print("notes.html", len(out), "bytes,", len(ramps), "ramps")
