import {addDays,day} from './domain.js';

import {reminderSuggestion} from './unfinished-recognition.js';

export const captureRuleDefaults={
 notes:{label:'Whiteboard notes',repeat:7,lead:0,hours:0,action:'Create a notes-completion reminder'},
 bill:{label:'Unpaid bills and fees',repeat:0,lead:1,hours:0,action:'Remind before the payment deadline'},
 assignment:{label:'Assignment notices',repeat:0,lead:1,hours:0,action:'Remind before submission'},
 departure:{label:'Travel tickets',repeat:0,lead:1,hours:1,action:'Remind before departure'},
 return:{label:'Return deadlines',repeat:0,lead:7,hours:0,action:'Remind before the return window ends'},
 warranty:{label:'Warranties and renewals',repeat:0,lead:7,hours:0,action:'Remind before expiration'},
 refund:{label:'Refunds and recoveries',repeat:3,lead:0,hours:0,action:'Follow up while money is outstanding'},
 appointment:{label:'Appointments',repeat:0,lead:1,hours:1,action:'Remind before the appointment'},
 qr:{label:'Payment QR',repeat:0,lead:0,hours:0,action:'Prepare a draft for explicit review'},
};
const usableMode=mode=>['review','automatic','off'].includes(mode)?mode:'review';

export function purposeRule(action){
 if(action.kind==='payment')return 'qr';
 if(action.kind==='obligation')return action.direction==='incoming'?'refund':/^(?:Bill due|Pending payment)$/.test(action.label)?'bill':'';
 if(action.kind==='renewal')return action.financialStatus==='return-window'?'return':'warranty';
 return Object.hasOwn(captureRuleDefaults,action.kind)?action.kind:'';
}
export function configuredRule(settings,key,action={}){
 const built=captureRuleDefaults[key];
 if(!built)return null;
 const excerpt=[action.title,action.evidence,action.merchant].filter(Boolean).join(' ').toLowerCase();
 const custom=(settings.customCaptureRules||[]).find(item=>item.purpose===key&&item.contains&&excerpt.includes(item.contains.toLowerCase()));
 const stored=settings.captureRules?.[key];
 const legacy=key==='notes'?{
  mode:settings.autoNotes&&settings.weekly!==false?'automatic':'review',
  repeat:settings.weekly===false?0:Number(settings.interval||7)
 }:{mode:'review'};
 const rule={...built,...legacy,...stored,...custom,id:custom?.id||key};
 rule.mode=usableMode(rule.mode);
 if(key==='qr'&&rule.mode==='automatic')rule.mode='review';
 return rule;
}
const instantClock=total=>String(Math.floor(total/60)).padStart(2,'0')+':'+String(total%60).padStart(2,'0');

function scheduleFor(action,rule,settings,today){
 if(!rule||rule.mode==='off'){
  const suggested=reminderSuggestion(action,{today,settings});
  return {reminderStart:suggested.reminderStart,reminderTime:suggested.dueTime};
 }
 const reminderTime=rule.time||settings.defaultReminderTime||'';
 if(!action.due)return {
  reminderStart:action.ruleKey==='refund'&&action.repeat>0?addDays(today,action.repeat):'',
  reminderTime,
 };
 const withinWindow=start=>start<today&&action.due>=today?today:start;
 if(rule.hours>0&&action.dueTime){
  const [hour,minute]=action.dueTime.split(':').map(Number);
  const elapsed=hour*60+minute-rule.hours*60;
  const start=addDays(action.due,Math.floor(elapsed/1440));
  const reminderStart=withinWindow(start);
  return {reminderStart,reminderTime:rule.time||(reminderStart!==start?'00:00':instantClock((elapsed%1440+1440)%1440))};
 }
 return {reminderStart:withinWindow(addDays(action.due,-rule.lead)),reminderTime};
}

export function updateReviewedSchedule(original,reviewed,settings={},today=day()){
 const rule=configuredRule(settings,purposeRule(original),original);
 const schedule=scheduleFor(reviewed,rule,settings,today);
 return {...reviewed,...Object.fromEntries(Object.entries(schedule).filter(([key])=>
  reviewed[key]!==undefined&&reviewed[key]===(original[key]||'')))};
}

export function applyCaptureRule(action,settings={},today=day()){
 const key=purposeRule(action);
 const rule=configuredRule(settings,key,action);
 if(!rule)return action;
 const changed={...action,ruleKey:key,ruleId:rule.id,ruleMode:rule.mode,ruleRepeat:rule.repeat};
 if(rule.mode==='off')return {...changed,selected:false};
 if(key==='qr')return changed;
 changed.repeat=/\b(?:every|har)\b|हर/iu.test(action.evidence||'')&&action.repeat>0?action.repeat:rule.repeat;
 if(rule.time)changed.reminderTime=rule.time;
 if(key==='notes'){
  if(changed.repeat){
   changed.due=addDays(today,changed.repeat);
   changed.enabled=true;
  }else{
   changed.enabled=action.enabled&&rule.mode!=='automatic';
   if(!changed.enabled)changed.due='';
  }
  return changed;
 }
 return {...changed,...scheduleFor(changed,rule,settings,today)};
}
export function acceptsAutomaticRule(settings,action){
 const key=purposeRule(action),rule=configuredRule(settings,key,action);
 if(!rule||rule.mode!=='automatic'||key==='qr'||rule.id!==action.ruleId||action.confidence!=='High'||action.missing?.length)return false;
 if(key==='notes')return action.enabled&&Boolean(action.fields?.subject)&&action.repeat>0;
 if(action.kind==='obligation'&&(!action.amount||!action.direction))return false;
 if(key==='refund')return action.repeat>0&&Boolean(action.due||action.reminderStart);
 return Boolean(action.due);
}
export function ruleSuggestions(state){
 const candidates=[...state.tasks,...state.obligations].filter(record=>record.actionMeta?.ruleId&&
  record.ruleRepeat!==record.repeat&&record.repeat>0&&record.actionHistory?.some(entry=>entry.type==='Updated'&&/\brepeat\b/.test(entry.details)));
 const counts=new Map();
 for(const record of candidates){
  const key=record.actionMeta.ruleKey;
  if(record.actionMeta.ruleId!==key)continue;
  const group=counts.get(key)||new Map();
  group.set(record.repeat,(group.get(record.repeat)||0)+1);counts.set(key,group);
 }
 return [...counts].flatMap(([key,intervals])=>{
  const agreed=[...intervals].sort((a,b)=>b[1]-a[1])[0];
  return agreed?.[1]>=3&&configuredRule(state.settings,key)?.repeat!==agreed[0]?
   [{key,repeat:agreed[0],count:agreed[1]}]:[];
 });
}
