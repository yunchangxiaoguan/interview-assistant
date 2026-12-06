'use strict';
const entries = require('./common-bank.json').map(entry => ({
  ...entry, source: entry.source ?? ('110 题高频重点版第 ' + entry.id + ' 题')
}));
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
const indexed = [], documentFrequency = new Map();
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
  70:'延迟慢 首token 首字 首句 响应慢 分段计时'
};

// These passages sit next to easy-to-confuse topics. Require the purpose of
// the passage in addition to overlap in its source text.
const retrievalTopics = {
  2:[/rag/u, /出错|错误|局限|不足|幻觉|边界|解决|弥补/u],
  7:[/分块|拆成(?:小段|小块)|分段/u, /依据|原则|策略|边界|固定|长度|\d+字|段落|如何|怎么|怎样/u],
  19:[/rag|知识库|召回|检索|资料|材料|证据/u, /不可靠|找不到|没(?:有.{0,6}(?:证据|依据|资料|材料)|找到|查到|搜到|召回|依据)|缺(?:少)?(?:证据|依据)|不足|不够|无依据|拒答/u],
  22:[/混合检索|词项检索|关键词通道/u, /混合检索|向量检索|向量通道/u, /混合检索|一(?:起|块)|结合|搭配|互补/u],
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
  113:[/意图|诉求|用户.{0,12}(?:需求|请求|想做|想办|想要)/u]
};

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
  // Selected reference answers are available for their registered prompts. Worked
  // examples additionally preserve punctuation that can change the input data.
  if (exactCase || entry.match === 'preset') continue;
  const prompts=[entry.question,...entry.aliases,subjectTerms[entry.id]].join(' ');
  const terms=searchTerms(prompts+' '+entry.answer);
  for(const term of terms)documentFrequency.set(term,(documentFrequency.get(term)||0)+1);
  indexed.push({entry,terms,questionTerms:searchTerms(prompts)});
}
function relatedQuestions(question) {
  const terms=searchTerms(question);
  const meaningfulWords=[...terms].filter(term=>/^[a-z][a-z0-9_.+-]+$/u.test(term) &&
    !/^(?:id|url|api|token|rag|agent|json|pdf|http)$/u.test(term));
  if(meaningfulWords.length && !meaningfulWords.some(term=>documentFrequency.has(term)))return [];
  const subject=canonical(question).replace(/\s+/gu,'');
  const ranked=[];
  for(const candidate of indexed){
    const topic=retrievalTopics[candidate.entry.id];
    if(topic && !topic.every(anchor=>anchor.test(subject))) continue;
    let score=0, strong=0, anchors=0;
    for(const term of terms){
      if(!candidate.terms.has(term))continue;
      const frequency=documentFrequency.get(term);
      const weight=Math.log((indexed.length+1)/(frequency+1));
      const inQuestion=candidate.questionTerms.has(term);
      score+=weight*(inQuestion?1:0.55);
      if(frequency<=4&&inQuestion){strong++;if(/^[a-z0-9]/.test(term))anchors++;}
    }
    if(((strong>=2||anchors>=1)&&score>=5) || (topic && score>=2 && [2,7,19,22,25,57,61].includes(candidate.entry.id))) {
      ranked.push({entry:candidate.entry,score});
    }
  }
  ranked.sort((a,b)=>b.score-a.score);
  return ranked.filter(r=>r.score>=ranked[0].score*0.72).slice(0,3).map(r=>r.entry);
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
  return intent?bySource.get('common:'+intent[0]):null;
}
function commonCitation(sourceId, sourceRevision) {
  const entry = bySource.get(sourceId);
  if (!entry || sourceRevision !== revision) throw new Error('公共题号或资料版本不存在');
  return {sourceId, sourceRevision, title: '公共题库 · ' + entry.source,
    location: {field:'answer'}, text:entry.answer};
}
function chooseAnswer(question, result, {conditions = {}, previous = []} = {}) {
  const common = findCommonAnswer(question);
  const contextual = Object.values(conditions).some(Boolean) || result.resolvedProject || result.personalIntent ||
    result.needsProjectClarification || previous.some(turn => turn.role === 'user' &&
      /项目|我们|你们|版本|限于|仅限|只用|只能|不能|不得|在.{1,40}(?:下|时)|如果|假设|不要|不许|前提|限定|接下来|以下|从现在|\d+\.\d+|用(?:英文|英语|中文|日语)|以.{1,15}(?:身份|角色)|(?:限|控制在|不超过|最多)\s*[\d一二三四五六七八九十]+|(?:只|仅)(?:讲|说|回答)/u.test(turn.content));
  if (result.decision === 'direct' && !previous.length) return {...result, route:'个人原答案'};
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
  if (common && !contextual && result.decision !== 'direct') return {...result, decision:'direct',
    route:'公共题库快答', answer:common.answer, items:[commonCitation('common:' + common.id, revision)]};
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
  if (result.personalIntent && !result.items.length && !result.needsProjectClarification) {
    const answer = result.personalIntent === 'introduction'
      ? '当前人物缺少可用的自我介绍资料。可以先说自己的方向，再讲一个能核实的项目和本人职责。'
      : result.personalIntent==='experience'?'当前资料未记录这项个人信息，请按本人的真实情况回答。':'当前资料未记录这项个人经历。请先确认所指项目、本人负责的工作和可以核对的结果。';
    return {...result, decision:'direct', route:'个人资料待补', answer,items:[]};
  }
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
module.exports = {entries, findCommonAnswer, commonCitation, chooseAnswer, relatedQuestions};
