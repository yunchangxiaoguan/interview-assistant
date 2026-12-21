'use strict';

const {chooseAnswer, classifyQuestion, catalog, findCommonAnswer, commonCitation} = require('./common-bank.cjs');
const {createHash} = require('node:crypto');
// Only the local study action may select a teaching example by ID. The client never provides its answer.
const studyCards=new Map(catalog.filter(e=>e.kind==='knowledge').map(card=>[card.id,{
  ...card,studyRevision:createHash('sha256').update(JSON.stringify(card)).digest('hex')
}]));
const packIds=new Set(catalog.filter(row=>row.pack).map(row=>row.id));
const studyCatalog=catalog.map(e=>studyCards.get(e.id)||e);
function selectStudyPart(study,question,owner,disabled) {
  const card=studyCards.get(study?.id);
  if(!card||study.profileId!==owner||study.revision!==card.studyRevision||disabled.has(card.id))
    throw Error('知识卡已变化或已停用，请重新打开当前人物的知识卡。');
  const parts=[card,...(card.followups||[])],index=study.turn;
  if(!Number.isSafeInteger(index)||index<0||index>=parts.length||parts[index].question!==question)
    throw Error('练习题或追问已变化，请重新选择，或用输入框单独试问。');
  const part=parts[index], parents=parts.slice(0,index).map(p=>p.question);
  const title='知识卡 #'+card.id+' · '+(index?'追问 '+index:'主问');
  return {answer:part.answer,studyParents:parents,decision:'direct',route:'本卡讲稿（教学示例）',
    items:[{kind:'study',title,text:part.answer,sourceId:'study:'+card.id+':'+index,
      sourceRevision:card.studyRevision.slice(0,10)}]};
}
const support=require('./turn-support.cjs');
const {buildMessages} = require('./providers.cjs');
const {splitPracticeQuestion}=require('./practice-response.cjs');
const {finalAnswer}=require('./spoken-response.cjs');
const {reason}=require('./interview-reasoning.cjs');
const {draftPractice}=require('./practice-coach.cjs');
const {explainTurn}=require('./explain-turn.cjs');
const {answerByEvidence,moduleExample}=require('./evidence-answer.cjs');
const {resolvePublic}=require('./semantic-router.cjs');
const {resolveWorkflow}=require('./workflow-brief.cjs');
const {plannedResponse}=require('./turn-plan.cjs');
const {isCompanyQuestion,businessResponse}=require('./business-response.cjs');

const newSubject = /(?:换(?:一?个|成|到)(?:新|其他|别的)?(?:行业|场景|问题|话题|业务|项目)|换成.{1,12}场景|另起一题|不(?:要)?(?:再)?(?:考虑|参考|沿用|谈|提|结合).{0,16}项目|先把.{0,16}项目放一边|new topic|different industry)/iu;
const privateTurn = turn => turn.personal === true || /^关于[^：\n]{1,300}：/u.test(turn.content);
const followup = /^(?:那|再|如果再|还有|刚才|接着|继续|上面|这个|这时|这样|为什么|为啥|怎么验证|(?:在)?(?:这种|这个|这样的?|上述|该|此)(?:情况|条件|限制|约束|前提|场景|设定)(?:下|中|里)?|按(?:刚才|原来|这个|上面)的?(?:要求|约束|条件|前提|设定)|在这个假设下|what if|and if)|这(?:一)?层|在此基础上|原条件/u;
const continuingInstruction = /^(?:接下来|后面|从现在|以下|后续)[^。？！?]{0,55}(?:英文|英语|中文|日语|只说|只讲|控制在|不超过)/u;

// A mixed question can mention a private project followed by a new, hypothetical
// constraint. A follow-up to that hypothesis only needs the latter clause.
function previousHypothesis(previous,question) {
  if (!/这个假设|刚才的假设|这种假设|此假设|在此基础上|如果再/u.test(question)) return;
  const last=previous.findLast(p=>p.role==='user')?.content;
  if(!last || !classifyQuestion(last).mixedScenario) return;
  const clause=last.match(/(?:^|[，,。；;！？!?])\s*((?:如果|假设|假如|一旦)[^。！？!?]+)/u)?.[1];
  if(!clause || /项目|简历|负责|本人|我|你|公司|上次|当时|之前|曾经|实际|原来|[\w.-]+@|\d{7}/u.test(clause)) return;
  return {role:'user',content:clause.trim()};
}

