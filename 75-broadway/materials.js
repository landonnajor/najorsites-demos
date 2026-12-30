// Interior materials. Diffuse bounce comes from a baked irradiance volume (gi.bin) plus
// fine light maps for the floor and ceiling; reflections use a box-projected room cube.
import * as THREE from 'three';
import { pixels, fbm, normalFrom, V3 } from './lib.js';

export const GI = { min: [-23, .3, -48], size: [39, 11, 55], n: [22, 7, 29] };
export const LM = { min: [-21, -43], size: [36, 48], floor: [120, 160], ceil: [66, 88] };
const dummy3 = () => { const t = new THREE.Data3DTexture(new Uint16Array(GI.n[0] * GI.n[1] * GI.n[2] * 4), ...GI.n); t.format = THREE.RGBAFormat; t.type = THREE.HalfFloatType; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };
const dummy2 = ([w, h]) => { const t = new THREE.DataTexture(new Uint16Array(w * h * 4), w, h, THREE.RGBAFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };
export const U = {
  gi0: { value: dummy3() }, gi1: { value: dummy3() }, gi2: { value: dummy3() }, lmF: { value: dummy2(LM.floor) }, lmC: { value: dummy2(LM.ceil) },
  uCoveG: { value: 1 }, uSeat: { value: 0 }, uLM: { value: 0 }, uGI: { value: 1 }, uAmb: { value: new THREE.Color(0, 0, 0) }, uBake: { value: 0 },
  uCove: { value: new THREE.Color(0, 0, 0) }, uOut: { value: new THREE.Color(0, 0, 0) }, uBoxMin: { value: V3(-19.5, 0, -41) }, uBoxMax: { value: V3(14, 10.5, 5) }, uBoxC: { value: V3(-5, 4.6, -17) },
};
const v3 = a => `vec3(${a.map(x => x.toFixed(4)).join(',')})`;
const step = GI.size.map((s, i) => s / (GI.n[i] - 1));
export const GLSL_GI = `
uniform highp sampler3D gi0,gi1,gi2; uniform sampler2D lmF,lmC; uniform float uLM,uGI,uBake,uCoveG,uSeat; uniform vec3 uAmb,uOut,uCove,uBoxMin,uBoxMax,uBoxC;
float gE(vec4 c, vec3 n){ float r0=max(c.x,1e-5); float l=length(c.yzw); if(l<1e-6) return 3.14159*r0; float k=min(l/r0,.98), q=.5*(1.+dot(c.yzw/l,n)), p=1.+2.*k, a=(1.-k)/(1.+k); return 3.14159*r0*(a+(1.-a)*(p+1.)*pow(max(q,0.),p)); }
vec3 giE(vec3 wp, vec3 n){ if(vWP.y<10.46) wp.y=min(wp.y,9.45); vec3 u=((wp-${v3(GI.min)})/${v3(step)}+.5)/${v3(GI.n)}; float od=smoothstep(-7.4,-8.6,wp.x)*smoothstep(-29.5,-31.5,wp.z)*smoothstep(9.3,6.,vWP.y); return uAmb+uOut*od+uGI*vec3(gE(texture(gi0,u),n),gE(texture(gi1,u),n),gE(texture(gi2,u),n)); }
// broad average of the volume below the ceiling: smooth light for the cove, its lip and the column
vec3 giWide(vec3 wp, vec3 n, float y){ vec3 s=vec3(0.); for(int i=0;i<8;i++){ float a=float(i)*2.39996, r=1.2+.55*float(i); s+=giE(vec3(wp.x+cos(a)*r,y,wp.z+sin(a)*r),n); } return s/8.; }
vec2 lmUV(vec3 wp){ return (wp.xz-vec2(${LM.min.map(x => x.toFixed(2))}))/vec2(${LM.size.map(x => x.toFixed(2))}); }
float lmW(vec2 u){ vec2 e=min(u,1.-u); return uLM*smoothstep(0.,.02,min(e.x,e.y)); }
vec3 boxProj(vec3 wp, vec3 r){ vec3 p=clamp(wp,uBoxMin+.05,uBoxMax-.05); vec3 a=(uBoxMin-p)/r, b=(uBoxMax-p)/r, m=max(a,b); float t=min(min(m.x,m.y),m.z); return normalize(p+r*t-uBoxC); }
`;
const C = THREE.ShaderChunk;
const ENV_PARS = C.envmap_physical_pars_fragment.replace('reflectVec = inverseTransformDirection( reflectVec, viewMatrix );', 'reflectVec = boxProj( vWP, inverseTransformDirection( reflectVec, viewMatrix ) );');
const MAPS = flag => C.lights_fragment_maps
  .replace('iblIrradiance += getIBLIrradiance( geometryNormal );', '')
  .replace('#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )', `
  vec3 wN = inverseTransformDirection( geometryNormal, viewMatrix );
  vec3 gI = ${flag.wide ? 'uBake>.5 ? giE( vWP + wN*.6, wN ) : giWide( vWP, ' + (flag.wide === 'cove' ? 'mix(vec3(0.,-1.,0.),wN,.35)' : 'wN') + ', ' + (flag.wide === 'cove' ? '8.2' : 'min(vWP.y,8.6)') + ' )' : 'giE( vWP + wN*.6, wN )'};
  ${flag.trans ? `gI += ${flag.trans.toFixed(2)}*giE( vWP - wN*.6, -wN );` : ''}
  ${flag.lm ? `{ vec2 lu=lmUV(vWP); float w=lmW(lu); vec3 lE=texture2D(${flag.lm === 'floor' ? 'lmF' : 'lmC'},lu).rgb*uGI; gI=mix(gI,lE,w); }` : ''}
  if(uBake<.5){ vec2 sq=(vWP.xz-vec2(-11.,-14.))/vec2(8.,7.5); gI*=1.+uSeat*exp(-dot(sq,sq))*smoothstep(8.,4.,vWP.y); // evening: a little more light on the seating
  ${flag.wide === 'cove' ? 'gI*=uCoveG*vec3(1.03,1.,.94);' : ''}
  ${flag.wide === 'column' ? 'float cs=dot(wN.xz,vec2(-.93,.37)); gI*=1.+.10*cs-.26*(1.-cs)*(1.-cs)*.5-.10*cs*cs;' : ''} } // round form: brighter on the window side, falling away to the right
  #if defined( USE_ENVMAP )
    iblIrradiance += gI;
  #else
    irradiance += gI;
  #endif
  #if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )`)
  .replace(/(#endif\s*)$/, `
    { vec3 rV = inverseTransformDirection( reflect( -geometryViewDir, geometryNormal ), viewMatrix );
      float so = dot(gI,vec3(.333))/max(dot(getIBLIrradiance(geometryNormal),vec3(.333)),1e-3); radiance *= clamp(so*1.15,${(flag.spec ?? .25).toFixed(2)},1.15);
      #ifdef USE_CLEARCOAT
        clearcoatRadiance *= clamp(so*1.15,.35,1.1);
      #endif
    }
  $1`);
const PHYS = tr => C.lights_physical_pars_fragment.replace('reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );', `irradiance += ${tr.toFixed(2)}*saturate(-dot(geometryNormal,directLight.direction))*directLight.color; reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );`);

export const interior = [];
// software rendering spends most of its start-up compiling shaders, so there the finishes share a few simple ones
let LOW = false; export const setLow = v => { LOW = v; };
export function inMat(o, flag = {}) {
  const u = flag.user || {};
  if (LOW) { const { normalMap, normalScale, roughnessMap, sheen, sheenRoughness, sheenColor, clearcoat, clearcoatRoughness, ...rest } = o; o = rest; flag = { ...flag, spec: undefined, trans: flag.trans ? .5 : undefined }; }
  const m = new THREE.MeshPhysicalMaterial(o); m.userData = { ...u, thin: !!flag.thin }; interior.push(m);
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, U);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying float vGl;').replace('#include <project_vertex>', `#include <project_vertex>
      { vec4 w4=vec4(transformed,1.);
      #ifdef USE_INSTANCING
        w4=instanceMatrix*w4;
      #endif
      vWP=(modelMatrix*w4).xyz; vGl=uv.x; }`);
    let f = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying float vGl;\n' + GLSL_GI)
      .replace('#include <envmap_physical_pars_fragment>', ENV_PARS).replace('#include <lights_fragment_maps>', MAPS(flag));
    if (flag.trans) f = f.replace('#include <lights_physical_pars_fragment>', PHYS(flag.trans));
    if (flag.glow) f = f.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uCove*vGl;');
    if (flag.color) f = f.replace('#include <map_fragment>', '#include <map_fragment>\n' + flag.color);
    f = f.replace('#include <dithering_fragment>', `#include <dithering_fragment>\n if(uBake>.5){ ${flag.thin ? '' : 'if(!gl_FrontFacing) gl_FragColor=vec4(0.); else'} gl_FragColor.a=1.; }`);
    s.fragmentShader = f;
  };
  m.customProgramCacheKey = () => 'in' + JSON.stringify({ ...flag, user: undefined });
  return m;
}

