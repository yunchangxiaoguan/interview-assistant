'use strict';
// Explicit opt-in: node asr-live-check.cjs --run
// Synthesizes a public technical test sentence to a temporary WAV file; never
// opens a microphone, desktop capture stream, or user's audio file.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID, createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { createASR, ASR_MODELS, DEFAULT_ASR_MODEL } = require('./asr.cjs');

function decodePCM16Wav(wav) {
  if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Invalid test WAV');
  let format, pcm;
  for (let cursor = 12; cursor + 8 <= wav.length;) {
    const id = wav.toString('ascii', cursor, cursor + 4), size = wav.readUInt32LE(cursor + 4);
    const start = cursor + 8;
    if (start + size > wav.length) throw new Error('Truncated test WAV');
    if (id === 'fmt ') {
      if (size < 16) throw new Error('Invalid test WAV format');
      format = { type: wav.readUInt16LE(start), channels: wav.readUInt16LE(start + 2), sampleRate: wav.readUInt32LE(start + 4), bits: wav.readUInt16LE(start + 14) };
    }
    if (id === 'data') pcm = wav.subarray(start, start + size);
    cursor = start + size + (size % 2);
  }
  if (!format || format.type !== 1 || format.bits !== 16 || !pcm || !format.channels || pcm.length % (2 * format.channels)) throw new Error('Test WAV must be PCM16');
  const count = pcm.length / 2 / format.channels;
  const channels = Array.from({ length: format.channels }, () => new Float32Array(count));
  for (let sample = 0; sample < count; sample++) for (let channel = 0; channel < format.channels; channel++) channels[channel][sample] = pcm.readInt16LE((sample * format.channels + channel) * 2) / 32768;
  return { ...format, channelsData: channels };
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));
const normalize = value => value.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '');

async function syntheticFixture(english) {
  const file = path.join(os.tmpdir(), `interviewdog-synthetic-asr-${randomUUID()}.wav`);
  try {
    const script = `
      $ErrorActionPreference = 'Stop'
      [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
      Add-Type -AssemblyName System.Speech
      $testSpeech = New-Object System.Speech.Synthesis.SpeechSynthesizer
      try {
        $testVoices = @($testSpeech.GetInstalledVoices() | Where-Object Enabled)
        $testVoice = $testVoices | Where-Object { $_.VoiceInfo.Culture.Name -like 'zh-*' } | Select-Object -First 1
        if ($env:ASR_COMPARE_ENGLISH -eq '1' -or -not $testVoice) { $testVoice = $testVoices | Where-Object { $_.VoiceInfo.Culture.Name -like 'en-*' } | Select-Object -First 1 }
        if (-not $testVoice) { throw 'No Chinese or English test voice available' }
        $testSpeech.SelectVoice($testVoice.VoiceInfo.Name)
        if ($env:ASR_COMPARE_ENGLISH -eq '1') { $testSentence = 'How would you connect FastAPI, Redis and Kafka to a LangChain RAG pipeline in Python?' }
        elseif ($testVoice.VoiceInfo.Culture.Name -like 'zh-*') { $testSentence = '这是合成语音测试，请问 Python 的列表和元组有什么区别？' }
        else { $testSentence = 'For this synthetic test, what is the difference between a Python list and a tuple?' }
        $testFormat = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(32000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
        $testSpeech.SetOutputToWaveFile($env:ASR_SYNTHETIC_WAV, $testFormat)
        $testSpeech.Speak($testSentence)
        $testSpeech.SetOutputToNull()
        @{voice=$testVoice.VoiceInfo.Name;culture=$testVoice.VoiceInfo.Culture.Name;text=$testSentence} | ConvertTo-Json -Compress
      } finally { $testSpeech.Dispose() }
    `;
    const synthesis = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { encoding: 'utf8', windowsHide: true, timeout: 30000, env: { ...process.env, ASR_SYNTHETIC_WAV: file, ASR_COMPARE_ENGLISH: english ? '1' : '0' }, stdio: ['ignore', 'pipe', 'pipe'] }).trim());
    const wav = fs.readFileSync(file);
    const decoded = decodePCM16Wav(wav);
    const source = fs.readFileSync(path.join(__dirname, 'capture-session.js'), 'utf8');
    const { PCM16Encoder } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
    const encoded = [];
    const encoder = new PCM16Encoder(decoded.sampleRate, frame => encoded.push(Buffer.from(frame.data)));
    for (let offset = 0; offset < decoded.channelsData[0].length; offset += 128) encoder.push(decoded.channelsData.map(channel => channel.subarray(offset, offset + 128)));
    encoder.flush();
    const speechPCM = Buffer.concat(encoded);
    let lastAudibleSample = 0;
    for (let offset = 0; offset < speechPCM.length; offset += 2) if (Math.abs(speechPCM.readInt16LE(offset)) >= 164) lastAudibleSample = offset / 2;
    const pcm = Buffer.concat([speechPCM, Buffer.alloc(16000 * 2 * 2)]); // Two seconds of explicit test silence for finalization.
    const audio = { inputSampleRate: decoded.sampleRate, sampleRate: 16000, channels: 1, format: 'pcm_s16le',
      speechDurationMs: speechPCM.length / 32, sentDurationMs: pcm.length / 32,
      audibleEndMs: lastAudibleSample / 16, speechEndThreshold: 'abs(PCM16) >= 164 (~-46 dBFS)',
      sha256: createHash('sha256').update(speechPCM).digest('hex') };
    return { synthesis, pcm, audio };
  } finally { fs.rmSync(file, { force: true }); }
}

