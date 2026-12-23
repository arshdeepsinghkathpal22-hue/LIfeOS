import {api,createPDF,download,fileData,onAccountRequired,putState,uploadFile} from './api.js';
import {auditActions,changeReminder,executeRecognized,planActions,reminderAnchor,reminderClock,setAutomation,snoozeBase,transitionTask} from './action-engine.js';
import {acceptsAutomaticRule,applyCaptureRule,captureRuleDefaults,configuredRule,ruleSuggestions,updateReviewedSchedule} from './capture-rules.js';
import {MAX_PAGES,browserQR,canvasFile,correctedImage,defaults} from './capture-image.js';
import {recentCaptures} from './dashboard.js';
import {contextSuggestions,contextTimeline,entityKinds,mergeEntities,reconciliationSuggestions,reconcileIncoming,reviewContext,undoContext} from './context-engine.js';
import {addDays,clean,day,dueLabel,inr,paise,uid,useWorkspaceTimeZone,validVpa,workspaceClock} from './domain.js';
import {mountGraph} from './graph.js';
import {icon} from './icons.js';
import {permission,pushConfiguration,requestBrowserPermission,showBrowserNotification,subscribePush,syncPush,unsubscribePush} from './notification-client.js';
import {moneyMatches} from './financial-recognition.js';
import {mountStudio} from './pdf-studio.js';
import {recognize,recognizeDocumentPages} from './recognition.js';
import {actionSourceDigest,sameCapturedFiles} from './reminder-sources.js';
import {filterResponsibilities,responsibilityRows} from './responsibilities.js';
import {capturePurpose,parseSearchQuery,purposeLabels} from './search-commands.js';
import {ensureLectureTask,lectureMaterials,lectures,mergeLectures,reorderLectureMaterial,saveLecture,saveStudySubject,splitLecture,subjects} from './study-engine.js';
import {applyVoicePlan,parseVoiceCommand,planVoiceCommand} from './voice-commands.js';
import {saveRelationship,searchGraph,workspaceGraph} from './workspace-graph.js';

const root=document.querySelector('#app');
const modal=document.querySelector('#modal-root');
const toast=document.querySelector('#toast');
const routes={
 home:'Overview',capture:'Capture anything',inbox:'Smart Inbox',study:'Lecture captures',
 tasks:'Unfinished Business',money:'Bills & refunds',payments:'LifePay',vault:'LifeVault',
 graph:'LifeConnect',automations:'Automations',settings:'Settings','pdf-studio':'PDF Studio',context:'Personal Context'
};
const navLabels={capture:'Capture',tasks:'Responsibilities',study:'Coursework',vault:'LifeVault'};
let state,graph,view='home',account={},health={},filters={status:'open'},selectedNode='root',graphOffset=0,graphMode='3d',graphQuery='';
const collectionPages=new Map();
const graphs=new WeakMap();
const screenshots=new WeakSet();
const pageSize=30;
let lastActivityRequest=0;
let saveQueue=Promise.resolve(),disposeGraph,disposeModal,modalOpener,captureSession,pollTimer,sessionGeneration=0,activeSpeech;
const html=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const button=(label,action,style='secondary')=>`<button type="button" class="${style}" data-action="${html(action)}">${html(label)}</button>`;
const iconButton=(label,action,glyph,style='iconbtn')=>`<button type="button" class="${style}" data-action="${html(action)}" aria-label="${html(label)}" title="${html(label)}">${icon(glyph,18)}</button>`;
const input=(label,name,value='',type='text',extra='')=>`<label class="field">${html(label)}<input name="${name}" type="${type}" value="${html(value)}" ${extra}></label>`;
const submit=label=>`<button type="submit" class="primary">${html(label)}</button>`;
const fileUrl=item=>'/api/files/'+encodeURIComponent(item.id);
const post=(path,data={},method='POST')=>api(path,{method,body:JSON.stringify(data)});
const find=(group,id)=>state?.[group]?.find(record=>record.id===id);
const card=(title,body)=>`<section class="panel"><div class="panel-head"><h2>${html(title)}</h2></div>${body}</section>`;
const empty=message=>`<p class="muted">${html(message)}</p>`;

function notify(message,error=false){
 toast.textContent=message;
 toast.className=error?'toast error':'toast';
 toast.style.display='block';
 setTimeout(()=>{if(toast.textContent===message)toast.style.display='none'},4000);
}
function close(restoreFocus=true){
 const opener=modalOpener;
 modalOpener=undefined;
 disposeModal?.();disposeModal=undefined;captureSession=undefined;
 modal.innerHTML='';root.inert=false;
 document.body.style.overflow='';
 if(restoreFocus&&opener?.isConnected)opener.focus();
}
function show(title,body){
 const opener=modalOpener||document.activeElement;
 close(false);
 modalOpener=opener;
 modal.innerHTML=`<div class="overlay"><section class="modal" role="dialog" aria-modal="true" aria-label="${html(title)}" tabindex="-1"><header class="modal-head"><h2>${html(title)}</h2>${button('Close dialog','close')}</header><div class="modal-body">${body}</div></section></div>`;
 root.inert=true;document.body.style.overflow='hidden';
 (modal.querySelector('[autofocus]')||modal.querySelector('.modal'))?.focus();
}
function form(id,operation,scope=modal){
 const element=scope.querySelector('#'+id);
 element?.addEventListener('submit',async event=>{
  event.preventDefault();
  const control=element.querySelector('[type=submit]');
  if(control?.disabled)return;
  const values=Object.fromEntries(new FormData(element));
  if(control)control.disabled=true;
  try{await operation(values,element)}catch(error){notify(error.message,true)}
  finally{if(control?.isConnected)control.disabled=false}
 });
}
function persist(update){
 const generation=sessionGeneration;
 const operation=saveQueue.catch(()=>{}).then(async()=>{
  if(generation!==sessionGeneration||!state)throw Error('Sign in again before saving.');
  const previous=state;
  const draft=structuredClone(previous);
  const result=update(draft);
  auditActions(previous,draft);
  await putState(draft);
  if(state===previous)state=draft;
  return result;
 });
 saveQueue=operation;
 return operation;
}
async function change(update,message){
 const result=await persist(update);
 close();render();
 if(message)notify(message);
 return result;
}

function accountPage(register=false){
 const registrationAllowed=account.registrationAllowed!==false;
 register=register&&registrationAllowed;
 collectionPages.clear();
 sessionGeneration++;
 close();disposeGraph?.();disposeGraph=undefined;state=undefined;graph=undefined;
 clearInterval(pollTimer);pollTimer=undefined;
 root.innerHTML=`<main class="loading-view">${card(register?'Create a LifeOS account':'Sign in to LifeOS',
  `<form id="account-form">${input('Account name','username','','text','required')}${input('Password','password','','password','required')}${submit(register?'Create account':'Sign in')}</form>`+
  (registrationAllowed?button(register?'Back to sign in':'Create account',register?'login-form':'register-form'):''))}</main>`;
 form('account-form',async values=>{await post('/account/'+(register?'register':'login'),values);await initialize()},root);
}
async function initialize(){
 try{
  account=await api('/account');
  if(account.required&&!account.username){accountPage();return}
  [state,health]=await Promise.all([api('/state'),api('/health')]);
  if(!state){
   state=clean();
   try{await putState(state)}
   catch(error){if(error.status!==409)throw error;state=await api('/state');if(!state)throw error}
  }
  state.settings={...clean().settings,autoNotes:false,...state.settings};
  render();
  if(!pollTimer&&(health.scheduler||account.username)){
   if(health.scheduler)syncPush().catch(()=>{});
   pollTimer=setInterval(async()=>{
    try{
     if(account.username&&!(await api('/account')).username){accountPage();return}
     if(health.scheduler)await pollNotifications();
    }catch{}
   },15000);
  }
  const deepLink=typeof location==='undefined'?'':new URLSearchParams(location.search).get('notification');
  if(deepLink&&/^[a-f0-9]{32}$/.test(deepLink)){
   history.replaceState(null,'',location.pathname);
   notificationsPage('history',deepLink).catch(error=>notify(error.message,true));
  }
 }catch(error){
  root.innerHTML=`<main class="loading-view">${card('Workspace unavailable',empty(error.message)+button('Try again','retry'))}</main>`;
 }
}
onAccountRequired(()=>accountPage());

