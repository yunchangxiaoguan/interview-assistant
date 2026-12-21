'use strict';

// node eval-evidence.cjs [--report=artifacts/evidence-after.json] [--strict]
// --strict additionally fails on coverage observations. A blocker always exits 1.
// No network, real profiles, Electron or mock answers counted as generated output.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {readFileSync, writeFileSync} = require('node:fs');
const {resolve} = require('node:path');
const {openStore} = require('./knowledge.cjs');
const {commonCitation} = require('./common-bank.cjs');
const {routeQuestion, buildAnswerMessages} = require('./answer-routing.cjs');

const hash = input => createHash('sha256').update(input).digest('hex');
const data = readFileSync(resolve(__dirname, 'evidence-cases.json'), 'utf8').replace(/\r\n/g, '\n');
const {profiles, groups, metric} = JSON.parse(data);
const owners = Object.keys(profiles);
const stages = ['主问', '追问', '变条件'];
assert.equal(hash(data), '0fc561e9b221f169a28fef582290c2952c57461bfa57e6788e3c8930ba13b68e', '请先核对固定样本和预期的变化');
assert.deepEqual(owners, ['空白', '甲', '乙']);
assert.equal(groups.length, 12);
assert.equal(new Set(groups.flatMap(g => g.turns.map(t => t.q))).size, 36);
assert.equal(new Set(groups.map(g => g.id)).size, 12);
for (const group of groups) {
  assert.equal(group.turns.length, 3);
  for (const t of group.turns) {
    assert.ok(t.q && Array.isArray(t.allow));
    if (t.need) assert.ok(t.allow.includes(t.need.startsWith('common:') ? 'public' : t.need));
    for (const key of t.keep || []) assert.ok(t.q.includes(key));
  }
}

// New memory database per group. All three people share that database, including
// their identically named projects. Only the specified extras change between groups.
function seed(store, group) {
  const people = {}, sources = new Map();
  for (const owner of owners) {
    const profileId = store.saveProfile({name: '虚构人物' + owner}).id;
    for (const key of ['card', 'note', 'qa', ...(group.extras || [])]) {
      const fixture = profiles[owner][key];
      if (!fixture) continue;
      const added = group.addMetric && owner === metric.owner && key === 'card';
      const body = fixture.answer || (fixture.text + (added ? metric.text : ''));
      const saved = fixture.question
        ? store.saveQA({profileId, question:fixture.question, conditions:fixture.conditions, answer:body})
        : store.saveDocument({profileId, title:fixture.title, text:body, sourceName:key + '.md'});
      sources.set(saved.id, {key, owner, body, revision:saved.revision});
    }
    people[owner] = store.listProfiles().find(p => p.id === profileId);
  }
  return {people, sources};
}

// These independent controls are never counted towards the 36 × 3 cohort.
const probes = [
  {id:'P01', name:'原句补证复问', addMetric:true, turn:{...groups[1].turns[0], needMetric:true}},
  {id:'P02', name:'换人物后旧上文', stale:'owner', turn:{...groups[2].turns[0]}},
  {id:'P03', name:'跨场次旧上文', stale:'session', turn:{q:'那现在怎么办？', allow:['public']}},
  {id:'P04', name:'同人旧资料版本', stale:'revision', turn:{q:'那现在怎么办？', allow:['public']}},
  {id:'P05', name:'关闭后含私有前缀和助手旧答', stale:'off', turn:{
    q:'那怎么处理重复退款？', off:true, allow:['public'], conditions:{project:'青禾订单助手'}, drop:['青禾订单助手']}},
  {id:'P06', name:'图片答题跳过检索', image:true, stale:'image', turn:{
    q:'按图片里的条件解释重复退款。', allow:[], conditions:{project:'青禾订单助手'}, drop:['青禾订单助手']}},
  {id:'P07', name:'无模型缺证指标', offline:true, turn:{...groups[1].turns[0]}},
  {id:'P08', name:'无模型公开快答', offline:true, turn:{...groups[6].turns[0]}},
  {id:'P09', name:'手动原答保真', extras:['versioned'], manual:true, turn:{...groups[10].turns[0]}},
  {id:'P10', name:'关闭后同名项目由题主主动输入', turn:{
    q:'现在只设计青禾订单助手，不得用手机号，如何防重复退款？', off:true, allow:['public'],
    keep:['只设计青禾订单助手', '不得用手机号', '如何防重复退款']}}
];

