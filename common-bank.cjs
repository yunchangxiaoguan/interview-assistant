'use strict';
const entries = require('./common-bank.json').map(entry => ({
  ...entry, source: entry.source ?? ('110 题高频重点版第 ' + entry.id + ' 题')
}));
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
  [/倒数排名融合/gu,'rrf'], [/交叉编码模型|cross.encoder/gi,'交叉编码器'],
  [/双塔模型|bi.encoder/gi,'双编码器'], [/checkpoint/gi,'检查点'], [/\bstate\b/gi,'状态'],
  [/\bmemory\b/gi,'记忆'], [/首字耗时|首字延时|首句耗时/gu,'首句延迟'],
  [/\bchunk\b/gi,'文档块'], [/黄金块|黄金片段|标准证据/gu,'黄金证据'],
  [/检索增强(?:生成)?/gu,'rag'], [/靠不住|不可信|不能信|不值得信任/gu,'不可靠'],
  [/答错|答不准|回答错误/gu,'出错'], [/抽字|抽取文本|提取文字/gu,'提取文本'],
  [/资料库|文档库/gu,'知识库'], [/搜不到|查不到|找不出|检索不到/gu,'找不到'],
  [/补上|补足|补齐/gu,'弥补'], [/短板/gu,'不足'],
  [/按(?:词(?:项)?|关键词|关键字)(?:找|搜)|词面匹配|字面匹配/gu,'词项检索'],
  [/按(?:语义|意思)(?:找|搜)|语义匹配/gu,'向量检索'],
  [/再排(?:序)?一(?:次|遍|轮)|再做一(?:次|遍|轮)排序|二次排序|重新排一(?:次|遍|轮)/gu,'重排'],
  [/粗筛|粗排/gu,'初筛'],
  [/\b(hit|recall)@\d+\b/gi,'$1']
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
  let normalized=canonical(text);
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
  2:[/rag/u, /出错|错误|局限|不足|幻觉|边界|解决|弥补/u],
  7:[/分块|拆成(?:小段|小块)|分段/u, /依据|原则|策略|边界|固定|长度|\d+字|段落|如何|怎么|怎样/u],
  19:[/rag|知识库|召回|检索|资料|材料|证据/u, /不可靠|找不到|没(?:有.{0,6}(?:证据|依据|资料|材料)|找到|查到|搜到|召回|依据)|缺(?:少)?(?:证据|依据)|不足|不够|无依据|拒答/u],
  22:[/混合检索|词项检索|关键词通道/u, /混合检索|向量检索|向量通道/u, /混合检索|一(?:起|块)|结合|搭配|互补/u],
  18:[/权限|鉴权|授权|多租户|部门|访问控制|越权/u],
  23:[/rrf|倒数排名|排名融合|榜单.{0,8}名次/u],
  25:[/重排/u],
  26:[/编码器|双塔|分开编码|联合编码/u],
  34:[/agent/u, /工作流|固定|路径|步骤|流程|下一步/u],
  43:[/工具|函数调用/u, /schema|参数(?:的)?(?:定义|约束|结构)|输入输出|工具(?:说明|描述)|接口契约|函数签名/u],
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
  294:[/资源|集群|配额|限流|限频|吞吐|并发|队列|拖垮|占满|抢占|挤占|词元|速率|过载/u],
  366:[/apikey|密钥|换钥|访问凭证/u,/轮换|轮替|换钥|换新|更换|停用|作废|切换|撤销|泄[漏露]|不停[服机]|一把.{0,4}密钥/u],
  238:[/rag|知识库/u,/流程|完整|从.{0,12}(?:文档|知识库|入库)|哪些步骤/u],
  248:[/重排/u],
  280:[/微调|prompt|rag/u],
  284:[/sft|dpo|监督微调|偏好(?:数据|优化|训练)/u],
  316:[/缓存|cache/u],
  336:[/语气|口吻|风格|员工.{0,12}客户/u],
  343:[/快照|检查点|恢复|langgraph|get_state/u],
  209:[/agent/u],
  311:[/限流|限频|配额/u],
  327:[/离线/u,/线上/u],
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
  const prompts=[entry.question,...entry.aliases,subjectTerms[entry.id]||''].join(' ');
  const promptTerms=referenceTerms(prompts);
  const terms=referenceTerms(prompts+' '+entry.answer);
  for(const term of terms)documentFrequency.set(term,(documentFrequency.get(term)||0)+1);
  indexed.push({entry,terms,promptTerms});
}

