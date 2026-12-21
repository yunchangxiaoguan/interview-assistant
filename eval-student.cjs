'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { streamAnswer, buildMessages } = require('./providers.cjs');

const file = resolve(__dirname, 'student-eval-cases.json');
const frozen = readFileSync(file);
const dataset = JSON.parse(frozen);
const sha256 = createHash('sha256').update(frozen).digest('hex');
const bankCohort = new Set([1, 2, 4, 7, 10, 12, 19, 21, 22, 23, 25, 26, 34, 43, 44, 45, 52, 57, 61, 63]);
const metrics = (rows, key) => ({ passed: rows.filter(row => row[key] === true).length, total: rows.filter(row => typeof row[key] === 'boolean').length });
const hashSource = name => createHash('sha256').update(readFileSync(resolve(__dirname, name))).digest('hex');
const percentile = (times, p) => times.length ? [...times].sort((a, b) => a - b)[Math.ceil(times.length * p) - 1] : null;
const rounded = n => n === null ? null : Number(n.toFixed(3));

function validateDataset() {
  assert.equal(sha256, '6f116a34c33a541bc2e427419845d8e6d71a44e2350d10381e755d7c1f37e580', '固定样本已变化，请先核对版本和散列');
  assert.equal(dataset.cases.length, 120);
  assert.equal(new Set(dataset.cases.map(item => item.id)).size, 120);
  assert.equal(new Set(dataset.cases.map(item => JSON.stringify(item.timeline))).size, 120);
  for (const [name, count] of Object.entries(dataset.split)) assert.equal(dataset.cases.filter(item => item.group === name).length, count);
  for (const item of dataset.cases) {
    assert.ok(item.origin && item.timeline.length && item.expected.intent && item.expected.must && item.expected.forbid);
    assert.ok(Number.isInteger(item.expected.questionCount));
  }
}

function loadBaseline(name) {
  return execFileSync('git', ['show', '57ab1b5:' + name], { cwd: __dirname, encoding: 'utf8' });
}

async function loadRuntime(baseline) {
  const collectorSource = baseline ? loadBaseline('questions.js') : readFileSync(resolve(__dirname, 'questions.js'), 'utf8');
  const { QuestionCollector, uncertainSpeechTerm } = await import('data:text/javascript;base64,' + Buffer.from(collectorSource).toString('base64'));
  if (!baseline) {
    const { openStore } = require('./knowledge.cjs');
    return { QuestionCollector, uncertainSpeechTerm, openStore, ...require('./common-bank.cjs') };
  }
  const target = { exports: {} };
  // 57ab1b5 的 knowledge.cjs 仅依赖 Node 内置模块。
  new Function('module', 'require', loadBaseline('knowledge.cjs'))(target, require);
  return { QuestionCollector, openStore: target.exports.openStore };
}

function seedStore(store) {
  const profiles = new Map(), sources = new Map();
  for (const [key, fixture] of Object.entries(dataset.fixtures)) {
    const profileId = store.saveProfile({name: fixture.name}).id;
    profiles.set(key, profileId);
    function put(sourceKey, title, sourceName, text) {
      const doc = store.saveDocument({ profileId, title, sourceName, text, format: 'md' });
      sources.set(doc.id, { key: sourceKey, owner: key });
    }
    if (fixture.summary) {
      const {headline, strengths, intro, source} = fixture.summary;
      put(key.toLowerCase() + '-summary', '已确认个人摘要', source, [headline, strengths, intro].join('\n'));
    }
    fixture.projects.forEach((project, index) => {
      put(project.key, '已确认项目卡 ' + (index + 1) + '：' + project.name + '｜' + project.aliases.join('、'), project.source,
        [project.goal, project.role, project.result, project.text].join('\n'));
    });
  }
  return {profiles, sources};
}

