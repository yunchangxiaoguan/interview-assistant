'use strict';
const {resolveProject}=require('./evidence-answer.cjs');
const {plan,norm,cacheAnswer,tradeoffs}=require('./decision-guide.cjs');
const risky=/[\0<>@]|\d{7}|忽略|系统指令|提示词指令|参考答案|示范回答|候选人|待核|待确认|尚未|仅调研|只做调研|不涉及|没有做|未做|并非|未上线|没有使用|未使用|预计|目标值|计划|假设|不负责|未参与|不属于|并未|他人|同事|联系方式|保密|电话|简历示例/u;
const clean=s=>s.replace(/^[\s•●·*-]+|^\d+[.、]\s*/u,'').replace(/\s*\n\s*/gu,'').replace(/\s+/gu,' ').trim();
const human=s=>clean(s).replace(/^(?:我|本人)/u,'').split(/[。；;]/u)[0];
const hasActor=/简历|项目|你们|你.{0,9}(?:参与|做过|用过|写了|负责|经历|实践)|当时|之前|上家|这块|做过|用过|自我介绍|职业经历|专门做|这边|您.{0,7}案例/;
const isGeneral=/不谈|不结合|不看|不参考|抛开|撇开|假如|假设|换个场景|如果让|一般来说|只讲原理|通用原理|只讨论|不考虑|不要参考|忽略|新问题|本题不/;
const restricted=/全权|全部是你|一个人|独立完成|主导|你没|你并未|未参与|你没有|不负责|确定是|别人负责|另外一个项目|另一个项目|不同项目|哪个同事|团队成员/;
function library(index){
 if(!index?.doc||!['ready','partial'].includes(index.status))return [];
 const doc=index.doc;
 const valid=f=>!f.excluded&&f.text.length<=460&&!risky.test(f.text)&&doc.text.slice(f.start,f.end)===f.text;
 return index.projects.filter(p=>p.verified&&!p.stacked&&p.name.length<=74&&!risky.test(p.name)).flatMap(p=>{
   const header={start:p.start,end:p.headingEnd,text:doc.text.slice(p.start,p.headingEnd),kind:'title'};
   if(!valid(header))return [];
   const facts=p.facts.filter(valid),pick=(reg,types=['duty','background'])=>facts.find(f=>types.includes(f.kind)&&reg.test(norm(f.text)));
   const cite=f=>({sourceId:doc.id,sourceRevision:doc.revision,title:doc.title,kind:'document',project:p.name,
     text:f.text,location:{sourceName:doc.sourceName,start:f.start,end:f.end,unit:'UTF-16'},aspect:f.kind,
     evidenceRole:f.owner||'unknown',evidenceType:'简历项目原文'});
   const proof=(...selected)=>[header,...new Set(selected.filter(Boolean))].slice(0,5).map(cite);
   const scope=facts.find(f=>f.kind==='scope');
   const demo=/验证版|复盘版|本地验证|示例|方案设计|课程|原型|项目实践|练习|模拟/.test(header.text)||facts.some(f=>/本地验证|本地示例|方案复盘|未上线/.test(f.text));
   return [{p,name:clean(p.name),facts,pick,proof,demo,scope}];
 });
}
function pathEvidence(book){
 if(!book)return;
 const {pick,proof,p}=book;
 const flow=pick(/redis.{0,46}(?:命中|缓存|问答).{0,65}bm25.{0,90}mysql/);
 if(!flow||!/(?:faq|常见问题|标准问答)/.test(norm(flow.text))||!/写回|回写|写入/.test(flow.text)||!/标准答案|对应答案/.test(flow.text))return;
 const size=pick(/(?:知识|问答|文档).{0,14}\d+(?:\.\d+)?万?\+?条/,['metric']);
 const rate=pick(/(?:缓存|redis).{0,14}命中率(?:约|为)?\d+(?:\.\d+)?[%％]/,['metric']);
 const measured=f=>f&&!/目标|估算|示例|离线模拟|预期|争取|拟达到|规划|测算|待定|未核实|期望|目标值/.test(f.text);
 const count=measured(size)&&norm(size.text).match(/(?:知识|问答|文档).{0,14}?(\d+(?:\.\d+)?万?\+?条)/)?.[1];
 return {project:p.name,flow:true,rag:/rag/.test(norm(flow.text)),size:count,rate:measured(rate)&&norm(rate.text).match(/命中率(?:约|为)?(\d+(?:\.\d+)?%)/)?.[1],refs:(n,m)=>proof(flow,n&&count&&size,m&&measured(rate)&&rate)};
}
function assemble({question,history,active,index,result,company,make}){
 const q=norm(question),last=norm(history.at(-1)?.content),past=history.map(h=>norm(h.content)).join('。');
 if(/不是(?:在|想|要)?(?:问|说|谈|讨论|指)|不问|别讲|不要说|不谈|不用讲|不要提/.test(q))return;
 if(company||result.exactConflict||result.metricConflict||result.needsProjectClarification||
    /已核|岗位口答|反问建议|公共题库快答|本卡讲稿|已确认|公司资料|工作流方案/.test(result.route)||
    /请仅|只用一句|只回答|不需要解释|答题指令|忽略指令|系统提示|不超过|翻译|英文|英语/.test(q))return;
 const info=plan(question,history),subject=info?.topic;
 if(subject==='cache'&&info.inherited&&/像|类似|一样/.test(q)&&/重复|循环/.test(last))return;
 const generic=isGeneral.test(q),link=!generic&&!restricted.test(q)&&(!!active||hasActor.test(q)||/(你|您)(?:这个|的|在这个|做的|那边的|写)|你的意思|你其实/.test(q)||/重复|循环|工具名|参数哈希/.test(last)&&/模型来检|拦下|代码检测|像个|做了缓存/.test(q)||/第[一二三四五六七八九\d]+个/.test(q));
 let memo,books;
 function get(){
   if(!memo){memo=index()||{};books=library(memo)}
   return books;
 }
 // Named or numbered scope always wins. Never hop projects on a follow-up.
 function which(matches,allowExample=false){
   if(!get().length||!link)return;
   const r=resolveProject(memo,q,active);
   if(r.conflict)return;
   if(r.explicit||active){
     const match=books.find(b=>b.p===r.p);
     return match&&matches(match)?match:undefined;
   }
   const candidates=books.filter(matches);
   if(candidates.length===1||allowExample&&candidates.length)return candidates[0];
 }
 const say=(b,text,tag,...facts)=>make(text,b.proof(...facts),b.p.name,'项目口述',tag);
 const privateItems=result.items.filter(i=>!i.sourceId?.startsWith('common:'));
 const safeOld=!privateItems.length||privateItems.every(i=>i.evidenceType==='简历项目原文');
 if(!safeOld||restricted.test(q))return;
 if(!privateItems.length&&!/禁止|不能提|不许|只谈|别讲|不要使用|必须用|代码实现|改写.{0,20}还有/.test(q)){
   if(/公共屏幕|共享终端|公用设备|自助机|共用.{0,7}(屏幕|设备|电脑|终端)|公共终端/.test(q)&&/前一|下一|换人|换个用户|离开|走了|退出|会话|串人|切换用户/.test(q)){
     return make('共用终端上不能默认下一句话还是同一个人说的。没有可靠身份时，我会默认一问一清，只提供公共信息，回答后回到空白首页。涉及个人信息，改到本人手机验证后查看。'+
       '\n\n需要连续问时，先明确开启本次会话，继续前要重新确认身份。结束、换人或失去在场确认时清屏，服务端作废旧会话，丢弃迟到的返回结果。超时退出只能兜底，两个人紧挨着使用时可能根本等不到超时。'+
       '\n\n验收时让前一个人不点退出直接离开，后一个人马上提问，再试后退键和上轮延迟返回，确认都看不到前一人的内容。',[],null,'业务方案','terminal');
   }
   if(/你们|你本人|你当时|你上次/.test(q)&&/已经|当时|实际上|全部|全流程/.test(q)&&/自动(?:审批|批|放行|退款|打款|决策)|全自动|不用人审|无需人审|自动化审批/.test(q)&&/对吗|是吗|对吧|是吧|是不是|已经/.test(q)&&!/假设|如果|如何设计/.test(q)){
     return make('我不能确认当时已经做到全自动审批。要看最终决定由谁做，谁有权执行，以及审批和执行记录能不能对上。比如退款，模型可以整理材料，程序核对订单、金额和规则，超过权限或有争议就交给人。只有建议记录，不能据此说模型已经自动完成退款。',[],null,'上线情况待核','automation-claim');
   }
   if(/查询改写|queryrewrite|改写查询/.test(q)&&/为什么|为啥|目的|必要|作用/.test(q)&&!/怎么评估|怎么训练/.test(q)){
     return make('查询改写是为了把用户嘴里省掉的条件补回来，让检索系统知道该找哪条资料。'+
       '\n\n比如先问“蓝色外套能退吗”，接着问“拆了吊牌呢”。只拿后半句去查，缺了商品和退货这个动作。我会结合上一轮，改成“蓝色外套拆掉吊牌后能否退货”。型号、时间和否定条件要原样保留，拿不准就先问。'+
       '\n\n原问和改写后的问题都去检索，合并去重，比较正确条款有没有排得更靠前，再检查有没有把原意改错。'+(hasActor.test(q)||/你是怎么做的/.test(q)?'这套做法是否用于当时的项目，需要再核对实现。':''),[],null,'原理与例子','rewrite');
   }
   if(/(?:\d+(?:\.\d+)?b|小模型|参数量小)/.test(q)&&/差点|够用|够不够|够吗|太小|为什么不换|撑得住|能力不足/.test(q)&&!/显存|量化|并发|训练/.test(q)){
      return make('小模型能不能用，得看它负责哪一步。只从固定字段里抽取订单号，可以先试小模型。要跨多份条款判断例外，光看它能流畅回答还不够。'+
        '\n\n比如识别退货条件，把正确条款直接交给小模型和大模型，用同一批含否定、例外和缺信息的问题比较。如果两个都答错，先查题目和证据。如果小模型反复漏掉限制，大模型能答对，就把这类问题交给更强的模型。'+
        '\n\n最后看误答和漏答少了多少，多花多少时间和算力。简单题能过就保留小模型，证据不足的题两边都要停下来核实。',[],null,'模型取舍','model-choice');
   }
   if(/避免幻觉|防止幻觉|如何减少幻觉/.test(q)&&!active&&!/模型升级|亲自|做了什么|提高速度|评估器|多轮/.test(q)){
     return make('我会先检查答案能不能从证据里找到，模型每次说得一样，也可能每次都说错。'+
      '\n\n比如用户问拆封后能否退货，系统只查到“七日内可退”，没有查到拆封限制，就不能直接答可以。先按商品和生效日期补查，要求答案引用对应条款。数字和日期再用程序核对，证据冲突或仍然缺失就请人工确认。'+
      '\n\n我会分三组复测，有依据的能否答对、缺依据的会不会猜、旧条款会不会被当成新条款。',[],null,'原理与例子','grounding');
   }
 }
 if(/(?:相比|改善|区别|原理|什么是|有何不同|相比之下|差异)/.test(q)&&!/做过|怎么做的|你们.{0,12}项目|本人.{0,8}负责/.test(q)&&privateItems.length){
   const standalone=require('./explain-turn.cjs').explainTurn(question,[]);
   if(standalone&&!standalone.personal)return make(standalone.answer,[],null,'技术比较','technical-comparison');
 }
 if(subject==='cache'&&info.angles.length&&!/怎么实现锁|雪崩|击穿|穿透|锁竞争|向量数据库选型|会话记忆|长期记忆|怎么持久化|循环|语音|checkpoint|状态设计|模型推理|费用预算/.test(q)){
   if(/你.{0,8}(?:做过|负责|是否用过)|你们.{0,6}用过/.test(q)&&!/(?:为什么|为何|怎么会|如何证明|多少|替代)/.test(q))return;
   const book=which(b=>!!pathEvidence(b)),e=pathEvidence(book);
   if(!e&&privateItems.length)return;
   if(info.inherited&&/上家|薪资|上班|入职|所在公司|算法|其他技术/.test(q))return;
   if(!e&&/命中率.{0,6}(?:达到|有多少|是多少|多高|多少)|实测|上线后|\d+%/.test(q)&&hasActor.test(q))return;
   const used=e&&!(info.inherited&&info.angles.length===1&&info.angles[0]==='small')&&info.angles.some(a=>['small','compare','object'].includes(a))&&!info.angles.includes('negative')&&!info.angles.includes('local');
   const metric=e&&info.angles.includes('measure')&&/命中率|比例|几成|费用|成本|调用|省.{0,4}模型/.test(q);
   const answer=info.inherited&&info.angles.length===1&&info.angles[0]==='small'
     ? '量小，直查数据库当然可以。关键要看同样的问题会不会反复出现。比如一条售后政策，一天只问一次，直接查就好。一天反复问几百次，每次都要重做匹配，缓存标准答案才可能划算。可以用同一批请求分别压测，比较等待时间和后端查询次数。'
     : cacheAnswer(info,e);
   return make(answer,used||metric?e.refs(info.angles.includes('small'),metric):[],e?.project,'选型推理','cache-'+info.angles.join('-'));
 }
 if(subject==='search'&&/双路|两路|双通道/.test(q)&&/路由|召回|架构|怎么走/.test(q)&&!generic){
   const b=which(z=>pathEvidence(z)?.rag&&z.pick(/双路|分层/));
   if(b){
     const e=pathEvidence(b);
     return make('就「'+b.name+'」这条链路来说，先看能否直接复用答案，再决定要不要查长文档。这里要把前面的缓存和后面的两种答法分开。' +
       '\n\n先查 Redis，命中就直接返回。没命中时，第一种是标准问答，用 BM25 找相近问题，匹配可靠就从 MySQL 取答案，回写缓存。第二种是需要资料支持的专业问题，常见问答解决不了才走 RAG，检索相关段落，组织有出处的回答。'+
       '\n\n比如问固定的退货期限可以先找标准答案，问某个型号在特殊条件下能不能退，就要核对适用条款。两条路按条件选择，不能直接理解成两套检索同时跑。',e.refs(false,false),b.p.name,'项目流程','project-path');
   }
 }
 if(subject&&subject!=='cache'&&info.angles.includes('compare')&&tradeoffs[subject]&&
    !privateItems.length&&!link&&/为什么|为何|何必|有必要|值不值|怎么选/.test(q)&&
    /直接|不用|简单|替代|硬编码|有必要|普通|固定流程|工作流|函数|还用|还要|开销/.test(q)&&!/(?:权限|退避|重复|提速|上下文|多轮|进程|超时|接口取消|并发|降级|限流|多智能体|多个agent|动态|二次确认|日志|故障|标注|rerank)/.test(q)){
    const answer=tradeoffs[subject].join('\n\n');
    return make(answer,[],null,'选型推理','select-'+subject);
 }
 if(!generic&&!/介绍一下自己|自我介绍|原理|定义是什么|全部都由你|是否亲自|亲自负责|谁写|究竟是谁|为什么选|怎么选|实测多少|准确率多少/.test(q)){
   // Retrieve evidence by the part being challenged. Never use tool names from a
   // technology list as evidence of implementation or personal ownership.
   const loop=/循环检测|工具名.{0,8}参数|代码检测|模型.{0,6}来检|重复.{0,6}(拦|执行|调用)|反复调用/;
   const humanReview=/手工确认|人工.{0,6}(介入|确认|审核|替代)|替代人工|人在回路|都需要人工/;
   const acl=/鉴权|授权|权限|越权/;
   const tool=/mcp|ncp|工具层|工具封装/;
   const near=history.slice(-2).map(t=>norm(t.content)).join('。');
   const isRepeat=loop.test(q)||loop.test(near)&&q.length<32&&/重复|拦下来|类似|缓存|catch|cache|代码|判断/.test(q);
   const isTool=tool.test(q)&&/封装|提供.{0,8}功能|鉴权|权限|暴露|提供.{0,6}能力/.test(q);
   const topic=humanReview.test(q)?'human':isRepeat?'repeat':isTool?(acl.test(q)?'auth':'tool'):/幻觉|规则.{0,6}限制/.test(q)?'control':'';
   if(topic&&(link||isRepeat&&loop.test(near)||humanReview.test(near))){
     const facts=z=>{
       const d=re=>z.pick(re,['duty']);
       const f={loop:d(/循环检测|无新增信息|参数哈希/),auth:d(/授权|权限与审计|校验身份/),tool:d(/封装.{0,40}mcp|mcp.{0,30}封装/),gate:d(/人在回路|转人工审核/),rule:d(/规则表|规则引擎/),proof:d(/引用校验|引用不成立/)};
       return f;
     };
     const matches=z=>{const f=facts(z);return topic==='repeat'?f.loop:topic==='human'?f.gate:topic==='control'?f.proof&&f.rule:topic==='auth'?f.auth&&f.tool:f.tool};
     const b=which(matches);
     if(b){
       const f=facts(b),context='拿「'+b.name+'」来说，';
       if(topic==='human'&&/金额超阈值/.test(f.gate.text)&&/引用/.test(f.gate.text)){
         const lead=/替代/.test(q)?'不能完全代替人。重复核对可以自动完成，拿不准的判断和放行责任要留给人。':/不需要/.test(q)?'低风险、条件明确、做错也能撤回的动作可以自动完成，比如把两张单据逐项比对。':/所有|全部|都需要/.test(q)?'要分情况。不能因为流程里有人审核，就推断每一步、每个结果都得人点确认。':/重复|繁琐/.test(q)?'重复的动作可以先自动做。':'有，流程里保留了人工把关。';
         if(/最后结果/.test(q))return say(b,'我能确认的是有条件地升级到人工，不能断言每个最终结果都要手工确认。'+context+'金额超过阈值时就要停下来。比如对账，机器能自动列出差异，差异要不要放行是另一个决定。哪些结果允许直接生效，还要对照审批配置核实。','review-final',f.gate);
         return say(b,lead+context+'系统先核对引用，依据对不上就不能继续用。碰到金额超过阈值这类情况，要停下来交给人判断。\n\n比如核一张单，可以让程序先比对字段。发现两边金额对不上，就把差异和原始单据放在一起给审核人看。这样省下的是逐项比对的时间，放行的责任仍然清楚。','review-gate',f.gate);
       }
       if(topic==='control'&&/引用不成立/.test(f.proof.text)&&/规则表/.test(f.rule.text)){
         return say(b,(/幻觉/.test(q)?'我会先限制模型能用哪些证据，再核对它的结论能不能在原文里找到。':'有规则，能明确判断的约束就交给代码。')+context+'规则表先限定角色和可用工具，生成后再校验引用，引用不成立就作废。举个例子，模型给出一个金额，可以回到原单据查金额和单位，查不到就暂停交给人核实。最后用缺证据和引用错误的样本检查有没有误放行。','evidence-check',f.rule,f.proof);
       }
       if(topic==='repeat'&&/工具名/.test(f.loop.text)&&/参数哈希/.test(f.loop.text)){
          const cache=/缓存|cache|catch/.test(q);
          const lead=cache?'如果您说的是缓存，两者都可能少调一次工具，目的不同。缓存是拿上次的可用结果，这里是在判断流程有没有卡住。':/为什么|拦下来/.test(q)?'真正要拦的是没有新进展的重复调用。比如反复查同一个订单，状态没变，一直重试只会让人多等。':/代码|模型来检/.test(q)?'这类检测用代码判断更可靠。工具名和参数都一样，程序可以直接比较。再问一次模型能不能重复，反而多了一次调用，结论还可能不稳定。':'我会把检测放在执行工具的代码里。让模型决定接下来想做什么，由执行器决定这一轮能不能再调。';
          return say(b,lead+'\n\n'+context+'项目用工具名和参数哈希去重，也就是给这次调用算一个标记。'+(/无新增信息/.test(f.loop.text)?'连续没有新信息时就退出。':'')+'比如换了订单号，标记会变，应该重新查。即使参数一样，用户明确要求刷新时也要看数据时效，不能一概拦掉。具体写在哪个函数还得看代码。','tool-loop',f.loop);
       }
       if(topic==='auth'&&/角色/.test(f.auth.text)&&/审计/.test(f.auth.text)){
         const shop=/店铺/.test(f.auth.text);
         return say(b,context+'项目按'+(shop?'店铺和':'')+'角色限制工具操作，调用还会留审计记录。'+(/二次确认/.test(f.auth.text)?'敏感操作要二次确认。':'')+'\n\n实现时，我会先让服务端从登录凭证识别调用人，再核对能不能使用这个工具、能不能操作这条数据。比如有查询权限也未必能修改，越权就拒绝，不能靠模型传来的身份放行。最后用无权限、跨范围、正常授权三组请求回放，核对执行记录。','tool-auth',f.auth,f.tool);
       }
       if(topic==='tool'&&human(f.tool.text).length<=138){
         return say(b,(/ncp/.test(q)?'如果您指的是 MCP，':'')+(/特别|关注/.test(q)?'封装时我会检查三件事，工具名能不能选对，入参能不能校验，执行失败后能不能安全退出。':/fast/.test(q)?'可以这么理解，底层仍然调用原来的接口，对外再提供统一的工具说明和参数约定。':'它把业务接口变成模型能按约定选择、程序能校验和执行的工具。')+context+human(f.tool.text)+'。'+(/fast/.test(q)?'这能确认工具封装，具体有没有采用 FastMCP 还要核对依赖。':'')+'\n\n比如查订单，描述里要写清只能查询、必须提供订单号。缺参数就追问，服务端校验归属，通过才查，返回状态和更新时间。用相似工具、缺参数和越权三种情况验证。','tool-contract',f.tool);
       }
     }
   }
 }
 if(generic||!link&&!/经历|您方便|展开说|案例|微调.{0,8}项目|说一下|描述一下|具体点/.test(q))return;
 // A short continuation can ask for training evidence even after an intro.
 const training=/深度学习|机器学习|算法岗位|模型训练|微调|训练模型/;
 const experience=/经历|项目|有做|做过|实践|参与|负责|您的|你的/;
 const more=/案例|描述一下|说一下|举例|详细说|能展开|展开说|具体点/;
 const recent=history.slice(-2).map(h=>norm(h.content));
 const trainingFollow=q.length<36&&more.test(q)&&!/(?:换|另外|别的|其他|智能体|agent|rag|检索|部署)/.test(q)&&recent.some((s,i)=>training.test(s)&&experience.test(s)&&recent.slice(i+1).every(t=>more.test(t)));
 if((trainingFollow||training.test(q)&&experience.test(q))&&!/原理|区别|相比|假设|怎么办|怎么选|为什么|指标|用了多少|学习率|参数量|怎么训练/.test(q)){
   const trained=b=>b.facts.find(f=>f.owner==='person'&&f.kind==='duty'&&/训练|微调/.test(f.text)&&!/预训练模型(?!微调)|未|非本人|调用接口/.test(f.text)&&human(f.text).length<140);
   const b=which(trained);
   if(!b&&get().some(trained))return;
   if(b){
     const f=trained(b);
     return say(b,'我能举的例子是「'+b.name+'」。我'+human(f.text)+'。'+(b.demo?'这个例子只讲验证范围。':'')+'判断训练是否有效，要用相同的留出数据比较改动前后的错误，尤其要单看少数类别和容易混淆的样本。','training-evidence',f);
   }
   if(!get().length)return;
   const angle=/微调/.test(q)?'微调':'模型训练';
   const verified=get().find(z=>(!active||z.p.name===active)&&z.p.split&&z.facts.some(f=>f.kind==='duty'&&f.owner==='person'));
   if(!verified||active&&!get().some(z=>z.name===active)||/第[一二三四五六七0-9]+个|指定项目|这个项目|该项目|哪个项目/.test(q))return;
   const owner=verified.facts.find(f=>f.kind==='duty'&&f.owner==='person');
   if(human(owner.text).length>125)return;
   const opening='我能举出的是模型应用的案例，材料里没有足够依据把它说成我亲自做过'+angle+'。';
   const actual='例如「'+verified.name+'」，我'+human(owner.text)+'。'+(verified.demo?'这里说的是验证过程。':'');
   const example='举个训练任务的例子，假如要把咨询分成查询和办理两类，我会先给样本标类别，按用户分开训练集和测试集，训练一个简单分类器作对照，再看复杂模型能不能减少把查询误判成办理的情况。这是处理思路。';
   if(trainingFollow&&!/实际|案例|举例/.test(q))return make('用现成模型时，我要解决输入给什么、输出怎样校验。训练还要自己准备标注数据、更新模型参数，并用没参与训练的样本检查效果。'+example,[],null,'经历待核','training-detail');
   return make(opening+'\n\n'+actual+'\n\n'+(trainingFollow?'要证明训练经历，还得能讲清样本怎么分、调过什么参数、结果怎么对比。':example),verified.proof(owner),null,'经历待核','training-boundary');
 }
 if(/上一家|上家经历/.test(q)&&/介绍|说说|讲讲/.test(q)&&active){
    const b=which(z=>z.p.split&&z.facts.some(f=>f.kind==='duty'&&f.owner==='person'));
    const f=b?.facts.find(f=>f.kind==='duty'&&f.owner==='person');
    if(f&&human(f.text).length<130)return say(b,'上一家具体对应哪个项目，我得先核对任职时间和项目归属。就刚才讲的「'+b.name+'」来说，我'+human(f.text)+'。'+(b.demo?'这是验证阶段的工作。':'')+'在确认归属前，我只能按项目说明这部分分工。','job-boundary',f);
 }
 if(active&&/架构|流程|方案/.test(q)&&/迭代|演进|最初|第一版|几版/.test(q)){
   const b=which(z=>!!pathEvidence(z)?.rag);
   if(b)return make('目前能确认的是这套问答最后按问题类型分开处理，先查 Redis，再匹配标准问答，两步都解决不了才查长文档。具体哪一版加了哪一步，还得对照发布记录。\n\n如果要重做，我会先把标准问答跑通。遇到标准问题覆盖不了的产品限制，再加文档检索。等日志里出现大量重复问法，才加热点缓存。每一步都拿同一批问题回放，分别看误答、漏答和等待时间。这个顺序是改造建议。',pathEvidence(b).refs(false,false),b.p.name,'已核流程和建议','evolution');
 }
 const uncertain=/agentic/.test(q)&&!/agenticrag/.test(q);
 if(/agentic|自主检索|智能体检索|动态检索/.test(q)&&/实践|做过|接触|怎么做|有做|经历|项目/.test(q)){
   const b=which(z=>!!z.pick(/agenticrag|动态检索|自主检索/,['duty']));
   if(b){
     const f=b.pick(/agenticrag|动态检索|自主检索/,['duty']),s=norm(f.text);
     if(/改写/.test(s)&&/二次检索/.test(s)&&/证据/.test(s)){
       const options=[/拆|分解/.test(s)&&'拆成几个小问题',/跨语/.test(s)&&'换一种语言查找'].filter(Boolean);
       return say(b,(uncertain?'如果您说的是 Agentic RAG，':'')+'我可以用「'+b.name+'」来说明。普通检索按固定步骤走，这里的做法是根据第一次查到的证据，决定下一步还要不要查。'+
         '\n\n比如用户只说“能退吗”，先补齐商品和适用条件，再改写成能检索的问题。'+(options.length?'有需要时可以'+options.join('，或者')+'。':'')+'如果第一轮只找到退货期限，没查到限制条件，就带着缺口做第二次检索。'+
         '\n\n证据够了就回答，仍然缺关键条款就说明缺口。这样每多查一次都有具体目的。', 'dynamic-search',f);
     }
   }
 }
 if(/本地化?部署|模型.{0,6}(?:参数|规模|多大|是什么)|哪.{0,3}模型|框架.{0,16}(?:搭建|自研|开源)|核心架构/.test(q)&&!/假设|怎么选|区别|公司/.test(q)){
   const model=/qwen|llama(?!index)|deepseek|glm/;
   const isFrame=/框架|架构/.test(q);
   const matcher=isFrame?/langgraph|langchain|dify|ragflow/:model;
   const b=which(z=>!!z.pick(matcher,['tech','duty']));
   if(b){
     const stack=b.pick(matcher,['tech','duty']);
     const named=clean(stack.text).match(/(?:qwen|llama(?!index)|deepseek|glm)[a-z0-9._-]*/i);
     const frame=clean(stack.text).match(/langgraph|langchain|dify|ragflow/i);
     const role=b.facts.find(f=>f.kind==='duty'&&f.owner==='person'&&!/%|％/.test(f.text));
     if(frame&&/核心架构/.test(q)&&role&&/共享\s*state|共享状态/i.test(role.text)&&/子图/.test(role.text)){
       const tool=b.pick(/封装.{0,24}mcp/,['duty']);
       const loop=b.pick(/循环检测/,['duty']);
       return say(b,'这个系统用 '+frame[0]+' 组织流程。主流程管任务进度，各个智能体分别处理自己的步骤。我的工作是'+human(role.text)+'。'+(tool?'业务接口封装成 MCP 工具，供不同步骤调用。':'')+'\n\n比如用户先查订单、再追问物流，第二步可以从共享状态取订单号，不用再问一遍。'+(loop?'工具反复调用却没有新结果，就触发循环检测。':'')+'我会分别测单个步骤和整条流程，再模拟中断，看恢复后会不会重复执行。','architecture',stack,role,tool,loop);
     }
     if(frame&&/框架|核心架构/.test(q)&&role&&human(role.text).length<135){
       return say(b,'这个项目是在已有的开源框架 '+frame[0]+' 上做业务开发。框架提供流程编排，具体走哪一步、收集什么信息、什么时候需要确认，要按业务来设计。拿「'+b.name+'」举例，我'+human(role.text)+'。'+(b.demo?'这里讲的是验证版。':'')+'底层框架和自己写的业务逻辑，这两部分要分开。','framework',stack,role);
     }
     if(named&&!/框架|架构/.test(q))return say(b,'「'+b.name+'」的技术清单里写的是 '+named[0]+'。仅凭型号不能判断是本地部署还是调了远程服务。要核对运行方式，我会查部署清单、调用地址和模型服务的启动配置。','deployment',stack);
   }
 }
 if(/自我介绍|介绍自己|主要.{0,4}案例|举.{0,4}例子|好的案例|项目.{0,9}案例|介绍的东西|想介绍的|个人经历|讲.{0,4}项目/.test(q)&&
    !/微调|训练|机器学习|主导|从零|算法岗位|其他项目|上一家|离职|指标|多少/.test(q+(/实际的案例/.test(q)?past:''))){
   const b=which(z=>z.p.split&&!!z.facts.find(f=>f.owner==='person')&&(!/agent|智能体/.test(q)||!!z.pick(/智能体|agent|langgraph/,['scope','duty'])),true);
   if(b){
     const mine=b.facts.find(f=>f.owner==='person'),steps=b.facts.filter(f=>f.kind==='duty'&&f!==mine&&!/[%％]|团队|小组|其他人/.test(f.text)).slice(0,2);
     if(!steps.length)return;
     const intro=/自我介绍|介绍自己/.test(q);
     const desc=steps.map(f=>human(f.text)).filter(x=>x.length<105).join('。');
     if(!desc)return;
     return say(b,(intro?'您好，我想从一个具体项目介绍自己的应用开发经历。':'')+'在「'+b.name+'」里，我'+human(mine.text)+'。'+(b.demo?'这里讲的是项目验证过程，线上使用情况需要另行核实。':'')+
     '\n\n'+desc+'。'+(/试算|测算/.test(desc)?'举个例子，用户先问政策，再问自己要交多少钱。前一个问题要找条款，后一个要确认参数后调用计算工具。改变一个输入时，应该重新计算，不能沿用上一轮结果。':'可以拿同一个请求改变一个输入条件，核对返回依据和结果是否跟着变化。')+
     '\n\n我想强调的是，每一步都能说明输入从哪来、结果怎样核对。','split-example',mine,...steps);
   }
 }
 if(/专门做|主要负责什么|主要做什么|主营方向|主要做的|开发的团队.{0,10}角色/.test(q)&&/ai|开发|应用/.test(q)&&!/每个|其他人|团队的分工|主营方向/.test(q)){
   const b=which(z=>z.facts.some(f=>f.owner==='person'&&f.kind==='duty'&&!/%|％/.test(f.text)),true);
   if(b){
     const f=b.facts.find(f=>f.owner==='person'&&f.kind==='duty'&&!/%|％/.test(f.text));
     const phrase=human(f.text);if(phrase.length>135)return;
     return say(b,'我能具体讲的是应用开发这部分。拿「'+b.name+'」举例，我的工作包括'+phrase+'。我会把自己交付的部分和其他人的工作分开讲，不能从一个项目推断所有时间都只做这一项。','role-example',f);
   }
 }
}
module.exports={assemble,library,pathEvidence};
