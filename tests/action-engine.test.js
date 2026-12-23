import test from 'node:test';
import assert from 'node:assert/strict';
import {clean,applyAction} from '../frontend/js/domain.js';
import {recognize,recognizeDocumentPages} from '../frontend/js/recognition.js';
import {actionPriority,assertDependencies,auditActions,contextualMatches,executeRecognized,nextReminder,planActions,reminderEntries,setAutomation,transitionTask} from '../frontend/js/action-engine.js';
import {advanceLegacyCursor} from './legacy-reminder-fixture.js';

const today='2026-12-21';
const auth={source:'capture',authorization:'review'};

test('recognized actions remain independent and authorization prevents financial automation',()=>{
 const state=clean();
 const proposals=planActions(recognize('Lecture BFS\nAssignment due tomorrow\nExam 25/12/2026',{base:today}).actions);
 assert.deepEqual(proposals.map(x=>x.kind),['notes','assignment','exam','event']);
 for(const proposal of proposals)assert.ok(executeRecognized(state,proposal,auth).created);
 transitionTask(state,state.tasks.find(t=>t.kind==='notes'),'complete',today);
 assert.equal(state.tasks.filter(t=>t.status==='pending').length,2);
 assert.equal(state.events.length,1);
 assert.equal(executeRecognized(state,proposals[0],auth).created,false);
 const [proposal]=recognize('upi://pay?pa=demo%40bank&am=500',{base:today}).actions;
 const payment={...proposal,due:today,dueTime:'09:30'};
 assert.throws(()=>executeRecognized(state,payment,{...auth,authorization:'auto-notes'}),/Review/);
 assert.throws(()=>executeRecognized(state,{...payment,amount:null},auth),/amount/);
 assert.equal(state.payments.length,0);
 const draft=executeRecognized(state,payment,auth).record;
 assert.equal(draft.status,'scheduled');
 assert.equal(state.transactions.length,0);
});

test('a QR draft requires a local time and its reminder fires once after that time',()=>{
 const state=clean();
 const [scan]=recognize('upi://pay?pa=synthetic%40bank&pn=Sample&am=42.50&cu=INR&tr=QR-12345',{base:today}).actions;
 assert.throws(()=>executeRecognized(state,{...scan,due:today},auth),/local time/);
 const request={...scan,due:today,dueTime:'16:25'};
 const saved=executeRecognized(state,request,auth).record;
 assert.equal(saved.source,'capture');
 assert.equal(saved.status,'scheduled');
 assert.equal(executeRecognized(state,request,auth).created,false);
 assert.throws(()=>executeRecognized(state,{...request,dueTime:'17:30'},auth),/Possible duplicate/);
 executeRecognized(state,{...request,reference:'different-qr',dueTime:'17:30',confirmSeparate:true,reminderDisabled:true},auth);
 assert.equal(advanceLegacyCursor(state,today,'16:24').length,0);
 assert.deepEqual(advanceLegacyCursor(state,today,'16:25').map(entry=>entry.record.id),[saved.id]);
 const restarted=JSON.parse(JSON.stringify(state));
 assert.equal(advanceLegacyCursor(restarted,today,'18:00').length,0);
 assert.equal(restarted.transactions.length,0);
 assert.equal(restarted.payments.find(record=>record.id===saved.id).status,'scheduled');
});

test('financial matches require a separate-action decision for weaker matches',()=>{
 const state=clean();
 const [bill]=recognize('Water bill\nBiller: Sample Water\nBill no: WB-020\nAmount due: 1000\nDue date: 2026-12-27',{base:today}).actions;
 const saved=executeRecognized(state,bill,auth).record;
 assert.equal(saved.reminderStart,'2026-12-26');
 assert.equal(saved.merchant,'Sample Water');
 assert.equal(saved.reference,'WB-020');
 assert.equal(executeRecognized(state,{...bill,title:'Alternate scan',reference:'WB020'},{...auth,source:'scan-2'}).record.id,saved.id);
 const uncertain={...bill,reference:'unmatched',fields:{...bill.fields,reference:undefined}};
 assert.throws(()=>executeRecognized(state,uncertain,{...auth,source:'scan-3'}),/Possible duplicate/);
 assert.equal(state.obligations.length,1);
 assert.equal(executeRecognized(state,{...uncertain,confirmSeparate:true},{...auth,source:'scan-3'}).created,true);
 const [undated]=recognize('Electricity bill\nAmount due: INR 610\nIssue date: 2026-12-20',{base:today}).actions;
 assert.throws(()=>executeRecognized(state,undated,auth),/Confirm the deadline/);
});