function captureRow(record){
 const preview=record.pages?.[0]?.original||record.attachment;
 const thumbnail=preview?.mime?.startsWith('image/')&&!record.protected&&!record.sensitive?.length?
  `<img class="document-thumb" loading="lazy" decoding="async" alt="" src="${html(fileUrl(preview))}?thumbnail=true">`:'';
 return `<article class="rowitem">${thumbnail}<div class="rowbody"><h3>${html(record.name)}</h3><p>${html(record.labels?.join(' · ')||'Saved capture')}</p></div>${button(record.reviewed?'Open':'Review','document:'+record.id)}</article>`;
}
function taskRow(row){
 const {record,group}=row;
 return `<article class="rowitem unfinished-row"><div class="rowbody"><h3>${html(record.title)}</h3><p>${html(dueLabel(record.due))} · ${html(record.status||'pending')}${record.repeat?` · Every ${record.repeat} days`:''}</p></div><div class="actions">`+
 (record.source?button('Original document','document:'+record.source):'')+
 (group==='tasks'?(row.open?button('Complete','complete:'+record.id):button('Reopen','task-reopen:'+record.id))+button('Edit','task-edit:'+record.id):'')+
 (group==='payments'?button('Review payment','payment:'+record.id)+(record.status==='scheduled'?button('Edit payment','edit-payment:'+record.id):''):'')+
 (group==='obligations'&&row.open?button('Confirm settlement','settle:'+record.id):'')+
 (row.eligible?button('Snooze','snooze:'+row.id)+button('Reschedule','schedule:'+row.id)+
  button(row.paused?'Enable reminders':'Disable reminders',(row.paused?'resume:':'disable:')+row.id):'')+
 '</div></article>';
}
function collection(records,renderRow,placeholder){
 return records.map(renderRow).join('')||empty(placeholder);
}
function pagedCollection(key,records,draw,action='collection-page:'){
 const last=Math.max(0,Math.ceil(records.length/pageSize)-1);
 const page=Math.min(collectionPages.get(key)||0,last);
 collectionPages.set(key,page);
 const start=page*pageSize;
 const navigation=last?`<nav class="actions" aria-label="Result pages">
  ${page>0?button('Previous page',action+'-1'):''}
  <span role="status">${start+1}–${Math.min(start+pageSize,records.length)} of ${records.length}</span>
  ${page<last?button('Next page',action+'1'):''}
 </nav>`:'';
 return draw(records.slice(start,start+pageSize))+navigation;
}
function vaultDocuments(){
 const groups=new Map(Object.entries(purposeLabels).map(([key,label])=>[key,{label,records:[]}]));
 for(const record of state.captures)groups.get(capturePurpose(record)).records.push(record);
 const ordered=[...groups.values()].flatMap(({label,records})=>records.map(record=>({label,record})));
 return pagedCollection('vault',ordered,items=>{
  const pageGroups=new Map();
  for(const {label,record} of items){
   if(!pageGroups.has(label))pageGroups.set(label,[]);
   pageGroups.get(label).push(record);
  }
  return [...pageGroups].map(([label,records])=>card(label,records.map(captureRow).join(''))).join('')||empty('No saved documents.');
 });
}
function content(){
 const rows=()=>responsibilityRows(state,graph);
 switch(view){
 case'home':{
  const today=day();
  return card('Today',collection(rows().filter(row=>row.open&&row.record.due===today).slice(0,8),taskRow,'No responsibilities due today.'))+
   card('Recent captures',collection(recentCaptures(state).slice(0,6),captureRow,'Your captures will appear here.'));
 }
 case'capture':return card('Import or capture',button('Start smart capture','capture','primary')+button('Create PDF from images','create-pdf')+button('Voice commands','voice'));
 case'inbox':return card('Awaiting review',pagedCollection('inbox',state.captures.filter(record=>!record.reviewed),
  records=>collection(records,captureRow,'You are all caught up.')));
 case'vault':return card('Saved documents',button('Lecture captures','nav:study')+vaultDocuments());
 case'study':return card('Notes and coursework',button('New lecture','new-lecture')+button('New subject','new-subject')+
  collection(lectures(state),item=>button(item.name,'lecture:'+item.id),'No lecture groups.')+
  pagedCollection('study',rows().filter(row=>['notes','assignment','exam'].includes(row.record.kind)),
   records=>collection(records,taskRow,'No coursework responsibilities.')));
 case'tasks':return `<form id="work-filters" class="panel studio-toolbar">${input('Search','query',filters.query,'search')}<label>Status<select name="status">${['open','all','pending','completed','paused','overdue'].map(value=>`<option${filters.status===value?' selected':''}>${value}</option>`).join('')}</select></label>${submit('Apply filters')}</form>`+
  `<div class="unfinished-list">${card('Responsibilities',button('New responsibility','new-task','primary')+
   pagedCollection('tasks',filterResponsibilities(rows(),filters),records=>collection(records,taskRow,'No responsibilities match.')))}</div>`;
 case'money':return card('Open follow-ups',pagedCollection('money',rows().filter(row=>row.group==='obligations'),
   records=>collection(records,taskRow,'No financial follow-ups.')));
 case'payments':return card('Payment drafts',button('Schedule payment','new-payment','primary')+pagedCollection('payments',rows().filter(row=>row.group==='payments'),
   records=>collection(records,taskRow,'No payment drafts.')));
 case'graph':return graphContent();
 case'automations':return card('Capture rules',button('Capture rules','rules')+button('Automation history','automation-history')+
  ruleSuggestions(state).map(({key,repeat})=>button(`Review suggested ${repeat}-day interval`,'rule-suggestion:'+key)).join('')+
  pagedCollection('automations',rows().filter(row=>row.recurring||row.record.automation),
   records=>collection(records,taskRow,'No recurring responsibilities.')));
 case'context':return card('Saved relationships',button('New entity','new-entity')+button('New relationship','new-relationship')+
  button('New life event','new-event')+button('Timeline','context-timeline')+
  button('Review decisions','context-decisions')+button('Merge matching entities','merge-entities')+button('Manage relationships','manage-relationships')+
  collection([...graph.nodes.values()].filter(node=>['entities','contacts','events'].includes(node.group)),node=>button(node.label,'node:'+node.id),'No saved people, events or entities.'));
 case'pdf-studio':return '<div id="pdf-studio"></div>';
 case'settings':return settingsContent();
 }
}
function render(){
 if(!state)return;
 disposeGraph?.();disposeGraph=undefined;
 useWorkspaceTimeZone(state.settings.reminderTimeZone||'');
 graph=graphs.get(state);
 if(!graph){
  graph=workspaceGraph(state);
  graphs.set(state,graph);
 }
 const hour=new Date().getHours();
 const title=view==='home'?`Good ${hour<12?'morning':hour<18?'afternoon':'evening'}, ${state.settings.displayName||'Friend'}.`:routes[view];
 const nav=Object.keys(routes).map(id=>`<button class="nav${view===id?' active':''}" data-action="nav:${id}" aria-current="${id===view?'page':'false'}">${html(navLabels[id]||routes[id])}</button>`).join('');
 document.documentElement?.setAttribute('data-theme',state.settings.theme==='light'?'light':'dark');
 root.innerHTML=`<div class="shell"><aside id="sidebar" class="sidebar"><div class="brand"><span class="brand-mark">${icon('Network')}</span>LifeOS</div><nav>${nav}</nav></aside><button class="menu-backdrop" aria-label="Close navigation" data-action="menu"></button><div id="workspace" class="content"><header class="topbar">
 <div class="topbar-left">${iconButton('Open menu','menu','Menu','iconbtn mobile-menu')}<button type="button" class="search" aria-label="Search your life" data-action="search">${icon('Search',18)}<span>Search your life</span><kbd>Ctrl K</kbd></button></div>
 <div class="topbar-right">${iconButton('Voice commands','voice','Mic','iconbtn header-voice')}${iconButton('Notifications','notifications','Bell')}${button('Capture','capture','header-capture primary')}</div>
 </header><main><div class="section-title"><h1>${html(title)}</h1></div>${content()}</main></div>
 <nav class="mobile-nav">${button('Home','nav:home')}${button('Tasks','nav:tasks')}${button('Capture','capture','mobcap')}${button('Graph','nav:graph')}</nav></div>`;
 if(view==='tasks')form('work-filters',values=>{filters=values;collectionPages.delete('tasks');render()},root);
 if(view==='settings')bindSettings();
 if(view==='pdf-studio'){
  const element=root.querySelector('#pdf-studio');
  if(element?.isConnected)mountStudio(element,{
   captures:state.captures,save:saveStudio,
   favorite:record=>change(draft=>{const item=draft.captures.find(c=>c.id===record.id);item.favorite=!item.favorite},'Updated favorite'),
   rename:record=>documentRename(record),
   remove:record=>confirmDelete(record)
  });
 }
 if(view==='graph'){
  form('graph-filters',values=>{graphQuery=values.query;graphMode=values.mode;graphOffset=0;render()},root);
  const canvas=root.querySelector('canvas');
  if(canvas?.isConnected){
   const center=graph.nodes.get(selectedNode)||graph.nodes.get('root');
   const neighbors=graphNeighbors(center).slice(graphOffset,graphOffset+30);
   disposeGraph=mountGraph(canvas,[center,...neighbors],node=>navigateGraph(node.id),{edges:graph.edges,mode:graphMode});
  }
 }
}

function graphNeighbors(center){
 const nodes=[...new Map((graph.links.get(center.id)||[]).map(link=>[link.node.id,link.node])).values()];
 if(!graphQuery.trim())return nodes;
 const matches=new Set(searchGraph(graph,graphQuery).map(node=>node.id));
 return nodes.filter(node=>matches.has(node.id));
}
function graphContent(){
 const center=graph.nodes.get(selectedNode)||graph.nodes.get('root');
 const neighbors=graphNeighbors(center);
 const options=[['3d','3D'],['2d','2D'],['lite','Lightweight']];
 return card(center.label,`<form id="graph-filters" class="studio-toolbar">${input('Filter relationships','query',graphQuery,'search')}
 <label>Display<select name="mode">${options.map(([mode,label])=>`<option value="${mode}"${mode===graphMode?' selected':''}>${label}</option>`).join('')}</select></label>${submit('Apply graph filters')}</form>
 <div class="graph-area"><canvas data-graph aria-label="LifeOS relationships"></canvas></div><div class="graph-links">`+
  button('Workspace','node:root')+(center.group==='captures'?button('Open document','document:'+center.record.id):'')+
  neighbors.slice(graphOffset,graphOffset+30).map(node=>button(node.label,'node:'+node.id)).join('')+'</div>'+
  (graphOffset?button('Previous connections','graph-page:-30'):'')+
  (graphOffset+30<neighbors.length?button('Next connections','graph-page:30'):''));
}
function navigateGraph(id){view='graph';selectedNode=id;graphOffset=0;graphQuery='';close();render()}

function settingsContent(){
 return card('Personal preferences',`<form id="settings-form">${input('Display name','displayName',state.settings.displayName,'text','required maxlength="40"')}
  <label>Appearance<select name="theme"><option value="dark">Dark</option><option value="light"${state.settings.theme==='light'?' selected':''}>Light</option></select></label>
 ${input('Default repeat interval (days)','interval',state.settings.interval,'number','id="settings-interval" required min="1" max="365"')}
  <label><input type="checkbox" name="autoNotes"${state.settings.autoNotes?' checked':''}> Automatically create notes reminders from clear captures</label>
  <label><input type="checkbox" name="weekly"${state.settings.weekly?' checked':''}> Enable recurring reminders for new notes</label>${submit('Save preferences')}</form>`)+
  card('Workspace data',button('Export records as JSON','export')+button('Security and privacy','privacy')+
   button('Notification preferences','notification-settings')+button('Storage usage','storage'));
}
function bindSettings(){
 form('settings-form',values=>change(draft=>{
  Object.assign(draft.settings,{displayName:values.displayName.trim(),theme:values.theme,interval:Number(values.interval),
   autoNotes:Boolean(values.autoNotes),weekly:Boolean(values.weekly)});
  try{localStorage.setItem('lifegraph-theme',values.theme)}catch{}
 },'Settings saved'),root);
}
function taskForm(record){
 show(record?'Edit responsibility':'New responsibility',`<form id="task-form">${input('Task title','title',record?.title,'text','required maxlength="160"')}
 ${input('Due date','due',record?.due||day(),'date','required')}${input('Local time','dueTime',record?.dueTime,'time')}
 ${input('Repeat every (days, 0 = once)','repeat',record?.repeat||0,'number','required min="0" max="365"')}
 <label><input type="checkbox" name="enabled"${!record||record.enabled?' checked':''}> Enable alerts</label>${submit('Save responsibility')}</form>`);
 form('task-form',values=>change(draft=>{
  const item=record?draft.tasks.find(t=>t.id===record.id):{id:uid(),kind:'task',status:'pending'};
  const originalDue=item.due;
  Object.assign(item,{title:values.title.trim(),due:values.due,dueTime:values.dueTime,repeat:Number(values.repeat),enabled:Boolean(values.enabled)});
  if(originalDue&&originalDue!==item.due&&item.reminderStart===originalDue)item.reminderStart=item.due;
  if(record&&['pending','in-progress'].includes(item.status)){
   if(values.enabled&&(record.reminderDisabled||record.recurrencePaused))changeReminder(draft,'tasks',item,'resume');
   if(!values.enabled&&record.enabled)changeReminder(draft,'tasks',item,'disable');
  }
  if(record?.source){
   const capture=draft.captures.find(value=>value.id===record.source);
   const reviewed=capture?.recognition?.reviewed;
   if(Array.isArray(reviewed)){
    const linked=reviewed.find(action=>action.recordId===item.id);
    if(linked)Object.assign(linked,{title:item.title,due:item.due,dueTime:item.dueTime});
   }
  }
  if(!record)draft.tasks.unshift(item);
 },'Responsibility saved'));
}

