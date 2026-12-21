'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {inspectResume}=require('./resume-evidence.js');
const {explainTurn}=require('./explain-turn.cjs');
const {moduleExample}=require('./evidence-answer.cjs');
const {companyTarget}=require('./business-response.cjs');
const {routeQuestion}=require('./answer-routing.cjs'),{openStore}=require('./knowledge.cjs');
const text=['个人简历','项目经历','01   Archive｜馆藏编目 2025.03-2025.10','项目背景：馆内书目去重。','技术栈：Python','个人职责：',
 '• 编目校验：设计开放目录的合并检查。','• 搜索增强：团队负责文档排序。','• 检索入口：规划查询能力。','• 操作审计：计划接入日志。','• 预警中心：建立提醒，尚未上线。','• 引文：未参与算法开发。',
 '项目成果：一致率目标≥98%。','▍ 教育经历 E D U C A T I O N','个人职责：构建虚构作业流程。'].join('\r\n');
test('dated numbered projects retain spans and do not assign team, planned, denied or school work',()=>{
 const ix=inspectResume(text),p=ix.projects[0];
 assert.ok(p.verified);assert.equal(p.name,'Archive｜馆藏编目');
 assert.deepEqual(p.facts.filter(f=>f.owner==='person').map(f=>f.topic),['编目校验']);
 assert.equal(p.facts.filter(f=>f.kind==='metric'&&!f.excluded).length,0);
 const res=moduleExample('做个简单的自我介绍吧',[],null,{...ix,doc:{text,id:'demo',revision:1,title:'个人简历'}});
 assert.ok(res.items.every(f=>text.slice(f.location.start,f.location.end)===f.text));
 assert.match(res.answer,/合并检查/);assert.doesNotMatch(res.answer,/提醒|排序|作业|98%|接入日志/);
 assert.equal(moduleExample('你独立完成了哪些项目',[],null,ix),undefined);
});
test('two domains in one technical request, no hidden experience needed',()=>{
 const r=explainTurn('向量召回以后为什么还要精排？工具的 JSON 可以解析就能直接调用吗？');
 assert.match(r.answer,/找不回来/);assert.match(r.answer,/授权/);assert.equal(r.personal,false);
 assert.equal(explainTurn('我之前的薪资是多少'),undefined);
 assert.equal(explainTurn('一句话解释 GRU 和 LSTM 的差别'),undefined);
});
test('a narrower followup uses only the prior relevant turn',()=>{
 const q='那要如何通知执行端呢？';
 const t='用户取消一个异步任务怎么办';
 assert.equal(explainTurn(q,[{role:'assistant',content:t}]),undefined);
 assert.match(explainTurn(q,[{role:'user',content:t}]).answer,/取消标记/);
 assert.equal(explainTurn(q,[{role:'user',content:t},{role:'user',content:'我们公司怎样'}]),undefined);
});
test('employer boundaries respect complete names and conflicts',()=>{
 const names=['松林图书','松林图书馆'];
 assert.equal(companyTarget('应聘松林图书馆的文献开发岗。',names),'松林图书馆');
 assert.equal(companyTarget('应聘松林图书馆的文献开发岗。',names.slice(0,1)),undefined);
 assert.equal(companyTarget('应聘松林图书馆时，岗位要求是什么？',names),'松林图书馆');
 assert.equal(companyTarget('改谈松林图书馆，目标公司：松林图书。',names),undefined);
});
test('disabled or changed profiles never inherit the project example',()=>{
 const db=openStore(':memory:');
 try{
 const a=db.saveProfile({name:'甲'}),b=db.saveProfile({name:'乙'});
 db.saveDocument({profileId:a.id,title:'个人简历',text});
 const ask=(profileId,usePersonal,question,extra={})=>routeQuestion(db,{profileId,usePersonal,question,sessionId:'x',...extra},{modelAvailable:false,spoken:true});
 const r=ask(a.id,true,'先做个自我介绍');
 assert.match(r.result.answer,/合并检查/);
 for(const [pid,enable] of [[b.id,true],[a.id,false]]) {
 const extra={context:{sessionId:'x',profileId:a.id,usePersonal:true,knowledgeRevision:r.result.knowledgeRevision,project:r.scoped},previous:[{role:'user',personal:true,content:'举个项目例子'}]};
 const t=ask(pid,enable,'先做个自我介绍',extra);
 assert.doesNotMatch(t.result.answer,/合并检查|编目/);
 assert.ok(t.result.items.every(x=>x.sourceId.startsWith('common:')));}
 }finally{db.close()}
});
test('permission and trust plans keep data and responsibility separate',()=>{
 const r=explainTurn('工具执行权限和文档可见范围如何设置？');
 assert.match(r.answer,/用户、租户/);assert.match(r.answer,/执行端/);
 assert.match(explainTurn('如何让客户信任模型？').answer,/客户留出/);
 assert.equal(explainTurn('我在这份工作里做过多少项目'),undefined);
});
