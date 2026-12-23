import {financialDetail,financialHeader,financialIntent} from './financial-recognition.js';
import {unfinishedIntent,reminderSuggestion} from './unfinished-recognition.js';
import {addDays,day,parseAmount,parseUPI,validVpa} from './domain.js';

const numberWords={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,ek:1,do:2,teen:3,char:4,paanch:5,chhe:6,saat:7,'एक':1,'दो':2,'तीन':3,'चार':4,'पांच':5,'छह':6,'सात':7};
const weekdays=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
const months='january february march april may june july august september october november december'.split(' ');
const digits=value=>String(value).replace(/[०-९]/g,d=>String(d.charCodeAt(0)-2406));
const count=value=>numberWords[value]??Number(value);
const normalize=value=>digits(value).normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu)?.join(' ')||'';
const field=(value,evidence)=>({value,evidence,confidence:value===''||value==null?'Review':'High'});
const monthNames=months.map(name=>name.slice(0,3)+'(?:'+name.slice(3)+')?').join('|');
const datePatterns=[
 String.raw`\b(20\d\d)-(\d\d?)-(\d\d?)\b`,
 String.raw`\b(\d\d?)([/.-])(\d\d?)\2(20\d\d)\b`,
 String.raw`\b(\d\d?)(?:st|nd|rd|th)?\s+(${monthNames})(?:[ ,]+(20\d\d))?\b`,
 String.raw`\b(${monthNames})\.?\s+(\d\d?)(?:st|nd|rd|th)?(?:[ ,]+(20\d\d))?\b`
];
const dateRoles={
 assignment:/\b(?:submission deadline|submission date|submit (?:by|before)|due(?: date)?|deadline|last date)\b|जमा करने की(?: अंतिम तिथि)?|अंतिम तिथि/iu,
 exam:/\b(?:exam date|examination date|test date)\b|परीक्षा की तिथि/iu,
 renewal:/\b(?:expires?|expiry(?: date)?|expiration(?: date)?|return by|return deadline|valid until|warranty end date)\b|समाप्ति(?: तिथि)?/iu,
 appointment:/\bappointment (?:date|on)\b/iu,
 event:/\b(?:departure(?: date)?|travel date|check[ -]in(?: date)?)\b(?![ -]time)/iu
};
const administrativeDate=/\b(?:purchase date|date of purchase|purchased on|booking date|booked on|invoice date|billing date|bill date|issue date|notice date|issued on|printed on|created on|paid on|transaction date|document date|last updated)\b/i;
const contextDate=/^(?:date of (?:issue|notice)|issue date|notice date|document date|issued on|dated)(?:\s*[:=]\s*|\s+)(.+)$/i;

function calendarDates(text){
 const definitions=[m=>[m[1],m[2],m[3]],m=>[m[4],m[3],m[1]],
  m=>[m[3],months.findIndex(name=>name.startsWith(m[2]))+1,m[1]],
  m=>[m[3],months.findIndex(name=>name.startsWith(m[1]))+1,m[2]]];
 const found=[];
 for(const [index,pattern] of datePatterns.entries()){
  for(const match of text.matchAll(new RegExp(pattern,'gi'))){
   const [year,month,date]=definitions[index](match);
   const valid=new Date(Date.UTC(+year,+month-1,+date));
   const value=year&&valid.getUTCMonth()===+month-1&&valid.getUTCDate()===+date?valid.toISOString().slice(0,10):'';
   found.push({value,evidence:match[0],index:match.index});
  }
 }
 return found.sort((a,b)=>a.index-b.index)
  .filter((entry,index,all)=>!all.slice(0,index).some(prior=>prior.index+prior.evidence.length>entry.index));
}

