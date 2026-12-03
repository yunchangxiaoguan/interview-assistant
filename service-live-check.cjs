// Explicit opt-in: only synthetic test inputs, no desktop or user files.
const fs=require('node:fs'),path=require('node:path');
const {streamAnswer}=require('./providers.cjs');
async function main(){
 if(!process.argv.includes('--live'))throw new Error('Pass --live to send the synthetic service checks');
 const out=path.join(__dirname,'artifacts');fs.mkdirSync(out,{recursive:true});
 const results=[];
 async function check(name,config,messages){let first=null,text='';const start=performance.now();await streamAnswer({...config,messages,onText:s=>{first??=performance.now()-start;text+=s;}});const result={name,model:config.model,firstTokenMs:Math.round(first),elapsedMs:Math.round(performance.now()-start),text};results.push(result);fs.writeFileSync(path.join(out,'service-live-check.json'),JSON.stringify({testedAt:new Date().toISOString(),scope:'Synthetic inputs only; individual service latency, not meeting end-to-end latency',results},null,2));return result;}
 if(!process.argv.includes('--vision-only'))await check('synthetic-text-stream',{baseURL:'https://api.deepseek.com',model:'deepseek-flash',apiKey:process.env.DEEPSEEK_API_KEY},[{role:'user',content:'这是软件测试。请用两句话说明Python列表和元组的区别，不超过80字。'}]);
 if(process.argv.includes('--text-only')){console.log(JSON.stringify(results));return;}
 const u=new URL(process.env.DASHSCOPE_BASE_URL);if(u.protocol!=='https:'||!/^ws-[a-z0-9]+\.cn-beijing\.maas\.aliyuncs\.com$/.test(u.hostname))throw new Error('Unexpected configured vision host');
 const {createCanvas}=require('@napi-rs/canvas');const canvas=createCanvas(500,200),c=canvas.getContext('2d');c.fillStyle='white';c.fillRect(0,0,500,200);c.fillStyle='black';c.font='bold 42px Arial';c.fillText('TEST: 2 + 3 = ?',60,110);const png=canvas.toBuffer('image/png');fs.writeFileSync(path.join(out,'synthetic-vision.png'),png);
 const vision=await check('synthetic-image-question',{baseURL:u.href.replace(/\/$/,''),model:'qwen3.8-omni-flash',apiKey:process.env.DASHSCOPE_API_KEY},[{role:'user',content:[{type:'text',text:'这是合成测试图片。只回答图中算式的计算结果。'},{type:'image_url',image_url:{url:'data:image/png;base64,'+png.toString('base64')}}]}]);
 const report={testedAt:new Date().toISOString(),scope:'Synthetic inputs only; individual service latency, not meeting end-to-end latency',passed:vision.text.trim()==='5',results};fs.writeFileSync(path.join(out,'service-live-check.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));if(!report.passed)process.exitCode=1;
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
