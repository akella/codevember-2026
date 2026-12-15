// The portrait and its paths are built from akella3_full.glb by tools/akella.py.
// The optional cast uses the SMK Venus de Milo scan (CC0) and Dissolve paths.
// Both meshes use the same local millimetre scale and growth clock.
import * as THREE from 'three'
import { createCollapse } from './collapse.js'
import { fallTime, CHARGE, LOCK, phase } from './cycle.js'
import { createTransit } from './transit.js'
import { loadRig, createRig } from './rig.js'
import { poseAt, startPose, finalPose } from './pose.js'

const { sin, cos, hypot, PI, min, max, abs, floor, exp, sqrt } = Math
const clamp = (x) => min(1, max(0, x))
const smooth = (x, lo, hi) => {
  const t = clamp((x - lo) / (hi - lo))
  return t * t * (3 - 2 * t)
}
const bell = (x) => exp(-x * x)
const random = (i) => {
  const q = sin(i * 217.641 + 1357.41) * 54321.71
  return q - floor(q)
}
const scale = 2.1 / 2120.38

async function readSpecimen(portrait) {
  const response = await fetch(
    THREE.DefaultLoadingManager.resolveURL(portrait ? './akella.dat' : './specimen.dat'),
  )
  if (!response.ok) throw new Error('Specimen data could not be loaded')
  const input = new Uint8Array(await response.arrayBuffer())
  const data =
    input[0] === 31 && input[1] === 139
      ? await new Response(
          new Blob([input]).stream().pipeThrough(new DecompressionStream('gzip')),
        ).arrayBuffer()
      : input.buffer
  const [vCount, iCount, pCount] = new Uint32Array(data, 0, 3)
  const src = new Int16Array(data, 12, vCount * 9)
  const pos = new Float32Array(vCount * 3)
  const norm = new Int16Array(vCount * 3)
  const info = new Float32Array(vCount * 3)
  for (let i = 0, k = 0; i < src.length; i += 9, k += 3) {
    for (let a = 0; a < 3; a++) {
      pos[k + a] = src[i + a] / 12
      norm[k + a] = src[i + a + 3]
    }
    info[k] = src[i + 6] / 16384
    info[k + 1] = src[i + 7]
    info[k + 2] = src[i + 8] / 3000
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(norm, 3, true))
  g.setAttribute('filmData', new THREE.BufferAttribute(info, 3))
  let offset = 12 + vCount * 18
  if (portrait) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Uint16Array(data, offset, vCount * 2), 2, true))
    offset += vCount * 4
  }
  const body = data.slice(offset)
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(body, 0, iCount), 1))
  const payload = new Float32Array(body, 4 * iCount)
  const paths = []
  for (let i = 0, j = 0; i < pCount; i++) {
    const [kind, count, t0, t1, t2, width] = payload.subarray(j, j + 6)
    const stride = kind === 2 ? 6 : 3
    j += 6
    paths.push({
      kind,
      count,
      t0,
      t1,
      t2,
      width,
      stride,
      offset: i * 11.312 + 3.3,
      points: payload.subarray(j, j + count * stride),
    })
    j += count * stride
  }
  return { g, paths }
}

// Clip exactly the same changing silhouette in the light and colour passes.
const releaseVertex = `
attribute float releaseAt;
uniform float fallTime;
varying vec4 vPhase;
`
const contact = `
vPhase=vec4(position,releaseAt-fallTime+.051);
`
const releaseFragment = `
varying vec4 vPhase;
uniform vec4 front;
float grainAt(vec3 p) {
  vec3 a=fract(floor(p)*.1031);
  a+=dot(a,a.yzx+27.19);
  return fract((a.x+a.y)*a.z)-.5;
}
`
const trim = `
if(vPhase.w<0.)discard;
float built=1000.;
if(front.z>0.){
  vec3 p=vPhase.xyz;
  built=min(p.y-front.x,front.y-p.y)
    +51.*grainAt(p*.075)+21.*grainAt(p*.274)
    +18.*sin(p.x*.028+p.z*.011)+9.*sin(p.z*.057);
  if(built<0.)discard;
}
`
function depthMaterial(clock) {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })
  m.onBeforeCompile = (shader) => {
    shader.uniforms.fallTime = clock.fall
    shader.uniforms.front = clock.front
    shader.vertexShader =
      releaseVertex +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + contact)
    shader.fragmentShader =
      releaseFragment + shader.fragmentShader.replace('void main() {', 'void main() {\n' + trim)
  }
  return m
}

