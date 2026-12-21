'use strict';

// Precision-first fallback for individual PUBLIC questions. No I/O, model loading,
// persistence, assistant text, answer-history search or private index.
const { createHash } = require('node:crypto');
const { entries, classifyQuestion, findCommonAnswer } = require('./common-bank.cjs');
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const clean = text => text.normalize('NFKC').toLowerCase().trim();
const version = 'hm-public-1';

// Equate terminology before extracting lexical features. Keep unknown Latin
// identifiers whole (rag != graphrag). These terms never select an answer.
function normalize(text) {
  return clean(text)
    .replace(/\bkv[\s_-]*cache\b|kv缓存|键值缓存|注意力缓存/gu,' kvcache ')
    .replace(/\br[\s.-]+a[\s.-]+g\b|检索增强生成/gu,' rag ')
    .replace(/\bai\s*agents?\b|\bagents\b|智能体/gu,' agent ')
    .replace(/\bfast[\s_-]*api\b/gu,' fastapi ')
    .replace(/倒数排名融合|倒数排序融合/gu,' rrf ')
    .replace(/\brerank(?:er|ing)?\b|重新排序|精排/gu,'重排')
    .replace(/\boverlap\b|重合|交叠/gu,'重叠')
    .replace(/\bchunk(?:ing)?\b|切分|切片|切块|分段/gu,'分块')
    .replace(/\bmetadata\b|元信息/gu,'元数据')
    .replace(/向量搜索|语义检索/gu,'向量检索')
    .replace(/关键词搜索|关键字检索/gu,'关键词检索')
    .replace(/混合召回/gu,'混合检索')
    .replace(/胡编乱造|编造事实|胡说八道|一本正经地?胡说|说出错误事实/gu,'幻觉')
    .replace(/灾难性遗忘|遗忘原有知识|忘掉原有知识/gu,'遗忘')
    .replace(/卡住|拖慢|卡死/gu,'阻塞')
    .replace(/更快|提速|变快/gu,'加速').replace(/时延/gu,'延迟')
    .replace(/提升/gu,'提高').replace(/异步(?:函数|方法|接口)/gu,'异步')
    .replace(/大语言模型|语言模型|大模型/gu,'模型')
    .replace(/低秩适配|低秩微调/gu,' lora ')
    .replace(/函数调用|function\s*calling/gu,'工具调用')
    .replace(/工作流引擎|workflow/gu,'工作流')
    .replace(/怎样|如何|咋样?/gu,'怎么').replace(/为啥|为何/gu,'为什么')
    .replace(/怎么回事|什么原因|出于什么考虑/gu,'为什么')
    .replace(/意义|用处|目的|好处|收益|解决什么问题/gu,'作用')
    .replace(/评估|评价|衡量|度量|测评|考核|怎么测(?!试)/gu,'评测')
    .replace(/(?:效果|质量|表现)?(?:好坏|好不好|行不行)/gu,'效果')
    .replace(/分数|得分/gu,'分值').replace(/怎么算|怎么求/gu,'计算')
    .replace(/是什么东西|是个什么东西|什么意思|指什么/gu,'是什么')
    .replace(/ +/gu,' ').trim();
}

