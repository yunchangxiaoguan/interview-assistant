'use strict';
// Only match a complete public question. Never infer a person's experience from a role play.
const groups=require('./series.json').filter(group=>group.category!=='项目题');
const clean=text=>text.normalize('NFKC').toLowerCase().replace(/[\s，,。！？!?、]/gu,'').replace(/^(?:请问|我想问一下|请讲讲|请说一下)/u,'');
const catalog=new Map();
for(const group of groups)group.turns.forEach(({q},index)=>catalog.set(clean(q),{group,index}));
const patterns=[
 ['chunks',0,/^(?:切文档|文档切分|文档分块|分块|切块)(?:时|的时候)?(?:怎么|如何|怎样)(?:确定|选|取|划分|定)(?:切分|分块)?边界(?:这个|这种|那|为什么|怎么|如何|为什么选|为什么用)?(?:块|片段|分块|切分)?(?:的)?(?:长度|大小|粒度)(?:的)?(?:理由|原因|依据|怎么定|怎么选|怎么确定|合适)?(?:呢)?(?:又|再|还)?(?:怎么|如何|怎样)(?:和|跟|对比|比较|验证|评估)(?:另一档|不同|另一个|其他|另一种)?(?:长度|粒度|方案)?(?:比较|对比|验证|评估)?(?:检索)?效果$/u],
 ['hybrid',0,/^(?:企业)?(?:知识库|rag)?(?:为什么|为啥|为何)(?:还)?(?:要|需要)?(?:采用|用|使用|做|上)混合检索(?:呢)?$/u],
 ['hybrid',1,/^(?:那|如果)?(?:混合检索(?:时|中)?)?(?:两路|两种|向量和关键词|关键词和向量)(?:召回|检索)?的?(?:分数|打分|得分)(?:不在(?:同一|一个)量级|不能直接相加|不可比|量纲不同|差异很大|不一样)(?:要|你会)?(?:怎么办|怎么融合|如何融合|怎么处理)$/u],
 ['hybrid',1,/^(?:混合检索)(?:中|时|的)?(?:两路)?(?:分数|结果)(?:如何|怎么)(?:融合|合并)$/u],
 ['hybrid',2,/^(?:那|如果)?(?:混合检索)?只能(?:选|留|保留)一路(?:怎么选|呢|怎么办)?$/u],
 ['value',0,/^(?:上线(?:了)?|引入(?:了)?)?(?:智能客服(?:机器人)?|ai客服|客服机器人)(?:上线(?:了|后|以后)?)?(?:(?:你|我们)?(?:怎么|如何)(?:证明|评估|衡量|知道|看出|判断|算|计算))?(?:它|到底|有没有|真的|是否|能不能|能|帮公司|给公司|省了多少|省没){0,5}(?:省(?:了)?钱|节省(?:了)?成本|降低(?:了)?成本|划算|值不值|省了多少钱|省没省钱|带来收益)(?:呢|了|吗)?$/u],
 ['value',1,/^(?:(?:智能客服|客服机器人)(?:上线后)?)?转人工率(?:下降|降|降低|少)(?:了)?(?:但是|但|可是)?投诉(?:率|量)?(?:却|反而)?(?:上升|增加|更多|变多|多|高|涨)(?:了)?(?:你会|你)?(?:怎么办|怎么处理|怎么排查|如何处理)$/u],
 ['metrics',0,/^(?:为什么)?(?:rag|知识库问答)(?:的)?离线(?:指标|评测|评测效果|分数)(?:很好|很高|很不错|不错)(?:但|可是)?(?:用户(?:却|仍然|还是)?(?:说|觉得)?不好用|线上(?:效果)?(?:却|还是|反而)?(?:很差|不好))(?:怎么办|怎么排查|怎么回事|怎么定位|为什么)?$/u],
 ['refund',0,/^(?:如果)?(?:用户)?退款(?:接口|请求)?超时(?:了|后)?(?:用户)?(?:又点了一次|重复点击|重复提交|又点了几次)?(?:如何|怎么)(?:防止|避免|保证不)(?:多退钱|多退|重复退款|重复退钱|重复退)$/u],
 ['refund',1,/^(?:那|如果|那如果)?(?:一笔|同一笔|一个|同一个)?订单(?:允许|能|可以|支持|有)多次部分退款(?:呢|怎么办|怎么做|怎么处理)?$/u],
 ['loop',0,/^(?:如果)?(?:agent|智能体)(?:在)?(?:调(?:用)?工具)?(?:一直|不断|反复|重复|不停|陷入|出现|进入|无限|循环|在|同一个|地|死循环|打转|调用|调|工具|了){1,9}(?:你会|你)?(?:怎么办|如何处理|怎么处理|怎么解决|如何解决|怎么避免|怎么排查)$/u],
 ['loop',1,/^(?:那|如果|那如果)?(?:工具|支付工具|agent)?(?:已经|刚才已经)扣(?:了)?款(?:了|成功了)?(?:呢|怎么办|怎么处理)$/u],
 ['sql',0,/^(?:请)?(?:用|写|如何用|怎么用|用一条)?sql(?:语句)?(?:怎么|如何)?(?:查|找|查找|查询|获取|取)(?:出|到)?每(?:个|位)用户的?(?:最新|最近|最后)的?一(?:条|笔)订单(?:记录)?$/u],
 ['python',0,/^(?:用)?python(?:的)?列表(?:怎么|如何)?(?:实现)?(?:保序去重|去重(?:并|且|还要)?保(?:留|持)原(?:来|有)?的?顺序)$/u],
 ['stale',0,/^知识库(?:已经)?更新(?:后|了|以后)(?:怎么)?(?:还|一直|还是)(?:在)?(?:回答|返回|答|用)(?:的还是)?旧(?:的)?(?:政策|内容|答案)(?:你会|你)?(?:怎么办|怎么查|怎么排查|怎么处理|怎么定位|如何排查)$/u],
 ['access',0,/^(?:怎么|如何)(?:防止|避免)(?:不同部门|跨部门|不同租户)(?:之间)?的?知识库(?:互相|相互)?(?:泄露|泄漏|越权|串数据)$/u]
];
const match=text=>{
 if(!text||text.length>128)return;
 const key=clean(text);
 const known=catalog.get(key);
 if(known)return { ...known,key };
 for(const [id,index,pattern] of patterns){
  if(!pattern.test(key))continue;
  if(id==='loop'&&index===0&&!/打转|循环|反复|重复|不停|一直|不断|无限/.test(key))continue;
  return {group:groups.find(group=>group.id===id),index,key};
 }
};
// Generic follow-ups require an uninterrupted chain of public user turns. No match across a topic boundary.
function resolve(question,history=[]){
 const found=match(question);if(!found)return;
 const {group,index,key}=found;
 if(!index)return found;
 if(group.id==='value'&&index===1||group.id==='refund'&&index===1||
    group.id==='hybrid'&&index===1&&key.includes('混合检索'))return found;
 for(const prev of history.slice(-3).reverse()){
  if(prev.personal)return;
  const parent=match(prev.content);
  if(!parent||parent.group!==group)return;
  if(parent.index===0||group.id==='refund'&&parent.index===1||group.id==='value'&&parent.index===1||
     group.id==='hybrid'&&parent.index===1&&parent.key.includes('混合检索'))return found;
 }
}
function publicAnswer(question,history,disabled,findCommon){
 const item=resolve(question,history);
 if(!item)return;
 const {group,index}=item,turn=group.turns[index];
 if(disabled?.size){
  const blocked=q=>disabled.has(findCommon(q)?.id);
  if(blocked(question)||blocked(turn.q)||blocked(group.turns[0].q))return;
 }
 return {decision:'direct',route:'本地口答练习 · '+group.title,items:[],answer:turn.lead+'\n\n'+turn.body,
   series:{id:group.id,index}};
}
function priorConstraint(history){
 return history.some(p=>!match(p.content)&&/接下来|英文|英语|日语|只(?:讲|说|用|能|允许)|禁止|不能|不得|不要|限制|不超过|控制在|前提|如果|假设|限于|版本|[0-9]/u.test(p.content));
}
module.exports={publicAnswer,resolve,priorConstraint};
