const groups = [
 ['events','Event','graph','#9cf0d1'], ['tasks','Responsibility','tasks','#b6a2f5'],
 ['captures','Document','vault','#a5c7ff'], ['transactions','Expense','money','#eac485'],
 ['obligations','Obligation','money','#f3a185'], ['payments','Payment','payments','#f6cd83'],
 ['contacts','Contact','graph','#eface1'],['entities','Entity','context','#99dee7']
];

export function workspaceGraph(state) {
 const nodes = new Map([['root',{id:'root',label:state.settings.displayName||'You',category:'Profile',route:'settings'}]]);
 const links = new Map();
 const edges = [];
 const subjectKeys=new Map((state.entities||[]).filter(entity=>entity.kind==='Subject').map(entity=>[entity.name.trim().toLowerCase(),'entities/'+entity.id]));
 function connect(from,to,label,id) {
  if(from===to || !nodes.has(from) || !nodes.has(to)) return;
  const edge={from,to,label,id};
  edges.push(edge);
  for(const [a,b] of [[from,to],[to,from]]) {
   if(!links.has(a)) links.set(a,[]);
   links.get(a).push({node:nodes.get(b),edge});
  }
 }
 for(const [group,category,route,color] of groups) {
  for(const record of state[group]||[]) {
   if(!record.id) continue;
   const id=group+'/'+record.id;
   const kind=group==='entities'?record.kind:group==='events'?record.type:group==='tasks'?({notes:'Lecture notes',commitment:'Commitment',assignment:'Assignment',exam:'Exam',renewal:'Renewal / expiry',borrowed:'Borrowed item',pickup:'Repair collection'})[record.kind]:group==='obligations'&&record.direction==='incoming'?'Recovery':null;
   nodes.set(id,{id,group,label:record.title||record.name||category,category:kind||category,route:record.kind==='notes'?'study':route,color:record.status==='completed'||record.status==='resolved'?'#78dbc3':color,record});
   const subject=record.subject?.trim();
   if(['tasks','captures'].includes(group)&&subject) {
    const subjectId='subject/'+subject.toLowerCase();
    if(!subjectKeys.has(subject.toLowerCase())&&!nodes.has(subjectId)) nodes.set(subjectId,{id:subjectId,label:subject,category:'Subject',route:'study',color:'#aeb7ff'});
   }
  }
 }
 for(const node of nodes.values()) {
  const r=node.record;
  if(node.id!=='root') {
   const event=r?.eventId&&nodes.has('events/'+r.eventId);
   const subject=r?.subject?.trim();
   if(event) connect('events/'+r.eventId,node.id,'Event record');
   if(subject) connect(subjectKeys.get(subject.toLowerCase())||'subject/'+subject.toLowerCase(),node.id,'Subject');
   if(r?.personId)connect('contacts/'+r.personId,node.id,'Person involved');
   if(r?.completionSource)connect('captures/'+r.completionSource,node.id,'Completion evidence');
   if(r?.lectureId)connect('entities/'+r.lectureId,node.id,'Lecture work');
   if(r?.examId&&r.examGroup)connect(r.examGroup+'/'+r.examId,node.id,'Revision for examination');
   if(node.group==='entities'&&r.kind==='Lecture')for(const id of r.materials||[])connect(node.id,'captures/'+id,'Lecture material');
   if(!event&&!subject) connect('root',node.id,'Workspace record');
   if(node.group==='tasks')for(const prerequisite of r.dependsOn||[])connect('tasks/'+prerequisite,node.id,'Prerequisite for');
   if(r?.source) connect('captures/'+r.source,node.id,'Created from capture');
   if(node.group==='payments'&&r.obligationId) connect('obligations/'+r.obligationId,node.id,'Payment for obligation');
  }
 }
 for(const edge of state.relationships||[]) connect(edge.from,edge.to,edge.label,edge.id);
 return {nodes,edges,links};
}

export function relatedContext(graph, ids, depth=2) {
 const seen=new Set(ids), related=[];
 let frontier=ids.filter(id=>id!=='root');
 for(let level=0;level<depth&&frontier.length;level++){
  const next=[];
  for(const id of frontier)for(const link of graph.links.get(id)||[]){
   if(link.node.id==='root'||seen.has(link.node.id))continue;
   seen.add(link.node.id);
   next.push(link.node.id);
   related.push({...link,via:graph.nodes.get(id),distance:level+1});
  }
  frontier=next;
 }
 return related;
}

export function searchGraph(graph,query,category='') {
 const q=query.trim().toLowerCase();
 const primary=[], content=[];
 for(const node of graph.nodes.values()) {
  const r=node.record;
  if(!q||[node.label,node.category,r?.subject,r?.payee,r?.category,r?.model,r?.serial,...(Array.isArray(r?.aliases)?r.aliases:[])].some(value=>String(value||'').toLowerCase().includes(q)))primary.push(node);
  else if([r?.text,r?.reference,r?.description,...(Array.isArray(r?.labels)?r.labels:[])].some(value=>String(value||'').toLowerCase().includes(q)))content.push(node);
 }
 const matches=[...primary,...content];
 const related=q?relatedContext(graph,matches.map(node=>node.id)).map(link=>link.node):[];
 return [...matches,...related].filter(node=>!category||node.category===category);
}

export function suggestedLinks(graph,node) {
 const connected=new Set((graph.links.get(node.id)||[]).map(link=>link.node.id));
 const name=node.label.trim();
 if(name.length<4||!['contacts','events'].includes(node.group)) return [];
 const normalize=value=>String(value||'').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ')||'';
 const token=normalize(name);
 if(!token)return [];
 return [...graph.nodes.values()].filter(other=>other.id!==node.id&&!connected.has(other.id)&&other.record&&
  [other.label,other.record.payee].some(value=>(' '+normalize(value)+' ').includes(' '+token+' '))).slice(0,6);
}

export function saveRelationship(state,relationship) {
 const {nodes}=workspaceGraph(state);
 const {id,from,to}=relationship;
 const label=relationship.label.trim();
 if(!nodes.get(from)?.record||!nodes.get(to)?.record||from===to||!label||label.length>80) throw Error('Choose two different saved records and enter a label.');
 const edges=state.relationships??=[];
 if(edges.some(edge=>edge.id!==id&&((edge.from===from&&edge.to===to)||(edge.from===to&&edge.to===from)))) throw Error('These records already have a manual relationship.');
 state.relationships=[...edges.filter(edge=>edge.id!==id),{id,from,to,label}];
}