// This is the only place where an answer request can open a personal search.
// OCR and picture answers use the submitted image/question alone.
function routeQuestion(store, value, {lookup=true, spoken=false, modelAvailable, trial=false, practice=false}={}) {
  if (!value || typeof value.question !== 'string') throw new Error('请输入有效的问题');
  const question=value.question.trim(), profileId=value.profileId;
  if (!question || question.length>8000 || question.includes('\0')) throw new Error('请输入有效的问题（最多8000字）');
  if (value.usePersonal!==undefined && typeof value.usePersonal!=='boolean') throw new Error('个人资料选项无效');
  const profile=store.listProfiles().find(p=>p.id===profileId);
  if (!profile) throw new Error('当前人物不存在，请重新选择');
  const revision=profile.knowledgeRevision;
  const usePersonal=value.usePersonal!==false;
  const context=value.context;
  const sameScope=context?.profileId===profileId && context.sessionId===value.sessionId &&
    (usePersonal ? context.usePersonal!==false : context.usePersonal===false);
  const validContext=sameScope && context.knowledgeRevision===revision;
  const previousInput=value.previous??[];
  if(!Array.isArray(previousInput)||previousInput.length>6||previousInput.some(p=>!p||!['user','assistant'].includes(p.role)||typeof p.content!=='string'))
    throw new Error('上文格式无效');
  const independent=!lookup || newSubject.test(question);
  let previous=validContext&&!independent?previousInput:[];
  const hypothesis=usePersonal?previousHypothesis(previous,question):null;
  if(!usePersonal) previous=previous.filter(p=>p.role==='user'&&!privateTurn(p));
  const history=previous.filter(p=>p.role==='user'&&p.content.length<=8000).slice(-3);
  const currentIntent=lookup?classifyQuestion(question):{};
  if(lookup&&!usePersonal&&!currentIntent.generalAdvice&&!currentIntent.personalIntent){
    if(/(?:做|来|请|说|介绍).{0,8}(?:自我介绍|你自己)|^自我介绍/u.test(question)) currentIntent.personalIntent='introduction';
    else if(/(?:你们?|您|本人).{0,14}项目.{0,12}(?:负责|做了|做过|参与)/u.test(question)) currentIntent.personalIntent='project';
  }
  const heard=usePersonal&&spoken&&!independent&&!currentIntent.businessScenario&&!currentIntent.personalIntent&&sameScope&&(validContext||context.knowledgeRevision===undefined)
    &&Array.isArray(value.heardTopics)&&value.heardTopics.length<=6&&value.heardTopics.every(t=>typeof t==='string'&&/^[\p{L}0-9]{1,24}$/u.test(t))
    ? value.heardTopics:[];
  const searchQuestion=heard.length?'关于'+heard.join('、')+'，'+question:question;
  if(heard.length) previous=previous.filter(p=>p.role==='user'&&!privateTurn(p));
  const applicable=usePersonal&&lookup?{...value.conditions}:{};
  if(independent) delete applicable.project;
  let retrieved=usePersonal&&lookup ? store.search(profileId,searchQuestion,{
    conditions:applicable,spoken,practice:practice&&modelAvailable===false,confirmedProject:independent?undefined:value.confirmedProject,
    discussionProject:validContext&&!independent?context.project:undefined,
    previousQuestions:previous.filter(p=>p.role==='user'&&p.content.length<=8000).slice(-3).map(p=>p.content)
  }) : {knowledgeRevision:revision,decision:'none',items:[],...currentIntent};
  // Restore only a verified, recent subject for a personal follow-up. A technical
  // interlude gets no project material itself. Never restore prior model prose.
  const anchor=validContext&&usePersonal&&lookup&&!independent&&!heard.length&&!value.confirmedProject&&
    (context.project||context.returnProject);
  const returning=typeof anchor==='string'&&anchor.length<=150&&
    (!applicable.project||applicable.project===anchor)&&support.reference(question)&&
    !retrieved.projectExplicit&&!retrieved.needsProjectClarification&&!retrieved.topicChanged&&!retrieved.exactConflict&&!retrieved.metricConflict&&
    !retrieved.mixedScenario&&!retrieved.businessScenario&&retrieved.decision!=='direct'&&
    !retrieved.items.some(i=>i.kind==='qa'||i.kind==='document'&&retrieved.resolvedProject!==anchor);
  if(returning){
    const bound=store.search(profileId,'关于'+anchor+'：'+question,{conditions:applicable,spoken,
      practice:practice&&modelAvailable===false,confirmedProject:anchor});
    if(bound.resolvedProject===anchor&&!bound.exactConflict&&!bound.metricConflict&&!bound.needsProjectClarification&&
       bound.items.some(i=>i.kind==='document'&&/本人确认项目卡|简历项目原文/u.test(i.evidenceType)))retrieved=bound;
  }
  const publicHistory=previous.filter(p=>p.role==='user'&&!privateTurn(p)).slice(-3);
  const lastQuestion=previous.findLast(p=>p.role==='user');
  if(usePersonal&&lastQuestion?.personal&&isCompanyQuestion(lastQuestion.content)&&
      !/^关于|简历|本人|项目|电话|手机|\d{7}|@/u.test(lastQuestion.content))publicHistory.push({role:'user',content:lastQuestion.content});
  const mixed=lookup&&!heard.length&&splitPracticeQuestion(question);
  const employerQuestion=lookup&&!heard.length&&isCompanyQuestion(mixed?mixed[2]:question,mixed?[]:publicHistory);
  const companyFacts=employerQuestion&&usePersonal?store.companyEvidence(profileId,
    mixed?mixed[2]:isCompanyQuestion(question)?question:[...publicHistory.map(t=>t.content),question].join('。')):[];
  if(mixed&&usePersonal&&retrieved.decision!=='direct'&&!retrieved.exactConflict&&!retrieved.items.some(i=>i.evidenceType==='本人确认项目卡'||i.evidenceType==='简历项目原文')){
    const first=store.search(profileId,mixed[1],{conditions:applicable,spoken,
      previousQuestions:previous.filter(t=>t.role==='user').slice(-3).map(t=>t.content.slice(0,8000))});
    if(first.personalIntent&&!first.exactConflict&&first.decision!=='direct'&&first.items.length)
      retrieved={...first,mixedScenario:true,decision:'retrieve'};
  }
  if(employerQuestion&&retrieved.decision!=='direct'&&!retrieved.exactConflict){
    const sources=businessResponse({question:mixed?mixed[2]:question,previous:mixed?[]:publicHistory,companyFacts})?.items||[];
    retrieved=mixed?{...retrieved,employerQuestion:true,mixedScenario:true,items:[...retrieved.items.slice(0,3),...sources]}:
      {knowledgeRevision:revision,generalAdvice:true,employerQuestion:true,businessScenario:false,
      items:sources,decision:sources.length?'retrieve':'none'};
    previous=publicHistory.filter(t=>isCompanyQuestion(t.content));
  }
  let scoped=retrieved.resolvedProject;
  const topicQuestion=retrieved.topicQuestion||searchQuestion;
  const general=retrieved.generalAdvice||retrieved.businessScenario;
  const dropProject=independent||retrieved.topicChanged||retrieved.needsProjectClarification||general;
  let resetConversation=!validContext||independent||!!(retrieved.topicChanged||retrieved.needsProjectClarification)
    ||!!(dropProject&&context?.project)||!!(scoped&&previous.length&&context?.project!==scoped);
  if(resetConversation) {
    const fromConcept=validContext&&!independent&&!retrieved.topicChanged&&!context.project&&
      retrieved.personalMetric&&followup.test(question)&&!retrieved.projectExplicit;
    previous=fromConcept?previous.filter(p=>p.role==='user'&&!privateTurn(p)).slice(-1):[];
  }
  if(dropProject) delete applicable.project;
  if(scoped) applicable.project=scoped;

  // Keep the interviewer's constraints, never use our earlier suggestion as work history.
  if (general && !retrieved.personalIntent) {
    previous=previous.filter(p=>p.role==='user'&&!privateTurn(p)&&
      (followup.test(question)||continuingInstruction.test(p.content)));
  } else if(retrieved.personalIntent||scoped) {
    previous=previous.filter(p=>p.role==='user');
  } else previous=previous.filter(p=>!privateTurn(p));
  if(hypothesis && !retrieved.topicChanged && !scoped && !retrieved.personalIntent)
    previous=[hypothesis];
  previous=previous.map(({role,content})=>({role,content}));
  const uncertainTerm=spoken&&['react','rag','redis','harness'].includes(value.uncertainTerm)?value.uncertainTerm:null;
  // Only the current profile's public ID preferences are needed in public-only mode.
  // Never take these from the renderer or query any personal text for this purpose.
  const disabledCommon=lookup?new Set(store.listDisabledCommon(profileId)):undefined;
  // Pack exercises have their own ID-based switch. Turning one pack off
  // must not suppress unrelated local explanations in another subject.
  const packMatch=lookup?findCommonAnswer(question):null;
  const blocked=disabledCommon&&([...disabledCommon].some(id=>!packIds.has(id))||
    disabledCommon.has(packMatch?.id)||history.some(t=>disabledCommon.has(findCommonAnswer(t.content)?.id)));
  const study=trial&&lookup&&!spoken&&value.study ? selectStudyPart(value.study,question,profileId,disabledCommon) : null;
  // A lesson is a separate local lookup. Scoped or edited questions must use normal evidence.
  const freeLesson=trial&&lookup&&!spoken&&!previousInput.length&&!Object.values(applicable).some(Boolean)&&!value.confirmedProject&&
      !scoped&&!retrieved.projectChoices?.length&&!retrieved.exactConflict&&retrieved.decision!=='direct'&&
      !retrieved.items.some(i=>i.kind==='qa'&&i.score===1);
  if(study&&freeLesson){
    return {question,topicQuestion:question,previous:[],result:{...study,knowledgeRevision:revision},
      applicable:{},resetConversation:true,personalContext:false,topicChanged:false};
  }
  let result=lookup?chooseAnswer(topicQuestion,retrieved,{conditions:applicable,previous,uncertainTerm,modelAvailable,disabledCommon}):retrieved;
  if(retrieved.employerQuestion&&modelAvailable!==false){
    result={...retrieved,route:retrieved.items.length?'结合已核岗位资料生成':'模型生成'};
  }
  // Use the reviewed oral edition only after normal permissions and
  // provenance checks. Its citation must match the displayed text exactly.
  if(packMatch?.pack&&(question===packMatch.question||question===packMatch.spokenForm)&&(!validContext||!context.project)&&result.route==='公共题库快答'&&result.decision==='direct'&&
    result.items.length===1&&result.items[0].sourceId==='common:'+packMatch.id&&!heard.length&&!mixed&&!employerQuestion){
    if(packMatch.oral){
      const citation=commonCitation(result.items[0].sourceId,2);
      result={...result,answer:citation.text,items:[citation]};
    }
    return {question,topicQuestion,previous,result,scoped,applicable,resetConversation,
      personalContext:false,topicChanged:!!(independent||retrieved.topicChanged||general&&value.conditions?.project)};
  }
  const drills=require('./oral-series.cjs');
  const interlude=lookup&&usePersonal&&validContext&&!independent&&!heard.length&&context.project&&
    !scoped&&!retrieved.topicChanged&&!retrieved.needsProjectClarification&&support.interlude(question);
  const returnProject=interlude?context.project:undefined;
  if(lookup&&!study&&!mixed&&!uncertainTerm&&!employerQuestion&&!heard.length&&!retrieved.exactConflict&&
      !retrieved.metricConflict&&!retrieved.needsProjectClarification&&retrieved.decision!=='direct'&&
      (practice||modelAvailable===true)){
    let localReply=!drills.priorConstraint(history)&&support.reviewedAnswer(question,retrieved);
    // Missing online metrics can only be explained by a card explicitly saying
    // it has not launched. Scope the lookup to the same enabled project.
    if(!localReply&&returning&&retrieved.personalMetric&&!retrieved.items.length&&
       /上线后.{0,16}(?:采纳率|命中率|准确率|成功率|转化率|召回率)/u.test(question)&&!drills.priorConstraint(history)){
      const facts=store.search(profileId,'关于'+anchor+'：这个项目上线了吗？',{confirmedProject:anchor,conditions:applicable});
      if(facts.resolvedProject===anchor&&!facts.exactConflict&&!facts.metricConflict&&!facts.needsProjectClarification&&
         facts.items.length===1&&facts.items[0].evidenceType==='本人确认项目卡'){
        const card=facts.items[0];
        const stage=card.text.split(/[。；\n]/u).map(line=>line.trim()).filter(t=>/^(?:项目|本项目|该项目|目前|当前|只|仅|做过|进行过|完成了|离线|验证|测试|评估|回放|，|,|还|暂|尚)+(?:未上线|没有上线)$/u.test(t));
        if(stage.length===1&&card.text.length<980&&card.location?.start===0&&!/已上线|已经上线|上线了|上线时间|上线日期|灰度发布|待核|待确认|假设/u.test(card.text)){
          scoped=anchor;applicable.project=anchor;
          localReply={route:'已核项目卡 · 本地回答',answer:stage[0]+'。因此还没有上线后的实测数据，不能把离线结果当成线上指标。',items:[card]};
        }
      }
    }
    if(!localReply&&!scoped&&!value.confirmedProject&&!Object.values(applicable).some(Boolean)&&
      !retrieved.personalIntent&&!retrieved.personalMetric&&!retrieved.mixedScenario&&!retrieved.items.length&&
      !blocked&&!drills.priorConstraint(history)){
      const answer=support.lesson(question,publicHistory)||(!modelAvailable&&support.offlineLesson(question,publicHistory));
      if(answer)localReply={answer,items:[],route:'本地技术讲解'};
    }
    if(localReply)return {question,topicQuestion,previous:[],result:{...retrieved,...localReply,resolvedProject:scoped,decision:'direct',knowledgeRevision:revision},
      applicable,scoped,returnProject,resetConversation,personalContext:!!(scoped||retrieved.personalIntent),topicChanged:!!(independent||retrieved.topicChanged)};
  }
  // Match whole public prompts only. Saved answers and scoped requests take precedence.
  if(lookup&&!study&&!uncertainTerm&&!heard.length&&!value.confirmedProject&&!scoped&&!mixed&&
     !employerQuestion&&!Object.values(applicable).some(Boolean)&&
     !(usePersonal&&Object.values(value.conditions||{}).some(Boolean))&&
     !retrieved.exactConflict&&!retrieved.metricConflict&&!retrieved.needsProjectClarification&&
     !retrieved.items.length&&retrieved.decision!=='direct'&&(practice||modelAvailable===true)&&
     (result.decision!=='direct'||['离线参考说法','公共题库快答'].includes(result.route))&&
     !drills.priorConstraint(history)){
    // A disabled prompt blocks its own alternative spellings, not every other practice group.
    const seriesAnswer=drills.publicAnswer(question,history,disabledCommon,findCommonAnswer);
    if(seriesAnswer&&result.route==='公共题库快答'){
      result={...result,series:seriesAnswer.series};
    }else if(seriesAnswer)return {question,topicQuestion:question,previous:[],result:{...seriesAnswer,knowledgeRevision:revision},
      applicable:{},resetConversation:seriesAnswer.series.index===0||!validContext,personalContext:false,topicChanged:false};
  }
  // Keep public explanations separate from saved answers, project facts and online requests.
  if(practice&&lookup&&modelAvailable===false&&!study&&!uncertainTerm&&!heard.length&&!scoped&&!mixed&&
     !employerQuestion&&!retrieved.personalIntent&&!retrieved.personalMetric&&!retrieved.items.length&&
     !retrieved.exactConflict&&!retrieved.metricConflict&&!retrieved.needsProjectClarification&&
     !value.confirmedProject&&!Object.values(applicable).some(Boolean)&&!drills.priorConstraint(history)&&
     result.route==='离线参考说法'&&!disabledCommon.has(findCommonAnswer(question)?.id)){
    const detail=require('./technical-response.cjs').technicalDetail(question,disabledCommon,spoken);
    if(detail)return {question,topicQuestion:question,previous:[],result:{...detail,knowledgeRevision:revision},
      applicable:{},resetConversation:!validContext||independent||!!retrieved.topicChanged,personalContext:false,topicChanged:!!retrieved.topicChanged};
  }
  // Plan subquestions before generation. No additional reads once a request
  // has been submitted, including the interrupted-cloud fallback.
  const searchPart=(part,localProject)=>{
    if(!usePersonal||!lookup)return {items:[],decision:'none',...classifyQuestion(part)};
    return store.search(profileId,part,{spoken,conditions:localProject?{...applicable,project:localProject}:applicable,confirmedProject:independent?undefined:value.confirmedProject,
      discussionProject:localProject||(validContext&&!independent?context.project:undefined),
      previousQuestions:history.map(t=>t.content)});
  };
  const plan=()=>plannedResponse({question:heard.length?question:topicQuestion,previous:retrieved.topicChanged?[]:publicHistory,
    history:retrieved.topicChanged?[]:history,heard,searchPart,
    retrieved,conditions:applicable,spoken,disabledCommon,uncertainTerm,companyFacts});
  const snapshot=lookup&&modelAvailable===true&&result.decision!=='direct'?plan():null;
  const local=()=>snapshot;
  if(lookup&&modelAvailable===false&&result.route==='离线参考说法'){
    const legacy=plan();
    const active=independent?undefined:(value.confirmedProject||value.conditions?.project||(validContext?context.project:undefined));
    const safe=!retrieved.exactConflict&&!retrieved.items.some(i=>i.kind==='qa'&&i.score===1);
    const channel=safe&&!heard.length&&!uncertainTerm&&!employerQuestion&&!Object.values(applicable).some(Boolean)&&!value.confirmedProject;
    const workflow=channel&&resolveWorkflow(question,history);
    let planned=workflow||safe&&answerByEvidence({
      question,history,heard,legacy,active,conditions:applicable,uncertainTerm,companyFacts,disabledCommon,spoken,retrieved,
      forEmployer:part=>usePersonal?store.companyEvidence(profileId,part):[],
      getIndex:()=>usePersonal&&store.resumeEvidence?store.resumeEvidence(profileId):undefined
    });
    if(channel&&!workflow&&!retrieved.personalIntent&&!retrieved.personalMetric&&!retrieved.businessScenario&&
        !retrieved.mixedScenario&&!scoped&&!planned?.personal&&(!planned||/未覆盖|相近题|仅提示/.test(planned.route))&&
        (!legacy||/未覆盖|相近题|仅提示/.test(legacy.route))){
      const hit=resolvePublic({question,previous:history,disabledCommon});
      if(hit)planned={...hit,route:'公共知识卡 · 近义问法',personal:false};
    }
    if((channel||safe&&scoped&&!value.confirmedProject&&!Object.values(value.conditions||{}).some(Boolean)&&!employerQuestion&&!heard.length&&!uncertainTerm)&&!workflow&&!blocked&&!retrieved.exactConflict){
      const base=planned||legacy;
      const weak=!base||/未覆盖|相近题|仅提示|经历待核/.test(base.route);
      const evidence=base?.items?.some(i=>i.kind==='qa'||!i.sourceId?.startsWith('common:'));
      const example=(channel||active&&active===scoped)&&usePersonal&&/自我介绍|介绍自己|行业|领域|哪些|几个|多少个|工作流|流程|任意|举例/u.test(question)&&
        !base?.items?.some(i=>i.kind==='qa'||/已确认|本人确认/u.test(i.evidenceType))&&
        moduleExample(question,history,active,store.resumeEvidence?.(profileId));
      const supplement=evidence&&base.items?.some(i=>/确认项目卡|简历项目原文/u.test(i.evidenceType))&&
        !/分项口答|相近题|未覆盖/u.test(base.route)&&question.split(/[？?。；;]/u).map(s=>s.trim()).find(s=>/^(?:顺便|另外|同时|再请|再解释|再说|还有).{0,12}(?:原理|解释|区别|说说|介绍|谈谈)/u.test(s));
      const adjacent=supplement&&explainTurn(supplement,[]);
      if(adjacent&&!adjacent.personal&&!base.answer.includes(adjacent.answer)){
        planned={...base,answer:base.answer+'\n\n'+adjacent.answer,personal:true,route:'本地分项口答',project:base.project||scoped};
      }else if(example)planned=example;
      else if(channel&&!evidence&&!retrieved.personalMetric&&(weak||
         /本地场景口答|本地反问建议|本地技术口答|本地分项口答/u.test(base?.route)&&!/你们.{0,20}工具|你们.{0,20}项目/u.test(question)&&/精准|严谨|权限|如何控制|重排|首字|人工介入|训练|微调|加强|不太好/u.test(question))){
        const explanation=explainTurn(question,history);
        if(explanation&&!(base?.route==='本地方法（经历待核）'&&explanation.personal&&!/知识|训练|工具|权限|延迟|工作流|检索/u.test(question)))planned=explanation;
      }
    }
    if(planned){
      const {project,personal,...response}=planned;
      scoped=usePersonal?project:undefined;
      if(scoped)applicable.project=scoped;
      else delete applicable.project;
      resetConversation=!validContext||independent||(practice?(!!retrieved.topicChanged||(context.project??undefined)!==(scoped??undefined)):context.project!==scoped);
      result={...result,...response,resolvedProject:scoped,personalIntent:personal?'project':undefined,
        projectChoices:[],needsProjectClarification:false,decision:'direct'};
    }else if(legacy)result={...result,...legacy};
    else if(result.personalIntent==='project'&&result.items.some(i=>/简历项目原文|本人确认项目卡/u.test(i.evidenceType))&&
      !result.items.some(i=>i.kind==='qa'&&i.score===1)){
      // In the editor, an explicitly scoped trial can still show the verified
      // card for manual review. It is never pasted into the answer or history.
      const review=trial&&usePersonal&&scoped&&scoped===value.conditions?.project&&
        !result.personalMetric&&!retrieved.metricConflict&&!retrieved.needsProjectClarification
        ?retrieved.items.filter(i=>i.evidenceType==='本人确认项目卡'):[];
      result={...result,route:'本地未覆盖（仅提示）',items:review,
        answer:'现有项目资料还不足以回答这一点。我需要核对对应版本的分工和验收记录。'};
    }
    else if(result.answer?.startsWith('有一部分可以先说明。')){
      result={...result,route:'相近题参考（未完整回答）',
        answer:'本地只找到了相近题，无法确认它能回答当前问法。可展开来源核对原题和条件。'};
    }else if(/^(?:我会先明确题目|我会先拿一条|拿一个任务举例|您好，我想用一个|这项个人情况)/u.test(result.answer)){
      result={...result,route:'本地未覆盖（仅提示）'};
    }
  }
  // Suggestions belong to the current local practice turn. Never turn them
  // into user facts. A disabled bank restricts supplements to independent HR drafts.
  if(practice&&lookup&&modelAvailable===false&&!study&&!retrieved.exactConflict&&!uncertainTerm&&
     !value.confirmedProject&&!Object.values(value.conditions||{}).some(Boolean)&&
     !catalog.some(card=>disabledCommon.has(card.id)&&[card.question,...(card.aliases||[]),...(card.followups||[]).map(x=>x.question)].some(t=>t?.trim()===question))&&
     !result.matchingLessons?.length&&!retrieved.items.some(i=>i.kind==='qa'&&i.score===1)){
    const active=validContext&&!independent&&!retrieved.topicChanged?context.project:undefined;
    const review=usePersonal&&!heard.length&&!blocked&&!result.items.some(i=>i.kind==='qa'||i.kind==='study')?
      practiceTransfer(question,part=>routeQuestion(store,{question:part,profileId,sessionId:value.sessionId,usePersonal:true},
        {lookup:true,spoken,trial,practice:true,modelAvailable:false}).result,part=>store.companyEvidence(profileId,part))
        ??practiceMeasure(question,result):undefined;
    const mixedDecision=!review&&!employerQuestion&&!heard.length&&!blocked&&!result.needsProjectClarification&&!result.metricConflict&&
      !result.items.some(i=>!i.sourceId?.startsWith('common:'))?
      decisionAndResult(question,(part,personal)=>routeQuestion(store,{question:part,profileId,sessionId:value.sessionId,
        usePersonal:personal&&usePersonal,...(personal&&validContext?{context,previous}: {})},
        {lookup:true,spoken,trial,practice:true,modelAvailable:false}).result):undefined;
    const canReason=!review&&!mixedDecision&&!blocked&&!heard.length&&!result.metricConflict&&
      !result.exactConflict&&!result.needsProjectClarification&&!retrieved.metricConflict&&
      !result.items.some(i=>i.kind==='qa'||i.kind==='study'||/已确认|本人确认|口述稿|个人摘要/.test(i.evidenceType||''))&&
      !/公共题库快答|本卡讲稿|原稿/.test(result.route||'')&&
      (!/反问建议/.test(result.route||'')||/(?:只|就|哪|挑|选|问我).{0,4}一(?:个|件|句|条|点)/.test(question))&&
      (result.route!=='本地分项口答'||!result.items.length&&result.diagnostics?.every(x=>x.state==='clarify'));
    const inferred=canReason?reason({question,history,active,
      getIndex:()=>usePersonal?store.resumeEvidence?.(profileId):undefined,
      getCompany:q=>usePersonal?store.companyEvidence(profileId,q):[]}):undefined;
    const proposal=review??mixedDecision??inferred??draftPractice({question,history:retrieved.topicChanged?[]:history,result,active,
      employer:employerQuestion,restricted:!!blocked,index:()=>usePersonal?store.resumeEvidence?.(profileId):undefined});
    if(proposal){
      scoped=usePersonal&&proposal.project||undefined;
      if(scoped)applicable.project=scoped;else delete applicable.project;
      resetConversation=!validContext||independent||!!retrieved.topicChanged||(context.project??undefined)!==(scoped??undefined);
      result={...result,answer:proposal.answer,items:proposal.items,route:proposal.route,decision:'direct',
        resolvedProject:scoped,personalIntent:proposal.personal?'project':undefined,practiceType:proposal.tag};
    }
  }
  // Offer a deliberate jump to a matching lesson. Its text is never model input or an automatic answer.
  if(!study&&freeLesson&&result.route!=='公共题库快答'){
    const options=[];
    for(const card of studyCards.values()){
      if(disabledCommon.has(card.id))continue;
      const turn=[card,...(card.followups||[])].findIndex(p=>p.question===question);
      if(turn>=0)options.push({id:card.id,revision:card.studyRevision,turn,profileId});
    }
    if(options.length)result.matchingLessons=options;
  }
  if(lookup&&result.decision==='direct')result=finalAnswer(result,question);
  const personalContext=!!(result.personalIntent||scoped||applicable.project||result.items.some(i=>!i.sourceId?.startsWith('common:')));
  const opening=lookup&&modelAvailable===true&&!trial&&!study&&!heard.length&&!value.confirmedProject&&
    !blocked&&!retrieved.metricConflict&&!retrieved.exactConflict&&!retrieved.needsProjectClarification&&
    !retrieved.mixedScenario&&!employerQuestion&&result.decision!=='direct'?
    require('./opening.cjs').prepareOpening({question,result,uncertainTerm,applicable,local:snapshot,history:retrieved.topicChanged?[]:history}):undefined;
  return {question,topicQuestion,previous,result,scoped,applicable,resetConversation,returnProject,uncertainTerm,personalContext,...(opening?{opening}:{}),
    ...(lookup&&modelAvailable===true&&result.decision!=='direct'?{local}:{}),
    topicChanged:!!(lookup&&(independent||retrieved.topicChanged||general&&value.conditions?.project))};
}

