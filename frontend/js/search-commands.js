import {addDays,day} from './domain.js';

export const purposeLabels={bills:'Bills and payments',academics:'Academic responsibilities',travel:'Tickets and bookings',
 appointments:'Appointments',receipts:'Receipts and warranties',important:'Important documents',commitments:'Personal commitments',
 payments:'Payment QR and drafts',other:'Other captures'};
export const documentTypes={photo:'Photographs',screenshot:'Screenshots',pdf:'PDFs',qr:'Payment QR',text:'Text captures',protected:'Protected documents',record:'Records'};
export function capturePurpose(capture){
 if(capture.protected)return 'important';
 if(capture.purposeOverride&&purposeLabels[capture.purposeOverride])return capture.purposeOverride;
 const labels=(capture.labels||[]).join(' ').toLowerCase();
 if(/certificate|identity|insurance/.test(labels))return 'important';
 if(/qr/.test(labels))return 'payments';
 if(/bill|refund|receivable|fee/.test(labels))return 'bills';
 if(/lecture|academic|assignment|exam|notes/.test(labels))return 'academics';
 if(/travel|booking|ticket|departure/.test(labels))return 'travel';
 if(/appointment|consultation/.test(labels))return 'appointments';
 if(/receipt|warranty|return|invoice|expiry|expense/.test(labels))return 'receipts';
 if(/commitment|borrowed|pickup/.test(labels))return 'commitments';
 return 'other';
}
const rangeDays=(today,kind)=>{
 if(kind==='yesterday')return [addDays(today,-1),addDays(today,-1)];
 if(kind==='last week'){
  const index=(new Date(today+'T12:00:00').getDay()+6)%7;
  return [addDays(today,-index-7),addDays(today,-index-1)];
 }
 if(kind==='last month'){
  const first=today.slice(0,7)+'-01',previous=addDays(first,-1);
  return [previous.slice(0,7)+'-01',previous];
 }
 return [today,today];
};
const translations=[
 [/पिछले महीने|pichle mahine|pichhle mahine/gu,'last month'],[/पिछले हफ़्ते|पिछले हफ्ते|pichle hafte|pichhle hafte/gu,'last week'],
 [/(?<![\p{L}\p{M}])कल(?![\p{L}\p{M}])|\bkal\b/gu,'yesterday'],[/दिखाओ|बताओ|dikhao|batao/gu,'show'],[/ढूंढो|ढूँढो|खोजो|dhundo/gu,'find'],
 [/तस्वीरें|फोटो|(?:tasveerein|tasveer)/gu,'photos'],[/व्हाइटबोर्ड/gu,'whiteboard'],[/स्क्रीनशॉट/gu,'screenshots'],
 [/बिजली|bijli/gu,'electricity'],[/बिल/gu,'bill'],[/भुगतान/gu,'payment'],[/लंबित|बकाया/gu,'pending'],
 [/रिमाइंडर/gu,'reminder'],[/क्यूआर|q r/gu,'qr'],[/रसीद/gu,'receipt'],[/दस्तावेज़|दस्तावेज/gu,'documents'],
 [/अधूरा|अधूरे|अपूर्ण/gu,'not completed'],[/आज|\baaj\b/gu,'today'],
];
const command=/^(?:show|find|search|list|open|retrieve|where|what|where's)\b|\b(?:dikhao|dhundo)\b|दिखाओ|ढूँढो|खोजो/iu;
const normalized=raw=>translations.reduce((value,[find,to])=>value.replace(find,to),String(raw??'').normalize('NFKC').toLowerCase());
export function isRetrievalQuery(raw){
 const q=normalized(raw);
 return command.test(raw.trim())&&(
  /\b(?:documents?|captures?|photos?|screenshots?|pdfs?|receipts?|qr|last week|last month|yesterday)\b/.test(q)||
  /\b(?:responsibilit(?:y|ies)|tasks?)\b.*\b(?:not completed|finished|uncompleted)\b/.test(q)
 );
}
export function parseSearchQuery(raw,today=day()){
 let q=normalized(raw).trim().slice(0,240);
 const filters={};
 const natural=command.test(raw.trim())||/\b(?:last month|last week|yesterday|upcoming deadline|not completed)\b/.test(q);
 if(!natural)return {query:q,filters};
 const date=/\b(?:last month|last week|yesterday|today)\b/.exec(q)?.[0];
 if(date){
  [filters.capturedFrom,filters.capturedTo]=rangeDays(today,date);
  q=q.replace(date,' ');
 }
 if(/\b(?:upcoming deadlines?|due soon|upcoming due dates?)\b/.test(q)){
  filters.dueFrom=today;
  q=q.replace(/\b(?:upcoming deadlines?|due soon|upcoming due dates?)\b/g,' ');
 }
 if(/\b(?:not completed|uncompleted|incomplete|pending|unfinished)\b/.test(q)){
  filters.status='open';q=q.replace(/\b(?:not completed|uncompleted|incomplete|pending|unfinished)\b/g,' ');
 }else if(/\b(?:completed|resolved|finished)\b/.test(q)){
  filters.status='completed';q=q.replace(/\b(?:completed|resolved|finished)\b/g,' ');
 }
 if(/\bpayments?\b.*\b(?:reminders?|drafts?)\b/.test(q)){
  filters.group='payments';
  q=q.replace(/\bpayments?\b/g,' ');
 }else if(/\b(?:responsibilit(?:y|ies)|tasks?)\b/.test(q)){
  filters.group='tasks';
  q=q.replace(/\b(?:responsibilit(?:y|ies)|tasks?)\b/g,' ');
 }
 for(const [keyword,type] of [[/\bscreenshots?\b/g,'screenshot'],[/\b(?:photos?|photographs?)\b/g,'photo'],[/\bpdfs?\b/g,'pdf'],[/\bqr(?: code)?\b/g,'qr']]){
  if(keyword.test(q)&&!filters.type){filters.type=type;filters.group='captures';q=q.replace(keyword,' ')}
 }
 q=q.replace(/\blast\b/g,' ').replace(/['’]s\b/g,' ')
  .replace(/\b(?:show|find|search|list|open|retrieve|where|what|are|all|my|me|the|a|an|of|on|from|in|i|have|saved|imported|containing|that|it|is|for|with|please|reminders?|drafts?|documents?|captures?|ki|ke|ka|wali|wala)\b/g,' ')
  .replace(/(?<![\p{L}\p{M}])(?:मेरे|मेरी|मेरा|की|के|का|सभी)(?![\p{L}\p{M}])/gu,' ').replace(/[?!]+/g,' ').trim().replace(/\s+/g,' ');
 return {query:q,filters};
}
