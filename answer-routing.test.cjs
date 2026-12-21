'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {openStore}=require('./knowledge.cjs');
const {routeQuestion,buildAnswerMessages}=require('./answer-routing.cjs');
const {entries}=require('./common-bank.cjs');

function setup(t){
  const store=openStore(':memory:'); t.after(()=>store.close());
  const profileId=store.saveProfile({name:'测试人物'}).id;
  store.saveDocument({profileId,title:'已确认项目卡 1：云杉工单',text:'我负责云杉工单上游的标注抽检。'});
  const q=entries.find(e=>e.id===22).question;
  store.saveQA({profileId,question:q,answer:'本人的收藏原文'});
  const context={profileId,knowledgeRevision:store.listProfiles()[0].knowledgeRevision,sessionId:'A',usePersonal:true};
  return {store,profileId,context,q};
}
test('off and both vision modes never invoke private retrieval, even with stale projects, role or history',t=>{
  const {store,profileId,context,q}=setup(t);
  store.search=()=>assert.fail('must not search');
  for(const [lookup,usePersonal] of [[true,false],[false,true],[false,false]]){
    const route=routeQuestion(store,{profileId,sessionId:'A',question:q,usePersonal,
      confirmedProject:'云杉工单',conditions:{project:'云杉工单',role:'标注抽检',technologyVersion:'私有版本'},
      heardTopics:['云杉工单'],context,previous:[{role:'assistant',content:'本人的收藏原文'},{role:'user',content:'关于云杉工单：谁负责抽检'}]},
      {lookup,spoken:lookup,modelAvailable:false});
    assert.deepEqual(route.previous,[]);assert.deepEqual(route.applicable,{});
    assert.equal(route.scoped,undefined);
    if(lookup){
      assert.equal(route.result.route,'公共题库快答');
      assert.deepEqual(route.result.items.map(i=>i.sourceId),['common:22']);
    } else assert.deepEqual(route.result.items,[]);
    assert.doesNotMatch(JSON.stringify(buildAnswerMessages(route,lookup?[]:['data:image/png;base64,AAAA'])),/云杉工单|标注抽检|本人的收藏|私有版本/);
  }
  assert.throws(()=>routeQuestion(store,{profileId:'missing',usePersonal:false,question:q}),/人物/);
  assert.throws(()=>routeQuestion(store,{profileId,usePersonal:'false',question:q}),/选项/);
});
test('only current interviewer constraints survive with the switch off, scoped to this profile, session, revision and setting',t=>{
  const {store,profileId,context}=setup(t);
  const previous=[{role:'user',content:'不允许缓存，权限按天变化。'},
    {role:'assistant',content:'我做了上游标注。'},{role:'user',content:'关于云杉工单：如何做抽检？'},
    {role:'user',content:'我曾负责检查。',personal:true}];
  const ask=(patch={},question='那如果再加一个租户呢？')=>routeQuestion(store,{question,profileId,sessionId:'A',
    usePersonal:false,context:{...context,usePersonal:false,...patch},previous},{modelAvailable:true});
  assert.deepEqual(ask().previous,previous.slice(0,1));
  for(const change of [{profileId:'other'},{sessionId:'B'},{knowledgeRevision:0},{usePersonal:true},{usePersonal:undefined}]){
    assert.deepEqual(ask(change).previous,[]);
  }
  assert.deepEqual(ask({},'换一个行业，不考虑刚才的项目，医院怎么做分诊？').previous,[]);
});
test('new scenarios discard old personal history, but a real project still retrieves only current evidence',t=>{
  const {store,profileId,context}=setup(t);
  const ask=question=>routeQuestion(store,{profileId,question,sessionId:'A',usePersonal:true,
    conditions:{project:'云杉工单'},context:{...context,project:'云杉工单'},
    previous:[{role:'user',content:'关于云杉工单：你负责什么？',personal:true},{role:'assistant',content:'我主导了虚构月报',personal:true}]},{modelAvailable:true});
  const design=ask('如果让你给一家新电商设计退款流程，如何防止重复退款？');
  assert.deepEqual(design.result.items,[]);assert.deepEqual(design.applicable,{});
  assert.doesNotMatch(JSON.stringify(buildAnswerMessages(design)),/云杉|抽检|虚构月报/);
  const own=JSON.stringify(buildAnswerMessages(ask('你在云杉工单里具体负责什么？')));
  assert.match(own,/上游的标注抽检/);assert.doesNotMatch(own,/虚构月报/);
});

test('follow-ups keep the active keyword-only constraint across turns, never resurrect an old or private scope',t=>{
 const {store,profileId,context}=setup(t);
 const condition='这道题设定只允许用关键词检索，不允许用向量模型。';
 for(const usePersonal of [false,true]){
  const ask=(question,overrides={})=>routeQuestion(store,{profileId,usePersonal,sessionId:'A',question,
   context:{...context,usePersonal},previous:[{role:'user',content:condition},{role:'assistant',content:'助手建议。'},{role:'user',content:'那检索怎么做？'}],...overrides},{modelAvailable:true});
  for(const text of ['这种情况下怎么选召回方案？','在这个前提下怎么做？','按刚才的限制，如何优化？','那检索怎么做？']){
   const r=ask(text);
   assert.ok(r.previous.some(t=>t.content===condition),text);
   assert.ok(JSON.stringify(buildAnswerMessages(r)).includes(condition));
   assert.notEqual(r.result.route,'公共题库快答');
  }
  for(const extra of [{sessionId:'B'},{context:{...context,usePersonal,knowledgeRevision:-1}},{context:{...context,usePersonal:!usePersonal}}])
   assert.deepEqual(ask('这种情况下怎么选召回方案？',extra).previous,[]);
  assert.deepEqual(ask('换个场景，不考虑前面的条件，怎么选召回？').previous,[]);
  if(!usePersonal)assert.deepEqual(ask('这种情况下怎么选召回方案？',{previous:[{role:'user',content:'上个项目私有约束',personal:true}]}).previous,[]);
 }
});
