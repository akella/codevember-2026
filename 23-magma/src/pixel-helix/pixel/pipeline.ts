import {
  Fn,
  abs,
  clamp,
  dot,
  float,
  floor,
  fract,
  hash,
  max,
  min,
  mix,
  mod,
  orthographicDepthToViewZ,
  perspectiveDepthToViewZ,
  sRGBTransferEOTF,
  select,
  step,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  DepthTexture,
  FloatType,
  HalfFloatType,
  LinearFilter,
  MeshBasicNodeMaterial,
  NearestFilter,
  type OrthographicCamera,
  type PerspectiveCamera,
  QuadMesh,
  RenderTarget,
  type Scene,
  UnsignedByteType,
  Vector2,
  Vector3,
  type WebGPURenderer,
} from "three/webgpu";
import { EMISSIVE, bayer4 } from "../scene/shared";
import { uBandDither, uDotSpacing, uSupersample } from "./fractal-dither";
import { RAMP, RAMP_COUNT, STEPS, createRampTexture } from "./ramps";

/** "Nothing drawn here", in the voted buffer's material channel. */
const EMPTY = 200;

/**
 * Pixel-art presentation, after ink-studio's per-pixel mode.
 *
 *   1. The scene renders into a small target, SS times the art resolution.
 *      Materials write (ramp id, light, lava light, fog) rather than colour.
 *   2. Vote: every art pixel looks at its SS*SS samples and settles on one
 *      material and one light value.
 *   3. Resolve: that becomes a swatch of the material's ramp.
 *   4. Present: the finished art is shown at an integer scale, so every art
 *      pixel is square, and may be nudged by a fraction of a pixel (see
 *      `render`).
 *
 * Every art pixel is an exact palette swatch. Gradients, warm light and fog
 * are all expressed as ordered dither *between* swatches, never as blended
 * colour.
 */
