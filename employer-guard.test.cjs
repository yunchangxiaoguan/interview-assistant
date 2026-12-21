'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openStore } = require('./knowledge.cjs');
const { businessResponse } = require('./business-response.cjs');

const short = '虚构木花科技', long = '虚构木花科技服务公司';
const job = '岗位要求开发物流查询助手。';
const interview = '业务团队需要做知识问答。\n具体项目分配尚未确定。';
function fixture(t) {
  const store = openStore(':memory:');
  const profileId = store.saveProfile({name:'虚构甲'}).id;
  t.after(() => store.close());
  const add = (kind, name, text) => store.saveDocument({profileId, title:'已核'+kind+'：'+name,
    sourceName:'合成样例', text});
  const facts = question => store.companyEvidence(profileId, question);
  const ask = (question, previous = []) => businessResponse({question, previous, companyFacts:facts(question)});
  return {store, profileId, add, facts, ask};
}

test('前后缀相似的单位不相等，指定完整目标才引用，换掉或并列均不串用', t => {
  const {add, facts} = fixture(t);
  add('JD', short, job);
  for (const q of ['我们公司是'+long+'，你了解这个岗位吗？', '了解'+long+'吗？', '我们公司“'+long+'”的业务呢？',
    '换成'+long+'，你了解这个岗位吗？', '我们公司是北部'+short+'，谈谈这个岗位。', '换家公司，这个岗位呢？']) {
    assert.equal(facts(q).length, 0, q);
  }
  add('官网', long, '主营虚构的营养咨询服务。');
  assert.equal(facts('了解我们公司吗？').length, 0);
  assert.equal(facts(short+'和'+long+'的岗位有什么差别？').length, 0);
  for (const name of [short, long]) for (const marker of ['我们公司是', '我们公司', '目标单位：']) {
    const q = marker+name+'，你了解这个岗位吗？';
    assert.deepEqual(facts(q).map(d=>d.title.split('：')[1]), [name], q);
  }
});

test('正文显式单位与标题冲突时整组停用，包括较晚出现的声明', t => {
  const {add, facts, ask} = fixture(t);
  add('JD', short, job);
  add('官网', short, '单位全称：'+short+'\n主营货物运输服务。\n'+'说明。'.repeat(1090)+'\n单位全称：'+long);
  assert.equal(facts('你了解我们公司吗？').length, 0);
  assert.doesNotMatch(ask('你了解我们公司吗？').answer, /货物运输|物流查询/);
});

test('访谈单独绑定，定岗问题只引用直接说明，位置能回到来源原句', t => {
  const {store, profileId, add, ask} = fixture(t);
  add('JD', short, job);
  const doc = add('访谈', short, '单位全称：'+short+'\r\n'+interview);
  const answer = ask('这个岗位具体是分到哪个项目，定了吗？');
  assert.match(answer.answer, /访谈说明/);
  assert.match(answer.answer, /未确定/);
  assert.equal(answer.items.length, 1);
  const [item] = answer.items;
  assert.equal(item.sourceId, doc.id);
  assert.equal(item.text, '具体项目分配尚未确定');
  assert.equal(item.text, doc.text.slice(item.location.start,item.location.end));
  assert.equal(item.location.sourceName, doc.sourceName);
  assert.ok(store.search(profileId, '我负责过知识问答吗？').items.every(d => d.sourceId !== doc.id));
  assert.match(ask('具体分配确定了吗？').answer, /未确定/);
  assert.doesNotMatch(ask('这个岗位分哪个项目？').answer, /物流查询/);
});

test('岗位方向不能证明上线或定岗，反向声明冲突时拒绝引证', t => {
  const {add, ask} = fixture(t);
  add('JD', short, '岗位要求熟悉已部署的虚构引擎。');
  for (const q of ['我们公司线上用的是哪个模型？','我们公司用的什么技术栈？','我们公司部署了哪套系统？','这个岗位已经定岗了吗？']) {
    const answer = ask(q);
    assert.equal(answer.items.length,0,q);
    assert.doesNotMatch(answer.answer, /虚构引擎/);
    assert.match(answer.answer, /未确定|没核实|没有核实|无法确认/);
  }
  add('官网', short, '目前尚未部署任何模型。');
  assert.equal(ask('了解我们公司吗？').items.length, 0);
});

test('不拼接单位标签与业务团队，追问换到无资料目标时不回填旧单位', t => {
  const {add, ask, facts} = fixture(t);
  add('访谈', long, '单位全称：'+long+'\n'+interview);
  const previous = [{role:'user',content:'我们公司是'+long+'，你了解这个岗位吗？'}];
  assert.equal(ask('那我们公司是'+short+'，这个岗位呢？',previous).items.length,0);
  add('JD', short, '单位全称：'+short+'\n业务团队：'+long+'\n'+job);
  assert.equal(facts('目标单位：'+short+'，那个岗位呢？').length, 0);
  assert.equal(ask('目标单位：'+long+'，这个岗位分哪个项目？').items.length, 1);
});

test('换目标时仅用当前资料，行业后缀不作为识别单位的必要条件', t => {
  const {add, ask} = fixture(t);
  const old = '虚构月耳', current = '虚构羽毛';
  add('官网', old, '制造工厂设备需要维修。');
  assert.equal(ask('你了解'+current+'吗？这个岗位如何？').items.length,0);
  const changed = add('JD', current, '产品开发需要做智能客服。');
  const history = [{role:'user',content:'我们公司是'+old+'，你如何设计维修助手？'}];
  for (const q of ['那我们公司'+current+'，这个岗位要如何起步？','应聘'+current+'，你准备怎样开展该岗位的工作？']) {
    const result = ask(q,history);
    assert.deepEqual(result.items.map(item=>item.sourceId),[changed.id]);
    assert.doesNotMatch(result.answer,/维修|工厂/);
  }
});

test('官网仅说明产品上线时，不能据此断言生产模型，未确定信息只能用于定岗问答', t => {
  const {add, ask} = fixture(t);
  add('官网', short, '我们的培训问答产品已正式上线。');
  add('访谈', short, '本次具体做哪项工作暂时不确定。');
  assert.equal(ask('我们公司使用什么模型？').items.length, 0);
  assert.equal(ask('我们公司的业务呢？').items.length, 1);
  const result = ask('这个岗位具体做哪项工作，确定了吗？');
  assert.match(result.answer,/当时尚未确定/);
  assert.deepEqual(result.items.map(item=>item.evidenceType),['已核访谈说明']);
});
