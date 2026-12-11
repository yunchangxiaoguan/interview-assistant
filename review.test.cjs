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
  const originals=store.reviews.finish(id,1200).files;
  assert.deepEqual(originals.map(file=>path.basename(file)),['系统声音.wav','我的麦克风.wav']);
  assert.ok(originals.every(file=>fs.existsSync(file)));
  store.reviews.begin({profileId:other,sessionId:alt,selected:['system']});
  store.reviews.interrupt();store.close();store=openStore(file);
  assert.equal(store.reviews.list(owner).length,1);
  assert.equal(store.reviews.list(other)[0].interrupted,1);
  const detail=store.reviews.detail(owner,id);
  assert.equal(detail.duration,1200);
  assert.deepEqual(detail.tracks,['system','mic']);
  assert.equal(detail.lines.length,107);
  assert.equal(detail.events[0].text,'录制暂停');
  assert.deepEqual(store.reviews.detail(other,alt).tracks,[]);
  assert.throws(()=>store.reviews.detail(other,id),/人物/);
  await assert.rejects(store.reviews.export(other,id,dest,[]),/人物/);
  assert.throws(()=>store.reviews.remove(other,id),/人物/);
  await store.reviews.export(owner,id,dest,[
    {profileId:other,sessionId:id,question:'其他人',answer:'私有'},
    {profileId:owner,sessionId:alt,question:'其他场',answer:'私有'},
    {profileId:owner,sessionId:id,question:'第一题',answer:'参考答案',submission:{kind:'voice-auto',asrMs:420,submitWaitMs:650},firstSentenceMs:1600,answerRoute:'模型生成'}
  ]);
  const zip=await JSZip.loadAsync(fs.readFileSync(dest),{checkCRC32:true});
  const html=await zip.file('index.html').async('string');
  const transcript=await zip.file('逐字稿.txt').async('string');
  assert.equal(transcript.charCodeAt(0),0xfeff);
  assert.match(transcript,/\[00:00\.005\] 对方原话（系统声音） 修订 <\/script> 原话/);
  assert.match(transcript,/\[00:00\.010\] 本人原话（我的麦克风） 学生原答 10/);
  assert.match(transcript,/第一题\r\n助手参考答案\r\n参考答案/);
  assert.doesNotMatch(transcript,/其他人|其他场/);
  const json=JSON.parse(html.match(/id="data">([\s\S]*?)<\/script>/)[1]);
  assert.equal(json.lines.length,107);assert.ok(json.lines.some(l=>l.text==='修订 </script> 原话'));
  assert.deepEqual(json.lines.filter(l=>l.question).map(l=>l.text),['修订 </script> 原话','第二题','未提交的第三题']);
  assert.equal(json.events[0].text,'录制暂停');assert.deepEqual(json.refs,[{question:'第一题',answer:'参考答案',submissionKind:'voice-auto',asrMs:420,submitWaitMs:650,firstSentenceMs:1600,answerRoute:'模型生成'}]);
  const wav=await zip.file('system.wav').async('nodebuffer'), mic=await zip.file('mic.wav').async('nodebuffer');
  assert.deepEqual(fs.readFileSync(originals[0]),wav);
  assert.deepEqual(fs.readFileSync(originals[1]),mic);
  assert.deepEqual(store.reviews.originalFiles(owner,id),originals);
  assert.throws(()=>store.reviews.originalFiles(other,id),/人物/);
  assert.deepEqual(store.reviews.originalFiles(other,alt),[]);
  fs.writeFileSync(originals[0],'保留同名文件');
  fs.unlinkSync(originals[1]);
  const restored=store.reviews.originalFiles(owner,id);
  assert.notEqual(restored[0],originals[0]);
  assert.deepEqual(fs.readFileSync(restored[0]),wav);
  assert.deepEqual(fs.readFileSync(restored[1]),mic);
  assert.equal(wav.toString('ascii',0,4),'RIFF');assert.equal(wav.readUInt32LE(24),16000);
  assert.equal(wav.length,44+1200*32);assert.equal(mic.length,wav.length);
  assert.equal(wav.readInt16LE(44),11);assert.equal(wav.readInt16LE(44+32000),42);
  assert.equal(wav.readInt16LE(44+16000),0);assert.equal(mic.readInt16LE(44+3200),-17);
  const clip=Buffer.from(store.reviews.clip(owner,id,'system',50));
  assert.equal(clip.readUInt32LE(40),1150*32);
  assert.deepEqual(clip.subarray(44),wav.subarray(44+50*32));
  assert.throws(()=>store.reviews.clip(other,id,'system',50),/人物/);
  assert.throws(()=>store.reviews.clip(other,alt,'system',0),/没有保存录音/);
  await store.reviews.export(other,alt,dest,[]);
  const empty=await JSZip.loadAsync(fs.readFileSync(dest));
  assert.deepEqual(Object.keys(empty.files).sort(),['index.html','逐字稿.txt'].sort());
  assert.match(await empty.file('逐字稿.txt').async('string'),/没有已确认的转写/);
  store.reviews.remove(owner,id);assert.deepEqual(store.reviews.list(owner),[]);
  assert.ok(restored.every(file=>!fs.existsSync(file)));
  assert.equal(fs.readFileSync(originals[0],'utf8'),'保留同名文件');
  store.deleteProfile(other);assert.deepEqual(store.reviews.list(other),[]);
});

