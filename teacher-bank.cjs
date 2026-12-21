'use strict';
// Maintainer-only command. No application IPC, user directory, or personal backup access.
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {findCommonAnswer} = require('./common-bank.cjs');
const inputKeys = ['kind','topic','question','answer','aliases'];
const key = value => value.normalize('NFKC').toLowerCase().replace(/[\s，,、？?。！!]/gu,'');
const fail = message => {throw new Error(message);};
function exactFields(value, names, context) {
  if (!value || typeof value!=='object' || Array.isArray(value) ||
    Object.keys(value).length!==names.length || !names.every(n=>Object.hasOwn(value,n)))
    fail(context+'字段不符。请使用教师编辑器导出的增量文件，不接收个人备份或复盘。');
}
function text(value, max, field) {
  if(typeof value!=='string'||!value.trim()||[...value.trim()].length>max||/[\0-\x08\x0B\x0C\x0E-\x1F]/u.test(value))
    fail(field+'须为 1 至 '+max+' 字的有效文本');
  if(/(?:^|\D)1[3-9]\d{9}(?:$|\D)|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:sk-|Bearer\s+)[A-Za-z0-9._-]{12,}|-----BEGIN [^-\n]*PRIVATE KEY-----/iu.test(value))
    fail(field+'可能包含联系信息或密钥，请先去除');
  return value.trim();
}
function plan(input, bank, cards) {
  exactFields(input,['schema','entries'],'文件');
  if(input.schema!=='hm-teacher-bank-v1'||!Array.isArray(input.entries)||input.entries.length<1||input.entries.length>500)
    fail('需要教师内置增量 v1，每批 1 至 500 条');
  const nextId = rows => 1+rows.reduce((max,row)=>Math.max(max,row.id),0);
  let qid=nextId(bank),kid=Math.max(1000001,nextId(cards));
  const seen={qa:new Map(),knowledge:new Map()},out={qa:[],knowledge:[]};
  for(const [kind,rows] of [['qa',bank],['knowledge',cards]]){
    for(const item of rows) for(const q of [item.question,...item.aliases])seen[kind].set(key(q),item.id);
  }
  for(const [i,row] of input.entries.entries()){
    const label='第 '+(i+1)+' 条';
    exactFields(row,inputKeys,label);
    const kind=row.kind;
    if(kind!=='qa'&&kind!=='knowledge')fail(label+'类型无效');
    if(!Array.isArray(row.aliases)||row.aliases.length>10)fail(label+'等义问法最多 10 条');
    const topic=text(row.topic,80,label+'主题'),question=text(row.question,500,label+'题目或标题');
    const answer=text(row.answer,8000,label+'答案或正文');
    const aliases=row.aliases.map(a=>text(a,500,label+'等义问法'));
    const id=kind==='qa'?qid++:kid++;
    if(kind==='qa'&&id>=1000000)fail('公共题编号空间不足');
    if(kind==='qa'&&/(?:你们|我(?:们)?|本人|贵司)(?:在|的)?(?:项目|团队|公司|实际|负责)|(?:手机号|身份证号|我的薪资|本人简历)/u.test([question,...aliases].join('\n')))
      fail(label+'涉及个人事实，请改写为通用练习');
    for(const q of [question,...aliases]){
      const normalized=key(q);
      if(!normalized)fail(label+'题目或问法缺少有效内容');
      const conflict=seen[kind].get(normalized) ?? (kind==='qa'?findCommonAnswer(q)?.id:null);
      if(conflict)fail(label+'和已有题目或本批内容重复，核对编号 '+conflict);
      seen[kind].set(normalized,id);
    }
    const base={id,topic,question,aliases,answer};
    out[kind].push(kind==='qa'?{...base,match:'exact',source:'教师内置问答 · '+topic+' · '+id}:
      {...base,kind,source:'教师内置知识 · '+topic+' · '+id});
  }
  return out;
}
// Stage both files before publishing either. Refuse stale plans and never rewrite older records.
function integrate(input,{root=__dirname,apply=false}={}) {
  const files = ['common-bank.json','practice-cards.json'].map(name=>path.join(root,name));
  const before=files.map(file=>fs.readFileSync(file,'utf8'));
  const [bank,cards]=before.map(s=>JSON.parse(s));
  const result=plan(input,bank,cards);
  if(!apply)return result;
  const pending=[],written=[];
  const lock=path.join(root,'teacher-bank.lock');
  const fd=fs.openSync(lock,'wx');
  try{
    for(const [i,add] of [result.qa,result.knowledge].entries()){
      if(!add.length)continue;
      const file=files[i],temp=file+'.'+randomUUID()+'.tmp';
      const old=before[i],separator=JSON.parse(old).length?',':'';
      const data=old.trimEnd().slice(0,-1).trimEnd()+separator+'\n'+JSON.stringify(add,null,2).slice(2)+'\n';
      JSON.parse(data);
      pending.push({file,temp,old,data});
      fs.writeFileSync(temp,data,{flag:'wx'});
    }
    if(files.some((file,i)=>fs.readFileSync(file,'utf8')!==before[i]))fail('题库已被更新，请重新核对');
    for(const op of pending){
      fs.renameSync(op.temp,op.file);written.push(op);
    }
  }catch(error){
    for(const op of written.reverse()){
      if(fs.readFileSync(op.file,'utf8')===op.data){
        fs.writeFileSync(op.temp,op.old,{flag:'wx'});fs.renameSync(op.temp,op.file);
      }
    }
    throw error;
  }finally{
    fs.closeSync(fd);
    fs.rmSync(lock,{force:true});
    for(const op of pending)fs.rmSync(op.temp,{force:true});
  }
  return result;
}
if(require.main===module){
  try{
    const [mode,file,...extra]=process.argv.slice(2);
    if(!['--check','--integrate'].includes(mode)||!file||extra.length)
      fail('用法 node teacher-bank.cjs --check 教师增量.json 或 --integrate 教师增量.json');
    if(fs.statSync(file).size>32*1024*1024)fail('请拆分过大的增量文件');
    const input=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/u,''));
    const result=integrate(input,{apply:mode==='--integrate'});
    console.log(JSON.stringify({mode,qa:result.qa.map(e=>e.id),knowledge:result.knowledge.map(e=>e.id)}));
  }catch(e){console.error(e instanceof SyntaxError?'不是有效的教师增量 JSON':e.message);process.exitCode=1;}
}
module.exports={plan,integrate};
