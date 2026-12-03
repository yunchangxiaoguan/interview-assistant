'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openStore } = require('./knowledge.cjs');
const { exportProfiles, importProfiles } = require('./backup.cjs');
function setup(t) { const store = openStore(':memory:'); t.after(() => store.close()); return store; }
function sample(store) {
  const p = store.saveProfile({ name: '合成备份人物' });
  store.saveDocument({ profileId: p.id, title: '合成资料', text: '合成正文', sourceName: 'source.md', format: 'md' });
  store.saveQA({ profileId: p.id, question: '合成问题', answer: '合成答案', aliases: ['合成人工确认别名'], aliasesConfirmed: true, conditions: { technologyVersion: '7' } });
  store.saveHistory({ profileId: p.id, question: '历史问题', answer: '历史答案' });
  return p;
}
test('backup exports only profile/documents/QA and restores to new profiles with confirmed aliases', t => {
  const source = setup(t), target = setup(t); const original = sample(source);
  const data = exportProfiles(source);
  assert.deepEqual(Object.keys(data).sort(), ['profiles', 'schemaVersion']);
  assert.equal('history' in data.profiles[0], false);
  const preexisting = sample(target), before = target.listQA(preexisting.id);
  const result = importProfiles(target, data); assert.equal(result.importedProfiles, 1);
  const fresh = result.profiles[0]; assert.notEqual(fresh.id, original.id); assert.notEqual(fresh.id, preexisting.id);
  assert.deepEqual(target.listQA(preexisting.id), before);
  assert.equal(target.search(fresh.id, '合成人工确认别名', { conditions: { technologyVersion: '7' } }).decision, 'direct');
  assert.equal(target.listDocuments(fresh.id)[0].text, '合成正文'); assert.deepEqual(target.listHistory(fresh.id), []);
});
test('invalid late input is rejected before modifying destination; unconfirmed aliases cannot restore', t => {
  const source = setup(t), target = setup(t); sample(source); sample(target);
  const before = exportProfiles(target), data = exportProfiles(source);
  data.profiles.push({ name: '坏数据', documents: [], qa: [{ question: 'q', answer: '' }] });
  assert.throws(() => importProfiles(target, data), /长度/); assert.deepEqual(exportProfiles(target), before);
  const aliases = exportProfiles(source); aliases.profiles[0].qa[0].aliasesConfirmed = false;
  assert.throws(() => importProfiles(target, aliases), /明确确认/); assert.deepEqual(exportProfiles(target), before);
  assert.throws(() => importProfiles(target, { schemaVersion: 2, profiles: [] }), /版本/);
});
test('write failure rolls back this import only and preserves existing people', t => {
  const source = setup(t), target = setup(t); sample(source); const old = sample(target); const before = exportProfiles(target);
  const failing = { ...target, saveQA() { throw new Error('synthetic write failure'); } };
  assert.throws(() => importProfiles(failing, exportProfiles(source)), /本轮新增人物已清理/);
  assert.deepEqual(exportProfiles(target), before); assert.equal(target.listProfiles()[0].id, old.id);
});
