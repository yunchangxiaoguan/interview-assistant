'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const questions = import('data:text/javascript;base64,' + fs.readFileSync(require.resolve('./questions.js')).toString('base64'));
const {findCommonAnswer, chooseAnswer} = require('./common-bank.cjs');
const {buildMessages} = require('./providers.cjs');
const {openStore} = require('./knowledge.cjs');
const empty = {decision:'none', items:[]};

test('repeated spoken definitions require the same term, no literal name and no additional task', async () => {
  const {resolveSpeechTerms, uncertainSpeechTerm} = await questions;
  const raw = '我想想啊。你这里边提到了Hannes，你能给我解释一下Hannes是什么吗。';
  const agent = 'Agent 的工具调用怎么编排？';
  const route = (text, previous='', options={}) => {
    const parsed = resolveSpeechTerms(text,previous);
    return chooseAnswer(parsed.question,empty,{uncertainTerm:uncertainSpeechTerm(parsed.choices),
      previous:previous?[{role:'user',content:previous}]:[],modelAvailable:true,...options});
  };
  for (const wording of [raw,'前面提到 Hanis，解释一下 Hanis 是什么意思？','刚才说到 Harnes，讲一下 Harnes 指什么？']) {
    assert.match(route(wording).answer,/^如果您说的是 Agent Harness/);
    const certain = route(wording,agent);
    assert.equal(certain.decision,'direct');
    assert.match(certain.answer,/^Agent Harness/);
    assert.equal(certain.items[0].sourceId,'common:234');
  }
  for (const text of [raw.replace('解释一下Hannes','解释一下Hanis'),raw.replace('解释一下Hannes','解释一下Harness'),
    raw.replace('解释一下Hannes','解释一下HNSW'),raw.replace('解释一下Hannes','解释一下Han nes'),
    raw.replace('提到了Hannes','提到了同事 Hannes'),raw.replace('是什么吗','是谁'),
    raw.replace('这里边','项目里'),raw+'只讲权限校验。',raw+'再举一个你做过的例子。']) {
    for (const previous of ['',agent]) assert.notEqual(route(text,previous).decision,'direct',text);
  }
  assert.notEqual(route(raw,agent,{conditions:{role:'项目负责人'}}).decision,'direct');
  const prior = '上一题讲的是 Agent 项目负责人 Hannes。';
  assert.deepEqual(resolveSpeechTerms(raw,prior),{question:raw,choices:null});
  assert.notEqual(route(raw,prior).decision,'direct');
});

test('the observed English noun slot permits both fast-speech variants and preserves Earnest as a person or adjective', async () => {
  const {resolveSpeechTerms} = await questions;
  const plain = 'What does an agent Harness do with tools?';
  for (const variant of ['earnest','Ernest']) {
    const raw = plain.replace('Harness',variant);
    assert.deepEqual(resolveSpeechTerms(raw), {question:plain,choices:null});
    for (const modelAvailable of [true,false]) {
      const answer = chooseAnswer(plain, empty, {modelAvailable});
      assert.equal(answer.decision, 'direct');
      assert.match(answer.answer, /^An agent harness checks whether a tool call is allowed/);
      assert.equal(answer.items[0].sourceId, 'common:234');
    }
    const qualified = plain.slice(0,-1) + ' when a tool times out in your project?';
    assert.equal(findCommonAnswer(resolveSpeechTerms(qualified.replace('Harness',variant)).question), null);
  }
  for (const raw of ['What does an earnest agent do with tools?', 'Is the agent earnest about using tools?',
    'What does Agent Ernest do with tools?', 'What does an agent named Earnest do with tools?',
    'What does an agent named Ernest do with tools?', 'What does an agent do in earnest with tools?']) {
    assert.deepEqual(resolveSpeechTerms(raw, plain), {question:raw,choices:null});
    assert.equal(findCommonAnswer(raw), null);
  }
});

