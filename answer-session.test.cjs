'use strict';
// Exercise the real main process handlers in Node. Only the Electron host and
// model transport are doubles. Each test owns an isolated SQLite database.
const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {setTimeout:sleep}=require('node:timers/promises');
const {openStore}=require('./knowledge.cjs');
const {entries}=require('./common-bank.cjs');
const {randomUUID}=require('node:crypto');

async function harness(t,saveTarget){
  const db=openStore(':memory:'); t.after(()=>db.close());
  const events=[],requests=[],handlers=new Map(),frame={};
  const wc={mainFrame:frame,on(){},send(topic,e){if(topic==='answer:event')events.push(e);}};
  const win={isDestroyed:()=>false,webContents:wc,on(){}};
  const app={setName(){},setAppUserModelId(){},on(){},commandLine:{hasSwitch:()=>true},
    getPath:()=>__dirname,requestSingleInstanceLock:()=>true,whenReady:()=>Promise.resolve()};
  const ipcMain={handle(name,fn){handlers.set(name,fn);},on(){}};
  const config={apiKey:'synthetic',model:'local',visionKey:'synthetic',visionBaseURL:'https://example.invalid',visionModel:'test'};
  const mockFetch=async(url,options)=>{
    const {messages}=JSON.parse(options.body);
    return new Promise(resolve=>requests.push({messages,resolve,signal:options.signal}));
  };
  const deps={
    electron:{app,ipcMain,globalShortcut:{register:()=>false},net:{fetch:mockFetch},dialog:{
      showErrorBox:(label,msg)=>assert.fail(msg),
      showSaveDialog:async()=>saveTarget?{filePath:saveTarget}:{canceled:true}
    }},
    './shortcut-window.cjs':{installBar({owner}){assert.equal(owner,win)}},
    './desktop.cjs':{createMainWindow:()=>win,openWindowOpacity:()=>null,installScreenshotHandlers:()=>({})},
    './capture-main.cjs':{installCapturePermissions(){}},
    './settings.cjs':{openSettings:()=>({get:()=>({keyConfigured:true}),secrets:()=>config})},
    './knowledge.cjs':{...require('./knowledge.cjs'),openStore:()=>db},
    './providers.cjs':{...require('./providers.cjs'),streamAnswer:options=>require('./providers.cjs').streamAnswer({...options,fetchFn:mockFetch})}
  };
  const source=readFileSync(require.resolve('./main.cjs'),'utf8');
  new Function('require','__dirname','process',source)(n=>deps[n]||require(n),__dirname,{platform:'win32',argv:[]});
  await sleep(0);
  const profileId=db.listProfiles()[0].id;
  const base={profileId,sessionId:'offline-integration'};
  const invoke=async(key,v)=>{
    const response=await handlers.get(key)({sender:wc,senderFrame:frame},v);
    assert.ok(response.ok,response.error);return response.value;
  };
  const start=(question,options={})=>invoke('answer:start',{...base,question,requestId:randomUUID(),submission:{kind:'manual'},...options});
  const history=()=>db.listHistory(profileId);
  return {db,events,requests,base,profileId,start,history,invoke};
}
const complete=(request,content,done=true)=>request.resolve(new Response('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n'+(done?'data: [DONE]\n\n':'')));
async function wait(fn){
  const deadline=Date.now()+3000;
  while(Date.now()<deadline){if(fn())return;await sleep(8);}
  assert.fail('Timeout: '+fn);
}
test('手册首题通过真实问答、历史和 TXT 导出处理器，试问不留记录，导出后单独删除历史',async t=>{
  const fs=require('node:fs'),path=require('node:path');
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'hm-manual-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const target=path.join(dir,'本场问答.txt');
  const {db,requests,base,profileId,start,history,invoke}=await harness(t,target);
  const question=entries.find(q=>q.id===22).question;
  db.saveQA({profileId,question,answer:'虚构个人原答，不能出现在公共练习。'});
  const trial=await invoke('answer:trial',{...base,usePersonal:false,question});
  assert.equal(trial.route,'公共题库快答');
  assert.equal(history().length,0);
  await start(question,{usePersonal:false});
  await wait(()=>history().length===1);
  const [row]=await invoke('history:list',profileId);
  assert.equal(row.citations[0].sourceId,'common:22');
  assert.equal(row.answer,trial.answer);
  assert.equal(row.submission.kind,'manual');
  assert.equal(requests.length,0);
  assert.equal((await invoke('review:export-qa',base)).file,target);
  const exported=readFileSync(target,'utf8');
  assert.ok(exported.includes(question)&&exported.includes(row.answer));
  assert.doesNotMatch(exported,/虚构个人原答/);
  await invoke('history:delete',{profileId,id:row.id});
  assert.equal(history().length,0);
  assert.equal(readFileSync(target,'utf8'),exported);
});