// Any disallowed clause blocks the ENTIRE fallback. Never strip a condition
// and answer the remaining part. Main routing can split or clarify instead.
const restricted = /我们|你们|你(?!好|觉得|认为|能否|可以|能不能|怎么看|理解)|您|我(?!想问|想了解)|贵司|公司|企业|岗位|职位|应聘|入职|招聘|团队|个人|经历|本人|项目|简历|负责|客户|业务|场景|行业|内部|本地|当时|以前|之前|原来|曾经|做过|用过|实测|实际|线上|落地|上线|假设|如果|假如|给定|条件|前提|限制|限定|不要|不许|不得|不准|禁止|别|不想|不考虑|不是|不用|不能|不允许|没有|不说|不讲|不谈|不靠|不使用|排除|除了|仅|只能|只用|只说|只讲|只许|必须|要求|至少|至多|最多|超过|低于|多少|多大|多长|几[个台次条种张]|[0-9%]|区别|差别|差异|一样|不同|相比|比较|对比|取舍|选型|怎么选|选择|哪个|哪种|哪一个|优缺点|利弊|还是|或者|分别|另外|同时|接下来|后续|其次|再讲|再说|举例|英文|英语|代码|编程|案例|举个|字以内|(?:^|[^a-z])(?:jd|vs|versus|compare)(?:$|[^a-z])/u;
function blocked(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > 160) return true;
  const raw = clean(text);
  if (restricted.test(raw.replace(/\s+/gu,'')) || /[?。!;\n].*\S/u.test(raw)) return true;
  if (/不|无|没|否定|请用|约束|更适合|更好|二选一|选谁|评价一下|哪家|主导|亲自|现场|所在|合作方|新需求|讲过|贵方|贵行|咱|该司|本司|名下/u.test(raw.replace(/好不好/gu,''))) return true;
  const { personalIntent, businessScenario, mixedScenario, topicChanged } = classifyQuestion(text);
  return Boolean(personalIntent || businessScenario || mixedScenario || topicChanged);
}

// A shared noun alone cannot answer a different angle. The same extraction
// runs on every bank question, its aliases and the incoming query.
const intents = {
  calculate: /计算|公式|怎么算|分值|求值/u,
  assess: /评测|评判|评定|验证|评价|打分|评分|检验|效果|质量|指标/u,
  judge: /判断|判定/u,
  diagnose: /排查|诊断|定位|调试|查原因/u,
  remedy: /缓解|怎么办|怎么处理|解决(?!什么问题)|避免|防止|怎么降低|怎么减少|修复|优化|改进|改善|防范|应对/u,
  reason: /为什么|原因|作用|解决什么问题|用来做什么|干什么|有何用|有什么用/u,
  define: /什么是|是什么|怎么理解|定义|介绍|讲讲|解释|原理|含义|概念|怎么工作|什么意思/u,
  method: /怎么|哪些|步骤|设计|流程|保存什么|存什么|哪[里儿]|实现|构建|搭建/u,
  boundary: /能否|是否|可以吗|保证|还能|能.*吗/u
};
function angles(text) {
  const result = Object.keys(intents).filter(key=>intents[key].test(text));
  // “怎么评测” does not mean a second question about implementation.
  return result.length > 1 ? result.filter(key=>key !== 'method') : result;
}

const subjects = /[a-z][a-z0-9_]*|混合检索|向量检索|关键词检索|重排|重叠|分块|元数据|向量库|工作流|微调|遗忘|幻觉|知识库|熔断|动态批处理|限流|超时|重试|降级|阻塞|异步|显存|推理|量化|缓存|幂等|工具调用|模型|文档|检索|召回|生成|评测集|提示词|权限|延迟|吞吐|索引|并发|版本|回滚|多模态|图文|证据|排序|拒答|压缩|多轮|加速/gu;
const framing = /请问|麻烦|能不能|可以|你觉得|你认为|我想问|我想了解|简单|具体|到底|其实|一下|讲一讲|说一说|讲讲|说说|解释|介绍|定义|是什么|什么是|为什么|怎么|什么|哪里|哪些|这个|这种|那么|一般|时候|过程中|的话|需要|应该|通常|原理|概念|作用|进行|评测|效果|质量|判断|评判|用来|计算|公式|分值|设计|实现|排查|定位|诊断|验证|优化|避免|缓解|处理|有没有|其他|已经|一下子|[的了和跟与又给这那是来去怎么做过都很嘛呢吧啊呀吗呃请有它得要在里用拿让说个一能对时把才还就会]/gu;
function profile(text) {
  const tokens = new Set(text.match(subjects) || []);
  const features = new Set([...tokens].map(t=>'w:'+t));
  // Do not create accidental rare n-grams across adjacent technical terms
  // (“模型幻觉” and “模型的幻觉” should have the same topic features).
  const rest = text.replace(subjects,' ').replace(framing, ' ').match(/[\p{Script=Han}]+/gu) || [];
  for (const word of rest) {
    if (/^(?:前后|之间|提高|发生|产生|引起|有关|服务|比如|本身)$/u.test(word)) continue;
    for (let n=2;n<=3;n++) {
      for (let i=0;i+n<=word.length;i++) features.add(word.slice(i,i+n));
    }
  }
  return { tokens, features, angles: angles(text) };
}

