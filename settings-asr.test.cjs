const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openSettings } = require('./settings.cjs');
const { ASR_MODELS, DEFAULT_ASR_MODEL } = require('./asr.cjs');

test('legacy settings upgrade and voice model switches retain all provider credentials', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asr-settings-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const file = path.join(dir, 'services.json');
  const legacy = {
    baseURL:'https://text.example', model:'text-test',
    visionBaseURL:'https://vision.example', visionModel:'vision-test',
    asrBaseURL:'https://ws-test.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',
    apiKey:'dGV4dA==', asrKey:'c3BlZWNo', visionKey:'aW1hZ2U='
  };
  fs.writeFileSync(file, JSON.stringify(legacy));
  // A model-only edit must reuse ciphertext without asking the OS to encrypt again.
  const reopen = () => openSettings(file, {decryptString:bytes => bytes.toString()});
  const settings = reopen();
  assert.equal(settings.get().asrModel, DEFAULT_ASR_MODEL);
  assert.deepEqual(settings.get().asrModels, ASR_MODELS);
  const alternative = ASR_MODELS.find(model => model.id !== DEFAULT_ASR_MODEL).id;
  const form = {...settings.get(), asrModel:alternative, apiKey:'', asrKey:'', visionKey:''};
  settings.save(form);
  const restored = reopen();
  assert.equal(restored.get().asrModel, alternative);
  const secrets = restored.secrets();
  for (const name of ['model','visionModel']) assert.equal(secrets[name], legacy[name]);
  const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const [name, expected] of Object.entries({apiKey:'text', asrKey:'speech', visionKey:'image'})) {
    assert.equal(secrets[name], expected);
    assert.equal(disk[name], legacy[name]);
    assert.equal(restored.get()[name], undefined);
  }
  assert.equal(disk.asrModels, undefined);
  delete form.asrModel;
  assert.equal(restored.save(form).asrModel, alternative);
  const before = fs.readFileSync(file, 'utf8');
  assert.throws(() => restored.save({...form, asrModel:'unknown-model-id'}));
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  const changed = restored.save({...form, asrBaseURL:'https://ws-changed.cn-beijing.maas.aliyuncs.com'});
  assert.equal(changed.asrModel, alternative);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).asrKey, undefined);
});
