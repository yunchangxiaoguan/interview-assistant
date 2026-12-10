'use strict';
// electron dialect-check.cjs: real Windows UI and IPC, synthetic frames and service.
// --live sends only one generated speech sample to the configured Beijing workspace.
const assert=require('node:assert/strict');
const {app,net}=require('electron');
const asr=require('./asr.cjs');
const {setTimeout:sleep}=require('node:timers/promises');

if(process.argv.includes('--live')){
  app.whenReady().then(async()=>{
    const {pcm,synthesis}=await require('./asr-live-check.cjs').syntheticFixture(false);
    const text=await asr.recognizeDialectSentence({apiKey:process.env.DASHSCOPE_API_KEY,url:process.env.DASHSCOPE_BASE_URL,
      pcm,signal:new AbortController().signal,fetchFn:(url,options)=>net.fetch(url,options)});
    console.log(JSON.stringify({sample:'Windows TTS',culture:synthesis.culture,text}));
    assert.match(text,/python/i);app.exit(0);
  }).catch(e=>{console.error(e.message);app.exit(1);});
}else{
  process.env.DASHSCOPE_API_KEY='synthetic';process.env.DASHSCOPE_BASE_URL='https://ws-test.cn-beijing.maas.aliyuncs.com';
  process.argv.push('--self-test');
  const streams=[],uploads=[];
  asr.createASR=options=>({
    start(identity){streams.push({options,identity,frames:[]});this.stream=streams.at(-1);},
    sendFrame(frame){this.stream.frames.push(frame);},stop(){this.stream.stopped=true;return true;}
  });
  const recognize=asr.recognizeDialectSentence;
  asr.recognizeDialectSentence=options=>recognize({...options,fetchFn:async(_url,request)=>{
    const data=JSON.parse(request.body).input.messages[0].content[0].input_audio.data;
    uploads.push(Buffer.from(data.split(',')[1],'base64').subarray(44));
    return uploads.length===2?new Response('',{status:403}):Response.json({output:{text:'合成重听结果'}});
  }});
  require('./smoke.cjs').run=async({win,store})=>{
    const js=code=>win.webContents.executeJavaScript(code,true);
    const el=id=>'document.getElementById('+JSON.stringify(id)+')';
    const click=id=>js('(()=>{const e='+el(id)+';if(!e.checkVisibility()||e.disabled)throw Error("Unavailable: "+e.id);e.click()})()');
    async function wait(check,label){
      const until=Date.now()+6000;while(Date.now()<until){if(await check())return;await sleep(25);}throw Error('Timed out: '+label);
    }
    const status=()=>js(el('dialect-status')+'.textContent');
    const transcript=()=>js(el('transcripts')+'.textContent');
    try{
      await wait(()=>js('document.body.dataset.ready==="true"'),'UI ready');
      await js(`import('./capture-session.js').then(({CaptureSession})=>{CaptureSession.prototype._open=async function(source){
        window.testAudio=this;this.sources[source]={state:'ready',firstFrame:true,level:0.03};
      }})`);
      await click('enter-meeting');await click('review-offline');
      assert.match(await status(),/仅本地录音/);assert.equal(await js(el('dialect-retry')+'.disabled'),true);
      await click('review-offline');await click('auto-question');await click('audio-start');
      await wait(()=>js('document.body.dataset.sessionState==="running"'),'recording');
      await wait(()=>streams.length===2,'both regular streams');
      const source=streams.find(s=>s.identity.source==='system'),mic=streams.find(s=>s.identity.source==='mic');
      async function frames(sequence,value){
        await js(`for(const [source,value] of [['system',${value}],['mic',-17]]){
          testAudio.onFrame({sessionId:testAudio.sessionId,generation:testAudio.generation,source,sequence:${sequence},
            captureStartMs:${1000+sequence*100},sampleRate:16000,channels:1,validSamples:1600,format:'pcm_s16le',data:new Int16Array(1600).fill(value).buffer});
        }`);
        await wait(()=>source.frames.length===sequence+1&&mic.frames.length===sequence+1,'continuous audio');
      }
      const final=(stream,id,start,end)=>stream.options.onTranscript({...stream.identity,segmentId:id,revision:1,
        text:'合成问题'+id,isFinal:true,sourceCaptureStartMs:1000,providerStartMs:start,providerEndMs:end});
      await frames(0,100);final(mic,'mic',0,100);await frames(1,200);
      assert.equal(uploads.length,0);
      await click('dialect-retry');final(source,'first',25,175);
      await wait(async()=>(await transcript()).includes('口音重听 · 合成重听结果'),'first sentence retried');
      assert.match(await transcript(),/合成问题first/);
      const expected=Buffer.concat([Buffer.from(new Int16Array(1200).fill(100).buffer),Buffer.from(new Int16Array(1200).fill(200).buffer)]);
      assert.deepEqual(uploads[0],expected);
      await frames(2,300);final(source,'second',200,300);
      await wait(async()=>(await status()).includes('second'),'second target');
      assert.equal(uploads.length,1);await click('dialect-retry');
      await wait(async()=>(await status()).includes('模型权限'),'failure surfaced');
      await click('dialect-retry');await wait(async()=>(await status()).includes('重听完成'),'retry succeeds');
      await frames(3,400);assert.equal(source.stopped,undefined);assert.equal(mic.stopped,undefined);
      assert.equal(streams.length,2);assert.equal(uploads.length,3);
      await click('leave-meeting');await click('end-confirm');
      await wait(()=>js('document.body.dataset.sessionState==="outside"'),'leave meeting');
      const owner=store.listProfiles()[0].id,id=store.reviews.list(owner)[0].id;
      for(const [source,values] of [['system',[100,200,300,400]],['mic',[-17,-17,-17,-17]]]){
        const recorded=Buffer.from(store.reviews.clip(owner,id,source,0)).subarray(44);
        const expected=Buffer.concat(values.map(n=>Buffer.from(new Int16Array(1600).fill(n).buffer)));
        assert.notEqual(recorded.indexOf(expected),-1,'saved original '+source);
      }
      await click('enter-meeting');assert.match(await status(),/按一次/);
      await click('leave-meeting');delete process.env.DASHSCOPE_API_KEY;
      await js("document.querySelector('[data-page=settings]').click()");
      await wait(()=>js(el('asr-key-status')+".textContent.includes('尚未配置')"),'reload settings');
      await js("document.querySelector('[data-page=prepare]').click()");await click('enter-meeting');
      assert.equal(await js(el('dialect-retry')+'.disabled'),true);assert.match(await status(),/密钥/);
      console.log('PASS: first sentence, exact system samples, independent recording and ASR, denied/retry, per-session reset');app.exit(0);
    }catch(e){console.error(e.stack);app.exit(1);}
  };
  require('./main.cjs');
}
