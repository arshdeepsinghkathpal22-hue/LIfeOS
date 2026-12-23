import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults,validQuad,movePage} from '../frontend/js/capture-image.js';
import {clean,applyAction} from '../frontend/js/domain.js';
import {recognize} from '../frontend/js/recognition.js';

test('page ordering and crop corners preserve valid layouts',()=>{
 const pages=['one','two','three'];
 assert.equal(movePage(pages,0,-1),0);
 assert.equal(movePage(pages,2,-1),1);
 assert.deepEqual(pages,['one','three','two']);
 assert.ok(validQuad(defaults().quad));
 assert.ok(validQuad([8,9,95,4,93,85,12,98]));
 assert.ok(!validQuad([0,0,100,100,100,0,0,100]));
 assert.ok(!validQuad([0,0,100,0,100,100,NaN,100]));
});

test('UPI QR action retains reference and description as a scheduled draft',()=>{
 const state=clean();
 const [action]=recognize('upi://pay?pa=sample%40bank&pn=Sample&am=12.25&tr=demo&tn=Test').actions;
 applyAction(state,action,'capture','');
 assert.equal(state.payments[0].reference,'demo');
 assert.equal(state.payments[0].description,'Test');
 assert.equal(state.payments[0].amount,1225);
 assert.equal(state.payments[0].status,'scheduled');
 assert.equal(state.transactions.length,0);
});

test('capture fingerprints recognize a reordered multi-page import and a saved Studio PDF', async ()=>{
 const {sameCapturedFiles,actionSourceDigest}=await import('../frontend/js/reminder-sources.js');
 const state=clean();
 state.captures=[
  {id:'group',pages:[{digest:'a'},{digest:'b'}]},
  {id:'studio',pdf:{digest:'p'}}
 ];
 assert.equal(sameCapturedFiles(state,[{digest:'b'},{digest:'a'}]).id,'group');
 assert.equal(sameCapturedFiles(state,[{digest:'p'}]).id,'studio');
 assert.equal(sameCapturedFiles(state,[{digest:'a'},{digest:'b'}],'group'),undefined);
 assert.equal(sameCapturedFiles(state,[{digest:'a'},{}]),null);
 assert.equal(actionSourceDigest([{digest:'a'},{digest:'b'}],2),'b');
});
