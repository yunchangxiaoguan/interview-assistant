'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {openStore}=require('./knowledge.cjs'),{routeQuestion}=require('./answer-routing.cjs');
const {measureTurn,number,rankData}=require('./measure-logic.cjs'),{intent,reason}=require('./interview-reasoning.cjs');
const {inspectResume}=require('./resume-evidence.js');
const cv='工作经历\n2021.03 至 2024.06　远帆工坊　应用开发工程师\n项目经历\n项目一：岚图配件核对台\n项目背景：采购员要手动查对零件编号。\n个人职责：\n我负责配件检索，点击物料可以查看供应商凭证。\n识别模型训练由算法组负责。我没有参与模型训练。\n评测结果：在固定的 80 条人工标注样本里，前四个结果包含正确编码的有 60 条。\n项目二：云舍工单台\n个人职责：我负责派发提醒。';
const job='单位全称：黛河展馆\n岗位负责对账服务。\n第一阶段在内网试用，票据不得离开内网。\n会计拥有最终审批权，工具只提供凭证建议。\n验收关注耗时和核销差错。';
function rig(t){
 const db=openStore(':memory:');t.after(()=>db.close());
 const a=db.saveProfile({name:'虚拟甲'}).id,b=db.saveProfile({name:'虚拟乙'}).id;
 const add=(id,title,text)=>db.saveDocument({profileId:id,title,text,format:'txt',sourceFormat:'txt',sourceName:title+'.txt'});
 const doc=add(a,'工作简历',cv),jd=add(a,'已核JD：黛河展馆',job);
 const ask=(question,args={},opt={})=>routeQuestion(db,{question,profileId:a,sessionId:'s',usePersonal:true,...args},{practice:true,modelAvailable:false,...opt});
 const link=(q,r)=>({context:{profileId:a,usePersonal:true,sessionId:'s',project:r.scoped,knowledgeRevision:r.result.knowledgeRevision},previous:[{role:'user',content:q},{role:'assistant',content:r.result.answer}]});
 return {db,ask,a,b,add,doc,jd,link};
}
test('就业日期和职称同一行，无须改文档即可定位项目，保持原偏移量',()=>{
 for(const s of [cv,cv.replace('06　','06\n'),cv.replaceAll('\n','\r\n')]){
  const r=inspectResume(s);assert.deepEqual(r.projects.map(p=>[p.ordinal,p.verified]),[[1,true],[2,true]]);
  for(const p of r.projects)for(const f of p.facts)assert.equal(s.slice(f.start,f.end),f.text);
  assert.equal(r.projects[0].facts.find(x=>x.kind==='metric').owner,'team');
 }
});
test('不把未参与说成参与，不拿团队结果当个人指标，引用可定位',t=>{
 const {ask,doc,link}=rig(t),q='岚图这个页面点开以后能看到什么？',r=ask(q);
 assert.match(r.result.answer,/供应商凭证/);assert.equal(r.scoped,'岚图配件核对台');
 const next=ask('模型是你亲自训练的对吗？这个功劳可以算到你头上吧？',link(q,r));
 assert.match(next.result.answer,/没有参与模型训练/);
 for(const i of next.result.items){assert.equal(i.sourceId,doc.id);assert.equal(doc.text.slice(i.location.start,i.location.end),i.text)}
 const metric=ask('回到配件，80 条里找对了 60 条，能说整体准确率很高吗？').result;
 assert.match(metric.answer,/75%/);assert.match(metric.answer,/前4/);
 assert.doesNotMatch(ask('回到配件，80 条里找对了 59 条，能说整体准确率很高吗？').result.answer,/75%/);
});
test('人物、场次、资料关闭、版本变化和同名项目都不能借用上轮的职责',t=>{
 const {ask,link,b,a,add}=rig(t),q='岚图这个页面点开以后能看到什么？',r=ask(q),prev=link(q,r);
 const deny=y=>assert.doesNotMatch(y.result.answer,/供应商凭证|算法组负责/);
 for(const args of [{profileId:b},{usePersonal:false},{sessionId:'t'},{previous:[]}])deny(ask('点开以后下一步能看到什么？',{...prev,...args}));
 add(a,'补充工作简历',cv);deny(ask('点开以后下一步能看到什么？',prev));deny(ask(q));
});
test('离线分类器不参与联网入口，公共题和显式个人稿不被替换',t=>{
 const {ask}=rig(t);
 assert.ok(!ask('两个人同时写同一条记录，怎么保证只让一个成功？',{},{modelAvailable:true}).result.practiceType?.startsWith('reason-'));
 assert.ok(!ask('什么是 RAG？').result.practiceType?.startsWith('reason-'));
 assert.ok(!ask('点开岚图以后能看到什么？',{usePersonal:false}).result.items.some(x=>x.kind==='document'));
});
test('当轮已核岗位保留决策者和资料边界，不借用近似公司或旧版资料',t=>{
 const {ask,jd,add,a,b,link}=rig(t);
 const q='目标单位：黛河展馆，按我们给你的岗位说明，第一周打算交付什么？',r=ask(q);
 assert.match(r.result.answer,/会计拥有最终审批权/);assert.match(r.result.answer,/不.*离开内网/);
 for(const x of r.result.items){assert.equal(jd.id,x.sourceId);assert.equal(jd.text.slice(x.location.start,x.location.end),x.text)}
 const alt=q.replace('黛河展馆','黛河展馆服务公司');
 for(const y of [ask(alt),ask(q,{profileId:b}),ask(q,{usePersonal:false}),ask('不等人审核模型直接提交行吗？',link(alt,ask(alt)))])assert.doesNotMatch(y.result.answer,/会计|票据/);
 add(a,'已核岗位说明：黛河展馆',job);assert.doesNotMatch(ask(q).result.answer,/会计|票据/);
});
test('时延串并行、混合单位、口语省略及过载处理',()=>{
 assert.equal(number('四百五'),450);assert.equal(number('四百零五'),405);
 const x='最多1.2秒。接收用了100毫秒，排队用了250毫秒，两个步骤并行。还剩多少？';
 assert.match(measureTurn(x,'').answer,/950 毫秒/);
 const y='限时900毫秒，断句用四百五，检索用了一百零五，这两步串行还能用多少时间？';
 assert.match(measureTurn(y,'').answer,/345 毫秒/);assert.match(measureTurn('模型要400毫秒，不能加机器怎么办？',y).answer,/超出55/);
 assert.match(measureTurn('最多250毫秒，依次用到200毫秒和90毫秒，还剩多少？','').answer,/超出40/);
 for(const z of [x.replace('并行','部分并行'),x.replace('并行',''),x.replace('100毫秒','100块钱'),x.replace('两个步骤','这三步'),x.replace('250','-250'),y.replace('四百五','大约四百五')])assert.equal(measureTurn(z,''),undefined);
});
test('首位命中不继承前几名结果。误报按正常样本计数，单位不符或越界时拒绝推算',()=>{
 const p='前八名找对了十七条。';
 assert.match(measureTurn('那只看第一名呢？',p).answer,/不能推出/);
 assert.equal(measureTurn('那只看第一名呢？',''),undefined);
 assert.match(measureTurn('三十张正常图片有六张被误标，怎么理解？','').answer,/20%/);
 for(const s of ['十张正常图片有三十张被误标','十张正常图片有三条被误标','一百条里有三条被标红'])assert.equal(measureTurn(s,''),undefined);
 assert.equal(rankData('标注90条，前四正确的有100条。'),undefined);
});
test('技术回答须同时满足主题与意图，单个高频词不能越界',t=>{
 const {ask}=rig(t);
 for(const [q,re] of [['明明用了JSON Schema，金额为什么还会填错？',/金额/],['乐观锁如何防止并发更新丢失？',/更新行数/],['怎么避免重复提交时重复扣款？',/唯一编号/],['给一个应用加个搜索工具就算智能体了吗？',/下一步/]]){
  const r=ask(q,{usePersonal:false}).result;assert.match(r.answer,re);assert.deepEqual(r.items,[]);
 }
 assert.doesNotMatch(ask('采购订单用什么信号识别已经改过价？').result.answer,/另一批车辆/);
 assert.doesNotMatch(ask('别提技术栈，说说用户到底要干什么？').result.answer,/一套应用的技术栈/);
 assert.match(ask('你们的车辆时序原始信号怎么作为输入？').result.answer,/时间序列|信号|时序/);
});
test('训练可复现，停用分类模型仍可计算，结构检查和个人材料相互独立',()=>{
 const {samples,train}=require('./train-intent.cjs');
 assert.equal(JSON.stringify(train(samples)),JSON.stringify(require('./intent-weights.json')));
 assert.equal(intent('明明用了JSON Schema，金额为什么还会填错？'),'validity');
 const args={history:[],learned:false,getIndex(){throw Error('unexpected personal read')},getCompany(){throw Error('unexpected JD read')}};
 assert.ok(!reason({...args,question:'明明用了JSON Schema，金额为什么还会填错？'}));
 assert.match(reason({...args,question:'最多500毫秒，两步串行花了100毫秒和200毫秒，还剩多少？'}).answer,/200 毫秒/);
});
