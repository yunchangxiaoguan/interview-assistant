'use strict';

// On Windows, run with: node window-opacity-check.cjs
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

if (process.versions.electron) {
  runElectron().catch(error => {
    fs.writeFileSync(path.join(process.argv[2], 'result.json'), JSON.stringify({ error: error.stack }));
    require('electron').app.exit(1);
  });
} else if (process.platform === 'win32') {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'interview-window-opacity-'));
  try {
    for (const phase of ['adjust', 'restart', 'restored', 'invalid-preference']) {
      const result = path.join(data, 'result.json');
      fs.rmSync(result, { force: true });
      if (phase === 'invalid-preference') fs.writeFileSync(path.join(data, 'window-opacity.json'), '0');
      const run = spawnSync(require('electron'), [__filename, data, phase], {
        encoding: 'utf8', timeout: 45000
      });
      if (run.error) throw run.error;
      const report = fs.existsSync(result) ? JSON.parse(fs.readFileSync(result, 'utf8')) : null;
      assert.equal(run.status, 0, report?.error || run.stderr);
      assert.equal(report.phase, phase);
      console.log(JSON.stringify(report));
    }
  } finally {
    fs.rmSync(data, { recursive: true, force: true });
  }
} else {
  console.log('Window opacity check requires Windows.');
}

async function runElectron() {
  const { app } = require('electron');
  const [data, phase] = process.argv.slice(2);
  app.setPath('userData', data);
  const created = new Promise(resolve => app.once('browser-window-created', (_event, win) => resolve(win)));
  require('./main.cjs');
  const win = await created;
  const shown = new Promise(resolve => win.once('show', () => resolve(win.getOpacity())));
  const js = code => win.webContents.executeJavaScript(code);
  const ready = 'document.body?.dataset.ready === "true"';
  async function wait(predicate) {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      if (await predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    throw new Error('Window control or opacity did not reach the expected state.');
  }
  const firstShowOpacity = await shown;
  await wait(() => js(ready));
  assert.equal(win.isVisible(), true);
  const choice = page => `document.querySelector('${page} .window-opacity-choice')`;
  const prepare = choice('header'), meeting = choice('#workspace');
  const checks = [];
  async function verify(control, percent) {
    await wait(async () => Math.abs(win.getOpacity() - percent / 100) < 1 / 255 &&
      await js(`${control}.checkVisibility() && ${control}.value === '${percent}'`));
    assert.equal(win.isContentProtected(), true);
    const alpha = nativeAlpha(win);
    if (alpha === null) assert.equal(percent, 100);
    else assert.ok(Math.abs(alpha - percent * 255 / 100) < 1, `Expected ${percent}% Win32 alpha, got ${alpha}`);
    checks.push({ percent, electronOpacity: win.getOpacity(), win32Alpha: alpha });
  }
  async function key(control, keyCode) {
    await js(`${control}.focus()`);
    assert.equal(await js(`document.activeElement === ${control}`), true);
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode });
  }
  const start = phase === 'restart' ? 40 : 100;
  assert.ok(Math.abs(firstShowOpacity - start / 100) < 1 / 255);
  await verify(prepare, start);
  if (phase === 'adjust') {
    assert.equal(await js(`${prepare}.labels[0].textContent.includes('窗口不透明度')`), true);
    await js(`document.getElementById('enter-meeting').click()`);
    await key(meeting, 'End');
    await verify(meeting, 40);
    assert.equal(await js(`${prepare}.value`), '40');
    const invalid = await js("window.assistant.invoke('window:set-opacity', 30)");
    assert.equal(invalid.ok, false);
    await verify(meeting, 40);
    await key(meeting, 'Up');
    await verify(meeting, 50);
    await key(meeting, 'End');
    await verify(meeting, 40);
  } else if (phase === 'restart') {
    await key(prepare, 'Home');
    await verify(prepare, 100);
  }
  fs.writeFileSync(path.join(data, 'result.json'), JSON.stringify({ phase, firstShowOpacity, checks }));
  app.quit();
}

function nativeAlpha(win) {
  const handle = win.getNativeWindowHandle();
  const hwnd = handle.length === 8 ? handle.readBigInt64LE() : BigInt(handle.readInt32LE());
  const script = `
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class WindowAlpha {
  [DllImport("user32.dll")]
  public static extern bool GetLayeredWindowAttributes(IntPtr hwnd, out uint colorKey, out byte alpha, out uint flags);
}
'@
$color = [uint32]0
$alpha = [byte]0
$flags = [uint32]0
if ([WindowAlpha]::GetLayeredWindowAttributes([IntPtr]::new([long]${hwnd}), [ref]$color, [ref]$alpha, [ref]$flags) -and ($flags -band 2)) {
  [Console]::WriteLine($alpha)
} else {
  [Console]::WriteLine('default')
}`;
  const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', windowsHide: true, timeout: 5000
  });
  if (run.error) throw run.error;
  assert.equal(run.status, 0, run.stderr);
  const output = run.stdout.trim();
  assert.match(output, /^(default|\d+)$/);
  return output === 'default' ? null : Number(output);
}
