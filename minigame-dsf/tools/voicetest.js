// Team-voice gate: authoritative per-team channels, four-member capacity,
// cross-team isolation, independent listen-only / speak switches, and HUD
// actions. Run: node tools/voicetest.js
const assert = require('assert');
const {
  VOICE_OP, VOICE, VoiceChannelRegistry, VoiceClient, encodeBase64, wavBuffer,
  teamOf, channelKey, normalizeFlags, canSpeak,
} = require('../js/voice.js');
const { NetClient, OP } = require('../js/net.js');
const { createLoopbackHub } = require('../js/session.js');
const { Hud } = require('../js/hud.js');
const { Game } = require('../js/game.js');

// --- protocol constants ---
assert.strictEqual(VOICE_OP, 11);
assert.strictEqual(OP.VOICE, 11);
assert.strictEqual(VOICE.CAPACITY, 4);
assert.strictEqual(VOICE.SAMPLE_RATE, 16000);
assert.deepStrictEqual(normalizeFlags({}), { listenOnly: false, speaking: true, version: 0 });
assert.strictEqual(canSpeak({ listenOnly: false, speaking: true }), true);
assert.strictEqual(canSpeak({ listenOnly: true, speaking: true }), false);
assert.strictEqual(canSpeak({ listenOnly: false, speaking: false }), false);

// --- authority: team mapping from the room snapshot, never from the client ---
const room = {
  id: 1, teamCount: 2,
  world: { players: [
    { id: 0, team: 'TEAM_A' }, { id: 1, team: 'TEAM_A' },
    { id: 2, team: 'TEAM_A' }, { id: 3, team: 'TEAM_A' },
    { id: 4, team: 'TEAM_B' }, { id: 5, team: 'TEAM_B' },
    { id: 6, team: 'TEAM_A' },
  ] },
};
assert.strictEqual(teamOf(room, { slot: 0 }), 'TEAM_A');
assert.strictEqual(teamOf(room, { slot: 4 }), 'TEAM_B');
assert.strictEqual(channelKey(room, { id: 7, slot: 0 }), 'team:TEAM_A');
assert.strictEqual(teamOf({ teamCount: 2 }, { slot: 3 }), 'TEAM_B');
assert.strictEqual(teamOf(room, { slot: -1 }), null);

const sent = new Map();
const push = (id, frame) => { if (!sent.has(id)) sent.set(id, []); sent.get(id).push(frame); };
const registry = new VoiceChannelRegistry({ send: push, now: () => 1000 });
const member = (id, slot) => ({ id, slot, name: `P${slot}` });
for (const [id, slot] of [[1, 0], [2, 1], [3, 2], [4, 3], [5, 4]]) {
  registry.join(id, member(id, slot), room);
}
const states = id => sent.get(id).filter(f => f.type === 'state');
assert.strictEqual(registry.stateFrame(1).channel, 'team:TEAM_A');
assert.strictEqual(registry.stateFrame(5).channel, 'team:TEAM_B');
assert.strictEqual(registry.stateFrame(1).members.length, 4, 'A has exactly four active members');
assert.strictEqual(registry.stateFrame(5).members.length, 1);
assert.ok(states(1).length > 0 && states(5).length > 0, 'state pushed to both channels');

// Audio carries only the channel the authority derived; a forged channel field
// is ignored. Team B never receives a frame originated in Team A.
sent.clear();
let delivered = registry.audio(1, { type: 'audio', channel: 'team:TEAM_B', from: 4,
  pcm: 'AAAA', seq: 4, rate: VOICE.SAMPLE_RATE });
assert.strictEqual(delivered, 3, 'sender excluded, three teammates receive');
const aFrames = [2, 3, 4].flatMap(id => sent.get(id) || []);
assert.strictEqual(aFrames.length, 3);
assert.ok(aFrames.every(f => f.channel === 'team:TEAM_A' && f.from === 0 && f.type === 'audio'));
assert.strictEqual(sent.has(5), false, 'no cross-team delivery');
assert.strictEqual(registry.audio(5, { pcm: 'AAAA', seq: 1, rate: VOICE.SAMPLE_RATE }), 0,
  'lone Team B member has no active teammates');
assert.strictEqual(registry.audio(1, { pcm: 'x'.repeat(VOICE.MAX_AUDIO_B64 + 1), seq: 1,
  rate: VOICE.SAMPLE_RATE }), 0, 'oversized frame rejected');
assert.strictEqual(registry.audio(1, { pcm: 'AAAA', seq: -1, rate: VOICE.SAMPLE_RATE }), 0);
assert.strictEqual(registry.audio(1, { pcm: 'not-base64!', seq: 1, rate: VOICE.SAMPLE_RATE }), 0);

