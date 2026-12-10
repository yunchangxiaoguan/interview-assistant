'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {entries, chooseAnswer, commonCitation, findCommonAnswer} = require('./common-bank.cjs');
const {openStore} = require('./knowledge.cjs');
const empty = {decision:'none',items:[],knowledgeRevision:0};
const originalIds = [1,2,4,7,9,10,12,14,18,19,21,22,23,25,26,27,33,34,39,43,44,45,51,52,53,55,57,61,63,70];
const classMcpQuestion = 'MCP 是什么？如果要给大模型接一个订单查询接口，具体怎么接？';

test('revision 1 keeps the original question, topic, answer and citation for each historical ID', () => {
  const original = originalIds.map(id => {
    const entry = entries.find(e => e.id === id);
    assert.ok(entry, '缺少原题 common:' + id);
    assert.deepEqual(commonCitation('common:' + id, 1), {
      sourceId: 'common:' + id, sourceRevision: 1, location: {field:'answer'},
      title: '公共题库 · 110 题高频重点版第 ' + id + ' 题', text: entry.answer
    });
    return [id, entry.topic, entry.question, entry.answer];
  });
  // Fingerprint the shipped revision-1 content independently of order and later additions.
  assert.equal(createHash('sha256').update(JSON.stringify(original)).digest('hex'),
    'c99fbdb54f5908680f63cd6f2c234f8ebf462b4a739dab110f5179538f82a7c1');
});

test('every public question and equivalent alias resolves to its original source',()=>{
  for (const e of entries) {
    const seen = new Set();
    for (const q of [e.question, ...e.aliases]) {
      assert.ok(q.trim(), e.question);
      const key = q.normalize('NFKC').toLowerCase().replace(/[\s,、?!。]+/gu, '');
      assert.ok(!seen.has(key), '重复问法：' + q);
      seen.add(key);
      assert.equal(findCommonAnswer(q), e, q);
    }
  }
  assert.equal(findCommonAnswer('请问，为什么需要混合检索？').id,22);
  for(const q of ['为什么不需要混合检索','为什么需要混合检索，怎么量化收益','我们项目为什么需要混合检索','Redis 7 的过期策略是什么'])assert.equal(findCommonAnswer(q),null);
});

test('public prompts take the offline direct route after a real profile lookup', t => {
  const store = openStore(':memory:');
  t.after(() => store.close());
  const profileId = store.saveProfile({name:'空白人物'}).id;
  for (const e of entries) {
    assert.ok(Number.isSafeInteger(e.id) && (originalIds.includes(e.id) || e.id >= 111), '题号 ' + e.id);
    assert.ok(e.source.trim() && e.answer.trim(), e.question);
    const citation = commonCitation('common:' + e.id, 1);
    assert.equal(citation.title, '公共题库 · ' + e.source);
    for (const q of [e.question, ...e.aliases]) {
      const result = chooseAnswer(q, store.search(profileId, q, {spoken:true}));
      assert.equal(result.route, '公共题库快答', q);
      assert.equal(result.decision, 'direct', q);
      assert.equal(result.answer, e.answer, q);
      assert.deepEqual(result.items, [citation], q);
    }
  }
});

test('ambiguous speech answers a bare term offline and preserves constraints on longer questions', t => {
  const store = openStore(':memory:');
  t.after(() => store.close());
  const owner = store.saveProfile({name:'术语练习'}).id;
  const ask = (text, options) => chooseAnswer(text, store.search(owner, text, {spoken:true}), {uncertainTerm:'react', ...options});
  const raw = '你讲一下 react。';
  store.saveQA({profileId:owner, question:raw, answer:'只讲前端的同形题。'});
  const local = ask(raw);
  assert.equal(local.route, '术语简答');
  assert.match(local.answer, /智能体.+ReAct.+前端.+React/);
  assert.deepEqual(local.items, []);
  assert.match(ask('介绍一下二一G。',{uncertainTerm:'rag'}).answer, /如果.+RAG/);
  assert.match(ask('What is reedies?',{uncertainTerm:'redis'}).answer, /如果.+Redis/);
  for (const answer of [
    ask('讲讲 react，再比较一下两种更新机制。'),
    ask(raw, {previous:[{role:'user',content:'接下来请用英语回答。'}]}),
    ask(raw, {conditions:{technologyVersion:'19'}})
  ]) assert.notEqual(answer.decision, 'direct');
  assert.equal(ask(raw, {uncertainTerm:false}).answer, '只讲前端的同形题。');
});

