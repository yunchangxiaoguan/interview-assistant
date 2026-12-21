// One read-only index for the preparation screen and offline answer planner.
// All ranges are half-open UTF-16 offsets in the untouched document.
import {datedProjects} from './preparation.js';

const marker=/^\s*(?:[•●○◦◇◆·▪■□▶➢➤✓√→★\uE000-\uF8FF①-⑳]+|[-*#]+\s*|(?:[（(]\d+[)）]|\d{1,2}[.、)）](?!\d)))\s*/u;
const date=/(?:19|20)\d\d\s*[./年-]\s*\d{1,2}月?\s*(?:[-–—~～至到]+\s*(?:(?:19|20)\d\d\s*[./年-]\s*\d{1,2}月?|至?今|现在))/u;
const project=/^(?:第\s*([一二三四五六七八九十\d]+)\s*(?:个|项)?项目|项目\s*([一二三四五六七八九十\d]+)|项目名称|项目名|项目)\s*(?:[：:、]|叫做|叫|是|为)\s*/u;
const boundary=/^(?:教育(?:背景|经历)|专业技能|技能清单|工作(?:经验|经历)|自我(?:评价|介绍)|联系方式|个人信息|个人优势|求职意向|实习经历|获奖经历|个人总结|项目(?:经历|经验)|荣誉证书)[：:]?$|(?:大学|学院).{0,14}(?:本科|硕士|博士)|(?:1[3-9]\d{9}|[\w.-]+@[\w.-]+\.\w+)/u;
const fields=[
  ['tech','技术栈|项目技术栈|核心技术|技术选型|主要技术|技术方案|开发环境|使用技术|技术架构'],
  ['background','项目背景|业务背景(?:与痛点)?|项目描述|项目介绍|项目概述|项目简介|需求背景|业务场景|项目内容|业务介绍'],
  ['duty','(?:个人|我的|本人|核心|主要|项目|工作|岗位)?职责|(?:个人|本人|主要)?负责(?:内容|部分|模块|工作)|工作内容|个人贡献|项目分工|本人工作'],
  ['outcome','(?:系统|项目|业务|上线|量化|最终|评测|评估|测试)?(?:成果|成效|效果|收益|结果|指标)|业绩|性能指标']
].map(([kind,titles])=>[kind,new RegExp('^(?:'+titles+')(?:[（(][^）)]{1,30}[）)])?\\s*(?:[：:]\\s*|$)','u')]);
const compact=s=>s.replace(/\s/gu,'');
const action=/^(?:我|本人|个人)?(?:主要|协助|参与|独立|配合|负责|主导|承担|编写|编排|构建|实现|完成|搭建|维护|设计|开发|部署|集成|优化|处理|改造|结合|使用|采用|通过|基于|引入|对接|封装|利用|推动|整理|将|对|为|针对|接入|制定|排查|训练|负责了)/u;
const shared=/^(?:系统|项目|团队|小组|其他|后端组|前端组|平台|模型|我们|同事|由)|由.{0,10}(?:负责|完成)|团队(?:负责|完成|搭建|实现)/u;
const disallowed=/^(?:团队|项目|系统|本人|我们|我|小组)?(?:的)?(?:示例|期望|若|建议|计划|预计|目标|准备|打算|假设|拟|如果|未来)|(?:未|没有|没|不|并非)(?:曾|有|实际|直接|独立|亲自|本人|我)?(?:参与|负责|做过|主导|承担|实现|完成|接触|开发|搭建|使用|上线|验证)|待核|待确认|未核|目标值|预期|仅为示例|未实测|(?:团队|项目|小组|系统|我们|部门)(?:的)?(?:目标|计划|预计|拟于)|并非本人|非本人/u;
const measurement=/(?:\d+(?:[.,]\d+)?\s*(?:[%％]|ms\b|秒|毫秒|小时|分钟|天|倍|万|亿|条|次|份|个|并发|[QTV]PS|字|tokens?\b)|(?:耗时|延迟|时延|准确率|命中率|召回率|时间|吞吐|P\d{2}|QPS|提升|缩短|降低|减少|提高).{0,16}(?:\d|[一二两三四五六七八九十]+(?:秒|分|成|倍|天)))/iu;

function heading(line, followedByField) {
  if(line.length>160)return;
  const named=project.exec(line);
  const span=date.exec(line);
  if(!named&&!span)return;
  // Employment rows can contain a project-like word inside a job title.
  if(!named&&!followedByField&&/(?:工程师|程序员|架构师|经理|顾问|实习生|专员|负责人|开发人员)\s*$/u.test(line))return;
  // A dated numbered title is useful only next to a real project section.
  const numbered=span&&followedByField&&/^\d{1,2}\s+\S/u.test(line);
  let name=line.slice(named?.[0].length||0).replace(date,'').trim()
    .replace(/(?:\s+|[|｜])(?:项目经理|个人实践|技术负责人|开发工程师|算法工程师|项目负责人|后端开发|主要开发|项目角色.*)$/u,'')
    .replace(/^[|｜\s]+|[|｜\s]+$/gu,'');
  if(numbered)name=name.replace(/^\d{1,2}\s+/u,'');
  if(!named&&!numbered&&!/系统|项目|平台|助手|工具|智能体|引擎|Agent|RAG|知识库|服务|检索|应用/iu.test(name))return;
  if(name.length<2||name.length>90||/公司|大学|学院|[，。：:；;@]|\d{7}|待确认|本人负责|我负责|曾在/u.test(name))return;
  const n=named?.[1]||named?.[2];
  return {name,number:n?(Number(n)||'零一二三四五六七八九十'.indexOf(n)):0};
}
function aliasesFor(name){
  const title=compact(name), stem=title.replace(/[（(].*?[）)]/gu,'').replace(/(?:应用|管理)?(?:系统|平台|服务|项目|助手|工具)$/u,'');
  return [...new Set([title,stem,...stem.split(/[·｜|—]/u),...Array.from(title.matchAll(/[（(]([^（）()]+)[）)]/gu),m=>m[1].replace(/^(?:又名|简称)[：:]?/u,''))])]
    .filter(a=>a.length>1&&!/^(?:智能|平台|管理|应用|系统|项目|技术|项目经历)$/u.test(a));
}

function groupOwnerRisk(label){return /示例|计划|目标|设想|未来|职责示范|设定|待定|模板|协作方|外包|预研|调研|建议|团队|同事|他人/u.test(label)}
function readFacts(body,lines,split=false){
  const facts=[];
  let section,block,subsection,level,personalSection;
  function finish(){
    if(!block)return;
    const {start,end}=block;
    const text=body.slice(start,end),s=compact(text.replace(marker,''));
    // Keep module labels in the citation. Only attribute an explicit action
    // inside a personal section. A design description alone is not authorship.
    const labelled=personalSection&&!block.group&&s.match(/^([^：:。；;，,]{2,24})[：:](.{2,})$/u);
    const topic=labelled?.[1],detail=labelled?.[2]||s;
    const negative=disallowed.test(s)||disallowed.test(detail)||
      /(?:后续|将来|下一步|迭代可|计划|预期|目标[≥≤><=为达]|目标值|有望|拟采用|可考虑|未参与|没有参与|尚未|不属于本人|并非我|未负责|非本人|没有上线|尚在调研|仅调研|仅做调研|未落地)/u.test(s);
    const attributed=topic&&!shared.test(topic)&&!shared.test(detail)&&!groupOwnerRisk(topic)&&
      /^(?:我|本人)?(?:负责|协助|参与|设计|开发|编写|封装|构建|建立|实现|接入|编排|配置|制定|搭建|对接|优化|集成|维护)/u.test(detail)&&
      !/团队|同事|小组|由.{0,10}负责|我们|其他人|他人|并未|独立|主导|全权|全部|建议|拟定|准备|计划|示例/u.test(s);
    const isMetric=measurement.test(s)&&(section==='outcome'||section==='duty'&&/(?:率|耗时|响应|时延|延迟|累计|提升|增加|减少|缩短|降低|平均|并发|达到|压测|吞吐|QPS|百分之|%|％)/iu.test(s));
    const owner=negative?'unknown':section==='outcome'||shared.test(s)||isMetric?'team':
      section==='duty'&&(split?/^(?:本人|我)(?:负责|参与|实现|设计)/u.test(s):labelled?attributed:action.test(s))&&!block.group?'person':'unknown';
    const kind=isMetric?'metric':section;
    if(s.length>1&&section&&facts.length<350)facts.push({text,start,end,kind,owner,...(topic?{topic}:{}),
      ...(block.group?{group:block.group}:{}),...(subsection?{parent:subsection}:{}),
      ...(negative?{excluded:true}:{})});
    block=undefined;
  }
  for(const line of lines){
    const {s,start,end,bullet}=line;
    const field=fields.find(([,re])=>re.test(s))||(split&&[
      ['background',/^项目(?:背景|介绍|描述)\s+/u],['outcome',/^项目(?:结果|成果|效果)\s+/u],
      ['duty',/^(?:本人职责|个人职责|工作职责)\s+/u]
    ].find(([,re])=>re.test(s)));
    if(field){
      finish();section=field[0];subsection=level=undefined;
      const header=s.match(field[1])[0];
      personalSection=section==='duty'&&/^(?:个人|本人|我的)/u.test(header);
      const rest=s.slice(header.length).trimStart();
      if(rest)block={start:end-rest.length,end};
      continue;
    }
    if(split&&section==='background'&&/^\d+[.、）)]/u.test(bullet||'')){finish();section='duty';}
    if(!section&&/^(?:我|本人)(?:负责|参与|主导)/u.test(s))section='duty';
    if(!section)continue;
    const group=section==='duty'&&s.match(/^((?:Agent|模块|子系统|节点|阶段|步骤|环节)\s*[一二三四五六七八九十\d]+\s*(?:[（(][^）)]{2,32}[）)])?)\s*[：:]/iu)?.[1];
    const separate=bullet||group||/^(?:我|本人|团队|同事|其他人|由.{1,10}负责)/u.test(s)||
      (block&&/[。！？；;]$/u.test(body.slice(block.end-1,block.end)));
    if(separate)finish();
    if(group){subsection=group;level=bullet}
    else if(level&&level===bullet){subsection=level=undefined}
    if(block)block.end=end;
    else block={start,end,...(group?{group}:{})};
  }
  finish();
  return facts;
}

