'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {resolveWorkflow}=require('./workflow-brief.cjs');
const {routeQuestion}=require('./answer-routing.cjs');
const {openStore}=require('./knowledge.cjs');
const prior=content=>({role:'user',content});
const brief='内网要给采购做一份厂商尽调速览，档案有两套接口和合同文档，输出网页，怎么组织？';
const feedback='业务同事觉得这份尽调简报不理想，又说不清哪项有偏差。如果你是负责人，会怎么处理？';
test('采购和销售目标分别组装，限制和异常留在方案内',()=>{
 const a=resolveWorkflow(brief);
 for(const bit of ['内网','供应商','同名','原文位置','冲突','HTML','转义','盲评'])assert.ok(a.answer.includes(bit));
 assert.doesNotMatch(a.answer,/拜访|授信/);
 const b=resolveWorkflow('为客户经理汇总一张银行拜访卡片，按商机挑线索，应该怎么设计？');
 assert.match(b.answer,/客户.*匹配理由.*不自动授信.*线索/);
 assert.doesNotMatch(b.answer,/HTML|内网/);
});
test('质疑和预算有不同的诊断步骤，继承最近有效任务',()=>{
 const a=resolveWorkflow(feedback,[prior(brief)]);
 assert.match(a.answer,/内网.*二选一.*数据缺失.*匿名比较.*回退/);
 const b=resolveWorkflow('那具体怎么落地？',[prior(brief),prior(feedback)]);
 assert.match(b.answer,/验收表/);
 const c=resolveWorkflow('现在工具说明挤满了上下文，返回值又很长，如何处理？',[prior(brief)]);
 assert.match(c.answer,/预算|限额/);assert.match(c.answer,/参数.*投影.*模板.*遗漏/);
 for(const last of [{...prior(feedback),personal:true},{...prior(feedback),role:'assistant'},prior('Redis 的数据类型呢？')]){
   assert.equal(resolveWorkflow('那怎么做？',[last]),null);
 }
});
test('历史责任、雇主情况、约束不能被方案抢答',()=>{
 for(const q of ['你之前负责过企业客户档案汇编吗？','贵公司是否有供应商资料简报？','你们项目里怎么做企业资料报告？','不用接口，怎么查企业资料做简报？','请用英语解释销售简报的设计','OOM是什么原理？','不做客户简报，而是比较 Java 和 Python 的区别？'])assert.equal(resolveWorkflow(q),null,q);
});
test('区分内存排障、产品对比与技术改问，真实路由无须开启个人资料',()=>{
 const db=openStore(':memory:');
 try{
 const profileId=db.saveProfile({name:'测试'}).id;
 for(const [question,re] of [
  ['进程报内存溢出，你会如何排查？',/现场.*常驻内存.*堆快照.*负载/],
  ['问答系统里同时问两款车型差异，如何设计？',/编号.*检索.*缺一边.*引用/],
  ['文档切块时前后重合一段的意义在哪',/重叠.*边界/],
  ['内网给采购自动编一份供应商简报，怎么实现？',/供应商.*准入.*内网/]]){
    const {result,personalContext}=routeQuestion(db,{profileId,question,usePersonal:false},{modelAvailable:false});
    assert.match(result.answer,re);assert.equal(personalContext,false);assert.deepEqual(result.items,[]);
 }
 }finally{db.close()}
});
test('新场、关资料和资料版本变更后不继承旧反馈',()=>{
 const db=openStore(':memory:');
 try{
 const profileId=db.saveProfile({name:'验收'}).id;
 const req={profileId,sessionId:'a',question:'那具体怎么落地？',previous:[prior(feedback)],usePersonal:false};
 const context={profileId,sessionId:'a',usePersonal:false,knowledgeRevision:db.listProfiles().find(x=>x.id===profileId).knowledgeRevision};
 const ask=ctx=>routeQuestion(db,{...req,context:ctx},{modelAvailable:false}).result.answer;
 assert.match(ask(context),/验收表/);
 for(const change of [{sessionId:'b'},{profileId:'other'},{usePersonal:true},{knowledgeRevision:-1}])assert.doesNotMatch(ask({...context,...change}),/验收表/);
 }finally{db.close()}
});

test('多个发起者访问同一对象不等于多个对象的特征对比',()=>{
  const context=[prior('问答系统怎么回答两款设备的不同点？')];
  for(const q of ['两个客户端对同一台设备同时重复提交，系统怎么防重？','两个人在系统上对同一个商品发出请求，怎么实现幂等？']){
    assert.equal(resolveWorkflow(q),null);
    assert.equal(resolveWorkflow(q,context),null);
  }
  assert.equal(resolveWorkflow(context[0].content).workflow,'compare');
});
test('重复事件的修饰词和请求名分开也应分给去重问题',()=>{
  const q='两个站点同时转来重复的设备报修请求，如何确保系统只执行一次？';
  assert.equal(resolveWorkflow(q),null);
});
