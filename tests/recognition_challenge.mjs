import {recognize} from '../frontend/js/recognition.js';

const base='2027-01-04';
// The expected outcomes are used only by the evaluator. Each document is passed as text.
const cases=[
 ['Whiteboard','Lecture notes: linked lists and recursion',['notes']],
 ['Electricity bill','Electricity bill\nReference: EB-97114\nAmount due: INR 575\nDue date: 2027-01-19',['obligation']],
 ['Water bill','Water bill\nBill number: WT-7602\nAmount due: INR 640\nDue date: 2027-03-01',['obligation']],
 ['Internet bill','Internet bill\nAmount due: INR 959\nDue date: 2027-01-20',['obligation']],
 ['College fees','College fee notice\nAmount payable: INR 2240\nDue date: 2027-02-28',['obligation']],
 ['Assignment','Coursework notice\nAssignment due: 2027-01-28',['assignment']],
 ['Rail ticket','Railway ticket\nTrain departure: 2027-02-04 at 09:30',['departure']],
 ['Flight ticket','Flight ticket\nFlight departure: 2027-02-10 at 14:20',['departure']],
 ['Appointment','Dentist appointment\nAppointment date: 2027-01-22\nAppointment time: 11:30',['appointment']],
 ['Hotel booking','Hotel booking confirmation\nCheck-in: 2027-03-03',['event']],
 ['Deposit receipt','Security deposit paid INR 5000\nRefundable on checkout',['obligation']],
 ['Invoice','Shopping invoice\nPaid INR 490\nReceipt date: 2027-01-03',['expense']],
 ['Warranty','Warranty expires: 2027-09-10',['renewal']],
 ['Initiated refund','Refund initiated\nExpected refund INR 567',['obligation']],
 ['Payment confirmation','Payment successful\nPaid INR 320\nTransaction date: 2027-01-02',['expense']],
 ['Payment request','Payment request\nAmount due: INR 930\nDue date: 2027-03-14',['obligation']],
 ['Commitment','I promised to return the projector by 2027-01-12',['commitment']],
 ['UPI payload','upi://pay?pa=sample%40bank&pn=Example&am=14.75',['payment']],
 ['Generic URL','https://example.org/news',[]],
 ['Ordinary landscape','',[]],
 ['Casual chat','That was a pleasant evening. The trees looked beautiful.',[]],
 ['Paid utility','Electricity bill\nAmount paid: INR 720\nStatus: Paid\nDue date: 2027-01-18',[]],
 ['Cancelled flight','Flight ticket cancelled\nFlight departure: 2027-02-10 at 14:20',[]],
 ['Finished notes','Lecture notes already completed: sorting algorithms',[]],
 ['Completed whiteboard notes','Whiteboard lecture notes: recursion\nStatus: Completed',[]],
 ['Submitted assignment','Assignment already submitted: programming lab\nDue date: 2027-02-15',[]],
 ['Missing year','Electricity bill\nAmount due: INR 690\nDue date: 15 Jan',[]],
 ['Mixed language','Assignment जमा करने की अंतिम तिथि: ०५/०२/२०२७',['assignment']],
];
const reminders=new Set(['notes','assignment','exam','appointment','departure','renewal','commitment','borrowed','pickup','obligation','task','revision','event']);
let exact=0,missed=0,unexpectedSelected=0;
for(const [name,text,wanted] of cases){
 const {actions}=recognize(text,{base,document:true});
 const kinds=[...new Set(actions.map(action=>action.departure?'departure':action.kind))];
 const matching=wanted.length?wanted.every(kind=>kinds.includes(kind))&&kinds.every(kind=>wanted.includes(kind)):
  !actions.some(action=>action.selected&&reminders.has(action.kind));
 exact+=Number(matching);
 missed+=wanted.filter(kind=>!kinds.includes(kind)).length;
 unexpectedSelected+=Number(!wanted.length&&actions.some(action=>action.selected&&reminders.has(action.kind)));
 console.log(JSON.stringify({name,wanted,actual:actions.map(({kind,departure,due,amount,selected})=>({kind,departure,due,amount,selected})),matching}));
}
console.log(JSON.stringify({cases:cases.length,exact,missed,unexpectedSelected}));
