'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {entries} = require('./common-bank.cjs');
const {resolvePublic,vectorManifest} = require('./semantic-router.cjs');

// Fictional prompts only. Assertions check the selected card and complete
// public answer, not merely the presence of a nonempty suggestion.
const cases = [
  ['文档切块时前后重合一段的意义在哪',9,'reason'],
  ['RRF 的分数到底怎么算的',23,'calculate'],
  ['倒数排名融合的公式是啥',23,'calculate'],
  ['为什么需要重排',25,'reason'],
  ['什么是智能体',209,'define'],
  ['介绍一下 R A G',238,'define'],
  ['做 RAG 的时候如何验证效果',264,'assess'],
  ['Agent 的效果好坏拿什么来衡量',266,'assess'],
  ['LoRA 的原理是什么',282,'define'],
  ['模型接口超时如何降级',291,'method'],
  ['KV cache 为啥能提速',293,'reason'],
  ['领域微调时怎么缓解灾难性遗忘',296,'remedy'],
  ['怎么做动态批处理来提升吞吐',320,'method'],
  ['大模型胡编乱造是怎么回事',340,'reason'],
  ['FastAPI 里异步函数卡住其他请求了，怎么排查',382,'diagnose']
];
for (const [question,id,angle] of cases) test('public paraphrase '+id+' '+question,()=>{
  const answer = resolvePublic({question});
  assert.equal(answer?.cardId,id);
  assert.equal(answer.angle,angle);
  assert.equal(answer.route,'public-semantic');
  assert.equal(answer.answer,entries.find(e=>e.id===id).answer);
  assert.deepEqual(answer.items,[]);
  assert.ok(answer.confidence>=.72 && answer.confidence<=1);
  assert.equal(answer.reranked,false);
  assert.equal(resolvePublic({question,disabledCommon:new Set([id])}),null);
});

test('reject personal history, company, comparison, scenario and restrictions',()=>{
  for (const question of [
    '之前你们怎么评估 Agent 的','贵司 RAG 为什么这么设计','本司 Agent 如何评估',
    '甲公司对 Agent 的岗位要求是什么','你负责的 Agent 怎么评估','项目里的 RAG 怎么评估',
    '只能用 CPU 时 KV cache 怎么压缩','禁用向量检索，该怎么评估 RAG',
    '不要讲评估，介绍一下 RAG','RAG 和 GraphRAG 应该选哪个','RAG 与微调相比哪个好',
    '如果给一家酒店设计入住流程，怎么评测 Agent','业务场景是金融客服，怎么评测 Agent',
    '怎么评估 Agent？你当时用了多少数据？','RAG 怎么评估，另外如何处理幻觉',
    '请用英语介绍 RAG','企业知识库怎么做混合检索','讲讲 RAG 在你那边的项目',
  ]) assert.equal(resolvePublic({question}),null,question);
});

test('weak subjects, unsupported qualifiers and nearby but different angles are refused',()=>{
  for (const question of [
    '模型是什么','文档怎么实现','LoRA 怎么评估','怎么评估 RAG 的评测集',
    'LangGraph 是什么','模型推理成本怎么计算','怎么优化 RAG 的机器翻译',
    '如何评估 RAG 的图片分割性能','GraphRAG 怎么评估','KV Cache 如何节省显存',
    'RRF 为什么能计算分数','RAG 怎么评估视频','分块怎么计算','RAG 的效果如何提高',
    'MCP 是什么','怎么压缩缓存','怎么讲','',null,undefined,12,'嗯'.repeat(1000)
  ]) assert.equal(resolvePublic({question}),null,String(question));
});

const user = content=>({role:'user',content});
test('carry only the last eligible public subject, re-evaluate angle each turn',()=>{
  const previous = [user('RAG 是什么'),{role:'assistant',content:'Agent'}];
  const question = '那怎么衡量效果呢？';
  const hit = resolvePublic({question,previous});
  assert.equal(hit.cardId,264);
  assert.equal(hit.inherited,true);
  assert.equal(resolvePublic({question:'它的作用呢',previous:[...previous,user(question)]}).cardId,2);
  assert.equal(resolvePublic({question,previous:[...previous,user('介绍一下智能体')]}).cardId,266);
  assert.equal(resolvePublic({question}),null);
  assert.equal(resolvePublic({question,previous,disabledCommon:new Set([238])}),null);
  assert.equal(resolvePublic({question,previous,disabledCommon:new Set(['264'])}),null);
});

test('private, ambiguous, unsupported and constrained turns break inheritance',()=>{
  const question = '那怎么衡量效果呢？';
  for (const prior of [
    user('RAG 和 Agent 有什么区别'),user('你们当时怎么做的 RAG'),
    user('如何评估国际贸易'),user('接下来只能用关键词检索'),
    {role:'user',personal:true,get content(){throw new Error('private read');}},
    {role:'user',private:true,get content(){throw new Error('private read');}}
  ]) assert.equal(resolvePublic({question,previous:[user('RAG 是什么'),prior]}),null);
  assert.equal(resolvePublic({question:'Agent 怎样评测',previous:[user('接下来不要说评测')] }),null);
});

// Synthetic vectors only. No embedding model or service is involved.
function fixture(question='MCP 是什么',ids=[112,217]) {
  const {cards,...header} = vectorManifest(question);
  const rows = cards.filter(c=>ids.includes(c.id)).map(({id,digest})=>({
    id,digest,values:id===ids.at(-1)?[1,0]:[-1,0]
  }));
  return {...header,dimension:2,query:[1,0],rows};
}
test('reranking breaks a lexical tie only between eligible public cards',()=>{
  const question = 'MCP 是什么';
  const localVectors = fixture();
  const hit = resolvePublic({question,localVectors});
  assert.equal(hit.cardId,217);
  assert.equal(hit.reranked,true);
  assert.equal(resolvePublic({question,localVectors,disabledCommon:new Set([217])}),null);
  assert.equal(resolvePublic({question:'你们公司 MCP 是什么',localVectors}),null);
  assert.equal(resolvePublic({question:'RAG 怎么评测视频',localVectors:fixture('RAG 怎么评测视频',[264])}),null);
  assert.equal(vectorManifest('简历里的项目有什么'),null);
});

test('invalid vector payloads fail closed even for a strong lexical winner',()=>{
  const question = 'Agent 的效果好坏拿什么来衡量';
  assert.equal(resolvePublic({question})?.cardId,266);
  for (const mutate of [
    b=>b.catalogHash='stale', b=>b.version='other', b=>b.queryHash='wrong',
    b=>b.query=[Infinity,0], b=>b.query=[NaN,0], b=>b.query=[0,0],
    b=>b.query=[1], b=>b.query=['1',0], b=>b.query=[1e300,0],
    b=>b.dimension=1, b=>b.dimension=4097, b=>b.dimension=2.5,
    b=>b.rows[0].digest='stale', b=>b.rows[0].id=99999, b=>b.rows[0].id=264,
    b=>b.rows[0].values=[0,0], b=>b.rows[0].values=[1,NaN], b=>b.rows[0].values=[1],
    b=>b.rows[0].values=new Array(2), b=>b.rows.push({...b.rows[0]}), b=>b.rows=[]
  ]) {
    const localVectors = fixture(question,[266]);
    mutate(localVectors);
    assert.equal(resolvePublic({question,localVectors}),null,String(mutate));
  }
});
