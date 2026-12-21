import { mountStudio } from './studio.js';
import { mountPacks } from './pack-practice.js';
let studio, packs;
import { CaptureSession, enhanceQuietSystemFrame } from './capture-session.js';
import { projectDraft, resumeDrafts, trialSuggestions, similarStudyQuestions, personalQuestionKey } from './preparation.js';
import { inspectResume } from './resume-evidence.js';
import { supportsOggOpus, createOggOpusEncoder } from './opus-transport.js';
import { spokenTopics } from './spoken-context.js';
import { QuestionCollector, isQuestion, isMicrophoneStatement, resolveSpeechTerms, uncertainSpeechTerm } from './questions.js';
const $=id=>document.getElementById(id), api=window.assistant;
let profileId, qaId=null, images=[], questionTimer;
let contextStart=0,imageRevision=0,inputRevision=0,currentView=null,selectedView=null;
let transcriptDraft=null, submittedInput='';
let usePersonal=true,personalEpoch=0,routedProject=null;
let meetingId, interruptedAudio=false, review=null, windowsReview=false;
const answerViews=[];
const answerRequests=new Map();
let phase='outside', manual=false, elapsed=0, runningSince=null, ticker, exitAfterEnd=false;
let coachSession=false;
const coachMarks=['independent','assisted','repeat'];
$('session-manual').onchange=()=>{
 $('session-coach').disabled=!$('session-manual').checked;
 if($('session-coach').disabled)$('session-coach').checked=false;
};
function paintClock(){
 const sec=Math.floor((elapsed+(runningSince===null?0:performance.now()-runningSince))/1000);
 $('session-clock').textContent=String(Math.floor(sec/60)).padStart(2,'0')+':'+String(sec%60).padStart(2,'0');
}
function setPhase(next){
 if(phase==='running'&&next!=='running'){elapsed+=performance.now()-runningSince;runningSince=null;clearInterval(ticker);}
 if(phase!=='running'&&next==='running'){runningSince=performance.now();ticker=setInterval(paintClock,250);}
 phase=next;for(const b of $('project-choices').children)b.disabled=next!=='running'||selectedView?.personalEpoch!==personalEpoch;
 document.body.dataset.sessionState=next;paintClock();studio?.phase(next,manual,coachSession);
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
 $('answer-retry-current').disabled=next!=='running';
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
// A match protects the utterance boundary only. It never decides what to answer.
let spokenQuestions=new Set();
const questions=new QuestionCollector({isKnownQuestion:text=>spokenQuestions.has(text)});
async function prepareSpeechQuestions(owner,id){
 const [bank,disabled]=await Promise.all([commonEntries||call('common:list'),call('common:disabled',owner)]);
 if(owner!==profileId||owner!==$('profile').value||id!==meetingId||phase!=='starting')return;
 const excluded=new Set(disabled);
 spokenQuestions=new Set(bank.filter(e=>!excluded.has(e.id)&&e.kind!=='knowledge')
  .flatMap(e=>[e.question,...(e.aliases||[])]));
}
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
function setRoutedProject(project){$('condition-project').value=project||'';routedProject=project||null;studio?.scope();}
$('condition-project').addEventListener('input',()=>{routedProject=null;});
function cutSpeechContext(since=performance.now()){
 speechContextSince=since;
 questions.lastSubmittedAt=null;questions.lastTurn=null;questions.termContext=null;
}
const personalControls=[$('prep-use-personal'),$('workspace-use-personal')];
function syncPersonalControls(){
 for(const control of personalControls)control.checked=usePersonal;
 studio?.scope();
 $('trial-personal').textContent=usePersonal?'按需参考个人资料已开启。试问只查看本地结果。':'按需参考个人资料已关闭。试问可查看公共题库结果。';
 $('knowledge-mode').textContent=usePersonal?'个人资料已开启。可参考当前人物启用的资料和问答。':'个人资料已关闭。仍可编辑，试问和面试会跳过个人资料。';
}
for(const control of personalControls)control.onchange=action(async()=>{
 if(usePersonal===control.checked)return;
 usePersonal=control.checked;personalEpoch++;
 contextStart=answerViews.length;cutSpeechContext();
 if(routedProject!==null)setRoutedProject(null);
 trialContext=null;trialPrevious=[];trialAnswer=null;trialTargets=[];$('trial-alias').hidden=true;
 for(const choice of $('trial-result').querySelectorAll('.trial-project-choice'))choice.disabled=true;
 syncPersonalControls();paintView();
 if(draftSource&&!$('draft-evidence').hidden)paintDraftEvidence();
 if(!$('trial-panel').hidden)await paintTrialSuggestions(profileId,personalEpoch);
});
const topicSwitch=/(?:换(?:到|成|一?个)[^，。！？\n]{0,12}(?:行业|场景|话题|业务|项目)|(?:换(?:道|一)?题|下(?:一)?(?:道|个)?题)[，,。；;：:\s]|另起一题|new topic|different industry)/iu;
const dismissedTopic=/(?:(?:不(?:要)?(?:再)?|别)(?:考虑|参考|沿用|聊|讲|谈|说|讨论|结合|提)[^，。！？\n]{0,35}(?:项目|话题|行业)|(?:不是|跳过)[^，。！？\n]{0,35}(?:刚才|之前|这个|那个)[^，。！？\n]{0,12}项目|(?:项目|话题|行业)[^，。！？\n]{0,12}(?:先)?(?:放一放|放一边))/u;
function separateTopic(text){return topicSwitch.test(text)||dismissedTopic.test(text);}
function discardTypedKeys(){
 for(const id of ['api-key','asr-key','vision-key'])$(id).value='';
}
let activePage='prepare';
function showPage(name){
 if(activePage==='settings')discardTypedKeys();
 if(name!=='history'&&activePage==='history')stopHistoryPlayback();
 activePage=name;
 if(windowsReview)void call('bar:page',name).catch(e=>notice(e.message));
 studio?.page(name);document.body.classList.toggle('meeting',name==='workspace');document.querySelectorAll('.page').forEach(e=>e.classList.toggle('active',e.id===name));document.querySelectorAll('.nav').forEach(e=>e.classList.toggle('active',e.dataset.page===name));$('page-title').textContent={prepare:'口答练习',workspace:'面试现场',knowledge:'知识库与问答',history:'面试记录',settings:'服务设置'}[name];}
document.querySelectorAll('.nav').forEach(b=>b.onclick=action(async()=>{if(phase!=='outside')return;notice();showPage(b.dataset.page);if(b.dataset.page==='knowledge')await openKnowledge();if(b.dataset.page==='history')await refreshHistory();if(b.dataset.page==='settings')await loadSettings();}));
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
function clearMeeting(practice=false){
 coachSession=practice;$('session-coach').checked=false;
 speechContextSince=0;
 if(routedProject!==null)setRoutedProject(null);
 interruptedAudio=false;
 resetDialect();
 if($('image-dialog').open)$('image-dialog').close();
 $('image-preview').removeAttribute?.('src');
 images=[];imageRevision++;renderImages();$('question').value='';transcriptDraft=null;submittedInput='';contextStart=0;
 transcriptNodes.clear();const empty=document.createElement('p');empty.id='transcript-empty';empty.className='muted';
 empty.textContent=manual?'仅手动输入，本场不采集或转写声音。':'开始后，对方的发言将出现在这里。';$('transcripts').replaceChildren(empty);
 updateTranscriptNavigation();
 for(const source of ['system','mic']){$(source+'-level').value=0;$(source+'-ready').textContent='未采集';}
 $('audio-status').textContent=manual?'手动输入 · 不采集声音':'未开始采集';$('asr-status').textContent=manual?'':'识别服务待连接';
 spokenQuestions.clear();questions.clear();clearTimeout(questionTimer);answerRequests.clear();answerViews.length=0;currentView=selectedView=null;
 $('question-list').replaceChildren();$('pin-answer').checked=false;elapsed=0;paintView();
}
function clearPersonState(){discardTypedKeys();$('condition-version').value='';setRoutedProject(null);studio?.reset();clearMeeting();clearKnowledge();clearHistoryView();}
$('profile').onchange=action(async()=>{
 const selected=$('profile').value;
 if(!canLeaveEditors()){$('profile').value=profileId;return;}
 clearHistoryView();clearKnowledge();notice();
 const epoch=bankEpoch;
 await stopAudio();await resetContext();
 if(selected!==$('profile').value||epoch!==bankEpoch)return;
 clearPersonState();profileId=selected;syncPrepProfile();notice();await openKnowledge();await refreshHistory();
});
$('new-profile').onclick=()=>{$('profile-name').value='';$('profile-name').setCustomValidity('');$('profile-dialog').showModal();$('profile-name').focus();};$('profile-dismiss').onclick=()=>$('profile-dialog').close();
$('profile-name').oninput=()=>$('profile-name').setCustomValidity('');
let creatingProfile=false;
$('profile-form').onsubmit=action(async e=>{
 e.preventDefault();
 const input=$('profile-name'),name=input.value.trim();
 if(!name){input.setCustomValidity('请填写人物名称。');input.reportValidity();return;}
 if(creatingProfile||!canLeaveEditors())return;
 creatingProfile=true;
 try{
  await stopAudio();await resetContext();
  if(!$('profile-dialog').open)return;
  const p=await call('profiles:save',{name});clearPersonState();await refreshProfiles(p.id);
  await openKnowledge();await refreshHistory();$('profile-dialog').close();$('profile-form').reset();
 }finally{creatingProfile=false;}
});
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
// Only renderer views carry practice state. Nothing about a learner's mark enters
// the question, answer history, follow-up context, or recording events.
function coachReady(view){
 return !!(coachSession&&view?.coach&&view.completed&&view.text.trim()&&answerViews[view.index]===view&&
  view.coach.profileId===profileId&&profileId===$('profile').value&&view.coach.meetingId===meetingId);
}
function paintCoach(view){
 const ready=coachReady(view), revealed=ready&&view.coach.revealed;
 $('coach-panel').hidden=!coachSession;
 $('transcript-panel').hidden=coachSession;
 $('coach-prompt').hidden=!view?.coach||revealed||(!ready&&view.finished);
 $('coach-reveal').disabled=!ready||revealed;
 $('coach-score').hidden=!revealed;
 const next=$('coach-next'), mark=revealed?view.coach.mark:null;
 const suggestions={independent:'换一种问法再答一次，并说清这个方案什么时候不适用。',assisted:'找出刚才靠提示才补上的那一个点，合上参考稿，用自己的话重答。',repeat:'先从原文或题设找一条可核对的依据；没有就明确说缺什么。再用三句话重答：结论、理由、怎么验证。'};
 const nextText=mark&&Object.hasOwn(suggestions,mark)?'下一步：'+suggestions[mark]:'';
 next.hidden=!nextText;
 if(next.textContent!==nextText)next.textContent=nextText;
 const totals={independent:0,assisted:0,repeat:0};
 for(const mark of coachMarks){
  const control=$('coach-'+mark);
  control.disabled=!revealed;
  control.setAttribute('aria-pressed',String(!!revealed&&view.coach.mark===mark));
 }
 if(coachSession)for(const item of answerViews)if(item.coach?.mark)totals[item.coach.mark]++;
 const counted=totals.independent+totals.assisted+totals.repeat;
 const summary=coachSession?`已自评 ${counted} 次\n独立说出　${totals.independent}\n提示后补齐　${totals.assisted}\n仍需练习　${totals.repeat}`:'';
 if($('coach-summary').textContent!==summary)$('coach-summary').textContent=summary;
}
$('coach-reveal').onclick=()=>{
 const view=selectedView;
 if(!coachReady(view)||view.coach.revealed)return;
 view.coach.revealed=true;
 paintView();
 $('answer-details').open=!!view.citations?.length;
 $('answer').focus();
};
for(const mark of coachMarks)$('coach-'+mark).onclick=()=>{
 const view=selectedView;
 if(!coachReady(view)||!view.coach.revealed)return;
 view.coach.mark=mark;
 paintCoach(view);
};
let offlineDrafts=false;
$('spoken-toggle').onclick=()=>{
 if(!selectedView?.completed||$('spoken-guide').hidden)return;
 selectedView.hideSpoken=!selectedView.hideSpoken;
 paintView();
};
// Keep the first spoken sentence in the same node while the explanation
// arrives. No typewriter timer, no HTML parsing, no forced scrolling.
function paintAnswerBody(view,text){
 const node=$('answer');
 const show=!!view&&view.mode==='answer'&&(!view.finished||view.completed)&&
   !/需要澄清|仅提示|未覆盖|相近题/.test(view.route||'')&&text===view.text;
 const key=show?view.requestId:null;
 if(key&&node._request===key&&node._lead&&text.startsWith(node._body)){
   const extra=text.slice(node._body.length);
   if(extra){
     if(node._more.length===0&&/^\s*\n/.test(extra))node._lead.classList.add('has-break');
     node._more.appendData(extra);
   }
   node._body=text;
   return;
 }
 let lead=show&&text.match(/^[^。！？!?\n]{2,110}[。！？!?]/u)?.[0];
 // A bare yes/no is not enough for reading practice. Keep the source text intact.
 if(lead&&/^(?:不是|是的|可以|不可以|不一定|不完全是|不是一回事|不能|对的|没错|当然可以)[。！!]$/u.test(lead)){
   const detail=text.slice(lead.length).match(/^\s*[^。！？!?\n]{4,106}[。！？!?]/u)?.[0];
   lead=detail?lead+detail:null;
 }
 if(lead&&document.createTextNode&&!/^[\s#`*]|https?:\/\//u.test(lead)){
   const strong=document.createElement('strong');strong.className='answer-opening';strong.textContent=lead;
   const rest=text.slice(lead.length);
   if(/^\s*\n/.test(rest))strong.classList.add('has-break');
   const tail=document.createTextNode(rest);
   node.replaceChildren(strong,tail);node._lead=strong;node._more=tail;
 }else{
   node._lead=null;node._more=null;node.textContent=text;
 }
 node._request=key;node._body=text;
}
function paintView(){const view=selectedView,index=view?.index??-1;
 paintCoach(view);
 const masked=view?.coach&&!view.coach.revealed;
 const verifyRole=/^请核对(?:本人分工|项目模型)$/u.test(view?.route||'');
 const pendingQuestion=/请核对本人分工|请核对项目模型|需要澄清|未覆盖|仅提示|相近题参考/.test(view?.route||'');
 const showGuide=!!((offlineDrafts||pendingQuestion||/^口述参考/.test(view?.route||''))&&view?.mode!=='recognize'&&view?.completed&&!masked&&view.text?.trim());
 const tucked=showGuide&&!!view.hideSpoken;
 $('spoken-guide').hidden=!showGuide;
 $('spoken-label').textContent=showGuide?(verifyRole?'先核对资料 · 练习提示':pendingQuestion?'需要澄清':'口述回答'):'';
 $('spoken-toggle').textContent=tucked?'展开参考':'收起参考';
 $('spoken-toggle').setAttribute('aria-expanded',String(!tucked));
 $('answer').hidden=tucked;
 $('answer').classList.toggle('verify-role',verifyRole&&!masked);
 const output=masked||tucked?null:view;
 $('answer-details').hidden=!output;
 const proof=$('fact-source');
 if(proof){
  const verified=output?.citations?.some(x=>x.evidenceType==='本人确认项目卡'||x.evidenceType==='简历项目原文');
  proof.hidden=!verified;
  if(verified){proof.textContent=output.project||'查看项目依据';proof.title='核对本题引用的资料 · '+proof.textContent;}
  else{proof.textContent='';proof.title='核对本题引用的资料';}
 }
 if(answerSource._view!==view)$('answer-details').open=false;
 if(answerSource._view!==view||answerSource._submission!==view?.submission){answerSource.replaceChildren();if(view){answerSource.append(submissionLabel(view)+(view.voiceTurn?.revision>1?' · 题干已更新（第 '+view.voiceTurn.revision+' 版）':''));const details=submissionDetails(view.submission);if(details)answerSource.append(details);}answerSource._view=view;answerSource._submission=view?.submission;}
 $('pin-answer').disabled=!view;$('answer-cancel').disabled=phase!=='running'||!view||view.finished;
$('answer-prev').disabled=index<=0;$('answer-next').disabled=index<0||index===answerViews.length-1;$('answer-latest').disabled=!view||view===currentView;$('answer-position').textContent=view?`${index+1} / ${answerViews.length}`:'';$('answer-question').textContent=view?.question||'';
 const unavailable=masked&&view.finished&&!coachReady(view);
 const fallback=unavailable?(view.kind==='待确认项目'?view.text:'本次未取得完整参考答案，可重新提问。'):'';
 paintAnswerBody(output,masked?fallback:output?.text|| (view?(view.finished?'暂无回答内容。':'正在处理…'):phase==='ready'?'请先核对本场设置。':phase==='ended'?'本场未提问。':coachSession?'输入文字题，发送后先自行口答。':manual?'在下方输入问题，发送后在这里查看回答。':'在下方输入问题，或听取系统声音。'));
 studio?.paint(output,view===currentView&&view?.index>=contextStart&&view?.personalEpoch===personalEpoch);
 $('answer-kind').textContent=masked&&!unavailable?(view.completed?'待揭示':'准备参考答案中'):view?.kind||'等待提问';
 $('timing').textContent=output?.timing||'';
 $('answer-retry-current').hidden=!view||(masked&&!unavailable);
 $('answer-retry-current').disabled=phase!=='running';
 $('answer-personal').textContent=view?(view.usePersonal?'本题设置 · 按需参考个人资料':'本题设置 · 不参考个人资料'):'';
 $('answer-offline-reason').hidden=!output?.offlineReason;
 $('answer-offline-reason').textContent=output?.offlineReason||'';
 const chooser=$('project-choices'), choices=view?.choices;
 if(chooser._choices!==choices||chooser._view!==view){
  chooser._choices=choices;chooser._view=view;chooser.replaceChildren();
  for(const choice of choices||[])chooser.append(button(choice,()=>ask(view.question,'answer',view.speech,{view,project:choice})));
  chooser.hidden=!choices?.length;
 }
 for(const b of chooser.children)b.disabled=phase!=='running'||view?.personalEpoch!==personalEpoch;
 $('answer-project').textContent=[output?.route,output?.project?'本题项目：'+output.project:''].filter(Boolean).join(' · ');
 if($('citations')._items!==output?.citations){renderCitations(output?.citations);$('citations')._items=output?.citations;}}
function selectAnswer(step){const index=selectedView?.index??-1;chooseView(answerViews[Math.max(0,Math.min(answerViews.length-1,index+step))]||null,true);}
$('followup').addEventListener('change',paintView);
$('answer-prev').onclick=()=>selectAnswer(-1);$('answer-next').onclick=()=>selectAnswer(1);$('answer-latest').onclick=()=>chooseView(currentView,true);
$('answer-retry-current').onclick=action(()=>selectedView&&ask(selectedView.input,selectedView.mode,null,{view:selectedView}));
$('pin-answer').onchange=()=>{if(!$('pin-answer').checked)chooseView(currentView);};
document.addEventListener('keydown',event=>{
 if((event.ctrlKey || event.metaKey)&&!event.altKey&&!event.shiftKey&&event.key.toLowerCase()==='p'&&document.body.classList.contains('meeting')&&!document.querySelector('dialog[open]')){
  event.preventDefault();if(!event.repeat)$('pin-answer').click();
 }
});
function measureSpeech(view,final=false){
 if(view.speechEnd==null||!view.text)return;
 const ms=Math.round(performance.now()-view.speechEnd),seconds=(ms/1000).toFixed(2);
 view.firstText??=seconds;
 // A period at the end of a chunk can still be part of a version or numbered list.
 const sentence=/[。！？!?]|[^\d\s]\.(?=\s)/u.test(view.text)||
  (final&&/\S\.\s*$/u.test(view.text)&&!/^\s*\d+\.\s*$/u.test(view.text));
 if(!view.firstSentence&&sentence){view.firstSentence=seconds;view.firstSentenceMs=ms;}
 view.timing='估计说完到首段 '+view.firstText+' 秒'+(view.firstSentence?' · 到首句 '+view.firstSentence+' 秒':'');
}
function answerEvent(e){
 const view=answerRequests.get(e.requestId);
 if(!view||e.profileId!==profileId||e.profileId!==$('profile').value||e.sessionId!==meetingId)return;
 if(e.status==='clarify'){
  view.text=e.choices?.length?'这道题指的是哪个项目？选好后会继续回答原题。':'请在问题里写明项目名称，再发送。';
  view.choices=e.choices;finishView(view,'待确认项目');
 }
 if(e.status==='start'){view.series=e.series;view.project=e.project;view.route=e.route;view.citations=e.citations;view.kind=e.mode==='recognize'?'正在识别题干':e.decision==='direct'?'本地回答':'正在生成';}
 if(e.status==='append'){
  view.text+=e.text;view.kind=e.mode==='recognize'?'正在识别题干':'回答中';
  if(view.speechEnd!=null)measureSpeech(view);
  else {
   if(!view.firstSentence&&view.mode==='answer'&&/[。！？!?]/u.test(view.text))view.firstSentence=((performance.now()-view.askedAt)/1000).toFixed(2);
   view.timing='提交到首段数据 '+(e.firstTokenMs/1000).toFixed(2)+' 秒'+(view.firstSentence?' · 到首句 '+view.firstSentence+' 秒':'');
  }
 }
 if(e.status==='replace'){
  const kept=view.firstSentence&&view.text.match(/^[^。！？!?]+[。！？!?]/u)?.[0];
  view.series=null;view.text=e.text;view.route=e.route;view.citations=e.citations;
  if(!kept||!view.text.startsWith(kept)){
   view.firstText=view.firstSentence=view.firstSentenceMs=null;view.timing='';
  }
  measureSpeech(view);
 }
 if(e.status==='done'){
  measureSpeech(view,true);
  // Commit the observed timestamp only for the final version kept in history.
  if(view.speechEnd!=null&&view.firstSentenceMs!=null&&['voice-auto','transcript-click'].includes(view.submission.kind)){
   call('answer:first-sentence',{profileId:e.profileId,requestId:e.requestId,firstSentenceMs:view.firstSentenceMs})
    .catch(()=>{if(e.profileId===profileId&&e.sessionId===meetingId&&view===selectedView&&e.requestId===view.requestId)notice('首句耗时保存失败。');});
  }
  view.completed=true;
  view.offlineReason=e.offlineReason;
  finishView(view,e.offlineReason?'仅离线参考 · 云端未生成':e.mode==='recognize'?'题干已识别':'回答完成');
  view.timing+=` · 提交到完成 ${(e.elapsedMs/1000).toFixed(2)} 秒`;
  if(e.mode==='recognize'&&view===currentView&&view.personalEpoch===personalEpoch){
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
 if(view===selectedView){
  if(e.status==='append'&&$('answer')._request===view.requestId&&$('answer')._lead&&
      (!view.coach||view.coach.revealed)&&!view.hideSpoken){
    paintAnswerBody(view,view.text);
    $('timing').textContent=view.timing;
  }else paintView();
 }
}
api.on('answer:event',answerEvent);
function contextualView(view){
 return view.mode==='answer'&&(view.usePersonal||view.submission.kind==='manual'||view.submission.audioSource==='system');
}
function latestQuestion(){return answerViews.findLast(view=>view.index>=contextStart&&contextualView(view));}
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
 const earlier=answerViews.slice(view.contextStart,view.index).filter(other=>other.personalEpoch===view.personalEpoch&&contextualView(other));
 const latest=earlier.findLast(other=>other.routing);
 const contextFloor=latest?.contextFloor??view.contextStart;
 const previous=linked?earlier.filter(other=>other.index>=contextFloor&&(!other.finished||other.completed)).slice(-3).flatMap(other=>{
  const personal=other.routing?.personalContext?{personal:true}:{};
  if(!view.usePersonal)return [{role:'user',content:other.input,...personal}];
  const subject=other.routing?.topicQuestion||other.question,project=other.routing?.project;
  const messages=[{role:'user',content:project&&!subject.includes(project)?'关于'+project+'：'+subject:subject,...personal}];
  if(other.completed)messages.push({role:'assistant',content:other.text,...personal});
  return messages;
 }):[];
 return {contextFloor,previous,context:{profileId,sessionId:meetingId,usePersonal:view.usePersonal,
  knowledgeRevision:latest?.routing.knowledgeRevision,...(view.usePersonal&&linked?{project:latest?.routing.project,returnProject:latest?.routing.returnProject}:{})}};
}
function voiceView(turn){return turn&&answerViews.findLast(view=>view.index>=contextStart&&view.voiceTurn?.id===turn.id&&view.speech.generation===audio.generation);}
function hasInputDraft(){return !!$('question').value.trim()&&(!!transcriptDraft||$('question').value!==submittedInput);}
function validatePrompt(prompt){
 if(!prompt)throw Error('请先输入问题或添加截图。');
 if(prompt.length>8000||prompt.includes('\0'))throw Error('请输入有效的问题（最多8000字）。已保留输入内容，请修改后再发送。');
}
async function ask(text,mode='answer',speech=null,retry=null){
 const original=retry?.view,confirmedProject=retry?.project,fresh=!!original&&!confirmedProject;
 if(original&&answerViews[original.index]!==original)return;
 if(confirmedProject&&(!usePersonal||original.personalEpoch!==personalEpoch||!original.choices?.includes(confirmedProject)))return;
 if(phase!=='running')throw new Error('请先开始或继续面试。');
 if(!profileId||profileId!==$('profile').value)return;
 const personal=usePersonal,epoch=personalEpoch;
 const fromInput=text===undefined&&mode==='answer'&&!retry;
 if(fromInput&&transcriptDraft)speech=transcriptDraft;
 const requestImages=fresh?original.requestImages:(confirmedProject||speech)?[]:images.map(i=>i.dataUrl);
 const prompt=mode==='recognize'?'识别图片题干':(typeof text==='string'?text:$('question').value).trim() || (requestImages.length?'请先准确识别图片中的题目，再给出解答。':'');
 validatePrompt(prompt);
 if(fresh&&original.speech)speech={submission:original.submission,reviewed:original.speech.reviewed};
 const input=speech?.turn?.segments.map(entry=>entry.text).join(' ')||prompt;
 const resetTopic=!confirmedProject&&(speech?.turn?.resetTopic||separateTopic(input));
 const termContext=personal&&!resetTopic&&speech?.personalEpoch===epoch&&speech.contextStart===contextStart?speech.termContext:'';
 const currentTerms=speech&&!speech.reviewed&&!confirmedProject&&!requestImages.length;
 const decision=currentTerms?(personal&&!resetTopic&&speech.turn?speech.turn:resolveSpeechTerms(input,termContext,speech.turn?.choice)):null;
 const question=confirmedProject?original.question:decision?.question||(speech?.turn?.resetTopic?prompt:input);
 const automatic=!!speech?.turn&&speech.submission?.kind==='voice-auto';
 const reuse=confirmedProject?original:voiceView(speech?.turn);
 if(!speech&&!retry){clearTimeout(questionTimer);questions.discardIncomplete();}
 if(!reuse&&(fresh||resetTopic)){
  contextStart=answerViews.length;
  if(automatic){speechContextSince=performance.now();questions.termContext=question;}
  else cutSpeechContext();
  if(personal&&resetTopic&&!fresh)setRoutedProject(null);
 }
 const linked=reuse?.linked??(!fresh&&!resetTopic&&mode==='answer'&&$('followup').checked);
 const heardTopics=personal&&linked?topicsBeforeQuestion(question,speech):[];
 const parent=reuse?reuse.parent:linked?latestQuestion():null;
 const view=reuse||{index:answerViews.length,contextStart,linked,parent};
 const requestId=crypto.randomUUID(),owner=profileId,sessionId=meetingId;
 const baseConditions=personal?{...(reuse?.conditions||conditions())}:{};
 if(resetTopic)delete baseConditions.project;
 if(reuse&&!view.finished){
  answerRequests.delete(view.requestId);
  call('answer:cancel',{requestId:view.requestId}).catch(()=>{});
 }
 if(!reuse||view===selectedView)notice(speech&&images.length?'本次转写只发文字，预览图仍在本机。':'');
 Object.assign(view,{requestId,input,question,speech,series:null,voiceTurn:speech?.turn,speechEnd:retry||requestImages.length?null:speech?.end,askedAt:performance.now(),
  text:'',kind:'准备中',timing:'',firstText:null,firstSentence:null,firstSentenceMs:null,citations:[],choices:null,project:null,route:null,routing:null,offlineReason:null,
  uncertainTerm:confirmedProject?view.uncertainTerm:uncertainSpeechTerm(decision?.choices),conditions:baseConditions,
  usePersonal:personal,personalEpoch:epoch,requestImages,
  coach:coachSession&&mode==='answer'&&!speech&&!requestImages.length?{profileId:owner,meetingId:sessionId,revealed:false,mark:null}:null,
  mode,imageRevision:fresh?original.imageRevision:imageRevision,inputRevision,draft:$('question').value,finished:false,completed:false,
  submission:requestImages.length?{kind:'image'}:speech?.submission||view.submission||{kind:'manual'}});
 if(!reuse){
  view.button=button('',()=>chooseView(view,true));const title=document.createElement('div'),source=document.createElement('small');source.className='muted';view.button.append(title,source);
  answerViews.push(view);$('question-list').append(view.button);
 }
 view.button.title=question;view.button.firstElementChild.textContent=question;view.button.querySelector('small').textContent=submissionLabel(view)+(fresh?' · 重答':'');
 if(!reuse)currentView=view;
 if(fromInput){
  submittedInput=$('question').value;transcriptDraft=null;
  if(manual&&mode==='answer'&&!speech&&!requestImages.length)$('question').focus();
 }
 else if(speech&&!automatic&&!retry&&!hasInputDraft()){$('question').value=question;submittedInput=question;inputRevision++;}
 if(!reuse&&(fresh||!$('pin-answer').checked||!selectedView))chooseView(view);else paintView();
 answerRequests.set(requestId,view);
 view.routeReady=(async()=>{
  // A linked submission only waits for retrieval routing. Its answer stream starts independently.
  if(parent&&!view.routeInput)await parent.routeReady;
  if(!answerRequests.has(requestId)||owner!==profileId||owner!==$('profile').value||sessionId!==meetingId)return;
  if(personal&&parent&&!reuse&&parent.routing?.topicChanged&&baseConditions.project===parent.conditions.project){
   if(parent.routing.project)baseConditions.project=parent.routing.project;
   else delete baseConditions.project;
  }
  const requestConditions=confirmedProject?{...baseConditions,project:confirmedProject}:baseConditions;
  const route=view.routeInput??=routingInput(view,linked);
  if(automatic&&!confirmedProject&&Number.isFinite(speech.end)&&speech.turn.segments.every(entry=>Number.isFinite(entry.receivedAt))){
   const submitted=performance.now(),confirmed=Math.max(...speech.turn.segments.map(entry=>entry.receivedAt));
   if(confirmed>=speech.end&&submitted>=confirmed)view.submission={...view.submission,
    asrMs:Math.round(confirmed-speech.end),submitWaitMs:Math.round(submitted-speech.end)-Math.round(confirmed-speech.end)};
  }
  try{
   const {routing}=await call('answer:start',{requestId,profileId:owner,sessionId,question,mode,submission:view.submission,usePersonal:personal,
    uncertainTerm:view.uncertainTerm,...(personal?{heardTopics,confirmedProject}:{}),conditions:requestConditions,context:route.context,previous:route.previous,spoken:!!speech,images:requestImages});
   if(view.requestId!==requestId||owner!==profileId||owner!==$('profile').value||sessionId!==meetingId||answerViews[view.index]!==view)return;
   if(view.finished&&!view.completed&&view.kind!=='待确认项目')return;
   if(fromInput&&manual&&!speech&&!requestImages.length&&view.inputRevision===inputRevision&&
      $('question').value===view.draft&&submittedInput===view.draft){
     $('question').value='';submittedInput='';inputRevision++;
   }
   view.routing=routing;view.contextFloor=routing.resetConversation?view.index:route.contextFloor;
   if(personal&&epoch===personalEpoch&&routing.topicChanged&&view.index>=contextStart&&
    view===answerViews.findLast(other=>other.mode==='answer'&&other.routing&&other.personalEpoch===epoch)&&
    $('condition-project').value.trim()===(view.conditions.project||''))setRoutedProject(routing.project);
  }catch(e){
   if(!answerRequests.has(requestId))return;
   finishView(view,'未完成');view.text=e.message;
   if(view===selectedView){notice(e.message);paintView();}
  }
 })();
 await view.routeReady;
}
// Prevent two pending submissions of one editor revision without blocking a different question.
const sendingDrafts=new Set();
async function submitDraft(){
 const id=[meetingId,inputRevision,imageRevision,personalEpoch,$('question').value].join('|');
 if(sendingDrafts.has(id))return;
 sendingDrafts.add(id);
 try{await ask();}finally{sendingDrafts.delete(id);}
}
$('ask').onclick=action(submitDraft);$('answer-cancel').onclick=action(()=>cancelAnswer(selectedView));$('clear-context').onclick=action(resetContext);
$('question').addEventListener('input',()=>{inputRevision++;submittedInput='';if(!$('question').value.trim())transcriptDraft=null;});
$('question').onkeydown=event=>{
 if(event.key!=='Enter'||!(event.ctrlKey||event.metaKey)||event.isComposing||event.keyCode===229)return;
 event.preventDefault();if(!event.repeat)action(submitDraft)();
};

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
 const reason=offlineDrafts?'离线练习已停用转写和口音重听':!$('source-system').checked?'请开启系统声音':$('review-save').checked&&$('review-offline').checked?'仅本地录音，口音重听不可用':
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
   return ask(text,'answer',{...voiceTiming(t),termContext:node.termContext,personalEpoch:node.personalEpoch,contextStart:node.contextStart,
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
 const available=!offlineDrafts&&$('source-system').checked&&!(save&&$('review-offline').checked);
 boost.disabled=!available;
 paintDialect();
 $('quiet-boost-status').textContent=!available?'当前未使用系统声音转写':boost.checked?'自动 · 转写时放大偏小的系统声音':'已关闭 · 按原音量转写';
 if(offlineDrafts)$('review-offline').checked=save;
 $('review-offline').disabled=offlineDrafts||phase!=='ready'||!save;
 $('audio-start').textContent=save?'双方已同意，开始录音':'开始面试';
 const cloud=offlineDrafts?'离线练习已停用转写。':!dialectKey?'转写需先配置百炼密钥。':'所选声音将发给百炼转写。';
 $('review-start-note').textContent=save
   ? ($('review-offline').checked?'本场仅在本机录音。':cloud)+'结束后按音源保存原始 WAV，可从面试记录打开。请先取得双方同意。'
   : cloud+'本场仅保留已完成的问答记录。';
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
  if(offlineDrafts||$('review-offline').checked){noTranscription('本段仅本地录音，未开启转写');return;}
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
 $('review-save').checked=windowsReview;$('review-offline').checked=offlineDrafts&&windowsReview;$('review-indicator').hidden=true;
 if(windowsReview){$('source-system').checked=true;$('source-mic').checked=true;}
 manual=$('session-manual').checked;
 const practice=manual&&!$('coach-option').hidden&&$('session-coach').checked;
 clearMeeting(practice);
 notice();showPage('workspace');setPhase('ready');paintView();$('audio-start').focus();
};
async function startMeeting(){
 const resuming=phase==='paused';
 if(!resuming&&phase!=='ready')return;
 notice();
 if(manual){setPhase('running');paintView();$('question').focus();return;}
 if(offlineDrafts&&(!windowsReview||!$('review-save').checked))throw Error('离线练习不提供实时转写。请返回准备页选择「仅手动输入问题」，或征得同意后勾选本机录音。');
 if(!resuming&&!$('source-system').checked&&!$('source-mic').checked)throw new Error('请至少选择一种声音来源，或返回准备页勾选「仅手动输入问题」。');
 setPhase('starting');
 try{
  if(resuming&&review?.finishing){await review.finishing;if(phase!=='starting')return;}
  if($('source-system').checked){
   const id=meetingId;
   spokenQuestions.clear();
   await prepareSpeechQuestions(profileId,id);
   if(phase!=='starting'||id!==meetingId)return;
  }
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
 if(!usePersonal)questions.termContext=questions.lastSubmittedAt===null?null:'';
 const recent=recentQuestion();
 const text=questions.flush(undefined,usePersonal?recent:recent?'上文':'');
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
  if(t.source==='system'&&!questions.segments.get(t.segmentId)?.submitted&&separateTopic(t.text))
   cutSpeechContext(Number.isFinite(start)?Math.max(speechContextSince,start):performance.now());
  node.dataset.revision=String(t.revision);
  if(windowsReview&&t.source==='system')rememberDialectSentence(t,node);
  // An older transcript belongs to the topic heard at the time, even if clicked later.
  if(node.personalEpoch===undefined){node.personalEpoch=personalEpoch;node.contextStart=contextStart;node.termContext=recentQuestion();}
  const speech={...voiceTiming(t),termContext:node.termContext,personalEpoch:node.personalEpoch,contextStart:node.contextStart,
   submission:transcriptSubmission('transcript-click',t.source,[t])};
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
   notice('已把转写放入输入框。改字后点“发送”只提交文字，预览截图不会附带。');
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
$('image-dialog').onclose=()=>$('image-preview').removeAttribute('src');
api.on('capture:shortcut',action(async()=>{
 if(offlineDrafts||phase!=='running'||document.querySelector('dialog[open]'))return;
 await capture('region',true);
}));
api.on('capture:result',image=>{if(offlineDrafts||image.sessionId&&image.sessionId!==meetingId)return;if(phase!=='running'){notice('截图未加入。请在本场面试进行时使用截图提问。');return;}if(images.length>=4){notice('最多保留4张截图，请先移除一张。');return;}images.push(image);imageRevision++;questions.clear();clearTimeout(questionTimer);renderImages();notice('截图仅在本机预览。点“仅识别题干”或手动发图才会上传，转写提问不附图。');});
api.on('capture:cancelled',()=>notice('截图已取消，未上传。'));api.on('capture:error',e=>notice(e.safeMessage||e.message||'截图失败，请重试'));
async function capture(mode,shortcut=false){
 if(offlineDrafts||phase!=='running')return;
 if(images.length>=4)throw Error('最多保留4张截图，请先移除一张。');
 const result=await call('capture:start',{...(!shortcut&&{displayId:$('display').value}),mode,sessionId:meetingId});if(result.status==='busy')notice('已有框选正在进行，请完成或按 Esc 取消。');if(result.status==='error')throw new Error('截图无法开始：'+result.code);}
$('capture-region').onclick=action(()=>capture('region'));$('capture-screen').onclick=action(()=>capture('screen'));

let docItem=null,personalRecords=null,bankEpoch=0,knowledgeRead=0,commonRead=0;
let disabledCommon=null,practiceOnly=false,activeStage='';
function currentBank(owner,epoch){
 return !!owner&&owner===profileId&&owner===$('profile').value&&epoch===bankEpoch;
}
function clearKnowledge(){
 packs?.dismiss();
 bankEpoch++;personalRecords=disabledCommon=null;
 resetQAEditor();resetDocEditor();closeDrafts();resetBulk(true);closeTrial();
 $('doc-editor').open=$('qa-bulk').open=false;
 clearFilters('knowledge');clearFilters('common');
 $('common-path').value=commonPaths?.[0]?.name||'';
 $('common-stages').hidden=true;
 $('common-near').disabled=true;$('common-similar').hidden=true;$('common-similar').replaceChildren();
 $('common-main').disabled=$('common-all').disabled=true;
 $('knowledge-list').replaceChildren();$('common-results').replaceChildren();
 $('knowledge-count').textContent='点「刷新」查看当前人物的资料与问答。';
 $('common-count').textContent='';
 $('common-enable').disabled=$('common-disable').disabled=true;
}
function qaFields(){
 return [$('qa-question').value,$('qa-answer').value,$('qa-project').value,$('qa-version').value,$('qa-aliases').value,$('qa-confirm').checked];
}
function qaDirty(){
 const item=qaId?.id?qaId:null;
 const original=[item?.question,item?.answer,item?.conditions?.project,item?.conditions?.technologyVersion,
   item?.aliases?.join('\n'),!!item?.aliases?.length&&!!item.aliasesConfirmed];
 return qaFields().some((field,i)=>field!==(original[i]??''));
}
function docDirty(){
 const item=docItem?.id?docItem:null;
 return $('doc-title').value!==(item?.title||'')||$('doc-text').value!==(item?.text||'').replace(/\r\n?/g,'\n');
}
function canLeaveEditors(){
 rememberDraft();
 const draftDirty=draftEdits.size>0;
 return !(qaDirty()||docDirty()||$('qa-paste').value||draftDirty)||confirm('切换人物会清空未保存的问答、资料和导入草稿。继续切换？');
}
function resetQAEditor(){
 qaId=null;$('qa-form').reset();$('editor-title').textContent='新建问答对';$('qa-note').textContent='';
}
function resetDocEditor(){
 docItem=null;$('doc-form').reset();$('doc-heading').textContent='粘贴文本资料';$('doc-note').textContent='';
}
function paintEditorNotes(){
 const disabled='已停用，保存后仍停用。需要时在列表中启用。';
 $('qa-note').textContent=qaId?.enabled===false?disabled:qaId?.commonId?
  '内置原题 #'+qaId.commonId+' 的个人草稿。请改成自己的说法，核实个人经历后保存。原版和同义问法不会改动。':'';
 $('doc-note').textContent=[docItem?.sourceName,docItem?.enabled===false?disabled:
  docItem?.id?'只修改本机资料，保留来源和格式。':docItem?'这是公共参考笔记。核对后点「保存资料」，请勿当作个人经历。':''].filter(Boolean).join(' · ');
}
function loadQAEditor(item){
 if(qaDirty()&&!confirm('替换当前未保存的问答草稿？'))return false;
 qaId=item;
 const title=item.id?'编辑问答':'核对问答草稿';
 $('editor-title').textContent=item.conditions?.role?title+' · 角色：'+item.conditions.role:title;
 $('qa-question').value=item.question||'';$('qa-answer').value=item.answer||'';
 $('qa-project').value=item.conditions?.project||'';$('qa-version').value=item.conditions?.technologyVersion||'';
 $('qa-aliases').value=(item.aliases||[]).join('\n');
 $('qa-confirm').checked=!!item.id&&!!item.aliases?.length&&item.aliasesConfirmed===true;
 paintEditorNotes();$('editor-title').scrollIntoView({block:'start'});$('qa-answer').focus();
 return true;
}
function loadDocEditor(item){
 if(docDirty()&&!confirm('替换当前未保存的资料草稿？'))return;
 docItem=item;$('doc-heading').textContent=item.id?'编辑资料':'核对笔记草稿';
 $('doc-title').value=item.title;$('doc-text').value=item.text;
 paintEditorNotes();$('doc-editor').open=true;$('doc-editor').scrollIntoView({block:'start'});$('doc-text').focus();
}
for(const field of ['qa-question','qa-answer','qa-project','qa-version','qa-aliases'])$(field).oninput=()=>{$('qa-confirm').checked=false;};
const prepTopics=[
 ['你目前在职吗？','你现在是在职还是离职？','你已经离职了吗？'],
 ['你的离职原因是什么？','为什么考虑离职？','为什么换工作？'],
 ['你什么时候能到岗？','最早什么时候可以入职？','到岗时间是多久？'],
 ['你的期望薪资是多少？','你的薪资要求是多少？','期望月薪是多少？'],
 ['你上一份工作的薪资是多少？','你之前的薪资是多少？'],
 ['你现在在哪个城市？','你目前在哪座城市？'],
 ['你最近在学什么？','最近学了哪些新东西？'],
 ['你接下来的职业规划是什么？','你有什么职业规划？'],
 ['这个项目你负责什么？','你在这个项目里负责哪些模块？'],
 ['这个项目实际有多少人参与？','这个项目组有几个人？'],
 ['这个项目缓存里放的是什么？','这个项目缓存了哪些内容？'],
 ['这个项目的缓存命中率是怎么统计的？','这个项目怎么计算缓存命中率？'],
 ['这个项目实际用的是什么模型？','这个项目使用了哪些模型？']
];
prepTopics.forEach(([q],i)=>{const item=document.createElement('option');item.textContent=q;item.value=String(i);$('qa-topic').append(item);});
$('qa-topic').onchange=action(async()=>{
 const select=$('qa-topic'),chosen=prepTopics[select.value];
 select.value='';
 if(!chosen||!offlineDrafts)return;
 const owner=profileId,epoch=bankEpoch;
 if(!currentBank(owner,epoch))return;
 const [question,...aliases]=chosen;
 const rows=await call('qa:list',owner);
 if(!currentBank(owner,epoch))return;
 const variants=rows.filter(r=>questionKey(r.question)===questionKey(question));
 if(variants.length>1){showVariants(question);notice('已存有不同版本，请从列表选一个核对。');return;}
 const row=variants[0];
 if(loadQAEditor(row||{question,aliases,answer:''})&&!row)
   $('qa-note').textContent=question.includes('项目')?'请限定项目。口径、时间和数据来源要能核对。':'回答只保存到当前人物。具体时间、金额或状态发生变化后请更新。';
});
$('reset-editor').onclick=()=>{if(!qaDirty()||confirm('清空未保存的问答草稿？'))resetQAEditor();};
$('doc-reset').onclick=()=>{if(!docDirty()||confirm('清空未保存的资料草稿？'))resetDocEditor();};
function clearFilters(prefix){
 for(const field of ['filter','kind','status'])$(prefix+'-'+field).value='';
 if(prefix==='common'){
  $('common-path').value=$('common-theme').value=$('common-topic').value='';$('common-prompt').hidden=true;
  activeStage='';$('common-core').checked=false;
  practiceOnly=false;$('common-practice').setAttribute('aria-pressed','false');
 }
}
function bankFilter(prefix){
 const term=$(prefix+'-filter').value.trim().toLowerCase(),kind=$(prefix+'-kind').value,status=$(prefix+'-status').value;
 return (type,enabled,fields)=>(!kind||kind===type)&&(!status||enabled===(status==='enabled'))&&
  (!term||fields.some(value=>String(value||'').toLowerCase().includes(term)));
}
function bankText(tag,content,style=''){
 const el=document.createElement(tag);el.className=style;el.textContent=content;return el;
}
function stateTag(enabled){
 return bankText('span',enabled?'已启用':'已停用','bank-state');
}
function showKnowledge(reset=false){
 const list=$('knowledge-list'),snapshot=personalRecords;
 if(!snapshot)return;
 const {docs,qa}=snapshot,items=[...qa,...docs],matches=bankFilter('knowledge');
 const filtered=items.filter(item=>matches(item.question?'qa':'document',item.enabled!==false,
   [item.title,item.text,item.sourceName,item.question,item.answer,...(item.aliases||[]),...Object.values(item.conditions||{})]));
 $('knowledge-count').textContent=`已启用 ${items.filter(r=>r.enabled!==false).length} / ${items.length} 条 · 筛选出 ${filtered.length} 条`;
 const scroll=reset?0:list.scrollTop;
 list.replaceChildren();
 if(!filtered.length)list.textContent=items.length?'没有匹配的资料或问答，请调整筛选。':'暂无资料。导入文档，或保存第一条问答。';
 for(const item of filtered){
  const enabled=item.enabled!==false,isQA=!!item.question;
  const card=bankText('article','','record bank-item'),actions=bankText('div','','bank-actions');
  card.dataset.recordId=item.id;card.dataset.enabled=String(enabled);
  const meta=[isQA?'问答':'资料','版本 '+item.revision,item.sourceName,...Object.values(item.conditions||{})].filter(Boolean).join(' · ');
  card.append(stateTag(enabled),bankText('small',meta),bankText('strong',item.question||item.title));
  const body=item.answer||item.text;
  card.append(bankText('p',body.length>170?body.slice(0,170)+'…':body));
  const add=(label,fn)=>actions.append(button(label,()=>{if(snapshot===personalRecords)return fn();}));
  if(isQA){
   add('编辑',()=>loadQAEditor(item));
   add('试问',()=>tryQuestion(item.question));
  }else{
   add('编辑资料',()=>loadDocEditor(item));
   add(item.title.startsWith('已确认')?'核对和修改':'整理个人资料',()=>openDrafts(item,docs));
  }
  add(enabled?'停用':'启用',()=>togglePersonal(item));
  add('删除',()=>deletePersonal(item));
  card.append(actions);list.append(card);
 }
 list.scrollTop=scroll;
}
async function openKnowledge(){
 // Opening only public material in privacy mode must not trigger a personal lookup.
 if(usePersonal)return refreshKnowledge();
 if($('common-bank').open)return refreshCommon();
}
async function refreshKnowledge(){
 const owner=profileId,epoch=bankEpoch,read=++knowledgeRead;
 if(!currentBank(owner,epoch))return;
 const [docs,qa]=await Promise.all([call('documents:list',owner),call('qa:list',owner)]);
 if(!currentBank(owner,epoch)||read!==knowledgeRead)return;
 const byQuestion=new Map();
 for(const row of qa){
  const key=questionKey(row.question);
  if(!byQuestion.has(key))byQuestion.set(key,[]);
  byQuestion.get(key).push(row);
 }
 personalRecords={docs,qa,byQuestion};showKnowledge();
 if(draftSource){
  draftDocuments=docs;
  if(!$('draft-evidence').hidden&&!docs.some(d=>d.id===draftSource.id&&d.revision===draftSource.revision))paintDraftEvidence();
 }
 if($('common-bank').open)await refreshCommon();
}
async function togglePersonal(item){
 const owner=profileId,epoch=bankEpoch,enabled=item.enabled===false;
 if(!currentBank(owner,epoch))return;
 await call('knowledge:enable',{profileId:owner,kind:item.question?'qa':'document',ids:[item.id],enabled});
 if(!currentBank(owner,epoch))return;
 closeTrial();await refreshKnowledge();
 if(!currentBank(owner,epoch))return;
 // Only advance an open editor's revision when this toggle was its sole change.
 const fresh=(item.question?personalRecords.qa:personalRecords.docs).find(row=>row.id===item.id);
 if(fresh&&fresh.revision===item.revision+1&&fresh.enabled===enabled){
  const rebase=old=>old?.id===item.id&&old.revision===item.revision?fresh:old;
  if(item.question)qaId=rebase(qaId);
  else{
   docItem=rebase(docItem);draftSource=rebase(draftSource);
   if(drafts)drafts=drafts.map(rebase);
   if(draftSource===fresh)paintDraftEvidence();
  }
  paintEditorNotes();
 }
 notice((item.question?'个人问答':'资料')+(enabled?'已启用。':'已停用。'));
}
async function deletePersonal(item){
 const owner=profileId,epoch=bankEpoch;
 if(!currentBank(owner,epoch)||!confirm('删除这条记录及其编辑草稿？仅想停止引用，可选择「停用」。'))return;
 await call((item.question?'qa':'documents')+':delete',{profileId:owner,id:item.id});
 if(!currentBank(owner,epoch))return;
 if(item.question&&qaId?.id===item.id)resetQAEditor();
 if(!item.question&&docItem?.id===item.id)resetDocEditor();
 if(!item.question&&(draftSource?.id===item.id||drafts?.some(d=>d.id===item.id)))closeDrafts();
 closeTrial();await refreshKnowledge();
}
$('knowledge-filter').oninput=$('knowledge-kind').onchange=$('knowledge-status').onchange=()=>showKnowledge(true);
$('knowledge-reset').onclick=()=>{clearFilters('knowledge');showKnowledge(true);};
$('refresh-knowledge').onclick=action(refreshKnowledge);
let draftSource, drafts, draftDocuments, commonEntries, commonThemes, commonPaths;
// Textareas normalize CRLF. Keep unsaved edits separate from the source used for revision checks.
const draftEdits=new Map();
let activeDraft=-1;
function rememberDraft(){
 const original=drafts?.[activeDraft];
 if(!original)return;
 const title=$('draft-title').value,body=$('draft-body').value;
 if(title===original.title&&body===original.text.replace(/\r\n?/g,'\n'))draftEdits.delete(activeDraft);
 else draftEdits.set(activeDraft,{title,text:body});
}
function canDiscardDrafts(){
 rememberDraft();
 return !draftEdits.size||confirm('有未保存的摘要或项目卡。放弃这些修改？');
}
function clearDraftEvidence(){
 if($('draft-evidence-summary').textContent&&$('notice').textContent===$('draft-evidence-summary').textContent)notice();
 $('draft-evidence').hidden=true;$('draft-evidence').open=false;
 $('draft-evidence-summary').textContent=$('draft-evidence-note').textContent=$('draft-location').textContent='';
 $('draft-evidence-list').replaceChildren();
}
function closeDrafts(){activeDraft=-1;draftEdits.clear();draftSource=null;drafts=[];draftDocuments=[];clearDraftEvidence();$('draft-panel').hidden=true;$('draft-title').value='';$('draft-body').value='';$('draft-original').value='';$('draft-select').replaceChildren();$('draft-source').textContent='';}
function locateDraftEvidence(source,fact){
 if(source!==draftSource||source.profileId!==profileId||profileId!==$('profile').value)return;
 if(!draftDocuments.some(d=>d.id===source.id&&d.revision===source.revision))return;
 const original=$('draft-original'),lf=text=>text.replace(/\r\n?/g,'\n');
 if(original.value!==lf(source.text)||source.text.slice(fact.start,fact.end)!==fact.text){
  $('draft-location').textContent='原文已变动，请重新打开这份资料。';return;
 }
 // Source offsets and textarea selections both use UTF-16. The textarea normalizes line breaks.
 const start=lf(source.text.slice(0,fact.start)).length,end=start+lf(fact.text).length;
 original.focus();original.setSelectionRange(start,end);original.scrollIntoView({block:'nearest'});
 $('draft-location').textContent='已选中原文第 '+original.value.slice(0,start).split('\n').length+' 行起的内容。';
}
function paintDraftEvidence(){
 const item=draftSource,panel=$('draft-evidence'),list=$('draft-evidence-list');
 clearDraftEvidence();
 if(!item||item.title.startsWith('已确认')||(!item.resumeSource&&!/简历|履历|\bresume\b/i.test(item.title)))return;
 panel.hidden=false;panel.open=true;
 function status(state,summary,note){
  panel.dataset.state=state;$('draft-evidence-summary').textContent=summary;
  $('draft-evidence-note').textContent=note;
 }
 if(item.resumeSource===false)return status('excluded','来源不适用','请检查标题和文件来源。示例、模板和备考资料不能当作本人简历。');
 if(!draftDocuments.some(d=>d.id===item.id&&d.revision===item.revision))
  return status('stale','原资料已更新','请保留未保存的草稿，重新打开原资料后再核对。');
 const manual='请检查原文是否缺字或错行，也可以选中原文后新建项目卡。';
 let result;
 try{result=inspectResume(item.text);}
 catch{return status('empty','识别失败，无法检查项目依据',manual);}
 const {projects,warnings}=result;
 const reason=item.enabled===false?'资料已停用':!usePersonal?'个人资料已关闭':'';
 const valid=f=>Number.isInteger(f.start)&&Number.isInteger(f.end)&&f.start>=0&&f.end>f.start&&
    f.end<=item.text.length&&item.text.slice(f.start,f.end)===f.text;
 const labels={scope:'项目范围',duty:'职责',tech:'技术与选型',metric:'指标',background:'背景',outcome:'结果'};
 const counts=facts=>['本人职责 '+facts.filter(f=>f.kind==='duty'&&f.owner==='person').length,
   '技术与选型 '+facts.filter(f=>f.kind==='tech').length,'指标 '+facts.filter(f=>f.kind==='metric').length,...(facts.some(f=>f.topic)?['分项待核 '+facts.filter(f=>f.topic&&f.owner==='unknown').length]:[])].join(' · ');
 const matched=[];
 let verified=0,broken=false;
 for(const project of projects){
  const facts=project.facts.filter(valid),eligible=facts.filter(f=>!f.excluded);
  const bound=project.verified&&eligible.some(f=>f.owner==='person'||f.kind==='metric'||f.kind==='tech'||project.split&&f.kind==='scope');
  if(facts.length!==project.facts.length)broken=true;
  if(bound){verified++;for(const fact of eligible)matched.push(fact);}
  const section=document.createElement('details'),heading=bankText('summary',project.ordinal+' · '+project.name);
  heading.append(bankText('span',bound?counts(eligible):'项目归属待核对，未计入'));
  section.open=verified===1&&bound;section.append(heading);
  const aliases=project.aliases.filter(a=>a!==project.name.replace(/\s/gu,''));
  if(aliases.length)section.append(bankText('p','别名　'+aliases.join('、'),'hint'));
  const title={start:project.start,end:project.headingEnd,text:item.text.slice(project.start,project.headingEnd)};
  if(valid(title)){
   const showTitle=button('定位项目标题',()=>locateDraftEvidence(item,title));
   showTitle.type='button';showTitle.className='evidence-heading';
   showTitle.setAttribute('aria-label','定位项目标题，'+project.name);section.append(showTitle);
  }
  if(!facts.length)section.append(bankText('p','暂无可定位的原句，请手动核对。','hint'));
  for(const [i,fact] of facts.entries()){
   const row=bankText('div','','evidence-row'),text=bankText('p','');
   const owner=fact.excluded?'否定、计划或待核，已排除':!bound?'项目归属待核对':
     fact.owner==='person'?'本人':fact.owner==='team'?'团队':fact.topic?'模块说明，个人动作待核对':'归属待核对';
   row.dataset.review=String(!!fact.excluded||!bound||fact.owner!=='person');
   text.append(bankText('strong',[fact.group||fact.parent,owner,labels[fact.kind]].filter(Boolean).join(' · ')),fact.text);
   const locate=button('定位原文',()=>locateDraftEvidence(item,fact));
   locate.type='button';locate.setAttribute('aria-label','定位原文，'+project.name+'，第 '+(i+1)+' 条'+labels[fact.kind]);
   row.append(text,locate);section.append(row);
  }
  list.append(section);
 }
 list.scrollTop=0;
 const partial=broken||result.status!=='ready'||verified<projects.length;
 const summary=verified?[(reason?reason+'，仅预览':'可匹配')+' '+verified+' 个项目',counts(matched),
   ...(partial?['部分待核对']:[])].join(' · '):'没有可匹配的项目';
 const routingNote=draftDocuments.some(d=>d.enabled!==false&&/^已确认项目卡/u.test(d.title))?'已确认项目卡优先，下方数字仅为本份简历的结构预览。':
   draftDocuments.filter(d=>d.enabled!==false&&d.resumeSource).length>1?'当前有多份简历启用。下方仅预览本份内容，请停用其他版本再试问。':'';
 const note=[routingNote,...warnings,broken?'部分原句无法定位，已从统计中排除。':'',
  verified?'按原句统计。技术和指标包括项目层面的记录，归属待核对或团队成果不能算作本人贡献。':warnings.length?'':manual];
 return status(!verified?'empty':reason?'inactive':partial?'partial':'ready',summary,note.filter(Boolean).join(' '));
}
function selectDraft(){
 rememberDraft();activeDraft=Number($('draft-select').value);
 const draft=draftEdits.get(activeDraft)||drafts[activeDraft];
 if(!draft)return;
 $('draft-title').value=draft.title;$('draft-body').value=draft.text;
}
function openDrafts(item,docs){
 if(item.profileId!==profileId||item.profileId!==$('profile').value)return;
 if(draftSource&&!canDiscardDrafts())return;
 activeDraft=-1;draftEdits.clear();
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
 selectDraft();$('draft-panel').hidden=false;
 paintDraftEvidence();
 $('draft-panel').scrollIntoView({block:'start'});
}
$('draft-select').onchange=selectDraft;$('draft-close').onclick=()=>{if(canDiscardDrafts())closeDrafts();};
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
  const saved=await call('documents:save',{profileId:owner,id:draft.id,revision:draft.revision,title,text:body,format:draft.format||'txt',sourceName:draft.sourceName??(source.sourceName||source.title).slice(0,300)+' · 版本 '+source.revision});
  if(owner!==profileId||owner!==$('profile').value||source!==draftSource)return;
  drafts[index]=saved;
  const snapshot=activeDraft===index?{title:$('draft-title').value,text:$('draft-body').value}:draftEdits.get(index);
  if(snapshot?.title.trim()===title&&snapshot.text.trim()===body){
   draftEdits.delete(index);
   if(activeDraft===index){$('draft-title').value=title;$('draft-body').value=body;}
  }
  $('draft-select').options[index].textContent=saved.title;if(source.id===saved.id)draftSource=saved;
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

let trialEpoch=0,trialSequence=0,trialOutputEpoch=null,trialContext=null,trialPrevious=[],trialAnswer=null,trialTargets=[];
function clearTrial(){
 ++trialEpoch;trialOutputEpoch=trialContext=null;trialPrevious=[];trialAnswer=null;trialTargets=[];
 $('trial-form').reset();$('trial-result').replaceChildren();$('trial-alias').hidden=true;$('trial-alias-target').replaceChildren();
}
function closeTrial(){clearTrial();$('trial-panel').hidden=true;$('trial-suggestions').replaceChildren();}
async function paintTrialSuggestions(owner,epoch){
 const list=$('trial-suggestions'),sequence=trialEpoch;
 list.replaceChildren();
 const suggestions=usePersonal?trialSuggestions((await call('documents:list',owner)).filter(item=>item.enabled!==false)):
  ['RAG 的检索和重排有什么区别？','如果业务方不同意上线，你会怎么沟通？'];
 if(sequence!==trialEpoch||epoch!==personalEpoch||owner!==profileId||owner!==$('profile').value||$('trial-panel').hidden)return;
 list.replaceChildren(...suggestions.map(question=>button(question,()=>{
  $('trial-question').value=question;return runTrial(question);
 })));
}
async function openTrial(){
 const owner=profileId;
 if(!owner||owner!==$('profile').value)return;
 if($('trial-panel').hidden)clearTrial();
 $('trial-panel').hidden=false;$('trial-panel').scrollIntoView({block:'nearest'});$('trial-question').focus();
 await paintTrialSuggestions(owner,personalEpoch);
}
async function runTrial(input,confirmedProject,keepAnswers=false,study){
 const question=input.trim(),owner=profileId;
 if(!question)throw Error('请输入要试问的问题。');
 if(!owner||owner!==$('profile').value||$('trial-panel').hidden)return;
 const epoch=trialEpoch,sequence=++trialSequence,out=$('trial-result'),personal=usePersonal,submittedEpoch=personalEpoch;
 const resetTopic=separateTopic(question);
 if(resetTopic&&!keepAnswers){trialContext=null;trialPrevious=[];if(personal)setRoutedProject(null);}
 const selectedConditions=personal?conditions():{};
 if(resetTopic)delete selectedConditions.project;
 if(personal&&confirmedProject)selectedConditions.project=confirmedProject;
 const previous=keepAnswers?[]:trialPrevious;
 trialAnswer=null;trialTargets=[];$('trial-alias').hidden=true;
 const pending=document.createElement('p');
 pending.textContent=personal?'正在查找本地资料…':'正在查找公共题库…';
 if(keepAnswers||trialOutputEpoch!==submittedEpoch)out.append(pending);else out.replaceChildren(pending);
 trialOutputEpoch=submittedEpoch;
 const isVisible=()=>epoch===trialEpoch&&owner===profileId&&owner===$('profile').value&&
  !$('trial-panel').hidden&&Array.from(out.children).includes(pending);
 let result,qa;
 try{
  [result,qa]=await Promise.all([call('answer:trial',{profileId:owner,question,usePersonal:personal,...(study?{study}:{}),
   ...(personal?{confirmedProject}:{}),conditions:selectedConditions,previous,
   context:{...trialContext,profileId:owner,usePersonal:personal}}),personal?call('qa:list',owner):[]]);
 }catch(error){if(isVisible())pending.textContent=error.message;return;}
 if(!isVisible())return;
 const row=document.createElement('div'),title=document.createElement('div'),heading=document.createElement('strong'),meta=document.createElement('p'),detail=document.createElement('p');
 row.className='record';
 title.className='answer-question-row';
 heading.textContent=question;
 title.append(heading,button('按当前设置重答',()=>runTrial(question,undefined,true,study)));
 meta.className='muted';meta.textContent=[result.needsProjectClarification?'待确认项目':result.route,personal?'按需参考个人资料':'不参考个人资料',...Object.values(result.conditions)].filter(Boolean).join(' · ');
 row.append(title,meta);
 if(result.studyParents){
  if(result.studyParents.length)row.append(bankText('p',result.studyParents.map((q,i)=>(i?'上次追问':'主问')+'　'+q).join('\n'),'muted'));
  row.append(bankText('p','仅供练习，不作为本人经历。想换个条件，可在输入框改写后点「查看本地结果」。','muted'));
 }else if(study&&result.route!=='个人原答案'){
  row.append(bankText('p','当前问题带有个人资料或适用条件，已按这些信息重新查找。','muted'));
 }
 for(const option of result.matchingLessons||[]){
  row.append(button('查看同题讲稿 #'+option.id+(option.turn?' · 追问 '+option.turn:''),()=>{
   if(epoch===trialEpoch&&owner===profileId&&owner===$('profile').value&&personalEpoch===submittedEpoch&&sequence===trialSequence&&
      $('trial-question').value.trim()===question)return tryQuestion(question,option);
   notice('题目或设置已变化，请先点「查看本地结果」。');
  }));
 }
 row.append(detail);pending.replaceWith(row);
 const sameMode=submittedEpoch===personalEpoch&&sequence===trialSequence;
 if(sameMode){
  if(result.resetConversation||keepAnswers)trialPrevious=[];
  if(personal&&result.topicChanged&&$('condition-project').value.trim()===(selectedConditions.project||''))setRoutedProject(result.project);
  trialContext={knowledgeRevision:result.knowledgeRevision,...(personal?{project:result.project}:{})};
 }
 if(result.needsProjectClarification){
  detail.textContent=result.projectChoices?.length?'这道题指的是哪个项目？':'请在问题里写明项目名称，再试问。';
  if(sameMode&&personal)for(const project of result.projectChoices||[]){
   const choice=button(project,()=>{if(submittedEpoch===personalEpoch)return runTrial(question,project);});
   choice.classList.add('trial-project-choice');row.append(choice);
  }
  return;
 }
 // Keep a teaching example out of the next question's evidence and out of personal alias suggestions.
 if(result.studyParents){
  detail.textContent=result.answer;
  const citations=document.createElement('div');citations.className='citations';renderCitations(result.items,citations);row.append(citations);
  if(sameMode){trialContext=null;trialPrevious=[];}
  return;
 }
 const subject=result.topicQuestion||question;
 const contextualQuestion=result.project&&!subject.includes(result.project)?'关于'+result.project+'：'+subject:subject;
 if(sameMode){
  const scoped=result.personalContext?{personal:true}:{};
  trialPrevious.push({role:'user',content:personal?contextualQuestion:question,...scoped});
  // Keep the turn boundary used by live routing for personal mode.
  if(personal)trialPrevious.push({role:'assistant',content:result.answer||'',...scoped});
  trialPrevious=trialPrevious.slice(personal?-6:-3);
 }
 detail.textContent=result.decision==='direct'?result.answer:result.items.length?'面试时会参考下列材料。请检查原文是否包含题目所需的事实。':
  personal?'当前没有可引用的本地材料。可补充原文或保存一条自己的问答。':'公共题库没有可引用的答案。';
 if(result.decision!=='direct' && result.reasons?.length){
  const reason=document.createElement('p');reason.className='muted';reason.textContent=result.reasons.join('。');row.append(reason);
 }
 if(result.items.length){
  const citations=document.createElement('div');citations.className='citations';renderCitations(result.items,citations);
  row.append(citations);
 }
 if(sameMode&&(result.decision!=='direct'||/离线参考说法|相近题参考|本地未覆盖/u.test(result.route))){
  const panel=bankText('div','','trial-study');
  panel.hidden=true;
  const lookup=button('找相近题',async()=>{
   const active=()=>epoch===trialEpoch&&submittedEpoch===personalEpoch&&sequence===trialSequence&&
    owner===profileId&&owner===$('profile').value&&!$('trial-panel').hidden&&Array.from(out.children).includes(row);
   if(!active())return;
   if(!panel.hidden){panel.hidden=true;lookup.textContent='找相近题';return;}
   const [bank,excluded]=await Promise.all([commonEntries||call('common:list'),call('common:disabled',owner)]);
   if(!active())return;
   const options=similarStudyQuestions(question,bank,new Set(excluded));
   panel.textContent=options.length?'相关练习 · 请自行核对数字、条件和适用场景。选择题目只查看原文。':'暂无相近题，可换成核心技术词再试。';
   for(const entry of options){
    const details=document.createElement('details');
    details.append(bankText('summary','#'+entry.id+'　'+entry.question),bankText('p',entry.answer));
    panel.append(details);
   }
   panel.hidden=false;lookup.textContent='收起相近题';
  });
  row.append(lookup,panel);
 }
 if(!personal||!sameMode)return;
 const canonicalQuestion=questionKey;
 trialTargets=qa.filter(item=>item.enabled&&![item.question,...item.aliases].some(text=>canonicalQuestion(text)===canonicalQuestion(question)));
 if(trialTargets.length){
  trialAnswer={owner,question:question.trim()};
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
 if(!loadQAEditor(item))return;
 $('qa-aliases').value=[...item.aliases,trial.question].join('\n');$('qa-confirm').checked=false;
 $('editor-title').scrollIntoView({block:'nearest'});$('qa-aliases').focus();
 notice('请核对原答案及适用条件，确认一致后勾选并保存。');
});
$('open-trial').onclick=action(openTrial);
$('prep-trial').onclick=action(async()=>{
 const owner=profileId,epoch=bankEpoch;
 showPage('knowledge');if(usePersonal)await refreshKnowledge();
 if(currentBank(owner,epoch))await openTrial();
});
function tryQuestion(question,study){
 clearTrial();
 const suggestions=openTrial();$('trial-question').value=question;
 return Promise.all([suggestions,runTrial(question,undefined,false,study)]);
}
function questionKey(text){return personalQuestionKey(text);}
function unscopedQA(row){return !Object.values(row.conditions||{}).some(Boolean);}
function showVariants(question){
 clearFilters('knowledge');$('knowledge-kind').value='qa';$('knowledge-filter').value=questionKey(question);
 showKnowledge(true);$('knowledge-filter').focus();
 notice('请从个人列表选择要编辑的版本，核对适用项目和技术版本。');
}
async function copyQuestion(entry,part){
 const owner=profileId,epoch=bankEpoch;
 if(!currentBank(owner,epoch))return;
 const rows=await call('qa:list',owner);
 if(!currentBank(owner,epoch))return;
 const key=questionKey(part.question);
 const existing=rows.filter(row=>questionKey(row.question)===key&&unscopedQA(row));
 if(existing.length>1){
  await refreshKnowledge();
  if(currentBank(owner,epoch))showVariants(part.question);
  return;
 }
 // A teacher's other phrasings have not been confirmed for a student's own answer.
 const draft=existing[0]||{question:part.question,answer:part.answer,commonId:entry.id};
 if(loadQAEditor(draft))notice(existing.length?'已打开同题个人问答，保存后才会更新。':'已填入个人草稿，核对后再点「保存问答」。');
}
function copyNote(entry){
 const parts=[entry.focus&&'考点　'+entry.focus,'主问　'+entry.question,entry.answer];
 for(const [index,part] of (entry.followups||[]).entries())parts.push(`追问 ${index+1}　${part.question}`,part.answer);
 if(entry.tip)parts.push('准备提示　'+entry.tip);
 parts.push('来源　'+entry.source);
 loadDocEditor({title:('练习笔记 · '+entry.question).slice(0,300),text:parts.filter(Boolean).join('\n\n'),sourceName:entry.source,format:'txt'});
}
function currentPath(){return commonPaths?.find(path=>path.name===$('common-path').value);}
function currentTheme(){return commonThemes?.find(theme=>theme.name===$('common-theme').value);}
function selectedStage(path){return path?.stages?.find(s=>s.title===activeStage);}
function availableIds(path){
 if(!path.stages)return path.ids;
 const stage=selectedStage(path);
 return (stage?[stage]:path.stages).flatMap(s=>$('common-core').checked?s.core:[...s.core,s.extension]);
}
function stageLabel(path,id){
 const stage=path.stages?.find(s=>s.core.includes(id)||s.extension===id);
 if(!stage)return '';
 return stage.title+' · '+(stage.extension===id?stage.extra+'加练':'核心');
}
function filteredCommon(){
 const matches=bankFilter('common'),topic=$('common-topic').value;
 const theme=currentTheme();
 const id=$('common-filter').value.trim().match(/^#(\d+)$/u)?.[1];
 const path=currentPath();
 const byId=path&&new Map(commonEntries.map(entry=>[entry.id,entry]));
 const choices=path?availableIds(path).map(id=>byId.get(id)).filter(Boolean):commonEntries;
 return choices.filter(entry=>(!theme||theme.ids.includes(entry.id))&&(!topic||topic===entry.topic)&&(!practiceOnly||entry.source.startsWith('通用模拟练习'))&&
  (!id||entry.id===Number(id))&&matches(entry.kind==='knowledge'?'knowledge':'qa',!disabledCommon.has(entry.id),
   ['#'+entry.id,entry.topic,entry.source,entry.question,entry.answer,entry.oral,entry.unit,entry.focus,entry.tip,...(entry.aliases||[]),
    ...(entry.followups||[]).flatMap(part=>[part.question,part.answer])]));
}
function showCommon(reset=false){
 if(!commonEntries||!disabledCommon)return;
 const list=$('common-results'),matches=filteredCommon(),snapshot=disabledCommon;
 $('common-similar').hidden=true;$('common-similar').replaceChildren();
 const term=$('common-filter').value.trim();
 $('common-near').disabled=!term;
 if(!matches.length&&term.length>=4&&!/^#?\d+$/u.test(term.normalize('NFKC'))&&!practiceOnly&&
    !['common-topic','common-kind','common-status','common-theme'].some(id=>$(id).value))showNearbyQuestions();
 const theme=currentTheme(),path=currentPath();
 studio?.filters();
 $('common-stages').hidden=!path?.stages;
 for(const control of $('common-stage-buttons').children)control.setAttribute('aria-pressed',String(control.dataset.stage===activeStage));
 $('common-prompt').hidden=!theme&&!path;
 $('common-prompt').textContent=[selectedStage(path)?.goal||path?.prompt,theme&&'自测　'+theme.prompt].filter(Boolean).join(' ');
 const selected=matches.filter(entry=>!snapshot.has(entry.id)).length;
 const enabled=commonEntries.filter(entry=>!snapshot.has(entry.id)).length;
 const cards=matches.filter(entry=>entry.kind==='knowledge').length;
 $('common-count').textContent=`已启用 ${enabled} / ${commonEntries.length} 条 · 筛选出 ${matches.length-cards} 道问答、${cards} 张知识卡，其中已启用 ${selected} 条`;
 $('common-enable').disabled=selected===matches.length;$('common-disable').disabled=!selected;
 const scroll=reset?0:list.scrollTop,opened=new Set();
 for(const card of list.children)if(card.firstElementChild?.open)opened.add(card.dataset.commonId);
 list.replaceChildren();
 const safeButton=(label,fn)=>button(label,()=>{if(disabledCommon===snapshot)return fn();});
 for(const entry of matches){
  const isCard=entry.kind==='knowledge',active=!snapshot.has(entry.id);
  const card=bankText('article','','bank-item'),details=document.createElement('details'),summary=document.createElement('summary');
  card.dataset.commonId=String(entry.id);card.dataset.enabled=String(active);
  details.open=opened.has(String(entry.id));
  if(path){
   const label=stageLabel(path,entry.id);
   summary.append(bankText('small','第 '+(path.ids.indexOf(entry.id)+1)+' 题　'+label,'bank-step'+(label.endsWith('加练')?' extra':'')));
  }
  summary.append(stateTag(active),bankText('small',`#${entry.id} · ${isCard?'知识卡':'问答'} · ${entry.topic}`),bankText('strong',entry.question));
  details.append(summary,bankText('small',entry.source));
  if(entry.focus)details.append(bankText('p','考点　'+entry.focus,'bank-focus'));
  function partActions(part,turn=0){
   const actions=bankText('div','','bank-actions');
   const variants=personalRecords?.byQuestion.get(questionKey(part.question))||[],mine=variants.filter(unscopedQA);
   const study=isCard?{profileId,id:entry.id,revision:entry.studyRevision,turn}:undefined;
   const trial=safeButton('试问',()=>tryQuestion(part.question,study));
   if((isCard||entry.pack)&&!active){trial.disabled=true;trial.title='请先启用本题';}
   actions.append(trial,
    safeButton(mine.length?'编辑我的问答':'改为我的问答',()=>copyQuestion(entry,part)));
   if(part===entry)actions.append(safeButton('复制为笔记',()=>copyNote(entry)));
   if(mine.length===1){
    const item=mine[0];
    actions.append(safeButton(item.enabled===false?'启用我的问答':'停用我的问答',()=>togglePersonal(item)));
   }
   if(variants.length>mine.length)actions.append(safeButton('查看同题版本',()=>showVariants(part.question)));
   return actions;
  }
  const mainAnswer=bankText('div','','bank-answer');
  if(entry.oral)mainAnswer.append(bankText('p','口述短答　'+entry.oral,'pk-short'));
  mainAnswer.append(bankText('p',entry.answer),partActions(entry));
  if(path){
   mainAnswer.hidden=true;
   const reveal=button('看参考回答',()=>{
    mainAnswer.hidden=!mainAnswer.hidden;
    reveal.textContent=mainAnswer.hidden?'看参考回答':'收起参考回答';
    reveal.setAttribute('aria-expanded',String(!mainAnswer.hidden));
   });
   reveal.className='bank-reveal';reveal.setAttribute('aria-expanded','false');
   details.append(reveal);
  }
  details.append(mainAnswer);
  for(const [index,part] of (entry.followups||[]).entries()){
   const answer=bankText('div','','bank-followup');
   answer.hidden=true;answer.append(bankText('p',part.answer),partActions(part,index+1));
   const toggle=button(`追问 ${index+1}　${part.question}`,()=>{
    answer.hidden=!answer.hidden;toggle.setAttribute('aria-expanded',String(!answer.hidden));
   });
   toggle.className='bank-followup-toggle';toggle.setAttribute('aria-expanded','false');
   details.append(toggle,answer);
  }
  if(entry.tip)(path?mainAnswer:details).append(bankText('p','准备提示　'+entry.tip,'bank-focus'));
  const toggle=safeButton(active?'停用':'启用',()=>toggleCommon([entry.id],!active));
  toggle.setAttribute('aria-label',(active?'停用':'启用')+'内置'+(isCard?'知识卡':'问答')+' #'+entry.id);
  card.append(details,toggle);list.append(card);
 }
 if(!matches.length)list.textContent=theme&&!theme.ids.length?'这个主题没有配套题目。可按本人实际情况，在下方「新建问答对」手动填写。':path?'本路线没有匹配内容。点「查全部内容」可保留关键词到全库查找。':'没有匹配的内容，试试「重置筛选」。';
 list.scrollTop=scroll;
}
async function refreshCommon(){
 const owner=profileId,epoch=bankEpoch,read=++commonRead;
 if(!currentBank(owner,epoch))return;
 if(!disabledCommon)$('common-count').textContent='正在读取当前人物的选择…';
 const [entries,themes,paths,disabled]=await Promise.all([commonEntries||call('common:list'),commonThemes||call('common:themes'),commonPaths||call('common:paths'),call('common:disabled',owner)]);
 if(!currentBank(owner,epoch)||read!==commonRead)return;
 if(!commonEntries){
  commonEntries=entries;commonThemes=themes;commonPaths=paths;
  $('common-path').replaceChildren(new Option('全部内容',''),...paths.map(path=>new Option(path.label||path.name,path.name)));
  $('common-path').value=paths[0].name;
  $('common-stage-buttons').replaceChildren(...['',...paths[0].stages.map(stage=>stage.title)].map((name,i)=>{
   const control=button(i?i+' '+name:'全程',()=>{activeStage=name;showCommon(true);});
   control.dataset.stage=name;
   return control;
  }));
  $('common-theme').replaceChildren(new Option('全部主题',''),...themes.map(theme=>new Option(theme.name,theme.name)));
  const topics=[...new Set(entries.map(entry=>entry.topic))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
  $('common-topic').replaceChildren(new Option('全部专题',''),...topics.map(topic=>new Option(topic,topic)));
 }
 disabledCommon=new Set(disabled);$('common-main').disabled=$('common-all').disabled=false;showCommon();
}
async function toggleCommon(ids,enabled){
 const owner=profileId,epoch=bankEpoch,label=enabled?'启用':'停用';
 if(!currentBank(owner,epoch)||!ids.length)return;
 if(ids.length>1000)throw Error('每次最多修改 1000 条，请缩小筛选范围。');
 if(!enabled&&ids.length>1&&!confirm(`为当前人物停用筛选中的 ${ids.length} 条内置内容？个人副本不受影响。`))return;
 await call('common:enable',{profileId:owner,ids,enabled});
 if(!currentBank(owner,epoch))return;
 closeTrial();await refreshCommon();
 if(currentBank(owner,epoch))notice(`已${label} ${ids.length} 条内置内容，仅影响当前人物。`);
}
$('common-bank').ontoggle=action(()=>{if($('common-bank').open)return refreshCommon();});
$('common-filter').oninput=$('common-kind').onchange=$('common-status').onchange=$('common-topic').onchange=$('common-theme').onchange=()=>showCommon(true);
$('common-near').onclick=showNearbyQuestions;
function showNearbyQuestions(){
 if(!disabledCommon)return;
 const list=$('common-similar'),snapshot=disabledCommon;
 const rows=similarStudyQuestions($('common-filter').value,commonEntries,snapshot);
 list.hidden=false;
 list.textContent=rows.length?'全库相近题，仅供对照。请核对适用条件和数字，再选择题目。':'找不到相近题。请换一个技术关键词。';
 for(const row of rows)list.append(button('#'+row.id+'　'+row.question,()=>{
  if(disabledCommon!==snapshot||list.hidden)return;
  clearFilters('common');$('common-filter').value='#'+row.id;showCommon(true);
  const first=$('common-results').firstElementChild?.firstElementChild;
  if(first)first.open=true;
 }));
};
$('common-main').onclick=()=>{
 clearFilters('common');$('common-path').value=commonPaths[0].name;showCommon(true);
};
$('common-all').onclick=()=>{
 const term=$('common-filter').value;
 clearFilters('common');$('common-filter').value=term;showCommon(true);
};
$('common-core').onchange=()=>showCommon(true);
$('common-path').onchange=()=>{
 activeStage='';$('common-core').checked=false;
 practiceOnly=false;$('common-practice').setAttribute('aria-pressed','false');
 showCommon(true);
};
$('common-reset').onclick=()=>{clearFilters('common');showCommon(true);};
$('common-practice').onclick=()=>{
 const select=!practiceOnly;clearFilters('common');practiceOnly=select;
 $('common-practice').setAttribute('aria-pressed',String(select));showCommon(true);
};
for(const enabled of [true,false]){
 $('common-'+(enabled?'enable':'disable')).onclick=action(()=>{
  if(disabledCommon)return toggleCommon(filteredCommon().filter(entry=>disabledCommon.has(entry.id)===enabled).map(entry=>entry.id),enabled);
 });
}
$('qa-form').onsubmit=action(async e=>{
 e.preventDefault();
 const owner=profileId,epoch=bankEpoch,editing=qaId,fields=qaFields(),submit=$('qa-save');
 if(!currentBank(owner,epoch)||submit.disabled)return;
 const value={profileId:owner,id:editing?.id,revision:editing?.revision,enabled:editing?.enabled,question:$('qa-question').value,answer:$('qa-answer').value,
   aliases:$('qa-aliases').value.split('\n').map(s=>s.trim()).filter(Boolean),aliasesConfirmed:$('qa-confirm').checked,
   conditions:{...(editing?.conditions?.role?{role:editing.conditions.role}:{}),...conditions('qa')}};
 submit.disabled=true;
 try{
  await cancelAnswer();if(!currentBank(owner,epoch)||editing!==qaId)return;
  const saved=await call('qa:save',value);
  if(!currentBank(owner,epoch))return;
  if(editing===qaId){
   if(qaFields().every((field,i)=>field===fields[i]))resetQAEditor();
   else{qaId=saved;$('editor-title').textContent='编辑问答 · 还有未保存的修改';paintEditorNotes();}
  }
  await refreshKnowledge();
  if(currentBank(owner,epoch))notice(saved.unchanged?'已有相同问答，已保留原记录。':saved.enabled===false?'问答已保存，仍为停用状态。':'问答已保存。');
 }finally{submit.disabled=false;}
});
$('doc-form').onsubmit=action(async e=>{
 e.preventDefault();
 const owner=profileId,epoch=bankEpoch,editing=docItem,submit=$('doc-save');
 if(!currentBank(owner,epoch)||submit.disabled)return;
 const title=$('doc-title').value,text=$('doc-text').value;
 const value={profileId:owner,id:editing?.id,revision:editing?.revision,title,text,format:editing?.format||'txt',sourceName:editing?.sourceName};
 submit.disabled=true;
 try{
  await cancelAnswer();if(!currentBank(owner,epoch)||editing!==docItem)return;
  const saved=await call('documents:save',value);
  if(!currentBank(owner,epoch))return;
  if(editing===docItem){
   if(title===$('doc-title').value&&text===$('doc-text').value)resetDocEditor();
   else{docItem=saved;$('doc-heading').textContent='编辑资料 · 还有未保存的修改';paintEditorNotes();}
  }
  await refreshKnowledge();
  if(currentBank(owner,epoch))notice(saved.enabled===false?'资料已保存，仍为停用状态。':'资料已保存。');
 }finally{submit.disabled=false;}
});
async function importDocument(resume){
 const owner=profileId,epoch=bankEpoch;
 if(!currentBank(owner,epoch))return;
 const result=await call('documents:import',{profileId:owner,resume});
 if(!result||!currentBank(owner,epoch))return;
 closeTrial();showPage('knowledge');
 if(resume){
  const docs=await call('documents:list',owner);
  if(!currentBank(owner,epoch))return;
  openDrafts(result,docs);
 }
 await refreshKnowledge();
 if(!currentBank(owner,epoch))return;
 if(!resume)notice('资料已导入并加入本地检索。');
 else if(draftSource===result)notice($('draft-evidence-summary').textContent||'请核对简历来源和项目归属。');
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
function replaySession(turns,start){
 const dlg=$('redo-session');
 let index=start;
 if(index<0||dlg.open)return;
 stopHistoryPlayback();
 function reveal(on){
  $('redo-compare').hidden=!on;$('redo-hint').hidden=on;
  $('redo-answer').textContent=on?turns[index].answer:'';
  $('redo-reveal').textContent=on?'再说一遍':'看原回答';
  $('redo-reveal').setAttribute('aria-expanded',String(on));
 }
 function draw(){
  const row=turns[index];
  $('redo-pos').textContent='本场第 '+(index+1)+' / '+turns.length+' 题';
  $('redo-question').textContent=row.question;
  $('redo-before').hidden=index===0;
  $('redo-before').textContent=index?'上一问　'+turns[index-1].question:'';
  $('redo-prev').disabled=index===0;$('redo-next').disabled=index===turns.length-1;
  reveal(false);$('redo-question').focus();dlg.querySelector('.redo-main').scrollTop=0;
 }
 $('redo-prev').onclick=()=>{if(index>0){index--;draw()}};
 $('redo-next').onclick=()=>{if(index+1<turns.length){index++;draw()}};
 $('redo-reveal').onclick=()=>reveal($('redo-compare').hidden);
 $('redo-close').onclick=()=>dlg.close();
 dlg.onclose=()=>{
  for(const id of ['redo-before','redo-question','redo-answer','redo-pos'])$(id).textContent='';
  for(const id of ['redo-reveal','redo-close','redo-prev','redo-next'])$(id).onclick=null;
  dlg.onclose=null;
 };
 dlg.showModal();draw();
}
function clearHistoryView(){
 if($('redo-session')?.open)$('redo-session').close();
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
 const ownLines=[],detailEpoch=historyDetailEpoch;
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
   if(line.source==='mic'&&line.text.trim()){
    const choice=document.createElement('label'),check=document.createElement('input');
    check.type='checkbox';choice.className='muted';
    choice.append(check,' 选作我的口述');words.append(choice);
    ownLines.push({check,text:line.text.trim()});
   }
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
  const retry=button('从这题再练',()=>{
   if(owner!==profileId||owner!==$('profile').value||phase!=='outside'||data!==historyData||detailEpoch!==historyDetailEpoch)return;
   const turns=row.sessionId?rows.filter(r=>r.sessionId===row.sessionId).reverse():[row];
   replaySession(turns,turns.indexOf(row));
  });
  retry.className='redo-start';d.append(retry);
  d.append(button('存为我的问答',async()=>{
   if(owner!==profileId||owner!==$('profile').value)return;
   if(data!==historyData||detailEpoch!==historyDetailEpoch||sessionId!==$('history-session').value)return;
   const selected=ownLines.filter(part=>part.check.checked);
   const answer=selected.length?selected.map(part=>part.text).join('\n'):row.answer;
   if(!loadQAEditor({question:row.question,conditions:row.conditions,answer}))return;
   showPage('knowledge');closeTrial();
   $('editor-title').scrollIntoView({block:'nearest'});$('qa-answer').focus();
   for(const part of selected)part.check.checked=false;
   notice((selected.length?'已带入本场勾选的麦克风转写，请核对说话人和原意。':'当前草稿来自助手参考回答。')+' 请按个人经历修改，核实职责、数字和适用条件后再保存。');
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
 if(!visible.length)studio?.historyHint(list.textContent);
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
let serviceRevision=0,serviceCheckRunning=false;
function markServiceChange(){
 serviceRevision++;
 $('service-results').textContent='检测使用已保存的配置。修改后请先保存，再检测。';
}
$('settings-form').addEventListener('input',markServiceChange);
$('check-services').onclick=action(async()=>{
 if(serviceCheckRunning)return;
 const runAt=serviceRevision,button=$('check-services'),output=$('service-results');
 serviceCheckRunning=button.disabled=true;
 output.textContent='检测中，正在核对文本、图片及合成语音，预计约 30 秒。';
 try{
  const rows=await call('settings:check');
  if(runAt!==serviceRevision)return;
  const summary=rows.every(x=>x.code==='OK')?'三个测试均已收到预期结果。麦克风和系统声音需另测。':
    rows.every(x=>x.code==='DNS'||x.code==='BLOCKED')?'三个请求均在鉴权前受阻。先检查网络环境，保留现有密钥。':'请按下方对应服务的提示处理。';
  output.textContent=[summary,...rows.map(row=>row.label+' · '+(row.http?'HTTP '+row.http+' ': '')+row.code+' · '+row.elapsedMs+' ms\n'+row.message)].join('\n\n');
 }catch{
  if(runAt===serviceRevision)output.textContent='检测未完成。请核对程序是否完整、已保存的服务配置能否读取。';
 }finally{serviceCheckRunning=button.disabled=false}
});
async function loadSettings(){
 const s=await call('settings:get');
 offlineDrafts=!!s.offlinePractice;studio?.settings(s);
 if(s.settingsWarning)notice(s.settingsWarning);
 if(s.offlinePractice){
  $('session-manual').checked=true;
  $('qa-prep').hidden=false;$('coach-option').hidden=false;$('session-coach').disabled=false;
  $('prep-personal-hint').textContent='离线练习 · 每题显示一份口述回答。可收起回答，展开出处核对个人事实。';
  document.title='云长 AI · 离线练习';
  $('mode-badge').hidden=false;
  $('session-manual').closest('.prep-section').querySelector('.muted').textContent='本入口默认手动练习。模型、在线转写和识图已停用。';
 }
 const select=$('asr-model');
 select.replaceChildren(...s.asrModels.map(model=>new Option(model.label,model.id)));
 select.value=s.asrModel;
 savedASRModel=s.asrModels.find(model=>model.id===s.asrModel);
 dialectKey=!!s.asrKeyConfigured;paintDialect();
 $('vision-key-status').textContent=s.visionKeyConfigured?'已读取图像密钥，连接状态请点服务检测。':'尚未配置图像密钥。';
 $('base-url').value=s.baseURL;$('model').value=s.model;$('asr-base-url').value=s.asrBaseURL;$('vision-base-url').value=s.visionBaseURL;$('vision-model').value=s.visionModel;$('key-status').textContent='密钥来源：'+s.keySource;$('asr-key-status').textContent=s.asrKeyConfigured?'已读取百炼密钥，连接状态请点服务检测。':'尚未配置百炼密钥。';}
let savingSettings=false;
$('settings-form').addEventListener('invalid',event=>{
 const panel=event.target.closest('details');if(panel)panel.open=true;
},true);
$('settings-form').onsubmit=action(async e=>{
 e.preventDefault();
 if(savingSettings||offlineDrafts||phase!=='outside')return;
 // Freeze the exact values that were submitted before awaiting IPC.
 const patch={baseURL:$('base-url').value,model:$('model').value,apiKey:$('api-key').value,
  asrKey:$('asr-key').value,asrModel:$('asr-model').value,asrBaseURL:$('asr-base-url').value,
  visionBaseURL:$('vision-base-url').value,visionModel:$('vision-model').value,visionKey:$('vision-key').value};
 savingSettings=true;
 const controls=[...$('settings-form').elements].filter(e=>!e.disabled);
 for(const el of controls)el.disabled=true;
 try{
  const saved=await call('settings:save',patch);
  discardTypedKeys();serviceRevision++;
  $('service-results').textContent='新配置已保存，请重新检测。';
  await loadSettings();
  notice(saved?.settingsWarning||'服务设置已保存，密钥未写入明文文件。');
 }finally{savingSettings=false;for(const el of controls)el.disabled=false;}
});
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
  choice.replaceChildren(...levels.map(level=>new Option(level+'%',level)));
  choice.value=saved;
  choice.onchange=action(async()=>{
   const next=choice.value;
   try{await call('window:set-opacity',Number(next));saved=next;}
   finally{for(const other of choices)other.value=saved;}
  });
  choice.parentElement.hidden=false;
 }
}
function bindShortcutBar(){
 $('fact-source').onclick=()=>{
  const info=$('answer-details');
  if(!info.hidden){info.open=true;info.querySelector('summary').focus();info.scrollIntoView({block:'nearest'});}
 };
 const buttons=[...document.querySelectorAll('.bar-toggle')];
 const toggle=action(()=>call('bar:toggle'));
 for(const b of buttons){b.hidden=false;b.onclick=toggle;}
 api.on('bar:visibility',opened=>{
  for(const b of buttons){
   b.setAttribute('aria-pressed',String(opened));
   b.title=(opened?'关闭':'打开')+'顶部快捷键悬浮窗 · Alt+K';
  }
 });
 const run=id=>{
  if(document.querySelector('dialog[open]'))return;
  const b=$(id);
  if(!b||b.disabled||(!b.checkVisibility()&&id!=='pin-answer'))return;
  if(id==='question')b.focus();else b.click();
 };
 api.on('bar:action',({state,id})=>{if(state===activePage)run(id);});
 document.addEventListener('keydown',e=>{
  if(e.defaultPrevented||!e.altKey||e.ctrlKey||e.shiftKey||e.metaKey||e.isComposing||e.keyCode===229||document.querySelector('dialog[open]'))return;
  const id=e.code==='KeyK'?'bar':activePage==='prepare'?({KeyN:'next-turn',KeyR:'recite'})[e.code]:
   activePage==='workspace'&&e.code==='KeyF'?'focus-mode':null;
  if(!id)return;
  e.preventDefault();if(!e.repeat){if(id==='bar')toggle();else run(id);}
 });
}
async function init(){
  packs=mountPacks({
   async read(){
    if(phase!=='outside')throw Error('请先结束本场练习。');
    const owner=profileId,epoch=bankEpoch;
    if(!currentBank(owner,epoch))return;
    const [entries,paths,disabled]=await Promise.all([commonEntries||call('common:list'),commonPaths||call('common:paths'),call('common:disabled',owner)]);
    if(!currentBank(owner,epoch)||phase!=='outside')return;
    const valid=()=>currentBank(owner,epoch)&&phase==='outside';
    return {owner,name:$('profile').selectedOptions[0].textContent,entries,paths,disabled:new Set(disabled),valid,
     async change(ids,enabled){
      if(!valid())return;
      await call('common:enable',{profileId:owner,ids,enabled});
      if(!valid())return;
      closeTrial(); await refreshCommon();
     },
     async browse(name){
      if(!valid())return;
      document.querySelector('[data-page=knowledge]').click();
      $('common-bank').open=true;
      await refreshCommon();
      if(!valid()||!commonPaths)return;
      clearFilters('common');$('common-path').value=name;showCommon(true);
      $('common-heading').scrollIntoView({block:'start'});$('common-path').focus();
     }
    };
   },notice
  });
  showPage('prepare');setPhase('outside');syncPersonalControls();await refreshProfiles();
  const info=await call('app:info');
  windowsReview=info.platform==='win32';
  if(windowsReview){
    bindShortcutBar();
    if(!info.shortcutRegistered)$('capture-key').hidden=true;
    for(const hint of document.querySelectorAll('.open-shortcut')){
      if(info.openShortcut){
        const key=document.createElement('kbd');
        key.textContent=info.openShortcut.replace('Control','Ctrl').split('+').join(' + ');
        hint.replaceChildren(key,' 唤起 云长 AI');
      }else{
        hint.textContent=info.trayAvailable?'唤起键不可用，点击托盘里的 云长 AI 图标找回窗口。':'唤起键不可用，再次双击 云长 AI.exe 找回窗口。';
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
  if(!info.offlinePractice&&!info.shortcutRegistered)notice('截图快捷键被其他软件占用，可使用“框选截图”按钮。');
  studio=mountStudio({
   related:async question=>{
    const owner=profileId;
    const [bank,disabled]=await Promise.all([commonEntries||call('common:list'),call('common:disabled',owner)]);
    if(profileId!==owner||owner!==$('profile').value)return [];
    return similarStudyQuestions(question,bank,new Set(disabled));
   },
   direct:action(async()=>{
    const prompt=$('direct-text').value.trim();
    if(phase!=='outside'||!profileId||profileId!==$('profile').value)return;
   validatePrompt(prompt);
   if(usePersonal&&Object.values(conditions()).some(value=>value.length>300)){
    if($('prep-scope').hidden)$('project-toggle').click();
    throw Error('适用项目和技术版本每项最多 300 字，请缩短后再提交。');
   }
    const oldManual=$('session-manual').checked;
    $('session-manual').checked=true;
    $('enter-meeting').click();
    $('session-manual').checked=oldManual;
    if(phase!=='ready'||!manual)return;
    await startMeeting();
    $('question').value=prompt;
    $('question').dispatchEvent(new Event('input'));
    $('direct-text').value='';$('direct-text').classList.remove('multi');
    await ask();
   }),
   insert:action(text=>{
    if(phase!=='running')throw Error('请先开始或继续本场。');
    if(images.length||transcriptDraft||hasInputDraft())throw Error('输入区还有草稿或截图，请先处理后再选题。');
    notice();$('question').value=text;
    $('question').dispatchEvent(new Event('input'));$('question').focus();
   })
  });
  await loadSettings();document.body.dataset.ready='true';
}
init().catch(e=>notice('初始化失败：'+e.message));