test('the class MCP question shares its public citation while personal overrides stay with their owner', t => {
  const store = openStore(':memory:');
  t.after(() => store.close());
  const a = store.saveProfile({name:'甲'}).id, b = store.saveProfile({name:'乙'}).id;
  const route = profile => chooseAnswer(classMcpQuestion, store.search(profile, classMcpQuestion));
  const shared = findCommonAnswer(classMcpQuestion);
  assert.ok(shared, classMcpQuestion);
  assert.equal(shared.id, 112);
  assert.equal(shared.question, classMcpQuestion);
  assert.equal(shared.source, '全班统一技术题 · 第 2 题');
  const citation = commonCitation('common:' + shared.id, 1);
  const personal = store.saveQA({profileId:a, question:classMcpQuestion, answer:'甲已确认的练习原答。'});
  assert.equal(route(a).answer, personal.answer);
  assert.equal(route(a).route, '个人原答案');
  assert.deepEqual(route(a).items.map(c => c.sourceId), [personal.id]);
  assert.equal(route(b).route, '公共题库快答');
  assert.deepEqual(route(b).items, [citation]);
  const other = store.saveQA({profileId:b, question:classMcpQuestion, answer:'乙自己准备的原答。'});
  assert.equal(route(b).answer, other.answer);
  assert.deepEqual(route(b).items.map(c => c.sourceId), [other.id]);
  assert.equal(route(a).answer, personal.answer);
});

test('imported sources keep their stable IDs and worked examples require their stated conditions', () => {
  for (let n = 1; n <= 8; n++) {
    assert.equal(commonCitation('common:' + (110 + n), 1).title, '公共题库 · 全班统一技术题 · 第 ' + n + ' 题');
  }
  const merged = new Set(['A3.1','A3.3','B3','C1.3','C2.2','F2.1']);
  const labels = [];
  for (const paper of 'ABCDEF') {
    for (let n = 1; n <= 4; n++) {
      for (const suffix of ['', '.1', '.2', '.3']) {
        const label = paper + n + suffix;
        if (!merged.has(label)) labels.push(label);
      }
    }
  }
  for (const [index, label] of labels.entries()) {
    const entry = entries.find(e => e.id === 119 + index);
    assert.equal(entry?.source, '通用模拟题 · ' + label);
    assert.equal(entry.match, 'exact', label);
    const changed = entry.question + '如果改动一个前提，又该如何判断？';
    const result = chooseAnswer(changed, empty);
    assert.notEqual(result.route, '公共题库快答', label);
    assert.ok(!result.items.some(c => c.sourceId === 'common:' + entry.id), label);
  }
  const rankedList = entries.find(e => e.source === '通用模拟题 · E3');
  const differentList = rankedList.question.replace('[4, 4, 1, 3]', '[44, 1, 3]');
  assert.notEqual(differentList, rankedList.question);
  assert.equal(findCommonAnswer(differentList), null);
});

