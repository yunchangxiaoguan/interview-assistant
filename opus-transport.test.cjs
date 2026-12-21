'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');

function pcm(sequence) {
  return { sequence, format: 'pcm_s16le', sampleRate: 16000, channels: 1, validSamples: 1600,
    source: 'mic', generation: 1, captureStartMs: sequence * 100, data: new ArrayBuffer(3200) };
}

// Independent, table-based checksum plus Ogg lacing parser.
function readPages(data) {
  const table = Array.from({ length: 256 }, (_, i) => {
    let crc = i << 24;
    for (let bit = 0; bit < 8; bit++) crc = (crc << 1) ^ ((crc & 0x80000000) ? 0x04c11db7 : 0);
    return crc;
  });
  const pages = [];
  const bytes = Buffer.from(data);
  let pos = 0;
  while (pos < bytes.length) {
    const start = pos;
    assert.equal(bytes.toString('ascii', pos, pos + 4), 'OggS');
    assert.equal(bytes[pos + 4], 0);
    const flags = bytes[pos + 5], granule = Number(bytes.readBigUInt64LE(pos + 6));
    const serial = bytes.readUInt32LE(pos + 14), sequence = bytes.readUInt32LE(pos + 18);
    const checksum = bytes.readUInt32LE(pos + 22), segments = bytes[pos + 26];
    const laces = bytes.subarray(pos + 27, pos + 27 + segments);
    pos += 27 + segments;
    const packets = [];
    let begin = pos;
    for (const size of laces) {
      pos += size;
      if (size < 255) { packets.push(bytes.subarray(begin, pos)); begin = pos; }
    }
    assert.equal(pos, begin);
    assert.ok(pos <= bytes.length);
    let crc = 0;
    for (let i = start; i < pos; i++) {
      const byte = i >= start + 22 && i < start + 26 ? 0 : bytes[i];
      crc = (crc << 8) ^ table[(crc >>> 24) ^ byte];
    }
    assert.equal(crc >>> 0, checksum);
    pages.push({ flags, granule, serial, sequence, packets });
  }
  return pages;
}

async function unitTest() {
  const source = require('node:fs').readFileSync(path.join(__dirname, 'opus-transport.js'));
  const { supportsOggOpus, createOggOpusEncoder } = await import('data:text/javascript;base64,' + source.toString('base64'));
  assert.equal(await supportsOggOpus(), false);
  let codec;
  global.AudioData = class { constructor(input) { Object.assign(this, input); } close() { this.closed = true; } };
  global.AudioEncoder = class {
    static async isConfigSupported(config) { return { supported: config.opus.frameDuration === 20000 }; }
    constructor(callbacks) { codec = this; this.callbacks = callbacks; this.inputs = []; }
    configure(config) { this.config = config; this.state = 'configured'; }
    encode(input) { this.inputs.push(input); }
    close() { this.state = 'closed'; }
    packet(size) {
      this.callbacks.output({ byteLength: size, duration: 20000, copyTo: dest => dest.fill(0x7a) });
    }
  };
  assert.equal(await supportsOggOpus(), true);
  const frames = [], errors = [];
  const start = () => createOggOpusEncoder({ onFrame: frame => frames.push(frame), onError: err => errors.push(err) });
  const stream = start();
  const input = pcm(0);
  assert.equal(stream.write(input), true);
  assert.equal(stream.write(pcm(1)), true);
  assert.deepEqual(codec.inputs.map(i => i.timestamp), [0, 100000]);
  assert.ok(codec.inputs.every(i => i.closed));
  const sizes = [255, 510, 1, 75, 7];
  for (const size of sizes.slice(0, 4)) codec.packet(size);
  assert.equal(frames.length, 0);
  codec.packet(sizes[4]);
  for (const size of sizes) codec.packet(size);
  assert.deepEqual(frames.map(f => [f.sequence, f.captureStartMs, f.format]), [[0, 0, 'ogg_opus'], [1, 100, 'ogg_opus']]);
  assert.notEqual(frames[0].data, input.data);
  const pages = frames.flatMap(f => readPages(f.data));
  assert.deepEqual(pages.map(p => p.sequence), [0, 1, 2, 3]);
  assert.equal(new Set(pages.map(p => p.serial)).size, 1);
  assert.deepEqual(pages.map(p => p.granule), [0, 0, 4800, 9600]);
  assert.deepEqual(pages.map(p => p.flags), [2, 0, 0, 0]);
  assert.equal(pages[0].packets[0].toString('ascii', 0, 8), 'OpusHead');
  assert.equal(pages[0].packets[0].readUInt16LE(10), 312);
  assert.equal(pages[1].packets[0].toString('ascii', 0, 8), 'OpusTags');
  assert.deepEqual(pages[2].packets.map(p => p.length), sizes);
  stream.write(pcm(2));
  stream.close(); stream.close();
  codec.packet(20);
  assert.equal(stream.write(pcm(3)), false);
  assert.equal(frames.length, 2);
  assert.deepEqual(errors, []);
  const next = start();
  assert.equal(next.write({ ...input, validSamples: 1 }), false);
  assert.equal(errors.length, 1);
  assert.equal(codec.state, 'closed');
}

