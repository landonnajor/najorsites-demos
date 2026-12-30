import * as THREE from 'three';
const Q=new URLSearchParams(location.search),CAP=Q.get('capture')==='1',A='assets/';
const canvas=document.getElementById('view'),$=s=>document.querySelector(s);
if(CAP)document.documentElement.classList.add('capture');
const api=window.__walkthrough={duration:20,ready:false,setTime(){}};
const STATES=['day','gold','blue'];
const G=new THREE.WebGLRenderer({canvas,antialias:false,alpha:false,preserveDrawingBuffer:CAP,powerPreference:'high-performance'});
G.autoClear=true;G.toneMapping=THREE.NoToneMapping;G.outputColorSpace=THREE.LinearSRGBColorSpace;G.setClearColor(0xb8c4cc,1);
const maxTex=G.capabilities.maxTextureSize,maxAni=G.capabilities.getMaxAnisotropy();
const SMALL=!CAP&&Q.get('hi')!=='1'&&(Math.min(screen.width,screen.height)<700||maxTex<8192||(navigator.deviceMemory||8)<4);
const SUF=SMALL?'_m':'';
// ------------------------------------------------------------------ look settings per state
// exp: exposure, wb: white balance, pan: brightness of the outside for reflections, up: share of light from above, spec: reflection gain, emit: downlight discs
const LOOK=[
 {exp:1.77,wb:[1.025,1.0,.985],pan:2.0,up:.30,spec:1.,emit:.9,out:[.8,.8,.8],back:1.05,sat:1.0},
 {exp:1.75,wb:[.99,1.0,1.05],pan:1.5,up:.22,spec:1.,emit:3.2,out:[.46,.36,.27],back:1.0,sat:.97},
 {exp:3.25,wb:[1.03,1.0,.97],pan:.55,up:.62,spec:1.,emit:6.,out:[.115,.105,.10],back:1.0,sat:1.0}];