test('project implementation, responsibilities and measured capacity require the current profile', t => {
  const store = openStore(':memory:');
  t.after(() => store.close());
  const profile = store.saveProfile({name:'未提供项目资料'}).id;
  for (const q of ['你们项目怎么接 MCP', '你负责哪部分', '项目实际显存并发多少',
    '项目实际显存用量和并发数是多少', '项目上线后实际能支撑多少并发？', '你们当时实际用了多少显存？',
    '你们的 MCP 服务是怎么接的？', '你们当时用的是哪款模型，为什么？', '你们线上 RAG 用的真实召回率是多少？',
    '简历上那套系统的显存开销是多少？', '你部署过的模型实际并发是多少？',
    '你平时用 AI 写了多少代码？', 'AI 写代码的比例多少？', '你平时使用 AI 写代码的比例是多少？']) {
    const result = chooseAnswer(q, store.search(profile, q));
    assert.equal(result.route, '模型参考说法', q);
    assert.deepEqual(result.items, [], q);
  }
  for (const [q, id] of [['如果要给大模型接一个订单查询接口，你会怎么搭？',112], ['部署模型时如何估算显存？',118]]) {
    const result = chooseAnswer(q, store.search(profile, q));
    assert.equal(result.personalIntent, undefined, q);
    assert.ok(result.items.some(item => item.sourceId === 'common:' + id), q);
  }
  const owner = store.saveProfile({name:'有项目资料'}).id;
  const doc = store.saveDocument({profileId:owner, title:'已确认项目卡：1：订单助手', text:'我维护订单助手的订单查询服务。'});
  const q = '你们的 MCP 服务是怎么接的？';
  const withProject = chooseAnswer(q, store.search(owner, q));
  assert.equal(withProject.route, '结合个人资料生成');
  assert.deepEqual(withProject.items.map(item => item.sourceId), [doc.id]);
  assert.equal(chooseAnswer(q, store.search(profile, q)).route, '模型参考说法');
});
test('imported technical presets accept equivalent spelling and keep personal follow-ups separate', () => {
  const harness = entries.find(e => e.source.endsWith(' · T15'));
  assert.match(harness.question, /Harness/);
  assert.equal(findCommonAnswer('请问，' + harness.question.toLowerCase()), harness);
  for (const question of [
    '你们项目里是怎么用 Agent Harness 的？',
    '为什么你们没有用 BM25？',
    '你平时使用 AI 写代码的比例是多少？'
  ]) assert.equal(findCommonAnswer(question), null, question);
  const quantitative = entries.find(e => e.source.endsWith(' · T34 追问'));
  assert.match(quantitative.question, /7B/i);
  assert.equal(findCommonAnswer(quantitative.question.replace(/7B/i, '70B')), null);
});
test('direct answers preserve personal sources and restrictions',()=>{
  const q='为什么需要混合检索';
  assert.equal(chooseAnswer(q,empty).route,'公共题库快答');
  for(const opts of [{conditions:{technologyVersion:'v1'}},{previous:[{role:'user',content:'接下来只能用 BM25。'}]}])assert.notEqual(chooseAnswer(q,empty,opts).route,'公共题库快答');
  assert.equal(chooseAnswer(q,{...empty,decision:'direct',answer:'我的原答',items:[{}]}).answer,'我的原答');
  assert.equal(chooseAnswer(q,{...empty,personalIntent:'project'}).route,'模型参考说法');
});
test('public citations are rebuilt locally; unknown IDs and versions are rejected',()=>{
  const store=openStore(':memory:');
  try{
    const profileId=store.saveProfile({name:'练习'}).id, citation=commonCitation('common:25',1);
    const save=c=>store.saveHistory({profileId,question:'为什么重排',answer:'参考',citations:[c]});
    save({...citation,text:'伪造内容'});
    assert.equal(store.listHistory(profileId)[0].citations[0].text,citation.text);
    assert.throws(()=>save({...citation,sourceRevision:2}));
    assert.throws(()=>save({...citation,sourceId:'common:999'}));
  }finally{store.close();}
});
test('a safe paraphrase can use a local answer; a different condition can only retrieve related passages',()=>{
  assert.equal(findCommonAnswer('请问，召回之后为何还要进行一次重新排序呢？').id,25);
  assert.equal(findCommonAnswer('召回以后，为什么还要做重排，如果只有一篇文档呢？'),null);
  const used=chooseAnswer('扫描的 PDF 页面抽不出文字，如何判断该不该文字识别？',empty);
  assert.equal(used.decision,'retrieve');
  assert.ok(used.items.some(c=>c.sourceId==='common:4'));
  assert.equal(chooseAnswer('青少年睡眠一般需要多少小时？',empty).route,'模型生成');
});