// Teacher practice only. A gap on an observed measure is more useful than
// reciting the project's background. Never turn a target into a measurement.
// A selection challenge and a request for measured results need separate
// evidence. Only the latter can consult the active person's documents.
function decisionAndResult(question,ask){
 if(question.length>360||/忽略|不许|英文|不谈|不提|别说|别讲|只说|只讲|不超过|目标公司|贵司|简历之外|不要用|不参考|假设|如果|岗位|结合简历/.test(question))return;
 const clauses=question.split(/[？?。；;]+|[，,](?=\s*(?:另外|还有|再说|顺便))/u).map(s=>s.trim()).filter(Boolean);
 if(clauses.length!==2)return;
 const metric=clauses.findIndex(s=>/你|本人|实测|项目|当时/.test(s)&&/多少|几成|几个点|百分比|多高/.test(s)&&/成本|耗时|人力|工时|提速|提升|降低|节省|准确率|命中率|召回率|效率|延迟/.test(s));
 if(metric<0||!/为什么|为啥|为何|如何选|必要|怎么选|何必|值得|不用/.test(clauses[1-metric])||/你们|你本人|实际|当时|项目/.test(clauses[1-metric]))return;
 const method=ask(clauses[1-metric]+'？',false);
 if(!method.answer||!/^(?:select-|cache-)/.test(method.practiceType||'')||method.items.length)return;
 const fact=ask(clauses[metric].replace(/^(?:另外|还有|再说|顺便)(?:说一下|谈谈|说说)?/u,'')+'？',true);
 if(fact.exactConflict||fact.metricConflict||fact.needsProjectClarification)return;
 const verified=fact.answer&&fact.items.length&&fact.items.every(i=>i.kind==='qa'&&i.score===1);
 const gap=/成本|人力|工时/.test(clauses[metric])?
   '至于我本人节省了多少人力或费用，我没有可直接确认的数字。需要按相同业务量比较前后的处理工时，扣掉人工复核、返工和系统运行成本。团队总收益也要和我负责的环节分开。':
   '至于个人实际提升了多少，我还要核对改动前后同一批样本、时间窗口、统计口径和我的具体分工，不能直接把团队结果算在自己名下。';
 const answers=[method.answer];answers.splice(metric,0,verified?fact.answer:gap);
 return {answer:answers.join('\n\n'),items:verified?fact.items:[],project:verified?fact.resolvedProject:undefined,personal:true,route:'本地分项口答',tag:'decision-result'};
}

