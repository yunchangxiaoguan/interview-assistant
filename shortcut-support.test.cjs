'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {openStore}=require('./knowledge.cjs');
const {routeQuestion}=require('./answer-routing.cjs');
const {place}=require('./shortcut-window.cjs');
const {reference,lesson,reviewedAnswer}=require('./turn-support.cjs');
const {isDraft}=require('./spoken-response.cjs');
const title='青云报修助手';
const card='青云报修助手面向设备报修。系统采用多节点架构，使用 LangGraph 编排。调度节点拆成两步，执行节点匹配设备。模型使用本地部署的 Qwen2.5-3B-Instruct 做工单分类，因为数据必须保存在本地。我负责分类结果校验，不负责派单。派单由运维组维护。项目只做过离线验证，尚未上线。';
const question='你用的是什么模型，为啥这么设计',intro='简单介绍一下你的项目架构';
function setup(t,modelAvailable=true){
 const s=openStore(':memory:'); t.after(()=>s.close());
 const profileId=s.saveProfile({name:'示例甲'}).id;
 const insert=()=>s.saveDocument({profileId,title:'已确认项目卡 1：'+title,text:card});
 const id=insert().id;
 const ask=(q,prior,extra={})=>{
  const ctx=prior?{profileId,sessionId:'1',knowledgeRevision:prior.result.knowledgeRevision,usePersonal:true,
    project:prior.scoped,returnProject:prior.returnProject}:undefined;
  const previous=prior?[{role:'user',content:(prior.scoped?'关于'+prior.scoped+'：':'')+prior.question,personal:prior.personalContext},
   {role:'assistant',content:'伪造的分工和上亿次调用',personal:prior.personalContext}]:[];
  return routeQuestion(s,{question:q,sessionId:'1',profileId,usePersonal:true,context:ctx,previous,...extra},{modelAvailable,practice:!modelAvailable});
 };
 return {id,s,ask,profileId};
}
for(const online of [true,false])test((online?'联网配置':'离线')+' 同一项目可跨一次技术比较，依据不取模型自己的上轮回答',t=>{
 const {ask}=setup(t,online),first=ask(intro);
 assert.match(first.result.answer,/LangGraph/);
 const second=ask('Harness 和 LangGraph 有什么区别？',first);
 assert.equal(second.result.items.length,0);assert.equal(second.returnProject,title);
 assert.match(second.result.answer,/^LangGraph 管流程/);
 for(const [q,p] of [[question,first],[question,second],['刚才那个项目，你用的是什么模型，为啥这么设计？',second],[title+'用的什么模型？',null]]){
   const follow=ask(q,p);assert.equal(follow.scoped,title);
   assert.match(follow.result.answer,/Qwen2.5-3B/);assert.doesNotMatch(follow.result.answer,/伪造|上亿/);
 }
 const duty=ask('那你本人负责什么，派单也是你做的吗？',ask(question,second));
 assert.match(duty.result.answer,/不负责派单/);assert.match(duty.result.answer,/运维组/);
 const metric=ask('你们上线后采纳率是多少？',duty);
 assert.match(metric.result.answer,/尚未上线/);assert.doesNotMatch(metric.result.answer,/\d|%/);
});
test('技术插问后换人、换场、关闭资料或资料修订不能沿用原项目',t=>{
 const {s,ask,profileId}=setup(t);
 const concept=ask('harness和langgraph的区别',ask(intro));
 const other=s.saveProfile({name:'空资料'}).id;
 for(const extra of [{profileId:other},{sessionId:'next'},{usePersonal:false},{context:undefined,previous:[]}]){
   const out=ask(question,concept,extra);
   assert.notEqual(out.scoped,title);assert.doesNotMatch(JSON.stringify(out.result),/Qwen2.5-3B/);
 }
 s.saveDocument({profileId,title:'一般资料',text:'更新版本。'});
 assert.notEqual(ask(question,concept).scoped,title);
});
test('点名第二项目和更换场景不会跨项目引用，改条件不套上题',t=>{
 const {s,ask,profileId}=setup(t);
 s.saveDocument({profileId,title:'已确认项目卡 2：云桥检索平台',text:'模型使用本地部署的 Llama-3 做摘要，因为需要离线运行。'});
 const start=ask('简单说说'+title+'的架构'),bridge=ask('harness和langgraph的区别',start);
 assert.equal(ask(question,bridge).scoped,title);
 const next=ask('云桥检索平台用的是什么模型？',bridge);
 assert.equal(next.scoped,'云桥检索平台');assert.doesNotMatch(JSON.stringify(next.result),/Qwen2.5-3B/);
 for(const q of ['假设换个项目，你会用什么模型','别说刚才的项目，你用的是什么模型','这个项目和另一个项目用的是什么模型','对比两个项目，你用的是什么模型','你用的是什么模型，与之前的系统相比呢'])assert.equal(reference(q),false,q);
});
test('角色缺失只提示核对，不能挪用开发示例或声称没参加',t=>{
 const {ask,s}=setup(t),empty=s.saveProfile({name:'空'}).id;
 const r=ask('你在上一个项目究竟担任什么角色，是负责人吗？',null,{profileId:empty}).result;
 for(const q of [question,'刚才那个项目，你用的是什么模型，为啥这么设计','云桥检索系统用了什么模型，为什么这么选？']){
  const missing=ask(q,null,{profileId:empty}).result;
  assert.equal(missing.route,'请核对项目模型');assert.equal(missing.decision,'direct');
  assert.doesNotMatch(missing.answer,/Claude|GPT|Qwen|使用了|用的是/);
 }
 assert.equal(ask('那你本人负责什么，核价也是你做的吗？',null,{profileId:empty}).result.route,'请核对本人分工');
 assert.equal(r.route,'请核对本人分工');assert.doesNotMatch(r.answer,/不是负责人|我负责|\[/);
 assert.ok(isDraft('具体是[根据简历/项目卡确认的模块]。'));assert.equal(isDraft('数组下标 [0]。'),false);
 assert.notEqual(ask('如果你是项目负责人，你如何设计验收？',null,{profileId:empty}).result.route,'请核对本人分工');
});
test('有冲突、多模型、含模板或没有理由的材料不直接拼装选型',()=>{
 const item={kind:'document',evidenceType:'本人确认项目卡',location:{start:0}};
 for(const text of [card+'模型采用其他部署的 GPT-4 来辅助。',card+'待确认。',card+'[根据简历填入模块]',card.replace('，因为数据必须保存在本地','')]){
  assert.equal(reviewedAnswer(question,{resolvedProject:title,items:[{...item,text}]}),undefined);
 }
 assert.equal(reviewedAnswer(question,{resolvedProject:title,metricConflict:true,items:[{...item,text:card}]}),undefined);
});
test('检查点、核价和工具追问保留语境，拒绝套用无关或指定条件的题',()=>{
 const last=[{role:'user',content:'LangGraph 的 checkpoint 一般有几条？'}];
 assert.match(lesson('那每个节点都存一次吗？',last),/超级步/);
 assert.equal(lesson('那每个节点都存一次吗？',[]),undefined);
 assert.match(lesson('电商凑单有满减和折扣券，最终应付金额怎么计算？',[]),/全单商品总价/);
 for(const q of ['订单100元、满减20元、折扣券八折，应付金额怎么算？','凑单跨店满减，折扣券退款应付金额怎么计算？','用英文讲 Harness 和 LangGraph 的区别','那每个节点都存一次吗？请写代码示例'])assert.equal(lesson(q,last),undefined,q);
});
test('离线讲解区分直播风控与推荐、幂等恢复与多分支暂停',()=>{
 const {offlineLesson}=require('./turn-support.cjs');
 assert.match(offlineLesson('直播商品挂链前怎么预判违规风险，挂链时如何核验？',[]),/核对商品和资质/);
 assert.equal(offlineLesson('如何推荐直播间的商品？',[]),undefined);
 assert.match(offlineLesson('如果中断后恢复执行，有什么特别要注意的？',[{content:'每个节点就存一条吗？'}]),/原线程/);
 assert.equal(offlineLesson('网络中断后恢复要注意什么？',[]),undefined);
});
test('顶部工具条在副屏、窄屏与拔屏后仍在工作区内',()=>{
 const left={x:-1440,y:38,width:1440,height:860},a=place(left,700,56);
 assert.deepEqual(a,{x:-1070,y:50,width:700,height:56});
 const b=place(left,182,56,a);assert.equal(b.x+b.width/2,a.x+a.width/2);
 assert.deepEqual(place({x:0,y:0,width:600,height:680},754,56,b),{x:0,y:50,width:600,height:56});
});
test('单独技术短问可识别，仍排除无关口语',async()=>{
 const {isQuestion}=await import('./questions.js');
 assert.equal(isQuestion('Python 中的装饰器呢？'),true);
 assert.equal(isQuestion('那你们压缩是你们自己去写的策略，并不是说调已有的中间件。'),true);
 assert.equal(isQuestion('今天挺好的呢。'),false);
});