const common = /* glsl */ `
uniform float bioClock;
varying vec3 vSpecimen;
varying vec3 vFilm;
float speck(vec3 q) {
  vec3 a=fract(q * .1031);
  a += dot(a, a.zxy + 33.33);
  return fract((a.x + a.z) * a.y);
}
float tissue(vec3 p) {
  vec3 q = floor(p), s=fract(p);
  s=s*s*(3.-2.*s);
  vec3 v=vec3(1.,0.,0.);
  return mix(
    mix(mix(speck(q),speck(q+v),s.x),mix(speck(q+v.yxz),speck(q+v.xxy),s.x),s.y),
    mix(mix(speck(q+v.yyx),speck(q+v.xyx),s.x),mix(speck(q+v.yxx),speck(q+1.),s.x),s.y),s.z)-.5;
}
// Unit-space surface gradients keep the moving meniscus attached to the mesh.
vec3 displaceNormal(vec3 p, vec3 n, float distanceMm) {
  vec3 u=dFdx(p),v=dFdy(p);
  vec3 a=cross(v,n),b=cross(n,u);
  float signArea=dot(a,u);
  vec3 change=dFdx(distanceMm)*a+dFdy(distanceMm)*b;
  return normalize(n-sign(signArea)*change/max(abs(signArea),1.e-6));
}
float idMark(vec2 p) {
  float zero=abs(length(vec2(p.x+.62, max(abs(p.y)-.39,0.)))-.422);
  float seven=min(max(abs(p.y-.82),abs(p.x-.58)-.41),
                  max(abs(p.x-.57-.45*p.y),abs(p.y)-.8));
  return 1.-smoothstep(.105,.105+min(.5,fwidth(p.x)+fwidth(p.y)),min(zero,seven));
}
`

const surface = /* glsl */ `
  #ifndef FIBERS
    ${trim}
  #endif
  vec3 scan=vSpecimen;
  vec3 stream=scan*vec3(.041,.025,.043)-vec3(0.,bioClock*1.82,0.);
  float n0=tissue(stream);
  float n1=tissue(stream*2.21+n0*1.35);
  float n2=tissue(stream*6.14+n1);
  float cork=tissue(scan*.19);
  float tuft=2.2*n0+.8*n1+.27*n2;
  float wet=1., relief=tuft, ao=.95, gloss=.139+.06*n1, damp=0.;
  #ifndef FIBERS
    float elapsed=bioClock-vFilm.z;
    float reach=elapsed+.24*tissue(scan*vec3(.042,.016,.043)+n0)+.088*tuft;
    float fringe=max(.005,min(.12,.68*fwidth(reach)));
    wet=smoothstep(-fringe,fringe,reach);
    float meniscus=exp(-16.*abs(reach-.04));
    ao=clamp(vFilm.x,.12,1.)*(.47+.53*smoothstep(0.,82.,scan.y));
    relief=.18*cork+2.1*meniscus+2.4*smoothstep(-.06,.07,reach)
      +(.31*wet+2.02*exp(-1.55*abs(elapsed)))*tuft;
    gloss+=.044;
    #ifdef PORTRAIT
    // The GLB material remains visible on the dry side of the contact line.
    // Its normal and roughness fade independently as the film grows thicker.
    // Skin just ahead of the front soaks dark and damp first, and the front itself is a few
    // tenths of a second wide, so the coating reads as liquid spreading rather than a cut.
    fringe=max(fringe,.022);
    wet=smoothstep(-fringe,fringe,reach);
    damp=smoothstep(-.3,-.01,reach)*(1.-wet);
    vec3 original = diffuseColor.rgb;
    vec3 soaked = original*vec3(.36,.33,.34);
    diffuseColor.rgb=mix(mix(original,soaked,damp)*(1.-.59*meniscus),vec3(.001,.0018,.0028),wet);
    relief=mix(.02*cork,relief-1.3*meniscus-1.4*smoothstep(-.06,.07,reach)+1.4*smoothstep(-.2,.2,reach),max(wet,meniscus));
    #else
    float y=scan.y-.11*(scan.x+65.);
    float theta=atan(scan.x+65.,scan.z+27.);
    float pleat=(y-1255.+5.*sin(theta+1.8+.03*y)+2.*sin(3.*theta+.027*y))/47.;
    float hem=pow(.5+.5*cos(pleat*6.283),13.);
    float weave=.7*sin(theta*770.)+.5*sin(y*3.44);
    float ink=idMark(vec2(scan.x+96.,y-1554.)/24.0)*step(80.,scan.z);
    float comb=1.-smoothstep(.08,.19,abs((scan.x+96.)/21.)-1.);
    ink+=step(80.,scan.z)*step(abs(y-1526.),3.)*comb*step(.47,speck(vec3(floor(scan.x/2.),0.,0.)));
    vec3 porcelain=vec3(.78,.77,.73)*(.964+.044*tissue(scan*.022)+.064*cork);
    vec3 linen=vec3(.56,.548,.482)*(.98+.04*weave-.23*hem+.1*cork)*(1.-.78*ink);
    porcelain=mix(porcelain,linen,vFilm.y);
    relief+=vFilm.y*(1.-wet)*(.84*hem+.035*weave);
    diffuseColor.rgb=mix(porcelain*(1.-.54*meniscus),diffuseColor.rgb,wet);
    #endif
  #endif
`

