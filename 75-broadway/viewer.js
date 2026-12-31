if (new URLSearchParams(location.search).get('capture') === '1') document.documentElement.classList.add('capture');
// 75 Broadway, Residence C great room. Path-traced viewer by Arch Studio.
const $ = s => document.querySelector(s);
const states = ['day', 'golden', 'blue'];
const V = '6';
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const D = Math.PI / 180;
const canvas = $('#view'), surface = $('#surface'), film = $('#film');
const stills = [$('#stillA'), $('#stillB')];
const small = matchMedia('(max-width: 800px)').matches || matchMedia('(pointer: coarse)').matches;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
let portrait = innerHeight > innerWidth;
let mode = 'still', light = 'day', activeStill = 0, request = 0;
let gl = null, prog, textures = new Map(), current = null;
let yaw = 0, pitch = 0, zoom = 1, maxTex = 4096;
let filmBlobs = new Map(), filmToken = 0, tourFinished = false, filmLight = null;
const imageCache = new Map();

function status(msg) { const s = $('#status'); s.textContent = msg || ''; s.hidden = !msg; }
function lightName(t) { return t < 7.4 ? 'day' : t < 14.1 ? 'golden' : 'blue'; }
function ui() {
  for (const m of ['still','pano','film']) document.body.classList.toggle('mode-' + m, mode === m);
  $('#stillBtn').setAttribute('aria-pressed', String(mode === 'still'));
  $('#panoBtn').setAttribute('aria-pressed', String(mode === 'pano'));
  document.querySelectorAll('[data-light]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.light === light)));
  const playing = mode === 'film' && !film.paused && !tourFinished;
  $('#play').setAttribute('aria-pressed', String(playing));
  $('#play').textContent = playing ? 'Pause Tour' : 'Play Tour';
  document.body.classList.toggle('playing', mode === 'film');
}
function loadImage(url) {
  if (!imageCache.has(url)) {
    imageCache.set(url, new Promise((resolve, reject) => {
      const im = new Image(); im.decoding = 'async';
      im.onload = () => im.decode().catch(() => {}).then(() => resolve(im));
      im.onerror = () => { imageCache.delete(url); reject(new Error('Could not load ' + url)); };
      im.src = url;
    }));
  }
  return imageCache.get(url);
}
const stillURL = (l, p = portrait) => './cycles/' + (p ? 'vertical' : '16x9') + '_' + l + '.webp?v=' + V;

async function showStill(l = light, force = false) {
  const token = ++request;
  try {
    const im = await loadImage(stillURL(l));
    if (token !== request) return;
    if (mode === 'still' && !force && stills[activeStill].src === im.src) { ui(); return; }
    const prev = stills[activeStill];
    if (mode !== 'still' || !prev.src) {
      stills.forEach(s => s.classList.remove('on'));
      activeStill = 0;
      stills[0].src = im.src;
      stills[0].classList.add('on');
      stills[0].style.zIndex = 2;
    } else {
      const nextIndex = 1 - activeStill, next = stills[nextIndex];
      next.style.transition = 'none'; next.classList.remove('on');
      next.src = im.src;
      next.style.zIndex = 3; prev.style.zIndex = 2;
      void next.offsetWidth;
      next.style.transition = '';
      next.classList.add('on');
      activeStill = nextIndex;
      setTimeout(() => { if (stills[activeStill] !== prev) prev.classList.remove('on'); }, reduced ? 0 : 700);
    }
    stills.forEach((s, i) => { if (i === activeStill) { s.alt = 'Residence C great room at 75 Broadway, Miami — ' + ({day:'Daylight',golden:'Golden Hour',blue:'Blue Hour'}[l]); s.removeAttribute('aria-hidden'); } else { s.alt = ''; s.setAttribute('aria-hidden','true'); } });
    leaveFilm();
    mode = 'still'; light = l; film.classList.remove('on');
    status(''); ui();
  } catch (e) { console.error(e); status('This view could not be loaded. Please try again.'); $('#load').classList.add('hidden'); throw e; }
}

function initGL() {
  if (gl) return true;
  gl = canvas.getContext('webgl', { antialias:false, alpha:false, preserveDrawingBuffer:true });
  if (!gl) return false;
  maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  const vs = 'attribute vec2 p; varying vec2 uv; void main(){uv=p;gl_Position=vec4(p,0.,1.);}';
  const fs = `precision highp float;
  varying vec2 uv;
  uniform sampler2D a; uniform sampler2D b;
  uniform float mixv, yaw, pitch, aspect, fov;
  vec2 coord(vec3 d){
    float lon=atan(d.x,-d.z);
    float lat=asin(clamp(d.y,-1.0,1.0));
    return vec2(fract(0.5+lon/6.28318530718),0.5-lat/3.14159265359);
  }
  void main(){
    vec3 f=vec3(sin(yaw)*cos(pitch),sin(pitch),-cos(yaw)*cos(pitch));
    vec3 r=vec3(cos(yaw),0.0,sin(yaw));
    vec3 u=vec3(-sin(yaw)*sin(pitch),cos(pitch),cos(yaw)*sin(pitch));
    vec3 d=normalize(f+uv.x*aspect*fov*r+uv.y*fov*u);
    vec2 c=coord(d);
    gl_FragColor=vec4(mix(texture2D(a,c).rgb,texture2D(b,c).rgb,mixv),1.0);
  }`;
  const sh = (type, src) => { const s=gl.createShader(type); gl.shaderSource(s,src); gl.compileShader(s); if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  prog=gl.createProgram(); gl.attachShader(prog,sh(gl.VERTEX_SHADER,vs)); gl.attachShader(prog,sh(gl.FRAGMENT_SHADER,fs)); gl.linkProgram(prog);
  if(!gl.getProgramParameter(prog,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);
  const buf=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,buf);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]),gl.STATIC_DRAW);
  const loc=gl.getAttribLocation(prog,'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
  gl.uniform1i(gl.getUniformLocation(prog,'a'),0); gl.uniform1i(gl.getUniformLocation(prog,'b'),1);
  return true;
}

