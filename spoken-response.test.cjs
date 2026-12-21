'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {openStore}=require('./knowledge.cjs'),{routeQuestion}=require('./answer-routing.cjs');
const {isDraft}=require('./spoken-response.cjs');
const {buildMessages,streamAnswer}=require('./providers.cjs');
function fixture(t){
 const db=openStore(':memory:');t.after(()=>db.close());
 const a=db.saveProfile({name:'演示云杉'}).id,b=db.saveProfile({name:'演示苍松'}).id;
 function ask(question,v={},overrides={}){return routeQuestion(db,{question,profileId:a,sessionId:'practice',...v},{practice:true,modelAvailable:false,...overrides}).result}
 return {db,a,b,ask};
}
test('本机口答和试问只给一句起头的完整话术，不留改稿提示',t=>{
 const {ask}=fixture(t);
 for(const q of ['个人工作中最大的困难是什么？','最熟的是哪个项目？','团队几个组，多少人，用了多长时间？','你还在上班吗？','希望什么时候到岗？','离职原因和期望薪资呢？','项目是 SaaS 还是定制？','最近这周学哪些知识？','维护过哪些模块？','介绍自己的情况','你在团队什么角色？','标注经验呢？','说说选的哪个模型？','哪个行业的应用？','那一步呢？','交付的首个版本什么样？','你负责哪些内容？','哪次上线是你主导的？','你个人的项目压测指标提高了多少？']){
  for(const opts of [{},{trial:true},{spoken:true}]){
   const {answer,route}=ask(q,{},opts);
   assert.ok(answer?.trim().length>9,q);
   assert.doesNotMatch(answer,/【|】|按本人|你可以说|自行替换|此处填|请填写|请在「|如无则删|如果已离职|我已离职|我还在职|我工资是/);
   assert.doesNotMatch(route,/情况补充|口述框架/);
  }
 }
});
test('保存的旧填空稿不进入正文，完整个人原答和合法代码保留',t=>{
 const {a,b,db,ask}=fixture(t),q='你的期望薪资是多少？';
 const qa=db.saveQA({profileId:a,question:q,answer:'我希望固定工资是【金额】，每年【实际月数】个月。'});
 const r=ask(q);assert.doesNotMatch(r.answer,/【|实际月数/);assert.match(r.answer,/预算/);assert.equal(r.items.length,0);
 assert.equal(db.search(a,q,{practice:true}).answer,qa.answer);
 db.saveQA({...qa,profileId:a,answer:'我希望先讨论固定薪资和季度奖金。'});
 assert.equal(ask(q).answer,'我希望先讨论固定薪资和季度奖金。');
 for(let v of [{profileId:b},{usePersonal:false}])assert.doesNotMatch(ask(q,v).answer,/季度奖金/);
 for(const sample of ['[本人职责]','【项目】','____','<项目名称>','请填写工期','我在XX公司','{{姓名}}'])assert.ok(isDraft(sample));
 for(const ok of ['用 list[0] 取第一条。','数据结构为 {id: 2}。','我使用了范围 [1, 3]。','用 a < b 比较。'])assert.equal(isDraft(ok),false);
});
test('直接讲选择原因、技术后果和恢复，陌生项目不认领',t=>{
 const {ask}=fixture(t);
 const cases=[['给一个聊天机器人加个插件就一定是智能体吗？',/不一定.*下一步/],['长文档放到向量库之前不切片会出什么问题？',/截断|超长/],['LangGraph 的 State、Reducer 和 interrupt 如何配合？',/State.*Reducer.*暂停.*恢复/],['业务流程简单，用业务系统就行，为什么上大模型？',/业务系统.*模型.*表单/],['生成图片用哪个型号，文生图和图生图分别用什么？',/模型参数.*回执/],['一般多个智能体怎么做状态隔离？',/状态.*字段/]];
 for(const [q,words] of cases){const r=ask(q);assert.match(r.answer,words,q);assert.doesNotMatch(r.answer,/我做过|我负责|我们已经/)}
});
test('模型提示单稿，模拟分段占位内容不泄露到流式正文，识题不受影响',async()=>{
 assert.match(buildMessages({question:'举个例子'})[0].content,/一份口述回答.*不填空/);
 let output='';const call=claimContext=>streamAnswer({apiKey:'fake',model:'dummy',messages:[],claimContext,onText:s=>output+=s,
  fetchFn:async()=>new Response(['【','请补','姓名】','。'].map(content=>'data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n').join('')+'data: [DONE]\n')});
 await assert.rejects(call({items:[]}),e=>e.code==='MODEL_INTERRUPTED');assert.equal(output,'');
 assert.equal(await call(undefined),'【请补姓名】。');
});
