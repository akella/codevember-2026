import { PERIOD, TAU, fallCue, CHARGE, LOCK, FORMED, phase as loopTime } from './cycle.js'
import { tourShot } from './tour.js'
import { PI, cos, sin, min, max, V } from './build.js'

const clamp = (v, a, b) => min(b, max(a, v))
export function collide(pos, obstacles) {
  for (let i = 0; i < 3; i++) {
    let r = Math.hypot(pos.x, pos.z)
    if (!r) {
      pos.z = r = 1.59
    }
    let k = clamp(r, 1.58, 6.92) / r
    pos.x *= k
    pos.z *= k
    if (r < 1.83) continue
    for (const [x, z, w, d, a] of obstacles) {
      let c = cos(a),
        s = sin(a)
      let u = c * (pos.x - x) - s * (pos.z - z),
        v = s * (pos.x - x) + c * (pos.z - z)
      let du = u - clamp(u, -w / 2, w / 2),
        dv = v - clamp(v, -d / 2, d / 2)
      let len = Math.hypot(du, dv)
      if (len >= 0.235) continue
      if (!len) {
        if (w / 2 - Math.abs(u) < d / 2 - Math.abs(v)) du = Math.sign(u || 1) * (0.235 + w / 2 - Math.abs(u))
        else dv = Math.sign(v || 1) * (0.235 + d / 2 - Math.abs(v))
      } else {
        du *= 0.235 / len - 1
        dv *= 0.235 / len - 1
      }
      pos.x += c * du + s * dv
      pos.z += -s * du + c * dv
    }
  }
}
function sound() {
  let ac,
    master,
    noise,
    muted = false
  function init() {
    if (ac) {
      ac.resume()
      return
    }
    const ctx = window.AudioContext || window.webkitAudioContext
    if (!ctx) return
    ac = new ctx()
    master = ac.createGain()
    master.gain.value = 0.22
    master.connect(ac.destination)
    noise = ac.createBuffer(1, ac.sampleRate * 4, ac.sampleRate)
    const channel = noise.getChannelData(0)
    for (let i = 0; i < channel.length; i++) channel[i] = Math.random() * 2 - 1
    for (let f of [48, 50.13, 99.97, 147.8]) {
      let hum = ac.createOscillator(),
        amp = ac.createGain()
      hum.frequency.value = f
      amp.gain.value = f < 60 ? 0.082 : 0.023
      hum.connect(amp).connect(master)
      hum.start()
    }
    for (let f of [186, 950, 3420]) {
      let breeze = ac.createBufferSource(),
        filter = ac.createBiquadFilter(),
        amp = ac.createGain()
      filter.type = 'lowpass'
      filter.frequency.value = f
      amp.gain.value = 29 / f
      breeze.buffer = noise
      breeze.loop = true
      breeze.connect(filter).connect(amp).connect(master)
      breeze.start(0, Math.random() * 3)
    }
  }
  function foot() {
    if (!ac) return
    let now = ac.currentTime
    for (let j = 0; j < 2; j++) {
      let step = ac.createBufferSource(),
        filter = ac.createBiquadFilter(),
        amp = ac.createGain()
      let t = now + 0.065 * j
      step.buffer = noise
      step.playbackRate.value = 0.8 + 0.45 * Math.random()
      filter.type = 'lowpass'
      filter.frequency.value = j ? 2600 : 178
      filter.Q.value = j ? 0.6 : 2.1
      amp.gain.setValueAtTime(0.0001, t)
      amp.gain.linearRampToValueAtTime(j ? 0.085 : 0.98, t + 0.014)
      amp.gain.exponentialRampToValueAtTime(0.0001, t + 0.28)
      step.connect(filter).connect(amp).connect(master)
      step.start(t, Math.random() * 3, 0.4)
    }
  }
  // Crossings rather than timers keep impact sounds aligned after pauses
  // and frame drops. No nodes accumulate between passes.
  function liquid(before, after) {
    if (!ac) return
    for (const [when, duration, cut, peak] of [
      [fallCue(0.12), 1.13, 520, 0.25],
      [fallCue(0.96), 0.84, 205, 0.99],
      [fallCue(1.23), 1.44, 1820, 0.29],
      [fallCue(1.49), 0.79, 454, 0.26],
      [fallCue(1.86), 0.82, 2900, 0.067],
      [CHARGE + 0.12, 2.51, 1170, 0.082],
      [LOCK, 1.25, 2400, 0.152],
      [FORMED - 0.27, 0.62, 528, 0.12],
    ]) {
      if (before >= when || after < when) continue
      const jet = ac.createBufferSource(),
        filter = ac.createBiquadFilter(),
        amp = ac.createGain()
      const now = ac.currentTime
      jet.buffer = noise
      filter.frequency.setValueAtTime(cut, now)
      filter.frequency.exponentialRampToValueAtTime(cut * 0.22, now + duration)
      amp.gain.setValueAtTime(0, now)
      amp.gain.linearRampToValueAtTime(peak, now + duration * 0.127)
      amp.gain.exponentialRampToValueAtTime(0.0001, now + duration)
      jet.connect(filter).connect(amp).connect(master)
      jet.start(now, 0, duration)
    }
    // Detuned partials converge as the rings meet. The low transient
    // marks the lock, followed by a short glass resonance.
    for (const [when, from, to, duration, gain, attack] of [
      [CHARGE, 71, 146.83, 2.52, 0.134, 2.13],
      [CHARGE, 118, 146.83, 2.46, 0.096, 2.17],
      [CHARGE + 0.44, 224, 440, 2.15, 0.045, 1.75],
      [LOCK, 122, 38, 0.91, 0.54, 0.026],
      [LOCK, 1321, 1318, 2.51, 0.039, 0.02],
      [LOCK, 588, 586, 2.74, 0.07, 0.05],
      [LOCK + 0.08, 293, 110, 2.04, 0.076, 0.23],
    ]) {
      if (before >= when || after < when) continue
      const wave = ac.createOscillator(), amp = ac.createGain(), now = ac.currentTime
      wave.frequency.setValueAtTime(from, now)
      wave.frequency.exponentialRampToValueAtTime(to, now + duration)
      amp.gain.setValueAtTime(0, now)
      amp.gain.linearRampToValueAtTime(gain, now + attack)
      amp.gain.exponentialRampToValueAtTime(0.0001, now + duration)
      wave.connect(amp).connect(master)
      wave.start(now)
      wave.stop(now + duration)
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (!ac) return
    if (document.hidden) ac.suspend()
    else ac.resume()
  })
  return {
    init,
    foot,
    liquid,
    mute() {
      muted = !muted
      if (master) master.gain.setTargetAtTime(muted ? 0 : 0.22, ac.currentTime, 0.02)
      return muted
    },
  }
}

