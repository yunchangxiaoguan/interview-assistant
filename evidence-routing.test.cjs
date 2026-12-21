'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {openStore} = require('./knowledge.cjs');
const {classifyQuestion, chooseAnswer} = require('./common-bank.cjs');

const project='青禾订单助手', title='已确认项目卡：1：'+project;
const earlier='介绍一下你在青禾订单助手里做了什么。';
const metric='你们当时退款的成功率具体是多少？';
const data='三月受理的500笔去重退款单中，七天内到账487笔，退款成功率97.4%。';
function fixture(t) {
  const db=openStore(':memory:');
  t.after(()=>db.close());
  const a=db.saveProfile({name:'虚构甲'}).id, b=db.saveProfile({name:'虚构乙'}).id;
  const card=db.saveDocument({profileId:a,title,text:'我负责退款审批，超限交主管复核。'});
  db.saveDocument({profileId:b,title,text:'我只负责检索评测，没有参与审批。'});
  db.saveDocument({profileId:a,title:'退款复盘笔记',text:'青禾订单助手由我负责，退款先核对手机号。'});
  db.saveQA({profileId:a,question:'退款如何处理？',answer:'我在青禾订单助手里负责退款审批。'});
  function ask(id,q,options={},modelAvailable=true){
    const found=db.search(id,q,{spoken:true,...options});
    return chooseAnswer(q,found,{modelAvailable});
  }
  return {db,a,b,card,ask};
}
const history={previousQuestions:[earlier],conditions:{project},confirmedProject:project};

test('a new design or explicitly dismissed project excludes even exact first-person overrides',t=>{
  const {db,a,b,ask}=fixture(t);
  const first='如果让你给一家新电商设计退款流程，如何防止重复退款？';
  db.saveQA({profileId:a,question:first,answer:'我在上家公司核对手机号。'});
  for(const q of [first,'不沿用你们当时的项目，给新平台从零设计退款，先做什么？',
    '不要拿你们之前的项目举例，如何保证只退款一次？','客户不认同你给的方案，你怎么处理？']){
    for(const id of [a,b]){
      const found=db.search(id,q,history);
      assert.equal(found.resolvedProject,undefined,q);
      assert.equal(found.personalIntent,undefined,q);
      assert.equal(found.businessScenario,true,q);
      assert.deepEqual(found.items,[],q);
      assert.deepEqual(ask(id,q,history).items,[],q);
      assert.deepEqual(chooseAnswer(q,{decision:'none',items:[]}).items,[],q);
      if(q.startsWith('不'))assert.equal(found.topicQuestion,q.split('，').slice(1).join('，'));
    }
  }
  assert.match(ask(a,first,history,false).answer,/退款单号.*状态.*对账/u);
});

test('a question about observed results may use only the matching measurement from this profile',t=>{
  const {db,a,b,card,ask}=fixture(t);
  db.saveQA({profileId:a,question:'退款成功率怎么算？',answer:'假设有200笔，退款成功率为98%。'});
  const updated=db.saveDocument({...card,text:card.text+'模型调用成功率99%。'+data});
  for(const q of [metric,'那你们退款最终成功了几笔？','那会儿你们退款能到账几成？','当时这个比例的分母怎么算的？','那里面有几笔在七天内退回了？']){
    const options=q===metric?{}:{previousQuestions:[earlier,metric]};
    const found=ask(a,q,options), other=ask(b,q,options);
    assert.equal(found.personalMetric,true,q);
    assert.equal(found.personalIntent,'project',q);
    assert.deepEqual(found.items.map(i=>i.sourceId),[card.id],q);
    const [item]=found.items;
    assert.equal(item.text,updated.text.slice(item.location.start,item.location.end));
    assert.match(item.text,/500笔.*487笔.*97\.4%/u);
    assert.doesNotMatch(item.text,/99%|98%/u);
    assert.equal(other.personalMetric,true,q);
    assert.deepEqual(other.items,[],q);
    assert.equal(other.decision,'none');
  }
  db.saveDocument({...updated,text:'我负责退款。检索成功率98%。'});
  assert.deepEqual(ask(a,metric).items,[]);
  assert.match(ask(a,metric,{},false).answer,/核对到账记录.*去重/u);
  assert.equal(classifyQuestion('你们当时误报比例具体多少？').personalMetric,true);
});

test('definitions and comparisons ignore private stories but retain safe technical originals',t=>{
  const {db,a,ask}=fixture(t);
  const q='RAG 如何分别评估检索和生成？';
  db.saveQA({profileId:a,question:q,answer:'我只负责检索评测，青禾订单助手已上线。'});
  db.saveDocument({profileId:a,title:'随手记录',text:'我之前负责检索和生成的评估。'});
  for(const question of [q,'退款成功率和审批通过率有何区别？','退款成功率怎么算？']){
    const found=db.search(a,question,history);
    assert.equal(found.generalAdvice,true);
    assert.equal(found.resolvedProject,undefined);
    assert.doesNotMatch(JSON.stringify(found.items),/负责|手机号|青禾订单助手/u);
    const result=ask(a,question,history);
    assert.deepEqual(result.items.map(i=>i.sourceId),question===q?['common:61']:[]);
  }
  const safe=db.saveQA({profileId:a,question:'什么是幂等？',answer:'相同请求重复执行时，最终效果和执行一次相同。'});
  assert.equal(ask(a,safe.question).answer,safe.answer);
});

test('performance questions can cite an explicit test-only boundary without borrowing unrelated numbers',t=>{
  const {db,a,ask}=fixture(t);
  const text='离线标注命中率93%。只在测试环境回放，没有确认对外上线；另有12份样本。';
  const doc=db.saveDocument({profileId:a,title:'已确认项目卡 2：鹿鸣分单',text});
  const answer=ask(a,'鹿鸣分单的峰值 QPS 和 P99 从多少优化到了多少？');
  assert.equal(answer.items.length,1);
  const [evidence]=answer.items;
  assert.equal(evidence.sourceId,doc.id);
  assert.equal(evidence.text,'只在测试环境回放，没有确认对外上线');
  const offline=ask(a,'鹿鸣分单的峰值 QPS 和 P99 从多少优化到了多少？',{},false);
  assert.match(offline.answer,/测试环境回放.*核对/);
  assert.doesNotMatch(offline.answer,/93%|12份/);
  assert.equal(evidence.text,text.slice(evidence.location.start,evidence.location.end));
  assert.notEqual(answer.decision,'direct');
});

test('ownership follow-ups and redesigns stay scoped to the original project',t=>{
  const {db,a,b,card,ask}=fixture(t);
  const mixed='你们原来怎么做，如果数据翻十倍呢？';
  db.saveDocument({profileId:a,title:'已确认项目卡：2：仓储台',text:'我负责入库。'});
  for(const q of [earlier,'具体谁负责审批？','那具体哪块是你本人负责的？','所以审批是你做的吗？',mixed]){
    const result=ask(a,q,{previousQuestions:[earlier]});
    assert.deepEqual(result.items.map(i=>i.sourceId),[card.id],q);
    if(q===mixed)assert.equal(result.mixedScenario,true);
    assert.match(ask(b,q,{previousQuestions:[earlier]}).items[0].text,/没有参与审批/u);
  }
  const exact=db.saveQA({profileId:a,question:earlier,answer:'我负责退款审批。'});
  assert.equal(ask(a,earlier).answer,exact.answer);
});
