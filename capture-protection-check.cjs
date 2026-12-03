'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { execFileSync, spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { app, BrowserWindow, desktopCapturer, session, screen } = require('electron');

if (!process.versions.electron) throw new Error('Run using Electron, not Node.');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'capture-protection-test-')));
const report = { date: new Date().toISOString(), scope: 'Windows Electron getDisplayMedia using exact self-owned window IDs; not Tencent/Feishu/desktop sharing',
  desktopCaptured: false, otherApplicationFramesCaptured: false, framesSaved: false, metadataOnlyEnumeration: true, captureRequester: 'Same Electron process, separate probe renderer', protectionSetBeforeFirstShow: true, compositionWaitMs: 500, results: [] };
const owned = [];
let server, probe, testSession, timer, externalChild, selection = null;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const token = randomUUID();
const colors = { control: [230, 30, 150], protected: [50, 220, 90] };
const probeScript = `
let ownStream;
window.stopOwnStream = () => { if(ownStream)ownStream.getTracks().forEach(t=>t.stop()); ownStream=null; };
window.captureOwn = async expected => {
 const video=document.createElement('video');video.muted=true;video.autoplay=true;
 let timeout;
 try {
  ownStream=await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});
  const track=ownStream.getVideoTracks()[0],settings=track.getSettings();
  if(settings.displaySurface!=='window')return {status:'unverified-surface',displaySurface:settings.displaySurface||null,pixelsRead:false};
  video.srcObject=ownStream;document.body.append(video);await video.play();
  // A static window may deliver its only fresh frame before play() resolves.
  // Read an already available current frame instead of waiting for a second one.
  for(let i=0;i<50 && (video.readyState<2 || !video.videoWidth);i++)await new Promise(resolve=>setTimeout(resolve,50));
  if(video.readyState<2 || !video.videoWidth)throw Error('Frame timeout');
  const canvas=document.createElement('canvas');canvas.width=video.videoWidth;canvas.height=video.videoHeight;
  if(!canvas.width||!canvas.height)throw Error('Empty frame');
  const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(video,0,0);
  const p=ctx.getImageData(0,0,canvas.width,canvas.height).data;let matched=0,black=0;
  for(let i=0;i<p.length;i+=4){if(Math.abs(p[i]-expected[0])<25&&Math.abs(p[i+1]-expected[1])<25&&Math.abs(p[i+2]-expected[2])<25)matched++;if(p[i]<20&&p[i+1]<20&&p[i+2]<20)black++;}
  return {status:'frame',width:canvas.width,height:canvas.height,displaySurface:settings.displaySurface,pixelsRead:true,matchedRatio:matched/(p.length/4),blackRatio:black/(p.length/4)};
 }catch(e){return {status:'capture-rejected',errorName:e.name,message:e.message,pixelsRead:false};}
 finally{clearTimeout(timeout);window.stopOwnStream();video.srcObject=null;video.remove();}
};`;

