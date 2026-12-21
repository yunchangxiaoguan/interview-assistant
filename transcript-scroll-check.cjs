'use strict';
// Run on Windows with electron transcript-scroll-check.cjs.
const assert = require('node:assert/strict');
const {setTimeout: sleep} = require('node:timers/promises');
const streams = new Map();
process.argv.push('--self-test');
process.env.DASHSCOPE_API_KEY = 'synthetic';
process.env.DASHSCOPE_BASE_URL = 'https://ws-test.cn-beijing.maas.aliyuncs.com';
require('./asr.cjs').createASR = options => ({
 start(identity) { streams.set(identity.source, t => options.onTranscript({...identity, ...t})); },
 stop() { return true; },
 sendFrame() {}
});

require('./smoke.cjs').run = async ({app, win}) => {
 const js = code => win.webContents.executeJavaScript(code, true);
 const click = id => js(`document.getElementById(${JSON.stringify(id)}).click()`);
 async function wait(check, label) {
  const end = Date.now() + 6000;
  while (Date.now() < end) {
   if (await check()) return;
   await sleep(25);
  }
  throw Error('Timed out: ' + label);
 }
 function send(id, source='system', text='合成转写 ' + id, isFinal=false) {
  streams.get(source)({segmentId:String(id), revision:isFinal ? 2 : 1, text, isFinal});
 }
 try {
  await wait(() => js("document.body.dataset.ready==='true'"), 'ready');
  await js(`import('./capture-session.js').then(({CaptureSession}) => {
   CaptureSession.prototype._open = async function(source) {
    this.sources[source] = {state:'ready',firstFrame:true,level:0.03};
   };
  })`);
  await click('enter-meeting');
  await click('auto-question');
  await click('audio-start');
  await wait(() => streams.size === 2, 'dual ASR');
  await wait(() => js("document.body.dataset.sessionState==='running'"), 'running');
  await js(`window.list = document.getElementById('transcripts');
   window.latest = document.getElementById('transcript-latest');
   window.gap = () => list.scrollHeight-list.clientHeight-list.scrollTop;
   window.offset = () => anchor.getBoundingClientRect().top-list.getBoundingClientRect().top; true`);
  for (let i = 1; i <= 50; i++) {
   send(i);
   send(i, 'mic');
  }
  await wait(() => js('list.childElementCount===100'), '100 dual-source segments');
  assert.ok(await js('gap()<=2 && latest.disabled'));
  assert.ok(await js("getComputedStyle(list.firstElementChild).borderLeftWidth!==getComputedStyle(list.children[1]).borderLeftWidth"));
  const before = await js(`window.anchor=list.children[40];
   list.scrollTop += offset()+5;
   window.originalContent=anchor.children[1];
   offset()`);
  await wait(() => js('!latest.disabled'), 'reviewing');
  const stable = async label => {
   const after = await js('offset()');
   assert.ok(Math.abs(after-before)<=2, label+' anchor moved '+before+' -> '+after);
  };
  send(21,'system','同一句确认稿',true);
  await wait(() => js("anchor.textContent.includes('同一句确认稿')"), 'in-place final');
  assert.ok(await js('originalContent===anchor.children[1]'));
  await stable('visible revision');
  send(8,'mic','上方麦克风修订。'.repeat(30),true);
  await wait(() => js("list.textContent.includes('上方麦克风修订')"), 'earlier revision');
  await stable('earlier multiline revision');
  send(51);
  await wait(() => js("list.lastElementChild.textContent.includes('合成转写 51')"), 'eviction');
  assert.ok(await js("list.childElementCount===100 && list.firstElementChild.dataset.source==='mic'"));
  await stable('first row evicted');
  await js("anchor.querySelectorAll('button')[1].click()");
  assert.equal(await js("document.getElementById('question').value"),'同一句确认稿');
  await click('transcript-latest');
  send(51,'mic');
  await wait(() => js("list.lastElementChild.dataset.source==='mic'"), 'resumed following');
  assert.ok(await js('gap()<=2 && latest.disabled'));
  await click('leave-meeting');
  await click('end-confirm');
  await wait(() => js("document.body.dataset.sessionState==='outside'"), 'ended');
  streams.clear();
  await click('enter-meeting');
  await click('audio-start');
  await wait(() => js("document.body.dataset.sessionState==='running'"), 'second session');
  await wait(() => streams.size===2, 'second session ASR');
  for(let i=1;i<=100;i++)send(i);
  await wait(() => js('list.childElementCount===100'), 'second session filled');
  await js(`list.scrollTop=0;
   window.firstPage=[...list.children].filter(row=>row.getBoundingClientRect().top<list.getBoundingClientRect().bottom);
   window.firstPositions=firstPage.map(row=>row.getBoundingClientRect().top); true`);
  await wait(() => js('!latest.disabled'), 'reading row one');
  for(let i=101;i<=450;i++)send(i);
  await wait(() => js("list.lastElementChild.textContent.includes('合成转写 450')"), '350 new interim segments');
  assert.ok(await js("!latest.textContent.includes('有新转写')"));
  send(450,'system','最新确认稿',true);
  await wait(() => js("latest.textContent.includes('有新转写')"), 'new final notice');
  assert.ok(await js(`firstPage[0].textContent.includes('合成转写 1') &&
   firstPage.every((row,i)=>row.isConnected&&Math.abs(row.getBoundingClientRect().top-firstPositions[i])<=2) &&
   list.childElementCount===100+firstPage.length`));
  await js('list.scrollTop=firstPage[1].getBoundingClientRect().top-firstPositions[0]+3');
  await wait(() => js('!firstPage[0].isConnected'), 'row one released after scrolling away');
  assert.ok(await js("firstPage[1].isConnected && latest.textContent.includes('有新转写')"));
  await click('transcript-latest');
  assert.ok(await js(`list.childElementCount===100 && list.firstElementChild.children[1].textContent==='合成转写 351' &&
   list.lastElementChild.children[1].textContent==='最新确认稿' && firstPage.every(row=>!row.isConnected) &&
   gap()<=2 && latest.disabled && !latest.textContent.includes('有新转写')`));
  await click('leave-meeting');
  await click('end-confirm');
  await wait(() => js("document.body.dataset.sessionState==='outside'"), 'second session ended');
  await click('session-manual');
  await click('enter-meeting');
  assert.ok(await js("list.querySelectorAll('.transcript').length===0 && latest.disabled"));
  await click('audio-start');
  assert.ok(await js("!document.getElementById('question').disabled"));
  console.log('PASS: dual sources, revisions, draft, manual reset; visible row one survives 350 arrivals, final notice, scroll releases old rows, latest 100 retained');
  app.exit(0);
 } catch (error) {
  console.error(error.stack);
  console.error(await js("({url:location.href,notice:document.querySelector('#notice')?.textContent})"));
  console.error(await js("import('./ui.js').then(()=>'loaded',e=>String(e))"));
  app.exit(1);
 }
};
require('./main.cjs');
