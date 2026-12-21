'use strict';

// A subject may be shared, but a request for a principle does not request a
// personal claim. Keep these two axes separate through ellipsis resolution.
const topicNames = [
  'RAG','SQL','NL2SQL','BM25','Redis','MySQL','FastAPI','LangGraph','LangChain',
  'Agent','MCP','A2A','LLM','LoRA','SFT','vLLM','HNSW','Transformer','TCP','HTTP',
  'OCR','PDF','BERT','Embedding','Milvus','Kafka','Docker','Python','Dify','GPU',
  '知识库','文档解析','父子检索','查询改写','混合检索','向量检索','稀疏检索',
  '稠密检索','向量库','向量化','工具调用','工作流','编排','意图识别','意图分类',
  '缓存','事务','索引','微调','分块','切片','评测集','提示词','重排','召回',
  '多智能体','智能体','大模型','上下文','注意力','幻觉','推理','并发','量化'
];
const canonical = new Map(topicNames.map(name=>[name.toLowerCase(),name]));
for (const [alias,name] of Object.entries({
  agents:'Agent', llms:'LLM', rerank:'重排', reranker:'重排', prompt:'提示词',
  '检索增强':'RAG','增强生成':'RAG','文本切分':'分块','函数调用':'工具调用','向量数据库':'向量库'
})) canonical.set(alias,name);
const topics = new RegExp([...canonical.keys()].sort((a,b)=>b.length-a.length)
  .map(t=>/^[a-z]/u.test(t)?'\\b'+t+'\\b':t).join('|'),'giu');
function termsIn(text) {
  return [...new Set((text.match(topics)||[]).map(t=>canonical.get(t.toLowerCase())))].slice(0,6);
}

const ask = /什么|怎么|为啥|为什么|如何|多少|多[大久少长高快]|哪|怎样|谁|有没|几[个条种人次天秒亿]|是否|能否|能不能|说说|讲讲|谈谈|介绍|解释|[吗嘛呢么啥咋？?]/u;
const reset = /换(?:一?个|下|到|成)|新(?:的)?(?:问题|话题|场景)|另(?:一|个)|不(?:再|用)?(?:谈|讲|考虑|沿用)|先放一边|改问|重来/u;
const exclude = /(?:不|别)(?:要|用|再|是)?(?:谈|问|讲|说|看|考虑|结合|用|管|涉及|看)?(?:你的?|自己|个人|简历|经历|项目)|与.{0,4}(?:本人|项目|简历)无关|撇开|抛开|只(?:谈|讲|说|问)(?:技术|原理|一般)/u;
const personal = /你们|你(?:本人|自己|这边|在|原来|说的|刚才|提到|讲的|用[了过的]|选[了过的]|做|有[没有]*.{0,4}过)|当时|之前|曾经|简历|实际(?:用|做|测|上线)|上线[后前]|上家公司|工作经历|自我介绍|介绍.{0,3}自己|[一二三四五六七八九十\d]个项目|项目(?:里|中|上|的|当中)|(?:这个|那个|你的|上个|最近|刚才的|你的这个)项目|做过|参与过|遇到过|用过|你是?怎么.{1,12}的[呢吗呀？?。]*$/u;
const duties = /职责|分工|负责|独立|主导|承担|贡献|参与|角色|你.{0,12}项目.{0,4}做什么|做了什么|做了哪些|干了什么|哪.{0,3}你做|团队规模|团队.{0,6}人/u;
const company = /贵司|贵公司|我们(?:这边|公司|部门|团队|的岗位|的业务)|我司|加入我们|应聘|入职|招聘|职位|岗位|\bjd\b/iu;
const hypothetical = /如果|假设|假如|假定|要是|假使|换成|换到|现在让|交给你|让你来|从零|设想|打算|你会怎么/u;
const domain = /业务|场景|客户|用户|门店|电商|订单|退款|医院|医疗|银行|金融|保险|客服|质检|物流|库存|工单|销售|合同|报表|企业|工厂|仓库|供应链|零售|公司|部门|行业|学校|平台/u;
const engineering = /技术|实现|算法|协议|接口|架构|程序|代码|性能|系统|数据|网络|内存|模型|线程|进程|死锁|数据库|回滚|超时|幂等|重试|限流|熔断|异常|日志|队列|延迟|服务|请求|扩容|分布式|索引|检索|向量/u;
const principle = /原理|机制是什么|概念|区别|差异|优缺点|怎么理解|如何理解|是什么意[思义]|什么是|解释一下|为什么(?:要|需要)|一般|通常|从技术|理论上|有什么用|起什么作用/u;
const pointers = /^(?:那|它|他|她|这|上述|刚才|其中|前者|后者|所以|接着|具体|还有|再|然后|为什么|为啥|怎么|如何|多少|多[大久少长高快]|几|哪)|(?:这个|那个|这么|这样|这一步|这块|的话|呢[？?]?$)/u;