async function externalProbe() {
  const encoded = process.argv.find(arg => arg.startsWith('--targets='))?.slice(10);
  const targets = JSON.parse(Buffer.from(encoded || '', 'base64').toString());
  if (!Array.isArray(targets) || targets.length !== 2 || targets.some(t => !/^\d+$/.test(t.hwnd) ||
    !/^CAPTURE-[a-f0-9-]+-(control|protected)$/.test(t.title) || !colors[t.kind])) throw Error('Invalid own-window allowlist');
  await app.whenReady();app.on('window-all-closed', () => {});
  report.captureRequester = 'Separate Electron process from target windows';
  testSession = session.fromPartition('external-probe-' + token, { cache: false });
  server = http.createServer((req, res) => {
    if (req.url !== '/probe') { res.writeHead(404);res.end();return; }
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; media-src blob:"});
    res.end('<!doctype html><html><body><script>'+probeScript+'</script></body></html>');
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const url = `http://127.0.0.1:${server.address().port}/probe`;
  probe = new BrowserWindow({width:120,height:100,show:false,webPreferences:{session:testSession,sandbox:true,contextIsolation:true,nodeIntegration:false,devTools:false}});
  owned.push(probe);probe.setContentProtection(true);
  await probe.loadURL(url);probe.show();probe.focus();
  const trusted = contents => contents===probe.webContents && contents.getURL()===url;
  testSession.setPermissionCheckHandler((contents,permission)=>trusted(contents)&&['media','display-capture'].includes(permission));
  testSession.setPermissionRequestHandler((contents,permission,callback,details)=>callback(Boolean(trusted(contents)&&
    (permission==='display-capture'||permission==='media'&&details.mediaTypes?.every(type=>type==='video')))));
  testSession.setDisplayMediaRequestHandler((request,callback)=>{
    if(request.frame!==probe.webContents.mainFrame||request.frame.url!==url||request.audioRequested||!request.videoRequested||!selection){callback({});return;}
    callback({video:selection});
  },{useSystemPicker:false});
  const sources=await desktopCapturer.getSources({types:['window'],thumbnailSize:{width:0,height:0},fetchWindowIcons:false});
  for(const target of targets){
    // Electron documents the middle field as HWND; suffix is process-local webContents identity.
    const source=sources.find(item=>item.id.split(':')[0]==='window'&&item.id.split(':')[1]===target.hwnd&&item.name===target.title);
    const row={kind:target.kind,expectedRgb:colors[target.kind],listedByExactHwndAndTitle:Boolean(source)};
    if(!source)row.status='not-enumerated';
    else{row.selectedSourceId=source.id;selection=source;Object.assign(row,await probe.webContents.executeJavaScript(`window.captureOwn(${JSON.stringify(colors[target.kind])})`,true));selection=null;}
    report.results.push(row);
  }
  report.controlVerified=report.results[0].status==='frame'&&report.results[0].matchedRatio>0.8;
  const protectedResult=report.results[1];
  report.observedProtection=report.controlVerified&&(protectedResult.status==='not-enumerated'||protectedResult.status==='capture-rejected'||protectedResult.status==='frame'&&protectedResult.matchedRatio<0.01);
  report.conclusion=!report.controlVerified?'Inconclusive external process control.':report.observedProtection?
    'Protected synthetic content excluded in this external-process exact-window API path.':
    'Protected synthetic content remained visible in this external-process exact-window API path.';
}
async function runExternal(targets) {
  const encoded=Buffer.from(JSON.stringify(targets)).toString('base64');
  const child=externalChild=spawn(process.execPath,[__filename,'--external-probe','--targets='+encoded],{windowsHide:true,stdio:['ignore','pipe','pipe']});
  let stdout='',stderr='';
  child.stdout.on('data',chunk=>{stdout+=chunk.toString();});
  child.stderr.on('data',chunk=>{stderr+=chunk.toString();});
  const code=await new Promise((resolve,reject)=>{child.once('exit',resolve);child.once('error',reject);});
  const parsed=stdout.trim().split(/\r?\n/).map(line=>{try{return JSON.parse(line);}catch{return null;}}).find(item=>item?.captureRequester==='Separate Electron process from target windows');
  if(!parsed)throw Error('External probe returned no result');
  return {...parsed,exitCode:code};
}
async function run() {
  await app.whenReady();
  app.on('window-all-closed', () => {});
  report.electron = process.versions.electron;
  report.windowsRelease = os.release();
  testSession = session.fromPartition('capture-protection-' + token, { cache: false });
  server = http.createServer((req, res) => {
    const route = req.url.slice(1);
    if (!['probe', 'control', 'protected'].includes(route)) { res.writeHead(404); res.end(); return; }
    const rgb = colors[route] || [255, 255, 255];
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; media-src blob:" });
    res.end(`<!doctype html><html><head><title>CAPTURE-${token}-${route}</title><style>html,body{margin:0;width:100%;height:100%;background:rgb(${rgb.join(',')});overflow:hidden}video{width:1px;height:1px}</style></head><body>${route === 'probe' ? '<script>' + probeScript + '</script>' : ''}</body></html>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const area = screen.getPrimaryDisplay().workArea;
  function make(route, x) {
    const win = new BrowserWindow({ width: 320, height: 240, x, y: area.y + 30, frame: false,
      show: false, backgroundColor: '#ffffff', webPreferences: { session: testSession, sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false } });
    owned.push(win);win.setContentProtection(route === 'protected');
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    return win;
  }
  const control = make('control', area.x + 30), protectedWindow = make('protected', area.x + 380);
  probe = make('probe', area.x + 30);
  await Promise.all([control.loadURL(origin + '/control'), protectedWindow.loadURL(origin + '/protected'), probe.loadURL(origin + '/probe')]);
  control.showInactive(); protectedWindow.showInactive();
  probe.setBounds({ x: area.x + 30, y: area.y + 300, width: 120, height: 100 });
  probe.show(); probe.focus();
  const trusted = contents => contents === probe.webContents && contents.getURL() === origin + '/probe';
  testSession.setPermissionCheckHandler((contents, permission) => trusted(contents) && ['media', 'display-capture'].includes(permission));
  testSession.setPermissionRequestHandler((contents, permission, callback, details) => callback(Boolean(trusted(contents) &&
    (permission === 'display-capture' || (permission === 'media' && details.mediaTypes?.every(type => type === 'video'))))));
  testSession.setDisplayMediaRequestHandler((request, callback) => {
    if (request.frame !== probe.webContents.mainFrame || request.frame.url !== origin + '/probe' ||
      request.audioRequested || !request.videoRequested || !selection || !selection.id.startsWith('window:')) { callback({}); return; }
    callback({ video: selection });
  }, { useSystemPicker: false });
  await pause(500); // Protection is applied on a following desktop composition.
  // Read affinity only for the two HWNDs created by this test; never enumerate HWNDs.
  try {
    const handles = [control, protectedWindow].map(win => {
      const bytes = win.getNativeWindowHandle();
      return bytes.length === 8 ? bytes.readBigUInt64LE().toString() : String(bytes.readUInt32LE());
    });
    const command = `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class OwnWindowAffinity { [DllImport("user32.dll", SetLastError=true)] public static extern bool GetWindowDisplayAffinity(IntPtr hWnd, out uint affinity); }'; $rows=@(); foreach($testHandle in @(${handles.join(',')})){ $affinity=[uint32]0; $ok=[OwnWindowAffinity]::GetWindowDisplayAffinity([IntPtr]::new([long]$testHandle),[ref]$affinity); $rows+=@{success=$ok;affinity=[int]$affinity} }; ConvertTo-Json -Compress -InputObject $rows`;
    report.nativeAffinity = JSON.parse(execFileSync('powershell.exe', ['-NoProfile','-NonInteractive','-Command',command], { encoding:'utf8', windowsHide:true, timeout:5000 }));
  } catch { report.nativeAffinity = {status:'read-unavailable'}; }
  // Zero thumbnails: inventory only. Never request screens or other-app image bytes.
  const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 }, fetchWindowIcons: false });
  for (const [kind, win] of [['control', control], ['protected', protectedWindow]]) {
    const exactId = win.getMediaSourceId(), title = `CAPTURE-${token}-${kind}`;
    const source = sources.find(item => item.id === exactId && item.name === title);
    const row = { kind, expectedRgb: colors[kind], ownedWindowSourceId: exactId, protectionFlag: win.isContentProtected(), listedByExactIdAndTitle: Boolean(source) };
    if (!source) row.status = 'not-enumerated';
    else {
      selection = source;
      Object.assign(row, await probe.webContents.executeJavaScript(`window.captureOwn(${JSON.stringify(colors[kind])})`, true));
      selection = null;
    }
    report.results.push(row);
  }
  const goodControl = report.results[0].status === 'frame' && report.results[0].matchedRatio > 0.8;
  const protectedResult = report.results[1];
  report.controlVerified = goodControl;
  report.observedProtection = goodControl && (protectedResult.status === 'not-enumerated' ||
    protectedResult.status === 'capture-rejected' || (protectedResult.status === 'frame' && protectedResult.matchedRatio < 0.01));
  report.conclusion = !goodControl ? 'Inconclusive: control capture was not verified.' : report.observedProtection ?
    'Protected synthetic content was excluded or absent in this exact window-capture API path.' :
    'Protected synthetic color remained visible in this same-process exact-window capture API path; protection failed this specific check.';
  report.externalProcess = await runExternal([['control',control],['protected',protectedWindow]].map(([kind,win])=>({kind,hwnd:win.getMediaSourceId().split(':')[1],title:`CAPTURE-${token}-${kind}`})));
  report.overallConclusion = report.externalProcess.observedProtection ? 'External-process exact-window exclusion observed; same-process webContents capture remains visible. Not meeting-software verification.' : 'External-process exclusion not established; see externalProcess result. Not meeting-software verification.';
}
(async () => {
  try {
    await Promise.race([process.argv.includes('--external-probe') ? externalProbe() : run(), new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Test time limit exceeded')), process.argv.includes('--external-probe') ? 12000 : 20000); })]);
  } catch (error) { report.error = error.message; report.conclusion = 'Incomplete; no protection claim.'; }
  finally {
    clearTimeout(timer); selection = null;
    if (probe && !probe.isDestroyed()) await Promise.race([probe.webContents.executeJavaScript('window.stopOwnStream?.()').catch(() => {}), pause(500)]);
    // Only this test's directly spawned helper is eligible for forced timeout cleanup.
    if (externalChild && externalChild.exitCode === null && externalChild.pid) {
      try { execFileSync('taskkill.exe', ['/PID', String(externalChild.pid), '/T', '/F'], {windowsHide:true,timeout:1000,stdio:'ignore'}); } catch {}
    }
    testSession?.setDisplayMediaRequestHandler(null);
    for (const win of owned) if (!win.isDestroyed()) win.destroy();
    server?.close();
    report.closedOwnedWindows = owned.every(win => win.isDestroyed());
    const out = path.join(__dirname, 'artifacts'); fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, process.argv.includes('--external-probe') ? 'capture-protection-external.json' : 'capture-protection-check.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
    app.exit(report.error || !report.controlVerified ? 1 : 0);
  }
})();
