const fs = require('node:fs');
const { DEFAULT_BASE, DEFAULT_MODEL, validateBase } = require('./providers.cjs');
const { resolveASRURL, DEFAULT_ASR_MODEL, ASR_MODELS, validateASRModel } = require('./asr.cjs');

function openSettings(file, safeStorage, {offlinePractice=false}={}) {
  let data = {}, damaged=false, unsupportedASR=false, original;
  const unavailable=new Set();
  // Broken service credentials must not prevent the local question bank from opening.
  if (!offlinePractice && file && fs.existsSync(file)){
    try{
      original=fs.readFileSync(file,'utf8');
      const parsed=JSON.parse(original.replace(/^\uFEFF/u,''));
      if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error('settings type');
      for(const field of ['baseURL','asrBaseURL','visionBaseURL','model','asrModel','visionModel','apiKey','asrKey','visionKey']){
        if(parsed[field]!=null&&typeof parsed[field]!=='string')throw Error('settings field');
      }
      for(const url of [parsed.baseURL,parsed.visionBaseURL])if(url)validateBase(url);
      if(parsed.asrBaseURL)resolveASRURL(parsed.asrBaseURL);
      unsupportedASR=parsed.asrModel!=null&&!ASR_MODELS.some(m=>m.id===parsed.asrModel);
      data=parsed;
    }catch{damaged=true;}
  }
  function warning(){
    if(damaged)return '服务配置无法读取，当前只用本地功能。原文件未改动，请在服务设置中重新配置。';
    const labels={apiKey:'文字回答',asrKey:'语音识别',visionKey:'截图识题'};
    return (unsupportedASR?'原语音模型不受支持，已暂停转写。请在语音识别中确认新模型并保存。':'')+
      (unavailable.size?[...unavailable].map(k=>labels[k]).join('、')+'的本机密钥无法解密，请在服务设置中重新填写。':'');
  }
  let environmentVisionBase='';
  if(!offlinePractice&&!damaged)try { const u=new URL(process.env.DASHSCOPE_BASE_URL);if(u.protocol==='https:' && /^ws-[a-z0-9]+\.cn-beijing\.maas\.aliyuncs\.com$/.test(u.hostname))environmentVisionBase=validateBase(u.href); } catch {}
  function key(name) {
    if(offlinePractice||damaged||(unsupportedASR&&name==='asrKey'))return '';
    if (data[name]) {
      try{
        const value=safeStorage.decryptString(Buffer.from(data[name], 'base64'));
        if(!value?.trim())throw Error('empty credential');
        unavailable.delete(name);return value;
      }catch{unavailable.add(name);return '';}
    }
    unavailable.delete(name);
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
      asrModel:unsupportedASR?DEFAULT_ASR_MODEL:data.asrModel ?? DEFAULT_ASR_MODEL, asrModels:ASR_MODELS,
      asrBaseURL:data.asrBaseURL || (!offlinePractice&&!damaged&&process.env.DASHSCOPE_BASE_URL) || '',
      visionBaseURL:data.visionBaseURL || environmentVisionBase, visionModel:data.visionModel || (environmentVisionBase?'qwen3.8-omni-flash':''),
      keyConfigured:!!key('apiKey'), asrKeyConfigured:!!key('asrKey'), visionKeyConfigured:!!key('visionKey'),
      ...(offlinePractice?{offlinePractice:true}:{}),
      ...(warning()?{settingsWarning:warning()}:{}),
      keySource:offlinePractice?'离线练习，已停用云端':unavailable.has('apiKey')?'无法解密':data.apiKey ? '本机加密配置' : (key('apiKey') ? 'DEEPSEEK_API_KEY' : '未配置') }; },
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
          if (typeof value[name] !== 'string' || !value[name].trim() || /[\0\r\n]/u.test(value[name]) || value[name].length > 1000) throw new Error('密钥格式不正确');
          if (!safeStorage.isEncryptionAvailable()) throw new Error('当前系统无法安全保存密钥');
          next[name] = safeStorage.encryptString(value[name].trim()).toString('base64');
        }
      }
      if((damaged&&original===undefined)||(fs.existsSync(file)?fs.readFileSync(file,'utf8'):undefined)!==original)
        throw Error('原服务配置不可读或已变化，未覆盖。请重新打开程序检查。');
      if(damaged||unsupportedASR||unavailable.size){
        fs.copyFileSync(file,file+'.backup-'+require('node:crypto').randomUUID(),fs.constants.COPYFILE_EXCL);
      }
      fs.writeFileSync(file+'.tmp', JSON.stringify(next,null,2), {mode:0o600});
      fs.renameSync(file+'.tmp',file); data=next;damaged=false;unsupportedASR=false;original=JSON.stringify(next,null,2); return this.get();
    }
  };
}
module.exports = { openSettings };
