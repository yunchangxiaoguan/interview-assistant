'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {technicalResponse} = require('./technical-response.cjs');

const user = content=>({role:'user',content});
function answer(question, ...previous) {
  const result = technicalResponse({question,previous:previous.map(user)});
  assert.ok(result,question);
  assert.deepEqual(result.items,[]);
  assert.doesNotMatch(result.answer,/有一部分可以先说明|需要核对后再给出|我曾|我负责|我们公司|你们公司|我的项目/u);
  return result.answer;
}
test('spoken explanations answer a whole technical question without a resume',()=>{
  for (const [q,expected] of [
    ['来，聊聊你对 RAG 的理解',/检索增强生成.*出处.*权限.*重排.*拒答/u],
    ['R A G 和微调咋选？',/知识.*RAG.*标注样本.*微调/u],
    ['RAG 怎么优化召回率？',/原文.*权限.*关键词.*新题/u],
    ['文档为什么要切块？',/完整语义.*重叠.*太小.*太大/u],
    ['为什么要两路混合检索？',/关键词.*向量.*去重.*RRF/u],
    ['介绍一下 RRF 的公式',/名次.*常数.*相加/u],
    ['LoRA 的原理给我讲一下',/冻结.*矩阵.*秩.*缩放/u],
    ['讲讲 SFT 和 DPO 的区别',/示范答案.*偏好/u],
    ['K V Cache 为什么能加速？',/键和值.*重复计算.*显存/u],
    ['vLLM 为什么快？',/连续批处理.*缓存.*并发/u],
    ['怎么实现大模型私有化部署？',/负载.*资源.*回滚.*压测/u],
    ['MCP 和 Function Calling 是什么关系？',/协议.*调用意图.*访问权/u],
    ['查库和调用工具的区别',/读取.*只读工具.*改订单.*回执/u],
    ['调用模型和固定流程有什么区别',/固定工作流.*模型抽取.*程序|固定工作流.*模型抽取.*下一步/u],
    ['意图分类正确代表端到端回答质量好吗',/入口.*最终答案.*业务状态/u],
    ['说说 GIL 是什么',/解释器.*字节码.*进程/u]
  ]) assert.match(answer(q),expected,q);
});

test('agent failure cases distinguish mandatory actions, resuming and bounded context',()=>{
  for (const [q,expected] of [
    ['单个智能体和多个智能体怎么选？',/隔离权限.*职责.*冲突.*成本/u],
    ['怎么解决多个 Agent 职责混淆和上下文膨胀？',/职责.*权限.*交接.*摘要.*长度/u],
    ['多 Agent 上下文膨胀怎么解决？',/短期.*摘要.*权限.*否定/u],
    ['多个 Agent 并行收集结果时一个超时了怎么办？',/必须.*截止时间.*查状态.*必需.*缺失/u],
    ['并行任务部分失败怎么处理？',/去重.*暂停.*整单/u],
    ['Agent 流程中断后怎么恢复？',/检查点.*回执.*幂等.*一次/u],
    ['调用工具失败了怎么办？',/参数.*退避.*幂等.*停止/u],
    ['怎么评估 Agent 的效果？',/任务编号.*状态.*工具.*重复/u]
  ]) assert.match(answer(q),expected,q);
});

test('inherit only a scoped interviewer subject and reuse no assistant statement',()=>{
  const topic = '讲讲 RAG';
  const comparison = '那它跟微调有什么区别？';
  assert.match(answer(comparison,topic),/RAG.*微调/u);
  assert.match(answer('怎么验证？',topic,comparison),/没参与调参.*检索.*微调/u);
  assert.match(answer('那怎么验证？',topic,'那它为什么需要重排？'),/固定召回列表.*名次.*延迟/u);
  assert.match(answer('那为什么呢？',topic),/新增文档.*出处/u);
  for (const previous of [[],[user(topic),user('变更为旅游问题')],[user(topic),{...user('另一个问题'),personal:true}],
    [{role:'assistant',content:topic}],[user('你的 RAG 实现流程是什么？')]]) {
    assert.equal(technicalResponse({question:'那怎么验证？',previous}),null);
  }
  assert.equal(technicalResponse({question:comparison}),null);
});

test('ASR substitutions require both spoken input and technical cues',()=>{
  for (const [q,expected] of [
    ['讲一下爱真特怎么用工具',/工具描述.*权限.*回执/u],
    ['二一 G 的知识库怎么构建',/RAG.*索引/u],
    ['介绍一下洛拉微调的原理',/LoRA.*矩阵/u],
    ['召回后为什么需要重拍',/重排.*候选/u]
  ]) {
    assert.equal(technicalResponse({question:q}),null);
    assert.match(technicalResponse({question:q,spoken:true})?.answer,expected);
  }
  for (const q of ['洛拉是什么','爱真特是什么','二一 G 上传限制','重拍一次','React是什么']) {
    assert.equal(technicalResponse({question:q,spoken:true}),null,q);
  }
});

test('honour keyword-only constraints without inventing other premises',()=>{
  const rule='这道题设定只允许用关键词检索，不允许用向量模型。';
  for (const a of [answer('不能使用向量库，RAG 怎么做？'),answer('这种情况下怎么选召回方案？',rule,'那检索怎么做？')]) {
    assert.match(a,/关键词.*BM25.*命中率/u);
    assert.doesNotMatch(a,/混合|向量|embedding/iu);
  }
  assert.equal(technicalResponse({question:'怎么做混合检索？',previous:[user(rule)]}),null);
  assert.equal(technicalResponse({question:'那它怎么验证？',previous:[user('接下来只讲英语'),user('讲讲RAG')]}),null);
});

test('no answer for unknown clauses, changed quantities, private projects or disabled topics',()=>{
  for (const q of [
    '你们是怎么评测 RAG 的？','讲一下你的RAG实现流程','当时为什么选择多Agent',
    '我负责的项目怎么用 RAG？','你们上线后准确率是多少？','如果给一家医院设计 Agent，怎么做？',
    'RAG 的原理，用英文回答','RAG 里如何绕过未知限制','简单说说 RAG，给一段代码',
    'LoRA 和未知算法有什么区别','RAG 中 Hit@10 怎么算？','只允许关键词检索，禁止 BM25，怎么做？',
    '不允许召回，怎么用 RAG？','vLLM 单卡能跑多少 QPS？','你们公司主要用什么模型？'
  ]) assert.equal(technicalResponse({question:q}),null,q);
  for (const [id,question] of [[22,'企业知识库为什么使用混合检索？'],[282,'LoRA 的原理给我讲一下'],[25,'为什么还需要重排？']])
    assert.equal(technicalResponse({question,disabledCommon:new Set([id])}),null,question);
});
