import {addDays,day} from './domain.js';

const promise=/\b(?:le\s*aana|leana|laana|lana|(?:bring|return)\b.{0,65}\b(?:book|charger|keys|bag|item)|(?:borrowed|borrow)\b.{0,45}\b(?:book|charger|keys|bag|laptop|item))\b/i;
const pickup=/\b(?:repair(?:ed|ing)?|servic(?:e|ed|ing))\b/i;
const collect=/\b(?:collect(?:ion)?|pickup|pick up|ready for pickup)\b/i;

export function unfinishedIntent(line,fields,{base=day(),workspace}={}){
 const repair=pickup.test(line)&&collect.test(line);
 const physicalLoan=/\b(?:borrowed|borrow)\b.{0,55}\b(?:book|charger|keys|bag|laptop|camera|item|umbrella|tools?)\b|\breturn\b.{0,55}\bto\s+(?:its owner|[A-Z][a-z]+)\b/i.test(line);
 const borrowed=!fields.amount?.value&&physicalLoan;
 const datedPromise=Boolean(fields.date?.value)&&/\b(?:i|we) (?:promise|promised|commit|committed) to \p{L}+/iu.test(line);
 const isPromise=promise.test(line)||borrowed||datedPromise;
 if(!repair&&!isPromise)return null;
 if(/\b(?:already returned|item returned|already collected|collected on|picked up on|no pickup required)\b/i.test(line))return null;
 const kind=repair?'pickup':borrowed?'borrowed':'commitment';
 const item=line.match(/\b(?:book|charger|keys|bag|laptop|item|phone|tablet|watch|bicycle|camera|umbrella|tools?)\b/i)?.[0];
 const speaker=line.match(/^([\p{L}][\p{L} .'-]{1,34}):\s+/u)?.[1];
 const normalize=value=>String(value||'').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu)?.join(' ')||'';
 const normalized=' '+normalize(line)+' ';
 const names=(workspace?.contacts||[]).filter(person=>[person.name,...(person.aliases||[])].some(name=>{
  const term=normalize(name);return term.length>=3&&normalized.includes(' '+term+' ');
 }));
 const personId=names.length===1?names[0].id:'';
 const suggestedDate=!fields.date?.value&&/\bkal\b/i.test(line)&&/\b(?:le\s*aana|leana|laana|lana|bring|return)\b/i.test(line);
 const evidenceFields={...fields};
 if(item)evidenceFields.item={value:item,evidence:item};
 if(names.length===1||speaker)evidenceFields.person={value:names.length===1?names[0].name:speaker,evidence:speaker||names[0].name};
 return {kind,label:repair?'Repair collection':borrowed?'Borrowed item':'Commitment',fields:evidenceFields,personId,
  ...(item?{title:repair?'Collect repaired '+item:borrowed?'Return borrowed '+item:/\breturn\b/i.test(line)?'Return '+item:'Bring '+item}:{}),
  ...(suggestedDate?{due:addDays(base,1),selected:false}:{}),
  ...(borrowed?{repeat:7}:{}),
  review: suggestedDate?'Confirm whether “kal” means tomorrow in this message.':names.length>1?'Several saved contacts match. Choose the intended person.':
   datedPromise&&!promise.test(line)&&!borrowed?'Confirm the commitment is still open.':''};
}

export function reminderSuggestion(action,{today=day(),settings={}}={}){
 const base={dueTime:settings.defaultReminderTime||''};
 if(!action.due){
  if(action.kind==='borrowed'||action.kind==='obligation'&&action.direction==='incoming')return {...base,reminderStart:addDays(today,action.repeat||3)};
  return base;
 }
 if(['departure','appointment'].includes(action.kind)&&action.dueTime){
  const [hours,minutes]=action.dueTime.split(':').map(Number);
  const total=hours*60+minutes-60;
  const start=total<0?addDays(action.due,-1):action.due;
  const clock=(total+1440)%1440;
  return {reminderStart:start<today&&action.due>=today?today:start,
   dueTime:start<today&&action.due>=today?'00:00':String(Math.floor(clock/60)).padStart(2,'0')+':'+String(clock%60).padStart(2,'0')};
 }
 const lead=action.kind==='renewal'?7:['assignment','departure','appointment'].includes(action.kind)||action.kind==='obligation'&&action.direction==='outgoing'?1:0;
 return lead?{...base,reminderStart:action.due<=today?action.due:addDays(action.due,-lead)<today?today:addDays(action.due,-lead)}:base;
}