export function inspectResume(text){
  const body=typeof text==='string'?text:'', lines=[],heads=[],warnings=[];
  for(const m of body.matchAll(/[^\r\n]+/gu)){
    const raw=m[0].trim(),start=m.index+m[0].indexOf(raw);
    const bullet=raw.match(marker)?.[0].trim(),s=raw.replace(marker,'').trim();
    if(!s||/^(?:第\s*)?\d+\s*(?:\/\s*\d+|页)$/u.test(s))continue;
    const cut=boundary.test(compact(s).replace(/^[▍▎▌◆]/u,'').replace(/(?:EXPERIENCE|EDUCATION|PROJECTS|SKILLS)$/iu,''));
    const tail=body.slice(start+raw.length,start+raw.length+70).trimStart().split(/[\r\n]/u,1)[0];
    const head=!cut&&heading(s,fields.some(([,re])=>re.test(tail)));
    if(head)heads.push({...head,index:lines.length,start});
    lines.push({s,bullet,start,end:start+raw.length,cut});
  }
  // A separate title, subtitle with date, and a background field form one unit.
  // A year alone or a detached title column is never enough.
  const candidates=[];
  let within=false;
  for(let i=0;i+2<lines.length;i++){
    const {s,cut,bullet,start}=lines[i],sub=lines[i+1],desc=lines[i+2];
    if(cut){within=/^项目(?:经历|经验)/u.test(compact(s));continue}
    if(!within||bullet||s.length<3||s.length>58||/[，。！？；：:|｜@]|\d{7}|公司|大学|本人|负责|项目成果|项目背景/u.test(s))continue;
    if(sub.cut||sub.bullet||sub.s.length>110||!/[|｜]\s*(?:19|20)\d\d/u.test(sub.s)||!/^项目(?:背景|介绍|描述)(?:\s+|[:：])/u.test(desc.s))continue;
    if(!lines.slice(i+3,i+15).some(l=>/^1[.、)）]/u.test(l.bullet||'')))continue;
    candidates.push({name:s,index:i,start,number:0,split:true});
  }
  for(const h of candidates){
    const overlap=heads.findIndex(t=>t.index===h.index+1);
    if(overlap>=0)heads.splice(overlap,1);
    if(!heads.some(t=>t.index===h.index))heads.push(h);
  }
  heads.sort((a,b)=>a.index-b.index);
  if(!heads.length)return {status:'empty',projects:[],warnings:['没有识别到项目标题与正文。请核对原文和 PDF 排版，或手动建立项目卡。']};
  if(heads.length>100)return {status:'empty',projects:[],warnings:['候选标题过多，无法确定项目边界。请拆分资料并核对。']};
  const stacked=datedProjects(body).filter(p=>p.stacked);
  const projects=heads.map((h,i)=>{
    const next=heads[i+1]?.index??lines.length;
    const col=stacked.find(c=>h.start>=c.heading&&h.start<c.heading+8);
    let segment=col?lines.filter(l=>l.start>=col.start&&l.start<col.end):lines.slice(h.index+1,next);
    const cut=segment.findIndex(l=>l.cut);
    if(cut!==-1)segment=segment.slice(0,cut);
    // Detached title columns cannot be assigned from order alone. Require a
    // unique signature for every body, otherwise keep this as a manual draft.
    const repeated=segment.filter(l=>fields[1][1].test(l.s)).length>1;
    const unresolved=col?!col.verified:repeated||i>0&&heads[i-1].index+1===h.index;
    const ordinal=h.number||i+1;
    const facts=unresolved?[]:readFacts(body,segment,h.split);
    if(h.split&&!unresolved&&facts.some(f=>f.kind==='background')&&facts.some(f=>f.kind==='duty'&&!f.excluded)){
      const sub=lines[h.index+1];
      // Preserve local-only and prototype qualifiers in the actual heading.
      const bg=facts.find(f=>f.kind==='background');
      const match=bg&&!bg.excluded&&/(?:^|[。，；])(?:我|本人)?(?:在[^。；]{1,10}期间)?负责(?!人|部门)[^。；]{4,100}/u.exec(bg.text.replace(/\n/g,' '));
      if(match&&!/团队|其他|同事|公司|分工不明|计划|他人|未参与|待核|由.{1,14}负责/u.test(bg.text)){
        const start=bg.start+match.index+(/^[。，；]/u.test(match[0])?1:0),end=bg.start+match.index+match[0].length;
        facts.push({start,end,text:body.slice(start,end),kind:'duty',owner:'person'});
      }
      facts.unshift({start:sub.start,end:sub.end,text:body.slice(sub.start,sub.end),kind:'scope',owner:'unknown'});
    }
    const verified=!unresolved&&facts.some(f=>!f.excluded&&(f.owner==='person'||f.kind==='metric'||f.kind==='tech'||h.split&&f.kind==='scope'));
    const end=segment.at(-1)?.end??lines[h.index].end;
    return {name:h.name,aliases:aliasesFor(h.name),ordinal,start:h.start,end,
      headingEnd:lines[h.index+(h.split?1:0)].end,bodyStart:segment[h.split?1:0]?.start??end,...(h.split?{split:true}:{}),stacked:!!col,verified,facts};
  });
  for(const p of projects){
    if(projects.some(o=>o!==p&&(compact(o.name)===compact(p.name)||o.ordinal===p.ordinal))){
      p.verified=false;warnings.push('存在重名或编号冲突，需确认项目版本。');
    }
    if(!p.verified)warnings.push('第 '+p.ordinal+' 项结构或归属不清，请核对原文。');
    else if(!p.facts.some(f=>f.owner==='person'))warnings.push('第 '+p.ordinal+' 项没有明确的个人职责。');
    if(p.facts.some(f=>f.excluded))warnings.push('第 '+p.ordinal+' 项含否定、计划或待核描述，已排除相关断言。');
  }
  return {projects,warnings:[...new Set(warnings)],status:!projects.some(p=>p.verified)?'empty':warnings.length?'partial':'ready'};
}
