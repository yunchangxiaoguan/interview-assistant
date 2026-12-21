// Practice never submits a question or changes the personal library. Only
// explicit pack switches write the same per-profile IDs as individual controls.
function shuffle(list,requireChange=false){
 const a=list.slice();
 for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}
 if(requireChange&&a.length>1&&a.every((v,i)=>v===list[i]))a.push(a.shift());
 return a;
}
function text(tag,content,cls=''){
 const el=document.createElement(tag);el.textContent=content;el.className=cls;return el;
}
export function mountPacks({read,notice}){
 const $=id=>document.getElementById(id),dlg=$('pack-window'),ledger=new Map();
 const opt=$('pk-options'),out=$('pk-feedback'),filter=$('pk-unit');
 let epoch=0,ctx,paths,byId,wrong,active='core',order=[],idx=0,misses=false,unit='',pending,busy=false;
 const path=()=>paths.find(p=>p.pack===active);
 const group=p=>p.ids.filter(id=>!ctx.disabled.has(id));
 const entry=()=>byId.get(order[idx]);
 function cancel(){
  $('pk-confirm').hidden=true;dlg.querySelector('.pk-layout').inert=false;
  const prev=pending?.btn;pending=null;
  if(prev?.isConnected&&dlg.open)prev.focus();
 }
 function dismiss(){
  epoch++;if(dlg.open)dlg.close();ctx=null;pending=null;
 }
 dlg.onclose=()=>{if(!dlg.open){ctx=null;epoch++;opt.replaceChildren();out.replaceChildren();$('pk-owner').textContent='';}};
 dlg.oncancel=e=>{if(pending){e.preventDefault();if(!busy)cancel();}};
 $('pk-close').onclick=()=>{if(!busy)dismiss();};
 $('pk-cancel').onclick=cancel;
 function act(fn){return async()=>{
  const run=epoch;
  try{await fn();}
  catch(e){if(run!==epoch)return;if(dlg.open){$('pk-alert').hidden=false;$('pk-alert').textContent=e.message;}else notice(e.message);}
 };}
 function renderPacks(){
  const list=$('pk-packs');list.replaceChildren();
  for(const p of paths){
   const n=group(p).length,total=p.ids.length;
   const card=text('div','','pk-tile'),select=text('button','','pk-name');
   card.dataset.pack=p.pack;card.dataset.selected=String(p.pack===active);
   select.setAttribute('aria-pressed',String(active===p.pack));
   const info=n===total?(p.pack==='core'?'44 主问 · 44 追问':total+' 题 · '+new Set(p.ids.map(id=>byId.get(id).unit)).size+' 个专题'):n+' / '+total+' 已启用';
   select.append(text('strong',p.name),text('small',info));
   select.onclick=()=>switchTo(p.pack);
   const flip=text('button',n?'开':'关','pk-switch');
   flip.setAttribute('role','switch');flip.setAttribute('aria-checked',String(n>0));
   flip.setAttribute('aria-label',p.name+'整组启停');
   flip.title=n?'停用本组全部题目':'启用本组全部题目';
   flip.onclick=()=>{
    pending={btn:flip,path:p,enable:n===0,ids:n?group(p):p.ids.slice()};
    $('pk-confirm-text').textContent='为当前人物'+(n?'停用':'启用')+'「'+p.name+'」的 '+pending.ids.length+' 道题？'+(n?'之后整组开启会启用本组全部题目。':'');
    $('pk-apply').textContent=n?'确认停用':'全部启用';
    $('pk-confirm').hidden=false;dlg.querySelector('.pk-layout').inert=true;$('pk-cancel').focus();
   };
   card.append(select,flip);list.append(card);
  }
 }
 $('pk-apply').onclick=act(async()=>{
  if(!pending||busy||!ctx?.valid())return;
  const run=epoch,task=pending;
  $('pk-alert').hidden=true;busy=true;
  $('pk-apply').disabled=$('pk-close').disabled=$('pk-cancel').disabled=true;
  try{
   await ctx.change(task.ids,task.enable);
   if(epoch!==run||!ctx?.valid())return;
   for(const id of task.ids)if(task.enable)ctx.disabled.delete(id);else ctx.disabled.add(id);
   cancel();
   if(task.path.pack===active)switchTo(active);
   else renderPacks();
   $('pk-packs').querySelector('[data-pack="'+task.path.pack+'"] .pk-switch')?.focus();
  }finally{busy=false;$('pk-apply').disabled=$('pk-close').disabled=$('pk-cancel').disabled=false;}
 });
 function resetOrder(random=false){
  let ids=group(path()).filter(id=>{
   const r=byId.get(id);
   return (!misses||wrong.has(id))&&(!unit||r.unit===unit||unit==='variants'&&r.stage==='换条件');
  });
  if(random){
   const groups=new Map();
   for(const id of ids){const k=byId.get(id).parent||id;if(!groups.has(k))groups.set(k,[]);groups.get(k).push(id);}
   ids=shuffle([...groups.values()],true).flat();
  }
  order=ids;idx=0;draw();
 }
 function switchTo(key){
  active=key;unit='';misses=false;
  renderPacks();
  const units=[...new Set(path().ids.map(id=>byId.get(id).unit))];
  filter.replaceChildren(new Option('全部专题',''),...units.map(u=>new Option(u,u)));
  if(active!=='core')filter.add(new Option('换条件练习','variants'));
  resetOrder();
 }
 function tally(){
  const n=group(path()).filter(id=>wrong.has(id)).length;
  $('pk-misses').textContent='本次错题 '+n;
  $('pk-misses').setAttribute('aria-pressed',String(misses));
  $('pk-misses').title='本次打开软件期间，当前人物在这一组答错且尚未改对的题目';
 }
 function explain(row,picked,permutation){
  out.replaceChildren();
  const result=text('div','','pk-answer');
  if(row.choice){
   const right='ABCD'[permutation.indexOf(0)],ok=picked===0;
   result.append(text('strong',(ok?'答对了':'再想一遍')+' · 正确选项 '+right,ok?'pk-pass':'pk-retry'));
   if(!ok)result.append(text('p','你选的 '+('ABCD'[permutation.indexOf(picked)])+'　'+row.choice.reasons[picked],'pk-why'));
  }
  result.append(text('small','可以这样说'),text('p',row.oral||row.answer,'pk-say'));
  out.append(result);
  if(row.choice||row.oral){
   const more=document.createElement('details');
   more.append(text('summary',row.choice?'逐项看解析':'展开详细讲解'));
   if(row.choice){
    permutation.forEach((oi,j)=>{
     const item=text('div','','pk-reason');
     item.append(text('strong','ABCD'[j]+' · '+(oi===0?'正确':'易错')+'　'+row.choice.options[oi]),text('p',row.choice.reasons[oi]));
     more.append(item);
    });
   }else more.append(text('p',row.answer));
   out.append(more);
  }
  out.scrollIntoView({block:'nearest'});
 }
 function draw(){
  const r=entry(),empty=!r,off=!group(path()).length;
  const back=$('pk-back'),next=$('pk-next'),show=$('pk-show'),q=$('pk-question');
  $('pk-scroll').scrollTop=0;opt.replaceChildren();out.replaceChildren();tally();
  $('pk-count').textContent=empty?'0 题':(idx+1)+' / '+order.length;
  $('pk-mix').disabled=order.length<2;filter.disabled=off;
  $('pk-misses').hidden=active==='core';$('pk-misses').disabled=off;
  back.disabled=!idx;next.disabled=empty;show.hidden=empty||!!r?.choice;
  $('pk-meta').textContent=path().name;
  next.textContent='下一题';
  if(empty){
   q.textContent=off?'本组已关闭':misses?'这个范围暂时没有错题':'这个范围暂无已启用的题目';
   out.append(text('p',off?'在左侧打开本组，或逐题选择要启用的问答。':misses?'可以切换专题，或再次点击「本次错题」回到所有练习。':'请切换专题，或到逐题管理中启用需要的题目。','pk-blank'));
   return;
  }
  const follow=r.parent&&r.parent!==r.id;
  const meta=[r.unit,r.code,follow?'追问':r.choice?r.stage:'主问'];
  $('pk-meta').textContent=meta.join('　·　');
  q.textContent=r.question;
  const nextRow=byId.get(order[idx+1]);
  next.textContent=nextRow?(nextRow.parent===r.id?'接着练追问':'下一题'):'再练一轮';
  if(!r.choice){
   show.textContent='看口述答案';show.setAttribute('aria-expanded','false');
   show.onclick=()=>{
    if(!out.childElementCount)explain(r);
    else out.replaceChildren();
    show.setAttribute('aria-expanded',String(!!out.childElementCount));
    show.textContent=out.childElementCount?'遮住答案':'看口述答案';
   };
  }else{
   const permutation=shuffle([0,1,2,3]);
   for(const [j,oi] of permutation.entries()){
    const b=text('button','','pk-opt');b.append(text('b','ABCD'[j]),text('span',r.choice.options[oi]));
    b.onclick=()=>{
     if(!ctx?.valid()||entry()!==r||b.disabled)return;
     if(oi)wrong.add(r.id);else wrong.delete(r.id);
     tally();
     for(const [k,node] of Array.from(opt.children).entries()){
      node.disabled=true;
      const hit=permutation[k]===0;
      if(hit||b===node){
       node.classList.add(hit?'correct':'incorrect');
       node.append(text('small',hit?'正确':'你的选择'));
      }
     }
     explain(r,oi,permutation);next.focus({preventScroll:true});
    };
    opt.append(b);
   }
  }
 }
 filter.onchange=()=>{unit=filter.value;resetOrder();};
 $('pk-mix').onclick=()=>resetOrder(true);
 $('pk-misses').onclick=()=>{misses=!misses;unit='';filter.value='';resetOrder();};
 $('pk-back').onclick=()=>{if(idx>0){idx--;draw();}};
 $('pk-next').onclick=()=>{if(idx+1<order.length){idx++;draw();}else resetOrder(true);};
 $('pk-browse').onclick=act(async()=>{
  if(!ctx?.valid())return;
  const session=ctx,name=path().name;dismiss();await session.browse(name);
 });
 const open=async()=>{
  const run=++epoch;
  try{
  const snapshot=await read();
  if(run!==epoch||!snapshot?.valid())return;
  ctx=snapshot;paths=ctx.paths.filter(p=>p.pack);
  byId=new Map(ctx.entries.filter(r=>r.pack).map(r=>[r.id,r]));
  if(!ledger.has(ctx.owner))ledger.set(ctx.owner,new Set());
  wrong=ledger.get(ctx.owner);
  $('pk-owner').textContent=ctx.name;
  $('pk-alert').hidden=true;cancel();switchTo('core');dlg.showModal();
  }catch(e){if(run===epoch)notice(e.message);}
 };
 $('pack-open').onclick=open;$('pack-manage').onclick=open;
 return {dismiss};
}
