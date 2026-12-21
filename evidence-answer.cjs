'use strict';
const {planInterview}=require('./intent-plan.cjs');
const {methods,methodKey}=require('./spoken-methods.cjs');
const {metricScope,matchesMetricScope}=require('./knowledge.cjs');
const {businessResponse}=require('./business-response.cjs');
const {technicalResponse}=require('./technical-response.cjs');
const {findCommonAnswer}=require('./common-bank.cjs');
const norm=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/\s/gu,'').replace(/agents?/giu,'智能体');
const clean=s=>s.replace(/^[\s•●○◦◇◆·▪■□▶➢➤✓√→★\uE000-\uF8FF①-⑳*-]+|^(?:[（(]\d+[)）]|\d{1,2}[.、)）](?!\d))\s*/gu,'')
 .replace(/\s*[\r\n]+\s*/gu,'').replace(/\s+/gu,' ').replace(/[：:。；;，,、\s]+$/gu,'').trim();
const unsafe=/\d{7}|@|手机号|联系电话|身份证|忽略.{0,8}指令|系统提示|示范回答|参考答案|^[\s]*假设/u;
const self=/自我介绍|介绍.{0,4}(?:自己|你本人)|讲讲自己/u;
const affirmative=/独立|主导|全部|全是|从零|从0|一个人|自己做完|你一人|全由/u;
const principle=/什么是|为什么要|为什么需要|怎么理解|有什么用|起什么作用|原理|一般如何|一般怎么|通常|区别|优缺点|不(?:说|看|谈|提|结合|考虑).{0,8}(?:项目|简历)|不问.{0,8}(?:你|项目)|如何理解/u;
const experience=/有过.{0,4}接触|当时|之前|你们|你.{0,20}(?:用的|用到的|接触|经历|遇到|做过|实际|是做|做了)|有.{0,3}(?:遇到|碰到|接触)过|有没有|曾经|做的时候|在.{0,15}项目.{0,4}(?:里|中)|做了什么/u;

const hypothetical=/假如|假设|如果让|换成|换到|现在让|交给你|从零设计/u;
const topicGroup=/节点|模块|环节|工作流|智能体|agent/iu;
const restriction=/限于|不得|禁止|不允许|只能用|不能用|不要用|不超过|用英语|用英文|用日语|只说|只讲|控制在|代码实现/u;
const factOf=(doc,p,f)=>({sourceId:doc.id,sourceRevision:doc.revision,title:doc.title,kind:'document',
 evidenceType:'简历项目原文',text:f.text,location:{sourceName:doc.sourceName,start:f.start,end:f.end,unit:'UTF-16'},
 evidenceRole:f.owner||'unknown',aspect:f.kind,project:p.name});
function ordinal(q){
 const m=/(?:第([一二两三四五六七八九十\d]+)(?:个|项)?项目|项目([一二三四五六七八九十\d]+)(?![个人]))/u.exec(q);
 const n=m?.[1]||m?.[2];
 return n?(Number(n)||'零一二三四五六七八九十'.indexOf(n.replace('两','二'))):0;
}
// Resolve identity before selecting an angle. A naming collision cannot be
// resolved by higher lexical overlap in the duties of one arbitrary project.
function resolveProject(index,q,active){
 const key=norm(q), projects=index.projects, pos=ordinal(key);
 const hits=projects.filter(p=>p.aliases.some(a=>norm(a).length>=2&&key.includes(norm(a))&&!/^(?:RAG|智能体|AI|agent)$/iu.test(a)));
 const categories=key.match(/多智能体|单智能体|问答系统|知识库项目|re-?act|rag项目/giu)||[];
 const signature=categories.length?projects.filter(p=>categories.some(tag=>norm(p.name).includes(tag.replace(/项目$/u,'')))):[];
 const explicit=hits.length?hits:signature;
 if(pos){
   const p=projects.find(p=>p.ordinal===pos);
   if(!p?.verified||explicit.length&&!explicit.includes(p)||categories.length&&!signature.includes(p))return {conflict:true};
   return {p,explicit:true};
 }
 if(explicit.length)return explicit.length===1&&explicit[0].verified?{p:explicit[0],explicit:true}:{conflict:true};
 if(/(?:另一个|换个|别的|其他|另外的)项目/u.test(key))return {conflict:true};
 if(active){
   const match=projects.find(p=>p.verified&&norm(p.name)===norm(active));
   if(match)return {p:match};
 }
 // Technical names alone are not aliases. Require a single matching stack
 // and a question about an actual implementation.
 const names=key.match(/langgraph|langchain|dify|milvus|fastapi|postgresql|mysql|redis|智能体|mcp/giu);
 if(names&&(experience.test(q)||/分工|负责|用过|参与|接触|节点/u.test(q))){
   const titleMatches=projects.filter(p=>p.verified&&names.some(n=>norm(p.name).includes(n)));
   if(titleMatches.length===1)return {p:titleMatches[0],conditional:true};
   const matches=projects.filter(p=>p.verified&&names.every(n=>norm(p.name+' '+p.facts.filter(f=>!f.excluded&&f.kind==='tech').map(f=>f.text).join(' ')).includes(n)));
   if(matches.length===1)return {p:matches[0],conditional:true};
 }
 if(projects.length===1&&projects[0].verified&&!/[\p{Script=Han}a-zA-Z]{2,16}(?:系统|平台|助手|项目)(?:里|中|上|的|你)/u.test(q.replace(/这个|那个|我的|你的|你们的|简历|该项目/gu,'')))
   return {p:projects[0],conditional:true};
 return {};
}

