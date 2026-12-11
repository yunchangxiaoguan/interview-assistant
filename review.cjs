'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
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
const originalWavName = /^(?:系统声音|我的麦克风)(?:-[0-9a-f-]{36})?\.wav$/i;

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

function fileDigest(file) {
  const stat = fs.lstatSync(file,{throwIfNoEntry:false});
  if (!stat?.isFile()) return null;
  const fd = fs.openSync(file,'r'), hash = createHash('sha256'), buffer = Buffer.allocUnsafe(65536);
  try {
    let count;
    while ((count = fs.readSync(fd,buffer,0,buffer.length,null))) hash.update(buffer.subarray(0,count));
    return hash.digest('hex');
  } finally { fs.closeSync(fd); }
}

function openReviews(db, dbPath) {
  const root = dbPath && dbPath !== ':memory:' ? path.join(path.dirname(path.resolve(dbPath)),'原始录音') : null;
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
    CREATE TABLE IF NOT EXISTS review_wav (
      session TEXT NOT NULL REFERENCES review_session(id) ON DELETE CASCADE,
      source TEXT NOT NULL, name TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(session,source)
    );
    CREATE TABLE IF NOT EXISTS review_wav_pending (
      session TEXT PRIMARY KEY REFERENCES review_session(id) ON DELETE CASCADE
    );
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
  function* clipChunks(id,source,from,to) {
    for (const {sample,pcm} of readClip.iterate(id,source,to,id,source,from,from)) {
      const first = Math.max(from,sample), last = Math.min(to,sample+pcm.length/2);
      if (first < last) yield {sample:first-from,pcm:Buffer.from(pcm.buffer,pcm.byteOffset+(first-sample)*2,(last-first)*2)};
    }
  }
  function* mixedChunks(id,samples) {
    // Read one second at a time. No SQLite cursor is held while waiting for disk I/O.
    for (let from=0; from<samples; from+=rate) {
      const to = Math.min(samples,from+rate);
      const mixed = Buffer.alloc((to-from)*2);
      for (const {sample,pcm} of clipChunks(id,'system',from,to)) mixed.set(pcm,sample*2);
      for (const {sample,pcm} of clipChunks(id,'mic',from,to)) {
        for (let i=0, offset=sample*2; i<pcm.length; i+=2, offset+=2) {
          const sum = mixed.readInt16LE(offset)+pcm.readInt16LE(i);
          mixed.writeInt16LE(Math.max(-32768,Math.min(32767,sum)),offset);
        }
      }
      yield {sample:from,pcm:mixed};
    }
  }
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
  const trackChunks = (id,source)=>db.prepare('SELECT sample,pcm FROM review_audio WHERE session=? AND source=? ORDER BY sample').iterate(id,source);
  const savedWav = db.prepare('SELECT * FROM review_wav WHERE session=? AND source=?');
  function recordingDir(row, create) {
    const key = createHash('sha256').update(JSON.stringify([row.owner,row.id])).digest('hex');
    const dir = path.join(root,key);
    for (const part of [root,dir]) {
      if (create) fs.mkdirSync(part,{recursive:true});
      const stat = fs.lstatSync(part,{throwIfNoEntry:false});
      if (!stat) return null;
      if (!stat.isDirectory()) throw Error('原始录音目录不可用，请检查本机文件夹。');
    }
    return dir;
  }
  function savedFile(dir, saved) {
    if (!saved) return null;
    if (!originalWavName.test(saved.name)) throw Error('录音文件名无效');
    return path.join(dir,saved.name);
  }
  function cleanStage(file,saved) {
    if (saved.digest.startsWith('pending:')) fs.rmSync(file+'.partial',{force:true});
  }
  function originalFiles(owner,id) {
    const row = session(owner,id);
    if (active?.id === id) throw Error('请等待本场录制结束');
    const tracks = readTracks(id);
    if (!root || !tracks.length) return [];
    const samples = durationFor(row,tracks)*samplesPerMs;
    const dir = recordingDir(row,true);
    return tracks.map(({source})=>{
      const saved = savedWav.get(id,source), previous = savedFile(dir,saved);
      const register = db.prepare('INSERT OR REPLACE INTO review_wav VALUES(?,?,?,?)');
      if (previous) {
        cleanStage(previous,saved);
        const digest = saved.digest.replace(/^pending:/,'');
        if (fileDigest(previous)===digest) {
          if (saved.digest!==digest) register.run(id,source,saved.name,digest);
          return previous;
        }
      }
      let name = trackNames[source]+'.wav';
      if ([name,name+'.partial'].some(entry=>fs.lstatSync(path.join(dir,entry),{throwIfNoEntry:false}))) {
        name = trackNames[source]+'-'+randomUUID()+'.wav';
      }
      const file = path.join(dir,name), tmp = file+'.partial', hash = createHash('sha256');
      register.run(id,source,name,'pending:');
      const fd = fs.openSync(tmp,'wx');
      let digest;
      try {
        try {
          for (const part of wav(trackChunks(id,source),samples)) {
            fs.writeFileSync(fd,part);
            hash.update(part);
          }
          fs.fsyncSync(fd);
        } finally { fs.closeSync(fd); }
        digest = hash.digest('hex');
        register.run(id,source,name,'pending:'+digest);
        try { fs.linkSync(tmp,file); }
        catch (e) {
          if (!['ENOTSUP','EPERM','ENOSYS','EINVAL'].includes(e.code)) throw e;
          fs.copyFileSync(tmp,file,fs.constants.COPYFILE_EXCL);
        }
      } finally { fs.rmSync(tmp,{force:true}); }
      register.run(id,source,name,digest);
      return file;
    });
  }
  function removeFiles(row) {
    if (!root || !db.prepare('SELECT 1 FROM review_wav WHERE session=? LIMIT 1').get(row.id)) return;
    const dir = recordingDir(row,false);
    if (!dir) return;
    for (const source of sources) {
      const saved = savedWav.get(row.id,source), file = savedFile(dir,saved);
      if (file) {
        cleanStage(file,saved);
        if (fileDigest(file)===saved.digest.replace(/^pending:/,'')) fs.unlinkSync(file);
      }
    }
    if (!fs.readdirSync(dir).length) fs.rmdirSync(dir);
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
      for (const source of state.sources) closeQuiet(source);
      if (root) db.prepare('INSERT OR IGNORE INTO review_wav_pending VALUES(?)').run(id);
      db.prepare('UPDATE review_session SET duration=?, interrupted=? WHERE id=?')
        .run(Math.ceil(Math.max(state.lastMs, validTime(ms) ? ms : 0)), Number(interrupted), id);
    } finally { active = null; }
    // A failed WAV write leaves the committed PCM available for a later retry.
    const tracks = readTracks(id).map(t=>t.source);
    try {
      const files = originalFiles(state.owner,id);
      db.prepare('DELETE FROM review_wav_pending WHERE session=?').run(id);
      return {tracks,files};
    }
    catch { return {tracks,files:[],fileError:true}; }
  }
  return {
    begin({profileId, sessionId, selected}) {
      if (active || typeof sessionId !== 'string' || !/^[0-9a-f-]{36}$/i.test(sessionId) ||
          !Array.isArray(selected) || !selected.length || selected.length > 2 || selected.some(s=>!sources.includes(s))) throw Error('录制场次或音源无效');
      db.prepare('INSERT INTO review_session(id,owner,started,sources) VALUES(?,?,?,?)')
        .run(sessionId,profileId,Date.now(),JSON.stringify(selected));
      active = {id:sessionId,owner:profileId,sources:selected,ends:new Map(),quiet:new Map(),lastMs:0};
    },
    accept(v) {
      if (!active || !v || v.sessionId !== active.id || !validTime(v.ms)) return;
      const ms = Math.round(v.ms);
      if (v.kind === 'event' && typeof v.text === 'string' && v.text.length <= 500) {
        for (const source of active.sources) closeQuiet(source);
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
        insertAudio.run(active.id,v.source,start,pcm);
        active.ends.set(v.source,start+pcm.length/2);
        active.lastMs = Math.max(active.lastMs,(start+pcm.length/2)/16);
      } else return;
      active.lastMs = Math.max(ms,active.lastMs);
    },
    finish,
    originalFiles,
    recoverInterrupted() {
      // Called once by the single-instance app after opening its database.
      const rows = db.prepare(`SELECT * FROM review_session WHERE duration IS NULL
        OR id IN (SELECT session FROM review_wav_pending)
        OR id IN (SELECT session FROM review_wav WHERE digest LIKE 'pending:%')`).all();
      for (const row of rows) {
        try {
          originalFiles(row.owner,row.id);
          if (row.duration===null) db.prepare('UPDATE review_session SET duration=?,interrupted=1 WHERE id=?')
            .run(durationFor(row,readTracks(row.id)),row.id);
          db.prepare('DELETE FROM review_wav_pending WHERE session=?').run(row.id);
        } catch { /* The history action retries after a storage or permission failure. */ }
      }
    },
    removeProfileFiles(owner) {
      const rows = db.prepare('SELECT id,owner FROM review_session WHERE owner=?').all(owner);
      if (rows.some(row=>active?.id===row.id || exporting.has(row.id))) throw Error('请等待录制或导出结束后再删除人物');
      for (const row of rows) removeFiles(row);
    },
    interrupt() { if (active) finish(active.id,active.lastMs,true); },
    list(owner) {
      return db.prepare('SELECT id,started,duration,(duration IS NULL OR interrupted) AS interrupted FROM review_session WHERE owner=? ORDER BY started DESC').all(owner);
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
      const bytes = Buffer.concat([...wav(clipChunks(id,source,from,to),to-from)]);
      return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
    },
    remove(owner,id) {
      const row = session(owner,id);
      if (exporting.has(id) || active?.id === id) throw Error('请等待本场录制或导出结束');
      removeFiles(row);
      db.prepare('DELETE FROM review_session WHERE owner=? AND id=?').run(owner,id);
    },
    async exportAudio(owner,id,destination) {
      const row = session(owner,id);
      if (row.duration===null || exporting.has(id)) throw Error('本场仍在录制或导出');
      const tracks = readTracks(id);
      if (!tracks.length) throw Error('该场次没有保存录音');
      const target = audioDestination(destination,root,dbPath);
      const samples = durationFor(row,tracks)*samplesPerMs;
      const tmp = path.join(path.dirname(target),'.review-'+randomUUID()+'.tmp');
      exporting.add(id);
      let handle;
      try {
        handle = await fs.promises.open(tmp,'wx',0o600);
        const chunks = tracks.length===1 ? trackChunks(id,tracks[0].source) : mixedChunks(id,samples);
        await pipeline(Readable.from(wav(chunks,samples),{objectMode:false}),handle.createWriteStream());
        await fs.promises.rename(tmp,target);
      } finally {
        try {
          if (handle) {
            await handle.close();
            await fs.promises.rm(tmp,{force:true});
          }
        } finally { exporting.delete(id); }
      }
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
          zip.file(source+'.wav', Readable.from(wav(trackChunks(id,source),data.duration*samplesPerMs)));
        }
        data.refs = history.filter(h=>h.sessionId===id && h.profileId===owner).reverse()
          .map(h=>({question:h.question,answer:h.answer,submissionKind:h.submission?.kind,answerRoute:h.answerRoute,
            firstSentenceMs:h.firstSentenceMs,asrMs:h.submission?.asrMs,submitWaitMs:h.submission?.submitWaitMs}));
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

function audioDestination(destination,root,dbPath) {
  if (typeof destination!=='string' || !path.isAbsolute(destination) || path.extname(destination).toLowerCase()!=='.wav') {
    throw Error('请选择普通 WAV 文件作为导出目标');
  }
  if (process.platform==='win32') {
    const win = destination.replaceAll('/','\\');
    if (!/^(?:[a-z]:\\|\\\\[^\\.?][^\\]*\\[^\\]+\\)/i.test(win) ||
        /^\\\\[^\\]+\\(?:pipe|mailslot|ipc\$)\\/i.test(win) ||
        win.replace(/^[a-z]:/i,'').includes(':') ||
        win.split('\\').some(part=>/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$) *(?:\.|$)/i.test(part))) {
      throw Error('请选择普通 WAV 文件作为导出目标');
    }
  }
  const dir = fs.realpathSync.native(path.dirname(destination));
  const target = path.join(dir,path.basename(destination));
  const stat = fs.lstatSync(target,{throwIfNoEntry:false});
  if (stat && !stat.isFile()) throw Error('请选择普通 WAV 文件作为导出目标');
  const canonical = stat ? fs.realpathSync.native(target) : target;
  if (root && stat && path.relative(fs.realpathSync.native(dbPath),canonical)==='') {
    throw Error('请选择普通 WAV 文件作为导出目标');
  }
  // Track names are reserved only in the app's per-session folders, even before recovery recreates a missing WAV.
  if (root && /^[a-f0-9]{64}$/i.test(path.basename(dir)) &&
      [target,canonical].some(file=>originalWavName.test(path.basename(file)))) {
    const managedRoot = fs.statSync(root,{bigint:true,throwIfNoEntry:false});
    const parent = fs.statSync(path.dirname(dir),{bigint:true});
    if (managedRoot && managedRoot.dev===parent.dev && managedRoot.ino===parent.ino) {
      throw Error('此文件名用于保存原始录音，请换一个分享文件名');
    }
  }
  return target;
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
module.exports = {openReviews,writeQuestionExport,wav};