const U={lmMix:{value:0},exA:{value:new THREE.Vector3()},exB:{value:new THREE.Vector3()},envA:{value:null},envB:{value:null},panA:{value:null},panB:{value:null},panG:{value:new THREE.Vector2()},back:{value:new THREE.Vector2(1,1)},camP:{value:new THREE.Vector3()},linOut:{value:0},specOn:{value:1},up:{value:.3},specG:{value:1},outG:{value:new THREE.Vector3(1,1,1)},emit:{value:1},refl:{value:null},res:{value:new THREE.Vector2(1,1)},sat:{value:1},fade:{value:1}};
const COMMON=/*glsl*/`
precision highp float;precision highp sampler2D;precision highp samplerCube;
uniform vec3 outG;uniform float lmMix,linOut,specOn,up,specG,emit,sat;uniform vec3 exA,exB,camP;uniform samplerCube envA,envB;uniform vec2 res;
vec3 dec(vec3 e){e*=e;return e/max(1.-e,vec3(.004));}
// smooth cubic (B-spline) lookup so painted walls show neither texels nor 8-bit steps
vec3 lmS(sampler2D t,vec2 uv){vec2 S=vec2(textureSize(t,0)),p=uv*S-.5,f=fract(p),i=p-f;vec2 g=1.-f,w0=g*g*g/6.,w1=(4.-6.*f*f+3.*f*f*f)/6.,w3=f*f*f/6.,w2=1.-w0-w1-w3,a=w0+w1,b=w2+w3;vec2 q0=(i-.5+w1/a)/S,q1=(i+1.5+w3/b)/S;
 return a.y*(a.x*texture2D(t,q0).rgb+b.x*texture2D(t,vec2(q1.x,q0.y)).rgb)+b.y*(a.x*texture2D(t,vec2(q0.x,q1.y)).rgb+b.x*texture2D(t,q1).rgb);}
vec3 toS(vec3 c){c=max(c,0.);return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c));}
vec3 toL(vec3 c){return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c));}
vec3 aces(vec3 c){ // Hill fit of the ACES filmic RRT+ODT
 const mat3 I=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777);const mat3 O=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);
 c=I*(c/.6);vec3 a=c*(c+.0245786)-.000090537,b=c*(.983729*c+.4329510)+.238081;return clamp(O*(a/b),0.,1.);}
vec4 outc(vec3 c,float a){if(linOut>.5)return vec4(min(c,vec3(40.)),a);float l=dot(c,vec3(.2126,.7152,.0722));c=max(mix(vec3(l),c,sat),0.);return vec4(toS(aces(c)),a);}
// box-projected room reflection
const vec3 BMIN=vec3(-.05,0.,-.1),BMAX=vec3(6.5,3.1,10.6),BC=vec3(3.5,1.45,4.3);
vec3 envS(vec3 p,vec3 r,float lod){vec3 a=(BMAX-p)/r,b=(BMIN-p)/r;vec3 f=max(a,b);float d=min(min(f.x,f.y),f.z);vec3 q=p+r*d-BC;return mix(textureLod(envA,q,lod).rgb,textureLod(envB,q,lod).rgb,lmMix);}
vec2 brdf(float nv,float ro){vec4 r=ro*vec4(-1.,-.0275,-.572,.022)+vec4(1.,.0425,1.04,-.04);float a=min(r.x*r.x,exp2(-9.28*nv))*r.x+r.y;return vec2(-1.04,1.04)*a+r.zw;}
`;
const VS=/*glsl*/`
precision highp float;uniform vec3 lo;uniform float sp;attribute vec2 uv1;attribute vec3 cA,cB;varying vec3 vP,vN;varying vec2 vU,vL;varying vec3 vA,vB;
void main(){vP=position*sp+lo;vN=normal;vU=uv;vL=uv1;
#ifdef VCOL
vA=cA;vB=cB;
#endif
gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.);}`;
const FS=COMMON+/*glsl*/`
uniform sampler2D map,nmap,lmA,lmB,refl;uniform vec3 col;uniform vec2 usz;uniform float ns,rough,spec,gain;varying vec3 vP,vN,vA,vB;varying vec2 vU,vL;
vec3 bump(vec3 N,vec2 uv,float k){vec3 t=texture2D(nmap,uv).xyz*2.-1.;t.xy*=k;vec3 dx=dFdx(vP),dy=dFdy(vP);vec2 ux=dFdx(uv),uy=dFdy(uv);vec3 a=cross(dy,N),b=cross(N,dx);vec3 T=a*ux.x+b*uy.x,B=a*ux.y+b*uy.y;float m=max(dot(T,T),dot(B,B));if(m<1e-20)return N;m=inversesqrt(m);return normalize(T*m*t.x+B*m*t.y+N*t.z);}
void main(){
 vec3 N=normalize(vN),V=normalize(camP-vP);
 #ifdef LEAF
 if(dot(N,V)<0.)N=-N;
 #endif
 vec2 uv=vU/usz;vec3 alb=col;
 #ifdef MAP
 vec3 tx=texture2D(map,uv).rgb;
  #ifdef DET
  alb*=mix(vec3(1.),tx*2.,1.);
  #else
  alb*=tx;
  #endif
 #endif
 vec3 Nm=N;
 #ifdef NMAP
 Nm=bump(N,uv,ns);
 #endif
 #ifdef VCOL
 vec3 L=mix(dec(vA)*exA,dec(vB)*exB,lmMix);
 #else
 vec3 L=mix(dec(lmS(lmA,vL))*exA,dec(lmS(lmB,vL))*exB,lmMix);
 #endif
 L*=gain;
 // the weave / grain relief reacts to the direction the light actually arrives from
 vec3 wd=normalize(normalize(vec3(3.07,1.7,-.6)-vP)/(1.+distance(vec3(3.07,1.5,0.),vP))+normalize(vec3(-.6,1.7,3.5)-vP)/(1.+distance(vec3(0.,1.5,3.5),vP)));
 vec3 D=normalize(mix(wd,vec3(.0,1.,.0),up));
 #ifdef NMAP
 L*=clamp(1.+1.15*(dot(Nm,D)-dot(N,D)),.35,1.75);
 #endif
 float nv=clamp(abs(dot(N,V)),.001,1.);vec3 c=alb*L;
 if(vP.z<-.24||vP.x<-.24){L*=outG;}
 float lum=dot(L,vec3(.3,.6,.1));
 c=alb*L;
 #ifdef FABRIC
 c+=alb*L*.16*pow(1.-nv,3.);
 #endif
 #ifdef SHADE
 c/=1.+max(dot(c,vec3(.33))-.55,0.)*1.15;
 #endif
 if(specOn>.5){
  float so=clamp(lum*2.2,0.,1.);
  #ifdef METAL
  vec3 R=reflect(-V,Nm);vec3 F=alb*2.2+pow(1.-nv,5.)*(1.-alb);c=alb*L*.35+envS(vP,R,rough*6.5)*min(F,vec3(1.))*so*.9;
  #elif defined(FLOOR)
  float ro=rough;vec2 s=gl_FragCoord.xy/res;vec3 r=vec3(0.);float w=0.;vec3 nd=Nm-N;float ds=clamp(distance(camP,vP)/9.,.15,1.);
  for(int i=-4;i<=4;i++){float f=float(i);float g=exp(-f*f*.11);r+=g*textureLod(refl,s+vec2(nd.x*.020+f*.0018,(nd.z)*.030+f*.0105*(.6+.6*ds)),3.7).rgb;w+=g;}
  r/=w;float fr=.025+.36*pow(1.-nv,3.8);c=c*(1.-fr*.75)+r*fr*specG*1.05;
  #else
   #ifndef FABRIC
   float ro=rough;vec3 R=reflect(-V,Nm);vec2 ab=brdf(nv,ro);c+=envS(vP,R,ro*6.8)*(.08*spec*ab.x+ab.y*min(1.,spec*1.6))*so*specG;
   #endif
  #endif
 }
 gl_FragColor=outc(c,1.);}`;
