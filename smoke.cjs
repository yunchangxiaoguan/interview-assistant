const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
exports.run=async({app,win,store,dataPath})=>{
 const out=path.join(__dirname,'artifacts');fs.mkdirSync(out,{recursive:true});
 const js=code=>win.webContents.executeJavaScript(code,true);
 const checks=[],sleep=ms=>new Promise(r=>setTimeout(r,ms));
 async function wait(code){const deadline=Date.now()+15000;while(Date.now()<deadline){if(await js(code))return;await sleep(60);}throw new Error('UI wait failed: '+code);}
 async function screenshot(name){await js('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))');fs.writeFileSync(path.join(out,name),(await win.webContents.capturePage()).toPNG());}
 async function click(selector){const sel=JSON.stringify(selector);await js(`(()=>{const e=document.querySelector(${sel});if(!e||e.disabled||!e.checkVisibility())throw Error('Not a visible enabled control: '+${sel});e.scrollIntoView({block:'nearest'});e.click()})()`);}
 const shown=id=>`document.getElementById(${JSON.stringify(id)}).checkVisibility()`;
 const phase=name=>wait(`document.body.dataset.sessionState===${JSON.stringify(name)}`);
 const content=id=>js(`document.getElementById(${JSON.stringify(id)}).textContent`);
 async function ask(q){await js(`document.getElementById('question').value=${JSON.stringify(q)}`);await click('#ask');}
 async function waitAnswer(q){await wait(`document.getElementById('answer-question').textContent===${JSON.stringify(q)} && document.getElementById('answer-kind').textContent==='回答完成'`);}
 async function end(){await click('#audio-end');await wait("document.getElementById('end-dialog').open");await click('#end-confirm');await phase('ended');await click('#leave-meeting');await wait(shown('prepare'));}
 await wait('document.body.dataset.ready === "true"');await wait(shown('prepare'));
 checks.push('Actual Electron renderer opens on the preparation page');assert.ok(win.isContentProtected());
 assert.equal(win.webContents.getLastWebPreferences().contextIsolation,true);checks.push('Protected window and isolated renderer');
 await click('[data-page="knowledge"]');
 const q1='Python 列表和元组有什么区别？',q2='需要频繁追加元素时，应该选哪种结构？',q3='合成长答案测试';
 const a1='列表可以修改，元组不能修改。如果拿到的是一组不会变的坐标，我会用元组；如果需要在处理过程中不断追加结果，我会用列表。',a2='我会选列表，用 append 追加元素。元组不支持原地追加，拼接时会构造一个新元组。';
 await js(`document.getElementById('qa-question').value=${JSON.stringify(q1)};document.getElementById('qa-answer').value=${JSON.stringify(a1)};document.getElementById('qa-form').requestSubmit()`);
 await wait(`document.getElementById('knowledge-list').textContent.includes(${JSON.stringify(q1)})`);checks.push('QA form saves and list refreshes');
 const profile=store.listProfiles()[0];assert.equal(store.listQA(profile.id).length,1);
 store.saveQA({profileId:profile.id,question:q2,answer:a2});
 const long=store.saveQA({profileId:profile.id,question:q3,answer:'长'.repeat(10001)});
 await screenshot('knowledge-v03.png');await click('[data-page="prepare"]');await wait(shown('prepare'));await screenshot('prepare-v03.png');
 await click('#session-manual');assert.equal(await js("document.getElementById('session-manual').checked"),true);
 await click('#enter-meeting');await phase('ready');assert.equal(await js(shown('workspace')),true);
 assert.equal(await js("document.getElementById('ask').disabled"),true);
 await click('#audio-start');await phase('running');
 if(await js("document.getElementById('followup').checked"))await click('#followup');
 await ask(q1);await waitAnswer(q1);assert.equal(await content('answer'),a1);
 await ask(q2);await waitAnswer(q2);assert.equal(await content('answer'),a2);assert.equal(store.listHistory(profile.id).length,2);
 const list='#question-list button';assert.equal(await js(`document.querySelectorAll('${list}').length`),2);
 await js(`(()=>{const b=[...document.querySelectorAll('${list}')].find(e=>e.textContent.includes(${JSON.stringify(q1)}));if(!b?.checkVisibility()||b.disabled)throw Error('First question inaccessible');b.click()})()`);
 assert.equal(await content('answer'),a1);assert.equal(await js("document.getElementById('pin-answer').checked"),true);await screenshot('meeting-v03.png');
 checks.push('Two offline answers; direct selection by title returns to the first answer');
 // Pin the latest answer, where ordinary unpinned behavior would switch to the next one.
 await js(`[...document.querySelectorAll('${list}')].find(e=>e.textContent.includes(${JSON.stringify(q2)})).click()`);
 assert.equal(await js("document.getElementById('pin-answer').checked"),false);
 win.webContents.sendInputEvent({type:'keyDown',keyCode:'P',modifiers:['control']});win.webContents.sendInputEvent({type:'keyUp',keyCode:'P',modifiers:['control']});
 await wait("document.getElementById('pin-answer').checked===true");
 assert.equal(await content('answer'),a2);
 await ask(q3);await wait(`document.querySelectorAll('${list}').length===3`);
 {const until=Date.now()+15000;while(store.listHistory(profile.id).length<3&&Date.now()<until)await sleep(50);assert.equal(store.listHistory(profile.id).length,3);}
 assert.equal(await content('answer'),a2);await click('#pin-answer');await waitAnswer(q3);assert.equal((await content('answer')).length,10001);
 checks.push('Pin holds the latest answer while another arrives; unpin reveals the completed long answer');
 store.deleteQA(profile.id,long.id);
 await click('#audio-pause');await phase('paused');assert.equal(await js("document.getElementById('ask').disabled"),true);
 const clock=await content('session-clock');await sleep(1150);assert.equal(await content('session-clock'),clock);await click('#audio-pause');await phase('running');
 await wait(`document.getElementById('session-clock').textContent!==${JSON.stringify(clock)}`);
 await click('#audio-end');await wait("document.getElementById('end-dialog').open");await click('#end-dismiss');await phase('running');
 await end();await click('#enter-meeting');await phase('ready');assert.equal(await js(`document.querySelectorAll('${list}').length`),0);
 assert.equal(store.listHistory(profile.id).length,3);await click('#leave-meeting');await wait(shown('prepare'));
 checks.push('Pause freezes the clock; resume advances it; cancelled end stays live; confirmed end and fresh entry isolate the session but preserve history');
 await click('#new-profile');await js(`document.getElementById('profile-name').value='隔离测试人物';document.getElementById('profile-form').requestSubmit()`);
 await wait(`document.getElementById('profile').selectedOptions[0]?.textContent==='隔离测试人物'`);
 assert.equal(store.listProfiles().length,2);assert.equal(store.listQA(store.listProfiles()[1].id).length,0);checks.push('New profile dialog and profile isolation');
 await click('[data-page="settings"]');await wait(`document.getElementById('model').value.length>0`);
 assert.equal(await js(`document.getElementById('api-key').value`),'');checks.push('Settings show configuration without exposing secrets');
 const speechChoices=await js(`Array.from(document.querySelectorAll('#asr-model option'),o=>o.value)`);
 const {DEFAULT_ASR_MODEL}=require('./asr.cjs');
 assert.ok(speechChoices.length>=3);assert.equal(await js(`document.getElementById('asr-model').value`),DEFAULT_ASR_MODEL);
 const alternative=speechChoices.find(id=>id!==DEFAULT_ASR_MODEL);
 await js(`document.getElementById('asr-model').value=${JSON.stringify(alternative)}`);
 await js(`document.getElementById('api-key').value='synthetic-test-key-only';document.getElementById('settings-form').requestSubmit()`);
 await wait(`document.getElementById('notice').textContent.includes('服务设置已保存')`);
 assert.equal(JSON.parse(fs.readFileSync(path.join(dataPath,'services.json'),'utf8')).asrModel,alternative);
 checks.push('A separate speech recognition model can be selected and saved through the desktop form');
 assert.ok(!fs.readFileSync(path.join(dataPath,'services.json'),'utf8').includes('synthetic-test-key-only'));
 assert.equal(await js(`document.getElementById('api-key').value`),'');checks.push('Real Windows safeStorage encrypts synthetic credential and clears password field');
 const result={passed:true,checks,scope:'Synthetic data in manual mode through actual Electron UI and IPC; no device capture, desktop screenshot, cloud request, or meeting receiver check',electron:process.versions.electron,node:process.versions.node,testDataPath:dataPath};
 fs.writeFileSync(path.join(out,'smoke-v03.json'),JSON.stringify(result,null,2));app.quit();
};
