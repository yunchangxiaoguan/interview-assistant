'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {openStore} = require('./knowledge.cjs');
const {routeQuestion} = require('./answer-routing.cjs');

const stem = '企业知识库为什么使用混合检索';
const question = stem + '？';
const answer = '按型号查关键词。\n同义改写再用语义查。';
const variants = [question, stem, stem + '?'];

function setup(t) {
  const db = openStore(':memory:');
  t.after(() => db.close());
  const a = db.saveProfile({name:'虚构甲'}).id;
  const b = db.saveProfile({name:'虚构乙'}).id;
  return {db, a, b};
}

test('个人原稿在键入和语音中都接受中文、英文或无句尾问号，保留原文、修订和开关', t => {
  const {db,a,b} = setup(t);
  const saved = db.saveReviewedQA({profileId:a,question,answer});
  const ask = (q,spoken,usePersonal=true,profileId=a) =>
    routeQuestion(db,{profileId,question:q,usePersonal},{spoken,modelAvailable:false}).result;
  for(const spoken of [false,true]) for(const q of variants) {
    const result=ask(q,spoken);
    assert.equal(result.route,'个人原答案',q);
    assert.equal(result.answer,answer);
    assert.equal(result.items[0].sourceId,saved.id);
    assert.equal(result.items[0].sourceRevision,saved.revision);
    assert.equal(result.items[0].title,question);
    assert.equal(ask(q,spoken,false).items[0].sourceId,'common:22');
    assert.equal(ask(q,spoken,true,b).items[0].sourceId,'common:22');
  }
  db.setKnowledgeEnabled({profileId:a,kind:'qa',ids:[saved.id],enabled:false});
  assert.equal(ask(stem,false).route,'公共题库快答');
});

test('改写问号不改变项目、技术版本、角色和私有经历的边界', t => {
  const {db,a} = setup(t);
  const scope={project:'北辰检索',technologyVersion:'7.1',role:'研发'};
  const scoped='怎样处理缓存';
  const saved = db.saveQA({profileId:a,question:scoped+'？',answer,conditions:scope});
  db.saveQA({profileId:a,question:stem+'?',answer:'我负责北辰检索的召回。'});
  for(const spoken of [false,true]) for(const suffix of ['？','?','']) {
    const q=scoped+suffix;
    const matched=db.search(a,q,{spoken,conditions:scope});
    assert.equal(matched.decision,'direct');
    assert.equal(matched.items[0].sourceId,saved.id);
    assert.deepEqual(db.search(a,stem+suffix,{spoken}).items,[]);
    for(const conditions of [{},{...scope,project:'南桥查询'},{...scope,technologyVersion:'7.10'},{...scope,role:'测试'}]){
      const r=db.search(a,q,{spoken,conditions});
      assert.notEqual(r.decision,'direct',q);
      assert.ok(r.items.every(item=>item.sourceId!==saved.id),q);
      if(!Object.keys(conditions).length)assert.deepEqual(r.items,[]);
    }
  }
});

test('同题、同条件和已核对别名要一起判冲突，停用异稿后才能直出', t => {
  const {db,a}=setup(t);
  const one=db.saveQA({profileId:a,question,answer});
  const two=db.saveQA({profileId:a,question:'另一问',aliases:[stem+'?'],aliasesConfirmed:true,answer:'另一份尚未核对的答案'});
  for(const spoken of [false,true]) for(const q of variants){
    const r=db.search(a,q,{spoken});
    assert.equal(r.exactConflict,true,q);
    assert.equal(r.decision,'retrieve');
    assert.deepEqual(new Set(r.items.map(x=>x.sourceId)),new Set([one.id,two.id]));
    assert.equal(r.answer,undefined);
    for(const modelAvailable of [false,true]){
      const routed=routeQuestion(db,{profileId:a,question:q,usePersonal:true},{spoken,modelAvailable}).result;
      assert.equal(routed.route,'请核对同题版本');
      assert.ok(routed.items.every(item=>!item.sourceId.startsWith('common:')));
    }
  }
  db.saveQA({...two,enabled:false});
  db.saveQA({profileId:a,question:stem,answer});
  for(const q of variants)assert.equal(db.search(a,q).answer,answer);
});

