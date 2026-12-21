const { app, ipcMain, globalShortcut, desktopCapturer, safeStorage, dialog, Tray, Menu, nativeImage, net, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { randomUUID } = require('node:crypto');
const { createMainWindow, openWindowOpacity, installScreenshotHandlers } = require('./desktop.cjs');
const { installCapturePermissions } = require('./capture-main.cjs');
const { openStore, submissionInput, validateFirstSentenceMs } = require('./knowledge.cjs');
const { openSettings } = require('./settings.cjs');
const { streamAnswer, buildRecognitionMessages, hasSourceContradiction } = require('./providers.cjs');
const {routeQuestion, buildAnswerMessages, studyCatalog} = require('./answer-routing.cjs');
const { offlineAnswer, themes: commonThemes } = require('./common-bank.cjs');

const selfTest = process.argv.includes('--self-test') || process.argv.includes('--integrated-check') || process.argv.includes('--vision-check');
const offlinePractice=process.argv.includes('--offline-practice');
app.setName('HM');
if (process.platform==='win32') app.setAppUserModelId('HM');
if (selfTest) app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'hm-test-')));
else if(offlinePractice){
  const isolated=path.join(app.getPath('appData'),'HM-Offline-Practice');
  fs.mkdirSync(isolated,{recursive:true});
  app.setPath('userData',isolated);
  app.setPath('sessionData',isolated);
}
else if (!app.commandLine.hasSwitch('user-data-dir')) {
  // Keep the original Chromium profile, including the key used to decrypt saved service credentials.
  const legacy=path.join(app.getPath('appData'),'Interview Assistant Local');
  if (!fs.existsSync(path.join(app.getPath('userData'),'knowledge.sqlite')) && fs.existsSync(path.join(legacy,'knowledge.sqlite'))) {
    app.setPath('userData',legacy);
    app.setPath('sessionData',legacy);
  }
}
let win, store, settings, capture, tray, trayMenu, asrEpoch=0;
const activeAnswers = new Map();
const recognizers = new Map();
let asrSession;
let openShortcut=null;
function send(channel, value) { if (win && !win.isDestroyed()) win.webContents.send(channel, value); }
function trusted(event) { return win && !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame; }
function stopAnswer(requestId) {
  if(requestId===undefined){for(const id of activeAnswers.keys())stopAnswer(id);return;}
  const current=activeAnswers.get(requestId);
  if(!current)return;
  activeAnswers.delete(requestId);
  current.controller.abort();
  send('answer:event',{requestId,profileId:current.profileId,sessionId:current.sessionId,status:'cancelled'});
}
function stopASR() { ++asrEpoch; asrSession?.dialect?.abort(); asrSession=null; for (const asr of recognizers.values()) asr.stop(); recognizers.clear(); }
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, value) => {
    if (!trusted(event)) throw new Error('拒绝来自其他窗口的请求');
    try { return { ok:true, value:await fn(value) }; }
    catch (error) { return { ok:false, error:error.message || '操作失败' }; }
  });
}
function trialAnswer(value) {
  const configured=settings.get().keyConfigured;
  const {result,scoped,applicable,topicQuestion,resetConversation,personalContext,topicChanged}=routeQuestion(store,value,{trial:true,practice:offlinePractice||!configured,lookup:true,spoken:false,modelAvailable:configured});
  return {...result,project:scoped||null,conditions:applicable,topicQuestion,resetConversation,personalContext,topicChanged};
}
async function startAnswer(value) {
  if(!value) throw new Error('请输入有效的问题');
  const profileId=value.profileId;
  const sessionId = value.sessionId;
  const requestId=value.requestId ?? randomUUID();
  if(typeof requestId!=='string' || !/^[a-f0-9-]{36}$/i.test(requestId) || activeAnswers.has(requestId)) throw new Error('回答请求标识无效');
  if (sessionId !== undefined && (typeof sessionId !== 'string' || !sessionId.trim() || sessionId.length > 100 || sessionId.includes('\0'))) throw new Error('面试场次无效');
  const images=value.images || [];
  const mode=value.mode || 'answer';
  if(!['answer','recognize'].includes(mode))throw new Error('不支持的回答模式');
  if (!Array.isArray(images) || images.length > 4 || images.some(x=>typeof x !== 'string' || !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(x) || x.length>12*1024*1024)) throw new Error('最多4张PNG/JPEG图片，每张不超过约9MB');
  if(mode==='recognize'&&!images.length)throw new Error('请先添加截图');
  const submission=submissionInput(value.submission);
  if((images.length&&value.spoken===true)||(submission && (submission.kind==='image')!==!!images.length))throw new Error('提交方式与图片不一致');
  const spoken=(submission?['voice-auto','transcript-click'].includes(submission.kind):value.spoken===true) && !images.length && mode==='answer';
  const lookup=mode==='answer'&&!images.length;
  const controller=new AbortController(), started=performance.now(), askedAt=Date.now();
  const config=settings.secrets();
  const route=routeQuestion(store,value,{lookup,spoken,practice:offlinePractice||(lookup&&!config.apiKey),modelAvailable:!!config.apiKey});
  const {question,topicQuestion,result,scoped,applicable,resetConversation,personalContext,topicChanged}=route;
  const routing={topicQuestion,topicChanged,personalContext,project:scoped||null,resetConversation,knowledgeRevision:result.knowledgeRevision};
  const current={controller,profileId,sessionId,canTime:spoken && !!submission && !(value.usePersonal!==false && value.confirmedProject)};
  activeAnswers.set(requestId,current);
  const valid=()=>activeAnswers.get(requestId)===current && store.listProfiles().some(p=>p.id===profileId && p.knowledgeRevision===result.knowledgeRevision);
  const emit=data=>{if(valid())send('answer:event',{requestId,profileId,sessionId,mode,knowledgeRevision:result.knowledgeRevision,...data});};
  setImmediate(async()=>{
    let answer='',firstTokenMs=null,completedResult=result,offlineReason;
    try {
      if(!valid())return;
      emit({status:'start',series:result.series,citations:mode==='recognize'?[]:result.items,decision:images.length?'image':result.decision,
        route:lookup?result.route:null,...routing});
      if (lookup && result.decision==='direct') {
        answer=result.answer; firstTokenMs=performance.now()-started; emit({status:'append',text:answer,firstTokenMs});
      } else {
        if (images.length && (!config.visionBaseURL || !config.visionModel || !config.visionKey)) throw new Error('截图已保留在本地内存；请在服务设置中填写支持图像的模型，才会上传识题');
        const append=text=>{firstTokenMs??=performance.now()-started;emit({status:'append',text,firstTokenMs})};
        const opening=lookup&&route.opening;
        const continuation=opening?require('./opening.cjs').joinOpening(opening,append):null;
        if(opening)append(opening);
        try {
          const raw=await streamAnswer({baseURL:images.length?config.visionBaseURL:config.baseURL,model:images.length?config.visionModel:config.model,
            apiKey:images.length?config.visionKey:config.apiKey,signal:controller.signal,
            claimContext:mode==='answer'?result:undefined,
            ...(process.platform==='win32' && {fetchFn:(url,options)=>net.fetch(url,{...options,credentials:'omit'})}),
            messages:mode==='recognize'?buildRecognitionMessages(images):buildAnswerMessages(route,images),
            onText:continuation?continuation.push:append});
          // A withheld sentence must still go through the original integrity
          // check on the entire raw response before committing any text.
          answer=!continuation||hasSourceContradiction(raw,result.items,result)?raw:continuation.finish();
        } catch(error) {
          if (!valid() || controller.signal.aborted) return;
          // Neither partial output nor a second search can furnish new evidence after a disconnect.
          if (!lookup || error.code!=='MODEL_INTERRUPTED') throw error;
          offlineReason=error.message;
          completedResult=opening?{...result,answer:opening,route:'本地首句（云端未完成）'}:
            {...(route.local?.()||offlineAnswer(topicQuestion,result)),route:'离线参考说法（云端未完成）'};
          completedResult=require('./spoken-response.cjs').finalAnswer(completedResult,question);
          answer=completedResult.answer;
          firstTokenMs??=performance.now()-started;
          emit({status:'replace',text:answer,route:completedResult.route,citations:completedResult.items});
        }
        if(!offlineReason && mode==='answer' && hasSourceContradiction(answer,result.items,result)){
          const fallback=lookup && result.items.length && offlineAnswer(topicQuestion,result);
          if(!fallback?.items?.length){
            emit({status:'citation-conflict'});
            return;
          }
          completedResult=require('./spoken-response.cjs').finalAnswer({...fallback,route:'本地资料参考'},question);
          answer=completedResult.answer;
          emit({status:'replace',text:answer,route:completedResult.route,citations:completedResult.items});
        }
      }
      if (!valid()) return;
      if(mode==='answer')store.saveHistory({profileId,sessionId,question,answer,requestId,submission,firstSentenceMs:current.firstSentenceMs,
        awaitedProjectChoice:spoken && value.usePersonal!==false && !!value.confirmedProject,source:images.length?'image':submission?.audioSource||(spoken?'system':'manual'),
        answerRoute:lookup?completedResult.route:undefined,conditions:applicable,knowledgeRevision:result.knowledgeRevision,citations:completedResult.items.map(item=>({...item,text:item.text.slice(0,10000)}))},askedAt);
      emit({status:'done',elapsedMs:performance.now()-started,firstTokenMs,offlineReason});
    } catch (e) { emit({status:'error',message:controller.signal.aborted?'已取消':e.message}); }
    finally { if(activeAnswers.get(requestId)===current)activeAnswers.delete(requestId); }
  });
  return {requestId,routing};
}

