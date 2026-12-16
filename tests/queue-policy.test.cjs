// Run with: node --test tests/queue-policy.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.join(__dirname, '..');
const cache = new Map();
const requests = [];
let native = true;
const create = initializer => {
  let state;
  const set = patch => { state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) }; };
  const get = () => state;
  state = initializer(set, get);
  return { getState: get, setState: set };
};
function load(relative) {
  const filename = path.join(root, relative);
  if (cache.has(filename)) return cache.get(filename).exports;
  const mod = { exports: {} }; cache.set(filename, mod);
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, reportDiagnostics: true });
  assert.equal(compiled.diagnostics.length, 0);
  function localRequire(name) {
    if (name === 'zustand') return { create };
    if (name === '@tauri-apps/api/core') return { isTauri: () => native, invoke: async () => {} };
    if (name.endsWith('/listening')) return { readCollections: async () => ({}), savePreview: () => {}, writeActivity: async () => {} };
    if (name.endsWith('/mocks/catalog')) return { episodeById: {} };
    if (name.endsWith('/automatic-queue')) return { fetchAutomaticQueue: (episode, excluded, count) => new Promise((resolve, reject) => requests.push({ episode, excluded, count, resolve, reject })) };
    return load(path.relative(root, path.resolve(path.dirname(filename), name + '.ts')));
  }
  new Function('require', 'module', 'exports', compiled.outputText)(localRequire, mod, mod.exports);
  return mod.exports;
}
const { afterSelection, appendAutomatic } = load('src/lib/queue-policy.ts');
const track = (id, show = '1', dir) => ({ id: 'local:' + id, show, title: 'Episode ' + id, duration: 300, playbackUrl: 'http://localhost/' + id, publisher: dir ? { directoryId: String(dir) } : undefined });
const make = (...items) => Object.fromEntries(items.map(t => [t.id, t]));
test('10 automatic items maximum; excludes current, invalid audio, duplicates, manual entries', () => {
  const current = track(40, '1', 140), manual = track(39,'1',139);
  const alias = { ...track(39,'1',139), id:'directory:139' };
  const state = { queue:[manual.id], autoQueue:[], tracks:make(current,manual) };
  const candidates = [current, alias, {...track(38),playbackUrl:undefined}, ...Array.from({length:20},(_,i)=>track(37-i))];
  const result = appendAutomatic(state,current,candidates,['local:37']);
  assert.equal(result.autoQueue.length,10); assert.equal(result.queue[0],manual.id); assert.equal(result.autoQueue[0],'local:36');
});
test('next auto entry preserves remaining sequence; direct jump clears only automatic entries', () => {
  const a=track(5),b=track(4),m=track(3,'2'), c=track(2);
  const state={queue:[m.id,a.id,b.id],autoQueue:[a.id,b.id],tracks:make(a,b,m,c)};
  assert.deepEqual(afterSelection(state,a),{queue:[m.id,b.id],autoQueue:[b.id]});
  assert.deepEqual(afterSelection(state,b),{queue:[m.id],autoQueue:[]});
  assert.deepEqual(afterSelection(state,c),{queue:[m.id],autoQueue:[]});
});
const { usePlayer, bindAudioElement } = load('src/stores/player.ts');
const eventTarget = new EventTarget();
global.window = eventTarget; global.document = new EventTarget();
class FakeAudio extends EventTarget {
  src=''; paused=true; ended=false; readyState=1; currentTime=0; duration=300; error=null;
  get currentSrc(){return this.src;}
  getAttribute(){return this.src;}
  play(){this.paused=false; this.ended=false;return Promise.resolve();}
  pause(){this.paused=true;}
  load(){}
}
const audio = new FakeAudio(); bindAudioElement(audio);
const get = usePlayer.getState;
const flush = () => new Promise(resolve=>setImmediate(resolve));
const result = (r, items, warning=null) => r.resolve({tracks:items,warning});
test('store integrates refill, manual priority, race guards, removal, pause and natural end', async () => {
  const a=track(100), b=track(200,'2'), m=track(300,'3');
  get().play(a); await flush(); const old=requests.shift(); assert.equal(old.count,10);
  get().play(b); await flush(); const fresh=requests.shift();
  result(old,[track(99)]); await flush(); assert.deepEqual(get().queue,[]); assert.equal(get().queueLoading,true);
  result(fresh,Array.from({length:10},(_,i)=>track(199-i,'2'))); await flush();
  assert.equal(get().queue.length,10); assert.equal(get().queue[0],'local:199');
  get().toggle(); get().seek(5); get().toggle(); await flush(); assert.equal(requests.length,0);
  get().enqueue(m); assert.equal(get().queue[0],m.id); assert.equal(get().autoQueue.length,10);
  get().remove('local:198'); await flush(); const refill=requests.shift(); assert.equal(refill.count,1); assert.ok(refill.excluded.includes('local:198'));
  result(refill,[track(189,'2')]); await flush(); assert.equal(get().autoQueue.length,10); assert.ok(!get().queue.includes('local:198'));
  get().next(); await flush(); const manualNext=requests.shift(); assert.equal(get().current,m.id); assert.equal(manualNext.count,10); assert.equal(get().autoQueue.length,0);
  result(manualNext,[track(299,'3'),track(298,'3')]); await flush();
  audio.ended=true; audio.dispatchEvent(new Event('ended')); await flush(); const afterEnd=requests.shift();
  assert.equal(get().current,'local:299'); assert.deepEqual(get().autoQueue,['local:298']); assert.equal(afterEnd.count,9);
  result(afterEnd,[]); await flush();
  get().previous(); await flush(); const prev=requests.shift(); assert.equal(get().current,m.id); assert.equal(get().queue[0],'local:299'); assert.ok(prev.excluded.includes('local:299')); result(prev,[]); await flush();
  assert.equal(requests.length,0);
});
test('natural completion while loading waits for matching request, without playing stale results', async () => {
  get().play(track(500,'5')); await flush(); const r=requests.shift();
  // Prior manual choices are preserved; remove them to exercise empty queue.
  for(const id of get().queue) get().remove(id);
  audio.ended=true; audio.dispatchEvent(new Event('ended')); assert.equal(get().current,'local:500');
  result(r,[track(499,'5')]); await flush(); assert.equal(get().current,'local:499'); const refill=requests.shift(); result(refill,[]); await flush();
  get().play(track(600,'6')); await flush(); const failing=requests.shift(); failing.reject('Offline'); await flush();
  assert.equal(get().queueError,'Offline'); assert.equal(get().queueLoading,false); assert.equal(get().current,'local:600');
});