test('trial, in-flight switch and retry never transfer an old card to the next answer or change the first record',async t=>{
  const {db,requests,base,profileId,start,history,invoke}=await harness(t);
  const question='介绍一下你在云杉工单里做了什么。';
  const doc=db.saveDocument({profileId,title:'已确认项目卡 1：云杉工单',text:'我负责核对橙色标签。'});
  const trial=await invoke('answer:trial',{...base,usePersonal:false,question});
  assert.deepEqual(trial.items,[]);assert.equal(history().length,0);
  const first=await start(question,{usePersonal:true});
  await wait(()=>requests.length===1);
  assert.match(JSON.stringify(requests[0].messages),/橙色标签/);
  const second=await start(question,{usePersonal:false,conditions:{project:'云杉工单'},
    context:{...base,usePersonal:true,knowledgeRevision:first.routing.knowledgeRevision},
    previous:[{role:'assistant',content:'橙色标签'}]});
  await wait(()=>requests.length===2);
  assert.doesNotMatch(JSON.stringify(requests[1].messages),/橙色标签/);
  complete(requests[1],'我需要核对我的职责。');await wait(()=>history().length===1);
  complete(requests[0],'我负责核对橙色标签。');await wait(()=>history().length===2);
  const row=id=>history().find(r=>r.requestId===id);
  assert.equal(row(first.requestId).citations[0].sourceId,doc.id);
  assert.deepEqual(row(second.requestId).citations,[]);assert.deepEqual(row(second.requestId).conditions,{});
  assert.notEqual(first.requestId,second.requestId);
});
test('interrupted stream replaces a partial response once, while deliberate cancellation saves nothing',async t=>{
  const {requests,start,events,history,invoke}=await harness(t);
  const r=await start('你们当时退款成功率是多少？',{usePersonal:false});
  await wait(()=>requests.length===1);
  complete(requests[0],'尚未完成的半句',false);
  await wait(()=>events.some(e=>e.status==='done'));
  assert.deepEqual(events.map(e=>e.status),['start','append','replace','done']);
  assert.match(events.at(-1).offlineReason,/提前结束/);
  assert.equal(history().length,1);assert.equal(history()[0].requestId,r.requestId);
  assert.match(history()[0].answerRoute,/离线/);assert.doesNotMatch(history()[0].answer,/半句|\d+%/);
  const next=await start('现在继续想想合成场景',{usePersonal:false});
  await wait(()=>requests.length===2);
  await invoke('answer:cancel',{requestId:next.requestId});complete(requests[1],'已取消的文本');
  await sleep(20);assert.equal(history().length,1);assert.equal(events.at(-1).status,'cancelled');
});
test('automatic and clicked transcript retain original segments, image answer has no private citation, OCR has no history',async t=>{
  const {db,profileId,start,requests,events,history}=await harness(t);
  const q=entries.find(e=>e.id===22).question;
  db.saveQA({profileId,question:q,answer:'蓝松内部答复。'});
  const search=db.search;
  db.search=()=>assert.fail('unexpected private retrieval');
  for(const kind of ['voice-auto','transcript-click']){
    await start(q,{usePersonal:false,submission:{kind,audioSource:'system',segments:[{segmentId:kind,revision:1,text:q}]}});
    await wait(()=>history().some(row=>row.submission.kind===kind));
    const row=history().find(row=>row.submission.kind===kind);
    assert.equal(row.citations[0].sourceId,'common:22');assert.equal(row.submission.segments[0].text,q);
  }
  for(const mode of ['answer','recognize']){
    const id=await start(q,{usePersonal:true,mode,conditions:{project:'蓝松'},submission:{kind:'image'},images:['data:image/png;base64,AAAA']});
    await wait(()=>requests.length>0);const request=requests.shift();
    assert.doesNotMatch(JSON.stringify(request.messages),/蓝松/);complete(request,'合成图题。');
    await wait(()=>events.some(e=>e.requestId===id.requestId&&e.status==='done'));
  }
  db.search=search;
  assert.equal(history().length,3);assert.deepEqual(history().find(row=>row.source==='image').citations,[]);
});

