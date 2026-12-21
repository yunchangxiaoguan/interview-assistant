const assert = require('node:assert/strict');
const test = require('node:test');

const questions = import('./questions.js');
const spokenContext = import('./spoken-context.js');
const finalSegment = (segmentId, text) => ({ segmentId, text, source: 'system', revision: 1, isFinal: true });

test('中英文试音只留转写，随后正式问题的文字和技术条件保留', async () => {
  const { QuestionCollector, isQuestion } = await questions;
  const checks = [
    '能听见吗', 'Can you hear me?', 'Could you hear us?', 'Can you hear me okay now?',
    '现在有杂音吗？', '声音断断续续的，你现在能听清楚吗？'
  ];
  const question = 'How would you evaluate RAG 权限过滤 without a vector database';
  for (const check of checks) {
    const collector = new QuestionCollector({ now: () => 0 });
    assert.equal(isQuestion(check, true), false, check);
    collector.accept(finalSegment('check', check), 0);
    assert.equal(collector.waitMs(0), null, check);
    assert.equal(collector.flush(1800), null, check);
    const input = check.replace(/[。？！?!]+$/u, '') + '？ ' + question;
    collector.accept(finalSegment('prompt', input), 1800);
    assert.equal(collector.flush(2850), question, input);
    assert.equal(collector.lastTurn.rawQuestion, input);
    assert.equal(collector.flush(2851), null);
  }
  for (const prompt of ['声音断断续续的时候，怎么定位 WebRTC 丢包？',
    '有没有噪声，怎么提高信噪比？', 'Can you hear me clearly over WebRTC?']) {
    const collector = new QuestionCollector({ now: () => 0 });
    collector.accept(finalSegment('technical', prompt), 0);
    assert.equal(collector.flush(650), prompt);
  }
  const acknowledgement = '嗯，好，明白了。';
  const collector = new QuestionCollector({ now: () => 0 });
  assert.equal(isQuestion(acknowledgement, true), false);
  collector.accept(finalSegment('ack', acknowledgement), 0);
  assert.equal(collector.flush(1000), null);
});

test('否定前提和动态权限随定稿提交，反问与无问号口头指令单独应答', async () => {
  const { QuestionCollector } = await questions;
  const collector = new QuestionCollector({ now: () => 0 });
  const constraints = '不要用向量库。';
  const question = '权限每天变，怎么办？';
  collector.accept(finalSegment('constraints', constraints), 0);
  assert.equal(collector.flush(650), null);
  collector.accept(finalSegment('question', question), 1200);
  assert.equal(collector.flush(1850), constraints + ' ' + question);
  assert.deepEqual(collector.lastTurn.segments.map(segment => segment.rawText), [constraints, question]);
  for (const [text, at, duration] of [
    ['为什么一定要多 Agent？', 2300, 650],
    ['讲一下你对 MCP 的理解', 4100, 1050],
    ['Without a vector database, how would you handle permissions that change daily', 5900, 1050]
  ]) {
    collector.accept(finalSegment('prompt-' + at, text), at);
    assert.equal(collector.flush(at + duration), text);
    assert.equal(collector.lastTurn.id, 'prompt-' + at);
  }
  assert.equal(collector.flush(8000), null);
});

test('180 ms 内到来的 TCP 和 Redis 独立快问各保留一条提交和原始分段', async () => {
  const { QuestionCollector } = await questions;
  const collector = new QuestionCollector({ now: () => 0 });
  const first = '讲 TCP 握手';
  const second = '怎么防止 Redis 缓存穿透';
  collector.accept(finalSegment('tcp', first), 0);
  collector.accept(finalSegment('redis', second), 180);
  assert.equal(collector.waitMs(180), 870);
  assert.equal(collector.flush(1050), first);
  const tcp = collector.lastTurn;
  assert.equal(collector.waitMs(1050), 180);
  assert.equal(collector.flush(1230), second);
  assert.equal(collector.flush(1231), null);
  assert.deepEqual([tcp, collector.lastTurn].map(turn => [turn.id, turn.revision, turn.rawQuestion]), [
    ['tcp', 1, first], ['redis', 1, second]
  ]);
});

test('文档切分、粒度理由和对照留在一题，后接独立 Redis 问题仍分轮', async () => {
  const { QuestionCollector } = await questions;
  const collector = new QuestionCollector({ now: () => 0 });
  const compound = '文档怎么切？为什么选这个粒度？你会怎么拿另一种粒度做对照？';
  const independent = '怎么防止 Redis 缓存穿透？';
  const raw = compound + independent;
  collector.accept(finalSegment('combined-final', raw), 0);
  assert.equal(collector.flush(650), compound);
  const first = collector.lastTurn;
  assert.equal(collector.waitMs(650), 0);
  assert.equal(collector.flush(650), independent);
  assert.equal(collector.flush(651), null);
  assert.notEqual(collector.lastTurn.id, first.id);
  assert.equal(first.rawQuestion, raw);
  assert.equal(collector.lastTurn.rawQuestion, raw);
});

