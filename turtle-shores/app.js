// 2717 Turtle Shores, great room. Concept preview by Arch Studio.
// Path-traced light layers (sky, two suns, practicals, fire) are mixed live with a real-time sun,
// planar floor/glass reflections, a room-captured environment, and an ACES post chain.
import * as THREE from 'three';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { DRACOLoader } from './vendor/DRACOLoader.js';

const Q = new URLSearchParams(location.search);
const CAPTURE = Q.get('capture') === '1';
const SMALL = !CAPTURE && (matchMedia('(pointer:coarse)').matches || Math.min(innerWidth, innerHeight) < 600);
const DURATION = 20, EYE = 1.55;
const SAMPLES = Math.max(1, +(Q.get('spp') || 12));
document.documentElement.classList.toggle('capture', CAPTURE);

const canvas = document.getElementById('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: CAPTURE });
const gl = renderer.getContext();
renderer.toneMapping = THREE.NoToneMapping;
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;      // the grade pass writes display values itself
renderer.autoClear = true; renderer.info.autoReset = false;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.BasicShadowMap; renderer.shadowMap.autoUpdate = false;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 1, 0.08, 60);
camera.rotation.order = 'YXZ';

/* ------------------------------------------------------------------ lighting states */
const C = (r, g, b) => new THREE.Vector3(r, g, b);
const STATES = {
  day:    { sky: 2.30, tint: C(1.00, 1.00, 1.00), sun: 8.5, az: 34, el: 47, sunCol: C(1.00, .93, .84), prac: .10, fire: .8, exp: 2.05, wb: C(1.00, .985, .965), plate: C(1, 0, 0), ext: 1.10, out: .16, bloom: .045, amb: .16 },
  golden: { sky: .92,  tint: C(1.12, .82, .64),   sun: 7.2, az: 11, el: 7.5, sunCol: C(1.00, .66, .42), prac: .24, fire: 1.2, exp: 1.50, wb: C(1.00, .985, 1.08), plate: C(0, 1, 0), ext: 1.00, out: .30, bloom: .07, amb: .13 },
  blue:   { sky: .150, tint: C(.46, .70, 1.25),   sun: 0.0, az: 9,  el: 6,   sunCol: C(1.00, .50, .22), prac: .74, fire: 1.6, exp: 1.66, wb: C(.945, 1.00, 1.15), plate: C(0, 0, 1), ext: .98, out: .50, bloom: .07, amb: .15 },
};
const clone = s => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v.isVector3 ? v.clone() : v]));
function mixState(a, b, t, o) { for (const k in a) { if (a[k].isVector3) o[k].lerpVectors(a[k], b[k], t); else o[k] = a[k] + (b[k] - a[k]) * t; } return o; }
const smooth = (a, b, x) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * x * (x * (6 * x - 15) + 10); };
const light = clone(STATES.day); light.gold = 0;
function tourLight(t, o) {
  if (t < 11.4) { const k = smooth(5, 9.2, t); mixState(STATES.day, STATES.golden, k, o); o.gold = k; }
  else { mixState(STATES.golden, STATES.blue, smooth(11.4, 16.5, t), o); o.gold = 1; }
  return o;
}

/* ------------------------------------------------------------------ shared uniforms */
const LAYERS = 5;
const U = {
  uW: { value: Array.from({ length: LAYERS }, () => new THREE.Vector3()) },
  uSrc: { value: [C(0, 3.0, -3.3), C(-1.2, .4, -.8), C(-.4, 1.6, 2.8), C(-.1, 4.1, 0), C(-2.6, .75, 0)] },
  uAmb: { value: .15 }, uEnvOn: { value: 1 }, uSunDir: { value: C(0, .5, -.8) }, uMirrorPass: { value: 0 }, uFrame: { value: 0 }, uTime: { value: 0 }, uOut: { value: .3 },
  uMir: { value: null }, uMirMat: { value: new THREE.Matrix4() }, uMirOn: { value: 1 }, uPrac: { value: 0 }, uFire: { value: 1 }, uExp: { value: C(1, 1, 1) },
  uPlateMix: { value: C(1, 0, 0) }, uExt: { value: 1 }, uPD: { value: null }, uPG: { value: null }, uPB: { value: null }, uSunTan: { value: .012 },
};
const NOISE = /* glsl */`
  float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
  float h11(float p){ p=fract(p*.1031); p*=p+33.33; p*=p+p; return fract(p); }
  float h21(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
  float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
  float vn3(vec3 p){ float i=floor(p.z),f=fract(p.z); f=f*f*(3.-2.*f); return mix(vn(p.xy+i*17.31),vn(p.xy+(i+1.)*17.31),f); }
`;
const INVT = /* glsl */`
  vec3 invTone(vec3 y){ y=min(y,vec3(.955)); vec3 b=.59*y-.03; vec3 a=2.51-2.43*y; return (b+sqrt(b*b+4.*a*.14*y))/(2.*a); }
`;

/* ---- sun shadow: contact-hardening filter on the raw depth map ---- */
{
  const k = 'shadowmap_pars_fragment', src = THREE.ShaderChunk[k];
  const i = src.indexOf('float getShadow('), j = src.indexOf('vec2 cubeToUV');
  if (i < 0 || j < 0) throw new Error('shadow chunk layout changed');
  THREE.ShaderChunk[k] = src.slice(0, i) + /* glsl */`
  uniform float uSunTan; uniform float uFrame;
  float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 sc ) {
    sc.xyz /= sc.w; sc.z += shadowBias;
    if ( sc.x < 0. || sc.x > 1. || sc.y < 0. || sc.y > 1. || sc.z > 1. ) return 1.;
    float W = shadowRadius;                    // world width of the shadow frustum (m); depth range is 24 m
    float a0 = 6.2831853 * fract(52.9829189*fract(dot(gl_FragCoord.xy + 5.588238*mod(uFrame,64.),vec2(.06711056,.00583715))));
    float zb = 0., n = 0.; float R = max(8.*uSunTan, .012)/W*.6;
    for ( int i = 0; i < 10; i ++ ) { float r = sqrt((float(i)+.5)/10.), a = a0 + float(i)*2.3999632; float d = unpackRGBAToDepth(texture2D(shadowMap, sc.xy + R*r*vec2(cos(a),sin(a)))); if ( d < sc.z ) { zb += d; n += 1.; } }
    if ( n < .5 ) return 1.;
    float pen = clamp((sc.z - zb/n)*24.*uSunTan, .0035, .22)/W, s = 0.;
    for ( int i = 0; i < 18; i ++ ) { float r = sqrt((float(i)+.5)/18.), a = a0*1.7 + float(i)*2.3999632; s += step(sc.z, unpackRGBAToDepth(texture2D(shadowMap, sc.xy + pen*r*vec2(cos(a),sin(a))))); }
    return s/18.;
  }
  ` + src.slice(j);
}

