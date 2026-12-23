const bill=/\b(?:(?:electricity|power|water|internet|broadband|utility|phone)\s+(?:bill|invoice)|(?:college|tuition|semester|school|admission|exam)\s+fees?(?:\s+notice)?|(?:emi|installment|instalment)\s+(?:payment|schedule|due|amount)|pending payment|payment pending|unpaid|amount due|bill due|rent due|fees due|outstanding|payable|remaining balance)\b|बकाया|फीस भरने की|शुल्क जमा/i;
const renewal=/\b(?:subscription|membership|plan)\b.{0,60}\b(?:renew|renewal|renews|expires|expiring|next billing|auto.?renew)\b|\b(?:renewal date|next billing date)\b/i;
const refund=/\b(?:refund|refundable|security deposit|deposit refund|lent|repayment|udhaar)\b|वापसी|उधार/i;
const normalize=value=>String(value??'').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ')||'';
const comparableReference=value=>normalize(value).replaceAll(' ','');
const deadline='(?:due(?: date)?|payment due(?: date)?|pay(?:ment)? by|last date(?: for (?:payment|submission))?|fees bharne ki last date|payment deadline|refund deadline|expected refund(?: by)?|repay(?:ment)? by|renewal date|next billing date|emi date|installment date|जमा करने की अंतिम तिथि|अंतिम तिथि)';
const amountLabel='(?:amount(?: due| paid| expected| refunded)?|total(?: due)?|grand total|fees? (?:amount|payable)|(?:emi|instal{1,2}ment|refund|deposit) amount|expected refund amount|outstanding balance|balance due|बकाया राशि|देय राशि|वापसी राशि)';
const labeled=new RegExp('^(?:'+deadline+'|'+amountLabel+'|invoice date|billing date|refund(?: date| status)?|deposit|status|payment status|invoice (?:no\\.?|number|id)|bill (?:no\\.?|number|id)|merchant|biller|provider|organization|issuer|payee|recipient|transaction(?: id| reference)|utr|rrn|reference)\\s*[:#=]','i');
const labeledDate=new RegExp('^'+deadline+'\\s*[:=]\\s*(.*)','i');
const inlineDate=new RegExp('(?:^|\\s)(?:'+deadline+'|renews(?: on)?)(?:\\s*[:=]\\s*|\\s+(?:on\\s+)?)(.+)','i');
const labeledAmount=new RegExp('^'+amountLabel+'\\s*[:=]\\s*(.+)','i');

export function refundStatus(text){
 if(/\b(?:not (?:yet )?(?:received|credited)|yet to (?:receive|be credited)|initiated|processing|pending|expected|awaiting|requested|in progress)\b/i.test(text))return 'pending';
 if(/\b(?:refund|repayment)\s+(?:was\s+)?(?:received|credited|returned)\b|\b(?:refund|repayment) status\s*[:=]\s*(?:received|credited|returned)\b|\b(?:refund|repayment)\b[^\n]{0,90}\n(?:refund status|status)\s*[:=]\s*(?:received|credited|returned)\b/i.test(text))return 'reported-received';
 if(/\b(?:refund|repayment)\b/i.test(text)&&/\bcredited to (?:your|my|the) (?:bank )?account\b/i.test(text))return 'reported-received';
 return '';
}

export function financialDetail(line){return labeled.test(line)||/^(?:i|we|he|she|they) will repay by\b/i.test(line)}
export function financialHeader(line){return bill.test(line)||refund.test(line)||renewal.test(line)||/\b(?:subscription|membership|bill)\b/i.test(line)||
 /\b(?:payment screenshot|payment receipt|transaction (?:status|receipt)|invoice|receipt|paid|borrowed|owe|liya|restaurant|spent|kharch)\b/i.test(line)}
