'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const html = readFileSync(require.resolve('./teacher-editor.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/u)[1];
const schema = 'hm-teacher-bank-v1';
const qa = { kind: 'qa', topic: '虚构练习', question: '队列为什么按顺序取出？', answer: '先入队的元素先被取出。', aliases: [] };

class Element {
  constructor(tag) {
    this.tag = tag;
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.hidden = false;
    this.children = [];
    this.events = new Map();
    this.classList = { toggle() {} };
  }
  get firstElementChild() { return this.children[0]; }
  get lastElementChild() { return this.children.at(-1); }
  set textContent(text) { this.text = text; this.children = []; }
  get textContent() { return (this.text || '') + this.children.map(child => child.textContent).join(''); }
  set innerHTML(_) { assert.fail('Imported content must be rendered as text'); }
  setAttribute() {}
  focus() {}
  append(...children) {
    for (const child of children) {
      child.parent = this;
      this.children.push(child);
    }
  }
  replaceChildren(...children) { this.children = []; this.append(...children); }
  remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  addEventListener(event, handler) { this.events.set(event, handler); }
  dispatch(event) { return this.events.get(event)?.({ preventDefault() {} }); }
  click() { if (!this.disabled) return this.dispatch('click'); }
}

function fixture() {
  const nodes = new Map();
  for (const [, tag, id, attributes] of html.matchAll(/<([\w-]+)\b[^>]*\bid="([^"]+)"([^>]*)>/gu)) {
    const control = new Element(tag);
    control.hidden = /\bhidden\b/u.test(attributes);
    control.disabled = /\bdisabled\b/u.test(attributes);
    nodes.set(id, control);
  }
  const node = id => nodes.get(id);
  node('entry-kind').value = node('paste-kind').value = 'qa';
  const downloads = [], urls = new Map(), questions = [];
  const body = new Element('body');
  const window = new Element('window');
  window.confirm = message => {
    questions.push(message);
    return window.confirmChoice;
  };
  const context = vm.createContext({
    document: {
      getElementById: node,
      createElement: tag => {
        const element = new Element(tag);
        if (tag === 'a') element.click = () => downloads.push({ name: element.download, blob: urls.get(element.href) });
        return element;
      },
      body
    },
    window,
    Blob,
    URL: {
      createObjectURL: blob => { urls.set('blob:test', blob); return 'blob:test'; },
      revokeObjectURL: url => urls.delete(url)
    },
    setTimeout: callback => callback()
  });
  vm.runInContext(script, context, { filename: 'teacher-editor.html' });
  const run = source => vm.runInContext(source, context);
  const entries = () => JSON.parse(run('JSON.stringify(entries)'));
  const fill = entry => {
    for (const key of ['kind', 'topic', 'question', 'answer']) node(`entry-${key}`).value = entry[key];
    for (const alias of entry.aliases) {
      node('add-alias').click();
      node('entry-aliases').lastElementChild.firstElementChild.value = alias;
    }
    node('entry-form').dispatch('input');
  };
  const review = () => {
    for (const id of ['public-reviewed', 'aliases-reviewed']) {
      node(id).checked = true;
      node(id).dispatch('change');
    }
  };
  const open = async (text, choose, size = Buffer.byteLength(text)) => {
    window.confirmChoice = choose;
    const file = node('draft-file');
    file.files = [{ text: async () => text, size }];
    file.value = 'selected';
    await file.dispatch('change');
    assert.equal(file.value, '');
  };
  const entryActions = index => node('entry-list').children[index].firstElementChild.lastElementChild.children;
  return { node, run, entries, fill, review, open, entryActions, downloads, questions, window };
}

