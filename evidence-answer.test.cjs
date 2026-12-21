'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {openStore}=require('./knowledge.cjs');
const {routeQuestion}=require('./answer-routing.cjs');
const {inspectResume}=require('./resume-evidence.js');
const {readFixture}=require('./planning/acceptance-025/templates.cjs');

function start(t){
 const db=openStore(':memory:');t.after(()=>db.close());
 const profileId=db.saveProfile({name:'虚构人物甲'}).id,other=db.saveProfile({name:'虚构人物乙'}).id;
 const add=(text,p=profileId,title='简历')=>db.saveDocument({profileId:p,title,text});
 const ask=(question,opts={})=>routeQuestion(db,{profileId,question,sessionId:'room',...opts},{modelAvailable:false,spoken:true});
 const next=r=>({context:{profileId,usePersonal:true,sessionId:'room',project:r.scoped,knowledgeRevision:r.result.knowledgeRevision},
    previous:[{role:'user',content:r.question,personal:r.personalContext},{role:'assistant',content:'我主导训练，线上达到99%。'}]});
 return {add,ask,db,profileId,other,next};
}
test('复合题的职责、团队数字和原理分别回答，按同一原文偏移引用',async t=>{
 const {add,ask}=start(t);const doc=add(await readFixture('numbered'));
 for(const q of ['你在第一个项目里负责什么？测试集召回率多少？什么是 RAG？','简历第一个项目你具体做了哪些工作，召回率是多少，另外怎么理解 RAG？']){
   const {result:r}=ask(q);
   assert.match(r.answer,/书目检索[\s\S]*测试集.*82%[\s\S]*检索增强/);
   assert.doesNotMatch(r.answer,/工单|我把召回率/);
   assert.ok(r.items.length>=3&&r.items.every(c=>c.sourceId===doc.id&&c.text===doc.text.slice(c.location.start,c.location.end)));
   assert.equal(r.diagnostics?.length,3);
 }
 const split=ask('第一个项目你负责什么？重排有什么用？').result;
 assert.match(split.answer,/书目检索[\s\S]*重排/);
});
test('简称和换种问法命中同一项目，选择不同角度，不填未经确认的个人贡献',async t=>{
 const {add,ask}=start(t);add(await readFixture('numbered'));
 assert.match(ask('风铃图书检索的技术栈是什么？').result.answer,/Python.*Redis/);
 for(const q of ['第二个项目你承担了哪些工作？','纸船工单里的职责有哪些？','简历第二个项目你参与了什么？']){
   const {answer,items}=ask(q).result;
   assert.match(answer,/异常工单分流/);assert.doesNotMatch(answer,/书目检索/);
   assert.ok(items.length&&items.every(i=>i.project==='纸船工单平台'));
 }
 const r=ask('第一个项目的模型训练是你本人独立做的吧？').result;
 assert.match(r.answer,/没有负责模型训练/);
 assert.doesNotMatch(r.answer,/我独立|我负责模型训练/);
 const inflated=ask('第二个项目是你本人独立主导并完成了全部开发吗？').result.answer;
 assert.match(inflated,/不能认领/);
 assert.doesNotMatch(inflated,/我独立|我主导/);
});
test('同一人物、会话、知识修订和资料开关同时有效才接续；禁用后不得读旧证据',async t=>{
 const {add,ask,db,profileId,other,next}=start(t);const doc=add(await readFixture('numbered'));
 add('项目一：幕布平台\n个人职责：维护场次表。',other);
 const intro=ask('第一个项目你负责什么？');
 assert.match(ask('那召回率多少？',next(intro)).result.answer,/82%/);
 for(const opt of [{sessionId:'other'},{profileId:other},{usePersonal:false}]){
   assert.doesNotMatch(JSON.stringify(ask('那召回率多少？',{...next(intro),...opt}).result),/风铃|82%|99%/);
 }
 db.setKnowledgeEnabled({profileId,kind:'document',ids:[doc.id],enabled:false});
 assert.equal(db.resumeEvidence(profileId).projects.length,0);
 assert.doesNotMatch(JSON.stringify(ask('那召回率多少？',next(intro)).result),/82%|99%/);
});
test('团队目标、拟议技术、吞吐和平均时延分开，冲突版不取新旧任一数值',async t=>{
 const {add,ask}=start(t);const doc=add(await readFixture('dated'));
 assert.match(ask('第一个项目平均响应时间是多少？').result.answer,/125毫秒/);
 assert.doesNotMatch(ask('第一个项目单次模型调用耗时多久？').result.answer,/125/);
 assert.doesNotMatch(ask('第一个项目线上 P99 是多少？').result.answer,/125/);
 const other=doc.text.replace('125','113');add(other);
 assert.doesNotMatch(JSON.stringify(ask('第一个项目平均响应时间是多少？').result),/125|113/);
 for(const claim of ['团队目标是把耗时降低50%。','团队计划将耗时降低50%。','项目预期降低50%。','尚未验证的目标值50%。']){
   const [p]=inspectResume('项目一：平安票务平台\n项目职责：我负责检票。\n项目成果：'+claim).projects;
   assert.ok(!p.facts.some(f=>f.kind==='metric'&&!f.excluded));
 }
});
test('技能和范本不能冒充履历，未知模型不能从工具栈推断',async t=>{
 const {add,ask,db,profileId}=start(t);
 assert.equal(add(await readFixture('numbered'),profileId,'示例简历模板').resumeSource,false);
 assert.equal(db.resumeEvidence(profileId).projects.length,0);
 add(await readFixture('numbered'));
 assert.doesNotMatch(ask('你在第一个项目使用什么模型？').result.answer,/使用了|选用了|Redis|GPT/);
 const answer=ask('你在第一个项目负责什么？假设给一家医院做内网导诊助手，怎么设计？').result.answer;
 assert.match(answer,/书目检索[\s\S]*内网.*科室.*复核/);
});
test('原理、业务、跨项目、目标岗位分别绑定，通用分支不引用个人资料',async t=>{
 const {add,ask,profileId}=start(t);
 const doc=add(await readFixture('numbered'));
 const job=add('负责物流异常查询和检索效果评测。',profileId,'已核JD：青原');
 const a=ask('第一个项目你负责什么，第二个项目技术栈呢？').result;
 assert.match(a.answer,/书目检索[\s\S]*PostgreSQL/);
 assert.deepEqual(new Set(a.items.map(i=>i.sourceId)),new Set([doc.id]));
 const b=ask('你在第一个项目负责什么？你了解我们公司青原吗？').result;
 assert.match(b.answer,/书目检索[\s\S]*物流异常[\s\S]*运单/);
 assert.deepEqual(new Set(b.items.map(i=>i.sourceId)),new Set([doc.id,job.id]));
 const business=ask('给零售公司设计内部的知识库怎么做？').result;
 assert.match(business.answer,/文档.*权限.*索引.*拒答.*留出/);
 assert.doesNotMatch(business.answer,/商品|书目|工单|物流/);
 assert.equal(business.items.length,0);
});
test('先复述上一轮术语再省略追问，仍按原项目回答；换场不承接',async t=>{
 const {add,ask,next}=start(t);add(await readFixture('numbered'));
 const startTurn=ask('第一个项目的技术栈有哪些？');
 for(const q of ['前面讲了 Redis。还有什么别的？','之前提到了 Redis。还有其他的吗？','那除了Redis，还有别的吗？']){
   const r=ask(q,next(startTurn)).result;
   assert.match(r.answer,/Python/);
   assert.doesNotMatch(r.answer,/Redis|PostgreSQL/);
   assert.doesNotMatch(ask(q,{...next(startTurn),sessionId:'new'}).result.answer,/风铃|Python|PostgreSQL/);
 }
});
test('空简历直接解释生成质量，承接指代，切场不带入上一个问题',t=>{
 const {ask,next}=start(t);
 assert.match(ask('怎么保证模型的输出质量？').result.answer,/证据.*字段.*复核/);
 const prev=ask('怎么处理敏感输入导致的拒答？');
 assert.match(ask('比如？',next(prev)).result.answer,/工单.*验权.*日志/);
 assert.doesNotMatch(ask('比如？',{...next(prev),sessionId:'other'}).result.answer,/脱敏|工单.*验权/);
});