test('进程未结束场次即退出：仅恢复已收到的原始帧，删除人物清理其 WAV',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'review-interrupted-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'crash.sqlite'),sessionId=randomUUID();
  let store=openStore(file);
  const profileId=store.saveProfile({name:'临时测试'}).id;
  store.close();
  require('node:child_process').execFileSync(process.execPath,['-e',`
    const [file,profileId,sessionId]=process.argv.slice(1);
    const reviews=require('./knowledge.cjs').openStore(file).reviews;
    reviews.begin({profileId,sessionId,selected:['system','mic']});
    reviews.accept({sessionId,kind:'pcm',source:'mic',ms:0,data:Int16Array.from([-131,0,47]).buffer});
    process.exit(0);
  `,file,profileId,sessionId],{cwd:__dirname,stdio:'pipe'});
  store=openStore(file);
  try{
    store.reviews.recoverInterrupted();
    const root=path.join(dir,'原始录音');
    assert.deepEqual(fs.readdirSync(path.join(root,fs.readdirSync(root)[0])),['我的麦克风.wav']);
    assert.equal(store.reviews.list(profileId)[0].interrupted,1);
    assert.deepEqual(store.reviews.detail(profileId,sessionId).tracks,['mic']);
    const files=store.reviews.originalFiles(profileId,sessionId);
    assert.equal(files.length,1);
    assert.deepEqual(fs.readFileSync(files[0]).subarray(44,50),Buffer.from(Int16Array.from([-131,0,47]).buffer));
    store.deleteProfile(profileId);
    assert.equal(fs.existsSync(files[0]),false);
  }finally{store.close();}
});

test('回听从片段中间起播且每次最多读取 30 秒',t=>{
  const store=openStore(':memory:');t.after(()=>store.close());
  const profileId=store.saveProfile({name:'测试'}).id, sessionId=randomUUID();
  const reviews=store.reviews;
  reviews.begin({profileId,sessionId,selected:['system','mic']});
  for(const [ms,value] of [[0,23],[30000,-81],[30060,37],[60000,28]]){
    reviews.accept({sessionId,source:'system',kind:'pcm',ms,data:new Int16Array(1600).fill(value).buffer});
  }
  assert.throws(()=>reviews.clip(profileId,sessionId,'system',0),/录制结束/);
  reviews.finish(sessionId,65000);
  const clip=Buffer.from(reviews.clip(profileId,sessionId,'system',50));
  assert.equal(clip.length,44+30000*32);
  assert.equal(clip.readInt16LE(44),23);
  assert.equal(clip.readInt16LE(44+50*32),0);
  assert.equal(clip.readInt16LE(clip.length-2),-81);
  assert.throws(()=>reviews.clip(profileId,sessionId,'system',65000),/超出/);
  assert.throws(()=>reviews.clip(profileId,sessionId,'system',1.25),/无效/);
  assert.throws(()=>reviews.clip(profileId,sessionId,'mic',0),/没有保存录音/);
});

