import * as T from 'three'

const worldVS = /* glsl */ `
  varying vec3 P;
  varying vec3 N;
  varying vec3 tint;
  varying vec2 st;
  void main(){
    P=(modelMatrix*vec4(position,1.)).xyz;
    N=mat3(modelMatrix)*normal;
    st=uv;
    tint=color;
    gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
  }
`
const common = /* glsl */ `
  uniform vec3 sol;
  uniform sampler2D clouds;
  const vec3 gold=vec3(1.,.594,.237);
  vec3 scatter(vec3 rad,vec3 p){
    vec3 d=p-cameraPosition;
    vec3 v=normalize(d);
    float c=max(dot(v,sol),0.);
    float trans=exp(-.010*max(length(d)-8.,0.));
    vec3 air=vec3(.714,.831,.98)+gold*(.18+1.2*pow(c,4.)+4.5*pow(c,18.));
    return mix(air,rad,trans)+gold*.43*pow(c,27.);
  }
`
const finish = /* glsl */ `
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`
function atmosphere(group, uniforms) {
  const sky = new T.Mesh(
    new T.SphereGeometry(1, 32, 16),
    new T.ShaderMaterial({
      uniforms,
      side: T.BackSide,
      depthWrite: false,
      vertexShader: /* glsl */ `
      varying vec3 dir;
      void main(){
        dir=position;
        vec4 clip=projectionMatrix*vec4(mat3(viewMatrix)*dir,1.);
        gl_Position=clip.xyww;
      }
    `,
      fragmentShader:
        common +
        /* glsl */ `
      varying vec3 dir;
      void main(){
        vec3 d=normalize(dir);
        float mu=max(0.,dot(d,sol));
        float h=max(d.y,.0);
        vec3 base=mix(vec3(2.30,1.83,1.47),vec3(.27,.650,1.16),1.-exp(-4.8*h));
        base += gold*(.32*mu+2.50*pow(mu,6.)+3.5*pow(mu,28.)+11.*pow(mu,160.));
        vec2 uv=d.xz/(h+.113)*vec2(.228,.31);
        float density=texture2D(clouds,uv).r;
        density+=.24*(texture2D(clouds,uv*3.35).r-.5);
        float shade=texture2D(clouds,uv+sol.xz*.022).r;
        float cover=smoothstep(.45,.75,density)*smoothstep(.008,.20,h);
        vec3 vapour=mix(vec3(.77,.828,.98),vec3(3.26,2.45,1.56),
                        clamp(.87-shade*.9+.40*mu,0.,1.));
        vapour+=gold*(max(.0,.8-shade)*10.*pow(mu,4.)+13.*pow(mu,48.));
        base=mix(base,vapour,cover*.81);
        float r=length(d-sol);
        float disk=1.-smoothstep(.008,.0095,r);
        base+=vec3(1.,.74,.40)*(disk*100.+25.*exp(-r*54.));
        gl_FragColor=vec4(base,1.);
    ` +
        finish,
    }),
  )
  sky.name = 'Atmosphere'
  sky.frustumCulled = false
  sky.renderOrder = 900
  group.add(sky)
}

// Geometry for distant objects is batched once in world coordinates.
function batch() {
  const position = [],
    normal = [],
    uv = [],
    color = [],
    indices = []
  function face(a, b, c, d, tint, rect = [0, 0, 1, 1]) {
    const i = position.length / 3
    const n = new T.Vector3(...b)
      .sub(new T.Vector3(...a))
      .cross(new T.Vector3(...c).sub(new T.Vector3(...a)))
      .normalize()
    position.push(...a, ...b, ...c, ...d)
    for (let k = 0; k < 4; k++) {
      normal.push(n.x, n.y, n.z)
      color.push(...tint)
    }
    const [u, v, U, V] = rect
    uv.push(u, v, U, v, U, V, u, V)
    indices.push(i, i + 1, i + 2, i, i + 2, i + 3)
  }
  function mesh(fragmentShader, uniforms) {
    const geo = new T.BufferGeometry()
    for (const [key, array] of Object.entries({ position, normal, uv, color })) {
      geo.setAttribute(key, new T.Float32BufferAttribute(array, key === 'uv' ? 2 : 3))
    }
    geo.setIndex(indices)
    return new T.Mesh(
      geo,
      new T.ShaderMaterial({
        vertexShader: worldVS,
        fragmentShader:
          common +
          /* glsl */ `
        varying vec3 P;
        varying vec3 N;
        varying vec3 tint;
        varying vec2 st;
      ` +
          fragmentShader +
          finish,
        side: T.DoubleSide,
        uniforms,
        vertexColors: true,
      }),
    )
  }
  return { face, mesh }
}