test('spoken full-intent paraphrases quote the same source and preserve added scope',()=>{
  const questions = [
    ['能不能梳理一下 RAG 离线入库和线上回答的完整链路怎么走？', 1],
    ['用了检索增强生成以后，为何仍然可能会回答错误？', 2],
    ['哪些 PDF 需要做文字识别？', 4],
    ['文档分块时能否只按固定字数分块？', 7],
    ['查到的几份证据都不可信，该知识库怎么继续回应？', 19],
    ['为什么将按意思搜与字面匹配搭配使用？', 22],
    ['检索后多跑一层精排，目的是什么？', 25],
    ['召回找到几篇候选之后，再排一轮有什么作用？', 25],
    ['哪些任务值得使用智能体而不是固定工作流？', 34],
    ['Pydantic 校验通过了，就可以保证业务数据有效吗？', 44],
    ['做 RAG 的评估时，应该如何分开测召回与生成的质量？', 61]
  ];
  for (const [question, sourceId] of questions) {
    const result = chooseAnswer(question, empty);
    assert.equal(result.route, '公共题库快答', question);
    assert.equal(result.items[0].sourceId, 'common:' + sourceId);
  }
  for (const question of [
    '自己的 RAG 项目离线和在线流程怎么走？',
    '用了 RAG 以后一定答不错吗？',
    'PDF 要不要 OCR，用 Python 3.12 写个例子',
    '为什么把按词找和按意思找合在一起，词项权重给多少？',
    '已经拿到候选，要再跑重排。',
    '检索后多跑一层精排的目的是什么，实测收益多少？',
    '在只许用一份证据的情况下，查到的证据都不可信该怎么办？',
    'Pydantic v2 校验通过能保证业务数据有效吗？',
    '多个黄金块里，Hit@3 和 Recall@3 怎么算？'
  ]) assert.equal(findCommonAnswer(question), null, question);
  const question = '检索后多跑一层精排，目的是什么？';
  for (const previous of ['用英文回答。', '控制在 15 个字之内。', '以面试官的身份评价。']) {
    assert.notEqual(chooseAnswer(question, empty, {previous: [{role:'user', content:previous}]}).route, '公共题库快答');
  }
});

