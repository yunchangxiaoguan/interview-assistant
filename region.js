'use strict';
const selection = document.getElementById('selection');
const size = document.getElementById('size');
const hint = document.getElementById('hint');
let start = null;
let submitted = false;
let ready = false;
const point = event => ({ x: Math.max(0, Math.min(innerWidth, event.clientX)), y: Math.max(0, Math.min(innerHeight, event.clientY)) });
function rectAt(event) {
  const end = point(event);
  return { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y) };
}
function cancel() {
  if (submitted) return;
  submitted = true;
  window.captureRegion.cancel().catch(() => { submitted = false; hint.textContent = '取消未完成，请按 Esc 重试。'; });
}
window.addEventListener('pointerdown', event => {
  if (event.button !== 0 || submitted || !ready) return;
  start = point(event);
  document.body.setPointerCapture(event.pointerId);
  selection.style.display = 'block';
  Object.assign(selection.style, { left: `${start.x}px`, top: `${start.y}px`, width: '0px', height: '0px' });
});
window.addEventListener('pointermove', event => {
  if (!start || submitted) return;
  const r = rectAt(event);
  Object.assign(selection.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px` });
  size.textContent = `${Math.round(r.width)} × ${Math.round(r.height)}`;
});
window.addEventListener('pointerup', event => {
  if (!start || submitted || event.button !== 0) return;
  const rect = rectAt(event); start = null;
  if (rect.width < 3 || rect.height < 3) { selection.style.display = 'none'; return; }
  submitted = true;
  window.captureRegion.submit(rect).catch(() => { submitted = false; hint.textContent = '选择未完成，请重新框选或按 Esc 取消。'; });
});
window.addEventListener('pointercancel', () => { start = null; selection.style.display = 'none'; });
window.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); cancel(); } });
window.addEventListener('contextmenu', event => { event.preventDefault(); cancel(); });
if (!window.captureRegion) { hint.textContent = '截图接口未就绪，请按 Esc 关闭。'; submitted = true; }

if (window.captureRegion) {
  const snapshot = document.getElementById('snapshot');
  snapshot.onload = () => { ready = true; };
  snapshot.onerror = () => { hint.textContent = '截图预览失败，请按 Esc 取消。'; };
  window.captureRegion.image().then(({ dataUrl }) => { snapshot.src = dataUrl; })
    .catch(() => { hint.textContent = '截图预览未就绪，请按 Esc 取消。'; });
}
