const test=require('node:test'),assert=require('node:assert/strict');

test('spoken follow-ups use recent technical subjects without copying full utterances or crossing a topic or capture boundary',async()=>{
  const {spokenTopics}=await import('./spoken-context.js');
  const line=(end,text,generation=2)=>({start:end-100,end,text,generation});
  const lines=[line(6000,'先谈 RAG 的文档检索。'),line(28000,'我比较了 ReAct 和 planner。'),line(33000,'再说编排。'),
    line(34000,'公司的项目叫示例名称。'),line(39000,'Redis',1),line(41000,'TCP')];
  const at={start:40000,generation:2};
  assert.deepEqual(spokenTopics('所以现在合理的方案一般是什么样？',lines,at),['编排','智能体ReAct','planner']);
  assert.deepEqual(spokenTopics('怎么判断？',[line(33000,'React 用组件渲染页面。')],at),['前端React']);
  assert.deepEqual(spokenTopics('解释一下 Redis 的优点。',lines,at),[]);
  assert.deepEqual(spokenTopics('这个方案怎么处理 TCP 连接？',lines,at),[]);
  assert.deepEqual(spokenTopics('怎么判断征信数据是否异常？',lines,at),[]);
  assert.deepEqual(spokenTopics('怎么判断？',lines,{...at,since:35000}),[]);
  assert.deepEqual(spokenTopics('有什么劣势？',lines,{...at,start:100000}),[]);
});