/* ------------------------------------------------------------------ material patching */
function patch(m, atlas, o = {}) {
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, U, { uLM: atlas.tex, uLMs: atlas.scale, uLMpx: { value: atlas.jitter } });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 uv1; varying vec2 vLm; varying vec3 vWP;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvLm=uv1; vWP=(modelMatrix*vec4(transformed,1.)).xyz;');
    let f = s.fragmentShader.replace('#include <common>', /* glsl */`#include <common>
      precision highp sampler2DArray;
      uniform sampler2DArray uLM; uniform vec3 uW[${LAYERS}]; uniform float uLMs[${LAYERS}]; uniform vec3 uSrc[${LAYERS}]; uniform float uLMpx,uAmb,uEnvOn,uMirrorPass,uTime,uOut,uMirOn,uPrac,uFire; uniform vec3 uExp;
      ${m.userData.shadow === false ? 'uniform float uFrame;' : ''}
      uniform sampler2D uMir; uniform mat4 uMirMat; varying vec2 vLm; varying vec3 vWP; ${NOISE}
      vec3 gLm; uniform vec3 uSunDir;
      float sunWin(vec3 p){ // sun enters only through the two glazed openings in the lake wall
        if (p.z < -3.03) return 1.; vec3 q = p + uSunDir*((-3.06-p.z)/min(uSunDir.z,-1e-3)); vec2 a = smoothstep(vec2(-.03),vec2(.03),vec2(2.27-abs(q.x),5.92-q.y)), b = smoothstep(vec2(-.03),vec2(.03),vec2(1.21-abs(q.x-5.15),2.56-q.y));
        return max(a.x*a.y,b.x*b.y*smoothstep(3.30,3.42,p.x)); }`);
    f = f.replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace('getDirectionalLightInfo( directionalLight, directLight );', 'getDirectionalLightInfo( directionalLight, directLight ); directLight.color *= sunWin(vWP);').replace('( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap', '( directLight.visible && receiveShadow && max(directLight.color.r,directLight.color.g) > 1e-4 && dot(geometryNormal,directLight.direction) > 0. ) ? getShadow( directionalShadowMap'));
    f = f.replace('#include <envmap_physical_pars_fragment>', THREE.ShaderChunk.envmap_physical_pars_fragment.replace(
      'vec4 envMapColor = textureCubeUV( envMap, envMapRotation * reflectVec, roughness );', /* glsl */`
      { vec3 bmin=vec3(-3.05,0.,-3.15), bmax=vec3(3.05,6.3,3.05), cp=vec3(.45,2.15,.35);
        if ( all(greaterThan(vWP,bmin-.05)) && all(lessThan(vWP,bmax+.05)) ) { vec3 a=(bmax-vWP)/reflectVec, b=(bmin-vWP)/reflectVec, c=max(a,b); float t=max(.05,min(min(c.x,c.y),c.z)); reflectVec=normalize(mix(vWP+reflectVec*t-cp,reflectVec,.0)); } }
      vec4 envMapColor = textureCubeUV( envMap, reflectVec, roughness );`));
    f = f.replace('#include <lights_fragment_maps>', /* glsl */`
      {
        vec3 nG = inverseTransformDirection(nonPerturbedNormal, viewMatrix), nM = inverseTransformDirection(geometryNormal, viewMatrix);
        vec2 luv = vLm + (vec2(h21(gl_FragCoord.xy+uFrame*3.7),h21(gl_FragCoord.yx+uFrame*7.3+11.))-.5)*uLMpx;
        gLm = vec3(0.);
        for ( int i=0;i<${LAYERS};i++ ) {
          vec3 t = texture(uLM, vec3(luv,float(i))).rgb; t = t*t*t*uLMs[i]; if (i==3) t *= clamp(pow(dot(t,vec3(.3,.55,.15))*3.4+.02,.30),.50,1.12);   /* lamps: pools of light, quieter corners */
          t *= uW[i];
          vec3 L = normalize(uSrc[i]-vWP); float k = 1. + ${(o.rel ?? 1.0).toFixed(2)}*(dot(nM,L)-dot(nG,L));
          gLm += t*clamp(k,.15,2.2);
        }
        ${o.lmGain ? `gLm *= ${o.lmGain.toFixed(3)};` : ''}
        ${o.warm ? `gLm *= mix(vec3(1.), vec3(${o.warm}), smoothstep(.15,.6,uPrac));` : ''}
        ${o.soft ? `{ vec3 e = gLm*uExp; float l = max(e.r,max(e.g,e.b)); gLm *= (l < ${o.soft.toFixed(2)} ? 1. : (${o.soft.toFixed(2)} + (1.-exp(-(l-${o.soft.toFixed(2)})*1.6))*${(o.roll ?? .42).toFixed(2)})/l); }   /* cove light rolls off instead of clipping */` : ''}
        iblIrradiance += gLm*PI;
        float so = clamp(dot(gLm,vec3(.3,.5,.2))/uAmb*1.25,.05,1.);
        vec3 amb = gLm*.75;
        ${o.floor ? /* glsl */`
        vec4 mp = uMirMat*vec4(vWP.x,0.,vWP.z,1.); vec2 mu = mp.xy/mp.w; vec3 mc = vec3(0.); float mw = 0.;
        float vd = length(vViewPosition); mu += (nM.xz-nG.xz)*vec2(.02,.05);
        float a0 = ign(gl_FragCoord.xy+5.588238*mod(uFrame,64.));
        float hgt = clamp(textureLod(uMir,mu,3.).a,0.,4.); float spread = (.010+.055*hgt/(hgt+vd*.45));
        for ( int i=0;i<10;i++ ) { float r = sqrt((float(i)+a0)/10.), a = 6.2831853*a0+float(i)*2.3999632; vec2 of = vec2(cos(a)*.42,sin(a)*1.35)*r*spread*(.55+material.roughness); vec4 s4 = textureLod(uMir,mu+of,1.2); mc += min(s4.rgb,vec3(6.)); mw += 1.; }
        radiance += mix(amb, mc/mw, uMirOn);
        ` : /* glsl */`
        #ifdef USE_ENVMAP
        radiance += mix(amb*2., getIBLRadiance(geometryViewDir, geometryNormal, material.roughness)*so, uEnvOn);
        #else
        radiance += amb;
        #endif
        `}
      }`);
    if (o.transl) f = f.replace('#include <lights_fragment_end>', /* glsl */`#include <lights_fragment_end>
      #if NUM_DIR_LIGHTS > 0
      { float bk = saturate(-dot(geometryNormal, directionalLights[0].direction)); 
        #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
        bk *= getShadow(directionalShadowMap[0],directionalLightShadows[0].shadowMapSize,1.,-.0022,directionalLightShadows[0].shadowRadius,vDirectionalShadowCoord[0]);
        #endif
        reflectedLight.directDiffuse += bk*sunWin(vWP)*directionalLights[0].color*BRDF_Lambert(material.diffuseColor)*${o.transl.toFixed(2)}; }
      #endif`);
    if (o.post) f = f.replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n' + o.post);
    if (o.color) f = f.replace('#include <color_fragment>', '#include <color_fragment>\n' + o.color);
    if (o.emit) f = f.replace('#include <emissivemap_fragment>', o.emit);
    if (o.sheer) f = f.replace('#include <opaque_fragment>', `{ float nv=abs(dot(normal,normalize(vViewPosition))); diffuseColor.a = 1.-pow(1.-${o.sheer.toFixed(2)},1./max(nv,.16)); }\n#include <opaque_fragment>`);
    f = f.replace('#include <opaque_fragment>', `if (vWP.z < -3.24) outgoingLight *= uOut;\n#include <opaque_fragment>\nif (uMirrorPass > .5) gl_FragColor.a = ${o.sheer ? 'gl_FragColor.a' : 'max(vWP.y,.001)'};`);
    s.fragmentShader = f;
  };
  m.customProgramCacheKey = () => JSON.stringify(o) + (m.userData.shadow === false);
  return m;
}

/* ------------------------------------------------------------------ loading */
let done = 0, total = 1; const bar = document.getElementById('bar');
const tick = () => { done++; if (bar) bar.style.transform = `scaleX(${Math.min(1, done / total)})`; };
const maxAniso = renderer.capabilities.getMaxAnisotropy();
async function get(url) { // a dropped connection gets two more tries before the page gives up
  for (let i = 0; ; i++) { try { const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status); return r; } catch (e) { if (i >= 2) throw e; await new Promise(k => setTimeout(k, 300 * (i + 1))); } }
}
async function bitmap(url, opt) { const r = await get(url); return createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none', ...opt }); }
async function tex(url, { srgb = false, repeat = 1, mirror = false } = {}) {
  total++; const b = await bitmap(url, { imageOrientation: mirror ? 'flipY' : 'none' }); const t = new THREE.Texture(b); t.flipY = false;
  t.wrapS = mirror ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping; t.wrapT = mirror ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = Math.min(SMALL ? 4 : 16, maxAniso); t.repeat.setScalar(repeat); t.needsUpdate = true; renderer.initTexture(t); b.close?.(); tick(); return t;
}
/* five light layers per atlas, streamed straight into one RGB8 texture array */
async function lightAtlas(name, scales, jitter = 0) {
  total += LAYERS; const opt = {}; const first = await bitmap(`./assets/lm_${name}_0.webp`); const size = SMALL ? Math.min(1024, first.width) : first.width;
  if (size !== first.width) Object.assign(opt, { resizeWidth: size, resizeHeight: size, resizeQuality: 'high' });
  const t = new THREE.DataArrayTexture(null, size, size, LAYERS); const h = gl.createTexture();
  const put = (i, b) => { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, h); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, size, size, 1, gl.RGBA, gl.UNSIGNED_BYTE, b); renderer.state.reset(); };
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, h); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, size, size, LAYERS);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, v);
  renderer.state.reset();
  const p = renderer.properties.get(t); p.__webglTexture = h; p.__webglInit = true; p.__version = t.version;
  await Promise.all([0, 1, 2, 3, 4].map(async i => { const b = i === 0 && size === first.width ? first : await bitmap(`./assets/lm_${name}_${i}.webp`, opt); put(i, b); b.close?.(); tick(); }));
  return { tex: { value: t }, scale: { value: scales }, jitter: jitter / size };
}

