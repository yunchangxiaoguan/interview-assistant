const interrogative = /什么|怎么|怎样|如何|为什么|为何|哪(?:种|个|些|里)|多少|多久|是否|能否|可否|有没有|能不能|是不是|\b(?:what|why|how|which|when|where|can you|could you)\b/i;
const requestLead = /^(?:(?:那么|那个|那|然后|接下来|要不|来+)[，,、]*)?(?:(?:这位)?(?:面试者|候选人|同学)[，,、]*)?(?:能不能|能否|可不可以|可以|能)?(?:麻烦|请)?(?:[你您]们?)?(?:能不能|可以|能)?(?:先|再)?(?:来|给我们|给我)?/;
const speechVerb = /^(?:(?:简单|简要|具体|详细|深入|重点)(?:地|一点)?|展开)*(?:[讲说谈聊]一?下|([讲说谈聊])一?\1|讲解|介绍|解释|描述|比较|分析|说明|分享)(?:一?下)?/;
const exampleRequest = /^举(?:一个|个|一些|几个|些)([^，,。！？!?]{0,80}?)(?:例子|案例|实例)/;
const introduction = /^(?:做(?:个|一个)?(?:简单的)?自我介绍|自我介绍(?:一下|下|吧|$))/;
// Remove only complete conversational openers; a technical question mentioning audio is still a question.
const opener = /^(?:你好|您好|(?:好的|好嘞|嗯|好|对|是的|行|哦|呃)+(?:啊|呀)?|喂|(?:(?:声音|音频)(?:有点)?断断续续(?:的)?[，,]\s*)?(?:现在)?(?:(?:你|您)(?:这边|那边)?)?(?:现在)?(?:能不能|能|可以)(?:听到|听见|听清楚|听清)(?:我(?:这边)?(?:的声音|说话)?|声音)?(?:了)?(?:吗|么|嘛)?)(?:[，,。？！?!、；;\s]+|$)/u;
const deviceCheck = /^(?:(?:那|现在)[，,\s]*)?(?:(?:我|你|您)(?:这边|那边)?(?:的)?|这边|那边|这里|那儿)?\s*(?:(?:麦克风|话筒|耳机|音频|声音)(?:(?:有|有没有|没有)(?:声音|回声|回音)|正常|清楚|清晰|听得清(?:楚)?|没问题)|(?:有|有没有|没有)(?:回声|回音|声音)|试音(?:结束|完成))(?:了)?(?:吗|么|嘛)?(?:[，,。？！?!、；;\s]+|$)/u;
const callCheck = /^(?:(?:(?:你|您)(?:那边|这边)?)?有听(?:到|见)(?:我(?:说话|的声音)?)?(?:了)?[吗么嘛]|(?:这(?:个)?|那边的?|这边的?)?网络卡(?:住|顿)?(?:了)?[吗么嘛]|是不是(?:这边|那边|现在)?网络(?:不好|卡(?:住|顿)?了?))(?:[。？！!?]+\s*|[，,](?!\s*(?:怎么|如何|为什么|应该|如果是))\s*|$)/u;
const noiseCheck = /^(?:(?:那|现在)[，,\s]*)?(?:(?:我|你|您)?(?:这边|那边))?(?:有(?:杂音|噪音|噪声)[吗么嘛]|有没有(?:杂音|噪音|噪声))(?:[。？！!?;；]+\s*|[，,](?!\s*(?:怎么|如何|为什么|应该|如果))\s*|$)/u;
function withoutChatter(text) {
  let rest = text;
  for (;;) {
    const next = rest.replace(opener, '').replace(deviceCheck, '').replace(meetingChatter, '')
      .replace(callCheck, '').replace(noiseCheck, '').replace(englishChatter, '');
    if (next === rest) break;
    rest = next;
  }
  // A complete "什么？" on its own is conversational noise.
  return /^什么[。？！?!\s]*$/.test(rest) ? '' : rest;
}
// Require a whole greeting or equipment check so a technical question can follow it.
const meetingChatter = /^(?:喂+[啊呀]?|(?:你好|您好)[啊呀]?|(?:现在)?(?:(?:你|您)(?:这边|那边)?)?(?:能|可以)?听得(?:到|见|清楚?)(?:我(?:说话|的声音)?)?(?:吗|么)|(?:声音|音量)(?:还)?(?:可以|行)(?:吗|么)|(?:你|您)?(?:吃饭了吗|吃过饭了吗)|(?:你那边|您那边)?今天天气怎么样)(?:[，,。？！?!、；;\s]+|$)/u;
const englishChatter = /^(?:hi|hello|good (?:morning|afternoon|evening)|how are you(?: doing)?|are you there|(?:can|could) you (?:hear (?:me|us)|see my screen)(?: (?:now|clearly|okay|ok)){0,2}|is (?:my|the) (?:mic(?:rophone)?|audio|sound) (?:on|working|clear)|is there an echo)(?:[，,。？！?!.、；;]+\s*|\s*$)/iu;
const personalStatement = /^(?:我(?:们)?|本人|咱们)|^(?:I|we)\s+(?:am|are|was|were|have|used|know|think|worked|implemented)\b/i;
const reportedLead = /^(?:(?:上次|刚才|之前|当时|刚刚|昨天|有个|有位|这个|那个|有的)*(?:面试官|老师|同学|学生|候选人|对方|他|她|别人)(?:刚才|之前|当时|会|曾经|可能|经常|还|又|也)*(?:问|说|提到|让|要求|叫)|[你您](?:刚才|刚刚|当时)(?:说|问|让)|(?:题目|问题|原话|例句)(?:是|里说))/;
const negativeLead = /^(?:暂时)?(?:不用|不必|不需要|无需|不要|别|没让|没有让|不是让|不是要|不想让|不)(?:再|你|您|去|给我|详细|具体|展开|先)*(?:讲|说|聊|谈|介绍|举|解释|分析|比较|描述|分享|回答|补充|[，,：:]|$)/;
const answerStop = /^(?:(?:那|这个|这(?:个问题|道题|一题|题)|刚才(?:的问题|那道题))[，,、\s]*)?(?:请\s*)?(?:你|您)?(?:暂时|先)?(?:不用|不必|不需要|无需|不要|别)(?:再|先)?(?:回答|作答|答)(?:这个问题|这道题|这题|这一题|刚才的问题|刚才那道题)?(?:了|吧)?(?:[，,。？！?!、；;：:\s]|$)/u;
const skipQuestion = /^(?:(?:这|那)(?:道题|一题|题|个问题)[，,\s]*(?:我们)?(?:暂时|先)?跳过|(?:我们)?(?:暂时|先)?跳过(?:这道题|这题|这个问题))(?:了|吧)?(?:[，,。？！?!、；;：:\s]|$)/u;
const quotes = /“[^”]*”|「[^」]*」|"[^"\n]*"/g;
const exampleAside = /(?:^|[，,。？！?!；;”」"])\s*(?:我(?:刚才)?|这(?:句|句话|个)?|刚才那个)?(?:只|仅)是(?:在)?(?:举例|举个例子|(?:个|一个)?例子|做个示范)(?:而已)?(?:[，,。？！?!；;…\s]+|$)/u;
const briefInstruction = /^(?:只|直接|重点)?[讲说谈聊](?:实际|具体)?(?:实现|做法|流程|步骤|设计|方案|代码|结果|原因|用法|场景|细节|效果|思路)/u;
const followup = /^(?:(?:具体|详细|深入)(?:一点|一些|点|些|讲讲|说说|解释)?|展开|补充(?:一下|一点)?)$/;
const topicPhrase = /^(?:(?:[你您](?:们)?对|关于|对于|至于|把).+|[\w+#.-]+|.{1,60}(?:这(?:一)?(?:块|点|部分|方面)|的(?:理解|看法|认识)|这个(?:话题|问题|项目|方案)))$/i;
const unfinishedLead = /(?:说的是|问的是|的意思是|知道|(?:讲|说|解释)(?:一?下)?|问我?|让我?|要求我|不需要|不用|不要|别|我(?:们)?(?:先|来|再|可以)?)$/;
const topicChange = /^(?:(?:那么|那|我们|现在|接下来)[，,\s]*)*(?:换(?:个|一个|一道|一下)?(?:话题|问题|题目|题)|下(?:一)?(?:个问题|道题|题)|换一题)[，,。；;：:\s]*/;
const projectReturn = /^(?:(?:那么|那|我们|现在|接下来|先|再)[，,\s]*)*回到第[一二两三四五六七八九十\d]+个?项目(?=$|[，,。？！?!；;：:\s])[，,。？！?!；;：:\s]*/u;
const correctionLead = /^(?:不对[，,。\s]*|等一下[，,。\s]+)?(?:我(?:是)?(?:问的是|想问的是|说的是)|我是说(?![，,\s]*(?:的|真的|实话|认真的))|我的意思是|(?:刚才|上一题)[^，,。]{0,10}(?:问错了|说错了|改成)|不对[，,。\s]+|(?:不是问|我不是问|改问|改成))/;
const constraintLead = /^(?:再?补充(?:一(?:个|点))?(?:条件|限制)|再加(?:一(?:个|条))?(?:条件|限制)|还有一(?:个|条)(?:条件|限制)|[在于][^。！？!?]{1,65}情况下|(?:以及|并且|另外还要|顺便也说说))/;
const linkedSubquestion = /^(?:为什么(?:要)?(?:用|选)(?:这个|这种|该)|(?:怎么|如何)(?:证明|验证)[^。！？!?]{0,28}(?:比另一个|这个|这种|该方案))/;
const compareGranularity = /^(?:[你您](?:们)?(?:会|打算)?)?(?:怎么|如何|怎样)(?:拿|用|选|换成)(?:另一种|另一个|不同)粒度(?:来)?(?:做对照|作对照|比较|评估)/u;
const dependentPrompt = /^(?:以及|还有|并且|同时|顺便|然后|接着|再|举(?:个|一个|几个)|但是|不过|如果|假(?:如|设)|[这那](?:样|种|个|项|条|时)|它|刚才|上述|上(?:一题|一步|面)|(?:具体)?(?:该|要|应该)?(?:怎么|怎样|如何)|为什么|为何)/u;
const hangingCondition = /(?:^|[，,])\s*(?:先)?(?:如果|假设|假如)[^，,。？！!?；;]+$/u;

function switchesTopic(text, final = true) {
  return topicChange.test(text) || (final && projectReturn.test(text));
}

// A canceled prompt or an ongoing example only resumes at an explicit topic switch.
function nextTopic(text, outside, from = 0) {
  for (const divider of outside.slice(from).matchAll(/[，,。？！?!；;：:]\s*/gu)) {
    const start = from + divider.index + divider[0].length;
    if (switchesTopic(outside.slice(start))) return text.slice(start);
  }
  return '';
}
function confirmedPrompt(raw) {
  const text = withoutChatter(raw);
  // Use original offsets to slice the prompt. Markers spoken inside a quote have no effect.
  const outside = text.replace(quotes, quote => '字'.repeat(quote.length - 1) + quote.at(-1));
  if (answerStop.test(text) || skipQuestion.test(text)) {
    return { content: nextTopic(text, outside), cancel: true };
  }
  const aside = exampleAside.exec(outside);
  if (!aside) return { content: text };
  const start = aside.index + aside[0].length;
  const rest = text.slice(start);
  const content = /^(?:比如|例如)/.test(rest) ? nextTopic(text, outside, start) :
    rest.replace(/^(?:我)?(?:真正|实际)(?:想|要)问的是[，,：:\s]*/, '');
  return { content, cancel: aside.index === 0 };
}
const reactWord = /\breact\b/gi;
const reactChoices = ['Agent 的 ReAct', '前端 React'];
export const editSpeechTerm = '其他术语（手动修正）';
const ragChoices = ['检索增强生成（RAG）', editSpeechTerm];
const redisChoices = ['Redis', editSpeechTerm];
const harnessChoices = ['Agent Harness', editSpeechTerm];
const harnessAlias = /\b(?:hannes|hanis|harnes)\b/gi;
const harnessSpellings = /\b(?:harness|hannes|hanis|harnes)\b/gi;
const harnessContext = /\b(?:agents?|langgraph|agentic|tool[- ]calling|orchestration)\b|智能体|工具(?:调用|执行)|调用工具|编排/i;
const physicalHarness = /\b(?:wir(?:ing|e)|cable|safety|climbing|seat[- ]belt)\b|线束|电缆|接线|汽车|安全带|攀岩/i;
const personContext = /人名|这(?:个|位)人|同事|同学|同伴|朋友|工程师|负责人|先生|女士|老师|教授|是谁|谁是|哪位|认识|[我他她]叫|\b(?:who|colleague|coworker|friend|engineer|professor|surname|mr|ms)\b/i;
const ragAlias = /二一\s*g\b|\brag\b/gi;
const ragCue = /\bRAG\b|检索增强|向量检索|召回|分块|知识库/;
const ragEnglishCue = /\b(?:retrieval[-\s]+augmented generation|vector search|rag\s+(?:pipeline|system|architecture|retrieval|workflow))\b/i;
const ragNegative = /型号|(?:录制|上传|视频|音频|文件)(?:大小|容量|.{0,14}二一\s*g)|二一\s*g.{0,14}(?:上传|字节|大小|容量)/i;
const agentCue = /智能体|工具(?:调用|返回|执行)|(?:调用|使用)工具|推理(?:与|和|加)行动|\b(?:agents?|tools?[-\s]+(?:calls?|calling|results?|responses?|execution|use)|reasoning\s+(?:and|&)\s+acting)\b/i;
const frontendCue = /前端|组件|渲染|\b(?:components?|(?:re-?)?render(?:s|ed|ing)?|front[-\s]?end|useEffect|useState|JSX|props|React\s+Native|React\s+Router|Virtual\s+DOM|Hooks?)\b/i;
const reactAgentLabel = /(?:\bAgent\b|智能体)(?:\s*(?:里(?:面)?的?|中的?|的))?\s*$/i;
const reactFrontendLabel = /前端(?:的)?\s*$/;
const nameBeforeTerm = /(?:(?:产品|项目|应用|品牌|公司|网站|平台|服务|工具|人|软件)(?:的)?(?:名(?:称|字)?|(?:就)?叫(?:作|做)?)|名(?:称|字)?(?:就)?(?:叫(?:作|做)?|为|是)|命名为|叫[作做]|\b(?:named|called|name\s+is))$/i;
const identifierBeforeTerm = /(?:(?:物料|零件|设备|库存)(?:的)?(?:编号|料号|编码|型号|代码)(?:为|是)?|(?:编号|序号|代号|料号|物料号|型号)(?:为|是)?|\b(?:part\s+(?:no\.?|number)|(?:material|item|product)\s+(?:code|number)|SKU)(?:\s+is)?)$/i;
const nameAfterTerm = /^\s*[”」"'）)]?\s*(?:这(?:个|一款|位)?|那个|的)?(?:产品名|项目名|应用名|品牌名|公司名|网站名|平台名|工具名|人名|代号|专名|店名|商标|物料(?:号|编号|编码)|零件(?:号|编号)|编号|料号|型号)/;
const termClauseBreak = /[，,。！？!?；;\n]/;

function namedTerm(text, word, offset) {
  const prefix = text.slice(0, offset).replace(/[“「"'：:（(\s]+$/, '');
  return nameBeforeTerm.test(prefix) || identifierBeforeTerm.test(prefix) || nameAfterTerm.test(text.slice(offset + word.length));
}

function literalReact(text, word, offset) {
  return namedTerm(text, word, offset) || /^\s+(?:to|when|if|quickly|slowly|differently)\b/i.test(text.slice(offset + word.length)) ||
    /\b(?:does|did|should|would|will|can)\s+(?:the\s+|an?\s+)?(?:users?|people|customers?|humans?|agents?|they|we|you|it)\s+$/i.test(text.slice(0, offset));
}

function termClause(text, offset) {
  return text.slice(0, offset).split(termClauseBreak).at(-1) + text.slice(offset).split(termClauseBreak, 1)[0];
}

function withoutLiteralReact(text) {
  return text.replace(reactWord, (word, offset) => literalReact(text, word, offset) ? '' : word);
}

export function speechClarification(choices) {
  if (choices === reactChoices) return '您指的是 Agent 的 ReAct，还是前端 React？';
  return `您指的是${choices[0]}，还是另一个术语？`;
}
export function uncertainSpeechTerm(choices) {
  if (choices === reactChoices) return 'react';
  if (choices === ragChoices) return 'rag';
  if (choices === redisChoices) return 'redis';
  if (choices === harnessChoices) return 'harness';
  return null;
}
function reactMeaning(text) {
  text = withoutLiteralReact(text);
  const agent = agentCue.test(text);
  const frontend = frontendCue.test(text);
  if (agent && frontend) return 'mixed';
  if (frontend) return reactChoices[1];
  return agent || /\bReAct\b/.test(text) ? reactChoices[0] : null;
}

// ponytail: Local aliases use lexical cues, with provider text retained separately.
const speechAliases = [
  { heard: /\b(?:lograph|lang\s+graph|langgraph)\b/gi, term: 'LangGraph', context: /\b(?:LangGraph|LangChain|StateGraph|Checkpointer|checkpoint|LangSmith)\b|状态图|条件边|图状态|图编排|节点.{0,10}(?:哪条边|和边|连边|审核|往下走)/i },
  { heard: /\bre[\s-]+ranker\b/gi, term: 'reranker', context: /召回|重排|候选|打分|排序|文档|\bretrieval\b/i },
  { heard: /\br[\s.-]+r[\s.-]+f\b/gi, term: 'RRF', context: /融合|名次|排名|倒数|混合检索|\brank\b/i },
  { heard: /\bm[\s.-]+c[\s.-]+p\b/gi, term: 'MCP', context: /工具|智能体|协议|\b(?:MCP|Agent|Model Context Protocol)\b/i, exclude: /机房|消防|按钮/ },
  { heard: /\bk[\s.-]+v\s+cache\b/gi, term: 'KV cache', context: /预填充|解码|注意力|推理|\b(?:token|transformer|attention|prefill)\b/i, exclude: /Redis|取值|键值/i },
  { heard: /\breedies\b/gi, term: 'Redis', context: /技术栈|缓存|键值|持久化|主从复制|哨兵|过期策略|\b(?:cache|caching|TTL|key[-\s]+value|Redis|MySQL|PostgreSQL|MongoDB|Memcached|Redisson|Jedis|Lettuce|Spring\s*Boot|Fast\s*API|Kafka)\b/i, ambiguity: redisChoices },
  // These ASR spellings also occur as names and ordinary words. Require a cache operation in the same clause.
  { heard: /\brees\b(?=\s+in front of (?:mysql|postgres(?:ql)?)\b)/gi, term:'Redis', sameClause:true, context:/\b(?:session lookups?|cache|caching|key[- ]value)\b/i },
  { heard: /\bree['’]s cash\b/gi, term:'Redis cache', sameClause:true, context:/\b(?:evict|expire|invalidate)\w*\b[^,;.!?]{0,55}\b(?:sessions?|keys?|entries)\b/i }
];
const termContinuation = /^(?:那|再|接着|还有|以及|刚才|它|这(?:个|种|项|时)|展开|补充|具体|详细|深入|举(?:个|一个)|如果|假设|假如)/;
const reactReply = /^(?:就是|指的是)?\s*(?:前端(?:的)?(?:\s*React)?|(?:Agent|智能体)(?:的)?(?:\s*ReAct)?|工具调用|工具返回|ReAct)[，,。？！?!\s]*$/i;

function hasTermEvidence(text) {
  return reactMeaning(text) || ragCue.test(text) || ragEnglishCue.test(text) || harnessContext.test(text) ||
    speechAliases.some(({ context, exclude }) => !exclude?.test(text) && context.test(text));
}

export function resolveSpeechTerms(text, previous = '', choice = null) {
  if (previous && switchesTopic(confirmedPrompt(text).content)) previous = '';
  const local = reactMeaning(text);
  const reactNames = withoutLiteralReact(text);
  const explicitlyBoth = /\bReAct\b/.test(reactNames) && /\bReact\b/.test(reactNames);
  let ambiguousReact = false;
  let question = text.replace(reactWord, (word, offset) => {
    if (literalReact(text, word, offset)) return word;
    const prefix = text.slice(0, offset);
    if (reactAgentLabel.test(prefix)) return 'ReAct';
    if (reactFrontendLabel.test(prefix)) return 'React';
    if (explicitlyBoth && (word === 'ReAct' || word === 'React')) return word;
    const nearby = local === 'mixed' ? reactMeaning(termClause(text, offset)) : local;
    const meaning = reactChoices.includes(choice) ? choice : nearby || local || reactMeaning(previous);
    if (meaning === reactChoices[0]) return 'ReAct';
    if (meaning === reactChoices[1]) return frontendCue.test(text) ? 'React' : '前端 React';
    if (word === 'ReAct') return word;
    ambiguousReact = true;
    return word;
  });
  let otherChoices = null;
  // This specific noun slot was heard as both the adjective and the name.
  // An article and the tool question distinguish it from "Agent Ernest".
  question = question.replace(/\b(what\s+does\s+an\s+agent\s+)(?:earnest|ernest)(?=\s+do\s+with\s+(?:its\s+)?tools\b)/gi, '$1Harness');
  // Correcting two different spellings here would manufacture an exact
  // repeated-term match downstream ("提到 Hanis，解释一下 Hannes 是什么").
  const mixedMention = /提到|提及|说到/u.test(text) &&
    new Set((text.match(harnessSpellings) || []).map(word => word.toLowerCase())).size > 1;
  question = question.replace(harnessAlias, (word, offset, source) => {
    const clause = termClause(source, offset);
    const priorLiteral = !harnessContext.test(source) && (previous || '').split(termClauseBreak).some(part =>
      part.toLowerCase().includes(word.toLowerCase()) && (personContext.test(part) || physicalHarness.test(part)));
    if (mixedMention || priorLiteral || namedTerm(source, word, offset) || physicalHarness.test(clause) || personContext.test(clause) ||
        (!harnessContext.test(clause) && (physicalHarness.test(source) || personContext.test(source))) ||
        (/\bHNSW\b|向量索引/i.test(clause) && !harnessContext.test(clause)) ||
        /^\s*(?:说|问|负责(?:了|的|开发|维护)|发来|写的|设计的|提到|提出)|^\s+(?:said|asked|wrote|joined|told|works|is working)\b/i.test(source.slice(offset + word.length))) return word;
    const termQuestion = /是什么|什么[是叫]|[干做]什么|是啥|指什么|意思|了解|理解|知道|听[说过]|概念|作用|职责|怎么用|讲讲|讲一?下|说说|谈谈|聊聊|介绍|解释|呢[？?。]?\s*$|\b(?:what is|explain)\b/i.test(source) ||
      /^(?:hannes|hanis|harnes)[？?。!\s]*$/i.test(source.trim());
    const context = harnessContext.test(clause) || (termQuestion && !physicalHarness.test(source) && !personContext.test(source) &&
      (harnessContext.test(source) || (harnessContext.test(previous) && !physicalHarness.test(previous) && !personContext.test(previous))));
    if (context || choice === harnessChoices[0]) return 'Harness';
    if (termQuestion && choice !== editSpeechTerm) otherChoices ??= harnessChoices;
    return word;
  });
  for (const { heard, term, context, exclude, ambiguity, sameClause } of speechAliases) {
    const supported = context.test(text) ||
      (!sameClause && !exclude?.test(text) && !exclude?.test(previous) && context.test(previous));
    if (!supported && !ambiguity) continue;
    question = question.replace(heard, (word, offset, source) => {
      if (namedTerm(source, word, offset) || exclude?.test(termClause(source, offset)) || (sameClause && !context.test(termClause(source, offset)))) return word;
      if (supported || (ambiguity && choice === term)) return term;
      if (choice !== editSpeechTerm) otherChoices ??= ambiguity;
      return word;
    });
  }
  let ambiguousRag = false;
  question = question.replace(ragAlias, (word, offset, source) => {
    if (word === 'RAG' || namedTerm(source, word, offset) || ragNegative.test(termClause(source, offset))) return word;
    const ordinaryNoun = /^rag$/i.test(word) && /\b(?:a|the|this|that|some|wet|dirty|old|clean|damp|dry)\s+$/i.test(source.slice(0, offset)) &&
      !/^\s+(?:pipeline|system|application|architecture|retrieval|workflow)\b/i.test(source.slice(offset + word.length));
    if (ordinaryNoun) return word;
    const ragEvidence = ragCue.test(text) || ragEnglishCue.test(text) ||
      (!ragNegative.test(previous) && (ragCue.test(previous) || ragEnglishCue.test(previous)));
    if (choice === ragChoices[0] || (choice !== ragChoices[1] && ragEvidence)) return 'RAG';
    ambiguousRag = choice !== ragChoices[1];
    return word;
  });
  return { question, choices: ambiguousReact ? reactChoices : ambiguousRag ? ragChoices : otherChoices };
}

// ASR can insert a space or a pause even inside “讲 / 一下”. Match a reading
// of the transcript only; submitted text and per-segment evidence stay verbatim.
function spokenForm(text) {
  const compact = withoutChatter(text.trim()).replace(projectReturn, prefix => prefix.replace(/项目\s+$/u, '项目，'))
    .replace(/(?<=[\p{Script=Han}])\s+|\s+(?=[\p{Script=Han}])/gu, '')
    .replace(/([讲说谈聊])[，,。；;、\s]+(?=一?下)/g, '$1');
  // Some providers put the pause before the object into the same final segment.
  return compact.replace(/([^，,。；;：:！？!?\n]+)[，,。；;：:]\s*(?=\S)/g, (paused, clause, offset) => {
    const next = compact.slice(offset + paused.length);
    const body = requestBody(clause);
    if (personalStatement.test(next)) return exampleRequest.test(body) ? clause + '，' : paused;
    return bareSpeechVerb(body) && !negativeLead.test(requestBody(next)) ? clause : paused;
  });
}

function requestBody(text) {
  return text.replace(requestLead, '').replace(/^帮(?:我们|我)/u, '').replace(/[吧吗嘛么？?！!。.…\s]+$/u, '');
}

function bareSpeechVerb(body) {
  return speechVerb.exec(body)?.[0] === body;
}

function incompleteTail(text) {
  const plain = text.replace(/[。！!.…？?\s]+$/u, '').split(/[，,。！？!?；;]/).at(-1).trim();
  const body = requestBody(plain);
  const topic = text.split(/[，,]/).at(-2)?.trim();
  return /[，,、：:]\s*$/.test(text) ||
    (hangingCondition.test(plain) && !interrogative.test(plain) && !/[？?]\s*$/.test(text) && !/[呢吗么嘛]$/.test(plain)) ||
    /^(?:先)?(?:在|如果|假设|假如)[^，,。！？!?]{0,70}(?:情况下|条件下|前提下|时候|时)$/.test(plain) ||
    /^(?:不对|等一下|(?:再?补充|再加|还有)(?:一(?:个|条))?(?:条件|限制))$/.test(plain) ||
    /(?:以及|并且|或者|还是|而是|怎么|如何|什么是|为什么(?:没|不|要)?(?:用|使用)?|问的是|说的是|我是说|(?:条件|限制|前提)是)$/.test(plain) ||
    ((/^(?:[讲说谈聊]|举(?:个|一个)?)$/.test(body) ||
      (bareSpeechVerb(body) && !/展开|具体|详细|深入/.test(body))) && !(topic && topicPhrase.test(topic))) ||
    (/^举(?:个|一个)[你您]/.test(body) && !exampleRequest.test(body)) ||
    ((speechVerb.test(body) || /^举(?:个|一个)/.test(body)) && !interrogative.test(body) &&
      /(?:[你您](?:们)?(?:对(?:于)?[^，,。！？!?的]{0,40})?|关于|对于|的)$/.test(plain));
}

function recognitionParts(entries) {
  const parts = [];
  for (const entry of entries) {
    const next = spokenForm(entry.text);
    const prev = parts.at(-1);
    const stem = prev?.replace(/[，,。；;：:、！？?!…\s]+$/u, '');
    // A new segment may complete a verb, a speaker attribution, or a negation.
    // Keep that scope instead of independently classifying the quoted command.
    if (prev && (incompleteTail(stem) || unfinishedLead.test(stem))) {
      parts[parts.length - 1] = spokenForm(stem + ' ' + next);
    } else if (prev && negativeLead.test(requestBody(stem)) && briefInstruction.test(requestBody(next))) {
      parts[parts.length - 1] = stem + '，' + next;
    } else if (prev && exampleRequest.test(requestBody(stem)) && personalStatement.test(next)) {
      parts[parts.length - 1] = stem + '，' + next;
    } else if (prev && /[，,：:]$/.test(prev)) {
      parts[parts.length - 1] = prev + next;
    } else if (prev && topicPhrase.test(stem) && spokenRequest(next, false) === false) {
      parts[parts.length - 1] = stem + '，' + next;
    } else {
      parts.push(next);
    }
  }
  return parts;
}

// null leaves the clause to the ordinary question rules. A bare request needs a topic.
function spokenRequest(clause, hasTopic) {
  const body = requestBody(clause);
  if (/^(?:分析(?:表明|发现|显示|结果|报告|师)|介绍(?:信|人|材料)|说明(?:书|文档)|比较(?:好|难|容易))/.test(body)) return null;
  if (introduction.test(body) || /^(?:please\s+)?(?:explain|describe|compare|tell me)\b/i.test(body)) return true;
  if (/^(?:请问)?(?:这(?:个)?项目(?:里|中))?[你您](?:们)?(?:当时)?(?:主要)?负责哪(?:一)?块(?:工作|内容)?[？?]?$/.test(clause)) return true;
  const example = exampleRequest.exec(body);
  if (example) return !/^(?:(?:具体|简单|实际|详细|典型)的?)?$/.test(example[1]) || body.length > example[0].length || hasTopic;
  if (followup.test(body)) return hasTopic;
  const verb = speechVerb.exec(body);
  if (verb) return body.length > verb[0].length || hasTopic;
  if (/^讲(?:前端|[a-zA-Z]|缓存(?:$|(?:…+|\.{2,})\s*我是说))/.test(body)) return true;
  // A topic can immediately precede the instruction, even without a comma.
  const ending = /(?:再)?(?:展开|具体|详细)?(?:讲一下|讲下|讲讲|说一下|说下|说说|谈谈|介绍一下|说明一下)$/.exec(body);
  return ending && topicPhrase.test(body.slice(0, ending.index)) ? true : null;
}

export function isQuestion(text, hasRecentQuestion = false) {
  const prompt = confirmedPrompt(text.trim()).content.replace(projectReturn, '');
  const unquoted = spokenForm(prompt).replace(quotes,
    quote => /[。！？!?][”」"]$/.test(quote) ? '引文。' : '引文');
  const reading = unquoted.replace(topicChange, '');
  if(reading.length<=260&&/^(?:嗯[，,]?|那|你们|你|您)/u.test(reading)&&
    /压缩|摘要/u.test(reading)&&/你们?自己.{0,10}(?:写|实现|做)/u.test(reading)&&
    /(?:并不是说|还是|或者).{0,65}中间件/u.test(reading)&&!/(?:他|她|之前|刚才)问|你们说过|不用回答/u.test(reading))return true;
  return reading.split(/[。！!；;\n]+|(?<=[？?])(?=[^？?])/).some(part => {
    const sentence = withoutChatter(part.trim());
    if (!sentence || incompleteTail(sentence)) return false;
    const clauses = sentence.split(/[，,：:]/).map(clause => clause.trim()).filter(Boolean);
    // “举个例子，我用过…” introduces the speaker's own example.
    const ownExample = clauses.length > 1 && personalStatement.test(clauses[1]) && spokenRequest(clauses[0], false) === false;
    let skipNext = ownExample;
    for (const [i, clause] of clauses.entries()) {
      if (skipNext) { skipNext = false; continue; }
      const lead = clause.replace(/^(?:那么|那个|那|然后)/, '');
      if (/^我(?:现在)?(?:想问|要问)(?:一下)?$/.test(lead)) continue;
      if (/^我(?:想问|要问|们?(?:应该|该|要|可以|能)?(?:怎么|怎样|如何|为什么|是否|能否))/.test(lead)) return true;
      if (personalStatement.test(lead) || reportedLead.test(lead) || negativeLead.test(requestBody(lead))) {
        skipNext = unfinishedLead.test(lead);
        continue;
      }
      if (i > 0 && negativeLead.test(requestBody(clauses[i - 1])) && briefInstruction.test(requestBody(clause))) return true;
      const result = spokenRequest(clause, hasRecentQuestion || (i > 0 && topicPhrase.test(clauses[i - 1])));
      if (result !== null) { if (result) return true; continue; }
      if (/^[a-z]/i.test(clause) && !/\p{Script=Han}/u.test(clause)) {
        if (/^(?:what|why|how|which|when|where|who)\b|^(?:do|does|did|can|could|should|would|will|is|are|has|have)\s+\S/i.test(clause) ||
          /[?？]$/.test(clause)) return true;
        continue;
      }
      if (interrogative.test(clause)) {
        if (!/我(?:慢慢|来|待会|一会儿?)说/.test(clause)) return true;
        continue;
      }
      if (/呢[？?]*$/.test(clause)) { if (hasRecentQuestion || /^(?:Python|Java(?:Script)?|TypeScript|Go|Rust|C\+\+|LangGraph|Redis|SQL|MySQL|React)\s*(?:中|里)?的[\p{Script=Han}a-zA-Z0-9_]{2,18}呢[？?]$/iu.test(clause)) return true; continue; }
      if (/[？?]|[吗么嘛]$|(?:区别|差异|优缺点|实现原理|工作原理)$/.test(clause)) return true;
    }
    return false;
  });
}

export function isMicrophoneStatement(text) {
  const spoken = withoutChatter(text.trim());
  if (!spoken) return true;
  return personalStatement.test(spoken) && !interrogative.test(spoken) &&
    !/[?？]|[吗么呢嘛][。！!\s]*$/u.test(spoken) && !isQuestion(spoken, true);
}

// Repeated alternatives share the subject of a single sentence. A new subject
// ("TCP 是什么，Redis 有哪些用途") or a full stop still starts a separate turn.
function parallelClause(text, previous) {
  // A reason or a bound on the preceding choice belongs to that choice.
  // Keep an explicitly named new subject independent, even in a comma run.
  const newTerm = (text.match(/[a-z][a-z\d+#-]*/gi)||[])
    .some(term=>!previous.toLowerCase().includes(term.toLowerCase()));
  if (!newTerm && /^(?:再)?(?:说说|讲讲|解释一下)(?:你们?|当时|当初|这么做|这样做){1,3}的?(?:考虑|依据|理由|取舍|原因)[。？！!?]?$/u.test(text)) return true;
  if (/^(?:其中|里面的|两者|二者|前者|后者|(?:碰到|遇到|针对|面临|在)?[这那]种(?:情况|场景|条件)|(?:跟|和|与).{1,20}相比)/u.test(text)) return true;
  if (/[。！？!?.]\s*$/u.test(previous)) return false;
  if (!newTerm) {
    // A trailing trade-off, alternative responsibility or failure case qualifies the first clause.
    if (/^(?:还|又)?有(?:什么|哪些)(?:代价|利弊|优缺点|好处|坏处|风险|限制|缺点|局限|取舍|不足|影响)[呢吗啊？?。!！]*$/u.test(text)) return true;
    if (/^(?:遇到|碰到|万一|如果|假如|要是).{1,32}(?:怎么办|怎么处理|怎么解决|如何处理|怎么定位|如何定位)/u.test(text)) return true;
    if (/^(?:还有)?哪些(?:操作|动作|环节|部分|任务|流程|工作|步骤|情况)/u.test(text)&&
        /(?:做|管|负责|承担|处理|完成|能用|适合|交给|需要).{0,12}(?:什么|哪些)/u.test(previous)) return true;
    if (/^(?:当时|那时|同期)的?.{1,12}(?:是多少|有多少|有多大)|^(?:后来|之后)又/u.test(text)) return true;
    if (/^(?:最多|至少|只能|只用|仅用|只允许|限于|不超过).{1,24}(?:怎么|怎样|如何)/u.test(text)) return true;
    if (/假设|如果|假如|只能|只允许|只能选|最多/u.test(previous)&&
        /^(?:你们?|您)?(?:会|要|打算)?(?:保留|选|挑|留|丢弃|舍弃)(?:什么|哪)/u.test(text)) return true;
  }
  const clause = previous.replace(/[，,\s]+$/u, '').split(/[，,。！？!?；;]/u).at(-1);
  if (/^(?:又|分别|各自|反过来|反之|相反)/u.test(text)) return true;
  if ((/^(?:有)?哪些/u.test(text) && /哪些/u.test(clause)) ||
      (/^有哪些/u.test(text) && /什么/u.test(clause))) return true;
  if (/^(?:什么(?:时候|情况|场景|条件)|何时)/u.test(text) && /什么(?:时候|情况|场景|条件)|何时/u.test(clause)) return true;
  if (/^(?:等[^，,。！？!?]{1,18}|[^，,。！？!?]{1,16}[时后])又(?:是|该|要)?(?:怎么|如何|怎样)/u.test(text) && /怎么|如何|怎样|什么/u.test(clause)) return true;
  const opposite = /^不(能|会|该|应该|可以)(.{1,8}?)什么/u.exec(text);
  return !!opposite && clause.includes(opposite[1] + opposite[2]);
}

function startsIndependentQuestion(text, previous, known = false) {
  const body = requestBody(text);
  if (confirmedPrompt(text).cancel || (!known && !isQuestion(text)) || correctionLead.test(text) || constraintLead.test(text) || linkedSubquestion.test(text)) return false;
  if (known) return true;
  if (parallelClause(text, previous)) return false;
  if (compareGranularity.test(text) && /粒度/u.test(previous)) return false;
  if (/^(?:how|why|what|can|does|is)\b[^?!]{0,48}\b(?:it|that|this|those|these|them)\b/i.test(body)) return false;
  if (!dependentPrompt.test(text) && !dependentPrompt.test(body)) return true;
  // “怎么验证这个方案” depends on the prior turn. “怎么防止 Redis 缓存穿透” names its own subject.
  if (!/^(?:怎么|如何|为什么|为何|怎样)/u.test(body) || /这[种个项些]|那[种个项些]|它|上述/.test(body)) return false;
  const named = body.match(/[a-z][a-z\d+#-]*(?:\.[a-z\d]+)*/gi) ||
    body.match(/分布式锁|缓存穿透|数据库索引|垃圾回收|事务隔离|检索增强/g) || [];
  return named.some(name => !previous.toLowerCase().includes(name.toLowerCase()));
}

function knownQuestion(text, check) {
  if (!check) return false;
  const prompt = text.trim().replace(topicChange, '');
  return !!prompt && check(prompt) === true;
}

function splitFinalQuestions(content, check, maxParts) {
  const outside = content.replace(quotes, quote => '字'.repeat(quote.length));
  const stops = [...outside.matchAll(/[。？！!?]+|[，,]|\.(?=\s+[A-Za-z])/gu)];
  // A final can contain a compound prompt followed by an unrelated question.
  // Match only complete spans starting at a turn boundary, never substrings.
  function knownEnd(start, index) {
    if (!check) return start;
    if (knownQuestion(content.slice(start), check)) return content.length;
    for (let i = stops.length - 1; i > index; i--) {
      const stop = stops[i];
      const end = stop.index + (/^[，,]$/u.test(stop[0]) ? 0 : stop[0].length);
      if (end < content.length && knownQuestion(content.slice(start, end), check)) return end;
    }
    return start;
  }
  let start = 0, protectedEnd = knownEnd(0, 0);
  const parts = [];
  for (const [i, stop] of stops.entries()) {
    const end = stop.index + stop[0].length;
    const comma = /^[，,]$/.test(stop[0]);
    const before = content.slice(start, comma ? stop.index : end).trim();
    const following = content.slice(end, stops[i + 1] ? stops[i + 1].index + stops[i + 1][0].length : undefined).trim();
    if (answerStop.test(following) || skipQuestion.test(following)) {
      const resume = nextTopic(content, outside, end);
      return resume ? parts.concat(splitFinalQuestions(resume, check, maxParts - parts.length)) : parts;
    }
    const explicit = switchesTopic(following);
    if (!explicit && end < protectedEnd) continue;
    // A comma inside a conditional or a quoted/negative lead does not end its scope.
    if (comma && !explicit && (!isQuestion(following.replace(/[？?。！!.]+$/u, '')) ||
        !/什么|怎么|怎样|如何|为什么|哪些|多少|^(?:what|why|how|does|can)\b/i.test(following) ||
        /^(?:如果|假设|假如|在|不用|不要|不必)/u.test(before))) continue;
    if (following && (isQuestion(before) || knownQuestion(before, check)) && !incompleteTail(before) &&
        (explicit || startsIndependentQuestion(following, before, knownQuestion(content.slice(end), check)))) {
      parts.push(before);
      if (parts.length > maxParts) return parts; // accept() rejects the entire over-limit group.
      start = end;
      protectedEnd = knownEnd(start, i + 1);
    }
  }
  parts.push(content.slice(start).trim());
  return parts;
}

export class QuestionCollector {
  constructor({ now = () => performance.now(), maxSegments = 8, maxChars = 2000,
    ttlMs = 15000, followupTtlMs = 60000, maxHistory = 100, isKnownQuestion = null } = {}) {
    if (typeof now !== 'function' || ![maxSegments, maxChars, ttlMs, followupTtlMs, maxHistory].every(value => Number.isInteger(value) && value > 0)
      || maxHistory < maxSegments) throw new Error('Invalid question collector limits');
    if (isKnownQuestion !== null && typeof isKnownQuestion !== 'function') throw new TypeError('Invalid question lookup');
    this.isKnownQuestion = isKnownQuestion;
    Object.assign(this, { now, maxSegments, maxChars, ttlMs, followupTtlMs, maxHistory });
    this.clear();
  }
  clear() {
    this.segments = new Map(); this.pending = new Map();
    this.pendingSince = null; this.lastSubmittedAt = null; this.lastTurn = null; this.termContext = null;
  }
  // The caller supplies the current profile's enabled public questions and
  // aliases. A segment join can introduce one space that the speaker never said.
  _knownCount(entries) {
    if (!this.isKnownQuestion) return 0;
    let count = 0;
    const texts = [];
    for (const entry of entries) {
      if (!entry.final || (texts.length && switchesTopic(entry.text))) break;
      texts.push(entry.text);
      if (knownQuestion(texts.join(' '), this.isKnownQuestion) ||
          (texts.length > 1 && knownQuestion(texts.join(''), this.isKnownQuestion))) count = texts.length;
      if (entry.partIndex + 1 < entry.parts.length) break;
    }
    return count;
  }
  _hasQuestion(entries, recent = false) {
    return recognitionParts(entries).some(part => isQuestion(part, recent)) ||
      (entries.length > 0 && this._knownCount(entries) === entries.length);
  }
  _discardPending(entries = this.pending) {
    // Drop whole groups: trimming their beginnings could remove a negation.
    for (const [id, entry] of entries) {
      if (entry.final && switchesTopic(entry.text)) {
        this.lastSubmittedAt = null;
        this.termContext = '';
      }
      entry.discarded = true; entry.text = ''; this.pending.delete(id);
    }
    this.pendingSince = this.pending.values().next().value?.receivedAt ?? null;
  }
  _expire(now, arriving) {
    if (!this.pending.size) return;
    const entries = [...this.pending.values()];
    // A revision (including a final after a long utterance) is progress on this group.
    if (entries.some(entry => now - entry.receivedAt < this.ttlMs) || this.pending.has(arriving)) return;
    // A confirmed return can name the project before the interviewer asks the next question.
    if (entries.length === 1 && entries[0].final && entries[0].text.replace(projectReturn, '') === '') return;
    const {incoming, wait} = this._nextTurn(now);
    if (wait !== null && this._hasQuestion(incoming.map(([,entry]) => entry))) return;
    this._discardPending();
  }
  startsNewTopic(t) {
    const prior = this.segments.get(t?.segmentId);
    return t?.source === 'system' && typeof t.text === 'string' && !prior?.submitted &&
      !switchesTopic(prior?.text ?? '', prior?.final ?? false) && switchesTopic(withoutChatter(t.text), t.isFinal);
  }
  discardIncomplete() { this._discardPending(); }
  chooseTerm(id, revision, choice) {
    const last = this.lastTurn;
    if (last?.id !== id || last.revision !== revision || !last.choices?.includes(choice)) return null;
    const { question, choices } = resolveSpeechTerms(last.question, '', choice);
    if (hasTermEvidence(question)) this.termContext = question;
    return this.lastTurn = { ...last, question, revision: last.revision + 1, choice, choices };
  }
  accept(t, now = this.now(), { reviseSubmitted = false, speechEnd = null } = {}) {
    if (t?.source !== 'system' || typeof t.segmentId !== 'string' || !t.segmentId || t.segmentId.length > 256
      || !Number.isInteger(t.revision) || t.revision < 1 || typeof t.isFinal !== 'boolean'
      || typeof t.text !== 'string' || !t.text.trim()) return {};
    const key = t.segmentId, old = this.segments.get(key), text = t.text.trim();
    if (old && (t.revision <= old.revision || old.discarded || (old.final && !t.isFinal))) return {};
    this._expire(now, key);
    const { content, cancel } = t.isFinal ? confirmedPrompt(text) : { content: text };
    if (!old?.submitted && !old?.partIndex && cancel) {
      // “这题” refers to the last queued turn. Earlier independent prompts are still due.
      let remaining = [];
      for (const [id, entry] of this.pending) {
        if (id === key) continue;
        for (let index = entry.partIndex; index < entry.parts.length; index++) {
          remaining.push([id,{...entry, text:entry.parts[index], partIndex:index}]);
        }
      }
      while (remaining.length) {
        const turn = this._turnEntries(remaining, false);
        if (turn.length === remaining.length) {
          for (const [id, part] of turn) {
            const original = this.pending.get(id);
            if (part.partIndex > original.partIndex) {
              original.partLimit = part.partIndex;
              original.parts = original.parts.slice(0, original.partLimit);
            } else this._discardPending([[id, original]]);
          }
        }
        remaining = remaining.slice(turn.length);
      }
    } else if (this.startsNewTopic(t) && this.pending.size) {
      const waiting = this._turnEntries([...this.pending].filter(([id]) => id !== key)).map(([, entry]) => entry);
      const recent = this.lastSubmittedAt !== null && now - this.lastSubmittedAt < this.followupTtlMs;
      const first = waiting[0];
      const update = recent && first && (first.revises || correctionLead.test(first.text) ||
        constraintLead.test(first.text) || linkedSubquestion.test(first.text));
      if (this._waitMs(waiting, now) === null || (!update && !this._hasQuestion(waiting, recent))) {
        this._discardPending();
      }
    }
    let parts = [content];
    if (t.isFinal && text.length <= this.maxChars) parts = splitFinalQuestions(content, this.isKnownQuestion, this.maxSegments).slice(0, old?.partLimit);
    if (text.length > this.maxChars || parts.length > this.maxSegments) {
      if (old?.submitted) {
        old.revision = t.revision;
        return { correction:true, discarded:true, reason:'limit' };
      }
      this.segments.set(key, {text:'', revision:t.revision, discarded:true});
      this._discardPending();
      while (this.segments.size > this.maxHistory) this.segments.delete(this.segments.keys().next().value);
      return { discarded:true, reason:'limit' };
    }
    let partIndex = old?.partIndex || 0;
    let revises = old?.revises, correction = false;
    // A final may be revised between submitting its first and second question.
    // Revisit only the visible active turn; already answered turns retain their original evidence.
    if (partIndex && !old.submitted && reviseSubmitted && old.lastPartTurn === this.lastTurn?.id &&
        old.parts[partIndex - 1] !== parts[partIndex - 1] && parts[partIndex - 1]) {
      partIndex--;
      revises = old.lastPartTurn;
      correction = true;
    }
    if (old?.submitted) {
      correction = old.parts.join(' ') !== parts.join(' ');
      const activeChanged = old.text !== parts[partIndex] && parts[partIndex] && reviseSubmitted &&
        old.turnId === this.lastTurn?.id && ![...this.pending.values()].some(entry => entry.revises !== old.turnId);
      old.parts = parts; old.text = parts[partIndex] || ''; old.revision = t.revision;
      if (activeChanged) revises = old.turnId;
      else if (parts.length > partIndex + 1) { partIndex++; revises = null; }
      else return { correction, text: content };
    }
    const entry = { text: parts[partIndex] || '', parts, partIndex, partLimit:old?.partLimit, lastPartTurn:old?.lastPartTurn, rawText: t.text, revision: t.revision, final: t.isFinal, submitted: false,
      discarded: false, revises, receivedAt: now, providerStartMs: t.providerStartMs, providerEndMs: t.providerEndMs, speechEnd };
    this.segments.set(key, entry);
    if (entry.text) { this.pending.set(key, entry); this.pendingSince ??= now; }
    else { this.pending.delete(key); if (!this.pending.size) this.pendingSince = null; }
    if (this.pending.size > this.maxSegments || [...this.pending.values()].reduce((sum, item) => sum + item.text.length, 0) > this.maxChars) {
      this._discardPending();
      while (this.segments.size > this.maxHistory) this.segments.delete(this.segments.keys().next().value);
      return { discarded: true, reason: 'limit' };
    }
    while (this.segments.size > this.maxHistory) this.segments.delete(this.segments.keys().next().value);
    return { pending: this.pending.size > 0, ...(correction && { correction: true }) };
  }
  _turnEntries(entries = [...this.pending], allowOvertake = true) {
    const knownCount = entries.length > 1 ? this._knownCount(entries.map(([,entry]) => entry)) : 0;
    for (let index = Math.max(1, knownCount); index < entries.length; index++) {
      const previous = entries[index - 1][1], next = entries[index][1];
      const prefix = entries.slice(0, index);
      if (previous.partIndex + 1 < previous.parts.length) return prefix;
      const parts = recognitionParts(prefix.map(([, entry]) => entry));
      if (!previous.final) {
        // A slow earlier partial can finish later. Submit an independently understandable final in the meantime.
        if (allowOvertake && next.final && parts.some(part => isQuestion(part)) && !incompleteTail(parts.at(-1)) &&
            startsIndependentQuestion(next.text, parts.join(' '))) return this._turnEntries(entries.slice(index));
        continue;
      }
      const explicit = switchesTopic(next.text, next.final);
      if (!explicit && next.revises) continue;
      if (!explicit) {
        const rest = entries.slice(index).map(([, entry]) => entry);
        const partial = rest.findIndex(entry => !entry.final);
        const following = partial === 0 ? spokenForm(next.text) : recognitionParts(partial < 0 ? rest : rest.slice(0, partial))[0];
        if (!startsIndependentQuestion(following, parts.join(' '), next.final && knownQuestion(next.text, this.isKnownQuestion))) continue;
      }
      if (!incompleteTail(parts.at(-1)) && (explicit || index === knownCount || parts.some(part => isQuestion(part)))) return prefix;
    }
    return entries;
  }
  _waitMs(entries, now) {
    if (!entries.length || entries.some(entry => !entry.final) || incompleteTail(recognitionParts(entries).at(-1))) return null;
    const tail = entries.at(-1).text;
    // Only accelerate one finalized, independently recognizable question.
    // A pause, multi-part turn, correction or dangling constraint still needs
    // its original time for revision. A new partial restarts scheduling.
    const single=entries.length===1&&entries[0].parts?.length===1&&!entries[0].revises&&
      /^[^？?…。！!；;]+[？?。]\s*$/u.test(tail)&&!/(?:\.{2,}|改成|改问|我说错|不是问|我是说|先别|再问|另外|还有一个)/u.test(tail)&&
      !negativeLead.test(tail)&&!correctionLead.test(tail)&&!constraintLead.test(tail)&&isQuestion(tail);
    // Some recognizers end a clear spoken question with a full stop.
    // A brief pause often separates a design choice from its justification
    // or an immediately corrected premise. Keep ordinary definitions fast.
    const designLead=single&&(/(?:切文档|分块|切分|切块|分段|切片).{0,18}(?:边界|长度|粒度|大小)/u.test(tail)||
      /^(?:那|当时)?你们?(?:当时)?(?:为什么|为何|为啥)(?:选择|采用|使用|用了|选了)/u.test(tail));
    const questionMark=single&&/[？?]\s*$/u.test(tail);
    const clearEnding=single&&/(?:吗|么|哪[些个]|多少|怎么办|怎么做|怎么处理|怎么解决|怎么实现|什么原因|有什么区别|如何实现)。\s*$/u.test(tail);
    const delay = /(?:…|\.{2,})\s*$/.test(tail) ? 2200 : questionMark ? (designLead ? 380 : 260) : clearEnding ? 360 : /[。？！!?.]$/.test(tail) ? 650 : 1050;
    return Math.max(0, delay + Math.max(...entries.map(entry => entry.receivedAt)) - now);
  }
  _nextTurn(now) {
    const incoming = this._turnEntries();
    const entries = incoming.map(([, entry]) => entry);
    const wait = this._waitMs(entries, now);
    const partial = entries.findIndex(entry => !entry.final);
    if (wait !== null || partial < 1) return {incoming, wait};
    const prefix = entries.slice(0, partial);
    const prefixWait = this._waitMs(prefix, now);
    const uncertain = withoutChatter(entries[partial].text);
    if (prefixWait === null || !this._hasQuestion(prefix) || !uncertain ||
        confirmedPrompt(uncertain).cancel || negativeLead.test(requestBody(uncertain)) || reportedLead.test(uncertain) ||
        dependentPrompt.test(uncertain) || correctionLead.test(uncertain) || constraintLead.test(uncertain) ||
        /^(?:不|没|别|等|先|跳过|这|那|我|假|在|比如|例如|只是|上|以及|但是|don't|instead|if\b)/i.test(uncertain)) return {incoming, wait};
    // Give an ambiguous new partial a short chance to finish, without letting it park a complete question indefinitely.
    const hold = Math.max(prefixWait, Math.max(...prefix.map(entry => entry.receivedAt)) + 1500 - now);
    return {incoming: incoming.slice(0, partial), wait: hold, holding:hold > 0};
  }
  waitMs(now = this.now()) {
    return this._nextTurn(now).wait;
  }
  flush(now = this.now(), previous = '') {
    this._expire(now);
    const {incoming,wait,holding} = this._nextTurn(now);
    const entries = incoming.map(([, entry]) => entry);
    if (wait === null || holding) return null;
    const text = incoming.map(([, entry]) => entry.text).join(' ');
    const recent = this.lastSubmittedAt !== null && now - this.lastSubmittedAt < this.followupTtlMs;
    const resetTopic = switchesTopic(text);
    const last = recent && !resetTopic ? this.lastTurn : null;
    const first = incoming[0][1], lastFragment = last?.segments.at(-1);
    const gap = Number.isFinite(first.providerStartMs) && Number.isFinite(lastFragment?.providerEndMs)
      ? first.providerStartMs - lastFragment.providerEndMs : first.receivedAt - this.lastSubmittedAt;
    const meaning = reactMeaning(text);
    const clarifiedReact = last?.choices === reactChoices && gap <= 8000 && reactChoices.includes(meaning) &&
      (correctionLead.test(text) || reactReply.test(text));
    const clarifiedRag = last?.choices === ragChoices && gap <= 8000 &&
      ((correctionLead.test(text) && ragCue.test(text)) || /^(?:就是|指的是)?\s*(?:RAG|检索增强(?:生成)?)[。？！?!\s]*$/i.test(text));
    const clarifiedRedis = last?.choices === redisChoices && gap <= 8000 && /^(?:就是|指的是)?\s*Redis[。？！?!\s]*$/i.test(text);
    const clarification = clarifiedReact ? meaning : clarifiedRag ? ragChoices[0] : clarifiedRedis ? redisChoices[0] : null;
    const revises = last && (first.revises === last.id || clarification ||
      (gap <= 8000 && (correctionLead.test(text) || constraintLead.test(text))) ||
      (gap <= 2500 && linkedSubquestion.test(text)));
    const previousContext = resetTopic ? '' : recent ? this.termContext : this.termContext === null ? previous : '';
    const hasContext = !resetTopic && (recent || !!previousContext);
    if (!revises && !this._hasQuestion(entries, hasContext)) {
      if (incoming.length < this.pending.size) this._discardPending(incoming);
      return null;
    }
    const merged = new Map(revises ? last.segments.map(({ segmentId, ...entry }) => [segmentId, entry]) : []);
    for (const [id, entry] of incoming) merged.set(id, entry);
    const segments = [...merged].map(([segmentId, entry]) => ({ ...entry, segmentId }));
    if (segments.length > this.maxSegments || segments.reduce((sum, entry) => sum + entry.rawText.length, 0) > this.maxChars) {
      this._discardPending();
      return null;
    }
    const combined = segments.map(entry => entry.text).join(' ').replace(topicChange, '');
    const revisedChoice = clarification || (revises && !meaning ? last.choice : null);
    const { question, choices } = resolveSpeechTerms(combined, previousContext, revisedChoice);
    const followsTopic = !resetTopic && (revises || termContinuation.test(text) || termContinuation.test(requestBody(text)));
    this.termContext = hasTermEvidence(question) ? question : followsTopic ? previousContext : '';
    const firstKey = incoming[0][0];
    const id = revises ? last.id : first.partIndex ? JSON.stringify([firstKey, first.partIndex]) : firstKey;
    const rawQuestion = segments.map(entry => entry.rawText).join(' ');
    this.lastTurn = { id, revision: revises ? last.revision + 1 : 1, question, rawQuestion, choices, resetTopic: resetTopic || !!(revises && last.resetTopic),
      choice: revisedChoice, segments };
    for (const [key, entry] of incoming) {
      if (entry.partIndex + 1 < entry.parts.length) {
        const deferred = {...entry, partIndex:entry.partIndex + 1, text:entry.parts[entry.partIndex + 1], revises:null, lastPartTurn:id};
        this.pending.set(key, deferred);
        this.segments.set(key, deferred);
      } else {
        entry.submitted = true; entry.turnId = id; this.pending.delete(key);
      }
    }
    this.pendingSince = this.pending.values().next().value?.receivedAt ?? null;
    this.lastSubmittedAt = now;
    return question;
  }
}
