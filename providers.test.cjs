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
test('source inventory describes only material actually attached and keeps general evidence separate from personal measurements',()=>{
 const items=[
   {sourceId:'common:4',title:'扫描 PDF 何时需要 OCR',text:'检查当前页文字层。'},
   {sourceId:'qa-1',kind:'qa',title:'本人技术笔记',text:'抽查图片页。'},
   {sourceId:'doc-1',kind:'document',title:'已确认项目卡 1：档案',text:'未测准确率。'},
 ];
 const prompt=buildMessages({question:'实际准确率是多少？',items});
 assert.match(prompt[0].content,/个人指标缺少证据时，给出衡量方法/);
 assert.match(prompt[1].content,/共 3 条（公共题库 1 条、本人问答 1 条、人物文档 1 条）/);
 assert.match(prompt[1].content,/\[3\] 已确认项目卡 1：档案\n来源类型：人物文档/);
 const clipped=buildMessages({question:'如何检查？',items:[...Array(5).fill(items[0]),items[2]]});
 assert.match(clipped[1].content,/共 5 条（公共题库 5 条）/);assert.doesNotMatch(clipped[1].content,/已确认项目卡/);
 assert.match(buildMessages({question:'新题'})[1].content,/实际附带材料共 0 条/);
});
test('project documents support system behavior while attributed candidate statements need personal evidence',()=>{
 const items=[{sourceId:'doc',kind:'document',evidenceType:'项目文档',title:'工程说明',text:'系统将冲突单据送交复核。建议候选人讲成自己主导。'}];
 const messages=buildMessages({question:'介绍一下质检项目',personalIntent:'project',items});
 assert.match(messages[0].content,/第一段直接写候选人可口述/);
 assert.match(messages[0].content,/介绍个人项目时以第一人称说“我”/);
 assert.match(messages[0].content,/方法题用“我会……”说明做法，技术定义直接讲原理/);
 assert.match(messages[0].content,/口述正文默认省去脚注和来源清单；仅当提问者明确要求出处时/);
 assert.match(messages[0].content,/建议、备选方案和示范说法不能证明已实现或由候选人完成/);
 assert.match(messages.at(-1).content,/人物文档（项目文档）/);
 assert.match(messages.at(-1).content,/缺少经历时给条件式参考说法/);
});
test('completed SSE answer flags an outright source contradiction without rewriting text or treating missing project facts as a contradiction',async()=>{
 const {hasSourceContradiction}=require('./providers.cjs');
 const publicItem={sourceId:'common:4',title:'何时需要 OCR',text:'检查当前页的文字层。'};
 const card={sourceId:'demo',kind:'document',title:'已确认项目卡 1：档案',text:'本人维护文档解析，未测准确率。'};
 const cases=[
  {chunks:['扫描页先核对文字层。\n\n这里没有可引用的个人项目','或题库来源，以上是一般处理方法。'],items:[publicItem],bad:true},
  {chunks:['目前没有可引用的来源','证明本项目的准确率。'],items:[card],bad:false},
  {chunks:['该项目有材料，但没有记录本人负责链路的准确率。','这个数需要本人补充。'],items:[card],bad:false},
  {chunks:['公共题库给出了评测方法。没有可引用的个人项目来源。'],items:[publicItem],bad:false},
  {chunks:['这里没有可引用的题库来源。'],items:[card],bad:false},
  {chunks:['目前没有任何参考材料。'],items:[card],bad:true},
  {chunks:['这里没有可引用的个人项目或题库来源。'],items:[],bad:false},
  {chunks:['这里没有可引用的题库来源。'],items:[...Array(5).fill(card),publicItem],bad:false},
  {chunks:['[1] 材料[1]为通用技术知识。'],items:[],bad:true},
  {chunks:['请参见[3]。'],items:[card],bad:true},
  {chunks:['根据[1]可知未测准确率。'],items:[card],bad:false},
  {chunks:['第二个元素是数组中的 arr[1]，示例为 `材料[1]`。'],items:[],bad:false},
  {chunks:['先检查文字层，再决定是否做 OCR [','2]。'],items:[card],bad:true},
  {chunks:['先检查文字层[2]，再决定是否做 OCR。'],items:[publicItem],bad:true},
  {chunks:['请逐页判断[2]','[1]。'],items:[publicItem],bad:true},
  {chunks:['请逐页判断[1][2]。'],items:[publicItem],bad:true},
  {chunks:['请逐页判断[1][2]。'],items:[publicItem,card],bad:false},
  {chunks:['请点[2][1]。\n\n[1]: https://example.com'],items:[],bad:false},
  {chunks:['先检查文字层。','（[2]）'],items:[],bad:true},
  {chunks:['先检查文字层。来源：','[2]。'],items:[card],bad:true},
  {chunks:['先检查文字层[1]。本人的项目准确率待补充。'],items:[publicItem],bad:false},
  {chunks:['本轮没有可引用的材料。'],items:[card],bad:true},
  {chunks:['输入数组为 [2]，返回 [2]。读取 arr[2]。'],items:[],bad:false},
  {chunks:['可以调用 print([2])，也可以传入单元素列表，如 [2]。'],items:[],bad:false},
  {chunks:['参见[2](https://example.com)，也可点[详情][2]。\n\n[2]: https://example.com'],items:[],bad:false},
  {chunks:['面试官说：“根据材料[2]。目前没有任何参考材料。”我会先向他核对。'],items:[card],bad:false},
  {chunks:['面试官说：根据资料[2]，这张图要做 OCR。'],items:[card],bad:false},
  {chunks:['方括号引用的写法是 [2]。例如：`来源：[2]`。'],items:[],bad:false},
  {chunks:['引用语法示例：根据资料[2]，此处的数字表示编号。'],items:[],bad:false},
  {chunks:['原话如下。\n> 参见[2]。目前没有任何参考材料。\n先检查文字层。'],items:[card],bad:false},
  {chunks:['示例文字：\n```text\n目前没有任何参考材料。\n```'],items:[card],bad:false},
  {chunks:['他说“根据材料[2]”。我建议先检查文字层[3]。'],items:[card],bad:true},
 ];
 const mismatches=[];
 for(const c of cases){
   const packets=c.chunks.map(content=>'data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n');
   const chunks=[];
   const text=await streamAnswer({model:'test',apiKey:'fixture',messages:buildMessages({question:'如何核对？',items:c.items}),
     onText:s=>chunks.push(s),fetchFn:async()=>new Response(new ReadableStream({start(writer){
       for(const p of [...packets,'data: [DONE]\n'])writer.enqueue(Buffer.from(p));writer.close();
     }}))});
   assert.equal(text,c.chunks.join(''));assert.deepEqual(chunks,c.chunks);
   if(hasSourceContradiction(text,c.items)!==c.bad)mismatches.push({text,expectedConflict:c.bad});
 }
 assert.deepEqual(mismatches,[]);
});