function practiceMeasure(question,result) {
  if(result.employerQuestion||result.mixedScenario||
      result.items.some(i=>i.kind!=='document'||!/确认项目卡|简历项目原文/u.test(i.evidenceType||'')))return;
  const claim=/(?:你们?|本人|第.{1,3}个项目|简历|当时)/u.test(question)&&
    /准确率|命中率|召回率|成功率|通过率|指标/u.test(question)&&/\d+(?:\.\d+)?\s*[%％]/u.test(question)&&
    /是不是|对不对|是否|达到|做到|提升到|真的吗|吗[？?]?$/u.test(question)&&
    !/如果|假设|目标是|给定|假如|如何|怎么|我们公司|岗位|假定|不超过/u.test(question);
  if(!result.items.length&&!result.needsProjectClarification&&/未覆盖|经历待核|本地项目口答/u.test(result.route||'')){
    if(claim)return {answer:'问题里给的比例还没有同口径的实测记录支持。我会先核对数据版本、观察窗口与样本分母，再对照原始结果复算；离线结果、线上表现和预期目标分开说。',
      items:[],route:'本地项目口答',personal:true,project:result.resolvedProject,tag:'measure-check'};
    if(/未覆盖/u.test(result.route)&&/独立主导|全权负责|独立负责/u.test(question)&&/项目/u.test(question)&&
       !/如果|假设|假如|如何|怎么|岗位|目标单位/u.test(question))return {
      answer:'现有项目记录不足以确认我独立主导。我会把团队方案、我的具体提交和验收结果对照起来，只讲有依据的分工，不能把团队交付算成我个人的工作。',
      items:[],route:'本地项目口答',personal:true,project:result.resolvedProject,tag:'ownership-check'};
  }
  if(!result.personalMetric||!claim&&!/多少|多高|几成|具体数字|实际|实测|分母|样本量|指标呢/u.test(question))return;
  const risk=/示例|举例|占位|拟定|预测|模拟数字|假定|假设|估算|预计|估计|暂写|按目标|非实测|并非实际|未经验证|尚未验证|目标值|未核实|待核实/u;
  const unsafe=result.items.some(i=>risk.test(i.text));
  if(!unsafe) {
    if(result.items.length||!/(?:本地项目口答|仅提示|有待核项|未覆盖|经历待核)/u.test(result.route||''))return;
    if(!/(?:QPS|吞吐|并发)/iu.test(question)||!/(?:P9[59]|延迟|耗时)/iu.test(question))return false;
  }
  const joint=/(?:QPS|吞吐|并发)/iu.test(question)&&/(?:P9[59]|延迟|耗时)/iu.test(question);
  const fallback=joint?{answer:'目前没有能核实这组数值的同条件压测记录。我会固定硬件、输入输出长度和并发阶梯，按同一稳定窗口统计每秒成功请求数、错误率和响应耗时分位数。只有延迟和错误率都达标的吞吐量才算可用，离线准确率不能代替这些数值。'}:
    require('./practice-response.cjs').metricResponse(question,{...result,items:[]});
  if(!fallback)return false;
  return {answer:(unsafe?'这条材料可能是示例或估算，不能当作实测。':'')+fallback.answer,
    items:[],route:'本地项目口答',personal:true,project:result.resolvedProject,tag:'measure-check'};
}

