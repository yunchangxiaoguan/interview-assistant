const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs');
const modulePromise = import('data:text/javascript;base64,' + fs.readFileSync(require.resolve('./questions.js')).toString('base64'));
const segment = (id, text, extra = {}) => ({ segmentId: id, source: 'system', isFinal: true, revision: 1, text, ...extra });

test('project requests submit without a question mark; microphone asides remain editable', async () => {
  const {QuestionCollector, isMicrophoneStatement} = await modulePromise;
  for (const text of ['帮我介绍一下你的多Agent项目。', '请帮我介绍一下你的QC Agent项目。', '给我简单介绍一下我的项目。']) {
    const collector = new QuestionCollector({now:()=>0});
    collector.accept(segment('project',text));
    assert.equal(collector.flush(1000),text);
    assert.equal(isMicrophoneStatement(text),false);
  }
  assert.equal(isMicrophoneStatement('我刚才说错了。'),true);
  assert.equal(isMicrophoneStatement('我可以问个问题吗？'),false);
  assert.equal(isMicrophoneStatement('我做的是质检。讲讲你怎么验证。'),false);
});

test('multi-segment conditions survive a non-question flush', async () => {
  const { QuestionCollector } = await modulePromise;
  const q = new QuestionCollector({ now: () => 0 });
  q.accept(segment('a', '假设只有一个线程，而且不能增加数据库。'), 0);
  assert.equal(q.flush(700), null); assert.equal(q.pending.size, 1);
  q.accept(segment('b', '你会如何保证操作的原子性？'), 1200);
  assert.equal(q.flush(1900), '假设只有一个线程，而且不能增加数据库。 你会如何保证操作的原子性？');
});

test('partial blocks a pending question until final arrives', async () => {
  const { QuestionCollector } = await modulePromise;
  const q = new QuestionCollector({ now: () => 0 });
  q.accept(segment('a', '为什么选Redis？'), 0);
  assert.equal(q.accept(segment('b', '不是问优点', { isFinal: false }), 300).pending, true);
  assert.equal(q.flush(1000), null); assert.equal(q.pending.size, 2);
  q.accept(segment('b', '不是问优点，是问为什么不用数据库。', { revision: 2 }), 1100);
  assert.equal(q.flush(1800), '为什么选Redis？ 不是问优点，是问为什么不用数据库。');
});

test('pending negation revisions replace text; displayed corrections never resubmit', async () => {
  const { QuestionCollector } = await modulePromise;
  const q = new QuestionCollector({ now: () => 0 });
  q.accept(segment('a', 'Python 2有什么变化？'));
  q.accept(segment('a', '不是Python 2，是Python 3有什么变化？', { revision: 2 }));
  assert.equal(q.flush(), '不是Python 2，是Python 3有什么变化？');
  assert.deepEqual(q.accept(segment('a', '不是Python 2，是Python 3有什么变化？', { revision: 2 })), {});
  assert.equal(q.accept(segment('a', '改成Python 3.12有什么变化？', { revision: 3 })).correction, true);
  assert.equal(q.flush(), null);
  assert.equal(q.accept(segment('a', '改成Python 3.12有什么变化？', { revision: 4 })).correction, false);
  assert.deepEqual(q.accept(segment('a', '迟到的partial', { revision: 5, isFinal: false })), {});
});

test('short follow-ups need a recent actually submitted question', async () => {
  const { QuestionCollector } = await modulePromise;
  for (const text of ['那并发场景呢', '那性能呢？', '再具体一点', '具体说说', '举个例子']) {
    const q = new QuestionCollector({ now: () => 0 });
    q.accept(segment('alone', text)); assert.equal(q.flush(), null, text);
    q.clear(); q.accept(segment('base', '解释一下线程安全。')); assert.ok(q.flush());
    q.accept(segment('next', text), 1000); assert.equal(q.flush(1700), text);
  }
  const q = new QuestionCollector({ now: () => 0 });
  q.accept(segment('base', '什么是锁？')); q.flush();
  q.accept(segment('late', '那性能呢'), 60001); assert.equal(q.flush(60700), null);
});

test('spoken interview prompts are recognized without question punctuation', async () => {
  const { QuestionCollector } = await modulePromise;
  for (const text of ['先做个自我介绍。', '请你先做一个简单的自我介绍。', '你给我讲一下你做的项目。', '你先简单介绍一下最近的项目。', '这位同学，请介绍一下你的项目。', '来，候选人请你讲讲最近的项目。']) {
    const q = new QuestionCollector();
    q.accept(segment('a', text)); assert.equal(q.flush(), text);
  }
  for (const text of ['我先做个自我介绍。', '自我介绍已经结束。', '我给你讲一下我做的项目。']) {
    const q = new QuestionCollector(); q.accept(segment('a', text)); assert.equal(q.flush(), null);
  }
});

test('real spoken prompts submit exactly once across partials and repeated finals', async () => {
  const { QuestionCollector } = await modulePromise;
  for (const [partial, text, expected] of [
    ['请你自我', '请你自我介绍一下。', '请你自我介绍一下。'],
    ['来面试者请你', '来面试者请你自我介绍一下，讲讲你自己。', '来面试者请你自我介绍一下，讲讲你自己。'],
    ['好，来来来讲讲解一下你的介绍一下', '好，来来来讲讲解一下你的介绍一下你的简历上的第一个项目，就个多次人体。',
      '来来来讲讲解一下你的介绍一下你的简历上的第一个项目，就个多次人体。']
  ]) {
    const q = new QuestionCollector({ now: () => 0 });
    q.accept(segment('live', partial, { isFinal: false }));
    assert.equal(q.flush(650), null);
    q.accept(segment('live', text, { isFinal: false, revision: 2 }), 700);
    assert.equal(q.flush(1350), null);
    q.accept(segment('live', text, { revision: 3 }), 1400);
    assert.equal(q.flush(2050), expected);
    assert.equal(q.flush(2051), null);
    assert.deepEqual(q.accept(segment('live', text, { revision: 3 }), 2100), {});
    assert.equal(q.accept(segment('live', text, { revision: 4 }), 2200).correction, false);
    assert.deepEqual(q.accept(segment('live', partial, { isFinal: false, revision: 5 }), 2300), {});
    assert.equal(q.flush(2950), null);
  }
});

test('spoken instructions carry their topic in either order without a question mark', async () => {
  const { QuestionCollector } = await modulePromise;
  for (const text of [
    '讲一下你对mcp的理解', '讲下你对 MCP 的理解', '你对 MCP 的理解，展开讲一下',
    '举一个你用 MCP 的例子', '那麻烦你具体说下索引失效的情况', '你对缓存的理解展开讲讲',
    '关于事务隔离，你讲一下', '检索这块，你再具体讲一讲', '举个你们做工具调用的案例',
    '不用锁怎么保证一致性', '说下你是怎样做数据清洗的。', '举个例子说明你是怎么选模型的。',
    '为什么需要缓存呢？', '我们应该如何验证召回呢？', '我该怎么排查缓存故障？',
    '我们先从 RAG 开始，你如何评估召回率？', '不用讲索引类型，你会怎么验证效果？',
    '面试官说：“举个例子。”你怎么理解这句话？', '讲一下，你对 MCP 的理解。',
    '请解释一下：MCP 协议。', '说说，缓存的淘汰策略。', '讲一下。你对 MCP 的理解。'
  ]) {
    const q = new QuestionCollector({ now: () => 0 });
    q.accept(segment('ask', text));
    assert.equal(q.flush(q.waitMs()), text, text);
    assert.equal(q.flush(2500), null);
  }
});

