import groups from './series.json' with { type: 'json' };

// Small, local line icons. Text and accessible names stay on the controls.
const art={
 gate:'M3 21V9h18v12M1.5 9Q7 8 12 3q5 5 10.5 6M6 12h12M8 21v-6h8v6M2 21h7m6 0h7',
 find:'M16 16l5 5 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0',
 bubble:'M7 3h10q4 0 4 4v8q0 4-4 4H9l-5 3v-4q-1-1-1-3V7q0-4 4-4ZM8 10v2m4-5v8m4-6v4',
 history:'M3 5v5h5M3 10a9 9 0 1 1 2 8M12 7v5l3 2',
 book:'M3 4q5-1 9 2 4-3 9-2v15q-5-1-9 2-4-3-9-2zM12 6v15',
 flag:'M6 5q0-2 2-2h8q2 0 2 2v16l-6-4-6 4z',
 library:'M3 5h4v15H3zM10 4v16m4-14 4-1 3 14-4 1z',
 out:'M6 18 18 6M7 6h11v11',
 settings:'M3 7h4m5 0h9M3 17h9m5 0h4M7 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M12 17a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
 user:'M16 8A4 4 0 1 1 8 8a4 4 0 1 1 8 0M5 20a7 6 0 0 1 14 0',
 plus:'M5 12h14M12 5v14',right:'M10 6l6 6-6 6',down:'M6 9l6 6 6-6',
 shield:'M12 2 4 5v6q0 7 8 11 8-4 8-11V5zM8 12l3 3 5-6',
 wave:'M2 10v4m5-8v12m5-15v18m5-14v10m5-7v4',
 code:'M7 6l-5 6 5 6m10-12 5 6-5 6M14 4l-4 16',
 bulb:'M9 17c0-4-4-4-4-9a7 7 0 0 1 14 0c0 5-4 5-4 9zM10 21h4',
 eye:'M3 3l18 18M9 6a10 10 0 0 1 13 6 16 16 0 0 1-3 4M6 7a14 14 0 0 0-4 5q5 9 14 6M10 10a3 3 0 0 0 4 4',
 shuffle:'M3 6h2c7 0 6 12 13 12h3m-3-3 3 3-3 3M3 18h2q3 0 5-4m4-5q2-3 4-3h3m-3-3 3 3-3 3',
 arrow:'M4 12h16m-7-7 7 7-7 7',back:'M20 12H4m7-7-7 7 7 7',
 file:'M20 11V8l-6-6H6Q4 2 4 4v16q0 2 2 2h6m2-20v6h6m-12 3h6m-6 5h3m4 1h7m-3.5-3.5v7',
 chat:'M6 3h12q3 0 3 3v9q0 3-3 3h-7l-6 4v-4q-2 0-2-3V6q0-3 3-3ZM8 9h8m-8 4h4',
 filter:'M3 5h18l-7 8v6l-4 2v-8z',send:'M3 10 21 3l-7 18-3-8zM11 13 21 3',
 keyboard:'M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2ZM6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M9 15h6',
 '技术题':'M6 4h12q2 0 2 2v12q0 2-2 2H6q-2 0-2-2V6q0-2 2-2ZM9 9h6v6H9zM8 1v3m8-3v3M8 20v3m8-3v3M1 8h3m-3 8h3m16-8h3m-3 8h3',
 '业务题':'M4 7h16q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V9q0-2 2-2ZM8 7V5q0-2 2-2h4q2 0 2 2v2M2 11q10 5 20 0m-10 2v2',
 '场景题':'M12 2l10 6-10 6L2 8zM2 13l10 6 10-6M3 18l9 5 9-5',
 '项目题':'M3 6q0-2 2-2h5l3 3h6q2 0 2 2v9q0 2-2 2H5q-2 0-2-2zM3 10h18'
};
art['代码题']=art.code;
function icon(el,name){
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('class','icon');svg.setAttribute('aria-hidden','true');
 path.setAttribute('d',art[name]||art.bubble);svg.append(path);el.prepend(svg);
}

