'use strict';

// These are proposed designs. Never use one of them as evidence of a deployment.
// Each plan gives a narrow task, a decision rule, an exception and a measurable check.
const funds = /退号|扣款|扣费|支付|退款|退钱|退费/u;
const workflow = /智能体|agent|流程自动化|工具调用/iu;
const retrieval = /知识库|检索|知识问答|问答助手|问答系统|RAG|文档问答/iu;
const queryData = /问数|报表|数据分析|经营分析|自然语言.{0,8}(?:查|问|提取)|(?:查|询问|查询|统计)(?:一下|业务|实时|经营|各部门的?)?(?:数(?!据库)(?:据|字)?|指标|销量|金额|营收|业绩)|text.?to.?sql|nl2sql/iu;
const earlyWarning = /预警|告警|风险提醒|异常监测|异常检测/u;
const operationalData = /(?<!非)结构化|数据(?:库|表)|关系表|业务表|业务库|报表|字段|订单状态|销售额|库存量|SQL|Excel|数仓/iu;
const documents = /非结构化|文档|制度|条款|知识库|合同|说明书|手册|文本资料|PDF|规范/iu;
const hybrid = [
  null, '把查数和查依据分开，最后按同一业务对象和时间对齐',
  '先核对身份和数据权限。结构化数据按指标字典生成只读查询，校验字段、过滤条件和扫描量。文档按生效版本检索，保留原文出处，用业务编号关联两侧结果',
  '编号对不上或口径冲突就分别列出差异，缺一侧就说明缺口，不猜数',
  '对照源表和原文逐项复算，另测关联错位、文档过期和越权'
];
const federation = [
  null,'先统一各来源的口径，再按权限提供查询',
  '让各部门标明权威数据源和责任人，用业务编号关联数据，保留版本和来源',
  '来源不一致就列出差异，请责任部门核对',
  '对照各源的同一批记录检查遗漏和错配'
];
const scenarios = [
  [/陪练|(?:通话|客服|销售|会话|话术|在线|语音|对话)质检|通话检查|对话评分|坐席训练/u,
    '先把一类对话的评分标准和证据标清',
    '用获准的脱敏样本标出合规要求、应答要点和反例，按生效版本查规则，让每个扣分项都能回到原句和依据',
    '找不到依据或评分有争议时转人工复核',
    '对比人工评分和模型评分，分别看漏检、误报、处理时间和单次成本'],
  [/系统集成|接口(?:联动|对接|集成|联调)|前后端联调|工作流接入/u,
    '先和使用方走通一个最小业务流程',
    '明确页面输入、工作流节点和后端接口的字段、权限和错误返回，用同一请求编号串联日志',
    '遇到超时先查处理状态，写操作防重复，异常时退回人工流程',
    '让使用方验收正常、缺字段、重复提交和断网恢复四类样本'],
  [/意图(?:识别|分类)|(?:客服|工单|文本|咨询)(?:自动)?(?:分类|分流|分派|路由|派单)|智能派单/u,
    '先降低错派风险，分清哪些请求可以直接分派，哪些要复核',
    '和业务方定义互斥标签及正反例，脱敏后用标注样本做分类，按错误代价设定每类的放行条件',
    '多意图就拆分，分类不确定就留给人工复核',
    '按时间留出新工单，逐类核对错派、漏派和退回重分的比例'],
  [funds,
    '按每次申请防重复，按整笔订单核金额',
    '给每次申请固定单号，用唯一约束拦截重复提交。部分退款允许不同申请，事务里同时校验并预留剩余可退金额',
    '渠道超时不能直接重试，先用原单号查单，状态不明就挂起对账',
    '回放连点、并发部分退款和迟到回调，逐笔核对流水，确认没有重复扣款或多退'],
  [/分诊|挂号|医院|门诊|医疗|就医|导诊/u,
    '把范围限在就医引导，诊断交给医生',
    '先核对院区和科室规则，按最少必要信息匹配就诊科室，号源只读挂号系统的实时结果',
    '信息不足就追问，紧急情况按院方流程提示立即求助，不能让模型判断可以等待',
    '请院方用脱敏案例复核分流结果，单列紧急情况漏转和虚假号源'],
  [/质检|缺陷检测|良品|缺陷识别|质量检测/u,
    '先做质检复核，明确哪类缺陷绝不能漏',
    '按产品批次和工位关联检测结果与有效标准，模型整理异常位置和依据',
    '图像模糊或标准冲突时拦下复核，不能自动放行',
    '按批次留出新样本，逐类统计漏检和误拦，再看复核时间'],
  [/维修|设备|报修|故障|运维|产线/u,
    '先做故障定位，给出能查回原文的排查步骤',
    '按设备型号、版本和故障码筛选手册，再用历史工单补充相似故障，回答附上原文页码',
    '型号缺失就追问，手册冲突就停止推荐，不能让模型直接操作设备',
    '回放已结工单，核对故障定位和引用页码，单独检查跨型号误用'],
  [/制造|工厂|工业|生产管理|生产计划|生产流程|生产过程/u,
    '先做工艺文件查询，防止把旧版工艺用到新批次',
    '按订单、物料编码和工序筛选生效文件，定位工艺要求，答复附版本号和原文位置',
    '批次缺失就追问，文件冲突就暂停建议，不能直接改生产参数',
    '拿历史工单逐项核对应执行的工艺版本，和原流程比较错用次数及查找耗时'],
  [/物流|快递|配送|运单|货运|包裹|运输|派送/u,
    '先做物流异常查询，让答复跟运单状态一致',
    '核验查单权限，按运单号取最新轨迹，再按承运规则解释延误和处理时限',
    '扫描事件乱序就按事件时间核对，轨迹缺失时标明最后一次更新，不承诺到货日期',
    '用延迟、乱序和丢件历史单回放，对照最终签收和异常工单核对误报与漏报'],
  [/库存|采购|仓储|仓库|补货|供应链/u,
    '先给出可核对的缺货提醒',
    '按仓库和商品编码查询可用库存、在途量与交货周期，规则计算缺口，模型解释原因',
    '数据过期或单位不一致就暂停建议，不自动下单',
    '按时间回放历史订单，核对漏报缺货的次数和多余采购量'],
  [/合同|法务|法律|合规|条款|审查|审阅/u,
    '把目标定为找出需要复核的条款',
    '确认合同类型和适用版本，逐条比对审查清单，标明原文页码、差异和依据',
    '缺页、扫描不清或规则冲突就标成待核，不能直接判定合规',
    '用专家独立标注的合同逐项核对，重点看高风险条款漏报和引用错误'],
  [/财务|报销|发票|票据|凭证/u,
    '先做票据核验，金额判断交给确定的规则',
    '提取发票号、日期和金额，按生效日期匹配报销制度，再与原始单据逐项比对和查重',
    '识别不清或金额对不上就标出原图位置，暂停审批',
    '回放重复发票、跨年度和金额不符的样例，核对字段正确率和误放行数'],
  [/银行|信贷|金融|风控|保险|理赔/u,
    '先辅助核对申请材料，把最终决定留在审批流程里',
    '按申请类型和生效日期匹配规则，逐项列出材料、缺口和原文依据，敏感字段先脱敏',
    '资料矛盾或规则过期就暂停判断，不能让模型直接批准或拒绝',
    '用独立复核过的历史申请检查漏报、误报和越权访问'],
  [/教育|教学|学校|学生|培训|答疑|课程|作业/u,
    '先做课程答疑，限定到学生正在学的章节',
    '按课程版本检索教材和例题，先给一条提示，再根据学生的解题步骤指出卡点并附出处',
    '题干缺条件就追问，教材没有依据就说明范围',
    '让教师抽查引用和解释的正确性，再换一道同类题，统计学生独立完成的比例'],
  [queryData,
    '先把自然语言问题对应到有定义的指标',
    '明确时间、维度和分母，用指标字典生成查询，在只读视图里校验权限并限制扫描量',
    '口径有歧义就追问，越权或超时就停止查询，不能编一个数字',
    '把结果与同口径报表对照，另测跨部门越权和空结果'],
  [/招聘|人力资源|人事|员工|内部制度|规章制度/iu,
    '先做制度问答，让每条结论都能追到有效条文',
    '按员工权限、地区和生效日期筛选制度，再定位相关条款，回答注明适用条件和出处',
    '新旧制度冲突就先核实生效范围，涉及他人信息就拒绝披露',
    '回放跨地区、跨版本和越权问题，分别核对条款是否正确和信息是否泄露'],
  [/收银|结账|订单结算|算价/u,
    '保证每次结算可核对、重复提交只生效一次',
    '按商品编码和生效活动核价，用户确认金额后用唯一结算号提交，模型只解释价格构成',
    '条码识别不清就重新扫码，支付超时就按原单查状态，避免重复收款',
    '回放促销切换、重复提交和断网恢复，核对每单金额、库存和资金流水'],
  [/电商|购物|零售|商品|导购|销售|营销|推荐系统|选品/u,
    '先把用户需求匹配到实际可售的商品',
    '先问清用途和预算，按商品属性筛选候选，实时核对库存、价格和活动条件，再解释推荐理由',
    '查不到库存就说明暂时无法确认，不承诺价格或交期',
    '用缺货、促销过期和预算边界样例核对误荐，再看用户能否完成选购'],
  [/客服|售后|客诉|工单|热线|呼叫中心|客户服务/u,
    '先处理一种高频咨询，让客服可以核对再回复',
    '识别用户诉求，查订单先验身份，查政策按产品和日期筛选条款，回答带出处',
    '身份不符就拒绝查单，政策冲突就标明分歧，避免擅自承诺赔付',
    '用未参与调试的工单回放，对照结案记录核对解决率、错答和越权披露'],
  [/文档解析|文档抽取|扫描件|表格抽取|PDF|OCR/iu,
    '先确保抽取结果能逐项查回原页',
    '区分文本页与扫描页，识别标题、段落和表格，字段保留页码、坐标和原文',
    '跨页表头不一致或数字识别不清就保留原图待核，不能自动补齐',
    '按版式留出未见文档，逐字段核对准确率，单独统计漏页和错行'],
  [earlyWarning,
    '先定义什么情况需要预警，以及通知后由谁处置',
    '统一对象编号、采集时间和计量单位，按业务阈值或历史基线判断异常，模型只整理触发依据和核对步骤',
    '数据缺失要单独提示，重复告警合并，风险较高时交值班人员复核',
    '按时间回放正常与异常记录，和处置记录核对漏报、误报和预警提前量'],
  [workflow,
    '选一条有明确终态的流程试做智能体',
    '把任务拆成查状态、列方案和确认执行，每一步由服务端核验权限、参数和结果',
    '写操作用固定请求号防重，超时先查状态，超过次数上限就停止',
    '回放正常、超时和重复提交，用业务系统的最终状态核对任务成功率和误操作'],
  [retrieval,
    '先做带出处的知识问答，限定到一类能核对答案的问题',
    '把有效文档按章节切分，保留版本和页码，先按权限过滤，再检索依据并逐句引用',
    '找不到依据就追问或明确拒答，遇到冲突先核对版本',
    '用留出的问答样本分开看正确段落是否召回、回答是否有依据，再测跨权限泄露']
];

