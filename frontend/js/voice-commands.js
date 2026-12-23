import {addDays,day,parseAmount,parseUPI,validVpa} from './domain.js';
import {recognitionDate,recognize} from './recognition.js';
import {changeReminder,executeRecognized,nextReminder,openReminderTarget,planActions,reminderAnchor,reminderClock,setAutomation,transitionTask} from './action-engine.js';
import {applyCaptureRule} from './capture-rules.js';
import {notificationData,responsibilityRows} from './responsibilities.js';
import {searchGraph} from './workspace-graph.js';

const aliases={
 'मुझे':'me','मेरी':'my','मेरे':'my','इस':'this','इसके लिए':'for this','इसकी':'this','वाली':'wali',
 'याद दिलाना':'remind','याद दिलाओ':'remind','याद दिला दो':'remind','रिमाइंडर':'reminder','रिमाइंड':'remind',
 'लगाना':'set','लगाओ':'set','लगा दो':'set','बताना':'show','बताओ':'show','दिखाओ':'show','ढूंढो':'find','खोजो':'find',
 'आज':'today','कल':'kal','आने वाले':'next','अगले':'next','हर':'every','दिन':'days','बाद':'after',
 'सोमवार':'monday','मंगलवार':'tuesday','बुधवार':'wednesday','गुरुवार':'thursday','शुक्रवार':'friday','शनिवार':'saturday','रविवार':'sunday',
 'सुबह':'am','दोपहर':'pm','शाम':'pm','रात':'night','बजे':'baje',
 'बिजली':'electricity','बिल':'bill','फीस':'fee','भरने':'pay','भुगतान':'payment','करना':'karna','करने':'karne','कर दो':'kar do',
 'नोट्स':'notes','व्हाइटबोर्ड':'whiteboard','फोटो':'photo','रसीद':'receipt','रिटर्न':'return','डेडलाइन':'deadline','काम':'task',
 'होटल':'hotel','जमा राशि':'deposit','रिफंड':'refund','बकाया':'pending','लंबित':'pending','भुगतान अभी':'pay now',
 'पूरा':'complete','पूरे':'complete','पूर्ण':'complete','समय बदलो':'reschedule','बदल दो':'reschedule','आगे बढ़ाओ':'reschedule','शिफ्ट':'shift',
 'अभी भुगतान करो':'pay now','बंद':'disable','चालू':'enable','स्थगित':'snooze','स्नूज़':'snooze','रुपये':'rupees','रुपए':'rupees','क्यूआर':'qr','कोड':'code',
 'पीडीएफ':'pdf','स्क्रीनशॉट':'screenshot','समय सीमा':'deadline',
 ek:'one',teen:'three',char:'four',chaar:'four',paanch:'five',chhe:'six',saat:'seven',
 'एक':'one','दो':'two','तीन':'three','चार':'four','पांच':'five','पाँच':'five','छह':'six','सात':'seven',
 bijli:'electricity',fees:'fee',bharo:'pay',bharne:'pay',bhugtan:'payment',rupaye:'rupees',
 mera:'my',meri:'my',mere:'my',mujhe:'me',iss:'this',
 'yaad dila do':'remind','yaad dilana':'remind','yaad dilao':'remind','yaad dila':'remind',
 'laga do':'set','lagao':'set',dikhao:'show',batao:'show',dhundo:'find',
 aaj:'today',harek:'every',har:'every',din:'days',hafte:'weeks',mahine:'months',baad:'after',
 somvaar:'monday',somvar:'monday',mangalvar:'tuesday',budhvar:'wednesday',guruvar:'thursday',shukravar:'friday',shanivar:'saturday',ravivar:'sunday',
 subah:'am',dopahar:'pm',shaam:'pm',raat:'night',
 'band kar do':'disable','chalu kar do':'enable','badal do':'reschedule','aage badhao':'reschedule',
 'abhi pay':'pay now','abhi payment':'pay now','kab hai':'when','kab tak':'when','kab':'when','poora':'complete','pura':'complete',
};
const aliasPattern=new RegExp('(?<![\\p{L}\\p{M}\\p{N}])(?:'+Object.keys(aliases).sort((a,b)=>b.length-a.length).join('|')+')(?![\\p{L}\\p{M}\\p{N}])','gu');
const days=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
const numbers={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12};
const number='(?:\\d{1,3}|'+Object.keys(numbers).join('|')+')';
const numeric=value=>numbers[value]??Number(value);
const canonical=value=>String(value??'').normalize('NFKC').toLowerCase().replace(/[०-९]/gu,d=>String(d.charCodeAt(0)-2406))
 .replace(/\bis (?=(?:bill|qr|receipt|whiteboard|photo|pdf|screenshot|document)\b)/g,'this ')
 .replace(/\bdo (?=(?:din|hafte)\b)/g,'two ').replace(aliasPattern,token=>aliases[token]);
