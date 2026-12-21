const fs = require('node:fs');
const { DEFAULT_BASE, DEFAULT_MODEL, validateBase } = require('./providers.cjs');
const { resolveASRURL, DEFAULT_ASR_MODEL, ASR_MODELS, validateASRModel } = require('./asr.cjs');

function openSettings(file, safeStorage, {offlinePractice=false}={}) {
  let data = {};
  if (file && fs.existsSync(file)) data = JSON.parse(fs.readFileSync(file, 'utf8'));
  let environmentVisionBase='';
  try { const u=new URL(process.env.DASHSCOPE_BASE_URL);if(u.protocol==='https:' && /^ws-[a-z0-9]+\.cn-beijing\.maas\.aliyuncs\.com$/.test(u.hostname))environmentVisionBase=validateBase(u.href); } catch {}
  function key(name) {
    if(offlinePractice)return '';
    if (data[name]) return safeStorage.decryptString(Buffer.from(data[name], 'base64'));
    // Only use provider-named environment secrets on their established host.
    if (name === 'apiKey' && new URL(data.baseURL || DEFAULT_BASE).origin === DEFAULT_BASE) return process.env.DEEPSEEK_API_KEY || '';
    if (name === 'asrKey') {
      try {if(resolveASRURL(data.asrBaseURL || process.env.DASHSCOPE_BASE_URL)===resolveASRURL(process.env.DASHSCOPE_BASE_URL))return process.env.DASHSCOPE_API_KEY || '';}catch{}
      return '';
    }
    if (name === 'visionKey' && environmentVisionBase && (data.visionBaseURL || environmentVisionBase)===environmentVisionBase) return process.env.DASHSCOPE_API_KEY || '';
    return '';
  }
  return {
    get() { return { baseURL:data.baseURL || DEFAULT_BASE, model:data.model || DEFAULT_MODEL,
      asrModel:data.asrModel ?? DEFAULT_ASR_MODEL, asrModels:ASR_MODELS,
      asrBaseURL:data.asrBaseURL || process.env.DASHSCOPE_BASE_URL || '',
      visionBaseURL:data.visionBaseURL || environmentVisionBase, visionModel:data.visionModel || (environmentVisionBase?'qwen3.8-omni-flash':''),
      keyConfigured:!!key('apiKey'), asrKeyConfigured:!!key('asrKey'), visionKeyConfigured:!!key('visionKey'),
      ...(offlinePractice?{offlinePractice:true}:{}),
      keySource:offlinePractice?'离线练习，已停用云端':data.apiKey ? '本机加密配置' : (key('apiKey') ? 'DEEPSEEK_API_KEY' : '未配置') }; },
    secrets() { return { ...this.get(), apiKey:key('apiKey'), asrKey:key('asrKey'), visionKey:key('visionKey') }; },
    save(value) {
      if(offlinePractice)throw Error('离线练习不读取或修改模型密钥。');
      if (!file) throw new Error('检测模式下不能保存设置');
      if (!value || typeof value !== 'object') throw new Error('设置格式不正确');
      const next = { ...data };
      next.baseURL = validateBase(value.baseURL);
      if (typeof value.model !== 'string' || !value.model.trim() || value.model.length > 150) throw new Error('请填写模型ID');
      next.model = value.model.trim();
      next.asrModel = validateASRModel(value.asrModel === undefined ? (data.asrModel ?? DEFAULT_ASR_MODEL) : value.asrModel);
      next.visionBaseURL = value.visionBaseURL?.trim() ? validateBase(value.visionBaseURL) : '';
      next.visionModel = String(value.visionModel || '').trim().slice(0,150);
      const asrBaseURL=value.asrBaseURL===undefined?(data.asrBaseURL || process.env.DASHSCOPE_BASE_URL || ''):String(value.asrBaseURL).trim();
      next.asrBaseURL=asrBaseURL?resolveASRURL(asrBaseURL):'';
      let previousASR='';try{previousASR=resolveASRURL(data.asrBaseURL || process.env.DASHSCOPE_BASE_URL);}catch{}
      if(next.asrBaseURL!==previousASR)delete next.asrKey;
      if (next.baseURL !== (data.baseURL || DEFAULT_BASE)) delete next.apiKey;
      if (next.visionBaseURL !== (data.visionBaseURL || '')) delete next.visionKey;
      for (const name of ['apiKey', 'asrKey', 'visionKey']) {
        if (value['clear'+name]) delete next[name];
        if (value[name]) {
          if (typeof value[name] !== 'string' || value[name].length > 1000) throw new Error('密钥格式不正确');
          if (!safeStorage.isEncryptionAvailable()) throw new Error('当前系统无法安全保存密钥');
          next[name] = safeStorage.encryptString(value[name]).toString('base64');
        }
      }
      fs.writeFileSync(file+'.tmp', JSON.stringify(next,null,2), {mode:0o600});
      fs.renameSync(file+'.tmp',file); data=next; return this.get();
    }
  };
}
module.exports = { openSettings };