function grove(group, uniforms, rand) {
  const { face, mesh } = batch()
  const phi = Math.atan2(uniforms.sol.value.x, uniforms.sol.value.z)
  // Gaps along two sightlines let the sun, stacks and farther hills show through.
  for (const [count, ring, spread, mean] of [
    [22, 13, 5, 11.5],
    [54, 19, 10, 12],
    [66, 30, 13, 14],
    [119, 48, 23, 17],
    [146, 74, 12, 15],
  ]) {
    for (let i = 0; i < count; i++) {
      const a = ((i + rand()) * Math.PI * 2) / count,
        r = ring + rand() * spread
      const front = Math.cos(a - phi)
      let species = rand() < 0.82 ? Math.floor(rand() * 4) : rand() < 0.68 ? 4 : 5
      let h = mean * (0.54 + rand() * 0.89)
      if (front > 0.83 && r < 35) h = Math.min(h, 7 + (1 - front) * 24 + rand() * 3)
      if (Math.cos(a - 2.66) > 0.86 && r < 36) h *= 0.58
      const foot = -7 - rand() * 2
      const w = h * (species === 3 ? 0.405 : 0.78) * (0.83 + rand() * 0.43)
      const x = Math.sin(a) * r,
        z = Math.cos(a) * r
      const yaw = a + (rand() - 0.5) * 0.83
      const point = (side, y) => [x + side * w * Math.cos(yaw), foot + h * y, z - side * w * Math.sin(yaw)]
      const u = (species % 3) / 3,
        v = species >= 3 ? 0 : 0.5
      let lo = u + 0.001,
        hi = u + 1 / 3 - 0.001
      if (rand() < 0.5) [lo, hi] = [hi, lo]
      face(
        point(-0.5, 0),
        point(0.5, 0),
        point(0.5, 1),
        point(-0.5, 1),
        [0.61 + rand() * 0.79, rand(), 0.18 + rand() * 0.42],
        [lo, v + 0.001, hi, v + 0.499],
      )
    }
  }
  const trees = mesh(
    /* glsl */ `
    uniform sampler2D canopy;
    void main(){
      vec4 tree=texture2D(canopy,st);
      if(tree.a<.37) discard;
      float y=fract(st.y*2.);
      float transmission=dot(normalize(P-cameraPosition),sol)*.5+.5;
      float light=tree.r*tree.r*3.7*smoothstep(tint.z-.28,1.,y);
      vec3 leaf=mix(vec3(.155,.191,.052),vec3(.62,.377,.073),
                       smoothstep(.42,1.,tree.g*.65+tint.y*.47));
      vec3 shade=vec3(.028,.043,.031)+vec3(.022,.021,.004)*tint.y;
      vec3 L=mix(vec3(.026,.022,.019),shade+leaf*light*(.95+transmission*1.6),tree.b);
      L*=tint.x*mix(.46,1.,smoothstep(-4.,3.,P.y));
      gl_FragColor=vec4(scatter(L,P),1.);
  `,
    uniforms,
  )
  trees.name = 'Birch & alder, succession forest'
  group.add(trees)
}