const FEMIT=COMMON+`void main(){vec3 c=vec3(1.,.90,.74)*emit;gl_FragColor=outc(c,1.);}`;
const FGLASS=COMMON+/*glsl*/`uniform float pane;varying vec3 vP,vN;void main(){vec3 N=normalize(vN),V=normalize(camP-vP);float d=dot(N,V);bool wall=vP.z<-.02||vP.x<-.02;if(wall&&d<0.)discard;if(d<0.)N=-N;d=abs(d);float F=.04+.96*pow(1.-d,5.);vec3 R=reflect(-V,N);vec3 c=envS(vec3(clamp(vP.x,.01,6.4),vP.y,max(vP.z,.01)),R,wall?0.:1.2);
 if(linOut>.5){gl_FragColor=vec4(0.);return;}
 float k=wall?1.35:1.6;float a=clamp(F*k,0.,.9);vec3 o=toS(aces(c));if(!wall){a=clamp(F*1.5+.05,0.,.85);o=mix(o,vec3(.93,.97,.96),.25);}
 gl_FragColor=vec4(o*a,a*(wall?.75:.55));}`;
const FWATER=COMMON+`varying vec3 vP,vN;void main(){float d=abs(dot(normalize(vN),normalize(camP-vP)));if(linOut>.5)discard;gl_FragColor=vec4(vec3(.72,.80,.76)*.10,.10+.10*(1.-d));}`;
const FPAN=COMMON+/*glsl*/`uniform sampler2D panA,panB;uniform vec2 panG,back;varying vec3 vP;const vec3 E=vec3(4.4,1.5,6.5);
 void main(){vec3 d=normalize(vP-E);float lon=degrees(atan(d.x,-d.z)),lat=degrees(asin(clamp(d.y,-1.,1.)));if(lon>65.)lon=65.;vec2 uv=vec2((lon+115.)/180.,(lat+26.)/60.);uv=clamp(uv,vec2(.0005),vec2(.9995));
 vec3 a=texture2D(panA,uv).rgb*back.x,b=texture2D(panB,uv).rgb*back.y;
 if(linOut>.5){gl_FragColor=vec4(mix(toL(a)*panG.x,toL(b)*panG.y,lmMix),1.);return;}gl_FragColor=vec4(clamp(mix(a,b,lmMix),0.,1.),1.);}`;
