// ---- the colour of a hot body: Planck through the CIE curves (Wyman et al. 2013), as a table over 600..1800 K ----
const lobe = (x: number, m: number, s1: number, s2: number) => Math.exp(-0.5 * ((x - m) / (x < m ? s1 : s2)) ** 2);
const cie = (l: number): [number, number, number] => [
  1.056 * lobe(l, 599.8, 37.9, 31.0) + 0.362 * lobe(l, 442.0, 16.0, 26.7) - 0.065 * lobe(l, 501.1, 20.4, 26.2),
  0.821 * lobe(l, 568.8, 46.9, 40.5) + 0.286 * lobe(l, 530.9, 16.3, 31.1),
  1.217 * lobe(l, 437.0, 11.8, 36.0) + 0.681 * lobe(l, 459.0, 26.0, 13.8),
];
const bodyXYZ = (kelvin: number): [number, number, number] => {
  const s: [number, number, number] = [0, 0, 0];
  for (let l = 380; l <= 780; l += 5) {
    const p = 1 / (l ** 5 * (Math.exp(1.4388e7 / (l * kelvin)) - 1));
    const c = cie(l);
    for (let k = 0; k < 3; k++) s[k] += p * c[k];
  }
  return s;
};
export const makeLut = () => {
  const n = 512;
  const out = new Float32Array(n * 4);
  const norm = bodyXYZ(1450)[1];
  for (let i = 0; i < n; i++) {
    const [X, Y, Z] = bodyXYZ(600 + (i / (n - 1)) * 1200).map((v) => v / norm) as [number, number, number];
    out.set([Math.max(0, 3.2406 * X - 1.5372 * Y - 0.4986 * Z), Math.max(0, -0.9689 * X + 1.8758 * Y + 0.0415 * Z), Math.max(0, 0.0557 * X - 0.204 * Y + 1.057 * Z), 1], i * 4);
  }
  return out;
};

