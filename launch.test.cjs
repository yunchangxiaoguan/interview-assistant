'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {childEnvironment,monitor}=require('./hm-launch.cjs');
test('the child runs the desktop application with a clean Node environment',()=>{
 const env={ELECTRON_RUN_AS_NODE:'1',NODE_PATH:'demo',Node_Options:'example',PATH:'ok'};
 assert.deepEqual(childEnvironment(env),{PATH:'ok'});assert.equal(env.ELECTRON_RUN_AS_NODE,'1');
});
test('only a failed start triggers the practice page and only once',async()=>{
 for(const [event,code,expected] of [['exit',0,false],['exit',-2147483645,true],['exit',1,true],['error',null,true],['running',null,false]]){
  const child=new EventEmitter(),seen=[];let detached=0;child.unref=()=>detached++;
  await new Promise(resolve=>{monitor(child,result=>{seen.push(result.fallback);resolve()},5);if(event!=='running')child.emit(event,code)});
  child.emit('exit',1);assert.deepEqual(seen,[expected]);assert.equal(detached,1);
 }
});