const scene=new THREE.Scene(),cam=new THREE.PerspectiveCamera(),rcam=new THREE.PerspectiveCamera();rcam.matrixWorldAutoUpdate=false;
scene.matrixWorldAutoUpdate=true;
const lm={floor:[],shell:[],furn:[]},pan=[],groups={},lmMats=[],vcolGeo=[];
let floorMeshes=[],glassMeshes=[];
// ------------------------------------------------------------------ loading
let done=0,total=1;const bump=()=>{done++;const b=$('#bar');if(b)b.style.transform=`scaleX(${done/total})`};
async function get(u,t){const r=await fetch(A+u);if(!r.ok)throw new Error(u+' '+r.status);const d=await r[t]();return d}
async function tex(u,o={}){
 const bl=await get(u,'blob');const im=await createImageBitmap(bl,{imageOrientation:o.flip===false?'none':'flipY',premultiplyAlpha:'none',colorSpaceConversion:'none'});
 const t=new THREE.Texture(im);t.flipY=false;t.colorSpace=o.srgb?THREE.SRGBColorSpace:THREE.NoColorSpace;t.wrapS=t.wrapT=o.clamp?THREE.ClampToEdgeWrapping:THREE.RepeatWrapping;
 t.generateMipmaps=o.mips!==false;t.minFilter=o.mips===false?THREE.LinearFilter:THREE.LinearMipmapLinearFilter;t.anisotropy=o.mips===false?1:Math.min(16,maxAni);t.needsUpdate=true;G.initTexture(t);im.close&&setTimeout(()=>im.close(),2000);bump();return t}
async function load(){
 const [man,bin]=await Promise.all([get('room.json','json'),get('room.bin','arrayBuffer')]);
 const names=new Set();for(const k in man.mats){const m=man.mats[k];m.tex&&names.add(m.tex+'|1');m.nrm&&names.add(m.nrm+'|0')}
 total=names.size+9+3;const T={};
 const jobs=[...names].map(n=>async()=>{const[a,s]=n.split('|');T[a]=await tex('tex/'+a+'.webp',{srgb:s==='1'})});
 for(const a of['floor','shell','furn'])STATES.forEach((s,i)=>jobs.push(async()=>{lm[a][i]=await tex(`lm/${a}_${s}${SUF}.webp`,{mips:false,clamp:true})}));
 STATES.forEach((s,i)=>jobs.push(async()=>{pan[i]=await tex(`pano/${s}${SUF}.webp`,{clamp:true})}));
 let q=0;await Promise.all(Array.from({length:4},async()=>{while(q<jobs.length)await jobs[q++]()}));
 build(man,bin,T)}
// thin translucent things read darker in a diffuse bake than they do to the eye
const GAIN={curtain:1.28,leaf:1.36,leafl:1.35,petal:1.5,rug:1.22,rugedge:1.15};
function build(man,bin,T){
 const shared=U;
 for(const d of man.meshes){
  const g=new THREE.BufferGeometry();const at=(o,n,C,k,norm)=>new THREE.BufferAttribute(new C(bin,o,d.nv*n),n,norm);
  const p=new THREE.InterleavedBuffer(new Uint16Array(bin,d.pos,d.nv*4),4);g.setAttribute('position',new THREE.InterleavedBufferAttribute(p,3,0,true));
  const n=new THREE.InterleavedBuffer(new Int8Array(bin,d.nor,d.nv*4),4);g.setAttribute('normal',new THREE.InterleavedBufferAttribute(n,3,0,true));
  g.setAttribute('uv',at(d.uv0,2,Float32Array));g.setIndex(new THREE.BufferAttribute(d.i32?new Uint32Array(bin,d.idx,d.ni):new Uint16Array(bin,d.idx,d.ni),1));
  if(d.uv1!==undefined)g.setAttribute('uv1',at(d.uv1,2,Uint16Array,0,true));
  const m=man.mats[d.mat],def={};let fs=FS,u={...shared,lo:{value:new THREE.Vector3(...d.lo)},sp:{value:d.sp},col:{value:new THREE.Vector3(...m.col)},usz:{value:new THREE.Vector2(...m.size)},ns:{value:m.ns},rough:{value:m.rough},spec:{value:m.spec},gain:{value:GAIN[d.mat]||1}};
  if(m.tex){def.MAP=1;u.map={value:T[m.tex]};if(m.det)def.DET=1}
  if(m.nrm){def.NMAP=1;u.nmap={value:T[m.nrm]}}
  if(m.kind==='fabric'||m.kind==='shade')def.FABRIC=1;if(m.kind==='shade')def.SHADE=1;if(m.kind==='metal')def.METAL=1;if(m.kind==='floor')def.FLOOR=1;if(m.kind==='leaf')def.LEAF=1;
  if(d.atlas==='vcol'){def.VCOL=1;g.userData.c=STATES.map(s=>new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(new Uint8Array(bin,d['c_'+s],d.nv*4),4),3,0,true));vcolGeo.push(g)}
  else if(lm[d.atlas]){u.lmA={value:null};u.lmB={value:null};lmMats.push([d.atlas,u])}
  const o={uniforms:u,defines:def,vertexShader:VS,side:THREE.DoubleSide};
  if(d.atlas==='emit')fs=FEMIT;
  if(d.atlas==='glass'||d.atlas==='water'){fs=d.atlas==='glass'?FGLASS:FWATER;Object.assign(o,{transparent:true,depthWrite:false,blending:THREE.CustomBlending,blendSrc:THREE.OneFactor,blendDst:THREE.OneMinusSrcAlphaFactor})}
  if(d.mat==='rug'||d.mat==='rugedge'){o.polygonOffset=true;o.polygonOffsetFactor=-1;o.polygonOffsetUnits=-1}
  const mt=new THREE.ShaderMaterial({...o,fragmentShader:fs});const ms=new THREE.Mesh(g,mt);ms.frustumCulled=false;ms.renderOrder=d.atlas==='glass'?3:d.atlas==='water'?2:0;scene.add(ms);
  if(d.atlas==='floor')floorMeshes.push(ms);if(d.atlas==='glass'||d.atlas==='water')glassMeshes.push(ms)}
 const dome=new THREE.Mesh(new THREE.SphereGeometry(95,64,32),new THREE.ShaderMaterial({uniforms:{...U,lo:{value:new THREE.Vector3(4.4,1.5,6.5)},sp:{value:1}},vertexShader:VS,fragmentShader:FPAN,side:THREE.DoubleSide,depthWrite:false}));dome.frustumCulled=false;dome.renderOrder=-1;scene.add(dome)}
