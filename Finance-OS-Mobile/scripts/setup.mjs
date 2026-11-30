import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const base=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');process.chdir(base);
const platform=process.argv[2];if(!['android','ios'].includes(platform))throw Error('Usa android oppure ios');
if(platform==='ios'&&process.platform!=='darwin')throw Error('Per iOS usa macOS con Xcode.');
const bin=name=>process.platform==='win32'?name+'.cmd':name;
function run(cmd,args){const r=spawnSync(bin(cmd),args,{stdio:'inherit',shell:process.platform==='win32'});if(r.status!==0)process.exit(r.status||1);}
run('npm',['run','build']);
if(!existsSync(platform))run('npx',['cap','add',platform]);
run('npx',['capacitor-assets','generate','--'+platform]);
run('npx',['cap','sync',platform]);
console.log('Progetto pronto per la compilazione.');
run('npx',['cap','open',platform]);
