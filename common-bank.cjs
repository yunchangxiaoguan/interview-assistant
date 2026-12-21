'use strict';
const entries = require('./common-bank.json').map(entry => ({
  ...entry, source: entry.source ?? ('110 题高频重点版第 ' + entry.id + ' 题')
}));
// Learning cards are selectable reading material. Only public Q&A enters the answer index.
const catalog = [...entries, ...require('./practice-cards.json')];
const themes = require('./practice-themes.json');
const spokenForms = new Map();
const byQuestion = new Map(), byExactCase = new Map(), bySource = new Map();
const revision = 1;
// Index only public material once when the app opens. Synonyms help find evidence;
// a similarity score alone never authorizes quoting a whole answer.
const variants = [
  [/重排序|重新排序|精排序|精排|rerank(?:er|ing)?/gi,'重排'], [/混合搜索|混合查询|混合召回/gu,'混合检索'],
  [/全文检索|关键词搜索|关键词检索|关键字检索/gu,'词项检索'], [/向量搜索|语义检索|稠密检索/gu,'向量检索'],
  [/切块|拆块|切片|切分/gu,'分块'], [/分段重叠|overlap/gi,'重叠'],
  [/ocr/gi,'文字识别'], [/扫描版|扫描件|影印件/gu,'扫描'], [/元信息|metadata/gi,'元数据'],
  [/版本回退|退回旧版/gu,'回滚'], [/增量更新|局部更新/gu,'增量'], [/知识问答库|企业知识库/gu,'知识库'],
  [/工作流编排|workflow/gi,'工作流'], [/智能体|agents?\b/gi,'agent'],
  [/倒数排名融合/gu,'rrf'], [/交叉编码模型|cross[-_ ]?encoder/gi,'交叉编码器'],
  [/双塔模型|bi[-_ ]?encoder/gi,'双编码器'], [/checkpoint/gi,'检查点'], [/\bstate\b/gi,'状态'],
  [/\bmemory\b/gi,'记忆'], [/首字耗时|首字延时|首句耗时/gu,'首句延迟'],
  [/\bchunk\b/gi,'文档块'], [/黄金块|黄金片段|标准证据/gu,'黄金证据'],
  [/检索增强(?:生成)?/gu,'rag'], [/靠不住|不可信|不能信|不值得信任/gu,'不可靠'],
  [/答错|答不准|回答错误/gu,'出错'], [/抽字|抽取文本|提取文字/gu,'提取文本'],
  [/资料库|文档库/gu,'知识库'], [/搜不到|查不到|找不出|检索不到/gu,'找不到'],
  [/补上|补足|补齐/gu,'弥补'], [/短板/gu,'不足'],
  [/按(?:词(?:项)?|关键词|关键字)(?:找|搜)|词面匹配|字面匹配/gu,'词项检索'],
  [/按(?:语义|意思)(?:找|搜)|语义匹配/gu,'向量检索'],
  [/再排(?:序)?一(?:次|遍|轮)|再做一(?:次|遍|轮)排序|二次排序|重新排一(?:次|遍|轮)/gu,'重排'],
  [/粗筛|粗排/gu,'初筛']
];
function canonical(text) {
  let form=text.normalize('NFKC').toLowerCase();
  for(const [re,to] of variants) form=form.replace(re,to);
  return form;
}
function searchTerms(text) {
  const words=new Set();
  const subjects=canonical(text).replace(/为什么要|为什么|有没有|能不能|该不该|如何|怎么|怎样|啥|什么|哪些|为何|应该|一般|常见|具体|一下|请问|问题|这个|那个|咱们|能否|通常|如果|的话|其实|到底|首先|分别|情况|方式|是什么意思|需要|想问|这类|会不会/gu,' ');
  for(const [part] of subjects.matchAll(/[a-z0-9]+(?:[._+\-][a-z0-9]+)*|[\p{Script=Han}]+/gu)){
    if(/^[a-z0-9]/.test(part))words.add(part);
    else for(let i=1;i<part.length;i++)words.add(part.slice(i-1,i+1));
  }
  return words;
}
// These strict lookup entries are standalone technical explanations. They can
// support generation as evidence, but their registered wording is still the
// only way to quote them directly. Numerical exercises stay out of the index.
const standaloneReferences = new Set([261,342,343,344,345,346,347,348]);
const indexed = [], documentFrequency = new Map();
const preciseTopics=['事务锁','隔离级别','主从切换','主从复制','淘汰策略','过期策略','落库实现','达标线','轮换周期','证书链','留存率'];
const technicalAliases = [
  [/mysql|postgresql|主库|主数据/giu,'数据库'], [/redis\s*(?:对应)?(?:的)?键/giu,'redis缓存键'],
  [/删(?:除)?(?:对应的)?(?:缓存)?键|删缓存|删除缓存|清缓存/gu,'失效缓存'],
  [/副本|cache\b/giu,'缓存'],
  [/关联键|映射键/gu,'对应键'], [/顾客/gu,'客户'], [/左连接|左联接|left\s*join/giu,'左连接'],
  [/内连接|内联接|inner\s*join/giu,'内连接'],
  [/显卡|gpu/giu,'显卡'], [/显存不足|爆显存|oom/giu,'显存不足'],
  [/切过去|流量切换|切流/gu,'切换'], [/生成结果|生成缓存|回答缓存|答案缓存|缓存答案|旧答案/gu,'生成缓存'],
  [/没搜对|没搜到|没找着|没进.{0,4}名单/gu,'漏召回'], [/忠实度|忠实/gu,'忠实度'],
  [/正确性|算正确|事实正确/gu,'正确性'], [/写错|错了|读错|错字/gu,'错误'],
  [/核实|核验|核对/gu,'核验'], [/文字识别|识别结果/gu,'识别'],
  [/供应商|厂商/gu,'供应商'], [/收口|统一接口|抽象接口/gu,'适配'],
  [/图上|原图|图片|图中/gu,'图片'], [/转写|原话|录音/gu,'录音'],
  [/语义向量|文本向量|向量模型|embedding/giu,'embedding'],
  [/数据库客户端|数据库连接/gu,'数据库连接'], [/检查点|存档/gu,'检查点'],
  [/审批|审核/gu,'审批'], [/过时|过期/gu,'过期'], [/密钥|换钥/gu,'密钥'],
  [/老价格|旧价格|老值|旧值|老数据|旧数据|陈旧/gu,'旧数据'], [/限流|限频/gu,'限流'],
  [/第几个|第几名|名次|排名/gu,'排名'], [/达标线|验收线/gu,'达标线'],
  [/块大小|块长|段落多长|块长度/gu,'块长度'], [/重复的字|重叠量|重复一段/gu,'重叠'],
  [/词项检索|按字搜|关键词|精确词/gu,'关键词'], [/换个说法|同义|改述/gu,'同义'],
  [/输入长度|上下文长度/gu,'上下文长度'], [/成一批|组批|批处理|批大小/gu,'组批'],
  [/掉电|重启|重新启动/gu,'重启'], [/规则接住|规则命中|命中规则/gu,'规则命中'],
  [/退货|退款/gu,'退款'],
  [/图上的(?:某个)?角落|图中位置|图片区域|原图区域/gu,'图片区域'],
  [/对着图|回到原图/gu,'原图'], [/怎么引|证据引用/gu,'引用'],
  [/搜索名单|搜索榜单|检索排名/gu,'检索排名'], [/名次合|排名合|按排名合|按排名融合/gu,'rrf'],
  [/乘权重再加|分数加权|加权分数|原始分数加权/gu,'加权融合'],
  [/找回来|找回|搜回来/gu,'召回'], [/排第.{1,2}还是第.{1,2}|排序位置/gu,'排序位置'],
  [/拦在.{0,5}库外|挡在.{0,5}库外|入库门禁/gu,'入库门禁'],
  [/金额|关键数字/gu,'关键数字'], [/权限.{0,2}撤销|权限失效/gu,'权限撤销'],
  [/检查点.{0,3}持久化到数据库|持久化到数据库/gu,'落库实现'],
  [/参数错误|参数不合法|参数非法/gu,'参数非法'], [/两件事|多个诉求|多意图|两个意图/gu,'多意图']
];
function referenceTerms(text) {
  // Different cutoffs may share a reference, never a worked answer.
  let normalized=canonical(text).replace(/\b(hit|recall)@\d+\b/gi,'$1');
  for(const [pattern,value] of technicalAliases) normalized=normalized.replace(pattern,value);
  const terms=searchTerms(normalized);
  // A comparison at a specified cutoff is more specific than a general RAG
  // evaluation question. This is a retrieval feature, not a numeric answer.
  const cutoff=/\bhit\s*@\s*(\d+|k)\b/iu.exec(text);
  if(cutoff && /\brecall\s*@\s*(\d+|k)\b/iu.exec(text)?.[1].toLowerCase()===cutoff[1].toLowerCase()){
    terms.add('命中与召回同一截断');
  }
  // Preserve a few multi-word concepts which Chinese bigrams would otherwise
  // split apart (e.g. cache invalidation order versus database transactions).
  if(/数据库/u.test(normalized) && /redis|缓存/u.test(normalized) &&
    /(?:(?:先|更新|写入|提交|落).{0,12}数据库|数据库.{0,8}(?:先|更新|写入|提交)).{0,22}(?:删|失效|清)/u.test(normalized))terms.add('写库后失效缓存');
  for(const qualifier of preciseTopics)if(normalized.includes(qualifier))terms.add(qualifier);
  return terms;
}
// Terms from the subject of each source, used only to retrieve passages.
const subjectTerms = {
  1:'入库 流程 数据准备 在线提问 建索引 检索增强 全链路 文档从导入到问答',
  2:'外部知识 知识更新 模型幻觉 时效性 能力边界 检索增强 出错 仍然错误 错误类型 失败原因',
  4:'扫描图片 文字层 空白 乱码 文本抽取 图片型PDF 可复制',
  7:'分段 切碎 语义边界 长文 固定字数 固定长度 切分依据 标题 段落 上下文完整',
  9:'切块 两个相邻块 重复一段 跨段边界 滑动窗口 滑窗',
  10:'元信息 来源定位 页码 文档标识 附加属性 分片附带字段',
  12:'增量 文档改了一段 局部修改 重建索引 不全量重算 差异更新',
  14:'新旧索引切换 灰度 旧版 快照 回退 发布后撤回',
  18:'鉴权 隔离 访问控制 多租户 数据权限 越权',
  19:'找不到 召回为空 材料不足 不可靠的资料 缺证据 拒答 无依据 支撑回答 怎么回应',
  21:'词法 词面 字面匹配 语义相似 向量距离 词频',
  22:'关键词加向量 双路召回 多路召回 语义匹配 精确匹配 优势互补',
  23:'倒数排名 多路榜单 名次 排名融合 平滑常数 k值',
  25:'粗排 精排 初筛 二阶段 二次排序 重新打分',
  26:'分开编码 联合编码 双塔 交互建模 预计算 query document',
  27:'候选数量 检索多少条 上下文预算 topk topn 截断',
  33:'能力封装 自主决策 工具 技能 链 编排 概念边界',
  34:'确定性 固定流程 自主规划 动态决策 适用条件',
  39:'多智能体 共享状态 黑板 私有状态 数据串扰',
  43:'工具说明 参数约束 输入输出定义 函数签名 参数契约',
  44:'结构合法 格式正确 业务含义 数据验证 字段类型',
  45:'状态码 请求成功 回执 业务成功 接口成功 异步受理',
  51:'langchain langgraph 编排框架 适用场景 状态图',
  52:'langgraph 图中 节点间传递 公共状态 存哪些字段',
  53:'短期记忆 长期记忆 检查点 状态快照 运行时状态',
  55:'thread_id checkpoint_id 线程标识 快照编号 持久化',
  57:'恢复 重跑 重放 重试 副作用 重复执行 幂等 外部调用成功 宕机 网络中断 已执行 发过',
  61:'检索质量 生成质量 分阶段评估 召回效果 回答忠实 准确性',
  63:'黄金块 相关片段 命中一个 全部相关证据 命中率 召回率',
  70:'延迟慢 首token 首字 首句 响应慢 分段计时',
  228:'查单工具 工具白名单 订单归属 租户 ID 登录用户 请求身份 账号身份由服务端绑定 模型传参',
  261:'大模型应用评测 成功率门槛 验收线如何确定 成功率红线 业务验收 同一标准 一刀切 达到九成才能交付 九成是否通用 业务容错 基线 验收约定',
  366:'模型服务 访问密钥 API Key 不停服换钥 更换访问凭证 不停机 到期换新 无感轮替 只允许一把密钥 多实例切换 新旧凭证并行 旧密钥泄漏 紧急撤销'
};

