'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { mkdtempSync, unlinkSync, rmdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { openStore, LIMITS } = require('./knowledge.cjs');
const { entries, catalog } = require('./common-bank.cjs');
const { exportProfiles, importProfiles } = require('./backup.cjs');

function setup(t) {
  const store = openStore(':memory:');
  t.after(() => store.close());
  const person = () => store.saveProfile({ name: '同名练习人物' }).id;
  const revision = id => store.listProfiles().find(p => p.id === id).knowledgeRevision;
  return { store, a: person(), b: person(), revision };
}
const [first, second] = entries.map(e => e.id).sort((a,b) => a-b);

test('the full teaching catalog can be disabled and restored by ID without copying public content', t => {
  const { store, a, b } = setup(t);
  const ids = catalog.map(item => item.id).sort((a,b) => a-b);
  assert.ok(ids.length > entries.length, 'include teaching cards outside the direct-answer bank');
  assert.equal(store.setCommonEnabled({ profileId: a, ids, enabled: false }).changed, ids.length);
  const data = exportProfiles(store);
  assert.deepEqual(data.profiles[0], { name: '同名练习人物', documents: [], qa: [], disabledCommonIds: ids });
  assert.deepEqual(store.listDisabledCommon(b), []);
  const [copy] = importProfiles(store, data).profiles;
  assert.deepEqual(store.listDisabledCommon(copy.id), ids);
  assert.equal(store.setCommonEnabled({ profileId: copy.id, ids, enabled: true }).changed, ids.length);
  assert.deepEqual(store.listDisabledCommon(copy.id), []);
  assert.deepEqual(store.listDisabledCommon(a), ids);
});

test('public opt-outs are owner-specific, bounded, atomic and change the revision once per effective batch', t => {
  const { store, a, b, revision } = setup(t);
  const toggle = (ids, enabled = false) => store.setCommonEnabled({ profileId: a, ids, enabled });
  assert.deepEqual(store.listDisabledCommon(a), []);
  for (const ids of [[], null, [first, first], [first, -1], [first, String(second)], [1.5], Array(LIMITS.rows+1).fill(first)])
    assert.throws(() => toggle(ids));
  assert.throws(() => toggle([first], 0), /布尔/);
  assert.throws(() => store.listDisabledCommon('missing'), /人物/);
  assert.deepEqual(store.listDisabledCommon(a), []);
  assert.equal(revision(a), 0);
  assert.deepEqual(toggle([second, first]), { changed: 2, knowledgeRevision: 1 });
  assert.deepEqual(toggle([second]), { changed: 0, knowledgeRevision: 1 });
  assert.deepEqual(store.listDisabledCommon(a), [first, second]);
  assert.deepEqual(store.listDisabledCommon(b), []);
  assert.equal(revision(b), 0);
  assert.deepEqual(toggle([first], true), { changed: 1, knowledgeRevision: 2 });
  assert.deepEqual(store.listDisabledCommon(a), [second]);
  assert.equal(store.search(a, '随便试问').knowledgeRevision, 2);
});

