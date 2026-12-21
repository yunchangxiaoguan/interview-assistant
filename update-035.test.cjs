'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {openStore}=require('./knowledge.cjs'),{routeQuestion}=require('./answer-routing.cjs');
const {measureTurn}=require('./measure-logic.cjs'),{operatingState}=require('./case-context.cjs');
const {plan}=require('./decision-guide.cjs');
test('重新训练与原始模型分工，改变动作后不得继续代答',t=>{
 const db=openStore(':memory:');t.after(()=>db.close());
 const profileId=db.saveProfile({name:'模拟'}).id;
 const text='项目经历\n项目一：纸藤彩印工作台\n个人职责：我负责样稿查询，点击样稿可以查看对应的文件。\n印刷模型训练由第三方负责。我没有参与模型训练。';
 db.saveDocument({profileId,title:'工作简历',text,format:'txt'});
 const ask=(question,args={})=>routeQuestion(db,{profileId,sessionId:'s',question,...args},{practice:true,modelAvailable:false});
 const a=ask('纸藤这个页面点开以后能看到什么？');
 const ctx={context:{profileId,sessionId:'s',knowledgeRevision:a.result.knowledgeRevision,project:a.scoped,usePersonal:true},previous:[{role:'user',content:a.question}]};
 const q='我理解你是把整套印刷模型重新训练了一遍，对吧？这个成果能算在你头上吧？';
 assert.match(ask(q,ctx).result.answer,/没有参与模型训练/);
 assert.doesNotMatch(ask(q.replace('训练','部署'),ctx).result.answer,/没有参与模型训练/);
});
test('答响应时限同时检查单位和完整性，办结率不能用候选比例代替',()=>{
 const q='业务要求 2.1 秒内给建议，查资料 190 毫秒，查历史 700 毫秒，两个并行，后面还有多久？';
 assert.match(measureTurn(q,'').answer,/1400 毫秒/);
 assert.equal(measureTurn(q.replace('190 毫秒','190'),'')?.answer,undefined);
 assert.equal(measureTurn(q.replace('并行','部分并行'),'')?.answer,undefined);
 const r=measureTurn('260条有208条命中，这是办结率吗？','',{text:'在260条人工标注的工序中，前3个候选包含正确工序的有208条。'});
 assert.match(r.answer,/80%.*办结率.*受理总单数.*分母/);
});
test('精确标识符检索与语义说明分工，上一问缓存只接有效条件',()=>{
 assert.match(operatingState('物料号相差一位，只用语义相似能区分吗？','').text,/精确匹配.*前导零/);
 assert.equal(operatingState('你们当时用过向量比较编号相似度吗？',''),undefined);
 assert.ok(plan('那如果第二个应用实例都不存在呢？',[{role:'user',content:'Redis 缓存有什么用'}]).angles.includes('local'));
 assert.equal(plan('那如果第二个应用实例都不存在呢？',[]),undefined);
});
test('通知追问可以接库存，换成钱或同时有两个对象必须断开',()=>{
 const last='仓库最后一件库存怎么防超卖？',q='货扣过了，用户没收到短信，怎么重发？';
 assert.match(operatingState(q,last).text,/不再扣库存/);
 for(const [a,b] of [[q,''],[q,last+'报名名额'],[q.replace('货','钱'),last],['换个问题，'+q,last]]){
   assert.notEqual(operatingState(a,b)?.tag,'notify-only');
 }
});
