'use strict';

// Resolve a deliverable and its obstacles separately. No slot can assert any
// personal or employer fact. Never accept assistant text as a business input.
const slots = {
  party:/客户|客群|企业|厂商|商家|供应商|渠道商|合作方|公司|潜客|商户/u,
  prospect:/获客|拓客|商机|销售|营销|拜访|线索|推荐客|潜客/u,
  review:/尽调|准入|供应商|采购|资信/u,
  finance:/租赁|信贷|授信|融资|银行|金融/u,
  artifact:/一页|单页|卡片|简报|档案|画像|概览|快照|速览|小结|速查|摘要|摘要表|报告|备忘录|摘要页/u,
  render:/html|网页|页面|模版|模板|排版|展示页/iu,
  html:/html|网页/iu,
  source:/接口|api|mcp|工具|函数|服务调用|数据源|数据表|系统里|材料|资料|信息|文档|多源/iu,
  protocol:/mcp/iu,
  tools:/接口|api|mcp|工具|函数调用|插件/iu,
  size:/过长|太长|太多|很多|大量|比较多|很大|爆|超[出长过限]|塞不|装不|撑|挤|占满|占用|冗长|丢失|丢掉|容纳|放不|漂移|跑偏|截断|溢出|不够|压缩/u,
  budget:/上下文|令牌|token|窗口|提示词|入参长度|输入长度|模型.{0,8}(?:忘|飘|漂|偏|跑)/iu,
  unhappy:/不.{0,4}(?:满意|够好|准确|贴|准|匹配|合适|喜欢|理想|好用|对劲|靠谱|太行|达标|认可)|(?:准确|匹配|命中|相关|贴合).{0,6}(?:低|差|不高)|效果差|有偏差|退回|投诉|不符|没法用|说不清|说不上|笼统|含糊|模糊/u,
  reviewer:/业务|需求方|反馈|一线|用户|部门|客户|使用方|运营|甲方|同事|同学/u,
  objects:/产品|商品|机型|型号|套餐|险种|设备|方案|车型/u,
  compare:/区别|差异|异同|对比|比较|哪个好|怎么选|不同点|分别.{0,10}特点/u,
  objectList:/(?:多|两|几|三|四|不同|各)(?:[个种款项类台份家]|不同|的){0,4}(?:产品|商品|机型|型号|套餐|险种|设备|方案|车型)|(?:产品|型号|商品|套餐|设备|机型|车型).{0,8}(?:各自|分别|多款|几种)/u,
  multiple:/多[个种条款项]|两个|两款|几个|三个|分别|同时问|连问/u,
  singular:/同一(?:个|台|款|项|条|种)|同样的|同一笔|同一份|同一个|同款|同台|同一问题|重复.{0,12}(?:请求|提交|调用|执行|受理|排查)|幂等|并发请求/u,
  pipeline:/知识库|问答|智能体|流转|检索|多问|系统|路由|召回|拆分/u,
  incident:/宕|崩|挂了|掉了|退出|重启|异常|故障|报错|排查|定位|排除|怎么查|诊断|排障|处理|解决|问题|分析/u,
  career:/职业|规划|发展方向|未来|今后|以后|打算/u,
  programming:/Java|Python|C\+\+|Go语言|后端|工程开发|服务端/iu,
  ai:/人工智能|大模型|智能体|算法岗|AI应用/iu,
  oom:/\boom(?:killed|killer)?\b|outofmemory|内存(?:溢出|爆了|耗尽|不足)|爆内存/iu,
  restricted:/内网|不出域|不得出|禁止外发|不能联网|不许外传|本地部署|不上云|离线/u,
  readOnly:/只读|不许写|禁止写|不能写|不得修改/u,
  act:/怎么|如何|请|希望|帮|假设|如果|场景|需求|想要|你会|你能|需要|给我|能否|办法|设计|思路|方案|实现|处理|输出|输入|生成|解决|构建|要求|[？?]/u,
};
function parse(raw){
  const text=raw.replace(/\s+/gu,'').replace(/(?:不做|不涉及|不要|不用|取消|别做|不需要|不再需要|不再考虑|不考虑|不是)[^，,。！？!?；;]{1,35}?(?=而是|改做|换成|[，,。！？!?；;]|$)/gu,'');
  return Object.fromEntries(Object.entries(slots).map(([key,pattern])=>[key,pattern.test(text)]));
}
const past=/简历|曾经|履历|你(?:们)?(?:当时|以前|过去|之前|实际上|实际|主导|亲自|做过|用过|用的|遇到过|参与过|负责过|负责了|的经历)|你们的?项目|你在.{0,12}项目|实际指标|工作经历|个人职责|你做了|本人|你负责的|上线后.{0,6}(?:多少|效果)|(?:当时|以前|之前).{0,12}(?:负责|怎么做|怎么处理|用了)/u;
const boundary=/换(?:个|成|一|到)|另起|新话题|跳过|先不谈|不再讨论|下一个问题|回到/u;
function stage(s){
  if(s.career&&s.programming&&s.ai)return 'career';
  if(s.oom&&s.incident)return 'incident';
  if(s.tools&&s.budget&&s.size)return 'budget';
  if(s.unhappy&&s.reviewer&&(s.artifact||s.prospect||s.render||s.pipeline))return 'feedback';
  if(!s.singular&&s.objects&&s.pipeline&&(s.compare||s.objectList&&s.multiple))return 'compare';
  if((s.party||s.prospect||s.review)&&(s.artifact||s.render)&&(s.source||s.prospect||s.review))return 'brief';
}
function resolveWorkflow(question,previous=[]){
  const q=question.trim();
  if(!q||past.test(q)||/英文|英语|日语|只(?:讲|说|答)|不超过.{0,4}[句字秒]|一句话|不能用(?:大)?模型|不用(?:大)?模型|不(?:要|能|用|允许).{0,6}(?:接口|工具|检索|查询|访问)|什么是|为什么叫|有过.{0,8}经验|贵公司|目标单位|这个岗位|岗位要求|你们公司|我们公司(?:现在|实际|线上)|简述原理|是什么原理/u.test(q))return null;
  const current=parse(q);
  if(/(?:本人|你|你们|你自己|亲自).{0,10}(?:实操|用过|做过|参与|贡献|业绩|落地过|实现过|负责的|占比)|实际做了|你当时|说说你的|你自己的|过去的|预计薪酬|离职|入职后.{0,8}(?:项目|团队)/u.test(q))return null;
  let active,prior='';
  // Rebuild state from a contiguous suffix of interviewer turns. A short
  // follow-up cannot revive an old scenario across an unrelated question.
  if(!boundary.test(q))for(const turn of previous.slice(-3)){
    if(turn.role!=='user')continue;
    const t=turn.content;
    if(turn.personal||past.test(t)||/^关于.{1,60}：/u.test(t)){active=undefined;prior='';continue;}
    const own=stage(parse(t));
    const next=boundary.test(t)||!active||own&&own!==active&&own!=='feedback'&&own!=='budget'?t:prior+'。'+t;
    const name=stage(parse(next));
    const related=own||/那|这个|上面|刚才|继续|需要|再问|补充|输入|输出|具体|需求|问题|方案|这样|追问/u.test(t);
    active=related?name:undefined;prior=active?next:'';
  }
  const direct=stage(current);
  const connects=active&&(
    current.unhappy&&current.reviewer||current.budget&&current.size||
    active==='brief'&&(current.render||current.artifact||current.tools)||
    active==='compare'&&(current.compare||current.objects&&current.pipeline||current.pipeline&&/多|分别|同时|几个/u.test(q))||
    /^(?:那|嗯|然后|继续|具体|刚才|接下来|你说|你来|再说|如果|这个|所以|对|就是说|你会|怎么|怎么去|如何|比如)/u.test(q)&&q.length<=48&&
      /推进|处理|落地|细化|具体|怎么办|怎么做|怎么去做|怎么弄|验证|评估|验收|怎么搞|举个例子|接着说/u.test(q)
  );
  const followAction=active==='feedback'&&q.length<48&&/怎么(?:办|做|处理|落地|推进)|如何推进/u.test(q)&&!/项目|模型|代码|技术|工具|配置|缓存|性能|系统|错误|接口|故障|公司|岗位|[a-z]/iu.test(q);
  const inherit=(connects||followAction)&&(!direct||direct===active||direct==='feedback'||direct==='budget');
  const s=inherit?parse(prior+'。'+q):current;
  const task=direct||inherit&&stage(s);
  if(!task||(!current.act&&!inherit))return null;
  if(task==='compare'&&(s.singular||!s.compare&&!(s.multiple&&s.objects&&s.pipeline)))return null;
  const focus=task==='feedback'?'反馈校准':task==='budget'?'上下文预算':task==='brief'?'资料汇编':task==='compare'?'多对象问答':task==='career'?'职业方向（示例）':'内存故障';
  const answer=compose(task,s,q,inherit&&active===task);
  return {answer,route:'离线方案 · '+focus,items:[],personal:false,workflow:task};
}
function compose(task,s,q,expand){
  if(task==='career'){
    const language=q.match(/Java|Python|C\+\+|Go语言/iu)?.[0]||'后端';
    return '如果以大模型应用开发为职业目标，我会把'+language+'工程能力和模型应用结合起来。'+language+'侧守住接口、鉴权、业务规则和事务，模型侧做资料理解、检索和建议，两边用有版本的接口衔接。'+(s.finance?'涉及金融决策只提供能追溯的依据，交给有权限的人复核。':'')+'先做一个能回放验收的业务环节，再补评测、监控和故障回退。长期希望能独立负责从需求澄清到上线验证的完整流程。';
  }
  const marketing=s.prospect?'找出值得跟进的线索和拜访理由':s.review?'看清准入条件、风险和缺失材料':'让使用方能快速核对关键信息';
  const target=s.prospect?'客户':s.review?'供应商':'企业';
  const limits=(s.restricted?'数据和推理都留在内网。':'')+(s.readOnly?'工具只读，不回写业务系统。':'');
  const parts=[limits];
  if(task==='incident'){
    parts.unshift('我会先把异常实例摘出流量，保留现场，再区分是进程自己报错还是被系统杀掉。');
    parts.push('对齐发布时间、请求量、容器内存上限和进程常驻内存。查退出原因、系统杀进程记录和应用异常栈，不能只凭退出码下结论。',
      '堆在回收后仍持续上涨，就在授权环境比较两份堆快照，找被长期引用的对象。堆稳定就查堆外缓冲、线程、缓存和大批量请求。涉及推理时还要分开看显存、批大小和序列长度。',
      '先限并发或回退可疑版本，再用同样的负载长跑，看内存能否回落、错误率是否恢复。');
  }
  if(task==='compare'){
    parts.unshift(expand&&!/区别|差异|异同|对比|比较|特点/u.test(q)?'产品很多时，我会先识别这次问到的对象，把检索限定在相应的知识库和版本里。':'我会把这轮拆成每个对象各自的特点，再做一次同口径比较。');
    parts.push('先把简称解析成产品编号和版本，歧义先追问。按对象和子问题并行检索，各自过滤权限、重排证据，避免热门产品占满结果。',
      '把原文、出处和适用条件填到同一张表，逐项比较功能、限制和使用场景。缺一边就标缺，版本冲突就分开说，不编差异。',
      '最后按原提问顺序回答，核对子问覆盖率、引用是否串产品和差异是否有双边依据。');
  }
  if(task==='brief'){
    parts.unshift(expand?'我会把输入、取数和展示分开，先定一份可校验的字段清单。':'我会先和使用方定好这份'+target+'简报要解决什么问题，目标是'+marketing+'。');
    if(expand&&s.protocol)parts.push('对每个 MCP 工具登记可查字段、参数类型、授权范围和超时上限，让编排层根据缺少的字段发请求。');
    parts.push('输入名称先查唯一业务编号，同名先让人选。把必填字段映射到获准的'+(s.tools?'只读工具或接口':'数据源')+'，并行取数，文档只抽有原文依据的字段，统一日期和单位。每项都存来源、时间和原文位置。',
      s.prospect?'再把近期事件和产品准入条件逐条比对，给出匹配理由、反例和下一步要问的问题。':'把核实的事实和需要人工判断的建议分栏。',
      '超时、过期和冲突项标明待核，缺关键字段转人工。'+(s.finance?'建议仅供业务复核，不自动授信。':''),
      s.html?'先校验结构化字段，再转义文本填进固定 HTML 模板，禁止执行资料中的脚本。':s.render?'校验字段后按固定模板渲染，超长内容折叠并保留出处。':'按固定栏目排版，正文保留结论，原文可追溯。',
      '最后抽样逐项回查原始记录，测错配、遗漏和生成耗时，再让业务盲评'+(s.prospect?'线索是否值得跟进。':'能否直接使用。'));
  }
  if(task==='budget'){
    parts.unshift(expand?'我会先记录每次调用前后的词元数，看是工具描述还是返回数据挤掉了任务要求，再给两部分分别限额。':'我会把工具说明和调用结果分开限额，先给任务、关键证据和最终输出留足空间。');
    parts.push('工具按业务分组，先按权限和任务选少量候选，选中再加载完整参数，选错就扩大范围或澄清。',
      '结果先按条件过滤、分页、投影必要字段，大段原文留在外部，按编号取片段。中间状态只保留已核字段、冲突和来源，不能把数字交给反复摘要。',
      s.render?'按栏目分别生成并校验，再由程序填回固定模板，超预算就分批。':'超预算就分批汇总，证据不全时暂停生成。',
      '最后用同批长短请求比较工具选对率、关键事实遗漏、输出偏题和用量。');
  }
  if(task==='feedback'&&expand){
    return limits+'具体我会安排一次业务复盘，当场产出一张验收表。每行一条脱敏样本，请使用者写清预期、实际、不能接受的理由和更正依据。'+(s.prospect?'比如推荐对象不合适，就先看行业和需求是否属实，再看推荐理由有没有越过准入条件。':'')+'把数据、规则、呈现三类问题分别交给数据方、业务负责人和开发核实，约定复测时间。最后让未参与修改的一线人员盲选新旧结果，采纳没有改善就恢复原版。';
  }
  if(task==='feedback'){
    parts.unshift('我会先请业务拿出一条不愿用的结果和一条理想结果，一起把“好用”变成能复查的判断。');
    parts.push('如果说不清，就让一线人员现场二选一，圈出影响决定的字段，追问当时会采取什么行动。约定谁验收，留一批没参与修改的样本。',
      '从输出回查原文，分清是数据缺失、规则选错、模型推断还是呈现不清。'+(s.prospect?'客户画像逐项比对行业、规模、需求信号和排除条件，错误推荐和漏掉的潜客分开看。':'先修最影响业务决定的一类错误。'),
      '和业务一起标出正反例及理由，一次只改一处。同批样本匿名比较新旧结果，意见冲突由负责人裁定。',
      '最后小范围试用，看'+(s.prospect?'推荐命中、采纳和后续有效跟进':'采纳和返工')+'，效果变差就回退。');
  }
  return parts.join('');
}
module.exports={resolveWorkflow};

