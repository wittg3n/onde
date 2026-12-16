const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// Exercise the actual player/listening/queue code with a fake WebView audio
// element and IPC bridge. No internet, audio download or native window needed.
const root = path.join(__dirname, '../src');
const tick = () => new Promise(resolve => setImmediate(resolve));
function row(id, played, position, audioId = id) {
  return { episode: { id: String(id), podcastId: '4', podcastTitle: 'Show', title: `Episode ${id}`, audioId: audioId == null ? null : String(audioId), artworkId: '123', podcastArtworkId: null, directoryId: null, durationSeconds: 100 }, played, liked: null, position, duration: 100 };
}
class FakeAudio extends EventTarget {
  _src = ''; currentSrc = ''; currentTime = 0; duration = 100;
  readyState = 0; paused = true; ended = false; error = null; plays = 0; assignments = 0;
  get src() { return this._src; }
  set src(value) { this.assignments++; this._src = value; this.currentSrc = ''; this.readyState = 0; this.currentTime = 0; this.ended = false; }
  getAttribute(key) { return key === 'src' ? this._src || null : null; }
  play() { this.plays++; this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
  load() { this.readyState = 0; this.currentSrc = ''; }
  metadata() { this.currentSrc = this.src; this.readyState = 1; this.dispatchEvent(new Event('loadedmetadata')); }
  start() { this.dispatchEvent(new Event('playing')); }
}
function runtime(rows, { failRead = false, failOrigin = false, readGate, originGate, writeGate, origin = 'http://127.0.0.1:23456/media/' } = {}) {
  const calls = []; const cache = new Map(); let shouldFail = failRead; let originShouldFail = failOrigin;
  const timers = new Map(); let timerId = 0;
  const setFakeTimeout = (fn, delay) => { const id = ++timerId; timers.set(id, {fn,delay}); return id; };
  const clearFakeTimeout = id => timers.delete(id);
  const runTimers = () => { for (const [id, task] of [...timers]) { if (timers.delete(id)) task.fn(); } };
  const win = new EventTarget(); const doc = new EventTarget();
  const invoke = async (command, args) => {
    calls.push({ command, args });
    if (command === 'get_listening_state') {
      if (readGate) await readGate;
      if (shouldFail) { shouldFail = false; throw new Error('database busy'); }
      return { activity: structuredClone(rows), subscriptions: [] };
    }
    if (command === 'get_media_origin') { if (originGate) await originGate; if (originShouldFail) { originShouldFail=false; throw new Error('media initialization failed'); } return origin; }
    if (command === 'get_queue_successors') return { episodes: [row(3, null, 0).episode], warning: null };
    if (command === 'update_episode_activity') {
      if (writeGate) await writeGate;
      const target = rows.find(r => 'local:' + r.episode.id === args.key);
      if (target && args.change.kind === 'play') target.played = Math.max(0, ...rows.map(r => r.played ?? 0)) + 1;
      if (target && args.change.kind === 'progress') target.position = args.change.position;
      return;
    }
    throw new Error(command);
  };
  const create = init => {
    let state; const get = () => state; const set = patch => { state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) }; };
    state = init(set, get); return Object.assign(() => state, {getState:get, setState:set});
  };
  const native = { invoke, isTauri: () => true };
  const mocks = { 'zustand': { create }, '@tauri-apps/api/core': native, '@tanstack/react-query': { useQuery() {} } };
  const load = file => {
    file = path.resolve(file);
    if (cache.has(file)) return cache.get(file).exports;
    const mod = {exports:{}}; cache.set(file,mod);
    const code = ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    const requireLocal = id => {
      if (id in mocks) return mocks[id];
      if (id.includes('/mocks/catalog')) return { episodeById: {}, showById: {}, episodes: [], cover: () => '' };
      if (id.startsWith('.')) return load(path.resolve(path.dirname(file), id + '.ts'));
      throw new Error('Unexpected import: '+id);
    };
    new Function('module','exports','require','window','document','navigator','setTimeout','clearTimeout',code)(mod,mod.exports,requireLocal,win,doc,{onLine:true},setFakeTimeout,clearFakeTimeout);
    return mod.exports;
  };
  const player = load(path.join(root,'stores/player.ts'));
  const audio = new FakeAudio(); const cleanup = player.bindAudioElement(audio);
  return { ...player, audio, cleanup, calls, runTimers, timers, getOrigin: () => load(path.join(root,'lib/episode-media.ts')).getMediaOrigin(), state:player.usePlayer.getState, writes:()=>calls.filter(c=>c.command==='update_episode_activity'), queues:()=>calls.filter(c=>c.command==='get_queue_successors') };
}

