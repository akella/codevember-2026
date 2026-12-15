import * as T from 'three'
import { PERIOD, TAU, fallTime, CHARGE, LOCK, FORMED, poolLevel } from './cycle.js'
export { poolLevel }

// The plinth is at 360 mm. The grating and drains sit a little lower.
const deck = 0.36
const radius = 1.067

// A height field with analytic gradients. The permanent capillary rise at
// the glass combines with fading pulses at the two initial strand roots.
const surface = /* glsl */ `
uniform float time, growth, level;
uniform float fallAge;
const float charging=${CHARGE};
const float lockTime=${LOCK};
const float formed=${FORMED};
uniform vec2 roots[2];
varying vec3 world;
varying vec2 slope;
varying float wall;

vec3 swell(vec2 p, vec2 k, float phase, float amplitude) {
  float a = dot(p,k)+phase;
  return amplitude * vec3(sin(a),cos(a)*k);
}
vec3 pulse(vec2 p, float since) {
  float r = sqrt(dot(p,p)+.00005);
  float crest = r-.52*since;
  float weight = smoothstep(0.,.32,since)*exp(-2.9*r-14.*crest*crest);
  float phase = 53.*crest+4.8*since;
  float h = .0065*weight*sin(phase);
  float d = .0065*weight*53.*cos(phase)-h*(2.9+28.*crest);
  return vec3(h,d*p/r);
}
vec3 fluid(vec2 p){
  float r=length(p);
  float edge=.008*exp(95.*(r-1.067));
  vec3 f=vec3(edge,95.*edge*p/max(.001,r));
  f+=swell(p,vec2(10.,-8.),-7.*time,.00136);
  f+=swell(p,vec2(-5.,17.),-9.*time+.6,.00093);
  f+=swell(p,vec2(24.,14.),12.*time,.00053);
  f+=swell(p,vec2(-38.,7.),-13.*time,.00024);
  for(int i=0;i<2;i++){
    vec2 q=p-roots[i];
    float s=growth-(i==0?.72:1.49);
    f+=pulse(q,s)+.74*pulse(q,s-1.26)+.49*pulse(q,s-3.10);
    float r0=sqrt(dot(q,q)+.0003);
    // Soft concentric ripples at rest give the otherwise mirror-like
    // surface a little movement even before the player enters.
    float phase=47.*r0-22.*time+float(i)*2.6;
    float wave=.00165*exp(-4.9*r0);
    f+=wave*vec3(sin(phase),(47.*cos(phase)-4.9*sin(phase))*q/r0);
    float lift = exp(-r0*15.)*(.006+.024*smoothstep(0.,.5,s)*(1.-smoothstep(2.8,6.8,s)));
    f+=vec3(lift,-15.*lift*q/r0);
  }
  // Three overlapping impacts from the upper body and reaching hand.
  // Each depression pushes a broad low lip ahead of it. Displacing a
  // continuous surface leaves no free-standing jets at the waterline.
  float dt=fallAge;
  if(dt>.68 && dt<5.6){
    for(int j=0;j<3;j++){
      vec2 origin=j==0 ? vec2(.044,.066) : j==1 ? vec2(.348,.246) : vec2(-.164,-.054);
      float age=dt-(j==0?.845:j==1?1.021:1.215);
      if(age<0.)continue;
      vec2 q=p-origin;
      float d=sqrt(dot(q,q)+.0003);
      vec2 radial=q/d;
      float crest=d-.085-(j==0?1.06:.94)*age;
      float strength=j==0?.098:j==1?.044:.056;
      float amp=strength*smoothstep(0.,.15,age)*exp(-1.87*age);
      float a=amp*exp(-32.*crest*crest);
      float h=cos(16.*crest);
      f+=vec3(a*h,a*(-16.*sin(16.*crest)-64.*crest*h)*radial);
      float lap=age-.23;
      f+=1.52*pulse(q,lap);
      // The recoil is confined to the first impact. A short slosh
      // runs back from the nearest section of the curved glass.
      float back=d-1.035+.77*(age-1.06);
      float b=amp*.71*smoothstep(.72,1.06,age)*exp(-20.*back*back);
      f+=vec3(b*cos(22.*back),b*(-22.*sin(22.*back)-40.*back*cos(22.*back))*radial);
    }
    // Irregular small bulges are part of the surface itself. Their energy
    // dies off quickly as the much shorter remaining column drains.
    for(int i=0;i<17;i++){
      float j=float(i);
      float a=j*2.4+.47*sin(6.5*j);
      vec2 dir=vec2(cos(a),sin(a));
      float age=dt-.91-.027*j-.087*sin(j*5.);
      float flow=smoothstep(0.,.34,age);
      vec2 off=dir*(.139+.104*sin(3.91*j)+.284*flow);
      vec2 q=p-off;
      float k=69.+48.*cos(j*6.7);
      float h=(.097+.057*sin(2.7*j))*smoothstep(0.,.14,age)*(1.-smoothstep(.14,.47,age))
         *(1.-j*.048)*exp(-k*dot(q,q));
      f+=vec3(h,-2.*k*h*q);
      f+=pulse(p-dir*(.466+.215*sin(4.*a)),dt-1.34-.043*j);
    }
  }
  // The field disturbs the oil on ignition and as the rings separate.
  f+=pulse(p,growth-charging)+1.24*pulse(p,growth-lockTime);
  f+=pulse(p-roots[0],growth-formed+.28)+pulse(p-roots[1],growth-formed+.2);
  // Limit the depth of a trough above the shallow solid plinth.
  if(f.x<0.){
    float depth=level-.364;
    float limit=depth/(depth-f.x);
    f*=vec3(limit,vec2(limit*limit));
  }
  return f;
}
void main(){
  vec3 wave=fluid(position.xz);
  slope=wave.yz;
  wall=1.-step(-.01,position.y);
  world=vec3(position.x,mix(level+wave.x,.338,wall),position.z);
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}`

