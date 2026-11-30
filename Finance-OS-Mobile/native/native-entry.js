import { installNative } from './native-bridge.js';
const root=document.getElementById('app');
try {
  if (!globalThis.crypto?.subtle || !globalThis.crypto?.getRandomValues) throw Error('Crittografia non disponibile su questo dispositivo. Aggiorna il sistema prima di accedere.');
  await installNative();
  await import('./app.js?v=26');
  await import('./mobile.js?v=2');
} catch(err){
  const msg=document.createElement('main');msg.className='native-error';
  const h=document.createElement('h1');h.textContent='Impossibile avviare Finance OS';
  const p=document.createElement('p');p.textContent=err?.message || 'Errore imprevisto';
  const b=document.createElement('button');b.textContent='Riprova';b.addEventListener('click',()=>location.reload());
  msg.append(h,p,b);root.replaceChildren(msg);
}
