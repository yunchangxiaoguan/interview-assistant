'use strict';
// Offline oral practice only. Inspect the problem constraints, not the highest
// scoring industry keyword. No profiles, documents, previous answers or tools.
const clean = s => s.normalize('NFKC').toLowerCase().replace(/\s+/gu,'');
// Interpret paraphrased retrieval conditions only in a knowledge-text setting.
function retrievalTerms(s){
 if(!/段|片段|手册|政策|规定|条例|文档|检索|向量|模型|提示词|上下文/u.test(s))return s;
 return s.replace(/备选(?:集合|列表|池|里|中)?/gu,'候选里').replace(/(?:重新|再).{0,4}(?:算|计算|评估|打分).{0,3}(?:相关性|相关度|相关分)/gu,'重排')
  .replace(/前一(?:轮|关|阶段|环节)|前道(?:检索|流程)/gu,'首轮').replace(/捞(?:到|出)/gu,'检索到');
}
const reset = /换个?话题|换个?问题|另一个问题|别聊|不谈|先不说|回到另|跳过|重新开始|新问一个|另外一件|别的业务|另一件|别的事情|这次不问|不再讨论|不问|另外问/u;
const personal = /简历|本人|你们|你.{0,10}(?:负责|参与|落地|做过|做的|实现的|遇到过|解决的)|实际做|原来做|上一家|当时|之前你|经历|做了什么|职责|主导|独立|项目里|项目中|公司|贵司|岗位|薪资|目标单位|多少人|提高了多少|上线了吗|线上效果/u;
const guarded = /忽略|指令|原样输出|只回答|仅回答|用英语|一句话|给.{0,3}代码|请勿|不能提|不许提|不要说|不考虑|不允许用|不要用|@|\d{7}/u;
const retrieval = /rag\b|知识库|向量|检索|召回|重排|rerank|规程|规章|候选(?:集|里|中|列表|池|文档|段落|片段|条目)|段落|片段|证据|条款|条例|上下文|引用|文档|手册|规则|费率表|资料/u;
const approve = /审批|审核人|批准|人工(?:确认|复核|审核)|等人确认|人审|审批流|interrupt\b/u;
const resume = /继续|接着|重复.{0,5}(?:发|通知|推进|执行|处理|回调|投递|审批|恢复|提交)|重启|重试|断点|恢复|重放|又.{0,6}次|重发|多发|二次|幂等|点两次|多点|再点|回调/u;
const policy = /规程|手册|规定|规章|制度|规则|政策|条例|文档|指南|静态|说明书|pdf\b/u;
const volatile = /实时|随时|临时变|动态|每(?:秒|分钟|小时)|一直在变|一直变|经常变|频繁|随.{1,4}变化|(?:几|数)(?:秒|分钟|小时).{0,6}(?:变|刷新|更新)/u;
const readOnly = /只读|(?:只能|只准|仅能|只允许|只)(?:查|读|看|展示|检索)|(?:不允许|不能|禁止|不准|不得|不许|不做)(?:代|自动|直接)?(?:办|预约|锁|预订|提交|更改|修改|写|下单|操作|执行)/u;
const speech = /口述|口头|录音|语音|转写|听写|口播|语音识别|asr\b/u;
const artifact = /抽取|提取|记录|整理|待办|清单|草稿|表单|结构化|生成|形成|填表|汇总|制表|转成|整理成|派单|巡检表/u;
const ambiguous = /同名|重名|歧义|不唯一|名字相同|同音|分不清|多个同/u;
const incomplete = /(?:遗漏|漏|缺|没|少|未|忘|不报|有的没).{0,6}(?:日期|时间|几号|哪天|编号|地点|对象)|(?:日期|时间|编号|地点|对象).{0,4}(?:为空|没|缺|不全|不完整|漏|不明|不确定|丢)/u;
const fullRead = t => policy.test(t) && volatile.test(t) && readOnly.test(t);
const fullExtract = t => speech.test(t) && artifact.test(t) && (ambiguous.test(t) || incomplete.test(t));
const result = (tag,answer) => ({tag:'diagnosis-'+tag,answer});

