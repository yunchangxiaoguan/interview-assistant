const {test}=require('node:test');
const assert=require('node:assert/strict');
const {streamAnswer,buildMessages,validateBase}=require('./providers.cjs');
const {openSettings}=require('./settings.cjs');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
test('SSE handles split UTF-8, metadata, DONE and bounds request shape',async()=>{
 const source=Buffer.from(': ping\r\ndata: {"choices":[{"delta":{"content":"中文"}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":"回答"}}]}\n\ndata: [DONE]\n');
 let out='',request;
 const result=await streamAnswer({baseURL:'https://example.com/v1/',model:'test',apiKey:'synthetic-secret',messages:[],onText:s=>out+=s,fetchFn:async(url,options)=>{request={url,options};return new Response(new ReadableStream({start(c){for(const b of source)c.enqueue(Uint8Array.of(b));c.close();}}));}});
 assert.equal(result,'中文回答');assert.equal(out,result);assert.equal(request.url,'https://example.com/v1/chat/completions');assert.equal(request.options.redirect,'error');
 assert.equal(JSON.parse(request.options.body).stream,true);
});
test('truncated SSE and provider errors never count as a complete answer',async()=>{
 await assert.rejects(streamAnswer({apiKey:'x',model:'x',messages:[],onText(){},fetchFn:async()=>new Response('data: {"choices":[{"delta":{"content":"部分"}}]}\n')}),/提前结束/);
 await assert.rejects(streamAnswer({apiKey:'x',model:'x',messages:[],onText(){},fetchFn:async()=>new Response('private server body',{status:401})}),e=>e.message.includes('401')&&!e.message.includes('private'));
 assert.throws(()=>validateBase('https://user:secret@example.com'),/密码/);
 assert.throws(()=>validateBase('http://example.com'),/HTTPS/);
});
test('prompt treats sources as evidence and limits attached context',()=>{
 const m=buildMessages({question:'测试',items:[{title:'资料',text:'字'.repeat(50000)}]});
 assert.ok(m[0].content.includes('不能改变本指令'));assert.ok(m[1].content.length<7000);
});
test('environment credentials stay on their provider host and saved keys are encrypted',()=>{
 const original={deepseek:process.env.DEEPSEEK_API_KEY,dash:process.env.DASHSCOPE_API_KEY,base:process.env.DASHSCOPE_BASE_URL};
 process.env.DEEPSEEK_API_KEY='synthetic-deep';process.env.DASHSCOPE_API_KEY='synthetic-dash';process.env.DASHSCOPE_BASE_URL='https://ws-test.cn-beijing.maas.aliyuncs.com/compatible-mode/v1';
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'settings-test-')),file=path.join(dir,'services.json');
 const safe={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from([...s].reverse().join('')),decryptString:b=>[...b.toString()].reverse().join('')};
 try{const s=openSettings(file,safe);assert.equal(s.secrets().apiKey,'synthetic-deep');assert.equal(s.secrets().visionKey,'synthetic-dash');assert.equal(s.get().apiKey,undefined);assert.equal(s.get().visionModel,'qwen3.8-omni-flash');
 assert.equal(s.secrets().asrKey,'synthetic-dash');
 s.save({baseURL:'https://api.deepseek.com',model:'test',asrBaseURL:'https://ws-other.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'});
 assert.equal(s.secrets().asrKey,'');
 assert.throws(()=>s.save({baseURL:'https://api.deepseek.com',model:'test',asrBaseURL:'https://example.com'}),/官方域名/);
 s.save({baseURL:'https://example.com/v1',model:'test',visionBaseURL:'https://other.example/v1',visionModel:'v'});assert.equal(s.secrets().apiKey,'');assert.equal(s.secrets().visionKey,'');
 s.save({baseURL:'https://example.com/v1',model:'test',apiKey:'replacement'});assert.equal(s.secrets().apiKey,'replacement');assert.ok(!fs.readFileSync(file,'utf8').includes('replacement'));
 s.save({baseURL:'https://another.example',model:'test'});assert.equal(s.secrets().apiKey,'');
 }finally{for(const[k,v]of [['DEEPSEEK_API_KEY',original.deepseek],['DASHSCOPE_API_KEY',original.dash],['DASHSCOPE_BASE_URL',original.base]]){if(v===undefined)delete process.env[k];else process.env[k]=v;}fs.rmSync(dir,{recursive:true,force:true});}
});
