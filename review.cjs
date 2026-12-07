'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const JSZip = require('jszip');

const sources = ['system', 'mic'];
const rate = 16000;
const samplesPerMs = rate / 1000;
const clipMs = 30_000;
const maxMs = Math.floor((0xffffffff - 44) / 32);
const validTime = ms => Number.isFinite(ms) && ms >= 0 && ms <= maxMs;
const trackNames = {system:'系统声音',mic:'我的麦克风'};

function relativeTime(ms) {
  const minutes = String(Math.floor(ms / 60_000)).padStart(2,'0');
  const seconds = String(Math.floor(ms / 1000) % 60).padStart(2,'0');
  return minutes+':'+seconds+'.'+String(ms % 1000).padStart(3,'0');
}
function utf8Text(lines) {
  return '\uFEFF'+lines.join('\n').replace(/\r?\n/g,'\r\n')+'\r\n';
}
function questionSection(refs) {
  return ['提交给助手的问题与参考答案','参考答案由助手提供。',...refs.flatMap((ref,index)=>[
    '',(index+1)+'. 提交给助手的问题',ref.question,'助手参考答案',ref.answer || '（无内容）'
  ]),...(!refs.length?['本场没有已完成的助手问答。']:[])];
}
function transcriptText({started,lines,refs}) {
  const words = lines.filter(line=>line.text.trim());
  return utf8Text(['面试复盘逐字稿','场次开始 '+new Date(started).toLocaleString('zh-CN'),'','原话转写',
    '时间相对本场开始，发言归属按音源标注。',...words.map(line=>
      '['+relativeTime(line.ms)+'] '+(line.source==='mic'?'本人原话':'对方原话')+'（'+trackNames[line.source]+'） '+line.text),
    ...(!words.length?['本场没有已确认的转写。']:[]),'',...questionSection(refs)]);
}
async function writeQuestionExport(destination, refs) {
  const tmp = path.join(path.dirname(destination), '.review-'+randomUUID()+'.tmp');
  try {
    await fs.promises.writeFile(tmp,utf8Text(['面试问答记录','',...questionSection(refs)]),{flag:'wx',encoding:'utf8'});
    await fs.promises.rename(tmp,destination);
  } finally { await fs.promises.rm(tmp,{force:true}); }
}

