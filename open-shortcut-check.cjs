'use strict';
// Windows development check: node open-shortcut-check.cjs (requires Python 3 with Tk).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { createInterface } = require('node:readline');
const { setTimeout: delay } = require('node:timers/promises');
const primary = 'Control+Alt+H', fallback = 'Control+Shift+F9';
const cases = { preferred: primary, fallback, both: null };

// A separate GUI process owns the foreground and any deliberately reserved keys.
// Only the fixture can inject, and only while its own blank window has the input desktop.
const probe = String.raw`
import sys, os, json, ctypes as c, queue, threading, time, tkinter as tk
from ctypes import wintypes as w
u = c.WinDLL('user32', use_last_error=True)
u.GetForegroundWindow.restype = u.GetAncestor.restype = w.HWND
u.GetAncestor.argtypes = [w.HWND, w.UINT]
u.OpenInputDesktop.restype = u.GetThreadDesktop.restype = w.HANDLE
def desktop_name(handle):
    name = c.create_unicode_buffer(256)
    used = w.DWORD()
    if not u.GetUserObjectInformationW(w.HANDLE(handle), 2, name, c.sizeof(name), c.byref(used)):
        raise c.WinError(c.get_last_error())
    return name.value
def input_desktop():
    active = u.OpenInputDesktop(0, False, 1)
    if not active: raise c.WinError(c.get_last_error())
    try:
        own = desktop_name(u.GetThreadDesktop(c.windll.kernel32.GetCurrentThreadId()))
        if own != desktop_name(active): raise RuntimeError('Blank fixture is not on the input desktop')
        return own
    finally: u.CloseDesktop(w.HANDLE(active))
class Keyboard(c.Structure):
    _fields_ = [('vk', w.WORD), ('scan', w.WORD), ('flags', w.DWORD), ('time', w.DWORD), ('extra', c.c_size_t)]
class Mouse(c.Structure):
    _fields_ = [('x', w.LONG), ('y', w.LONG), ('data', w.DWORD), ('flags', w.DWORD), ('time', w.DWORD), ('extra', c.c_size_t)]
class Payload(c.Union): _fields_ = [('kb', Keyboard), ('mouse', Mouse)]
class Input(c.Structure): _fields_ = [('kind', w.DWORD), ('data', Payload)]
bindings = {'Control+Alt+H': (3, [17, 18, 72]), 'Control+Shift+F9': (6, [17, 16, 120])}
def reply(obj): print(json.dumps(obj), flush=True)
root = tk.Tk()
root.title('HM shortcut test - blank foreground')
root.geometry('420x240+50+50')
root.configure(bg='white')
root.update()
hwnd = u.GetAncestor(root.winfo_id(), 2)
def front():
    deadline = time.monotonic() + 2
    while time.monotonic() < deadline:
        root.lift()
        u.SetForegroundWindow(w.HWND(hwnd))
        root.update_idletasks()
        if u.GetForegroundWindow() == hwnd: return
        time.sleep(0.05)
    raise RuntimeError('Windows did not foreground the blank fixture')
def press(key, target):
    desktop = input_desktop()
    if not u.IsWindow(w.HWND(target)): raise RuntimeError('Missing HM window')
    front()
    keys = bindings[key][1]
    if any(u.GetAsyncKeyState(v) & 0x8000 for v in set(keys + [16, 17, 18, 91, 92])):
        raise RuntimeError('Input is busy, no shortcut sent')
    events = [Input(1, Payload(kb=Keyboard(v, 0, flag, 0, 0))) for flag, seq in [(0, keys), (2, reversed(keys))] for v in seq]
    if u.GetForegroundWindow() != hwnd: raise RuntimeError('Foreground changed before input')
    sent = u.SendInput(len(events), (Input * len(events))(*events), c.sizeof(Input))
    if sent != len(events): raise RuntimeError('SendInput inserted %d events of %d' % (sent, len(events)))
    return {'sourceHwnd': hwnd, 'inputEvents': sent, 'desktop': desktop}
reserved = []
inbox = queue.Queue()
def receive():
    for line in sys.stdin: inbox.put(json.loads(line))
    inbox.put({'op': 'quit'})
def tick():
    try: msg = inbox.get_nowait()
    except queue.Empty:
        root.after(15, tick)
        return
    try:
        if msg['op'] == 'quit':
            root.quit()
            return
        if msg['op'] == 'press': reply(press(msg['key'], msg['target']))
        elif msg['op'] == 'foreground': reply(u.GetForegroundWindow() or 0)
    except Exception as err: reply({'error': str(err)})
    root.after(15, tick)
try:
    for key in sys.argv[1:]:
        mod, keys = bindings[key]
        if not u.RegisterHotKey(w.HWND(hwnd), len(reserved)+1, mod, keys[-1]):
            raise c.WinError(c.get_last_error())
        reserved.append(key)
    reply({'fixtureHwnd': hwnd, 'fixturePid': os.getpid(), 'reserved': reserved})
    threading.Thread(target=receive, daemon=True).start()
    root.after(15, tick)
    root.mainloop()
finally:
    for idx in range(len(reserved)): u.UnregisterHotKey(w.HWND(hwnd), idx+1)
    root.destroy()
`;

async function until(test, message) {
  const end = Date.now() + 8000;
  do { if (await test()) return; await delay(40); } while (Date.now() < end);
  throw new Error(message);
}

