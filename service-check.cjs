'use strict';
const {createHash,randomUUID}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path');
const {setTimeout:wait}=require('node:timers/promises');
const {streamAnswer,DEFAULT_BASE,validateBase}=require('./providers.cjs');
const {resolveASRURL,createASR,validateASRModel}=require('./asr.cjs');
const {messages,networkCode,httpCode}=require('./service-errors.cjs');

const hints=Object.freeze({...messages,
 MISSING:'未读到对应密钥。请先检查设置中显示的密钥来源，刚配置过环境变量请退出 云长 AI 后重新打开。',
 ADDRESS:'地址缺失或格式不符。请核对模型服务地址和地区。自检仅向 DeepSeek 官方地址及百炼北京业务空间发送样例。',
 SAMPLE:'本次检测的样例未通过完整性校验。请从完整包重新解压。',
 ANSWER:'已收到模型输出，但算式结果不符合预期。请核对模型及输入能力。',
 TRANSCRIPT:'已连接语音服务，但没有收到可核对的最终转写。请核对识别模型及热词设置。',
 PROTOCOL:'服务未完整返回可用数据。请检查模型是否支持该接口及流式返回。',
 OK:'通过'
});
const asrCodes=new Map(Object.entries({
 InvalidApiKey:'AUTH',MODEL_ACCESS_DENIED:'PERMISSION',AccessDenied:'PERMISSION',ModelNotFound:'MODEL',
 InvalidParameter:'REQUEST',Arrearage:'QUOTA','Throttling.AllocationQuota':'QUOTA','Throttling.RateQuota':'RATE',
 InternalError:'UNAVAILABLE',ServiceUnavailable:'UNAVAILABLE',ASR_START_TIMEOUT:'TIMEOUT',ASR_NETWORK_TIMEOUT:'TIMEOUT',
 ASR_CONNECTION_ERROR:'NETWORK',ASR_DISCONNECTED:'NETWORK',ASR_BAD_EVENT:'PROTOCOL',ASR_TASK_FAILED:'REQUEST'
}));
function issue(code){return Object.assign(new Error('云长 AI service check'),{issue:code})}
function classify(error){
 const http=error?.http||Number(/^ASR_HTTP_(\d{3})$/.exec(error?.code)?.[1]);
 const tag=error?.code?.replace?.(/^ASR_/,'');
 const safe=code=>code&&Object.hasOwn(hints,code)&&code!=='OK'?code:null;
 const code=safe(error?.issue)||asrCodes.get(error?.code)||safe(tag)||networkCode(error)||
  (http?httpCode(http):error?.code==='MODEL_INTERRUPTED'?'PROTOCOL':'UNKNOWN');
 return {code,...(Number.isInteger(http)&&http>=400&&http<600?{http}:{})};
}
function sample(file,digest){
 try{
  const data=fs.readFileSync(path.join(__dirname,file));
  if(createHash('sha256').update(data).digest('hex')===digest)return data;
 }catch{}
 throw issue('SAMPLE');
}
function asrAgent(route){
 const first=route.split(';')[0].trim();
 if(!first||first==='DIRECT')return;
 const proxy=/^(PROXY|HTTPS) ([\w.-]+|\[[a-fA-F0-9:]+\]):(\d+)$/i.exec(first);
 if(!proxy)throw Object.assign(new Error('语音连接需要直连或 Windows HTTP(S) 代理，请核对系统代理设置'),{issue:'PROXY'});
 const proxyURL=(proxy[1].toUpperCase()==='HTTPS'?'https://':'http://')+proxy[2]+':'+proxy[3];
 return new (require('node:https').Agent)({proxyEnv:{HTTPS_PROXY:proxyURL}});
}
async function probeAudio(config,io){
 let endpoint;
 try{endpoint=resolveASRURL(config.asrBaseURL)}catch{throw issue('ADDRESS')}
 try{validateASRModel(config.asrModel)}catch{throw issue('MODEL')}
 if(!config.asrKey?.trim())throw issue('MISSING');
 const data=sample('service-sample.wav','0e8370f15c7422d00c864321683787b6cceb4bf902d14d0cb6255eb6cab85562');
 const audio=Buffer.concat([data.subarray(46),Buffer.alloc(32000)]);
 const identity={sessionId:'hm-test-'+randomUUID(),generation:1,source:'system'};
 let finals='',failure=null;
 const agent=await io.agentFor?.(endpoint);
 const asr=(io.recognizer||createASR)({apiKey:config.asrKey,url:endpoint,model:config.asrModel,agent,format:'pcm',
  onTranscript:event=>{if(event.isFinal)finals+=event.text},
  onStatus:event=>{if(event.state==='error')failure={code:event.code}}});
 try{
  await asr.start({...identity,signal:AbortSignal.timeout(22000)});
  const start=performance.now();
  for(let offset=0;offset<audio.length;offset+=3200){
   if(failure)throw failure;
   const block=audio.subarray(offset,offset+3200);
   const sent=asr.sendFrame({...identity,sequence:offset/3200,sampleRate:16000,channels:1,format:'pcm_s16le',
    validSamples:block.length/2,data:block,captureStartMs:start+offset/32,captureTimeEstimated:true});
   if(!sent)throw failure||issue('NETWORK');
   await (io.delay||wait)(Math.max(0,start+(offset+block.length)/32-performance.now()));
  }
  await asr.stop({saveFinals:true});
  if(failure)throw failure;
  if(!/\b(?:agent|react|pattern|tool|next|decide)\b/iu.test(finals))throw issue('TRANSCRIPT');
 }finally{await asr.stop();agent?.destroy()}
}
async function probeModel(config,vision,io){
 const apiKey=vision?config.visionKey:config.apiKey,model=vision?config.visionModel:config.model;
 const baseURL=vision?config.visionBaseURL:config.baseURL;
 try{
  const u=new URL(validateBase(baseURL));
  if(vision){
   resolveASRURL(baseURL);
   if(u.protocol!=='https:'||!/^\/compatible-mode\/v1\/?$/.test(u.pathname))throw issue('ADDRESS');
  }else if(u.origin!==DEFAULT_BASE||!['/','/v1','/v1/'].includes(u.pathname))throw issue('ADDRESS');
 }catch{throw issue('ADDRESS')}
 if(!model?.trim())throw issue('MODEL');
 if(!apiKey?.trim())throw issue('MISSING');
 const content=vision?[{type:'text',text:'只回答图中算式的结果数字。'},{type:'image_url',image_url:{
  url:'data:image/png;base64,'+sample('service-sample.png','6418a8832cfc08b7d33b7b685ea54d23f32641be117b8c32546fa76d383a04aa').toString('base64')}}]:'2 加 3 等于几？只返回一个阿拉伯数字。';
 const answer=await streamAnswer({apiKey,model,baseURL,fetchFn:io.fetchFn,messages:[{role:'user',content}],
  signal:AbortSignal.timeout(22000),onText:()=>{}});
 if(!/^5[.。]?$/.test(answer.normalize('NFKC').trim()))throw issue('ANSWER');
}
async function checkServices(config,io={}){
 const tests=[['文本',()=>probeModel(config,false,io)],['图片',()=>probeModel(config,true,io)],['语音',()=>probeAudio(config,io)]];
 return Promise.all(tests.map(async([label,fn])=>{
  const start=performance.now();
  let result;
  try{await fn();result={code:'OK'}}catch(e){result=classify(e)}
  return {label,...result,message:hints[result.code],elapsedMs:Math.round(performance.now()-start)};
 }));
}
module.exports={checkServices,classify,asrAgent};

