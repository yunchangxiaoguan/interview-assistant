const {ipcRenderer,contextBridge}=require('electron');
contextBridge.exposeInMainWorld('bar',{
 act:id=>ipcRenderer.send('bar:do',id),
 view:fn=>ipcRenderer.on('bar:view',(_event,state)=>fn(state))
});