for (const kind of ['qa', 'document']) test(kind + ' batch rejects foreign or missing IDs, invalidates warm matches and stale edits', t => {
  const { store, a, b, revision } = setup(t);
  const isDoc = kind === 'document';
  const add = (profileId, token) => isDoc ? store.saveDocument({ profileId, title: '学习札记', text: token })
    : store.saveReviewedQA({ profileId, question: token, answer: '对应原答' });
  const list = id => isDoc ? store.listDocuments(id) : store.listQA(id);
  const toggle = (ids, enabled = false) => store.setKnowledgeEnabled({ profileId: a, kind, ids, enabled });
  const one = add(a, 'synalpha'), two = add(a, 'synbeta'), foreign = add(b, 'synalpha');
  assert.equal(store.search(a, 'synalpha').items[0].sourceId, one.id);
  for (const ids of [[one.id, foreign.id], [one.id, 'missing'], [one.id, 1], [], [one.id, one.id], Array(LIMITS.rows+1).fill(one.id)])
    assert.throws(() => toggle(ids));
  assert.throws(() => toggle([one.id], 'false'), /布尔/);
  assert.throws(() => store.setKnowledgeEnabled({ profileId: a, kind: 'history', ids: [one.id], enabled: false }), /类型/);
  assert.deepEqual(list(a), [two, one]);
  assert.deepEqual(list(b), [foreign]);
  assert.equal(revision(a), 2);
  assert.deepEqual(toggle([one.id, two.id]), { changed: 2, knowledgeRevision: 3 });
  assert.deepEqual(toggle([one.id]), { changed: 0, knowledgeRevision: 3 });
  assert.deepEqual(list(a).map(row => [row.enabled, row.revision]), [[false, 2], [false, 2]]);
  assert.deepEqual(store.search(a, 'synalpha').items, []);
  assert.equal(store.search(b, 'synalpha').items[0].sourceId, foreign.id);
  assert.equal(revision(b), 1);
  assert.throws(() => isDoc ? store.saveDocument({ ...one, text: '过时修改' })
    : store.saveReviewedQA({ ...one, answer: '过时修改' }), /已更新/);
  assert.deepEqual(toggle([one.id], true), { changed: 1, knowledgeRevision: 4 });
  assert.equal(store.search(a, 'synalpha').items[0].sourceRevision, 3);
  assert.deepEqual(store.search(a, 'synbeta').items, []);
  assert.equal(list(a)[0].revision, 2);
});

test('disabled documents never supply a script, resume passage, project candidate, metric or chunk', t => {
  const { store, a } = setup(t);
  const add = (title, text) => store.saveDocument({ profileId: a, title, text });
  const toggle = (ids, enabled = false) => store.setKnowledgeEnabled({ profileId: a, kind: 'document', ids, enabled });
  const intro = () => store.search(a, '请你自我介绍一下。');
  const resume = add('练习简历', '合成经历。\n项目一：库存工具\n我核对流水。');
  const script = add('已确认自我介绍口述稿', '合成口述稿。');
  assert.equal(intro().answer, script.text);
  toggle([script.id]);
  assert.equal(intro().items[0].sourceId, resume.id);
  assert.equal(store.search(a, '讲讲简历第一个项目。').items[0].sourceId, resume.id);
  toggle([resume.id]);
  assert.deepEqual(intro().items, []);
  assert.deepEqual(store.search(a, '讲讲简历第一个项目。').items, []);
  const card = add('已确认项目卡 1：青岚对账｜库存助手', '我负责核对流水。退款成功率83%。');
  const other = add('已确认项目卡 1：星桥服务', '我负责工单分配。');
  const ordinal = () => store.search(a, '第一个项目');
  assert.deepEqual(ordinal().projectChoices.sort(), ['星桥服务', '青岚对账'].sort());
  const metric = () => store.search(a, '青岚对账项目的退款成功率是多少？');
  assert.equal(metric().items[0].sourceId, card.id);
  toggle([card.id]);
  assert.equal(ordinal().resolvedProject, '星桥服务');
  assert.equal(ordinal().items[0].sourceId, other.id);
  assert.deepEqual(metric().items, []);
  assert.ok(!JSON.stringify(store.search(a, '介绍库存助手。')).includes('83%'));
  toggle([card.id], true);
  assert.equal(metric().items[0].sourceRevision, 3);
});