// Speech acts have different evidence requirements. The final request matters
// more than the vocabulary in the interviewer's introduction to that request.
function invitation(q) {
  if(/不太好|不足|需要.{0,6}(?:加强|改进)|风险点|业务难点|哪里做得不好/u.test(q)&&!/问我|问咱们|反问|向我们提问/u.test(q))return false;
  const tail=q.split(/[，,。；;！!\n]/u).filter(Boolean).at(-1)?.trim()||'';
  if(/(?:我|我们).{0,14}(?:没有|没|问完).{0,8}问题.{0,12}你.{0,6}还(?:有|要)/u.test(q))return true;
  if(/^(?:那|就|好|您|你|看|还|咱|这|个|边|块|您这|嗯|请问|最后|还有|我们|有没有){0,10}有(?:什么|其他|其它|别的|补充)(?:的)?(?:问题|疑问)[吗呢啊呀么？?。]*$/u.test(tail)&&!/排障|客户|解决|系统|处理|接口/u.test(q.slice(-27)))return true;
  if(/还(?:有|想问)(?:什么|其他|其它|别的|别|想问的)(?:的)?(?:问题|疑问)(?:吗|嘛|呢|没|啊|呀|了|吧|[？?。])+$/u.test(tail)&&!/客户|故障|系统|接口|排障|用户|难点|解决|遗留|风险|上线|需求|出现|遇到|报错/u.test(q.slice(-32)))return true;
  if(/客户|顾客|用户|学生|病人|排障|故障|报错|排查|解决|难点|简历|需求方|障碍|遇到|出现|遗留|发生|风险|隐患/u.test(tail)) return false;
  if(/(?:想|需要|要|可以|打算|来|再|反过来).{0,8}(?:问我|问咱们|反问|向我.{0,3}提问)|(?:想|需要|要).{0,8}(?:问|咨询|了解)(?:一下)?的(?:问题)?[啊呀吗嘛呢么没吧？?。]*$|(?:疑问|问题).{0,5}(?:想|需要|要)(?:问|了解|咨询)/u.test(tail)) return true;
  if(/^(?:好|那|么|您|你|看|这边|还|有没有|是否|其他|其它|什么|些|有|想|要|需要|再|的|别的|别|最后|补充|一点|对我们(?:公司|团队|这边|的岗位)?)*(?:问题|疑问|想问的|想了解的)(?:吗|嘛|呢|没|没有|啊|呀|了|吧|[？?。])*$/u.test(tail)) {
    return /有|问的|了解的/u.test(tail) && !/(?:客户|用户|顾客|简历|排障|故障|解决|难点|遇到|系统|接口|调试)[^？?。；;]{0,24}[，,](?!你|您)/u.test(q);
  }
  return false;
}