test('WAV 目录冲突时保留原文件和 PCM，异常解除后重试只生成实际收到的音轨',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'review-retry-'));
  const root=path.join(dir,'原始录音'), file=path.join(dir,'test.sqlite');
  const store=openStore(file), owner=store.saveProfile({name:'测试人物'}).id;
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  fs.writeFileSync(root,'原有文件');
  const sessionId=randomUUID();
  store.reviews.begin({profileId:owner,sessionId,selected:['system','mic']});
  store.reviews.accept({kind:'pcm',source:'system',ms:0,sessionId,data:new Int16Array([0,0,0,0]).buffer});
  assert.deepEqual(store.reviews.finish(sessionId,1),{files:[],tracks:['system'],fileError:true});
  assert.equal(fs.readFileSync(root,'utf8'),'原有文件');
  fs.renameSync(root,path.join(dir,'原有文件'));
  store.reviews.recoverInterrupted();
  const names=fs.readdirSync(path.join(root,fs.readdirSync(root)[0]));
  assert.deepEqual(names,['系统声音.wav']);
  assert.equal(store.reviews.detail(owner,sessionId).interrupted,false);
});

function audioFixture(t, selected, dbName='test.sqlite') {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'review-share-'));
  const store=openStore(path.join(dir,dbName));
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  const owner=store.saveProfile({name:'测试甲'}).id, id=randomUUID();
  const reviews=store.reviews;
  reviews.begin({profileId:owner,sessionId:id,selected});
  const pcm=(source,sample,values)=>reviews.accept({sessionId:id,kind:'pcm',source,
    ms:sample/16,data:Int16Array.from(values).buffer});
  return {dir,store,owner,id,reviews,pcm,dest:path.join(dir,'面试分享.wav')};
}

test('分享 WAV 逐采样保留先后发言、零电平和暂停，跨秒重叠相加时限制正负峰值',async t=>{
  const {owner,id,reviews,pcm,dest}=audioFixture(t,['system','mic']);
  pcm('system',8,[111,0,-13]);
  pcm('mic',100,[-41,0,72]);
  pcm('mic',15998,[31,10000,-10000,-20,1200]);
  pcm('system',15999,[30000,-30000,120,0,-11]);
  reviews.accept({sessionId:id,kind:'event',ms:1100,text:'录制暂停'});
  reviews.accept({sessionId:id,kind:'event',ms:4500,text:'录制恢复'});
  pcm('mic',72000,[-198,130]);
  const originals=reviews.finish(id,5000).files;
  const before=originals.map(file=>fs.readFileSync(file));
  await reviews.exportAudio(owner,id,dest);
  const output=fs.readFileSync(dest), expected=Buffer.alloc(5000*32);
  for (const [start,values] of [[8,[111,0,-13]],[100,[-41,0,72]],
    [15998,[31,32767,-32768,100,1200,-11]],[72000,[-198,130]]]) {
    values.forEach((value,i)=>expected.writeInt16LE(value,(start+i)*2));
  }
  assert.equal(output.toString('ascii',0,4),'RIFF');
  assert.equal(output.toString('ascii',8,16),'WAVEfmt ');
  assert.equal(output.readUInt32LE(4),36+expected.length);
  assert.equal(output.readUInt16LE(20),1);
  assert.equal(output.readUInt16LE(22),1);
  assert.equal(output.readUInt32LE(24),16000);
  assert.equal(output.readUInt16LE(34),16);
  assert.equal(output.readUInt32LE(40),expected.length);
  assert.deepEqual(output.subarray(44),expected);
  assert.deepEqual(originals.map(file=>fs.readFileSync(file)),before);
});

