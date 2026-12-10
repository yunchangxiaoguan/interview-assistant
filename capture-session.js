// Called on the ASR branch, while the recorder keeps the original frame.
export function enhanceQuietSystemFrame(frame) {
  if (frame.source !== 'system' || frame.format !== 'pcm_s16le') return frame;
  const samples = new Int16Array(frame.data);
  if (!samples.length) return frame;
  let energy = 0, peak = 0;
  for (const sample of samples) {
    energy += sample * sample;
    peak = Math.max(peak, Math.abs(sample));
  }
  const rms = Math.sqrt(energy / samples.length) / 32768;
  if (rms <= 0.004 || rms >= 0.04) return frame;
  // Ease in above the noise floor. Cap at 3x, 4% RMS and 90% peak.
  const gain = Math.min(3, 1 + (rms - 0.004) / 0.004, 0.04 / rms, 0.9 * 32768 / peak);
  if (gain <= 1) return frame;
  const boosted = samples.map(sample => Math.round(sample * gain));
  return { ...frame, data: boosted.buffer };
}

export class PCM16Encoder {
  constructor(inputRate, emit, frameSamples = 1600) {
    if (!Number.isFinite(inputRate) || inputRate < 16000) throw new Error('Unsupported input sample rate');
    this.ratio = 16000 / inputRate;
    this.emit = emit;
    this.frameSamples = frameSamples;
    this.buffer = new ArrayBuffer(frameSamples * 2);
    this.view = new DataView(this.buffer);
    this.length = 0;
    this.weight = 0;
    this.sum = 0;
    this.energy = 0;
  }
  push(channels) {
    if (!channels.length || !channels[0].length) return;
    for (let i = 0; i < channels[0].length; i++) {
      let value = 0;
      for (const channel of channels) value += Number.isFinite(channel[i]) ? channel[i] : 0;
      value /= channels.length;
      // Native AudioContext normally resamples to 16k. Area averaging is a
      // bounded fallback, not a studio-quality anti-aliasing filter.
      let remaining = this.ratio;
      while (remaining > 1e-10) {
        const take = Math.min(1 - this.weight, remaining);
        this.sum += value * take;
        this.weight += take;
        remaining -= take;
        if (this.weight >= 1 - 1e-10) {
          this._sample(this.sum / this.weight);
          this.weight = 0;
          this.sum = 0;
        }
      }
    }
  }
  _sample(value) {
    value = Math.max(-1, Math.min(1, value));
    this.view.setInt16(this.length * 2, Math.round(value < 0 ? value * 32768 : value * 32767), true);
    this.energy += value * value;
    if (++this.length === this.frameSamples) this._emit();
  }
  _emit() {
    if (!this.length) return;
    const data = this.buffer.slice(0, this.length * 2);
    this.emit({ data, validSamples: this.length, level: Math.sqrt(this.energy / this.length) });
    this.length = 0;
    this.energy = 0;
  }
  flush() {
    // Incomplete output-sample intervals are omitted; no stale or padded tail.
    this._emit();
    this.weight = 0;
    this.sum = 0;
  }
}

export const CAPTURE_WORKLET = `${PCM16Encoder.toString()}
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.stopped = false;
    this.encoder = new PCM16Encoder(sampleRate, frame => this.port.postMessage(frame, [frame.data]));
    this.port.onmessage = event => {
      if (event.data === 'flush') this.encoder.flush();
      if (event.data === 'finish') { this.stopped = true; this.encoder.flush(); this.port.postMessage('finished'); }
      if (event.data === 'stop') this.stopped = true;
    };
  }
  process(inputs) {
    if (this.stopped) return false;
    if (inputs[0]?.length) this.encoder.push(inputs[0]);
    return true;
  }
}
registerProcessor('interview-audio-pcm', CaptureProcessor);`;

