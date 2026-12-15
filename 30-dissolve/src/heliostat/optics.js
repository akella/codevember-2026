import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { SUN } from './room.js'
import { PERIOD, TAU, LOCK } from './cycle.js'
import { rng } from './build.js'

const vertexShader = `varying vec2 st;
void main(){st=uv;gl_Position=vec4(position.xy,0.,1.);}`
const common = /* glsl */ `
varying vec2 st;
uniform sampler2D image, zMap, lightDepth;
uniform mat4 invP, cam, shadowVP;
uniform vec3 sun;
uniform vec2 texel;
uniform float time;
float hash(vec2 p){return fract(52.982*fract(dot(p,vec2(.06711056,.00583715))));}
vec3 reconstruct(vec2 p){
  vec4 h=invP*vec4(p*2.-1.,texture2D(zMap,p).x*2.-1.,1.);
  return h.xyz/h.w;
}
float sunlight(vec3 p){
 return step(p.z,dot(texture2D(lightDepth,p.xy),vec4(.99609375,.00389099,.0000152,.0000000596)));
}
`

// Half-resolution geometry-aware occlusion and single scattering in the
// same directional shadow volume that produces the shadows on the floor.
const air =
  common +
  /* glsl */ `
void main(){
 vec3 P=reconstruct(st);
 float depth=-P.z;
 vec3 ray=mat3(cam)*P;
 float dist=min(15.,length(ray));
 vec3 dp=normalize(ray)*dist;
 vec3 origin=(shadowVP*cam[3]).xyz;
 vec3 delta=mat3(shadowVP)*dp;
 float j=hash(gl_FragCoord.xy);
 float visibility=0.;
 const int steps=42;
 for(int k=0;k<steps;k++){
  vec3 q=origin+delta*((float(k)+j)/float(steps));
  visibility+=sunlight(q);
 }
 float light=visibility*dist/float(steps);
 float ao=0.;
 if(depth<15.){
  vec3 e=reconstruct(st+vec2(texel.x,0.))-P,w=P-reconstruct(st-vec2(texel.x,0.));
  vec3 n=reconstruct(st+vec2(0.,texel.y))-P,s=P-reconstruct(st-vec2(0.,texel.y));
  vec3 N=normalize(cross(abs(e.z)<abs(w.z)?e:w,abs(n.z)<abs(s.z)?n:s));
  float angle=j*6.283;
  vec2 D=vec2(cos(angle),sin(angle));
  for(int k=0;k<16;k++){
   float f=(float(k)+.55)/16.;
   vec2 d=vec2(invP[1].y/invP[0].x,1.)*D*(.006+.27*f*f)/(2.*invP[1].y*depth);
   vec3 h=reconstruct(st+d)-P;
   float len=length(h);
   ao+=clamp(dot(N,h)/max(len,.0001)-.084-.0015/max(len,.0001),0.,1.)*(1.-smoothstep(.04,.38,len));
   D=mat2(-.73737,.67549,-.67549,-.73737)*D;
  }
  ao=clamp(ao*(3.18/16.),0.,.89);
 }
 gl_FragColor=vec4(ao,light,depth,1.);
}`