// Finite-radius highlights on the black fluid from the two lights inside the tank.
// The reflected world remains the scene's real PMREM and direct light sources.
const highlights = /* glsl */ `
  reflectedLight.indirectDiffuse *= ao*ao;
  reflectedLight.directDiffuse *= mix(ao,1.,.72);
  reflectedLight.indirectSpecular *= ao;
  vec3 R = inverseTransformDirection(reflect(-normalize(vViewPosition),normal),viewMatrix);
  vec3 X = scan*.0009904;
  #ifndef FIBERS
    if(front.z>0.){
      float hot=exp(-.021*built);
      float rim=pow(1.-abs(dot(normal,normalize(vViewPosition))),2.);
      float grains=speck(floor(scan*.18));
      float streak=pow(.5+.5*cos(.96*scan.y+.1*grains),6.);
      vec3 cold=mix(vec3(.07,.59,1.),vec3(.74,.94,1.),grains*grains);
      float line=exp(-.112*built);
      totalEmissiveRadiance+=front.z*cold*(line*6.8+hot*(1.04+2.6*grains+streak)
        +(.45*rim+.065)*exp(-built*.0045)+front.w*.69);
    }
  #endif
  float d = ((R.y > 0. ? 2.58:.025)-X.y)/(sign(R.y)*max(abs(R.y),.001)+.000001);
  float ringDist = length(X.xz+R.xz*d);
  float soft=gloss*.69*clamp(abs(d),.33,3.5);
  float lamp = (1.-smoothstep(.014,.03+soft,abs(ringDist-.87)))*min(1.,.093/soft);
  float fres=pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),4.);
  vec3 panel = R.y>0. ? vec3(.72,.875,1.):vec3(.49,.695,.82);
  reflectedLight.indirectSpecular += lamp*panel*wet*ao*(.55+2.7*fres);
`
async function portraitMaps() {
  const loader = new THREE.TextureLoader()
  const [map, normalMap, orm] = await Promise.all(
    ['albedo', 'normal', 'orm'].map((name) => loader.loadAsync('./akella-' + name + '.webp')),
  )
  for (const tex of [map, normalMap, orm]) {
    tex.flipY = false
    tex.anisotropy = 4
  }
  map.colorSpace = THREE.SRGBColorSpace
  return { map, normalMap, roughnessMap: orm, metalnessMap: orm }
}
function makeMaterial(fibers, clock, maps = null) {
  const m = new THREE.MeshStandardMaterial({ color: 0x030609, roughness: 0.17, metalness: 0.034 })
  m.name = fibers ? '07 / filament surface' : '07 / ceramic and wetting front'
  if (fibers) m.defines.FIBERS = 1
  if (maps) {
    m.name = '07 / Akella'
    m.defines.PORTRAIT = 1
    m.setValues({ ...maps, color: 0xffffff, roughness: 1, metalness: 1, side: THREE.DoubleSide })
  }
  m.onBeforeCompile = (shader) => {
    shader.uniforms.bioClock = clock
    shader.uniforms.fallTime = clock.fall
    shader.uniforms.front = clock.front
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
      uniform float bioClock;
      varying vec3 vSpecimen;
      varying vec3 vFilm;
      #ifndef FIBERS
        attribute vec3 filmData;
        ${releaseVertex}
      #endif`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vSpecimen=position;
        #ifndef FIBERS
          ${contact}
          vFilm=filmData;
          float fill=bioClock-filmData.z;
          #ifdef PORTRAIT
            // On skin the film thickens over a wider band, so its edge has no lit step.
            transformed+=normal*smoothstep(-.12,.42,fill)*(2.2+3.4*exp(-4.*abs(fill-.26)));
          #else
            transformed+=normal*smoothstep(-.04,.16,fill)*(2.2+6.2*exp(-6.2*abs(fill-.14)));
          #endif
        #else
          #ifdef USE_INSTANCING
            vSpecimen=(instanceMatrix*vec4(position,1.)).xyz;
          #endif
          vFilm=vec3(1.);
        #endif`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + common + (fibers ? '' : releaseFragment))
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + surface)
      .replace(
        '#include <roughnessmap_fragment>',
        maps
          ? `#include <roughnessmap_fragment>
        roughnessFactor=mix(mix(clamp(roughnessFactor,.35,.96),.3,.8*damp),gloss,wet);`
          : 'float roughnessFactor=mix(.686,gloss,wet);',
      )
      .replace(
        '#include <metalnessmap_fragment>',
        maps
          ? `#include <metalnessmap_fragment>
        metalnessFactor=mix(metalnessFactor,.034,wet);`
          : '#include <metalnessmap_fragment>',
      )
      .replace(
        '#include <normal_fragment_maps>',
        `vec3 smoothSurface=normal;
        #include <normal_fragment_maps>
        #ifdef PORTRAIT
          normal=normalize(mix(normal,smoothSurface,.84*wet));
        #endif
        normal=displaceNormal(-vViewPosition*1000.,normal,relief);`,
      )
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n' + highlights)
  }
  m.customProgramCacheKey = () => (fibers ? 'filament-07' : maps ? 'akella-07' : 'wetting-07')
  return m
}

