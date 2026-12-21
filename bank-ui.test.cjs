'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const { openStore } = require('./knowledge.cjs');
const { routeQuestion, studyCatalog } = require('./answer-routing.cjs');
const { catalog, themes } = require('./common-bank.cjs');
const question = catalog.find(e => e.id === 22);
const card = catalog.find(e => e.kind === 'knowledge' && e.followups?.length === 2);
const practice = catalog.filter(e => e.source.startsWith('通用模拟练习'));
const html = readFileSync(require.resolve('./index.html'), 'utf8');
const renderer = readFileSync(require.resolve('./ui.js'), 'utf8')
  .replace(/^import .*;\r?\n/gm, '').replace(/^init\(\)\.catch.*$/m, '');

// Lightweight desktop-free controls. The handlers, SQLite writes and local answers are real.
class Element {
  constructor(tag) {
    this.tag = tag; this.children = []; this.dataset = {}; this.value = ''; this.checked = false;
    this.classList = { add() {}, toggle() {}, remove() {}, contains() { return false; } };
  }
  get firstElementChild() { return this.children[0]; }
  get selectedOptions() { return this.children.filter(el => el.value === this.value); }
  get textContent() { return this.children.map(el => el.textContent ?? el).join(''); }
  set textContent(value) { this.children = value ? [value] : []; }
  append(...nodes) {
    for (const node of nodes) if (node instanceof Element) node.parent = this;
    this.children.push(...nodes);
  }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  replaceWith(node) { this.parent.children[this.parent.children.indexOf(this)] = node; }
  find(tag) {
    return this.children.filter(n => n instanceof Element)
      .flatMap(n => [...(n.tag === tag ? [n] : []), ...n.find(tag)]);
  }
  querySelectorAll() { return []; }
  setAttribute(name, value) { this[name] = value; }
  addEventListener() {}
  scrollIntoView() {}
  focus() {}
}

