'use strict';
const {networkCode,httpCode,messages:serviceHints}=require('./service-errors.cjs');
const { randomUUID } = require('node:crypto');
const MAX_FRAME_SAMPLES = 1600; // 100 ms at 16 kHz
const MAX_FRAME_BYTES = MAX_FRAME_SAMPLES * 2;
const UPLOAD_GRACE_MS = 200; // At most two more typical frames while the socket drains.
const WIRE_ALLOWANCE_PER_FRAME = 16; // Client WebSocket framing, including masking.

const PARAFORMER_MODEL = 'paraformer-realtime-v2';
const DEFAULT_ASR_MODEL = 'fun-asr-realtime-2026-02-28';
const FUN_ASR_MODEL = 'fun-asr-realtime';
const QWEN_STREAMING_MODEL = 'qwen-audio-3.1-asr-flash-streaming';
// Public technical terms only. Qwen accepts inline hints on the existing ASR
// connection. Fun-ASR realtime and Paraformer require a provisioned vocabulary_id.
const publicVocabulary = Object.freeze({'Agent Harness': 3, 'Harness': 2, 'LangGraph': 3, 'HNSW': 3});
const formats = Object.freeze(['pcm', 'opus']);
const ASR_MODELS = Object.freeze([
  Object.freeze({ id: DEFAULT_ASR_MODEL, label: 'Fun-ASR 实时（推荐 · 支持多地口音 · 2026-02-28）', preferredFormat:'pcm', formats }),
  Object.freeze({ id: QWEN_STREAMING_MODEL, label: '千问 Audio 3.1 实时（技术词优先）', formats:Object.freeze(['pcm']) }),
  Object.freeze({ id: PARAFORMER_MODEL, label: 'Paraformer 实时 v2', formats }),
  Object.freeze({ id: FUN_ASR_MODEL, label: 'Fun-ASR 实时（中英文）', formats })
]);

function getASRModel(value) {
  const model = ASR_MODELS.find(entry => entry.id === value);
  if (!model) throw new Error('不支持的实时语音识别模型');
  return model;
}
function validateASRModel(value) { return getASRModel(value).id; }

