import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const base=path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const redirectURL='https://financeos.altervista.org/app.html';
function replaceOnce(s,from,to){if(s.split(from).length!==2)throw Error('Patch non applicabile: '+from.slice(0,100));return s.replace(from,to);}
export async function prepare(source=path.join(base,'web'),out=path.join(base,'www')){
  if(path.resolve(source)===path.resolve(out))throw Error('Directory sorgente e output identiche');
  await rm(out,{recursive:true,force:true}); await mkdir(out,{recursive:true});
  for(const entry of await readdir(source,{withFileTypes:true})){
    if(entry.isDirectory() && ['src','assets'].includes(entry.name))await cp(path.join(source,entry.name),path.join(out,entry.name),{recursive:true});
    if(entry.isFile() && /\.(css|js|html|webmanifest)$/.test(entry.name) && entry.name!=='sw.js')await cp(path.join(source,entry.name),path.join(out,entry.name));
  }
  const patch=async (name,fn)=>{const file=path.join(out,name);await writeFile(file,fn(await readFile(file,'utf8')));};
  await cp(path.join(out,'index.html'),path.join(out,'landing.html'));
  await patch('src/cloud.js',s=>replaceOnce(s,'const redirect = location.origin + location.pathname;',`const redirect = '${redirectURL}';`));
  await patch('src/app.js',s=>{
    s=replaceOnce(s,"location.assign('./')","location.assign('./landing.html')");
    s=replaceOnce(s,"else auth()}\nboot();","else cloudAuth(false)}\nboot();");
    s=replaceOnce(s,"if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{});",'// Native: risorse incluse nel pacchetto; niente service worker.');
    s=replaceOnce(s,"function downloadFile(name,content,type='application/json'){","function downloadFile(name,content,type='application/json'){if(globalThis.FinanceNative?.isNative){return globalThis.FinanceNative.exportFile(name,content,type);}");
    return s;
  });
  await patch('src/mobile.js',s=>replaceOnce(s,"  if (ios && vp && !/maximum-scale/.test(vp.content)) vp.content += ',maximum-scale=1';","  // Mantiene lo zoom accessibile anche su iOS."));
  await patch('app.html',s=>replaceOnce(replaceOnce(s,'</head>','<link rel="stylesheet" href="native.css"></head>'),'<script type="module" src="src/app.js?v=26"></script><script type="module" src="src/mobile.js?v=2"></script>','<script type="module" src="src/native-entry.js"></script>'));
  await cp(path.join(out,'app.html'),path.join(out,'index.html'));
  for(const f of ['native.css','native-entry.js'])await cp(path.join(base,'native',f),path.join(out,f.endsWith('.js')?'src/'+f:f));
  console.log('Risorse mobile pronte: '+out);
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) await prepare();