// These passages sit next to easy-to-confuse topics. Require the purpose of
// the passage in addition to overlap in its source text.
const retrievalTopics = {
  1:[/rag|知识库|入库|建库|流程|全链路/u],
  2:[/rag/u, /出错|错误|局限|不足|幻觉|边界|解决|弥补/u],
  7:[/分块|拆成(?:小段|小块)|分段/u, /依据|原则|策略|边界|固定|长度|\d+字|段落|如何|怎么|怎样/u],
  9:[/分块|文档|相邻|重叠|跨段|重合/u],
  19:[/rag|知识库|召回|检索|资料|材料|证据/u, /不可靠|找不到|没(?:有.{0,6}(?:证据|依据|资料|材料)|找到|查到|搜到|召回|依据)|缺(?:少)?(?:证据|依据)|不足|不够|无依据|拒答/u],
  22:[/混合检索|词项检索|关键词通道/u, /混合检索|向量检索|向量通道/u, /混合检索|一(?:起|块)|结合|搭配|互补/u],
  18:[/权限|鉴权|授权|多租户|部门|访问控制|越权/u],
  23:[/rrf|倒数排名|排名融合|榜单.{0,8}名次/u],
  25:[/重排/u],
  26:[/编码器|双塔|分开编码|联合编码/u],
  34:[/agent/u, /工作流|固定|路径|步骤|流程|下一步/u],
  43:[/工具|函数调用/u, /schema|参数(?:的)?(?:定义|约束|结构)|输入输出|工具(?:说明|描述)|接口契约|函数签名/u],
  44:[/schema|json|pydantic|结构化|字段|格式|类型校验/u],
  45:[/200|状态码|业务回执|业务状态/u],
  52:[/langgraph/u, /状态|节点|字段/u],
  53:[/状态|检查点/u, /记忆/u],
  55:[/thread_id|checkpoint_id|线程.{0,8}(?:检查点|快照|标识|编号)/u],
  57:[/重试|恢复|重放|重跑|宕机|崩溃|中断|断了|重复执行/u, /幂等|防重|重复|副作用|已经.{0,12}(?:执行|发过|成功|扣款)|是否.{0,10}(?:成功|执行)|再(?:扣|发|执行)|结果未知/u],
  61:[/召回|检索/u, /生成|回答/u, /评估|评测|评价|质量|效果|分开/u],
  70:[/流式|首句|首字|首token|首块|第一句话/u, /延迟|耗时|计时|慢|等待|排查/u],
  228:[/工具|查单|查订单|订单查询/u,/归属|身份|用户id|租户id|越权|跨租户|隔离|别家|另一家|他人|别人的|其他(?:公司|租户)|授权/u],
  229:[/工具|白名单/u,/归属|身份|越权|跨租户|隔离|别家|另一家|他人|别人的|其他(?:公司|租户)|对象/u],
  234:[/harness|运行框架|运行时|脚手架/u],
  261:[/评测|评估|模型应用|成功率|准确率/u,/达标线|验收线|门槛|阈值|合格线|验收标准|才能交付|(?:成功率|准确率|验收)红线/u,
    /依据|(?:为什么|为何|为啥|怎么|如何|谁).{0,4}(?:定|设|选)|通用|都应该|都适用|统一|一刀切|同一(?:条|套|标准)/u],
  264:[/评测|评估|召回率|命中率|准确率|recall|hit@/u],
  294:[/资源|集群|配额|限流|限频|吞吐|并发|队列|拖垮|占满|抢占|挤占|词元|速率|过载/u],
  366:[/apikey|密钥|换钥|访问凭证/u,/轮换|轮替|换钥|换新|更换|停用|作废|切换|撤销|泄[漏露]|不停[服机]|一把.{0,4}密钥/u],
  238:[/rag|知识库/u,/流程|完整|从.{0,12}(?:文档|知识库|入库)|哪些步骤/u],
  248:[/重排/u],
  280:[/微调|prompt|rag/u],
  284:[/sft|dpo|监督微调|偏好(?:数据|优化|训练)/u],
  316:[/缓存|cache/u],
  336:[/语气|口吻|风格|员工.{0,12}客户/u],
  343:[/快照|检查点|恢复|langgraph|get_state/u],
  344:[/记忆|对话|助手|上下文|会话/u],
  209:[/agent/u],
  311:[/限流|限频|配额/u],
  327:[/离线/u,/线上/u],
  328:[/忠实|正确性|faithfulness/u],
  330:[/检索|搜索|召回/u,/排序|排第|排名|ndcg|map/u],
  113:[/意图|诉求|用户.{0,12}(?:需求|请求|想做|想办|想要)/u]
};

// Normalize interchangeable speech fillers without dropping constraints,
// numbers, negation, comparisons or the end of a compound question.
function spokenKey(text) {
  return canonical(text).replace(/^(?:那|请教一下|我想请教|能讲讲|你能说说|能说说)/u,'')
    .replace(/怎样|咋样|咋|如何/gu,'怎么').replace(/为啥|为何/gu,'为什么')
    .replace(/啥|哪一些/gu,m=>m==='啥'?'什么':'哪些')
    .replace(/有何区别|有啥区别|有什么差别|有什么不同/gu,'有什么区别')
    .replace(/(?:能不能|能否)(?:讲讲|说说)/gu,'').replace(/(?:呢|呀|啊)[？?。!！]*$/u,'')
    .replace(/[，,？?。！!、\s]+/gu,'');
}
function questionKey(text) {
  return text.normalize('NFKC').trim().toLowerCase()
    .replace(/^(?:(?:请问(?:一下)?|我想问一下|麻烦问一下)[,，、\s]*)+/u, '')
    .replace(/[?？!！。\s]+$/u, '')
    .replace(/[\s,，、?？]+/gu, '');
}
// In worked examples punctuation, case, and spacing can change the input data.
function exactCaseKey(text) {
  return text.normalize('NFC').trim().replace(/[?？。]+$/u, '');
}
for (const entry of entries) {
  const sourceId = 'common:' + entry.id;
  if (bySource.has(sourceId)) throw new Error('重复公共题号 ' + entry.id);
  bySource.set(sourceId, entry);
  const exactCase = entry.match === 'exact';
  const questions = exactCase ? byExactCase : byQuestion;
  const aliases = [];
  for (const question of [entry.question, ...entry.aliases]) {
    const key = exactCase ? exactCaseKey(question) : questionKey(question);
    if (questions.get(key) === entry) continue;
    if (questions.has(key)) throw new Error('公共题库问法重复 ' + question);
    questions.set(key, entry);
    if (question !== entry.question) aliases.push(question);
  }
  entry.aliases = aliases;
  if(!exactCase) for(const prompt of [entry.question,...aliases]){
    const form=spokenKey(prompt);
    if(form) spokenForms.set(form, spokenForms.has(form)&&spokenForms.get(form)!==entry ? null : entry);
  }
  if (exactCase && !standaloneReferences.has(entry.id)) continue;
  const prompts=[entry.question,...entry.aliases.filter(q=>q!==entry.spokenForm),subjectTerms[entry.id]||''].join(' ');
  const promptTerms=referenceTerms(prompts);
  const terms=referenceTerms(prompts+' '+entry.answer);
  for(const term of terms)documentFrequency.set(term,(documentFrequency.get(term)||0)+1);
  indexed.push({entry,terms,promptTerms});
}

