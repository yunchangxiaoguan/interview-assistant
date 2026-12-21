'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {routeQuestion}=require('./answer-routing.cjs');
const {openStore}=require('./knowledge.cjs');
const {plan}=require('./decision-guide.cjs');
const {buildMessages}=require('./providers.cjs');
const {inspectResume}=require('./resume-evidence.js');
const text='项目经历\n项目一：沙洲图书系统 2024.01-2024.06\n项目背景：系统先查 Redis 缓存，未命中时用 BM25 匹配 FAQ，从 MySQL 查标准答案后写回 Redis，仍无匹配再走 RAG。\n技术栈：Redis、BM25、MySQL\n项目成果：积累知识 3600 条。\n• 缓存命中率约 42%。';
const split='项目经历\n光栅图书导览\n验证版 | 2023.08-2023.10\n项目背景 为小型图书馆分流查询。我负责检索接口的实现。\n1. 使用索引分区。\n2. 使用队列更新。';
function setup(t,content){
 const db=openStore(':memory:');t.after(()=>db.close());
 const a=db.saveProfile({name:'练习甲'}).id,b=db.saveProfile({name:'练习乙'}).id;
 const add=text=>db.saveDocument({profileId:a,title:'简历',text});
 if(content)add(content);
 function ask(question,rest={},opts={}){
   return routeQuestion(db,{profileId:a,sessionId:'one',question,...rest},{spoken:true,practice:true,modelAvailable:false,...opts}).result;
 }
 const previous=(question,project=null)=>({previous:[{role:'user',content:question}],context:{profileId:a,sessionId:'one',project,usePersonal:true,knowledgeRevision:db.listProfiles().find(p=>p.id===a).knowledgeRevision}});
 return {a,b,db,ask,previous,add};
}
test('小规模先说可以直接查和重复量的区别，换措辞也能答',t=>{
 const {ask}=setup(t);
 for(const q of ['知识库规模小，为什么还上 Redis？','几百条就配 Redis，值得吗？','资料这么少，为什么还要缓存呢？','数据不多用 Redis 图什么？']){
   const a=ask(q);assert.match(a.answer,/直接查数据库[\s\S]*咨询[\s\S]*按键[\s\S]*本地缓存/);assert.equal(a.items.length,0);
 }
});
test('同一项目按真实处理顺序回答，并给出可定位的条数，不能把命中算一次模型调用',t=>{
 const {ask}=setup(t,text);
 const a=ask('第一个项目数据这么少为什么还上 Redis？');
 assert.match(a.answer,/3600条[\s\S]*BM25[\s\S]*MySQL[\s\S]*写回 Redis[\s\S]*一次大模型/);
 assert.doesNotMatch(a.answer,/42%|电商/);
 assert.equal(a.items.length,3);
 for(const item of a.items)assert.equal(text.slice(item.location.start,item.location.end),item.text);
});
test('命中率分子、分母、观察窗口和成本不能混算，滤掉预期值',t=>{
 const q='你们第一个项目缓存命中率怎么测？';
 const {ask}=setup(t,text);
 assert.match(ask(q).answer,/42%[\s\S]*时间窗口[\s\S]*除以[\s\S]*费用/);
 assert.doesNotMatch(setup(t,text.replace('缓存命中率约','目标缓存命中率约')).ask(q).answer,/42%/);
});
test('分开问单进程、重复少、失效、近义和成本',t=>{
 const {ask,previous}=setup(t);
 const turn=previous('缓存值得用 Redis 吗？');
 for(const [q,re] of [['单机呢？',/本地缓存[\s\S]*网络/],['如果问题都不重复呢？',/先不用/],['那知识更新了呢？',/知识版本/],['换个说法还可以吗？',/不一定能命中/],['命中率怎么算？',/除以/]])assert.match(ask(q,turn).answer,re);
 const long=ask('数据不大，Redis 和本地缓存怎么选，收益怎么证明？').answer;
 assert.match(long,/直接查库[\s\S]*进程[\s\S]*时间窗口/);
});
test('隔离配置变更和助手建议，否定、算法和不同子系统不沿用缓存',t=>{
 const {ask,b,previous,add}=setup(t);
 const turn=previous('Redis 缓存怎么选？');
 for(const v of [{profileId:b},{sessionId:'two'},{usePersonal:false},{previous:[{role:'assistant',content:'Redis 怎么用？'}]}])assert.notEqual(ask('单机呢？',{...turn,...v}).practiceType,'cache-local');
 add(text);assert.notEqual(ask('单机呢？',turn).practiceType,'cache-local');
 for(const q of ['不是问缓存，是问审批','用 Redis 作分布式锁有什么问题','KV Cache 是什么','怎么度量 RNN 的准确率？','缓存穿透如何解决','那向量模型怎么选？'])assert.equal(plan(q,turn.previous),undefined);
});
test('关闭资料、另一人、明确第二个项目都不借用第一个项目的证据',t=>{
 const {ask,b}=setup(t,text+'\n项目二：白沙报名平台 2023.08-2023.09\n技术栈：Python、SQLite\n个人职责：我负责报名表。');
 const q='第一个项目数据量很小为什么选 Redis？';
 for(const r of [ask(q,{profileId:b}),ask(q,{usePersonal:false}),ask(q.replace('第一个','第二个'))]){
  assert.doesNotMatch(r.answer,/3600条|沙洲图书系统|42%/);
  assert.ok(r.items.every(i=>!i.text.includes('3600')));
 }
});
test('选型比较回到简单替代方案和具体代价',t=>{
 const {ask}=setup(t);
 for(const [q,re] of [['直接调 API 不行吗，为何还要用 MCP？',/普通 API[\s\S]*宿主/],['为什么不用固定的工作流还要 Agent？',/固定[\s\S]*权限/],['用普通函数就够了，为何选 LangGraph？',/暂停[\s\S]*函数/],['直接用关键词为什么还要混合检索？',/编号[\s\S]*向量/],['为什么用 Skill 不直接写提示词？',/规范[\s\S]*误触发/],['Redis 和 MySQL 有什么区别？',/事务[\s\S]*内存/]])assert.match(ask(q).answer,re);
});
test('分行标题和副标题定位到原文，验证版不变成投产事实',t=>{
 const {ask}=setup(t,split);
 const p=inspectResume(split).projects[0];
 assert.ok(p.verified&&p.split);
 assert.equal(p.facts.filter(f=>f.owner==='person').length,1);
 assert.ok(p.facts.every(f=>split.slice(f.start,f.end)===f.text));
 const a=ask('请先做个自我介绍');
 assert.match(a.answer,/光栅图书导览[\s\S]*验证/);
 assert.doesNotMatch(a.answer,/已经上线/);
 const team=inspectResume(split.replace('我负责','同事负责')).projects[0];
 assert.ok(team.facts.every(f=>f.owner!=='person'));
});
test('算法经历的追问不能把应用调用冒充训练经历',t=>{
 const {ask,previous}=setup(t,split),q='算法岗位有机器学习项目经历吗？';
 assert.match(ask(q).answer,/没有足够依据/);
 assert.match(ask('可以详细描述一下吗？',previous(q)).answer,/标注数据/);
 assert.doesNotMatch(ask('项目里有实际案例吗？',previous(q)).answer,/我做过训练|我微调了/);
});
test('精确确认的个人答案只在本人对应问法和条件下生效',t=>{
 const {a,b,db,ask}=setup(t);
 const question='你目前在职吗？',alias='你已经离职了吗？',answer='我在做交接，等周五确认。';
 db.saveQA({profileId:a,question,answer,aliases:[alias],aliasesConfirmed:true});
 assert.equal(ask(question).answer,answer);assert.equal(ask(alias).answer,answer);
 for(const r of [ask('你的期望薪资是多少？'),ask(alias,{profileId:b}),ask(alias,{usePersonal:false}),ask(alias,{conditions:{technologyVersion:'未知'}})])assert.doesNotMatch(r.answer,/等周五确认/);
 assert.doesNotMatch(ask(alias,{profileId:b}).answer,/【|我已经离职|我目前还在职/);
});
test('模型消息只对选型问题加上对应说明，不把 Redis 说明带给其他题',()=>{
 assert.match(buildMessages({question:'知识条数很少为什么还用 Redis？'})[0].content,/直查[\s\S]*跳过一次匹配/);
 assert.doesNotMatch(buildMessages({question:'怎么实现视频流处理？'})[0].content,/跳过一次匹配/);
});

