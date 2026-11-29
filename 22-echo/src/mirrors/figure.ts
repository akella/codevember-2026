// The thrower: a mannequin of capsules, posed by hand and by two-bone reaches, written out as a table of poses over
// one loop for the tracer to look up at whatever time each mirror shows.
//
// The room has a mirror in front of him (z = mirror) late by `front` of a loop, and one behind him late by the rest
// of a loop. Through the front glass is the room reflected; through that room's far wall (the back mirror's image) is
// the room itself again, moved on by four apothems and a whole loop late: the same as now. So he can throw the ball on
// through the glass to himself two rooms ahead, and catch the one his self two rooms behind threw. The ball goes on
// for ever, a room a loop: U(t + T) = U(t) + run.
//
//   0         he catches it, facing back (it comes out of the mirror behind him)
//   .. s0     draws it in, a plié
//   s0 .. s1  turns one and a half times on the left foot with the ball at his chest (a pirouette from a passé)
//   .. hold   swings it down, back and through, and lets go forward
//   then      it flies on through the glass, through the reflected room, through its far wall, to the next him;
//             he turns back round to face the back mirror, his arms through second and overhead, and waits
//
// The rooms behind the glass are the room as it was: the reflected one shows him dancing at another moment, and a
// ball going the other way (the reflection of the one going on). That one is in the room too: it comes out of the
// front glass where the other went in and goes into the back mirror; it is drawn as a second ball.

export type V = [number, number, number];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V, s: number): V => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V) => Math.sqrt(dot(a, a));
const norm = (a: V): V => mul(a, 1 / (len(a) || 1));
const mix = (a: V, b: V, t: number): V => add(a, mul(sub(b, a), t));
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const hermite = (p0: V, v0: V, p1: V, v1: V, dur: number, u: number): V => {
  const u2 = u * u;
  const u3 = u2 * u;
  return add(
    add(mul(p0, 2 * u3 - 3 * u2 + 1), mul(v0, dur * (u3 - 2 * u2 + u))),
    add(mul(p1, -2 * u3 + 3 * u2), mul(v1, dur * (u3 - u2))),
  );
};
// pitch (lean forward, about x) then yaw (about y)
const turn = (v: V, yaw: number, pitch = 0): V => {
  const [cp, sp, cy, sy] = [Math.cos(pitch), Math.sin(pitch), Math.cos(yaw), Math.sin(yaw)];
  const [x, y, z] = [v[0], v[1] * cp - v[2] * sp, v[1] * sp + v[2] * cp];
  return [x * cy + z * sy, y, -x * sy + z * cy];
};
// a root, a target, two lengths and which way the joint bends
const reach = (root: V, target: V, l1: number, l2: number, pole: V): [V, V] => {
  const d = sub(target, root);
  const dist = clamp(len(d), 1e-3, l1 + l2 - 1e-4);
  const dir = norm(d);
  const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(l1 * l1 - a * a, 0));
  const side = norm(sub(pole, mul(dir, dot(pole, dir))));
  return [add(add(root, mul(dir, a)), mul(side, h)), add(root, mul(dir, dist))];
};

export type Throw = { loop: number; hold: number; mirror: number; apothem: number; front: number; gravity: number; ball: number; side: number };
export const CAPS = 19; // 17 of the body, the ball, the ball going the other way
const PIVOT: V = [-0.1, 0, 0.08]; // the ball of the left foot, that he turns on

