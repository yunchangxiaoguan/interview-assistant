import { CaptureSession, enhanceQuietSystemFrame } from './capture-session.js';
import { projectDraft, resumeDrafts, trialSuggestions } from './preparation.js';
import { supportsOggOpus, createOggOpusEncoder } from './opus-transport.js';
import { spokenTopics } from './spoken-context.js';
import { QuestionCollector, isQuestion, isMicrophoneStatement, resolveSpeechTerms, uncertainSpeechTerm } from './questions.js';
const $=id=>document.getElementById(id), api=window.assistant;
let profileId, qaId=null, images=[], questionTimer;
let contextStart=0,imageRevision=0,inputRevision=0,currentView=null,selectedView=null;
let transcriptDraft=null, submittedInput='';
let meetingId, interruptedAudio=false, review=null, windowsReview=false;
const answerViews=[];
const answerRequests=new Map();
let phase='outside', manual=false, elapsed=0, runningSince=null, ticker, exitAfterEnd=false;
function paintClock(){
 const sec=Math.floor((elapsed+(runningSince===null?0:performance.now()-runningSince))/1000);
 $('session-clock').textContent=String(Math.floor(sec/60)).padStart(2,'0')+':'+String(sec%60).padStart(2,'0');
}
function setPhase(next){
 if(phase==='running'&&next!=='running'){elapsed+=performance.now()-runningSince;runningSince=null;clearInterval(ticker);}
 if(phase!=='running'&&next==='running'){runningSince=performance.now();ticker=setInterval(paintClock,250);}
 phase=next;for(const b of $('project-choices').children)b.disabled=next!=='running';document.body.dataset.sessionState=next;paintClock();
 $('session-label').textContent=({outside:'未开始',ready:'待开始',starting:'正在连接',running:'面试中',paused:'已暂停',ending:'正在结束',ended:'已结束'})[next];
 $('audio-start').hidden=next!=='ready';$('audio-start').disabled=next!=='ready';
 $('audio-pause').hidden=!['running','paused'].includes(next);$('audio-pause').disabled=$('audio-pause').hidden;
 const savingAudio=!!review&&!review.failed&&!manual;
 if(next==='paused'&&savingAudio)$('session-label').textContent='录音已暂停';
 $('audio-pause').textContent=next==='paused'?(savingAudio?'恢复录音':manual?'继续面试':'恢复采音'):(savingAudio?'暂停录音':'暂停');
 $('type-instead').hidden=next!=='paused'||!interruptedAudio;
 $('audio-end').hidden=!['running','paused','starting'].includes(next);$('audio-end').disabled=$('audio-end').hidden;
 for(const b of document.querySelectorAll('.tray-button')){
  b.disabled=['starting','ending'].includes(next);b.textContent=next==='running'?'暂停并收起':'收起到托盘';
 }
 $('leave-meeting').disabled=next==='ending';
 for(const id of ['ask','clear-context','capture-region','capture-screen'])$(id).disabled=next!=='running';
 $('recognize-images').disabled=next!=='running'||!images.length;
 $('answer-cancel').disabled=next!=='running'||!selectedView||selectedView.finished;
 $('question').disabled=next!=='running';
 for(const id of ['source-system','source-mic'])$(id).disabled=manual||next!=='ready';
 $('auto-question').disabled=manual||next==='ended';
 $('review-options').hidden=!windowsReview||manual;
 $('volume-mixer').hidden=!windowsReview||manual;
 $('review-save').disabled=next!=='ready'||manual;
 updateRecordingControls();
 $('review-now').hidden=next!=='ended'||!review;
 $('recording-now').hidden=next!=='ended'||!review?.hasAudio;
}
const questions=new QuestionCollector();
const transcriptNodes=new Map();
let speechContextSince=0;
const transcriptList=$('transcripts');
let hasNewTranscript=false;
function atLatestTranscript(){
 return transcriptList.scrollHeight-transcriptList.clientHeight-transcriptList.scrollTop<=2;
}
function updateTranscriptNavigation(){
 const latest=atLatestTranscript();
 // Keep the latest 100 segments plus any older rows still inside the viewport.
 const overflow=transcriptNodes.size-100;
 if(overflow>0){
  const viewport=transcriptList.getBoundingClientRect();
  for(const [key,node] of [...transcriptNodes].slice(0,overflow)){
   const row=node.getBoundingClientRect();
   if(!latest&&row.bottom>viewport.top&&row.top<viewport.bottom)continue;
   node.remove();
   transcriptNodes.delete(key);
  }
 }
 if(latest)hasNewTranscript=false;
 const button=$('transcript-latest');
 button.disabled=latest;
 const label=hasNewTranscript?'有新转写 · 回到最新 ↓':'回到最新转写 ↓';
 if(button.textContent!==label)button.textContent=label;
}
transcriptList.addEventListener('scroll',updateTranscriptNavigation);
new ResizeObserver(updateTranscriptNavigation).observe(transcriptList);
$('transcript-latest').onclick=()=>{
 transcriptList.focus({preventScroll:true});
 transcriptList.scrollTop=transcriptList.scrollHeight;
 updateTranscriptNavigation();
};
const answerSource=$('answer-source');
function submissionLabel(row){
 const kind=row.submission?.kind,source=row.submission?.audioSource;
 if(kind==='voice-auto')return '语音自动提交 · 系统声音';
 if(kind==='transcript-click')return '点击已确认转写 · '+(source==='mic'?'麦克风':'系统声音');
 if(kind==='manual')return '手动输入';
 if(kind==='image')return '图片';
 const legacy={system:'系统声音',mic:'麦克风',manual:'手动',image:'图片'}[row.source];
 return row.source?'旧记录 · 原来源：'+(legacy?legacy+'（'+row.source+'）':row.source)+' · 提交方式未知':'来源未知（旧记录未保存）';
}
function submissionDetails(submission){
 if(!submission?.segments?.length)return null;
 const details=document.createElement('details'),summary=document.createElement('summary'),list=document.createElement('ol');
 details.className='citations';summary.textContent='提交所用转写片段（按合并顺序）';
 for(const segment of submission.segments){const item=document.createElement('li'),meta=document.createElement('small'),content=document.createElement('pre');meta.textContent=`片段 ${segment.segmentId} · 修订 ${segment.revision}`;content.textContent=segment.text;item.append(meta,content);list.append(item);}
 details.append(summary,list);return details;
}
const notice=(text='')=>{$('notice').textContent=text;$('notice').hidden=!text;};
async function call(channel,value){const result=await api.invoke(channel,value);if(result?.ok===false)throw new Error(result.error);return result?.ok===true?result.value:result;}
function action(fn){return async event=>{try{await fn(event);}catch(e){notice(e.message);}};}
function button(text,fn){const b=document.createElement('button');b.textContent=text;b.onclick=action(fn);return b;}
function conditions(prefix='condition'){return Object.fromEntries([['project',$(prefix+'-project').value.trim()],['technologyVersion',$(prefix+'-version').value.trim()]].filter(([,v])=>v));}
function showPage(name){document.body.classList.toggle('meeting',name==='workspace');document.querySelectorAll('.page').forEach(e=>e.classList.toggle('active',e.id===name));document.querySelectorAll('.nav').forEach(e=>e.classList.toggle('active',e.dataset.page===name));$('page-title').textContent={prepare:'面试准备',workspace:'面试现场',knowledge:'知识库与问答',history:'面试记录',settings:'服务设置'}[name];}
document.querySelectorAll('.nav').forEach(b=>b.onclick=action(async()=>{if(phase!=='outside')return;notice();showPage(b.dataset.page);if(b.dataset.page==='knowledge')await refreshKnowledge();if(b.dataset.page==='history')await refreshHistory();if(b.dataset.page==='settings')await loadSettings();}));
async function refreshProfiles(selected=profileId){const profiles=await call('profiles:list');$('profile').replaceChildren();for(const p of profiles){const o=document.createElement('option');o.value=p.id;o.textContent=p.name;$('profile').append(o);}profileId=profiles.find(p=>p.id===selected)?.id || profiles[0]?.id;$('profile').value=profileId || '';syncPrepProfile();}
function syncPrepProfile(){$('prep-profile').textContent=$('profile').selectedOptions[0]?.textContent||'未选择人物';}
function finishView(view,kind){view.kind=kind;view.finished=true;answerRequests.delete(view.requestId);}
async function cancelAnswer(view){
 if(view){
  if(view.finished)return;
  finishView(view,'已停止');paintView();
  await call('answer:cancel',{requestId:view.requestId});
 }else{
  for(const pending of answerRequests.values())finishView(pending,'已停止');
  paintView();await call('answer:cancel');
 }
}
async function resetContext(){
 speechContextSince=performance.now();
 contextStart=answerViews.length;clearVoiceQuestions();
 await cancelAnswer();notice('已开始新话题，上方仍可回看最近答案。');
}
function clearMeeting(){
 speechContextSince=0;
 interruptedAudio=false;
 resetDialect();
 images=[];imageRevision++;renderImages();$('question').value='';transcriptDraft=null;submittedInput='';contextStart=0;
 transcriptNodes.clear();const empty=document.createElement('p');empty.id='transcript-empty';empty.className='muted';
 empty.textContent=manual?'仅手动输入，本场不采集或转写声音。':'开始后，对方的发言将出现在这里。';$('transcripts').replaceChildren(empty);
 updateTranscriptNavigation();
 for(const source of ['system','mic']){$(source+'-level').value=0;$(source+'-ready').textContent='未采集';}
 $('audio-status').textContent=manual?'手动输入 · 不采集声音':'未开始采集';$('asr-status').textContent=manual?'':'识别服务待连接';
 questions.clear();clearTimeout(questionTimer);answerRequests.clear();answerViews.length=0;currentView=selectedView=null;
 $('question-list').replaceChildren();$('pin-answer').checked=false;elapsed=0;paintView();
}
function clearPersonState(){clearMeeting();resetEditor();resetBulk(true);closeTrial();clearHistoryView();$('condition-project').value='';$('condition-version').value='';}
$('profile').onchange=action(async()=>{
 const selected=$('profile').value;
 clearHistoryView();closeTrial();resetEditor();resetBulk(true);$('knowledge-list').replaceChildren();
 await stopAudio();await resetContext();
 if(selected!==$('profile').value)return;
 clearPersonState();profileId=selected;syncPrepProfile();notice();await refreshKnowledge();await refreshHistory();
});
$('new-profile').onclick=()=>{$('profile-dialog').showModal();$('profile-name').focus();};$('profile-dismiss').onclick=()=>$('profile-dialog').close();
$('profile-form').onsubmit=action(async e=>{e.preventDefault();const name=$('profile-name').value.trim();if(!name)return;await stopAudio();await resetContext();clearPersonState();const p=await call('profiles:save',{name});await refreshProfiles(p.id);await refreshKnowledge();await refreshHistory();$('profile-dialog').close();$('profile-form').reset();});
function renderCitations(items=[],target=$('citations')){
 target.replaceChildren();
 for(const [i,item] of items.entries()){
  const d=document.createElement('details'),s=document.createElement('summary'),p=document.createElement('pre');
  s.textContent=`[${i+1}] ${item.title} · 资料版本 ${item.sourceRevision}`;p.textContent=item.text;d.append(s);
  if(item.location?.sourceName){
   const source=document.createElement('small');source.textContent='来源文件 '+item.location.sourceName;d.append(source);
  }
  d.append(p);target.append(d);
 }
}
function chooseView(view,fromList=false){
 if(fromList)$('pin-answer').checked=!!view&&view!==currentView;
 selectedView?.button.classList.remove('active');selectedView?.button.removeAttribute('aria-current');
 selectedView=view;
 if(view){view.button.classList.add('active');view.button.setAttribute('aria-current','true');view.button.scrollIntoView({block:'nearest'});}
 paintView();$('answer').closest('article').scrollTop=0;
}
function paintView(){const view=selectedView,index=view?.index??-1;
 $('answer-details').hidden=!view;
 if(answerSource._view!==view)$('answer-details').open=false;
 if(answerSource._view!==view||answerSource._submission!==view?.submission){answerSource.replaceChildren();if(view){answerSource.append(submissionLabel(view)+(view.voiceTurn?.revision>1?' · 题干已更新（第 '+view.voiceTurn.revision+' 版）':''));const details=submissionDetails(view.submission);if(details)answerSource.append(details);}answerSource._view=view;answerSource._submission=view?.submission;}
 $('pin-answer').disabled=!view;$('answer-cancel').disabled=phase!=='running'||!view||view.finished;
$('answer-prev').disabled=index<=0;$('answer-next').disabled=index<0||index===answerViews.length-1;$('answer-latest').disabled=!view||view===currentView;$('answer-position').textContent=view?`${index+1} / ${answerViews.length}`:'';$('answer-question').textContent=view?.question||'';$('answer').textContent=view?.text|| (view?(view.finished?'暂无回答内容。':'正在处理…'):phase==='ready'?'点击底部「开始面试」，开始本场。':phase==='ended'?'本场未提问。':'在下方输入问题，或听取系统声音。');$('answer-kind').textContent=view?.kind||'等待提问';$('timing').textContent=view?.timing||'';
 const chooser=$('project-choices'), choices=view?.choices;
 if(chooser._choices!==choices||chooser._view!==view){
  chooser._choices=choices;chooser._view=view;chooser.replaceChildren();
  for(const choice of choices||[])chooser.append(button(choice,()=>ask(view.question,'answer',view.speech,{view,project:choice})));
  chooser.hidden=!choices?.length;
 }
 for(const b of chooser.children)b.disabled=phase!=='running';
 $('answer-project').textContent=[view?.route,view?.project?'本题项目：'+view.project:''].filter(Boolean).join(' · ');
 if($('citations')._items!==view?.citations){renderCitations(view?.citations);$('citations')._items=view?.citations;}}