const englishTerms = {
  FastAPI: /\bfast[\s.-]*a[\s.-]*p[\s.-]*i\b/i,
  Redis: /\bredis\b/i, Kafka: /\bkafka\b/i,
  LangChain: /\blang[\s-]*chain\b/i,
  RAG: /\br[\s.-]*a[\s.-]*g\b/i, Python: /\bpython\b/i
};

async function run(model, { synthesis, pcm, audio }, compareEnglish) {
  const startAt = performance.now();
  const name = compareEnglish ? `asr-english-${model}.json` : 'asr-live-check.json';
  const artifact = path.join(__dirname, 'artifacts', name);
  const report = { test: 'Windows System.Speech synthetic audio only', date: new Date().toISOString(),
    provider: 'Alibaba Cloud Beijing workspace', model, synthesis, audio,
    microphoneCaptured: false, desktopAudioCaptured: false, personalMaterialsSent: false,
    stages: [], transcripts: [], passed: false, normalization: 'Ignore case, punctuation and spacing; preserve letters, digits and Chinese characters',
    limitations: ['English fallback if no installed Chinese voice', 'Does not verify Windows loopback or meeting receiver',
      'Speech-end timing uses a waveform amplitude threshold, not a manually annotated phonetic boundary', 'Single synthetic sample does not establish accuracy or latency percentiles'] };
  let asr;
  let streamStart;
  let relevantFinalAt;
  const finalById = new Map();
  try {
    asr = createASR({ model, onStatus: status => {
      report.stages.push({ event: status.state, code: status.code, elapsedMs: Math.round(performance.now() - startAt) });
    }, onTranscript: event => {
      const elapsedMs = performance.now() - startAt;
      report.transcripts.push({ text: event.text, isFinal: event.isFinal, segmentId: event.segmentId,
        revision: event.revision, providerStartMs: event.providerStartMs, providerEndMs: event.providerEndMs,
        elapsedMs: Math.round(elapsedMs) });
      if (event.isFinal) {
        finalById.set(event.segmentId, event);
        const combined = [...finalById.values()].sort((a, b) => a.providerStartMs - b.providerStartMs).map(item => item.text).join(' ');
        const relevant = compareEnglish ? Object.values(englishTerms).every(pattern => pattern.test(combined))
          : /(python|派森)/i.test(combined) && /(list|列表)/i.test(combined) && /(tuple|元组)/i.test(combined);
        if (relevant) relevantFinalAt ??= performance.now();
      }
    } });
    const identity = { sessionId: `synthetic-${randomUUID()}`, generation: 1, source: 'system' };
    await asr.start(identity);
    streamStart = performance.now();
    let sequence = 0;
    for (let offset = 0; offset < pcm.length; offset += 3200) {
      await sleep(streamStart + offset / 32 - performance.now());
      const data = pcm.subarray(offset, Math.min(offset + 3200, pcm.length));
      if (!asr.sendFrame({ ...identity, sequence: sequence++, sampleRate: 16000, channels: 1, format: 'pcm_s16le',
        validSamples: data.length / 2, data, captureStartMs: streamStart + offset / 32, captureTimeEstimated: true })) throw Object.assign(new Error('Test upload stopped'), { code: 'TEST_UPLOAD_STOPPED' });
    }
    const waitUntil = performance.now() + 5000;
    while (!relevantFinalAt && performance.now() < waitUntil) await sleep(50);
    report.finalText = [...finalById.values()].sort((a, b) => a.providerStartMs - b.providerStartMs).map(item => item.text).join(' ');
    report.normalizedExactMatch = normalize(report.finalText) === normalize(synthesis.text);
    report.targetTermsPresent = Boolean(relevantFinalAt);
    report.frameCount = sequence;
    report.timing = { streamStartElapsedMs: Math.round(streamStart - startAt),
      estimatedSpeechEndElapsedMs: Math.round(streamStart - startAt + report.audio.audibleEndMs),
      relevantFinalElapsedMs: relevantFinalAt ? Math.round(relevantFinalAt - startAt) : null,
      relevantFinalAfterEstimatedSpeechEndMs: relevantFinalAt ? Math.round(relevantFinalAt - streamStart - report.audio.audibleEndMs) : null };
    if (compareEnglish) {
      report.matchedTerms = Object.entries(englishTerms).filter(([, pattern]) => pattern.test(report.finalText)).map(([term]) => term);
      report.expectedTerms = Object.keys(englishTerms);
    }
    report.passed = finalById.size > 0 && (compareEnglish || (report.targetTermsPresent && report.normalizedExactMatch));
    if (!report.passed) report.failureCode = report.targetTermsPresent ? 'FINAL_TEXT_MISMATCH' : 'NO_RELEVANT_FINAL';
  } catch (error) {
    // Never serialize raw library errors, environment values, or child output.
    report.failureCode = /^[A-Z0-9_]{1,64}$/.test(error.code || '') ? error.code : 'SYNTHETIC_TEST_FAILED';
  } finally {
    await asr?.stop();
    fs.mkdirSync(path.dirname(artifact), { recursive: true });
    fs.writeFileSync(artifact, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }
  console.log(JSON.stringify({ passed: report.passed, model, matchedTerms: report.matchedTerms, audioSHA256: audio.sha256, culture: report.synthesis?.culture, finalText: report.finalText,
    normalizedExactMatch: report.normalizedExactMatch, relevantFinalAfterEstimatedSpeechEndMs: report.timing?.relevantFinalAfterEstimatedSpeechEndMs,
    failureCode: report.failureCode, artifact }));
  if (!report.passed) process.exitCode = 1;
}

if (require.main === module) {
  if (!process.argv.includes('--run')) { console.log('Explicit live test opt-in required: node asr-live-check.cjs --run'); }
  else (async()=>{
    const compareEnglish = process.argv.includes('--compare-english');
    const fixture = await syntheticFixture(compareEnglish);
    for (const model of compareEnglish ? ASR_MODELS.map(m=>m.id) : [DEFAULT_ASR_MODEL]) {
      await run(model, fixture, compareEnglish);
    }
  })().catch(() => { console.log('SYNTHETIC_TEST_FAILED'); process.exitCode = 1; });
}
module.exports = { decodePCM16Wav, normalize, syntheticFixture };
