'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {openStore}=require('./knowledge.cjs');
const {routeQuestion,buildAnswerMessages}=require('./answer-routing.cjs');
const {joinOpening,prepareOpening}=require('./opening.cjs');
function setup(t){
 const db=openStore(':memory:');t.after(()=>db.close());
 const profileId=db.saveProfile({name:'离线实验甲'}).id;
 const ask=(question,v={},settings={})=>routeQuestion(db,{profileId,question,...v},{modelAvailable:true,spoken:true,...settings});
 return {db,profileId,ask};
}
test('没有个人材料也能先答常用概念、原理、预算、排查和选择依据',t=>{
 const {ask,db}=setup(t);
 db.search=()=>assert.fail('personal lookup');
 for(const [question,expected] of [
  ['什么是 RAG？',/先找依据/],['知识库只有几百条资料，为什么还要用 Redis？',/资料少.+共享.+重复/],
  ['怎么保证不重复扣款？',/唯一编号/],['文档明明有答案，为什么搜不到？',/原文/],
  ['为什么需要混合检索？',/关键词.+向量/],['总预算1秒，查询200毫秒，重排100毫秒，两步串行，还剩多久？',/700/]]){
   const r=ask(question,{usePersonal:false});
   assert.match(r.opening,expected,question);assert.match(r.opening,/。$/);
   const messages=buildAnswerMessages(r);
   assert.ok(messages.at(-1).content.includes(r.opening)&&messages.at(-1).content.endsWith(question));
   assert.match(messages[0].content,/只续写/);
 }
});
test('只提前复述题中点名且本人明确承担的职责，换人、停用、指标和其他分工不借用',t=>{
 const {ask,db,profileId}=setup(t);
 const b=db.saveProfile({name:'离线实验乙'}).id;
 const q='你在云松资料索引系统中负责什么？';
 for(const [id,work] of [[profileId,'资料解析和召回评估'],[b,'权限校验和审计记录']]){
  db.saveDocument({profileId:id,title:'工作简历',format:'txt',text:'项目经历\n项目一：云松资料索引系统\n个人职责：我负责'+work+'。\n模型训练由算法组负责。'});
  const r=ask(q,{profileId:id});assert.equal(r.opening,'在云松资料索引系统里，我负责'+work+'。');
 }
 assert.equal(ask(q,{usePersonal:false}).opening,undefined);
 assert.equal(ask('你在云松资料索引系统中负责模型训练吗？').opening,undefined);
 assert.equal(ask('在云松资料索引系统中你把效果提高了多少？').opening,undefined);
});
test('有特殊要求、图像、岗位、未定语音、缺依据和限制条件时不插入抢答',t=>{
 const {ask}=setup(t);
 const q='什么是 RAG？';
 for(const text of ['用英文回答什么是RAG？','怎么保证不重复扣款，不能依赖唯一编号？','你们当时怎么防止重复扣款？','你觉得我们公司的岗位怎么样？','请用一句话解释 RAG 是什么？','RAG 是什么？你实际做过哪些项目？','如果古籍有两份印记不同的抄本，怎么查来源？']){
  assert.equal(ask(text).opening,undefined,text);
 }
 for(const s of [{trial:true},{lookup:false},{modelAvailable:false}])assert.equal(ask(q,{},s).opening,undefined);
 assert.equal(ask(q,{uncertainTerm:'rag'}).opening,undefined);
 for(const conflict of ['exactConflict','employerQuestion','metricConflict','personalMetric','needsProjectClarification','mixedScenario']){
  assert.equal(prepareOpening({question:q,result:{[conflict]:true,items:[]}}),undefined);
 }
 assert.equal(prepareOpening({question:q,result:{items:[]},history:[{role:'user',content:'后续所有问题用英文回答。'}]}),undefined);
});
test('传输分片、空格、仅重复首句以及同开头的不同句子均能保持原文',()=>{
 const lead='RAG 就是检索增强生成。';
 for(const [parts,tail] of [
  [[' R','AG就','是检索增','强生成。','\n再看例子。'],'再看例子。'],
  [[lead],''],[['RAG 就是','一种方法。'],'RAG 就是一种方法。'],
  [['第二句。','\n第三句。'],'第二句。\n第三句。'],[[lead+'再说使用场景。'],'再说使用场景。']
 ]){
  let screen=lead;
  const stream=joinOpening(lead,s=>screen+=s);for(const s of parts)stream.push(s);
  const saved=stream.finish();assert.equal(screen,saved);
  assert.equal(saved,lead+(tail?'\n'+tail:''));
 }
});
test('只缩短单个完整提问的等待，分段、停顿、补充条件和复合提问照常',async()=>{
 const {QuestionCollector}=await import('data:text/javascript;base64,'+fs.readFileSync(require.resolve('./questions.js')).toString('base64'));
 function delay(...parts){
  const col=new QuestionCollector({now:()=>0});
  parts.forEach((x,i)=>col.accept({source:'system',segmentId:'t'+i,revision:1,isFinal:typeof x==='string',text:typeof x==='string'?x:x[0]}));
  return col.waitMs(0);
 }
 assert.equal(delay('什么是 RAG？'),260);
 assert.equal(delay('知识库查不到怎么处理。'),360);
 assert.equal(delay('解释一下 TCP 握手。'),650);
 assert.equal(delay('为什么选Redis？',['不是问优点']),null);
 assert.equal(delay('如何处理…'),2200);
 assert.equal(delay('怎么做？凭什么？'),650);
 assert.equal(delay('如果只有一个实例呢？'),650);
 assert.equal(delay('假设只有一个线程，而且不能增加数据库。','你会如何保证操作的原子性？'),650);
});

test('复用同一题的技术讲解，短追问按角度前进，换人物或场次不沿用',t=>{
 const {ask,profileId}=setup(t);
 const first='RAG的文档为什么要切片？';
 const a=ask(first,{sessionId:'s'});
 assert.match(a.opening,/长文档/);
 const scope={sessionId:'s',previous:[{role:'user',content:first}],context:{profileId,sessionId:'s',knowledgeRevision:a.result.knowledgeRevision,usePersonal:true}};
 assert.match(ask('那超出哪个上限呢？',scope).opening,/向量模型的输入上限/);
 assert.equal(ask('那超出哪个上限呢？',{...scope,sessionId:'new'}).opening,undefined);
 assert.equal(ask('那超出哪个上限呢？',{...scope,previous:[{role:'user',personal:true,content:first}]}).opening,undefined);
 for(const [q,expected] of [
  ['怎么做上下文记忆？',/会话/],['知识库无结果通常怎么处理？',/依据/],
  ['讲讲 LangGraph 和 LangChain 的关系？',/带着状态协作/],['怎么减少大模型幻觉？',/原文/],
  ['稠密检索和稀疏检索有什么区别？',/精确匹配/],['多意图和多人对话怎么区分？',/谁在说/]
 ])assert.match(ask(q).opening,expected,q);
});
test('同词不同业务、指定输出以及项目真实性问题不能借用技术开头',t=>{
 const {ask}=setup(t);
 for(const q of ['Python 列表不切片可以吗？','我忘记密码了，怎么处理？','如果医学影像不切片能判断病因吗？','输出JSON格式说明 LangGraph 和 LangChain 的关系','你们项目里具体怎么做上下文记忆？','你们原来把多意图做成多人对话了吗？']){
  assert.equal(ask(q).opening,undefined,q);
 }
});