test('手动保存和导入预览按同一个题目键提示重复或冲突，不重写原始标点', t => {
  const {db,a}=setup(t);
  const row={profileId:a,question:stem+'?',answer};
  const first=db.saveReviewedQA(row);
  assert.equal(db.saveReviewedQA({...row,question}).unchanged,true);
  assert.throws(()=>db.saveReviewedQA({...row,question:stem,answer:'不同稿'}),/同题同条件/);
  const request={profileId:a,format:'json',text:JSON.stringify([
    {question,answer},{question:stem,answer:'不同稿'},{question,answer,conditions:{technologyVersion:'8'}}
  ])};
  const preview=db.previewQAImport(request);
  assert.deepEqual(preview.counts,{new:1,duplicate:1,conflict:1});
  assert.deepEqual(db.commitQAImport({...request,token:preview.token}),{created:1,updated:0,skipped:2});
  assert.deepEqual(db.listQA(a).find(x=>x.id===first.id),first);
});

test('正则、占位符、引号空格、代码缩进及题目条件变化不能靠标点命中', t => {
  const {db,a}=setup(t);
  for(const [fragment,changed] of [
    ['正则 a?', '正则 a'], ['正则 汉?', '正则 汉'], ['如何匹配 a?','如何匹配 a'],
    ['select * from t where id=?','select * from t where id='],
    ['比较 "中  A" 与 "中A"？','比较 "中 A" 与 "中A"？'], ['解析「甲?」','解析「甲」'],
    ['if ok:\n    go()\n    stop()', 'if ok:\n    go()\nstop()'],
    ['解释 RAG 中 a? 的含义？','解释 RAG 中 a 的含义?'],
    ['Hit@5 怎么算？','Hit@10 怎么算?'], ['Redis 7.0 如何部署？','Redis 70 如何部署?'],
    [question,'企业知识库为什么不使用混合检索?'], [question,stem+'？怎么验证？'],
    [question,stem+'??'], [question,'企业知识库，为什么使用混合检索？']
  ]){
    const saved=db.saveQA({profileId:a,question:fragment,answer});
    for(const spoken of [false,true]){
      assert.equal(db.search(a,fragment,{spoken}).answer,answer,fragment);
      assert.notEqual(db.search(a,changed,{spoken}).decision,'direct',changed);
    }
    db.deleteQA(a,saved.id);
  }
  db.saveQA({profileId:a,question:'什么是 RAG？',answer});
  assert.equal(db.search(a,'什么是 RAG?').answer,answer);
  assert.notEqual(db.search(a,'什么是 Rag?').decision,'direct');
});

test('普通资料保留标题、英文大小写、跨分块中文词和完整词评分，项目追问保留零交集项目卡', t => {
  const {db,a}=setup(t);
  const doc=db.saveDocument({profileId:a,title:'CacheLab 课堂笔记',text:'禾'.repeat(999)+'排队。REDIS 7.2。'});
  const card=db.saveDocument({profileId:a,title:'已确认项目卡：1：青禾工单',text:'仅做数据整理。'});
  const alias=db.saveQA({profileId:a,question:'回放练习',answer:'先做回放。',aliases:['核对历史批次'],aliasesConfirmed:true});
  for(const q of ['cachelab token','Redis 7.2','排队','token cachelab']){
    const result=db.search(a,q);
    assert.equal(result.items[0].sourceId,doc.id,q);
    assert.equal(result.items[0].score,/token/.test(q)?0.5:1,q);
    assert.equal(result.items[0].location.start,0);
    assert.ok(result.items.every(item=>item.sourceId===doc.id));
  }
  assert.deepEqual(db.search(a,'RED').items,[]);
  assert.equal(db.search(a,'核对历史批次?').items[0].sourceId,alias.id);
  const follow=db.search(a,'你具体负责什么？',{previousQuestions:['介绍一下青禾工单。']});
  assert.equal(follow.items[0].sourceId,card.id);
  assert.equal(follow.items[0].scoreKind,'project_context_only');
});
