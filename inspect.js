import * as T from 'three';

// Render only the small neighborhood under the pointer. The depth pass
// excludes vertices behind the surface and uses the same cut as the view.
export function makePicker(renderer,camera,uniforms){
  const radius=14, size=radius*2+1;
  const target=new T.WebGLRenderTarget(size,size);
  const bytes=new Uint8Array(size*size*4);
  const material=new T.ShaderMaterial({
    uniforms,side:T.DoubleSide,
    vertexShader:`
      attribute vec3 targetPosition;
      uniform float phase;
      uniform vec4 plane;
      varying float offset;
      flat out uint id;
      void main(){
        vec3 p=mix(position,targetPosition,phase);
        offset=dot(plane,vec4(p,1.));
        id=uint(gl_VertexID)+1u;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
        gl_PointSize=1.;
      }`,
    fragmentShader:`
      uniform bool clipping;
      varying float offset;
      flat in uint id;
      uniform bool surfaceDepth;
      void main(){
        if(clipping && offset>0.)discard;
        uint code=surfaceDepth?floatBitsToUint(gl_FragCoord.z):id;
        gl_FragColor=vec4(uvec4(code,code>>8u,code>>16u,code>>24u)&255u)/255.;
      }`
  });
  material.uniforms={...uniforms,surfaceDepth:{value:false}};
  const depth=material.clone();
  depth.uniforms={...uniforms,surfaceDepth:{value:true}};
  depth.colorWrite=false;
  depth.polygonOffset=true;
  depth.polygonOffsetFactor=1;
  depth.polygonOffsetUnits=2;
  const surface=new T.Mesh(undefined,depth);
  const points=new T.Points(undefined,material);
  points.frustumCulled=surface.frustumCulled=false;
  points.renderOrder=1;
  const scene=new T.Scene();
  scene.add(surface,points);
  return (geometry,event,surfaceOnly=false)=>{
    const rect=renderer.domElement.getBoundingClientRect();
    const view=camera.clone();
    view.setViewOffset(rect.width,rect.height,event.clientX-rect.left-size/2,
      event.clientY-rect.top-size/2,size,size);
    surface.geometry=points.geometry=geometry;
    points.visible=!surfaceOnly;
    depth.colorWrite=surfaceOnly;
    depth.polygonOffset=!surfaceOnly;
    try{
      renderer.setRenderTarget(target);
      renderer.render(scene,view);
      renderer.readRenderTargetPixels(target,0,0,size,size,bytes);
    }finally{
      renderer.setRenderTarget(null);
    }
    let chosen=-1,best=radius**2+1;
    const ids=new DataView(bytes.buffer);
    if(surfaceOnly){
      const z=ids.getFloat32(4*(radius*size+radius),true);
      return z>0?new T.Vector3(0,0,2*z-1).unproject(view):null;
    }
    for(let k=0;k<size*size;k++){
      const id=ids.getUint32(4*k,true);
      if(!id)continue;
      const d=(k%size-radius)**2+(Math.floor(k/size)-radius)**2;
      if(d<best){best=d;chosen=id-1}
    }
    return chosen;
  };
}

