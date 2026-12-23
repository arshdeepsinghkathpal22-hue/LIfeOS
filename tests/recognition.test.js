import test from 'node:test';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {recognize,recognizeDocumentPages,recognitionDate,extractRecognitionFields} from '../frontend/js/recognition.js';

test('cancellation absorbs its departure details without hiding a separate active booking',()=>{
 const result=recognize('Train ticket voided\nTrain departure: 2027-03-06 at 08:20\n\nFlight ticket\nFlight departure: 2027-03-07 at 13:10',{document:true,base:'2027-03-01'});
 assert.deepEqual(result.actions.map(action=>[action.departure,action.due,action.fields.time?.value]),[[true,'2027-03-07','13:10']]);
 assert.ok(result.categories.includes('Travel cancellation'));
});

test('a dated first-person commitment is recognized without an item dictionary entry',()=>{
 const result=recognize('We committed to deliver the poster by 2027-04-08',{document:true,base:'2027-04-01'});
 assert.deepEqual(result.actions.map(({kind,due})=>[kind,due]),[['commitment','2027-04-08']]);
 assert.equal(result.actions[0].selected,false);
 assert.equal(recognize('I promised to deliver the poster',{document:true,base:'2027-04-01'}).actions.length,0);
});

test('completed academic records do not create new reminders and other open work stays visible',()=>{
 const text='Class notes: graph traversal\nStatus: Done\nAssignment was submitted: poster\nDue date: 2027-04-04\nAssignment due: 2027-04-12';
 const result=recognize(text,{document:true,base:'2027-04-01'});
 assert.deepEqual(result.actions.map(({kind,due})=>[kind,due]),[['assignment','2027-04-12']]);
});
import {clean} from '../frontend/js/domain.js';
import {moneyMatches} from '../frontend/js/financial-recognition.js';

const options={base:'2026-12-21'};
const fixtures=[
 ['whiteboard','Lecture BFS and DFS\nAssignment due tomorrow\nExam 25/12/2026',['notes','assignment','exam']],
 ['Hindi printed notice','परीक्षा २५/१२/२०२६',['exam']],
 ['Hinglish loan','Maine Harsh ko ₹500 udhaar diye hain',['obligation']],
 ['recurring voice note','Remind me every seven days to complete my Operating Systems notes',['notes']],
 ['receipt','Restaurant invoice\nGrand total: INR 1,25,430.75',['expense']],
 ['paid utility bill','Electricity bill INR 550 paid on 2026-12-19',['expense']],
 ['payment screenshot','UPI payment successful INR 950\nUTR: 123456789019',[]],
 ['refund screenshot','Refund INR 500\nStatus: credited',[]],
 ['security deposit','Refundable security deposit INR 2,000.50',['obligation']],
 ['unpaid bill','Electricity bill INR 1,200.75 due 2026-12-25',['obligation']],
 ['invoice with multiple purposes','Product invoice INR 82,500.00\nWarranty expires 2027-12-25\nReturn by 2026-12-28',['expense','renewal','renewal']],
 ['travel ticket','Railway ticket departure 2026-12-25\nPNR: 1234567890',['event']],
 ['handwritten list transcript','Bring the library book; Return the maths book',['commitment','commitment']],
 ['Hindi bill','बकाया INR ५००',['obligation']],
 ['medicine packaging','Best before 25 December',['renewal']],
 ['unclear transcript','a.. x /// 3?',[]],
 ['ordinary photo transcript','',[]],
 ['unknown printout','Annual membership list',[]],
 ['UPI QR','upi://pay?pa=sample%40bank&pn=Sample&am=12.25',['payment']],
 ['refund sent','Refund received INR 1,250.45',[]],
 ['non-UPI QR','https://example.invalid/booking',[]],
];

test('evaluates labeled synthetic recognition fixtures',t=>{
 let tp=0,fp=0,fn=0,exact=0;
 const started=performance.now();
 for(const [name,text,expected] of fixtures){
  const actual=recognize(text,options).actions.map(action=>action.kind);
  const remaining=[...expected];
  for(const kind of actual){
   const index=remaining.indexOf(kind);
   if(index<0)fp++;else{tp++;remaining.splice(index,1)}
  }
  fn+=remaining.length;
  if(actual.slice().sort().join()===expected.slice().sort().join())exact++;
  assert.deepEqual(actual.slice().sort(),expected.slice().sort(),name);
 }
 t.diagnostic(JSON.stringify({samples:fixtures.length,exact,tp,fp,fn,milliseconds:Number((performance.now()-started).toFixed(2))}));
});

