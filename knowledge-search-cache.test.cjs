'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {mkdtempSync, unlinkSync, rmdirSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {openStore} = require('./knowledge.cjs');

test('warm lexical ranking agrees with cold reads and cannot reuse another profile or revision', () => {
  const dir = mkdtempSync(join(tmpdir(), 'interview-lexical-'));
  const filename = join(dir, 'knowledge.db');
  const store = openStore(filename), writer = openStore(filename);
  try {
    const a = store.saveProfile({name:'人物甲'}).id;
    const b = store.saveProfile({name:'人物乙'}).id;
    const first = store.saveDocument({profileId:a,title:'学习札记',text:'zetaoriginal'});
    store.saveDocument({profileId:b,title:'学习札记',text:'zetaprivate'});
    const q = store.saveQA({profileId:a,question:'旧问',answer:'qaoriginal'});
    store.saveQA({profileId:b,question:'旧问',answer:'qaprivate'});
    const ask = (profileId, question) => store.search(profileId, question);

    const cold = ask(a, 'zetaoriginal');
    assert.equal(cold.items[0].sourceId, first.id);
    assert.deepEqual(ask(a, 'zetaoriginal'), cold);
    assert.equal(ask(a, 'qaoriginal').items[0].sourceId, q.id);
    assert.deepEqual(ask(b, 'zetaoriginal qaoriginal').items, []);
    assert.deepEqual(ask(a, 'zetaprivate qaprivate').items, []);
    assert.deepEqual(ask(a, 'zetaoriginal'), cold);

    // The writer has its own in-memory state, so the reader must honor SQLite's revision.
    const updated = writer.saveDocument({...first,text:'zetareplacement'});
    writer.saveQA({...q,answer:'qareplacement'});
    assert.deepEqual(ask(a, 'zetaoriginal qaoriginal').items, []);
    assert.deepEqual(ask(a, 'zetareplacement qareplacement').items.map(item=>item.sourceRevision), [updated.revision, updated.revision]);
    assert.deepEqual(ask(b, 'zetareplacement qareplacement').items, []);

    assert.equal(ask(a, 'zetareplacement').items[0].sourceId, first.id);
    store.deleteDocument(a, first.id);
    assert.deepEqual(ask(a, 'zetareplacement').items, []);
  } finally {
    writer.close();
    store.close();
    unlinkSync(filename);
    rmdirSync(dir);
  }
});