test('a composed follow-up needs context even if ASR adds a question mark', async () => {
  const { QuestionCollector } = await modulePromise;
  for (const text of ['那你再展开讲讲', '那，你能再具体说说吗？', '麻烦您再举一个例子', '能不能再展开讲一下？', '举个具体的例子。']) {
    const q = new QuestionCollector({ now: () => 0 });
    q.accept(segment('alone', text)); assert.equal(q.flush(2000), null, text);
    q.clear(); q.accept(segment('base', '介绍一下工具调用')); assert.ok(q.flush(1100));
    q.accept(segment('follow', text), 2000); assert.equal(q.flush(3100), text);
    q.accept(segment('stale', text), 64000); assert.equal(q.flush(65100), null);
    q.clear(); q.accept(segment('reset', '换个话题，' + text));
    assert.equal(q.flush(2000, '上一个话题'), null);
  }
});

test('ASR pauses inside an instruction wait for its object and preserve the recorded fragments', async () => {
  const { QuestionCollector } = await modulePromise;
  for (const fragments of [
    ['讲', '一下你对 MCP 的理解'], ['讲，', ' 一下你对', 'MCP 的', '理解。'],
    ['讲一下你对', '缓存', '的理解'], ['讲下你的', '项目经历'],
    ['举一个', '你用过的', '例子'], ['举一个你用索引', '排查延迟的例子'],
    ['你对事务的理解。', '展开讲一下。'], ['讲一下，', '你对 MCP 的理解。'],
    ['请解释一下：', 'MCP 协议。'], ['说说。', '缓存的淘汰策略。']
  ]) {
    const q = new QuestionCollector({ now: () => 0 });
    for (const [i, text] of fragments.entries()) {
      const at = i * 1800;
      q.accept(segment(String(i), text), at);
      if (i < fragments.length - 1) {
        assert.equal(q.flush(at + 1600), null, text);
        if (i === 0 && !text.includes('事务')) assert.equal(q.waitMs(at + 1600), null, text);
      }
    }
    const due = (fragments.length - 1) * 1800 + 1600;
    assert.equal(q.flush(due), fragments.map(text => text.trim()).join(' '), fragments.join('/'));
    assert.deepEqual(q.lastTurn.segments.map(entry => entry.rawText), fragments);
    assert.equal(q.flush(due + 1000), null);
  }
});

test('requests quoted, negated or spoken as a candidate answer never start a turn', async () => {
  const { QuestionCollector } = await modulePromise;
  for (const fragments of [
    ['讲一下'], ['讲下你对'], ['我来讲下我对 MCP 的理解'], ['那我再展开讲讲。'],
    ['我先说下，为什么当时用了缓存。'], ['举个例子，我用 MCP 接过检索工具。'], ['举个例子。我用过这个方法。'],
    ['你不用讲下为什么这么做'], ['请不要举一个你用 MCP 的例子。'],
    ['刚才面试官说，讲下你对缓存的理解。'], ['面试官问我：“你怎么做的？”'],
    ['老师让我，', '讲一下你对索引的理解。'], ['你先不用。', '举一个你用缓存的例子。'],
    ['那我先，', '讲下为什么这么选。'], ['分析结果显示服务恢复正常。']
  ]) {
    const q = new QuestionCollector({ now: () => 0 });
    q.accept(segment('base', '介绍一下缓存')); q.flush(1050);
    for (const [i, text] of fragments.entries()) {
      q.accept(segment(String(i), text), 2000 + i * 1500);
      assert.equal(q.flush(3100 + i * 1500), null, fragments.join('/'));
    }
    assert.equal(q.lastTurn.id, 'base');
  }
  const q = new QuestionCollector({ now: () => 0 });
  q.accept(segment('mic', '讲下你对 MCP 的理解', { source: 'mic' }));
  assert.equal(q.flush(1100), null); assert.equal(q.pending.size, 0);
  q.accept(segment('ask', '怎么用索引？')); q.flush(650);
  q.accept(segment('example', '举个例子。'), 1000);
  q.accept(segment('answer', '我在项目里用过组合索引。'), 1300);
  assert.equal(q.flush(2200), null);
});

test('live segments retain the complete spoken project prompt until every segment is final', async () => {
  const { QuestionCollector } = await modulePromise;
  const q = new QuestionCollector({ now: () => 0 });
  q.accept(segment('a', '好，来来来'));
  assert.equal(q.flush(650), null);
  q.accept(segment('b', '讲讲解一下你的介绍一下', { isFinal: false }), 700);
  q.accept(segment('c', '就个多次', { isFinal: false }), 800);
  q.accept(segment('b', '讲讲解一下你的介绍一下你的简历上的第一个项目，', { revision: 2 }), 900);
  assert.equal(q.flush(1550), null);
  q.accept(segment('c', '就个多次人体。', { revision: 2 }), 1600);
  assert.equal(q.flush(2250), '来来来 讲讲解一下你的介绍一下你的简历上的第一个项目， 就个多次人体。');
  assert.equal(q.flush(2900), null);
});

test('isolated what is neither a question nor context for the next question', async () => {
  const { QuestionCollector } = await modulePromise;
  for (const recent of [false, true]) {
    const q = new QuestionCollector({ now: () => 0 });
    if (recent) { q.accept(segment('base', '什么是锁？')); assert.equal(q.flush(), '什么是锁？'); }
    const lastSubmittedAt = q.lastSubmittedAt;
    q.accept(segment('context', '假设不能增加服务器。'), 100);
    for (const [i, text] of ['什么？', '什么?', '什么', '什么。', '嗯嗯，好好好，什么？'].entries()) {
      const at = 200 + i * 1000;
      q.accept(segment('what' + i, '什么', { isFinal: false }), at);
      assert.equal(q.flush(at + 100), null);
      q.accept(segment('what' + i, text, { revision: 2 }), at + 200);
      assert.equal(q.flush(at + 850), null, text);
      assert.equal(q.pending.size, 1);
      assert.equal(q.lastSubmittedAt, lastSubmittedAt);
    }
    q.accept(segment('next', '你会怎么降低延迟？'), 5200);
    assert.equal(q.flush(5850), '假设不能增加服务器。 你会怎么降低延迟？');
    q.accept(segment('what-alone', '什么？'), 6000);
    assert.equal(q.flush(6650), null); assert.equal(q.pending.size, 0);
    q.accept(segment('followup', '那并发场景呢？'), 6700);
    assert.equal(q.flush(7350), '那并发场景呢？');
    q.accept(segment('what-revised', '什么？'), 7400);
    assert.equal(q.flush(8050), null);
    q.accept(segment('what-revised', '什么是事务？', { revision: 2 }), 8100);
    assert.equal(q.flush(8750), '什么是事务？');
  }
});