test('restore newest actually played episode in pause without fetching audio or writing history', async () => {
  const rows = [row(1, 3, 10), row(2, 8, 41), row(9, null, 0)]; rows[2].liked = 99;
  const r = runtime(rows); await r.restoreListening(); await tick();
  assert.equal(r.state().current, 'local:2'); assert.equal(r.state().progress['local:2'], 41);
  assert.equal(r.state().playing, false); assert.equal(r.state().loading, false);
  assert.equal(r.audio.assignments, 0); assert.equal(r.audio.plays, 0); assert.equal(r.writes().length, 0);
  assert.equal(r.queues().length, 0); assert.equal(r.state().queueLoading,true);
  assert.equal([...r.timers.values()][0].delay,1500);
  r.runTimers(); await tick();
  assert.equal(r.queues().length, 1); assert.deepEqual(r.state().queue,['local:3']);
  await r.preparePlaybackClose(); assert.equal(r.writes().length,0);
});
test('Play lazily loads the new origin and resumes saved position; no duplicate queue request', async () => {
  const r = runtime([row(2,8,41)]); await r.restoreListening(); await tick();
  assert.equal(r.queues().length,0);
  r.state().toggle(); assert.equal(r.audio.plays,1); assert.equal(r.audio.src,'http://127.0.0.1:23456/media/2');
  r.audio.metadata(); r.audio.start(); await tick();
  assert.equal(r.audio.currentTime,41); assert.equal(r.state().playing,true);
  r.runTimers(); await tick();
  assert.equal(r.queues().length,1); assert.equal(r.writes()[0].args.change.kind,'play');
});
test('seek while restored and paused updates timeline without fetching audio', async () => {
  const r = runtime([row(2,8,41)]); await r.restoreListening(); r.state().seek(63); await tick();
  assert.equal(r.state().progress['local:2'],63); assert.equal(r.audio.assignments,0);
  assert.equal(r.writes()[0].args.change.position,63);
  r.state().toggle(); r.audio.metadata(); assert.equal(r.audio.currentTime,63);
});
test('first launch or liked-only collection leaves player empty', async () => {
  const r = runtime([row(2,null,0)]); await r.restoreListening(); await tick();
  assert.equal(r.state().current,null); assert.equal(r.queues().length,0); assert.equal(r.audio.plays,0);
});
test('completed episode remains selected, starts at zero only on Play', async () => {
  const r = runtime([row(2,8,100)]); await r.restoreListening(); assert.equal(r.state().progress['local:2'],100);
  r.state().toggle(); r.audio.metadata(); assert.equal(r.audio.currentTime,0); assert.equal(r.state().progress['local:2'],0);
});
test('second restore is idempotent and preserves the current queue', async () => {
  const r = runtime([row(2,8,41)]); const first = r.restoreListening(); assert.equal(r.restoreListening(),first);
  await first; r.runTimers(); await tick(); await r.restoreListening();
  assert.equal(r.calls.filter(c=>c.command==='get_listening_state').length,1); assert.equal(r.queues().length,1);
});
test('failed startup can retry without selecting wrong episode', async () => {
  const r = runtime([row(2,8,41)],{failRead:true}); await r.restoreListening();
  assert.equal(r.state().ready,false); assert.equal(r.state().current,null);
  await r.restoreListening(); assert.equal(r.state().current,'local:2');
});
test('unavailable last episode remains selected and Play reports error without fallback', async () => {
  const r = runtime([row(1,3,10),row(2,8,41,null)]); await r.restoreListening();
  r.state().toggle(); assert.equal(r.state().current,'local:2'); assert.match(r.state().error,/unavailable/); assert.equal(r.audio.plays,0);
});
test('close waits for the final position and next launch restores from DB at that point', async () => {
  const rows=[row(1,3,10),row(2,8,41)]; let release; const gate=new Promise(resolve=>{release=resolve;});
  const r=runtime(rows,{writeGate:gate}); await r.restoreListening(); r.state().play('local:1'); r.audio.metadata(); r.audio.start();
  r.audio.currentTime=73; let done=false; const close=r.preparePlaybackClose().then(()=>{done=true;});
  await tick(); assert.equal(done,false); assert.equal(r.audio.paused,true); r.state().toggle(); assert.equal(r.audio.plays,1);
  release(); await close; assert.equal(rows[0].position,73);
  const next=runtime(rows,{origin:'http://127.0.0.1:9876/media/'}); await next.restoreListening();
  assert.equal(next.state().current,'local:1'); assert.equal(next.state().progress['local:1'],73); assert.equal(next.audio.plays,0);
  next.state().toggle(); next.audio.metadata(); assert.equal(next.audio.src,'http://127.0.0.1:9876/media/1'); assert.equal(next.audio.currentTime,73);
});