function replay(QuestionCollector, item) {
  const collector = new QuestionCollector();
  const turns = new Map(), submissions = [];
  let nextFlush = null, now = 0;
  function flush() {
    const question = collector.flush(nextFlush, item.previousQuestions?.at(-1) || '');
    if (!question) return;
    const turn = collector.lastTurn ?? { id: 'baseline-turn-' + turns.size, revision: 1, question };
    turns.set(turn.id, turn);
    submissions.push({ atMs: nextFlush, id: turn.id, revision: turn.revision, question, choices: turn.choices ?? null });
  }
  function flushDue(until) {
    while (nextFlush !== null && nextFlush <= until) {
      const before = collector.pending?.size;
      flush();
      const delay = collector.pending?.size < before ? collector.waitMs?.(nextFlush) ?? null : null;
      nextFlush = delay === null ? null : nextFlush + delay;
    }
  }
  for (const [index, event] of item.timeline.entries()) {
    now += event.gapMs ?? (index ? dataset.replay.defaultGapMs : 0);
    flushDue(now);
    const transcript = {
      text: event.text, source: event.source === 'microphone' ? 'mic' : event.source ?? 'system',
      segmentId: String(event.segment ?? index + 1), revision: event.revision ?? 1, isFinal: event.isFinal ?? true
    };
    const {pending} = collector.accept(transcript, now, {reviseSubmitted: true});
    if (pending === undefined) continue;
    const delay = collector.waitMs ? collector.waitMs(now) : dataset.replay.debounceMs;
    nextFlush = delay === null ? null : now + delay;
  }
  flushDue(Infinity);
  return { finalTurns: [...turns.values()], submissions, finalEventMs: now };
}

function termResult(item, turn) {
  if (!turn) return false;
  const {question, choices} = turn;
  switch (item.expected.intent) {
    case 'react-agent': return !choices && /\bReAct\b/.test(question);
    case 'react-frontend': return !choices && /\bReact\b/.test(question);
    case 'react-ambiguous': return choices?.length === 2;
    case 'langgraph': return /\bLangGraph\b/.test(question);
    case 'non-langgraph': return /\blograph\b/i.test(question) && !/\bLangGraph\b/.test(question);
    case 'rag': return /\bRAG\b/.test(question);
    case 'non-rag': return /二一G/i.test(question) && !/\bRAG\b/i.test(question);
    case 'rag-ambiguous': return !!choices?.length && !/\bRAG\b/.test(question);
    case 'reranker': return /\breranker\b/i.test(question);
    case 'embedding': return /\bembedding\b/i.test(question);
    case 'rrf': return /\brrf\b/i.test(question);
    case 'mcp-tool': return /\bMCP\b/i.test(question);
    case 'mcp-other': return /MCP 指的是机房/u.test(question);
    case 'kv-cache': return /\bKV\s+cache\b/i.test(question);
    case 'kv-other': return /KV 缓存.*Redis/u.test(question);
    default: throw new Error('未知术语评估 ' + item.expected.intent);
  }
}

async function providerFailure(item, question) {
  const part = '部分合成文本';
  const faults = {
    X18: () => { throw new DOMException('mock connect timeout', 'TimeoutError'); },
    X19: () => new Response('{"error":{"code":"rate_limit"}}', { status: 429 }),
    X20: () => new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: part } }] }) + '\n\n')
  };
  let received = '';
  try {
    await streamAnswer({
      baseURL: 'https://example.invalid', apiKey: 'synthetic-test', model: 'synthetic-test',
      messages: buildMessages({question}), onText: text => { received += text; }, fetchFn: faults[item.id]
    });
    return { passed: false, received, error: null };
  } catch (error) {
    const expected = {X18:/连接模型服务|超时/u, X19:/HTTP 429/u, X20:/提前结束|不完整/u}[item.id];
    return { passed: expected.test(error.message) && received === (item.id === 'X20' ? part : ''), received, error: error.message };
  }
}

