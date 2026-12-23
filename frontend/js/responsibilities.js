import {day,isOpenTask} from './domain.js';
import {actionPriority,blockedBy,hasReminder,nextReminder,reminderEntries} from './action-engine.js';
import {reconciliationSuggestions} from './context-engine.js';

const labels={notes:'Incomplete notes',assignment:'Assignments',exam:'Exams',revision:'Revision',renewal:'Renewals and returns',commitment:'Promises',borrowed:'Borrowed belongings',pickup:'Repair collection',appointment:'Appointments',departure:'Departures',task:'General tasks'};

export function responsibilityRows(state,graph,today=day()){
 return ['tasks','obligations','payments'].flatMap(group=>state[group].map(record=>{
  const id=group+'/'+record.id;
  const contacts=(graph.links.get(id)||[]).filter(link=>link.node.group==='contacts').map(link=>link.node.record.id);
  const open=group==='tasks'?isOpenTask(record):group==='obligations'?record.status==='pending':['scheduled','unverified'].includes(record.status);
  const eligible=group==='payments'?record.status==='scheduled':open;
  const disabled=record.reminderDisabled||group==='tasks'&&!record.enabled;
  const category=group==='tasks'?labels[record.kind]||labels.task:group==='payments'?'Payment drafts':record.direction==='incoming'?'Pending refunds and recoveries':'Unpaid bills';
  return {id,group,record,open,eligible,category,contacts:[...new Set([record.personId,...contacts].filter(Boolean))],
   priority:actionPriority(record,group,today),overdue:open&&Boolean(record.due&&record.due<today),
   paused:eligible&&Boolean(record.recurrencePaused||disabled),
   blocked:group==='tasks'&&blockedBy(state,record).length>0,
   recurring:record.repeat>0||record.automation?.recurrence==='monthly'};
 }));
}
export function filterResponsibilities(rows,{category='',priority='',status='open',person='',from='',to='',query='',academic=false}={}){
 const term=query.trim().toLowerCase();
 return rows.filter(row=>{
  const r=row.record;
  const statusMatches=status===''||status==='all'||(status==='open'?row.open:status==='overdue'?row.overdue:status==='paused'?row.paused:status==='completed'?['completed','resolved'].includes(r.status):r.status===status);
  const course=academic||category==='__academic';
  return statusMatches&&(course?row.group==='tasks'&&['notes','assignment','exam'].includes(r.kind):!category||row.category===category)&&(!priority||row.priority===priority)&&
   (!person||row.contacts.includes(person))&&(!from||r.due&&r.due>=from)&&(!to||r.due&&r.due<=to)&&
   (!term||[r.title,r.item,r.promisePerson,r.subject].some(value=>String(value||'').toLowerCase().includes(term)));
 });
}
export function notificationData(state,rows,today,time){
 const dueSlots=new Map(reminderEntries(state,today,time).map(({group,record,slot})=>[group+'/'+record.id,slot]));
 const active=rows.filter(row=>hasReminder(state,row.group,row.record));
 const reminderDates=new Map(active.map(row=>[row.id,dueSlots.get(row.id)||nextReminder(row.record,today)]));
 const open=rows.filter(row=>row.open).map(row=>({...row,date:reminderDates.get(row.id)||'',dismissible:dueSlots.has(row.id)}));
 const todayRows=open.filter(row=>row.date===today||row.record.due===today);
 const overdue=open.filter(row=>row.overdue||row.date&&row.date<today);
 const upcoming=open.filter(row=>row.date>today||!row.date&&row.record.due>today)
  .sort((a,b)=>(a.date||a.record.due).localeCompare(b.date||b.record.due));
 const history=rows.flatMap(row=>(row.record.actionHistory||[]).filter(entry=>['Reminder shown','Reminder dismissed','Snoozed','Reminder disabled','Reminder paused','Reminder resumed','Reminder rescheduled'].includes(entry.type)).map(entry=>({...entry,row})))
  .sort((a,b)=>b.at.localeCompare(a.at));
 return {today:todayRows,upcoming,overdue,recurring:open.filter(row=>row.recurring),awaiting:open,
  completed:rows.filter(row=>['completed','resolved'].includes(row.record.status)),history};
}
const key=value=>String(value??'').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ')||'';
const stop=new Set(['completed','complete','returned','received','collected','submitted','task','please','already','confirmation','notes','payment','status','ready','pickup','assignment','review','done']);
export function completionCandidates(state,capture,graph){
 const financial=reconciliationSuggestions(state,capture,graph).map(match=>({...match,group:'obligations'}));
 const text=key(capture.text);
 if(!/\b(?:completed|returned|collected|picked up|submitted|handed back)\b/.test(text)||/\b(?:not|never|pending|to be|will be|should be)\s+(?:been\s+)?(?:completed|returned|collected|picked up|submitted|handed back)\b/.test(text))return financial;
 const suggestions=state.tasks.filter(task=>isOpenTask(task)&&(!capture.id||task.source!==capture.id&&task.completionSource!==capture.id)).flatMap(task=>{
  const title=key(task.title);
  const phrase=title.length>=12&&(' '+text+' ').includes(' '+title+' ');
  const shared=[...new Set(title.split(' ').filter(word=>word.length>=4&&!stop.has(word)&&(' '+text+' ').includes(' '+word+' ')))];
  const linked=(graph.links.get('tasks/'+task.id)||[]).some(link=>link.node.id==='captures/'+capture.id);
  const expected={borrowed:/\b(?:returned|handed back)\b/,pickup:/\b(?:collected|picked up)\b/,assignment:/\bsubmitted\b/}[task.kind];
  if(expected&&!expected.test(text)||!phrase&&shared.length<2&&!(linked&&shared.length))return [];
  return [{group:'tasks',id:task.id,name:task.title,evidence:phrase?'Full responsibility title appears in completion evidence':'Completion wording and matching terms: '+shared.join(', ')}];
 });
 return [...financial,...suggestions].slice(0,10);
}
