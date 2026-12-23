import test from 'node:test';
import assert from 'node:assert/strict';
import {clean} from '../frontend/js/domain.js';
import {workspaceGraph} from '../frontend/js/workspace-graph.js';
import {advanceLegacyCursor} from './legacy-reminder-fixture.js';
import {applyVoicePlan,parseVoiceCommand,planVoiceCommand} from '../frontend/js/voice-commands.js';

const today='2026-12-21';
const clock={today,time:'14:00'};
const interpret=(state,text,context)=>planVoiceCommand(state,workspaceGraph(state),parseVoiceCommand(text,today),{...clock,context});
const apply=(state,plan,edits={})=>applyVoicePlan(state,plan,{...plan,...edits},clock);

function fixture(){
 const state=clean();
 state.captures=[
  {id:'bill-pdf',name:'Electricity bill PDF',text:'Electricity bill\nBiller: Example Utility\nBill number: QA-2026\nAmount due: INR 890\nDue date: 2026-12-22'},
  {id:'board',name:'Whiteboard photo',text:'Lecture: Synthetic meeting notes'},
  {id:'shopping',name:'Monitor receipt',text:'Product invoice INR 25000\nReturn deadline: 2027-01-08'},
  {id:'qr',name:'Cafe payment QR',text:'',pages:[{qr:'upi://pay?pa=cafe%40bank&pn=Example%20Cafe&tr=QA-PAY&cu=INR'}]},
 ];
 state.obligations=[{id:'electricity',title:'Electricity bill',direction:'outgoing',source:'bill-pdf',due:'2026-12-22',amount:89000,status:'pending',repeat:7}];
 state.tasks=[{id:'device',title:'Return borrowed camera',kind:'borrowed',status:'pending',source:'shopping',due:'2026-12-20',enabled:true,repeat:7}];
 state.payments=[{id:'draft',title:'Cafe payment',payee:'Example Cafe',vpa:'cafe@bank',amount:22000,status:'scheduled',source:'qr',due:today,dueTime:'13:00'}];
 return state;
}

test('English, Hindi and Hinglish parse calendar expressions, amounts and recurrence',()=>{
 const cases=[
  ['Remind me to pay my electricity bill tomorrow.', 'create','2026-12-22','',undefined],
  ['Kal subah 10 baje fees bharne ki reminder laga do.', 'create','2026-12-22','10:00',undefined],
  ['कल सुबह १० बजे फीस भरने की याद दिलाओ', 'create','2026-12-22','10:00',undefined],
  ['Remind me next Monday at 10 PM to return the keys','create','2026-12-28','22:00',undefined],
  ['Remind me after three days to return keys','create','2026-12-24','',undefined],
  ['तीन दिन बाद नोट्स पूरे करने की याद दिलाओ','create','2026-12-24','',undefined],
  ['Har 7 din baad notes complete karne ki reminder dena','create','','','weekly'],
  ['हर रविवार नोट्स पूरे करने की याद दिलाओ','create','','','weekly'],
  ['Hotel deposit ke liye Friday ko remind karna','create','2026-12-25','',undefined],
 ];
 for(const [text,intent,date,time,recurrence] of cases){
  const command=parseVoiceCommand(text,today);
  assert.deepEqual([command.intent,command.date,command.time,command.recurrence],[intent,date,time,recurrence],text);
 }
 assert.equal(parseVoiceCommand('Is QR code par 500 rupees pay karne ki reminder Friday ko lagao.',today).amount,50000);
 assert.equal(parseVoiceCommand('Remind me at 10 to call Lee',today).timeUnclear,true);
 assert.equal(parseVoiceCommand('Remind me to return it on 31 February 2027',today).dateUnclear,true);
 assert.equal(parseVoiceCommand('Reschedule electric bill to Monday or Sunday',today).dateUnclear,true);
});