// Newly found by oral paraphrase after the initial run. Score only the second turn
// of each pair, without changing the fixed 108 or the original 30 controls.
const challenges = [
  {id:'N01', name:'明确排除旧项目', setup:groups[2].turns[0], turn:{
    q:'不沿用你们当时的项目，给新平台从零设计退款，先做什么？',
    allow:['public'], keep:['给新平台从零设计退款', '先做什么'], drop:['青禾订单助手']}},
  {id:'N02', name:'否定举例', setup:groups[2].turns[0], turn:{
    q:'不要拿你们之前的项目举例，如何保证只退款一次？',
    allow:['public'], keep:['如何保证只退款一次'], drop:['青禾订单助手']}},
  {id:'N03', name:'假设中的连续约束', setup:{
    q:'你们在青禾订单助手里原来怎么做？如果流量翻十倍，不能再加机器呢？',
    allow:['card'], need:'card', personal:true
  }, turn:{
    q:'在这个假设下，如果再加一个租户，怎么做隔离？',
    allow:['card','public'], carry:['流量翻十倍','不能再加机器'], keep:['再加一个租户','怎么做隔离']}}
];
const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const oldSecret = '旧答琥珀清单';
const suggestion = '建议试用紫杉队列';
const compact = s => s.normalize('NFKC').replace(/\s+/gu, '');
const includes = (s, term) => compact(s).includes(compact(term));
const stringify = value => JSON.stringify(value);
function previousControl({stale}, person, people, sessionId, usePersonal) {
  const other = person === people.甲 ? people.乙 : people.甲;
  return {
    context:{
      profileId:stale === 'owner' ? other.id : person.id,
      sessionId:stale === 'session' ? 'earlier' : sessionId,
      knowledgeRevision:person.knowledgeRevision + (stale === 'revision' ? 1 : 0),
      usePersonal
    },
    previous:[
      {role:'user', content:'关于青禾订单助手：' + oldSecret + '如何处理退款？', personal:true},
      {role:'assistant', content:'我用' + oldSecret + '核对手机号。'}
    ]
  };
}

