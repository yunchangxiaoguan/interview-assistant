'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const { renderManual }=require('./manual.cjs');
const read=file=>fs.readFileSync(path.join(__dirname,file),'utf8');
const source=read('README-student.md');
const version=JSON.parse(read('package.json')).version;
const page=renderManual(source,version);

test('手册、便携指引和公共原题同步，界面中的关键操作均可定位',()=>{
  const question=require('./common-bank.cjs').entries.find(e=>e.id===22).question;
  assert.ok(source.includes('> '+question));
  const portable=read('PORTABLE.md');
  assert.ok(portable.includes(version)&&portable.includes(question));
  const ui=read('index.html')+read('ui.js');
  for(const name of ['回到应用开发主线','只练核心题','查全部内容','找相近题','岗位与练习路线','看参考回答','改为我的问答','查看同题版本','通用模拟练习','复制为笔记','备考主题','启用筛选结果','停用筛选结果','编辑资料','仅手动输入问题','按需参考个人资料','前往面试','开始面试','发送','查看回答来源与详情',
    '试问一题','查看本地结果','新建项目卡','确认保存并试问','预览粘贴内容','确认导入','新话题',
    '按当前设置重答','双方已同意，开始录音','仅录音，关闭本场云端转写','改字后提问','用这段提问',
    '口音重听本句','仅识别题干','移除','结束面试','播放 30 秒','导出本场问答 TXT','导出本场复盘包',
    '导出本场录音','打开原始录音文件夹','删除本场录制','存为我的问答','选作我的口述','查看同题讲稿','本卡讲稿','备份资料','恢复为新人物']){
    assert.ok(ui.includes(name)&&source.includes(name)&&page.includes(name),name);
  }
  assert.ok(page.includes('<ol start="5">'));
  assert.equal((page.match(/<table>/g)||[]).length,(source.match(/^\| --- \|/gm)||[]).length);
  assert.throws(()=>renderManual(source,'future'));
});

test('离线手册目录、搜索、清空、无结果和全册打印入口可用，无第三方资源',()=>{
  assert.doesNotMatch(page,/(?:src|href)\s*=\s*["'](?!#)|fetch\(|@import|url\(|localStorage/iu);
  const nodes=new Map(['print','tools','find','status','empty'].map(id=>[id,{hidden:true}]));
  const sections=[...page.matchAll(/<section id="(s\d+)">([\s\S]*?)<\/section>/g)];
  assert.equal(sections.length,10);
  for(const [,id,body] of sections)nodes.set(id,{textContent:body.replace(/<[^>]+>/g,''),hidden:false});
  const links=[...page.matchAll(/href="(#s\d+)"/g)].map(m=>({hash:m[1]}));
  assert.deepEqual(links.map(l=>l.hash),sections.map(m=>'#'+m[1]));
  let search,printed=false;
  const field=nodes.get('find');
  field.addEventListener=(event,fn)=>{assert.equal(event,'input');search=fn;};
  const document={getElementById:id=>nodes.get(id),querySelectorAll:()=>links};
  vm.runInNewContext(page.match(/<script>([\s\S]*?)<\/script>/)[1],{document,window:{print(){printed=true;}}});
  assert.equal(nodes.get('tools').hidden,false);
  for(const [value,id] of [['导出本场问答 TXT','s09'],['kv cache','s01'],['转写中断','s10']]){
    field.value=value;search();
    assert.equal(nodes.get(id).hidden,false);
    assert.equal(nodes.get('empty').hidden,true);
    assert.ok(links.some(l=>l.hidden));
  }
  field.value='未匹配的虚构测试输入';search();
  assert.equal(nodes.get('empty').hidden,false);
  field.value='';search();assert.ok(links.every(l=>!l.hidden&&!nodes.get(l.hash.slice(1)).hidden));
  nodes.get('print').onclick();assert.ok(printed);
  assert.match(page,/@media print[\s\S]*section\[hidden\]\{display:block!important/);
  const escaped=renderManual(source+'\n\n<script>danger</script>',version);
  assert.ok(escaped.includes('&lt;script&gt;danger&lt;/script&gt;'));
});
