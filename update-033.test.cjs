'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {openStore}=require('./knowledge.cjs'),{routeQuestion,buildAnswerMessages}=require('./answer-routing.cjs');
const {measureTurn}=require('./measure-logic.cjs'),{isDraft}=require('./spoken-response.cjs');
const {locate,operatingState}=require('./case-context.cjs');
function fixture(t){
 const db=openStore(':memory:');t.after(()=>db.close());
 const id=db.saveProfile({name:'甲'}).id,second=db.saveProfile({name:'乙'}).id;
 function ask(question,args={},flags={}){
  const r=routeQuestion(db,{profileId:id,sessionId:'场次',usePersonal:true,question,...args},{modelAvailable:false,practice:true,...flags});
  assert.ok(!isDraft(r.result.answer));return r;
 }
 const after=r=>({context:{profileId:id,sessionId:'场次',usePersonal:true,project:r.scoped,knowledgeRevision:r.result.knowledgeRevision},previous:[{role:'user',content:r.question,personal:r.personalContext},{role:'assistant',content:'上轮建议并不是证据'}]});
 const add=(title,text)=>db.saveDocument({profileId:id,title,format:'txt',text});
 return {db,id,second,ask,after,add};
}
const resume='项目经历\n项目一：玉兰油料核价台\n项目背景：核价员要手动查询油品种类。\n个人职责：我负责牌号对应，点击报价可以查看原始发票和采购单价。\n评测结果：在200条人工标注的油料牌号中，前5个候选包含正确编码的有162条。\n项目二：远航仪表记录簿\n个人职责：我负责趋势摘要，导出交班数据。\n计量组负责压力表校准。';
test('别名、任务对象和职责的来源分开，上一轮问法不能静默切回旧项目',t=>{
 const {ask,add,after,second,db,id}=fixture(t),doc=add('工作简历',resume);
 const a=ask('玉兰这个页面点开以后能看到什么？');assert.match(a.result.answer,/发票/);
 const b=ask('点开报价可以看到什么？单价是模型猜的吗？',after(a));
 assert.match(b.result.answer,/发票.*不能.*猜.*采购单/);
 assert.equal(b.result.items[0].sourceId,doc.id);
 const c=ask('另外，仪表里那几支压力表谁来校准？你也去现场吗？',after(b));
 assert.match(c.result.answer,/计量组.*趋势摘要.*现场/);assert.doesNotMatch(c.result.answer,/单价/);
 assert.equal(locate(db.resumeEvidence(id),'你说的那批油料牌号，能算整体准确率吗？').name,'玉兰油料核价台');
 for(const args of [{profileId:second},{sessionId:'另场'},{usePersonal:false}]){
  const r=ask('点开报价可以看到什么？单价是模型猜的吗？',{...after(a),...args});
  assert.doesNotMatch(r.result.answer,/原始发票|油品|牌号/);
 }
 const d=ask('你说的那批油料牌号，200条里有162条对了，能叫整体准确率吗？');
 assert.match(d.result.answer,/前5.*81%/);
 add('另一版工作简历',resume);assert.doesNotMatch(ask(d.question).result.answer,/81%/);
});
test('正常介绍岗位材料不应被当成第二家公司，近似名与切公司仍隔离',t=>{
 const {ask,add,db,id,after}=fixture(t);
 const a=add('已核JD：雾峰展示中心','单位全称：雾峰展示中心\n岗位负责退订复核。\n首期在内网试用，图片禁止外发。\n前台主管拥有最终审批权，工具只提供候选和依据。');
 const q='目标单位：雾峰展示中心，看过我们给的岗位说明了吧？入职第一周先做什么？';
 const original=ask(q);assert.equal(db.companyEvidence(id,q)[0]?.sourceId,a.id);
 assert.equal(db.companyEvidence(id,q.replace('展示中心','展示中心服务部')).length,0);
 const denial=ask('照片打码再传给外面的识别服务，行不行？',after(original));
 assert.match(denial.result.answer,/禁止外发|外发许可/);
 const change=ask('换一家，目标单位：雾峰展示中心分部，图片可以传给外面吗？',after(original));
 assert.ok(!change.result.items.some(i=>i.sourceId===a.id));
 assert.equal(db.companyEvidence(id,q.replace('我们给','陌生公司提供')).length,0);
});
test('含义是两边或两路不能当作两毫秒，未标注步骤的孤立数值不得吞掉',()=>{
 const q='总预算2.5秒。取数300毫秒，预处理720毫秒。这两步并行，等两边都完成还剩多少？';
 assert.match(measureTurn(q,'').answer,/1780/);
 assert.match(measureTurn(q.replace('并行','串行'),'').answer,/1480/);
 assert.equal(measureTurn(q.replace('取数300毫秒','取数300'),'')?.answer,undefined);
 assert.equal(measureTurn(q.replace('并行','部分并行'),'')?.answer,undefined);
});
test('跨系统写入的状态先查后补，另起一题不沿用支付语境',t=>{
 const {ask,after}=fixture(t),first=ask('怎么避免重复扣款？');
 const q='那如果下游已经成功了，本地却宕机了，状态还是处理中呢？';
 const next=ask(q,after(first));assert.match(next.result.answer,/扣款.*原业务单号.*补记.*回调.*对账/);
 const plain=ask(q,{...after(first),sessionId:'不同'});assert.doesNotMatch(plain.result.answer,/扣款|银行/);
 const no=operatingState('换个问题，下游成功了本地刚重启','先查原来的扣款');assert.doesNotMatch(no.text,/银行|扣款/);
});
test('公开工程问题在不读简历时也能区分格式、业务、异常和权限',t=>{
 const {ask,db}=fixture(t);
 for(const k of ['resumeEvidence','companyEvidence','search'])db[k]=()=>{throw Error('private read')};
 for(const [q,pattern] of [
 ['识别出来的数量是整数，为什么格式校验通过了件数还会错？',/原图.*单位/],
 ['图像相似的凭证被重复申报如何审核？',/不能直接.*复核|不能直接.*核对/],
 ['用户离职了怎么还能看到原来的文档？',/权限.*账号/],
 ['系统的消息投递多次，怎么避免重复消费？',/事件.*唯一约束.*提交/],
 ['接口超时了，怎么处理？',/(?:只读|读请求).*重试.*查状态/],
 ['知识库明明有答案，为什么就是查不到？',/权限.*重排/]
 ])assert.match(ask(q,{usePersonal:false}).result.answer,pattern);
});
test('配置模型后仍走原通道，提示保留状态和否定且不增加个人证据',t=>{
 const {ask,add}=fixture(t);add('工作简历',resume);
 const r=ask('如果下游已成功但本地超时呢？',{usePersonal:false},{modelAvailable:true,practice:false});
 const m=buildAnswerMessages(r);
 assert.match(m[0].content,/先查原操作/);assert.doesNotMatch(JSON.stringify(m),/压力表|玉兰|发票/);
 assert.equal(r.result.items.length,0);
});
test('已保存的个人问答优先，关闭个人资料后不返回',t=>{
 const {db,id,ask}=fixture(t);
 const q='接口超时了，怎么处理？',answer='我会先看这次调用是否产生了实际写入。';
 db.saveQA({profileId:id,question:q,answer});assert.equal(ask(q).result.answer,answer);
 assert.notEqual(ask(q,{usePersonal:false}).result.answer,answer);
});
