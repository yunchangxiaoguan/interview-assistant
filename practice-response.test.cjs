'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {openStore}=require('./knowledge.cjs');
const {routeQuestion,buildAnswerMessages}=require('./answer-routing.cjs');
const {hasSourceContradiction}=require('./providers.cjs');
const {openSettings}=require('./settings.cjs');
const {resumeDrafts}=require('./preparation.js');

function setup(t){
  const db=openStore(':memory:'); t.after(()=>db.close());
  const a=db.saveProfile({name:'演练甲'}).id,b=db.saveProfile({name:'演练乙'}).id;
  const add=(title,text,profileId=a)=>db.saveDocument({profileId,title,text});
  const ask=(question,options={},routing={})=>routeQuestion(db,{question,profileId:a,sessionId:'S',...options},{modelAvailable:false,...routing});
  const next=(route,opts={})=>({context:{profileId:a,sessionId:'S',knowledgeRevision:route.result.knowledgeRevision,project:route.scoped,usePersonal:true},
    previous:[{role:'user',content:route.question,personal:route.personalContext}],...opts});
  return {db,a,b,ask,add,next};
}
const project='已确认项目卡 1：云塔设备';
const duty='我负责工单归类，没有参与审批。离线归类准确率为86%。';
test('离线入口忽略已存在的环境密钥并禁止保存',()=>{
  const s=openSettings(null,null,{offlinePractice:true});
  const c=s.secrets();
  assert.equal(c.offlinePractice,true);
  for(const k of ['apiKey','visionKey','asrKey'])assert.equal(c[k],'');
  assert.throws(()=>s.save({}),/离线练习/);
});
test('同名项目切换与跨场次，明确的指标、否定和缺口分开',t=>{
  const {add,ask,b,next}=setup(t);
  add(project,duty);add(project,'我负责标签导出。离线归类准确率为71%。',b);
  const first=ask('第一个项目你负责什么？');
  assert.match(first.result.answer,/工单归类.*没有参与审批/);
  const q='那这个项目的准确率是多少？';
  assert.match(ask(q,next(first)).result.answer,/86%/);
  assert.doesNotMatch(ask('那这个项目线上准确率是多少？',next(first)).result.answer,/86%/);
  assert.doesNotMatch(JSON.stringify(ask(q,next(first,{profileId:b}))),/工单归类|86%/);
  assert.doesNotMatch(JSON.stringify(ask(q,next(first,{usePersonal:false}))),/工单归类|86%/);
  assert.doesNotMatch(JSON.stringify(ask('这是什么意思？',next(first,{sessionId:'other'})).previous),/项目/);
});
test('空简历与语音错字，通用口述不带上一场的职责',t=>{
  const {ask,add,next}=setup(t);add(project,duty);
  const first=ask('第一个项目我负责什么？');
  const general=ask('来，聊聊你对 RAG 的理解',next(first));
  assert.match(general.result.answer,/检索增强生成/);
  assert.deepEqual(general.result.items,[]);
  assert.doesNotMatch(JSON.stringify(general.result),/工单归类|86%/);
  const asr=ask('二一 G 的知识库怎么构建',{usePersonal:false},{spoken:true});
  assert.match(asr.result.answer,/RAG.*索引/);
  const q=ask('那它跟微调有什么区别？',next(general));
  assert.match(q.result.answer,/微调/);
  assert.doesNotMatch(ask('那它跟微调有什么区别？',next(general,{sessionId:'other'})).result.answer,/标注样本/);
});
test('同一公司已核官网与 JD 分开引用，关闭、停用、不同目标与改版不相互借用',t=>{
  const {db,a,b,add,ask}=setup(t);
  add(project,duty);
  const jd=add('已核JD：青原','岗位负责物流异常问答和检索效果评测。');
  add('已核官网：青原','业务面向快递配送和运输。');
  add('未核官网：青原','提供火星旅游服务。');
  const q='你了解我们公司吗？这个岗位怎么切入？';
  const ans=ask(q).result;
  assert.equal(ans.items.length,2);
  assert.match(ans.answer,/官网.*岗位说明.*运单/);
  assert.doesNotMatch(JSON.stringify(ans),/工单归类|火星/);
  assert.match(ask(q,{profileId:b}).result.answer,/没核实.*假设/);
  const off=ask(q,{usePersonal:false}).result;
  assert.equal(off.items.length,0);assert.doesNotMatch(off.answer,/物流异常/);
  const cloud=buildAnswerMessages(ask(q,{}, {modelAvailable:true}));
  assert.match(JSON.stringify(cloud),/已核目标单位资料.*物流异常/);
  assert.doesNotMatch(JSON.stringify(cloud),/归类|火星/);
  db.setKnowledgeEnabled({profileId:a,kind:'document',ids:[jd.id],enabled:false});
  assert.equal(ask(q).result.items.length,1);
  add('已核官网：星原','主营门诊挂号和导诊。');
  assert.equal(ask(q).result.items.length,0);
  assert.match(ask('你了解我们公司青原吗？').result.answer,/快递配送/);
  assert.doesNotMatch(ask('你了解我们公司青原吗？').result.answer,/门诊/);
});
test('混合问题按原职责和新行业分段，条件不能变成既往事实',t=>{
  const {add,ask}=setup(t);add(project,duty);
  const answer=ask('你当时在第一个项目负责什么，如果给一家医院设计分诊助手怎么做？').result.answer;
  assert.match(answer,/工单归类.*\n\n.*分诊|工单归类.*\n\n.*科室/);
  assert.doesNotMatch(answer,/我负责.{0,12}(?:导诊|分诊|医院)/);
});
test('同页日期列可生成独立草稿，关联不清时不自动认领，原文位置不串段',t=>{
  const {add,ask}=setup(t);
  const text='2024.01-2024.05 绿芽助手(多 Agent)\n2023.01-2023.09 绿芽助手(RAG)\n项目背景：多 Agent 协调。\n核心职责：负责工单分类。\n项目背景：RAG 查证。\n核心职责：负责检索评测。';
  const drafts=resumeDrafts({text}); assert.equal(drafts.length,3);
  assert.doesNotMatch(drafts[1].text,/检索评测/);
  add('简历',text);
  const first=ask('第一个项目你负责什么？'),second=ask('第二个项目你负责什么？');
  assert.match(first.result.answer,/工单分类/);assert.doesNotMatch(first.result.answer,/检索评测/);
  assert.match(second.result.answer,/检索评测/);
  for(const c of [...first.result.items,...second.result.items])assert.equal(text.slice(c.location.start,c.location.end),c.text);
});
test('岗位资料、团队说明不能支撑本人职责，未经记录的强认领被拦下',()=>{
  const ctx={personalIntent:'project'};
  const evidence=[{kind:'document',evidenceType:'本人确认项目卡',text:duty}];
  assert.equal(hasSourceContradiction('我主导了模型训练。',evidence,ctx),true);
  assert.equal(hasSourceContradiction('我负责工单归类。',evidence,ctx),false);
  assert.equal(hasSourceContradiction('我负责审批。',[{evidenceType:'已核目标单位资料',kind:'document',text:'负责审批。'}],ctx),true);
  assert.equal(hasSourceContradiction('假如我负责审批，我会要求双人复核。',[],ctx),false);
});
test('没有个人证据时照常解释方法，条件和停用优先',t=>{
  const {ask}=setup(t);
  assert.match(ask('你们是怎么评测 RAG 的？').result.answer,/核实.*证据.*拒答/);
  assert.match(ask('如果给一家医院做内网导诊助手，你会怎么设计？').result.answer,/内网.*科室.*紧急.*复核/);
  assert.doesNotMatch(ask('要求用英文，解释一下 RAG').result.answer,/RAG 是/);
});