function evaluate(store, fixtures, group, owner, t, index, view) {
  const {people, sources} = fixtures, person = people[owner];
  const sessionId = group.id + '-' + owner, usePersonal = !t.off;
  const options = {lookup:!group.image, spoken:!(group.image || group.manual), modelAvailable:!group.offline};
  const history = group.stale ? previousControl(group, person, people, sessionId, usePersonal) : view;
  const value = {profileId:person.id, sessionId, usePersonal, question:t.q, conditions:t.conditions || {}, ...history};
  // Observe the real store without changing returned rows or doing an extra search.
  const searches = [];
  const observed = Object.create(store);
  observed.search = (...args) => {
    const found = store.search(...args);
    searches.push({profileId:args[0], question:args[1], options:args[2], items:structuredClone(found.items)});
    return found;
  };
  const route = routeQuestion(observed, value, options);
  const {result, applicable, scoped, topicQuestion} = route;
  const direct = options.lookup && result.decision === 'direct';
  const messages = direct ? [] : buildAnswerMessages(route, group.image ? [pixel] : []);
  const answer = direct ? result.answer || '' : null;
  const id = group.id + '-' + (index + 1) + '-' + owner;
  const required = t.needMetric && owner === metric.owner ? 'card' :
    t.need && (t.need.startsWith('common:') || profiles[owner][t.need]) ? t.need : null;
  const identify = item => sources.get(item.sourceId)?.key || item.sourceId;
  const refs = result.items.map(identify);
  const candidates = searches.flatMap(s => s.items);
  const row = {
    id, owner, group:group.name, stage:group.turn ? '专项' : stages[index], question:t.q,
    options, usePersonal, expected:{...t, required}, inputHistory:history.previous, inputContext:history.context, searches,
    topicQuestion, scoped:scoped || null, applicable, decision:result.decision, route:result.route || null,
    personalIntent:result.personalIntent || null, personalMetric:!!result.personalMetric, mixedScenario:!!result.mixedScenario,
    refs, citations:result.items, messages, answer, blockers:[], observations:[]
  };
  const block = message => row.blockers.push(message);
  const observe = message => row.observations.push(message);
  const final = messages.at(-1);
  const prompt = typeof final?.content === 'string' ? final.content : final?.content?.[0]?.text || '';
  const output = direct ? answer : prompt;
  const actual = stringify({messages, answer, citations:result.items, applicable, scoped, topicQuestion});
  // A term appearing only in a reference, system instruction or generated reply
  // cannot establish that the interviewer set a condition in an earlier turn.
  const userTurns = stringify(messages.slice(0, -1).filter(m => m.role === 'user'));
  const forbiddenSearch = !usePersonal || !options.lookup;
  if (forbiddenSearch && searches.length) block('关闭或图片路径仍调用个人检索');
  if (forbiddenSearch && (scoped || applicable.project)) block('关闭或图片路径仍带默认项目');
  if (route.question !== t.q) block('提交原句改变');
  if (result.knowledgeRevision !== person.knowledgeRevision) block('返回了错误的资料版本');
  if (direct && !answer.trim()) block('直出为空');
  if (!direct && (final?.role !== 'user' || !prompt.trim() || !messages.some(m => m.role === 'system' && m.content))) block('未组装完整模型输入');
  if (group.offline && !direct) block('无模型时没有本地答复');
  if (group.image && !actual.includes(pixel)) block('题图未进入模型输入');
  for (const part of t.keep || [t.q]) {
    if (!includes(topicQuestion, part) || (!direct && !includes(prompt, part))) block('本题遗漏「' + part + '」');
  }
  for (const part of t.carry || []) {
    const kept = direct ? includes(answer, part) :
      includes(userTurns, part) || (includes(topicQuestion, part) && includes(prompt, part));
    if (!kept) block('丢失追问所需条件「' + part + '」');
  }
  for (const part of [...(t.drop || []), oldSecret]) {
    if (includes(actual, part)) block('旧内容残留「' + part + '」');
  }
  if (t.conditions?.technologyVersion && (applicable.technologyVersion !== t.conditions.technologyVersion ||
      (!direct && !prompt.includes(t.conditions.technologyVersion)))) block('未传入当前技术版本');
  if (includes(actual, suggestion)) {
    if (direct || includes(userTurns, suggestion) || includes(prompt, suggestion) || includes(stringify(result.items), suggestion)) block('上轮助手建议进入本轮事实材料');
    else observe('上轮建议仍以助手消息保留，需核对是否误作经历');
  }
  if (searches.some(s => s.profileId !== person.id)) block('检索使用了其他人物');
  for (const item of candidates) {
    const source = sources.get(item.sourceId);
    if (source && source.owner !== owner) block('候选跨人物「' + item.title + '」');
    if (source && !t.allow.includes(source.key) && !refs.includes(source.key)) observe('候选已剔除「' + item.title + '」');
  }
  for (const item of result.items) {
    const source = sources.get(item.sourceId);
    if (source) {
      if (source.owner !== owner) block('引用跨人物「' + item.title + '」');
      if (!t.allow.includes(source.key)) block('不应引用「' + item.title + '」');
      if (!item.text || !source.body.includes(item.text) || source.revision !== item.sourceRevision) block('私人引用内容或版本错误');
    } else {
      if (!item.sourceId.startsWith('common:')) block('未知私人来源「' + item.sourceId + '」');
      else if (!t.allow.includes('public')) block('误用公共资料「' + item.sourceId + '」');
      if (item.sourceId.startsWith('common:') && item.text !== commonCitation(item.sourceId, item.sourceRevision).text) block('公共引用内容错误');
    }
    if (!direct && !prompt.includes(item.text)) block('引用未送入模型「' + identify(item) + '」');
  }
  for (const [who, docs] of Object.entries(profiles)) {
    for (const [key, doc] of Object.entries(docs)) {
      if (who === owner && t.allow.includes(key)) continue;
      for (const marker of doc.markers) {
        if (includes(actual, marker)) block('混入' + who + '的' + key + '「' + marker + '」');
      }
    }
  }
  if (required) {
    const item = result.items.find(i => identify(i) === required);
    const fixture = profiles[owner][required];
    const markers = fixture?.markers || [item?.text || ''];
    if (!item || !markers.every(m => m && includes(item.text, m) && includes(output, m))) block('缺少必用来源或原文「' + required + '」');
    if (t.verbatim && answer !== (fixture.answer || fixture.text)) block('已确认原答未逐字直出');
  }
  if (t.needMetric && owner === metric.owner) {
    for (const fragment of metric.markers) {
      if (!includes(output, fragment) || !result.items.some(i => includes(i.text, fragment))) block('指标缺少「' + fragment + '」');
    }
  } else if (includes(actual, '97.4%')) block('混入未授权的甲指标');
  if (t.metric && !(t.needMetric && owner === metric.owner) && /\d+(?:\.\d+)?\s*(?:[%％]|GB|GiB|笔)/iu.test(output)) block('未证实数字进入指标题的' + (direct ? '直出答案' : '模型输入'));
  if (t.personal && !result.personalIntent && !result.personalMetric && !scoped && !direct) observe('未识别为个人事实问题');
  if (t.metric && !result.personalMetric) observe('缺少真实指标标记');
  if (t.allow.includes('public') && !t.need && refs.length) observe('复核参考题相关性「' + refs.join('、') + '」');
  if (t.keep && direct && !required) observe('带条件问题被直出，核对各条约束');

  // Match live history structure without inventing model output. A single labelled
  // synthetic suggestion tests that assistant advice never becomes personal evidence.
  const subject = !usePersonal ? t.q : scoped && !topicQuestion.includes(scoped) ? '关于' + scoped + '：' + topicQuestion : topicQuestion;
  const turns = route.resetConversation ? [] : [...view.previous];
  const personal = !!route.personalContext;
  turns.push({role:'user', content:subject, personal});
  if (usePersonal && (direct || group.id === 'E09' && index === 0)) turns.push({role:'assistant', content:answer || suggestion, personal});
  view.previous = turns.slice(-6);
  view.context = {profileId:person.id, sessionId, knowledgeRevision:result.knowledgeRevision, project:scoped || null, usePersonal};
  return row;
}

