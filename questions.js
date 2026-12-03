const interrogative = /什么|怎么|怎样|如何|为什么|为何|哪(?:种|个|些|里)|多少|多久|是否|能否|可否|有没有|能不能|是不是|\b(?:what|why|how|which|when|where|can you|could you)\b/i;
const request = /^(?:来+[，,\s]*)?(?:(?:这位)?(?:面试者|候选人|同学)[，,\s]*)?(?:(?:请|麻烦|能否|可以)(?:请)?(?:你|您)?|你|您)?(?:先)?(?:来|给我|给我们)?(?:简单|简要|具体|详细)?(?:做(?:个|一个)?(?:简单的)?自我介绍|自我介绍(?:一下|下|吧|$)|介绍|解释|聊聊|谈谈|说说|讲讲|讲一下|说一下|谈一下|描述|比较|分析|举(?:个|一个)例子)|^(?:please\s+)?(?:explain|describe|compare|tell me)\b/i;
// Remove only complete conversational openers; a technical question mentioning audio is still a question.
const opener = /^(?:你好|您好|(?:好的|好嘞|嗯|好|对|是的|行|哦|呃)+(?:啊|呀)?|喂|(?:现在)?(?:(?:你|您)(?:这边|那边)?)?(?:现在)?(?:能不能|能|可以)(?:听到|听见|听清楚|听清)(?:我(?:这边)?(?:的声音|说话)?|声音)?(?:了)?(?:吗|么|嘛)?)(?:[，,。？！?!、；;\s]+|$)/u;
function withoutChatter(text) {
  let rest = text;
  while (opener.test(rest)) rest = rest.replace(opener, '');
  // A complete "什么？" on its own is conversational noise.
  return /^什么[。？！?!\s]*$/.test(rest) ? '' : rest;
}
const personalStatement = /^(?:我|我们|本人|咱们)(?:在|曾|已经|负责|主要|觉得|认为|知道|了解|理解|介绍|使用|做过|正在|没有|不|会|能|是|想|的)|^(?:I|we)\s+(?:am|are|was|were|have|used|know|think|worked|implemented)\b/i;
const followup = /^(?:那|那么|然后|还有|换成|如果|对于)?[^。！？!?]{1,50}呢[？?。]*$|^(?:(?:请|能|可以|麻烦)(?:你)?(?:再)?|再)?(?:具体|详细|深入)(?:一点|一些|点|些|讲讲|说说|解释)?[吧吗？?。]*$|^(?:请)?(?:举(?:个|一个|些)?例子|展开(?:说说|讲讲)?|补充(?:一下|一点)?)[吧吗？?。]*$/;
const topicChange = /^(?:(?:那|我们|现在)\s*)?(?:换(?:个|一个|一下)?(?:话题|问题|题目)|下(?:一)?(?:个问题|道题)|换一题)[，,。；;：:\s]*/;
const correctionLead = /^(?:不对[，,。\s]*|等一下[，,。\s]+)?(?:我(?:是)?(?:问的是|想问的是|说的是)|我的意思是|(?:刚才|上一题)[^，,。]{0,10}(?:问错了|说错了|改成)|不对[，,。\s]+|(?:不是问|我不是问|改问|改成))/;
const constraintLead = /^(?:再?补充(?:一(?:个|点))?(?:条件|限制)|再加(?:一(?:个|条))?(?:条件|限制)|还有一(?:个|条)(?:条件|限制)|[在于][^。！？!?]{1,65}情况下|(?:以及|并且|另外还要|顺便也说说))/;
const linkedSubquestion = /^(?:为什么(?:要)?(?:用|选)(?:这个|这种|该)|(?:怎么|如何)(?:证明|验证)[^。！？!?]{0,28}(?:比另一个|这个|这种|该方案))/;
const reactWord = /\breact\b/gi;
const hasReactWord = /\breact\b/i;
const reactChoices = ['Agent 的 ReAct', '前端 React'];
export const editSpeechTerm = '其他术语（手动修正）';
const ragChoices = ['检索增强生成（RAG）', editSpeechTerm];
const ragAlias = /二一\s*g\b/gi;
const hasRagAlias = /二一\s*g\b/i;
const ragCue = /\bRAG\b|检索增强|向量检索|召回|分块|知识库/i;
const ragNegative = /型号|(?:录制|上传|视频|音频|文件)(?:大小|容量|.{0,14}二一\s*g)|二一\s*g.{0,14}(?:上传|字节|大小|容量)/i;
const agentCue = /\bagents?\b|智能体|工具(?:调用|返回|执行)|(?:调用|使用)工具|推理(?:与|和|加)行动|Reasoning\s+(?:and|&)\s+Acting/i;
const frontendCue = /前端|组件|渲染|\b(?:useEffect|useState|JSX|React\s+Native|React\s+Router|Virtual\s+DOM|Hooks?)\b/i;
export function speechClarification(choices) {
  return choices === reactChoices ? '您指的是 Agent 的 ReAct，还是前端 React？' : '您指的是检索增强生成（RAG），还是另一个术语？';
}
function reactMeaning(text) {
  const agent = agentCue.test(text);
  const frontend = frontendCue.test(text);
  if (agent && frontend) return 'mixed';
  if (frontend) return reactChoices[1];
  return agent || /\bReAct\b/.test(text) ? reactChoices[0] : null;
}