// The airborne guides are sampled at equal lengths. Once the tip lands,
// advect each material coordinate toward that endpoint. The downstream
// end remains fixed while the upstream meniscus traverses the whole arc.
export function arcTail(release) {
  const x = clamp((release - 0.015) / 1.03)
  return x * (0.38 + 0.62 * x * (3 - 2 * x))
}
const advect = (s, tail) => tail + (1 - tail) * s

// One streaming draw for all the filament bundles. A transported two-frame keeps
// the lobed cross section continuous around vertical tangents and inflections.
class Bundles {
  constructor(paths) {
    this.paths = paths
    this.g = new THREE.BufferGeometry()
    this.interleaved = new THREE.InterleavedBuffer(new Float32Array(164000 * 6), 6).setUsage(
      THREE.StreamDrawUsage,
    )
    this.faces = new THREE.BufferAttribute(new Uint32Array(164000 * 6), 1).setUsage(THREE.StreamDrawUsage)
    this.g.setAttribute('position', new THREE.InterleavedBufferAttribute(this.interleaved, 3, 0))
    this.g.setAttribute('normal', new THREE.InterleavedBufferAttribute(this.interleaved, 3, 3))
    this.g.setIndex(this.faces)
    this.g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1170, 0), 1540)
    this.rail = new Float32Array(128 * 4)
    this.branch = new Float32Array(128 * 4)
    this.free = new Float32Array(128) // per rail point: 1 - its share riding on the head
    this.head = null // the rig's head ellipsoid, when there is one
    this.circles = {}
    for (let i = 4; i <= 13; i++)
      this.circles[i] = Array.from({ length: i }, (_, j) => [cos((j * 2 * PI) / i), sin((j * 2 * PI) / i)])
  }
  update(t) {
    this.v = 0
    this.i = 0
    // Let the last fine surface veins flatten into the wet coating
    // before any drops break away from it.
    if (t < 8.57) {
      for (const p of this.paths) {
        if (t > p.t0 && t < p.t2 + 0.23) this.bloom(p, t)
      }
    }
    this.g.setDrawRange(0, this.i)
    if (!this.v) return false
    if (this.v > this.interleaved.count) throw Error('Filament capacity exceeded')
    this.interleaved.clearUpdateRanges()
    this.interleaved.addUpdateRange(0, this.v * 6)
    this.faces.clearUpdateRanges()
    this.faces.addUpdateRange(0, this.i)
    this.faces.needsUpdate = this.interleaved.needsUpdate = true
    return true
  }
  // Keep a line's points outside the head, clearing it by the tube's own radius, unless the point
  // rides on the head itself (strands grown on the face). Points are moved out along the
  // ellipsoid's radius with a soft knee, so a strand bends round the head instead of folding.
  keepOut(line, count, free) {
    const h = this.head
    if (!h) return
    const e = h.inverse.elements, u = h.unit.elements
    for (let k = 0; k < count * 4; k += 4) {
      const share = typeof free === 'number' ? free : free[k >> 2]
      if (share <= 0.01) continue
      const x = line[k], y = line[k + 1], z = line[k + 2]
      const ux = e[0] * x + e[4] * y + e[8] * z + e[12],
        uy = e[1] * x + e[5] * y + e[9] * z + e[13],
        uz = e[2] * x + e[6] * y + e[10] * z + e[14]
      const d = sqrt(ux * ux + uy * uy + uz * uz)
      const clear = 1 + (1.15 * line[k + 3] + 3) / h.radius, knee = 0.12
      if (d >= clear + knee || d < 1e-6) continue
      // smooth maximum of d and the clearance
      const want = 0.5 * (d + clear + sqrt((d - clear) * (d - clear) + knee * knee))
      const sc = 1 + share * (want / d - 1)
      const vx = ux * sc, vy = uy * sc, vz = uz * sc
      line[k] = u[0] * vx + u[4] * vy + u[8] * vz + u[12]
      line[k + 1] = u[1] * vx + u[5] * vy + u[9] * vz + u[13]
      line[k + 2] = u[2] * vx + u[6] * vy + u[10] * vz + u[14]
    }
  }
  sweep(line, count, sides, beat, ripple) {
    if (this.head) {
      if (line === this.rail) this.keepOut(line, count, this.free)
      else this.keepOut(line, count, this.freeMean ?? 1) // a branch: as free as the strand it leaves
    }
    const buf = this.interleaved.array,
      idx = this.faces.array,
      ring = this.circles[sides]
    let ux = 0.14,
      uy = 0.05,
      uz = 0.98
    let v = this.v,
      i = this.i
    for (let k = 0; k < count * 4; k += 4) {
      const l = max(0, k - 4),
        h = min(k + 4, 4 * count - 4)
      let dx = line[h] - line[l],
        dy = line[h + 1] - line[l + 1],
        dz = line[h + 2] - line[l + 2]
      const inv = 1 / sqrt(dx * dx + dy * dy + dz * dz + 1e-12)
      dx *= inv
      dy *= inv
      dz *= inv
      const taper = max(-1.4, min(1.4, (line[h + 3] - line[l + 3]) * inv))
      let vx = dy * uz - dz * uy,
        vy = dz * ux - dx * uz,
        vz = dx * uy - dy * ux
      const w = 1 / sqrt(vx * vx + vy * vy + vz * vz + 1e-16)
      vx *= w
      vy *= w
      vz *= w
      ux = vy * dz - vz * dy
      uy = vz * dx - vx * dz
      uz = vx * dy - vy * dx
      const m = ripple * sin(0.069 * k + beat),
        n = ripple * cos(0.098 * k - 0.77 * beat)
      const first = v
      for (let j = 0; j < sides; j++, v++) {
        const co = ring[j][0],
          si = ring[j][1],
          a = v * 6
        const r = line[k + 3] * (1 + m * (co * co * 4 - 3) * co + n * 2 * co * si)
        const x = co * ux + si * vx,
          y = co * uy + si * vy,
          z = co * uz + si * vz
        buf[a] = line[k] + x * r
        buf[a + 1] = max(0.4, line[k + 1] + y * r)
        buf[a + 2] = line[k + 2] + z * r
        buf[a + 3] = x - taper * dx
        buf[a + 4] = y - taper * dy
        buf[a + 5] = z - taper * dz
        if (!k) continue
        const next = j === sides - 1 ? first : v + 1
        idx[i++] = v - sides
        idx[i++] = next - sides
        idx[i++] = v
        idx[i++] = v
        idx[i++] = next - sides
        idx[i++] = next
      }
    }
    this.v = v
    this.i = i
  }
  bloom(p, t) {
    const { kind, points: a, t0, t1, t2, width, offset, stride, count } = p
    const span = t1 - t0,
      u = (t - t0) / span,
      release = (t - t1) / (t2 - t1)
    const flying = kind === 2
    const run = flying ? 0.29 * clamp(u) + 0.335 * smooth(u, 0, 0.43) + 0.375 * smooth(u, 0.42, 1) : clamp(u)
    const tail = flying ? arcTail(release) : 0
    if (tail >= 0.999) return
    const n = 1 + Math.ceil((count - 1) * run)
    if (n < 3) return
    const wave = t * 6.93 + offset,
      latch = smooth(t, t1 - 0.14, t1 + 0.14)
    const volume = width * smooth(u, 0, 0.09) * (flying
      ? 1.092 * (1 - smooth(tail, 0.89, 1))
      : 1.03 * (1 - smooth(t, t2 - 0.36, t2 + 0.23)) * (1 - smooth(t, 8.35, 8.57)))
    const pull = smooth(tail, 0, 0.051)
    const rail = this.rail
    for (let j = 0; j < n; j++) {
      const material = min(j / (count - 1), run)
      const s = advect(material, tail)
      const age = span * (run - s)
      const q = 4 * j,
        b = min(count - 2, floor(s * (count - 1))) * stride
      const f = s * (count - 1) - b / stride
      let x = a[b] + f * (a[b + stride] - a[b])
      let y = a[b + 1] + f * (a[b + stride + 1] - a[b + 1])
      let z = a[b + 2] + f * (a[b + stride + 2] - a[b + 2])
      const body = sin(s * PI),
        tip = exp(-8 * age) * (1 - latch)
      const spiral =
        sin(27 * s - wave + 1.6 * sin(8 * s + offset)) +
        0.5 * cos(44 * s + wave) +
        0.22 * sin(94 * s - wave * 1.72)
      let radius = volume * (0.94 + 0.14 * spiral + 0.15 * cos(s * 12 - wave * 0.6))
      if (flying) {
        // The guide relaxes toward the surface as liquid runs along it.
        // Keep most of the bow until the tail has cleared its apex.
        const lift = (1 - 0.32 * smooth(tail, 0, 0.85) - 0.2 * smooth(tail, 0.65, 1)) * smooth(u, 0, 0.08)
        const kick = lift * (1 + 0.094 * latch * sin(15 * release) * exp(-5 * max(release, 0)))
        const curl = lift * width * (0.72 * body + 1.26 * tip)
        x +=
          kick * (a[b + 3] + f * (a[b + stride + 3] - a[b + 3]) - x) +
          curl * (sin(16 * s + wave) + 0.48 * spiral)
        y +=
          kick * (a[b + 4] + f * (a[b + stride + 4] - a[b + 4]) - y) +
          curl * (cos(11 * s - wave) + 0.34 * spiral)
        z +=
          kick * (a[b + 5] + f * (a[b + stride + 5] - a[b + 5]) - z) +
          curl * (sin(13 * s + 0.8 * wave) + 0.46 * cos(17 * s - wave))
        // A rounded slug follows the pinching root. The faster leading
        // bulge and surface ripples all run in the direction of the tip.
        const behind = s - tail
        const rear = bell((behind - 0.085) * 19)
        const slug = bell((s - 0.68 - tail * 0.94) * 7)
        const surge = bell((s - 0.16 - tail * 1.36) * 10)
        radius *= (0.75 + 0.51 * bell((s - 0.92 * u + 0.19) * 6) +
          latch * (0.43 * slug + 0.32 * surge) + 0.61 * pull * rear) * (0.48 + 0.52 * lift)
        radius *= (1 + 0.43 * bell(s * 9)) * (1 - 0.41 * bell((1 - s) * 8))
        radius *= 1 - pull * (1 - smooth(behind, 0, 0.077))
        radius *= 1 - 0.61 * tip + 0.31 * bell((age - 0.027) * 41) * (1 - latch)
        // Leave clearance even at the outermost excursion of a loose bundle.
        const edge = min(1, 833 / sqrt(x * x + z * z + 1))
        x *= edge
        z *= edge
      } else {
        const twitch = width * (0.39 + 0.68 * tip)
        x += twitch * sin(17 * s + wave)
        y += twitch * spiral
        z += twitch * cos(23 * s - wave)
        radius *=
          (1.03 + 0.32 * bell((age - 0.27) * 6)) * (1 - 0.72 * smooth(age, 0.38, 1.25)) * (1 - 0.84 * tip)
      }
      rail[q] = x
      rail[q + 1] = y
      rail[q + 2] = z
      // An arc through the air keeps clear of the head along all of it but where it latches on at
      // its ends; a vein grown on the skin stays wherever it rides on the head.
      if (flying) this.free[j] = clamp(min(s, 1 - s) / 0.06)
      else if (p.headShare) {
        const g = b / stride
        this.free[j] = 1 - (p.headShare[g] + f * (p.headShare[min(g + 1, count - 1)] - p.headShare[g]))
      } else this.free[j] = 1
      const taper = flying ? 0.032 - 0.023 * latch : 0.032
      rail[q + 3] = radius * (0.005 + 0.995 * smooth(run - s, 0, taper))
    }
    // Filter high-curvature joins, preserving the two attachment points.
    if (flying)
      for (let k = 4; k < (n - 1) * 4; k += 4)
        for (let a = k; a < k + 3; a++) rail[a] += 0.182 * (rail[a - 4] + rail[a + 4] - 2 * rail[a])
    let free = 0
    for (let j = 0; j < n; j++) free += this.free[j]
    this.freeMean = free / n
    this.sweep(rail, n, flying ? 13 : kind ? 7 : 4, wave, flying ? 0.146 : 0.09)
    if (!flying) return
    const branch = this.branch
    // Unravelling strands leave narrow air gaps through the thick cables.
    const gap = 1 - smooth(tail, 0.04, 0.88)
    for (let j = 0; j < 11; j++) {
      const seed = offset + j * 16.473
      const start = j < 4 ? 0 : floor(0.62 * count * random(seed))
      const end = j < 4 ? count - 1 : min(count - 1, start + floor((0.19 + 0.47 * random(seed + 1)) * count))
      const last = min(n - 1, end)
      if (last - start < 5) continue
      const gauge = j < 2 ? 0.49 : j < 5 ? 0.23 : 0.067 + 0.105 * random(seed + 2)
      const throwDist = volume * (j < 2 ? 0.22 : 1 + 2.57 * random(seed + 11))
      const steps = last - start
      for (let b = 0; b <= steps; b++) {
        const k = min(last, start + Math.round(((last - start) * b) / steps)),
          q = k * 4,
          h = b * 4
        const s = advect(k / (count - 1), tail),
          u = (k - start) / (end - start),
          tension = sin(PI * u)
        const beat = sin(seed + s * 23 - wave)
        const angle =
          seed + (j % 2 ? 1 : -1) * (s * 9.2 - wave * 0.29 + 0.71 * beat + 0.18 * sin(32 * s + wave))
        const r = rail[q + 3]
        const reach = 0.69 * r + throwDist * tension * gap * (0.8 + 0.17 * beat) * smooth(run - s, 0, 0.135)
        let x = rail[q] + reach * cos(angle),
          z = rail[q + 2] + reach * sin(angle)
        const edge = min(1, 943 / sqrt(x * x + z * z + 1))
        branch[h] = x * edge
        branch[h + 1] = rail[q + 1] + reach * (0.68 * cos(0.9 * angle + seed) + 0.23 * beat)
        branch[h + 2] = z * edge
        branch[h + 3] =
          r *
          gauge *
          (1 + 0.34 * sin(seed + 39 * s - wave * 1.2) + 0.51 * (1 - tension) ** 4) *
          smooth(1 - u, 0, 0.098)
      }
      this.sweep(branch, steps + 1, j < 2 ? 7 : 5, seed + wave, 0.103)
    }
    // Slender bridges stretch across the opening until tension draws them in.
    for (let j = 0; j < 4; j++) {
      const seed = offset + j * 7.821,
        s = 0.22 + 0.57 * random(seed + 4)
      const lock = smooth(run, s, s + 0.14) * gap
      if (lock < 0.01) continue
      const k = floor(s * (count - 1)) * 4
      const contact = advect(s - 0.17 + random(seed) * 0.28, tail)
      // Interpolate the moving contact to keep the fine bridges from
      // hopping from one skin sample to the next as the tail advances.
      const lookup = contact * (count - 1)
      const lower = min(count - 2, floor(lookup)), h = lower * stride
      const f = lookup - lower
      const tx = a[h]     + f * (a[h + stride]     - a[h])
      const ty = a[h + 1] + f * (a[h + stride + 1] - a[h + 1])
      const tz = a[h + 2] + f * (a[h + stride + 2] - a[h + 2])
      const w = volume * (j % 2 ? 0.051 : 0.121) * lock
      const phase = sin(wave * 0.82 + seed)
      for (let i = 0; i < 20; i++) {
        const u = i / 19,
          l = u * lock,
          mid = sin(PI * l),
          b = i * 4
        const bow = mid * width * (phase * 1.07 + 0.21 * sin(21 * l + wave) + 0.18 * cos(28 * l - wave))
        branch[b] = rail[k] + l * (tx - rail[k]) + bow * cos(seed)
        branch[b + 1] =
          rail[k + 1] + l * (ty - rail[k + 1]) + bow * 0.37 - mid * width * (1.44 + 0.72 * phase)
        branch[b + 2] = rail[k + 2] + l * (tz - rail[k + 2]) + bow * sin(seed)
        branch[b + 3] =
          w *
          (0.82 +
            2.47 * (1 - mid) ** 3 +
            1.49 * bell((u - 0.4 - 0.34 * phase) * 8) +
            0.23 * sin(24 * l + seed)) *
          smooth(u, 1, 0.87)
      }
      this.sweep(branch, 20, 5, wave, 0.066)
    }
    // A few free beads detach, arc outwards, then break up into the haze.
    for (let j = 0; j < 51; j++) {
      const seed = offset + j * 3.852,
        s = 0.13 + random(seed + 1) * 0.79
      const age = (run - s) * span + max(0, t - t1)
      if (age <= 0 || age >= 0.81) continue
      const k = 4 * floor((count - 1) * s),
        life = sin((age * PI) / 0.81)
      const r = volume * (0.029 + 0.101 * random(seed) ** 2) * life
      if (r < 0.73) continue
      const reach = volume * (0.57 + random(seed + 3) * 4.43) * life
      const x = rail[k] + reach * cos(seed),
        z = rail[k + 2] + reach * sin(seed)
      const y = rail[k + 1] + reach * sin(seed * 7) - age * age * 249
      if (y < r || x * x + z * z > 968 ** 2) continue
      for (let i = 0; i < 5; i++) {
        branch[i * 4] = x
        branch[i * 4 + 1] = y - r * 1.43 * cos((i * PI) / 4)
        branch[i * 4 + 2] = z
        branch[i * 4 + 3] = r * sin((i * PI) / 4)
      }
      this.sweep(branch, 5, 5, 0, 0)
    }
  }
}