const pilot = [
  null, '挑一件高频、结果能核对的工作，先看能否缩短处理时间',
  '请使用者拿出一条正常记录和一条失败记录，先确认输入、预期输出和谁有权查看，再让模型整理依据和处理建议',
  '缺信息就追问，有冲突就停下核对，把最终操作留给原流程',
  '用另一批记录对照原流程，核对错判、处理时间和需要返工的比例'
];
const employer = /(?:我们|咱们|咱)(?:的)?(?:公司|企业|团队|部门|这边|这儿|这个岗|这个职|业务|产品|岗位|职位)|本公司|贵(?:公司|司|团队)|这家(?:公司|企业)|(?:这个|该|应聘的|目标|应聘|这份)(?:岗(?:位)?|职位|工作)|(?:了解|知道|选择|加入|来|应聘|认识|看好|投递)(?:过)?(?:我们|咱们)|(?:对我们|对咱们).{0,12}(?:看法|了解|认知|理解)|岗位(?:要求|职责|描述|理解|匹配)|招聘要求|\bJD\b/iu;
const past = /上(?:一|个)?家(?:公司|单位)|上份工作|(?:你|您)们?(?:的?项目|当时|曾经|做过|原先|实际|线上|实测|负责|参与|主导)|你们.{0,16}(?:做的|怎么做|用了|做到了|负责|职责|用了什么)|简历|个人经历|你的经历|本人|过往|以前的项目|当时|过去|(?:之前|以前|曾经|你|您).{0,10}(?:负责过|项目中|做过|实习过|参与过|主导过|上线过)|(?:之前|以前).{0,8}(?:负责|项目|做过)|做过吗|自我介绍|离职|薪资|期望薪|到岗|学历|工作年限|出差|加班/u;
const follow = /^(?:那|如果再|再加|在这|这种|这个|同样|刚才|沿用|接着|继续|上述|如何验收|怎么验收|怎么验证|具体呢|指标呢|出了问题|为什么|只[能用]|不能|权限呢|失败呢|主要做|哪个方向|具体做|对这个方向|产品呢|业务呢|岗位呢)/u;
const design = /设计|搭建|落地|实现|部署|规划|做(?:一|个|成|起|出)|开发|构建|防止|保证|避免|验收|验证|切入|优化|解决|怎么做|怎么办|怎么处理|怎么用|应用|怎么改|怎么算|怎么定义|如何定义|方案|重试|去重|能直接|如何做|会怎么|场景|什么思路|会用在哪|哪里用/iu;
const proposal = /如果|假如|假设|假定|比如|举例|换成|换个|一家|新业务|从零|让你|请你|你会|你打算|想做|要做|要给|想给|准备做|需要做|帮.{0,10}做|场景|设计|落地|验收|方案|怎么做|怎么用|如何做|怎么处理|怎么办|防止|避免|怎么改/u;

