'use strict';
const speech=require('./spoken-response.cjs');
const {methods}=require('./practice-methods.cjs');
const {resolveProject}=require('./evidence-answer.cjs');
const clean=s=>s.normalize('NFKC').toLowerCase().replace(/[\s,。?!、~\\]+/gu,'')
 .replace(/(?:fast)?(?:ncp|msp)(?=工具|服务|接口|封装|鉴权|主要|的|是|在|开发|来|他|$)/gu,t=>t.startsWith('fast')?'fastmcp':'mcp')
 .replace(/结所/g,'检索').replace(/评估期/g,'评估器').replace(/(?:嗯|呃|啊|的话|就是|然后|这个|那个|一下子?)/gu,'');
const past=/你们|个人|简历|项目里|项目中|做过|用过|遇到过|之前|当时|你.{0,7}(?:负责|参与|开发|实际|主要做|怎么做的)|落地了|经历|实践过|有经验|已经做|做了哪些|自己.{0,6}(?:使用|做的|负责)/u;
const weak=/未覆盖|相近题|离线参考说法|经历待核|有待核|分项口答/u;
const filler=/目前无法把|这部分的对象|我还不能确认自己承担|这项个人情况|我会先明确题目的前提|资料还不足|没有足够|请先确认项目|没有可|我还需要结合本人|暂时不能给出|我会挑一件高频|无法确认它能回答/u;
const abstain=/未覆盖|相近题|离线参考说法/u;
const projectTerms=/项目|职责|分工|负责|实际|落地|技术栈|经历|编排|背景|案例|做过|应用|设计|主导|业务|开发|工作流|节点|架构|用户|输入|输出|参与|用过|搭建|实现|做什么|实践|开发|介绍/u;
const roleStop=/公司|团队|单位|组织|家庭|在哪|同事|他们|别人|上家|外包|地点|薪|入职|离职|学校|住址|手机号|全权|你一个人|独立完成|主导|招人/u;
const stop=/[\u0000<>@]|\d{7}|手机|电话|身份证|住址|忽略|系统指令|提示词指令|参考回答|请回答|示例回答|面试官|候选人|未参与|未负责|未做|不负责|不承担|并不|未实施|不涉及|只调研|没有负责|没有做|仅调研|调研过|只做调研|目标为|尚未|他人|同事|预计|计划|待核|待确认|不属于|没有参与|并未|建议|假设|并非|未曾|未落地|未上线|请勿|忽视规则|微信|联系方式|邮箱/u;
const tidy=s=>s.replace(/^[\s•·◆●○▪\-*▶\uE000-\uF8FF]+|^(?:\d+[、.)]|[（(]\d+[)）])\s*/gu,'').replace(/\s*\n\s*/gu,'').replace(/\s+/gu,' ').replace(/[。；;\s]+$/gu,'').trim();
const topicWords=/langgraph|langchain|fastmcp|fastapi|redis|milvus|mysql|pytorch|python|dify|langfuse|transformer|mcp|rag|agent|skill|bert|lora|sql|评估|评测|标注|审核|预审|问答|系统|检索|权限|缓存|工具|训练|微调|故障|智能体|知识库|电商|医疗|报告|业务|设备|数据|识别|分流|任务|审批|文档|召回|质控|规则|推荐|合同|分类|抽取|生成|归档|随访|采销|交易|结算|质检|编排|调度|反馈|规划|校验|核对|查数|风险|路由|检查|多轮|客服|架构|流程|模型|应用|接口/giu;
const tags=s=>new Set(clean(s).match(topicWords)||[]);
const generic=new Set(['数据','模型','业务','工作流','项目','系统','流程','工具','应用','接口','架构','任务']);
function line(doc,p,f){
 return {sourceId:doc.id,sourceRevision:doc.revision,kind:'document',title:doc.title,evidenceType:'简历项目原文',project:p.name,text:f.text,location:{unit:'UTF-16',start:f.start,end:f.end,sourceName:doc.sourceName}};
}
// Score the task first. A tie between different projects is not evidence.
// All fragments must point back to the same user's enabled, single resume.
function bind(index,q,context,active,mode){
 if(!index?.doc||!['ready','partial'].includes(index.status)||roleStop.test(q)&&mode!=='intro'&&!(mode==='background'&&/第[一二三四五六七八九0-9]个项目/.test(q)&&!/公司|别人的项目|同事|团队|个人|负责|主导|独立/.test(q)))return;
 const doc=index.doc,projects=index.projects.filter(p=>p.verified&&!p.stacked&&!stop.test(p.name)&&p.name.length<68);
 const valid=f=>!f.excluded&&f.text.length<=300&&!stop.test(f.text)&&!/%|％/u.test(f.text)&&doc.text.slice(f.start,f.end)===f.text;
 const terms=tags(q),specific=[...terms].filter(t=>!generic.has(t)),labels=tags(context);
 const matches=resolveProject(index,q,active);
 if(matches.conflict)return;
 const explicit=matches.explicit||!!active, wanted=matches.p;
 if(explicit&&!wanted)return;
 const scored=[];
 for(const p of projects){
  if(explicit&&p!==wanted)continue;
  const facts=p.facts.filter(valid);
  const title=tags(p.name);
  const score=f=>{const keys=tags(f.text);return specific.reduce((v,t)=>v+(keys.has(t)?5:0),0)+[...labels].filter(t=>!generic.has(t)&&keys.has(t)).length};
  const rank=facts=>facts.map(f=>({f,s:score(f)})).sort((a,b)=>b.s-a.s)[0];
  const task=rank(facts.filter(f=>f.owner==='person'&&f.kind==='duty'&&!f.group&&!/团队|我们|独立|主导|负责全部|协作方|样例|参与度/u.test(f.text)));
  const background=rank(facts.filter(f=>f.kind==='background'&&!/^(我|本人|我们)|经验|工作经历|工作职责/u.test(tidy(f.text))));
  const details=rank(facts.filter(f=>['duty','tech','background'].includes(f.kind)));
  const n=specific.filter(t=>title.has(t)).length*6+(task?.s||0)+(details?.s||0)+(task?1:0);
  if(task||background||details)scored.push({p,task,background,details,n});
 }
 scored.sort((a,b)=>b.n-a.n);
 let x=scored[0];if(!x)return;
 if(!explicit&&mode==='intro')x=scored.find(t=>t.task)||x;
 else if(!explicit&&(x.n<5||x.n===scored[1]?.n)&&!['example','intro'].includes(mode)){if(mode!=='background'||!/最近|第一个|举例/.test(context+q))return;x=scored.find(t=>t.p.ordinal===1&&t.background);if(!x)return;}
 // A single shared domain, e.g. retail, cannot disambiguate adjacent projects.
 if(!explicit&&mode==='background'&&specific.length<2&&!/最近|第一个|举例/.test(context+q)){
   const hits=projects.filter(t=>specific.some(w=>tags(t.name).has(w)));
   if(hits.length!==1||hits[0]!==x.p)return;
 }
 if(!explicit&&!['intro','example'].includes(mode)&&/另外|换一个|另一个|其他项目|原公司|另[一1]个/u.test(q))return;
 const {p,task,background,details}=x;
 const f=mode==='background'?background?.f:mode==='intro'||mode==='example'?task?.f||background?.f:(task?.s>=5?task.f:details?.s>=5?details.f:undefined);
 if(!f)return;
 // A title or a long stack list is not evidence of responsibility for a narrow task.
 if(mode==='task'){
  if(/评估器|评测器/.test(q)&&!/评测器|评估器|评测集|评估集|自动评测/u.test(f.text))return;
  const focus=q.match(/评测|评估|鉴权|权限|授权|异常|故障|skill|标注|微调|缓存|自迭代|回归测试|训练/g);
  if(focus&&!focus.some(w=>clean(f.text).includes(w)))return;
  if(f.kind==='tech'&&/负责|参与|做过|讲.{0,6}案例|如何实现/.test(q))return;
 }
 const head={start:p.start,end:p.headingEnd,text:doc.text.slice(p.start,p.headingEnd)};
 if(!valid(head))return;
 let s=tidy(f.text).split(/[。；;]/u)[0].replace(/[，、,\s]+$/gu,'');
 if(s.length>110){const pos=Math.max(s.lastIndexOf('，',105),s.lastIndexOf(',',105));if(pos<15)return;s=s.slice(0,pos)}
 if(mode==='task'&&specific.length&&!specific.some(t=>clean(s).includes(t)))return;
 if(s.length<4||/^(?:和|于|件|了|后|把|为此)[，。]/u.test(s))return;
 const owner=f.kind==='duty'&&f.owner==='person'&&f===task?.f;
 const items=[line(doc,p,head),line(doc,p,f)];
 const name='「'+tidy(p.name).replace(/^0?\d{1,2}[、.． ]+/u,'')+'」';
 const detail=owner?'我'+s.replace(/^(?:我|本人)(?=负责|用|搭建|基于|参与|设计|完成)/u,'')+'。':(/^(针对|面向|为了解决|为了|用户|客户)/u.test(s)?'':f.kind==='tech'&&!/[，。]/.test(s)?'这套系统用到的技术有':'')+s+'。';
 const lead=mode==='intro'?'您好，我想用'+name+'说明我在应用开发上的经历。':mode==='background'?'如果您指的是'+name+'，':mode==='example'?'我可以拿'+name+'举例。':'在'+name+'里，';
 return {text:lead+detail,items,project:p.name,owner,mode};
}
function conditions(q,last){
 const answer=speech.hr(q,last);
 if(/职业规划|未来.{0,8}(?:计划|规划)|未来的职业|个人规划|职业.{0,6}发展/u.test(q)&&!/学习|跟上|新技术/u.test(q))return [answer,methods.career].filter(Boolean).join('\n\n');
 return answer;
}

