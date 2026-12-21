'use strict';
// Public diagnostics only. Never render raw provider bodies, URLs, proxy details or credentials.
const messages=Object.freeze({
 DNS:'域名解析失败，尚未验证密钥。请先检查网络、服务地址和当前环境的联网权限。',
 BLOCKED:'此运行环境拒绝了网络连接。请在正常联网的 Windows 桌面重试，无需先换密钥。',
 PROXY:'无法连接系统代理。请核对 Windows 代理是否可用。',
 TLS:'安全连接未建立。请检查系统时间和证书，保留证书校验。',
 TIMEOUT:'连接超时。请检查网络或稍后重试。',
 NETWORK:'网络连接中断。请检查当前网络或稍后重试。',
 AUTH:'服务拒绝鉴权。请核对对应平台的密钥，百炼还需核对所属地域和业务空间。',
 PERMISSION:'服务拒绝访问。请核对业务空间和模型权限。',
 QUOTA:'可用额度不足，请在对应服务平台核对余额、免费额度和配额。',
 MODEL:'请核对接口地址、模型 ID，以及所选地域是否提供该模型。',
 RATE:'请求已限流，请稍后重试。',
 UNAVAILABLE:'服务暂时不可用，请稍后重试。',
 REQUEST:'请核对模型、输入格式和接口类型。',
 UNKNOWN:'连接未完成，请检查服务地址及网络状态。'
});
function networkCode(error) {
 let e=error;
 for(let i=0;i<4&&e;i++,e=e.cause){
  const value=[e.code,e.message].filter(x=>typeof x==='string').map(x=>x.slice(0,256)).join(' ');
  if(/\b(?:ENOTFOUND|EAI_AGAIN|EAI_FAIL|ERR_NAME_NOT_RESOLVED|ERR_DNS_TIMED_OUT)\b/.test(value))return 'DNS';
  if(/\b(?:EPERM|EACCES|ERR_NETWORK_ACCESS_DENIED|ERR_ACCESS_DENIED|ERR_BLOCKED_BY_ADMINISTRATOR)\b/.test(value))return 'BLOCKED';
  if(/\b(?:ERR_PROXY_CONNECTION_FAILED|ERR_TUNNEL_CONNECTION_FAILED|ERR_NO_SUPPORTED_PROXIES)\b/.test(value))return 'PROXY';
  if(/\b(?:CERT_\w+|ERR_CERT_\w+|ERR_SSL_\w+|ERR_TLS_\w+|DEPTH_ZERO_SELF_SIGNED_CERT|UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_GET_ISSUER_CERT_LOCALLY)\b/.test(value))return 'TLS';
  if(e.name==='TimeoutError'||/\b(?:ETIMEDOUT|ERR_TIMED_OUT|ERR_CONNECTION_TIMED_OUT|UND_ERR_CONNECT_TIMEOUT)\b/.test(value))return 'TIMEOUT';
  if(/\b(?:ECONNRESET|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_RESET|ERR_CONNECTION_REFUSED)\b/.test(value))return 'NETWORK';
 }
 return null;
}
function httpCode(status){
 return ({400:'REQUEST',401:'AUTH',402:'QUOTA',403:'PERMISSION',404:'MODEL',407:'PROXY',408:'TIMEOUT',422:'REQUEST',429:'RATE'})[status]||
  (status>=500&&status<600?'UNAVAILABLE':'UNKNOWN');
}
module.exports={messages,networkCode,httpCode};