// ------------------------------------------------------------------ lighting state
let cur=[-1,-1];const env=[];
const OQ=new THREE.Vector3();
function setLight(v){ // 0..2 continuous
 v=Math.min(2,Math.max(0,v));const a=Math.min(1,Math.floor(v)),b=a+1,t=v-a;
 if(cur[0]!==a){cur=[a,b];for(const[k,u]of lmMats){u.lmA.value=lm[k][a];u.lmB.value=lm[k][b]}for(const g of vcolGeo){g.setAttribute('cA',g.userData.c[a]);g.setAttribute('cB',g.userData.c[b])}U.panA.value=pan[a];U.panB.value=pan[b];if(env[a]){U.envA.value=env[a].texture;U.envB.value=env[b].texture}}
 const p=LOOK[a],q=LOOK[b],mx=(x,y)=>x+(y-x)*t;U.lmMix.value=t;U.exA.value.set(...p.wb).multiplyScalar(p.exp);U.exB.value.set(...q.wb).multiplyScalar(q.exp);U.panG.value.set(p.pan,q.pan);U.back.value.set(p.back,q.back);U.up.value=mx(p.up,q.up);U.specG.value=mx(p.spec,q.spec);U.outG.value.set(...p.out).lerp(OQ.set(...q.out),t);U.emit.value=mx(p.emit,q.emit);U.sat.value=mx(p.sat,q.sat)}
function captureEnv(){
 U.linOut.value=1;U.specOn.value=0;const sz=SMALL?256:512;
 STATES.forEach((s,i)=>{const rt=new THREE.WebGLCubeRenderTarget(sz,{type:THREE.HalfFloatType,generateMipmaps:true,minFilter:THREE.LinearMipmapLinearFilter});const cc=new THREE.CubeCamera(.05,300,rt);cc.position.set(3.5,1.45,4.3);cc.updateMatrixWorld();setLight(i);U.camP.value.copy(cc.position);glassMeshes.forEach(m=>m.visible=false);cc.update(G,scene);glassMeshes.forEach(m=>m.visible=true);env[i]=rt});
 U.linOut.value=0;U.specOn.value=1;cur=[-1,-1]}
