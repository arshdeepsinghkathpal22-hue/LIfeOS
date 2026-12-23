import test from 'node:test';
import assert from 'node:assert/strict';
import {clean} from '../frontend/js/domain.js';
import {recognize} from '../frontend/js/recognition.js';
import {executeRecognized,planActions} from '../frontend/js/action-engine.js';
import {acceptsAutomaticRule,applyCaptureRule,ruleSuggestions,updateReviewedSchedule} from '../frontend/js/capture-rules.js';
import {parseVoiceCommand,planVoiceCommand} from '../frontend/js/voice-commands.js';
import {workspaceGraph} from '../frontend/js/workspace-graph.js';

const today='2026-12-21';
const evaluate=(text,settings)=>planActions(recognize(text,{base:today,settings}).actions,{settings,today})
 .map(action=>applyCaptureRule(action,settings,today));
const review={authorization:'review',source:'capture-fixture'};

test('purpose defaults schedule independent deadlines, notes and financial follow-ups',()=>{
 const {settings}=clean();
 const result=evaluate('Lecture BFS and DFS\nAssignment due 2026-12-25\nRefund initiated INR 525',settings);
 assert.deepEqual(result.map(a=>[a.kind,a.ruleKey,a.due,a.repeat]),[
  ['notes','notes','2026-12-28',7],['assignment','assignment','2026-12-25',0],['obligation','refund','',3]
 ]);
 assert.equal(result[1].reminderStart,'2026-12-24');
 assert.equal(result[2].reminderStart,'2026-12-24');
 assert.equal(acceptsAutomaticRule(settings,result[0]),true);
 const disabled={...settings,autoNotes:false};
 assert.equal(acceptsAutomaticRule(disabled,evaluate('Lecture BFS and DFS',disabled)[0]),false);
 assert.equal(acceptsAutomaticRule(settings,result[2]),false);
 const [appointment]=evaluate('Dentist appointment\nAppointment date: 2026-12-25\nAppointment time: 00:30',
  {captureRules:{appointment:{mode:'automatic',hours:2}}});
 assert.deepEqual([appointment.reminderStart,appointment.reminderTime,appointment.dueTime],['2026-12-24','22:30','00:30']);
 assert.equal(evaluate('A generic selfie with no document text',settings).length,0);
});

test('custom matches take priority and uncertain actions stay for review',()=>{
 const state=clean();
 state.settings.captureRules={bill:{mode:'automatic',lead:3,repeat:0}};
 state.settings.customCaptureRules=[{id:'water',purpose:'bill',contains:'Example Water',mode:'automatic',lead:5,repeat:0,time:'10:30'}];
 const saved=JSON.parse(JSON.stringify(state.settings));
 const text='Water bill\nBiller: Example Water\nAmount due: INR 820\nBill number: SYNT-88219\nDue date: 2026-12-30';
 const [bill]=evaluate(text,saved);
 assert.deepEqual([bill.ruleId,bill.reminderStart,bill.reminderTime],['water','2026-12-25','10:30']);
 assert.equal(acceptsAutomaticRule(saved,bill),true);
 const authorization={...review,authorization:'auto-rule'};
 const entry=executeRecognized(state,bill,authorization).record;
 assert.equal(entry.source,'capture-fixture');
 assert.equal(entry.status,'pending');
 assert.equal(executeRecognized(state,bill,{...authorization,source:'re-import'}).created,false);
 const [unknown]=evaluate('Water bill\nBiller: Example Water\nAmount due: INR 820',saved);
 assert.equal(acceptsAutomaticRule(saved,unknown),false);
 assert.throws(()=>executeRecognized(state,unknown,authorization),/Review/);
 const [qr]=evaluate('upi://pay?pa=demo%40bank&am=500',{captureRules:{qr:{mode:'automatic'}}});
 assert.equal(qr.ruleMode,'review');
 assert.throws(()=>executeRecognized(state,qr,authorization),/Review/);
 assert.equal(state.payments.length,0);
});

test('three separate corrected intervals suggest an explicit setting change',()=>{
 const state=clean();
 for(let index=0;index<3;index++){
  state.tasks.push({repeat:3,ruleRepeat:7,actionMeta:{ruleId:'notes',ruleKey:'notes'},
   actionHistory:[{type:'Updated',details:'Updated repeat'}]});
 }
 assert.deepEqual(ruleSuggestions(state),[{key:'notes',repeat:3,count:3}]);
 assert.equal(state.settings.interval,7);
});

test('correcting a deadline preserves the matched rule and an explicit reminder edit',()=>{
 const settings={captureRules:{bill:{mode:'review',lead:3,time:'10:30'}}};
 const [bill]=evaluate('Electricity bill\nAmount due: INR 820\nDue date: 2026-12-30',settings);
 const reviewed=updateReviewedSchedule(bill,{...bill,due:'2027-01-02',reminderTime:'13:15'},settings,today);
 assert.equal(reviewed.reminderStart,'2026-12-30');
 assert.equal(reviewed.reminderTime,'13:15');
});

test('voice review of a captured bill inherits its custom schedule',()=>{
 const state=clean();
 state.settings.captureRules={bill:{mode:'automatic',lead:3,time:'10:30'}};
 state.captures.push({id:'bill',name:'Electricity bill',text:'Electricity bill\nAmount due: INR 820\nDue date: 2026-12-30'});
 const plan=planVoiceCommand(state,workspaceGraph(state),parseVoiceCommand('Is bill ki reminder laga do',today),
  {today,context:{group:'captures',id:'bill'}});
 assert.equal(plan.type,'confirm');
 assert.equal(plan.date,'2026-12-27');
 assert.equal(plan.dueTime,'10:30');
 assert.equal(state.obligations.length,0);
});