export function walk(camera, canvas, obstacles, params) {
  const touch = matchMedia('(pointer:coarse)').matches
  const by = (id) => document.getElementById(id)
  const hint = by('hint'),
    pad = by('touch'),
    restart = by('restart'),
    toast = by('toast')
  const keys = new Set(),
    audio = sound()
  const state = {
    started: params.has('play'),
    playing: params.has('play'),
    time: loopTime(Math.max(0, Number(params.get('t')) || 0)),
    quality: params.get('q') || 'auto',
  }
  let look = null,
    stick = null,
    dx = 0,
    dy = 0,
    manual = false,
    quiet = false,
    lastToast,
    steady = false
  const x0 = +(params.get('x') || 1.82),
    z0 = +(params.get('z') || 4.85)
  const pos = V(x0, +(params.get('y') || 1.57), z0)
  let yaw = Math.atan2(x0, z0) + Number(params.get('turn')),
    pitch = Number(params.get('pitch') || -0.016)
  let heading = yaw,
    elevation = pitch,
    velocity = V(),
    phase = 0.2,
    amp = 0,
    lean = 0,
    focus = false
  let prompt = false,
    tour = params.has('tour')
  const info =
    'WASD move · Shift faster · C crouch · F zoom · Space pause · R replay · M sound · B steady · T tour · Q quality · Esc release'
  if (touch) {
    hint.firstElementChild.textContent = 'Tap to enter'
    hint.lastElementChild.textContent = 'Left thumb to walk  ·  Drag to look around'
  }
  if (state.started) {
    hint.hidden = true
    pad.hidden = restart.hidden = !touch
  }
  function tell(text, ms = 1800) {
    clearTimeout(lastToast)
    toast.textContent = text
    toast.hidden = false
    if (ms) lastToast = setTimeout(() => (toast.hidden = true), ms)
  }
  function start() {
    audio.init()
    if (state.started) return
    state.started = true
    state.playing = true
    hint.hidden = true
    pad.hidden = restart.hidden = !touch
  }
  function free() {
    if (!tour) return
    tour = false
    pos.copy(camera.position)
    yaw = heading = camera.rotation.y
    pitch = elevation = camera.rotation.x
  }
  function rotate(x, y) {
    free()
    const scale = (focus ? 0.00092 : 0.0021) * (touch ? 1.64 : 1)
    yaw -= x * scale
    pitch = clamp(pitch - y * scale, -1.48, 1.48)
  }
  function reset() {
    free()
    start()
    state.time = 0
    state.playing = true
    tell('07   /   Replay', 1000)
  }
  restart.onclick = reset
  document.addEventListener('pointerlockchange', () => {
    manual = document.pointerLockElement === canvas
    keys.clear()
    focus = false
    if (!manual && state.started && !touch) tell('Click to recapture the mouse')
  })
  document.addEventListener('mousemove', (e) => {
    if (manual && (e.movementX || e.movementY)) rotate(e.movementX, e.movementY)
  })
  canvas.onpointerdown = (e) => {
    start()
    if (e.button === 2) {
      focus = true
      return
    }
    if (e.pointerType === 'touch' && e.clientX < innerWidth * 0.38) {
      stick = e.pointerId
      let x = e.clientX - 50,
        y = e.clientY - 50
      pad.style.left = x + 'px'
      pad.style.top = y + 'px'
    } else {
      look = { id: e.pointerId, x: e.clientX, y: e.clientY }
      if (e.pointerType === 'mouse' && !manual) {
        try {
          canvas.requestPointerLock?.()?.catch(() => tell('Drag to look around'))
        } catch {
          tell('Drag to look around')
        }
      }
    }
    if (!manual && canvas.hasPointerCapture(e.pointerId) === false) canvas.setPointerCapture(e.pointerId)
  }
  canvas.onpointermove = (e) => {
    if (manual) return
    if (stick === e.pointerId) {
      let rect = pad.getBoundingClientRect(),
        x = e.clientX - rect.x - 50,
        y = e.clientY - rect.y - 50
      let len = max(34, Math.hypot(x, y))
      dx = x / len
      dy = y / len
      pad.firstElementChild.style.transform = 'translate(' + dx * 34 + 'px,' + dy * 34 + 'px)'
    } else if (look && look.id === e.pointerId) {
      rotate(e.clientX - look.x, e.clientY - look.y)
      look.x = e.clientX
      look.y = e.clientY
    }
  }
  canvas.onpointerup = canvas.onpointercancel = (e) => {
    if (e.pointerId === stick) {
      dx = dy = 0
      stick = null
      pad.firstElementChild.style.transform = ''
    }
    if (e.pointerId === look?.id) look = null
    if (e.button === 2) focus = false
  }
  canvas.oncontextmenu = (e) => e.preventDefault()
  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
    const k = e.code
    if (
      [
        'KeyW',
        'KeyS',
        'KeyA',
        'KeyD',
        'ArrowLeft',
        'ArrowRight',
        'ArrowUp',
        'ArrowDown',
        'KeyF',
        'KeyC',
      ].includes(k)
    )
      start()
    keys.add(k)
    if (k === 'KeyT') {
      if (tour) free()
      else {
        start()
        tour = true
        state.time = 0
        state.playing = true
        velocity.setScalar(0)
        amp = 0
        toast.hidden = true
      }
    }
    if (!['KeyT', 'KeyH', 'KeyQ', 'Space', 'KeyM'].includes(k)) free()
    if (k === 'KeyR') reset()
    if (k === 'KeyH') {
      prompt = !prompt
      if (prompt) {
        hint.hidden = true
        tell(info, 0)
      } else {
        toast.hidden = true
        hint.hidden = state.started
      }
    }
    if (k === 'KeyB') {
      steady = !steady
      tell(steady ? 'Steady camera' : 'Body camera')
    }
    if (k === 'KeyM') {
      start()
      tell(audio.mute() ? 'Sound off' : 'Sound on')
    }
    if (k === 'KeyQ') {
      let opts = ['auto', 'high', 'low']
      state.quality = opts[(opts.indexOf(state.quality) + 1) % 3]
      tell('Quality   /   ' + state.quality)
      state.resize?.()
    }
    if (k === 'Space') {
      e.preventDefault()
      if (!state.started) start()
      else {
        state.playing = !state.playing
        tell(state.playing ? 'Playing' : 'Paused', 720)
      }
    }
    if (k === 'KeyF') focus = true
  })
  addEventListener('keyup', (e) => {
    keys.delete(e.code)
    if (e.code === 'KeyF') focus = false
  })
  addEventListener('blur', () => {
    keys.clear()
    dx = dy = 0
    focus = false
    look = null
  })
  const hit = (k) => +keys.has(k)
  function update(dt, t) {
    if (state.playing) {
      const before = state.time
      state.time = loopTime(state.time + dt)
      audio.liquid(before, state.time)
    }
    if (tour) {
      tourShot(camera, state.time)
      return
    }
    yaw += 1.52 * dt * (hit('ArrowLeft') - hit('ArrowRight'))
    pitch = clamp(pitch + 1.3 * dt * (hit('ArrowUp') - hit('ArrowDown')), -1.48, 1.48)
    let strafe = hit('KeyD') - hit('KeyA') + dx,
      forward = hit('KeyW') - hit('KeyS') - dy
    let v =
      (hit('KeyC') ? 0.86 : hit('ShiftLeft') || hit('ShiftRight') ? 2.72 : 1.48) /
      max(1, Math.hypot(strafe, forward))
    let target = V(
      strafe * cos(yaw) - forward * sin(yaw),
      0,
      -strafe * sin(yaw) - forward * cos(yaw),
    ).multiplyScalar(v)
    const old = pos.clone()
    velocity.lerp(target, 1 - Math.exp(-dt * 10.1))
    pos.addScaledVector(velocity, dt)
    collide(pos, obstacles)
    let travel = old.distanceTo(pos)
    let prev = Math.floor(phase / PI)
    phase += travel * 4.54
    if (Math.floor(phase / PI) !== prev && travel > 0.0004) audio.foot()
    amp += ((steady ? 0 : min(1.4, velocity.length() / 1.45)) - amp) * (1 - Math.exp(-dt * 10))
    let drift = steady ? 0 : 1
    const cycle = (t * TAU) / PERIOD
    lean += ((yaw - heading) * 0.089 - strafe * 0.018 - lean) * (1 - Math.exp(-dt * 7))
    heading += (yaw - heading) * (1 - Math.exp(-dt * 36))
    elevation += (pitch - elevation) * (1 - Math.exp(-dt * 36))
    pos.y += ((hit('KeyC') ? 1.005 : Number(params.get('y') || 1.57)) - pos.y) * (1 - Math.exp(-dt * 9))
    camera.position.copy(pos)
    camera.position.y +=
      amp * (0.028 * sin(phase * 2) - 0.007 * cos(phase * 4)) + drift * 0.005 * sin(14 * cycle)
    camera.position.x += amp * 0.036 * cos(phase) * cos(heading)
    camera.position.z -= amp * 0.036 * cos(phase) * sin(heading)
    camera.rotation.set(
      elevation + amp * 0.009 * sin(2 * phase + 0.9) + drift * 0.0021 * cos(14 * cycle),
      heading + amp * 0.007 * cos(phase) + drift * 0.0021 * sin(cycle * 10),
      clamp(lean, -0.045, 0.045) * drift + amp * 0.011 * sin(phase) + drift * 0.0028 * sin(9 * cycle),
      'YXZ',
    )
    let targetFov = (focus ? 34 : innerWidth < innerHeight ? 76 : 61) + amp * 1.32
    camera.fov += (targetFov - camera.fov) * (dt ? 1 - Math.exp(-12 * dt) : 1)
    camera.updateProjectionMatrix()
  }
  state.step = update
  return state
}
