import test from 'node:test';
import assert from 'node:assert/strict';
import {clean,applyAction} from '../frontend/js/domain.js';
import {transitionTask} from '../frontend/js/action-engine.js';
import {advanceLegacyCursor} from './legacy-reminder-fixture.js';
import {workspaceGraph} from '../frontend/js/workspace-graph.js';
import {saveStudySubject,saveLecture,ensureLectureTask,configureNotesReminder,academicSubjects,upcomingExams,reorderLectureMaterial,splitLecture,mergeLectures,lectureSuggestions,studyExtracts} from '../frontend/js/study-engine.js';

function fixture(){
 const state=clean();
 const subject=saveStudySubject(state,{name:'Data Structures',code:'DSA',semester:'4',faculty:'Sample faculty'});
 state.captures=[
  {id:'a',name:'Whiteboard A',text:'Graph traversal starts from a selected node.',created:'2026-12-21'},
  {id:'b',name:'Whiteboard B',text:'Breadth first traversal uses a queue.',created:'2026-12-21'}
 ];
 const lecture=saveLecture(state,{name:'Graph Traversal',topic:'Graph traversal BFS',subjectId:subject.id,date:'2026-12-21',materials:['a','b']});
 return {state,subject,lecture};
}
test('lecture notes stay unique and repeat every seven days until completed or disabled',()=>{
 const {state,lecture}=fixture();
 const notes=ensureLectureTask(state,lecture.id,{today:'2026-12-21'});
 assert.equal(notes.due,'2026-12-28');
 assert.equal(ensureLectureTask(state,lecture.id).id,notes.id);
 assert.equal(advanceLegacyCursor(state,'2026-12-28','12:00').length,1);
 assert.equal(advanceLegacyCursor(JSON.parse(JSON.stringify(state)),'2026-12-28','12:00').length,0);
 assert.equal(advanceLegacyCursor(state,'2027-01-04','12:00').length,1);
 const assignment=applyAction(state,{title:'Submit graphs',kind:'assignment',subject:'Data Structures',due:'2027-01-05'});
 transitionTask(state,notes,'complete','2027-01-05');
 assert.equal(advanceLegacyCursor(state,'2027-01-11','12:00').filter(entry=>entry.record.id===notes.id).length,0);
 assert.equal(state.tasks.find(t=>t.id===assignment).status,'pending');
 transitionTask(state,notes,'reopen','2026-12-21');
 configureNotesReminder(state,lecture.id,{frequency:'weekday',weekday:4,time:'10:00'},'2026-12-21');
 assert.equal(notes.reminderStart,'2026-12-24');
 assert.equal(notes.due,'2026-12-28');
 assert.equal(notes.repeat,7);
 assert.equal(notes.status,'pending');
 assert.deepEqual(academicSubjects(state),['Data Structures']);
});

test('lecture grouping and split preserve source files and graph associations',()=>{
 const {state,subject,lecture}=fixture();
 reorderLectureMaterial(state,lecture.id,'b',-1);
 assert.deepEqual(lecture.materials,['b','a']);
 const part=splitLecture(state,lecture.id,['a'],'Graph Traversal recap');
 assert.deepEqual(part.materials,['a']);
 assert.equal(state.captures.length,2);
 mergeLectures(state,lecture.id,part.id);
 assert.deepEqual(lecture.materials,['b','a']);
 const graph=workspaceGraph(state);
 assert.ok(graph.edges.some(edge=>edge.from==='entities/'+lecture.id&&edge.to==='captures/a'));
 assert.ok(graph.edges.some(edge=>edge.from==='entities/'+subject.id&&edge.to==='entities/'+lecture.id));
 assert.equal(studyExtracts(state.captures,'queue')[0].captureId,'b');
});

test('saved timetable context still helps suggest a group without overriding a conflicting subject',()=>{
 const {state,subject,lecture}=fixture();
 state.studyTimetable=[{subjectId:subject.id,day:1,start:'09:00',end:'10:00'}];
 const hints=lectureSuggestions(state,{subject:'Data Structures',text:'BFS graph traversal',date:'2026-12-21',time:'09:30'});
 assert.equal(hints.slots.length,1);
 assert.equal(hints.matches[0].lecture.id,lecture.id);
 assert.equal(lectureSuggestions(state,{subject:'DBMS',text:'BFS graph traversal',date:'2026-12-21',time:'09:30'}).slots.length,0);
});

test('captured examination deadlines remain visible after preparation is complete',()=>{
 const {state,subject}=fixture();
 state.events.push({id:'exam-event',title:'Algorithms exam',type:'Academic',subject:subject.name,date:'2026-12-29',academic:{type:'exam'}});
 state.tasks.push({id:'prep',kind:'exam',title:'Preparation',subject:subject.name,examEventId:'exam-event',status:'completed',due:'2026-12-29'});
 assert.equal(upcomingExams(state,'2026-12-21')[0].id,'exam-event');
});
