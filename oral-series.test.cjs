'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {openStore}=require('./knowledge.cjs'), {routeQuestion,buildAnswerMessages}=require('./answer-routing.cjs');
const {resolve}=require('./oral-series.cjs'),groups=require('./series.json');
const {isDraft}=require('./spoken-response.cjs');
const q=(id,t=0)=>groups.find(g=>g.id===id).turns[t].q;
function setup(t){
 const store=openStore(':memory:');t.after(()=>store.close());
 const profileId=store.saveProfile({name:'虚构练习'}).id;
 const sessionId='lesson';
 const run=(question,previous=[],extra={},modelAvailable=false)=>{
  const context={profileId,sessionId,knowledgeRevision:store.listProfiles()[0].knowledgeRevision,usePersonal:extra.usePersonal!==false};
  return routeQuestion(store,{profileId,sessionId,context,question,previous,...extra},{modelAvailable,practice:!modelAvailable});
 };
 return {store,profileId,run};
}
test('练习 17 组、68 问，首句和追问完整，假设角色只用于明确练习',()=>{
 assert.equal(groups.length,17);
 assert.equal(new Set(groups.map(g=>g.id)).size,17);
 assert.equal(new Set(groups.flatMap(g=>g.turns.map(t=>t.q))).size,68);
 for(const group of groups){
  assert.equal(group.turns.length,4);
  for(const turn of group.turns){
   assert.match(turn.lead,/^[^。！？]{3,75}。$/);assert.ok(turn.body.length>=30&&turn.cue&&turn.q.endsWith('？'));
   assert.equal(isDraft(turn.lead+turn.body),false);
   if(group.category==='项目题')assert.equal(resolve(turn.q),undefined);
  }
 }
});
test('15 组公共练习逐轮走实际检索路由，资料开关和配置状态四种组合下逐题核对',t=>{
 const {run}=setup(t);let count=0;
 for(const usePersonal of [false,true])for(const configured of [false,true]){
  for(const g of groups.filter(g=>g.category!=='项目题')){
   const previous=[];
   for(const [index,turn] of g.turns.entries()){
    const r=run(turn.q,previous,{usePersonal},configured);
    assert.deepEqual(r.result.series,{id:g.id,index},turn.q);
    assert.equal(r.result.decision,'direct');assert.equal(r.personalContext,false);
    if(r.result.route!=='公共题库快答')assert.equal(r.result.answer,turn.lead+'\n\n'+turn.body);
    if(r.resetConversation)previous.length=0;
    previous.push({role:'user',content:r.topicQuestion});
    if(usePersonal)previous.push({role:'assistant',content:r.result.answer});
    count++;
   }
  }
 }
 assert.equal(count,240);
});
test('虚构变式覆盖 RRF、成本、投诉、部分退款、已扣款与分组排名',t=>{
 const {run}=setup(t);
 for(const [question,parent,expected] of [
  ['关键词和向量分数不可比，怎么融合？','为什么要用混合检索？',/RRF/],
  ['智能客服上线后怎么评估是否省钱？','',/真正解决/],
  ['转人工率下降但投诉率上升怎么处理？','',/人工入口/],
  ['如果同一笔订单可以多次部分退款怎么办？','',/五十元/],
  ['如果已经扣款了呢？','智能体反复调用同一个工具怎么办？',/支付单号/],
  ['SQL 如何查询每位用户最后一条订单记录？','',/ROW_NUMBER/],
  ['RAG 离线指标很好但线上效果很差怎么定位？','',/真实任务/]
 ]){
  assert.match(run(question,parent?[{role:'user',content:parent}]:[]).result.answer,expected,question);
 }
});
test('不从建议或其他场次补题意，否定、多问、数字、本人、项目设置和语言条件均不能命中示范',t=>{
 const {run}=setup(t),parent={role:'user',content:q('hybrid')};
 for(const question of ['你们怎么证明智能客服给你们省了多少钱？','SQL 找每人最近的三笔订单','不要用排名，混合检索的两路分数怎么融合？','智能体不允许重试，怎么处理循环？','你们当时退款成功率是多少？','请用英文回答，'+q('value'),q('value')+'还有成本提高了怎么办？','只用十个字回答，'+q('loop')]){
  assert.equal(run(question,[parent]).result.series,undefined,question);
 }
 for(const history of [[],[{...parent,role:'assistant'}],[{...parent,personal:true}],[parent,{role:'user',content:q('sql')}]])
  assert.equal(run(q('hybrid',1),history).result.series,undefined);
 for(const extra of [{sessionId:'other',context:{sessionId:'lesson'}},{context:{profileId:'other'}},{context:{knowledgeRevision:-1}},{conditions:{technologyVersion:'v5'}}])
  assert.equal(run(q('hybrid',1),[parent],extra).result.series,undefined);
 assert.equal(run(q('value'),[{role:'user',content:'接下来只用英文回答。'}]).result.series,undefined);
 assert.equal(run(q('refund'),[],{conditions:{project:'项目甲'}}).result.series,undefined);
 assert.doesNotMatch(run('你们当时的成功率是多少？',[{role:'user',content:q('refund')}]).result.answer,/\d+%|五十元/);
});
test('同题个人原稿优先，关闭后不查私有来源',t=>{
 const {store,profileId,run}=setup(t),question=q('value'),answer='我会先查看已经结案的售后工单。';
 store.saveQA({profileId,question,answer});
 assert.equal(run(question).result.answer,answer);
 store.search=()=>assert.fail('private read');
 assert.equal(run(question,[],{usePersonal:false}).result.series.id,'value');
});
test('自由问答带入按题型的生成要求，不调用云端',t=>{
 const {run}=setup(t);
 for(const [question,focus] of [['业务验收中如何核算新服务的成本？',/返工与维护/],['新服务变慢怎样排查？',/一条请求/],['如何手写 Python 归并排序代码？',/最小测试/]]){
  assert.match(buildAnswerMessages(run(question,[],{},true))[0].content,focus);
 }
});
test('分块边界与短停顿内的比较条件一起答，快速独立问题仍可分开',t=>{
 const {QuestionCollector}=require('./questions.js');
 const {run}=setup(t);
 const pair=(first,second)=>{
  const collector=new QuestionCollector({now:()=>0});
  function add(segmentId,text,when){collector.accept({segmentId,source:'system',text,isFinal:true,revision:1},when);}
  add('a',first,0);
  assert.ok(collector.waitMs(300)>0);
  add('b',second,300);
  return [collector.flush(1000),collector.flush(1700)];
 };
 const a='切文档的时候怎么取边界？',b='这个块长度的理由呢，怎么和另一档长度比较效果？';
 const [whole,rest]=pair(a,b);
 assert.equal(whole,a+' '+b);
 assert.equal(rest,null);
 const answer=run(whole).result.answer;
 for(const token of ['标题','太短','太长','同一批问题','耗时'])assert.ok(answer.includes(token));
 const other='你们用了什么数据库？';
 assert.deepEqual(pair(a,other),[a,other]);
 assert.match(pair('你们为什么用了 Redis？','不对，我是说为什么没用 Redis。')[0],/没用 Redis/);
});
