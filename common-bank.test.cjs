'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const {entries, chooseAnswer, commonCitation, findCommonAnswer} = require('./common-bank.cjs');
const {openStore} = require('./knowledge.cjs');
const empty = {decision:'none',items:[],knowledgeRevision:0};
test('every public question and equivalent alias resolves to its original source',()=>{
  assert.equal(entries.length,30);
  for(const e of entries)for(const q of [e.question,...e.aliases])assert.equal(findCommonAnswer(q),e);
  assert.equal(findCommonAnswer('请问，为什么需要混合检索？').id,22);
  for(const q of ['为什么不需要混合检索','为什么需要混合检索，怎么量化收益','我们项目为什么需要混合检索','Redis 7 的过期策略是什么'])assert.equal(findCommonAnswer(q),null);
});
test('direct answers preserve personal sources and restrictions',()=>{
  const q='为什么需要混合检索';
  assert.equal(chooseAnswer(q,empty).route,'公共题库快答');
  for(const opts of [{conditions:{technologyVersion:'v1'}},{previous:[{role:'user',content:'接下来只能用 BM25。'}]}])assert.notEqual(chooseAnswer(q,empty,opts).route,'公共题库快答');
  assert.equal(chooseAnswer(q,{...empty,decision:'direct',answer:'我的原答',items:[{}]}).answer,'我的原答');
  assert.equal(chooseAnswer(q,{...empty,personalIntent:'project'}).route,'个人资料待补');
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
    ['两条证据里仅召回一条时，Hit@10 与 Recall@10 分别怎么算？', 63]
  ];
  for (const [question, sourceId] of cases) {
    const result = chooseAnswer(question, empty);
    assert.equal(result.route, '参考公共题库生成', question);
    assert.ok(result.items.some(item=>item.sourceId==='common:'+sourceId), question);
  }
  for (const question of [
    'Memcached 的过期策略怎样排查？',
    '多租户的 CUDA kernel 怎么统计首 token 的显存？',
    '工具超时、限频和参数错误应该分别怎么重试？',
    'LangGraph 中途断开，检查点是怎么持久化到数据库的？'
  ]) assert.equal(chooseAnswer(question, empty).route, '模型生成', question);
});
test('project card suggestions copy source boundaries and never add outcomes',async()=>{
  const {resumeDrafts}=await import('./preparation.js');
  const result=resumeDrafts({text:'求职方向：数据工程。第一个项目：库存工具，负责对账。第二个项目：客服台，维护排班。'});
  assert.equal(result.length,3);
  assert.match(result[1].title,/1：库存工具$/);
  assert.doesNotMatch(result[1].text,/排班/);
  assert.equal(result[2].text,'第二个项目：客服台，维护排班。');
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