// ------------------------------------------------------------------ camera : pitch is always 0, vertical framing is done with lens shift so verticals stay vertical
const ss=x=>x*x*x*(x*(x*6-15)+10),cl=x=>Math.min(1,Math.max(0,x)),mixv=(a,b,t)=>a+(b-a)*t;
function curve(K,t){ // C1 Catmull-Rom over eased time, keys: [x,z,yaw,shift]
 const n=K.length-1,f=t*n,i=Math.min(n-1,Math.floor(f)),u=f-i,g=j=>K[Math.max(0,Math.min(n,j))];return K[0].map((_,k)=>{const a=j=>j<0?2*K[0][k]-K[1][k]:j>n?2*K[n][k]-K[n-1][k]:K[j][k];const p=a(i-1),q=a(i),r=a(i+1),s=a(i+2);return .5*(2*q+(r-p)*u+(2*p-5*q+4*r-s)*u*u+(3*q-p-3*r+s)*u*u*u)})}
const EYE=1.5;
const WIDE={hf:62,K:[[5.38,9.35,23.4,.17],[5.12,8.65,21.6,.17],[4.80,8.30,18.4,.185],[4.50,8.05,15.0,.215]]};
const TALL={vf:45.5,K:[[5.05,9.9,32.5,.30],[4.92,9.2,27,.30],[4.72,8.6,19,.32],[4.55,8.2,10.5,.35]]};
const NARROW=[7,-.04,.14];
let W=1,H=1,ssf=1,yawO=0,shO=0,time=0,RT,RR,BR;
function place(t){
 const tall=W<H,P=tall?TALL:WIDE;let[x,z,yaw,sh]=curve(P.K,tour(t));const as=W/H;const nar=tall?cl((.5625-as)/.1):0;yaw-=NARROW[0]*nar*(1-.6*tour(t));sh+=NARROW[1]*nar;
 let ty;if(tall)ty=Math.tan(P.vf*Math.PI/360)*(as>.62?1.02:1+NARROW[2]*nar);else{const th=Math.tan(P.hf*Math.PI/360);ty=Math.min(Math.max(th/as,.30),.78)}
 const n=.06,f=400,tx=ty*as,s=sh+shO;cam.position.set(x,EYE,z);cam.rotation.set(0,(yaw+yawO)*Math.PI/180,0);cam.updateMatrix();cam.matrixWorld.copy(cam.matrix);cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
 cam.projectionMatrix.set(1/tx,0,0,0, 0,1/ty,0,0, 0,0,-(f+n)/(f-n),-2*f*n/(f-n), 0,0,-1,0);cam.projectionMatrix.elements[9]=-s;cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();U.camP.value.copy(cam.position)}
function tour(t){const x=cl(t/20);return .22*x+.78*(x*x*(3-2*x))}
cam.matrixAutoUpdate=true;cam.matrixWorldAutoUpdate=false;
function lightAt(t){return t<5?0:t<9?ss((t-5)/4):t<11.5?1:t<15.5?1+ss((t-11.5)/4):2}
// ------------------------------------------------------------------ frame
const S1=new THREE.Matrix4().makeScale(1,-1,1);
const fsq=new THREE.Mesh(new THREE.PlaneGeometry(2,2)),fsc=new THREE.Scene(),fcam=new THREE.OrthographicCamera(-1,1,1,-1,0,1);fsc.add(fsq);fsq.frustumCulled=false;
const PV=`varying vec2 u;void main(){u=uv;gl_Position=vec4(position.xy,0.,1.);}`;
const brightM=new THREE.ShaderMaterial({uniforms:{t:{value:null}},vertexShader:PV,fragmentShader:`precision highp float;uniform sampler2D t;varying vec2 u;void main(){vec3 c=textureLod(t,u,1.).rgb;float l=max(c.r,max(c.g,c.b));gl_FragColor=vec4(c*smoothstep(.86,1.,l),1.);}`,depthTest:false,depthWrite:false});
const finalM=new THREE.ShaderMaterial({uniforms:{t:{value:null},b:{value:null},px:{value:new THREE.Vector2()},ns:{value:0},bl:{value:.1}},vertexShader:PV,depthTest:false,depthWrite:false,fragmentShader:`precision highp float;uniform sampler2D t,b;uniform vec2 px;uniform float bl;varying vec2 u;
float h(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec3 B(float l,float r){vec3 s=vec3(0.);for(int i=0;i<8;i++){float a=float(i)*.7854+l;s+=textureLod(b,u+vec2(cos(a),sin(a)*px.x/px.y)*r,l).rgb;}return s/8.;}
void main(){vec3 c=textureLod(t,u,0.).rgb;
 vec3 g=B(2.,.006)*.40+B(3.,.016)*.33+B(4.,.040)*.27;c=1.-(1.-clamp(c,0.,1.))*(1.-g*bl);
 vec2 q=u-.5;c*=1.-.10*smoothstep(.25,.80,dot(q,q)*1.6);
 c+=(h(gl_FragCoord.xy)+h(gl_FragCoord.xy+17.3)-1.)/255.;gl_FragColor=vec4(c,1.);}`});
