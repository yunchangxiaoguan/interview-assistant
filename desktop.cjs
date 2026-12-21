'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// Ratios come from the returned image, since thumbnail sizes can differ from the request.
function mapRegionToPixels(rect, logicalSize, imageSize) {
  if (![rect?.x, rect?.y, rect?.width, rect?.height, logicalSize?.width,
    logicalSize?.height, imageSize?.width, imageSize?.height].every(Number.isFinite) ||
    logicalSize.width <= 0 || logicalSize.height <= 0 || imageSize.width <= 0 ||
    imageSize.height <= 0 || rect.width <= 0 || rect.height <= 0) throw new Error('INVALID_REGION');
  const sx = imageSize.width / logicalSize.width, sy = imageSize.height / logicalSize.height;
  const x = Math.max(0, Math.min(imageSize.width, Math.floor(rect.x * sx)));
  const y = Math.max(0, Math.min(imageSize.height, Math.floor(rect.y * sy)));
  const right = Math.max(0, Math.min(imageSize.width, Math.ceil((rect.x + rect.width) * sx)));
  const bottom = Math.max(0, Math.min(imageSize.height, Math.ceil((rect.y + rect.height) * sy)));
  if (right <= x || bottom <= y) throw new Error('EMPTY_REGION');
  return { x, y, width: right - x, height: bottom - y };
}

function createTaskGate() {
  let current = null;
  return {
    begin(id) { if (current !== null) return false; current = id; return true; },
    isCurrent(id) { return current !== null && current === id; },
    finish(id) { if (current !== id || current === null) return false; current = null; return true; }
  };
}

function secureWindow(options, preload) {
  const { BrowserWindow } = require('electron');
  const win = new BrowserWindow({ ...options, show: false, webPreferences: {
    preload, contextIsolation: true, sandbox: true, nodeIntegration: false,
    webSecurity: true, devTools: false
  }});
  win.setContentProtection(true);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.on('will-attach-webview', event => event.preventDefault());
  return win;
}

const windowOpacityLevels = [100, 90, 80, 70, 60, 50, 40];

function openWindowOpacity(file) {
  if (process.platform !== 'win32') return null;
  let percent = 100;
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (windowOpacityLevels.includes(saved)) percent = saved;
  } catch { /* A missing or unreadable preference starts at full opacity. */ }
  return {
    get percent() { return percent; },
    levels: windowOpacityLevels,
    set(win, next) {
      if (!windowOpacityLevels.includes(next)) throw new Error('请选择有效的窗口不透明度。');
      if (next === percent) return;
      try {
        fs.writeFileSync(file + '.tmp', JSON.stringify(next));
        fs.renameSync(file + '.tmp', file);
      } catch { throw new Error('无法保存窗口不透明度，请检查本地数据目录。'); }
      win.setOpacity(next / 100);
      percent = next;
    }
  };
}

function createMainWindow({ preload, html, skipTaskbar = false, opacityPercent = 100 }) {
  const win = secureWindow({ width: 1360, height: 900, minWidth: 980, minHeight: 640,
    title: 'HM', backgroundColor: '#10151f', autoHideMenuBar: true, skipTaskbar }, preload);
  if (opacityPercent !== 100 && process.platform === 'win32') win.setOpacity(opacityPercent / 100);
  win.once('ready-to-show', () => { if (!win.isDestroyed()) win.show(); });
  win.loadFile(html);
  return win;
}

