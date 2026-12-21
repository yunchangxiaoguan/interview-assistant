'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {openStore}=require('./knowledge.cjs');
const {projectResponse,metricResponse}=require('./practice-response.cjs');
const {routeQuestion}=require('./answer-routing.cjs');

function fixture(t){
  const db=openStore(':memory:');t.after(()=>db.close());
  const profileId=db.saveProfile({name:'虚构练习员'}).id;
  const add=(title,text)=>db.saveDocument({profileId,title,text});
  add('已确认项目卡 1：春山系统（多 Agent）','我负责订单标签。线上分类准确率为71%。线上分类准确率为75%。');
  const second=add('已确认项目卡 2：春山系统（RAG）','我负责组织样本。我负责检索评测，没有参与审批。离线分类准确率为81%。线上分类准确率为67%。离线问答准确率为93%。');
  const search=(question,previousQuestions=[])=>db.search(profileId,question,{previousQuestions,spoken:true});
  const ask=(question,previous=[])=>routeQuestion(db,{profileId,sessionId:'同场练习',question,
    context:{profileId,sessionId:'同场练习',usePersonal:true,knowledgeRevision:db.listProfiles()[0].knowledgeRevision},
    previous:previous.map(content=>({role:'user',content,personal:true}))},{spoken:true,modelAvailable:false}).result;
  return {add,search,ask,second};
}

test('同名项目须独立识别版本，同名且无区分线索保留歧义',t=>{
  const {search,second}=fixture(t);
  const specific=search('你们春山系统那个 RAG 项目你负责什么？');
  assert.deepEqual(specific.items.map(i=>i.sourceId),[second.id]);
  assert.deepEqual(search('你那个 RAG 项目具体负责什么？').items.map(i=>i.sourceId),[second.id]);
  assert.deepEqual(search('那你当时具体负责什么？').items,[]);
  assert.equal(search('介绍一下春山系统项目。').needsProjectClarification,true);
  assert.deepEqual(search('第一个项目春山系统（RAG）你做了什么？').items,[]);
  assert.deepEqual(search('春山系统，第二个项目你做了什么？').items.map(i=>i.sourceId),[second.id]);
});

test('指定职责取对应证据，保留否定，不拿开头职责代替选型',t=>{
  const {ask,search}=fixture(t);
  const answer=ask('第二个项目你负责的检索评测呢？').answer;
  assert.match(answer,/负责检索评测/);
  assert.doesNotMatch(answer,/组织样本/);
  assert.match(ask('第二个项目你负责审批吗？').answer,/没有参与审批/);
  assert.doesNotMatch(ask('第二个项目你负责训练吗？').answer,/我负责/);
  const q='介绍一下第二个项目，为什么选择这种模型？';
  assert.equal(projectResponse(q,search(q)),null);
});

test('指标限定阶段、环境，引用位置仍指向原句，冲突拒取首行',t=>{
  const {ask,second}=fixture(t);
  const cases=[['线上分类','67%'],['线下分类','81%'],['离线问答','93%']];
  for(const [scope,expected] of cases){
    const result=ask('第二个项目'+scope+'准确率多少？');
    assert.deepEqual(result.answer.match(/\d+%/g),[expected]);
    const item=result.items[0];
    assert.equal(second.text.slice(item.location.start,item.location.end),item.text);
  }
  for(const q of ['第一个项目线上分类准确率多少？','第二个项目的准确率多少？','第二个项目线上问答准确率多少？']){
    const result=ask(q);
    assert.doesNotMatch(result.answer,/\d+%/);
    assert.deepEqual(result.items,[]);
  }
});

test('分母和环境短问只沿用同一个统计对象，不从百分比反推计数',t=>{
  const {ask,search}=fixture(t);
  const q='第二个项目线上分类准确率多少？';
  const denominator=ask('那分母呢？',[q]);
  assert.match(denominator.answer,/分母.*有效样本/);
  assert.doesNotMatch(denominator.answer,/\d/);
  assert.deepEqual(ask('那离线呢？',[q]).answer.match(/\d+%/g),['81%']);
  const chained=search('那问答呢？',['关于春山系统（RAG）：'+q,'关于春山系统（RAG）：那离线呢？']);
  assert.deepEqual(metricResponse('那问答呢？',chained).answer.match(/\d+%/g),['93%']);
  assert.deepEqual(search('那离线呢？',[q,'什么是微调？']).items,[]);
});

test('有分母依据可以给原记录，不把目标、否定、邻近字段当成实测',t=>{
  const {search,add}=fixture(t);
  add('已确认项目卡 3：林间计数台','退款样本共450笔，成功到账414笔，退款成功率92%。受理目标为500笔。');
  const q='第三个项目当时退款成功率的分母是多少？';
  assert.match(metricResponse(q,search(q)).answer,/450笔.*414笔.*92%/);
  for(const text of ['目标准确率98%。','没有测准确率，另一个活动增长99%。','准确率未达到99%。','准确率未测，召回率为93%。','线上准确率71%，离线准确率75%。']){
    const item={text,evidenceType:'本人确认项目卡'};
    const output=metricResponse('这个项目准确率多少？',{items:[item]});
    assert.doesNotMatch(output.answer,/\d+%/);
  }
});