test('new backups contain selections without built-in text, restore to fresh profiles and reject malformed late entries', t => {
  const { store, a } = setup(t);
  const disabled = store.saveDocument({ profileId: a, title: '笔记', text: 'synold', enabled: false });
  assert.equal(disabled.enabled, false);
  const updated = store.saveDocument({ profileId: a, id: disabled.id, title: '笔记', text: 'synnew' });
  assert.equal(updated.enabled, false);
  assert.deepEqual(store.search(a, 'synnew').items, []);
  store.saveQA({ profileId: a, question: 'synqa', answer: '自拟答复', enabled: false });
  store.setCommonEnabled({ profileId: a, ids: [first], enabled: false });
  const data = exportProfiles(store);
  assert.deepEqual(data.profiles[0].disabledCommonIds, [first]);
  assert.deepEqual(data.profiles[1].disabledCommonIds, []);
  const entry = entries.find(e => e.id === first);
  for (const value of [entry.question, entry.answer]) assert.ok(!JSON.stringify(data).includes(value));
  for (const patch of [{ disabledCommonIds: [first, -1] }, { disabledCommonIds: [String(first)] },
    { disabledCommonIds: null }, { documents: [{ ...data.profiles[0].documents[0], enabled: 0 }] }]) {
    const bad = structuredClone(data);
    Object.assign(bad.profiles[1], patch);
    assert.throws(() => importProfiles(store, bad));
    assert.deepEqual(exportProfiles(store), data);
  }
  const failing = { ...store, setCommonEnabled() { throw new Error('模拟写入失败'); } };
  assert.throws(() => importProfiles(failing, data), /新增人物已清理/);
  assert.deepEqual(exportProfiles(store), data);
  const [copy, empty] = importProfiles(store, data).profiles;
  assert.notEqual(copy.id, a);
  assert.deepEqual(store.listDisabledCommon(copy.id), [first]);
  assert.deepEqual(store.listDisabledCommon(empty.id), []);
  assert.equal(store.listQA(copy.id)[0].enabled, false);
  const restored = store.listDocuments(copy.id)[0];
  assert.equal(restored.enabled, false);
  assert.notEqual(restored.id, disabled.id);
  assert.deepEqual(store.search(copy.id, 'synnew').items, []);
  store.saveDocument({ ...restored, enabled: true });
  assert.equal(store.search(copy.id, 'synnew').items[0].sourceId, restored.id);
  assert.deepEqual(store.search(a, 'synnew').items, []);
  const legacy = { schemaVersion: 1, profiles: [{ name: '旧人物', documents: [{ title: '旧笔记', text: 'oldword' }], qa: [] }] };
  const old = importProfiles(store, legacy).profiles[0];
  assert.deepEqual(store.listDisabledCommon(old.id), []);
  assert.equal(store.listDocuments(old.id)[0].enabled, true);
  assert.equal(store.search(old.id, 'oldword').items[0].text, 'oldword');
});

test('pre-existing eight-column documents survive upgrade, external toggles, reopen and cascading cleanup', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hm-selection-'));
  const path = join(dir, 'test.db');
  const legacy = new DatabaseSync(path);
  let reader, writer;
  try {
    legacy.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE profiles(id TEXT PRIMARY KEY,name TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE documents(id TEXT PRIMARY KEY,profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,title TEXT NOT NULL,text TEXT NOT NULL,format TEXT NOT NULL,source_name TEXT NOT NULL,hash TEXT NOT NULL,revision INTEGER NOT NULL);
      INSERT INTO profiles VALUES('a','旧人物',2);
      INSERT INTO documents VALUES('d','a','练习简历','我负责核对合成流水。','txt','','old',2);`);
    reader = openStore(path);
    writer = openStore(path);
    const ask = () => reader.search('a', '请你自我介绍一下。');
    assert.equal(ask().items[0].sourceId, 'd');
    writer.setKnowledgeEnabled({ profileId: 'a', kind: 'document', ids: ['d'], enabled: false });
    writer.setCommonEnabled({ profileId: 'a', ids: [second], enabled: false });
    assert.deepEqual(ask().items, []);
    assert.equal(ask().knowledgeRevision, 4);
    reader.close();
    reader = openStore(path);
    assert.deepEqual(reader.listDisabledCommon('a'), [second]);
    assert.equal(reader.listDocuments('a')[0].enabled, false);
    legacy.exec("INSERT INTO documents VALUES('e','a','旧版笔记','旧正文','txt','','legacy',1)");
    assert.equal(reader.listDocuments('a')[0].enabled, true);
    writer.deleteProfile('a');
    for (const table of ['disabled_documents', 'disabled_common'])
      assert.equal(legacy.prepare('SELECT count(*) AS n FROM ' + table).get().n, 0);
  } finally {
    writer?.close();
    reader?.close();
    legacy.close();
    unlinkSync(path);
    rmdirSync(dir);
  }
});