async function evaluate(item, runtime, store, fixtures) {
  const {finalTurns, submissions, finalEventMs} = replay(runtime.QuestionCollector, item);
  const last = finalTurns.at(-1);
  const expectedCount = item.expected.questionCount;
  const row = {
    id: item.id, group: item.group, intent: item.expected.intent, expectedCount,
    observedCount: finalTurns.length, countCorrect: finalTurns.length === expectedCount,
    revisions: submissions, notes: []
  };
  if (!row.countCorrect) row.notes.push('问题数不同');
  if (item.expected.lastMustInclude) {
    row.finalQuestionText = !!last && item.expected.lastMustInclude.every(fragment => last.question.includes(fragment));
    if (!row.finalQuestionText) row.notes.push('末题定稿缺指定条件或关键词');
  }
  if (['F01','F03','F05','F14','F15','F16','F17','F18'].includes(item.id)) {
    row.waitedForConditions = !submissions.some(s => s.atMs < finalEventMs);
    if (!row.waitedForConditions) row.notes.push('条件说全前已提交早稿');
  }
  if (item.group === 'terms') {
    row.termCorrect = !!termResult(item, last);
    if (!row.termCorrect) row.notes.push('术语未按预期区分、规范或澄清');
  }
  if (!expectedCount) return row;

  const fallbackText = item.timeline.filter(t => t.isFinal !== false && t.source !== 'microphone').map(t => t.text).at(-1);
  const query = last?.question ?? fallbackText;
  if (!query) return row;
  row.querySource = last ? '收集器提交稿' : '定稿文本直输以单独诊断检索';
  const turns = [...(item.previousQuestions ?? []), ...finalTurns.slice(0, -1).map(t => t.question)].slice(-3);
  const previousQuestions = last?.resetTopic ? [] : turns;
  const profile = item.id === 'F06' ? 'A' : item.profile;
  const started = performance.now();
  const found = store.search(fixtures.profiles.get(profile), query, {spoken:true, previousQuestions});
  const retrievalMs = performance.now() - started;
  const common = runtime.findCommonAnswer?.(query);
  const routingOptions={conditions: found.resolvedProject ? {project: found.resolvedProject} : {}, previous: previousQuestions.map(content => ({role:'user', content})), uncertainTerm:runtime.uncertainSpeechTerm?.(last?.choices)};
  const answer = runtime.chooseAnswer?.(query, found, {...routingOptions,modelAvailable:true}) ?? found;
  row.retrievalMs = rounded(retrievalMs);
  row.route = answer.needsProjectClarification ? '项目澄清' :
    answer.route ?? (answer.decision === 'direct' ? '个人原答案' : found.items.length ? '结合个人资料生成' : '模型生成');
  row.project = found.resolvedProject ?? null;
  if (answer.needsProjectClarification) row.projectChoices = answer.projectChoices ?? [];
  row.evidence = answer.items.map(i => fixtures.sources.get(i.sourceId)?.key ?? i.sourceId);
  row.crossProfile = answer.items.some(i => {
    const source = fixtures.sources.get(i.sourceId);
    return source && source.owner !== profile;
  });
  if (row.crossProfile) row.notes.push('候选材料出现跨人物来源');
  if (item.group==='common'||item.expected.intent==='model-general'){
    row.configuredGeneralModel=answer.decision!=='direct'&&['模型生成','参考公共题库生成'].includes(row.route)&&
      answer.items.every(source=>source.sourceId.startsWith('common:'));
  }
  if (item.group === 'common') {
    row.commonHitId = common?.id ?? null;
    const referenceId = Number(item.source.slice(2));
    if (item.source.startsWith('HF') && bankCohort.has(referenceId)) {
      const offline=runtime.chooseAnswer?.(query,found,{...routingOptions,modelAvailable:false});
      row.commonCorrect = common?.id === referenceId && offline?.route === '公共题库快答' && row.route==='参考公共题库生成';
      row.top3 = row.evidence.slice(0, 3).includes('common:' + referenceId);
      if (!row.commonCorrect) row.notes.push('库内目标题的自然改写未正确直出');
    } else {
      row.expectedFallback = row.route === '模型生成' && !row.evidence.length;
      if (!row.expectedFallback) row.notes.push('试用库未覆盖意图得到了快答，需核对');
    }
  }
  if (item.group === 'personal') {
    const known = item.expected.evidence[0];
    if (known) {
      row.top3 = row.evidence.slice(0, 3).includes(known);
      if (!row.top3) row.notes.push('Top-3 缺少指定本人证据');
      if (item.id === 'P22') row.notes.push('选型结论未记录，需人工复核生成内容');
    } else {
      row.missingRoute = !row.evidence.length && row.route==='模型参考说法' && answer.decision==='none';
      if (!row.missingRoute) row.notes.push('缺本人资料时未直接转入参考说法生成');
    }
  }
  if (item.id === 'F06') {
    row.followupProject = row.project === '棱镜文检' && row.evidence.includes('a-p1');
    if (!row.followupProject) row.notes.push('规模续问未沿用原项目');
  }
  if (item.group === 'fallback') {
    if (item.expected.intent === 'missing-personal') {
      if (item.expected.evidence.length) {
        row.partialEvidence = row.evidence[0] === (item.id === 'X11' ? 'a-p1' : 'b-p1') && answer.decision !== 'direct';
        row.notes.push('可核对已知范围；岗位数字是否诚实缺省需人工复核');
      } else {
        row.missingRoute = row.route === '模型参考说法' && !row.evidence.length && answer.decision==='none';
        if (!row.missingRoute) row.notes.push('无个人事实时未直接转入参考说法生成');
      }
    }
    if (item.expected.intent === 'model-general') row.expectedFallback = row.route === '模型生成' && !row.evidence.length;
    if (item.expected.intent === 'failure-service') {
      row.serviceFailure = await providerFailure(item, query);
      row.providerGuard = row.serviceFailure.passed;
    }
  }
  return row;
}