async function runCase(mode, profile) {
  const { app, globalShortcut } = require('electron');
  app.setPath('userData', profile);
  const expected = cases[mode];
  const reserve = mode === 'both' ? [primary, fallback] : mode === 'fallback' ? [primary] : [];
  const report = { mode, expected, electron: process.versions.electron, checks: [], passed: false };
  const fixture = spawn('python', ['-u', '-c', probe, ...reserve], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: fixture.stdout })[Symbol.asyncIterator]();
  async function read() {
    const line = await lines.next();
    assert.ok(!line.done, 'Blank fixture exited');
    const value = JSON.parse(line.value);
    if (value?.error) throw new Error(value.error);
    return value;
  }
  const ask = async msg => { fixture.stdin.write(JSON.stringify(msg) + '\n'); return read(); };
  try {
    report.fixture = await read();
    assert.deepEqual(report.fixture.reserved, reserve);
    const created = new Promise(resolve => app.once('browser-window-created', (_event, win) => resolve(win)));
    require('./main.cjs');
    const win = await created;
    const js = s => win.webContents.executeJavaScript(s);
    const click = id => js(`document.getElementById(${JSON.stringify(id)}).click()`);
    const phase = () => js('document.body.dataset.sessionState');
    async function visibleHint() {
      const hints = await js("Array.from(document.querySelectorAll('.open-shortcut')).filter(el => el.checkVisibility()).map(el => el.innerText)");
      assert.equal(hints.length, 1, 'Expected one visible recovery hint on the current page');
      if (expected) assert.ok(hints[0].replace(/\s/g, '').includes(expected.replace('Control', 'Ctrl')), hints[0]);
      else {
        assert.match(hints[0], /不可用|占用|冲突/);
        assert.match(hints[0], /托盘|双击/);
      }
      return hints[0];
    }
    const info = async () => {
      const reply = await js("window.assistant.invoke('app:info')");
      assert.ok(reply.ok, reply.error);
      return reply.value;
    };
    await until(async () => win.isVisible() && await js("document.body?.dataset.ready === 'true'"), 'HM did not become ready');
    const initial = await info();
    assert.equal(path.resolve(initial.dataPath), path.resolve(profile));
    assert.ok(initial.trayAvailable && initial.protected);
    report.openShortcut = initial.openShortcut;
    assert.equal(initial.openShortcut, expected, 'app:info openShortcut');
    const handle = win.getNativeWindowHandle();
    report.hmHwnd = handle.length === 8 ? Number(handle.readBigUInt64LE()) : handle.readUInt32LE();
    report.hmPid = process.pid;
    report.prepareHint = await visibleHint();
    await click('session-manual');
    await click('enter-meeting');
    await until(async () => await phase() === 'ready', 'Manual session did not open');
    report.meetingHint = await visibleHint();
    if (expected === null) {
      assert.ok(!globalShortcut.isRegistered(primary) && !globalShortcut.isRegistered(fallback));
    } else {
      assert.ok(globalShortcut.isRegistered(expected));
      await click('audio-start');
      await until(async () => await phase() === 'running', 'Manual session did not start');
      await click('audio-pause');
      await until(async () => await phase() === 'paused', 'Manual session did not pause');
      for (const scenario of ['background', 'tray', 'minimized']) {
        if (scenario === 'tray') {
          await js("document.querySelector('#workspace .tray-button').click()");
          await until(() => !win.isVisible(), 'Tray action did not hide HM');
        } else if (scenario === 'minimized') {
          win.minimize();
          await until(() => win.isMinimized(), 'HM did not minimize');
        } else assert.ok(win.isVisible() && !win.isMinimized());
        const check = { scenario, before: { visible: win.isVisible(), minimized: win.isMinimized(), protected: win.isContentProtected(), phase: await phase() } };
        report.checks.push(check);
        assert.equal(check.before.phase, 'paused');
        assert.ok(check.before.protected);
        check.input = await ask({ op: 'press', key: expected, target: report.hmHwnd });
        assert.equal(check.input.sourceHwnd, report.fixture.fixtureHwnd);
        await until(async () => {
          check.foreground = await ask({ op: 'foreground' });
          return check.foreground === report.hmHwnd && win.isFocused() && win.isVisible() && !win.isMinimized();
        }, 'Windows did not restore foreground focus to HM');
        check.after = { visible: win.isVisible(), minimized: win.isMinimized(), protected: win.isContentProtected(), phase: await phase() };
        assert.deepEqual(check.after, { visible: true, minimized: false, protected: true, phase: 'paused' });
        assert.ok((await info()).protected);
      }
    }
    report.passed = true;
  } catch (error) {
    report.error = error.stack;
  } finally {
    fixture.stdin.end();
    fs.writeFileSync(path.join(profile, 'result.json'), JSON.stringify(report));
    app.quit();
  }
}

function runAll() {
  assert.equal(process.platform, 'win32', 'Run this test on a Windows input desktop');
  const electronEnv = { ...process.env };
  delete electronEnv.ELECTRON_RUN_AS_NODE;
  const results = [];
  for (const mode of Object.keys(cases)) {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hm-open-shortcut-'));
    try {
      const run = spawnSync(require('electron'), [__filename, mode, profile, '--user-data-dir=' + profile], { env: electronEnv, timeout: 50000, encoding: 'utf8' });
      const file = path.join(profile, 'result.json');
      const result = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { mode, passed: false };
      if (run.status !== 0 || run.error || !fs.existsSync(file)) {
        result.passed = false;
        result.launchError = run.error?.message || run.stderr || 'Electron exited without a result';
      }
      results.push(result);
      console.log(mode, result.passed ? 'PASS' : result.error || result.launchError);
    } finally { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  }
  const dir = path.join(__dirname, 'artifacts');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'open-shortcut-check.json'), JSON.stringify({ testedAt: new Date().toISOString(), results }, null, 2));
  if (!results.every(r => r.passed)) process.exitCode = 1;
}
if (process.versions.electron) runCase(process.argv[2], process.argv[3]).catch(e => { console.error(e); require('electron').app.exit(1); });
else runAll();
