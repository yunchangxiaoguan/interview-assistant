import groups from './series.json' with { type: 'json' };

// The drill lives entirely in the renderer. No answer, mark or rehearsal enters a profile.
export function mountStudio({direct,insert,related}){
 const $=id=>document.getElementById(id);
 const pressed=(el,on)=>el.setAttribute('aria-pressed',String(!!on));
 function make(label,cb,active){
  const el=document.createElement('button');el.textContent=label;el.type='button';el.onclick=cb;
  if(active!==undefined)pressed(el,active);return el;
 }
 const categories=[...new Set(groups.map(g=>g.category))];
 const queue=new Set(),key=(g,i)=>g.id+'-'+i;
 const all=groups.flatMap(g=>g.turns.map((turn,i)=>({g,i,turn,id:key(g,i)})));
 let group=groups[0],pos=0,review=false,timer,started,blind=false,selected=null;
 const toggle=(id,on)=>{pressed($(id),on);return on;};
 const clock=()=>{
  const sec=Math.floor((performance.now()-started)/1000);
  $('recall-time').textContent=[Math.floor(sec/60),sec%60].map(v=>String(v).padStart(2,'0')).join(':');
 };
 function recall(on){
  clearInterval(timer);blind=on;
  $('recall').hidden=!blind;$('drill-a').hidden=blind;
  $('cues').hidden=true;$('hint-button').textContent='看关键词';
  $('recite').textContent=blind?'说完了，看答案':'遮住答案练一遍';
  if(blind){started=performance.now();clock();timer=setInterval(clock,500);}
  $('drill-scroll').scrollTop=0;
 }
 function select(g,i,hide=false){group=g;pos=i;render();recall(hide);}
 function render(){
  const t=group.turns[pos],k=key(group,pos);
  for(const button of $('drill-types').children)pressed(button,!review&&button.textContent===group.category);
  $('review-queue').textContent='待重练 '+queue.size;
  $('review-queue').disabled=!queue.size;pressed($('review-queue'),review);
  $('topics').replaceChildren(...(review?
   all.filter(x=>queue.has(x.id)).map(x=>make(x.g.title+' · '+(x.i?'追问 '+x.i:'主问'),()=>select(x.g,x.i,true),x.id===k)):
   groups.filter(g=>g.category===group.category).map(g=>make(g.title,()=>select(g,0),g===group))));
  $('turns').replaceChildren(...group.turns.map((_,i)=>make(i?'追问 '+i:'主问',()=>{
    if(review&&!queue.has(key(group,i)))review=false;
    select(group,i);
  },pos===i)));
  $('parent-q').hidden=!pos;$('parent-q').textContent=pos?'原题  '+group.turns[0].q:'';
  $('role-note').hidden=group.category!=='项目题';
  $('drill-q').textContent=t.q;
  $('drill-lead').textContent=t.lead;$('drill-body').textContent=t.body;
  $('cues').textContent=t.cue;
  $('example-code').hidden=!t.code;$('example-code').open=false;
  $('example-code').querySelector('pre').textContent=t.code||'';
  $('explain').open=false;$('explain').querySelector('p').textContent=group.note+'\n复述时可以记住'+t.cue+'。';
  $('next-turn').textContent=review?'下一道重练':pos===group.turns.length-1?'换一组':'下一问';
  $('mark').textContent=toggle('mark',queue.has(k))?'移出重练':'加入重练';
 }
 $('drill-types').replaceChildren(...categories.map(type=>make(type,()=>{review=false;select(groups.find(g=>g.category===type),0);})));
 $('review-queue').onclick=()=>{
  review=!review;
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
  $('project-toggle').textContent='项目条件'+(fields.length?' ('+fields.length+')':'')+($('prep-scope').hidden?' ▾':' ▴');
  $('project-toggle').title=fields.join(' · ');
  $('project-toggle').setAttribute('aria-expanded',String(!$('prep-scope').hidden));
 };
 $('prep-scope').addEventListener('input',scope);
 $('project-toggle').onclick=()=>{$('prep-scope').hidden=!$('prep-scope').hidden;scope();};
 $('direct-form').onsubmit=e=>{e.preventDefault();direct();};
 $('direct-text').onkeydown=e=>{
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){
   e.preventDefault();if(!e.repeat)$('direct-form').requestSubmit();
  }
 };
 $('direct-text').oninput=()=>$('direct-text').classList.toggle('multi',$('direct-text').value.length>50||$('direct-text').value.includes('\n'));
 $('bank-jump').onclick=()=>{
  document.querySelector('[data-page=knowledge]').click();
  $('common-bank').open=true;$('common-heading').focus();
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
 function phase(next,manual,coach){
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
  const finished=view?.mode==='answer'&&view.completed&&!/澄清|未覆盖|仅提示|相近题/.test(view.route||'');
  const lead=finished&&$('answer')._lead;
  const canShorten=!!lead&&view.text.length>lead.textContent.length&&!/`{3}/.test(view.text);
  if(!canShorten||selected!==view?.requestId||!lines.length){
   lines=canShorten?view.text.split(/(?<=[。！？!?])(?!(?:[”’」』]|[。！？!?]))|(?<=[。！？!?][”’」』])|(?<=\.)\s+(?=[A-Z])/u).map(s=>s.trim()).filter(Boolean):[];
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
  $('desk-mode').textContent=s.offlinePractice?'离线练习':s.keyConfigured?'已配置文字模型':'本地文字答题';
  $('send-note').textContent=s.keyConfigured?'保存本场，生成时向模型发送问题、上下文和相关资料。':'文字答题保存在本机，不采集声音。';
  $('manual-privacy').textContent=s.keyConfigured?'本场不采音。生成时问题、上下文与允许使用的资料可能发送给模型。':'本场不采音。文字问答使用本机资料。';
  $('direct-go').disabled=false;
  work.classList.toggle('offline-mode',!!s.offlinePractice);
 }
 function reset(){
  queue.clear();review=false;select(groups[0],0);
  $('direct-text').value='';$('direct-text').classList.remove('multi');$('prep-scope').hidden=true;scope();
 }
 reset();
 return {settings,phase,paint,reset,page:name=>{if(name!=='prepare'&&blind)recall(false);if(name==='prepare')scope();}};
}