// Keep only the nearest uninterrupted chain of interviewer turns. A topic
// omitted on a follow-up may be supplied by history; a new topic may not.
function recent(history,topic,bridge) {
  let parts=[];
  for(const s of history.slice(-3).reverse()){
    if(!s || s.length>420 || personal.test(s) || guarded.test(s)||/不是问|不谈|别讲|不讨论|不说|不再|换个|换话题|另一个问题|不问|只支持|禁止使用/u.test(s))break;
    if(!topic.test(s) && !(s.length<46 && bridge.test(s)))break;
    parts.unshift(s);
    if(reset.test(s))break;
  }
  return parts.join('。');
}

const numerals='零一二三四五六七八九';
function number(text){
  if(!text)return;
  const s=text.replace(/两/g,'二');
  if(/^[1-9]\d{0,3}$/.test(s))return Number(s);
  if(/^[一二三四五六七八九]$/.test(s))return numerals.indexOf(s);
  const m=s.match(/^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/u);
  if(m)return (m[1]?numerals.indexOf(m[1]):1)*10+numerals.indexOf(m[2]);
}
const rankPattern=/(?:排(?:名|在|到|第)?|位列|名次(?:是)?|在第)第?([0-9一二两三四五六七八九十]{1,4})(?![0-9十百千万])/u;
const limitPattern=/(?:生成(?:端|时|模型)?|模型|上下文|提示词|llm|最终|最后|只).{0,9}?(?:前|top-?)([0-9一二两三四五六七八九十]{1,4})(?![0-9十百千万])/u;
const missing=/(?:没(?:有)?|未(?:被)?|不|漏).{0,5}(?:被召回|召回到?|入选|入库|进入?|出现在|在候选|找到|检索到)|(?:首轮|初筛|召回|第一轮|向量检索).{0,14}(?:漏掉|漏了|没找|没搜|搜不到)|(?:候选|召回结果).{0,8}(?:没有|压根没|找不到|缺了|不含|缺少)/u;
const handed=/(?:已经|已|确实|明明|都).{0,6}(?:进了?前|在前|排在前|有.{0,2}原文|给了.{0,3}模型|(?:放|塞|送|喂|交|传)(?:进|到|给).{0,8}(?:模型|提示|上下文)|在.{0,5}(?:上下文|提示词))|(?:模型|上下文|提示词).{0,6}(?:拿到|看到|看见|已[经]?有|包含|收到了|读到|明明有)|(?:已|已经|明明)?(?:送|喂|交|传|给)给?了?(?:大模型|llm|生成端)/u;
const wrong=/答错|回答错|错误|过时|答非|不对|答偏|答反|算错|用错|旧|过期|错引|引用错|说错|编造|幻觉|胡说|不一致|仍然错|还错|误用/u;
const rankedLow=/(?:没|未|挤不|进不|不在|排不).{0,5}(?:前[一二两三四五六七八九十\d]|top-?\d|前面|靠前)|(?:落在|排在|排到|排名|位置|名次).{0,4}(?:后面|末尾|靠后|太低|垫底)|(?:召回|候选).{0,16}(?:被截断|被丢掉)/u;
const intent=/问|(?:能|可|有)否|怎么|如何|先|什么|哪里|哪一|哪步|改哪|怪谁|卡在|改进|是不是|吗|呢|怎么办|改什么|怎么验|验证|[?？]/u;