/* ------------------------------------------------------------------ exterior: lake plates at infinity */
const skyMat = new THREE.ShaderMaterial({
  uniforms: U, side: THREE.BackSide, depthWrite: false, fog: false,
  vertexShader: `varying vec3 vD; void main(){ vD=position; vec4 p=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.); gl_Position=p.xyww; gl_Position.z=p.w*.99999; }`,
  fragmentShader: /* glsl */`varying vec3 vD; uniform sampler2D uPD,uPG,uPB; uniform vec3 uPlateMix,uExp; uniform float uTime,uExt,uMirrorPass,uFrame; ${NOISE} ${INVT}
    vec3 lin(vec3 c){ return pow(c,vec3(2.2)); }
    void main(){
      vec3 d=normalize(vD); const float az=-.105; float cs=cos(az),sn=sin(az); vec3 q=vec3(d.x*cs+d.z*sn, d.y, -(-d.x*sn+d.z*cs));   // q.z: forward along the plate axis
      float fw=max(q.z,.16); vec2 px=vec2(q.x,-q.y)/fw*745./vec2(1280.,720.); vec2 uv=vec2(.5+px.x,.4585+px.y);
      const float shore=.4925; float w=smoothstep(shore+.001,shore+.006,uv.y); float spark=0.;
      if(w>0.){ // lake: ripples foreshortened by true distance to the water, drifting slowly
        float dn=max(-d.y/length(d.xz),.004); float D=min(8./dn,900.); vec2 p=normalize(d.xz)*D; vec2 e=normalize(d.xz); vec2 s=vec2(-e.y,e.x); float al=dot(p,vec2(0,-1)), ac=p.x;
        float f1=vn3(vec3(ac*.35,al*.9-uTime*.55,uTime*.35))+.5*vn3(vec3(ac*.9+3.,al*2.3-uTime*.9,uTime*.6))-.75; float f2=vn3(vec3(ac*2.1,al*5.2-uTime*1.4,uTime*1.1))-.5;
        float near=1.-smoothstep(25.,150.,D), mid=1.-smoothstep(60.,420.,D); float n=f1*mid+f2*near*.8;
        uv.y+=w*n*(.0035+.010*near); uv.x+=w*n*.0022; spark=w*n*(.10+.16*near); }
      float over=max(.035-uv.y,0.), lod=smoothstep(.12,-.12,uv.y)*7.+smoothstep(.93,1.06,uv.y)*4.; vec2 su=vec2(uv.x,1.-clamp(uv.y,.035,.985));
      vec3 c=vec3(0.); vec3 zen=vec3(0.);
      if(uPlateMix.x>.001){ c+=uPlateMix.x*lin(textureLod(uPD,su,lod).rgb); zen+=uPlateMix.x*lin(vec3(.17,.40,.75)); }
      if(uPlateMix.y>.001){ vec3 g=lin(textureLod(uPG,su,lod).rgb); g*=1.+1.6*smoothstep(.80,1.,min(g.r,min(g.g,g.b*1.25))); c+=uPlateMix.y*g; zen+=uPlateMix.y*lin(vec3(.27,.39,.57)); }
      if(uPlateMix.z>.001){ vec3 bh=lin(textureLod(uPB,su,lod).rgb); c+=uPlateMix.z*mix(vec3(dot(bh,vec3(.25,.55,.20))),bh,.74)*vec3(1.04,1.,.94); zen+=uPlateMix.z*lin(vec3(.09,.17,.38)); }
      c=mix(c,zen,1.-exp(-over*1.35)); c*=1.+spark; c=mix(c,c*vec3(.80,.86,.88),smoothstep(.9,1.7,uv.y));
      vec3 o=invTone(clamp(c,0.,1.)); o*=1.+max(max(c.r,c.g)-1.,0.)*2.2; o*=uExt/uExp;
      if(uMirrorPass>.5){ // floor reflection: sky only where the window opening is, and paler, as oiled oak returns it
        vec3 r=normalize(vD); vec3 hp=cameraPosition+r*((-3.08-cameraPosition.z)/min(r.z,-1e-3)); float open=step(r.z,-.001)*smoothstep(2.34,2.20,abs(hp.x))*smoothstep(-.01,.10,hp.y)*smoothstep(6.,5.85,hp.y);
        float l=dot(o,vec3(.3,.55,.15)); o=mix(vec3(l),o,.38)*vec3(1.03,1.,.95); o=mix(vec3(.16,.15,.135)*l,o,open); }
      gl_FragColor=vec4(o, uMirrorPass>.5?8.:1.);
    }` });
const sky = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), skyMat); sky.frustumCulled = false; sky.renderOrder = -10; scene.add(sky);