// Combine two separately answered clauses, never search a resume with JD
// keywords. Only a complete current target may select employer facts.
function practiceTransfer(question,askPersonal,readCompany) {
  if(question.length>480||!/负责|职责|参与|分工|贡献|多少|实测/u.test(question)||
     /不要|别用|不看|不提|不考虑|不谈|忽略|不用|不结合|禁用|英文|英语|日语|只说|只讲|仅说|不得|限制|不超过|控制在|翻译|代码实现|@|\d{7}/u.test(question))return;
  const front=question.match(/^(目标(?:单位|公司)[：:]\s*[^，,。；;？?！!]{2,70})[，,。；;]\s*/u);
  const text=front?question.slice(front[0].length):question;
  const split=text.match(/^([^。；;？?！!]{3,160}?)[，,。；;？?]\s*((?:那|另外|再|现在)?(?:如果|假设|假如)?(?:目标单位|目标公司|在我们公司|我们公司|贵公司|给我们公司|换成|换到|迁移到|放到|来到).+)$/u);
  if(!split||!/(?:你|本人|第.{1,3}个项目|简历)/u.test(split[1])||
     !/负责|职责|参与|分工|贡献|多少|实测/u.test(split[1])||/公司|岗位|目标单位|假设|如果|换成|换到|假如/u.test(split[1]))return;
  let role=(front?front[1]+'，':'')+split[2];
  const implicit=!isCompanyQuestion(role);
  if(implicit&&/^(?:如果)?换[成到][^，,。；;？?！!]{2,70}[，,。；;]\s*(?:你)?(?:如何|怎么)(?:落地|切入|开展)/u.test(role))
    role=role.replace(/([，,。；;])/u,'$1这个岗位');
  if(!isCompanyQuestion(role))return;
  const facts=readCompany(role);
  const {companyTitle,companyTarget}=require('./business-response.cjs');
  const name=companyTarget(role,facts.map(i=>companyTitle.exec(i.title)?.[2]?.trim()),true);
  if(!name&&(implicit||facts.length||!/目标单位|目标公司|我们公司|贵公司/u.test(role)))return;
  const job=businessResponse({question:role,previous:[],companyFacts:facts});
  if(!job?.answer||job.items.some(i=>!facts.some(f=>f.sourceId===i.sourceId)))return;
  const prior=askPersonal(split[1]+'？');
  if(prior.exactConflict||prior.needsProjectClarification||prior.metricConflict||!prior.answer||
     prior.items.some(i=>i.kind!=='document'||!/确认项目卡|简历项目原文/u.test(i.evidenceType||''))||
     !prior.items.length&&(!prior.personalMetric||!/核对|核实|不能确认/u.test(prior.answer)))return;
  return {answer:'原项目：'+prior.answer+'\n\n目标岗位：'+job.answer,items:[...prior.items,...job.items],
    route:'本地分项口答',personal:true,tag:'employer-transfer'};
}

