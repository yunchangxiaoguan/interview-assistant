'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const paths=require('../../practice-paths.json');
const {catalog}=require('../../common-bank.cjs');
const {similarStudyQuestions}=require('../../preparation.js');
const ids=catalog.map(c=>c.id);
const items=Object.fromEntries(catalog.map(({id,kind,question,aliases,answer,topic,tip,focus,followups,source,oral,choice,spokenForm})=>
 [id,{id,kind,question,aliases,answer,topic,tip,focus,followups,source,oral,choice,spokenForm}]));
assert.equal(ids.length,Object.keys(items).length);
for(const p of paths)for(const id of p.ids)assert.ok(items[id],'缺少练习条目 #'+id);
const count=catalog.filter(c=>c.kind==='knowledge').length;
const routes=[...paths,{name:'全部内置知识与问答',ids,
 prompt:(ids.length-count)+' 道公共题 · '+count+' 张知识卡。输入原题、常见问法、关键词或编号。找不到时，试试「找相近题」。'}];
const digest=text=>createHash('sha256').update(text).digest('base64');
const revision=digest(JSON.stringify(items));
const data=JSON.stringify({routes,items,revision}).replaceAll('<','\\u003c');
// Only the reviewed browsing function is executable. All catalog strings stay in inert JSON.
const page=fs.readFileSync(path.join(__dirname,'practice-template.html'),'utf8')
 .replace('__BRAND_ICON__',()=>fs.readFileSync(path.join(__dirname,'../../app-icon.svg'),'utf8').replace('<svg ','<svg aria-hidden="true" '))
 .replace('__VERSION__',()=>require('../../package.json').version).replace('__SIMILAR__',()=>similarStudyQuestions.toString()).replace(/\r\n?/g,'\n');
const hash=digest(page.match(/<script>(.+?)<\/script>/s)[1]);
const html=page.replace('__HASH__',()=>hash).replace('__DATA__',()=>data);
const out=path.join(__dirname,'..','..','artifacts','real020','云长 AI-大模型应用开发口答练习.html');
if(require.main===module){
 fs.mkdirSync(path.dirname(out),{recursive:true});
 fs.writeFileSync(out,html);
 console.log(out,ids.length);
}
module.exports={html,routes,items};
