'use strict';
const path=require('node:path');
function place(area,width,height,previous){
 const w=Math.min(width,area.width),h=Math.min(height,area.height);
 const cx=previous?previous.x+previous.width/2:area.x+area.width/2;
 return {width:w,height:h,x:Math.max(area.x,Math.min(area.x+area.width-w,Math.round(cx-w/2))),
  y:Math.max(area.y,Math.min(area.y+area.height-h,previous?.y??area.y+12))};
}
function installBar({owner,handle,restore,shortcut}){
 const {BrowserWindow,screen,ipcMain}=require('electron');
 let bar,compact=false,state='prepare',ready=false,previous=null;
 const visible=()=>!!bar&&!bar.isDestroyed();
 const dimensions=()=>compact?182:state==='workspace'?754:state==='prepare'?698:500;
 const send=()=>{if(!owner.isDestroyed())owner.webContents.send('bar:visibility',visible())};
 function paint(){
  if(!visible())return;
  const b=bar.getBounds(),area=screen.getDisplayMatching(b).workArea;
  bar.setBounds(place(area,dimensions(),56,b));
  if(ready)bar.webContents.send('bar:view',{state,compact,shortcut:shortcut?.replace('Control','Ctrl')||''});
 }
 function close(){
  if(!visible())return;
  previous=bar.getBounds();bar.destroy();
 }
 function open(){
  if(visible())return;
  const area=screen.getDisplayMatching(previous||owner.getBounds()).workArea;
  compact=false;
  const w=new BrowserWindow({...place(area,dimensions(),56,previous),frame:false,alwaysOnTop:true,
   title:'云长 AI · 快捷键',icon:path.join(__dirname,'favicon.ico'),transparent:true,backgroundColor:'#00000000',
   show:false,resizable:false,minimizable:false,maximizable:false,fullscreenable:false,skipTaskbar:true,
   webPreferences:{preload:path.join(__dirname,'shortcut-preload.cjs'),sandbox:true,contextIsolation:true,
    nodeIntegration:false,webSecurity:true,devTools:false}});
  bar=w;ready=false;
  w.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  w.webContents.on('will-navigate',e=>e.preventDefault());
  w.webContents.on('will-attach-webview',e=>e.preventDefault());
  w.webContents.once('did-finish-load',()=>{
   if(w!==bar||w.isDestroyed())return;
   ready=true;paint();w.showInactive();
  });
  w.once('closed',()=>{if(w===bar){bar=null;ready=false;send()}});
  w.loadFile(path.join(__dirname,'shortcut-bar.html')).catch(()=>{if(w===bar)close()});
  send();
 }
 const run=(event,id)=>{
  if(!visible()||event.sender!==bar.webContents||event.senderFrame!==bar.webContents.mainFrame||owner.isDestroyed())return;
  if(id==='close')return close();
  if(id==='compact'){compact=!compact;return paint()}
  if(id==='home')return restore();
  const allowed=state==='workspace'?['pin-answer','focus-mode','question']:state==='prepare'?['find-open','recite','next-turn']:['find-open'];
  if(allowed.includes(id)){
   restore();owner.webContents.send('bar:action',{state,id});
  }
 };
 ipcMain.on('bar:do',run);
 handle('bar:toggle',()=>{if(visible())close();else open();return visible()});
 handle('bar:page',page=>{if(['prepare','workspace','settings','knowledge','history'].includes(page)){state=page;paint()}});
 screen.on('display-removed',paint);screen.on('display-metrics-changed',paint);
 owner.once('closed',()=>{
  close();screen.removeListener('display-removed',paint);screen.removeListener('display-metrics-changed',paint);
  ipcMain.removeListener('bar:do',run);
 });
 owner.webContents.on('did-start-loading',close);
}
module.exports={place,installBar};