test('撤回权限、没有复用和账单相同命中次数分开解释',t=>{
 const {ask}=setup(t);
 assert.match(ask('角色权限被撤掉以后 Redis 还能读吗？').answer,/身份[\s\S]*失效[\s\S]*拒绝/);
 assert.match(ask('输入内容全不同，缓存还有价值吗？').answer,/先不用/);
 assert.match(ask('命中率一样，缓存为什么不省钱？').answer,/向量[\s\S]*生成费用/);
});
test('多人共用屏幕无退出事件不能靠超时隔离，虚假自动化主张不代认',t=>{
 const {ask}=setup(t);
 assert.match(ask('共享终端直接换人，怎么隔离会话？').answer,/清屏[\s\S]*超时[\s\S]*迟到|清屏[\s\S]*迟到[\s\S]*超时/);
 assert.match(ask('你们已经自动审批了对吧？').answer,/不能确认/);
});
test('通用取舍和个人收益分开答，有无本人证据及换人时分别处理',t=>{
 const {ask,a,b,db}=setup(t);
 const q='为什么不用固定工作流而用智能体？',amount='你本人的工时节省了多少？';
 const both=q+amount;
 assert.match(ask(both).answer,/工作流[\s\S]*工时/);
 const answer='我在排班核查上节省了半天，两份计时表可对照。';
 db.saveQA({profileId:a,question:amount,answer});
 assert.ok(ask(both).answer.includes(answer));
 assert.ok(ask(amount+q).answer.startsWith(answer));
 for(const opt of [{profileId:b},{usePersonal:false}])assert.doesNotMatch(ask(both,opt).answer,/两份计时表/);
});