test('dependencies guard completion and graph status survives reopening',()=>{
 const state=clean();
 const parent=applyAction(state,{title:'Confirm dates',kind:'task',due:today});
 const child=applyAction(state,{title:'Book transport',kind:'task',due:today});
 const config={recurrence:'weekly',due:today,dueTime:'10:00',priority:'high',dependsOn:[parent]};
 setAutomation(state,'tasks',child,config);
 assert.throws(()=>assertDependencies(state,parent,[child]),/cycle/);
 const dependent=state.tasks.find(t=>t.id===child),prerequisite=state.tasks.find(t=>t.id===parent);
 assert.throws(()=>transitionTask(state,dependent,'complete',today),/prerequisites/);
 assert.ok(!reminderEntries(state,today,'12:00').some(x=>x.record.id===child));
 transitionTask(state,prerequisite,'complete',today);
 assert.ok(!reminderEntries(state,today,'09:59').some(x=>x.record.id===child));
 assert.ok(reminderEntries(state,today,'10:00').some(x=>x.record.id===child));
 transitionTask(state,dependent,'complete',today);
 transitionTask(state,dependent,'reopen',today);
 assert.equal(dependent.enabled,true);
 assert.equal(dependent.priority,'high');
 assert.equal(actionPriority({due:'2026-12-20'},'tasks',today),'urgent');
 assert.equal(actionPriority({},'tasks',today),'normal');
});

test('photo, screenshot, and PDF text for the same bill reuse a single responsibility',()=>{
 const state=clean();
 const details='Biller: Sample Electric\nBill number: ELEC-73621\nAmount due: INR 820\nDue date: 2026-12-27';
 const photograph=recognize('Electricity bill\n'+details,{base:today});
 const screenshot=recognize('Electricity bill\nCustomer portal\n'+details,{base:today});
 const [pdf]=recognizeDocumentPages([{page:1,text:'Electricity bill\n'+details}],{base:today});
 const actions=[photograph,screenshot,pdf].map(report=>
  report.actions.find(action=>action.kind==='obligation'&&action.reference==='ELEC-73621')
 );
 for(const [index,action] of actions.entries()){
  assert.equal(action.amount,82000);
  assert.equal(action.due,'2026-12-27');
  const result=executeRecognized(state,action,{...auth,source:'bill-source-'+index});
  assert.equal(result.created,index===0);
  assert.equal(result.record.id,state.obligations[0].id);
 }
 assert.equal(state.obligations.length,1);
});

test('a missed recurring interval is coalesced and persisted across restarts',()=>{
 const state=clean();
 const id=applyAction(state,{title:'Monthly check',kind:'task',due:'2026-01-31'});
 const action=setAutomation(state,'tasks',id,{recurrence:'monthly',due:'2026-01-31',dueTime:'10:00',priority:'auto'});
 assert.equal(advanceLegacyCursor(state,'2026-03-02','12:00','2026-03-02T12:00:00Z').length,1);
 assert.equal(action.reminderCursor,'2026-02-28');
 assert.equal(nextReminder(action,'2026-03-02'),'2026-03-31');
 const restored=JSON.parse(JSON.stringify(state));
 assert.equal(advanceLegacyCursor(restored,'2026-03-02','12:01','2026-03-02T12:01:00Z').length,0);
 assert.equal(advanceLegacyCursor(restored,'2026-03-31','09:00','2026-03-31T09:00:00Z').length,0);
 assert.equal(advanceLegacyCursor(restored,'2026-03-31','10:00','2026-03-31T10:00:00Z').length,1);
 transitionTask(restored,restored.tasks[0],'toggle','2026-03-31');
 assert.equal(advanceLegacyCursor(restored,'2026-04-30','10:00','2026-04-30T10:00:00Z').length,0);
});

