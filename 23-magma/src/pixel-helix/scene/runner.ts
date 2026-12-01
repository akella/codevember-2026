import { dot, float, select, texture, uv, vec3 } from "three/tsl";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneRigged } from "three/examples/jsm/utils/SkeletonUtils.js";
import {
  AnimationMixer,
  Box3,
  DoubleSide,
  Group,
  LoopRepeat,
  Matrix4,
  MeshLambertNodeMaterial,
  NearestFilter,
  type Object3D,
  type SkinnedMesh,
  type Texture,
  Vector3,
} from "three/webgpu";
import foxUrl from "../fox.glb?url";
import { RAMP } from "../pixel/ramps";
import {
  FALL_TS,
  LOOP,
  P,
  PERIOD,
  lerp,
  point,
  sigma,
  wallHeight,
  wrap,
} from "./helix";
import { surfaceOutput } from "./shared";

// The fox. It runs along the top of the outer wall, just ahead of the lava,
// and leaps each notch where a fall pours through.
//
// The model and its animation are "Low poly fox by PixelMannen (Animated)" by
// tomkranis, CC-BY-4.0:
// https://sketchfab.com/3d-models/low-poly-fox-by-pixelmannen-animated-371dea88d7e04a76af5763f2a36866bc
//
// It is drawn with the scene's own material: it writes the same (ramp, light)
// data as everything else, so it is lit by the same lights, sits in the same
// shadows, and gets the same swatches, dither and ink. Its texture is three
// flat colours, and it keeps them, as palette ramps: the orange coat (whose
// ramp is built around the model's own orange), the white bib, belly and
// tail tip, and the brown socks.

/** Nose to tail tip, in world units on the scale-1 turn. */
const SIZE = 1.5;
/** How far ahead of the lava's front it keeps, in radians along the spiral. */
const LEAD = 0.62;
/**
 * Strides per second. The lava is slow, so this is a lope, not a sprint: at
 * this rate one stride covers about as much wall as a fox this size would,
 * and its feet do not slide. 1 also makes a stride exactly twelve animation
 * ticks, so the run is a clean twelve-frame cycle, like a sprite's.
 */
const STRIDE = 1;
/**
 * The model comes with one long take: looking around, a walk, then a run.
 * The run is this stretch of it, in seconds; it repeats exactly.
 */
const RUN = { from: 10.96875, length: 41 / 32 };
/** Strides per radian of wall: its stride follows the ground it covers. */
const STRIDES_PER_RADIAN = Math.round(STRIDE * LOOP.seconds) / PERIOD;

/**
 * The leap over a notch.
 *
 * A jump only looks like one if it is over quickly: an arc that high lasts
 * about half a second, however wide the gap. So the fox does not keep its
 * steady pace through a notch. It gives a little ground on the way in, covers
 * the gap at a bound, and makes the ground back up on the way out; averaged
 * over the whole stretch it has kept its place ahead of the lava.
 *
 * Nor is it posed for the jump: it runs into it. The run already holds a
 * leap (hind legs drive, all four leave the ground with the body at full
 * stretch, the front paws come down first), so its strides are shortened or
 * lengthened on the approach until the drive off the hind legs falls exactly
 * on the lip, the stretch is drawn out over the gap, and it lands running.
 */
const LEAP = {
  /** Radians of wall it clears: the notch, lip to lip. */
  span: 0.36,
  /** ...in the time its steady pace would cover this many (about 0.6 s). */
  air: 0.235,
  /** Radians either side of the notch over which it adjusts for the jump. */
  reach: 0.75,
  /** How high the arc rises, on the scale-1 turn. */
  height: 0.48,
  /** How much of the arc's slope its body takes on (1 = points along it). */
  pitch: 0.35,
  /** The moments of a stride (0..1) when the hind feet leave the ground... */
  pushOff: 0.33,
  /** ...and when the front paws meet it again. */
  touchDown: 0.55,
};