function openReviews(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS review_session (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      started INTEGER NOT NULL, duration INTEGER, sources TEXT NOT NULL, interrupted INTEGER DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS review_owner ON review_session(owner, started);
    CREATE TABLE IF NOT EXISTS review_audio (
      session TEXT NOT NULL REFERENCES review_session(id) ON DELETE CASCADE,
      source TEXT NOT NULL, sample INTEGER NOT NULL, pcm BLOB NOT NULL, PRIMARY KEY(session,source,sample)
    );
    CREATE TABLE IF NOT EXISTS review_text (
      session TEXT NOT NULL REFERENCES review_session(id) ON DELETE CASCADE,
      source TEXT NOT NULL, segment TEXT NOT NULL, revision INTEGER NOT NULL, ms INTEGER NOT NULL,
      text TEXT NOT NULL, question INTEGER NOT NULL, PRIMARY KEY(session,source,segment)
    );
    CREATE TABLE IF NOT EXISTS review_event (
      session TEXT NOT NULL REFERENCES review_session(id) ON DELETE CASCADE, ms INTEGER NOT NULL, text TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS review_event_session ON review_event(session);
  `);
  const insertAudio = db.prepare('INSERT INTO review_audio VALUES(?,?,?,?)');
  const insertEvent = db.prepare('INSERT INTO review_event VALUES(?,?,?)');
  const insertText = db.prepare(`INSERT INTO review_text VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(session,source,segment) DO UPDATE SET revision=excluded.revision, text=excluded.text,
    ms=excluded.ms, question=excluded.question WHERE excluded.revision>review_text.revision`);
  let active;
  const exporting = new Set();
  function session(owner, id) {
    const row = db.prepare('SELECT * FROM review_session WHERE owner=? AND id=?').get(owner,id);
    if (!row) throw Error('未找到当前人物的录制场次');
    return row;
  }
  const readTrackEnd = db.prepare('SELECT sample+length(pcm)/2 AS samples FROM review_audio WHERE session=? AND source=? ORDER BY sample DESC LIMIT 1');
  const readTracks = id=>sources.flatMap(source=>{
    const row = readTrackEnd.get(id,source);
    return row ? [{source,samples:row.samples}] : [];
  });
  const readLines = db.prepare('SELECT source,ms,text,question FROM review_text WHERE session=? ORDER BY ms,rowid');
  const readEvents = db.prepare('SELECT ms,text FROM review_event WHERE session=? ORDER BY ms,rowid');
  const readClip = db.prepare(`
    SELECT sample,pcm FROM review_audio WHERE session=? AND source=? AND sample<?
      AND sample>=COALESCE((SELECT MAX(sample) FROM review_audio WHERE session=? AND source=? AND sample<=?), ?)
    ORDER BY sample
  `);
  const lastTextTime = db.prepare('SELECT MAX(ms) AS ms FROM review_text WHERE session=?');
  const lastEventTime = db.prepare('SELECT MAX(ms) AS ms FROM review_event WHERE session=?');
  function durationFor(row, tracks) {
    return Math.ceil(Math.max(row.duration ?? 0, ...tracks.map(t=>t.samples/samplesPerMs),
      lastTextTime.get(row.id).ms ?? 0, lastEventTime.get(row.id).ms ?? 0));
  }
  function detail(owner, id) {
    const row = session(owner,id), tracks = readTracks(id);
    return {started:row.started,duration:durationFor(row,tracks),interrupted:row.duration===null || !!row.interrupted,
      selected:JSON.parse(row.sources),tracks:tracks.map(t=>t.source),lines:readLines.all(id),events:readEvents.all(id)};
  }
  function flush(source) {
    const part = active.buffers.get(source);
    if (!part) return;
    insertAudio.run(active.id, source, part.start, Buffer.concat(part.frames));
    active.buffers.delete(source);
  }
  function closeQuiet(source) {
    const span=active.quiet.get(source);
    if (span && span.end-span.start>=2000) {
      const label=source==='system'?'系统声音':'麦克风';
      insertEvent.run(active.id,Math.round(span.start),label+'电平持续很低，约 '+((span.end-span.start)/1000).toFixed(1)+' 秒（可能是停顿）');
    }
    active.quiet.delete(source);
  }
  function finish(id, ms, interrupted = false) {
    if (!active || active.id !== id) return;
    const state = active;
    try {
      for (const source of state.sources) { flush(source); closeQuiet(source); }
      db.prepare('UPDATE review_session SET duration=?, interrupted=? WHERE id=?')
        .run(Math.ceil(Math.max(state.lastMs, validTime(ms) ? ms : 0)), Number(interrupted), id);
    } finally { active = null; }
  }
  return {
    begin({profileId, sessionId, selected}) {
      if (active || typeof sessionId !== 'string' || !/^[0-9a-f-]{36}$/i.test(sessionId) ||
          !Array.isArray(selected) || !selected.length || selected.length > 2 || selected.some(s=>!sources.includes(s))) throw Error('录制场次或音源无效');
      db.prepare('INSERT INTO review_session(id,owner,started,sources) VALUES(?,?,?,?)')
        .run(sessionId,profileId,Date.now(),JSON.stringify(selected));
      active = {id:sessionId,sources:selected,buffers:new Map(),ends:new Map(),quiet:new Map(),lastMs:0};
    },
    accept(v) {
      if (!active || !v || v.sessionId !== active.id || !validTime(v.ms)) return;
      const ms = Math.round(v.ms);
      if (v.kind === 'event' && typeof v.text === 'string' && v.text.length <= 500) {
        for (const source of active.sources) { flush(source); closeQuiet(source); }
        insertEvent.run(active.id,ms,v.text);
      } else if (!active.sources.includes(v.source)) return;
      else if (v.kind === 'text' && typeof v.segment === 'string' && v.segment.length <= 180 &&
          Number.isSafeInteger(v.revision) && typeof v.text === 'string' && v.text.length <= 32768) {
        insertText.run(active.id,v.source,v.segment,v.revision,ms,v.text,Number(v.question === true));
      } else if (v.kind === 'pcm' && v.data instanceof ArrayBuffer && v.data.byteLength > 0 &&
          v.data.byteLength <= 3200 && v.data.byteLength % 2 === 0) {
        const pcm = Buffer.from(v.data);
        const end = active.ends.get(v.source) ?? 0;
        const start = Math.max(end, Math.round(v.ms * 16));
        if (start + pcm.length / 2 > maxMs * 16) throw Error('录音超过 WAV 文件容量');
        if (start !== end || !v.quiet) closeQuiet(v.source);
        if (v.quiet) active.quiet.set(v.source,{start:active.quiet.get(v.source)?.start ?? start/16,end:(start+pcm.length/2)/16});
        let part = active.buffers.get(v.source);
        if (part && start !== end) { flush(v.source); part = null; }
        if (!part) { part = {start, frames:[]}; active.buffers.set(v.source,part); }
        part.frames.push(pcm);
        active.ends.set(v.source,start+pcm.length/2);
        active.lastMs = Math.max(active.lastMs,(start+pcm.length/2)/16);
        if (part.frames.length >= 10) flush(v.source);
      } else return;
      active.lastMs = Math.max(ms,active.lastMs);
    },
    finish,
    checkRemoval(owner) {
      if (db.prepare('SELECT id FROM review_session WHERE owner=?').all(owner).some(row=>active?.id===row.id || exporting.has(row.id))) throw Error('请等待录制或导出结束后再删除人物');
    },
    interrupt() { if (active) finish(active.id,active.lastMs,true); },
    list(owner) {
      return db.prepare('SELECT id,started,duration,interrupted FROM review_session WHERE owner=? ORDER BY started DESC').all(owner);
    },
    detail,
    clip(owner,id,source,ms) {
      if (!sources.includes(source) || !Number.isSafeInteger(ms) || !validTime(ms)) throw Error('录音音源或时间无效');
      const row = session(owner,id);
      if (active?.id === id) throw Error('请等待本场录制结束');
      const tracks = readTracks(id);
      if (!tracks.some(track=>track.source===source)) throw Error('该音源没有保存录音');
      const duration = durationFor(row,tracks);
      if (ms >= duration) throw Error('回听时间已超出录音范围');
      const from = ms*samplesPerMs, to = Math.min(duration,ms+clipMs)*samplesPerMs;
      const chunks = readClip.all(id,source,to,id,source,from,from).flatMap(({sample,pcm})=>{
        const first = Math.max(from,sample), last = Math.min(to,sample+pcm.length/2);
        return first < last ? [{sample:first-from,pcm:pcm.subarray((first-sample)*2,(last-sample)*2)}] : [];
      });
      const bytes = Buffer.concat([...wav(chunks,to-from)]);
      return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
    },
    remove(owner,id) {
      session(owner,id);
      if (exporting.has(id) || active?.id === id) throw Error('请等待本场录制或导出结束');
      db.prepare('DELETE FROM review_session WHERE owner=? AND id=?').run(owner,id);
    },
    async export(owner,id,destination,history) {
      session(owner,id);
      if (active?.id === id || exporting.has(id)) throw Error('本场仍在录制或导出');
      exporting.add(id);
      const tmp = path.join(path.dirname(destination), '.review-'+randomUUID()+'.tmp');
      try {
        const zip = new JSZip();
        const data = detail(owner,id);
        for (const source of data.tracks) {
          const chunks = db.prepare('SELECT sample,pcm FROM review_audio WHERE session=? AND source=? ORDER BY sample');
          zip.file(source+'.wav', Readable.from(wav(chunks.iterate(id,source),data.duration*samplesPerMs)));
        }
        data.refs = history.filter(h=>h.sessionId===id && h.profileId===owner).reverse()
          .map(h=>({question:h.question,answer:h.answer}));
        zip.file('逐字稿.txt',transcriptText(data));
        const html = fs.readFileSync(path.join(__dirname,'review-page.html'),'utf8')
          .replace('/*REVIEW_DATA*/',()=>JSON.stringify(data).replaceAll('<','\\u003c'));
        zip.file('index.html',html);
        await pipeline(zip.generateNodeStream({streamFiles:true,compression:'DEFLATE',compressionOptions:{level:1}}),
          fs.createWriteStream(tmp,{flags:'wx'}));
        await fs.promises.rename(tmp,destination);
      } finally { exporting.delete(id); await fs.promises.rm(tmp,{force:true}); }
    }
  };
}

function* wav(chunks, samples) {
  const bytes = samples*2, header = Buffer.alloc(44);
  header.write('RIFF'); header.writeUInt32LE(36+bytes,4); header.write('WAVEfmt ',8);
  header.writeUInt32LE(16,16); header.writeUInt16LE(1,20); header.writeUInt16LE(1,22);
  header.writeUInt32LE(rate,24); header.writeUInt32LE(rate*2,28); header.writeUInt16LE(2,32);
  header.writeUInt16LE(16,34); header.write('data',36); header.writeUInt32LE(bytes,40);
  yield header;
  const silence = Buffer.alloc(65536);
  let cursor = 0;
  function* pad(until) {
    while (cursor < until) {
      const count = Math.min(until-cursor,silence.length);
      yield silence.subarray(0,count); cursor+=count;
    }
  }
  for (const {sample,pcm} of chunks) {
    yield* pad(sample*2); yield Buffer.from(pcm); cursor+=pcm.length;
  }
  yield* pad(bytes);
}
module.exports = {openReviews,writeQuestionExport};
