'use strict';
const { openStore } = require('./knowledge.cjs');
const MAX_BACKUP_CHARS = 20000000;
function documentFields(value) { return { title: value.title, text: value.text, format: value.format, sourceName: value.sourceName, enabled: value.enabled }; }
function qaFields(value) { return { question: value.question, answer: value.answer, aliases: value.aliases, aliasesConfirmed: value.aliasesConfirmed, conditions: value.conditions, enabled: value.enabled }; }
function checkSize(data) { if (JSON.stringify(data).length > MAX_BACKUP_CHARS) throw new Error('备份超过2000万字符上限，请分批恢复'); }

function exportProfiles(store) {
  const data = { schemaVersion: 1, profiles: store.listProfiles().map(profile => ({
    name: profile.name,
    documents: store.listDocuments(profile.id).map(documentFields),
    qa: store.listQA(profile.id).map(qaFields),
    disabledCommonIds: store.listDisabledCommon(profile.id)
  })) };
  checkSize(data);
  // This schema intentionally excludes credentials, service settings, and history.
  return data;
}
// Older v1 profiles have no public exclusions. Public answers stay in the app.
function restoreCommonSelection(store, profileId, ids = []) {
  if (!Array.isArray(ids)) throw new Error('公共题停用列表格式不正确');
  if (new Set(ids).size!==ids.length)throw new Error('记录标识重复');
  // A teacher may ship more than one batch. Keep each write within the store limit.
  for(let i=0;i<ids.length;i+=1000) store.setCommonEnabled({profileId,ids:ids.slice(i,i+1000),enabled:false});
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
      restoreCommonSelection(staging, p.id, entry.disabledCommonIds);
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
      restoreCommonSelection(store, p.id, entry.disabledCommonIds);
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
