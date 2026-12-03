'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { crc32 } = require('node:zlib');
const { extractDocument, MAX_BYTES, MAX_CHARS } = require('./document-import.cjs');
async function fixture(t, name, data) { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'interview-import-')); t.after(() => fs.rm(dir, { recursive: true, force: true })); const file = path.join(dir, name); await fs.writeFile(file, data); return file; }
function zip(files) {
  const locals = [], central = []; let offset = 0;
  for (const [name, value] of Object.entries(files)) {
    const n = Buffer.from(name), b = Buffer.from(value), crc = crc32(b), local = Buffer.alloc(30), entry = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt32LE(crc, 14); local.writeUInt32LE(b.length, 18); local.writeUInt32LE(b.length, 22); local.writeUInt16LE(n.length, 26);
    entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt32LE(crc, 16); entry.writeUInt32LE(b.length, 20); entry.writeUInt32LE(b.length, 24); entry.writeUInt16LE(n.length, 28); entry.writeUInt32LE(offset, 42);
    locals.push(local, n, b); central.push(entry, n); offset += local.length + n.length + b.length;
  }
  const c = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(c.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, c, end]);
}
function docx(content) { return zip({
  '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  '_rels/.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  'word/document.xml': `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${content}</w:t></w:r></w:p></w:body></w:document>`
}); }
function pdf(content) {
  const stream = content ? `BT /F1 12 Tf 72 720 Td (${content}) Tj ET` : '';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
  let body = '%PDF-1.4\n', offsets = [0];
  objects.forEach((obj, i) => { offsets.push(Buffer.byteLength(body)); body += `${i + 1} 0 obj\n${obj}\nendobj\n`; });
  const xref = Buffer.byteLength(body); body += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body);
}
test('local UTF-8 Markdown and BOM UTF-16 text preserve content', async t => {
  const file = await fixture(t, '笔记.md', '# 合成资料\nRedis 7 不等于 Redis 6');
  const data = await extractDocument(file); assert.equal(data.format, 'md'); assert.equal(data.sourceName, '笔记.md'); assert.match(data.text, /不等于/);
  const utf16 = await fixture(t, 'utf16.txt', Buffer.concat([Buffer.from([255, 254]), Buffer.from('合成文字', 'utf16le')]));
  assert.equal((await extractDocument(utf16)).text, '合成文字');
});
test('real mammoth extraction reads a synthetic DOCX without executing content', async t => {
  const file = await fixture(t, '合成.docx', docx('合成项目资料：技术版本7'));
  const result = await extractDocument(file); assert.match(result.text, /合成项目资料/); assert.equal(result.format, 'txt'); assert.equal(result.sourceFormat, 'docx');
});
test('real pdf-parse extracts text and rejects empty/scanned-like PDF', async t => {
  const file = await fixture(t, 'synthetic.pdf', pdf('Synthetic interview knowledge version 7'));
  assert.match((await extractDocument(file)).text, /knowledge version 7/);
  const empty = await fixture(t, 'empty.pdf', pdf(''));
  await assert.rejects(extractDocument(empty), /扫描件|没有可提取文字/);
});
test('rejects unsupported, invalid encoding, oversized and malformed documents', async t => {
  await assert.rejects(extractDocument(await fixture(t, 'macro.docm', 'data')), /不支持DOC/);
  await assert.rejects(extractDocument(await fixture(t, 'bad.txt', Buffer.from([0xff, 0xfe, 0xff]))), /编码/);
  await assert.rejects(extractDocument(await fixture(t, 'long.md', 'a'.repeat(MAX_CHARS + 1))), /20万/);
  await assert.rejects(extractDocument(await fixture(t, 'large.txt', Buffer.alloc(MAX_BYTES + 1, 65))), /10MB/);
  await assert.rejects(extractDocument(await fixture(t, 'bad.docx', 'not a zip')), /ZIP/);
  const expanded = docx('small'); const directory = expanded.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])); expanded.writeUInt32LE(40 * 1024 * 1024 + 1, directory + 24);
  await assert.rejects(extractDocument(await fixture(t, 'expanded.docx', expanded)), /解压内容超过/);
  await assert.rejects(extractDocument(await fixture(t, 'bad.pdf', 'not a pdf')), /文件头/);
});
