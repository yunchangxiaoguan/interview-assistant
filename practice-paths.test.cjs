'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const paths = require('./practice-paths.json');
const {entries,catalog,themes,findCommonAnswer} = require('./common-bank.cjs');
const {openStore}=require('./knowledge.cjs');
const {routeQuestion}=require('./answer-routing.cjs');
const recent=catalog.filter(x=>x.id>=1000023&&x.id<=1000042);
const additions=entries.filter(x=>x.id>=375&&x.id<=384);
test('大模型应用开发主线由四组核心练习和业务、算法、后端、全栈追问组成',()=>{
  const first=paths[0];
  assert.equal(first.name,'大模型应用开发');
  assert.deepEqual(first.stages.map(s=>s.extra),['业务','算法','后端','全栈']);
  assert.deepEqual(first.ids,first.stages.flatMap(s=>[...s.core,s.extension]));
  for(const stage of first.stages){
    assert.equal(stage.core.length,4);
    assert.ok(stage.goal&&stage.title);
    for(const id of [...stage.core,stage.extension]){
      const row=catalog.find(c=>c.id===id);
      assert.equal(row.kind,'knowledge');
      assert.equal(row.followups.length,2);
      assert.ok(row.tip&&row.focus&&themes.some(t=>t.ids.includes(id)));
      for(const q of [row,...row.followups]){
        const parts=q.answer.split('\n\n');assert.equal(parts.length,3);
        assert.ok(q.question&&parts.every(s=>s.trim().length>0));
        if(id>=1000043)assert.equal(findCommonAnswer(q.question),null,q.question);
      }
    }
    assert.ok(paths.slice(1).some(p=>p.label?.startsWith('加练')&&p.ids.includes(stage.extension)));
  }
});

test('就业练习可按编号追溯，63 个备考主题有题，新增批次无覆盖及重复',()=>{
  const ids=new Set(catalog.map(x=>x.id));
  assert.equal(ids.size,catalog.length);
  assert.equal(recent.length,20);
  assert.equal(additions.length,10);
  assert.equal(themes.length,63);
  assert.ok(themes.every(t=>t.ids.length));
  for (const p of [...paths,...themes]) {
    assert.ok(p.name && p.prompt && p.ids.length && p.ids.every(id=>ids.has(id)),p.name);
    assert.equal(new Set(p.ids).size,p.ids.length,p.name);
  }
  assert.equal(new Set(paths.map(p=>p.name)).size,paths.length);
  assert.ok(require('./package-portable.cjs').SOURCE_FILES.includes('practice-paths.json'));
  for(const name of ['AI 后端','AI 全栈','大模型应用开发','应用算法与评测','FDE 与解决方案交付']){
    const p=paths.find(x=>x.name===name);
    assert.ok(p.ids.some(id=>id>=1000023));
    if(p!==paths[0])assert.ok(p.ids.some(id=>id<1000000));
    else assert.ok(p.ids.every(id=>catalog.find(c=>c.id===id)?.followups.length===2));
  }
  assert.equal(paths.find(p=>p.name==='课堂复盘 · 16 个共性考点').ids.length,16);
  const batch=paths.find(p=>p.name==='12 月 6–12 日 · 全部新增');
  assert.deepEqual(batch.ids,[...recent,...catalog.filter(x=>x.id>=1000043&&x.id<=1000051),...additions].map(x=>x.id));
  const phrases=new Set();
  for(const e of [...recent,...additions]){
    assert.ok(themes.some(t=>t.ids.includes(e.id)));
    if(e.kind==='knowledge'){
      assert.ok(e.tip&&e.focus&&e.followups.length===2);
    }
    for(const q of [e,...e.followups||[]]){
      const parts=q.answer.split('\n\n');
      assert.equal(parts.length,3,q.question);
      assert.ok(parts.every(s=>s.trim().length>=8),q.question);
      assert.ok(!phrases.has(q.question),q.question);phrases.add(q.question);
      if(e.kind==='knowledge')assert.equal(findCommonAnswer(q.question),null,q.question);
    }
    assert.doesNotMatch(JSON.stringify(e),/1[3-9]\d{9}|[\w.-]+@[a-z0-9.-]+\.[a-z]+|[QS]\d{3}\b|libfile_|https?:/i);
  }
});

test('本周登记的主问及改写均可离线核对，追加事实、变更题设或停用后不套用原答案',t=>{
  const db=openStore(':memory:');t.after(()=>db.close());
  const a=db.saveProfile({name:'虚构甲'}).id,b=db.saveProfile({name:'虚构乙'}).id;
  const ask=(question,profileId=a,usePersonal=false,modelAvailable=false)=>
    routeQuestion(db,{profileId,question,usePersonal},{modelAvailable}).result;
  const changed=[
    '只要求提取同一个字段时，父段越多就一定越好吗？',
    '各分支不共享任何可变对象，只做读取时也一定冲突吗？',
    '这批题全部有明确答案，怎么评估召回？',
    '用户还没收到第一个包，也要先改前端渲染吗？',
    '只需看最相似的一条，不需要逐项核对，怎么取？',
    '验收约定只要求受理，已拿受理号，任务达标了吗？',
    '词元序列完全相同且已允许复用时，缓存还要全部重算吗？',
    '耗时来自 CPU 密集型计算，单靠异步等待能解决吗？',
    '要算的是每次接口调用的成功率，还按业务任务去重吗？',
    '另有未参与改写的独立盲测题，如何对比两次结果？'
  ];
  for(const [i,e] of additions.entries()){
    assert.equal(e.match,'exact');assert.equal(e.aliases.length,1);
    const key='common:'+e.id;
    for(const q of [e.question,...e.aliases]){
      for(const personal of [true,false]){
        const out=ask(q,a,personal);
        assert.equal(out.answer,e.answer,q);
        assert.deepEqual(out.items.map(item=>item.sourceId),[key]);
      }
      for(const testQ of [changed[i],q+' 我本人在这个项目里的实际指标是多少？']){
        const result=ask(testQ);
        assert.notEqual(result.answer,e.answer);
        assert.ok(!result.items.some(x=>x.sourceId===key),testQ);
      }
    }
    db.setCommonEnabled({profileId:a,ids:[e.id],enabled:false});
    for(const q of [e.question,...e.aliases])for(const model of [true,false]){
      const out=ask(q,a,false,model);
      assert.notEqual(out.answer,e.answer);assert.ok(!out.items.some(x=>x.sourceId===key));
    }
    assert.equal(ask(e.question,b).answer,e.answer);
  }
});