const vetted = /^(?:110 题高频重点版|全班统一技术题|大模型通用高频面试题库|offer-latest · 公共技术题|教师内置问答)/u;
const cards = new Map();
const counts = new Map();
for (const card of entries) {
  if (!vetted.test(card.source) || /我做过|我们|我负责|我曾|我当时|我参与|我用过|我们公司/u.test(card.answer)) continue;
  const texts = [card.question,...card.aliases];
  const phrases = texts.flatMap(t=>[t,...t.split(/[？?]/u)]).filter(Boolean);
  const docs = [...new Set(phrases.map(normalize))].map(profile).filter(x=>x.tokens.size && x.angles.length);
  if (!docs.length) continue;
  // An explicit diagnosis in the answer may support a paraphrased “why”
  // question even when the original title only describes the symptom.
  if (/观察|排查|逐层检查|先定位/u.test(card.answer)) {
    for (const d of docs) if (d.angles.includes('reason')) d.angles.push('diagnose');
  }
  const union = new Set(docs.flatMap(d=>[...d.features]));
  for (const key of union) counts.set(key,(counts.get(key)||0)+1);
  cards.set(card.id,{ id:card.id, question:card.question, answer:card.answer,
    digest:hash([card.id,texts,card.answer]), docs, union });
}
const catalogHash = hash([...cards.values()].map(c=>[c.id,c.digest]));
function weight(feature) {
  const idf = 1+Math.log((1+cards.size)/(1+(counts.get(feature)||0)));
  return idf*(feature.startsWith('w:') ? 2 : 1);
}
function mass(features, reference) {
  let result = 0;
  for (const f of features) if (!reference || reference.has(f)) result += weight(f);
  return result;
}
for (const card of cards.values()) for (const doc of card.docs) doc.mass = mass(doc.features);

// Optional pure-data reranking protocol. Validation binds vectors to the
// public corpus, the exact query and every card's text/revision. Digests
// detect stale vectors, not whether a vector model is trustworthy. Callers
// must supply locally reviewed arrays. No endpoint or callback is accepted.
function vectorManifest(question) {
  if (blocked(question)) return null;
  return { version, catalogHash, queryHash:hash(question),
    cards:[...cards.values()].map(({id,question,digest})=>({id,question,digest})) };
}
function reranking(bundle, question) {
  if (bundle?.version !== version || bundle.catalogHash !== catalogHash ||
      bundle.queryHash !== hash(question) || !Array.isArray(bundle.rows) ||
      !bundle.rows.length || bundle.rows.length > cards.size) return null;
  const dim = bundle.dimension;
  if (!Number.isInteger(dim) || dim < 2 || dim > 4096) return null;
  function unit(vector) {
    if (!Array.isArray(vector) || vector.length !== dim) return null;
    let norm = 0;
    for (const value of vector) {
      if (!Number.isFinite(value)) return null;
      norm += value*value;
    }
    if (!Number.isFinite(norm) || norm <= 0) return null;
    return vector.map(x=>x/Math.sqrt(norm));
  }
  const q = unit(bundle.query);
  if (!q) return null;
  const result = new Map();
  for (const row of bundle.rows) {
    if (!row || !cards.has(row.id) || result.has(row.id) || cards.get(row.id).digest !== row.digest) return null;
    const v = unit(row.values);
    if (!v) return null;
    const cosine = v.reduce((total,x,i)=>total+x*q[i],0);
    if (!Number.isFinite(cosine) || Math.abs(cosine)>1.000001) return null;
    result.set(row.id,Math.min(1,Math.max(-1,cosine)));
  }
  return result;
}