function installScreenshotHandlers({ ipcMain, globalShortcut, getWindow, preload, enabled=true, onShortcut }) {
  const { desktopCapturer, screen } = require('electron');
  const gate = createTaskGate();
  let task = null;
  let disposed = false;
  const shortcut = 'CommandOrControl+Shift+S';
  const send = (channel, value) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, value);
  };
  const authorized = (event, win) => win && !win.isDestroyed() &&
    event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame;
  const requireMain = event => { if (!authorized(event, getWindow())) throw new Error('UNAUTHORIZED'); };
  const displays = () => screen.getAllDisplays().map(d => ({ id: String(d.id),
    label: d.label || `显示器 ${d.id}`, bounds: d.bounds, scaleFactor: d.scaleFactor,
    primary: d.id === screen.getPrimaryDisplay().id }));

  function finish(id) {
    if (!gate.finish(id)) return null;
    const done = task; task = null;
    clearTimeout(done.timer);
    if (done.overlay && !done.overlay.isDestroyed()) done.overlay.destroy();
    if (done.main && !done.main.isDestroyed()) {
      done.main.removeListener('closed', done.onMainClosed);
      if (done.restoreMain) done.main.show();
    }
    done.image = null;
    return done;
  }
  function cancelCapture() {
    if (!task) return { status: 'idle' };
    const requestId = task.id;
    finish(requestId);
    send('capture:cancelled', { requestId, status: 'cancelled' });
    return { status: 'cancelled', requestId };
  }
  function fail(id, code, safeMessage) {
    if (!finish(id)) return;
    send('capture:error', { requestId: id, code, safeMessage, retryable: true });
  }
  function publish(id, pixelRect) {
    if (!gate.isCurrent(id)) return;
    const t = task;
    const image = pixelRect ? t.image.crop(pixelRect) : t.image;
    const size = image.getSize();
    if (image.isEmpty()) throw new Error('EMPTY_IMAGE');
    const result = { requestId: id, sessionId:t.sessionId, imageIndex: 0, mime: 'image/png', ...size,
      dataUrl: image.toDataURL(), displayId: String(t.display.id),
      pixelRect: pixelRect || { x: 0, y: 0, ...size }, capturedAt: t.capturedAt };
    finish(id);
    send('capture:result', result);
  }
  async function acquire(t) {
    // Allow our hidden window to leave the compositor before taking a single frame.
    await new Promise(resolve => setTimeout(resolve, 180));
    if (!gate.isCurrent(t.id)) return;
    const sources = await desktopCapturer.getSources({ types: ['screen'], fetchWindowIcons: false,
      thumbnailSize: { width: Math.round(t.display.size.width * t.display.scaleFactor),
        height: Math.round(t.display.size.height * t.display.scaleFactor) } });
    if (!gate.isCurrent(t.id)) return;
    const source = sources.find(s => s.display_id === String(t.display.id));
    if (!source || source.thumbnail.isEmpty()) throw new Error('DISPLAY_CAPTURE_FAILED');
    t.image = source.thumbnail;
    t.capturedAt = new Date().toISOString();
    if (t.mode === 'screen') { publish(t.id); return; }
    const bounds = t.display.bounds;
    t.overlay = secureWindow({ ...bounds, frame: false, transparent: true,
      resizable: false, movable: false, minimizable: false, maximizable: false,
      skipTaskbar: true, alwaysOnTop: true, hasShadow: false,
      enableLargerThanScreen: true, title: '选择截图区域' }, preload);
    t.overlay.setBounds(bounds);
    t.overlay.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape') { event.preventDefault(); cancelCapture(); }
    });
    t.overlay.on('closed', () => { if (gate.isCurrent(t.id)) cancelCapture(); });
    await t.overlay.loadFile(path.join(__dirname, 'region.html'));
    if (!gate.isCurrent(t.id)) return;
    t.overlay.show(); t.overlay.focus();
  }
  function startCapture(options = {}) {
    if (!enabled) return {status:'error',code:'OFFLINE'};
    if (disposed) return { status: 'error', code: 'DISPOSED' };
    if (task) return { status: 'busy', requestId: task.id };
    if (!options || !['region', 'screen'].includes(options.mode ?? 'region'))
      return { status: 'error', code: 'INVALID_MODE' };
    const all = screen.getAllDisplays();
    const display = options.displayId === undefined ? screen.getDisplayNearestPoint(screen.getCursorScreenPoint()) :
      all.find(d => String(d.id) === String(options.displayId));
    if (!display) return { status: 'error', code: 'DISPLAY_NOT_FOUND' };
    const main = getWindow();
    if (!main || main.isDestroyed()) return { status: 'error', code: 'WINDOW_UNAVAILABLE' };
    const id = randomUUID(); gate.begin(id);
    task = { id, display, sessionId:options.sessionId, mode: options.mode ?? 'region', main, restoreMain: main.isVisible(),
      image: null, overlay: null, onMainClosed: () => cancelCapture() };
    task.timer = setTimeout(() => fail(id, 'CAPTURE_TIMEOUT', '截图等待超时，请重试。'), 60000);
    main.once('closed', task.onMainClosed);
    if (task.restoreMain) main.hide();
    void acquire(task).catch(() => fail(id, 'CAPTURE_FAILED', '截图失败，请重新选择显示器后重试。'));
    return { status: 'started', requestId: id };
  }

  ipcMain.handle('capture:displays', event => { requireMain(event); return displays(); });
  ipcMain.handle('capture:start', (event, options) => { requireMain(event); return startCapture(options); });
  ipcMain.handle('capture:cancel', event => {
    if (!authorized(event, getWindow()) && !authorized(event, task?.overlay)) throw new Error('UNAUTHORIZED');
    return cancelCapture();
  });
  ipcMain.handle('capture:region-image', event => {
    if (!task || !authorized(event, task.overlay)) throw new Error('UNAUTHORIZED');
    return { dataUrl: task.image.toDataURL() };
  });
  ipcMain.handle('capture:region-submit', (event, rect) => {
    if (!task || !authorized(event, task.overlay)) throw new Error('UNAUTHORIZED');
    const id = task.id;
    try {
      const [width, height] = task.overlay.getContentSize();
      const pixelRect = mapRegionToPixels(rect, { width, height }, task.image.getSize());
      publish(id, pixelRect);
      return { status: 'completed', requestId: id };
    } catch { fail(id, 'INVALID_REGION', '选区无效，请重新拖动选择。'); return { status: 'error', requestId: id }; }
  });
  const onDisplayChange = () => cancelCapture();
  screen.on('display-removed', onDisplayChange);
  screen.on('display-metrics-changed', onDisplayChange);
  const shortcutRegistered = enabled && globalShortcut.register(shortcut, onShortcut || (() => startCapture({ mode: 'region' })));
  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelCapture();
    if (shortcutRegistered) globalShortcut.unregister(shortcut);
    for (const name of ['capture:displays', 'capture:start', 'capture:cancel', 'capture:region-submit', 'capture:region-image']) ipcMain.removeHandler(name);
    screen.removeListener('display-removed', onDisplayChange);
    screen.removeListener('display-metrics-changed', onDisplayChange);
  }
  return { dispose, startCapture, cancelCapture, shortcutRegistered };
}
module.exports = { createMainWindow, openWindowOpacity, installScreenshotHandlers, mapRegionToPixels, createTaskGate };
