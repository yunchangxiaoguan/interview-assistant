'use strict';
// Run with electron . --self-test --continuity-check. The model streams use loopback HTTP.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');

exports.run = async ({app, win, store, settings}) => {
 const requests = new Map(), checks = [];
 const server = http.createServer(async (req,res) => {
  let body = '';
  for await(const chunk of req)body+=chunk;
  const {messages}=JSON.parse(body);
  const question=messages.at(-1).content.split('当前问题：').at(-1).trim();
  res.writeHead(200,{'Content-Type':'text/event-stream'});res.flushHeaders();
  requests.set(question,{messages,res});
 });
 const secrets=settings.secrets;
 const arg=process.argv.find(x=>x.startsWith('--self-test-output='));
 const out=arg?path.resolve(arg.slice('--self-test-output='.length)):path.join(app.isPackaged?app.getPath('userData'):path.join(__dirname,'artifacts'),'answer-continuity-check.json');
 const js=code=>win.webContents.executeJavaScript(code,true), q=JSON.stringify;
 const get=id=>`document.getElementById(${q(id)})`;
 const text=id=>js(`${get(id)}.textContent`);
 const click=id=>js(`(()=>{const b=${get(id)};if(!b?.checkVisibility()||b.disabled)throw Error('Unavailable: '+b?.id);b.click()})()`);
 const snapshot=()=>js('window.continuityEvents');
 const list=`[...document.querySelectorAll('#question-list button')]`;
 const titles=()=>js(`${list}.map(b=>b.title)`);
 const select=question=>js(`${list}.find(b=>b.title===${q(question)}).click()`);
 const phase=state=>wait(()=>js(`document.body.dataset.sessionState===${q(state)}`),state);
 const submit=(question,shortcut=false)=>js(`${get('question')}.value=${q(question)};${shortcut?`${get('question')}.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true}))`:`${get('ask')}.click()`}`);
 const answer=(content,kind)=>wait(async()=>await text('answer')===content&&await text('answer-kind')===kind,kind+' '+content);
 const stream=question=>wait(()=>requests.get(question),'model request '+question);
 const send=(request,content)=>request.res.write('data: '+q({choices:[{delta:{content}}]})+'\n\n');
 const done=request=>request.res.end('data: [DONE]\n\n');
 const late=(event,extra={})=>win.webContents.send('answer:event',{...event,status:'append',text:'迟到数据不能出现在任何答案中。',...extra});
 async function wait(check,label){
  const until=Date.now()+8000;
  while(Date.now()<until){const result=await check();if(result)return result;await sleep(30);}
  throw new Error('Timed out: '+label);
 }
 async function begin(){await click('enter-meeting');await phase('ready');await click('audio-start');await phase('running');}
 async function leave(){await click('leave-meeting');await click('end-confirm');await phase('outside');}
 const finish=(request,content)=>{send(request,content);done(request);};
 const previous=request=>request.messages.slice(1,-1);
 try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  settings.secrets=()=>({baseURL:`http://127.0.0.1:${server.address().port}`,model:'synthetic',apiKey:'synthetic'});
  await wait(()=>js('document.body.dataset.ready==="true"'),'renderer ready');
  assert.equal(store.listProfiles().length,1);
  const owner=store.listProfiles()[0].id, history=(profile=owner)=>store.listHistory(profile);
  assert.equal(history().length,0);
  await js("window.continuityEvents=[];window.assistant.on('answer:event',e=>window.continuityEvents.push(e));true");
  await click('session-manual');await begin();

  const a='合成链路题甲',b='合成链路题乙',c='合成顺序追问题丙';
  await submit(a);const first=await stream(a);send(first,'甲首段。');await answer('甲首段。','回答中');
  await click('pin-answer');await submit(b,true);const second=await stream(b);
  assert.deepEqual(previous(second),[{role:'user',content:a}]);
  send(second,'乙首段。');await select(b);await answer('乙首段。','回答中');
  await select(a);assert.equal(await js(`${get('pin-answer')}.checked`),true);
  send(second,'乙尾段。');done(second);
  const savedSecond=await wait(()=>history().find(row=>row.question===b),'second history');
  assert.deepEqual(history().map(row=>row.question),[b]);
  assert.equal(first.res.destroyed,false);
  assert.equal(await text('answer'),'甲首段。');
  await click('answer-latest');await answer('乙首段。乙尾段。','回答完成');
  assert.match(await text('timing'),/提交到首段数据 .* · 提交到完成 /);
  await select(a);finish(first,'甲尾段。');await answer('甲首段。甲尾段。','回答完成');
  assert.match(await text('timing'),/提交到首段数据 .* · 提交到完成 /);
  const [stillSecond,savedFirst]=history();assert.equal(stillSecond.requestId,savedSecond.requestId);
  assert.equal(savedFirst.question,a);assert.equal(savedFirst.sessionId,savedSecond.sessionId);assert.notEqual(savedFirst.requestId,savedSecond.requestId);
  assert.deepEqual((await snapshot()).filter(e=>e.status==='done').map(e=>e.requestId),[savedSecond.requestId,savedFirst.requestId]);
  await click('answer-latest');await submit(c);const followup=await stream(c);
  assert.deepEqual(previous(followup),[{role:'user',content:a},{role:'assistant',content:'甲首段。甲尾段。'},
   {role:'user',content:b},{role:'assistant',content:'乙首段。乙尾段。'}]);
  finish(followup,'丙完成。');await answer('丙完成。','回答完成');
  checks.push('甲乙交错，乙先完成。按题回看和固定正常，历史按请求分别保存，后续关联上文按甲乙提交顺序。');

  await click('clear-context');
  const citationQuestion='为什么需要混合检索';
  await submit(citationQuestion);finish(await stream(citationQuestion),'这是错误的来源声明，参考资料[99]。');
  const fallback=await wait(()=>history().find(row=>row.question===citationQuestion),'source-backed replacement');
  assert.equal(fallback.answerRoute,'本地资料参考');
  assert.deepEqual(fallback.citations.map(item=>item.sourceId),['common:22']);
  assert.ok(fallback.answer.includes(fallback.citations[0].text));
  assert.doesNotMatch(fallback.answer,/错误的来源|\[99\]/u);
  await answer(fallback.answer,'回答完成');
  checks.push('模型引用不存在的资料时，当前答案和历史自动替换为有原文依据的参考回答。');

  await click('clear-context');
  const clarify='那你具体负责哪一块？',projects=['仓储项目','客服项目'];
  for(const project of projects)store.saveQA({profileId:owner,question:clarify,answer:project+'合成职责。',conditions:{project}});
  await submit(clarify);await wait(()=>history().some(row=>row.question===clarify),'automatic project answer');
  const chosen=history().find(row=>row.question===clarify);
  assert.ok(projects.includes(chosen.conditions.project));assert.equal(chosen.answer,chosen.conditions.project+'合成职责。');
  const other='合成并行手动问题';await submit(other);const independent=await stream(other);send(independent,'并行草稿。');
  await answer('并行草稿。','回答中');await select(clarify);
  await answer(chosen.answer,'回答完成');assert.equal((await titles()).filter(title=>title===clarify).length,1);
  assert.equal(independent.res.destroyed,false);
  await click('answer-latest');await answer('并行草稿。','回答中');

  const extra='合成选择性取消题';await submit(extra);const stoppable=await stream(extra);
  send(stoppable,'将保留的部分。');await answer('将保留的部分。','回答中');
  const extraEvent=(await snapshot()).find(e=>e.text==='将保留的部分。');
  await click('answer-cancel');await answer('将保留的部分。','已停止');
  await wait(()=>stoppable.res.destroyed,'selected stream closes');late(extraEvent);
  assert.equal(independent.res.destroyed,false);assert.equal(history().some(row=>row.question===extra),false);
  await select(other);finish(independent,'并行尾段。');await answer('并行草稿。并行尾段。','回答完成');
  checks.push('项目自动选定后可回看原题。停止只影响选中的一题，部分输出保留，迟到片段被丢弃。');

  const ending='合成场次取消题';await submit(ending);const endStream=await stream(ending);await click('answer-latest');
  send(endStream,'本场最后一段。');await answer('本场最后一段。','回答中');
  const prior=(await snapshot()).find(e=>e.text==='本场最后一段。');
  await leave();await wait(()=>endStream.res.destroyed,'ending cancels remaining stream');
  await click('new-profile');await js(`${get('profile-name')}.value='合成新人物';${get('profile-form')}.requestSubmit()`);
  const newOwner=await wait(async()=>{const id=await js(`${get('profile')}.value`);return id&&id!==owner&&id;},'new profile');
  await wait(()=>js(`!${get('profile-dialog')}.open`),'profile dialog closed');
  assert.equal(history().some(row=>row.question===ending),false);assert.equal(history(newOwner).length,0);
  await js(`(async()=>{const {CaptureSession}=await import('./capture-session.js');CaptureSession.prototype.start=async function(){this.sessionId='synthetic-continuity-input';this.generation=1;this.state='capturing';this._status('Synthetic');};})()`);
  await click('session-manual');await click('enter-meeting');await phase('ready');
  if(await js(`${get('review-save')}.checked`))await click('review-save');
  await click('audio-start');await phase('running');assert.deepEqual(await titles(),[]);
  const transcript=(text,revision,end,segmentId='voice-turn')=>win.webContents.send('asr:transcript',{sessionId:'synthetic-continuity-input',generation:1,source:'system',segmentId,isFinal:true,text,revision,sourceCaptureStartMs:0,providerEndMs:end});
  const spoken='请讲讲合成语音甲的工作原理？',revised='请讲讲合成语音修订甲的工作原理？';
  transcript(spoken,1,0);const voice=await stream(spoken);send(voice,'首版语音部分。');await answer('首版语音部分。','回答中');
  const mainEvent=(await snapshot()).find(e=>e.text==='首版语音部分。');
  assert.notEqual(mainEvent.sessionId,prior.sessionId);assert.equal(mainEvent.profileId,newOwner);
  const current='合成语音旁路手动题';await submit(current);const manual=await stream(current);send(manual,'手动旁路内容。');await answer('手动旁路内容。','回答中');
  transcript(revised,2,await js('performance.now()'));const replacement=await stream(revised);
  await wait(()=>voice.res.destroyed,'voice revision cancels only original request');
  assert.equal(manual.res.destroyed,false);
  const manualId=(await snapshot()).find(e=>e.text==='手动旁路内容。').requestId;
  late(mainEvent);late(prior);late(mainEvent,{requestId:manualId,sessionId:prior.sessionId});late(mainEvent,{requestId:manualId,profileId:owner});
  assert.equal(await text('answer'),'手动旁路内容。');assert.deepEqual(await titles(),[revised,current]);
  await select(revised);send(replacement,'修订首句。');await answer('修订首句。','回答中');
  const time=await text('timing');assert.match(time,/到首句 /);
  const nextSpoken='为什么要检查合成语音乙的结果？';
  transcript(nextSpoken,1,0,'next-voice-turn');const nextVoice=await stream(nextSpoken);
  assert.equal(replacement.res.destroyed,false);
  await click('answer-latest');finish(nextVoice,'乙语音首句。');await answer('乙语音首句。','回答完成');
  const secondTime=await text('timing');
  const secondVoiceRow=await wait(()=>history(newOwner).find(row=>row.question===nextSpoken&&Number.isInteger(row.firstSentenceMs)&&row),'second voice history and timing');
  assert.ok(secondTime.includes('到首句 '+(secondVoiceRow.firstSentenceMs/1000).toFixed(2)+' 秒'));
  assert.equal(history(newOwner).some(row=>row.question===revised),false);
  await select(revised);
  finish(replacement,'修订尾段。');await answer('修订首句。修订尾段。','回答完成');
  const voiceRow=await wait(()=>history(newOwner).find(row=>row.question===revised&&Number.isInteger(row.firstSentenceMs)&&row),'revision history and timing');
  assert.equal(voiceRow.submission.segments[0].revision,2);assert.equal(voiceRow.submission.kind,'voice-auto');
  assert.ok(time.includes('到首句 '+(voiceRow.firstSentenceMs/1000).toFixed(2)+' 秒'));
  await select(current);finish(manual,'手动尾段。');await answer('手动旁路内容。手动尾段。','回答完成');
  assert.deepEqual(history(newOwner).map(row=>row.question),[nextSpoken,revised,current]);
  const input=get('question');
  const type=value=>js(`${input}.value=${q(value)};${input}.dispatchEvent(new Event('input'))`);
  const raw='请讲讲合成口音校验题？',corrected='请讲讲 reedies 的缓存过期策略。',otherRaw='为什么需要合成独立校验？';
  const pick=(words,label)=>js(`(()=>{
   const row=[...document.querySelectorAll('#transcripts .transcript')].find(n=>n.querySelector('div').textContent===${q(words)});
   [...row.querySelectorAll('button')].find(b=>b.textContent===${q(label)}).click();
  })()`);
  await type('我还没发的草稿');
  const refused='请讲讲合成草稿占用的问题？';
  transcript(refused,1,0,'occupied');
  await wait(()=>js(`${get('transcripts')}.textContent.includes(${q(refused)})`),'final transcript with edit action');
  await pick(refused,'改字后提问');
  assert.equal(await js(`${input}.value`),'我还没发的草稿');
  assert.match(await text('notice'),/草稿/);
  const normal=await stream(refused);finish(normal,'草稿占用时仍自动回答。');
  await wait(()=>history(newOwner).some(row=>row.question===refused),'occupied draft preserves normal automatic submission');
  assert.equal(await js(`${input}.value`),'我还没发的草稿');
  await type('');
  const queued='请讲讲已经排队的合成完整题？';
  transcript(queued,1,0,'queued');transcript(raw,1,0,'accent');
  await wait(()=>js(`${get('transcripts')}.textContent.includes(${q(raw)})`),'target segment is ready');
  await pick(raw,'改字后提问');
  assert.equal(await js(`${input}.value`),raw);assert.equal(await js(`document.activeElement===${input}`),true);
  await type(corrected);
  const priorQueued=await stream(queued);finish(priorQueued,'已排队题的回答。');
  transcript(raw+'修订',2,0,'accent');transcript(otherRaw,1,0,'independent');
  const separate=await stream(otherRaw);finish(separate,'独立回答。');
  await wait(()=>history(newOwner).some(row=>row.question===otherRaw),'independent auto answer during edit');
  assert.deepEqual((await titles()).filter(title=>title.startsWith(raw)),[]);
  assert.equal(await js(`${input}.value`),corrected);
  await pick(nextSpoken,'用这段提问');
  assert.equal(await js(`${input}.value`),corrected);
  await js(`${input}.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true}))`);
  const edited=await stream(corrected);await select(corrected);finish(edited,'改字后的回答。');await answer('改字后的回答。','回答完成');
  const editedRow=history(newOwner).find(row=>row.question===corrected);
  assert.deepEqual(editedRow.submission,{kind:'transcript-click',audioSource:'system',segments:[{segmentId:'accent',revision:1,text:raw}]});
  transcript(raw+'再修订',3,0,'accent');await sleep(1100);
  assert.equal((await titles()).filter(title=>title===corrected).length,1);
  assert.equal((await titles()).filter(title=>title.startsWith(raw)).length,0);
  const previousAnswer=history(newOwner).find(row=>row.question===refused);
  await pick(refused,'改字后提问');await type('旧题改字后单独发送');await click('ask');
  finish(await stream('旧题改字后单独发送'),'旧题核对后的新回答。');
  await wait(()=>history(newOwner).some(row=>row.answer==='旧题核对后的新回答。'),'new answer for an already answered transcript');
  assert.deepEqual(history(newOwner).find(row=>row.requestId===previousAnswer.requestId),previousAnswer);
  checks.push('输入框有草稿时，草稿保留且原题照常自动提交。成功改字时，已排队与随后到达的独立题照常提交。同题服务修订不重复提交。按钮及快捷键均发送核对后的文本，原始片段和同题旧答案保留。');
  await leave();
  checks.push('结束场次和切人物清除待写入请求。同一语音修订在原题位生成，手动流继续。两道语音题并发时各自的首句计时与 SQLite 记录一致。');

  fs.mkdirSync(path.dirname(out),{recursive:true});
  fs.writeFileSync(out,JSON.stringify({passed:true,checks,electron:process.versions.electron,completionOrder:[b,a],voiceFirstSentenceMs:[voiceRow.firstSentenceMs,secondVoiceRow.firstSentenceMs],scope:'Electron 渲染界面、IPC 和 SQLite；本机 SSE 替身与合成转写事件'},null,2)+'\n');
 }finally{
  settings.secrets=secrets;server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
 }
 app.quit();
};