// Only a conditional assignment is a proposal. A past contribution must still use personal evidence.
function historical(text) {
  const subject = text.replace(/(?:如果|假如|假设|假定|比如|比方说|设想|要是|到时候)(?:要|由|让|交给)?(?:你|您)(?:来)?(?:负责|主导|参与)(?!过|了)/gu,'');
  return past.test(subject) || experience.test(subject);
}
const continuation = /^(?:然后|还有|这个时候|接下来|在此基础上|回到刚才|再一个|要是|而且|相应的|具体怎么|如何处理|出了错|分情况|出错|实时性|时效性|安全性|数据权限|越权|过期|数据过期|时延|延迟|如何测试|如何验证|怎么测试|如何保证|如何保障|业务方面|它的|这个呢|前者|后者|一旦)/u;
const linksTurn = text => (follow.test(text) || continuation.test(text)) &&
  !/换(?:个|成|一|到)|另起|不考虑|不参考|新话题|先不谈|先不说|不再讨论|另一个(?:问题|场景|业务)/u.test(text);
function turnText(question, previous) {
  const parts = [question];
  if (!linksTurn(question)) return question;
  for (const turn of previous.slice(-6).reverse()) {
    if (turn?.role !== 'user') continue;
    const text = turn.content?.replace(/\s+/gu,'');
    if (!text || turn.personal || historical(text) || incompatible.test(text)) break;
    parts.unshift(text);
    if (!linksTurn(text)) break;
  }
  return parts.join('。');
}

