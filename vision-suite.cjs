'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createCanvas } = require('@napi-rs/canvas');
const { buildMessages, streamAnswer } = require('./providers.cjs');
const MODEL = 'qwen3.8-omni-flash';

function verifiedConfig() {
  const u = new URL(process.env.DASHSCOPE_BASE_URL || '');
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.search || u.hash ||
    !/^ws-[a-z0-9]+\.cn-beijing\.maas\.aliyuncs\.com$/.test(u.hostname))
    throw new Error('Only verified Beijing workspace HTTPS domain is permitted.');
  if (!process.env.DASHSCOPE_API_KEY) throw new Error('DASHSCOPE_API_KEY is missing.');
  return { baseURL: u.href.replace(/\/$/, ''), apiKey: process.env.DASHSCOPE_API_KEY, model: MODEL };
}

function page(title, lines) {
  const canvas = createCanvas(1200, 820), c = canvas.getContext('2d');
  c.fillStyle = '#ffffff'; c.fillRect(0, 0, 1200, 820);
  c.fillStyle = '#142438'; c.font = 'bold 38px Arial'; c.fillText(title, 50, 70);
  c.fillStyle = '#111111'; c.font = '30px "Courier New"';
  lines.forEach((line, i) => c.fillText(line, 50, 145 + i * 52));
  return canvas.toBuffer('image/png');
}
function chart() {
  const canvas = createCanvas(1200, 820), c = canvas.getContext('2d');
  c.fillStyle = '#ffffff'; c.fillRect(0, 0, 1200, 820);
  c.fillStyle = '#142438'; c.font = 'bold 38px Arial'; c.fillText('Units sold by category', 50, 65);
  c.font = '26px Arial';
  c.fillText('Question: Highest category? Total units? B minus C?', 50, 120);
  c.strokeStyle = '#596579'; c.lineWidth = 2; c.beginPath(); c.moveTo(140, 200); c.lineTo(140, 680); c.lineTo(1100, 680); c.stroke();
  for (let n = 0; n <= 20; n += 5) {
    const y = 680 - n * 20; c.fillStyle = '#334155'; c.fillText(String(n), 90, y + 8);
    c.strokeStyle = '#dde3eb'; c.beginPath(); c.moveTo(141, y); c.lineTo(1100, y); c.stroke();
  }
  [['A', 12], ['B', 20], ['C', 8]].forEach(([label, value], i) => {
    const x = 250 + i * 290; c.fillStyle = ['#4f46e5', '#0891b2', '#d97706'][i];
    c.fillRect(x, 680 - value * 20, 150, value * 20);
    c.fillStyle = '#142438'; c.font = 'bold 30px Arial'; c.fillText(String(value), x + 55, 660 - value * 20); c.fillText(label, x + 60, 730);
  });
  return canvas.toBuffer('image/png');
}
function generateCases(directory = path.join(__dirname, 'artifacts', 'vision-suite')) {
  fs.mkdirSync(directory, { recursive: true });
  const cases = [
    { id: 'python-indentation', expected: { output: [1, 3, 3, 9] }, question: '请准确读取图片里的Python代码，保留缩进关系，写出print的输出并简要解释。',
      images: [page('Python output question', ['def f():', '    out = []', '    for n in range(4):', '        if n % 2 == 0:', '            out.append(n + 1)', '        else:', '            out.append(n * 3)', '    return out', '', 'print(f())'])] },
    { id: 'bar-chart', expected: { highest: 'B', total: 40, differenceBMinusC: 12 }, question: '回答图中三个问题：最高的类别、三类合计、B减C。请列出读取到的各类数值。', images: [chart()] },
    { id: 'two-pages-order', expected: { pageOrder: [1, 2], intermediate: 9, final: 27 }, question: '这两张图片是一道连续题，按提供的图片顺序解答。请写出每一步和最终结果。',
      images: [page('Page 1 / 2', ['Start with x = 5.', '', 'Step 1: x = x + 4.', '', 'Continue on Page 2.']),
        page('Page 2 / 2', ['Step 2: x = x * 3.', '', 'Question: What is the final x?', '', 'Follow Page 1, then Page 2.'])] }
  ];
  return cases.map(item => ({ ...item, files: item.images.map((bytes, i) => {
    const file = path.join(directory, `${item.id}-${i + 1}.png`); fs.writeFileSync(file, bytes); return file;
  }), images: item.images.map(bytes => `data:image/png;base64,${bytes.toString('base64')}`) }));
}
function assess(id, answer) {
  const clean = answer.replace(/[*`]/g, '').replace(/[，、]/g, ',');
  if (id === 'python-indentation') return { correct: /\[\s*1\s*,\s*3\s*,\s*3\s*,\s*9\s*\]/.test(clean), criterion: 'Printed list is [1, 3, 3, 9].' };
  if (id === 'bar-chart') return { correct: /\bB\b/.test(clean) && /\b40\b/.test(clean) && /\b12\b/.test(clean) && /\b20\b/.test(clean) && /\b8\b/.test(clean), criterion: 'Answer names B and contains read values 12/20/8, total 40 and difference 12. Requires semantic review of raw answer.' };
  return { correct: /\b27\b/.test(clean) && /\b9\b/.test(clean), criterion: 'Intermediate 9, final 27, preserving page 1 then page 2; requires semantic review of raw answer.' };
}
async function run() {
  const directory = path.join(__dirname, 'artifacts', 'vision-suite');
  const cases = generateCases(directory);
  if (!process.argv.includes('--live')) { console.log(JSON.stringify({ generated: cases.map(c => ({ id: c.id, expected: c.expected, files: c.files })), cloudRequests: 0 }, null, 2)); return; }
  const config = verifiedConfig();
  const report = { date: new Date().toISOString(), model: MODEL, source: 'Locally generated synthetic images only',
    desktopCaptured: false, endpointClass: 'Verified Beijing workspace', latencyScope: 'From service request, excludes screenshot selection and reading time', results: [] };
  for (const item of cases) {
    const started = performance.now(); let firstChunkMs = null; let partial = '';
    const row = { id: item.id, expected: item.expected, files: item.files, question: item.question, imageCount: item.images.length };
    try {
      row.answer = await streamAnswer({ ...config, messages: buildMessages({ question: item.question, images: item.images }),
        onText: text => { firstChunkMs ??= performance.now() - started; partial += text; } });
      Object.assign(row, assess(item.id, row.answer), { status: 'completed' });
    } catch (error) { Object.assign(row, { status: 'failed', correct: false, error: error.message, partialAnswer: partial }); }
    row.firstChunkMs = firstChunkMs === null ? null : Math.round(firstChunkMs);
    row.completeMs = Math.round(performance.now() - started); report.results.push(row);
    fs.writeFileSync(path.join(directory, 'results.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ id: row.id, status: row.status, correct: row.correct, firstChunkMs: row.firstChunkMs, completeMs: row.completeMs }));
  }
  report.allPassedAutomatedCriteria = report.results.every(r => r.status === 'completed' && r.correct);
  fs.writeFileSync(path.join(directory, 'results.json'), JSON.stringify(report, null, 2));
  process.exitCode = report.allPassedAutomatedCriteria ? 0 : 1;
}
module.exports = { generateCases, verifiedConfig, assess, MODEL };
if (require.main === module) run().catch(error => { console.error(error.message); process.exitCode = 1; });
