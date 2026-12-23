import {api} from './api.js';

let audio,worker,pushRegistered=false;
export const permission=()=>typeof Notification==='undefined'?'unsupported':Notification.permission;
export const canPush=()=>typeof PushManager!=='undefined'&&Boolean(navigator.serviceWorker);
export const pushActive=()=>pushRegistered;

export async function requestBrowserPermission(){
 if(permission()!=='default')return permission();
 return Notification.requestPermission();
}
async function registration(){
 if(!navigator.serviceWorker)return null;
 worker??=navigator.serviceWorker.register('/notification-worker.js');
 try{
  const installed=await worker;
  if(installed.active)return installed;
  return await navigator.serviceWorker.ready;
 }catch(error){worker=null;throw error}
}
export function pushConfiguration(){return api('/notifications/push')}
export async function syncPush(){
 pushRegistered=false;
 if(!canPush()||permission()!=='granted')return {registered:false};
 const installed=await navigator.serviceWorker.getRegistration();
 const subscription=await installed?.pushManager?.getSubscription();
 if(!subscription)return {registered:false};
 const status=await api('/notifications/push/status',{method:'POST',body:JSON.stringify({endpoint:subscription.endpoint})});
 pushRegistered=status.configured&&status.registered;
 return {...status,subscribed:true};
}
export async function subscribePush(){
 if(!canPush())throw Error('This browser does not support Web Push in the current context.');
 if(await requestBrowserPermission()!=='granted')throw Error('Browser notification permission is required.');
 const configuration=await pushConfiguration();
 if(!configuration.configured)throw Error(configuration.message);
 const installed=await registration();
 const publicKey=configuration.publicKey.replaceAll('-','+').replaceAll('_','/');
 const bytes=Uint8Array.from(atob(publicKey+'='.repeat((4-publicKey.length%4)%4)),char=>char.charCodeAt(0));
 let subscription=await installed.pushManager.getSubscription();
 if(subscription){
  const key=subscription.options?.applicationServerKey;
  if(key&&Array.from(new Uint8Array(key)).some((value,index)=>value!==bytes[index])){
   await api('/notifications/push/unsubscribe',{method:'POST',body:JSON.stringify({endpoint:subscription.endpoint})});
   await subscription.unsubscribe();
   subscription=null;
  }
 }
 const created=!subscription;
 subscription??=await installed.pushManager.subscribe({applicationServerKey:bytes,userVisibleOnly:true});
 try{
  await api('/notifications/push/subscribe',{method:'POST',body:JSON.stringify(subscription.toJSON())});
 }catch(error){
  if(created)await subscription.unsubscribe().catch(()=>{});
  throw error;
 }
 pushRegistered=true;
}
export async function unsubscribePush(){
 const subscription=await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription();
 if(subscription){
  await api('/notifications/push/unsubscribe',{method:'POST',body:JSON.stringify({endpoint:subscription.endpoint})});
  await subscription.unsubscribe();
 }
 pushRegistered=false;
}

export async function showBrowserNotification(items,open){
 if(permission()!=='granted'||pushRegistered||!items.length)return false;
 const id=items[0].id;
 const body=items.length===1?'Open LifeOS to review the reminder.':items.length+' reminders are ready to review.';
 const options={body,tag:'lifegraph-'+id,data:{id}};
 if(navigator.serviceWorker){
  try{
   const installed=await registration();
   await installed?.showNotification('LifeOS reminder',options);
   return Boolean(installed);
  }catch{}
 }
 try{
  const notice=new Notification('LifeOS reminder',options);
  notice.onclick=()=>{window.focus();open(id);notice.close()};
  return true;
 }catch{return false}
}

export async function enableSound(){
 const Audio=globalThis.AudioContext||globalThis.webkitAudioContext;
 if(!Audio)return false;
 try{
  audio??=new Audio();
  if(audio.state!=='running')await audio.resume();
  return audio.state==='running';
 }catch{return false}
}
export function playSound(){
 if(audio?.state!=='running')return false;
 const start=audio.currentTime;
 for(const [index,frequency] of [660,880].entries()){
  const when=start+index*.12;
  const oscillator=audio.createOscillator(),volume=audio.createGain();
  oscillator.frequency.value=frequency;
  volume.gain.setValueAtTime(.0001,when);
  volume.gain.exponentialRampToValueAtTime(.095,when+.03);
  volume.gain.exponentialRampToValueAtTime(.0001,when+.18);
  oscillator.connect(volume);volume.connect(audio.destination);
  oscillator.start(when);oscillator.stop(when+.18);
 }
 return true;
}
