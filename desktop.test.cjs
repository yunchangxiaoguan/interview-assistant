'use strict';
// This file doubles as a restricted preload for the synthetic Electron smoke test only.
if (process.type === 'renderer') {
  const { contextBridge, ipcRenderer } = require('electron');
  contextBridge.exposeInMainWorld('captureRegion', {
    submit: rect => ipcRenderer.invoke('capture:region-submit', rect),
    cancel: () => ipcRenderer.invoke('capture:cancel'),
    image: () => ipcRenderer.invoke('capture:region-image')
  });
} else if (process.type === 'browser') {
  void runElectronSmoke();
} else {
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mapRegionToPixels, createTaskGate } = require('./desktop.cjs');

test('main window sets taskbar policy before its first show and defaults to a recoverable taskbar window', () => {
  const { EventEmitter } = require('node:events');
  const source = require('node:fs').readFileSync(require.resolve('./desktop.cjs'), 'utf8');
  class Window extends EventEmitter {
    constructor(options) {
      super(); this.options = options; this.shown = false;
      this.webContents = { setWindowOpenHandler() {}, on() {} };
    }
    setContentProtection() {}
    loadFile() {}
    isDestroyed() { return false; }
    show() { this.shown = true; }
  }
  const context = { module: { exports: {} }, require: name => name === 'electron' ? { BrowserWindow: Window } : require(name) };
  require('node:vm').runInNewContext(source, context);
  for (const skipTaskbar of [undefined, false, true]) {
    const win = context.module.exports.createMainWindow({ preload: 'test.cjs', html: 'test.html', skipTaskbar });
    assert.equal(win.options.skipTaskbar, skipTaskbar ?? false);
    assert.equal(win.options.show, false);
    assert.equal(win.shown, false);
    win.emit('ready-to-show');
    assert.equal(win.shown, true);
    assert.equal(win.options.skipTaskbar, skipTaskbar ?? false);
  }
});

test('DPI mapping uses actual captured dimensions and local display coordinates', () => {
  assert.deepEqual(mapRegionToPixels({ x: 100, y: 50, width: 200, height: 100 },
    { width: 1280, height: 720 }, { width: 1920, height: 1080 }),
    { x: 150, y: 75, width: 300, height: 150 });
  // A negative-position secondary display still sends local coordinates.
  assert.deepEqual(mapRegionToPixels({ x: 0, y: 0, width: 1280, height: 720 },
    { width: 1280, height: 720 }, { width: 1600, height: 900 }),
    { x: 0, y: 0, width: 1600, height: 900 });
});
test('clipping and fractional selection preserve edge pixels, invalid rectangles fail', () => {
  assert.deepEqual(mapRegionToPixels({ x: -1, y: 1.2, width: 102, height: 98.8 },
    { width: 100, height: 100 }, { width: 150, height: 150 }),
    { x: 0, y: 1, width: 150, height: 149 });
  for (const rect of [{ x: 200, y: 0, width: 10, height: 10 },
    { x: 0, y: 0, width: 0, height: 10 }, { x: NaN, y: 0, width: 1, height: 1 }])
    assert.throws(() => mapRegionToPixels(rect, { width: 100, height: 100 }, { width: 150, height: 150 }));
});
test('cancel invalidates late asynchronous completion and duplicate requests stay single', () => {
  const gate = createTaskGate();
  assert.equal(gate.begin('first'), true);
  assert.equal(gate.begin('duplicate'), false);
  assert.equal(gate.finish('first'), true);
  assert.equal(gate.isCurrent('first'), false);
  assert.equal(gate.begin('second'), true);
  assert.equal(gate.finish('first'), false);
  assert.equal(gate.isCurrent('second'), true);
  assert.equal(gate.finish('second'), true);
  assert.equal(gate.finish('second'), false);
});

}

