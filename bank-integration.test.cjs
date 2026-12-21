'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const {catalog,entries,themes,findCommonAnswer,commonCitation} = require('./common-bank.cjs');
const {openStore} = require('./knowledge.cjs');
const {routeQuestion,buildAnswerMessages} = require('./answer-routing.cjs');
const {integrate} = require('./teacher-bank.cjs');
const {drafts} = require('./planning/interview-bank/pilot.json');
function fixture(t) {
  const s=openStore(':memory:');
  t.after(()=>s.close());
  const a=s.saveProfile({name:'练习甲'}).id,b=s.saveProfile({name:'练习乙'}).id;
  const ask=(profileId,question,usePersonal=false,modelAvailable=false,extra={})=>
    routeQuestion(s,{profileId,question,usePersonal,...extra},{modelAvailable});
  return {s,a,b,ask};
}

test('8 组教师题正式出现在内置候选包，16 个登记问法及反例通过当前实际答题路径', t=>{
  const {s,a,b,ask}=fixture(t);
  assert.equal(drafts.length,8);
  for(const [index,draft] of drafts.entries()){
    const id=367+index,entry=entries.find(e=>e.id===id);
    assert.deepEqual(entry,{id,topic:draft.topic,question:draft.question,aliases:draft.aliases,answer:draft.answer,match:'exact',source:draft.source});
    for(const q of [draft.question,...draft.aliases]){
      assert.equal(findCommonAnswer(q).id,id);
      for(const personal of [false,true]){
        const {result}=ask(a,q,personal);
        assert.equal(result.answer,draft.answer);
        assert.deepEqual(result.items,[commonCitation('common:'+id,1)]);
      }
    }
    const negative=ask(a,draft.negative).result;
    assert.notEqual(negative.route,'公共题库快答');
    assert.ok(!negative.items.some(i=>i.sourceId==='common:'+id));
    assert.equal(ask(b,draft.question).result.answer,entry.answer);
  }
  assert.deepEqual(s.listQA(a),[]);assert.deepEqual(s.listDocuments(b),[]);
});

test('22 张口答卡完整保留 66 段练习，每段三部分，备考主题只链接确实存在的条目',()=>{
  const cards=catalog.filter(c=>c.id>=1000001&&c.id<=1000022);
  assert.equal(cards.length,22);
  const ids=new Set(catalog.map(e=>e.id));assert.equal(ids.size,catalog.length);
  for(const c of cards){
    assert.equal(c.kind,'knowledge');
    assert.ok(c.focus&&c.tip);assert.equal(c.followups.length,2);
    for(const q of [c,...c.followups]){
      assert.ok(q.question.trim());
      const parts=q.answer.split('\n\n');assert.equal(parts.length,3);
      assert.ok(parts.every(p=>p.trim().length>0));
      assert.notEqual(findCommonAnswer(q.question)?.id,c.id);
    }
    assert.ok(themes.some(r=>r.ids.includes(c.id)),c.topic);
    assert.doesNotMatch(JSON.stringify(c),/Q\d{3}\b|common:\d+|1[3-9]\d{9}|个人原答已确认/);
  }
  assert.equal(new Set(themes.map(t=>t.name)).size,63);
  for(const t of themes)assert.ok(t.prompt&&t.ids.every(id=>ids.has(id)));
  for(const d of drafts)assert.equal(cards.find(c=>c.question===d.question).answer,d.answer);
});