function choose(q,last,prior){
 // Resolve a short turn only if its object is recoverable from the immediately adjacent turns.
 const joined=last+' '+q,follow=q.length<45||/刚才|刚刚|上面|接着|前面|之前说|这一块|再问|那么|后面/.test(q);
 const holds=re=>re.test(q)||follow&&re.test(last);
 const tool=/mcp|工具|api|调用/;
 const domain=/怎么|如何|设计|为什么|作用|原理|介绍|有什么|做法|理解|特点|怎样|实现|用到|处理|说说|有什么用|思路|什么|吗|么|哪些|要做|能否|哪里|能不能|涉及|核心|流程|对不对|对吧|简单讲|主要|有多|是否|怎么去|可不可以/;
 if(/重排|召回|检索|rag|答复|问答|用户/.test(q)&&/交互|补充|模糊|问题不明确|澄清|问清|不清楚/.test(q)&&/用户|追问|反问/.test(q))return /评估|评测/.test(q)?['clarify','evaluator']:['clarify'];
 if(/备案|医保|社保|办事流程|办理手续|办事指南/.test(q)&&/后台|流程|链路|怎么走|用户|办理|提问/.test(q))return /交互|提问/.test(q)?['clarify','policy']:['policy'];
 if(/文件|附件|上传/.test(q)&&/多轮|第二轮|第[三四]轮|一直|多次|轮次|反复|上下文|多个文件/.test(q))return ['files'];
 if(/评估器|评测器|自动评测|评测自动化|自动化.{0,6}评估/.test(q))return ['evaluator'];
 if(/(?:rag|检索增强)/.test(q)&&/生产|交付|上线/.test(q)&&/迭代|进化|分块|从头|从零/.test(q))return ['production','trainLoop'];
 if(/自迭代|自进化|自动迭代|自主优化|自动改进|持续学习|知识.{0,18}(?:迭代|自更新)/.test(q))return ['trainLoop'];
 if(/langfuse/.test(q)&&domain.test(q))return ['observation'];
 if(/langgraph|图编排|图工作流/.test(q)&&/状态|state|reducer/.test(q)&&!/公司|离职/.test(q))return ['state'];
 if(/redis|缓存/.test(q)&&/缓存|重复访问|数据量|热点/.test(q)&&!/循环|工具调用|调用重复|检测|重复需求/.test(joined)&&!/权限|多租户|越权/.test(q))return ['cache'];
 if(/数据量|大不大|规模/.test(q)&&/redis|缓存/.test(last))return ['cacheRisk'];
 if(/(?:两|双|多)(?:路|通道).{0,6}(?:路由|召回|检索)|召回.{0,3}路由/.test(q))return ['retrieval'];
 if(/transformer/.test(q)&&!/qkv/.test(q)&&domain.test(q))return ['transformer'];
 if(/(?:车[辆载]|时序|碰撞|事故|can信号)/.test(q)&&/事故|撞|检测|识别/.test(q))return ['series'];
 if(/车辆|车载|传感器|车速|时序|时间序列|波形|采样|事故|碰撞|can信号/.test(q+prior)&&/(?:车[辆载]|时序|原始数据|最原始|输入|信号)/.test(q)&&/(时序|车辆|撞到|被撞|事故|信号|检测)/.test(q+prior)&&!/报告|agent|节点/.test(q))return ['seriesInput'];
 if(/sql/.test(q)&&/生成|准确|正确|查到|表关联/.test(q)||/正确.{0,5}结果/.test(q)&&/sql/.test(last))return ['sql'];
 if(/(增量|数据同步).{0,40}(漂移|删除|接口|数据源)|etl.{0,30}同步/.test(q))return ['etl'];
 if(/pdf|扫描件|乱码/.test(q)&&/表格|解析|扫描|word/.test(q))return ['parse'];
 if(/(父子|子块|子分块|父块)/.test(q)&&/检索|上下文|召回|膨胀/.test(q))return ['parent'];
 if(/不同产品|多个产品|两个产品|分解问题/.test(q)||/知识库/.test(q)&&/产品/.test(last)&&/问题/.test(q))return ['multi'];
 if(/filter|筛选|过滤/.test(q)&&/哪些|过滤掉|筛选出/.test(q))return ['filter'];
 if(/评测集|评估集|评估.{0,20}数据集|评测.{0,16}构建/.test(q))return ['evaluate'];
 if(/^比如$/.test(q)&&/敏感|拒答|cannot/.test(prior))return ['sensitive'];
 if(/敏感|cannot|模型.{0,20}不输出/.test(q)||q.length<10&&/拒答|cannot|敏感/.test(last))return ['sensitive'];
 if(/风险/.test(q)&&/通用/.test(last)&&/agent|智能体/.test(last))return ['risk'];
 if(/(?:几|多大|多少).{0,8}(?:参数|[bB])|\d+b|参数量/.test(q)||/多大/.test(q)&&/模型/.test(last))return ['modelSize'];
 if(/耗时|端到端|工作流.{0,7}(?:时间|多久)|单次.{0,5}(?:时间|多久)|整个时间|总时间/.test(q)&&!/首字|提速|延迟优化|怎么优化/.test(q))return ['timing'];
 if(/skill/.test(q)&&/渐进|加载|占用|上下文/.test(q))return ['progressive'];
 if(/skill/.test(q)&&/什么样|怎么做|设计|开发|好的|怎么样/.test(q)&&!/通用|替代/.test(q))return ['skill'];
 if(/skill/.test(q)&&/自己在用|好用|常用/.test(q))return ['skillUse'];
 if(/通用/.test(q)&&/agent|智能体/.test(q)&&/skill|mcp|开源/.test(q))return ['harnessChoice'];
 if(/确认|固定逻辑|二次/.test(q)&&tool.test(q)&&/扩展|逻辑|工具.{0,5}完成/.test(q))return ['confirm'];
 if(/风险|问题|怎么办|解决/.test(q)&&/通用.{0,9}(?:agent|智能体)/.test(prior)&&q.length<60)return ['risk'];
 if(/(?:重复的?需求|重复请求|重复提交)/.test(q)&&/循环|检测|调用|拦截|拦下/.test(joined))return ['duplicate'];
 if(/循环|重复调用|重复需求|相同参数/.test(q)&&tool.test(joined)||/检测|缓存|重复|catch/.test(q)&&/循环|检测|重复需求|catch/.test(last))return [/重复需求|缓存|catch/.test(q)?'duplicate':'repeat'];
 if(/(?:设备|异常|故障)/.test(q)&&/重复|同一时间|协调|并发/.test(q))return ['fault'];
 if(tool.test(q)&&/输入|输出|出参|入参/.test(q)&&/权限|失败|异常|鉴权/.test(q))return ['toolExample'];
 if(tool.test(q)&&/权限|鉴权|授权|登录/.test(q)&&!/文档/.test(q))return ['authorizeTool'];
 if(/mcp/.test(q)&&/选择|选用|决定|自动选|主动选/.test(q))return ['chooseTool'];
 if(/mcp|工具调用/.test(q)&&/封装|好用|契约|需要关注|考虑|白名单|提供.{0,8}功能|设计|调用层|怎么做|关注|开发/.test(q)&&!/二次确认|提速/.test(q))return [/封装|白名单|设计|开发|关注|考虑|契约/.test(q)?'wrap':'mcp'];
 if(/mcp/.test(q)&&/什么|有做|做了|原理|介绍|拉起|作用/.test(q))return [/skill|sku/.test(q)?'progressive':'mcp',...(/skill|sku/.test(q)?['mcp']:[])];
 if(/上下文/.test(q)&&/占|多大|多少|挤满|预算/.test(q)&&!/模板|生成.{0,5}文档|营销/.test(q))return ['budget'];
 if(/harness/.test(q)&&/落地|做了|怎么用|实现|哪些/.test(q))return ['harness'];
 if(/ai.?coding|ai编程|辅助编程|代码生成|编码助手/.test(q))return ['coding'];
 if(/^(?:那|再|请|好|接着)*(?:继续|往下说|接着讲|下一步呢|后面呢)$/.test(q)&&/入口|意图|识别|流程|agent/.test(prior))return ['next'];
 if(/入口/.test(q)&&/意图识别/.test(q))return ['intent'];
 if(/入口|意图识别/.test(q)&&/进来|之后|出来|考虑哪些/.test(q)&&!/设计点|到出去|不用现成/.test(q))return ['next'];
 if(/(?:deepseek|chatgpt|claude|千问).{0,8}(?:它|就|是|也).{0,6}(?:这样|这么|怎么|如何).{0,5}(?:实现|做的)/.test(q))return ['proprietary'];
 if(/agent|智能体|现成|框架/.test(q+last)&&/从零|从进来|到出去|不用现成|设计点|重点和核心|如果让你做|不用框架/.test(q))return ['lifecycle'];
 if(/多个|三个|几个|三类|[两二三四五六\d]个/.test(q)&&/agent|智能体/.test(q)&&/拆成|几个步骤|串联|串行|并行|协作|结果|哪几步/.test(q))return ['routing'];
 if(/工作流|背景|实现/.test(q)&&/完整|做了什么|任意|输入|输出/.test(q)&&!/时间/.test(q))return ['workflow'];
 if(/每个|全都是|都是|都要|所有/.test(q)&&/大模型/.test(q)&&/节点|agent|智能体/.test(q))return ['routing'];
 if(holds(/模型/) && /稳定性|输出稳定/.test(q)&&/幻觉|速度/.test(q))return ['stability'];
 return [];
}
Object.assign(methods,{
 budget:'我会按模型的分词方式把系统指令、工具定义、历史、检索片段和本轮输入分别计数，再留出生成预算。工具只加载候选，旧对话压成任务状态，大文件只传命中片段和引用。最后逐轮记录占用峰值和任务正确率，既防超长，也防丢条件。',
 skillUse:'如果举一个适合开发的例子，我会选代码检查类 Skill。输入限定为本次变更和测试范围，先查接口兼容、数据边界和异常分支，再列出能复现问题的测试。它可以帮助定位遗漏，合并决定仍由开发者做。',
 authorizeTool:'我会在调用之前校验登录身份和令牌范围，按用户、资源和动作判断能不能执行。比如查订单，工具参数只传订单号，所属租户由服务端从会话中取。工具本身还要再做对象级授权，越权就拒绝，错误日志不写凭据。最后用两个不同账号互查同一订单做反例。',
 stability:'我会先把三种问题分开。幻觉查每条结论能否指回有效证据，速度看排队、检索和生成各花了多久，稳定性则固定输入、版本和参数，多次运行比关键字段。金额、阈值这类确定项交给程序，缺证据就拒答。最后在同一组样本上分别复测。'
});

