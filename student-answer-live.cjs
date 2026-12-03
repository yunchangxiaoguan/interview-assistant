'use strict';
const {writeFileSync,mkdirSync} = require('node:fs');
const path = require('node:path');
const {openStore} = require('./knowledge.cjs');
const {chooseAnswer} = require('./common-bank.cjs');
const {DEFAULT_BASE,DEFAULT_MODEL,buildMessages,streamAnswer} = require('./providers.cjs');

async function run() {
  if(!process.argv.includes('--live'))throw Error('请使用 --live 显式启动合成文本云验证');
  const store=openStore(':memory:');
  const rows=[];
  try {
    const profileId=store.saveProfile({name:'合成学员'}).id;
    store.saveDocument({profileId,title:'已确认项目卡 1：仓储核对',text:'仓储核对项目中，我负责核对出入库流水。验收团队抽查了 37 份单据。'});
    const cases=[
      {question:'Python 的生成器里 yield 会发生什么？',route:'模型生成',
        check:text=>/暂停|挂起/.test(text)&&/恢复|继续|下次|下一次/.test(text)},
      {question:'你在仓储核对项目里负责什么，准确率是多少？',route:'结合个人资料生成',
        check:text=>/流水/.test(text)&&/没有|未(?:提供|记录|统计|测量)|缺少|待.*补充|无法|不能给出/.test(text)&&!/[0-9]+\s*[%％]|百分之/.test(text)},
      {question:'扫描的 PDF 文本层不可靠，怎么判断何时该做文字识别？',route:'参考公共题库生成',
        check:text=>/页/.test(text)&&/抽取|提取|文字层|文本层/.test(text)&&/OCR|识别/i.test(text)}
    ];
    for(const item of cases){
      const t0=performance.now(),r=chooseAnswer(item.question,store.search(profileId,item.question)),row={question:item.question,route:r.route,sources:r.items.map(i=>i.title)};
      rows.push(row);
      try{
        let seen='';
        row.answer=r.decision==='direct'?r.answer:await streamAnswer({baseURL:DEFAULT_BASE,model:DEFAULT_MODEL,apiKey:process.env.DEEPSEEK_API_KEY,
          messages:buildMessages({question:item.question,items:r.items}),onText:chunk=>{
            seen+=chunk;if(row.firstSentenceMs===undefined&&/[。！？!?]/u.test(seen))row.firstSentenceMs=Math.round(performance.now()-t0);
          }});
        row.passed=row.route===item.route&&item.check(row.answer);
      }catch(e){row.passed=false;row.error=e.message;}
      row.completedMs=Math.round(performance.now()-t0);
    }
  }finally{store.close();}
  const dir=path.join(__dirname,'artifacts');mkdirSync(dir,{recursive:true});
  const report={model:DEFAULT_MODEL,scope:'合成文本，检索与真实生成。首句计时从文本提交起。',passed:rows.every(r=>r.passed),rows};
  const out=path.join(dir,'student-answer-live-'+Date.now()+'.json');
  writeFileSync(out,JSON.stringify(report,null,2));console.log(JSON.stringify({passed:report.passed,out}));if(!report.passed)process.exitCode=1;
}
if(require.main===module)run().catch(e=>{console.error(e.message);process.exitCode=1;});