function employmentTerms(q) {
  if(/工资单|工资表|薪资表|薪资系统|薪酬系统|核薪系统|到岗率|考勤|入职流程|员工入职|入职后/u.test(q)) return false;
  const timing=/(?:什么时间|什么时候|时间|多久|多长时间|多快|几[天号月周]|何时|最快|最早|尽快|下周|下月|随时|立刻|马上|提前).{0,12}(?:到岗|到职|入职|报到)|(?:到岗|到职|入职|报到).{0,10}(?:时间|日期|多久|几天|多长|多快|周期|什么时候)|离职手续|交接期|在职还是离职/u;
  const pay=/^(?:那|你|您|的|这边)*期望(?:是|有)?多少|薪[资酬水]|工资|年包|月薪|年薪|底薪|待遇|期望[待遇薪资]*范围/u;
  return timing.test(q)||pay.test(q)&&!/设计|开发|业务|统计|预测|分析|查[询数]|报表|计算|生成|客户|员工|数据/u.test(q);
}

function ability(q) {
  if(exclude.test(q)||/怎么(?:写|实现|开发|设计|编写)|如何(?:写|实现|开发|设计|编写)|公司要求|岗位要求/u.test(q)) return false;
  const craft=/文档|写作|编码|写.{0,4}代码|代码.{0,4}能力|编程|程序设计|开发能力|技术水平|python|java/iu;
  const self=/自评|掌握|熟悉|擅长|熟练|水平|能力|打几分|能不能|会不会|会写|能写|会用|经常|平时|怎么样|如何|程度|强项|弱项|短板/u;
  const move=/专业.{0,60}(?:跨度|跨越)|转[岗行型]|跨[专业行]|转做|换行业|改做|换方向|(?:经验|经历|背景|工作).{0,16}(?:迁移|帮助|应用到|用到|复用|带到|联系|关联)|(?:为什么|怎么|为啥).{0,15}(?:转到|转向|换到|改行|转来|想做)/u;
  const candidate=/你|您|自己|过往|以前|之前|个人|当时|过去|平时|原来|原先|自评|职业/u;
  return candidate.test(q)&&(move.test(q)&&!/数据迁移|模型迁移|系统迁移|数字化转型/u.test(q)||
    craft.test(q)&&self.test(q)&&!/原理|排障|解析|检索|向量化|切分|文档问答|数据处理/u.test(q));
}

function angleOf(q) {
  if (/自我介绍|介绍.{0,4}自己/u.test(q)) return 'intro';
  if (ability(q)) return 'ability';
  if (/(?:优化|改善|加速|提速|提升|减少|降低).{0,6}(?:多少|几倍|多快|多久|几秒|多长时间)/u.test(q)) return 'metric';
  if (/优化|改善|加速|提速|加快|慢了|快一点|快一些|(?:怎么|如何|能否|办法).{0,8}(?:提高|提升|降低|减少|压缩|缩短|更快|变快|快点|快些)/u.test(q)) return 'optimization';
  if (/参数量|多少个?参数|几(?:十)?[亿百]|多少\s*[bB]|几\s*[bB]|(?:哪款|哪个|哪种|什么|哪一款|哪些|哪家的?|多大的?).{0,4}模型|模型.{0,8}(?:参数规模|名字|名称|型号|多大|叫什么|哪[个款种家]|版本)/u.test(q)&&!principle.test(q)) return 'model';
  if (/体量|规模|数据有多大|几(?:千|万|条|份|篇|页|次)|多少[本份篇页台个万]|多长时间|多少时间|花多久|多久|几秒|多少秒|多少毫秒|速度|单次时间|响应时长|时长|多快|并发数|人次|日活/u.test(q)&&!/团队.{0,8}(?:规模|人)|节点|参数量/u.test(q)) return 'metric';
  if (/口径|分母|分子|基线|提升了|降低了|[％%]|百分之|指标|准确率|命中率|召回率|正确率|成功率|时延|延迟|耗时|响应时间|并发量|吞吐|样本量|数据量|多少[条次天]|[pq]\d\d|qps/iu.test(q)) return 'metric';
  if (/验证|评估|评测|测试|保证|判断|效果|好坏|验收|质量|正确|出错|稳定/u.test(q)) return 'quality';
  if (/谁负责|谁来做|谁承担|由谁/u.test(q)) return 'duty';
  if (/输入|入参|数据.{0,4}(?:来源|哪|怎么来)|喂给|喂(?:的|了)?(?:什么|啥)|传入|传给|传进|送进|数据源|从哪.{0,4}来/u.test(q)) return 'input';
  if (/输出|出参|返回|产物|生成(?:什么|啥)|产出|交付|出来(?:的|了)?(?:是什么|什么|啥)|吐出|给出什么/u.test(q)) return 'output';
  if (/节点|环节|步骤|链路|工序/u.test(q)&&!/谁|你负责|你承担/u.test(q)) return 'mechanism';
  if (duties.test(q)) return 'duty';
  if (/选型|技术栈|框架|中间件|组件|用了哪些|哪些技术|什么技术|数据库|工具链/u.test(q)) return 'stack';
  if (/模型|参数量|多大|多少[bB]|底座|型号|版本|\bLLM\b/iu.test(q)&&!principle.test(q)) return 'model';
  if (/介绍|概括|背景|场景|做什么的|解决.{0,4}问题|主要功能|用途|业务流程/u.test(q)) return 'intro';
  if (/岗位|职位|应聘|招聘/u.test(q)) return 'role';
  if (principle.test(q)||/为什么|为啥|如何|怎么|怎样|流程|步骤|方案|逻辑|实现|设计|架构|过程/u.test(q)) return 'mechanism';
  return 'unknown';
}