function selectAnswer(step){const index=selectedView?.index??-1;chooseView(answerViews[Math.max(0,Math.min(answerViews.length-1,index+step))]||null,true);}
$('answer-prev').onclick=()=>selectAnswer(-1);$('answer-next').onclick=()=>selectAnswer(1);$('answer-latest').onclick=()=>chooseView(currentView,true);
$('pin-answer').onchange=()=>{if(!$('pin-answer').checked)chooseView(currentView);};
document.addEventListener('keydown',event=>{
 if((event.ctrlKey || event.metaKey)&&!event.altKey&&!event.shiftKey&&event.key.toLowerCase()==='p'&&document.body.classList.contains('meeting')&&!document.querySelector('dialog[open]')){
  event.preventDefault();if(!event.repeat)$('pin-answer').click();
 }
});
function answerEvent(e){
 const view=answerRequests.get(e.requestId);
 if(!view||e.profileId!==profileId||e.sessionId!==meetingId)return;
 if(e.status==='clarify'){
  view.text=e.choices?.length?'这道题指的是哪个项目？选好后会继续回答原题。':'请在问题里写明项目名称，再发送。';
  view.choices=e.choices;finishView(view,'待确认项目');
 }
 if(e.status==='start'){view.project=e.project;view.route=e.route;view.citations=e.citations;view.kind=e.mode==='recognize'?'正在识别题干':e.decision==='direct'?'本地回答':'正在生成';}
 if(e.status==='append'){view.text+=e.text;view.kind=e.mode==='recognize'?'正在识别题干':'回答中';if(view.speechEnd!=null){
   const ms=Math.round(performance.now()-view.speechEnd),seconds=(ms/1000).toFixed(2);
   view.firstText??=seconds;
   if(!view.firstSentence&&/[。！？!?]|\.(?=\s|$)/u.test(view.text)){
    view.firstSentence=seconds;
    if(['voice-auto','transcript-click'].includes(view.submission.kind)){
     call('answer:first-sentence',{profileId:e.profileId,requestId:e.requestId,firstSentenceMs:ms})
      .catch(()=>{if(e.profileId===profileId&&e.sessionId===meetingId&&view===selectedView&&e.requestId===view.requestId)notice('首句耗时保存失败。');});
    }
   }
   view.timing='估计说完到首段 '+view.firstText+' 秒'+(view.firstSentence?' · 到首句 '+view.firstSentence+' 秒':'');
  }else view.timing=`提交到首段数据 ${(e.firstTokenMs/1000).toFixed(2)} 秒`;}
 if(e.status==='replace'){view.text=e.text;view.route=e.route;view.citations=e.citations;}
 if(e.status==='done'){
  view.completed=true;
  finishView(view,e.mode==='recognize'?'题干已识别':'回答完成');
  view.timing+=` · 提交到完成 ${(e.elapsedMs/1000).toFixed(2)} 秒`;
  if(e.mode==='recognize'&&view===currentView){
   if(view.imageRevision!==imageRevision)notice('图片已变更，本次题干仅供回看，请重新识别当前图片。');
   else if(!transcriptDraft&&view.inputRevision===inputRevision&&view.draft===$('question').value){$('question').value=view.text;submittedInput='';notice('题干已填入输入框。请核对或修正，再点击“发送”。');}
  }
 }
 if(e.status==='error'){
  finishView(view,'未完成');view.text||=e.message;
  if(view===selectedView)notice(e.message);
 }
 if(e.status==='citation-conflict'){view.text='回答引用与本题实际材料不一致。'+(view.citations?.length?'请展开下方原文核对，或重新提问。':'请重新提问。');finishView(view,'引用待核对');}
 if(e.status==='cancelled')finishView(view,'已停止');
 if(view===selectedView)paintView();
}
api.on('answer:event',answerEvent);
function latestQuestion(){return answerViews.findLast(view=>view.index>=contextStart&&view.mode==='answer');}
function recentQuestion(){const view=latestQuestion();return view&&performance.now()-view.askedAt<questions.followupTtlMs?view.question:'';}
function topicsBeforeQuestion(question,speech){
 if(!speech?.submission?.segments?.length||!$('followup').checked||speech.turn?.resetTopic)return [];
 const first=speech.submission.segments[0];
 const node=transcriptNodes.get(speech.submission.audioSource+':'+first.segmentId);
 const current=node?.finalSpeech;
 if(!current||current.generation!==audio.generation)return [];
 const lines=[...transcriptNodes.values()].map(item=>item.finalSpeech).filter(Boolean);
 return spokenTopics(question,lines,{start:current.start,generation:current.generation,since:speechContextSince});
}
function clearVoiceQuestions(){clearTimeout(questionTimer);questions.clear();}
function routingInput(view,linked){
 const earlier=answerViews.slice(view.contextStart,view.index);
 const latest=earlier.findLast(other=>other.mode==='answer'&&other.routing);
 const contextFloor=latest?.contextFloor??view.contextStart;
 const previous=linked?earlier.filter(other=>other.index>=contextFloor&&other.mode==='answer'&&(!other.finished||other.completed)).slice(-3).flatMap(other=>{
  const subject=other.routing?.topicQuestion||other.question,project=other.routing?.project;
  const messages=[{role:'user',content:project&&!subject.includes(project)?'关于'+project+'：'+subject:subject}];
  if(other.completed)messages.push({role:'assistant',content:other.text});
  return messages;
 }):[];
 return {contextFloor,previous,context:{profileId,knowledgeRevision:latest?.routing.knowledgeRevision,project:latest?.routing.project}};
}
function voiceView(turn){return turn&&answerViews.findLast(view=>view.index>=contextStart&&view.voiceTurn?.id===turn.id&&view.speech.generation===audio.generation);}
function hasInputDraft(){return !!$('question').value.trim()&&(!!transcriptDraft||$('question').value!==submittedInput);}
async function ask(text,mode='answer',speech=null,retry=null){
 if(retry&&(answerViews[retry.view.index]!==retry.view||!retry.view.choices?.includes(retry.project)))return;
 if(phase!=='running')throw new Error('请先开始或继续面试。');
 const input=mode==='recognize'?'识别图片题干':(typeof text==='string'?text:$('question').value).trim() || (images.length?'请先准确识别图片中的题目，再给出解答。':'');
 if(!input)throw new Error('请先输入问题或添加截图');
 const fromInput=text===undefined&&mode==='answer'&&!retry;
 if(fromInput&&transcriptDraft)speech=transcriptDraft;
 const decision=speech?.turn|| (speech&&!speech.reviewed&&!retry&&!images.length?resolveSpeechTerms(input,speech.termContext):null);
 const question=decision?.question||input;
 const automatic=speech?.submission?.kind==='voice-auto';
 const reuse=retry?.view||voiceView(speech?.turn);
 if(!speech&&!retry){clearTimeout(questionTimer);questions.discardIncomplete();}
 if(speech?.turn?.resetTopic&&!reuse){contextStart=answerViews.length;$('condition-project').value='';}
 const linked=reuse?.linked??(mode==='answer'&&$('followup').checked);
 const heardTopics=linked?topicsBeforeQuestion(question,speech):[];
 const parent=reuse?reuse.parent:linked?latestQuestion():null;
 const view=reuse||{index:answerViews.length,contextStart,linked,parent};
 const requestId=crypto.randomUUID(),owner=profileId,sessionId=meetingId;
 const requestImages=retry?[]:images.map(i=>i.dataUrl),baseConditions=reuse?.conditions||conditions();
 const confirmedProject=retry?.project;
 if(reuse&&!view.finished){
  answerRequests.delete(view.requestId);
  call('answer:cancel',{requestId:view.requestId}).catch(()=>{});
 }
 if(!reuse||view===selectedView)notice();
 Object.assign(view,{requestId,question,speech,voiceTurn:speech?.turn,speechEnd:confirmedProject||requestImages.length?null:speech?.end,askedAt:performance.now(),
  text:'',kind:'准备中',timing:'',firstText:null,firstSentence:null,citations:[],choices:null,project:null,route:null,routing:null,
  uncertainTerm:retry?view.uncertainTerm:uncertainSpeechTerm(decision?.choices),conditions:baseConditions,
  mode,imageRevision,inputRevision,draft:$('question').value,finished:false,completed:false,
  submission:requestImages.length?{kind:'image'}:speech?.submission||view.submission||{kind:'manual'}});
 if(!reuse){
  view.button=button('',()=>chooseView(view,true));const title=document.createElement('div'),source=document.createElement('small');source.className='muted';view.button.append(title,source);
  answerViews.push(view);$('question-list').append(view.button);
 }
 view.button.title=question;view.button.firstElementChild.textContent=question;view.button.querySelector('small').textContent=submissionLabel(view);
 if(!reuse)currentView=view;
 if(fromInput){submittedInput=$('question').value;transcriptDraft=null;}
 else if(speech&&!automatic&&!retry&&!hasInputDraft()){$('question').value=question;submittedInput=question;inputRevision++;}
 if(!reuse&&(!$('pin-answer').checked||!selectedView))chooseView(view);else paintView();
 answerRequests.set(requestId,view);
 view.routeReady=(async()=>{
  // A linked submission only waits for retrieval routing. Its answer stream starts independently.
  if(parent&&!view.routeInput)await parent.routeReady;
  if(!answerRequests.has(requestId))return;
  if(parent&&!reuse)view.conditions=conditions();
  const requestConditions=confirmedProject?{...view.conditions,project:confirmedProject}:view.conditions;
  const route=view.routeInput??=routingInput(view,linked);
  if(automatic&&!confirmedProject&&Number.isFinite(speech.end)&&speech.turn.segments.every(entry=>Number.isFinite(entry.receivedAt))){
   const submitted=performance.now(),confirmed=Math.max(...speech.turn.segments.map(entry=>entry.receivedAt));
   if(confirmed>=speech.end&&submitted>=confirmed)view.submission={...view.submission,
    asrMs:Math.round(confirmed-speech.end),submitWaitMs:Math.round(submitted-speech.end)-Math.round(confirmed-speech.end)};
  }
  try{
   const {routing}=await call('answer:start',{requestId,profileId:owner,sessionId,question,mode,submission:view.submission,
    uncertainTerm:view.uncertainTerm,heardTopics,confirmedProject,conditions:requestConditions,context:route.context,previous:route.previous,spoken:!!speech,images:requestImages});
   if(view.requestId!==requestId||owner!==profileId||sessionId!==meetingId||answerViews[view.index]!==view)return;
   if(view.finished&&!view.completed&&view.kind!=='待确认项目')return;
   view.routing=routing;view.contextFloor=routing.resetConversation?view.index:route.contextFloor;
   if(routing.topicChanged&&view.index>=contextStart&&view===answerViews.findLast(other=>other.mode==='answer'&&other.routing)&&
    $('condition-project').value.trim()===(view.conditions.project||''))$('condition-project').value=routing.project||'';
  }catch(e){
   if(!answerRequests.has(requestId))return;
   finishView(view,'未完成');view.text=e.message;
   if(view===selectedView){notice(e.message);paintView();}
  }
 })();
 await view.routeReady;
}
$('ask').onclick=action(()=>ask());$('answer-cancel').onclick=action(()=>cancelAnswer(selectedView));$('clear-context').onclick=action(resetContext);
$('question').addEventListener('input',()=>{inputRevision++;submittedInput='';if(!$('question').value.trim())transcriptDraft=null;});
$('question').onkeydown=event=>{if((event.ctrlKey || event.metaKey)&&event.key==='Enter'){event.preventDefault();action(()=>ask())();}};