export const makeThrow = (o: Throw) => {
  const T = o.loop;
  const h = o.hold;
  const OFF: V = [o.side, 0, 0]; // where he stands across the room (all of what follows is about him, then moved here)
  const F = T - h;
  const Z = o.mirror;
  const back = Z - 2 * o.apothem;
  const run = 4 * o.apothem;
  const s0 = 0.55;
  const s1 = s0 + 0.8;
  const tb = [h + 0.5, h + 1.3]; // turning back round
  // which way he faces: back (pi) to catch, one and a half turns to face on, a half turn back
  const facing = (t: number) => Math.PI * (1 + 3 * smooth(s0, s1, t) + smooth(tb[0], tb[1], t));
  const about = (p: V, a: number) => add(PIVOT, turn(sub(p, PIVOT), a));

  const reflect = (p: V): V => [p[0], p[1], 2 * Z - p[2]];
  const g: V = [0, -o.gravity, 0];
  const catchAt: V = [0.02, 1.22, 0.42]; // in his own frame, facing on
  const hug: V = [0.04, 1.12, 0.3];
  const letGo: V = [0.24, 1.18, 0.42];
  const caught = add(about(catchAt, Math.PI), [0, 0, run]); // where the next him catches it
  const v0 = mul(sub(sub(caught, letGo), mul(g, 0.5 * F * F)), 1 / F);
  const arc = (s: number) => add(add(letGo, mul(v0, s)), mul(g, 0.5 * s * s));
  const end = add(v0, mul(g, F));
  const vin = turn(end, -Math.PI); // as he sees it, facing back
  // in his hands, in his own frame (turned with him): caught, drawn in, held through the turn, swung down and back,
  // through the bottom of the swing, let go at the arc's speed
  const keys: { t: number; p: V; v: V }[] = [
    { t: 0, p: catchAt, v: mul(vin, 0.3) },
    { t: 0.3, p: hug, v: [0, 0, 0] },
    { t: s1, p: hug, v: [0, 0, 0] },
    { t: s1 + 0.3, p: [0.34, 0.92, -0.32], v: [0, 0, 0] },
    { t: h - 0.16, p: [0.3, 0.76, 0.02], v: [0, 0.4, 3.4] },
    { t: h, p: letGo, v: v0 },
  ];
  const own = (t: number): V => {
    let i = 0;
    while (i < keys.length - 2 && t > keys[i + 1].t) i++;
    const [a, b] = [keys[i], keys[i + 1]];
    const dur = b.t - a.t;
    return hermite(a.p, a.v, b.p, b.v, dur, clamp((t - a.t) / dur));
  };
  // where the ball is, going on through the rooms
  const ball = (t0: number): V => {
    const lap = Math.floor(t0 / T);
    const t = t0 - lap * T;
    const p = t < h ? about(own(t), facing(t)) : arc(t - h);
    return add(add(p, OFF), [0, 0, lap * run]);
  };
  // what of it is in the room he is in at time t: the ball itself, and the reflection of it in the room behind the
  // glass (as that room was `front` of a loop ago), each if it is in this room at all
  const inRoom = (t: number) => {
    const fold = (p: V, from: number): V => add(p, [0, 0, -run * Math.floor((p[2] - from) / run)]);
    const r = o.ball;
    const inside = (p: V) => p[2] > back - r && p[2] < Z + r;
    const here = fold(ball(t), back - r);
    const other = reflect(fold(ball(t + o.front * T), Z - r));
    return { here: inside(here) ? here : null, other: inside(other) ? other : null };
  };

  const near = (t: number, c: number) => {
    let d = (((t - c) % T) + T) % T;
    if (d > T / 2) d -= T;
    return d;
  };
  const bump = (t: number, c: number, w: number) => Math.exp(-((near(t, c) / w) ** 2));

  const pose = (t0: number) => {
    const t = ((t0 % T) + T) % T;
    const face = facing(t);
    // the ball as he sees it, in his own frame: in his hands, or the next one coming in
    const world = sub(t < h ? ball(t) : sub(ball(t), [0, 0, run]), OFF);
    const b = add(PIVOT, turn(sub(world, PIVOT), -face));
    const passe = smooth(s0 - 0.2, s0, t) * (1 - smooth(s1 - 0.05, s1 + 0.2, t));
    const rise = 0.065 * passe;
    const dip =
      0.05 * bump(t, 0.15, 0.15) +
      0.07 * bump(t, s0 - 0.15, 0.1) +
      0.05 * bump(t, s1 + 0.15, 0.1) +
      0.07 * bump(t, h - 0.2, 0.16) +
      0.03 * bump(t, T - 0.08, 0.12);
    const yaw = 0.45 * bump(t, s1 + 0.32, 0.2) - 0.3 * bump(t, h + 0.15, 0.2);
    const pitch = 0.04 + 0.08 * bump(t, 0.2, 0.2) + 0.12 * bump(t, h + 0.05, 0.2);
    const shift = 0.04 * bump(t, s1 + 0.32, 0.25) - 0.02 * bump(t, h + 0.2, 0.25);
    const breathe = 0.004 * Math.sin((t / T) * Math.PI * 4);
    const pelvis: V = [shift - 0.06 * passe, 0.97 - dip + breathe + rise, -0.04 - 0.5 * shift];
    const up = turn([0, 1, 0], yaw, pitch);
    const at = (v: V) => add(pelvis, turn(v, yaw, pitch));
    const hipTurn = yaw * 0.4;
    const chest = at([0, 0.42, 0]);
    const shoulderR = at([0.19, 0.5, 0]);
    const shoulderL = at([-0.19, 0.5, 0]);
    const neck = at([0, 0.58, 0]);
    const neckTop = at([0, 0.66, 0.01]);
    const head = add(neckTop, mul(up, 0.1));
    const fwd = turn([0, 0, 1], yaw * 0.6, 0);
    const toBall = norm(sub(b, head));
    const gaze = norm(mix(fwd, toBall, 0.85 * (1 - passe) * clamp(dot(fwd, toBall) + 0.3)));

    // where the hands go
    const r = o.ball + 0.042;
    const restR = add(shoulderR, turn([0.05, -0.55, 0.06], yaw, 0));
    const restL = add(shoulderL, turn([-0.05, -0.55, 0.06], yaw, 0));
    const readyR: V = [0.2, 1.12, 0.36];
    const readyL: V = [-0.18, 1.12, 0.36];
    const side: V = [r * 0.92, 0, 0];
    const under: V = [0.02, -r * 0.9, -0.03];
    const lift: V = [0, rise, 0];
    const after = (p0: V, readyAt: V, tSide: V) => {
      const p = mix(p0, readyAt, smooth(T - 0.85, T - 0.3, t));
      return mix(p, add(b, tSide), smooth(T - 0.3, T - 0.02, t));
    };
    const free = add(shoulderL, turn([-0.32, -0.32, 0.22], yaw, 0));
    let handR: V;
    let handL: V;
    if (t < h) {
      handR = add(add(b, mix(side, under, smooth(s1, s1 + 0.25, t))), lift);
      handL = mix(add(add(b, mul(side, -1)), lift), free, smooth(s1, s1 + 0.3, t));
    } else {
      const follow = add(add(letGo, under), mul(norm(v0), 0.28 * smooth(h, h + 0.22, t)));
      const dance = (from: V, sign: number, rest: V) => {
        let p = mix(from, [0.1 * sign, 1.02, 0.3], smooth(tb[0] - 0.3, tb[0], t)); // first, to turn back in
        p = mix(p, [0.62 * sign, 1.3, 0.08], smooth(tb[1], tb[1] + 0.35, t)); // second
        p = mix(p, [0.08 * sign, 1.98, 0.1], smooth(tb[1] + 0.5, tb[1] + 0.95, t)); // fifth, overhead
        return mix(p, rest, smooth(tb[1] + 1.05, tb[1] + 1.6, t));
      };
      handR = after(dance(follow, 1, restR), readyR, side);
      handL = after(dance(mix(free, restL, smooth(h + 0.1, h + 0.5, t)), -1, restL), readyL, mul(side, -1));
    }
    // elbows bend down and back, or out to the sides when the arms are raised
    const elbowR = turn(norm(mix([0.5, -0.6, -0.6], [1, 0.1, -0.2], smooth(1.2, 1.7, handR[1]))), yaw, 0);
    const elbowL = turn(norm(mix([-0.5, -0.6, -0.6], [-1, 0.1, -0.2], smooth(1.2, 1.7, handL[1]))), yaw, 0);
    const [eR, wR] = reach(shoulderR, handR, 0.29, 0.27, elbowR);
    const [eL, wL] = reach(shoulderL, handL, 0.29, 0.27, elbowL);

    // the legs: the left foot up on its ball for the turn, the right drawn up to the left knee, turned out, pointed
    const hipR = add(pelvis, turn([0.1, -0.02, 0], hipTurn, 0));
    const hipL = add(pelvis, turn([-0.1, -0.02, 0], hipTurn, 0));
    const toeL: V = [-0.13, 0.04, 0.16];
    const heelL: V = [-0.11, 0.045 + rise * 1.1, -0.02 + 0.03 * passe];
    const ankleL = add(heelL, [0, 0.04, 0.03]);
    const [kL, aL] = reach(hipL, ankleL, 0.46, 0.44, [-0.1, 0, 1]);
    const ankleR = mix([0.14, 0.085, -0.17], add(kL, [0.04, -0.03, 0.05]), passe);
    const heelR = mix([0.14, 0.045, -0.2], add(ankleR, [0.01, -0.03, -0.03]), passe);
    const toeR = mix([0.17, 0.04, -0.03], add(ankleR, [-0.03, -0.15, 0.02]), passe);
    const [kR, aR] = reach(hipR, ankleR, 0.46, 0.44, mix([0.1, 0, 1], [1, 0, 0.45], passe));

    const caps: [V, V, number][] = [
      [add(head, add(mul(gaze, -0.035), mul(up, 0.035))), add(head, add(mul(gaze, 0.03), mul(up, -0.04))), 0.09],
      [neck, neckTop, 0.045],
      [at([0, 0.1, 0]), chest, 0.125],
      [shoulderR, shoulderL, 0.075],
      [hipR, hipL, 0.11],
      [shoulderR, eR, 0.048],
      [eR, wR, 0.04],
      [wR, wR, 0.048],
      [shoulderL, eL, 0.048],
      [eL, wL, 0.04],
      [wL, wL, 0.048],
      [hipR, kR, 0.075],
      [kR, aR, 0.052],
      [heelR, toeR, 0.042],
      [hipL, kL, 0.075],
      [kL, aL, 0.052],
      [heelL, toeL, 0.042],
    ];
    for (const c of caps) [c[0], c[1]] = [add(about(c[0], face), OFF), add(about(c[1], face), OFF)];
    const { here, other } = inRoom(t);
    const gone: V = [0, -50, 0];
    caps.push([here ?? gone, here ?? gone, here ? o.ball : 0.001]);
    caps.push([other ?? gone, other ?? gone, other ? o.ball : 0.001]);
    return caps;
  };

  // the table: samples × capsules × (a, r) (b, 0)
  const table = (samples: number) => {
    const out = new Float32Array(samples * CAPS * 8);
    for (let i = 0; i < samples; i++) {
      pose((i / samples) * T).forEach(([a, b, r], k) => out.set([...a, r, ...b, 0], (i * CAPS + k) * 8));
    }
    return out;
  };

  // where and when the ball goes through the glass in front (and `front` of a loop earlier the one going the other
  // way came out at the same place), and through the far wall of the room behind it (the back mirror: the ball comes
  // in through it then, and the one going the other way goes into it `front` of a loop before)
  const crossing = (zPlane: number) => {
    const s = (zPlane - letGo[2]) / v0[2];
    return { t: h + s, at: add(arc(s), OFF) };
  };
  return { ball, pose, table, flight: F, launch: v0, ahead: crossing(Z), behind: crossing(Z + 2 * o.apothem), run };
};
