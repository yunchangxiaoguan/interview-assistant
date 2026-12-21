'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {technicalResponse} = require('./technical-response.cjs');
const user = content=>({role:'user',content});
function explain(question, ...previous){
  const res=technicalResponse({question,previous:previous.map(user)});
  assert.ok(res,question);
  assert.deepEqual(res.items,[]);
  assert.doesNotMatch(res.answer,/我负责|我们做过|曾经|我的项目|实测为|我们公司/u);
  return res.answer;
}

test('口语冗词和指代不吞掉检索选型、工程取舍与对照实验',()=>{
  const q='嗯，好，我想请教一下啊，稠密向量跟稀疏向量，这两种检索方式有什么不一样的地方呀？';
  assert.match(explain(q),/稠密.*语义.*稀疏.*BM25.*召回率/);
  assert.match(explain('那效果呢？',q),/标明.*固定候选.*正确率.*时延/);
  assert.match(explain('比如说我们从大模型应用开发角度讲，RAG 的向量库该怎么选型，效果好坏怎么看呢？'),/FAISS.*Milvus.*精确搜索.*召回率/);
  assert.match(explain('RAG 有哪几种检索方式？'),/稀疏.*混合检索/);
});
test('围绕同一对象追问，按最新动作解释且不把模型回复当作上文',()=>{
  const start='怎么搭建知识库？', next='那查询这块还有什么改进办法吗？';
  assert.match(explain(start),/索引.*权限|权限.*索引/);
  assert.match(explain(next,start),/原问.*改写.*扩展.*追问/);
  assert.match(explain('那它还能有什么替代方法呢？',start,next),/原问.*同义词/);
  assert.match(explain('怎么验证？',start,next),/否定条件.*正确率/);
  assert.match(explain('怎么优化？','说一下智能体工作原理'),/意图.*工具.*整单成功率/);
  for (const previous of [[user(start),user('另聊一个话题')],[{...user(start),personal:true}],[{role:'assistant',content:start}]]){
    assert.equal(technicalResponse({question:'怎么验证？',previous}),null);
  }
});
test('资料处理、增量、父子检索和语义歧义各有独立验证方法',()=>{
  for (const [q,expected] of [
    ['假设有一堆不同来源的文件，要搭知识库，从原始数据到入库一般怎么做清洗啊？',/来源.*OCR.*重复.*原文/],
    ['在知识库系统中怎么对数据做实时更新？',/延迟.*增量.*业务接口.*可见时间/],
    ['如何对 RAG 构建测试数据集？',/脱敏.*无答案.*标注.*留出/],
    ['讲讲父子检索的原理',/小块.*父编号.*去重.*跨段/],
    ['用户提的问题有歧义怎么解决？',/唯一.*追问.*猜测.*同名/]
  ])assert.match(explain(q),expected,q);
});
test('延迟定位、规则与模型决策、执行终止条件能够分别核对',()=>{
  const q='那如果一个知识库问答系统响应时间太长，需要怎么去把它优化一下？';
  assert.match(explain(q),/检索.*生成.*过滤.*并发.*质量/);
  assert.match(explain('那怎么验证？',q),/冷缓存.*P95.*召回率/);
  assert.match(explain('大模型推理速度怎么优化？'),/排队.*批处理.*KV.*吞吐/);
  assert.match(explain('工作流里哪些步骤要走模型，哪些可以直接写规则？'),/程序.*模型.*权限.*核算/);
  assert.match(explain('它怎么去判断下一步是继续调工具还是可以结束了呀？','智能体怎么工作？'),/模型.*程序.*状态.*暂停/);
});
test('明确否定、受限条件、未解释的附问、履历和禁用项应保留边界',()=>{
  for (const question of [
    '之前你们是怎么选向量库的？','检索系统如何提速，给出具体实现代码','不要混合检索，怎么优化？',
    '只用关键词，不允许 BM25，检索怎么优化？','你们的知识库已经上线了吗？',
    '知识库回答慢且要求每次延迟低于十毫秒，怎么优化？','智能体运行原理和未知框架有什么区别？'
  ])assert.equal(technicalResponse({question}),null,question);
  assert.equal(technicalResponse({question:'怎么验证？',previous:[user('稠密和稀疏检索的区别')],disabledCommon:new Set([21])}),null);
  assert.equal(technicalResponse({question:'query 怎么优化？',disabledCommon:new Set([341])}),null);
  assert.equal(technicalResponse({question:'怎么优化？',previous:[user('只允许内网运行'),user('Agent 的运行原理')]}),null);
});
