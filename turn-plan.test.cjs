'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const {openStore}=require('./knowledge.cjs');
const {routeQuestion}=require('./answer-routing.cjs');
const {units}=require('./turn-plan.cjs');
test('开放式职责追问不是确认式反问，带版本描述的成对指标保留原环境',t=>{
  const {add,ask,context}=setup(t);
  add('已确认项目卡 1：青石','我负责数据复查。测试集问答准确率由旧方案的单阶段流水线版本 72.1% 提升至 80.2%。');
  const args={context:context(),previous:[{role:'user',personal:true,content:'关于青石：介绍第一个项目。'}]};
  assert.match(ask('那你负责了什么？',args).answer,/负责数据复查/);
  assert.match(ask('第一个项目的准确率是多少？').answer,/测试集.*72.1%.*80.2%/);
  assert.doesNotMatch(ask('第一个项目线上准确率是多少？').answer,/72.1%|80.2%/);
});
function setup(t){
  const db=openStore(':memory:');t.after(()=>db.close());
  const profileId=db.saveProfile({name:'虚构试用者'}).id;
  const add=(title,text)=>db.saveDocument({profileId,title,text});
  const ask=(question,params={})=>routeQuestion(db,{profileId,sessionId:'练习甲',question,...params},{modelAvailable:false,spoken:true}).result;
  const context=()=>({profileId,sessionId:'练习甲',knowledgeRevision:db.listProfiles()[0].knowledgeRevision,usePersonal:true});
  return {db,add,ask,context};
}
test('长句里的职责、线上数字、通用原理分别作答，不能把线下数移给线上',t=>{
  const {ask,add}=setup(t);
  const a=add('已确认项目卡 1：白山','我负责标签复核，没有参与审批。线下分类准确率为87%。');
  add('已确认项目卡 2：绿石','我负责本地部署。线上分类准确率为82%。');
  const question='第一个项目你负责什么？那你们的线上分类准确率多少？为什么要做重排？';
  assert.equal(units(question).length,3);
  const r=ask(question);assert.equal(r.route,'本地分项口答');
  assert.match(r.answer,/标签复核.*没有参与审批[\s\S]*不能确认[\s\S]*重排.*证据/);
  assert.doesNotMatch(r.answer,/87%|82%|本地部署/);assert.ok(r.items.every(i=>i.sourceId===a.id));
});
test('没有履历时解释技术，切换问题不再继承旧领域',t=>{
  const {ask,context}=setup(t);
  assert.match(ask('先不讲自己的经历，Agent 工作流在什么情况下需要模型？').answer,/规则.*程序.*语言模型.*证据/);
  const r=ask('这会儿我有两个疑问，RAG响应速度怎么优化？然后怎么验证效果？',{usePersonal:false});
  assert.match(r.answer,/检索耗时.*生成耗时[\s\S]*证据.*留出/);
  assert.match(ask('那它如何评估？',{context:context(),previous:[{role:'user',content:'如何使用Agent？'}]}).answer,/任务|完成率/);
  assert.doesNotMatch(ask('换一个话题，医院导诊要如何做？',{context:context(),previous:[{role:'user',content:'如何使用Agent？'}]}).answer,/整单成功率/);
});
test('上一轮只提取近期技术对象。失效、切人、关资料、自带主题不采用',async t=>{
  const {ask,context}=setup(t),{spokenTopics}=await import('./spoken-context.js');
  const q='这种方法要怎么保证输出正确？',line={generation:2,start:15,end:500,text:'我负责虚构样本，讨论的是 SQL。'};
  const heardTopics=spokenTopics(q,[line],{generation:2,start:501});
  assert.deepEqual(heardTopics,['sql']);
  assert.deepEqual(spokenTopics('这个方案怎么验证Redis？',[line],{generation:2,start:501}),[]);
  const args={heardTopics,context:context()};
  const r=ask(q,args);assert.match(r.answer,/只读查询.*源报表/);assert.doesNotMatch(r.answer,/虚构样本/);
  for(const opts of [{sessionId:'另场'},{usePersonal:false},{context:{...context(),knowledgeRevision:-1}},{context:{...context(),profileId:'other'}}]){
    assert.doesNotMatch(ask(q,{...args,...opts}).answer,/只读查询|源报表/);
  }
});
test('无目标、目标变更和启用版本冲突时不插入旧单位资料',t=>{
  const {add,ask}=setup(t);
  const q='我们公司这个岗位要怎么开展工作？';
  add('已核JD','岗位负责家居零售。');
  assert.equal(ask(q).items.length,0);
  add('已核JD：星禾','岗位负责接口联动和后端联调。');
  assert.match(ask(q).answer,/接口联动.*\n\n.*权限.*超时/);
  assert.equal(ask('你了解我们公司雪原吗？').items.length,0);
  add('已核JD：星禾','岗位负责另一条数据流。');
  assert.equal(ask(q).items.length,0);
});
test('没有依据不把职业描述发给学生当作个人成就，也不抹掉检索限制',t=>{
  const {add,ask,context}=setup(t);
  add('已确认项目卡 1：石桥','我负责样本复核。');
  const mixed=ask('你独立完成了第一个项目的审批并取得99%准确率吗？');
  assert.doesNotMatch(mixed.answer,/99%|我独立完成|我负责审批/);
  assert.doesNotMatch(ask('那要怎么优化？',{context:context(),previous:[{role:'user',content:'只用关键词，不允许用向量库，怎么检索？'}]}).answer,/向量查|向量检索|语义召回/);
});