// --- the two switches are independent and take effect on the next frame ---
const before = registry.getFlags(2);
registry.flags(2, { listenOnly: true, version: 1 });
const afterListen = registry.getFlags(2);
assert.strictEqual(afterListen.listenOnly, true);
assert.strictEqual(afterListen.speaking, before.speaking, 'listen-only leaves the speak switch alone');
sent.clear();
assert.strictEqual(registry.audio(2, { pcm: 'AAAA', seq: 9, rate: VOICE.SAMPLE_RATE }), 0,
  'listen-only blocks transmission');
registry.flags(2, { speaking: false, version: 2 });
assert.strictEqual(registry.getFlags(2).listenOnly, true, 'speak switch leaves listen-only alone');
registry.flags(2, { speaking: true, version: 3 });
assert.strictEqual(registry.audio(2, { pcm: 'AAAA', seq: 10, rate: VOICE.SAMPLE_RATE }), 0);
registry.flags(2, { listenOnly: false, version: 4 });
assert.strictEqual(registry.audio(2, { pcm: 'AAAA', seq: 11, rate: VOICE.SAMPLE_RATE }), 3,
  'restores transmission immediately once both switches allow it');

// --- capacity: a fifth teammate waits and is promoted when a seat frees ---
registry.join(6, member(6, 6), room);
assert.strictEqual(registry.stateFrame(6).status, 'waiting', 'fifth teammate waits');
sent.clear();
assert.strictEqual(registry.audio(6, { pcm: 'AAAA', seq: 1, rate: VOICE.SAMPLE_RATE }), 0,
  'waiting member cannot transmit');
const saved = registry.getFlags(1);
registry.leave(1);
assert.strictEqual(registry.stateFrame(1).status, 'offline');
assert.strictEqual(registry.stateFrame(6).status, 'active', 'waiter promoted when an active member leaves');
assert.ok(registry.stateFrame(6).self.listenOnly === false, 'promoted member keeps fresh defaults');
assert.ok(saved && typeof saved.speaking === 'boolean');
registry.leave(2);

// Reseating across teams moves the member; stale channel membership never
// survives a seat change (reconnect / host reassignment).
registry.join(7, member(7, 4), room);
assert.strictEqual(registry.stateFrame(7).channel, 'team:TEAM_B');
registry.reseat(7, 1);
assert.strictEqual(registry.stateFrame(7).channel, 'team:TEAM_A');
assert.ok(!registry.stateFrame(5).members.some(p => p.slot === 1), 'old channel drops the moved member');
sent.clear();
assert.strictEqual(registry.audio(5, { pcm: 'AAAA', seq: 1, rate: VOICE.SAMPLE_RATE }), 0);
assert.strictEqual(sent.has(7), false, 'moved member cannot hear the old team');

// --- client endpoint: recorder/player adapters and optimistic switches ---
const recorder = { handlers: {}, starts: [], stops: 0,
  start(o) { this.starts.push(o); }, stop() { this.stops++; },
  onFrameRecorded(cb) { this.handlers.frame = cb; }, onError(cb) { this.handlers.error = cb; },
};
const contexts = [];
const files = new Map();
const fs = {
  writeFileSync(path, data) { files.set(path, data); },
  unlinkSync(path) { files.delete(path); },
};
const sentFrames = [];
const notices = [];
const voice = new VoiceClient({
  wxHost: true, recorder,
  audioFactory: () => {
    const c = { src: '', volume: 1, obeyMuteSwitch: true, destroyed: false, plays: 0,
      play() { this.plays++; }, stop() {}, destroy() { this.destroyed = true; },
      onEnded(cb) { this.ended = cb; }, onError(cb) { this.error = cb; } };
    contexts.push(c);
    return c;
  },
  fs, fileRoot: '/tmp/dsf-voice-test',
  getSlot: () => 0,
  onNotice: (text) => notices.push(text),
});
voice.attach(f => sentFrames.push(f));
voice.onFrame({ type: 'state', channel: 'team:TEAM_A', team: 'TEAM_A', capacity: 4,
  status: 'active', revision: 1, self: { slot: 0, listenOnly: false, speaking: true, version: 0 },
  members: [] });
assert.strictEqual(recorder.starts.length, 1, 'recording starts with an active speaking channel');
assert.strictEqual(recorder.starts[0].format, 'pcm');
assert.strictEqual(recorder.starts[0].sampleRate, VOICE.SAMPLE_RATE);
assert.strictEqual(recorder.starts[0].frameSize, VOICE.FRAME_BYTES);

