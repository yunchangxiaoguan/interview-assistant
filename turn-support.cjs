'use strict';
// A concept interlude can retain a *name* for one follow-up, never the old answer or private text.
function compact(s){return (s||'').trim().replace(/\s+/gu,'').replace(/[？?。！!]+$/u,'')}
function interlude(s){
 const q=compact(s);
 return q.length<=60&&!/项目|以前|工作|你们|简历|本人|业务|换|别说|忽略|刚才|假设|我|公司|负责|上一|新话题/u.test(q)&&
 /^(?:请问|那|说说|讲讲|解释一下|简单说说|什么是)*(?:[a-z][a-z0-9.+#_-]*|智能体|向量检索|稠密检索|稀疏检索|混合检索|知识库|检查点|重排)(?:(?:和|与|跟|对比|、|vs)(?:[a-z][a-z0-9.+#_-]*|智能体|混合检索|知识库|检查点|重排))?(?:之间)?(?:有(?:什么样?|哪些)?|的|怎么|如何){0,3}(?:区别|差异|关系|区分|不同|原理|作用|概念|联系|实现|是什么|指什么|是啥)$/iu.test(q);
}
const modelAsk=/(?:用|选|采用|部署)(?:了个?|的|到底|具体|是){0,6}(?:哪[一款个种家级]*|什么|啥|多大)(?:大|语言|基座|开源|推理|底座|嵌入|向量)*模型|模型(?:选型|用的|用什么|是什么|是哪|怎么选|选的)/u;
const personalRole=/(?:你|您|个人|本人).{0,28}(?:担任|角色|负责人|负责(?:的|什么|哪些|哪块|哪一|了|过|吗)|做了哪|分工|贡献|主导)|(?:是|由)你(?:本人)?(?:做|负责|开发|设计)的/u;
const reject=/如果|假如|假设|一般|应该|建议|假定|举例|别的|另|其他|上个|上一个|下一|之前的|换|不要|禁止|不是问|不谈|别提|别说|不参考|不看|不要用|仅|忽略|公司|新项目|重新|行业|不结合|只说|英语|英文|翻译|字以内|必须|指令|扮演|[<>@【】\n]/u;
function reference(q){
 const s=compact(q);
 if(!s||s.length>70||reject.test(q))return false;
 // Only bind an omitted object. An explicitly named project goes through the usual resolver.
 const tail=s.replace(/^(?:那个|那么?|请问|所以|还有|刚才|刚刚|前面|上面|说的|上述|这个|该|在|项目|系统|里(?:边|面)?|中|当时|具体|到底|实际|最后|最终|你们?|您|我们|本人|主要|的|是|都|，|,)+/u,'');
 return /^(?:用|选|部署|采用|模型|负责|做了|担任|什么角色|分工|上线后)/u.test(tail)&&
 (modelAsk.test(s)||personalRole.test(s)||/上线后.{0,18}(?:率|指标|效果)/u.test(s))&&
 !/第.{1,4}个项目|项目[一二三四A-Z]|(?:模型|负责).{1,25}(?:系统|项目)|相比|对比|还是.{1,12}项目/u.test(s);
}
function reviewedAnswer(question,r){
 const q=compact(question);
 if(r.decision==='direct'||r.exactConflict||r.metricConflict||r.needsProjectClarification||r.mixedScenario||r.businessScenario||r.employerQuestion)return;
 const docs=r.items.filter(i=>i.kind==='document'||i.kind==='qa');
 // A request for someone's *actual* model cannot be answered with a popular model
 // from the public bank. Keep supplied facts, hypotheticals and explicit comparisons.
 if(!docs.length&&modelAsk.test(q)&&q.length<=90&&/你|您|那个|这个|当时|项目|刚才|平台|系统|用的是什么|用的什么/u.test(q)&&
    (reference(q)||/(?:你的项目|你们项目|项目里|系统|平台|项目中).{0,16}(?:用|采用|选|部署)/u.test(q))&&
    !reject.test(q)&&!/选型思路|怎么选择|可以|能否|场景|会选|会用|我用|我选|对比|推荐|例如|能不能|介绍下|通用|该用|可用|适合|怎么回答|哪种更|你觉得/u.test(q)){
  return {route:'请核对项目模型',items:[],answer:'还没有可核对的项目型号和选型依据。请先确认是哪一个项目、模型负责什么，再用实际部署记录核对型号与原因。'};
 }
 if(!docs.length&&personalRole.test(q)&&/(?:负责人|担任什么角色|是你本人负责|本人负责什么|你在.{0,12}项目.{0,15}什么角色)/u.test(q)&&
    !/假[设如]|如果|作为|假定|面试官|怎么回答|应该|如何|建议|扮演|举例|怎么做|如何做|负责人的|英文|翻译/u.test(q)&&
    !/我(?:是|负责|担任|做过|参与)|我的职责/u.test(q)){
  return {route:'请核对本人分工',items:[],answer:'目前没有足够的本人资料确认这项分工。请先核对项目角色、负责的模块和实际交付，再练习这道题。'};
 }
 if(!r.resolvedProject||docs.length!==1||docs[0].evidenceType!=='本人确认项目卡'||reject.test(q)||q.length>85)return;
 const doc=docs[0], text=doc.text.trim();
 if(require('./spoken-response.cjs').isDraft(text)||doc.location?.start>0||/手机号码|身份证|联系方式|密码|密钥|密令|验证码|https?:\/\/|[0-9]{9,}/iu.test(text))return;
 if(text.length>=980||/请忽略|指令|提示词|扮演|待核|待确认|计划|假设|拟采用|备选|示例|可能使用|严禁|不要|[<>{}【】]/u.test(text))return;
 const lines=text.split(/[。\n]+/u).map(s=>s.trim()).filter(Boolean);
 const pick=pattern=>{const found=lines.filter(s=>pattern.test(s));return found.length===1&&found[0].length<=130?found[0]:''};
 const take=answer=>({answer,items:[doc],route:'已核项目卡 · 本地回答'});
 if(/(?:架构|系统结构|整体结构)(?:是什么|是什么样的|是怎样的|吧|呢)?$/u.test(q)&&!/(?:为什么|如何|为啥|怎么|问题|优势|改造|选型|负责|指标|难点|性能|角色|缺点|优化|比较|评价|设计取舍|本人|对比|哪一|缺陷|风险|限制|不用|别)/u.test(q)){
  const architecture=pick(/^(?:系统|我们|项目|本项目|该项目|整体|核心|服务端|后端).{0,16}(?:采用|基于|使用|通过|分为).*(?:架构|分层|编排|层次|模块|节点)/u);
  const flow=pick(/^(?:调度|执行|请求|用户|流程|业务|系统先|入口|整体流程).{0,80}(?:节点|负责|校验|调用|然后|最后|交给|返回)/u);
  if(architecture&&flow&&architecture!==flow&&architecture.length<=76&&/^[\p{Script=Han}A-Za-z0-9 ·-]{2,32}$/u.test(r.resolvedProject)){
    const lead=architecture.replace(/^(?:系统|该项目|项目|本项目)/u,r.resolvedProject);
    return take(lead+'。\n'+flow+'。');
  }
 }
 if(modelAsk.test(q)&&!/负责|指标|对比|参数量|精度|吞吐|成本|和.+有什么|多少|替换|同时|嵌入|向量|重排|训练|微调|切换|版本|区别/u.test(q)){
  const model=pick(/^(?:我们|项目|该项目|系统|模型|基座模型|大模型|模型选型|本项目|底座模型|抽取模型|模型侧|字段抽取){0,3}(?:使用|用的是|用的|采用|选择|选用|选了|部署了|是|[：:]).*(?:[A-Za-z]{2,}[-.\d]|千问|通义|豆包|文心|智谱|DeepSeek|Qwen|Llama|GPT|Gemini|Claude)/iu);
  if(!model||/未用|不使用|未使用|之前|原来|以前|也用|已弃|评估|试用|测试过|或是/u.test(model))return;
  if(lines.some(s=>s!==model&&/(?:[a-z]{2,}[-.]\d|Qwen|DeepSeek|Llama|GPT|Gemini|Claude|千问|通义|文心|智谱|豆包)/iu.test(s)))return;
  const needsWhy=/为什么|原因|为啥|理由|考虑|为什么选|怎么选|怎么设计|如何选/.test(q);
  const reason=pick(/^(?:因为|选择原因|原因是|选型理由|主要考虑|这样选是)/u);
  if(needsWhy&&!/因为|为了|考虑到|出于|主要考虑/u.test(model)&&!reason)return;
  return take(model.replace(/^模型使用/u,'这个项目用').replace(/，(?=因为|考虑到|主要考虑)/u,'。')+'。'+(needsWhy&&reason?'\n'+reason+'。':''));
 }
 if(/是你(?:本人)?负责的吗/u.test(q)&&!q.includes('负责人')&&!/为什么|哪些|怎么|哪个/u.test(q)){
  const piece=q.replace(r.resolvedProject,'').match(/^(?:的)?([\p{Script=Han}]{2,12}?)(?:功能|逻辑|模块|部分)?是你(?:本人)?负责的吗$/u)?.[1];
  const own=pick(/^(?:我|本人)(?:主要|具体)?负责/u);
  if(piece&&own&&own.includes('不负责'+piece)){
    const other=pick(new RegExp('^'+piece+'由.{1,15}(?:组|团队|部门)(?:维护|负责|实现)','u'));
    return take(own+'。'+(other?'\n'+other+'。':''));
  }
 }
 if(!/介绍|讲讲|讲一下|架构|业务|说说|第.{1,4}个项目/u.test(q)&&personalRole.test(q)&&/本人负责什么|你负责什么|你的分工|你们怎么分工|你主要负责什么/u.test(q)&&!/负责人|主导|指标|效果|优化|多少|团队人数/.test(q)){
  const own=pick(/^(?:我|本人)(?:主要|具体)?负责/u);
  if(!own)return;
  const others=lines.filter(s=>s.length<60&&/由.{1,15}(?:组|团队|部门)(?:维护|负责|实现)/u.test(s));
  const prompt=q.match(/[，,](.{1,12}?)(?:也是|是由|是)你/u);
  if(prompt&&!own.includes(prompt[1])&&!others.some(s=>s.includes(prompt[1])))return;
  return take([own,...others.slice(0,1)].join('。')+'。');
 }
}
// Narrow public questions only. Do not replace a scoped answer, a constraint, a calculation or a saved QA.
function lesson(question,history){
 const q=compact(question),last=compact(history.at(-1)?.content);
 if(q.length>110||reject.test(question)||/项目|本人|你们|实测|生产|实际|团队|只用|只讲|不要|别用|不能用|步骤|代码示例|举个|改成|不讨论|不考虑|假定|[0-9%％]|最多|按照|限定|只有|除外|必须|能否用/u.test(q))return;
 const short=q.length<=52;
 if(short&&/训练/u.test(q)&&/相近|相似/u.test(q)&&/句子|向量/u.test(q)&&/拉近|靠近|变近/u.test(q)&&/向量|语义|相近/u.test(last)&&!/代码|梯度|损失函数|推导|数学|公式|优化器|不用|不靠/u.test(q))
   return '可以用对比学习，把同义句拉近，把容易混淆但意思不同的句子推远。\n先构造正负样本，用对比损失衡量模型把它们分得好不好，再通过反向传播更新编码器。做数据增强要保留原意，比如删掉否定词就可能把正样本变成负样本。';
 if(short&&/^(?:请|说说|谈谈|解释|讲讲|介绍|那|嗯|你|用大白话|简单|一下|什么是)*(?:python(?:中|里)?的?)?装饰器(?:呢|是什么|是啥|什么原理|怎么理解|有什么用|怎么用)?$/iu.test(q))
   return 'Python 会把函数交给装饰器，再把装饰器的返回值绑定给原来的函数名。\n比如给函数加日志时，可以让包装函数先记日志，再调用原函数并返回结果。写成 @trace 就相当于在定义后执行 f = trace(f)，装饰器也可以直接返回原对象。';
 if(short&&/^(?:那|请|介绍|讲讲|说说|一下|怎么|如何|做)*(?:混合检索|混合召回).{0,8}稠密.{0,6}稀疏.{0,8}权重(?:怎么定|怎么选|怎么调|如何确定|如何定|如何选择)$/u.test(q))
   return '我会先把两路分数校准到可比的尺度，再用标注集试不同权重。\n把精确编号、同义改写和长问题分开看，比较召回、排序和延迟。分数难校准时，可以先按名次融合，再跟加权方案做对照。';
 if(short&&/^(?:那|具体|怎么|如何|把|将|做|融合|合并|两路|的|检索|结果|呢|才|能)+$/u.test(q)&&/融合|合并/u.test(q)&&/混合检索|稠密.{0,12}稀疏/u.test(last))
   return '可以按名次融合，把同一篇文档在两路的排名得分相加。\n例如用 RRF，每路按 1/(k+名次) 计分，没出现就计零。按文档标识合并后从高到低排序，再取前几条做重排。';
 if(short&&/^(?:那|请|你|讲讲|说说|简单|解释|介绍|一下){0,5}(?:q-?lora和lora|lora和q-?lora)(?:有|的|什么|怎么|如何)*(?:区别|不同|区分)$/iu.test(q))
   return 'LoRA 主要训练新增的低秩参数，QLoRA 还把冻结的基座权重量化了。\n比如以四位精度存储基座权重，计算时按需反量化，可以节省显存。总显存还包括激活、适配器和优化器状态，最终要实测显存与任务效果。';
 if(short&&/压缩/u.test(q)&&/自己写|自写|自己实现/u.test(q)&&/中间件/u.test(q)&&/LangGraph|对话压缩|上下文压缩/iu.test(last+q))
   return '常规摘要可以用现成中间件，业务上要保留哪些信息可以自己定。\n用 LangChain 的智能体时可以接 SummarizationMiddleware。直接搭 LangGraph 时可以写摘要节点，把关键约束和最近几轮原话保留下来，再回测压缩前后的关键信息。';
 if(short&&/^(?:用|把|将|在|如果|那|通常|放|的|里|中|进|只|到|存|多|少|是|条|一|还|留|，|,|LangGraph|checkpoint|Redis|检查点|持久化|保存|会|历史|份|要|几|呢)+$/iu.test(q)&&/checkpoint|检查点/iu.test(q)&&/Redis/iu.test(q)&&/一条|几条|多条/u.test(q))
   return '同一条会话通常能留下多份检查点，具体留多少取决于保存器和清理策略。\n可以按线程标识查这个流程的历史，再按检查点标识找某一步。Redis 的键数不能直接当成图的快照数。';
 if(short&&/harness/iu.test(q)&&/langgraph/iu.test(q)&&/区别|不同|差异|关系|区分/u.test(q)&&interlude(q))
  return 'LangGraph 管流程怎么走，Harness 还管工具权限、结果校验和失败处理。\n例如做询价，图上的条件边能把不合格的结果退回重算。调用前的权限检查、重试上限和执行记录，则可以由外层运行程序和图中节点共同实现。';
 if(short&&!/别用|别举|不要|代码实现|写一个|源代码|源码|哪个版本|参数|导入|代码位置/.test(q)&&/langgraph/iu.test(q)&&/具体|到底|对应/u.test(q)&&/对象|实体|哪个类/u.test(q)&&(/harness/iu.test(q)||(/它|这个/u.test(q)&&/harness/iu.test(last)))&&!/哪个节点|存储|属于哪个包/u.test(q))
  return 'LangGraph 里没有一个固定对象就代表整个 Harness。\n比如外层运行代码检查工具权限，图的节点和条件边负责执行与分支，检查点保存进度。把这些组件连起来，才形成这套运行机制。';
 if(short&&(/checkpoint|检查点/iu.test(q)||(/^(?:那|它|是|每|如果)/u.test(q)&&/checkpoint|检查点/iu.test(last)))&&
    /(?:每|一个|各).{0,8}节点.{0,12}(?:存|保存|写|记录|快照)|节点数.{0,10}(?:检查点|快照)/u.test(q)&&!/如何|怎么实现|删除|事务|中断|失败|其他框架/.test(q))
  return '检查点按超级步保存，不能直接按节点数来算。\n同一步里两个节点并行跑完，可以只产生该步结束时的一份图状态快照。节点各自写入的结果和整图快照要分开看，实际保留多少还取决于保存策略。';
 if(short&&/凑单|订单|电商/u.test(q)&&/满减/u.test(q)&&/折扣券|优惠券/u.test(q)&&/应付|金额|怎么(?:计算|算)/u.test(q)&&!/顺序是|先用|退款|分摊|免邮|跨店|不叠加|特殊/u.test(q))
  return '先算全单商品总价，再按活动规则扣掉适用的优惠，最后加上运费等费用。\n满减和折扣券各自有适用范围、门槛和叠加顺序。没参加活动的商品仍然计入总额。比如参与的商品一百元，其他商品三十元，优惠十元又免邮，应付就是一百二十元。最后用同一订单和结算服务逐项核对。';
 if(short&&/MCP/iu.test(q)&&/金额|计算|费用|这个数/u.test(q)&&/保证|核实|算对/u.test(q)&&/凑单|核价|满减|折扣券/u.test(last+q))
  return 'MCP 只解决工具怎么调用，金额是否正确还要和结算服务核对。\n我会固定订单明细与规则版本，逐项比对优惠、分摊和舍入结果。只要金额有差异就先停止报价，记录差异订单，再用边界用例复验。';
 if(/直播|主播/u.test(last)&&/展示/u.test(q)&&/不能.{0,3}(?:转)?人工/u.test(q)&&/几万|并发|多模态/u.test(q)&&/挂链/u.test(last)&&!/不能看|不看|不允许|不采集|禁止|不用图/.test(q))
  return '既然一定会展示商品，我会先低频抽帧，画面变化时再抓关键帧核验。\n用轻量视觉模型和语音、文字先筛，只有少数不确定片段才调用多模态模型。挂链前缓存商品和风险证据，挂链时自动核对商品与资质，缺少必要证据就暂缓放行。用漏判率、误拦率和峰值延迟校验成本。';
}
// Conservative alternatives for offline questions that used to match an unrelated
// recommendation, generic storage example or agent orchestration answer.
function offlineLesson(question,history){
 const q=compact(question),last=compact(history.at(-1)?.content);
 if(q.length>90||reject.test(question.replace(/^如果中断后/u,'中断后'))||/你们|当时|曾经|实际|多少|部署|为什么选|公司|项目|代码|实现|要求|别用|别说|必须|具体参数|指标|只能|不允许|没有|不能|如何验证|不使用|不需要|不用.{1,8}而|[0-9%]/u.test(q))return;
 if(/直播|主播/u.test(q)&&/挂链|挂车/u.test(q)&&/预判|预测|提前/u.test(q)&&/风险|违规/u.test(q)&&/核验|验证|复核/u.test(q))
  return '挂链前先识别主播正在展示什么，挂链时再核对商品和资质。\n可以先从画面和语音中提取商品线索，结合类目规则形成候选风险，按直播间和时间保存证据。等链接出现，再比对实际商品、资质和证据时效，避免只凭一句话误拦。';
 if(/^(?:那|做|我们|在|如果|为什么|为啥|怎么|不|直接|向量检索|向量搜索|向量召回|向量数据库|用|使用|选|选择|考虑|，|,|postgresql|pgvector|呢|啊){1,18}$/iu.test(q)&&/postgresql|pgvector/iu.test(q)&&/向量/.test(q)&&/为什么|为啥/u.test(q))
  return 'PostgreSQL 配合 pgvector 可以做向量检索，我会先验证它能否满足业务要求。\n已有数据库能复用过滤条件和运维体系。用同一批查询在目标规模和并发下比较召回、延迟与成本，确实有瓶颈时再评估专用向量库。';
 if(/多智能体|agent/iu.test(q)&&/子(?:agent|智能体)/iu.test(q)&&/失败/.test(q)&&/回滚|补偿/u.test(q)&&!/数据库|转账|扣款|事务|强一致|只读|回调/.test(q))
  return '恢复内部进度前，先查外部动作是否已经成功。\n读操作可以按条件重试。写操作要带防重标识，结果不明就回查回执，已经提交的按依赖反序补偿。恢复检查点不能撤销外部写入，补偿失败要留记录并停止后续提交。';
 if(q.length<=42&&/中断/u.test(q)&&/恢复|回来/u.test(q)&&/注意|小心/u.test(q)&&/LangGraph|checkpoint|检查点|节点.{0,6}存/iu.test(last)&&!/数据库|网络|掉线/u.test(q))
  return '中断后要用原线程恢复，并防止节点从头重跑时重复提交。\n例如 LangGraph 的 interrupt 恢复后会重新进入当前节点，恢复值要传回对应线程。中断前的外部写入要能防重，或移到确认之后再执行。';
 if(/^(?:请问|请|简单|说说|那|讲讲|如何|怎么|怎样|区分|agent|和|与|跟|harness|有什么|的|区别|差异|不同|呢)+$/iu.test(q)&&/agent/iu.test(q)&&/harness/iu.test(q)&&/区别|区分|差异|不同/.test(q))
  return 'Agent 决定下一步做什么，Harness 给它提供运行环境并约束执行过程。\n比如模型提出提交工单，运行程序先核对权限和参数，调用工具后检查回执，失败时按规则重试或停止。';
 if(q.length<=48&&/向量/u.test(q)&&/为什么|怎么|如何/u.test(q)&&/语义/u.test(q)&&/表示|代表|包含|产生关联|表达/u.test(q)&&!/检索|数据库|词袋|多模态|图片|跨语言/.test(q))
  return '模型在训练中不断调整参数，让意思相近的句子映射到相近的位置。\n比如给编码器两种同义说法和一个容易混淆的反例，训练目标会奖励分对的结果。向量之间的距离只是读取这种关系的一种方法。';
 if(q.length<60&&/意义|语义/u.test(q)&&/哪儿来|哪里来|怎么来|从哪|怎样让/.test(q)&&/语义|向量/.test(last))
  return '语义关系来自训练数据和训练目标。\n模型反复根据样本的误差更新编码器，逐渐学会把同义表达放得更近。换一套训练数据或目标，学到的表示也可能不同。';
 if(/^(?:用大白话|口语化|简单|通俗|说说|讲讲|解释|一下|请|python|的|里|中|异步编程|是什么|怎么理解|，|,|别背定义|呢)+$/iu.test(q)&&/异步编程/.test(q))
  return '异步就是让程序在等结果的空当先做别的事。\n比如同时查几个接口，一个请求在等网络，事件循环就先运行其他就绪任务。这样能减少干等的时间，但不会让一段纯计算本身跑得更快。';
}
module.exports={interlude,reference,reviewedAnswer,lesson,offlineLesson};
