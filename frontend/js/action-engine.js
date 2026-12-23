import {reminderSuggestion} from './unfinished-recognition.js';
import {actionSourceDigest} from './reminder-sources.js';
import {moneyMatches} from './financial-recognition.js';
import {acceptsAutomaticRule} from './capture-rules.js';
import {addDays,applyAction,day,validVpa,isOpenTask} from './domain.js';
import './reminder-calendar.js';

const calendar=globalThis.LifeGraphReminderCalendar;
const {blockedBy,validDate,validTime,reminderAnchor,reminderClock,openReminderTarget,hasReminder,dueSlot}=calendar;
export {blockedBy,reminderAnchor,reminderClock,openReminderTarget,hasReminder};
export const reminderSlot=(record,today=day())=>calendar.reminderSlot(record,today);
export const nextReminder=(record,today=day())=>calendar.nextReminder(record,today);
export const reminderEntries=(state,today=day(),time='23:59',options)=>calendar.reminderEntries(state,today,time,options);

export const actionGroups=['tasks','obligations','payments','events','transactions'];
const changedFields=['completedAt','title','due','dueTime','date','repeat','enabled','status','priority','dependsOn','automation','amount','eventId','subject','category','direction','payee','vpa','recurrencePaused','reminderDisabled','reminderStart','reminderTime','snoozedUntil','deadlineOffsets','personId'];
const historyLimit=24;

export function appendHistory(record,type,at=new Date().toISOString(),details=''){
 const history=record.actionHistory??=[];
 history.push({type,at,details});
 if(history.length>historyLimit)history.splice(0,history.length-historyLimit);
}
export function auditActions(previous,draft,at=new Date().toISOString()){
 for(const group of actionGroups){
  const old=new Map(previous[group].map(record=>[record.id,record]));
  for(const record of draft[group]){
   const prior=old.get(record.id);
   if(!prior){appendHistory(record,'Created',at,record.actionMeta?.reason||'Created in '+group);continue}
   const fields=changedFields.filter(key=>JSON.stringify(prior[key])!==JSON.stringify(record[key]));
   if(fields.length)appendHistory(record,'Updated',at,fields.map(key=>key==='status'?'status: '+record.status:key).join(', '));
  }
 }
}

export function actionPriority(record,group,today=day()){
 if(['urgent','high','normal','low'].includes(record.priority))return record.priority;
 if(!record.due)return 'normal';
 if(record.due<today)return 'urgent';
 if(record.due===today||record.kind==='exam'&&record.due<=addDays(today,3)||group==='payments'&&record.due<=addDays(today,2))return 'high';
 return 'normal';
}
export function assertDependencies(state,taskId,ids){
 const map=new Map(state.tasks.map(task=>[task.id,task]));
 const visited=new Set(),queue=[...ids];
 while(queue.length){
  const id=queue.pop();
  if(id===taskId)throw Error('That prerequisite would create a cycle.');
  if(!map.has(id))throw Error('A prerequisite is no longer available.');
  if(visited.has(id))continue;
  visited.add(id);queue.push(...(map.get(id).dependsOn||[]));
 }
}

function actionGroup(action){
 return ({event:'events',payment:'payments',obligation:'obligations',expense:'transactions'})[action.kind]||'tasks';
}
export function planActions(actions,{settings={},today=day()}={}){
 return actions.flatMap(original=>{
  const time=original.fields?.time?.value?.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  let dueTime='';
  if(time&&original.due&&(!time[3]||Number(time[1])>=1&&Number(time[1])<=12)){
   const hours=time[3]?Number(time[1])%12+(time[3].toLowerCase()==='pm'?12:0):Number(time[1]);
   dueTime=String(hours).padStart(2,'0')+':'+(time[2]||'00');
  }
  const action={...original,dueTime};
  const timed=['appointment','departure'].includes(action.kind);
  const applySchedule=item=>{
   const schedule=reminderSuggestion(item,{today,settings});
   const clarifyTime=item.missing?.some(message=>/local time zone|appointment or departure time/.test(message));
   return {...item,reminderStart:clarifyTime?'':schedule.reminderStart,reminderTime:clarifyTime?'':schedule.dueTime,dueTime:clarifyTime?'':item.dueTime};
  };
  if(action.kind==='event'&&action.departure){
   return [action,applySchedule({...action,kind:'departure',label:'Departure reminder',title:'Depart: '+action.title.slice(0,150),
    selected:Boolean(action.due&&!action.missing?.length)})];
  }
  if(timed)return [applySchedule(action)];
  if(action.kind==='exam'&&action.due&&!action.missing?.length)return [action,{
   ...action,kind:'event',type:'Academic',label:'Examination event',title:'Exam: '+action.title,selected:true
  }];
  if(action.kind==='expense'&&action.label==='Product invoice'&&action.fields?.product?.value)return [action,{
   ...action,kind:'event',type:'Purchase',label:'Purchase history',title:'Purchase: '+action.fields.product.value,selected:false
  }];
  return [action];
 });
}

