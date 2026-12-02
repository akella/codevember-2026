# Writes the loader's pixel word and lava band into index.html between the LOADER markers:
#   python3 tools/loader.py
# The word is a mask of 5x7 letters (each cell drawn a pixel short, so the tiles show); behind it a band of the
# palette's ramps slides one cell at a time, the stages the loop's wave takes a bank through.
import re, pathlib
F = {
    "M": ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
    "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    "G": ["01110", "10001", "10000", "10111", "10001", "10001", "01111"],
}
WORD = "MAGMA"
COLS = len(WORD) * 6 - 1
rects = []
for i, ch in enumerate(WORD):
    for y, row in enumerate(F[ch]):
        for x, b in enumerate(row):
            if b == "1":
                rects.append(f"<rect x='{(i*6+x)*8}' y='{y*8}' width='7' height='7'/>")
svg = f"<svg xmlns='http://www.w3.org/2000/svg' width='{COLS*8}' height='56'>{''.join(rects)}</svg>"
mask = "data:image/svg+xml," + svg.replace("<", "%3C").replace(">", "%3E").replace("#", "%23")
# the band, in cells, as a cell sees it go by (right to left in the band): green, lit by what comes, the front,
# lava cooling to a crust, bare scorched stone, then the green back from the roots
P = 40
band = [
    (0, "#253641"), (2, "#2f3b3a"), (4, "#1c3835"), (6, "#2a5342"), (9, "#44724d"),  # regrowing
    (12, "#3b7d56"), (15, "#6ca468"), (17, "#3b7d56"), (20, "#b4cf8f"), (21, "#6ca468"), (24, "#3b7d56"),  # green
    (26, "#c66436"), (27, "#eb9a50"),  # lit by the lava coming
    (28, "#fff0b0"), (29, "#fcbe4b"), (31, "#f3852e"), (33, "#cf4f20"), (35, "#862a1d"),  # the front, cooling
    (36, "#4a2828"), (37, "#211a20"), (38, "#17232c"),  # crust, then scorched
]
stops = []
for j, (x, c) in enumerate(band):
    x1 = band[j + 1][0] if j + 1 < len(band) else P
    stops.append(f"{c} calc(var(--c)*{x}) calc(var(--c)*{x1})")
grad = "linear-gradient(90deg," + ",".join(stops) + ")"
css = f"""      #loader .word {{
        width: calc(var(--c) * {COLS});
        -webkit-mask: url("{mask}") 0 0 / 100% 100%;
        mask: url("{mask}") 0 0 / 100% 100%;
      }}
      #loader .row {{
        background: {grad} 0 0 / calc(var(--c) * {P}) 100% repeat-x;
      }}"""
p = pathlib.Path(__file__).parent.parent / "index.html"
s = p.read_text()
s, n = re.subn(r"(/\* LOADER-GENERATED \*/\n).*?( */\* /LOADER-GENERATED \*/)", lambda m: m.group(1) + css + "\n" + m.group(2), s, flags=re.S)
assert n == 1, "markers not found in index.html"
p.write_text(s)
print("cols", COLS, "front at cell", 28)