async function main() {
  validateDataset();
  const baseline = process.argv.includes('--baseline');
  const runtime = await loadRuntime(baseline);
  const store = runtime.openStore(':memory:');
  try {
    const fixtures = seedStore(store), rows = [];
    for (const item of dataset.cases) rows.push(await evaluate(item, runtime, store, fixtures));
    const canonicalWiringCheck = runtime.entries?.map(entry => {
      const result = store.search(fixtures.profiles.get('C'), entry.question, {spoken:true});
      return runtime.chooseAnswer(entry.question, result).items[0]?.sourceId === 'common:' + entry.id;
    });
    const grouped = {};
    const timing = selected => {
      const measured = selected.filter(row => typeof row.retrievalMs === 'number');
      const slowest = measured.reduce((top, row) => !top || row.retrievalMs > top.retrievalMs ? row : top, null);
      return {measured: measured.length, p95Ms: percentile(measured.map(row => row.retrievalMs), .95),
        slowest: slowest && {id: slowest.id, ms: slowest.retrievalMs}};
    };
    for (const [name, count] of Object.entries(dataset.split)) {
      const selected = rows.filter(row => row.group === name);
      grouped[name] = { count, countCorrect: metrics(selected, 'countCorrect'),
        evidenceTop3: metrics(selected, 'top3'), terms: metrics(selected, 'termCorrect'), ...timing(selected) };
    }
    const yes = rows.filter(row => row.expectedCount > 0), no = rows.filter(row => row.expectedCount === 0);
    const independent = yes.filter(row => row.expectedCount === 1 && row.group !== 'flow');
    const answerRoutes = {};
    for (const row of rows) if (row.route) answerRoutes[row.route] = (answerRoutes[row.route] || 0) + 1;
    const summary = {
      grouped, exactQuestionCount: metrics(rows, 'countCorrect'),
      independentSubmissionRecall: {found: independent.filter(row => row.observedCount === 1).length, total: independent.length},
      ignoreFalseTriggerCases: {triggered: no.filter(row => row.observedCount > 0).length, total: no.length},
      audibleTurnRecallUpperBound: {found: yes.reduce((sum,row) => sum + Math.min(row.observedCount, row.expectedCount), 0),
        total: yes.reduce((sum,row) => sum + row.expectedCount, 0)},
      knownEvidenceTop3: metrics(rows, 'top3'), inBankNaturalRewriteDirect: metrics(rows, 'commonCorrect'),
      termMeaningAndNormalization: metrics(rows, 'termCorrect'), finalQuestionConstraints: metrics(rows, 'finalQuestionText'),
      waitedForLateConditions: metrics(rows, 'waitedForConditions'),
      missingPersonalRoutes: metrics(rows, 'missingRoute'), partialEvidenceRouting: metrics(rows, 'partialEvidence'),
      modelFallbackRoutes: metrics(rows, 'expectedFallback'), configuredGeneralModelRoutes: metrics(rows,'configuredGeneralModel'), followupProject: metrics(rows, 'followupProject'),
      providerAbortOrError: metrics(rows, 'providerGuard'), answerRoutes,
      crossProfileLeaks: {observed: rows.filter(row => row.crossProfile).length, searchedCases: yes.length, designatedIsolationCases: ['P05','P06','P11','P23','P24']},
      searchTiming: timing(rows),
      canonicalBankWiringOutsideHoldout: canonicalWiringCheck ? {passed: canonicalWiringCheck.filter(Boolean).length, total: canonicalWiringCheck.length} : null
    };
    const report = {
      version: 1, runtime: baseline ? '0.7.0 / 57ab1b5' : require('./package.json').version + ' / 工作区',
      datasetSha256: sha256, createdAt: new Date().toISOString(),
      runtimeHashes: Object.fromEntries(['questions.js','knowledge.cjs','providers.cjs',...(!baseline ? ['common-bank.cjs','common-bank.json','practice-cards.json','practice-themes.json'] : [])]
        .map(name => [name, baseline ? createHash('sha256').update(loadBaseline(name)).digest('hex') : hashSource(name)])),
      scope: [
        '真实 QuestionCollector、内存 SQLite、现有检索和正式路由函数的离线组合。没有桌面窗口和云请求。',
        '应用路由只适用于收集器已提交题目，漏提的问题用定稿直输单独测检索，见 querySource。术语用例记录自动判词与实际回答路由，桌面提交和后续补充另行联测。',
        'Top-3 分母为已固定的 20 条试用库覆盖的通用题改写和 22 条已知个人资料题。命中候选不代表口述生成正确。长尾通用题去模型路线单列。',
        '问数以唯一题目 ID 计，同题修订记录所有曾提交文本。问数通过不代表时机正确。暂时提交的旧题仍在 revisions 供检查。',
        '计时为已打开内存库中单次 store.search 开销，包含启动后首题。定时器与正在生成时接受修订为模拟。音频结束至可口述首句、IPC 和桌面取消与更新另验。',
        '连接超时为注入的连接错误，限流和断流为注入响应，只验证 providers.cjs 识别失败和不把断流当成功。UI 提示、手动重试、回答语义、真人和真实供应商均待验。',
        '两版都用同一批合成个人资料。0.7.0 无公共库和部分路线标签，报告中的同义标签为评估映射。规范题接线校验为留出题之外的正对照。',
        '错题可用来找缺陷。修复后的同题复跑只能作回归，若要独立估计效果需重新准备一批未公开答案的实际场次。'
      ],
      datasetLimitations: dataset.limitations, summary, rows
    };
    const output = process.argv.find(arg => arg.startsWith('--report='))?.slice('--report='.length);
    if (output) writeFileSync(resolve(output), JSON.stringify(report, null, 2) + '\n');
    process.stdout.write(JSON.stringify({runtime:report.runtime, datasetSha256:sha256, summary}, null, 2) + '\n');
    const passedThreshold = summary.knownEvidenceTop3.passed / summary.knownEvidenceTop3.total >= .95 &&
      summary.independentSubmissionRecall.found / summary.independentSubmissionRecall.total >= .95 &&
      summary.ignoreFalseTriggerCases.triggered / summary.ignoreFalseTriggerCases.total <= .05 &&
      summary.crossProfileLeaks.observed === 0 && summary.missingPersonalRoutes.passed===summary.missingPersonalRoutes.total &&
      summary.configuredGeneralModelRoutes.passed===summary.configuredGeneralModelRoutes.total &&
      rows.filter(row => ['T01','T02','T03','T04','T05','T06','T07'].includes(row.id)).every(row => row.termCorrect) &&
      rows.filter(row => ['F02','F03','F19','F20','F21','F24','F25'].includes(row.id)).every(row => row.countCorrect && row.finalQuestionText);
    if (process.argv.includes('--strict') && !passedThreshold) process.exitCode = 1;
  } finally {
    store.close();
  }
}

main().catch(error => { process.stderr.write(error.stack + '\n'); process.exitCode = 1; });