// Delay a boundary until the preceding text asks something. This keeps an
// oral setup, enumeration, or condition attached to its first actual request.
function units(question) {
  const text=question.trim().replace(/(?:嗯+|呃+|唔+)[，,\s]*/gu,'')
    .replace(/(?:^|[，,。；;])(?:我(?:再)?想问一下|然后呢|就是说|就是这个|那个)[，,]/gu,'，')
    .replace(/(?:不是问|别讲|不说)[^？?。；;]{1,50}?(?:而是问|我是问|改问|只问)/gu,'')
    .replace(/(输入|入参)(?:和|跟|以及|与|、)(输出|出参)(?:分别|各自|都)?((?:是|有|都包括)?(?:什么|哪些))/gu,'$1$3，$2$3')
    .replace(/(?=然后|其次|接下来|顺便|还有就是|假如|假设|如果|再问|另外|以及|并且|再一个|还有一个|第二个问题|第三个问题|再有就是|我再问|接着问)/gu,'，')
    .replace(/(什么|模型|方案|技术|框架|多少|[吗呢呀啊])(?=为什么|为啥|如何|怎么)/gu,'$1，')
    .replace(/([，,。；;？?！!\n])(?:[，,\s])*/gu,'$1');
  const out=[];
  for (const fragment of text.split(/(?<=[，,。；;？?！!\n])/u)) {
    const piece=fragment.replace(/^[，,\s]+|[，,\s]+$/gu,'');
    if(!piece) continue;
    const prev=out.at(-1);
    const complete=prev && ask.test(prev)&&!/(?:怎么|为什么|如何|为啥|哪个|假如|假设|如果)$/u.test(prev)
      &&!/(?:我(?:们)?(?:这边|刚才|先|简单|大致|已经)?|刚才|给你|已经)介绍(?:一下|完|过|了|到|的)(?!你的|自己)/u.test(prev);
    if(!prev || (complete && (ask.test(piece)||hypothetical.test(piece)||/[？?]$/u.test(prev)))) out.push(piece);
    else out[out.length-1]+='，'+piece;
  }
  // An interviewer describing the job is providing context, not asking us to
  // describe that company. Preserve any actual preceding interview questions.
  if(out.length>1&&invitation(out.at(-1))&&!out.slice(0,-1).some(p=>/[？?]|为什么|怎么|如何|多少|哪些|什么|能否|讲讲|谈谈|介绍.{0,8}(?:你|自己|项目)/u.test(p))) return [text];
  return out;
}