const mkRT=(a,b)=>new THREE.WebGLRenderTarget(a,b,{type:THREE.HalfFloatType,samples:4,generateMipmaps:true,minFilter:THREE.LinearMipmapLinearFilter,depthBuffer:true});
// slower GPUs: frames in motion are drawn at a lower scale q, the resting frame is always full quality
let RM=null,q=1,ema=16,run=0,moving=false;
function pace(ms){if(!moving){run=0;return}if(++run<6||ms>400)return;ema+=(ms-ema)*.12;if(run>20&&ema>25&&q>.55){q=Math.max(.55,q*.82);ema=16;run=0;if(RM){RM.dispose();RM=null}}}
function resize(){
 W=innerWidth;H=innerHeight;const dpr=CAP?1:Math.min(devicePixelRatio||1,SMALL?1.75:2);G.setPixelRatio(dpr);G.setSize(W,H,false);const w=Math.round(W*dpr),h=Math.round(H*dpr);document.documentElement.classList.toggle('tall',W<H);
 ssf=CAP?2:(dpr<1.3&&!SMALL?1.5:1);const w2=Math.round(w*ssf),h2=Math.round(h*ssf);[RT,RR,BR].forEach(r=>r&&r.dispose());
 RT=mkRT(w2,h2);if(RM){RM.dispose();RM=null}
 RR=new THREE.WebGLRenderTarget(Math.round(w*.75),Math.round(h*.75),{type:THREE.HalfFloatType,generateMipmaps:true,minFilter:THREE.LinearMipmapLinearFilter});
 BR=new THREE.WebGLRenderTarget(w>>2,h>>2,{type:THREE.HalfFloatType,generateMipmaps:true,minFilter:THREE.LinearMipmapLinearFilter});
 U.res.value.set(w2,h2);finalM.uniforms.px.value.set(w,h);dirty=true}
let dirty=true,lightV=0;
function draw(){
 setLight(lightV);
 let T=RT;if(moving&&q<1){RM=RM||mkRT(Math.round(RT.width*q),Math.round(RT.height*q));T=RM}U.res.value.set(T.width,T.height);
 // mirrored pass for the oak floor
 rcam.matrixWorldInverse.copy(cam.matrixWorldInverse).multiply(S1);rcam.matrixWorld.copy(rcam.matrixWorldInverse).invert();rcam.projectionMatrix.copy(cam.projectionMatrix);rcam.projectionMatrixInverse.copy(cam.projectionMatrixInverse);
 const y=U.camP.value.y;U.camP.value.y=-y;floorMeshes.forEach(m=>m.visible=false);glassMeshes.forEach(m=>m.visible=false);U.linOut.value=1;U.specOn.value=0;U.refl.value=null;G.setRenderTarget(RR);G.render(scene,rcam);
 U.camP.value.y=y;floorMeshes.forEach(m=>m.visible=true);glassMeshes.forEach(m=>m.visible=true);U.linOut.value=0;U.specOn.value=1;U.refl.value=RR.texture;
 G.setRenderTarget(T);G.render(scene,cam);
 fsq.material=brightM;brightM.uniforms.t.value=T.texture;G.setRenderTarget(BR);G.render(fsc,fcam);
 fsq.material=finalM;finalM.uniforms.t.value=T.texture;finalM.uniforms.b.value=BR.texture;finalM.uniforms.bl.value=.20+.10*Math.min(1,lightV);G.setRenderTarget(null);G.render(fsc,fcam)}