test('financial duplicates and contextual candidates use saved evidence',()=>{
 const state=clean();
 state.events.push({id:'trip',title:'Dehradun getaway'});
 const action={kind:'obligation',title:'Electricity bill',amount:50000,direction:'outgoing',due:today,fields:{reference:{value:'DEMO-123'}}};
 const original=executeRecognized(state,action,{...auth,eventId:'trip'}).record;
 assert.equal(executeRecognized(state,{...action,title:'Power bill'},{...auth,source:'second capture'}).created,false);
 assert.deepEqual(contextualMatches(state,'Pay my remaining Dehradun electricity bill',['obligations']).map(x=>x.record.id),[original.id]);
 const changed=structuredClone(state);
 changed.obligations[0].status='resolved';
 auditActions(state,changed,'2026-12-21T09:00:00Z');
 assert.match(changed.obligations[0].actionHistory.at(-1).details,/resolved/);
 assert.equal(advanceLegacyCursor(changed,today,'12:00','2026-12-21T12:00:00Z').length,0);
});

test('departure and appointment times are separate from their reminder times',()=>{
 const today='2026-12-21';
 const text='Railway ticket\nPassenger: Demo\nBooked on 2026-12-01\nDeparture date: 2026-12-25\nDeparture time: 00:30\nPNR: DEMO1234\nDentist appointment\nAppointment date: 2026-12-27\nAppointment time: 10 AM';
 const actions=planActions(recognize(text,{base:today}).actions,{today});
 const departure=actions.find(action=>action.kind==='departure');
 const appointment=actions.find(action=>action.kind==='appointment');
 assert.deepEqual([departure.due,departure.dueTime,departure.reminderStart,departure.reminderTime],['2026-12-25','00:30','2026-12-24','23:30']);
 assert.deepEqual([appointment.due,appointment.dueTime,appointment.reminderStart,appointment.reminderTime],['2026-12-27','10:00','2026-12-27','09:00']);
 assert.equal(actions.filter(action=>action.kind==='departure').length,1);
 const state=clean();
 executeRecognized(state,departure,{authorization:'review',source:'ticket'});
 assert.equal(advanceLegacyCursor(state,'2026-12-24','23:29').length,0);
 assert.equal(advanceLegacyCursor(state,'2026-12-24','23:30').length,1);
 assert.equal(state.tasks[0].status,'pending');
});
test('booking dates, yearless dates and ambiguous clocks require review before scheduling',()=>{
 const today='2026-12-21';
 for(const input of ['Flight ticket issued on 2026-12-21','Appointment 25 December','Appointment booked on 2026-12-21']){
  const action=planActions(recognize(input,{base:today}).actions,{today}).find(a=>['departure','appointment'].includes(a.kind));
  assert.equal(action.selected,false,input);
  assert.equal(action.due,'',input);
  assert.throws(()=>executeRecognized(clean(),action,{authorization:'review'}),/Confirm the date/,input);
 }
 for(const input of ['Appointment 2026-12-25 10:30 UTC','Appointment 2026-12-25\nAppointment time: 25:00']){
  const [action]=planActions(recognize(input,{base:today}).actions,{today});
  assert.equal(action.selected,false,input);
  assert.equal(action.reminderStart,'',input);
  assert.throws(()=>executeRecognized(clean(),action,{authorization:'review'}),/local time/,input);
 }
});
test('a repeated source page keeps its existing action without blocking another date or responsibility',()=>{
 const state=clean();
 const sourceDigest='test-page-digest';
 const first={kind:'appointment',title:'Dentist',evidence:'Dentist appointment tomorrow at 10:00',due:'2026-12-22',dueTime:'10:00',sourceDigest};
 executeRecognized(state,first,{authorization:'review',source:'first'});
 assert.equal(executeRecognized(state,{...first,title:'Dentist revised',due:'2026-12-24'},{authorization:'review',source:'second'}).created,false);
 assert.equal(executeRecognized(state,{...first,sourceDigest:'new-page',due:'2026-12-29'},{authorization:'review',source:'new'}).created,true);
 assert.equal(executeRecognized(state,{...first,kind:'commitment'},{authorization:'review',source:'separate'}).created,true);
});
