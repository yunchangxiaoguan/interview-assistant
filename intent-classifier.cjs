'use strict';
// No raw utterances, personal data, networking or per-session mutable state in the classifier.
function features(s){
 const units=String(s).normalize('NFKC').toLowerCase()
  .replace(/(?:先)?(?:别|不要|不必|不用|不想|不问|不需要)(?:先)?(?:讲|谈|说|列|提|背|念|怪|介绍|报|展开).{0,12}?(?=[，,。；;！!？?]|$)/gu,' ')
  .replace(/什么样|怎么着|如何|怎样/gu,'怎么').replace(/为啥|为何/gu,'为什么')
  .replace(/(?:\d+(?:\.\d+)?|[两零一二三四五六七八九十百千]+)(?=[件份项条次段步名人秒版天分钟个])/gu,'#')
  .replace(/您/g,'你').replace(/咱们/g,'我们').replace(/大语言模型|大模型/g,'模型')
  .replace(/只要|只需/g,'只').replace(/是不是真的|是不是|能不能|对不对|行不行/g,'是否')
  .split(/[，,。\s;；？?!！、“”"'：:]/u);
 const terms=new Set();
 for(const u of units){
  for(const latin of u.match(/[a-z]{2,}/g)||[])terms.add(latin);
  for(let n=2;n<=3;n++)for(let j=0;j+n<=u.length;j++)terms.add(u.slice(j,j+n));
 }
 return [...terms];
}
function predict(q,model=require('./intent-weights.json')){
 const terms=features(q),scores=model.labels.map(()=>0);
 let scale=0,hits=0;
 for(const t of terms){
  if(!Object.hasOwn(model.weights,t))continue;
  const [idf,...weights]=model.weights[t];
  scale+=idf*idf;hits++;
  for(let i=0;i<scores.length;i++)scores[i]+=idf*weights[i];
 }
 if(!hits)return {label:'other',score:0,margin:0,hits};
 const order=scores.map((v,i)=>({label:model.labels[i],score:v/Math.sqrt(scale)})).sort((a,b)=>b.score-a.score);
 const margin=order[0].score-order[1].score;
 return {...order[0],margin,hits,label:order[0].score>=.14&&margin>=.045?order[0].label:'other'};
}
module.exports={features,predict};