function reviewEvent(kind, fields={}) {
 if(review && !review.failed) api.reviewEvent({sessionId:meetingId,ms:Math.max(0,performance.now()-review.origin),kind,...fields});
}
function reviewLabel(text) {
 $('review-indicator').hidden=false;$('review-indicator').textContent=text;
}
let dialectFrames=[], dialectTarget=null, dialectPending=null, dialectArmed=false, dialectKey=false;
function resetDialect(){
 dialectFrames=[];dialectTarget=null;dialectPending=null;dialectArmed=false;
}
function paintDialect(){
 const button=$('dialect-retry'), status=$('dialect-status');
 $('dialect-control').hidden=!windowsReview||manual;
 const reason=!$('source-system').checked?'请开启系统声音':$('review-save').checked&&$('review-offline').checked?'仅本地录音，口音重听不可用':
  !dialectKey?'请先配置百炼语音密钥':!['ready','starting','running'].includes(phase)?'开始或继续面试后可重听':
  review?.down?.has('system')?'系统声音转写已断开':review?.cloud===false?'系统声音转写尚未就绪':'';
 if(!$('source-system').checked||$('review-offline').checked)dialectArmed=false;
 button.disabled=!!reason||!!dialectPending||!!(dialectTarget&&!dialectTarget.pcm);
 button.textContent=dialectArmed?'取消重听':dialectTarget?'口音重听本句':'口音重听下一句';
 const excerpt=t=>'「'+t.text.slice(0,26)+(t.text.length>26?'…':'')+'」';
 status.textContent=reason||(dialectPending?'正在重听'+excerpt(dialectPending.t):dialectArmed?'等待下一句面试官转写确认后重听':!dialectTarget?'按一次，仅将下一句面试官音频发给百炼重听':
  (dialectTarget.result?'重听完成':dialectTarget.error||(!dialectTarget.pcm?'缺少完整句音频，无法重听':'最近一句'))+' '+excerpt(dialectTarget.t));
}
function rememberDialectSentence(t,node){
 if(dialectTarget&&t.providerStartMs<dialectTarget.t.providerStartMs&&t.segmentId!==dialectTarget.t.segmentId)return;
 const start=t.sourceCaptureStartMs+t.providerStartMs, samples=Math.round((t.providerEndMs-t.providerStartMs)*16);
 let pcm=null;
 if([t.sourceCaptureStartMs,t.providerStartMs,t.providerEndMs].every(Number.isFinite)&&samples>0&&samples<=90*16000){
  const bytes=new Uint8Array(samples*2);let filled=0;
  for(const frame of dialectFrames){
   const offset=Math.round((frame.captureStartMs-start)*16);
   const from=Math.max(0,-offset), to=Math.min(frame.validSamples,samples-offset);
   if(to<=from)continue;
   if(offset+from!==filled)break;
   bytes.set(new Uint8Array(frame.data,from*2,(to-from)*2),filled*2);filled+=to-from;
  }
  if(filled===samples)pcm=bytes;
 }
 dialectTarget={t,node,pcm};
 const armed=dialectArmed;dialectArmed=false;paintDialect();
 if(armed&&pcm)retryDialect();
}
$('dialect-retry').onclick=()=>{
 if(!dialectTarget){dialectArmed=!dialectArmed;paintDialect();return;}
 retryDialect();
};
async function retryDialect(){
 const target=dialectTarget;
 if($('dialect-retry').disabled||!target?.pcm)return;
 dialectPending=target;target.error='';paintDialect();
 try{
  const {t,node}=target;
  const text=await call('asr:dialect-sentence',{sessionId:t.sessionId,generation:t.generation,pcm:target.pcm});
  if(dialectPending!==target||audio.sessionId!==t.sessionId||audio.generation!==t.generation||!node.isConnected||node.dataset.revision!==String(t.revision))return;
  target.result=text;target.pcm=null;
  const alternative=document.createElement('div');alternative.textContent='口音重听 · '+text;
  node.append(alternative,button('用重听结果提问',()=>{
   if(phase!=='running'||audio.generation!==t.generation)throw new Error('本段面试已结束。');
   takeTranscript(node,t);
   return ask(text,'answer',{...voiceTiming(t),termContext:node.termContext,
    submission:transcriptSubmission('transcript-click','system',[{...t,segmentId:t.segmentId+':dialect',text}])});
  }));
 }catch(e){
  target.error=e.message;
  if(dialectPending===target&&target!==dialectTarget&&target.node.isConnected){
   const error=document.createElement('small');error.textContent=e.message;target.node.append(error);
  }
 }
 finally{if(dialectPending===target){dialectPending=null;paintDialect();}}
}
function updateRecordingControls(){
 const save=windowsReview&&!manual&&$('review-save').checked;
 $('quiet-boost-control').hidden=!windowsReview||manual;
 const boost=$('quiet-boost');
 const available=$('source-system').checked&&!(save&&$('review-offline').checked);
 boost.disabled=!available;
 paintDialect();
 $('quiet-boost-status').textContent=!available?'当前未使用系统声音转写':boost.checked?'自动 · 转写时放大偏小的系统声音':'已关闭 · 按原音量转写';
 $('review-offline').disabled=phase!=='ready'||!save;
 $('audio-start').textContent=save?'双方已同意，开始录音':'开始面试';
 $('review-start-note').textContent=save
   ? ($('review-offline').checked?'本场仅在本机录音。':'所选声音将发给百炼转写。')+'结束后按音源保存原始 WAV，可从面试记录打开。请先取得双方同意。'
   : '所选声音用于实时转写，本场仅保留已完成的问答记录。';
}
$('review-save').onchange=()=>{if(!$('review-save').checked)$('review-offline').checked=false;updateRecordingControls();};
$('review-offline').onchange=updateRecordingControls;
$('volume-mixer').onclick=action(()=>call('audio:open-volume-mixer'));
$('quiet-boost').onchange=updateRecordingControls;
$('source-system').addEventListener('change',updateRecordingControls);
api.on('review:error',v=>{
 if(!review || v.sessionId!==meetingId)return;
 review.failed=true;reviewLabel(v.message+'。结束后仍可导出已保存的部分。');
});
function noTranscription(reason){
 review.cloud=false;review.startupFrames=null;closeEncoders();
 resetDialect();paintDialect();
 $('asr-status').textContent=reason;
 reviewEvent('event',{text:reason});
}
function finishRecordedASR(){
 const sessionId=audio.sessionId,generation=audio.generation;
 return new Promise(resolve=>{
  const off=api.on('asr:drained',packet=>{
   if(packet.sessionId===sessionId&&packet.generation===generation)done(packet.ok);
  });
  const timer=setTimeout(()=>done(false),4500);
  function done(ok){clearTimeout(timer);off();resolve(ok);}
  call('asr:finish',{sessionId,generation}).catch(()=>done(false));
 });
}
const encoders=new Map();
function closeEncoders(){for(const encoder of encoders.values())encoder.close();encoders.clear();}
function sendSpeechFrame(frame){
 if(windowsReview&&frame.source==='system'){
  dialectFrames.push(frame);
  if(dialectFrames.length>901)dialectFrames.shift();
 }
 if(windowsReview&&$('quiet-boost').checked)frame=enhanceQuietSystemFrame(frame);
 if(review){
  if(!review.firstSequence.has(frame.source))review.firstSequence.set(frame.source,frame.sequence);
  frame={...frame,sequence:frame.sequence-review.firstSequence.get(frame.source)};
 }
 const encoder=encoders.get(frame.source);
 if(!encoder){api.audioFrame(frame);return;}
 if(frame.validSamples<1600){
  const padded=new Uint8Array(3200);padded.set(new Uint8Array(frame.data));
  frame={...frame,validSamples:1600,data:padded.buffer};
 }
 encoder.write(frame);
}
let usePCM=false, savedASRModel;
const audio=new CaptureSession({beforeCapture:async identity=>{
 paintDialect();
 if(review){
  review.cloud=false;review.lastState='preparing';review.down=new Set();review.firstSequence=new Map();
  review.finishing=null;review.missingDevices.clear();review.startupFrames=new Map();
  if($('review-offline').checked){noTranscription('本段仅本地录音，未开启转写');return;}
 }
 $('asr-status').textContent=savedASRModel ? '正在连接语音识别 · '+savedASRModel.label : '正在连接语音识别…';
 closeEncoders();
 let format='pcm';
 if(!usePCM && savedASRModel?.preferredFormat!=='pcm' && savedASRModel?.formats.includes('opus') && await supportsOggOpus()){
   if(audio.generation!==identity.generation||audio.state!=='preparing')throw Error('声音采集已取消');
   try{
     for(const source of identity.sources){
       const encoder=createOggOpusEncoder({onFrame:frame=>{
         if(audio.generation===frame.generation&&audio.sessionId===frame.sessionId&&encoders.get(source)===encoder)api.audioFrame(frame);
       },onError:()=>{
         if(encoders.get(source)!==encoder)return;
         usePCM=true;
         if(review&&!review.failed){noTranscription('语音编码中断，本地录音继续。可暂停后点击「恢复录音」重连转写。');call('asr:stop').catch(()=>{});return;}
         notice('语音压缩暂时不可用，点击「恢复采音」将使用原始音频。');audio.pause().catch(()=>{});
       }});
       encoders.set(source,encoder);
     }
     format='opus';
   }catch{closeEncoders();usePCM=true;}
 }
 if(audio.sessionId!==identity.sessionId||audio.generation!==identity.generation||audio.state!=='preparing')throw Error('声音采集已取消');
 const connecting=call('asr:start',{...identity,format}).then(result=>{
  if(!result.ready)throw new Error('识别连接已取消');
 });
 if(!review){await connecting;return;}
 const recording=review;
 const current=()=>review===recording && audio.sessionId===identity.sessionId &&
   audio.generation===identity.generation && ['preparing','capturing'].includes(audio.state);
 reviewEvent('event',{text:'正在连接转写服务'});
 connecting.then(()=>{
  if(current()){
   review.cloud=true;paintDialect();
   for(const [source,frames] of review.startupFrames||[]){
    if(frames[0]?.sequence>0)reviewEvent('event',{text:(source==='system'?'系统声音':'麦克风')+'转写连接前的部分声音仅保存在录音中'});
    for(const frame of frames)sendSpeechFrame(frame);
   }
   review.startupFrames=null;reviewEvent('event',{text:'转写连接已就绪'});
  }
 }).catch(e=>{
  if(current())noTranscription('未连接转写服务，本段仅录音。'+e.message);
 });
},onFrame:frame=>{
 if(review){
  reviewEvent('pcm',{source:frame.source,ms:Math.max(0,frame.captureStartMs-review.origin),quiet:audio.sources[frame.source]?.level<0.003,data:frame.data});
  if(review.down.has(frame.source))return;
  if(!review.cloud){
   if(review.startupFrames){
    const frames=review.startupFrames.get(frame.source)||[];
    // Up to 600 ms per source keeps the handshake overlap within the ASR upload budget.
    if(frames.length===6)frames.shift();
    frames.push(frame);review.startupFrames.set(frame.source,frames);
   }
   return;
  }
 }
 sendSpeechFrame(frame);
},onStatus:s=>{
 if(review && s.state!==review.lastState){
  review.lastState=s.state;
  const message={capturing:'开始接收选中的音源',paused:'录制暂停',ended:'停止采音',error:'采音中断：'+s.message}[s.state];
  if(message){
   reviewEvent('event',{text:message});
   if(!review.failed)reviewLabel(s.state==='paused'?'录音已暂停，点击「恢复录音」继续本场。':s.state==='error'?'录音已暂停。请检查设备与权限，然后点击「恢复录音」。':'本场已开启录制 · '+message);
  }
 }
 $('audio-status').textContent=s.message || ({capturing:'正在采集',preparing:'正在准备',paused:'已暂停',ended:'已结束'}[s.state]||s.state);
 for(const source of ['system','mic']){
  const state=s.sources[source],lost=state?.state==='device-lost';
  $(source+'-level').value=state?.level||0;$(source+'-ready').textContent=lost?'设备不可用':state?.firstFrame?'已收到音频':state?.state==='waiting-first-frame'?'等待首帧':'未采集';
  if(lost&&review&&!review.missingDevices.has(source)){
   review.missingDevices.add(source);const msg=(source==='system'?'系统声音':'麦克风')+'不可用，本段缺少该路录音与转写。';
   reviewEvent('event',{text:msg});notice(msg);
  }
 }
 if(!manual&&['starting','running','paused'].includes(phase)){
  if(s.state==='capturing'&&phase==='starting'){setPhase('running');paintView();scheduleVoiceQuestion();}
  if(['paused','error'].includes(s.state)&&phase!=='paused'){setPhase('paused');if(s.state==='error')notice(s.message||'音频采集失败，请检查设备与权限。');}
 }
 if(['paused','ended','error'].includes(s.state)){
  resetDialect();paintDialect();
  closeEncoders();clearTimeout(questionTimer);questions.clear();
  if(review&&s.state!=='error'){
   const recording=review;
   recording.finishing??=finishRecordedASR().then(ok=>{
    if(!ok&&review===recording&&recording.cloud)reviewEvent('event',{text:'服务未确认最后一段转写，请结合录音核对'});
   });
  }else call('asr:stop').catch(()=>{});
  if(!interruptedAudio)cancelAnswer().catch(()=>{});
 }
}});
async function flushRecordingFrames(){
 if(!review||audio.state!=='capturing')return;
 await audio.flushTail();
 await Promise.race([Promise.allSettled([...encoders.values()].map(e=>e.flush())),new Promise(resolve=>setTimeout(resolve,500))]);
}
async function stopAudio(){
 clearTimeout(questionTimer);questions.clear();await flushRecordingFrames();await audio.end();
 if(review?.finishing)await review.finishing;else await call('asr:stop');
}
$('enter-meeting').onclick=()=>{
 if(phase!=='outside'||!profileId)return;
 meetingId=crypto.randomUUID();review=null;
 $('review-save').checked=windowsReview;$('review-offline').checked=false;$('review-indicator').hidden=true;
 if(windowsReview){$('source-system').checked=true;$('source-mic').checked=true;}
 manual=$('session-manual').checked;clearMeeting();notice();showPage('workspace');setPhase('ready');paintView();$('audio-start').focus();
};
async function startMeeting(){
 const resuming=phase==='paused';
 if(!resuming&&phase!=='ready')return;
 notice();
 if(manual){setPhase('running');paintView();$('question').focus();return;}
 if(!resuming&&!$('source-system').checked&&!$('source-mic').checked)throw new Error('请至少选择一种声音来源，或返回准备页勾选「仅手动输入问题」。');
 setPhase('starting');
 try{
  if(resuming&&review?.finishing){await review.finishing;if(phase!=='starting')return;}
  if(!resuming && windowsReview && $('review-save').checked){
   const id=meetingId, origin=performance.now();
   await call('review:begin',{profileId,sessionId:id,consent:true,selected:['system','mic'].filter(s=>$('source-'+s).checked)});
   if(phase!=='starting'||meetingId!==id){await call('review:finish',{sessionId:id,ms:0});return;}
   review={origin,down:new Set(),missingDevices:new Set()};reviewLabel('本场已开启录制 · 等待音源');
  }
  if(resuming&&audio.state==='paused')await audio.resume();
 else await audio.start({system:$('source-system').checked,mic:$('source-mic').checked,keepAvailable:!!review,rawMic:!!review});}
 catch(e){if(phase==='starting')setPhase(resuming?'paused':'ready');throw e;}
 if(phase==='running')interruptedAudio=false;
}
$('type-instead').onclick=action(async()=>{
 if(phase!=='paused'||!interruptedAudio)return;
 const sameMeeting=meetingId;
 await audio.end();if(phase!=='paused'||sameMeeting!==meetingId)return;
 manual=true;interruptedAudio=false;notice();setPhase('running');$('audio-status').textContent='本场已改用手动输入';$('asr-status').textContent='已停止语音连接';paintView();$('question').focus();
});
$('audio-start').onclick=action(startMeeting);
async function pauseMeeting(){
 if(phase!=='running')return;
 if(manual){setPhase('paused');await cancelAnswer();}else{await flushRecordingFrames();if(phase==='running')await audio.pause();}
}
$('audio-pause').onclick=action(()=>phase==='paused'?startMeeting():pauseMeeting());
function leaveMeeting(){
 setPhase('outside');clearMeeting();notice();showPage('prepare');$('enter-meeting').focus();
}
function requestEnd(leave){
 if(!['running','paused','starting'].includes(phase))return;
 exitAfterEnd=leave;$('end-dialog').showModal();
}
$('audio-end').onclick=()=>requestEnd(false);
$('leave-meeting').onclick=()=>{if(['ready','ended'].includes(phase))leaveMeeting();else requestEnd(true);};
$('end-dismiss').onclick=()=>$('end-dialog').close();
$('end-confirm').onclick=action(async()=>{
 if(!['running','paused','starting'].includes(phase))return;
 setPhase('ending');$('end-dialog').close();
 try{await cancelAnswer();}finally{
  try{if(!manual)await stopAudio();}finally{
   try{if(review){
    const saved=await call('review:finish',{sessionId:meetingId,ms:performance.now()-review.origin});
    const tracks=saved?.tracks || (review.failed ? (await call('review:detail',{profileId,sessionId:meetingId})).tracks : []);
    review.hasAudio=tracks.length>0;
    if(!review.failed)reviewLabel(saved?.filesReady?'已保存原始 WAV（'+saved.tracks.map(s=>reviewSources[s]).join('、')+'），可从面试记录打开。':saved?.fileError?'音频已保留，WAV 写入失败。请检查磁盘空间与权限，再从面试记录打开原始录音。':'本场未收到可保存的音频。');
   }}
   finally{setPhase('ended');paintView();if(exitAfterEnd)leaveMeeting();else $('leave-meeting').focus();}
  }
 }
});
api.on('asr:status',s=>{
 if(manual||s.sessionId!==audio.sessionId||s.generation!==audio.generation)return;
 const source=s.source==='mic'?'麦克风':'系统声音';
 $('asr-status').textContent=source+'识别：'+({ready:'已连接',connecting:'连接中',stopped:'已停止',error:'异常'}[s.state]||s.state)+' · '+(s.model||savedASRModel?.label||'语音服务');
 if(s.state!=='error'||!['starting','running'].includes(phase))return;
 if(review&&!review.failed){
  review.down.add(s.source);paintDialect();reviewEvent('event',{text:source+'转写中断，本地录音继续'});
  notice('转写中断，本地录音继续。可暂停后点击「恢复录音」重连转写。');return;
 }
 interruptedAudio=true;notice((s.message||'识别连接失败')+'。点「恢复采音」重新连接，也可在本场改用打字。');
 audio.pause().catch(()=>{});
});
function voiceTiming(t){
 const end=Number.isFinite(t.sourceCaptureStartMs)&&t.sourceCaptureStartMs>=0&&Number.isFinite(t.providerEndMs)&&t.providerEndMs>=0?t.sourceCaptureStartMs+t.providerEndMs:null;
 return {end:end!==null&&end>=0&&end<=performance.now()?end:null};
}
function transcriptSubmission(kind,audioSource,segments){return {kind,audioSource,segments:segments.map(({segmentId,revision,text})=>({segmentId,revision,text}))};}
function takeTranscript(node,t){
 node.manuallyHandled=true;
 if(t.source!=='system'||t.generation!==audio.generation)return;
 if(questions.pending.delete(t.segmentId)){
  questions.pendingSince=questions.pending.values().next().value?.receivedAt??null;
  scheduleVoiceQuestion();
 }
 // Further speech is a new turn after the user has taken over this one.
 if(questions.lastTurn?.segments.some(segment=>segment.segmentId===t.segmentId))questions.lastTurn=null;
}
function submitVoiceQuestion(){
 if(phase!=='running'||!$('auto-question').checked||images.length)return;
 const pending=questions.pending.size;
 const text=questions.flush(undefined,recentQuestion());
 if(!text){if(questions.pending.size<pending)scheduleVoiceQuestion();return;}
 const turn=questions.lastTurn;
 const segments=turn.segments.map(({segmentId,revision,rawText})=>({segmentId,revision,text:rawText}));
 const ends=turn.segments.map(entry=>entry.speechEnd);
 const end=ends.every(Number.isFinite)?Math.max(...ends):null;
 action(()=>ask(text,'answer',{end,turn,generation:audio.generation,submission:transcriptSubmission('voice-auto','system',segments)}))().finally(scheduleVoiceQuestion);
}
function scheduleVoiceQuestion(){
 clearTimeout(questionTimer);
 if(phase!=='running'||!$('auto-question').checked||images.length)return;
 const wait=questions.waitMs();
 if(wait!==null)questionTimer=setTimeout(submitVoiceQuestion,wait);
}
$('auto-question').onchange=clearVoiceQuestions;
api.on('asr:transcript',t=>{
 if(review && t.isFinal && t.sessionId===audio.sessionId && t.generation===audio.generation && ['starting','running','paused','ending'].includes(phase)){
  const timed=Number.isFinite(t.sourceCaptureStartMs)&&Number.isFinite(t.providerStartMs);
  reviewEvent('text',{source:t.source,segment:t.segmentId,revision:t.revision,text:t.text,
   ms:Math.max(0,(timed?t.sourceCaptureStartMs+t.providerStartMs:performance.now())-review.origin),
   question:t.source==='system' && isQuestion(t.text,true)});
 }
 // System audio can already produce transcripts while the microphone is still opening.
 if(!['starting','running'].includes(phase)||!['preparing','capturing'].includes(audio.state)||t.sessionId!==audio.sessionId||t.generation!==audio.generation)return;
 const followLatest=atLatestTranscript();
 $('transcript-empty')?.remove();
 const key=t.source+':'+t.segmentId;
 let node=transcriptNodes.get(key);
 if(!node){
  node=document.createElement('div');
  node.className='transcript';
  node.dataset.source=t.source;
  node.append(document.createElement('small'),document.createElement('div'));
  transcriptNodes.set(key,node);
  transcriptList.append(node);
 }
 const [label,content]=node.children;
 label.textContent=(t.source==='mic'?'我的麦克风':'系统声音')+(t.isFinal?' · 已确认':' · 识别中');
 content.textContent=t.text;
 while(node.lastChild!==content)node.lastChild.remove();
 if(t.isFinal){
  const start=t.sourceCaptureStartMs+t.providerStartMs,end=voiceTiming(t).end;
  if(Number.isFinite(start)&&Number.isFinite(end)&&start<=end){
   node.finalSpeech={generation:t.generation,start,end,text:t.text.slice(0,2000)};
   if(questions.startsNewTopic(t))speechContextSince=Math.max(speechContextSince,start);
  }
  node.dataset.revision=String(t.revision);
  if(windowsReview&&t.source==='system')rememberDialectSentence(t,node);
  // An older transcript belongs to the topic heard at the time, even if clicked later.
  node.termContext ??= recentQuestion();
  const speech={...voiceTiming(t),termContext:node.termContext,submission:transcriptSubmission('transcript-click',t.source,[t])};
  if(t.source!=='mic'||!isMicrophoneStatement(t.text))node.append(button('用这段提问',()=>{
   if(phase!=='running')throw new Error('请先开始或继续面试。');
   takeTranscript(node,t);
   return ask(t.text,'answer',speech);
  }));
  node.append(button('改字后提问',()=>{
   if(phase!=='running')throw new Error('请先开始或继续面试。');
   const input=$('question');
   if(hasInputDraft()){notice('输入框里还有草稿。请先发送或清空草稿，再选这段转写。');input.focus();return;}
   transcriptDraft={...speech,reviewed:true};
   input.value=t.text;inputRevision++;input.focus();
   takeTranscript(node,t);
   notice('已把这段转写放入输入框。核对或改字后，点击“发送”。');
  }));
 }
 if(followLatest)transcriptList.scrollTop=transcriptList.scrollHeight;
 else if(t.isFinal)hasNewTranscript=true;
 updateTranscriptNavigation();
 if(node.manuallyHandled||!$('auto-question').checked||images.length||t.source!=='system')return;
 if(!questions.segments.has(t.segmentId)&&answerViews.some(view=>view.speech?.generation===t.generation&&
  view.voiceTurn?.segments.some(segment=>segment.segmentId===t.segmentId)))return;
 const spokenView=voiceView(questions.lastTurn);
 const reviseSubmitted=!!spokenView&&(!spokenView.finished||!!spokenView.uncertainTerm);
 const result=questions.accept(t,undefined,{reviseSubmitted,speechEnd:t.isFinal?voiceTiming(t).end:null});
 if(result.discarded)notice('转写片段过长，已停止自动提交；请从右侧选段或手动整理问题。');
 if(result.correction&&!result.pending)notice('上一段转写已修订，当前答案保留；可在右侧点击“用这段提问”重新回答。');
 if(result.pending!==undefined&&phase==='running')scheduleVoiceQuestion();
});

