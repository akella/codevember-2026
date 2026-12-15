// The figure's movement during consumption, as bone rotations on top of the
// baked pose. Angles in degrees, in the same xyz convention as the pose table
// in tools/akella.py, so values can move between the two files unchanged.
import * as THREE from 'three'
import { PERIOD, TAU, RELEASE, CHARGE, FORMED, ease } from './cycle.js'
import motion from './motion.js'

// Once the strand that lands on the reaching hand has latched (about 9.5 s),
// the arm is hauled up toward the ring light. The head yields as the film
// closes over the face. The figure holds that shape through the collapse and
// returns to the baked pose while it is hidden, before the transit rebuilds it.
export const moves = [
  {
    name: 'hauled arm',
    from: 10,
    to: 19,
    bones: {
      LeftShoulder: [0, 0, -18],
      LeftArm: [138, 0, -20],
      LeftForeArm: [-58, 0, 22],
      LeftHand: [0, 0, 0],
    },
  },
  {
    name: 'yield',
    from: 15.5,
    to: 23.5,
    bones: {
      Spine1: [-6, 0, 0],
      Spine2: [-8, 0, 0],
      Neck: [-14, 0, 0],
      Head: [-22, 0, 0],
      RightArm: [0, 0, 14],
    },
  },
]

const euler = new THREE.Euler()
const rotation = ([x, y, z]) =>
  new THREE.Quaternion().setFromEuler(
    euler.set((x * Math.PI) / 180, (y * Math.PI) / 180, (z * Math.PI) / 180, 'ZYX'),
  )
const identity = new THREE.Quaternion()

// The acted take (tools/mocap), already on the scene clock from 0 s to the
// release: hands down and still, the glance at the rising film, the hands
// lifting, the arm hauled up. After the release it holds that shape while it
// falls, so the collapse drips from where the body is; while hidden it
// returns to the opening stance, which the transit rebuilds.
const rows = motion.frames.length
const row = (i) => motion.frames[Math.min(rows - 1, Math.max(0, i))]
const quat = (q) => new THREE.Quaternion(q[0], q[1], q[2], q[3])
// Catmull-Rom through the recorded frames, per quaternion component.
function sample(seconds) {
  const f = Math.min(RELEASE, Math.max(0, seconds)) * motion.fps,
    i = Math.floor(f),
    u = f - i
  const [p0, p1, p2, p3] = [i - 1, i, i + 1, i + 2].map(row)
  const pose = {}
  motion.bones.forEach((name, n) => {
    const q = [0, 1, 2, 3].map((c) => {
      const y0 = p0[n][c], y1 = p1[n][c], y2 = p2[n][c], y3 = p3[n][c]
      return catmull(y0, y1, y2, y3, u)
    })
    pose[name] = quat(q).normalize()
  })
  if (motion.hips) {
    const [h0, h1, h2, h3] = [i - 1, i, i + 1, i + 2].map((k) => motion.hips[Math.min(rows - 1, Math.max(0, k))])
    pose['Hips.position'] = new THREE.Vector3(
      ...[0, 1, 2].map((c) => catmull(h0[c], h1[c], h2[c], h3[c], u)),
    )
  }
  return pose
}
function catmull(y0, y1, y2, y3, u) {
  return y1 + 0.5 * u * (y2 - y0 + u * (2 * y0 - 5 * y1 + 4 * y2 - y3 + u * (3 * (y1 - y2) + y3 - y0)))
}

// Breathing, layered on the take: 8 breaths a loop so it closes at 36 s,
// deeper and quicker-feeling as the film closes over him, gone before he
// releases so the collapse is seeded from the shape he really holds.
const BREATHS = 8
function breathe(pose, seconds) {
  const depth =
    seconds >= CHARGE
      ? ease(FORMED, PERIOD, seconds)
      : (1 + 1.4 * ease(11, 18, seconds)) * (1 - ease(RELEASE - 2.5, RELEASE - 0.3, seconds))
  if (!depth) return pose
  const s = Math.sin((TAU * BREATHS * seconds) / PERIOD)
  const lift = (name, x) => {
    const q = rotation([x * depth * s, 0, 0])
    pose[name] = pose[name] ? pose[name].clone().multiply(q) : q
  }
  lift('Spine1', -0.7)
  lift('Spine2', -0.9)
  lift('Neck', 1.2) // the head stays level while the chest rises
  return pose
}

// Hand-keyed alternative, for comparison: ?keyed in the address bar.
const keyed = globalThis.location?.search.includes('keyed')

// Offsets per bone at a cycle time in seconds. Bones driven by several moves
// compose their partial rotations in list order.
export function poseAt(seconds) {
  if (!keyed) return breathe(sample(seconds >= CHARGE ? 0 : seconds), seconds)
  const pose = {}
  if (seconds >= CHARGE) return pose
  moves.forEach((m) => {
    const w = ease(m.from, m.to, seconds)
    if (!w) return
    for (const [bone, angles] of Object.entries(m.bones)) {
      const part = identity.clone().slerp(rotation(angles), w)
      pose[bone] = pose[bone] ? pose[bone].multiply(part) : part
    }
  })
  return pose
}

// The stance the loop opens on and the transit rebuilds.
export const startPose = () => poseAt(0)
// The shape the figure holds while it falls.
export const finalPose = () => poseAt(RELEASE)