// Generic wording such as “助手 / 步骤” must not turn one use case into another.
const requiredSubjects={
  111:[/多(?:个)?agent|多(?:个)?智能体|拆(?:分|成)|多个代理|协作|单体|多代理/u],
  118:[/部署|显存|推理服务|量化|vllm|gpu|上线模型|本地运行/u],
  258:[/图谱|graphrag|多跳|实体关系|图检索|图结构|知识图|图增强/u],
  271:[/fastapi|并发|sse|首句|延迟|首包|异步/u],
  310:[/图像|图片|截图|图表|图文|拍照|图上|原图|插图|示意图|照片/u],
  329:[/拒答|拒绝回答|无法回答|不回答|不该答|不应答|不作答|不能答|无答案|答不出|不确定|没有依据/u],
  341:[/改写|多查询|多路查询|扩写|query|重写|扩展查询|一问多搜/u],
};
const broadPromptWords=new Set(['助手','模型','agent','步骤','交给','输出','的回','回答','业务','用户','一个','系统','工具','项目','数据','结果']);
function relatedQuestions(question, disabledCommon) {
  if (/\bharness\b/iu.test(question) && /线束|接线|电缆|安全带|攀岩|\b(?:wiring|cable|climbing|seat[- ]belt)\b/iu.test(question)) return [];
  const terms=referenceTerms(question);
  const technical=[...terms].filter(t=>/^[a-z]/u.test(t) && !/^(?:id|url|api|token|rag|agent|json|pdf|http)$/u.test(t));
  if(technical.some(t=>!documentFrequency.has(t)))return [];
  const subject=canonical(question).replace(/\s+/gu,'');
  const businessMetric=metricFields(subject).length&&subject.match(/退款|扣款|支付|审批|下单|转账/u)?.[0];
  const qualifiers=preciseTopics.filter(term=>terms.has(term));
  const classifierMetric=/预测|分类|真正例|假正例|假负例/u.test(subject) &&
    /召回率|精确率|precision|recall/u.test(subject);
  const ranked=[];
  for(const {entry,terms:source,promptTerms} of indexed){
    if(disabledCommon?.has(entry.id))continue;
    if(businessMetric&&!promptTerms.has(businessMetric))continue;
    const gates=retrievalTopics[entry.id];
    if(gates&&!gates.every(anchor=>anchor.test(subject)))continue;
    if(classifierMetric && !/分类|预测|真正例|假正例|假负例/u.test(entry.question+' '+entry.answer))continue;
    const sameOperation=terms.has('写库后失效缓存') && promptTerms.has('写库后失效缓存');
    if(technical.length&&!sameOperation&&!technical.some(t=>promptTerms.has(t)))continue;
    // A question about the storage implementation needs a passage about that
    // implementation, not a summary which merely mentions durable checkpoints.
    if(qualifiers.some(term=>!source.has(term)))continue;
    let score=0, promptScore=0, promptHits=0, distinct=0;
    for(const term of terms){
      if(!source.has(term))continue;
      const frequency=documentFrequency.get(term);
      const weight=Math.log((indexed.length+1)/(frequency+1));
      if(promptTerms.has(term)){
        promptHits++;
        promptScore+=weight;
        if(frequency<=indexed.length/8)distinct++;
        score+=weight;
      }else score+=0.38*weight;
    }
    const named=technical.some(t=>t.length>=3&&promptTerms.has(t)&&documentFrequency.get(t)<=10);
    if((promptHits<2&&!named)||promptScore<3||(!distinct&&!gates))continue;
    // A long prompt with several aliases accumulates accidental hits more
    // easily. Discount it gently; retain useful discriminators in short titles.
    // Reward multiple independent discriminators, including a precise product
    // or algorithm name; incidental vocabulary in a long answer counts less.
    score+=distinct*0.9;
    if(sameOperation)score+=5;
    if(gates&&gates.length>=2&&distinct)score+=2;
    score/=1+Math.log1p(promptTerms.size/32)*0.24;
    ranked.push({entry,score,promptTerms});
  }
  // When a passage names every technology in a comparison, a passage about
  // just one of them cannot substitute a different comparison partner.
  const namedSubjects=technical.filter(term=>term.length>=3);
  const paired=namedSubjects.length>1?ranked.filter(item=>namedSubjects.every(t=>item.promptTerms.has(t))):[];
  const candidates=paired.length?paired:ranked;
  candidates.sort((a,b)=>b.score-a.score||a.entry.id-b.entry.id);
  if(!candidates.length)return [];
  const first=candidates[0];
  const anchors=[...terms].filter(term=>first.promptTerms.has(term));
  // Do not backfill with a lower-ranked unrelated passage after rejecting the best match.
  const applicable=item=>!requiredSubjects[item.entry.id]||requiredSubjects[item.entry.id].every(r=>r.test(subject));
  if(!applicable(first)||(!retrievalTopics[first.entry.id]&&anchors.every(t=>broadPromptWords.has(t))))return [];
  const rarest=Math.min(...anchors.map(term=>documentFrequency.get(term)));
  const defining=anchors.filter(term=>documentFrequency.get(term)<=rarest*1.5);
  // Secondary passages must address the same discriminating subject as the
  // first, not just words like model, answer or state in the same question.
  return candidates.filter(applicable).filter(item=>item===first || (item.score>=first.score*0.82 &&
    defining.some(term=>item.promptTerms.has(term)))).slice(0,3).map(item=>item.entry);
}
// These grammars consume the whole question. A trailing condition, version,
// negative, personal possessive or an extra subquestion takes the evidence path.
const equivalentIntents = [
  [1,/^rag(?:的)?(?:离线(?:建库|入库)?(?:和|与|到)(?:在线|线上)(?:问答|回答|检索)?|建库(?:和|与|到)问答)(?:的)?(?:完整|整体)?(?:流程|步骤|链路)(?:是什么|有哪些|怎么走|怎么跑|是怎样的)$/u],
  [2,/^(?:(?:用|做|加入|加上)(?:了)?)?(?:rag|检索增强(?:生成)?)(?:后|以后|之后)?(?:为什么|为何)(?:还|仍然)(?:可能|会|可能会)?(?:答错|回答错误|出错)$/u],
  [2,/^(?:哪(?:些|类)|什么(?:类型的)?)(?:错误|失误|问题)(?:用|做|加(?:上|入)?)(?:了)?(?:rag|检索增强(?:生成)?)(?:后|以后|之后)?(?:也|仍然)?(?:还|会|还会|仍会)(?:出现|发生)(?:原因是(?:什么|啥)|为什么|为何)?$/u],
  [4,/^(?:(?:拿到(?:一份|一个)|一份|一个)?(?:扫描(?:版|件)?|图片型)?pdf(?:该|要)?(?:怎么|如何|怎样)(?:判断|决定)(?:需不需要|要不要|是否(?:需要|做|用|走)?)(?:跑|用|做|走)?(?:ocr|文字识别)|(?:什么|哪些)(?:样的)?pdf(?:需要|要)(?:跑|用|做|走)?(?:ocr|文字识别))$/u],
  [7,/^(?:(?:rag|知识库)(?:的)?(?:文档)?|文档)(?:分块|切分|切块)(?:时)?(?:(?:依据|原则|策略)(?:是什么|有哪些|是啥)|(?:怎么|如何|怎样)(?:划分|选|定)(?:分块|切分|切块)?(?:策略|边界|规则)|(?:能不能|能否|是否可以|可以)(?:只|全部|都|一律)?按固定(?:长度|字数)(?:切|切分|分块)(?:吗|么)?)$/u],
  [19,/^(?:rag|知识库)(?:(?:中|里)?(?:检索|召回)(?:不到|不出)(?:可靠)?(?:证据|资料|材料)|(?:检索|召回)(?:的|到的)(?:资料|材料|证据)(?:不可靠|不够))(?:该|应该|应当)?(?:怎么办|怎么回答|如何回答|怎么处理|如何处理)$/u],
  [19,/^(?:找|查|搜|检索)(?:到的|出来的)(?:(?:一|几)(?:条|篇|段|份))?(?:资料|材料|证据)(?:都)?(?:不可靠|靠不住|不可信)(?:(?:这个|该)?(?:rag|知识库)(?:系统)?)?(?:该|应该|应当)?(?:怎么办|(?:怎么|如何)(?:继续|接着)?(?:答|回答|回应))$/u],
  [22,/^(?:(?:在)?(?:企业)?知识库(?:中|里)?|rag(?:中|里)?)?(?:(?:为什么|为何)(?:还|通常|常常)?(?:要|需要|用|使用|采用|选择|做){0,2}(?:混合检索|混合搜索|混合召回)|(?:混合检索|混合召回)(?:的)?(?:优势|作用|好处|优点)(?:是什么|有哪些|在哪里|是啥))$/u],
  [22,/^(?:(?:企业)?知识库|rag)?(?:已经|明明)?(?:有|用|用了)(?:了)?向量检索(?:以后|之后|后)?(?:为什么|为何|怎么)(?:还|又)(?:要|得|需要)(?:加|用|一起用)(?:一(?:路|条)|条)?关键词(?:检索|搜索|通道|召回)(?:一起(?:查|搜|用))?$/u],
  [25,/^(?:(?:完成|做完|做过|已经|初步|初次|初筛)?召回(?:了|以后|之后|后|完)?|检索(?:以后|之后|后))?(?:为什么|为何|为啥)(?:还|又)?(?:需要|要|有必要)?(?:再|做|使用|加|进行){0,2}(?:一(?:遍|次|层))?(?:重排(?:序)?|重新排序|reranker|rerank|精排)$/u],
  [25,/^(?:(?:召回|检索)(?:后|之后|以后))?(?:加|再做|再跑|多跑)?(?:一(?:次|层|遍))?(?:重排(?:序)?|reranker|rerank|精排)(?:的)?(?:目的|好处|作用|必要性)(?:是什么|在哪|在哪里|有哪些|是啥)$/u],
  [25,/^(?=.*(?:为什么|为何|为啥|有什么用$|是图什么$|的意义是什么$))(?:前面|之前|第一步)?已经(?:拿到|找出|搜出|召回|捞出|捞了)(?:了)?(?:(?:一|几)(?:批|条|个|篇))?候选(?:文档|结果|片段)?(?:为什么|为何|为啥)?(?:还)?(?:要|再|还要)(?:花时间)?(?:做|跑|加|进行)?(?:一(?:次|层|遍))?(?:重排(?:序)?|reranker|rerank|精排)(?:有什么用|是图什么|的意义是什么)?$/u],
  [9,/^(?:文档|知识库|rag)?(?:切块|切分|分块|切片)(?:时|中)?(?:为什么|为何)(?:要|需要)?(?:保留|加|设置|做)?(?:一点|部分|一些)?(?:重叠(?:内容|部分|区域)?|overlap)$/u],
  [10,/^(?:文档块|知识块|chunk|切出来的块|分块)(?:上|里|中)?(?:应该|需要|要)?(?:保留|记录|保存|存储|带上|带)(?:哪些|什么)(?:字段|元数据|元信息|信息)$/u],
  [12,/^(?:知识库|文档)(?:的)?(?:局部更新|增量更新)(?:时|后)?(?:如何|怎么|怎样)(?:做|更新|维护)(?:增量)?索引$/u],
  [18,/^(?:知识库|rag)?(?:检索|查询)(?:中|时)?(?:的)?(?:权限过滤|权限校验|鉴权)(?:应该|应当|要)?(?:放|做)?在(?:哪个环节|什么阶段|哪一步|检索前还是检索后)$/u],
  [21,/^(?:向量检索|稠密检索)(?:和|与|跟|对比)(?:稀疏检索|关键词检索|bm25)(?:(?:有)?(?:什么|啥|哪些)(?:不同|区别|差别)|(?:怎么|如何)区分)$/u],
  [23,/^(?:rrf|倒数排名融合)(?:的)?(?:分数|得分|公式|融合分数)?(?:是)?(?:如何|怎么|怎样)(?:算|计算|融合)(?:出来|的|排名)?$/u],
  [26,/^(?:双编码器|双塔(?:编码器|模型)?|bi-encoder)(?:跟|和|与)(?:交叉编码器|cross-encoder)(?:的)?(?:区别|差别)(?:是什么|在哪|在哪里|有哪些)$/u],
  [34,/^(?:什么(?:样的)?(?:场景|情况|条件|任务)|哪些(?:场景|任务))(?:下)?(?:适合|值得|需要|应该)(?:用|使用|选择)(?:agent|智能体)(?:而不是|而非)(?:固定)?工作流$/u],
  [43,/^(?:工具|函数调用)(?:的)?(?:描述(?:和|与))?(?:输入输出|入参和出参)(?:schema|结构|规范)(?:应当|应该)?(?:如何|怎么|怎样)(?:设计|定义|写)$/u],
  [44,/^(?:(?:模型(?:输出|返回)的)?json(?:已经)?(?:通过|符合)(?:了)?(?:pydantic|jsonschema|结构)(?:的)?(?:格式|校验|检查|约束)(?:了)?|(?:pydantic|jsonschema)(?:的)?校验通过(?:了)?)(?:这|它)?(?:(?:就)?(?:能|可以)(?:说明|表示|保证|代表)(?:业务(?:数据|值|含义)?(?:也)?(?:正确|有效|可信)|业务(?:上)?(?:也)?对)|(?:里面的?)?业务(?:数据|值)?(?:就)?(?:能|可以)(?:直接)?信)(?:了吗|吗|么)$/u],
  [45,/^(?:工具|接口|服务)?(?:返回|收到)(?:了)?(?:http)?200(?:状态码)?(?:就|就能|能)?(?:表示|说明|代表|证明|算)(?:业务|任务|工具)(?:已经)?(?:成功|完成)(?:了吗|了么|吗|么)$/u],
  [51,/^(?:langchain(?:跟|和|与)langgraph|langgraph(?:跟|和|与)langchain)(?:这两个(?:框架|库))?(?:的)?(?:区别|差别)(?:是什么|在哪|在哪里|有哪些)$/u],
  [52,/^langgraph(?:的|中|里)?(?:的)?(?:state|状态)(?:中|里)?(?:应该|应当|通常|一般|需要)?(?:保存|记录|存储|放|存)(?:什么|哪些(?:数据|信息|字段))$/u],
  [61,/^(?:做|要)?(?:rag|检索增强(?:生成)?)(?:的)?(?:评估|评测)(?:时)?(?:应该|该)?(?:如何|怎么|怎样)(?:分别|分开)(?:看|测|评估|评测)(?:检索|召回)(?:和|与|及)(?:回答|生成)(?:的)?(?:效果|质量)?$/u],
  [63,/^(?:多个(?:黄金|标准)(?:块|证据|chunk)(?:时|下)?)?(?:hit@5(?:和|与|跟)recall@5)(?:分别|各自)?(?:是)?(?:怎么|如何|怎样)(?:算|计算)(?:的)?$/u]
];

// Common spoken terms can stand in for the technical names. Keep the same
// whole-question requirement after substitution.
const spokenIntents = [
  [2,/^(?:接上|加入|引入|用上|用了?)?rag(?:能|可以)(?:弥补|解决)(?:模型(?:的)?)?(?:哪些|什么)(?:不足|问题)(?:还|又)?有(?:哪些|什么)(?:不足|问题)?(?:补不了|弥补不了|解决不了|无法弥补|不能解决)$/u],
  [4,/^(?:拿到|收到)?(?:一份|一个)?pdf(?:什么(?:情况|条件)(?:下)?|什么时候)(?:该|适合|要|需要)(?:用|做|跑|走)文字识别$/u],
  [19,/^(?:rag(?:系统)?|知识库)(?:里|中)?找不到(?:(?:可靠|足够)?(?:的)?(?:证据|资料|材料)|(?:能|可以|足以|足够)(?:支持|支撑)(?:回答|答案)(?:的)?(?:证据|资料|内容))(?:该|应该|应当)?(?:怎么办|如何回答|怎么回答|怎么回复|怎么处理)$/u],
  [22,/^(?:检索(?:时|的时候))?(?:为什么|为何|为啥)(?:需要|会|要)?(?:把|将)?(?:词项检索(?:和|与|跟)向量检索|向量检索(?:和|与|跟)词项检索)(?:放到|放在|搭到|合在)?(?:一起(?:做|用|查|搜)?|结合起来|搭配使用)$/u],
  [25,/^(?:初筛|召回|检索)(?:(?:拿到|挑出|留下|找到|筛出)(?:(?:一|几)(?:批|条|个|篇))?候选(?:结果|文档|片段)?)?(?:后|之后|以后)(?:重排)(?:的)?(?:图什么|有什么用|有什么作用|必要性是什么|目的是什么)$/u],
  [44,/^(?:模型(?:的)?)?输出(?:已经|刚刚)?(?:通过|过)(?:了)?(?:jsonschema|pydantic)(?:的)?校验(?:就)?(?:能|可以)(?:说明|保证|确认)(?:什么|哪些(?:事|内容|方面))$/u]
];

