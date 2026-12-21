const { contextBridge, ipcRenderer } = require('electron');

const channels = new Set(['bar:page','bar:toggle','window:to-tray','window:get-opacity','window:set-opacity','app:info', 'profiles:list', 'profiles:save', 'profiles:delete',
  'documents:list', 'documents:save', 'documents:delete', 'documents:import',
  'qa:list', 'qa:save', 'qa:delete', 'qa:preview', 'qa:import', 'knowledge:search', 'common:list','common:themes','common:paths','common:disabled','common:enable','knowledge:enable',
  'review:begin','review:finish','review:list','review:detail','review:clip','review:open-originals','review:export','review:export-audio','review:export-qa','review:delete',
  'history:list', 'history:delete', 'settings:get', 'settings:save', 'settings:check',
  'answer:start', 'answer:trial', 'answer:cancel', 'answer:first-sentence', 'capture:start', 'capture:displays', 'backup:export', 'backup:import',
  'asr:start', 'asr:stop','asr:finish','asr:dialect-sentence','audio:open-volume-mixer']);
const events = new Set(['bar:action','bar:visibility','answer:event', 'capture:shortcut', 'capture:result', 'capture:cancelled', 'capture:error', 'asr:transcript', 'asr:drained','asr:status','review:error']);
contextBridge.exposeInMainWorld('assistant', {
  invoke(channel, value) {
    if (!channels.has(channel)) throw new Error('不支持的操作');
    return ipcRenderer.invoke(channel, value);
  },
  on(channel, callback) {
    if (!events.has(channel)) throw new Error('不支持的事件');
    const listener = (_event, value) => callback(value);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
  reviewEvent: value => ipcRenderer.send('review:event', value),
  audioFrame: frame => ipcRenderer.send('asr:frame', frame)
});
contextBridge.exposeInMainWorld('captureRegion', {
  submit: rect => ipcRenderer.invoke('capture:region-submit', rect),
  cancel: () => ipcRenderer.invoke('capture:cancel'),
  image: () => ipcRenderer.invoke('capture:region-image')
});