test('public retrieval needs the topic of the passage as well as overlapping words',()=>{
  const cases = [
    ['知识库里分块都按 256 字比较好吗，边界怎么定？', 7],
    ['重试支付之前怎么知道订单是不是已经执行？', 57],
    ['两条证据里仅召回一条时，Hit@10 与 Recall@10 分别怎么算？', 63],
    ['知识库答案质量变差，应当怎样分开评估召回质量与生成质量？', 61]
  ];
  for (const [question, sourceId] of cases) {
    const result = chooseAnswer(question, empty);
    assert.equal(result.route, '参考公共题库生成', question);
    assert.ok(result.items.some(item=>item.sourceId==='common:'+sourceId), question);
  }
  for (const question of [
    'Memcached 的过期策略怎样排查？',
    '多租户的 CUDA kernel 怎么统计首 token 的显存？',
    'LangGraph 中途断开，检查点是怎么持久化到数据库的？'
  ]) assert.equal(chooseAnswer(question, empty).route, '模型生成', question);
  // The newly indexed dependency-failure passage distinguishes retryable
  // timeouts and rate limits from permanent argument errors.
  const transient = chooseAnswer('工具超时、限频和参数错误应该分别怎么重试？', empty);
  assert.equal(transient.route,'参考公共题库生成');
  assert.ok(transient.items.some(item=>item.sourceId==='common:291'));
  for (const [question, unrelatedId] of [
    ['MCP 和 TCP 的区别是什么？', 26],
    ['训练一个中文意图分类器，交叉熵怎样计算？', 26],
    ['开会记录里有两件事，分别是谁说的？', 113]
  ]) {
    const result = chooseAnswer(question, empty);
    assert.notEqual(result.route, '公共题库快答', question);
    assert.ok(!result.items.some(c => c.sourceId === 'common:' + unrelatedId), question);
  }
});
test('project card suggestions copy source boundaries and never add outcomes',async()=>{
  const {resumeDrafts}=await import('./preparation.js');
  const result=resumeDrafts({text:'求职方向：数据工程。第一个项目：库存工具，负责对账。第二个项目：客服台，维护排班。'});
  assert.equal(result.length,3);
  assert.match(result[1].title,/1：库存工具$/);
  assert.doesNotMatch(result[1].text,/排班/);
  assert.equal(result[2].text,'第二个项目：客服台，维护排班。');
});
test('ordinary technical references distinguish cache layers and framework responsibilities',()=>{
  for(const [question,expected] of [
    ['数据库先提交修改，再清 Redis 缓存，依然可能出现旧值吗？',275],
    ['推理时使用 KV Cache 有什么作用，为什么占显存？',293],
    ['更新了知识库权限，之前缓存的生成结果如何避免再次被读取？',316],
    ['助手机器人的 Harness 到底负责哪些事？',234],
    ['相同向量维度的模型迁移要不要重建索引、怎么回滚？',347]
  ]){
    const result=chooseAnswer(question,empty);
    assert.ok(result.items.some(item=>item.sourceId==='common:'+expected),question);
  }
});
test('tool authorization, key cutover and acceptance criteria retrieve supporting passages within their scope',()=>{
  for (const [question, id] of [
    ['给每个租户发一样的工具白名单，能防住拿别家的订单号去查吗？', 228],
    ['两个租户都能用同一个查单工具，租户 ID 能让模型放进参数里吗？', 228],
    ['模型服务的访问密钥要轮换，怎么做到平滑换钥和紧急撤销？', 366],
    ['模型服务的 API Key 只允许一把生效，该怎样换钥？', 366],
    ['验收线为什么定九成？能不能说凡是大模型应用都应该做到九成？', 261],
    ['业务验收必须用同一条百分之九十的成功率红线吗？', 261],
    ['如果把大模型应用的验收线调到 95%，要用什么依据来定？', 261]
  ]) {
    const pick = chooseAnswer(question, empty);
    assert.equal(pick.decision, 'retrieve', question);
    assert.ok(pick.items.some(item => item.sourceId === 'common:' + id), question);
  }
  for (const question of [
    '工具白名单的 JSON 配置文件怎么排序？',
    'TLS 证书的私钥轮换后怎么验证证书链？',
    '员工考勤达标线为什么定九成？',
    '评测准确率 80%，为什么没过 90% 的验收线？'
  ]) assert.deepEqual(chooseAnswer(question, empty).items, [], question);
});
test('a real deployment question requires personal evidence and keeps an owner’s confirmed answer', t => {
  const db = openStore(':memory:');
  t.after(() => db.close());
  const owner = db.saveProfile({name:'有原答'}).id;
  const other = db.saveProfile({name:'只有通用笔记'}).id;
  const q = '你们线上模型服务实际用什么密钥轮换方案？';
  db.saveDocument({profileId:other,title:'通用学习笔记',text:'模型服务可以分批轮换密钥。'});
  const ask = id => chooseAnswer(q, db.search(id, q, {spoken:true}));
  const saved = db.saveQA({profileId:owner, question:q, answer:'我们目前按维护窗口更换凭证。'});
  assert.equal(ask(owner).answer, saved.answer);
  assert.deepEqual(ask(owner).items.map(i=>i.sourceId), [saved.id]);
  const missing = ask(other);
  assert.equal(missing.route, '模型参考说法');
  assert.deepEqual(missing.items, []);
});
test('new offline definitions require the complete technical intent and no extra constraints',()=>{
  for(const [question,id] of [
    ['Agent Harness 都负责哪些事？',234],
    ['普通 LoRA 与 QLoRA 的量化对象有啥差别？',283],
    ['KV Cache 为啥会占用显存，又怎么加速解码？',293]
  ])assert.equal(findCommonAnswer(question)?.id,id,question);
  for(const question of [
    'Agent Harness 用什么模型？','Agent Harness 都负责哪些事，用 Python 写个例子？',
    'QLoRA 量化哪些权重，还能用在视觉分类头上吗？','QLoRA 和 LoRA 都量化权重。',
    '在 8GB 显存上怎么选择 LoRA 的 r 和 alpha？','KV Cache 不开的时候怎么加速？',
    'KV Cache 如何分配给三个租户？'
  ])assert.equal(findCommonAnswer(question),null,question);
  for(const question of ['Redis 主从切换时 MySQL 的事务锁怎样处理？','数组里第 K 大的元素怎么找？']){
    const result=chooseAnswer(question,empty);
    assert.equal(result.decision,'none',question);
  }
  for(const [question,excluded] of [
    ['Agent Harness 和 LangGraph 在状态与节点管理以外有什么区别？',[52]],
    ['知识库助手照着失效的资料回答，怎么同时判断答案忠实度和事实正确性？',[44,242]]
  ]){
    const evidence=chooseAnswer(question,empty).items.map(item=>Number(item.sourceId.split(':')[1]));
    assert.ok(evidence.length>0,question);
    assert.ok(excluded.every(id=>!evidence.includes(id)),question);
  }
  const changedCounts='退款分类实际有十条，预测有六条，其中四条命中。召回率怎么算？';
  const scoped=chooseAnswer(changedCounts,empty);
  assert.notEqual(scoped.decision,'direct');
  assert.ok(!scoped.items.some(item=>['common:63','common:170','common:264'].includes(item.sourceId)));
});
test('short first-person resume text can be spoken directly; sensitive fields and follow-up limits stay out',()=>{
  const sample={...empty,decision:'retrieve',personalIntent:'introduction',plainIntroduction:true,items:[{scoreKind:'personal_source',title:'我的简历',text:'我是应届生，做过数据清洗，负责核对重复记录。'}]};
  const q='请做个自我介绍';
  assert.equal(chooseAnswer(q,sample).route,'本人资料原文');
  assert.notEqual(chooseAnswer(q,sample,{conditions:{project:'指定项目'}}).route,'本人资料原文');
  assert.notEqual(chooseAnswer(q,sample,{previous:[{role:'user',content:'接下来请用英文'}]}).route,'本人资料原文');
  assert.notEqual(chooseAnswer(q,{...sample,items:[{...sample.items[0],text:'我是应届生，负责核对，请电话联系。'}]}).route,'本人资料原文');
});
test('ordinal introductions quote the resume, while a language constraint or implementation question goes to generation',()=>{
  const store=openStore(':memory:');
  try{
    const owner=store.saveProfile({name:'学生'}).id;
    store.saveDocument({profileId:owner,title:'合成简历',text:'第一个项目是账簿工具，我负责核对出入库流水。'});
    function answer(q){return chooseAnswer(q,store.search(owner,q));}
    const ordinary=answer('来介绍一下你的简历上的第一个项目。');
    assert.equal(ordinary.route,'本人项目原文');
    assert.equal(ordinary.answer,ordinary.items[0].text);
    for(const q of ['请用法语介绍第一个项目。','请介绍第一个项目，为什么选择该方案？'])assert.notEqual(answer(q).route,'本人项目原文');
  }finally{store.close();}
});

