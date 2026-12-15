import { sin, cos } from './build.js'
import { PERIOD, TAU, phase as loopTime, fallCue } from './cycle.js'

// Timing, radius, azimuth, eye height, gaze height and vertical FOV.
// Cubic Hermite interpolation maintains velocity through the turning points.
const keys = [
  [0, 5.87, 0.605, 1.54, 1.49, 63],
  [2.05, 5.18, 0.635, 1.51, 1.36, 59],
  // Keep the hand, the face and their silhouettes against moving backgrounds.
  // A long track across the front lets the tendrils cross the face in depth.
  [4.85, 3.6, 0.651, 1.48, 0.91, 55],
  [7.1, 2.67, 0.57, 1.38, 1.02, 52],
  [9.72, 2.22, 0.048, 1.42, 1.36, 53],
  [12.28, 2.02, -0.377, 1.47, 1.63, 51],
  [13.86, 1.87, -0.39, 1.52, 1.78, 49],
  [16.1, 1.74, -0.1, 1.59, 1.971, 46],
  [18.74, 1.63, 0.328, 1.697, 2.155, 36],
  [21.1, 1.67, 0.694, 1.745, 2.191, 32],
  [22.64, 1.88, 0.802, 1.69, 2.026, 38],
  [24.35, 2.61, 0.54, 1.5, 1.54, 53],
  [fallCue(0.05), 2.93, 0.242, 1.48, 1.46, 55],
  [fallCue(0.76), 2.76, 0.039, 1.39, 1.11, 51],
  [fallCue(1.71), 2.33, -0.19, 1.21, 0.649, 46],
  [28.52, 2.21, -0.333, 1.24, 0.47, 49],
  [29.1, 2.33, -0.32, 1.25, 0.69, 49],
  [30.36, 2.93, -0.11, 1.28, 1.424, 51],
  [31.43, 2.92, 0.162, 1.30, 1.504, 50],
  [32.91, 3.46, 0.467, 1.47, 1.484, 53],
  // The azimuth keeps rising through the seam, so the crane-out at the end
  // of the cycle becomes the crane-in of the next one with no reversal.
  [34.55, 5.04, 0.56, 1.54, 1.46, 60],
  [PERIOD, 5.87, 0.605, 1.54, 1.49, 63],
]
// Wrap the neighbours of the first and last segments around the period so
// the seam is an ordinary key with central-difference tangents.
const shift = (key, dt) => [key[0] + dt, ...key.slice(1)]
const loop = [shift(keys[keys.length - 2], -PERIOD), ...keys, shift(keys[1], PERIOD)]
// Handheld rates are whole cycles per period: 25, 9 and 12 per loop.
const cycles = (n) => (n * TAU) / PERIOD
// Distance to a moment on the loop, measured the short way round the seam.
const around = (t, c) => ((((t - c) % PERIOD) + 1.5 * PERIOD) % PERIOD) - PERIOD / 2
export function tourShot(c, time) {
  const t = loopTime(time)
  let i = 2
  while (i < loop.length - 2 && t > loop[i][0]) i++
  const a = loop[i - 2],
    b = loop[i - 1],
    d = loop[i],
    e = loop[i + 1]
  const h = d[0] - b[0],
    s = Math.max(0, Math.min(1, (t - b[0]) / h)),
    q = s * s * (3 - 2 * s)
  const [, radius, angle, y, eye, fov] = b.map((v, k) => {
    let incoming = (d[k] - a[k]) / (d[0] - a[0])
    let outgoing = (e[k] - b[k]) / (e[0] - b[0])
    return v + q * (d[k] - v) + h * s * (1 - s) * ((1 - s) * incoming - s * outgoing)
  })
  const weight =
    0.21 +
    0.62 * Math.exp(-(around(t, 5) ** 2) / 16) +
    0.74 * Math.exp(-(around(t, 24.9) ** 2) / 2.4) +
    0.6 * Math.exp(-(around(t, 33) ** 2) / 3)
  const phase = cycles(25) * t + 0.43 * sin(cycles(9) * t)
  c.position.set(
    radius * sin(angle) + weight * 0.022 * sin(phase),
    y + 0.016 * weight * sin(phase * 2.04) + 0.004 * sin(cycles(12) * t),
    radius * cos(angle),
  )
  c.rotation.set(
    Math.atan2(eye - y, radius) + weight * 0.005 * sin(phase * 2 + 0.27),
    angle + weight * 0.007 * sin(phase) + 0.028 / radius,
    0.006 * sin(cycles(9) * t) + 0.008 * weight * sin(phase),
    'YXZ',
  )
  c.fov = fov + Math.max(0, 1 - c.aspect) * 37
  c.updateProjectionMatrix()
}