function institute(group, uniforms, rand) {
  const { face, mesh } = batch()
  const chalk = [0.56, 0.515, 0.46],
    steel = [0.064, 0.06, 0.057],
    oxide = [0.48, 0.12, 0.058]
  let cx = 0,
    cz = 0,
    angle = 0
  const world = (x, y, z) => [
    cx + x * Math.cos(angle) + z * Math.sin(angle),
    y,
    cz - x * Math.sin(angle) + z * Math.cos(angle),
  ]
  function box(x, y, z, w, h, d, ink) {
    const p = (i, j, k) => world(x + w * (i - 0.5), y + h * (j - 0.5), z + d * (k - 0.5))
    const a = p(0, 0, 0),
      b = p(1, 0, 0),
      c = p(1, 1, 0),
      m = p(0, 1, 0)
    const A = p(0, 0, 1),
      B = p(1, 0, 1),
      C = p(1, 1, 1),
      M = p(0, 1, 1)
    face(A, B, C, M, ink)
    face(b, a, m, c, ink)
    face(a, A, M, m, ink)
    face(B, b, c, C, ink)
    face(M, C, c, m, ink)
    face(a, b, B, A, ink)
  }
  face([-125, -7.8, -125], [-125, -7.8, 125], [125, -7.8, 125], [125, -7.8, -125], [0.072, 0.079, 0.035])
  for (const [x, z, a, levels, cols] of [
    [22, -48, -0.21, 7, 12],
    [38, -32, -1.46, 4, 6],
    [-41, 26, 2.35, 6, 13],
    [-65, -16, 0.94, 5, 15],
    [13, 68, 3.2, 8, 18],
    [-11, -80, 0.14, 4, 15],
  ]) {
    cx = x
    cz = z
    angle = a
    const w = cols * 3.36,
      h = levels * 3.28,
      y = h - 8
    box(0, h * 0.5 - 8, 0, w, h, 11, concrete(0.83))
    for (let i = 0; i < levels; i++) {
      const vy = -6.2 + i * 3.28
      box(0, vy - 1.27, 5.61, w, 0.15, 0.63, steel)
      box(0, vy - 1.38, 5.68, w, 0.14, 0.82, chalk)
      for (let j = 0; j < cols; j++) {
        const x = (j + 0.5) * 3.36 - w * 0.5
        box(x, vy, 5.54, 3.08, 2.39, 0.13, [0.085, 0.078, 0.071])
        for (let k = -1; k <= 1; k++) {
          const light = rand() > 0.12 ? 0.04 + rand() * 0.119 : 0.01
          box(x + k, vy, 5.63, 0.925, 2.19, 0.05, [light * 0.83, light, light * 1.23])
        }
        if (rand() < 0.6) box(x, vy + 0.62, 5.7, 3.05, 0.067, 0.089, concrete(0.63))
        if (rand() < 0.05) box(x - 0.79, vy - 0.845, 5.99, 0.87, 0.57, 0.68, concrete(0.57))
      }
    }
    for (let j = 0; j <= cols; j++) box(j * 3.36 - w * 0.5, y - h * 0.5, 5.86, 0.24, h, 0.76, concrete(0.98))
    box(0, y + 0.13, 0, w + 0.5, 0.42, 11.85, steel)
    box(0, y + 0.51, 5.83, w + 0.65, 0.52, 0.23, chalk)
    box(-w * 0.29, y + 1.45, 0, 6, 2.9, 7, concrete(0.62))
    box(-w * 0.29, y + 2.96, 0, 6.36, 0.21, 7.36, steel)
    box(w * 0.5 - 1.62, y - h * 0.5 + 0.81, 5.51, 3.36, h + 1.97, 2.71, concrete(0.66))
    box(w * 0.5 - 1.62, y - h * 0.5 + 0.81, 6.94, 1.21, h + 0.78, 0.11, [0.112, 0.125, 0.123])
    for (let i = 0; i < cols; i++) {
      const X = rand() * w - w * 0.5,
        H = 0.51 + rand() * 3.89
      box(X, y + H * 0.5, 2, 0.24, H, 0.32, steel)
      if (i % 3 === 0) box(X, y + H, 2, 0.49, 0.18, 0.55, steel)
    }
    box(w * 0.22, y + 3, 0, 0.16, 7, 0.15, steel)
    for (let j = 0; j < 5; j++) box(w * 0.22, y + 4.2 + j * 0.56, 0, 3 - j * 0.37, 0.08, 0.14, steel)
  }
  cx = 0
  cz = 0
  angle = 0
  for (const [x, z, h, r] of [
    [-16, -73, 31, 1.49],
    [-21, -76, 27, 1.34],
    [54, 24, 38, 1.94],
  ]) {
    function pipe(y, H, r0, r1, ink) {
      const p = (i, Y, R) => [x + R * Math.sin((i * Math.PI) / 10), Y, z + R * Math.cos((i * Math.PI) / 10)]
      for (let i = 0; i < 20; i++)
        face(p(i, y, r0), p(i + 1, y, r0), p(i + 1, y + H, r1), p(i, y + H, r1), ink)
    }
    const r0 = (i) => r * (1.15 - i * 0.04)
    for (let i = 0; i < 11; i++) {
      const delta = (h + 8) / 11,
        y = -8 + delta * i
      pipe(y, delta, r0(i), r0(i + 1), i % 2 === 0 ? oxide : chalk)
      if (i % 3 === 1) pipe(y, 0.24, r0(i) + 0.39, r0(i) + 0.39, steel)
      box(x + r0(i) + 0.08, y + delta * 0.5, z, 0.12, delta, 0.27, steel)
    }
    pipe(h, 0.27, r0(11) + 0.17, r0(11) + 0.17, steel)
  }
  function concrete(k) {
    return chalk.map((x) => x * k)
  }
  const campus = mesh(
    /* glsl */ `
    void main(){
      float grime=texture2D(clouds,(P.xz+vec2(P.z,P.y-P.z))*.127).r;
      float age=texture2D(clouds,(vec2(P.x+P.z,P.y)*vec2(.34,.024))).r;
      vec3 L=vec3(.52,.60,.71)+gold*2.45*max(0.,dot(N,sol));
      float ao=smoothstep(-6.,14.,P.y);
      L*=mix(.46,1.,ao)*(.48+.39*grime+.50*age);
      gl_FragColor=vec4(scatter(tint*L,P),1.);
  `,
    uniforms,
  )
  campus.name = 'District heating plant & research campus'
  group.add(campus)
}

export function addExterior(scene) {
  const group = new T.Group()
  group.name = 'Exterior'
  const loader = new T.TextureLoader()
  const map = (name) => loader.load(import.meta.env.BASE_URL + 'exterior-' + name)
  const canopy = map('canopy.webp'),
    clouds = map('clouds.jpg')
  clouds.wrapS = clouds.wrapT = T.RepeatWrapping
  const uniforms = {
    sol: { value: new T.Vector3(-0.71, 0.34, -0.62).normalize() },
    canopy: { value: canopy },
    clouds: { value: clouds },
  }
  let seed = 699
  function rand() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  atmosphere(group, uniforms)
  institute(group, uniforms, rand)
  grove(group, uniforms, rand)
  scene.add(group)
  return group
}