export function financialIntent(line,nearby,fields,{base,extract,physicalBorrow=false}={}){
 const lines=nearby.split('\n');
 const details=lines.slice(1);
 const proof={...fields};
 const labeledDeadlines=details.map(row=>row.match(labeledDate)?.[1]||
  (/^(?:i|we|he|she|they) will repay by\b/i.test(row)?row.match(inlineDate)?.[1]:null)).filter(Boolean);
 const inlineDeadline=line.match(inlineDate)?.[1];
 const explicitDates=labeledDeadlines.length?labeledDeadlines:inlineDeadline?[inlineDeadline]:[];
 const pending=/\b(?:payment|transaction)\b/i.test(line)&&details.some(row=>/^(?:payment )?status\s*[:=]\s*(?:pending|unpaid|outstanding)\b/i.test(row));
 const billLike=bill.test(line)||pending||/\b(?:bill|fees?|emi|installment|instalment)\b/i.test(line)&&details.some(row=>labeledDate.test(row));
 const refundLike=refund.test(line)&&!(/\bnon[- ]refundable\b/i.test(line)&&!/\brefund\b/i.test(line));
 const debt=!physicalBorrow&&/\b(?:borrowed|owe|liya|borrow)\b|लिया/i.test(line);
 const lent=/\b(?:lent|loaned|borrowed from me|borrowed from us|owes? me|owes? us|udhaar (?:diya|diye))\b/i.test(line);
 const direction=/\b(?:lent me|lent us|i owe|we owe)\b/i.test(line)?'outgoing':lent?'incoming':debt?'outgoing':
  /\b(?:refund|refundable|deposit)\b/i.test(line)?'incoming':'';
 const renew=renewal.test(line)||details.some(row=>/^(?:renewal date|next billing date)\s*[:=]/i.test(row));
 const finance=refundLike||debt||billLike||renew;
 if(finance){
  // A date on a receipt may be its issue or payment date, not its deadline.
  delete proof.date;
  delete proof.time;
  if(explicitDates.length){
   const evidence=explicitDates.map(value=>extract(value,base));
   const dates=evidence.map((fields,index)=>fields.date||{value:'',evidence:explicitDates[index].slice(0,160)});
   proof.date=new Set(dates.map(date=>date.value)).size>1?{value:'',evidence:'Conflicting deadlines'}:dates[0];
   if(proof.date.value&&evidence.length===1&&evidence[0].time)proof.time=evidence[0].time;
  }
 }
 const amountRows=lines.filter(row=>labeledAmount.test(row));
 const preferred=amountRows.filter(row=>/^(?:amount due|total due|refund amount|expected refund amount|deposit amount|fees? (?:amount|payable)|(?:emi|instal{1,2}ment) amount|outstanding balance|balance due|बकाया राशि|देय राशि|वापसी राशि)\s*[:=]/i.test(row));
 const amounts=(preferred.length?preferred:amountRows).map(row=>{
  const value=row.match(labeledAmount)[1];
  const extracted=extract(/^\d[\d,]*(?:\.\d{1,2})?$/.test(value)?'INR '+value:value,base).amount;
  return extracted&&{...extracted,evidence:row};
 }).filter(Boolean);
 const values=[...new Set(amounts.map(entry=>entry.value))];
 if(values.length===1)proof.amount=amounts[0];
 if(values.length>1)proof.amount={value:null,evidence:'Conflicting labeled amounts',confidence:'Review'};
 if(finance&&!amounts.length&&details.some(row=>/^(?:tax|gst|discount|subtotal|previous balance|amount paid)\s*[:=]/i.test(row))){
  // A tax or discount by itself is insufficient evidence of what is owed.
  proof.amount=extract(line,base).amount;
 }
 const merchant=nearby.match(/(?:^|\n)\s*(?:merchant|provider|biller|organization|issuer|payee|recipient)\s*[:=]\s*([^\n]+)/i);
 if(merchant)proof.merchant={value:merchant[1].trim().slice(0,100),evidence:merchant[0].trim()};
 const ref=nearby.match(/\b(?:bill|invoice)\s*(?:no\.?|number|id)\s*[:#=]\s*([\w/-]{4,40})/i);
 if(ref)proof.reference={value:ref[1],evidence:ref[0]};
 const statusText=nearby.toLowerCase();
 const denied=/\b(?:not paid|unpaid|pending|not successful|failed|unsuccessful|declined)\b/.test(statusText);
 const zero=/\b(?:balance|amount) due\s*[:=]?\s*(?:inr\s*|\u20b9\s*)?0(?:\.00)?(?![\d.])/.test(statusText);
 const paid=zero||!denied&&(/\b(?:paid on|paid in full|already paid|status\s*:\s*paid|settled)\b/.test(statusText)||
  /\bpaid\b/i.test(line));
 const successful=!denied&&/\b(?:payment successful|transaction successful|upi paid|debited|payment received|(?:payment |transaction )?status\s*[:=]\s*(?:success|successful))\b|भुगतान सफल/u.test(statusText);
 const receipt=refundStatus(nearby);
 if(refundLike&&receipt==='reported-received')return {label:'Refund confirmation',fields:proof};
 if(refundLike||debt||lent)return {kind:'obligation',label:direction==='outgoing'?'Money borrowed':'Refund / receivable',fields:proof,
  direction,needsDirection:!direction,repeat:direction==='outgoing'?0:3,financialStatus:direction==='outgoing'?'outstanding':'awaiting-receipt'};
 if(successful)return {label:'Payment receipt',fields:proof};
 if(billLike&&!paid&&!/\b(?:failed|declined|cancelled|canceled)\b/.test(statusText))return {kind:'obligation',label:pending?'Pending payment':'Bill due',fields:proof,
  direction:'outgoing',repeat:0,financialStatus:'outstanding',needsDeadline:true};
 if(renew)return {kind:'renewal',label:'Subscription renewal',fields:proof,repeat:0,financialStatus:'renewal',needsDeadline:true};
 if(!zero&&proof.amount?.value&&/\b(?:receipt|paid|restaurant|invoice|spent|kharch|purchase total|grand total)\b|रसीद/u.test(statusText)){
  return {kind:'expense',label:/\binvoice\b/.test(statusText)?'Product invoice':'Expense record',fields:paid?{...proof,date:fields.date}:proof,
   category:/hotel|flight|train/.test(statusText)?'Travel':/restaurant|food|canteen/.test(statusText)?'Food':'Other'};
 }
 return null;
}

export function moneyMatches(state,action,exceptId=''){
 if(!['obligation','payment','renewal'].includes(action.kind))return [];
 const list=action.kind==='payment'?state.payments:action.kind==='obligation'?state.obligations:state.tasks.filter(record=>record.kind==='renewal');
 const ref=comparableReference(action.reference||action.fields?.reference?.value);
 const merchant=normalize(action.merchant||action.fields?.merchant?.value||action.payee||action.fields?.recipient?.value||action.fields?.organization?.value);
 const title=normalize(action.title);
 return list.flatMap(record=>{
  if(record.id===exceptId||record.status==='cancelled'||action.kind==='obligation'&&record.direction!==action.direction)return [];
  if(action.kind==='renewal'&&action.financialStatus&&record.financialStatus&&action.financialStatus!==record.financialStatus)return [];
  const storedRef=comparableReference(record.reference||record.actionMeta?.reference);
  const sameRef=ref&&ref===storedRef;
  if(action.kind==='obligation'&&ref&&storedRef&&!sameRef&&ref===comparableReference(action.fields?.reference?.value))return [];
  const sameMerchant=merchant&&merchant===normalize(record.merchant||record.payee);
  const samePayeeId=action.vpa&&normalize(action.vpa)===normalize(record.vpa);
  const sameAmount=action.kind==='renewal'||Number.isSafeInteger(action.amount)&&action.amount===(record.repayments?.[0]?.previous??record.amount);
  const sameDate=Boolean(action.due&&action.due===record.due);
  const sameTitle=Boolean(title&&title===normalize(record.title));
  const differentTime=action.kind==='payment'&&action.dueTime&&record.dueTime&&action.dueTime!==record.dueTime;
  const conflicting=(action.due&&record.due&&!sameDate)||(merchant&&(record.merchant||record.payee)&&!sameMerchant)||
   (action.vpa&&record.vpa&&!samePayeeId)||differentTime||(action.kind==='renewal'&&!sameTitle);
  if(action.kind==='payment'&&action.source&&action.source===record.source&&samePayeeId&&sameAmount&&sameDate&&(action.dueTime||'')===(record.dueTime||''))
   return [{record,definite:true,reason:'Same saved QR, amount and schedule'}];
  if(sameRef)return [{record,definite:Boolean(sameAmount&&!conflicting),reason:sameAmount&&!conflicting?'Same reference and amount':'Same reference with different details'}];
  if(action.kind==='obligation'&&sameAmount&&sameMerchant&&sameTitle&&(!action.due||!record.due))
   return [{record,definite:false,reason:'Same amount, merchant and title with an unconfirmed deadline'}];
  if(!sameAmount||!sameDate||!sameMerchant&&!samePayeeId&&!sameTitle)return [];
  return [{record,definite:false,reason:'Same amount, date and recipient or title'}];
 });
}
