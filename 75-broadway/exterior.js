// Biscayne Bay from about 450 ft: photographic sky, shaded water, green shoreline and towers.
import * as THREE from 'three';
import * as L from './lib.js';
const { sin, cos, PI, TAU, mix, min, max, rng, V3, DEG } = L;
const GY = -452;
export const X = {
  sk0: { value: null }, sk1: { value: null }, sk2: { value: null }, uW: { value: V3(1, 0, 0) }, uSunAz: { value: V3() },
  uSun: { value: V3(-1, .5, 0) }, uSunC: { value: new THREE.Color() }, uAmbX: { value: new THREE.Color() }, uNight: { value: 0 }, uExt: { value: 1 }, uBoost: { value: 1 }, uHazeD: { value: 30000 },
  uShallow: { value: new THREE.Color() }, uDeep: { value: new THREE.Color() }, tN: { value: null }, uIsl: { value: [] }, uSky: { value: Array.from({ length: 12 }, () => new THREE.Color()) },
};
const SKY = `
uniform sampler2D sk0,sk1,sk2; uniform vec3 uW,uSunAz,uSun,uSunC,uAmbX; uniform float uNight,uExt,uBoost,uHazeD; uniform vec3 uSky[12];
vec3 sat3(vec3 c,float s){ float l=dot(c,vec3(.25,.6,.15)); return max(mix(vec3(l),c,s),0.); }
vec2 eq(vec3 d,float az){ return vec2(.6+(atan(d.x,-d.z)-az)/6.2831853, .5+asin(clamp(d.y,-1.,1.))/3.14159265); }
vec3 grad(vec3 h,vec3 m,vec3 z,float e){ return e<.16?mix(h,m,smoothstep(0.,1.,e/.16)*.6+.4*e/.16):mix(m,z,smoothstep(0.,1.,min((e-.16)/.5,1.))); }
vec3 cloud(sampler2D t,vec2 u,float lod,float k){ vec3 a=textureLod(t,u,lod).rgb, b=textureLod(t,u,7.).rgb; return clamp(mix(vec3(1.),a/max(b,.02),k),.72,1.5); }
vec3 skyAt(vec3 d,float lod){ d=normalize(vec3(d.x,max(d.y,.004),d.z)); float e=d.y; vec3 c=vec3(0.); vec3 sd=normalize(vec3(uSun.x,max(uSun.y,.05),uSun.z)); float ca=max(dot(d,sd),0.), az=dot(normalize(d.xz),normalize(uSun.xz))*.5+.5;
  if(uW.x>0.) c+=uW.x*mix(grad(uSky[0],uSky[1],uSky[2],e*1.35),uSky[3],pow(az,10.)*exp(-e*2.4)*.85)*cloud(sk0,eq(d,uSunAz.x),lod,.75);
  if(uW.y>0.) c+=uW.y*mix(grad(uSky[4],uSky[5],uSky[6],e),uSky[7],pow(az,6.)*exp(-e*3.4)*.9)*sat3(cloud(sk1,eq(d,uSunAz.y),lod,.8),.1);
  if(uW.z>0.) c+=uW.z*mix(grad(uSky[8],uSky[9],uSky[10],e),uSky[11],pow(az,7.)*exp(-e*8.)*.8)*cloud(sk2,eq(d,uSunAz.z),lod,.8);
  c+=uSunC*(pow(ca,18.)*.02+pow(ca,90.)*.05+pow(ca,1400.)*1.2)*(uW.x+uW.y); return c; }
vec3 hazeAt(vec3 d){ return skyAt(vec3(d.x,.012*length(d.xz),d.z),5.); }
`;
const VS = 'varying vec3 vP; varying vec3 vNo; varying vec2 vUv; varying vec4 vA; ';
const NOISE = `
float h2(vec2 p){ p=fract(p*vec2(.1031,.1030)); p+=dot(p,p.yx+33.33); return fract((p.x+p.y)*p.x*1.7+p.y); }
float vno(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y); }
float fb(vec2 p){ return vno(p)*.5+vno(p*2.03+7.)*.25+vno(p*4.1+3.)*.125+vno(p*8.3)*.0625; }`;

