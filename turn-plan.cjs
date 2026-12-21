'use strict';
// A turn can ask for several different kinds of proof. Keep user-authored facts
// and public subject labels separate. Do not create a "fact" from the last reply.
const {technicalResponse}=require('./technical-response.cjs');
const {businessResponse,isCompanyQuestion}=require('./business-response.cjs');
const {findCommonAnswer}=require('./common-bank.cjs');
const {practiceResponse,splitPracticeQuestion}=require('./practice-response.cjs');

const labels=[
  [/自然语言查数|指标字典|订单表|销售额|text.?to.?sql|nl2sql|\bsql\b/iu,'SQL'],
  [/评[估测]集|测试集|数据集|标注集/u,'评测集'],
  [/父子(?:索引|检索|分块|文档)|子块|父块/u,'父子检索'],
  [/改写|query.?rewrite/iu,'查询改写'],
  [/重排|rerank/iu,'重排'],
  [/稀疏检索|稠密检索|混合检索|向量检索|bm25/iu,'混合检索'],
  [/召回率|命中率|召回效果/u,'召回率'],
  [/知识库|检索|\brag\b|增强生成/iu,'RAG'],
  [/多\s*(?:个\s*)?(?:agents?|智能体)/iu,'多智能体'],
  [/智能体|agent/iu,'Agent'],[/工具调用|调用工具|函数调用/u,'工具调用'],
  [/mcp/iu,'MCP'],[/提示词|prompt/iu,'提示词'],[/微调|lora/iu,'微调'],
  [/vllm/iu,'vLLM'],[/redis/iu,'Redis'],[/意图|路由|归类/u,'意图分类'],
  [/工作流|编排/u,'工作流'],[/文档解析|扫描件|ocr/iu,'文档解析']
];
const subjects=text=>labels.filter(([re])=>re.test(text)).map(([,tag])=>tag);
const historical=/(?:你们|当时|实际上用|实际.{0,3}(?:用了|采用|做法)|你(?:这边|们)?(?:有做过|之前|自己|当时|在.{0,15}项目|主导|做过|做的|负责|选的|采用的|用了)|有没有(?:做过|遇到|出现过)|你是怎么.{0,16}的|原项目|简历|项目中|上线后)/u;
const duties=/主导|独立|你负责|你.{0,6}职责|负责什么|分工|哪些工作|个人贡献|一个人做|团队规模|团队.{0,8}几个人/u;
const ask=/(?:什么|怎么|为啥|如何|为什|哪[个里些]|多少|怎样|有没有|讲讲|说说|可否|能否|吗|嘛|呢|区别|[？?])/u;
const follow=/^(?:那|嗯|还有|所以|如果再|刚才|再|具体|你说|为什么|怎么|如何|它|[这那]个|[这那]样|有没|对[，,]|除了|按刚才|能否|其他|在此)|(?:这种|这样|这块|上面|前者|后者|它的|这一步|这个|其他的?|别的).{0,10}(?:情况|问题|思路|方法|办法|方面|方案|输出|结果|措施|选择|指标|做法|效果|实现)|(?:评估|评测).{0,20}(?:标准|收集|数据集)/u;
const restricted=/不允许|不能用|只能|仅(?:限|用)|禁止|禁用|不(?:准(?:用|使|许|访问|调|外|读|写)|许|要|使用)|只(?:使用|允许|用|读)|不出域|内网|离线部署|必须|不得|不超过|别用|仅支持/u;
const format=/英文|英语|日语|只(?:讲|答|说)|不超过.{0,8}(?:秒|字|句)|只要结论|控制在|代码实现|手写代码/u;
const scenario=/假如|如果(?:说|让|给|换|是|有|需要|碰到|遇到|发现)|换成|假设|让你|交给你|从零设计|一家|业务场景/u;
const measurement=/准确率|正确率|召回率|命中率|吞吐|并发量|分母|分子|样本量|计量口径|统计口径|实测|占比|线上.{0,6}多少|百分之|[%％]/u;
const generic=/原理|概念|如何理解|是什么意思|有什么区别|有什么不同|有什么作用|是指什么|哪些模式|哪些执行|举个例子|怎么理解|为什么需要|解释一下/u;
const clean=q=>q.trim().replace(/^(?:好的?|嗯+|呃+|行|对|这个嘛|然后|我(?:再)?(?:问|想问)(?:一下)?|我想了解一下|比如说|就是|那个)[，,。\s]+/gu,'')
  .replace(/(?:嗯+|呃+|啊+|就是说|这个的话)(?=[ ，,。？！?])/gu,'')
  .replace(/(?:你|您)(?:能不能|能|可以|可不可以)?(?:给我)?(?:简单|具体|大概)?(?:说|讲|介绍|解释)(?:一)?下/gu,'')
  .replace(/([，,。])(?:\s*[,，。])+/gu,'$1').trim();

