import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const compile = path => ts.transpileModule(fs.readFileSync(new URL(path, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const hookSource = compile('../hooks/use-teddy-voice.ts');
let passed = 0;
function check(name, run) {
  try { run(); passed++; }
  catch (error) { throw new Error(name, { cause: error }); }
}

// Small hook host: persistent refs/state, stable callbacks, and dependency-aware cleanup.
function make({ supported = true, voices = [], storage = new Map() } = {}) {
  const slots = [], timers = new Map(), listeners = new Map(), documentListeners = new Map();
  let cursor = 0, dirty = true, effects = [], timerId = 0, time = 0, api, cancels = 0;
  const spoken = [];
  const equalDeps = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const slot = initial => { const i = cursor++; return slots[i] ?? (slots[i] = initial()); };
  const react = {
    useRef(value) { return slot(() => ({ ref: { current: value } })).ref; },
    useState(value) {
      const state = slot(() => ({ value, set(next) { const result = typeof next === 'function' ? next(state.value) : next; if (!Object.is(result, state.value)) { state.value = result; dirty = true; } } }));
      return [state.value, state.set];
    },
    useCallback(fn, deps) {
      const state = slot(() => ({ fn, deps }));
      if (!equalDeps(state.deps, deps)) { state.fn = fn; state.deps = deps; }
      return state.fn;
    },
    useEffect(fn, deps) {
      const state = slot(() => ({ deps: undefined, cleanup: null }));
      if (!equalDeps(state.deps, deps)) { state.deps = deps; effects.push(() => { state.cleanup?.(); state.cleanup = fn(); }); }
    },
  };
  const synth = {
    getVoices: () => voices, paused: false,
    resume() { this.paused = false; },
    speak(utterance) { spoken.push(utterance); },
    cancel() { cancels++; },
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: name => listeners.delete(name),
  };
  class Utterance { constructor(text) { this.text = text; this.onstart = this.onend = this.onerror = null; } }
  const doc = { hidden: false, addEventListener: (name, fn) => documentListeners.set(name, fn), removeEventListener: name => documentListeners.delete(name) };
  const module = { exports: {} };
  vm.runInNewContext(hookSource, {
    module, exports: module.exports, require: () => react,
    window: supported ? { speechSynthesis: synth, SpeechSynthesisUtterance: Utterance } : {},
    SpeechSynthesisUtterance: Utterance, document: doc,
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    setTimeout: (fn, delay) => { const id = ++timerId; timers.set(id, { fn, delay }); return id; },
    clearTimeout: id => timers.delete(id),
    Date: class extends Date { static now() { return time; } },
  });
  function render() {
    for (let attempt = 0; dirty && attempt < 20; attempt++) {
      dirty = false; cursor = 0; effects = [];
      api = module.exports.useTeddyVoice();
      effects.forEach(run => run());
    }
    assert.equal(dirty, false, 'hook should settle without an effect/render loop');
    return api;
  }
  render();
  return {
    get api() { return render(); }, spoken, storage, timers, listeners,
    get cancels() { return cancels; },
    setVoices(value) { voices = value; listeners.get('voiceschanged')?.(); },
    flush(delay) { for (const [id, timer] of [...timers]) if (timer.delay === delay) { timers.delete(id); timer.fn(); } },
    advance(value) { time += value; },
    hide(value = true) { doc.hidden = value; documentListeners.get('visibilitychange')?.(); },
    cleanup() { slots.forEach(state => state.cleanup?.()); },
  };
}

const local = { voiceURI: 'local', name: 'Desktop English', lang: 'en-US', localService: true, default: true };
const natural = { voiceURI: 'natural', name: 'Jenny Online (Natural)', lang: 'en-US', localService: false, default: false };
const dutch = { voiceURI: 'dutch', name: 'Dutch', lang: 'nl-NL', localService: true, default: false };

check('natural voice outranks a plain local default; non-English voices stay out', () => {
  const h = make({ voices: [local, natural, dutch] });
  assert.equal(h.api.delivery, 'playful');
  assert.equal(h.api.voices.length, 2);
  assert.equal(h.api.voices[0].natural, true);
  assert.equal(h.api.activeVoiceName, natural.name);
  assert.equal(h.api.selectedVoiceId, '');
  h.api.activate(); h.api.speak('Ready!', { mood: 'bright' });
  assert.equal(h.spoken[0].voice.name, natural.name); h.cleanup();
});
check('a selected voice and delivery persist; automatic choice can be restored', () => {
  const storage = new Map(), h = make({ voices: [local, natural], storage });
  const id = h.api.voices.find(v => v.local).id;
  assert.equal(h.api.selectVoice(id), true); h.api.setDelivery('dramatic'); h.cleanup();
  const restored = make({ voices: [natural, local], storage });
  assert.equal(restored.api.selectedVoiceId, id); assert.equal(restored.api.activeVoiceName, local.name);
  assert.equal(restored.api.delivery, 'dramatic');
  restored.api.selectVoice(''); assert.equal(restored.api.activeVoiceName, natural.name);
  assert.equal(restored.api.selectVoice('missing'), false); restored.cleanup();
});
check('a preferred voice arriving late is remembered', () => {
  const storage = new Map([['ultimate-teddy.voice-settings.v1', JSON.stringify({ voiceId: 'natural::en-US', delivery: 'playful' })]]);
  const h = make({ voices: [local], storage });
  assert.equal(h.api.activeVoiceName, local.name); h.setVoices([local, natural]);
  assert.equal(h.api.selectedVoiceId, 'natural::en-US'); assert.equal(h.api.activeVoiceName, natural.name); h.cleanup();
});
check('one current line plus newest waiting line; no narration backlog', () => {
  const h = make({ voices: [natural] }); h.api.activate(); h.api.speak('First.');
  h.spoken[0].onstart(); assert.equal(h.api.status, 'speaking');
  h.api.speak('Old waiting line.'); h.api.speak('Newest waiting line.'); assert.equal(h.spoken.length, 1);
  h.spoken[0].onend(); assert.equal(h.spoken.length, 2); assert.equal(h.spoken[1].text, 'Newest waiting line.'); h.cleanup();
});
check('replay/reset stop removes pending work and invalidates old callbacks', () => {
  const h = make({ voices: [natural] }); h.api.activate(); h.api.speak('Current.'); h.api.speak('Queued.');
  const oldEnd = h.spoken[0].onend, oldError = h.spoken[0].onerror;
  h.api.stop(); oldEnd(); oldError({ error: 'network' });
  assert.equal(h.spoken.length, 1); assert.equal(h.spoken[0].onend, null); assert.equal(h.api.status, 'ready');
  h.api.speak('New game.'); assert.equal(h.spoken.length, 2); h.cleanup();
});
check('a result can interrupt old commentary without later callbacks reviving it', () => {
  const h = make({ voices: [natural] }); h.api.activate(); h.api.speak('Old move.'); h.api.speak('Waiting move.');
  const oldEnd = h.spoken[0].onend;
  h.api.speak('Good game!', { mood: 'bright', interrupt: true }); oldEnd();
  assert.equal(h.spoken.length, 2); assert.equal(h.spoken[1].text, 'Good game!'); h.cleanup();
});
check('mute persists across games; preview never turns narration on', () => {
  const storage = new Map(), h = make({ voices: [natural], storage }); h.api.activate(); h.api.toggle();
  assert.equal(h.api.enabled, false); assert.equal(h.api.activate(), false);
  h.api.preview(); assert.equal(h.spoken.length, 1); assert.equal(h.api.enabled, false);
  h.api.speak('Must stay silent.'); h.spoken[0].onend(); assert.equal(h.api.status, 'off'); assert.equal(h.spoken.length, 1); h.cleanup();
  const restored = make({ voices: [natural], storage }); assert.equal(restored.api.activate(), false);
  restored.api.toggle(); assert.equal(restored.api.enabled, true); assert.equal(restored.spoken.length, 1); restored.cleanup();
});
check('different moods and delivery modes change prosody within natural ranges', () => {
  const h = make({ voices: [natural] }); h.api.activate();
  const values = [];
  for (const delivery of ['playful', 'calm', 'dramatic']) for (const mood of ['bright', 'cheeky', 'focused', 'surprised', 'warm']) {
    h.api.setDelivery(delivery); h.api.speak('Now that is a move!', { mood });
    const u = h.spoken.at(-1); values.push(`${u.rate}/${u.pitch}`);
    assert.ok(u.rate >= .84 && u.rate <= 1.22 && u.pitch >= .88 && u.pitch <= 1.28);
    u.onend();
  }
  assert.ok(new Set(values).size >= 10, 'delivery should vary, not just rename the same voice'); h.cleanup();
});
check('late voices start the latest pending line; stale lines expire', () => {
  const h = make(); h.api.activate(); h.api.speak('Old.'); h.api.speak('Current.');
  assert.equal(h.api.status, 'loading'); h.setVoices([natural]);
  assert.equal(h.spoken.length, 1); assert.equal(h.spoken[0].text, 'Current.');
  h.api.speak('This will expire.'); h.advance(8000); h.spoken[0].onend(); assert.equal(h.spoken.length, 1); h.cleanup();
});
check('an explicit preview also works when voices arrive asynchronously', () => {
  const h = make(); h.api.preview(); assert.equal(h.api.status, 'loading');
  h.setVoices([natural]); assert.equal(h.spoken.length, 1); assert.equal(h.api.enabled, false); h.cleanup();
});
check('no English voice and unsupported browsers show honest fallback states', () => {
  const h = make({ voices: [dutch] }); h.api.activate(); h.api.speak('Hello.');
  assert.equal(h.api.available, false); assert.equal(h.api.status, 'no-voice'); assert.equal(h.spoken.length, 0); h.cleanup();
  const absent = make({ supported: false }); assert.equal(absent.api.supported, false);
  absent.api.preview(); assert.equal(absent.api.status, 'unsupported'); assert.equal(absent.spoken.length, 0); absent.cleanup();
  const delayed = make(); delayed.api.preview(); delayed.flush(3000); assert.equal(delayed.api.status, 'no-voice'); delayed.cleanup();
});
check('blocked speech can be retried from an explicit voice action', () => {
  const h = make({ voices: [natural] }); h.api.activate(); h.api.speak('Hello.');
  h.spoken[0].onerror({ error: 'not-allowed' }); assert.equal(h.api.enabled, false); assert.equal(h.api.status, 'blocked');
  h.api.toggle(); assert.equal(h.api.enabled, true); assert.equal(h.spoken.length, 2); h.cleanup();
});
check('hidden tabs and unmounts cancel speech and discard queued lines', () => {
  const h = make({ voices: [natural] }); h.api.activate(); h.api.speak('Current.'); h.api.speak('Waiting.'); h.hide();
  h.api.speak('Background.'); h.api.preview(); assert.equal(h.spoken.length, 1);
  h.hide(false); assert.equal(h.spoken.length, 1); h.api.speak('Visible.'); assert.equal(h.spoken.length, 2);
  h.cleanup(); assert.equal(h.timers.size, 0); assert.equal(h.listeners.size, 0); assert.equal(h.spoken[1].onend, null);
});
check('start timeout reports a failed voice instead of pretending it played', () => {
  const h = make({ voices: [natural] }); h.api.activate(); h.api.speak('A silent engine.'); h.flush(8000);
  assert.equal(h.api.status, 'error'); assert.equal(h.spoken[0].onend, null); h.cleanup();
});

const module = { exports: {} };
vm.runInNewContext(compile('../lib/teddy-commentary.ts'), { module, exports: module.exports });
const { getTeddyComment, getTeddyMood } = module.exports;
const moods = ['bright', 'cheeky', 'focused', 'surprised', 'warm'];
for (const actor of ['player', 'teddy']) for (const rating of ['blunder', 'semi-blunder', 'mistake', 'neutral', 'good', 'brilliant', 'forced', 'developing', 'well-known']) {
  check(`contextual lines for ${actor} ${rating} avoid immediate repeats`, () => {
    const recent = [];
    for (let i = 0; i < 30; i++) {
      const event = { kind: 'move', actor, rating }, text = getTeddyComment(event, recent);
      assert.equal(typeof text, 'string'); assert.ok(text.length > 0 && text.length < 150);
      assert.notEqual(text, recent.at(-1)); assert.ok(moods.includes(getTeddyMood(event))); recent.push(text);
    }
  });
}
check('boops stay varied and have a cheeky mood', () => {
  const recent = [];
  for (let i = 0; i < 8; i++) recent.push(getTeddyComment({ kind: 'poke' }, recent));
  assert.equal(new Set(recent).size, 8); assert.equal(getTeddyMood({ kind: 'poke' }), 'cheeky');
});
for (const event of [{ kind: 'start', color: 'w' }, { kind: 'start', color: 'b' }, { kind: 'result', result: 'win' }, { kind: 'result', result: 'loss' }, { kind: 'result', result: 'loss', resigned: true }, { kind: 'result', result: 'draw' }, { kind: 'move', actor: 'player', check: true }, { kind: 'move', actor: 'teddy', capture: true }]) {
  check(`event ${JSON.stringify(event)} has a line and mood`, () => {
    assert.ok(getTeddyComment(event).length); assert.ok(moods.includes(getTeddyMood(event)));
  });
}
check('each mode has its own introductions and results, with no repeats in the pool',()=>{
 const intros=new Set();
 for(const mode of ['teddychess','teddy960','secret','trapdoor','xiangqi']){
  const recent=[];
  for(let i=0;i<6;i++)recent.push(getTeddyComment({kind:'start',mode,color:'w'},recent));
  assert.equal(new Set(recent).size,6);
  for(const text of recent){assert(!intros.has(text));intros.add(text);}
  for(const result of ['win','loss','draw'])assert(getTeddyComment({kind:'result',mode,result}).length>0);
 }
});
check('situational dialogue covers real tactical motifs and special moves',()=>{
 const {commentTactic}=module.exports;
 for(const [tactic,explanation,word] of [
  ['fork','A sound fork!','fork|two threats|double threat'],
  ['pin','A sound pin!','pin|restrict|glued|commitment'],
  ['skewer','A sound skewer!','skewer|line tactic|target in front|behind'],
  ['discovered','Discovered check!','discovered|opened|line|tactical reveal|other piece'],
  ['sacrifice','A sound sacrifice!','sacrifice|material|offer|piece'],
  ['defense','Good defense!','defen|protect|safe'],
  ['tempo','A useful pawn attack!','pawn|pressure'],
 ]){
  assert.equal(commentTactic(explanation),tactic);
  for(const actor of ['player','teddy'])assert.match(getTeddyComment({kind:'move',actor,rating:'good',tactic}),new RegExp(word,'i'));
 }
 assert.equal(commentTactic('This move loses material.'),undefined);
 for(const special of ['castle','promotion','en-passant'])for(const actor of ['player','teddy'])assert(getTeddyComment({kind:'move',actor,rating:'neutral',special}).length);
});
check('secret identity never narrates hidden check, tactic or piece details',()=>{
 for(const actor of ['player','teddy'])for(const rating of ['good','brilliant','neutral','blunder','forced','developing','well-known']){
  const recent=[];
  for(let i=0;i<30;i++){
   const line=getTeddyComment({kind:'move',mode:'secret',actor,rating,check:true,tactic:'fork',special:'promotion',piece:'q'},recent);
   assert(!/fork|promotion|check!|queen|rook|bishop|knight|king in check/i.test(line),line);
   recent.push(line);
  }
 }
 for(const stage of ['arrange','swap','ready'])assert(getTeddyComment({kind:'setup',mode:'secret',stage}).length>0);
});
check('trapdoor speaks about actual shrink, warning, and fallen kings',()=>{
 const drop=getTeddyComment({kind:'move',mode:'trapdoor',actor:'teddy',trapdoor:'drop',removed:3});
 assert.match(drop,/3 pieces fell/);
 assert.match(getTeddyComment({kind:'move',mode:'trapdoor',actor:'player',trapdoor:'warning'}),/floor|shrink|trapdoor|outer/i);
 assert.match(getTeddyComment({kind:'result',mode:'trapdoor',result:'win',reason:'A king fell through the trapdoor'}),/king|floor/i);
});
check('hundreds of different lines are reachable over real contexts',()=>{
 const all=new Set();
 for(const mode of ['teddychess','teddy960','secret','trapdoor','xiangqi']){
  const events=[{kind:'start',mode,color:'w'},{kind:'poke',mode},...['win','loss','draw'].map(result=>({kind:'result',mode,result}))];
  for(const actor of ['player','teddy'])for(const rating of ['blunder','semi-blunder','mistake','neutral','good','brilliant','forced','developing','well-known'])events.push({kind:'move',mode,actor,rating});
  for(const event of events){const recent=[];for(let i=0;i<50;i++){const text=getTeddyComment(event,recent);recent.push(text);all.add(text);}}
 }
 assert(all.size>=300,'reachable unique lines: '+all.size);
 console.log('Reachable general and mode-specific lines:',all.size);
});
console.log(`Passed ${passed} Teddy voice/commentary checks.`);
