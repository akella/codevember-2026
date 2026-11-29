// The story (see ../story/figure.ts for its logic: the glass is a window a loop late, the past is the mirrored
// future), acted with Mixamo clips instead of hand-keyed limbs. Each beat is a clip segment, cross-faded into the next;
// walks play the walk cycle at its own stride along a straight path; then a few touches on top: the head looks where
// the story wants, a hand reaches for the ball, holds it, goes flat on the glass.
import { Quaternion, Vector3 } from "three";
import type { Clip } from "./clips.ts";
import { sampleClip } from "./clips.ts";
import { MAJOR, POSE } from "./model.ts";
import type { Model } from "./model.ts";

export type ActOptions = { apothem: number; delay: number; flight: number; gravity: number; ball: number; air: number; spot: number; lane: number; };
// a performance: one continuous filmed take of the whole story (GVHMR, stitched; see rigging/SHOOTING_PLAN.md) and the
// moments of its beats, in the clip's own seconds (`hit` is where the story's 0 falls). With one, the beats' times come
// from the performance instead of being worked out, and it is played as one segment; the touches stay on top.
export type PerfEvents = Partial<Record<"hit" | "ack" | "toBall" | "pick" | "grab" | "toSpot" | "stand" | "toss" | "caught" | "curious" | "toGlass0" | "toGlass1" | "press" | "leave" | "back0" | "back1" | "glance" | "turn2" | "throw0" | "throw" | "after" | "delay", number>>;
export type Clips = { hit: Clip; look: Clip; walk: Clip; pick: Clip; idle: Clip; turn: Clip; throw: Clip; touch?: Clip; perf?: Clip; events?: PerfEvents };
type V = [number, number, number];
type Pose = { q: Quaternion[]; hips: Vector3 };
type Ball = { p: V; r: number; glow: number };
type Seg = {
  t0: number;
  t1: number;
  clip: Clip;
  c0: number;
  c1: number;
  // a walk: along a straight line; it speeds up from standing over `easeIn` seconds and slows to a stop over `easeOut`,
  // starting (when it eases in) with the clip at a moment one foot is under the hips; the body turns from `yawFrom`
  walk?: { from: Vector3; to: Vector3; yawFrom?: number; easeIn: number; easeOut: number };
  at: Vector3; // where the hips are (on the floor) when it starts
  yaw0: number; // how the clip is turned at the start, and by the end of its first `turn` seconds
  yaw1: number;
  turn: number;
  roam: number; // how much of the clip's own travel to keep
  pingpong?: boolean;
  mirror?: boolean; // the clip left for right
  blend?: number; // how long it takes to come in
  warp?: [number, number][]; // (how far through the segment, clip time): played faster or slower in parts
  steps?: number; // a walk: how many steps it takes
  ease?: boolean; // the clip slows to a stop by the end (and holds there)
  perf?: boolean; // the performance (its start moved by the drift, fading out by the walk to the ball)
};

const Y = new Vector3(0, 1, 0);
const yawQ = (a: number) => new Quaternion().setFromAxisAngle(Y, a);
const facingOf = (q: Quaternion) => {
  const f = new Vector3(0, 0, 1).applyQuaternion(q);
  return Math.atan2(f.x, f.z);
};
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const win = (t: number, a: number, b: number, f = 0.3) => smooth(a - f, a, t) * (1 - smooth(b, b + f, t));
const v3 = (x: number, y: number, z: number) => new Vector3(x, y, z);
const angleTo = (from: number, to: number) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from));
// (over the whole pose: a finger's mirror is its counterpart's, mirrored the same way, turn about y left out as its
// hand's turn already has it)
const LR = POSE.map((k) => POSE.indexOf(k.startsWith("left") ? k.replace("left", "right") : k.startsWith("right") ? k.replace("right", "left") : k));
const NM = MAJOR.length;
const PERF_LOOK = 0.6; // a performance looks where the story needs already: the looks are laid on lightly

// a clip made on the character's own rig (its trunk rests exactly as the model's does): its deltas are from that rig's
// own rest, which is not the T the model turns itself into for other clips (it straightens the legs, sets the forearms
// by their own swing), so each bone's delta is carried over onto that T: posed = delta K = q fix M, q = delta K M^-1 fix^-1
const ownRig = (c: Clip, model: Model): Clip => {
  const ang = (q: Quaternion) => 2 * Math.acos(Math.min(1, Math.abs(q.w)));
  const trunk = ["hips", "spine", "spine1", "spine2", "neck", "head"].map((k) => MAJOR.indexOf(k as never));
  if (!trunk.every((i) => ang(c.restQ[i].clone().multiply(model.restQ[i].clone().invert())) < 0.03)) return c;
  const corr = MAJOR.map((_, i) => c.restQ[i].clone().multiply(model.restQ[i].clone().invert()).multiply(model.tFix[i].clone().invert()));
  const delta = c.delta.slice();
  const N = POSE.length;
  const q = new Quaternion();
  for (let f = 0; f < c.frames; f++)
    for (let i = 0; i < MAJOR.length; i++) {
      const o = (f * N + i) * 4;
      q.set(delta[o], delta[o + 1], delta[o + 2], delta[o + 3]).multiply(corr[i]);
      delta.set([q.x, q.y, q.z, q.w], o);
    }
  const most = Math.max(...corr.map(ang));
  console.log(`echo: ${c.name} was made on this rig: played from its own rest (up to ${((most * 180) / Math.PI).toFixed(1)} deg off the T)`);
  return { ...c, delta };
};

