// A fish-market delivery truck, built in code: a cab-over cab and a long box behind it, whose flat side is the
// canvas the fish is printed on. Made from the fastback's parts (car.ts): its builder, wheels and materials.
//
// Its own frame: forward +x, up +y, ground y = 0, the origin under the middle of the box (x = 0 halfway along it), so
// the fish it stands in for is centred on the box. Everything in metres.
import { Color, CylinderGeometry, Matrix4, PlaneGeometry, TorusGeometry, Vector3 } from "three/webgpu";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { Acc, makeMaterials, makeSkyTexture, wheelParts } from "./car";

// the box
export const BOX = { x0: -2.3, x1: 2.3, y0: 1.0, y1: 3.2, half: 1.17 };
const CAB = { x0: 2.42, x1: 4.1, y0: 0.62, y1: 2.78, half: 1.04 };
const WR = 0.333 * 1.27; // wheel radius
const FRONT = 3.35;
const REAR = -1.25;

const T4 = (x: number, y: number, z: number) => new Matrix4().makeTranslation(x, y, z);
const box = (w: number, h: number, d: number, r = 0.01, seg = 2) => new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4));

export function makeTruck(o: { sun?: Vector3 } = {}) {
  const acc = new Acc();
  const bx = (BOX.x0 + BOX.x1) / 2;
  const by = (BOX.y0 + BOX.y1) / 2;
  const BL = BOX.x1 - BOX.x0;
  const BH = BOX.y1 - BOX.y0;

  // ---- the box: wrapped panels in an aluminium frame, a roller door at the back ----
  acc.geo("wrap", box(BL - 0.04, BH - 0.04, 2 * BOX.half, 0.03), T4(bx, by, 0));
  // rails along its top and bottom edges, posts at its corners (standing a little proud of the panels)
  for (const s of [1, -1]) {
    for (const y of [BOX.y0 + 0.04, BOX.y1 - 0.04]) acc.geo("rim", box(BL, 0.09, 0.05, 0.012), T4(bx, y, s * (BOX.half - 0.012)));
    for (const x of [BOX.x0 + 0.03, BOX.x1 - 0.03]) acc.geo("rim", box(0.07, BH, 0.07, 0.012), T4(x, by, s * (BOX.half - 0.02)));
    // amber markers along the bottom rail, a rub strip under it
    for (let x = BOX.x0 + 0.5; x < BOX.x1 - 0.3; x += 1.25) acc.geo("signal", box(0.08, 0.035, 0.02, 0.006), T4(x, BOX.y0 + 0.04, s * (BOX.half + 0.02)));
  }
  for (const y of [BOX.y0 + 0.04, BOX.y1 - 0.04]) for (const x of [BOX.x0 + 0.03, BOX.x1 - 0.03]) acc.geo("rim", box(0.07, 0.09, 2 * BOX.half, 0.012), T4(x, y, 0));
  // roller door: slats across the back
  for (let y = BOX.y0 + 0.12; y < BOX.y1 - 0.1; y += 0.095) acc.geo("rim", box(0.02, 0.07, 2 * BOX.half - 0.16, 0.008), T4(BOX.x0 - 0.008, y, 0));
  acc.geo("chrome", box(0.04, 0.05, 0.35, 0.01), T4(BOX.x0 - 0.03, BOX.y0 + 0.18, 0)); // the door's handle
  // the box's floor and the subframe it sits on
  acc.geo("trim", box(BL - 0.1, 0.16, 2 * BOX.half - 0.2, 0.01), T4(bx, BOX.y0 - 0.08, 0));
  for (let x = BOX.x0 + 0.3; x < BOX.x1; x += 0.55) acc.geo("trim", box(0.07, 0.12, 1.7, 0.01), T4(x, BOX.y0 - 0.21, 0));

  // ---- chassis: two rails from the cab to the back, a fuel tank, a step, mudflaps, the rear bumper with its lamps ----
  for (const s of [1, -1]) acc.geo("trim", box(CAB.x1 - BOX.x0 - 0.4, 0.24, 0.09, 0.01), T4((BOX.x0 + CAB.x1) / 2 - 0.1, 0.72, s * 0.46));
  const tank = new CylinderGeometry(0.26, 0.26, 1.0, 28).rotateZ(Math.PI / 2);
  acc.geo("rim", tank, T4(0.55, 0.62, -0.78));
  for (const x of [0.07, 1.03]) acc.geo("trim", new CylinderGeometry(0.27, 0.27, 0.04, 28).rotateZ(Math.PI / 2), T4(x, 0.62, -0.78));
  acc.geo("trim", box(0.9, 0.06, 0.42, 0.01), T4(1.0, 0.52, 0.86)); // the battery box's lid on the near side
  acc.geo("trim", box(0.9, 0.3, 0.4, 0.02), T4(1.0, 0.67, 0.84));
  for (const s of [1, -1]) acc.geo("trim", box(0.02, 0.48, 0.5, 0.01), T4(REAR - WR - 0.32, 0.36, s * 0.86));
  acc.geo("trim", box(0.14, 0.16, 2.2, 0.02), T4(BOX.x0 - 0.06, 0.55, 0));
  for (const s of [1, -1]) {
    acc.geo("tail", box(0.03, 0.12, 0.2, 0.01), T4(BOX.x0 - 0.135, 0.58, s * 0.86));
    acc.geo("signal", box(0.03, 0.12, 0.1, 0.01), T4(BOX.x0 - 0.135, 0.58, s * 0.69));
  }
  // side guards between the axles (a rail at knee height)
  const gx0 = REAR + WR + 0.25;
  const gx1 = CAB.x0 - 0.05;
  for (const s of [1, -1]) for (const y of [0.58, 0.86]) acc.geo("rim", box(gx1 - gx0, 0.05, 0.03, 0.01), T4((gx0 + gx1) / 2, y, s * 1.12));

  // ---- the cab, cab-over: a tall rounded box with the wheel under its door ----
  const cx = (CAB.x0 + CAB.x1) / 2;
  const CL = CAB.x1 - CAB.x0;
  const archTop = WR + 0.1;
  const yU = archTop + 0.08; // the cab's body above the wheel
  acc.geo("wrap", box(CL, CAB.y1 - yU, 2 * CAB.half, 0.12, 4), T4(cx, (CAB.y1 + yU) / 2, 0));
  // below it, round the wheel: the step behind, the bumper's corner in front
  const behind0 = CAB.x0;
  const behind1 = FRONT - WR - 0.08;
  const front0 = FRONT + WR + 0.08;
  acc.geo("wrap", box(behind1 - behind0, yU - CAB.y0, 2 * CAB.half - 0.02, 0.04), T4((behind0 + behind1) / 2, (yU + CAB.y0) / 2, 0));
  acc.geo("wrap", box(CAB.x1 - front0, yU - CAB.y0, 2 * CAB.half - 0.02, 0.04), T4((front0 + CAB.x1) / 2, (yU + CAB.y0) / 2, 0));
  acc.geo("wrap", box(front0 - behind1, yU - CAB.y0, 2 * CAB.half - 0.6, 0.02), T4((front0 + behind1) / 2, (yU + CAB.y0) / 2, 0)); // between the wheels
  for (const s of [1, -1]) {
    // a black fender round the wheel
    const fender = new TorusGeometry(WR + 0.1, 0.045, 8, 40, Math.PI);
    acc.geo("trim", fender, T4(FRONT, WR, s * (CAB.half - 0.03)));
    // steps under the door
    acc.geo("trim", box(0.5, 0.05, 0.22, 0.01), T4(behind1 - 0.32, 0.42, s * (CAB.half - 0.06)));
    // the door's outline and handle
    const dx0 = CAB.x0 + 0.08;
    const dx1 = CAB.x1 - 0.42;
    for (const [x, y, w, h] of [
      [dx0, (CAB.y1 - 0.12 + 0.68) / 2, 0.012, CAB.y1 - 0.12 - 0.68],
      [dx1, (CAB.y1 - 0.12 + yU) / 2, 0.012, CAB.y1 - 0.12 - yU],
    ] as const)
      acc.geo("gap", new PlaneGeometry(w, h), T4(x, y, s * (CAB.half + 0.002)).multiply(new Matrix4().makeRotationY(s < 0 ? Math.PI : 0)));
    acc.geo("chrome", box(0.16, 0.035, 0.03, 0.01), T4(dx0 + 0.18, 1.55, s * (CAB.half + 0.01)));
    // door window, and the small one ahead of it
    acc.geo("trim", box(dx1 - dx0 - 0.14, 0.78, 0.02, 0.03), T4((dx0 + dx1) / 2, 2.27, s * (CAB.half - 0.002)));
    acc.geo("glass", box(dx1 - dx0 - 0.2, 0.72, 0.01, 0.025), T4((dx0 + dx1) / 2, 2.27, s * (CAB.half + 0.008)));
    acc.geo("trim", box(0.24, 0.6, 0.02, 0.03), T4(dx1 + 0.2, 2.24, s * (CAB.half - 0.002)));
    acc.geo("glass", box(0.2, 0.55, 0.01, 0.02), T4(dx1 + 0.2, 2.24, s * (CAB.half + 0.008)));
    // the mirror on its arm
    acc.geo("trim", new CylinderGeometry(0.014, 0.014, 0.42, 8).rotateX(Math.PI / 2), T4(CAB.x1 - 0.1, 2.25, s * (CAB.half + 0.2)));
    acc.geo("trim", box(0.07, 0.42, 0.22, 0.03), T4(CAB.x1 - 0.12, 2.15, s * (CAB.half + 0.42)));
    acc.geo("glass", box(0.01, 0.38, 0.19, 0.02), T4(CAB.x1 - 0.165, 2.15, s * (CAB.half + 0.42)));
  }
  // the front: the windscreen above, a grille band, square lamps, the bumper
  acc.geo("trim", box(0.02, 0.92, 2 * CAB.half - 0.14, 0.05), T4(CAB.x1 + 0.002, 2.18, 0));
  acc.geo("glass", box(0.01, 0.86, 2 * CAB.half - 0.2, 0.04), T4(CAB.x1 + 0.012, 2.18, 0));
  acc.geo("trim", box(0.02, 0.32, 1.2, 0.03), T4(CAB.x1 + 0.004, 1.3, 0));
  for (let k = 0; k < 6; k++) acc.geo("chrome", box(0.015, 0.012, 1.14, 0.004), T4(CAB.x1 + 0.016, 1.17 + k * 0.052, 0));
  for (const s of [1, -1]) {
    acc.geo("chrome", box(0.02, 0.24, 0.3, 0.02), T4(CAB.x1 + 0.005, 1.08, s * 0.8));
    acc.geo("lamp", box(0.02, 0.19, 0.25, 0.02), T4(CAB.x1 + 0.014, 1.08, s * 0.8));
    acc.geo("signal", box(0.02, 0.08, 0.09, 0.01), T4(CAB.x1 + 0.012, 1.26, s * 0.85));
    acc.geo("signal", box(0.06, 0.04, 0.06, 0.01), T4(CAB.x1 - 0.1, CAB.y1 + 0.02, s * 0.75)); // roof markers
  }
  acc.geo("signal", box(0.06, 0.04, 0.06, 0.01), T4(CAB.x1 - 0.1, CAB.y1 + 0.02, 0));
  acc.geo("trim", box(0.22, 0.3, 2 * CAB.half + 0.04, 0.04), T4(CAB.x1 + 0.02, 0.6, 0));
  acc.geo("chrome", box(0.05, 0.04, 2 * CAB.half, 0.01), T4(CAB.x1 + 0.12, 0.7, 0));
  // wipers
  for (const z of [-0.45, 0.35]) acc.geo("trim", box(0.02, 0.02, 0.7, 0.005), T4(CAB.x1 + 0.03, 1.8, z).multiply(new Matrix4().makeRotationX(0.25)));
  // the gap between cab and box (dark, so the cab reads apart)
  acc.geo("gap", box(CAB.x0 - BOX.x1, 1.9, 1.8, 0.01), T4((CAB.x0 + BOX.x1) / 2, 1.85, 0));

  // ---- wheels: steered singles in front, duals at the back, the car's wheel scaled up ----
  const S = new Matrix4().makeScale(1.27, 1.27, 1.27);
  const wheelCentres: Vector3[] = [];
  for (const s of [1, -1]) {
    const fz = s * 0.88;
    const mF = T4(FRONT, WR, fz).multiply(S);
    if (s < 0) mF.multiply(new Matrix4().makeRotationY(Math.PI));
    wheelParts(acc, mF);
    wheelCentres.push(new Vector3(FRONT, WR, fz));
    for (const dz of [0.88, 0.55]) {
      const m = T4(REAR, WR, s * dz).multiply(S);
      if (s < 0) m.multiply(new Matrix4().makeRotationY(Math.PI));
      wheelParts(acc, m);
      wheelCentres.push(new Vector3(REAR, WR, s * dz));
    }
  }
  // axles' hubs between the duals
  for (const s of [1, -1]) acc.geo("trim", new CylinderGeometry(0.14, 0.14, 0.2, 16).rotateX(Math.PI / 2), T4(REAR, WR, s * 0.72));

  const env = makeSkyTexture(o.sun);
  const materials = makeMaterials(env);
  // a white cab
  materials.paint.color = new Color(0.78, 0.79, 0.78);
  materials.paint.metalness = 0;
  materials.paint.roughness = 0.3;
  materials.paint.clearcoat = 0.8;
  const { geo, order } = acc.build();
  const list = order.map((r) => materials[r]);
  return {
    geometry: geo,
    materials: { ...materials, list },
    roles: order,
    length: CAB.x1 + 0.13 - (BOX.x0 - 0.13),
    width: 2 * BOX.half,
    height: BOX.y1,
    /** where the middle of the whole truck's footprint is, along x (for its contact shadow) */
    midX: (CAB.x1 + 0.13 + BOX.x0 - 0.13) / 2,
    /** the box's side: the canvas */
    box: BOX,
    wheelRadius: WR,
    wheelCentres,
    env,
  };
}