test('repeated spoken acknowledgements do not contaminate technical questions or follow-ups', async () => {
  const { QuestionCollector } = await modulePromise;
  const q = new QuestionCollector({ now: () => 0 });
  for (const [i, text] of ['嗯嗯。', '好好好。', '好的好的。', '对对对。', '对对对对对啊。', '是的是的。', '行行行。', '嗯嗯，好的好的，对对对。'].entries()) {
    q.accept(segment('ack' + i, text)); assert.equal(q.flush(), null, text);
    assert.equal(q.pending.size, 0, text);
  }
  for (const [i, text, expected] of [
    [0, '嗯嗯，好好好，请你自我介绍一下。', '请你自我介绍一下。'],
    [1, '对对对，Redis 和数据库有什么区别？', 'Redis 和数据库有什么区别？'],
    [2, '嗯嗯，那性能呢？', '那性能呢？'],
    [3, '好的好的，再具体一点。', '再具体一点。'],
    [4, '好好学习平台的缓存如何失效？', '好好学习平台的缓存如何失效？'],
    [5, '对对碰项目怎么保证幂等？', '对对碰项目怎么保证幂等？'],
    [6, '什么是事务？', '什么是事务？']
  ]) {
    q.accept(segment('ask' + i, text)); assert.equal(q.flush(), expected);
    assert.equal(q.flush(), null);
  }
});

test('greetings and audio checks remain transcription only, even around a retained constraint', async () => {
  const { QuestionCollector } = await modulePromise;
  const q = new QuestionCollector();
  for (const [i, text] of ['你好。', '喂，你现在能听清楚我的声音吗？', '能听清吗？', '好的。'].entries()) {
    q.accept(segment('small'+i,text)); assert.equal(q.flush(),null);
  }
  assert.equal(q.pending.size,0);
  q.accept(segment('context','假设不能增加服务器。'));
  q.accept(segment('check','能听', {isFinal:false}));
  q.accept(segment('check','能听见我说话吗？', {revision:2}));
  assert.equal(q.pending.size,1);
  q.accept(segment('ask','好的，你会怎么降低延迟？'));
  assert.equal(q.flush(),'假设不能增加服务器。 你会怎么降低延迟？');
  assert.equal(q.accept(segment('ask','好的，你会怎么降低延迟？', {revision:2})).correction,false);
  q.accept(segment('technical','能听清远场语音的模型如何降低延迟？'));
  assert.equal(q.flush(),'能听清远场语音的模型如何降低延迟？');
});

test('explicit cancellations and examples stay in transcription while interview constraints remain in the question', async () => {
  const { QuestionCollector, isQuestion } = await modulePromise;
  for (const text of ['不用回答，讲一下你对 MCP 的理解只是举例。', '这道题先不用回答，Redis 是什么只是个例子。',
    '麦克风有声音吗？这里有回声吗？', '现在话筒正常吗？我这边有没有回音？']) {
    const q = new QuestionCollector({now: () => 0});
    q.accept(segment('quiet', text));
    assert.equal(isQuestion(text), false, text);
    assert.equal(q.flush(1500), null, text);
    assert.equal(q.pending.size, 0, text);
  }
  const q = new QuestionCollector({now: () => 0});
  q.accept(segment('canceled', '解释一下 MCP。'), 0);
  q.accept(segment('stop', '这题不用回答。'), 280);
  q.accept(segment('quoted', '说说你对 MCP 的理解，我只是举例。'), 420);
  assert.equal(q.flush(1500), null);
  q.accept(segment('new', '不用回答刚才的问题，下一题，说下 Redis 的持久化。'), 2200);
  assert.equal(q.flush(2850), '说下 Redis 的持久化。');
  assert.equal(q.lastTurn.segments[0].rawText, '不用回答刚才的问题，下一题，说下 Redis 的持久化。');
  for (const text of ['不用讲原理，讲实现', '不用回答定义，直接讲实现', '麦克风回声怎么消除？']) {
    q.accept(segment(text, text), 3200);
    assert.equal(q.flush(4600), text);
  }
  q.clear();
  q.accept(segment('condition', '不用讲原理。'), 0);
  q.accept(segment('ask', '讲实现'), 300);
  assert.equal(q.flush(1350), '不用讲原理。 讲实现');
});

test('adjacent independently phrased finals keep their own turn and final segment revisions', async () => {
  const { QuestionCollector } = await modulePromise;
  const q = new QuestionCollector({now: () => 0});
  q.accept(segment('a', '介绍一下 MCP'), 0);
  q.accept(segment('b', '介绍一下', {isFinal: false}), 280);
  assert.equal(q.waitMs(1000), 500);
  q.accept(segment('a', '讲一下 MCP 的接入方式。', {revision: 2}), 450);
  q.accept(segment('b', '介绍一下 Redis', {revision: 2}), 500);
  q.accept(segment('c', '换个话题，讲讲模型量化。'), 600);
  assert.equal(q.waitMs(600), 500);
  assert.equal(q.flush(1100), '讲一下 MCP 的接入方式。');
  assert.equal(q.lastTurn.segments[0].revision, 2);
  assert.equal(q.flush(1550), '介绍一下 Redis');
  assert.equal(q.lastTurn.id, 'b');
  assert.equal(q.flush(1550), '讲讲模型量化。');
  assert.equal(q.lastTurn.resetTopic, true);
  assert.equal(q.pending.size, 0);
  assert.equal(q.flush(2000), null);
});

test('a confirmed skip replaces the pending prompt with only the next topic', async () => {
  const { QuestionCollector, isQuestion } = await modulePromise;
  const next = '如果缓存不能扩容，你会怎么降低回源量？';
  for (const [text, expected] of [
    ['这题先跳过，下一题，' + next, next],
    ['这题先跳过。', null],
    ['这题先跳过，我刚才说的是“先举例，下一题，怎么做缓存？”', null],
  ]) {
    const q = new QuestionCollector({ now: () => 0 });
    q.accept(segment('old', '解释一下索引下推。'), 0);
    q.accept(segment('skip', text, { isFinal: false }), 280);
    assert.equal(q.flush(1000), null);
    q.accept(segment('skip', text, { revision: 2 }), 1100);
    assert.equal(isQuestion(text), !!expected, text);
    assert.equal(q.flush(1800), expected, text);
    if (expected) {
      assert.equal(q.lastTurn.resetTopic, true);
      assert.deepEqual(q.lastTurn.segments.map(s => s.rawText), [text]);
    }
    assert.equal(q.pending.size, 0);
    assert.equal(q.flush(2500), null);
  }
});

test('skipping the most recent of two pending questions keeps the earlier independent one', async () => {
  const { QuestionCollector } = await modulePromise;
  const q = new QuestionCollector({ now: () => 0 });
  q.accept(segment('first', '讲讲你最近的项目。'), 0);
  q.accept(segment('second', '解释一下索引下推。'), 280);
  q.accept(segment('skip', '这题先跳过，下一题，讲讲模型量化。'), 560);
  assert.equal(q.flush(1210), '讲讲你最近的项目。');
  assert.equal(q.flush(1210), '讲讲模型量化。');
  assert.equal(q.flush(2000), null);
});

