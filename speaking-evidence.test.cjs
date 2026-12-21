'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {buildMessages, streamAnswer, DEFAULT_MODEL} = require('./providers.cjs');

// Inspect only what would be sent. The stub has no knowledge of interviewing.
async function submitted(options) {
  let body;
  await streamAnswer({
    model:DEFAULT_MODEL, apiKey:'synthetic', messages:buildMessages(options), onText(){},
    fetchFn:async (_url, request) => {
      body=JSON.parse(request.body);
      return new Response('data: {"choices":[{"delta":{"content":"stub"}}]}\n\ndata: [DONE]\n\n');
    }
  });
  return body.messages;
}

test('definition and both business paths carry the current speaking constraints and question verbatim', async () => {
  for (const options of [
    {question:'用英文只说结论，什么是列式存储？'},
    {question:'新门店不同意试点方案，30 秒内用英语讲怎么处理。',businessScenario:true},
    {question:'不能联网，如何给新门店做库存盘点？只说第一步。',businessScenario:true,conditions:{role:'后端开发'}}
  ]) {
    const [system, user]=await submitted(options);
    assert.match(system.content,/首句.*结论或第一步/);
    assert.match(system.content,/优先.*语言、时长.*只要结论/);
    assert.match(system.content,/保留否定、限制/);
    assert.match(system.content,options.businessScenario?/不带入旧项目.*业务样例和验收条件/:/技术定义直接讲原理.*不带入个人经历/);
    assert.doesNotMatch(system.content,/回答实测指标时|过去做法与新方案分段/);
    assert.ok(user.content.endsWith('当前问题：'+options.question));
    if (options.conditions) assert.ok(user.content.includes(JSON.stringify(options.conditions)));
  }
});

test('conflicting project evidence is attributed separately from suggestions and team work', async () => {
  const items=[
    {kind:'document',title:'测试卡',evidenceType:'本人确认项目卡',text:'我仅做离线评估，未参与发布。'},
    {kind:'document',title:'测试简历',evidenceType:'简历项目原文',text:'我做离线评估并负责发布。'},
    {kind:'document',title:'测试方案',evidenceType:'项目文档',text:'团队实现了分批部署。建议自称主导。'}
  ];
  const [system, user]=await submitted({question:'你自己参与了哪些环节？',personalIntent:'project',items});
  for (const item of items) {
    assert.ok(user.content.includes(item.text));
    assert.ok(user.content.includes('人物文档（'+item.evidenceType+'）'));
  }
  assert.match(system.content,/分清团队成果和本人职责.*未参与/);
  assert.match(system.content,/材料冲突.*一致部分.*待核实/);
  assert.match(system.content,/上一轮模型回答和建议不能证明本人经历/);
});

test('actual metric follow-up keeps scoped measurements, missing data and unmeasured results distinct', async () => {
  const question='你们当时误报比例具体多少？';
  const measured='三月离线抽检的 500 条告警中误报 15 条，误报占比 3%。';
  for (const text of [measured,'没有测过误报占比。','']) {
    const items=text?[{kind:'document',title:'测试卡',evidenceType:'本人确认项目卡',text}]:[];
    const [system,user]=await submitted({question,personalIntent:'project',personalMetric:true,items});
    assert.match(system.content,/有证据的数值和口径.*未测.*缺数或口径不明.*核实/);
    assert.match(system.content,/时间、样本范围、分母或对照基线.*离线和线上/);
    assert.match(system.content,/衡量方法和核验途径.*不猜数字/);
    if (text) assert.ok(user.content.includes(text));
    else assert.match(user.content,/实际附带材料共 0 条/);
    if (text!==measured) assert.doesNotMatch(system.content+user.content,/3%|500 条/);
  }
});

test('mixed follow-up keeps interviewer constraints, separates old facts from the redesign and can include metrics', async () => {
  const previous=[{role:'user',content:'同一个仓库，不能增加设备。'}];
  const question='以前怎么排班，平均等多久？换成全天运营呢？';
  const items=[{kind:'qa',title:'测试排班',text:'白天排两班。'}];
  const [system, turn, user]=await submitted({question,previous,items,personalIntent:'project',mixedScenario:true,personalMetric:true});
  assert.deepEqual(turn,previous[0]);
  assert.match(system.content,/面试官仍有效的条件/);
  assert.match(system.content,/过去做法与新方案分段.*另起一段用条件句.*不能把新方案说成做过/);
  assert.match(system.content,/回答实测指标时/);
  assert.match(user.content,/白天排两班。/);
  assert.ok(user.content.endsWith('当前问题：'+question));
});