test('分享拒绝空场次、录制中、跨人物和非普通目标，删除与两种导出互斥',async t=>{
  const {dir,store,owner,id,reviews,pcm,dest}=audioFixture(t,['system'],'资料库.wav');
  const other=store.saveProfile({name:'测试乙'}).id;
  pcm('system',8,[120,0,-42]);
  await assert.rejects(reviews.exportAudio(owner,id,dest),/录制/);
  const [original]=reviews.finish(id,2).files;
  const originalBytes=fs.readFileSync(original);
  await assert.rejects(reviews.exportAudio(other,id,dest),/人物/);
  const emptyId=randomUUID();
  reviews.begin({profileId:owner,sessionId:emptyId,selected:['mic']});
  reviews.finish(emptyId,1000);
  await assert.rejects(reviews.exportAudio(owner,emptyId,dest),/没有保存录音/);
  const sessionDir=path.dirname(original), shared=path.join(sessionDir,'分享版.wav');
  for (const target of [original,path.join(sessionDir,'我的麦克风.WAV'),path.join(sessionDir,'系统声音-'+randomUUID()+'.wav')]) {
    await assert.rejects(reviews.exportAudio(owner,id,target),/原始录音/);
  }
  await reviews.exportAudio(owner,id,shared);
  assert.deepEqual(fs.readFileSync(shared),originalBytes);
  const outside=path.join(dir,path.basename(original));
  await reviews.exportAudio(owner,id,outside);
  assert.deepEqual(fs.readFileSync(outside),originalBytes);
  const folder=path.join(dir,'文件夹.wav');
  fs.mkdirSync(folder);
  const invalid=[folder,path.join(dir,'资料库.wav'),'relative.wav',path.join(dir,'test.txt')];
  if (process.platform==='win32') invalid.push(path.join(dir,'NUL.wav'),dest+':音轨.wav');
  for (const target of invalid) await assert.rejects(reviews.exportAudio(owner,id,target),/普通 WAV/);
  assert.equal(fs.existsSync(dest),false);
  fs.writeFileSync(dest,'旧分享文件');
  const pending=reviews.exportAudio(owner,id,dest);
  assert.throws(()=>reviews.remove(owner,id),/导出/);
  assert.throws(()=>store.deleteProfile(owner),/导出/);
  await assert.rejects(reviews.exportAudio(owner,id,dest),/导出/);
  const zip=path.join(dir,'复盘.zip');
  await assert.rejects(reviews.export(owner,id,zip,[]),/导出/);
  await pending;
  assert.deepEqual(fs.readFileSync(dest),originalBytes);
  fs.writeFileSync(dest,'用户分享副本');
  assert.deepEqual(fs.readFileSync(original),originalBytes);
  const pendingZip=reviews.export(owner,id,zip,[]);
  await assert.rejects(reviews.exportAudio(owner,id,dest),/导出/);
  await pendingZip;
  reviews.remove(owner,id);
  assert.equal(fs.existsSync(original),false);
  assert.deepEqual(fs.readFileSync(shared),originalBytes);
  assert.equal(fs.readFileSync(dest,'utf8'),'用户分享副本');
});

test('分享目标通过目录联接或硬链接指向原始录音时保留原件',async t=>{
  const {dir,owner,id,reviews,pcm,dest}=audioFixture(t,['system']);
  pcm('system',8,[1,-2]);
  const [original]=reviews.finish(id,2).files;
  const expected=fs.readFileSync(original);
  const alias=path.join(dir,'录音目录别名');
  try {
    fs.symlinkSync(path.dirname(original),alias,'junction');
    fs.linkSync(original,dest);
  } catch (error) {
    if (!['EPERM','ENOTSUP','EOPNOTSUPP'].includes(error.code)) throw error;
    return t.skip('此测试环境不允许创建文件系统链接');
  }
  await assert.rejects(reviews.exportAudio(owner,id,path.join(alias,path.basename(original))),/原始录音/);
  await reviews.exportAudio(owner,id,path.join(alias,'另存分享.wav'));
  assert.deepEqual(fs.readFileSync(path.join(path.dirname(original),'另存分享.wav')),expected);
  await reviews.exportAudio(owner,id,dest);
  fs.writeFileSync(dest,'用户分享副本');
  assert.deepEqual(fs.readFileSync(original),expected);
});

