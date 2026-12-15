import * as T from 'three'
import { MeshSurfaceSampler } from 'three/addons/math/MeshSurfaceSampler.js'
import { rng, TAU } from './build.js'
import { CHARGE, LOCK, FORMED, CLEAR, ease } from './cycle.js'

// Local millimetres. Both emitters focus on the sternum. On the return
// pass the two moving planes also bound the solid part of the portrait.
const focus = 1360
export function transitAt(t) {
  const field = ease(CHARGE, CHARGE + 0.76, t) * (1 - ease(FORMED, CLEAR, t))
  const flash = Math.exp(-(((t - LOCK) / 0.146) ** 2))
  const sweep = ease(LOCK - 0.04, FORMED, t)
  const close = ease(CHARGE + 0.66, LOCK - 0.04, t)
  const bottom = 85 + (focus - 85) * close - (focus - 77) * sweep
  const top = 2510 + (focus - 2510) * close + (2510 - focus) * sweep
  const aperture = 858 - 294 * close + 261 * sweep + 82 * flash
  return { field, flash, bottom, top, aperture, sweep }
}

// Preserve the alpha channel in the pool's reflected subject buffer.
const additive = {
  transparent: true,
  blending: T.CustomBlending,
  blendSrc: T.OneFactor,
  blendDst: T.OneFactor,
  depthWrite: false,
  forceSinglePass: true,
}
const vertex = /* glsl */ `
varying vec3 local;
void main(){
  local=position;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`
const shared = /* glsl */ `
uniform float seconds, power, burst, aperture, low, high;
varying vec3 local;
const float tau=6.283185307;
const vec3 ice=vec3(.125,.615,1.);
const vec3 core=vec3(.58,.92,1.);
const vec3 fire=vec3(1.,.425,.14);
float hash1(float v) {return fract(sin(mod(v,4096.)*83.71)*3478.118);}
float filament(float d,float w){
  float aa=max(.32,.55*fwidth(d));
  return (1.-smoothstep(0.,w+aa,abs(d)))*min(1.,w/aa);
}
float sectors(float a,float n,float fraction){
  float edge=abs(fract(a*n+.5)-.5)*2.;
  return 1.-smoothstep(fraction-.012,fraction+.012,edge);
}
`
// Radial light travelling across each emitter's plane. A thin cylindrical
// face below keeps the ring visible even when an eye is level with it.
const plane = shared + /* glsl */ `
uniform float side;
void main(){
  vec2 p=local.xz;
  float r=length(p);
  float a=atan(p.y,p.x)/tau + side*.13*seconds;
  float d=r-aperture;
  float leading=sectors(a,3.,.81);
  float contact=filament(d,5.1);
  float edge=filament(d-35.,2.)*sectors(a-.25*side*seconds,9.,.74);
  float inner=filament(d+68.,1.86)*sectors(a*2.+side*seconds*.17,2.,.56);
  float ripple=fract(1.61*seconds+.23*side);
  float echo=filament(r-aperture*(.42+.57*ripple),2.8)*sin(ripple*3.14159);
  float energy=(.3+.7*leading);
  vec3 L=core*(energy*contact*5.4+edge*1.6)+fire*inner*1.4;
  L+=ice*(.33*echo+energy*.38*exp(-abs(d)*.021));
  float rays=pow(.5+.5*sin(71.*tau*a+3.*sin(17.*tau*a)),9.);
  L+=ice*(.04+.07*rays+.25*burst)*(1.-smoothstep(.2,1.,r/aperture));
  gl_FragColor=vec4(L*power,0.);
}`
const band = shared + /* glsl */ `
uniform float side;
void main(){
  float a=atan(local.z,local.x)/tau + side*.13*seconds;
  float y=local.y*side;
  float leading=sectors(a,3.,.81);
  float head=abs(fract(a*3.+.405+.5)-.5);
  float spark=exp(-head*190.);
  float stream=sectors(a-.22*seconds*side,7.,.57);
  float attr=sectors(a+.1*seconds,53.,.24);
  float parallel=filament(y-16.,1.55)*stream+filament(y-24.,1.05)*attr;
  float energy=.17+.83*leading;
  vec3 L=core*(energy*filament(y,5.3)*6.4+spark*exp(-abs(y)*.069)*10.);
  L+=ice*(parallel*2.2+energy*(.84*exp(-abs(y)*.092)+.095*exp(-abs(y)*.026)));
  L+=fire*filament(y+12.,1.41)*sectors(a-.07*side*seconds,5.,.19)*2.7;
  gl_FragColor=vec4(L*power*(1.+burst),0.);
}`

