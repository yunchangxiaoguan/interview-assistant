'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFixture, fixtures } = require('./planning/acceptance-025/templates.cjs');

async function inspectFixture(id) {
  const { inspectResume } = await import('./resume-evidence.js');
  const text = await readFixture(id);
  const result = inspectResume(text);
  assert.ok(['ready', 'partial', 'empty'].includes(result.status));
  assert.ok(Array.isArray(result.warnings));
  let lastEnd = 0;
  for (const [i, project] of result.projects.entries()) {
    const { start, end, name, ordinal, aliases, facts } = project;
    assert.ok(Number.isInteger(start) && Number.isInteger(end));
    assert.ok(lastEnd <= start && start < end && end <= text.length, '项目范围必须有序、互不重叠');
    assert.equal(ordinal, i + 1);
    assert.ok(text.slice(start, end).includes(name), '标题必须可回查');
    assert.ok(Array.isArray(aliases) && aliases.every(x => typeof x === 'string' && x.trim()));
    for (const f of facts) {
      assert.ok(Number.isInteger(f.start) && Number.isInteger(f.end));
      assert.ok(start <= f.start && f.start < f.end && f.end <= end, '证据不能越过项目边界');
      assert.equal(text.slice(f.start, f.end), f.text, '证据原文及其字符位置必须完全一致');
      assert.ok(['person', 'team', 'unknown'].includes(f.owner));
      assert.ok(['duty', 'tech', 'metric', 'background', 'outcome'].includes(f.kind));
    }
    lastEnd = end;
  }
  return result;
}

function expectFact(project, kind, pattern, owner) {
  const matches = project.facts.filter(f => f.kind === kind && pattern.test(f.text));
  assert.ok(matches.length > 0, project.name + ' 缺少 ' + kind + ' ' + pattern);
  if (owner) for (const fact of matches) assert.equal(fact.owner, owner, fact.text);
}

test('虚构中文 PDF 实际导入保留行、页、数字及否定词，空页拒绝导入', async () => {
  for (const id of Object.keys(fixtures).filter(id => id !== 'blank')) {
    const text = await readFixture(id);
    assert.equal(text, fixtures[id].map(lines => lines.join('\n')).join('\n\n'));
  }
  await assert.rejects(readFixture('blank'), /没有可提取文字/);
});

test('编号标题和跨页职责列表可定位；团队结果、否定和另一个项目不得混入个人职责', async () => {
  const result = await inspectFixture('numbered');
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.projects.map(p => p.name), ['风铃图书检索系统', '纸船工单平台']);
  const [library, ticket] = result.projects;
  assert.ok(library.verified && ticket.verified);
  assert.ok(library.aliases.length && !ticket.aliases.some(x => /风铃|图书/.test(x)));
  expectFact(library, 'background', /馆藏查询/);
  expectFact(library, 'tech', /Redis/);
  expectFact(library, 'duty', /书目检索接口/, 'person');
  expectFact(library, 'duty', /书号去重/, 'person');
  expectFact(library, 'duty', /失效策略/, 'person');
  expectFact(library, 'metric', /召回率.*70%.*82%/, 'team');
  assert.ok(library.facts.some(f => f.excluded && /没有负责模型训练/.test(f.text)));
  for (const fact of library.facts) {
    assert.doesNotMatch(fact.text, /工单|PostgreSQL/);
    if (fact.owner === 'person') assert.doesNotMatch(fact.text, /模型训练|召回率|82%/);
  }
  expectFact(ticket, 'duty', /异常工单分流/, 'person');
  expectFact(ticket, 'tech', /PostgreSQL/);
  for (const fact of ticket.facts) assert.doesNotMatch(fact.text, /书目|召回率|Redis/);
});

test('日期开头标题支持背景、职责、技术和团队指标，教育经历不算项目', async () => {
  const result = await inspectFixture('dated');
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.projects.map(p => p.name), ['云雀票务系统']);
  const [project] = result.projects;
  assert.equal(project.verified, true);
  expectFact(project, 'background', /验票拥堵/);
  expectFact(project, 'duty', /票码校验.*重复核销拦截/, 'person');
  expectFact(project, 'tech', /Redis/);
  expectFact(project, 'metric', /平均响应时间.*125毫秒/, 'team');
  for (const fact of project.facts) assert.doesNotMatch(fact.text, /教育经历|虚构学院/);
});

test('分层项目保留简称和跨页模块归属，抽象描述、其他小组和计划不能充当本人实绩', async () => {
  const result = await inspectFixture('nested');
  assert.equal(result.status, 'partial');
  assert.equal(result.projects.length, 1);
  const [project] = result.projects;
  assert.ok(project.verified);
  for (const alias of ['星桥', '场馆排班', '摆渡']) assert.ok(project.aliases.includes(alias));
  expectFact(project, 'duty', /人员约束/, 'unknown');
  expectFact(project, 'duty', /日历映射，\n\n并核对过期时段/, 'person');
  expectFact(project, 'duty', /重复预约/, 'person');
  expectFact(project, 'duty', /公布排期/, 'team');
  assert.deepEqual(project.facts.filter(f => f.owner === 'person').map(f => f.parent),
    ['模块一（时段匹配）', '模块二（冲突预警）']);
  assert.ok(project.facts.some(f => f.excluded && /计划.*5%/.test(f.text)));
});

test('连续两个项目名共用一段未标明归属的正文，不能按先后顺序猜测责任和数字', async () => {
  const result = await inspectFixture('ambiguous');
  assert.equal(result.status, 'empty');
  assert.equal(result.projects.length, 2);
  assert.ok(result.warnings.length);
  for (const p of result.projects) {
    assert.equal(p.verified, false);
    assert.ok(!p.facts.some(f => !f.excluded && (f.owner === 'person' || f.kind === 'metric')));
  }
});

test('仅有技能、团队目标和否定时不能声称已识别本人项目', async () => {
  const result = await inspectFixture('detached');
  assert.notEqual(result.status, 'ready');
  assert.ok(result.warnings.length);
  assert.ok(!result.projects.some(p => p.verified || p.facts.some(f => f.owner === 'person')));
  const { inspectResume } = await import('./resume-evidence.js');
  assert.equal(inspectResume('   \n').status, 'empty');
});
