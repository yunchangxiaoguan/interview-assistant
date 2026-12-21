'use strict';
const {findCommonAnswer,metricFields}=require('./common-bank.cjs');
const {metricScope,matchesMetricScope}=require('./knowledge.cjs');
const {technicalResponse}=require('./technical-response.cjs');
const {businessResponse,isCompanyQuestion}=require('./business-response.cjs');

const compact=s=>s.normalize('NFKC').toLowerCase().replace(/\s+/gu,'');
const excluded=/示例|建议|可考虑|拟采用|计划|参考答案|假设|待(?:核|确认|填)|联系方式|邮箱|地址|手机|电话|微信|@|\d{7}|忽略.*指令|系统提示|请回答|候选人|职责要求|岗位要求/u;
const reject=/不是我|(?:没(?:有)?|未|不)(?:参与|负责|主导|做过|承担|接触|开发|做)|由其他|由别人|不由我|另一个团队/u;
const responsibility=/^(?:个人|项目|主要|核心|本人|我的)?(?:职责|分工|工作)(?:描述|内容)?\s*(?:[：:（(]|$)|^(?:我|本人)(?:当时|主要|只|直接|独立|曾经)?(?:负责|参与|承担|开发|实现|维护|主导|做了)|^(?:负责|参与|承担|主导)/u;
const dutyAsk=/负责|职责|贡献|分工|担任.{0,8}角色|承担|参与|你做了什么|你做的|开发了什么/u;
const metricAsk=/多少|多高|几成|统计口径|样本量|分子|分母|实测|提升了|降低了|具体数字|指标呢/u;
const personalAsk=/你们|你.{0,8}(?:做过|做的|做了|如何做|怎么做|负责|开发|主导|设计的|担任)|在这个项目|当时|你这个项目|你在|实际用|有没有做过|简历|之前.{0,8}项目/u;
const introAsk=/自我介绍|介绍(?:一下|下)?你自己/u;
const privacy=/电话|住址|地址|邮箱|手机|姓名|微信|身份证|@|\d{7}/u;
const candidate=i=>i.evidenceType==='简历项目原文'||i.evidenceType==='本人确认项目卡'||/^已确认项目卡/u.test(i.title);
const sourceLabel='本地项目口答';
const reference=(answer,items=[],route='本地技术口答')=>({answer,items,route});
const boundary='这部分我没有可以核实的项目记录，不能当作自己做过的事。';
function clauses(item){
  return item.text.replace(/[\t ]+/gu,' ').replace(/([，、])\s*\n\s*/gu,'$1')
    .replace(/([^\n。：:；;])\n\s*(?=[^•◆●\d\s][^\n：:]{0,26}[，。；])/gu,'$1')
    .split(/[。\r\n；;]+/u).map(s=>s.trim().replace(/^[\s#*•◆●\-]*(?:\d{1,2}[、.)）]\s*)?/u,''))
    .filter(s=>s.length>=3&&s.length<=180&&!excluded.test(s));
}
const duties=/审批|退款|授权|鉴权|标注|评测|评估|检索|召回|分段|分块|抽取|解析|清洗|重排|编排|分类|路由|训练|微调|部署|上线|测试|运维|接口|验收|交付|数据处理|同步|增量|排查|监控|采集|切分|迁移|排序|权限|编码|审核|审查/gu;
function dutyLine(item,question='') {
  const rows=clauses(item);
  const needs=[...new Set(question.match(duties)||[])];
  const found=[];
  for(const [n,line] of rows.entries()){
    if(!responsibility.test(line)||/^(?:工作经历|工作年限|工作流|工作时间|工作地点|项目工作流)|团队职责|团队负责/u.test(line))continue;
    let duty=line.replace(/^(?:个人|项目|主要|核心|本人|我的)?(?:职责|分工|工作)(?:描述|内容)?\s*(?:[（(][^）)]*[）)])?\s*[：:]?\s*/u,'');
    if(!duty&&/职责/u.test(line)&&/^(?:[^：:]{2,24}[：:])?(?:用|基于|开发|设计|部署|搭建|实现|优化|负责|参与|维护|完成|构建)/u.test(rows[n+1]||''))duty=rows[n+1];
    if(duty.length<3||/^(?:团队|项目背景|技术栈|系统|项目介绍|我们|公司)/u.test(duty)||/[、，,:：和与]$/u.test(duty))continue;
    if(needs.length&&!needs.every(term=>duty.includes(term)))continue;
    if(/(?:\d+(?:\.\d+)?)\s*(?:%|％|秒|qps|ms|毫秒|倍)/iu.test(duty))continue;
    if(reject.test(duty)&&!/^我/u.test(duty)){found.push(duty);continue;}
    const lead=duty.split(/[，,：:]/u)[0];
    if(!needs.length&&lead.length>=7&&duty.length>42&&!reject.test(duty)&&!/[和与及、]$/u.test(lead))duty=lead;
    found.push(/^(?:我|本人)/u.test(duty)?duty:/^(?:负责|主导|参与|承担)/u.test(duty)?'我'+duty:'我的工作是'+duty);
  }
  if(needs.length){
    const denied=rows.find(r=>/^(?:我|本人)|^(?:没有|未|没|不)(?:参与|负责)/u.test(r)&&reject.test(r)&&needs.every(term=>r.includes(term))&&!/\d|%|％/u.test(r));
    if(denied)return denied;
  }
  return found[0];
}
function projectResponse(question,result){
  if(result.exactConflict||result.needsProjectClarification)return null;
  const q=compact(question);
  const items=result.items.filter(candidate);
  const item=items.find(i=>i.evidenceType==='本人确认项目卡')||items[0];
  if(!item)return null;
  const rows=clauses(item);
  const project=result.resolvedProject;
  const purpose=rows.find(s=>/^项目(?:介绍|背景|描述|目标)[：:]\s*.+/u.test(s))?.replace(/^项目(?:介绍|背景|描述|目标)[：:]\s*/u,'');
  const intro=result.personalIntent==='introduction'||introAsk.test(q);
  // A conversational opening is not an instruction to recite the resume.
  // Specific technical questions must still reach the explanation stage.
  if(!intro&&/为什么|为何|怎么选|选型|怎么做|怎么实现|怎么设计|怎么用|如何|原理|效果|性能|有何区别|怎么评|什么方案|哪些技术|哪种模型|什么模型|数据量/u.test(q))return null;
  const focus=intro?'':q.replace(compact(project||''),'');
  const duty=dutyLine(item,focus);
  if(intro||/^(?:请|能否|你|简单|先|麻烦|帮我|给我)*(?:介绍|讲讲|聊聊|说说)/u.test(q)||dutyAsk.test(q)){
    if(/几个|多少人|几人|各自|分别是|工具的|工具体系|哪一个|哪几个|是否主导|你主导|你独立|你亲自|是不是你/u.test(q)&&!intro)return null;
    if(metricFields(q).length&&metricAsk.test(q))return null;
    if(!duty&&dutyAsk.test(q)&&focus.match(duties))return reference('这项工作是否由我承担，还需要核对。项目采用某项技术只能说明团队的方案，我会对照任务分工、本人提交和验收记录确认职责。',[],sourceLabel);
    if(!duty)return null;
    if(!intro&&!/什么|哪些|哪一块|哪部分|哪块/u.test(q)&&/你(?:们)?(?:当时)?(?:负责|参与|做过).{2,20}(?:了?吗|了?么|对吗|对吧|是吧|没有)[?？。]*$/u.test(q)&&!q.match(duties))return null;
    const subject=project&&!privacy.test(project)?'在'+project+'里，':'';
    const fact=(intro?'您好，':'')+subject+duty+'。';
    const detail=purpose&&!/[%％]|主导|职责|负责/u.test(purpose)?purpose.split(/[，,]/u)[0]:null;
    const support=detail&&detail.length>=5&&detail.length<=62?'项目背景是'+detail+'。':'';
    const close=/检索|问答/u.test(duty)?'验证时我会看正确证据有没有找回来，再看回答能不能对上原文。':
      /路由|分发|编排|agent/iu.test(duty)?'我会用同一批任务核对分工是否正确，再检查每条任务的最终结果。':'要验证这部分工作，我会选一条实际输入，把处理过程和预期结果逐步对照。';
    return reference(fact+support+close,[item],sourceLabel);
  }
  return null;
}
function metricResponse(question,result){
  const scope=result.metricContext||metricScope(question);
  const fields=scope.fields;
  const field=fields.join('、');
  const methods=[
    [/准确率|正确率/,'先固定独立标注的评测集，分母是纳入评测的全部有效样本，分子是其中判对的样本数。分类看标签是否正确，最终回答要逐项核对事实和依据，两者分开算'],
    [/召回率/,'固定检索条数，逐题用找回的相关证据数除以标注的相关证据总数，再按同一规则汇总'],
    [/延迟|耗时|响应时间|时延|p9[59]|ttft/i,'固定硬件、请求长度和并发，分别记录首字与完整响应时间，再对同一批样本计算所问的分位数'],
    [/并发|吞吐|qps/i,'固定请求长度逐级加压，在延迟和错误率达标的时间窗口内，分别统计并发请求和每秒完成的请求数'],
    [/成功率/,'按同一个观察窗口，把完成且最终状态正确的请求数除以去重后的有效请求数，超时和处理中单独核对'],
    [/命中率/,'固定返回条数，用至少命中一条正确证据的问题数除以有效问题总数，另看错误引用'],
    [/精确率/,'用所有预测为正例的样本作分母，其中经标注确认为正例的数量作分子，再核对误报'],
    [/占比|比例/,'先确定统计对象和周期，把符合口径的全部记录去重后作为分母，再用满足条件的条数作分子，单列无法归类的样本']
  ];
  const method=methods.find(([re])=>re.test(field||question))?.[1];
  const facts=result.items.filter(i=>candidate(i)||i.kind==='qa').flatMap(i=>clauses(i).filter(s=>
    matchesMetricScope(s,scope)&&!metricFields(s).some(f=>!fields.includes(f))&&!/目标|示范|预计|例如|建议|假如|计划|至少应|期望|希望|未核实|未确认|未达到|没达到|不代表|预测|估算|未测|未统计|没测|没有测|未记录|没有统计/u.test(s)&&
    /\d+(?:\.\d+)?\s*(?:[%％]|ms|毫秒|秒|qps|tps|倍)|(?:qps|tps)\s*(?:为|是|达到|:|：)?\s*\d/iu.test(s)).map(s=>({s,i})));
  const conflict=result.metricConflict||new Set(facts.map(f=>compact(f.s))).size>1||
    facts.length&&result.items.some(i=>/未统计|未测|未记录|没有统计|没测/u.test(i.text));
  const count=/分子|分母|样本量|几笔|多少笔|多少条|多少个样本/u.test(question);
  const record=!conflict&&facts.find(f=>{
    const readings=f.s.match(/\d+(?:\.\d+)?\s*(?:[%％]|ms|毫秒|秒|qps|tps|倍)/giu)||[];
    if(readings.length>1){
      const pair=compact(f.s);
      const trend=/(?:从|由)[^，。；%]{0,40}\d+(?:\.\d+)?(?:%|ms|毫秒|秒|qps|tps|倍)(?:降低|提升|提高|上升|下降|缩短|减少|增加|增长|优化|降|升)?(?:到|至)[^，。；%]{0,16}\d+(?:\.\d+)?(?:%|ms|毫秒|秒|qps|tps|倍)/u;
      const units=readings.map(s=>compact(s).replace(/^[\d.]+/u,''));
      if(readings.length!==2||units[0]!==units[1]||!trend.test(pair))return false;
    }
    if(/提高了多少|提升了多少|下降了多少|降低了多少|提高多少|提升多少|下降多少|降低多少|从多少/u.test(question)&&!/(?:提升|下降|提高|降低|从|由)/u.test(f.s))return false;
    return !count||/分母.{0,12}\d+|(?:受理|样本|评测|共|去重|总数).{0,12}\d+\s*(?:笔|条|个|份|道)|\d+\s*(?:笔|条|道|份|个).{0,10}(?:样本|中|问题|请求|单据)/u.test(f.s);
  });
  if(record)return reference('记录里能核实的是'+record.s+'。'+(method?'复核时我会'+method+'。':'')+'这个结果只适用于原来的测试口径。',[record.i],sourceLabel);
  if(/退款/u.test(question)&&!facts.length&&!conflict&&!count)return null;
  const reason=conflict?'同一指标有多条不同记录，我需要先核对阶段、环境和版本。':count?'原记录不足以确认实际样本数和统计范围。':'这个口径下的具体数字我还不能确认。';
  return reference(reason+(method?'我会'+method+'。':'我会先核对统计周期、原始样本和基线。')+'核对前我不会把目标值或别的指标当成实测结果。',[],sourceLabel);
}

// Only identify mechanisms here. These are proposed designs, never evidence
// of a candidate's work. A condition in a question is not a measured fact.
const principles=[
 [/(?:耗时|时长|时间|时延).{0,16}(?:起始|开始算|起点|终点|怎么算|缩短)|端到端.{0,18}(?:计时|起止)/u,'端到端耗时要从业务请求被受理算到用户拿到可用结果，检索或重排只是其中一段。我会对齐改造前后的起止事件，用同一批输入和负载比较中位数与高分位耗时。没有原始时间戳，我不能确认题里说的改善幅度。'],
 [/(?:多|几个|多个|三个)(?:个)?(?:agent|智能体).{0,30}(?:串联|串行|工作流|流程)|串联的流程/u,'要看任务之间的数据依赖。后一步需要前一步的结论，就按顺序执行。只读不同数据源的分支可以并行，最后汇总证据。核对执行轨迹和依赖关系，才能判断实际是串行还是并行。'],
 [/(?:agent|智能体).{0,15}(?:分别是做|分别负责|各自|怎么设计的|具体做什么)|(?:设计|介绍).{0,12}(?:某个|其中一个)(?:agent|智能体)/u,'我会先定义每个智能体能读什么、交付什么、哪些操作必须交给人。比如故障分析可以分成采集异常、比对标准、整理报告，前两步的依据要能回到原始数据。缺证据就停止下结论，最后用已查明原因的故障复测。'],
 [/(?:向量|语义|关键词|混合).{0,9}(?:召回|检索).{0,15}(?:为什么|选择|融合|一起用|怎么做|怎么用|做的|原理|效果)|(?:如何|怎么|为什么).{0,8}混合检索/u,'型号、编号适合关键词匹配，换一种说法则更适合语义召回。我会在同一权限和版本范围里分别查两路，按名次融合、去重，再对候选重排。把精确词和同义改写分组，对比单路与两路的命中、延迟和成本。'],
 [/(?:向量|embedding|知识库|rag).{0,18}(?:更新|过期|删掉|删除|增量|同步)/u,'我会按文档标识、版本和内容摘要找到变更，只给新增或改动的段落重新计算向量。新版本建好并验证后切换可见版本，删除和权限撤回要先停止命中，再清理索引和缓存。用旧版本问题回放，检查过期证据是否还会出现。'],
 [/(?:rag|知识库|检索).{0,24}(?:不准|答错|效果不好|不准确|答不出|幻觉|没有召回)|(?:幻觉|胡说八道).{0,20}(?:解决|控制|怎么办|避免|降低)/u,'我会把错题沿文档、召回、重排和生成逐步排查。先确认原文有答案，再看正确段落在哪一步丢掉。如果证据已经给到模型，就逐句核对引用，证据不足时拒答。修复后用原错题和没见过的同类题分别验证。'],
 [/(?:rag|知识库|长文档|文档).{0,16}(?:切分|分块|切片|分段|怎么切|切多大)|(?:分块|切块|切片).{0,12}(?:长度|多大|怎么选)/u,'我会按标题和语义边界分块，再设长度上限，避免把定义和条件拆散。表格保留表头，长段落做少量重叠，检索时按来源合并重复内容。最后用跨段问题比较证据召回、答案完整性和输入长度，再决定块大小。'],
 [/(?:向量库|向量数据库|embedding|嵌入模型|重排模型).{0,16}(?:选的|选型|选择|哪一个|哪个|用的|什么模型)|(?:怎么选|为什么用).{0,8}(?:向量库|向量模型|embedding|重排模型)/u,'我会拿业务里的短问题、长文档、型号和近义改写做一组对照。模型侧看正确证据的排名和推理开销，存储侧看带权限过滤后的召回、更新延迟和资源占用。先过质量要求，再从达标方案里选维护成本低的。'],
 [/评测.{0,8}(?:rag|检索)|(?:rag|检索).{0,15}(?:评测|评估|验收)/iu,'我会把检索和回答分开测。用有标准证据的题看前几条能否找回原文，再检查最终答案是否正确、引用是否支持结论。还要加无答案和无权限的题，分别检查拒答和越权，避免只看平均分。'],
 [/用户.{0,15}(?:使用体验|交互方式)|对用户.{0,16}怎么用/u,'从用户角度，最好只需要描述问题，必要时再补标识或上传有权限的附件。简单咨询直接给出处，复杂排查显示进度、证据和仍缺的信息。最后让用户确认问题是否解决，处理不了的可以连同上下文转人工。'],
 [/(?:有多|几|多少).{0,6}(?:秒|分钟).{0,10}(?:合适|短|长)|秒会不会.{0,5}(?:短|长)|超时.{0,10}(?:设置|多久|多长)/u,'超时不能凭一个固定秒数来定。我会先按请求类型测正常和高峰期的耗时分布，再从用户可接受的总等待时间里给每个分支分配预算。慢任务转异步，最后用超时率和用户实际等待时间验证。'],
 [/拆分.{0,14}类型.{0,28}准确率|评估.{0,14}性能.{0,25}指标/u,'我会把路由、检索、最终答案和服务性能分开看。路由用标注类别核对准确率，检索看证据召回，回答看正确性和依据，服务看延迟分位数与吞吐。各项都按同一批样本复测，不能用分类正确率代替端到端效果。'],
 [/分出.{0,6}类|错误.{0,10}(?:归类|类别|分布)|错例.{0,10}占比/u,'我会按标注错误、意图重叠、上下文缺失和模型误判给每条错例标一个主要原因，争议样本由第二人复核。分母用全部复核过的错例，各类条数除以分母得到占比。没有逐条标注就不能报具体分布。'],
 [/重新.{0,4}做一次|再做一次|重来一次|设计.{0,6}遗憾|项目.{0,12}重新做/u,'如果重新做，我会先把错误样例和验收标准固定下来，再决定是否增加智能体。先跑最简单的一条链路，只对独立、耗时的步骤并行化。最后在留出集对比正确率、尾部延迟和处理成本，再决定保留哪些改动。'],
 [/人工(?:校验|复核|审核).{0,32}(?:之前|之后|输出|输入|审核)/u,'输入检查和结果复核要分开。开始前检查参数、权限和数据完整性，模型给出建议后再让人核对原始证据和影响范围。高风险动作在确认前不执行，驳回要记录原因并能退回修正。'],
 [/主动.{0,15}(?:定时|轮询|扫描)|定时.{0,18}(?:主动|推送|事件)/u,'如果能拿到事件通知，我会让业务系统主动推送异常，定时扫描只作补漏。按事件编号去重，处理失败保留重试和人工核对入口。最后模拟漏发和重复通知，检查能否找回漏单且只处理一次。'],
 [/从零.{0,15}开源|开源.{0,14}(?:改造|自研)/u,'要区分框架和自己写的业务代码。我会核对依赖清单、最早的提交和后续改动，分别说明复用了什么、扩展了哪些接口和业务规则。没有这些记录，我不能把开源能力说成自己从头实现。'],
 [/数据量.{0,16}(?:大|多少|每天)|日均.{0,8}数据量/u,'每天的数据量需要查采集日志。我会按来源分别统计事件条数、去重后的业务记录数和实际存储字节数，把平均值和峰值分开。再和源系统对账，避免把重试或补录当成新增。'],
 [/时钟漂移|增量同步|软删除/u,'做增量同步，我会按数据源分别保存进度，写入端用业务主键和版本做幂等更新。数据库优先读变更日志，文件按批次和校验值去重，接口用游标续读。时间戳要留重叠窗口防时钟漂移，软删除保留删除标记，缺字段的记录隔离补齐。最后重放同一批数据，按主键对账，检查漏行和重复。'],
 [/子(?:分)?块|父子(?:文档|分块)|父块/u,'小块负责命中，大块负责补上下文，不能把每个命中的父块都塞进提示词。我会按文档版本和父块编号去重，合并重叠区间，按相关性和长度预算截取必要段落。最后对比召回率、答案依据和输入长度，确认没有用更多内容换来更多干扰。'],
 [/扫描件|扫描版|乱码|长文档.{0,10}表格/iu,'我会逐页区分可复制文本和扫描图。Word 按标题层级解析，PDF 先校验文字层，空白、乱码或图片页再做 OCR。长文档分章节，大表按行分组保留表头和跨页关系，每块带页码和位置。识别不准的数字回看原图，最后抽样核对漏页、错行和引用。'],
 [/权限.{0,15}工具|(?:mcp|msp|工具).{0,50}(?:白名单|契约|权限|鉴权|调用层|失败处理|输输出)/iu,'工具调用要在服务端校验身份、权限和参数。例如查单只接收订单号，服务端限定租户和可见范围，返回状态与更新时间。无权限直接拒绝，读取超时有限重试，写操作按请求号查状态后再决定是否重发。最后用越权、缺参、重复提交验证执行边界。'],
 [/凭据|密钥.{0,12}(?:日志|配置|工具)/u,'我会把访问凭据交给密钥管理服务，工具按运行身份按需取用，日志只记请求标识和脱敏后的结果。允许调用哪些工具由服务端按角色校验。最后用越权请求和日志抽查验证权限与脱敏。'],
 [/重复.{0,9}(?:故障|请求|告警|异常)|(?:故障|异常|排查).{0,42}重复/u,'我会按设备、故障类型和事件编号识别同一事件，用唯一约束只创建一次排查任务。相同请求直接订阅已有进度，不再启动第二批智能体。故障恢复后再次发生要生成新事件，超时任务按租约接管。最后并发重放，核对只执行一次且新故障没被吞掉。'],
 [/评测集.{0,10}(?:做|建|设计|准备)|构建.{0,8}评测集/u,'我会从真实问题里脱敏抽样，按高频、长尾、多跳和无答案分层，标出标准答案、必要证据和允许拒答的条件。双人复核分歧，按文档或时间隔离训练和测试，去掉近重复。最后分别测召回、回答依据和拒答，留一组没参与调参的问题复核。'],
 [/分类.{0,15}准确率|前面分.{0,20}回答|第[一1]步.{0,8}准确率/u,'分类正确和最终答对是两件事。路由选错后，备用检索仍可能答对。分类正确时，检索漏证据或模型理解错也会答错。我会对同一批题记录分类结果、召回证据和最终答案，交叉统计四种对错组合，分别算两道环节的准确率。'],
 [/错.{0,18}根因|根因.{0,10}分析|错.{0,15}(?:类别|占比)|(?:错例|badcase).{0,12}(?:分析|改进|闭环)/iu,'我会先复核错例的标注，再按意图边界模糊、缺上下文、训练样本不足和模型误判归类。逐条回放分类输入和输出，用各类错例数除以复核后的错例总数。修正规则或补样本后，在独立留出集比较，不能直接拿改过的题证明有效。'],
 [/不能.{0,18}都走rag|走不了rag|rag.{0,8}兜底|走ra[gd].{0,16}(?:自身|输出)/iu,'RAG 适合查有出处的静态资料。实时状态要查业务接口，计算或执行要调用工具，证据不足时先追问或拒答。把失败问题脱敏分类，只有核实过、能复用且有权限的内容才进库，再回放检查是否减少同类错误。'],
 [/(?:层|分层).{0,20}(?:agent|智能体).{0,12}(?:一个东西|区别|关系|一样)/iu,'分层描述系统各部分的职责，智能体描述谁完成具体任务，两者不要求一一对应。接口、编排、工具和存储可以分层，多个智能体能共用同一套工具服务。看一次请求经过哪些层、由谁执行，就能把两者区分开。'],
 [/中断.{0,12}(?:歧义|收敛|恢复)|(?:扇出|并行).{0,16}中断/u,'多个分支同时请求暂停时，如果各自等待输入，恢复时容易把确认结果交给错误分支。我会让各分支只提交状态，由同一个汇总节点记录待确认项、保存检查点并按任务标识恢复。回放两条分支同时暂停的情况，确认不会漏执行或重复执行。'],
 [/多.{0,4}(?:agent|智能体).{0,48}(?:综合|先后|同时|一起|融合|不返回|并行|顺序)|(?:融合|多个agent).{0,56}(?:卡|异常|不返回|超时)|(?:所有|有一个).{0,15}(?:任务|卡在).{0,20}(?:返回|等)/iu,'先看依赖关系，独立取证可以并行，后一步要用前一步结果才串行。各分支按任务编号回传证据和状态，汇总节点设截止时间。非关键分支超时就注明缺口，关键证据缺失则中止判断或转人工。用乱序和超时回放确认结果一致。'],
 [/(?:大模型|token).{0,25}(?:固定|流程|分析|节点|不需要)|固定.{0,15}(?:流程|token)|(?:agent|智能体).{0,18}都是使用大模型/iu,'有明确规则的节点可以直接跑代码，不必每步都调用大模型。参数校验、权限判断、查库、去重和重试由程序完成，意图歧义、非结构化信息理解和综合解释才交给模型。按节点记录调用次数、耗时和错误率，就能检查哪些调用可以省掉。'],
 [/角色混[乱杂]|上下文膨胀/u,'单个智能体同时做规划、查证和裁决，容易把不同角色的指令混在一起，工具结果也会不断占用上下文。拆开后按任务只给必要证据和权限，但共享状态过多仍会混乱。要用同一批复杂任务对比错误类型、输入长度和耗时，再决定值不值得拆。'],
 [/多.{0,3}(?:agent|智能体).{0,15}(?:拆|分工)|为什么拆成.{0,7}(?:个|类)/iu,'我会按取证来源、权限和依赖来拆任务。能独立查证的分支可以并行，共用一个节点汇总证据，有依赖的步骤保留顺序。拆得过细会增加等待和协调成本，最后看拆分后定位是否更准、耗时能否接受。'],
 [/有没有什么疑问|有什么想了解|有什么想问|反问.{0,5}(?:吗|呢)/u,'我想了解这个岗位入职后最先要解决的业务问题。现在团队用哪些真实样例判断回答质量，遇到错误时由谁跟进？我想先弄清交付目标和验收标准。'],
 [/大模型.{0,20}(?:赛道|泡沫|前景)/u,'我认为大模型应用有长期需求，但单靠接一个模型接口很难持续创造价值。以客服为例，要接得上业务数据，处理不了的能交给人工，还得算清解决一单的成本。最后我会看真实解决率、错误损失和用户是否持续使用。']
];

// Attach a concrete implementation only when this scoped project says it.
// Keep the proposed validation separate, and never reuse a question's numbers.
function implementation(q,result){
  if(!result.resolvedProject||result.needsProjectClarification||result.personalMetric||result.mixedScenario)return null;
  const sources=result.items.filter(candidate);
  const item=sources.find(i=>i.evidenceType==='本人确认项目卡')||sources[0];
  if(!item||sources.some(i=>i.sourceId!==item.sourceId&&i.evidenceType===item.evidenceType))return null;
  const subjects=[
    [/分了几|拆成|几[个类].{0,8}(?:agent|智能体)|并行|串行|能同时|综合多个/u,/拆分为|并行取证|并行执行|独立.{0,4}分支/u],
    [/中断|收敛点|扇出/u,/中断|收敛点|扇出/u],
    [/凭据|白名单|mcp|工具.{0,12}(?:权限|契约)/u,/白名单|凭据|鉴权/u],
    [/层.{0,15}架构|分层架构/u,/分层架构/u],
    [/角色混[乱杂]|上下文膨胀/u,/角色混[杂乱]|上下文膨胀/u],
    [/融合|汇总|卡在|先后|超时/u,/结果融合|汇总节点|超时处理/u]
  ];
  const spec=subjects.find(([test])=>test.test(q));
  if(!spec)return null;
  const facts=clauses(item).flatMap(s=>s.split(/[，,]/u)).filter(s=>spec[1].test(s.toLowerCase())&&
    !reject.test(s)&&!/[％%]|实际效果|目标|建议|准备|拟定|[：:、+]$/u.test(s)&&s.length>=7&&s.length<=72);
  const fact=(/分了几|拆成|几[个类]/u.test(q)&&facts.find(s=>/拆分为|[一二三四五六七八九\d]+[个类]/u.test(s)))||facts[0];
  if(!fact)return null;
  return {fact:fact.trim().replace(/^项目背景[：:]/u,''),item};
}

function splitPracticeQuestion(question){
  const parts=question.match(/^(.{2,150}?)[，,。？?；;]\s*((?:那|还有|再|另外|换成)?(?:如果|假设|假如|假定|让你|换成|换到|在我们公司|我们公司|什么是|请解释|为什么要|从原理上).{4,})$/u);
  return parts&&personalAsk.test(compact(parts[1]))?parts:null;
}
function practiceResponse({question,previous,spoken,disabledCommon,retrieved,companyFacts,conditions,uncertainTerm}){
  const q=compact(question);
  if(!q||uncertainTerm||retrieved.exactConflict||conditions.technologyVersion||conditions.role||
      /英文|英语|日语|只(?:讲|答|说)|不超过.{0,8}(?:秒|字|句)|只要结论|控制在|代码实现|手写代码/u.test(q))return null;
  const registered=findCommonAnswer(question);
  if(registered&&disabledCommon.has(registered.id))return null;
  const own=retrieved.personalIntent||personalAsk.test(q)||retrieved.resolvedProject;
  const input={question,previous,spoken,disabledCommon,companyFacts};
  if(isCompanyQuestion(question,previous)){
    const response=businessResponse(input);
    if(response)return {...response,route:'本地岗位口答'};
  }
  const mixed=splitPracticeQuestion(question);
  if(mixed&&own){
    const second=technicalResponse({...input,question:mixed[2],previous:[]})||businessResponse({...input,question:mixed[2],previous:[]});
    if(second){
      const first=metricAsk.test(mixed[1])&&metricFields(mixed[1]).length?metricResponse(mixed[1],retrieved):projectResponse(mixed[1],retrieved);
      return reference((first?.answer||boundary)+'\n\n'+second.answer,[...(first?.items||[]),...second.items],'本地分项口答');
    }
  }
  if(/(?:是你|你.{0,6})(?:独立|亲自|主导|全权|一个人)|(?:你|你们).{0,16}(?:做到|提高到|达到).{0,10}[%％]/u.test(q)&&
    !retrieved.personalMetric&&!/契约|如何设计|怎么设计|权限|白名单/u.test(q)){
    const doc=retrieved.items.find(candidate),line=doc&&dutyLine(doc);
    return reference((line?'我能确认的是，'+line+'。':'')+'提问里的归属或数字还需要核实。我会对照分工记录和验收数据，把个人工作、团队成果与目标值分开说明。',line?[doc]:[],sourceLabel);
  }
  if((retrieved.personalMetric||own&&metricAsk.test(q)&&metricFields(q).length)&&!/(?:评估|评测).{0,15}性能/u.test(q)){
    if(/主导|独立完成|全权负责/u.test(q)&&/是否|吗|是不是|你有没有/u.test(q))
      return reference('我不能只凭这个问题确认个人主导权和效果数字。职责要查任务分工和交付记录，指标要查同一环境、同一批样本的原始结果。两项都核实后，才能判断哪些工作和效果能归到我个人。',[],sourceLabel);
    return metricResponse(question,retrieved);
  }
  if(own){
    const personal=projectResponse(question,retrieved);
    if(personal)return personal;
  }
  const restricted=/禁用|禁止|不能用|不允许|只允许|只用|只能|不得|不许|不要|不考虑|仅用|只读|离线|内网|不出域/u;
  const limits=restricted.test(q.replace(/只能走(?:这个|指定的?工具)/gu,''))||previous.some(p=>restricted.test(p.content)&&/^(?:那|再|怎么|如果再|为什么|它|这个|这种)/u.test(q));
  if(!own&&!retrieved.mixedScenario){
    const tech=technicalResponse(input);
    if(tech)return reference(tech.answer,tech.items);
  }
  if(!limits&&!registered){
    if(/(?:你们?|他[们俩]).{0,20}(?:团队|分工|几个人|具体做什么|工作是哪些|人员)|团队.{0,15}(?:几个人|分工)/u.test(q)){
      const doc=retrieved.items.find(candidate),line=doc&&dutyLine(doc);
      return reference((line?line+'。':'')+'具体人数和其他成员各自承担的工作，我还需要核实。我会对照迭代分工和交付记录，分清谁做设计、谁写实现、谁负责验收。',line?[doc]:[],sourceLabel);
    }
    if(/项目.{0,16}(?:也是|是不是|是一个).{0,10}(?:平台|智能体|agent)|项目.{0,8}多进来/u.test(q)&&/是吗|是吧|对吗/u.test(q))
      return reference('这个叫法和项目记录还不能直接对应。判断是不是多智能体，要看是否有多个承担独立目标、能分别决策和交接任务的执行单元。一个固定流程里的多个步骤不能单凭数量算成多个智能体。');
    const topic=principles.find(([test])=>test.test(q));
    if(topic){
      const evidence=implementation(q,retrieved);
      if(evidence)return reference('这个项目里能确认的是，'+evidence.fact+'。'+topic[1],[evidence.item],sourceLabel);
      const past=personalAsk.test(q)||/出现过|有(?:没有)?做过|你这边|你这个|用的|你是怎么|在你|调了|你分了|你现在是分|你这.{0,8}写的|做过吗|你是把|你做了/u.test(q);
      const claim=past&&!/重新|再做一次|赛道|反问|想了解|什么疑问|给一家|如果让你/u.test(q);
      return reference((claim?'实际做法还需要核实。':'')+topic[1]);
    }
  }
  if(!own&&!registered){
    const response=businessResponse(input);
    if(response)return {...response,route:'本地场景口答'};
  }
  if(!limits&&!registered&&own&&/(?:效果|性能|指标|准确率|质量).{0,18}(?:怎么|怎样|如何|有没有|做过).{0,12}(?:测试|评估|测|量化|验证|验收)|(?:怎么|如何|怎样).{0,8}(?:验证|测量|评估|测试|评测).{0,8}(?:效果|指标|质量)/u.test(q)){
    return reference('原项目的测试过程还需要核对，复测时我会把各环节和最终结果分开。固定一批带标准答案的独立样本，逐题记录中间结果和最终回答，把错例归到最早出错的步骤。再用同样的输入和负载比较改动前后的正确率、耗时和失败率。');
  }
  if(!limits&&!registered&&own&&(!retrieved.items.length||/你(?:负责|参与|主导|承担).{2,20}(?:吗|么|没有)/u.test(q))&&(dutyAsk.test(q)||/担任|你做过|你用过/u.test(q))){
    return reference('我还不能确认自己承担了这部分工作。要区分主导、参与和团队交付，我会拿任务分工、提交记录和验收结果逐项核对。能对应到本人操作的部分，我才会按自己的贡献来讲。',[],sourceLabel);
  }
  return null;
}
module.exports={practiceResponse,splitPracticeQuestion,projectResponse,metricResponse};