export function recognitionDate(text,base=day()){
 const raw=digits(text).normalize('NFKC').toLowerCase();
 const dates=calendarDates(raw);
 if(dates.length){
  if(new Set(dates.map(date=>date.value)).size>1)return ['','Multiple dates'];
  return [dates[0].value,dates[0].evidence];
 }
 let m=raw.match(/\b(?:tomorrow|kal\s+tak)\b|कल तक/u);
 if(m)return [base?addDays(base,1):'',m[0]];
 m=raw.match(/\b(?:kal|agle hafte)\b|कल|अगले हफ्ते/u);
 if(m)return ['',m[0]];
 m=raw.match(/\b(?:today|aaj)\b|आज/u);
 if(m)return [base||'',m[0]];
 m=raw.match(/\b(?:after|in|within)\s+(\w+)\s+days?\b|([\p{L}\p{M}\d]+)\s+(?:दिन बाद|din baad|दिन के भीतर)/u);
 if(m&&count(m[1]||m[2])<=365&&count(m[1]||m[2])>=0)return [base?addDays(base,count(m[1]||m[2])):'',m[0]];
 m=raw.match(new RegExp('\\b(next|every) ('+weekdays.join('|')+')\\b'));
 if(m){
  const weekday=new Date(base+'T12:00:00').getDay();
  return [base?addDays(base,((weekdays.indexOf(m[2])-weekday+6)%7)+1):'',m[0]];
 }
 return ['', ''];
}

function roleDate(rows,kind,base){
 const cue=dateRoles[kind];
 const matches=rows.flatMap(row=>{
  const match=cue?.exec(row);
  if(!match)return [];
  const tail=row.slice(match.index+match[0].length).split(administrativeDate)[0];
  const [value,evidence]=recognitionDate(tail,base);
  return evidence?[field(value,evidence)]:[];
 });
 if(new Set(matches.map(date=>date.value)).size>1)return field('','Conflicting deadlines');
 return matches[0];
}

