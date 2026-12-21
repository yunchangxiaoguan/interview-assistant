'use strict';
// The portable README and the browser guide share one source. Only the markup used by this guide is accepted.
const fs = require('node:fs');
const path = require('node:path');

const esc = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const inline = value => esc(value).replace(/`([^`]+)`/gu,'<code>$1</code>').replace(/\*\*([^*]+)\*\*/gu,'<strong>$1</strong>');
const cells = line => line.slice(1,-1).split('|').map(s=>s.trim());

function renderContent(lines) {
  const out=[];
  for(let i=0;i<lines.length;){
    const line=lines[i++];
    if(!line) continue;
    if(line.startsWith('### ')) out.push('<h3>'+inline(line.slice(4))+'</h3>');
    else if(line.startsWith('|')){
      const head=cells(line), divider=cells(lines[i++]||'');
      if(divider.length!==head.length||!divider.every(c=>c==='---')) throw Error('Invalid table: '+line);
      out.push('<div class="wrap"><table><thead><tr>'+head.map(c=>'<th scope="col">'+inline(c)+'</th>').join('')+'</tr></thead><tbody>');
      while(lines[i]?.startsWith('|')){
        const row=cells(lines[i++]);
        if(row.length!==head.length) throw Error('Wrong number of cells');
        out.push('<tr>'+row.map(c=>'<td>'+inline(c)+'</td>').join('')+'</tr>');
      }
      out.push('</tbody></table></div>');
    } else if(line.startsWith('> ')){
      const block=[line.slice(2)];
      while(lines[i]?.startsWith('> ')) block.push(lines[i++].slice(2));
      out.push('<blockquote>'+block.map(inline).join('<br>')+'</blockquote>');
    } else if(/^(?:\d+\. |- )/.test(line)){
      const ordered=line[0]!=='-',tag=ordered?'ol':'ul', prefix=ordered?/^\d+\. /:/^- /;
      out.push('<'+tag+(ordered?' start="'+parseInt(line,10)+'"':'')+'>');
      i--;
      while(prefix.test(lines[i]))out.push('<li>'+inline(lines[i++].replace(prefix,''))+'</li>');
      out.push('</'+tag+'>');
    } else out.push('<p'+(line.startsWith('**')?' class="note"':'')+'>'+inline(line)+'</p>');
  }
  return out.join('\n');
}

function renderManual(markdown,version){
  const [intro,...parts]=markdown.trim().replace(/\r/g,'').split(/^## /m);
  const [heading,...lead]=intro.trim().split('\n');
  if(heading!=='# 云长 AI 学生操作手册 · Windows '+version||!parts.length)throw Error('Update README-student.md for '+version);
  const links=[],chapters=[];
  for(const part of parts){
    const [title,...lines]=part.split('\n'),num=title.slice(0,2),name=esc(title.slice(3));
    if(num!==String(chapters.length+1).padStart(2,'0'))throw Error('Check chapter order');
    links.push('<a href="#s'+num+'"><b>'+num+'</b>'+name+'</a>');
    chapters.push('<section id="s'+num+'"><h2><span>'+num+'</span>'+name+'</h2>'+renderContent(lines)+'</section>');
  }
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${esc(heading.slice(2))}</title>
<style>
*{box-sizing:border-box}body{background:#f5f7f4;color:#182724;margin:0;font:16px/1.8 "Segoe UI","Microsoft YaHei",sans-serif;overflow-wrap:anywhere}
main{max-width:1210px;margin:auto;padding:30px 28px 70px;display:grid;grid-template-columns:265px minmax(0,1fr);gap:26px}aside{position:sticky;top:20px;align-self:start;max-height:calc(100vh - 40px);overflow:auto;padding:6px}article{min-width:0}
.brand{display:flex;align-items:center;gap:12px;font-size:19px;font-weight:700;margin-bottom:20px}.brand svg{width:42px;height:42px}
a{color:#145c46;text-decoration:none}a:hover{text-decoration:underline}a:focus-visible,input:focus-visible,button:focus-visible{outline:3px solid #198860;outline-offset:2px}
input,button{max-width:100%;font:inherit;border-radius:9px;padding:8px 12px;border:1px solid #c7d7cd;background:white;color:#145c46}input{width:100%}button{cursor:pointer}
nav{margin:10px 0 18px}nav a{display:block;font-size:14px;color:#23473d;padding:8px 4px;line-height:1.6}nav b{margin-right:10px;color:#155c46;font-variant-numeric:tabular-nums}
header,section{border-radius:16px;padding:26px 34px;background:white;border:1px solid #d7e3db;margin-bottom:18px;scroll-margin-top:18px}header{background:#113f33;color:white;border:0}header p{color:#e6f2e9;margin:.6em 0}header strong{font-size:14px;letter-spacing:.05em;color:#f4cf88}
h1,h2,h3{line-height:1.45;margin:0 0 .65em}h1{font-size:32px;margin:8px 0}h2{font-size:23px;color:#133c31}h2 span{color:#145c46;margin-right:14px}h3{font-size:18px;margin-top:1.35em}p{margin:.8em 0}
li{padding-left:.35em;margin:8px 0}li::marker{font-weight:700;color:#145c46}ul,ol{padding-left:1.55em}blockquote,.note{border-left:4px solid #145c46;background:#edf6ef;padding:14px 18px;margin:18px 0;border-radius:0 9px 9px 0}blockquote{font-weight:600;color:#173d32}.note{border-color:#d18b23;background:#fff7e7;color:#64430d}section>:last-child{margin-bottom:0}
table{width:100%;border-collapse:collapse;line-height:1.7;font-size:15px}th,td{padding:11px 13px;vertical-align:top;text-align:left;border:1px solid #dbe4ef}th{background:#eef4ee;color:#145c46}td:first-child{width:26%;font-weight:600}tbody tr:nth-child(even){background:#f8fafc}code{background:#f1f5f3;color:#15513f;padding:.14em .3em;border-radius:4px;font: .94em Consolas,monospace}
[hidden]{display:none!important}#status{font-size:14px;color:#51667d}#status:empty{display:none}footer{display:flex;justify-content:space-between;font-size:14px;color:#476287}
@media(max-width:880px){main{display:block;padding:16px}aside{position:static;max-height:none;padding:3px 2px 16px}nav{display:grid;grid-template-columns:1fr 1fr;gap:2px 12px}.brand{margin-bottom:10px}header,section{padding:18px}h2{font-size:21px}h1{font-size:27px}th,td{padding:8px}table{font-size:14px}body{font-size:15px}aside button{font-size:14px}}
@media(max-width:480px){main{padding:10px}header,section{padding:15px}nav a{font-size:13px}nav b{margin-right:5px}th,td{padding:6px}h2 span{margin-right:8px}}
@page{margin:16mm 14mm}
@media print{aside,footer,#empty{display:none!important}body{background:white;font-size:11pt;line-height:1.6}main{display:block;padding:0}header,section,section[hidden]{display:block!important;background:white;border:0;padding:0;color:black}header p,header strong{color:black}h1,h2,h3{break-after:avoid}li,tr,blockquote,.note{break-inside:avoid}table{font-size:10pt}th,td{padding:5pt}h2{border-top:2px solid #174ed1;padding-top:8pt;font-size:16pt}h1{font-size:22pt}}
</style></head>
<body id="top"><main><aside><div class="brand">${fs.readFileSync(path.join(__dirname,'app-icon.svg'),'utf8').replace('<svg ','<svg aria-hidden="true" ')}<span>云长 AI · 学生手册</span></div>
<div id="tools" hidden><input id="find" type="search" placeholder="搜索操作，例如 导出" aria-label="搜索章节和正文" autocomplete="off"><p id="status" role="status"></p></div>
<nav aria-label="章节目录">${links.join('\n')}</nav>
<button id="print" type="button" hidden>打印全册 / 保存 PDF</button></aside>
<article><header><strong>云长 AI　/　你的 AI 面试实战伙伴　·　Windows x64　·　${esc(version)}　/　内部验收版</strong><h1>从第一道题到整场复盘</h1>${renderContent(lead)}</header>
<p id="empty" hidden>没有匹配的章节。试试“录音”“导出”或“密钥”，也可清空搜索框查看全部。</p>
${chapters.join('\n')}
<footer><span>云长 AI　·　Windows ${esc(version)}</span><a href="#top">回到目录 ↑</a></footer></article></main>
<script>
const get=id=>document.getElementById(id),field=get('find'),links=Array.from(document.querySelectorAll('nav a'));
const clean=s=>s.toLowerCase().replace(/\\s+/g,'');
function filter(){
 const key=clean(field.value); let count=0;
 for(const link of links){
  const section=get(link.hash.slice(1));
  const match=clean(section.textContent).includes(key);
  section.hidden=link.hidden=!match;
  if(match)count++;
 }
 get('empty').hidden=count!==0;
 get('status').textContent=key?'找到 '+count+' 个章节':'';
}
get('tools').hidden=get('print').hidden=false;
field.addEventListener('input',filter);
get('print').onclick=()=>window.print();
</script></body></html>
`;
}
function writeGuide(root,destination) {
  const version=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version;
  fs.writeFileSync(destination,renderManual(fs.readFileSync(path.join(root,'README-student.md'),'utf8'),version),'utf8');
}
if(require.main===module) {
  const dir=path.join(__dirname,'artifacts');
  fs.mkdirSync(dir,{recursive:true});
  writeGuide(__dirname,path.join(dir,'云长 AI-操作手册.html'));
}
module.exports={renderManual,writeGuide};