test('contextual captures preserve source, use the requested weekly schedule and show saved deadlines',()=>{
 const state=fixture();
 const notes=interpret(state,'Is whiteboard photo ke liye har 7 din baad remind karna.',{group:'captures',id:'board'});
 assert.equal(notes.source.id,'board');
 assert.equal(notes.recurrence,'weekly');
 apply(state,notes);
 const created=state.tasks.find(record=>record.source==='board');
 assert.equal(created.repeat,7);
 assert.equal(created.due,'2026-12-28');
 assert.equal(advanceLegacyCursor(state,'2026-12-28','08:00').filter(entry=>entry.record.id===created.id).length,1);
 assert.equal(advanceLegacyCursor(JSON.parse(JSON.stringify(state)),'2026-12-28','12:00').filter(entry=>entry.record.id===created.id).length,0);
 assert.equal(interpret(state,'Is whiteboard photo ke liye har 7 din baad remind karna.',{group:'captures',id:'board'}).operation,'reschedule');
 assert.equal(state.tasks.filter(record=>record.source==='board').length,1);
 const returnDate=interpret(state,'Is receipt ki return deadline kab hai?',{group:'captures',id:'shopping'});
 assert.match(returnDate.message,/2027-01-08/);
 assert.equal(returnDate.items[0].id,'shopping');
 assert.equal(interpret(state,'Find my monitor receipt').items[0].id,'shopping');
 assert.equal(interpret(state,'Is bill ki reminder laga do.',{group:'captures',id:'bill-pdf'}).target.id,'electricity');
});

test('commands change a saved reminder without cloning it or changing the original due date',()=>{
 const state=fixture();
 const plan=interpret(state,'Kal wali electricity bill reminder Sunday ko shift kar do');
 assert.equal(plan.target.id,'electricity');
 assert.equal(plan.date,'2026-12-27');
 assert.equal(state.obligations[0].reminderStart,undefined);
 apply(state,plan);
 assert.equal(state.obligations[0].reminderStart,'2026-12-27');
 assert.equal(state.obligations[0].due,'2026-12-22');
 assert.equal(state.obligations[0].repeat,7);
 assert.equal(state.obligations.length,1);
 assert.throws(()=>apply(state,plan),/changed/);
 apply(state,interpret(state,'Snooze electricity bill until next Monday'));
 assert.equal(state.obligations[0].snoozedUntil,'2026-12-28');
 apply(state,interpret(state,'Disable recurring reminders for electricity bill'));
 assert.equal(state.obligations[0].status,'pending');
 assert.equal(state.obligations[0].reminderDisabled,true);
 apply(state,interpret(state,'Enable reminders for electricity bill'));
 assert.equal(state.obligations[0].reminderDisabled,false);
 const pending=interpret(state,'Show overdue tasks');
 assert.equal(pending.items[0].id,'device');
 apply(state,interpret(state,'Mark return borrowed camera complete'));
 assert.equal(state.tasks[0].status,'completed');
 assert.equal(state.obligations[0].status,'pending');
});

test('missing date, ambiguous target and protected payment material require correction',()=>{
 const state=fixture();
 const unclear=interpret(state,'Remind me at 10 to bring my grocery bag');
 assert.equal(unclear.date,'');
 assert.equal(unclear.needsTime,true);
 assert.throws(()=>apply(state,unclear),/local reminder time/);
 const before=state.tasks.length;
 const original=state.tasks[0];
 state.tasks.push({...original,id:'other-device',due:'2026-12-22'});
 const options=interpret(state,'Snooze borrowed camera');
 assert.equal(options.type,'choose');
 assert.equal(options.choices.length,2);
 assert.equal(state.tasks.length,before+1);
 assert.equal(interpret(state,'Set reminder to save UPI PIN').type,'message');
 assert.throws(()=>apply(state,unclear,{title:'Store banking password',date:today,dueTime:'10:00'}),/payment credentials/);
});

test('QR preparation and Pay now route through existing payment review without recording payment',()=>{
 const state=fixture();
 const source={group:'captures',id:'qr'};
 const plan=interpret(state,'Is QR code par 500 rupees pay karne ki reminder Friday ko lagao.',source);
 assert.equal(plan.type,'paymentDraft');
 assert.deepEqual([plan.draft.source,plan.draft.amount,plan.draft.due,plan.draft.vpa],['qr',50000,'2026-12-25','cafe@bank']);
 assert.equal(interpret(state,'Pay now').action,'pay:draft');
 assert.equal(interpret(state,'Meri pending payments dikhao').items[0].id,'draft');
 assert.equal(interpret(state,'Aaj ke reminders batao').items[0].id,'draft');
 assert.equal(state.payments[0].status,'scheduled');
 assert.equal(state.transactions.length,0);
 state.payments.push({...state.payments[0],id:'other',title:'Another scheduled draft'});
 assert.equal(interpret(state,'Pay now').type,'choose');
 assert.equal(interpret(state,'Pay now',{group:'payments',id:'other'}).action,'pay:other');
});
