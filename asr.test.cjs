'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { createASR, resolveASRURL, ASR_MODELS, DEFAULT_ASR_MODEL, validateASRModel } = require('./asr.cjs');
const { decodePCM16Wav, normalize } = require('./asr-live-check.cjs');
const { recognizeDialectSentence } = require('./asr.cjs');

test('one-shot dialect recognition sends only the selected PCM as WAV to the Beijing workspace',async()=>{
  const args={apiKey:'synthetic',url:'https://ws-test.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',
    pcm:Uint8Array.of(0,128,0,64),signal:new AbortController().signal};
  const response=await recognizeDialectSentence({...args,fetchFn:async(url,options)=>{
    assert.equal(url,'https://ws-test.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation');
    assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');
    const body=JSON.parse(options.body);
    assert.equal(body.model,'qwen-audio-3.1-asr-flash');
    assert.deepEqual(body.parameters,{format:'wav',sample_rate:'16000',keep_dialect:true});
    const data=body.input.messages[0].content[0].input_audio.data;
    assert.match(data,/^data:audio\/wav;base64,/);
    const decoded=decodePCM16Wav(Buffer.from(data.split(',')[1],'base64'));
    assert.equal(decoded.sampleRate,16000);assert.deepEqual([...decoded.channelsData[0]],[-1,0.5]);
    return Response.json({output:{text:' 咋个做？ '}});
  }});
  assert.equal(response,'咋个做？');
  for(const [overrides,error] of [[{apiKey:''},/密钥/],[{url:'https://example.com'},/官方域名/],
    [{pcm:new Uint8Array(3)},/完整句子/],[{pcm:new Uint8Array(90*32000+2)},/90 秒/],
    [{fetchFn:async()=>new Response('',{status:403})},/模型权限/],
    [{fetchFn:async()=>Response.json({output:{}})},/未返回/],
    [{fetchFn:async()=>{throw Error('private-test');}},/网络/]]){
    await assert.rejects(recognizeDialectSentence({...args,...overrides}),error);
  }
});