test('连问及时逐轮提交，语音话题标志用于明确的转场命令', async () => {
  const { QuestionCollector, isQuestion } = await questions;
  const collector = new QuestionCollector({ now: () => 0 });
  const rounds = ['你负责哪块', '为什么这么选', '有什么证据', '换成医疗场景呢'];
  for (const [index, text] of rounds.entries()) {
    const id = 'round-' + index;
    const at = 1800 * index;
    collector.accept(finalSegment(id, text), at);
    assert.equal(collector.flush(at + 1050), text);
    assert.equal(collector.lastTurn.id, id);
    assert.equal(collector.lastTurn.resetTopic, false);
  }
  assert.equal(isQuestion('请问你们当时主要负责哪一块工作'), true);
  assert.equal(isQuestion('确认你负责哪块后，我们再上线。'), false);
  const after = finalSegment('new-topic', '换个话题，讲讲第二个项目的审计设计。');
  assert.equal(collector.startsNewTopic(after), true);
  collector.accept(after, 7200);
  assert.equal(collector.flush(7850), '讲讲第二个项目的审计设计。');
  assert.equal(collector.lastTurn.resetTopic, true);
  assert.equal(collector.lastTurn.rawQuestion, after.text);
});

test('“我是说”在同段、快速分段和首题已提交后传递改口', async () => {
  const { QuestionCollector, isQuestion } = await questions;
  const first = '讲缓存……';
  const correction = '我是说大模型的 KV Cache';
  for (const sameSegment of [true, false]) {
    const collector = new QuestionCollector({ now: () => 0 });
    const separator = sameSegment ? '' : ' ';
    const whole = first + separator + correction;
    collector.accept(finalSegment('cache', sameSegment ? whole : first), 0);
    if (!sameSegment) collector.accept(finalSegment('correction', correction), 180);
    assert.equal(collector.flush(1230), whole);
    assert.equal(collector.flush(1231), null);
    assert.equal(collector.lastTurn.rawQuestion, whole);
    assert.deepEqual(collector.lastTurn.segments.map(segment => segment.rawText), sameSegment ? [whole] : [first, correction]);
  }
  const collector = new QuestionCollector({ now: () => 0 });
  const submitted = '讲讲缓存。';
  collector.accept(finalSegment('cache', submitted), 0);
  assert.equal(collector.flush(650), submitted);
  collector.accept(finalSegment('sincerity', '我是说真的。'), 1500);
  assert.equal(collector.flush(2150), null);
  assert.equal(collector.lastTurn.revision, 1);
  collector.discardIncomplete();
  collector.accept(finalSegment('correction', correction + '。'), 2400);
  assert.equal(collector.flush(3050), submitted + ' ' + correction + '。');
  assert.equal(collector.lastTurn.id, 'cache');
  assert.equal(collector.lastTurn.revision, 2);
  assert.deepEqual(collector.lastTurn.segments.map(segment => segment.rawText), [submitted, correction + '。']);
  collector.accept(finalSegment('unfinished', '我是说。'), 3500);
  assert.equal(collector.waitMs(3500), null);
  assert.equal(collector.flush(4150), null);
  collector.accept(finalSegment('object', '只讲解码阶段。'), 4300);
  assert.equal(collector.flush(4950), submitted + ' ' + correction + '。 我是说。 只讲解码阶段。');
  assert.equal(collector.lastTurn.revision, 3);
  assert.equal(isQuestion('讲缓存的文章很长。'), false);
});

test('术语修改只影响提问文本，按语境保留人名、物理含义和模型术语', async () => {
  const { QuestionCollector, resolveSpeechTerms } = await questions;
  const samples = [
    ['Explain Hannes in the context of Agent tool calling', 'Explain Harness in the context of Agent tool calling'],
    ['Agent 调用工具后，React 怎么决定下一步？', 'Agent 调用工具后，ReAct 怎么决定下一步？'],
    ['前端 react 组件怎么避免重复渲染？', '前端 React 组件怎么避免重复渲染？'],
    ['在 LLM 推理里，k v cache 和 RAG 缓存有什么不同？', '在 LLM 推理里，KV cache 和 RAG 缓存有什么不同？']
  ];
  for (const [raw, expected] of samples) {
    const collector = new QuestionCollector({ now: () => 0 });
    collector.accept(finalSegment('term', raw), 0);
    assert.equal(collector.flush(1050), expected);
    assert.equal(collector.lastTurn.rawQuestion, raw);
    assert.equal(collector.lastTurn.choices, null);
  }
  for (const literal of ['同事 Hannes 负责工具调用吗？', '汽车 wiring Harnes 如何检修？',
    'HNSW 向量索引怎么构建？', 'Redis 缓存的键值里 k v cache 是什么？', 'Redis 缓存的键值里，k v cache 是什么？']) {
    assert.deepEqual(resolveSpeechTerms(literal, '讲讲 Agent 工具调用和推理解码。'), {question:literal, choices:null});
  }
});

