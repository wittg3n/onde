'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {EventEmitter} = require('node:events');
const {Readable} = require('node:stream');
const {createCipheriv, createDecipheriv, randomBytes} = require('node:crypto');
const {validate, readBounded, projectConfig, legacyConfig, configDirectory, readEncrypted, provision, signedHeaders, verifyOnline} = require('../scripts/configure-production.cjs');
const config = {version: 1, key: 'sample-key', secret: 'sample-secret'};
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onde-credential-test-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  return dir;
}
// Deliberate test double for the Windows API, not the production algorithm.
// A different key simulates another Windows account. No real credentials used.
function mockDpapi(key = randomBytes(32)) {
  return (operation, input) => {
    if (operation === 'protect') {
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      const body = Buffer.concat([cipher.update(input), cipher.final()]);
      return Buffer.concat([nonce, cipher.getAuthTag(), body]);
    }
    const decipher = createDecipheriv('aes-256-gcm', key, input.subarray(0,12));
    decipher.setAuthTag(input.subarray(12,28));
    return Buffer.concat([decipher.update(input.subarray(28)), decipher.final()]);
  };
}
test('validates version, schema, printable credentials and lengths', () => {
  assert.deepEqual(validate(config), config);
  for (const invalid of [{...config, version: 2}, {...config, key: ''}, {...config, secret: 'a b'}, {...config, key:'x\n'}, {...config, key:'x'.repeat(4097)}, {...config, extra:'x'}, null]) {
    assert.throws(() => validate(invalid), /Invalid or incomplete/);
  }
});
test('loads the project dotenv and derives AppData from the actual bundle identifier', t => {
  const dir = temp(t);
  fs.writeFileSync(path.join(dir,'.env'), '# comment\nPODCAST_INDEX_API_KEY="sample-key"\nPODCAST_INDEX_API_SECRET=sample-secret\n');
  assert.deepEqual(projectConfig(dir), config);
  fs.mkdirSync(path.join(dir,'src-tauri'));
  fs.writeFileSync(path.join(dir,'src-tauri','tauri.conf.json'),JSON.stringify({identifier:'com.wittg3n.onde'}));
  assert.equal(configDirectory(dir, op => {assert.equal(op,'folder'); return Buffer.from(dir);}), path.join(dir,'com.wittg3n.onde'));
});
test('migrates legacy JSON, verifies ciphertext and removes plaintext only after success', t => {
  const dir = temp(t), dpapi = mockDpapi(), legacy = path.join(dir,'podcast-index.json');
  fs.writeFileSync(legacy, JSON.stringify({key:config.key,secret:config.secret}));
  const file = provision(dir, legacyConfig(legacy), dpapi);
  assert.equal(path.basename(file),'credentials.v1.dpapi');
  assert.deepEqual(readEncrypted(file,dpapi),config);
  assert.ok(!fs.readFileSync(file).includes(Buffer.from(config.secret)));
  assert.ok(!fs.existsSync(legacy));
  assert.deepEqual(fs.readdirSync(dir),['credentials.v1.dpapi']);
});
test('failed encryption preserves legacy and previous encrypted configuration', t => {
  const dir = temp(t), dpapi = mockDpapi(), file = provision(dir,config,dpapi);
  const legacy = path.join(dir,'podcast-index.json');
  fs.writeFileSync(legacy,JSON.stringify(config));
  const previous = fs.readFileSync(file);
  assert.throws(() => provision(dir,{...config,key:'changed'},()=>{throw new Error('test failure');}));
  assert.deepEqual(fs.readFileSync(file),previous);
  assert.ok(fs.existsSync(legacy));
  assert.equal(fs.readdirSync(dir).length,2);
});
test('failed on-disk verification leaves the previous ciphertext intact', t => {
  const dir=temp(t), dpapi=mockDpapi(), file=provision(dir,config,dpapi), previous=fs.readFileSync(file);
  assert.throws(() => provision(dir,{...config,key:'new'},(operation,input)=> operation==='protect' ? dpapi(operation,input) : Buffer.from(JSON.stringify(config))), /verification failed/);
  assert.deepEqual(fs.readFileSync(file),previous);
  assert.equal(fs.readdirSync(dir).length,1);
});
test('rotation replaces ciphertext; wrong account and tampered data fail', t => {
  const dir=temp(t), dpapi=mockDpapi();
  const file=provision(dir,config,dpapi), updated={...config,key:'rotated-key'};
  provision(dir,updated,dpapi);
  assert.deepEqual(readEncrypted(file,dpapi),updated);
  assert.throws(()=>readEncrypted(file,mockDpapi()));
  const corrupted=fs.readFileSync(file); corrupted[corrupted.length-1]^=1; fs.writeFileSync(file,corrupted);
  assert.throws(()=>readEncrypted(file,dpapi));
});
test('read bounds reject empty and oversized files', t=>{
  const file=path.join(temp(t),'file');
  fs.writeFileSync(file,''); assert.throws(()=>readBounded(file),/empty or too large/);
  fs.writeFileSync(file,Buffer.alloc(65537)); assert.throws(()=>readBounded(file),/empty or too large/);
});
test('signs the same fixed vector as the existing Rust test without sending secret',()=>{
  const headers=signedHeaders(config,1700000000);
  assert.equal(headers.Authorization,'ff0963cf733a33c7fc3a9edd8938e9c176c43a9c');
  assert.equal(headers['X-Auth-Date'],'1700000000');
  assert.ok(!Object.values(headers).includes(config.secret));
});
function fakeHttp(status, body) {
  return (url, options, callback)=>{
    assert.equal(url,'https://api.podcastindex.org/api/1.0/categories/list');
    assert.ok(options.headers.Authorization);
    const request=new EventEmitter(); request.destroy=()=>request.emit('close');
    queueMicrotask(()=>{
      const response=Readable.from([Buffer.from(body)]); response.statusCode=status;
      response.on('end',()=>request.emit('close'));
      response.on('close',()=>request.emit('close'));
      callback(response);
    });
    return request;
  };
}
test('live check accepts successful API response fixture',async()=>{
  await verifyOnline(config,fakeHttp(200,JSON.stringify({status:'true',feeds:[{id:9,name:'Design'}]})));
});
for(const [status,body,pattern] of [[401,'private body',/HTTP 401/],[403,'private body',/HTTP 403/],[429,'private body',/HTTP 429/],[302,'private body',/HTTP 302/],[200,'invalid',/invalid JSON/],[200,'{"status":false,"feeds":[]}',/unexpected or unsuccessful/]]) {
  test(`preflight rejects status ${status} (${pattern.source})`,async()=>{
    await assert.rejects(verifyOnline(config,fakeHttp(status,body)),pattern);
  });
}
