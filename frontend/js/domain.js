export const uid=()=>globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+Math.random().toString(36).slice(2);
let workspaceFormatter,workspaceZone='';
export function useWorkspaceTimeZone(zone=''){
 if(zone===workspaceZone)return;
 workspaceZone=zone;
 try{workspaceFormatter=zone?new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}):null}
 catch{workspaceFormatter=null}
}
export function workspaceClock(now=new Date()){
 if(workspaceFormatter){
  const parts=Object.fromEntries(workspaceFormatter.formatToParts(now).map(({type,value})=>[type,value]));
  return {day:parts.year+'-'+parts.month+'-'+parts.day,time:parts.hour+':'+parts.minute};
 }
 return {day:day(now),time:[now.getHours(),now.getMinutes()].map(n=>String(n).padStart(2,'0')).join(':')};
}
export function day(date){
 if(!date)return workspaceClock().day;
 return date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0')+'-'+String(date.getDate()).padStart(2,'0');
}
export function addDays(date,n){const d=new Date(typeof date==='string'?date+'T12:00:00':date);d.setDate(d.getDate()+Number(n));return day(d)}
export const inr=p=>'₹'+(Number(p||0)/100).toLocaleString('en-IN',{maximumFractionDigits:2});
export const niceDate=s=>s?new Date(s+'T12:00:00').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:s.slice(0,4)!==day().slice(0,4)?'numeric':undefined}):'No date';
export const dueLabel=s=>!s?'No date':s===day()?'Today':s===addDays(day(),1)?'Tomorrow':s<day()?'Overdue · '+niceDate(s):niceDate(s);
export const clean=()=>({version:1,demo:false,tasks:[],captures:[],transactions:[],obligations:[],payments:[],events:[],contacts:[],settings:{weekly:true,interval:7,autoNotes:true,displayName:'Friend',notifications:false}});
export function sample(){
 const s=clean(),t=day();s.demo=true;
 s.events=[{id:'trip',title:'Dehradun getaway',date:addDays(t,-5),type:'Travel'},{id:'college',title:'Semester 4',date:t,type:'Academic'}];
 s.contacts=[{id:'harsh',name:'Harsh',vpa:''}];
 s.tasks=[
 {id:'note-1',title:'Graph traversal — BFS & DFS',kind:'notes',subject:'Data Structures',due:addDays(t,0),repeat:7,enabled:true,status:'pending',eventId:'college',created:addDays(t,-7)},
 {id:'note-2',title:'Normalization & functional dependencies',kind:'notes',subject:'DBMS',due:addDays(t,3),repeat:7,enabled:true,status:'pending',eventId:'college',created:addDays(t,-4)},
 {id:'task-1',title:'Submit minor project synopsis',kind:'assignment',due:addDays(t,1),repeat:0,enabled:true,status:'pending',eventId:'college',created:t},
 {id:'task-2',title:'Return Harsh’s book',kind:'commitment',due:addDays(t,2),repeat:7,enabled:true,status:'pending',created:t},
 {id:'task-3',title:'Renew bike insurance',kind:'renewal',due:addDays(t,7),repeat:0,enabled:true,status:'pending',created:t}];
 s.captures=[{id:'cap-1',name:'Data Structures whiteboard',text:'Lecture: Graph traversal BFS and DFS',labels:['Lecture notes'],created:addDays(t,-7),eventId:'college',reviewed:true},
 {id:'cap-2',name:'Hotel security deposit receipt',text:'Refundable security deposit ₹2000',labels:['Refund / deposit'],created:addDays(t,-5),eventId:'trip',reviewed:true},
 {id:'cap-3',name:'Electricity bill',text:'Electricity bill outstanding amount ₹1240 due '+addDays(t,1),labels:['Bill'],created:t,reviewed:false}];
 s.transactions=[{id:'tx1',title:'Hotel stay',category:'Travel',amount:360000,date:addDays(t,-5),status:'recorded',eventId:'trip'},{id:'tx2',title:'Bus tickets',category:'Travel',amount:126000,date:addDays(t,-4),status:'recorded',eventId:'trip'},{id:'tx3',title:'Canteen lunch',category:'Food',amount:24500,date:t,status:'recorded'},{id:'tx4',title:'Groceries',category:'Shopping',amount:78000,date:addDays(t,-1),status:'recorded'}];
 s.obligations=[{id:'ob1',title:'Hotel security deposit',direction:'incoming',amount:200000,due:t,status:'pending',eventId:'trip',repeat:3},{id:'ob2',title:'Shopping refund',direction:'incoming',amount:129900,due:addDays(t,2),status:'pending',repeat:3},{id:'ob3',title:'Harsh repayment',direction:'incoming',amount:50000,due:addDays(t,5),status:'pending',repeat:7},{id:'ob4',title:'Electricity bill',direction:'outgoing',amount:124000,due:addDays(t,1),status:'pending'}];
 s.payments=[{id:'pay1',title:'Electricity bill',payee:'Electricity provider',vpa:'',amount:124000,due:addDays(t,1),status:'scheduled',obligationId:'ob4'}];return s;
}
export function parseAmount(text){
 const m=String(text).match(/(?:₹|\b(?:rs\.?|inr|rupees?)\s*)\s*(\d[\d,]*(?:\.\d{1,2})?)(?![\d,]|\.\d)/i)||String(text).match(/(?<![\d.,-])(\d[\d,]*(?:\.\d{1,2})?)\s*(?:rupees?|rupaye|rs\.?|inr)\b/i);
 if(!m)return null;return paise(m[1].replaceAll(',',''));
}
export function paise(x){
 if(!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(String(x)))return null;
 const n=Number(x);return n>0&&n<=10000000?Math.round(n*100):null
}
export function parseDate(s,now=new Date()){
 const raw=String(s), lower=raw.toLowerCase(), today=day(now);
 const valid=(y,m,d)=>{const dt=new Date(y,m-1,d,12);return dt.getFullYear()===y&&dt.getMonth()===m-1&&dt.getDate()===d?day(dt):null};
 let x=raw.match(/\b(20\d\d)-(\d{1,2})-(\d{1,2})\b/);if(x)return valid(+x[1],+x[2],+x[3]);
 x=raw.match(/\b(\d{1,2})[\/-](\d{1,2})[\/-](20\d\d)\b/);if(x)return valid(+x[3],+x[2],+x[1]);
 if(/\b(tomorrow|kal)\b/.test(lower))return addDays(today,1);
 if(/\b(today|aaj)\b/.test(lower))return today;
 x=lower.match(/\b(?:in|after)\s+(\d+)\s+days?\b/);if(x&&+x[1]<366)return addDays(today,+x[1]);
 const months=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
 x=lower.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan\w*|feb\w*|mar\w*|apr\w*|may|jun\w*|jul\w*|aug\w*|sep\w*|oct\w*|nov\w*|dec\w*)(?:\s+(20\d\d))?\b/);
 if(x){const m=months.indexOf(x[2].slice(0,3))+1,y=x[3]?+x[3]:now.getFullYear();return valid(y,m,+x[1])}
 return null;
}
export function parseUPI(text){
 try{const url=new URL(String(text).trim());if(url.protocol!=='upi:'||url.hostname!=='pay')return null;
 if(url.username||url.password||url.port||url.pathname&&url.pathname!=='/'||url.hash)return null;
 for(const key of ['pa','pn','am','cu','tr','tn'])if(url.searchParams.getAll(key).length>1)return null;
 const currency=url.searchParams.get('cu');if(currency&&currency.toUpperCase()!=='INR')return null;
 const vpa=url.searchParams.get('pa')||''; if(!validVpa(vpa))return null;
 const rawAmount=url.searchParams.get('am');
 if(rawAmount!==null&&(!/^\d+(?:\.\d{1,2})?$/.test(rawAmount)||!paise(rawAmount)))return null;
 const reference=(url.searchParams.get('tr')||'').slice(0,120);
 const description=(url.searchParams.get('tn')||'').slice(0,160);
 return {vpa,payee:(url.searchParams.get('pn')||vpa).slice(0,80),amount:paise(url.searchParams.get('am')),...(reference?{reference}:{}),...(description?{description}:{})};
 }catch{return null}
}
export const validVpa=s=>/^[a-zA-Z0-9._-]{1,100}@[a-zA-Z0-9.-]{2,50}$/.test(String(s||''));
export function applyAction(s,a,source='',eventId=''){
 const base={id:uid(),title:a.title.trim(),source,eventId,created:day()};
 if(!base.title)throw Error('Enter a title');
 if(['expense','obligation','payment'].includes(a.kind)&&(!Number.isInteger(a.amount)||a.amount<=0))throw Error('Confirm a valid amount');
 if(a.repeat!=null&&(!Number.isInteger(a.repeat)||a.repeat<0||a.repeat>365))throw Error('Repeat interval must be 0–365 whole days');
 if(a.kind==='expense')s.transactions.unshift({...base,amount:a.amount,category:a.category||'Other',date:a.due||day(),status:'recorded'});
 else if(a.kind==='obligation')s.obligations.unshift({...base,direction:a.direction||'incoming',amount:a.amount,due:a.due||'',status:'pending',repeat:Number(a.repeat||0)});
 else if(a.kind==='payment'){if(a.vpa&&!validVpa(a.vpa))throw Error('Invalid UPI ID'); s.payments.unshift({...base,payee:a.payee||a.title,vpa:a.vpa||'',amount:a.amount,due:a.due||day(),status:'scheduled',obligationId:a.obligationId||'',reference:a.reference,description:a.description});}
 else if(a.kind==='event')s.events.unshift({...base,date:a.due||'',type:a.type||'Personal'});
 else s.tasks.unshift({...base,kind:a.kind,subject:a.subject||'',due:a.due||'',repeat:Number(a.repeat||0),enabled:a.enabled!==false,status:'pending'});
 return base.id;
}
export const isOpenTask=task=>task?.status==='pending'||task?.status==='in-progress';
export function stats(s){
 const pending=s.tasks.filter(isOpenTask);
 return {notes:pending.filter(t=>t.kind==='notes').length,tasks:pending.length,recover:s.obligations.filter(o=>o.direction==='incoming'&&o.status==='pending').reduce((n,o)=>n+o.amount,0),due:pending.filter(t=>t.enabled&&t.due&&t.due<=day()).length};
}
