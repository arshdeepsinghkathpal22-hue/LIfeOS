let revision,workspace,stateSnapshot;
const uploadIds=new WeakMap();
let requireAccount;
export function onAccountRequired(callback){requireAccount=callback}
async function request(path,options={}){
 const stateRead=path==='/state'&&!options.method;
 const cached=stateRead?stateSnapshot:undefined;
 if(!stateRead&&options.method&&options.method!=='GET')stateSnapshot=undefined;
 const headers={'Content-Type':'application/json',...(options.headers||{})};
 if(workspace&&!['/account','/account/register','/account/login','/health'].includes(path))headers['X-LifeGraph-Workspace']=workspace;
 if(cached?.etag)headers["If-None-Match"]=cached.etag;
 let r;
 try{r=await fetch('/api'+path,{...options,headers})}
 catch(error){
  if(error.name==='AbortError')throw error;
  const interrupted=Error('Connection to LifeOS was interrupted. Check the server and try again.');
  interrupted.status=0;throw interrupted;
 }
 if(r.status===304&&cached)return new Response(cached.body);
 if(!r.ok){
  let message='Request failed';try{message=(await r.json()).detail||message}catch{}
  if(r.status===401&&!path.startsWith('/account'))requireAccount?.();
  const error=Error(message);error.status=r.status;throw error
 }
 if(path.split('?')[0]==='/state'){
  revision=r.headers?.get('X-Workspace-Revision')??undefined;
  workspace=r.headers?.get('X-LifeGraph-Workspace')??workspace;
  const etag=r.headers?.get('ETag');
  if(stateRead&&etag){
   const body=await r.text();
   stateSnapshot={etag,body};
   return new Response(body);
  }
 }
 return r;
}
export async function api(path,options){return (await request(path,options)).json()}
export async function apiBlob(path,options){return (await request(path,options)).blob()}
export const putState=(state,clearAttachments=false)=>api(clearAttachments?'/state?clear_attachments=true':'/state',{
 method:'PUT',body:JSON.stringify(state),headers:revision===undefined?{}:{'X-Workspace-Revision':revision}
});
export async function uploadFile(file,encoded,origin="imported"){
 if(!uploadIds.has(file))uploadIds.set(file,crypto.randomUUID().replaceAll('-',''));
 const uploadId=uploadIds.get(file);
 const options={method:'POST',body:JSON.stringify({...encoded??await fileData(file),uploadId,origin})};
 try{return await api('/files',options)}
 catch(error){
  if(error.status!==0)throw error;
  return api('/files',options);
 }
}
export function fileData(file){return new Promise((resolve,reject)=>{if(file.size>10*1024*1024)return reject(Error('Each file must be smaller than 10 MB'));const r=new FileReader();r.onload=()=>resolve({name:file.name,data:r.result.split(',')[1]});r.onerror=()=>reject(Error('File could not be read'));r.readAsDataURL(file)})}
export const createPDF=files=>apiBlob('/pdf',{method:'POST',body:JSON.stringify({files})});
export function download(blob,name){const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000)}