function renderImages(){$('images').replaceChildren();$('recognize-images').disabled=phase!=='running'||!images.length;images.forEach((image,index)=>{const box=document.createElement('div');box.className='image-item';const img=document.createElement('img');img.src=image.dataUrl;img.alt=`待提交截图 ${index+1}`;img.tabIndex=0;img.onclick=()=>{$('image-preview').src=image.dataUrl;$('image-dialog').showModal();};img.onkeydown=e=>{if(e.key==='Enter')img.click();};const controls=document.createElement('div');controls.className='image-tools';const left=button('←',()=>{[images[index-1],images[index]]=[images[index],images[index-1]];imageRevision++;renderImages();});left.disabled=index===0;left.title='向前移动';const right=button('→',()=>{[images[index+1],images[index]]=[images[index],images[index+1]];imageRevision++;renderImages();});right.disabled=index===images.length-1;right.title='向后移动';controls.append(left,right,button('移除',()=>{images.splice(index,1);imageRevision++;renderImages();}));box.append(img,controls);$('images').append(box);});}
$('recognize-images').onclick=action(()=>ask(undefined,'recognize'));$('image-close').onclick=()=>{$('image-dialog').close();$('image-preview').removeAttribute('src');};
api.on('capture:result',image=>{if(phase!=='running'){notice('截图未加入。请在本场面试进行时使用截图提问。');return;}if(images.length>=4){notice('最多保留4张截图，请先移除一张。');return;}images.push(image);imageRevision++;questions.clear();clearTimeout(questionTimer);renderImages();notice('截图已在本地预览；点击“仅识别题干”或“发送”后才发送给图像服务。');});
api.on('capture:cancelled',()=>notice('截图已取消，未上传。'));api.on('capture:error',e=>notice(e.safeMessage||e.message||'截图失败，请重试'));
async function capture(mode){const result=await call('capture:start',{displayId:$('display').value,mode});if(result.status==='busy')notice('已有框选正在进行，请完成或按 Esc 取消。');if(result.status==='error')throw new Error('截图无法开始：'+result.code);}
$('capture-region').onclick=action(()=>capture('region'));$('capture-screen').onclick=action(()=>capture('screen'));

