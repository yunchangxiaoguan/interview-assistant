import {resolveSpeechTerms} from './questions.js';

// Only pass technical subjects heard in this capture. Full microphone utterances stay out of the answer prompt.
const topics = /\b(?:agents?|harness|react|planner|executor|langgraph|langchain|mcp|a2a|rag|llms?|redis|tcp|http|bm25|rerank|lora|sft|hnsw|transformer|mysql|fastapi)\b|多智能体|智能体|工具调用|工作流|编排|规划器|混合检索|向量检索|检索增强|知识库|重排|意图识别|微调|缓存|事务|索引|评测集/giu;
const vagueFollowup = /^(?:嗯|呃|啊|对|好|所以|那么?|然后|你觉得|您觉得|现在|一般|就|具体|合理的|[\s，,])*?(?:(?:这个|那个|这套|这种|刚才的|上面的|合理的)?(?:方案|做法|方式|思路|设计)(?:一般|具体|到底)?(?:是|有|该|应该|会|要|怎么|如何|为什么|怎样|什么)|(?:这个|那个|这块|它|那)?(?:怎么|如何|怎样)(?:判断|验证|评估|实现|选|处理|设计|做|构建|解决)|(?:这个|这样|这么做)(?:有什么|有哪些|为什么)|(?:有)?什么(?:优点|缺点|劣势|优势|区别))/u;

export function spokenTopics(question, lines, {start, generation, since = 0}) {
  const opening = question.match(vagueFollowup);
  if (!Number.isFinite(start) || !opening || question.match(topics)) return [];
  // A named object after “怎么判断…” introduces its own subject, even if it is outside the topic vocabulary.
  const tail = question.slice(opening[0].length);
  if (!/^(?:一般|到底|具体|会|有|是|什么|哪些|怎样|怎么样|样子?|的|如何|选择?|判断|验证|实施|实现|做|设计|取舍|优缺点|优点|缺点|优势|劣势|区别|问题|呢|吗|呀|啊|吧|嘛|[\s。？！?!，,])*$/u.test(tail)) return [];
  const recent = lines.filter(line => line.generation === generation && line.end >= Math.max(since, start-45000)
    && line.end <= start && line.start >= since).sort((a,b) => b.end-a.end);
  const subjects = new Set();
  let latestEnd;
  for (const line of recent) {
    if (latestEnd !== undefined && latestEnd-line.end > 15000) break;
    const resolved = resolveSpeechTerms(line.text);
    const words = resolved.question.match(topics);
    if (!words) continue;
    latestEnd ??= line.end;
    for (const word of words) {
      if (word==='ReAct') subjects.add('智能体ReAct');
      else if (word==='React' && !resolved.choices) subjects.add('前端React');
      else if (word.toLowerCase()!=='react') subjects.add(word.toLowerCase());
    }
    if (subjects.size >= 4) break;
  }
  return [...subjects].slice(0,6);
}