export async function createSpecimen(scene, model = 'akella') {
  const portrait = model !== 'venus'
  const [{ g, paths }, maps, skeleton] = await Promise.all([
    readSpecimen(portrait),
    portrait ? portraitMaps() : null,
    portrait ? loadRig() : null,
  ])
  const clock = { value: 0, fall: { value: -30 }, front: { value: new THREE.Vector4() } }
  const strands = new Bundles(paths)
  const material = makeMaterial(false, clock, maps)
  const body = skeleton ? new THREE.SkinnedMesh(g, material) : new THREE.Mesh(g, material)
  const growth = new THREE.Mesh(strands.g, makeMaterial(true, clock))
  const group = new THREE.Group()
  group.name = 'Specimen 07'
  body.name = portrait ? '07 / Akella' : '07 / porcelain, gauze and biomass'
  growth.name = '07 / suspended biomass'
  group.add(body, growth)
  if (portrait) group.position.set(0, 0.36, 0)
  else group.position.set(0.038, 0.36, -0.011)
  group.scale.setScalar(scale)
  group.rotation.y = portrait ? 0.232 : -0.134
  body.customDepthMaterial = depthMaterial(clock)
  // The rig binds to the baked pose. The collapse is seeded from the shape
  // the figure holds when it falls, the transit from the opening stance.
  const rig = skeleton && createRig(group, body, paths, skeleton)
  const collapse = createCollapse(group, body, growth.material, rig?.bodyAt(finalPose()))
  const transit = createTransit(group, body, clock, rig?.bodyAt(startPose()))
  // Keep the skeleton after the specimen's visible parts in the child list.
  if (rig) group.add(rig.holder)
  group.userData.rig = rig
  group.userData.paths = paths
  group.userData.clock = clock
  body.castShadow = body.receiveShadow = growth.castShadow = growth.receiveShadow = true
  scene.add(group)
  function update(time) {
    const seconds = phase(time)
    const returning = seconds >= CHARGE
    clock.fall.value = returning ? -30 : fallTime(seconds)
    body.visible = fallTime(seconds) < 1.94 || seconds >= LOCK
    collapse(seconds)
    transit(seconds)
    // Start below the first path birth (0.38), then ease back onto the
    // existing clock by the knee shot, preserving face and finish timing.
    const t = returning ? 0 : max(0, seconds) * 0.311 + 0.93 * smooth(seconds, 0, 7)
    clock.value = min(t, 8.68) + max(0, t - 8.68) * 0.16
    rig?.apply(poseAt(seconds))
    strands.head = rig?.headShape ?? null
    growth.visible = strands.update(t)
  }
  update(0)
  return update
}
