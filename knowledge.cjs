'use strict';

const { DatabaseSync } = require('node:sqlite');
const { randomUUID, createHash } = require('node:crypto');
const { catalog, commonCitation, classifyQuestion, metricFields, newTopicQuestion } = require('./common-bank.cjs');
const { personalQuestionKey, datedProjects } = require('./preparation.js');
const { inspectResume } = require('./resume-evidence.js');
const { companyTitle, companyType, companyTarget, employerBodyMatches, sourceConflict } = require('./business-response.cjs');
const commonIds = new Set(catalog.map(entry => entry.id));

const LIMITS = Object.freeze({ documentChars: 200000, importChars: 1000000, questionChars: 8000, answerChars: 50000, profileChars: 5000000, rows: 1000 });
function text(value, name, max, optional = false) {
  if (optional && (value === undefined || value === null)) return '';
  if (typeof value !== 'string' || value.length > max || (!optional && !value.trim()) || value.includes('\0')) throw new Error(`${name}格式或长度不正确`);
  return value;
}
function id(value) { return text(value, '标识', 100); }
function object(value) { if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('需要对象参数'); return value; }
function validateFirstSentenceMs(ms) {
  if (!Number.isSafeInteger(ms) || ms < 0) throw new Error('首句耗时须为非负整数毫秒');
  return ms;
}
// Only the submitted question's final fragments belong in history; never persist a capture session.
function submissionInput(value) {
  if (value === undefined) return undefined;
  object(value);
  if (!['voice-auto', 'transcript-click', 'manual', 'image'].includes(value.kind)) throw new Error('提交方式无效');
  const result = { kind: value.kind };
  if (['voice-auto', 'transcript-click'].includes(value.kind)) {
    if (!['system', 'mic'].includes(value.audioSource) || (value.kind === 'voice-auto' && value.audioSource !== 'system')) throw new Error('转写声音来源无效');
    result.audioSource = value.audioSource;
    if (value.kind==='voice-auto' && (value.asrMs!==undefined || value.submitWaitMs!==undefined)) {
      if (![value.asrMs,value.submitWaitMs].every(ms=>Number.isSafeInteger(ms)&&ms>=0)) throw new Error('语音阶段耗时无效');
      result.asrMs=value.asrMs;
      result.submitWaitMs=value.submitWaitMs;
    }
    if (!Array.isArray(value.segments) || !value.segments.length || value.segments.length > (value.kind === 'voice-auto' ? 8 : 1)) throw new Error('提交转写片段数量无效');
    const seen = new Set(); let chars = 0;
    result.segments = value.segments.map(segment => {
      object(segment);
      const segmentId = text(segment.segmentId, '转写片段标识', 256);
      if (seen.has(segmentId) || !Number.isSafeInteger(segment.revision) || segment.revision < 1) throw new Error('转写片段顺序或版本无效');
      seen.add(segmentId);
      const content = text(segment.text, '提交转写片段', LIMITS.questionChars);
      chars += content.length;
      if (chars > LIMITS.questionChars) throw new Error('提交转写片段过长');
      return { segmentId, revision: segment.revision, text: content };
    });
  } else if (value.audioSource !== undefined || value.segments !== undefined) throw new Error('此提交方式不应附带转写片段');
  return result;
}
// Preserve punctuation, negation, objects, technical versions and case; only normalize Unicode and whitespace.
function normalize(value) { return value.normalize('NFC').trim().replace(/\s+/gu, ' '); }
function conditions(value = {}) {
  object(value);
  const result = {};
  for (const key of Object.keys(value).sort()) {
    if (!['project', 'technologyVersion', 'role'].includes(key)) throw new Error('不支持的适用条件');
    const v = normalize(text(value[key], '适用条件', 300));
    result[key] = v;
  }
  return result;
}
function terms(value) {
  const result = new Set();
  for (const word of value.toLowerCase().match(/[a-z0-9]+(?:[._+-][a-z0-9]+)*|[\p{Script=Han}]+/gu) || []) {
    if (/\p{Script=Han}/u.test(word) && word.length > 1) for (let i = 0; i < word.length - 1; i++) result.add(word.slice(i, i + 2));
    else result.add(word);
  }
  return result;
}
// An overlapping character pair such as "什么" or "库为" is not evidence
// that two independent technical questions are about the same subject.
const wordSegmenter=new Intl.Segmenter('zh-CN',{granularity:'word'});
const questionFiller=new Set('为什么 为何 什么 怎么 怎么样 如何 怎样 有没有 能不能 能否 是否 哪些 哪种 哪个 多少 一般 通常 使用 具体 需要 可以 应该 作用 区别 不同 方法 问题 方式 实现 这个 那个 如果 回答 请问 请说 介绍 说明 一下 分别 主要'.split(' '));
function subjectWords(text) {
  const words=new Set();
  for(const {segment,isWordLike} of wordSegmenter.segment(text.toLowerCase())){
    if(isWordLike && segment.length>=2 && !questionFiller.has(segment) && /[a-z\p{Script=Han}]/u.test(segment))words.add(segment);
  }
  return words;
}
// Use only source labels and interviewer questions, never generated answer text.
const projectFollowup = /(?:你|您|个人|本人).{0,12}(?:负责|分工|职责|贡献|承担)|(?:你们?|您|本人|简历)(?:的|做过的|参与的|负责的|上的|里的)?项目|你们(?:当时|的|最终|实测|上线后|项目的)*\s*(?:准确率|召回率|吞吐量|QPS|指标|为什么(?:没)?[用选])|(?:这个|该|上述|刚才的)项目|^(?:那(?:么)?|然后|具体|实际|最后|最终|项目|你的|其中|主要|最大的|在这个项目中|在这里面|这块|[，,\s])*(?:你.{0,8}做了什么|职责|成果|贡献|结果|效果|指标|技术难点|难点|挑战|收益|落地情况|负责哪|怎么验收|怎么衡量|如何衡量)/iu;
const contextualFollowup=/^(?:那|那么|如果|那如果).{0,32}(?:翻.{0,3}倍|扩大|增加|上线以后|换一种方案).{0,24}(?:呢|怎么|如何|办)/u;
const anotherProject = /(?:另(?:外)?一(?:个|项)|别的|其他|下一个)项目/;
// These titles are chosen by the owner, including on import. Ordinary resumes are
// quoted as documents; search never creates a confirmed card or writes extracted facts.
const cardTitle = /^已确认项目卡\s*[：:]?\s*(\d{1,3})\s*[：:]\s*([^｜|]+?)(?:[｜|](.+))?$/u;
const resumeTitle = /简历|个人履历|\b(?:resume|curriculum vitae)\b/i;
const exampleTitle = /模板|示例|范文|样例|教程|题库|指南|批改|写法|待确认|草稿|未确认/i;
const coachingTitle = /话术|面经|追问|备答|建议|参考回答|面试准备|求职指导/u;
const projectDocumentTitle = /项目|系统|平台|助手|引擎|中台|工作台|agent|rag/iu;
function projectFileName(title){
  const match=/^(?:\d{1,3}[_ .、-]+)?(.+?)[_ ·｜|-]+(?:需求(?:文档|说明书)|技术设计文档|设计文档|PRD|SRS)(?:[_ -]+(?:PRD|SRS))*$/iu.exec(title);
  return match?.[1].trim();
}
function isProjectDocument(title){
  if(exampleTitle.test(title)||coachingTitle.test(title)||/笔记|面试题|练习|知识点|基础概念|入门/u.test(title))return false;
  return !!projectFileName(title)||/项目|系统|平台|助手|引擎|中台|工作台/u.test(title)||/^[a-z][a-z\d _-]+(?:agent|rag)(?:$|[（(｜|]|\s*(?:技术|开发|设计|说明)文档)/iu.test(title);
}
const projectKey = value => value.normalize('NFKC').toLowerCase().replace(/多(?:个)?[\s-]*(?:agents?|智能体)|multi[\s-]*agents?/gu,'多agent').replace(/[\s_·‐‑–—-]+/gu,'');
function mentionsProject(value,label) {
  const q=projectKey(value), name=projectKey(label);
  if(!name)return false;
  for(let i=q.indexOf(name);i!==-1;i=q.indexOf(name,i+name.length)){
    if(!(/[a-z\d]$/.test(name)&&/[a-z\d]/.test(q[i+name.length]||'')) &&
       !(/^[a-z\d]/.test(name)&&/[a-z\d]/.test(q[i-1]||'')))return true;
  }
  return false;
}
// An unqualified introduction can use the best grounded project. A supplied
// name is a constraint, including when the only shared word is "Agent".
function requestedProject(q) {
  const match=/(?:介绍|聊聊|讲讲|说说|谈谈|讲解|讲一下|讲一讲|关于)(?:一下|下)?\s*([^，,。！？?；;]{0,60}?)项目/u.exec(q);
  if(!match){
    const possessive=/(?:介绍|讲讲|说说)(?:一下|下)?(?:你们?|我|本人)的\s*([^，,。？！?]{2,50}?(?:agent|rag|系统|平台|助手))[？?。！!\s]*$/iu.exec(q);
    return possessive?.[1].trim();
  }
  return match[1].replace(/^(?:(?:我|你|您)们?|自己|本人|的|简历|上|中|里|最近|最有代表性|一个|一下|这个|那个|该|刚才|之前|参与过?|负责过?|做过?|主要|\s)+/u,'').trim();
}
function projectLabels(name) {
  const primary=name.split(/[（(｜|]/u,1)[0].trim();
  const english=/^[a-z][a-z\d]*(?:[ -]+[a-z][a-z\d]*)*/iu.exec(primary)?.[0].trim();
  return [primary, english, ...Array.from(name.matchAll(/[（(]([^（）()]{2,45})[）)]/gu),m=>m[1].replace(/^(?:又称|简称|别名)[：:\s]*/u,''))]
    .filter(label=>label&&label!==name&&!/^(?:agent|rag|ai|项目|系统)$/iu.test(label));
}
function projectSectionsIn(doc,isResume) {
  const heading=/(?:^|(?<=[\r\n。；;，,]))[ \t#*]*(?:第\s*[一二两三四五六七八九十\d]+\s*(?:个|项|段)?项目|项目\s*[一二两三四五六七八九十\d]+|项目名称|项目名|项目经历|代表项目|项目)[ \t]*(?:[：:、.．｜|]|叫做|叫|是|为)[ \t]*([^\r\n，,。；;｜|]{1,100})/gmu;
  const headings=Array.from(doc.text.matchAll(heading),m=>({start:m.index,name:m[1].trim()}));
  if(isResume&&!headings.length){
    const dated=datedProjects(doc.text);
    if(dated.length)return dated.flatMap(s=>s.verified?[{...s,doc}]:[]);
  }
  const explicitStarts=new Set(headings.map(h=>h.start));
  // Rich-text exports also leave project names on their own line under 项目经历.
  let inProjects=false;
  for(const line of doc.text.matchAll(/[^\r\n]+/gu)){
    const title=line[0].trim().replace(/^[#*\s]+|[*\s]+$/gu,'');
    if(/^(?:项目经历|项目经验|个人项目|代表项目)[：:]?$/.test(title)){inProjects=true;continue;}
    if(/^(?:教育|工作|实习)(?:背景|经历)|^(?:专业技能|证书|自我评价|联系方式)/u.test(title)){inProjects=false;continue;}
    if(explicitStarts.has(line.index))continue;
    if(!inProjects&&!/^\s*#{1,6}\s/u.test(line[0]))continue;
    const label=title.replace(/^(?:[（(]?[一二三四五六七八九十\d]+[）).、．]\s*|[-•]\s*)/u,'').split(/[：:｜|]/u,1)[0].trim();
    if(label.length<2||label.length>80||/[。；，,]|负责|参与|建议|技术栈|职责|描述|背景|效果|成果|工具链/u.test(label)||
      /^(?:项目|系统|业务|团队|个人)(?:目标|概述|介绍|难点|亮点|特点|实现|架构|功能|内容|时间|周期|规模|角色|简介|经验|经历)$/u.test(label))continue;
    if(projectDocumentTitle.test(label)||/^[a-z][a-z\d -]*(?:[（(].+?[）)])?$/iu.test(label))headings.push({name:label,start:line.index});
  }
  if(isResume&&!headings.length){
    const narrative=/(?:^|(?<=[。；;，,\n]))[ \t]*(?:(?:此外|还|另|也)|我|本人|主要|曾经|曾)*(?:参与|负责|做|开发|维护)(?:了|过|的)?(?:一个|一项)?[ \t]*([^，,。：:；;\r\n]{2,48}?)(?:[ \t]*(项目))?(?=[，,。；;\r\n]|$)/gu;
    for(const m of doc.text.matchAll(narrative)){
      const name=m[1].trim();
      if((m[2]||projectDocumentTitle.test(name)||/^[A-Z][\w -]+$/u.test(name))&&!/使用|采用|以及|和|技术栈|调用/u.test(name))headings.push({name,start:m.index});
    }
  }
  headings.sort((a,b)=>a.start-b.start);
  return headings.map((h,i)=>{
    const boundary=doc.text.slice(h.start,headings[i+1]?.start).search(/\r?\n\s*(?:教育背景|教育经历|工作经历|专业技能|联系方式|自我评价|邮箱|电话|手机号)(?:[：:\s]|$)/u);
    return {...h,doc,end:boundary>=0?h.start+boundary:(headings[i+1]?.start??doc.text.length)};
  });
}
function buildProjectCatalog(documents,enabled,read){
  const cards=documents.filter(d=>d.type==='card'),resumes=documents.filter(d=>d.type==='resume');
  // A document can be explicitly named without its title becoming a project choice.
  const projectDocs=documents.filter(d=>!d.type&&isProjectDocument(d.title));
  const sections=[...resumes,...projectDocs]
    .flatMap(doc=>projectSectionsIn(read(doc),doc.type==='resume').map(s=>({...s,isResume:doc.type==='resume'})));
  const catalog=new Map();
  function register(name,aliases,weight,body=''){
    const entry=catalog.get(name)??{name,aliases:projectLabels(name),weight:0,description:''};
    entry.aliases.push(...aliases);
    entry.weight+=weight;
    entry.description+=' '+body;
    catalog.set(name,entry);
  }
  function evidenceWeight(body){
    return Number(/目标|场景|用于|用来|面向/u.test(body))+Number(/负责|职责|参与|承担/u.test(body))+Number(/交付|验收|结果|实现/u.test(body));
  }
  for(const card of cards)register(card.name,card.aliases,6+evidenceWeight(card.header),card.header);
  for(const row of enabled)if(row.conditions.project)register(row.conditions.project,[],2);
  function existingName(label){
    const extra=projectLabels(label);
    const same=[...catalog.values()].filter(p=>[p.name,...p.aliases].some(n=>projectKey(n)===projectKey(label))||
      extra.some(a=>projectKey(a)===projectKey(p.name)));
    return same.length===1?same[0].name:label;
  }
  for(const s of sections){
    s.project=existingName(s.name);
    const body=s.doc.text.slice(s.start,Math.min(s.end,s.start+1200));
    register(s.project,[s.name,...projectLabels(s.name)],(s.isResume?5:2)+evidenceWeight(body),body);
  }
  const documentProjects=new Map();
  const sectionDocuments=new Set(sections.map(s=>s.doc.id));
  for(const doc of projectDocs.filter(d=>!sectionDocuments.has(d.id))){
    const title=doc.title;
    const label=projectFileName(title)||title.replace(/[\s_·｜|-]*(?:项目)?(?:开发文档|说明文档|技术方案|项目介绍|项目说明|项目文档|设计文档)$/u,'').trim()||title;
    const name=existingName(label);
    documentProjects.set(title,name);
    register(name,[title],1,doc.header);
  }
  const projects=[...catalog.values()].sort((a,b)=>b.weight-a.weight);
  const names=projects.map(p=>p.name);
  return {cards,resumes,sections,projects,names,documentProjects,sectionDocuments};
}
function isPlainIntroduction(value) {
  const core=/自我介绍|(?:介绍(?:一下|下)?|讲讲|说说)(?:你|您)?自己/u.exec(value);
  if(!core)return false;
  const prefix=value.slice(0,core.index).replace(/好的?|嗯|请问|来|面试者|同学|候选人|你好|您好|麻烦|能不能|可以|能否|请|你|您|先|做|一个|个|简单地?|简短|一下|的|[，,。\s]/gu,'');
  const suffix=value.slice(core.index+core[0].length);
  return !prefix && /^(?:一下|下|吧|吗|么)?(?:[，,。\s]*(?:讲讲|说说|介绍一下)(?:你|您)?自己)?[吧吗么。？！!?\s]*$/u.test(suffix);
}
const backgroundQuestion = /自我介绍|(?:介绍|说说|讲讲|聊聊|谈谈)(?:一下|下)?(?:你|您)自己(?!的?(?:负责|开发|参与|做|实现|维护|编写|写|主导|搭建|设计))|(?:你|您)(?:自己)?(?:的|最|个人|主要|比较|有何|有什么|有哪些)*(?:擅长|优势|强项|工作背景|专业背景|从业背景)/u;
function isPersonalAdvice(request) {
  const interviewTopic=/简历|履历|自我介绍|介绍自己|项目经历|项目职责|个人优势|个人经历|工作经历|离职|谈薪|薪资|薪酬|工资|出差|带团队|管理经验|到岗|入职|职业规划|面试题/u;
  return interviewTopic.test(request) && /(?:如何|怎样|怎么)(?:写|准备|回答|组织|表述|描述|练习|计算)|(?:范文|模板|写法|话术|答题思路)|(?:举|给)(?:我)?(?:一)?个(?:通用)?(?:例句|范例|示例)|(?:通常|一般)(?:多长|如何|怎样|怎么|多少)/u.test(request);
}
const skipIntroduction = /(?:不(?:要|用|必|需要)?|别|跳过)(?:再|做|讲|说|谈|进行)*自我介绍/u;
// Each question topic has a narrower evidence pattern. A date of departure,
// for example, cannot establish a reason for leaving.
const experienceTopics = [
  {ask:/(?:为什么|为何|因何).{0,10}(?:离职|跳槽|离开)|(?:离职|跳槽|离开.{0,8}(?:公司|单位|东家)).{0,8}(?:原因|理由|为什么)/, fact:/离职原因|离职理由|跳槽原因|因为.+(?:离职|离开)|(?:离职|离开.+)(?:是)?因为/},
  {ask:/(?:几月|哪年|何时|什么时候).{0,8}离职|离职.{0,5}(?:时间|日期)/, fact:/离职(?:时间|日期)[：:]|(?:年|月|日)离职/},
  {ask:/(?:期望|预期|希望|意向|目标).{0,6}(?:薪酬|薪资|薪水|月薪|年薪|工资|待遇)|(?:薪酬|薪资|薪水|月薪|年薪|工资|待遇).{0,6}(?:期望|预期|要求)/, fact:/(?:期望|预期|希望|意向|目标)(?:的)?(?:薪酬|薪资|薪水|月薪|年薪|工资|待遇)|(?:薪酬|薪资|薪水|月薪|年薪|工资)预期[：:]/},
  {ask:/(?:上一[家份]|上[家份]|上一任|前一份|以前|之前).{0,18}(?:薪酬|薪资|薪水|月薪|年薪|工资|税前|税后|到手|拿到手)/, fact:/(?:上一[家份]|上[家份]|前一份).{0,10}(?:薪酬|薪资|薪水|月薪|年薪|工资|到手收入)[：:为是]/},
  {ask:/(?:上(?:一)?家(?:公司|单位|企业)?|原单位|前(?:雇主|东家)|(?:之前|以前).{0,6}(?:公司|单位)).{0,10}(?:叫|名称|哪家|哪一?个单位)|(?:以前|之前|上一份工作).{0,8}(?:在|的)?哪(?:一)?家(?:公司|单位|企业)/, fact:/(?:上一家公司|上家公司|上家单位|前雇主|前东家|原单位)(?:名称)?[：:是为]/},
  {ask:/(?:接受|适应|愿意|能否|能不能|能.{0,3}吗).{0,8}出差|出差.{0,7}(?:接受|意愿|愿意|可以吗)/, fact:/(?:出差意愿|出差安排)[：:]|(?:可以|愿意|接受|不能|无法|不愿意|不接受)(?:接受)?(?:短期|长期|异地|外地|偶尔|频繁|经常)?出差/},
  {ask:/(?:带|管|管理|带领)(?:过|了|的).{0,12}(?:几人|几个|多少|多大)|(?:带过|管理过|带领过).{0,10}团队.{0,6}(?:人数|规模)/, fact:/(?:直接下属(?:人数)?|带队人数|带队规模|管理人数)[：:]|(?:带过|带领过|管理过)[\d一二两三四五六七八九十]+(?:名|人|个)/},
  {ask:/到岗|入职时间|开始上班|何时入职|多久.{0,5}入职/, fact:/(?:到岗|入职)(?:时间|日期|周期)|(?:可|能|可以|能够|预计).{0,8}(?:到岗|入职)|(?:随时|[天周月日]后?)(?:到岗|入职)/},
  {ask:/职业规划|职业目标|未来.{0,8}(?:规划|发展方向)/, fact:/职业规划|职业目标|我的.{0,6}发展方向/},
  {ask:/学历|毕业.{0,5}(?:院校|学校|大学)|什么专业/, fact:/学历[：:]|毕业[于院学]|所学专业[：:]/},
  {ask:/工作年限|(?:做|从业|工作|开发)(?:了)?(?:几|多少)年|几年.{0,4}经验/, fact:/工作年限[：:]|[\d一二三四五六七八九十]+年(?:的)?(?:工作|开发|从业)经验/}
];
const ownImplementation = /(?:你|您|本人)(?:在[^，,。？！?]{1,24}?)?(?:自己|个人|手里|这边|具体|主要|实际|亲自|当时|独立|参与|来|所|都)*(?:编写|开发|实现|维护|写|做)(?:了|的|是|过|哪|什么|多少|怎样|怎么|如何)/u;
const measuredResult = /^(?:那么?[，,\s]*)?(?:你们)?(?:当时|实际|实测|最终|线上|上线后|项目)?的?(?:准确率|召回率|命中率|吞吐量|并发数|付费(?:用户)?数|QPS|响应(?:时间|耗时)).{0,15}(?:多少|多高|多大|几成|翻了几倍|提高了几)/iu;
const pastImplementation = /(?:你|您)(?:亲自|自己|当时)?(?:部署|搭建|接入|上线|实现|维护)过的|你们(?:当时|最终|上线时)(?:实际)?(?:用|选|接入|部署)(?:的|了)|你们的[^，。？！?,]{1,32}(?:怎么|如何)(?:接入?|部署|搭建|实现|部署上线)的/u;
const observedLatency=/(?:(?:你们|您|你|本人)(?:的|项目的)|(?=[^？?。]*(?:实测|最终|实际|当时|上线后|[降压做达]到了))(?:你们?|您|本人|实测|线上实际)[^？?。]{0,26})\s*(?:P(?:50|90|95|99)|首字延迟|尾延迟|响应时延)[^？?。]{0,18}(?:多少|几(?:毫秒|秒)|降到哪)/iu;
const deploymentMeasurement = /^(?:那么?[，,\s]*)?(?:你们|简历[上里中]|项目(?:里|中|的)?(?=当时|实际|实测|上线后|峰值|显存|并发)|线上|实测|上线后)(?=[^？?。]{0,40}(?:显存|并发|准确率|召回率|命中率|吞吐量|QPS))[^？?。]{0,60}(?:多少|多高|多大|几个|几路|几\s*(?:g|张))/iu;
const aiCodeShare = /(?:你|您)们?(?:平时|当时|实际)?(?:使用|用|让)\s*AI\s*(?:辅助)?(?:编写|写|生成)(?:了|过)多少代码|^(?:(?:你|您)们?(?:项目中|平时)?(?:使用|用|的)?)?\s*AI\s*(?:生成|写)(?:的)?代码(?:的)?(?:比例|占比)(?:是|有)?多少[？?。\s]*$/iu;
const isProjectFollowup = value => projectFollowup.test(value)||ownImplementation.test(value)||measuredResult.test(value)||aiCodeShare.test(value)||
  pastImplementation.test(value)||((deploymentMeasurement.test(value)||observedLatency.test(value))&&!/如果|假设|估算|估计需要|一般需要|如何计算|怎么计算|怎么算/u.test(value));
const ordinalPattern = /第\s*([0-9一二两三四五六七八九十百]+)\s*(?:个|项|段)?\s*项目|项目\s*([0-9一二两三四五六七八九十百]+)(?=\s*[：:、.．)）])/gu;
function ordinalNumber(part) {
  if (/^\d+$/.test(part)) return Number(part);
  const hundreds=/^([一二两三四五六七八九])百(?:零?(.+))?$/.exec(part);
  if(hundreds)return ordinalNumber(hundreds[1])*100+(hundreds[2]?ordinalNumber(hundreds[2]):0);
  const digit = '零一二三四五六七八九'.indexOf(part.replace('两','二'));
  if (digit > 0) return digit;
  const tens = /^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/.exec(part);
  return tens ? (tens[1] ? ordinalNumber(tens[1]) : 1)*10 + (tens[2] ? ordinalNumber(tens[2]) : 0) : NaN;
}
function ordinalMentions(value) {
  return [...value.matchAll(ordinalPattern)].map(m=>({number:ordinalNumber(m[1]||m[2]),index:m.index,end:m.index+m[0].length}));
}
function questionOrdinals(value) {
  const mentions=ordinalMentions(value);
  if(mentions.length)return mentions;
  const position=/(?:简历|履历)(?:的|上|中|里|面|排在|排|列在|列|项目经历|项目)*第\s*([\d一二两三四五六七八九十百]+)\s*(?:位的(?:那[个项]|这[个项])?(?:项目)?|项|个项目)/u.exec(value);
  if(position)return [{number:ordinalNumber(position[1])}];
  return /(?:简历|履历)(?:上|里|中|的|列在|排在)*(?:首项|(?:最上面|首位|开头)(?:的)?(?:那[个项]|这[个项])?项目|首个项目|头一个项目)/u.test(value)?[{number:1}]:[];
}
function documentRole(title,sourceName,header) {
  if(companyTitle.test(title))return {type:'company'};
  if (exampleTitle.test(title)||coachingTitle.test(title)) return {};
  if (/^(?:已确认自我介绍(?:口述稿)?|自我介绍(?:口述稿)?[（(]已确认[）)])$/.test(title)) return {type:'script'};
  if (/^(?:已确认个人摘要|个人摘要[（(]已确认[）)])$/.test(title)) return {type:'summary'};
  const card=cardTitle.exec(title);
  if (card && Number(card[1])>0 && card[2].trim()) return {type:'card',order:Number(card[1]),name:card[2].trim(),aliases:(card[3]||'').split(/[、，,]/).map(s=>s.trim()).filter(Boolean)};
  if (/^(?:个人摘要|自我介绍(?:口述稿)?)$/.test(title)) return {type:'legacyIntro'};
  const firstLine=header.trimStart().split(/[\r\n]/,1)[0].replace(/^[#\s]+/,'');
  if(exampleTitle.test(firstLine)||exampleTitle.test(sourceName))return {};
  const resumeHeader=/^(?:(?:个人|求职|应聘)?简历|履历表|resume|curriculum vitae)(?:$|\s*[|｜：:])/iu;
  return resumeTitle.test(title)||resumeTitle.test(sourceName)||resumeHeader.test(firstLine)?{type:'resume'}:{};
}
function correctedQuestion(question){
  const reset=question.split(/(?:[，,。；;\s]*不对[，,。\s]*|我(?:想问|问|说)的是|改(?:问|说|成)|换成)/u);
  if(reset.length>1 && reset.at(-1).trim())return reset.at(-1).trim();
  const correction=/(?:不是|别(?:讲|说|谈)|不(?:问|讲|说|谈)).+?(?:[，,。\s]*(?:而是|[，,]\s*(?:是|讲|问|说|谈)))(.+)$/u.exec(question);
  return correction?correction[1].trim():question;
}
function projectScope(question, previous, configured, names, titles, confirmed, cards, resolveOrdinal, descriptorProjects, intent) {
  const known=[...new Set([...names,...titles])];
  const aliases=new Map();
  for(const card of cards)aliases.set(card.name,[...(aliases.get(card.name)||[]),...card.aliases]);
  const namedIn = (q,candidates) => {
    const found=candidates.filter(name => mentionsProject(q,name) || aliases.get(name)?.some(alias=>mentionsProject(q,alias)));
    // Shared names are not enough to pick an edition. The question must
    // contain an unambiguous distinguishing label from the original title.
    if(found.length<2)return found;
    const family=new Set(found.map(name=>projectKey(name.split(/[（(｜|]/u,1)[0])));
    if(family.size!==1)return found;
    const versions=found.filter(name=>Array.from(name.matchAll(/[（(]([^（）()]{2,45})[）)]/gu))
      .some(m=>mentionsProject(q,m[1])));
    return versions.length===1?versions:found;
  };
  const ambiguous = choices=>({needsProjectClarification:true,projectChoices:choices,projectExplicit:false});
  const scope = (project,explicit=false)=>({...(project?{resolvedProject:project}:{}),needsProjectClarification:false,projectExplicit:explicit});
  if(names.includes(confirmed))return scope(confirmed,true);
  function projectUtterance(original,hasProjectContext){
    let q=correctedQuestion(original);
    if(q!==original && !q.includes('项目') && (/项目/.test(original)||hasProjectContext)){
      q=q.replace(/(第[一二两三四五六七八九十\d]+个)(?!项目)/,'$1项目');
    }
    // A change of implementation inside a named project is not a switch of project.
    if(/换成|改成/.test(original) && !/项目/.test(q) && !namedIn(q,known).length)return original;
    return q;
  }
  const original=question;question=projectUtterance(original,previous.some(q=>/项目/.test(q)));
  const isCorrection=original!==question;
  const requested=requestedProject(question);
  const exactNames=requested?names.filter(n=>[n,...(aliases.get(n)||[])].some(label=>projectKey(label)===projectKey(requested))):[];
  const projectMentions=exactNames.length===1?exactNames:namedIn(question,names);
  const ordinals=questionOrdinals(question);
  if(ordinals.length){
    // A shared label alone must not contradict an explicit ordinal. A
    // *different* named edition still makes the reference ambiguous.
    const choices=projectMentions.length>1&&new Set(projectMentions.map(n=>projectKey(n.split(/[（(｜|]/u,1)[0]))).size===1;
    const result=resolveOrdinal(ordinals);
    if(projectMentions.length && result.resolvedProject && projectMentions.some(name=>name!==result.resolvedProject)
      && !(choices&&projectMentions.includes(result.resolvedProject)&&!/[（(]|(?:多|单)\s*Agent|RAG/iu.test(question))){
      return ambiguous([...new Set([...projectMentions,...(names.includes(result.resolvedProject)?[result.resolvedProject]:[])])]);
    }
    return result;
  }
  if(projectMentions.length>1)return ambiguous(projectMentions);
  const mentions=projectMentions.length?projectMentions:namedIn(question,titles);
  if(mentions.length===1)return scope(mentions[0],true);
  if(isCorrection && (/项目/.test(original)||namedIn(original,names).length))return ambiguous(names);
  const recent=previous.length?namedIn(previous.at(-1),names):[];
  if(anotherProject.test(question)&&names.length){
    const alternatives=names.filter(name=>!recent.includes(name)&&name!==configured);
    return alternatives.length?scope(alternatives[0]):ambiguous([]);
  }
  // A new, unrecognised project name must not silently reuse the preceding project's facts.
  function unknownProject(q){
    return !!requestedProject(q);
  }
  if(requested!==undefined){
    const candidates=requested?descriptorProjects(requested):names;
    if(requested&&candidates.length>1)return ambiguous(candidates);
    const best=candidates.find(name=>recent.includes(name)) || (candidates.includes(configured)?configured:candidates[0]);
    return best?scope(best):ambiguous([]);
  }
  const edition=/(?:你们?|您|简历|当时|那个|这个|之前)(?:的|做过的|上|里|那个|这个|\s)*(多\s*(?:个\s*)?(?:智能体|agents?)|rag|智能体|agent)\s*(?:版|版本|那个|的)?\s*项目/iu.exec(question);
  if(edition){
    const matched=descriptorProjects(edition[1]);
    return matched.length===1?scope(matched[0],true):ambiguous(matched);
  }
  if(unknownProject(question))return ambiguous(names);
  // A named subject before the candidate ("某工具在你手里…") cannot be
  // resolved by choosing the only card or by reusing an older turn.
  const unrecognizedSubject = q => {
    if(!isProjectFollowup(q)||!/[你您]/u.test(q))return false;
    if(/^(?:所以|那|那么)?(?:这部分|这块|这个环节|(?:退款)?审批|评测|检索|部署|验收|开发)(?:工作)?(?:是|由)(?:你|您)/u.test(q))return false;
    const location=/[你您]在([^，,。？！?]{2,32}?)(?:中|里|上)?(?:主要|实际|亲自|具体)?(?:负责|编写|开发|实现|维护|做了|写了)/u.exec(q);
    if(location && !/^(?:这个|那个|该|项目|当时|其中|这里|这块|工作|中|里|上)+$/u.test(location[1]))return true;
    const prefix=q.split(/(?:在)?[你您]/u,1)[0].replace(/^(?:(?:那(?:么)?|好|嗯|请问|能否|能不能|可以|能|请|说说|讲讲|谈谈|分享|介绍|一下|具体|所以|在|对于|关于|[，,。：:\s]))+/u,'');
    return prefix.length>=2 && !/^(?:这个|那个|上个|上述|该|刚才|这里|其中|项目|在|中|里|的|到底|实际上|当时|主要|具体|最后|这块|哪一?(?:块|段|部分)(?:是)?|工作|模块|部分|[，,。\s])+$/u.test(prefix);
  };
  if(unrecognizedSubject(question))return names.length?ambiguous(names):scope();
  if(isProjectFollowup(question)||contextualFollowup.test(question)||intent.personalIntent==='project'){
    for(const previousQuestion of previous.slice().reverse()){
      const q=projectUtterance(previousQuestion,false);
      const ordinals=questionOrdinals(q);
      if(ordinals.length)return resolveOrdinal(ordinals);
      // A title emitted by the UI is stronger than the shared short name
      // of several variants (e.g. two dated versions of one product).
      const explicitTitle=/^关于([^：\n]{1,300})：/u.exec(q)?.[1];
      if(explicitTitle&&names.includes(explicitTitle))return scope(explicitTitle);
      const matches=namedIn(q,known);
      if(matches.length>1)return names.length?ambiguous(names):scope(configured);
      if(matches.length===1)return scope(matches[0]);
      if(anotherProject.test(q)&&names.length)return ambiguous(names);
      if(unknownProject(q)||unrecognizedSubject(q))return ambiguous(names);
      if(!isProjectFollowup(q)&&!contextualFollowup.test(q)&&!classifyQuestion(q).personalMetric){
        if(configured)return scope(configured);
        return names.length?ambiguous(names):scope();
      }
    }
    if(contextualFollowup.test(question)&&!isProjectFollowup(question))return scope(configured);
    if(!configured && names.length){
      if(names.length>1&&(intent.personalMetric||cards.some(p=>p.description.trim())&&
          /(?:那|这|刚才|当时|具体|你们|哪个|怎么|负责|是否|做过|实现|主导)/u.test(question)))return ambiguous(names);
      return scope(names[0]);
    }
  }
  return scope(configured);
}
function chunks(value) {
  const result = [];
  for (let start = 0; start < value.length; start += 1000) {
    result.push({ start, end: Math.min(value.length, start + 1200), text: value.slice(start, start + 1200) });
  }
  return result;
}
// A metric is scoped by its environment, stage and subject. Carry only
// normalized constraints across turns, never a question's proposed value.
const scopeGroups=[
  [/线上|生产环境|上线后/u,/离线|线下|测试集|测试环境|仿真/u],
  [/意图(?:分类|识别)?|路由|归类|分类|分流/u,/最终(?:回答|答案|输出)|端到端|最终答复|问答|回答|答案/u,/检索|召回(?!率)/u,/重排|精排/u,/生成(?:环节|阶段|答案)?/u],
  [/退款|退单/u,/支付|扣款/u,/下单/u,/审批/u,/转账/u],
  [/首字|首个\s*token|ttft/iu,/全量响应|完整响应|尾字/u],
  [/推理/u,/训练/u,/工具调用/u,/模型调用/u]
];
function metricScope(question,previous){
  const match=(text,group)=>group.map((r,k)=>r.test(text)?k:-1).filter(k=>k>=0);
  const fields=metricFields(previous?question.replace(/这(?:个)?比例/gu,''):question);
  return {fields:[...new Set(fields.length?fields:previous?.fields||[])],dimensions:scopeGroups.map((group,i)=>{
    const explicit=match(question,group);
    return explicit.length?explicit:previous?.dimensions[i]||[];
  })};
}
function matchesMetricScope(text,scope){
  if(!scope.fields.length)return false;
  const candidate=metricScope(text);
  if(!scope.fields.every(f=>candidate.fields.includes(f)))return false;
  if(/未上线|没有上线|仅供测试|尚未上线/u.test(text)&&scope.dimensions[0].includes(0))return false;
  return scope.dimensions.every((required,i)=>candidate.dimensions[i].length<=1&&(!required.length||
    required.length===1&&candidate.dimensions[i][0]===required[0]));
}
// A number elsewhere on the same card is not a measurement of this field.
// Preserve the quoted source text and offsets when a narrower excerpt is needed.
function metricEvidence(item,scope) {
  const {fields}=scope;
  const negative=/未测|没有测|没有统计|未统计|未记录|没测/u;
  const uncertain=/示例|话术|假设|举例|例如|建议|目标|待核实|待确认|计划|预计|参考回答|假如|如果|拟定|期望|预测|假定|未核实|未确认/u;
  const values=/\d|百分之|[一二两三四五六七八九十]+(?:成|万|秒|倍|笔|毫秒)/u;
  if(item.kind==='qa'){
    const body=item.title+'\n'+item.text;
    if(uncertain.test(body)||/如何计算|怎么算|怎么定义|如何定义/u.test(item.title))return;
    if(matchesMetricScope(body,scope)&&(negative.test(item.text)||values.test(item.text)))return item;
    return;
  }
  const lines=Array.from(item.text.matchAll(/[^\n\r。；;！？]+/gu));
  const matches=lines.filter(([s])=>matchesMetricScope(s,scope)&&!uncertain.test(s)&&(negative.test(s)||values.test(s)));
  const match=matches[0];
  if(matches.length>1&&new Set(matches.map(m=>normalize(m[0]))).size>1)return {metricConflict:true};
  if(!match){
    // A confirmed limit on deployment is useful when asked for production
    // performance. Do not quote unrelated test scores from the rest of the card.
    if(item.evidenceType==='本人确认项目卡' && fields.some(f=>/^(?:qps|tps|ttft|p(?:50|90|95|99)|吞吐|并发|响应时间|时延|延迟)$/iu.test(f))){
      const boundary=lines.find(([s])=>/(?:仅|只)(?:在|做过?|有)?(?:测试|离线|内网|预发)|未(?:正式)?上线|没有(?:确认)?(?:对外)?上线/u.test(s)&&!values.test(s)&&!uncertain.test(s));
      if(boundary){
        const start=item.location.start+boundary.index;
        return {...item,testOnly:true,text:boundary[0],location:{...item.location,start,end:start+boundary[0].length}};
      }
    }
    if(item.evidenceType==='本人确认项目卡'&&!scope.dimensions.some(a=>a.length)&&/未记录/u.test(item.text)&&!values.test(item.text))return item;
    return;
  }
  // A short card may also explain how this particular result was obtained.
  if(item.evidenceType==='本人确认项目卡'&&!lines.some(line=>line!==match&&(values.test(line[0])||uncertain.test(line[0]))))return item;
  const start=item.location.start+match.index;
  return {...item,text:match[0],location:{...item.location,start,end:start+match[0].length}};
}
function parseCSV(input, delimiter = ',') {
  const rows = []; let row = [], field = '', quoted = false, closed = false;
  for (let i = 0; i <= input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === undefined) throw new Error('CSV引号未闭合');
      if (ch === '"') { if (input[i + 1] === '"') { field += '"'; i++; } else { quoted = false; closed = true; } }
      else field += ch;
    } else if (ch === delimiter || ch === '\r' || ch === '\n' || ch === undefined) {
      row.push(field); field = ''; closed = false;
      if (ch !== delimiter) { if (row.some(v => v !== '')) rows.push(row); row = []; if (ch === '\r' && input[i + 1] === '\n') i++; }
    } else if (ch === '"') {
      if (field || closed) throw new Error('CSV引号位置不正确');
      quoted = true;
    } else { if (closed) throw new Error('CSV闭合引号后有多余字符'); field += ch; }
  }
  return rows;
}
function qaInput(value) {
  object(value);
  const question = text(value.question, '问题', LIMITS.questionChars).trim();
  const answer = text(value.answer, '答案', LIMITS.answerChars).trim();
  const aliases = value.aliases === undefined ? [] : value.aliases;
  if (!Array.isArray(aliases) || aliases.length > 30) throw new Error('别名最多30条');
  if (aliases.length && value.aliasesConfirmed !== true) throw new Error('题目别名必须由用户明确确认条件一致');
  if (value.enabled !== undefined && typeof value.enabled !== 'boolean') throw new Error('启用状态须为布尔值');
  return { question, answer, aliases: [...new Set(aliases.map(v => text(v, '别名', LIMITS.questionChars).trim()))], conditions: conditions(value.conditions), enabled: value.enabled !== false };
}
function parseQAImport(input, format) {
  text(input, '导入内容', LIMITS.importChars);
  input = input.replace(/^\uFEFF/, '');
  if (format === 'paste') format = /^\s*问[：:]/u.test(input) && !input.trimStart().split(/[\r\n]/, 1)[0].includes('\t') ? 'pairs' : 'tsv';
  let rows;
  if (format === 'json') {
    try { rows = JSON.parse(input); } catch { throw new Error('JSON格式不正确'); }
    if (!Array.isArray(rows)) throw new Error('JSON问答须为数组');
  } else if (format === 'pairs') {
    rows = [];
    let pair, field;
    for (const line of input.split(/\r\n|[\r\n]/u)) {
      const marker = /^\s*([问答])[：:]\s*(.*)$/u.exec(line);
      if (marker?.[1] === '问') {
        if (pair) rows.push(pair);
        const inline = /^(.*?(?:\s|[？?。]))答[：:]\s*(.*)$/u.exec(marker[2]);
        pair = { question: inline ? inline[1] : marker[2], answer: inline ? inline[2] : '' };
        field = inline ? 'answer' : 'question';
      } else if (marker) {
        if (!pair || field === 'answer') throw Error('每条问答请先写“问：”，再写“答：”');
        field = 'answer'; pair.answer = marker[2];
      } else if (pair) pair[field] += '\n' + line;
      else if (line.trim()) throw Error('每条问答须以“问：”起头');
    }
    if (pair) rows.push(pair);
  } else if (format === 'csv' || format === 'tsv') {
    const parsed = parseCSV(input, format === 'tsv' ? '\t' : ',');
    const columns = ['question', 'answer', 'project', 'technologyVersion', 'role'];
    const labels = new Map([['问题','question'],['题目','question'],['答案','answer'],['原答案','answer'],['项目','project'],['适用项目','project'],['技术版本','technologyVersion'],['适用技术版本','technologyVersion'],['角色','role']]);
    let headers = (parsed[0] || []).map(h => labels.get(h.trim()) || h.trim());
    if (format === 'tsv' && !(headers.includes('question') && headers.includes('answer'))) headers = columns.slice(0, 2);
    else parsed.shift();
    if (!headers.includes('question') || !headers.includes('answer') || new Set(headers).size !== headers.length || headers.some(h => !columns.includes(h))) throw new Error('表头须含 question、answer，可选 project、technologyVersion、role');
    rows = parsed.map(row => {
      if (row.length !== headers.length) throw new Error('表格列数不一致。无表头时，请粘贴问题和答案两列。');
      const values = Object.fromEntries(headers.map((key, i) => [key, row[i]]));
      return { question: values.question, answer: values.answer, conditions: Object.fromEntries(['project', 'technologyVersion', 'role'].filter(k => values[k]).map(k => [k, values[k]])) };
    });
  } else throw new Error('问答仅支持 JSON、CSV、Excel 两列及“问：答：”文本');
  if (!rows.length || rows.length > LIMITS.rows) throw new Error('一次导入须为1至1000条问答');
  // Imported aliases are never trusted as manually reviewed, even if the file sets a confirmation flag.
  return rows.map((row, i) => {
    try {
      if (row?.aliases?.length) throw new Error('导入别名须在界面逐条人工确认后添加');
      return qaInput(row);
    } catch (error) { throw Error(`第 ${i + 1} 条：${error.message}`); }
  });
}

function qaKey(row) { return JSON.stringify([personalQuestionKey(row.question), conditions(row.conditions)]); }
// Preserve indentation and meaningful spaces in an answer when identifying duplicates.
function answerKey(answer) { return answer.normalize('NFC').replace(/\r\n?/g, '\n'); }
function groupQAImport(rows, saved) {
  const groups = new Map(), existing = new Map(), knownAnswers = new Map();
  for (const item of saved) {
    const key = qaKey(item);
    if (!existing.has(key)) existing.set(key, []);
    existing.get(key).push(item);
  }
  const counts = { new: 0, duplicate: 0, conflict: 0 };
  rows.forEach((row, index) => {
    const key = qaKey(row);
    if (!groups.has(key)) {
      const matches = existing.get(key) || [];
      groups.set(key, { question: row.question, conditions: row.conditions, existing: matches, variants: [], rows: [] });
      knownAnswers.set(key, { saved: new Set(matches.map(v => answerKey(v.answer))), incoming: new Map() });
    }
    const group = groups.get(key), answer = answerKey(row.answer), known = knownAnswers.get(key);
    let status;
    if (known.saved.size > 1 && !known.incoming.has(answer)) status = 'conflict';
    else if (known.incoming.has(answer) || known.saved.has(answer)) status = 'duplicate';
    else status = group.variants.length || group.existing.length ? 'conflict' : 'new';
    if (!known.incoming.has(answer)) {
      const variant = { index, answer: row.answer, lineNumbers: [] };
      group.variants.push(variant); known.incoming.set(answer, variant);
    }
    known.incoming.get(answer).lineNumbers.push(index + 1);
    group.rows.push({ index, status });
    counts[status]++;
  });
  for (const group of groups.values()) {
    group.conflict = group.rows.some(r => r.status === 'conflict');
    // A new key with competing answers requires one explicit choice for the entire group.
    if (group.conflict && group.rows[0].status === 'new') {
      group.rows[0].status = 'conflict'; counts.new--; counts.conflict++;
    }
  }
  return { groups: [...groups.values()], counts };
}

function openStore(dbPath) {
  text(dbPath, '数据库路径', 4096);
  const db = new DatabaseSync(dbPath);
  // Keep the original eight-column document layout for older writers. Missing
  // opt-outs mean enabled, including for profiles created before these tables.
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY,name TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS documents(id TEXT PRIMARY KEY,profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,title TEXT NOT NULL,text TEXT NOT NULL,format TEXT NOT NULL,source_name TEXT NOT NULL,hash TEXT NOT NULL,revision INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS disabled_common(profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,entry_id INTEGER NOT NULL,PRIMARY KEY(profile_id,entry_id));
    CREATE TABLE IF NOT EXISTS disabled_documents(document_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE);
    CREATE TEMP VIEW document_status AS
      SELECT d.*, d.rowid AS document_order, x.document_id IS NULL AS enabled FROM documents d LEFT JOIN disabled_documents x ON x.document_id=d.id;
    CREATE TEMP VIEW enabled_documents AS SELECT * FROM document_status WHERE enabled=1;
    CREATE TABLE IF NOT EXISTS chunks(document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,start INTEGER NOT NULL,end INTEGER NOT NULL,text TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS chunks_document ON chunks(document_id);
    CREATE TABLE IF NOT EXISTS qa(id TEXT PRIMARY KEY,profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,question TEXT NOT NULL,answer TEXT NOT NULL,aliases TEXT NOT NULL,conditions TEXT NOT NULL,enabled INTEGER NOT NULL,revision INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS history(id TEXT PRIMARY KEY,profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,created_at TEXT NOT NULL,data TEXT NOT NULL);
  `);
  // Keep tokens for just the active profile revision. Above the cache budget,
  // score additional passages as usual without retaining their tokens.
  const lexicalCache = new Map();
  let cachedEvidence, cachedProfile, cachedRevision, cachedProjectCatalog, cachedCharacters = 0;
  function clearLexicalCache() {
    lexicalCache.clear();
    cachedEvidence = cachedProfile = cachedRevision = cachedProjectCatalog = undefined;
    cachedCharacters = 0;
  }
  function cachedTerms(item,wholeWords) {
    const key = item.sourceId + ':' + item.sourceRevision + ':' + (item.location.start ?? 'qa') + (wholeWords?':words':'');
    const cached = lexicalCache.get(key);
    if (cached) return cached;
    const tokens = wholeWords?subjectWords(item.searchable):terms(item.searchable);
    if (lexicalCache.size < 2048 && cachedCharacters + item.searchable.length <= 400000) {
      lexicalCache.set(key, tokens);
      cachedCharacters += item.searchable.length;
    }
    return tokens;
  }
  function profile(profileId) { id(profileId); const p = db.prepare('SELECT * FROM profiles WHERE id=?').get(profileId); if (!p) throw new Error('人物不存在'); return p; }
  function transaction(fn) { db.exec('BEGIN'); try { const value = fn(); db.exec('COMMIT'); return value; } catch (error) { db.exec('ROLLBACK'); throw error; } }
  function bump(profileId) {
    db.prepare('UPDATE profiles SET revision=revision+1 WHERE id=?').run(profileId);
    if (cachedProfile === profileId) clearLexicalCache();
  }
  function documentToggle(enabled) {
    return db.prepare(enabled ? 'DELETE FROM disabled_documents WHERE document_id=?'
      : 'INSERT INTO disabled_documents(document_id) VALUES(?) ON CONFLICT DO NOTHING');
  }
  function toggleBatch(request, common) {
    const { profileId, ids, enabled, kind } = object(request);
    if (typeof enabled !== 'boolean') throw new Error('启用状态须为布尔值');
    if (!Array.isArray(ids) || !ids.length || ids.length > LIMITS.rows) throw new Error('请选择1至1000条记录');
    if (new Set(ids).size !== ids.length) throw new Error('记录标识重复');
    if (!common && kind !== 'qa' && kind !== 'document') throw new Error('资料类型无效');
    return transaction(() => {
      const { revision } = profile(profileId);
      let changed = 0;
      if (common) {
        const toggle = db.prepare(enabled ? 'DELETE FROM disabled_common WHERE profile_id=? AND entry_id=?'
          : 'INSERT INTO disabled_common(profile_id,entry_id) VALUES(?,?) ON CONFLICT DO NOTHING');
        for (const entryId of ids) {
          if (!Number.isSafeInteger(entryId) || !commonIds.has(entryId)) throw new Error('公共题编号无效');
          changed += toggle.run(profileId, entryId).changes;
        }
      } else {
        const isDoc = kind === 'document';
        const lookup = db.prepare(isDoc ? 'SELECT enabled FROM document_status WHERE id=? AND profile_id=?'
          : 'SELECT enabled FROM qa WHERE id=? AND profile_id=?');
        const toggle = isDoc ? documentToggle(enabled) : null;
        const update = db.prepare(isDoc ? 'UPDATE documents SET revision=revision+1 WHERE id=? AND profile_id=?'
          : 'UPDATE qa SET enabled=?,revision=revision+1 WHERE id=? AND profile_id=?');
        for (const recordId of ids) {
          const row = lookup.get(id(recordId), profileId);
          if (!row) throw new Error('记录不存在或不属于当前人物');
          if (!!row.enabled === enabled) continue;
          if (isDoc) {
            toggle.run(recordId);
            update.run(recordId, profileId);
          } else update.run(+enabled, recordId, profileId);
          changed++;
        }
      }
      if (changed) bump(profileId);
      return { changed, knowledgeRevision: revision + (changed ? 1 : 0) };
    });
  }
  function existing(table, profileId, recordId) {
    const row = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id(recordId));
    if (!row || row.profile_id !== profileId) throw new Error('记录不存在或不属于当前人物');
    return row;
  }
  function capacity(table, profileId, isNew) { if (isNew && db.prepare(`SELECT count(*) AS n FROM ${table} WHERE profile_id=?`).get(profileId).n >= LIMITS.rows) throw new Error('当前人物记录数量达到1000条上限'); }
  function budget(profileId, difference) {
    const docs = db.prepare('SELECT coalesce(sum(length(text)),0) AS n FROM documents WHERE profile_id=?').get(profileId).n;
    const qa = db.prepare('SELECT coalesce(sum(length(question)+length(answer)+length(aliases)),0) AS n FROM qa WHERE profile_id=?').get(profileId).n;
    if (docs + qa + difference > LIMITS.profileChars) throw new Error('当前人物资料超过500万字符上限');
  }
  function publicQA(row) { return { id: row.id, profileId: row.profile_id, question: row.question, answer: row.answer, aliases: JSON.parse(row.aliases), aliasesConfirmed: true, conditions: JSON.parse(row.conditions), enabled: !!row.enabled, revision: row.revision }; }
  function writeQA(profileId, data, old) {
    const aliases = JSON.stringify(data.aliases);
    capacity('qa', profileId, !old);
    budget(profileId, data.question.length + data.answer.length + aliases.length - (old ? old.question.length + old.answer.length + old.aliases.length : 0));
    const recordId = old?.id || randomUUID(), revision = (old?.revision || 0) + 1;
    db.prepare('INSERT INTO qa VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET question=excluded.question,answer=excluded.answer,aliases=excluded.aliases,conditions=excluded.conditions,enabled=excluded.enabled,revision=excluded.revision').run(recordId, profileId, data.question, data.answer, aliases, JSON.stringify(data.conditions), +data.enabled, revision);
    return publicQA(existing('qa', profileId, recordId));
  }
  function planImport(request) {
    const { profileId, text: input, format } = object(request);
    const { revision } = profile(profileId);
    const rows = parseQAImport(input, format);
    const token = createHash('sha256').update(JSON.stringify([profileId, revision, format, input])).digest('hex');
    return { rows, preview: { profileId, token, ...groupQAImport(rows, api.listQA(profileId)) } };
  }
  function publicDoc(row) { return { resumeSource: documentRole(row.title,row.source_name,row.text.slice(0,200)).type==='resume', id: row.id, profileId: row.profile_id, title: row.title, text: row.text, format: row.format, sourceName: row.source_name, hash: row.hash, enabled: !!row.enabled, revision: row.revision }; }
  function remove(table, profileId, recordId) { profile(profileId); existing(table, profileId, recordId); return transaction(() => { db.prepare(`DELETE FROM ${table} WHERE id=? AND profile_id=?`).run(recordId, profileId); if (table !== 'history') bump(profileId); return true; }); }
  const reviews = require('./review.cjs').openReviews(db, dbPath);
  const api = {
    reviews,
    listProfiles: () => db.prepare('SELECT id,name,revision AS knowledgeRevision FROM profiles ORDER BY rowid').all(),
    saveProfile(value) {
      object(value); const name = text(value.name, '人物名称', 100).trim();
      if (value.id) { profile(value.id); db.prepare('UPDATE profiles SET name=? WHERE id=?').run(name, value.id); }
      else { if (api.listProfiles().length >= 100) throw new Error('人物最多100个'); value = { ...value, id: randomUUID() }; db.prepare('INSERT INTO profiles(id,name) VALUES(?,?)').run(value.id, name); }
      return { id: value.id, name, knowledgeRevision: profile(value.id).revision };
    },
    deleteProfile(profileId) {
      profile(profileId);
      reviews.removeProfileFiles(profileId);
      db.prepare('DELETE FROM profiles WHERE id=?').run(profileId);
      if (cachedProfile === profileId) clearLexicalCache();
      return true;
    },
    listDisabledCommon(profileId) {
      profile(profileId);
      return db.prepare('SELECT entry_id FROM disabled_common WHERE profile_id=? ORDER BY entry_id').all(profileId)
        .map(row => row.entry_id).filter(entryId => commonIds.has(entryId));
    },
    setCommonEnabled: request => toggleBatch(request, true),
    setKnowledgeEnabled: request => toggleBatch(request, false),
    listDocuments(profileId) { profile(profileId); return db.prepare('SELECT * FROM document_status WHERE profile_id=? ORDER BY document_order DESC').all(profileId).map(publicDoc); },
    saveDocument(value) {
      object(value); profile(value.profileId);
      const title = text(value.title, '文档标题', 300).trim(), content = text(value.text, '文档内容', LIMITS.documentChars);
      const format = value.format || 'txt'; if (!['txt', 'md'].includes(format)) throw new Error('当前仅支持TXT与Markdown文本，不支持PDF/DOCX');
      const sourceName = text(value.sourceName, '来源名称', 1024, true);
      if (value.enabled !== undefined && typeof value.enabled !== 'boolean') throw new Error('启用状态须为布尔值');
      return transaction(() => {
        const old = value.id ? existing('document_status', value.profileId, value.id) : null;
        if (old && value.revision !== undefined && old.revision !== value.revision) throw new Error('这条资料已更新，请从列表重新打开核对');
        capacity('documents', value.profileId, !old); budget(value.profileId, content.length - (old?.text.length || 0));
        const recordId = old?.id || randomUUID(), revision = (old?.revision || 0) + 1, hash = createHash('sha256').update(content).digest('hex');
        db.prepare('INSERT INTO documents VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,text=excluded.text,format=excluded.format,source_name=excluded.source_name,hash=excluded.hash,revision=excluded.revision').run(recordId, value.profileId, title, content, format, sourceName, hash, revision);
        if (value.enabled !== undefined) documentToggle(value.enabled).run(recordId);
        db.prepare('DELETE FROM chunks WHERE document_id=?').run(recordId);
        const insert = db.prepare('INSERT INTO chunks VALUES(?,?,?,?)');
        for (const chunk of chunks(content)) insert.run(recordId, chunk.start, chunk.end, chunk.text);
        bump(value.profileId);
        return publicDoc(existing('document_status', value.profileId, recordId));
      });
    },
    deleteDocument: (profileId, recordId) => remove('documents', profileId, recordId),
    listQA(profileId) { profile(profileId); return db.prepare('SELECT * FROM qa WHERE profile_id=? ORDER BY rowid DESC').all(profileId).map(publicQA); },
    saveQA(value) {
      object(value); profile(value.profileId); const data = qaInput(value), old = value.id ? existing('qa', value.profileId, value.id) : null;
      return transaction(() => { const saved = writeQA(value.profileId, data, old); bump(value.profileId); return saved; });
    },
    saveReviewedQA(value) {
      object(value); const { profileId } = value, data = qaInput(value), key = qaKey(data);
      return transaction(() => {
        const saved = api.listQA(profileId);
        const old = value.id ? existing('qa', profileId, value.id) : null;
        if (old && old.revision !== value.revision) throw Error('这条问答已更新，请从列表重新打开核对');
        const matches = saved.filter(row => row.id !== old?.id && qaKey(row) === key);
        if (matches.length && (!old || qaKey(publicQA(old)) !== key)) {
          if (!old && matches.length === 1 && answerKey(matches[0].answer) === answerKey(data.answer)) {
            if (data.aliases.some(alias => !matches[0].aliases.includes(alias))) throw Error('相同问答已存在。请从列表编辑原题，添加已核对的别名');
            return { ...matches[0], unchanged: true };
          }
          throw Error('同题同条件的问答已存在，请从列表编辑原题并核对答案');
        }
        if (old && JSON.stringify(qaInput(publicQA(old))) === JSON.stringify(data)) return { ...publicQA(old), unchanged: true };
        const result = writeQA(profileId, data, old); bump(profileId); return result;
      });
    },
    previewQAImport(request) { return planImport(request).preview; },
    commitQAImport(request) {
      return transaction(() => {
        const { rows, preview } = planImport(request);
        if (preview.token !== request.token) throw Error('资料或导入内容已变化，请重新预览后确认');
        const choices = request.choices ?? {};
        object(choices);
        const result = { created: 0, updated: 0, skipped: rows.length };
        const used = new Set();
        for (const group of preview.groups) {
          const key = String(group.rows[0].index);
          let index = group.rows[0].index;
          if (Object.hasOwn(choices, key)) {
            index = choices[key]; used.add(key);
            if (!group.conflict || group.existing.length > 1 || !Number.isInteger(index) || !group.variants.some(v => v.index === index)) throw Error('冲突选择无效，请重新预览');
          } else if (group.conflict || group.existing.length) continue;
          const old = group.existing[0], candidate = rows[index];
          if (old && answerKey(old.answer) === answerKey(candidate.answer)) continue;
          // An answer replacement keeps the owner's question, aliases, conditions and enabled state.
          writeQA(request.profileId, old ? { ...old, answer: candidate.answer } : candidate, old ? existing('qa', request.profileId, old.id) : null);
          result[old ? 'updated' : 'created']++; result.skipped--;
        }
        if (Object.keys(choices).some(key => !used.has(key))) throw Error('冲突选择无效，请重新预览');
        if (result.created || result.updated) bump(request.profileId);
        return result;
      });
    },
    deleteQA: (profileId, recordId) => remove('qa', profileId, recordId),
    // Scoped to enabled documents and a single knowledge revision. Never
    // combine resume versions or use a company note to supplement a CV.
    resumeEvidence(profileId) {
      const p=profile(profileId);
      if(cachedProfile!==p.id||cachedRevision!==p.revision){
        clearLexicalCache();cachedProfile=p.id;cachedRevision=p.revision;
      }
      if(cachedEvidence)return cachedEvidence;
      const docs=db.prepare('SELECT id,title,source_name,substr(text,1,200) AS header FROM enabled_documents WHERE profile_id=?').all(profileId)
        .map(d=>({...d,...documentRole(d.title,d.source_name,d.header)}));
      const resumes=docs.filter(d=>d.type==='resume');
      if(resumes.length!==1 || docs.some(d=>d.type==='card'))return cachedEvidence={status:resumes.length>1?'conflict':'manual',projects:[]};
      const doc=publicDoc(existing('enabled_documents',profileId,resumes[0].id));
      return cachedEvidence={doc,...inspectResume(doc.text)};
    },
    companyEvidence(profileId,question) {
      profile(profileId);
      const groups=new Map();
      for(const row of db.prepare("SELECT id,title FROM enabled_documents WHERE profile_id=? AND title LIKE '已%' ORDER BY document_order DESC").all(profileId)){
        const m=companyTitle.exec(row.title);
        if(!m)continue;
        const target=(m[2]||'').trim(),type=companyType(m[1]);
          if(!target||/待核|示例|未核|待定|未知|[?？@]|\d{7}/u.test(target))continue;
        if(!groups.has(target))groups.set(target,new Map());
        const g=groups.get(target);
        // Two enabled versions of the same source need user disambiguation.
        g.set(type,g.has(type)?null:row.id);
      }
      const target=companyTarget(question,groups.keys());
      if(!target||[...groups.get(target).values()].includes(null))return [];
      const docs=[...groups.get(target).values()].map(key=>publicDoc(existing('enabled_documents',profileId,key)));
      // Check all declarations first, including those past the quote window.
      if(docs.some(d=>!employerBodyMatches(target,d.text))||sourceConflict(docs))return [];
      return docs.map(d=>{
        const excerpt=d.text.length<=3200?d.text:d.text.slice(0,3200).replace(/[^。！？!?；;\n\r]+$/u,'');
        return {sourceId:d.id,sourceRevision:d.revision,title:d.title,kind:'document',
          evidenceType:companyType(companyTitle.exec(d.title)[1])==='interview'?'已核访谈说明':'已核目标单位资料',
          location:{sourceName:d.sourceName,start:0,end:excerpt.length,unit:'UTF-16'},text:excerpt};
      });
    },
    search(profileId, question, options = {}) {
      const p = profile(profileId); text(question, '问题', LIMITS.questionChars); object(options);
      const key = value => personalQuestionKey(value, options.spoken === true);
      const selected = conditions(options.conditions), limit = options.limit ?? 5;
      if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw new Error('检索条数须为1至20');
      let previous=options.previousQuestions??[];
      if(!Array.isArray(previous)||previous.length>3||previous.some(q=>typeof q!=='string'||q.length>LIMITS.questionChars))throw new Error('追问上下文最多支持三个有效问题');
      if (cachedProfile !== p.id || cachedRevision !== p.revision) {
        clearLexicalCache();
        cachedProfile = p.id;
        cachedRevision = p.revision;
      }
      const enabled = api.listQA(profileId).filter(row=>row.enabled);
      const documents = db.prepare('SELECT id,title,source_name,substr(text,1,200) AS header FROM enabled_documents WHERE profile_id=? ORDER BY document_order DESC').all(profileId)
        .map(doc=>({id:doc.id,title:doc.title,header:doc.header,...documentRole(doc.title,doc.source_name,doc.header)}));
      const titles = [...new Set(documents.filter(d=>!d.type && !/项目卡|个人摘要|自我介绍口述稿/.test(d.title)&&!exampleTitle.test(d.title)&&!coachingTitle.test(d.title)).map(d=>d.title))]
        .filter(title=>title.length>=2&&!/^(?:个人)?(?:简历|资料|笔记|介绍|综合笔记|项目汇总|项目经历|自我介绍)$/u.test(title));
      const read=doc=>publicDoc(existing('enabled_documents',profileId,doc.id));
      function excerpt(doc,start=0,end=doc.text.length){
        end=Math.min(end,start+1800);
        return {sourceId:doc.id,sourceRevision:doc.revision,title:doc.title,kind:'document',
          location:{sourceName:doc.sourceName,start,end,unit:'UTF-16'},text:doc.text.slice(start,end),scoreKind:'personal_source'};
      }
      const {cards,resumes,sections,projects,names,documentProjects,sectionDocuments}=cachedProjectCatalog??=buildProjectCatalog(documents,enabled,read);
      const projectNames=[...names,...projects.flatMap(p=>p.aliases),...(selected.project?[selected.project]:[])];
      const topicQuestion=newTopicQuestion(question,projectNames);
      if(topicQuestion){
        question=topicQuestion;
        previous=[];
        delete selected.project;
      } else {
        for(let i=previous.length-1;i>=0;i--){
          const newSubject=newTopicQuestion(previous[i],projectNames);
          if(newSubject){previous=[newSubject,...previous.slice(i+1)];break;}
        }
      }
      const normalized=key(question),queryTerms=terms(question);
      const request=correctedQuestion(question).replace(/\s+/g,'');
      // Allow a spoken ordinal plus a distinguishing variant, only when the
      // original layout and the variant both point to exactly one project.
      const byVariant=/第([一二三四五六七八九\d])个[^，。！？?]{0,15}?(多agent|单agent|rag)(?:项目|系统|平台|助手)/iu.exec(request);
      const positioned=byVariant&&!cards.length&&resumes.length===1&&sections.find(s=>s.isResume&&
        s.position===ordinalNumber(byVariant[1])&&projectKey(s.name).includes(projectKey(byVariant[2])));
      const namedProject=!!positioned||projectNames.some(name=>mentionsProject(question,name))||!!questionOrdinals(question).length;
      const followup=!!(previous.length||selected.project)&&contextualFollowup.test(request);
      const intent=classifyQuestion(question,{namedProject,followup});
      const discussion=options.discussionProject;
      const sameProject=discussion&&names.includes(discussion)&&!namedProject&&!topicQuestion&&!selected.project&&
        !intent.businessScenario&&!intent.generalAdvice&&!intent.personalMetric&&!intent.mixedScenario&&
        previous.at(-1)?.startsWith('关于'+discussion+'：')&&
        !/换成|换个|别的|其他项目|另一个|假如|假设|一般来说|不说|不谈|不考虑|上家|新场景/u.test(request)&&
        /^(?:那|这个|这几|你这|你们|刚才|所以|是说|就是|我想问|还有|为什么|它|这里|具体|其中|你是把)/u.test(request)&&
        /分工|分了几|选型|谁负责|当时|你们|功能|开发|工具|节点|分支|融合|耗时|拆成|流程|上线|白名单|凭据|串行|并行|角色混|中断|编排/u.test(request);
      if(sameProject)selected.project=discussion;
      const metricTail=/^(?:那么?|其中|这里面|里面|这批|这个|具体|它|刚才|当时|到底|再说|请问|分母|分子|样本量|线上|线下|离线|生产环境|测试集|统计口径)/u;
      const tailMetric=/(?:多少笔|几笔|几成|分母|分子|样本量|统计口径|这(?:个)?比例|这(?:个)?指标|线上呢|离线呢|线下呢|测试集呢|生产环境呢)/u;
      const metricParent=()=>{
        if(!previous.length||intent.generalAdvice||intent.businessScenario||topicQuestion||namedProject||!metricTail.test(request))return;
        const refinements=[];
        for(const entry of previous.slice().reverse()){
          const q=entry.replace(/^关于[^：\n]{1,300}：/u,'');
          if(metricFields(q.replace(/这(?:个)?比例/gu,'')).length&&classifyQuestion(entry).personalMetric){
            return refinements.reverse().reduce((scope,part)=>metricScope(part,scope),metricScope(q));
          }
          if(!metricTail.test(q)||!tailMetric.test(q))return;
          refinements.push(q);
        }
      };
      const lastMetric=metricParent();
      const metricFollowup=lastMetric&&(tailMetric.test(request)||/^(?:那|那么)?(?:分类|路由|检索|问答|最终回答|端到端|重排)(?:的)?呢[？?。]?$/u.test(request));
      if(metricFollowup){
        intent.personalIntent='project';
        intent.personalMetric=true;
      }
      const advice=isPersonalAdvice(request)||!!intent.generalAdvice;
      if(advice)delete selected.project;
      const plainIntro=isPlainIntroduction(request);
      const intro=!advice&&!skipIntroduction.test(request)&&(plainIntro||backgroundQuestion.test(request));
      const personalTerms=/[你您]|本人|期望|何时|多久|职业规划|何时到岗|离职原因|上(?:一)?[家份]|前雇主|前东家|原单位|(?:以前|之前)(?:的?公司|工作)|^(?:能否|能不能|是否愿意|是否接受).{0,6}出差/u.test(request);
      const employmentQuestion=!advice&&!intro&&personalTerms&&!isProjectFollowup(request);
      const topics=employmentQuestion?experienceTopics.filter(topic=>topic.ask.test(request)):[];
      const isExperience=topics.length>0 || (employmentQuestion && /离职|跳槽|薪酬|薪资|薪水|到岗|工作年限|学历/u.test(request));
      let resumeItem;
      function resolveOrdinal(mentions){
        const orders=[...new Set(mentions.map(m=>m.number))],matching=cards.filter(c=>orders.includes(c.order));
        if(orders.length===1 && matching.length===1)return {resolvedProject:matching[0].name,projectExplicit:true};
        // Only an explicit ordinal in a single original resume is evidence. Never infer
        // resume order from insertion order or turn this excerpt into a confirmed card.
        if(!cards.length && orders.length===1 && resumes.length===1){
          const doc=read(resumes[0]),headings=ordinalMentions(doc.text).filter(m=>/^(?:\s*[：:、.．)）]|\s*(?:叫|是|为)|\s*\r?\n)/.test(doc.text.slice(m.end)));
          if(!headings.length){
            const positioned=sections.filter(s=>s.isResume&&s.position===orders[0]);
            if(positioned.length===1){
              const s=positioned[0];
              resumeItem={...excerpt(s.doc,s.start,s.end),evidenceType:'简历项目原文'};
              return {resolvedProject:s.project,projectExplicit:true};
            }
          }
          const found=headings.filter(m=>m.number===orders[0]);
          if(found.length===1){
            const start=found[0],next=headings[headings.indexOf(start)+1];
            resumeItem={...excerpt(doc,start.index,next?.index),evidenceType:'简历项目原文'};
            return {resolvedProject:'简历第'+orders[0]+'个项目',projectExplicit:true};
          }
        }
        return {needsProjectClarification:true,projectChoices:[...new Set((matching.length?matching.map(c=>c.name):names))],projectExplicit:false};
      }
      const descriptorProjects=label=>{
        const descriptor=projectKey(label);
        if(!/^(?:多agent|rag|智能体|agent)$/iu.test(descriptor))return [];
        const titled=projects.filter(p=>[p.name,...p.aliases].some(part=>mentionsProject(part,descriptor))).map(p=>p.name);
        if(titled.length)return titled;
        return projects.filter(p=>[p.name,...p.aliases,...p.description.split(/[。；;\n]/u)]
          .some(part=>!/(?:没有|未|不)(?:使用|采用|接入|涉及|做|用)|建议|计划|备选/u.test(part)&&mentionsProject(part,descriptor))).map(p=>p.name);
      };
      const scope=intro||isExperience||advice?{}:positioned&&!options.confirmedProject&&!questionOrdinals(question).length?
        {resolvedProject:positioned.project,projectExplicit:true}:projectScope(normalize(question),previous.map(normalize),selected.project,names,titles,options.confirmedProject,projects,resolveOrdinal,descriptorProjects,intent);
      const isPersonalProject=scope.needsProjectClarification || names.includes(scope.resolvedProject) || resumeItem || isProjectFollowup(request)||intent.personalIntent==='project';
      const personalIntent=intro?'introduction':isExperience?'experience':!advice&&isPersonalProject?'project':undefined;
      const base={knowledgeRevision:p.revision,needsProjectClarification:false,...scope,...intent,...(advice?{generalAdvice:true}:{}),...(topicQuestion?{topicChanged:true,topicQuestion}:{}),...(personalIntent?{personalIntent}:{}),...(plainIntro?{plainIntroduction:true}:{})};
      const project=scope.resolvedProject;
      const includeProjectContext=!!project&&(scope.projectExplicit||requestedProject(question)!==undefined||isProjectFollowup(request)||contextualFollowup.test(question)||intent.personalIntent==='project');
      // An unscoped saved answer or ordinary note can still describe a private
      // project. Apply the same content check to exact and lexical matches.
      const privateFacts=value=>/本人|我(?:们)?(?:只|仅|主要|曾|自己|独立|一起|都)?(?:当时|在|原来|之前|过去|曾经|负责|主导|承担|参与|做过|开发|实现|使用|采用|部署|维护|上线|带领|做了|用了|把|将|选了|的项目)|由我|个人职责|项目经历|项目职责|我司|上家公司|简历|亲自|复盘笔记|实测结果/u.test(value)||
        projectNames.some(name=>name.length>=2&&mentionsProject(value,name));
      // In offline practice an explicit personal check-in can use the owner's exact saved reply.
      // Keep all normal topic, revision and condition filters for every other question.
      const checkIn=options.practice===true&&!advice&&!project&&!scope.needsProjectClarification&&
        /^(?:请问|那|你|您|最近|这周|目前|现在|平时|这段时间|在|都){1,10}(?:学习|学了|学哪|学些|在学|有什么职业规划|离职原因|在职吗|期望薪资|什么时候到岗)[^，,。；;？?]{0,16}[？?]?$/u.test(question.trim());
      const generalQuestion=advice||(!personalIntent&&!project);
      const personalCheck=options.practice===true&&!advice&&!project&&!scope.needsProjectClarification&&
        /^(?:请问|那|你|您|的|现在|最近|目前|之前|上一份工作|最早|已经|这次|平时|都|是|有|在|能|可以|什么时候|为什么|考虑|接下来|还|哪些|什么|哪座|哪个|学了|学|换工作|新东西|城市|工作和生活|入职|到岗|离职|在职|期望|薪资|薪酬|月薪|要求|原因|时间|职业规划|还是|多少|多久|吗|呢|呀|啊|了){1,22}[？?]?$/u.test(question.trim())&&
        /在职|离职|换工作|入职|到岗|薪资|薪酬|月薪|城市|最近.{0,7}学|职业规划/.test(question);
      const measuredCheck=options.practice===true&&!advice&&!project&&!scope.needsProjectClarification&&
        /^(?:请问)?你本人(?:的)?(?:工时|人力|成本|个人效率)(?:实际)?(?:节省|提高|降低|减少)了?多少[？?]?$/u.test(question.trim());
      const safeQA=row=>!generalQuestion||((checkIn||personalCheck||measuredCheck)&&!Object.keys(row.conditions).length&&
        [row.question,...(row.aliasesConfirmed?row.aliases:[])].some(q=>key(q)===normalized))||(!row.conditions.project&&!privateFacts(row.question+'\n'+row.answer));
      const qa = enabled.filter(row=>(!project||row.conditions.project===project||(!row.conditions.project&&!includeProjectContext)) &&
        Object.entries(row.conditions).every(([k,v])=>k==='project'||v===selected[k]));
      const applicable=conditions({...selected,...(project?{project}:{})});
      const exactRows = enabled.filter(row => normalized && !(scope.needsProjectClarification&&row.conditions.project) && [row.question,...row.aliases].some(q=>key(q)===normalized) && safeQA(row) &&
        (JSON.stringify(row.conditions)===JSON.stringify(applicable) || (!row.conditions.project&&!selected.project&&JSON.stringify(row.conditions)===JSON.stringify(selected))));
      const direct=project && exactRows.some(row=>row.conditions.project===project)?exactRows.filter(row=>row.conditions.project===project):exactRows;
      const itemQA = row => ({ sourceId: row.id, sourceRevision: row.revision, kind: 'qa', title: row.question, location: { field: 'answer' }, text: row.answer, question: row.question, conditions: row.conditions });
      const personalResult=(items,reason)=>({...base,decision:items.length?'retrieve':'none',items:items.slice(0,limit),reasons:[reason]});
      const scripts=intro?documents.filter(d=>d.type==='script'):[];
      if(plainIntro && scripts.length===1 && !Object.keys(selected).length){
        const doc=read(scripts[0]);
        if(doc.text.length<=1800)return {...base,decision:'direct',answer:doc.text,items:[excerpt(doc)],reasons:['本人确认的自我介绍口述稿']};
        return personalResult([excerpt(doc)],'从已确认口述稿组织自我介绍');
      }
      const exactAnswer = direct[0];
      if (exactAnswer && direct.every(row => row.answer === exactAnswer.answer)) {
        const reason = direct.length > 1 ? '多条问答的完整题目或确认别名及适用条件匹配，且答案逐字一致' :
          options.spoken === true ? '忽略语音开场词和排版后，题目或确认别名唯一匹配，且适用条件一致' : '题目或已确认别名与适用条件一致，普通问句可省略句尾问号';
        return { ...base, needsProjectClarification:false, decision: 'direct', answer: exactAnswer.answer, items: [{ ...itemQA(exactAnswer), scoreKind: options.spoken === true ? 'spoken_question_and_conditions' : 'exact_question_and_conditions', score: 1 }], reasons: [reason] };
      }
      if(scope.needsProjectClarification)return personalResult([],'项目名称或序号缺少对应的本人证据');
      if(direct.length>1){
        return {...personalResult(direct.map(itemQA),'同题同条件有不同答案，请先核对个人问答及已确认别名'),exactConflict:true};
      }
      if(intent.businessScenario)return personalResult([],'新业务情境只使用本题条件');
      if(intro){
        const summaries=documents.filter(d=>d.type==='summary');
        const introQA=qa.filter(row=>!row.conditions.project && [row.question,...row.aliases].some(q=>isPlainIntroduction(q.replace(/\s+/g,''))));
        const items=introQA.length===1?[itemQA(introQA[0])]:[];
        if(summaries.length===1)items.push(excerpt(read(summaries[0])));
        else if(!summaries.length){
          const legacy=documents.filter(d=>d.type==='legacyIntro');
          if(legacy.length===1)items.push(excerpt(read(legacy[0])));
          if(resumes.length===1)items.push(excerpt(read(resumes[0])));
        }
        const representative=cards.filter(c=>c.order===1);
        if(representative.length===1)items.push({...excerpt(read(representative[0])),evidenceType:'本人确认项目卡'});
        else if(!cards.length&&resumes.length===1&&!summaries.length){
          const first=sections.find(s=>s.isResume&&(s.position===1||s.doc.text.slice(s.start).match(/^\s*项目[一1][：:]/u)));
          if(first)items.push({...excerpt(first.doc,first.start,first.end),evidenceType:'简历项目原文'});
        }
        if(!items.length && scripts.length===1)items.push(excerpt(read(scripts[0])));
        return personalResult(items,items.length?'引用当前人物已有的自我介绍资料':'缺少唯一可用的本人材料，请核对简历或保存已确认个人摘要');
      }
      if(isExperience){
        // Return the actual statement for this topic, not nearby achievements or
        // an unrelated number. A compound question may have only partial evidence.
        const summaries=documents.filter(d=>d.type==='summary');
        const sources=[...(summaries.length===1?summaries:[]),...(resumes.length===1?resumes:[])].map(read);
        const items=[];
        for(const topic of topics){
          for(const doc of sources){
            const sentences=doc.text.matchAll(/[^\r\n。！？；;]+/gu);
            let line;
            for(const sentence of sentences){
              const claim=sentence[0].trim().replace(/^[#*\-\s]+/u,'').replace(/^(?:本人|我)(?:的)?/u,'');
              const match=topic.fact.exec(claim);
              if(!match || match.index!==0 || /待(?:填|定|确认|核实|补)|未(?:填|定|记录|提供|核实)|[?？]|怎么|如何|例如|示例|[：:]\s*$/u.test(claim))continue;
              if(doc.text[sentence.index+sentence[0].length]==='？')continue;
              line=sentence;
              break;
            }
            if(!line)continue;
            if(!items.some(i=>i.sourceId===doc.id&&i.location.start===line.index))items.push(excerpt(doc,line.index,line.index+line[0].length));
            break;
          }
        }
        return personalResult(items,items.length?'仅引用本人材料中对应的原文，未记录的条件须本人补充':'本人材料缺少所问的求职或履历事实');
      }
      const projectCards=cards.filter(c=>c.name===project);
      if(projectCards.length>1)return personalResult([],'存在同名项目卡，请核对当前人物的项目资料');
      const projectSections=sections.filter(s=>s.project===project);
      if(intent.personalMetric&&!intent.mixedScenario){
        const sources=projectCards.map(d=>({...excerpt(read(d)),evidenceType:'本人确认项目卡'}));
        if(resumeItem&&!projectSections.some(s=>s.doc.id===resumeItem.sourceId&&s.start===resumeItem.location.start))sources.push(resumeItem);
        for(const s of projectSections.filter(s=>s.isResume))sources.push({...excerpt(s.doc,s.start,s.end),evidenceType:'简历项目原文'});
        const summaries=documents.filter(d=>d.type==='summary');
        if(summaries.length===1)sources.push(excerpt(read(summaries[0])));
        if(resumes.length===1&&!sectionDocuments.has(resumes[0].id)&&!resumeItem)sources.push(excerpt(read(resumes[0])));
        for(const row of enabled){
          if(Object.entries(row.conditions).every(([k,v])=>v===applicable[k]))sources.push(itemQA(row));
        }
        const context=metricScope(project?question.replace(project,''):question,lastMetric);
        base.metricContext=context;
        const items=[];
        for(const item of sources){
          if(names.length>1&&!item.evidenceType&&!item.conditions?.project&&!mentionsProject(item.title+'\n'+item.text,project))continue;
          const record=metricEvidence(item,context);
          if(record?.metricConflict)return {...personalResult([],'同一口径存在多条不同记录'),metricConflict:true};
          if(record)items.push(record);
        }
        if(items.length>limit)return {...personalResult([],'对应记录过多，需先确认版本'),metricConflict:true};
        return personalResult(items,items.length?'引用本人所问指标的记录，未测和未记录均不代表零':'没有本人对应的指标记录，只能说明统计口径和核验方式');
      }
      if(resumeItem)return {...personalResult([resumeItem],'按简历明示的项目序号引用原文'),ordinalExcerpt:true};
      if(personalIntent==='project'&&!project)return personalResult([],'当前人物没有可确定的项目资料');
      const projectDocs=documents.filter(d=>project && documentProjects.get(d.title)===project);
      // ponytail: bounded local lexical scan (5 million characters/profile); add indexed retrieval only after measured need.
      // Without a personal request or project scope, search the owner's study
      // notes and general QAs, not biographical documents or scoped project facts.
      const generalWords=generalQuestion?subjectWords(question):null;
      const candidates = qa.filter(row=>!generalQuestion||!row.conditions.project).map(row => ({ ...itemQA(row), searchable: `${row.question}\n${row.aliases.join('\n')}\n${row.answer}` }));
      const privateDocs=new Set(documents.filter(d=>d.type==='company'||generalQuestion&&(d.type||documentProjects.has(d.title)||names.includes(d.title))).map(d=>d.id));
      for(const s of projectSections){
        const item=excerpt(s.doc,s.start,s.end);
        candidates.push({...item,evidenceType:s.isResume?'简历项目原文':'项目文档',searchable:s.name+' '+item.text});
      }
      const projectDocIds=[...projectCards,...projectDocs].map(d=>d.id);
      // Every document token from terms() is a literal substring of the
      // lowercased title + newline + chunk. Skip only provable zero scores.
      // Project context can retain a zero score, and long queries use the full scan.
      const checkTerms=!includeProjectContext && queryTerms.size<=32 ? [...queryTerms] : null;
      for (const row of db.prepare('SELECT d.id,d.revision,d.title,d.source_name,c.start,c.end,c.text FROM enabled_documents d JOIN chunks c ON c.document_id=d.id WHERE d.profile_id=? AND (? IS NULL OR d.title=? OR d.id IN (SELECT value FROM json_each(?)))').all(profileId,project??null,project??null,JSON.stringify(projectDocIds))) {
        if(privateDocs?.has(row.id)||sectionDocuments.has(row.id))continue;
        const searchable=row.title+'\n'+row.text;
        if(checkTerms){
          const folded=searchable.toLowerCase();
          if(!checkTerms.some(term=>folded.includes(term)))continue;
        }
        candidates.push({ sourceId: row.id, sourceRevision: row.revision, kind: 'document', title: row.title, ...(project?{evidenceType:projectCards.some(c=>c.id===row.id)?'本人确认项目卡':'项目文档'}:{}), location: { sourceName: row.source_name, start: row.start, end: row.end, unit: 'UTF-16' }, text: row.text, searchable });
      }
      const personalSource=item=>personalIntent==='project'&&['简历项目原文','本人确认项目卡'].includes(item.evidenceType)?1:0;
      const items = candidates.map(item => {
        const wholeWords=generalQuestion && item.kind==='qa';
        const requested=wholeWords?generalWords:queryTerms;
        const tokens = cachedTerms(item,wholeWords);
        let overlap = 0;
        for (const term of requested) if (tokens.has(term)) overlap++;
        const score = requested.size ? overlap / requested.size : 0;
        const { searchable, ...result } = item;
        return { ...result, scoreKind: score ? 'lexical_overlap_not_confidence' : 'project_context_only', score };
      }).filter(item => (item.score > 0 || includeProjectContext)&&(!generalQuestion||!privateFacts(item.title+'\n'+item.text)))
        .sort((a,b)=>personalSource(b)-personalSource(a)||b.score-a.score).slice(0,limit);
      return { ...base, decision: items.length ? 'retrieve' : 'none', items, reasons: ['未找到题目与适用条件唯一一致的问答；相似度仅用于候选检索'] };
    },
    saveHistory(value, askedAt = Date.now()) {
      object(value); profile(value.profileId); capacity('history', value.profileId, true);
      const data = { question: text(value.question, '历史问题', LIMITS.questionChars), answer: text(value.answer, '历史答案', LIMITS.answerChars, true) };
      if (value.answerRoute !== undefined) data.answerRoute = text(value.answerRoute,'回答来源',40);
      if (value.conditions !== undefined) data.conditions = conditions(value.conditions);
      for (const key of ['sessionId', 'questionId', 'requestId', 'source']) if (value[key] !== undefined) data[key] = text(value[key], key, 100);
      if (value.submission !== undefined) data.submission = submissionInput(value.submission);
      if (value.awaitedProjectChoice === true) data.awaitedProjectChoice = true;
      if (value.firstSentenceMs !== undefined) {
        if (data.awaitedProjectChoice || !['voice-auto', 'transcript-click'].includes(data.submission?.kind)) throw new Error('此题没有语音计时');
        data.firstSentenceMs = validateFirstSentenceMs(value.firstSentenceMs);
      }
      for (const key of ['revision', 'knowledgeRevision']) if (value[key] !== undefined) { if (!Number.isSafeInteger(value[key]) || value[key] < 0) throw new Error('版本号不正确'); data[key] = value[key]; }
      if (value.citations !== undefined) {
        if (!Array.isArray(value.citations) || value.citations.length > 20) throw new Error('引用最多20条');
        data.citations = value.citations.map(citation => {
          object(citation); const result = { sourceId: id(citation.sourceId), sourceRevision: citation.sourceRevision };
          if (!Number.isSafeInteger(result.sourceRevision) || result.sourceRevision < 1) throw new Error('引用版本不正确');
          if (result.sourceId.startsWith('common:')) return commonCitation(result.sourceId, result.sourceRevision);
          const source = db.prepare('SELECT revision FROM documents WHERE id=? AND profile_id=? UNION ALL SELECT revision FROM qa WHERE id=? AND profile_id=?').get(result.sourceId, value.profileId, result.sourceId, value.profileId);
          if (!source || result.sourceRevision > source.revision) throw new Error('引用不属于当前人物或版本不存在');
          if (citation.text !== undefined) result.text = text(citation.text, '引用片段', 10000);
          if (citation.title !== undefined) result.title = text(citation.title, '引用标题', LIMITS.questionChars);
          if (citation.location !== undefined) {
            object(citation.location); const location = citation.location;
            if (location.field === 'answer') result.location = { field: 'answer' };
            else {
              if (!Number.isSafeInteger(location.start) || !Number.isSafeInteger(location.end) || location.start < 0 || location.end < location.start || location.end > LIMITS.documentChars || location.unit !== 'UTF-16') throw new Error('引用位置不正确');
              result.location = { start: location.start, end: location.end, unit: 'UTF-16', sourceName: text(location.sourceName, '引用来源', 1024, true) };
            }
          }
          return result;
        });
      }
      const recordId = randomUUID(), createdAt = new Date(askedAt).toISOString();
      db.prepare('INSERT INTO history VALUES(?,?,?,?)').run(recordId, value.profileId, createdAt, JSON.stringify(data));
      return { id: recordId, profileId: value.profileId, createdAt, ...data };
    },
    recordFirstSentence(profileId, requestId, ms) {
      // A direct answer can be saved before the renderer receives its first sentence.
      const updated = db.prepare(`UPDATE history SET data=json_set(data,'$.firstSentenceMs',CAST(? AS INTEGER))
        WHERE profile_id=? AND json_extract(data,'$.requestId')=?
        AND json_extract(data,'$.submission.kind') IN ('voice-auto','transcript-click')
        AND json_extract(data,'$.awaitedProjectChoice') IS NOT 1
        AND json_type(data,'$.firstSentenceMs') IS NULL`).run(validateFirstSentenceMs(ms), id(profileId), id(requestId));
      return updated.changes === 1;
    },
    listHistory(profileId) { profile(profileId); return db.prepare('SELECT * FROM history WHERE profile_id=? ORDER BY created_at DESC, rowid DESC').all(profileId).map(row => ({ id: row.id, profileId: row.profile_id, createdAt: row.created_at, ...JSON.parse(row.data) })); },
    deleteHistory: (profileId, recordId) => remove('history', profileId, recordId),
    close() { try { reviews.interrupt(); } finally { clearLexicalCache(); db.close(); } }
  };
  return api;
}
module.exports = { openStore, parseQAImport, submissionInput, validateFirstSentenceMs, LIMITS, metricScope, matchesMetricScope };
