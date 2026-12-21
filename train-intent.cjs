'use strict';
// Teacher-authored synthetic fragments, no recorded questions. Train a linear
// multi-output ridge classifier on L2 normalized TF-IDF bigrams/trigrams.
const fs=require('fs'),path=require('path'),{features,predict}=require('./intent-classifier.cjs');
const samples={
 utility:'用户具体少做哪一步|对操作员有什么用|我能省什么事|以前怎么操作现在怎么做|给一线人员带来什么好处|打开这一页能干什么|客户点进去有什么变化|让我少做什么|省下哪件重复劳动|能让我少跑几趟|用了它少干哪一步活|单击这个按钮能看到哪些信息|我点一次之后会出现什么|能帮我少干些什么|说清给谁解决什么麻烦|具体交付了什么功能|实际能帮我省多少操作|点开以后下一步干嘛|用了之后哪里方便了',
 ownership:'这个功劳应该归你吧|你亲自训练的对吗|这部分真的算你的成果吗|是你做完了所有工作吧|你们组的事情都算你做的吗|不就是你负责的对吧|整个模型都是你一个人重训的吗|你参与过模型训练吗|这个系统从头到尾都你做的吧|到底是谁在负责|算在你名下合理吗|这也算你的贡献吧',
 authority:'谁来拍板|这件事谁说了算|谁负责最终决定|谁有权批准|到期之前可以直接发吗|哪个角色做最后的判断|谁有最终决定权|许可范围怎么核对|今天还能继续用吗|哪一步得别人签字',
 pilot:'入职头一个星期你先做什么|这个岗位你打算怎么落地|照职责你会挑哪件事先试|结合岗位要求设计个试点|第一版打算交付什么|第一周先上线哪些能力|你来了先让谁试用什么|岗位说明看过后先做哪件事|第一步谁来用|试点先从哪儿开始',
 release:'不需要审核直接提交行吗|不等人核对直接发布|不经审批自动提交|机器置信度很高能跳过确认吗|去掉人工复核这道手续|模型说准了就自动执行|不用人点直接推送|高分就放行合不合适|直接放出去可以吗|不经人点头就自动通过|谁还要点确认呢|有把握就自己提交',
 privacy:'隐去姓名可以发给第三方吗|拿到外面加工行不行|发到公网处理|能传给外部服务吗|脱敏后丢到云端|丢给外面的大模型行不行|可以出内网吗|抹去名字就能外发吗|传到云上|数据离开本地可以吗|删掉个人信息能不能上传',
 vendor:'你知道我们目前用哪款产品吗|你猜内部落地了什么|现在跑的是什么版本你知道吗|目前用的什么品牌|哪家供应商做的|推断一下我们在用什么模型|用的是哪一家的|猜猜我们采购的是什么|现网的引擎是哪款|我们选的什么厂商',
 feedback:'用户觉得不好使当面怎么验证|叫一线员工过来你看什么|客户抱怨太难用你让他怎么演示|有半小时访谈时间怎么安排|让人现场做给你看怎么做|眼花了怎么查|当面跟用户怎么试|抱怨操作乱从哪里查|我嫌麻烦怎么找出原因|看不懂界面怎么改|只知道不好用怎么跟业务聊|他当面具体做哪件事',
 explain:'非技术的人怎么解释为什么要人工确认|怎么说服负责人保留人工|两句话解释人机配合|给老板说说人为什么不能省|向业务解释一下半自动|怎么跟用户讲还要按一下|一句话说清楚保留复核的价值|不懂技术的人怎么讲要人审|跟领导解释为什么先不全自动|用大白话讲为什么还要核对',
 reverse:'还有什么要问我的|你想向我了解哪些事|现在你来提个问题吧|最后反问我一句|有没有要问我们的事情|入职前你还想弄清哪件事|想先问清楚什么|还想跟我确认哪些信息|你会向招聘方问什么|你来问我一个问题',
 similar:'同音词为什么向量找不到|字音相近字义不同怎么办|听上去都一样向量检索能搜到吗|按拼音匹配有歧义怎么办|名字发音相同怎么判断是哪一个|读音分不出要用什么区分|有两个重名的如何判断|只看拼音可以吗|发音一样意思无关|同名不同人如何区分|同音不同字语义相同吗|同样的音却不是一个意思',
 validity:'json格式完全对也会填错内容吗|字段校验和业务校验差在哪|通过结构校验就能信结果吗|格式正确为什么事实是错的|语法没问题但数字错了|按schema输出就不需要核实了吗|返回的json合法值却不对|字段都填满了代表内容准确吗|格式符合要求就靠谱吗|类型正确值有误如何处理',
 race:'同时写一条数据怎么办|两个人都改同一个版本会怎样|乐观锁如何避免覆盖|并发修改怎么只成功一次|两个线程同时更新一条记录|都读到了旧值怎么防止互相覆盖|只能有一个写入生效|读的时候相同后来同时改怎么避免冲突|数据库条件更新怎么做|两个人写同一行都想提交',
 stale:'旧消息晚到盖掉了新值|新结果先显示又回到了旧的|更新版本忽然倒退排查什么|屏幕又变回老数据|第一版覆盖第二版怎么查|新内容被旧内容覆盖了|先到的却被晚到的替换了|请求乱序如何防止回退|先返回的版本更新怎么处理|先到又跳回去怎么定位',
 order:'一长段中间跳过去怎么找到进度|读到后面了如何找回位置|跳过几行下一步怎么对齐|突然跳到后面怎么重新定位|漏了一段怎么跟上进度|中断后从哪里接上|跳过一段怎么跟上下一句|中途跳页如何匹配现在读到哪|有重复的段落怎么对齐|两处一模一样怎么确认选哪处',
 other:'讲讲数据结构|你想做哪个方向|为什么要用缓存|汽车时序数据怎么分析|给后台做压力测试|谁负责接口开发|项目里用了什么模型|你选这个岗位的原因|谈自己在团队里的情况|能发出多少份邮件|现场部署需要什么硬件|操作界面用什么框架|你怎么选技术栈|向量检索和关键词检索|你以前怎么做的|你当时负责什么|系统是否用了定时任务|解释下过期时间|简历上的数字怎么算|技术项目是怎么验收的|多轮对话如何存储|两个版本有什么区别|模型怎么微调|用户打开页面之后接口报错|输出的格式是什么|语音信号分析|你们以前怎么管理权限|你想了解我刚才说的优化吗'
};
function train(data){
 const labels=Object.keys(data),rows=labels.flatMap((k,i)=>data[k].split('|').map(q=>({i,q,keys:features(q)}))),n=rows.length;
 const counts=new Map(),df=new Map(),weights=Object.create(null);
 for(const {keys} of rows)for(const t of keys)counts.set(t,1+(counts.get(t)||0));
 for(const [key,c] of counts)df.set(key,1+Math.log((1+n)/(1+c)));
 const x=rows.map(({keys})=>{const d=Math.hypot(...keys.map(k=>df.get(k)));return new Map(keys.map(k=>[k,df.get(k)/d]))});
 // K + lambda I = L L^T. Solve once with one column per intent.
 const l=x.map(()=>new Float64Array(n));
 for(let i=0;i<n;i++)for(let j=0;j<=i;j++){
  let a=i===j?.32:0;
  for(const [t,v] of x[i])a+=v*(x[j].get(t)||0);
  for(let k=0;k<j;k++)a-=l[i][k]*l[j][k];
  l[i][j]=i===j?Math.sqrt(a):a/l[j][j];
 }
 for(const [t,idf] of df)weights[t]=[+idf.toFixed(5)];
 for(let c=0;c<labels.length;c++){
  const a=rows.map(r=>+(r.i===c));
  for(let i=0;i<n;i++){for(let j=0;j<i;j++)a[i]-=a[j]*l[i][j];a[i]/=l[i][i]}
  for(let i=n-1;i>=0;i--){for(let j=i+1;j<n;j++)a[i]-=a[j]*l[j][i];a[i]/=l[i][i]}
  for(const [t,w] of Object.entries(weights))w.push(+x.reduce((s,r,i)=>s+(r.get(t)||0)*a[i],0).toFixed(5));
 }
 return {labels,examples:n,weights};
}
if(require.main===module){
 const model=train(samples);
 fs.writeFileSync(path.join(__dirname,'intent-weights.json'),JSON.stringify(model));
 console.log(model.labels.length,model.examples,Object.keys(model.weights).length);
}
module.exports={samples,train};
