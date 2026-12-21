'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {openStore}=require('./knowledge.cjs');
const {routeQuestion}=require('./answer-routing.cjs');
const {diagnosePractice}=require('./practice-diagnosis.cjs');

function fixture(t){
  const db=openStore(':memory:');t.after(()=>db.close());
  const profileId=db.saveProfile({name:'虚构验证'}).id;
  const context={profileId,sessionId:'mock',project:null,usePersonal:true,knowledgeRevision:db.listProfiles().find(p=>p.id===profileId).knowledgeRevision};
  const ask=(question,h=[],value={},opts={})=>routeQuestion(db,{profileId,sessionId:'mock',question,context,
    previous:h.map(turn=>typeof turn==='string'?{role:'user',content:turn}:turn),...value},
    {practice:true,modelAvailable:false,...opts}).result;
  return {db,profileId,context,ask};
}
function expect(result,tag,...matches){
  assert.equal(result.practiceType,'diagnosis-'+tag,result.answer);
  assert.deepEqual(result.items,[]);
  for(const re of matches)assert.match(result.answer,re);
  assert.doesNotMatch(result.answer,/【|我做过|我实现了|我们上线|我负责|我的项目/);
}

test('同一检索问题改变证据所在位置，修复层跟着变化',t=>{
  const {ask}=fixture(t);
  expect(ask('向量检索给了五十段，目标文档没有进入候选；重排还有意义吗？'),'recall',/找不回来/,/版本.*切块.*索引.*权限/,/首轮召回率/);
  expect(ask('正确文档排第四十一，LLM 只看前九，先调谁？'),'ranking',/第41名.*前9/,/截断前整批候选重排/,/出处/);
  expect(ask('检索出来的候选里有正确文档，最后却没进提示词，如何定位？'),'assembly',/上下文预算/,/权限/,/最终引用/);
  expect(ask('正确条款排第3，模型只取前3，为什么还引用过期版本？'),'grounding',/不先扩召回/,/拼接时被截断/,/历史聊天/,/验结论和引用/);
});
test('给出新故障时覆盖旧条件；含混的“进来”先分层，不猜是召回还是装配',t=>{
  const {ask}=fixture(t),h=['向量检索召回了手册段落，正确资料排第十。','模型只看前三条。'];
  expect(ask('那如果它根本没进来呢？',h),'boundary',/先确认没进哪一层.*首轮.*最终上下文/);
  expect(ask('如果在首轮就漏了呢？',['检索排序怎么调？']),'recall',/重排找不回来/);
  expect(ask('还值得重排吗？',['我想了解向量召回。','相关片段没在候选集合里。']),'recall',/索引/);
  expect(ask('假如已经塞给大模型了还答错呢？',['重排能解决什么？','正确段落被召回了，但没排到前面。']),'grounding',/校验原文/);
});
test('跨行业的只读任务要绑定实时来源、权限、时效和可复验结果',t=>{
  const {ask}=fixture(t),topic='剧场的入场规定是 PDF，余票每分钟刷新，助手只能查询，不允许锁票。怎么交付？';
  expect(ask(topic),'read',/只提供查询/,/静态规则.*权威业务系统的只读接口/,/查询时间/,/状态准确率.*写入必须为零/);
  expect(ask('如果接口超时，能拿昨天的数字答吗？',['入馆规则写在手册里，空座实时变化，系统只读。']),'read',/不能把旧值当成当前可用/,/待核/);
});
test('语音抽取侧重待核项而非领域关键词，缺日期不填今天',t=>{
  const {ask}=fixture(t);
  expect(ask('维修师傅发语音整理成巡检表，设备重名还没报时间，怎么做？'),'extract',/结构化草稿/,/原句/,/唯一编号/,/不猜当天/,/人工复核.*漏项.*错配/);
  expect(ask('同名和日期缺失又怎么处理？',['把录音整理成派工表。']),'extract',/待核清单/);
});
test('审批的回调必须区分原流程实例、状态、外部回执与重复执行',t=>{
  const {ask}=fixture(t);
  const h=['工作流停在审批节点。','等批准后再寄邮件，怎么恢复？'];
  expect(ask('又点了一次呢？',h),'resume',/流程实例键.*持久化断点/,/审批结果/,/幂等键/,/查回执/);
  expect(ask('重启后还能接着吗？',['LangGraph 暂停等人确认。']),'resume',/持久化检查点/,/可能重放/);
  expect(ask('换个话题，Redis 的键没到期怎么就不见了？',h),'expiry',/TTL.*内存淘汰/,/noeviction/);
});
test('显式排除旧主题后只答新问题，不把否定词前的缓存当目标',t=>{
  const {ask}=fixture(t);
  expect(ask('不是问缓存过期，我是问 RAG 是什么？',['内存淘汰怎么配置？']),'refocus',/检索增强生成/);
  expect(ask('我不是问缓存，是问审批后怎么继续？',['Redis 缓存要多久？']),'resume',/断点/);
  assert.equal(diagnosePractice('不是问缓存过期和淘汰'),undefined);
});
test('历史不能单独触发，出现其他主题、旧建议或资料修订不继承',t=>{
  const {db,profileId,ask}=fixture(t);
  const h=['工作流审批暂停。'];
  for(const [q,hist] of [
    ['新问一个，遇到支付重复怎么办？',h],
    ['那二次排序呢？',h],
    ['消息系统重复消费呢？',h],
    ['重排模型的原理是什么？',['正确文档未召回，怎么补？']],
    ['检索系统延迟如何测试？',['正确文档未召回，怎么补？']],
    ['召回率和准确率是一回事吗？',['正确文档未召回，怎么补？']],
    ['重启数据库后如何恢复？',h],
    ['能重试吗？',[...h,'换个话题说文本分类']],
    ['那重启后还能继续吗？',[{role:'assistant',content:'你有审批流在等人确认。'}]],
    ['缓存穿透怎么处理？',['剧场有静态规则和实时座位，只读展示。']],
    ['缓存淘汰机制？',['检索漏了资料，没进候选']],
    ['怎么验？',['模型有回答错误，如何查？']],
    ['上一步接口挂了怎么办？',['入馆规则和座位实时只读。','换个话题说支付接口。']]
  ])assert.doesNotMatch(ask(q,hist).practiceType||'',/^diagnosis-/,q);
  assert.doesNotMatch(ask('又点一次呢？',h,{sessionId:'another'}).practiceType||'',/^diagnosis-/);
  db.saveDocument({profileId,title:'合成资料',text:'这是验证修订隔离的例子。'});
  assert.doesNotMatch(ask('那还能接着吗？',h).practiceType||'',/^diagnosis-/);
});
test('本人事实、公司核验、用户原答案、禁用和非练习路径不被技术建议替代',t=>{
  const {db,profileId,ask}=fixture(t);
  const query='向量检索没有召回，重排能找回来吗？';
  for(const q of ['你们公司审批恢复上线了吗？','你负责的项目检索没有召回，怎么解决的？','缓存过期和淘汰是你独立负责的吗？','禁止读实时 API，规章文件一周一更，只能看文档，能直接查余票吗？','我们正在招聘候选人，排第七只看前五，怎么处理？']){
    assert.equal(diagnosePractice(q),undefined,q);
  }
  const {draftPractice}=require('./practice-coach.cjs');
  const result={items:[],route:'本地未覆盖',answer:'尚不可答'};
  assert.equal(draftPractice({question:query,history:[],restricted:true,result}),undefined);
  for(const opts of [{practice:false},{lookup:false},{modelAvailable:true}]){
    assert.doesNotMatch(ask(query,[],{},opts).practiceType||'',/^diagnosis-/);
  }
  db.saveQA({profileId,question:query,answer:'这是我的合成核验回答。'});
  assert.equal(ask(query).answer,'这是我的合成核验回答。');
});

test('反馈入库和业务重复劳动不改答成漏召回或重复回调', () => {
  const {diagnosePractice}=require('./practice-diagnosis.cjs');
  assert.equal(diagnosePractice('没法直接用RAG回答的疑问，事后收集，再逐步完善知识库怎么做？',['有几条政策没出现在候选文档里。']),undefined);
  assert.equal(diagnosePractice('重复整理这些项目以后，最终结果全都要人工审核吗？',['有一条审批回调在测试中重复触发。']),undefined);
});
