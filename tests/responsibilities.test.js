import test from 'node:test';
import assert from 'node:assert/strict';
import {applyAction,clean,stats} from '../frontend/js/domain.js';
import {recognize} from '../frontend/js/recognition.js';
import {changeReminder,executeRecognized,nextReminder,reminderEntries,setAutomation,transitionTask} from '../frontend/js/action-engine.js';
import {advanceLegacyCursor} from './legacy-reminder-fixture.js';
import {workspaceGraph} from '../frontend/js/workspace-graph.js';
import {completionCandidates,filterResponsibilities,notificationData,responsibilityRows} from '../frontend/js/responsibilities.js';
import {reminderSuggestion} from '../frontend/js/unfinished-recognition.js';

const date='2026-12-21';
const openTask=(state,opts={})=>{
 const id=applyAction(state,{title:'Return the borrowed library book',kind:'borrowed',due:'2026-12-25',repeat:7,...opts});
 return state.tasks.find(t=>t.id===id);
};

test('recognition detects promises, repairs, borrowed belongings, and separate financial obligations',()=>{
 const state=clean();
 state.contacts=[{id:'harsh',name:'Harsh'}];
 const [promise]=recognize('Harsh: Bhai kal meri book college le aana.',{workspace:state,base:date}).actions;
 assert.equal(promise.kind,'commitment');
 assert.equal(promise.fields.item.value,'book');
 assert.equal(promise.personId,'harsh');
 assert.equal(promise.due,'2026-12-22');
 assert.equal(promise.selected,false);
 assert.match(promise.missing.join(' '),/kal/);
 const [loan]=recognize('I borrowed a camera from Harsh.',{workspace:state,base:date}).actions;
 assert.equal(loan.kind,'borrowed');
 assert.equal(loan.repeat,7);
 assert.equal(loan.personId,'harsh');
 const [repair]=recognize('Phone repair: ready for pickup tomorrow',{base:date}).actions;
 assert.equal(repair.kind,'pickup');
 assert.equal(repair.due,'2026-12-22');
 assert.deepEqual(recognize('Phone repair already collected',{base:date}).actions,[]);
 const [bill]=recognize('Electricity bill INR 950 due 2026-12-25',{base:date}).actions;
 assert.equal(bill.kind,'obligation');
 assert.equal(bill.selected,false);
 assert.equal(reminderSuggestion(bill,{today:date}).reminderStart,'2026-12-24');
 assert.equal(reminderSuggestion({kind:'renewal',due:'2026-12-31'},{today:date}).reminderStart,'2026-12-24');
 const [notes]=recognize('Whiteboard lecture BFS',{base:date,settings:{weekly:true}}).actions;
 assert.equal(notes.repeat,7);
 assert.equal(notes.due,'2026-12-28');
});

test('in-progress and cancelled states are independent of alerts and dashboard counts',()=>{
 const state=clean(),task=openTask(state),other=openTask(state,{title:'Separate commitment',kind:'commitment'});
 transitionTask(state,task,'start',date);
 assert.equal(task.status,'in-progress');
 changeReminder(state,'tasks',task,'pause',{today:date});
 assert.equal(task.status,'in-progress');
 assert.equal(stats(state).tasks,2);
 changeReminder(state,'tasks',task,'resume',{today:date});
 transitionTask(state,task,'cancel',date);
 assert.equal(task.status,'cancelled');
 assert.equal(task.enabled,false);
 assert.equal(other.status,'pending');
 assert.equal(stats(state).tasks,1);
 transitionTask(state,task,'reopen',date);
 assert.equal(task.status,'pending');
 assert.equal(task.due,'2026-12-25');
 assert.equal(task.enabled,true);
});