function upload(im) {
  let src=im;
  if(im.naturalWidth>maxTex) {
    const c=document.createElement('canvas'); c.width=maxTex; c.height=Math.floor(maxTex/2);
    c.getContext('2d').drawImage(im,0,0,c.width,c.height); src=c;
  }
  const t=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D,t);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,src);
  return t;
}
function panoTexture(l, tier) {
  const key=l+'-'+tier;
  if(!textures.has(key)) {
    const p=loadImage('./cycles/pano_'+l+'_'+tier+'.webp?v='+V).then(im=>upload(im));
    textures.set(key,p);
    p.catch(()=>textures.delete(key));
  }
  return textures.get(key);
}
let texA=null,texB=null,fadeStart=0,fadeDur=650,dirty=true;
function setPano(t,instant=false) {
  if(texB) texA=texB;
  texB=t;
  if(!texA || instant) texA=t;
  fadeStart=performance.now(); fadeDur=(instant||reduced)?0:650; dirty=true;
}
async function showPano(l=light) {
  const token=++request;
  if(!initGL()){status('The 360° view needs WebGL. The main view and tour are still available.');return;}
  $('#panoBtn').disabled=true;
  try{
    const entering=mode!=='pano';
    const tier=(small||maxTex<6144)?'mobile':'desktop';
    let fullReady=textures.has(l+'-'+tier);
    if(!fullReady && entering){
      const previews=await panoTexture(l,'preview');
      if(token!==request)return;
      enterPano(l); setPano(previews,true);
    }
    const t=await panoTexture(l,tier);
    if(token!==request)return;
    if(mode!=='pano')enterPano(l);
    const same=current===l && !entering;
    light=l;current=l;
    setPano(t,entering || same);
    status('');ui();
  }catch(e){console.error(e);status('The 360° view could not be loaded. Please try again.');}
  finally{$('#panoBtn').disabled=false;}
}
function enterPano(l){
  leaveFilm();
  if(mode!=='pano'){yaw=portrait?-132:-134;pitch=portrait?-10:-4;zoom=1;}
  mode='pano';light=l;
  stills.forEach(s=>s.classList.remove('on'));
  $('#hint').classList.add('gone');
  resize();ui();
}