test('the single offline page uses an exact schema, Unicode lengths and all entry limits', () => {
  const { run } = fixture();
  const parse = value => JSON.parse(run(`JSON.stringify(parseIncrement(${JSON.stringify('\uFEFF' + JSON.stringify(value))}))`));
  const pack = entries => ({ schema, entries });
  const atLimit = { ...qa, topic: '甲'.repeat(80), question: '🧪'.repeat(500), answer: '答'.repeat(8000), aliases: Array(10).fill('别'.repeat(500)) };
  assert.deepEqual(parse(pack([atLimit])), [atLimit]);
  assert.equal(parse(pack(Array(500).fill(qa))).length, 500);
  assert.throws(() => parse(pack([])), /教师增量 JSON/u);
  assert.throws(() => parse(pack(Array(501).fill(qa))), /最多 500/u);
  assert.throws(() => parse({ ...pack([qa]), owner: 'fixture' }), /教师增量 JSON/u);
  assert.throws(() => parse(pack([{ ...qa, source: 'fixture' }])), /字段/u);
  assert.throws(() => parse(pack([{ ...qa, kind: 'private' }])), /类型/u);
  assert.throws(() => parse(pack([{ ...qa, topic: '甲'.repeat(81) }])), /80 字/u);
  assert.throws(() => parse(pack([{ ...qa, question: '🧪'.repeat(501) }])), /500 字/u);
  assert.throws(() => parse(pack([{ ...qa, answer: '答'.repeat(8001) }])), /8000 字/u);
  assert.throws(() => parse(pack([{ ...qa, aliases: Array(11).fill('别') }])), /最多 10/u);
  assert.throws(() => parse(pack([{ ...qa, aliases: ['别'.repeat(501)] }])), /500 字/u);
  assert.throws(() => parse(pack([{ ...qa, aliases: [' '] }])), /1 至 500/u);
  assert.throws(() => parse(pack([{ ...qa, answer: ' \t' }])), /答案/u);
  assert.throws(() => parse(pack([{ ...qa, answer: '正文\x00' }])), /控制字符/u);
  assert.match(html, /default-src 'none'/u);
  assert.doesNotMatch(script, /\b(fetch|XMLHttpRequest|localStorage|sessionStorage|indexedDB)\b/u);
});

test('Excel previews two columns, respects quoted tabs and line breaks, and never adds an invalid selection', () => {
  const { node, entries, fill } = fixture();
  node('paste-topic').value = '示例';
  node('paste-kind').value = 'knowledge';
  node('paste-header').checked = true;
  node('paste-text').value = '标题\t正文\r\n卡片一\t"第一行\r\n第二行\t包含""引号"""\r\n卡片二\t正文二\r\n';
  node('paste-form').dispatch('submit');
  assert.equal(node('paste-count').textContent, '预览 2 条');
  assert.equal(node('paste-list').children.length, 2);
  assert.deepEqual(entries(), []);
  node('paste-topic').value = '新主题';
  node('paste-form').dispatch('input');
  assert.equal(node('paste-review').hidden, true);
  node('add-pasted').click();
  assert.deepEqual(entries(), []);
  node('paste-form').dispatch('submit');
  node('add-pasted').click();
  assert.deepEqual(entries(), [
    { kind: 'knowledge', topic: '新主题', question: '卡片一', answer: '第一行\n第二行\t包含"引号"', aliases: [] },
    { kind: 'knowledge', topic: '新主题', question: '卡片二', answer: '正文二', aliases: [] }
  ]);

  node('paste-header').checked = false;
  node('paste-text').value = '题\t"第一行\n第二行"\n第三行\t答\t多一列';
  node('paste-form').dispatch('submit');
  assert.match(node('paste-feedback').textContent, /第 3 行超过两列/u);
  node('add-pasted').click();
  assert.equal(entries().length, 2);
  node('paste-text').value = '题\t"未闭合';
  node('paste-form').dispatch('submit');
  assert.match(node('paste-feedback').textContent, /未闭合/u);

  node('paste-text').value = Array.from({ length: 498 }, (_, index) => `问题${index}\t答案`).join('\n');
  node('paste-form').dispatch('submit');
  assert.equal(node('paste-count').textContent, '预览 498 条');
  fill(qa);
  node('entry-form').dispatch('submit');
  node('add-pasted').click();
  assert.match(node('paste-feedback').textContent, /最多 500/u);
  assert.equal(entries().length, 3);
});