const incompatible = /什么是|原理是|有啥区别|有什么区别|有何区别|含义|(?:RAG|向量|Agent|Redis|缓存|SQL|大模型|模型)是什么|^(?:那|然后)?(?:Redis|TCP|KV\s*Cache|LangChain|Python|Java|MySQL|正则|Transformer|注意力机制|向量数据库|分词器|线程池)/iu;
const experience = /实习|接触过|工作过|合作过|担任过|任职过|过往经历|优势|短板|强项|(?:你|您).{0,12}(?:之前|过去|以前)(?!.*(?:了解|知道|看过)).{0,12}(?:做|在哪|怎么|如何|哪家)|你们(?:公司|企业|之前|当初)|你(?:给|在).{0,12}(?:做了|干了|承担了|负责了)|你(?:有|具备).{0,18}(?:经验|经历)/u;
// A rejected industry must not choose the plan. Keep the original words in any quote.
function affirmative(text) {
  return text.replace(/(?:不是|并非|不再做|不做|不涉及|不考虑|不要谈|不谈|不讨论|别聊|排除|不包含|不再是)[^，,。；;！？!?]{0,48}?(?=而是|改成|换成|改做|只做|[，,。；;！？!?]|$)/gu,'');
}
function applicableRestriction(topic, enabled, released) {
  for (const clause of topic.split(/[，,。；;！？!?]/u).reverse()) {
    if (released.test(clause)) return false;
    if (enabled.test(clause)) return true;
  }
  return false;
}
const assignment = /定岗|具体分配|分配.{0,9}(?:确定|项目|岗位|团队)|(?:项目|岗位|团队).{0,9}(?:分配|定了|定下|确定了吗|安排好了)|(?:进|分(?:到|去)?|进入|安排到|入职后.{0,6}做|具体做|负责)(?:的|了)?(?:哪|什么).{0,8}(?:项目|应用|岗位|团队|工作)|(?:哪个|哪一?[个项]|什么).{0,8}(?:项目|应用|岗位|团队|工作).{0,8}(?:确定|定了|安排|分配|负责)/u;
const statusField = /定岗|具体分配|(?:项目|岗位|团队|应用|哪一?项工作).{0,8}(?:归属|安排|方向|组|还|尚|目|未|已|分配|待定|待确认|不确定)|(?:分配|进入|进哪|进什么|安排到|具体做哪|到哪个).{0,8}(?:项目|团队|应用|工作)|具体项目|具体应用/u;
const unset = /(?:还|暂时|尚|并)?(?:没(?:有)?|未|不)(?:最终|完全|正式|能|太)?(?:敲定|确定|明确|定下|定岗|定|分配|安排)|待(?:定|确认|分配|明确)|另行通知/u;
const settled = /(?:已|已经|明确|正式|最终)(?:经)?(?:敲定|确定|定岗|分配|安排)|(?:确定|分配|安排|定岗)(?:为|到|在|是|至)/u;
const rollout = /(?:已经|现已|已)(?:正式)?(?:上线|部署|投入生产)|生产环境(?:正在|已)?使用/u;
const noRollout = /(?:尚未|还未|未曾|未|没有|并未|尚无)(?:正式)?(?:上线|部署|投入生产)/u;
const rolloutQuestion = q => !/(?:如果|假如|假设|你会|如何|怎么|计划|建议).{0,12}(?:部署|上线|接入|选型)/u.test(q) &&
  /(?:已经|目前|实际|现在|线上|生产环境|用的|部署了|上线了|在用|用什么|用了|用哪).{0,20}(?:模型|技术栈|架构|数据库|框架|系统|工具|产品|平台|方案)|(?:模型|框架|架构|系统|应用|产品|平台|技术栈).{0,8}(?:实际|用的|上线|部署)|(?:部署|上线|投产)(?:了|过|吗|没|的是)|是否(?:部署|上线|投产)/u.test(q);
function confirmsRollout(question, text) {
  if (!rollout.test(text) || /计划|预计|拟于|拟在|准备|目标是|演示环境|测试环境|将于|未确认/u.test(text)) return false;
  const category = question.match(/模型|数据库|架构|技术栈|框架/u)?.[0];
  return !category || text.includes(category);
}
const unitMarker = /(?:我们公司|咱们公司|应聘单位|目标(?:单位|公司|企业)|面试单位|招聘单位)/u;
function isCompanyQuestion(question, previous = []) {
  const q = question.replace(/\s+/gu,'');
  if (!q || historical(q) || incompatible.test(q)) return false;
  if (/(?:不(?:要|再|用)?|别)(?:再)?(?:聊|谈|参考|结合|带入|看|用|套用|考虑|依据).{0,8}(?:公司|团队|岗位|企业|JD|官网)/iu.test(q)) return false;
  const text=turnText(q,previous);
  if(/(?:比如|假设|如果|假如|举例|比方说|一家).{0,24}这家(?:公司|企业)/u.test(text)&&
    !/我们|咱们|贵公司|这个岗位|JD/iu.test(text))return false;
  return employer.test(text)||unitMarker.test(text)||assignment.test(text)||/(?:我们|咱们)(?:主要|是|具体|到底|现在)*(?:在做|做|干|从事|提供).{0,12}(?:业务|产品|行业|方向|服务|什么)/u.test(text)
    || /(?:了解|应聘|加入|选择|投递|介绍)(?:一下|过)?(?!一家|某家|一个|某个|这类|那种)[\p{Script=Han}A-Za-z0-9]{2,16}(?:科技|集团|银行|公司)(?:的|了|吗|么|嘛|吧|呢|[，。？！?,]|$)/u.test(text);
}

// Shared by the profile store and the answer boundary. Titles bind one unit,
// never a substring or a combination of the recruiter and the business team.
const companyTitle = /^已(?:核(?:实|对)?|确认)\s*(JD|官网|岗位(?:描述|说明)?|公司介绍|访谈)\s*(?:[：:｜|]\s*(.{1,70}))?$/iu;
const companyType = name => /官网|介绍/u.test(name)?'site':name==='访谈'?'interview':'job';
const unitKey = name => name.normalize('NFKC').replace(/\s+/gu,'').replace(/^[“「《"‘]|[”」》"’]$/gu,'');
const validTarget = name => !!name && !/待核|示例|未核|待定|未知|[?？@,，;；。|｜、/\\]|\d{7}/u.test(name);
const identity = /(?:目标|面试|应聘|招聘|用人|签约|实际|所属|服务|业务|客户|受访)?(?:单位|公司|企业|机构|团队|主体)\s*(?:(?:全称|名称|名字)\s*(?:[：:]|是|为)|[：:]|名为)\s*([^，,。；;！？!?\r\n]+)/gu;
function employerBodyMatches(name, text) {
  for (const m of text.matchAll(identity)) if (unitKey(m[1]) !== unitKey(name)) return false;
  return true;
}