const frac = (x: number) => x - Math.floor(x);
/** `x` moved by a whole number, to within half of zero. */
const nearZero = (x: number) => x - Math.round(x);
const ease = (k: number) => k * k * (3 - 2 * k);

/**
 * Where the fox is when its steady pace would have it at angle `at`: the
 * angle it has actually reached, how high its feet are (`h`; `lean` is the
 * height its heading follows), and where it is in its stride.
 */
function running(at: number) {
  const s = P.hw - P.wallT / 2;
  let x = Infinity; // how far past the nearest notch, at a steady pace
  for (const f of FALL_TS) {
    const d = wrap(at - f);
    if (Math.abs(d) < Math.abs(x)) x = d;
  }
  const notch = at - x;
  const a = LEAP.air / 2;
  const b = LEAP.span / 2;
  const onWall = (t: number) => ({
    t,
    s,
    h: wallHeight(t) + 0.01,
    lean: wallHeight(t) + 0.01,
    stride: frac(STRIDES_PER_RADIAN * t),
  });
  if (Math.abs(x) >= LEAP.reach) return onWall(at);

  if (Math.abs(x) <= a) {
    // in the air: from one lip to the other, on a parabola
    const u = (x + a) / (2 * a);
    const level = lerp(wallHeight(notch - b), wallHeight(notch + b), u) + 0.01;
    const arc = LEAP.height * 4 * u * (1 - u);
    return {
      t: notch + (u * 2 - 1) * b,
      s,
      h: level + arc,
      // A leaping animal does not point along its path like an arrow: it
      // tips up a little off the lip and down a little into the landing.
      // This is the height its heading is taken from, a flattened arc.
      lean: level + arc * LEAP.pitch,
      stride: lerp(LEAP.pushOff, LEAP.touchDown, u),
    };
  }

  // on the wall, either side of the leap: a little slower than its steady
  // pace, with its stride shifted to meet the leap. `near` runs from 0 at
  // the edge of the stretch to 1 at the lip.
  const side = Math.sign(x);
  const near = 1 - (Math.abs(x) - a) / (LEAP.reach - a);
  const there = onWall(notch + side * lerp(LEAP.reach, b, near));
  const lip = STRIDES_PER_RADIAN * (notch + side * b);
  const wanted = side < 0 ? LEAP.pushOff : LEAP.touchDown;
  there.stride = frac(there.stride + nearZero(wanted - lip) * ease(near));
  return there;
}

/** The scene's material, with the model's markings read off its texture. */
function furMaterial(markings: Texture) {
  // flat areas of colour: read them as they are, with no blending at the seams
  markings.minFilter = markings.magFilter = NearestFilter;
  markings.generateMipmaps = false;
  markings.needsUpdate = true;
  const paint = texture(markings, uv()).rgb;
  const value = dot(paint, vec3(0.2126, 0.7152, 0.0722));
  const material = new MeshLambertNodeMaterial({ side: DoubleSide });
  material.fog = false;
  const white = value.greaterThan(0.7);
  const dark = value.lessThan(0.1); // socks, ears, nose
  material.outputNode = surfaceOutput({
    ramp: select(white, float(RAMP.fur), float(RAMP.fox)),
    // the brown is the coat's own ramp, two swatches down
    shift: select(dark, float(-2), float(0)),
    floorLight: 0.2,
  });
  return material;
}

/**
 * One fox: the rigged model, stood on y = 0, facing +x, one unit long, with
 * a way to pose it: `stride` is the phase of the run, 0..1.
 */
function buildFox(source: Object3D, clipSource: any, placement: Matrix4) {
  const model = cloneRigged(source);
  const fox = new Group();
  const stand = new Group();
  stand.applyMatrix4(placement);
  stand.add(model);
  fox.add(stand);

  const mixer = new AnimationMixer(model);
  const run = mixer.clipAction(clipSource);
  run.setLoop(LoopRepeat, Infinity);
  run.play();

  const skeletons: SkinnedMesh["skeleton"][] = [];
  model.traverse((o) => {
    const mesh = o as SkinnedMesh;
    if (mesh.isSkinnedMesh) skeletons.push(mesh.skeleton);
  });

  const pose = (stride: number) => {
    run.time = RUN.from + stride * RUN.length;
    mixer.update(0); // apply the pose as set; time is ours, not the mixer's
  };
  return { fox, pose, skeletons };
}