test('example disclaimers and finished sound checks yield only the live prompt', async () => {
  const { QuestionCollector, isQuestion } = await modulePromise;
  const ask = '如果不能改模型，你会怎么提高召回率？';
  for (const [fragments, expected] of [
    [['为什么不用缓存？我只是举例。真正想问的是，' + ask], ask],
    [['刚才那句“为什么不用缓存？”只是举例。', ask], ask],
    [['为什么不用缓存？我只是举例。'], null],
    [['为什么不用缓存？', '我只是举例。', ask], ask],
    [['我只是举例，比如你会怎么做限流？'], null],
    [['我只是举例，比如你会怎么做限流？下一题，讲讲你的项目。'], '讲讲你的项目。'],
    [['上次面试官问我为什么不用缓存？你会怎么评估召回？'], '上次面试官问我为什么不用缓存？你会怎么评估召回？'],
    [['上次面试官问我：“为什么不用缓存？”我现在想问，你会怎么评估召回？'], '上次面试官问我：“为什么不用缓存？”我现在想问，你会怎么评估召回？'],
    [['麦克风听得清吗？好，那你讲讲最近的项目。'], '那你讲讲最近的项目。'],
    [['声音没问题了，' + ask], ask],
    [['好，试音结束了，先讲讲你最近的项目。'], '先讲讲你最近的项目。'],
    [['麦克风听得清吗？声音没问题了。'], null],
    [['面试官说：“我只是举例。”你怎么理解这句话？'], '面试官说：“我只是举例。”你怎么理解这句话？'],
    [['声音没问题了以后，怎么验证回声消除效果？'], '声音没问题了以后，怎么验证回声消除效果？'],
    [['这题先跳过缓存层，你会怎么查数据库？'], '这题先跳过缓存层，你会怎么查数据库？'],
  ]) {
    const q = new QuestionCollector({ now: () => 0 });
    fragments.forEach((text, i) => q.accept(segment(String(i), text), i * 280));
    assert.equal(isQuestion(fragments.at(-1)), !!expected, fragments.join(' / '));
    assert.equal(q.flush(1500), expected, fragments.join(' / '));
    if (expected) assert.equal(q.lastTurn.segments.at(-1).rawText, fragments.at(-1));
    assert.equal(q.pending.size, 0);
    assert.equal(q.flush(2500), null);
  }
});

test('a trailing spoken condition waits across a sentence break and binds the next question', async () => {
  const { QuestionCollector } = await modulePromise;
  const q = new QuestionCollector({ now: () => 0 });
  const first = '先说说限流怎么做。假设只有一台服务器。';
  const next = '你会把限流放在哪一层？';
  q.accept(segment('first', first), 0);
  assert.equal(q.waitMs(1100), null);
  assert.equal(q.flush(1100), null);
  q.accept(segment('next', next), 1500);
  assert.equal(q.flush(2150), first + ' ' + next);
  assert.equal(q.pending.size, 0);
  q.accept(segment('complete', '如果只有一台服务器怎么做限流？'), 3000);
  assert.equal(q.flush(3650), '如果只有一台服务器怎么做限流？');
  q.accept(segment('complete2', '如果服务器只能用一台你会怎么做限流'), 4000);
  q.accept(segment('independent', '讲讲你最近的项目。'), 4280);
  assert.equal(q.flush(5100), '如果服务器只能用一台你会怎么做限流');
  assert.equal(q.flush(5100), '讲讲你最近的项目。');
});

test('adjacent compound instructions and pending questions with conditions stay in one turn', async () => {
  const { QuestionCollector } = await modulePromise;
  const q = new QuestionCollector({now: () => 0});
  for (const [first, next] of [
    ['解释一下 MCP。', '然后说说它的权限设计。'],
    ['讲一下怎么做评测。', '举一个实际业务的例子。'],
    ['说说如何控制超时，如果外部接口始终返回空', '这时候能不能根据证据状态提前退出？'],
    ['解释一下检索增强生成，先假设模型权重完全动不了', '具体该怎么降低知识库漏召回？'],
  ]) {
    q.clear(); q.accept(segment('first', first), 0); q.accept(segment('next', next), 280);
    assert.equal(q.flush(1400), first + ' ' + next);
    assert.deepEqual(q.lastTurn.segments.map(entry => entry.segmentId), ['first', 'next']);
    assert.equal(q.pending.size, 0);
  }
});

test('topic switches keep completed updates but discard abandoned and partial prompts', async () => {
  const { QuestionCollector } = await modulePromise;
  const q = new QuestionCollector({now: () => 0});
  q.accept(segment('base', '解释一下向量数据库。'), 0);
  assert.equal(q.flush(650), '解释一下向量数据库。');
  q.accept(segment('filter', '补充一个条件，只说权限过滤。'), 900);
  q.accept(segment('new', '换个话题，讲一下模型量化。'), 1180);
  assert.equal(q.flush(1550), '解释一下向量数据库。 补充一个条件，只说权限过滤。');
  assert.equal(q.lastTurn.revision, 2);
  assert.equal(q.flush(1830), '讲一下模型量化。');
  q.clear();
  q.accept(segment('abandoned', '讲一下你对', {isFinal:false}), 0);
  q.accept(segment('switch', '换个话', {isFinal:false}), 280);
  q.accept(segment('switch', '换个话题，说下 Redis 的持久化。', {revision:2}), 560);
  assert.equal(q.flush(1210), '说下 Redis 的持久化。');
  assert.equal(q.lastTurn.segments.length, 1);
  assert.deepEqual(q.accept(segment('abandoned', 'Agent 的理解。', {revision:2}), 1300), {});
});

test('personal statements and microphone speech do not independently submit', async () => {
  const { QuestionCollector } = await modulePromise;
  for (const text of ['我正在介绍项目。', '我知道为什么要用缓存。', '我们已经了解列表和元组的区别。', 'I know why the cache is useful.']) {
    const q = new QuestionCollector({ now: () => 0 });
    q.accept(segment('a', text)); assert.equal(q.flush(), null, text);
  }
  const q = new QuestionCollector({ now: () => 0 });
  assert.deepEqual(q.accept(segment('mic', '什么是并发？', { source: 'mic' })), {});
  assert.equal(q.flush(), null);
  q.accept(segment('system', '可以介绍一下你的方案吗？')); assert.ok(q.flush());
  q.clear(); q.accept(segment('statement', '我们已经了解当前约束'));
  assert.equal(q.flush(), null);
  q.accept(segment('question', '如何解决并发问题'));
  assert.equal(q.flush(), '我们已经了解当前约束 如何解决并发问题');
});

test('TTL expires an unfinished group and stale revisions cannot revive it', async () => {
  const { QuestionCollector } = await modulePromise;
  const q = new QuestionCollector({ now: () => 0, ttlMs: 1000 });
  q.accept(segment('a', '为什么', { isFinal: false }), 0);
  q.accept(segment('a', '为什么不使用', { isFinal: false, revision: 2 }), 900);
  assert.equal(q.flush(1000), null); assert.equal(q.pending.size, 1);
  assert.equal(q.flush(1900), null); assert.equal(q.pending.size, 0);
  assert.deepEqual(q.accept(segment('a', '为什么不使用锁？', { revision: 3 }), 2000), {});
  q.accept(segment('fresh', '如何解决新问题？'), 2100); assert.equal(q.flush(2500), '如何解决新问题？');
});

test('segment/character/history limits do not truncate only the negation', async () => {
  const { QuestionCollector } = await modulePromise;
  const q = new QuestionCollector({ now: () => 0, maxSegments: 2, maxChars: 100, maxHistory: 4 });
  q.accept(segment('a', '不能增加服务器。')); q.accept(segment('b', '还不能增加数据库。'));
  assert.equal(q.accept(segment('c', '怎样提高并发？')).discarded, true);
  assert.equal(q.flush(), null); assert.equal(q.pending.size, 0);
  for (let i = 0; i < 10; i++) { q.accept(segment('new' + i, '什么是原子性？')); q.flush(); }
  assert.ok(q.segments.size <= 4);
  const chars = new QuestionCollector({ now: () => 0, maxChars: 6 });
  assert.equal(chars.accept(segment('huge', '为什么不使用分布式数据库？')).discarded, true);
  assert.equal(chars.flush(), null);
  assert.ok([...chars.segments.values()].every(entry => entry.text.length <= 6));
});