export function createPixelPipeline(
  renderer: WebGPURenderer,
  {
    rows = 240,
    /** Samples per art pixel, per axis: each pixel is a vote of n*n samples. */
    samples: SS = 3,
    /** Which kind of camera will render, so depth is read back correctly. */
    orthographic = false,
  } = {},
) {
  // -- 1. what the scene renders into
  const fine = new RenderTarget(4, 4, {
    type: HalfFloatType,
    depthBuffer: true,
    samples: 0,
    generateMipmaps: false,
  });
  fine.texture.minFilter = fine.texture.magFilter = NearestFilter;
  fine.depthTexture = new DepthTexture(4, 4);

  // -- 2. one texel per art pixel: (material + fog, light, lava light, depth)
  const voted = new RenderTarget(4, 4, {
    type: FloatType,
    depthBuffer: false,
    samples: 0,
    generateMipmaps: false,
  });
  voted.texture.minFilter = voted.texture.magFilter = NearestFilter;

  // -- 3. the finished art: palette colour (sRGB) + "is there anything here"
  // Two of them: around a re-pose the outgoing and incoming pictures are both
  // on screen for a moment, cross-fading.
  const arts = [0, 1].map(() => {
    const art = new RenderTarget(4, 4, {
      type: UnsignedByteType,
      depthBuffer: false,
      samples: 0,
      generateMipmaps: false,
    });
    art.texture.minFilter = art.texture.magFilter = LinearFilter;
    return art;
  });

  const depthToViewZ = orthographic
    ? orthographicDepthToViewZ
    : perspectiveDepthToViewZ;

  const ramps = createRampTexture();
  const grid = uniform(new Vector2(4, 4)); // art pixels across the canvas
  const artSize = uniform(new Vector2(4, 4)); // texels in `voted` and `art`
  const devicePerArt = uniform(1);
  /**
   * Art pixels rendered beyond each screen edge. While a pose is held the
   * picture shrinks on screen, which uncovers its edges: this is the spare.
   */
  let margin = 3;
  const uMargin = uniform(margin);
  /** Presentation zoom of each picture, their mix, and the screen point
   *  (in art pixels) the zoom pivots on. */
  const zooms = [uniform(1), uniform(1)];
  const blend = uniform(0);
  const pivot = uniform(new Vector2(0, 0));
  const near = uniform(0.5);
  const far = uniform(900);
  /** Screen-space direction towards the key light (+y is up the screen). */
  const litDir = uniform(new Vector2(0.6, 0.8));

  uSupersample.value = SS;

  const look = {
    /** Width of the dithered zone between two ramp steps, in steps (0..1). */
    bandDither: uBandDither,
    /**
     * 1 = surfaces that supply their own dither threshold use it (dots that
     * travel with the surface); 0 = everything uses the screen-space pattern.
     */
    surfaceDither: uniform(1),
    /** Spacing of surface dither dots, in art pixels. */
    dotSpacing: uDotSpacing,
    /** Debug: 1 paints the surface's dither decision as grey (white = up). */
    showThreshold: uniform(0),
    /** Swatches a shadow-side silhouette steps down its own ramp. */
    rimDark: uniform(2),
    /** Swatches a light-side silhouette steps up. */
    rimLight: uniform(1),
    /** Depth gap that counts as a silhouette, as a fraction of distance. */
    rimGap: uniform(0.035),
  };
  /** Depth step that separates "the thing in front" from what is behind it. */
  const gapAt = (z: any) => z.mul(look.rimGap).add(0.12);

  // ---- 2. the vote ----------------------------------------------------------
  //
  // One sample per art pixel is a coin toss for anything thinner than a pixel:
  // a mortar line or a vine is either under the sample or it is not, and the
  // slightest camera move flips it. That was the flicker. So each art pixel
  // polls SS*SS samples instead:
  //
  //   - material: whichever ramp most samples agree on. Ids cannot be
  //     averaged, so this is a vote, not a blend.
  //   - light: the mean over the winning samples. A half-pixel mortar line
  //     now darkens its pixel a little instead of blinking on and off.
  //   - thin things: if the nearest surface covers at least a third of the
  //     pixel, only it gets to vote. A vine is then always exactly one pixel
  //     wide, and steps cleanly from pixel to pixel as it moves.
  const voteMaterial = new MeshBasicNodeMaterial();
  voteMaterial.outputNode = Fn(() => {
    const cell = floor(uv().mul(artSize));
    const fineSize = artSize.mul(SS);

    const taps: { key: any; g: any; z: any }[] = [];
    // (a surface's own dither threshold travels in the fraction of g.r)
    for (let j = 0; j < SS; j++)
      for (let i = 0; i < SS; i++) {
        const st = cell
          .mul(SS)
          .add(vec2(i + 0.5, j + 0.5))
          .div(fineSize);
        const g = texture(fine.texture, st).toVar();
        const z = depthToViewZ(texture(fine.depthTexture!, st).r, near, far)
          .negate()
          .toVar();
        // alpha 0 is the clear value: nothing was drawn
        const key = select(
          g.a.lessThan(0.001),
          float(EMPTY),
          floor(g.r),
        ).toVar();
        taps.push({ key, g, z });
      }

    // who is in front
    let zNear: any = taps[0].z;
    for (const t of taps) zNear = min(zNear, t.z);
    zNear = zNear.toVar();
    const front = taps.map((t) => step(t.z, zNear.add(gapAt(zNear))).toVar());
    let frontCount: any = float(0);
    for (const f of front) frontCount = frontCount.add(f);
    // a third of the pixel is enough for the front surface to claim it
    const frontOnly = step((SS * SS) / 3 - 0.5, frontCount).toVar();
    const voter = front.map((f) => mix(float(1), f, frontOnly).toVar());

    // the vote: most common material among the voters
    const same = (a: any, b: any) => step(abs(a.sub(b)), 0.5);
    let bestKey: any = float(EMPTY);
    let bestScore: any = float(0);
    taps.forEach((t, k) => {
      let score: any = float(0);
      taps.forEach((o, j) => {
        score = score.add(voter[j].mul(same(o.key, t.key)));
      });
      score = score.mul(voter[k]);
      const better = step(bestScore.add(0.5), score);
      bestKey = mix(bestKey, t.key, better);
      bestScore = max(bestScore, score);
    });
    bestKey = bestKey.toVar();

    // everything else is averaged over the samples that won
    let sum: any = vec4(0);
    let weight: any = float(0);
    // Surfaces that brought their own dither threshold are dithered here,
    // one sample at a time, and the pixel then takes the band most of its
    // samples landed on. Averaging the thresholds instead would blur the
    // dots into a flat 0.5; this way each dot is rasterised like any other
    // shape: a pixel belongs to it when more than half the pixel does.
    const width = max(look.bandDither, 0.05);
    let bandSum: any = float(0);
    let ownWeight: any = float(0);
    taps.forEach((t, k) => {
      const w = voter[k].mul(same(t.key, bestKey));
      sum = sum.add(vec4(t.g.g, t.g.b, t.g.a, t.z).mul(w));
      weight = weight.add(w);

      const carried = fract(t.g.r);
      const has = step(0.03, carried).mul(w);
      const threshold = clamp(carried.sub(0.0625).div(0.875), 0, 1);
      const band = floor(
        t.g.g.add(t.g.b).mul(STEPS).add(threshold.sub(0.5).mul(width)),
      );
      bandSum = bandSum.add(band.mul(has));
      ownWeight = ownWeight.add(has);
    });
    const mean = sum.div(max(weight, 1));

    // The resolve still works from the averaged light, so hand it the one
    // threshold that makes that average land on the chosen band's middle.
    const chosen = floor(bandSum.div(max(ownWeight, 1)).add(0.5));
    const average = mean.x.add(mean.y).mul(STEPS);
    const steer = chosen.add(0.5).sub(average).div(width).add(0.5);
    // six bits: 0 = no threshold supplied, 1..63 spans -1..2
    const steerBits = clamp(
      floor(steer.add(1).div(3).mul(62).add(0.5)).add(1),
      1,
      63,
    ).mul(step(0.5, ownWeight));

    // Material id in the integer part; fog and that threshold share the
    // fraction, six bits each.
    const drawn = step(bestKey, EMPTY - 1);
    const packed = floor(mean.z.mul(63).add(0.5))
      .mul(64)
      .add(steerBits)
      .add(0.5)
      .div(4096);
    return vec4(bestKey.add(packed.mul(drawn)), mean.x, mean.y, mean.w);
  })();
  const voteQuad = new QuadMesh(voteMaterial);

  // ---- 3. the resolve -----------------------------------------------------

  const swatch = (ramp: any, band: any) =>
    texture(
      ramps,
      vec2(
        clamp(band, 0, STEPS - 1)
          .add(0.5)
          .div(STEPS),
        ramp.add(0.5).div(RAMP_COUNT),
      ),
    ).rgb;

  const resolveMaterial = new MeshBasicNodeMaterial();
  resolveMaterial.outputNode = Fn(() => {
    const cell = floor(uv().mul(artSize));
    const st = cell.add(0.5).div(artSize);
    const g = texture(voted.texture, st).toVar();

    // three independent thresholds, so the three dithers do not line up
    const dBand = bayer4(cell);
    const dWarm = bayer4(cell.add(vec2(2, 1)));
    const dFog = bayer4(cell.add(vec2(1, 3)));

    // -- what the vote settled on
    const drawn = step(g.r, EMPTY - 1);
    const key = floor(g.r);
    const packed = floor(fract(g.r).mul(4096));
    const fogKeep = floor(packed.div(64)).div(63);
    // the surface's own dither threshold, if it supplied one (0 = it did not)
    const ownBits = mod(packed, 64);
    const own = ownBits.sub(1).div(62).mul(3).sub(1);
    const useOwn = step(0.5, ownBits).mul(look.surfaceDither);
    const emissive = step(EMISSIVE - 0.5, key);
    const ramp = mod(key, EMISSIVE);
    const light = g.g;
    const lamp = g.b;
    const lit = emissive.oneMinus();

    // -- silhouettes: compare depth with the four neighbours
    const z = g.a;
    const gap = gapAt(z);
    let shadowEdge: any = float(0);
    let lightEdge: any = float(0);
    for (const [x, y] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const zThere = texture(voted.texture, st.add(vec2(x, y).div(artSize))).a;
      // this pixel sits in front of that neighbour
      const edge = step(gap, zThere.sub(z));
      // texture v runs down the screen, so flip y to compare with the light
      const facing = dot(vec2(x, -y), litDir);
      lightEdge = max(lightEdge, edge.mul(step(0.25, facing)));
      shadowEdge = max(shadowEdge, edge.mul(step(facing, -0.25)));
    }
    // A rim is inked only when it is one-sided: features a pixel or two wide
    // (vines, grass, petals) are all edge and would otherwise turn solid black.
    const rim = lightEdge
      .mul(shadowEdge.oneMinus())
      .mul(look.rimLight)
      .sub(shadowEdge.mul(lightEdge.oneMinus()).mul(look.rimDark))
      .mul(lit);

    // -- pick the swatch: t -> band, dithered across the step boundary
    const dither = mix(look.bandDither, float(0.35), emissive);
    const band = floor(
      light
        .add(lamp)
        .mul(STEPS)
        .add(mix(dBand, own, useOwn).sub(0.5).mul(dither)),
    ).add(rim);

    // -- lava light does not tint: it swaps the surface onto the ember ramp
    const warm = lamp
      .sub(light.mul(0.35))
      .div(light.mul(0.6).add(0.05))
      .mul(lit);
    const surface = swatch(
      mix(ramp, float(RAMP.ember), step(dWarm, warm)),
      band,
    );

    // debug: grey where the surface dither left the band alone, white where
    // it pushed it up a swatch, black where it pushed it down
    const plain = floor(light.add(lamp).mul(STEPS));
    const pushed = floor(
      light.add(lamp).mul(STEPS).add(own.sub(0.5).mul(dither)),
    ).sub(plain);
    const shown = mix(
      surface,
      vec3(pushed.mul(0.5).add(0.5).mul(step(0.5, ownBits))),
      look.showThreshold,
    );

    // -- fog is a screen door: alpha 0 lets the backdrop through
    return vec4(shown, step(dFog, fogKeep).mul(drawn));
  })();
  const resolveQuad = new QuadMesh(resolveMaterial);

  // ---- 4. present -----------------------------------------------------------
  //
  // The backdrop is drawn here, on the screen's own pixel grid, so stars stay
  // put while the art slides over them.
  const material = new MeshBasicNodeMaterial();
  material.colorNode = Fn(() => {
    const screen = uv().mul(grid); // this fragment, in art pixels
    const cell = floor(screen);

    const skyT = float(0.3).sub(uv().y.sub(0.5).abs().mul(0.14));
    const star = step(0.9988, hash(cell.x.add(cell.y.mul(431)).add(17)));
    const skyBand = floor(
      skyT.mul(STEPS).add(bayer4(cell).sub(0.5).mul(0.9)),
    ).add(star.mul(3));
    const sky = swatch(float(RAMP.sky), skyBand);

    // Where this fragment falls in a picture, after its presentation zoom.
    // Sampling is "nearest, with one device pixel of blend at the seams":
    // crisp squares when the art sits still, smooth travel when it slides.
    const sample = (i: number) => {
      const zoom = zooms[i];
      const at = screen.sub(pivot).div(zoom).add(pivot).add(uMargin).sub(0.5);
      const f = clamp(
        fract(at).sub(0.5).mul(devicePerArt.mul(zoom)).add(0.5),
        0,
        1,
      );
      return {
        cell: floor(at.add(0.5)),
        colour: texture(
          arts[i].texture,
          floor(at).add(f).add(0.5).div(artSize),
        ),
      };
    };
    // A re-pose swaps one picture for another sampled on a slightly
    // different pixel grid. Blending the two would average fine texture
    // into colours that are in neither (moss went pale for the length of
    // the fade). So nothing is blended: the new picture takes over one art
    // pixel at a time, in dither order, and every pixel on screen is always
    // a real palette colour from one picture or the other.
    const outgoing = sample(0);
    const incoming = sample(1);
    const tower = mix(
      outgoing.colour,
      incoming.colour,
      step(bayer4(incoming.cell), blend),
    );

    return vec4(sRGBTransferEOTF(mix(sky, tower.rgb, tower.a)), 1);
  })();
  const quad = new QuadMesh(material);

  type Camera = PerspectiveCamera | OrthographicCamera;
  const size = new Vector2();
  const dir = new Vector3();
  const point = new Vector3();
  return {
    look,
    /** Integer upscale factor currently in use. */
    scale: 1,
    resize(camera: Camera) {
      renderer.getDrawingBufferSize(size);
      // integer scale -> every art pixel is the same size on screen
      this.scale = Math.max(1, Math.round(size.y / rows));
      const w = Math.ceil(size.x / this.scale);
      const h = Math.ceil(size.y / this.scale);
      uMargin.value = margin;
      const aw = w + margin * 2;
      const ah = h + margin * 2;
      fine.setSize(aw * SS, ah * SS);
      voted.setSize(aw, ah);
      for (const art of arts) art.setSize(aw, ah);
      artSize.value.set(aw, ah);
      devicePerArt.value = this.scale;
      // uv spans the canvas, which may cut the last art pixel short
      grid.value.set(size.x / this.scale, size.y / this.scale);
      // widen the view by the margin without changing the scale of anything
      camera.setViewOffset(w, h, -margin, -margin, aw, ah);
    },

    /**
     * Call once per frame before drawing. `about` is the world point the
     * presentation zoom pivots on, `minZoom` the smallest zoom any picture
     * will be shown at this frame; together they decide how much spare
     * picture has to be rendered beyond the screen edges.
     */
    fit(camera: Camera, about: Vector3, minZoom: number) {
      const locate = () => {
        // the camera's view includes the margin: NDC spans the art target
        camera.updateMatrixWorld();
        point.copy(about).project(camera);
        pivot.value.set(
          (point.x * 0.5 + 0.5) * artSize.value.x - margin,
          (0.5 - point.y * 0.5) * artSize.value.y - margin,
        );
      };
      locate();
      // Shrinking a picture by `minZoom` about the pivot pulls each screen
      // edge inwards by (1/minZoom - 1) * its distance from the pivot.
      // Render that much extra, and only re-allocate when the need really
      // changes (the user orbiting, a different hold length).
      const spare = 1 / Math.min(minZoom, 1) - 1;
      const px = pivot.value.x;
      const py = pivot.value.y;
      const need =
        3 +
        Math.ceil(
          spare * Math.max(px, grid.value.x - px, py, grid.value.y - py, 0),
        );
      if (need > margin || need < margin - 12) {
        margin = need;
        this.resize(camera);
        locate();
      }
    },

    /**
     * Render the scene as it stands into picture `slot` (0 or 1).
     * `lightPosition` is where the key light sits, for lit-vs-shadow rims.
     */
    draw(scene: Scene, camera: Camera, lightPosition: Vector3, slot = 0) {
      near.value = camera.near;
      far.value = camera.far;
      dir
        .copy(lightPosition)
        .normalize()
        .transformDirection(camera.matrixWorldInverse);
      litDir.value.set(dir.x, dir.y);
      if (litDir.value.lengthSq() > 1e-6) litDir.value.normalize();

      renderer.setRenderTarget(fine);
      renderer.render(scene, camera);
      renderer.setRenderTarget(voted);
      voteQuad.render(renderer);
      renderer.setRenderTarget(arts[slot]);
      resolveQuad.render(renderer);
      renderer.setRenderTarget(null);
    },

    /**
     * Put the pictures on screen. Each is scaled by its own zoom about the
     * pivot given to `fit`: that is how motion stays smooth while a pose is
     * held, the rest of the move being applied here, in device pixels,
     * without a single art pixel changing colour. `mix01` hands the screen
     * over from picture 0 to picture 1, pixel by pixel.
     */
    present(zoom0 = 1, zoom1 = 1, mix01 = 0) {
      zooms[0].value = zoom0;
      zooms[1].value = zoom1;
      blend.value = mix01;
      quad.render(renderer);
    },

    dispose() {
      fine.dispose();
      voted.dispose();
      for (const art of arts) art.dispose();
      ramps.dispose();
      voteMaterial.dispose();
      resolveMaterial.dispose();
      material.dispose();
    },
  };
}
