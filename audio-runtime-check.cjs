'use strict';
// Explicit local-only test: electron audio-runtime-check.cjs --run
// Frames are counted and discarded in the renderer. No audio storage, ASR,
// microphone or interaction with the original application. --tone-check opts in to local playback.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { installCapturePermissions } = require('./capture-main.cjs');

// Test fixture: WAV exists only in memory and is sent to a separate Windows
// SoundPlayer, never connected to the capture node or its renderer.
const tones=[730,1130,890];
function toneWave(){
  const rate=16000,active=rate*0.65,gap=rate*0.22,n=(active+gap)*tones.length;
  const wav=Buffer.alloc(44+n*2);
  wav.write('RIFF');wav.writeUInt32LE(36+n*2,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(rate,24);wav.writeUInt32LE(rate*2,28);
  wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(n*2,40);
  tones.forEach((hz,k)=>{for(let i=0;i<active;i++){
    const fade=Math.min(1,i/240,(active-i)/240);
    wav.writeInt16LE(Math.round(32767*0.035*fade*Math.sin(2*Math.PI*hz*i/rate)),44+2*(k*(active+gap)+i));
  }});return wav;
}
// Injected only into the isolated local renderer. No PCM or transcript leaves it.
function signalDetector(tones){
  const weights=tones.map(hz=>2*Math.cos(2*Math.PI*hz/16000));
  const baseline=[0,0,0],runs=[],maxLevels=[0,0,0];let armed=false,baselineFrames=0;
  return {arm(){armed=true;},snapshot(){return {baseline,baselineFrames,runs,maxLevels};},frame(frame){
    const data=new Int16Array(frame.data,0,frame.validSamples),n=data.length;
    const amp=weights.map(c=>{let a=0,b=0;for(let i=0;i<n;i++){const v=data[i]/32768+c*a-b;b=a;a=v;}
      return (2/n)*Math.sqrt(Math.max(0,a*a+b*b-c*a*b));});
    if(!armed){baselineFrames++;amp.forEach((v,i)=>{baseline[i]=Math.max(baseline[i],v);});return;}
    const top=amp.indexOf(Math.max(...amp));
    const hz=amp[top]>Math.max(0.00008,baseline[top]*3,2.5*Math.max(...amp.filter((_,i)=>i!==top)))?tones[top]:0;
    const last=runs.at(-1);if(last?.hz===hz)last.frames++;else runs.push({hz,frames:1});
    amp.forEach((v,i)=>{maxLevels[i]=Math.max(maxLevels[i],v);});
  }};
}
const toneCheck=process.argv.includes('--tone-check');
if (!toneCheck && !process.argv.includes('--run')) {
  console.log('Explicit opt-in required: --run (passive lifecycle) or --tone-check (brief quiet local playback).');
} else {
  const { app, BrowserWindow, desktopCapturer, session } = require('electron');
  if(toneCheck)app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'interview-assistant-loopback-')));
  const htmlPath = path.join(os.tmpdir(), `interviewdog-audio-check-${randomUUID()}.html`);
  const artifact = path.join(__dirname, 'artifacts', toneCheck?'loopback-signal-v04.json':'audio-runtime-check.json');
  let window, player;
  let cleaning = false;
  const report = { test: 'Local Windows system-loopback CaptureSession check', date: new Date().toISOString(),
    electron: process.versions.electron, microphoneCaptured: false, cloudRequests: false,
    audioPersisted: false, audioPlayed: false, passed: false, observations: [] };
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const invoke = code => window.webContents.executeJavaScript(code, true);
  async function cleanup() {
    if (cleaning) return;
    cleaning = true;
    if(player && player.exitCode===null)player.kill();
    if (window && !window.isDestroyed()) {
      try { await Promise.race([invoke('window.audioRuntime?.end()'), sleep(500)]); } catch { /* window may already be closed */ }
      window.destroy();
    }
    try { fs.unlinkSync(htmlPath); } catch { /* absent */ }
    fs.mkdirSync(path.dirname(artifact), { recursive: true });
    fs.writeFileSync(artifact, JSON.stringify(report, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify({ passed: report.passed, failure: report.failure, artifact }));
    app.quit();
  }
  app.whenReady().then(async () => {
    const startAt = performance.now();
    const guard = setTimeout(() => {
      report.failure = 'LOCAL_CHECK_TIMEOUT';
      cleanup();
    }, 12000);
    try {
      const moduleURL = pathToFileURL(path.join(__dirname, 'capture-session.js')).href;
      fs.writeFileSync(htmlPath, `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' 'unsafe-inline' blob:; worker-src blob:;"><title>Local audio check</title><p>Local audio check; no recording or network upload.</p>
      <script type="module">
      import { CaptureSession } from ${JSON.stringify(moduleURL)};
      const detector = ${toneCheck?'('+signalDetector.toString()+')('+JSON.stringify(tones)+')':'null'};
      const counts = {}, formats = new Set(), statuses = [], tracks = [], contexts = [];
      let totalFrames = 0;
      const capture = new CaptureSession({onFrame: frame => {
        totalFrames++; counts[frame.generation] = (counts[frame.generation] || 0) + 1;
        formats.add([frame.sampleRate, frame.channels, frame.format, frame.validSamples, frame.data.byteLength].join('/'));
        detector?.frame(frame); // Only compare target frequency energies; discard every frame.
      }, onStatus: status => { statuses.push({state:status.state,generation:status.generation,message:status.message,sources:status.sources}); }});
      function remember() {
        for (const resource of capture.resources) {
          for (const track of resource.stream.getTracks()) if (!tracks.includes(track)) tracks.push(track);
          if (resource.context && !contexts.includes(resource.context)) contexts.push(resource.context);
        }
      }
      function snapshot() {
        remember();
        return {state:capture.state,generation:capture.generation,totalFrames,counts:{...counts},formats:[...formats],
          sources:structuredClone(capture.sources), tracks:tracks.map(track=>({kind:track.kind,state:track.readyState,enabled:track.enabled,muted:track.muted})),
          contexts:contexts.map(context=>context.state),statuses:statuses.slice(-12)};
      }
      window.audioRuntime = { arm:()=>detector.arm(), signal:()=>detector.snapshot(),
        async start() { await capture.start({system:true,mic:false}); return snapshot(); },
        async pause() { remember(); await capture.pause(); return snapshot(); },
        async resume() { await capture.resume(); return snapshot(); },
        async end() { remember(); await capture.end(); return snapshot(); }, snapshot
      };
      </script>`, 'utf8');
      const trustedURL = pathToFileURL(htmlPath).href;
      const isolated = session.fromPartition(`audio-runtime-${randomUUID()}`);
      installCapturePermissions(isolated, desktopCapturer, trustedURL);
      // A hidden dedicated window avoids disturbing the user's active app.
      window = new BrowserWindow({ show: false, width: 480, height: 240,
        webPreferences: { session: isolated, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      window.webContents.on('will-navigate', event => event.preventDefault());
      await window.loadURL(trustedURL);
      for (let i = 0; i < 20 && !(await invoke('Boolean(window.audioRuntime)')); i++) await sleep(50);
      report.observations.push({ stage: 'start', snapshot: await invoke('window.audioRuntime.start()') });
      if(toneCheck){
        const stopAt=performance.now()+2200;
        while(performance.now()<stopAt && (await invoke('window.audioRuntime.signal().baselineFrames'))<6)await sleep(80);
        if((await invoke('window.audioRuntime.signal().baselineFrames'))<6)throw new Error('No baseline audio frames');
        await invoke('window.audioRuntime.arm()');
        const playCode="$ErrorActionPreference='Stop';$bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd());$ms=[IO.MemoryStream]::new($bytes);$p=[Media.SoundPlayer]::new($ms);try{$p.PlaySync()}finally{$p.Dispose();$ms.Dispose()}";
        player=require('node:child_process').spawn('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(playCode,'utf16le').toString('base64')],{windowsHide:true,stdio:['pipe','ignore','ignore']});
        await new Promise((ok,fail)=>{
          player.once('error',fail);player.stdin.on('error',fail);
          player.once('close',code=>code===0?ok():fail(new Error('Default output playback failed')));
          player.stdin.end(toneWave().toString('base64'));
        });
        report.audioPlayed=true;
        await sleep(450);
        const result=await invoke('window.audioRuntime.signal()'),ended=await invoke('window.audioRuntime.end()');
        // Ignore sub-200ms transients, but reject extra persistent tones or a wrong order.
        const found=result.runs.filter(r=>r.hz&&r.frames>=2).map(r=>r.hz);
        report.signal={expectedHz:tones,detectedHz:found,baselineFrames:result.baselineFrames,baselinePeak:result.baseline,maxLevels:result.maxLevels};
        report.checks={frequencySequence:found.join()===tones.join(),realLoopbackFrames:ended.counts[1]>6,
          released:ended.tracks.length>0&&ended.tracks.every(t=>t.state==='ended')&&ended.contexts.every(c=>c==='closed')};
        report.passed=Object.values(report.checks).every(Boolean);report.durationMs=Math.round(performance.now()-startAt);
        report.limitations=['Checks current Windows default endpoint only, not a conference call, device switch, ASR quality or model latency.'];
        return;
      }
      await sleep(2100);
      const beforePause = await invoke('window.audioRuntime.snapshot()');
      report.observations.push({ stage: 'before-pause', snapshot: beforePause });
      const paused = await invoke('window.audioRuntime.pause()');
      await sleep(250);
      const afterPause = await invoke('window.audioRuntime.snapshot()');
      report.observations.push({ stage: 'paused', snapshot: afterPause });
      report.observations.push({ stage: 'resume', snapshot: await invoke('window.audioRuntime.resume()') });
      await sleep(2100);
      const resumed = await invoke('window.audioRuntime.snapshot()');
      report.observations.push({ stage: 'after-resume', snapshot: resumed });
      const ended = await invoke('window.audioRuntime.end()');
      await sleep(250);
      const afterEnd = await invoke('window.audioRuntime.snapshot()');
      report.observations.push({ stage: 'ended', snapshot: afterEnd });
      report.checks = {
        firstGenerationFrames: (beforePause.counts[1] || 0) > 0,
        videoStoppedWhileAudioLive: beforePause.tracks.some(track => track.kind === 'video' && track.state === 'ended')
          && beforePause.tracks.some(track => track.kind === 'audio' && track.state === 'live'),
        noFramesWhilePaused: paused.totalFrames === afterPause.totalFrames,
        nextGenerationFrames: resumed.generation === 2 && (resumed.counts[2] || 0) > 0,
        allTracksReleased: afterEnd.tracks.every(track => track.state === 'ended'),
        allContextsClosed: afterEnd.contexts.every(state => state === 'closed'),
        noFramesAfterEnd: ended.totalFrames === afterEnd.totalFrames,
        pcmContract: resumed.formats.every(format => format === '16000/1/pcm_s16le/1600/3200')
      };
      report.passed = Object.values(report.checks).every(Boolean);
      report.durationMs = Math.round(performance.now() - startAt);
      report.limitations = ['No test audio was played; frame arrival does not prove correct content/device routing.',
        'No microphone, cloud ASR, Tencent/Feishu call, receiver display, or capture protection test.'];
    } catch (error) {
      // Local error names/messages contain no credentials or audio content.
      report.failure = { name: error.name, message: error.message };
    } finally {
      clearTimeout(guard);
      await cleanup();
    }
  }).catch(error => { report.failure = { name: error.name, message: error.message }; cleanup(); });
}