test('clear removes partials, dedup and context; injected clock controls expiry', async () => {
  const { QuestionCollector } = await modulePromise;
  let now = 0;
  const q = new QuestionCollector({ now: () => now, ttlMs: 1000 });
  q.accept(segment('a', '什么是缓存？')); assert.ok(q.flush());
  q.accept(segment('b', '下一题', { isFinal: false }));
  q.clear(); assert.equal(q.pending.size, 0); assert.equal(q.segments.size, 0);
  q.accept(segment('a', '再具体一点')); assert.equal(q.flush(), null);
  now = 1001; assert.equal(q.flush(), null); assert.equal(q.pending.size, 0);
  q.clear(); q.accept(segment('a', '什么是缓存？')); assert.equal(q.flush(), '什么是缓存？');
});

test('audible term evidence beats recent context and ambiguous React has explicit choices', async () => {
  const { QuestionCollector, resolveSpeechTerms } = await modulePromise;
  const agent = '你这个 Agent 用 react，工具返回以后怎么决定下一步？';
  const frontend = 'React 里状态变化后，组件为什么重新渲染？';
  assert.deepEqual(resolveSpeechTerms(agent, frontend), { question: agent.replace('react', 'ReAct'), choices: null });
  assert.deepEqual(resolveSpeechTerms(frontend, agent), { question: frontend, choices: null });
  assert.equal(resolveSpeechTerms('讲讲 react。', agent).question, '讲讲 ReAct。');
  assert.equal(resolveSpeechTerms('讲讲 react。', frontend).question, '讲讲 前端 React。');
  assert.deepEqual(resolveSpeechTerms('讲讲 react。').choices, ['Agent 的 ReAct', '前端 React']);
  assert.deepEqual(resolveSpeechTerms('Agent 的 react 和前端 react 有什么区别？'), { question: 'Agent 的 ReAct 和前端 React 有什么区别？', choices: null });
  const q = new QuestionCollector({ now: () => 0 });
  q.accept(segment('agent', agent)); q.flush();
  q.accept(segment('topic', '换个话题，讲讲 react。'), 3000); q.flush(3650, agent);
  assert.equal(q.lastTurn.resetTopic, true); assert.deepEqual(q.lastTurn.choices, ['Agent 的 ReAct', '前端 React']);
  const selected = q.chooseTerm('topic', 1, '前端 React');
  assert.equal(selected.id, 'topic'); assert.equal(selected.revision, 2); assert.equal(selected.choices, null);
  assert.equal(selected.segments[0].rawText, '换个话题，讲讲 react。');
  q.accept(segment('constraint', '补充一个限制，只做概念解释。'), 4200); q.flush(4850);
  assert.equal(q.lastTurn.revision, 3); assert.match(q.lastTurn.question, /前端 React/);
  assert.equal(q.lastTurn.choices, null);
});

test('spoken React clarification completes the same turn and retains both originals', async () => {
  const { QuestionCollector } = await modulePromise;
  for (const [response, term] of [['指的是前端。', 'React'], ['我说的是工具调用以后怎么决定下一步？', 'ReAct']]) {
    const q = new QuestionCollector({ now: () => 0 });
    q.accept(segment('open', '讲讲 react。')); q.flush(650);
    assert.equal(q.lastTurn.choices?.length, 2);
    q.accept(segment('clarify', response, { isFinal: false }), 1000);
    assert.equal(q.flush(2000), null);
    q.accept(segment('clarify', response, { revision: 2 }), 2100);
    assert.match(q.flush(2750), new RegExp('讲讲 (?:前端 )?' + term));
    assert.equal(q.lastTurn.id, 'open'); assert.equal(q.lastTurn.revision, 2); assert.equal(q.lastTurn.choices, null);
    assert.deepEqual(q.lastTurn.segments.map(entry => entry.rawText), ['讲讲 react。', response]);
  }
});

test('literal words and identifiers stay verbatim even beside technical cues or after a technical question', async () => {
  const { resolveSpeechTerms } = await modulePromise;
  const context = 'Agent 的 ReAct 调用工具时，知识库向量检索和 Redis 缓存分别做什么？';
  for (const text of [
    'How did the Agent team react to the news?',
    'What did you clean with a rag?',
    '智能体用工具查物料编号 M C P，库存还能查到吗？',
    'Agent 项目名叫 react，知识库项目名为 a rag，前端怎么排版？',
    '技术栈里有一个工具叫 ReEdies，它有缓存吗？',
    '缓存服务的名字就叫 reedies，请保留这个拼写。',
    '产品名「lograph」要出现在 LangChain 文档的什么位置？',
    '知识库上传一个二一G 的文件，怎么分片上传？'
  ]) assert.deepEqual(resolveSpeechTerms(text, context), { question: text, choices: null }, text);
  assert.deepEqual(resolveSpeechTerms('工具查物料编号 M C P，智能体通过 M C P 怎样发现工具？'), {
    question: '工具查物料编号 M C P，智能体通过 MCP 怎样发现工具？', choices: null
  });
  assert.deepEqual(resolveSpeechTerms('技术栈用了 MySQL 和 reedies ，缓存怎么过期？'), {
    question: '技术栈用了 MySQL 和 Redis ，缓存怎么过期？', choices: null
  });
  assert.equal(resolveSpeechTerms('那 reedies 呢？', '项目用了 Redis 做缓存吗？').question, '那 Redis 呢？');
  assert.deepEqual(resolveSpeechTerms('reedies 怎么用？'), { question: 'reedies 怎么用？', choices: ['Redis', '其他术语（手动修正）'] });
  assert.equal(resolveSpeechTerms('How would a rag pipeline use vector search?').question, 'How would a RAG pipeline use vector search?');
  assert.deepEqual(resolveSpeechTerms('Agent 负责工具调用，前端这边 react 的 props 怎么传？'), {
    question: 'Agent 负责工具调用，前端这边 React 的 props 怎么传？', choices: null
  });
  assert.deepEqual(resolveSpeechTerms('Agent 和前端都在这个系统里，react 是怎么用的？', '刚才讲的是前端 React'), {
    question: 'Agent 和前端都在这个系统里，react 是怎么用的？', choices: ['Agent 的 ReAct', '前端 React']
  });
});