const pcm = new Uint8Array(64).fill(7);
recorder.handlers.frame({ frameBuffer: pcm });
const audioSent = sentFrames.filter(f => f.type === 'audio');
assert.strictEqual(audioSent.length, 1);
assert.strictEqual(audioSent[0].from, 0);
assert.strictEqual(audioSent[0].rate, VOICE.SAMPLE_RATE);
assert.strictEqual(voice.decode(audioSent[0].pcm).length, pcm.length, 'PCM round trip');

voice.setListenOnly(true);
assert.deepStrictEqual(sentFrames[sentFrames.length - 1], {
  op: VOICE_OP, type: 'flags', listenOnly: true, speaking: true, version: 1,
});
assert.strictEqual(recorder.stops, 1, 'listen-only stops the microphone');
recorder.handlers.frame({ frameBuffer: pcm });
assert.strictEqual(sentFrames.filter(f => f.type === 'audio').length, 1, 'no audio while listen-only');
voice.setSpeaking(false);
assert.strictEqual(voice.flags.listenOnly, true, 'speak switch does not clear listen-only');
assert.strictEqual(recorder.starts.length, 1);
voice.setSpeaking(true);
assert.strictEqual(recorder.starts.length, 1, 'listen-only still blocks after re-enabling speak');
voice.setListenOnly(false);
assert.strictEqual(recorder.starts.length, 2, 'both switches on resumes recording');
assert.strictEqual(voice.flags.speaking, true);

// A delayed older state must not roll back a newer local toggle.
voice.flags.version = 5;
voice.onFrame({ type: 'state', channel: 'team:TEAM_A', status: 'active',
  self: { slot: 0, listenOnly: false, speaking: false, version: 2 }, members: [] });
assert.strictEqual(voice.flags.speaking, true, 'stale state ignored');
voice.flags.version = 0;

// Incoming teammate audio is decoded into a WAV and played; foreign channels
// and one's own loopback are dropped even if the relay were misconfigured.
const pcmFrame = { type: 'audio', from: 1, channel: 'team:TEAM_A', seq: 3,
  rate: VOICE.SAMPLE_RATE, pcm: encodeBase64(new Uint8Array([1, 2, 3, 4])) };
voice.onFrame(pcmFrame);
assert.strictEqual(contexts.length, 1);
assert.ok(contexts[0].src.indexOf('/tmp/dsf-voice-test/dsf-voice-1-3-') === 0);
assert.strictEqual(contexts[0].obeyMuteSwitch, false, 'iOS mute switch cannot swallow voice');
const wav = new DataView(files.get(contexts[0].src));
assert.strictEqual(String.fromCharCode(wav.getUint8(0), wav.getUint8(1), wav.getUint8(2), wav.getUint8(3)), 'RIFF');
assert.strictEqual(wav.getUint32(24, true), VOICE.SAMPLE_RATE);
contexts[0].ended();
assert.strictEqual(files.size, 0, 'temporary WAV removed after playback');
voice.onFrame({ ...pcmFrame, channel: 'team:TEAM_B', seq: 4 });
voice.onFrame({ ...pcmFrame, from: 0, seq: 5 });
assert.strictEqual(contexts.length, 1, 'cross-team and self frames dropped');
const header = new DataView(wavBuffer(new Uint8Array([9, 8, 7]), VOICE.SAMPLE_RATE));
assert.strictEqual(header.getUint32(40, true), 3, 'WAV data length');

// --- HUD + Game actions ---
const ctxStub = new Proxy({}, {
  get(t, k) {
    if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
    if (k === 'measureText') return () => ({ width: 10 });
    if (typeof t[k] === 'undefined') return () => {};
    return t[k];
  },
  set(t, k, v) { t[k] = v; return true; },
});
const hud = new Hud({ ctx: ctxStub, gui: null, font: null }, { settings: {} });
hud.layout(844, 390, {});
hud.chat.visible = false;
hud.voice.visible = true;
hud.voice.self = { listenOnly: true, speaking: false, canSpeak: false };
hud.voice.members = [{ slot: 0, name: 'A', active: true, canSpeak: false, listenOnly: true, speaking: true }];
hud.drawVoice(null);
const voiceWidgets = hud.widgets.filter(w => w.comp === 'voice').map(w => w.data);
assert.deepStrictEqual(['voiceToggle', 'voiceListen', 'voiceSpeak'].every(d => voiceWidgets.includes(d)), true);
assert.strictEqual(hud.action({ comp: 'voice', data: 'voiceListen' }).type, 'voiceListen');