function leaveFilm(){
  filmToken++;
  if(mode==='film'){film.pause();film.classList.remove('on');}
  $('#progress').style.transform='scaleX(0)';
}
async function getFilm(p){
  const key=p?'vertical':'16x9';
  if(!filmBlobs.has(key)){
    const promise=fetch('./cycles/tour-'+key+'.mp4?v='+V).then(r=>{if(!r.ok)throw new Error('Could not load tour: '+r.status);return r.blob();}).then(b=>URL.createObjectURL(b));
    filmBlobs.set(key,promise);promise.catch(()=>filmBlobs.delete(key));
  }
  return filmBlobs.get(key);
}
async function togglePlay(){
  if(mode==='film' && !tourFinished){
    if(film.paused){try{await film.play();}catch(e){console.error(e);status('The tour could not play. Please try again.');}}
    else film.pause();
    ui();return;
  }
  ++request;
  const token=++filmToken;
  $('#play').disabled=true;
  status('Loading the tour');
  try{
    const url=await getFilm(portrait);
    if(token!==filmToken){status('');return;}
    film.src=url;film.currentTime=0;tourFinished=false;
    mode='film';light='day';filmLight=portrait;
    status('');
    await film.play();
    if(token!==filmToken)return;
    film.classList.add('on');ui();
  }catch(e){console.error(e);status('The tour could not play. Please try again.');}
  finally{$('#play').disabled=false;}
}
film.addEventListener('ended',()=>{
  tourFinished=true;
  showStill('blue').catch(()=>{});
});
film.addEventListener('timeupdate',()=>{
  if(mode!=='film')return;
  $('#progress').style.transform='scaleX('+clamp(film.currentTime/20,0,1)+')';
  const l=lightName(film.currentTime);if(l!==light){light=l;ui();}
});

document.querySelectorAll('[data-light]').forEach(b=>b.addEventListener('click',()=>{
  const l=b.dataset.light;
  if(mode==='pano')showPano(l);else showStill(l).catch(()=>{});
}));
$('#stillBtn').addEventListener('click',()=>showStill(light).catch(()=>{}));
$('#panoBtn').addEventListener('click',()=>{if(mode!=='pano')showPano(light);});
$('#play').addEventListener('click',togglePlay);

