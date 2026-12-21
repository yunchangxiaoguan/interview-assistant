'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const vm = require('node:vm');

const html = readFileSync(require.resolve('./index.html'), 'utf8');
const css = readFileSync(require.resolve('./styles.css'), 'utf8');
const ui = readFileSync(require.resolve('./ui.js'), 'utf8')
  .replace(/^import .*;\r?\n/gm, '')
  .replace(/^init\(\)\.catch.*$/m, '');

class Element {
  constructor(tag = '') {
    this.tag = tag;
    this.value = '';
    this.dataset = {};
    this.children = [];
    this.classes = new Set();
    this.classList = {
      add: name => this.classes.add(name),
      remove: name => this.classes.delete(name),
      contains: name => this.classes.has(name),
      toggle: (name, active) => active ? this.classes.add(name) : this.classes.delete(name)
    };
  }
  get firstElementChild() { return this.children[0]; }
  get lastChild() { return this.children.at(-1); }
  get selectedOptions() { return this.children.filter(child => child.value === this.value); }
  get textContent() { return this.text ?? this.children.map(child => child.textContent ?? child).join(''); }
  set textContent(text) { this.text = text; this.children = []; }
  append(...children) {
    this.text = undefined;
    for (const child of children) {
      if (child instanceof Element) child.parentElement = this;
      this.children.push(child);
    }
  }
  replaceChildren(...children) { this.children = []; this.append(...children); }
  remove() {
    const parent = this.parentElement;
    if (parent) parent.children = parent.children.filter(child => child !== this);
  }
  replaceWith(node) {
    const parent = this.parentElement;
    node.parentElement = parent;
    parent.children[parent.children.indexOf(this)] = node;
  }
  querySelector(tag) { return this.children.find(child => child.tag === tag); }
  querySelectorAll(selector) {
    return this.children.filter(child => child instanceof Element).flatMap(child => [
      ...(child.classes.has(selector.slice(1)) ? [child] : []), ...child.querySelectorAll(selector)
    ]);
  }
  closest() { return this; }
  addEventListener() {}
  setAttribute() {}
  removeAttribute() {}
  scrollIntoView() {}
  focus() {}
  reset() {}
}

