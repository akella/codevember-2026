import * as T from 'three'
import { SUN } from './room.js'
import { V, PI, rng, canvasMap } from './build.js'

export async function loadGrid() {
  const response = await fetch(T.DefaultLoadingManager.resolveURL('./indirect.dat'))
  if (!response.ok) throw Error('Missing irradiance grid')
  const file = new Uint8Array(await response.arrayBuffer())
  const data =
    file.length === 60 * 22 * 360 * 4
      ? file
      : new Uint8Array(
          await new Response(
            new Blob([file]).stream().pipeThrough(new DecompressionStream('gzip')),
          ).arrayBuffer(),
        )
  const grid = new T.Data3DTexture(data, 60, 22, 360)
  grid.format = T.RGBAFormat
  grid.type = T.UnsignedByteType
  grid.minFilter = grid.magFilter = T.LinearFilter
  grid.needsUpdate = true
  return grid
}

// Six irradiance lobes in a single volume. Offset the lookup into free space
// so geometry on the boundary of a wall doesn't sample the adjoining cell.
const field = /* glsl */ `
uniform highp sampler3D field;
vec3 lobe(vec3 uvw,float side){
  vec3 a=texture(field,vec3(uvw.xy,(uvw.z+side)/6.)).rgb;
  return a*a*5.;
}
vec3 sampleField(vec3 p,vec3 n){
  vec3 uvw=clamp((p+vec3(7.5,0.,7.5)+n*.135)/vec3(15.,5.5,15.),vec3(.00834,.02274,.00834),vec3(.99166,.97726,.99166));
  vec3 s=step(n,vec3(0.));
  vec3 c=n.x*n.x*lobe(uvw,s.x)+n.y*n.y*lobe(uvw,2.+s.y)+n.z*n.z*lobe(uvw,4.+s.z);
  return c;
}
`
export function lightSurfaces(scene, grid, slab, reflection, mirrorVP) {
  const used = new Set()
  scene.traverse((obj) => {
    const m = obj.material
    if (!m?.isMeshStandardMaterial || used.has(m)) return
    used.add(m)
    const floor = obj === slab,
      hero = m.name.startsWith('07 /')
    const orig = m.onBeforeCompile.bind(m),
      id = m.customProgramCacheKey()
    m.customProgramCacheKey = () => id + (floor ? 'floor' : hero ? 'hero' : 'room')
    m.onBeforeCompile = (s, renderer) => {
      orig(s, renderer)
      s.uniforms.field = { value: grid }
      s.fragmentShader =
        field +
        s.fragmentShader.replace(
          '#include <lights_fragment_maps>',
          `
       vec3 worldP=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
       vec3 worldN=inverseTransformDirection(geometryNormal,viewMatrix);
       vec3 bounce=sampleField(worldP,worldN);
       #include <lights_fragment_maps>
       iblIrradiance=bounce*1.84+vec3(.044,.064,.081);
       radiance*=${hero ? '1.28' : 'clamp(.35+.66*dot(bounce,vec3(.29,.57,.14)),.22,.94)'};
     `,
        )
      if (!floor) return
      s.uniforms.mirror = { value: reflection.texture }
      s.uniforms.mirrorVP = { value: mirrorVP }
      s.fragmentShader =
        'uniform sampler2D mirror;uniform mat4 mirrorVP;\n' +
        s.fragmentShader.replace(
          '#include <lights_fragment_end>',
          `
       vec4 proj=mirrorVP*vec4(worldP,1.);
       vec2 st=proj.xy/proj.w*.5+.5;
       float hasMirror=smoothstep(0.,.045,min(min(st.x,st.y),min(1.-st.x,1.-st.y)));
       vec2 duv=worldN.xz*mix(.075,.22,material.roughness);
       vec3 reflected=textureLod(mirror,st+duv,clamp(material.roughness*6.-.36,0.,5.5)).rgb;
       float layer=1.-smoothstep(.31,.95,material.roughness);
       radiance=mix(radiance,reflected,hasMirror*(.25+.75*layer));
       #include <lights_fragment_end>
     `,
        )
    }
  })
}