function trayAvailable(){return !!tray&&!tray.isDestroyed();}
function restoreWindow(){
  if(!win||win.isDestroyed())return;
  if (process.platform === 'win32') win.setSkipTaskbar(trayAvailable());
  if(win.isMinimized())win.restore();
  win.show();
  if(process.platform==='win32')win.moveTop();
  win.focus();
}
function installTray(){
  try{
    const icon=nativeImage.createFromPath(path.join(__dirname,'tray.png'));
    if(icon.isEmpty())return;
    tray=new Tray(process.platform === 'darwin' ? icon.resize({width:18,height:18}) : icon);
    tray.setToolTip('HM');
    trayMenu=Menu.buildFromTemplate([
      {id:'restore',label:'打开 HM',click:restoreWindow},
      {type:'separator'},
      {id:'exit',label:'退出 HM',click:()=>app.quit()}
    ]);
    tray.setContextMenu(trayMenu);tray.on('click',restoreWindow);
  }catch{tray?.destroy();tray=null;trayMenu=null;}
}
async function boot() {
  const dataPath=app.getPath('userData');fs.mkdirSync(dataPath,{recursive:true});
  store=openStore(path.join(dataPath,'knowledge.sqlite'));
  if(process.platform==='win32')store.reviews.recoverInterrupted();
  if(!store.listProfiles().length)store.saveProfile({name:'我的资料'});
  settings=openSettings(offlinePractice?null:path.join(dataPath,'services.json'),safeStorage,{offlinePractice});
  const html=path.join(__dirname,'index.html'), preload=path.join(__dirname,'preload.cjs');
  installTray();
  const windowOpacity=openWindowOpacity(path.join(dataPath,'window-opacity.json'));
  win=createMainWindow({preload,html,skipTaskbar:trayAvailable(),opacityPercent:windowOpacity?.percent});
  installCapturePermissions(win.webContents.session,desktopCapturer,pathToFileURL(html).href);
  capture=installScreenshotHandlers({ipcMain,globalShortcut,getWindow:()=>win,preload,
    enabled:!offlinePractice,onShortcut:()=>send('capture:shortcut')});
  if(process.platform==='win32'){
    const showHM=()=>{capture.cancelCapture();restoreWindow();};
    openShortcut=['Control+Alt+H','Control+Shift+F9'].find(key=>globalShortcut.register(key,showHM))??null;
    if(openShortcut&&trayAvailable())tray.setToolTip('HM · '+openShortcut.replace('Control','Ctrl')+' 唤起窗口');
  }
  handle('app:info',()=>({version:app.getVersion(),platform:process.platform,trayAvailable:trayAvailable(),dataPath,protected:win.isContentProtected(),openShortcut,shortcutRegistered:capture.shortcutRegistered,offlinePractice,asrConfigured:settings.get().asrKeyConfigured}));
  handle('audio:open-volume-mixer',async ()=>{
    if(process.platform!=='win32')throw Error('音量混合器仅适用于 Windows。');
    const error=await shell.openPath(path.join(process.env.SystemRoot,'System32','SndVol.exe'));
    if(error)throw Error('请在 Windows 声音设置中打开音量混合器，调高会议软件的音量。');
  });
  if(windowOpacity){
    handle('window:get-opacity',()=>({percent:windowOpacity.percent,levels:windowOpacity.levels}));
    handle('window:set-opacity',percent=>windowOpacity.set(win,percent));
  }
  handle('window:to-tray',()=>{
    if(!trayAvailable()){
      if (process.platform === 'win32') win.setSkipTaskbar(false);
      throw new Error('托盘不可用，请使用窗口右上角的最小化按钮。');
    }
    if(recognizers.size)throw new Error('请先暂停声音采集，再收起到托盘。');
    win.hide();return true;
  });
  handle('profiles:list',()=>store.listProfiles());
  handle('profiles:save',v=>store.saveProfile(v));
  handle('profiles:delete',v=>{stopAnswer();stopASR();return store.deleteProfile(v);});
  for(const [name,list,save,remove] of [['documents','listDocuments','saveDocument','deleteDocument'],['qa','listQA','saveReviewedQA','deleteQA']]) {
    handle(name+':list',v=>store[list](v));
    handle(name+':save',v=>{stopAnswer();return store[save](v);});
    handle(name+':delete',v=>{stopAnswer();return store[remove](v.profileId,v.id);});
  }
  handle('documents:import',async v=>{
    const chosen=await dialog.showOpenDialog(win,{title:v.resume===true?'导入本人简历':'导入个人资料',filters:[{name:'资料',extensions:['txt','md','pdf','docx']}],properties:['openFile']});
    if(chosen.canceled)return null;
    const {extractDocument}=require('./document-import.cjs');
    const extracted=await extractDocument(chosen.filePaths[0]);
    if(v.resume===true && !/简历/.test(extracted.title))extracted.title=('简历 · '+extracted.title).slice(0,300);
    stopAnswer();return store.saveDocument({profileId:v.profileId,...extracted});
  });
  handle('qa:preview',v=>store.previewQAImport(v));
  handle('qa:import',v=>{stopAnswer();return store.commitQAImport(v);});
  handle('knowledge:search',v=>v.usePersonal===false?trialAnswer(v):store.search(v.profileId,v.question,{conditions:v.conditions||{}}));
  handle('common:list',()=>studyCatalog);
  handle('common:themes',()=>commonThemes);
  handle('common:paths',()=>require('./practice-paths.json'));
  handle('common:disabled',profileId=>store.listDisabledCommon(profileId));
  for (const [channel,method] of [['common:enable','setCommonEnabled'],['knowledge:enable','setKnowledgeEnabled']]) {
    handle(channel, value=>{
      const change=store[method](value);
      if(change.changed) for(const [id,request] of activeAnswers){
        if(request.profileId===value.profileId)stopAnswer(id);
      }
      return change;
    });
  }
  handle('review:begin',v=>{
    if (process.platform !== 'win32' || v?.consent !== true) throw Error('请先确认本场知情录制');
    store.reviews.begin(v); return true;
  });
  ipcMain.on('review:event',(event,v)=>{
    if (!trusted(event)) return;
    try { store.reviews.accept(v); }
    catch (e) {
      try { store.reviews.interrupt(); } catch {}
      send('review:error',{sessionId:v?.sessionId,message:'本场录制写入失败：'+e.message});
    }
  });
  handle('review:finish',v=>{
    const saved = store.reviews.finish(v.sessionId,v.ms);
    return saved && {tracks:saved.tracks,filesReady:saved.files.length>0,fileError:!!saved.fileError};
  });
  handle('review:list',owner=>store.reviews.list(owner));
  handle('review:detail',({profileId,sessionId})=>store.reviews.detail(profileId,sessionId));
  handle('review:clip',({profileId,sessionId,source,ms})=>store.reviews.clip(profileId,sessionId,source,ms));
  handle('review:open-originals',async({profileId,sessionId})=>{
    let files;
    try { files = store.reviews.originalFiles(profileId,sessionId); }
    catch (error) {
      if (!error.code) throw error;
      throw Error('无法读取或恢复原始 WAV，请检查磁盘空间和录音目录权限后重试。');
    }
    if (!files.length) throw Error('本场未收到可保存的音频。');
    if (await shell.openPath(path.dirname(files[0]))) throw Error('无法打开本场录音文件夹。');
    return files.map(file=>path.basename(file));
  });
  handle('review:delete',v=>{store.reviews.remove(v.profileId,v.sessionId);return true;});
  handle('review:export-audio',async({profileId,sessionId})=>{
    const recording=store.reviews.list(profileId).find(r=>r.id===sessionId);
    if(!recording)throw Error('未找到当前人物的录制场次');
    const date=new Date(recording.started);
    const stamp=new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,19).replace('T','_').replaceAll(':','-');
    const chosen=await dialog.showSaveDialog(win,{title:'导出本场录音',defaultPath:path.join(app.getPath('downloads'),'HM-录音-'+stamp+'.wav'),filters:[{name:'WAV 音频',extensions:['wav']}]});
    if(chosen.canceled)return null;
    if(path.extname(chosen.filePath).toLowerCase()!=='.wav')throw Error('请使用 .wav 文件扩展名保存录音。');
    await store.reviews.exportAudio(profileId,sessionId,chosen.filePath);
    shell.showItemInFolder(chosen.filePath);
    return {file:chosen.filePath};
  });
  handle('review:export',async({profileId,sessionId})=>{
    if (!store.reviews.list(profileId).some(s=>s.id===sessionId)) throw Error('未找到当前人物的录制场次');
    const chosen=await dialog.showSaveDialog(win,{title:'导出本场复盘包',defaultPath:'面试复盘-'+sessionId.slice(0,8)+'.zip',filters:[{name:'复盘包',extensions:['zip']}]});
    if(chosen.canceled)return null;
    await store.reviews.export(profileId,sessionId,chosen.filePath,store.listHistory(profileId));
    return {file:chosen.filePath};
  });
  handle('review:export-qa',async({profileId,sessionId})=>{
    if(typeof sessionId!=='string')throw Error('未找到当前人物的问答场次');
    const rows=store.listHistory(profileId).filter(row=>(row.sessionId||'')===sessionId).reverse();
    if(!rows.length)throw Error('当前范围没有可导出的问答');
    const chosen=await dialog.showSaveDialog(win,{title:'导出问答 TXT',defaultPath:'面试问答.txt',filters:[{name:'UTF-8 文本',extensions:['txt']}]});
    if(chosen.canceled)return null;
    await require('./review.cjs').writeQuestionExport(chosen.filePath,rows);
    return {file:chosen.filePath};
  });
  win.webContents.on('render-process-gone',()=>{stopAnswer();store?.reviews.interrupt();});
  handle('history:list',v=>store.listHistory(v));
  handle('history:delete',v=>store.deleteHistory(v.profileId,v.id));
  handle('settings:get',()=>settings.get());
  let checkingServices=false;
  handle('settings:check',async()=>{
    if(offlinePractice)throw Error('离线练习不连接服务。');
    if(checkingServices)throw new Error('服务检测正在进行中');
    checkingServices=true;
    try{
      const {checkServices,asrAgent}=require('./service-check.cjs');
      return await checkServices(settings.secrets(),process.platform==='win32'?{
        fetchFn:(url,options)=>net.fetch(url,{...options,credentials:'omit'}),
        agentFor:async url=>asrAgent(await win.webContents.session.resolveProxy(url))
      }:{});
    }finally{checkingServices=false}
  });
  handle('settings:save',v=>{stopAnswer();stopASR();return settings.save(v);});
  handle('answer:start',startAnswer);
  handle('answer:trial',trialAnswer);
  handle('answer:first-sentence',({profileId,requestId,firstSentenceMs})=>{
    validateFirstSentenceMs(firstSentenceMs);
    const current=activeAnswers.get(requestId);
    if(current){
      if(current.profileId!==profileId || !current.canTime)return false;
      current.firstSentenceMs ??= firstSentenceMs;
      return true;
    }
    return store.recordFirstSentence(profileId,requestId,firstSentenceMs);
  });
  handle('answer:cancel',value=>{stopAnswer(value?.requestId);return true;});
  handle('asr:start',async v=>{
    if(offlinePractice)throw Error('离线练习不提供实时转写。');
    stopASR();
    if(!v || typeof v.sessionId!=='string' || !Number.isInteger(v.generation) || !Array.isArray(v.sources) || !v.sources.length || v.sources.some(s=>!['system','mic'].includes(s)))throw new Error('采集会话无效');
    const {createASR,resolveASRURL}=require('./asr.cjs');
    const asrConfig=settings.secrets(),apiKey=asrConfig.asrKey;if(!apiKey)throw new Error('请在「服务设置 → 语音识别」中配置百炼密钥');
    const epoch=asrEpoch;
    asrSession={sessionId:v.sessionId,generation:v.generation};
    try {
      const endpoint=resolveASRURL(asrConfig.asrBaseURL);
      let agent;
      if(process.platform==='win32'){
        const route=(await win.webContents.session.resolveProxy(endpoint)).split(';')[0].trim();
        if(epoch!==asrEpoch || !asrSession)return {ready:false};
        agent=require('./service-check.cjs').asrAgent(route);
      }
      await Promise.all([...new Set(v.sources)].map(async source=>{
        const asr=createASR({apiKey,url:endpoint,model:asrConfig.asrModel,format:v.format||'pcm',agent,
          onTranscript:t=>{if(epoch===asrEpoch)send('asr:transcript',t);},onStatus:s=>{if(epoch===asrEpoch)send('asr:status',{source,...s});}});
        recognizers.set(source,asr);
        await asr.start({sessionId:v.sessionId,generation:v.generation,source});
      }));
      return {ready:epoch===asrEpoch};
    } catch(e){if(epoch===asrEpoch)stopASR();throw e;}
  });
  handle('asr:dialect-sentence',async v=>{
    const current=asrSession;
    if(process.platform!=='win32'||!current||!recognizers.has('system')||current.sessionId!==v?.sessionId||current.generation!==v.generation)
      throw new Error('本段系统声音转写未开启');
    if(current.dialect)throw new Error('已有一句正在口音重听');
    const config=settings.secrets();
    current.dialect=new AbortController();
    try {
      return await require('./asr.cjs').recognizeDialectSentence({apiKey:config.asrKey,url:config.asrBaseURL,
        pcm:v.pcm,signal:current.dialect.signal,fetchFn:(url,options)=>net.fetch(url,options)});
    } finally {current.dialect=null;}
  });
  handle('asr:stop',()=>{stopASR();return true;});
  handle('asr:finish',async({sessionId,generation})=>{
    if(!asrSession || asrSession.sessionId!==sessionId || asrSession.generation!==generation){
      send('asr:drained',{sessionId,generation,ok:false});
      return false;
    }
    asrSession.dialect?.abort();
    asrSession=null;
    const closing=[...recognizers.values()];recognizers.clear();
    const results=await Promise.all(closing.map(asr=>asr.stop({saveFinals:true})));
    // Deliver the fence on the same renderer event stream as the final utterances.
    // An invoke reply alone can overtake webContents.send on Windows.
    send('asr:drained',{sessionId,generation,ok:results.every(result=>result===true)});
    return true;
  });
  ipcMain.on('asr:frame',(event,frame)=>{if(!trusted(event) || !frame || !['system','mic'].includes(frame.source))return;try{recognizers.get(frame.source)?.sendFrame(frame);}catch{send('asr:status',{source:frame.source,state:'error',message:'音频发送失败，请暂停后重试'});}});
  handle('backup:export',async()=>{
    const chosen=await dialog.showSaveDialog(win,{title:'备份本地资料（不含密钥）',defaultPath:'HM-backup.json',filters:[{name:'资料备份',extensions:['json']}]});
    if(chosen.canceled)return null;
    const {exportProfiles}=require('./backup.cjs');fs.writeFileSync(chosen.filePath,JSON.stringify(exportProfiles(store),null,2));return {saved:true};
  });
  handle('backup:import',async()=>{
    const chosen=await dialog.showOpenDialog(win,{title:'恢复为新人物，不覆盖现有资料',filters:[{name:'资料备份',extensions:['json']}],properties:['openFile']});
    if(chosen.canceled)return null;
    const file=chosen.filePaths[0];if(fs.statSync(file).size>60*1024*1024)throw new Error('备份文件超过60MB上限');
    const {importProfiles}=require('./backup.cjs');stopAnswer();return importProfiles(store,JSON.parse(fs.readFileSync(file,'utf8')));
  });
  win.on('closed',()=>{stopAnswer();stopASR();});
  if(selfTest){const check=process.argv.includes('--continuity-check')&&(!app.isPackaged||process.platform==='win32')?require('./answer-continuity-check.cjs').run:process.argv.includes('--submission-check')?require('./portable-check.cjs').runSubmissionCheck:require(process.argv.includes('--vision-check')?'./vision-ui-check.cjs':process.argv.includes('--integrated-check')?'./integrated-live-check.cjs':app.isPackaged?'./portable-check.cjs':'./smoke.cjs').run;check({app,win,store,dataPath,tray,trayMenu,settings}).catch(error=>{const errorDir=app.isPackaged?dataPath:path.join(__dirname,'artifacts');fs.mkdirSync(errorDir,{recursive:true});fs.writeFileSync(path.join(errorDir,'smoke-error.txt'),error.stack);app.exit(1);});}
}
if(!selfTest&&!app.requestSingleInstanceLock())app.quit();
else app.whenReady().then(boot).catch(error=>{dialog.showErrorBox('启动失败',error.message);app.exit(1);});
app.on('second-instance',restoreWindow);
app.on('window-all-closed',()=>app.quit());
app.on('before-quit',()=>{
  if(openShortcut){globalShortcut.unregister(openShortcut);openShortcut=null;}
  tray?.destroy();tray=null;stopAnswer();stopASR();capture?.dispose();store?.close();store=null;
});