/* ------------------------------------------------------------------ fire: ray-marched flame ribbon in the firebox */
const FB = { c: C(-2.70, .765, 0), h: C(.13, .255, .70) };
const fireMat = new THREE.ShaderMaterial({
  uniforms: { ...U, uC: { value: FB.c }, uH: { value: FB.h } }, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, side: THREE.FrontSide,
  vertexShader: `varying vec3 vP; void main(){ vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
  fragmentShader: /* glsl */`varying vec3 vP; uniform vec3 uC,uH,uExp; uniform float uTime,uFire,uFrame; ${NOISE}
    float fbm(vec2 p){ float a=.5,s=0.; for(int i=0;i<4;i++){ s+=a*vn(p); p=mat2(1.6,1.2,-1.2,1.6)*p+3.1; a*=.5; } return s/.9375; }
    // turbulent gas flame: a domain-warped noise field rising off the burner
    vec2 flame(float z,float y,float seed,float H){ float t=uTime;
      float env=smoothstep(.64,.46,abs(z))*(.45+.75*vn(vec2(z*8.+seed,t*1.1+seed)));
      float h=H*env; if(h<.01) return vec2(0.);
      vec2 q=vec2(z*15.+seed,y*7.-t*2.8);
      float w1=fbm(q*.8+vec2(0.,t*.4)); float w2=vn(q*1.7+7.3);
      vec2 r=q+vec2((w1-.5)*2.6,(w2-.5)*1.2)*smoothstep(0.,.10,y);
      float n=fbm(r);
      float yn=y/h;
      float v=n*1.7+.54-yn*1.15-.62;
      float d=smoothstep(.03,.36,v)*smoothstep(1.25,.75,yn);
      float k=clamp(v*1.5,0.,1.2)*(1.-.55*clamp(yn,0.,1.));
      return vec2(d,k); }
    void main(){ vec3 ro=cameraPosition, rd=normalize(vP-cameraPosition); vec3 c=vec3(0.); float al=0.;
      for(int L=0;L<3;L++){ float fl=float(L); float X=uC.x+(L==0?-.075:L==1?.0:.065); float s=(X-ro.x)/rd.x; if(s<=0.) continue; vec3 p=ro+rd*s; float y=p.y-(uC.y-uH.y)-.035; if(y<=0.||y>uH.y*2.-.04||abs(p.z)>uH.z) continue;
        vec2 f=flame(p.z,y,11.7+fl*23.3,L==1?.36:.28); float d=f.x, k=f.y; float base=smoothstep(.0,.07,y);
        vec3 e=mix(vec3(.80,.12,.012),vec3(1.50,.52,.07),smoothstep(.12,.55,k)); e=mix(e,vec3(1.9,1.05,.32),smoothstep(.55,1.1,k)); e*=mix(.25,1.,base); e*=smoothstep(0.,.04,y)*smoothstep(.46,.38,y); c+=e*d*.58*(L==1?1.:.5); al+=d*.15; }
      if(al<=.001) discard; gl_FragColor=vec4(c*sqrt(uFire*.7)/max(uExp,vec3(.4)), min(al*.4,.35)); }` });
const fire = new THREE.Mesh(new THREE.BoxGeometry(FB.h.x * 2, FB.h.y * 2, FB.h.z * 2), fireMat); fire.position.copy(FB.c); fire.renderOrder = 5; scene.add(fire);

/* ------------------------------------------------------------------ glass: real reflections of the lit room */
const glassU = { uG: { value: null }, uGM: { value: new THREE.Matrix4() }, uGOn: { value: 1 } };
const glassMat = new THREE.ShaderMaterial({ uniforms: glassU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  vertexShader: `varying vec3 vP; void main(){ vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
  fragmentShader: `varying vec3 vP; uniform sampler2D uG; uniform mat4 uGM; uniform float uGOn; void main(){ vec3 v=normalize(cameraPosition-vP); float c=abs(v.z); float F=.04+.96*pow(1.-c,5.); F=2.*F/(1.+F); vec4 m=uGM*vec4(vP,1.); vec2 u=m.xy/m.w; vec3 r=texture2D(uG,u).rgb*.6+texture2D(uG,u+vec2(.0032,.0010)).rgb*.4; gl_FragColor=vec4(min(r,vec3(8.))*F*uGOn,0.); }` });

/* ------------------------------------------------------------------ sun */
const sun = new THREE.DirectionalLight(0xffffff, 1); sun.castShadow = true; scene.add(sun, sun.target); sun.target.position.set(.6, 2.2, -.6);
{ const s = sun.shadow; s.mapSize.setScalar(SMALL ? 2048 : 4096); const w = 5.4; Object.assign(s.camera, { left: -w, right: w, top: w, bottom: -w, near: 1, far: 25 }); s.camera.updateProjectionMatrix(); s.bias = -.00035; s.normalBias = .006; s.radius = 2 * w; }

/* ------------------------------------------------------------------ materials */
// depth-only pass: hidden surfaces never reach the expensive shading
const preScene = new THREE.Scene(); preScene.matrixWorldAutoUpdate = false; const preM = new THREE.MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }), preM2 = preM.clone(); preM2.side = 2; let floorPre = null;
function draw(rt, cam) { renderer.setRenderTarget(rt); renderer.clear(); renderer.autoClear = false; renderer.render(preScene, cam); renderer.render(scene, cam); renderer.autoClear = true; }
let floorMesh = null, glassMesh = null; const sheers = [];
async function build() {
  const sc = await (await get('./assets/lm.json')).json();
  const A = {}, T = {}; const jobs = [];
  for (const [n, j] of [['arch', .8], ['floor', 1], ['stone', 0], ['furn', 0], ['adj', .8], ['plant', 0]]) if (sc[n]) jobs.push(lightAtlas(n, sc[n], j).then(a => A[n] = a));
  const TX = { oakfloor: ['oakfloor.webp', 1], oak: ['oak.webp', 1], oak_r: ['oak_r.webp'], oak_n: ['oak_n.jpg'], walnut: ['walnut.webp', 1], stone: ['stone.webp', 1], stone_n: ['stone_n.jpg'], plaster_n: ['plaster_n.jpg'], linen: ['linen.webp', 1], linen_n: ['linen_n.jpg'], boucle: ['boucle.webp', 1], boucle_n: ['boucle_n.jpg'], wool: ['wool.webp', 1], wool_n: ['wool_n.jpg'], rug: ['rug.webp', 1], rug_n: ['rug_n.jpg'], art: ['art.webp', 1] };
  for (const k in TX) jobs.push(tex('./assets/' + TX[k][0], { srgb: !!TX[k][1] }).then(t => T[k] = t));
  for (const [k, u] of [['day', 'uPD'], ['golden', 'uPG'], ['blue', 'uPB']]) jobs.push(tex(`./assets/lake-${k}.webp`, { mirror: true }).then(t => U[u].value = t));
  const draco = new DRACOLoader().setDecoderPath('./vendor/draco/'); draco.setDecoderConfig({ type: 'wasm' });
  total++; const glb = new GLTFLoader().setDRACOLoader(draco).loadAsync('./assets/room.glb').then(g => { tick(); return g; });
  await Promise.all(jobs); const gltf = await glb; draco.dispose();

  const rep = (t, r) => { const v = t.source.version, c = t.clone(); t.source.version = v; c.version = t.version; c.repeat.setScalar(r); return c; /* one shared GPU upload */ };
  const col = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);
  const neutral = (r, g, b) => col(r / .55, g / .55, b / .55);
  const N = s => new THREE.Vector2(s, -s);   // glTF uv orientation
  const fabric = (c, map, nrm, r, ns, sheen, o) => [{ color: neutral(...c), map: [map, r], normalMap: [nrm, r], normalScale: N(ns), roughness: .95, sheen, sheenRoughness: .55, sheenColor: col(.9, .86, .8) }, { rel: 1.25, ...o }];
  const LIB = {
    wall: [{ color: col(.80, .775, .735), roughness: .9, normalMap: ['plaster_n', .55], normalScale: N(.22) }, { rel: 1, soft: .78, roll: .45 }], ceil: [{ color: col(.83, .815, .79), roughness: .95 }, { soft: .62 }], trim: [{ color: col(.83, .815, .79), roughness: .42 }],
    stone: [{ map: ['stone', .72], normalMap: ['stone_n', .72], normalScale: N(.95), roughness: .84, color: col(1.08, 1.045, 1.0) }, { rel: 1.35, soft: .80, roll: .55 }], mortar: [{ color: col(.60, .56, .50), roughness: 1 }],
    oakfloor: [{ map: ['oakfloor', 1], roughnessMap: ['oak_r', 1], roughness: .62, normalMap: ['oak_n', 1], normalScale: N(.30), color: col(1.02, 1, .98) }, { floor: true, rel: .8 }], oak: [{ map: ['oak', 1.1], roughnessMap: ['oak_r', 1.1], roughness: 1, normalMap: ['oak_n', 1.1], normalScale: N(.35), color: col(1.12, 1.0, .86) }],
    walnut: [{ map: ['walnut', .95], roughness: .34, roughnessMap: null, normalMap: ['oak_n', 1], normalScale: N(.16) }], black: [{ color: col(.016, .016, .017), roughness: .46, envMapIntensity: .55 }, { post: 'if (vWP.z < -3.0) { reflectedLight.directSpecular = min(reflectedLight.directSpecular*.1, vec3(.06,.04,.025)/uExp); reflectedLight.directDiffuse = min(reflectedLight.directDiffuse*.4, vec3(.04)/uExp); reflectedLight.indirectSpecular *= .35; reflectedLight.indirectDiffuse = min(reflectedLight.indirectDiffuse, vec3(.05)/uExp); } else reflectedLight.directSpecular *= .5;' }], brass: [{ color: col(.80, .59, .33), metalness: 1, roughness: .27 }],
    sofa: fabric([.66, .615, .55], 'linen', 'linen_n', 3.6, .8, .35), boucle: fabric([.72, .665, .585], 'boucle', 'boucle_n', 2.7, 1.1, .4), pillowA: fabric([.17, .205, .215], 'wool', 'wool_n', 3.6, .5, .5), pillowB: fabric([.40, .285, .195], 'linen', 'linen_n', 3.6, .45, .5), pillowC: fabric([.60, .555, .49], 'wool', 'wool_n', 3.6, .5, .35),
    rug: [{ color: neutral(.60, .555, .485), map: ['rug', 1.25], normalMap: ['rug_n', 1.25], normalScale: N(1.1), roughness: 1, sheen: .25, sheenRoughness: .7, sheenColor: col(.9, .86, .8) }, { rel: 1.5, color: `{ vec2 q=abs(vWP.xz-vec2(-.32,.02)); vec2 e=vec2(1.775,1.525)-q; float d=min(e.x,e.y); float ln=smoothstep(.150,.156,d)*smoothstep(.186,.180,d)+smoothstep(.200,.204,d)*smoothstep(.216,.212,d); float wv=vn(vec2(vWP.x*140.,vWP.z*9.))*.5+vn(vec2(vWP.x*9.,vWP.z*140.))*.5; diffuseColor.rgb *= (.80+.16*vn(vWP.xz*1.7)+.10*vn(vWP.xz*6.5)+.16*wv); diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.50,.52,.53),ln*.85*step(vWP.z,2.)); }` }],
    marble: [{ map: ['stone', 1.3], color: col(1.17, 1.15, 1.12), roughness: .42 }, { post: 'reflectedLight.directSpecular = min(reflectedLight.directSpecular*.3, vec3(.15)/uExp); reflectedLight.directDiffuse = min(reflectedLight.directDiffuse*.7, vec3(.9,.75,.6)/uExp);' }], ceramic: [{ color: col(.70, .665, .61), roughness: .48, normalMap: ['plaster_n', 2.2], normalScale: N(.35) }], darkceramic: [{ color: col(.055, .053, .052), roughness: .42, normalMap: ['plaster_n', 2.2], normalScale: N(.35) }],
    shade: [{ color: col(.80, .75, .67), roughness: .95, map: ['linen', 4], side: 2 }, { transl: .5, soft: .62, roll: .40, warm: '.16,.15,.13', color: 'diffuseColor.rgb *= 1.35;',   // lit from within: brightest around the bulb, amber toward the rims
      emit: 'float far=step(3.1,vWP.z), sh=(vWP.y-mix(.93,1.13,far))/mix(.28,.22,far), nf=abs(dot(normal,normalize(vViewPosition))); float gl=exp(-pow((sh-.40)/.40,2.))*(.45+.55*nf); totalEmissiveRadiance = mix(vec3(.80,.47,.22),vec3(1.,.80,.54),gl)*(.20+.80*gl)*uPrac*1.05*(.72+.6*dot(diffuseColor.rgb,vec3(.33)));' }],
    globe: [{ color: col(.86, .84, .80), roughness: .22 }, { emit: 'totalEmissiveRadiance = vec3(1.,.70,.40)*uPrac*(1.0+1.5*pow(abs(dot(normal,normalize(vViewPosition))),1.5));' }],
    led: [{ color: col(.9, .88, .84), roughness: .5 }, { warm: '.25,.22,.18', emit: 'float nf=abs(dot(normal,normalize(vViewPosition))); totalEmissiveRadiance = vec3(1.,.64,.33)*uPrac*(.45+.45*nf*nf);' }], downlight: [{ color: col(.85, .84, .82), roughness: .4, side: 2 }, { emit: 'totalEmissiveRadiance = vec3(1.,.80,.58)*(.12+uPrac*7.);' }],
    leaf: [{ color: col(.115, .150, .070), roughness: .48, side: 2 }, { transl: .55, color: 'if(!gl_FrontFacing) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.27,.30,.21), .6);' }], bark: [{ color: col(.21, .165, .12), roughness: .9 }], soil: [{ color: col(.045, .034, .026), roughness: 1 }], art: [{ map: ['art', 1], roughness: .85 }],
    firebox: [{ color: col(.022, .021, .020), roughness: .7 }], log: [{ color: col(.07, .058, .05), roughness: 1 }, { lmGain: .7, color: 'float bk=vn3(vWP*vec3(90.,90.,18.))*.6+vn3(vWP*220.)*.4; diffuseColor.rgb *= .55+1.1*bk*bk;', emit: 'float rn=vn3(vWP*vec3(30.,34.,16.)+vec3(0.,0.,uTime*.04))*(.7+.6*vn3(vWP*140.)); float cr=1.-smoothstep(0.,.07,abs(vn3(vWP*vec3(60.,60.,40.))-.5)); totalEmissiveRadiance = vec3(1.,.20,.025)*uFire*(.22*smoothstep(.45,1.1,rn)+.30*cr*smoothstep(.5,.9,rn))*smoothstep(.64,.50,vWP.y);' }],
    book: [{ color: col(.5, .47, .42), roughness: .72 }], paper: [{ color: col(.78, .74, .66), roughness: .9 }], sheer: [{ color: col(.86, .85, .82), roughness: 1, side: 2, transparent: true, depthWrite: false, map: ['linen', 3.6] }, { transl: .45, post: 'reflectedLight.directDiffuse = min(reflectedLight.directDiffuse, vec3(1.1)/uExp);', sheer: .50, color: 'diffuseColor.rgb*=1.75;', rel: .4 }], paver: [{ map: ['stone', .8], roughness: .9, color: col(.92, .9, .86) }],
  };
  const meshes = []; gltf.scene.updateMatrixWorld(true); gltf.scene.traverse(o => { if (o.isMesh) meshes.push(o); });
  for (const m of meshes) {
    let p = m, at = null; while (p) { const n = (p.name || '').split('_')[0].replace(/\d+$/, ''); if (A[n] || n === 'glass') { at = n; break; } p = p.parent; }
    if (at === 'glass') { m.material = glassMat; glassMesh = m; m.renderOrder = 8; continue; }
    const name = m.material.name.replace(/\.\d+$/, ''); const [d, o = {}] = LIB[name] || [{ color: col(.6, .6, .6) }]; const par = { ...d };
    for (const k of ['map', 'normalMap', 'roughnessMap']) if (par[k]) par[k] = rep(T[par[k][0]], par[k][1]); else delete par[k];
    const mat = new (par.sheen && !SMALL ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial)(SMALL ? (({ sheen, sheenRoughness, sheenColor, ...r }) => r)(par) : par); mat.vertexColors = !!m.geometry.attributes.color; if (mat.vertexColors) mat.color.multiplyScalar(1.6); mat.name = name; mat.shadowSide = THREE.DoubleSide;
    if (!A[at]) { console.warn('no light atlas for', at, name); m.visible = false; continue; }
    m.material = patch(mat, A[at], o); m.castShadow = !['globe', 'led', 'downlight'].includes(name); m.receiveShadow = true; m.userData.mat = mat; m.name = at + ':' + name;
    if (name === 'sheer') { const dm = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: 2 }); dm.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('void main() {', 'void main() { if (mod(floor(gl_FragCoord.x)+floor(gl_FragCoord.y)*3.,5.)<2.5) discard;'); }; m.customDepthMaterial = dm; m.renderOrder = 6; sheers.push(m); }
    if (at === 'floor') floorMesh = m;
  }
  scene.updateMatrixWorld(true);
  for (const m of meshes) { if (m === glassMesh || !m.visible || m.material.transparent) continue; const d = new THREE.Mesh(m.geometry, m.material.side === 2 ? preM2 : preM); d.matrixAutoUpdate = d.matrixWorldAutoUpdate = false; d.matrix.copy(m.matrixWorld); d.matrixWorld.copy(m.matrixWorld); d.frustumCulled = m.frustumCulled; preScene.add(d); if (m === floorMesh) floorPre = d; }
  scene.add(gltf.scene);
  { // weather seals close the hairline gaps around the door pair
    const seal = new THREE.MeshStandardMaterial({ color: 0x050505, roughness: .8 });
    for (const [x0, x1, y0, y1] of [[-.02, .02, .04, 2.59], [-.885, -.86, .04, 2.59], [.86, .885, .04, 2.59], [-.885, .885, 2.565, 2.59], [-.885, .885, .04, .065]]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, .02), seal); b.position.set((x0 + x1) / 2, (y0 + y1) / 2, -3.14); b.castShadow = true; scene.add(b); }
  }
  scene.updateMatrixWorld(true); scene.traverse(o => { if (o.isMesh) o.matrixAutoUpdate = false; });
}

