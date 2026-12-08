'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { installCapturePermissions } = require('./capture-main.cjs');

(async () => {
  const source = fs.readFileSync(path.join(__dirname, 'capture-session.js'), 'utf8');
  const { PCM16Encoder, CAPTURE_WORKLET, CaptureSession, enhanceQuietSystemFrame } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  const makeFrame = (amplitude, count = 1600) => ({
    source: 'system', format: 'pcm_s16le', sequence: 7, captureStartMs: 710, validSamples: count,
    data: Int16Array.from({ length: count }, (_, i) => i % 2 ? amplitude : -amplitude).buffer
  });
  for (const amplitude of [0, 80, 1600, 23000, 32767]) {
    const frame = makeFrame(amplitude);
    assert.equal(enhanceQuietSystemFrame(frame), frame, 'silence, noise floor and normal/loud audio pass through');
  }
  const weak = makeFrame(420, 319);
  const original = weak.data.slice(0);
  const boosted = enhanceQuietSystemFrame(weak);
  assert.deepEqual(weak.data, original, 'recording retains every original sample');
  assert.deepEqual({ ...boosted, data: weak.data }, weak, 'timing, sequence and partial length preserved');
  assert.deepEqual([...new Int16Array(boosted.data)], [...new Int16Array(original)].map(v => v * 3));
  const nearFloor = new Int16Array(enhanceQuietSystemFrame(makeFrame(150)).data);
  assert.ok(nearFloor[1] > 150 && nearFloor[1] < 180, 'gain fades in just above the floor');
  const mic = { ...weak, source: 'mic' };
  assert.equal(enhanceQuietSystemFrame(mic), mic);
  for (const transient of [-32768, 30000, -20000, 20000]) {
    const frame = makeFrame(420);
    new Int16Array(frame.data)[0] = transient;
    const output = new Int16Array(enhanceQuietSystemFrame(frame).data);
    if (Math.abs(transient) >= 0.9 * 32768) assert.equal(output[0], transient);
    else assert.equal(output[0], Math.sign(transient) * 29491, 'peak has headroom even with low frame RMS');
  }
  for (const rate of [16000, 44100, 48000]) {
    const frames = [];
    const encoder = new PCM16Encoder(rate, frame => frames.push(frame));
    for (let offset = 0; offset < rate; offset += 128) {
      encoder.push([new Float32Array(Math.min(128, rate - offset)).fill(0.25)]);
    }
    encoder.flush();
    assert.equal(frames.reduce((sum, frame) => sum + frame.validSamples, 0), 16000, `sample count ${rate}`);
    for (const frame of frames) {
      assert.equal(frame.data.byteLength, frame.validSamples * 2);
      assert.equal(new DataView(frame.data).getInt16(0, true), 8192);
    }
  }
  const tail = [];
  const toneFrames = [];
  const toneEncoder = new PCM16Encoder(48000, frame => toneFrames.push(frame));
  const tone = Float32Array.from({ length: 48000 }, (_, i) => 0.5 * Math.sin(2 * Math.PI * 1000 * i / 48000));
  for (let i = 0; i < tone.length; i += 127) toneEncoder.push([tone.subarray(i, i + 127)]);
  toneEncoder.flush();
  const toneOutput = toneFrames.flatMap(frame => [...new Int16Array(frame.data)]);
  let rising = 0;
  for (let i = 1; i < toneOutput.length; i++) if (toneOutput[i - 1] < 0 && toneOutput[i] >= 0) rising++;
  assert.ok(rising >= 999 && rising <= 1000, '1kHz frequency survives block boundaries');
  const encoder = new PCM16Encoder(16000, frame => tail.push(frame));
  encoder.push([Float32Array.from([-2, 2, 0.25]), Float32Array.from([-2, 2, -0.25])]);
  encoder.flush();
  assert.equal(tail[0].validSamples, 3);
  assert.deepEqual([...new Int16Array(tail[0].data)], [-32768, 32767, 0]);
  encoder.push([Float32Array.from([0.5])]); encoder.flush();
  assert.equal(tail[1].data.byteLength, 2, 'tail contains no previous samples');

  let Processor;
  const workletMessages = [];
  vm.runInNewContext(CAPTURE_WORKLET, {
    AudioWorkletProcessor: class { constructor() { this.port = { postMessage: frame => workletMessages.push(frame) }; } },
    sampleRate: 48000, registerProcessor: (_name, value) => { Processor = value; }
  });
  const processor = new Processor();
  processor.process([[new Float32Array(300).fill(0.5)]]);
  processor.port.onmessage({ data: 'flush' });
  assert.equal(workletMessages[0].validSamples, 100);
  processor.process([[new Float32Array(60).fill(0.2)]]);
  processor.port.onmessage({ data: 'finish' });
  assert.equal(workletMessages.at(-2).validSamples,20);
  assert.equal(workletMessages.at(-1),'finished');
  assert.equal(processor.process([[new Float32Array(128)]]), false);

  const handlers = {};
  const fakeSession = {
    setPermissionCheckHandler: value => { handlers.check = value; },
    setPermissionRequestHandler: value => { handlers.permission = value; },
    setDisplayMediaRequestHandler: value => { handlers.display = value; }
  };
  let sourceReads = 0;
  const trustedURL = 'file:///D:/test/index.html';
  installCapturePermissions(fakeSession, { getSources: async () => { sourceReads++; return [{ id: 'screen:0' }]; } }, trustedURL);
  const local = { getURL: () => trustedURL };
  const remote = { getURL: () => 'https://example.com/' };
  assert.equal(handlers.check(remote, 'media', ''), false);
  assert.equal(handlers.check(local, 'media', '', { requestingUrl: 'https://example.com' }), false);
  let allowed;
  handlers.permission(local, 'media', value => { allowed = value; }, { mediaTypes: ['video'] });
  assert.equal(allowed, false, 'camera denied');
  handlers.permission(local, 'media', value => { allowed = value; }, { mediaTypes: ['audio'] });
  assert.equal(allowed, true);
  let grant;
  await handlers.display({ frame: { url: trustedURL }, userGesture: false, audioRequested: true }, value => { grant = value; });
  assert.deepEqual(grant, {}); assert.equal(sourceReads, 0);
  await handlers.display({ frame: { url: trustedURL, parent: {} }, userGesture: true, audioRequested: true }, value => { grant = value; });
  assert.deepEqual(grant, {});
  await handlers.display({ frame: { url: trustedURL }, userGesture: true, audioRequested: true }, value => { grant = value; });
  assert.equal(grant.audio, 'loopback');

  const streams = [], contexts = [], nodes = [];
  class Track extends EventTarget {
    constructor(kind) { super(); this.kind = kind; this.readyState = 'live'; }
    stop() { this.readyState = 'ended'; }
  }
  class Stream {
    constructor(tracks) { this.tracks = tracks; }
    getTracks() { return this.tracks; }
    getAudioTracks() { return this.tracks.filter(track => track.kind === 'audio'); }
    getVideoTracks() { return this.tracks.filter(track => track.kind === 'video'); }
  }
  const makeStream = system => {
    const stream = new Stream([new Track('audio'), ...(system ? [new Track('video')] : [])]);
    streams.push(stream); return stream;
  };
  const deviceMethods = { getDisplayMedia: async () => makeStream(true), getUserMedia: async () => makeStream(false) };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: deviceMethods } });
  globalThis.MediaStream = Stream;
  const connectable = () => ({ connect() {}, disconnect() {} });
  globalThis.AudioContext = class {
    constructor() { this.sampleRate = 16000; this.closed = false; this.audioWorklet = { addModule: async () => {} }; contexts.push(this); }
    createMediaStreamSource() { return connectable(); }
    createGain() { return { ...connectable(), gain: {} }; }
    resume() { return Promise.resolve(); }
    close() { this.closed = true; return Promise.resolve(); }
  };
  globalThis.AudioWorkletNode = class {
    constructor() { this.port = { postMessage() {}, close() {} }; nodes.push(this); }
    connect() {} disconnect() {}
  };
  const frames = [], statuses = [];
  const capture = new CaptureSession({ onFrame: frame => frames.push(frame), onStatus: status => statuses.push(status) });
  assert.equal(streams.length, 0, 'constructor never opens devices');
  const emitFrame = callback => callback({ data: { data: new ArrayBuffer(3200), validSamples: 1600, level: 0.2 } });
  await capture.start({ system: true, mic: true });
  const id = capture.sessionId;
  const signal = capture.signal;
  assert.equal(capture.generation, 1);
  assert.equal(capture.state, 'capturing');
  nodes.forEach(node => emitFrame(node.port.onmessage));
  assert.deepEqual(frames.map(frame => frame.source), ['system', 'mic']);
  assert.ok(statuses.at(-1).sources.mic.firstFrame);
  const queued = nodes[0].port.onmessage;
  const pausing = capture.pause();
  assert.equal(signal.aborted, true, 'pause invalidates synchronously');
  emitFrame(queued); assert.equal(frames.length, 2, 'late frame rejected before cleanup');
  await pausing;
  for (let i = 0; i < 20; i++) {
    await capture.resume();
    assert.equal(capture.sessionId, id);
    assert.equal(capture.generation, i + 2);
    await capture.pause();
  }
  await capture.end();
  assert.ok(streams.every(stream => stream.getTracks().every(track => track.readyState === 'ended')));
  assert.ok(contexts.every(context => context.closed));

  deviceMethods.getUserMedia = async () => { throw new Error('synthetic unavailable'); };
  await assert.rejects(capture.start({ system: true, mic: true }), /synthetic unavailable/);
  assert.equal(capture.state, 'error');
  assert.ok(streams.every(stream => stream.getTracks().every(track => track.readyState === 'ended')), 'partial startup releases first source');
  await capture.start({system:true,mic:true,keepAvailable:true});
  assert.equal(capture.state,'capturing');
  assert.equal(capture.sources.mic.state,'device-lost');
  emitFrame(nodes.at(-1).port.onmessage);
  assert.equal(frames.at(-1).source,'system');
  assert.ok(capture.sources.system.firstFrame);
  await capture.end();

  let resolvePermission;
  deviceMethods.getUserMedia = () => new Promise(resolve => { resolvePermission = resolve; });
  const pending = capture.start({ system: false, mic: true });
  await new Promise(resolve => setImmediate(resolve));
  await capture.end();
  const lateStream = makeStream(false);
  resolvePermission(lateStream);
  await pending;
  assert.ok(lateStream.getTracks().every(track => track.readyState === 'ended'), 'permission returning after end is released');
  assert.equal(capture.state, 'ended');
  // A late ASR handshake after the operator ends must never acquire a device.
  let completeHandshake, opens=0;
  const gated = new CaptureSession({beforeCapture:()=>new Promise(resolve=>{completeHandshake=resolve;})});
  gated._open=async()=>{opens++;};
  const waitForASR=gated.start();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(opens,0); await gated.end(); completeHandshake(); await waitForASR;
  assert.equal(opens,0); assert.equal(gated.state,'ended');
  const nextStart=gated.start();
  await new Promise(resolve=>setImmediate(resolve)); completeHandshake(); await nextStart;
  assert.equal(opens,1); assert.equal(gated.state,'capturing'); await gated.end();
  console.log('PASS: PCM16 rates/tails/downmix, executable worklet, local permission boundary, lifecycle/20 resumes/late events/partial failure. Synthetic only; no real device capture.');
})().catch(error => { console.error(error); process.exitCode = 1; });