// Running the standalone command tests only provider environment variables.
// In-app tests above receive the active saved settings through the trusted main process.
async function cli(){
 if(!process.argv.includes('--run'))throw issue('REQUEST');
 const {openSettings}=require('./settings.cjs');
 const config=openSettings(null,null).secrets();
 const {spawnSync}=require('node:child_process');
 const exe=process.versions.electron?process.execPath:path.join(__dirname,'node_modules','electron','dist','electron.exe');
 const env={...process.env};
 for(const key of Object.keys(env))if(/^(ELECTRON_RUN_AS_NODE|NODE_OPTIONS|NODE_PATH|DEEPSEEK_API_KEY|DASHSCOPE_API_KEY)$/i.test(key))delete env[key];
 const p=spawnSync(exe,['--version'],{env,windowsHide:true,encoding:'utf8',timeout:8000});
 const desktop=p.status===0?'可启动版本查询，完整界面需另验':p.status==null?'无法查询版本':'启动异常 0x'+(p.status>>>0).toString(16).padStart(8,'0').toUpperCase();
 const results=await checkServices(config);
 console.log('云长 AI '+require('./package.json').version+'    '+new Date().toLocaleString('zh-CN'));
 console.log('此项只测 Windows 环境变量和直连。软件内保存的覆盖设置及系统代理请在服务设置中检测。');
 console.log('桌面运行时    '+desktop);
 for(const row of results)console.log(row.label+'    '+row.code+(row.http?' HTTP '+row.http:'')+'    '+row.message+'  ('+row.elapsedMs+' ms)');
 if(results.every(x=>['DNS','BLOCKED'].includes(x.code)))console.log('三个请求在鉴权前受阻。请保留密钥，先核对当前网络环境。');
 if(results.some(x=>x.code!=='OK')||p.status!==0)process.exitCode=1;
}
if(require.main===module)cli().catch(()=>{console.log('检测未完成，请核对程序是否完整及当前网络。');process.exitCode=2});