function resetEditor(){qaId=null;$('qa-form').reset();$('doc-form').reset();closeDrafts();$('editor-title').textContent='新建问答对';}
function loadQAEditor(item){
 qaId=item;
 const title=item.id?'编辑问答':'核对问答草稿';
 $('editor-title').textContent=item.conditions?.role?title+' · 角色：'+item.conditions.role:title;
 $('qa-question').value=item.question||'';$('qa-answer').value=item.answer||'';
 $('qa-project').value=item.conditions?.project||'';$('qa-version').value=item.conditions?.technologyVersion||'';
 $('qa-aliases').value=(item.aliases||[]).join('\n');$('qa-confirm').checked=item.aliasesConfirmed===true;
}
$('reset-editor').onclick=resetEditor;
async function refreshKnowledge(){if(!profileId)return;const owner=profileId;const [docs,qa]=await Promise.all([call('documents:list',owner),call('qa:list',owner)]);if(owner!==profileId||owner!==$('profile').value)return;$('knowledge-list').replaceChildren();
 for(const item of [...qa,...docs]){const record=document.createElement('div');record.className='record';const title=document.createElement('strong'),meta=document.createElement('small'),text=document.createElement('p');title.textContent=item.question||item.title;meta.textContent=` · ${item.question?'问答':'资料'} · 版本 ${item.revision}`;text.textContent=(item.answer||item.text).slice(0,170);record.append(title,meta,text);
 if(item.question)record.append(button('编辑',()=>loadQAEditor(item)));
 if(!item.question)record.append(button(item.title.startsWith('已确认')?'核对和修改':'整理个人资料',()=>openDrafts(item,docs)));
 record.append(button('删除',async()=>{if(owner!==profileId||owner!==$('profile').value||!confirm('删除这条记录？删除后不再参与检索。'))return;await call((item.question?'qa':'documents')+':delete',{profileId:owner,id:item.id});if(owner!==profileId||owner!==$('profile').value)return;closeDrafts();closeTrial();await refreshKnowledge();}));$('knowledge-list').append(record);}
 if(!docs.length&&!qa.length)$('knowledge-list').textContent='暂无资料。导入文档，或在右侧保存第一条问答。';}
$('refresh-knowledge').onclick=action(refreshKnowledge);
let draftSource, drafts, draftDocuments, commonEntries;
function closeDrafts(){draftSource=null;drafts=[];draftDocuments=[];$('draft-panel').hidden=true;$('draft-title').value='';$('draft-body').value='';$('draft-original').value='';$('draft-select').replaceChildren();$('draft-source').textContent='';}
function selectDraft(){const draft=drafts[Number($('draft-select').value)];$('draft-title').value=draft.title;$('draft-body').value=draft.text;}
function openDrafts(item,docs){
 if(item.profileId!==profileId||item.profileId!==$('profile').value)return;
 draftSource=item;
 draftDocuments=docs;
 drafts=item.title.startsWith('已确认')?[item]:resumeDrafts(item);
 if(!item.title.startsWith('已确认')){
   drafts.push({title:'已确认自我介绍口述稿',text:''});
   drafts=drafts.map(d=>{const saved=docs.filter(doc=>doc.title===d.title);return saved.length===1?saved[0]:d;});
 }
 const select=$('draft-select');select.replaceChildren(...drafts.map((d,i)=>new Option(d.title,String(i))));
 $('draft-source').textContent=[item.title,item.sourceName,'版本 '+item.revision].filter(Boolean).join(' · ');
 $('draft-original').value=item.text;$('draft-original').scrollTop=0;
 $('draft-add-project').hidden=$('draft-project-hint').hidden=item.title.startsWith('已确认');
 selectDraft();$('draft-panel').hidden=false;$('draft-panel').scrollIntoView({block:'nearest'});
}
$('draft-select').onchange=selectDraft;$('draft-close').onclick=closeDrafts;
$('draft-add-project').onclick=action(()=>{
 if(!draftSource||draftSource.profileId!==profileId||$('profile').value!==profileId)return;
 const original=$('draft-original'),excerpt=original.value.slice(original.selectionStart,original.selectionEnd).trim();
 const draft=projectDraft([...drafts,...draftDocuments],excerpt),select=$('draft-select');
 select.add(new Option(draft.title+'（填写名称）',String(drafts.push(draft)-1)));
 select.selectedIndex=drafts.length-1;selectDraft();$('draft-title').focus();
});
async function saveDraft(andTry){
 if(!draftSource||draftSource.profileId!==profileId||$('profile').value!==profileId)return;
 const index=Number($('draft-select').value),draft=drafts[index],title=$('draft-title').value.trim(),body=$('draft-body').value.trim();
 if(!body||!/^已确认(?:个人摘要|自我介绍口述稿|项目卡\s*[1-9]\d{0,2}\s*[：:]\s*[^｜|\s].*)$/u.test(title))throw Error('请填写正文，并核对摘要标题或项目卡序号和名称。');
 const owner=profileId,source=draftSource;
 const saveButtons=[$('draft-save'),$('draft-save-trial')];
 saveButtons.forEach(b=>b.disabled=true);
 try{
  const docs=await call('documents:list',owner);
  if(owner!==profileId||owner!==$('profile').value||source!==draftSource)return;
  if(docs.find(d=>d.id===source.id)?.revision!==source.revision)throw Error('原资料已更新，请关闭后重新整理。');
  if(docs.some(d=>d.id!==draft.id&&d.title===title))throw Error('同名资料已存在，请从列表打开原资料修改。');
  const order=title.match(/^已确认项目卡\s*(\d+)/u)?.[1];
  if(order&&docs.some(d=>d.id!==draft.id && order===d.title.match(/^已确认项目卡\s*(\d+)/u)?.[1]))throw Error('这个项目序号已用于另一张卡，请调整序号。');
  if(draft.id&&docs.find(d=>d.id===draft.id)?.revision!==draft.revision)throw Error('这条资料已更新，请重新打开。');
  const saved=await call('documents:save',{profileId:owner,id:draft.id,title,text:body,format:'txt',sourceName:draft.sourceName||(source.sourceName||source.title).slice(0,300)+' · 版本 '+source.revision});
  if(owner!==profileId||owner!==$('profile').value||source!==draftSource)return;
  drafts[index]=saved;$('draft-select').options[index].textContent=saved.title;if(source.id===saved.id)draftSource=saved;
  draftDocuments=[saved,...docs.filter(doc=>doc.id!==saved.id)];
  closeTrial();
  await refreshKnowledge();
  if(owner!==profileId||owner!==$('profile').value)return;
  if(andTry)await openTrial();
  notice('本人资料已保存。');
 }finally{saveButtons.forEach(b=>b.disabled=false);}
}
$('draft-save').onclick=action(()=>saveDraft(false));
$('draft-save-trial').onclick=action(()=>saveDraft(true));