test('公共题启停通过主进程同时改变试问和正式提问，记录仍保留题目提交时的原版',async t=>{
  const {db,base,profileId,start,history,invoke,requests}=await harness(t);
  const all=await invoke('common:list');
  const entry=all.find(row=>row.id===367),card=all.find(row=>row.id===1000001);
  assert.equal(card.followups.length,2);
  assert.equal((await invoke('common:themes')).length,63);
  assert.deepEqual(await invoke('common:paths'),require('./practice-paths.json'));
  const opts={...base,usePersonal:false,question:entry.question};
  const before=await invoke('answer:trial',opts);
  assert.equal(before.answer,entry.answer);
  await start(entry.question,{usePersonal:false});
  await wait(()=>history().length===1);
  assert.equal(requests.length,0);
  const twin=db.saveProfile({name:'另一位虚构同学'});
  await invoke('common:enable',{profileId,ids:[entry.id,card.id],enabled:false});
  assert.deepEqual(await invoke('common:disabled',profileId),[367,1000001]);
  assert.deepEqual(await invoke('common:disabled',twin.id),[]);
  const after=await invoke('answer:trial',opts);
  assert.equal(after.items.length,0);
  await start(entry.question,{usePersonal:false});
  await wait(()=>requests.length===1);
  assert.ok(!JSON.stringify(requests[0].messages).includes(entry.answer));
  complete(requests[0],'虚构模型的通用建议。');
  await wait(()=>history().length===2);
  const first=history().find(row=>row.answer===entry.answer);
  assert.equal(first.citations[0].sourceId,'common:367');
  assert.deepEqual(history().find(row=>row.id!==first.id).citations,[]);
  await invoke('common:enable',{profileId,ids:[entry.id],enabled:true});
  const local=await invoke('qa:save',{profileId,question:entry.question,answer:'先按来源区分进度。',aliases:[]});
  assert.equal((await invoke('answer:trial',{...opts,usePersonal:true})).answer,local.answer);
  await invoke('knowledge:enable',{profileId,kind:'qa',ids:[local.id],enabled:false});
  assert.equal((await invoke('answer:trial',{...opts,usePersonal:true})).answer,entry.answer);
});

test('local study uses all 153 signed-by-revision lesson parts and rejects stale, edited, cross-profile and disabled selections',async t=>{
  const {db,base,invoke,history,requests,profileId}=await harness(t);
  const cards=(await invoke('common:list')).filter(c=>c.kind==='knowledge');
  const other=db.saveProfile({name:'虚构乙'}).id;
  let n=0;
  for(const card of cards){
    const chain=[card,...(card.followups||[])];
    for(const [turn,part] of chain.entries()){
      const study={profileId,id:card.id,revision:card.studyRevision,turn};
      const input={...base,question:part.question,study};
      for(const usePersonal of [true,false]){
        const result=await invoke('answer:trial',{...input,usePersonal});
        assert.equal(result.answer,part.answer,card.id+'/'+turn);
        assert.equal(result.items[0].sourceId,'study:'+card.id+':'+turn);
        assert.deepEqual(result.studyParents,chain.slice(0,turn).map(p=>p.question));
      }
      n++;
    }
  }
  assert.equal(n,153);
  const card=cards.find(c=>c.id===1000043);
  const study={profileId,id:card.id,revision:card.studyRevision,turn:1};
  const question=card.followups[0].question;
  const trial=extra=>invoke('answer:trial',{...base,question,study,...extra});
  for(const extra of [{profileId:other},{question:question+'不要使用模型。'},{study:{...study,turn:2}},{study:{...study,revision:'old'}}])
    await assert.rejects(trial(extra),/已变化/);
  for(const extra of [{conditions:{technologyVersion:'2.0'}},{previous:[{role:'user',content:'只用英文。'}]}])
    assert.equal((await trial(extra)).studyParents,undefined);
  assert.equal((await trial({study:null})).studyParents,undefined);
  db.saveQA({profileId,question,answer:'核实过的个人表述。'});
  assert.equal((await trial({})).answer,'核实过的个人表述。');
  assert.equal((await trial({usePersonal:false})).answer,card.followups[0].answer);
  db.setCommonEnabled({profileId,ids:[card.id],enabled:false});
  await assert.rejects(trial({usePersonal:false}),/已停用/);
  assert.equal(history().length,0);assert.equal(requests.length,0);
});

