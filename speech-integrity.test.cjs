const test = require('node:test');
const assert = require('node:assert/strict');
const { entries } = require('./common-bank.cjs');
const { QuestionCollector } = require('./questions.js');

const enabled = new Set(entries.flatMap(entry => [entry.question, ...entry.aliases]));
const isKnownQuestion = text => enabled.has(text);
const segment = (segmentId, text, revision = 1, isFinal = true) =>
  ({ source: 'system', segmentId, text, revision, isFinal });

function replay(input, check) {
  const collector = new QuestionCollector({ isKnownQuestion: check });
  const fragments = Array.isArray(input) ? input : [input];
  let now = 0;
  fragments.forEach((text, i) => collector.accept(segment(String(i), text), now += 120));
  const output = [];
  while (output.length < 10) {
    const delay = collector.waitMs(now);
    if (delay === null) break;
    const question = collector.flush(now += delay);
    if (!question) break;
    output.push(question);
  }
  return output;
}

for (const kind of ['原题', '别名']) {
  test('逐条回放已启用公共' + kind + '，每个完整定稿按原话提交一次', () => {
    const misses = [];
    for (const entry of entries) {
      const prompts = kind === '原题' ? [entry.question] : entry.aliases;
      for (const text of prompts) {
        const output = replay(text, isKnownQuestion);
        if (output.length !== 1 || output[0] !== text) misses.push({ id:entry.id, text, output });
      }
    }
    assert.deepEqual(misses.slice(0, 3), [], misses.length + ' 条未完整提交');
  });
}

test('把相邻公共题作为两道独立快问，同段和分段都按原顺序各提交一次', () => {
  for (const [i, entry] of entries.entries()) {
    const pair = [entry.question, entries[(i + 1) % entries.length].question];
    assert.deepEqual(replay(pair.join(''), isKnownQuestion), pair);
    assert.deepEqual(replay(pair, isKnownQuestion), pair);
  }
});

test('词表由当前人物提供，启停立即生效，不按题目片段或相似词触发', () => {
  const left = '堆内存怎么管理？', right = '垃圾回收何时触发？', text = left + right;
  const active = new Set([text]);
  const collector = new QuestionCollector({ isKnownQuestion: q => active.has(q) });
  collector.accept(segment('a', text), 0);
  assert.equal(collector.flush(650), text);
  assert.equal(collector.flush(651), null);
  active.clear();
  collector.accept(segment('b', text), 1000);
  assert.equal(collector.flush(1650), left);
  assert.equal(collector.flush(1651), right);
  active.add(text);
  const changed = '磁盘空间怎么管理？';
  assert.deepEqual(replay(changed + right, q => active.has(q)), [changed, right]);
  assert.deepEqual(replay('上次面试官问我“' + text + '”', q => active.has(q)), []);
});

test('库外的比较、并列和指代不另开一题，后接独立问题仍可分开', () => {
  for (const text of [
    '日志归档什么时候用冷存储，什么时候保留在线副本？',
    '照片筛选时哪些步骤适合自动化，哪些还得人工复核？',
    '本地事务能保证什么，不能保证什么？',
    '这个索引能加速哪些查询，又有哪些场景会拖慢更新？',
    '指标怎么算，里面的 n 代表什么？',
    '你为什么选流水线？和其他方案相比有哪些风险？',
    '如果快照不完整怎么办，遇到这种情况你怎么恢复？'
  ]) {
    const next = 'Redis 为什么快？';
    assert.deepEqual(replay(text), [text]);
    assert.deepEqual(replay(text + next), [text, next]);
  }
  const a = '什么是 TCP', b = '什么是 Redis？';
  assert.deepEqual(replay(a + '，' + b), [a, b]);
  assert.deepEqual(replay('讲讲线程池，Redis 为什么快？'), ['讲讲线程池', 'Redis 为什么快？']);
  assert.deepEqual(replay('TCP 是什么，哪些指令能清空 Redis？'), ['TCP 是什么', '哪些指令能清空 Redis？']);
  assert.deepEqual(replay('索引怎么建，TLS 又怎么握手？'), ['索引怎么建', 'TLS 又怎么握手？']);
});