let trialEpoch=0,trialContext=null,trialPrevious=[],trialAnswer=null,trialTargets=[];
function clearTrial(){
 ++trialEpoch;trialContext=null;trialPrevious=[];trialAnswer=null;trialTargets=[];
 $('trial-form').reset();$('trial-result').replaceChildren();$('trial-alias').hidden=true;$('trial-alias-target').replaceChildren();
}
function closeTrial(){clearTrial();$('trial-panel').hidden=true;$('trial-suggestions').replaceChildren();}
async function openTrial(){
 const owner=profileId,epoch=++trialEpoch;
 if(!owner||owner!==$('profile').value)return;
 const docs=await call('documents:list',owner);
 if(epoch!==trialEpoch||owner!==profileId||owner!==$('profile').value)return;
 clearTrial();
 $('trial-suggestions').replaceChildren(...trialSuggestions(docs).map(question=>button(question,()=>{
  $('trial-question').value=question;return runTrial(question);
 })));
 $('trial-panel').hidden=false;$('trial-panel').scrollIntoView({block:'nearest'});$('trial-question').focus();
}
async function runTrial(input,confirmedProject){
 const question=input.trim(),owner=profileId;
 if(!question)throw Error('请输入要试问的问题。');
 if(!owner||owner!==$('profile').value||$('trial-panel').hidden)return;
 const epoch=++trialEpoch,out=$('trial-result');
 trialAnswer=null;trialTargets=[];$('trial-alias').hidden=true;out.textContent='正在查找本地资料…';
 const isCurrent=()=>epoch===trialEpoch&&owner===profileId&&owner===$('profile').value&&!$('trial-panel').hidden;
 let result,qa;
 try{
  [result,qa]=await Promise.all([call('answer:trial',{profileId:owner,question,confirmedProject,
   conditions:confirmedProject?{...conditions(),project:confirmedProject}:conditions(),previous:trialPrevious,context:trialContext}),call('qa:list',owner)]);
 }catch(error){if(isCurrent())out.textContent=error.message;return;}
 if(!isCurrent())return;
 const row=document.createElement('div'),heading=document.createElement('strong'),meta=document.createElement('p'),detail=document.createElement('p');
 row.className='record';
 heading.textContent=question;
 meta.className='muted';meta.textContent=[result.needsProjectClarification?'待确认项目':result.route,...Object.values(result.conditions)].filter(Boolean).join(' · ');
 row.append(heading,meta,detail);out.replaceChildren(row);
 if(result.resetConversation)trialPrevious=[];
 if(result.topicChanged)$('condition-project').value=result.project||'';
 trialContext={profileId:owner,knowledgeRevision:result.knowledgeRevision,project:result.project};
 if(result.needsProjectClarification){
  detail.textContent=result.projectChoices?.length?'这道题指的是哪个项目？':'请在问题里写明项目名称，再试问。';
  for(const project of result.projectChoices||[])row.append(button(project,()=>runTrial(question,project)));
  return;
 }
 const subject=result.topicQuestion||question;
 const contextualQuestion=result.project&&!subject.includes(result.project)?'关于'+result.project+'：'+subject:subject;
 trialPrevious.push({role:'user',content:contextualQuestion});
 // Keep the turn boundary used by live routing even when there is no local answer text.
 trialPrevious.push({role:'assistant',content:result.answer||''});trialPrevious=trialPrevious.slice(-6);
 detail.textContent=result.decision==='direct'?result.answer:result.items.length?'面试时会参考下列材料。请检查原文是否包含题目所需的事实。':'当前没有可引用的本地材料。可补充原文或保存一条自己的问答。';
 if(result.decision!=='direct' && result.reasons?.length){
  const reason=document.createElement('p');reason.className='muted';reason.textContent=result.reasons.join('。');row.append(reason);
 }
 if(result.items.length){
  const citations=document.createElement('div');citations.className='citations';renderCitations(result.items,citations);
  row.append(citations);
 }
 const canonicalQuestion=text=>text.normalize('NFC').trim().replace(/\s+/gu,' ');
 trialTargets=qa.filter(item=>item.enabled&&![item.question,...item.aliases].some(text=>canonicalQuestion(text)===canonicalQuestion(question)));
 if(trialTargets.length){
  trialAnswer={owner,question:canonicalQuestion(question)};
  const select=$('trial-alias-target');
  select.replaceChildren(new Option('选择含义和适用条件一致的问答',''),...trialTargets.map(item=>new Option([item.question,...Object.values(item.conditions)].join(' · '),item.id)));
  $('trial-alias-edit').disabled=true;$('trial-alias').hidden=false;
 }
}
$('trial-close').onclick=closeTrial;$('trial-new-topic').onclick=()=>{clearTrial();$('trial-question').focus();};
$('trial-form').onsubmit=action(e=>{e.preventDefault();return runTrial($('trial-question').value);});
$('trial-alias-target').onchange=()=>{$('trial-alias-edit').disabled=!$('trial-alias-target').value;};
$('trial-alias-edit').onclick=action(async()=>{
 const item=trialTargets.find(row=>row.id===$('trial-alias-target').value),trial=trialAnswer;
 if(!item||!trial||trial.owner!==profileId||trial.owner!==$('profile').value)return;
 const latest=(await call('qa:list',trial.owner)).find(row=>row.id===item.id);
 if(trialAnswer!==trial||trial.owner!==profileId||trial.owner!==$('profile').value)return;
 if(latest?.revision!==item.revision)throw Error('这条问答已更新，请重新试问后选择。');
 loadQAEditor(item);
 $('qa-aliases').value=[...item.aliases,trial.question].join('\n');$('qa-confirm').checked=false;
 $('editor-title').scrollIntoView({block:'nearest'});$('qa-aliases').focus();
 notice('请核对原答案及适用条件，确认一致后勾选并保存。');
});
$('open-trial').onclick=action(openTrial);
$('prep-trial').onclick=action(async()=>{showPage('knowledge');await refreshKnowledge();await openTrial();});
function showCommon(){const term=$('common-filter').value.trim().toLowerCase(),list=$('common-results');list.replaceChildren();
 if(commonEntries)$('common-bank').querySelector('summary').textContent='公共技术题库 · '+commonEntries.length+' 题';
 for(const entry of commonEntries||[]){if(![entry.question,entry.topic,entry.source,...entry.aliases].join(' ').toLowerCase().includes(term))continue;
 const d=document.createElement('details'),s=document.createElement('summary'),p=document.createElement('p');s.textContent=entry.topic+' · '+entry.question;p.textContent=entry.answer+'（'+entry.source+'）';d.append(s,p);list.append(d);}
 if(!list.children.length)list.textContent='没有找到匹配题目。';}