// Compose entire questions from typed phrases. A scenario is accepted only
// with its matching action or comparison. Do not remove free-text prefixes,
// negations or unknown qualifiers to make a question fit.
function whole(...phrases) {
  return new RegExp('^' + phrases.map(re => '(?:' + re.source + ')').join('') + '$', 'u');
}
const compare = /(?:这两个(?:指标|方法|模型)?)?(?:的)?(?:有(?:什么|哪些|啥)(?:不同|区别|差别|差异)|(?:区别|差别|差异)(?:在哪儿?|在哪里|是什么|有哪些)|怎么区分|有何不同)/u;
const searchPair = /(?:bm25|稀疏检索|关键词(?:检索|召回|搜索))(?:跟|与|和|、)(?:向量|稠密|语义)(?:检索|召回|搜索)|(?:向量|稠密|语义)(?:检索|召回|搜索)(?:跟|与|和|、)(?:bm25|稀疏检索|关键词(?:检索|召回|搜索))/u;
const dual = /双塔(?:模型|编码器)?|双编码器|bi-?encoder/u;
const cross = /交叉编码器|cross-?encoder/u;
const workflow = /(?:固定|传统)?(?:工作流|流程|workflow)/u;
const agent = /智能体|agent/u;
const retries = [
  [/发券/u, /(?:(?:这张)?券(?:是不是|是否)?(?:已经)?发过|(?:是否|有没有|是不是)(?:已经)?发过券)/u],
  [/扣款/u, /(?:是否|有没有|是不是)(?:已经)?(?:扣过款|扣款成功)/u],
  [/支付/u, /(?:是否|有没有|是不是)(?:已经)?支付成功/u],
  [/下单/u, /(?:是否|有没有|是不是)(?:已经)?下过单/u]
];
const naturalIntents = [
  [1,whole(/(?:(?:rag|检索增强生成|知识库)(?:的)?(?:(?:资料|文件|文档)(?:都)?(?:还)?没入库(?:呢)?)?)?/u,
    /从(?:拿到|收到|导入|上传)?(?:一份)?(?:文档|文件|资料)(?:入库|导入)?(?:开始)?/u,
    /(?:一直)?到(?:用户(?:拿到|收到|看到))?(?:(?:带|有)引用的)?(?:答案|回答|生成答案|生成回答)(?:(?:中|里)?(?:附上|带上?|给出)引用)?/u,
    /(?:rag|中间|整个过程)?(?:具体|一共)?(?:需要|要|会)?(?:经过|经历|走|分成|有)(?:哪些|哪几)(?:个)?(?:步|步骤|阶段|环节)/u)],
  [4,whole(/(?:知识库(?:里|中)?)?(?:有|拿到|收到)?(?:一批|一份|一个)?(?:扫描版?)?pdf/u,
    /(?:(?:里面|里|中)?(?:的)?(?:文字|文本)?(?:拖动?鼠标)?(?:基本|完全)?(?:选不中|选不了|无法选中|没法选中|复制不了|无法复制|不能复制|复制不出)(?:文字|文本|字)?)?/u,
    /(?:入库(?:的)?(?:时候|时|前))?怎么(?:判断|决定|确定)(?:要不要|需不需要|是否需要|是否要)(?:走|跑|做|用|使用)?(?:ocr|文字识别)/u)],
  [7,whole(/(?:rag|知识库)?(?:文档)?(?:切块|切片|切分|分块)(?:时|的时候)?/u,
    /(?:应该|该|要)?(?:按照?什么(?:依据|原则|标准)|怎么)(?:确定|划定|选择|定)(?:切分|分块)?(?:的)?边界/u)],
  [10,whole(/(?:为了?(?:回溯|定位|追溯|回到)(?:到)?(?:原文|来源|出处))?/u,
    /(?:每个|每一?段|切好的)?(?:文档块|知识块|(?:知识|文档)片段|chunk)(?:旁边|上|里|中)?(?:的)?(?:metadata|元数据|元信息)?/u,
    /(?:至少|还)?(?:需要|应该|应|要|得)?(?:保留|保存|记录|存储|带上|留|存|带)(?:哪些|什么|哪些必要的)(?:元数据|元信息|字段|附加信息)/u,
    /(?:(?:才能|方便|用来)(?:在)?(?:回答时|回答中|答案里)?(?:点回|回溯|追溯|定位|回到)(?:到)?(?:原文|出处|来源))?/u)],
  [12,whole(/(?:知识库(?:里|中)?的?|知识)?(?:文档|文件|原文)(?:只)?(?:修改|更新|改动|改)了(?:几行|一小?段|一部分|一小部分)(?:以后|后|时)?/u,
    /(?:(?:向量)?索引怎么(?:做)?(?:局部|增量)?更新|怎么(?:局部|增量)?更新(?:向量)?索引)/u,
    /(?:(?:才能|来|才)?(?:避免|防止|不会)(?:(?:同时|一起)?(?:搜出|搜到|查到|检索到|混入))?(?:两(?:个|种)?版本|新旧(?:两版|版本))(?:同时|一起)?(?:出现|被搜到|被召回|混在一起)?)?/u)],
  [21,whole(searchPair,compare)],
  [21,whole(searchPair,/(?:该|应该)?怎么(?:选|选择|取舍)/u)],
  [21,whole(/(?:(?:一边|一类|一方面)(?:是|要)?(?:搜|查|找)(?:合同编号|产品型号|错误码|订单号|编号)(?:另)?(?:一边|一类|一方面)(?:是|要)?(?:换个说法|换种说法|用同义词)(?:问|查询|找)(?:同一条规定|同一个问题|同一件事))/u,
    searchPair,/(?:各自|分别|各)(?:适合|对应)(?:哪边|哪种|哪个|哪类)/u)],
  [21,whole(searchPair,/(?:各自|分别|各)?(?:更)?适合(?:什么|哪些|哪种|哪类)(?:样|类型)?(?:的)?(?:问题|查询|场景|检索任务)/u)],
  [22,whole(/(?:rag|知识库)?为什么(?:需要|要)?(?:把|将)?/u,searchPair,
    /(?:结合起来|结合使用|搭配使用|一起用|同时用|放在一起|一起使用|混合使用)/u)],
  [23,whole(/(?:不同|两|各)(?:路|个?通道|个?检索器)(?:的)?(?:得分|分值|分数)(?:根本|完全)?(?:不在(?:一个|同一)(?:量级|尺度)|不可比|没法直接比较|量纲不同|差异很大)/u,
    /(?:用)?(?:rrf|倒数排名融合)(?:融合)?(?:时|的时候)?怎么(?:对齐|合并|融合|排序|计算)(?:结果|排名|名次|得分|分数)?/u)],
  [25,whole(/(?:初次|第一轮)?(?:检索|召回|粗排)(?:已经|都)?(?:有了?|拿到|找到|给出)(?:了)?(?:一批)?候选(?:文档|结果|片段)?(?:了)?/u,
    /为什么还(?:需要|要|得)(?:再|做|加)?(?:一次|一轮)?(?:重排序?|精排|rerank(?:er)?)/u)],
  [25,whole(/(?:检索|召回|粗排)(?:后|之后|以后)(?:再|再做|加)?(?:一次|一轮)?(?:重排序?|精排|rerank(?:er)?)/u,
    /有(?:什么|哪些|啥)(?:好处|作用|必要|意义|用)/u)],
  [26,whole(dual,/和|与|跟/u,cross,compare)],
  [26,whole(cross,/和|与|跟/u,dual,compare)],
  [26,whole(dual,/(?:能|可以)(?:先|提前|预先|离线|预)(?:把文档(?:算好|存好)向量|(?:算好|算出|算|计算|存好)文档向量)/u,
    cross,/为什么(?:做不到|不行|不能(?:也|照样|一样)?(?:这么做|这样做|(?:先|提前|预先|离线|预)?(?:算完|算好|计算|算)(?:文档向量)?))/u)],
  [34,whole(workflow,/和|与|跟|还是/u,agent,/(?:应该|该|要)?怎么(?:选|取舍|选择)/u)],
  [34,whole(agent,/和|与|跟|还是/u,workflow,/(?:应该|该|要)?怎么(?:选|取舍|选择)/u)],
  [34,whole(agent,/和|与|跟/u,workflow,compare)],
  [34,whole(workflow,/和|与|跟/u,agent,compare)],
  [34,whole(/(?:(?:有个|一个)?(?:审批|业务|审批业务|任务)(?:的)?(?:顺序|步骤|流程|路径)(?:基本|比较|很)?(?:固定|稳定|不会变|不变|明确))?/u,
    /(?:什么时候|什么情况下|哪些场景下)(?:才)?(?:有必要|值得|需要|应该)(?:把|将)?/u,workflow,/(?:替换为|改成|改为|换成|换为|升级为)/u,agent)],
  [43,whole(/怎么(?:设计|定义|写)(?:工具|函数调用)(?:的)?(?:输入参数|参数|入参)(?:的)?/u,
    /(?:类型和必填项|类型与可选值|约束|schema|结构|定义)/u)],
  [45,whole(/(?:工具|接口|服务|请求)(?:返回|响应|状态码|返回码)(?:了|是|为)?(?:http)?200/u,
    /(?:但是|可是|但)?(?:响应体|业务状态|返回体|业务结果|回执)(?:却)?(?:显示|提示|说|是|为|写着)?(?:业务|操作|任务|工单创建|订单创建)?(?:失败|未完成|没有成功)/u,
    /(?:(?:这个|这次)?(?:agent|智能体|工具调用|操作|任务))?(?:还|就)?(?:应该|该|能|可以)(?:直接)?(?:把它|把这次调用)?(?:当作?|算作?|视为)(?:业务)?成功(?:吗|么)/u)],
  [52,whole(/(?:用|使用)?langgraph(?:时|里|中)?(?:哪些|什么)(?:字段|信息|数据)/u,
    /(?:应该|可以|需要|适合|应当|要)(?:放在|放进|存到|写进|保存在)(?:共享)?(?:state|状态)(?:中|里)?/u)],
  ...retries.map(([action,receipt])=>[57,whole(/(?:一次|一笔)?/u,action,
    /(?:请求|操作)?(?:时|后)?(?:网络|连接)?(?:断了|断开了?|中断了?|超时了?)/u,
    /(?:重试|再次提交|重新请求)(?:之)?前(?:服务端?|系统)?(?:凭什么|怎么)(?:判断|确认|知道|核实)/u,receipt,/了?/u)]),
  [61,whole(/(?:rag|知识库|检索问答系统)(?:的)?(?:检索|召回)(?:和|与|跟)(?:生成|回答)(?:的)?(?:效果|质量)?/u,
    /(?:应该|该|要)?怎么(?:分别|分开)(?:评测|评估|测|评价)/u)],
  [61,whole(/(?:rag|知识库|检索问答系统)(?:评测|评估|排查)?(?:时)?怎么(?:区分|分辨|辨别)/u,
    /(?:召回|检索)(?:的)?问题(?:和|与|跟)(?:生成|回答)(?:的)?问题/u)],
  [61,whole(/(?:客户说|用户说|评估|评测)?(?:知识库|rag|检索问答系统)(?:的)?(?:答错了?|回答(?:不靠谱|错误|不准确|有误)|答案(?:不对|有问题))?/u,
    /(?:评测|评估|排查)?(?:时)?怎么(?:把|将)?(?:检索|召回)(?:阶段|环节)?(?:的)?问题(?:和|与|跟)(?:回答|生成)(?:阶段|环节)?(?:的)?问题(?:分开|分别|拆开)(?:看|测|评估|评测|定位|排查)/u)],
  [61,whole(/(?:知识库|rag|检索问答系统)(?:答错了?|回答(?:错误|不可靠|不准确)|答案不对)/u,
    /怎么(?:判断|区分|分辨|定位)(?:到底)?是(?:检索|召回)(?:阶段|环节)?(?:出了?问题|出错了?|没找对资料)还是(?:生成|模型)(?:阶段|环节)?(?:出了?问题|出错了?|没答好)/u)],
  [328,whole(/(?:回答|答案)?(?:的)?(?:正确性(?:和|与|跟)忠实度|忠实度(?:和|与|跟)正确性)/u,compare)],
  [330,whole(/(?:检索|召回阶段)?(?:(?:已经|都)(?:有了?|看了?|统计了?|算了?)召回率(?:了)?|(?:计算|统计)召回率(?:之后|以后|后))/u,
    /为什么还(?:要|需要|得)(?:看|计算|统计|关注)(?:(?:ndcg|map|ndcg(?:和|或)map)(?:(?:这类|这些)?(?:排序指标|排名指标))?|排序指标|排名指标)/u)]
];
// Short oral questions often move the verb before the subject. Require every
// semantic role and account for every remaining word. The shared vocabulary
// deliberately excludes negation, universal claims, conditions and numbers.
const particles = /请问|请教|具体|通常|一般|到底|究竟|分别|各自|应该|需要|可以|能否|哪些|哪个|什么|哪里|哪儿|怎么|为什么|一下|时候|里面|这个|这些|那么|这两种|两者|两种|是否|是在|还是|应当|的话|比较|之间|对于|来说|除了|以及|已经|现在|主要|才|还|该|得|就|呢|吗|么|呀|吧|啊|也|都|了|会|要|能|是|有|把|将|与|和|跟|或|及|用|在|对|给|从|到|时|中|里|前|后|的|来|再|为|各|起|做|让|\s/gu;
const distinction = /区别|不同|差别|差异|区分|对比|比较|一回事|一样|适合|适用|擅长|怎么选|取舍|各自.*用|分别.*用/u;
const purpose = /为什么|好处|优势|收益|价值|意义|目的|作用|必要|什么用|解决什么|图什么/u;
const wordScopes = [
  [1,[/rag|知识库/u,/建库|入库|索引|离线|上传|导入/u,/在线|线上|问答|回答|生成|答案/u,/步骤|流程|环节|阶段|链路|过程|怎么走/u],
    /rag|知识库|系统|问答|离线|在线|线上|建库|入库|建立?索引|索引|导入|上传|拿到|文档|文件|资料|用户|提问|查询|检索|生成|模型|答案|回答|引用|问题|端到端|整个|整体|整条|完整|全链路|链路|流程|步骤|环节|阶段|过程|经历|经过|包括|包含|分成|哪几步|哪几个|走|跑|串起来/gu],
  [2,[/rag|外部知识库/u,/为什么|什么原因|哪些问题/u,/幻觉|出错|错误|局限/u],
    /rag|外部知识库|知识库|大模型|模型|引入|接入|接上|接|加上|加入|加|使用|采用|之后|以后|依然|仍然|仍|可能|出现|产生|回答|出错|错误|幻觉|问题|局限性?|原因/gu],
  [4,[/pdf/u,/文字识别/u,/判断|决定|区分|选择|什么情况|什么时候|哪些页|要不要|还是/u],
    /pdf|知识库|文档|扫描|图片|页面|哪些页|文字识别|文字层|文本层|文本抽取|提取文本|提取文字|直接|解析|文字|文本|入库|处理|判断|决定|区分|选择|使用|采用|情况|要不要|切换|走|跑/gu],
  [7,[/分块|切成小段|切成小块/u,/资料|文档|长文|知识库|rag|文章/u,/怎么|依据|原则|标准|按什么/u],
    /rag|知识库|长文档|文档|长文章|文章|长文|文本|资料|内容|入库|准备|用于检索|供人检索|一篇|一份|分块|切成小段|切成小块|切割|划分|边界|策略|依据|方案|原则|规则|标准|按照?|确定|设计|选择|划|切|定|分/gu],
  [10,[/文档块|知识块|片段|分块|切出来|切好/u,/元数据|信息|字段|属性/u,/存|留|记|带|包含|附|放|加/u],
    /rag|知识库|文档块|知识块|文档|资料|知识|片段|分块|每一?块|每一?段|切出来|切好|正文|文本|内容|之外|以外|入库|索引|元数据|附加|额外|信息|字段|属性|保存|存储|保留|记录|记下|带上|包含|附带|放入|加上|存|留|带|放|上/gu],
  [12,[/知识库|文档|文件|原文/u,/修改|改动|更新|变化|改变|改了/u,/增量|只更新|只重算|局部/u,/索引|向量|分块|块|片段/u],
    /知识库|文档|文件|原文|增量|一份|入库|又|几行|局部|分块|片段|块|内容|部分|一小段|一段|发生|变化|变动|改动|修改|改变|改了|只更新|只重算|更新|重新计算|维护|建立|索引|向量|受影响|实现/gu],
  [19,[/rag|知识库|检索|召回/u,/找不到|没找到|没搜到|没查到|没检索到|没有|不足|不够|不可靠/u,/怎么(?:办|答|回|处理|应对|做)/u],
    /rag|知识库|问答|系统|助手|模型|检索|召回|找不到|没找到|没搜到|没查到|没检索到|没有|不足|不够|不可靠|可靠|相关|足够|可信|支持|证据|材料|资料|内容|依据|文档|结果|片段|用户|这时|此时|问题|处理|应对|回答|回复|回应|作答|答|办/gu],
  [21,[/向量检索/u,/词项检索|稀疏检索|bm25/u,distinction],
    /rag|知识库|向量检索|词项检索|稀疏检索|bm25|匹配方式|问法|区别|差别|差异|区分|不同|对比|适合|适用|擅长|取舍|场景|情况|哪类|哪种|问题|查询|检索|搜索|类型|表达|更|选|于|找/gu],
  [22,[/混合检索|词项检索|bm25/u,/混合检索|向量检索/u,/混合检索|配合|搭配|一起|结合|同时|互补|加上|又用/u,purpose],
    /rag|知识库|企业内部|公司内部|查资料|搜资料|混合检索|词项检索|向量检索|bm25|配合|搭配|一起|结合起来|结合|使用|采用|同时|互补|加上|引入|又用|带来|好处|优势|收益|价值|意义|目的|作用|必要|解决|问题/gu],
  [23,[/rrf/u,/排名|名次|得分|分数|打分|公式/u,/怎么|什么|哪些/u],
    /rrf|作用|各路|写出|式子|说说|解释|差距|影响|平滑常数|常数|k|多路|两路|不同|通道|检索|召回|候选|结果|文档|榜单|列表|排名|名次|得分|分数|打分|公式|融合|合并|合成|一个|最终|总分|计算|算出|算|换算成|转成|根据|按/gu],
  [25,[/重排/u,/检索|召回|候选|初筛/u,purpose],
    /rag|知识库|第一轮|明明|后面|随后|初次|初筛|初步|向量检索|检索|召回|候选|结果|文档|片段|排好序|排序|顺序|排名|重排|之后|以后|已经|增加|加上|使用|进行|引入|多做|再加|一次|一轮|一遍|一层|一步|好处|优势|收益|价值|意义|目的|作用|必要|解决|问题|图|加|跑/gu],
  [26,[/双塔|双编码器/u,/交叉编码器/u,distinction],
    /双塔|双编码器|交叉编码器|文本匹配|匹配方式|特点|上|模型|编码|差别|差异|区别|不同|区分|对比|适合|适用|取舍|场景|情况|任务|阶段|检索|召回|重排|更|选|于/gu],
  [34,[/agent/u,/工作流|固定流程/u,/适合|值得|什么情况|什么时候|哪些场景|怎么判断|怎么选|取舍|区别|区分/u],
    /agent|拿到|一个|自主决策|按|跑|固定流程|工作流|固定|传统|规则|流程|执行|交给|使用|采用|选择|决定|判断|或者|适合|值得|哪种|哪类|情况|场景|任务|业务|更|下|选|取舍|区别|区分/gu],
  [43,[/工具|函数调用/u,/schema|输入|输出|入参|参数|描述/u,/设计|定义|写|包含|约束|说明/u],
    /agent|大模型|模型|调用|工具|函数|接口|输入|输出|入参|出参|参数|返回值|schema|描述|说明|结构|字段|必填项|类型|可选值|设计|定义|写|包含|约束|内容|信息/gu],
  [44,[/json|pydantic|结构化输出/u,/(?:格式正确|合法|校验通过|通过.*校验|符合.*格式).*(?:业务|事实)/u,/代表|保证|等于|说明|意味|就能/u],
    /json|schema|pydantic|结构化输出|大模型|模型|输出|返回|格式|正确|合法|校验|通过|符合|结构|字段|类型|代表|保证|等于|说明|意味着|业务|逻辑|数据|事实|内容|结果|有效|可信|成立|对/gu],
  [45,[/(?:http200|返回200|状态码200).*(?:算|代表|说明|保证|等于|意味|判断|认定).*(?:业务|任务|操作).*(?:成功|办成|完成)/u],
    /agent|工具|调用|接口|服务|请求|返回|响应|凭|状态码|拿到|收到|http200|200|业务|任务|操作|执行|成功|办成|完成|算作|算|代表|说明|保证|等于|意味着|判断|认定|直接|真正|真的/gu],
  [52,[/langgraph/u,/状态|state/u,/存|放|保存|记录|包含|维护/u,/哪些|什么/u],
    /langgraph|搭建|搭|图|流程|节点|共享|公共|状态|state|保存|存储|存放|放入|放进|存|放|记录|包含|维护|数据|内容|信息|字段|适合|通常/gu],
  [57,[/工具|扣款|发券/u,/重试|重放|重跑|恢复/u,/避免|防止|防范|保证.*不重复/u,/重复|两次|二次/u],
    /agent|工作流|流程|系统|任务|检查点|故障|重试|重放|重跑|恢复|避免|防止|防范|保证|不重复|重复|两次|二次|外部|工具|副作用|执行|调用|成功|操作|扣款|发券|被/gu],
  [61,[/rag|知识库|检索问答/u,/召回|检索/u,/生成|回答|答案/u,/分别|单独|分开|分层|拆开/u,/评价|评测|评估|看|衡量|测量|考察/u],
    /rag|知识库|问答|系统|召回|检索|生成|回答|答案|想给|想|一份看|打两份分|打分|测|质量|效果|环节|阶段|部分|两部分|单独|分开|分层|拆开|评价|评测|评估|看|衡量|测量|考察/gu],
  [328,[/忠实度/u,/正确性/u,distinction],/回答|答案|事实|忠实度|正确性|指标|区别|差别|差异|一回事|一样|不同|区分/gu]
];
// Translate descriptions of operations into the same words used in the
// scopes above. Keep this separate from the index and from registered
// aliases: "查资料" alone is never enough to authorize a whole answer.
const spokenPhrases = [
  // Conversational names for operations, confined to the answer scopes.
  // Preserve numbers, negations, project ownership and the order of events.
  [/(?:稠密|向量|语义|dense)(?:召回|搜索|检索)/gu,'向量检索'],
  [/(?:稀疏|sparse)(?:召回|搜索|检索)/gu,'稀疏检索'],
  [/双塔编码器?|双塔结构/gu,'双编码器'],
  [/交叉编码(?!器)/gu,'交叉编码器'],
  [/(?:差|差别|区别|差异)(?:主要)?在哪(?:里|儿)?(?:些方面)?$|有何(?:差别|区别|差异)$|有什么不一样$/gu,'有什么区别'],
  [/^(?:往|向)知识库(?:里|中)?(?:放入?|加入?|存入?|导入)(?=文档|资料|文章)/u,'知识库入库'],
  [/(?:在)?哪(?:里|儿)(?:断开|切开|切一刀)(?:比较|最)?(?:合适|合理)?$/u,'怎么确定分块边界'],
  [/(?:一小处|一小部分|一小块)/gu,'局部'],
  [/跟着(?:做)?(?:局部|增量)?刷新/gu,'增量更新'],
  [/^(?:咱们|咱)(?:来)?(?:聊聊|说说|讲讲)?/u,''],
  [/(?:工具|接口)(?:回了|返回了|返回的是|响应了)(?=http200|200)/gu,'工具返回'],
  [/事儿|这件事情|这笔业务/gu,'任务'],
  [/(?:算分|算出分值|算得分)/gu,'计算得分'],
  [/(?:参数)?k(?:是用来)?管什么(?:的)?/gu,'k有什么作用'],
  [/出入参|输入输出参数|输入输出格式/gu,'输入输出'],
  [/功能说明|用途说明/gu,'描述'],
  [/一块一块|一段一段/gu,'一块块'],
  [/原文(?=还|你|需要|要|给|以外|之外)/gu,'正文'],
  [/(?:一般|通常)?(?:装|放|存)(?:点|些)什么/gu,'存哪些内容'],
  [/(?:写入|保存|存下|存)(?:了)?检查点/gu,'保存检查点'],
  [/^(?:用上|上了)(?=rag)/u,'接入'],
  [/(?:资料|文档)(?:检索|搜索|查询)/gu,'查资料'],
  [/(?:关键词|关键字|词项)(?:检索)?(?:与|跟|和|加上)(?:向量|语义)(?:检索)?(?:两路)?(?:都)?(?:接上|搭配|结合|混用|同时用|一起用)/gu,'混合检索'],
  [/经常(?:能)?看到有人|这样一起查/gu,'使用'],
  [/串起(?:一批|多个|各个)节点/gu,'搭建流程'],
  [/(?:总得)?(?:有些)?(?:数据|信息)从(?:前一|上一)步(?:带|传)到(?:后一|下一)步/gu,'共享信息'],
  [/准备往库里存|往库里存|存到库里/gu,'保存'],
  [/(?:你)?(?:还)?打算给它/gu,'还要'],
  [/除了每一?块的正文/gu,'除了正文'],
  [/给rag打分/gu,'评估rag'],
  [/(?:和|与)拿到(?:这些)?资料(?:以后|之后)(?=答得|回答得)/gu,'和'],
  [/这两(?:块|部分|段)(?:你)?会各怎么测/gu,'怎么评估'],
  [/^我看(?=检索|召回)/u,''],
  [/(检索|召回)(?:那|这)一步(?:捞|找|查|搜)回来(?:的)?/gu,'$1'],
  [/本来就是排好序/gu,'已经排好序'],
  [/(?:你说)?后面再加(?:一)?个重排/gu,'再加重排'],
  [/费这道工夫是为什么/gu,'为什么'],
  [/(?:自己|自主)(?:安排|规划|决定)(?:执行)?步骤/gu,'自主决策'],
  [/预先定好的流程/gu,'固定流程'],
  [/能补哪些不足/gu,'能解决哪些问题'],
  [/又有哪些补不了/gu,'又有哪些不足弥补不了'],
  [/(?:用户|有人|客户)(?:来)?(?:发问|提问|问)(?:之|以)?前/gu,'离线'],
  [/(?:用户|有人|客户)(?:来)?(?:发问|提问|问)(?:之|以)?后/gu,'在线'],
  [/建成库|建好库|建起索引/gu,'建库'],
  [/答复|回复用户/gu,'回答'],
  [/按(?:先后)?顺序(?:讲|说|梳理)(?:一下|一遍流程|一遍)/gu,'流程'],
  [/在线怎么(?:一路)?(?:生成|给出)(?=回答|答案)/gu,'在线生成流程'],
  [/(?:拿到|处理|收到|有)(?:了)?(?:一份|一个)(?=pdf)/gu,'处理'],
  [/(?:看|检查)(?:什么|哪些)(?:迹象|特征|信号|条件)来(?:判断|决定|选择)/gu,'怎么判断'],
  [/(?:每一?块|每一?段)(?:的)?(?:起止位置|起点和终点|起止点|从哪(?:儿|里)?开始到哪(?:儿|里)?结束)/gu,'分块边界'],
  [/(?:切|分|拆)(?:成|为)(?:一块块|一段段|一小块一小块|若干小块|多个小块|小段|小块)/gu,'分块'],
  [/(?:放|存|写)(?:入|进)(?:知识库|库里)/gu,'入库'],
  [/配上|附上|跟着存|一起保存/gu,'附带'],
  [/描述(?:它|该块|这段|这个块)的(?:信息|字段)|描述性信息/gu,'元数据'],
  [/只(?:修改|改动|改|动)(?:了)?(?:其中的?)?(?=一段|一小段|一部分|几行)/gu,'局部修改'],
  [/只(?:重做|重建|重新计算|重新生成|重新算)/gu,'只更新'],
  [/(索引|向量)跟着(?:变化|变|改动|更新)/gu,'$1更新'],
  [/(?:搜|找|查|检索)(?:出来|回来|到)的/gu,'检索的'],
  [/(?:不足以|不够|无法|没法)(?:支持|支撑)(?:答案|回答|结论)/gu,'证据不足'],
  [/(?:用)?稀疏(?:表示|向量)(?:搜|查|检索|找)(?:资料|文档)?/gu,'稀疏检索'],
  [/(?:用)?稠密(?:表示|向量)(?:搜|查|检索|找)(?:资料|文档)?/gu,'向量检索'],
  [/匹配(?:的)?(?:依据|原理|方式)|打分方式|评分方式/gu,'匹配方式'],
  [/适用场合|适用范围/gu,'适用场景'],
  [/搭着用|搭配起来|一块用|合起来用|放在一起用/gu,'搭配'],
  [/图的?是?什么|有什么必要性/gu,'有什么必要'],
  [/排过序|排好了序|有了先后次序/gu,'排好序'],
  [/(?:再|又)(?:过|跑|用)(?:一次|一遍|一轮)(?:排序模型|排序器)|再排一回/gu,'重排'],
  [/(?:事先|预先|提前)(?:定义|排好|写好|规定|设好|安排好)的(?:工作流|流程)/gu,'固定流程'],
  [/(?:临场|动态|自主|自己)(?:选择|决定|选)(?:步骤|下一步|路径)/gu,'自主决策'],
  [/(?:它是)?(?:干什么的|做什么用的)|用途/gu,'描述'],
  [/(?:入参|传什么|传入什么|传哪些参数)/gu,'输入'],
  [/(?:出参|返回什么|返回哪些结果)/gu,'输出'],
  [/(?:要办的事|这件事|事情)/gu,'任务'],
  [/http(?:响应)?状态码(?:是|为)?(?=200)/gu,'http'],
  [/办妥|办成|办完/gu,'完成'],
  [/(?:各个|多个|各)?节点(?:之间)?(?:共用|共享)的/gu,'共享'],
  [/(?:留在|保存在|放到|存到)/gu,'存放在'],
  [/(?:哪些|什么)东西/gu,'哪些内容'],
  [/(?:资料|文档|证据)(?:找|搜|查)得(?:好不好|怎么样|准不准)/gu,'检索质量'],
  [/(?:模型)?(?:答|回答)得(?:好不好|怎么样|准不准)/gu,'回答质量']
];
function spokenConcepts(text) {
  let form=text.replace(/(?:你|您)会(?=怎么|按|看|根据|选择|如何)/gu,'');
  for(const [pattern,term] of spokenPhrases)form=form.replace(pattern,term);
  return form;
}
// Two questions may belong to one concept when they are complementary
// halves of the same contract. Require both roles in order, with no other
// conditions. In particular a missed checkpoint precedes recovery.
const pairedIntents=[
  [34,whole(/(?:拿到|接到)(?:一个)?新?需求(?:时)?/u,
    /(?:摆在面前的)?有两种(?:做法|方案|选择)/u,
    /一种(?:交给|让|用)?agent自主决策/u,
    /一种按固定流程(?:跑|执行|走)(?:你)?(?:一般|通常)?怎么选/u)],
  [44,whole(/(?:大?模型(?:给了|输出了?|返回了?)(?:一段|一个)?(?:结果|数据))?(?:拿|用)?jsonschema/u,
    /(?:一验|校验|验证)(?:也)?(?:过了|通过了?)/u,
    /(?:那)?(?:到这一步|这时|此时)?(?:咱们|我们)?(?:究竟|到底)?(?:能|可以)/u,
    /(?:对这段结果|对结果)?(?:下什么结论|得出什么结论|保证什么|说明什么|确认什么)/u)],
  // These pairs require both parts. A topic match by itself is insufficient.
  [23,whole(/rrf(?:的)?(?:怎么计算得分|得分怎么计算|公式是什么|怎么打分|怎么算)/u,
    /(?:其中|里面|这里|公式里)?(?:的)?(?:参数|常数)?k(?:有什么作用|起什么作用|影响什么|代表什么)/u)],
  [43,whole(/(?:给模型用的?|模型调用的?)?工具(?:给模型用)?(?:的)?描述/u,
    /(?:和|与|以及)?输入(?:和|与)?输出(?:的)?(?:格式|schema|结构)?/u,
    /怎么(?:设计|写|定|定义|确定)/u)],
  [45,whole(/(?:agent)?(?:工具|接口)(?:调用)?返回(?:了)?http200/u,
    /(?:任务|业务|操作)就(?:算|算是|是)(?:完成|成功)(?:了)?(?:吗|么)?/u)],
  [57,whole(/(?:外部)?工具(?:已经|已)?(?:完成|执行完|执行成功)(?:了)?/u,
    /(?:在)?保存检查点(?:之)?前(?:宕机|崩溃|断电|中断)(?:了)?/u,
    /(?:系统)?(?:重启|恢复)(?:之?后)?怎么(?:防止|防|避免)(?:重做|重复执行|重复调用|重复操作)/u)],
  [63,whole(/(?:有)?(?:黄金证据|相关块)(?:有)?(?:好几块|多块|多个)(?:时)?/u,
    /(?:前五|前5|top5)(?:条|个|块)?的?(?:命中率?|hit)(?:和|与)(?:召回率?|recall)(?:分别)?怎么(?:算|计算)/u)],
  [2,whole(/(?:让|给)?(?:大?模型)?(?:接上|接入|引入|用上|用)?rag/u,
    /(?:可以|能)(?:弥补|解决)(?:哪些|什么)(?:问题|不足|难题)/u,
    /(?:又|还)?有(?:哪些|什么)(?:难题|问题|不足)(?:靠它)?(?:仍然|还是|依然|仍)?/u,
    /(?:解决不了|弥补不了|搞不定|无法解决|不能解决)/u)],
  [23,whole(/rrf(?:的)?(?:各路|多路)?(?:得分|名次|排名|分数)怎么(?:计算|融合|合成)/u,
    /(?:平滑)?(?:常数|参数)?k怎么影响(?:得分|排名|名次)(?:差距)?/u)],
  [43,whole(/(?:给|让)?(?:大?模型|agent)?(?:接入?|调用|使用)?(?:一个)?(?:新)?工具(?:时)?/u,
    /怎么(?:写清楚?|说明|定义|设计)(?:工具)?(?:的)?描述/u,
    /(?:以及|和|与)?(?:调用时)?输入(?:和|与)?输出/u,
    /(?:的)?(?:格式|schema|结构)怎么(?:确定|定|定义|写|设计)/u)],
  [44,whole(/(?:使用|用)?(?:jsonschema|pydantic)(?:把|对)?(?:大?模型的?)?(?:输出|返回值|结果)?/u,
    /(?:校验|验证|检查|验)(?:了)?(?:一次|一遍|完)?(?:之后|后)?/u,
    /(?:哪些|什么)(?:地方|内容|方面)?(?:可以|能)(?:放心|相信|确认|保证)/u,
    /(?:哪些|什么)(?:地方|内容|方面)?还(?:得|要|需要)(?:另外|单独|自己|再)?(?:核实|确认|检查|校验|验证)/u)],
  [57,whole(/(?:外部)?工具(?:已经|已)?(?:把)?(?:任务|操作)?(?:完成|执行成功|执行完|成功)(?:了)?/u,
    /(?:工作流|系统|流程)?(?:却|但)?在(?:保存|写入|存下)(?:本次|这次)?(?:进度|状态|检查点)(?:之)?前/u,
    /(?:宕机|崩溃|中断|断电)了?(?:重启|恢复|重跑)(?:之|以)?后/u,
    /怎么(?:防止|避免)(?:同一件事|同一操作|工具|任务)?(?:重复执行|被重复调用|(?:又|再)(?:办|执行|调用)一遍)/u)]
];
function scopedIntent(text) {
  if (/为什么.*为什么|怎么.*怎么|什么.*(?:怎么|哪些)|哪些.*(?:什么|怎么)|(?:没有|没找到).*没有/u.test(text))return null;
  if (/\d/u.test(text) && !/^[^\d]*(?:bm25|200)[^\d]*$/u.test(text))return null;
  if(!/怎么|什么|哪些|哪种|哪类|哪里|哪儿|哪几|吗|么|是否|能否|要不要/u.test(text))return null;
  let match = null;
  for(const scope of wordScopes){
    const [,roles,words] = scope;
    if(!roles.every(re=>re.test(text)))continue;
    // Keep blanks between recognized phrases so stray characters cannot
    // rejoin across a removed noun to form a new connector.
    if(text.replace(words,' ').replace(particles,'').length)continue;
    if(match) return null;
    match = scope;
  }
  return match;
}
function naturalIntent(spoken, question) {
  const form = spoken.replace(/如何|怎样|咋样|咋/gu,'怎么').replace(/为啥|为何/gu,'为什么');
  if(/[?？。！!；;].*\S/u.test(question.trim().replace(/[?？。！!]+$/u,'')))return null;
  // Check clause boundaries before compacting the utterance. Short follow-ups
  // can consist entirely of particles, even if they request another answer.
  if(/[，,、]\s*(?:还(?:有|要)(?:做)?(?:哪些|什么|啥)|分别是什么|为什么|为何|为啥|(?:怎么|怎样|如何)(?:做|用|判断))\s*[？?。！!]*\s*$/u.test(question) ||
    /(?:吗|呢)(?:为什么|怎么|还要|还有)|(?:没有|没找到).*(?:不够|不足|不可靠)/u.test(form))return null;
  const normalized=canonical(form).replace(/啥/gu,'什么');
  const original=naturalIntents.find(([,pattern]) => pattern.test(form)) ?? scopedIntent(normalized);
  if(original || normalized.length>160)return original;
  const concepts=spokenConcepts(normalized);
  return pairedIntents.find(([,pattern])=>pattern.test(concepts)) ??
    (concepts===normalized?null:scopedIntent(concepts));
}