// Local aliases need evidence near the utterance. The right-side transcript keeps provider text.
const speechAliases = [
  { heard: /\b(?:lograph|lang\s+graph|langgraph)\b/gi, term: 'LangGraph', context: /\b(?:LangGraph|LangChain|StateGraph|Checkpointer|checkpoint|LangSmith)\b|状态图|条件边|图状态|图编排|节点.{0,10}(?:哪条边|和边|连边|审核|往下走)/i,
    exclude: /(?:产品|品牌|公司|网站)(?:名|叫)|(?:这个|该)(?:产品|品牌|公司|网站)/ },
  { heard: /\bre[\s-]+ranker\b/gi, term: 'reranker', context: /召回|重排|候选|打分|排序|文档|\bretrieval\b/i },
  { heard: /\br[\s.-]+r[\s.-]+f\b/gi, term: 'RRF', context: /融合|名次|排名|倒数|混合检索|\brank\b/i },
  { heard: /\bm[\s.-]+c[\s.-]+p\b/gi, term: 'MCP', context: /工具|智能体|\b(?:Agent|Model Context Protocol)\b/i, exclude: /机房|消防|按钮/ },
  { heard: /\bk[\s.-]+v\s+cache\b/gi, term: 'KV cache', context: /解码|注意力|推理|\b(?:token|transformer|attention|prefill)\b/i, exclude: /Redis|取值|键值/i }
];
export function resolveSpeechTerms(text, previous = '', choice = null) {
  const local = reactMeaning(text);
  const meaning = choice || local || reactMeaning(previous);
  const hasReact = hasReactWord.test(text);
  const agentName = /((?:\bAgent\b|智能体)(?:\s*(?:里|的))?\s*)react\b/gi;
  const frontName = /(前端\s*)react\b/gi;
  const explicitlyBoth = /\bReAct\b/.test(text) && /\bReact\b/.test(text);
  const labeledBoth = [...text.matchAll(agentName)].length > 0 && [...text.matchAll(frontName)].length > 0;
  let question = text;
  if (labeledBoth) question = question.replace(agentName, '$1ReAct').replace(frontName, '$1React');
  else if (!explicitlyBoth && hasReact && meaning === reactChoices[0]) question = question.replace(reactWord, 'ReAct');
  else if (!explicitlyBoth && hasReact && meaning === reactChoices[1]) question = question.replace(reactWord, frontendCue.test(text) ? 'React' : '前端 React');
  for (const { heard, term, context, exclude } of speechAliases) {
    if (!exclude?.test(text) && (context.test(text) || context.test(previous))) question = question.replace(heard, term);
  }
  const ambiguousReact = hasReact && !explicitlyBoth && !labeledBoth && (!meaning || meaning === 'mixed');
  const rag = choice === ragChoices[0] || (choice !== ragChoices[1] && !ragNegative.test(text) && (ragCue.test(text) || ragCue.test(previous)));
  if (rag) question = question.replace(ragAlias, 'RAG');
  const ambiguousRag = !choice && hasRagAlias.test(text) && !ragNegative.test(text) && !rag;
  return { question, choices: ambiguousReact ? reactChoices : ambiguousRag ? ragChoices : null };
}

function incompleteTail(text) {
  const plain = text.replace(/[。！!.…？?\s]+$/u, '').split(/[，,。！？!?；;]/).at(-1).trim();
  return /[，,、：:]\s*$/.test(text) ||
    /^(?:先)?(?:在|如果|假设|假如)[^，,。！？!?]{0,70}(?:情况下|条件下|前提下|时候|时)$/.test(plain) ||
    /^(?:不对|等一下|(?:再?补充|再加|还有)(?:一(?:个|条))?(?:条件|限制))$/.test(plain) ||
    /(?:以及|并且|或者|还是|而是|怎么|如何|什么是|为什么(?:没|不|要)?(?:用|使用)?|问的是|说的是|(?:条件|限制|前提)是)$/.test(plain) ||
    /^(?:(?:请你?|你|先)\s*)*(?:解释|说|讲|介绍)(?:一下)?$/.test(plain);
}