test('分享遇写盘错误保留旧目标、清理半成品，麦克风单轨可从 SQLite 重试',async t=>{
  const {dir,owner,id,reviews,pcm,dest}=audioFixture(t,['mic']);
  pcm('mic',16,[-32768,0,37,32767]);
  const [original]=reviews.finish(id,1001).files;
  const expected=fs.readFileSync(original);
  fs.unlinkSync(original);
  fs.writeFileSync(dest,'旧分享文件');
  const entries=fs.readdirSync(dir);
  const open=fs.promises.open;
  const failWrite=t.mock.method(fs.promises,'open',async (...args)=>{
    const handle=await open(...args);
    handle.createWriteStream=()=>new (require('node:stream').Writable)({
      write(chunk,encoding,callback) {
        handle.write(chunk.subarray(0,8)).then(()=>callback(Error('测试写盘失败')),callback);
      }
    });
    return handle;
  });
  await assert.rejects(reviews.exportAudio(owner,id,dest),/测试写盘失败/);
  failWrite.mock.restore();
  assert.equal(fs.readFileSync(dest,'utf8'),'旧分享文件');
  assert.deepEqual(fs.readdirSync(dir),entries);
  await reviews.exportAudio(owner,id,dest);
  assert.deepEqual(fs.readFileSync(dest),expected);
});

test('十分钟单音源分块写盘，首尾采样与文件时长一致',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'review-long-')), dest=path.join(dir,'长录音.wav');
  const store=openStore(':memory:'), reviews=store.reviews;
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true,force:true});});
  const owner=store.saveProfile({name:'测试人物'}).id, id=randomUUID(), duration=600_000;
  reviews.begin({profileId:owner,sessionId:id,selected:['mic']});
  for (const [sample,value] of [[0,123],[duration*16-1,-456]]) {
    reviews.accept({sessionId:id,kind:'pcm',source:'mic',ms:sample/16,data:Int16Array.of(value).buffer});
  }
  reviews.finish(id,duration);
  const {Readable}=require('node:stream'), from=Readable.from;
  const baseline=process.memoryUsage().arrayBuffers;
  let largestChunk=0, peakBuffers=baseline;
  t.mock.method(Readable,'from',function(...args) {
    const stream=from.apply(this,args);
    stream.on('data',chunk=>{
      largestChunk=Math.max(largestChunk,chunk.length);
      peakBuffers=Math.max(peakBuffers,process.memoryUsage().arrayBuffers);
    });
    return stream;
  });
  await reviews.exportAudio(owner,id,dest);
  assert.ok(largestChunk>0 && largestChunk<=65536);
  assert.ok(peakBuffers-baseline<duration*32/2,'导出占用的缓冲区接近整段录音大小');
  const size=fs.statSync(dest).size;
  assert.equal(size,44+duration*32);
  const fd=fs.openSync(dest,'r'), word=Buffer.alloc(2);
  try {
    for (const [position,expected] of [[44,123],[44+duration*16,0],[size-2,-456]]) {
      assert.equal(fs.readSync(fd,word,0,2,position),2);
      assert.equal(word.readInt16LE(),expected);
    }
  } finally { fs.closeSync(fd); }
  t.diagnostic('输出 '+size+' 字节，最大数据块 '+largestChunk+' 字节，采样到的 ArrayBuffer 峰值增量 '+(peakBuffers-baseline)+' 字节');
});