export function executeRecognized(state,action,{source,eventId='',authorization}={}){
 const financial=['payments','obligations','transactions'].includes(actionGroup(action));
 const automatic=authorization==='auto-rule'&&acceptsAutomaticRule(state.settings,action);
 if(authorization!=='review'&&!automatic&&(authorization!=='auto-notes'||action.kind!=='notes'||action.confidence!=='High'||!state.settings.autoNotes||!action.enabled||!action.fields?.subject||action.missing?.length))throw Error('Review this action before applying it.');
 if(financial&&authorization!=='review'&&!(automatic&&action.kind==='obligation'))throw Error('Financial transactions require review.');
 if(action.kind==='payment'){
  if(!validVpa(action.vpa)||!action.payee?.trim())throw Error('Verify the payment recipient before saving the draft.');
  if(!validDate(action.due)||!validTime(action.dueTime))throw Error('Choose a payment date and local time.');
 }
 const group=actionGroup(action);
 const reference=action.reference||action.fields?.reference?.value||'';
 if(['departure','appointment'].includes(action.kind)&&!validDate(action.due))throw Error('Confirm the date before creating ?'+action.title+'?.');
 if(action.missing?.some(message=>/local time zone|appointment or departure time/.test(message))&&!validTime(action.dueTime))throw Error('Confirm the local time for ?'+action.title+'?.');
 const normalized=action.title.trim().toLowerCase().replace(/\s+/g,' ');
 const evidenceKey=value=>String(value||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 const evidence=evidenceKey(action.evidence);
 const digest=action.sourceDigest;
 const sourcePages=new Map(state.captures.map(capture=>[capture.id,capture.pages?.length?capture.pages:[{digest:capture.pdf?.digest}]]));
 const sameEvidence=record=>Boolean(evidence&&record.actionMeta?.reason&&evidenceKey(record.actionMeta.reason)===evidence);
 const sameDocument=record=>(
  source&&record.source===source||
  digest&&(record.actionMeta?.sourceDigest||actionSourceDigest(sourcePages.get(record.source)||[],record.actionMeta?.page))===digest
 );
 const trackedMoney=['obligation','payment','renewal'].includes(action.kind);
 const matches=trackedMoney?moneyMatches(state,{...action,source}):[];
 const duplicate=matches.find(match=>match.definite)?.record||state[group].find(record=>
  (sameEvidence(record)&&sameDocument(record)&&(group!=='tasks'||record.kind===action.kind)&&
   (!financial||(record.repayments?.[0]?.previous??record.amount)===action.amount&&(group!=='obligations'||record.direction===action.direction))&&
   (group!=='payments'||record.due===action.due&&(record.dueTime||'')===action.dueTime))||
  (!trackedMoney&&financial&&reference&&record.actionMeta?.reference===reference&&record.amount===action.amount)||
  (record.title.trim().toLowerCase().replace(/\s+/g,' ')===normalized&&(
   !trackedMoney&&source&&record.source===source&&(group!=='tasks'||(record.due||'')===(action.due||'')&&(record.dueTime||'')===(action.dueTime||''))||
   group==='tasks'&&record.kind===action.kind&&(record.due||'')===(action.due||'')&&
   (record.dueTime||'')===(action.dueTime||'')&&(record.personId||'')===(action.personId||'')&&!trackedMoney
  )));
 if(duplicate)return {record:duplicate,created:false};
 if(matches.length&&!action.confirmSeparate)throw Error('Possible duplicate of “'+matches[0].record.title+'”. Confirm if this is a separate action.');
 if(action.needsDeadline&&!validDate(action.due))throw Error('Confirm the deadline for “'+action.title+'” before scheduling.');
 if(action.needsDirection&&!['incoming','outgoing'].includes(action.direction))throw Error('Confirm who owes the money.');
 const id=applyAction(state,action,source,eventId);
 const record=state[group].find(item=>item.id===id);
 if(action.personId&&state.contacts.some(person=>person.id===action.personId))record.personId=action.personId;
 if(group==='tasks'){
  if(action.fields?.item?.value)record.item=action.fields.item.value;
  if(action.fields?.person?.value)record.promisePerson=action.fields.person.value;
 }
 if(action.reminderStart&&validDate(action.reminderStart))record.reminderStart=action.reminderStart;
 if(action.reminderTime&&validTime(action.reminderTime))record.reminderTime=action.reminderTime;
 if(action.dueTime&&validTime(action.dueTime))record.dueTime=action.dueTime;
 if(action.reminderDisabled)record.reminderDisabled=true;
 if(trackedMoney){
  if(reference)record.reference=reference;
  if(action.merchant)record.merchant=action.merchant;
  if(action.financialStatus)record.financialStatus=action.financialStatus;
  if(action.kind==='renewal'&&Number.isSafeInteger(action.amount)&&action.amount>0)record.expectedAmount=action.amount;
 }
 record.actionMeta={authorization,reason:action.evidence?.slice(0,350)||action.label,confidence:action.confidence,
  description:action.description?.slice(0,350),page:action.page,pdfPage:action.pdfPage,sourceDigest:digest,reference:reference||undefined,
  ruleId:action.ruleId,ruleKey:action.ruleKey};
 if(action.ruleId)record.ruleRepeat=action.ruleRepeat;
 return {record,created:true};
}

function resetSchedule(record){
 for(const key of ['lastNotified','reminderCursor','dismissedReminderSlot','snoozedUntil'])delete record[key];
}
export function transitionTask(state,task,command,today=day()){
 if(!task)throw Error('The responsibility is unavailable.');
 if(command==='complete'||command==='cancel'){
  const status=command==='complete'?'completed':'cancelled';
  if(task.status===status)return;
  if(!isOpenTask(task))throw Error('Reopen this responsibility before changing its status.');
  if(command==='complete'&&blockedBy(state,task).length)throw Error('Complete the prerequisites first.');
  task.enabledBeforeCompletion=Boolean(task.enabled);
  task.status=status;task.enabled=false;
  task[command==='complete'?'completedAt':'cancelledAt']=new Date().toISOString();
 }else if(command==='reopen'&&['completed','cancelled'].includes(task.status)){
  task.status='pending';task.enabled=task.enabledBeforeCompletion??true;
 }else if(command==='start'&&task.status==='pending'){
  if(blockedBy(state,task).length)throw Error('Complete the prerequisites first.');
  task.status='in-progress';
 }else if(command==='toggle'&&isOpenTask(task)){
  task.enabled=!task.enabled;
  if(task.enabled){task.reminderDisabled=false;task.recurrencePaused=false}
 }else if(command==='snooze'&&isOpenTask(task)){
  const next=snoozeBase(state,'tasks',task,today);
  changeReminder(state,'tasks',task,'snooze',{date:addDays(next>today?next:today,state.settings?.defaultSnoozeDays||1),today});
 }else throw Error('This action is unavailable in its current state.');
}

export function snoozeBase(state,group,record,today=day(),time='23:59'){
 if(!hasReminder(state,group,record))return '';
 const slot=dueSlot(record,today);
 if(slot<=today&&!(slot===today&&reminderClock(record)>time)&&record.dismissedReminderSlot!==slot)return slot;
 return nextReminder(record,today);
}
export function changeReminder(state,group,record,command,{date='',today=day(),time='23:59',slot=''}={}){
 if(!openReminderTarget(group,record))throw Error('Choose an open responsibility or scheduled draft.');
 if(command==='pause')record.recurrencePaused=true;
 else if(command==='disable'){
  record.reminderDisabled=true;
  if(group==='tasks')record.enabled=false;
 }else if(command==='resume'){
  record.recurrencePaused=false;record.reminderDisabled=false;
  if(group==='tasks')record.enabled=true;
 }else if(command==='snooze'){
  const next=validDate(slot)&&slot<=today?slot:snoozeBase(state,group,record,today,time);
  if(!next||!validDate(date)||date<=today||date<=next)throw Error('Choose a date after the next active reminder.');
  record.snoozedUntil=date;
 }else if(command==='dismiss'){
  const entry=reminderEntries(state,today,time).find(item=>item.record===record&&item.group===group);
  if(!entry)return;
  record.dismissedReminderSlot=entry.slot;
  date=entry.slot;
 }else throw Error('Unknown reminder control.');
 appendHistory(record,({pause:'Reminder paused',disable:'Reminder disabled',resume:'Reminder resumed',snooze:'Snoozed',dismiss:'Reminder dismissed'})[command],undefined,date);
}
export function setAutomation(state,group,id,{recurrence,repeat,due,dueTime,priority,dependsOn=[],reminderOnly=false}){
 const record=state[group]?.find(item=>item.id===id);
 if(!record||!['tasks','obligations','payments'].includes(group))throw Error('Choose an available saved action.');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(due)||day(new Date(due+'T12:00:00'))!==due)throw Error('Enter a valid trigger date.');
 if(dueTime&&!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(dueTime))throw Error('Enter a valid trigger time.');
 if(!['once','daily','weekly','monthly','custom'].includes(recurrence)||!['auto','low','normal','high','urgent'].includes(priority))throw Error('Invalid automation settings.');
 if(group==='payments'&&recurrence!=='once')throw Error('Payment drafts support one-time review reminders.');
 const interval=({once:0,daily:1,weekly:7,monthly:0})[recurrence]??Number(repeat);
 if(!Number.isInteger(interval)||interval<0||interval>365||recurrence==='custom'&&!interval)throw Error('Choose a custom interval of 1 to 365 days.');
 if(group==='tasks')assertDependencies(state,id,dependsOn);
 if(reminderAnchor(record)!==due||reminderClock(record)!==dueTime||record.repeat!==interval||record.automation?.recurrence!==recurrence)resetSchedule(record);
 if(reminderOnly){
  record.reminderStart=due;record.reminderTime=dueTime;appendHistory(record,'Reminder rescheduled',undefined,due+(dueTime?' '+dueTime:''));
 }else{
  record.due=due;record.dueTime=dueTime;delete record.reminderStart;delete record.reminderTime;
 }
 Object.assign(record,{priority,repeat:interval,dependsOn:group==='tasks'?dependsOn:[],
  automation:{trigger:'date',recurrence,action:'remind',condition:'open',completion:group==='tasks'?'completed':'manually resolved'}});
 return record;
}

export function contextualMatches(state,query,groups=['tasks','obligations','payments']){
 const tokens=query.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
 const meaningful=tokens.filter(token=>token.length>3&&!['remind','remaining','pending','complete','collect','please','about','every','days','share'].includes(token));
 if(!meaningful.length)return [];
 return groups.flatMap(group=>state[group].filter(record=>openReminderTarget(group,record)).map(record=>{
  const event=state.events.find(item=>item.id===record.eventId);
  const source=state.captures.find(item=>item.id===record.source);
  const text=[record.title,record.payee,record.subject,event?.title,source?.name].join(' ').toLowerCase();
  const score=meaningful.filter(token=>text.includes(token)).length;
  return {group,record,score};
 })).filter(match=>match.score>=Math.min(2,meaningful.length)).sort((a,b)=>b.score-a.score).slice(0,6);
}