test('extracts grounded dates and amounts and leaves ambiguous information for review',t=>{
 const dates=[
  ['today','2026-12-21'],['tomorrow','2026-12-22'],['next monday','2026-12-28'],['after seven days','2026-12-28'],['every Sunday','2026-12-27'],
  ['25 December 2026','2026-12-25'],['25 December',''],['25/12/2026','2026-12-25'],
  ['2026-12-25','2026-12-25'],['kal',''],['agle hafte',''],['31/02/2026',''],['२५/१२/२०२६','2026-12-25']
 ];
 for(const [input,expected] of dates)assert.equal(recognitionDate(input,options.base)[0],expected,input);
 const amounts=[['₹1,25,430.75',12543075],['INR 1,234.01',123401],['INR 12.999',undefined],['INR 12,34',undefined],['५०० रुपये',50000],['₹500 and ₹250',null]];
 for(const [input,expected] of amounts)assert.equal(extractRecognitionFields(input,options.base).amount?.value,expected,input);
 const lecture=recognize(fixtures[0][1],options).actions;
 assert.deepEqual(lecture.map(a=>a.due),['2026-12-28','2026-12-22','2026-12-25']);
 const loan=recognize(fixtures[2][1],options).actions[0];
 assert.equal(loan.direction,'incoming');
 assert.equal(loan.selected,false);
 const note=recognize(fixtures[3][1],options).actions[0];
 assert.equal(note.repeat,7);assert.equal(note.subject,'Operating Systems');
 assert.equal(recognize('Remind me har saat din',options).actions[0].repeat,7);
 t.diagnostic(JSON.stringify({dates:dates.length,amounts:amounts.length}));
});

test('finds duplicate evidence without altering saved records',()=>{
 const workspace=clean();
 const text='Invoice details for online purchase\nTransaction ID: SAMPLE-123456\nTotal: INR 1230';
 workspace.captures.push({id:'same',name:'Saved invoice',text},{id:'different',name:'Unrelated document',text:'Meeting agenda and errands'});
 workspace.contacts.push({id:'friend',name:'Harsh'});
 const similar=recognize(text,{...options,workspace}).related;
 assert.deepEqual(similar.map(r=>[r.id,r.duplicate]),[['captures/same',true]]);
 assert.deepEqual(recognize(text,{...options,workspace,currentId:'same'}).related,[]);
 assert.ok(recognize('Maine Harsh ko INR 500 udhaar diye hain',{...options,workspace}).related.some(x=>x.id==='contacts/friend'&&!x.duplicate));
 assert.equal(workspace.captures.length,2);
});



test('financial documents distinguish amounts due and actionable deadlines from receipt dates',()=>{
 const cases=[
  ['Electricity bill\nAmount due: 935.50\nDue date: 27/12/2026','obligation','2026-12-27',93550],
  ['Water bill\nInvoice number: WB-11043\nAmount due: 850\nDue date: 2027-01-20','obligation','2027-01-20',85000],
  ['Broadband invoice\nProvider: Sample Fiber\nInvoice date: 2026-12-01\nTotal due: INR 498\nPayment due: 2027-01-09','obligation','2027-01-09',49800],
  ['College fee notice\nFees payable: Rs. 2,500\nLast date for submission: 2027-01-19','obligation','2027-01-19',250000],
  ['EMI payment schedule\nPayment deadline: 2027-03-11\nEMI amount: INR 2250','obligation','2027-03-11',225000],
  ['Subscription notice\nMerchant: Sample Media\nRenewal date: 2027-02-03\nAmount: INR 699','renewal','2027-02-03',69900],
  ['Hotel security deposit\nDeposit amount: INR 1000\nRefund deadline: 2027-01-12','obligation','2027-01-12',100000],
  ['I lent Karan Rs 1000. He will repay by 2027-01-12.','obligation','2027-01-12',100000],
 ];
 for(const [document,kind,due,amount] of cases){
  const {actions}=recognize(document,options);
  assert.deepEqual(actions.map(action=>[action.kind,action.due,action.amount]),[[kind,due,amount]],document);
  assert.deepEqual(actions[0].missing,[]);
 }
 const [pending]=recognize('Payment screenshot\nStatus: Pending\nRecipient: Test Service\nAmount: INR 700\nUTR: REF123',options).actions;
 assert.deepEqual([pending.amount,pending.merchant,pending.reference,pending.due],[70000,'Test Service','REF123','']);
 assert.equal(pending.missing.length,1);
 const conflict=recognize('Electricity bill\nDue date: 2027-01-05\nPay by: 2027-01-07\nAmount due: 1140',options).actions[0];
 assert.equal(conflict.due,'');
 assert.equal(conflict.amount,114000);
 assert.equal(conflict.fields.date.evidence,'Conflicting deadlines');
 assert.equal(recognize('Water bill\nAmount due: 0.00\nStatus: Paid',options).actions.length,0);
 const warranty=recognize('Warranty document\nExpiry: 2027-06-05',options).actions;
 assert.deepEqual(warranty.map(action=>action.due),['2027-06-05']);
 const shopping=recognize('Shopping invoice INR 3499\nReturn deadline: 2027-01-19',options).actions;
 assert.equal(shopping.find(action=>action.kind==='renewal').due,'2027-01-19');
 for(const uri of ['upi://pay?pa=sample%40bank&cu=USD','upi://pay?pa=sample%40bank&pa=other%40bank','https://example.com/qr'])
  assert.equal(recognize(uri,options).actions.some(action=>action.kind==='payment'),false);
});


