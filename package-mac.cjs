'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { plan, writeApplication } = require('./package-portable.cjs');

if (process.platform !== 'darwin' || !['arm64', 'x64'].includes(process.arch)) {
  throw new Error('请在 Apple 芯片或 Intel Mac 上使用对应架构的 Node.js 构建。');
}
const run = (tool, ...args) => execFileSync(tool, args, { stdio: 'inherit' });
const p = plan();
const dist = path.join(p.root, 'dist');
fs.mkdirSync(dist, { recursive: true });
const stage = fs.mkdtempSync(path.join(dist, 'mac-build-'));
const bundle = path.join(stage, 'InterviewAssistant.app');
const contents = path.join(bundle, 'Contents');
const resources = path.join(contents, 'Resources');
const plist = path.join(contents, 'Info.plist');
const binary = path.join(contents, 'MacOS', 'InterviewAssistant');
// ditto preserves framework links, executable modes and the macOS bundle structure.
run('/usr/bin/ditto', path.join(p.runtime, 'Electron.app'), bundle);
fs.renameSync(path.join(contents, 'MacOS', 'Electron'), binary);
run('/usr/bin/lipo', '-verify_arch', process.arch === 'arm64' ? 'arm64' : 'x86_64', binary);
for (const [key, value] of Object.entries({
  CFBundleIdentifier: 'io.github.yunchangxiaoguan.interviewassistant',
  CFBundleName: 'InterviewAssistant',
  CFBundleDisplayName: '面试助手',
  CFBundleExecutable: 'InterviewAssistant',
  CFBundleVersion: p.pkg.version,
  CFBundleShortVersionString: p.pkg.version,
  NSMicrophoneUsageDescription: '在你选择麦克风并开始练习后，转写你的发言。',
  NSAudioCaptureUsageDescription: '在你选择系统声音并开始练习后，转写电脑播放的声音。'
})) run('/usr/bin/plutil', '-replace', key, '-string', value, plist);
fs.unlinkSync(path.join(resources, 'default_app.asar'));
writeApplication(p, path.join(resources, 'app'));
for (const name of ['LICENSE', 'LICENSES.chromium.html']) {
  const source = path.join(p.runtime, name);
  if (fs.existsSync(source)) fs.copyFileSync(source, path.join(resources, name));
}
run('/usr/bin/codesign', '--force', '--deep', '--sign', '-', bundle);
run('/usr/bin/codesign', '--verify', '--deep', '--strict', bundle);
const archive = path.join(stage, `InterviewAssistant-${p.pkg.version}-mac-${process.arch}.zip`);
run('/usr/bin/ditto', '-c', '-k', '--keepParent', bundle, archive);
console.log(archive);