// The drill lives entirely in the renderer. No answer, mark or rehearsal enters a profile.
export function mountStudio({direct,insert,related}){
 const $=id=>document.getElementById(id);
 const pressed=(el,on)=>el.setAttribute('aria-pressed',String(!!on));
 function make(label,cb,active){
  const el=document.createElement('button');el.textContent=label;el.type='button';el.onclick=cb;
  if(active!==undefined)pressed(el,active);return el;
 }
 for(const el of document.querySelectorAll('[data-icon]'))icon(el,el.dataset.icon);
 const label=(id,text)=>{$(id).querySelector('span').textContent=text;};
 const categories=[...new Set(groups.map(g=>g.category))];
 const queue=new Set(),key=(g,i)=>g.id+'-'+i;
 const all=groups.flatMap(g=>g.turns.map((turn,i)=>({g,i,turn,id:key(g,i)})));
 let group=groups[0],pos=0,review=false,timer,started,blind=false,selected=null;
 const prepare=()=>{if(!$('prepare').classList.contains('active'))document.querySelector('[data-page=prepare]').click();};
 $('back-drill').onclick=prepare;

 // The five entries delegate to existing controls. No new file, recording or network access.
 const route=$('journey');
 function celebrate(on){
  $('offer-celebration').hidden=!on;
  route.classList.toggle('celebrating',on);
  route.setAttribute('aria-labelledby',on?'offer-title':'journey-title');
  route.setAttribute('aria-describedby',on?'offer-note':'journey-note');
  if(on)$('offer-celebration').querySelector('h2').focus();
 }
 $('journey-open').onclick=()=>{
  if(!$('prepare').classList.contains('active'))return;
  celebrate(false);
  route.showModal();
 };
 $('journey-close').onclick=()=>route.close();
 $('offer-confirm').onclick=()=>celebrate(true);
 $('offer-back').onclick=()=>{celebrate(false);$('offer-confirm').focus();};
 route.onclose=()=>celebrate(false);
 const routes={
  resume:()=>{document.querySelector('[data-page=knowledge]').click();$('resume-import').focus();},
  trial:()=>$('prep-trial').click(),
  tech:()=>{$('drill-types').querySelector('[data-type="技术题"]').click();$('drill-scroll').focus();},
  practice:()=>$('enter-meeting').click(),
  history:()=>{document.querySelector('[data-page=history]').click();$('history-search').focus();}
 };
 for(const b of route.querySelectorAll('[data-gate]'))b.onclick=()=>{
  route.close();
  routes[b.dataset.gate]();
 };
 const filterButton=$('more-filter'),filtersPane=$('advanced-filters');
 function filters(){
  const count=[...filtersPane.querySelectorAll('select')].filter(s=>s.value).length;
  filterButton.querySelector('span').textContent=count?'('+count+')':'';
  filterButton.setAttribute('aria-expanded',String(!filtersPane.hidden));
 }
 filterButton.onclick=()=>{filtersPane.hidden=!filtersPane.hidden;filters();};
 $('settings-form').addEventListener('invalid',e=>{
  const section=e.target.closest('details');if(section)section.open=true;
 },true);
 const menus=['topic-menu','window-info','key-menu'].map($);
 const closeMenus=()=>{for(const menu of menus)menu.open=false;};
 for(const m of menus)m.addEventListener('toggle',()=>{if(m.open)for(const other of menus)if(m!==other)other.open=false;});
 document.addEventListener('click',e=>{
  for(const m of menus)if(!m.contains(e.target))m.open=false;
  if(!$('prep-scope').hidden&&!e.target.closest('#prep-scope,#project-toggle')){$('prep-scope').hidden=true;scope();}
 });
 document.addEventListener('focusin',e=>{for(const m of menus)if(!m.contains(e.target))m.open=false;});
 const dialog=$('finder'),field=$('find-text'),list=$('find-list');
 let matches=[],cursor=0;
 const searchable=all.map(({g,turn})=>[g.category,g.title,turn.q,turn.lead,turn.body,turn.code,turn.cue].join(' ').toLowerCase());
 function highlight(at){
  if(!matches.length){field.removeAttribute('aria-activedescendant');return;}
  list.children[cursor]?.setAttribute('aria-selected','false');
  cursor=(at+matches.length)%matches.length;
  const row=list.children[cursor];
  row.setAttribute('aria-selected','true');field.setAttribute('aria-activedescendant',row.id);
  row.scrollIntoView({block:'nearest'});
 }
 function choose(at){
  const item=matches[at];if(!item)return;
  dialog.close();prepare();review=false;select(item.g,item.i);$('drill-scroll').focus();
 }
 function search(){
  const terms=field.value.toLowerCase().trim().split(/\s+/);
  matches=all.filter((_,i)=>terms.every(t=>searchable[i].includes(t)));
  // Prefer the candidate's actual question over incidental words in the example.
  const rank=({turn,g})=>terms.reduce((sum,t)=>sum+(turn.q.toLowerCase().includes(t)?4:g.title.toLowerCase().includes(t)||g.category.includes(t)?2:0),0);
  matches.sort((a,b)=>rank(b)-rank(a));
  const rows=matches.map(({g,i,turn},n)=>{
   const row=make('',()=>choose(n)),desc=document.createElement('small');
   row.tabIndex=-1;row.id='match-'+n;row.setAttribute('role','option');
   desc.textContent=g.category+' · '+g.title+' / '+(i?'追问 '+i:'主问');
   if(!rank({g,turn})){
    const label=document.createElement('span');label.className='found-in';label.textContent='答案匹配';desc.append(label);
   }
   const title=document.createElement('span'),lower=turn.q.toLowerCase();
   const term=terms.find(t=>t&&lower.includes(t));
   if(term){
    const at=lower.indexOf(term),hit=document.createElement('mark');
    hit.textContent=turn.q.slice(at,at+term.length);title.append(turn.q.slice(0,at),hit,turn.q.slice(at+term.length));
   }else title.textContent=turn.q;
   row.append(desc,title);return row;
  });
  list.replaceChildren(...rows);list.scrollTop=0;
  if(!rows.length)list.textContent='没找到匹配的练习。试试更短的关键词，或到公共题库查找。';
  $('find-status').textContent='本地练习 · '+rows.length+' / '+all.length+' 问';
  highlight(0);
 }
 function openSearch(){
  if(work.classList.contains('active')||document.querySelector('dialog[open]'))return;
  closeMenus();field.value='';dialog.showModal();search();field.focus();
 }
 $('find-open').onclick=openSearch;$('find-close').onclick=()=>dialog.close();
 dialog.onclick=e=>{if(e.target===dialog){
  const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();
 }};
 field.oninput=search;
 field.onkeydown=e=>{
  if(e.isComposing||e.keyCode===229)return;
  if(e.key==='Enter'){e.preventDefault();choose(cursor);}
  if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();highlight(cursor+(e.key==='ArrowDown'?1:-1));}
 };
 document.addEventListener('keydown',e=>{
  if(e.defaultPrevented||e.isComposing||e.keyCode===229||(work.classList.contains('active')&&e.key!=='Escape')||document.querySelector('dialog[open]'))return;
  if((e.ctrlKey||e.metaKey)&&!e.shiftKey&&!e.altKey&&e.key.toLowerCase()==='k'){e.preventDefault();openSearch();}
  if(e.key==='Escape'){
   for(const menu of menus)if(menu.open){menu.open=false;menu.querySelector('summary').focus();return;}
   if(!$('prep-scope').hidden){$('prep-scope').hidden=true;scope();$('project-toggle').focus();}
  }
 });

 const toggle=(id,on)=>{pressed($(id),on);return on;};
 const clock=()=>{
  const sec=Math.floor((performance.now()-started)/1000);
  $('recall-time').textContent=[Math.floor(sec/60),sec%60].map(v=>String(v).padStart(2,'0')).join(':');
 };
 function recall(on){
  clearInterval(timer);blind=on;
  $('recall').hidden=!blind;$('drill-a').hidden=blind;
  $('cues').hidden=true;$('hint-button').textContent='看关键词';
  label('recite',blind?'说完了，看答案':'遮住答案练一遍');
  if(blind){started=performance.now();clock();timer=setInterval(clock,500);}
  $('drill-scroll').scrollTop=0;
 }
 function select(g,i,hide=false){
  if($('topic-menu').open){$('topic-menu').open=false;$('topic-menu').querySelector('summary').focus();}
  group=g;pos=i;render();recall(hide);}
 function render(){
  const t=group.turns[pos],k=key(group,pos);
  for(const button of $('drill-types').children)pressed(button,!review&&button.dataset.type===group.category);
  $('mark-count').textContent=queue.size;
  $('path-type').textContent=review?'待重练':group.category;
  $('topic-name').textContent=group.title+(review?' · '+(pos?'追问 '+pos:'主问'):'');
  $('review-queue').disabled=!queue.size;pressed($('review-queue'),review);
  $('topics').replaceChildren(...(review?
   all.filter(x=>queue.has(x.id)).map(x=>make(x.g.title+' · '+(x.i?'追问 '+x.i:'主问'),()=>select(x.g,x.i,true),x.id===k)):
   groups.filter(g=>g.category===group.category).map(g=>make(g.title,()=>select(g,0),g===group))));
  const refocus=$('turns').contains(document.activeElement);
  $('turns').replaceChildren(...group.turns.map((_,i)=>make(i?'追问 '+i:'主问',()=>{
    if(review&&!queue.has(key(group,i)))review=false;
    select(group,i);
  },pos===i)));
  if(refocus)$('turns').children[pos].focus();
  $('parent-q').hidden=!pos;$('parent-q').textContent=pos?'原题  '+group.turns[0].q:'';
  $('role-note').hidden=group.category!=='项目题';
  $('drill-q').textContent=t.q;
  $('drill-lead').textContent=t.lead;$('drill-body').textContent=t.body;
  $('cues').textContent=t.cue;
  $('example-code').hidden=!t.code;$('example-code').open=false;
  $('example-code').querySelector('pre').textContent=t.code||'';
  $('explain').open=false;$('explain').querySelector('p').textContent=group.note+'\n复述时可以记住'+t.cue+'。';
  label('next-turn',review?'下一道重练':pos===group.turns.length-1?'换一组':'下一问');
  label('mark',toggle('mark',queue.has(k))?'移出重练':'加入重练');
 }
 $('drill-types').replaceChildren(...categories.map(type=>{
  const button=make(type,()=>{prepare();review=false;select(groups.find(g=>g.category===type),0);});
  button.dataset.type=type;icon(button,type);
  const count=all.filter(x=>x.g.category===type).length;
  button.dataset.count=count;button.setAttribute('aria-label',type+'，共 '+count+' 问');
  return button;
 }));
 $('review-queue').onclick=()=>{
  const away=!$('prepare').classList.contains('active');
  prepare();review=away||!review;
  if(!review)return select(group,pos);
  const first=all.find(x=>queue.has(x.id));if(first)select(first.g,first.i,true);
 };
 $('mark').onclick=()=>{
  const k=key(group,pos);
  if(queue.has(k))queue.delete(k);else queue.add(k);
  if(review){
   const next=all.find(x=>queue.has(x.id));
   if(next)return select(next.g,next.i,true);
   review=false;
  }
  render();$('mark').focus();
 };
 $('next-turn').onclick=()=>{
  if(review){
   const list=all.filter(x=>queue.has(x.id)),at=list.findIndex(x=>x.id===key(group,pos));
   const x=list[(at+1)%list.length];return select(x.g,x.i,true);
  }
  if(pos===group.turns.length-1)select(groups[(groups.indexOf(group)+1)%groups.length],0);
  else select(group,pos+1);
 };
 $('shuffle').onclick=()=>{
  const options=all.filter(x=>x.id!==key(group,pos)&&(!review||queue.has(x.id)));
  const next=options[Math.floor(Math.random()*options.length)];
  if(next)select(next.g,next.i,true);else recall(true);
 };
 $('recite').onclick=()=>recall(!blind);
 $('hint-button').onclick=()=>{
  $('cues').hidden=!$('cues').hidden;$('hint-button').textContent=$('cues').hidden?'看关键词':'收起关键词';
 };
 const scope=()=>{
  const fields=[$('condition-project'),$('condition-version')].map(i=>i.value.trim()).filter(Boolean);
  label('project-toggle','项目条件'+(fields.length?' ('+fields.length+')':''));
  const enabled=$('prep-use-personal').checked;
  $('project-toggle').classList.toggle('filtered',enabled&&!!fields.length);
  $('project-toggle').title=enabled?(fields.length?'已设置 '+fields.length+' 项条件，点击核对':'设置项目或技术版本'):'当前不使用预设条件';
  $('scope-disabled').hidden=enabled;
  $('project-toggle').setAttribute('aria-expanded',String(!$('prep-scope').hidden));
 };
 $('prep-scope').addEventListener('input',scope);
 $('project-toggle').onclick=()=>{$('prep-scope').hidden=!$('prep-scope').hidden;scope();if(!$('prep-scope').hidden)$('condition-project').focus();};
 $('direct-form').onsubmit=e=>{e.preventDefault();direct();};
 $('direct-text').onkeydown=e=>{
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){
   e.preventDefault();if(!e.repeat)$('direct-form').requestSubmit();
  }
 };
 $('direct-text').oninput=()=>$('direct-text').classList.toggle('multi',$('direct-text').value.length>50||$('direct-text').value.includes('\n'));
 $('bank-jump').onclick=()=>{
  document.querySelector('[data-page=knowledge]').click();
  $('common-bank').open=true;$('common-heading').focus();$('common-heading').scrollIntoView({block:'start'});
 };
 const work=$('workspace'),card=$('answer').closest('article');
 let lines=[],line=0;
 function readLine(index){
  line=index;
  const active=toggle('line-only',line>=0);
  work.classList.toggle('lead-read',active);
  $('sentence-reader').hidden=!active;
  $('line-only').textContent=active?'看完整回答':'只看首句';
  $('current-line').textContent=lines[line]||'';
  $('line-index').textContent=active?(line+1)+' / '+lines.length:'';
  $('prev-line').disabled=line<=0;$('next-line').disabled=line>=lines.length-1;
 }
 $('line-only').onclick=()=>{readLine(line<0?0:-1);card.scrollTop=0;};
 $('prev-line').onclick=()=>readLine(line-1);
 $('next-line').onclick=()=>readLine(line+1);
 for(const [id,cls] of [['larger-type','big-read'],['focus-mode','focus-read']]){
  $(id).onclick=()=>{
   const yes=toggle(id,work.classList.toggle(cls));
   if(id==='focus-mode')$(id).textContent=yes?'退出专注':'专注';
   card.scrollTop=0;
  };
 }
 let cloudReady=false,typing=false,coaching=false,model=false;
 function updateReady(){
  if($('ready-card').hidden)return;
  $('ready-options').hidden=typing;
  if(typing){
   $('ready-title').textContent=coaching?'先自己说，再看参考答案':'准备好第一道题了吗？';
   $('ready-note').textContent='点下方「开始面试」，输入问题后发送。本场不采集声音。'+(model?'生成时可能向模型发送问题、上下文和允许使用的资料。':'问答保存在本机。');
   return;
  }
  const sources=['source-system','source-mic'].filter(id=>$(id).checked);
  const save=!$('review-options').hidden&&$('review-save').checked;
  const local=save&&$('review-offline').checked;
  const offline=work.classList.contains('offline-mode');
  $('ready-title').textContent='开始前，核对本场设置';
  $('ready-sources').textContent=sources.map(id=>id==='source-mic'?'我的麦克风':'系统声音').join(' + ')||'未选择';
  $('ready-save').textContent=save?'按音源保存':'不保存录音';
  $('ready-cloud').textContent=offline?'离线练习已停用':local?'本场已关闭':!cloudReady?'未配置语音密钥':'所选声音将发送给百炼';
  $('ready-note').textContent=!sources.length?'请在右侧勾选至少一种声音来源，或返回准备页选择手动输入。':
   !save&&(offline||!cloudReady)?'语音转写不可用。可返回准备页选择「仅手动输入问题」，或经双方同意后选择本机录音。':
   (offline||local||!cloudReady?'本场无法自动转写，可以手动输入问题。':'可在右侧调整声音来源和转写选项。')+
   '请先征得双方同意，再点下方「'+$('audio-start').textContent+'」。'+(model?'生成时问题和相关资料可能发给模型。':'');
 }
 for(const id of ['source-system','source-mic','review-save','review-offline'])$(id).addEventListener('change',updateReady);
 function phase(next,manual,coach){
  typing=manual;coaching=coach;
  $('ready-card').hidden=next!=='ready';
  if(next==='ready')queueMicrotask(updateReady);
  work.classList.toggle('keyboard-mode',manual&&!coach);
  $('manual-side').hidden=!manual||coach;
  $('work-mode').textContent=coach?'先答后看':manual?'文字练习':'模拟面试';
  $('focus-mode').disabled=next==='ready'&&!manual;
  if(next==='outside'){
   work.classList.remove('focus-read');toggle('focus-mode',false);$('focus-mode').textContent='专注';
   scope();
  }
  for(const b of $('practice-links').children)b.disabled=next!=='running';
  $('add-next').disabled=next!=='running';
 }
 let nearby=0,query='';
 const relatedNode=$('related-practice'),results=$('related-list');
 relatedNode.ontoggle=async()=>{
  const stamp=++nearby;
  results.replaceChildren();
  if(!relatedNode.open||!query||relatedNode.hidden)return;
  results.textContent='正在查找本地题库…';
  try{
   const entries=await related(query);
   if(stamp!==nearby||!relatedNode.open||relatedNode.hidden)return;
   results.textContent=entries.length?'以下是独立的公共练习。请核对题目条件，不能作为个人经历。':'没找到相近题。试试写明技术名词、业务对象和限制条件。';
   for(const item of entries){
    const d=document.createElement('details'),s=document.createElement('summary');
    s.textContent='#'+item.id+'　'+item.question;d.append(s);
    for(const part of [item,...(item.followups||[])]){
     if(part!==item){
      const title=document.createElement('strong');title.textContent=part.question;d.append(title);
     }
     const p=document.createElement('p');p.textContent=part.answer;d.append(p);
    }
    results.append(d);
   }
  }catch(err){if(stamp===nearby)results.textContent='本地题库读取失败，请收起后重试。';}
 };
 function paint(view,latest){
  const canBrowse=view?.completed&&view.mode==='answer'&&!view.requestImages?.length;
  if(!canBrowse||view?.requestId!==selected){
   nearby++;relatedNode.open=false;results.replaceChildren();
  }
  relatedNode.hidden=!canBrowse;query=canBrowse?view.question:'';
  const finished=view?.mode==='answer'&&view.completed&&!/核对本人分工|核对项目模型|澄清|未覆盖|仅提示|相近题/.test(view.route||'');
  const lead=finished&&$('answer')._lead;
  const canShorten=!!lead&&view.text.length>lead.textContent.length&&!/`{3}/.test(view.text);
  if(!canShorten||selected!==view?.requestId||!lines.length){
   lines=canShorten?view.text.split(/(?<=[。！？!?])(?!(?:[”’」』]|[。！？!?]))|(?<=[。！？!?][”’」』])|(?<=\.)\s+(?=[A-Z])/u).map(s=>s.trim()).filter(Boolean):[];
   if(lines.length>1&&lead.textContent.length>lines[0].length&&lead.textContent.trim().endsWith(lines[1])){
    lines.splice(0,2,lead.textContent.trim());
   }
   readLine(-1);
  }
  $('line-only').hidden=lines.length<2;
  selected=view?.requestId;
  const unit=finished?groups.find(g=>g.id===view.series?.id):null;
  const turn=unit?.turns[view.series.index];
  const next=unit?.turns[view.series.index+1];
  const enabled=latest&&$('followup').checked&&next;
  $('extend').hidden=!turn?.code&&!enabled;
  $('live-code').hidden=!turn?.code;
  if($('live-code').dataset.key!==selected){
   $('live-code').open=false;$('live-code').dataset.key=selected||'';
   $('live-code').querySelector('pre').textContent=turn?.code||'';
  }
  $('add-next').hidden=!enabled;
  $('add-next').textContent=enabled?'接着问  '+next.q:'';
  $('add-next').onclick=enabled?()=>insert(next.q):null;
 }
 $('practice-links').replaceChildren(...['hybrid','value','loop','sql'].map(id=>{
  const g=groups.find(g=>g.id===id);
  return make(g.turns[0].q,()=>insert(g.turns[0].q));
 }));
 function settings(s){
  cloudReady=!!s.asrKeyConfigured;model=!!s.keyConfigured;
  $('capture-key').hidden=!!s.offlinePractice;
  $('settings-warning').hidden=!s.settingsWarning;
  $('settings-warning').textContent=s.settingsWarning?s.settingsWarning+' 保存前会备份原配置。':'';
  $('offline-service').hidden=!s.offlinePractice;
  if(s.offlinePractice){
   for(const el of $('settings-form').elements)el.disabled=true;
   $('check-services').disabled=true;
  }
  $('desk-mode').textContent=s.offlinePractice?'离线练习':s.keyConfigured?'已配置文字模型':'本地文字答题';
  $('send-note').textContent=s.keyConfigured?'保存本场，生成时向模型发送问题、上下文和相关资料。':'文字答题保存在本机，不采集声音。';
  $('manual-privacy').textContent=s.keyConfigured?'本场不采音。生成时问题、上下文与允许使用的资料可能发送给模型。':'本场不采音。文字问答使用本机资料。';
  $('direct-go').disabled=false;
  work.classList.toggle('offline-mode',!!s.offlinePractice);
 }
 function reset(){
  closeMenus();if(dialog.open)dialog.close();field.value='';list.replaceChildren();
  queue.clear();review=false;select(groups[0],0);
  $('direct-text').value='';$('direct-text').classList.remove('multi');$('prep-scope').hidden=true;scope();
 }
 reset();
 return {settings,phase,paint,reset,filters,scope,historyHint:text=>{$('empty-history-title').textContent=text;},page:name=>{closeMenus();$('prep-scope').hidden=true;if(name!=='prepare'&&blind)recall(false);if(name==='prepare')scope();}};
}