const oil = /* glsl */ `
uniform float time,level,growth;
uniform samplerCube chamber;
uniform sampler2D subject;
uniform mat4 reflectedVP;
varying vec3 world;
varying vec2 slope;
varying float wall;
void main(){
  vec2 p=world.xz;
  float r=length(p);
  vec2 ripple = slope + .0035*cos(p.yx*97.+p.xy*58.-time*15.)
                      + .0027*sin(p.xy*135.-p.yx*51.+time*19.);
  vec3 up=normalize(vec3(-ripple.x,1.,-ripple.y));
  vec3 N=wall>.001?vec3(p.x,0.,p.y)/max(.001,r):up;
  vec3 V=normalize(cameraPosition-world);
  vec3 R=reflect(-V,N);
  float fresnel=.043+.89*pow(1.-clamp(dot(N,V),0.,1.),5.);
  // Correct the room probe for the height of this surface. Reconstruct
  // the two circular luminaires at their actual distance from the hit.
  vec3 dir=R+(world-vec3(0.,1.67,0.))*.127;
  vec3 sky=textureLod(chamber,dir,2.15).rgb;
  float t=(2.984-world.y)/max(.001,R.y);
  float ring=abs(length(p+R.xz*t)-.872);
  float spread=clamp(.042+.58*fwidth(ring),.042,.18);
  float lamp=1.-smoothstep(.012,spread,ring);
  vec3 light=vec3(3.2,4.85,5.3);
  sky+=light*lamp*(.05/spread);
  float crossR=p.x*R.z-p.y*R.x;
  float side=sqrt(max(0.,1.067*1.067*(1.-R.y*R.y)-crossR*crossR));
  float hit=(side-dot(p,R.xz))/max(.001,1.-R.y*R.y);
  float lip=abs(world.y+hit*R.y-.404);
  sky+=light*.72*(1.-smoothstep(.003,.016,lip));
  // The moving figure has its own planar reflection. The displacement
  // goes to zero at the contact point to keep the shoes planted.
  vec3 meanPoint=vec3(world.x,level,world.z);
  vec3 ray=reflect(-normalize(cameraPosition-meanPoint),vec3(0.,1.,0.));
  float reach=clamp(-dot(p,ray.xz)/max(.001,dot(ray.xz,ray.xz)),0.,1.4);
  vec4 proj=reflectedVP*vec4(meanPoint+(R-ray)*reach,1.);
  vec2 uv=proj.xy/proj.w*.5+.5;
  vec4 figure=texture2D(subject,uv);
  vec2 bounds=min(uv,1.-uv);
  float valid=smoothstep(0.,.015,min(bounds.x,bounds.y))*step(wall,.001);
  sky=sky*(1.-valid*figure.a)+valid*figure.rgb;
  vec3 liquid=vec3(.0011,.0022,.0037)+fresnel*min(sky,vec3(12.));
  // Fresnel reflections above already include the moving light rings.
  // A low grazing field also catches the capillary ripples under the emitter.
  if(growth > ${CHARGE} && growth < ${FORMED}+.98){
    float age=growth-${CHARGE};
    float activeField=smoothstep(0.,.62,age)*(1.-smoothstep(${FORMED},${FORMED}+.98,growth));
    float filament=exp(-abs(r-.79+.03*sin(3.*age)+ripple.x*.15)*21.);
    float local=dot(ripple,ripple)*5.+.075;
    liquid+=vec3(.044,.27,.46)*activeField*local*(.72+2.9*filament);
  }
  gl_FragColor=vec4(liquid,1.);
}`