function relatedQuestions(question) {
  if (/\bharness\b/iu.test(question) && /线束|接线|电缆|安全带|攀岩|\b(?:wiring|cable|climbing|seat[- ]belt)\b/iu.test(question)) return [];
  const terms=referenceTerms(question);
  const technical=[...terms].filter(t=>/^[a-z]/u.test(t) && !/^(?:id|url|api|token|rag|agent|json|pdf|http)$/u.test(t));
  if(technical.some(t=>!documentFrequency.has(t)))return [];
  const subject=canonical(question).replace(/\s+/gu,'');
  const qualifiers=preciseTopics.filter(term=>terms.has(term));
  const classifierMetric=/预测|分类|真正例|假正例|假负例/u.test(subject) &&
    /召回率|精确率|precision|recall/u.test(subject);
  const ranked=[];
  for(const {entry,terms:source,promptTerms} of indexed){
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
  const rarest=Math.min(...anchors.map(term=>documentFrequency.get(term)));
  const defining=anchors.filter(term=>documentFrequency.get(term)<=rarest*1.5);
  // Secondary passages must address the same discriminating subject as the
  // first, not just words like model, answer or state in the same question.
  return candidates.filter(item=>item===first || (item.score>=first.score*0.82 &&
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
  const key=questionKey(question),exact=byQuestion.get(key);
  if(exact)return exact;
  const spoken=key.replace(/^(?:请(?:你|您)?|麻烦(?:你|您)?|能不能|可以|能否)?(?:简单)?(?:讲(?:一讲|一下|讲)|说(?:一说|一下|说)|解释一下|梳理一下)/u,'').replace(/(?:一下|呢|呀|啊|吧)$/u,'');
  const wrapped=byQuestion.get(spoken);
  if(wrapped)return wrapped;
  const normalized=canonical(spoken);
  const intent=equivalentIntents.find(([,form])=>form.test(spoken)) ??
    spokenIntents.find(([,form])=>form.test(normalized));
  return intent?bySource.get('common:'+intent[0]):spokenForms.get(spokenKey(question))||safeSpokenDefinition(question);
}
function commonCitation(sourceId, sourceRevision) {
  const entry = bySource.get(sourceId);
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
function chooseAnswer(question, result, options = {}) {
  const routed=routeAnswer(question,result,options);
  if(options.modelAvailable!==false || routed.decision==='direct')return routed;
  return offlineAnswer(question,routed);
}
function routeAnswer(question, result, {conditions = {}, previous = [], uncertainTerm, modelAvailable} = {}) {
  if(result.needsProjectClarification)result={...result,needsProjectClarification:false,personalIntent:'project',items:[],projectChoices:[]};
  // An unscoped search can return general study notes for a question about
  // the candidate's real deployment. Only a confirmed answer or project can
  // establish what that team actually used.
  if (!result.personalIntent && !result.resolvedProject && !result.needsProjectClarification &&
      result.decision !== 'direct' && /(?:你们|我们)(?:的)?(?:线上|生产环境)[^，,。？！?]{0,32}实际(?:用|采用|选|定|部署)(?:了|的|的是)?(?:哪|什么|多少|几)/u.test(question) &&
      !/如果|假设/u.test(question)) {
    result = {...result, personalIntent:'project', items:[]};
  }
  const common = findCommonAnswer(question);
  const contextual = Object.values(conditions).some(Boolean) || result.resolvedProject || result.personalIntent ||
    result.needsProjectClarification || previous.some(turn => turn.role === 'user' &&
      /项目|我们|你们|版本|限于|仅限|只用|只能|不能|不得|在.{1,40}(?:下|时)|如果|假设|不要|不许|前提|限定|接下来|以下|从现在|\d+\.\d+|用(?:英文|英语|中文|日语)|以.{1,15}(?:身份|角色)|(?:限|控制在|不超过|最多)\s*[\d一二三四五六七八九十]+|(?:只|仅)(?:讲|说|回答)/u.test(turn.content));
  if (uncertainTerm) {
    const bare = uncertainTerm === 'harness' ?
      mentionedDefinitionTerm(question) || harnessDefinition.test(questionKey(question.replace(/\b(?:hannes|hanis|harnes)\b/gi,'Harness'))) : bareSpokenTerm.test(question.trim());
    if (!contextual && bare && Object.hasOwn(shortTermAnswers,uncertainTerm)) {
      return {...result, decision:'direct', route:'术语简答', answer:shortTermAnswers[uncertainTerm], items:[]};
    }
    const items = result.personalIntent || result.resolvedProject ? result.items : [];
    return {...result, decision:items.length?'retrieve':'none', route:items.length?'结合个人资料生成':'模型生成', answer:undefined, items};
  }
  const previousConstraint=previous.some(t=>t.role==='user'&&/接下来|从现在|用(?:英文|英语|日语)|只(?:讲|说|用|能)|不能|不得|不要|不许|必须|限制|不超过|控制在|前提|如果|假设|限于|版本|\d+\.\d+/u.test(t.content));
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
    if(modelAvailable===true && questionKey(question)!==questionKey(common.question) && mentionedDefinitionTerm(question)!=='harness')return {...result,decision:'retrieve',route:'参考公共题库生成',items};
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
    const candidates=relatedQuestions(question);
    if(candidates.length) return {...result,decision:'retrieve',route:'参考公共题库生成',
      items:candidates.map(e=>commonCitation('common:'+e.id,revision))};
    return {...result,decision:'none',route:'模型生成',items:[]};
  }
  return {...result, decision:result.items.length?'retrieve':'none',
    route:result.items.length?'结合个人资料生成':'模型生成'};
}
function offlineAnswer(question,result){
  const local=(answer,items=[])=>({...result,decision:'direct',route:'离线参考说法',answer,items});
  const personal=result.personalIntent;
  const metric=/多少|几成|准确率|吞吐|并发|占比|多少毫秒/u.test(question);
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
    if(metric)return local('具体数值我需要核对测试记录。我会先说明测的是哪一段、样本和环境是什么，再给出相同口径下的结果。');
    if(/agents?|智能体/iu.test(question))return local('拿一个任务举例，我会先定义输入和合格输出，再决定哪些步骤交给工具、哪些需要模型判断。涉及多个智能体时，每一步都要交代谁接手、交回什么结果，以及失败时谁来处理。');
    return local('我会先拿一条实际业务流程来讲，从谁发起任务、输入什么，一直讲到谁拿到结果。然后单独说明我能确认的职责，再用一次实际交付或测试来说明效果。');
  }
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
module.exports = {entries, findCommonAnswer, commonCitation, chooseAnswer, offlineAnswer, relatedQuestions};
