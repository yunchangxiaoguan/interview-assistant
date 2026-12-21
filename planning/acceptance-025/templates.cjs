'use strict';
// Only invented text goes here. Each inner array is a PDF page, each item a separate text run.
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { extractDocument } = require('../../document-import.cjs');
const fixtures = {
  numbered: [[
    '项目经历',
    '项目一：风铃图书检索系统 2024.01-2024.06',
    '项目背景：为读者提供馆藏查询。',
    '技术栈：Python、Redis',
    '负责内容：',
    '1. 实现书目检索接口，',
    '并对多版本书号去重。',
  ], [
    '2. 维护查询缓存和失效策略。',
    '项目成果：团队在固定测试集上将召回率从70%提升至82%。',
    '我没有负责模型训练。',
    '项目二：纸船工单平台 2023.02-2023.11',
    '项目描述：提供工单转派。',
    '个人职责：我负责异常工单分流。',
    '技术选型：PostgreSQL',
  ]],
  dated: [[
    '项目经验',
    '2024.03-2024.08 云雀票务系统',
    '项目背景：解决活动验票拥堵。',
    '核心职责：我负责票码校验和重复核销拦截。',
    '技术方案：使用Redis保存核销状态。',
    '项目成果：团队压测记录的平均响应时间为125毫秒。',
    '教育经历',
    '2018.09-2022.06 虚构学院',
  ]],
  nested: [[
    '项目名称：星桥·场馆排班平台（简称摆渡）',
    '业务场景：协调多场馆预约。',
    '工作内容：',
    '◆ 模块一（时段匹配）：',
    '▪ 场地可用时段与人员约束。',
    '▪ 维护跨馆日历映射，',
  ], [
    '并核对过期时段。',
    '◆ 模块二（冲突预警）：',
    '● 我负责校验重复预约。',
    '● 由运营组负责公布排期。',
    '→ 计划将空闲率降至5%。',
  ]],
  ambiguous: [[
    '项目经历',
    '项目名称：橡果天气助手',
    '项目名称：斑马绘图工具',
    '核心职责：我负责数据格式转换。',
    '项目指标：团队记录成功率为97%。',
  ]],
  detached: [[
    '专业技能',
    '熟悉Python、Redis。',
    '团队目标：准确率达到99%。',
    '我没有参与训练。',
  ]],
  blank: [[]],
};

// Minimal uncompressed Type0 PDF. An explicit Unicode map keeps the test independent of OS fonts.
function buildPdf(pages) {
  const hex = s => Buffer.from(s, 'utf16le').swap16().toString('hex').toUpperCase();
  const stream = s => '<< /Length ' + Buffer.byteLength(s) + ' >>\nstream\n' + s + '\nendstream';
  const chars = [...new Set(pages.flat().join(''))];
  const cmap = [
    '/CIDInit /ProcSet findresource begin 12 dict begin begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Synthetic-UCS def /CMapType 2 def',
    '1 begincodespacerange <0000> <FFFF> endcodespacerange',
  ];
  for (let i = 0; i < chars.length; i += 100) {
    const batch = chars.slice(i, i + 100);
    cmap.push(batch.length + ' beginbfchar', ...batch.map(c => '<' + hex(c) + '> <' + hex(c) + '>'), 'endbfchar');
  }
  cmap.push('endcmap CMapName currentdict /CMap defineresource pop end end');
  const pageRefs = pages.map((_, i) => (6 + 2 * i) + ' 0 R').join(' ');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' + pageRefs + '] /Count ' + pages.length + ' >>',
    '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /Identity-H /DescendantFonts [4 0 R] /ToUnicode 5 0 R >>',
    '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor << /Type /FontDescriptor /FontName /STSong-Light /Flags 4 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 900 /Descent -200 /CapHeight 700 /StemV 80 >> >>',
    stream(cmap.join('\n')),
  ];
  for (const page of pages) {
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ' + (objects.length + 2) + ' 0 R >>');
    objects.push(stream(page.map((s, i) => 'BT /F1 11 Tf 1 0 0 1 45 ' + (790 - i * 20) + ' Tm <' + hex(s) + '> Tj ET').join('\n')));
  }
  let pdf = '%PDF-1.7\n';
  const offsets = [];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += offsets.length + ' 0 obj\n' + obj + '\nendobj\n';
  }
  const xref = Buffer.byteLength(pdf);
  pdf += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
  for (const offset of offsets) pdf += String(offset).padStart(10, '0') + ' 00000 n \n';
  return Buffer.from(pdf + 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
}

async function readFixture(id) {
  assert.ok(Object.hasOwn(fixtures, id));
  const root = path.resolve(__dirname, '../../artifacts');
  await fs.mkdir(root, { recursive: true });
  const dir = await fs.mkdtemp(path.join(root, 'synthetic-pdf-'));
  const file = path.join(dir, id + '.pdf');
  try {
    await fs.writeFile(file, buildPdf(fixtures[id]), { flag: 'wx' });
    const document = await extractDocument(file);
    assert.equal(document.sourceFormat, 'pdf');
    assert.equal(document.text.replace(/\s/g, ''), fixtures[id].flat().join('').replace(/\s/g, ''));
    return document.text;
  } finally {
    await fs.unlink(file);
    await fs.rmdir(dir);
  }
}

module.exports = { fixtures, buildPdf, readFixture };
if (require.main === module) (async () => {
  const inspect = process.argv.includes('--extract-only') ? null : (await import('../../resume-evidence.js')).inspectResume;
  for (const id of Object.keys(fixtures).filter(id => id !== 'blank')) {
    const text = await readFixture(id);
    console.log(id, JSON.stringify(inspect ? inspect(text) : text));
  }
  await assert.rejects(readFixture('blank'), /没有可提取文字/);
  console.log('blank rejected');
})().catch(error => { console.error(error); process.exitCode = 1; });
