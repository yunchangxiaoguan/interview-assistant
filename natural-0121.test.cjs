'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {openStore}=require('./knowledge.cjs');
const {routeQuestion}=require('./answer-routing.cjs');
const {technicalResponse,technicalDetail}=require('./technical-response.cjs');
const topics=[
 ['文档分块可以直接每 800 字切一次吗？',/语义|段落/],
 ['中文售后文档的 Embedding 模型怎么挑？',/标注|评测/],
 ['工具参数的日期和 ID 怎么约束才不容易传错？',/日期/],
 ['工具超时、返回空结果、参数错误，分别该怎么重试？',/空结果/],
 ['MCP 统一了工具调用，权限还得自己管吗？',/MCP/i],
 ['Hit@5 与 Recall@5 有什么区别？',/至少/],
 ['自注意力里用什么匹配，最后对哪个向量加权求和？',/Q.*K.*V/i],
 ['逐 token 解码时，KV Cache 为什么省计算却占显存？',/历史|缓存/],
 ['QLoRA 和 LoRA 相比，额外省了哪部分显存？',/量化/]
];
test('通用技术原理换说法后答到具体问题，个人开关不影响公共题',t=>{
 const s=openStore(':memory:');t.after(()=>s.close());
 const profileId=s.saveProfile({name:'合成练习'}).id;
 const failures=[];
 assert.equal(technicalDetail(topics[5][0],new Set([264])),undefined);
 assert.equal(technicalDetail(topics[0][0],new Set([7])),undefined);
 for(const usePersonal of [true,false]){
  for(const [question,expected] of topics){
   const r=routeQuestion(s,{question,sessionId:'isolated',profileId,usePersonal},{practice:true,modelAvailable:false}).result;
   if(!expected.test(r.answer)||r.route==='需要澄清')failures.push([question,usePersonal,r.route,r.answer?.slice(0,22)]);
  }
 }
 assert.deepEqual(failures,[]);
 const q=topics[5][0];
 s.saveQA({profileId,question:q,answer:'命中和召回的自定义笔记。'});
 const saved=routeQuestion(s,{question:q,profileId,sessionId:'isolated',usePersonal:true},{practice:true,modelAvailable:false}).result;
 assert.match(saved.answer,/命中和召回的自定义笔记/);
});
test('通用原理不接受附加的个人经历、代码、假设或数字条件',()=>{
 for(const [q] of topics)for(const x of ['你们项目当时怎么做的？','请写代码。','仅用英文回答。','延迟不得超过两秒。','再说说未知系统。']){
  assert.equal(technicalResponse({question:q+x}),null,q+x);
  assert.equal(technicalDetail(q+x,new Set(),false),undefined,q+x);
 }
 for(const [q] of topics)assert.equal(technicalResponse({question:q,previous:[{role:'user',content:'后续只能用英文回答。'}]}),null);
});
