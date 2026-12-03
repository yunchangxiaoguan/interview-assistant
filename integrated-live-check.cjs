'use strict';
// Invoked only by the application's isolated --integrated-check mode.
// Real UI/IPC/ASR/LLM; synthetic media replaces device acquisition in this test
// window only. No original application, microphone, desktop audio or speaker.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID, createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

exports.run = async ({ app, win, store, dataPath }) => {
  const out = path.join(__dirname, 'artifacts');
  const prepared=process.argv.includes('--prepared-answer');
  const project=process.argv.includes('--project-followup');
  const meeting=process.argv.includes('--meeting-phrases');
  if([meeting,prepared,project].filter(Boolean).length>1)throw new Error('Choose one isolated test scenario');
  const evidence=meeting?'integrated-meeting-'+app.getVersion()+'-'+Date.now():project?'integrated-project-v05':prepared?'integrated-prepared-v04':'integrated-live-v04';
  const resultPath = path.join(out, evidence+'.json');
  const screenshotPath = path.join(out, evidence+'.png');
  const inputTexts = meeting?['请你自我介绍一下。','来面试者请你自我介绍一下，讲讲你自己。','好，来来来讲讲解一下你的介绍一下你的简历上的第一个项目，就个多次人体。','什么？']:project?['请介绍一下仓储项目。','那你具体负责哪一块？','请介绍一下你在客服项目中负责的工作。']:['请问Python的列表和元组有什么区别？', '那如果我要频繁追加元素呢？'];
  const wavPaths = inputTexts.map(() => path.join(os.tmpdir(), `interviewdog-integrated-synthetic-${randomUUID()}.wav`));
  const started = performance.now(), deadline = started + 75000;
  const report = { test: 'Real application UI → CaptureSession → IPC → cloud ASR → QuestionCollector → cloud LLM → answer UI',
    date: new Date().toISOString(), inputTexts, passed: false, microphoneCaptured: false, desktopAudioCaptured: false,
    audioPlayedToSpeakers: false, syntheticAudioOnly: true, qaSeeded: prepared, testDataPath: dataPath,
    limitations: ['Synthetic injected MediaStream, not a Windows loopback or actual meeting test.',
      't0 estimates the last audible synthetic sample using a waveform threshold; graph and service delays remain included.',
      'One scripted conversation establishes integration only, not accuracy rates or latency percentiles.',
      'First sentence timing is a punctuation-based candidate; semantic quality is checked separately, not guaranteed by timing.'] };
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const js = code => {
    if (win.isDestroyed()) return Promise.reject(new Error('Test window closed'));
    return win.webContents.executeJavaScript(code, true);
  };
  let cleanupPromise;
  function cleanup() {
    if (cleanupPromise) return cleanupPromise;
    cleanupPromise = (async () => {
      if (!win.isDestroyed()) {
        try {
          report.cleanup = await Promise.race([js(`(async()=>{
            document.getElementById('audio-end')?.click();
            if(document.getElementById('end-dialog')?.open)document.getElementById('end-confirm').click();
            await Promise.allSettled([window.assistant.invoke('asr:stop'),window.assistant.invoke('answer:cancel')]);
            return await window.__integratedLive?.cleanup();
          })()`), sleep(700)]) || {explicitCleanupTimedOut:true,windowTeardownWillReleaseResources:true};
        } catch { /* window teardown still releases media */ }
      }
      for (const file of wavPaths) fs.rmSync(file, { force: true });
      report.durationMs = Math.round(performance.now() - started);
      fs.mkdirSync(out, { recursive: true });
      fs.writeFileSync(resultPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
      console.log(JSON.stringify({ integratedCheck: report.passed ? 'passed' : 'failed', failureCode: report.failureCode, artifact: resultPath }));
      app.quit();
    })();
    return cleanupPromise;
  }
  const guard = setTimeout(() => { report.failureCode = 'INTEGRATED_TIMEOUT_75S'; cleanup(); }, 75000);
  async function waitFor(expression, description) {
    while (performance.now() < deadline - 1000) {
      if (await js(expression)) return;
      const failure = await js(`(()=>{const kind=document.getElementById('answer-kind')?.textContent;const state=document.getElementById('asr-status')?.textContent||'';return kind==='未完成'||state.includes('异常')||state.includes('识别未就绪');})()`);
      if (failure) throw Object.assign(new Error(description), { code: 'VISIBLE_SERVICE_FAILURE' });
      await sleep(80);
    }
    throw Object.assign(new Error(description), { code: 'INTEGRATED_TIMEOUT_75S' });
  }
  try {
    if (!process.argv.includes('--integrated-check')) throw Object.assign(new Error('Isolated mode required'), { code: 'ISOLATED_MODE_REQUIRED' });
    const profiles = store.listProfiles();
    if (!profiles.length || profiles.some(profile => store.listQA(profile.id).length || store.listDocuments(profile.id).length || store.listHistory(profile.id).length)) {
      throw Object.assign(new Error('Test profile must be empty'), { code: 'NONEMPTY_TEST_PROFILE' });
    }
    report.emptyProfileVerified = true;
    const docs=project?[
      ['仓储项目','仓储项目用于核对仓库的账面数量和实物数量。我本人负责库存对账，每天比对出入库流水并交付差异清单。'],
      ['客服项目','客服项目用于把客户请求分给合适的处理人。我本人负责工单分派，按问题分类安排处理组。']
    ].map(([title,text])=>store.saveDocument({profileId:profiles[0].id,title,text,format:'txt'})):[];
    if(project)report.syntheticDocuments=docs.map(d=>({id:d.id,title:d.title}));
    if(meeting)store.saveDocument({profileId:profiles[0].id,title:'模拟练习简历',text:'我是练习学生，第一个项目是库存对账工具，我负责核对出入库流水。',format:'txt'});
    const preparedText='列表可变，元组不可变。在需要修改集合内容时我通常选列表。';
    if(prepared)store.saveQA({profileId:profiles[0].id,question:'Python 的列表和元组有什么区别',answer:preparedText});
    await waitFor('document.body.dataset.ready === "true"', 'Renderer initialization');
    await js("document.getElementById('enter-meeting').click()");
    await waitFor("document.body.dataset.sessionState==='ready'", 'Meeting prepared before device start');
    const synthesisScript = `
      $ErrorActionPreference = 'Stop'
      [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
      Add-Type -AssemblyName System.Speech
      $testSpeech = New-Object System.Speech.Synthesis.SpeechSynthesizer
      try {
        $voice = $testSpeech.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -like 'zh-*' } | Select-Object -First 1
        if (-not $voice) { throw 'Chinese synthetic test voice unavailable' }
        $testSpeech.SelectVoice($voice.VoiceInfo.Name)
        $format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(32000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
        foreach($turn in (ConvertFrom-Json $env:INTEGRATED_TEST_INPUTS)){
          $testSpeech.SetOutputToWaveFile($turn.file, $format)
          $testSpeech.Speak($turn.text)
          $testSpeech.SetOutputToNull()
        }
        @{voice=$voice.VoiceInfo.Name;culture=$voice.VoiceInfo.Culture.Name} | ConvertTo-Json -Compress
      } finally { $testSpeech.Dispose() }
    `;
    report.synthesis = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(synthesisScript, 'utf16le').toString('base64')],
      { encoding: 'utf8', windowsHide: true, timeout: 15000, env: { ...process.env, INTEGRATED_TEST_INPUTS: JSON.stringify(inputTexts.map((text,i)=>({text,file:wavPaths[i]}))) }, stdio: ['ignore', 'pipe', 'pipe'] }).trim());
    const wavs = wavPaths.map(file => fs.readFileSync(file));
    report.syntheticWavSHA256 = wavs.map(wav => createHash('sha256').update(wav).digest('hex'));
    await js(`(async()=>{
      const context=new AudioContext({sampleRate:16000});
      const buffers=await Promise.all(${JSON.stringify(wavs.map(wav=>wav.toString('base64')))}.map(encoded=>
        context.decodeAudioData(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer)));
      const destination=context.createMediaStreamDestination(),sources=[];
      const originals={},clones=[],unsubscribers=[];
      const data={clock:'renderer-performance',events:[],deviceRequests:[],transcripts:[],answerEvents:[],turns:[],
        firstFrameAt:null,asrReadyAt:null};
      let active=null;
      for(const method of ['getDisplayMedia','getUserMedia']){
        originals[method]=Object.getOwnPropertyDescriptor(navigator.mediaDevices,method);
        Object.defineProperty(navigator.mediaDevices,method,{configurable:true,value:async()=>{
          data.deviceRequests.push({method,at:performance.now()});
          const clone=destination.stream.clone();clones.push(clone);return clone;
        }});
      }
      unsubscribers.push(window.assistant.on('asr:status',event=>{
        data.events.push({event:'asr:'+event.state,at:performance.now(),source:event.source,code:event.code,format:event.format,diagnostics:event.diagnostics});
        if(event.state==='ready')data.asrReadyAt??=performance.now();
      }));
      unsubscribers.push(window.assistant.on('asr:transcript',event=>{
        data.transcripts.push({at:performance.now(),text:event.text,isFinal:event.isFinal,source:event.source,segmentId:event.segmentId,revision:event.revision});
      }));
      unsubscribers.push(window.assistant.on('answer:event',event=>{
        const now=performance.now();
        data.answerEvents.push({status:event.status,decision:event.decision,at:now,characters:event.text?.length||0});
        if(active&&event.status==='done')active.answerDoneAt=now;
      }));
      const observer=new MutationObserver(()=>{
        if(document.getElementById('system-ready').textContent==='已收到音频')data.firstFrameAt??=performance.now();
      });observer.observe(document.getElementById('system-ready'),{childList:true,subtree:true,characterData:true});
      const answerNode=document.getElementById('answer');
      const answerObserver=new MutationObserver(()=>{
        if(!active||document.querySelectorAll('#question-list button').length!==data.turns.length||!document.getElementById('answer-question').textContent.trim()||
            !['回答中','回答完成'].includes(document.getElementById('answer-kind').textContent))return;
        const text=answerNode.textContent.trim();if(!text)return;
        active.firstAppendAt??=performance.now();
        const sentence=text.match(/^[\\s\\S]*?[。！？!?]/);
        if(sentence&&!active.firstSentence){active.firstSentence=sentence[0];active.firstSentenceCandidateAt=performance.now();}
      });answerObserver.observe(answerNode,{childList:true,characterData:true,subtree:true});
      window.__integratedLive={data,
        async play(i){
          await context.resume();const lead=0.1,buffer=buffers[i];
          let lastAudible=0;
          for(let channel=0;channel<buffer.numberOfChannels;channel++){
            const samples=buffer.getChannelData(channel);
            for(let j=0;j<samples.length;j++)if(Math.abs(samples[j])>=0.005)lastAudible=Math.max(lastAudible,j);
          }
          const start=performance.now()+lead*1000;
          active={playbackStartAt:start,estimatedSpeechEndAt:start+lastAudible/buffer.sampleRate*1000,
            firstAppendAt:null,firstSentenceCandidateAt:null,answerDoneAt:null};
          data.turns.push(active);
          const source=context.createBufferSource();sources.push(source);source.buffer=buffer;source.connect(destination);
          source.start(context.currentTime+lead);return true;
        },
        async cleanup(){
          answerObserver.disconnect();observer.disconnect();unsubscribers.forEach(fn=>fn());
          for(const method of ['getDisplayMedia','getUserMedia']){
            if(originals[method])Object.defineProperty(navigator.mediaDevices,method,originals[method]);
            else delete navigator.mediaDevices[method];
          }
          for(const source of sources){try{source.stop();}catch{}source.disconnect();}
          for(const stream of [...clones,destination.stream])for(const track of stream.getTracks())track.stop();
          await context.close();return {syntheticContextClosed:context.state==='closed',
            syntheticTracksStopped:[...clones,destination.stream].every(stream=>stream.getTracks().every(track=>track.readyState==='ended')),
            testMediaOverridesRemoved:true};
        }
      };
      await context.resume();
      document.getElementById('source-system').checked=true;
      document.getElementById('source-mic').checked=false;
      document.getElementById('auto-question').checked=true;
      document.getElementById('followup').checked=true;
      data.startClickedAt=performance.now();document.getElementById('audio-start').click();
    })()`);
    await waitFor('window.__integratedLive.data.firstFrameAt!==null && window.__integratedLive.data.asrReadyAt!==null', 'Synthetic capture and real ASR readiness');
    report.ui=[];
    for(let i=0;i<inputTexts.length;i++){
      await js(`window.__integratedLive.play(${i})`);
      if(meeting&&i===3){
        await waitFor("window.__integratedLive.data.transcripts.some(t=>t.isFinal&&t.at>=window.__integratedLive.data.turns[3].playbackStartAt&&t.text.includes('什么'))",'Final transcription of standalone clarification');
        await sleep(1800);
        report.finalQuestionCount=await js("document.querySelectorAll('#question-list button').length");
        break;
      }
      await waitFor(`window.__integratedLive.data.turns[${i}].answerDoneAt!==null && document.getElementById('answer-kind').textContent==='回答完成' && document.querySelectorAll('#question-list button').length===${i+1}`, 'Automatic answer '+(i+1));
      report.ui.push(await js(`({question:document.getElementById('answer-question').textContent,answer:document.getElementById('answer').textContent,timingLabel:document.getElementById('timing').textContent})`));
    }
    report.trace = await js('structuredClone(window.__integratedLive.data)');
    const trace=report.trace;
    const recognized=meeting?[q=>q.includes('介绍'),q=>q.includes('介绍'),q=>q.includes('项目')]:project?[q=>q.includes('仓储'),q=>q.includes('负责')&&!/仓储|客服/.test(q),q=>q.includes('客服')]:
      [q=>q.includes('列表')&&q.includes('元组'),q=>q.includes('追加')];
    report.timingsMs = trace.turns.slice(0,recognized.length).map((turn,i)=>{
      const final=trace.transcripts.find(e=>e.at>=turn.playbackStartAt&&e.at<turn.answerDoneAt&&e.isFinal&&
        recognized[i](e.text));
      const sinceEnd=when=>when==null?null:Math.round(when-turn.estimatedSpeechEndAt);
      return {turn:i+1,finalASRAfterEstimatedSpeechEnd:sinceEnd(final?.at),firstDataAfterEstimatedSpeechEnd:sinceEnd(turn.firstAppendAt),
        firstSentenceCandidateAfterEstimatedSpeechEnd:sinceEnd(turn.firstSentenceCandidateAt),answerDoneAfterEstimatedSpeechEnd:sinceEnd(turn.answerDoneAt)};
    });
    const [first,second]=report.ui,starts=trace.answerEvents.filter(e=>e.status==='start'),history=store.listHistory(profiles[0].id);
    const citations=report.ui.map(ui=>history.find(row=>row.question===ui.question&&row.answer===ui.answer)?.citations||[]);
    let projectChecks;
    if(project){
      const expected=[docs[0],docs[0],docs[1]];
      report.citationTitles=citations.map(items=>items.map(item=>item.title));
      projectChecks={allQuestionsRecognized:report.ui.every((ui,i)=>recognized[i](ui.question)),
        correctExclusiveCitations:citations.every((items,i)=>items.length>0&&items.every(item=>item.sourceId===expected[i].id)),
        warehouseIntro:/仓储|仓库|库存/.test(first.answer)&&!/工单分派/.test(first.answer),
        followupUsesWarehouseRole:/库存.{0,8}对账|对账.{0,8}库存|库存.{0,10}核对|核对.{0,10}库存/.test(second.answer)&&!/工单|客服/.test(second.answer),
        switchUsesSupportRole:/工单.{0,10}(?:分派|分配|派发)|(?:分派|分配|派发).{0,10}工单/.test(report.ui[2].answer)&&!/库存|仓储/.test(report.ui[2].answer)};
    }
    const answerCount=meeting?3:inputTexts.length;
    if(meeting)report.historyTimings=report.ui.map(ui=>{
      const row=history.find(item=>item.question===ui.question&&item.answer===ui.answer);
      const displayed=ui.timingLabel.match(/到首句\s+([\d.]+)\s*秒/);
      return {firstSentenceMs:row?.firstSentenceMs??null,displayedSeconds:displayed?Number(displayed[1]):null,
        sameMeeting:!!row?.sessionId&&row.sessionId===history[0]?.sessionId};
    });
    const meetingChecks=meeting?{threeSpokenPrompts:report.ui.every((ui,i)=>recognized[i](ui.question)),
      introductionsUseResume:[first,second].every(ui=>/库存|对账/.test(ui.answer)&&/出入库|流水/.test(ui.answer)&&!/没有.{0,5}(?:简历|资料)|缺少.{0,5}(?:信息|资料)/.test(ui.answer)),
      allCiteResume:citations.every(items=>items.some(item=>item.title==='模拟练习简历'&&/出入库流水/.test(item.text))),
      isolatedWhatIgnored:report.finalQuestionCount===3,allAutomatic:history.every(row=>row.submission?.kind==='voice-auto'),
      savedTimingMatchesDisplay:report.historyTimings.every(t=>t.sameMeeting&&Number.isSafeInteger(t.firstSentenceMs)&&t.displayedSeconds!==null&&Math.abs(t.displayedSeconds*1000-t.firstSentenceMs)<=5.01),
      projectAnswerGrounded:report.ui[2].answer.startsWith('第一个项目是库存对账工具，我负责核对出入库流水。')&&
        !/整理差异|定位差异|差异清单|提升.{0,4}%/.test(report.ui[2].answer)}:null;
    report.checks = { ...(meetingChecks||projectChecks||{firstQuestionRecognized:/列表/.test(first.question)&&/元组/.test(first.question),
      firstAnswerExplainsDifference:/列表/.test(first.answer)&&/元组/.test(first.answer)&&/可变|修改/.test(first.answer)&&/不可变|不能修改|无法修改|不可修改/.test(first.answer),
      secondQuestionIsElliptical:/追加/.test(second.question)&&!/列表|元组|Python/i.test(second.question),
      secondAnswerResolvesFollowup:/列表|\blist\b/i.test(second.answer)&&/append/i.test(second.answer)}),
      separateTurnTiming:report.timingsMs.every(t=>Object.entries(t).every(([key,value])=>key==='turn'||(Number.isFinite(value)&&value>=0))),
      expectedAnswerRoutes:starts.length===answerCount&&(meeting?starts.every(e=>e.decision==='direct'):(prepared?starts[0].decision==='direct'&&first.answer===preparedText:starts[0].decision!=='direct')&&starts.slice(1).every(e=>e.decision!=='direct')),
      syntheticSystemOnly:trace.deviceRequests.length===1&&trace.deviceRequests[0].method==='getDisplayMedia',
      historySaved:history.length===answerCount&&history.every(row=>row.source==='system')&&report.ui.every(ui=>history.some(row=>row.question===ui.question&&row.answer===ui.answer)) };
    report.passed=Object.values(report.checks).every(Boolean);
    if(!report.passed)report.failureCode='INTEGRATION_ASSERTION_FAILED';
    fs.mkdirSync(out,{recursive:true});
    fs.writeFileSync(screenshotPath,(await win.webContents.capturePage()).toPNG());
    report.applicationScreenshot=screenshotPath;
  } catch(error) {
    report.failureCode=/^[A-Z0-9_]{1,64}$/.test(error.code||'')?error.code:'INTEGRATED_CHECK_FAILED';
    if(!win.isDestroyed()){
      try{report.failureUI=await js(`({kind:document.getElementById('answer-kind')?.textContent,notice:document.getElementById('notice')?.textContent,asr:document.getElementById('asr-status')?.textContent,audio:document.getElementById('audio-status')?.textContent,trace:window.__integratedLive?.data})`);}catch{}
      try{fs.mkdirSync(out,{recursive:true});fs.writeFileSync(screenshotPath,(await win.webContents.capturePage()).toPNG());report.applicationScreenshot=screenshotPath;}catch{}
    }
  } finally {
    clearTimeout(guard);
    await cleanup();
  }
};