// Bilateral reconstruction avoids glowing outlines at depth discontinuities.
const composite =
  common +
  /* glsl */ `
uniform sampler2D haze;
void main(){
 vec3 p=reconstruct(st);float d=length(p);
 vec3 ray=normalize(mat3(cam)*p);
 float g=max(0.,dot(ray,sun));
 vec2 f=vec2(0.);float total=0.;
 for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){
  vec3 pix=texture2D(haze,st+vec2(float(i),float(j))*texel*1.84).rgb;
  float weight=1./(1.+pow(abs(p.z+pix.b)*56./(1.-p.z*.14),2.));
  f+=pix.rg*weight;total+=weight;
 }
 f/=max(1.e-5,total);
 float scatter=.006+.014*pow(g,4.)+.047*pow(g,17.);
 vec3 L=texture2D(image,st).rgb;
 L*=1.-f.x;
 float fog=exp(-min(13.,d)*.023);
 vec3 airlight=vec3(.064,.079,.094);
 vec3 shaft=vec3(1.,.55,.21)*scatter*f.y;
 L=mix(airlight,L,fog)+shaft;
 gl_FragColor=vec4(min(L,vec3(36.)),1.);
}`
const blur = /* glsl */ `
uniform sampler2D img;
uniform vec2 delta;
uniform float first;
varying vec2 st;
vec3 tap(float k){
 vec3 c=texture2D(img,st+delta*k).rgb;
 if(first>.5)c*=smoothstep(.24,1.71,max(c.r,max(c.g,c.b)));
 return c;
}
void main(){
 vec3 c=tap(0.)*.227027+.316216*(tap(-1.3846)+tap(1.3846))+.07027*(tap(-3.2308)+tap(3.2308));
 gl_FragColor=vec4(c,1.);
}`
// A log-average meter adapts faster when turning toward the sun. The two
// single-pixel targets retain history entirely on the GPU.
const meter =
  common +
  /* glsl */ `
uniform sampler2D prevEV;
uniform float deltaTime;
void main(){
 float lum=0.;
 for(int j=0;j<8;j++)for(int i=0;i<12;i++){
   vec2 uv=(vec2(float(i),float(j))+.5)/vec2(12.,8.);
   lum+=log(clamp(dot(texture2D(image,uv).rgb,vec3(.2126,.7152,.0722)),.009,2.));
 }
 float avg=exp(lum/96.);
 float wanted=clamp(pow(.089/avg,.62),.84,2.66);
 float old=texture2D(prevEV,vec2(.5)).r;
 float e=mix(old,wanted,old<.001?1.:1.-exp(-deltaTime*(wanted<old?4.5:2.2)));
 gl_FragColor=vec4(e,0.,0.,1.);
}`
const grade =
  common +
  /* glsl */ `
uniform sampler2D innerGlow,outerGlow,halation;
uniform float ev,aspect,lockPulse;
uniform mat4 oldVP;
uniform sampler2D exposure;
vec3 film(vec3 x) {
 x=max(x,vec3(0.));
 // Luminance-preserving shoulder with softer warm highlights.
 vec3 a=(x*(2.51*x+.03))/(x*(2.43*x+.59)+.14);
 float y=dot(x,vec3(.22,.68,.10));
 float l=(y*(2.51*y+.03))/(y*(2.43*y+.59)+.14);
 a=mix(a,clamp(l*x/(y+.0001),0.,1.),.26);
 a=mix(a,vec3(1.),smoothstep(3.,21.,y)*.71);
 return a;
}
void main(){
 vec2 u=2.*st-1.;
 vec2 v=u*vec2(1.,1./aspect);
 float d=dot(v,v);
 vec2 lens=u*(.5*(1.+d*.088)/(1.+.088*(1.+1./(aspect*aspect))))+.5;
 vec2 off=u*texel*(.16+.85*d);
 vec3 col=texture2D(image,lens).rgb;
 col.r=texture2D(image,lens+off).r;
 col.b=texture2D(image,lens-off).b;
 // Reproject the static room for a short body-camera shutter. Cap the
 // trail so even large pointer movements keep the destination legible.
 vec4 before=oldVP*cam*vec4(reconstruct(lens),1.);
 vec2 motion=(before.xy/max(.1,before.w)*.5+.5-lens)*.36;
 motion/=max(1.,length(motion/texel)/8.);
 if(length(motion/texel)>1.2){
   vec3 trail=vec3(0.);
   for(int i=1;i<=4;i++)trail+=texture2D(image,lens+motion*(float(i)*.25)).rgb;
   col=mix(col,trail*.25,.73);
 }
 col+=texture2D(innerGlow,lens).rgb*.056+texture2D(outerGlow,lens).rgb*.083+texture2D(halation,lens).rgb*vec3(.094,.074,.056);
 // A short horizontal lens response to the brightest parts of the
 // converging rings. Sample the HDR image so that occlusion still works.
 if(lockPulse>.001){
   vec3 streak=vec3(0.);
   for(int i=-16;i<=16;i++){
     float s=float(i)/16.;
     vec2 pos=lens+vec2(.43*s/aspect,0.);
     vec3 lit=texture2D(outerGlow,pos).rgb;
     float cold=max(0.,lit.b-.94*lit.r);
     streak+=smoothstep(.25,1.42,cold)*min(lit,vec3(3.))*exp(-2.7*abs(s));
   }
   col+=lockPulse*streak*vec3(.028,.056,.098);
 }
 col*=exp(-.48*d)*ev*texture2D(exposure,vec2(.5)).r;
 vec3 color=film(col);
 color=mix(color,vec3(dot(color,vec3(.2126,.7152,.0722))),.085);
 color=pow(clamp(color,0.,1.),vec3(.476,.457,.455));
 color=color*vec3(1.023,1.014,1.)+vec3(.002,.013,.02);
 float noise=hash(gl_FragCoord.xy+fract(time)*1343.);
 color+=vec3((noise-.5)*.032);
 gl_FragColor=vec4(color,1.);
}`