test('转场后的术语和含糊追问停止沿用旧会话线索', async () => {
  const { QuestionCollector, uncertainSpeechTerm } = await questions;
  const { spokenTopics } = await spokenContext;
  const collector = new QuestionCollector({ now: () => 0 });
  collector.accept(finalSegment('old', '讲讲 Agent 的工具调用。'), 0);
  assert.equal(collector.flush(650), '讲讲 Agent 的工具调用。');
  collector.accept(finalSegment('same', '那 Hannes 是什么？'), 1800);
  assert.equal(collector.flush(2450), '那 Harness 是什么？');
  collector.accept(finalSegment('different', '换个话题，Hannes 是什么？'), 3600);
  assert.equal(collector.flush(4250), 'Hannes 是什么？');
  assert.equal(collector.lastTurn.resetTopic, true);
  assert.equal(uncertainSpeechTerm(collector.lastTurn.choices), 'harness');
  const lines = [
    { start: 500, end: 1500, generation: 2, text: '另一个会话里用了 LangGraph。' },
    { start: 2500, end: 3600, generation: 3, text: '我们做了 RAG 权限过滤。' },
    { start: 6000, end: 7000, generation: 3, text: '这个项目使用 Redis 缓存。' }
  ];
  const position = { start: 8000, generation: 3 };
  assert.deepEqual(spokenTopics('这个方案怎么验证？', lines, position), ['redis', '缓存', 'rag']);
  assert.deepEqual(spokenTopics('这个方案怎么验证？', lines, { ...position, since: 5000 }), ['redis', '缓存']);
  assert.deepEqual(spokenTopics('这个方案怎么验证权限是否每天生效？', lines, position), []);
});

test('确认返回编号项目后保留目标并清理旧语境，否定句保持原意', async () => {
  const { QuestionCollector, isQuestion, uncertainSpeechTerm } = await questions;
  const oldTopic = '讲讲 Agent 的工具调用。';
  const command = '回到第二个项目';
  for (const punctuation of ['，', ' ']) {
    const collector = new QuestionCollector({ now: () => 0 });
    collector.accept(finalSegment('old-topic', oldTopic), 0);
    assert.equal(collector.flush(650), oldTopic);
    const combined = command + punctuation + '你负责哪块';
    collector.accept(finalSegment('return-and-question', combined), 1800);
    assert.equal(collector.flush(2850), combined);
    assert.equal(collector.lastTurn.resetTopic, true);
    assert.equal(collector.lastTurn.rawQuestion, combined);
  }
  const collector = new QuestionCollector({ now: () => 0 });
  collector.accept(finalSegment('old-topic', oldTopic), 0);
  assert.equal(collector.flush(650), oldTopic);
  const draft = { ...finalSegment('project-return', command), isFinal: false };
  assert.equal(collector.startsNewTopic(draft), false);
  collector.accept(draft, 1800);
  const confirmed = { ...finalSegment('project-return', command), revision: 2 };
  assert.equal(collector.startsNewTopic(confirmed), true);
  collector.accept(confirmed, 2200);
  assert.equal(isQuestion(command), false);
  assert.equal(collector.flush(3250), null);

  const next = 'Hannes 是什么？';
  collector.accept(finalSegment('new-question', next), 21000);
  assert.equal(collector.flush(21650, oldTopic), command + ' ' + next);
  assert.equal(collector.lastTurn.resetTopic, true);
  assert.equal(uncertainSpeechTerm(collector.lastTurn.choices), 'harness');
  assert.deepEqual(collector.lastTurn.segments.map(segment => segment.rawText), [command, next]);

  const negated = finalSegment('negative', '不要回到第二个项目，权限每天变，怎么办？');
  assert.equal(collector.startsNewTopic(negated), false);
  collector.accept(negated, 23000);
  assert.equal(collector.flush(23650), negated.text);
  assert.equal(collector.lastTurn.resetTopic, false);
});