const $=id=>document.getElementById(id);
const number=x=>Number(x.toPrecision(12)).toString();
export function inspector(workerUrl,invalidate){
  let worker,index=-1,track=[],sent=[],failure='';
  const canvas=$('trail'),ctx=canvas.getContext('2d');
  function clear(){
    worker?.terminate();
    worker=null;
    track=[];sent=[];failure='';index=-1;
    $('inspect').hidden=true;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    invalidate();
  }
  $('clearVertex').onclick=clear;
  addEventListener('keydown',e=>{if(e.key==='Escape')clear()});
  function sync(files,demo){
    if(index<0)return;
    if(sent.some((f,k)=>files[k]!==f)){
      worker?.terminate();
      worker=null;track=[];sent=[];failure='';
    }
    if(!worker){
      worker=new Worker(workerUrl);
      worker.postMessage({init:true,demo,length:files.length});
      worker.onmessage=({data})=>{
        if(data.error)failure=data.error;
        else{
          const pos=new T.Vector3(...data.xyz);
          const prev=track.at(-1);
          track.push({pos,path:prev?prev.path+pos.distanceTo(prev.pos):0});
        }
        invalidate();
      };
      worker.onerror=e=>{failure=e.message;invalidate()};
    }
    worker.postMessage({vertex:index,steps:files.slice(sent.length)});
    sent=files;
    invalidate();
  }
  function select(id,files,demo){
    if(id>=0&&id===index&&!failure){
      $('inspect').parentElement.scrollTop=0;
      return;
    }
    clear();
    if(id<0)return;
    index=id;
    $('inspect').hidden=false;
    $('inspect').parentElement.scrollTop=0;
    $('vertex').textContent='Вершина № '+index;
    sync(files,demo);
  }
  function draw(model,camera,phase){
    if(index<0||!model)return;
    const w=canvas.clientWidth,h=canvas.clientHeight,r=devicePixelRatio;
    if(canvas.width!==Math.round(w*r)||canvas.height!==Math.round(h*r)){
      canvas.width=Math.round(w*r);canvas.height=Math.round(h*r);
    }
    ctx.setTransform(r,0,0,r,0,0);
    ctx.clearRect(0,0,w,h);
    const origin=new T.Vector3(...model.origin);
    const a=track[model.i], b=track[model.j];
    const valid=!failure&&a&&(!phase||b);
    const current=valid?a.pos.clone().lerp((b||a).pos,phase):
      index*3<model.p.length?new T.Vector3().fromArray(model.p,3*index)
        .lerp(new T.Vector3().fromArray(model.q,3*index),phase).add(origin):null;
    for(const c of ['x','y','z'])$('v'+c).value=current?number(current[c]):'—';
    $('distance').value=valid?number(a.path+phase*((b||a).path-a.path)):'—';
    $('total').value=!failure&&track.length===sent.length?number(track.at(-1).path):'—';
    $('traceState').textContent=failure||(track.length<sent.length?
      'Чтение траектории · '+track.length+' из '+sent.length:
      track.length===1?'Один шаг · путь равен нулю':'Бирюзовый — начало, розовый — конец. Жёлтый маркер — текущая позиция.');
    function project(pos){
      const p=pos.clone().sub(origin).project(camera);
      return [(1+p.x)*w/2,(1-p.y)*h/2];
    }
    function dot(point,color,size){
      ctx.beginPath();ctx.arc(...point,size,0,2*Math.PI);
      ctx.fillStyle=color;ctx.fill();ctx.strokeStyle='#0c1521';ctx.lineWidth=1.5;ctx.stroke();
    }
    if(!failure&&track.length>1){
      const xy=track.map(s=>project(s.pos));
      ctx.beginPath();
      for(const point of xy)ctx.lineTo(...point);
      ctx.lineJoin='round';
      ctx.lineWidth=5;ctx.strokeStyle='#0a1323cc';ctx.stroke();
      ctx.lineWidth=2.5;ctx.strokeStyle='#ffcb53';ctx.stroke();
      if(xy.length<250)for(const point of xy)dot(point,'#ffcb53',2.5);
      dot(xy[0],'#51dfca',5);dot(xy.at(-1),'#ff75a1',5);
    }
    if(current){
      const xy=project(current);
      dot(xy,'#ffcd49',4);
      ctx.beginPath();ctx.arc(...xy,8,0,2*Math.PI);
      ctx.strokeStyle='#171d2a';ctx.lineWidth=4;ctx.stroke();
      ctx.strokeStyle='#fff3c1';ctx.lineWidth=2;ctx.stroke();
    }
  }
  return {select,clear,sync,draw};
}