const words=value=>canonical(value).match(/[\p{L}\p{M}\p{N}]+/gu)||[];
const stop=new Set('a an the my me is this that to for of about on at from in until it and as please set add create show find search how what when all get list tell open alerts remind reminders reminder recurring tasks task documents document capture file photo picture screenshot pdf qr code ki ka ke ko liye karna karne kar do dena par wali wala waali hai abhi shift move change reschedule snooze postpone push enable disable resume pause turn off mark completed done now pay payment payments pending overdue complete be की का के को लिए पर'.split(' '));
const topicWords=value=>words(value).filter(word=>!stop.has(word));
const titleCase=text=>text.charAt(0).toUpperCase()+text.slice(1);
export const containsPaymentSecret=value=>/\b(?:otp|one[- ]time (?:passcode|password)|upi pin|bank(?:ing)? password|card pin|cvv)\b|ओटीपी|यूपीआई पिन|बैंक पासवर्ड/iu.test(String(value??''));
const weekdayDate=(name,today)=>{
 const offset=(days.indexOf(name)-new Date(today+'T12:00:00').getDay()+7)%7;
 return addDays(today,offset||7);
};

const recurrencePattern=new RegExp('\\bevery\\s+(?:('+number+')\\s+)?(days?|weeks?|months?|'+days.join('|')+')\\b(?:\\s+after)?|\\b(daily|weekly|monthly)\\b','g');
const datePattern=new RegExp('\\b(?:20\\d{2}-\\d{1,2}-\\d{1,2}|\\d{1,2}[/.]\\d{1,2}[/.]20\\d{2}|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)(?:\\s+20\\d{2})?|(?:after|in|for)\\s+'+number+'\\s+days?|'+number+'\\s+days?\\s+after|today|tomorrow|yesterday|kal|(?:next\\s+)?(?:'+days.join('|')+'))\\b','g');
const clockPattern=new RegExp('\\b(?:(am|pm|night)\\s+)?('+number+')(?::(\\d{2}))?\\s*baje\\b(?:\\s+(am|pm))?|\\b(?:at\\s+)?(\\d{1,2}):(\\d{2})(?:\\s*(am|pm))?\\b|\\b(?:at\\s+)?(\\d{1,2})\\s*(am|pm)\\b|\\bat\\s+('+number+')\\b','g');

function timeValue(match){
 const [,before,hindiHour,hindiMinute,after,clockHour,clockMinute,clockPeriod,designatedHour,period,ambiguousHour]=match;
 const hour=numeric(hindiHour||clockHour||designatedHour||ambiguousHour), minute=Number(hindiMinute||clockMinute||0), part=before||after||clockPeriod||period;
 if(minute>59||hour>23||ambiguousHour||(hindiHour&&hour<=12&&!part)||part&&hour<1) return '';
 if(part&&hour>12)return '';
 const hours=part==='night'?(hour<=4?hour:hour%12+12):part?hour%12+(part==='pm'?12:0):hour;
 return String(hours).padStart(2,'0')+':'+String(minute).padStart(2,'0');
}