// ------------------------------------------------------------------ public API + interaction
api.setTime=t=>{time=Math.min(api.duration,Math.max(0,+t||0));lightV=lightAt(time);place(time);draw();G.getContext().finish()};
let playing=false,manual=false,anim=null,last=0,vy=0;
const btns=[...document.querySelectorAll('#light button')],play=$('#play');
const press=()=>{const n=anim?anim.to:Math.round(lightV);btns.forEach((b,i)=>b.setAttribute('aria-pressed',i===n))};
function setPlay(p){playing=p;play.classList.toggle('playing',p);play.querySelector('span').textContent=p?'Pause':'Play Tour';if(p){if(time>=api.duration-.01){time=0}if(time===0){manual=false}anim=manual?anim:null}dirty=true}
play.onclick=()=>setPlay(!playing);
btns.forEach((b,i)=>b.onclick=()=>{manual=true;anim={from:lightV,to:i,t:0};press();dirty=true});
const D2=180/Math.PI,lim=()=>{const K=curve((W<H?TALL:WIDE).K,tour(time)),[x,z]=K,y=K[2]-(W<H?NARROW[0]*cl((.5625-W/H)/.1)*(1-.6*tour(time)):0),hh=Math.atan(1/cam.projectionMatrix.elements[0])*D2;
 const R=Math.atan2(6.45-x,Math.max(z-3.9,.4))*D2+1.5,Lf=Math.atan2(x,z-6.85)*D2,mn=Math.min(y,hh-R),mx=Math.max(y,Math.min(Lf-hh,64));yawO=Math.min(mx-y,Math.max(mn-y,yawO));shO=Math.min(.24,Math.max(-.26,shO))};
let drag=null;canvas.addEventListener('pointerdown',e=>{drag=[e.clientX,e.clientY];canvas.setPointerCapture(e.pointerId)});
canvas.addEventListener('pointermove',e=>{if(!drag)return;const k=62/Math.max(W,700);yawO+=(e.clientX-drag[0])*k*1.1;shO-=(e.clientY-drag[1])/H*1.2;drag=[e.clientX,e.clientY];lim();dirty=true});
['pointerup','pointercancel'].forEach(n=>canvas.addEventListener(n,()=>drag=null));
const keys={};addEventListener('keydown',e=>{if(e.key.startsWith('Arrow')&&!e.metaKey&&!e.ctrlKey&&!e.altKey){keys[e.key]=1;e.preventDefault();dirty=true}});addEventListener('keyup',e=>{delete keys[e.key]});addEventListener('blur',()=>{for(const k in keys)delete keys[k]});
function loop(now){
 requestAnimationFrame(loop);const raw=now-last,dt=Math.min(.05,raw/1000);last=now;pace(raw);
 const kd=Math.min(raw,250)/1000;if(keys.ArrowLeft)yawO+=38*kd;if(keys.ArrowRight)yawO-=38*kd;if(keys.ArrowUp)shO-=.6*kd;if(keys.ArrowDown)shO+=.6*kd;if(keys.ArrowLeft||keys.ArrowRight||keys.ArrowUp||keys.ArrowDown){lim();dirty=true}
 if(playing){time+=Math.min(raw,250)/1000;if(!drag){const k=Math.exp(-dt*1.1);yawO*=k;shO*=k}if(!manual)lightV=lightAt(time);if(time>=api.duration){time=api.duration;setPlay(false)}press();dirty=true}
 if(anim){anim.t+=Math.min(raw,1000)/1500;lightV=mixv(anim.from,anim.to,ss(cl(anim.t)));if(anim.t>=1){lightV=anim.to;anim=null}dirty=true}
 if(dirty){dirty=false;moving=true;place(time);draw()}else if(moving){moving=false;if(q<1)draw()}}
addEventListener('resize',()=>{moving=false;resize();if(api.ready){lim();place(time);draw()}});
resize();
load().then(async()=>{captureEnv();if(CAP)await document.fonts.ready;api.setTime(0);api.ready=true;$('#loading').classList.add('done');if(!CAP){last=performance.now();requestAnimationFrame(loop)}}).catch(e=>{console.error(e);const m=$('#msg');if(m)m.textContent='The room could not load. Please refresh the page.'});