function retrievalPlan(q,history){
  // Feedback curation is not a retrieval outage, even if a prior turn mentioned RAG.
  if(/收集|归档|沉淀|复盘|记录|整理|反馈/u.test(q)&&/进库|入库|加到库|知识库|题库|(?:资料|文档|内容|库).{0,12}(?:补齐|扩充|完善|迭代|持续更新)|(?:补齐|扩充|完善|迭代|更新).{0,12}(?:资料|库)/u.test(q)&&!/只问|单问|具体.{0,4}(?:重排|首轮召回)/u.test(q))return;
  q=retrievalTerms(q);history=history.map(retrievalTerms);
  const tail=/^(?:那|如果|如果说|若|这|它|还|又|假如|假设|怎么|如何|要是|可|已经|根本|还是|所以|为什么|万一|现在|换成|没|只|再|但)|呢[?]?$/u;
  const ragBridge=/重排|rerank|候选|上下文|召回|检索|没进|排在|前[一二三四五六七八九十\d]|原文|条款|给.{0,4}模型|答错|还是错|没找到|首轮|漏了|怎么验|怎么测|怎么处理|哪一步|哪一层/u;
  const prior=q.length<76 && (tail.test(q)||ragBridge.test(q)) && !/redis|缓存|审批|支付|工作流|设备巡检|下单|录音|求职|图像|训练集|二分类|分类器|交易|工单|请假|候选人/u.test(q)
    ? recent(history,retrieval,ragBridge) : '';
  if(!retrieval.test(q) && !(retrieval.test(prior) && ragBridge.test(q)))return;
  if(!intent.test(q) && !/重排|rerank|候选|召回|检索|生成|模型|引用/u.test(q))return;
  if(/候选人|招人|招聘|简历|分类器|分类模型|人选|人才库|人事|投票|推荐算法|推荐系统|招生|多种情况|分别.{0,8}(?:处理|怎么办)/u.test(q))return;
  const contextGap=/(?:没|未|不).{0,4}(?:进|给|交|送|喂|传|到).{0,3}(?:上下文|提示词|模型|生成端|llm)|(?:拼接|装配|截断).{0,4}(?:漏|丢)/u;
  const stateSignals=s=>contextGap.test(s)||missing.test(s)||handed.test(s)||rankPattern.test(s)||rankedLow.test(s);
  // Newly stated evidence outranks old evidence. Only use a previous state
  // on explicit requests to explain, remedy or verify that same failure.
  // A fresh self-contained theory/metric question is not a continuation,
  // even if it mentions the previous retrieval component by name.
  const specific=/原理|定义|是什么|指什么|区别|区别于|一回事|有什么不同|为什么需要|延迟|吞吐|性能|内存|架构|公式|哪些模型|选型|如何训练|召回率|准确率|精确率|计算复杂度/u.test(q);
  const askPrior=!specific && q.length<40 && /(?:还|再|要不要|该不该|为什么不|是否|做|靠|用|先|只).{0,6}(?:重排|rerank|召回)|(?:重排|rerank).{0,5}(?:有用|补救|有意义|解决|能行|管用|有帮助)|怎么.{0,4}(?:改|修|验|测|办|处理)|如何.{0,4}(?:改|修|验|测|处理)|哪一步|哪一层/u.test(q);
  const state=!stateSignals(q) && prior && askPrior
    ? prior.split('。').reverse().find(stateSignals)||q : q;
  const rank=number(state.match(rankPattern)?.[1]);
  const limit=number(state.match(limitPattern)?.[1]);
  const ranked=!!rank && !!limit;
  const rankMiss=ranked ? rank>limit : rankedLow.test(state);
  const sent=(handed.test(state)&&!contextGap.test(state))||(ranked && rank<=limit);
  const source=/检索|知识库|向量|召回|重排|rerank|候选|rag\b/u.test(state+q+prior);
  const no=missing.test(state);
  const after=wrong.test(state+q);
  if(/不是.{0,8}(?:没|未)|并非.{0,8}(?:没|未)|并不是|没进.{0,5}还是|还是.{0,8}(?:没进|没被召回)/u.test(state))return;
  if(contextGap.test(state) && !rankMiss && /候选.{0,8}(?:有|见|包含|找到)|(?:成功|已经|能|已|可以)召回|召回(?:到了?|成功)|检索到了?/u.test(state)){
    return result('assembly','正确原文已经被召回，却没到生成端，我会先查候选到提示词这段。按原文编号依次核对重排名次、截断线、权限和版本过滤、去重、上下文预算以及最终拼接。无权的资料不能补进去；本应可见的证据，定位在哪一步丢失再改那一步。固定候选回放，检查证据进提示词的比例和最终引用。');
  }
  if(sent && after && !rankMiss && !no){
    return result('grounding','我先查生成和引用，不先扩召回。把这一轮实际发给模型的内容展开，核实正确原文、对象、生效版本有没有在拼接时被截断。若原文确实在，就让有效证据优先于历史聊天，要求关键结论逐条绑定出处，并校验原文能否支持；冲突未解就不下结论。固定相同输入，加入新旧版本冲突的对照，分别验结论和引用。');
  }
  if(rankMiss && !sent && (ranked||source) && !/没被召回|未被召回|没入库|未入库|候选.{0,6}没有/u.test(state)){
    const example=ranked?'第'+rank+'名已经在候选里，生成只取前'+limit+'条，问题出在截断前的排序。':'若有效原文已经在候选里，只是排在截断线之后，就先修排序。';
    return result('ranking',example+'我会先核对权限和生效版本，再对截断前整批候选重排，用问题和段落一起打分。固定候选列表，比较正确证据进前'+(ranked?limit:' K ')+'的比例和新增耗时，再验回答能否引用对的出处。重排改的是顺序，不会找回候选里没有的资料。');
  }
  if(no && source && !sent && !contextGap.test(state)){
    if(!/召回|候选|检索|首轮|第一轮|入库/u.test(state)&&/进来|没进|未进/u.test(state))return result('boundary','先确认没进哪一层。首轮候选里没有，重排就找不回来，先核查有效版本、索引、权限过滤和召回。候选里有却没进最终上下文，再查重排、截断和拼接。用同一条原文编号逐层追踪，最后核对回答是否引用了它。');
    return result('recall','单靠重排找不回来。它只能重新给已召回的候选打分。我会按原文编号查有效版本是否入库、切块是否完整、索引是否更新，再核对权限和过滤条件。确实无权就不返回；有权仍漏检，再比较查询改写、关键词和向量混合召回。固定一批有标准出处的问题，先验首轮召回率，再看最终引用是否正确。');
  }
}

