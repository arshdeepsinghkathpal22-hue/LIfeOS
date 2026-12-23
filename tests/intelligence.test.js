import {moveStudioPages} from '../frontend/js/pdf-studio.js';
﻿import test from 'node:test';
import assert from 'node:assert/strict';
import {clean} from '../frontend/js/domain.js';
import {workspaceGraph,saveRelationship,searchGraph} from '../frontend/js/workspace-graph.js';
import {dashboardData} from '../frontend/js/dashboard.js';

test('graph updates from source records and searches through manual links',()=>{
 const state=clean();
 state.events.push({id:'trip',title:'Dehradun',type:'Travel'});
 state.captures.push({id:'receipt',name:'Hotel receipt',eventId:'trip'});
 state.tasks.push({id:'task',title:'Follow up',source:'receipt',status:'pending'});
 state.contacts.push({id:'friend',name:'Harsh'});
 const edge={id:'link',from:'contacts/friend',to:'tasks/task',label:'Agreed with'};
 saveRelationship(state,edge);
 assert.throws(()=>saveRelationship(state,{...edge,id:'duplicate'}),/already/);
 saveRelationship(state,{...edge,label:'Assigned to'});
 let graph=workspaceGraph(state);
 assert.ok(searchGraph(graph,'Dehradun').some(n=>n.id==='captures/receipt'));
 assert.ok(searchGraph(graph,'Harsh').some(n=>n.id==='tasks/task'));
 assert.ok(graph.edges.some(e=>e.label==='Assigned to'));
 assert.ok(graph.edges.some(e=>e.label==='Created from capture'));
 state.tasks[0].status='completed';
 assert.equal(workspaceGraph(state).nodes.get('tasks/task').record.status,'completed');
 state.tasks=[];
 graph=workspaceGraph(state);
 assert.ok(!graph.edges.some(e=>e.to==='tasks/task'));
});

test('dashboard surfaces today, deadlines and scheduled drafts from saved statuses',()=>{
 const s=clean();
 s.tasks.push({kind:'notes',status:'completed'},{kind:'notes',status:'pending',due:'2026-12-20',repeat:7,enabled:true},{kind:'exam',status:'pending',due:'2026-12-21'});
 s.transactions.push({date:'2026-11-20',amount:500,category:'Travel'},{date:'2026-12-20',amount:200,category:'Travel'});
 s.obligations.push({direction:'incoming',status:'pending',amount:150},{direction:'outgoing',status:'pending',amount:50},{direction:'incoming',status:'resolved',amount:900});
 s.payments.push({status:'scheduled',amount:300},{status:'resolved',amount:1000});
 const x=dashboardData(s,'2026-12-20');
 assert.deepEqual(x.paymentDrafts.map(draft=>draft.amount),[300]);
 assert.equal(x.today.length,1);
 assert.equal(x.academic.length,1);
 assert.equal(x.recurring.length,1);
 assert.deepEqual(x.deadlines.slice(0,2),[['2026-12-20',1],['2026-12-21',1]]);
});

test('explicit obligation and capture links lead search to related saved records',()=>{
 const s=clean();
 s.events.push({id:'trip',title:'Dehradun hotel',type:'Travel'});
 s.obligations.push({id:'balance',title:'Outstanding balance',eventId:'trip'});
 s.payments.push({id:'draft',title:'Scheduled draft',obligationId:'balance'});
 s.tasks.push({id:'other',title:'Unrelated task'});
 const graph=workspaceGraph(s);
 assert.ok(graph.edges.some(e=>e.from==='obligations/balance'&&e.to==='payments/draft'));
 assert.deepEqual(searchGraph(graph,'Dehradun','Payment').map(n=>n.id),['payments/draft']);
 assert.ok(!searchGraph(graph,'Dehradun').some(n=>n.id==='tasks/other'));
 s.obligations=[];
 assert.deepEqual(searchGraph(workspaceGraph(s),'Dehradun','Payment'),[]);
});

test('studio drag reorders a selected block without changing source page identities',()=>{
 const items=['a','b','c','d'].map(id=>({id}));
 assert.deepEqual(moveStudioPages(items,new Set(['b','c']),'d').map(p=>p.id),['a','d','b','c']);
 assert.deepEqual(moveStudioPages(items,new Set(['c','d']),'a').map(p=>p.id),['c','d','a','b']);
 assert.equal(moveStudioPages(items,new Set(['b','c']),'b'),items);
});
