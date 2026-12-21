'use strict';
// Used by Launch.cmd with Electron's embedded Node runtime. 云长 AI.exe remains a direct entry.
const {spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const practice=path.join(__dirname,'云长 AI-大模型应用开发口答练习.html');
function childEnvironment(source){
 const env={...source};
 for(const name of Object.keys(env))if(/^(ELECTRON_RUN_AS_NODE|NODE_PATH|NODE_OPTIONS)$/i.test(name))delete env[name];
 return env;
}
function monitor(child,done,ms=10000){
 let settled=false;
 const finish=(type,code)=>{
  if(settled)return;
  settled=true;clearTimeout(timer);
  child.unref();
  done({type,code,fallback:type==='error'||type==='exit'&&code!==0});
 };
 const timer=setTimeout(()=>finish('running',null),ms);
 child.once('error',()=>finish('error',null));
 child.once('exit',code=>finish('exit',code));
}
function openPractice(env){
 if(!fs.existsSync(practice))return;
 const edge=[env['ProgramFiles(x86)'],env.ProgramFiles].filter(Boolean)
 .map(root=>path.join(root,'Microsoft','Edge','Application','msedge.exe')).find(p=>fs.existsSync(p));
 function start(exe,args,fail){
  const child=spawn(exe,args,{env,detached:true,stdio:'ignore'});
  child.once('error',fail);child.unref();
 }
 const standard=()=>start(path.join(env.SystemRoot||'C:\\Windows','System32','rundll32.exe'),['url.dll,FileProtocolHandler',pathToFileURL(practice).href],()=>{});
 if(edge)start(edge,[pathToFileURL(practice).href],standard);else standard();
}
function launch(verify=false){
 const env=childEnvironment(process.env);
 const args=verify?['--self-test','--self-test-output='+path.join(require('node:os').tmpdir(),'云长 AI-start-'+process.pid+'.json')]:[];
 const child=spawn(path.join(__dirname,'云长 AI.exe'),args,{cwd:__dirname,env,detached:!verify,windowsHide:verify,stdio:'ignore'});
 monitor(child,result=>{
  // Diagnostic mode only reports the decision. It never opens the user's browser.
  if(verify)console.log(JSON.stringify({...result,practiceExists:fs.existsSync(practice)}));
  else if(result.fallback)openPractice(env);
 });
}
if(require.main===module)launch(process.argv.includes('--verify-start'));
module.exports={childEnvironment,monitor};