function fixture() {
  const nodes = new Map(), handlers = new Map(), requests = [];
  let time = 1000, nextStart, nextTrial;
  for (const match of html.matchAll(/<([a-z][\w-]*)\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const [, tag, id] = match;
    const node = new Element(tag);
    node.checked = /\bchecked\b/u.test(match[0]);
    node.hidden = /\bhidden\b/u.test(match[0]);
    nodes.set(id, node);
  }
  const dom = id => nodes.get(id) || null;
  const routing = request => ({ knowledgeRevision: 1, topicQuestion: request.question });
  const baseTrial = request => ({ ...routing(request), items: [], conditions: {}, decision: 'direct', answer: '本地回答' });
  const api = {
    on: (channel, handler) => handlers.set(channel, handler),
    invoke: async (channel, data) => {
      const request = structuredClone(data);
      requests.push({ channel, request });
      if (channel === 'answer:start') return { routing: await (nextStart?.shift() || routing(request)) };
      if (channel === 'answer:trial') return nextTrial?.shift() || baseTrial(request);
      if (channel === 'profiles:list') return [{ id: 'candidate-a', name: '学生甲' }, { id: 'candidate-b', name: '学生乙' }];
      return [];
    }
  };
  const context = vm.createContext({
    ...require('./capture-session.js'), ...require('./questions.js'), ...require('./preparation.js'),
    ResizeObserver: class { observe() {} },
    Option: class extends Element {
      constructor(label, value) { super('option'); this.textContent = label; this.value = value; }
    },
    document: { getElementById: dom, createElement: tag => new Element(tag), querySelectorAll: () => [], addEventListener() {}, body: new Element('body') },
    window: { assistant: api, addEventListener() {} }, crypto: { randomUUID }, performance: { now: () => time },
    setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {}
  });
  // This fixture drives the real renderer handlers with a desktop-free DOM and IPC stub.
  vm.runInContext(ui, context, { filename: 'ui.js' });
  const run = source => vm.runInContext(source, context);
  const startMeeting = async () => {
    await run('refreshProfiles()');
    dom('session-manual').checked = true;
    dom('enter-meeting').onclick();
    await dom('audio-start').onclick();
  };
  const change = async (id, checked) => {
    const control = dom(id);
    control.checked = checked;
    await control.onchange();
  };
  const answer = (request, payload) => {
    const { requestId, profileId, sessionId, mode } = request;
    handlers.get('answer:event')({ requestId, profileId, sessionId, mode, ...payload });
  };
  const recent = (channel = 'answer:start') => requests.findLast(entry => entry.channel === channel)?.request;
  return { run, dom, api, requests, change, startMeeting, answer, recent,
    emit: (event, data) => handlers.get(event)(data),
    advance: ms => { time += ms; },
    deferStart: promise => { (nextStart ??= []).push(promise); },
    deferTrial: promise => { (nextTrial ??= []).push(promise); }
  };
}

test('controls are checked, labeled, and wrap in the existing narrow meeting layout', () => {
  assert.match(html, /<label[^>]*><input[^>]+id="prep-use-personal"[^>]*checked> 按需参考个人资料<\/label>/u);
  assert.match(html, /<label[^>]*><input[^>]+id="workspace-use-personal"[^>]*checked> 按需参考个人资料<\/label>/u);
  assert.match(css, /\.composer-actions\{[^}]*flex-wrap:wrap/u);
  assert.match(css, /\.answer-question-row\{[^}]*flex-wrap:wrap/u);
  assert.match(css, /\.answer-question-row>\.answer-question\{[^}]*min-width:0/u);
});

test('changes take effect for the next submission while old and queued answers keep their settings', async () => {
  const f = fixture();
  await f.startMeeting();
  assert.equal(f.dom('workspace-use-personal').checked, true);
  f.dom('condition-project').value = '学生甲私人项目';
  f.dom('condition-version').value = '甲的版本';
  const route = Promise.withResolvers();
  f.deferStart(route.promise);
  const old = f.run('ask("原来的问题？")');
  const oldRequest = f.recent();
  const queued = f.run('ask("为什么这样做？")');
  await f.change('workspace-use-personal', false);
  assert.equal(f.dom('prep-use-personal').checked, false);
  await f.run('ask("如果遇到重复业务请求怎么办？")');
  const off = f.recent();
  assert.equal(off.usePersonal, false);
  assert.deepEqual(off.conditions, {});
  assert.equal(Object.hasOwn(off, 'heardTopics'), false);
  assert.equal(Object.hasOwn(off, 'confirmedProject'), false);
  assert.deepEqual(off.previous, []);
  assert.equal(off.context.sessionId, off.sessionId);
  route.resolve({ knowledgeRevision: 1, project: '私人路由回填', topicChanged: true, personalContext: true });
  await Promise.all([old, queued]);
  assert.equal(f.recent().usePersonal, true);
  assert.equal(f.recent().conditions.project, '私人路由回填');
  assert.equal(f.recent().previous[0].personal, true);
  assert.equal(f.dom('condition-project').value, '学生甲私人项目');
  f.answer(oldRequest, { status: 'append', text: '原来生成的回答。', firstTokenMs: 12 });
  f.answer(oldRequest, { status: 'done', elapsedMs: 50 });
  f.answer(off, { status: 'append', text: '不应出现在后续历史中的建议。', firstTokenMs: 3 });
  f.answer(off, { status: 'done', elapsedMs: 30, offlineReason: '连接超时' });
  assert.match(f.dom('answer-kind').textContent, /仅离线参考 · 云端未生成/u);
  assert.equal(f.dom('answer-offline-reason').textContent, '连接超时');

  await f.run('ask("那如果要分批处理呢？")');
  assert.deepEqual(f.recent().previous, [{ role: 'user', content: off.question }]);
  await f.run('ask("换到物流行业，如何避免重复发货？")');
  assert.deepEqual(f.recent().previous, []);
  f.run('chooseView(answerViews[0],true)');
  assert.equal(f.dom('answer').textContent, '原来生成的回答。');
  await f.dom('answer-retry-current').onclick();
  assert.equal(f.recent().question, oldRequest.question);
  assert.equal(f.recent().usePersonal, false);
  assert.equal(f.run('answerViews[0].text'), '原来生成的回答。');
  assert.equal(f.run('answerViews.length'), 6);
});

test('the selection persists through pause, resume, an exit to preparation and the next meeting', async () => {
  const f = fixture();
  await f.startMeeting();
  await f.change('workspace-use-personal', false);
  await f.dom('audio-pause').onclick();
  assert.equal(f.dom('workspace-use-personal').checked, false);
  await f.dom('audio-pause').onclick();
  await f.run('ask("恢复之后的问题？")');
  assert.equal(f.recent().usePersonal, false);
  const firstSession = f.recent().sessionId;
  f.run('leaveMeeting()');
  assert.equal(f.dom('prep-use-personal').checked, false);
  await f.startMeeting();
  await f.run('ask("下一场的问题？")');
  assert.equal(f.recent().usePersonal, false);
  assert.notEqual(f.recent().sessionId, firstSession);
  assert.deepEqual(f.recent().previous, []);
});

test('recognition and image re-answer keep the original image and leave the new draft intact', async () => {
  const f = fixture();
  await f.startMeeting();
  const first = 'data:image/png;base64,AAAA', second = 'data:image/png;base64,BBBB';
  f.emit('capture:result', { dataUrl: first });
  await f.dom('recognize-images').onclick();
  const old = f.recent();
  assert.equal(old.usePersonal, true);
  await f.change('workspace-use-personal', false);
  f.answer(old, { status: 'append', text: '旧题干', firstTokenMs: 3 });
  f.answer(old, { status: 'done', elapsedMs: 30 });
  assert.equal(f.dom('question').value, '');
  f.run('images=[];imageRevision++');
  f.emit('capture:result', { dataUrl: second });
  await f.dom('answer-retry-current').onclick();
  assert.equal(f.recent().mode, 'recognize');
  assert.equal(f.recent().usePersonal, false);
  assert.deepEqual(f.recent().images, [first]);
  await f.dom('ask').onclick();
  assert.equal(f.recent().mode, 'answer');
  assert.equal(f.recent().usePersonal, false);
  assert.deepEqual(f.recent().images, [second]);
});

test('auto speech and clicking confirmed transcripts use the active setting', async () => {
  const f = fixture();
  await f.startMeeting();
  f.run('manual=false;audio.state="capturing";audio.sessionId="speech";audio.generation=1');
  f.emit('asr:transcript', { sessionId: 'speech', generation: 1, source: 'system',
    segmentId: 's1', revision: 1, isFinal: true, text: '如果出现重复退款，你会怎么处理？' });
  await f.change('workspace-use-personal', false);
  f.advance(2000);
  f.run('submitVoiceQuestion()');
  await f.run('currentView.routeReady');
  assert.equal(f.recent().usePersonal, false);
  assert.equal(f.recent().submission.kind, 'voice-auto');
  const transcript = f.dom('transcripts').lastChild;
  await transcript.children[2].onclick();
  assert.equal(f.recent().usePersonal, false);
  assert.equal(f.recent().submission.kind, 'transcript-click');
  assert.equal(Object.hasOwn(f.recent(), 'heardTopics'), false);
});

test('offline trial skips private reads and keeps an old result for re-answer', async () => {
  const f = fixture();
  await f.run('refreshProfiles()');
  await f.dom('prep-trial').onclick();
  const trial = Promise.withResolvers();
  f.deferTrial(trial.promise);
  const old = f.run('runTrial("请介绍这个项目。")');
  const oldRequest = f.recent('answer:trial');
  await f.change('prep-use-personal', false);
  const requestCount = f.requests.length;
  trial.resolve({ knowledgeRevision: 1, project: '不能回填的项目', topicChanged: true,
    items: [], conditions: {}, decision: 'direct', answer: '早先的试问回答' });
  await old;
  assert.equal(f.dom('condition-project').value, '');
  const first = f.dom('trial-result').firstElementChild;
  assert.match(first.textContent, /早先的试问回答/u);
  await first.firstElementChild.children[1].onclick();
  assert.equal(f.dom('trial-result').firstElementChild, first);
  const reanswer = f.recent('answer:trial');
  assert.equal(reanswer.question, oldRequest.question);
  assert.equal(reanswer.usePersonal, false);
  assert.deepEqual(reanswer.previous, []);
  f.dom('trial-close').onclick();
  await f.dom('prep-trial').onclick();
  assert.ok(f.requests.slice(requestCount).every(entry => entry.channel === 'answer:trial'));
});

test('a pending trial can finish visibly after the next mode submits, without restoring its context', async () => {
  const f = fixture();
  await f.run('refreshProfiles()');
  await f.dom('open-trial').onclick();
  const deferred = Promise.withResolvers();
  f.deferTrial(deferred.promise);
  const old = f.run('runTrial("你在个人项目中负责什么？")');
  await f.change('prep-use-personal', false);
  const scenario = '如果业务方不同意上线，你会怎么沟通？';
  f.dom('trial-question').value = scenario;
  await f.dom('trial-form').onsubmit({ preventDefault() {} });
  deferred.resolve({ knowledgeRevision: 1, project: '已收起的私人项目', topicChanged: true,
    items: [], conditions: {}, decision: 'direct', answer: '旧模式的回答', personalContext: true });
  await old;
  assert.match(f.dom('trial-result').textContent, /旧模式的回答/u);
  assert.equal(f.dom('condition-project').value, '');
  await f.run('runTrial("那如果时间只剩一周呢？")');
  assert.deepEqual(f.recent('answer:trial').previous, [{ role: 'user', content: scenario }]);
});

test('switching people discards outstanding trial UI and retains the runtime checkbox selection', async () => {
  const f = fixture();
  await f.run('refreshProfiles()');
  await f.change('prep-use-personal', false);
  await f.dom('open-trial').onclick();
  const deferred = Promise.withResolvers();
  f.deferTrial(deferred.promise);
  const old = f.run('runTrial("旧人物的问题？")');
  f.dom('profile').value = 'candidate-b';
  await f.dom('profile').onchange();
  deferred.resolve({ knowledgeRevision: 1, project: '甲的项目', topicChanged: true,
    items: [], conditions: {}, decision: 'direct', answer: '甲的回答', personalContext: true });
  await old;
  assert.equal(f.dom('trial-panel').hidden, true);
  assert.equal(f.dom('trial-result').textContent, '');
  assert.equal(f.dom('prep-use-personal').checked, false);
  await f.dom('open-trial').onclick();
  await f.run('runTrial("乙的新题？")');
  assert.equal(f.recent('answer:trial').profileId, 'candidate-b');
  assert.deepEqual(f.recent('answer:trial').previous, []);
});

test('clicked and corrected transcripts exclude previews, image actions and retry keep the intended image',async()=>{
 for(const edited of [false,true]){
  const f=fixture();await f.startMeeting();
  f.run('manual=false;audio.state="capturing";audio.sessionId="speech";audio.generation=1');
  const img='data:image/png;base64,AAAA';
  f.emit('capture:result',{dataUrl:img});
  f.emit('asr:transcript',{sessionId:'speech',generation:1,source:'system',segmentId:'m1',revision:1,isFinal:true,text:'怎么判断是否需要重排？'});
  const label=edited?'改字后提问':'用这段提问';
  await f.dom('transcripts').lastChild.children.find(n=>n.textContent===label).onclick();
  if(edited){f.dom('question').value='怎样判断需要重排？';await f.dom('ask').onclick();}
  assert.equal(f.recent().submission.kind,'transcript-click');assert.deepEqual(f.recent().images,[]);
  if(edited)assert.equal(f.recent().question,'怎样判断需要重排？');
  await f.dom('answer-retry-current').onclick();assert.deepEqual(f.recent().images,[]);
  await f.dom('recognize-images').onclick();assert.deepEqual(f.recent().images,[img]);
  f.dom('question').value='这张图讲了什么？';await f.dom('ask').onclick();
  assert.equal(f.recent().submission.kind,'image');assert.deepEqual(f.recent().images,[img]);
  f.emit('capture:result',{dataUrl:'data:image/png;base64,BBBB'});
  await f.dom('answer-retry-current').onclick();assert.deepEqual(f.recent().images,[img]);
 }
});

test('a partial decimal and replaced stream do not determine the persisted first sentence',async()=>{
 const f=fixture();await f.startMeeting();
 await f.run('ask("如何选型？","answer",{end:1000,submission:{kind:"transcript-click"}})');
 const req=f.recent();
 f.advance(1200);f.answer(req,{status:'append',text:'Qwen 2.',firstTokenMs:50});
 assert.equal(f.run('currentView.firstSentence'),null);
 f.advance(1200);f.answer(req,{status:'append',text:'5 要先看显存。',firstTokenMs:50});
 assert.equal(f.run('currentView.firstSentence'),'2.40');
 assert.equal(f.recent('answer:first-sentence'),undefined);
 f.advance(400);f.answer(req,{status:'replace',text:'可先对照本地材料。',citations:[]});
 f.advance(200);f.answer(req,{status:'done',elapsedMs:3000});
 assert.equal(f.recent('answer:first-sentence').firstSentenceMs,2800);
 assert.equal(f.run('currentView.firstSentence'),'2.80');
});

test('the meeting loads only the selected person’s enabled public utterances before capture',async()=>{
 const f=fixture();await f.startMeeting();
 const invoke=f.api.invoke;
 const q='堆内存怎么管理？垃圾回收何时触发？';
 f.api.invoke=async(key,payload)=>{
  if(key==='common:list')return [{id:1,question:q,aliases:['内存管理与回收如何协调？']},{id:2,question:'为什么不用缓存？',kind:'knowledge'}];
  if(key==='common:disabled')return payload==='candidate-a'?[]:[1];
  return invoke(key,payload);
 };
 await f.run("phase='starting';prepareSpeechQuestions(profileId,meetingId)");
 assert.equal(f.run('spokenQuestions.size'),2);
 assert.equal(f.run("questions.isKnownQuestion('为什么不用缓存？')"),false);
 f.run("phase='running';manual=false;audio.state='capturing';audio.sessionId='speech';audio.generation=1");
 f.emit('asr:transcript',{sessionId:'speech',generation:1,source:'system',segmentId:'s1',revision:1,isFinal:true,text:q});
 f.advance(2000);f.run('submitVoiceQuestion()');await f.run('currentView.routeReady');
 assert.equal(f.recent().submission.kind,'voice-auto');assert.equal(f.recent().question,q);
 await f.run("clearMeeting();phase='starting';profileId=$('profile').value='candidate-b';prepareSpeechQuestions(profileId,meetingId)");
 assert.equal(f.run('spokenQuestions.size'),0);
});
