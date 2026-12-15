import { FPS, FRAMES, phase } from './cycle.js'
import { tourShot } from './tour.js'

// The film by default. With shot=FROM,TO (seconds) the capture covers that
// span instead, at size=WxH, and with fixed the camera stays where the URL's
// x, z, y, turn and pitch put it rather than flying the tour (tools/shot.mjs).
export async function renderMovie({ opts, camera, update, slab, motes, token, params }) {
  const canvas = opts.renderer.domElement
  const [w, h] = (params?.get('size') || '1920x1080').split('x').map(Number)
  const [from, to] = params?.has('shot') ? params.get('shot').split(',').map(Number) : [0, FRAMES / FPS]
  const count = Math.round((to - from) * FPS) + (params?.has('shot') ? 0 : 1)
  const fixed = params?.has('fixed')
  opts.resize(w, h)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  const status = document.querySelector('#load .not')
  const endpoint = '/movie/' + token
  const start = await fetch(endpoint, { cache: 'no-store' })
  const resume = Number(await start.text())
  if (!start.ok || !Number.isInteger(resume) || resume < 0 || resume >= count)
    throw Error('Open the current capture URL from npm run movie.')
  status.textContent = 'Preparing exposure'
  // Include the projector sweep in the meter history before frame zero.
  // Work with integer frame indices on both sides of the seam.
  const warmup = 6 * FPS
  for (let i = resume - warmup; i < count; i++) {
    const t = phase(from + i / FPS)
    update(t)
    motes(t)
    if (!fixed) tourShot(camera, t)
    opts.tick = (i - resume + warmup) * 2
    opts.draw(t, slab, true, 1 / FPS, t)
    if (i < resume) {
      if ((resume - i) % 12 === 0) await new Promise(requestAnimationFrame)
      continue
    }
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.946))
    if (!blob) throw Error('Frame unavailable. Reload to resume.')
    if (i === count - 1) status.textContent = 'Encoding film'
    const result = await fetch(endpoint + '/' + i, { method: 'POST', body: blob })
    if (!result.ok) throw Error((await result.text()) || 'Capture interrupted at frame ' + i)
    status.textContent = 'Rendering film   ' + (i + 1) + ' / ' + count
  }
  status.textContent = 'Film complete'
}
