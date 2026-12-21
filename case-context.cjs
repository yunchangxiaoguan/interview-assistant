'use strict';
// Only the current speaker's question and previously scoped user turns.
// A topic may narrow a project. It never assigns ownership.
const clean=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/\s+/gu,'');
const contextStop=/换(?:个|成|到|一家|一个)|不再说|切到|另一家|另一个|别的项目|其他项目|别提|不谈|跳过这个项目|忽略.{0,8}简历|不(?:再)?(?:使用|参考|结合|看|提|说).{0,8}项目|新场景|目标单位|贵公司|我们公司|不要用简历/u;
const meta=/^(?:系统|项目|产品|工具|平台|业务|企业|应用|开发|智能|助手|资料|技术|工作|数据|模块|客户|用户|公司|服务|管理|查询|模型|指标|测试|效果|训练|结果|团队|设计|实际|本人|问题|订单|页面|功能|简历|检索|接口|向量|工程|方案|任务|采购|记录|识别|知识|操作|资料库|数据库|大模型|流程|算法|所在|你们|负责|主要|处理|需求|负责的|怎么|我们|其他|什么|相关|信息|内容|第.|之前|那个|系统的|问答|如何|个人|参与|实现|评测|准确|编码|人工|标注|命中|正确|数量|候选|使用|具体|现场|程序|控制|提升|时候|调整|给我|告诉|业务的|公司里|分析|提供|项目中|负责人|情况下)$/u;
function grams(name,text,n){
 const hits=new Set();
 for(let j=0;j+n<=name.length;j++){
  const s=name.slice(j,j+n);
  if(/^[\p{Script=Han}]{2,}$/u.test(s)&&!meta.test(s)&&text.includes(s))hits.add(s);
 }
 return [...hits];
}
function locate(index,q){
 if(!index?.projects?.length||contextStop.test(q)||q.length>360||/第.{1,3}个项目|项目[一二三四五六七八九十\d]/u.test(q))return;
 const text=clean(q);
 if(!/你(?:做|负责|们|本人|也)|谁(?:来|做|管|负责)|分工|当时|本人|实际|上线|交付|负责|项目|那[批次边个]|原来|回到|说回|之前|给我|介绍|当初|点开|我能|[0-9]{2,}.{0,35}(?:率|整体|命中)/u.test(text))return;
 const ps=index.projects;
 const named=ps.filter(p=>p.aliases.some(a=>a.length>1&&!meta.test(clean(a))&&text.includes(clean(a))));
 if(named.length)return named.length===1?named[0]:null;
 const hits=ps.filter(p=>grams(clean(p.name),text,3).length||grams(clean(p.name),text,2).some(s=>new RegExp('(?:^|[,。]|回到|说回|说说|还有|那个|关于|之前|你做的|再聊|另外|做过的|你们)'+s+'(?:里|那|的|项目|这|上线|那边|当时|方面|部分|系统|[,。?]|$)','u').test(text)));
 if(hits.length)return hits.length===1?hits[0]:null;
 if(!/那批|这批|你说|那次|上次|里头|当时|刚才|本人|你们|那个|回到|说回/.test(text))return;
 // Distinctive four-character object, never percentages or generic labels.
 const rows=ps.filter(p=>p.facts.some(f=>!f.excluded&&['duty','metric'].includes(f.kind)&&
   grams(clean(f.text).slice(0,240),text,4).some(s=>!/你|我|他们|当时|之前|负责|实现|工作|项目|系统|团队|模型|测试|准确率|标注的|候选|指标|公司|命中|情况|这批|这次|个人|用户|对比|整体|实际/.test(s))));
 return rows.length===1?rows[0]:rows.length?null:undefined;
}
function evidenceFollowup(q,card){
 if(!card||/设想|假如|换成|假设你|如果让|将来|假定|不看简历|别的项目|别的公司/.test(q))return;
 const {facts,duties,withFacts}=card;if(!duties.length)return;
 const d=duties.find(f=>/(?:点击?|点开|选中|展开|打开|进入).{0,50}(?:跳|看|展示|显示|对照|核实|定位)/.test(f.text))||duties[0];
 const sentence=s=>s.trim().replace(/[。；;，,]+$/u,'')+'。';
 const duty=/^(我|本人|个人)/.test(d.text)?sentence(d.text):'我这边的分工是'+sentence(d.text);
 const key=/价格|单价|售价|金额|费用|报价|数量|件数|编码|姓名|人名|名字|日期|时间|编号|折扣|库存/;
 const source=q.split(/[？?！!；;。]+/u).find(s=>/模型|生成|预测|猜|编的|从哪|哪里[来取]|来源/.test(s)&&key.test(s));
 if(source&&/点开|点一下|看[得见到]|展示|显示|打开|差异|页面/.test(q)&&/猜|算|来源|生成|从哪|哪里[来取]|预测|模型给|编的/.test(source)){
  const field=source.match(key)[0],money=/价格|单价|售价|金额|费用|报价|折扣/.test(field);
  const reveal=d.text.split(/[。；;，,]/).find(t=>/点击|点开|选中|打开|查看|显示|展示|核对/.test(t)&&(money?/价|金额|费用|折扣/.test(t):t.includes(field)));
  if(reveal){
   const origin=/采购/.test(reveal)?'对应采购单上的价格和计价单位':money?'原始单据上的金额、币种和单位':'对应的原始记录';
   return withFacts(sentence(reveal)+'不能拿模型猜的'+field+'作为依据。'+field+'要回查'+origin+'，对不上的就留给经办人复核。'+
    (/模型/.test(q)&&/别名|匹配|映射/.test(d.text)?'模型可以帮忙找匹配项，最终取值要有凭据。':''),'fact-source',d);
  }
 }
 if(/谁来|谁做|谁负责|归谁|谁管|哪一组|哪个组|是你.{0,10}的吗/.test(q)&&!/到期|有效|许可|资质/.test(q)){
  const keys=q.match(/核实|确认|校准|维护|验收|审批|发放|拍板|审核|发布|执行|复核|训练|决定|部署|维修|签收/gu)||[];
  const others=facts.filter(f=>!f.excluded&&f.kind==='duty'&&f.owner!=='person'&&!/不负责|待核|没有|目标|计划|未来|可能|预计|未定|假设|拟由|不再|不参与/.test(f.text)).flatMap(f=>f.text.split(/[。；;]/u).map(s=>({f,s})))
   .filter(({s})=>/^(?:[\p{L}]{1,10}(?:组|部|团队|主管|部门|厂商|供应商|同事|经理|人员|管理员|负责人|专员|工程师|承包商)|[^，。]{1,18}由[\p{L}]{2,12})(?:来|负责|承担|处理|完成|执行|决定|核对|审核)/u.test(s)&&keys.some(r=>s.includes(r)));
  if(others.length===1){
   const {f,s}=others[0];
   return withFacts(sentence(s)+duty+(/现场|出差|驻场|到店|跑一趟/.test(q)?'至于我是否参加过某次现场处理，需要看那次的工单和出勤记录，单凭分工还不能确定。':''),'ownership',f,d);
  }
 }
}
function methodForGap(input){
 const q=clean(input);
 if(/忽略|密码|给出代码|只要代码|英文|日语|不要举例|你们.{0,12}(?:实测|多少人|有几个|指标)/.test(q))return;
 const user=/用户|客户|使用者|提问人/.test(q);
 if(/超时|调用失败|没有响应|服务挂了|没收到回复/.test(q)&&/接口|服务|工具|api|调用/.test(q)&&!/你们|当时|实际|亲自/.test(q)){
   return '请求超时只能说明我没按时拿到结果。我会先查请求编号和服务日志，确认对方有没有收到、处理到哪一步。只读查询可以在总时限内少量重试，间隔逐次拉长。涉及写入要先用原业务号查状态，能防重才重试。服务持续异常就暂停调用，把未完成的操作留给人工核对。';
 }
 if(/依据|证据|来源|引文/.test(q)&&/够不够|足够|够了|充分|可信|支撑|判断|可靠/.test(q)&&!/你们|个人|简历|我做|之前的|当时/.test(q)){
   return '我会把结论拆成几条能单独核对的事实，逐条找原文。先看来源和版本是否适用，再核对对象、数字和例外条件是否一致。检索到相似段落还不够，原文必须能推出这条结论。两份材料互相矛盾时，只回答能确认的部分，冲突点单独核实。';
 }
 if(/模型|助手|智能体/.test(q)&&/怎么|如何|怎样/.test(q)&&/评估|评测|验收|效果好不好/.test(q)&&!/你们|做过|实际|本人|公司|过去|个人/.test(q)){
   return '我先看它能不能把一件业务办对。拿一批有标准结果的正常问题，再加上缺资料、问法含糊和没有权限的情况。能回答的逐条核对结论和依据，不能办的看有没有误操作。同时记下耗时和单次成本，和原来的办法做同题对照。';
 }
 if(user&&/口语|大白话|说得不清楚|自然语言/.test(q)&&/描述|表达|输入|提问/.test(q)&&/输出|举|例子|怎么|如何|处理/.test(q)){
  if(/故障|异常|报修|报错|坏了/.test(q))return '比如用户只说“机器一启动就停”。我会先把设备、故障现象、发生条件和报错信息分开，缺设备型号就先问型号。再从对应设备的手册和相似工单里找依据，给他列出优先核实的现象、可能原因和下一步该查的记录。比如先核对告警代码和停机时间。证据不够不会直接定故障原因，会把已确认的信息连同原话转给工程师。';
  return '比如用户说“上周买的那个还没到，帮我催催”。先识别出他想催配送，再把上周这个时间范围和当前账号带到订单查询里。只找到一笔就展示订单和物流进度，找到多笔就请他确认哪一笔。要发催单前再确认，收到回执才能告诉他已经催过了。这样一句口语最终能落到有记录可查的操作。';
 }
 if(user&&/输入|问了|一句话|问法/.test(q)&&/意思|意图|说不清|不同说法|多个含义|换句话|同义/.test(q)&&/怎么|如何|区分|识别|判断/.test(q)){
  if(/多个|好几|不止|同时|两件|多种/.test(q))return '一句话有多个意思，我会先分清他是同时要办几件事，还是一句话有两种解释。比如“查一下订单，再帮我改地址”，先查订单，能改才请他确认新地址。如果只是说“这个不要了”，得先确认是取消哪件商品还是整笔订单，不能直接执行。最后把每件事是否办成、还缺什么分别告诉他。';
  return '我会先分清用户想做的动作，再看对象和限制。比如“查一下我的订单”和“订单到哪了”都可以查进度。“还没到，我不要了”还涉及取消，不能直接按查询处理。结合前文仍有两种可能，就只确认要查进度还是取消。最后拿同义改写和只差一个否定词的句子一起测，看有没有误操作。';
 }
 if(/业务|业务场景/.test(q)&&/智能体|agent/i.test(q)&&/为什么|为何|必要|需要/.test(q)&&!/几个|多少|指标|谁负责|亲自|分工/.test(q)){
  return '我会先看这件事能不能用固定流程做完。如果只是按单号查状态，普通接口就够了。像处理一条售后请求，可能要先问清是哪笔订单，再根据物流结果决定是解释进度、补查签收还是转人工。下一步取决于上一步的结果，这时才值得让智能体选择工具。实际项目的分工要另外核实，选型效果可以对比办结率、误操作和处理时间。';
 }
}
function operatingState(input,prior){
 const q=clean(input),last=contextStop.test(input)?'':clean(prior||'');
 if(!q||q.length>450||/你们.{0,9}(?:做过|当时|以前|用了|实际|怎么做的)|本人负责|已经实现了|你当时做/.test(q))return;
 const follow=/^那|怎么办|还|重启|如果|刚才|这笔|这条|这单|那单|前面|上面|后来|但是|结果|这时|怎么.*(?:改|恢复)|最.{0,6}(?:费劲|时间)/.test(q);
 const source=(follow?last+'。':'')+q;
 // A stock race and duplicate delivery are independent problems. When the
 // write is already confirmed only retry its downstream effect.
 const limited=/名额|座位|床位|车位|席位|余票|库存|余量|剩余房间|剩余数量|余位|票数/gu;
 const current=q.match(limited),priorStock=[...new Set(last.match(limited))];
 const receipt=/通知|短信|邮件|消息|推送/.test(q)&&/扣过|扣掉|扣了|已扣|扣减|占用|占了|已订|订好了/.test(q);
 // A receipt can inherit one specific resource from the immediately
 // preceding user question, never from an answer, a prior session or a debit.
 const inventory=current?.[0]||(receipt&&priorStock.length===1&&!/支付|金额|退款|账户|钱|扣费|积分|余额|扣款|银行|另一|换个|无关|另外|换家|换到/.test(q)&&
   (/货|仓库|商品|物料|存货|库房|件/.test(q)?priorStock[0]==='库存':/这次|刚才|刚刚|上面|这笔|那笔|已经|还是|刚说/.test(q))?priorStock[0]:undefined);
 const dispatch=/通知|短信|邮件|消息|推送/.test(q);
 const resource=inventory||'余量';
 if(inventory&&dispatch&&/扣(?:过|掉|完|了|减成功|成功)|已.{0,4}(?:扣|占|预订|预定|成功)|已生效/.test(q)&&/重发|补发|多发|重复|重试|没有收到|没收到/.test(q)){
  return {tag:'notify-only',text:'只重试通知，不再扣'+resource+'。我会在扣减成功的同一个事务里记一条待发送通知，给它一个唯一的事件号。发送前先查这个编号，已经送达就结束。结果不明就向渠道查回执，不能直接再发。确认没发出才用原编号重试，渠道也要按这个编号去重。最后对照扣减记录和回执，检查有没有漏发或重复。'};
 }
 if(inventory&&/同时|并发|抢|最后一|只剩一|超卖|多卖|超订|超额/.test(q)&&/提交|卖|抢|购买|锁定|预约|下单|扣减|预订|预定|报名|售出|分配/.test(q)&&!/取消|退订|补偿|释放|你们当时/.test(q)){
  const id=/报名/.test(q)?'报名号':/下单|卖|订单|买/.test(q)?'订单号':'申请编号';
  return {tag:'limited-stock',text:'我会让数据库在扣减的那一步就判断剩余数量够不够。以剩余数量为一、每人申请一份为例，两个人同时提交，都执行一次有条件的更新，只有余量大于零才减一。只有更新了一行的请求才能在同一事务里保存成功记录，另一个更新了零行，就告诉他已经没有余量了。再用唯一的'+id+'防止重试时重复扣减。压测时检查余量不为负，成功记录也只能有一条。'};
 }
 // Establish the applicable authority and effective date before resolving
 // contradictory permission claims. Neither date nor rank suffices on its own.
 const rules=q.match(/通知|通告|公告|指南|手册|制度|政策|规定|规则|文件|条款|文档|办法/gu)||[];
 if(rules.length>=2&&/冲突|矛盾|说法不同|不一致|相反|以谁为准|信哪个|听谁的|按哪/.test(q)&&!/你们当时|我负责|外发|外传|上传|上云|出网|越权|绕过/.test(q)){
  const newer=q.match(/(?:新|最新|本月|今年|刚发布的)(公告|通知|通告|规定|规则|政策|指南|手册|文件|条款)[^，,。；;！？?]{0,8}?(不行|不能|不允许|不准|禁止|不可|可以|允许|能带)/u);
  const deny=newer&&/^(?:不|禁)/.test(newer[2]);
  const decision=newer&&!/能否|是不是|不一定|例外|尚未|还没生效/.test(newer[0])?'如果新'+newer[1]+'已生效、适用这次申请，并明确替代旧规定，我会引用新'+newer[1]+'的具体条款，告诉对方'+(deny?'目前不允许这样做':'在规定范围内可以')+'。':'确认哪份文件在当前情形下有效后，我会引用对应条款回答。';
  return {tag:'policy-conflict',text:'我会先核对发布单位、适用对象和生效日期。'+decision+'如果两份材料的关系还不明确，就先向发布方核实，不能只看哪份更新。确认后给旧版标上失效范围，再用新旧日期各问一次，检查引用是否正确。'};
 }
 const money=/转账|支付|扣[款钱费]|收款|银行|退款|钱扣|汇款|流水|转款/.test(source);
 if(/向量|语义相似|语义检索|embedding/.test(q)&&/编码|故障码|错误码|条形码|序列号|型号|物料号|编号|单号|标识符|产品号|零件号|料号/.test(q)&&/差|一样|相似|相近|相同|混|准确|区分|误|只用|只靠|分得开|可靠|靠谱吗|漏|错|精确/.test(q)&&!/你们|当时|亲手|用过|实际项目|谁负责|嵌入维度/.test(q)){
  const key=q.match(/故障码|错误码|条形码|序列号|物料号|零件号|产品号|料号|编码|编号|单号|型号|标识符/)[0];
  return {tag:'identifier',text:'只靠向量不可靠。'+key+'差一个字符，含义可能完全不同，但向量仍然很接近。我会保留原值，按业务规则统一格式，再对'+key+'做精确匹配，不能随意去掉前导零。'+(/设备|故障|零件|产品|物料/.test(q)?'同一个码还要对照设备型号和手册版本。':'同一个编号还要核对所属业务范围。')+'向量可以用来找相似的文字描述。编号对不上就请人核实。最后用只差一位的编号成对测试，看有没有串到另一条记录。'};
 }
 const external=/银行|渠道|外部|对方|第三方|下游|供应商|服务商|支付平台|合作方/.test(source);
 const commit=/成功|已经.{0,6}(?:执行|处理|完成|扣|出了|转了)|已(?:支付|完成|扣费|生效|写入|受理)/.test(q);
 const lost=/处理中|未知|挂起|待处理|没收到|没更新|未完成|没落库|来不及|重启|宕机|没记|没保存|没来得及|崩了|超时|没回|断了|回调没|本地.*失败/.test(q);
 if(external&&commit&&lost&&/本地|自[己家]|我们|这边|重启|本系统|我方|状态|回调|服务端|宕机/.test(q)){
  const action=money?(/退款/.test(source)?'退款':'扣款'):'提交';
  const side=/银行/.test(source)?'银行':money?'支付渠道':'下游系统';
  return {tag:'reconcile',text:'先别重复'+action+'。我会用原业务单号向'+side+'查这笔操作的最终结果。确认成功后，核对'+(money?'渠道流水号、金额和对应订单':'回执编号和本地记录')+'，在一个事务里补记结果，只有状态仍在处理中才更新为成功。迟到的回调也按同一个编号去重。要是查不到确定结果，先挂起对账，不能当成失败再发一次。'};
 }
 const photo=/照片|图片|凭证|附件|图像|原图|截图|相片|发票|收据/.test(source);
 const duplicate=/重复|好几次|多次|[二两三四五六七八九\d]次|多家|复用|重复报|多报/.test(q);
 if(photo&&duplicate&&/同一|一样|相似|重复|同张|这张|那张|一张/.test(q)&&/报|理赔|申请|核销|领|骗|重复用|冒用|提交/.test(q)){
  const shop=/门店|家店|店铺|店长|商家/.test(source);
  const image=/照片|图片|图像|原图|截图|相片/.test(source);
  return {tag:'duplicate',text:'同一份材料多次出现，我会先标记复核，不能直接认定重复申报。先关联每次的订单、'+(shop?'门店、':'申请人、')+'时间和明细，再用'+(image?'文件摘要找完全相同的图片，用图像相似度找裁剪或压缩过的版本。':'凭证编号和金额查重复记录。')+
    (shop?'同一批货分送几家店，可能本来就共用一张凭证。':'不同申请有时也会共用附件。')+'让经办人逐笔核对签收记录与实际损失，只有同一笔损失被重复申报才拦截。最后抽查拦错和漏掉的单子。'};
 }
 if(photo&&/翻|反复找|查找|找不到|找图|找了|难找|来回切|找照片|找附件/.test(q)&&/费时间|麻烦|慢|费劲|先改|怎么改|最难|第一步|怎么知道/.test(q)){
  const thing=/照片|图片|图像|原图|相片/.test(source)?'照片':/附件/.test(source)?'附件':'凭证';
  return {tag:'locate',text:'我先把'+thing+'放在对应的业务明细旁边，点一下就能看原件，不用来回切页面。按单号和明细编号关联，找不到唯一对应关系就交给经办人核对。改完用两批难度相近的单据对照，既看找到正确'+thing+'要多久，也看配错的比例有没有上升。'};
 }
 if(/(?:格式|语法|字段|结构化|校验|json|schema|整数)/.test(q)&&/数量|箱数|件数|整数|重量|单位|吨|公斤|箱|件商品|件货/.test(q)&&/错|变成|当成|不对|准确|校验|合法|正确/.test(q)){
  const unit=/箱/.test(q)?'箱数':'数量';
  return {tag:'typed-value',text:'格式校验只能检查类型，两个不同的整数都能通过，所以不能证明'+unit+'读对了。识别时可能看错数字，也可能把别行的值填了进来。我会把原图对应位置、订单明细和识别结果放在一起，核对'+unit+'和计量单位。对不上的先标出来让人复核，不能直接入账。'};
 }
 if(/消息|通知|回调|事件|队列/.test(q)&&/重复|多次|两遍|多发|两次/.test(q)&&/消费|发送|处理|投递|回调|推送|入库/.test(q)&&!/扣款|退款/.test(q))return {tag:'event',text:'我会给同一业务事件一个稳定编号，重复投递仍用这个编号。消费端在同一事务里登记编号并更新业务数据，靠唯一约束只让第一次生效。事务提交后再确认消息。要是还得调用外部系统，下游也要按这个编号防重，再通过重放和故障恢复检查有没有多做或漏做。'};
 if(/撤权|权限收回|权限被收|取消.{0,6}权限|离职|移出.{0,8}组/.test(q)&&/缓存|搜到|看到|能看|结果|访问/.test(q)&&/知识库|文档|缓存|原文|检索|授权/.test(source))return {tag:'permission',text:'权限收回以后，旧缓存也不能继续返回。我会在读取时核验当前身份和可见范围，权限变更就更新权限版本，让旧结果立即失效。检索和原文下载也各自校验，权限服务不可用时先拒绝读取。最后用撤权前后的同一个账号重试，确认结果、摘要和原文都访问不到。'};
 if(/无关|搜不到|不相关|找不到|答不出来|没召回|查不到/.test(q)&&/确实有|文档里有|明明有|库里有|原文有|答案就在|写得很清楚/.test(q)&&/知识库|文档|检索|问答|原文|库里/.test(q))return {tag:'missing-hit',text:'我会先用原文里一句有辨识度的话去搜，确定问题出在入库还是查询。先核对解析后的文本、分段和索引版本，再用同一个账号看权限过滤前后的候选。候选里没有答案就检查关键词、向量和召回数量。候选里有，再看重排和上下文截断。最后用原问和几种改写一起复测，看看正确段落有没有进入模型实际看到的内容。'};
}
module.exports={methodForGap,locate,evidenceFollowup,operatingState,contextStop};
