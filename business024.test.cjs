'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {businessResponse, isCompanyQuestion} = require('./business-response.cjs');
const user = content=>({role:'user', content});
const ask = (question, previous=[], companyFacts=[])=>businessResponse({question, previous, companyFacts});
const web={title:'已核对官网：虚构松桥', sourceId:'S', text:'主营仓储管理服务。'};
const job={title:'已核岗位说明：虚构松桥', sourceId:'J', text:'面向分拣中心建设异常预警平台。'};
const input='比方说，一个园区，有跨部门问答，资料更新很快，每个人的权限还各不一样，得实时，您会从哪下手，出了问题咋发现？';

test('长口语问题把授权、实时来源、超时和验证同时保留下来',()=>{
  const {answer,items}=ask(input,[],[job,web]);
  assert.match(answer,/来源.*权限.*业务源.*更新时间.*撤权.*过期.*最后.*越权.*延迟/u);
  assert.doesNotMatch(answer,/岗位说明|面向分拣中心|我负责/u);
  assert.deepEqual(items,[]);
  const scoped=ask('然后取消实时要求，如何验收？',[user(input)]).answer;
  assert.match(scoped,/越权/u);
  assert.doesNotMatch(scoped,/更新时间|延迟/u);
});
test('自然语言查数、混合文档和无关技术提问走不同路径',()=>{
  const analytics=ask('如果给一家零售企业做自然语言查数，怎么保证查询对？').answer;
  assert.match(analytics,/指标字典.*只读.*越权.*报表/u);
  const mixed=ask('如果我要在企业里部署问数助手，不能走外网，有结构化的表，也有一堆非结构化文档，怎么设计？');
  assert.match(mixed.answer,/内网.*指标字典.*只读.*原文.*关联.*冲突.*复算/u);
  assert.equal(ask('怎么查询数据库？'),null);
  assert.equal(ask('什么是非结构化数据？'),null);
});
test('只给出本轮补充条件时能继承上轮业务和未解除的限制',()=>{
  const prev=[user('如果给一家园区做只能用关键词的内网问答系统，怎么设计？'),
    user('那如果要跨部门且只读呢？')];
  const follow=ask('实时性如何保证？',prev);
  assert.match(follow.answer,/内网.*关键词.*部门.*更新时间.*只开放查询.*拒绝.*过期/u);
  assert.equal(ask('实时性如何保证？',[{...prev[0],personal:true}]),null);
  assert.equal(ask('实时性如何保证？',[{...prev[0],role:'assistant'}]),null);
});
test('陌生行业按操作选方案，条件式的职责不能当成历史项目',()=>{
  assert.match(ask('假设你负责给一家养殖场做异常预警，这个怎么落地？').answer,/预警.*阈值.*缺失.*漏报/u);
  assert.match(ask('如果要你负责工单自动分流，怎么验收？').answer,/错派.*复核.*重分/u);
  assert.equal(ask('你负责过的工单自动分流是怎么验收的？'),null);
  const payment=ask('一家商户的退款助手只能读不能写，超时能直接重试吗？').answer;
  assert.match(payment,/只核实.*申请单号.*写请求直接拒绝.*不能代为重试.*没有新增交易/u);
  assert.doesNotMatch(payment,/事务|预留|幂等/u);
});
test('同一目标的资料有名有据，第二段只讲迁移方案',()=>{
  const q='你怎么看我们公司的业务和这个岗位？';
  const result=ask(q,[],[web,job]);
  assert.deepEqual(result.items.map(c=>c.sourceId),['S','J']);
  const parts=result.answer.split('\n\n');
  assert.equal(parts.length,2);
  assert.match(parts[0],/官网.*仓储.*岗位说明.*预警/u);
  assert.match(parts[1],/基线.*值班人员.*误报/u);
  assert.doesNotMatch(result.answer,/我做过|我负责|我主导/u);
  assert.equal(isCompanyQuestion('你了解过虚构松桥科技吗？'),true);
  assert.match(ask('那如何验证？',[user(q)],[web,job]).answer,/预警提前量/u);
  assert.deepEqual(ask('比如你负责这家企业的售后工单流转，应该咋处理？',[],[web,job]).items,[]);
});
test('未绑定、异名、冲突、重复版本及仅有招聘需求时不推断部署',()=>{
  for (const facts of [
    [{...web,title:'已核官网'}],
    [web,{...job,title:'已核JD：虚构江海'}],
    [web,{...web,sourceId:'T',text:'主营保险理赔。'}],
    [{...web,text:'已上线智能查单服务。'},{...job,text:'尚未上线智能查单服务。'}]
  ]) {
    const {answer,items}=ask('你了解我们公司吗？',[],facts);
    assert.deepEqual(items,[]);
    assert.match(answer,/没核实.*假设/u);
    assert.doesNotMatch(answer,/仓储|保险理赔|预警平台|智能查单/u);
  }
  const unknown=ask('我们公司已经部署了哪些模型？',[],[job]);
  assert.match(unknown.answer,/没有核实.*配置.*模型版本\n?。?\n\n如果要接入/u);
  assert.deepEqual(unknown.items,[]);
});