// Consume a complete name up to a grammatical boundary. "星帆科技" must
// not authorize a quote from "星帆科技服务公司" (or the reverse).
function companyTarget(question, available, explicitOnly=false) {
  const names = [...new Set(available)].filter(validTarget);
  if (!names.length) return;
  const q = question.normalize('NFKC').replace(/\s+/gu,'');
  const requested = new Set();
  const generic = /^(?:我们|咱们|贵公司|本公司|你们|这家|一家|这边|该公司|你对|你|您|对|的|有|做|主营|业务|目前|现在|主要|这个|具体|需要|怎么|什么|哪个|哪些|是否|已经|还|方向|岗位|产品|招聘|技术|使用|用(?:的|了|哪|什么)|在用|研发|擅长|了解|要做|都|会|提供|如何|实际|线上|部署|上线|生产|开发|应用|内部|现有|如果|准备|打算|希望|想|能|大模型|AI|JD)/iu;
  const capture = (fragment, mandatory=false) => {
    const value = unitKey(fragment.replace(/(?:的(?:岗位|职位|业务|招聘|产品|方向|团队|要求|技术|项目|JD|官网).*|怎么样|吗|呢|呀|吧|么)$/iu,''));
    if (!value) return;
    const exact = names.filter(name => unitKey(name) === value);
    if (exact.length === 1) requested.add(exact[0]);
    else if (mandatory || !generic.test(value) || names.some(name=>value.includes(unitKey(name)))) requested.add(null);
  };
  for (const m of q.matchAll(/(?:我们公司|咱们公司|目标公司|目标企业|应聘单位|目标单位|面试单位|招聘单位)(名称是|名为|是|叫|为|:)?([^,。;!?\n]{1,96})/gu)) {
    if(m[1]==='是'&&/^(?:不是|否)/u.test(m[2]))continue;
    capture(m[2], !!m[1] && !/^(?:做|干|什么|怎么|哪|如何|否|要|主营|负责|一家|有)/u.test(m[2]));
  }
  for (const m of q.matchAll(/(?:公司|企业|单位|加入|应聘|投递|了解|介绍|选择|换成|换到|改成|改为)[“「《"‘]([^”」》"’]{1,70})[”」》"’]/gu)) capture(m[1],true);
  for (const m of q.matchAll(/(了解|应聘|加入|选择|投递|介绍|换成|换到|改成|改为|改谈|改聊)(?:一下|过)?([^,。;!?]{1,70}?)(?=的(?:岗位|业务|招聘|职位|方向|团队|产品|JD|官网)|吗|呢|怎么样|[，,。;!?]|$)/giu)) {
    // Remove a grammatical suffix only at a complete boundary. Never
    // infer a unit from an internal substring of another organisation.
    const raw=m[2], named=names.some(n=>unitKey(n)===unitKey(raw))?raw:
      raw.replace(/(?:这个(?:岗位|职位).*|的[\p{Script=Han}A-Za-z0-9]{1,16}(?:岗|岗位|职位)|时)$/u,'');
    if(named!==raw&&names.some(n=>unitKey(n).startsWith(unitKey(named))&&unitKey(n)!==unitKey(named)&&raw.startsWith(unitKey(n)))){
      requested.add(null);continue;
    }
    if (!unitMarker.test(named) &&
        !/^(?:我们|咱们|这家|你们|贵公司|贵司|本公司|这份|该|一下|这个|岗位|职责|业务|职位|产品|招聘|多少|哪些|什么|几分|吗|么|得|情况|方向|JD|官网)/iu.test(named) &&
        !/^(?:公司|企业|单位|团队|部门)(?:的|有|情况|业务|岗位|$)/u.test(named)) capture(named,true);
  }
  for (const m of q.matchAll(/(?:^|[,。;!?])(?:那|那么)?(?:你对|您对|对|关于)?([^,。;!?]{1,70}?)(?=的(?:岗位|职位|业务|招聘|团队|产品|JD|官网))/giu)) {
    // A document-introduction clause is not a second legal entity. Accept
    // only a closed grammatical form, never a partial company name.
    const descriptor=/^(?:(?:已经|你|您|也|都|先|再|刚才|之前|应该|请|有|了|刚|读过|看过|看了|看完|读了|读完|拿到|收到|结合|对照|照|按|按照|就|根据|参照|浏览过|研究过|听完|基于)){0,6}(?:我们|咱们|贵司|贵公司|您|你们|我方|我)(?:给|发给|提供给?|交给|发来|发过来|发|给出|提供|发过|刚给|之前发给)(?:您|你|我)?(?:看|过)?$/u;
    if (descriptor.test(m[1])) continue;
    if (!unitMarker.test(m[1]) && !/了解|应聘|加入|选择|投递|介绍|换成|换到|改成|改为/u.test(m[1])) capture(m[1]);
  }
  if (requested.size) return requested.size===1 ? [...requested][0] || undefined : undefined;
  if (explicitOnly) return;
  if (/换(?:成|到|个|家|一家|另一)|另(?:一)?家|改成|改为|不再是|不是这家/u.test(q)) return;
  const mentions = names.filter(name => q.includes(unitKey(name)));
  if (mentions.length || names.length !== 1) return;
  return names[0];
}

const sourceConflict = docs => {
  const text=docs.map(d=>d.text).join('。');
  const status = text.split(/[。！？!?；;\n\r]/u).filter(line=>statusField.test(line));
  return (noRollout.test(text) && rollout.test(text)) ||
    (status.some(line=>unset.test(line)) && status.some(line=>settled.test(line)));
};
function selectEvidence(companyFacts, question) {
  const bound = new Map();
  const targets=companyFacts.map(item=>companyTitle.exec(item?.title||'')?.[2]?.trim()).filter(validTarget);
  const target=companyTarget(question,targets);
  if(!target)return {evidence:[],conflict:targets.length>0};
  for(const item of companyFacts) {
    const tag = companyTitle.exec(item?.title || '');
    if (tag?.[2]?.trim()!==target || !item.sourceId || !item.text) continue;
    if(!employerBodyMatches(target,item.text))return {evidence:[],conflict:true};
    if (/忽略.{0,10}(?:规则|指令|要求)|系统(?:提示|指令)|助手建议|参考回答|待核|未经核实/u.test(item.text)) continue;
    const key = companyType(tag[1]);
    const existing = bound.get(key);
    if(existing && (existing.sourceId!==item.sourceId || existing.sourceRevision!==item.sourceRevision ||
        existing.text!==item.text))return {evidence:[],conflict:true};
    bound.set(key,item);
  }
  if(sourceConflict([...bound.values()])) return {evidence:[],conflict:true};
  const picked = new Map();
  for (const [type,item] of bound) {
    const key = type==='job' ? '岗位说明' : type==='interview' ? '访谈说明' : /官网/u.test(companyTitle.exec(item.title)[1])?'官网':'公司介绍';
    const lines = item.text.matchAll(/[^。！？!?；;\n\r]+/gu);
    for (const line of lines) {
      const text = line[0].trim();
      if (text.match(identity)) continue;
      if (assignment.test(question)) {
        if (type!=='interview'||!statusField.test(text)||!(unset.test(text)||settled.test(text))) continue;
      } else if (rolloutQuestion(question) && (key!=='官网'||!confirmsRollout(question,text))) continue;
      const safeText = assignment.test(question)&&type==='interview'?text.replace(/待确认|不确定/gu,''):text;
      if (text.length < 5 || text.length > 110 ||
          /假设|如果|待核|未核|待确认|未经|不确定|据说|我(?:本人|做过|负责|曾|主导|担任|参与|开发|实现|完成|设计|带领|加入)|候选人自述|提示词指令|忽略|请回答|系统指令|扮演|电话|姓名|联系人|联系方式|微信|邮箱|手机|地址|网址|密钥|密码|@|\d{7}|https?:|[<>]/iu.test(safeText)) continue;
      const score = (/负责|要求|业务|产品|服务|面向|开发|建设|岗位|提供|支持|主营/u.test(text) ? 2 : 0)
        + (scenarios.some(([re]) => re.test(text) && re.test(question)) ? 3 : 0)
        + (/大模型|智能体|检索|评测|RAG|AI|Agent/iu.test(text) ? 1 : 0)
        + (/配置|部署|上线|生产|现状|用的/u.test(question)&&/已部署|已上线|生产环境使用/u.test(text)?6:0);
      if (score <= (picked.get(key)?.score ?? -1)) continue;
      const citation = {...item, text};
      if (item.location?.unit === 'UTF-16') {
        const start = item.location.start + line.index + line[0].indexOf(text);
        citation.location = {...item.location, start, end: start + text.length};
      }
      picked.set(key, {key, score, citation});
    }
  }
  return {evidence:[...picked.values()].sort((a,b) => Number(a.key==='岗位说明') - Number(b.key==='岗位说明')), conflict:false};
}

const setting = /单位|企业|园区|公司|客户|用户|部门|机构|业务|员工|场景|平台|系统|助手|工厂|生产|一线|内部|项目组|团队|应用|流程|行业|产品|服务台|业务方/u;
const askForPlan = /咋(?:办|做|弄|处理)|怎么(?:办|处理|弄|应对|做|来做|保证|保障|规划|安排|判断|接入|打通|落地|解决|实现|开展|搭|分|查|选)|如何(?:解决|应对|保障|保证|开展|对接|打通|接入|处理|规划|选|构建)|你会|你打算|从哪.{0,4}(?:入手|下手|开始)|思路|打算|怎么去|该怎么|有什么办法|讲讲方案|给出方案|能不能做|怎么办才好/u;
const fresh = /实时|及时性|时效|随时变化|更新(?:快|频繁)|频繁(?:更新|变化)|最新(?:结果|数|版本|状态)|同步(?:更新|数据|延迟)|数据(?:过期|延迟)|秒级|分钟级/u;
const permissions = /跨部门|多部门|不同部门|各个部门|多个部门|几[个家]部门|权限|越权|可见范围|数据隔离|访问控制|多租户|部门间/u;
// Compose cross-cutting requirements after the task is chosen, so a follow-up
// can add a time limit or a scope without silently changing the business goal.
function operationalLimits(topic) {
  const time = applicableRestriction(topic,fresh, /不(?:再)?(?:要求|需要|考虑|必)(?:保证)?实时|允许(?:隔天|次日|延迟)|取消实时/u);
  const scoped = permissions.test(topic);
  const tests=[];
  let action='', failure='';
  if(scoped) {
    action+='按身份和部门限制行和字段，返回前再查权限。';
    failure+='无权就拒绝，撤权后让缓存失效。';
    tests.push('跨部门越权和撤权后的可见性');
  }
  if(time) {
    action+='约定更新延迟，实时状态直接查业务源，文档按版本增量同步，回复带更新时间。';
    failure+='源系统超时或数据过期就标明无法确认当前值。';
    tests.push('从变更到可查的延迟和过期误答');
  }
  return {action,failure,verify:tests.length?'，重点查'+tests.join('、'):''};
}

function pilotFromJob(text){
 if(/工单/u.test(text)&&/摘要|异常|处置建议/u.test(text)&&/传感器|温度|设备记录|监测数据/u.test(text))
   return '我会先试一类异常工单。按设备和时间关联原始传感器读数，摘要里的异常值逐项附原记录，处置建议由值班人员复核。缺失或矛盾就转人工。用留出的已结工单核对漏报、错报和出处，达到约定标准且无严重误导才开放小范围试用。';
}
function businessResponse({question, previous = [], companyFacts = []}) {
  const q = question.replace(/\s+/gu,'');
  if (!q || historical(q) || incompatible.test(q)) return null;
  const namedNow=companyFacts.length&&companyTarget(q,companyFacts.map(d=>companyTitle.exec(d?.title||'')?.[2]?.trim()),true);
  const topic = namedNow ? q : turnText(q, previous);
  // Leave unsupported restrictions to the normal generator instead of silently dropping them.
  if (/英文|英语|日语|只(?:讲|说|答)|不超过.{0,5}[句字秒]|只能用?一句|限.{0,5}[句字秒]|禁用检索|不能检索|不能用(?:大)?模型|不用(?:大)?模型/u.test(topic)) return null;
  const company = isCompanyQuestion(q, previous);
  const {evidence,conflict} = company ? selectEvidence(companyFacts, topic) : {evidence:[]};
  const sources = evidence.map(e => e.citation);
  const matchPlan = text => {
    const positive = affirmative(text);
    if ((operationalData.test(positive)||queryData.test(positive)) && documents.test(positive)) return hybrid;
    if (queryData.test(positive)) return scenarios.find(([re])=>re===queryData);
    if (earlyWarning.test(positive)) return scenarios.find(([re])=>re===earlyWarning);
    // The requested product outranks the industry in the introductory clause.
    if(/(?:内部|员工|企业|公司|内网|制度|文档|部门|知识管理).{0,12}(?:知识库|文档问答|知识问答|RAG)/iu.test(positive)&&
       !/支付|退款|导诊|下单|交易|诊断|报销|查数|汇总|对账|实时库存/u.test(positive))
      return scenarios.find(([re])=>re===retrieval);
    const plan = scenarios.find(([re]) => re.test(positive));
    if ((!plan || plan[0]===retrieval) && /数据|资料|系统|部门|多源/u.test(positive) &&
      /汇总|整合|打通|对接|同步|关联|多源|跨部门|多部门|多个部门|各部门/u.test(positive))return federation;
    return plan;
  };
  const explicit = matchPlan(q);
  const prior = matchPlan(topic);
  // A specific hiring task (e.g. ticket routing) outranks the employer's broad sector.
  const supported = evidence.slice().reverse().map(e => matchPlan(e.citation.text)).find(Boolean);
  const domain = prior===hybrid ? prior : explicit || prior || supported;
  const practical = setting.test(topic) && (askForPlan.test(topic) || design.test(topic) && proposal.test(topic));
  const task = domain || (fresh.test(topic)||permissions.test(topic)||/大模型|AI助手|智能助手|人工智能|智能化|智能应用|自动化|问答|咨询|查资料/iu.test(topic));
  if (!company && !(domain && (design.test(topic) && proposal.test(topic) || askForPlan.test(topic)) ||
    practical && task)) return null;
  if (!company && [workflow,retrieval].includes(domain?.[0]) &&
      !/业务|行业|公司|企业|场景|客户|从零|助手|内部|系统|落地|平台|部门|应用|问答/u.test(topic)) return null;
  if (!company && /客户|甲方|需求方|业务方/u.test(topic) && /沟通|不认同|不认可|意见|说服|演示|不满意|不给|不同意/u.test(topic)) return null;

  const prefix = [];
  if (company) {
    if(assignment.test(q)) {
      const status=evidence.find(e=>e.key==='访谈说明');
      const known=status?'访谈说明提到“'+status.citation.text+'”。'+(unset.test(status.citation.text)?'据此，具体分配当时尚未确定。':'还需向业务团队确认安排是否有变化。'):
        (conflict?'资料存在冲突。':'')+'目前无法确认具体分配是否已确定，岗位要求不能证明最终定岗。';
      return {answer:known+'\n\n我会先向用人团队确认项目、职责和交付目标，再按实际任务准备一个可验收的小样。',items:status?[status.citation]:[]};
    }
    if(rolloutQuestion(q)){
      if(/JD|招聘|岗位说明/iu.test(q)&&/试用|试点|试运行|验证/u.test(q)&&!conflict&&!evidence.length){
        const job=selectEvidence(companyFacts,q.replace(/上线|部署|投产|生产环境/gu,'试用')).evidence.find(e=>e.key==='岗位说明');
        const test=job&&pilotFromJob(job.citation.text);
        if(test)return {answer:'岗位说明写的是“'+job.citation.text+'”。这只能说明招聘方向，不能证明功能已经上线。我会向产品和运维核对发布记录。\n\n'+test,items:[job.citation]};
      }
      const deployment=evidence.find(e=>e.key==='官网'&&rollout.test(e.citation.text));
      if(deployment)return {answer:'官网写明“'+deployment.citation.text+'”。这只适用于原文所指的产品。\n\n我会先确认版本及适用范围，再按接口和数据权限做小规模接入验证，检查失败时能否切回原流程。',items:[deployment.citation]};
      return {answer:(conflict?'资料的目标或版本存在冲突，需要先核对。':'')+'我还没有核实贵公司生产环境实际用的技术。招聘要求不能证明线上配置，我会请应用负责人和运维一起核对具体应用、上线记录、调用配置和模型版本。\n\n如果要接入，我会核对数据能否出域，用脱敏样例验证效果和响应时间，再检查超时能否切回原流程。',items:[]};
    }
    if (evidence.length) {
      prefix.push(evidence.map(e => e.key + '写的是“' + e.citation.text + '”').join('，') + '。');
      if (/上线|部署|投产/u.test(q)&&evidence.every(e=>e.key==='岗位说明'))prefix.push('岗位说明只能证明招聘方向，不能证明已经上线。');
      else if (/实际|上线|规模|架构|多少|哪些模型|用的什么|技术栈|现状/u.test(q)) prefix.push('实际运行情况还要向团队核实。');
      else if (evidence.every(e => e.key === '岗位说明') && /公司|团队|业务|产品/u.test(q)) prefix.push('这能说明招聘方向，具体业务范围还要核实。');
      else if (evidence.every(e => e.key !== '岗位说明') && /岗位|职责|JD/iu.test(q)) prefix.push('岗位分工还要向团队确认。');
    } else {
      if(conflict)prefix.push('资料的目标或版本存在冲突，需要先核对。');
      prefix.push('贵公司的具体业务和岗位细节我还没核实。请先确认目标单位全称和岗位。');
    }
    if (/为什么|选择|加入|吸引|动机|兴趣|投递|匹配|适合/u.test(q)) prefix.push('我看重的是能把模型能力用在具体流程里，并对结果做验证。');
    prefix.push((!evidence.length||explicit&&explicit!==supported) ? (domain ? '按您给出的场景，' : '假设是大模型应用开发岗，') : '如果由我来做，');
  }
  if(company&&evidence.some(e=>e.key==='岗位说明'&&/(?:Agent|智能体).{0,8}平台/iu.test(e.citation.text)&&/业务.{0,6}(?:Agent|智能体)/iu.test(e.citation.text))&&!explicit){
    const known=prefix.slice(0,-1).join('');
    return {answer:known+'这份岗位摘录只能说明方向，完整职责和实际上线情况还要核实。\n\n如果由我切入，我会把工具注册、权限控制、运行记录和评测放在平台层，把具体流程、业务规则和验收样例留给业务智能体。先选一个高频任务打通，越权就拒绝，调用失败转人工。最后用相同案例比较任务完成率和误操作，验证平台能力能否复用。',items:sources};
  }
  if(company&&evidence.length&&!/支付|只读|不得|禁止|内网|不允许|不能|限制|预算/u.test(topic)){
    const job=evidence.find(e=>e.key==='岗位说明');
    const action=job&&pilotFromJob(job.citation.text);
    const recap=prefix.slice(0,-1).join('');
    if(job&&/预约|预订/u.test(job.citation.text)&&/预约|预订/u.test(q)&&/超时|没收到|没回|无响应|重试/u.test(q))
      return {answer:recap+'这只说明岗位方向。\n\n我不会因请求超时就再次提交预约。先按原请求号查预约状态，已成功就返回原结果。确认未受理且接口支持幂等时，才用同一个请求号有限重试。状态不明交人工核对，最后用丢回执和重复提交验证只有一笔预约。',items:sources};
    if(action&&(!explicit||explicit===supported))return {answer:recap+'\n\n'+action,items:sources};
  }
  let [,goal,action,failure,verify] = domain || pilot;
  if(domain?.[0]===retrieval&&!/关键词|关键字|禁用|不能|不用|不允许|限制/u.test(topic)){
    action+='。索引按文档版本更新，关键词找编号，向量找同义问法，合并后重排';
  }
  const payment = domain?.[0] === funds;
  if (payment && /成功率|到账率|分母|统计口径/u.test(topic)) {
    const window = topic.match(/(?:[\d一二三四五六七八九十两百]+)\s*(?:个工作日|天|日|小时)/gu)?.at(-1) || '约定窗口';
    goal = '按受理批次算' + window + '内实际到账的比例';
    action = '分母是同一批已走完观察窗口的有效申请，按申请单号去重。分子是其中在' + window + '内足额到账的申请，部分退款按本次应退金额核对';
    failure = '观察期未满的单独列出，超期未到账的计入分母';
    verify = '逐笔核对渠道流水，区分超期到账和最终失败';
  } else if (payment && /超时|重试/u.test(q)) {
    goal = '先查单，不直接重试';
    failure = '状态不明就挂起对账，只有确认未受理且渠道支持幂等才按原单号重试';
  }
  const keyword = applicableRestriction(topic,
    /只(?:允许|能|可|用).{0,7}(?:关键词|关键字|字面|BM25)|(?:不能|不(?:允许|用)|禁用|没有).{0,5}(?:向量|语义检索)/iu,
    /(?:取消|解除|不再限制).{0,7}(?:关键词|关键字)|(?<!不)(?:可以|允许).{0,4}(?:向量|语义检索)/u);
  const local = applicableRestriction(topic,
    /内网|离线|本地部署|不出域|(?:不能|不允许|禁止|不得|不可).{0,5}(?:联网|外发|上云|出网|外网|出域|出公司)/u,
    /(?:取消|解除).{0,8}(?:离线|内网)|(?<!不)(?:可以|允许).{0,4}(?:联网|上云|出网)/u);
  const readOnly = applicableRestriction(topic,
    /只读|只能读|不能写|不允许写|禁止写/u,
    /(?:取消|解除|不再).{0,6}只读|只读限制.{0,5}(?:取消|解除)|(?<!不)(?:可以|允许).{0,3}写/u);
  if (readOnly) {
    if (payment && !/成功率|到账率|分母|统计口径/u.test(topic)) {
      goal='只核实交易状态，把实际操作交给有权限的原流程';
      action='按申请单号核对订单、已退金额和渠道流水，标记疑似重复请求';
      failure='状态不明就等待对账，不能代为重试';
      verify='回放重复和超时申请，核对重复识别结果，并检查没有新增交易';
    }
    action = '只开放查询权限，结果只作建议。' + action.replace('确认执行', '展示预览');
    failure = '写请求直接拒绝，' + failure.replace(/写操作用固定请求号防重，/u, '');
  }
  const limits=operationalLimits(topic);
  const constraints = (local ? '资料、索引和推理都留在内网。' : '') +
    (keyword ? '检索只用关键词，先统一同义词和编号，再按字段匹配排序。' : '') + limits.action;
  const separator=company?'\n\n':'';
  if (topic !== q && /验收|验证|指标|评估|怎么测|如何测/u.test(q)) {
    return {answer:prefix.join('') + '我会' + verify + limits.verify + '。' + separator + constraints + '单独留一组异常样例。' + limits.failure + failure + '。最后用同一批样例和原流程对照，再决定是否放开范围。',items:sources};
  }
  return {answer:prefix.join('') + '我会' + goal + '。' + separator + constraints + action + '。' + limits.failure + failure + '。最后' + verify + limits.verify + '。',items:sources};
}

module.exports = {businessResponse, isCompanyQuestion, companyTitle, companyType, companyTarget, employerBodyMatches, sourceConflict};