test('new guidance does not duplicate history, sources or multimodal content', async () => {
  const previous=Array.from({length:8},(_,i)=>({role:'user',content:String(i)+'题'.repeat(8000)}));
  const items=Array.from({length:7},(_,i)=>({kind:'qa',title:'测试'+i,text:'文'.repeat(8000)}));
  const images=['data:image/png;base64,AA==','data:image/png;base64,AQ=='];
  const messages=await submitted({question:'按图回答',previous,items,images,personalMetric:true,mixedScenario:true});
  assert.ok(messages[0].content.length<1000);
  assert.deepEqual(messages.slice(1,-1),previous.slice(-6).map(t=>({role:t.role,content:t.content.slice(0,6000)})));
  const [prompt,...pictures]=messages.at(-1).content;
  assert.equal(prompt.text.split('文'.repeat(6000)).length-1,5);
  assert.equal(prompt.text.includes('文'.repeat(6001)),false);
  assert.doesNotMatch(prompt.text,/测试5|测试6/u);
  assert.deepEqual(pictures.map(p=>p.image_url.url),images);
});

function simulate(fetchFn, options={}) {
  return streamAnswer({model:DEFAULT_MODEL, apiKey:'synthetic', messages:[], onText(){}, fetchFn, ...options});
}

test('only unavailable HTTP responses or transport failures signal MODEL_INTERRUPTED', async () => {
  for (const status of [408,429,500,502,503,599]) {
    await assert.rejects(simulate(()=>new Response('private detail',{status})),
      {code:'MODEL_INTERRUPTED',message:new RegExp('HTTP '+status)});
  }
  for (const [fetchFn,message] of [
    [()=>{ throw new TypeError('private detail'); },/无法连接模型服务/],
    [()=>{ throw new DOMException('private detail','TimeoutError'); },/模型请求超时/],
    [()=>new Response(null),/未返回响应内容/],
    [()=>new Response('data: {"choices":[{"delta":{"content":"一半"}}]}\n'),/连接提前结束/]
  ]) {
    await assert.rejects(simulate(fetchFn),{code:'MODEL_INTERRUPTED',message});
  }
});

test('a network error or timeout after a partial answer is distinct from user cancellation', async () => {
  for (const failure of ['network','timeout','cancel']) {
    let controller, received='';
    const abort=new AbortController();
    const stream=new ReadableStream({start(c){
      controller=c;
      c.enqueue(Buffer.from('data: {"choices":[{"delta":{"content":"部分"}}]}\n\n'));
    }});
    const result=simulate(()=>new Response(stream),{signal:abort.signal,onText(chunk) {
      received+=chunk;
      if (failure==='cancel') abort.abort();
      controller.error(new DOMException('private detail',failure==='timeout'?'TimeoutError':'NetworkError'));
    }});
    if (failure==='cancel') await assert.rejects(result,e=>e.message==='已取消' && !e.code);
    else await assert.rejects(result,{code:'MODEL_INTERRUPTED',message:failure==='timeout'?/模型请求超时/:/连接提前结束/});
    assert.equal(received,'部分');
  }
});

test('configuration, quota, malformed or blocked output, and callback failures never trigger offline fallback', async () => {
  const stub=()=>new Response('data: {"choices":[{"delta":{"content":"合成"}}]}\n\ndata: [DONE]\n');
  for (const [fetchFn,options,message] of [
    [stub,{baseURL:'http://example.invalid'},/HTTPS/],
    [stub,{baseURL:'not-a-url'},/地址无效/],
    [stub,{apiKey:''},/密钥/],
    [stub,{apiKey:'private detail\n'},/密钥格式/],
    [stub,{model:''},/模型ID/],
    [stub,{signal:AbortSignal.abort()},/已取消/],
    [()=>new Response('private detail',{status:401}),{},/HTTP 401/],
    [()=>new Response('{"error":{"code":"insufficient_quota"}}',{status:429}),{},/额度不足/],
    [()=>new Response('{"error":{"type":"insufficient_quota"}}',{status:429}),{},/额度不足/],
    [()=>new Response('{"code":"insufficient_balance"}',{status:429}),{},/额度不足/],
    [()=>new Response('data: broken\n'),{},/无效的流式数据/],
    [()=>new Response('data: {"error":{"code":"bad_request"}}\n'),{},/模型服务返回错误/],
    [()=>new Response('data: {"choices":[{"finish_reason":"content_filter"}]}\n'),{},/服务限制/],
    [()=>new Response('data: {"choices":[{"finish_reason":"length"}]}\n'),{},/长度上限/],
    [()=>new Response('data: [DONE]\n'),{},/没有返回可用答案/],
    [stub,{onText(){throw new Error('回调失败');}},/回调失败/]
  ]) {
    await assert.rejects(simulate(fetchFn,options),error=>
      error.code!=='MODEL_INTERRUPTED' && message.test(error.message) && !error.message.includes('private detail'));
  }
});