test('single entries preview as text, preserve edited work, and gate reviewed downloads', async () => {
  const { node, entries, fill, review, entryActions, downloads, window, questions } = fixture();
  const content = {
    kind: 'knowledge', topic: '示例\n列表', question: '<b>代码标记</b>',
    answer: '<img src=x onerror=alert(1)>', aliases: ['多行\n别名']
  };
  fill(content);
  assert.equal(node('question-label').textContent, '标题');
  node('entry-form').dispatch('submit');
  assert.equal(node('entry-count').textContent, '1 / 500 条');
  assert.match(node('entry-list').textContent, /<img src=x onerror=alert\(1\)>/u);
  assert.deepEqual(entries(), [content]);
  node('export').click();
  assert.equal(downloads.length, 0);
  node('save-draft').click();
  assert.match(downloads[0].name, /^hm-teacher-draft-\d{4}-\d{2}-\d{2}\.json$/u);

  review();
  const [edit, remove] = entryActions(0);
  edit.click();
  node('entry-answer').value = '更新后的正文';
  edit.click();
  assert.equal(node('entry-answer').value, '更新后的正文');
  assert.equal(questions.length, 0);
  node('export').click();
  assert.match(node('export-feedback').textContent, /请先保存/u);
  assert.equal(downloads.length, 1);
  window.confirmChoice = false;
  remove.click();
  assert.equal(entries().length, 1);
  node('entry-form').dispatch('submit');
  assert.equal(node('export').disabled, true);
  assert.equal(node('public-reviewed').checked, false);
  let warned = false;
  window.events.get('beforeunload')({ preventDefault: () => { warned = true; } });
  assert.equal(warned, true);
  review();
  node('export').click();
  assert.match(downloads[1].name, /^hm-teacher-increment-\d{4}-\d{2}-\d{2}\.json$/u);
  const exported = JSON.parse(await downloads[1].blob.text());
  assert.deepEqual(exported, { schema, entries: [{ ...content, answer: '更新后的正文' }] });
  window.confirmChoice = true;
  entryActions(0)[1].click();
  assert.deepEqual(entries(), []);
  assert.equal(node('export').disabled, true);
});

test('opening a draft only replaces existing work after complete validation and confirmation', async () => {
  const { node, entries, fill, review, open, downloads, questions } = fixture();
  fill(qa);
  node('entry-form').dispatch('submit');
  node('save-draft').click();
  const draft = await downloads[0].blob.text();
  review();
  node('entry-question').value = '本次尚未保存的问题';
  await open(JSON.stringify({ schema, entries: [qa, { ...qa, answer: '' }] }), true);
  assert.deepEqual(entries(), [qa]);
  assert.equal(node('entry-question').value, '本次尚未保存的问题');
  assert.match(node('draft-feedback').textContent, /第 2 条/u);
  assert.equal(questions.length, 0);
  await open(draft, true, 33 * 1024 * 1024);
  assert.match(node('draft-feedback').textContent, /32 MB/u);
  await open(draft, false);
  assert.equal(node('entry-question').value, '本次尚未保存的问题');
  await open(draft, true);
  assert.deepEqual(entries(), [qa]);
  assert.match(node('draft-feedback').textContent, /已打开 1 条/u);
  assert.equal(node('entry-question').value, '');
  assert.equal(node('public-reviewed').checked, false);
  assert.equal(node('export').disabled, true);
});

test('wordings duplicated in the draft block reviewed export until corrected', () => {
  const { node, fill, review, entryActions, window } = fixture();
  fill(qa);
  node('entry-form').dispatch('submit');
  fill({ ...qa, question: '队列为什么按顺序取出!', answer: '另一种答案' });
  node('entry-form').dispatch('submit');
  assert.match(node('collisions').textContent, /第 1、2 条/u);
  review();
  assert.equal(node('export').disabled, true);
  window.confirmChoice = true;
  entryActions(0)[1].click();
  assert.equal(node('collisions').textContent, '');
  review();
  assert.equal(node('export').disabled, false);
  fill({ ...qa, kind: 'knowledge' });
  node('entry-form').dispatch('submit');
  assert.equal(node('collisions').textContent, '');
});

test('教师编辑器确认导出的两类内容能被维护工具整批接收，并从新题库加载', async t=>{
  const {node,fill,review,downloads}=fixture();
  const q={...qa,question:'虚构演练里按队列顺序取出是什么意思？'};
  const card={...qa,kind:'knowledge',question:'虚构练习的队列顺序'};
  for(const entry of [q,card]){fill(entry);node('entry-form').dispatch('submit');}
  review();node('export').click();
  const data=JSON.parse(await downloads[0].blob.text());
  const fs=require('node:fs'), path=require('node:path');
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'hm-batch-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  for(const name of ['common-bank.cjs','common-bank.json','practice-cards.json','practice-themes.json'])
    fs.copyFileSync(path.join(__dirname,name),path.join(root,name));
  const changes=require('./teacher-bank.cjs').integrate(data,{root,apply:true});
  const fresh=require(path.join(root,'common-bank.cjs'));
  assert.equal(fresh.findCommonAnswer(q.question).answer,q.answer);
  assert.equal(fresh.findCommonAnswer(q.question).id,changes.qa[0].id);
  assert.equal(fresh.findCommonAnswer(card.question),null);
  assert.equal(fresh.catalog.find(r=>r.id===changes.knowledge[0].id).answer,card.answer);
  assert.equal(require('./common-bank.cjs').findCommonAnswer(q.question),null);
});