function openCapture(record){
 show(record?'Review captured item':'Smart capture',`<form id="capture-form">
 ${input('Capture name','name',record?.name,'text','id="f-name" maxlength="160"')}
 <label>Life event<select name="eventId" id="f-eventId" aria-label="Life event"><option value="">No linked event</option>
 ${state.events.map(item=>`<option value="${html(item.id)}"${item.id===record?.eventId?' selected':''}>${html(item.title)}</option>`).join('')}</select></label>
 <label class="uploadzone">Import photographs, screenshots or PDFs<input id="capture-file" type="file" multiple accept="image/*,application/pdf,text/plain"></label>
 <label><input type="checkbox" id="scan-defer"> Process later</label>
 ${button('Use camera','camera')}${button('Take photo','snap')}${navigator.mediaDevices?.getDisplayMedia?button('Capture shared screen','screen-capture'):''}<div id="camera-preview"></div>
 <p id="extract-status" role="status"></p><div class="scan-strip"></div><div id="capture-preview"></div><label class="field">Recognized text<textarea id="capture-text" name="text" rows="6">${html(record?.text)}</textarea></label>
 ${button('Detect purposes','analyze')}<div id="suggestions"></div>
 <div class="modal-foot">${button('Save for later','save-capture')}${button('Save & use voice','save-voice')}${submit('Save & apply actions')}</div></form>`);
 const session=captureSession={record,files:[],pages:[],actions:[],edits:new WeakMap(),operation:0};
 disposeModal=()=>{session.operation++;session.stream?.getTracks().forEach(track=>track.stop());session.previewUrls?.forEach(URL.revokeObjectURL)};
 modal.querySelector('#capture-file').addEventListener('change',event=>readCaptures([...event.target.files]));
 form('capture-form',()=>saveCapture(true));
 if(record){renderCaptureStrip(session);analyzeCapture()}
}
function renderCaptureStrip(session){
 const items=session.files.length?session.files.map(file=>({name:file.name})):
  (session.loadedPages||session.record?.pages||[]).map(page=>page.original);
 modal.querySelector('.scan-strip').innerHTML=items.map((item,index)=>button(item?.name||'Page '+(index+1),'capture-page:'+index)).join('');
 if(items.length)capturePagePreview(session,Math.min(session.selectedPage??items.length-1,items.length-1));
}
function capturePagePreview(session,index){
 const file=session.files[index];
 const page=(session.loadedPages||session.record?.pages||[])[index];
 if(!file&&!page?.original)return;
 session.selectedPage=index;
 session.previewUrls?.forEach(URL.revokeObjectURL);
 session.previewUrls=[];
 const mime=file?.type||page?.original?.mime||'';
 const url=file?URL.createObjectURL(file):fileUrl(page.original)+'?preview=true';
 if(file)session.previewUrls.push(url);
 const preview=modal.querySelector('#capture-preview');
 const enhanced=session.pages[index]?.enhanced;
 let enhancedUrl='';
 if(enhanced){enhancedUrl=URL.createObjectURL(enhanced);session.previewUrls.push(enhancedUrl)}
 else if(page?.enhanced)enhancedUrl=fileUrl(page.enhanced)+'?preview=true';
 preview.innerHTML=(mime.startsWith('image/')?`<img alt="Selected page" src="${html(url)}" style="max-width:100%;max-height:280px">`:
  mime==='application/pdf'?`<a href="${html(url)}" target="_blank" rel="noopener">Preview PDF</a>`:'')+
  (enhancedUrl?`<img alt="Enhanced page" src="${html(enhancedUrl)}" style="max-width:100%;max-height:280px">`:'')+
  (file?`<div class="actions">${file.type.startsWith('image/')?button('Edit image','edit-image:'+index):''}
   ${index>0?button('Move earlier','scan-move:-1'):''}${index===session.lastCameraIndex?button('Retake','retake'):''}${button('Remove','remove-file:'+index)}</div>`:'');
}
async function readCaptures(files){
 const session=captureSession;
 if(files.length>MAX_PAGES){notify(`Choose up to ${MAX_PAGES} files.`,true);return}
 const operation=++session.operation;
 session.files=files;session.pages=[];session.actions=[];
 const status=modal.querySelector('#extract-status');
 const output=modal.querySelector('#capture-text');
 status.textContent='Reading files…';session.busy=true;
 const deferred=modal.querySelector('#scan-defer').checked;
 renderCaptureStrip(session);
 try{
  for(const file of files){
   const data=await fileData(file);
   const edit=session.edits.get(file);
   const enhanced=edit?await canvasFile(await correctedImage(file,edit),file.name.replace(/\.[^.]+$/,'')+'-edited.jpg'):null;
   const analyzed=enhanced?await fileData(enhanced):data;
   const result=deferred?{}:await post('/extract',analyzed);
   const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),
    value=>value.toString(16).padStart(2,'0')).join('');
   if(operation!==session.operation)return;
   const qr=deferred?'':result.qr||await browserQR(file).catch(()=>null);
   if(operation!==session.operation)return;
   session.pages.push({digest,enhanced,edit,pending:deferred,text:result.text||'',qr:typeof qr==='string'?qr:result.qr||'',pdfPages:result.pages||[],
    warnings:result.warnings||[],sensitive:result.sensitive||[],data});
  }
  output.value=session.pages.map(page=>page.text).filter(Boolean).join('\n\n');
  if(!modal.querySelector('#image-edit-form'))renderCaptureStrip(session);
  status.textContent=deferred?'Ready to save for later.':session.pages.some(page=>page.qr)?'QR detected':
   session.pages.flatMap(page=>page.warnings).join(' ')||'Review the extracted information.';
  analyzeCapture();
 }catch(error){if(operation===session.operation)status.textContent=error.message}
 finally{if(operation===session.operation)session.busy=false}
}
async function processSavedCapture(){
 const session=captureSession;
 const pages=session.record?.pages||[];
 if(session.files.length||!pages.some(page=>page.pending)){analyzeCapture();return}
 const status=modal.querySelector('#extract-status');
 status.textContent='Reading saved pages…';session.busy=true;
 try{
  const processed=[];
  for(const page of pages){
   if(!page.pending){processed.push(page);continue}
   const attachment=page.enhanced||page.original;
   const response=await fetch(fileUrl(attachment));
   if(!response.ok)throw Error('Could not load the saved original.');
   const file=new File([await response.blob()],attachment.name,{type:attachment.mime});
   const report=await post('/extract',await fileData(file));
   processed.push({...page,pending:false,text:report.text||'',pdfPages:report.pages||[],qr:report.qr||''});
  }
  if(captureSession!==session)return;
  session.loadedPages=processed;
  modal.querySelector('#capture-text').value=processed.map(page=>page.text).filter(Boolean).join('\n\n');
  status.textContent='Review the extracted information.';analyzeCapture();
 }finally{session.busy=false}
}
function analyzeCapture(){
 const session=captureSession;
 if(!session)return;
 const text=modal.querySelector('#capture-text').value;
 session.analyzedText=text;
 const pages=session.pages.length?session.pages:session.loadedPages||session.record?.pages||[];
 const originalText=session.pages.length||session.loadedPages?pages.map(page=>page.text).filter(Boolean).join('\n\n'):session.record?.text;
 const context={settings:state.settings,workspace:state,document:true};
 const reports=text===originalText&&pages.length?pages.flatMap((page,index)=>{
  const recognized=page.pdfPages?.length?recognizeDocumentPages(page.pdfPages,context):[recognize(page.text,{...context,qr:page.qr})];
  return recognized.map(report=>({...report,actions:report.actions.map(action=>({...action,page:index+1}))}));
 }):[recognize(text,context)];
 session.labels=[...new Set(reports.flatMap(report=>report.categories))];
 session.actions=planActions(reports.flatMap(report=>report.actions),{settings:state.settings})
  .map(action=>applyCaptureRule({...action,sourceDigest:actionSourceDigest(pages,action.page)},state.settings));
 const suggestions=modal.querySelector('#suggestions');
 const automatic=session.actions.some(action=>acceptsAutomaticRule(state.settings,action));
 const completion=reconciliationSuggestions(state,{text},graph);
 suggestions.innerHTML=(completion.length?'<p>Possible completion evidence. Review the matching obligation after saving.</p>':'')+
  (automatic?'<p>This rule can create a reminder automatically when saving.</p><label><input type="checkbox" id="capture-apply-rules" checked> Apply enabled automatic rules when saving for later</label>':'')+
  collection(session.actions,(action)=>`<section class="suggestion"><h3>${html(action.label)}</h3>
  <label><input type="checkbox" data-key="selected"${action.selected?' checked':''}> Apply this action</label>
  <p>${html(action.confidence)}${action.pdfPage?' · PDF page '+action.pdfPage:''}</p>
  ${moneyMatches(state,action).some(match=>match.definite)?'<p>Existing action will be reused: a matching financial record was found.</p>':''}
  ${action.missing?.length?empty(action.missing.join(' ')):''}
  ${input('Title','title',action.title,'text','data-key="title"')}${input('Due date','due',action.due,'date','data-key="due"')}
  ${input('Local time','dueTime',action.dueTime,'time','data-key="dueTime"')}
  ${['payment','obligation','expense'].includes(action.kind)?input('Amount','amount',action.amount?action.amount/100:'','number','step=".01" min=".01" data-key="amount"'):''}
  ${action.kind==='payment'?input('Recipient','payee',action.payee,'text','data-key="payee"')+input('UPI ID','vpa',action.vpa,'text','data-key="vpa"'):''}</section>`,
  'No actionable information found. You can save the original for later.');
}
async function saveCapture(apply){
 const session=captureSession;
 if(!session||session.saving||session.busy)return;
 const captureForm=modal.querySelector('#capture-form');
 const values=new FormData(captureForm);
 const text=String(values.get('text')||'').trim();
 if(!text&&!session.files.length&&!session.record)throw Error('Add a file or some text.');
 if(session.files.length!==session.pages.length)throw Error('Some files could not be read. Choose the files again.');
 if(sameCapturedFiles(state,session.pages,session.record?.id))throw Error('These originals are already saved. Open the existing capture.');
 if(session.analyzedText!==(values.get('text')||'')){
  analyzeCapture();
  if(apply)throw Error('The text changed. Review the new suggestions before applying.');
 }
 const edited=[...modal.querySelectorAll('.suggestion')].map((section,i)=>{
  const action=session.actions[i];
  const field=key=>section.querySelector('[data-key="'+key+'"]');
  const result={...action,title:field('title').value.trim(),due:field('due').value,dueTime:field('dueTime').value};
  if(field('amount'))result.amount=paise(field('amount').value);
  if(field('payee')){result.payee=field('payee').value.trim();result.vpa=field('vpa').value.trim()}
  return {selected:field('selected').checked,proposal:result.kind==='payment'?result:updateReviewedSchedule(action,result,state.settings)};
 });
 const selected=apply?edited.filter(item=>item.selected).map(item=>item.proposal):
  modal.querySelector('#capture-apply-rules')?.checked?session.actions.filter(action=>acceptsAutomaticRule(state.settings,action)):[];
 if(apply&&!selected.length)throw Error('Select an action to apply, or save the source for later.');
 session.saving=true;
 const added=[];
 try{
  const pages=session.files.length?[]:session.loadedPages||session.record?.pages||[];
  for(const [index,file] of session.files.entries()){
   const page=session.pages[index];
   const original=await uploadFile(file,page.data,screenshots.has(file)?'screenshot':'imported');
   added.push(original);
   const enhanced=page.enhanced?await uploadFile(page.enhanced,undefined,'enhanced'):undefined;
   if(enhanced)added.push(enhanced);
   pages.push({original,enhanced,digest:page.digest,edit:page.edit,pending:page.pending,text:page.text,qr:page.qr,pdfPages:page.pdfPages});
  }
  if(session!==captureSession)throw Error('Capture closed before saving.');
  return await change(draft=>{
   const id=session.record?.id||uid();
   if(sameCapturedFiles(draft,pages,id))throw Error('These originals are already saved.');
   const data={...session.record,id,name:String(values.get('name')||'').trim()||session.files[0]?.name||text.slice(0,80),
    text,created:session.record?.created||day(),labels:session.labels||[],reviewed:apply||Boolean(session.record?.reviewed),eventId:values.get('eventId')||'',
    attachment:pages[0]?.original||session.record?.attachment,pages,
    sensitive:session.files.length?session.pages.flatMap(page=>page.sensitive):session.record?.sensitive||[]};
   const existing=draft.captures.findIndex(record=>record.id===id);
   if(existing<0)draft.captures.unshift(data);else draft.captures[existing]=data;
   const reviewed=[...(data.recognition?.reviewed||[])];
   const automationRuns=[...(data.automationRuns||[])];
   for(const proposal of selected){
    const {record,created}=executeRecognized(draft,proposal,{source:id,eventId:data.eventId,authorization:apply?'review':'auto-rule'});
    if(created)reviewed.push({recordId:record.id,kind:proposal.kind,title:record.title,due:record.due,
     dueTime:record.dueTime,page:proposal.page,pdfPage:proposal.pdfPage});
    if(proposal.ruleId)automationRuns.push({at:new Date().toISOString(),ruleId:proposal.ruleId,recordId:record.id,
     title:record.title,status:created?'Created':'Reused'});
   }
   if(reviewed.length)data.recognition={...data.recognition,reviewed};
   if(automationRuns.length)data.automationRuns=automationRuns;
   return id;
  },'Capture saved');
 }catch(error){
  await Promise.allSettled(added.map(item=>api('/files/'+encodeURIComponent(item.id),{method:'DELETE'})));
  throw error;
 }finally{session.saving=false}
}
async function startCamera(){
 const session=captureSession;
 if(!session||session.stream)return;
 if(!navigator.mediaDevices?.getUserMedia)throw Error('Camera unavailable. Use the file picker.');
 let stream;
 try{stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false})}
 catch{throw Error('Camera access is unavailable. Check browser permissions or import a file.')}
 if(session!==captureSession){stream.getTracks().forEach(track=>track.stop());return}
 session.stream=stream;
 const video=document.createElement('video');
 video.autoplay=true;video.playsInline=true;video.muted=true;video.srcObject=stream;
 modal.querySelector('#camera-preview').replaceChildren(video);
}
async function takePhoto(){
 const video=modal.querySelector('#camera-preview video');
 if(!video?.videoWidth)throw Error('Wait for the camera preview or import a file.');
 const canvas=document.createElement('canvas');
 canvas.width=video.videoWidth;canvas.height=video.videoHeight;
 canvas.getContext('2d').drawImage(video,0,0);
 const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',0.95));
 if(!blob)throw Error('The photograph could not be captured.');
 const session=captureSession;
 if(!session)return;
 const files=[...session.files];
 const index=session.retakeIndex??files.length;
 files[index]=new File([blob],'Camera capture.jpg',{type:blob.type});
 delete session.retakeIndex;session.lastCameraIndex=index;session.selectedPage=index;
 await readCaptures(files);
}
async function captureScreen(){
 const session=captureSession;
 if(!navigator.mediaDevices?.getDisplayMedia)throw Error('Screen sharing is unavailable. Import a screenshot instead.');
 const stream=await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});
 try{
  const video=document.createElement('video');
  video.muted=true;video.srcObject=stream;
  await video.play();
  if(captureSession!==session)return;
  const canvas=document.createElement('canvas');
  canvas.width=video.videoWidth;canvas.height=video.videoHeight;
  canvas.getContext('2d').drawImage(video,0,0);
  const screenshot=await canvasFile(canvas,'Shared screen.jpg');
  screenshots.add(screenshot);
  await readCaptures([...session.files,screenshot]);
 }finally{stream.getTracks().forEach(track=>track.stop())}
}
function editImage(index){
 const session=captureSession;
 const file=session.files[index];
 if(!file?.type.startsWith('image/'))return;
 const edit=session.edits.get(file)||defaults();
 const target=modal.querySelector('#capture-preview');
 target.innerHTML=`<section id="image-edit-form"><h3>Edit ${html(file.name)}</h3>
 <label>Rotate<select name="angle">${[0,90,180,270].map(angle=>`<option${angle===edit.angle?' selected':''}>${angle}</option>`).join('')}</select></label>
 <button id="rotate-page" type="button" class="secondary">Rotate right</button>
 <label>Color<select name="mode" data-edit="mode">${['color','gray','document'].map(mode=>`<option${mode===edit.mode?' selected':''}>${mode}</option>`).join('')}</select></label>
 <fieldset><legend>Crop corner coordinates (%)</legend>${edit.quad.map((point,i)=>input(`Corner ${Math.floor(i/2)+1} ${i%2?'Y':'X'}`,'point'+i,point,'number','min="0" max="100" required')).join('')}</fieldset>
 <button id="keep-enhanced-page" type="button" class="primary">Keep enhanced copy</button></section>`;
 target.querySelector('#rotate-page').addEventListener('click',()=>{
  const angle=target.querySelector('[name="angle"]');
  angle.value=String((Number(angle.value)+90)%360);
 });
 target.querySelector('#keep-enhanced-page').addEventListener('click',()=>{
  const editor=target.querySelector('#image-edit-form');
  const values=Object.fromEntries([...editor.querySelectorAll('[name]')].map(control=>[control.name,control.value]));
  session.edits.set(file,{...edit,angle:Number(values.angle),mode:values.mode,quad:edit.quad.map((_,i)=>Number(values['point'+i]))});
  readCaptures(session.files).catch(error=>notify(error.message,true));
 });
}

