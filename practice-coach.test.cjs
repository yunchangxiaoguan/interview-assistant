'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {routeQuestion}=require('./answer-routing.cjs');
const {openStore}=require('./knowledge.cjs');
const {readFixture}=require('./planning/acceptance-025/templates.cjs');
const {bind,conditions}=require('./practice-coach.cjs');
function fixture(t){
 const db=openStore(':memory:');t.after(()=>db.close());
 const a=db.saveProfile({name:'模拟甲'}).id,b=db.saveProfile({name:'模拟乙'}).id;
 const ctx=()=>({profileId:a,sessionId:'room',usePersonal:true,project:null,knowledgeRevision:db.listProfiles().find(p=>p.id===a).knowledgeRevision});
 const ask=(question,v={},opts={})=>routeQuestion(db,{profileId:a,sessionId:'room',question,...v},{modelAvailable:false,practice:true,...opts});
 const add=(text,profileId=a)=>db.saveDocument({profileId,title:'简历',text});
 return {db,a,b,add,ask,ctx};
}
test('练习只补离线文字入口，保留个人精确回答和试问',t=>{
 const {db,a,ask}=fixture(t),q='最近这周都在学哪些新内容呢？';
 assert.match(ask(q).result.answer,/工具.*确认/);
 assert.doesNotMatch(ask(q,{},{trial:true}).result.answer,/【|填写|可以说/);
 for(const opts of [{practice:false},{lookup:false},{modelAvailable:true}])assert.equal(ask(q,{},opts).result.practiceType,undefined);
 db.saveQA({profileId:a,question:q,answer:'我在练习目录分页。'});
 assert.equal(ask(q).result.answer,'我在练习目录分页。');
});
test('跨人物、场次、关闭资料和编辑简历均清掉旧的业务主题',t=>{
 const {ask,a,b,ctx,add}=fixture(t),context=ctx();
 const previous=[{role:'user',content:'不同组的文档怎么裁剪权限？'},{role:'assistant',content:'我做过不存在的东西'},{role:'user',content:'这一步如何连接模型？'}];
 const q='可以展开些细节吗？';
 assert.match(ask(q,{context,previous}).result.answer,/撤权/);
 for(const opt of [{profileId:b},{sessionId:'other'},{usePersonal:false}])assert.doesNotMatch(ask(q,{context,previous,...opt}).result.answer,/撤权|不存在/);
 add('模拟文件内容');assert.doesNotMatch(ask(q,{context,previous}).result.answer,/撤权/);
});
test('同场无项目时 null 与 undefined 表示同一状态，不切断口语追问',t=>{
 const {ask,ctx}=fixture(t);
 const first=ask('缓存该不该用 Redis 来做？',{context:ctx()});
 assert.equal(first.resetConversation,false);
 assert.match(first.result.answer,/热点|重复访问/);
 assert.match(ask('可我们数据量才一小点呢？',{context:ctx(),previous:[{role:'user',content:first.question}]}).result.answer,/压测|直查/);
});
test('复合方案要包含入库、运行和真实反馈，不能把猜测说成上线经验',t=>{
 const {ask}=fixture(t);
 const a=ask('假设从头搭建一套可上线的 RAG，分块和后续自动迭代要怎么考虑？').result;
 assert.match(a.answer,/权限[\s\S]*重排[\s\S]*反馈[\s\S]*复核/);
 assert.doesNotMatch(a.answer,/我实现|我负责|已上线/);
 assert.equal(a.items.length,0);
});
test('工具题把权限、失败和输入输出分开，缩写容错不会变成公司部署事实',t=>{
 const {ask}=fixture(t);
 const tools=ask('拿一个你负责的 MSP 工具讲讲，输入输出怎么定，权限和异常如何管？').result;
 assert.match(tools.answer,/输入[\s\S]*权限[\s\S]*超时/);
 assert.doesNotMatch(tools.answer,/【|本人负责的工具|我负责/);
 const a=ask('你怎么设计好用的 NCP 工具？').result.answer;
 assert.match(a,/MCP|参数/);
 assert.doesNotMatch(a,/我们公司用了|公司已部署/);
});
test('薪资、时间、人数和退出原因用完整句，不猜用户说的数字',t=>{
 const {ask}=fixture(t);
 const a=ask('你之前薪资怎样，下一份期望薪资多少？').result.answer;
 assert.match(a,/固定[\s\S]*预期/);
 assert.doesNotMatch(conditions('现在的期望在多少','刚才谈薪资'),/上一份/);
 assert.match(conditions('项目几个人首版多长时间',''),/人数[\s\S]*首版周期/);
 assert.match(ask('你为什么离职的？').result.answer,/大模型应用开发/);
});
test('只从当前人物单一简历取可定位证据，按序号换项目并拒绝否定、团队数字',async t=>{
 const {db,a,b,add,ask}=fixture(t),doc=add(await readFixture('numbered'));
 add(await readFixture('dated'),b);
 const i=db.resumeEvidence(a),e=bind(i,'第二个项目的背景','','风铃图书检索系统','background');
 assert.ok(e);assert.match(e.text,/工单/);
 assert.doesNotMatch(e.text,/书目|票码|82%/);
 assert.ok(e.items.every(x=>x.sourceId===doc.id&&doc.text.slice(x.location.start,x.location.end)===x.text));
 assert.equal(bind(i,'你们第一个项目怎么做模型训练','','','task'),undefined);
 const result=ask('你在第一个项目里负责什么？测试集召回率多少？什么是 RAG？').result;
 assert.match(result.answer,/书目检索[\s\S]*测试集.*82%[\s\S]*检索增强/);
 assert.doesNotMatch(result.answer,/我把召回率|票码/);
});
test('关闭本人资料时不打开简历或公司库，也不使用上轮建议',t=>{
 const {db,ask,ctx}=fixture(t);
 db.resumeEvidence=db.search=db.companyEvidence=()=>assert.fail('private read');
 const off={context:{...ctx(),usePersonal:false},usePersonal:false,previous:[{role:'assistant',content:'我独立训练了巨型模型'}]};
 for(const q of ['主要想介绍你做过的哪个项目？','假设用车辆的时序信号来检测异常，该怎么做？','你期望的工资？']){
   const r=ask(q,off).result;assert.ok(r.answer.length>30);assert.doesNotMatch(r.answer,/巨型/);
 }
});
test('简历修订冲突时不得用任意一个项目举例',async t=>{
 const {add,db,a}=fixture(t);
 add(await readFixture('dated'));add(await readFixture('numbered'));
 assert.equal(bind(db.resumeEvidence(a),'自我介绍','','','intro'),undefined);
});
test('补充方法后保留显式项目，单一共享领域不能替代项目名',async t=>{
 const {ask,add,db,a,ctx}=fixture(t);
 add((await readFixture('numbered')).replace('风铃图书','电商图书').replace('纸船工单','电商工单'));
 const first=ask('第二个项目，别人上传自己的文档后就可以直接回复吗？');
 assert.match(first.scoped||'',/电商工单/);
 const follow=ask('电商平台的客户都可以用吗？',{context:{...ctx(),project:first.scoped},previous:[{role:'user',content:first.question,personal:true}]});
 assert.doesNotMatch(follow.result.answer,/电商图书/);
 assert.equal(bind(db.resumeEvidence(a),'电商平台通用吗','','','background'),undefined);
});
test('管理及开发同问时分别交代，日期和预期有待核实说法',()=>{
 const group=conditions('团队几个人项目经理需要参与开发吗','');
 assert.match(group,/人数[\s\S]*项目经理[\s\S]*协调[\s\S]*亲自写代码/);
 assert.match(conditions('薪酬期望多少',''),/预算范围/);
 assert.match(conditions('什么时候到岗',''),/确认|确定的入职日期/);
});
test('同步查询取消按任务终态处理，继续追问有具体步骤',t=>{
 const {ask}=fixture(t);
 const a=ask('一个同步查询接口很慢，用户打算取消，怎么处理？').result;
 assert.match(a.answer,/取消[\s\S]*终态/);
 assert.doesNotMatch(a.answer,/增量同步/);
});