function publicFrame(q){
  const tags=subjects(q);
  if(!tags.length)return '';
  // Keep only canonical terminology for any private turn. No entity, identifier,
  // numeric statement, verb claiming experience or generated answer is inherited.
  const focus=/评估|评测|验证|好坏/u.test(q)?'评测':/优化|改善/u.test(q)?'优化':'';
  return tags[0]+focus;
}
function contextFrame(history,heard,q){
  if(heard.length)return heard.map(publicFrame).find(Boolean)||'';
  if(!follow.test(q)&&!/(?:这样|如此|刚才|上面|该方法|上述|这么|接着|上一|前面|同样的)/u.test(q))return '';
  for(const p of history.slice(-3).reverse()){
    const text=p.content.replace(/^关于[^：\n]{1,300}：/u,'');
    if(/换个|换一|新话题|不考虑前|别再|先不谈|回到另外|介绍自己/u.test(text))break;
    const frame=publicFrame(text);
    if(frame)return frame;
    if(!follow.test(text)||text.length>55||duties.test(text))break;
  }
  return '';
}

// Split only at an actual shift of requested object or kind of proof. Commas
// within an enumeration, corrections and constraints stay in the same unit.
function units(question){
  const out=[];
  const parts=question.split(/(?<=[。；;？?！!\n])\s*|(?<=[，,])\s*(?=(?:其次|另外|还有|再问|第二|并且|同时|以及|然后|假设|假如|如果|换到|怎么|如何|为什么|什么是|那你|那它|那这))/u);
  for(const s of parts){
    const part=clean(s);if(!part)continue;
    const last=out.at(-1);
    const split=last&&ask.test(last)&&ask.test(part)&&
      (subjects(part).some(tag=>!subjects(last).includes(tag))||
        duties.test(last)!==duties.test(part)||measurement.test(last)!==measurement.test(part)||
        scenario.test(part)||isCompanyQuestion(part)||/^(?:其次|另外|第二|同时|以及|还要|还有|再问|然后|怎么|如何|为什|为什么)/u.test(part));
    if(!last||split)out.push(part);else out[out.length-1]+=part;
  }
  return out;
}
function transferable(q,frame,input){
  const {disabledCommon,previous,spoken}=input;
  if(restricted.test(q)||format.test(q)||duties.test(q)&&!generic.test(q))return null;
  if(previous.some(t=>restricted.test(t.content))&&follow.test(q))return null;
  const tags=subjects(q);
  const key=tags[0]||frame;
  const check=(ids,answer)=>ids.some(i=>disabledCommon.has(i))?null:{answer,items:[],route:'本地技术口答'};
  if(!key)return null;
  if(key==='SQL'&&/正确|准确|结果|输出|校验|生成|复核|怎样查|怎么查|查到/u.test(q)){
    return check([256],'我会先确认指标定义、时间范围和去重规则，再按授权表结构生成只读查询。比如按年汇总，要明确按下单还是支付时间、退款是否冲减，并检查关联时会不会重复计数。执行前校验字段和权限，执行后用小样本手算并与源报表对账。对不上就先展示差异，不给确定数字。');
  }
  if(/评测集/u.test(key)||/评测|评估/u.test(frame)&&/标注|标准|样本|收集/u.test(q)){
    return check([61,264,265],'评测集要覆盖真实任务和失败边界。我会从获准使用的脱敏记录里按场景抽样，补齐长尾、无答案和权限不足的情况。每条保留问题、必要上下文、可见证据、预期结果和判分规则，分歧交叉复核。按文档或会话分开开发集和留出集，最后分组复测，避免重复样本抬高分数。');
  }
  if(/agent|智能体|工作流/iu.test(key)&&/固定|确定性|程序|规则|每一|都要|都需|(?:什么|哪些).{0,8}(?:环节|流程|节点|情况|步骤|时候)/u.test(q)&&/大模型|llm|token|模型调用|需要模型/iu.test(q)){
    return check([33,34,209],'能写成确定规则的步骤可以直接用程序完成。权限校验、参数校验、查表、去重和超时控制都可以不调用语言模型。理解模糊意图、选择复杂工具或综合证据时才考虑用模型。模型调用会消耗输入和输出词元，普通接口仍有计算和网络成本。最后按节点核对调用记录、耗时与错误率，判断模型是否值得保留。');
  }
  if(/agent|智能体/iu.test(key)&&/汇总|合并|融合|分支|并行/u.test(q)&&/冲突|异常|超时|不返回|等待|丢失|先后/u.test(q)){
    return check([220,373,374],'我会按任务编号收集各分支结果，保留证据来源、版本和完成状态，不按返回先后决定谁可信。超时后，必要证据缺失就暂停，可选分支失败就标出缺口。结论冲突时先对齐对象和时间，再查权威来源，仍然冲突就交给人复核。最后用乱序、重复和缺失回包验证汇总是否稳定。');
  }
  if(/RAG|检索|改写|召回/u.test(key)&&/还有|其[他它]|别的|除了|替代/u.test(q)&&/方法|方式|办法|优化|替代|思路/u.test(q)&&
    !/(?:如何|怎么).{0,12}改写/u.test(q)&&!historical.test(q)){
    return check([21,22,245,341],'我会从召回和排序两处做对照。保留原问题，编号和专有词用关键词查，同义表达用向量查，合并去重后重排。缺必要条件时先向用户追问，避免改写时猜错对象。最后比较各路新增的正确证据、误召回和响应时间，再决定哪些步骤要保留。');
  }
  let projected=clean(q).replace(/(?:我想问(?:一下)?|你刚(?:才)?(?:提到|说到)|你觉得|你认为|你知道|你了解过?|有了解过?|请你|比如说|就这个|就说|告诉我|能给我|在做|你们|你这边|你是|你的|你在|你做的|当时|之前|的过程中|的时候|的过程当中|怎么去|如何去|我们这边|我们|你如何|你怎么)/gu,
    w=>w.includes('怎么')?'怎么':w.includes('如何')?'如何':'');
  if(!tags.length)projected=frame+'，'+projected;
  const context=tags.length?previous.filter(t=>restricted.test(t.content)||format.test(t.content)):previous;
  const explain=question=>technicalResponse({question,previous:context,spoken,disabledCommon});
  const direct=explain(projected);
  // Use an explicit action + subject only. Never reduce a limited, contrastive
  // or unsupported question to the closest noun in the knowledge base.
  if(/(?:前者|后者|换个|不同版本|换成|不要|不支持|不用|不做|没有向量|离线|对比|比较|区别|差异|相同|这两个|两者|能代替|能替代|不考虑|骗局|几人|多少|隐私|成本上限|[\d.]+(?:ms|毫秒|元|秒|%))/iu.test(q))
    return direct&&{...direct,route:'本地技术口答'};
  const retrieval=/^(?:RAG|查询改写|混合检索|父子检索)/u.test(key);
  const agent=/^(?:Agent|多智能体)/u.test(key);
  const assessment=/评测|评估|测试|验证|评判|好坏|效果怎么样|衡量|验收/u.test(q);
  const improve=/改进|优化|提升|效果.{0,6}(?:不|差)|解决|改善/u.test(q);
  const intents=[];
  if(retrieval&&/响应|延迟|速度|耗时|时延/u.test(q))intents.push('RAG 响应速度怎么优化');
  if(retrieval&&/(?:描述|用户|表述|意图|问题).{0,40}(?:模糊|歧义|不.{0,3}清[楚晰]|不明确|不完整|不一致|说法.{0,5}不一样)/u.test(q))
    intents.push('用户问题不清楚怎么解决','怎么优化查询改写');
  if(retrieval&&/查询改写|改写查询|问句改写/u.test(q)&&!intents.length)intents.push('怎么优化查询改写');
  if(retrieval&&/选型|为什么.{0,10}(?:采用|用|选择)|为何.{0,8}采用/u.test(q)&&!intents.length){
    const r=check([1,2,238,280],'知识常更新、答案要能查出处时，我会优先选检索增强生成。文档可以独立更新，检索时能按权限筛选，回答也能带上依据。代价是多了检索与排序的时间。要对比同一批问题直接生成和检索后生成的正确率、证据命中和响应时间，才能判断收益。');
    if(r)return r;
  }
  if(agent&&/执行|运行|决策|模式/u.test(q)&&/模式|形式|几种|类型|路线|策略/u.test(q))
    return check([33,34,209,215,230],'我会按谁决定下一步来区分。步骤固定时用工作流编排。需要根据工具结果再判断时，用 ReAct 逐步行动和观察。长任务可以先规划再执行，计划失效时重新规划。无论哪种，都要限制工具权限和最大步数，用任务完成率、调用次数和失败恢复情况比较。');
  if((agent||retrieval)&&!intents.length){
    const subject=agent?'Agent':'RAG';
    if(assessment)intents.push(subject+' 怎么评估');
    if(improve&&(!direct||assessment)&&(!tags.length||key===subject)&&!/延迟|微调|缓存|并发|推理|协议|向量模型|向量库|框架|编码|索引|数据源|数据库|同步|分块|切分/u.test(q))intents.push(subject+' 怎么优化');
  }
  const answers=intents.map(explain).filter(Boolean);
  if(answers.length&&answers.length===intents.length)return {route:'本地技术口答',items:[],answer:[...new Set(answers.map(r=>r.answer))].join('\n\n')};
  return direct&&{...direct,route:'本地技术口答'};
}
const detached='我还不能核实当时项目的具体做法。';
const qualified=r=>({...r,answer:detached+'按通用方法，'+r.answer,route:'本地方法（经历待核）'});
const valid=r=>r?.answer&&!/未覆盖|相近题/.test(r.route);
function plannedResponse(input){
  const {question:q,previous=[],retrieved,conditions={},disabledCommon,heard=[],history=[],uncertainTerm}=input;
  const original=()=>practiceResponse(input);
  if(!q||uncertainTerm||retrieved.exactConflict||conditions.technologyVersion||conditions.role||format.test(q)||q.length>1400)return null;
  if(disabledCommon.has(findCommonAnswer(q)?.id))return null;
  if(previous.some(p=>format.test(p.content)&&/以后|后面|接下来|后续|从现在/u.test(p.content)))return null;
  const raw=clean(q);
  const prior=contextFrame(history,heard,raw);
  const scenarioQuestion=scenario.test(raw)&&!/(?:做过|曾经|当时|简历|负责什么|第.{1,3}个项目).{0,65}(?:如果|假如|换到)/u.test(raw);
  const other=splitPracticeQuestion(q);
  const base=original();
  const pieces=units(raw);
  if(other&&pieces.length<=2&&base?.route==='本地分项口答'||retrieved.employerQuestion&&base?.route==='本地岗位口答')return base;
  if(!other&&scenarioQuestion&&!isCompanyQuestion(raw)&&(!base||base.route==='本地场景口答'||/跨部门|多部门|新业务|时效|实时|非结构化/u.test(raw))){
    const plan=businessResponse({...input,question:raw});
    if(plan)return {...plan,route:'本地场景口答'};
  }
  const hasPrivate=historical.test(raw)||duties.test(raw)||retrieved.personalMetric||retrieved.personalIntent==='project';
  const past=historical.test(raw)&&!scenarioQuestion&&!generic.test(raw);
  if((!other||pieces.length>2)&&!restricted.test(raw)&&pieces.length>=2&&pieces.length<=4&&!/不对|改问|改成|而是|不是.{1,20}是|换个话题/u.test(q)){
    const answers=[];
    let frame=prior,localProject;
    for(const part of pieces){
      const emp=isCompanyQuestion(part);
      const isDuty=duties.test(part);
      const isMetric=measurement.test(part)&&hasPrivate&&!generic.test(part);
      const specific=isDuty||isMetric;
      let response;
      if(emp)response=businessResponse({...input,question:part,previous:[]});
      else if(specific&&input.searchPart){
        const own=input.searchPart(part,localProject);
        if(own.exactConflict)return null;
        localProject=own.resolvedProject;
        response=practiceResponse({...input,question:part,retrieved:own,previous:[],companyFacts:[]});
      }else if(!isDuty&&!isMetric){
        if(scenario.test(part))response=businessResponse({...input,question:part,previous:[]});
        response??=transferable(part,frame,input);
        if(response&&historical.test(part)&&!generic.test(part)&&!scenario.test(part))response=qualified(response);
      }
      if(valid(response)&&!answers.some(a=>a.answer===response.answer))answers.push(response);
      else if(specific&&!response)answers.push({answer:'个人分工和实测结果要分别对照任务记录和同口径的验收数据，目前缺少这部分依据。',items:[]});
      frame=publicFrame(part)||frame;
    }
    if(answers.length===pieces.length&&answers.length>1&&
        (!base?.items?.length||answers.some(a=>a.items.length))){
      return {route:'本地分项口答',answer:answers.map(a=>a.answer).join('\n\n'),items:answers.flatMap(a=>a.items)};
    }
  }
  if(!base&&!/不足|不太好|需要.{0,6}(?:加强|改进)|业务难点/u.test(raw)&&/(?:有什么|有没有|哪些).{0,10}(?:想问我|问我的|要问我|想了解|想咨询|问我们)/u.test(raw)&&!duties.test(raw))
    return {route:'本地反问建议',items:[],answer:'我想了解这个岗位入职后最先要解决的一个业务问题。团队现在用什么标准判断它解决得好不好？如果有机会参与，我也想知道开发、业务和测试是怎么一起验收的。'};
  if(base?.items?.length||base?.route==='本地岗位口答'||base?.route==='本地场景口答'||
     base?.route==='本地分项口答'||retrieved.personalMetric||duties.test(raw)||measurement.test(raw)&&hasPrivate)return base;
  if(heard.length||!base||base.answer.startsWith('实际做法还需要核实')||base.route==='本地项目口答'||
     /(?:固定|确定性|程序).{0,20}(?:模型|token)|(?:汇总|融合).{1,80}(?:异常|超时|冲突)/iu.test(raw)){
    const r=transferable(raw,prior,input);
    if(r)return past?qualified(r):r;
  }
  if(!base&&prior&&follow.test(raw)&&!subjects(raw).length&&
      !restricted.test(q)&&!previous.some(t=>restricted.test(t.content))&&/验证|优化|原理|效果|评估|评测|怎么做|怎么实现/u.test(raw)){
    const r=technicalResponse({...input,question:prior+raw});
    if(r)return {route:'本地技术口答',...r};
  }
  return base;
}
module.exports={plannedResponse,units,publicFrame};