async function showDocument(record){
 if(!record)throw Error('Document unavailable.');
 let details=record;
 if(record.protected){
  try{details=await api('/vault/'+encodeURIComponent(record.id))}
  catch(error){if(error.status!==403)throw error;return vaultAction(record,'unlock')}
 }
 const items=(details.pages||[]).map(page=>page.original).filter(Boolean);
 if(!items.length&&details.attachment)items.push(details.attachment);
 const first=items[0];
 const preview=first?.mime?.startsWith('image/')?`<img loading="lazy" alt="Document preview" style="max-width:100%" src="${html(fileUrl(first))}?preview=true">`:
  first?.mime==='application/pdf'?`<iframe title="Document preview" width="100%" height="320" src="${html(fileUrl(first))}?preview=true"></iframe>`:'';
 const enhanced=(details.pages||[]).map(page=>page.enhanced).filter(Boolean);
 show(details.name||record.name,`${details.sensitive?.length?'<p>Sensitive information was hidden during extraction.</p>':''}${preview}<div class="actions">${items.map((item,i)=>`<a class="secondary" href="${html(fileUrl(item))}">Original page ${i+1}</a>`).join('')}
 ${enhanced.map(item=>`<a class="secondary" href="${html(fileUrl(item))}">Enhanced</a>`).join('')}
 ${items.length&&items.every(item=>item.mime?.startsWith('image/'))?button('Download session PDF','session-pdf:'+record.id):''}</div>
 ${details.text?`<pre class="muted">${html(details.text)}</pre>`:''}${button('Review & edit','review:'+record.id)}${button('Voice about this document','voice-document:'+record.id)}
 ${button('Related records','node:captures/'+record.id)}
 ${!record.protected?button('Correct category','correct-category:'+record.id):''}
 ${!record.protected&&contextSuggestions(state,record,graph).length?button('Review suggested relationships','review-links:'+record.id):''}
 ${account.username&&account.vaultConfigured?button(record.protected?'Unprotect document':'Protect document',(record.protected?'unprotect:':'protect:')+record.id):''}
 ${record.protected?button('Lock vault','lock-vault'):''}
 ${record.protected?'':reconciliationSuggestions(state,record,graph).map(match=>button('Review repayment','repay:'+record.id+'/'+match.id)).join('')}
 ${button('Delete document','delete-document:'+record.id)}`);
}
function categoryForm(record){
 if(!record||record.protected)throw Error('Choose an unlocked document.');
 show('Correct category',`<form id="category-form"><label>Category<select name="purpose">
 ${Object.entries(purposeLabels).map(([value,label])=>`<option value="${value}"${capturePurpose(record)===value?' selected':''}>${html(label)}</option>`).join('')}
 </select></label>${submit('Save category')}</form>`);
 form('category-form',values=>change(draft=>{draft.captures.find(item=>item.id===record.id).purposeOverride=values.purpose},'Document category updated'));
}
async function sessionPdf(record){
 const details=record.protected?await api('/vault/'+encodeURIComponent(record.id)):record;
 const images=(details.pages||[]).map(page=>page.enhanced||page.original).filter(Boolean);
 if(!images.length&&details.attachment)images.push(details.attachment);
 const files=await Promise.all(images.map(async item=>{
  if(!item.mime?.startsWith('image/'))throw Error('PDF export requires an image-only session.');
  const response=await fetch(fileUrl(item));
  if(!response.ok)throw Error('Could not load a session image.');
  return fileData(new File([await response.blob()],item.name,{type:item.mime}));
 }));
 download(await createPDF(files),'lifeos-session.pdf');
}
function vaultAction(record,operation){
 if(!record)throw Error('Document unavailable.');
 const title={unlock:'Unlock document',protect:'Protect document',unprotect:'Unprotect document'}[operation];
 show(title,`<form id="vault-form">${input('Password','password','','password','required autocomplete="current-password"')}${submit('Unlock')}</form>`);
 form('vault-form',async values=>{
  await post('/account/verify',values);
  if(operation==='unlock'){await showDocument(record);return}
  await post('/vault/'+encodeURIComponent(record.id)+'/'+operation);
  state=await api('/state');close();render();notify('Document protection updated');
 });
}
function confirmDelete(record){
 show('Delete document',`<p>Delete ${html(record.name)}? Linked responsibilities will be retained.</p><form id="delete-form">${submit('Delete document')}</form>`);
 form('delete-form',async()=>{
  await api('/captures/'+encodeURIComponent(record.id),{method:'DELETE'});
  state=await api('/state');close();render();notify('Document deleted');
 });
}
function documentRename(record){
 show('Rename document',`<form id="rename-form">${input('Name','name',record.name,'text','required maxlength="160"')}${submit('Save name')}</form>`);
 form('rename-form',values=>change(draft=>{draft.captures.find(c=>c.id===record.id).name=values.name.trim()},'Document renamed'));
}
async function saveStudio(result){
 const original=await uploadFile(result.file,undefined,'generated');
 try{
  const report=await post('/extract',await fileData(result.file));
  await change(draft=>{
   const id=uid();
   draft.captures.unshift({id,name:result.file.name,created:day(),reviewed:false,attachment:original,
    pages:[{original,text:report.text||'',pdfPages:report.pages||[]}],text:report.text||'',sensitive:report.sensitive||[]});
   for(const source of result.originIds||[])if(draft.captures.some(item=>item.id===source)){
    saveRelationship(draft,{id:uid(),from:'captures/'+id,to:'captures/'+source,label:'PDF source'});
   }
  },'PDF saved');
 }catch(error){await api('/files/'+encodeURIComponent(original.id),{method:'DELETE'}).catch(()=>{});throw error}
}
function pdfCreator(){
 show('Create PDF from images',`<form id="pdf-create-form"><label class="uploadzone">Choose photographs<input name="images" type="file" required multiple accept="image/*"></label>${submit('Create & download PDF')}</form>`);
 form('pdf-create-form',async(_values,element)=>{
  const files=[...element.elements.images.files];
  if(files.length>MAX_PAGES)throw Error(`Choose up to ${MAX_PAGES} images.`);
  download(await createPDF(await Promise.all(files.map(fileData))),'lifeos-capture.pdf');
 });
}
function search(){
 show('Search your life',`<form id="search-form">${input('Search documents and reminders','query','','search','id="search-input" autofocus maxlength="240"')}
 <details id="search-filters"><summary>Filters</summary><label>File type<select id="sf-type" name="type">
 <option value="">All file types</option><option value="pdf">PDF</option><option value="image">Images</option><option value="text">Text</option></select></label>
 <label>Status<select id="sf-status" name="status"><option value="">All statuses</option><option value="open">Open</option><option value="completed">Completed</option></select></label>
 <label>Payment status<select id="sf-payment" name="payment"><option value="">Any payment status</option><option value="pending">Pending</option><option value="resolved">Resolved</option><option value="unverified">Unverified</option></select></label>
 ${input('Deadline from','dueFrom','','date')}${input('Deadline through','dueTo','','date')}</details>
 ${submit('Search')}</form><div id="search-results" role="status"></div>`);
 const formElement=modal.querySelector('#search-form');
 let debounce, controller, pendingKey;
 disposeModal=()=>{clearTimeout(debounce);controller?.abort()};
 async function runSearch(values){
  clearTimeout(debounce);
  const request=parseSearchQuery(values.query);
  for(const key of ['type','status','payment','dueFrom','dueTo'])if(values[key])request.filters[key]=values[key];
  const key=JSON.stringify(request);
  if(key===pendingKey)return;
  controller?.abort();
  const active=new AbortController();
  controller=active;
  pendingKey=key;
  let results;
  try{({results}=await api('/search',{method:'POST',body:key,signal:active.signal}))}catch(error){
   if(active.signal.aborted||!formElement.isConnected)return;
   throw error;
  }finally{if(controller===active)pendingKey=undefined}
  if(!formElement.isConnected||active.signal.aborted)return;
  modal.querySelector('#search-results').innerHTML=collection(results,result=>{
   const [group,id]=result.key.split('/');
   const label=result.title||result.name||id;
   const snippet=html(result.snippet).replaceAll('\x02','<mark>').replaceAll('\x03','</mark>');
   return `<article class="search-card"><h3 class="search-record-title">${html(label)}</h3><p>${snippet}</p>${button(label,group==='captures'?'search-document:'+id:'node:'+result.key)}
    ${group==='captures'?button('Open original','document:'+id):''}</article>`;
  },'No saved records match.');
 }
 form('search-form',runSearch);
 formElement.addEventListener('input',()=>{
  clearTimeout(debounce);
  controller?.abort();
  pendingKey=undefined;
  debounce=setTimeout(()=>{if(formElement.isConnected)runSearch(Object.fromEntries(new FormData(formElement))).catch(error=>notify(error.message,true))},200);
 });
}
async function refreshNotifications(){
 return api('/notifications');
}
async function pollNotifications(){
 if(!state?.settings.browserNotifications||permission()!=='granted')return;
 const {events}=await post('/notifications/claim');
 await showBrowserNotification(events,id=>notificationsPage('history',id).catch(error=>notify(error.message,true)));
}
function notificationSettings(){
 const settings=state.settings;
 show('Notification preferences',`<form id="notification-form">
 ${input('Reminder time zone','reminderTimeZone',settings.reminderTimeZone,'text','placeholder="Example: Asia/Kolkata"')}
 ${input('Quiet hours start','quietStart',settings.quietStart,'time')}
 ${input('Quiet hours end','quietEnd',settings.quietEnd,'time')}
 ${input('Default snooze days','defaultSnoozeDays',settings.defaultSnoozeDays||1,'number','id="f-snooze" min="1" max="30" required')}
 ${input('Deadline reminder offsets','deadlineOffsets',(settings.deadlineOffsets||[]).join(','))}
 <label><input name="browserNotifications" type="checkbox"${settings.browserNotifications?' checked':''}> Show browser notifications</label>
 ${submit('Save preferences')}</form>
 ${button('Enable browser alerts','browser-alerts')}<p id="browser-permission" role="status"></p>
 ${button('Enable background push','enable-push')}${button('Disable background push','disable-push')}<p id="push-status" role="status"></p>`);
 const status=modal.querySelector('#push-status');
 pushConfiguration().then(configuration=>{if(status.isConnected)status.textContent=configuration.message||''}).catch(error=>{
  if(status.isConnected)status.textContent=error.message;
 });
 form('notification-form',async values=>{
  const browserNotifications=Boolean(values.browserNotifications);
  if(browserNotifications&&await requestBrowserPermission()!=='granted')throw Error('Allow browser notifications in browser settings first.');
  const deadlineOffsets=values.deadlineOffsets.trim()?values.deadlineOffsets.split(',').map(value=>Number(value.trim())):[];
  await change(draft=>Object.assign(draft.settings,{reminderTimeZone:values.reminderTimeZone.trim(),quietStart:values.quietStart,
   quietEnd:values.quietEnd,defaultSnoozeDays:Number(values.defaultSnoozeDays),deadlineOffsets,browserNotifications}),'Notification preferences saved');
 });
}
async function notificationsPage(tab='new',focused=''){
 const feed=await refreshNotifications();
 const upcoming=(feed.upcoming||[]).map(item=>({...item,id:null,recordId:item.id,title:find(item.group,item.id)?.title||'Reminder',source:find(item.group,item.id)?.source}));
 const responsibilities=responsibilityRows(state,graph,feed.today);
 const rowEvent=row=>({group:row.group,recordId:row.record.id,title:row.record.title,slot:row.record.due,state:row.record.status,source:row.record.source});
 const groups={
  new:feed.events.filter(event=>['delivered','missed'].includes(event.state)&&!event.readAt&&!event.dismissedAt),
  upcoming:upcoming.filter(item=>item.state==='scheduled'),
  overdue:responsibilities.filter(row=>row.overdue).map(rowEvent),
  snoozed:upcoming.filter(item=>item.state==='snoozed'),
  history:feed.events,
  completed:responsibilities.filter(row=>['completed','resolved'].includes(row.record.status)).map(rowEvent),
 };
 const tabs=[['new','New'],['upcoming','Upcoming'],['overdue','Overdue'],['snoozed','Snoozed'],['history','History'],['completed','Completed']];
 let items=groups[tab]||groups.new;
 const pageKey='notification:'+tab;
 if(focused){
  collectionPages.delete(pageKey);
  items=[...items.filter(item=>item.id===focused),...items.filter(item=>item.id!==focused)];
 }
 show('Notification Center',`<nav class="actions" aria-label="Notification views">${tabs.map(([value,label])=>button(`${label} (${groups[value].length})`,'notification-tab:'+value,value===tab?'primary':'secondary')).join('')}${button('Preferences','notification-settings')}</nav>`+
 card(tabs.find(([value])=>value===tab)?.[1]||'Notifications',pagedCollection(pageKey,items,records=>collection(records,event=>
  `<article class="unfinished-row rowitem"><div class="rowbody"><h3>${html(event.title)}</h3><p>${html(event.slot)} · ${html(({missed:'Recovered',dismissed:'Dismissed'})[event.state]||event.state)}</p></div>
  ${event.id?button('Dismiss','dismiss:'+event.id):''}${event.source?button('Open original','document:'+event.source):''}
  ${event.source&&find('captures',event.source)?.attachment?.mime==='application/pdf'?
   `<details><summary>Original source</summary><a href="${html(fileUrl(find('captures',event.source).attachment))}?preview=true">Preview original PDF</a></details>`:''}
  ${find(event.group,event.recordId)&&['pending','in-progress','scheduled'].includes(find(event.group,event.recordId).status)?
   button('Snooze','notification-snooze:'+event.group+'/'+event.recordId):''}
  ${event.group==='tasks'&&['pending','in-progress'].includes(find('tasks',event.recordId)?.status)?button('Complete','notification-complete:'+event.recordId):''}
  ${event.group==='obligations'&&find('obligations',event.recordId)?.status==='pending'?button('Confirm settlement','settle:'+event.recordId):''}
  ${event.group==='payments'?button('Review payment','payment:'+event.recordId):''}</article>`,
  'No notifications have been delivered.'),'notification-page:'+tab+':')));
}
function snooze(key,fromNotifications=false){
 const [group,id]=key.split('/');
 const record=find(group,id);
 const next=record?snoozeBase(state,group,record)||day():day();
 const date=addDays(next>day()?next:day(),state.settings.defaultSnoozeDays||1);
 show('Snooze reminder',`<form id="snooze-form">${input('Snooze until','date',date,'date','id="f-date" required')}${submit('Save snooze')}</form>`);
 form('snooze-form',async values=>{
  await reminderChange(key,'snooze',values.date);
  if(fromNotifications)await notificationsPage();
 });
}
function schedule(key){
 const [group,id]=key.split('/');
 const record=find(group,id);
 if(!record)throw Error('Responsibility unavailable.');
 const recurrence=record.automation?.recurrence||({0:'once',1:'daily',7:'weekly'}[record.repeat||0]||'custom');
 const options=group==='payments'?['once']:['once','daily','weekly','monthly','custom'];
 show('Reschedule reminder',`<form id="schedule-form">${input('Reminder date','due',reminderAnchor(record)||day(),'date','required')}
 ${input('Local reminder time','dueTime',reminderClock(record),'time')}
 <label>Recurrence<select name="recurrence">${options.map(value=>`<option${value===recurrence?' selected':''}>${value}</option>`).join('')}</select></label>
 ${input('Custom repeat days','repeat',record.repeat||1,'number','min="1" max="365"')}
 ${submit('Save reminder')}</form>`);
 form('schedule-form',values=>change(draft=>setAutomation(draft,group,id,{...values,repeat:Number(values.repeat),
  priority:record.priority||'auto',dependsOn:record.dependsOn||[],reminderOnly:true}),'Reminder rescheduled'));
}
function reminderChange(key,operation,date=''){
 const [group,id]=key.split('/');
 return change(draft=>changeReminder(draft,group,draft[group]?.find(item=>item.id===id),operation,{date}),'Reminder updated');
}
function settle(id){
 show('Confirm settlement',`<p>Record that you independently confirmed settlement of ${html(find('obligations',id)?.title)}.</p><form id="settle-form">${submit('Mark resolved')}</form>`);
 form('settle-form',()=>change(draft=>{
  const item=draft.obligations.find(record=>record.id===id);
  if(item?.status!=='pending')throw Error('This obligation is no longer open.');
  item.status='resolved';
 },'Settlement recorded'));
}
function repayment(captureId,id){
 const source=find('captures',captureId);
 const match=source&&reconciliationSuggestions(state,source,graph).find(item=>item.id===id);
 if(!match)throw Error('Repayment evidence no longer matches this obligation.');
 show('Review repayment',`<form id="context-repayment">
 ${input('Amount received','amount',match.amount?match.amount/100:'','number','min=".01" step=".01" required')}
 ${input('Transaction reference','reference',match.reference)}
 <label><input type="checkbox" name="confirmed" required> I independently confirmed receipt.</label>
 ${submit('Record manual repayment')}</form>`);
 form('context-repayment',values=>change(draft=>reconcileIncoming(draft,{id,captureId,
  amount:paise(values.amount),reference:values.reference,confirmed:Boolean(values.confirmed)}),'Repayment recorded'));
}
function paymentForm(initial={},editing=false){
 show('Schedule payment',`<form id="pay-form">
 ${input('Title','title',initial.title,'text','required')}${input('Recipient','payee',initial.payee,'text','required')}
 ${input('UPI ID','vpa',initial.vpa,'text','required')}${input('Amount','amount',initial.amount?initial.amount/100:'','number','required step=".01" min=".01"')}
 ${input('Payment date','due',initial.due||day(),'date','required')}${input('Local payment time','dueTime',initial.dueTime,'time','required')}
 <label><input type="checkbox" name="confirmed" required> I reviewed the recipient and amount.</label>
 <label id="separate-payment" hidden><input type="checkbox" name="confirmSeparate"> Save as a separate payment draft.</label>
 ${submit('Save payment schedule')}</form>`);
 form('pay-form',values=>change(draft=>{
  if(!values.confirmed||!validVpa(values.vpa))throw Error('Review the recipient, UPI ID and amount first.');
  const amount=paise(values.amount);
  if(!Number.isSafeInteger(amount)||amount<=0)throw Error('Enter a valid payment amount.');
  if(editing){
   const item=draft.payments.find(record=>record.id===initial.id);
   if(item?.status!=='scheduled')throw Error('Only a scheduled payment draft can be edited.');
   if(item.due!==values.due||item.dueTime!==values.dueTime){
    setAutomation(draft,'payments',item.id,{recurrence:'once',repeat:0,due:values.due,dueTime:values.dueTime,priority:item.priority||'auto'});
   }
   Object.assign(item,{title:values.title.trim(),payee:values.payee.trim(),vpa:values.vpa.trim(),amount});
   return;
  }
  executeRecognized(draft,{...initial,...values,confirmSeparate:Boolean(values.confirmSeparate),kind:'payment',amount,reference:initial.reference||''},
   {source:initial.source,authorization:'review'});
 },'Payment draft saved').catch(error=>{
  if(/possible duplicate/i.test(error.message))modal.querySelector('#separate-payment').hidden=false;
  throw error;
 }));
}
function paymentReview(record){
 if(!record)throw Error('Payment draft unavailable.');
 const pending=record.status==='scheduled';
 show('Review payment',`<p>${html(record.title)}</p><dl><dt>Recipient</dt><dd><strong>${html(record.payee)}</strong> · ${html(record.vpa)}</dd>
 <dt>Amount</dt><dd>${html(inr(record.amount))}</dd><dt>Status</dt><dd>${html(record.status)}</dd></dl>`+
 (pending?`<form id="handoff-form"><label><input id="verify-payment" type="checkbox" name="confirmed"> I confirm the reviewed recipient and amount.</label>
 ${submit('Open UPI app')}</form>`:'<p>Review the transaction independently in your payment provider.</p>')+
 (['scheduled','unverified'].includes(record.status)?button('Record manual confirmation','payment-status:'+record.id+'/resolved')+
  button('Cancel draft','payment-status:'+record.id+'/cancelled'):''));
 if(pending)form('handoff-form',async values=>{
  if(!values.confirmed)throw Error('Confirm the exact recipient and amount before opening a payment provider.');
  const reviewed=Object.fromEntries(['payee','vpa','amount','title','reference','due','dueTime'].map(key=>[key,record[key]??null]));
  const {uri}=await post('/payments/'+encodeURIComponent(record.id)+'/handoff',{...reviewed,confirmed:Boolean(values.confirmed)});
  if(typeof uri!=='string'||!uri.startsWith('upi://pay?'))throw Error('Payment provider link is unavailable.');
  state=await api('/state');render();
  show('Open payment provider',`<p>Authorize the payment in your UPI provider. The transaction remains unverified.</p><a class="primary" href="${html(uri)}">Open UPI app</a>`);
 });
}
function paymentStatus(id,status){
 if(!['resolved','cancelled'].includes(status))throw Error('Invalid payment draft status.');
 const label=status==='resolved'?'Record manual confirmation':'Cancel draft';
 const message=status==='resolved'?'Confirm that you independently checked this transaction. LifeOS records your report without verifying it.':
  'Cancel this draft and its reminder. This does not ask a provider to reverse any transaction.';
 show(label,`<p>${html(message)}</p><form id="payment-status-form"><label><input name="confirmed" type="checkbox" required> I confirm</label>${submit(label)}</form>`);
 form('payment-status-form',values=>change(draft=>{
  const record=draft.payments.find(item=>item.id===id);
  if(!values.confirmed||!['scheduled','unverified'].includes(record?.status))throw Error('This draft cannot be updated.');
  record.status=status;
  if(status==='resolved')record.resolution='manual';
 },'Payment draft updated'));
}
function voice(context){
 const supported=Boolean(window.SpeechRecognition||window.webkitSpeechRecognition);
 show('Voice commands',`<form id="voice-form"><label class="field">Command<textarea id="voice-input" name="command" required></textarea></label>
 <label>Source document<select id="voice-source" name="source"><option value="">No document selected</option>
 ${state.captures.map(item=>`<option value="${html(item.id)}"${context?.id===item.id?' selected':''}>${html(item.name)}</option>`).join('')}</select></label>
 <p id="voice-context-label">${html(find('captures',context?.id)?.name||'')}</p>
 <label>Speech language<select id="voice-language"><option value="english">English</option><option value="hindi">Hindi</option><option value="hinglish">Hinglish</option></select></label>
 <label><input id="voice-spoken" type="checkbox"${state.settings.voiceSpokenResponses?' checked':''}> Speak confirmation messages</label>
 <p id="voice-status" role="status">${supported?'Start the microphone to dictate. Your browser may process the audio remotely.':'Speech recognition is unavailable. Type a command instead.'}</p>
 <button type="button" class="voice-listen" data-action="microphone"${supported?'':' disabled'}>Start microphone</button>
 ${submit('Run command')}</form><div id="voice-result" role="status"></div>`);
 modal.querySelector('#voice-source').addEventListener('change',event=>{
  modal.querySelector('#voice-context-label').textContent=find('captures',event.target.value)?.name||'';
 });
 modal.querySelector('#voice-spoken').addEventListener('change',event=>{
  const checked=event.target.checked;
  persist(draft=>{draft.settings.voiceSpokenResponses=checked}).catch(error=>notify(error.message,true));
 });
 form('voice-form',values=>{
  const command=parseVoiceCommand(values.command);
  const plan=planVoiceCommand(state,graph,command,{context:values.source?{group:'captures',id:values.source}:context,time:workspaceClock().time});
  const result=modal.querySelector('#voice-result');
  renderVoicePlan(plan,result,command);
 });
}
function renderVoicePlan(plan,result,command){
 result.innerHTML=empty(plan.message||'Try a specific reminder or document search command.');
 if(plan.type==='open'){
  const [kind,...parts]=plan.action.split(':');
  const action=({pay:'payment','capture-detail':'document',resolve:'settle'})[kind]||kind;
  if(kind==='pay')paymentReview(find('payments',parts.join(':')));
  else result.innerHTML+=button(plan.label||'Open review',action+':'+parts.join(':'));
 }else if(plan.type==='choose'){
  result.innerHTML+=collection(plan.choices,choice=>`<button type="button" class="secondary" data-choice="${html(choice.group+'/'+choice.id)}">${html(choice.label||choice.id)}</button>`,'No choices available.');
  for(const control of result.querySelectorAll('[data-choice]'))control.addEventListener('click',()=>{
   const [group,id]=control.dataset.choice.split('/');
   const adjusted=command.intent==='pay'&&group==='payments'?{type:'open',action:'pay:'+id,message:'Review the recipient and amount before opening a UPI app.'}:
    planVoiceCommand(state,graph,command,{context:{group,id},time:workspaceClock().time});
   renderVoicePlan(adjusted,result,command);
  });
 }else if(plan.type==='results'){
  result.innerHTML+=collection(plan.items||[],item=>button(item.label||item.id,
   item.group==='captures'?'document:'+item.id:'node:'+item.group+'/'+item.id),'No matches.');
  if(command.category==='notes')result.innerHTML+=button('View coursework actions','view-coursework');
 }else if(plan.type==='paymentDraft'){
  result.innerHTML+=empty(plan.draft.payee+' · '+plan.draft.vpa)+button('Review payment schedule','voice-payment-preview');
  result.querySelector('[data-action="voice-payment-preview"]').addEventListener('click',event=>{
   event.stopPropagation();paymentForm(plan.draft);
  });
 }else if(plan.type==='confirm'){
  if(plan.source)result.innerHTML+=empty(plan.source.label||plan.source.id);
  if(plan.originalDeadline)result.innerHTML+=empty('Original deadline: '+plan.originalDeadline);
  result.innerHTML+=`<form id="voice-confirm">${input('Title','title',plan.title,'text')}
  ${input('Reminder date','date',plan.date,'date','id="voice-action-date"')}${input('Local time','dueTime',plan.dueTime,'time','id="voice-action-dueTime"')}
  <label>Recurrence<select id="voice-action-recurrence" name="recurrence">${['once','daily','weekly','monthly','custom'].map(value=>`<option${value===plan.recurrence?' selected':''}>${value}</option>`).join('')}</select></label>
  ${input('Repeat days','repeat',plan.repeat||0,'number','min="0" max="365"')}
  ${button('Cancel preview','cancel-voice-preview')}${submit(plan.operation==='complete'?'Confirm completion':'Confirm action')}</form>`;
  form('voice-confirm',async values=>{
   const repeat=Number(values.repeat);
   const message=await persist(draft=>applyVoicePlan(draft,plan,{...values,repeat,
    recurrence:values.recurrence},{time:workspaceClock().time}));
   render();result.textContent=message;
   if(state.settings.voiceSpokenResponses&&window.speechSynthesis&&window.SpeechSynthesisUtterance){
    window.speechSynthesis.speak(new window.SpeechSynthesisUtterance(message));
   }
  });
 }
}
function microphone(){
 const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
 if(!Speech)throw Error('Speech recognition unavailable. Type your command instead.');
 if(activeSpeech){activeSpeech.stop();return}
 if(!window.confirm('Allow your browser to process microphone audio for this command?'))return;
 const recognition=new Speech();
 const status=modal.querySelector('#voice-status'),control=modal.querySelector('.voice-listen');
 recognition.lang={english:'en-IN',hindi:'hi-IN',hinglish:'hi-IN'}[modal.querySelector('#voice-language').value];
 const reset=message=>{activeSpeech=undefined;control.textContent='Start microphone';control.classList.remove('listening');status.textContent=message};
 recognition.onstart=()=>{control.classList.add('listening');control.textContent='Stop microphone';status.textContent='Listening…'};
 recognition.onresult=event=>{const field=modal.querySelector('#voice-input');if(field)field.value=event.results[0][0].transcript};
 recognition.onerror=event=>reset(event.error==='not-allowed'?'Microphone access was denied. Type your command instead.':'Microphone unavailable. Type your command instead.');
 recognition.onend=()=>{if(activeSpeech===recognition)reset('Review the transcript before running the command.')};
 disposeModal=()=>{recognition.abort();activeSpeech=undefined};
 activeSpeech=recognition;
 recognition.start();
}
function ruleSettings(){
 const fields=Object.entries(captureRuleDefaults).map(([key,definition])=>{
  const rule=configuredRule(state.settings,key);
  const modes=key==='qr'?['review','off']:['review','automatic','off'];
  return `<fieldset><legend>${html(definition.label)}</legend>
  <label>Rule mode<select name="${key}-mode" id="rule-${key}-mode">${modes.map(mode=>`<option${mode===rule.mode?' selected':''}>${mode}</option>`).join('')}</select></label>
  ${input('Lead time (days)',key+'-lead',rule.lead,'number',`id="rule-${key}-lead" min="0" max="365" required`)}
  ${input('Repeat interval (days)',key+'-repeat',rule.repeat,'number','min="0" max="365" required')}
  ${input('Reminder time',key+'-time',rule.time,'time',`id="rule-${key}-time"`)}
  ${['departure','appointment'].includes(key)?input('Lead time for timed events (hours)',key+'-hours',rule.hours,'number','min="0" max="72" required'):''}
  </fieldset>`;
 }).join('');
 show('Capture rules',`<form id="rules-form">${fields}${submit('Save rules')}</form>`+
  card('Custom matches',button('Add custom rule','custom-rule')+
   collection(state.settings.customCaptureRules||[],rule=>button(rule.contains,'custom-rule:'+rule.id),'No custom rules.')));
 form('rules-form',async values=>{await persist(draft=>{
  draft.settings.captureRules=Object.fromEntries(Object.keys(captureRuleDefaults).map(key=>[key,{
   mode:values[key+'-mode'],lead:Number(values[key+'-lead']),repeat:Number(values[key+'-repeat']),
   hours:Number(values[key+'-hours']||0),time:values[key+'-time'],
  }]));
 });notify('Capture rules saved')});
}
function customRuleForm(record){
 const defaults={purpose:'bill',contains:'',mode:'review',lead:1,repeat:0,hours:0,time:''};
 const rule={...defaults,...record};
 show(record?'Edit custom capture rule':'Add custom capture rule',`<form id="custom-rule-form">
 <label>Purpose<select name="purpose">${Object.entries(captureRuleDefaults).map(([purpose,data])=>`<option value="${purpose}"${rule.purpose===purpose?' selected':''}>${html(data.label)}</option>`).join('')}</select></label>
 ${input('Text contains','contains',rule.contains,'text','required minlength="2" maxlength="100"')}
 <label>Rule mode<select name="mode">${['review','automatic','off'].map(mode=>`<option${mode===rule.mode?' selected':''}>${mode}</option>`).join('')}</select></label>
 ${input('Lead time (days)','lead',rule.lead,'number','min="0" max="365" required')}
 ${input('Repeat days','repeat',rule.repeat,'number','min="0" max="365" required')}
 ${input('Lead time for timed events (hours)','hours',rule.hours,'number','min="0" max="72" required')}
 ${input('Reminder time','time',rule.time,'time')}${submit('Save custom rule')}</form>`+
 (record?button('Remove custom rule','remove-custom-rule:'+record.id):''));
 form('custom-rule-form',values=>change(draft=>{
  if(values.purpose==='qr'&&values.mode==='automatic')throw Error('Payment QR drafts require explicit review.');
  const items=draft.settings.customCaptureRules??=[];
  const item={...values,contains:values.contains.trim(),id:record?.id||uid(),
   lead:Number(values.lead),repeat:Number(values.repeat),hours:Number(values.hours)};
  if(record)items[items.findIndex(value=>value.id===record.id)]=item;else items.push(item);
 },'Custom capture rule saved'));
}
function privacy(){
 show('Security and privacy',account.username?
  `<p>Signed in as ${html(account.username)}.</p>${button('Sign out','logout')}${button('Lock workspace','logout')}${button('Lock vault','lock-vault')}
  <form id="inactivity-form"><label>Lock after inactivity<select name="idleMinutes" aria-label="Lock after inactivity">
  ${[5,15,30].map(minutes=>`<option value="${minutes}"${Number(account.idleMinutes||30)===minutes?' selected':''}>${minutes} minutes</option>`).join('')}
  </select></label>${submit('Save inactivity preference')}</form>`:
  button('Create account','register-form'));
 if(account.username)form('inactivity-form',async values=>{
  await post('/account/preferences',{idleMinutes:Number(values.idleMinutes)},'PATCH');
  account=await api('/account');
  if(!account.username){accountPage();return}
  privacy();notify('Inactivity preference saved');
 });
}
function automaticReminder(workspace,capture,run){
 if(run.status!=='Created')return null;
 const matches=['tasks','obligations'].flatMap(group=>workspace[group].filter(record=>
  record.source===capture.id&&record.actionMeta?.ruleId===run.ruleId&&
  ['auto-rule','auto-notes'].includes(record.actionMeta.authorization)&&
  (run.recordId===record.id||!run.recordId&&record.title===run.title)
 ).map(record=>({group,record})));
 if(matches.length!==1)return null;
 const {group,record}=matches[0];
 if(record.status!=='pending'||record.reminderDisabled||record.recurrencePaused||group==='tasks'&&!record.enabled)return null;
 if(record.actionHistory?.some(entry=>entry.type!=='Created'))return null;
 return matches[0];
}
function automationHistory(){
 const runs=state.captures.filter(capture=>!capture.protected).flatMap(capture=>
  (capture.automationRuns||[]).map((run,index)=>({capture,run,index}))).sort((a,b)=>String(b.run.at).localeCompare(String(a.run.at)));
 show('Automation history',collection(runs,({capture,run,index})=>`<article class="rowitem"><div class="rowbody">
  <h3>${html(run.title||'Automatic reminder')}</h3><p>${html(capture.name)} · ${html(run.status)} · ${html(run.at)}</p></div>
  ${button('Open original','document:'+capture.id)}
  ${automaticReminder(state,capture,run)?button('Undo automatic reminder','undo-automation:'+capture.id+'/'+index):''}</article>`,'No automation runs recorded.'));
}
function confirmAutomationUndo(key){
 const [id,index]=key.split('/');
 const capture=find('captures',id);
 const run=capture?.automationRuns?.[Number(index)];
 if(!run||!automaticReminder(state,capture,run))throw Error('This automatic reminder is no longer eligible for undo.');
 show('Undo automatic reminder',`<p>Stop reminders for ${html(run.title)}. The source and responsibility will be kept.</p>
 <form id="undo-automation-form">${submit('Confirm undo')}</form>`);
 form('undo-automation-form',async()=>{
  await persist(draft=>{
   const source=draft.captures.find(item=>item.id===id);
   const entry=source?.automationRuns?.[Number(index)];
   const match=entry&&entry.at===run.at&&entry.title===run.title&&automaticReminder(draft,source,entry);
   if(!match)throw Error('This automatic reminder is no longer eligible for undo.');
   changeReminder(draft,match.group,match.record,'disable');
   entry.status='Undone';entry.undoneAt=new Date().toISOString();
  });
  render();automationHistory();notify('Automatic reminder undone');
 });
}
function ruleSuggestion(key){
 const suggested=ruleSuggestions(state).find(item=>item.key===key);
 if(!suggested)throw Error('This rule suggestion is no longer available.');
 show('Review rule suggestion',`<p>Use a ${suggested.repeat}-day interval for future ${html(captureRuleDefaults[key].label.toLowerCase())} captures?</p>
 <form id="rule-suggestion-form">${submit('Apply suggested interval')}</form>`);
 form('rule-suggestion-form',()=>change(draft=>{
  if(!ruleSuggestions(draft).some(item=>item.key===key&&item.repeat===suggested.repeat))throw Error('The suggestion changed.');
  draft.settings.captureRules={...draft.settings.captureRules,[key]:{...configuredRule(draft.settings,key),repeat:suggested.repeat}};
 },'Capture rule updated'));
}
function lectureForm(record){
 show(record?'Edit lecture':'New lecture',`<form id="lecture-form">
 ${input('Lecture name','name',record?.name,'text','required maxlength="160"')}
 ${input('Topic','topic',record?.topic)}${input('Date','date',record?.date||day(),'date','required')}
 <label>Subject<select name="subjectId"><option value="">No subject</option>
 ${subjects(state).map(item=>`<option value="${html(item.id)}"${item.id===record?.subjectId?' selected':''}>${html(item.name)}</option>`).join('')}</select></label>
 <fieldset><legend>Original captures</legend>${state.captures.map(item=>`<label><input type="checkbox" name="materials" value="${html(item.id)}"${record?.materials?.includes(item.id)?' checked':''}>${html(item.name)}</label>`).join('')}</fieldset>
 ${submit('Save lecture')}</form>`);
 form('lecture-form',(values,element)=>change(draft=>saveLecture(draft,{...values,id:record?.id,materials:new FormData(element).getAll('materials')}),'Lecture saved'));
}
function subjectForm(){
 show('New subject',`<form id="subject-form">${input('Subject name','name','','text','required')}${input('Course code','code')}${input('Semester','semester')}${input('Faculty','faculty')}${submit('Save subject')}</form>`);
 form('subject-form',values=>change(draft=>saveStudySubject(draft,values),'Subject saved'));
}
function lectureDetail(id){
 const lecture=lectures(state).find(item=>item.id===id);
 if(!lecture)throw Error('Lecture unavailable.');
 const materials=lectureMaterials(state,lecture);
 show(lecture.name,button('Edit lecture','edit-lecture:'+id)+button('Create or open notes responsibility','lecture-notes:'+id)+
  (materials.length>1?button('Split lecture','lecture-split:'+id):'')+
  (lectures(state).length>1?button('Merge lecture','lecture-merge:'+id):'')+
  collection(materials,item=>captureRow(item)+button('Move earlier','lecture-reorder:'+id+'/'+item.id),
   'No captures in this lecture.'));
}
function lectureSplit(id){
 const lecture=lectures(state).find(item=>item.id===id);
 if(!lecture)throw Error('Lecture unavailable.');
 show('Split lecture',`<form id="lecture-split-form">${input('New lecture name','name','','text','required')}
 <fieldset><legend>Move these captures to the new lecture</legend>${lectureMaterials(state,lecture).map(item=>
  `<label><input type="checkbox" name="materials" value="${html(item.id)}">${html(item.name)}</label>`).join('')}</fieldset>
 ${submit('Split lecture')}</form>`);
 form('lecture-split-form',(values,element)=>change(draft=>splitLecture(draft,id,new FormData(element).getAll('materials'),values.name),'Lecture split'));
}
function lectureMerge(id){
 const options=lectures(state).filter(item=>item.id!==id).map(item=>`<option value="${html(item.id)}">${html(item.name)}</option>`).join('');
 show('Merge lectures',`<form id="lecture-merge-form"><label>Move materials from<select name="source">${options}</select></label>
 <label><input type="checkbox" required> I confirm the selected lecture should be merged into this one.</label>${submit('Merge lectures')}</form>`);
 form('lecture-merge-form',values=>change(draft=>mergeLectures(draft,id,values.source),'Lectures merged'));
}
function entityForm(){
 show('New entity',`<form id="entity-form">${input('Name','name','','text','required maxlength="160"')}
 <label>Type<select name="kind">${entityKinds.map(kind=>`<option>${html(kind)}</option>`).join('')}</select></label>
 ${input('Aliases (comma separated)','aliases')}${submit('Save entity')}</form>`);
 form('entity-form',values=>change(draft=>{
  const name=values.name.trim();
  if(!name)throw Error('Enter a name.');
  (draft.entities??=[]).unshift({id:uid(),name,kind:values.kind,aliases:values.aliases.split(',').map(value=>value.trim()).filter(Boolean)});
 },'Entity saved'));
}
function eventForm(){
 show('New life event',`<form id="event-form">${input('Event title','title','','text','required maxlength="160"')}
 <label>Type<select name="type">${['Personal','Travel','Academic','Appointment'].map(type=>`<option>${type}</option>`).join('')}</select></label>
 ${input('Start date','date',day(),'date','required')}${input('End date','endDate','','date')}${submit('Save event')}</form>`);
 form('event-form',values=>change(draft=>{
  const title=values.title.trim();
  if(!title||values.endDate&&values.endDate<values.date)throw Error('Enter a title and a valid date range.');
  draft.events.unshift({...values,title,id:uid()});
 },'Life event saved'));
}
function relationshipForm(){
 const options=[...graph.nodes.values()].filter(node=>node.record)
  .map(node=>`<option value="${html(node.id)}">${html(node.label)} · ${html(node.category)}</option>`).join('');
 if(!options)throw Error('Save records before linking them.');
 show('New relationship',`<form id="relationship-form"><label>From<select name="from" aria-label="From">${options}</select></label><label>To<select name="to" aria-label="To">${options}</select></label>
 ${input('Relationship','label','','text','required maxlength="120"')}${submit('Save relationship')}</form>`);
 form('relationship-form',values=>change(draft=>saveRelationship(draft,{id:uid(),...values}),'Relationship saved'));
}
function reviewLinks(id){
 const record=find('captures',id);
 const candidates=contextSuggestions(state,record,graph);
 show('Review relationships',collection(candidates,proposal=>`<div class="rowitem"><div class="rowbody">
 <h3>${html(proposal.name)}</h3><p>${html(proposal.evidence)}</p></div>${button('Confirm','confirm-link:'+id+'/'+proposal.to)}
 ${button('Reject','reject-link:'+id+'/'+proposal.to)}</div>`,'No relationship suggestions.'));
}
function contextDecisions(){
 const entries=Object.entries(state.contextDecisions||{}).sort(([,a],[,b])=>String(b.at).localeCompare(String(a.at)));
 show('Relationship review decisions',collection(entries,([key,item])=>`<article class="rowitem"><div class="rowbody">
 <h3>${html(graph.nodes.get(item.from)?.label||'Document')} · ${html(item.name||item.label)}</h3>
 <p>${html(item.decision)} · ${html(item.evidence)}</p></div>${button('Undo review','undo-context:'+key)}</article>`,'No review decisions saved.'));
}
function contextTimelineForm(){
 const options=[...graph.nodes.values()].filter(node=>node.record).map(node=>
  `<option value="${html(node.id)}">${html(node.label)}</option>`).join('');
 const categories=[...new Set([...graph.nodes.values()].filter(node=>node.record).map(node=>node.category))].sort();
 show('Personal timeline',`<form id="timeline-form">
 <label>Related to<select name="focus"><option value="">All records</option>${options}</select></label>
 <label>Category<select name="category"><option value="">All categories</option>${categories.map(category=>`<option>${html(category)}</option>`).join('')}</select></label>
 ${input('From date','from','','date')}${input('Through date','to','','date')}${submit('Filter timeline')}</form><div id="timeline-results"></div>`);
 function draw(values={}){
  modal.querySelector('#timeline-results').innerHTML=collection(contextTimeline(state,graph,values),row=>
   `<article class="rowitem"><p>${html(row.date)} · ${html(row.label)}${row.amount?(' · '+html(inr(row.amount))):''}</p>
   ${button(row.node.label,'node:'+row.node.id)}</article>`,'No matching timeline entries.');
 }
 draw();form('timeline-form',draw);
}
function mergeEntityForm(){
 const choices=(state.entities||[]).filter(item=>!['Lecture','Subject'].includes(item.kind));
 const options=choices.map(item=>`<option value="${html(item.id)}">${html(item.name)} · ${html(item.kind)}</option>`).join('');
 if(choices.length<2)throw Error('Save two matching entities before merging.');
 show('Merge matching entities',`<form id="entity-merge-form">
 <p>Choose matching records. The retained record keeps the combined aliases and document links.</p>
 <label>Retain entity<select name="keep" aria-label="Retain entity">${options}</select></label>
 <label>Merge from<select name="drop" aria-label="Merge from">${options}</select></label>
 <label><input type="checkbox" name="confirmed" required> I compared the identifiers and confirmed these entities match.</label>
 ${submit('Merge entities')}</form>`);
 form('entity-merge-form',values=>change(draft=>{
  if(!values.confirmed)throw Error('Confirm that the entity identifiers match.');
  mergeEntities(draft,values.keep,values.drop);
  const old='entities/'+values.drop;
  for(const [key,item] of Object.entries(draft.contextDecisions||{})){
   if(item.from===old||item.to===old||item.relationshipId&&!draft.relationships.some(edge=>edge.id===item.relationshipId))
    delete draft.contextDecisions[key];
  }
 },'Entities merged'));
}
function manageRelationships(){
 show('Manage relationships',collection(state.relationships||[],edge=>
  `<article class="rowitem"><div class="rowbody"><h3>${html(edge.label)}</h3>
   <p>${html(graph.nodes.get(edge.from)?.label)} · ${html(graph.nodes.get(edge.to)?.label)}</p></div>
   ${button('Remove relationship','remove-relationship:'+edge.id)}</article>`,'No manually saved relationships.'));
}
function removeRelationship(id){
 const edge=state.relationships?.find(item=>item.id===id);
 if(!edge)throw Error('Relationship unavailable.');
 show('Remove relationship',`<p>Remove ${html(edge.label)}? Both records will be kept.</p><form id="remove-link-form">${submit('Confirm removal')}</form>`);
 form('remove-link-form',()=>change(draft=>{
  draft.relationships=(draft.relationships||[]).filter(item=>item.id!==id);
  for(const [key,item] of Object.entries(draft.contextDecisions||{}))if(item.relationshipId===id)undoContext(draft,key);
 },'Relationship removed'));
}
async function route(action){
 const [command,...parts]=action.split(':');
 const id=parts.join(':');
 switch(command){
 case'collection-page':
  if(collectionPages.has(view)&&(id==='-1'||id==='1')){
   collectionPages.set(view,Math.max(0,collectionPages.get(view)+Number(id)));
   render();
   const heading=root.querySelector('main h1');
   heading?.setAttribute('tabindex','-1');
   heading?.focus();
   window.scrollTo?.(0,0);
  }
  break;
 case'nav':if(Object.hasOwn(routes,id)){view=id;close();render();window.scrollTo?.(0,0)}break;
 case'retry':return initialize();
 case'menu':root.querySelector('#sidebar')?.classList.toggle('open');break;
 case'close':close();break;
 case'login-form':accountPage(false);break;
 case'register-form':accountPage(true);break;
 case'logout':await post('/account/logout');accountPage();break;
 case'lock-vault':await post('/account/lock-vault');privacy();notify('Vault locked');break;
 case'capture':openCapture();break;
 case'analyze':return processSavedCapture();
 case'capture-page':if(captureSession)capturePagePreview(captureSession,Number(id));break;
 case'camera':return startCamera();
 case'snap':return takePhoto();
 case'retake':if(captureSession){captureSession.retakeIndex=captureSession.lastCameraIndex;notify('Take a replacement photo.')}break;
 case'screen-capture':return captureScreen();
 case'edit-image':editImage(Number(id));break;
 case'scan-move':
 case'remove-file':{
  const files=[...captureSession.files],index=command==='scan-move'?captureSession.selectedPage:Number(id);
  if(!Number.isInteger(index)||index<0||index>=files.length)break;
  if(command==='remove-file')files.splice(index,1);
  else if(index>0){[files[index-1],files[index]]=[files[index],files[index-1]];captureSession.selectedPage=index-1}
  return readCaptures(files);
 }
 case'save-capture':return saveCapture(false);
 case'save-voice':{const captureId=await saveCapture(false);if(captureId)voice({group:'captures',id:captureId});break}
 case'document':return showDocument(find('captures',id));
 case'correct-category':categoryForm(find('captures',id));break;
 case'session-pdf':return sessionPdf(find('captures',id));
 case'search-document':{const record=find('captures',id);if(record)show(record.name,button('Open document','document:'+id));break}
 case'protect':
 case'unprotect':vaultAction(find('captures',id),command);break;
 case'review':{const record=find('captures',id);if(record?.protected)throw Error('Unlock and unprotect the document before editing.');openCapture(record);break}
 case'delete-document':confirmDelete(find('captures',id));break;
 case'node':navigateGraph(id);break;
 case'graph-page':graphOffset=Math.max(0,graphOffset+Number(id));render();break;
 case'new-entity':entityForm();break;
 case'new-event':eventForm();break;
 case'new-relationship':relationshipForm();break;
 case'context-timeline':contextTimelineForm();break;
 case'context-decisions':contextDecisions();break;
 case'undo-context':
  await persist(draft=>undoContext(draft,id));render();contextDecisions();notify('Review decision undone');break;
 case'merge-entities':mergeEntityForm();break;
 case'manage-relationships':manageRelationships();break;
 case'remove-relationship':removeRelationship(id);break;
 case'review-links':reviewLinks(id);break;
 case'confirm-link':
 case'reject-link':{
  const slash=id.indexOf('/');
  const source=find('captures',id.slice(0,slash));
  const proposal=contextSuggestions(state,source,graph).find(item=>item.to===id.slice(slash+1));
  if(!proposal)throw Error('Relationship suggestion is no longer available.');
  return change(draft=>reviewContext(draft,proposal,command==='confirm-link'?'confirmed':'rejected'),'Relationship review saved');
 }
 case'create-pdf':pdfCreator();break;
 case'search':search();break;
 case'notifications':return notificationsPage();
 case'notification-tab':return notificationsPage(id);
 case'notification-page':{
  const [tab,step]=parts;
  const key='notification:'+tab;
  if(collectionPages.has(key)&&(step==='-1'||step==='1')){
   collectionPages.set(key,Math.max(0,collectionPages.get(key)+Number(step)));
   return notificationsPage(tab);
  }
  break;
 }
 case'notification-settings':notificationSettings();break;
 case'browser-alerts':{
  const granted=await requestBrowserPermission();
  modal.querySelector('#browser-permission').textContent=granted==='granted'?'Permission granted':granted==='denied'?'Permission denied':'Browser alerts unavailable';
  if(granted==='granted'){
   const option=modal.querySelector('[name="browserNotifications"]');
   if(option)option.checked=true;
  }
  break;
 }
 case'enable-push':await subscribePush();notify('Background push enabled');break;
 case'disable-push':await unsubscribePush();notify('Background push disabled');break;
 case'dismiss':await post('/notifications/events/'+encodeURIComponent(id),{operation:'dismiss'},'PATCH');return notificationsPage();
 case'notification-complete':
  await change(draft=>transitionTask(draft,draft.tasks.find(task=>task.id===id),'complete'),'Completed');
  return notificationsPage();
 case'new-task':taskForm();break;
 case'task-edit':taskForm(find('tasks',id));break;
 case'complete':
 case'task-reopen':return change(draft=>transitionTask(draft,draft.tasks.find(task=>task.id===id),command==='complete'?'complete':'reopen'),
  command==='complete'?'Completed':'Responsibility reopened');
 case'snooze':snooze(id);break;
 case'notification-snooze':snooze(id,true);break;
 case'schedule':schedule(id);break;
 case'disable':
 case'resume':return reminderChange(id,command);
 case'settle':settle(id);break;
 case'repay':repayment(...id.split('/'));break;
 case'new-payment':paymentForm();break;
 case'edit-payment':{const record=find('payments',id);if(record)paymentForm(record,true);break}
 case'payment':paymentReview(find('payments',id));break;
 case'payment-status':paymentStatus(...id.split('/'));break;
 case'voice':voice();break;
 case'voice-document':voice({group:'captures',id});break;
 case'view-coursework':filters={status:'open',academic:true};collectionPages.delete('tasks');view='tasks';close();render();break;
 case'cancel-voice-preview':modal.querySelector('#voice-result').textContent='Preview cancelled.';break;
 case'microphone':microphone();break;
 case'rules':ruleSettings();break;
 case'custom-rule':customRuleForm(state.settings.customCaptureRules?.find(rule=>rule.id===id));break;
 case'automation-history':automationHistory();break;
 case'undo-automation':confirmAutomationUndo(id);break;
 case'rule-suggestion':ruleSuggestion(id);break;
 case'remove-custom-rule':return change(draft=>{draft.settings.customCaptureRules=draft.settings.customCaptureRules.filter(rule=>rule.id!==id)},'Custom rule removed');
 case'privacy':privacy();break;
 case'new-lecture':lectureForm();break;
 case'edit-lecture':lectureForm(lectures(state).find(item=>item.id===id));break;
 case'lecture':lectureDetail(id);break;
 case'lecture-split':lectureSplit(id);break;
 case'lecture-merge':lectureMerge(id);break;
 case'lecture-reorder':{
  const [lecture,capture]=id.split('/');
  await persist(draft=>reorderLectureMaterial(draft,lecture,capture,-1));render();lectureDetail(lecture);
  break;
 }
 case'new-subject':subjectForm();break;
 case'lecture-notes':{const task=await persist(draft=>ensureLectureTask(draft,id));render();taskForm(task);break}
 case'export':download(new Blob([JSON.stringify(state,null,2)],{type:'application/json'}),'lifeos-records.json');break;
 case'storage':{
  const generation=sessionGeneration;
  const usage=await api('/storage');
  if(generation!==sessionGeneration)return;
  show('Storage usage',
   empty(usage.documentCount+' saved documents')+
   empty(usage.databaseBytes.toLocaleString()+' bytes of SQLite workspace storage, including attachments')+
   empty(usage.attachmentBytes.toLocaleString()+' bytes of saved attachments')+
   collection(usage.categories,item=>empty(({
    generated_pdf:'LifeOS-generated PDFs',imported_pdf:'Imported PDFs',legacy_pdf:'Unclassified PDFs',
    original_image:'Original images',screenshot:'Shared-screen captures',enhanced_image:'Enhanced images',
    legacy_image:'Unclassified images',protected:'Protected attachments',other:'Other attachments'
   })[item.type]+' | '+item.count+' files | '+item.bytes.toLocaleString()+' bytes'),'No attachments stored.')+
   empty(usage.thumbnailBytes.toLocaleString()+' bytes of temporary thumbnails')+
   empty(usage.extractionCacheEntries+' temporary OCR entries ('+usage.extractionCacheBytes.toLocaleString()+' bytes of serialized results)')+
   button('Clear temporary processing cache','storage-clear'));
  break;
 }
 case'storage-clear':
  show('Clear temporary processing cache',empty('Thumbnails and OCR results will be recreated as needed. Saved documents and records are retained.')+
   '<form id="storage-clear-form">'+submit('Confirm clearing cache')+'</form>');
  form('storage-clear-form',async()=>{await post('/storage/clear-processing-cache',{confirmed:true});await route('storage')});
  break;
 }
}
document.addEventListener('click',event=>{
 const target=event.target.closest('[data-action]');
 if(!target)return;
 event.preventDefault();
 route(target.dataset.action).catch(error=>notify(error.message,true));
});
function userActivity(event){
 if(!event.isTrusted||!state||!account.username||Date.now()-lastActivityRequest<60000)return;
 lastActivityRequest=Date.now();
 post('/account/activity').catch(()=>{});
}
document.addEventListener('pointerdown',userActivity);
document.addEventListener('keydown',userActivity);
document.addEventListener('keydown',event=>{
 if(event.key==='Escape'&&modal.innerHTML)close();
 if(event.key==='Tab'&&modal.innerHTML){
  const controls=[...modal.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href]')];
  const first=controls[0],last=controls.at(-1);
  if(first&&event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}
  else if(last&&!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}
 }
 if(state&&(event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();search()}
});
initialize();
if(typeof navigator!=='undefined')navigator.serviceWorker?.addEventListener('message',event=>{
 if(state&&event.data?.type==='lifegraph-notification'&&/^[a-f0-9]{32}$/.test(event.data.id))
  notificationsPage('history',event.data.id).catch(error=>notify(error.message,true));
});
