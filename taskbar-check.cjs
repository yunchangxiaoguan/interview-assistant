'use strict';
// Run: electron taskbar-check.cjs [--empty-icon | --tray-failure]
// Uses a separate temporary profile and offline manual questions; never attaches to an existing instance.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { app, nativeImage, Tray } = require('electron');
const desktop = require('./desktop.cjs');
const mode = process.argv.includes('--empty-icon') ? 'empty-icon' : process.argv.includes('--tray-failure') ? 'tray-failure' : 'available';
const trace = [], checks = [];
const result = { mode, passed: false, scope: 'Real isolated Electron UI, IPC and native window calls; constructor forwarding also covered by desktop.test.cjs. No audio, cloud calls, existing instance, pinned item changes or taskbar pixel verification.', trace, checks };
let createdTray;
if (mode === 'empty-icon') nativeImage.createFromPath = () => nativeImage.createEmpty();
if (mode === 'tray-failure') Tray.prototype.setContextMenu = function () { createdTray = this; throw new Error('Synthetic tray setup failure'); };
const createMainWindow = desktop.createMainWindow;
desktop.createMainWindow = options => {
  trace.push({ operation: 'construct', skipTaskbar: options.skipTaskbar });
  const win = createMainWindow(options);
  for (const name of ['setSkipTaskbar', 'restore', 'show']) {
    const original = win[name].bind(win);
    win[name] = (...args) => { trace.push({ operation: name, args }); return original(...args); };
  }
  return win;
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) { if (await fn()) return; await sleep(40); }
  throw new Error('Taskbar regression timed out');
}
require('./smoke.cjs').run = async ({ win, tray, trayMenu, store, dataPath }) => {
  const js = code => win.webContents.executeJavaScript(code, true);
  const invoke = channel => js(`window.assistant.invoke(${JSON.stringify(channel)})`);
  const click = id => js(`document.getElementById(${JSON.stringify(id)}).click()`);
  const state = () => js(`({question:document.getElementById('answer-question').textContent,answer:document.getElementById('answer').textContent,phase:document.body.dataset.sessionState})`);
  function verifyRestore(restore, skipTaskbar, minimized = false) {
    const start = trace.length;
    restore();
    assert.deepEqual(trace[start], { operation: 'setSkipTaskbar', args: [skipTaskbar] });
    if (minimized) assert.equal(trace[start + 1].operation, 'restore');
    assert.ok(trace.slice(start).some(entry => entry.operation === 'show'));
    assert.ok(win.isVisible());
    assert.equal(win.isMinimized(), false);
  }
  try {
    await until(() => js('document.body.dataset.ready === "true"'));
    await until(() => win.isVisible());
    const available = mode === 'available';
    assert.equal(trace[0].skipTaskbar, available);
    assert.equal(trace[1].operation, 'show');
    assert.equal((await invoke('app:info')).value.trayAvailable, available);
    checks.push('Initial native window constructor policy is set before first show; main remains visible');
    if (available) {
      assert.ok(tray && !tray.isDestroyed());
      assert.ok(tray.getBounds().width > 0 && tray.getBounds().height > 0);
      checks.push('Real tray has nonzero Windows bounds and a nonempty bundled icon');
      const profile = store.listProfiles()[0];
      const question = '任务栏回归合成问题', answer = '这是本地离线合成答案。';
      store.saveQA({ profileId: profile.id, question, answer });
      await click('session-manual'); await click('enter-meeting'); await click('audio-start');
      await until(() => js('document.body.dataset.sessionState === "running"'));
      await js(`document.getElementById('question').value=${JSON.stringify(question)}`);
      await click('ask');
      await until(() => js('document.getElementById("answer-kind").textContent === "回答完成"'));
      await js('document.querySelector("#workspace .tray-button").click()');
      await until(() => !win.isVisible());
      verifyRestore(() => tray.emit('click'), true);
      const expected = { question, answer, phase: 'paused' };
      assert.deepEqual(await state(), expected);
      assert.equal((await invoke('window:to-tray')).ok, true);
      verifyRestore(() => trayMenu.getMenuItemById('restore').click(), true);
      assert.deepEqual(await state(), expected);
      win.minimize(); await until(() => win.isMinimized());
      verifyRestore(() => tray.emit('click'), true, true);
      assert.equal((await invoke('window:to-tray')).ok, true);
      verifyRestore(() => app.emit('second-instance'), true);
      assert.deepEqual(await state(), expected);
      checks.push('Tray click, tray menu, minimized window and second-instance restore reapply skipTaskbar before showing; paused same question/answer retained');
      assert.equal((await invoke('window:to-tray')).ok, true);
      tray.destroy();
      verifyRestore(() => app.emit('second-instance'), false);
      assert.equal((await invoke('app:info')).value.trayAvailable, false);
      checks.push('Destroyed tray: second-instance recovery restores a visible window with its taskbar button enabled');
    } else {
      assert.ok(!tray);
      if (createdTray) assert.ok(createdTray.isDestroyed());
      assert.ok(await js('[...document.querySelectorAll(".tray-button")].every(button=>button.hidden)'));
      win.minimize(); await until(() => win.isMinimized());
      verifyRestore(() => app.emit('second-instance'), false, true);
      checks.push('Missing/failed tray keeps taskbar access, hides unavailable tray controls and allows minimized-window recovery');
    }
    const rejected = await invoke('window:to-tray');
    assert.equal(rejected.ok, false); assert.match(rejected.error, /托盘不可用/);
    assert.deepEqual(trace.at(-1), { operation: 'setSkipTaskbar', args: [false] });
    assert.ok(win.isVisible());
    checks.push('Unavailable tray refuses to hide the window and enables its normal taskbar entry');
    result.passed = true; result.electron = process.versions.electron; result.testDataPath = dataPath;
  } catch (error) {
    result.error = error.stack;
  } finally {
    const output = path.join(__dirname, 'artifacts', `taskbar-check-${mode}.json`);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result));
    app.once('will-quit', () => app.exit(result.passed ? 0 : 1));
    app.quit();
  }
};
process.argv.push('--self-test');
require('./main.cjs');
