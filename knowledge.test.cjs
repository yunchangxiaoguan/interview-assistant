'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { openStore, parseQAImport, LIMITS } = require('./knowledge.cjs');

function setup(t) {
  const store = openStore(':memory:'); t.after(() => store.close());
  const a = store.saveProfile({ name: '合成人物甲' }).id, b = store.saveProfile({ name: '合成人物乙' }).id;
  return { store, a, b };
}
const intros=['请你自我介绍一下。','来面试者请你自我介绍一下，讲讲你自己。'];
test('both spoken introductions retrieve the owned resume even without shared words, with verifiable source offsets',t=>{
  const {store,a,b}=setup(t);
  const ask=(p,q)=>store.search(p,q,{spoken:true});
  const unrelated=store.saveDocument({profileId:a,title:'自我介绍范文',text:'模板案例：转化提高99%。'});
  store.saveDocument({profileId:b,title:'个人简历',text:'另一位学生的合成经历'});
  for(const q of intros){
    const result=ask(a,q);assert.equal(result.personalIntent,'introduction');assert.equal(result.decision,'none');assert.deepEqual(result.items,[]);
  }
  const doc=store.saveDocument({profileId:a,title:'模拟练习简历',sourceName:'合成简历.txt',text:'我是练习学生，第一个项目是库存对账工具，我负责核对出入库流水。'});
  for(const q of intros){
    const result=ask(a,q);assert.equal(result.decision,'retrieve');
    assert.deepEqual(result.items.map(i=>i.sourceId),[doc.id]);const item=result.items[0];
    assert.equal(item.text,doc.text.slice(item.location.start,item.location.end));assert.equal(item.sourceRevision,1);
    assert.equal(item.location.sourceName,'合成简历.txt');assert.ok(item.sourceId!==unrelated.id);
  }
  assert.equal(ask(a,'如何准备自我介绍？').personalIntent,undefined);
  assert.equal(ask(a,'先不要自我介绍，说说什么是 RAG。').personalIntent,undefined);
  const current=store.saveDocument({...doc,text:'我负责合成环境的文档切分。'});
  assert.equal(ask(a,intros[0]).items[0].sourceRevision,current.revision);
  assert.ok(!ask(a,intros[0]).items[0].text.includes('库存'));
  store.deleteDocument(a,doc.id);assert.equal(ask(a,intros[0]).decision,'none');
});
test('reviewed scripts, summaries, project cards and older user-authored introduction QAs have distinct precedence',t=>{
  const {store,a,b}=setup(t),add=(title,text)=>store.saveDocument({profileId:a,title,text});
  const resume=add('当前简历','合成简历原文。');
  const qa=store.saveQA({profileId:a,question:intros[0],answer:'合成口述问答。'});
  const second=add('已确认项目卡 2：青岚检索','来源：测试简历第二项。');
  const summary=add('已确认个人摘要','方向：应用开发。');
  const first=add('已确认项目卡 1：库存应用｜对账助手、库存工具','目标：核对库存。\n本人职责：核对出入库流水。\n结果：待确认。\n来源：合成简历第2页。');
  const result=store.search(a,intros[1]);assert.equal(result.decision,'retrieve');
  assert.deepEqual(result.items.map(x=>x.sourceId),[qa.id,summary.id,first.id]);
  assert.ok(!result.items.some(x=>[resume.id,second.id].includes(x.sourceId)));
  const script=add('已确认自我介绍口述稿','我在合成项目中负责库存核对。');
  for(const q of intros){
    const r=store.search(a,q);assert.equal(r.decision,'direct');assert.equal(r.answer,script.text);assert.equal(r.items[0].sourceId,script.id);
    assert.deepEqual(store.search(b,q).items,[]);
  }
  assert.notEqual(store.search(a,'请用英文自我介绍，限三句话。').decision,'direct');
  store.deleteDocument(a,script.id);store.deleteDocument(a,summary.id);store.deleteDocument(a,first.id);store.deleteDocument(a,second.id);
  store.deleteQA(a,qa.id);store.deleteDocument(a,resume.id);
  add('已确认个人摘要（待确认草稿）','不应被视为已确认');add('项目卡 1：未确认项目','未确认的成果88%');
  assert.deepEqual(store.search(a,intros[0]).items,[]);
});
test('ordered cards, aliases, corrections and scoped follow-ups do not borrow another project’s results',t=>{
  const {store,a,b}=setup(t);
  const add=(order,name,aliases,body)=>store.saveDocument({profileId:a,title:`已确认项目卡 ${order}：${name}｜${aliases}`,text:body});
  const second=add(2,'星桥服务','客服助手、B Desk','合成职责：工单分派。\n已核实结果：测试集耗时下降17%。');
  const first=add(1,'青岚对账','库存助手','合成职责：核对流水。\n核实结果：未记录。');
  const run=(question,previousQuestions=[],extra={})=>store.search(a,question,{spoken:true,previousQuestions,...extra});
  for(const q of ['请讲简历的第一个项目。','好，来来来讲讲解一下你的介绍一下你的简历上的第一个项目，就个多次人体。','介绍库存助手。']){
    const r=run(q);assert.equal(r.resolvedProject,'青岚对账');assert.deepEqual(r.items.map(i=>i.sourceId),[first.id]);
    assert.equal(r.personalIntent,'project');
  }
  for(const q of ['那你具体负责哪一块？','你们准确率从多少提升到多少？','那如果数据翻十倍呢？']){
    const r=run(q,['请介绍简历第一个项目。']);assert.equal(r.resolvedProject,'青岚对账');assert.deepEqual(r.items.map(i=>i.sourceId),[first.id]);assert.ok(!JSON.stringify(r.items).includes('17%'));
  }
  for(const q of ['不是库存助手，是客服助手。','讲青岚对账，不对，我问的是星桥服务。','不是第一个项目，而是第二个项目。','不是第一个项目，是第二个。']){
    const switched=run(q,['先讲库存助手。'],{conditions:{project:'青岚对账'}});
    assert.equal(switched.resolvedProject,'星桥服务',q);assert.deepEqual(switched.items.map(i=>i.sourceId),[second.id],q);
  }
  assert.equal(run('那你负责什么？',['介绍库存助手。','不对，我问的是客服助手。']).resolvedProject,'星桥服务');
  assert.equal(run('那你负责什么？',['先讲第一个项目。','不是第一个项目，是第二个。']).resolvedProject,'星桥服务');
  assert.equal(run('那你负责什么？',['讲库存助手。','Python字典怎么扩容？']).needsProjectClarification,true);
  for(const q of ['谁负责第3个项目？','第一个项目星桥服务是什么？','库存助手和客服助手各有什么成果？']){
    assert.equal(run(q).needsProjectClarification,true);assert.deepEqual(run(q).items,[]);
  }
  store.saveDocument({profileId:b,title:'已确认项目卡 1：青岚对账｜库存助手',text:'不同人物的合成经历。'});
  assert.ok(!store.search(b,'第一个项目').items.some(i=>i.sourceId===first.id));
  assert.equal(store.search(b,'那你负责什么？',{confirmedProject:'星桥服务'}).items.some(i=>i.sourceId===second.id),false);
  const duplicate=add(1,'备用项目','库存助手','顺序未统一。');
  assert.deepEqual(run('第一个项目').projectChoices.sort(),['备用项目','青岚对账'].sort());
  assert.equal(run('库存助手是什么？').needsProjectClarification,true);
  assert.deepEqual(run('第一个项目',[],{confirmedProject:'青岚对账'}).items.map(i=>i.sourceId),[first.id]);
  store.deleteDocument(a,duplicate.id);assert.equal(run('库存助手是什么？').needsProjectClarification,false);
});
test('single legacy resume uses only an explicitly numbered source passage; uncertain order never comes from titles or insertion order',t=>{
  const {store,a}=setup(t),doc=store.saveDocument({profileId:a,title:'练习简历',text:'合成经历。\n项目一：库存工具\n我核对流水。\n项目二：服务台\n响应测试通过率81%。'});
  const first=store.search(a,'讲讲简历第一个项目。');assert.equal(first.decision,'retrieve');assert.equal(first.items[0].sourceId,doc.id);
  assert.equal(first.items[0].text,'项目一：库存工具\n我核对流水。\n');
  assert.equal(doc.text.slice(first.items[0].location.start,first.items[0].location.end),first.items[0].text);
  assert.deepEqual(store.search(a,'你具体负责什么？',{previousQuestions:['讲讲简历第一个项目。']}).items,first.items);
  assert.ok(store.search(a,'不对，是第二个项目').items[0].text.includes('81%'));
  store.saveDocument({profileId:a,title:'其他版本简历',text:'第一个项目是合成推荐工具。'});
  assert.equal(store.search(a,'讲讲第一个项目').needsProjectClarification,true);
  store.saveDocument({profileId:a,title:'第六代仓储平台',text:'合成说明。'});
  const missing=store.search(a,'讲讲第三个项目。');assert.equal(missing.needsProjectClarification,true);assert.deepEqual(missing.items,[]);
  assert.deepEqual(store.search(a,'讲讲第一个项目',{confirmedProject:'跨学生材料'}).items,[]);
});
test('a tailored introduction retrieves profile evidence and keeps its constraints; an advice question uses no resume',t=>{
  const {store,a}=setup(t);
  const add=(title,text)=>store.saveDocument({profileId:a,title,text});
  const script=add('已确认自我介绍口述稿','我是合成求职者，主要做表单校验。');
  const summary=add('已确认个人摘要','我的优势是能把异常单据分组。');
  const first=add('已确认项目卡 1：竹影单据','本人负责空值校验。');
  for(const q of ['请用英文自我介绍，限两句。','先聊聊你自己，结合岗位说说工作背景。','你有哪些个人优势？']){
    const result=store.search(a,q);
    assert.equal(result.personalIntent,'introduction',q);assert.equal(result.decision,'retrieve');
    assert.deepEqual(result.items.map(i=>i.sourceId),[summary.id,first.id]);
  }
  assert.equal(store.search(a,'自我介绍').items[0].sourceId,script.id);
  for(const q of ['自我介绍模板怎么写？','如何准备简历上的自我介绍？']){
    const result=store.search(a,q);assert.equal(result.personalIntent,undefined);assert.deepEqual(result.items,[]);
  }
  assert.equal(store.search(a,'介绍你简历上最上面的项目。').resolvedProject,'竹影单据');
  assert.equal(store.search(a,'介绍一下你自己开发的竹影单据。').resolvedProject,'竹影单据');
  assert.equal(store.search(a,'在这段代码里第一步做什么？').resolvedProject,undefined);
});
test('actual employment conditions use only matching personal statements; placeholders and unrelated numbers stay out',t=>{
  const {store,a,b}=setup(t);
  const {chooseAnswer}=require('./common-bank.cjs');
  const ask=(who,q,options={})=>chooseAnswer(q,store.search(who,q,options));
  const summary=store.saveDocument({profileId:a,title:'已确认个人摘要',text:'我做过薪资管理系统，覆盖40个部门。\n离职时间：五月。\n期望薪资：待填。\n到岗时间：交接结束后一周。'});
  store.saveDocument({profileId:b,title:'已确认个人摘要',text:'期望薪资：面议。\n离职原因：合成岗位迁址。'});
  for(const q of ['你跳槽的原因呢？','你的期望薪资是多少？']){
    const result=ask(a,q);
    assert.equal(result.personalIntent,'experience');assert.equal(result.route,'模型参考说法');assert.deepEqual(result.items,[]);
  }
  const combined=ask(a,'你的薪酬预期和到岗时间？');
  assert.equal(combined.decision,'retrieve');assert.deepEqual(combined.items.map(i=>i.sourceId),[summary.id]);
  const [i]=combined.items;
  assert.equal(i.text,'到岗时间：交接结束后一周');assert.equal(i.text,summary.text.slice(i.location.start,i.location.end));
  assert.equal(ask(b,'你期望的薪酬是多少？').items[0].text,'期望薪资：面议');
  assert.equal(ask(b,'你上一份工作的月薪是多少？').route,'模型参考说法');
  assert.equal(ask(b,'你何时离职？').route,'模型参考说法');
  const teaching=ask(a,'面试中如何回答离职原因？');assert.equal(teaching.personalIntent,undefined);
  assert.ok(!teaching.items.some(item=>item.sourceId===summary.id));
  const exact=store.saveQA({profileId:a,question:'你的期望薪资是多少？',answer:'我希望先确认工作范围再协商。'});
  assert.equal(ask(a,exact.question).answer,exact.answer);
  store.saveDocument({...summary,text:'到岗时间：\n到岗时间如何确定？\n到岗时间：未填写。\n同组成员的到岗时间：周四。'});
  assert.equal(ask(a,'你何时到岗？').route,'模型参考说法');
});
test('unknown named implementations cannot inherit the only project; metrics keep the right project without providing a numeric answer',t=>{
  const {store,a,b}=setup(t),{chooseAnswer}=require('./common-bank.cjs');
  const doc=store.saveDocument({profileId:a,title:'已确认项目卡 1：竹影单据',text:'我负责清理异常单据。退单量下降12%，未测准确率。'});
  store.saveDocument({profileId:b,title:doc.title,text:'准确率94%，仅属于乙。'});
  const ask=(q,previousQuestions=[])=>chooseAnswer(q,store.search(a,q,{previousQuestions}));
  for(const q of ['请说说麦田仓库在你手里开发了哪一段？','你在麦田仓库主要编写了哪个服务？','麦田仓库你亲自写了哪些功能？']){
    const result=ask(q,['说说竹影单据。']);assert.equal(result.needsProjectClarification,false,q);
    assert.deepEqual(result.items,[]);assert.equal(result.route,'模型参考说法');
  }
  assert.equal(ask('那你主要负责什么？',['介绍竹影单据。','说说麦田仓库项目。']).route,'模型参考说法');
  const metric=ask('那准确率提高了多少？',['介绍一下竹影单据。']);
  assert.equal(metric.decision,'retrieve');assert.deepEqual(metric.items.map(i=>i.sourceId),[doc.id]);
  assert.equal(metric.answer,undefined);assert.ok(metric.items[0].text.includes('未测准确率'));
  const general=ask('准确率如何计算？');assert.equal(general.personalIntent,undefined);
  assert.ok(!general.items.some(i=>i.sourceId===doc.id));
  assert.equal(ask('把竹影单据的校验方式换成逐行核对会如何？').resolvedProject,'竹影单据');
});
test('real document import, replacement by id and backup restore retain the owner-entered card order and aliases',async t=>{
  const {store,a}=setup(t);
  const dir=mkdtempSync(join(tmpdir(),'synthetic-profile-routing-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const {writeFileSync}=require('node:fs'),{extractDocument}=require('./document-import.cjs');
  const importText=async(file,content,id)=>{
    const path=join(dir,file);writeFileSync(path,content,'utf8');
    return store.saveDocument({...await extractDocument(path),profileId:a,id});
  };
  const resume=await importText('合成人员甲.md','# 个人简历\n教育经历：合成课堂。\n项目经历：合成练习。');
  assert.equal(store.search(a,intros[1]).items[0].sourceId,resume.id);
  const first=await importText('已确认项目卡 1：青桥｜入库助手.md','本人职责：核验入库单。\n来源：测试简历第1项。');
  const changed=await importText('已确认项目卡 2：青桥｜入库助手.md','本人职责：核验退单。\n来源：新版测试简历第2项。',first.id);
  await importText('已确认项目卡 1：海山｜客服助手.md','本人职责：工单分类。\n来源：新版测试简历第1项。');
  assert.equal(store.search(a,'第一个项目').resolvedProject,'海山');
  assert.equal(store.search(a,'入库助手有什么难点？').items[0].sourceRevision,changed.revision);
  assert.ok(store.search(a,'请讲讲从未录入的模拟项目，你负责了什么？',{previousQuestions:['介绍青桥。'],conditions:{project:'青桥'}}).needsProjectClarification);
  const {exportProfiles,importProfiles}=require('./backup.cjs'),copy=openStore(':memory:');t.after(()=>copy.close());
  const restored=importProfiles(copy,exportProfiles(store)).profiles.find(p=>p.name==='合成人物甲');
  const result=copy.search(restored.id,'请讲简历第二个项目。');
  assert.equal(result.resolvedProject,'青桥');assert.ok(result.items[0].text.includes('核验退单'));
  assert.ok(!result.items.some(i=>i.text.includes('核验入库单')));
});
test('project follow-ups use only the last uninterrupted named project, not another project or profile', t => {
  const {store,a,b}=setup(t), ask='那你具体负责哪一块？';
  for(const [who,project] of [[a,'青岚检索'],[a,'星桥客服'],[b,'青岚检索']]) {
    store.saveQA({profileId:who,question:ask,answer:'仅属于'+who+project,conditions:{project}});
  }
  store.saveDocument({profileId:a,title:'综合笔记',text:'本人的职责横跨两项，不能当作单一项目材料'});
  const run=(previousQuestions,q=ask,extra={})=>store.search(a,q,{previousQuestions,...extra});
  const hit=run(['请介绍青岚检索。','技术难点是什么？']);
  assert.equal(hit.resolvedProject,'青岚检索');assert.equal(hit.needsProjectClarification,false);
  assert.equal(hit.decision,'direct');assert.deepEqual(hit.items.map(x=>x.conditions.project),['青岚检索']);
  assert.ok(hit.items.every(x=>!x.text.includes(b)));
  const automatic=run([]);
  assert.equal(automatic.decision,'direct');assert.equal(automatic.items.length,1);
  assert.equal(automatic.resolvedProject,automatic.items[0].conditions.project);
  for(const previous of [['介绍青岚检索。','Python 字典如何扩容？'],['比较青岚检索和星桥客服。'],['介绍青岚检索。','讲讲另一个项目。']]){
    const ambiguous=run(previous);assert.equal(ambiguous.needsProjectClarification,true);assert.deepEqual(ambiguous.items,[]);
  }
  const switched=run(['介绍青岚检索。'],'说说星桥客服中你具体负责哪一块？',{conditions:{project:'青岚检索'}});
  assert.equal(switched.resolvedProject,'星桥客服');assert.deepEqual(switched.items.map(x=>x.conditions.project),['星桥客服']);
  const future=run(['介绍青岚检索。','说说星桥客服。'],ask,{conditions:{project:'青岚检索'}});
  assert.equal(future.resolvedProject,'星桥客服');
  assert.equal(run(['介绍青岚检索。'],'Python 的 GIL 有什么作用？').resolvedProject,undefined);
});
test('exact document title selects project evidence; conflicting version is never retrieved for it', t=>{
  const {store,a}=setup(t);
  store.saveDocument({profileId:a,title:'青岚检索',text:'采用双路召回验证。'});
  store.saveDocument({profileId:a,title:'星桥客服',text:'负责分诊与工单。'});
  store.saveQA({profileId:a,question:'那你具体负责哪一块？',answer:'这是旧版本职责',conditions:{project:'青岚检索',technologyVersion:'1.0'}});
  const result=store.search(a,'那你具体负责哪一块？',{previousQuestions:['请介绍青岚检索。'],conditions:{technologyVersion:'2.0'}});
  assert.equal(result.resolvedProject,'青岚检索');
  assert.deepEqual(result.items.map(x=>x.title),['青岚检索']);
  const noLabel=store.search(a,'介绍青岚检索。',{conditions:{project:'星桥客服'}});
  assert.equal(noLabel.resolvedProject,'青岚检索');assert.ok(noLabel.items.every(x=>x.title==='青岚检索'));
});
test('confirmed clarification selects an owned project even in the original ambiguous question; ordinary study documents are not project choices',t=>{
  const {store,a,b}=setup(t);
  for(const project of ['青岚检索','星桥客服'])store.saveQA({profileId:a,question:'个人职责',answer:project+'职责',conditions:{project}});
  store.saveQA({profileId:b,question:'个人职责',answer:'机密',conditions:{project:'其他人物项目'}});
  store.saveDocument({profileId:a,title:'Python列表',text:'列表可以追加元素'});
  store.saveDocument({profileId:a,title:'面试题库',text:'如何回答面试题'});
  const q='那另外一个项目你负责哪一块？';
  const automatic=store.search(a,q);assert.ok(['星桥客服','青岚检索'].includes(automatic.resolvedProject));
  for(const bad of ['Python列表','其他人物项目','未知项目']){
    assert.equal(store.search(a,q,{confirmedProject:bad}).resolvedProject,automatic.resolvedProject);
  }
  for(const original of [q,'青岚检索和星桥客服，你负责哪一块？']){
    const result=store.search(a,original,{confirmedProject:'星桥客服',conditions:{project:'青岚检索'}});
    assert.equal(result.resolvedProject,'星桥客服');assert.equal(result.needsProjectClarification,false);
    assert.deepEqual(result.items.map(x=>x.conditions.project),['星桥客服']);assert.notEqual(result.decision,'direct');
  }
  assert.equal(store.search(a,'请介绍Python列表。').resolvedProject,'Python列表');
  const onlyDocs=store.saveProfile({name:'备考同学'}).id;
  for(const title of ['Python列表','面试题库'])store.saveDocument({profileId:onlyDocs,title,text:'通用技术资料'});
  assert.equal(store.search(onlyDocs,'你具体负责哪一块？').needsProjectClarification,false);
});
test('exact question only; negation, versions, project, and direction never directly reuse answer', t => {
  const { store, a } = setup(t);
  store.saveQA({ profileId: a, question: 'Redis 7 支持此功能吗？', answer: '合成答案' });
  assert.equal(store.search(a, '  Redis 7 支持此功能吗？  ').decision, 'direct');
  for (const q of ['Redis 7 不支持此功能吗？', 'Redis 6 支持此功能吗？', '项目乙 Redis 7 支持此功能吗？']) assert.notEqual(store.search(a, q).decision, 'direct');
  store.saveQA({ profileId: a, question: 'A相对B的优势？', answer: '合成答案' });
  assert.notEqual(store.search(a, 'B相对A的优势？').decision, 'direct');
});
test('explicit conditions must match, aliases require manual confirmation, ambiguous exact matches do not direct', t => {
  const { store, a } = setup(t);
  const entry = { profileId: a, question: '怎样处理缓存？', answer: '合成答案', conditions: { project: '甲', technologyVersion: '7' } };
  store.saveQA(entry);
  assert.notEqual(store.search(a, entry.question).decision, 'direct');
  assert.notEqual(store.search(a, entry.question, { conditions: { project: '甲', technologyVersion: '6' } }).decision, 'direct');
  assert.equal(store.search(a, entry.question, { conditions: { technologyVersion: '7', project: '甲' } }).decision, 'direct');
  assert.throws(() => store.saveQA({ ...entry, aliases: ['缓存如何处理？'] }), /人工|明确确认/);
  const saved = store.saveQA({ ...entry, question: '另一题', aliases: ['缓存如何处理？'], aliasesConfirmed: true });
  assert.equal(store.search(a, '缓存如何处理？', { conditions: entry.conditions }).answer, entry.answer);
  store.saveQA({ ...saved, enabled: false });
  assert.notEqual(store.search(a, '缓存如何处理？', { conditions: entry.conditions }).decision, 'direct');
  store.saveQA(entry);
  assert.equal(store.search(a, entry.question, { conditions: entry.conditions }).answer, entry.answer);
  store.saveQA({...entry,answer:'另一份已保存的答案'});
  assert.notEqual(store.search(a, entry.question, { conditions: entry.conditions }).decision, 'direct');
});
test('older identical records serve one verbatim answer with a real citation, scoped to profile and conditions',t=>{
  const {store,a,b}=setup(t), item={profileId:a,question:'怎样处理缓存？',answer:'逐字答案\n保留换行',conditions:{project:'甲',role:'开发',technologyVersion:'2'}};
  const first=store.saveQA(item),second=store.saveQA(item);
  store.saveQA({...item,conditions:{...item.conditions,technologyVersion:'1'},answer:'旧版本'});
  store.saveQA({...item,profileId:b,answer:'其他人物'});
  for(const spoken of [false,true]){
    const result=store.search(a,item.question,{spoken,conditions:item.conditions});
    assert.equal(result.decision,'direct');assert.equal(result.answer,item.answer);
    assert.ok([first.id,second.id].includes(result.items[0].sourceId));
    assert.equal(result.items[0].sourceRevision,1);
    assert.equal(result.items[0].text,item.answer);
    assert.notEqual(store.search(a,item.question,{spoken,conditions:{...item.conditions,role:'测试'}}).decision,'direct');
  }
  store.saveQA({...item,answer:'逐字答案 保留换行'});
  for(const spoken of [false,true])assert.notEqual(store.search(a,item.question,{spoken,conditions:item.conditions}).decision,'direct');
});
test('profile ownership isolates reads, edits, deletes and direct answers', t => {
  const { store, a, b } = setup(t);
  const qa = store.saveQA({ profileId: a, question: '甲项目方案', answer: '只属于甲' });
  const doc = store.saveDocument({ profileId: a, title: '甲资料', text: '甲项目独有技术说明', format: 'md' });
  assert.equal(store.search(b, qa.question).decision, 'none');
  assert.deepEqual(store.listQA(b), []);
  assert.deepEqual(store.listDocuments(b), []);
  assert.throws(() => store.saveQA({ ...qa, profileId: b }), /不属于/);
  assert.throws(() => store.deleteDocument(b, doc.id), /不属于/);
  assert.throws(() => store.saveDocument({ ...doc, profileId: b }), /不属于/);
});

test('spoken question tolerates ASR typography only, while text matching stays exact', t => {
  const { store, a, b } = setup(t);
  const entry = {profileId:a, question:'C++ 和 .NET 8.0 如何互操作？', answer:'甲的答案', conditions:{ project:'甲' }};
  store.saveQA(entry);
  const query = '请问，C++ 和 .NET 8.0如何互 操作。', opts = {spoken:true, conditions:entry.conditions};
  assert.equal(store.search(a,query,opts).answer,entry.answer);
  for(const q of ['C 和 .NET 8.0 如何互操作？','C++ 和 NET 8.0 如何互操作？','C++ 和 .NET 80 如何互操作？','C++ 和 .NET 8.0 如何不互操作？','.NET 8.0 和 C++ 如何互操作？'])
    assert.notEqual(store.search(a,q,opts).decision,'direct',q);
  assert.notEqual(store.search(a,query,{conditions:entry.conditions}).decision,'direct');
  assert.notEqual(store.search(a,query,{spoken:true}).decision,'direct');
  assert.notEqual(store.search(b,query,opts).decision,'direct');
  store.saveQA({profileId:a,question:'正则 a? 与 a 的区别',answer:'可选量词'});
  assert.notEqual(store.search(a,'正则 a 与 a 的区别。',{spoken:true}).decision,'direct');
  store.saveQA({profileId:a,question:'比较 "中 A" 和 "中A"。',answer:'空格不同'});
  assert.notEqual(store.search(a,'比较 "中A" 和 "中A"？',{spoken:true}).decision,'direct');
  assert.notEqual(store.search(a,'比较 "中  A" 和 "中A"？',{spoken:true}).decision,'direct');
});

test('ambiguous spoken forms including confirmed aliases never bypass disambiguation', t => {
  const { store, a } = setup(t);
  store.saveQA({profileId:a,question:'如何选型？',answer:'第一份'});
  store.saveQA({profileId:a,question:'第二题',aliases:['请问如何选型。'],aliasesConfirmed:true,answer:'第二份'});
  assert.notEqual(store.search(a,'如何选型？',{spoken:true}).decision,'direct');
  assert.equal(store.search(a,'如何选型？').answer,'第一份');
});
test('document replacements remove old chunks and expose source offsets/revisions; deletion removes all retrieval', t => {
  const { store, a } = setup(t);
  let doc = store.saveDocument({ profileId: a, title: '资料', text: 'obsoleteword uniqueoldtoken\n😀中文来源', format: 'txt', sourceName: 'synthetic.txt' });
  const first = store.search(a, 'obsoleteword');
  assert.equal(first.decision, 'retrieve');
  assert.equal(first.items[0].scoreKind, 'lexical_overlap_not_confidence');
  const item = first.items[0];
  assert.equal(doc.text.slice(item.location.start, item.location.end), item.text);
  assert.equal(item.sourceRevision, 1);
  doc = store.saveDocument({ ...doc, text: 'newword replacementtoken' });
  assert.equal(doc.revision, 2);
  assert.equal(store.search(a, 'obsoleteword').decision, 'none');
  assert.equal(store.search(a, 'newword').items[0].sourceRevision, 2);
  assert.ok(store.search(a, 'newword').knowledgeRevision > first.knowledgeRevision);
  store.deleteDocument(a, doc.id);
  assert.equal(store.search(a, 'newword').decision, 'none');
});
test('QA updates invalidate prior question and answer; history retains original citation revision', t => {
  const { store, a, b } = setup(t);
  let qa = store.saveQA({ profileId: a, question: 'oldquestion', answer: 'oldanswer' });
  const h = store.saveHistory({ profileId: a, question: qa.question, answer: qa.answer, knowledgeRevision: 1, citations: [{ sourceId: qa.id, sourceRevision: 1, text: qa.answer, location: { field: 'answer' } }], apiKey: 'must-not-persist' });
  assert.equal('apiKey' in store.listHistory(a)[0], false);
  assert.deepEqual(store.listHistory(a)[0].citations[0].location, { field: 'answer' });
  assert.throws(() => store.saveHistory({ profileId: b, question: 'q', answer: 'a', citations: [{ sourceId: qa.id, sourceRevision: 1 }] }), /不属于当前人物/);
  qa = store.saveQA({ ...qa, question: 'newquestion', answer: 'newanswer' });
  assert.equal(store.search(a, 'oldquestion').decision, 'none');
  assert.equal(store.search(a, 'newquestion').answer, 'newanswer');
  assert.equal(qa.revision, 2);
  store.deleteQA(a, qa.id);
  assert.equal(store.search(a, 'newquestion').decision, 'none');
  assert.equal(store.listHistory(a)[0].citations[0].sourceRevision, 1);
  assert.deepEqual(store.listHistory(b), []);
  assert.throws(() => store.deleteHistory(b, h.id), /不属于/);
  store.deleteHistory(a, h.id); assert.deepEqual(store.listHistory(a), []);
});

test('history keeps explicit submission methods and only ordered submitted fragments, without guessing legacy origins', t => {
  const { store, a } = setup(t);
  const base = { profileId: a, question: '如何处理缓存？', answer: '合成答案' };
  for (const kind of ['manual', 'image', 'voice-auto', 'transcript-click']) {
    const voice = ['voice-auto', 'transcript-click'].includes(kind);
    const segment = { segmentId: 'seg-1', revision: 2, text: base.question };
    const submission = { kind, ...(voice ? { audioSource: kind === 'voice-auto' ? 'system' : 'mic', segments: [segment] } : {}) };
    const saved = store.saveHistory({ ...base, submission: { ...submission, recording: 'private-audio', sessionTranscript: ['unrelated'] } });
    assert.deepEqual(saved.submission, submission);
    assert.deepEqual(store.listHistory(a)[0].submission, submission);
  }
  const segments = [{ segmentId: 'z', revision: 3, text: '如何处理' }, { segmentId: 'a', revision: 1, text: '缓存？' }];
  const saved = store.saveHistory({ ...base, submission: { kind: 'voice-auto', audioSource: 'system', segments: segments.map(s => ({ ...s, audio: 'private' })) } });
  segments[0].text = 'changed';
  assert.deepEqual(saved.submission.segments.map(s => s.segmentId), ['z', 'a']);
  assert.equal(saved.submission.segments[0].text, '如何处理');
  assert.equal('audio' in saved.submission.segments[0], false);
  for (const source of ['system', 'manual', 'image', 'old-custom', undefined]) {
    const old = store.saveHistory({ ...base, ...(source ? { source } : {}) });
    assert.equal(old.source, source);
    assert.equal('submission' in old, false);
  }
});

test('history validates bounded speech provenance and rejects incompatible methods', t => {
  const { store, a } = setup(t);
  const base = { profileId: a, question: 'q', answer: 'a' }, segment = { segmentId: '1', revision: 1, text: 'q' };
  const valid = { kind: 'voice-auto', audioSource: 'system', segments: [segment] };
  for (const submission of [null, { kind: 'unknown' }, { ...valid, audioSource: 'mic' }, { ...valid, segments: [] },
    { ...valid, segments: [segment, segment] }, { ...valid, segments: Array.from({ length: 9 }, (_, i) => ({ ...segment, segmentId: String(i) })) },
    { ...valid, segments: [{ ...segment, revision: 0 }] }, { ...valid, segments: [{ ...segment, text: 'a'.repeat(LIMITS.questionChars + 1) }] },
    { ...valid, segments: [segment, { ...segment, segmentId: '2', text: 'a'.repeat(LIMITS.questionChars) }] },
    { ...valid, kind: 'transcript-click', segments: [segment, { ...segment, segmentId: '2' }] },
    { kind: 'manual', segments: [segment] }, { kind: 'image', audioSource: 'system' }]) {
    assert.throws(() => store.saveHistory({ ...base, submission }));
  }
  assert.deepEqual(store.listHistory(a), []);
});

test('first-sentence observations belong to one completed voice request and cannot overwrite a measurement', t => {
  const { store, a, b } = setup(t);
  const submission={kind:'voice-auto',audioSource:'system',segments:[{segmentId:'1',revision:1,text:'如何处理？'}]};
  const entry={profileId:a,question:'同一道题',answer:'合成答案。',submission};
  store.saveHistory({...entry,requestId:'early',firstSentenceMs:0});
  const late=store.saveHistory({...entry,requestId:'late'});
  for(const [requestId,extras] of [['manual',{submission:{kind:'manual'}}],['image',{submission:{kind:'image'}}],
    ['legacy',{submission:undefined,source:'system'}],['clarified',{awaitedProjectChoice:true}]]) {
    store.saveHistory({...entry,...extras,requestId});
    assert.equal(store.recordFirstSentence(a,requestId,1000),false);
  }
  assert.throws(()=>store.recordFirstSentence(a,'late',-1));
  assert.throws(()=>store.recordFirstSentence(a,'late',Infinity));
  assert.equal(store.recordFirstSentence(b,'late',500),false);
  assert.equal(store.recordFirstSentence(a,'cancelled',500),false);
  assert.equal(store.recordFirstSentence(a,'late',3123),true);
  assert.equal(store.recordFirstSentence(a,'late',9999),false);
  assert.equal(store.recordFirstSentence(a,'early',500),false);
  assert.equal(store.listHistory(a).find(row=>row.id===late.id).firstSentenceMs,3123);
  assert.equal(store.listHistory(a).find(row=>row.requestId==='early').firstSentenceMs,0);
  store.deleteHistory(a,late.id);
  assert.equal(store.recordFirstSentence(a,'late',9000),false);
});
test('JSON/CSV imports preserve quoted multiline answers and reject unsupported/broken/unreviewed input', () => {
  const json = parseQAImport('[{"question":"测试问题","answer":"测试答案","conditions":{"project":"甲"}}]', 'json');
  assert.equal(json[0].conditions.project, '甲');
  const csv = parseQAImport('\uFEFFquestion,answer,technologyVersion\r\n"题,目","第一行\n含""引号""",7\r\n', 'csv');
  assert.equal(csv[0].question, '题,目'); assert.equal(csv[0].answer, '第一行\n含"引号"'); assert.equal(csv[0].conditions.technologyVersion, '7');
  assert.throws(() => parseQAImport('question,answer\n"broken,x', 'csv'), /未闭合/);
  assert.throws(() => parseQAImport('question,answer\n"q"x,a', 'csv'), /多余/);
  assert.throws(() => parseQAImport('[]', 'json'), /1至1000/);
  assert.throws(() => parseQAImport('[{"question":"q","answer":"a","aliases":["q2"],"aliasesConfirmed":true}]', 'json'), /人工确认/);
  assert.throws(() => parseQAImport('binary', 'pdf'), /仅支持/);
});
test('validation bounds inputs and refuses pretending PDF/DOCX are parsed', t => {
  const { store, a } = setup(t);
  assert.throws(() => store.saveDocument({ profileId: a, title: 'x', text: 'x', format: 'pdf' }), /不支持PDF/);
  assert.throws(() => store.saveDocument({ profileId: a, title: 'x', text: 'x'.repeat(LIMITS.documentChars + 1) }), /长度/);
  assert.throws(() => store.saveQA({ profileId: a, question: 'x', answer: '', conditions: {} }), /长度/);
  assert.throws(() => store.search(a, 'x', { limit: 0 }), /1至20/);
  assert.throws(() => store.search(a, 'x', { conditions: { unknown: 'value' } }), /不支持/);
});

test('paste accepts Excel cells, Chinese headers and labeled multiline answers; bad rows fail before import', () => {
  const table = parseQAImport('问题\t答案\t项目\t技术版本\t角色\r\nQ\t"一行\n含""引号""、制表\t符"\t甲\t2\t开发\r\n','paste');
  assert.equal(table[0].answer,'一行\n含"引号"、制表\t符');
  assert.deepEqual(table[0].conditions,{project:'甲',role:'开发',technologyVersion:'2'});
  assert.equal(parseQAImport('问：Q\tA\nR\tB','paste').length,2);
  const pairs = parseQAImport('问：第一题？\n答：一\n二\n\n问: 第二题？答: 三','paste');
  assert.deepEqual(pairs.map(r=>[r.question,r.answer]),[['第一题？','一\n二'],['第二题？','三']]);
  assert.throws(()=>parseQAImport('问：一\n答：好\n问：二','paste'),/第 2 条/);
  assert.throws(()=>parseQAImport('a\tb\tc','paste'),/列数/);
});

test('bulk preview and decisions isolate people and exact conditions; mixed duplicate/conflict groups retain metadata', t => {
  const {store,a,b}=setup(t);
  const old=store.saveQA({profileId:a,question:'已有题',answer:'原答',aliases:['别名'],aliasesConfirmed:true,enabled:false,conditions:{project:'甲',role:'开发'}});
  store.saveQA({profileId:b,question:'人物题',answer:'另一人'});
  const row=(question,answer,conditions={})=>({question,answer,conditions}), cond=old.conditions;
  const rows=[row('已有题','新答',cond),row('已有题','新答',cond),row('已有题','原答',cond),
    row('新增竞争','选一'),row('新增竞争','选二'),row('新增竞争','选一'),
    row('已有题','其他项目',{project:'乙',role:'开发'}),row('已有题','其他角色',{project:'甲',role:'测试'}),
    row('已有题','其他版本',{...cond,technologyVersion:'2'}),row('人物题','我的答案')];
  const request={profileId:a,text:JSON.stringify(rows),format:'json'};
  const revision=store.listProfiles()[0].knowledgeRevision, preview=store.previewQAImport(request);
  assert.deepEqual(preview.counts,{new:4,duplicate:3,conflict:3});
  assert.equal(preview.groups[0].existing[0].id,old.id);
  assert.equal(store.listProfiles()[0].knowledgeRevision,revision);
  assert.throws(()=>store.commitQAImport({...request,profileId:b,token:preview.token}),/重新预览/);
  const result=store.commitQAImport({...request,token:preview.token,choices:{0:0,3:4}});
  assert.deepEqual(result,{created:5,updated:1,skipped:4});
  const updated=store.listQA(a).find(r=>r.id===old.id);
  assert.deepEqual(updated,{...old,answer:'新答',revision:old.revision+1});
  assert.equal(store.listQA(a).find(r=>r.question==='新增竞争').answer,'选二');
  assert.deepEqual(store.listQA(b).map(r=>r.answer),['另一人']);
  assert.equal(store.listProfiles()[0].knowledgeRevision,revision+1);
  assert.throws(()=>store.commitQAImport({...request,token:preview.token,choices:{}}),/重新预览/);
});

test('unselected conflicts and duplicates are skipped; invalid choice rolls back earlier insertions and revision',t=>{
  const {store,a}=setup(t);
  store.saveQA({profileId:a,question:'Q',answer:'曾经保存'});
  const request={profileId:a,text:'N\t新答\nQ\t候选\nQ\t候选\nM\t一\nM\t二',format:'paste'};
  const p=store.previewQAImport(request), revision=store.listProfiles()[0].knowledgeRevision;
  assert.throws(()=>store.commitQAImport({...request,token:p.token,choices:{1:0}}),/选择无效/);
  assert.throws(()=>store.commitQAImport({...request,token:p.token,choices:{19:1}}),/选择无效/);
  assert.throws(()=>store.commitQAImport({...request,text:request.text+'X',token:p.token}),/重新预览/);
  assert.equal(store.listQA(a).length,1);
  assert.equal(store.listProfiles()[0].knowledgeRevision,revision);
  assert.deepEqual(store.commitQAImport({...request,token:p.token}),{created:1,updated:0,skipped:4});
  const retry=store.previewQAImport(request),after=store.listProfiles()[0].knowledgeRevision;
  assert.deepEqual(store.commitQAImport({...request,token:retry.token}),{created:0,updated:0,skipped:5});
  assert.equal(store.listProfiles()[0].knowledgeRevision,after);
});

test('late capacity failure rolls back the batch and leaves the profile revision untouched',t=>{
  const {store,a}=setup(t);
  const request={profileId:a,format:'paste',text:Array.from({length:LIMITS.rows-1},(_,i)=>'已有'+i+'\t答').join('\n')};
  store.commitQAImport({...request,token:store.previewQAImport(request).token});
  const before=store.listProfiles()[0].knowledgeRevision;
  const overflow={...request,text:'应回滚一\t答\n应回滚二\t答'};
  assert.throws(()=>store.commitQAImport({...overflow,token:store.previewQAImport(overflow).token}),/上限/);
  assert.equal(store.listQA(a).length,LIMITS.rows-1);
  assert.equal(store.listProfiles()[0].knowledgeRevision,before);
  assert.ok(store.listQA(a).every(row=>row.question.startsWith('已有')));
});

test('manual saves guard identical primary questions, preserve scope and require an up-to-date edit',t=>{
  const {store,a,b}=setup(t);
  const request={profileId:a,question:'G  H',answer:'原\n 答案',conditions:{role:'研发',project:'项目'}};
  const saved=store.saveReviewedQA(request),rev=store.listProfiles()[0].knowledgeRevision;
  assert.equal(store.saveReviewedQA({...request,question:'G H',answer:'原\r\n 答案'}).unchanged,true);
  assert.equal(store.listProfiles()[0].knowledgeRevision,rev);
  assert.throws(()=>store.saveReviewedQA({...request,answer:'原 答案'}),/编辑原题/);
  assert.throws(()=>store.saveReviewedQA({...request,aliases:['同义问法'],aliasesConfirmed:true}),/别名/);
  const updated=store.saveReviewedQA({...saved,answer:'已修改'});
  assert.equal(updated.id,saved.id);assert.equal(updated.revision,saved.revision+1);
  assert.throws(()=>store.saveReviewedQA({...saved,answer:'过期版本'}),/重新打开/);
  assert.throws(()=>store.saveReviewedQA({...updated,profileId:b}),/不属于/);
  const other=store.saveReviewedQA({...request,conditions:{role:'其他',project:'项目'}});
  assert.throws(()=>store.saveReviewedQA({...other,conditions:saved.conditions}),/编辑原题/);
  assert.equal(store.saveReviewedQA({...request,profileId:b}).profileId,b);
});
test('persistence survives reopen and profile deletion cascades', t => {
  const dir = mkdtempSync(join(tmpdir(), 'interviewdog-knowledge-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'store.sqlite'); let store = openStore(dbPath);
  const p = store.saveProfile({ name: '合成人物' });
  store.saveQA({ profileId: p.id, question: 'persistquestion', answer: 'persistanswer' });
  store.saveDocument({ profileId: p.id, title: '持久资料', text: 'persistdocument' });
  store.saveHistory({ profileId: p.id, question: 'q', answer: 'a' });
  store.close(); store = openStore(dbPath);
  try {
    assert.equal(store.search(p.id, 'persistquestion').answer, 'persistanswer');
    assert.equal(store.listDocuments(p.id).length, 1); assert.equal(store.listHistory(p.id).length, 1);
    store.deleteProfile(p.id); assert.deepEqual(store.listProfiles(), []);
    assert.throws(() => store.search(p.id, 'persistquestion'), /人物不存在/);
  } finally { store.close(); }
});
test('employment facts match the requested field only; a missing personal claim cannot be answered from someone else’s profile',t=>{
  const {store,a,b}=setup(t), {chooseAnswer}=require('./common-bank.cjs');
  const questions=['您之前在哪家公司工作？','以前工作一个月实际到手多少？','能否接受外地出差？','你当时管了多少人？'];
  const ask=(who,q)=>chooseAnswer(q,store.search(who,q));
  const summary=store.saveDocument({profileId:b,title:'已确认个人摘要',text:'原单位：合成乙工坊。上一份工作税后到手收入：九千元。出差意愿：只接受短期出差。带队人数：三人。'});
  for(const [n,q] of questions.entries()){
    const missing=ask(a,q);assert.equal(missing.route,'模型参考说法',q);assert.deepEqual(missing.items,[]);
    const matched=ask(b,q);assert.deepEqual(matched.items.map(i=>i.sourceId),[summary.id],q);
    assert.equal(matched.items[0].text,summary.text.split('。')[n],q);
  }
  const single=store.saveDocument({profileId:a,title:'已确认个人摘要',text:'原单位：待核实。出差意愿：仅接受短期出差。'});
  assert.equal(ask(a,questions[0]).route,'模型参考说法');
  const compound=ask(a,'你之前在哪家公司工作，能否接受外地出差？');
  assert.deepEqual(compound.items.map(i=>i.sourceId),[single.id]);
  assert.equal(compound.items[0].text,'出差意愿：仅接受短期出差');
  for(const q of ['一般应该怎样回答出差意愿的问题？','工资系统的税后收入字段要保留几位小数？','设计团队人数统计表的时候怎样避免重复计数？','你觉得 P95 应该控制在多少才合适？','你觉得模型 API 的 P95 应该降到多少才合适？']){
    const result=ask(b,q);assert.equal(result.personalIntent,undefined,q);assert.ok(!result.items.some(i=>i.sourceId===summary.id));
  }
  for(const q of ['你们实测的首字延迟最后是几毫秒？','你们的 P95 是多少？','项目已经上线了吧，你本人把 P95 降到了多少毫秒？']){
    const result=ask(a,q);assert.equal(result.route,'模型参考说法',q);assert.deepEqual(result.items,[]);
  }
});

test('dismissing a project starts a new subject, preserves its question and restrictions, and never supplies the old project to a later follow-up',t=>{
  const {store,a}=setup(t);
  const card=store.saveDocument({profileId:a,title:'已确认项目卡 1：竹影清单｜单据助手',text:'本人在项目中核对样单，测试过十个样例。'});
  const notes=store.saveDocument({profileId:a,title:'数据库索引学习笔记',text:'联合索引的最左前缀与字段顺序有关。'});
  const old='请说说竹影清单。', target='只说 MySQL 8 的联合索引，不用 SQL 示例。';
  const q='先不谈单据助手了。'+target;
  const changed=store.search(a,q,{conditions:{project:'竹影清单',technologyVersion:'8'},previousQuestions:[old]});
  assert.equal(changed.topicChanged,true);assert.equal(changed.topicQuestion,target);
  assert.equal(changed.resolvedProject,undefined);
  assert.ok(changed.items.some(i=>i.sourceId===notes.id));assert.ok(!changed.items.some(i=>i.sourceId===card.id));
  const again=store.search(a,'那你实际负责什么？',{previousQuestions:[old,q]});
  assert.equal(again.needsProjectClarification,true);assert.deepEqual(again.items,[]);
  const coding=store.search(a,'样例为 [6,5,5,2]，每次请求算一个名次。第 K 大，K=2，怎样验证重复值？');
  assert.ok(!coding.items.some(i=>i.sourceId===card.id));
  assert.equal(store.search(a,'别讲时间复杂度，只给出这道排序题的空间复杂度。').topicChanged,undefined);
  assert.equal(store.search(a,'竹影清单中不用数据库而改成文件保存会怎样？').resolvedProject,'竹影清单');
});
test('after a project switch, a version constraint never turns a shared question word into technical evidence',t=>{
  const {store,a}=setup(t);
  const hybrid=store.saveQA({profileId:a,question:'企业知识库为什么使用混合检索？',answer:'混合检索同时保留关键词匹配和语义匹配，最后合并排名。这是我的练习原答。'});
  store.saveDocument({profileId:a,title:'已确认项目卡 1：仓储核对',text:'核对出入库流水。'});
  store.saveDocument({profileId:a,title:'已确认项目卡 2：青梧核价',text:'维护币种映射。'});
  const {chooseAnswer}=require('./common-bank.cjs');
  const opts={conditions:{project:'青梧核价',technologyVersion:'MySQL 8.0'},previousQuestions:['介绍青梧核价。']};
  const question='先不谈青梧核价，只说两点，数据库索引有什么用？';
  const search=()=>store.search(a,question,opts);
  let found=search();
  assert.equal(found.topicQuestion,'只说两点，数据库索引有什么用？');
  assert.deepEqual(found.items,[]);
  assert.deepEqual(chooseAnswer(found.topicQuestion,found,{conditions:{technologyVersion:'MySQL 8.0'}}).items,[]);
  const sql=store.saveQA({profileId:a,question:'数据库索引如何加快查询？',answer:'索引提供额外的访问路径。',conditions:{technologyVersion:'MySQL 8.0'}});
  found=search();
  assert.deepEqual(found.items.map(i=>i.sourceId),[sql.id]);
  assert.ok(!store.search(a,'缓存为什么使用固定容量？',{conditions:{technologyVersion:'MySQL 8.0'}}).items.some(i=>i.sourceId===hybrid.id));
  assert.ok(store.search(a,'混合检索怎样合并候选？',{conditions:{technologyVersion:'MySQL 8.0'}}).items.some(i=>i.sourceId===hybrid.id));
});
