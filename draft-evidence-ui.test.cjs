'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');

// Synthetic offsets exercise the renderer independently of PDF layout parsing.
const body = '🌱 个人简历\r\n项目一：花圃助手\r\n我负责把种植记录\r\n转成索引。\r\n团队用向量检索。\r\n命中率为 80%。';
const sample = { id:'doc-a',profileId:'a',title:'简历',text:body,resumeSource:true,revision:1 };
function fact(kind,owner,text) {
 const start=body.indexOf(text);
 return {kind,owner,text,start,end:start+text.length};
}
const facts = [fact('duty','person','我负责把种植记录\r\n转成索引。'),fact('tech','team','团队用向量检索。'),fact('metric','unknown','命中率为 80%。')];
const project = { ordinal:1,name:'花圃助手',verified:true,aliases:['花圃'],facts };
const report = { projects:[project],warnings:[],status:'ready' };
const html = readFileSync(require.resolve('./index.html'),'utf8');
const renderer = readFileSync(require.resolve('./ui.js'),'utf8')
 .replace(/^import .*;\r?\n/gm,'').replace(/^init\(\)\.catch.*$/m,'');
class Element {
 constructor(tag){this.tag=tag;this.children=[];this.dataset={};this.value='';this.classList={toggle(){},remove(){},add(){}};}
 set value(value){this._value=this.tag==='textarea'?value.replace(/\r\n?/gu,'\n'):value;}
 get value(){return this._value;}
 set textContent(value){this.children=value?[value]:[];}
 get textContent(){return this.children.map(n=>n.textContent??n).join('');}
 append(...nodes){this.children.push(...nodes);}
 replaceChildren(...nodes){this.children=nodes;}
 add(node){this.append(node);}
 set selectedIndex(i){this.value=this.children[i].value;}
 setAttribute(name,value){this[name]=value;}
 setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end;}
 focus(){this.focused=true;}
 scrollIntoView(){}
 addEventListener(){}
 querySelectorAll(){return [];}
 reset(){}
 find(tag){return this.children.filter(n=>n instanceof Element).flatMap(n=>[...(n.tag===tag?[n]:[]),...n.find(tag)]);}
}
function setup(inspectResume=()=>report){
 const nodes=new Map();
 for(const [,tag,id] of html.matchAll(/<(\w+)\b[^>]*\bid="([^"]+)"[^>]*>/g))nodes.set(id,new Element(tag));
 const $=id=>nodes.get(id);
 const docs=[sample];
 const api={on(){},async invoke(channel){
  if(channel==='documents:import')return docs[0];
  if(channel==='documents:list')return docs;
  if(channel==='qa:list')return [];
  throw Error(channel);
 }};
 const context=vm.createContext({
  ...require('./capture-session.js'),...require('./questions.js'),...require('./preparation.js'),inspectResume,
  document:{getElementById:$,createElement:tag=>new Element(tag),body:new Element('body'),addEventListener(){},querySelectorAll:()=>[]},
  window:{assistant:api,addEventListener(){}},ResizeObserver:class{observe(){}},
  Option:class extends Element{constructor(label,value){super('option');this.textContent=label;this.value=value;}},
  clearTimeout,clearInterval,setTimeout,setInterval,performance
 });
 const run=code=>vm.runInContext(code,context);
 run(renderer);run("profileId=$('profile').value='a'");
 return {$,run,docs,open:item=>context.openDrafts(item,[item]),list:$('draft-evidence-list'),summary:$('draft-evidence-summary')};
}
test('从导入按钮检查本人、团队和归属不明的原句，定位跨行原句后可手动建卡',async()=>{
 const {$,list,summary}=setup();
 await $('prep-resume-import').onclick();
 assert.equal($('notice').textContent,summary.textContent);
 assert.match(summary.textContent,/可匹配 1 个项目 · 本人职责 1 · 技术与选型 1 · 指标 1/);
 assert.match(list.textContent,/别名　花圃/);
 assert.match(list.textContent,/团队 · 技术与选型/);
 assert.match(list.textContent,/归属待核对 · 指标/);
 const original=$('draft-original'),draft=$('draft-body');
 draft.value='保留编辑';
 await list.find('button')[0].onclick();
 assert.equal(original.focused,true);
 assert.equal(original.value.slice(original.selectionStart,original.selectionEnd),facts[0].text.replace('\r\n','\n'));
 assert.equal(draft.value,'保留编辑');
 assert.match($('draft-location').textContent,/第 3 行/);
 await $('draft-add-project').onclick();
 assert.equal(draft.value,'我负责把种植记录\n转成索引。');
});
test('项目归属不清、原文对不上、解析失败均不计入可匹配',async()=>{
 const result={...report,projects:[{...project,verified:false},{...project,ordinal:2,facts:[{...facts[0],start:0}]}]};
 const {list,summary,$}=setup(()=>result);
 await $('resume-import').onclick();
 assert.match(summary.textContent,/没有可匹配的项目/);
 assert.match(list.textContent,/项目归属待核对/);
 assert.doesNotMatch(list.textContent,/本人 · 职责/);
 assert.match($('draft-evidence-note').textContent,/无法定位/);
 const other=setup(()=>{throw Error('模拟解析故障');});
 await other.$('resume-import').onclick();
 assert.match(other.$('notice').textContent,/识别失败/);
 assert.equal(other.$('draft-original').value,body.replace(/\r\n/g,'\n'));
});
test('停用或关闭时仅预览，旧版本与另一人物不得沿用原句和定位按钮',async()=>{
 const {list,summary,$,run,open,docs}=setup();
 open({...sample,enabled:false});assert.match(summary.textContent,/已停用，仅预览/);
 open(sample);run('usePersonal=false;paintDraftEvidence()');assert.match(summary.textContent,/已关闭，仅预览/);
 docs[0]={...sample,revision:2};await $('refresh-knowledge').onclick();
 assert.match(summary.textContent,/原资料已更新/);assert.equal(list.textContent,'');
 open(sample);
 const stale=list.find('button')[0];
 run("clearKnowledge();profileId=$('profile').value='b'");
 await stale.onclick();
 assert.equal(list.textContent,'');assert.equal(summary.textContent,'');
 assert.equal($('draft-original').value,'');assert.equal($('draft-original').focused,undefined);
});
test('排除的简历直接说明来源限制，普通文档及确认卡片不展示整份简历检查',()=>{
 const {open,$,summary}=setup();
 open({...sample,title:'简历模板',resumeSource:false});assert.match(summary.textContent,/来源不适用/);
 for(const title of ['学习笔记','已确认个人摘要']){
  open({...sample,title,resumeSource:false});assert.equal($('draft-evidence').hidden,true);
 }
});
test('实际解析器的分组、否定、计划数值和标题定位保持一致',async()=>{
 const {inspectResume}=require('./resume-evidence.js');
 const {open,list,summary,$}=setup(inspectResume);
 const text='个人简历\r\n项目二：田野助手（简称田野）\r\n本人职责：\r\n模块一：采集\r\n• 我负责接入温度记录。\r\n• 未参与训练。\r\n项目成果：预计节省 65% 时间。';
 open({...sample,text});
 assert.match(summary.textContent,/可匹配 1 个项目 · 本人职责 1 · 技术与选型 0 · 指标 0 · 部分待核对/);
 assert.match(list.textContent,/模块一 · 本人 · 职责/);
 assert.match(list.textContent,/已排除 · 指标/);
 assert.equal(list.find('strong').filter(n=>n.textContent.includes('已排除')).length,2);
 await list.find('button').find(n=>n.textContent==='定位项目标题').onclick();
 const original=$('draft-original');
 assert.equal(original.value.slice(original.selectionStart,original.selectionEnd),'项目二：田野助手（简称田野）');
 const broken='个人简历\n项目经历\n无标题';
 open({...sample,text:broken});
 assert.match(summary.textContent,/没有可匹配的项目/);
 assert.match($('draft-evidence-note').textContent,/没有识别到项目标题/);
});
