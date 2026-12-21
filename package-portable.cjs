'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');

const SOURCE_FILES = Object.freeze(['pack-practice.js','pack-practice.css','shortcut-window.cjs','shortcut-preload.cjs','shortcut-bar.html','shortcut-bar.js','shortcut-bar.css','turn-support.cjs','profile-path.cjs','app-icon.svg','brand-hero.svg','assistant-avatar.svg','favicon.ico','app-icon_64.png','main.cjs','opening.cjs','studio.js','studio.css','series.json','oral-series.cjs','answer-routing.cjs','practice-coach.cjs','interview-reasoning.cjs','case-context.cjs','measure-logic.cjs','intent-classifier.cjs','intent-weights.json','spoken-response.cjs','decision-guide.cjs','practice-evidence.cjs','practice-diagnosis.cjs','practice-methods.cjs','explain-turn.cjs','turn-plan.cjs','semantic-router.cjs','workflow-brief.cjs','resume-evidence.js','intent-plan.cjs','evidence-answer.cjs','spoken-methods.cjs','practice-response.cjs','business-response.cjs','technical-response.cjs','preload.cjs','desktop.cjs','capture-main.cjs','capture-session.js','opus-transport.js','asr.cjs','knowledge.cjs','common-bank.cjs','common-bank.json','practice-cards.json','practice-themes.json','practice-paths.json','preparation.js','backup.cjs','document-import.cjs','settings.cjs','providers.cjs','service-errors.cjs','service-check.cjs','service-sample.wav','service-sample.png','questions.js','spoken-context.js','index.html','ui.js','styles.css','region.html','region.js','portable-check.cjs','answer-continuity-check.cjs','review.cjs','review-page.html']);
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const slash = value => value.split(path.sep).join('/');
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function inside(root, file) { const rel = path.relative(root, file); return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel)); }
function supported(values, current) { return !values || (!values.includes('!' + current) && (values.every(v => v.startsWith('!')) || values.includes(current))); }
function packageLocation(root, from, name) {
  if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i.test(name)) throw new Error('Invalid dependency name');
  let current = from;
  while (inside(root, current)) {
    const candidate = path.join(current, 'node_modules', name);
    if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate;
    if (current === root) break;
    current = path.dirname(current);
  }
  return null;
}
function plan(root = __dirname) {
  root = path.resolve(root);
  const pkg = json(path.join(root, 'package.json')), lock = json(path.join(root, 'package-lock.json'));
  if (lock.lockfileVersion < 2 || !lock.packages) throw new Error('A package-lock v2/v3 is required');
  if (JSON.stringify(pkg.dependencies || {}) !== JSON.stringify(lock.packages[''].dependencies || {})) throw new Error('package.json production dependencies differ from lockfile');
  for (const file of [...SOURCE_FILES, 'PORTABLE.md', 'README-student.md']) if (!fs.statSync(path.join(root, file)).isFile()) throw new Error('Missing source: ' + file);
  const runtime = path.join(root, 'node_modules', 'electron', 'dist');
  const electron = json(path.join(root, 'node_modules', 'electron', 'package.json'));
  if (electron.version !== '45.3.3' || pkg.devDependencies?.electron !== electron.version || lock.packages['node_modules/electron']?.version !== electron.version) throw new Error('Expected locked Electron 45.3.3');
  if (fs.readFileSync(path.join(runtime, 'version'), 'utf8').trim().replace(/^v/, '') !== electron.version) throw new Error('Electron runtime version differs from package');
  if (process.platform === 'win32') {
    const exe = fs.readFileSync(path.join(runtime, 'electron.exe'));
    const pe = exe.readUInt32LE(0x3c);
    if (exe.toString('ascii', pe, pe + 4) !== 'PE\0\0' || exe.readUInt16LE(pe + 4) !== 0x8664 || exe.readUInt16LE(pe + 24) !== 0x20b) throw new Error('Electron executable must be Windows x64 PE32+');
    // In PE32+, the fifth data directory is the Authenticode certificate table.
    const certificateDirectory = pe + 24 + 112 + 4 * 8;
    if (exe.readUInt32LE(certificateDirectory + 4)) throw new Error('Branding a signed Electron runtime would invalidate its signature');
  }
  const packages = new Map(), rootEdges = [];
  function visit(from, name, optional) {
    const location = packageLocation(root, from, name);
    if (!location) { if (optional) return null; throw new Error('Missing required dependency: ' + name); }
    const relative = slash(path.relative(root, location)), metadata = json(path.join(location, 'package.json')), locked = lock.packages[relative];
    if (!locked || locked.version !== metadata.version || metadata.name !== name) throw new Error('Dependency not aligned with lockfile: ' + relative);
    if (!supported(metadata.os, process.platform) || !supported(metadata.cpu, process.arch)) { if (optional) return null; throw new Error('Dependency not compatible with build host: ' + name); }
    if (!packages.has(relative)) {
      const record = { path: relative, name, version: metadata.version, license: metadata.license || 'See package metadata', dependencies: [] }; packages.set(relative, record);
      const deps = { ...metadata.dependencies, ...metadata.optionalDependencies, ...metadata.peerDependencies };
      for (const dep of Object.keys(deps).sort()) {
        const isOptional = Object.hasOwn(metadata.optionalDependencies || {}, dep) || (!Object.hasOwn(metadata.dependencies || {}, dep) && !!metadata.peerDependenciesMeta?.[dep]?.optional);
        const resolved = visit(location, dep, isOptional);
        record.dependencies.push({ name: dep, optional: isOptional, resolved });
      }
    }
    return relative;
  }
  for (const name of Object.keys(pkg.dependencies || {}).sort()) rootEdges.push({ name, optional: false, resolved: visit(root, name, false) });
  const nativeCanvas = process.platform === 'darwin' ? 'darwin-' + process.arch : 'win32-x64-msvc';
  if (packages.has('node_modules/@napi-rs/canvas') && !packages.has('node_modules/@napi-rs/canvas-' + nativeCanvas)) throw new Error('Missing native PDF dependency: ' + nativeCanvas);
  return { root, runtime, pkg, lock, electronVersion: electron.version, packages: [...packages.values()].sort((a,b) => a.path.localeCompare(b.path)), rootEdges, sourceFiles: [...SOURCE_FILES], lockHash: hash(path.join(root,'package-lock.json')) };
}
function copyTree(source, destination, filter = () => true) {
  const stat = fs.lstatSync(source);
  if (stat.isSymbolicLink()) throw new Error('Packaging refuses symlinks: ' + source);
  if (!filter(source, stat)) return;
  if (stat.isDirectory()) { fs.mkdirSync(destination, { recursive:true }); for (const item of fs.readdirSync(source).sort()) copyTree(path.join(source,item),path.join(destination,item),filter); }
  else if (stat.isFile()) { fs.mkdirSync(path.dirname(destination),{recursive:true});fs.copyFileSync(source,destination); }
  else throw new Error('Unsupported filesystem item: ' + source);
}
function files(root, directory = root) {
  return fs.readdirSync(directory).sort().flatMap(name => { const file = path.join(directory,name),stat=fs.lstatSync(file);if(stat.isSymbolicLink())throw new Error('Unexpected symlink');return stat.isDirectory()?files(root,file):[{path:slash(path.relative(root,file)),size:stat.size,sha256:hash(file)}]; });
}
function writeApplication(p, app, productName) {
  fs.mkdirSync(app,{recursive:true});
  for(const file of p.sourceFiles) fs.copyFileSync(path.join(p.root,file),path.join(app,file));
  const productionPackage={name:p.pkg.name,productName,version:p.pkg.version,private:true,description:p.pkg.description,main:p.pkg.main,dependencies:p.pkg.dependencies};
  fs.writeFileSync(path.join(app,'package.json'),JSON.stringify(productionPackage,null,2));
  const lockedPackages={'':productionPackage};
  const skipDirs=new Set(['node_modules','.git','.github','test','tests','__tests__','examples','example','demo','demos','coverage','benchmark','benchmarks']);
  for(const entry of p.packages){
    const packageSource=path.join(p.root,entry.path),packageTarget=path.join(app,entry.path);
    copyTree(packageSource,packageTarget,(source,stat)=> source===packageSource || (stat.isDirectory()? !skipDirs.has(path.basename(source)) : !/\.(test|spec)\.[cm]?js$/.test(path.basename(source))));
    lockedPackages[entry.path]=p.lock.packages[entry.path];
  }
  fs.writeFileSync(path.join(app,'package-lock.json'),JSON.stringify({name:p.pkg.name,version:p.pkg.version,lockfileVersion:3,requires:true,packages:lockedPackages},null,2));
}
function build({ root = __dirname, zip = false, outputDirectory } = {}) {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Build on Windows x64');
  const p = plan(root), stamp = new Date().toISOString().replace(/[-:.]/g,'');
  if (p.pkg.name !== 'hm' || p.pkg.productName !== '云长 AI') throw new Error('Windows portable package requires name hm and productName 云长 AI');
  const executable = p.pkg.productName + '.exe';
  if (!fs.readFileSync(path.join(p.root,'main.cjs'),'utf8').includes('./portable-check.cjs')) throw new Error('Integrate packaged --self-test in main.cjs before building');
  const output = path.join(outputDirectory?path.resolve(outputDirectory):path.join(p.root,'dist'),`${p.pkg.productName}-${p.pkg.version}-win32-x64-${stamp}`);
  fs.mkdirSync(path.dirname(output),{recursive:true});fs.mkdirSync(output); // Never overwrite an existing build.
  const app = path.join(output,'resources','app');
  try {
    // Stamp the executable before copying the rest of the runtime to reduce peak disk use.
    const runtimeExe=path.join(p.runtime,'electron.exe');
    copyTree(runtimeExe,path.join(output,executable));
    const rcEdit = path.join(p.root,'node_modules','rcedit','bin','rcedit-x64.exe');
    execFileSync(rcEdit, [path.join(output,executable),
      '--set-icon',path.join(p.root,'favicon.ico'),
      '--set-version-string','ProductName',p.pkg.productName,
      '--set-version-string','FileDescription',p.pkg.productName,
      '--set-version-string','InternalName',executable,
      '--set-version-string','OriginalFilename',executable,
      '--set-file-version',p.pkg.version,'--set-product-version',p.pkg.version
    ], {windowsHide:true});
    require('./portable-check.cjs').verifyWindowsExecutable(path.join(output,executable));
    copyTree(p.runtime,output,source => source!==runtimeExe && path.basename(source)!=='default_app.asar');
    writeApplication(p,app,p.pkg.productName);
    fs.copyFileSync(path.join(p.root,'PORTABLE.md'),path.join(output,'PORTABLE.md'));
    fs.copyFileSync(path.join(p.root,'README-student.md'),path.join(output,'README.md'));
    require('./manual.cjs').writeGuide(p.root,path.join(output,'云长 AI-操作手册.html'));
    const practice=require(path.join(p.root,'planning','interview-bank','export-practice.cjs'));
    fs.writeFileSync(path.join(output,'云长 AI-大模型应用开发口答练习.html'),practice.html,'utf8');
    fs.writeFileSync(path.join(output,'THIRD_PARTY_NOTICES.txt'),'Electron '+p.electronVersion+' — see LICENSE and LICENSES.chromium.html\n\n'+p.packages.map(entry=>`${entry.name}@${entry.version}\nLicense: ${typeof entry.license==='string'?entry.license:JSON.stringify(entry.license)}\nPackage: resources/app/${entry.path}\n`).join('\n'));
    // The runtime discovers resources/app itself. No Node/npm/Electron resolver or external app path is involved.
    fs.copyFileSync(path.join(p.root,'Check-Services.cmd'),path.join(output,'Check-Services.cmd'));
    fs.copyFileSync(path.join(p.root,'hm-launch.cjs'),path.join(output,'launcher.cjs'));
    fs.writeFileSync(path.join(output,'Launch.cmd'),`@echo off\r\nsetlocal\r\nchcp 65001 >nul\r\nset ELECTRON_RUN_AS_NODE=\r\nset NODE_PATH=\r\nset NODE_OPTIONS=\r\nif not "%~1"=="" goto direct\r\nset ELECTRON_RUN_AS_NODE=1\r\nstart "" "%~dp0${executable}" "%~dp0launcher.cjs"\r\nexit /b\r\n:direct\r\nstart "" "%~dp0${executable}" %*\r\n`,'utf8');
    fs.writeFileSync(path.join(output,'Offline.cmd'),'@echo off\r\nsetlocal\r\nchcp 65001 >nul\r\nset ELECTRON_RUN_AS_NODE=\r\nset NODE_PATH=\r\nset NODE_OPTIONS=\r\nstart "" "%~dp0'+executable+'" --offline-practice\r\n','utf8');
    const manifest={schemaVersion:1,productName:p.pkg.productName,appVersion:p.pkg.version,electronVersion:p.electronVersion,platform:'win32',arch:'x64',createdAt:new Date().toISOString(),sourceLockSHA256:p.lockHash,appPath:'resources/app',executable,launcher:'Launch.cmd',sourceFiles:p.sourceFiles,rootDependencies:p.rootEdges,dependencies:p.packages,files:files(output)};
    fs.writeFileSync(path.join(output,'portable-manifest.json'),JSON.stringify(manifest,null,2));
    const result=require('./portable-check.cjs').verifyPortable(output);
    if(zip){
      const zipPath=output+'.zip';
      if(fs.existsSync(zipPath))throw new Error('ZIP already exists');
      // Windows bsdtar writes local code-page names without the ZIP Unicode flag.
      // Use a UTF-8 archive and forward slashes for extraction on any Windows locale.
      const zipScript = [
        "$ErrorActionPreference='Stop'",
        "Add-Type -AssemblyName System.IO.Compression,System.IO.Compression.FileSystem",
        "$dir=$env:YC_BUILD_DIR",
        "$archive=[IO.Compression.ZipFile]::Open($env:YC_ARCHIVE,[IO.Compression.ZipArchiveMode]::Create,[Text.Encoding]::UTF8)",
        "try {foreach ($file in [IO.Directory]::EnumerateFiles($dir,'*',[IO.SearchOption]::AllDirectories)) {",
        "  $entry=$env:YC_FOLDER+$file.Substring($dir.Length).Replace('\\','/')",
        "  [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$file,$entry,[IO.Compression.CompressionLevel]::Optimal)",
        "}} finally {$archive.Dispose()}"
      ].join('\n');
      const compressed=spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'),
        ['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(zipScript,'utf16le').toString('base64')],
        {encoding:'utf8',windowsHide:true,env:{...process.env,YC_BUILD_DIR:output,YC_ARCHIVE:zipPath,YC_FOLDER:p.pkg.productName+'-'+p.pkg.version}});
      if(compressed.status!==0)throw new Error('ZIP creation failed: '+(compressed.error?.message||compressed.stderr));
      result.zipPath=zipPath;result.zipSHA256=hash(zipPath);
    }
    return {...result,output};
  }catch(error){fs.writeFileSync(path.join(output,'BUILD_FAILED.txt'),'Build incomplete. Do not distribute.\n'+error.message);throw error;}
}
if(require.main===module){try{if(process.argv.includes('--build'))console.log(JSON.stringify(build({zip:process.argv.includes('--zip')}),null,2));else{const p=plan();console.log(JSON.stringify({mode:'plan-only',electron:p.electronVersion,sourceFiles:p.sourceFiles,dependencies:p.packages,rootDependencies:p.rootEdges},null,2));}}catch(error){console.error(error.message);process.exitCode=1;}}
module.exports={plan,build,writeApplication,SOURCE_FILES};
