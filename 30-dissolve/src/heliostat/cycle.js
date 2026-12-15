// One clock for the interactive scene, tour, pool and fixed-step capture.
export const PERIOD = 36
export const FPS = 30
export const FRAMES = PERIOD * FPS
// Slow just the fall. All motion, lighting and audio cues for that event
// use the same invertible clock. The transport field stays on wall time.
export const RELEASE = 25.16
export const FALL_STRETCH = 1.35
export const fallTime = (seconds) => (seconds - RELEASE) / FALL_STRETCH
export const fallCue = (age) => RELEASE + age * FALL_STRETCH
export const CHARGE = 28.46
export const LOCK = 30.82
export const FORMED = 32.78
export const CLEAR = 34.38
export const TAU = 2 * Math.PI
export const phase = (t) => (t >= 0 ? t % PERIOD : ((t % PERIOD) + PERIOD) % PERIOD)
export function ease(a, b, t) {
  const x = Math.min(1, Math.max(0, (t - a) / (b - a)))
  return x * x * (3 - 2 * x)
}
export const poolLevel = (t) =>
  0.385 -
  0.009 * ease(1, 19, t) +
  0.032 * ease(0.89, 1.89, fallTime(t)) -
  0.023 * ease(CHARGE, CLEAR + 0.8, t)