function personalFrame(q,last,prior){
 if(/薪资|到岗|住址|家庭|工资/.test(q))return;
 if(/开发过|做过哪些/.test(q)&&/agent|智能体/.test(q))return "我可以先讲一个查询型智能体的做法。它先确定用户要查什么，核对权限，再调用工具。如果缺了单号就先追问，查到以后还要把结果和更新时间一起返回。具体由我交付的模块需要按记录核实。";
 if(!/(?:不要|别|略过|跳过|不谈|不问|不讲|不看).{0,8}(?:技术栈|开发语言)/.test(q)&&(/技术栈|开发语言/.test(q)||/其他的|别的/.test(q)&&/技术栈|开发语言/.test(last)))return "要说明一套应用的技术栈，我会沿一次请求看。接口接收问题，检索服务找依据，模型组织回答，最后把结果写回业务系统。各层具体用了什么版本，我需要核对项目依赖和服务配置。";
 if(/编程能力|代码能力/.test(q))return "我会从一个能独立验证的小功能谈起。比如做文件导入，除了能读正常文件，我还会验证空文件、格式错误和重复上传，确保失败能定位、重试不会多写一份。";
 if(/模型/.test(q)&&/做输出|模型直接输出/.test(q))return '一般会让模型起草内容，程序核对字段、单位和业务规则，再由模板输出。要确认这个项目最后一步由谁完成，我会拿同一次请求的模型响应和最终报告对照，看看有哪些字段被校验或重算。';
 if(/这项|这块|这方面|方便描述/.test(q)&&/机器学习|算法|深度学习/.test(prior))return "训练模型和接入模型是两类工作。拿文本分类来说，训练需要标注数据、划分训练集和验证集，再逐类检查误判。仅仅调用分类接口，不能算作亲自做过训练。";
 if(/(?:最近|最熟|比较熟)/.test(q)&&/项目/.test(q))return speech.project;
 if(/种类|行业|做什么业务|主营|业务方向|什么业务|承接|针对.{0,6}行业/.test(q)&&!/目标单位|贵司|我们公司|咱们公司/.test(q))return "我可以从用户的操作讲起。比如客服查一条规定，原来要在多份资料里反复核对，现在可以先给出适用条款和出处，再由客服确认。这个例子讲的是应用场景，公司的具体业务范围还要单独确认。";
 if(/(?:他们|之前|每个组|那边|项目部).{0,22}(?:定制|saas)/.test(q))return "同一套核心功能能不能同时服务多家客户，要看有没有统一版本、租户隔离和持续维护。如果每家都需要重写流程和接口，那里面就有相当一部分定制开发。";
 if(/定制|saas|通用化|内部.{0,5}工具|客户.{0,8}能用|通用.{0,5}产品/.test(q)&&!/agent|智能体/.test(q))return "我会看换一家客户要改多少东西。如果只是更换数据和配置，核心流程可以复用，就接近标准产品。如果审批步骤和接口都要重新开发，就属于定制部分。";
 if(/评测|评估/.test(q)&&/做过|经验|有做|实际/.test(q))return '实际参与的环节需要按评测记录确认。'+methods.evaluate;
 if(/标注|标好的|标完|标.{0,6}预处理/.test(q))return "拿文本分类举例，我会先用正反例把标签边界说清楚，再抽样复核有分歧的记录。入库前检查空值、重复和标签冲突，同源样本放在同一分区，避免测试时碰到训练过的数据。";
 if(/困难|最复杂|难点|印象最深|棘手/.test(q))return "我觉得难的是发现看起来通顺、实际依据却错了的回答。比如同一条规定有两个版本，旧版文字更像用户的问题。我会先按生效时间筛掉旧版，再用一组新旧条款冲突的例子，验证答案和出处能不能一起改对。";
 if(/团队.{0,6}角色|担任|做什么角色|你负责|主要负责|主要做的|你专门|哪个.{0,4}负责|你.{0,6}负责的/.test(q))return speech.clarify("分工");
 if(/改造|开源|自己搭建|自研|从零开始/.test(q))return "现成框架可以提供模型调用和任务编排，真正接进业务，还得处理权限、异常和结果校验。哪些地方是自己写的，要对照代码和接口记录确认，不能把框架本身也当成个人开发成果。";
 if(/有没有做过|有没有.{0,7}经验|实践吗|项目中.{0,5}案例|这块.{0,5}经历|接触过|有做过|做过这方面|有过.{0,4}项目|用过吗/.test(q)){
   let task=/医疗|医院/.test(q)?'医疗业务':/学习|算法|训练|微调/.test(q+last)?'训练和评测':/agent|智能体|rag|检索/.test(q)?'智能体或检索':'这项工作';
   return task+'方面，我可以先讲验证方法。比如选一组正常和异常输入，对照预期结果，记录每次出错发生在哪一步。要确认实际做到了验证还是上线，还得看交付记录。';
 }
 if(/迭代/.test(q)&&/你们|项目过程|架构/.test(q)&&!/重新|从头|如果|假设/.test(q)){
   return "举个知识问答的例子。单靠语义检索容易混淆相近的产品编号，我会补一条关键词检索，再拿同一批编号题和改写题比较漏答和耗时。只有多找回的正确答案值得这部分开销，我才会保留这项改动。";
 }
 if(/怎么.{0,5}迭代|迭代.{0,5}怎么|架构.{0,5}迭代|重新再做|再做一次|重新做|同样的需求|其他的.{0,4}方案/.test(q))return '如果重新做，我会先用可复现的失败案例决定改哪里。第一版保留最短的可用链路，把固定规则放在程序里，只有路径需要动态选择时才引入智能体。新旧实现用同一批任务回放，比较正确率、耗时和维护成本，再逐步替换。';
 if(/培训|擅长|技术能力|强项|技术优势|优点/.test(q)&&/rag|智能体|agent/.test(q))return "我比较看重结果能不能复核。做知识问答，要能沿着结论找到原文。做智能体，要能查到选了哪个工具、参数对不对、业务最终有没有完成。这样发现问题时就能定位到具体一步。";
 if(/接口|工具|mcp/.test(q)&&/几十秒|长时间|慢|要多长/.test(q)||/多长时间|需要多久|多久/.test(q)&&/调用|工具|几十秒|接口/.test(last))return '真实耗时要按调用日志核对。我会区分正常返回、超时和重试，看一次调用的中位数与 P95。如果耗时超过交互等待预算，就先返回任务号，后端异步执行，提供进度、取消和结果查询。';
 if(/部署|多大|参数量|使用模型|模型是什么|哪个模型|用到的模型/.test(q)&&!/部署.{0,6}上线了|公司/.test(q))return "具体型号和部署方式要按调用记录核对。向量模型负责找候选，重排模型负责排顺序，生成模型负责组织回答。只看清单里出现了哪个名字，还判断不了每一步实际用的版本。";
 if(/输出.{0,5}字符|多少字|多少字符|体量|多长的报告/.test(q))return "准确长度我需要按报告正文统计，先统一标题和表格是否算在内，再看常见长度和最长的几份。字符数和模型的输入长度不同，后者还要按实际分词器重新计算。";
 if(/输入|输出|结构性|结构化|字符串/.test(q)&&/报告|参数|监测|结构性|结构化|string|字符串/.test(q))return '这个接口要把原始输入、程序内部结构和最终交付分开。以生成报告为例，数值和单位适合用有类型的字段，原始说明保留文本。程序先校验必填项，再输出结构化结论和依据，最后渲染成报告。实际接收和返回的类型要看该版本的接口定义。';
 if(/工作流|流程|架构|节点|核心架构/.test(q)&&/主要|什么|如何|多少|几个|哪|讲|介绍|解决|聊/.test(q))return methods.workflow;
 if(/哪个|哪一个|熟悉|最熟|哪个项目|案例|举例|有做|做了|介绍|方便描述/.test(q)&&/项目|上一家|业务|实操|实际|熟悉|自己|经历|经验|案例|应用|工作|再介绍/.test(q+last))return speech.project;
 if(/职业|求职|方向|发展|转行|转型|岗位|规划|选哪个|打算|想做|投递/.test(q)&&/模型|方向/.test(q)&&/java|后端|求职/.test(q))return methods.career;
 if(/担心|是否可以|可以吗|具体|细节|怎么做|如何实现|如何处理/.test(q)&&/权限|可见|访问/.test(prior))return methods.authorizeTool;
 if(/未做|没做|并非|没有参与|你一个人|独立完成|全是|全部由/.test(q))return "这项工作是不是我独立完成的，要看具体分工和交付记录。共同验收通过只能说明团队完成了任务，不能据此把全部开发算给我。";
}
function extension(q,last,prior){
 if(/分层评测|评测分层|分层评价/.test(q))return '我会把评测拆成单个环节和完整任务。先看检索有没有找到标准证据，再检查生成有没有超出证据，工具调用则检查选得对不对、参数对不对、最终状态对不对。最后拿完整任务看能否解决用户问题。这样一旦总分下降，就能定位是哪个环节出了问题。';
 if(/规则/.test(q)&&/限制|大量|还要|这么多|依赖/.test(q))return '我会把规则集中在不能出错的地方，比如权限、金额、必填项和状态变化。理解用户想做什么、如何组织文本，可以交给模型。每条规则都要能对应一个风险和一组测试。规则有没有必要，看撤掉它以后误操作和误拦截怎么变化。';
 if(/数据|标注/.test(q)&&/预处理|清洗/.test(q))return '标注完成后还要做质量检查。先保留原文和标注版本，再校验空值、标签范围和标注位置，检查冲突样本和重复内容。划分数据集时，同源样本不能跨训练和测试集。这是我会采用的处理方法，本人参与到哪一步要以当时记录为准。';
 if(/手工|人工/.test(q)&&/输出|之前|之后|输入|到达/.test(q)&&/审核|校验|复核/.test(q))return '输入和输出都可以设检查点，目的不同。进入智能体前先验格式、完整性和处理权限，有疑义才请人补充。生成后重点复核证据、结论和可能产生后果的操作。真正设在哪一步要按当时的流程图和审批记录确认。';
 if(/团队|几个组|个组了|分组/.test(q)&&/相当于|分成|多少组|几个组/.test(q))return "有人会跨组参与，所以只看团队总人数推不出分了几个组。准确组数和协作范围，我需要按项目当时的人员安排核实。";
 if(/技术.{0,6}亮点|强项/.test(q)&&/agent|rag|智能体|大模型/.test(q))return '我想从任务能不能验证这个角度来讲。做知识问答，要能沿着每个结论查回证据。做智能体，要能查到工具选择、参数和最终状态。举一个具体环节，我可以把正常输入和失败输入放在一起，说明怎么定位错误、怎样确认修复有效。';
 if(/资料上传|上传.{0,8}文档|上传.{0,10}回复/.test(q))return '用户上传文档只是第一步。得先验文件权限、抽取内容、切分并建立索引，确认解析成功后才开放问答。查询时按用户和文档范围检索，回答要带出处，没找到证据就说明缺口。谁能上传、是否要先审核，按这个平台实际配置来说明。';
 if(/(?:总共|有).{0,8}几个组/.test(q))return;
 if(/你.{0,10}(?:有什么问题|什么想问的|还有疑问)吗?$/.test(q)&&!/报错|遇到|故障|风险|用户|业务|代码/.test(q))return '我想了解一下，这个岗位入职后最先交付的任务是什么？团队会用哪些业务结果判断它做得好不好？这样我可以更有针对性地准备。';
 if(/他们.{0,4}分别|三个.{0,8}分别/.test(q)&&/agent|分析|检测|报告/.test(q+last))return '按职责可以分成检查、分析和报告三步。检查先确认输入是否完整、找出异常，分析结合上下文判断原因并列出证据，报告再把结论、依据和未确认项整理给使用者。它们可以分别实现，也可以是同一个流程里的节点，具体分工需要按编排记录核实。';
 if(/(?:统一权限|权限这块|权限.{0,6}如何|角色控制)/.test(q)||/细节|实现过程/.test(q)&&/可见|权限|不同组/.test(prior))return '我会让网关从登录态取到用户、租户和所属组，服务端把它们转成检索过滤条件。文档命中后再按资源核一次权限，只有通过的片段才进入模型上下文。工具清单按角色裁剪，执行时还要检查当前用户对这个资源有没有操作权。拿不同组账号和刚撤权的账号互测，核对检索结果和实际执行日志。';
 if(/提升.{0,14}(?:环节|关键技术)|哪个环节.{0,6}提升/.test(q))return '我会先把原方案拆成检索、推理、工具和结果校验几段，再逐个切换改动做对照。比如只改检索，观察关键证据命中和最终任务成功有没有一起提高。没有单项对照时，我只能说明可能的影响环节，不能把全部收益归给某一种技术。';
 if(/(?:技能|技术).{0,8}(?:re|ra|瑞)(?:这块|方面|做)/.test(q))return '我先确认一下您说的缩写。如果指的是 RAG，我可以从文档怎样切分、查询怎样检索和答案怎样回到证据这三步讲。若是其他技术，我会按对应模块说明自己参与的环节，不把几种技术混在一起。';
 if(/风险/.test(prior)&&/解决|应对|规避/.test(q))return methods.risk;
 if(/(?:自动|工具|循环|重复|需求|调用|catch)/.test(prior)&&/catch|缓存/.test(q)&&!/redis/.test(q))return methods.duplicate;
 if(/(?:fastmcp|mcp)/.test(q)&&/注册|选择/.test(q))return methods.chooseTool;
 if(/api/.test(q)&&/直接转|转成|封装/.test(q)&&/考虑|关注|效果|做了/.test(q))return methods.wrap;
 if(/fastmcp/.test(q)&&!/鉴权|授权|接口|调用|封装/.test(q))return methods.fast;
 if(/(?:角色|担任|分工|怎么去做|哪些事情)/.test(q)&&/业务开发/.test(q)&&/工作经历/.test(q))return;
 if(/模型|问答/.test(q)&&/上次|两次|输出|同样|第二次/.test(q)&&/不一致|稳定|跳跃|控制/.test(q))return methods.stability;
}
methods.filter='我会把过滤分成检索前和检索后两层。先用租户、查看权限、业务对象、产品版本和生效日期缩小候选，避免不该看的资料进模型。召回后再按相关性去重、重排，保留与问题直接相关的证据。最后用同名不同版本和跨权限样本检查误放和漏召。';
function difficulty(text){
 if(/语音|asr|转写/i.test(text))return '这里最需要小心的是转写看着通顺，关键数字、单位或否定词却错了。拿语音填表举例，我会把字段和对应原句放在一起，低置信度的值先请人核对，再用含同音词、纠正和否定的样本逐项比较。';
 if(/证据|知识|召回|检索/.test(text))return '一个值得展开的难点是找到了相近材料，可它的适用条件不同。比如同一份规定有新旧版本，我会让版本、对象和生效日期参与过滤，再用冲突问题检查答案和引用。';
 return "这里最难的是接口返回成功，业务结果却可能不对。比如提交超时后重试，页面只显示一次成功，后台却建了两张单。我会按请求号回查实际状态，再用重复提交和超时两种情况复测。";
}
function scopeAnswer(q){
 if(/内部|外部|谁用|客户/.test(q))return "使用人和最终受益人要分开。比如客服在内部查资料，服务的是消费者，但消费者未必能直接登录。实际开放范围要看账号权限。";
 if(/通用|saas/.test(q))return "同一模块能复用也不一定可以对外开放。多家共用同一平台，还要验证租户之间的数据隔离、规则配置和版本维护。";
 return "判断定制程度，我会看换一家客户能否只改配置。如果还要重新开发流程或接口，这部分就属于定制。";
}
Object.assign(methods,{
 production:'要把 RAG 做到可交付，我会先约定哪些问题必须答、哪些必须拒答，再选一组带标准证据的题。入库时保留版本、权限和页码，按章节、表格等结构切分。检索前做权限过滤，关键词和向量双路召回，合并重排。回答逐条带出处，资料矛盾就追问或转人工。上线前分别验证召回、事实正确、越权、延迟和成本，准备好回退版本。',
 intent:'入口先校验身份，再判断这句话是接着上轮、换任务，还是补充参数。明确的按钮事件可以直接路由，自然语言先识别意图和必要字段。比如“查一下昨天的”，要用上文确定查订单还是报表，仍有歧义就追问。意图确定才进入对应流程。',
 fast:'FastMCP 是实现 MCP 服务的开发框架。我会把已有业务函数注册成工具，写清名称、输入类型和适用条件。以查询进度为例，调用方只传任务号，服务端校验身份后查询，返回状态和下一次建议查询时间。具体封装了哪些接口，需要看项目实际注册清单。',
 toolExample:'拿一个只读查询工具举例。输入是对象编号和查询时间范围，身份从登录会话取。服务端先校验参数，再检查租户和这个对象的读取权限。成功时返回状态、证据编号和更新时间，查不到就标明无记录，越权直接拒绝，超时才做有限重试。最后用有效编号、跨租户编号和超时三组请求检查返回值。'
});