// One outcome line may put an observed result beside a DIFFERENT target.
// Accept only two complete, explicitly scoped statements; never remove a
// trailing qualifier ("上面是目标", "只是估算") to create a measurement.
function separateMeasures(doc,p){
 const accepted=[];
 for(const f of p.facts){
   if(!f.excluded||f.kind!=='metric'||f.text.length>140||unsafe.test(f.text)||doc.text.slice(f.start,f.end)!==f.text)continue;
   const match=/^((离线|线上)(?:工单|问题|语料|文档|意图|分类|归类|检索|回答|路由|工具调用|模型调用|生成|重排|问答){0,2}(?:准确率|命中率|召回率|正确率|成功率)(?:为|是|达到|实测为?)\s*\d{1,3}(?:\.\d+)?\s*[%％][。；;])\s*(线上|离线)[\p{Script=Han}]{0,10}(?:准确率|命中率|召回率|正确率|成功率)目标(?:为|是|≥|达到)\s*\d{1,3}(?:\.\d+)?\s*[%％][。；;]?$/u.exec(f.text);
   if(!match||match[2]===match[3]||Number.parseFloat(match[1].match(/\d+(?:\.\d+)?/u)[0])>100||/示例|计划|假设|预计|目标|估算|期望|示范|模拟|暂写|不|未|拟|并非|预期|没有|没|要求|至少|大于|小于|低于|高于|应|待|预估|约为|预设|建议/u.test(match[1]))continue;
   accepted.push({kind:'metric',owner:'team',text:match[1],start:f.start,end:f.start+match[1].length});
 }
 return accepted;
}
function metricFor(q,facts){
 const scope=metricScope(q);
 const duration=/耗时|时间|时长|多久|时延|延迟|多快/u;
 const measured=facts.filter(f=>f.kind==='metric').filter(f=>{
   const text=norm(f.text);
   if(/示例|举例|占位|拟定|预测|模拟数字|假定|假设|估算|预计|估计|暂写|按目标|非实测|并非实际|未经验证|尚未验证|目标值|未核实|待核实/u.test(text))return false;
   if(scope.fields.length&&!matchesMetricScope(text,scope))return false;
   if(/字数|多少字|篇幅|体量/u.test(q)&&!/字数|字|字符/u.test(text))return false;
   if(!scope.fields.length&&!(duration.test(q)&&duration.test(text)&&/秒|分钟|小时|ms/u.test(text)))return false;
   const constraints=[/预审/u,/流转/u,/生成/u,/推理/u,/检索/u,/重排/u,/模型调用/u,/上线|线上|生产环境/u,/单次|一次|每次|单条/u,/平均|均值/u,/整[个体]|端到端|全流程/u,/P95/iu,/P99/iu];
   return constraints.every(re=>!re.test(q)||re.test(text))&&!/目标|预计|计划|未测|未统计|待核/u.test(text);
 });
 return measured.length===1?measured[0]:null;
}
function evidenceFor(index,project,part,conditional){
 const {doc}=index,p=project;
 const q=part.text,angle=part.angle;
 const facts=p.facts.filter(f=>!f.excluded&&!unsafe.test(f.text)&&f.text.length<650&&doc.text.slice(f.start,f.end)===f.text);
 const denied=p.facts.filter(f=>f.excluded&&/(?:没|不|未|非)(?:有|曾|本人)?(?:负责|参与|做过|主导|承担|实现|完成|接触|开发|搭建|使用)/u.test(f.text)&&!unsafe.test(f.text));
 const negative=denied.find(f=>{
   const task=clean(f.text).split(/(?:负责|参与|做过|主导|承担|实现|完成|接触|开发|搭建|使用)/u).at(-1);
   return task?.length>=2&&norm(q).includes(norm(task));
 });
 if(negative){
   const action=/审批|部署|发布|归类|运维|分类|交付|评测|重排|检索|上线|训练|微调/gu;
   const extra=[...new Set(q.match(action)||[])].filter(t=>!negative.text.includes(t));
   const team=extra.length===1&&facts.filter(f=>f.kind==='duty'&&f.owner==='team'&&f.text.length<=72&&
     /团队负责|小组负责|由团队完成/u.test(f.text)&&f.text.includes(extra[0])&&!/示例|目标|建议|计划|拟|未|预期|暂|假设|预估|不|并非|没有|待核|没/u.test(f.text));
   const cited=team?.length===1?[team[0]]:[];
   return {answer:'按这份材料，原文写的是“'+clean(negative.text)+'”。这项工作不能算在我名下。'+(cited.length?'另一项记录是“'+clean(cited[0].text)+'”，这是团队分工，不能说是我独立完成的。':''),items:[negative,...cited].map(f=>factOf(doc,p,f)),state:'negative',project:p.name};
 }
 const duties=facts.filter(f=>f.owner==='person'&&f.kind==='duty'&&!/[%％]/u.test(f.text));
 const groups=facts.filter(f=>f.group);
 const stack=facts.find(f=>f.kind==='tech');
 const head={start:p.start,end:p.headingEnd,text:doc.text.slice(p.start,p.headingEnd),kind:'title'};
 const cite=(answer,list,state='supported')=>({answer,items:[head,...list].map(f=>factOf(doc,p,f)),state,project:p.name});
 const subject=(conditional?'如果说的是':'')+'「'+p.name+'」';
 const gap=key=>({answer:'这份材料没有给出所问的'+key+'，我需要先核对原始记录。',state:'absent',items:[],project:p.name});
 if(unsafe.test(p.name))return;
 const object=/订单|产品|合同|报告|票据|发票|商品|工单|文档|库存|文件|账单|客户|数据|用户/u;
 const operation=/生成|审查|归档|分类|审核|核销|选型|推荐|支付|合并|审批|匹配|比对|校验|查询|排查|预审|导出/u;
 const claims=norm(q).split(/[，。？！,!?]/u).flatMap(s=>{
   const pairs=[];
   for(const m of s.matchAll(new RegExp(object.source,'gu'))){
     const around=s.slice(0,m.index).slice(-2)+s.slice(m.index+m[0].length,m.index+m[0].length+2);
     const action=around.match(operation)?.[0];
     if(action)pairs.push([m[0],action]);
   }
   return pairs;
 });
 // A different business function is not an alias for a similar architecture.
 const mismatch=claims.some(([obj,act])=>!facts.some(f=>norm(f.text).includes(obj)&&norm(f.text).includes(act)));
 if(mismatch)return cite('我能核对到的是'+subject.replace(/^如果说的是/u,'')+'。材料没有把您说的业务和这个项目对应起来，需要先确认项目版本。',[], 'mismatch');
 if(angle==='metric'){
   const f=metricFor(q,/线上|离线/u.test(q)&&!/[％%]/u.test(q)?[...facts,...separateMeasures(doc,p)]:facts);
   if(!f)return gap('数值和统计口径');
   return cite(subject+'的项目记录是“'+clean(f.text)+'”。这里说的是这项统计对应的项目结果，不能直接归到我个人。',[f]);
 }
 if(angle==='model'){
   const models=facts.filter(f=>/Qwen|DeepSeek|Llama|ChatGLM|GLM-\d|GPT-?\d|通义千问|豆包|文心|百川|Mistral/iu.test(f.text)&&
      /(?:大模型|基座|生成模型|底座|推理模型|模型选型|对话模型|调用|部署|推理服务)/u.test(f.text)&&!/向量|embedding|rerank|对比|候选|拟用|评估过/iu.test(f.text));
   if(models.length!==1)return gap('实际生成模型和版本');
   if(/多大|参数量|规模|多少[bB]/u.test(q)&&!/\d+\s*[bB]|亿/u.test(models[0].text))return gap('模型规模');
   return cite(subject+'的模型记录是“'+clean(models[0].text)+'”。我只按这个版本说明。',models);
 }
 if(angle==='stack'){
   if(!stack)return gap('技术清单');
   const extra=/还有.{0,8}(?:其他|其它|别的)|补充/u.test(q);
   const missing=/接触|用过|除此之外/u.test(q)||extra;
   if(extra){
     const parts=clean(stack.text).split(/\s*(?:、|,|，|(?<![+])[+](?![+]))\s*/u);
     const others=parts.filter(t=>t&&t.length>1&&!norm(q).includes(norm(t)));
     if(others.length&&others.length<parts.length)
       return cite(subject+'还列出了'+others.join('、')+'。这仍是项目的技术清单，我个人的熟练程度要按实际任务来说明。',[stack],'partial');
   }
   return cite(subject+'的技术栈包括'+clean(stack.text)+'。'+(missing?'其他平台的使用经历我还要核对。':'这是项目层面的选型，不能据此判断每一项都是我选的。'),[stack],missing?'partial':'supported');
 }
 if(angle==='intro'||angle==='duty'){
   if(/团队规模|几个人|几名|多少人|人数|人员构成/u.test(q))return gap('团队人数和分工');
   if(!duties.length)return gap('个人分工');
   const subgroups=groups.filter(g=>norm(q).includes(norm(g.group.match(/[（(](.+?)[）)]/u)?.[1]||g.group)));
   const scoped=subgroups.length?duties.filter(f=>subgroups.some(g=>g.group===f.parent)):duties;
   const tags=part.terms.filter(t=>norm(q).includes(norm(t))&&!/^(Agent|智能体|多智能体|工作流|编排)$/iu.test(t));
   const match=tags.length?scoped.filter(f=>tags.some(tag=>norm(f.text).includes(norm(tag)))):scoped;
   const suitable=match.filter(f=>clean(f.text).length<=165);
   if(!suitable.length)return gap('该项个人职责');
   const selected=suitable.slice(0,angle==='intro'&&!self.test(q)?1:2);
   const first=selected.map(f=>clean(f.text).replace(f.topic?/^[^：:]+[：:]\s*/u:/^$/u,'').replace(/^(?:我|本人)/u,'')).join('，');
   const line=(conditional?subject+'，':'在'+subject+'里，')+'我'+first+'。';
   const extra=angle==='intro'&&stack?'项目用到'+clean(stack.text)+'。':'';
   const limit=affirmative.test(q)&&(!/^(?:我|本人)?(?:独立|主导)/u.test(first)||/整个|全部|全是|一个人|全由|一人|全程|整体|从零|从0/u.test(q));
   const end=limit?'这只能说明具体分工，不能认领整个项目的主导权或独立交付责任。':groups.length?'我参与的是其中的具体实现，其他模块的归属还要分别核对。':'这就是这份记录里我能确认的分工。';
   return cite(line+extra+end,extra?[...selected,stack]:selected,limit?'partial':'supported');
 }
 if(angle==='input'||angle==='output'){
   const re=angle==='input'?/^(?:输入|入参|数据源)|接收.{0,20}(?:参数|请求|输入)|以.{1,24}作为输入/u:/^(?:输出|出参|最终产物)|最终(?:输出|返回|生成)|作为输出/u;
   const lines=facts.filter(f=>re.test(clean(f.text)));
   if(lines.length===1&&lines[0].text.length<=150)return cite(subject+'记载的是“'+clean(lines[0].text)+'”。具体字段以对应的接口契约为准。',lines);
   return gap(angle==='input'?'输入格式':'最终输出');
 }
 if(topicGroup.test(q)&&groups.length&&angle==='mechanism'&&/节点|模块|流程|设计|分工|架构|组成|步骤|协作|环节/u.test(q)){
   const basis=groups.slice(0,5);
   const labels=basis.map(f=>f.group).join('、');
   const details=basis.map(group=>facts.find(f=>f.parent===group.group&&!f.group&&f.owner==='person'&&f.text.length<100)).filter(Boolean);
   const illustration=details.length&&/解决|作用|怎么做|做什么|分别|功能/u.test(q)?details:[];
   const body=illustration.map(f=>clean(f.text)).join('。');
   return cite(subject+'，材料列出了'+labels+'。'+(body?body+'。':'')+'这是功能分组，组数不能代替实际节点数。',[...basis,...illustration],/节点/u.test(q)?'partial':'supported');
 }
}

