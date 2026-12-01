import { Group, type Object3D, PointLight, Vector3 } from "three/webgpu";
import { P, PERIOD, TAU, lavaS, point, sigma } from "./helix";
import { LAMPS, LAMP_RANGE, uLampGain } from "./shared";

// The light the lava throws.
//
// A lamp rides the crest of the wave and casts real shadows, so as the front
// comes round, every palm, wall and boulder near it throws a long shadow that
// swings away from the lava, across the bank and up the underside of the
// turn above.
//
// It is a pure red light. Nothing here is ever tinted by a light's colour
// (see shared.ts): red is simply the channel lava light travels in, which
// keeps it apart from daylight all the way to the pixel pass, where it is
// what moves a surface onto the ember ramp.

/** Radians behind the front: over the crest of the surge, not its lip. */
const BEHIND = 0.3;
/** Height above the stream bed, on the scale-1 turn. Low: long shadows. */
const HEIGHT = 1.2;
/** How far the light carries, on the scale-1 turn. */
const REACH = 9;
/**
 * How much further than that three is told the light carries. It needs a
 * range (or the lamps a whole period away would shine in here unshadowed),
 * but it can only be given one per frame; the exact reach is applied by the
 * materials instead (shared.ts, `lampCast`).
 */
const SLACK = 1.3;
/** Light value it adds to a surface facing it one unit away. */
const POWER = 1.5;
/** Texels across each face of a lamp's shadow cube. */
const SHADOW_SIZE = 512;

/**
 * One lamp per wave that can be near the frame: the one the camera follows,
 * and the ones a period above and below it. The returned group lives in the
 * spiral's own space.
 */
export function createLamps() {
  const group = new Group();
  const lamps = LAMPS.map((_, i) => {
    const copy = i - 1;
    // Brightness falls as 1/distance, which a turn of the spiral that is `g`
    // times bigger matches exactly with `g` times the power.
    const light = new PointLight(0xff0000, 0, 1, 1);
    light.castShadow = true;
    light.shadow.mapSize.set(SHADOW_SIZE, SHADOW_SIZE);
    light.shadow.bias = -0.004;
    light.shadow.radius = 1.5;
    group.add(light);
    return { light, copy, turn: 1 };
  });
  const at = new Vector3();

  return {
    group,
    /**
     * Once per frame. `wave` = angle of the lava front (unwrapped), `phase` =
     * loop phase 0..1, `scale` = the scale the spiral will be drawn at (when
     * a frame draws it twice, either one).
     */
    place(wave: number, phase: number, scale: number) {
      // fire does not burn evenly: a slow swell and a quick shiver, both in
      // whole cycles per loop
      const flicker =
        1 +
        0.1 * Math.sin(phase * 37 * TAU) +
        0.07 * Math.sin(phase * 89 * TAU + 1.3);
      lamps.forEach((lamp, i) => {
        const t = wave - BEHIND + lamp.copy * PERIOD;
        point(t, lavaS(t) * 0.6, P.lavaY + HEIGHT, lamp.light.position);
        lamp.turn = sigma(t);
        // (three's Lambert divides by pi)
        lamp.light.intensity = Math.PI * POWER * flicker * lamp.turn;
        lamp.light.distance = REACH * SLACK * lamp.turn * scale;
        LAMP_RANGE[i].x = lamp.light.distance;
      });
    },
    /**
     * Size the lamps for the scale the spiral is about to be drawn at.
     * A light's reach is not scaled by the group it sits in, so this has to
     * be called whenever the spiral's scale changes, before drawing, once
     * the spiral's matrices are up to date.
     */
    fit(spiral: Object3D) {
      const scale = spiral.scale.x;
      uLampGain.value = scale;
      lamps.forEach(({ light, turn }, i) => {
        const size = turn * scale;
        light.getWorldPosition(at);
        LAMPS[i].set(at.x, at.y, at.z, REACH * size);
        const cam = light.shadow.camera;
        cam.near = 0.05 * size;
        cam.far = REACH * SLACK * 1.1 * size;
        cam.updateProjectionMatrix();
      });
    },
  };
}
