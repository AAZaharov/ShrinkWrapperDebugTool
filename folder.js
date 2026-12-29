export const isStep=name=>/^\d+\.(dat|txt|json)$/i.test(name);
export const byStep=(a,b)=>parseInt(a.name)-parseInt(b.name);

// Only probe new files. A writer may hold an exclusive lock or pause mid-block.
async function complete(file){
  for(let end=file.size;end>0;end-=1024){
    const tail=await file.slice(Math.max(0,end-1024),end).text();
    if(tail.trim())return tail.trimEnd().endsWith('}');
  }
  return false;
}

export function watchFolder(dir,onSteps,onStatus){
  const accepted=new Set(), numbers=new Set();
  let pending=new Map(), stopped=false, timer;
  async function scan(){
    const next=new Map(), added=[];
    let duplicate=false;
    try{
      for await(const entry of dir.values()){
        if(stopped)return;
        if(entry.kind!=='file'||!isStep(entry.name)||accepted.has(entry.name))continue;
        const id=parseInt(entry.name);
        if(numbers.has(id)){duplicate=true;continue}
        try{
          const file=await entry.getFile();
          const stamp=file.size+'-'+file.lastModified;
          if(stamp===pending.get(file.name)&&await complete(file)){
            added.push(file);
            accepted.add(file.name);
            numbers.add(id);
          }else next.set(file.name,stamp);
        }catch(e){
          if(e.name==='NotAllowedError')throw e;
          next.set(entry.name,null);
        }
      }
      pending=next;
      if(!stopped)onStatus(duplicate?'Повтор номера шага':pending.size?'Проверка файлов · '+pending.size:'Наблюдение активно');
    }catch(e){
      if(!stopped)onStatus('Ошибка доступа · '+e.message);
    }
    if(stopped)return;
    if(added.length)onSteps(added.sort(byStep));
    timer=setTimeout(scan,1000);
  }
  scan();
  return ()=>{stopped=true;clearTimeout(timer)};
}