export function extractRecognitionFields(source,base){
 const text=digits(source);
 const [date,dateEvidence]=recognitionDate(text,base);
 const fields={};
 if(dateEvidence)fields.date=field(date,dateEvidence);
 const values=[...text.matchAll(/(?:₹|\b(?:INR|Rs\.?|rupees?)\s*)\s*(\d[\d,]*(?:\.\d+)?)(?![\d,]|\.\d)|(?<![\d.,-])(\d[\d,]*(?:\.\d+)?)\s*(?:rupees?|rupaye|रुपये|rs\.?|inr)(?!\p{L})/giu)];
 for(const match of values){
  const value=match[1]||match[2];
  if(!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/.test(value))continue;
  const amount=parseAmount('INR '+value);
  if(amount) {
   if(fields.amount&&fields.amount.value!==amount){fields.amount=field(null,'Multiple amounts');break}
   fields.amount=field(amount,match[0]);fields.currency=field('INR',match[0]);
  }
 }
 const labeled={
  person:/(?:^|\n)\s*(?:name|passenger|customer|student)\s*[:=]\s*([^\n]+)/i,
  organization:/(?:^|\n)\s*(?:organization|merchant|issued by|provider)\s*[:=]\s*([^\n]+)/i,
  subject:/(?:^|\n)\s*subject\s*[:=]\s*([^\n]+)/i,
  topic:/(?:^|\n)\s*(?:topic|chapter)\s*[:=]\s*([^\n]+)/i,
  product:/(?:^|\n)\s*(?:product|item|model)\s*[:=]\s*([^\n]+)/i,
  recipient:/(?:^|\n)\s*(?:payee|recipient|paid to)\s*[:=]\s*([^\n]+)/i,
  reference:/\b(?:utr|transaction id|transaction reference|rrn|reference|(?:bill|invoice) (?:no\.?|number|id))\s*[:#=]\s*([\w/-]{4,40})/i,
  booking:/\b(?:pnr|booking id|booking reference)\s*[:#=]\s*([\w-]{4,36})/i,
  destination:/(?:^|\n)\s*(?:destination|arrival city|location|to)\s*[:=]\s*([^\n]+)/i,
  time:/\b((?:[01]?\d|2[0-3]):[0-5]\d(?:\s*(?:am|pm))?|(?:0?[1-9]|1[0-2])\s*(?:am|pm))\b/i,
  venue:/(?:^|\n)\s*(?:venue|room|classroom)\s*[:=]\s*([^\n]+)/i,
  duration:/\bduration\s*[:=]\s*(\d+\s*(?:hours?|minutes?|mins?|hrs?))/i,
  syllabus:/(?:^|\n)\s*syllabus\s*[:=]\s*([^\n]+)/i,
  faculty:/(?:^|\n)\s*(?:faculty|instructor|teacher)\s*[:=]\s*([^\n]+)/i,
  warranty:/\bwarranty\s*[:=]?\s*(\d+\s*(?:months?|years?))/i
 };
 for(const [name,pattern] of Object.entries(labeled)){
  const match=text.match(pattern);if(match)fields[name]=field(match[1].trim().slice(0,120),match[0].trim().slice(0,160));
 }
 const vpa=text.match(/\b[\w.-]+@[\w.-]+\b/)?.[0];
 if(vpa&&validVpa(vpa))fields.vpa=field(vpa,vpa);
 return fields;
}

const rules=[
 ['notes','Lecture notes',/\b(?:lecture|whiteboard|class notes|notes|bfs|dfs|theorem|normalization)\b|व्याख्यान|कक्षा के नोट्स/u],
 ['assignment','Assignment',/\b(?:assignment|homework|submission|submit)\b|असाइनमेंट|जमा करें|जमा करने की अंतिम तिथि/u],
 ['exam','Exam / test',/\b(?:exam|test|quiz)\b|परीक्षा/u],
 ['renewal','Renewal / expiry',/\b(?:warranty|insurance|expiry|expiration|expires|renewal|return window|return deadline|return by|use before|best before)\b|समाप्ति|वैधता/u],
 ['appointment','Appointment',/\b(?:appointment|consultation)\b/i],
 ['event','Travel / booking',/\b(?:ticket|departure|flight|train|hotel booking)\b|टिकट|प्रस्थान/u],
 ['commitment','Commitment',/\b(?:remind me|commitment|promise|return.*book|bring.*book|le aana|yaad dila|to.do)\b|याद दिला/u]
];
function segments(text){
 return text.split(/\r?\n|;|(?<=[.!?])\s+(?=[A-Z])|,\s+(?=(?:assignment|exam|warranty|return by|refundable security deposit)\b)/gi)
  .map(line=>line.trim()).filter(Boolean).slice(0,300);
}
const moneyKinds=new Set(['expense','obligation','payment']);
const taskKinds=new Set(['notes','assignment','exam','renewal','commitment','borrowed','pickup','appointment','departure']);

function explicitNoticeDates(rows){
 return [...new Set(rows.flatMap(line=>calendarDates(digits(line.match(contextDate)?.[1]||'').toLowerCase()).map(date=>date.value)))];
}

export function recognizeDocumentPages(pages,context={}){
 const dates=explicitNoticeDates(pages.flatMap(page=>segments(page.text)));
 const noticeDate=dates.length===1?dates[0]:'';
 return pages.map(page=>{
  const report=recognize(page.text,{...context,document:true,noticeDate});
  return {...report,actions:report.actions.map(action=>({...action,pdfPage:page.page}))};
 });
}

export function recognize(text,{settings={},base=day(),qr='',workspace,currentId,visual=[],document=false,noticeDate}={}){
 const raw=String(text||'').slice(0,100000);
 const rows=segments(raw),actions=[],categories=new Set();
 const dates=explicitNoticeDates(rows);
 const notice=dates.length===1?dates[0]:dates.length?'':noticeDate||'';
 const relativeBase=notice||(!document?base:'');
 const documentFields=extractRecognitionFields(raw,relativeBase);
 if(notice)documentFields.noticeDate=field(notice,'Explicit notice date');
 const add=(kind,label,line,fields,extra={})=>{
  categories.add(label);
  const title=(extra.title||line).slice(0,140);
  const due=extra.due??fields.date?.value??'';
  const missing=[];
  if(moneyKinds.has(kind)&&!fields.amount?.value)missing.push('Confirm amount');
  if(extra.needsDirection)missing.push('Confirm who owes the money');
  if(kind==='payment')missing.push('Verify the recipient and amount, then choose the local payment date and time');
  if(fields.date&&!fields.date.value)missing.push('Confirm date and year');
  const needsDate=['exam','assignment','renewal','appointment'].includes(kind)||extra.departure||extra.needsDeadline;
  if(needsDate&&!due&&!fields.date)missing.push('Confirm the relevant date before scheduling');
  if((kind==='appointment'||extra.departure)&&fields.time&&/\b(?:UTC|GMT|IST|EST|EDT|PST|PDT|CET)\b|[+-]\d{2}:\d{2}/i.test(line))missing.push('Confirm what time this is in your local time zone');
  if((kind==='appointment'||extra.departure)&&(
   extra.invalidTime||!fields.time&&/\b\d{1,2}:\d{2}\b/.test(line)||
   fields.time&&/\b(?:0{1,2}|1[3-9]|2[0-3]):[0-5]\d\s*(?:am|pm)/i.test(fields.time.value)))missing.push('Confirm the appointment or departure time');
  const confidence=(!missing.length&&(due||fields.amount?.value||kind==='notes'&&fields.subject))?'High':'Review';
  actions.push({kind,label,title,due,selected:!moneyKinds.has(kind)&&!missing.length,confidence,missing,evidence:line.slice(0,350),fields, ...extra});
 };
 const code=parseUPI(qr)||parseUPI(raw);
 if(code){
  const evidence=(qr||raw).slice(0,350);
  add('payment','Saved QR payment',evidence,{amount:field(code.amount,evidence),vpa:field(code.vpa,evidence),recipient:field(code.payee,evidence)},{...code,title:'Payment to '+code.payee});
 }
 rows.forEach((line,index)=>{
  if(parseUPI(line))return;
  const lower=line.toLowerCase();
  const detail=/^(?:due(?: date)?|date|time|submission(?: deadline)?|exam date|expiry|expires|total|amount(?: due)?|(?:(?:flight|train|bus) )?departure(?: date| time)?|appointment (?:date|time)|pnr|booking reference|passenger|customer|venue|location|booking date|issue date)\s*[:=]|^(?:paid|booked|issued|printed|created) on\s/i;
  const details=[];
  for(const row of rows.slice(index+1,index+8)){if(!detail.test(row)&&!financialDetail(row)&&!administrativeDate.test(row)&&!contextDate.test(row)&&!/^जमा करने की[^:\n]*:/u.test(row)&&!/^(?:status|valid until|warranty end date|expiration date|check[ -]in|travel date|submission date|last date|जमा करने की अंतिम तिथि)\s*[:=]/iu.test(row))break;details.push(row)}
  const nearby=[line,...details].join('\n');
  const fields=extractRecognitionFields(nearby,relativeBase);
  const intent=unfinishedIntent(line,fields,{base,workspace});
  const previousRows=rows.slice(Math.max(0,index-7),index);
  const preceding=previousRows.findLast(row=>!detail.test(row)&&!financialDetail(row));
  const followsFinancialHeader=Boolean(preceding&&financialHeader(preceding));
  const money=(detail.test(line)||financialDetail(line))&&followsFinancialHeader?null:
   financialIntent(line,nearby,fields,{base:relativeBase,extract:extractRecognitionFields,physicalBorrow:intent?.kind==='borrowed'});
  const followsRenewal=Boolean(preceding&&rules.some(([kind,,pattern])=>kind==='renewal'&&pattern.test(preceding.toLowerCase())));
  const matched=rules.filter(([kind,,pattern])=>pattern.test(lower)&&!(kind==='commitment'&&(intent||money?.kind==='obligation'))&&
   !(kind==='renewal'&&(money?.kind==='renewal'||followsRenewal&&/^(?:expiry|expires)\s*[:=]/i.test(line)||
    followsFinancialHeader&&/^(?:renewal date|next billing date)\s*[:=]/i.test(line)))&&
   !(['assignment','exam'].includes(kind)&&(money?.kind==='obligation'||followsFinancialHeader&&financialDetail(line))));
  for(const [kind,label] of matched){
   if(document&&kind==='notes'&&!/\b(?:lecture|whiteboard|notes)\b/i.test(line)&&/\b(?:lecture notes|class notes|whiteboard)\b/i.test(preceding||''))continue;
   if(preceding&&/^(?:submission (?:date|deadline)|exam date|जमा करने की[^:\n]*)\s*[:=]/iu.test(line)
    &&rules.some(([type,,pattern])=>type===kind&&pattern.test(preceding.toLowerCase())))continue;
   if(['appointment','event'].includes(kind)&&detail.test(line)){
    if(/^(?:departure|appointment) time\b/i.test(line))continue;
    const anchor=rows.slice(Math.max(0,index-7),index).reverse().find(row=>!detail.test(row));
    if(anchor&&rules.some(([type,,pattern])=>type===kind&&pattern.test(anchor.toLowerCase())))continue;
   }
   if(['appointment','event'].includes(kind)&&/\b(?:cancelled|canceled|cancellation|voided|no longer valid)\b/i.test(nearby)){
    categories.add(kind==='event'?'Travel cancellation':'Appointment cancellation');continue;
   }
   if(kind==='notes'||kind==='assignment'){
    const completedStatus=details.some(row=>/^status\s*[:=]\s*(?:completed|submitted|turned in|done)\s*[.!]?$/i.test(row));
    const alreadyDone=kind==='notes'?/\bnotes\s+(?:already\s+|(?:are|were)\s+)(?:completed|done)\b/i:
     /\bassignment\s+(?:already\s+|(?:is|was)\s+)(?:submitted|completed|turned in)\b/i;
    if(completedStatus||alreadyDone.test(line)){categories.add(label);continue;}
   }
   if(kind==='appointment'&&/\b(?:attended|completed)\b/i.test(nearby))continue;
   if(kind==='commitment'&&matched.some(([other])=>other==='notes'||other==='assignment'))continue;
   const extra={};
   if(kind==='appointment'||kind==='event')extra.title=line;
   const repeat=lower.match(/(?:every|har|हर)\s+([\p{L}\p{M}\d]+)\s+(?:days?|din|दिन)/u);
   if(repeat&&count(repeat[1])>0&&count(repeat[1])<=365)extra.repeat=count(repeat[1]);
   if(/\bevery (?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i.test(line))extra.repeat=7;
   if(kind==='notes'){
    const named=line.match(/\b(?:my|on|subject:)\s+([\p{L}\p{M}][\p{L}\p{M} ]{2,60}?)\s+notes\b/iu)?.[1];
    const known=workspace?.tasks?.find(t=>t.subject&&normalize(line).includes(normalize(t.subject)))?.subject;
    const subject=documentFields.subject?.value||named||known||(/\b(?:bfs|dfs|graph algorithms)\b/i.test(raw)?'Data Structures':/\b(?:dbms|normalization|sql)\b/i.test(raw)?'DBMS':'General');
    if(subject!=='General')fields.subject=field(subject,documentFields.subject?.evidence||line);
    extra.subject=subject;extra.repeat??=settings.weekly===false?0:Number(settings.interval||7);
    extra.enabled=extra.repeat>0;extra.due=extra.repeat?addDays(base,extra.repeat):'';
    extra.title='Complete notes: '+(documentFields.topic?.value||line);
   }
   if(kind==='event'){
    extra.type='Travel';
    extra.departure=/\b(?:departure|flight|train|bus ticket|railway ticket)\b/i.test(line)&&!/\b(?:refund|cancelled|canceled)\b/i.test(line);
   }
   const focused=roleDate([line,...details],kind,relativeBase);
   const specificTime=nearby.match(/(?:departure|appointment) time\s*[:=]\s*([^\n]+)/i);
   const roleTime=specificTime&&extractRecognitionFields(specificTime[1],relativeBase).time;
   if(specificTime&&!roleTime)extra.invalidTime=true;
   const actionFields={
    ...fields,
    ...(focused?{date:focused}:{}),
    ...(roleTime?{time:roleTime}:{}),
   };
   if(kind==='renewal'){
    const financialMetadata=preceding&&/\b(?:renewal|warranty|invoice|receipt|return)\b/i.test(preceding)?
     extractRecognitionFields(previousRows.slice(previousRows.lastIndexOf(preceding)).join('\n'),base):{};
    actionFields.reference??=financialMetadata.reference;
    actionFields.organization??=financialMetadata.organization;
    extra.merchant=actionFields.organization?.value;
    extra.reference=actionFields.reference?.value;
    extra.financialStatus=/\breturn (?:window|deadline|by)\b/i.test(line)?'return-window':/\bwarranty\b/i.test(line)?'warranty':undefined;
    extra.needsDeadline=true;
   }
   if(!focused&&(['assignment','exam','appointment','event','renewal'].includes(kind))){
    const direct=administrativeDate.test(line)?'':line;
    const dateDetails=details.filter(row=>!administrativeDate.test(row)&&!contextDate.test(row));
    actionFields.date=extractRecognitionFields([direct,...dateDetails].join('\n'),relativeBase).date;
   }
   if(kind==='event'&&extra.departure&&!actionFields.date?.value)extra.needsDeadline=true;
   if(kind==='renewal'&&!focused)delete actionFields.date;
   if((extra.departure||kind==='appointment')&&documentFields.booking)actionFields.booking??=documentFields.booking;
   add(kind,label,nearby,actionFields,extra);
  }
  if(intent){
   const {kind,label,fields:proof,review,...extras}=intent;
   add(kind,label,nearby,proof,extras);
   if(review){actions.at(-1).missing.push(review);actions.at(-1).confidence='Review';actions.at(-1).selected=false;}
  }
  if(money){
   const {kind,label,fields:proof,...extra}=money;
   if(kind){
    add(kind,label,nearby,proof,{...extra,title:line.slice(0,140),
     merchant:proof.merchant?.value||proof.organization?.value||proof.recipient?.value,
     reference:proof.reference?.value,amount:proof.amount?.value??null});
   }else categories.add(label);
  }
  if(/\binvoice\b/.test(lower))categories.add('Product invoice');
  if(/\bhotel booking\b/.test(lower))categories.add('Hotel booking');
  if(/\b(?:certif(?:icate|ied)|award)\b/.test(lower))categories.add('Certificate');
 });
 const unique=actions.filter((a,i)=>actions.findIndex(b=>b.kind===a.kind&&normalize(b.title)===normalize(a.title)&&b.due===a.due&&b.amount===a.amount)===i);
 for(const action of unique){
  if(taskKinds.has(action.kind)||action.kind==='obligation'){const suggested=reminderSuggestion(action,{today:base,settings});Object.assign(action,{reminderStart:suggested.reminderStart,reminderTime:suggested.dueTime||undefined});}
  if(!taskKinds.has(action.kind))continue;
  if(workspace?.tasks?.some(t=>normalize(t.title)===normalize(action.title)&&t.kind===action.kind&&(t.due||'')===(action.due||''))){
   action.selected=false;action.missing.push('A matching responsibility already exists');
  }
 }
 return {actions:unique,categories:[...categories],fields:documentFields,visual,
  related:findRecognitionContext(raw,documentFields,workspace,currentId),
  confidence:unique.some(a=>a.confidence==='High')?'High':categories.size?'Review':'Unknown'};
}

const words=value=>new Set(normalize(value).split(' ').filter(token=>token.length>2));
export function findRecognitionContext(text,fields,workspace,currentId){
 if(!workspace||!text.trim())return [];
 const input=normalize(text), tokens=words(text), similar=[];
 for(const [group,records] of Object.entries({captures:workspace.captures,events:workspace.events,tasks:workspace.tasks,contacts:workspace.contacts,obligations:workspace.obligations})){
  for(const record of records||[]){
   if(group==='captures'&&record.id===currentId)continue;
   const name=record.title||record.name||'', phrase=normalize(name);
   const other=group==='captures'?words(record.text||''):new Set();
   const overlap=[...other].filter(word=>tokens.has(word)).length;
   const reference=fields.reference?.value||fields.booking?.value;
   const stored=record.reference||record.actionMeta?.reference||record.recognition?.fields?.reference?.value||record.recognition?.fields?.booking?.value||
    (reference&&group==='captures'?extractRecognitionFields(String(record.text||'').slice(0,40000),'').reference?.value:'');
   const sameRef=reference&&stored&&normalize(reference)===normalize(stored);
   const sameText=group==='captures'&&input.length>=24&&input===normalize(record.text||'');
   const similarText=other.size>=6&&overlap/(tokens.size+other.size-overlap)>=.65;
   if(sameRef||sameText||similarText||phrase.length>=4&&(' '+input+' ').includes(' '+phrase+' ')){
    similar.push({id:group+'/'+record.id,name,reason:sameRef?'Matching reference':sameText?'Matching text':similarText?'Similar text':'Saved name appears in text',duplicate:Boolean(sameRef||sameText||similarText)});
   }
  }
 }
 return similar.sort((a,b)=>Number(b.duplicate)-Number(a.duplicate)).slice(0,6);
}
