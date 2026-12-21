'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {verifyWindowsExecutable}=require('./portable-check.cjs');

test('便携包拒绝截短的程序，即使生成清单时文件已经不完整',t=>{
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'hm-package-read-'));
  const file=path.join(temporary,'test-header.bin');
  t.after(()=>{if(fs.existsSync(file))fs.unlinkSync(file);fs.rmdirSync(temporary);});
  const bytes=Buffer.alloc(1024);
  bytes.write('MZ');bytes.writeUInt32LE(128,60);bytes.write('PE',128);
  bytes.writeUInt16LE(0x8664,132);bytes.writeUInt16LE(1,134);bytes.writeUInt16LE(240,148);
  bytes.writeUInt16LE(0x20b,152);
  const section=152+240;
  bytes.writeUInt32LE(512,section+16);bytes.writeUInt32LE(512,section+20);
  fs.writeFileSync(file,bytes.subarray(0,1023));
  assert.throws(()=>verifyWindowsExecutable(file),/Truncated Windows executable/);
  fs.writeFileSync(file,bytes);
  assert.doesNotThrow(()=>verifyWindowsExecutable(file));
  fs.writeFileSync(file,Buffer.alloc(12));
  assert.throws(()=>verifyWindowsExecutable(file),/header/);
  if(process.platform==='win32'&&process.arch==='x64')verifyWindowsExecutable(require('electron'));
});
