import {addDays,applyAction,day,uid,isOpenTask} from './domain.js';
import {setAutomation} from './action-engine.js';

const key=value=>String(value??'').normalize('NFKC').trim().toLowerCase();
const words=value=>new Set(key(value).match(/[\p{L}\p{N}]{3,}/gu)||[]);
export const subjects=state=>(state.entities||[]).filter(entity=>entity.kind==='Subject');
export const lectures=state=>(state.entities||[]).filter(entity=>entity.kind==='Lecture');
export function lectureTask(state,id){
 return state.tasks.find(task=>task.kind==='notes'&&task.lectureId===id);
}
export function lectureMaterials(state,lecture){
 return (lecture.materials||[]).map(id=>state.captures.find(capture=>capture.id===id)).filter(Boolean);
}
export function subjectName(state,id){
 return subjects(state).find(subject=>subject.id===id)?.name||'';
}
export function academicSubjects(state){
 return [...new Set([...subjects(state).map(subject=>subject.name),...state.tasks.map(task=>task.subject),...state.captures.map(capture=>capture.subject)].filter(Boolean))];
}
export function upcomingExams(state,today=day()){
 const tasks=state.tasks.filter(task=>task.kind==='exam');
 const events=state.events.filter(event=>event.type==='Academic'&&event.date>=today);
 const pairs=(task,event)=>task.examEventId===event.id||task.source&&task.source===event.source&&task.due===event.date;
 return [
  ...tasks.filter(task=>isOpenTask(task)&&task.due>=today&&!events.some(event=>pairs(task,event))),
  ...events.filter(event=>event.academic?.type==='exam'||/^exam:/i.test(event.title)||tasks.some(task=>pairs(task,event)))
   .map(event=>({...event,due:event.date,event:true})),
 ].sort((a,b)=>a.due.localeCompare(b.due));
}
export function saveStudySubject(state,{id,name,code='',semester='',faculty=''}){
 name=name.trim();
 if(!name)throw Error('Enter a subject name.');
 if(subjects(state).some(subject=>subject.id!==id&&key(subject.name)===key(name)))throw Error('That subject already exists.');
 const list=state.entities??=[];
 const record=id?subjects(state).find(subject=>subject.id===id):{id:uid(),kind:'Subject',created:day()};
 if(!record)throw Error('Subject unavailable.');
 const old=record.name;
 Object.assign(record,{name,code:code.trim(),semester:semester.trim(),faculty:faculty.trim()});
 if(!id)list.unshift(record);
 if(old&&old!==name){
  for(const group of [state.tasks,state.captures,state.events,lectures(state)])
   for(const item of group)if(key(item.subject)===key(old))item.subject=name;
 }
 return record;
}
export function saveLecture(state,{id,name,topic='',subjectId='',date,materials=[],comment=''}){
 name=name.trim();
 if(!name||!/^\d{4}-\d{2}-\d{2}$/.test(date)||day(new Date(date+'T12:00:00'))!==date)throw Error('Enter a title and valid lecture date.');
 if(subjectId&&!subjectName(state,subjectId))throw Error('Choose an existing subject.');
 if(materials.some(captureId=>!state.captures.some(capture=>capture.id===captureId)))throw Error('A selected capture is unavailable.');
 const list=state.entities??=[];
 const record=id?lectures(state).find(lecture=>lecture.id===id):{id:uid(),kind:'Lecture',created:day()};
 if(!record)throw Error('Lecture unavailable.');
 const subject=subjectName(state,subjectId);
 Object.assign(record,{name,topic:topic.trim(),subjectId,subject,date,materials:[...new Set(materials)],description:comment.trim()});
 if(!id)list.unshift(record);
 const task=lectureTask(state,record.id);
 if(task){task.subject=subject;if(task.lectureGenerated)task.title='Complete notes: '+name}
 for(const capture of lectureMaterials(state,record))if(subject&&(!capture.subject||key(capture.subject)==='general'))capture.subject=subject;
 return record;
}
export function ensureLectureTask(state,id,{today=day(),interval=state.settings.interval||7}={}){
 const lecture=lectures(state).find(item=>item.id===id);
 if(!lecture)throw Error('Lecture unavailable.');
 let existing=lectureTask(state,id);
 if(!existing){
  const captureIds=new Set(lecture.materials||[]);
  const candidates=state.tasks.filter(t=>t.kind==='notes'&&!t.lectureId&&captureIds.has(t.source)&&(!lecture.subject||!t.subject||key(t.subject)===key(lecture.subject)));
  if(candidates.length===1){existing=candidates[0];existing.lectureId=id;if(lecture.subject)existing.subject=lecture.subject}
 }
 if(existing)return existing;
 const enabled=state.settings.weekly!==false;
 const repeat=Math.max(1,Math.min(365,Number(interval)||7));
 const taskId=applyAction(state,{kind:'notes',title:'Complete notes: '+lecture.name,subject:lecture.subject,
  due:enabled?addDays(today,repeat):'',repeat,enabled},lecture.materials?.[0]||'');
 const task=state.tasks.find(item=>item.id===taskId);
 Object.assign(task,{lectureId:id,lectureGenerated:true});
 return task;
}
export function reorderLectureMaterial(state,id,captureId,delta){
 const item=lectures(state).find(lecture=>lecture.id===id);
 const index=item?.materials?.indexOf(captureId)??-1;
 if(index<0||index+delta<0||index+delta>=item.materials.length)return;
 const next=index+delta;
 [item.materials[index],item.materials[next]]=[item.materials[next],item.materials[index]];
}
export function splitLecture(state,id,ids,name){
 const original=lectures(state).find(lecture=>lecture.id===id);
 const selected=original?.materials?.filter(captureId=>ids.includes(captureId))||[];
 if(!selected.length||selected.length===original.materials.length)throw Error('Select some materials and leave at least one in the original lecture.');
 const split=saveLecture(state,{name,subjectId:original.subjectId,date:original.date,materials:selected});
 original.materials=original.materials.filter(captureId=>!selected.includes(captureId));
 return split;
}
export function mergeLectures(state,keepId,dropId){
 const [keep,drop]=[keepId,dropId].map(id=>lectures(state).find(lecture=>lecture.id===id));
 if(!keep||!drop||keep===drop||keep.subjectId&&drop.subjectId&&keep.subjectId!==drop.subjectId)throw Error('Choose different lectures in the same subject.');
 if(lectureTask(state,keepId)&&lectureTask(state,dropId))throw Error('Both lectures have their own notes task. Move the materials in the editor if you want to retain both task histories.');
 keep.materials=[...new Set([...(keep.materials||[]),...(drop.materials||[])])];
 if(!keep.subjectId&&drop.subjectId){keep.subjectId=drop.subjectId;keep.subject=drop.subject}
 for(const item of [...state.tasks,...state.events])if(item.lectureId===dropId)item.lectureId=keepId;
 const old='entities/'+dropId,next='entities/'+keepId,seen=new Set();
 state.relationships=(state.relationships||[]).map(edge=>({...edge,from:edge.from===old?next:edge.from,to:edge.to===old?next:edge.to})).filter(edge=>{
  const k=JSON.stringify([edge.from,edge.to].sort());if(edge.from===edge.to||seen.has(k))return false;seen.add(k);return true;
 });
 state.entities=state.entities.filter(entity=>entity.id!==dropId);
 return keep;
}
export function lectureSuggestions(state,{subject='',topic='',text='',date=day(),time=''}={}){
 const textWords=words(text+' '+topic);
 const sameSubjects=subjects(state).filter(item=>[item.name,item.code].some(value=>value&&key(value)===key(subject)));
 const weekday=new Date(date+'T12:00:00').getDay();
 const slots=(state.studyTimetable||[]).filter(entry=>entry.day===weekday&&time&&entry.start<=time&&entry.end>time&&
  (!subject||key(subject)==='general'||key(subjectName(state,entry.subjectId))===key(subject)));
 const matches=lectures(state).flatMap(lecture=>{
  if(subject&&key(subject)!=='general'&&lecture.subject&&key(subject)!==key(lecture.subject))return [];
  const topicWords=words(lecture.topic||lecture.name);
  const overlap=[...topicWords].filter(word=>textWords.has(word));
  if(!overlap.length)return [];
  return [{lecture,evidence:overlap.join(', ')+(lecture.date===date?' / same lecture date':''),score:overlap.length+(lecture.date===date?2:0)}];
 }).sort((a,b)=>b.score-a.score).slice(0,5);
 return {subjects:sameSubjects,slots,matches};
}
export function weekdayTrigger(today,weekday){
 if(!Number.isInteger(weekday)||weekday<0||weekday>6)throw Error('Choose a valid weekday.');
 const current=new Date(today+'T12:00:00').getDay();
 return addDays(today,(weekday-current+7)%7||7);
}
export function configureNotesReminder(state,id,{frequency,time='',weekday},today=day()){
 const task=ensureLectureTask(state,id);
 if(!isOpenTask(task))throw Error('Reopen the notes before configuring reminders.');
 const custom=Number(frequency);
 if(frequency!=='weekday'&&(!Number.isInteger(custom)||custom<1||custom>365))throw Error('Choose an interval from 1 to 365 days.');
 const due=frequency==='weekday'?weekdayTrigger(today,Number(weekday)):addDays(today,custom);
 setAutomation(state,'tasks',task.id,{recurrence:frequency==='weekday'?'weekly':'custom',repeat:custom,due,dueTime:time,priority:task.priority||'auto',dependsOn:task.dependsOn||[],reminderOnly:true});
 task.enabled=true;task.recurrencePaused=false;task.reminderDisabled=false;
 return task;
}
export function studyExtracts(captures,query=''){
 const term=key(query);
 return captures.flatMap(capture=>String(capture.text||'').split(/\n|(?<=[.!?])\s+/).map(line=>line.trim())
  .filter(line=>line.length>=12&&(!term||key(line).includes(term))).slice(0,5)
  .map(text=>({captureId:capture.id,source:capture.name,text:text.slice(0,350)}))).slice(0,20);
}
