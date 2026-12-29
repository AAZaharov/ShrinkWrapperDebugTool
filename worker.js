import {parseMesh,sameMesh,accumulate,makeAverage} from './mesh.js';
let length, demo, origin;
const cache=new Map();
const key=(i,file)=>demo?i:file.name;
async function load(i,file){
  const id=key(i,file);
  if(cache.has(id)) return cache.get(id);
  try{
    const mesh=parseMesh(await file.text());
    if(demo){
      const k=i/(length-1);
      for(let j=0;j<mesh.p.length;j+=3){
        const scale=1-k*(.08+.32*Math.exp(-12*(mesh.p[j+2]-.2)**2));
        mesh.p[j]*=scale;
        mesh.p[j+1]=.286+(mesh.p[j+1]-.286)*scale;
        mesh.p[j+2]*=1-.12*k;
      }
    }
    if(cache.size>=2)cache.delete(cache.keys().next().value);
    cache.set(id,mesh);
    return mesh;
  }catch(e){throw Error(file.name+' — '+e.message)}
}
let files=[], history;
function startHistory(mesh){
  const total=new Float64Array(mesh.p.length/3);
  return {total,end:0,max:0,average:makeAverage(mesh),stride:1,points:new Map(),
    capacity:Math.floor(64*1024*1024/total.byteLength)};
}

// Keep sparse prefixes within a fixed budget, plus the active playback cursor.
function checkpoint(h){
  if(!h.capacity||h.end%h.stride)return;
  if(h.points.size>=h.capacity){
    h.stride*=2;
    for(const k of h.points.keys())if(k%h.stride)h.points.delete(k);
  }
  if(h.end%h.stride===0)h.points.set(h.end,h.total.slice());
}

async function prepareHistory(){
  if(!history)history=startHistory(await load(0,files[0]));
  const h=history;
  if(h.failure)throw Error(h.failure);
  if(h.end===files.length-1)return;
  let a=await load(h.end,files[h.end]);
  while(h.end<files.length-1){
    const k=h.end+1;
    postMessage({progress:k+1,count:files.length});
    const b=await load(k,files[k]);
    if(!sameMesh(a,b)){
      h.failure='Сетка изменилась на шаге '+files[k].name+'. Накопление невозможно.';
      throw Error(h.failure);
    }
    accumulate(h.total,a,b);
    h.end=k;
    checkpoint(h);
    a=b;
  }
  h.final=h.average(h.total);
  h.max=h.final.max;
}

async function atStep(i){
  const h=history;
  if(i===h.end)return h.final.values;
  if(h.cursor?.index===i)return h.cursor.values;
  let index=0, prefix;
  for(const [k,path] of h.points){
    if(k<=i&&k>index){index=k;prefix=path}
  }
  if(h.cursor&&h.cursor.index<=i&&h.cursor.index>index){
    index=h.cursor.index;prefix=h.cursor.path;
  }
  const path=prefix?prefix.slice():new Float64Array(h.total.length);
  for(let k=index;k<i;k++){
    const a=await load(k,files[k]), b=await load(k+1,files[k+1]);
    accumulate(path,a,b);
  }
  const {values}=h.average(path);
  h.cursor={index:i,path,values};
  return values;
}

// A dedicated inspector worker processes incoming batches in order.
let traceQueue=Promise.resolve(), reference, step=0, facetText;
async function trace({vertex,steps}){
  for(const file of steps){
    let mesh,xyz;
    if(!demo){
      const text=await file.text();
      const m=/^\s*VRTX\s*\{([^{}]*)\}\s*FACETS\s*\{([^{}]*)\}\s*$/i.exec(text);
      if(m&&reference&&m[2]===facetText){
        // The triangle block is identical. Skip numeric conversion except
        // for the selected triple and check that vertex counts still match.
        const token=/\S+/g;
        xyz=[];
        let k=0;
        while(k<3*vertex&&token.test(m[1]))k++;
        if(k===3*vertex){
          for(let c=0;c<3;c++)xyz.push(Number(token.exec(m[1])?.[0]));
          k+=3;
          while(token.test(m[1]))k++;
        }
        if(k!==reference.p.length||!xyz.every(Number.isFinite))xyz=null;
      }
      if(!xyz)mesh=parseMesh(text);
      if(m&&!reference)facetText=m[2];
    }else mesh=await load(step,file);
    if(mesh){
      reference??={p:{length:mesh.p.length},f:mesh.f};
      if(!sameMesh(reference,mesh)||vertex*3>=mesh.p.length)
        throw Error('Сетка изменилась в '+file.name+'. Траектория недоступна.');
      xyz=mesh.p.slice(vertex*3,vertex*3+3);
    }
    postMessage({xyz});
    step++;
  }
}

onmessage=async({data})=>{
  if(data.init){length=data.length;demo=data.demo;return}
  if(data.steps){
    traceQueue=traceQueue.then(()=>trace(data));
    traceQueue.catch(e=>postMessage({error:e.message}));
    return;
  }
  const {i,j,heat,aFile,bFile,revision}=data;
  const frame={i,j,heat,revision,aName:aFile.name,bName:bFile.name};
  try{
    let values,targetValues,max=0,historyError='';
    if(heat){
      if(data.series){
        if(files.some((f,k)=>data.series[k]?.name!==f.name))history=null;
        files=data.series;
      }
      try{
        await prepareHistory();
        values=await atStep(i);
        targetValues=j===i?values:await atStep(j);
        max=history.max;
      }catch(e){historyError=e.message}
    }
    const a=await load(i,aFile);
    let b=a, warning=historyError;
    try{b=await load(j,bFile)}catch(e){warning=e.message}
    if(!sameMesh(a,b)){
      b=a;
      warning='Сетка изменилась. Переход без интерполяции и карты.';
    }
    const lo=[Infinity,Infinity,Infinity], hi=lo.map(x=>-x);
    for(let k=0;k<a.p.length;k++){
      const c=k%3;
      lo[c]=Math.min(lo[c],a.p[k]);
      hi[c]=Math.max(hi[c],a.p[k]);
    }
    origin??=lo.map((x,c)=>(x+hi[c])/2);
    function relative(p){
      const out=new Float32Array(p.length);
      for(let k=0;k<p.length;k++) out[k]=p[k]-origin[k%3];
      return out;
    }
    const p=relative(a.p), q=b===a?p:relative(b.p), f=a.f.slice();
    // Transfer copies only. The history buffers must survive navigation.
    values=values&&!warning?values.slice():new Float32Array(p.length/3);
    targetValues=targetValues&&!warning&&i!==j?targetValues.slice():values;
    postMessage({...frame,p,q,f,values,targetValues,max,lo,hi,origin,warning},[...new Set([p.buffer,q.buffer,f.buffer,values.buffer,targetValues.buffer])]);
  }catch(e){postMessage({...frame,error:e.message})}
};