$('common-bank').ontoggle=action(async()=>{if($('common-bank').open){commonEntries??=await call('common:list');showCommon();}});
$('common-filter').oninput=showCommon;
$('qa-form').onsubmit=action(async e=>{
 e.preventDefault();
 const owner=profileId, editing=qaId;
 const value={profileId:owner,id:editing?.id,revision:editing?.revision,enabled:editing?.enabled,question:$('qa-question').value,answer:$('qa-answer').value,
   aliases:$('qa-aliases').value.split('\n').map(s=>s.trim()).filter(Boolean),aliasesConfirmed:$('qa-confirm').checked,
   conditions:{...(editing?.conditions?.role?{role:editing.conditions.role}:{}),...conditions('qa')}};
 await cancelAnswer();if(owner!==profileId||editing!==qaId)return;
 const saved=await call('qa:save',value);
 if(owner!==profileId||editing!==qaId)return;
 resetEditor();await refreshKnowledge();notice(saved.unchanged?'已有相同问答，已保留原记录。':'问答已保存。');
});
$('doc-form').onsubmit=action(async e=>{e.preventDefault();await cancelAnswer();await call('documents:save',{profileId,title:$('doc-title').value,text:$('doc-text').value,format:'txt'});$('doc-form').reset();await refreshKnowledge();notice('资料已保存。');});
async function importDocument(resume){
 const owner=profileId;
 if(!owner||owner!==$('profile').value)return;
 const result=await call('documents:import',{profileId:owner,resume});
 if(!result||owner!==profileId||owner!==$('profile').value)return;
 closeTrial();showPage('knowledge');
 if(resume){
  const docs=await call('documents:list',owner);
  if(owner!==profileId||owner!==$('profile').value)return;
  openDrafts(result,docs);
 }
 await refreshKnowledge();
 if(owner===profileId&&owner===$('profile').value)notice(resume?'简历原文已导入。请核对摘要及项目卡，再保存。':'资料已导入并加入本地检索。');
}
$('doc-import').onclick=action(()=>importDocument(false));
$('resume-import').onclick=$('prep-resume-import').onclick=action(()=>importDocument(true));
let bulkRevision=0, bulkPlan=null;
$('open-qa-bulk').onclick=()=>{$('qa-bulk').open=true;$('qa-paste').focus();};
function resetBulk(clearInput=false){
 bulkRevision++;bulkPlan=null;$('qa-bulk-rows').replaceChildren();$('qa-bulk-summary').textContent='';
 $('qa-commit').hidden=true;$('qa-commit').disabled=false;
 if(clearInput){$('qa-paste').value='';$('qa-file').value='';}
}
function showBulkGroup(group){
 const box=document.createElement('details'),summary=document.createElement('summary');
 const labels={new:'新增',duplicate:'重复',conflict:'冲突'};
 const states=[...new Set(group.rows.map(r=>labels[r.status]))].join('、');
 const conditionNames={project:'项目',technologyVersion:'技术版本',role:'角色'};
 const scope=Object.entries(group.conditions).map(([k,v])=>conditionNames[k]+'：'+v).join(' / ');
 box.className='record';
 summary.textContent=states+' · '+group.question+(scope?'（'+scope+'）':'');box.append(summary);
 for(const [i,row] of group.existing.entries()){
   const p=document.createElement('p');p.textContent='现有答案'+(group.existing.length>1?' '+(i+1):'')+(row.enabled?'':'（已停用）')+'：'+row.answer;box.append(p);
 }
 for(const v of group.variants){
   const p=document.createElement('p');p.textContent='第 '+v.lineNumbers.join('、')+' 条答案：'+v.answer;box.append(p);
 }
 if(group.conflict){
   box.open=true;
   if(group.existing.length>1){
     const p=document.createElement('p');p.textContent='题库里已有多条同题同条件记录。本组将跳过，请从列表编辑原题。';box.append(p);
   }else{
     const label=document.createElement('label'),select=document.createElement('select');label.textContent='处理方式';
     select.dataset.group=String(group.rows[0].index);
     select.add(new Option(group.existing.length?'保留现有答案':'跳过这组题',''));
     for(const v of group.variants)select.add(new Option('使用第 '+(v.index+1)+' 条答案',String(v.index)));
     label.append(select);box.append(label);
   }
 }
 $('qa-bulk-rows').append(box);
}
async function previewBulk(input,format,owner,revision){
 const request={profileId:owner,text:input,format},preview=await call('qa:preview',request);
 if(revision!==bulkRevision||owner!==profileId)return;
 bulkPlan={...request,token:preview.token};
 const c=preview.counts;
 $('qa-bulk-summary').textContent=`共 ${c.new+c.duplicate+c.conflict} 条 · 新增 ${c.new} · 重复 ${c.duplicate} · 冲突 ${c.conflict}。展开题目可核对答案。`;
 preview.groups.forEach(showBulkGroup);$('qa-commit').hidden=false;
}
$('qa-paste').oninput=()=>{resetBulk();$('qa-file').value='';};
$('qa-preview').onclick=action(async()=>{resetBulk();$('qa-file').value='';await previewBulk($('qa-paste').value,'paste',profileId,bulkRevision);});
$('qa-file').onchange=action(async()=>{
 const file=$('qa-file').files[0];resetBulk();if(!file)return;
 const owner=profileId,revision=bulkRevision;
 if(file.size>4*1024*1024)throw Error('文件过大，每次最多导入100万字符');
 const format=file.name.split('.').at(-1).toLowerCase();
 const input=await file.text();
 if(owner!==profileId||revision!==bulkRevision)return;
 $('qa-file').value='';await previewBulk(input,format,owner,revision);
});
$('qa-commit').onclick=action(async()=>{
 const plan=bulkPlan;if(!plan||plan.profileId!==profileId||$('qa-commit').disabled)return;
 const choices={};
 for(const select of $('qa-bulk-rows').querySelectorAll('select'))if(select.value!=='')choices[select.dataset.group]=Number(select.value);
 $('qa-commit').disabled=true;
 try{
   const r=await call('qa:import',{...plan,choices});
   if(plan!==bulkPlan||plan.profileId!==profileId)return;
   resetBulk(plan.format==='paste');await refreshKnowledge();
   if(plan.profileId===profileId)notice(`导入完成。新增 ${r.created} 条，更新 ${r.updated} 条，跳过 ${r.skipped} 条。`);
 }finally{if(plan===bulkPlan)$('qa-commit').disabled=false;}
});
$('backup-export').onclick=action(async()=>{if(await call('backup:export'))notice('资料备份已保存，不含密钥、设置与历史。');});
$('backup-import').onclick=action(async()=>{const result=await call('backup:import');if(result){await refreshProfiles();await refreshKnowledge();notice(`已恢复 ${result.importedProfiles} 个人物，现有资料未被覆盖。`);}});
function hasSentenceTime(row){
 return Number.isSafeInteger(row.firstSentenceMs) && row.firstSentenceMs>=0 && !row.awaitedProjectChoice;
}
function historyTiming(row){
 const kind=row.submission?.kind;
 if(!kind)return '首句未记录';
 if(!['voice-auto','transcript-click'].includes(kind))return '语音计时不适用';
 if(row.awaitedProjectChoice)return '等待人工确认项目，未计时';
 if(!hasSentenceTime(row))return '首句未计时';
 const seconds=(row.firstSentenceMs/1000).toFixed(2);
 if(kind==='voice-auto'&&Number.isSafeInteger(row.submission.asrMs)&&Number.isSafeInteger(row.submission.submitWaitMs)){
  const {asrMs,submitWaitMs}=row.submission,remaining=row.firstSentenceMs-asrMs-submitWaitMs;
  if(remaining>=0)return '估计说完到首句 '+seconds+' 秒（转写 '+(asrMs/1000).toFixed(2)+' 秒，提交等待 '+(submitWaitMs/1000).toFixed(2)+' 秒，提交到首句 '+(remaining/1000).toFixed(2)+' 秒）';
 }
 return '估计说完到首句 '+seconds+' 秒'+(kind==='transcript-click'?'（含点击前等待）':'');
}
const reviewSources={system:'系统声音',mic:'我的麦克风'};
const historyClock=ms=>{
 const sec=Math.floor(ms/1000);
 return String(Math.floor(sec/60)).padStart(2,'0')+':'+String(sec%60).padStart(2,'0');
};
function historyText(tag,text,className){
 const el=document.createElement(tag);
 el.textContent=text;
 if(className)el.className=className;
 return el;
}
let historyEpoch=0,historyDetailEpoch=0,historyData=null,historyReview=null;
let playbackEpoch=0,playbackContext,playingClip;
function stopHistoryPlayback(){
 ++playbackEpoch;
 if(playingClip){playingClip.onended=null;playingClip.stop();playingClip.disconnect();playingClip=null;}
 $('review-stop').disabled=true;$('review-play-status').textContent='';
}
function setReviewPosition(ms){
 const position=$('review-position');position.value=ms;
 const time=historyClock(Number(position.value));
 $('review-time').textContent=time;
 position.setAttribute('aria-valuetext',time);
}
async function playHistoryClip(source,ms){
 const owner=historyData?.owner,sessionId=$('history-session').value;
 if(!historyReview?.tracks.includes(source)||owner!==profileId||owner!==$('profile').value)return;
 stopHistoryPlayback();
 const epoch=playbackEpoch;
 const current=()=>epoch===playbackEpoch&&owner===$('profile').value&&$('history').classList.contains('active');
 $('review-source').value=source;setReviewPosition(ms);ms=Number($('review-position').value);
 const status=$('review-play-status');status.textContent='正在读取录音…';$('review-stop').disabled=false;
 try{
  playbackContext??=new AudioContext();
  await playbackContext.resume();
  if(!current())return;
  const wav=await call('review:clip',{profileId:owner,sessionId,source,ms});
  if(!current())return;
  const buffer=await playbackContext.decodeAudioData(wav);
  if(!current())return;
  const clip=playbackContext.createBufferSource();
  clip.buffer=buffer;clip.connect(playbackContext.destination);
  clip.onended=()=>{
   if(!current())return;
   stopHistoryPlayback();
   setReviewPosition(ms+Math.round(buffer.duration*1000));
   status.textContent='已播放 '+reviewSources[source]+' '+historyClock(ms)+' 至 '+historyClock(ms+buffer.duration*1000);
  };
  clip.start();playingClip=clip;
  status.textContent='正在播放 '+reviewSources[source]+' '+historyClock(ms)+' 至 '+historyClock(ms+buffer.duration*1000);
 }catch(e){
  if(current()){stopHistoryPlayback();status.textContent='回听失败。'+e.message+'。可导出本场复盘包回听。';}
 }
}
function paintReviewPanel(data){
 $('review-panel').hidden=!data;$('review-actions').hidden=!data;$('review-playback').hidden=!data?.tracks.length;
 $('review-files').hidden=!windowsReview||!data?.tracks.length;
 $('recording-export').hidden=!windowsReview||!data?.tracks.length;
 $('review-event-log').open=false;$('review-event-log').hidden=!data?.events.length;
 if(!data){
  $('review-meta').textContent='';
  for(const id of ['review-tracks','review-events','review-source'])$(id).replaceChildren();
  return;
 }
 $('review-meta').textContent=new Date(data.started).toLocaleString()+' · '+historyClock(data.duration)+
  (data.interrupted?' · 录制中断，已保留收到的内容':data.tracks.length?' · 录音已保存':' · 无可用录音');
 $('review-tracks').replaceChildren(...Object.entries(reviewSources).map(([source,label])=>{
  const state=data.tracks.includes(source)?'可回听':data.selected.includes(source)?'未收到音频':'未开启';
  return historyText('li',label+' · '+state,data.tracks.includes(source)?'available':'');
 }));
 $('review-events').replaceChildren(...data.events.map(e=>historyText('li',historyClock(e.ms)+' '+e.text)));
 $('review-source').replaceChildren(...data.tracks.map(source=>new Option(reviewSources[source],source)));
 if(data.tracks.includes('system'))$('review-source').value='system';
 $('review-position').max=Math.max(0,data.duration-1);setReviewPosition(0);
}
function clearHistoryView(){
 ++historyEpoch;++historyDetailEpoch;historyData=historyReview=null;stopHistoryPlayback();paintReviewPanel(null);
 $('history-text-export').hidden=true;
 $('history-list').replaceChildren();$('history-lines').replaceChildren();$('history-transcript').hidden=true;
 $('history-count').textContent=$('history-status').textContent=$('history-search').value='';
 const scope=$('history-session');scope.replaceChildren(new Option('全部问答',''));scope.disabled=true;
 $('history-order').value='time';
}
async function refreshHistory(){
 const owner=profileId,scope=$('history-session');
 if(!owner||owner!==$('profile').value||!$('history').classList.contains('active'))return;
 const epoch=++historyEpoch;
 if(!historyData)$('history-status').textContent='正在读取面试记录…';
 const current=()=>epoch===historyEpoch&&owner===profileId&&owner===$('profile').value;
 let rows,recordings;
 try{
  [rows,recordings]=await Promise.all([call('history:list',owner),call('review:list',owner)]);
 }catch(e){
  if(current())$('history-status').textContent='读取面试记录失败。'+e.message;
  return;
 }
 if(!current())return;
 const selected=historyData?.owner===owner?scope.value:null,sessions=new Map();
 // Rows are newest first. Each label uses the earliest retained answer in that meeting.
 for(const row of rows)if(row.sessionId)sessions.set(row.sessionId,row.createdAt);
 const recorded=new Map(recordings.map(r=>[r.id,r]));
 for(const r of recordings)sessions.set(r.id,r.started);
 scope.replaceChildren();
 for(const [index,[id,date]] of [...sessions].sort((a,b)=>new Date(b[1])-new Date(a[1])).entries()){
  const rec=recorded.get(id);
  const label=rec?(rec.duration===null||rec.interrupted?'录制中断':'有复盘录制'):'首条问答';
  scope.add(new Option(new Date(date).toLocaleString()+' · '+label+(index===0?' · 最新':''),id));
 }
 scope.add(new Option('全部问答（含旧记录）',''));
 scope.disabled=!sessions.size&&!rows.length;
 if(selected===''||sessions.has(selected))scope.value=selected;
 historyData={owner,rows,recorded};
 await selectHistorySession();
}
async function selectHistorySession(){
 const data=historyData,sessionId=$('history-session').value;
 if(!data||data.owner!==$('profile').value)return;
 const epoch=++historyDetailEpoch;
 stopHistoryPlayback();historyReview=null;paintReviewPanel(null);paintHistoryContent();
 const textExport=$('history-text-export');
 textExport.hidden=data.recorded.has(sessionId)||!data.rows.some(row=>(row.sessionId||'')===sessionId);
 textExport.textContent=sessionId?'导出本场问答 TXT':'导出无场次编号的旧问答 TXT';
 if(!data.recorded.has(sessionId)){
  $('history-status').textContent=sessionId?'本场仅有问答记录，没有保存录制。':
   data.rows.length?'正在查看当前人物的全部问答。':'当前人物还没有面试记录。录制或完成问答后可在这里回看。';
  return;
 }
 const current=()=>epoch===historyDetailEpoch&&historyData===data&&data.owner===$('profile').value;
 $('history-status').textContent='正在读取本场录制…';
 try{
  const result=await call('review:detail',{profileId:data.owner,sessionId});
  if(!current())return;
  historyReview=result;$('history-status').textContent='';
  paintReviewPanel(result);paintHistoryContent();
 }catch(e){if(current())$('history-status').textContent='读取本场录制失败。'+e.message;}
}
function paintHistoryContent(){
 const data=historyData;
 if(!data||data.owner!==$('profile').value)return;
 const {owner,rows}=data,sessionId=$('history-session').value,list=$('history-list'),lines=$('history-lines');
 const query=$('history-search').value.trim().toLocaleLowerCase();
 const matches=(...parts)=>!query||parts.some(part=>part?.toLocaleLowerCase().includes(query));
 $('history-search').placeholder=sessionId?'搜索转写、问题或参考答案':'搜索问题或参考答案';
 $('history-transcript').hidden=!historyReview;lines.replaceChildren();
 if(historyReview){
  const shown=historyReview.lines.filter(line=>line.text.trim()&&matches(line.text));
  for(const line of shown){
   const item=historyText('article','','history-line');
   item.dataset.source=line.source;
   const label=(line.source==='mic'?'我方 · ':'对方 · ')+reviewSources[line.source];
   const time=historyClock(line.ms);
   const jump=historyReview.tracks.includes(line.source)?
    button(time,()=>playHistoryClip(line.source,line.ms)):historyText('span',time,'muted');
   if(jump.tagName==='BUTTON')jump.setAttribute('aria-label','从 '+time+' 回听'+reviewSources[line.source]);
   const words=historyText('div','');
   words.append(historyText('small',label+(line.question?' · 提问':'')),historyText('p',line.text));
   item.append(jump,words);lines.append(item);
  }
  if(!shown.length)lines.textContent=query?'没找到匹配的转写。':'本场没有已确认的转写。';
 }
 const scoped=(sessionId?rows.filter(row=>row.sessionId===sessionId):rows)
  .filter(row=>matches(row.question,row.answer));
 const automatic=scoped.filter(row=>row.submission?.kind==='voice-auto');
 const measured=automatic.filter(hasSentenceTime);
 const order=$('history-order').value,ranked=order==='slowest';
 const visible=ranked?measured.sort((a,b)=>b.firstSentenceMs-a.firstSentenceMs):
  order==='time'&&sessionId?scoped.reverse():scoped;
 $('history-order').options[0].textContent=sessionId?'最早优先':'默认（最近优先）';
 $('history-count').textContent=`问答 ${scoped.length} 条。自动语音题共 ${automatic.length} 道，其中 ${measured.length} 道有首句计时。`+
  (ranked?' 从估计说完问题起，计到回答首次出现句末标点。':'');
 list.replaceChildren();
 for(const [index,row] of visible.entries()){
  const d=document.createElement('details'),s=document.createElement('summary'),p=document.createElement('p');
  d.className='record';d.open=!!sessionId&&index===0&&!ranked;
  s.append(historyText('strong',row.question),
   historyText('small',[row.answerRoute,submissionLabel(row),historyTiming(row),new Date(row.createdAt).toLocaleString()].filter(Boolean).join(' · ')));
  p.textContent=row.answer;d.append(s,p);
  const details=submissionDetails(row.submission);if(details)d.append(details);
  d.append(button('存为我的问答',async()=>{
   if(owner!==profileId||owner!==$('profile').value)return;
   showPage('knowledge');closeDrafts();closeTrial();loadQAEditor({...row,id:undefined});
   $('editor-title').scrollIntoView({block:'nearest'});$('qa-answer').focus();
   notice('请核对问题、答案及适用条件，确认本人事实后再保存。');
   await refreshKnowledge();
  }));
  d.append(button('删除记录',async()=>{
   if(owner!==profileId||owner!==$('profile').value||!confirm('删除这条文字记录？'))return;
   await call('history:delete',{profileId:owner,id:row.id});await refreshHistory();
  }));
  list.append(d);
 }
 if(!visible.length)list.textContent=ranked?'当前范围没有可比较首句耗时的自动语音题。':
  query?'没找到匹配的问答。':'暂无已完成的问答记录。';
}
$('history-order').onchange=$('history-search').oninput=paintHistoryContent;
$('history-session').onchange=action(selectHistorySession);
$('refresh-history').onclick=action(refreshHistory);
$('history-text-export').onclick=action(async()=>{
 const owner=historyData?.owner,sessionId=$('history-session').value;
 if(!owner||owner!==$('profile').value)return;
 const result=await call('review:export-qa',{profileId:owner,sessionId});
 if(result&&owner===$('profile').value)notice('问答 TXT 已保存到 '+result.file+'。');
});
$('review-position').oninput=()=>{stopHistoryPlayback();setReviewPosition(Number($('review-position').value));};
$('review-position').onkeydown=e=>{
 const direction={ArrowLeft:-1,ArrowDown:-1,ArrowRight:1,ArrowUp:1}[e.key];
 if(!direction)return;
 e.preventDefault();stopHistoryPlayback();setReviewPosition(Number(e.currentTarget.value)+direction*1000);
};
$('review-source').onchange=stopHistoryPlayback;
$('review-play').onclick=action(()=>playHistoryClip($('review-source').value,Number($('review-position').value)));
$('review-stop').onclick=stopHistoryPlayback;
for(const nav of document.querySelectorAll('.nav'))nav.addEventListener('click',stopHistoryPlayback);
async function exportReview(sessionId) {
 const owner=profileId;
 if(owner!==$('profile').value||!sessionId)return;
 const result=await call('review:export',{profileId:owner,sessionId});
 if(result&&owner===profileId)notice('复盘包已保存到 '+result.file+'。完整解压后打开 index.html。');
}
$('review-now').onclick=action(()=>exportReview(meetingId));
async function exportRecording(button,sessionId){
 const owner=profileId;
 if(!sessionId||owner!==$('profile').value||button.disabled)return;
 button.disabled=true;button.textContent='正在导出…';
 try{
  const result=await call('review:export-audio',{profileId:owner,sessionId});
  if(result&&owner===profileId)notice('录音已保存到 '+result.file);
 }finally{button.disabled=false;button.textContent='导出本场录音';}
}
$('recording-now').onclick=action(e=>exportRecording(e.currentTarget,meetingId));
$('recording-export').onclick=action(e=>exportRecording(e.currentTarget,$('history-session').value));
$('review-files').onclick=action(async()=>{
 const owner=historyData?.owner,sessionId=$('history-session').value;
 if(owner!==profileId||owner!==$('profile').value||!historyReview?.tracks.length)return;
 const names=await call('review:open-originals',{profileId:owner,sessionId});
 if(owner===profileId&&sessionId===$('history-session').value)notice('已打开原始录音文件夹。'+names.join('、'));
});
$('review-export').onclick=action(()=>exportReview($('history-session').value));
$('review-delete').onclick=action(async()=>{
 const sessionId=$('history-session').value;
 if(!sessionId || profileId!==$('profile').value || !confirm('删除本场本地录音和逐字稿？此操作无法撤销，已导出的文件和问答历史会保留。'))return;
 await call('review:delete',{profileId,sessionId});await refreshHistory();
});
async function loadSettings(){
 const s=await call('settings:get');
 const select=$('asr-model');
 select.replaceChildren(...s.asrModels.map(model=>new Option(model.label,model.id)));
 select.value=s.asrModel;
 savedASRModel=s.asrModels.find(model=>model.id===s.asrModel);
 dialectKey=!!s.asrKeyConfigured;paintDialect();
 $('base-url').value=s.baseURL;$('model').value=s.model;$('asr-base-url').value=s.asrBaseURL;$('vision-base-url').value=s.visionBaseURL;$('vision-model').value=s.visionModel;$('key-status').textContent='密钥来源：'+s.keySource;$('asr-key-status').textContent=s.asrKeyConfigured?'已读取百炼配置；使用北京实时语音服务。':'尚未配置百炼密钥。';}