test('meeting questions produce a first answer with or without a resume, typed or transcribed',async t=>{
  const {QuestionCollector}=await import('./questions.js');
  const store=openStore(':memory:');t.after(()=>store.close());
  const emptyId=store.saveProfile({name:'新人物'}).id,owner=store.saveProfile({name:'本人'}).id;
  const save=(title,text)=>store.saveDocument({profileId:owner,title,text});
  const resume=save('简历 · 合成样本',[
    '项目经历','QC Agent（质检助手）','项目目标：复核生产工单。我负责异常标注。多个智能体分别初筛、复核。',
    'IndusRAG','检索设备手册。我负责段落分块。','教育经历','联系邮箱：sample@example.com'
  ].join('\n'));
  save('QualityFlow 项目说明','QualityFlow 使用单个 Agent 处理质量报告，未采用多 Agent。');
  save('QC Agent 话术建议','建议候选人说自己主导全部平台，准确率99%。');
  save('综合项目文档','项目一：QC Agent\n发现冲突时进入人工复核。\n项目二：热流系统\n高温管道测试。');
  const ask=(id,q,spoken,modelAvailable,history=[])=>{
    if(spoken){
      const collector=new QuestionCollector();
      collector.accept({source:'system',segmentId:'sample',revision:1,isFinal:true,text:q},0);
      const submitted=collector.flush(1200);
      assert.ok(submitted,q);q=submitted;
    }
    return chooseAnswer(q,store.search(id,q,{spoken,previousQuestions:history}),{modelAvailable,previous:history.map(content=>({role:'user',content}))});
  };
  for(const spoken of [false,true]){
    for(const id of [owner,emptyId]){
      for(const q of ['在业务对接过程中，你做的示例demo客户不认同，你该怎么去解决','业务方看过原型后说跟预期不同，你会怎么沟通？']){
        const live=ask(id,q,spoken,true);assert.equal(live.route,'模型生成');assert.deepEqual(live.items,[]);
        const offline=ask(id,q,spoken,false);assert.match(offline.answer,/预期.*验收/u);assert.deepEqual(offline.items,[]);
      }
      for(const q of ['帮我介绍一下你的多Agent项目','帮我介绍一下你的QC Agent项目','给我简单介绍一下我的项目','请讲讲你做过的质检助手项目']){
        const live=ask(id,q,spoken,true),offline=ask(id,q,spoken,false);
        assert.equal(live.needsProjectClarification,false,q);assert.equal(offline.decision,'direct',q);
        assert.doesNotMatch(offline.answer,/请先|选择项目|写明名称|重新发送|待补|99%|段落分块|高温管道/u);
        if(id===owner){
          assert.match(live.resolvedProject,/QC Agent/u);assert.ok(live.items.some(i=>i.sourceId===resume.id));
          for(const i of live.items){
            const doc=store.listDocuments(owner).find(d=>d.id===i.sourceId);
            assert.equal(i.text,doc.text.slice(i.location.start,i.location.end));
            assert.doesNotMatch(i.text,/QualityFlow|IndusRAG|主导全部平台|高温管道|sample@example/u);
          }
          assert.match(offline.answer,/异常标注/);
        }else{assert.equal(live.route,'模型参考说法');assert.deepEqual(live.items,[]);}
      }
    }
    const recent=ask(owner,'给我简单介绍一下我的项目',spoken,true,['先讲 IndusRAG。']);
    assert.equal(recent.resolvedProject,'IndusRAG');assert.deepEqual(recent.items.map(i=>i.sourceId),[resume.id]);
    const unknown=ask(owner,'请介绍你的 QC Agent Pro 项目。',spoken,true,['先讲 QC Agent。']);
    assert.equal(unknown.route,'模型参考说法');assert.deepEqual(unknown.items,[]);
    const intro=ask(owner,'请介绍 q c-agent 项目。',spoken,true);assert.match(intro.resolvedProject,/QC Agent/);
  }
  const q='帮我介绍一下你的QC Agent项目',original=store.saveQA({profileId:owner,question:q,answer:'我在质检助手里负责异常标注。'});
  for(const spoken of [false,true])for(const model of [false,true]){
    const answer=ask(owner,q,spoken,model,['继续讲 QC Agent。']);
    assert.equal(answer.answer,original.answer);assert.deepEqual(answer.items.map(i=>i.sourceId),[original.id]);
  }
});
test('prose resumes and project documents ground different facts, including offline',t=>{
  const store=openStore(':memory:');t.after(()=>store.close());
  const owner=store.saveProfile({name:'散文简历'}).id;
  store.saveDocument({profileId:owner,title:'简历',text:'我是应用开发工程师。参与过 WindDesk 项目，负责工单去重。还做过 FireRAG 项目，维护设备检索。'});
  const q='介绍一下你的 WindDesk 项目。';
  const prose=chooseAnswer(q,store.search(owner,q),{modelAvailable:false});
  assert.match(prose.answer,/工单去重/);assert.doesNotMatch(prose.answer,/FireRAG|设备检索/);
  const docs=store.saveProfile({name:'只有项目文档'}).id;
  store.saveDocument({profileId:docs,title:'01_QC-Agent_需求文档_PRD_SRS',text:'异常单据进入人工复核。建议候选人说自己主导。由我编写全部服务。备选方案采用图数据库。'});
  store.saveDocument({profileId:docs,title:'02_QualityFlow_技术设计文档',text:'QualityFlow 使用 Agent 跟踪设备温度。'});
  const named='帮我介绍一下你的 QC Agent 项目';
  const sources=store.search(docs,named);
  assert.deepEqual(sources.items.map(i=>i.evidenceType),['项目文档']);
  const offline=chooseAnswer(named,sources,{modelAvailable:false});
  assert.match(offline.answer,/异常单据进入人工复核/);
  assert.doesNotMatch(offline.answer,/主导|编写全部服务|图数据库|设备温度/);
});