test('dismissal and snooze survive reload while recurrence keeps its original cadence',()=>{
 const state=clean(),task=openTask(state);
 setAutomation(state,'tasks',task.id,{recurrence:'weekly',due:date,dueTime:'09:00',priority:'auto',reminderOnly:true});
 assert.equal(advanceLegacyCursor(state,date,'09:00').length,1);
 changeReminder(state,'tasks',task,'dismiss',{today:date,time:'09:00'});
 assert.equal(task.status,'pending');
 assert.equal(task.due,'2026-12-25');
 const reload=JSON.parse(JSON.stringify(state));
 const current=reload.tasks[0];
 assert.equal(reminderEntries(reload,date,'12:00').length,0);
 assert.equal(nextReminder(current,date),'2026-12-28');
 assert.throws(()=>changeReminder(reload,'tasks',current,'snooze',{today:date,date:'2026-12-24'}),/after the next/);
 changeReminder(reload,'tasks',current,'snooze',{today:date,date:'2026-12-30'});
 assert.equal(advanceLegacyCursor(reload,'2026-12-28','09:00').length,0);
 assert.equal(advanceLegacyCursor(reload,'2026-12-30','09:00').length,1);
 assert.equal(advanceLegacyCursor(reload,'2026-12-30','09:01').length,0);
 assert.equal(nextReminder(current,'2026-12-30'),'2027-01-04');
 transitionTask(reload,current,'complete','2026-12-30');
 assert.equal(advanceLegacyCursor(reload,'2027-01-04','09:00').length,0);
});

test('a displayed one-time reminder can still be snoozed without changing its deadline',()=>{
 const state=clean(),task=openTask(state,{due:date,repeat:0});
 assert.equal(advanceLegacyCursor(state,date,'10:00').length,1);
 changeReminder(state,'tasks',task,'snooze',{today:date,date:'2026-12-22'});
 assert.equal(task.due,date);
 assert.equal(advanceLegacyCursor(state,'2026-12-22','10:00').length,1);
 assert.equal(advanceLegacyCursor(state,'2026-12-22','10:01').length,0);
});
test('notification lists and filters use canonical records and loan evidence only proposes completion',()=>{
 const state=clean();
 state.contacts=[{id:'friend',name:'Harsh'}];
 const task=openTask(state,{title:'Return Harsh library book'});
 task.personId='friend';task.priority='high';
 state.captures.push({id:'proof',name:'Message',text:'Harsh library book returned yesterday.'});
 const graph=workspaceGraph(state);
 const rows=responsibilityRows(state,graph,date);
 assert.deepEqual(filterResponsibilities(rows,{category:'Borrowed belongings',person:'friend',priority:'high'}).map(r=>r.record.id),[task.id]);
 assert.equal(notificationData(state,rows,date,'10:00').upcoming.length,1);
 assert.deepEqual(completionCandidates(state,state.captures[0],graph).map(match=>match.id),[task.id]);
 assert.equal(completionCandidates(state,{text:'Harsh library book has not been returned.'},graph).length,0);
 assert.equal(task.status,'pending');
 const money=executeRecognized(state,{title:'Hotel deposit',kind:'obligation',direction:'incoming',amount:50000},{authorization:'review'}).record;
 assert.equal(completionCandidates(state,{id:'unknown',text:'Refund received INR 500'},workspaceGraph(state)).some(match=>match.id===money.id),false);
 assert.equal(money.status,'pending');
});

test('reminder dashboard separates due dates, overdue reminders and completed responsibilities',()=>{
 const s=clean();
 const today='2026-12-21';
 const old=openTask(s,{title:'Overdue',due:'2026-12-19',repeat:0});
 const due=openTask(s,{title:'Today',due:today,repeat:7});
 const later=openTask(s,{title:'Upcoming',due:'2026-12-23',repeat:0});
 const closed=openTask(s,{title:'Complete',due:today,repeat:0});
 transitionTask(s,closed,'complete');
 const rows=responsibilityRows(s,workspaceGraph(s),today);
 const view=notificationData(s,rows,today,'10:00');
 assert.deepEqual(view.today.map(row=>row.record.id),[due.id]);
 assert.deepEqual(view.overdue.map(row=>row.record.id),[old.id]);
 assert.deepEqual(view.upcoming.map(row=>row.record.id),[later.id]);
 assert.deepEqual(view.recurring.map(row=>row.record.id),[due.id]);
 assert.equal(view.awaiting.length,3);
 assert.deepEqual(view.completed.map(row=>row.record.id),[closed.id]);
});