function classify(text, prior, heard) {
  const invite=invitation(text);
  if(invite||employmentTerms(text)) return {
    text,kind:invite?'invitation':'terms',angle:'role',terms:[],confidence:0.94,followup:false
  };
  if(prior?.kind==='invitation'||prior?.kind==='terms') prior=undefined;
  const clear=exclude.test(text)||reset.test(text);
  const terms=termsIn(text);
  let angle=angleOf(text);
  const general=principle.test(text)||exclude.test(text);
  const future=hypothetical.test(text);
  const own=!exclude.test(text)&&(personal.test(text)||duties.test(text)||/(?:说的|提到的|做的|过的|负责的)项目/u.test(text));
  const employer=company.test(text)&&!/(?:你们|上一?家|之前的|原来[的]?)公司|你(?:之前|上个).{0,5}岗位/u.test(text);
  const isScenario=!employer && ((future && (domain.test(text)||!terms.length&&!engineering.test(text))) ||
    (domain.test(text)&&!own&&!general&&/设计|落地|怎么|如何|方案|规划/u.test(text)));
  const changed=terms.length>0 ? !terms.some(t=>prior?.terms.includes(t)) :
    !own && engineering.test(text) && !['model','input','output','metric','stack'].includes(angle) &&
      !/它|这个|那种|上述|刚才|这一步|这种/u.test(text);
  const short=text.length<=24&&angle!=='unknown'&&!terms.length;
  const followup=Boolean(!clear&&!isScenario&&!employer&&!changed &&
    (prior||heard.length) && (pointers.test(text)||short) &&
    !/自我介绍|介绍.{0,3}自己|第.{1,3}个项目/u.test(text)&&angle!=='ability');
  const labels=terms.length||!followup ? terms : heard.length ? heard : prior?.terms||[];
  const inherits=followup && !general && !future && prior;
  let kind='other', confidence=0.25;
  if(followup&&prior&&!terms.length&&!clear&&
    /^(?:然后|所以|那|它|具体|是|有|大概|叫|叫啥|多大|几个|多少|什么|名字|名|呢|啊|呀|[，,？?。\s])+$/u.test(text)
    &&['model','metric','stack','input','output'].includes(prior.angle)) angle=prior.angle;
  if(angle==='ability') {kind='personal';confidence=0.90;}
  else if(employer) {kind='company';confidence=0.94;}
  else if(isScenario) {kind='business';confidence=0.88;}
  else if(general&&!/当时|你们为什么|你为什么选/u.test(text)) {kind='technical';confidence=0.92;}
  else if(own&&!future) {kind='personal';confidence=0.91;}
  else if(prior?.kind==='personal'&&!clear&&!future&&angle==='metric'&&/多少|多大|多长|多久|几[秒次]|达到/u.test(text)&&!/怎么算|如何|怎么|一般|公式|定义/u.test(text)) {kind='personal';confidence=0.78;}
  else if(inherits&&inherits.kind!=='other') {kind=inherits.kind;confidence=0.75;}
  else if(labels.length||general||future||engineering.test(text)&&ask.test(text)) {
    kind='technical';confidence=labels.length?0.87:0.66;
  }
  return {text,kind,angle,terms:labels,confidence,followup};
}

function planInterview({question,previous=[],heardTopics=[]}) {
  let prior;
  for(const turn of previous.filter(t=>t?.role==='user'&&typeof t.content==='string').slice(-3)) {
    for(const unit of units(turn.content)) prior=classify(unit, prior, []);
    if(turn.personal&&prior?.kind==='other') prior={...prior,kind:'personal'};
  }
  const heard=termsIn(heardTopics.filter(t=>typeof t==='string').join(' '));
  const parts=[];
  for(const unit of units(String(question||''))) {
    prior=classify(unit, prior, parts.length?[]:heard);
    parts.push(prior);
  }
  return {parts};
}

module.exports={planInterview};