test('synthetic agent questions correct only the submitted text and retain each provider spelling', async () => {
  const {QuestionCollector, resolveSpeechTerms} = await questions;
  for (const alias of ['Hannes','Hanis','Harnes']) {
    const collector = new QuestionCollector({now:()=>0});
    const raw = '你了解过 Agent ' + alias + ' 吗？';
    collector.accept({segmentId:'s1', source:'system', isFinal:true, revision:1, text:raw});
    const normalized = collector.flush(700);
    assert.equal(normalized, raw.replace(alias, 'Harness'));
    assert.equal(collector.lastTurn.rawQuestion, raw);
    assert.equal(collector.lastTurn.segments[0].rawText, raw);
    assert.equal(collector.lastTurn.choices, null);
    assert.equal(findCommonAnswer(normalized)?.id, 234);
    assert.equal(resolveSpeechTerms('那 '+alias+' 是什么？', '刚才说的是智能体的工具调用。').question, '那 Harness 是什么？');
  }
});

test('a standalone homophone gives a conditional spoken first sentence without a selection', async () => {
  const {resolveSpeechTerms, uncertainSpeechTerm} = await questions;
  for (const raw of ['你听说过 Hannes 吗？','Hanis 是什么意思？','What is Harnes?','Hannes？']) {
    const {question, choices} = resolveSpeechTerms(raw);
    assert.equal(question, raw);
    const uncertainTerm = uncertainSpeechTerm(choices);
    assert.equal(uncertainTerm, 'harness');
    for (const modelAvailable of [true, false]) {
      const answer = chooseAnswer(question, empty, {uncertainTerm, modelAvailable});
      assert.equal(answer.decision, 'direct');
      assert.match(answer.answer, /^如果您说的是 Agent Harness，.*工具/);
      assert.doesNotMatch(answer.answer, /HNSW|[？?]/);
    }
    assert.equal(chooseAnswer(question, empty, {uncertainTerm, conditions:{role:'测试工程师'}}).decision, 'none');
  }
});

test('explicit physical, personal and algorithm meanings survive technical context', async () => {
  const {resolveSpeechTerms} = await questions;
  for (const raw of ['What is a wiring harness?', '汽车线束的 Harness 有什么作用？','怎么装汽车 wiring Harnes？','同事 Hannes 是做什么的？',
    'Agent 项目负责人 Hannes 做了什么？','Hannes，是新同事的名字，你知道吗？','Hannes 是谁？','智能体工具的项目名叫 Hannes，为什么？',
    'Hannes 说 Agent 要做工具编排，是什么意思？','Hannes 在 HNSW 向量索引里有什么作用？','向量索引 HNSW 是什么意思？']) {
    assert.deepEqual(resolveSpeechTerms(raw, 'Agent 工具调用怎么做？'), {question:raw, choices:null});
    assert.equal(findCommonAnswer(raw), null);
  }
});

test('a correction retains project questions, comparisons and appended constraints', async t => {
  const {resolveSpeechTerms, uncertainSpeechTerm} = await questions;
  const store = openStore(':memory:');
  t.after(() => store.close());
  const profile = store.saveProfile({name:'合成人物'}).id;
  for (const raw of ['你们项目里 Agent Hannes 实际用了多少工具？',
    'Agent Hanis 是什么？只讲权限校验。','Agent Harnes 是什么，再比较一下 HNSW？']) {
    const {question,choices} = resolveSpeechTerms(raw);
    assert.equal(question, raw.replace(/Hannes|Hanis|Harnes/, 'Harness'));
    assert.equal(choices, null);
    assert.equal(findCommonAnswer(question), null);
    const answer = chooseAnswer(question, store.search(profile, question, {spoken:true}), {modelAvailable:false});
    assert.ok(!answer.items.some(item => item.sourceId==='common:234'));
  }
  const raw = '你听过 Hanis 吗？只讲失败时怎么恢复。';
  const {question,choices} = resolveSpeechTerms(raw);
  const uncertainTerm = uncertainSpeechTerm(choices);
  assert.equal(chooseAnswer(question, empty, {uncertainTerm, modelAvailable:true}).decision, 'none');
  const prompt = buildMessages({question, uncertainTerm}).at(-1).content;
  assert.ok(prompt.includes(raw));
  assert.match(prompt, /如果您说的是 Agent Harness/);
});