function buildAnswerMessages(route, images=[]) {
  const {topicQuestion:question,previous,applicable:conditions,uncertainTerm,result}=route;
  const {items,personalIntent,businessScenario,personalMetric,mixedScenario}=result;
  const messages=buildMessages({question,items,previous,conditions,images,uncertainTerm,personalIntent,businessScenario,personalMetric,mixedScenario,employerQuestion:result.employerQuestion});
  if(!images.length){
    messages[0].content+=route.opening?
      '界面已经显示第一句。只续写后面的解释，直接接着说，不要复述开头或加标题。已显示内容仅用于衔接，不能作为补充事实的证据。':
      '先用一句短句直接回答，尽快用句号结束第一句。再展开解释和例子。不要输出思考过程或小标题。';
    messages[0].content+='优先遵守本题指定的格式和范围。其余口答第一句尽量控制在四十个汉字内，直接点明对象和结论。比较题开头讲清双方区别，避免单独说“不是”“是的”。再用一个事实解释为什么这样做，结尾给一个验证方法或适用边界。本人项目只依据本轮提供的本人材料，没有资料时不替本人肯定或否认职责，不输出填空符。追问改变条件时，保留此前仍有效的条件。';
    if(route.opening){
      const last=messages.at(-1);
      last.content='已经显示的第一句（仅作衔接）'+JSON.stringify(route.opening)+'\n'+last.content;
    }
  }
  return messages;
}
module.exports={routeQuestion,buildAnswerMessages,studyCatalog};