/* ------------------------------------------------------------------ render targets, reflections, environment */
const HF = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, colorSpace: THREE.LinearSRGBColorSpace };
const cubeRT = new THREE.WebGLCubeRenderTarget(SMALL ? 128 : 256, { ...HF, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
const cubeCam = new THREE.CubeCamera(.1, 40, cubeRT); cubeCam.position.set(.45, 2.15, .35); cubeCam.updateMatrixWorld(true);
const pmrem = new THREE.PMREMGenerator(renderer); let envRT = null;
let RT = null, ACC = [], MIRF = null, MIRG = null, BL = [], W = 0, H = 0, PR = 1;
function targets() {
  [RT, ...ACC, MIRF, MIRG, ...BL].forEach(t => t?.dispose());
  RT = new THREE.WebGLRenderTarget(W, H, { ...HF, samples: CAPTURE ? 0 : 4 }); ACC = [0, 1].map(() => new THREE.WebGLRenderTarget(W, H, { ...HF, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false }));
  const ms = SMALL ? .4 : CAPTURE ? .75 : .5; const mk = s => new THREE.WebGLRenderTarget(Math.round(W * s), Math.round(H * s), { ...HF, samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  MIRF = mk(ms); MIRG = mk(ms); U.uMir.value = MIRF.texture; glassU.uG.value = MIRG.texture;
  BL = []; let w = W, h = H; for (let i = 0; i < 6; i++) { w = Math.max(2, w >> 1); h = Math.max(2, h >> 1); BL.push(new THREE.WebGLRenderTarget(w, h, { ...HF, depthBuffer: false }), new THREE.WebGLRenderTarget(w, h, { ...HF, depthBuffer: false })); }
}
const vcam = new THREE.PerspectiveCamera(); const _n = C(0, 0, 0), _p = C(0, 0, 0), _a = C(0, 0, 0), _b = C(0, 0, 0), _q = new THREE.Vector4(), _pl = new THREE.Plane(), _cp = new THREE.Vector4();
function mirror(rt, n, p, texM) {
  _n.copy(n); _p.copy(p); const cp = camera.position; const refl = (v, o) => o.copy(v).addScaledVector(_n, -2 * _n.dot(o.copy(v).sub(_p))).clone();
  const pos = cp.clone().addScaledVector(_n, -2 * _n.dot(_a.copy(cp).sub(_p))); const dir = _a.set(0, 0, -1).applyQuaternion(camera.quaternion).clone(); dir.addScaledVector(_n, -2 * _n.dot(dir)); const up = _b.set(0, 1, 0).applyQuaternion(camera.quaternion).clone(); up.addScaledVector(_n, -2 * _n.dot(up));
  vcam.position.copy(pos); vcam.up.copy(up); vcam.lookAt(pos.clone().add(dir)); vcam.near = camera.near; vcam.far = camera.far; vcam.updateMatrixWorld(true); vcam.matrixWorldInverse.copy(vcam.matrixWorld).invert(); vcam.projectionMatrix.copy(baseProj);
  texM.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1).multiply(vcam.projectionMatrix).multiply(vcam.matrixWorldInverse);
  _pl.setFromNormalAndCoplanarPoint(_n, _p).applyMatrix4(vcam.matrixWorldInverse); _cp.set(_pl.normal.x, _pl.normal.y, _pl.normal.z, _pl.constant); const e = vcam.projectionMatrix.elements;
  _q.set((Math.sign(_cp.x) + e[8]) / e[0], (Math.sign(_cp.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]); _cp.multiplyScalar(2 / _cp.dot(_q)); e[2] = _cp.x; e[6] = _cp.y; e[10] = _cp.z + 1 - .0004; e[14] = _cp.w; vcam.projectionMatrixInverse.copy(vcam.projectionMatrix).invert();
  draw(rt, vcam);
}
/* fullscreen passes */
const fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), fsQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); fsQuad.frustumCulled = false; const fsScene = new THREE.Scene(); fsScene.add(fsQuad);
const FS = (u, f, o = {}) => new THREE.ShaderMaterial({ uniforms: u, depthTest: false, depthWrite: false, vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }', fragmentShader: 'varying vec2 vUv;\n' + f, ...o });
const pass = (m, rt) => { fsQuad.material = m; renderer.setRenderTarget(rt); renderer.render(fsScene, fsCam); };
const v2 = () => ({ value: new THREE.Vector2() });
const accM = FS({ a: { value: null }, b: { value: null }, k: { value: 1 }, e: U.uExp, fr: { value: new THREE.Vector4(2, 2, 2, 2) } }, `uniform sampler2D a,b; uniform float k; uniform vec3 e; uniform vec4 fr; void main(){ vec3 c=max(texture2D(a,vUv).rgb,0.); c=min(c,vec3(60.)); c/=1.+dot(c*e,vec3(.3,.5,.2)); vec3 p=k<1.?texture2D(b,vUv).rgb:vec3(0.); float kk=k; if(vUv.x>fr.x&&vUv.y>fr.y&&vUv.x<fr.z&&vUv.y<fr.w) kk=1.; gl_FragColor=vec4(mix(p,c,kk),1.); }`);
const resolveM = `vec3 un(vec3 c,vec3 e){ return c/max(1.-dot(c*e,vec3(.3,.5,.2)),.012); }`;
const downM = FS({ t: { value: null }, px: v2(), first: { value: 0 }, e: U.uExp }, `uniform sampler2D t; uniform vec2 px; uniform float first; uniform vec3 e; ${resolveM}
  vec3 s(vec2 o){ vec3 c=texture2D(t,vUv+o*px).rgb; if(first>.5){ c=un(c,e)*e; float l=max(c.r,max(c.g,c.b)); c=min(c,vec3(14.))*smoothstep(1.1,3.2,l); } return c; }
  void main(){ vec3 c=s(vec2(0.))*.125+(s(vec2(-1.,-1.))+s(vec2(1.,-1.))+s(vec2(-1.,1.))+s(vec2(1.,1.)))*.125+(s(vec2(-2.,0.))+s(vec2(2.,0.))+s(vec2(0.,-2.))+s(vec2(0.,2.)))*.0625+(s(vec2(-2.,-2.))+s(vec2(2.,-2.))+s(vec2(-2.,2.))+s(vec2(2.,2.)))*.03125; gl_FragColor=vec4(c,1.); }`);
const upM = FS({ t: { value: null }, d: { value: null }, px: v2(), w: { value: 1 } }, `uniform sampler2D t,d; uniform vec2 px; uniform float w; void main(){ vec3 c=vec3(0.); for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ float k=(2.-abs(float(x)))*(2.-abs(float(y)))/16.; c+=k*texture2D(t,vUv+vec2(float(x),float(y))*px).rgb; } gl_FragColor=vec4(c*w+texture2D(d,vUv).rgb,1.); }`);
const gradeM = FS({ t: { value: null }, b: { value: null }, e: U.uExp, bs: { value: .06 }, asp: { value: 1 }, f: U.uFrame }, `uniform sampler2D t,b; uniform vec3 e; uniform float bs,asp,f; ${resolveM} ${NOISE}
  vec3 aces(vec3 x){ return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
  void main(){ vec3 c=un(texture2D(t,vUv).rgb,e)*e; c+=texture2D(b,vUv).rgb*bs; vec2 q=(vUv-.5)*vec2(min(asp,1.),min(1./asp,1.)); c*=1.-.34*dot(q,q);
    c=aces(c); float l=dot(c,vec3(.2126,.7152,.0722)); c=mix(vec3(l),c,1.04); c=mix(12.92*c,1.055*pow(max(c,vec3(1e-5)),vec3(1./2.4))-.055,step(.0031308,c));
    c+=(h21(gl_FragCoord.xy)+h21(gl_FragCoord.yx+37.)-1.)/255.*1.1; gl_FragColor=vec4(c,1.); }`);

/* ------------------------------------------------------------------ camera: always level, framed with lens shift */
const view = { x: 1.5, z: 3, yaw: -30, ht: .7, lo: -.36, hi: .44 }; const baseProj = new THREE.Matrix4();
function applyCamera(jx = 0, jy = 0) {
  camera.position.set(view.x, EYE, view.z); camera.rotation.set(0, -view.yaw * Math.PI / 180, 0); camera.updateMatrixWorld(true); camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
  const n = camera.near, r = view.ht * n, a = 2 * r / W * jx, b = (view.hi - view.lo) * n / H * jy; camera.projectionMatrix.makePerspective(-r + a, r + a, view.hi * n + b, view.lo * n + b, n, camera.far, THREE.WebGLCoordinateSystem); camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  if (!jx && !jy) baseProj.copy(camera.projectionMatrix);
}
// keys: time, x, z, yaw (deg, negative = toward the fireplace), vertical shift
const PATHS = {
  land: { ht: .72, vMin: .76, keys: [[0, 1.45, 4.55, -21.5, -.026], [5, 1.80, 3.72, -27, -.012], [10, 2.06, 2.95, -34, .004], [15, 2.16, 2.32, -41, .018], [20, 2.10, 1.86, -46, .022]] },
  port: { ht: .485, vMax: 1.73, keys: [[0, 2.50, 2.60, -47, .30], [6.5, 2.42, 2.52, -47.2, .30], [13, 2.30, 2.34, -47.8, .29], [20, 2.16, 2.14, -48.4, .28]] },
};
function hermite(K, t, c) { // finite-difference spline over the authored keys
  let i = 0; while (i < K.length - 2 && t > K[i + 1][0]) i++; const a = K[i], b = K[i + 1], h = b[0] - a[0], u = (t - a[0]) / h; const m = j => { const p = K[Math.max(0, j - 1)], n = K[Math.min(K.length - 1, j + 1)]; return (n[c] - p[c]) / (n[0] - p[0]); };
  const u2 = u * u, u3 = u2 * u; return (2 * u3 - 3 * u2 + 1) * a[c] + (u3 - 2 * u2 + u) * h * m(i) + (3 * u2 - 2 * u3) * b[c] + (u3 - u2) * h * m(i + 1);
}
const easeT = t => { const T = DURATION, r = 2.2; t = Math.min(T, Math.max(0, t)); const v = T / (T - r); const f = x => x < r ? v * x * x / (2 * r) : x > T - r ? T - v * (T - x) * (T - x) / (2 * r) : v * (x - r / 2); return f(t); };
const isPort = () => W / H < 1;
function lens(shift) { const asp = W / H, p = isPort() ? PATHS.port : PATHS.land; let ht = p.ht, v = 2 * ht / asp; if (p.vMin && v < p.vMin) { v = p.vMin; ht = v * asp / 2; } if (p.vMax && v > p.vMax) { v = p.vMax; ht = v * asp / 2; } view.ht = ht; if (!isPort()) shift -= Math.min(.09, Math.max(0, v / 2 - .405)); view.lo = -v / 2 + shift; view.hi = v / 2 + shift; } // windows taller than 16:9 gain floor, not a sliver of chandelier
function tourCamera(t) { const K = (isPort() ? PATHS.port : PATHS.land).keys, s = easeT(t); view.x = hermite(K, s, 1); view.z = hermite(K, s, 2); view.yaw = hermite(K, s, 3); view.shift = hermite(K, s, 4); lens(view.shift); }

/* ------------------------------------------------------------------ frame */
let lastSun = '', lastEnv = ''; const flick = t => 1 + .10 * Math.sin(t * 7.3 + Math.sin(t * 3.1) * 1.7) * .5 + .07 * Math.sin(t * 12.7 + 1.3) + .05 * Math.sin(t * 19.1 + Math.sin(t * 5.3));
function applyLight(L, t, forceEnv) {
  const w = U.uW.value, s = L.sun; w[0].copy(L.tint).multiplyScalar(L.sky); w[1].setScalar(s * (1 - L.gold)); w[2].set(1, 1.12, 1.35).multiplyScalar(s * L.gold); w[3].set(.95, 1.0, 1.14).multiplyScalar(L.prac);   // practicals read as clean 3000K rather than amber
  w[4].setScalar(L.fire * (1 + (flick(t) - 1) * .45) * 1.5);
  U.uAmb.value = L.amb; U.uPrac.value = L.prac; U.uFire.value = L.fire * flick(t); U.uExp.value.copy(L.wb).multiplyScalar(L.exp); U.uPlateMix.value.copy(L.plate); U.uExt.value = L.ext; U.uOut.value = L.out; U.uTime.value = t; gradeM.uniforms.bs.value = L.bloom;
  const a = L.az * Math.PI / 180, e = L.el * Math.PI / 180; U.uSunDir.value.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)); sun.position.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)).multiplyScalar(13).add(sun.target.position); sun.updateMatrixWorld(); sun.target.updateMatrixWorld(); sun.intensity = s; sun.color.setRGB(L.sunCol.x, L.sunCol.y, L.sunCol.z, THREE.LinearSRGBColorSpace); sun.visible = true;
  const ks = `${L.az.toFixed(3)},${L.el.toFixed(3)}`; if (ks !== lastSun && s > 0) { lastSun = ks; renderer.shadowMap.needsUpdate = true; }
  const ke = `${ks},${s.toFixed(3)},${L.prac.toFixed(3)},${L.plate.y.toFixed(3)}`; if (ke !== lastEnv && forceEnv) { lastEnv = ke; captureEnv(); }
}
function captureEnv() {
  const tm = U.uTime.value; U.uEnvOn.value = 0; U.uMirOn.value = 0; if (glassMesh) glassMesh.visible = false; cubeCam.update(renderer, scene); if (glassMesh) glassMesh.visible = true; U.uEnvOn.value = 1; U.uMirOn.value = 1;
  const r = pmrem.fromCubemap(cubeRT.texture, envRT); if (!envRT) { envRT = r; scene.traverse(o => { if (o.userData.mat) { o.userData.mat.envMap = envRT.texture; o.userData.mat.needsUpdate = true; } }); } U.uTime.value = tm;
}
const UPN = C(0, 1, 0), ORG = C(0, 0, 0), GLN = C(0, 0, 1), GLP = C(0, 0, -3.125);
let accI = 0, frameNo = 0;
const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
function reflections() {
  U.uMirrorPass.value = 1; floorMesh.visible = floorPre.visible = false; glassMesh.visible = false; mirror(MIRF, UPN, ORG, U.uMirMat.value); floorMesh.visible = floorPre.visible = true;
  U.uMirrorPass.value = 0; const on = light.plate.x < .995 || CAPTURE; glassU.uGOn.value = on ? 1 : 0; if (on) mirror(MIRG, GLN, GLP, glassU.uGM.value); glassMesh.visible = true;
}
function post(src) {
  let t = src.texture, w = W, h = H; const n = BL.length / 2;
  for (let i = 0; i < n; i++) { downM.uniforms.t.value = t; downM.uniforms.px.value.set(1 / w, 1 / h); downM.uniforms.first.value = i === 0 ? 1 : 0; pass(downM, BL[i * 2]); t = BL[i * 2].texture; w = BL[i * 2].width; h = BL[i * 2].height; }
  for (let i = n - 2; i >= 0; i--) { const s = i === n - 2 ? BL[(i + 1) * 2] : BL[(i + 1) * 2 + 1]; upM.uniforms.t.value = s.texture; upM.uniforms.px.value.set(1 / s.width, 1 / s.height); upM.uniforms.d.value = BL[i * 2].texture; upM.uniforms.w.value = .85; pass(upM, BL[i * 2 + 1]); }
  gradeM.uniforms.t.value = src.texture; gradeM.uniforms.b.value = BL[1].texture; gradeM.uniforms.asp.value = W / H; pass(gradeM, null);
}
function renderStill(n, t) { accM.uniforms.fr.value.set(2, 2, 2, 2); // supersampled, order-independent frame
  applyCamera(); applyLight(light, t, true); U.uFrame.value = 0; reflections();
  for (let i = 0; i < n; i++) { U.uFrame.value = i; applyCamera(halton(i + 1, 2) - .5, halton(i + 1, 3) - .5); draw(RT, camera); accM.uniforms.a.value = RT.texture; accM.uniforms.b.value = ACC[i & 1].texture; accM.uniforms.k.value = 1 / (i + 1); pass(accM, ACC[(i + 1) & 1]); }
  applyCamera(); post(ACC[n & 1]);
}
let accLast = ACC[0];
const frV = new THREE.Vector3();
function fireRect() { // moving flames skip the resting-view accumulation so they stay crisp
  let x0 = 9, y0 = 9, x1 = -9, y1 = -9;
  for (let i = 0; i < 8; i++) { frV.set(FB.c.x + (i & 1 ? 1 : -1) * FB.h.x, FB.c.y + (i & 2 ? 1 : -1) * FB.h.y, FB.c.z + (i & 4 ? 1 : -1) * FB.h.z).applyMatrix4(camera.matrixWorldInverse);
    if (frV.z > -.1) { accM.uniforms.fr.value.set(2, 2, 2, 2); return; }
    frV.applyMatrix4(camera.projectionMatrix); const u = frV.x * .5 + .5, v = frV.y * .5 + .5; x0 = Math.min(x0, u); y0 = Math.min(y0, v); x1 = Math.max(x1, u); y1 = Math.max(y1, v); }
  accM.uniforms.fr.value.set(x0, y0, x1, y1);
}
function renderLive(t, still, envNow) { // one MSAA sample, blended over time while the view rests
  applyCamera(); applyLight(light, t, envNow); U.uFrame.value = ++frameNo; reflections(); accI = still ? Math.min(accI + 1, 14) : 1;
  if (accI > 1) applyCamera((halton(frameNo % 64 + 1, 2) - .5) * .9, (halton(frameNo % 64 + 1, 3) - .5) * .9);
  draw(RT, camera); accM.uniforms.a.value = RT.texture; accM.uniforms.b.value = ACC[frameNo & 1].texture; accM.uniforms.k.value = 1 / accI; fireRect(); const d = ACC[(frameNo + 1) & 1]; pass(accM, d); post(d);
}
function resize(force) {
  const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight; const pr = CAPTURE ? 1 : PR; const nw = Math.max(2, Math.round(w * pr)), nh = Math.max(2, Math.round(h * pr)); if (!force && nw === W && nh === H) return false;
  W = nw; H = nh; renderer.setPixelRatio(1); renderer.setSize(W, H, false); targets(); accI = 0; return true;
}