/**
 * The foxes (one per copy of the period; only the one near the camera's turn
 * is ever in frame). The returned group lives in the spiral's own space, so
 * it takes the spiral's zoom with everything else.
 */
export async function createRunner() {
  const gltf = await new GLTFLoader().loadAsync(foxUrl);
  const source = gltf.scene;
  const take = gltf.animations[0];

  let skinned: SkinnedMesh | undefined;
  source.traverse((o) => {
    const mesh = o as SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    skinned = mesh;
    mesh.material = furMaterial((mesh.material as any).map);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false; // its bounds do not follow the skeleton
  });
  if (!skinned) throw new Error("the fox model has no skinned mesh");

  // Measure the model as it stands, to place it: which way it faces (from
  // its head and tail bones), how long it is, and where the ground is.
  source.updateMatrixWorld(true);
  const bone = (name: string) =>
    skinned!.skeleton.bones
      .find((b) => b.name.includes(name))!
      .getWorldPosition(new Vector3());
  const facing = bone("Head").sub(bone("Tail01")).setY(0).normalize();
  // (the mesh as modelled, which is how it stands before any animation)
  skinned.geometry.computeBoundingBox();
  const box = new Box3()
    .copy(skinned.geometry.boundingBox!)
    .applyMatrix4(skinned.matrixWorld);
  const size = box.getSize(new Vector3());
  const middle = box.getCenter(new Vector3());
  const length = Math.abs(facing.x) > Math.abs(facing.z) ? size.x : size.z;
  // turn `facing` onto +x, put the middle of the body over the origin
  const placement = new Matrix4()
    .makeScale(1 / length, 1 / length, 1 / length)
    .multiply(new Matrix4().makeRotationY(Math.atan2(facing.z, facing.x)))
    .multiply(new Matrix4().makeTranslation(-middle.x, 0, -middle.z));

  const group = new Group();
  const foxes = [-1, 0, 1].map((copy) => {
    const built = buildFox(source, take, placement);
    group.add(built.fox);
    return { ...built, copy };
  });

  const here = new Vector3();
  const ahead = new Vector3();
  const side = new Vector3();
  const up = new Vector3();
  const basis = new Matrix4();
  const UP = new Vector3(0, 1, 0);

  return {
    group,
    /**
     * Call before every draw, once the spiral's matrices are up to date.
     * A skeleton's bones are stored where they are in the *world*, and three
     * works that out once per frame; around a re-pose one frame draws the
     * spiral twice, at two scales (see index.ts), and the second draw would
     * get the fox where the first one had it.
     */
    fit() {
      for (const { skeletons } of foxes) for (const s of skeletons) s.update();
    },
    /** `wave` = angle of the lava front (unwrapped), `phase` = loop phase 0..1. */
    update(wave: number, phase: number) {
      // it eases off and gets a fright again a few times a loop
      const lead = LEAD + 0.12 * Math.sin(phase * 5 * Math.PI * 2);
      for (const { fox, pose, copy } of foxes) {
        const at = wave + lead + copy * PERIOD;
        const now = running(at);
        point(now.t, now.s, now.h, here);
        const soon = running(at + 0.03);
        // its heading: towards where it will be, by `lean` and not by `h`
        point(soon.t, soon.s, soon.lean + now.h - now.lean, ahead);

        // face along the path, including the slope of the ramp and the arc
        // of a leap
        ahead.sub(here).normalize();
        side.crossVectors(ahead, UP).normalize();
        up.crossVectors(side, ahead);
        basis.makeBasis(ahead, up, side);
        fox.quaternion.setFromRotationMatrix(basis);
        fox.position.copy(here);
        fox.scale.setScalar(SIZE * sigma(now.t));

        pose(now.stride);
      }
    },
  };
}
