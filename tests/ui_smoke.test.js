// Lightweight interface rendering checks using a simulated DOM.
// These do not replace visual testing in Chromium or Android.
import test from 'node:test';
import assert from 'node:assert/strict';
import {clean,sample} from '../frontend/js/domain.js';
import {api,apiBlob,createPDF,onAccountRequired} from '../frontend/js/api.js';
for(const workspace of [null,sample()])test(workspace?'all main views render from sample local state':'first launch saves an empty workspace and renders the main views',async()=>{
 const boxes={};const listeners={};
 function node(id){return boxes[id]??=( {innerHTML:'',style:{},classList:{add(){},toggle(){}},removeAttribute(){},setAttribute(){},querySelectorAll(){return []},querySelector(sel){return sel.includes('canvas')?null:node(id+sel)},addEventListener(){},focus(){},className:'',textContent:''})}
 globalThis.document={querySelector:node,addEventListener:(n,f)=>listeners[n]=f,body:{style:{}}};
 globalThis.window={scrollTo(){}};
 const saved=[];
 globalThis.fetch=async (path,options)=>{
  if(path.endsWith('/state')&&options.method==='PUT')saved.push(JSON.parse(options.body));
  return {ok:true,json:async()=>path.endsWith('/state')?workspace:{ok:true,ocr:true,qr:false}};
 };
 const origT=setTimeout,origI=setInterval;
 globalThis.setTimeout=()=>0;globalThis.setInterval=()=>0;
 try{
  await import(workspace?'../frontend/js/app.js?sample':'../frontend/js/app.js');await new Promise(r=>setImmediate(r));await new Promise(r=>setImmediate(r));
  assert.deepEqual(saved,workspace?[]:[clean()]);
  assert.match(node('#app').innerHTML,/Good (morning|afternoon|evening)/);
  assert.doesNotMatch(node('#app').innerHTML,/Monthly expenditure|Academic notes completion|Spending this month/);
  const entries=[['capture','Capture anything'],['inbox','Smart Inbox'],['study','Lecture captures'],['tasks','Unfinished Business'],['money','Bills &amp; refunds'],['payments','LifePay'],['vault','LifeVault'],['graph','LifeConnect'],['automations','Automations'],['settings','Settings'],['pdf-studio','PDF Studio'],['context','Personal Context']];
  for(const [route,label] of entries){listeners.click({target:{closest:()=>({dataset:{action:'nav:'+route}})},preventDefault(){}});assert.ok(node('#app').innerHTML.includes('<h1>'+label+'</h1'),route)}
  for(const route of ['study','money']){
   listeners.click({target:{closest:()=>({dataset:{action:'nav:'+route}})},preventDefault(){}});
   assert.doesNotMatch(node('#app').innerHTML,/Study cards from saved text|Weekly academic activity|Subject progress|Plan revision|Timetable|Split a bill|Spending by category/);
  }
 }finally{globalThis.setTimeout=origT;globalThis.setInterval=origI}
});

test('PDF downloads share workspace binding and API failure handling',async t=>{
 let expired=0;
 onAccountRequired(()=>expired++);
 t.after(()=>onAccountRequired(undefined));
 t.mock.method(globalThis,'fetch',async (path,options)=>{
  if(path==='/api/state')return new Response('{}',{headers:{'X-LifeGraph-Workspace':'fixture-workspace'}});
  assert.equal(options.headers['X-LifeGraph-Workspace'],'fixture-workspace');
  assert.equal(options.method,'POST');
  if(path==='/api/pdf')return new Response('%PDF-fixture',{headers:{'Content-Type':'application/pdf'}});
  return Response.json({detail:'Sign in again.'},{status:401});
 });
 await api('/state');
 const pdf=await createPDF([{name:'fixture.png',data:'synthetic'}]);
 assert.equal(pdf.type,'application/pdf');
 await assert.rejects(apiBlob('/pdf-studio/export',{method:'POST'}),{status:401,message:'Sign in again.'});
 assert.equal(expired,1);
 globalThis.fetch.mock.mockImplementation(async ()=>{throw new TypeError('offline')});
 await assert.rejects(createPDF([]),{status:0,message:/Connection to LifeOS was interrupted/});
});
