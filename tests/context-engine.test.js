import test from 'node:test';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {clean} from '../frontend/js/domain.js';
import {recognize} from '../frontend/js/recognition.js';
import {executeRecognized} from '../frontend/js/action-engine.js';
import {advanceLegacyCursor} from './legacy-reminder-fixture.js';
import {workspaceGraph, searchGraph} from '../frontend/js/workspace-graph.js';
import {contextSuggestions,contextKey,reviewContext,undoContext,mergeEntities,reconciliationSuggestions,reconcileIncoming,contextTimeline,contextQuery,lectureNoteFor,contextFollowups} from '../frontend/js/context-engine.js';

function fixture(){
 const s=clean();
 s.entities=[
  {id:'laptop',kind:'Product',name:'Laptop',aliases:['Study machine'],model:'X14',serial:'DEMO-100'},
  {id:'other',kind:'Product',name:'Laptop',model:'X15',serial:'DEMO-101'},
  {id:'lecture',kind:'Lecture',name:'Graph Traversal'},
 ];
 s.events=[{id:'trip',type:'Travel',title:'Dehradun getaway',date:'2026-01-10',endDate:'2026-01-12'}];
 s.contacts=[{id:'one',name:'Harsh'},{id:'two',name:'Harsh'}];
 s.captures=[
  {id:'warranty',name:'Warranty',text:'Laptop warranty\nSerial: DEMO-100'},
  {id:'repair',name:'Repair',text:'Study machine repair\nModel: X14'},
  {id:'bus',name:'Bus ticket',text:'Destination: Dehradun',created:'2026-01-10'},
  {id:'hotel',name:'Hotel booking',text:'Dehradun hotel booking',created:'2026-01-10'},
  {id:'unrelated',name:'Other trip',text:'Delhi receipt',created:'2026-01-10'},
  {id:'notes',name:'Lecture capture',subject:'Data Structures',text:'Graph Traversal BFS DFS'},
  {id:'friend',name:'Book',text:'Harsh borrowed a book'},
  {id:'refund',name:'Refund receipt',text:'Dehradun getaway\nRefund received INR 400.00\nTransaction ID: REF-400'},
  {id:'unknown',name:'Unknown refund',text:'Refund received INR 400.00\nTransaction ID: REF-401'},
 ];
 s.obligations=[
  {id:'deposit',title:'Hotel security deposit',eventId:'trip',direction:'incoming',amount:100000,status:'pending'},
  {id:'other-refund',title:'Retail deposit',direction:'incoming',amount:100000,status:'pending'},
 ];
 return s;
}

test('evaluates 7 synthetic entity-resolution cases, including conflicting serials and same-day unrelated documents',t=>{
 const s=fixture();
 const cases=[
  ['warranty','entities/laptop'],['repair','entities/laptop'],['bus','events/trip'],
  ['hotel','events/trip'],['unrelated',null],['notes','entities/lecture'],['friend','contacts/one']
 ];
 const start=performance.now();
 let exact=0;
 for(const [id,expected] of cases){
  const matches=contextSuggestions(s,s.captures.find(c=>c.id===id));
  assert.equal(matches[0]?.to||null,expected,id);
  if(id==='warranty')assert.ok(!matches.some(match=>match.to==='entities/other'));
  if(id==='friend')assert.equal(matches.filter(match=>match.ambiguous).length,2);
  exact++;
 }
 t.diagnostic(JSON.stringify({cases:cases.length,exact,milliseconds:Number((performance.now()-start).toFixed(2))}));
});

test('review decisions persist, rejection suppresses repeats, and undo removes a confirmed graph edge',()=>{
 const s=fixture(),capture=s.captures[0];
 const [proposal]=contextSuggestions(s,capture);
 reviewContext(s,proposal,'rejected');
 const key=contextKey(proposal.from,proposal.to);
 assert.equal(contextSuggestions(JSON.parse(JSON.stringify(s)),capture).length,0);
 undoContext(s,key);
 reviewContext(s,proposal,'confirmed','Warranty evidence');
 assert.ok(searchGraph(workspaceGraph(s),'Study machine').some(node=>node.id==='captures/warranty'));
 undoContext(s,key);
 assert.ok(!workspaceGraph(s).edges.some(edge=>edge.label==='Warranty evidence'));
});

