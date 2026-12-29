import { build } from 'esbuild';
import { readFile, stat, writeFile } from 'node:fs/promises';

async function bundle(entry) {
  const result = await build({entryPoints:[entry], bundle:true, minify:true,
    write:false, legalComments:'inline'});
  return result.outputFiles[0].text;
}
const sample = await stat('1.dat').then(s=>s.size<2e6 ? readFile('1.dat','utf8') : null,()=>null);
const literal = value => JSON.stringify(value).replaceAll('<','\\u003c');
const js = 'const sample='+literal(sample)+', workerCode='+literal(await bundle('worker.js'))+';'+await bundle('viewer.js');
const html = await readFile('viewer.html','utf8');
await writeFile('ShrinkWrapper.html', html.replace('<!--app-->', () => '<script>'+js+'</script>'));