test('English provider finals and manually selected transcript use current domain and topic cues', async () => {
  const { QuestionCollector, resolveSpeechTerms } = await modulePromise;
  // Paraformer final captured with synthetic input in interview-validation-0106/asr-compare.json.
  const providerFinal = 'How would you connect fast api, reedies and Kafka to a langchain rag pipeline in Python? ';
  const expected = 'How would you connect fast api, Redis and Kafka to a langchain RAG pipeline in Python?';
  const q = new QuestionCollector({ now: () => 0 });
  q.accept(segment('paraformer', providerFinal));
  assert.equal(q.flush(650), expected);
  assert.equal(q.lastTurn.rawQuestion, providerFinal);
  assert.equal(q.lastTurn.choices, null);
  assert.deepEqual(resolveSpeechTerms(providerFinal), { question: expected + ' ', choices: null });
  assert.deepEqual(resolveSpeechTerms('How do you set the cache TTL in reedies?'), {
    question: 'How do you set the cache TTL in Redis?', choices: null
  });
  const agent = 'How does the agent use react for tool calling?';
  const frontend = 'Why does ReAct render components that use JSX and hooks?';
  assert.deepEqual(resolveSpeechTerms(agent, frontend), {
    question: 'How does the agent use ReAct for tool calling?', choices: null
  });
  assert.deepEqual(resolveSpeechTerms(frontend, agent), {
    question: 'Why does React render components that use JSX and hooks?', choices: null
  });
  const literal = 'How did you react to the news?';
  assert.deepEqual(resolveSpeechTerms(literal, agent), { question: literal, choices: null });
  for (const text of ['好，接下来我们换个话题，讲讲 react。', '不用回答刚才的问题，下一题，讲讲 react。']) {
    assert.deepEqual(resolveSpeechTerms(text, agent), { question: text, choices: ['Agent 的 ReAct', '前端 React'] });
  }
});

test('database cache operations disambiguate two observed English ASR spellings while names, cash and part numbers stay literal', async () => {
  const {resolveSpeechTerms} = await modulePromise;
  const database = 'Why put Rees in front of MySQL for session lookups?';
  const cache = "When do we evict stale keys from ree's cash?";
  assert.equal(resolveSpeechTerms(database).question, database.replace('Rees','Redis'));
  assert.equal(resolveSpeechTerms(cache).question, cache.replace("ree's cash",'Redis cache'));
  for (const text of [
    'The part number is reedies seven and the record is stored in MySQL.',
    'Ask Rees to review the MySQL cache.',
    "How much is Ree's cash worth?",
    'How did the agent react yesterday?',
    'The project is named Rees in front of MySQL for session lookups.'
  ]) assert.deepEqual(resolveSpeechTerms(text, database), {question:text,choices:null});
});

test('term evidence survives a natural follow-up and stops at independent, expired or switched topics', async () => {
  const { QuestionCollector } = await modulePromise;
  const agent = 'Agent 的 ReAct 怎样根据工具返回决定下一步？';
  const q = new QuestionCollector({ now: () => 0, ttlMs: 3000, followupTtlMs: 7000 });
  const speak = (id, text, at, previous) => {
    q.accept(segment(id, text), at);
    return q.flush(at + 650, previous);
  };
  speak('base', agent, 0);
  assert.equal(speak('example', '再具体一点。', 1500), '再具体一点。');
  assert.equal(speak('follow', '那 react 呢？', 3000), '那 ReAct 呢？');
  speak('unrelated', '为什么需要线程池？', 4500);
  assert.equal(speak('unknown', '讲讲 react。', 6000, agent), '讲讲 react。');
  const ambiguous = q.lastTurn;
  assert.equal(ambiguous.choices?.length, 2);
  assert.equal(speak('front', 'React 的 props 怎么传给子组件？', 7500), 'React 的 props 怎么传给子组件？');
  assert.equal(q.lastTurn.id, 'front');
  assert.equal(q.lastTurn.revision, 1);
  assert.equal(speak('reset', '接下来我们换个话题，讲讲 react。', 9000), '讲讲 react。');
  assert.equal(q.lastTurn.resetTopic, true);
  assert.equal(q.lastTurn.choices?.length, 2);
  assert.equal(q.lastTurn.rawQuestion, '接下来我们换个话题，讲讲 react。');

  speak('base2', agent, 10500);
  assert.equal(speak('marker', '下一题。', 12000), null);
  assert.equal(speak('after-marker-expired', '讲讲 react。', 15500, agent), '讲讲 react。');
  assert.equal(q.lastTurn.choices?.length, 2);
  speak('base3', agent, 17000);
  assert.equal(speak('after-context-expired', '讲讲 react。', 25000, agent), '讲讲 react。');
  assert.equal(q.lastTurn.choices?.length, 2);
});

test('a spoken Redis clarification updates the same question without a selection', async () => {
  const { QuestionCollector } = await modulePromise;
  const q = new QuestionCollector({ now: () => 0 });
  q.accept(segment('term', '讲讲 reedies。'));
  assert.equal(q.flush(650), '讲讲 reedies。');
  assert.equal(q.lastTurn.choices?.[0], 'Redis');
  q.accept(segment('clarification', 'Redis。'), 1500);
  assert.equal(q.flush(2150), '讲讲 Redis。 Redis。');
  assert.equal(q.lastTurn.id, 'term');
  assert.equal(q.lastTurn.choices, null);
  assert.equal(q.lastTurn.rawQuestion, '讲讲 reedies。 Redis。');
});

test('normalized questions keep every provider final and its revision', async () => {
  const { QuestionCollector } = await modulePromise;
  const q = new QuestionCollector({ now: () => 0 });
  const first = ' 好的，技术栈是 MySQL 和 reedies。 ';
  const second = ' 缓存用了什么过期策略？ ';
  q.accept(segment('stack', first, { revision: 2 }));
  q.accept(segment('ask', second, { revision: 4 }), 220);
  assert.equal(q.flush(870), '技术栈是 MySQL 和 Redis。 缓存用了什么过期策略？');
  assert.equal(q.lastTurn.rawQuestion, [first, second].join(' '));
  assert.deepEqual(q.lastTurn.segments.map(({ segmentId, revision, rawText }) => [segmentId, revision, rawText]), [
    ['stack', 2, first], ['ask', 4, second]
  ]);
});

test('LangGraph and RAG aliases only change the answer question with supporting evidence', async () => {
  const { QuestionCollector, resolveSpeechTerms } = await modulePromise;
  assert.equal(resolveSpeechTerms('lograph 怎么处理异常？').question, 'lograph 怎么处理异常？');
  assert.equal(resolveSpeechTerms('lograph 怎么处理异常？', 'LangChain 的编排怎么做？').question, 'LangGraph 怎么处理异常？');
  assert.equal(resolveSpeechTerms('二一G 这个型号是什么？').question, '二一G 这个型号是什么？');
  const q = new QuestionCollector({ now: () => 0 });
  const graph = '好的，lograph 的条件边怎么走？';
  q.accept(segment('graph', graph)); assert.equal(q.flush(650), 'LangGraph 的条件边怎么走？');
  assert.equal(q.lastTurn.segments[0].rawText, graph);
  const rag = '二一G 的向量检索为什么漏召回？';
  q.accept(segment('rag', rag), 8000); assert.equal(q.flush(8650), 'RAG 的向量检索为什么漏召回？');
  assert.equal(q.lastTurn.segments[0].rawText, rag);
});

