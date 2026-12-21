'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const {EventEmitter}=require('node:events');
const fs=require('node:fs'),vm=require('node:vm');
const {classify,checkServices,asrAgent}=require('./service-check.cjs');
const {openSettings}=require('./settings.cjs');
const {createASR,DEFAULT_ASR_MODEL}=require('./asr.cjs');
const {DEFAULT_MODEL,DEFAULT_BASE}=require('./providers.cjs');
const fake='not-a-real-credential-or-a-public-message';
const host='ws-hmtest.cn-beijing.maas.aliyuncs.com';
const base='https://'+host+'/compatible-mode/v1';
const config={apiKey:fake,visionKey:fake,asrKey:fake,baseURL:DEFAULT_BASE,model:DEFAULT_MODEL,
 visionBaseURL:base,visionModel:'qwen3.8-omni-flash',asrBaseURL:base,asrModel:DEFAULT_ASR_MODEL};
function stream(text='5'){
 return new Response('data: '+JSON.stringify({choices:[{delta:{content:text}}]})+'\n\ndata: [DONE]\n\n',{status:200})
}
function quiet(report){
 assert.ok(!JSON.stringify(report).includes(fake));
 assert.ok(!JSON.stringify(report).includes(host));
}
function recognizer({onTranscript}){
 return {start:async()=>{},sendFrame:()=>true,stop:async options=>{
  if(options?.saveFinals)onTranscript({text:'Agent use the ReAct pattern',isFinal:true})
 }};
}
const delay=async()=>{};
test('all three results require synthetic content to return correctly, test keys and URLs never leave the process in reports',async()=>{
 const frames=[],seen=[];
 const rows=await checkServices(config,{delay,recognizer:args=>{
  const client=recognizer(args);client.sendFrame=frame=>{frames.push(frame);return true};return client
 },fetchFn:async(url,opt)=>{
  const content=JSON.parse(opt.body).messages[0].content;
  seen.push([url,content,opt.redirect]);return stream()
 }});
 assert.deepEqual(rows.map(r=>r.code),['OK','OK','OK']);quiet(rows);
 assert.equal(seen.length,2);assert.ok(seen.every(([,c,redirect])=>redirect==='error'));
 assert.equal(seen[0][0],DEFAULT_BASE+'/chat/completions');
 assert.equal(seen[1][0],base+'/chat/completions');
 assert.match(seen[1][1][1].image_url.url,/^data:image\/png;base64,/u);
 assert.equal(frames.length,60);
 assert.ok(frames.every((f,i)=>f.sequence===i&&f.data.length<=3200&&f.data.length===f.validSamples*2&&f.sampleRate===16000));
});
test('a wrong result, an interrupted stream and a partial transcript cannot pass',async()=>{
 const rows=await checkServices(config,{delay,fetchFn:async url=>url.includes(host)?new Response('data: {}\n\n'):stream('6'),
  recognizer:({onTranscript})=>({start:async()=>{},sendFrame:()=>true,stop:async()=>onTranscript({text:'Agent',isFinal:false})})});
 assert.deepEqual(rows.map(x=>x.code),['ANSWER','PROTOCOL','TRANSCRIPT']);
});
test('service checks refuse lookalike hosts, missing credentials and incomplete addresses before network use',async()=>{
 let sends=0;
 const io={fetchFn:()=>{sends++},recognizer:()=>{sends++},delay};
 const rows=await checkServices({...config,baseURL:DEFAULT_BASE+'.example',asrBaseURL:base.replace(host,host+'.example'),visionBaseURL:base+'/other'},io);
 assert.deepEqual(rows.map(r=>r.code),['ADDRESS','ADDRESS','ADDRESS']);
 const missing=await checkServices({...config,apiKey:'',asrKey:'',visionKey:''},io);
 assert.deepEqual(missing.map(r=>r.code),['MISSING','MISSING','MISSING']);
 assert.equal(sends,0);assert.throws(()=>openSettings(null,null).save({}),/不能保存/);
});
test('provider auth, permissions, quota, rate and transport errors are distinct without leaking bodies',async()=>{
 for(const [status,expected] of [[401,'AUTH'],[403,'PERMISSION'],[404,'MODEL'],[407,'PROXY'],[429,'RATE'],[503,'UNAVAILABLE'],[402,'QUOTA']]){
  const rows=await checkServices(config,{delay,fetchFn:async()=>new Response(fake,{status}),
    recognizer:()=>({start:async()=>{throw Object.assign(new Error(fake),{code:'ASR_HTTP_'+status})},stop:async()=>{}})});
  assert.ok(rows.every(r=>r.code===expected&&r.http===status));quiet(rows);
 }
 const rows=await checkServices(config,{delay,recognizer,fetchFn:async()=>new Response(JSON.stringify({error:{code:'insufficient_balance',message:fake}}),{status:429})});
 assert.deepEqual(rows.map(x=>x.code),['QUOTA','QUOTA','OK']);quiet(rows);
});
test('Electron and Node report DNS and local restrictions separately from ASR authorization',async()=>{
 const cases=[['ENOTFOUND','DNS'],['net::ERR_NAME_NOT_RESOLVED','DNS'],['EACCES','BLOCKED'],['net::ERR_TUNNEL_CONNECTION_FAILED','PROXY'],['CERT_HAS_EXPIRED','TLS']];
 for(const [err,expected] of cases){
  const error=new Error('failed '+fake,{cause:new Error(err+' '+fake)});
  class Socket extends EventEmitter{
   constructor(){super();queueMicrotask(()=>this.emit('error',error))}
   terminate(){}
  }
  const rows=await checkServices(config,{delay,fetchFn:async()=>{throw error},recognizer:args=>createASR({...args,WebSocketImpl:Socket})});
  assert.deepEqual(rows.map(x=>x.code),[expected,expected,expected]);quiet(rows);
 }
 assert.equal(classify({code:'InvalidApiKey'}).code,'AUTH');
 assert.equal(asrAgent('DIRECT'),undefined);
 assert.throws(()=>asrAgent('SOCKS bad:4000'),{issue:'PROXY'});
});
test('the settings button only tests saved settings, guards repeated clicks and drops superseded results',async()=>{
 const code=fs.readFileSync(require.resolve('./ui.js'),'utf8');
 const nodes={},$=id=>nodes[id]??={addEventListener(event,cb){this[event]=cb}};
 let resolve,calls=0;
 const call=channel=>{assert.equal(channel,'settings:check');calls++;return new Promise(r=>resolve=r)};
 vm.runInNewContext(code.slice(code.indexOf('let serviceRevision='),code.indexOf('async function loadSettings()')),{$,call,action:x=>x});
 const click=$('check-services').onclick;const active=click();await click();
 assert.equal(calls,1);assert.equal($('check-services').disabled,true);
 $('settings-form').input();resolve([{label:'语音',code:'OK'}]);await active;
 assert.match($('service-results').textContent,/先保存/);assert.equal($('check-services').disabled,false);
 const next=click();resolve([{label:'语音',code:'DNS',message:'域名解析失败',elapsedMs:20}]);await next;
 assert.match($('service-results').textContent,/保留现有密钥/);
});
