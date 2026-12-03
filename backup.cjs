'use strict';
const { openStore } = require('./knowledge.cjs');
const MAX_BACKUP_CHARS = 20000000;
function documentFields(value) { return { title: value.title, text: value.text, format: value.format, sourceName: value.sourceName }; }
function qaFields(value) { return { question: value.question, answer: value.answer, aliases: value.aliases, aliasesConfirmed: value.aliasesConfirmed, conditions: value.conditions, enabled: value.enabled }; }
function checkSize(data) { if (JSON.stringify(data).length > MAX_BACKUP_CHARS) throw new Error('备份超过2000万字符上限，请分批恢复'); }

function exportProfiles(store) {
  const data = { schemaVersion: 1, profiles: store.listProfiles().map(profile => ({ name: profile.name, documents: store.listDocuments(profile.id).map(documentFields), qa: store.listQA(profile.id).map(qaFields) })) };
  checkSize(data);
  // This schema intentionally excludes credentials, service settings, and history.
  return data;
}
function importProfiles(store, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.schemaVersion !== 1 || !Array.isArray(data.profiles) || data.profiles.length > 100) throw new Error('备份格式或版本不正确');
  checkSize(data);
  const staging = openStore(':memory:');
  let validated;
  try {
    for (const entry of data.profiles) {
      if (!entry || typeof entry !== 'object' || !Array.isArray(entry.documents) || !Array.isArray(entry.qa)) throw new Error('人物备份缺少资料或问答列表');
      const p = staging.saveProfile({ name: entry.name });
      for (const doc of entry.documents) { if (!doc || typeof doc !== 'object') throw new Error('资料备份格式不正确'); staging.saveDocument({ ...documentFields(doc), profileId: p.id }); }
      for (const qa of entry.qa) { if (!qa || typeof qa !== 'object') throw new Error('问答备份格式不正确'); staging.saveQA({ ...qaFields(qa), profileId: p.id }); }
    }
    validated = exportProfiles(staging);
  } finally { staging.close(); }
  if (store.listProfiles().length + validated.profiles.length > 100) throw new Error('恢复后人物数量将超过100个，请先整理');
  const created = [];
  try {
    for (const entry of validated.profiles) {
      const p = store.saveProfile({ name: entry.name }); created.push(p);
      for (const doc of entry.documents) store.saveDocument({ ...doc, profileId: p.id });
      for (const qa of entry.qa) store.saveQA({ ...qa, profileId: p.id });
    }
  } catch (error) {
    const remaining = [];
    for (const p of created.reverse()) { try { store.deleteProfile(p.id); } catch { remaining.push(p.id); } }
    if (remaining.length) throw new Error(`恢复失败，部分新增人物未能清理：${remaining.join(', ')}`, { cause: error });
    throw new Error('恢复失败，本轮新增人物已清理，原资料未覆盖', { cause: error });
  }
  return { importedProfiles: created.length, profiles: created, excluded: ['credentials', 'serviceSettings', 'history'] };
}
module.exports = { exportProfiles, importProfiles, MAX_BACKUP_CHARS };