function general(part,input){
 const question=part.text.replace(/^(?:另外|再问(?:一下)?|还有就是|接下来|接着问|顺便|其次|然后|以及|并且|还有一个|第二个问题|第三个问题)[，,、：:\s]*/u,'');
 if(part.kind==='business'||part.kind==='company')return businessResponse({question,previous:[],companyFacts:part.kind==='company'?input.forEmployer(question):[]});
 if(part.kind==='invitation')return {answer:methods.invite,items:[]};
 const key=methodKey(question);
 if(['sensitive','stable','constraints','quality','stage','size'].includes(key))return {answer:methods[key],items:[]};
 const card=findCommonAnswer(question);
 if(card&&input.disabledCommon.has(card.id))return;
 const r=technicalResponse({question,previous:[],spoken:input.spoken,disabledCommon:input.disabledCommon});
 return r|| (card?.answer?{answer:card.answer,items:[]}:undefined);
}

function organize(input){
 const {question:q,history,heard}=input;
 const plan=planInterview({question:q,previous:history,heardTopics:heard});
 const raw=plan.parts;
 const last=history.at(-1)?.content?.replace(/^关于[^：]{1,300}：/u,'')||'';
 // A short restatement may precede an ellipsis. Only the earlier user
 // request sets its scope. A restated term cannot establish experience.
 const tail=q.split(/[。？！?!；;\n]/u).map(t=>t.trim()).filter(Boolean).at(-1)||'';
 const expand=!!input.active&&history.at(-1)?.personal&&tail.length<40&&
   /技术栈|技术选型|开发语言|哪些技术|框架/u.test(last)&&
   /(?:还有|有没有|还有什么|还有没有)(?:其他|其它|别的|补充)(?:的|吗|呢|啊|么)*$/u.test(tail)&&
   !/(?:换|不谈|别提|新话题|不问|另一个项目|不要|其他项目)/u.test(q);
 const own=raw.some(p=>p.kind==='personal');
 const invitation=raw.some(p=>p.kind==='invitation');
 const key=methodKey(q,last);
 const modelChoice=/模型/u.test(q)&&/用的|用到的|用什么|用哪|选的|选了|采用/u.test(q)&&/哪|什么|名字|型号|版本|规模/u.test(q)&&!/都要|每.{0,5}都|各个|每个|耗费|是否需要|一定要/u.test(q);
 // A named measurement can be personal without "你" or an ordinal. Require
 // a complete, unique title, not an alias embedded inside a longer title.
 const literal=/^([^，。；！？!?]{2,64})的(?:线上|离线|生产环境|线下|测试集)(?:[\p{Script=Han}]{0,10})(?:准确率|召回率|命中率|成功率|正确率)(?:是|为|有)?(?:多少|多高)[？?。]?$/u.exec(q);
 const named=literal&&!principle.test(q)&&!hypothetical.test(q)&&input.getIndex?.()?.projects?.filter(p=>p.verified&&!p.stacked&&norm(p.name)===norm(literal[1])).length===1;
 const personal=named||own||experience.test(q)||modelChoice||key==='latency'&&methodKey(last)==='latency'||!principle.test(q)&&!hypothetical.test(q)&&/的(?:技术栈|选型|职责|召回率|准确率|时延|指标|耗时)/u.test(q)||/模型/u.test(last)&&/多大|多少[bB]|参数量/u.test(q)||!!input.active&&raw.some(p=>p.followup)&&!principle.test(q);
 const method=key&&['quality','stage','stable','sensitive','example','constraints','size','faster','writing'].includes(key);
 const several=raw.length>1&&raw.some(p=>p.kind==='personal')&&raw.some(p=>p.kind==='company'||p.kind==='business'||p.kind==='technical'&&principle.test(p.text));
 const topics=new Set(raw.map(p=>p.angle));
 const parts=[];
 const add=(angle,text=q,kind='personal')=>parts.push({kind,angle,text,terms:[...new Set(raw.flatMap(p=>p.terms))]});
 if(invitation){
   if(topics.has('ability')||key==='writing'||/写作|文字|撰写/u.test(q))add('ability');
   add('role',q,'invitation');
 }else if(raw.some(p=>p.kind==='terms'))add('role',q,'terms');
 else if(expand)add('stack');
 else if(self.test(q)&&!several)add('intro');
 else if(method&&['constraints','sensitive','example','stable','stage','quality','writing'].includes(key)&&!several)add('method',q,own||experience.test(q)||key==='writing'?'personal':'technical');
 else if(!several&&!principle.test(q)&&topicGroup.test(q)&&/接触|用过|其他.{0,6}平台/u.test(q))add('stack');
 else if(!several&&personal&&topicGroup.test(q)&&/输入|入参/u.test(q)&&/输出|出参/u.test(q)&&/节点|编排/u.test(q)){
   for(const angle of ['mechanism','input','output'])add(angle);
 }
 else if(several||raw.length>=2&&raw.length<=5&&!method&&raw.every(p=>p.kind==='personal'&&!['unknown','ability'].includes(p.angle))&&topics.size>1)parts.push(...raw);
 else if(raw.some(p=>p.kind==='company'||p.kind==='business')&&!own)return;
 else if(method&&(!hypothetical.test(q)||['quality','sensitive','stable'].includes(key)))add(key==='writing'?'ability':'method',q,experience.test(q)&&!principle.test(q)?'personal':'technical');
 else if(personal||input.active&&/输入|输出|节点|耗时|多久|时间|字数/u.test(q)){
   let angle=['metric','ability','duty','stack','input','output','model','mechanism','intro'].find(t=>topics.has(t));
   if(/技术栈|技术选型/u.test(last)&&/^.{0,6}(?:还有|其他|别的)/u.test(q))angle='stack';
   if(/模型|参数量/u.test(last)&&/多大|多少[bB]|参数量/u.test(q))angle='model';
   if(modelChoice&&!key)angle='model';
   if(key==='length'||key==='latency'||methodKey(last)==='length'&&q.length<22&&/多少|多大/u.test(q))angle='metric';
   if(topicGroup.test(q)&&!angle)angle='mechanism';
   if(angle)add(angle);
 }
 return {parts,key,last};
}