// Optional real-codec check: electron opus-transport.test.cjs. Generates 440 Hz
// in memory, verifies first-frame delivery alone, then decodes the joined Ogg stream.
async function electronTest() {
  const { app, BrowserWindow } = require('electron');
  await app.whenReady();
  try {
    const win = new BrowserWindow({ show: false });
    await win.loadFile(path.join(__dirname, 'region.html'));
    const run = async function(pcm) {
      const { supportsOggOpus, createOggOpusEncoder } = await import('./opus-transport.js');
      if (!(await supportsOggOpus())) throw Error('Opus unavailable');
      const frames = [];
      let delivered, failed;
      const stream = createOggOpusEncoder({ onFrame(frame) { frames.push(frame); delivered(); }, onError(e) { failed(e); } });
      const started = performance.now();
      let firstMs;
      try {
        for (let sequence = 0; sequence < 10; sequence++) {
          const frame = pcm(sequence);
          const samples = new Int16Array(frame.data);
          for (let i = 0; i < samples.length; i++) samples[i] = Math.round(10000 * Math.sin(2 * Math.PI * 440 * i / 16000));
          let timer;
          await new Promise((resolve, reject) => {
            delivered = resolve; failed = reject;
            timer = setTimeout(() => reject(Error('Opus output timed out')), 2000);
            stream.write(frame);
          }).finally(() => clearTimeout(timer));
          if (!sequence) firstMs = performance.now() - started;
        }
      } finally { stream.close(); }
      const blob = new Blob(frames.map(frame => frame.data), { type: 'audio/ogg; codecs=opus' });
      const decoder = new OfflineAudioContext(1, 16000, 16000);
      const audio = await decoder.decodeAudioData(await blob.arrayBuffer());
      const samples = audio.getChannelData(0);
      let rising = 0, energy = 0;
      for (let i = 1; i < samples.length; i++) {
        if (samples[i] > 0 && samples[i - 1] <= 0) rising++;
        energy += samples[i] ** 2;
      }
      return { frames: frames.length, bytes: blob.size, firstMs, duration: audio.duration,
        hz: rising / audio.duration, rms: Math.sqrt(energy / samples.length) };
    };
    const report = await win.webContents.executeJavaScript(`(${run})(${pcm}).catch(e => ({error: e.message}))`);
    assert.ifError(report.error ? Error(report.error) : null);
    assert.equal(report.frames, 10);
    assert.ok(report.bytes < 8000);
    assert.ok(report.duration > 0.98 && report.duration <= 1);
    assert.ok(Math.abs(report.hz - 440) < 8 && report.rms > 0.1);
    console.log(JSON.stringify(report));
    app.exit(0);
  } catch (error) { console.error(error); app.exit(1); }
}

if (process.type === 'browser') electronTest();
else require('node:test')('Ogg Opus streaming pages, lacing, timing, CRC and cancellation', unitTest);
