'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {hasSourceContradiction,streamAnswer,buildMessages}=require('./providers.cjs');

const card={title:'已确认项目卡：1：青禾订单助手',kind:'document',evidenceType:'本人确认项目卡',
  text:'我只负责检索评测，没有参与审批。'};
const bad='我主导了退款审批，上线后成功率达到了99.9%。[1]';
const observed={personalIntent:'project',personalMetric:true};

test('a valid citation cannot reverse the candidate’s explicit denial',()=>{
  for(const text of [bad,'我负责审批。','退款审批由我主导。[1]','我参与了退款审批流程。','我当时**负责**退款审批。'])
    assert.equal(hasSourceContradiction(text,[card]),true,text);
  for(const text of ['我只负责检索评测，没有参与审批。','我并没有主导退款审批。','退款审批不是我负责的。','审批由另一位同事负责，我做的是检索评测。',
    '我负责检索评测，对比退款审批前后的检索结果。','我负责退款审批样本的检索评测。','假如我负责审批，我会先排查重复提交。','面试官问：“我主导了退款审批吗？”','`我负责审批` 是一个错误示范。'])
    assert.equal(hasSourceContradiction(text,[card]),false,text);
  const limited={...card,text:'我参与过审批，但没有主导审批。'};
  assert.equal(hasSourceContradiction('我参与了审批。',[limited]),false);
  assert.equal(hasSourceContradiction('我主导了审批。',[limited]),true);
  assert.equal(hasSourceContradiction('我负责审批。',[{...card,text:'审批不是我负责的。'}]),true);
});

test('only a matching personal measurement supports a claimed result',()=>{
  const text='我把退款成功率提升到了97.4%。[1]';
  const success={...card,text:'退款成功率为 97.40%。'};
  for(const item of [card,{...card,text:'假设退款成功率97.4%。'},{...card,text:'退款成功率目标97.4%。'},
    {...card,text:'团队把退款成功率提升到了97.4%。'},{kind:'qa',title:'退款成功率有97.4%吗？',text:'只测过90%。'},
    {...card,text:'检索命中率97.4%。'},{...card,text:'支付成功率97.4%。'},
    {...success,sourceId:'common:12'},{...success,evidenceType:'项目文档'}])
    assert.equal(hasSourceContradiction(text,[item]),true,JSON.stringify(item));
  for(const item of [success,{kind:'qa',title:'退款成功率多少？',text:'97.4%。'}])
    assert.equal(hasSourceContradiction(text,[item]),false);
  assert.equal(hasSourceContradiction('成功率达到了99.9%。',[],observed),true);
  assert.equal(hasSourceContradiction('我们当时的退款成功率是97.4%。',[{...card,text:'团队退款成功率97.4%。'}]),false);
  assert.equal(hasSourceContradiction('我们退款成功率达到99%。',[]),true);
  assert.equal(hasSourceContradiction('上线后成功率达到了99.9%。',[card]),true);
  assert.equal(hasSourceContradiction('我实测 P99 延迟为 75ms。',[]),true);
  assert.equal(hasSourceContradiction('我实测 P99 延迟为 75ms。',[{...card,text:'P99 延迟 75 毫秒。'}]),false);
  assert.equal(hasSourceContradiction(text,[...Array(5).fill(card),success]),true);
  assert.equal(hasSourceContradiction(text,[{...card,text:'字'.repeat(6000)+success.text}]),true);
});

test('technical examples, targets and comparisons do not become personal claims',()=>{
  for(const text of ['假设我把成功率提升到99%，还要看分母。','题设要求成功率达到99.9%。','我会对比成功率97%和98%时的样本。','我没有把成功率提升到99%。',
    '我们未测成功率，99.9%是目标。','例如，成功率是99.9%。','我的目标是将成功率提高到99%。','我只做了检索评测，团队目标是成功率99%。'])
    assert.equal(hasSourceContradiction(text,[card],observed),false,text);
  assert.equal(hasSourceContradiction('成功率是99.9%时，需考虑精度。',[]),false);
});

async function run(chunks,claimContext){
  const visible=[];
  const packets=chunks.map(content=>'data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n');
  const answer=await streamAnswer({model:'demo',apiKey:'fixture',claimContext,
    messages:buildMessages({question:'请说明',...claimContext}),onText:t=>visible.push(t),
    fetchFn:async()=>new Response(packets.join('')+'data: [DONE]\n')});
  assert.equal(answer,chunks.join(''));
  return visible;
}
test('SSE keeps the raw result for fallback without appending a contradicted sentence',async()=>{
  const context={...observed,items:[card]};
  const first='我只做了检索评测。';
  assert.deepEqual(await run([...first,...bad],context),[first]);
  assert.deepEqual(await run(['成功率为 9','9.','9%'],{...observed,items:[]}),[]);
  assert.equal((await run([first+'没','有参与审批'],context)).join(''),first+'没有参与审批');
  assert.deepEqual(await run(['先检查','文字层。'],{items:[],generalAdvice:true}),['先检查','文字层。']);
  assert.deepEqual(await run([bad],undefined),[bad]);
});
