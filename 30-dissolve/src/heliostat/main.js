import * as T from 'three'
import { addRoom } from './room.js'
import { addDressing } from './dressing.js'
import { addChamber } from './chamber.js'
import { addExterior } from './exterior.js'
import { createSpecimen } from './specimen.js'
import { loadGrid, lightSurfaces, lights, capture, addGlass } from './light.js'
import { Optics, dust } from './optics.js'
import { traces } from './traces.js'
import { createPool } from './pool.js'
import { walk } from './walk.js'

const el = (s) => document.querySelector(s),
  params = new URLSearchParams(location.search)
const status = el('#load .not'),
  loader = el('#load')
// the matter climbs the word as the chamber is prepared (58% is the word's foot, 100% its top)
const progress = (f) => loader.style.setProperty('--p', 58 + 42 * Math.min(1, f) + '%')
// (a still is taken without it: ?clean; ?loader keeps it there)
if (params.has('clean') && !params.has('loader')) loader.hidden = true
function error(e) {
  console.error(e)
  loader.hidden = false
  loader.classList.remove('done')
  loader.classList.add('stuck')
  status.textContent = String(e?.message || e)
}
async function start() {
  const canvas = el('canvas')
  const r = new T.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
  })
  if (!r.extensions.has('EXT_color_buffer_float'))
    throw Error('Please enable WebGL 2 and hardware acceleration for HDR rendering.')
  let shaderError = false
  r.debug.onShaderError = (gl, p, vs, fs) => {
    shaderError = true
    error(gl.getProgramInfoLog(p) + '\n' + gl.getShaderInfoLog(vs) + '\n' + gl.getShaderInfoLog(fs))
  }
  r.shadowMap.enabled = true
  r.shadowMap.type = T.PCFShadowMap
  r.shadowMap.autoUpdate = false
  r.shadowMap.needsUpdate = true
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(61, innerWidth / innerHeight, 0.044, 155)
  if (window.HELIOS_ASSETS) {
    const assets = window.HELIOS_ASSETS
    T.DefaultLoadingManager.setURLModifier((url) => assets[url.replace(/^\.?(?:\/)/, '')] || url)
  }
  T.Cache.enabled = true
  const textures = new Promise((resolve, reject) => {
    Object.assign(T.DefaultLoadingManager, {
      onLoad: resolve,
      onError: (url) => reject(Error('Unable to read ' + url)),
      onProgress: (url, n, t) => {
        if (!loader.classList.contains('stuck')) progress((0.8 * n) / t)
      },
    })
  })
  const grid = loadGrid(),
    animation = createSpecimen(scene, params.get('model'))
  const obstacles = []
  const slab = addRoom(scene)
  addDressing(scene, (...args) => obstacles.push(args))
  addChamber(scene)
  addExterior(scene)
  traces(scene)
  const sun = lights(scene)
  const optics = new Optics(r, camera, scene, sun)
  const [update, field] = await Promise.all([animation, grid, textures])
  const state = walk(camera, canvas, obstacles, params)
  let maxPixels = 1810000,
    frames = 0,
    avg = 0.016
  state.resize = () => {
    let budget = state.quality === 'high' ? 3700000 : state.quality === 'low' ? 760000 : maxPixels
    let scale = Math.min(devicePixelRatio, Math.sqrt(budget / (innerWidth * innerHeight)))
    optics.resize(
      Math.max(128, Math.round(innerWidth * scale)),
      Math.max(128, Math.round(innerHeight * scale)),
    )
    camera.aspect = innerWidth / innerHeight
    camera.updateProjectionMatrix()
  }
  addEventListener('resize', state.resize)
  state.resize()
  progress(0.9)
  await new Promise(requestAnimationFrame)
  state.step(0, 0)
  update(state.time)
  lightSurfaces(scene, field, slab, optics.mirror, optics.mirrorVP)
  const env = capture(r, scene)
  optics.pool = createPool(scene, env)
  addGlass(scene, env)
  const motes = dust(scene, sun)
  r.shadowMap.needsUpdate = true
  if (import.meta.env.DEV && params.has('record') && location.port === '5299') {
    const { renderMovie } = await import('./record.js')
    return renderMovie({ opts: optics, camera, update, slab, motes, token: params.get('record'), params })
  }
  let last = 0,
    t = 0,
    lastGrowth = -1
  const frame = (now) => {
    const dt = last ? Math.min(0.075, (now - last) * 0.001) : 0
    last = now
    t += dt
    state.step(dt, t)
    const changes = lastGrowth !== state.time
    if (changes) {
      update(state.time)
      lastGrowth = state.time
    }
    motes(t)
    optics.draw(t, slab, changes, dt, state.time)
    if (shaderError) return
    if (!frames) {
      if (!params.has('loader')) {
        loader.classList.add('done')
        setTimeout(() => (loader.hidden = true), 2400)
      }
      el('#hud').hidden = params.has('clean')
    }
    if (++frames > 6) {
      avg += 0.054 * (dt - avg)
      if (frames % 90 === 0 && state.quality === 'auto' && avg > 0.029 && maxPixels > 780000) {
        maxPixels = Math.max(780000, maxPixels * 0.76)
        state.resize()
      }
    }
    if (params.has('stats'))
      document.title =
        Math.round(1 / avg) + ' fps • ' + canvas.width + ' × ' + canvas.height + ' • ' + state.time.toFixed(2)
    requestAnimationFrame(frame)
  }
  document.addEventListener('visibilitychange', () => (last = 0))
  requestAnimationFrame(frame)
}
start().catch(error)