test('merge keeps canonical aliases and links and refuses conflicting identifiers',()=>{
 const s=fixture();
 assert.throws(()=>mergeEntities(s,'laptop','other'),/conflict/);
 s.entities.push({id:'duplicate',name:'Notebook PC',kind:'Product',serial:'DEMO-100'});
 s.relationships=[{id:'edge',from:'entities/duplicate',to:'captures/warranty',label:'Warranty evidence'}];
 mergeEntities(s,'laptop','duplicate');
 assert.ok(s.entities[0].aliases.includes('Notebook PC'));
 assert.equal(s.relationships[0].from,'entities/laptop');
 assert.ok(!workspaceGraph(s).nodes.has('entities/duplicate'));
});

test('reconciliation requires independent confirmation and never matches a balance by amount alone',()=>{
 const s=fixture();
 const capture=s.captures.find(c=>c.id==='refund');
 const candidates=reconciliationSuggestions(s,capture);
 assert.deepEqual(candidates.map(match=>match.id),['deposit']);
 assert.deepEqual(reconciliationSuggestions(s,s.captures.find(c=>c.id==='unknown')),[]);
 const amount=40000;
 assert.throws(()=>reconcileIncoming(s,{id:'deposit',amount,captureId:'refund'}),/independently/);
 const record=reconcileIncoming(s,{id:'deposit',amount,captureId:'refund',reference:'REF-400',confirmed:true});
 assert.equal(record.amount,60000);
 assert.equal(record.status,'pending');
 assert.equal(record.repayments[0].verification,'manual');
 assert.throws(()=>reconcileIncoming(s,{id:'deposit',amount,captureId:'refund',confirmed:true}),/already/);
 reconcileIncoming(s,{id:'deposit',amount:60000,reference:'REF-600',confirmed:true});
 assert.equal(record.status,'resolved');
 assert.equal(record.amount,0);
 assert.equal(s.transactions.length,0);
});

test('timeline and contextual search include linked records, and lecture grouping reuses an open task',()=>{
 const s=fixture();
 s.tasks.push({id:'old-note',title:'Complete Graph Traversal',subject:'Data Structures',kind:'notes',status:'pending',source:'notes'});
 s.relationships=[
  {id:'a',from:'entities/lecture',to:'captures/notes',label:'Lecture material'},
  {id:'b',from:'events/trip',to:'captures/bus',label:'Document for trip'},
 ];
 const graph=workspaceGraph(s);
 assert.equal(lectureNoteFor(s,'entities/lecture').id,'old-note');
 assert.ok(contextTimeline(s,graph,{focus:'events/trip',from:'2026-01-10',to:'2026-01-10'}).some(row=>row.node.id==='captures/bus'));
 assert.equal(contextQuery(s,graph,'Show everything related to my last trip')[0].id,'events/trip');
 assert.ok(contextFollowups(s,graph,'2026-01-13').some(row=>row.node==='obligations/deposit'));
});


test('refund processing stays open and partial receipt evidence only reduces the balance after review',()=>{
 const state=clean();
 const base='2026-12-21';
 const pending={id:'request',text:'Refund confirmation\nRefund status: Initiated\nAmount: INR 1000\nMerchant: Test Hotel\nTransaction reference: ORIGINAL-001'};
 const [action]=recognize(pending.text,{base}).actions;
 assert.equal(action.financialStatus,'awaiting-receipt');
 const record=executeRecognized(state,action,{authorization:'review',source:pending.id}).record;
 for(const text of [pending.text,'Refund processed INR 400\nMerchant: Test Hotel','Refund not yet credited INR 400\nMerchant: Test Hotel'])
  assert.deepEqual(reconciliationSuggestions(state,{...pending,text}),[]);
 const evidence={id:'received',text:'Refund received INR 400\nMerchant: Test Hotel\nTransaction reference: CREDIT-001'};
 state.captures.push(pending,evidence);
 assert.deepEqual(reconciliationSuggestions(state,evidence).map(match=>match.id),[record.id]);
 assert.equal(record.amount,100000);
 reconcileIncoming(state,{id:record.id,captureId:evidence.id,amount:40000,reference:'CREDIT-001',confirmed:true});
 assert.equal(record.amount,60000);
 assert.equal(record.status,'pending');
 assert.deepEqual(reconciliationSuggestions(state,evidence),[]);
 assert.equal(executeRecognized(state,action,{authorization:'review',source:'another-scan'}).record.id,record.id);
 const persisted=JSON.parse(JSON.stringify(state));
 assert.equal(advanceLegacyCursor(persisted,'2026-12-24','09:00')[0].record.amount,60000);
 reconcileIncoming(persisted,{id:record.id,amount:60000,reference:'CREDIT-002',confirmed:true});
 assert.equal(advanceLegacyCursor(persisted,'2026-12-27','09:00').length,0);
 assert.equal(persisted.obligations[0].resolution,'manual');
});

