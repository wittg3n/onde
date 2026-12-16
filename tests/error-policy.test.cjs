const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const mod = {exports:{}};
new Function('module','exports',ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/lib/error-policy.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(mod,mod.exports);
const {classifyError,errorCopy,playbackError}=mod.exports;
const cases=[
 ['Credential store missing. Configure Podcast Index before retrying.','configuration'],
 ['Credential store cannot be decrypted by this Windows account. Configure it again.','configuration'],
 ['Set PODCAST_INDEX_API_KEY and PODCAST_INDEX_API_SECRET for the desktop app.','configuration'],
 ['Podcast Index rejected the credentials. Check the key, secret and system clock.','configuration'],
 ['The system clock could not be used to sign this request.','clock'],
 ['Podcast Index is receiving too many requests. Try again later.','rate-limit'],
 ['Podcast Index could not find this resource.','not-found'],
 ['Couldn’t reach Podcast Index. Check your connection and try again.','unavailable'],
 ['The publisher returned an unreadable episode feed.','invalid-response'],
 ['This episode list has changed. Reopen the podcast.','stale-cursor'],
 ['Conflicting catalog identifiers. The refresh was rolled back.','conflict'],
 ['This catalog was created by a newer version of onde.','newer-version'],
 ['The local catalog is busy. Try again.','storage'],
 ['Couldn’t open or update the local catalog. Check the app’s storage and try again.','storage'],
 ['offline','offline'], ['unknown secret=ABC123','unknown'],
];
for(const [msg,expected] of cases)test(expected+': '+msg.split('.')[0],()=>assert.equal(classifyError(msg),expected));
test('safe fallback never displays raw secret',()=>assert(!errorCopy('secret=ABC123','Oops').description.includes('ABC123')));
test('cached copy explains preservation',()=>assert(errorCopy('offline','Oops',true).description.includes('last available')));
test('cached chart identifies the unreachable service without exposing raw errors',()=>{
  for (const service of ['Charthaus','Apple Podcasts']) {
    const copy=errorCopy("Couldn't reach "+service+".",'Featured',true);
    assert.equal(copy.kind,'unavailable');
    assert(copy.description.includes(service) && copy.description.includes('last available'));
  }
  assert.equal(classifyError('Unexpected Charthaus chart response format.'),'invalid-response');
});
for(const [code,expected] of [[2,'downloaded'],[3,'decoded'],[4,'unsupported']])test('media error '+code,()=>assert(playbackError(code).includes(expected)));
test('not allowed',()=>assert(playbackError(undefined,'NotAllowedError').includes('blocked')));
test('offline',()=>assert(playbackError(undefined,undefined,true).includes('offline')));

test('credential failure guides provisioning rather than connection troubleshooting',()=>assert(errorCopy('Credential store missing.','Oops').description.includes('encrypted Podcast Index credentials')));
test('authentication failure distinguishes rejected credentials',()=>assert(errorCopy('Podcast Index rejected the credentials.','Oops').description.includes('date and time')));