/* ------------------------------------------------------------------ interface */
const api = window.__walkthrough = { duration: DURATION, ready: false, setTime(t) { t = Math.min(DURATION, Math.max(0, +t || 0)); if (!CAPTURE) { stop(); held = true; } resize(); tourLight(t, light); tourCamera(t); renderStill(CAPTURE ? SAMPLES : 8, t); syncButtons(t < 7 ? 'day' : t < 14 ? 'golden' : 'blue'); if (CAPTURE) gl.finish(); } };
const VIEWS = { room: [1.45, 4.30, -22, -.020], hearth: [.95, 1.05, -72, .05], lake: [.15, 2.55, -2, .10] }, VIEWSP = { room: [2.50, 2.60, -47, .24], hearth: [1.45, .50, -80, .16], lake: [.15, 2.62, -3, .22] };
let playing = false, held = false, tourT = 0, clock = 0, from = null, to = null, blend = 1, blendAt = 0, move = null, mode = 'day'; const cur = clone(STATES.day);
const $ = s => document.querySelector(s), playB = $('#play');
function syncButtons(m) { document.querySelectorAll('[data-light]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.light === m))); }
function stop() { playing = false; if (playB) { playB.textContent = 'Play Tour'; playB.setAttribute('aria-pressed', 'false'); } document.documentElement.classList.remove('touring'); }
function setLight(m) { stop(); held = false; mode = m; from = clone(light); to = clone(STATES[m]); to.gold = m === 'day' ? 0 : 1; if (m === 'day' && light.sun < .5) { from.az = to.az; from.el = to.el; from.gold = 0; } if (m !== 'day' && light.sun < .5) from.gold = 1; blend = 0; blendAt = performance.now(); syncButtons(m); }
function goto(v) { stop(); held = false; const k = (isPort() ? VIEWSP : VIEWS)[v]; move = { a: [view.x, view.z, view.yaw, view.shift], b: k, t: 0, at: performance.now() }; }
const clampView = () => { view.yaw = ((view.yaw + 540) % 360) - 180; view.shift = Math.min(.62, Math.max(-.42, view.shift)); };
if (!CAPTURE) {
  playB.addEventListener('click', () => { if (playing) { stop(); return; } held = false; move = null; blend = 1; if (tourT >= DURATION - .05) tourT = 0; playing = true; playB.textContent = 'Pause Tour'; playB.setAttribute('aria-pressed', 'true'); document.documentElement.classList.add('touring'); });
  document.querySelectorAll('[data-light]').forEach(b => b.addEventListener('click', () => setLight(b.dataset.light)));
  document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => goto(b.dataset.view)));
  let drag = null; canvas.addEventListener('pointerdown', e => { stop(); held = false; move = null; drag = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); canvas.classList.add('drag'); });
  canvas.addEventListener('pointermove', e => { if (!drag) return; const k = 2 * Math.atan(view.ht) * 180 / Math.PI / canvas.clientWidth; view.yaw -= (e.clientX - drag[0]) * k; view.shift += (e.clientY - drag[1]) / canvas.clientHeight * (view.hi - view.lo) * .9; drag = [e.clientX, e.clientY]; clampView(); accI = 0; });
  const up = () => { drag = null; canvas.classList.remove('drag'); }; canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('keydown', e => { const d = { ArrowLeft: [-4, 0], ArrowRight: [4, 0], ArrowUp: [0, .03], ArrowDown: [0, -.03] }[e.key]; if (!d) return; e.preventDefault(); stop(); held = false; move = null; view.yaw += d[0]; view.shift += d[1]; clampView(); accI = 0; });
}
let prev = 0, slow = 0, liveFrom = 0, envTick = 0, pv = '';
function loop(now) {
  requestAnimationFrame(loop); if (document.hidden) { prev = now; return; } const raw = (now - prev) / 1000; const dt = Math.min(.2, raw); prev = now; if (held) return; clock += dt; resize();
  let changing = false;
  if (playing) { tourT += dt; if (tourT >= DURATION) { tourT = DURATION; stop(); mode = 'blue'; } tourLight(tourT, light); tourCamera(tourT); syncButtons(tourT < 7 ? 'day' : tourT < 14 ? 'golden' : 'blue'); changing = true; }
  else {
    // click-driven transitions follow the wall clock so they finish on time even on slow devices
    if (blend < 1) { blend = Math.min(1, Math.max(blend, (performance.now() - blendAt) / 2600)); const k = smooth(0, 1, blend); mixState(from, to, k, light); light.gold = from.gold + (to.gold - from.gold) * k; changing = true; }
    if (move) { move.t = Math.min(1, Math.max(move.t, (performance.now() - move.at) / 2800)); const k = smooth(0, 1, move.t); let dy = ((move.b[2] - move.a[2] + 540) % 360) - 180; view.x = move.a[0] + (move.b[0] - move.a[0]) * k; view.z = move.a[1] + (move.b[1] - move.a[1]) * k; view.yaw = move.a[2] + dy * k; view.shift = move.a[3] + (move.b[3] - move.a[3]) * k; if (move.t >= 1) move = null; }
    lens(view.shift);
  }
  const key = [view.x, view.z, view.yaw, view.shift].map(v => v.toFixed(4)).join(); const still = key === pv && !changing; pv = key; envTick++;
  renderLive(clock, still, !changing || (!playing && blend >= 1) || envTick % 7 === 0);
  if (raw < .5 && now - liveFrom > 2500) { slow = slow * .95 + Math.min(raw, .09) * .05; if (slow > .040 && PR > (SMALL ? 1.2 : 1)) { PR = Math.max(SMALL ? 1.2 : 1, PR * .82); slow = .02; } }
}
(async () => {
  try {
    PR = Math.min(devicePixelRatio || 1, SMALL ? 1.75 : 2); await build(); resize(true); tourLight(0, light); tourCamera(0);
    // give every material its final shader before the first draw, compiled side by side
    renderer.setRenderTarget(cubeRT, 0); renderer.clear(); envRT = pmrem.fromCubemap(cubeRT.texture); scene.traverse(o => { if (o.userData.mat) o.userData.mat.envMap = envRT.texture; });
    applyCamera(); applyLight(light, 0); renderer.setRenderTarget(RT); await renderer.compileAsync(scene, camera); renderer.setRenderTarget(null);
    captureEnv(); renderStill(CAPTURE ? SAMPLES : 4, 0); lastEnv = ''; renderStill(CAPTURE ? SAMPLES : 4, 0); gl.finish();
    document.documentElement.classList.add('ready'); api.ready = true;
    if (CAPTURE) addEventListener('resize', () => resize()); else { prev = liveFrom = performance.now(); requestAnimationFrame(loop); }
  } catch (e) { console.error(e); const m = $('#loading span'); if (m) m.textContent = 'This preview could not load. Please refresh, or try a browser with WebGL 2.'; }
})();
if (Q.has('debug')) Object.assign(window, { __dbg: { scene, camera, view, light, STATES, PATHS, VIEWS, U, renderer, lens, renderStill, resize, sun, THREE, renderLive, draw, reflections, post, applyLight, applyCamera, RT: () => RT, ACC: () => ACC } });