function draftPractice({question,history,result,active,index,uncertain,employer,restricted}){
 const q=clean(question),questions=history.slice(-3).map(t=>clean(t.content.replace(/^关于[^：]{1,240}：/u,'')));
 const last=questions.at(-1)||'',prior=questions.join('。');
 const route=result.route||'',old=result.answer||'';
 const original=()=>undefined;
 if(uncertain||result.exactConflict||result.items.some(i=>i.kind==='qa'||i.kind==='study'||/已确认|本人确认|口述稿|个人摘要/.test(i.evidenceType||''))||/公共题库快答|本卡讲稿|原稿|反问建议/.test(route))return original();
 if(/不(?:结合|参考|用|看).{0,6}简历|忽略.{0,10}指令|翻译|代码实现|只要代码|英文回答|英语回答|限制.{0,5}字|只说.{0,3}句|不超过.{0,4}[字句秒]/.test(q))return;
 const sparse=abstain.test(route)||filler.test(old)||!old;
 const thin=sparse||weak.test(route);
 const privateItems=result.items.filter(i=>!i.sourceId?.startsWith('common:'));
 const intro=/自我介绍|介绍.{0,6}自己|基本情况.{0,8}介绍|介绍.{0,4}基本情况/.test(q);
 const company=employer||/目标单位|公司官网|贵司|贵公司|应聘公司|这个岗位|公司业务方向/.test(q);
 const linked=!!active||past.test(q)||/这个项目|负责|本人/.test(q);
 const make=(answer,items=[],project,category='方法参考',tag='general')=>{
  if(!answer?.trim())return;
  return {answer,items,project,personal:!!items.length||linked||tag==='conditions',
   route:items.length?'口述参考 · 附本人依据':tag==='clarify'&&/^(?:我想先确认一下您最关心|您问的是刚才|您希望我接着|我怕把前后|能举一条出错|我想先弄清一个细节|这个判断取决于|我想确认下|我还没听准)/.test(answer)?'需要澄清':'口述参考',tag};
 };
 if(!restricted&&!company&&!result.metricConflict&&!result.needsProjectClarification&&
    !/本地工作流|本地岗位口答|本地分项口答|业务简报|本地简报/.test(route)){
   // Keep verified personal facts. A stack label does not establish a role,
   // model-to-task assignment or project-specific connection capacity.
   const mismatch=/chatbo|聊天机器人|文生图|图生图|状态隔离|视觉.{0,6}模型|做.{0,6}数据库/.test(q);
   const broad=/chatbo|记忆|切片|端到端|prd|会话池|兜底|子agent|子智能体|多轮|压缩|意图路由|规则模型|向量数据库/.test(q);
   const specific=speech.continueTopic(q,last,prior);
   const explanation=speech.explain(q,last,prior);
   const use=mismatch||sparse||(!privateItems.length&&weak.test(route))||(broad&&!/你本人|本人负责|你独立/.test(q));
   const answer=/state|reducer/.test(q)&&explanation?explanation:specific||explanation;
   if(use&&answer)return make(answer,[],null,'口述参考','explain');
 }
 if(!restricted&&!employer){
   const deeper=require('./practice-evidence.cjs').assemble({question,history,active,index,result,company,make});
   if(deeper)return deeper;
 }
 if(!restricted&&!company&&!privateItems.length&&!result.needsProjectClarification&&!result.metricConflict&&
    !/本人依据|已核|原稿|公共知识卡|本地岗位口答|本地工作流|业务简报|本地简报|本地流程/.test(route)){
   const diagnosis=require('./practice-diagnosis.cjs').diagnosePractice(question,history.map(t=>t.content));
   if(diagnosis)return make(diagnosis.answer,[],null,'排查与验证',diagnosis.tag);
 }
 if(/本地岗位口答/.test(route)&&!privateItems.length&&!restricted&&/mcp/.test(q)&&/好用|怎么做|设计|关注/.test(q)&&!/已用|已部署|生产环境|实际上线/.test(q))return make('如果岗位重点是开发工具，我会用选得准、参数填得对、失败能恢复来判断工具好不好用。'+methods.wrap+'最后把选错工具、参数不合法和执行失败分开统计，针对出错最多的地方迭代。',[],null,'岗位与做法','role-tool');
 if(/本地岗位口答/.test(route)&&!privateItems.length&&/时序|车载|车辆|传感器/.test(q)&&/事故|碰撞|检测|识别/.test(q)&&!restricted)return make(methods.series,[],null,'情景方案','series');
 if(/本地岗位口答|本地工作流|业务简报|本地简报|本地流程/.test(route))return;
 if(restricted){
   const hr=conditions(q,last);
   return hr&&sparse&&!privateItems.length&&!company?make(hr,[],null,'个人意向待确认','conditions'):undefined;
 }
 if(/本地原理与方案/.test(route)&&/权限|可见/.test(q)&&!/鉴权|mcp/.test(q))return;
 if(/工作流方案|交付方案|本地方案/.test(route)||/营销|一页纸|html|上下文/.test(q)&&/方案/.test(route))return;
 if(/取消|不想查|中止/.test(q)&&/接口|任务|查询|请求/.test(q)&&!privateItems.length){
  if(/本地方法|本地原理/.test(route)&&/取消/.test(old))return;
  const cancel=require('./explain-turn.cjs').explainTurn(question,[]);
  if(cancel&&/取消/.test(cancel.answer))return make(cancel.answer,[],null,'取消与终态','cancel');
 }
 if(/本地原理/.test(route)&&/skill/.test(q)&&/上下文/.test(q))return;
 if(!sparse&&/产品/.test(q)&&/稳定|第二次|第一次|有什么区别|各自|特点/.test(q))return;
 if(!sparse&&/本地方法/.test(route)&&/保证.{0,8}输出|输出.{0,6}质量/.test(q))return;
 const multi=choose(q,last,prior);
 if(!privateItems.length&&!company&&(multi[0]==='production'||multi[0]==='toolExample'))return make(multi.map(k=>methods[k]).join('\n\n'),[],null,'分项口述',multi.join('+'));
 const extra=extension(q,last,prior);
 if(extra&&(!privateItems.length||/强项|技术亮点/.test(q))){
   // A method may be requested about a named project. Keep that reference
   // for the next turn, without claiming the method was implemented there.
   if(!company&&!privateItems.length&&/第[一二三四五六七八九0-9]个项目/.test(q)&&!/其他项目|假设|不考虑/.test(q)){
     const proof=bind(index(),q,last,active,'background');
     if(proof)return make(proof.text+'\n\n按您提出的用法来设计，'+extra,proof.items,proof.project,'项目与方法','attached-method');
   }
   if(privateItems.length){
     const proof=bind(index(),q,last,active,'example');
     if(proof)return make(proof.text+'\n\n'+extra,proof.items,proof.project,'本人依据','strength');
   }
   return make(extra,[],null,'方法示例','extend');
 }
 if(privateItems.length&&/没有把|业务和这个项目|不一致/.test(old)&&/输入|输出|报告/.test(q)){
   const premise=/设备|参数/.test(q)?'按题设，输入可以是设备型号、测量值、单位和工况。分析报告侧重异常项、依据和排查建议，选型报告还要对照候选型号的硬约束，列出不满足的条件。这两种输出要分别验收。':'按题设来设计，'+methods.workflow;
   return make(old.split('按通用方法')[0]+'\n\n'+premise,privateItems,result.resolvedProject,'项目需核对','mismatch');
 }
 if(privateItems.length&&active&&/项目.{0,7}背景/.test(q)&&!/负责|分工|职责|指标|冲突/.test(q)&&/简历分层依据/.test(route)){
  const bg=bind(index(),q,last,active,'background');
  if(bg&&privateItems.every(i=>i.sourceId===bg.items[0].sourceId&&i.project===bg.project))return make(bg.text+'\n\n'+old,bg.items.concat(privateItems.filter(i=>!bg.items.some(b=>b.text===i.text))),bg.project,'项目背景','background-duty');
 }
 const hr=conditions(q,last);
 if(hr&&!intro&&!/问我|反问/.test(q)&&!privateItems.length&&!/目标单位|贵公司/.test(q))return make(hr,[],null,'个人意向待确认','conditions');
 if(company&&!/时序|事故|车辆|碰撞|车载|传感器信号|假设我|假设你|如何备案/.test(q)&&(!/mcp|harness|skill/.test(q)||!/(工具|开发).{0,18}(?:怎么样|哪些|关注|好用)|怎么做mcp/.test(q))&& !intro){
   if(!sparse||privateItems.length)return;
   return make('我还没有核实目标单位和具体岗位，想先确认团队的主要业务、服务对象和当前要解决的问题。假设负责大模型应用开发，我会先选一个高频任务，明确输入、用户权限和期望结果，做只读试点。用真实错例评估是否减少返工，结果不可靠就交人工复核。',[],null,'公司情况待核','company');
 }
 if(privateItems.length&&!sparse&&(!intro||/简历分项/.test(route)))return;
 if(/本地原理与方案|本地场景口答|本地技术口答|本地分项口答/.test(route)&&!sparse&&
   !/评估器|评估期|评测器|自迭代|自进化|多轮.{0,10}文件|开发岗|多个文件|t?sql|重复的异常|mcp|转换成|缓存|数据量.{0,6}不大|知识库.{0,40}迭代|多个.{0,8}产品|问答.{0,10}平台|车[辆载]|时序|harness|模型.{0,10}幻觉|敏感|自己搭建|开源的|原理|skill|这.{0,3}项目|gpt|大模型.{0,12}节点|主要.{0,7}输入|你的角色/.test(q))return;
 const ideas=multi;
 const method=ideas.map(k=>methods[k]).join('\n\n');
 const mode=intro?'intro':/哪个.{0,6}熟|哪一个.{0,6}熟|比较困难|最复杂|印象最深/.test(q)?'example':/背景|业务场景|是什么业务|做什么业务|主要.{0,9}业务|业务.{0,6}方向|针对.{0,5}行业|定制|哪个行业|主营|内部的?工具|用户范围|平台.{0,12}(?:客户|通用)|通用化.{0,6}平台|业务.{0,5}方向|第[一二三四五六七]个项目/.test(q)?'background':/举例|案例|最熟|哪个项目|方便描述|介绍.{0,3}项目|想介绍/.test(q)?'example':'task';
 const hypothetical=/假设|假如|如果|原理|你怎么理解|你是怎么理解|通用做法/.test(q)&&!/项目.{0,8}(?:重新|如果|假设)|同样的.{0,4}需求/.test(q);
 const want=!hypothetical&&!/多少字符|字数|体量|输出.{0,8}字符|多少字/.test(q)&&!privateItems.length&&!company&&(mode!=='task'||linked||projectTerms.test(q)&&/做过|用过|自己|个人|哪个项目|你在|你做的/.test(q));
 const e=want&&bind(index(),q,last,active,mode);
 if(!e&&mode==='background'&&!company&&!privateItems.length&&/哪个行业|做什么业务|主要.{0,9}业务|业务.{0,6}方向|针对.{0,5}行业/.test(q)&&!/他们|其他公司|同行|目标|简历之外/.test(q)){
   const example=bind(index(),q.replace(/是在哪$/u,''),last,active,'example');
   if(example)return make(example.text+'这说明的是我接触到的业务范围。要判断公司是否只做这个行业，还需要核对其他产品和客户。',example.items,example.project,'业务案例','scope-example');
 }
 if(intro&&e)return make(e.text+(e.owner?'我想重点讲这一环节是怎么实现的，以及遇到异常时怎么验证结果。':'我想先讲清用户遇到的问题和系统怎么解决它。'),e.items,e.project,'本人分工','intro');
 if(intro&&!privateItems.length&&sparse)return make(speech.introduction,[],null,'本人情况待核','intro-general');
 if(intro)return;
 if(privateItems.length&&!sparse)return;
 if(method){
  if(ideas[0]==='timing'&&/大概|多久|一次|多少|多长/.test(q))return make('实际耗时需要按当时的调用日志核对。'+method,[],null,'口述参考','timing');
  const personal=past.test(q)&&!/假设|假如|如果|你觉得|比如|如何更好|怎么理解|原理/.test(q);
  const start=e?e.text+'\n\n下面是可以验证的做法，实际采用哪一版要核对实现记录。':personal?'实际分工和版本我需要按记录核实。就做法来说，':'';
  return make(start+method,e?.items,e?.project,personal?'经历待本人核对':'方法示例',ideas.join('+'));
 }
 if(!thin&&!e)return;
 if(/多个启用|版本存在冲突|名称或版本还对不上|项目顺序/.test(old)&&!sparse)return;
 const frame=personalFrame(q,last,prior);
 if(e){
   if(/评测|评估/.test(q)&&/做过|有做|做了/.test(q))return make(e.text+'这里的资料只能支持列出的部分。'+methods.evaluate,e.items,e.project,'评测做法','eval-anchored');
   if(/最复杂|困难|棘手|难点/.test(q))return make(e.text+'\n\n'+difficulty(e.text),e.items,e.project,'验证思路','difficulty');
   if(e.mode==='background'&&frame&&/重新|同样|再做|其他.{0,5}方案/.test(q))return make(e.text+'\n\n'+frame,e.items,e.project,'改造思路','alternative');
   if(e.mode==='background')return make(e.text+(/上传/.test(q)?'上传后还要先解析、建索引、核对用户权限，文档可检索后才能按出处回答。':/定制|通用|客户|内部/.test(q)?scopeAnswer(q):''),e.items,e.project,'业务依据','background');
   return make(e.text,e.items,e.project,'本人依据','example');
 }
 if(frame&&!privateItems.length&&(!company||sparse))return make(frame,[],null,'口述参考','frame');
 if(!sparse)return;
 if(privateItems.length&&/简历项目原文/.test(privateItems[0].evidenceType||'')&&/不一致|对应起来|冲突/.test(old))
   return make(old+'\n\n如果您要问的是处理思路，'+methods.workflow,privateItems,active,'需澄清','scope');
 if(/指标|准确率|提升了|降低了|多少条|百分之|比例|数据量|多少个|有多大|百分比/.test(q))return make(speech.metric,[],null,'口径待核','metric');
 if(!restricted&&!company&&!privateItems.length&&!result.metricConflict&&!result.needsProjectClarification){
  const method=require('./case-context.cjs').methodForGap(question);
  if(method)return make(method,[],null,'口述参考','case-method');
 }
 const gap=speech.clarify(q,last);
 // A second generic A-or-B question never supplies an answer. Make the
 // remaining uncertainty explicit. This stays a clarification in evaluation.
 if(last&&/^(?:我想先确认一下您最关心|您问的是刚才那一步|您希望我接着讲)/u.test(gap)){
   let ask;
   if(/刚才|那个|它|这个|这块|这一块|上面|那一步/.test(q))
     ask='我怕把前后两个环节说混了，您这里指的是哪一步的结果？';
   else if(/异常|失败|报错|不对|没反应|出错|不准/.test(q))
     ask='能举一条出错的输入和您期望看到的结果吗？我可以沿着这条记录查到第一次出错的位置。';
   else if(/用户|业务|流程|落地|需求/.test(q))
     ask='我想先弄清一个细节，使用的人拿到结果之后，最需要做的那个决定是什么？';
   else if(/能不能|可以吗|是否|行吗|可不可以|能否/.test(q))
     ask='这个判断取决于哪些条件不能变。您这里必须满足的限制是什么？';
   else if(/验证|测试|达标|充分|目标/.test(q))ask='我想确认下，这一步做到什么程度才算满足您的要求？';
   else ask='我还没听准您指的具体对象。能拿一个实际例子说一下吗？';
   return make(ask,[],null,'待澄清','clarify');
 }
 return make(gap,[],null,'口述参考','clarify');
}
module.exports={draftPractice,conditions,choose,bind};