// Official WebSocket protocols:
// https://help.aliyun.com/zh/model-studio/fun-asr-realtime-websocket-api
// https://help.aliyun.com/zh/model-studio/fun-asr-client-events
// https://help.aliyun.com/zh/model-studio/fun-asr-server-events
// https://help.aliyun.com/zh/model-studio/websocket-for-paraformer-real-time-service
// https://help.aliyun.com/zh/model-studio/paraformer-client-events
// https://help.aliyun.com/zh/model-studio/paraformer-server-events
// The current documentation specifies Beijing workspace domains, not a guessed
// international/default hostname. Never follow redirects with credentials.
function resolveASRURL(baseURL) {
  let parsed;
  try { parsed = new URL(baseURL); } catch { throw new Error('请配置已核实的百炼北京业务空间地址'); }
  if (!['https:', 'wss:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.port
    || !/^ws-[a-z0-9]+\.cn-beijing\.maas\.aliyuncs\.com$/.test(parsed.hostname)) {
    throw new Error('ASR仅接受已核实的百炼北京业务空间官方域名');
  }
  return `wss://${parsed.hostname}/api-ws/v1/inference`;
}

// https://help.aliyun.com/zh/model-studio/non-realtime-speech-recognition-user-guide
async function recognizeDialectSentence({apiKey, url, pcm, fetchFn, signal}) {
  if (!apiKey?.trim()) throw new Error('请先在服务设置中配置百炼语音密钥');
  if (!(pcm instanceof Uint8Array) || !pcm.length || pcm.length % 2 || pcm.length > 90 * 32000)
    throw new Error('没有可重听的完整句子音频（每句最多 90 秒）');
  const host = new URL(resolveASRURL(url)).hostname;
  const {wav} = require('./review.cjs');
  const audio = Buffer.concat([...wav([{sample:0, pcm}], pcm.length / 2)]);
  const timeout = AbortSignal.timeout(30000);
  let result;
  try {
    const response = await fetchFn(`https://${host}/api/v1/services/aigc/multimodal-generation/generation`, {
      method:'POST', redirect:'error', credentials:'omit', signal:AbortSignal.any([signal, timeout]),
      headers:{Authorization:'Bearer '+apiKey.trim(), 'Content-Type':'application/json', 'X-DashScope-SSE':'disable'},
      body:JSON.stringify({model:'qwen-audio-3.1-asr-flash',
        input:{messages:[{role:'user',content:[{type:'input_audio',input_audio:{data:'data:audio/wav;base64,'+audio.toString('base64')}}]}]},
        parameters:{format:'wav',sample_rate:'16000',keep_dialect:true}})
    });
    if (!response.ok) {
      const hint = {401:'请核对百炼密钥',403:'请核对业务空间及模型权限',404:'请核对模型是否已开通',429:'请求限流，请稍后再试'}[response.status];
      throw Object.assign(new Error('口音重听失败，'+(hint || '百炼返回 HTTP '+response.status)), {provider:true});
    }
    result = await response.json();
  } catch (error) {
    if (error.provider) throw error;
    throw new Error(signal.aborted?'本段口音重听已取消':timeout.aborted?'口音重听超时，可重试':'口音重听未取得结果，请检查网络后重试');
  }
  const text = result?.output?.text;
  if (typeof text !== 'string' || !text.trim() || text.length > 8000) throw new Error('百炼未返回可用的本句转写');
  return text.trim();
}

function createASR({ apiKey = process.env.DASHSCOPE_API_KEY,
  url = process.env.DASHSCOPE_BASE_URL, model = DEFAULT_ASR_MODEL,
  format = 'pcm',
  vocabularyId,
  onTranscript = () => {}, onStatus = () => {}, WebSocketImpl, agent,
  connectTimeoutMs = 10000, maxBufferAgeMs = 1000, maxBufferedBytes = 32000,
  idleTimeoutMs = 30000 } = {}) {
  if (typeof apiKey !== 'string' || !apiKey.trim()) throw new Error('未配置百炼API密钥');
  if (!getASRModel(model).formats.includes(format)) throw new Error('语音传输格式无效');
  if (vocabularyId === undefined) {
    const modelKey = model.toUpperCase().replace(/[^A-Z0-9]/g, '_');
    vocabularyId = process.env['DASHSCOPE_ASR_VOCABULARY_ID_' + modelKey] ??
      (model === PARAFORMER_MODEL ? process.env.DASHSCOPE_ASR_VOCABULARY_ID : '') ?? '';
  }
  if (typeof vocabularyId !== 'string' || (vocabularyId.trim() && !/^[a-z0-9_-]{1,256}$/i.test(vocabularyId.trim()))) {
    throw new Error('百炼语音热词列表 ID 格式无效');
  }
  const hotwords = vocabularyId.trim();
  const hardPCMBytes = maxBufferedBytes + Math.min(maxBufferedBytes, 2 * MAX_FRAME_BYTES);
  // Also cap the actual sender queue. The extra bytes cover framing, not additional audio.
  const hardWireBytes = hardPCMBytes + Math.ceil(hardPCMBytes / MAX_FRAME_BYTES) * WIRE_ALLOWANCE_PER_FRAME;
  const endpoint = resolveASRURL(url);
  const WS = WebSocketImpl || require('ws');
  let active = null;
  const status = (task, state, code, message, diagnostics) => onStatus({
    sessionId: task.sessionId, generation: task.generation, source: task.source,
    state, code, message, model, format, ...(diagnostics && { diagnostics })
  });
  const clearTimers = task => {
    clearTimeout(task.startTimer); clearTimeout(task.uploadTimer); clearInterval(task.idleTimer); clearInterval(task.pingTimer);
    task.writes.clear();
    if (task.signal && task.abortListener) task.signal.removeEventListener('abort', task.abortListener);
  };
  function terminate(task) {
    try { task.ws?.terminate(); } catch { /* closed already */ }
  }
  function fail(task, code, message, diagnostics) {
    if (active !== task) return;
    active = null; task.accepting = false; task.queue.length = 0; task.queueBytes = 0;
    clearTimers(task);
    const error = new Error(message); error.code = code;
    task.reject(error);
    terminate(task);
    status(task, 'error', code, message, diagnostics);
  }
  function sendJSON(task, value) {
    try { task.ws.send(JSON.stringify(value)); return true; }
    catch { fail(task, 'ASR_SEND_FAILED', '识别连接发送失败，请重新开始'); return false; }
  }
  function failBackpressure(task, trigger, now, frameBytes = 0) {
    const first = task.writes.values().next().value;
    fail(task, 'ASR_BACKPRESSURE', '识别上传积压，已停止本次连接，避免延迟旧问题', {
      trigger, bufferedBytes: task.ws.bufferedAmount, queuedPCMBytes: task.queuedPCMBytes, frameBytes,
      maxBufferedBytes, hardPCMBytes, hardWireBytes, frameSequence: task.sequence,
      oldestWriteMs: first ? Math.round(now - first.at) : null,
      pressureMs: task.pressureSince === null ? null : Math.round(now - task.pressureSince),
      arrivalGapMs: task.arrivalGapMs, captureLagDeltaMs: task.captureLagDeltaMs
    });
  }
  function checkUpload(task, now = performance.now()) {
    if (active !== task || !task.accepting) return false;
    const first = task.writes.values().next().value;
    const ageLimitAt = first ? first.at + maxBufferAgeMs : null;
    let deadline = ageLimitAt;
    if (first && (task.queuedPCMBytes >= maxBufferedBytes || now >= ageLimitAt)) {
      task.pressureSince ??= Math.min(now, ageLimitAt);
      deadline = task.pressureSince + UPLOAD_GRACE_MS;
      if (now >= deadline) { failBackpressure(task, 'sustained', now); return false; }
    } else {
      task.pressureSince = null;
    }
    if (task.uploadDeadline !== deadline) {
      clearTimeout(task.uploadTimer);
      task.uploadDeadline = deadline;
      if (deadline !== null) {
        task.uploadTimer = setTimeout(() => {
          task.uploadDeadline = null;
          checkUpload(task);
        }, Math.max(1, Math.ceil(deadline - now)));
        task.uploadTimer.unref?.();
      }
    }
    return true;
  }
  function sendAudio(task, bytes, pcmBytes) {
    if (active !== task || !task.accepting || !task.ready) return false;
    if (task.ws.readyState !== 1) {
      fail(task, 'ASR_DISCONNECTED', '识别连接已断开，请重新开始'); return false;
    }
    const now = performance.now();
    if (!checkUpload(task, now)) return false;
    if (task.queuedPCMBytes + pcmBytes > hardPCMBytes) { failBackpressure(task, 'hard-pcm', now, pcmBytes); return false; }
    if (task.ws.bufferedAmount + bytes.length + WIRE_ALLOWANCE_PER_FRAME > hardWireBytes) {
      failBackpressure(task, 'hard-transport', now, bytes.length); return false;
    }
    const write = { at: now, bytes: pcmBytes };
    task.writes.add(write); task.queuedPCMBytes += write.bytes;
    try {
      task.ws.send(bytes, { binary: true }, error => {
        if (active !== task || !task.writes.delete(write)) return;
        task.queuedPCMBytes -= write.bytes;
        if (error) fail(task, 'ASR_SEND_FAILED', '识别音频上传失败，请重新开始');
        else checkUpload(task);
      });
      return checkUpload(task);
    } catch { fail(task, 'ASR_SEND_FAILED', '识别音频上传失败，请重新开始'); return false; }
  }
  function transcript(task, event) {
    const sentence = event.payload?.output?.sentence;
    if (!sentence || sentence.heartbeat || typeof sentence.text !== 'string' || !sentence.text.trim()) return;
    const begin = sentence.begin_time;
    if (!Number.isFinite(begin) || begin < 0 || sentence.text.length > 32768) return;
    const final = sentence.sentence_end === true;
    // Fun-ASR can refine begin_time while retaining the same sentence_id.
    const id = sentence.sentence_id;
    const key = model !== PARAFORMER_MODEL && Number.isSafeInteger(id) && id > 0 ? `s${id}` : begin;
    const previous = task.segments.get(key);
    // Older known fragments can still finish or be revised after a following fragment.
    if (begin < task.latestFinalBegin && !(final && previous)) return;
    if (previous?.final && !final) return;
    if (previous?.text === sentence.text && previous.final === final) return;
    const revision = (previous?.revision || 0) + 1;
    task.segments.set(key, { text: sentence.text, final, revision });
    if (final) task.latestFinalBegin = Math.max(task.latestFinalBegin, begin);
    if (task.segments.size > 128) task.segments.delete(task.segments.keys().next().value);
    const wordEnd = sentence.words?.at(-1)?.end_time;
    const end = Number.isFinite(sentence.end_time) ? sentence.end_time : Number.isFinite(wordEnd) ? wordEnd : null;
    onTranscript({ sessionId: task.sessionId, generation: task.generation, source: task.source,
      segmentId: `${task.taskId}:${key}`, revision, text: sentence.text, isFinal: final,
      providerStartMs: begin, providerEndMs: end,
      audioStartMs: task.audioOrigin === null ? null : task.audioOrigin + begin,
      audioEndMs: task.audioOrigin === null || end === null ? null : task.audioOrigin + end,
      captureTimeEstimated: task.captureTimeEstimated, audioClock: 'main-monotonic',
      sourceCaptureStartMs: task.sourceCaptureStartMs, receivedAtMs: performance.now() });
  }
  function start({ sessionId, generation, source, signal } = {}) {
    if (active) return Promise.reject(new Error('该声音来源的识别连接已经启动'));
    if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 128
      || !Number.isInteger(generation) || generation < 1 || !['system', 'mic'].includes(source)) {
      return Promise.reject(new Error('识别会话标识或声音来源无效'));
    }
    if (signal?.aborted) return Promise.reject(Object.assign(new Error('识别已取消'), { code: 'ASR_CANCELLED' }));
    const task = active = { sessionId, generation, source, signal, taskId: randomUUID(), accepting: true,
      ready: false, queue: [], queueBytes: 0, sequence: -1, audioOrigin: null, captureTimeEstimated: true,
      segments: new Map(), latestFinalBegin: -1, lastFrameAt: performance.now(),
      writes: new Set(), queuedPCMBytes: 0, uploadDeadline: null, pressureSince: null };
    const ready = new Promise((resolve, reject) => { task.resolve = resolve; task.reject = reject; });
    task.startTimer = setTimeout(() => fail(task, 'ASR_START_TIMEOUT', '识别服务启动超时，请检查网络、地域及模型权限'), connectTimeoutMs);
    task.abortListener = () => { stop(); };
    signal?.addEventListener('abort', task.abortListener, { once: true });
    status(task, 'connecting', 'ASR_CONNECTING', '正在连接百炼语音识别');
    try {
      task.ws = new WS(endpoint, { agent, headers: { Authorization: `Bearer ${apiKey.trim()}` },
        // PCM is already capped at 32 KB/s. Avoid queuing audio behind optional WebSocket compression.
        handshakeTimeout: connectTimeoutMs, followRedirects: false, perMessageDeflate: false, maxPayload: 1024 * 1024 });
    } catch { fail(task, 'ASR_CONNECT_FAILED', '无法创建识别连接'); return ready; }
    task.ws.on('open', () => {
      if (active !== task || !task.accepting) { terminate(task); return; }
      sendJSON(task, { header: { action: 'run-task', task_id: task.taskId, streaming: 'duplex' }, payload: {
        task_group: 'audio', task: 'asr', function: 'recognition', model,
        // https://help.aliyun.com/zh/model-studio/vocabulary-http-api
        parameters: { format, sample_rate: 16000, heartbeat: true, max_sentence_silence: 800,
          ...(model === PARAFORMER_MODEL && { semantic_punctuation_enabled: false }),
          ...(model === QWEN_STREAMING_MODEL && { vocabulary: publicVocabulary }),
          ...(hotwords && { vocabulary_id: hotwords }) }, input: {}
      } });
    });
    task.ws.on('message', (raw, isBinary) => {
      if (isBinary) return;
      let event;
      try { event = JSON.parse(raw.toString()); } catch { fail(task, 'ASR_BAD_EVENT', '识别服务返回无效事件'); return; }
      if (event?.header?.task_id !== task.taskId) return;
      const type = event.header.event;
      if (type === 'task-finished' && task.finishing) { task.finishClose?.(); return; }
      if (task.finishing && task.saveFinals && type === 'result-generated' && event.payload?.output?.sentence?.sentence_end === true) {
        transcript(task,event);
        return;
      }
      if (active !== task || !task.accepting) return;
      if (type === 'task-failed') {
        // Only report known codes. Both remote fields may echo request content.
        const code = event.header.error_code;
        const message = SERVICE_ERRORS.get(code);
        fail(task, message ? code : 'ASR_TASK_FAILED', (message || '识别任务失败，请检查模型开通、余额、地域与网络') +
          (hotwords ? '，并核对热词列表是否属于当前业务空间和识别模型' : ''));
      } else if (type === 'task-started' && !task.ready) {
        clearTimeout(task.startTimer);
        if (task.queue.length && performance.now() - task.queue[0].at > maxBufferAgeMs) {
          fail(task, 'ASR_STALE_BUFFER', '识别连接等待过久，已丢弃积压音频，请重新开始'); return;
        }
        task.ready = true;
        for (const frame of task.queue) if (!sendAudio(task, frame.bytes, frame.pcmBytes)) return;
        task.queue.length = 0; task.queueBytes = 0;
        task.lastFrameAt = performance.now();
        task.idleTimer = setInterval(() => {
          if (performance.now() - task.lastFrameAt > idleTimeoutMs) fail(task, 'ASR_AUDIO_IDLE', '长时间未收到采集音频，识别连接已停止');
        }, Math.min(5000, idleTimeoutMs));
        task.idleTimer.unref?.();
        task.alive = true;
        task.ws.on('pong', () => { task.alive = true; });
        task.pingTimer = setInterval(() => {
          if (!task.alive) { fail(task, 'ASR_NETWORK_TIMEOUT', '识别连接无响应，请重新开始'); return; }
          task.alive = false;
          try { task.ws.ping(); } catch { fail(task, 'ASR_NETWORK_TIMEOUT', '识别连接无响应，请重新开始'); }
        }, 15000);
        task.pingTimer.unref?.();
        status(task, 'ready', 'ASR_READY', '语音识别连接已就绪');
        task.resolve({ sessionId, generation, source, model });
      } else if (type === 'result-generated' && task.ready) transcript(task, event);
      else if (type === 'task-finished') fail(task, 'ASR_UNEXPECTED_END', '识别任务已结束，请重新开始');
    });
    task.ws.on('unexpected-response', (_request, response) => {
      const code = response.statusCode;
      response.resume?.();
      if (Number.isInteger(code)&&code>=400&&code<600) {
        fail(task, 'ASR_HTTP_'+code, '识别服务返回 HTTP '+code+'。'+serviceHints[httpCode(code)]);
      } else {
        fail(task, 'ASR_CONNECTION_ERROR', '识别连接未建立，请检查北京业务空间地址及服务状态');
      }
    });
    task.ws.on('error', error => {
      const issue=networkCode(error);
      fail(task,issue?'ASR_'+issue:'ASR_CONNECTION_ERROR',issue?serviceHints[issue]:'识别连接失败，请检查业务空间地址和网络状态');
    });
    task.ws.on('close', () => {
      task.finishClose?.(false);
      fail(task, 'ASR_DISCONNECTED', '识别连接已断开，请重新开始');
    });
    return ready;
  }
  function sendFrame(frame) {
    const task = active;
    if (!task || !task.accepting || frame?.sessionId !== task.sessionId || frame.generation !== task.generation || frame.source !== task.source) return false;
    if (!Number.isInteger(frame.sequence) || frame.sequence < 0 || frame.sequence <= task.sequence) return false;
    if (frame.sequence !== task.sequence + 1 || frame.sampleRate !== 16000 || frame.channels !== 1
      || frame.format !== (format==='opus'?'ogg_opus':'pcm_s16le') || !Number.isInteger(frame.validSamples) || frame.validSamples < 1 || frame.validSamples > MAX_FRAME_SAMPLES) {
      fail(task, 'ASR_INVALID_FRAME', '音频格式或帧序号不连续，请重新开始'); return false;
    }
    let bytes;
    if (frame.data instanceof ArrayBuffer) bytes = Buffer.from(frame.data);
    else if (ArrayBuffer.isView(frame.data)) bytes = Buffer.from(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength);
    else { fail(task, 'ASR_INVALID_FRAME', '音频数据格式无效'); return false; }
    const pcmBytes=frame.validSamples*2;
    if (format==='opus' ? (bytes.length<28||bytes.length>8192||bytes.toString('ascii',0,4)!=='OggS') : bytes.length!==pcmBytes) {
      fail(task, 'ASR_INVALID_FRAME', '音频格式或有效长度不一致'); return false;
    }
    const arrivedAt = performance.now();
    if (task.sequence === -1) {
      // Renderer performance.now() has a different origin. Anchor to this
      // process's receipt time instead of silently subtracting different clocks.
      task.sourceCaptureStartMs = Number.isFinite(frame.captureStartMs) ? frame.captureStartMs : null;
      task.firstFrameAt = arrivedAt;
      task.audioOrigin = arrivedAt - frame.validSamples / 16;
      task.captureTimeEstimated = true;
    }
    task.arrivalGapMs = task.sequence === -1 ? null : Math.round(arrivedAt - task.lastFrameAt);
    // Compare elapsed time within each clock. Neither estimate controls the upload limit.
    task.captureLagDeltaMs = task.sourceCaptureStartMs !== null && Number.isFinite(frame.captureStartMs)
      ? Math.round((arrivedAt - task.firstFrameAt) - (frame.captureStartMs - task.sourceCaptureStartMs)) : null;
    task.sequence = frame.sequence; task.lastFrameAt = arrivedAt;
    if (task.ready) return sendAudio(task, bytes, pcmBytes);
    if (task.queueBytes + pcmBytes > maxBufferedBytes
      || (task.queue.length && performance.now() - task.queue[0].at > maxBufferAgeMs)) {
      fail(task, 'ASR_BUFFER_LIMIT', '识别连接未就绪，音频缓冲已达上限，请重新开始'); return false;
    }
    task.queue.push({ bytes: Buffer.from(bytes), pcmBytes, at: performance.now() }); task.queueBytes += pcmBytes;
    return true;
  }
  function stop({saveFinals = false} = {}) {
    const task = active;
    if (!task) return Promise.resolve();
    active = null; task.accepting = false; task.queue.length = 0; task.queueBytes = 0;
    clearTimers(task);
    task.reject(Object.assign(new Error('识别已取消'), { code: 'ASR_CANCELLED' }));
    status(task, 'stopped', 'ASR_STOPPED', saveFinals ? '正在保存最后一段转写' : '识别已停止');
    if (!task.ready || task.ws?.readyState !== 1) { terminate(task); return Promise.resolve(); }
    task.finishing = true; task.saveFinals = saveFinals;
    return new Promise(resolve => {
      const timer = setTimeout(() => task.finishClose(false), saveFinals ? 3500 : 1500);
      task.finishClose = (finalized = true) => {
        if (!task.finishing) return;
        task.finishing = false; clearTimeout(timer);
        terminate(task); resolve(finalized);
      };
      try { task.ws.send(JSON.stringify({ header: { action: 'finish-task', task_id: task.taskId, streaming: 'duplex' }, payload: { input: {} } })); }
      catch { task.finishClose(false); }
    });
  }
  return { start, sendFrame, stop };
}

// https://help.aliyun.com/zh/model-studio/error-code/
const SERVICE_ERRORS = new Map([
  ['CLIENT_ERROR', '识别请求失败，请检查音频发送状态及连接'],
  ['MODEL_ACCESS_DENIED', '请检查当前业务空间的模型访问权限'],
  ['AccessDenied', '请检查当前业务空间的模型访问权限'],
  ['InvalidApiKey', '请检查北京业务空间和 API 密钥'],
  ['ModelNotFound', '请检查当前业务空间是否提供所选识别模型'],
  ['InvalidParameter', '请检查识别模型和音频参数'],
  ['Arrearage', '请检查百炼账户余额'],
  ['Throttling.RateQuota', '识别请求已限流，请稍后重试'],
  ['Throttling.AllocationQuota', '请检查百炼服务额度'],
  ['InternalError', '百炼服务处理失败，请稍后重试'],
  ['ServiceUnavailable', '百炼服务暂不可用，请稍后重试']
]);

module.exports = { DEFAULT_ASR_MODEL, ASR_MODELS, validateASRModel, createASR, resolveASRURL, recognizeDialectSentence };