test('split English terms require domain cues, and a bare RAG homophone asks for clarification', async () => {
  const { QuestionCollector, resolveSpeechTerms, editSpeechTerm } = await modulePromise;
  const q = new QuestionCollector({ now: () => 0 });
  for (const [heard, normalized] of [
    ['讲讲 lang graph 的节点怎样在审核后继续。', '讲讲 LangGraph 的节点怎样在审核后继续。'],
    ['re ranker 能把候选文档排个序吗？', 'reranker 能把候选文档排个序吗？'],
    ['融合名次时 R R F 用各通道的哪个字段？', '融合名次时 RRF 用各通道的哪个字段？'],
    ['智能体通过 M C P 怎样发现工具？', '智能体通过 MCP 怎样发现工具？'],
    ['预填充后 K V cache 里的 token 还能复用多久？', '预填充后 KV cache 里的 token 还能复用多久？'],
    ['机房的 M C P 按钮接到哪里？', '机房的 M C P 按钮接到哪里？'],
    ['Redis 上的 K V cache 怎么设置过期时间？', 'Redis 上的 K V cache 怎么设置过期时间？']
  ]) assert.deepEqual(resolveSpeechTerms(heard), { question: normalized, choices: null });
  q.accept(segment('homophone', '介绍一下二一G。')); assert.equal(q.flush(650), '介绍一下二一G。');
  assert.deepEqual(q.lastTurn.choices, ['检索增强生成（RAG）', editSpeechTerm]);
  q.accept(segment('intent', '我说的是检索增强生成。'), 1800);
  assert.match(q.flush(2450), /介绍一下RAG/); assert.equal(q.lastTurn.id, 'homophone');
  assert.equal(q.lastTurn.choices, null);
});

test('口语指令在首句上下文之后仍能判题，倒装音频检查只转写', async () => {
  const { QuestionCollector } = await modulePromise;
  const q = new QuestionCollector({ now: () => 0 });
  q.accept(segment('audio', '现在您这边能听清我的声音吗？'));
  assert.equal(q.flush(650), null); assert.equal(q.pending.size, 0);
  for (const [i, text] of ['开始聊项目以前，先聊聊你自己的学习和工作。', '你做的前一个项目，把你的职责讲一下。'].entries()) {
    q.accept(segment('invite' + i, text), 1000 + 1000 * i);
    assert.equal(q.flush(1650 + 1000 * i), text);
  }
});

test('a paused opener and half-spoken restriction wait for the final half of the question', async () => {
  const { QuestionCollector } = await modulePromise;
  for (const pause of [300, 800, 1500, 2000]) {
    const q = new QuestionCollector({ now: () => 0 });
    q.accept(segment('open', '解释一下 RAG……'));
    assert.equal(q.waitMs(pause), 2200 - pause);
    q.accept(segment('limit', '在不能重训模型的情况下。'), pause);
    assert.equal(q.waitMs(pause + 650), null);
    assert.equal(q.flush(pause + 650), null);
    q.accept(segment('tail', '如何减少漏', { isFinal: false }), pause + 700);
    assert.equal(q.waitMs(pause + 900), null);
    q.accept(segment('tail', '如何减少漏召回？', { revision: 2 }), pause + 1000);
    assert.equal(q.waitMs(pause + 1400), 250);
    assert.equal(q.flush(pause + 1650), '解释一下 RAG…… 在不能重训模型的情况下。 如何减少漏召回？');
    assert.equal(q.lastTurn.revision, 1); assert.equal(q.flush(pause + 2300), null);
  }
});

test('confirmed corrections, constraints and linked subquestions revise the visible turn', async () => {
  const { QuestionCollector } = await modulePromise;
  const q = new QuestionCollector({ now: () => 0 });
  q.accept(segment('first', '你们为什么用了 Redis？', { providerEndMs: 1200 })); q.flush(650);
  q.accept(segment('wait', '不对。', { providerStartMs: 2700 }), 2100);
  assert.equal(q.flush(2750), null); assert.equal(q.waitMs(2750), null);
  q.accept(segment('correct', '我问的是为什么没用 Redis。', { providerEndMs: 4100 }), 2850);
  assert.equal(q.flush(3500), '你们为什么用了 Redis？ 不对。 我问的是为什么没用 Redis。');
  assert.equal(q.lastTurn.id, 'first'); assert.equal(q.lastTurn.revision, 2);
  q.accept(segment('limit', '补充一个条件，只说你负责的项目。'), 4400);
  assert.match(q.flush(5050), /为什么没用 Redis。 补充一个条件，只说你负责的项目。$/);
  assert.equal(q.lastTurn.revision, 3);
  q.accept(segment('follow', '那如果数据翻十倍呢？'), 6000); assert.equal(q.flush(6650), '那如果数据翻十倍呢？');
  assert.equal(q.lastTurn.id, 'follow');
  q.accept(segment('chunk', '怎么分块？', { providerEndMs: 9000 }), 9000); q.flush(9650);
  q.accept(segment('size', '为什么用这个粒度？', { providerStartMs: 11000, providerEndMs: 12000 }), 12000); q.flush(12650);
  q.accept(segment('proof', '怎么证明比另一个好？', { providerStartMs: 14200 }), 14200);
  assert.equal(q.flush(14850), '怎么分块？ 为什么用这个粒度？ 怎么证明比另一个好？');
  assert.equal(q.lastTurn.id, 'chunk'); assert.equal(q.lastTurn.revision, 3);
});

test('a final ASR correction of the active turn replaces one fragment and keeps the rest', async () => {
  const { QuestionCollector } = await modulePromise;
  const q = new QuestionCollector({ now: () => 0 });
  q.accept(segment('a', '为什么用 Redis？'));
  q.accept(segment('b', '以及有哪种替代方案？')); q.flush(650);
  const oldTurn = q.lastTurn;
  const updated = segment('a', '为什么没用 Redis？', { revision: 2 });
  assert.equal(q.accept(updated, 900, { reviseSubmitted: true }).pending, true);
  assert.equal(q.flush(1550), '为什么没用 Redis？ 以及有哪种替代方案？');
  assert.equal(q.lastTurn.id, oldTurn.id); assert.equal(q.lastTurn.revision, 2);
  assert.equal(oldTurn.segments[0].rawText, '为什么用 Redis？');
  assert.deepEqual(q.accept(updated, 1600, { reviseSubmitted: true }), {});
  assert.equal(q.flush(2250), null);
});

test('a confirmed question survives the 15s boundary and later independent partials', async () => {
  const { QuestionCollector } = await modulePromise;
  const q = new QuestionCollector({ now: () => 0 });
  q.accept(segment('long', '解释一下', {isFinal:false}), 0);
  q.accept(segment('long', '解释一下 Redis。', {revision:2}), 14500);
  assert.equal(q.waitMs(15000), 150);
  assert.equal(q.flush(15150), '解释一下 Redis。');
  q.clear();
  q.accept(segment('one', '解释一下 TCP 握手。'), 0);
  q.accept(segment('two', '介绍一下 Redis', {isFinal:false}), 200);
  assert.equal(q.waitMs(200), 450);
  assert.equal(q.flush(650), '解释一下 TCP 握手。');
  assert.equal(q.flush(1000), null);
  q.accept(segment('two', '介绍一下 Redis 持久化。', {revision:2}), 3000);
  assert.equal(q.flush(3650), '介绍一下 Redis 持久化。');
});

test('independent fast questions retain distinct turns across or within a provider final', async () => {
  const { QuestionCollector } = await modulePromise;
  const one = '解释一下 TCP 握手。', two = '怎么防止 Redis 缓存穿透？';
  for (const same of [false,true]) {
    const q = new QuestionCollector({now:()=>0});
    q.accept(segment('a', same ? one + two : one), 0);
    if (!same) q.accept(segment('b', two), 300);
    assert.equal(q.flush(650), one);
    const first = q.lastTurn;
    assert.equal(q.flush(950), two);
    assert.notEqual(q.lastTurn.id, first.id);
    assert.deepEqual(q.lastTurn.segments.map(s=>[s.segmentId,s.revision,s.rawText]), [[same?'a':'b',1,same?one+two:two]]);
    assert.equal(q.flush(1600), null);
  }
});

