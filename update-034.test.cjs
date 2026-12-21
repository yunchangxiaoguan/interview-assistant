'use strict';
const {openStore}=require('./knowledge.cjs'),{routeQuestion}=require('./answer-routing.cjs');
const assert=require('node:assert/strict'),test=require('node:test');
const {operatingState}=require('./case-context.cjs');
function setup(t){
 const db=openStore(':memory:');t.after(()=>db.close());
 const id=db.saveProfile({name:'虚构甲'}).id,second=db.saveProfile({name:'虚构乙'}).id;
 const text='项目经历\n项目一：玉兰油料核价台\n项目背景：核价员需要查找历史报价。\n个人职责：\n我负责牌号对应，点击报价可以查看原始发票和采购单价。\n我没有参与报税接口开发。\n项目二：远航仪表记录簿\n个人职责：我负责趋势摘要。';
 const doc=db.saveDocument({profileId:id,title:'工作简历',text,format:'txt'});
 const ask=(question,rest={})=>routeQuestion(db,{profileId:id,sessionId:'A',usePersonal:true,question,...rest},{practice:true,modelAvailable:false});
 const next=r=>({previous:[{role:'user',content:r.question,personal:r.personalContext}],context:{profileId:id,sessionId:'A',usePersonal:true,project:r.scoped,knowledgeRevision:r.result.knowledgeRevision}});
 return {id,second,ask,next,doc};
}
test('分开核对动作和对象，不能把同一接口、另一项目或关闭资料当成明确否定',t=>{
 const {ask,second,next,doc}=setup(t);
 const ctx=next(ask('玉兰这个页面点开以后能看到什么？')),q='报税接口也是你亲自开发的对吗？';
 const a=ask(q,ctx).result;
 assert.match(a.answer,/我没有参与报税接口开发/);
 for(const c of a.items){assert.equal(doc.id,c.sourceId);assert.equal(doc.text.slice(c.location.start,c.location.end),c.text)}
 for(const cond of [{profileId:second},{sessionId:'B'},{usePersonal:false}]){
   assert.doesNotMatch(ask(q,{...ctx,...cond}).result.answer,/我没有参与报税接口开发|负责牌号/);
 }
 for(const s of [q.replace('报税','核销'),q.replace('开发','测试'),'换到远航仪表记录簿，'+q]){
   assert.notEqual(ask(s,ctx).result.practiceType,'reason-ownership');
 }
});
test('职责连问举例只讲同一段一次，证据保持原样',t=>{
 const {ask}=setup(t);
 const r=ask('你在玉兰油料核价台具体负责什么？用核价员的例子给我介绍一下。').result;
 assert.equal(r.answer.split('牌号对应').length,2);assert.match(r.answer,/点击报价/);assert.ok(r.items.length);
});
test('进程约束只接同人同场的缓存话题，不能从助手建议推导',t=>{
 const {ask,second,next}=setup(t);
 const ctx=next(ask('数据不多用 Redis 图什么？')),q='要是只启动一个应用进程呢？';
 assert.match(ask(q,ctx).result.answer,/本地缓存.*重启.*共享/);
 for(const cond of [{profileId:second},{sessionId:'新场次'},{previous:[{role:'assistant',content:'Redis 缓存'}]}])assert.notEqual(ask(q,{...ctx,...cond}).result.practiceType,'cache-local');
 assert.doesNotMatch(ask('几百条数据为什么还需要 Redis？').result.answer,/MySQL/);
});
test('同一个库存先处理并发争抢，已扣减只重试通知，不能借此断言历史实现',t=>{
 const {ask}=setup(t);
 const q='库存只剩一份，两人并发下单，怎么避免超卖？';
 assert.match(ask(q,{usePersonal:false}).result.answer,/大于零.*一行.*零行.*唯一/);
 assert.match(ask('库存已经扣了，短信没收到，能不能重发通知？',{usePersonal:false}).result.answer,/不再扣库存.*回执.*重试/);
 assert.equal(operatingState('你们当时怎么解决库存超卖的？',''),undefined);
 assert.notEqual(operatingState('怎么释放过期座位来避免超卖？','')?.tag,'limited-stock');
});
test('新旧规定冲突要确认适用范围，调换结论后也不能用日期直接拍板',t=>{
 const {ask}=setup(t);
 for(const [a,b,expected] of [['允许','禁止','在规定范围内可以'],['禁止','允许','不允许这样做']]){
  const q='新通知说'+a+'，原手册说'+b+'，有矛盾，应该按哪个执行？';
  const r=ask(q,{usePersonal:false}).result;assert.match(r.answer,/生效.*替代.*核实/);assert.ok(r.answer.includes(expected));
 }
 assert.notEqual(operatingState('手册和通知矛盾，能把客户资料外发吗？','')?.tag,'policy-conflict');
});
