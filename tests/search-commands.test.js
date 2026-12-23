import test from 'node:test';
import assert from 'node:assert/strict';
import {isRetrievalQuery,parseSearchQuery} from '../frontend/js/search-commands.js';

const today='2026-12-21';
test('natural document queries use real capture and deadline date filters',()=>{
 const cases=[
  ["Show my last month's electricity bill","electricity bill",{capturedFrom:'2026-11-01',capturedTo:'2026-11-30'}],
  ["Pichle hafte ki whiteboard photos dikhao","whiteboard",{capturedFrom:'2026-12-14',capturedTo:'2026-12-20',type:'photo',group:'captures'}],
  ["Show all pending payment reminders","",{status:'open',group:'payments'}],
  ["Show screenshots containing an upcoming deadline","",{dueFrom:today,type:'screenshot',group:'captures'}],
  ["Find the QR code I saved yesterday","",{capturedFrom:'2026-12-20',capturedTo:'2026-12-20',type:'qr',group:'captures'}],
  ["Show all responsibilities that I have not completed","",{status:'open',group:'tasks'}],
  ["Find my hotel security deposit receipt","hotel security deposit receipt",{}],
 ];
 for(const [input,query,filters] of cases)assert.deepEqual(parseSearchQuery(input,today),{query,filters},input);
 assert.equal(isRetrievalQuery('Pichle hafte ki whiteboard photos dikhao'),true);
 assert.equal(isRetrievalQuery('Remind me to return the PDF tomorrow'),false);
});