const buffer = (params = {}) =>
  new T.WebGLRenderTarget(16, 16, { type: T.HalfFloatType, depthBuffer: false, ...params })
export class Optics {
  constructor(renderer, camera, scene, sun) {
    Object.assign(this, { renderer, camera, scene, sun })
    this.mirror = buffer({ depthBuffer: true, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter })
    this.reflected = camera.clone()
    this.mirrorVP = new T.Matrix4()
    const image = (this.image = buffer({
      depthBuffer: true,
      depthTexture: new T.DepthTexture(16, 16, T.UnsignedIntType),
    }))
    this.air = buffer({ minFilter: T.NearestFilter, magFilter: T.NearestFilter })
    this.combined = buffer()
    this.exposure = [buffer(), buffer()]
    this.exposure.forEach((tex) => tex.setSize(1, 1))
    this.prevVP = new T.Matrix4()
    this.glows = Array.from({ length: 3 }, () => [buffer(), buffer()])
    const uniforms = (this.u = {})
    const entries = {
      image: image.texture,
      zMap: image.depthTexture,
      sun: SUN,
      invP: camera.projectionMatrixInverse,
      cam: camera.matrixWorld,
      haze: this.air.texture,
      shadowVP: sun.shadow.matrix,
      lightDepth: null,
      texel: new T.Vector2(),
      time: 0,
      first: 0,
      delta: new T.Vector2(),
      img: null,
      innerGlow: this.glows[0][1].texture,
      outerGlow: this.glows[1][1].texture,
      halation: this.glows[2][1].texture,
      ev: 1.1,
      lockPulse: 0,
      aspect: 1,
      deltaTime: 0,
      prevEV: null,
      exposure: null,
      oldVP: this.prevVP,
    }
    for (let [k, v] of Object.entries(entries)) uniforms[k] = { value: v }
    const quad = (fs) =>
      new FullScreenQuad(
        new T.ShaderMaterial({
          uniforms,
          fragmentShader: fs,
          vertexShader,
          depthTest: false,
          depthWrite: false,
        }),
      )
    this.meter = quad(meter)
    this.mist = quad(air)
    this.scatter = quad(composite)
    this.blur = quad(blur)
    this.grade = quad(grade)
    this.tick = 0
  }
  resize(w, h) {
    this.renderer.setSize(w, h, false)
    this.image.setSize(w, h)
    this.combined.setSize(w, h)
    this.air.setSize(w >> 1, h >> 1)
    this.mirror.setSize(w >> 1, h >> 1)
    this.glows.forEach(([a, b], i) => {
      for (let target of [a, b]) target.setSize(Math.max(4, w >> (i * 2 + 1)), Math.max(4, h >> (i * 2 + 1)))
    })
    this.u.texel.value.set(1 / w, 1 / h)
    this.u.aspect.value = w / h
    this.tick = 0
  }
  draw(t, slab, refresh = true, dt = 0, growth = 0) {
    const { renderer: r, camera: c, scene, sun, u } = this
    c.updateMatrixWorld()
    const render = (target, quad) => {
      r.setRenderTarget(target)
      if (quad) quad.render(r)
    }
    this.pool.draw(r, c, t, growth)
    r.shadowMap.needsUpdate = refresh
    if (this.tick++ % 2 === 0) {
      const m = this.reflected
      m.copy(c)
      m.position.y *= -1
      m.up.set(0, 1, 0).applyQuaternion(c.quaternion)
      m.up.y *= -1
      let f = c.getWorldDirection(new T.Vector3())
      f.y *= -1
      m.lookAt(f.add(m.position))
      m.updateMatrixWorld()
      this.mirrorVP.multiplyMatrices(m.projectionMatrix, m.matrixWorldInverse)
      render(this.mirror)
      slab.visible = false
      r.render(scene, m)
      slab.visible = true
    }
    render(this.image)
    r.render(scene, c)
    u.lightDepth.value = sun.shadow.map.texture
    u.time.value = t
    u.lockPulse.value = Math.exp(-(((growth - LOCK) / 0.138) ** 2))
    u.image.value = this.image.texture
    render(this.air, this.mist)
    render(this.combined, this.scatter)
    let tex = this.combined.texture
    this.glows.forEach(([a, b], i) => {
      u.img.value = tex
      u.first.value = i === 0 ? 1 : 0
      u.delta.value.set(1.06 / a.width, 0)
      render(a, this.blur)
      u.first.value = 0
      u.img.value = a.texture
      u.delta.value.set(0, 1.06 / b.height)
      render(b, this.blur)
      tex = b.texture
    })
    u.image.value = this.combined.texture
    const [older, newer] = this.exposure
    u.prevEV.value = older.texture
    u.deltaTime.value = dt
    render(newer, this.meter)
    u.exposure.value = newer.texture
    this.exposure.reverse()
    if (this.tick === 1) this.prevVP.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse)
    render(null, this.grade)
    this.prevVP.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse)
  }
}

