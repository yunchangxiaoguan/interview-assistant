'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {entries,catalog,findCommonAnswer,commonCitation}=require('./common-bank.cjs');
const {openStore}=require('./knowledge.cjs');
const {routeQuestion}=require('./answer-routing.cjs');
const {isDraft}=require('./spoken-response.cjs');
const {similarStudyQuestions}=require('./preparation.js');
const paths=require('./practice-paths.json').filter(p=>p.pack);
const pack=entries.filter(r=>r.pack);
const fixture=t=>{
 const s=openStore(':memory:');t.after(()=>s.close());
 const [a,b]=['示例甲','示例乙'].map(name=>s.saveProfile({name}).id);
 const ask=(question,profileId=a,online=false,usePersonal=true,extra={})=>routeQuestion(s,{profileId,question,usePersonal,...extra},{modelAvailable:online,practice:!online}).result;
 return {s,a,b,ask};
};
test('两个来源按用途分组，原编号保留，每道技术主问配一问，选项和解析一一对应',()=>{
 assert.deepEqual(paths.map(p=>p.ids.length),[88,111,30]);
 assert.equal(new Set(paths.flatMap(p=>p.ids)).size,229);
 assert.equal(pack.length,229);
 assert.equal(pack.filter(r=>r.id<=384).length,81);
 assert.equal(pack.filter(r=>r.oral).length,44);
 assert.equal(pack.filter(r=>r.spokenForm).length,52);
 assert.equal(pack.filter(r=>r.choice).length,141);
 for(const p of paths)for(const [i,id] of p.ids.entries()){
  const r=pack.find(q=>q.id===id);
  assert.equal(r.pack,p.pack);
  if(p.pack==='core'){
   assert.match(r.code,/^T\d\d$/);assert.equal(r.parent,p.ids[i-i%2]);
   if(i%2===0)assert.ok(r.oral&&r.oral.length<=150);
  }else{
   assert.equal(r.match,'exact');assert.equal(r.choice.options.length,4);
   assert.equal(new Set(r.choice.options).size,4);
   assert.equal(r.choice.reasons.length,4);
   assert.ok(r.choice.reasons.every(s=>s.trim().length>0));
   assert.equal(r.code.startsWith('B'),p.pack==='biz');
  }
  for(const str of [r.question,r.answer,r.oral||'',...r.choice?.reasons||[]]){
   assert.ok(!isDraft(str)&&!/【|】|_{2,}|\\n|待填写|待补充|请替换|填空模板/u.test(str),r.id+' '+str);
  }
 }
});
for(const online of [false,true])test((online?'普通模式':'离线模式')+'全部 229 条专项原题与 52 条短问命中本人开关允许的公共依据',t=>{
 const {s,a,b,ask}=fixture(t);
 for(const p of paths){
  const set=enabled=>s.setCommonEnabled({profileId:a,ids:p.ids,enabled});
  for(const q of pack.filter(q=>q.pack===p.pack)){
   const c=commonCitation('common:'+q.id,q.oral?2:1);
   for(const text of [q.question,q.spokenForm].filter(Boolean)){
    const r=ask(text,a,online,text===q.question);
    assert.equal(r.route,'公共题库快答',text);
    assert.equal(r.answer,q.oral||q.answer,text);
    assert.deepEqual(r.items,[c],text);
   }
  }
  set(false);
  assert.equal(s.listDisabledCommon(a).length,p.ids.length);
  assert.equal(s.listDisabledCommon(b).length,0);
  const disabled=new Set(p.ids);
  for(const q of pack.filter(q=>q.pack===p.pack)){
   for(const text of [q.question,q.spokenForm].filter(Boolean)){
    const r=ask(text,a,online,false);
    assert.ok(!r.items.some(i=>i.sourceId==='common:'+q.id),text);
    assert.notEqual(r.answer,q.oral||q.answer,text);
   }
  }
  const first=pack.find(r=>r.id===p.ids[0]);
  assert.equal(ask(first.question,b,online).answer,first.oral||first.answer);
  assert.ok(!similarStudyQuestions(first.question,catalog,disabled).some(r=>disabled.has(r.id)));
  if(p.pack!=='core')assert.match(ask('Harness 和 LangGraph 有什么区别？',a,online).answer,/流程|编排/);
  set(true);
  assert.equal(ask(first.question,a,online).answer,first.oral||first.answer);
 }
});
test('逐题停用不动同组的别题，个人原稿优先，关闭个人资料只看公共题',t=>{
 const {s,a,ask}=fixture(t);
 const first=pack.find(r=>r.pack==='biz'&&r.code==='B11');
 const other=pack.find(r=>r.pack==='biz'&&r.code==='B27');
 s.saveQA({profileId:a,question:first.question,answer:'个人练习稿。'});
 assert.equal(ask(first.question).answer,'个人练习稿。');
 assert.match(ask(first.question,a,false,false).answer,/350/);
 s.setCommonEnabled({profileId:a,ids:[first.id],enabled:false});
 assert.equal(ask(first.question).answer,'个人练习稿。');
 assert.ok(!ask(first.question,a,false,false).items.some(i=>i.sourceId==='common:'+first.id));
 assert.match(ask(other.question).answer,/300/);
});
test('改变金额、比例和适用时间不能复用原结论，保留数组代码和业务条件',t=>{
 const {ask}=fixture(t);
 for(const [code,v,w] of [['B11','50 元','80 元'],['B03','第 10 天','第 3 天'],['E02','88','85'],['V07','24 GB','32 GB'],['D13','append(3)','append(8)']]){
  const r=pack.find(q=>q.choice&&q.code===code),q=r.question.replace(v,w);
  assert.notEqual(q,r.question);assert.notEqual(findCommonAnswer(q)?.id,r.id);
  assert.notEqual(ask(q).answer,r.answer);
 }
 assert.ok(ask(pack.find(e=>e.code==='D13'&&e.choice).question).answer.includes('[1,2,3]'));
 for(const q of ['你的项目为什么没用 BM25？','你平时使用 AI 写代码的比例是多少？','你们线上项目召回率到底是多少？'])assert.ok(!findCommonAnswer(q)?.pack);
});
test('三个离线薄弱点可直接口述且有来源',t=>{
 const {ask}=fixture(t);
 for(const [q,re] of [['知识库里同一份制度有多个版本，如何管理生效、失效和历史关联？',/替代关系/],['用 LangGraph 做长对话时，怎么压缩上下文？',/压缩.*消息/],['Agent 运行时怎么发现有哪些 MCP 工具，又怎么判断要不要用某个 Skill？',/tools\/list.*Skill/]]){
  const r=ask(q);assert.match(r.answer,re);assert.equal(r.items.length,1);
 }
});

test('同一题的新口述和旧讲稿均按各自版本回看，伪造内容由本机重建',t=>{
 const {s,a,ask}=fixture(t);
 const r=pack.find(e=>e.id===234),original=commonCitation('common:234',1),short=ask(r.question);
 for(const c of [original,short.items[0]]){
  s.saveHistory({profileId:a,question:r.question,answer:c.text,citations:[{...c,text:'伪造内容'}]});
  const row=s.listHistory(a)[0];
  assert.equal(row.answer,c.text);assert.deepEqual(row.citations[0],c);
 }
 assert.equal(original.text,r.answer);assert.equal(short.items[0].text,r.oral);
 assert.notEqual(original.text,short.answer);
 assert.throws(()=>commonCitation('common:234',3));
 assert.throws(()=>commonCitation('common:392',2));
});
