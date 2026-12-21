'use strict';
const $=id=>document.getElementById(id);
for(const id of ['home','compact','close'])$(id).onclick=()=>window.bar.act(id);

window.bar.view(({state,compact,shortcut})=>{
 document.body.classList.toggle('small',compact);
 $('compact').ariaLabel=$('compact').title=compact?'展开悬浮窗':'收起悬浮窗';
 const items=state==='workspace'?[['pin-answer','固定','Ctrl+P'],['focus-mode','专注','Alt+F'],['question','输入','Ctrl+Enter 发送']]:
  [['find-open','搜索','Ctrl+K'],...(state==='prepare'?[['recite','遮答','Alt+R'],['next-turn','下一问','Alt+N']]:[])];
 const tools=$('tools');tools.replaceChildren();
 if(shortcut)items.unshift(['home','唤起',shortcut]);
 for(const [id,action,key] of items){
  const btn=document.createElement('button'),kbd=document.createElement('kbd');
  kbd.textContent=key;btn.dataset.action=id;btn.append(action,kbd);
  btn.title=id==='question'?'点击定位输入框，按 Ctrl+Enter 发送':action+' · '+(id==='home'?'全局':'主窗口内')+' '+key;
  btn.onclick=()=>window.bar.act(id);tools.append(btn);
 }
});
document.addEventListener('keydown',e=>{
 if(e.isComposing||e.repeat)return;
 if(e.key==='Escape')window.bar.act('close');
 if(e.altKey&&!e.ctrlKey&&!e.shiftKey&&e.code==='KeyK')window.bar.act('close');
});
