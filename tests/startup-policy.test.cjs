const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const mod = {exports:{}};
const code = ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/lib/startup.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
new Function('module','exports',code)(mod,mod.exports);
const {mapInBatches,RESTORED_QUEUE_DELAY_MS,RELEASE_SYNC_DELAY_MS,RELEASE_SYNC_CONCURRENCY} = mod.exports;

test('background sync starts after the deferred queue',()=>{
  assert.equal(RESTORED_QUEUE_DELAY_MS,1500);
  assert.equal(RELEASE_SYNC_DELAY_MS,5000);
  assert.ok(RELEASE_SYNC_DELAY_MS>RESTORED_QUEUE_DELAY_MS);
});
test('publisher refresh has bounded concurrency, keeps order, isolates failures',async()=>{
  let active=0, peak=0;
  const output=await mapInBatches([1,2,3,4,5,6,7],RELEASE_SYNC_CONCURRENCY,async id=>{
    active++; peak=Math.max(peak,active);
    await new Promise(resolve=>setImmediate(resolve)); active--;
    if(id===2) throw Error('publisher failed');
    return id;
  });
  assert.equal(peak,3);
  assert.equal(output.length,7);
  assert.equal(output[1].status,'rejected');
  assert.deepEqual(output.filter(r=>r.status==='fulfilled').map(r=>r.value),[1,3,4,5,6,7]);
});
test('empty subscription list issues no requests',async()=>{
  const results=await mapInBatches([],3,()=>{throw Error('unexpected request');});
  assert.deepEqual(results,[]);
});