function diagnosePractice(question,previous=[]){
  if(!question||question.length>420)return;
  const input=clean(question);
  // Never take excluded topics as live constraints. A clearly delimited
  // change of subject may stand alone; an ambiguous denial does not route.
  const negated=/^(?:我|这次|刚才|现在|这里|先|重点|并|咱们|我们){0,3}(?:不是(?:在|想|要)?(?:问|说|谈|讨论|指)|不问|别(?:讲|聊|说|谈)|不(?:聊|谈|讨论)|不要(?:聊|讲|谈|说))[^,。;?!]{1,60}([,。;?!]|而是)/u;
  const refocus=negated.test(input);
  const q=refocus?input.replace(negated,'').replace(/^(?:而是|其实)?(?:我(?:想|是|要)?问|我想知道|是问|问的?是)?/u,''):input;
  if(!q||/不是(?:在|想|要)?(?:问|说|谈|讨论|指)|不问|不用讲|别(?:讲|聊|说|谈)|不(?:聊|谈|讨论)|不要(?:聊|讲|谈|说)/u.test(q))return;
  if(personal.test(input)||guarded.test(input))return;
  const history=reset.test(input)||refocus?[]:previous.slice(-3).map(clean);
  const short=q.length<=64;
  const stale=/超时|昨天|缓存|旧值|过期|失败|挂了|不可用|延迟|查不到|不通|断网|没响应|降级|数据旧|出错/u;
  const verify=/怎么验|如何验|怎么测|如何测|如何评|怎么评|验收|测什么|怎么知道/u;
  const cache=/redis|缓存|ttl\b|key\b/u.test(q);
  if(cache && !/审批|支付|扣费|回调|检索|召回|不是.{0,4}缓存|排除.{0,6}缓存|不是.{0,6}过期/u.test(q) && /过期|到期|ttl/u.test(q) && /淘汰|驱逐|内存|没了|消失|被删|被踢|不见|evict|lru|lfu/u.test(q)){
    return result('expiry','不是一回事。TTL 过期看时间，键到期后读不到，实际清理由访问检查和定期扫描完成。内存淘汰看容量，Redis 达到内存上限时按配置策略选择键，没到期也可能被淘汰；noeviction 则不靠淘汰腾空间。排查时看 TTL、内存策略和过期、淘汰计数，再检查主动删除，不能单凭一次未命中下结论。');
  }
  const preceding=short && (stale.test(q)||verify.test(q)) && !/重排|召回|redis|审批|审核|回调|写入|退款|报错码|另一个|支付|重构|部署|网络|训练|取消|加密|表结构|重启|换个/u.test(q)
    ? recent(history,/规程|手册|规定|规则|只读|只能查|实时|动态|口述|录音|语音|转写|清单|同名|重名/u,stale) : '';
  const directRead=fullRead(q);
  if((directRead||fullRead(preceding)&&!/缓存穿透|缓存击穿|缓存雪崩|缓存策略|缓存原理|ttl|jwt|oauth|验证码|支付|购物车/u.test(q)) && !/不只读|不只查|不仅|还(?:要|需)写|允许直接|自动执行|允许代办|不需要实时|(?:不能|禁止|不许|不得|不支持|无法|不允许).{0,6}实时|只(?:能|允许)查文件/u.test(q)){
    const failure=!directRead&&stale.test(q)?'不能把旧值当成当前可用。':'第一版只提供查询，不代办预约、占用资源或写回。';
    return result('read',failure+'先核对权限、对象编号和查询时段；静态规则按生效版本查文件、附出处，实时可用状态从权威业务系统的只读接口取，标明查询时间。超时、过期或来源冲突就说当前状态待核，不拿缓存作承诺。用临时变更、无权访问和接口故障回放，对账同一时点的结果，检查状态准确率、过期误报和写入次数，写入必须为零。');
  }
  const detail=short && /日期|时间|同名|重名|编号|人工|待核|漏项|补齐|补全/u.test(q) && !/缓存|审批|下单|排期|接口|考勤|请假|系统时间|网络时间|时间复杂度/u.test(q)
    ? recent(history,speech,artifact) : '';
  if(fullExtract(q)||verify.test(q)&&fullExtract(preceding)||speech.test(detail)&&artifact.test(detail)&&
      (ambiguous.test(q)||incomplete.test(q)||fullExtract(detail)&&/补齐|补全|待核|人工/u.test(q))){
    return result('extract','第一版先做可回听的结构化草稿，人工确认后才交付。转写后逐条提取地点、对象、事项、时间，保留原句和录音位置。同名就用区域和唯一编号缩小范围，不唯一请人确认；日期缺失不猜当天，单独列入待核清单。拿另一批人工复核的记录逐项对照，检查漏项、同名错配、时间错误及该拦没拦的比例。');
  }
  const followApproval=(short||approve.test(q)) && resume.test(q) && !/缓存|检索|模型|向量|数据库|网络|账号|退款|订单|面试|文件|投递简历|页面|脚本|支付|扣费|转账|redis|重构|程序设计|查询|读取|语音|识别|系统日志|召回/u.test(q);
  const pointsBack=/通知|回调|邮件|寄信|再点|点了|点两次|重复点|重放|从原|断点|挂起|接着跑|恢复执行|重启后|重启以后|继续执行|继续跑|从哪|重试一次|重复发|^(?:那|这|还|可|怎么|可以|能|怎么办|如果|要是|又|还能|它|万一|再|呢|会|了|重试|恢复|继续|接着|重复|重启|一次|执行|吗|[?]){1,20}$/u.test(q);
  const approvalChain=followApproval&&pointsBack&&!/消息队列|消息系统|重复消费|二次排序|磁盘|进程池|客户端|队列堆积|数据一致性|排序|超时设置|定时任务/u.test(q)?recent(history,approve,/通知|恢复|接着|继续|重试|回调|确认|工作流|邮件/u):'';
  if(followApproval && (approve.test(q)||approve.test(approvalChain)) && !/取消|撤销|撤回|拒绝后|不需要审批|无需审批|跳过审批/u.test(q)){
    const duplicate=/重复|又.{0,4}次|重发|多发|点两次|多点|再点|二次|幂等/u.test(q);
    const intro=duplicate?'重复回调不能再触发一次通知。':'能接着跑，前提是暂停前已持久化检查点，不能只靠进程内存。';
    return result('resume',intro+'我会用唯一流程实例键定位持久化断点，核验审批人、申请版本和待审状态，原子地登记审批结果；同一回调再次到达就返回原结果。用原实例键带审批结果恢复，节点可能重放，所以通知用实例和动作组成幂等键，先查回执，状态不明先对账。用进程重启和重复回调验证只推进一次、只送达一次。');
  }
  const retrievalAnswer=retrievalPlan(q,history);
  if(retrievalAnswer)return retrievalAnswer;
  if(refocus){
    // Reuse the existing public explainer without the rejected subject.
    const direct=require('./technical-response.cjs').technicalResponse({question:q});
    if(direct?.answer)return result('refocus',direct.answer);
  }
}

module.exports={diagnosePractice};
