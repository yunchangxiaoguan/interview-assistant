// Some PDF exporters put a column of dated project names before a column
// of descriptions. Keep the offsets in the original text, including tabs.
export function datedProjects(body) {
  const date=/(?:19|20)\d{2}[./年-]\d{1,2}月?\s*[-–—~～至到]\s*(?:(?:19|20)\d{2}[./年-]\d{1,2}月?|至今|现在)/u;
  const heads=[], blocks=[];
  for(const m of body.matchAll(/[^\r\n]+/gu)){
    const line=m[0].trim();
    if(/^(?:项目背景|项目介绍|项目描述|项目概述)\s*[：:]/u.test(line))blocks.push(m.index);
    const hit=date.exec(line);
    if(!hit||line.length>125)continue;
    const label=(hit.index===0?line.slice(hit[0].length):line.slice(0,hit.index))
      .trim().replace(/\s+(?:项目经理|个人实践|技术负责人|开发工程师|算法工程师|项目负责人|后端开发|主要开发)$/u,'').replace(/\s+/gu,' ');
    if(!/系统|项目|平台|助手|工具|智能体|引擎|Agent|RAG|知识库/iu.test(label)||
       /公司|大学|学院|[,，。：:；;@]|\d{7}|负责|主导|参与|待确认/u.test(label)||label.length>80)continue;
    heads.push({name:label,heading:m.index});
  }
  const out=[];
  for(let i=0;i<heads.length;){
    const first=heads[i],firstBody=blocks.find(b=>b>first.heading);
    if(!firstBody)break;
    const next=heads.findIndex(h=>h.heading>firstBody);
    const set=heads.slice(i,next<0?heads.length:next);
    i+=set.length;
    const end=heads[i]?.heading??body.length;
    const paragraphs=blocks.filter(b=>b>=firstBody&&b<end);
    if(paragraphs.length!==set.length||set.length>12||firstBody-first.heading>1500||
       new Set(set.map(h=>h.name)).size!==set.length)continue;
    // A stacked header is not proof of ownership. Without an identifiable
    // association between each title and body, leave these as manual drafts.
    const group=set.map((h,n)=>{
      const start=paragraphs[n],limit=paragraphs[n+1]??end;
      const cut=body.slice(start,limit).search(/\r?\n\s*(?:教育背景|教育经历|工作经历|联系方式|自我评价|专业技能|(?:19|20)\d\d[./年-]\d{1,2}\s*[-—~])/u);
      return {...h,start,end:cut<0?limit:start+cut,stacked:set.length>1};
    });
    const signatures=group.map(h=>{
      const label=h.name.match(/[（(]([^()（）]+)[）)]$/u)?.[1]||h.name;
      if(/多\s*agent/iu.test(label))return /多\s*agent/iu;
      if(/react/iu.test(label))return /react/iu;
      if(/rag/iu.test(label))return /rag/iu;
      return null;
    });
    const verified=group.every((h,n)=>!h.stacked||signatures[n]?.test(body.slice(h.start,h.end))) &&
      new Set(signatures.map(String)).size===group.length;
    for(const [n,h] of group.entries())out.push({...h,verified,position:i-group.length+n+1});
  }
  return out;
}