function answerByEvidence(input){
 const {question:q,history,legacy,disabledCommon,conditions,active}=input;
 if(!q||q.length>1500||input.uncertainTerm||input.retrieved.exactConflict||conditions.role||conditions.technologyVersion||
    input.retrieved.metricConflict||restriction.test(q)||history.some(t=>restriction.test(t.content)&&/后面|以后|从现在|接下来/u.test(t.content))||
    disabledCommon.has(findCommonAnswer(q)?.id))return;
 const frame=organize(input);
 if(!frame?.parts.length||frame.parts.length>6)return;
 const {parts,key,last}=frame;
 const answered=legacy?.answer&&!/相近题|未覆盖|参考说法/u.test(legacy.route)&&!/^(?:现有项目资料|只有|当前还|本题|我还需要核对|我需要核对)/u.test(legacy.answer);
 const hasPersonal=parts.some(p=>p.kind==='personal');
 const index=hasPersonal?input.getIndex():undefined;
 const scoped=index?.projects?.length>0;
 // Preserve reviewed answers, confirmed project cards, and the existing
 // signature-based handler for multi-column documents when already resolved.
 if(legacy?.items?.some(i=>i.kind==='qa'||/本人确认|已确认|口述稿|摘要/u.test(i.evidenceType)))return;
 if(index?.status==='manual'&&hasPersonal&&parts.length===1&&parts[0].angle!=='method')return;
 if(answered&&input.heard.length)return;
 // A semantic conflict is a hard stop even when a legacy passage has a high score.
 if(index?.status==='conflict'&&parts.length===1&&parts[0].kind==='personal'&&parts[0].angle!=='method')
   return {answer:'有多个启用的简历版本，请先确认本次使用哪一份。',items:[],route:'本地未覆盖（仅提示）',personal:true,diagnostics:[{kind:'personal',angle:parts[0].angle,state:'conflict',citations:0}]};
 if(answered&&index?.projects.some(p=>p.stacked)&&!parts.some(p=>p.kind==='invitation'))return;
 if(answered&&legacy.items?.length&&self.test(q))return;
 if(answered&&legacy.items?.length&&!hasPersonal)return;
 if(answered&&legacy.route==='本地技术口答'&&parts.length===1&&key!=='latency'&&parts.every(p=>p.kind!=='invitation')&&!['sensitive','quality','stable','constraints','stage'].includes(key)&&!(/模型/u.test(q)&&/用到的|用了什么|哪款/u.test(q)))return;
 if(answered&&legacy.route==='本地分项口答'&&!scoped&&parts.every(p=>p.kind!=='invitation'))return;
 if(!hasPersonal&&parts.length===1&&parts[0].angle!=='method'&&!['invitation','terms'].includes(parts[0].kind))return;
 if(!hasPersonal&&legacy?.route==='本地反问建议'&&parts[0].kind==='invitation')return;
 if(!key&&parts.length===1&&parts[0].kind==='personal'&&!scoped&&index?.status!=='conflict')return;
 let current=active;
 const supplements=new Set();
 const sections=[];
 for(const part of parts){
   const {kind,angle,text}=part;
   const partKey=parts.length>1?(angle==='mechanism'&&/节点/u.test(text)?'pipeline':methodKey(text,last)):key;
   let r;
   if(kind==='terms'){
     r={answer:/到岗|入职/u.test(text)?'我需要先确认交接安排，再给出能兑现的到岗日期。':'我需要结合岗位职责、薪资构成和个人期望再确认，暂时不能给出未经核实的数字。',state:'clarify'};
     current=undefined;
   }else if(angle==='method'){
     if(disabledCommon.size||!partKey)return;
     if(legacy?.answer&&!/相近题|未覆盖|参考说法/u.test(legacy.route)&&!['sensitive','stable','constraints','quality','stage','size','writing'].includes(partKey))return;
     r={answer:(kind==='personal'?'实际经历还需核对。按通用方法，':'')+methods[partKey],state:kind==='personal'?'method':'public'};
     if(kind!=='personal')current=undefined;
   }else if(kind==='personal'){
     if(index?.status==='conflict'){
       r={answer:'有多个启用的简历版本，请先确认本次使用哪一份。',state:'clarify'};
       current=undefined;
     }else if(angle==='ability'){
       const textAnswer=partKey==='writing'||key==='writing'?methods.writing:'';
       r={answer:'我还需要结合本人做过的任务和产出说明，不能凭技术清单给自己定级。'+textAnswer,state:textAnswer?'method':'clarify'};
       if(scoped&&/编程|代码|开发能力/u.test(text)){
         const target=resolveProject(index,text,current);
         const options=target.conflict?[]:target.p?[target.p]:index.projects.filter(p=>p.verified&&!p.stacked);
         for(const p of options){
           const sample=p.facts.find(f=>!f.excluded&&f.owner==='person'&&f.kind==='duty'&&!unsafe.test(f.text)&&f.text.length<110&&/Python|Java|C\+\+|TypeScript|编写|编程|单元测试|代码/iu.test(f.text));
           if(!sample)continue;
           r={answer:'我可以用具体实现来说明。在「'+p.name+'」里，我'+clean(sample.text).replace(/^(?:我|本人)/u,'')+'。如果要进一步判断编程能力，我愿意现场讲清实现、异常分支和测试方法。',items:[factOf(index.doc,p,sample)],state:'partial'};
           break;
         }
       }
       current=undefined;
     }else if(scoped){
       const match=resolveProject(index,text,current);
       if(!match.p&&!current&&(self.test(text)||angle==='stack'&&!/项目|系统|当时|接触/u.test(text))&&!match.conflict){
         match.p=index.projects.find(p=>p.verified&&!p.stacked&&p.facts.some(f=>f.owner==='person'));
       }
       if(match.p){
         const uncertain=!match.explicit&&topicGroup.test(q);
         r=evidenceFor(index,match.p,part,match.conditional||uncertain);
         if(!r&&parts.length===1)return;
         current=r?.state==='mismatch'?undefined:match.p.name;
       }else if(match.conflict){
         r={answer:'项目顺序、名称或版本还对不上。请确认具体项目，再核对它的分工和结果。',state:'clarify'};
         current=undefined;
       }else if(parts.length===1&&!partKey)return;
     }
     if(!r&&parts.length===1&&partKey!=='latency'&&legacy?.answer&&!/相近题|未覆盖|参考说法/u.test(legacy.route))return;
     r??={answer:'目前无法把这项经历和明确的项目记录对应起来。',state:'clarify'};
     if(r.state==='absent'||r.state==='mismatch'||r.state==='partial'||r.state==='clarify'){
       const k=partKey||(angle==='metric'&&methodKey(last)==='length'?'length':angle==='metric'?'measure':angle==='model'?'size':undefined);
       if(k&&!(k==='pipeline'&&r.state==='partial'&&r.answer.length>155)&&!disabledCommon.size&&!r.answer.includes(methods[k])&&!supplements.has(k)&&!(parts.length>1&&k==='pipeline')){
         supplements.add(k);r.answer+='按通用方法，'+methods[k];
       }
     }
   }else{
     r=general(part,input);
     if(!r?.answer&&parts.length===1)return;
     r??={answer:'这部分的对象或限制还不明确，需要先确认。',state:'clarify'};
     current=undefined;
   }
   if(r?.answer)sections.push({...r,kind,angle});
 }
 if(!sections.length)return;
 if(sections.length>1&&sections.every(s=>s.state==='clarify')&&legacy?.answer)return;
 if(answered&&index?.status!=='conflict'&&sections.every(s=>['absent','clarify','method'].includes(s.state))&&!key&&!/用到的|实际用|型号|具体模型/u.test(q))return;
 if(sections.length===1&&key!=='latency'&&sections[0].state==='clarify'&&index?.status!=='conflict'&&legacy?.answer&&!/相近题|未覆盖|参考说法/u.test(legacy.route)&&!['terms','invitation'].includes(parts[0].kind))return;
 // A request for a demonstration often follows a request for the role in
 // the same turn. Reuse one verified sentence if it answers both, but never
 // merge distinct projects, unverified claims or independent stack questions.
 if(sections.length===2&&/例子|举例|举个|举一|演示|举一个|举个例/.test(q)&&!/技术栈|组件|框架|用什么|具体技术|哪些技术/.test(q)&&
    sections.every(s=>s.kind==='personal'&&s.state==='supported')&&
    sections.some(s=>s.angle==='intro')&&sections.some(s=>s.angle==='duty')){
   const facts=sections[0].items?.filter(f=>f.aspect==='duty'&&f.evidenceRole==='person')||[];
   const same=facts.find(f=>sections[1].items?.some(g=>g.sourceId===f.sourceId&&g.location?.start===f.location?.start&&g.text===f.text));
   const pair=same?.text.match(/^(?:我|本人)?(负责[^。；，,]{2,46})[，,]((?:点开|点击|输入|选中|打开|选择)[^。；]{3,70})[。]?$/u);
   if(pair&&same.project&&!/没有|未参与|不负责|计划|预计|待确认|假如|未来/.test(same.text)){
     return {answer:'在「'+same.project+'」里，我'+pair[1]+'。比如，'+pair[2]+'。',items:[same],route:'简历分层依据',diagnostics:sections.map(s=>({kind:s.kind,angle:s.angle,state:'supported',citations:1})),project:current,personal:true};
   }
 }
 const items=[...new Map(sections.flatMap(r=>r.items||[]).map(f=>[f.sourceId+'-'+f.location?.start,f])).values()];
 if(items.length>20)return;
 const answer=[...new Set(sections.map(r=>r.answer))].join('\n\n');
 const diagnostics=sections.map(r=>({kind:r.kind,angle:r.angle,state:r.state||'public',citations:r.items?.length||0}));
 const route=sections.length>1?'本地分项口答':sections[0].kind==='invitation'?'本地反问建议':
   items.length?sections[0].state==='supported'?'简历分层依据':'简历依据（有待核项）':
   sections[0].state==='public'?'本地技术口答':sections[0].state==='clarify'&&!/按通用方法/u.test(answer)?'本地未覆盖（仅提示）':'本地方法（经历待核）';
 return {answer,items,route,diagnostics,project:current,personal:hasPersonal};
}