test('document corpus separates actionable deadlines, dates for review and evidence-only sources',t=>{
 const fixtures=[
  ['dated college notice','Notice date: Dec 25, 2026\nAssignment due within seven days','assignment','2027-01-01'],
  ['undated screenshot','Assignment due tomorrow','assignment',''],
  ['dated mixed-language screenshot','Notice date: 25-12-2026\nKal tak submit karna hai','assignment','2026-12-26'],
  ['Hindi assignment','असाइनमेंट\nजमा करने की अंतिम तिथि: २८/१२/२०२६','assignment','2026-12-28'],
  ['fees','College fee notice\nAmount due: INR 1,250\nFees bharne ki last date: 28/12/2026','obligation','2026-12-28'],
  ['appointment','Appointment\nBooking date: 20/12/2026\nAppointment date: Dec 28, 2026','appointment','2026-12-28'],
  ['ambiguous day and month','Assignment due 25 December','assignment',''],
  ['warranty purchase date','Warranty\nPurchase date: 25/12/2026','renewal',''],
  ['expiry','Warranty\nPurchase date: 25/12/2026\nValid until: Dec 25, 2027','renewal','2027-12-25'],
  ['paid utility bill','Electricity bill\nAmount due: INR 0\nStatus: Paid',null,null],
  ['payment success screenshot','Payment screenshot\nRecipient: Synthetic service\nStatus: Successful\nAmount paid: INR 500',null,null],
  ['refund confirmation','Refund received\nAmount refunded: INR 400',null,null],
  ['refund pending','Refund initiated\nRefund amount: INR 400','obligation',''],
  ['cancelled ticket','Flight ticket\nDeparture date: 2026-12-28\nStatus: Cancelled',null,null],
  ['ordinary QR','https://example.org/menu',null,null],
  ['ordinary photo','',null,null],
 ];
 let purpose=0,dates=0,dated=0,negative=0,falseReminders=0;
 for(const [name,text,kind,due] of fixtures){
  const actions=recognize(text,{...options,document:true}).actions.filter(action=>action.kind!=='expense');
  const correct=kind?actions.length===1&&actions[0].kind===kind:actions.length===0;
  purpose+=Number(correct);
  if(kind){dated++;dates+=Number(actions[0]?.due===due);}
  else {negative++;falseReminders+=Number(actions.some(action=>action.selected));}
  assert.equal(correct,true,name+': '+JSON.stringify(actions));
  if(kind)assert.equal(actions[0].due,due,name);
  if(kind&&!due&&name!=='refund pending')assert.equal(actions[0].selected,false,name);
 }
 t.diagnostic(JSON.stringify({purpose:[purpose,fixtures.length],deadlineIncludingAbstention:[dates,dated],falseSelectedReminder:[falseReminders,negative]}));
});

test('embedded PDF pages keep provenance and use explicit shared notice dates',()=>{
 const reports=recognizeDocumentPages([
  {page:1,text:'Notice date: Dec 25, 2026\nAssignment due tomorrow'},
  {page:4,text:'University circular\nExam date: Dec 30, 2026'},
 ],options);
 assert.deepEqual(reports.flatMap(report=>report.actions.map(a=>[a.kind,a.due,a.pdfPage])),
  [['assignment','2026-12-26',1],['exam','2026-12-30',4]]);
 const mixed=recognize('Assignment due 2026-12-25',{...options,qr:'upi://pay?pa=shop@bank&am=500'});
 assert.deepEqual(mixed.actions.map(action=>action.kind),['payment','assignment']);
 assert.equal(mixed.actions[0].selected,false);
 assert.equal(recognize('',{...options,qr:'upi://pay?pa=shop@bank&am=12.999'}).actions.length,0);
 assert.equal(recognize('',{...options,qr:'upi://pay?pa=shop@bank&am=-50'}).actions.length,0);
});

test('distinct bill references keep equal amounts and dates independent',()=>{
 const workspace=clean();
 const parse=reference=>recognize(`Electricity bill\nBiller: Example Power\nBill number: ${reference}\nAmount due: INR 820\nDue date: 2027-01-15`,options).actions[0];
 const amount=parse('BILL-101');
 workspace.obligations.push({...amount,id:'first',status:'pending'});
 assert.equal(moneyMatches(workspace,parse('BILL-101'))[0].definite,true);
 assert.deepEqual(moneyMatches(workspace,parse('BILL-202')),[]);
 const withoutReference={...parse('BILL-202'),reference:undefined,fields:{}};
 assert.equal(moneyMatches(workspace,withoutReference)[0].definite,false);
});