export function createPool(scene, env) {
  const body = scene.getObjectByName('Specimen 07')
  const portrait = body.children[0].name === '07 / Akella'
  const roots = (
    portrait
      ? [
          [-0.199, -0.083],
          [0.198, 0.173],
        ]
      : [
          [-0.313, -0.056],
          [0.2, 0.14],
        ]
  ).map(([x, z]) => {
    const p = new T.Vector3(x, 0, z).applyQuaternion(body.quaternion).add(body.position)
    return new T.Vector2(p.x, p.z)
  })
  const target = new T.WebGLRenderTarget(16, 16, { type: T.HalfFloatType })
  const camera = new T.PerspectiveCamera()
  const reflectedVP = new T.Matrix4()
  const uniforms = {
    time: { value: 0 },
    growth: { value: 0 },
    fallAge: { value: fallTime(0) },
    level: { value: poolLevel(0) },
    roots: { value: roots },
    chamber: { value: env },
    subject: { value: target.texture },
    reflectedVP: { value: reflectedVP },
  }
  // More rings at the outer edge resolve the curved meniscus. A separate
  // row closes the vertical waterline, visible through the glass.
  const profile = [new T.Vector2(radius, -0.047), new T.Vector2(radius, 0)]
  for (let i = 1; i <= 96; i++) profile.push(new T.Vector2(radius * (1 - (i / 96) ** 1.23), 0))
  const mesh = new T.Mesh(
    new T.LatheGeometry(profile, 192),
    new T.ShaderMaterial({
      uniforms,
      vertexShader: surface,
      fragmentShader: oil,
    }),
  )
  mesh.name = '07 / liquid reservoir'
  mesh.geometry.boundingSphere = new T.Sphere(new T.Vector3(0, deck, 0), 1.08)
  scene.add(mesh)
  // A narrow inspection light just above the opaque liquid replaces
  // the view of the submerged diffuser. Its reflection traces the waves.
  const rim = new T.Mesh(
    new T.CylinderGeometry(1.068, 1.068, 0.009, 192, 1, true),
    new T.MeshBasicMaterial({ color: new T.Color(1.5, 2.42, 2.7), side: T.DoubleSide }),
  )
  rim.position.y = 0.404
  scene.add(rim)
  const layer = 1
  body.traverse((o) => {
    if (o.isMesh || o.isPoints) o.layers.enable(layer)
  })
  scene.traverse((o) => {
    if (o.isLight) o.layers.enable(layer)
  })
  const vp = new T.Matrix4(),
    frustum = new T.Frustum(),
    look = new T.Vector3()
  const box = new T.Box3(new T.Vector3(-radius, 0.33, -radius), new T.Vector3(radius, 0.56, radius))
  const surfacePlane = new T.Plane(),
    clip = new T.Vector4(),
    corner = new T.Vector4()
  function draw(renderer, eye, time, seconds) {
    const level = poolLevel(seconds)
    uniforms.time.value = (time * TAU) / PERIOD
    uniforms.growth.value = seconds
    uniforms.fallAge.value = fallTime(seconds)
    uniforms.level.value = level
    vp.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse)
    if (!frustum.setFromProjectionMatrix(vp).intersectsBox(box)) return
    const size = renderer.domElement
    const scale = Math.min(0.6, 960 / Math.max(size.width, size.height))
    target.setSize(Math.ceil(size.width * scale), Math.ceil(size.height * scale))
    camera.copy(eye)
    camera.layers.set(layer)
    camera.position.y = 2 * level - eye.position.y
    camera.up.set(0, 1, 0).applyQuaternion(eye.quaternion)
    camera.up.y *= -1
    eye.getWorldDirection(look)
    look.y *= -1
    camera.lookAt(look.add(camera.position))
    camera.updateMatrixWorld()
    // Oblique near plane excludes submerged soles and the bases of the
    // strands from their own reflection. Leave a few mm for wave troughs.
    surfacePlane.normal.set(0, 1, 0)
    surfacePlane.constant = -level + 0.004
    surfacePlane.applyMatrix4(camera.matrixWorldInverse)
    clip.set(...surfacePlane.normal, surfacePlane.constant)
    corner.set(Math.sign(clip.x), Math.sign(clip.y), 1, 1).applyMatrix4(camera.projectionMatrixInverse)
    clip.multiplyScalar(2 / clip.dot(corner))
    const m = camera.projectionMatrix.elements
    m[2] = clip.x
    m[6] = clip.y
    m[10] = clip.z + 1
    m[14] = clip.w
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    reflectedVP.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    const alpha = renderer.getClearAlpha()
    renderer.setClearAlpha(0)
    renderer.setRenderTarget(target)
    // Reuse the previous sun shadow. A layer-filtered pass must never
    // become the shadow caster set for the full room.
    renderer.shadowMap.needsUpdate = false
    renderer.render(scene, camera)
    renderer.setClearAlpha(alpha)
  }
  return { draw, mesh }
}