export class CaptureSession {
  constructor({ onStatus = () => {}, onFrame = () => {}, beforeCapture } = {}) {
    this.beforeCapture = beforeCapture;
    this.onStatus = onStatus;
    this.onFrame = onFrame;
    this.state = 'idle';
    this.sessionId = null;
    this.generation = 0;
    this.sources = {};
    this.resources = [];
    this._epoch = 0;
    this._pending = false;
    this._cleanup = Promise.resolve();
    this._abort = null;
  }
  get signal() { return this._abort?.signal; }
  _status(message = '') {
    this.onStatus({ state: this.state, sessionId: this.sessionId, generation: this.generation,
      sources: structuredClone(this.sources), message });
  }
  async start({ system = true, mic = false, keepAvailable = false, rawMic = false } = {}) {
    if (this._pending || !['idle', 'ended', 'error'].includes(this.state)) throw new Error('请先结束当前采集');
    if (!system && !mic) throw new Error('请至少选择一种声音来源');
    this.options = { system: !!system, mic: !!mic };
    this.allowPartial = keepAvailable && system && mic;
    this.processMic = !rawMic;
    this.sessionId = crypto.randomUUID();
    this.generation = 0;
    return this._startGeneration();
  }
  async _startGeneration() {
    this._pending = true;
    const epoch = ++this._epoch;
    const generation = ++this.generation;
    this._abort = new AbortController();
    this.sources = {};
    this.state = 'preparing';
    this._status(this.beforeCapture ? '正在连接语音识别，尚未采集' : '正在申请音频设备');
    try {
      await this._cleanup;
      if (epoch !== this._epoch) return;
      if (this.beforeCapture) {
        await this.beforeCapture({ sessionId: this.sessionId, generation, sources: Object.keys(this.options).filter(k => this.options[k]) });
        if (epoch !== this._epoch) return;
      }
      this._deviceListener = () => {
        if (epoch === this._epoch) this._status('系统音频设备发生变化，请核对声音来源及电平，必要时暂停再继续');
      };
      navigator.mediaDevices.addEventListener?.('devicechange', this._deviceListener);
      let deviceError;
      for (const source of ['system', 'mic']) {
        if (!this.options[source]) continue;
        if (epoch !== this._epoch) return;
        try { await this._open(source, epoch, generation); }
        catch(error){
          if (!this.allowPartial || epoch !== this._epoch) throw error;
          deviceError=error;
          await this._loseSource(source);
        }
      }
      if (epoch !== this._epoch) return;
      if (deviceError && !this.resources.length) throw deviceError;
      this.state = 'capturing';
      this._status('音频设备已启动；请查看各来源首帧状态');
    } catch (error) {
      if (epoch !== this._epoch) return;
      ++this._epoch;
      this._abort.abort();
      this.state = 'error';
      await this._release();
      this._status(error.name === 'NotAllowedError' ? '未获音频采集权限，请检查系统与应用权限' : `音频采集失败：${error.message}`);
      throw error;
    } finally {
      this._pending = false;
    }
  }
  async _open(source, epoch, generation) {
    this.sources[source] = { state: 'requesting', firstFrame: false, level: 0 };
    this._status();
    const stream = source === 'system'
      ? await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
      : await navigator.mediaDevices.getUserMedia({ video: false, audio: {
          sampleRate: 16000, channelCount: 1, echoCancellation: this.processMic,
          noiseSuppression: this.processMic, autoGainControl: this.processMic
        } });
    if (epoch !== this._epoch) { stream.getTracks().forEach(track => track.stop()); return; }
    const resource = { source, stream, listeners: [] };
    this.resources.push(resource);
    // getDisplayMedia requires a video track. It is never displayed or read.
    stream.getVideoTracks().forEach(track => track.stop());
    const tracks = stream.getAudioTracks();
    if (!tracks.length || tracks.every(track => track.readyState === 'ended')) throw new Error('未取得音频轨道，请确认系统回环可用');
    for (const track of tracks) {
      const ended = () => {
        if (epoch !== this._epoch) return;
        if (this.allowPartial && this.resources.some(r => r.source !== source)) {
          this._loseSource(source);
          return;
        }
        ++this._epoch;
        this._abort.abort();
        this.state = 'error';
        this.sources[source] = { state: 'device-lost', firstFrame: false, level: 0 };
        this._release();
        this._status('音频设备已断开或共享已停止，请检查设备与权限。');
      };
      track.addEventListener('ended', ended);
      resource.listeners.push([track, ended]);
    }
    const context = resource.context = new AudioContext({ sampleRate: 16000 });
    const url = URL.createObjectURL(new Blob([CAPTURE_WORKLET], { type: 'text/javascript' }));
    try { await context.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
    if (epoch !== this._epoch) return;
    resource.input = context.createMediaStreamSource(new MediaStream(tracks));
    resource.node = new AudioWorkletNode(context, 'interview-audio-pcm', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    resource.silent = context.createGain();
    resource.silent.gain.value = 0;
    let sequence = 0;
    let samples = 0;
    let firstStartMs;
    resource.node.port.onmessage = ({ data: frame }) => {
      if (frame === 'finished') { resource.finished?.(); return; }
      if (epoch !== this._epoch || !['preparing', 'capturing'].includes(this.state)) return;
      if (!(frame.data instanceof ArrayBuffer) || !Number.isInteger(frame.validSamples)
        || frame.validSamples < 1 || frame.validSamples > 1600 || frame.data.byteLength !== frame.validSamples * 2) return;
      // Capture clock estimated from first delivery; not an external t0 or a
      // measured hardware timestamp. Real latency tests need their own anchor.
      firstStartMs ??= performance.now() - frame.validSamples / 16;
      this.sources[source] = { state: 'ready', firstFrame: true, level: frame.level, inputSampleRate: context.sampleRate };
      this.onFrame({ sessionId: this.sessionId, generation, source, sequence: sequence++,
        captureStartMs: firstStartMs + samples / 16, captureTimeEstimated: true, captureClock: 'renderer-monotonic', sampleRate: 16000, channels: 1,
        format: 'pcm_s16le', validSamples: frame.validSamples, data: frame.data });
      samples += frame.validSamples;
      if (epoch === this._epoch) this._status('正在采集音频；识别状态单独显示');
    };
    resource.input.connect(resource.node);
    resource.node.connect(resource.silent);
    resource.silent.connect(context.destination);
    this.sources[source].state = 'waiting-first-frame';
    await context.resume();
  }
  async pause() {
    if (!['preparing', 'capturing'].includes(this.state)) return;
    ++this._epoch; // Immediately reject queued frames, before any async cleanup.
    this._abort?.abort();
    this.state = 'paused';
    this._clearLevels();
    this._status('已暂停；当前请求已失效');
    await this._release();
  }
  async flushTail() {
    await Promise.all(this.resources.filter(r=>r.node).map(resource=>new Promise(resolve=>{
      const timer=setTimeout(resolve,400);
      resource.finished=()=>{clearTimeout(timer);resolve();};
      resource.node.port.postMessage('finish');
    })));
  }
  async resume() {
    if (this.state !== 'paused') throw new Error('仅暂停状态可以继续');
    if (this._pending) throw new Error('设备请求仍在结束，请稍后重试');
    return this._startGeneration();
  }
  async end() {
    ++this._epoch;
    this._abort?.abort();
    this.state = 'ended';
    this._clearLevels();
    this._status('采集已结束；当前请求已失效');
    await this._release();
  }
  _clearLevels() {
    for (const status of Object.values(this.sources)) { status.level = 0; status.state = 'stopped'; }
  }
  _release() {
    if (this._deviceListener) {
      navigator.mediaDevices.removeEventListener?.('devicechange', this._deviceListener);
      this._deviceListener = null;
    }
    return this._closeResources(this.resources.splice(0));
  }
  _loseSource(source) {
    const missing=this.resources.filter(r=>r.source===source);
    this.resources=this.resources.filter(r=>r.source!==source);
    this.sources[source]={state:'device-lost',firstFrame:false,level:0};
    this._status((source==='system'?'系统声音':'麦克风')+'不可用，请检查设备与权限。');
    return this._closeResources(missing);
  }
  _closeResources(resources) {
    const closing = resources.map(resource => {
      for (const [track, callback] of resource.listeners) track.removeEventListener('ended', callback);
      resource.stream.getTracks().forEach(track => track.stop());
      if (resource.node) {
        resource.node.port.onmessage = null;
        resource.node.port.postMessage('stop');
        resource.node.port.close();
      }
      for (const node of [resource.input, resource.node, resource.silent]) node?.disconnect();
      // Pause/end discard the local tail: no callback/upload after invalidation.
      return resource.context?.close().catch(() => {});
    });
    this._cleanup = Promise.all([this._cleanup, ...closing]);
    return this._cleanup;
  }
}