test('a speech request cannot relabel itself as an image request',async t=>{
  const {start,requests,history}=await harness(t);
  const images=['data:image/png;base64,AAAA'];
  for(const submission of [undefined,{kind:'image'},{kind:'transcript-click',audioSource:'system',segments:[{segmentId:'s',revision:1,text:'怎么验证？'}]}])
    await assert.rejects(start('怎么验证？',{images,spoken:true,submission}),/提交方式与图片不一致/);
  assert.equal(history().length,0);assert.equal(requests.length,0);
});

test('an invalid duty cannot appear in stream events or history with a valid reference',async t=>{
  const {db,profileId,start,events,requests,history}=await harness(t);
  db.saveDocument({profileId,title:'已确认项目卡：1：青禾订单助手',text:'我只负责检索评测，没有参与审批。'});
  await start('你在青禾订单助手里做了什么？',{usePersonal:true});
  await wait(()=>requests.length>0);
  complete(requests[0],'我主导了退款审批，上线后成功率达到了99.9%。[1]');
  await wait(()=>events.some(e=>['done','citation-conflict'].includes(e.status)));
  assert.doesNotMatch(events.map(e=>e.text||'').join('')+JSON.stringify(history()),/我主导了退款审批|99\.9/);
});

test('服务还没有回应就已收到可说的首句，只请求一次，逐片回声消失，历史等于屏幕',async t=>{
 const {requests,start,events,history}=await harness(t);
 await start('什么是 RAG？',{usePersonal:false});
 await wait(()=>requests.length===1);
 const first=events.find(e=>e.status==='append');
 assert.match(first.text,/先找依据.*。$/);
 assert.equal(history().length,0);
 assert.match(requests[0].messages[0].content,/只续写/);
 const chunks=['RA','G就是检索增强','生成，先找依据，再让模型回答。','比如先检索公司公开的产品规范，','再根据规范回答。'];
 requests[0].resolve(new Response(chunks.map(content=>'data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n').join('')+'data: [DONE]\n\n'));
 await wait(()=>events.some(e=>e.status==='done'));
 assert.equal(requests.length,1);
 const visible=events.filter(e=>e.status==='append').map(e=>e.text).join('');
 assert.equal(visible,first.text+'\n'+chunks.slice(-2).join(''));
 assert.equal(history()[0].answer,visible);
});
test('断线只留下完整开头，停止生成不留半成品，切题互不覆盖',async t=>{
 const {requests,start,events,history,invoke}=await harness(t);
 const a=await start('什么是 RAG？',{usePersonal:false});
 const b=await start('什么是幂等？',{usePersonal:false});
 await wait(()=>requests.length===2);
 const first=id=>events.find(e=>e.requestId===id&&e.status==='append').text;
 assert.match(first(a.requestId),/RAG/);assert.match(first(b.requestId),/幂等/);
 await invoke('answer:cancel',{requestId:a.requestId});complete(requests[0],'取消后不得入库。');
 complete(requests[1],'这是一段不完整的解释',false);
 await wait(()=>events.some(e=>e.requestId===b.requestId&&e.status==='done'));
 assert.equal(history().length,1);assert.equal(history()[0].requestId,b.requestId);
 assert.equal(history()[0].answer,first(b.requestId));assert.match(history()[0].answerRoute,/云端未完成/);
 assert.equal(events.find(e=>e.status==='replace').text,first(b.requestId));
});
test('先显示开头也不能留下虚假引文或未经证实的本人主张',async t=>{
 const {requests,start,events,history}=await harness(t);
 await start('RAG 是什么？',{usePersonal:false});
 await wait(()=>requests.length===1);
 complete(requests[0],'根据材料[99]，我负责整个项目。');
 await wait(()=>events.some(e=>e.status==='citation-conflict'));
 assert.ok(events.some(e=>e.status==='append'&&e.text.includes('RAG')));
 assert.equal(events.some(e=>e.text?.includes('99')),false);assert.equal(history().length,0);
});