export function makeMaterials(manager, maxA) {
  const L = new THREE.TextureLoader(manager);
  const tx = (n, size, srgb = false, rot = 0) => { const t = L.load('./assets/tex/' + n + '.jpg'); t.wrapS = t.wrapT = THREE.RepeatWrapping; const [a, b] = Array.isArray(size) ? size : [size, size]; t.repeat.set(1 / a, 1 / b); t.rotation = rot; t.anisotropy = maxA; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  const set = (n, size, ns = 1, rough = true) => ({ map: tx(n + '_diff', size, true), normalMap: tx(n + '_nor', size), normalScale: new THREE.Vector2(ns, ns), ...(rough ? { roughnessMap: tx(n + '_rough', size) } : {}) });
  const cv = (c, size, srgb = false) => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / size, 1 / size); t.anisotropy = maxA; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  const D = THREE.DoubleSide;
  // procedural maps: fine plaster, chunky weave, leaf blade
  const plasterN = cv(normalFrom(256, 256, (u, v) => fbm(u, v, 6, 5), 2.2), 5);
  const weaveH = (u, v) => { const n = 30, a = Math.sin(u * n * Math.PI * 2) * .5 + .5, b = Math.sin(v * n * Math.PI * 2) * .5 + .5, k = ((Math.floor(u * n * 2) + Math.floor(v * n * 2)) & 1); const c = fbm(Math.floor(u * n * 2) / (n * 2), Math.floor(v * n * 2) / (n * 2), 52, 1); return (k ? a : b) * (.2 + .55 * c) + fbm(u, v, 26, 3) * .9; };
  const weaveN = cv(normalFrom(512, 512, weaveH, 2.6), .5);
  const weaveC = cv(pixels(512, 512, (u, v) => { const h = weaveH(u, v), s = fbm(u, v, 5, 5, 40), t = fbm(u + .3, v, 48, 3, 24), k = 220 + 34 * (h - .7) + 3 * (s - .5) + 26 * (t - .5); return [k, k * .99, k * .972]; }), .5, true);
  const vein = (u, v) => { const x = Math.abs(u - .5) * 2, mid = Math.exp(-((x / .035) ** 2)), s = Math.sin((v * 1.0 - x * .16) * 150); return mid * 1.2 + .22 * s * (1 - mid) * (1 - x * .5); };
  const leafN = cv(normalFrom(256, 512, vein, 1.5), 1);
  const leafC = cv(pixels(256, 512, (u, v) => { const x = Math.abs(u - .5) * 2, mid = Math.exp(-((x / .04) ** 2)), h = vein(u, v), n = fbm(u, v, 5, 4), k = .82 + .1 * h + .35 * (n - .5); return [mid * 90 + (66 + 22 * v) * k, mid * 70 + (102 + 16 * v) * k, mid * 40 + (46 - 8 * v) * k]; }), 1, true);
  leafC.repeat.set(1, 1); leafN.repeat.set(1, 1);

  const glowUp = cv(pixels(4, 64, (u, v) => { const k = 255 * Math.min(1, Math.max(0, (1 - v - .17) / .17)) ** 2.2; return [k, k, k]; }), 1);
  const LEAF = 'float gl0=dot(diffuseColor.rgb,vec3(.3,.6,.1)); diffuseColor.rgb=mix(vec3(gl0)*vec3(1.,1.02,.86),diffuseColor.rgb,.7);';
  const leafM = (color, roughness) => inMat({ color, roughness, map: leafC, normalMap: leafN, normalScale: new THREE.Vector2(.45, .45), side: D }, { thin: true, trans: .55, color: LEAF, user: { skipBake: true } });
  const M = {
    plaster: inMat({ color: '#e9e4dc', roughness: .9, specularIntensity: .3, normalMap: plasterN, normalScale: new THREE.Vector2(.09, .09) }),
    ceiling: inMat({ color: '#f6f1ec', roughness: .95 }, { lm: 'ceil', spec: .1 }),
    cove: inMat({ color: '#d9d0c5', roughness: .95 }, { glow: true, spec: .1, wide: 'cove' }),
    lip: inMat({ color: '#f6f1ec', roughness: .95 }, { glow: true, spec: .1, wide: 'cove' }),
    column: inMat({ color: '#efebe5', roughness: .9, specularIntensity: .4 }, { wide: 'column', spec: .1 }),
    floor: inMat({ color: '#f4eee6', roughness: .35, map: tx('floor_diff', 24, true), normalMap: tx('floor_nor', 24), normalScale: new THREE.Vector2(.15, .15), specularIntensity: .8 }, { lm: 'floor', spec: .3, color: 'vec3 fm=textureLod(map,vMapUv,10.).rgb*diffuse; diffuseColor.rgb=mix(fm,diffuseColor.rgb,.7); float fl=dot(diffuseColor.rgb,vec3(.3,.6,.1)); diffuseColor.rgb=mix(vec3(fl)*vec3(1.08,1.,.87),diffuseColor.rgb,.35)*.97;' }),
    balconyFloor: inMat({ color: '#e6e0d8', roughness: .6, map: tx('floor_diff', 24, true) }, {}),
    oak: inMat({ color: '#e3d2b6', roughness: .78, ...set('oak2', [3.2, 6.5], .35), specularIntensity: .22 }, { color: 'float ol=dot(diffuseColor.rgb,vec3(.3,.6,.1)); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(ol)*vec3(1.08,1.,.88),.7)*1.95;' }),
    oakDark: inMat({ color: '#5f4a34', roughness: .8 }),
    teak: inMat({ color: '#c0ab90', roughness: .55, ...set('oak2', [1.2, 3], .4) }),
    bronze: inMat({ color: '#7d6242', roughness: .36, metalness: .88 }),
    bronzeSoft: inMat({ color: '#8b7660', roughness: .5, metalness: .7 }),
    frame: inMat({ color: '#86705a', roughness: .42, metalness: .75 }),
    darkMetal: inMat({ color: '#26221f', roughness: .42, metalness: .55 }),
    blackGlass: inMat({ color: '#0d0c0c', roughness: .16, specularIntensity: .55 }),
    ovenIn: inMat({ color: '#1d1a18', roughness: .3 }),
    steel: inMat({ color: '#a9a49c', roughness: .3, metalness: 1 }),
    darkwood: inMat({ color: '#6d5c52', roughness: .5, ...set('darkwood', [1.6, .8], .5) }),
    tableTop: inMat({ color: '#5a4f4c', roughness: .3, map: tx('darkwood_diff', [2.4, 1.6], true), normalMap: tx('darkwood_nor', [2.4, 1.6]), normalScale: new THREE.Vector2(.25, .25), clearcoat: .5, clearcoatRoughness: .22 }, { spec: .5 }),
    stoneIsland: inMat({ color: '#e6ded3', roughness: .62, specularIntensity: .5, map: tx('marble3_diff', [6.4, 5.2], true), roughnessMap: tx('marble3_rough', [6.4, 5.2]) }, { color: 'float sl=dot(diffuseColor.rgb,vec3(.3,.6,.1)); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(sl)*vec3(1.06,1.,.93),.78); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.60,.56,.51),.62)*1.1;' }),
    stoneSplash: inMat({ color: '#efe4d6', roughness: .4, map: tx('marble_diff', [5.4, 5.4], true) }, { color: 'vec3 s2=texture2D(map,vMapUv*2.3+.37).rgb; float sl=dot(diffuseColor.rgb,vec3(.3,.6,.1)); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(sl)*vec3(1.08,1.,.88),.45); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.74,.69,.62),.4)*mix(vec3(.86),vec3(1.14),smoothstep(.35,.72,s2.g))*1.16;' }),
    stoneTable: inMat({ color: '#f3ece1', roughness: .34, map: tx('travertine_diff', [7, 5], true) }, { color: 'float sl=dot(diffuseColor.rgb,vec3(.3,.6,.1)); diffuseColor.rgb=mix(vec3(sl)*vec3(1.05,1.,.92),vec3(.7,.66,.6),.45)*1.06;' }),
    sofa: inMat({ color: '#d2c1a9', roughness: .95, map: weaveC, normalMap: weaveN, normalScale: new THREE.Vector2(.32, .32), sheen: .3, sheenRoughness: .6, sheenColor: '#ded2c0' }, { spec: .1 }),
    boucle: inMat({ color: '#ddd5c9', roughness: .95, map: weaveC, normalMap: weaveN, normalScale: new THREE.Vector2(.4, .4), sheen: .3, sheenRoughness: .6, sheenColor: '#efe8dc' }, { spec: .1 }),
    dining: inMat({ color: '#dccdb6', roughness: .95, map: weaveC, normalMap: weaveN, normalScale: new THREE.Vector2(.3, .3), sheen: .3, sheenRoughness: .6, sheenColor: '#efe6d6' }, { spec: .1 }),
    oat: inMat({ color: '#cdbb9f', roughness: .95, map: weaveC, normalMap: weaveN, normalScale: new THREE.Vector2(.5, .5), sheen: .3, sheenRoughness: .6, sheenColor: '#e6dccb' }, { spec: .1 }),
    mocha: inMat({ color: '#8f7159', roughness: .95, map: weaveC, normalMap: weaveN, normalScale: new THREE.Vector2(.5, .5), sheen: .3, sheenRoughness: .5, sheenColor: '#b0947a' }, { spec: .1 }),
    throwM: inMat({ color: '#efe6d6', roughness: .95, map: weaveC, normalMap: weaveN, normalScale: new THREE.Vector2(.25, .25), sheen: .35, sheenRoughness: .5, sheenColor: '#fff4e4', side: D }, { spec: .1, thin: true, trans: .12 }),
    rug: inMat({ color: '#e2dbd4', roughness: 1, ...set('rug', 1.15, 2.4, false), sheen: .5, sheenRoughness: .7, sheenColor: '#8d7f73' }, { lm: 'floor', spec: 0, color: 'float rl=dot(diffuseColor.rgb,vec3(.33)); float rm=texture2D(map,vMapUv*.093).g/.24, rs=texture2D(map,vMapUv*.31+.4).g/.24; diffuseColor.rgb=mix(diffuseColor.rgb,vec3(rl)*vec3(1.08,.99,.93),.6)*mix(.78,1.16,clamp(rm-.5,0.,1.))*mix(.86,1.1,clamp(rs-.5,0.,1.))*vec3(.80,.74,.67);' }),
    rugEdge: inMat({ color: '#7d6a5a', roughness: 1 }, { spec: 0 }),
    sheer: inMat({ color: '#f3ebdf', roughness: .95, ...set('linen', 1.4, .7), side: D }, { thin: true, trans: .55, spec: 0, user: { noReceive: true, noAO: true } }),
    canvas: inMat({ color: '#f4eee2', roughness: .95, ...set('linen', 1.2, .7), side: D }, { thin: true, trans: .35, spec: 0 }),
    leaf: leafM('#dfe2d4', .42), leaf2: leafM('#f0ecc4', .46), leaf3: leafM('#aebfae', .38),
    leafSm2: inMat({ color: '#94a68c', roughness: .5, map: leafC, side: D }, { thin: true, trans: .5, color: LEAF, user: { skipBake: true } }),
    leafSm: inMat({ color: '#bcc7ab', roughness: .5, map: leafC, side: D }, { thin: true, trans: .5, color: LEAF, user: { skipBake: true } }),
    leafPale: inMat({ color: '#dcdba8', roughness: .55, map: leafC, side: D }, { thin: true, trans: .5, color: LEAF, user: { skipBake: true } }),
    stem: inMat({ color: '#7d8c4e', roughness: .6 }, { user: { skipBake: true } }),
    twig: inMat({ color: '#5b4636', roughness: .8 }, { user: { skipBake: true } }),
    pot: inMat({ color: '#6f6b66', roughness: .85, normalMap: plasterN, normalScale: new THREE.Vector2(.7, .7) }),
    soil: inMat({ color: '#3a2d22', roughness: 1 }),
    ceramicDark: inMat({ color: '#4a443f', roughness: .55, normalMap: plasterN, normalScale: new THREE.Vector2(.25, .25) }),
    ceramicGrey: inMat({ color: '#6d645c', roughness: .5, normalMap: plasterN, normalScale: new THREE.Vector2(.2, .2) }),
    bowl: inMat({ color: '#5d5854', roughness: .5 }),
    dish: inMat({ color: '#cbb39c', roughness: .5, side: D }, { thin: true }),
    wax: inMat({ color: '#f3ead9', roughness: .55, emissive: '#000' }),
    paper: inMat({ color: '#f1ece2', roughness: .9 }), bookA: inMat({ color: '#e9e5dd', roughness: .6 }), bookB: inMat({ color: '#d9d2c6', roughness: .6 }),
    bookR: inMat({ color: '#8a3b2a', roughness: .6 }), bookK: inMat({ color: '#2b2a29', roughness: .6 }), bookT: inMat({ color: '#b98a5a', roughness: .6 }),
    ink: inMat({ color: '#4a443e', roughness: .8 }),
    chairWood: inMat({ color: '#3a2e27', roughness: .5 }),
    glowLow: inMat({ color: '#000', emissive: '#ffffff', roughness: 1 }, { user: { noCast: true } }),
    rubber: inMat({ color: '#1b1917', roughness: .9 }),
    glowStrip: inMat({ color: '#000', emissive: '#ffffff', roughness: 1 }, { user: { noCast: true } }),
    shade: inMat({ color: '#1f1c1a', roughness: .5, metalness: .4, side: D, emissive: '#000', emissiveMap: glowUp }, { thin: true }),
    lampGlow: inMat({ color: '#000', emissive: '#ffffff', roughness: 1 }, { user: { noCast: true } }),
    slabEdge: inMat({ color: '#6b5a45', roughness: .45, metalness: .6 }),
  };
  for (const k of ["plaster", "slabEdge", "ceiling", "oak"]) M[k].shadowSide = D; // sheets must stop the sun from either side
  return M;
}