export function lights(scene) {
  const sun = new T.DirectionalLight(new T.Color(9.3, 4.72, 1.92), 1)
  sun.position
    .copy(SUN)
    .multiplyScalar(22)
    .add(V(0, 1.62, 0))
  sun.target.position.y = 1.62
  sun.castShadow = true
  Object.assign(sun.shadow.camera, { left: -8.8, right: 8.8, top: 7.3, bottom: -7.3, near: 8, far: 36 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.mapSize.set(3072, 3072)
  sun.shadow.bias = -0.00018
  sun.shadow.normalBias = 0.009
  sun.shadow.radius = 2.45
  scene.add(sun, sun.target)
  function lamp(x, y, z, c, I, d) {
    let bulb = new T.PointLight(c, I, d, 2)
    bulb.position.set(x, y, z)
    scene.add(bulb)
  }
  lamp(0.28, 2.78, 0.51, 0xb9e7ff, 0.94, 3.85)
  lamp(-0.31, 0.45, -0.44, 0x9adbff, 0.41, 2.7)
  lamp(0.13, 2.08, -0.71, 0xbbfaff, 0.57, 2.52)
  lamp(2.92, 2.16, -5.66, 0xffba75, 2.89, 3.38)
  lamp(-3.64, 3.97, 3.56, 0xc5f4ff, 4.3, 6.1)
  lamp(4.79, 3.91, 0.13, 0xc5eeff, 6.2, 6.3)
  return sun
}

export function capture(renderer, scene) {
  const cube = new T.WebGLCubeRenderTarget(384, {
    type: T.HalfFloatType,
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
  })
  const probe = new T.CubeCamera(0.06, 155, cube)
  probe.position.set(0, 1.67, 0)
  const body = scene.getObjectByName('Specimen 07')
  body.visible = false
  probe.update(renderer, scene)
  body.visible = true
  const pmrem = new T.PMREMGenerator(renderer)
  scene.environment = pmrem.fromCubemap(cube.texture).texture
  pmrem.dispose()
  scene.environmentIntensity = 1
  return cube.texture
}
export function addGlass(scene, env) {
  const r = rng(765)
  const markings = canvasMap(4096, 1536, (c, w, h) => {
    c.fillStyle = '#000'
    c.fillRect(0, 0, w, h)
    // Red stores condensation, green stores the fired-in scale.
    for (let i = 0; i < 1550; i++) {
      let x = r(0, w),
        y = r() ** 4 * h,
        d = r(1, 34)
      const g = c.createLinearGradient(x, y, x, y + d * 9)
      g.addColorStop(0, 'rgba(255,0,0,' + r(0.02, 0.26) + ')')
      g.addColorStop(1, 'rgba(255,0,0,0)')
      c.fillStyle = g
      c.fillRect(x, y, d * r() ** 4, d * 9)
    }
    for (let j = 0; j < 14200; j++) {
      c.fillStyle = 'rgba(255,0,0,' + r(0.07, 0.81) + ')'
      c.beginPath()
      c.arc(r() * w, r() * h, r(0.24, 2.11), 0, 2 * PI)
      c.fill()
    }
    for (let i = 0; i < 4; i++) {
      c.fillStyle = '#00ff00'
      const x = [810, 1515, 2550, 3422][i]
      for (let j = 0; j <= 100; j++) {
        c.fillRect(x, 1374 - j * 12, j % 5 === 0 ? 24 : 10, 1.8)
        if (j % 10 === 0) {
          c.font = 'bold 14px monospace'
          c.fillText(String(j * 25), x + 31, 1379 - j * 12)
        }
      }
      c.font = 'bold 19px monospace'
      c.fillText('V  /  07   +   2.5 m', x, 145)
      c.fillRect(x, 155, 160, 2)
      c.font = 'bold 14px monospace'
      c.fillText('НЕ ВІДКРИВАТИ', x, 1446)
      for (let j = 0; j < 71; j++) c.fillRect(x + j * 2, 1396, r(1, 2), r(18, 31))
    }
  })
  markings.colorSpace = T.NoColorSpace
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      env: { value: env }, film: { value: markings },
      front: scene.getObjectByName('07 / transit').userData.front,
    },
    vertexShader: `
   varying vec3 P,N;varying vec2 st;
   void main(){
     P=(modelMatrix*vec4(position,1.)).xyz;N=normal;st=uv;
     gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
   }`,
    fragmentShader: `
   uniform samplerCube env;uniform sampler2D film;uniform vec4 front;
   varying vec3 P,N;varying vec2 st;
   void main(){
    vec3 V=normalize(cameraPosition-P);vec2 pat=texture2D(film,st).rg;
    float endFall=exp(-min(st.y,1.-st.y)*26.);
    float smear=pat.x;
    vec3 n=normalize(N+vec3(sin(st.x*398.+st.y*5.),sin(132.*st.y+st.x*98.),0.)*.0018
        +vec3(dFdx(smear),dFdy(smear),0.)*.172);
    vec3 R=reflect(-V,n);
    float f=pow(1.-clamp(dot(n,V),0.,1.),4.);
    vec3 ref=textureCube(env,normalize(R+P*vec3(.113,.17,.113)-vec3(0.,.268,0.)),1.25+smear*3.).rgb;
    // Keep the lamps and windows, damp the dim room: over the black coating
    // that faint image reads as seeing through the figure.
    float lum=dot(ref,vec3(.2126,.7152,.0722));
    ref*=mix(.22,1.,smoothstep(1.2,3.5,lum));
    vec3 tint=vec3(.032,.084,.093);
    float printCol=pat.y*.77;
    float spec=.047+f*.61;
    float opacity=min(.95,.102+.67*f+.22*endFall+smear*.46+printCol);
    vec3 emissive=tint*(.06+f*.27)+spec*min(ref,vec3(5.3))+vec3(.47,.64,.65)*(smear*.27+printCol+.14*endFall);
    if(front.z>0.){
      vec2 height=abs(P.y-.36-front.xy*.0009904);
      float halo=exp(-min(height.x,height.y)*5.);
      vec3 scatter=vec3(.16,.69,1.)*(.014+smear*.68+printCol*.25+f*.3);
      emissive+=scatter*front.z*(halo*(.64+front.w)+front.w*.48);
    }
    gl_FragColor=vec4(emissive/opacity,opacity);
   }`,
  })
  const pane = new T.Mesh(new T.CylinderGeometry(1.075, 1.075, 2.68, 160, 1, true), material)
  pane.position.y = 1.667
  pane.renderOrder = 9
  scene.add(pane)
}