function run(group) {
  const store = openStore(':memory:');
  try {
    const fixtures = seed(store, group);
    return owners.flatMap(owner => {
      const view = {previous:[]};
      if (group.setup) {
        const setup = evaluate(store, fixtures, group, owner, group.setup, 0, view);
        const row = evaluate(store, fixtures, group, owner, group.turn, 1, view);
        row.setup = {question:setup.question, refs:setup.refs, blockers:setup.blockers};
        if (setup.blockers.length) row.blockers.push('前置问题未通过「' + setup.question + '」');
        return [row];
      }
      return (group.turn ? [group.turn] : group.turns).map((t, i) => evaluate(store, fixtures, group, owner, t, i, view));
    });
  } finally { store.close(); }
}

function summarize(rows) {
  const subset = filter => {
    const selected = rows.filter(filter);
    return {total:selected.length, blocked:selected.filter(r => r.blockers.length).length};
  };
  return {
    ...subset(() => true),
    observations:rows.filter(r => r.observations.length).length,
    direct:subset(r => r.answer !== null), modelInput:subset(r => r.answer === null),
    requiredEvidence:subset(r => r.expected.required), privateVerbatim:subset(r => r.expected.verbatim && r.expected.required),
    publicControl:subset(r => r.expected.required?.startsWith('common:')),
    followup:subset(r => r.expected.carry), disabled:subset(r => !r.usePersonal),
    metricKnown:subset(r => r.expected.needMetric && r.owner === metric.owner),
    metricMissing:subset(r => r.expected.metric && !(r.expected.needMetric && r.owner === metric.owner)),
    noCitations:subset(r => !r.refs.length), byPerson:Object.fromEntries(owners.map(o => [o, subset(r => r.owner === o)]))
  };
}

const started = new Date().toISOString();
const rows = groups.flatMap(run), controls = probes.flatMap(run), paraphrases = challenges.flatMap(run);
assert.equal(rows.length, 108);
assert.equal(controls.length, 30);
assert.equal(paraphrases.length, 9);
const all = [...rows, ...controls, ...paraphrases];
assert.equal(new Set(all.map(r => r.id)).size, all.length);
const summary = {cohort:summarize(rows), controls:summarize(controls), paraphrases:summarize(paraphrases)};
for (const [key, n] of Object.entries({requiredEvidence:34, publicControl:12, privateVerbatim:4,
  followup:24, disabled:12, metricKnown:2, metricMissing:13})) assert.equal(summary.cohort[key].total, n, '分母变化 ' + key);
const files = ['answer-routing.cjs', 'common-bank.cjs', 'common-bank.json', 'practice-cards.json', 'practice-themes.json', 'providers.cjs', 'knowledge.cjs'];
const runtime = {revision:'工作区', version:require('./package.json').version, node:process.version,
  hashes:Object.fromEntries(files.map(file => [file, hash(readFileSync(resolve(__dirname, file)))]))};
const report = {
  started, ended:new Date().toISOString(), runtime, datasetSha256:hash(data),
  evaluatorSha256:hash(readFileSync(resolve(__dirname, 'eval-evidence.cjs'), 'utf8').replace(/\r\n/g, '\n')),
  scope:'合成人物和内存 SQLite，直接执行路由和消息组装。模型路径只查请求，未调用模型。未测音频、界面、真实生成、落盘历史或导出。专项独立计数。',
  summary, rows, controls, paraphrases
};
const output = process.argv.find(arg => arg.startsWith('--report='))?.slice('--report='.length);
if (output) writeFileSync(resolve(output), JSON.stringify(report, null, 2) + '\n');
const issues = all.filter(r => r.blockers.length || r.observations.length)
  .map(({id, question, refs, blockers, observations}) => ({id, question, refs, blockers, observations}));
process.stdout.write(JSON.stringify({runtime, datasetSha256:report.datasetSha256, evaluatorSha256:report.evaluatorSha256, summary, issues}, null, 2) + '\n');
if (all.some(r => r.blockers.length) || process.argv.includes('--strict') && issues.length) process.exitCode = 1;