const game = new Game({ width: 1280, height: 720, getContext: () => ctxStub }, () => {});
game.state = 'playing';
game.sessionMode = 'multiplayer';
game.hud.voice.visible = true;
const gameSent = [];
game.voice.attach(f => gameSent.push(f));
game.net = { playerIndex: 0, getLobbyState: () => ({ isPlaying: () => true }),
  sendVoice: f => { gameSent.push(f); return true; } };
game.voice.onSlotChanged(0);
game.voice.onFrame({ type: 'state', channel: 'team:TEAM_A', status: 'active',
  self: { slot: 0, listenOnly: false, speaking: true, version: 0 }, members: [] });
const flagsBeforeToggles = gameSent.length;
game.handleHudAction({ type: 'voiceListen' });
assert.strictEqual(game.voice.flags.listenOnly, true);
assert.strictEqual(game.voice.flags.speaking, true);
game.handleHudAction({ type: 'voiceSpeak' });
assert.strictEqual(game.voice.flags.speaking, false);
assert.strictEqual(game.voice.flags.listenOnly, true, 'HUD switches remain independent');
const flagFrames = gameSent.slice(flagsBeforeToggles).filter(f => f.type === 'flags');
assert.ok(flagFrames.length >= 2 && flagFrames[0].listenOnly === true && flagFrames[0].speaking === true);
assert.strictEqual(flagFrames[1].listenOnly, true);
assert.strictEqual(flagFrames[1].speaking, false);

// --- end-to-end over the loopback WebSocket authority ---
const clock = { t: 2000 };
const hub = createLoopbackHub({ now: () => clock.t });
const mkClient = name => new NetClient({ socketFactory: hub.factory,
  now: () => clock.t, name, token: `tok-${name}` });
const A = mkClient('Ada'), B = mkClient('Bob'), C = mkClient('Cid');
const seen = new Map([[A, []], [B, []], [C, []]]);
for (const c of [A, B, C]) { c.on('voice', f => seen.get(c).push(f)); c.connect('ws://test', null); }
A.createRoom({ roomName: 'voice room', slotCount: 4, teamCount: 2,
  world: { players: [{ id: 0, team: 'TEAM_A' }, { id: 1, team: 'TEAM_A' },
    { id: 2, team: 'TEAM_B' }, { id: 3, team: 'TEAM_B' }] } });
const liveRoom = [...hub.authority.rooms.values()][0];
A.joinRoom(liveRoom.id); A.selectSlot(0);
B.joinRoom(liveRoom.id); B.selectSlot(2);
C.joinRoom(liveRoom.id); C.selectSlot(1);
const stateFor = c => seen.get(c).filter(f => f.type === 'state').pop();
assert.strictEqual(stateFor(A).channel, 'team:TEAM_A');
assert.strictEqual(stateFor(B).channel, 'team:TEAM_B');
assert.strictEqual(stateFor(C).channel, 'team:TEAM_A');
seen.get(B).length = 0;
seen.get(C).length = 0;
A.sendVoice({ type: 'audio', pcm: 'AQID', seq: 1, rate: VOICE.SAMPLE_RATE, channel: 'team:TEAM_B' });
assert.strictEqual(seen.get(B).filter(f => f.type === 'audio').length, 0, 'enemy channel hears nothing');
const toC = seen.get(C).filter(f => f.type === 'audio');
assert.strictEqual(toC.length, 1);
assert.strictEqual(toC[0].channel, 'team:TEAM_A');
C.sendVoice({ type: 'flags', listenOnly: true, speaking: true, version: 1 });
assert.strictEqual(stateFor(C).self.listenOnly, true);
assert.strictEqual(stateFor(C).self.speaking, true);
seen.get(A).length = 0;
C.sendVoice({ type: 'audio', pcm: 'AQID', seq: 2, rate: VOICE.SAMPLE_RATE });
assert.strictEqual(seen.get(A).filter(f => f.type === 'audio').length, 0, 'listen-only stops C speaking');
C.sendVoice({ type: 'flags', listenOnly: false, speaking: false, version: 2 });
assert.strictEqual(stateFor(C).self.listenOnly, false, 'speak switch does not re-enable listen-only');
assert.strictEqual(stateFor(C).self.speaking, false);
C.sendVoice({ type: 'flags', speaking: true, version: 3 });
seen.get(A).length = 0;
C.sendVoice({ type: 'audio', pcm: 'AQID', seq: 3, rate: VOICE.SAMPLE_RATE });
assert.strictEqual(seen.get(A).filter(f => f.type === 'audio').length, 1, 'both switches on restores speech');
for (const c of [A, B, C]) c.close();

console.log('VOICE_OK team channels 4-player capacity cross-team isolation independent switches HUD');
