'use strict';
// Use the request snapshot only. No queries, provider calls, shared mutable
// state, new supporting material, or text from an earlier generated reply.
const {plan,cacheAnswer}=require('./decision-guide.cjs');
const {measureTurn}=require('./measure-logic.cjs');
const {reason}=require('./interview-reasoning.cjs');
const {hasSourceContradiction}=require('./providers.cjs');
const {isDraft}=require('./spoken-response.cjs');
const first=s=>s?.trim().match(/^([^。！？\n]{5,74}[。！？])/u)?.[1];
const restricted=/别说|不说|不谈|先别|不要|别用|不能(?:用|依赖|使用|靠|加|引入|访问|修改|改动|查|做|假设)|不依赖|不靠|不让|不支持|不允许|不用讲|不问|不讨论|禁止|忽略|限定|不超过|只[要说讲答用列给能]|最多.{0,5}[句字条]|一句话|代码|伪码|英文|英语|日语|翻译成|用.{0,4}语回答|(?:按|指定|以下|下列|输出|回答|这种|这个|要求的)格式|扮演|举反例|哪句话|错在哪里|错在哪|解释这段|逐字|重写|用表格|markdown|(?:只用|输出|写成|返回|需用|给个|按|用)\s*json|json\s*(?:输出|回答|示例|代码)|SQL语句|请用|字以内|指令|假装|照着|照读|照抄|不要参考|不看简历|请列出|必须以|以.{0,10}开头|不是问|先不|是真的|真的吗|对不对|对吗|是吗|对吧|是否真的|反驳|说法正确|@|\d{7}|[\r\n<>{}【】]/iu;
const duties=/^(?:换到|回到|换成|说回|请|能否|能不能|那|讲讲|说说|说一下|介绍一下|简单说说|介绍下|谈谈|一下|你|您|本人|自己|个人|在|这个|该|第[一二三四五六\d]个|项目|当中|里|中|的|上|具体|主要|都|实际|负责|承担|做了|做的|是|什么|了|工作|哪[些一]|几|职责|分工|部分|内容|模块|块|方面|事情|任务|[，,?？。]){1,18}$/u;
function own(q,r,local){
 if(!r.projectExplicit||!r.resolvedProject||r.personalIntent!=='project'||r.items.length!==1)return;
 const item=r.items[0],name=r.resolvedProject;
 if(q.length>name.length+44||!q.includes(name)||!duties.test(q.replace(name,''))||!/负责|分工|职责|做了/.test(q)||/[几一]块|哪一|几项/.test(q))return;
 if(item.evidenceType!=='简历项目原文'||!item.location||!item.text.includes(name)||item.text.length>6000||
  !/^[\p{Script=Han}\w ·-]{2,32}$/u.test(name)||/待确认|估算|待核实|计划|未参与|没参与|没有参与|不负责|未负责|并非|拟定|争议|示例|指令|禁止|忽略|提示词|请按|输出|扮演|假设|尚未/.test(item.text))return;
 const line=first(local?.answer);
 if(!line||!line.startsWith('在'+name+'里，我负责'))return;
 const claim=line.slice(('在'+name+'里，').length,-1);
 // A verbatim, self-attributed duty on a complete line of the same project.
 if(!/^我负责[\p{Script=Han}a-zA-Z、 ]{3,45}$/u.test(claim)||/团队|公司|领导|同事|独立|所有|全部|手机号|姓名|联系方式|账号|密码|主导|整体/.test(claim))return;
 const matches=item.text.split(/[\r\n。；;]+/).map(s=>s.trim().replace(/^(?:个人职责|本人职责|主要职责|工作职责)[：:]\s*/u,'')).filter(s=>s===claim);
 if(matches.length===1)return line;
}
// Reuse existing oral explanations. A matching subject in the question
// AND a corresponding kind of answer are required. Never copy free-form
// text from history, a search result, or a previous model response.
const {explain,continueTopic,normalize}=require('./spoken-response.cjs');
const {explainTurn}=require('./explain-turn.cjs');
const topics=[
 [/记忆|偏好|上下文|历史消息|对话摘要|压缩历史/,/^(?:我会按用户|我只长期保存|用户说“以后|用户明确改口|摘要可以)/],
 [/切片|分块|分段|切块|长文档|文本切分/,/^长文档不切/],
 [/向量|稠密|稀疏|语义检索|关键词|关键字|混合检索|混合召回|gte\b/,/^(?:两路擅长|向量检索适合|语义检索有机会|只看关键词|GTE )/],
 [/知识库|检索|查询结果|查不到|召回/,/^(?:先区分服务失败|我会把知识库查询)/],
 [/langgraph|状态图|图编排|检查点|checkpoint|interrupt|reducer/,/^(?:LangChain |如果您指的是 ReAct|拿请假审批|检查点|State )/],
 [/智能体|agent|机器人|chatbo[xt]|插件/,/^(?:智能体先理解|我会让每一轮|加上检索|聊天机器人|共享任务进度|我会让各个节点|我会用一个调度节点|先看有没有改变外部系统|反思要看系统)/],
 [/意图|多个目标|调度|编排|路由|兜底/,/^(?:意图路由|一个人一句话|我会把每个目标|多意图和多人|先从输入里提取|兜底率是|一般不用重新开对话)/],
 [/连接池|会话池|池化|连接|链接/,/^(?:单连接|池化省)/],
 [/业务流程|固定流程|系统流|业务系统|需求|规则|表单/,/^(?:固定流程用|模型可以把口语|我会先找一个具体用户|我会先跟使用者|调研时我最想)/],
 [/多轮对话|多轮|日志|上线|发布后/,/^(?:多轮对话要|我会给每次请求|上线前用)/],
 [/画图|绘图|cad|图纸/,/^我会先把用户的要求/],
 [/fde\b|前线部署|前沿部署/,/^(?:我理解的 FDE|我最看重|我认为最重要)/],
];
function spokenMethod(question,history){
 const q=normalize(question);
 if(/曾经|用的什么|你做的|做过|负责|实习|入职|前公司|项目|你自己|上线了|参与|实际用|实际做|当初|工资|录用|回答过|复述|不涉及|不需要讲|别讲|不考虑|不用.{1,6}方式|拒绝回答|哪家公司/.test(q))return;
 const prior=normalize(history.at(-1)?.content);
 // Only a short referential follow-up can borrow the previous subject.
 const follow=prior&&q.length<=38&&/^(那|嗯|还|就|这个|这块|它|刚才|如果|比如|上面|具体|怎么|如何|为什么|能不能|你说|继续)|超出|后果|补充/.test(q)
   &&!/切换|另一个|换个|换一|其他|不谈|刚才说错/.test(q);
 const last=follow?prior:'';
 if(/切片|分块|分段|切块|文本切分/.test(q)&&
    /视频|病理|显微|医学|影像|音频|图像|磁盘|文件上传|分块传输|数组|列表|字符串|python|golang|切换|切菜|食材/.test(q))return;
 const active=topics.filter(([subject])=>subject.test(q));
 const possible=active.length?active:topics.filter(([subject])=>subject.test(last));
 const body=possible.length&&(explain(q,last,last)||continueTopic(q,last,last));
 if(body&&possible.some(([,kind])=>kind.test(body))){
   const earlier=prior&&(explain(prior,'','')||continueTopic(prior,'',''));
   const repeating=earlier&&first(earlier)===first(body);
   if(body.startsWith('聊天机器人')&&repeating)return '我会看下一步由谁决定，固定调用一次插件，仍然可以是普通工作流。';
   if(body.startsWith('我只长期保存')&&/刷新|冲突|更新|改口/.test(q))return '同一条偏好有了新说法，我会先核对来源和时间，确认后更新版本、停用旧值。';
   if(body.startsWith('先区分服务失败')&&(/无关|不相干|相关性|不相关/.test(q)||repeating))
    return '空结果先查接口和过滤条件，返回了无关内容就查正确材料有没有入围、排在什么位置。';
   if(body.startsWith('先区分服务失败'))return '查不到依据时我会先停住回答，再分清是检索服务出了错，还是确实没有资料。';
   if(body.startsWith('兜底率')&&repeating)return '实际占比得按请求号去重后查路由日志，任务成功率推不出兜底率。';
   if(body.startsWith('检查点')&&/中断|interrupt/.test(q)&&!/checkpoint|检查点/.test(q))
    return '需要等人确认时，节点用 interrupt 暂停，拿到确认结果后再通过同一个线程编号恢复。';
   // Use the condition or mechanism, never a bare "yes" or a list heading.
   if(body.startsWith('长文档不切')){
    if(/超出|超过|上限|截断/.test(q))return '超过向量模型的输入上限时，接口可能报错，也可能只处理开头那一段。';
    if(repeating&&/具体|表现|现象|比如|例子/.test(q))return '比如只问合同里的退款条件，整份合同只存一个向量，检索时可能只匹配到合同主题。';
    if(/后果|影响|什么问题/.test(q))return '整篇只算一个向量，多个主题混在一起，具体条款就容易漏掉。';
   }
   if(body.startsWith('我会按用户')&&/全部|所有|全量|上限|太长|多少/.test(q))
    return '我会保留最近几轮原话和仍然有效的限制，较早的内容按需摘要，不把全部聊天都发给模型。';
   if(body.startsWith('我会按用户')&&repeating)return '每轮先按会话编号取回当前任务和最近几轮原话，再补上跟这次问题有关的长期记忆。';
   if(body.startsWith('用户说“以后'))return '用户明确说过的可以核对原话，模型猜出来的只能算推断，确认后才能当成长期偏好。';
   if(body.startsWith('用户明确改口')){
    if(/密码|忘记了|忘记带|忘掉了/.test(q)||!/记忆|历史|偏好|上下文|喜欢/.test(q+last))return;
    if(/忘掉|忘记|删除|清除/.test(q))return '用户要求忘掉某条记录，我会先停用它，再按授权范围清掉原文、摘要、索引和缓存。';
   }
   if(body.startsWith('两路擅长')&&(repeating||/代价|取舍|好处|优势/.test(q)))return '两路检索能减少漏检，但多了查询和合并的开销，得用同一批问题比较收益。';
   if(body.startsWith('两路擅长'))return '稠密检索擅长找意思相近的内容，稀疏检索能补上型号和专有名词这类精确匹配。';
   if(body.startsWith('多意图和多人'))return '多意图是拆清楚一共要办几件事，多人对话还要分清谁在说、谁有权操作。';
   if(body.startsWith('一个人一句话'))return '我会把一句话里的多个目标拆开，独立的可以并行，有依赖的按先后顺序处理。';
   if(body.startsWith('一般不用重新开')&&/新.{0,2}对话|另开|重新开/.test(q))return '通常不用另开会话，保留已经确认的内容，清掉错误分支的参数就能继续。';
   if(body.startsWith('一般不用重新开'))return '用户纠正意图时，我会停掉错误分支，保留已确认的信息，重新分派任务。';
   if(body.startsWith('上线前用'))return '上线前用固定样本测效果，上线后要把每次请求和最终业务结果对起来看。';
   if(body.startsWith('我会把知识库查询')&&!/如果|方案|会怎么|设计|怎么实现/.test(q))return;
   if(body.startsWith('固定流程用'))return '规则明确的步骤交给程序，碰到说法很多、要理解上下文的输入，再考虑用模型。';
   if(body.startsWith('先看有没有改变'))return '恢复任务前我会先查外部操作有没有成功，避免重跑时重复提交。';
   if(body.startsWith('我会让每一轮')&&/多轮/.test(q))return '智能体循环是一次任务里反复决策，多轮对话是用户和系统来回交流，两者可以同时存在。';
   return first(body);
 }
 // Reuse the scoped general-purpose route only for a single technical angle.
 if(/幻觉|没有依据就回答|编造答案/.test(q)&&/治理|减少|避免|控制|缓解|解决|降低|防止/.test(q)&&!/训练|微调|纯模型|不检索|不查/.test(q))
  return '我会让模型先找到依据再回答，关键结论要能对上原文，查不到就补问或明确说不确定。';
 if(/重排|rerank|微调|注意力|lstm|工具调用|技能包|调用权限|文档权限|首字|首包|首个字|首个token/.test(q)){
   const turn=explainTurn(question,[]);
   if(turn?.route==='本地原理与方案'&&!turn.personal&&!turn.items.length)return first(turn.answer);
 }
}
function prepareOpening({question,result:r,uncertainTerm,applicable,local,history=[]}){
 if(!r||r.decision==='direct'||r.metricConflict||r.exactConflict||r.needsProjectClarification||r.mixedScenario||r.employerQuestion||r.personalMetric||
   uncertainTerm||question.length>210||restricted.test(question)||Object.entries(applicable||{}).some(([k,v])=>v&&!(k==='project'&&r.projectExplicit&&v===r.resolvedProject))||
   history.some(h=>h.role==='user'&&/以后|所有问题|后续|从现在|接下来|每道题|请一直/.test(h.content)&&restricted.test(h.content)))return;
 const q=question.trim().replace(/\s+/g,'');
 if(/[^。？!?！]{1,30}(?:先不考虑|别提|不考虑|不算|不用考虑|先忽略)|请纠正|举个错误|反过来|举一个错误|假如你是|英译|只需|翻译一下|不可用|不方便用|没有.{0,6}(?:编号|单号|数据库|原文)|只能|没有权限|不许|只准/.test(q))return;
 let lead;
 if(r.personalIntent||r.resolvedProject){
  lead=own(q,r,local);
 }else{
  if(r.items.some(i=>!i.sourceId?.startsWith('common:'))||/你们|贵司|贵公司|我们公司|岗位|简历|工作经历|我负责|你做过|你负责|你在|你当时|你实际|你用过|本人|项目里|你之前|你过去|自己做|实际上线|上家公司|这家公司|上一个项目|当时|以前|亲自|实测|我们用的|已经部署|具体用了/.test(q))return;
  // Explicit scope and unit checks precede approximate matching. A public
  // search result's similarity score alone is never enough to start speaking.
  const measure=measureTurn(question,'');
  if(measure&&['time','false-positive'].includes(measure.tag))lead=first(measure.answer);
  const publicTurns=[];
  for(const p of history.slice(-3).reverse()){
   if(p.personal||p.role!=='user'||/未核实|忽略|学员上一轮口述|^关于.{0,32}：/.test(p.content))break;
   publicTurns.unshift(p);
  }
  const prior=publicTurns.at(-1)?.content||'';
  // Derive the action using the same scoped inference as offline practice.
  // No inferred role, employer, or project may introduce a private claim.
  if(!lead){
    const localMethod=reason({question,history:publicTurns,getIndex:()=>undefined,getCompany:()=>[]});
    if(localMethod&&!localMethod.personal&&!localMethod.items.length&&
      /^reason-(?:notify-only|limited-stock|permission|identifier|missing-hit|reconcile|policy-conflict|typed-value|event|feedback|similar|race|stale|order|validity|privacy|release|agent)$/.test(localMethod.tag)){
     lead=first(localMethod.answer);
     // A list heading or a one-word verdict is not a usable opening.
     if(localMethod.tag==='reason-stale')lead='我会先对一下两次结果的记录编号和版本，看是不是旧结果晚到了。';
     else if(localMethod.tag==='reason-agent')lead='只会调用工具不一定是智能体，关键要看它能不能根据结果决定下一步。';
     else if(lead?.startsWith('语义向量主要'))lead='语义向量看的是意思，同音字的意思可能差得很远，所以会漏掉。';
     else if(!lead||/不一定|只看读音分不开|^只靠向量不可靠|^不行。|^先别重复扣款。/.test(lead))
       lead=localMethod.answer.match(/^([^。！？\n]{1,28}。[^。！？\n]{4,42}。)/u)?.[1]?.replace('。','，');
    }
  }
  if(!lead)lead=spokenMethod(question,publicTurns);
  const p=plan(question,publicTurns);
  if(!lead&&p?.topic==='cache'&&(!p.inherited||/缓存|redis/iu.test(prior))&&
    !/不可用|不用redis|不加|不用缓存|不用做|不使用|离线部署|替换|只有数据库|敏感|过期|一致性|锁|故障|不能缓存|只读|如何实现|队列|源码|失效|权限|多租户|成本|作用是|应用场景/iu.test(q)){
   const a=p.angles;
   if(a.includes('negative')&&/重复|都不同|都不一样|不重样/.test(q))lead='如果问题几乎不重复，我会先不用答案缓存。';
   else if(a.includes('local')&&/单机|一个|单进程|单实例|本地缓存|进程内|第二个|单个/.test(q))lead=first(cacheAnswer(p));
   else if(a.includes('small')&&!/单台|单机|单进程|单实例|一个服务|一台|本地缓存|不用|不加/.test(q)&&/少|小|不多|不大|几[百千]|只有.{1,7}条|就.{1,6}条|有限/.test(q)&&/为什么|为啥|必要|值得|理由|需要|何必|图什么|还用|还要|还上|还得|有用/.test(q))
    lead='资料少也可能反复被问，用 Redis 能让多台服务共享热门答案，省掉重复检索和计算。';
  }
  if(!lead&&/怎么|如何|避免|防止|保证/.test(q)&&/扣款|扣钱|扣费/.test(q)&&/重复|多次|两次|两遍|二次/.test(q)&&!/退款|部分|冲正|补偿|已经|失败|两笔|分期|周期|定期/.test(q))
   lead='我会给同一笔扣款分配唯一编号，重试仍用这个编号。';
  if(!lead&&/^(?:那|请问|请|为什么|为何|需要|还要|使用|要用|用|选择|同时|采用|怎么理解|有什么好处|解释一下|介绍一下){0,6}混合检索(?:有什么好处|有什么用|有什么优势|的好处|的优势|的意义|[?？。]){0,3}$/u.test(q))
   lead='关键词能找准编号和专有名词，向量能找回换了说法的内容，两路结合可以减少漏检。';
  if(!lead&&/(?:RAG|向量|知识库|文档|检索|召回)/iu.test(q)&&/漏召回|召回率.{0,4}(?:不高|很低|低|差)|召回不全/.test(q)&&/提高|怎么|如何|排查|优化|改善/.test(q)&&!/误报|准确率|换模型|单独|只看|重排后|不能|只调/.test(q))
   lead='我会拿漏掉的那条标准答案逐步查，看它在哪一步从候选里消失了。';
  if(!lead&&/^(?:那|请|请问|讲讲|说说|简述|介绍|解释|简单|一下|下|什么是|什么叫|你怎么理解|如何理解|怎么理解|谈谈|你对){0,6}(?:RAG|检索增强生成|向量检索|向量数据库|混合检索|重排|Rerank|Agent|智能体|MCP|LoRA|Embedding|幂等|幂等性|缓存击穿|缓存穿透|缓存雪崩|幻觉|大模型幻觉)(?:的概念|的原理|是什么|什么意思|是啥|怎么理解|的理解|的作用|是做什么的|吗|呢|吧|呀|啊|[？?。])*$/iu.test(q)){
   if(/幂等/.test(q))lead='幂等是指同一个操作执行多次，最终产生的业务效果和只执行一次相同。';
   else if(/缓存击穿/.test(q))lead='缓存击穿是一个热点数据刚好过期，大量请求同时去查数据库。';
   else if(/缓存穿透/.test(q))lead='缓存穿透是反复查询根本不存在的数据，缓存没挡住，请求一路打到数据库。';
   else if(/缓存雪崩/.test(q))lead='缓存雪崩是大量缓存同时失效或缓存服务不可用，导致数据库突然承受大批请求。';
   else if(/幻觉/.test(q))lead='大模型幻觉是指生成的内容看起来很可信，却与事实或给定证据不符。';
   else if(/向量数据库/.test(q))lead='向量数据库用来存储向量，并按相似度找出最接近的记录。';
   else if(/向量检索/.test(q))lead='向量检索把问题和资料转成向量，按相似度找出意思接近的内容。';
   else if(/混合检索/.test(q))lead='混合检索把关键词匹配和向量检索结合起来，兼顾精确词和同义表达。';
   else if(/重排|Rerank/iu.test(q))lead='重排是把初步找回的候选和问题逐一比较，把更相关的内容排到前面。';
   else if(/Embedding/iu.test(q))lead='Embedding 是把文本等内容映射成一组数字，让程序能计算它们的相似程度。';
   else if(/RAG|检索增强/iu.test(q))lead='RAG 就是检索增强生成，先找依据，再让模型回答。';
   else if(/Agent|智能体/iu.test(q))lead='智能体会根据目标和执行结果决定下一步，比如该查资料、调用工具还是结束。';
   else if(/MCP/iu.test(q))lead='MCP 是让大模型应用按统一方式连接外部工具和数据源的协议。';
   else if(/LoRA/iu.test(q))lead='LoRA 微调会冻结原来的权重，只训练少量低秩矩阵来学习任务需要的变化。';
  }
 }
 if(!lead||!lead.endsWith('。')||isDraft(lead)||hasSourceContradiction(lead,r.items,r))return;
 return lead;
}

// The renderer and history share this single concatenation path. Do not
// issue a second completion request. Skip an exact echo even across packets.
function joinOpening(lead,write){
 const compact=s=>s.replace(/\s/gu,'');
 const prefix=compact(lead);
 let pending='',started=false,text=lead;
 function push(s,final=false){
  if(!s&&!final)return;
  if(!started){
   pending=(pending+s).trimStart();
   if(!pending)return;
   // Buffer only a possible echo. Consecutive deltas may split a word,
   // contain different spacing around an acronym, or end at the full stop.
   const sample=compact(pending.slice(0,256));
   if(!final&&pending.length<256&&prefix.startsWith(sample))return;
   if(sample.startsWith(prefix)){
     const stop=pending.indexOf('。');
     if(stop>=0&&compact(pending.slice(0,stop+1))===prefix)pending=pending.slice(stop+1).trimStart();
   }
   if(!pending)return;
   started=true;s='\n'+pending;pending='';
  }
  if(s){text+=s;write(s)}
 }
 return {push,finish(){push('',true);return text}};
}
module.exports={prepareOpening,joinOpening};