// The vertical light is broken up in azimuth, like dust dragged through
// shafts from a slotted lens. The beams stay fixed in chamber space.
const rays = shared + /* glsl */ `
void main(){
  float a=atan(local.z,local.x)/tau+.5;
  float y=local.y;
  float f=seconds;
  float d=min(abs(y-low),abs(y-high));
  float z=abs(y-1290.);
  float envelope=smoothstep(15.,180.,y)*(1.-smoothstep(2290.,2600.,y));
  float n=floor(a*761.);
  float line=pow(hash1(n),21.)*pow(.5+.5*cos(f*3.+n+.0027*y),4.);
  float wide=pow(.5+.5*cos(tau*(a*21.+sin(11.*a*tau)*.36)+.72*f),5.);
  float fall=exp(-d*.007)+.47*exp(-(1250.-z)*.0045);
  float shafts=(.014+.09*wide+.23*line)*(.074+fall+burst*1.18);
  gl_FragColor=vec4(ice*shafts*power*envelope,0.);
}`

// Area-weighted targets on the original mesh keep the point image recognisable
// from all viewpoints, including its mirrored image in the reservoir.
function atoms(body, uniforms, positions) {
  const random = rng(4952)
  let surface = body
  if (positions) {
    // The stance he is rebuilt in, when the rig moves him from the bake.
    const g = body.geometry.clone()
    g.setAttribute('position', new T.BufferAttribute(positions, 3))
    surface = new T.Mesh(g)
  }
  const sample = new MeshSurfaceSampler(surface).setRandomGenerator(random).build()
  const count = 48000
  const target = new Float32Array(count * 3)
  const source = new Float32Array(count * 4)
  const pos = new T.Vector3()
  for (let i = 0; i < count; i++) {
    sample.sample(pos)
    pos.toArray(target, 3 * i)
    source.set([random(0, TAU), random(), random(), random()], i * 4)
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.BufferAttribute(target, 3))
  g.setAttribute('origin', new T.BufferAttribute(source, 4))
  g.boundingSphere = new T.Sphere(new T.Vector3(0, 1290, 0), 1650)
  const m = new T.ShaderMaterial({
    ...additive,
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec4 origin;
      uniform float seconds,power,burst,low,high;
      varying vec3 energy;
      void main(){
        float f=seconds;
        float h=position.y;
        float side=step(${focus}.0,h);
        float base=mix(65.,2540.,side);
        float a=origin.x;
        float k=origin.y;
        float s=origin.z;
        float q=origin.w;
        float radius=mix(460.,892.,k);
        float arriving=smoothstep(.24+.81*q,1.62+.71*q,f);
        float form=smoothstep(2.33,2.53,f);
        float front=mix(low,high,side);
        float dist=abs(h-front);
        float edge=exp(-.006*dist);
        float inside=step(low,h)*step(h,high);
        float behind=smoothstep(0.,186.,dist)*inside*form;
        float drift=(1.-arriving);
        float angle=a+mix(1.,-1.,side)*drift*(1.16+1.56*k);
        vec3 ray=vec3(cos(angle),0.,sin(angle));
        vec3 anchor=vec3(0.,base,0.)+ray*radius;
        vec3 p=mix(anchor,position,arriving);
        p+=ray*(sin(4.*a+f*4.)*84.*drift+5.*s*(1.-behind));
        p.y+=sin(f*3.5+a)*72.*drift;
        float mote=step(.952,s);
        // Only the less numerous free sparks survive the surface's advance.
        float age=clamp(f-2.35-q*.87,0.,2.);
        vec3 trail=position+ray*min(559.,age*(132.+k*348.));
        trail.y+=age*(530.*k-120.)-age*age*148.;
        p=mix(p,trail,mote*smoothstep(0.,.19,age));
        float light=power*smoothstep(.16+q*.81,.77+q*.87,f);
        light*=.072+.28*arriving+.84*edge+burst*.31;
        light*=mix(1.-behind,mix(1.,.9,behind)*(1.-smoothstep(.36,1.69,age)),mote);
        float flicker=.58+.42*sin(a*33.+f*(8.+5.*s));
        float hot=step(.907,k);
        vec3 tint=mix(vec3(.12,.67,1.),vec3(.68,.91,1.),s);
        tint=mix(tint,vec3(1.,.52,.21),step(.982,s));
        energy=tint*light*(.4+flicker)*(.55+hot*2.89);
        vec4 mv=modelViewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*mv;
        gl_PointSize=clamp((3.9+2.3*hot+3.1*mote)*projectionMatrix[1][1]/max(.3,-mv.z),1.2,14.);
        if(light<.001||p.y<24.||p.y>2560.||length(p.xz)>1010.)gl_Position=vec4(2.,2.,2.,1.);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 energy;
      void main(){
        vec2 d=gl_PointCoord-.5;
        gl_FragColor=vec4(energy*exp(-24.*dot(d,d)),0.);
      }`,
  })
  return new T.Points(g, m)
}

export function createTransit(group, body, clock, positions) {
  const rig = new T.Group()
  rig.name = '07 / transit'
  rig.userData.front = clock.front
  group.add(rig)
  const spill = new T.PointLight(0x6ccdff, 0, 4.7, 2)
  group.add(spill)
  const uniforms = {
    seconds: { value: 0 }, power: { value: 0 }, burst: { value: 0 },
    aperture: { value: 0 }, low: { value: 0 }, high: { value: 0 },
  }
  const cylinder = (r, h) => new T.CylinderGeometry(r, r, h, 192, 1, true)
  const disk = new T.CircleGeometry(1020, 192).rotateX(-Math.PI / 2)
  const strip = cylinder(1, 312)
  function emitter(geometry, fragmentShader, sign) {
    const m = new T.ShaderMaterial({
      ...additive, side: T.DoubleSide, vertexShader: vertex, fragmentShader,
      uniforms: { ...uniforms, side: { value: sign } },
    })
    const mesh = new T.Mesh(geometry, m)
    rig.add(mesh)
    return mesh
  }
  const rings = [1, -1].map(sign => ({
    disk: emitter(disk, plane, sign), band: emitter(strip, band, sign),
  }))
  emitter(cylinder(622, 2530).translate(0, 1290, 0), rays, 1)
  rig.add(atoms(body, uniforms, positions))
  return function animate(t) {
    rig.visible = t > CHARGE && t < CLEAR
    spill.intensity = 0
    clock.front.value.set(-1000, 3300, 0, 0)
    if (!rig.visible) return
    const { bottom, top, field, flash, aperture, sweep } = transitAt(t)
    uniforms.seconds.value = t - CHARGE
    uniforms.power.value = field
    uniforms.burst.value = flash
    uniforms.aperture.value = aperture
    uniforms.low.value = bottom
    uniforms.high.value = top
    const orbit = 2.37 * (t - LOCK)
    spill.position.set(522 * Math.sin(orbit), 0.42 * bottom + 0.58 * top, 598 * Math.cos(orbit))
    spill.intensity = field * (0.58 + 6.5 * flash + 0.93 * (1 - sweep))
    // Stay aligned with the optical plane until the last few centimetres
    // are below the liquid, even on a dry island between wave troughs.
    clock.front.value.set(bottom - 230 * ease(0.74, 1, sweep), top, field, flash)
    for (let i = 0; i < rings.length; i++) {
      const ring = rings[i]
      ring.disk.position.y = ring.band.position.y = i ? top : bottom
      ring.band.scale.set(aperture, 1, aperture)
    }
  }
}
