'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {planInterview}=require('./intent-plan.cjs');

const parts=(question,previous=[],heardTopics=[])=>planInterview({question,previous,heardTopics}).parts;
const summary=(...args)=>parts(...args).map(p=>p.kind+'/'+p.angle);
const user=content=>({role:'user',content});

test('口语转场保留每个问题，假设场景不沿用个人履历',()=>{
  for(const question of [
    '你之前负责什么，RAG的原理是什么，如果换到仓库你如何做？',
    '嗯，你当时做了哪些工作？其次讲讲向量检索原理。假设给门店做一个导购助手，怎么落地？',
    '你个人承担了什么然后什么是多智能体以及假如让你来设计电商退款流程怎么做'
  ]) assert.deepEqual(summary(question),['personal/duty','technical/mechanism','business/mechanism']);
});

test('同一对象的多个角度分别找材料，不吞掉后续的量化问题',()=>{
  assert.deepEqual(summary('你说的系统输入是什么，输出是什么，用了哪些技术，平均时延是多少？'),
    ['personal/input','personal/output','personal/stack','personal/metric']);
  assert.deepEqual(summary('简历上那个项目是做什么的，谁负责数据清洗，最后准确率多少？'),
    ['personal/intro','personal/duty','personal/metric']);
  assert.deepEqual(summary('你们用了什么模型为什么选它，实际效果怎么验证？'),
    ['personal/model','personal/mechanism','personal/quality']);
});

test('个人上下文可承接短追问，技术原理与换题不索要个人举证',()=>{
  const previous=[user('你们的项目用的是哪个大模型？'),{role:'assistant',content:'我用了Redis和SQL。'}];
  const [p]=parts('参数量多大？',previous);
  assert.equal(p.kind,'personal');
  assert.equal(p.followup,true);
  assert.deepEqual(p.terms,['大模型']);
  for (const q of ['一般怎么做微调？','换个话题，Redis怎么做的？','不问简历，讲讲Agent的原理。']) {
    const [current]=parts(q,previous);
    assert.equal(current.kind,'technical');
    assert.ok(!current.terms.includes('大模型'));
  }
  assert.equal(parts('它有什么用？',[...previous,user('换个话题，SQL 是什么？')])[0].terms[0],'SQL');
});

test('只接收公开技术标签，显式新对象和改问优先',()=>{
  const history=[user('什么是RAG？')];
  const heard=['redis','姓名与指标等额外文本'];
  assert.deepEqual(parts('这一步如何优化？',history,heard)[0].terms,['Redis']);
  assert.deepEqual(parts('那微调怎么做？',history,heard)[0].terms,['微调']);
  assert.deepEqual(parts('不是问SQL，而是问BM25的原理。',history,heard)[0].terms,['BM25']);
  assert.equal(parts('多大？',[{role:'assistant',content:'你用过大模型。'}])[0].followup,false);
});

test('不把招聘方的工作当作本人履历，前公司与应聘方分开',()=>{
  assert.deepEqual(summary('你在上一家公司做了哪些工作？这个岗位负责什么？').map(s=>s.split('/')[0]),['personal','company']);
  assert.equal(parts('我们公司在做客服工单，入职后你会怎么做？')[0].kind,'company');
  assert.equal(parts('假如让你负责仓库分拣系统，你会怎么设计？')[0].kind,'business');
  assert.equal(parts('什么是HNSW？')[0].kind,'technical');
  assert.equal(parts('那呢？')[0].kind,'other');
  assert.deepEqual(parts(''),[]);
});

test('历史个人责任之后可直接问技术条件，假设本身不等同陌生业务',()=>{
  const history=[user('你们项目里由谁负责验收？')];
  for(const question of ['如果接口超时怎么重试？','如何避免死锁？','线程和进程有什么区别？']) {
    assert.equal(parts(question,history)[0].kind,'technical');
  }
});

test('介绍尾声的邀请只反问，实际前置请求仍需保留',()=>{
  for(const q of [
    '我先介绍一下岗位，我们这边做客服，团队配合挺多的，你还有什么想了解的吗？',
    '我介绍完了，还有什么问题吗？',
    '你对我们这边还有没有其他的疑问呢？',
    '你看，我们公司这边你还有哪些问题需要了解？',
    '有想问我的问题吗？'
  ]) assert.deepEqual(summary(q),['invitation/role']);
  assert.deepEqual(summary('介绍一下你的项目，你有什么想问我的吗？'),['personal/intro','invitation/role']);
  assert.equal(parts('那怎么做？',[user('还有问题吗？')])[0].kind,'other');
});

test('客户咨询、工程故障、项目难点不能变成邀请反问',()=>{
  for(const q of [
    '客户有什么想问我的吗？','排障时，还有什么问题吗？','接口调试完之后还有什么问题？',
    '你们做项目时遇到什么问题，怎么解决？','简历里提到的这块还有什么难点吗？'
  ]) assert.ok(parts(q).every(p=>p.kind!=='invitation'));
});

test('个人薪酬和到岗独立处理，业务数据和在职工作不混入',()=>{
  assert.deepEqual(summary('你的月薪预期是多少，最快什么时候能到岗？'),['terms/role','terms/role']);
  for(const q of ['下周能入职吗？','你期望的待遇是多少？','需要多久交接才能到职？']) assert.equal(parts(q)[0].kind,'terms');
  for(const q of ['如何统计员工工资？','入职后你如何开展这个岗位的工作？','如何设计考勤到岗率的报表？']) assert.notEqual(parts(q)[0].kind,'terms');
});

test('要求候选人自评或说明经历迁移，与技术方法分开',()=>{
  for(const q of ['你的编码能力如何？','平时会写代码吗？','你自己写技术文档怎么样？','你之前为什么转行？','你觉得上一段工作经历对这个岗位有什么帮助？']) {
    assert.deepEqual(summary(q),['personal/ability']);
  }
  for(const q of ['文档解析的原理是什么？','你怎么写 Python 代码实现二分查找？','你们的数据迁移是怎么做的？']) assert.notEqual(parts(q)[0].angle,'ability');
});

test('模型及参数量、节点及其输入输出、单次时长与提速按不同角度接续',()=>{
  const q='你们模型叫什么，参数量有多大，里面有哪些节点，输入和输出分别是什么，再一个跑一单多少秒，体量呢，如何提速？';
  assert.deepEqual(summary(q),['model','model','mechanism','input','output','metric','metric','optimization'].map(a=>'personal/'+a));
  assert.deepEqual(summary('你们的流程有几个节点，给它喂什么，最后出来啥？'),['personal/mechanism','personal/input','personal/output']);
  assert.deepEqual(summary('那具体叫什么呢？',[user('你当时部署的模型是什么？')]),['personal/model']);
  assert.deepEqual(summary('优化后多少秒？',[user('你们之前每次要多久？')]),['personal/metric']);
});