test('停用同时约束原题、别名、相关引用、离线参考和联网输入，保留其他人物与旧引用',t=>{
  const {s,a,b,ask}=fixture(t);
  const row=entries.find(e=>e.id===22),near='混合检索适合哪些场景？';
  const contains=r=>r.result.items.some(i=>i.sourceId==='common:22');
  assert.ok(contains(ask(a,near,false,true)));
  const old=s.listProfiles()[0].knowledgeRevision;
  s.setCommonEnabled({profileId:a,ids:[22],enabled:false});
  for(const q of [row.question,...row.aliases,near]){
    for(const personal of [false,true]) for(const model of [true,false]){
      const route=ask(a,q,personal,model,{disabledCommon:[]});
      assert.ok(!contains(route));assert.notEqual(route.result.answer,row.answer);
      assert.ok(!JSON.stringify(buildAnswerMessages(route)).includes(row.answer));
    }
  }
  const stale=ask(a,row.question,false,true,{sessionId:'test',context:{profileId:a,sessionId:'test',knowledgeRevision:old,usePersonal:false},previous:[{role:'user',content:'接下来限制 5 句话'}]});
  assert.deepEqual(stale.previous,[]);
  assert.equal(ask(b,row.question).result.answer,row.answer);
  assert.equal(commonCitation('common:22',1).text,row.answer);
  assert.ok(ask(a,near,false,true).result.items.some(i=>i.sourceId==='common:245'));
  s.setCommonEnabled({profileId:a,ids:[22],enabled:true});
  assert.equal(ask(a,row.question).result.answer,row.answer);
});

test('个人修改可停用恢复内置。关闭个人资料时只读取公共偏好，不读取学生文档或问答',t=>{
  const {s,a,b,ask}=fixture(t);
  const {question,answer}=entries.find(e=>e.id===367);
  const mine=s.saveReviewedQA({profileId:a,question,answer:'只属于甲的复核稿。',aliases:[]});
  assert.equal(ask(a,question,true).result.answer,mine.answer);
  assert.equal(ask(b,question,true).result.answer,answer);
  s.setKnowledgeEnabled({profileId:a,kind:'qa',ids:[mine.id],enabled:false});
  assert.equal(ask(a,question,true).result.answer,answer);
  s.setKnowledgeEnabled({profileId:a,kind:'qa',ids:[mine.id],enabled:true});
  s.setCommonEnabled({profileId:a,ids:[367],enabled:false});
  assert.equal(ask(a,question,true).result.answer,mine.answer);
  for(const key of ['search','listDocuments','listQA'])s[key]=()=>assert.fail(key);
  assert.ok(!ask(a,question,false,true).result.items.length);
  assert.equal(ask(b,question,false).result.answer,answer);
});

test('教师批次核对不写文件，明确合入只追加，碰撞、私密输入与损坏条目整批拒绝',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'hm-teacher-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const names=['common-bank.json','practice-cards.json'];
  for(const f of names)fs.copyFileSync(path.join(__dirname,f),path.join(root,f));
  const snapshot=()=>names.map(f=>fs.readFileSync(path.join(root,f),'utf8'));
  const old=snapshot(),qa={kind:'qa',topic:'虚构联调',question:'虚构样例联调时怎么检查唯一性？',answer:'复用同一个标识。',aliases:['如何检查虚构样例的唯一性？']};
  const input={schema:'hm-teacher-bank-v1',entries:[qa,{...qa,kind:'knowledge',question:'虚构联调的注意事项',aliases:[]}]};
  const expected=integrate(input,{root});
  assert.deepEqual(snapshot(),old);
  for(const invalid of [{question:entries[0].question},{aliases:[entries[0].aliases[0]]},{question:qa.question},{answer:'test@example.invalid'},{answer:' '},{source:'意外来源'},{kind:'bad'}]){
    assert.throws(()=>integrate({...input,entries:[qa,{...qa,question:'另一道测试题',aliases:[],...invalid}]},{root,apply:true}));
    assert.deepEqual(snapshot(),old);
  }
  assert.deepEqual(integrate(input,{root,apply:true}),expected);
  const after=snapshot();
  for(const [i,add] of [expected.qa,expected.knowledge].entries()){
    assert.equal(add.length,1);
    assert.deepEqual(JSON.parse(after[i]),[...JSON.parse(old[i]),...add]);
  }
  assert.throws(()=>integrate(input,{root,apply:true}),/重复/);
  assert.deepEqual(after,snapshot());
});
