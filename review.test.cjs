const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const JSZip = require('jszip');
const {openStore} = require('./knowledge.cjs');
const {DatabaseSync}=require('node:sqlite');

test('旧人物和文字历史升级后可读，旧场次不出现伪录音',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'review-legacy-'));
  const file=path.join(dir,'old.sqlite'), owner=randomUUID(), sessionId=randomUUID();
  const legacy=new DatabaseSync(file);
  legacy.exec(`CREATE TABLE profiles(id TEXT PRIMARY KEY,name TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE history(id TEXT PRIMARY KEY,profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,created_at TEXT NOT NULL,data TEXT NOT NULL);`);
  legacy.prepare('INSERT INTO profiles VALUES(?,?,0)').run(owner,'旧人物');
  legacy.prepare('INSERT INTO history VALUES(?,?,?,?)').run(randomUUID(),owner,new Date().toISOString(),JSON.stringify({sessionId,question:'旧题',answer:'旧答案'}));
  legacy.close();
  const store=openStore(file);t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  assert.equal(store.listHistory(owner)[0].answer,'旧答案');assert.deepEqual(store.reviews.list(owner),[]);
});

test('录制跨重启导出：双声道时钟、修订、漏提的追问和人物隔离',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'review-test-'));
  const file=path.join(dir,'test.sqlite'), dest=path.join(dir,'review.zip');
  let store=openStore(file);
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  const owner=store.saveProfile({name:'测试甲'}).id, other=store.saveProfile({name:'测试乙'}).id;
  const id=randomUUID(), alt=randomUUID();
  const line=(source,ms,text,revision=1)=>store.reviews.accept({sessionId:id,kind:'text',source,ms,text,
    revision,segment:'s'+ms,question:source==='system'});
  const pcm=(source,ms,value)=>store.reviews.accept({sessionId:id,kind:'pcm',source,ms,data:new Int16Array(1600).fill(value).buffer});
  pcm('system',0,999);assert.deepEqual(store.reviews.list(owner),[]);
  store.reviews.begin({profileId:owner,sessionId:id,selected:['system','mic']});
  pcm('system',0,11);pcm('mic',100,-17);pcm('system',1000,42);
  for(let i=0;i<104;i++)line('mic',i,'学生原答 '+i);
  line('system',5,'旧文');line('system',5,'修订 </script> 原话',2);line('system',5,'过期',1);
  line('system',30,'第二题');line('system',90,'未提交的第三题');
  store.reviews.accept({sessionId:id,kind:'event',ms:250,text:'录制暂停'});
  store.reviews.finish(id,1200);
  store.reviews.begin({profileId:other,sessionId:alt,selected:['system']});
  store.reviews.interrupt();store.close();store=openStore(file);
  assert.equal(store.reviews.list(owner).length,1);
  assert.equal(store.reviews.list(other)[0].interrupted,1);
  await assert.rejects(store.reviews.export(other,id,dest,[]),/人物/);
  assert.throws(()=>store.reviews.remove(other,id),/人物/);
  await store.reviews.export(owner,id,dest,[
    {profileId:other,sessionId:id,question:'其他人',answer:'私有'},
    {profileId:owner,sessionId:alt,question:'其他场',answer:'私有'},
    {profileId:owner,sessionId:id,question:'第一题',answer:'参考答案'}
  ]);
  const zip=await JSZip.loadAsync(fs.readFileSync(dest),{checkCRC32:true});
  const html=await zip.file('index.html').async('string');
  const json=JSON.parse(html.match(/id="data">([\s\S]*?)<\/script>/)[1]);
  assert.equal(json.lines.length,107);assert.ok(json.lines.some(l=>l.text==='修订 </script> 原话'));
  assert.deepEqual(json.lines.filter(l=>l.question).map(l=>l.text),['修订 </script> 原话','第二题','未提交的第三题']);
  assert.equal(json.events[0].text,'录制暂停');assert.deepEqual(json.refs,[{question:'第一题',answer:'参考答案'}]);
  const wav=await zip.file('system.wav').async('nodebuffer'), mic=await zip.file('mic.wav').async('nodebuffer');
  assert.equal(wav.toString('ascii',0,4),'RIFF');assert.equal(wav.readUInt32LE(24),16000);
  assert.equal(wav.length,44+1200*32);assert.equal(mic.length,wav.length);
  assert.equal(wav.readInt16LE(44),11);assert.equal(wav.readInt16LE(44+32000),42);
  assert.equal(wav.readInt16LE(44+16000),0);assert.equal(mic.readInt16LE(44+3200),-17);
  await store.reviews.export(other,alt,dest,[]);
  const empty=await JSZip.loadAsync(fs.readFileSync(dest));
  assert.deepEqual(Object.keys(empty.files),['index.html']);
  store.reviews.remove(owner,id);assert.deepEqual(store.reviews.list(owner),[]);
  store.deleteProfile(other);assert.deepEqual(store.reviews.list(other),[]);
});