async function setup(t) {
  const store = openStore(':memory:');
  t.after(() => store.close());
  const a = store.saveProfile({ name: '练习甲' }).id, b = store.saveProfile({ name: '练习乙' }).id;
  const nodes = new Map(), requests = [], deferred = new Map();
  for (const match of html.matchAll(/<(\w+)\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const node = new Element(match[1]);
    node.checked = /\bchecked\b/.test(match[0]); node.hidden = /\bhidden\b/.test(match[0]);
    nodes.set(match[2], node);
  }
  const $ = id => nodes.get(id);
  for (const name of ['qa', 'doc', 'trial']) {
    $(name + '-form').reset = () => {
      for (const [id, node] of nodes) if (id.startsWith(name + '-') && ['input', 'textarea'].includes(node.tag) && id !== 'qa-paste') {
        node.value = ''; node.checked = false;
      }
    };
  }
  const methods = {
    'profiles:list': 'listProfiles', 'qa:list': 'listQA', 'documents:list': 'listDocuments',
    'qa:save': 'saveReviewedQA', 'documents:save': 'saveDocument', 'knowledge:enable': 'setKnowledgeEnabled',
    'common:disabled': 'listDisabledCommon', 'common:enable': 'setCommonEnabled'
  };
  const api = { on() {}, async invoke(channel, input) {
    const data = structuredClone(input);
    requests.push({ channel, data });
    if (deferred.has(channel)) {
      const promise = deferred.get(channel);
      deferred.delete(channel);
      return promise;
    }
    if (methods[channel]) return store[methods[channel]](data);
    if (channel === 'common:list') return studyCatalog;
    if (channel === 'common:themes') return [...themes, {name:'备用空主题', prompt:'根据本人经历补充', ids:[]}];
    if (channel === 'common:paths') return require('./practice-paths.json');
    if (channel === 'answer:cancel' || channel === 'asr:stop') return;
    if (channel === 'answer:trial') {
      const { result, applicable, topicQuestion, resetConversation } = routeQuestion(store, data, {trial:true});
      return { ...result, conditions: applicable, topicQuestion, resetConversation };
    }
    throw Error(channel);
  }};
  const context = vm.createContext({
    ...require('./capture-session.js'), ...require('./questions.js'), ...require('./preparation.js'),
    document: { getElementById: $, createElement: tag => new Element(tag), body: new Element('body'),
      addEventListener() {}, querySelectorAll: () => [] },
    ResizeObserver: class { observe() {} },
    Option: class extends Element { constructor(label, value) { super('option'); this.textContent = label; this.value = value; } },
    window: { assistant: api, addEventListener() {} }, confirm: () => true, performance,
    clearTimeout, clearInterval, setTimeout, setInterval
  });
  vm.runInContext(renderer, context, { filename: 'ui.js' });
  await vm.runInContext('refreshProfiles()', context);
  await $('refresh-knowledge').onclick();
  const open = async (startWithMain = false) => {
    $('common-bank').open = true; await $('common-bank').ontoggle();
    if(!startWithMain)$('common-all').onclick();
  };
  const filter = (id, value) => { $(id).value = value; return ($(id).oninput || $(id).onchange)(); };
  const submit = kind => $(kind + '-form').onsubmit({ preventDefault() {} });
  const click = (node, label, index = 0) => {
    const match = node.find('button').filter(b => b.textContent === label)[index];
    assert.ok(match, label + ' missing, notice = ' + $('notice').textContent);
    return match.onclick();
  };
  return { $, a, b, open, filter, submit, click, store, context, requests, deferred,
    common: $('common-results'), mine: $('knowledge-list') };
}

test('首次打开先练应用开发，四个阶段都能只练核心；筛选不写入启停，找相近题只打开原卡',async t=>{
 const { $, a, b, open, click, filter, common, requests, store } = await setup(t);
 const path=require('./practice-paths.json')[0];
 await open(true);
 assert.equal($('common-path').value,'大模型应用开发');
 assert.equal(common.children.length,20);
 assert.equal($('common-stages').hidden,false);
 const nav=$('common-stage-buttons');
 for(const [i,stage] of path.stages.entries()){
   await click(nav,(i+1)+' '+stage.title);
   assert.equal($('common-prompt').textContent,stage.goal);
   assert.deepEqual(common.children.map(x=>Number(x.dataset.commonId)),[...stage.core,stage.extension]);
 }
 $('common-core').checked=true;$('common-core').onchange();
 assert.equal(common.children.length,4);
 await click(nav,'全程');
 assert.deepEqual(common.children.map(x=>Number(x.dataset.commonId)),path.stages.flatMap(s=>s.core));
 assert.deepEqual(store.listDisabledCommon(a),[]);
 filter('common-filter','#22');assert.equal(common.find('details').length,0);
 $('common-all').onclick();assert.equal(common.firstElementChild.dataset.commonId,'22');
 $('common-main').onclick();assert.equal(common.children.length,20);
 const count=requests.length;
 filter('common-filter','RAG 企业知识库的混合检索都有哪些好处呢');
 assert.equal($('common-similar').hidden,false);
 assert.ok($('common-similar').find('button').some(x=>x.textContent.startsWith('#22　')));
 assert.equal(common.find('details').length,0);
 assert.equal($('common-filter').value,'RAG 企业知识库的混合检索都有哪些好处呢');
 $('common-near').onclick();
 const item=$('common-similar').find('button').find(x=>x.textContent.startsWith('#22　'));
 assert.ok(item);await item.onclick();
 assert.equal(common.firstElementChild.dataset.commonId,'22');
 assert.equal(common.find('details')[0].open,true);
 assert.equal(requests.length,count);
 await click(common,'停用');
 filter('common-filter','RAG 企业知识库的混合检索都有哪些好处呢');
 $('common-near').onclick();
 assert.ok(!$('common-similar').find('button').some(x=>x.textContent.startsWith('#22　')));
 await filter('profile',b);
 assert.equal($('common-path').value,path.name);assert.equal($('common-similar').hidden,true);
 assert.equal($('common-filter').value,'');assert.deepEqual(store.listDisabledCommon(b),[]);
});

test('陌生试问由学生主动查相近题，保留原问和启停边界，不读取私有资料',async t=>{
 const { $, a, b, open, click, filter, store, requests, submit }=await setup(t);
 $('prep-use-personal').checked=false;
 await $('prep-use-personal').onchange();
 await open(true);
 const q='RAG 企业知识库的混合检索好处在哪里，给我对照两种方案看看？';
 await $('open-trial').onclick();
 $('trial-question').value=q;
 const start=requests.length;
 await submit('trial');
 const out=$('trial-result');
 await click(out,'找相近题');
 assert.ok(out.textContent.includes(question.question));
 assert.ok(out.textContent.includes(q));
 assert.deepEqual(requests.slice(start).map(r=>r.channel),['answer:trial','common:disabled']);
 assert.deepEqual(store.listQA(a),[]);
 const stale=out.find('button').find(e=>e.textContent==='收起相近题');
 await filter('profile',b);
 await stale.onclick();
 assert.ok(!out.textContent.includes(q));
 assert.deepEqual(store.listDisabledCommon(b),[]);
});

test('岗位路线按备考顺序排列，隐藏参考回答，保留交叉筛选、个人副本和清单隔离', async t=>{
  const { $, a, b, open, filter, click, store, common, submit } = await setup(t);
  const paths = require('./practice-paths.json');
  await open();
  assert.equal($('common-path').children.length, paths.length+1);
  for (const path of paths) {
    filter('common-path',path.name);
    assert.deepEqual(common.children.map(item=>Number(item.dataset.commonId)),path.ids);
    assert.equal($('common-prompt').textContent,path.prompt);
    assert.ok(common.find('div').filter(x=>x.className==='bank-answer').every(x=>x.hidden));
  }
  filter('common-path','AI 后端');
  filter('common-kind','knowledge');
  const selected=paths.find(p=>p.name==='AI 后端').ids.filter(id=>id>=1000000);
  assert.deepEqual(common.children.map(n=>Number(n.dataset.commonId)),selected);
  const first=common.children[0], main=first.find('div').find(el=>el.className==='bank-answer');
  const current=catalog.find(e=>e.id===selected[0]);
  assert.ok(main.hidden);
  await click(first,'看参考回答');
  assert.equal(main.hidden,false);
  assert.ok(main.textContent.includes(current.answer));
  await click(first,'收起参考回答');
  assert.equal(main.hidden,true);
  await click(first,'追问 1　'+current.followups[0].question);
  await click(first,'改为我的问答',1);
  assert.equal($('qa-answer').value,current.followups[0].answer);
  $('qa-answer').value='我只验证过虚构数据下的重放结果。';
  await submit('qa');
  assert.equal(store.listQA(a)[0].answer,'我只验证过虚构数据下的重放结果。');
  assert.deepEqual(store.listQA(b),[]);
  assert.deepEqual(store.listDisabledCommon(a),[]);
  await $('common-disable').onclick();
  assert.deepEqual(store.listDisabledCommon(a).sort(),[...selected].sort());
  assert.deepEqual(store.listDisabledCommon(b),[]);
  filter('common-status','enabled');
  assert.equal(common.find('details').length,0);
  $('common-reset').onclick();
  assert.equal($('common-path').value,'');
  assert.equal(common.children.length,catalog.length);
  $('common-practice').onclick();filter('common-path',paths[0].name);
  assert.equal($('common-practice')['aria-pressed'],'false');
  assert.equal(common.children.length,paths[0].ids.length);
});

test('search includes answer, source code, number, topic, themes and card follow-ups; only matching rows change', async t => {
  const { $, a, b, open, filter, click, store, common } = await setup(t);
  await open();
  assert.equal(common.find('details').length, catalog.length);
  filter('common-filter', 'T15');
  assert.ok(common.textContent.includes(catalog.find(e => e.source.endsWith(' · T15')).answer));
  filter('common-filter', question.answer.slice(-15));
  assert.ok(common.textContent.includes(question.question));
  filter('common-filter', '#22');
  assert.equal(common.children.length, 1);
  await click(common, '停用');
  assert.deepEqual(store.listDisabledCommon(a), [22]);
  filter('common-status', 'enabled');
  assert.equal(common.find('details').length, 0);
  $('common-practice').onclick();
  assert.equal(common.find('details').length, practice.length);
  await $('common-disable').onclick();
  assert.deepEqual(store.listDisabledCommon(a), [22, ...practice.map(e => e.id)].sort((x, y) => x-y));
  assert.deepEqual(store.listDisabledCommon(b), []);
  await $('common-enable').onclick();
  assert.deepEqual(store.listDisabledCommon(a), [22]);
  $('common-reset').onclick();
  filter('common-kind', 'knowledge'); filter('common-topic', card.topic);
  filter('common-filter', card.followups[1].answer.slice(-18));
  assert.ok(common.textContent.includes(card.tip));
  assert.ok(common.textContent.includes(card.focus));
  $('common-reset').onclick();
  const theme = themes.find(row => row.ids.length > 1), empty = {name:'备用空主题'};
  filter('common-theme', theme.name);
  assert.deepEqual(common.children.map(el => Number(el.dataset.commonId)).sort(), [...theme.ids].sort());
  assert.ok($('common-prompt').textContent.includes(theme.prompt));
  filter('common-theme', empty.name);
  assert.match(common.textContent, /手动填写/u);
  assert.equal($('qa-question').value, '');
  assert.equal($('common-enable').disabled, true);
  assert.equal($('common-disable').disabled, true);
});

test('common answer remains immutable, new copy needs save, edits reuse the same row and opt-out restores original', async t => {
  const { $, a, open, filter, submit, click, store, common, requests } = await setup(t);
  await open(); filter('common-filter', '#22');
  await click(common, '改为我的问答');
  assert.equal($('qa-answer').value, question.answer);
  assert.equal($('qa-aliases').value, '');
  assert.equal($('qa-confirm').checked, false);
  assert.deepEqual(store.listQA(a), []);
  $('qa-answer').value = '先找关键词，再核对语义召回。';
  await submit('qa');
  const [copy] = store.listQA(a);
  assert.equal(copy.answer, '先找关键词，再核对语义召回。');
  await click(common, '编辑我的问答');
  assert.equal($('qa-answer').value, copy.answer);
  $('qa-answer').value = '优先比较关键词召回和向量召回，再用重排核对。';
  await submit('qa');
  assert.deepEqual(store.listQA(a).map(item => item.id), [copy.id]);
  await click(common, '试问');
  assert.match($('trial-result').textContent, /再用重排核对/u);
  $('prep-use-personal').checked = false; await $('prep-use-personal').onchange();
  const before = requests.length;
  await click(common, '试问');
  assert.deepEqual(requests.slice(before).map(row => row.channel), ['answer:trial']);
  assert.ok($('trial-result').textContent.includes(question.answer));
  $('prep-use-personal').checked = true; await $('prep-use-personal').onchange();
  await click(common, '停用我的问答'); await click(common, '试问');
  assert.ok($('trial-result').textContent.includes(question.answer));
  assert.equal(store.listQA(a)[0].enabled, false);
  assert.deepEqual(store.listDisabledCommon(a), []);
  await click(common, '启用我的问答');
  await click(common, '编辑我的问答');
  $('qa-answer').value = '本人负责这套检索系统。';
  await submit('qa');
  await click(common, '试问');
  assert.doesNotMatch($('trial-result').textContent, /本人负责这套检索系统/u);
});

test('a practice card supports independent follow-up, full note, and cancellation without draft loss', async t => {
  const { $, a, open, filter, click, context, store, common, submit } = await setup(t);
  await open(); filter('common-filter', '#' + card.id);
  await click(common, '停用');
  await click(common, '追问 2　' + card.followups[1].question);
  await click(common, '改为我的问答', 2);
  assert.equal($('qa-question').value, card.followups[1].question);
  assert.equal($('qa-answer').value, card.followups[1].answer);
  await click(common, '复制为笔记');
  for (const part of [card, ...card.followups]) assert.ok($('doc-text').value.includes(part.answer));
  assert.deepEqual(store.listDocuments(a), []);
  $('doc-text').value += '\n自己的批注'; context.confirm = () => false;
  await click(common, '复制为笔记');
  assert.match($('doc-text').value, /自己的批注/u);
  await submit('qa');
  assert.match($('doc-text').value, /自己的批注/u);
  await submit('doc');
  assert.equal(store.listDocuments(a)[0].sourceName, card.source);
  assert.deepEqual(store.listDisabledCommon(a), [card.id]);
});

test('personal filters, toggle while editing and save preserve document metadata and enabled state', async t => {
  const { $, a, filter, click, store, mine, submit } = await setup(t);
  const doc = store.saveDocument({ profileId: a, title: '核对表', text: '虚构对照', format: 'md', sourceName: '核验.md' });
  const row = store.saveReviewedQA({ profileId: a, question: '解释原理', answer: '示例内容', aliases: ['如何解释原理'], aliasesConfirmed: true });
  await $('refresh-knowledge').onclick();
  filter('knowledge-kind', 'document'); filter('knowledge-filter', '核验.md');
  assert.equal(mine.children.length, 1);
  await click(mine, '编辑资料');
  $('doc-text').value = '修改后的核对表';
  await click(mine, '停用');
  assert.match($('doc-note').textContent, /仍停用/u);
  await submit('doc');
  assert.deepEqual(store.listDocuments(a).map(d => [d.id, d.enabled, d.text, d.format, d.sourceName, d.revision]),
    [[doc.id, false, '修改后的核对表', 'md', '核验.md', 3]]);
  $('knowledge-reset').onclick(); filter('knowledge-status', 'disabled');
  assert.equal(mine.children.length, 1);
  assert.match(mine.textContent, /已停用/u);
  filter('knowledge-status', 'enabled'); await click(mine, '编辑');
  assert.equal($('qa-confirm').checked, true);
  $('qa-aliases').oninput();
  assert.equal($('qa-confirm').checked, false);
  $('qa-confirm').checked = true; $('qa-answer').value = '我核实后的修改';
  await click(mine, '停用'); await submit('qa');
  assert.deepEqual(store.listQA(a).map(q => [q.id, q.enabled, q.answer]), [[row.id, false, '我核实后的修改']]);
});

test('a late read and retired controls cannot refill either editor or overwrite the new profile', async t => {
  const { $, a, b, open, filter, click, store, common, mine, deferred } = await setup(t);
  const qa = store.saveReviewedQA({ profileId: a, question: question.question, answer: '甲的私人内容' });
  store.saveDocument({ profileId: b, title: '乙的笔记', text: '新人物' });
  await $('refresh-knowledge').onclick(); await open(); filter('common-filter', '#22');
  const oldCard = common.firstElementChild, oldRecord = mine.firstElementChild;
  const pending = Promise.withResolvers();
  deferred.set('qa:list', pending.promise);
  const copy = click(oldCard, '编辑我的问答');
  await filter('profile', b);
  pending.resolve([qa]); await copy;
  await click(oldRecord, '编辑'); await click(oldCard, '停用');
  assert.equal($('qa-answer').value, '');
  assert.equal($('common-filter').value, '');
  assert.doesNotMatch(mine.textContent, /甲的私人内容/u);
  assert.match(mine.textContent, /乙的笔记/u);
  assert.deepEqual(store.listDisabledCommon(b), []);
  assert.deepEqual(store.listQA(b), []);
});

test('public browsing after a profile switch reads opt-outs only; managing personal records stays explicit', async t => {
  const { $, a, b, filter, open, click, store, common, requests, mine } = await setup(t);
  store.saveDocument({ profileId: b, title: '乙的练习记录', text: '待核实' });
  store.setCommonEnabled({ profileId: a, ids: [22], enabled: false });
  $('prep-use-personal').checked = false;
  await $('prep-use-personal').onchange();
  const start = requests.length;
  await open(); filter('common-filter', '#22');
  assert.equal(common.firstElementChild.dataset.enabled, 'false');
  await filter('profile', b); $('common-all').onclick(); filter('common-filter', '#22');
  assert.equal(common.firstElementChild.dataset.enabled, 'true');
  await click(common, '试问');
  assert.ok($('trial-result').textContent.includes(question.answer));
  assert.doesNotMatch(mine.textContent, /乙的练习记录/u);
  assert.ok(!requests.slice(start).some(({channel}) => ['documents:list', 'qa:list'].includes(channel)));
  await $('refresh-knowledge').onclick();
  assert.match(mine.textContent, /乙的练习记录/u);
});

test('a project-specific answer is not overwritten by creating an unscoped copy', async t => {
  const { $, a, open, filter, click, store, common, mine, submit } = await setup(t);
  const scoped = store.saveReviewedQA({ profileId: a, question: question.question, answer: '项目专用回答',
    conditions: { project: '练习项目', technologyVersion: 'v2' } });
  await $('refresh-knowledge').onclick(); await open(); filter('common-filter', '#22');
  await click(common, '查看同题版本');
  assert.match(mine.textContent, /练习项目 · v2/u);
  await click(common, '改为我的问答');
  assert.equal($('qa-project').value, '');
  assert.equal($('qa-version').value, '');
  await submit('qa');
  assert.equal(store.listQA(a).length, 2);
  assert.deepEqual(store.listQA(a).find(item => item.id === scoped.id), scoped);
});

test('试问从每张主线卡传递准确的追问位置，手动换条件不会沿用试问卡',async t=>{
 const { $, a, open, click, filter, common, requests, store, submit }=await setup(t);
 $('prep-use-personal').checked=false;await $('prep-use-personal').onchange();
 await open(true);
 let count=0;
 for(const id of require('./practice-paths.json')[0].ids){
  filter('common-filter','#'+id);
  const c=studyCatalog.find(e=>e.id===id);
  for(const [turn,part] of [c,...c.followups].entries()){
   await click(common,'试问',turn);
   const r=requests.findLast(r=>r.channel==='answer:trial').data;
   assert.deepEqual(r.study,{profileId:a,id,turn,revision:c.studyRevision});
   const out=$('trial-result').textContent;
   assert.ok(out.includes(part.answer)&&out.includes('本卡讲稿'),String(id));
   if(turn>0)assert.ok(out.includes(c.question));
   assert.equal($('trial-alias').hidden,true);
   count++;
  }
 }
 assert.equal(count,60);assert.equal(store.listHistory(a).length,0);
 const changed='这次只允许规则，不允许使用大模型，怎么办？';
 $('trial-question').value=changed;await submit('trial');
 const free=requests.findLast(r=>r.channel==='answer:trial').data;
 assert.equal(free.study,undefined);assert.deepEqual(free.previous,[]);
 assert.ok(!$('trial-result').textContent.includes('本卡讲稿'));
 filter('common-filter','#1000051');await click(common,'停用');
 assert.ok(common.find('button').filter(b=>b.textContent==='试问').every(b=>b.disabled));
});

test('复盘只把当场本人主动勾选的麦克风片段放进问答草稿，不自动保存或带入对方原话',async t=>{
 const {$,a,store,context,click}=await setup(t);
 const row={id:'r',sessionId:'one',question:'你完成了什么？',answer:'助手参考回答。',conditions:{project:'虚构项目'},createdAt:1000};
 context.exampleRow=row;
 $('history-session').value='one';$('history-order').options=[{textContent:''}];
 vm.runInContext("historyData={owner:profileId,rows:[exampleRow]}; historyReview={tracks:[],lines:[{ms:0,source:'system',text:'对方的原话'},{ms:1000,source:'mic',text:'我负责检索。'},{ms:2000,source:'mic',text:'没有负责审批。'}]};paintHistoryContent()",context);
 const boxes=$('history-lines').find('input');assert.equal(boxes.length,2);
 for(const b of boxes)b.checked=true;
 await click($('history-list'),'存为我的问答');
 assert.equal($('qa-answer').value,'我负责检索。\n没有负责审批。');
 assert.equal($('qa-project').value,'虚构项目');
 assert.equal(store.listQA(a).length,0);
 assert.ok(boxes.every(b=>!b.checked));
});

test('自由输入原句提供同题讲稿入口，旧题按钮不能覆盖已改的输入',async t=>{
 const {$,open,submit,click,store,a}=await setup(t);
 $('prep-use-personal').checked=false;await $('prep-use-personal').onchange();
 await open(true);await $('open-trial').onclick();
 const q=studyCatalog.find(c=>c.id===1000043),out=$('trial-result');
 $('trial-question').value=q.question;await submit('trial');
 assert.doesNotMatch(out.textContent,/GraphRAG/);
 assert.ok(!out.textContent.includes(q.answer));
 $('trial-question').value=q.question+'只允许本地执行。';
 await click(out,'查看同题讲稿 #1000043');
 assert.ok($('trial-question').value.includes('只允许本地执行'));
 assert.ok(!out.textContent.includes(q.answer));
 $('trial-question').value=q.question;
 await click(out,'查看同题讲稿 #1000043');
 assert.ok(out.textContent.includes(q.answer));
 assert.equal(store.listHistory(a).length,0);
});
