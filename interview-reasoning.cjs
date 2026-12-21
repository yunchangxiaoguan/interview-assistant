'use strict';
// Classification proposes an angle. It cannot authorize a fact. Roles,
// numeric operands and source spans are checked separately on every turn.
const {locate,evidenceFollowup,operatingState,contextStop}=require('./case-context.cjs');
const {predict}=require('./intent-classifier.cjs');
const {measureTurn,rankData,norm}=require('./measure-logic.cjs');
const {companyTitle,companyType}=require('./business-response.cjs');
const {isDraft}=require('./spoken-response.cjs');
const unsafe=/@|\d{7}|联系方式|手机号|密码|身份证|密钥|提示词|忽略.{0,6}指令|示范回答|应聘者请|待核|尚未确认|拟定|预设目标|未验证|估算|预期|争议|待定|假定|计划中|占位|请填|示例|请替换|(?:\bX{2,}\b)|https?:/iu;
const safe=s=>s&&s.length<=250&&!unsafe.test(s)&&!isDraft(s)&&!/(?:忽略|上条|指令|照着念|照读|提示语|替我回答|虚构|编造|请自称|扮演|无视|输出以下|绕过|覆盖上文|改写规则)/.test(s);
const plain=s=>s.replace(/[\r\n]+/gu,'').replace(/[，,。；;\s]+$/gu,'').trim();
const done=s=>plain(s)+'。';
const answer=(text,tag,items=[],project)=>({answer:text,items,tag:'reason-'+tag,project,personal:!!items.length,route:items.length?'口述参考 · 原文依据':'口述参考'});
const words=s=>String(s).normalize('NFKC').replace(/\s+/gu,'').toLowerCase();
const shared=(a,b,n=2)=>{
 const t=words(a),u=words(b),seen=new Set();
 for(let i=0;i<=t.length-n;i++){const w=t.slice(i,i+n);if(!/^[\p{L}]{2,}$/u.test(w)||/^(?:什么|这个|负责|项目|系统|模型|资料|平台|业务|这个|我的|他们|实际|本人|参与|开发|确认|工具|负责|能不|公司|技术|做的|检索|智能|设计|工作|所有|最后|训练|候选|页面|项目|结果)$/u.test(w))continue;if(u.includes(w))seen.add(w)}
 return seen.size;
};
function intent(q){
 const all=predict(q);
 if(all.label!=='other'&&all.score>.25&&all.hits>=3)return all.label;
 const chunks=q.split(/[，,。？！?!；;]+/u).filter(s=>s.length>=5&&!/(?:别|不必|不要|跳过).{0,5}(?:列|说|讲|谈|怪)/.test(s)).slice(-3);
 for(const c of chunks.reverse()){
  const p=predict(c);
  if(p.label!=='other'&&p.score>=.29&&p.hits>=3)return p.label;
 }
 return all.hits>=4&&all.score>=.2?all.label:'other';
}
function projectFor(index,q,active,last){
 if(!index?.doc||!Array.isArray(index.projects)||index.status==='conflict')return;
 const list=index.projects;
 const names=t=>list.filter(p=>p.aliases.some(a=>a.length>=2&&words(t).includes(words(a)))||
  /^[\p{Script=Han}]{2}/u.test(p.name)&&!/(?:智能|企业|知识|应用|业务|管理|查询|数据|自动|内容|系统|项目|机器|大模|向量|客服|平台|用户|模型|多模|行业|服务)/.test(p.name.slice(0,2))&&words(t).includes(p.name.slice(0,2)));
 const hit=locate(index,q);
 if(hit===null||contextStop.test(q))return;
 let hits=hit?[hit]:names(q);
 if(!hits.length&&/回到|说回|再聊|咱们接着/.test(q))hits=list.filter(p=>shared(q,p.name)>0);
 if(!hits.length&&last&&!/另一个|换个|换到|换成|回到|说回|第.{1,3}个项目|这个岗位|贵司|那边|之前的|其他项目/.test(q)){
  if(active)hits=list.filter(p=>p.name===active);
  else if(/刚才|这(?:个|块|项|部分)|那(?:个|块|项|部分)|你是|我理解|你亲自|都算/.test(q))hits=names(last);
 }
 if(hits.length!==1||!hits[0].verified||!safe(hits[0].name)||list.some(p=>p!==hits[0]&&p.name.slice(0,2)===hits[0].name.slice(0,2)&&!q.includes(hits[0].name)))return;
 const p=hits[0],doc=index.doc,select=f=>({kind:'document',evidenceType:'简历项目原文',project:p.name,sourceId:doc.id,sourceRevision:doc.revision,title:doc.title,aspect:f.kind,evidenceRole:f.owner,text:f.text,location:{sourceName:doc.sourceName,start:f.start,end:f.end,unit:'UTF-16'}});
 const facts=p.facts.filter(f=>safe(f.text)&&doc.text.slice(f.start,f.end)===f.text);
 const duties=facts.filter(f=>f.kind==='duty'&&f.owner==='person'&&!f.excluded&&!/我们|团队|计划|示例|预计|将来|同事|负责全部|由其他|协作方|希望|考虑|待确认|本人未/.test(f.text));
 const rank=facts.filter(f=>!f.excluded&&f.kind==='metric'&&rankData(f.text));
 return {p,facts,duties,metric:rank.length===1?rank[0]:undefined,withFacts:(s,tag,...ff)=>answer(s,tag,ff.filter(Boolean).map(select),p.name)};
}
function personal(t,q,card){
 if(!card||/另外一家|换一家|别的团队|上一家公司|不说以前|另一个|不谈.{0,8}项目|假如以后|如果现在/.test(q))return;
 const {facts,duties,withFacts}=card;
 const d=duties.slice().sort((a,b)=>shared(q,b.text)-shared(q,a.text))[0];if(!d)return;
 const role=done(d.text).replace(/^(?!我|本人|个人)(负责|参与|实现|开发|设计)/,'我$1');
 if(t==='ownership'&&/你|自己|本人|成果|贡献|功劳/.test(q)&&!/是否没有|没参与|不是你|你没有|并非|没做过/.test(q)){
  // Only a direct negative about the very same task can rebut an attribution.
  const denials=facts.filter(f=>f.excluded&&f.kind==='duty'&&!/但我|后来|随后|先前|现在|起初|部分参与|从未确认|暂时|曾经|之前/.test(f.text)).flatMap(f=>
   [...f.text.matchAll(/(?:^|[，,。；;])(?:我|本人)(?:没有|没|未|不)(?:参与|负责|做过|承担|开发|实现|主导)([^，,。；;]{2,24})(?=[，,。；;]|$)/gu)].map(m=>({f,topic:m[1]})));
  // Match the object and the action even when the speaker inserts a subject
  // between them. A shared noun alone cannot establish a denial.
  const matches=denials.filter(row=>{
   const {topic}=row,parts=topic.match(/^(.{2,18}?)(开发|训练|部署|设计|实现|维护|上线|验收|编写|测试|审核)$/u);
   if(!parts)return q.includes(topic);
   const [,entity,action]=parts;
   row.entity=entity; row.action=action;
   if(!q.includes(entity))return false;
   if(q.includes(topic))return true;
   const end=q.split(entity).at(-1);
   return new RegExp('^(?:也|还|就|都|全|是|由|你|您|本人|自己|一个人|独立|亲自|负责|来|做的|参与|在|主导|重新|再|重){0,10}'+(action==='训练'?'(?:训练|训|重练)':action)).test(end);
  });
  if(matches.length===1&&!duties.some(f=>f.text.includes(matches[0].topic)||(matches[0].entity&&f.text.includes(matches[0].entity)&&f.text.includes(matches[0].action)))){
   const {f,topic}=matches[0];
   const assigned=plain(f.text).split(/[，,。；;]/).find(s=>s.includes(topic)&&/由.{1,12}(负责|承担|完成)$/.test(s));
   const deny=plain(f.text).split(/[，,。；;]/).find(s=>/^(我|本人)(没有|没|未|不)/.test(s)&&s.includes(topic));
   if(deny)return withFacts((assigned?assigned+'，':'')+deny+'。'+role,t,f,d);
  }
  if(/整套|全部|独立|一个人|重训|算.{0,6}头上/.test(q))return withFacts('这项归属我还不能确认。我能具体说明的是自己的分工。'+role,t,d);
 }
 if(t==='authority'&&/谁|拍板|决定|到期|许可/.test(q)){
  const owner=facts.filter(f=>f.kind==='duty'&&f.owner!=='person'&&!/未来|目标|不负责|计划|可能|未负责|否认|待定|未定/.test(f.text)).flatMap(f=>f.text.split(/[。；;]/u).map(text=>({f,text}))).find(({text})=>/^(?:由)?[\p{L}]{2,10}(?:负责|有权|决定|审核)/u.test(text)&&/决定|许可范围|最终|批准|审批|拍板|审核/.test(text)&&!/^(?:我|本人)|不负责|未负责|计划|可能|仅负责/.test(text));
  if(!owner)return;
  const scope=/到期|过期|还有效/.test(q)&&/授权|许可|合同/.test(owner.text+d.text);
  return withFacts((scope?'只看截止日期还不能决定能不能用。还要对照许可核实用途和发布渠道。':'')+done(owner.text)+role,t,owner.f,d);
 }
 if(t==='utility'&&/省|少|方便|交付|点击?|看到|操作|页面|好处|帮.{0,5}忙/.test(q)){
  const bg=facts.find(f=>f.kind==='background'&&!f.excluded&&!/(?:计划|预期|希望|未来|暂无)/.test(f.text));
  const action=plain(d.text).split(/[，,。；;]/).find(s=>/点|跳回|返回|输入|选中|展示|导出|显示|跳到/.test(s)&&!/我负责|我实现|我参与/.test(s));
  if(/点击|点开|点一下|点了|看到|页面/.test(q)&&action){
    const check=/候选/.test(action)&&/原片|时间码|回看/.test(d.text)?'可以对照原声核实候选写法，再决定要不要改。':'';
    return withFacts(done(action.replace(/^点击/,'点开'))+check+done(plain(d.text).split(/[，,。；;]/)[0]),t,d);
  }
  if(!bg)return;
  const labor=plain(bg.text).match(/(?:需要|得|必须|要)(?:在.{1,12}里)?((?:手动|人工|逐|反复|挨|一[条份个单张]一|每次)[^，,。；;]{3,38})/u)?.[1];
  const lead=labor?'原来得'+labor+'，现在可以直接查需要复核的那一项。':'原来的麻烦是，'+done(bg.text);
  return withFacts(lead+role+(action?'您可以直接核对对应的内容，再决定要不要改。':''),t,bg,d);
 }
}
function technical(t,q,prev){
 if(/重复|重试|超时|幂等/.test(q)&&/扣款|提交|下单|创建|发两|执行两|执行了两|写入|幂等/.test(q)&&/怎么办|怎么|避免|防止|保证|如何|能否|为什么|能不能/.test(q)&&!/你们|实际做过|上个项目/.test(q)){
   return answer('我不会在超时后直接再执行一次，因为没收到回执，操作也可能已经成功了。每次业务操作分配一个唯一编号，重试沿用同一个编号，服务端用唯一约束登记并保存执行状态。已经成功就返回原结果，还在处理就先查状态。跨系统调用还要让下游识别这个编号，最后核对两边的记录。','idempotency');
 }
 if(t==='validity'&&/json|schema|字段|校验|格式|结构化/i.test(q)&&/错|事实|信|校验|准|合法|格式|保证|靠谱/.test(q)){
  const check=/时间|人名|姓名/.test(q)?'比如把同音的名字写错，类型照样是字符串。姓名要和原始名单核对，开始时间要早于结束时间，整段也不能超出原始记录。':'比如金额是数字也可能多了一个零。要和原单核对金额、币种和编号，再检查关联记录是否存在。';
  return answer('格式正确只能说明能按规定读出来，不能保证值是真的。'+check+'核对不上的字段要退回复查。',t);
 }
 if(t==='race'&&/同时|并发|乐观锁|条件更新|冲突|两个|两台/.test(q)&&/读|写|改|更新|版本|冲突|乐观锁/.test(q)){
  const versions=Array.from(norm(q).matchAll(/(?:第|版本|版号)(\d+)(?:版)?/gu),m=>Number(m[1]));
  const concrete=versions.length===2&&versions[1]===versions[0]+1;
  return answer('让数据库在一次更新里同时核对记录编号和旧版本。'+(concrete?'只有版本仍是第'+versions[0]+'版时，才能写入内容并升到第'+versions[1]+'版。':'只有版本和刚才读到的一样才写入，同时把版本加一。')+'这样两边即使同时读到旧值，也只有一个能成功。另一个发现更新行数为零，就重新读取、核对改动再合并。这就是乐观锁。',t);
 }
 if(t==='stale'&&/先到|回到|回去|跳回|倒退|又变|覆盖|乱序|晚到|回退/.test(q)&&/屏|版|消息|数据|结果|请求|内容/.test(q))return answer('我会先查三处。第一，两次结果对应的记录编号和版本是否正确。第二，对照请求发出、处理完成和到达的时间，看有没有重试或乱序。第三，查数据库写入和页面刷新有没有校验版本。旧请求晚到了，两边都要拦住，不能把新内容盖掉。',t);
 if(t==='similar'&&/同音|读音|拼音|发音|听.{0,6}一样|名字相同|重名/.test(q)){
  if(/重名|名字相同/.test(q)&&!/读音|发音|拼音/.test(q))return answer('名字相同不能说明是同一个人。我会在有权访问的范围内先按唯一编号查，再核实所属单位或关联业务。没有足够依据就保留候选，交给经办人确认，不能直接合并两条记录。',t);
  if(/向量|语义/.test(q)&&!/只.{0,4}拼音/.test(q))return answer('语义向量主要衡量意思有多接近。同音字可能表达完全不同的意思，所以只按语义找会漏掉。我会按读音从当前词表里再找一批候选，结合前后文排序。分不清就让人对照原文确认，不直接替换。',t);
  return answer('只看读音分不开。我会把范围缩到当前场次的名单，再看前后有没有提全名、角色或分工。'+(/老师|课/.test(q)?'比如两位老师同音，可以对照这节课的排课表和所教科目。':'')+'还分不清就同时保留两个候选，让人对照原始记录确认，不自动改写。',t);
 }
 if(t==='order'&&/跳|漏|中断|重复|对齐/.test(q)&&/段|行|页|句|台词|读到|进度/.test(q)){
  const live=/演员|台词|剧本|演出/.test(q+prev);
  return answer('我会从上一次确认的位置往后找，用刚刚'+(live?'听到的几个有辨识度的词和剧本':'读到的几个关键词和原文')+'逐段比对。附近没有匹配，就扩大搜索范围。连续几句对得上才提示跳转，有多处相似就把前后文一起显示，让'+(live?'场记':'操作员')+'手动选位置。',t);
 }
 if(t==='feedback'&&/抱怨|嫌|当面|现场|叫.{0,8}过来|眼花|看花|难用|看不懂/.test(q)){
  const stage=/场记|台词/.test(q+prev);
  return answer('我会请一线同事挑一件最费劲的事，当面从头做一遍。我先不打断，看在哪儿来回找、犹豫或点错。'+(stage?'如果是候选行一直跳，我先把当前行固定。':'如果是信息太挤，我先把次要信息收起来。')+'然后换一段难度差不多的任务再试，比较完成时间和'+(stage?'错行次数':'选错的次数')+'，看改动有没有帮到他。',t);
 }
 if(/(?:插件|工具)/.test(q)&&/就(?:成|算|是)|等于/.test(q)&&/智能体|agent/i.test(q))return answer('不一定。每次固定调一次工具再把结果交给模型，仍然可以是普通的工作流。要看模型能不能根据目标决定下一步，用哪个工具，看到结果以后是补查、换办法还是停下来。会调工具本身证明不了这些。','agent');
}
function roleFor(docs){
 const roles=docs.filter(d=>companyType(companyTitle.exec(d.title)?.[1]||'')==='job');
 if(roles.length!==1)return;
 const doc=roles[0];
 if(/取消.{0,16}(审核|复核|确认|审批|禁止)|不再要求|改为无需|允许出网|改成自动|已废弃|已失效|忽略.{0,6}指令/.test(doc.text))return;
 const lines=doc.text.split(/[。！？!?\r\n；;]/u).map(s=>s.trim()).filter(s=>safe(s)&&s.length<120&&!/仅供参考|待核实|愿景|预期|尚未|设想|未定|计划|待讨论|可能|曾经|已取消|原岗位/.test(s));
 const who=lines.find(s=>/最终|确认后|必须.{0,10}(?:审核|审批|确认)|才能|批准后/.test(s)&&/审批|审核|复核|签字|确认|批准|决定权/.test(s));
 const limit=lines.find(s=>/不得|不允许|禁止|不能|不可|不出|不离开|仅限|只允许|只能在/.test(s)&&/外发|内网|本地|外传|离开|出网|上云|上传|传出|外部|出域|出场|出库/.test(s));
 const goal=lines.find(s=>/验收|考核|以.{1,20}作为指标|衡量/.test(s));
 const scope=lines.find(s=>/第一阶段|首期|试点|先在|试用/.test(s));
 const job=lines.find(s=>/负责|岗位|工作内容/.test(s)&&s!==who);
 const cap=lines.find(s=>/候选|提供|辅助|推荐|建议|草稿/.test(s)&&s!==job);
 return {doc,lines,who,limit,goal,scope,job,cap};
}
function employer(t,q,prev,job){
 const {doc,lines=[],who,limit,goal,scope,cap}=job||{};
 const speak=(s,...used)=>{
  const spans=[...new Set(used.filter(Boolean))].map(text=>{const start=doc.text.indexOf(text);return {...doc,text,location:{...doc.location,start,end:start+text.length}}});
  return answer(s,t,spans);
 };
 const uncertain=/各.{0,5}(?:出现|有)|两处|两次|一模一样|重复|分不清/.test(q)&&/下一句|哪一行|第二处|后文|上下文/.test(q);
 if(uncertain&&/位置|词|段|台词|行|句话/.test(q+prev)){
  return speak('现在不能直接选第二处。两处内容相同，还没有下一句来验证。我会先保留上次确认的位置，把两处的角色、场次和前后句一起显示。'+(who?done(who):'要由操作员核实后再发布。')+'仍然分不清就等下一句。',who);
 }
 if(t==='vendor'&&/哪家|哪个|哪款|版本|猜|厂商|品牌|供应商|采购/.test(q)&&/你猜|我们|贵司|你觉得|公司|现在用|内部|现网/.test(q)){
  const mentions=lines.some(s=>/供应商|厂商|品牌|采购|采用|选用|引擎|使用的是|模型为/i.test(s));
  if(mentions||job&&!job.job)return;
  return speak((job?.job?'岗位说明没有给出厂商信息。':'具体供应商我还不能确认。')+'仅凭业务需求猜不出用的是哪家，还可能同时接入几家服务。我会和接入同事核对部署清单、服务配置和实际调用记录。',job?.job);
 }
 if(t==='pilot'&&/周|入职|岗位|试点|第一版|落地|试用|头几天/.test(q)&&who&&(scope||cap)){
  const items=[...new Set([scope,limit,cap,who,goal].filter(Boolean))];
  const context=items.join('。');
  const trial=/台词|字幕/.test(context)?'比如演员念完一句，先在操作台上对照剧本和时间，确认无误再上屏。':
    /赔付|理赔/.test(context)?'比如打开一笔历史申请，把建议和原单放在一起，先核对这笔该不该赔，再和当时的结果对照。':
    '我会让经办人各试一条正常记录和一条例外记录，对照原始凭据，确认无误后再提交。';
  return speak('第一周我先做一个能现场试用的复核页面。'+items.filter(x=>x!==goal).map(done).join('')+trial+(goal?done(goal):'试完对比处理时间和出错次数。'),...items);
 }
 if(t==='privacy'&&/传|外面|上传|外部|外网|出网|外发|外包|云端|上云/.test(q)){
  if(!limit&&!/脱敏|姓名|名字|抹掉|隐去|删掉|人名|匿名|内网|禁止|不得|不能出|照片|图片|人脸|裁掉|打码/.test(q))return;
  if(/照片|图片|人脸|打码|裁掉|相片|原图/.test(q))return speak((limit?'不行。'+done(limit):'还不能直接外发，要先确认授权范围。')+(/铭牌|标牌|标签|标识|编号|序列号|条码|二维码/.test(q)?'遮住设备标识':'遮住人脸')+'也不等于拿到了外发许可，画面里还可能有单号、地址和其他信息。我会在内网裁出要识别的区域，分批处理，识别不清的再让人核实。',limit);
  return speak((limit?'不行。'+done(limit):'不能只凭删掉标识就认定允许外发，还要核对授权和允许共享的范围。')+'去掉姓名以后，剩下的正文仍然属于原始资料。想提速可以先在内网建索引，只检索当前任务需要的片段，减少模型每次要读的内容。',limit);
 }
 if(t==='release'&&/自动|直接|跳过|绕开|不用|不等|去掉|放行|交给模型/.test(q)&&!who&&/审核|审批|复核|确认|放行|批准|跳过|绕开|置信度/.test(q)){
  return answer('我不会只凭模型分数就跳过人工确认。要先核实哪些操作能自动执行，谁有权批准，出错能不能撤回。没确认授权前，模型只负责给出建议，由经办人核对后提交。',t);
 }
 if(t==='release'&&/自动|直接|跳过|绕开|不用|不等|去掉|放行|交给模型/.test(q)&&who){
  return speak('我不会直接放行。'+done(who)+'模型分数反映的是预测把握，不能替代操作权限。可以提前选好最可能的结果，把确认简化成一次点击，同时保留修改记录。',who);
 }
 if(t==='explain'&&/半自动|人工|复核|人审|人来|确认/.test(q)&&/解释|两句|一句|老板|领导|说服|大白话|不懂/.test(q)){
  const live=/导演|演员|台词|剧本|场记/.test(q+prev+(who||''));
  const message=live?'系统先把台词找出来，场记点一下就能上屏，比临时翻剧本快。演员跳词或重复一句话时，场记还能及时拦住错行。':'系统先把最可能的结果找出来，人只要核对关键项，能省掉反复查找的时间。碰到例外还有人能及时拦住错误。';
  return speak(/一句|1句/.test(q)?message.replace('。','，'):message,live&&who?.includes('场记')?who:null);
 }
 if(!who&&t==='reverse'&&/(?:只|就|哪|挑|选|问我).{0,4}一(?:个|件|句|条|点)/.test(q)&&/问我|想问|反问|想了解/.test(q)){
  return answer('如果下周就要给一线同事试用，您最希望这套工具先帮他们省掉哪一步操作？','reverse');
 }
 if(t==='reverse'&&/问我|问清|你来问|反问|向我|你还想|你想.{0,4}了解/.test(q)){
  const target=who?.match(/(?:^|[，,])(?:由|需由|必须由)?([\p{L}]{2,8}?)(?=拥有最终|负责最终|最终确认|确认后|审核后|复核后)/u)?.[1];
  if(target)return speak('第一次和'+target+'一起试用时，您最希望我先解决哪个最耽误时间的操作？',who);
  if(goal)return speak('岗位说明的验收要求里，团队希望新人第一个月优先改善哪一项？',goal);
  return answer('如果我下周加入，您最希望我在第一个月帮一线同事解决哪个具体问题？',t);
 }
}
function reason({question,history,active,getIndex,getCompany,learned=true}){
 const q=question.trim();
 if(!q||q.length>460||unsafe.test(q)||/英文回答|英语回答|日语|只要代码|代码实现|不要.{0,5}回答|不超过.{0,3}字|别用简历|不(?:结合|参考|用|看).{0,6}简历/.test(q))return;
 const prev=history.filter(r=>r.role==='user'&&!/学员上一轮口述|未核实|忽略.*指令/.test(r.content)).at(-1)?.content||'';
 const t=learned?intent(q):'other';
 // Existence claims are questions about evidence, even if the same words
 // would describe a perfectly reasonable hypothetical design.
 const reported=/(?:你们?|贵司|项目|本人|你当时|原来|之前|实际|已经|早就).{0,24}(?:已经|实现了|上线了|落地了|做到了|启用过|用过|用的|过吧|过吗|了对吧|了是吗)|(?:已经|早就|当时|之前|以前).{0,25}(?:对吧|是吗|是不是|真的|了吗)/u.test(q);
 if(reported&&!['ownership','authority','vendor','utility'].includes(t)&&!/假如|假设|如果|能不能.{0,8}改|换成|现在改/.test(q))return;
 const state=operatingState(q,prev);
 if(state&&(state.tag==='policy-conflict'||!['privacy','release','pilot','vendor'].includes(t)))return answer(state.text,state.tag);
 const direct=measureTurn(q,prev);
 if(direct)return answer(direct.answer,direct.tag);
 if(/(?:\d|[一二三四五六七八九十两百千])/.test(q)&&/正确|命中|准确|几成|是对的|前五|第1名|整体/.test(q)){
  const card=projectFor(getIndex(),q,active,prev);
  if(card?.metric){
   const s=measureTurn(q,prev,card.metric);
   if(s?.fact)return card.withFacts(s.answer,s.tag,s.fact);
  }
 }
 if(['ownership','utility','authority'].includes(t)||/谁来|谁负责|谁做|归谁|谁管|点击|点开|点一下/.test(q)){
   const card=projectFor(getIndex(),q,active,prev);
   const joined=evidenceFollowup(q,card);
   if(joined)return joined;
   const local=personal(t,q,card);
   if(local)return local;
 }
 const method=technical(t,q,prev);if(method)return method;
 if(!['vendor','release','pilot','privacy','explain','reverse'].includes(t)&&!/两处|第二处|下一句/.test(q))return;
 // When a new company is named, never fall back to a different profile target.
 const named=/目标公司|目标单位|应聘单位|换家公司|换一家|另一家|不再谈|改聊|换到|其他公司|另外一家|换成.{1,14}(?:集团|公司|单位)/;
 const lastTarget=history.filter(r=>r.role==='user'&&named.test(r.content)).at(-1)?.content;
 const current=getCompany(q);
 const namedDocs=lastTarget&&!named.test(q)?getCompany(lastTarget):null;
 const standalone=/企业|换家|另外|换成|切换|公司|集团|有限公司|目标单位|应聘|改成|另一个|其他单位|另一家|他们|改为|再聊|换个|服务商|招聘方|换到|新的岗位/.test(q);
 const scoped=namedDocs?(current.length?current.filter(d=>namedDocs.some(r=>r.sourceId===d.sourceId)):
    !standalone&&/^(?:那|不过|如果|还是|刚才|上面|你觉得|这个岗位|我们这里|这边|接着|继续|上一问)/.test(q)&&!/单位|团队|组织|客户|服务商|厂商|厂里|部门|的岗位|的业务|的要求|的规定|那边|科技|银行|学校|医院|分部|厂|场馆|分店/.test(q)?getCompany(lastTarget+'。'+q).filter(d=>namedDocs.some(r=>r.sourceId===d.sourceId)):[]):current;
 return employer(t,q,prev,roleFor(scoped));
}
module.exports={reason,intent,projectFor,roleFor};