let dragOpened=false;
const pointers=new Map();let moved=0,lastPinch=0;
surface.addEventListener('pointerdown',e=>{
  if(mode==='film')return;
  surface.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});moved=0;dragOpened=false;
  surface.classList.add('drag');
});
surface.addEventListener('pointermove',e=>{
  if(!pointers.has(e.pointerId)||mode==='film')return;
  const old=pointers.get(e.pointerId);
  pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
  const dx=e.clientX-old.x,dy=e.clientY-old.y;moved+=Math.abs(dx)+Math.abs(dy);
  if(pointers.size===2){
    const [a,b]=[...pointers.values()],dist=Math.hypot(a.x-b.x,a.y-b.y);
    if(lastPinch&&mode==='pano'){zoom=clamp(zoom*dist/lastPinch,.8,2.2);dirty=true;}
    lastPinch=dist;return;
  }
  if(mode==='still'){
    if(moved>7 && !dragOpened){dragOpened=true;showPano(light);}
    return;
  }
  const k=(portrait?78:65)/Math.max(innerHeight,1)/zoom;
  yaw-=dx*k;pitch=clamp(pitch+dy*k,-75,75);dirty=true;
});
function endPointer(e){pointers.delete(e.pointerId);lastPinch=0;if(!pointers.size)surface.classList.remove('drag');}
for(const n of ['pointerup','pointercancel','lostpointercapture'])surface.addEventListener(n,endPointer);
surface.addEventListener('wheel',e=>{
  if(mode!=='pano')return;
  e.preventDefault();zoom=clamp(zoom*Math.exp(-e.deltaY*.001),.8,2.2);dirty=true;
},{passive:false});
addEventListener('keydown',e=>{
  if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','a','d','w','s','A','D','W','S'].includes(e.key))return;
  if(e.altKey||e.ctrlKey||e.metaKey||mode==='film')return;
  e.preventDefault();
  if(mode==='still'){if(!$('#panoBtn').disabled)showPano(light);return;}
  const k=e.key.toLowerCase();
  if(k==='arrowleft'||k==='a')yaw-=5;
  if(k==='arrowright'||k==='d')yaw+=5;
  if(k==='arrowup'||k==='w')pitch=clamp(pitch+4,-75,75);
  if(k==='arrowdown'||k==='s')pitch=clamp(pitch-4,-75,75);
  dirty=true;
});
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();location.reload();});

function resize(){
  const ratio=Math.min(devicePixelRatio||1,small?1.75:2);
  const w=Math.round(innerWidth*ratio),h=Math.round(innerHeight*ratio);
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
  if(gl)gl.viewport(0,0,w,h);
  dirty=true;
  const p=innerHeight>innerWidth;
  if(p!==portrait){
    portrait=p;
    if(mode==='still')showStill(light,true).catch(()=>{});
  }
}
addEventListener('resize',resize);
function render(now){
  if(gl&&mode==='pano'&&texA&&texB){
    const f=fadeDur?smooth((now-fadeStart)/fadeDur):1;
    if(dirty||f<1){
      gl.useProgram(prog);
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,texA);
      gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,texB);
      const aspect=canvas.width/canvas.height;
      const vfov=aspect<1?78:55;
      gl.uniform1f(gl.getUniformLocation(prog,'mixv'),f);
      gl.uniform1f(gl.getUniformLocation(prog,'yaw'),yaw*D);
      gl.uniform1f(gl.getUniformLocation(prog,'pitch'),pitch*D);
      gl.uniform1f(gl.getUniformLocation(prog,'aspect'),aspect);
      gl.uniform1f(gl.getUniformLocation(prog,'fov'),Math.tan(vfov*D/2)/zoom);
      gl.drawArrays(gl.TRIANGLES,0,6);dirty=f<1;
    }
  }
  requestAnimationFrame(render);
}
const api=window.__walkthrough={
 ready:false,duration:20,
 get state(){return {mode,light,yaw,pitch,zoom,portrait,time:film.currentTime};},
 look(y,p=0){yaw=y;pitch=p;dirty=true;},
 async setTime(t){
   if(mode!=='film'){await togglePlay();}
   if(mode==='film'){
     film.pause();
     if(film.readyState<1)await new Promise(r=>film.addEventListener('loadedmetadata',r,{once:true}));
     film.currentTime=clamp(t,0,19.99);light=lightName(film.currentTime);ui();
   }
 }
};
(async()=>{
 await showStill('day',true);
 resize();
 document.documentElement.classList.add('ready');api.ready=true;
 requestAnimationFrame(render);
 setTimeout(()=>{
   if(mode==='still'){
     // Preload the panorama preview so dragging into the 360° view is immediate.
     if(initGL())panoTexture(light,'preview').catch(e=>console.warn(e));
   }
 },1200);
 setTimeout(()=>$('#hint').classList.add('gone'),7000);
})().catch(e=>{console.error(e);document.body.insertAdjacentHTML('beforeend','<p class="fatal">The room could not be loaded. Please refresh the page.</p>');});
