'use strict';
// All numbers are taken from the supplied turn, its bounded question history,
// or a previously scoped document. No model-generated figures enter arithmetic.
const numerals='零〇一二两三四五六七八九十百千万';
const valuePattern='(?:\\d+(?:\\.\\d+)?|['+numerals+']+)';
const units={十:10,百:100,千:1000,万:10000};
function number(s){
 if(!s||s.length>12)return;
 if(/^\d+(?:\.\d+)?$/.test(s))return Number(s);
 if(!/^[零〇一二两三四五六七八九十百千万]+$/u.test(s))return;
 const digits=s.replace(/[两〇]/gu,t=>t==='两'?'二':'零');
 let sum=0,last=1,d,zero=false;
 for(const c of digits){
  if(units[c]){
   if(last!==1&&units[c]>=last)return;
   if(d===undefined&&sum)return;
   last=units[c];sum+=(d??1)*last;d=undefined;zero=false;
  }else if(c==='零'){zero=true}
  else{if(d!==undefined)return;d='零一二三四五六七八九'.indexOf(c)}
 }
 // Spoken shorthand 三百二 means 320, whereas 三百零二 means 302.
 return sum+(d||0)*(zero||last<100?1:last/10);
}
function norm(s){
 return String(s).normalize('NFKC').replace(/\s+/gu,'').replace(new RegExp(valuePattern,'gu'),x=>String(number(x)??x));
}
const round=x=>Number(x.toFixed(3)), percent=(a,b)=>Number((100*a/b).toFixed(2))+'%';
function durations(s){
 const r=[];
 if(/[-负]\d|\d[-~至到]\d|\d+(?:毫秒|ms|秒)(?:到|至|~)\d|大约|左右|差不多|至少.*最多/iu.test(s))return r;
 for(const m of s.matchAll(/(\d+(?:\.\d+)?)(毫秒|ms|秒|s\b)/giu)){
  const amount=Number(m[1])*(/^(?:秒|s)$/i.test(m[2])?1000:1);
  if(!Number.isFinite(amount)||amount>86400000)return [];
  r.push({amount,start:m.index,end:m.index+m[0].length});
 }
 return r;
}
function budget(q){
 if(!/剩|留给|还能用|还有多久|还能花|还能等|还可以用|多少时间|多少毫秒|够用|够吗/.test(q)||/重叠|部分并行|混合|先后不定|分位|p(?:90|95|99)|百分位|不(?:是|能|可|全是)?(?:串行|并行)|非串行|非并行|不一定|随机/iu.test(q))return;
 // An explicitly millisecond-denominated limit can govern elided step
 // units in speech. Never infer a unit for bare stage names or mixed units.
 if(!/(?:\d秒|\ds\b|分钟|小时|元|字节|并发|费用|成本|预算金额)/i.test(q)&&/(?:最多|限时|上限|预算|总共|不超过)\d+毫秒/.test(q)){
  q=q.replace(/((?:花了|耗时|耗了|花费|用时|再用|用掉|用了|用|要)(?:了)?)(\d+)(?=[,。;?!])/gu,'$1$2毫秒');
 }
 const parts=durations(q);
 if(/(?:加上|再花|另外|再用|还要|额外).{0,12}(?:排队|传输|开销|等待|耗时|网络|开销)(?:时[间延])?(?:没算|未知|另计|没给|未定)/.test(q))return;
 if(parts.length<3||parts.length>9||/串行/.test(q)&&/并行/.test(q))return;
 const cap=parts.filter(p=>/最多|至多|总共|1共|总耗时|预算|上限|时限|不得超过|不能超过|不超过|限时|总计|控制在/.test(q.slice(Math.max(0,p.start-14),p.start).split(/[,。;?!]/).at(-1))||(/^以?内/.test(q.slice(p.end))&&/承诺|要求|保证|必须|全程|总计|规定/.test(q.slice(Math.max(0,p.start-14),p.start).split(/[,。;?!]/).at(-1))));
 if(cap.length!==1)return;
 const others=parts.filter(p=>p!==cap[0]).map(p=>p.amount);
 const parallel=/并行|同时开始/.test(q),serial=/串行|依次|顺序执行|先后执行|逐个执行/.test(q);
 if(!parallel&&!serial)return;
 // Refuse to silently drop a step with no unit.
 const rest=q.replace(/算1笔|[12](?:边|侧|方|者|路|端|处|头)(?=同时|均|都|全部|并|一起|同时开始|都好|各|完成|结束)|第\d+(?:步|段|个|项)|1(?:共|起|下|轮)/g,'').replace(/\d+(?:\.\d+)?(?:毫秒|ms|秒|s\b|步|段|项|个|道|环节)/gi,'');
 if(/\d/.test(rest))return;
 const declared=q.match(/(?:这|共|有)(\d+)(?:步|段|项|个环节)/);
 if(declared&&+declared[1]!==others.length)return;
 const spent=parallel?Math.max(...others):round(others.reduce((v,w)=>v+w,0)),left=round(cap[0].amount-spent);
 return {spent,left,limit:cap[0].amount,reason:(parallel?'这几步同时开始，要等最慢的一步，耗时':'这几步串行，'+others.join(' 加 ' )+'，合计')+spent+' 毫秒'};
}
function timeAnswer(q,prev){
 const b=budget(q);
 if(b)return (b.left<0?'已经超出'+(-b.left)+' 毫秒，后续步骤没有时间了。':'最多还剩'+b.left+' 毫秒。')+b.reason+'。总预算是'+b.limit+' 毫秒，还要给排队和传输波动留余量。';
 if(!/模型|重排|推理|慢步骤/.test(q)||!/剩|预算|机器|加不了|总时限|超时|不能加|来得及|时限|够用|怎么办/.test(q)||/并行|加上网络|取消时限|改成|换成|改为/.test(q))return;
 const inferred=q.replace(/(剩\d+毫秒.{0,24}?(?:模型|重排|推理).{0,8}?(?:要|得|需用|需要|耗时|用))(\d+)(?=[,。?!;]|$)/u,'$1$2毫秒');
 const a=durations(inferred),old=budget(prev);
 const explicit=a.length===2&&/剩|只有|留给/.test(q.slice(0,a[0].start));
 const spent=a.at(-1)?.amount,left=explicit?a[0].amount:old?.left;
 if(!(left>=0)||!(spent>0)||(!explicit&&a.length!==1))return;
 if(explicit&&old&&old.left!==left)return;
 const diff=round(spent-left),stage=/重排/.test(q)?'重排':'模型';
 const detail=old?'原来已用'+old.spent+' 毫秒，再等'+spent+' 毫秒就是'+round(old.spent+spent)+' 毫秒。':'只剩'+left+' 毫秒，'+stage+'要用'+spent+' 毫秒。';
 if(diff<=0)return '按给出的耗时算，还能留出'+(-diff)+' 毫秒。'+detail+'还得测高峰时的排队时间，才能判断能不能稳定达标。';
 return '会超出'+diff+' 毫秒。'+detail+'我会先把本地快速匹配的候选交给操作员确认，'+stage+'放到后台复核，前台不用等它。晚到的结果不能覆盖已经确认的内容。再压测一下，看后台任务会不会拖慢前台。';
}
function rankData(s){
 const q=norm(s),n=q.match(/(\d+)(?:条|个|项|份|道|例|次|句|张|笔|组)/),k=q.match(/(?:前|top)(\d+)/i);
 if(!n||!k||!/(?:命中|正确|对的|找到|找对|包含|入选|召回)/.test(q))return;
 const rest=q.replace(n[0],'').replace(k[0],'');
 const nums=rest.match(/\d+/g)||[];
 if(nums.length!==1)return;
 const [total,hit,top]=[+n[1],+nums[0],+k[1]];
 if(!total||hit>total||top<1||top>1000||total>1000000||!/错|已知|人工|标注|测试|样本|评测/.test(q))return;
 return {total,hit,top};
}
function counts(q){
 const m=[...q.matchAll(/(\d+)(条|个|项|份|道|例|次|句|张|笔|组|单|封|件|人|台)/g)];
 if(m.length!==2||m[0][2]!==m[1][2])return;
 const [total,hit]=m.map(x=>Number(x[1]));
 if(!total||hit>total||!Number.isSafeInteger(total)||!Number.isSafeInteger(hit)||total>1000000)return;
 return {total,hit,unit:m[0][2]};
}
function measureTurn(question,last,metric){
 const q=norm(question),prev=norm(last);
 if(/\d[.点]\d+(?:条|张|份|次|单|个|例|句)|[-负]\d|约有|大概有|\d到\d|预算改|延迟改|毫秒改/.test(q))return;
 const time=timeAnswer(q,prev);if(time)return {answer:time,tag:'time'};
 const c=counts(q);
 if(c&&/正常|无错|没错|没有错|本来.{0,4}对|完全正确|没问题|无问题|合格|没有问题/.test(q)&&/误报|误判|误标|标红|画了?红线|误拦|报错|被拦|误杀|错判|误拒|拦下|报警/.test(q)&&!/漏报|命中率|召回率|召回多少/.test(q)){
  const coverage=/原来|以前|之前|原先|上次/.test(q)?'只拿有问题的样本测试，看不出正常样本被误报的情况。':'';
  return {answer:coverage+'这批正常样本的误报率是'+percent(c.hit,c.total)+'。'+c.total+c.unit+'正常样本中有'+c.hit+c.unit+'被错标。还要换一批有代表性的正常样本复测，看看多出来的复核工作会不会抵消原本节省的时间。',tag:'false-positive'};
 }
 const single=/(?:第1(?:名|条|位|个)|首位|只(?:看|展示|显示|保留|给)1(?:条|个|项)|top1)/i.test(q);
 const top=+(q.match(/(?:前|top)(\d+)/i)||[])[1];
 if(single&&!top&&/只|改|现在|那|换|呢|怎么办/.test(q)&&!metric){
  const prior=+(prev.match(/(?:前|top)(\d+)/i)||[])[1];
  if(prior>1&&/排名|命中|找对|正确|找出|召回|排在/.test(prev)&&!/另一个|换场景|换个问题|换个话题/.test(q))
   return {answer:'光看前'+prior+'名的统计，不能推出第一名的结果。原来排在第二名也算命中。要保持样本和标准不动，只统计每条的第一名是否正确，再除以总条数。',tag:'rank'};
 }
 if(single&&top>1&&/正确|命中|能推|多少|有几|对多少|算对/.test(q)){
  const bound=+(q.match(/(\d+)(?:次|条|个|项|份|道|例|句|张|笔|组)/)||[])[1];
  return {answer:'推不出来。正确结果排在第二位，前'+top+'名也算命中，只显示第一名就算错。'+(bound&&/这\d+(?:次|条|个)/.test(q)&&!/一共|总共/.test(q)?'如果这'+bound+'次是全部命中，首位正确只能在 0 到 '+bound+' 次之间。':'')+'要拿原来每条结果的排名重新数一遍，才能知道首位命中率。',tag:'rank'};
 }
 if(metric&&/准确|有.{0,4}成|都是对|整体|全量|命中|对的|成功率|排名|首位|第1|正确率/.test(q)){
  const r=rankData(metric.text);
  if(!r||/换成|换了|重新抽|另一批|换一批|如果|假如|改成/.test(q))return;
  const numbers=[...q.matchAll(/(\d+)(?:条|次|个|份|项|例|句|组|张|笔)/g)].map(x=>+x[1]);
  if(!numbers.every(n=>n===r.total||n===r.hit)||top&&top!==r.top||r.top===1)return;
  if(single)return {answer:'推不出来。前'+r.top+'名里有'+r.hit+'次命中，正确结果可能全都排在第二名以后。首位命中数只能确定在 0 到 '+r.hit+' 之间，得逐条统计第一名才知道。',tag:'rank',fact:metric};
  const scope=/错词/.test(metric.text)?'已标注的错词':/错/.test(metric.text)?'已知有问题的样本':'人工标注样本';
  const outcome=q.match(/解决率|办结率|完结率|办成率|修复率|闭环率|结单率/)?.[0];
  if(outcome)return {answer:'不能这么算。'+r.total+'条'+scope+'中，有'+r.hit+'条的正确结果排进前'+r.top+'名，'+percent(r.hit,r.total)+'是前'+r.top+'命中率。找到候选之后，问题可能还没办完。算'+outcome+'要固定统计周期和办结标准，按业务单号去重，用核实已经办结的单数除以这批受理总单数。还在处理和处理失败的也得留在分母里。',tag:'scope',fact:metric};
  const entire=/整张|整单|整份|每张单|整笔/.test(q);
  return {answer:(entire?'不能把它写成整单准确率。':/整体|全量|全都|这套|所有|准确率|成功率|正确率/.test(q)?'不能把它写成整体准确率。':'')+'在'+r.total+'条'+scope+'里，正确答案有'+r.hit+'次进入前'+r.top+'名，所以前'+r.top+'命中率是'+percent(r.hit,r.total)+'。它只能说明从候选里找到答案的机会。'+(entire?'整单还要检查每行的品种、数量和单价。要另抽完整单据，用所有关键字段都正确的单据数除以抽查的总单数。':'要测整体准确率，还得另抽包含正常情况的样本，逐条核对最终输出。'),tag:'scope',fact:metric};
 }
}
module.exports={measureTurn,number,rankData,budget,norm};