export function parseVoiceCommand(value,today=day()){
 const original=String(value??'').trim().slice(0,500), text=canonical(original);
 if(!text)return {intent:'unknown'};
 if(containsPaymentSecret(original))return {intent:'restricted'};
 const remind=/\b(?:remind|reminder|reminders|alert|alerts)\b/.test(text);
 const qr=/\b(?:qr|upi code)\b/.test(text);
 const context=/\b(?:this|that|selected|current)\b/.test(text);
 const read=/\b(?:show|list|tell|get|what|batao)\b/.test(text);
 const pay=/\b(?:pay|payment|bhej do|payment kar)\b/.test(text);
 const payNow=/\b(?:pay now|payment now|pay it now|pay abhi|abhi pay)\b/.test(text);
 let intent='unknown';
 if(/\b(?:return|warranty|renewal|expiry|deadline)\b/.test(text)&&/\b(?:when|what date|what is|deadline|expires)\b/.test(text)&&!/\b(?:set|remind|reminder)\b/.test(text))intent='deadline';
 else if(/\b(?:snooze|postpone)\b/.test(text))intent='snooze';
 else if(/\b(?:reschedule|shift|move|push|change)\b/.test(text)&&!read)intent='reschedule';
 else if(/\b(?:disable|turn off|stop|pause)\b/.test(text)&&remind)intent=/\bpause\b/.test(text)?'pause':'disable';
 else if(/\b(?:enable|turn on|resume)\b/.test(text)&&remind)intent='resume';
 else if(/\b(?:search|find|look up)\b/.test(text)||read&&/\b(?:capture|document|receipt|photo|pdf|screenshot|file)\b/.test(text)&&!remind)intent='search';
 else if((read&&/\b(?:tasks?|payments?|refunds?|bills?|reminders?|overdue|pending|notes)\b/.test(text))||
  /^(?:my\s+)?(?:overdue|pending|today(?:['’]s|\s+ke)?)\s+(?:tasks?|payments?|refunds?|bills?|reminders?)\s*[.!?]*$/.test(text))intent='list';
 else if(payNow&&!remind||qr&&pay&&!remind||pay&&!remind&&/^(?:pay|payment kar|bhej do)\b/.test(text))intent='pay';
 else if(qr&&pay&&remind)intent='prepare';
 else if(/\b(?:complete|done|finished|completed)\b/.test(text)&&!remind)intent='complete';
 else if(remind)intent='create';

 const recurrences=[...text.matchAll(recurrencePattern)];
 const recurrenceMatch=recurrences[0];
 let recurrence,repeat,weekday='';
 if(recurrenceMatch){
  const [,interval,unit,adverb]=recurrenceMatch, count=interval?numeric(interval):1;
  if(days.includes(unit)){recurrence='weekly';repeat=7;weekday=unit}
  else if(adverb==='monthly'||/^months?$/.test(unit)&&count===1){recurrence='monthly';repeat=0}
  else if(/^months?$/.test(unit)){recurrence='custom';repeat=0}
  else{
   repeat=adverb==='weekly'?7:adverb==='daily'?1:count*(/^weeks?$/.test(unit)?7:1);
   recurrence=repeat===1?'daily':repeat===7?'weekly':'custom';
  }
 }
 const withoutRecurrence=text.replace(recurrencePattern,' ');
 const clocks=[...withoutRecurrence.matchAll(clockPattern)];
 const times=clocks.map(timeValue);
 const time=times.every(candidate=>candidate&&candidate===times[0])?times[0]||'':'';
 const explicitZone=/\b(?:utc|gmt|ist|pst|est|cet)\b/.test(withoutRecurrence);
 const commandWithoutClock=withoutRecurrence.replace(clockPattern,' ');
 const calendar=[...commandWithoutClock.matchAll(datePattern)].map(match=>{
  const phrase=match[0],weekdayName=phrase.replace(/^next\s+/,'');
  if(days.includes(weekdayName))return weekdayDate(weekdayName,today);
  if(phrase==='kal')return addDays(today,1);
  if(phrase==='yesterday')return addDays(today,-1);
  const relative=phrase.match(new RegExp('\\b('+number+')\\s+days?\\b'))?.[1];
  if(relative){const interval=numeric(relative);return interval>0&&interval<=365?addDays(today,interval):''}
  return recognitionDate(phrase,today)[0];
 });
 const commandDate=[...new Set(calendar)].length===1?calendar[0]:'';
 const updating=['reschedule','snooze'].includes(intent);
 const twoDateUpdate=updating&&calendar.length===2&&!/\b(?:or|either|ya)\b/.test(text)&&
  /\b(?:from|to|wali|wala|waali)\b|वाली/u.test(text);
 const date=twoDateUpdate?calendar[1]:commandDate;
 const targetDate=twoDateUpdate?calendar[0]:'';
 const recurrenceError=recurrences.length>1||recurrence==='custom'&&(repeat<1||repeat>365);
 const timing={date,targetDate,time:explicitZone?'':time,recurrence,repeat,weekday,
  dateUnclear:calendar.length>0&&(!date||calendar.includes('')),
  timeUnclear:Boolean(clocks.length&&!time||explicitZone),recurrenceError};
 const amount=parseAmount(text);
 const stripped=commandWithoutClock.replace(datePattern,' ')
  .replace(/(?:₹|\b(?:inr|rs\.?|rupees?)\s*)\s*\d[\d,.]*|\b\d[\d,.]*\s*(?:inr|rs\.?|rupees?)\b/gi,' ');
 const topic=topicWords(stripped).join(' ');
 const scope=/\boverdue\b/.test(text)?'overdue':/\btoday\b/.test(text)?'today':'pending';
 const category=/\bpayments?\b/.test(text)?'payments':/\brefunds?\b/.test(text)?'refunds':/\bbills?\b/.test(text)?'bills':/\bnotes\b/.test(text)?'notes':/\btasks?\b/.test(text)?'tasks':'';
 return {intent,original,topic,context,qr,payNow,amount,scope,category,...timing};
}

const labels={create:'Create reminder',reschedule:'Reschedule reminder',snooze:'Snooze reminder',complete:'Complete responsibility',
 disable:'Disable reminders',pause:'Pause reminders',resume:'Enable reminders'};
const selectPlan=(choices,message)=>({type:'choose',choices,message});
const message=text=>({type:'message',message:text});
const target=(group,record,label)=>({group,id:record.id,label:label||record.title||record.name});
const existingRule=record=>record.automation?.recurrence||(record.repeat===1?'daily':record.repeat===7?'weekly':record.repeat?'custom':'once');
const draftDue=(record,today,time)=>record.due<today||record.due===today&&(!record.dueTime||record.dueTime<=time);
const repeatText=({recurrence,repeat})=>recurrence==='custom'?' It repeats every '+repeat+' days.':
 ['daily','weekly','monthly'].includes(recurrence)?' It repeats '+recurrence+'.':'';

function matchTopic(query,values){
 const desired=topicWords(query), has=new Set(values.flatMap(topicWords));
 return desired.length>0&&desired.every(word=>has.has(word)||has.has(word+'s')||word.endsWith('s')&&has.has(word.slice(0,-1)));
}

function qrDestinations(capture){
 return [...new Map([capture.text,...(capture.pages||[]).map(page=>page.qr)].map(parseUPI).filter(Boolean)
  .map(item=>[[item.vpa,item.amount,item.reference].join('|'),item])).values()];
}

export function planVoiceCommand(state,graph,command,{context,today=day(),time='00:00'}={}){
 const {intent,topic}=command;
 if(intent==='unknown')return {type:'unknown'};
 if(intent==='restricted')return message('Keep payment credentials out of LifeOS commands.');
 const rows=responsibilityRows(state,graph,today);
 const source=context?.group==='captures'?state.captures.find(record=>record.id===context.id):null;
 const selected=context&&context.group!=='captures'?rows.find(row=>row.group===context.group&&row.record.id===context.id):null;
 const sourceOf=row=>state.captures.find(capture=>capture.id===row.record.source);
 const linked=(capture,row)=>row.record.source===capture.id||(graph.links.get(row.id)||[]).some(link=>link.node.id==='captures/'+capture.id);
 const rowMatch=row=>matchTopic(topic,[row.record.title,row.record.kind,row.record.payee,row.record.merchant,row.record.subject,sourceOf(row)?.name]);
 const captureTopic=intent==='deadline'?topic.replace(/\b(?:return|warranty|renewal|expiry|deadline)\b/g,' ').trim():topic;
 const searchResults=captureTopic?new Set(searchGraph(graph,captureTopic).filter(node=>node.group==='captures').map(node=>node.record.id)):new Set();
 const captures=state.captures.filter(capture=>matchTopic(captureTopic,[capture.name,(capture.labels||[]).join(' ')])||
  searchResults.has(capture.id)&&[capture.text,capture.name].some(value=>String(value||'').toLowerCase().includes(captureTopic)));
 if(intent==='search'){
  const found=topic?captures:state.captures;
  return {type:'results',message:found.length+' matching document'+(found.length===1?'':'s')+'.',items:found.map(record=>target('captures',record))};
 }
 if(intent==='list'){
  const data=notificationData(state,rows,today,time);
  const open=command.scope==='today'?data.today:command.scope==='overdue'?data.overdue:data.awaiting;
  const byCategory={payments:row=>row.group==='payments',refunds:row=>row.record.direction==='incoming',
   bills:row=>row.record.direction==='outgoing',notes:row=>row.record.kind==='notes',tasks:row=>row.group==='tasks'};
  const matching=open.filter(byCategory[command.category]||(()=>true));
  const [singular,plural]=({payments:['payment draft','payment drafts'],refunds:['refund or recovery','refunds or recoveries'],bills:['bill','bills'],
   notes:['notes task','notes tasks'],tasks:['task','tasks']})[command.category]||['responsibility','responsibilities'];
  return {type:'results',message:matching.length+' '+(command.scope==='today'?'':command.scope+' ')+(matching.length===1?singular:plural)+(command.scope==='today'?' today':'')+'.',
   items:matching.map(row=>({...target(row.group,row.record),date:row.date||row.record.due,amount:row.record.amount}))};
 }
 if(intent==='pay'){
  let matching=rows.filter(row=>row.group==='payments'&&row.eligible);
  if(selected)matching=matching.filter(row=>row.id===selected.id);
  else if(source)matching=matching.filter(row=>linked(source,row));
  else if(command.payNow&&!topic)matching=matching.filter(row=>draftDue(row.record,today,time));
  else matching=matching.filter(rowMatch);
  if(command.amount)matching=matching.filter(row=>row.record.amount===command.amount);
  if(matching.length>1)return selectPlan(matching.map(row=>({...target(row.group,row.record),amount:row.record.amount,date:row.record.due})), 'Which payment draft do you want to review?');
  if(matching.length)return {type:'open',action:'pay:'+matching[0].record.id,message:'Review the recipient and amount before opening a UPI app.'};
  if(command.payNow)return message('No matching due payment draft. Select a saved draft or schedule one from a saved QR code.');
  if(source||command.qr)return planVoiceCommand(state,graph,{...command,intent:'prepare'},{context,today,time});
  if(captures.some(capture=>qrDestinations(capture).length))return planVoiceCommand(state,graph,{...command,intent:'prepare'},{context,today,time});
  return {type:'unknown'};
 }

 if(intent==='prepare'){
  const available=state.captures.filter(capture=>qrDestinations(capture).length);
  const candidates=source?[source]:captures.length?available.filter(item=>captures.includes(item)):available;
  if(!source&&candidates.length>1)return selectPlan(candidates.map(capture=>target('captures',capture)),'Which saved payment QR code should I use?');
  const capture=candidates[0];
  if(!capture)return message('Select or scan a saved payment QR code to prepare a draft.');
  const destinations=qrDestinations(capture);
  if(destinations.length>1)return {type:'open',message:'This capture has multiple payment codes. Open it and choose a page.',action:'capture-detail:'+capture.id,label:'Choose QR page'};
  if(!destinations.length)return message('This document has no supported payment QR code.');
  const destination=destinations[0];
  return {type:'paymentDraft',message:'Review the QR destination and complete the payment schedule.',source:target('captures',capture),
   draft:{...destination,amount:command.amount??destination.amount,due:command.dateUnclear?'':command.date,
    dueTime:command.time,title:destination.description||'Payment to '+destination.payee,source:capture.id,eventId:capture.eventId}};
 }

 const usable=rows.filter(row=>openReminderTarget(row.group,row.record)&&(!command.targetDate||
  [row.record.due,reminderAnchor(row.record),nextReminder(row.record,today)].includes(command.targetDate)));
 const related=source?usable.filter(row=>linked(source,row)):[];
 let matching=selected?usable.filter(row=>row.id===selected.id):source?related:usable.filter(rowMatch);
 if(!selected&&command.category==='bills'&&matching.some(row=>row.group==='obligations'))matching=matching.filter(row=>row.group==='obligations');
 if(!selected&&command.category==='payments'&&matching.some(row=>row.group==='payments'))matching=matching.filter(row=>row.group==='payments');
 if(source&&related.length>1&&topic){
  const topical=related.filter(rowMatch);
  if(topical.length)matching=topical;
 }
 if(intent==='deadline'){
  const candidateSources=source?[source]:captures.length?captures:command.context?state.captures:[];
  if(candidateSources.length>1)return selectPlan(candidateSources.map(capture=>target('captures',capture)),'Which saved document contains the deadline?');
  const capture=candidateSources[0];
  if(!capture)return message('Choose a saved document to look up its deadline.');
  const isReturn=/\breturn\b/.test(topic);
  const extracted=recognize(capture.text,{base:capture.created||today,settings:state.settings}).actions
   .filter(action=>action.due&&(!isReturn||action.financialStatus==='return-window'));
  const connected=rows.filter(row=>linked(capture,row)&&row.record.due&&(!isReturn||row.record.financialStatus==='return-window'));
  const dueDates=[...new Set([...connected.map(row=>row.record.due),...extracted.map(action=>action.due)])];
  return {type:'results',message:dueDates.length?((isReturn?'Return deadline':'Saved deadline')+(dueDates.length>1?'s':'')+' · '+dueDates.join(', ')):
   'No confirmed '+(isReturn?'return deadline':'deadline')+' found in this document.',items:[target('captures',capture)]};
 }
 if(!source&&!selected&&captures.length===1&&(command.context||!matching.length))
  return planVoiceCommand(state,graph,command,{context:target('captures',captures[0]),today,time});
 if(!source&&!selected&&(command.context||!matching.length&&captures.length>0)){
  const candidateSources=captures.length?captures:state.captures;
  if(candidateSources.length)return selectPlan(candidateSources.map(capture=>target('captures',capture)),'Which saved document should I use?');
  return message('Choose or import a source document first.');
 }
 if(matching.length>1)return selectPlan(matching.map(row=>({...target(row.group,row.record),date:row.record.due,amount:row.record.amount})), 'Which responsibility should I use?');
 const row=matching[0], record=row?.record;
 if(!row&&intent!=='create')return message('No open responsibility matches. Include its saved title or select its source.');
 if(intent==='complete'&&row?.group==='obligations')return {type:'open',message:'Open the existing settlement review to confirm a financial resolution.',
  action:(row.record.direction==='incoming'?'context-reconcile:':'resolve:')+row.record.id,label:'Review settlement'};
 if(intent==='complete'&&row?.group==='payments')return {type:'open',message:'Review this payment draft to record any independent confirmation.',action:'pay:'+row.record.id};
 if(row?.group==='payments'&&command.recurrence&&command.recurrence!=='once')return message('Payment drafts support one-time review reminders.');

 let proposal;
 if(!row&&source){
  const extractedActions=recognize(source.text,{base:source.created||today,settings:state.settings}).actions;
  const relevant=planActions(extractedActions,{settings:state.settings,today})
   .filter(action=>!['payment','expense','event'].includes(action.kind))
   .map(action=>applyCaptureRule(action,state.settings,today));
  const top=topic?relevant.filter(action=>matchTopic(topic,[action.title,action.label,source.name])):[];
  const extracted=top.length===1?top[0]:relevant.length===1?relevant[0]:null;
  if(relevant.length>1&&!extracted)return {type:'open',message:'This document has several possible actions. Choose the intended one in capture review.',action:'review:'+source.id,label:'Review capture actions'};
  if(extracted&&(!extracted.needsDeadline||extracted.due)&&(!['obligation'].includes(extracted.kind)||extracted.amount&&extracted.direction))proposal=extracted;
  if(!proposal&&extracted?.missing?.length&&!command.date&&!command.recurrence)return {type:'open',
   message:'Confirm the missing document details in capture review.',action:'review:'+source.id,label:'Review capture details'};
 }
 const kind=proposal?.kind||(/\b(?:notes|whiteboard)\b/.test(topic)?'notes':'task');
 const title=record?.title||proposal?.title||(source?'Follow up for '+source.name:topic&&/\bpay\b/.test(canonical(command.original))?'Pay '+topic:titleCase(topic));
 const operation=row&&intent==='create'?'reschedule':intent;
 if(!title)return message('What should the reminder be about? Include a task or select a document.');
 const recurrence=command.recurrence||(record?existingRule(record):proposal?.repeat===7?'weekly':proposal?.repeat?'custom':'once');
 const repeat=command.repeat??record?.repeat??proposal?.repeat??0;
 const configureOnEnable=operation==='resume'&&Boolean(command.recurrence||command.date||!reminderAnchor(record));
 const date=command.dateUnclear?'':command.date||(command.weekday?weekdayDate(command.weekday,today):'')||
  (operation==='snooze'||intent==='reschedule'?'':record?(nextReminder(record,today)||reminderAnchor(record)):
   kind==='notes'&&command.repeat>0?addDays(today,command.repeat):
   proposal?.reminderStart||proposal?.due||(repeat>0?addDays(today,repeat):recurrence==='monthly'?today:''));
 const dueTime=command.timeUnclear?'':command.time||(record?reminderClock(record):proposal?.reminderTime||state.settings.defaultReminderTime||'');
 const issues=[];
 if(command.dateUnclear)issues.push('Choose the intended date.');
 if(command.timeUnclear)issues.push('Enter the intended local time.');
 if(command.recurrenceError)issues.push('Choose one supported recurrence and interval.');
 if((['create','reschedule','snooze'].includes(operation)||configureOnEnable)&&!date&&!command.dateUnclear)issues.push('Choose a reminder date.');
 const originalSource=source||(row&&sourceOf(row));
 return {type:'confirm',operation,label:labels[operation],title,source:originalSource?target('captures',originalSource):null,
  target:row?target(row.group,record):null,originalDeadline:record?.due||proposal?.due||'',
  date,dueTime,recurrence,repeat,issues,needsTime:command.timeUnclear,configureOnEnable,
  ...(row?{snapshot:{status:record.status,date:reminderAnchor(record),time:reminderClock(record)}}:{proposal:{...proposal,kind,title,enabled:true}})};
}

export function applyVoicePlan(state,plan,values,{today=day(),time='00:00'}={}){
 if(plan.type!=='confirm')throw Error('Review an action first.');
 const {operation}=plan;
 const date=values.date||'',dueTime=values.dueTime||'';
 if(plan.needsTime&&!dueTime)throw Error('Confirm the local reminder time.');
 if(plan.source&&!state.captures.some(record=>record.id===plan.source.id))throw Error('The original capture is unavailable.');
 if(operation==='create'){
  const title=String(values.title||'').trim().slice(0,160);
  if(!title)throw Error('Enter a reminder title.');
  if(containsPaymentSecret(title))throw Error('Remove payment credentials from the reminder title.');
  const proposal={...plan.proposal,title,due:plan.originalDeadline||date,reminderStart:date,reminderTime:dueTime};
  const result=executeRecognized(state,proposal,{authorization:'review',source:plan.source?.id});
  if(!result.created)return 'An existing reminder already matches. Open it to make changes.';
  const group=proposal.kind==='obligation'?'obligations':'tasks';
  setAutomation(state,group,result.record.id,{due:date,dueTime,recurrence:values.recurrence,repeat:values.repeat,priority:'auto',reminderOnly:true});
  return 'Reminder saved for '+date+(dueTime?' at '+dueTime:'')+'.'+repeatText(values);
 }
 const {group,id}=plan.target;
 const record=state[group]?.find(item=>item.id===id);
 if(!openReminderTarget(group,record)||record.status!==plan.snapshot.status||reminderAnchor(record)!==plan.snapshot.date||reminderClock(record)!==plan.snapshot.time)
  throw Error('This responsibility changed. Review the command again.');
 if(operation==='reschedule'){
  setAutomation(state,group,id,{due:date,dueTime,recurrence:values.recurrence,repeat:values.repeat,priority:record.priority||'auto',dependsOn:record.dependsOn||[],reminderOnly:true});
  return 'Reminder rescheduled for '+date+(dueTime?' at '+dueTime:'')+'.'+repeatText(values);
 }
 if(operation==='complete'){
  if(group!=='tasks')throw Error('Use the existing settlement review for financial actions.');
  transitionTask(state,record,'complete',today);
  return 'Responsibility completed.';
 }
 if(plan.configureOnEnable)setAutomation(state,group,id,{due:date,dueTime,recurrence:values.recurrence,repeat:values.repeat,
  priority:record.priority||'auto',dependsOn:record.dependsOn||[],reminderOnly:true});
 changeReminder(state,group,record,operation,{date,today,time});
 return operation==='snooze'?'Reminder snoozed until '+date+'.':operation==='resume'?'Reminders enabled.':operation==='pause'?'Reminders paused.':'Reminders disabled.';
}
