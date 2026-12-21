'use strict';
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const vm = require('node:vm');

const html = readFileSync(require.resolve('./index.html'), 'utf8');
const ui = readFileSync(require.resolve('./ui.js'), 'utf8')
  .replace(/^import .*;\r?\n/gm, '')
  .replace(/^init\(\)\.catch.*$/m, '');

class Element {
  constructor(tag) {
    this.tag = tag;
    this.value = '';
    this.dataset = {};
    this.children = [];
    this.classList = { add() {}, remove() {}, toggle() {} };
  }
  get firstElementChild() { return this.children[0]; }
  get textContent() { return this.children.map(item => item.textContent ?? item).join(''); }
  set textContent(text) { this.replaceChildren(text); }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  querySelector(tag) { return this.children.find(child => child.tag === tag) ?? new Element(tag); }
  closest() { return this; }
  setAttribute(key, value) { this[key] = value; }
  removeAttribute(key) { delete this[key]; }
  addEventListener() {}
  scrollIntoView() {}
  focus() {}
}

// Exercise the actual meeting, submission, navigation and event handlers with
// deterministic synthetic answers. Never open audio, files, or model services.
async function fixture(offlinePractice = true) {
  const nodes = new Map(), events = new Map(), calls = [];
  for (const match of html.matchAll(/<([a-z][\w-]*)\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const node = new Element(match[1]);
    node.checked = /\bchecked\b/.test(match[0]);
    node.hidden = /\bhidden\b/.test(match[0]);
    nodes.set(match[2], node);
  }
  const dom = id => nodes.get(id);
  const api = {
    on: (channel, handler) => events.set(channel, handler),
    invoke: async (channel, request) => {
      calls.push({ channel, request: structuredClone(request) });
      if (channel === 'settings:get') return { offlinePractice, asrModels: [] };
      if (channel === 'answer:start') return { routing: { topicQuestion: request.question } };
      throw new Error('unexpected IPC ' + channel);
    }
  };
  const ctx = vm.createContext({
    ...require('./capture-session.js'), ...require('./questions.js'),
    ResizeObserver: class { observe() {} },
    document: { body: new Element('body'), getElementById: dom, createElement: tag => new Element(tag),
      querySelector: () => new Element(), querySelectorAll: () => [], addEventListener() {} },
    window: { assistant: api, addEventListener() {} }, crypto: { randomUUID }, performance: { now: () => 0 },
    setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {}
  });
  const run = code => vm.runInContext(code, ctx);
  run(ui);
  await run("profileId=$('profile').value='person-a';loadSettings()");
  const enter = async () => {
    dom('enter-meeting').onclick();
    await dom('audio-start').onclick();
  };
  const ask = async text => {
    dom('question').value = text;
    await dom('ask').onclick();
    return calls.at(-1).request;
  };
  const emit = (request, status, data) => events.get('answer:event')({ ...request, status, ...data });
  return { dom, calls, run, enter, ask, emit };
}

test('默认直接显示回答，离线文字练习需主动开启，取消手动输入时关闭自评', async () => {
  const { dom, enter, ask, emit } = await fixture();
  assert.equal(dom('coach-option').hidden, false);
  assert.equal(dom('session-coach').checked, false);
  dom('session-coach').checked = true;
  dom('session-manual').checked = false;
  dom('session-manual').onchange();
  assert.equal(dom('session-coach').checked, false);
  assert.equal(dom('session-coach').disabled, true);
  dom('session-manual').checked = true;
  dom('session-manual').onchange();
  await enter();
  const req = await ask('合成问题');
  emit(req, 'append', { text: '直接显示' });
  assert.equal(dom('answer').textContent, '直接显示');
  assert.equal(dom('coach-panel').hidden, true);
  assert.equal(dom('transcript-panel').hidden, false);
  assert.equal((await fixture(false)).dom('coach-option').hidden, true);
});

test('先答后看隐藏流式内容、最终回答与引用，揭示与更正自评不发请求，追问不携带评分', async () => {
  const { dom, calls, enter, ask, emit } = await fixture();
  dom('session-coach').checked = true;
  await enter();
  const first = await ask('合成第一题');
  const citations = [{ title: '样例', sourceRevision: 1, text: '合成依据' }];
  emit(first, 'start', { project: '合成项目', citations });
  emit(first, 'append', { text: '中间内容' });
  dom('coach-reveal').onclick();
  assert.equal(dom('answer').textContent, '');
  assert.equal(dom('coach-reveal').disabled, true);
  emit(first, 'replace', { text: '最终内容', route: '虚构路径', citations });
  emit(first, 'done', { elapsedMs: 20 });
  assert.equal(dom('answer-question').textContent, first.question);
  assert.equal(dom('coach-reveal').disabled, false);
  assert.equal(dom('answer-details').hidden, true);
  for (const id of ['answer', 'answer-project', 'citations', 'timing']) assert.equal(dom(id).textContent, '');
  dom('coach-assisted').onclick();
  assert.match(dom('coach-summary').textContent, /已自评 0 次/);
  dom('coach-reveal').onclick();
  assert.equal(dom('answer').textContent, '最终内容');
  assert.match(dom('citations').textContent, /合成依据/);
  assert.equal(dom('answer-details').open, true);
  assert.equal(dom('coach-next').hidden, true);
  dom('coach-independent').onclick();
  assert.match(dom('coach-next').textContent, /什么时候不适用/);
  dom('coach-assisted').onclick();
  assert.match(dom('coach-next').textContent, /合上参考稿/);
  assert.match(dom('coach-summary').textContent, /已自评 1 次\n独立说出\s+0\n提示后补齐\s+1/);
  assert.deepEqual(calls.map(item => item.channel), ['settings:get', 'answer:start']);
  const second = await ask('合成追问');
  assert.doesNotMatch(JSON.stringify(second), /coach|assisted|mark/);
  assert.equal(dom('citations').textContent, '');
  assert.equal(dom('coach-score').hidden, true);
  assert.equal(dom('coach-next').textContent, '');
  dom('answer-prev').onclick();
  assert.match(dom('coach-next').textContent, /合上参考稿/);
  emit(second, 'append', { text: '另一道题' });
  emit(second, 'done', { elapsedMs: 30 });
  assert.equal(dom('answer').textContent, '最终内容');
  assert.equal(dom('coach-assisted')['aria-pressed'], 'true');
  dom('answer-next').onclick();
  assert.equal(dom('answer').textContent, '');
  dom('coach-reveal').onclick();
  dom('coach-repeat').onclick();
  assert.match(dom('coach-next').textContent, /结论、理由、怎么验证/);
  assert.match(dom('coach-summary').textContent, /已自评 2 次[\s\S]+仍需练习\s+1/);
});

test('澄清、取消、重答隔离，返回准备页清空自评与开关，迟到回包不进入下一场', async () => {
  const { dom, calls, enter, ask, emit, run } = await fixture();
  dom('session-coach').checked = true;
  await enter();
  const pending = await ask('合成项目');
  emit(pending, 'clarify', { choices: ['虚构甲', '虚构乙'] });
  assert.equal(dom('coach-prompt').hidden, true);
  await dom('project-choices').firstElementChild.onclick();
  const confirmed = calls.at(-1).request;
  emit(confirmed, 'append', { text: '未完成的片段' });
  emit(confirmed, 'cancelled');
  assert.doesNotMatch(dom('answer').textContent, /未完成的片段/);
  assert.equal(dom('coach-score').hidden, true);
  await dom('answer-retry-current').onclick();
  const retried = calls.at(-1).request;
  emit(retried, 'append', { text: '已完成' });
  emit(retried, 'done', { elapsedMs: 30 });
  assert.equal(dom('answer').textContent, '');
  dom('coach-reveal').onclick();
  dom('coach-independent').onclick();
  run("setPhase('ended')");
  assert.match(dom('coach-summary').textContent, /已自评 1 次/);
  dom('leave-meeting').onclick();
  assert.equal(dom('coach-summary').textContent, '');
  assert.equal(dom('session-coach').checked, false);
  run("profileId=$('profile').value='person-b'");
  dom('session-coach').checked = true;
  await enter();
  emit(retried, 'append', { text: '上一场迟到内容' });
  assert.doesNotMatch(dom('answer').textContent, /迟到内容/);
  assert.match(dom('coach-summary').textContent, /已自评 0 次/);
  assert.equal(dom('coach-score').hidden, true);
});
