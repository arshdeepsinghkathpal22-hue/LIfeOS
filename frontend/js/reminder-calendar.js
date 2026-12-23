// Shared by the browser action engine and the localhost scheduler.
globalThis.LifeGraphReminderCalendar=(()=>{
 const iso=date=>date.toISOString().slice(0,10);
 const addDays=(date,days)=>iso(new Date(Date.parse(date)+Number(days)*86400000));
 const day=()=>{
  const now=new Date();
  return iso(new Date(Date.UTC(now.getFullYear(),now.getMonth(),now.getDate())));
 };
 const isOpenTask=task=>task?.status==='pending'||task?.status==='in-progress';
function blockedBy(state,record){
 return (record.dependsOn||[]).map(id=>state.tasks.find(task=>task.id===id))
  .filter(task=>task?.status!=='completed');
}
const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&iso(new Date(value))===value;
const validTime=value=>/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const reminderAnchor=record=>record.reminderStart||record.due||'';
const reminderClock=record=>record.reminderTime??record.dueTime??'';
function openReminderTarget(group,record){
 return group==='tasks'?isOpenTask(record):group==='payments'?record?.status==='scheduled':group==='obligations'&&record?.status==='pending';
}
function hasReminder(state,group,record){
 return openReminderTarget(group,record)&&validDate(reminderAnchor(record))&&!record.recurrencePaused&&!record.reminderDisabled&&
  (group!=='tasks'||record.enabled&&!blockedBy(state,record).length);
}
function monthly(anchor,offset){
 const [year,month,date]=anchor.split('-').map(Number);
 const next=new Date(Date.UTC(year,month-1+offset,1));
 const last=new Date(Date.UTC(next.getUTCFullYear(),next.getUTCMonth()+1,0)).getUTCDate();
 next.setUTCDate(Math.min(last,date));return iso(next);
}
function reminderSlot(record,today=day()){
 const anchor=reminderAnchor(record);
 if(!validDate(anchor))return '';
 if(anchor>today)return anchor;
 if(record.automation?.recurrence==='monthly'){
  const years=Number(today.slice(0,4))-Number(anchor.slice(0,4));
  let offset=years*12+Number(today.slice(5,7))-Number(anchor.slice(5,7));
  if(monthly(anchor,offset)>today)offset--;
  return monthly(anchor,Math.max(0,offset));
 }
 const interval=Number(record.repeat||0);
 if(interval<1)return anchor;
 const days=Math.round((Date.parse(today)-Date.parse(anchor))/86400000);
 return addDays(anchor,Math.floor(days/interval)*interval);
}
function dueSlot(record,today){
 const slot=reminderSlot(record,today);
 return record.snoozedUntil&&slot&&record.snoozedUntil>slot?record.snoozedUntil:slot;
}
function nextReminder(record,today=day()){
 const anchor=reminderAnchor(record);
 const slot=dueSlot(record,today);
 if(!slot||slot>today)return slot;
 const notified=record.reminderCursor||record.lastNotified;
 const handled=[notified,record.dismissedReminderSlot].filter(Boolean).sort().at(-1);
 if(!handled||handled<slot)return slot;
 const after=addDays(handled,1);
 if(record.automation?.recurrence==='monthly'||record.repeat>0){
  const regular=reminderSlot(record,after);
  if(regular>=after)return regular;
  if(record.automation?.recurrence==='monthly'){
   const offset=(Number(regular.slice(0,4))-Number(anchor.slice(0,4)))*12+Number(regular.slice(5,7))-Number(anchor.slice(5,7))+1;
   return monthly(anchor,offset);
  }
  return addDays(regular,record.repeat);
 }
 return '';
}
function reminderEntries(state,today=day(),time='23:59',{unseen=false}={}){
 const entries=[];
 for(const group of ['tasks','payments','obligations'])for(const record of state[group]){
  if(!hasReminder(state,group,record))continue;
  const slot=dueSlot(record,today);
  if(slot>today||slot===today&&reminderClock(record)>time)continue;
  if(record.dismissedReminderSlot===slot)continue;
  if(unseen&&(record.reminderCursor||record.lastNotified||'')>=slot)continue;
  entries.push({group,record,slot});
 }
 return entries;
}

function scheduleSignature(record,defaults){
 return JSON.stringify([reminderAnchor(record),reminderClock(record),record.repeat||0,
  record.automation?.recurrence||'',record.deadlineOffsets??defaults,record.due||'']);
}

function plannedSlots(group,record,defaults){
 const offsets=record.deadlineOffsets??defaults;
 return group==='payments'||!validDate(record.due)?[]:
  offsets.map(offset=>addDays(record.due,offset)).filter(validDate);
}

function candidates(state,today,time){
 const result=[];
 const defaults=state.settings?.deadlineOffsets||[];
 for(const group of ['tasks','payments','obligations'])for(const record of state[group]||[]){
  if(typeof record.id!=='string'||!hasReminder(state,group,record))continue;
  const clock=validTime(reminderClock(record))?reminderClock(record):'00:00';
  const lastDay=clock>time?addDays(today,-1):today;
  const snooze=record.snoozedUntil;
  if(validDate(snooze)&&snooze>lastDay)continue;
  const regular=reminderSlot(record,lastDay);
  const stages=plannedSlots(group,record,defaults).filter(date=>date<=lastDay);
  const stage=stages.sort().at(-1);
  const slot=[regular<=lastDay?regular:'',stage,validDate(snooze)?snooze:''].filter(Boolean).sort().at(-1);
  if(!slot||slot===record.dismissedReminderSlot||(record.reminderCursor||record.lastNotified||'')>=slot)continue;
  result.push({group, id:record.id, title:record.title,source:record.source,slot,time:clock,
   reason:snooze===slot?'snoozed':stage===slot&&regular!==slot?'deadline':'reminder',
   schedule:scheduleSignature(record,defaults)});
 }
 return result;
}

function upcoming(state,today,time,handled=[]){
 const latest=new Map(handled.map(item=>[JSON.stringify([item.group,item.id,item.schedule]),item.slot]));
 const defaults=state.settings?.deadlineOffsets||[];
 const result=[];
 for(const group of ['tasks','payments','obligations'])for(const record of state[group]||[]){
  if(!hasReminder(state,group,record))continue;
  const clock=validTime(reminderClock(record))?reminderClock(record):'00:00';
  const cursor=latest.get(JSON.stringify([group,record.id,scheduleSignature(record,defaults)]));
  const prior=[cursor,record.reminderCursor||record.lastNotified,record.dismissedReminderSlot].filter(Boolean).sort().at(-1)||'';
  const next=nextReminder({...record,reminderCursor:prior},today);
  const snoozed=validDate(record.snoozedUntil)&&record.snoozedUntil>prior&&(record.snoozedUntil>today||record.snoozedUntil===today&&clock>time);
  const stages=plannedSlots(group,record,defaults).filter(slot=>slot>prior&&(!snoozed||slot>=record.snoozedUntil));
  const slot=[next,...stages,snoozed?record.snoozedUntil:''].filter(date=>date&&(date>today||date===today&&clock>time)).sort().at(0);
  if(slot)result.push({group,id:record.id,slot,time:clock,state:snoozed?'snoozed':'scheduled'});
 }
 return result;
}

function describe(state){
 const defaults=state.settings?.deadlineOffsets||[];
 return ['tasks','payments','obligations'].flatMap(group=>(state[group]||[]).map(record=>({
  group,id:record.id,status:record.status,active:hasReminder(state,group,record),schedule:scheduleSignature(record,defaults),
  snoozed:record.snoozedUntil||'',title:record.title||'',source:record.source||''
 })));
}

return Object.freeze({blockedBy,validDate,validTime,reminderAnchor,reminderClock,openReminderTarget,hasReminder,reminderSlot,dueSlot,nextReminder,reminderEntries,candidates,upcoming,describe});
})();
