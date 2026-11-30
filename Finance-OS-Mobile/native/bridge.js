import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
const folder='finance-os-export';
const isNative=Capacitor.isNativePlatform();
let exporting=false;
export async function exportFile(name,content,type){
  if(exporting)return;
  if(!/backup/i.test(name)&&!confirm('Questo file potrebbe contenere dati in chiaro. Condividilo solo con una destinazione fidata. Continuare?'))return;
  exporting=true;
  try{
    const safe=String(name).replace(/[^a-zA-Z0-9._-]/g,'_').replace(/^\.+/,'').slice(0,120)||'finance-os.json';
    const path=`${folder}/${Date.now()}-${safe}`;
    const result=await Filesystem.writeFile({path,data:String(content),directory:Directory.Cache,encoding:Encoding.UTF8,recursive:true});
    await Share.share({title:'Finance OS · Esportazione',files:[result.uri],dialogTitle:'Salva o condividi il file'});
  }catch(e){alert('Condivisione non completata. Riprova dalle impostazioni.');}
  finally{exporting=false;}
}
export async function installNative(){
  globalThis.FinanceNative={isNative,exportFile};
  if(!isNative)return;
  document.documentElement.classList.add('finance-native');
  // Pulisce soltanto la cartella temporanea creata da Finance OS, non i backup dell'utente.
  await Filesystem.rmdir({path:folder,directory:Directory.Cache,recursive:true}).catch(()=>{});
  const shield=document.createElement('div');shield.className='native-shield';shield.hidden=true;shield.setAttribute('aria-hidden','true');
  const image=document.createElement('img');image.src='assets/finance-icon.svg';image.alt='';const label=document.createElement('strong');label.textContent='Finance OS';shield.append(image,label);document.body.append(shield);
  let inactive=false;
  function update(){shield.hidden=!(inactive||document.hidden);}
  document.addEventListener('visibilitychange',update);
  try{await App.addListener('appStateChange',({isActive})=>{inactive=!isActive;update();});}catch{ /* visibilitychange resta attivo */ }
  update();
}