export const makeAct = (o: ActOptions, model: Model, clips: Clips) => {
  const a = o.apothem;
  const perf = clips.perf && clips.events ? { clip: ownRig(clips.perf, model), ev: clips.events } : null;
  let d = o.delay;
  const r = o.ball;
  const X = o.lane;
  const g = o.gravity;
  const k = model.restHips / (perf ? perf.clip : clips.walk).restHips; // clip metres to the character's
  const zS = a - o.spot;
  const zG = a - 0.5;
  const throughGlass = (p: Vector3) => v3(p.x, p.y, 2 * a - p.z);
  const BLEND = 0.3;

  // ---- the clips' own measures
  const clipHips = (c: Clip, t: number) => {
    const q = POSE.map(() => new Quaternion());
    const h = new Vector3();
    sampleClip(c, t, q, h);
    return { q, h: h.multiplyScalar(k) };
  };
  const W0 = clipHips(clips.walk, 0).h;
  const W1 = clipHips(clips.walk, clips.walk.duration).h;
  const stride = Math.hypot(W1.x - W0.x, W1.z - W0.z); // a whole cycle
  const walkSpeed = stride / clips.walk.duration;
  const contact = (["left", "right"] as const).map((side) => {
    const n = clips.walk.frames - 1; // a cycle (its last frame is its first again)
    const ps: Vector3[] = [];
    for (let f = 0; f <= n; f++) {
      const c = clipHips(clips.walk, f / clips.walk.fps);
      model.poseDelta(c.q, c.h);
      ps.push(model.at(`${side}foot`));
    }
    const low = Math.min(...ps.map((p) => p.y));
    // (the last frame is only there to measure the one before's speed: the clip moves on a stride by then)
    return ps.slice(0, n).map((p, f) => {
      const q = ps[f + 1];
      const speed = Math.hypot(q.x - p.x, q.z - p.z) * clips.walk.fps;
      return p.y < low + 0.03 && speed < 0.45;
    });
  });
  const HALF = clips.walk.duration / 2; // a step
  const RAMP = 0.45; // seconds to get going from standing, or to come to a stop
  // where the walk starts from standing: the middle of the left foot's longest time on the floor
  const CS = (() => {
    const fr = contact[0];
    let best = [0, 0];
    for (let i = 0; i < fr.length; i++) {
      if (!fr[i] || (i > 0 && fr[i - 1])) continue;
      let j = i;
      while (j + 1 < fr.length && fr[j + 1]) j++;
      if (j - i > best[1] - best[0]) best = [i, j];
    }
    return (best[0] + best[1]) / 2 / clips.walk.fps;
  })();
  const RELEASE = 1.75; // when the throwing clip lets go
  const GRAB = 2.2; // when the picking-up clip's hand is lowest

  // ---- when (fixed, so the moment the man in the glass is hit can be known before where the ball lands)
  const t = {
    hit: 0,
    look: 1.0,
    toBall: 2.2,
    pick: 4.0,
    grab: 0,
    toSpot: 0,
    stand: 0,
    toss: 0,
    caught: 0,
    echoToss: 0,
    curious: 0,
    toGlass0: 0,
    toGlass1: 0,
    press: 0,
    leave: 0,
    back0: 0,
    back1: 0,
    glance: 0,
    turn2: 0,
    throw0: 0,
    throw: 0,
    after: 0,
    ack: -1, // (a performance's: the peak of a look back at the glass behind, on the way to the spot; -1 none)
  };
  const pick = { c0: 0.6, c1: 5.8, down: 0.85, up: 1.1, look: 0.9 };
  const pickDur = pick.down + pick.up + pick.look;
  t.grab = t.pick + pick.down;
  t.toSpot = t.pick + pickDur;
  const SPOT_WALK = 1.7;
  t.stand = t.toSpot + SPOT_WALK;
  t.toss = t.stand + 0.5;
  t.caught = t.toss + o.air;
  t.echoToss = t.toss + d;
  t.curious = t.echoToss + o.air + 0.2;
  t.toGlass0 = t.curious + 0.3;
  const glassSteps = Math.max(2, Math.round((zG - zS) / (stride / 2)));
  const glassWalk = glassSteps * HALF + RAMP;
  const backWalk = Math.max(1.2, (zG - zS) / walkSpeed + 0.3);
  t.toGlass1 = t.toGlass0 + glassWalk;
  t.press = t.toGlass1 + 0.45;
  t.leave = t.press + d - 0.3;
  t.back0 = t.leave + 0.85;
  t.back1 = t.back0 + backWalk;
  t.glance = t.back0;
  t.turn2 = t.back1;
  t.throw0 = t.turn2 + 0.95;
  const throwStart = 0.9;
  t.throw = t.throw0 + (RELEASE - throwStart);
  t.after = t.throw0 + (2.7 - throwStart);
  // a performance: its beats as it was acted (story time = clip time - its hit); the reflection is as late as the
  // palm was held on the glass (he leaves just before its palm reaches his), the ball up as long as it was
  let air = o.air;
  if (perf) {
    const ev = perf.ev;
    const h0 = ev.hit ?? 0;
    for (const [key, v] of Object.entries(ev)) if (key !== "hit" && key !== "delay" && key in t && v !== undefined) (t as Record<string, number>)[key] = v - h0;
    t.hit = 0;
    d = ev.delay ?? t.leave - t.press + 0.3;
    if (ev.caught !== undefined && ev.toss !== undefined) air = t.caught - t.toss;
    else t.caught = t.toss + air;
    t.echoToss = t.toss + d;
    if (ev.curious === undefined) t.curious = t.echoToss + air + 0.2;
    if (ev.glance === undefined) t.glance = t.back0;
    if (ev.after === undefined) t.after = t.throw + 1.0;
    console.log(`echo: performance ${perf.clip.name}: ${perf.clip.duration.toFixed(2)} s, delay ${d.toFixed(2)} s, ball up ${air.toFixed(2)} s, beats ${JSON.stringify(t, (_, v) => (typeof v === "number" ? +v.toFixed(2) : v))}`);
  }
  const F = Math.min(o.flight, d - (t.throw - t.back1) - 0.4);
  const T = t.throw + F;
  const L = T - d;

  // ---- the segments
  const segs: Seg[] = [];
  const spot = v3(X, 0, zS);
  const glass = v3(X, 0, zG);
  const seg = (s: Partial<Seg> & Pick<Seg, "t0" | "t1" | "clip" | "c0" | "c1" | "at">) =>
    segs.push({ yaw0: 0, yaw1: 0, turn: 0.4, roam: 1, ...s } as Seg);
  // how far along a walk is (0..1): a smooth rise to its pace, the pace, a smooth fall to a stop
  const walkProg = (s: Seg, tau: number) => {
    const T0 = s.t1 - s.t0;
    const x = clamp((tau - s.t0) / T0);
    const ra = Math.min(0.5, s.walk!.easeIn / T0);
    const rb = Math.min(0.5, s.walk!.easeOut / T0);
    const ramp = (y: number, r: number) => (r > 0 ? r * ((y / r) ** 3 - (y / r) ** 4 / 2) : 0); // integral of smoothstep
    const total = 1 - (ra + rb) / 2;
    const F = x < ra ? ramp(x, ra) : x <= 1 - rb ? ra / 2 + (x - ra) : total - ramp(1 - x, rb);
    return F / total;
  };
  const stepsOf = (s: Seg) => s.steps ?? Math.max(1, Math.round(s.walk!.to.distanceTo(s.walk!.from) / (stride / 2)));
  // the walk clip's time (not wrapped) at a moment of a walk
  const walkClock = (s: Seg, tau: number) => (s.walk!.easeIn > 0 ? CS : 0) + walkProg(s, tau) * stepsOf(s) * HALF;
  const swayAt = (ct: number, h: Vector3) => {
    const along = W0.clone().lerp(W1, ct / clips.walk.duration);
    return v3(h.x - along.x, 0, h.z - along.z);
  };
  const strideOf = (s: Seg) => clamp(s.walk!.to.distanceTo(s.walk!.from) / stepsOf(s) / (stride / 2), 0.35, 1.3);
  // (coming in as the walk does, and going out at its end)
  const strideFeet = (s: Seg, tau: number) => {
    const dir = s.walk!.to.clone().sub(s.walk!.from).setY(0).normalize();
    const on = smooth(s.t0, s.t0 + (s.blend ?? BLEND), tau) * (1 - smooth(s.t1 - 0.25, s.t1, tau));
    const k = 1 + (strideOf(s) - 1) * on;
    const hips = model.at("hips");
    for (const side of ["left", "right"] as const) {
      const f = model.at(`${side}foot`);
      model.reachFoot(side, f.clone().addScaledVector(dir, (k - 1) * f.clone().sub(hips).dot(dir)), 1);
    }
  };
  const walkPose = (s: Seg, tau: number): Pose => {
    const w = s.walk!;
    const q = POSE.map(() => new Quaternion());
    const h = new Vector3();
    const dir = w.to.clone().sub(w.from);
    const yaw = Math.atan2(dir.x, dir.z);
    const p = walkProg(s, tau);
    // a whole number of steps over the distance (the planted feet are then held where they landed)
    const c0 = walkClock(s, s.t0) % clips.walk.duration;
    const ct = walkClock(s, tau) % clips.walk.duration;
    sampleClip(clips.walk, c0, q, h);
    const sway0 = swayAt(c0, h.multiplyScalar(k));
    sampleClip(clips.walk, ct, q, h);
    h.multiplyScalar(k);
    const sway = swayAt(ct, h).addScaledVector(sway0, p - 1).applyAxisAngle(Y, yaw);
    const at = w.from.clone().addScaledVector(dir, p).add(sway);
    // the body turns onto the line over its first steps
    let face = yaw;
    if (w.yawFrom !== undefined) {
      const to = angleTo(w.yawFrom, yaw);
      face = w.yawFrom + (to - w.yawFrom) * smooth(s.t0, s.t0 + Math.min(1.0, 0.6 * (s.t1 - s.t0)), tau);
    }
    const turnQ = yawQ(face);
    q.forEach((x, j) => j < NM && x.premultiply(turnQ));
    return { q, hips: v3(at.x, h.y, at.z) };
  };
  // a segment's pose at a time (its clip held at its ends), before any touches
  const segPose = (s: Seg, tau: number): Pose => {
    const u = clamp((tau - s.t0) / (s.t1 - s.t0));
    const q = POSE.map(() => new Quaternion());
    const h = new Vector3();
    if (s.walk) return walkPose(s, tau);
    // past its end the clip plays on (as far as it goes), for the cross-fade into the next
    const uOn = Math.max(0, (tau - s.t0) / (s.t1 - s.t0));
    let ct = s.c0 + (s.c1 - s.c0) * (s.ease ? 1 - (1 - Math.min(1, uOn)) ** 2 : uOn);
    if (s.warp) {
      let j = 0;
      while (j < s.warp.length - 2 && uOn > s.warp[j + 1][0]) j++;
      const [[u0, c0], [u1, c1]] = [s.warp[j], s.warp[j + 1]];
      ct = c0 + (c1 - c0) * Math.max(0, (uOn - u0) / (u1 - u0));
    }
    if (s.pingpong && tau > s.t1) {
      const span = s.c1 - s.c0;
      const over = ((tau - s.t1) * (span / (s.t1 - s.t0))) % (2 * span);
      ct = s.c1 - (over < span ? over : 2 * span - over);
    }
    sampleClip(s.clip, ct, q, h);
    const start = clipHips(s.clip, s.c0).h;
    if (s.mirror) {
      const m = LR.map((c) => new Quaternion(q[c].x, -q[c].y, -q[c].z, q[c].w));
      m.forEach((x, j) => q[j].copy(x));
      h.x = -h.x;
      start.x = -start.x;
    }
    h.multiplyScalar(k);
    const yaw = s.yaw0 + (s.yaw1 - s.yaw0) * smooth(s.t0, s.t0 + s.turn, tau);
    const turnQ = yawQ(yaw);
    q.forEach((x, j) => j < NM && x.premultiply(turnQ));
    const off = v3((h.x - start.x) * s.roam, 0, (h.z - start.z) * s.roam).applyAxisAngle(Y, yaw);
    if (s.perf) off.add(perfDriftAt(tau));
    return { q, hips: v3(s.at.x + off.x, h.y, s.at.z + off.z) };
  };
  const segAt = (tau: number) => {
    let i = 0;
    while (i < segs.length - 1 && tau >= segs[i + 1].t0) i++;
    return i;
  };
  const endOf = (s: Seg) => {
    const p = segPose(s, s.t1);
    return { at: v3(p.hips.x, 0, p.hips.z), facing: facingOf(p.q[0]) };
  };
  // the turn that makes a clip begin facing `facing`
  const turnFor = (c: Clip, c0: number, facing: number) => angleTo(0, facing - facingOf(clipHips(c, c0).q[0]));
  // the clips' base: a pose blended from the segment before over its first moments
  const basePose = (tau: number): Pose => {
    const i = segAt(tau);
    const now = segPose(segs[i], tau);
    const blend = segs[i].blend ?? BLEND;
    if (i === 0 || tau - segs[i].t0 > blend) return now;
    const was = segPose(segs[i - 1], tau);
    const w = smooth(0, blend, tau - segs[i].t0);
    return { q: now.q.map((q, j) => was.q[j].clone().slerp(q, w)), hips: was.hips.clone().lerp(now.hips, w) };
  };

  // the later beats, from the spot on (where they are does not depend on where the ball lands)
  const stand = (t0: number, t1: number, at: Vector3, facing: number, c0: number, rate = 1, yawTo?: number) =>
    seg({ t0, t1, clip: clips.idle, c0, c1: c0 + (t1 - t0) * rate, at, yaw0: turnFor(clips.idle, c0, facing), yaw1: turnFor(clips.idle, c0, yawTo ?? facing), turn: 0.6, pingpong: true });
  // which hand the touching clip reaches with: it should be the left (the right has the ball)
  const touchMirror = (() => {
    if (!clips.touch) return false;
    const p = clipHips(clips.touch, 2.5);
    model.poseDelta(p.q, v3(0, p.h.y, 0));
    return model.palmOf("right").centre.z > model.palmOf("left").centre.z;
  })();
  const laterSegs = () => {
    stand(t.stand, t.toGlass0, spot, 0, 0.2, 0.8);
    seg({ t0: t.toGlass0, t1: t.toGlass1, clip: clips.walk, c0: 0, c1: 0, at: spot, walk: { from: spot, to: glass, yawFrom: 0, easeIn: RAMP, easeOut: RAMP }, steps: glassSteps, blend: 0.45 });
    if (clips.touch) {
      const c = clips.touch;
      seg({ t0: t.toGlass1, t1: t.leave, clip: c, c0: 0.3, c1: 5.0, at: glass, yaw0: turnFor(c, 0.3, 0), yaw1: turnFor(c, 0.3, 0), mirror: touchMirror, roam: 0.3, blend: 0.45 });
    } else stand(t.toGlass1, t.leave, glass, 0, 1.8, 0.6);
    seg({ t0: t.leave, t1: t.back0, clip: clips.turn, c0: 0.15, c1: 1.0, at: glass, yaw0: turnFor(clips.turn, 0.15, 0), yaw1: turnFor(clips.turn, 0.15, 0), roam: 0.3 });
    const turned = endOf(segs[segs.length - 1]);
    seg({ t0: t.back0, t1: t.back1, clip: clips.walk, c0: 0, c1: 0, at: turned.at, walk: { from: turned.at, to: spot, yawFrom: turned.facing, easeIn: 0, easeOut: 0 } });
    seg({ t0: t.turn2, t1: t.throw0, clip: clips.turn, c0: 0.05, c1: 1.0, at: spot, yaw0: turnFor(clips.turn, 0.05, Math.PI), yaw1: turnFor(clips.turn, 0.05, Math.PI), roam: 0.5 });
    const faced = endOf(segs[segs.length - 1]);
    // the throw is turned so that it goes at the glass
    seg({ t0: t.throw0, t1: t.after, clip: clips.throw, c0: throwStart, c1: 2.7, at: faced.at, yaw0: turnFor(clips.throw, throwStart, faced.facing), yaw1: turnFor(clips.throw, throwStart, 0.25), turn: 0.6 });
    const thrown = endOf(segs[segs.length - 1]);
    stand(t.after, 1e4, thrown.at, thrown.facing, 0.0, 0.7, 0);
  };
  // a performance: one segment for the whole of it, played as baked (the fingers aside, the take having none), turned
  // so that he walks square to the glass and put down so that his left palm is on it at the press. Where it begins
  // does not fit the room (the hit is the mirror of where he is a loop later, and the take was acted in a smaller
  // room): the difference, the drift (a few centimetres in a take shot to fit), is faded out over the hit and the
  // look around, before he walks to the ball, so no walk is moved. From then on the take is untouched
  const perfPress = { side: "left" as const, at: v3(0, 0, 0) };
  let perfSpot = o.spot;
  let perfDrift = v3(0, 0, 0);
  let perfDriftAt = (_: number) => v3(0, 0, 0);
  const perfSeg = () => {
    const c = perf!.clip;
    const h0 = perf!.ev.hit ?? 0;
    const sp = clipHips(c, h0 + t.stand).h;
    const gl = clipHips(c, h0 + t.press).h;
    // (turned first so that he walks from the spot square to the glass, then by the turn, within 30 degrees of
    // facing the glass square at the press, that puts the hit nearest where the loop has it)
    const yaw0 = angleTo(0, -Math.atan2(gl.x - sp.x, gl.z - sp.z));
    const pressQ = clipHips(c, h0 + t.press + 0.3);
    const square = -facingOf(pressQ.q[0].clone().premultiply(yawQ(yaw0)));
    const missAt = (y: number) => {
      const rot = (h: Vector3) => h.clone().setY(0).applyAxisAngle(Y, y);
      model.poseDelta(pressQ.q.map((q, j) => (j < NM ? q.clone().premultiply(yawQ(y)) : q.clone())), rot(pressQ.h).setY(pressQ.h.y));
      const tz = a - model.palmOf("left").centre.z; // (the shift that puts the palm on the glass)
      const [s0, sL] = [rot(clipHips(c, h0).h), rot(clipHips(c, h0 + L).h)];
      return Math.hypot(sL.x - s0.x, -(sL.z + tz) - (s0.z + tz));
    };
    let yaw = yaw0 + square;
    for (let dy = -30; dy <= 30; dy++) {
      const y = yaw0 + square + (dy * Math.PI) / 180;
      if (missAt(y) < missAt(yaw)) yaw = y;
    }
    const end = c.duration - h0;
    seg({ t0: 0, t1: end, clip: c, c0: h0, c1: c.duration, at: v3(0, 0, 0), yaw0: yaw, yaw1: yaw, roam: 1, perf: true });
    const ps = segs[segs.length - 1];
    const hipsAt = (tau: number) => segPose(ps, tau).hips;
    const pp = segPose(ps, t.press + 0.3);
    model.poseDelta(pp.q, pp.hips);
    const pressed = model.palmOf("left").centre;
    ps.at.set(X + 0.19 - pressed.x, 0, a - 0.004 - pressed.z);
    perfPress.at = v3(X + 0.19, pressed.y, a - 0.004);
    perfSpot = a - hipsAt(t.stand).z;
    // after the take (the rooms behind show him a loop or two on): held at its stillest moment after the throw (its
    // last moments step on: played to and fro they would walk back and forth), the take slowing to it over a second
    const D = 0.5;
    const motion = (tau: number) => {
      const [p0, p1] = [segPose(ps, tau), segPose(ps, tau + 1 / 30)];
      return p0.q.slice(0, NM).reduce((m, q, j) => m + 2 * Math.acos(Math.min(1, Math.abs(q.dot(p1.q[j])))), 0) + 4 * p0.hips.distanceTo(p1.hips);
    };
    let still = t.after + D;
    for (let tau = t.after + D; tau <= end - 1 / 30; tau += 1 / 30) if (motion(tau) < motion(still)) still = tau;
    const from = segPose(ps, still - D).hips;
    seg({ t0: still - D, t1: still + D, clip: c, c0: h0 + still - D, c1: h0 + still, at: v3(from.x, 0, from.z), yaw0: yaw, yaw1: yaw, roam: 1, ease: true, blend: 0.01 });
    console.log(`echo: performance comes to rest at ${still.toFixed(2)} s of it, held from ${(still + D).toFixed(2)} s on`);
    perfDriftAt = (tau: number) => perfDrift.clone().multiplyScalar(1 - smooth(0, Math.max(0.3, t.toBall), tau));
    const v = (p: Vector3) => p.toArray().map((x) => x.toFixed(2));
    const deg = (x: number) => ((x * 180) / Math.PI).toFixed(0);
    console.log(`echo: performance faces ${deg(facingOf(segPose(ps, t.press + 0.3).q[0]))} deg off square at the press (chest ${deg(facingOf(segPose(ps, t.press + 0.3).q[MAJOR.indexOf("spine2")]))}), walks to the glass ${deg(yaw - yaw0)} deg off square`);
    console.log(`echo: performance turned ${((yaw * 180) / Math.PI).toFixed(1)} deg, palm on the glass at ${v(perfPress.at)}; stands ${perfSpot.toFixed(2)} m from the glass`);
  };
  if (perf) perfSeg();
  else laterSegs();
  segs.sort((p, q) => p.t0 - q.t0);

  // ---- the touches, and the ball (in his right hand), at a moment of his own life (tau >= 0)
  const ballTarget = (tau: number, hips: Vector3, facing: number) => v3(-0.16, 0, 0.32).applyAxisAngle(Y, facing).add(v3(hips.x, 1.08, hips.z));
  let rest = v3(0, r, 0); // where the ball stops after the hit (known later)
  let flight = (s: number) => v3(0, -50, 0).addScaledVector(v3(0, 0, 0), s);
  const vy = (g * air) / 2;
  // (a performance: where the ball is in the acted hand as it leaves it, and as it comes back; known once the beats are)
  let perfToss: [Vector3, Vector3] | null = null;
  const tossFrom = () => (perfToss ? perfToss[0].clone() : ballTarget(t.toss, v3(X, 0, zS), 0).add(v3(0, 0.12, 0)));
  // lifted up to where it leaves the hand, thrown straight up, caught, let back down
  const tossBall = (tau: number) => {
    const s = clamp(tau - t.toss, 0, air);
    if (perfToss) {
      const [p0, p1] = perfToss;
      const v = p1.clone().sub(p0).addScaledVector(v3(0, -g, 0), -0.5 * air * air).divideScalar(air);
      return p0.clone().addScaledVector(v, s).add(v3(0, -0.5 * g * s * s, 0));
    }
    const lift = tau < t.toss ? 0.12 * smooth(t.toss - 0.35, t.toss, tau) - 0.12 : tau > t.caught ? -0.12 * smooth(t.caught, t.caught + 0.35, tau) : 0;
    return tossFrom().add(v3(0, vy * s - 0.5 * g * s * s + lift, 0));
  };
  const echoHead = (tau: number) => {
    const p = basePose(Math.max(0, tau - d)).hips;
    return throughGlass(v3(p.x, 1.6, p.z));
  };
  let sim: (tau: number) => Vector3 = () => rest.clone();
  let P1 = v3(X, 1.3, a + 2);
  const up = v3(0, 1, 0);
  // the look back while walking away from the glass: the upper body of the looking-over-the-shoulder clip, laid over
  // the walk as the turns each bone makes from the clip's first moment (the hips take a third of theirs; the arms
  // keep the walk's swing and add the clip's own small reactions to the turn); its long hold is cut short. (moments
  // from the glance on, clip times)
  const GLANCE: [number, number][] = [[0, 0.1], [0.9, 0.72], [1.1, 2.15], [2.05, 3.5]];
  const GLANCE_MIRROR = false; // over the other shoulder
  const glanceRest = clipHips(clips.look, GLANCE[0][1]).q;
  const glanceShare = MAJOR.map((k) => (k === "hips" ? 0.35 : /leg|foot|toe/.test(k) ? 0 : 1));
  const glanceEnd = GLANCE[GLANCE.length - 1][0];
  const glanceW = (tau: number) => smooth(0, 0.15, tau - t.glance) * (1 - smooth(glanceEnd - 0.15, glanceEnd, tau - t.glance));
  const glance = (base: Pose, tau: number) => {
    if (perf) return; // (acted)
    const g = tau - t.glance;
    const end = glanceEnd;
    if (g <= 0 || g >= end) return;
    let j = 0;
    while (j < GLANCE.length - 2 && g > GLANCE[j + 1][0]) j++;
    const [[g0, c0], [g1, c1]] = [GLANCE[j], GLANCE[j + 1]];
    const now = clipHips(clips.look, c0 + (c1 - c0) * clamp((g - g0) / (g1 - g0))).q;
    const w = glanceW(tau);
    const face = yawQ(facingOf(base.q[0]) - facingOf(glanceRest[0]));
    const faceInv = face.clone().invert();
    const offs = now.map((q, k) => {
      const o = q.clone().multiply(glanceRest[k].clone().invert());
      if (GLANCE_MIRROR) o.set(o.x, -o.y, -o.z, o.w);
      return face.clone().multiply(o).multiply(faceInv);
    });
    base.q.forEach((q, k) => {
      const share = glanceShare[k] * w;
      if (share > 0) q.premultiply(new Quaternion().slerp(offs[k], share));
    });
  };
  type Life = { pose: Pose; ball: Vector3 | null };
  const life = (tau: number, mirrorFrom?: Pose): Life => {
    let base = basePose(tau);
    if (mirrorFrom) {
      const w = smooth(0, 0.25, tau);
      base = { q: base.q.map((q, j) => mirrorFrom.q[j].clone().slerp(q, w)), hips: mirrorFrom.hips.clone().lerp(base.hips, w) };
    }
    glance(base, tau);
    const facing = facingOf(base.q[0]);
    const si = segAt(tau);
    const ws = segs[si];
    // in a walk, a foot on the floor stays where it was put down; a foot in the air goes from where it was held to
    // where the walk would have it, landing exactly there
    const planted = (["left", "right"] as const).map((side, fi) => {
      if (!ws.walk || mirrorFrom) return null;
      const ctU = walkClock(ws, tau);
      const fr = contact[fi];
      const N = fr.length;
      const fps = clips.walk.fps;
      const fl = (ctU % clips.walk.duration) * fps; // the clip's frame, not rounded
      const f = Math.round(fl);
      const down = fr[f % N];
      const run = (from: number, dir: -1 | 1, on: boolean) => {
        let n = 0;
        while (n < N && fr[(((from + dir * (n + 1)) % N) + N) % N] === on) n++;
        return n;
      };
      // the moment (of the walk) its clock reads c, at the walk's start if it is before
      const when = (c: number) => {
        let lo = ws.t0;
        let hi = tau;
        if (walkClock(ws, lo) >= c) return lo;
        for (let it = 0; it < 18; it++) {
          const mid = (lo + hi) / 2;
          if (walkClock(ws, mid) < c) lo = mid;
          else hi = mid;
        }
        return lo;
      };
      // the foot, as the pose (still partly the one before, early on) and the walk's stride had it then
      const footAt = (moment: number) => {
        const p = basePose(moment);
        model.poseDelta(p.q, p.hips);
        strideFeet(ws, moment);
        return model.at(`${side}foot`);
      };
      const fade = 1 - smooth(ws.t1 - 0.25, ws.t1, tau);
      if (down) {
        const back = run(f, -1, true);
        return { side, at: footAt(when(ctU - (fl - (f - back - 0.5)) / fps)), w: fade, offset: false };
      }
      const before = run(f, -1, false);
      const ahead = run(f, 1, false);
      const up = f - before - 0.5; // the frame it left the floor
      const ctUp = ctU - (fl - up) / fps;
      const stance = run(f - before - 1, -1, true) + 1;
      const held = footAt(when(ctUp - stance / fps));
      const free = footAt(when(ctUp));
      const left = held.sub(free).multiplyScalar(1 - smooth(0, 1, (fl - up) / (before + ahead + 1)));
      return { side, at: left, w: fade, offset: true };
    });
    const plant = () => {
      if (ws.walk && !mirrorFrom) strideFeet(ws, tau);
      planted.forEach((p) => p && model.reachFoot(p.side, p.offset ? model.at(`${p.side}foot`).add(p.at) : p.at, p.w));
    };
    const fwd = v3(Math.sin(facing), 0, Math.cos(facing));
    // the hands, before looking: the right one carries, holds, reaches, catches; the left goes to the glass
    const held = tau >= t.grab && tau < t.throw;
    const tossing = tau > t.toss - 0.35 && tau < t.caught + 0.35;
    const hands = () => {
      const reachW = smooth(t.grab - 0.7, t.grab, tau) * (1 - smooth(t.grab + 0.1, t.grab + 0.55, tau));
      if (reachW > 0) model.reachPalm("right", rest.clone().add(v3(0, r + 0.004, 0)), reachW, { dir: fwd.clone().add(v3(0, -0.9, 0)), face: v3(0, -1, 0) });
      // the arm eases into carrying as the walk gets going, and out of it after
      const walking = Math.max(0, ...segs.map((s) => (s.walk ? smooth(s.t0, s.t0 + 0.6, tau) * (1 - smooth(s.t1, s.t1 + 0.4, tau)) : 0)));
      const carryW = held ? Math.max(walking * 0.75, win(tau, t.stand - 0.2, t.toGlass0 + 0.2, 0.4), win(tau, t.toGlass1, t.leave, 0.4)) * (1 - smooth(t.turn2, t.throw0, tau)) : 0;
      if (tossing && !perf) {
        // under the ball, except while it is up, when the hand waits a little lower (a performance tosses and waits
        // as acted: the ball leaves the acted hand and comes down into it)
        const wait = win(tau, t.toss + 0.12, t.caught - 0.22, 0.12);
        const hold = tossBall(tau).sub(v3(0, r, 0)).lerp(tossFrom().sub(v3(0, r + 0.1, 0)), wait);
        model.reachPalm("right", hold, 1, { dir: fwd.clone().add(v3(0, 0.25, 0)), face: up });
      } else if (carryW > 0 && !perf) {
        // (a performance carries it as acted)
        const atGlass = win(tau, t.toGlass1 + 0.2, t.leave, 0.4);
        // (turned with the chest while he looks back)
        const chest = facingOf(base.q[MAJOR.indexOf("spine2")]);
        const carryFacing = facing + (angleTo(facing, chest) - facing) * 0.8 * glanceW(tau);
        const target = ballTarget(tau, base.hips, carryFacing).lerp(v3(X - 0.3, 1.38, a - 0.14 - r), atGlass).sub(v3(0, r, 0));
        model.reachPalm("right", target, carryW, { dir: fwd.clone().add(v3(0, 0.25 + atGlass, 0)), face: up.clone().lerp(fwd, atGlass * 0.3) });
      }
      // the free hand comes out a little for balance while the look back is at its fullest
      const g = tau - t.glance;
      const balanceW = perf ? 0 : 0.6 * smooth(0.3, 0.75, g) * (1 - smooth(1.15, 1.7, g));
      if (balanceW > 0) {
        const side = GLANCE_MIRROR ? -1 : 1; // (the hand away from the shoulder looked over)
        const leftOf = v3(fwd.z, 0, -fwd.x).multiplyScalar(side); // the side of that hand, square to where he faces
        const hand = base.hips.clone().addScaledVector(leftOf, 0.4).addScaledVector(fwd, 0.14).add(v3(0, 0.02, 0));
        model.reachPalm(side > 0 ? "left" : "right", hand, balanceW, { dir: leftOf.clone().multiplyScalar(0.8).add(v3(0, -0.55, 0)).addScaledVector(fwd, 0.25), face: v3(0, -1, 0).addScaledVector(leftOf, 0.3).addScaledVector(fwd, -0.2) });
      }
      const glassW = win(tau, t.press, t.leave + 0.1, 0.45);
      const pressSide = perf ? perfPress.side : "left";
      if (glassW > 0) model.reachPalm(pressSide, perf ? perfPress.at.clone() : v3(X + 0.19, 1.47, a - 0.004), glassW, { dir: v3(pressSide === "left" ? -0.12 : 0.12, 1, 0.04), face: v3(0, 0, 1) });
      // the fingers (a rig with them): flat and a little spread on the glass; round the ball while it is in the hand
      // (each joint bent by about a finger bone's length over the ball's radius), opened as the hand goes for it
      model.fingers(pressSide, glassW, -0.04, 0.06);
      const inHand = held ? smooth(t.grab - 0.1, t.grab + 0.25, tau) * (1 - smooth(t.throw - 0.15, t.throw, tau)) * (1 - win(tau, t.toss - 0.05, t.caught - 0.05, 0.12)) : 0;
      model.fingers("right", reachW * (1 - inHand), -0.05, 0.05);
      model.fingers("right", inHand, Math.min(0.55, 0.028 / r));
    };
    const ballNow = (): Vector3 | null => {
      if (tau < t.grab) return sim(tau);
      if (tossing && tau > t.toss && tau < t.caught) return tossBall(tau);
      if (held) {
        const p = model.palmOf("right");
        return p.centre.clone().addScaledVector(p.face, r + 0.012);
      }
      return flight(tau - t.throw);
    };
    // a first pass to know where the ball is, then look, then the hands again
    model.poseDelta(base.q, base.hips);
    plant();
    hands();
    const ball0 = ballNow();
    // (when, how much, at what, and how long the eyes take to get there)
    const looks: [number, number, () => Vector3, number?][] = [
      [t.toBall, 0.7, () => rest.clone(), 0.8],
      [t.grab + 0.3, 0.5, () => ball0 ?? rest.clone()],
      [t.toSpot + 0.15, 0.6, () => echoHead(tau), 1.1],
      [t.toss - 0.4, 0.9, () => tossBall(tau)],
      [t.caught + 0.1, 0.9, () => throughGlass(tau - d > t.toss && tau - d < t.caught ? tossBall(tau - d) : tossFrom())],
      [t.curious, 0.8, () => echoHead(tau)],
      [t.leave, 0.3, () => base.hips.clone().addScaledVector(fwd, 3).setY(1.3)],
      // (the clip turns him: no looking at anything meanwhile, the man in the glass being right behind, where a look
      // at him would flip from one shoulder to the other)
      [t.glance - 0.1, 0, () => base.hips.clone().addScaledVector(fwd, 3).setY(1.3), 0.3],
      [t.glance + 1.9, 0.3, () => base.hips.clone().addScaledVector(fwd, 3).setY(1.3), 0.5],
      [t.turn2 + 0.2, 0.8, () => P1.clone()],
      [t.throw + 0.1, 0.8, () => flight(tau - t.throw)],
      [T - 0.2, 0.8, () => P1.clone()],
      [T + 3, 0.5, () => v3(X, 1.5, a + 4)],
    ];
    // (a performance that looks back over his shoulder at the glass behind: the story's look at the man in front
    // lets go of the head for it, and takes it again after)
    if (perf && t.ack > 0) {
      looks.push([t.ack - 1.2, 0, () => echoHead(tau), 0.5], [t.ack + 1.1, 0.6, () => echoHead(tau), 0.9]);
      looks.sort((p, q) => p[0] - q[0]);
    }
    let li = -1;
    for (let i = 0; i < looks.length; i++) if (tau >= looks[i][0]) li = i;
    if (li >= 0) {
      const [s0, w1, f1] = looks[li];
      const blend = smooth(s0, s0 + (looks[li][3] ?? (tau > t.glance - 0.2 && tau < t.glance + 1.6 ? 0.7 : 0.45)), tau);
      const target = li > 0 && tau >= looks[li - 1][0] ? looks[li - 1][2]().lerp(f1(), blend) : f1();
      const w0 = li > 0 ? looks[li - 1][1] : 0;
      const w = (w0 + (w1 - w0) * blend) * (tau < t.toBall ? 0 : 1) * (perf ? PERF_LOOK : 1);
      model.poseDelta(base.q, base.hips);
      plant();
      model.lookAt(target, w, tau > t.glance - 0.2 && tau < t.glance + 1.6 ? 1.5 : 1.2);
      hands();
    }
    return { pose: { q: model.deltas(), hips: model.hipsAt() }, ball: ballNow() };
  };

  // the mirror image of a pose, left for right (z -> -z is a half turn and left for right)
  const mirrorPose = (p: Pose): Pose => {
    const half = yawQ(Math.PI);
    return { q: LR.map((c, j) => { const m = new Quaternion(p.q[c].x, -p.q[c].y, -p.q[c].z, p.q[c].w); return j < NM ? m.premultiply(half) : m; }), hips: v3(p.hips.x, p.hips.y, -p.hips.z) };
  };

  // ---- where he is hit (his reflection's back, a loop on), the throw, and where the ball lands after it hits him
  const atL = life(L);
  const hitPose = mirrorPose(atL.pose);
  // a performance: where the ball is in the acted hand as it is tossed and caught
  if (perf) {
    const s0 = segPose(segs.find((s) => s.perf)!, 0);
    perfDrift = v3(hitPose.hips.x - s0.hips.x, 0, hitPose.hips.z - s0.hips.z);
    const ps0 = segs.find((s) => s.perf)!;
    const [dL, d0] = [a - segPose(ps0, L).hips.z, a - s0.hips.z];
    console.log(`echo: performance: its start moved ${perfDrift.length().toFixed(2)} m onto the loop (faded out by ${t.toBall.toFixed(2)} s). A loop later (${L.toFixed(2)} s, ${(t.throw - L).toFixed(2)} s before the release) he is ${dL.toFixed(2)} m from the glass, so the hit belongs ${(2 * a - dL).toFixed(2)} m from it on the same line (acted at ${d0.toFixed(2)} m, ${perfDrift.x.toFixed(2)} m to the side); the ball flies ${F.toFixed(2)} s`);
    const ballIn = (tau: number) => {
      const p = basePose(tau);
      model.poseDelta(p.q, p.hips);
      const m = model.palmOf("right");
      return m.centre.clone().addScaledVector(m.face, r + 0.012);
    };
    perfToss = [ballIn(t.toss), ballIn(t.caught)];
    // (then from the pose as it is played, the looks turning the chest a little and the arm with it)
    const ballLived = (tau: number) => {
      const l = life(tau);
      model.poseDelta(l.pose.q, l.pose.hips);
      const m = model.palmOf("right");
      return m.centre.clone().addScaledVector(m.face, r + 0.012);
    };
    perfToss = [ballLived(t.toss), ballLived(t.caught)];
    console.log(`echo: performance toss ${perfToss.map((p) => p.toArray().map((x) => x.toFixed(2)))} (up ${(perfToss[0].y + (((perfToss[1].y - perfToss[0].y) / air + 0.5 * g * air) ** 2) / (2 * g) - perfToss[0].y).toFixed(2)} m)`);
  }
  model.poseDelta(hitPose.q, hitPose.hips);
  const hitFacing = facingOf(hitPose.q[0]);
  const back = v3(-Math.sin(hitFacing), 0, -Math.cos(hitFacing));
  const hitAt = model.at("spine1").lerp(model.at("spine2"), 0.6).addScaledVector(back, 0.16 + 0.85 * r);
  P1 = hitAt.clone().add(v3(0, -0.05, 2 * a));
  const rel = (() => {
    const l = life(t.throw - 1e-3);
    model.poseDelta(l.pose.q, l.pose.hips);
    const p = model.palmOf("right");
    return p.centre.clone().addScaledVector(p.face, r + 0.012);
  })();
  const target = hitAt.clone().add(v3(0, 0, 2 * a));
  const G = v3(0, -g, 0);
  const v0 = target.clone().sub(rel).addScaledVector(G, -0.5 * F * F).divideScalar(F);
  flight = (s: number) => rel.clone().addScaledVector(v0, s).addScaledVector(G, 0.5 * s * s);
  {
    const HZ = 240;
    const path: Vector3[] = [];
    let p = hitAt.clone();
    let v = v3(-0.45, 0.55, 1.4);
    let rolling = false;
    if (perf) {
      // where the right palm is at the grab: the ball has to come to rest there; the throw-off's direction and
      // speed are searched for (the bounces and the roll are the same physics)
      const gp = basePose(t.grab);
      model.poseDelta(gp.q, gp.hips);
      const want = model.palmOf("right").centre.setY(r);
      const restOf = (v0: Vector3) => {
        let q = hitAt.clone();
        let u = v0.clone();
        let roll = false;
        for (let i = 0; i <= (t.grab + 1) * HZ; i++) {
          if (!roll) {
            u.addScaledVector(G, 1 / HZ);
            q.addScaledVector(u, 1 / HZ);
            if (q.y < r) {
              q.y = r;
              if (Math.abs(u.y) < 0.5) {
                roll = true;
                u.y = 0;
              } else u = v3(u.x * 0.75, -u.y * 0.4, u.z * 0.75);
            }
          } else {
            const spd = Math.hypot(u.x, u.z);
            const ns = Math.max(0, spd - 1.8 / HZ);
            if (spd > 0) u.multiplyScalar(ns / spd);
            q.addScaledVector(u, 1 / HZ);
          }
          if (i / HZ >= t.grab) break;
        }
        return q;
      };
      for (let it = 0; it < 24; it++) {
        const got = restOf(v);
        const a0 = Math.atan2(got.x - hitAt.x, got.z - hitAt.z);
        const a1 = Math.atan2(want.x - hitAt.x, want.z - hitAt.z);
        const d0 = Math.hypot(got.x - hitAt.x, got.z - hitAt.z);
        const d1 = Math.hypot(want.x - hitAt.x, want.z - hitAt.z);
        const hz = v3(v.x, 0, v.z).applyAxisAngle(Y, a1 - a0).multiplyScalar(clamp(Math.sqrt(d1 / Math.max(d0, 1e-3)), 0.7, 1.4));
        v = v3(hz.x, v.y, hz.z);
      }
      console.log(`echo: performance ball: rests ${restOf(v).distanceTo(want).toFixed(3)} m from the hand at the grab`);
    }
    for (let i = 0; i <= (t.grab + 1) * HZ; i++) {
      path.push(p.clone());
      if (!rolling) {
        v.addScaledVector(G, 1 / HZ);
        p.addScaledVector(v, 1 / HZ);
        if (p.y < r) {
          p.y = r;
          if (Math.abs(v.y) < 0.5) {
            rolling = true;
            v.y = 0;
          } else v = v3(v.x * 0.75, -v.y * 0.4, v.z * 0.75);
        }
      } else {
        const sp = Math.hypot(v.x, v.z);
        const ns = Math.max(0, sp - 1.8 / HZ);
        if (sp > 0) v.multiplyScalar(ns / sp);
        p.addScaledVector(v, 1 / HZ);
      }
    }
    sim = (tau: number) => path[Math.min(path.length - 1, Math.max(0, Math.round(tau * HZ)))].clone();
    rest = sim(t.grab);
  }

  // ---- the first beats, now that the place of the hit and of the ball are known
  if (!perf) {
    const hipsHit = v3(hitPose.hips.x, 0, hitPose.hips.z);
    const tweak = -0.55; // the clip throws him off to his left; turn it toward where the ball pushes
    seg({ t0: 0, t1: t.look, clip: clips.hit, c0: 0, c1: 1.0, at: hipsHit, yaw0: turnFor(clips.hit, 0, hitFacing) + tweak, yaw1: turnFor(clips.hit, 0, hitFacing) + tweak });
    const hit = endOf(segs[segs.length - 1]);
    const lookSeg = { t0: t.look, t1: t.toBall, clip: clips.look, c0: 0.1, c1: 1.5, at: hit.at, yaw0: turnFor(clips.look, 0.1, hit.facing), yaw1: turnFor(clips.look, 0.1, hit.facing), blend: 0.5 };
    seg(lookSeg);
    const looked = endOf(segs[segs.length - 1]);
    // stand so that the picking-up clip's hand comes down over the ball
    const g0 = clipHips(clips.pick, GRAB);
    model.poseDelta(g0.q, v3(0, g0.h.y, 0));
    const hand0 = model.palmOf("right").centre;
    const start0 = clipHips(clips.pick, pick.c0).h;
    let yawP = Math.atan2(rest.x - looked.at.x, rest.z - looked.at.z);
    let stand0 = rest.clone();
    for (let i = 0; i < 3; i++) {
      const turnP = turnFor(clips.pick, pick.c0, yawP);
      const reachOff = v3(hand0.x - start0.x, 0, hand0.z - start0.z).applyAxisAngle(Y, turnP);
      stand0 = v3(rest.x - reachOff.x, 0, rest.z - reachOff.z);
      if (stand0.distanceTo(looked.at) > 0.2) yawP = Math.atan2(stand0.x - looked.at.x, stand0.z - looked.at.z);
    }
    // steps no longer than the clip's (a little over is fine), at least two, and time to get going and to stop
    const toBallSteps = Math.max(2, Math.ceil(stand0.distanceTo(looked.at) / (stride / 2) - 0.15));
    t.toBall = Math.max(t.look + 0.8, t.pick - (toBallSteps * HALF + RAMP));
    const last = segs[segs.length - 1];
    last.t1 = t.toBall;
    last.c1 = Math.min(clips.look.duration, last.c0 + (t.toBall - t.look) * 0.9);
    seg({ t0: t.toBall, t1: t.pick, clip: clips.walk, c0: 0, c1: 0, at: looked.at, walk: { from: looked.at, to: stand0, yawFrom: looked.facing, easeIn: RAMP, easeOut: RAMP }, steps: toBallSteps, blend: 0.45 });
    const u1 = pick.down / pickDur;
    const u2 = (pick.down + pick.up) / pickDur;
    seg({ t0: t.pick, t1: t.toSpot, clip: clips.pick, c0: pick.c0, c1: pick.c1, at: stand0, yaw0: turnFor(clips.pick, pick.c0, yawP), yaw1: turnFor(clips.pick, pick.c0, yawP), roam: 0.6, warp: [[0, pick.c0], [u1, GRAB], [u2, 4.6], [1, pick.c1]] });
    const picked = endOf(segs[segs.length - 1]);
    const spotSteps = Math.max(2, Math.round((SPOT_WALK - RAMP) / HALF));
    seg({ t0: t.toSpot, t1: t.stand, clip: clips.walk, c0: 0, c1: 0, at: picked.at, walk: { from: picked.at, to: spot, yawFrom: picked.facing, easeIn: RAMP, easeOut: RAMP }, steps: spotSteps, blend: 0.5 });
    console.log(`echo: walks: to the ball ${stand0.distanceTo(looked.at).toFixed(2)} m in ${toBallSteps}, to the spot ${picked.at.distanceTo(spot).toFixed(2)} m in ${spotSteps} (clip step ${(stride / 2).toFixed(2)} m)`);
    segs.sort((p, q) => p.t0 - q.t0);
  }

  // ---- the room at time W (any): the pose (to be mirrored or not) and the balls
  const inside = (p: Vector3) => Math.abs(p.z) <= a + r;
  const cache = new Map<number, Life>();
  const lived = (tau: number): Life => {
    const key = Math.round(tau * 1e4);
    let l = cache.get(key);
    if (!l) {
      l = tau < 0.25 ? life(tau, mirrorPose(lived(L + tau).pose)) : life(tau);
      if (cache.size > 30000) cache.clear();
      cache.set(key, l);
    }
    return l;
  };
  const scene = (W: number): { pose: Pose; mirrored: boolean; balls: Ball[] } => {
    if (W >= 0) {
      const l = lived(W);
      const balls: Ball[] = [];
      if (l.ball && inside(l.ball)) balls.push({ p: l.ball.toArray() as V, r, glow: 1 });
      if (W < 0.2) {
        // the ball he was holding was a reflection's: it goes out
        const u = W / 0.2;
        const was = lived(L + W).ball;
        if (was) balls.push({ p: [was.x, was.y, -was.z], r: r * Math.sqrt(1 - u), glow: 1 + 5 * (1 - u) });
      }
      return { pose: l.pose, mirrored: false, balls };
    }
    const later = scene(W + T - d);
    const balls = later.balls.map((b) => ({ ...b, p: [b.p[0], b.p[1], -b.p[2]] as V }));
    if (W + T >= t.throw) {
      const p = flight(W + T - t.throw).sub(v3(0, 0, 2 * a));
      if (inside(p)) balls.push({ p: p.toArray() as V, r, glow: 1 });
    }
    return { pose: later.pose, mirrored: !later.mirrored, balls };
  };

  const crossing = { t: t.throw + (a - rel.z) / v0.z, at: [0, 0, 0] as V };
  crossing.at = flight(crossing.t - t.throw).toArray() as V;
  const glassEvents = () => {
    type E = { wall: 0 | 4; t: number; x: number; y: number; hold: number; kind: number };
    const base: E[] = [
      { wall: 0, t: t.press, x: perf ? perfPress.at.x : X + 0.19, y: perf ? perfPress.at.y : 1.47, hold: t.leave - t.press, kind: 1 },
      { wall: 0, t: crossing.t, x: crossing.at[0], y: crossing.at[1], hold: 0, kind: 2 },
      { wall: 4, t: crossing.t - T, x: crossing.at[0], y: crossing.at[1], hold: 0, kind: 2 },
    ];
    const all = [...base];
    let wave = base;
    for (let level = 0; level < 3; level++) {
      wave = wave.filter((e) => e.t < L).map((e) => ({ ...e, wall: (4 - e.wall) as 0 | 4, t: e.t - (T - d) }));
      all.push(...wave);
    }
    const out: E[] = [];
    for (const e of all) {
      const ft = e.wall === 0 ? e.t : e.t + T;
      if (!out.some((q) => Math.abs(q.t - ft) < 1e-3 && q.kind === e.kind)) out.push({ ...e, t: ft });
    }
    // (a print still misting away as the loop comes round: the same one a loop earlier, so it goes on fading)
    for (const e of out.filter((e) => e.kind === 1 && e.t > 0)) if (!out.some((q) => Math.abs(q.t - (e.t - T)) < 1e-3 && q.kind === 1)) out.push({ ...e, t: e.t - T });
    return out.sort((p, q) => Math.abs(p.t - T / 2) - Math.abs(q.t - T / 2));
  };
  const P = 2 * (T - d);
  return {

    T, L, P, W0: -2 * P, W1: 3 * T, flight: F, crossing, glassEvents, scene,
    times: { ...t, echoToss: t.echoToss, glance: t.glance },
    hit: hitAt.toArray() as V,
    rest: rest.toArray() as V,
    segments: segs.length,
    spot: perf ? perfSpot : undefined, // (a performance: how far from the glass he stands)
  };
};