async function runElectronSmoke() {
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const path = require('node:path');
  const { app, BrowserWindow, ipcMain, screen, desktopCapturer, nativeImage } = require('electron');
  const { createMainWindow, installScreenshotHandlers } = require('./desktop.cjs');
  const result = { kind: 'synthetic Electron runtime test', desktopCaptured: false, checks: [] };
  let controller, main;
  const originalCapture = desktopCapturer.getSources;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function until(fn) {
    for (let i = 0; i < 200; i++) { const value = await fn(); if (value) return value; await pause(25); }
    throw new Error('Synthetic runtime check timed out');
  }
  try {
    await app.whenReady();
    app.on('window-all-closed', () => {});
    let calls = 0, release;
    let hold = false;
    const image = nativeImage.createFromBitmap(Buffer.alloc(400 * 200 * 4, 180), { width: 400, height: 200 });
    const syntheticCapture = async () => {
      calls++;
      if (hold) await new Promise(resolve => { release = resolve; });
      return [{ display_id: String(screen.getPrimaryDisplay().id), thumbnail: image }];
    };
    desktopCapturer.getSources = syntheticCapture;
    assert.equal(desktopCapturer.getSources, syntheticCapture);
    main = createMainWindow({ preload: __filename, html: path.join(__dirname, 'region.html') });
    main.show = () => {}; // The main test surface remains hidden; only synthetic selection UI may appear.
    const sent = [];
    const originalSend = main.webContents.send.bind(main.webContents);
    main.webContents.send = (channel, payload) => { sent.push({ channel, payload }); originalSend(channel, payload); };
    let unregisters = 0;
    controller = installScreenshotHandlers({ ipcMain, globalShortcut: {
      register: () => true, unregister: () => { unregisters++; }
    }, getWindow: () => main, preload: __filename });
    await until(() => !main.webContents.isLoading());
    assert.equal(main.isContentProtected(), true);
    const prefs = main.webContents.getLastWebPreferences();
    assert.equal(prefs.contextIsolation, true); assert.equal(prefs.sandbox, true); assert.equal(prefs.nodeIntegration, false);
    result.checks.push('main protection flag and isolated sandbox preferences');
    await assert.rejects(main.webContents.executeJavaScript('window.captureRegion.image()'));
    result.checks.push('main renderer cannot obtain region-only image');
    assert.equal(controller.startCapture({ mode: 'invalid' }).status, 'error');
    assert.equal(calls, 0);
    const displayId = String(screen.getPrimaryDisplay().id);
    const first = controller.startCapture({ mode: 'region', displayId });
    assert.equal(controller.startCapture({ mode: 'screen', displayId }).status, 'busy');
    const overlay = await until(() => BrowserWindow.getAllWindows().find(win => win !== main));
    await until(() => !overlay.webContents.isLoading());
    await until(() => overlay.webContents.executeJavaScript('Boolean(document.querySelector("#snapshot")?.complete && document.querySelector("#snapshot")?.naturalWidth === 400)'));
    assert.equal(overlay.isContentProtected(), true);
    const [logicalWidth, logicalHeight] = overlay.getContentSize();
    await overlay.webContents.executeJavaScript(`window.captureRegion.submit({x:0,y:0,width:${logicalWidth / 2},height:${logicalHeight / 2}})`).catch(() => {});
    const captured = await until(() => sent.find(e => e.channel === 'capture:result'));
    assert.equal(captured.payload.requestId, first.requestId);
    assert.equal(captured.payload.width, 200); assert.equal(captured.payload.height, 100);
    assert.equal(overlay.isDestroyed(), true);
    result.checks.push('real region preload/IPC and synthetic nativeImage crop 400x200 -> 200x100');
    const second = controller.startCapture({ mode: 'region', displayId });
    screen.emit('display-removed', {}, screen.getPrimaryDisplay());
    assert(sent.some(e => e.channel === 'capture:cancelled' && e.payload.requestId === second.requestId));
    await pause(250);
    assert.equal(calls, 1);
    result.checks.push('display-removal event cancels pending frame before source acquisition');
    hold = true;
    const third = controller.startCapture({ mode: 'screen', displayId });
    await until(() => release);
    controller.cancelCapture(); release();
    await pause(50);
    assert(!sent.some(e => e.channel === 'capture:result' && e.payload.requestId === third.requestId));
    result.checks.push('late synthetic capture promise discarded after cancellation');
    hold = false;
    const fourth = controller.startCapture({ mode: 'region', displayId });
    await until(() => BrowserWindow.getAllWindows().some(win => win !== main));
    main.destroy();
    await until(() => BrowserWindow.getAllWindows().length === 0);
    controller.dispose(); controller.dispose();
    assert.equal(unregisters, 1);
    result.checks.push('closing main destroys selection window; dispose is idempotent');
    result.status = 'passed';
  } catch (error) {
    result.status = 'failed'; result.error = error.message;
  } finally {
    controller?.dispose();
    for (const win of BrowserWindow.getAllWindows()) win.destroy();
    desktopCapturer.getSources = originalCapture;
    const dir = path.join(__dirname, 'artifacts'); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'desktop-synthetic-runtime.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result));
    app.exit(result.status === 'passed' ? 0 : 1);
  }
}
