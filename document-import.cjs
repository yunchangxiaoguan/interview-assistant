'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_CHARS = 200000;

function validateZipSize(buffer) {
  // DOCX is a ZIP container; bound advertised expansion before handing it to the parser.
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) if (buffer.readUInt32LE(i) === 0x06054b50 && i + 22 + buffer.readUInt16LE(i + 20) === buffer.length) { end = i; break; }
  if (end < 0) throw new Error('DOCX不是完整的ZIP文档');
  const entries = buffer.readUInt16LE(end + 10), directorySize = buffer.readUInt32LE(end + 12), start = buffer.readUInt32LE(end + 16);
  if (buffer.readUInt16LE(end + 4) || buffer.readUInt16LE(end + 6) || entries === 65535 || entries > 2000 || start + directorySize > end) throw new Error('DOCX压缩结构或规模不受支持');
  let offset = start, expanded = 0;
  for (let n = 0; n < entries; n++) {
    if (offset + 46 > end || buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error('DOCX目录损坏');
    if (buffer.readUInt16LE(offset + 8) & 1) throw new Error('不支持加密DOCX');
    expanded += buffer.readUInt32LE(offset + 24);
    if (expanded > 40 * 1024 * 1024) throw new Error('DOCX解压内容超过40MB上限');
    offset += 46 + buffer.readUInt16LE(offset + 28) + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
    if (offset > start + directorySize) throw new Error('DOCX目录损坏');
  }
  if (offset !== start + directorySize) throw new Error('DOCX目录损坏');
}

async function extractDocument(filePath) {
  if (typeof filePath !== 'string' || !filePath || filePath.includes('\0')) throw new Error('请选择本地文件');
  const extension = path.extname(filePath).toLowerCase();
  if (!['.txt', '.md', '.docx', '.pdf'].includes(extension)) throw new Error('支持TXT、Markdown、DOCX和文本PDF；不支持DOC或DOCM');
  const handle = await fs.open(filePath, 'r');
  let buffer;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_BYTES) throw new Error('文档须非空且不超过10MB');
    // Bounded read also protects against the file growing between stat and read.
    buffer = Buffer.alloc(stat.size + 1);
    let read = 0;
    while (read < buffer.length) { const result = await handle.read(buffer, read, buffer.length - read, null); if (!result.bytesRead) break; read += result.bytesRead; }
    if (read !== stat.size) throw new Error('读取期间文件发生变化，请重试');
    buffer = buffer.subarray(0, read);
  } finally { await handle.close(); }
  let content;
  if (extension === '.txt' || extension === '.md') {
    try {
      const utf16 = buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe;
      content = new TextDecoder(utf16 ? 'utf-16le' : 'utf-8', { fatal: true }).decode(buffer);
    } catch { throw new Error('文本编码不支持，请另存为UTF-8或带BOM的UTF-16LE'); }
  } else if (extension === '.docx') {
    validateZipSize(buffer);
    const mammoth = require('mammoth');
    // mammoth 1.13 raw-text reader defaults to external-file access disabled; it takes only the input argument.
    try { content = (await mammoth.extractRawText({ buffer })).value; }
    catch { throw new Error('DOCX解析失败，请检查文件是否损坏或受密码保护'); }
  } else {
    if (!buffer.subarray(0, 1024).includes(Buffer.from('%PDF-'))) throw new Error('PDF文件头不正确');
    const { PDFParse } = require('pdf-parse');
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      // Joining actual page text excludes pdf-parse's page-number separator from empty-document detection.
      content = result.pages.map(page => page.text).join('\n\n');
    } catch { throw new Error('PDF解析失败，可能已加密或损坏；请提供可复制文字的PDF'); }
    finally { await parser.destroy(); }
    if (!content.trim()) throw new Error('PDF没有可提取文字，可能是扫描件；当前未启用OCR，请先转为文本');
  }
  if (typeof content !== 'string' || !content.trim()) throw new Error('文档没有可提取文字');
  if (content.includes('\0')) throw new Error('文档含有不支持的空字符');
  if (content.length > MAX_CHARS) throw new Error('提取文字超过20万字符，请拆分文档');
  return { title: path.basename(filePath, path.extname(filePath)), text: content, format: extension === '.md' ? 'md' : 'txt', sourceName: path.basename(filePath), sourceFormat: extension.slice(1) };
}
module.exports = { extractDocument, MAX_BYTES, MAX_CHARS };