// Carry a single unambiguous subject, never the prior user's full text.
// Any private, unsupported or ambiguous turn ends the chain.
const ellipsis = /^(?:那(?:么)?|它|这个|这种|具体|又|到底|再|还|呢|吗|吧|啊|的|有|要|来|用|拿|看|什么|怎么|效果|评测|指标|质量|好|作用|在哪|能|讲讲|原理|[?,。 ])+$/u;
function inheritedSubject(history,disabled) {
  for (let i=history.length-1;i>=0;i--) {
    const turn = history[i];
    if (turn.personal || turn.private || blocked(turn.content)) return '';
    const prior = normalize(turn.content);
    if (ellipsis.test(prior)) continue;
    if (disabled.has(findCommonAnswer(turn.content)?.id)) return '';
    if (disabled.size && disabled.has(resolvePublic({question:turn.content})?.cardId)) return '';
    const p = profile(prior);
    if (p.tokens.size !== 1 || p.features.size !== 1) return '';
    const [subject] = p.tokens;
    return /^(?:agent|rag|kvcache|mcp|lora|rrf|重排|重叠|混合检索|分块|幻觉)$/u.test(subject) ? subject : '';
  }
  return '';
}
function resolvePublic({question, previous=[], disabledCommon=new Set(), localVectors}={}) {
  if (blocked(question) || !Array.isArray(previous) || !(disabledCommon instanceof Set)) return null;
  const disabled = new Set([...disabledCommon].map(Number));
  if (disabled.has(findCommonAnswer(question)?.id)) return null;
  const history = previous.filter(turn=>turn?.role==='user').slice(-3);
  const text = normalize(question);
  const inherit = ellipsis.test(text);
  const subject = inherit ? inheritedSubject(history,disabled) : '';
  if (inherit && (!subject || localVectors !== undefined)) return null;
  if (history.some(t=>!t.personal && !t.private && typeof t.content==='string' &&
      /接下来|后续|必须|禁止|不能用|只能|只用|不允许|不要|限制|前提|不得/u.test(t.content))) return null;
  const query = profile(subject+' '+text);
  if (!query.tokens.size || query.angles.length !== 1) return null;
  const angle = query.angles[0];
  if (angle === 'assess' && /提高|改进|增强|降低|减少|增加|优化/u.test(text)) return null;
  const queryMass = mass(query.features);
  const ranked = [];
  for (const card of cards.values()) {
    if ([...query.tokens].some(t=>!card.union.has('w:'+t))) continue;
    let best = 0;
    for (const doc of card.docs) {
      if (!doc.angles.includes(angle) || ![...query.tokens].some(t=>doc.tokens.has(t))) continue;
      if (doc.angles.includes('boundary') && angle !== 'boundary') continue;
      if ([...doc.tokens].some(t=>/^(?:多模态|图文|topk|graphrag|混合检索|遗忘)$/u.test(t) && !query.tokens.has(t))) continue;
      const shared = mass(query.features,doc.features);
      const coverage = shared/queryMass;
      const cosine = shared/Math.sqrt(queryMass*doc.mass);
      // A single topic is easily swallowed by a more specific card such as
      // “model quantization” for “model”. Require a close question variant.
      if (query.tokens.size === 1 && cosine < .81 &&
          !(query.tokens.has('kvcache') && angle === 'define' && cosine >= .57)) continue;
      if (coverage < .67 || cosine < .48) continue;
      best = Math.max(best,.55*coverage+.45*cosine);
    }
    if (best >= .70) ranked.push({card,score:best});
  }
  ranked.sort((a,b)=>b.score-a.score);
  if (!ranked.length || disabled.has(ranked[0].card.id)) return null;
  let vectors;
  if (localVectors !== undefined) {
    vectors = reranking(localVectors,question);
    if (!vectors) return null;
    for (const hit of ranked) hit.score += .055*(vectors.get(hit.card.id)||0);
    ranked.sort((a,b)=>b.score-a.score);
  }
  const [top,runner] = ranked;
  if (disabled.has(top.card.id) || top.score < .72 || (runner && top.score-runner.score < .045)) return null;
  return {answer:top.card.answer,items:[],route:'public-semantic',cardId:top.card.id,
    angle,confidence:Math.min(1,Number(top.score.toFixed(3))),inherited:inherit,
    reranked:Boolean(vectors?.has(top.card.id))};
}

module.exports = {resolvePublic, vectorManifest};
