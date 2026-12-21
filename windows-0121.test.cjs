'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {openSettings}=require('./settings.cjs');
const {openStore}=require('./knowledge.cjs');
const {routeQuestion}=require('./answer-routing.cjs');
const groups=require('./series.json');
function config(t,raw){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hm-synthetic-config-'));
 const file=path.join(dir,'services.json');
 fs.writeFileSync(file,raw);
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const vault={
  isEncryptionAvailable:()=>true,
  encryptString:s=>Buffer.from('test:'+s),
  decryptString:b=>{if(!b.toString().startsWith('test:'))throw Error('old account');return b.toString().slice(5);}
 };
 return {file,vault,backups:()=>fs.readdirSync(dir).filter(n=>n.startsWith('services.json.backup-')).map(n=>fs.readFileSync(path.join(dir,n),'utf8'))};
}
test('截断或损坏配置不会中止本地答题，显式保存前原文件不变，保存时先备份',t=>{
 for(const broken of ['{"model":','null','[]','{"baseURL":"invalid-base"}','{"visionModel":42}']){
  const {file,vault,backups}=config(t,broken);
  const opts=openSettings(file,vault);
  assert.match(opts.get().settingsWarning,/本地/);assert.equal(opts.secrets().apiKey,'');
  assert.equal(fs.readFileSync(file,'utf8'),broken);assert.deepEqual(backups(),[]);
  opts.save({...opts.get(),model:'test-v1',apiKey:'synthetic'});
  assert.deepEqual(backups(),[broken]);assert.equal(openSettings(file,vault).secrets().apiKey,'synthetic');
  assert.equal(opts.get().settingsWarning,undefined);
 }
});
test('损坏配置被外部修复时不覆盖新文件',t=>{
 const {file,vault}=config(t,'null'),opts=openSettings(file,vault);
 fs.writeFileSync(file,'{"model":"restored"}');
 assert.throws(()=>opts.save(opts.get()),/未覆盖/);
 assert.equal(fs.readFileSync(file,'utf8'),'{"model":"restored"}');
});
test('一个无法解密的密钥不阻塞其余服务，不泄露原文且支持替换恢复',t=>{
 const raw=JSON.stringify({apiKey:Buffer.from('old-key').toString('base64'),asrKey:Buffer.from('test:other').toString('base64')});
 const {file,vault,backups}=config(t,raw);
 const opts=openSettings(file,vault);
 assert.equal(opts.secrets().apiKey,'');assert.equal(opts.secrets().asrKey,'other');
 assert.match(opts.get().settingsWarning,/文字回答/);assert.doesNotMatch(JSON.stringify(opts.get()),/old-key|other/);
 assert.throws(()=>opts.save({...opts.get(),apiKey:'  '}),/密钥/);assert.deepEqual(backups(),[]);
 opts.save({...opts.get(),apiKey:'  new-synthetic  '});
 assert.equal(opts.secrets().apiKey,'new-synthetic');assert.equal(opts.get().settingsWarning,undefined);
 assert.deepEqual(backups(),[raw]);
});
test('不再支持的语音模型允许更换，不覆盖文字模型或其他密钥',t=>{
 const raw=JSON.stringify({model:'text-test',apiKey:Buffer.from('test:local-test').toString('base64'),asrModel:'retired',asrKey:Buffer.from('test:voice').toString('base64')});
 const {file,vault,backups}=config(t,raw),opts=openSettings(file,vault);
 assert.equal(opts.secrets().apiKey,'local-test');assert.equal(opts.secrets().asrKey,'');
 assert.match(opts.get().settingsWarning,/暂停转写/);
 assert.ok(opts.get().asrModels.some(m=>m.id===opts.get().asrModel));
 opts.save(opts.get());
 assert.equal(opts.secrets().apiKey,'local-test');assert.equal(opts.secrets().asrKey,'voice');
 assert.deepEqual(backups(),[raw]);
 assert.equal(opts.get().settingsWarning,undefined);
});
test('离线入口忽略外部服务地址和密钥',t=>{
 const {file}=config(t,'{"model":"do-not-load","apiKey":"secret"}');
 const old=process.env.DASHSCOPE_BASE_URL;
 try{
  process.env.DASHSCOPE_BASE_URL='https://ws-test.cn-beijing.maas.aliyuncs.com';
  const opts=openSettings(file,{decryptString:()=>assert.fail('unexpected read')},{offlinePractice:true});
  assert.doesNotMatch(JSON.stringify(opts.secrets()),/ws-test|do-not-load|secret/);
  assert.throws(()=>opts.save({}),/离线/);
 }finally{if(old===undefined)delete process.env.DASHSCOPE_BASE_URL;else process.env.DASHSCOPE_BASE_URL=old;}
});
test('停用第22题时不再命中同一题组，其他14组连续追问照常，资料开关和在线配置互不影响',t=>{
 const store=openStore(':memory:');t.after(()=>store.close());
 const profileId=store.saveProfile({name:'合成范围测试'}).id;
 store.setCommonEnabled({profileId,ids:[22],enabled:false});
 const sessionId='session-public',knowledgeRevision=store.listProfiles()[0].knowledgeRevision;
 for(const usePersonal of [true,false])for(const modelAvailable of [true,false]){
  const context={profileId,sessionId,knowledgeRevision,usePersonal};
  const ask=(question,previous=[])=>routeQuestion(store,{profileId,sessionId,question,previous,context,usePersonal},{modelAvailable,practice:!modelAvailable}).result;
  for(const q of ['为什么要用混合检索？','企业知识库为什么使用混合检索？','混合检索两路分数怎么融合？']){
   const result=ask(q);assert.equal(result.series,undefined);assert.ok(!result.items.some(x=>x.sourceId==='common:22'));
  }
  for(const g of groups.filter(g=>g.category!=='项目题'&&g.id!=='hybrid')){
   const previous=[];
   for(const [index,turn] of g.turns.entries()){
    const result=ask(turn.q,previous);
    assert.deepEqual(result.series,{id:g.id,index},turn.q);
    previous.push({role:'user',content:turn.q});
   }
  }
 }
});
