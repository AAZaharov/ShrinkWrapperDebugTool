function numbers(block, Type, limit=Infinity) {
  // Two scans avoid allocating millions of substrings at once.
  const token=/\S+/g;
  let length=0;
  while(token.test(block)) length++;
  if(!length || length%3) throw Error('Ожидаются тройки чисел');
  const out=new Type(length);
  for(let i=0;i<length;i++){
    const n=Number(token.exec(block)[0]);
    if(!Number.isFinite(n)) throw Error('Некорректное число');
    if(limit!==Infinity && (!Number.isInteger(n)||n<0||n>=limit))
      throw Error('Индекс вне VRTX, нумерация с 0');
    out[i]=n;
  }
  return out;
}

export function parseMesh(text) {
  if(text.trimStart().startsWith('{')){
    const obj=JSON.parse(text);
    function block(a){
      if(!Array.isArray(a)) throw Error('Нужны массивы VRTX и FACETS');
      if(Array.isArray(a[0])){
        if(a.some(t=>!Array.isArray(t)||t.length!==3)) throw Error('Ожидаются тройки');
        a=a.flat();
      }
      if(!a.every(Number.isFinite)) throw Error('Некорректные данные');
      return a.join(' ');
    }
    const p=numbers(block(obj.VRTX),Float64Array);
    return {p,f:numbers(block(obj.FACETS),Uint32Array,p.length/3)};
  }
  const m=/^\s*VRTX\s*\{([^{}]*)\}\s*FACETS\s*\{([^{}]*)\}\s*$/i.exec(text);
  if(!m) throw Error('Ожидаются блоки VRTX и FACETS');
  const p=numbers(m[1],Float64Array);
  return {p,f:numbers(m[2],Uint32Array,p.length/3)};
}

export function sameMesh(a,b) {
  if(a.p.length!==b.p.length || a.f.length!==b.f.length) return false;
  for(let i=0;i<a.f.length;i++) if(a.f[i]!==b.f[i]) return false;
  return true;
}

export function accumulate(path,a,b){
  for(let i=0;i<path.length;i++){
    const k=3*i;
    path[i]+=Math.hypot(a.p[k]-b.p[k],a.p[k+1]-b.p[k+1],a.p[k+2]-b.p[k+2]);
  }
}

// The same one-ring neighborhoods apply to the entire sequence.
export function makeAverage(mesh){
  const n=mesh.p.length/3, f=mesh.f;
  const head=new Int32Array(n).fill(-1), next=new Int32Array(f.length);
  const seen=new Int32Array(n);
  for(let k=0;k<f.length;k++){
    next[k]=head[f[k]];
    head[f[k]]=k;
  }
  return path=>{
    const values=new Float32Array(n);
    let max=0;
    seen.fill(-1);
    for(let i=0;i<n;i++){
      let sum=path[i], count=1;
      seen[i]=i;
      for(let k=head[i];k!==-1;k=next[k]){
        const start=k-k%3;
        for(let j=start;j<start+3;j++){
          const v=f[j];
          if(seen[v]!==i){seen[v]=i; sum+=path[v]; count++}
        }
      }
      values[i]=sum/count;
      max=Math.max(max,values[i]);
    }
    return {values,max};
  };
}
