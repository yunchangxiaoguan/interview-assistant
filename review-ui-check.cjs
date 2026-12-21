'use strict';
// Run with Electron. Only generated audio streams and a temporary self-test profile are used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {app,ipcMain,shell,dialog} = require('electron');
const sleep = ms=>new Promise(resolve=>setTimeout(resolve,ms));

require('./smoke.cjs').run = async ({win,store,tray,dataPath})=>{
  const js = code=>win.webContents.executeJavaScript(code,true);
  const click = id=>js(`document.getElementById(${JSON.stringify(id)}).click()`);
  const textOf = id=>js(`document.getElementById(${JSON.stringify(id)}).textContent`);
  async function until(check,label) {
    const end = Date.now()+12000;
    while (Date.now()<end) { if (await check()) return; await sleep(40); }
    throw Error('Timed out: '+label);
  }
  const phase = value=>until(()=>js(`document.body.dataset.sessionState===${JSON.stringify(value)}`),value);
  const owner = store.listProfiles()[0].id;
  const saveDialog=dialog.showSaveDialog,reveal=shell.showItemInFolder,revealed=[];
  const exportPaths=[null,path.join(dataPath,'本场录音.wav'),path.join(dataPath,'从历史导出.wav')];
  let selections=0;
  dialog.showSaveDialog=async(_win,options)=>{
    assert.equal(options.title,'导出本场录音');
    assert.equal(path.dirname(options.defaultPath),app.getPath('downloads'));
    assert.match(path.basename(options.defaultPath),/^云长 AI-录音-\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d\.wav$/);
    const filePath=exportPaths[selections++];return {canceled:!filePath,filePath};
  };
  shell.showItemInFolder=file=>revealed.push(file);
  let opened, identity, uploadedPeak=0, passed=false;
  const frames={system:[],mic:[]}, originalAccept=store.reviews.accept;
  store.reviews.accept = packet=>{
    if (packet.kind==='pcm') frames[packet.source].push({ms:packet.ms,pcm:Buffer.from(packet.data).slice()});
    return originalAccept(packet);
  };
  ipcMain.removeHandler('asr:start');
  ipcMain.handle('asr:start',(_event,v)=>{identity=v;return {ok:true,value:{ready:true}};});
  ipcMain.on('asr:frame',(_event,frame)=>{
    if(frame.source==='system')for(const v of new Int16Array(frame.data))uploadedPeak=Math.max(uploadedPeak,Math.abs(v));
  });
  const openPath=shell.openPath.bind(shell);
  shell.openPath=async dir=>{
    assert.ok(path.resolve(dir).startsWith(path.resolve(dataPath,'原始录音')+path.sep));
    const error=process.argv.includes('--explorer')?await openPath(dir):'';
    if (!error) opened=dir;
    return error;
  };
  try {
    await until(()=>js('document.body.dataset.ready==="true"'),'ready');
    await js(`(()=>{
      window.AudioEncoder=undefined;
      window.testTracks={};window.testContexts=[];
      async function tone(source,amplitude){
        const ctx=new AudioContext({sampleRate:16000}), tone=ctx.createConstantSource(), dest=ctx.createMediaStreamDestination();
        window.testContexts.push(ctx);tone.offset.value=amplitude;tone.connect(dest);tone.start();
        await ctx.resume();window.testTracks[source]=dest.stream.getAudioTracks()[0];return dest.stream;
      }
      navigator.mediaDevices.getDisplayMedia=()=>tone('system',420/32767);
      navigator.mediaDevices.getUserMedia=({audio})=>{window.testMic=audio;return tone('mic',-517/32768);};
    })()`);
    await click('enter-meeting');
    assert.match(await textOf('audio-start'),/双方已同意/);
    await click('audio-start');await phase('running');
    await until(()=>uploadedPeak>420 && frames.mic.length>=2,'original and boosted audio');
    assert.deepEqual(await js('[testMic.echoCancellation,testMic.noiseSuppression,testMic.autoGainControl]'),[false,false,false]);
    const before=frames.system.length;
    win.webContents.send('asr:status',{...identity,source:'system',state:'error',message:'合成转写中断'});
    await until(()=>frames.system.length>=before+2,'recording through lost ASR');
    assert.match(await textOf('notice'),/本地录音继续/);
    await click('audio-pause');await phase('paused');
    assert.equal(await textOf('audio-pause'),'恢复录音');
    const n=frames.system.length;
    await sleep(250);assert.equal(frames.system.length,n);
    await click('audio-pause');await phase('running');
    await until(()=>frames.system.length>n,'resumed PCM');
    await js('document.querySelector("#workspace .tray-button").click()');
    await until(()=>!win.isVisible(),'tray');tray.emit('click');
    await phase('paused');assert.equal(await textOf('audio-pause'),'恢复录音');
    await click('audio-pause');await phase('running');
    await js("testTracks.system.dispatchEvent(new Event('ended'))");
    await until(async()=>await textOf('system-ready')==='设备不可用','partial device loss');
    assert.equal(await js('document.body.dataset.sessionState'),'running');
    await js("testTracks.mic.dispatchEvent(new Event('ended'))");await phase('paused');
    assert.equal(await textOf('session-label'),'录音已暂停');assert.equal(await textOf('audio-pause'),'恢复录音');
    await click('audio-pause');await phase('running');
    await until(async()=>await textOf('mic-ready')==='已收到音频','reconnected device');
    await click('audio-end');await click('end-confirm');await phase('ended');
    assert.match(await textOf('review-indicator'),/已保存原始 WAV/);
    assert.equal(await js('document.getElementById("recording-now").checkVisibility()'),true);
    await click('recording-now');await until(()=>selections===1,'cancel dialog');
    await until(()=>js('!document.getElementById("recording-now").disabled'),'retry after cancel');
    assert.equal(revealed.length,0);
    await click('recording-now');await until(()=>revealed.includes(exportPaths[1]),'export audio after ending');
    const shared=fs.readFileSync(exportPaths[1]);assert.equal(shared.toString('ascii',8,12),'WAVE');
    const decoded=await js(`(async()=>{const ctx=new OfflineAudioContext(1,1,16000);
      const b=Uint8Array.from(atob(${JSON.stringify(shared.toString('base64'))}),c=>c.charCodeAt(0));const audio=await ctx.decodeAudioData(b.buffer);
      return [audio.numberOfChannels,audio.length,audio.getChannelData(0).some(v=>v!==0)];})()`);
    assert.deepEqual(decoded,[1,(shared.length-44)/2,true]);
    const id=store.reviews.list(owner)[0].id;
    // Before using the history action, verify both files already exist on disk.
    const root=path.join(dataPath,'原始录音'), dirs=fs.readdirSync(root);
    assert.equal(dirs.length,1);
    const dir=path.join(root,dirs[0]);
    for(const [source,name,level] of [['system','系统声音.wav',420],['mic','我的麦克风.wav',-517]]){
      const file=fs.readFileSync(path.join(dir,name)),expected=Buffer.alloc(file.length-44);
      let end=0,peak=0;
      for(const {ms,pcm} of frames[source]){
        const start=Math.max(end,Math.round(ms*16));
        pcm.copy(expected,start*2);end=start+pcm.length/2;
        for(let i=0;i<pcm.length;i+=2)peak=Math.max(peak,Math.abs(pcm.readInt16LE(i)));
      }
      assert.equal(peak,Math.abs(level));assert.deepEqual(file.subarray(44),expected);
      assert.equal(file.readUInt32LE(40),expected.length);
    }
    await click('leave-meeting');await js("document.querySelector('[data-page=history]').click()");
    await until(()=>js('document.getElementById("history-session").options.length>1'),'history');
    await js(`(()=>{const e=document.getElementById('history-session');e.value=${JSON.stringify(id)};e.dispatchEvent(new Event('change'));})()`);
    await until(()=>js('document.getElementById("review-files").checkVisibility()'),'files button');
    await click('review-files');await until(()=>opened===dir,'openPath');
    await click('recording-export');await until(()=>revealed.includes(exportPaths[2]),'export audio from history');
    assert.deepEqual(fs.readFileSync(exportPaths[2]),shared);
    await js("document.querySelector('[data-page=prepare]').click()");await click('enter-meeting');await click('review-save');
    await click('audio-start');await phase('running');await click('audio-end');await click('end-confirm');await phase('ended');
    await click('leave-meeting');await click('session-manual');await click('enter-meeting');await click('audio-start');await phase('running');
    await click('audio-end');await click('end-confirm');await phase('ended');
    assert.equal(await js('document.getElementById("recording-now").checkVisibility()'),false);
    assert.equal(store.reviews.list(owner).length,1);assert.deepEqual(fs.readdirSync(root),dirs);
    console.log('PASS Windows Electron: raw tracks, mixed WAV playback, end and history exports, cancellation, pause, device interruption, opt-out and typing.');
    passed=true;
  } catch(e) { console.error(e.stack); }
  finally {
    dialog.showSaveDialog=saveDialog;shell.showItemInFolder=reveal;
    await js('Promise.all(testContexts.map(c=>c.close()))').catch(()=>{});
    store.reviews.interrupt();
    store.deleteProfile(owner);
    app.once('will-quit',()=>app.exit(passed?0:1));
    app.quit();
  }
};
process.argv.push('--self-test');
require('./main.cjs');
