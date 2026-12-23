import {refundStatus} from './financial-recognition.js';
import {day,uid,isOpenTask} from './domain.js';
import {extractRecognitionFields} from './recognition.js';
import {relatedContext,workspaceGraph,saveRelationship,searchGraph} from './workspace-graph.js';
import {appendHistory} from './action-engine.js';

export const entityKinds=['Product','Vehicle','Hotel','Merchant','Location','Lecture','Appointment','Payment destination'];
export const contextKey=(from,to)=>JSON.stringify([from,to]);
const normalize=value=>String(value??'').normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu)?.join(' ')||'';
const phrase=(text,value)=>normalize(value).length>=3&&(' '+text+' ').includes(' '+normalize(value)+' ');
const tokens=value=>normalize(value).split(' ').filter(word=>word.length>3&&!['trip','travel','hotel','receipt','payment','refund','notes','document','booking','product','invoice','purchase','laptop','warranty','deposit','security','credit','payment','return','test'].includes(word));
const identifiers=capture=>{
 const text=capture.text||'';
 const fields=capture.recognition?.fields||extractRecognitionFields(text,capture.created||day());
 const serial=text.match(/\b(?:serial(?: number)?|s\/n|registration(?: number)?|reg no)\s*[:#=]\s*([\w-]{4,40})/i)?.[1];
 const model=text.match(/\bmodel\s*[:#=]\s*([\w-]{3,40})/i)?.[1];
 return {fields,serial,model};
};

function evidenceFor(capture,node,fields,identity){
 const record=node.record;
 const text=normalize([capture.name,capture.subject,capture.text].join(' '));
 const reasons=[];
 let score=0;
 if(identity.serial&&record.serial&&normalize(identity.serial)===normalize(record.serial)){score+=8;reasons.push('Exact serial or registration')}
 if(identity.model&&record.model&&normalize(identity.model)===normalize(record.model)){score+=5;reasons.push('Exact model')}
 if(record.reference&&[fields.reference?.value,fields.booking?.value].some(value=>value&&normalize(record.reference)===normalize(value))){score+=7;reasons.push('Exact reference')}
 if(identity.serial&&record.serial&&normalize(identity.serial)!==normalize(record.serial))return null;
 const alias=[node.label,...(record.aliases||[])].find(value=>phrase(text,value));
 if(alias){score+=4;reasons.push('Name or alias: '+alias)}
 if(node.group==='events'&&record.type==='Travel'&&!alias){
  const place=tokens(node.label).find(value=>phrase(text,value));
  if(place){score+=3;reasons.push('Trip name mentions '+place)}
 }
 if(node.group==='tasks'&&record.subject&&capture.subject&&normalize(record.subject)===normalize(capture.subject)){
  const shared=tokens(record.title).filter(value=>phrase(text,value));
  if(shared.length>=2){score+=3;reasons.push('Same subject and topic words: '+shared.join(', '))}
 }
 return score>=3?{score,reasons}:null;
}
export function contextSuggestions(state,capture,graph=workspaceGraph(state)){
 if(!capture)return [];
 const from=capture.id?'captures/'+capture.id:'';
 const connected=new Set((graph.links.get(from)||[]).map(link=>link.node.id));
 const identity=identifiers(capture);
 const results=[];
 for(const node of graph.nodes.values()){
  if(!node.record||node.id===from||connected.has(node.id)||!['entities','events','contacts','tasks'].includes(node.group))continue;
  const match=evidenceFor(capture,node,identity.fields,identity);
  if(!match)continue;
  const evidence=match.reasons.join('. ');
  const prior=state.contextDecisions?.[contextKey(from,node.id)];
  if(prior?.evidence===evidence)continue;
  const label=node.group==='events'&&node.record.type==='Travel'?'Document for trip':
   node.category==='Vehicle'?'Vehicle document':node.category==='Product'?'Product document':
   node.category==='Lecture'?'Lecture material':node.group==='tasks'?'Evidence for responsibility':'Document reference';
  results.push({from,to:node.id,label,evidence,score:match.score,name:node.label,category:node.category});
 }
 return results.sort((a,b)=>b.score-a.score).slice(0,8).map((match,_,all)=>({
  ...match, ambiguous:all.some(other=>other!==match&&other.category===match.category&&other.score===match.score)
 }));
}

export function reviewContext(state,proposal,decision,label=proposal.label){
 if(!['confirmed','rejected'].includes(decision))throw Error('Invalid review decision.');
 const current=contextSuggestions(state,state.captures.find(c=>'captures/'+c.id===proposal.from)).find(match=>match.to===proposal.to);
 if(!current||current.evidence!==proposal.evidence)throw Error('The suggestion changed. Refresh the review.');
 const key=contextKey(current.from,current.to);
 let relationshipId;
 if(decision==='confirmed'){
  relationshipId=uid();
  saveRelationship(state,{id:relationshipId,from:current.from,to:current.to,label});
 }
 (state.contextDecisions??={})[key]={...current,label,decision,relationshipId,at:new Date().toISOString()};
}
export function undoContext(state,key){
 const item=state.contextDecisions?.[key];if(!item)return;
 if(item.relationshipId)state.relationships=(state.relationships||[]).filter(edge=>edge.id!==item.relationshipId);
 delete state.contextDecisions[key];
}

export function mergeEntities(state,keepId,dropId){
 const keep=state.entities?.find(item=>item.id===keepId),drop=state.entities?.find(item=>item.id===dropId);
 if(!keep||!drop||keep===drop||keep.kind!==drop.kind)throw Error('Choose two different entities of the same type.');
 if(['serial','model','reference'].some(key=>keep[key]&&drop[key]&&normalize(keep[key])!==normalize(drop[key])))throw Error('The saved identifiers conflict. Correct the records before merging.');
 const old='entities/'+dropId,next='entities/'+keepId;
 const edges=[],pairs=new Set();
 // Prefer relationships already attached to the retained entity.
 for(const item of [...(state.relationships||[])].sort((a,b)=>Number([a.from,a.to].includes(old))-Number([b.from,b.to].includes(old)))){
  const edge={...item,from:item.from===old?next:item.from,to:item.to===old?next:item.to};
  const key=JSON.stringify([edge.from,edge.to].sort());
  if(edge.from===edge.to||pairs.has(key))continue;
  pairs.add(key);edges.push(edge);
 }
 keep.aliases=[...new Set([...(keep.aliases||[]),drop.name,...(drop.aliases||[])])].filter(name=>name!==keep.name).slice(0,30);
 for(const key of ['model','serial','reference','description'])if(!keep[key]&&drop[key])keep[key]=drop[key];
 state.relationships=edges;
 state.entities=state.entities.filter(item=>item.id!==dropId);
}

export function reconciliationSuggestions(state,capture,graph=workspaceGraph(state)){
 const text=normalize(capture.text);
 if(refundStatus(capture.text||'')!=='reported-received')return [];
 const {fields}=identifiers(capture);
 if(!fields.amount?.value)return [];
 const ref=normalize(fields.reference?.value);
 if(state.obligations.some(record=>record.repayments?.some(entry=>entry.captureId===capture.id||ref&&normalize(entry.reference)===ref)))return [];
 return state.obligations.filter(record=>record.status==='pending'&&record.direction==='incoming').flatMap(record=>{
  const id='obligations/'+record.id;
  const support=[graph.nodes.get(id),...(graph.links.get(id)||[]).map(link=>link.node)].filter(Boolean);
  const counterparty=support.find(node=>node.group!=='captures'&&node.id!=='root'&&[node.label,...(node.record?.aliases||[])].some(name=>phrase(text,name)));
  const shared=tokens(record.title).filter(token=>phrase(text,token));
  const storedReference=record.reference||record.actionMeta?.reference;
  const reference=storedReference&&fields.reference?.value&&normalize(storedReference)===normalize(fields.reference.value);
  const merchant=record.merchant&&phrase(text,record.merchant);
  const namedContact=(state.contacts||[]).find(contact=>{
   const names=[contact.name,...(contact.aliases||[])];
   return names.some(name=>phrase(text,name)&&phrase(normalize(record.title),name))&&
    (state.contacts||[]).filter(person=>names.some(name=>normalize(name)===normalize(person.name))).length===1;
  });
  const exactTitle=phrase(text,record.title);
  if(!reference&&!counterparty&&!merchant&&!namedContact&&!exactTitle&&shared.length<2)return [];
  return [{id:record.id,name:record.title,amount:fields.amount.value,reference:fields.reference?.value||'',
   evidence:reference?'Matching saved reference':counterparty?'Matched '+counterparty.label:merchant?'Matched '+record.merchant:namedContact?'Contact name: '+namedContact.name:exactTitle?'Exact obligation title':'Matched '+shared.join(', ')}];
 }).slice(0,8);
}
export function reconcileIncoming(state,{id,captureId='',amount,reference='',confirmed=false},at=new Date().toISOString()){
 if(!confirmed)throw Error('Confirm that you independently checked the repayment.');
 const record=state.obligations.find(item=>item.id===id);
 if(!record||record.direction!=='incoming'||record.status!=='pending')throw Error('Choose an open incoming obligation.');
 if(!Number.isSafeInteger(amount)||amount<=0||amount>record.amount)throw Error('Enter a positive amount no greater than the outstanding balance.');
 if(captureId&&!state.captures.some(capture=>capture.id===captureId))throw Error('The supporting capture is unavailable.');
 const ref=normalize(reference);
 if(!captureId&&!ref)throw Error('Enter a transaction reference or choose a saved capture.');
 if(state.obligations.some(item=>item.repayments?.some(entry=>captureId&&entry.captureId===captureId||ref&&normalize(entry.reference)===ref)))throw Error('This evidence was already used to record a repayment.');
 const previous=record.amount;
 record.amount-=amount;
 (record.repayments??=[]).push({id:uid(),captureId,reference:reference.trim(),amount,previous,remaining:record.amount,at,verification:'manual'});
 if(!record.amount){record.status='resolved';record.resolution='manual'}
 appendHistory(record,'Manual repayment recorded',at,amount+' paise / remaining '+record.amount+' paise');
 if(captureId){
  const from='captures/'+captureId,to='obligations/'+id;
  if(!(state.relationships||[]).some(edge=>[edge.from,edge.to].includes(from)&&[edge.from,edge.to].includes(to)))
   saveRelationship(state,{id:uid(),from,to,label:'Evidence for manual repayment'});
 }
 return record;
}

export function contextTimeline(state,graph,{focus='',category='',from='',to=''}={}){
 const ids=focus?new Set([focus,...relatedContext(graph,[focus]).map(link=>link.node.id)]):null;
 const rows=[];
 for(const node of graph.nodes.values()){
  if(!node.record||ids&&!ids.has(node.id)||category&&node.category!==category)continue;
  const r=node.record;
  const date=r.date||r.created||r.due;
  if(date)rows.push({node,date,label:r.date?'Recorded date':r.created?'Created':'Due'});
  if(r.due&&r.due!==date)rows.push({node,date:r.due,label:'Due'});
  for(const entry of r.repayments||[])rows.push({node,date:entry.at.slice(0,10),label:'Manual repayment',amount:entry.amount});
 }
 return rows.filter(row=>(!from||row.date>=from)&&(!to||row.date<=to)).sort((a,b)=>b.date.localeCompare(a.date));
}

export function contextQuery(state,graph,text){
 const query=text.trim();
 const latest=/\b(?:last|latest|most recent) trip\b/i.test(query);
 if(latest){
  const trips=state.events.filter(e=>e.type==='Travel'&&e.date&&e.date<=day()).sort((a,b)=>b.date.localeCompare(a.date));
  if(trips.length)return trips.filter(e=>e.date===trips[0].date).map(trip=>graph.nodes.get('events/'+trip.id));
 }
 const term=query.replace(/^.*?\b(?:related to|documents for|timeline for)\s+(?:my\s+)?/i,'').replace(/[?.!]$/,'').trim();
 return searchGraph(graph,term).slice(0,20);
}

export function lectureNoteFor(state,entityId){
 const lecture=state.entities?.find(entity=>'entities/'+entity.id===entityId&&entity.kind==='Lecture');
 if(!lecture)return null;
 const graph=workspaceGraph(state);
 const related=relatedContext(graph,[entityId],2).map(link=>link.node);
 return related.find(node=>node.group==='tasks'&&node.record.kind==='notes'&&isOpenTask(node.record))?.record||null;
}

export function contextFollowups(state,graph,today=day()){
 const rows=[];
 for(const event of state.events){
  if(event.type!=='Travel'||!event.date||event.date>=today)continue;
  // A recorded checkout/end date confirms that the trip has concluded.
  if(!event.endDate||event.endDate>=today)continue;
  for(const {node} of graph.links.get('events/'+event.id)||[]){
   if(node.group==='obligations'&&node.record.direction==='incoming'&&node.record.status==='pending'){
    rows.push({id:'recovery:'+node.id,node:node.id,label:'Review recovery after '+event.title,detail:node.label});
   }
  }
 }
 for(const task of state.tasks){
  if(!isOpenTask(task)||!task.due||task.due<today)continue;
  if(task.kind==='renewal'||task.kind==='exam')rows.push({id:'deadline:'+task.id+':'+task.due,node:'tasks/'+task.id,label:task.title,detail:'Due '+task.due,date:task.due});
 }
 return rows.filter(row=>!state.dismissedContext?.includes(row.id)).sort((a,b)=>(a.date||'').localeCompare(b.date||'')).slice(0,10);
}