// For a few frequently confused concepts, known subject and intent words
// must consume the entire utterance. Unlike retrieval, an extra condition,
// unfamiliar noun or second task cannot be ignored by a high similarity score.
const spokenScopes = [
  {id:234, anchors:[/harness/u,/职责|负责|管|作用|为什么.{0,4}(?:要|需要)|是什么|什么是|指什么/u], vocabulary:/agent|harness|智能体|助手|工具|运行时|框架|系统|外围|工程|环境|模型|外壳|这个壳|套个|这层|这一层|能用|实际|大家说|还要|负责|职责|管|事|需要|作用|含义|概念|做个/gu},
  {id:235, anchors:[/langgraph/u,/harness/u], vocabulary:/langgraph|harness|agent|编排|流程|框架|完整|区别|差别|一样|同一|一个东西|等于|相同|关系|已经|拿|算|有了/gu},
  {id:23, anchors:[/rrf|倒数排名融合/u,/名次|排名|分数|常数|公式/u], vocabulary:/rrf|倒数排名融合|排名|名次|常数|公式|平滑|分数|得分|通道|融合|靠前|靠后|变大|调大|调小|影响|变化|计算|换算成|换算|算出来|算|里面|里|排第几名|第几名|k/gu},
  {id:274, anchors:[/redis/u,/数据库|主库/u,/缓存|副本|旧|陈旧|一致/u], vocabulary:/redis|数据库|主库|主数据|缓存|副本|一致性|一致|陈旧|旧数据|老数据|订单|读到|读|写入|写|总|避免|减少|处理|配合|放|更新|保证|不一致/gu},
  {id:282, anchors:[/lora/u,/低秩|矩阵|(?:^|[^a-z])r(?:[^a-z]|$)|alpha/u], vocabulary:/lora|alpha|rank|低秩|矩阵|秩|小|微调|基础|模型|权重|冻结|参数|适配器|训练|学习|学|控制|容量|缩放|原理|含义|作用|影响|表现|只|调整|调|两个|一个|还能|改|做|r/gu},
  {id:283, anchors:[/qlora/u,/量化|显存|区别|差别|普通lora/u], vocabulary:/qlora|lora|普通|量化|显存|内存|较紧|比较紧|紧张|节省|省|区别|差别|差异|微调|底座|基座|模型|训练|对象|谁|参数|权重|比|又/gu},
  {id:293, anchors:[/kv\s*(?:cache|缓存)/u,/显存|解码|加速|计算/u], vocabulary:/kv|cache|缓存|推理|生成|解码|显存|内存|占用|消耗|占|吃|加速|节省|省下|重复|计算|历史|词元|位置|长度|对话|多聊|一段话|它|每|越|哪一步|存的|存|储/gu}
];
const speechGlue=/为什么|怎么一回事|怎么理解|怎么|如何|怎样|干什么|什么|哪些|哪儿|哪里|啥|为啥|为何|到底|究竟|比如说|请问|请教|可以|需要|是不是|是否|分别|一个|一下|说说|讲讲|解释|通常|一般|都|用|要|这样|这些|这个|那个|又|会|为|的|了|是|吗|呢|呀|啊|吧|么|当|时候|时|还|才|更|也|就|在|有|跟|和|与|把|能|可|让|有啥|多少个|[，,、。？！?!：:（）()\s]/gu;
// questionKey removes speech pauses and spaces. Keep the entire utterance
// anchored so a second task or a question about personal experience survives.
const harnessDefinition = /^(?:那么?)?(?:请|麻烦)?(?:你|您)?(?:能不能|能否|能|可以)?(?:给我|对)?(?:简单)?(?:有)?(?:了解过?|知道|听说过?|听过|理解|讲讲|讲一?下|说说|解释一下|介绍一下|谈谈|聊聊)?(?:什么是|什么叫|whatis|explain)?(?:这个|那个)?(?:在?(?:agent|智能体)(?:里面|里|中)?的?)?harness(?:这个(?:词|概念|东西|术语))?(?:是什么(?:意思)?|指的?是什么|指什么|是啥(?:意思)?|是(?:做|干)什么的|是用来干什么的|怎么理解|有了解|的含义|的概念|的作用)?(?:吗|么|嘛|呢|吧)?$/u;
const harnessToolsQuestion = /^what\s+does\s+an\s+agent\s+harness\s+do\s+with\s+(?:its\s+)?tools\s*[?？.!。]?$/iu;
// Require the same spelling on both sides of the request, before any alias substitution.
const mentionedDefinition = /^(?:我想想(?:啊|呀)?[，,。.!！…]*)?(?:[你您])?(?:刚才|刚刚)?(?:在)?(?:前面|上面|(?:这|那)里(?:边|面)?|这边)?(?:提到|提及|说到)(?:了|过)?(harness|hannes|hanis|harnes)[，,。.!！]*[你您]?(?:能不能|能否|可以|能)?(?:给我)?(?:简单)?(?:解释|介绍|说|讲)(?:一下|下)?\1(?:这个词)?(?:是什么(?:意思)?|是什么意思|指什么|是啥意思)(?:吗|呢|么)?[。？！?!.]*$/iu;
function mentionedDefinitionTerm(question) {
  const compact = question.normalize('NFKC').trim().replace(/(?<=[\p{Script=Han}\p{P}])\s+|\s+(?=[\p{Script=Han}\p{P}])/gu,'');
  return mentionedDefinition.exec(compact)?.[1].toLowerCase();
}
function safeSpokenDefinition(text) {
  if(harnessDefinition.test(questionKey(text)) || harnessToolsQuestion.test(text.trim()) || mentionedDefinitionTerm(text)==='harness')return bySource.get('common:234');
  const q=text.normalize('NFKC').toLowerCase();
  if(!/[?？]|怎么|如何|怎样|为什么|为何|为啥|哪些|什么|啥|哪一步|哪儿|哪里/u.test(q))return null;
  if(/用(?:什么|啥)(?:模型|工具)|(?:哪个|哪款)(?:模型|工具)|一定|总是|全部|不能|不要|除非|假设|如果|前提|禁止|只(?:许|能|限|用)|不得|并非|不(?:是|用|会|需要|同意|等于)|个人|项目|你们|我们|你的|简历|实际(?:做过|用了)|多少|\d/u.test(q))return null;
  for(const {id,anchors,vocabulary} of spokenScopes){
    if(anchors.every(re=>re.test(q))&&!q.replace(vocabulary,'').replace(speechGlue,''))return bySource.get('common:'+id);
  }
  return null;
}
function findCommonAnswer(question) {
  if(typeof question!=='string')return null;
  const workedExample = byExactCase.get(exactCaseKey(question));
  if (workedExample) return workedExample;
  // Stripping pauses must not turn two quantities into one status code.
  if (/\d[，,、\s]+\d/u.test(question.normalize('NFKC')))return null;
  const key=questionKey(question),exact=byQuestion.get(key);
  if(exact)return exact;
  const spoken=key.replace(/^(?:请(?:你|您)?|麻烦(?:你|您)?|能不能|可以|能否)?(?:简单)?(?:讲(?:一讲|一下|讲)|说(?:一说|一下|说)|解释一下|梳理一下)/u,'').replace(/(?:一下|呢|呀|啊|吧)$/u,'');
  const wrapped=byQuestion.get(spoken);
  if(wrapped)return wrapped;
  const normalized=canonical(spoken);
  const intent=equivalentIntents.find(([,form])=>form.test(spoken)) ??
    spokenIntents.find(([,form])=>form.test(normalized)) ?? naturalIntent(spoken,question);
  return intent?bySource.get('common:'+intent[0]):spokenForms.get(spokenKey(question))||safeSpokenDefinition(question);
}
function commonCitation(sourceId, sourceRevision) {
  const entry = bySource.get(sourceId);
  // Old histories keep the full edition at v1. Only the 44 reviewed
  // oral editions have a second valid citation for the same question ID.
  if(sourceRevision===2&&entry?.pack==='core'&&entry.oral)
    return {sourceId,sourceRevision,title:'公共题库 · '+entry.source+' · 口述短答',
      location:{field:'answer'},text:entry.oral};
  if (!entry || sourceRevision !== revision) throw new Error('公共题号或资料版本不存在');
  return {sourceId, sourceRevision, title: '公共题库 · ' + entry.source,
    location: {field:'answer'}, text:entry.answer};
}
// Only a whole, unqualified definition question can use the two-line offline answer.
const bareSpokenTerm = /^(?:请问?|麻烦)?\s*[你您]?\s*(?:简单)?\s*(?:讲讲|讲一下|讲下|谈谈|说说|介绍一下|解释一下|什么是|what is|(?:can you )?explain)?\s*(?:[你您]对)?\s*(?:react|rag|二一\s*g|reedies)\s*(?:的理解|是什么|呢|讲一下)?[\s。？！?!]*$/iu;
const shortTermAnswers = {
  harness:'如果您说的是 Agent Harness，它是让智能体按规则调用工具、保存状态并在出错时重试或停止的运行系统。比如模型提出执行操作时，Harness 会先检查权限，再把执行结果交回模型。',
  react:'在智能体里，ReAct 让模型根据任务选择工具、观察执行结果，再决定下一步。在前端，React 用组件描述界面，数据或状态变化时更新显示。',
  rag:'如果这里说的是 RAG，它指检索增强生成：先检索与问题相关的资料，再让模型依据资料作答。仅凭这句读音还无法确定所指。',
  redis:'如果这里说的是 Redis，它是常用于缓存的内存键值存储，可以给键设置过期时间。这句读音也可能是一个专名。'
};
// This part of routing must also work with the personal store switched off.
// Never drop a negated technical requirement (e.g. “别讲时间复杂度”).
function newTopicQuestion(text,projectNames=[]) {
  const change=/^(?:(?:好[的了]?|那|现在)[，,\s]*)?(?:(?:先|暂时)?(?:不(?:要|用|再)?|别)(?:再)?(?:聊|谈|讨论|讲|说|提|问|考虑|参考|结合|用|带入|是|拿|按|依据|基于|沿用|套用|照搬|提及|涉及)([^，,。；;！？!?]{1,72})|(?:我们)?换(?:一个|个|一|道)(?:新的?)?(?:话题|题|业务场景|场景|业务|公司|行业)|([^，,。；;！？!?]{1,40})(?:先)?(?:放一放|放一边))[，,。；;！？!?]\s*(.+)$/su.exec(text.trim());
  if(!change)return;
  const dropped=change[1]||change[2],next=change[3].trim();
  if(!next || /^(?:而?是)?第[一二三四五六七八九十\d]+个/u.test(next))return;
  if(!dropped||/项目|个人经历|简历|这个话题|上一题|刚才的|之前的/u.test(dropped)||projectNames.some(name=>dropped.includes(name)))return next;
}
function metricFields(question){
  const normalized=question.toLowerCase().replace(/(误报|漏报|成功|失败|命中|通过|召回|准确|转化)的?(?:比率|比例|占比)/gu,'$1率')
    .replace(/(?:成功|到账)(?:了|的)?(?:几成|几笔|多少笔)/gu,'成功率');
  return normalized.match(/(?:准确|召回|精确|命中|通过|成功|完成|转化|覆盖|采纳|拦截|错误|失败|误报|漏报|幻觉|可用|拒答|解决|达标)率|吞吐|并发|p(?:50|90|95|99)|显存|延迟|占比|比例|耗时|时延|响应时间|qps|tps|ttft|f1|成本|日活|用户数|调用量/gu)||[];
}
function classifyQuestion(question,{projectNames=[],namedProject=false,followup=false}={}){
  const topicQuestion=newTopicQuestion(question,projectNames);
  const topic=topicQuestion?{topicChanged:true,topicQuestion}:{};
  const target=topicQuestion||question;
  // Exact public exercises can include invented figures and the word “实际”.
  if(findCommonAnswer(target))return {...topic,generalAdvice:true};
  const q=target.replace(/\s+/gu,'');
  const past=/(?:你|您)们?(?:当时|当初|上次|实际|原来|之前|过去|曾经|最终|线上|实测|上线后|做过|参与过)|上次你|原来是?怎么做的|实际做了|亲身经历|(?:你|您)们?.{0,16}(?:怎么|如何|怎样).{1,12}的[？?。！!，,]|(?:你的|你们的?|这个|该|刚才的|简历上的?)项目/u.test(q);
  const hypothetical=/如果|假设|假如|一旦|换(?:个|成|一个|一家)|翻.{0,3}倍|遇到|碰到|面对|你会|你打算|让你|请设计/u.test(q);
  const newBusiness=/(?:全新|新[的一家个]?|另[一个家种]+|不同的?)(?:电商|客户|公司|平台|业务|场景|项目|系统|行业|需求|门店)|从零|从头|换(?:成|到|个|一个|一家).{0,10}(?:场景|业务|行业|公司|客户)|(?:给|为)一家/u.test(q);
  const customer=/客户|业务方|需求方|甲方|产品经理|利益相关|业务对接/u.test(q) &&
    /对接|认同|反馈|满意|预期|沟通|协调|说服|原型|演示|demo|意见|不接受|不同意/iu.test(q);
  const design=/(?:设计|搭建|规划|重做|实现|构建|开发|部署|防止|避免|保证|确保)/u.test(q);
  const situation=customer||newBusiness||hypothetical&&design||/退款|扣款|扣费|支付/u.test(q)&&/重复|连点|只退|只扣|幂等|去重|一次/u.test(q);
  const method=/怎么|如何|怎样|会做什么|会说什么|怎么办|能否|请设计|方案|呢[？?。]?$|你会/u.test(q);
  const personalClause=/你们?(?:原来|当时|当初|之前|过去|曾经|实际)(?!会)|(?:以前|原来|当时)(?:是)?怎么做|原方案|亲身经历|你做过的/u.test(q);
  const mixed=hypothetical&&personalClause&&/[，,。；;？?]|如果|假如|假设/u.test(q);
  if(!mixed && ((newBusiness&&(!past||hypothetical))||(!past&&!namedProject&&!followup&&situation&&method)))return {...topic,generalAdvice:true,businessScenario:true};
  const measurement=metricFields(q).length>0||/分母|分子|样本量|统计口径/u.test(q);
  const asksValue=/多少|几(?:成|笔|倍|个|路|张|毫秒|秒|万|百|g)|多高|多大|多长|多快|多久|具体值|呢[？?。]?$|数据|数字|数值|实测|达到|提升|降低|分母|分子|样本量|统计口径/iu.test(q);
  const observed=past||namedProject||/你们|你本人|简历|当时|实测|上线后|项目|线上|最终|(?:提高|提升|降到|降低|达到)了|^(?:那(?:么)?)?(?:准确率|命中率|召回率|成功率|吞吐量|并发数|qps|p95|p99)/iu.test(q);
  const estimate=/估算|估计需要|一般需要|应该|才合适|建议|通常/u.test(q);
  const actualMetric=measurement&&asksValue&&observed&&!estimate&&(!hypothetical||mixed||followup);
  if(mixed||actualMetric)return {...topic,personalIntent:'project',...(mixed?{mixedScenario:true}:{}),...(actualMetric?{personalMetric:true}:{})};
  if(!hypothetical&&(personalClause||/^(?:那|当时|具体)*谁负责|你们.{0,20}(?:怎么|如何|怎样).{1,12}的[？?。！!，,]|(?:你|您)们?.{0,10}(?:负责|分工|贡献|职责)/u.test(q)))return {...topic,personalIntent:'project'};
  if(past||namedProject||followup||/自我介绍|离职|薪资|薪酬|学历|工作年限|职业规划|上一家|到岗|你.{0,6}优势/u.test(q))return topic;
  const definition=/什么是|是什么|有何|有什么用|怎么理解|如何理解|定义|原理|区别|差别|差异|比较|对比|优缺点|怎么选|如何选|怎么算|如何计算|怎么计算|如何估算/u.test(q)||/\b(?:versus|vs|define|compare|what is)\b/iu.test(target);
  return definition||estimate||hypothetical&&method?{...topic,generalAdvice:true}:topic;
}
function chooseAnswer(question, result, options = {}) {
  if(result.decision==='none' && !result.personalIntent && !result.generalAdvice && !result.resolvedProject && !result.needsProjectClarification){
    result={...classifyQuestion(question),...result};
  }
  question=result.topicQuestion||question;
  // Resolving competing personal drafts is a student action, even when a public answer is available.
  if(result.exactConflict)return {...result,route:'请核对同题版本',decision:'direct',
    answer:'这个问题有两种不一致的记录。我需要先核对当时的版本和适用范围，不能随便挑一个当成事实。'};
  const routed=routeAnswer(question,result,options);
  if(options.modelAvailable!==false || routed.decision==='direct')return routed;
  return offlineAnswer(question,routed);
}
function routeAnswer(question, result, {conditions = {}, previous = [], uncertainTerm, modelAvailable, disabledCommon} = {}) {
  if(result.needsProjectClarification)result={...result,needsProjectClarification:false,personalIntent:'project',items:[],projectChoices:[]};
  // An unscoped search can return general study notes for a question about
  // the candidate's real deployment. Only a confirmed answer or project can
  // establish what that team actually used.
  if (!result.personalIntent && !result.resolvedProject && !result.needsProjectClarification &&
      result.decision !== 'direct' && /(?:你们|我们)(?:的)?(?:线上|生产环境)[^，,。？！?]{0,32}实际(?:用|采用|选|定|部署)(?:了|的|的是)?(?:哪|什么|多少|几)/u.test(question) &&
      !/如果|假设/u.test(question)) {
    result = {...result, personalIntent:'project', items:[]};
  }
  const registered = findCommonAnswer(question);
  const common = registered && !disabledCommon?.has(registered.id) ? registered : null;
  const contextual = Object.values(conditions).some(Boolean) || result.resolvedProject || result.personalIntent ||
    result.needsProjectClarification || previous.some(turn => turn.role === 'user' &&
      /项目|我们|你们|版本|限于|仅限|只用|只能|只允许|不允许|禁止|不能|不得|在.{1,40}(?:下|时)|如果|假设|不要|不许|前提|限定|接下来|以下|从现在|\d+\.\d+|用(?:英文|英语|中文|日语)|以.{1,15}(?:身份|角色)|(?:限|控制在|不超过|最多)\s*[\d一二三四五六七八九十]+|(?:只|仅)(?:讲|说|回答)/u.test(turn.content));
  if (uncertainTerm) {
    const bare = uncertainTerm === 'harness' ?
      mentionedDefinitionTerm(question) || harnessDefinition.test(questionKey(question.replace(/\b(?:hannes|hanis|harnes)\b/gi,'Harness'))) : bareSpokenTerm.test(question.trim());
    if (!contextual && bare && Object.hasOwn(shortTermAnswers,uncertainTerm)) {
      return {...result, decision:'direct', route:'术语简答', answer:shortTermAnswers[uncertainTerm], items:[]};
    }
    const items = result.personalIntent || result.resolvedProject ? result.items : [];
    return {...result, decision:items.length?'retrieve':'none', route:items.length?'结合个人资料生成':'模型生成', answer:undefined, items};
  }
  const previousConstraint=previous.some(t=>t.role==='user'&&/接下来|从现在|用(?:英文|英语|日语)|只(?:讲|说|用|能|允许)|不允许|禁止|不能|不得|不要|不许|必须|限制|不超过|控制在|前提|如果|假设|限于|版本|\d+\.\d+/u.test(t.content));
  if (result.decision === 'direct' && !previousConstraint) return {...result, route:'个人原答案'};
  // A short, complete first-person introduction already in the student's
  // resume can be spoken verbatim. Never echo a contact block or a full CV.
  if(result.plainIntroduction && !Object.values(conditions).some(Boolean) && result.items.length===1 &&
    (!previous.length || previous.filter(p=>p.role==='user').every(p=>/介绍|讲讲自己/.test(p.content)&&!/[限只须需必须]|不要/.test(p.content)))) {
    const item=result.items[0],spoken=item.text.trim();
    if(item.scoreKind==='personal_source' && /简历|个人摘要|口述稿/.test(item.title) &&
      /^(?:大家好[，,。]\s*)?我(?:是|叫|主要|目前)/u.test(spoken) && /负责|做过|参与/u.test(spoken) &&
      spoken.length<=160 && /[。！？]$/u.test(spoken) && !/[\r\n@:：]|(?:电话|联系|邮箱|手机|住址|身份证)|\d{7}/u.test(spoken)) {
      return {...result,decision:'direct',route:'本人资料原文',answer:spoken};
    }
  }
  if (common && !contextual && result.decision !== 'direct'){
    const items=[commonCitation('common:' + common.id, revision)];
    if (harnessToolsQuestion.test(question.trim()))
      return {...result, decision:'direct', route:'公共题库快答', items,
        answer:'An agent harness checks whether a tool call is allowed, validates its arguments, runs the tool, and passes the result back to the model. If the call fails, the harness can retry or stop according to the configured rules.'};
    if(modelAvailable===true && question!==common.spokenForm && questionKey(question)!==questionKey(common.question) && mentionedDefinitionTerm(question)!=='harness')return {...result,decision:'retrieve',route:'参考公共题库生成',items};
    return {...result,decision:'direct',route:'公共题库快答',answer:common.answer,items};
  }
  if(result.businessScenario&&result.decision!=='direct')return {...result,decision:'none',route:'模型生成',items:[]};
  if(result.ordinalExcerpt && result.items.length===1 && !conditions.technologyVersion && !conditions.role &&
    !(previous||[]).some(t=>t.role==='user'&&/用英文|时间控制|只(?:讲|说)|不要|必须|限制|接下来|假设/.test(t.content))){
    const spoken=result.items[0].text.trim();
    const end=/第\s*[一二三四五六七八九十\d]+\s*(?:个|项|段)?项目(?:[，,。]\s*(?:就个|就那个|那个|叫做)\s*([^。？！!?，,]{2,24}))?[。？！!?\s]*$/u.exec(question);
    const prefix=end?question.slice(0,end.index):'';
    const plain=/讲讲|介绍|说说|聊聊|谈谈/u.test(prefix) &&
      !prefix.replace(/来|好的?|你好|同学|面试者|请问|请|先|简单|讲讲|讲解|解一下|介绍|说说|聊聊|谈谈|一下|你|您|的|简历|上|里|中|[\s，,。]/gu,'');
    if(plain && end && /^[第项]/u.test(spoken) && /我(?:本人)?(?:负责|参与|承担)/.test(spoken) &&
      spoken.length<=240 && !/[\r\n@]|(?:电话|联系我|邮箱|手机|住址|身份证)|\d{7}/u.test(spoken)){
      const tail=end[1]?.trim();
      const note=tail && !spoken.includes(tail)?'\n\n转写中的“'+tail+'”与本人资料无法对应，建议向对方确认这个词。':'';
      return {...result,decision:'direct',route:'本人项目原文',answer:spoken+note};
    }
  }
  if (result.personalIntent && !result.items.length)return {...result,decision:'none',route:'模型参考说法',answer:undefined};
  if (!contextual && result.decision!=='direct' && !result.items.some(i=>i.kind==='qa'&&i.score===1)) {
    const filler=/如何|怎么|什么|为什么|怎么样|请问|请你|讲讲|一下|可以|应该|需要|解释|相关|问题|一个|哪些|是否|区别|不同|方法|作用/gu;
    const terms=searchTerms(question.replace(filler,' '));
    const relevant=result.items.filter(item=>{
      const evidence=searchTerms((item.title+' '+item.text).replace(filler,' '));
      const hits=[...terms].filter(t=>evidence.has(t));
      return hits.length>=2 || hits.some(t=>/^[a-z][a-z0-9_+#-]+$/i.test(t)) || (terms.size===1&&hits.length===1);
    });
    if(relevant.length) return {...result,decision:'retrieve',route:'结合个人资料生成',items:relevant};
    const candidates=registered && !common ? [] : relatedQuestions(question, disabledCommon);
    if(candidates.length) return {...result,decision:'retrieve',route:'参考公共题库生成',
      items:candidates.map(e=>commonCitation('common:'+e.id,revision))};
    return {...result,decision:'none',route:'模型生成',items:[]};
  }
  return {...result, decision:result.items.length?'retrieve':'none',
    route:result.items.length?'结合个人资料生成':'模型生成'};
}
function offlineAnswer(question,result){
  if(result.exactConflict)return {...result,decision:'direct',route:'请核对同题版本',answer:'这个问题有两种不一致的记录。我需要先核对当时的版本和适用范围，不能随便挑一个当成事实。'};
  const local=(answer,items=[])=>({...result,decision:'direct',route:'离线参考说法',answer,items});
  const personal=result.personalIntent;
  const metric=result.personalMetric||/多少|几成|准确率|吞吐|并发|占比|多少毫秒/u.test(question);
  if(personal==='experience'&&result.items.length)return local(result.items.map(i=>i.text.replace(/[。；;]+$/u,'')+'。').join(''),result.items);
  if(personal==='introduction'){
    for(const item of result.items){
      const lines=item.text.split(/[。\n]/u).map(s=>s.trim()).filter(s=>/^我(?:是|叫|主要|负责|目前|做过|参与)/u.test(s)&&s.length<=100&&!/建议|电话|邮箱|手机|@|\d{7}/u.test(s));
      if(lines.length)return local(lines.slice(0,3).join('。')+'。',[item]);
    }
  }
  if(personal==='project' && result.items.length){
    const item=result.items.find(i=>i.kind==='qa'&&i.score===1)||
      result.items.find(i=>i.evidenceType==='简历项目原文'||i.evidenceType==='本人确认项目卡')||result.items[0];
    const passages=item.text.split(/[\n。；;]/u).map(s=>s.trim()).filter(s=>s&&s.length<=230&&
      !/建议|可考虑|考虑采用|推荐|计划|备选|拟采用|可以说|话术|候选人|待(?:确认|填写)|举例|示例|参考回答|来源[：:]|电话|邮箱|手机|@|\d{7}/u.test(s));
    if(metric && item.testOnly && passages.length===1)
      return local('我能确认的范围是'+passages[0]+'。具体性能数据需要核对同一环境下的压测记录。',[item]);
    let facts=passages.filter(s=>!/^(?:第.{1,4}项目|项目(?:名称|[一二三四五六七八九十\d])?)[：:]?[^，,：:]{0,65}$/u.test(s))
      .filter(s=>item.evidenceType!=='项目文档'||!/本人|我|个人职责/u.test(s)).slice(0,3);
    if(metric){
      const fields=question.match(/(?:准确|召回|命中|成功|通过)率|吞吐(?:量)?|并发|p(?:50|90|95|99)|显存|延迟|占比|耗时|时延|qps/giu)||[];
      facts=facts.flatMap(f=>f.split(/[，,]/u)).filter(f=>fields.some(field=>f.toLowerCase().includes(field.toLowerCase())));
    }
    if(facts.length){
      const project=result.resolvedProject;
      let spoken=facts.join('。').replace(/^(?:第.{1,4}项目|项目(?:名称|[一二三四五六七八九十\d])?)[：:]\s*/u,'我先讲').replace(/^(?:本人职责|我的职责)[：:]\s*/u,'我负责').replace(/^(?:项目描述|项目目标|业务目标)[：:]\s*/u,'项目要解决的是')+'。';
      if(project&&!spoken.includes(project))spoken='我先讲'+project+'。'+spoken;
      if(metric && !facts.some(s=>/\d+\s*(?:%|％|毫秒|秒|QPS)|未测|没有统计|未统计/iu.test(s)))spoken+='具体数值要按同一批样本和测试口径核实后才能给出。';
      return local(spoken,[item]);
    }
  }
  if(personal==='experience')return local('这项个人情况我需要核实后再给您准确答复。我可以先讲和这个岗位直接相关的经验，再单独确认您问到的细节。');
  if(personal==='introduction')return local('您好，我想用一个具体例子介绍自己。我会从要解决的问题讲起，说明自己承担的那部分工作，再用一项可以核对的交付结果说明效果。');
  if(personal==='project'){
    if(metric&&/退款/u.test(question))return local('具体比例我得核对到账记录。我会把同一批受理的退款单去重，再看约定时间内实际到账的占比。还在处理中的单子单独列出来，和支付渠道对账后再报数字。');
    if(metric)return local('具体数值我需要核对测试记录。我会先说明测的是哪一段、样本和环境是什么，再给出相同口径下的结果。');
    if(/agents?|智能体/iu.test(question))return local('拿一个任务举例，我会先定义输入和合格输出，再决定哪些步骤交给工具、哪些需要模型判断。涉及多个智能体时，每一步都要交代谁接手、交回什么结果，以及失败时谁来处理。');
    return local('我会先拿一条实际业务流程来讲，从谁发起任务、输入什么，一直讲到谁拿到结果。然后单独说明我能确认的职责，再用一次实际交付或测试来说明效果。');
  }
  if(result.businessScenario&&/退款/u.test(question)&&/重复|多次|连点|去重|只退/u.test(question))return local('我会给每次退款申请一个固定的退款单号，用唯一约束挡住重复提交。再次请求就返回原单状态。支付渠道超时时，先用原单号查到账状态，再决定是否重试。部分退款还要核对累计金额，状态不一致的单子留给对账处理。');
  if(result.generalAdvice && /客户|甲方|需求方|业务方|对接/u.test(question))return local('我会先请对方挑一个最不符合预期的例子，把当时的输入、演示结果和他希望看到的结果放在一起。这样才能分清是业务目标理解错了、数据不典型，还是功能确实没做好。双方定下验收标准后，我先改影响最大的那一步，用同一个例子复演，再换一条真实业务样例一起验收。');
  if(result.items.length && !result.personalIntent){
    const item=result.items[0];
    // The Harness overview alone cannot answer a different implementation,
    // personal experience or additional constraint when generation is offline.
    const harnessOverview = item.sourceId==='common:234' || item.sourceId==='common:235';
    if(item.sourceId?.startsWith('common:') && (!harnessOverview || findCommonAnswer(question)?.id===Number(item.sourceId.slice(7))))
      return local('有一部分可以先说明。'+item.text,[item]);
  }
  return local('我会先明确题目的前提，拿一个最小例子逐步验证，再说明这个结论在哪些条件下成立。具体结论需要核对后再给出。');
}
module.exports = {entries, catalog, themes, findCommonAnswer, commonCitation, chooseAnswer, offlineAnswer, relatedQuestions, classifyQuestion, metricFields, newTopicQuestion};