export function isQuestion(text, hasRecentQuestion) {
  return text.split(/[。！!；;\n]+/).some(part => {
    const sentence = part.trim();
    if (!sentence || !withoutChatter(sentence)) return false;
    if (/^我(?:想|要)问/.test(sentence)) return true;
    if (!personalStatement.test(sentence) && interrogative.test(sentence)) return true;
    if (followup.test(sentence)) return hasRecentQuestion && !personalStatement.test(sentence);
    if (/[？?]/.test(sentence) || /[吗么嘛][。！!]*$/.test(sentence)) return true;
    // First-person statements can contain question words without asking one.
    if (personalStatement.test(sentence)) return false;
    if (request.test(sentence) || /^(?:请你?)?讲(?:解|前端|\s+(?:react|rag|langgraph)\b)/i.test(sentence) ||
      sentence.split(/[，,：:]/).some(clause => request.test(clause.trim())) ||
      /(?:^|[，,])\s*把[^。！？!?]{1,130}(?:讲(?:一下|讲)|说(?:一下|说)|介绍(?:一下)?|说明(?:一下)?)[吧。]?$/.test(sentence)) return true;
    if (/(?:区别|差异|优缺点|实现原理|工作原理)$/.test(sentence)) return true;
    return hasRecentQuestion && followup.test(sentence);
  });
}

