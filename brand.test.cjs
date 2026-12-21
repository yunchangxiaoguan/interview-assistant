'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
const {profilePath}=require('./profile-path.cjs');
const pkg=require('./package.json'), {SOURCE_FILES}=require('./package-portable.cjs');
test('云长 AI 继续使用原来的 HM 资料，旧版本和离线目录各自独立',()=>{
 const root=path.resolve('synthetic-root');
 const old='Interview Assistant Local',normal='HM';
 for(const [profiles,want] of [[[],normal],[[normal],normal],[[old],old],[[old,normal],normal]]){
  const has=file=>profiles.some(dir=>file===path.join(root,dir,'knowledge.sqlite'));
  assert.equal(profilePath(root,false,has),path.join(root,want));
  assert.equal(profilePath(root,true,()=>assert.fail('不得探测普通库')),path.join(root,'HM-Offline-Practice'));
 }
});
test('产品名、启动器、三款本地原图、版本与离线资料格式保持一致',()=>{
 const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
 assert.equal(pkg.productName,'云长 AI');
 assert.equal(pkg.version,require('./package-lock.json').packages[''].version);
 for(const f of ['app-icon.svg','brand-hero.svg','assistant-avatar.svg']){
  assert.ok(SOURCE_FILES.includes(f)&&read('index.html').includes('src="'+f+'"'));
  assert.doesNotMatch(read(f),/<script|<foreignObject|href=|onload=|url\((?!#)/i);
 }
 for(const f of ['app-icon_64.png','favicon.ico','profile-path.cjs'])assert.ok(SOURCE_FILES.includes(f));
 for(const f of ['Check-Services.cmd','hm-launch.cjs','README-student.md','PORTABLE.md'])assert.ok(read(f).includes(pkg.productName+'.exe'),f);
 const {html}=require('./planning/interview-bank/export-practice.cjs');
 assert.match(html,/const format='HM-口答练习-1'/);
 assert.ok(html.includes('云长 AI')&&!html.includes('__BRAND_ICON__'));
});
test('发布包使用 UTF-8 文件名和启动脚本',()=>{
 const source=fs.readFileSync(path.join(__dirname,'package-portable.cjs'),'utf8');
 assert.ok(source.includes('[Text.Encoding]::UTF8'));
 assert.ok(source.includes('chcp 65001')&&source.includes('%~dp0launcher.cjs'));
});