test('同段命中只保护题内边界，后续换题、取消、改口和原始证据仍有效', () => {
  const text = '堆内存怎么管理？垃圾回收何时触发？';
  const next = 'Redis 为什么快？';
  const check = q => q === text;
  assert.deepEqual(replay('能听见吗？' + text + next, check), [text, next]);
  assert.deepEqual(replay(next + '下一题，' + text, check), [next, text]);
  assert.deepEqual(replay(text + '这题先跳过。下一题，' + next, check), [next]);
  assert.deepEqual(replay([next, text, '这道题先跳过。'], check), [next]);
  assert.deepEqual(replay('先别回答，' + text, check), []);
  assert.deepEqual(replay(text + '我只是举例。', check), []);
  const correction = '不对，我问的是堆外内存。';
  const collector = new QuestionCollector({ isKnownQuestion: check });
  collector.accept(segment('source', text, 1, false), 0);
  assert.equal(collector.flush(2000), null);
  collector.accept(segment('source', text, 2), 2100);
  assert.equal(collector.flush(2750), text);
  collector.accept(segment('change', correction), 2800);
  assert.equal(collector.flush(3450), text + ' ' + correction);
  assert.equal(collector.lastTurn.id, 'source');
  assert.equal(collector.lastTurn.revision, 2);
  assert.deepEqual(collector.lastTurn.segments.map(e => e.rawText), [text, correction]);
  assert.equal(collector.flush(3451), null);
});

test('已到齐的跨段原题绑定同一轮，迟到修订只替换相应片段', () => {
  const first = '堆内存怎么管理？', second = '垃圾回收何时触发？', corrected = '垃圾回收为何没触发？';
  const collector = new QuestionCollector({ isKnownQuestion: q => q === first + second });
  collector.accept(segment('a', first), 0);
  collector.accept(segment('b', second), 120);
  assert.equal(collector.waitMs(650), 120);
  assert.equal(collector.flush(770), first + ' ' + second);
  assert.equal(collector.lastTurn.rawQuestion, first + ' ' + second);
  collector.accept(segment('b', corrected, 2), 1000, { reviseSubmitted: true });
  assert.equal(collector.flush(1650), first + ' ' + corrected);
  assert.equal(collector.lastTurn.id, 'a');
  assert.equal(collector.lastTurn.revision, 2);
  assert.deepEqual(collector.lastTurn.segments.map(e => [e.segmentId, e.revision, e.rawText]),
    [['a', 1, first], ['b', 2, corrected]]);
  assert.equal(collector.flush(1700), null);
});

test('条件、指标口径和理由跟随原问题，独立技术名词或明确转场另起一题',()=>{
  for(const prompt of [
    '设备报修里模型究竟该做什么，哪些动作必须走接口？',
    '你做的 RAG 怎么评测，碰到例外条款没召回怎么办？',
    '为什么先判断型号再检索，有什么代价？',
    '要保存哪些照片，假设每个包裹只允许上传一张照片，你保留哪一张？',
    '之前你们吞吐量是多少，当时的机器数是多少？',
    '怎么选备份介质，后来又因为什么换了？',
    '原始图片怎么存，只用本机磁盘怎么处理？',
    '哪些记录需要复核，最多能看三条怎么选？',
    '为什么选择人工复核？讲讲你当初的依据。'
  ])assert.deepEqual(replay(prompt),[prompt]);
  assert.deepEqual(replay('线程池怎么设计，只用 Redis 怎么限流？'),['线程池怎么设计','只用 Redis 怎么限流？']);
  assert.deepEqual(replay('选型要考虑什么，遇到 Redis 故障怎么办？'),['选型要考虑什么','遇到 Redis 故障怎么办？']);
  assert.deepEqual(replay('向量模型怎么选？数据库索引有什么代价？'),['向量模型怎么选？','数据库索引有什么代价？']);
});