export function buildExterior(manager, low) {
  const scene = new THREE.Scene(), tl = new THREE.TextureLoader(manager), load = n => { const t = tl.load(`./assets/sky/${n}.jpg`); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; return t; };
  X.sk0.value = load('day'); X.sk1.value = load('golden'); X.sk2.value = load('blue');
  const nt = new THREE.CanvasTexture(L.normalFrom(256, 256, (u, v) => L.fbm(u, v, 7, 5, 9), 3.2)); nt.wrapS = nt.wrapT = THREE.RepeatWrapping; nt.anisotropy = 8; X.tN.value = nt;
  const sky = new THREE.Mesh(new THREE.SphereGeometry(400000, 48, 32), new THREE.ShaderMaterial({ uniforms: X, side: THREE.BackSide, depthWrite: false, vertexShader: VS + 'void main(){ vP=position; gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*position,1.); gl_Position.z=gl_Position.w; }', fragmentShader: 'varying vec3 vP;' + SKY + 'void main(){ gl_FragColor=vec4(skyAt(normalize(vP),0.)*uExt*uBoost,1.); }' }));
  sky.frustumCulled = false; sky.renderOrder = 10; scene.add(sky);

  // towers: [azimuth left of plan-up, distance, height, width, depth, turn, style, plan exponent]
  const at = (az, d) => [-sin(az * DEG) * d, -cos(az * DEG) * d];
  const TW = [[46.4, 3050, 372, 150, 84, .5, 0, 5], [44.4, 4000, 520, 96, 88, .3, 1, 3], [41.6, 5200, 300, 120, 90, .1, 0, 6], [62.5, 5600, 318, 170, 80, 1.1, 0, 4], [65.4, 6100, 430, 100, 96, .4, 1, 2.6], [58.8, 7600, 300, 130, 90, .7, 0, 5], [78, 4700, 352, 140, 86, 1.4, 0, 5], [81.5, 5400, 455, 96, 92, .2, 1, 3], [97, 3900, 330, 150, 80, 1.5, 0, 6], [31, 8200, 420, 130, 100, .3, 1, 4], [27.8, 7400, 330, 160, 90, .2, 0, 5],
  [19.4, 9000, 400, 120, 110, .1, 1, 3], [18.2, 7600, 300, 150, 90, .5, 0, 5], [16.6, 9900, 520, 120, 120, .2, 1, 4], [15.2, 8600, 350, 150, 100, .1, 0, 5], [13.9, 10500, 470, 130, 110, .6, 1, 3], [21.5, 11000, 480, 130, 120, .3, 0, 4], [12.4, 9000, 330, 170, 90, .2, 0, 5], [10.6, 11800, 560, 140, 120, .4, 1, 3], [23.6, 12500, 420, 160, 120, .1, 1, 5]];
  const near0 = TW.length; { const r = rng(311); // hazy low skyline on the far shores
    for (let i = 0; i < 40; i++) { const t = r(), az = 11 + 23 * r(), d = 14500 + 4500 * r(); TW.push([az, d, 90 + 360 * t * t, 80 + 80 * r(), 80 + 50 * r(), r(), r() > .6 ? 1 : 0, 3 + 3 * r()]); } }
  const far1 = TW.length; // waterfront cluster seen past the column and over the balcony
  TW.push([37.6, 7480, 482, 120, 96, .4, 1, 3], [35.6, 6760, 370, 150, 88, .2, 0, 5], [33.4, 8040, 627, 110, 104, .6, 1, 3.4], [29.6, 7000, 448, 140, 92, .3, 0, 5], [26, 7720, 683, 116, 108, .5, 1, 2.8], [24.3, 6600, 336, 160, 90, .1, 0, 6], [22.6, 8280, 582, 130, 110, .3, 1, 4], [20.6, 7320, 493, 150, 96, .7, 0, 5], [17.4, 7960, 717, 120, 112, .2, 1, 3], [14.6, 7480, 426, 160, 96, .4, 0, 5], [39.6, 8520, 538, 120, 110, .2, 1, 3.5], [11.8, 8440, 605, 130, 110, .3, 1, 4], [31.8, 8920, 526, 140, 100, .8, 0, 5], [8.5, 7800, 470, 150, 96, .5, 0, 5], [5.5, 8600, 627, 120, 110, .2, 1, 3]);
  { const r = rng(727); for (let i = 0; i < 46; i++) { const az = 2 + 38 * (i + r()) / 46, d = (az < 23 ? 9000 + 4000 * r() : 6900 + 1100 * r()); TW.push([az, d, 150 + 330 * r() ** 1.5, 90 + 80 * r(), 80 + 50 * r(), r(), r() > .55 ? 1 : 0, 3 + 3 * r()]); } }
  for (let i = far1; i < far1 + 15; i++) TW[i][2] *= 1.12;
  const mid1 = far1 + 15;
  const isl = []; for (const [az, d, , w] of TW.slice(0, near0)) { const [x, z] = at(az, d); isl.push(new THREE.Vector4(x, z, x, z)); } // neighbours share one shoreline
  const join = (a, b) => { isl[a].z = isl[b].x; isl[a].w = isl[b].y; }; join(0, 1); join(1, 2); join(2, 9); join(3, 4); join(4, 5); join(6, 7); join(7, 4); join(9, 10); { const q = at(108, 4300); isl[8].z = q[0]; isl[8].w = q[1]; } while (isl.length < 20) isl.push(new THREE.Vector4(0, 1e6, 0, 1e6)); X.uIsl.value = isl.slice(0, 20);

  // ground and bay in one shader, so shore and horizon never show an edge
  const LAND = NOISE + `uniform vec4 uIsl[20];
  float landD(vec2 p){ float n=(fb(p/900.)-.47)*700.+(fb(p/170.)-.47)*90.; float sh=p.x+700.+.44*max(-p.y,0.)-max(-p.y-9000.,0.)*.2; float d=sh+n; float n2=(fb(p/520.+2.)-.47)*620.+(fb(p/90.)-.47)*70.; for(int i=0;i<20;i++){ vec2 A=uIsl[i].xy, B=uIsl[i].zw-A, q=p-A; float h=clamp(dot(q,B)/max(dot(B,B),1.),0.,1.); d=max(d,210.-length(q-B*h)+n2); }
    float r=length(p), a=atan(-p.x,-p.y); float key=4300.*step(1.03,a)*smoothstep(1.62,1.45,a)-abs(r-25000.-2500.*sin(a*5.))-300.; float isl2=1700.*step(.18,a)*step(a,.56)-abs(r-17500.+4000.*(a-.4)); float front=min(min((a-.36)*r,(0.73-a)*r),min(r-6500.,8200.-r)); d=max(d,max(max(key,isl2),front-150.)+n*1.6); return d; }`;
  const ground = new THREE.Mesh(new THREE.RingGeometry(1, 260000, 128, 60).rotateX(-PI / 2), new THREE.ShaderMaterial({
    uniforms: X, side: THREE.DoubleSide, vertexShader: VS + `void main(){ vec3 q=position; float r=length(q.xz); q.xz*=pow(r/260000.,1.6); vP=vec3(q.x,${GY.toFixed(1)},q.z); gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.); }`,
    fragmentShader: 'varying vec3 vP; uniform sampler2D tN; uniform vec3 uShallow,uDeep;' + SKY + LAND + `
    void main(){ vec3 V=vP-cameraPosition; float dist=length(V); V/=dist; vec2 p=vP.xz; vec3 col; float d=landD(p), px=dist*.0016;
      { // water
        float f1=1./(1.+px/5.), f2=1./(1.+px/22.), f3=1./(1.+px/90.);
        vec2 n=(texture2D(tN,p/61.).xy-.5)*.34*f1+(texture2D(tN,p.yx/233.+.3).xy-.5)*.26*f2+(texture2D(tN,p/1130.+.7).xy-.5)*.16*f3+(texture2D(tN,p.yx/5300.).xy-.5)*.07;
        vec3 N=normalize(vec3(n.x,1.,n.y)); float nv=max(dot(N,-V),0.); float F=.02+.98*pow(1.-min(nv+.09,1.),5.); F*=mix(.82,.5,uW.y);
        vec3 R=reflect(V,N); R.y=abs(R.y)+.03+.16*uW.y; vec3 re=skyAt(normalize(R),3.);
        float sh=smoothstep(-1300.,-10.,d)*.8+.6*smoothstep(.36,.70,fb(p/4200.+4.)); vec3 base=mix(uDeep,uShallow,clamp(sh,0.,1.)); base*=.88+.3*fb(p/vec2(2600.,900.)); base*=mix(1.,.62,smoothstep(.55,.72,fb(p/760.+11.))*smoothstep(-2600.,-60.,d)*.5);
        col=mix(base*(uAmbX+uSunC*max(uSun.y,0.)*.16),re,F);
        vec3 Hh=normalize(uSun-V); float gr=max(dot(normalize(vec3(n.x*1.6,1.,n.y*1.6)),Hh),0.); col+=uSunC*(pow(gr,260.)*1.1+pow(gr,40.)*.03)*step(0.,uSun.y+.02);
        col+=vec3(.55)*smoothstep(-14.,-2.,d)*step(d,0.)*uAmbX*.6*(1.-smoothstep(.05,.5,uNight));
        if(uNight>.05){ float a=atan(-V.x,-V.z); float zone=smoothstep(.38,.5,a)*smoothstep(.86,.74,a); float st=vno(vec2(a*260.,3.)); float rip=smoothstep(.45,.85,vno(vec2(a*120.,log(dist)*420.))); col+=vec3(1.,.6,.28)*uNight*zone*smoothstep(.5,.9,st)*rip*.16*smoothstep(4500.,6500.,dist)*step(dist,7000.); col*=mix(1.,.8,uNight); }
      }
      if(d>0.){ // tree canopy, roofs and streets
        float c1=fb(p/46.), c2=fb(p/13.+5.), nearK=1./(1.+px/9.); vec3 g=mix(vec3(.035,.062,.022),vec3(.105,.135,.05),c1*1.2+(c2-.45)*nearK*1.3); 
        vec2 cl=floor(p/vec2(88.,74.)), q=fract(p/vec2(88.,74.)); float rh=h2(cl); float bl=smoothstep(.12,.16,q.x)*smoothstep(.75,.7,q.x)*smoothstep(.2,.24,q.y)*smoothstep(.72,.68,q.y)*step(.66,rh)*step(45.,d); g=mix(g,vec3(.5,.47,.43)*(.6+.6*h2(cl+3.)),bl*.85);
        float st=max(smoothstep(.985,.995,fract(p.x/352.)),smoothstep(.98,.993,fract(p.y/296.)))*step(45.,d); g=mix(g,vec3(.2,.2,.2),st*.7); g=mix(mix(vec3(.42,.38,.3),vec3(.08,.08,.07),smoothstep(.05,.6,uNight)),g,smoothstep(0.,26.,d));
        float shd=clamp(.62+.9*(c1-fb((p-uSun.xz*14.)/46.))*3.,.25,1.25); vec3 lg=g*(uAmbX*.9+uSunC*max(uSun.y+.05,0.)*.3*shd);
        lg+=vec3(1.5,.85,.4)*uNight*.5*step(.93,h2(floor(p/17.)))*exp(-px*.12)*step(45.,d);
        if(uNight>.05){ float cs=mix(40.,160.,smoothstep(8.,40.,px)); vec2 cc=floor(p/cs), cq=fract(p/cs)-.5; float hh=h2(cc+17.); float dot1=smoothstep(.5,.1,length(cq))*step(.62,hh); float avg=.10*vno(p/600.)+.015; float L1=mix(dot1*1.3,avg*.7,smoothstep(25.,70.,px)); float rd=max(smoothstep(.06,.0,abs(fract(p.x/352.)-.5)),smoothstep(.06,.0,abs(fract(p.y/296.)-.5))); lg+=mix(vec3(1.,.55,.22),vec3(1.,.8,.55),h2(cc+3.))*uNight*(L1*.9+rd*.35)*step(30.,d); lg+=vec3(1.,.7,.4)*uNight*.5*smoothstep(60.,15.,abs(d-40.))*(.5+vno(p/50.))*smoothstep(3500.,6000.,dist); } col=lg; }
      float hz=1.-exp(-pow(dist/(uHazeD*mix(2.6,3.2,uNight)),1.15)); hz=mix(hz,1.,smoothstep(90000.,240000.,dist)); if(d>0.) hz=max(hz,.8*smoothstep(12000.,20000.,dist)); col=mix(col,hazeAt(V),hz); gl_FragColor=vec4(col*uExt,1.); }` }));
  ground.frustumCulled = false; ground.renderOrder = -5; scene.add(ground);

  // tower geometry: real projecting slabs and rails over a shaded facade
  const fac = new THREE.ShaderMaterial({ uniforms: X, vertexShader: 'attribute vec4 aA; ' + VS + 'void main(){ vP=position; vNo=normal; vUv=uv; vA=aA; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }', fragmentShader: VS + SKY + NOISE + `
    void main(){ vec3 V=vP-cameraPosition; float dist=length(V); V/=dist; vec3 N=normalize(vNo); if(dot(N,V)>0.) N=-N; float px=dist*.0012; float kind=vA.x, seed=vA.y; vec3 alb=vec3(.8,.79,.76), em=vec3(0.); float gl=0.;
      if(kind<1.5){ float fl=10.6, fv=vUv.y/fl, fi=floor(fv), ff=fract(fv); float bw=kind<.5?26.:15., bu=vUv.x/bw, bi=floor(bu), bf=fract(bu); float r=h2(vec2(bi+seed*7.,fi+seed*31.)), rb=h2(vec2(bi+seed*3.,seed*5.));
        float aw=px/fl; // storeys: white slab edge, shaded recess below it, glass with a slim frame, solid party walls between homes
        float slab=smoothstep(.80-aw,.80+aw,ff), shade=mix(.42,1.,smoothstep(.80,.30,ff)); float mw=px/bw+.004, mul=1.-smoothstep(.012,.012+mw,min(abs(bf-.34),abs(bf-.67))); float wall=kind<.5?step(.62,rb)*step(bf,.62)+(1.-smoothstep(.03,.03+mw,min(bf,1.-bf))):(1.-smoothstep(.012,.012+mw,min(bf,1.-bf)))*.5;
        float solid=clamp(max(max(slab*(kind<.5?1.:.8),mul*.45),wall),0.,1.); solid=mix(solid,kind<.5?.52:.3,smoothstep(5.,20.,px)); gl=1.-solid;
        vec3 gc=mix(vec3(.06,.075,.08),vec3(.16,.18,.185),r)*shade; if(kind>.5) gc=mix(gc,vec3(.07,.13,.15)*shade,.6); vec3 wc=mix(vec3(.83,.81,.77),vec3(.76,.77,.77),fract(seed*.37)); wc*=mix(.80,1.,slab); if(kind>.5) wc*=.86; alb=mix(gc,wc,solid);
        // evening: homes light up in uneven groups, some dim behind curtains, a few bright
        float home=h2(vec2(floor(bi*.5)+seed*11.,fi*1.7+seed)), grp=vno(vec2(bi*.31+seed*9.,fi*.23)); float on=step(.80-.42*grp,home), br=pow(h2(vec2(fi+seed*2.,bi*2.3)),2.2); float room=mix(.35,1.,step(.34,bf)*step(bf,.67)+step(.5,r)); float lit=on*(.10+1.1*br)*room*smoothstep(.0,.16,ff);
        lit=mix(lit,.10+.22*grp*h2(vec2(floor(bi/2.),floor(fi/3.))+seed),smoothstep(6.,22.,px)); em=mix(vec3(1.,.48,.20),vec3(1.,.72,.46),h2(vec2(bi,fi)*1.7+seed))*lit*gl*uNight*.95;
        if(uNight>.05){ float k=smoothstep(.05,1.,uNight); float w2=h2(vec2(floor(vUv.x/22.)+seed*5.,fi*2.1+seed)); float on2=step(.70-.5*(grp-.5),w2); float win=smoothstep(.15,.32,ff)*smoothstep(.78,.62,ff)*smoothstep(.0,.12,fract(vUv.x/22.))*smoothstep(1.,.88,fract(vUv.x/22.)); float l2=on2*win*(.25+.9*pow(h2(vec2(fi,floor(vUv.x/22.))+seed*3.),1.6)); l2=mix(l2,.12+.2*grp,smoothstep(14.,40.,px)); em+=mix(vec3(1.,.52,.22),vec3(1.,.74,.48),h2(vec2(fi*3.,floor(vUv.x/22.)+seed)))*l2*k*1.25; } }
      else if(kind<2.5) alb=vec3(.86,.85,.82); else alb=vec3(.5,.49,.47);
      float ndl=max(dot(N,uSun),0.); vec3 c=alb*(uAmbX*(.62+.38*N.y+.05)*.8+uSunC*ndl*.42); float F=gl*(.06+.8*pow(1.-abs(dot(N,-V)),4.)); vec3 R=reflect(V,N); R.y=abs(R.y)+.02; c+=skyAt(R,4.)*(F+gl*mix(.085,.04,uNight)); c+=em;
      float hz=1.-exp(-pow(dist/(uHazeD*mix(.62,2.4,smoothstep(.05,1.,uNight))),1.3)); c=mix(c,hazeAt(V),hz); gl_FragColor=vec4(c*uExt,1.); }` });
  const P3 = [], N3 = [], U2 = [], A4 = [], I = []; const push = (g, m, k, seed) => { g.applyMatrix4(m); const b = P3.length / 3, p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv; for (let i = 0; i < p.count; i++) { P3.push(p.getX(i), p.getY(i), p.getZ(i)); N3.push(n.getX(i), n.getY(i), n.getZ(i)); U2.push(u ? u.getX(i) : 0, u ? u.getY(i) : 0); A4.push(k, seed, 0, 0); } for (const i of g.index.array) I.push(b + i); };
  const cap = (o, y) => { const g = new THREE.ShapeGeometry(new THREE.Shape(o.map(p => new THREE.Vector2(p[0], -p[1])))); return g.rotateX(-PI / 2).translate(0, y, 0); };
  TW.forEach(([az, d, h, w, dp, tr, st, e], i) => {
    const [x, z] = at(az, d), m = L.M4(x, GY, z, az * DEG + tr * .6), r = rng(i * 17 + 5), FL = 10.6, n = Math.round(h / FL), far = (i >= near0 && i < far1) || i >= mid1, near = !far && d < 8000, seed = i + 1, base = L.superellipse(w / 2, dp / 2, e, far ? 12 : 40);
    // two or three stepped volumes, each a little slimmer than the one below
    const cuts = far ? [0, 1] : st ? [0, .72 + .1 * r(), 1] : [0, .58 + .14 * r(), .86 + .05 * r(), 1]; let o = base, y1 = 0;
    for (let k = 0; k < cuts.length - 1; k++) {
      const f0 = Math.round(n * cuts[k]), f1 = Math.round(n * cuts[k + 1]); if (k) o = L.offset(base, -min(w, dp) * .075 * k); y1 = f1 * FL;
      push(L.sweep(o, [[0, f0 * FL], [0, y1]], true), m, st, seed); push(cap(o, y1), m, 3, seed); if (far) continue;
      push(L.sweep(L.offset(o, .8), [[0, y1], [0, y1 + 4]], true), m, 2, seed);
      if (near) for (let f = max(5, f0 + 1); f <= f1; f++) { const wv = st ? 1.1 : 4 + 2.2 * sin(f * .42 + i * 2.1), y = f * FL, q = o.map((p, a) => { const t = a / o.length * TAU, k2 = st ? 1 : .35 + .65 * Math.max(0, sin(t * 2 + i + f * .06)) ** .5; return k2; }), N = L.outNormals(o), ring = o.map((p, a) => [p[0] + N[a][0] * wv * q[a], p[1] + N[a][1] * wv * q[a]]); push(L.sweep(ring, [[-wv, y - .85], [0, y - .85], [0, y], [-wv, y]], true), m, 2, seed); }
    }
    if (far) return;
    const pod = L.rrect(w * 1.6, dp * 1.8, 14, 3); push(L.sweep(pod, [[0, 0], [0, 42]], true), m, 0, seed + .5); push(cap(pod, 42), m, 3, seed);
    const pn = L.offset(o, -min(w, dp) * .13), ph = 16 + r() * 14; push(L.sweep(pn, [[0, y1], [0, y1 + ph]], true), m, 2, seed); push(cap(pn, y1 + ph), m, 3, seed);
    if (i === 1) for (const q of [-10, 9]) push(new THREE.CylinderGeometry(.7, 1.1, 52, 8).translate(q, y1 + ph + 24, 0), m, 3, seed);
  });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P3, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N3, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U2, 2)); g.setAttribute('aA', new THREE.Float32BufferAttribute(A4, 4)); g.setIndex(I);
  fac.side = THREE.DoubleSide; const tw = new THREE.Mesh(g, fac); tw.frustumCulled = false; scene.add(tw);
  // low-rise blocks and canopy near the shore, only seen from close to the glass
  const inst = (geo, count, place, k) => { const im = new THREE.InstancedMesh(geo, new THREE.ShaderMaterial({ uniforms: X, vertexShader: VS + 'void main(){ vec4 q=instanceMatrix*vec4(position,1.); vP=q.xyz; vNo=normalize(mat3(instanceMatrix)*normal); vUv=vec2(position.y,fract(instanceMatrix[3].x*.013)); vA=vec4(0.); gl_Position=projectionMatrix*viewMatrix*q; }', fragmentShader: VS + SKY + `void main(){ vec3 V=vP-cameraPosition; float dist=length(V); V/=dist; vec3 N=normalize(vNo); vec3 a=${k === 'tree' ? 'mix(vec3(.03,.055,.018),vec3(.12,.15,.055),clamp(vUv.x*.5+.5,0.,1.))*(.75+.5*vUv.y)' : 'mix(vec3(.62,.58,.52),vec3(.8,.78,.74),vUv.y)*(N.y>.5?.85:.75)'}; vec3 c=a*(uAmbX*(.6+.4*N.y)+uSunC*max(dot(N,uSun),0.)*.3); ${k === 'tree' ? '' : 'float w=step(.5,fract(vP.y/11.))*step(.4,fract((vP.x+vP.z)/9.))*step(abs(N.y),.5); c*=1.-.6*w; c+=vec3(1.,.65,.32)*w*uNight*1.1;'} float hz=1.-exp(-pow(dist/uHazeD,1.15)); gl_FragColor=vec4(mix(c,hazeAt(V),hz)*uExt,1.); }` }), count); const m = new THREE.Matrix4(); for (let i = 0; i < count; i++) im.setMatrixAt(i, place(i)); im.frustumCulled = false; scene.add(im); };
  const r = rng(99), spot = () => { for (; ;) { const z = 900 - r() * 4200, sh = -700 - .44 * max(-z, 0), x = sh + 160 + r() ** 1.6 * 1500; if (Math.hypot(x, z) > 330) return [x, z]; } };
  const tg = new THREE.IcosahedronGeometry(1, low ? 1 : 2), tp = tg.attributes.position; for (let i = 0; i < tp.count; i++) { const x = tp.getX(i), y = tp.getY(i), z = tp.getZ(i), k = 1 + .2 * sin(x * 5 + y * 3) * sin(z * 6 + 1) + .1 * sin(y * 9 + x * 7); tp.setXYZ(i, x * k, y * k, z * k); } tg.computeVertexNormals();
  inst(tg, low ? 500 : 2600, () => { const [x, z] = spot(), s = 15 + 20 * r(); return L.M4(x, GY + s * .45, z, r() * 6, 0, 0, [s, s * .8, s]); }, 'tree');
  inst(new THREE.BoxGeometry(1, 1, 1).translate(0, .5, 0), low ? 60 : 190, () => { const [x, z] = spot(); return L.M4(x, GY, z, Math.round(r() * 3) * .4, 0, 0, [50 + 70 * r(), 16 + 70 * r() ** 3, 40 + 50 * r()]); }, 'box');
  return scene;
}