// Suggestions copy the source text. Saving one requires a separate student action.
export function resumeDrafts(doc) {
  const body = doc.text;
  const headings = [...body.matchAll(/(?:^|[\r\n。；，,])\s*(?:#{1,5}\s*)?(?:第\s*([一二三四五六七八九十\d]+)\s*(?:个|项|段)?项目|项目\s*([一二三四五六七八九十\d]+)|项目名称)\s*(?:[：:、]|(?:叫做|叫|是|为))\s*([^\n\r，,。；;｜|]{1,64})/gu)];
  const headingStart = heading => heading ? heading.index + (/^[\r\n。；，,]/u.test(heading[0]) ? 1 : 0) : body.length;
  const summary = body.slice(0, headingStart(headings[0])).trim().slice(0,1800);
  const result = [{title:'已确认个人摘要', text:summary}];
  if(!headings.length){
    const dated=datedProjects(body);
    if(dated.length){
      result[0].text=body.slice(0,dated[0].heading).trim().slice(0,1800);
      for(const h of dated)result.push({
        title:'已确认项目卡 '+h.position+'：'+h.name,
        text:h.verified?body.slice(h.start,h.end).trim():''
      });
    }
  }
  for (const [index, heading] of headings.entries()) {
    const count = heading[1] || heading[2];
    const order = !count ? index+1 : /^\d+$/.test(count) ? Number(count) : ' 一二三四五六七八九十'.indexOf(count);
    if (order < 1 || order > 999) continue;
    const name = heading[3].trim();
    const excerpt = body.slice(headingStart(heading), headingStart(headings[index+1]))
      .split(/\r?\n\s*(?:#{1,5}\s*)?(?:教育背景|教育经历|联系方式|自我评价|专业技能|获奖经历)[：:\s]*(?=\r?\n|$)/u)[0].trim();
    result.push({title:'已确认项目卡 '+order+'：'+name, text:excerpt});
  }
  return result;
}

export function projectDraft(records, text) {
  const used = new Set(records.map(d => Number(d.title.match(/^已确认项目卡\s*(\d+)/u)?.[1])));
  let next = 1;
  while (used.has(next)) next++;
  if (next > 999) throw new Error('项目卡编号已用完，请修改已有项目卡。');
  return { title: '已确认项目卡 '+next+'：', text: text.trim() };
}

export function trialSuggestions(docs) {
  const first = docs.map(doc => doc.title.match(/^已确认项目卡\s*1\s*[：:]\s*([^｜|]+)/u)?.[1].trim()).filter(Boolean);
  const project = first.length === 1 ? first[0] : '';
  return ['请做一个自我介绍。', project ? '请介绍一下'+project+'。' : '请介绍简历上的第一个项目。', '在这个项目里，你主要负责什么？'];
}

// Match the same primary question in the editor, import preview and lookup.
// Question marks and whitespace can themselves be input data. Keep examples
// literal, and never use this display key to rewrite the stored question.
export function personalQuestionKey(value, spoken = false) {
  let q = value.normalize('NFC').trim();
  if (/["'“”‘’「」『』`\r\n\t{}\[\]\\=<>]|正则|通配符|占位符|代码片段|表达式|字符串|https?:\/\//iu.test(q)) return q;
  if (spoken) q = q.replace(/^请问\s*[，,]?\s*/u, '');
  if (spoken && /[？。]$/u.test(q)) {
    q = q.slice(0,-1).trimEnd();
  } else if (/[?？]$/u.test(q)) {
    const body = q.slice(0,-1).trimEnd();
    // A bare token such as a? or a trailing digit is ambiguous. Permit a
    // named technology at the end of a question such as “什么是 RAG?”.
    const namedTerm = /什么|如何|为何|怎样|是否|怎么/u.test(body) && /\s[A-Z][A-Za-z0-9-]+$/u.test(body);
    if (/\p{Script=Han}$/u.test(body) || namedTerm) q = body;
  }
  q = q.replace(/\s+/gu, ' ');
  return spoken ? q.replace(/(?<=\p{Script=Han}) | (?=\p{Script=Han})/gu, '') : q;
}

// This is a browsing aid. It never decides which answer or personal evidence to use.
export function similarStudyQuestions(query, catalog, disabled = new Set()) {
  function tokens(raw) {
    const text=raw.normalize('NFKC').toLowerCase()
      .replace(/检索增强生成/g,' rag ').replace(/智能体/g,' agent ')
      .replace(/工作流程|固定流程|workflow/g,'工作流')
      .replace(/embedding|稠密检索|语义搜索|语义检索/g,'向量检索')
      .replace(/关键词搜索|关键字检索|词项检索|字面检索|稀疏检索/g,'关键词检索')
      .replace(/重排序|重新排序|精排|reranker|rerank/g,'重排')
      .replace(/切分|切块|切片|分段|chunk(?:ing)?/g,'分块')
      .replace(/元信息|metadata/g,'元数据')
      .replace(/文字识别|图文识别/g,' ocr ').replace(/检查点|checkpoint/g,'检查点')
      .replace(/评估|测评/g,'评测').replace(/回滚|回退/g,'回滚')
      .replace(/双塔|bi-encoder/g,'双编码器').replace(/cross-encoder/g,'交叉编码器')
      .replace(/状态字段|state\b/g,'状态').replace(/倒数排名融合/g,' rrf ')
      .replace(/top\s*(\d+)/g,'top$1')
      .replace(/为什么|怎么|哪些|如何|什么时候|是否|需要|应该|怎样|什么|如果|可以|能够|就是|具体|介绍|一下|一般|通常|这个|现在|那个|时候|请问|面试官|你们|我们|还是|问题|做法|操作|一个|这块|分别|那么/g,' ');
    const out=new Set();
    for(const [part] of text.matchAll(/[a-z]+\d*(?:@\d+)?|\p{Script=Han}+/gu)){
      if(/^[a-z]/.test(part)){if(part.length>=2)out.add(part);continue;}
      for(let i=1;i<part.length;i++)out.add(part.slice(i-1,i+1));
    }
    return out;
  }
  const phrase=query.slice(0,600);
  const contract=/工具|接口|函数/u.test(phrase)&&/传什么|传哪些|传入|入参/u.test(phrase)&&/返回什么|返回值|出参/u.test(phrase);
  const goal=tokens(phrase+(contract?' 输入输出 参数 返回值':''));
  if(!goal.size)return [];
  const freq=new Map(),records=[];
  let ordinary=0;
  for(const row of catalog){
    if(disabled.has(row.id))continue;
    const title=tokens([row.question,...(row.aliases||[]).filter(s=>s!==row.spokenForm)].join(' '));
    const body=tokens([row.topic,row.answer,...(row.followups||[]).map(x=>x.question)].join(' '));
    // Calculations and quizzes should not dilute the ranking of standalone technical topics.
    if(!row.choice){
      ordinary++;
      for(const term of title)freq.set(term,(freq.get(term)||0)+1);
    }
    records.push({row,title,body});
  }
  const hits=[];
  for(const {row,title,body} of records){
    let score=0,keywords=0,rare=false;
    for(const term of goal){
      const count=freq.get(term)||0;
      const weight=Math.log(1+(ordinary||records.length)/(count+1));
      if(title.has(term)){
        score+=weight;keywords++;
        if(count<=12)rare=true;
      }else if(body.has(term))score+=weight*.24;
    }
    if(row.spokenForm&&row.spokenForm===query.trim()){hits.push({row,score:10000});continue;}
    if(keywords<2&&!rare)continue;
    if(row.choice){
      // A single rare term is weak evidence for a worked example.
      const exact=[row.question,...row.aliases||[]].includes(query.trim());
      if(!exact&&(keywords<3||keywords<.28*title.size))continue;
      if(exact)score+=100;
    }
    // Allow short, focused questions to rank beside long scenario cards.
    hits.push({row,score:score/(1+.012*title.size)});
  }
  return hits.sort((a,b)=>b.score-a.score||a.row.id-b.row.id).slice(0,5).map(x=>x.row);
}