export function dust(scene, sun) {
  const r = rng(471),
    g = new T.BufferGeometry(),
    pts = []
  for (let i = 0; i < 5400; i++) pts.push(r(-7.2, 7.2), r(0.03, 5.35), r(-7.2, 7.2))
  g.setAttribute('position', new T.Float32BufferAttribute(pts, 3))
  const uniforms = {
    t: { value: 0 },
    lightDepth: { value: sun.shadow.map.texture },
    sm: { value: sun.shadow.matrix },
  }
  const m = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    vertexShader: `
  uniform float t;
  uniform sampler2D lightDepth;uniform mat4 sm;
  varying float L;
  void main(){
   vec3 p=position;
   p+=vec3(.067,.115,.083)*sin(p.yzx*7.+vec3(3.,2.,1.)*t);
   vec3 q=(sm*vec4(p,1.)).xyz;
   float sunlit=step(q.z,dot(texture2D(lightDepth,q.xy),vec4(.99609375,.00389099,.0000152,.0000000596)));
   vec4 v=viewMatrix*vec4(p,1.);
   L=(.04+.8*sunlit)*smoothstep(.26,1.,-v.z);
   gl_Position=projectionMatrix*v;
   gl_PointSize=clamp((4.+4.*fract(position.z*92.))/(-v.z),1.,5.);
  }`,
    fragmentShader: `
  varying float L;
  void main(){float a=1.-smoothstep(.06,.49,length(gl_PointCoord-.5));
  gl_FragColor=vec4(1.35,.98,.54,L*a*.56);}`,
  })
  const points = new T.Points(g, m)
  points.renderOrder = 11
  scene.add(points)
  return (t) => (uniforms.t.value = (t * TAU) / PERIOD)
}
