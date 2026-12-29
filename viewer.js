import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {watchFolder,isStep,byStep} from './folder.js';
import {makePicker,inspector} from './inspect.js';

const $=id=>document.getElementById(id);
const renderer=new T.WebGLRenderer({canvas:$('view'),alpha:true,antialias:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));
const scene=new T.Scene(), camera=new T.OrthographicCamera(-1,1,1,-1,.001,100);
camera.up.set(0,0,1);
camera.position.set(2,-3,2);
const controls=new OrbitControls(camera,$('view'));
controls.zoomToCursor=true;
const uniforms={
  phase:{value:0}, pathMax:{value:1}, colorMap:{value:false}, plane:{value:new T.Vector4()},
  clipping:{value:false}, onlyEdges:{value:false}
};
function material(wireframe){
  return new T.ShaderMaterial({
    uniforms:{...uniforms,wire:{value:wireframe}},
    side:T.DoubleSide,wireframe,polygonOffset:!wireframe,polygonOffsetFactor:1,polygonOffsetUnits:1,
    vertexShader:`
      attribute vec3 targetPosition;
      attribute float motion, targetMotion;
      uniform float phase, pathMax;
      uniform vec4 plane;
      varying vec3 eye;
      varying float offset, intensity;
      void main(){
        vec3 p=mix(position,targetPosition,phase);
        offset=dot(plane,vec4(p,1.));
        intensity=clamp(mix(motion,targetMotion,phase)/pathMax,0.,1.);
        eye=(modelViewMatrix*vec4(p,1.)).xyz;
        gl_Position=projectionMatrix*vec4(eye,1.);
      }`,
    fragmentShader:`
      varying vec3 eye;
      varying float offset, intensity;
      uniform bool clipping, wire, colorMap, onlyEdges;
      vec3 ramp(float x){
        vec3 a=vec3(48.,87.,206.), b=vec3(27.,200.,239.), c=vec3(72.,220.,153.);
        vec3 d=vec3(255.,219.,89.), e=vec3(253.,81.,68.);
        return (x<.25?mix(a,b,x*4.):x<.5?mix(b,c,x*4.-1.):x<.75?mix(c,d,x*4.-2.):mix(d,e,x*4.-3.))/255.;
      }
      void main(){
        vec3 n=normalize(cross(dFdx(eye),dFdy(eye)));
        float band=fwidth(offset);
        if(clipping && offset>0.) discard;
        float diffuse=max(0.,dot(n,normalize(vec3(-.4,.65,.8))));
        vec3 rgb=colorMap?ramp(intensity):vec3(.69,.83,.91);
        rgb*=colorMap?.82+.18*diffuse:.45+.55*diffuse;
        if(wire) rgb=onlyEdges?(colorMap?ramp(intensity):vec3(.61,.84,.96)):vec3(.1,.2,.26);
        if(clipping && !wire && -offset<1.6*band) rgb=vec3(1.,.61,.19);
        gl_FragColor=vec4(rgb,1.);
      }`
  });
}
const solid=new T.Mesh(undefined,material(false)), edges=new T.Mesh(undefined,material(true));
solid.frustumCulled=edges.frustumCulled=false;
edges.renderOrder=1;
scene.add(solid,edges);
let model, files=[], worker, busy=false, ahead, t=0, playing=false, last=0;
let axis=2, mode=1, span=2, isDemo=false, dirty=true;
const workerUrl=URL.createObjectURL(new Blob([workerCode],{type:'text/javascript'}));
const fmt=x=>Number(x.toPrecision(5)).toString();
const invalidate=()=>{dirty=true};
const probe=inspector(workerUrl,invalidate);
const pick=makePicker(renderer,camera,uniforms);
let press,dragging=false,pinned=null,pivot=null;
const previous=new T.Vector2();
function turn(dx,dy){
  const distance=Math.hypot(dx,dy);
  if(!distance)return;
  const view=$('view');
  const angle=Math.PI*distance/Math.min(view.clientWidth,view.clientHeight);
  // The axis follows the screen, including after a full flip.
  const axis=new T.Vector3(-dy,-dx,0).normalize().applyQuaternion(camera.quaternion);
  const rotation=new T.Quaternion().setFromAxisAngle(axis,angle);
  const center=pivot||controls.target.clone();
  for(const point of [camera.position,controls.target]){
    point.sub(center).applyQuaternion(rotation).add(center);
  }
  camera.quaternion.premultiply(rotation).normalize();
  camera.up.set(0,1,0).applyQuaternion(camera.quaternion);
  camera.updateMatrixWorld();
  invalidate();
}
function resetPivot(){
  pinned=pivot=null;
  $('unpin').hidden=$('pivot').hidden=true;
  invalidate();
}
$('unpin').onclick=resetPivot;
function drawPivot(){
  const point=pivot||pinned;
  $('pivot').hidden=!point;
  if(!point)return;
  const ndc=point.clone().project(camera);
  $('pivot').style.left=(1+ndc.x)*50+'%';
  $('pivot').style.top=(1-ndc.y)*50+'%';
}
$('view').addEventListener('pointerdown',e=>{
  press=e.button===0&&e.isPrimary?e:null;
  previous.set(e.clientX,e.clientY);
  dragging=false;
});
$('view').addEventListener('pointermove',e=>{
  if(!press||press.pointerId!==e.pointerId||!model)return;
  if(press.ctrlKey||press.shiftKey||press.metaKey||press.pointerType==='touch')return;
  // OrbitControls continues to handle panning and zooming.
  e.stopImmediatePropagation();
  if(!dragging){
    if(Math.hypot(e.clientX-press.clientX,e.clientY-press.clientY)<=4)return;
    dragging=true;
    pivot=pinned||pick(solid.geometry,press,true);
  }
  turn(e.clientX-previous.x,e.clientY-previous.y);
  previous.set(e.clientX,e.clientY);
},{capture:true});
function endDrag(){
  press=null;dragging=false;pivot=null;invalidate();
}
$('view').addEventListener('pointercancel',endDrag);
$('view').addEventListener('pointerup',e=>{
  const start=press;
  const moved=dragging;
  endDrag();
  if(!start||moved||start.pointerId!==e.pointerId||!model||
    Math.hypot(e.clientX-start.clientX,e.clientY-start.clientY)>4)return;
  if(start.altKey){
    pinned=pick(solid.geometry,e,true);
    $('unpin').hidden=!pinned;
    return;
  }
  const id=pick(solid.geometry,e);
  if(id>=0){
    play(false);
    $('vertexIndex').value=id;
    $('searchMessage').textContent='';
  }
  probe.select(id,files,isDemo);
});
const search=$('vertexIndex');
search.oninput=()=>{$('searchMessage').textContent=''};
$('findVertex').onsubmit=e=>{
  e.preventDefault();
  if(!model)return;
  const text=search.value.trim(),id=Number(text),count=model.p.length/3;
  if(!/^\d+$/.test(text)||id>=count){
    $('searchMessage').textContent='Введите целый индекс от 0 до '+(count-1)+'.';
    search.select();
    return;
  }
  if(model.i!==Math.floor(t)){
    $('searchMessage').textContent='Дождитесь загрузки выбранного шага.';
    return;
  }
  play(false);
  const point=new T.Vector3().fromArray(model.p,3*id)
    .lerp(new T.Vector3().fromArray(model.q,3*id),uniforms.phase.value);
  resetPivot();
  camera.position.sub(controls.target).add(point);
  controls.target.copy(point);
  // Show a smaller neighborhood on dense meshes, keeping any closer zoom.
  camera.zoom=Math.max(camera.zoom,Math.min(100,Math.max(5,Math.sqrt(count)/12)));
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  if(uniforms.clipping.value&&uniforms.plane.value.dot(new T.Vector4(point.x,point.y,point.z,1))>0){
    $('cut').checked=false;
    section();
    $('searchMessage').textContent='Сечение отключено, чтобы показать вершину.';
  }else $('searchMessage').textContent='';
  search.value=id;
  search.blur();
  probe.select(id,files,isDemo);
  invalidate();
};
controls.addEventListener('change',invalidate);
function resize(){
  const {clientWidth:w,clientHeight:h}=$('view');
  renderer.setSize(w,h,false);
  const half=span*.62/Math.min(1,w/h);
  camera.top=half;camera.bottom=-half;
  camera.right=half*w/h;camera.left=-camera.right;
  camera.updateProjectionMatrix();
  invalidate();
}
new ResizeObserver(resize).observe($('view'));
function fit(){
  if(!model)return;
  resetPivot();
  const {lo,hi,origin}=model;
  const size=hi.map((x,k)=>x-lo[k]);
  span=Math.hypot(...size)||1;
  camera.up.set(0,0,1);
  controls.target.set(...lo.map((x,k)=>x+size[k]/2-origin[k]));
  camera.position.set(1.3,-2,.95).normalize().multiplyScalar(span*3).add(controls.target);
  camera.zoom=1;camera.near=.0001*span;camera.far=span*100;
  controls.update();resize();
}
$('fit').onclick=fit;
function axes(){
  const ctx=$('axes').getContext('2d');
  ctx.clearRect(0,0,96,96);
  ctx.font='bold 12px Segoe UI';ctx.textAlign='center';ctx.textBaseline='middle';
  for(let i=0;i<3;i++){
    const v=new T.Vector3().setComponent(i,1).transformDirection(camera.matrixWorldInverse);
    ctx.strokeStyle=ctx.fillStyle=['#ff8585','#7edeac','#82baff'][i];
    ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(48,48);ctx.lineTo(48+30*v.x,48-30*v.y);ctx.stroke();
    ctx.fillText('XYZ'[i],48+39*v.x,48-39*v.y);
  }
}
let bounds;
function section(){
  if(!model)return;
  const sign=$('flip').checked?-1:1;
  const x=bounds.lo[axis]+(bounds.hi[axis]-bounds.lo[axis])*$('slice').value/1000;
  $('coord').value=fmt(x);
  uniforms.plane.value.set(0,0,0,sign*(model.origin[axis]-x)).setComponent(axis,sign);
  uniforms.clipping.value=$('cut').checked;
  invalidate();
}
for(const id of ['cut','flip','slice']) $(id).oninput=()=>{
  if(id!=='cut')$('cut').checked=true;
  section();
};
function choose(id,index){
  [...$(id).children].forEach((el,k)=>el.classList.toggle('active',k===index));
  if(id==='axis'){axis=index;$('cut').checked=true;section()}
  else{uniforms.onlyEdges.value=index===2;mode=index;solid.visible=mode!==2;edges.visible=mode!==0;invalidate()}
}
for(const id of ['axis','mode']) [...$(id).children].forEach((el,k)=>el.onclick=()=>choose(id,k));
function play(on){
  playing=on;
  last=performance.now();
  $('play').textContent=on?'Ⅱ':'▶';
}
const name=i=>isDemo?'Демо '+(i+1):files[i].name;
function showFrame(data){
  const first=!model;
  model=data;
  if(first)bounds={lo:data.lo,hi:data.hi};
  const {p,q,f,values,warning,max,i,j,heat}=data;
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.BufferAttribute(p,3));
  geo.setAttribute('targetPosition',new T.BufferAttribute(q,3));
  geo.setAttribute('motion',new T.BufferAttribute(values,1));
  geo.setAttribute('targetMotion',new T.BufferAttribute(data.targetValues,1));
  geo.setIndex(new T.BufferAttribute(f,1));
  solid.geometry.dispose();
  solid.geometry=edges.geometry=geo;
  if(first)choose('mode',f.length>600000?0:1);
  $('verts').textContent=(p.length/3).toLocaleString('ru');
  search.disabled=$('locate').disabled=false;
  search.placeholder='0 – '+(p.length/3-1);
  $('faces').textContent=(f.length/3).toLocaleString('ru');
  $('status').textContent=warning;
  $('file').textContent=name(i);
  $('legend').hidden=!(heat&&!warning);
  uniforms.colorMap.value=heat&&!warning;
  uniforms.pathMax.value=max||1;
  $('max').value=fmt(max);
  $('note').textContent=files.length===1?'Для сравнения откройте несколько шагов или запустите демо.':
    warning?'Карта недоступна':heat?
      'Путь от '+name(0)+' до текущего кадра. Общая шкала до '+name(files.length-1)+(max===0?' · без движения':''):
      'Суммарный путь от первого шага, усреднённый по вершине и её соседям.';
  if(first)fit();
  section();
}
const partner=i=>Math.min(files.length-1,i+1);
let sentLength=0;
function request(i){
  if(busy)return;
  busy=true;
  const j=partner(i);
  const heat=$('heat').checked;
  const series=heat&&sentLength!==files.length?files:undefined;
  worker.postMessage({i,j,aFile:files[i],bFile:files[j],heat,series,revision:files.length});
  if(series)sentLength=files.length;
}
function matches(data,i){
  return data?.i===i&&data.j===partner(i)&&data.heat===$('heat').checked&&
    (!data.heat||data.revision===files.length)&&
    data.aName===files[i]?.name&&data.bName===files[data.j]?.name;
}
function update(){
  if(!files.length)return;
  const i=Math.floor(t);
  $('time').value=t;
  $('step').textContent='Шаг '+(isDemo?i+1:files[i].name.split('.')[0])+(t>i?'  ·  '+Math.floor((t-i)*100)+' %':'');
  $('count').textContent=(i+1)+' из '+files.length;
  $('prev').disabled=t<=0;
  $('next').disabled=t>=files.length-1;
  if(!matches(model,i)){
    if(matches(ahead,i)){
      showFrame(ahead);ahead=null;
    }else{
      $('status').textContent='Загрузка · '+name(i);
      request(i);return;
    }
  }
  $('status').textContent=model.warning;
  uniforms.phase.value=t-i;
  invalidate();
  if(playing&&i+1<files.length&&!matches(ahead,i+1))request(i+1);
}
let stopWatching;
function disconnect(){
  stopWatching?.();
  stopWatching=null;
  $('watch').hidden=true;
}
function timeline(){
  $('time').max=Math.max(0,files.length-1);
  $('heat').disabled=$('time').disabled=$('play').disabled=files.length<2;
  update();
}
function openFiles(list,demo=false,watch=false){
  const sorted=Array.from(list).filter(f=>isStep(f.name)).sort(byStep);
  if(!sorted.length&&!watch){$('status').textContent='Нет файлов вида 1.dat, 2.dat…';return}
  if(!demo&&sorted.some((f,i)=>i&&parseInt(f.name)===parseInt(sorted[i-1].name))){
    $('status').textContent='Повторяются номера шагов';return;
  }
  disconnect();play(false);worker?.terminate();probe.clear();resetPivot();
  search.disabled=$('locate').disabled=true;
  search.placeholder='Нет сетки';
  search.value=$('searchMessage').textContent='';
  sentLength=0;
  files=sorted;isDemo=demo;t=0;model=ahead=null;busy=false;
  $('demo').textContent=demo?'К образцу':'Демо';
  solid.visible=edges.visible=false;invalidate();
  $('source').textContent=demo?'Синтетические шаги':'';
  $('heat').checked=demo;
  if(watch){
    $('status').textContent='Ожидание файлов шагов…';
    $('file').textContent='Нет данных';
    $('step').textContent=$('count').textContent=$('note').textContent='';
    $('verts').textContent=$('faces').textContent='—';
    $('legend').hidden=$('prev').disabled=$('next').disabled=true;
  }
  worker=new Worker(workerUrl);
  worker.onerror=e=>{busy=false;play(false);$('status').textContent=e.message};
  worker.onmessage=({data})=>{
    if(data.progress){
      if($('heat').checked)$('status').textContent='Накопление пути · '+data.progress+' из '+data.count;
      return;
    }
    busy=false;
    if(data.error){
      if(!matches(data,data.i)){update();return}
      if(data.i===Math.floor(t)){play(false);$('status').textContent=data.error;return}
      if(playing){play(false);$('status').textContent=data.error;return}
    }else ahead=data;
    update();
  };
  worker.postMessage({init:true,demo,length:files.length});
  timeline();
}
$('heat').onchange=update;
function seek(x){
  if(stopWatching)$('follow').checked=x>=files.length-1;
  play(false);t=Math.max(0,Math.min(files.length-1,x));update();
}
$('prev').onclick=()=>seek(Math.ceil(t)-1);
$('next').onclick=()=>seek(Math.floor(t)+1);
$('time').oninput=e=>seek(+e.target.value);
$('play').onclick=()=>{
  if(stopWatching)$('follow').checked=false;
  if(!playing&&t>=files.length-1)t=0;
  play(!playing);update();
};
addEventListener('keydown',e=>{
  if(e.target===search){
    if(e.key==='Escape')search.blur();
    return;
  }
  if(e.target.tagName==='SELECT'||e.ctrlKey||e.altKey)return;
  const id={ArrowLeft:'prev',ArrowRight:'next',Space:'play',KeyF:'fit'}[e.code];
  if(id){e.preventDefault();$(id).click()}
});
for(const [id,picker] of [['files','pick'],['folder','dir']]){
  $(id).onclick=()=>$(picker).click();
  $(picker).onchange=e=>{
    openFiles([...e.target.files].filter(f=>!f.webkitRelativePath||f.webkitRelativePath.split('/').length===2));
    e.target.value='';
  };
}
addEventListener('dragover',e=>e.preventDefault());
function addSteps(added){
  const current=files[Math.floor(t)];
  files=files.concat(added).sort(byStep);
  probe.sync(files,isDemo);
  if($('follow').checked)t=files.length-1;
  else if(current)t=files.indexOf(current)+(t%1);
  timeline();
}
$('follow').onchange=()=>{
  if($('follow').checked&&files.length)seek(files.length-1);
};
$('stopWatch').onclick=()=>{
  disconnect();
  if(!files.length)$('status').textContent='Наблюдение остановлено';
};
if(window.showDirectoryPicker){
  $('folder').onclick=async()=>{
    try{
      const dir=await window.showDirectoryPicker({mode:'read'});
      openFiles([],false,true);
      $('watch').hidden=false;
      $('follow').checked=true;
      $('dirname').textContent=dir.name;
      $('watchState').textContent='Чтение папки…';
      stopWatching=watchFolder(dir,addSteps,msg=>$('watchState').textContent=msg);
    }catch(e){
      if(e.name!=='AbortError')$('status').textContent='Не удалось открыть папку · '+e.message;
    }
  };
}else{
  $('folder').textContent='Папка без обновления';
  $('folder').title='Для наблюдения используйте Chrome или Edge';
}
addEventListener('drop',e=>{e.preventDefault();openFiles(e.dataTransfer.files)});
function tick(now){
  if(playing&&matches(model,Math.floor(t))){
    const end=files.length-1;
    if(t===end){
      if(!$('loop').checked)play(false);
      else if(now-last>350){t=0;last=now;update()}
    }else{
      t=Math.min(end,t+Math.max(0,Math.min(.1,(now-last)/1000))*+$('speed').value);
      last=now;update();
    }
  }else last=now;
  if(dirty){renderer.render(scene,camera);axes();probe.draw(model,camera,uniforms.phase.value);drawPivot();dirty=false}
  requestAnimationFrame(tick);
}
tick(performance.now());
$('demo').hidden=!sample;
if(sample){
  const file=new File([sample],'1.dat');
  $('demo').onclick=()=>{if(isDemo){openFiles([file]);return}openFiles(Array(9).fill(file),true);$('play').click()};
  openFiles([file]);
}else{
  for(const id of ['prev','play','next','heat','time'])$(id).disabled=true;
  $('status').textContent='Откройте папку с шагами';
}