$('settings-form').onsubmit=action(async e=>{e.preventDefault();await stopAudio();await cancelAnswer();await call('settings:save',{baseURL:$('base-url').value,model:$('model').value,apiKey:$('api-key').value,asrKey:$('asr-key').value,asrModel:$('asr-model').value,asrBaseURL:$('asr-base-url').value,visionBaseURL:$('vision-base-url').value,visionModel:$('vision-model').value,visionKey:$('vision-key').value});for(const id of ['api-key','asr-key','vision-key'])$(id).value='';await loadSettings();notice('服务设置已保存，密钥未写入明文文件。');});
window.addEventListener('beforeunload',()=>audio.end());
for(const b of document.querySelectorAll('.tray-button'))b.onclick=action(async()=>{
 if(phase==='running'){
  await pauseMeeting();
  if(review?.finishing)await review.finishing;
 }
 if(['starting','running','ending'].includes(phase))return;
 await call('window:to-tray');
});
async function initWindowOpacity(){
 const {percent,levels}=await call('window:get-opacity');
 const choices=[...document.querySelectorAll('.window-opacity-choice')];
 let saved=String(percent);
 for(const choice of choices){
  choice.replaceChildren(...levels.map(level=>new Option(level===100?'100%（不透明）':level+'%',level)));
  choice.value=saved;
  choice.onchange=action(async()=>{
   const next=choice.value;
   try{await call('window:set-opacity',Number(next));saved=next;}
   finally{for(const other of choices)other.value=saved;}
  });
  choice.parentElement.hidden=false;
 }
}
async function init(){
  showPage('prepare');setPhase('outside');await refreshProfiles();
  const info=await call('app:info');
  windowsReview=info.platform==='win32';
  if(windowsReview){
    for(const hint of document.querySelectorAll('.open-shortcut')){
      if(info.openShortcut){
        const key=document.createElement('kbd');
        key.textContent=info.openShortcut.replace('Control','Ctrl').split('+').join(' + ');
        hint.replaceChildren(key,' 唤起 HM');
      }else{
        hint.textContent=info.trayAvailable?'唤起键不可用，点击托盘里的 HM 图标找回窗口。':'唤起键不可用，再次双击 HM.exe 找回窗口。';
      }
      hint.hidden=false;
    }
    await initWindowOpacity().catch(e=>notice(e.message));
  }
  if(info.platform==='darwin'){for(const key of document.querySelectorAll('.shortcut-strip kbd'))key.textContent=key.textContent.replace('Ctrl','⌘');}
  for(const b of document.querySelectorAll('.tray-button'))b.hidden=!info.trayAvailable;
  $('protection').textContent=info.protected?'窗口保护已开启 · 共享效果待实测':'窗口保护未开启';
  $('data-path').textContent=info.dataPath;
  for(const d of await call('capture:displays')){const o=document.createElement('option');o.value=d.id;o.textContent=d.label+(d.primary?'（主屏）':'');$('display').append(o);}
  if(!info.shortcutRegistered)notice('截图快捷键被其他软件占用，可使用“框选截图”按钮。');
  await loadSettings();document.body.dataset.ready='true';
}
init().catch(e=>notice('初始化失败：'+e.message));
