'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const slash=value=>value.split(path.sep).join('/');
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const json=file=>JSON.parse(fs.readFileSync(file,'utf8'));
function inside(root,file){const relative=path.relative(root,file);return relative===''||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative));}
function dependencyLocation(app,from,name){let current=from;while(inside(app,current)){const candidate=path.join(current,'node_modules',name);if(fs.existsSync(path.join(candidate,'package.json')))return candidate;if(current===app)break;current=path.dirname(current);}return null;}
function allFiles(root,directory=root){return fs.readdirSync(directory).sort().flatMap(name=>{const file=path.join(directory,name),stat=fs.lstatSync(file);if(stat.isSymbolicLink())throw new Error('Symlinks are not allowed');return stat.isDirectory()?allFiles(root,file):[slash(path.relative(root,file))];});}
// A digest made after a short write can still agree with the damaged file.
function verifyWindowsExecutable(file){
 const fd=fs.openSync(file,'r');
 try{
  const size=fs.fstatSync(fd).size;
  const header=Buffer.alloc(Math.min(size,65536));
  assert.equal(fs.readSync(fd,header,0,header.length,0),header.length);
  assert.ok(header.length>=64&&header.readUInt16LE(0)===0x5a4d,'Missing Windows executable header');
  const pe=header.readUInt32LE(60);
  assert.ok(pe>=64&&pe+26<=header.length&&header.readUInt32LE(pe)===0x4550,'Invalid PE header');
  assert.equal(header.readUInt16LE(pe+4),0x8664,'Expected an x64 executable');
  const count=header.readUInt16LE(pe+6),optional=header.readUInt16LE(pe+20);
  const sections=pe+24+optional;
  assert.ok(count>0&&count<=96&&optional>=2&&header.readUInt16LE(pe+24)===0x20b&&sections+count*40<=header.length,'Invalid PE section table');
  for(let i=0;i<count;i++){
   const p=sections+i*40,bytes=header.readUInt32LE(p+16),offset=header.readUInt32LE(p+20);
   assert.ok(!bytes||offset+bytes<=size,'Truncated Windows executable, section '+(i+1)+' exceeds file length');
  }
 }finally{fs.closeSync(fd);}
}
function verifyPortable(directory){
 const root=fs.realpathSync(directory),manifest=json(path.join(root,'portable-manifest.json'));
 assert.equal(manifest.schemaVersion,1);assert.equal(manifest.platform,'win32');assert.equal(manifest.arch,'x64');assert.equal(manifest.productName,'云长 AI');assert.equal(manifest.executable,'云长 AI.exe');assert.equal(manifest.appPath,'resources/app');assert.equal(manifest.launcher,'Launch.cmd');
 const expected=new Set();
 for(const file of manifest.files){
  assert.ok(typeof file.path==='string'&&!file.path.includes('\\')&&!path.isAbsolute(file.path));const full=path.resolve(root,file.path);assert.ok(inside(root,full));assert.ok(!expected.has(file.path),'Duplicate manifest path');expected.add(file.path);
  const stat=fs.lstatSync(full);assert.ok(stat.isFile()&&!stat.isSymbolicLink(),'Missing file: '+file.path);assert.equal(stat.size,file.size,'Size differs: '+file.path);assert.equal(hash(full),file.sha256,'Hash differs: '+file.path);
 }
 const actual=allFiles(root).filter(file=>file!=='portable-manifest.json');assert.deepEqual(actual.sort(),[...expected].sort(),'Missing or unexpected files');
 const app=path.join(root,'resources','app'),pkg=json(path.join(app,'package.json')),lock=json(path.join(app,'package-lock.json'));
 assert.ok(expected.has(manifest.executable),'Executable missing from manifest');
 verifyWindowsExecutable(path.join(root,manifest.executable));
 assert.equal(pkg.productName,manifest.productName);assert.equal(pkg.name,'hm');assert.equal(lock.name,pkg.name);assert.equal(lock.packages[''].productName,pkg.productName);
 assert.equal(pkg.main,'main.cjs');assert.equal(pkg.version,manifest.appVersion);assert.ok(!pkg.devDependencies);assert.ok(!fs.existsSync(path.join(app,'node_modules','electron')));
 const allowedTop=new Set([...manifest.sourceFiles,'package.json','package-lock.json','node_modules']);
 for(const name of fs.readdirSync(app))assert.ok(allowedTop.has(name),'Unexpected app data/development file: '+name);
 for(const source of manifest.sourceFiles)assert.ok(expected.has('resources/app/'+source),'Source missing: '+source);
 assert.equal(fs.readFileSync(path.join(root,'version'),'utf8').trim().replace(/^v/,''),manifest.electronVersion);
 const launcher=fs.readFileSync(path.join(root,manifest.launcher),'utf8');assert.ok(launcher.includes(`start "" "%~dp0${manifest.executable}" %*`));assert.ok(launcher.includes('set ELECTRON_RUN_AS_NODE='));
 const offline=fs.readFileSync(path.join(root,'Offline.cmd'),'utf8');
 for(const script of [launcher,offline,fs.readFileSync(path.join(root,'Check-Services.cmd'),'utf8')]){
  assert.ok(script.includes('chcp 65001') && script.includes('"%~dp0'+manifest.executable+'"'),'Unicode launcher mismatch');
 }
 assert.ok(offline.includes('"%~dp0'+manifest.executable+'" --offline-practice'));
 if(expected.has('launcher.cjs')||launcher.includes('launcher.cjs')||manifest.sourceFiles.includes('answer-continuity-check.cjs')){
  for(const file of ['Offline.cmd','云长 AI-操作手册.html','resources/app/app-icon.svg','resources/app/assistant-avatar.svg','resources/app/brand-hero.svg','resources/app/favicon.ico','resources/app/app-icon_64.png','launcher.cjs','云长 AI-大模型应用开发口答练习.html','resources/app/answer-continuity-check.cjs'])assert.ok(expected.has(file),'Missing '+file);
  assert.ok(launcher.includes('"%~dp0launcher.cjs"')&&launcher.includes(':direct')&&launcher.includes('set ELECTRON_RUN_AS_NODE=1'));
 }
 assert.ok(!/node_modules|npm|\.\.\\/.test(launcher));
 if(manifest.sourceFiles.includes('service-check.cjs')){
  for(const file of ['Check-Services.cmd','resources/app/service-sample.wav','resources/app/service-sample.png','resources/app/service-errors.cjs'])assert.ok(expected.has(file),'Missing '+file);
  assert.ok(fs.readFileSync(path.join(root,'Check-Services.cmd'),'utf8').includes('service-check.cjs" --run'));
 }
 const graph=new Map(manifest.dependencies.map(entry=>[entry.path,entry]));
 function checkEdges(from,edges){for(const edge of edges){const location=dependencyLocation(app,from,edge.name),actualPath=location?slash(path.relative(app,location)):null;assert.equal(actualPath,edge.resolved,'Dependency resolution differs: '+edge.name);if(!edge.optional)assert.ok(location,'Required dependency missing: '+edge.name);if(location)assert.ok(graph.has(actualPath),'Dependency absent from closure: '+edge.name);}}
 assert.deepEqual(Object.keys(pkg.dependencies||{}).sort(),manifest.rootDependencies.map(x=>x.name).sort());checkEdges(app,manifest.rootDependencies);
 for(const entry of graph.values()){
  assert.ok(entry.path.startsWith('node_modules/'));const location=path.resolve(app,entry.path);assert.ok(inside(app,location));const data=json(path.join(location,'package.json'));
  assert.equal(data.name,entry.name);assert.equal(data.version,entry.version);assert.equal(lock.packages[entry.path]?.version,entry.version);
  const deps={...data.dependencies,...data.optionalDependencies,...data.peerDependencies};assert.deepEqual(Object.keys(deps).sort(),entry.dependencies.map(x=>x.name).sort());checkEdges(location,entry.dependencies);
 }
 assert.ok(expected.has('LICENSE')&&expected.has('LICENSES.chromium.html'),'Electron licenses missing');
 return {passed:true,productName:manifest.productName,executable:manifest.executable,files:expected.size,dependencies:graph.size,appVersion:manifest.appVersion,electronVersion:manifest.electronVersion};
}
function assertRuntime({app}){
 const application=fs.realpathSync(app.getAppPath()),expected=fs.realpathSync(path.join(process.resourcesPath,'app'));
 assert.equal(application,expected,'Application escaped resources/app');assert.equal(fs.realpathSync(__dirname),expected);assert.equal(path.basename(process.execPath).toLowerCase(),process.platform==='darwin'?'interviewassistant':'云长 ai.exe');assert.ok(app.isPackaged,'Self-test must launch packaged runtime without external app argument');
 const resolved={};for(const name of ['mammoth','pdf-parse','ws']){resolved[name]=require.resolve(name);assert.ok(inside(expected,fs.realpathSync(resolved[name])),'Dependency resolved outside package: '+name);require(name);}
 for(const file of Object.keys(require.cache))if(path.isAbsolute(file))assert.ok(inside(expected,fs.realpathSync(file)),'Loaded module outside portable application: '+file);
 return {appPath:application,executable:process.execPath,resourcesPath:process.resourcesPath,resolved};
}
async function run({app,win,store,dataPath,tray,trayMenu,settings}){
 const outputArg=process.argv.find(arg=>arg.startsWith('--self-test-output='));
 const output=outputArg?path.resolve(outputArg.slice('--self-test-output='.length)):path.join(dataPath,'portable-self-test.json');
 // The Windows portable smoke test exercises offline answers, even on a configured build machine.
 const originalSecrets=settings.secrets;
 if(process.platform==='win32')settings.secrets=()=>({...settings.get(),apiKey:'',asrKey:'',visionKey:''});
 try{
  const integrity=process.platform==='darwin'?{platform:'darwin',arch:process.arch}:verifyPortable(path.dirname(process.execPath));
  const runtime=assertRuntime({app});
  const evaluate=code=>win.webContents.executeJavaScript(code,true);
  async function wait(expression){const deadline=Date.now()+15000;while(Date.now()<deadline){if(await evaluate(expression))return;await new Promise(resolve=>setTimeout(resolve,80));}throw new Error('Portable UI timed out: '+expression);}
  await wait('document.body.dataset.ready === "true"');assert.ok(win.isContentProtected());assert.equal(win.webContents.getLastWebPreferences().contextIsolation,true);
  async function click(id){await evaluate(`(()=>{const el=document.getElementById(${JSON.stringify(id)});if(!el?.checkVisibility()||el.disabled)throw Error('Portable control unavailable: '+${JSON.stringify(id)});el.click()})()`);}
  const owner=store.listProfiles()[0].id;
  const resumeFile=path.join(dataPath,'离线练习简历.md');
  const resumeText='候选人方向是数据核对。第一个项目：对账工具，我负责核对出入库流水。';
  fs.writeFileSync(resumeFile,resumeText);
  const {dialog}=require('electron'),originalChoose=dialog.showOpenDialog;
  try{
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[resumeFile]});
    await click('prep-resume-import');
    await wait("document.getElementById('draft-original').value.includes('核对出入库流水')");
  }finally{dialog.showOpenDialog=originalChoose;}
  await evaluate("const original=document.getElementById('draft-original');original.setSelectionRange(original.value.indexOf('我负责'),original.value.length)");
  await click('draft-add-project');
  assert.equal(await evaluate("document.getElementById('draft-body').value"),'我负责核对出入库流水。');
  await evaluate("document.getElementById('draft-select').value='1';document.getElementById('draft-select').dispatchEvent(new Event('change'))");
  assert.equal(await evaluate("document.getElementById('draft-title').value"),'已确认项目卡 1：对账工具');
  await click('draft-save-trial');
  await wait("document.getElementById('knowledge-list').textContent.includes('已确认项目卡 1：对账工具')");
  await wait("document.querySelectorAll('#trial-suggestions button').length===3");
  await click('trial-close');
  const confirmed=store.listDocuments(owner).find(d=>d.title==='已确认项目卡 1：对账工具');
  assert.match(confirmed.text,/核对出入库流水/);
  const put = (id, value) => evaluate(`(() => {
    const field = document.getElementById(${JSON.stringify(id)});
    field.value = ${JSON.stringify(value)};
    field.dispatchEvent(new Event('input', {bubbles:true}));
  })()`);
  const bulkQuestion = '如何核对样例甲？';
  const bulkAnswer = '逐条对照索引记录。';
  await click('open-qa-bulk');
  await put('qa-paste', [bulkQuestion+'\t'+bulkAnswer, bulkQuestion+'\t'+bulkAnswer].join('\n'));
  await click('qa-preview');
  await wait("document.getElementById('qa-bulk-rows').textContent.includes('如何核对样例甲')");
  assert.equal(store.listQA(owner).length,0,'Preview must not write');
  await click('qa-commit');
  await wait("document.getElementById('knowledge-list').textContent.includes('如何核对样例甲')");
  assert.deepEqual(store.listQA(owner).map(row=>row.answer),[bulkAnswer]);
  await put('qa-paste','问：'+bulkQuestion+'\n答：这是一条有冲突的新答案。');
  await click('qa-preview');
  await wait("document.querySelector('#qa-bulk-rows select') !== null");
  assert.equal(await evaluate("document.querySelector('#qa-bulk-rows select').value"),'');
  assert.equal(store.listQA(owner)[0].answer,bulkAnswer);
  await click('open-trial');
  await wait("document.querySelectorAll('#trial-suggestions button').length===3");
  await put('trial-question',bulkQuestion);
  await click('trial-submit');
  await wait("document.getElementById('trial-result').textContent.includes('逐条对照索引记录')");
  await put('condition-project','对账工具');
  await put('trial-question','请讲讲你在对账工具项目负责什么。');
  await click('trial-submit');
  await wait("document.querySelector('#trial-result .citations')?.textContent.includes('核对出入库流水')");
  const switched='先不谈对账工具项目，数据库索引有什么用？';
  await put('trial-question',switched);
  await click('trial-submit');
  await wait("document.querySelector('#trial-result strong')?.textContent==="+JSON.stringify(switched));
  assert.equal(await evaluate("document.getElementById('condition-project').value"),'');
  assert.doesNotMatch(await evaluate("document.getElementById('trial-result').textContent"),/核对出入库流水/);
  await put('trial-question',require('./common-bank.cjs').entries.find(e=>e.id===22).question);
  await click('trial-submit');
  await wait("document.querySelector('#trial-result .muted')?.textContent.includes('公共题库快答')");
  assert.equal(store.listHistory(owner).length,0,'Local trial must leave meeting history empty');
  const alternate='样例甲要怎样核验？';
  await click('trial-new-topic');
  await put('trial-question',alternate);
  await click('trial-submit');
  await wait("document.getElementById('trial-alias-target').options.length===2");
  await evaluate("const target=document.getElementById('trial-alias-target');target.selectedIndex=1;target.dispatchEvent(new Event('change'))");
  await click('trial-alias-edit');
  await wait("document.getElementById('qa-aliases').value==="+JSON.stringify(alternate));
  assert.equal(await evaluate("document.getElementById('qa-confirm').checked"),false);
  assert.deepEqual(store.listQA(owner)[0].aliases,[]);
  await click('qa-confirm');
  await evaluate("document.querySelector('#qa-form [type=submit]').click()");
  await wait("document.getElementById('notice').textContent.includes('问答已保存')");
  assert.equal(store.search(owner,alternate).answer,bulkAnswer);
  store.deleteQA(owner,store.listQA(owner)[0].id);
  const {entries:publicEntries,catalog,themes}=require('./common-bank.cjs');
  assert.ok(publicEntries.some(row=>row.id===367)&&publicEntries.some(row=>row.id===374));
  assert.equal(new Set(catalog.map(e=>e.id)).size,catalog.length);
  assert.ok(catalog.filter(e=>e.followups?.length===2).length>=22);
  assert.ok(themes.length>=63);
  const mcp=publicEntries.find(e=>e.id===112);
  assert.ok(mcp && mcp.question.includes('MCP'));
  const harness=publicEntries.find(e=>e.source.endsWith(' · T15'));
  assert.ok(harness && harness.question.includes('Harness'));
  const kvCache=publicEntries.find(e=>e.source.endsWith(' · rep_attn_kv'));
  assert.ok(kvCache && kvCache.question.includes('KV Cache'));
  await evaluate("document.querySelector('#common-bank summary').click()");
  const paths=require('./practice-paths.json');
  await wait("document.querySelectorAll('#common-results details').length==="+paths[0].ids.length);
  assert.equal(await evaluate("document.getElementById('common-theme').options.length"),themes.length+1);
  assert.equal(await evaluate("document.getElementById('common-path').options.length"),paths.length+1);
  assert.equal(await evaluate("document.getElementById('common-path').value"),'大模型应用开发');
  await evaluate("document.getElementById('common-core').click()");
  await wait("document.querySelectorAll('#common-results details').length===16");
  await evaluate("document.getElementById('common-core').click()");
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('#common-results article'),el=>Number(el.dataset.commonId))"),paths[0].ids);
  assert.equal(await evaluate("document.querySelector('#common-results .bank-answer').hidden"),true);
  await evaluate("document.querySelector('#common-results summary').click();document.querySelector('#common-results .bank-reveal').click()");
  await wait("!document.querySelector('#common-results .bank-answer').hidden");
  const firstLesson=catalog.find(c=>c.id===paths[0].ids[0]);
  await evaluate("document.querySelector('#common-results .bank-answer button').click()");
  await wait("document.getElementById('trial-result').textContent.includes('本卡讲稿')");
  assert.ok((await evaluate("document.getElementById('trial-result').textContent")).includes(firstLesson.answer));
  await evaluate("document.querySelectorAll('#common-results .bank-followup-toggle')[1].click();document.querySelectorAll('#common-results .bank-followup')[1].querySelector('button').click()");
  await wait("document.getElementById('trial-result').textContent.includes("+JSON.stringify(firstLesson.followups[1].answer)+")");
  assert.ok((await evaluate("document.getElementById('trial-result').textContent")).includes(firstLesson.followups[0].question));
  assert.equal(store.listHistory(owner).length,0);
  await click('trial-close');
  await evaluate("document.getElementById('common-reset').click()");
  await wait("document.querySelectorAll('#common-results details').length==="+catalog.length);
  await put('common-filter','#367');
  await wait("document.querySelectorAll('#common-results [data-common-id]').length===1");
  const firstButton="document.querySelector('[data-common-id=\"367\"] > button')";
  await evaluate(firstButton+'.click()');
  await wait(firstButton+".textContent==='启用'");
  assert.ok(store.listDisabledCommon(owner).includes(367));
  await evaluate(firstButton+'.click()');
  await wait(firstButton+".textContent==='停用'");
  assert.ok(!store.listDisabledCommon(owner).includes(367));
  await put('common-filter','#1000001');
  const practiceCard=catalog.find(item=>item.id===1000001);
  await wait("document.querySelectorAll('#common-results .bank-followup-toggle').length===2");
  await evaluate("document.querySelector('#common-results summary').click();document.querySelector('#common-results .bank-followup-toggle').click()");
  assert.equal(await evaluate("document.querySelector('#common-results .bank-followup-toggle').getAttribute('aria-expanded')"),'true');
  assert.ok((await evaluate("document.getElementById('common-results').textContent")).includes(practiceCard.followups[0].answer));
  await evaluate("document.getElementById('common-filter').value='RRF';document.getElementById('common-filter').dispatchEvent(new Event('input'))");
  const rrfTitles=await evaluate("[...document.querySelectorAll('#common-results summary')].map(el=>el.textContent)");
  assert.ok(rrfTitles.some(title=>title.includes(publicEntries.find(e=>e.id===23).question)));
  assert.ok(rrfTitles.length<publicEntries.length);
  await evaluate("document.getElementById('common-filter').value='MCP';document.getElementById('common-filter').dispatchEvent(new Event('input'))");
  assert.ok((await evaluate("document.getElementById('common-results').textContent")).includes(mcp.source));
  await evaluate("document.getElementById('common-filter').value='T15';document.getElementById('common-filter').dispatchEvent(new Event('input'))");
  assert.ok((await evaluate("document.getElementById('common-results').textContent")).includes(harness.answer));
  for(const doc of store.listDocuments(owner))store.deleteDocument(owner,doc.id);
  await evaluate("document.querySelector('[data-page=prepare]').click()");
  await click('session-manual');await click('enter-meeting');await wait('document.body.dataset.sessionState==="ready"');
  await click('audio-start');await wait('document.body.dataset.sessionState==="running"');
  const profile=store.listProfiles()[0],qa=store.saveQA({profileId:profile.id,question:'便携包离线校验问题',answer:'这是合成离线校验答案。'});
  await evaluate(`document.getElementById('question').value='便携包离线校验问题'`);await click('ask');
  await wait(`document.getElementById('answer-kind').textContent==='回答完成'`);
  assert.equal(await evaluate(`document.getElementById('answer').textContent`),'这是合成离线校验答案。');assert.equal(store.listHistory(profile.id).length,1);store.deleteQA(profile.id,qa.id);
  const question='那你具体负责哪一块？';
  const projects=[['仓储项目','合成职责：库存对账。'],['客服项目','合成职责：工单分派。']];
  const alternatives=projects.map(([project,answer])=>store.saveQA({profileId:profile.id,question,answer,conditions:{project}}));
  if(await evaluate("document.getElementById('followup').checked"))await click('followup');
  await evaluate(`document.getElementById('question').value=${JSON.stringify(question)}`);await click('ask');
  await wait("document.getElementById('answer-kind').textContent==='回答完成'");
  const spoken=await evaluate("document.getElementById('answer').textContent");
  const selected=alternatives.find(item=>item.answer===spoken);
  assert.ok(selected,'An applicable saved answer must appear without asking the student to choose');
  const project=selected.conditions.project;
  assert.equal(await evaluate("document.getElementById('project-choices').checkVisibility()"),false);
  assert.equal(await evaluate(`[...document.querySelectorAll('#question-list button')].filter(b=>b.textContent.includes(${JSON.stringify(question)})).length`),1,'Resolving the project must reuse the question');
  assert.equal(await evaluate("document.querySelectorAll('#question-list button').length"),2);
  const history=store.listHistory(profile.id),matching=history.filter(row=>row.question===question);
  assert.equal(history.length,2);assert.equal(matching.length,1);assert.equal(matching[0].answer,selected.answer);
  assert.deepEqual(matching[0].citations.map(c=>c.sourceId),[selected.id]);
  assert.ok(tray&&!tray.isDestroyed(),'Tray did not initialize');
  const restore=trayMenu.getMenuItemById('restore'),exit=trayMenu.getMenuItemById('exit');
  assert.ok(restore&&exit);
  if(process.platform==='win32'){
    assert.equal(app.getName(),'云长 AI');
    assert.equal(win.getTitle(),process.argv.includes('--offline-practice')?'云长 AI · 离线练习':'云长 AI');
    assert.equal(await evaluate("Array.from(document.querySelectorAll('.brand-row img,.ride-mark,.coach-icon')).filter(el=>el.complete&&el.naturalWidth>0).length"),3);
    assert.equal(await evaluate("document.querySelector('.brand').textContent.trim()"),'云长 AI');
    assert.deepEqual([restore.label,exit.label],['打开 云长 AI','退出 云长 AI']);
  }
  const hide=async()=>{
    await evaluate("document.querySelector('#workspace .tray-button').click()");
    const until=Date.now()+3500;while(win.isVisible()&&Date.now()<until)await new Promise(r=>setTimeout(r,30));
    assert.equal(win.isVisible(),false);
  };
  await hide();tray.emit('click');assert.ok(win.isVisible());
  assert.equal(await evaluate("document.body.dataset.sessionState"),'paused');
  assert.equal(await evaluate("document.getElementById('answer').textContent"),selected.answer);
  await hide();restore.click();assert.ok(win.isVisible());
  await click('audio-pause');
  await wait('document.body.dataset.sessionState==="running"');
  await evaluate("document.getElementById('question').value='为什么需要混合检索'");await click('ask');
  await wait("document.getElementById('answer-project').textContent.includes('公共题库快答') && document.getElementById('answer-kind').textContent==='回答完成'");
  const publicAnswer=store.listHistory(profile.id)[0];
  assert.equal(publicAnswer.citations[0].sourceId,'common:22');
  assert.equal(publicAnswer.answer,publicAnswer.citations[0].text);
  assert.equal(publicAnswer.answerRoute,'公共题库快答');
  const checkedSources=[];
  assert.match(harness.oral,/Harness.*运行/);
  assert.ok(harness.oral.length<harness.answer.length);
  for(const entry of [mcp,harness,kvCache]){
    await put('question',entry.question);await click('ask');
    await wait("document.getElementById('answer').textContent==="+JSON.stringify(entry.oral||entry.answer)+" && document.getElementById('answer-kind').textContent==='回答完成'");
    const row=store.listHistory(profile.id)[0];
    assert.equal(row.answerRoute,'公共题库快答');
    assert.equal(row.citations[0].sourceId,'common:'+entry.id);
    assert.equal(row.answer,entry.oral||entry.answer);
    assert.equal(row.citations[0].text,row.answer);
    assert.equal(row.citations[0].sourceRevision,entry.oral?2:1);
    assert.equal(require('./common-bank.cjs').commonCitation(row.citations[0].sourceId,1).text,entry.answer);
    assert.ok(row.citations[0].title.includes(entry.source));
    checkedSources.push(row.citations[0].sourceId);
  }
  await evaluate("document.getElementById('question').value='请你自我介绍一下'");await click('ask');
  await wait("document.getElementById('answer-kind').textContent==='回答完成' && document.getElementById('answer-question').textContent==='请你自我介绍一下'");
  assert.ok((await evaluate("document.getElementById('answer').textContent")).length>20);
  assert.equal(store.listHistory(profile.id)[0].citations.length,0);
  assert.equal(await evaluate("document.getElementById('workspace-use-personal').checked"),true);
  const personal=store.saveQA({profileId:owner,question:mcp.question,answer:'个人练习的合成原答。'});
  await put('question',mcp.question);await click('ask');
  await wait("document.getElementById('answer').textContent==='个人练习的合成原答。' && document.getElementById('answer-kind').textContent==='回答完成'");
  const beforeSwitch=store.listHistory(owner)[0];
  assert.equal(beforeSwitch.citations[0].sourceId,personal.id);
  await click('workspace-use-personal');
  assert.equal(await evaluate("document.getElementById('prep-use-personal').checked"),false);
  await click('audio-pause');await wait('document.body.dataset.sessionState==="paused"');
  await click('audio-pause');await wait('document.body.dataset.sessionState==="running"');
  assert.equal(await evaluate("document.getElementById('workspace-use-personal').checked"),false);
  await click('answer-retry-current');
  await wait("document.getElementById('answer').textContent==="+JSON.stringify(mcp.answer)+" && document.getElementById('answer-kind').textContent==='回答完成'");
  const [repeated,original]=store.listHistory(owner);
  assert.equal(repeated.citations[0].sourceId,'common:'+mcp.id);
  assert.deepEqual(original,beforeSwitch);assert.notEqual(repeated.requestId,original.requestId);
  assert.equal(repeated.question,original.question);assert.deepEqual(repeated.conditions,{});
  await click('leave-meeting');
  await click('end-confirm');
  await wait('document.body.dataset.sessionState==="outside"');
  await evaluate("document.querySelector('[data-page=history]').click()");
  await wait("document.querySelector('#history-list details') !== null");
  const beforeDraft=store.listQA(profile.id).length;
  await evaluate(`(() => {
    const row=[...document.querySelectorAll('#history-list details')].find(item=>item.querySelector('summary')?.textContent.includes(${JSON.stringify(question)}));
    row.open=true;
    [...row.querySelectorAll('button')].find(b=>b.textContent==='存为我的问答').click();
  })()`);
  await wait("document.getElementById('qa-question').value===" + JSON.stringify(question));
  assert.equal(await evaluate("document.getElementById('qa-project').value"),project);
  assert.equal(await evaluate("document.getElementById('qa-answer').value"),selected.answer);
  assert.equal(store.listQA(profile.id).length,beforeDraft,'Saving from history must start as an editable draft');
  const studentChecks={linkedCardTrial:true,publicChoicesAndFollowups:true,switchAndRetry:true,resumeFileImported:true,selectedExcerptDraft:true,confirmedCardSaved:true,
    pastePreviewReadOnly:true,duplicateSkipped:true,conflictKeptOriginal:true,offlineTrialNoHistory:true,reviewedAliasFastAnswer:true,
    historyDraftPreservedProject:true,publicQuestionsListed:publicEntries.length,publicQuestionFilter:true,publicMcpCitation:checkedSources[0],publicSourceCitations:checkedSources,
    localAnswerAndCitation:publicAnswer.citations[0].sourceId,missingPersonalEvidence:true,trialTopicSwitch:true};
  const result={passed:true,scope:'Packaged desktop controls and SQLite, synthetic resume selected in place of the native file picker, offline',studentChecks,trayCheck:{clickRestores:true,menuRestores:true,manualSessionPaused:true,answerPreserved:true},projectChoice:{project,singleQuestion:true,exclusiveCitation:true},...runtime,integrity,electron:process.versions.electron,node:process.versions.node,testDataPath:dataPath};
  fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(result,null,2));exit.click();return result;
 }catch(error){fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify({passed:false,error:error.message},null,2));app.exit(1);throw error;}
 finally{if(process.platform==='win32')settings.secrets=originalSecrets;}
}
// Offline regression through the real renderer and IPC. Only ASR delivery and image model output are synthetic.
async function runSubmissionCheck({app,win,store,dataPath,settings}){
 const http=require('node:http');
 const outputArg=process.argv.find(arg=>arg.startsWith('--self-test-output='));
 const output=outputArg?path.resolve(outputArg.slice('--self-test-output='.length)):path.join(__dirname,'artifacts','submission-ui-check.json');
 const evaluate=code=>win.webContents.executeJavaScript(code,true).catch(error=>{
   throw Error('Submission UI failed at '+code.slice(0,240)+': '+error.message);
 }),sleep=ms=>new Promise(r=>setTimeout(r,ms));
 const originalSecrets=settings.secrets;let requests=0,lastPrompt,earlierResponse;
 const packet=content=>'data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n';
 const server=http.createServer(async(req,res)=>{
  let body='';for await(const chunk of req)body+=chunk;
  lastPrompt=JSON.parse(body).messages.at(-1).content;
  requests++;res.writeHead(200,{'Content-Type':'text/event-stream'});
  if(body.includes('如何复测慢回答')){
   res.write(packet('首段尚未结束'));await sleep(250);
   res.write(packet('，现在结束。'));await sleep(250);
   res.end(packet('后续内容。')+'data: [DONE]\n\n');
  }else if(body.includes('如何取消计时测试')){
   res.write(packet('这是已显示的首句。'));await sleep(1000);res.end('data: [DONE]\n\n');
  }else if(typeof lastPrompt==='string' && lastPrompt.endsWith('当前问题：合成占用请求')){
   earlierResponse=res;
   res.write(packet('等待下一道语音题。'));
  }else res.end(packet('合成图片答案。')+'data: [DONE]\n\n');
 });
 const checks=[];
 try{
  assert.ok(process.argv.includes('--self-test'),'Use isolated --self-test --submission-check mode');
  const profileId=store.listProfiles()[0].id;assert.equal(store.listHistory(profileId).length,0);
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  settings.secrets=()=>({baseURL:`http://127.0.0.1:${server.address().port}`,model:'synthetic',apiKey:'synthetic',visionBaseURL:`http://127.0.0.1:${server.address().port}`,visionModel:'synthetic',visionKey:'synthetic'});
  async function wait(expression){const deadline=Date.now()+8000;while(Date.now()<deadline){if(await evaluate(expression))return;await sleep(40);}throw Error('Submission UI timeout: '+expression);}
  async function click(id){await evaluate(`(()=>{const el=document.getElementById(${JSON.stringify(id)});if(!el?.checkVisibility()||el.disabled)throw Error('Unavailable control: '+${JSON.stringify(id)});el.click()})()`);}
  const history=()=>store.listHistory(profileId);
  async function completed(count,kind){const deadline=Date.now()+8000;while(history().length<count&&Date.now()<deadline)await sleep(50);assert.equal(history().length,count);assert.equal(history()[0].submission.kind,kind);await wait("document.getElementById('answer-kind').textContent==='回答完成'");}
  let captureId='synthetic-submission-check';
  function transcript(segmentId,text,{source='system',revision=1,isFinal=true,start,end}={}){win.webContents.send('asr:transcript',{sessionId:captureId,generation:1,source,segmentId,revision,isFinal,text,sourceCaptureStartMs:0,providerStartMs:start,providerEndMs:end});}
  async function checkLiveTime(){
   const display=await evaluate("document.getElementById('timing').textContent");
   const deadline=Date.now()+2000;while(history()[0].firstSentenceMs==null&&Date.now()<deadline)await sleep(20);
   const ms=history()[0].firstSentenceMs;assert.ok(Number.isSafeInteger(ms),display);
   assert.ok(display.includes('到首句 '+(ms/1000).toFixed(2)+' 秒'),display);
   return ms;
  }
  async function clickTranscript(text){await wait(`[...document.querySelectorAll('#transcripts .transcript')].some(n=>n.textContent.includes(${JSON.stringify(text)})&&n.querySelector('button'))`);await evaluate(`[...document.querySelectorAll('#transcripts .transcript')].find(n=>n.textContent.includes(${JSON.stringify(text)})).querySelector('button').click()`);}
  await wait('document.body.dataset.ready==="true"');
  await evaluate(`(async()=>{const {CaptureSession}=await import('./capture-session.js');CaptureSession.prototype.start=async function(){this.sessionId='synthetic-submission-check';this.generation=1;this.state='capturing';this._status('合成转写回归，不采集设备');};})()`);
  await click('enter-meeting');await click('audio-start');await wait('document.body.dataset.sessionState==="running"');
  if(await evaluate("document.getElementById('followup').checked"))await click('followup');
  for(const question of ['手动来源校验题','请解释一下 缓存的淘汰策略。','系统点击校验题','麦克风点击校验题'])store.saveQA({profileId,question,answer:'合成答案：'+question+'。'});
  await evaluate("document.getElementById('question').value='手动来源校验题'");await click('ask');await completed(1,'manual');
  assert.equal(await evaluate("document.getElementById('answer-source').textContent"),'手动输入');
  checks.push('Manual entry shows and saves manual source');
  const end=await evaluate('performance.now()');
  transcript('z','请解释',{isFinal:false});transcript('a','缓存的淘汰策略。',{end});transcript('z','请解释一下',{revision:2,end:0});await completed(2,'voice-auto');
  const fastMs=await checkLiveTime();
  const submitted=history()[0].submission;assert.deepEqual(submitted.segments,[{segmentId:'z',revision:2,text:'请解释一下'},{segmentId:'a',revision:1,text:'缓存的淘汰策略。'}]);
  assert.ok((await evaluate("document.getElementById('answer-source').textContent")).includes('语音自动提交'));
  assert.ok((await evaluate("document.querySelector('#question-list button[aria-current] small').textContent")).includes('语音自动提交'));
  await evaluate("document.querySelector('#answer-source details').open=true");
  fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(path.join(path.dirname(output),'submission-ui-current.png'),(await win.webContents.capturePage()).toPNG());
  transcript('z','请详细解释一下',{revision:3});await sleep(800);assert.equal(history().length,2);assert.deepEqual(history()[0].submission,submitted);
  checks.push('Automatic partial-to-final submission retains fragment arrival order and immutable submitted revisions');
  await click('auto-question');
  win.webContents.send('capture:result',{dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jW9sAAAAASUVORK5CYII='});
  await wait("document.querySelectorAll('#images img').length===1");
  transcript('system-click','系统点击校验题',{end:0});await clickTranscript('系统点击校验题');await completed(3,'transcript-click');assert.equal(history()[0].submission.audioSource,'system');await checkLiveTime();
  assert.equal(requests,0,'a transcript must not submit the preview');
  await evaluate("document.querySelector('#images .image-tools button:last-child').click()");
  checks.push('Transcript submission has no image even while a preview is present');
  transcript('mic-click','麦克风点击校验题',{source:'mic'});await clickTranscript('麦克风点击校验题');await completed(4,'transcript-click');assert.equal(history()[0].submission.audioSource,'mic');
  assert.ok((await evaluate("document.getElementById('answer-source').textContent")).includes('点击已确认转写 · 麦克风'));
  await click('ask');await completed(5,'manual');assert.equal(history()[0].submission.segments,undefined);
  checks.push('System and microphone transcript buttons are distinct from subsequent input-box submissions');
  const question='那你具体负责哪一块？';for(const project of ['项目甲','项目乙'])store.saveQA({profileId,question,answer:'合成职责：'+project,conditions:{project}});
  transcript('clarify',question);await clickTranscript(question);await completed(6,'transcript-click');
  assert.equal(history()[0].submission.segments[0].segmentId,'clarify');
  assert.match(history()[0].answer,/^合成职责：项目[甲乙]$/u);
  assert.equal(history()[0].citations.length,1);
  checks.push('A project answer arrives without selection and retains its original transcript and matching source');
  const dataUrl='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jW9sAAAAASUVORK5CYII=';
  win.webContents.send('capture:result',{dataUrl});await wait("document.querySelectorAll('#images img').length===1");await evaluate("document.getElementById('question').value='图片来源校验题'");await click('ask');await completed(7,'image');assert.equal(requests,1);
  assert.equal(await evaluate("document.getElementById('answer-source').textContent"),'图片');assert.ok(!JSON.stringify(history()[0]).includes('base64'));
  checks.push('Image request shows image source, persists no image payload, and uses only a local synthetic provider');
  await evaluate("document.querySelector('#images .image-tools button:last-child').click()");await click('auto-question');
  transcript('slow','如何复测慢回答？',{end:0});await completed(8,'voice-auto');
  const slowMs=await checkLiveTime();assert.ok(slowMs>fastMs);
  store.saveQA({profileId,question:'什么是边界值？',answer:'无句末标点'});
  transcript('no-punct','什么是边界值？',{end:0});await completed(9,'voice-auto');assert.equal(history()[0].firstSentenceMs,undefined);
  store.saveQA({profileId,question:'如何处理缺失时间？',answer:'有效回答。'});
  transcript('no-clock','如何处理缺失时间？');await completed(10,'voice-auto');assert.equal(history()[0].firstSentenceMs,undefined);
  const sessionId=history()[0].sessionId;assert.ok(sessionId);assert.ok(history().every(row=>row.sessionId===sessionId));
  transcript('cancel','如何取消计时测试？',{end:0});
  await wait("document.getElementById('answer-question').textContent==='如何取消计时测试？' && document.getElementById('timing').textContent.includes('到首句')");
  await click('answer-cancel');await wait("document.getElementById('answer-kind').textContent==='已停止'");
  assert.equal(history().length,10);
  await click('audio-end');await click('end-confirm');await wait('document.body.dataset.sessionState==="ended"');await click('leave-meeting');
  for(const source of ['system','manual','image',undefined])store.saveHistory({profileId,question:'旧记录 '+(source||'missing'),answer:'旧答案',...(source?{source}:{})});
  const olderSession='other-synthetic-meeting';
  store.saveHistory({profileId,sessionId:olderSession,question:'其他场次慢题',answer:'合成答案。',submission:submitted,firstSentenceMs:slowMs+5000});
  const other=store.saveProfile({name:'另一个合成人物'}).id;
  store.saveHistory({profileId:other,sessionId,question:'另一个人物的问题',answer:'合成答案。',submission:submitted,firstSentenceMs:slowMs+10000});
  await win.loadFile(path.join(__dirname,'index.html'));
  await wait("document.body.dataset.ready==='true' && document.querySelectorAll('#profile option').length===2");
  if(await evaluate("document.getElementById('profile').value")!==profileId)await select('profile',profileId);
  await evaluate("document.querySelector('[data-page=history]').click()");
  await wait("document.querySelectorAll('#history-session option').length===3");
  assert.notEqual(await evaluate("document.getElementById('history-session').value"),'');
  await select('history-session','');await wait("document.querySelectorAll('#history-list > details').length===15");
  const summaries=await evaluate("[...document.querySelectorAll('#history-list > details > summary')].map(n=>n.textContent)");
  for(const source of ['system','manual','image'])assert.ok(summaries.find(s=>s.startsWith('旧记录 '+source)).includes('提交方式未知'));
  assert.ok(summaries.find(s=>s.startsWith('旧记录 missing')).includes('来源未知'));
  for(const label of ['语音自动提交','点击已确认转写 · 系统声音','点击已确认转写 · 麦克风','手动输入','图片'])assert.ok(summaries.some(s=>s.includes(label)));
  assert.ok(summaries.some(s=>s.includes('含点击前等待')));assert.ok(summaries.some(s=>s.includes('语音计时不适用')));
  assert.ok(summaries.some(s=>s.includes('什么是边界值')&&s.includes('首句未计时')));
  assert.ok(summaries.some(s=>s.includes('旧记录 system')&&s.includes('首句未记录')));
  async function select(id,value){await evaluate(`(()=>{const el=document.getElementById(${JSON.stringify(id)});el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('change'))})()`);}
  await select('history-order','slowest');await wait("document.querySelectorAll('#history-list > details').length===3");
  assert.ok((await evaluate("document.querySelector('#history-list summary').textContent")).startsWith('其他场次慢题'));
  await select('history-session',sessionId);await wait("document.querySelectorAll('#history-list > details').length===2");
  const ranked=await evaluate("[...document.querySelectorAll('#history-list > details > summary')].map(s=>s.textContent)");
  assert.ok(ranked[0].startsWith('如何复测慢回答？'));assert.ok(ranked[1].startsWith('请解释一下'));
  assert.ok((await evaluate("document.getElementById('history-count').textContent")).includes('共 4 道，其中 2 道有首句计时'));
  await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  fs.writeFileSync(path.join(path.dirname(output),'history-first-sentence-ranking.png'),(await win.webContents.capturePage()).toPNG());
  checks.push('Completed direct and streamed answers retain the renderer’s first-sentence estimate; ranking excludes clicks, missing times, other meetings and other people');
  await select('history-session','');await select('history-order','recent');await wait("document.querySelectorAll('#history-list > details').length===15");
  await evaluate("(()=>{const row=[...document.querySelectorAll('#history-list > details')].find(n=>n.textContent.startsWith('请解释一下'));row.open=true;row.querySelector('details').open=true;row.scrollIntoView({block:'center'});})()");
  assert.equal(await evaluate("[...document.querySelectorAll('#history-list > details')].find(n=>n.textContent.startsWith('请解释一下')).querySelectorAll('ol li').length"),2);
  checks.push('History renders all new sources and ordered evidence; legacy origins remain explicit and unknown');
  fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(path.join(path.dirname(output),'submission-ui-check.png'),(await win.webContents.capturePage()).toPNG());
  await select('profile',other);await wait("document.querySelectorAll('#history-list > details').length===1 && document.querySelector('#history-list summary').textContent.startsWith('另一个人物的问题')");
  await select('history-order','slowest');await wait("document.getElementById('history-count').textContent.includes('共 1 道，其中 1 道有首句计时')");
  assert.equal(await evaluate("document.querySelectorAll('#history-session option').length"),2);
  checks.push('Reload reads saved timings; changing profile resets meeting filters, and cancellation after first sentence leaves no completed record');
  await evaluate("document.querySelector('[data-page=prepare]').click()");
  // Run the actual two-source startup, holding the microphone open while system ASR delivers its first final.
  await evaluate(`(async()=>{const {CaptureSession}=await import('./capture-session.js');const start=CaptureSession.prototype.start;
   CaptureSession.prototype.start=function(options){
    this.beforeCapture=async({sessionId})=>{window.syntheticCaptureId=sessionId;};
    this._open=async source=>{if(source==='mic')await new Promise(resolve=>{window.finishSyntheticMic=resolve;});};
    return start.call(this,options);
   };})()`);
  await click('enter-meeting');
  // Exercise the opt-out path: lost ASR goes to manual input when no local recording is active.
  if(process.platform==='win32'){
   assert.deepEqual(await evaluate("['source-system','source-mic','review-save','review-offline'].map(id=>document.getElementById(id).checked)"),[true,true,true,false]);
   assert.match(await evaluate("document.getElementById('audio-start').textContent"),/双方已同意/);
   await click('review-save');
  }
  if(!await evaluate("document.getElementById('source-mic').checked"))await click('source-mic');
  await click('audio-start');
  await wait('document.body.dataset.sessionState==="starting" && !!window.finishSyntheticMic');
  captureId=await evaluate('window.syntheticCaptureId');
  const spoken='讲一下你对mcp的理解', beforeMcp=requests, rowsBefore=store.listHistory(other).length;
  transcript('mcp',spoken);transcript('mcp','学生麦克风也听到了',{source:'mic'});
  await sleep(1200);
  assert.equal(requests,beforeMcp);
  await evaluate('window.finishSyntheticMic()');
  async function expectSpoken(question,segments,kind='voice-auto'){
   await wait(`document.getElementById('answer-question').textContent===${JSON.stringify(question)} && document.getElementById('answer-kind').textContent==='回答完成'`);
   const row=store.listHistory(other)[0];
   assert.equal(row.question,question);assert.deepEqual(row.submission,{kind,audioSource:'system',segments});
   assert.ok(lastPrompt.endsWith('当前问题：'+question));
  }
  await expectSpoken(spoken,[{segmentId:'mcp',revision:1,text:spoken}]);
  assert.equal(requests,beforeMcp+1);
  checks.push('System final during microphone startup reaches the local responder once, with the original unpunctuated MCP prompt');

  await evaluate("document.getElementById('question').value='合成占用请求'");await click('ask');
  await wait("document.getElementById('answer').textContent==='等待下一道语音题。'");
  const front='MCP，你讲一下你的理解';
  transcript('front',front,{isFinal:false});transcript('front','我还在回答',{source:'mic'});
  await sleep(1200);assert.equal(requests,beforeMcp+2);
  transcript('front',front,{revision:2});transcript('front',front,{revision:2});
  await expectSpoken(front,[{segmentId:'front',revision:2,text:front}]);
  assert.equal(requests,beforeMcp+3);
  assert.ok(earlierResponse && !earlierResponse.destroyed,'A second question cancelled the first stream');
  await evaluate("Array.from(document.querySelectorAll('#question-list button')).find(b=>b.title==='合成占用请求').click()");
  assert.equal(await evaluate("document.getElementById('answer').textContent"),'等待下一道语音题。');
  earlierResponse.end(packet('第一题仍然完整。')+'data: [DONE]\n\n');
  await wait("document.getElementById('answer').textContent==='等待下一道语音题。第一题仍然完整。' && document.getElementById('answer-kind').textContent==='回答完成'");
  const saved=store.listHistory(other);
  const session=saved.find(row=>row.question===front).sessionId;
  const sameSession=saved.filter(row=>row.sessionId===session);
  assert.deepEqual(sameSession.slice(0,2).map(row=>row.question),[front,'合成占用请求']);
  assert.equal(sameSession.filter(row=>row.question==='合成占用请求'&&row.answer==='等待下一道语音题。第一题仍然完整。').length,1);
  assert.equal(sameSession.filter(row=>row.question===front).length,1);
  await click('answer-latest');
  checks.push('A second voice question finishes while the first answer is streaming; both answers remain separate in the list and history, including after duplicate final events');

  transcript('lead','讲一下你对mcp的');await sleep(1200);assert.equal(requests,beforeMcp+3);
  transcript('tail','理解');
  await expectSpoken('讲一下你对mcp的 理解',[{segmentId:'lead',revision:1,text:'讲一下你对mcp的'},{segmentId:'tail',revision:1,text:'理解'}]);
  transcript('student',spoken,{source:'mic'});transcript('statement','我用过这个协议。');
  await sleep(1200);assert.equal(requests,beforeMcp+4);assert.equal(store.listHistory(other).length,rowsBefore+4);
  await click('auto-question');transcript('off',front);await sleep(1200);
  assert.equal(requests,beforeMcp+4);assert.equal(store.listHistory(other).length,rowsBefore+4);
  await evaluate("document.querySelector('#transcripts .transcript:last-child button').click()");
  await expectSpoken(front,[{segmentId:'off',revision:1,text:front}],'transcript-click');
  assert.equal(requests,beforeMcp+5);await click('auto-question');
  checks.push('Incomplete confirmed fragments merge in order; student speech and statements stay silent; auto-off permits explicit selection');
  assert.equal(await evaluate("document.getElementById('auto-question').checked"),true);
  await evaluate("document.getElementById('question').value='保留我的手动草稿'");
  const sentBefore=requests;
  const ambiguous='请讲讲 React。';
  store.saveQA({profileId:other,question:ambiguous,answer:'只说明前端的同形题答案。'});
  transcript('ambiguous-react',ambiguous);
  await wait("document.getElementById('answer-project').textContent.includes('术语简答') && document.getElementById('answer-kind').textContent==='回答完成'");
  assert.match(await evaluate("document.getElementById('answer').textContent"),/ReAct.+前端.+React/u);
  assert.equal(requests,sentBefore);
  assert.equal(store.listHistory(other)[0].submission.kind,'voice-auto');
  assert.equal(await evaluate("document.getElementById('question').value"),'保留我的手动草稿');
  const countBeforeClick=store.listHistory(other).length;
  await clickTranscript(ambiguous);
  await wait("document.getElementById('answer-source').textContent.includes('点击已确认转写') && document.getElementById('answer-kind').textContent==='回答完成'");
  assert.equal(store.listHistory(other).length,countBeforeClick+1);
  assert.deepEqual(store.listHistory(other)[0].submission.segments,[{segmentId:'ambiguous-react',revision:1,text:ambiguous}]);
  assert.equal(await evaluate("document.getElementById('project-choices').checkVisibility()"),false);
  assert.equal(store.listHistory(other)[0].answerRoute,'术语简答');
  assert.equal(requests,sentBefore);
  checks.push('Both speech entry points answer ambiguous React immediately without a model request or a choice, keep the original transcript and bypass the single-meaning saved answer');
  const rawRedis='讲讲 reedies 的缓存过期策略。',redisQuestion='讲讲 Redis 的缓存过期策略。';
  store.saveQA({profileId:other,question:redisQuestion,answer:'TTL 到期后，键可以通过惰性删除或定期清理移除。'});
  await click('clear-context');
  transcript('redis-in-context',rawRedis);
  await wait("document.getElementById('answer-project').textContent.includes('个人原答案') && document.getElementById('answer-kind').textContent==='回答完成'");
  const normalizedRow=store.listHistory(other)[0];
  assert.equal(normalizedRow.question,redisQuestion);
  assert.equal(normalizedRow.submission.segments[0].text,rawRedis);
  assert.equal(requests,sentBefore);
  checks.push('A cache question with misheard reedies finds the saved Redis answer locally while the submitted ASR segment retains the original spelling');
  await click('clear-context');
  const tcp='解释一下 TCP 握手。',redis='怎么防止 Redis 缓存穿透？',joined=tcp+redis;
  const countBeforeFast=store.listHistory(other).length;
  transcript('two-questions-one-breath',joined);
  await wait("document.getElementById('answer-question').textContent==="+JSON.stringify(redis)+" && document.getElementById('answer-kind').textContent==='回答完成'");
  assert.ok(await evaluate("[...document.querySelectorAll('#question-list button')].some(b=>b.title==="+JSON.stringify(tcp)+")"));
  const fastRows=store.listHistory(other).filter(row=>row.submission?.segments?.some(s=>s.segmentId==='two-questions-one-breath'));
  assert.equal(store.listHistory(other).length,countBeforeFast+2);
  assert.deepEqual(new Set(fastRows.map(row=>row.question)),new Set([tcp,redis]));
  assert.ok(fastRows.every(row=>row.answer && row.submission.segments[0].text===joined));
  await click('clear-context');
  const misheard='What does an agent Ernest do with tools?';
  transcript('harness-fast',misheard);
  await wait("document.getElementById('answer').textContent.startsWith('An agent harness') && document.getElementById('answer-kind').textContent==='回答完成'");
  const harnessRow=store.listHistory(other)[0];
  assert.match(harnessRow.question,/agent harness/i);
  assert.equal(harnessRow.submission.segments[0].text,misheard);
  checks.push('One provider final submits two distinct questions with both histories and full source text; a fast-speech Harness error returns a relevant answer and preserves the original Ernest transcript');
  await click('clear-context');
  if(!await evaluate("document.getElementById('followup').checked"))await click('followup');
  const speechStart=await evaluate('performance.now()');
  await sleep(120);
  transcript('agent-method','我先用 ReAct 做工具调用，再考虑编排。',{source:'mic',start:speechStart,end:speechStart+40});
  const followup='所以现在合理的方案一般是什么样？';
  transcript('method-followup',followup,{start:speechStart+50,end:speechStart+100});
  await wait("document.getElementById('answer-question').textContent==="+JSON.stringify(followup)+" && document.getElementById('answer-kind').textContent==='回答完成'");
  const enriched=lastPrompt.split('当前问题：').at(-1);
  assert.match(enriched,/react/iu);assert.match(enriched,/工具调用/u);
  assert.ok(enriched.endsWith(followup));assert.ok(!lastPrompt.includes('我先用 ReAct'));
  const followupRow=store.listHistory(other)[0];
  assert.equal(followupRow.question,followup);
  assert.ok(Number.isSafeInteger(followupRow.submission.asrMs)&&Number.isSafeInteger(followupRow.submission.submitWaitMs));
  checks.push('Spoken follow-up uses recent technical terms from the real microphone transcript, preserves the original question and saves separate ASR and submit delays');
  win.webContents.send('asr:status',{sessionId:captureId,generation:1,source:'system',state:'error',message:'模拟断线'});
  await wait("document.getElementById('type-instead').checkVisibility()");
  await click('type-instead');await wait('document.body.dataset.sessionState==="running"');
  const publicQuestion=require('./common-bank.cjs').entries.find(entry=>entry.id===22).question;
  await evaluate("document.getElementById('question').value="+JSON.stringify(publicQuestion));await click('ask');
  await wait("document.getElementById('answer-kind').textContent==='回答完成'&&document.getElementById('answer-project').textContent.includes('公共题库快答')");
  assert.equal(store.listHistory(other)[0].submission.kind,'manual');
  checks.push('Interrupted speech can switch to typed answers in the same session and save the local public answer');
  const result={passed:true,checks,firstSentenceReview:{measuredAutomatic:2,automaticQuestions:4,slowMs,fastMs,ranked},scope:'Actual Electron renderer/IPC/SQLite; synthetic transcript events and local mock model service; no device capture, recording or cloud requests',testDataPath:dataPath};fs.writeFileSync(output,JSON.stringify(result,null,2));console.log(JSON.stringify({submissionCheck:'passed',output}));
 }catch(error){fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify({passed:false,error:error.stack},null,2));throw error;}
 finally{settings.secrets=originalSecrets;server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
 app.quit();
}
if(require.main===module){try{const index=process.argv.indexOf('--verify');if(index<0||!process.argv[index+1])throw new Error('Usage: node portable-check.cjs --verify <portable-directory>');console.log(JSON.stringify(verifyPortable(process.argv[index+1]),null,2));}catch(error){console.error(error.message);process.exitCode=1;}}
module.exports={verifyWindowsExecutable,verifyPortable,assertRuntime,run,runSubmissionCheck};