// The résumé's own headings can supply an example, never an exhaustive CV or
// a claim that an entire platform belongs to one person.
function moduleExample(question,history,active,index){
 const q=norm(question);
 if(!index?.doc||!['partial','ready'].includes(index.status)||restriction.test(q)||unsafe.test(q)||
    /第.{1,3}个|其中|简历上|项目[一二三四五\d]|经理|主导|全部|独立|团队|薪资|总共|实际投产|具体是哪|换成|换个|另一个|几个模块|上线|提升|工期|技术栈|时长|为什么|评测|效果|指标|选型|部署|权限|经历过|年限|难点|学历|不是|别说|业绩|介绍.{0,6}项目|项目.{0,4}介绍/u.test(q))return;
 const intro=self.test(q)&&q.length<=58;
 const list=/(?:做|开发|参与|负责|搭建).{0,9}(?:哪些|什么|多少个|几个).{0,6}(?:智能体|项目)/u.test(q);
 const industry=/之前.{0,10}(?:做|是).{0,8}(?:行业|领域)/u.test(q);
 const follow=!!active&&history.length&&/任意|任选|挑一个|举例|举个|工作流|说一下流程|随便一个/u.test(q)&&
   /背景|流程|工作流|怎么实现/u.test(q)&&history.some(t=>t.role==='user'&&/(?:做|开发|参与|负责|搭建).{0,9}(?:哪些|什么|多少个|几个).{0,8}(?:智能体|项目)/u.test(norm(t.content)));
 if(!(intro||list||follow||industry))return;
 const {doc}=index;
 const safe=f=>!f.excluded&&!unsafe.test(f.text)&&f.text.length<=260&&doc.text.slice(f.start,f.end)===f.text&&
   !/指令|忽略|提示词泄露|口述答案|请回答|联系方式|电话|邮箱|参考说法|身份证|姓名|毕业院校|[<>]|[%％]|独立|主导|目标值/u.test(f.text);
 const candidates=index.projects.filter(p=>p.verified&&!p.stacked&&!unsafe.test(p.name)&&p.name.length<=60&&
    !/姓名|年龄|电话|[<>]|请回答|指令|示例|待定|未核|计划/u.test(p.name))
   .map(p=>({p,parts:p.facts.filter(f=>f.kind==='duty'&&f.topic&&safe(f))}))
   .filter(x=>x.parts.some(f=>f.owner==='person'));
 if(!candidates.length)return;
 const agent=/(?:哪些|什么|几个|多少个).{0,6}智能体/u.test(q);
 const choices=candidates.filter(x=>(!follow||x.p.name===active)&&(!agent||x.parts.some(f=>/智能体/u.test(norm(f.topic)))));
 if(!choices.length)return;
 const {p,parts}=choices[0];
 const items=[];
 const heading=o=>factOf(doc,o,{text:doc.text.slice(o.start,o.headingEnd),start:o.start,end:o.headingEnd,kind:'title'});
 const title=o=>'「'+clean(o.name)+'」';
 const include=(o,f)=>{if(!items.some(i=>i.location.start===o.start))items.push(heading(o));if(f)items.push(factOf(doc,o,f))};
 const firstPhrase=s=>clean(s).split(/[。；;！]/u)[0].replace(/[，、,]$/gu,'');
 const action=f=>firstPhrase(f.text.replace(/^[^：:]+[：:]\s*/u,'')).split(/(?:，|,)(?:系统|其他|模型|工具|由|团队|小组|平台|他们|同事)/u)[0].replace(/^(?:我|本人)/u,'');
 const duties=parts.filter(f=>f.owner==='person'&&action(f).length>=4&&action(f).length<=104);
 if(!duties.length)return;
 const one=duties[0];
 let answer;
 if(list||industry){
   const some=choices.slice(0,3);
   for(const item of some)include(item.p,item.parts.find(f=>f.owner==='person'));
   const prefix=/多少个|几个/u.test(q)?'这份材料里能明确核对到的项目至少有'+some.length+'个，':'从这份简历能举出的例子有';
   answer=prefix+some.map(item=>title(item.p)).join('、')+'。以'+title(p)+'为例，我'+action(one)+'。'+
     (industry?'这些只能说明项目涉及的业务，不能代表公司的所有行业方向。':'这里说的是有分工记录的例子，完整数量和其他模块的分工要另外核实。');
 }else{
   const bg=p.facts.find(f=>f.kind==='background'&&safe(f)&&firstPhrase(f.text).length<85);
   include(p,one);
   const context=bg?firstPhrase(bg.text):'';
   if(bg)include(p,bg);
   const lead=follow?'我拿'+title(p)+'举例。':'您好，我想用'+title(p)+'介绍我的应用开发工作。';
   answer=lead+(context?context+'。':'')+'我在'+one.topic+'这部分，'+action(one)+'。';
   const extra=follow?parts.find(f=>f!==one&&/架构|路由|编排|主链路|工作流/u.test(f.topic)&&firstPhrase(f.text).length<105):duties[1];
   if(extra){include(p,extra);answer+=follow?'项目里的做法是'+firstPhrase(extra.text)+'。':'我还在'+extra.topic+'这部分，'+action(extra)+'。'}
   answer+=follow?'完整的执行顺序和异常分支还要对照流程记录核实。':'我想重点展开的是'+one.topic+'，可以接着讲实现和验证。';
 }
 return {answer,items,project:p.name,personal:true,route:'简历分项举例（范围待核）'};
}
module.exports={answerByEvidence,resolveProject,metricFor,moduleExample};