test('switching episode saves old progress before marking new episode played', async () => {
  const rows=[row(1,3,10),row(2,8,41)]; const r=runtime(rows);
  await r.restoreListening(); r.state().toggle(); r.audio.metadata(); r.audio.start();
  r.audio.currentTime=55; r.state().play('local:1'); r.audio.metadata(); r.audio.start(); await tick();
  assert.equal(rows[1].position,55); assert.ok(rows[0].played>rows[1].played);
  assert.equal(r.writes().find(c=>c.args.change.kind==='progress').args.key,'local:2');
});

// The native Rust handler owns Close-to-tray. The frontend receives only
// explicit quit events, which must flush playback before acknowledging exit.
function quitRuntime({ native = true, prepare, failInvoke = false, deferListener = false } = {}) {
  let callback, checkpoints=0, acknowledgements=0, removed=0, failures=0, cancelled=0, finishRegistration;
  const mod={exports:{}};
  const compiled=ts.transpileModule(fs.readFileSync(path.join(root,'lib/playback-lifecycle.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS},reportDiagnostics:true});
  assert.equal(compiled.diagnostics.length,0);
  const imports={
    '@tauri-apps/api/core':{isTauri:()=>native, invoke:async command=>{
      assert.equal(command,'finish_application_quit'); acknowledgements++;
      if(failInvoke) throw new Error('test IPC failure');
    }},
    '@tauri-apps/api/event':{listen:async (name, handler)=>{
      assert.equal(name,'onde-quit-requested'); callback=handler;
      if(deferListener) await new Promise(resolve=>{finishRegistration=resolve;});
      return ()=>{removed++;};
    }},
    '../stores/player':{preparePlaybackClose:()=>{checkpoints++;return prepare?.() ?? Promise.resolve();},cancelPlaybackClose:()=>{cancelled++;}},
  };
  new Function('module','exports','require','console',compiled.outputText)(mod,mod.exports,id=>{
    assert.ok(imports[id],`unexpected import ${id}`); return imports[id];
  },{warn(){}});
  const dispose=mod.exports.registerPlaybackClose(()=>{failures++;});
  return {dispose, event:()=>callback?.(), registered:()=>!!callback, finishRegistration:()=>finishRegistration?.(), stats:()=>({checkpoints,acknowledgements,removed,failures,cancelled})};
}

test('hide and restore do not invoke the frontend quit handler; explicit quit flushes once', async () => {
  let release; const gate=new Promise(resolve=>{release=resolve;});
  const r=quitRuntime({prepare:()=>gate}); await tick();
  assert.equal(r.stats().checkpoints,0);
  assert.equal(r.stats().acknowledgements,0);
  const quit=r.event(); await r.event();
  assert.equal(r.stats().checkpoints,1); assert.equal(r.stats().acknowledgements,0);
  release(); await quit; assert.equal(r.stats().acknowledgements,1);
  r.dispose(); assert.equal(r.stats().removed,1);
});
test('failed checkpoint still acknowledges real quit', async () => {
  const r=quitRuntime({prepare:()=>Promise.reject(new Error('database busy'))});
  await tick(); await r.event();
  assert.equal(r.stats().acknowledgements,1); r.dispose();
});
test('IPC failure releases player shutdown lock and notifies the shell', async () => {
  const r=quitRuntime({failInvoke:true}); await tick(); await r.event();
  assert.equal(r.stats().cancelled,1); assert.equal(r.stats().failures,1); r.dispose();
});
test('late registration is cleaned up and disposed handlers ignore events', async () => {
  const r=quitRuntime({deferListener:true}); r.dispose(); r.finishRegistration(); await tick();
  await r.event(); assert.equal(r.stats().removed,1); assert.equal(r.stats().checkpoints,0);
});
test('browser preview does not install a native quit listener', async () => {
  const r=quitRuntime({native:false}); await tick(); assert.equal(r.registered(),false); r.dispose();
});


test('cold start overlaps media initialization with SQLite read and shares the same native origin', async () => {
  let releaseRead, releaseOrigin;
  const readGate = new Promise(resolve => { releaseRead = resolve; });
  const originGate = new Promise(resolve => { releaseOrigin = resolve; });
  const r = runtime([row(2,8,41)], {readGate,originGate});
  const restoring = r.restoreListening();
  const other = r.getOrigin();
  assert.equal(r.calls.filter(c=>c.command==='get_listening_state').length,1);
  assert.equal(r.calls.filter(c=>c.command==='get_media_origin').length,1);
  releaseRead(); await tick(); assert.equal(r.state().ready,false);
  releaseOrigin(); await restoring; await other;
  assert.equal(r.state().ready,true); assert.equal(r.audio.plays,0);
  r.ensureRestoredQueue(); await tick();
  assert.equal(r.calls.filter(c=>c.command==='get_media_origin').length,1);
});
test('first launch can restore empty local collections before media startup completes', async () => {
  let release; const originGate = new Promise(resolve => { release=resolve; });
  const r = runtime([], {originGate});
  await r.restoreListening(); assert.equal(r.state().ready,true);
  assert.equal(r.state().current,null); release(); await tick();
});
test('a rejected media origin is not cached and restore can retry', async () => {
  const r = runtime([row(2,8,41)], {failOrigin:true});
  await r.restoreListening(); assert.equal(r.state().ready,false);
  await r.restoreListening(); assert.equal(r.state().ready,true);
  assert.equal(r.calls.filter(c=>c.command==='get_media_origin').length,2);
});
test('opening queue promotes deferred work exactly once', async () => {
  const r=runtime([row(2,8,41)]); await r.restoreListening();
  assert.equal(r.queues().length,0);
  r.ensureRestoredQueue(); r.ensureRestoredQueue(); r.runTimers(); await tick();
  assert.equal(r.queues().length,1); assert.deepEqual(r.state().queue,['local:3']);
});
test('selecting another episode cancels deferred queue for restored episode', async () => {
  const r=runtime([row(1,3,10),row(2,8,41)]); await r.restoreListening();
  r.state().play('local:1'); r.runTimers(); await tick();
  assert.equal(r.queues().length,1); assert.equal(r.queues()[0].args.key,'local:1');
});
test('actual quit cancels deferred queue without fetching audio', async () => {
  const r=runtime([row(2,8,41)]); await r.restoreListening();
  await r.preparePlaybackClose(); r.runTimers(); await tick();
  assert.equal(r.queues().length,0); assert.equal(r.timers.size,0); assert.equal(r.audio.plays,0);
});
