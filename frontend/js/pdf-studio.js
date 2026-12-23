import {api,apiBlob,download,fileData} from './api.js';

const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const size=bytes=>bytes>=1024*1024?(bytes/1024/1024).toFixed(2)+' MB':Math.ceil(bytes/1024)+' KB';
const button=(label,action,disabled=false)=>`<button class="secondary" type="button" data-studio="${action}" ${disabled?'disabled':''}>${label}</button>`;
const options={name:'LifeOS document',size:'original',orientation:'auto',margin:0,quality:'lossless',custom:65,ocr:false};
const sources=[], undo=[];
let importing=false;
let pages=[],focus='',selection=new Set(),sequence=0,busy=false,preview='',result=null,message='',query='',zoom=100,vaultQuery='',favoritesOnly=false,dragged='',viewerRevision=0,previewPage='';

export function moveStudioPages(items,selected,target){
 const index=items.findIndex(p=>p.id===target);
 if(index<0||selected.has(target))return items;
 const ordered=items.filter(p=>!selected.has(p.id));
 const position=ordered.findIndex(p=>p.id===target);
 ordered.splice(position+(index>items.findIndex(p=>selected.has(p.id))?1:0),0,...items.filter(p=>selected.has(p.id)));
 return ordered;
}
function releaseUnusedSources(){
 const used=new Set([...pages,...undo.flatMap(entry=>entry.pages)].map(page=>page.source));
 sources.forEach((_,i)=>{if(!used.has(i))delete sources[i]});
}
function remember(){
 undo.push({pages:structuredClone(pages),focus,selection:new Set(selection)});
 if(undo.length>30)undo.shift();
}
function current(){return pages.find(page=>page.id===focus)}
function sourcePage(page){return sources[page.source].meta.pages[page.page]}
function chosen(){return pages.filter(page=>selection.has(page.id))}
function invalidate(){
 if(preview)URL.revokeObjectURL(preview);
 preview='';previewPage='';result=null;viewerRevision++;
}
function edit(update){remember();update();releaseUnusedSources();invalidate()}
function filename(ext){return (options.name.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').slice(0,100)||'LifeOS document').replace(/\.pdf$/i,'')+'.'+ext}
async function exportPages(items,kind='pdf',output=options){
 const distinct=[...new Set(items.map(page=>page.source))];
 const quality={high:88,balanced:70,maximum:40,custom:Number(output.custom)}[output.quality];
 const params={size:output.size,orientation:output.orientation,margin:Number(output.margin),quality,ocr:Boolean(output.ocr)};
 return apiBlob('/pdf-studio/export',{method:'POST',body:JSON.stringify({
  files:distinct.map(index=>sources[index].file),
  pages:items.map(({source,page,rotation,crop})=>({source:distinct.indexOf(source),page,rotation,crop})),
  options:params,kind
 })});
}

export async function addStudioSources(inputs,{replace=false}={}){
 if(!inputs.length)return;
 if(busy||importing)throw Error('Wait for the current PDF operation to finish.');
 importing=true;
 try{
 if(inputs.length>10)throw Error('Choose up to 10 files at a time.');
 const imported=[];
 for(const input of inputs){
  const file=input instanceof File?await fileData(input):input;
  const meta=await api('/pdf-studio/inspect',{method:'POST',body:JSON.stringify({file})});
  imported.push({file,meta});
 }
 if(replace&&(!current()||imported.length!==1||imported[0].meta.pages.length!==1))throw Error('Choose one image or one single-page PDF to replace the active page.');
 if(sources.reduce((sum,source)=>sum+source.meta.bytes,0)+imported.reduce((sum,source)=>sum+source.meta.bytes,0)>180*1024*1024)throw Error('The project and its undo history are too large. Reload to start a new project.');
 if(pages.length+imported.reduce((n,s)=>n+s.meta.pages.length,0)-(replace?1:0)>100)throw Error('A project can contain at most 100 pages.');
 if(new Set([...pages.filter(p=>!replace||p.id!==focus).map(p=>p.source),...imported.map((_,i)=>sources.length+i)]).size>10)throw Error('A project can contain at most 10 sources.');
 edit(()=>{
  const added=imported.flatMap(source=>{
   const index=sources.push(source)-1;
   return source.meta.pages.map((_,page)=>({id:String(++sequence),source:index,page,rotation:0,crop:[0,0,0,0]}));
  });
  if(replace)pages.splice(pages.findIndex(p=>p.id===focus),1,added[0]);else pages.push(...added);
  focus=added[0].id;selection=new Set([focus]);
  if(pages.length===added.length)options.name=imported[0].meta.name.replace(/\.[^.]+$/,'');
 });
 }finally{importing=false}
}

export function mountStudio(root,{captures,save,favorite,rename,remove}){
 const saved=captures.flatMap(capture=>{
  const pages=capture.pages||[capture.attachment&&{original:capture.attachment}].filter(Boolean);
  return pages.flatMap(page=>[page.original,page.enhanced].filter(item=>item&&/^application\/pdf$|^image\//.test(item.mime)).map(item=>({capture,item})));
 });
 function status(text,error=false){
  message=text;
  const el=root.querySelector('#studio-status');
  if(el){el.textContent=text;el.className=error?'notice warning':'notice'}
 }
 function drawSaved(){
  const list=root.querySelector('#studio-saved-list');if(!list)return;
  const term=vaultQuery.trim().toLowerCase();
  const visible=saved.filter(({capture,item})=>(!favoritesOnly||capture.favorite)&&
   [capture.name,item.name,capture.text,capture.subject,...(capture.labels||[])].join(' ').toLowerCase().includes(term))
   .sort((a,b)=>String(b.capture.modified||b.capture.created||'').localeCompare(String(a.capture.modified||a.capture.created||'')));
  list.innerHTML=visible.map(({capture:c,item},i)=>`<div class="rowitem studio-record"><div class="rowbody"><strong>${escape(c.name)}</strong><p>${escape(item.name)} / ${escape(c.modified||c.created)}${c.pdf?.bytes?' / '+size(c.pdf.bytes):''}${c.pdf?.count?' / '+c.pdf.count+' pages':''}${c.labels?.length?' / '+escape(c.labels.join(', ')):''}</p></div>
   ${button('Add source','saved:'+saved.indexOf(visible[i]))}${button(c.favorite?'Unfavorite':'Favorite','favorite:'+saved.indexOf(visible[i]))}${button('Rename','rename:'+saved.indexOf(visible[i]))}${item.mime==='application/pdf'?button('Delete','delete:'+saved.indexOf(visible[i])):''}<a class="textbtn" href="/api/files/${encodeURIComponent(item.id)}" download>Download</a></div>`).join('')||'<p class="muted">No matching saved documents or images.</p>';
 }
 function draw(){
  const active=current(),picked=chosen(),text=active?sourcePage(active).text:'';
  const match=query.trim().toLowerCase();
  root.innerHTML=`<div class="panel studio-toolbar"><label class="studio-file primary">Add PDFs or images<input id="studio-import" type="file" multiple accept="application/pdf,image/png,image/jpeg,image/webp"></label>
  ${button('Undo','undo',!undo.length)}${button('Clear project','clear',!pages.length)}
  <label>Find page text <input id="studio-find" type="search" value="${escape(query)}"></label></div>
  <div id="studio-status" class="notice" role="status">${escape(message||'Add sources to create, merge, split, compress or edit a PDF.')}</div>
  <div class="studio-grid"><section class="panel"><h2>Pages <span class="muted small">${pages.length}</span></h2>
  <div class="studio-pages">${pages.map((page,index)=>!match||sourcePage(page).text.toLowerCase().includes(match)?`<div class="studio-page ${page.id===focus?'active':''}" draggable="true" data-page="${page.id}"><button type="button" class="textbtn" data-studio="focus:${page.id}" aria-label="Preview page ${index+1}">${sourcePage(page).thumbnail?'<img src="data:image/jpeg;base64,'+sourcePage(page).thumbnail+'" alt="" style="transform:rotate('+page.rotation+'deg)">':''}<span>Page ${index+1}</span></button><label><input type="checkbox" data-select="${page.id}" ${selection.has(page.id)?'checked':''}> Select</label></div>`:'').join('')||'<p class="muted">No pages to show.</p>'}</div>
  <div class="studio-toolbar">${button('Select all','all',!pages.length)}${button('Earlier','earlier',!active)}${button('Later','later',!active)}${button('Duplicate','duplicate',!picked.length)}${button('Remove','remove',!picked.length)}</div></section>
  <section class="panel"><h2>Page preview</h2>${active?`<p class="muted small">${escape(sources[active.source].meta.name)} / Source page ${active.page+1} / ${size(sources[active.source].meta.bytes)}</p>
   <div id="studio-preview" class="studio-preview">${sourcePage(active).sensitive?.length&&previewPage!==active.id?'<p class="muted">This page may contain sensitive information.</p>'+button('Reveal original preview','reveal-preview'):''}
   <img ${preview&&previewPage===active.id?'src="'+preview+'"':sourcePage(active).thumbnail?'src="data:image/jpeg;base64,'+sourcePage(active).thumbnail+'"':'hidden'} alt="Preview of the active page" style="width:${zoom}%;${preview&&previewPage===active.id?'':'transform:rotate('+active.rotation+'deg)'}"></div>
   <div class="studio-toolbar">${button('Previous','previous')}${button('Next','next')}${button('Zoom out','out')}${button('Zoom in','in')}${button('Fit width','fit')}${document.fullscreenEnabled?button('Full screen','fullscreen'):''}</div>
   <div class="studio-toolbar">${button('Rotate left','left')}${button('Rotate right','right')}<label class="studio-file secondary">Replace page<input id="studio-replace" type="file" accept="application/pdf,image/png,image/jpeg,image/webp"></label>${button('Export PNG','png')}</div>
   <form id="studio-crop" class="studio-crop">${['Left','Top','Right','Bottom'].map((label,i)=>`<label>${label} %<input name="crop" type="number" min="0" max="95" value="${active.crop[i]}" required></label>`).join('')}<button class="secondary" type="submit">Apply crop</button></form>
   <details><summary>Available page text</summary><textarea readonly rows="5" aria-label="Available page text">${escape(text)}</textarea>${button('Export page text','text',!text)}</details>`:'<p class="muted">Select a page to preview and edit.</p>'}</section></div>
  <section class="panel studio-output"><h2>Export and save</h2><div class="studio-settings">
   <label>Document name<input data-option="name" value="${escape(options.name)}"></label>
   ${select('Image sheet size','size',[['original','Original'],['a4','A4'],['letter','US Letter']])}
   ${select('Image orientation','orientation',[['auto','Automatic'],['portrait','Portrait'],['landscape','Landscape']])}
   <label>Image margins (pt)<input type="number" min="0" max="100" data-option="margin" value="${escape(options.margin)}"></label>
   ${select('Compression','quality',[['lossless','Lossless optimization'],['high','High quality'],['balanced','Balanced'],['maximum','Maximum'],['custom','Custom']])}
   ${options.quality==='custom'?'<label>JPEG quality<input type="number" min="25" max="95" data-option="custom" value="'+escape(options.custom)+'"></label>':''}
   <label class="toggle-row"><span>Add OCR text to scanned pages</span><input type="checkbox" data-option="ocr" ${options.ocr?'checked':''}></label></div>
   <div class="studio-toolbar">${button('Generate PDF','generate',!pages.length)}${button('Export selected pages','extract',!picked.length)}${button('Split into PDFs (ZIP)','split',!pages.length)}
   ${button('Download PDF','download',!result)}${button('Save to LifeVault','save',!result)}${navigator.canShare&&result&&navigator.canShare({files:[result.file]})?button('Share PDF','share'):''}</div>
   ${result?`<p class="muted">${escape(result.file.name)} / ${size(result.file.size)} / Sources: ${size(result.sourceBytes)}. ${result.file.size<result.sourceBytes?'Output is smaller than its sources.':'Output did not reduce source size.'}</p>`:''}</section>
  <section class="panel studio-output"><h2>Recent LifeVault documents and images</h2><div class="studio-toolbar"><label>Search saved files<input type="search" id="studio-vault-find" value="${escape(vaultQuery)}"></label><label><input type="checkbox" id="studio-favorites" ${favoritesOnly?'checked':''}> Favorites only</label></div><div id="studio-saved-list"></div></section>`;
  drawSaved();
 }
 function select(label,key,choices){return `<label>${label}<select data-option="${key}">${choices.map(([value,text])=>`<option value="${value}" ${options[key]===value?'selected':''}>${text}</option>`).join('')}</select></label>`}
 function updatePreview(reveal=false){
  const page=current(),token=++viewerRevision;
  if(!page||sourcePage(page).sensitive?.length&&!reveal)return;
  exportPages([page],'preview',{size:'original',orientation:'auto',margin:0}).then(blob=>{
   if(token!==viewerRevision||!root.isConnected)return;
   if(preview)URL.revokeObjectURL(preview);
   preview=URL.createObjectURL(blob);previewPage=page.id;
   if(reveal){draw();return}
   const image=root.querySelector('#studio-preview img');if(image){image.src=preview;image.hidden=false;image.style.transform='none'}
  }).catch(error=>{if(token===viewerRevision)status(error.message,true)});
 }
 function turnFocus(id){
  focus=id;
  if(preview)URL.revokeObjectURL(preview);preview='';previewPage='';
  draw();updatePreview();
 }
 async function run(work){
  if(busy||importing)return;
  busy=true;root.setAttribute('aria-busy','true');status('Processing locally…');
  try{await work();if(root.isConnected){draw();status('Ready.')}else{message='Ready.';const live=document.querySelector('#studio-status');if(live)live.textContent=message}}
  catch(error){if(root.isConnected)status(error.message,true)}
  finally{busy=false;root.removeAttribute('aria-busy')}
 }
 async function generate(items,kind){
  const blob=await exportPages(items,kind);
  if(kind!=='pdf'){download(blob,filename(kind==='png'?'png':'zip'));return}
  const file=new File([blob],filename('pdf'),{type:'application/pdf'});
  const indices=[...new Set(items.map(page=>page.source))];
  result={file,count:items.length,sourceBytes:indices.reduce((n,i)=>n+sources[i].meta.bytes,0),
   originIds:[...new Set(indices.map(i=>saved.find(row=>row.item.id===sources[i].file.attachment)?.capture.id).filter(Boolean))]};
 }
 root.oninput=event=>{
  const input=event.target,key=input.dataset.option;
  if(key){options[key]=input.type==='checkbox'?input.checked:input.value;result=null;
   if(input.tagName==='SELECT')draw();
   else root.querySelectorAll('[data-studio="download"],[data-studio="save"],[data-studio="share"]').forEach(el=>{el.disabled=true});
  }
  if(input.id==='studio-vault-find'){vaultQuery=input.value;drawSaved()}
  if(input.id==='studio-find'){
   query=input.value;draw();
   const replacement=root.querySelector('#studio-find');replacement.focus();
  }
 };
 root.onchange=event=>{
  if(busy||importing)return;
  const input=event.target;
  if(input.dataset.select){if(input.checked)selection.add(input.dataset.select);else selection.delete(input.dataset.select);draw()}
  if(input.id==='studio-favorites'){favoritesOnly=input.checked;drawSaved()}
  if(['studio-import','studio-replace'].includes(input.id)){
   const files=[...input.files];input.value='';
   // The importer owns this operation's busy guard.
   if(!files.length)return;
   status('Inspecting local sources…');input.disabled=true;
   addStudioSources(files,{replace:input.id==='studio-replace'}).then(()=>{draw();updatePreview();status('Sources ready.')}).catch(error=>status(error.message,true)).finally(()=>{input.disabled=false});
  }
 };
 root.onsubmit=event=>{
  event.preventDefault();
  if(busy||importing||event.target.id!=='studio-crop'||!current())return;
  const crop=new FormData(event.target).getAll('crop').map(Number);
  if(crop[0]+crop[2]>=96||crop[1]+crop[3]>=96){status('Leave at least 5% of the page visible.',true);return}
  edit(()=>{current().crop=crop});draw();updatePreview();
 };
 root.ondragstart=event=>{
  dragged=event.target.closest('[data-page]')?.dataset.page||'';
  if(dragged)event.dataTransfer.setData('text/plain',dragged);
 };
 root.ondragover=event=>{if(dragged&&event.target.closest('[data-page]'))event.preventDefault()};
 root.ondragend=()=>{dragged=''};
 root.ondrop=event=>{
  const target=event.target.closest('[data-page]')?.dataset.page;
  if(!target||!dragged||busy||importing)return;
  event.preventDefault();
  edit(()=>{pages=moveStudioPages(pages,selection.has(dragged)?selection:new Set([dragged]),target)});dragged='';draw();updatePreview();
 };
 root.onclick=event=>{
  const control=event.target.closest('[data-studio]');
  if(!control||control.disabled||busy||importing)return;
  const [action,id]=control.dataset.studio.split(':');
  const active=current(),index=pages.indexOf(active),picked=chosen(),row=saved[Number(id)];
  switch(action){
  case 'focus':turnFocus(id);return;
  case 'reveal-preview':updatePreview(true);return;
  case 'previous':case 'next':{const next=pages[index+(action==='previous'?-1:1)];if(next)turnFocus(next.id);return}
  case 'in':case 'out':case 'fit':
   zoom=action==='fit'?100:Math.max(35,Math.min(300,zoom+(action==='in'?25:-25)));
   root.querySelector('#studio-preview img').style.width=zoom+'%';return;
  case 'fullscreen':root.querySelector('#studio-preview').requestFullscreen().catch(error=>status(error.message,true));return;
  case 'text':download(new Blob([sourcePage(active).text],{type:'text/plain'}),filename('txt'));return;
  case 'saved':
   status('Inspecting saved source…');control.disabled=true;
   addStudioSources([{attachment:row.item.id}]).then(()=>{draw();updatePreview();status('Source ready.')}).catch(error=>status(error.message,true)).finally(()=>{control.disabled=false});return;
  case 'favorite':favorite(row.capture);return;
  case 'rename':rename(row.capture);return;
  case 'delete':remove(row.capture);return;
  case 'generate':return run(()=>generate(pages,'pdf'));
  case 'extract':return run(async()=>{await generate(picked,'pdf');download(result.file,result.file.name)});
  case 'split':return run(()=>generate(pages,'split'));
  case 'png':return run(()=>generate([active],'png'));
  case 'download':download(result.file,result.file.name);return;
  case 'share':navigator.share({files:[result.file],title:result.file.name}).catch(error=>{if(error.name!=='AbortError')status(error.message,true)});return;
  case 'save':return run(()=>save(result));
  case 'all':selection=new Set(pages.map(page=>page.id));draw();return;
  case 'undo':{const previous=undo.pop();if(previous){({pages,focus,selection}=previous);releaseUnusedSources();invalidate()}break}
  case 'clear':if(!confirm('Clear the current PDF project? Saved documents will remain.'))return;
   edit(()=>{pages=[];focus='';selection.clear()});break;
  case 'remove':
   edit(()=>{pages=pages.filter(page=>!selection.has(page.id));selection.clear();if(!current())focus=pages[Math.min(index,pages.length-1)]?.id||''});break;
  case 'duplicate':if(pages.length+picked.length>100){status('A project can contain at most 100 pages.',true);return}
   edit(()=>{const copies=picked.map(page=>({...structuredClone(page),id:String(++sequence)}));pages.splice(index+1,0,...copies);selection=new Set(copies.map(page=>page.id));focus=copies[0].id});break;
  case 'earlier':case 'later':{const nextIndex=index+(action==='earlier'?-1:1),neighbor=pages[nextIndex];if(neighbor)edit(()=>{[pages[index],pages[nextIndex]]=[neighbor,active]});break}
  case 'left':case 'right':edit(()=>{active.rotation=(active.rotation+(action==='left'?270:90))%360});break;
  default:return;
  }
  draw();updatePreview();
 };
 draw();updatePreview();
}