export class QuestionCollector {
  constructor({ now = () => performance.now(), maxSegments = 8, maxChars = 2000,
    ttlMs = 15000, followupTtlMs = 60000, maxHistory = 100 } = {}) {
    if (typeof now !== 'function' || ![maxSegments, maxChars, ttlMs, followupTtlMs, maxHistory].every(value => Number.isInteger(value) && value > 0)
      || maxHistory < maxSegments) throw new Error('Invalid question collector limits');
    Object.assign(this, { now, maxSegments, maxChars, ttlMs, followupTtlMs, maxHistory });
    this.clear();
  }
  clear() {
    this.segments = new Map(); this.pending = new Map();
    this.pendingSince = null; this.lastSubmittedAt = null; this.lastTurn = null;
  }
  _discardPending() {
    // Drop the whole group: trimming its beginning could remove a negation.
    for (const entry of this.pending.values()) { entry.discarded = true; entry.text = ''; }
    this.pending.clear(); this.pendingSince = null;
  }
  _expire(now) {
    if (this.pendingSince !== null && now - this.pendingSince >= this.ttlMs) this._discardPending();
  }
  startsNewTopic(t) {
    return t?.source === 'system' && typeof t.text === 'string' && !this.segments.has(t.segmentId) && topicChange.test(withoutChatter(t.text));
  }
  discardIncomplete() { this._discardPending(); }
  chooseTerm(id, revision, choice) {
    const last = this.lastTurn;
    if (last?.id !== id || last.revision !== revision || !last.choices?.includes(choice)) return null;
    const { question } = resolveSpeechTerms(last.question, '', choice);
    return this.lastTurn = { ...last, question, revision: last.revision + 1, choice, choices: null };
  }
  accept(t, now = this.now(), { reviseSubmitted = false, speechEnd = null } = {}) {
    this._expire(now);
    if (t?.source !== 'system' || typeof t.segmentId !== 'string' || !t.segmentId || t.segmentId.length > 256
      || !Number.isInteger(t.revision) || t.revision < 1 || typeof t.isFinal !== 'boolean'
      || typeof t.text !== 'string' || !t.text.trim()) return {};
    const key = t.segmentId, old = this.segments.get(key), text = t.text.trim();
    if (old && (t.revision <= old.revision || old.discarded || (old.final && !t.isFinal))) return {};
    const content = t.isFinal ? withoutChatter(text) : text;
    let revises = old?.revises, correction = false;
    if (old?.submitted) {
      if (text.length > this.maxChars) { old.revision = t.revision; return { correction: true, discarded: true, reason: 'limit' }; }
      correction = old.text !== content;
      old.text = content; old.revision = t.revision;
      if (!correction || !content || !reviseSubmitted || old.turnId !== this.lastTurn?.id ||
        [...this.pending.values()].some(entry => entry.revises !== old.turnId)) return { correction, text: content };
      revises = old.turnId;
    }
    const entry = { text: content, rawText: t.text, revision: t.revision, final: t.isFinal, submitted: false,
      discarded: false, revises, receivedAt: now, providerStartMs: t.providerStartMs, providerEndMs: t.providerEndMs, speechEnd };
    this.segments.set(key, entry);
    if (content) { this.pending.set(key, entry); this.pendingSince ??= now; }
    else { this.pending.delete(key); if (!this.pending.size) this.pendingSince = null; }
    if (this.pending.size > this.maxSegments || [...this.pending.values()].reduce((sum, item) => sum + item.text.length, 0) > this.maxChars) {
      this._discardPending();
      while (this.segments.size > this.maxHistory) this.segments.delete(this.segments.keys().next().value);
      return { discarded: true, reason: 'limit' };
    }
    while (this.segments.size > this.maxHistory) this.segments.delete(this.segments.keys().next().value);
    return { pending: this.pending.size > 0, ...(correction && { correction: true }) };
  }
  waitMs(now = this.now()) {
    const entries = [...this.pending.values()];
    if (!entries.length || entries.some(entry => !entry.final) || incompleteTail(entries.at(-1).text)) return null;
    const tail = entries.at(-1).text;
    const delay = /(?:…|\.{2,})\s*$/.test(tail) ? 2200 : /[。？！!?]$/.test(tail) ? 650 : 1050;
    return Math.max(0, delay + Math.max(...entries.map(entry => entry.receivedAt)) - now);
  }
  flush(now = this.now(), previous = '') {
    this._expire(now);
    const incoming = [...this.pending];
    if (this.waitMs(now) === null) return null;
    const text = incoming.map(([, entry]) => entry.text).join(' ');
    const recent = this.lastSubmittedAt !== null && now - this.lastSubmittedAt < this.followupTtlMs;
    const resetTopic = topicChange.test(text);
    const last = recent && !resetTopic ? this.lastTurn : null;
    const first = incoming[0][1], lastFragment = last?.segments.at(-1);
    const gap = Number.isFinite(first.providerStartMs) && Number.isFinite(lastFragment?.providerEndMs)
      ? first.providerStartMs - lastFragment.providerEndMs : first.receivedAt - this.lastSubmittedAt;
    const meaning = reactMeaning(text);
    const clarifiedReact = last?.choices === reactChoices && reactChoices.includes(meaning) &&
      (correctionLead.test(text) || hasReactWord.test(text) || /^(?:就是|指的是)?(?:前端|智能体|工具调用|工具返回)[，,。？！?!\s]*$/.test(text));
    const clarifiedRag = last?.choices === ragChoices && ragCue.test(text) &&
      (correctionLead.test(text) || /^(?:就是|指的是)?\s*(?:RAG|检索增强(?:生成)?)[。？！?!\s]*$/i.test(text));
    const clarification = clarifiedReact ? meaning : clarifiedRag ? ragChoices[0] : null;
    const revises = last && (first.revises === last.id || clarification ||
      (gap <= 8000 && (correctionLead.test(text) || constraintLead.test(text))) ||
      (gap <= 2500 && linkedSubquestion.test(text)));
    const prompt = text.replace(topicChange, '');
    const hasContext = !resetTopic && (recent || !!previous);
    if (!revises && !isQuestion(prompt, hasContext) &&
      !incoming.some(([, entry]) => isQuestion(entry.text.replace(topicChange, ''), hasContext))) return null;
    const merged = new Map(revises ? last.segments.map(({ segmentId, ...entry }) => [segmentId, entry]) : []);
    for (const [id, entry] of incoming) merged.set(id, entry);
    const segments = [...merged].map(([segmentId, entry]) => ({ ...entry, segmentId }));
    if (segments.length > this.maxSegments || segments.reduce((sum, entry) => sum + entry.rawText.length, 0) > this.maxChars) {
      this._discardPending();
      return null;
    }
    const combined = segments.map(entry => entry.text).join(' ').replace(topicChange, '');
    const revisedChoice = clarification || (revises && !meaning ? last.choice : null);
    const { question, choices } = resolveSpeechTerms(combined, resetTopic ? '' : last?.question || previous, revisedChoice);
    const id = revises ? last.id : incoming[0][0];
    this.lastTurn = { id, revision: revises ? last.revision + 1 : 1, question, choices, resetTopic: resetTopic || !!(revises && last.resetTopic),
      choice: revisedChoice, segments };
    for (const entry of this.pending.values()) { entry.submitted = true; entry.turnId = id; }
    this.pending.clear(); this.pendingSince = null; this.lastSubmittedAt = now;
    return question;
  }
}