test('synthetic WAV decoding and explicit text normalization', () => {
  const wav = Buffer.alloc(50);
  wav.write('RIFF'); wav.writeUInt32LE(42, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(32000, 24); wav.writeUInt32LE(64000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(6, 40);
  wav.writeInt16LE(-32768, 44); wav.writeInt16LE(16384, 46); wav.writeInt16LE(0, 48);
  const decoded = decodePCM16Wav(wav);
  assert.equal(decoded.sampleRate, 32000);
  assert.deepEqual([...decoded.channelsData[0]], [-1, 0.5, 0]);
  assert.throws(() => decodePCM16Wav(wav.subarray(0, 49)), /Truncated/);
  assert.equal(normalize('请问 Python 的列表和元组有什么区别？'), normalize('请问Python的列表和元组有什么区别?'));
  assert.notEqual(normalize('Python列表'), normalize('Python元组'));
});

class Socket extends EventEmitter {
  static instances = [];
  constructor(url, options) { super(); this.url = url; this.options = options; this.readyState = 0; this.bufferedAmount = 0; this.sent = []; this.writes = []; Socket.instances.push(this); }
  open() { this.readyState = 1; this.emit('open'); }
  send(data, options, callback) {
    this.sent.push(typeof data === 'string' ? JSON.parse(data) : Buffer.from(data));
    if (options?.binary && this.holdWrites) {
      const wireBytes = data.length + (data.length > 125 ? 8 : 6);
      this.bufferedAmount += wireBytes;
      this.writes.push({ wireBytes, callback });
    } else callback?.();
  }
  drain() {
    while (this.writes.length) {
      const { wireBytes, callback } = this.writes.shift();
      this.bufferedAmount -= wireBytes;
      callback();
    }
  }
  ping() { this.emit('pong'); }
  terminate() { if (this.readyState !== 3) { this.readyState = 3; this.emit('close'); } }
  event(event, payload = {}, taskId = this.sent.find(value => value.header?.action === 'run-task')?.header.task_id, header = {}) {
    this.emit('message', Buffer.from(JSON.stringify({ header: { event, task_id: taskId, ...header }, payload })), false);
  }
  sentence(sentence) { this.event('result-generated', { output: { sentence } }); }
}
const create = extra => createASR({ apiKey: 'synthetic-test-key', url: 'https://ws-test.cn-beijing.maas.aliyuncs.com/compatible-mode/v1', WebSocketImpl: Socket, vocabularyId: '', ...extra });
const identity = { sessionId: 'test-session', generation: 1, source: 'system' };
const frame = (sequence = 0, extra = {}) => ({ ...identity, sequence, sampleRate: 16000, channels: 1, format: 'pcm_s16le', validSamples: 1600, data: new ArrayBuffer(3200), captureStartMs: 1000 + sequence * 100, captureTimeEstimated: true, ...extra });
async function startReady(asr, ids = identity) { const pending = asr.start(ids); const socket = Socket.instances.at(-1); socket.open(); socket.event('task-started'); await pending; return socket; }
async function stop(asr, socket) { const done = asr.stop(); socket.event('task-finished'); await done; }

test('an Opus session declares its format and only accepts matching Ogg pages', async()=>{
  const states=[],asr=create({format:'opus',onStatus:s=>states.push(s)});
  const socket=await startReady(asr);
  assert.equal(socket.sent[0].payload.parameters.format,'opus');
  const page=Buffer.alloc(90);page.write('OggS');
  assert.equal(asr.sendFrame(frame(0,{format:'ogg_opus',data:page})),true);
  assert.deepEqual(socket.sent.at(-1),page);
  assert.equal(asr.sendFrame(frame(1)),false);
  assert.equal(states.at(-1).code,'ASR_INVALID_FRAME');
});

test('official workspace URL only, model and secret presence validation', () => {
  assert.equal(resolveASRURL('https://ws-test.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'), 'wss://ws-test.cn-beijing.maas.aliyuncs.com/api-ws/v1/inference');
  for (const url of ['http://ws-test.cn-beijing.maas.aliyuncs.com/', 'https://ws-test.cn-beijing.maas.aliyuncs.com.evil.test/', 'https://example.com/', 'https://user:pass@ws-test.cn-beijing.maas.aliyuncs.com/', 'https://ws-test.cn-beijing.maas.aliyuncs.com:8443/']) assert.throws(() => resolveASRURL(url));
  assert.throws(() => create({ apiKey: '' }), /密钥/);
  assert.throws(() => create({ model: 'unverified-model' }), /识别模型/);
});

test('the immutable registry accepts exact realtime IDs and declares working wire formats', async () => {
  assert.equal(DEFAULT_ASR_MODEL, 'fun-asr-realtime-2026-02-28');
  assert.deepEqual(ASR_MODELS.map(entry => entry.id), [DEFAULT_ASR_MODEL, 'qwen-audio-3.1-asr-flash-streaming', 'paraformer-realtime-v2', 'fun-asr-realtime']);
  assert.ok(Object.isFrozen(ASR_MODELS));
  for (const value of [null, undefined, '', ' fun-asr-realtime', 'fun-asr', {}, ['fun-asr-realtime']]) {
    assert.throws(() => validateASRModel(value), /识别模型/);
  }
  for (const entry of ASR_MODELS) {
    assert.equal(validateASRModel(entry.id), entry.id);
    assert.ok(entry.label.trim() && Object.isFrozen(entry) && Object.isFrozen(entry.formats));
    assert.deepEqual(entry.formats, entry.id==='qwen-audio-3.1-asr-flash-streaming'?['pcm']:['pcm','opus']);
    assert.throws(() => create({ model: entry.id, format: 'webm' }), /格式/);
    for (const format of entry.formats) {
      const asr = create({ model: entry.id, format });
      const socket = await startReady(asr);
      try {
        const parameters = { format, sample_rate: 16000, max_sentence_silence: 800, heartbeat: true };
        if (entry.id === 'paraformer-realtime-v2') parameters.semantic_punctuation_enabled = false;
        if (entry.id === 'qwen-audio-3.1-asr-flash-streaming') parameters.vocabulary = {'Agent Harness':3, Harness:2, LangGraph:3, HNSW:3};
        assert.equal(socket.url, 'wss://ws-test.cn-beijing.maas.aliyuncs.com/api-ws/v1/inference');
        assert.deepEqual(socket.sent[0].payload, { task_group: 'audio', task: 'asr', function: 'recognition',
          model: entry.id, parameters, input: {} });
        const page = Buffer.alloc(40);
        page.write('OggS');
        const audio = format === 'opus' ? frame(0, { format: 'ogg_opus', data: page }) : frame();
        assert.equal(asr.sendFrame(audio), true);
        assert.deepEqual(socket.sent[1], Buffer.from(audio.data));
      } finally { await stop(asr, socket); }
    }
  }
});

test('legacy environment vocabulary stays with Paraformer when switching models', async () => {
  const name = 'DASHSCOPE_ASR_VOCABULARY_ID';
  const saved = process.env[name];
  try {
    process.env[name] = 'vocab-legacy';
    for (const [model, explicit, expected] of [
      ['paraformer-realtime-v2', undefined, 'vocab-legacy'],
      [DEFAULT_ASR_MODEL, undefined, undefined],
      ['fun-asr-realtime', undefined, undefined],
      ['fun-asr-realtime', 'vocab-fun', 'vocab-fun']
    ]) {
      const asr = create({ model, vocabularyId: explicit });
      const socket = await startReady(asr);
      try { assert.equal(socket.sent[0].payload.parameters.vocabulary_id, expected); }
      finally { await stop(asr, socket); }
    }
  } finally {
    if (saved === undefined) delete process.env[name];
    else process.env[name] = saved;
  }
});

test('each selected model sends only its own precompiled ID on the existing socket', async t => {
  for (const {id} of ASR_MODELS) {
    const key = 'DASHSCOPE_ASR_VOCABULARY_ID_' + id.toUpperCase().replace(/[^A-Z0-9]/g, '_');
    const saved = process.env[key];
    t.after(() => { if (saved === undefined) delete process.env[key]; else process.env[key] = saved; });
    process.env[key] = 'vocab-' + id.replaceAll('.', '-');
  }
  for (const {id} of ASR_MODELS) {
    const asr = create({model:id, vocabularyId:undefined});
    const socket = await startReady(asr);
    try { assert.equal(socket.sent[0].payload.parameters.vocabulary_id, 'vocab-' + id.replaceAll('.', '-')); }
    finally { await stop(asr, socket); }
  }
});

test('Fun-ASR keeps revised start times in one sentence and ignores heartbeats and stale partials', async () => {
  const results = [];
  const asr = create({ model: 'fun-asr-realtime', onTranscript: event => results.push(event) });
  const socket = await startReady(asr);
  try {
    socket.sentence({ sentence_id: 1, begin_time: 0, text: '', sentence_begin: true, sentence_end: false });
    socket.sentence({ sentence_id: 1, begin_time: 0, text: 'What is', sentence_end: false });
    socket.sentence({ sentence_id: 0, begin_time: 0, text: 'keepalive', heartbeat: true });
    socket.sentence({ sentence_id: 1, begin_time: 170, end_time: 920, text: 'What is RAG?', sentence_end: true });
    socket.sentence({ sentence_id: 1, begin_time: 170, end_time: 920, text: 'What is RAG?', sentence_end: true });
    socket.sentence({ sentence_id: 1, begin_time: 0, text: 'What', sentence_end: false });
    socket.sentence({ sentence_id: 2, begin_time: 170, text: '如何评估？', sentence_end: true });
    assert.deepEqual(results.map(r => [r.revision, r.isFinal]), [[1, false], [2, true], [1, true]]);
    assert.equal(results[0].segmentId, results[1].segmentId);
    assert.notEqual(results[1].segmentId, results[2].segmentId);
    assert.equal(results[1].providerStartMs, 170);
    assert.equal(results[1].providerEndMs, 920);
  } finally { await stop(asr, socket); }
});

test('an existing hotword vocabulary is opt-in through ASR configuration', async () => {
  assert.throws(() => create({ vocabularyId: 'invalid id\nheader' }), /热词列表 ID 格式无效/);
  for (const [vocabularyId, sent] of [['', undefined], [' vocab-testpfx-a123 ', 'vocab-testpfx-a123']]) {
    const asr = create({ vocabularyId });
    const socket = await startReady(asr);
    try { assert.equal(socket.sent[0].payload.parameters.vocabulary_id, sent); }
    finally { await stop(asr, socket); }
  }
});

test('run-task gate, bounded early audio, partial/final revisions, stop rejects late output', async () => {
  const outputs = [], statuses = [];
  const asr = create({ onTranscript: result => outputs.push(result), onStatus: state => statuses.push(state) });
  const pending = asr.start(identity);
  const socket = Socket.instances.at(-1);
  assert.equal(socket.options.followRedirects, false);
  assert.equal(socket.options.perMessageDeflate, false);
  assert.equal(asr.sendFrame(frame()), true);
  assert.equal(socket.sent.length, 0, 'no binary before service ready');
  socket.open();
  assert.equal(socket.sent[0].payload.parameters.sample_rate, 16000);
  assert.equal(socket.sent[0].payload.model, DEFAULT_ASR_MODEL);
  socket.event('task-started'); await pending;
  assert.ok(Buffer.isBuffer(socket.sent[1]));
  socket.sentence({ begin_time: 10, text: '测试', sentence_end: false });
  socket.sentence({ begin_time: 10, text: '测试', sentence_end: false });
  socket.sentence({ begin_time: 10, end_time: 200, text: '测试完成。', sentence_end: true });
  socket.sentence({ begin_time: 10, end_time: 200, text: '测试完成。', sentence_end: true });
  socket.sentence({ begin_time: 10, text: '过期中间结果', sentence_end: false });
  socket.sentence({ begin_time: 20, text: '心跳', heartbeat: true });
  socket.event('result-generated', { output: { sentence: { begin_time: 30, text: '错误任务', sentence_end: true } } }, 'other-task');
  assert.equal(outputs.length, 2);
  assert.deepEqual(outputs.map(item => item.revision), [1, 2]);
  assert.equal(outputs[0].segmentId, outputs[1].segmentId);
  assert.ok(Math.abs(outputs[1].audioEndMs - outputs[1].audioStartMs - 190) < 0.001);
  assert.equal(outputs[1].sourceCaptureStartMs, 1000);
  assert.equal(outputs[1].audioClock, 'main-monotonic');
  assert.equal(outputs[1].captureTimeEstimated, true);
  assert.equal(asr.sendFrame(frame(0)), false, 'duplicate frame ignored');
  assert.equal(asr.sendFrame(frame(1, { generation: 2 })), false);
  const stopping = asr.stop();
  assert.equal(asr.sendFrame(frame(1)), false, 'stop invalidates synchronously');
  socket.sentence({ begin_time: 1000, text: '停止后不得出现', sentence_end: true });
  socket.event('task-finished'); await stopping;
  assert.equal(outputs.length, 2);
  assert.equal(socket.readyState, 3);
  assert.equal(statuses.at(-1).state, 'stopped');
});

test('a late final closes a known partial after the following segment is confirmed', async () => {
  const { QuestionCollector } = await import('./questions.js');
  const collector = new QuestionCollector({ now: () => 0 });
  const received = [];
  const asr = create({ onTranscript: event => {
    received.push(event);
    collector.accept(event);
  } });
  const socket = await startReady(asr);
  try {
    socket.sentence({ begin_time: 0, text: '请你自我', sentence_end: false });
    socket.sentence({ begin_time: 1400, text: '也讲讲最近的项目。', sentence_end: true });
    assert.equal(collector.flush(), null);
    socket.sentence({ begin_time: 0, text: '请你自我介绍一下。', sentence_end: true });
    assert.equal(collector.flush(), '请你自我介绍一下。 也讲讲最近的项目。');
    socket.sentence({ begin_time: 0, text: '请你自我介绍一下。', sentence_end: true });
    socket.sentence({ begin_time: 500, text: '无对应片段的旧事件', sentence_end: true });
    socket.sentence({ begin_time: 0, text: '请先自我介绍一下。', sentence_end: true });
    assert.equal(received.length, 4);
    assert.equal(received.at(-1).segmentId, received[0].segmentId);
    assert.equal(received.at(-1).revision, 3);
    assert.equal(received.at(-1).text, '请先自我介绍一下。');
    assert.equal(collector.flush(), null);
  } finally {
    await stop(asr, socket);
  }
});

test('finishing a recording accepts its last final before task-finished and rejects subsequent audio or results',async()=>{
  const finals=[], asr=create({onTranscript:t=>finals.push(t.text)});
  const socket=await startReady(asr);
  const finishing=asr.stop({saveFinals:true});
  assert.equal(asr.sendFrame(frame()),false);
  socket.sentence({begin_time:0,text:'仍在识别',sentence_end:false});
  socket.sentence({begin_time:0,text:'收尾的最后一句',sentence_end:true});
  socket.event('task-finished');
  assert.equal(await finishing,true);
  socket.sentence({begin_time:300,text:'过期消息',sentence_end:true});
  assert.deepEqual(finals,['收尾的最后一句']);
});

test('source isolation and cancellation signal', async () => {
  const systemOutput = [], micOutput = [];
  const system = create({ onTranscript: value => systemOutput.push(value) });
  const mic = create({ onTranscript: value => micOutput.push(value) });
  const abort = new AbortController();
  const systemSocket = await startReady(system, { ...identity, signal: abort.signal });
  const micSocket = await startReady(mic, { ...identity, source: 'mic' });
  assert.notEqual(systemSocket.sent[0].header.task_id, micSocket.sent[0].header.task_id);
  assert.equal(system.sendFrame(frame(0, { source: 'mic' })), false);
  mic.sendFrame(frame(0, { source: 'mic' }));
  micSocket.sentence({ begin_time: 0, text: '本机声音', sentence_end: true });
  assert.equal(micOutput[0].source, 'mic'); assert.equal(systemOutput.length, 0);
  abort.abort();
  assert.equal(system.sendFrame(frame()), false);
  systemSocket.event('task-finished');
  await stop(mic, micSocket);
});

test('task failure and startup timeout reject without raw server content', async () => {
  const statuses = [];
  const asr = create({ onStatus: value => statuses.push(value) });
  const pending = asr.start(identity); const socket = Socket.instances.at(-1); socket.open();
  socket.event('task-failed', {}, undefined, { error_code: 'MODEL_ACCESS_DENIED', error_message: 'private-request-or-secret' });
  await assert.rejects(pending, error => error.code === 'MODEL_ACCESS_DENIED' && !error.message.includes('private'));
  assert.equal(socket.readyState, 3);
  assert.equal(JSON.stringify(statuses).includes('private-request'), false);
  const timeout = create({ connectTimeoutMs: 10 });
  await assert.rejects(timeout.start(identity), error => error.code === 'ASR_START_TIMEOUT');
  assert.equal(Socket.instances.at(-1).readyState, 3);
});

test('Fun-ASR reports safe handshake and task errors without reflecting credentials', async () => {
  const secret = 'PRIVATE_TEST_CREDENTIAL';
  for (const [failure, expected] of [[401, 'ASR_HTTP_401'], [403, 'ASR_HTTP_403'],
    ['Throttling.RateQuota', 'Throttling.RateQuota'], [secret, 'ASR_TASK_FAILED']]) {
    const statuses = [];
    const asr = create({ model: 'fun-asr-realtime', apiKey: secret, onStatus: state => statuses.push(state) });
    const pending = asr.start(identity);
    const socket = Socket.instances.at(-1);
    if (typeof failure === 'number') socket.emit('unexpected-response', {}, { statusCode: failure });
    else {
      socket.open();
      socket.event('task-failed', {}, undefined, { error_code: failure, error_message: secret });
    }
    await assert.rejects(pending, error => error.code === expected && !error.message.includes(secret));
    assert.equal(statuses.at(-1).code, expected);
    assert.equal(JSON.stringify(statuses).includes(secret), false);
    assert.equal(socket.readyState, 3);
  }
});

test('startup audio queue and closed transport have separate failure codes', async () => {
  const asr = create({ maxBufferedBytes: 6400 });
  const pending = asr.start(identity);
  asr.sendFrame(frame(0)); asr.sendFrame(frame(1));
  assert.equal(asr.sendFrame(frame(2)), false);
  await assert.rejects(pending, error => error.code === 'ASR_BUFFER_LIMIT');
  const statuses = [];
  const ready = create({ onStatus: status => statuses.push(status) });
  const socket = await startReady(ready);
  // Large renderer timestamps and a long sample timeline do not raise the transport guard.
  for (let i = 0; i < 300; i++) {
    assert.equal(ready.sendFrame(frame(i, { captureStartMs: 1000000 + i * 100 })), true);
  }
  socket.readyState = 2;
  assert.equal(ready.sendFrame(frame(300)), false);
  assert.equal(statuses.at(-1).code, 'ASR_DISCONNECTED');
});

test('brief queue growth recovers on write callbacks without losing or reordering frames', async () => {
  const statuses = [], asr = create({ onStatus: status => statuses.push(status) });
  const socket = await startReady(asr);
  const send = sequence => {
    const sample = frame(sequence);
    new DataView(sample.data).setInt16(0, sequence, true);
    return asr.sendFrame(sample);
  };
  socket.holdWrites = true;
  try {
    for (let i = 0; i < 9; i++) assert.equal(send(i), true);
    assert.equal(socket.bufferedAmount, 9 * (3200 + 8));
    assert.equal(send(9), true, 'one second of PCM is within the payload budget');
    assert.equal(send(10), true, 'one extra frame is within the brief grace period');
    await delay(45);
    socket.drain();
    await delay(230);
    assert.equal(statuses.at(-1).state, 'ready', 'successful writes disarm the pressure timer');
    assert.equal(send(11), true);
    socket.drain();
    assert.deepEqual(socket.sent.filter(Buffer.isBuffer).map(bytes => bytes.readInt16LE(0)), Array.from({ length: 12 }, (_, i) => i));
  } finally { await stop(asr, socket); }
});

test('sustained upload pressure times out even when no new frame arrives', async () => {
  const statuses = [], asr = create({ onStatus: status => statuses.push(status) });
  const socket = await startReady(asr);
  socket.holdWrites = true;
  for (let i = 0; i < 10; i++) assert.equal(asr.sendFrame(frame(i)), true);
  await delay(240);
  const state = statuses.at(-1);
  assert.equal(state.code, 'ASR_BACKPRESSURE');
  assert.equal(state.diagnostics.trigger, 'sustained');
  assert.equal(state.diagnostics.queuedPCMBytes, 32000);
  assert.ok(state.diagnostics.pressureMs >= 200);
  assert.equal(asr.sendFrame(frame(10)), false);
  socket.drain(); // A late callback cannot revive the stopped upload.
  assert.equal(socket.readyState, 3);
});

test('one stale write gets a bounded grace period even below the byte budget', async () => {
  const statuses = [], asr = create({ maxBufferAgeMs: 20, onStatus: status => statuses.push(status) });
  const socket = await startReady(asr);
  socket.holdWrites = true;
  assert.equal(asr.sendFrame(frame()), true);
  await delay(260);
  const state = statuses.at(-1);
  assert.equal(state.diagnostics.trigger, 'sustained');
  assert.ok(state.diagnostics.oldestWriteMs >= 220);
  assert.equal(state.diagnostics.queuedPCMBytes, 3200);
});

test('hard PCM and transport bounds abort immediately within the grace period', async () => {
  const statuses = [], asr = create({ onStatus: status => statuses.push(status) });
  const socket = await startReady(asr);
  socket.holdWrites = true;
  for (let i = 0; i < 12; i++) assert.equal(asr.sendFrame(frame(i)), true);
  assert.equal(asr.sendFrame(frame(12)), false);
  const state = statuses.at(-1);
  assert.equal(state.code, 'ASR_BACKPRESSURE');
  assert.equal(state.diagnostics.trigger, 'hard-pcm');
  assert.equal(state.diagnostics.queuedPCMBytes, 38400);
  assert.equal(socket.sent.filter(Buffer.isBuffer).length, 12);

  const next = await startReady(asr);
  next.bufferedAmount = state.diagnostics.hardWireBytes;
  assert.equal(asr.sendFrame(frame()), false);
  assert.equal(statuses.at(-1).diagnostics.trigger, 'hard-transport');
});

test('sequence gaps and malformed frames stop connection; pending stop rejects start', async () => {
  const statuses = [];
  const asr = create({ onStatus: status => statuses.push(status) });
  await startReady(asr);
  assert.equal(asr.sendFrame(frame(1)), false);
  assert.equal(statuses.at(-1).code, 'ASR_INVALID_FRAME');
  const cancelled = create();
  const pending = cancelled.start(identity);
  await cancelled.stop();
  await assert.rejects(pending, error => error.code === 'ASR_CANCELLED');
});