test('revising a multi-question final updates only the active turn and keeps original evidence', async () => {
  const { QuestionCollector } = await modulePromise;
  const q = new QuestionCollector({now:()=>0});
  const first = 'TCP 握手是什么？', second = 'Redis 持久化有哪些方式？', revised = 'Redis 淘汰策略有哪些？';
  q.accept(segment('ab',first + second));
  assert.equal(q.flush(650),first);
  const firstTurn = q.lastTurn;
  assert.equal(q.flush(650),second);
  const secondId = q.lastTurn.id;
  q.accept(segment('ab',first + revised,{revision:2}),1000,{reviseSubmitted:true});
  assert.equal(q.flush(1650),revised);
  assert.equal(q.lastTurn.id,secondId);
  assert.equal(q.lastTurn.revision,2);
  assert.equal(q.lastTurn.segments[0].rawText,first+revised);
  assert.equal(firstTurn.segments[0].rawText,first+second);
  assert.equal(q.flush(2000),null);
});

test('English sound checks and indirect statements do not trigger questions; English stops close a turn', async () => {
  const { isQuestion, QuestionCollector } = await modulePromise;
  for (const text of ['Can you hear me?', 'Hello, can you hear me clearly?', 'How are you?',
    'This graph shows how Redis uses memory.', '听得到吗？', '声音可以吗？', '你吃饭了吗？', '喂喂喂，你这边能听得到我说话吗？']) assert.equal(isQuestion(text),false,text);
  for (const text of ['Does Redis support transactions', 'How does audio echo cancellation work?',
    'Can you hear me? Explain Redis persistence.', 'Explain Redis persistence.']) assert.equal(isQuestion(text),true,text);
  const q = new QuestionCollector({now:()=>0});
  q.accept(segment('en','Explain Redis persistence.'));
  assert.equal(q.waitMs(0),650);
});

test('an ambiguous partial has bounded hold time; a later complete independent question can overtake an earlier partial', async () => {
  const { QuestionCollector } = await modulePromise;
  const q = new QuestionCollector({now:()=>0});
  q.accept(segment('tcp','解释一下 TCP 握手。'),0);
  q.accept(segment('next','介绍一下',{isFinal:false}),280);
  assert.equal(q.flush(1499),null);
  assert.equal(q.flush(1500),'解释一下 TCP 握手。');
  assert.equal(q.waitMs(2000),null);
  q.accept(segment('next','介绍一下 Redis 缓存',{isFinal:false,revision:2}),3000);
  q.accept(segment('third','讲讲 MySQL 事务。'),3200);
  assert.equal(q.flush(3850),'讲讲 MySQL 事务。');
  q.accept(segment('next','介绍一下 Redis 缓存策略。',{revision:3}),5000);
  assert.equal(q.flush(5650),'介绍一下 Redis 缓存策略。');
});

test('within a single final, quotes, cancellation and dependent conditions retain their scope', async () => {
  const { QuestionCollector } = await modulePromise;
  const q = new QuestionCollector({now:()=>0});
  const a = '解释一下 TCP。', b = '介绍一下 Redis。', c = '什么是 JVM？';
  for (const separate of [true,false]) {
    q.clear();
    q.accept(segment('ab', separate ? a+b : a+b+'这题先跳过。下一题，'+c));
    if (separate) q.accept(segment('skip','这题先跳过。下一题，'+c),300);
    assert.equal(q.flush(950),a);
    assert.equal(q.flush(950),c);
    assert.equal(q.flush(1600),null);
  }
  q.clear();
  q.accept(segment('ab',a+b));
  q.accept(segment('extra','以及它的持久化策略。'),120);
  q.accept(segment('stop','这题先跳过。'),220);
  assert.equal(q.flush(900),a);
  assert.equal(q.flush(1000),null);
  for (const text of ['解释一下 TCP。以及它如何处理丢包？', '如果不能增加内存，怎么防止 Redis 缓存穿透？',
    '面试官刚才说“Redis 是什么？TCP 是什么？”你怎么理解这两个问题？']) {
    q.clear(); q.accept(segment('single',text));
    assert.equal(q.flush(650),text);
    assert.equal(q.flush(650),null);
  }
});

test('a revision between two questions in one final preserves the pending suffix and stable turn IDs', async () => {
  const {QuestionCollector} = await modulePromise;
  const q = new QuestionCollector({now:()=>0});
  const a='TCP 握手是什么？', revised='TCP 挥手是什么？', b='Redis 持久化有哪些方式？';
  q.accept(segment('one',a+b));
  assert.equal(q.flush(650),a);
  const firstId=q.lastTurn.id;
  q.accept(segment('one',revised+b,{revision:2}),651,{reviseSubmitted:true});
  assert.equal(q.flush(1301),revised);
  assert.equal(q.lastTurn.id,firstId);
  assert.equal(q.lastTurn.revision,2);
  assert.equal(q.flush(1301),b);
  assert.notEqual(q.lastTurn.id,firstId);
  assert.deepEqual(q.lastTurn.segments.map(s=>[s.segmentId,s.rawText,s.revision]),[['one',revised+b,2]]);
  assert.equal(q.flush(2300),null);
});

test('a delayed timer still submits completed finals while paused conditions expire; rapid comma-separated questions stay distinct', async () => {
  const {QuestionCollector} = await modulePromise;
  const q = new QuestionCollector({now:()=>0});
  const rapid='TCP 握手是什么，Redis 持久化有哪些方式？';
  q.accept(segment('batch',rapid));
  assert.equal(q.flush(16000),'TCP 握手是什么');
  assert.equal(q.flush(16001),'Redis 持久化有哪些方式？');
  assert.equal(q.lastTurn.segments[0].rawText,rapid);
  q.accept(segment('condition','假设不能增加服务器。'),17000);
  assert.equal(q.flush(33000),null);
  assert.equal(q.pending.size,0);
  const limited=new QuestionCollector({now:()=>0,maxSegments:2});
  assert.equal(limited.accept(segment('many','什么是 TCP？什么是 Redis？什么是 JVM？')).discarded,true);
  assert.equal(limited.flush(),null);
});

test('现场通话确认不单独提交，混合定稿只提交编排层问题并保存原文', async () => {
  const { QuestionCollector, isQuestion } = await modulePromise;
  const q = new QuestionCollector({now:()=>0});
  for (const text of ['这网络卡住了吗？','是不是网络不好？','有听到吗？']) {
    assert.equal(isQuestion(text,true),false,text);
    q.accept(segment('check-'+text,text));
    assert.equal(q.flush(900),null);
    assert.equal(q.pending.size,0);
  }
  const ask='我说你刚提到那个编排层，你重点讲一下那九个节点是啥。';
  const raw='有听到吗？是不是网络不好？'+ask;
  q.accept(segment('mixed',raw,{revision:2}));
  assert.equal(q.flush(900),ask);
  assert.deepEqual(q.lastTurn.segments.map(s=>[s.segmentId,s.revision,s.rawText]),[['mixed',2,raw]]);
  assert.equal(q.flush(1900),null);
  for (const text of ['为什么服务网络卡住了？','网络不好时怎么设计重试？','是不是网络不好导致了请求超时？','是不是网络不好， 怎么从日志确认？']) {
    q.accept(segment('tech-'+text,text));
    assert.equal(q.flush(900),text);
    assert.equal(q.flush(1900),null);
  }
});
