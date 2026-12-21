'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {entries, findCommonAnswer, chooseAnswer} = require('./common-bank.cjs');
const empty = {decision:'none', items:[]};

test('described operations retain their subject, mode, and full set of conditions', () => {
  const prompts = [
    [1,'RAG 在用户发问之前如何把文档建好库，客户提问之后如何给出答案？'],
    [2,'给模型接入检索增强生成能解决什么问题，还有哪些不足仍然无法解决？'],
    [4,'收到一个 PDF，您会看什么特征来判断哪些页要用文字识别？'],
    [7,'一篇长文档要分成小块，你会怎么划定每一段的起止位置？'],
    [10,'资料拆成小段后，每段应该附上什么元信息？'],
    [12,'文件只改动了一小段，怎么只重建受影响的向量索引？'],
    [19,'知识库检索到的资料无法支持回答，助手这时应该怎么回复用户？'],
    [21,'用稠密向量查文档和用稀疏向量找资料，这两种匹配方式有什么差异？'],
    [22,'词项检索跟向量检索合起来用，图什么？'],
    [23,'RRF 各路得分如何合成，常数 k 如何影响排名？'],
    [25,'候选文档已经排好了序，为什么还要再跑一轮排序模型？'],
    [26,'双塔和 Cross-Encoder 的匹配方式和适用范围有什么不同？'],
    [34,'怎么判断一个任务该交给 Agent 自己选择下一步，还是按提前规定的工作流执行？'],
    [43,'让模型调用工具时，怎么说明工具的用途，输入和输出的结构怎么设计？'],
    [44,'使用 Pydantic 对输出检查一次后，什么内容能确认，哪些方面还要单独验证？'],
    [45,'收到 HTTP 响应状态码为 200，能直接说明这件事办成了吗？'],
    [52,'搭建 LangGraph 时，哪些数据需要保存在节点共享的状态中？'],
    [57,'工具执行成功，系统在写入检查点前断电了，恢复后怎么避免任务重复执行？'],
    [61,'如何分开评估 RAG 资料找得准不准和模型答得好不好？'],
  ];
  for (const [id,q] of prompts) {
    const answer = options => chooseAnswer(q,empty,{modelAvailable:false,...options});
    const source = 'common:'+id;
    assert.equal(findCommonAnswer(q)?.id,id,q);
    assert.equal(answer().route,'公共题库快答',q);
    assert.equal(answer().answer,entries.find(entry=>entry.id===id).answer,q);
    const online=answer({modelAvailable:true});
    assert.equal(online.route,'参考公共题库生成',q);
    assert.deepEqual(online.items.map(item=>item.sourceId),[source]);
    for(const options of [{disabledCommon:new Set([id])},{uncertainTerm:'rag'},
      {conditions:{technologyVersion:'0.5'}},{previous:[{role:'user',content:'接下来请只用英语回答'}]}]){
      const out=answer(options);
      assert.notEqual(out.route,'公共题库快答',q);
      assert.ok(!out.items.some(item=>item.sourceId===source),q);
    }
    for(const prefix of ['你们当时','用 1.5 秒回答，','限制在一百字以内，','不允许使用大模型，','请结合个人项目，']){
      assert.equal(findCommonAnswer(prefix+q),null,prefix+q);
    }
    for(const extra of ['为什么','还有哪些','怎么判断','怎么验证结果','能写一段代码吗','再比较下耗时']){
      const compound=q.slice(0,-1)+'，'+extra+'？';
      assert.equal(findCommonAnswer(compound),null,compound);
    }
  }
});

test('changing a premise inside a described operation does not reuse a full answer', () => {
  for(const q of [
    '收到 HTTP 响应状态码为 20，0，能直接说明这件事办成了吗？',
    '收到 HTTP 响应状态码为 200 毫秒，能直接说明这件事办成了吗？',
    '工具执行成功，系统在写入检查点后断电了，恢复后怎么避免任务重复执行？',
    '给模型接入 RAG 不能解决什么问题，还有哪些不足仍然无法解决？',
    '文件只改动了一小段，怎么只重建未受影响的向量索引？',
    '稀疏检索跟向量检索不要搭着用，图什么？',
    '一篇长文档要分成小块，你会怎么划定每一段的起止位置，每块最多两百个词？',
    'RRF 各路得分如何合成，常数 k 取六十怎么影响排名？',
    '只看前十条，Hit@10 和 Recall@10 怎么计算？'
  ])assert.equal(findCommonAnswer(q),null,q);
});

// Change the phrasing, then change the actual task. Only the former should
// reuse the full answer. No fixtures from the student evaluation are loaded.
const cases = [
  [1, '请讲一下，从文档入库到用户拿到带引用的答案，RAG 要走哪些步骤？',
    '从文档入库到用户拿到带引用的答案，RAG 各阶段的耗时是多少？'],
  [4, '一份 PDF 里面的文字无法复制，怎么判断是否需要做 OCR？',
    '一份 PDF 里面的文字无法复制，怎样检查 OCR 的识别率？'],
  [7, '文档切片时，应该按照什么原则确定边界？',
    '文档切片时，应该按照什么原则确定边界，每片最多三百字？'],
  [10, '为了回溯原文，切好的文档块要保留哪些元信息？',
    '为了回溯原文，切好的文档块要保留哪些元信息，表格呢？'],
  [12, '原文改了几行，怎么更新索引才能避免新旧版本一起出现？',
    '原文改了几行，怎么更新索引才能让新旧版本一起出现？'],
  [21, '向量搜索和 BM25 各自适合什么类型的问题？',
    '向量搜索和 BM25 各自适合什么类型的问题，是否要融合？'],
  [22, '为什么要把向量召回和关键词召回结合起来？',
    '为什么不要把向量召回和关键词召回结合起来？'],
  [23, '不同通道的分值不可比，倒数排名融合如何合并结果？',
    '不同通道的分值不可比，倒数排名融合如何做分数归一化？'],
  [25, '检索已经有候选了，为啥还需要重排序？',
    '检索已经有候选了，为啥还需要重排序，代价多大？'],
  [26, '双编码器可以预先计算文档向量，Cross-Encoder 为何做不到？',
    '双编码器可以预先计算文档向量，Cross-Encoder 如何也做到？'],
  [34, '固定工作流和智能体，应该如何取舍？',
    '固定工作流和智能体，应该如何组合？'],
  [43, '怎样定义工具的参数类型和必填项？',
    '怎样定义工具的参数类型和日期格式？'],
  [45, '接口响应 HTTP 200，可是业务状态显示失败，能算成功吗？',
    '接口响应 HTTP 202，可是业务状态显示失败，能算成功吗？'],
  [52, '用 LangGraph 时，哪些字段应该放在共享状态里？',
    '用 LangGraph 时，哪些字段应该放在共享状态里，怎样合并并发更新？'],
  [57, '扣款请求超时了，再次提交前怎么确认有没有扣过款？',
    '扣款请求超时了，再次提交前怎么确认能不能部分扣款？'],
  [61, '知识库答错了，怎么区分是检索出了问题还是生成出了问题？',
    '知识库答错了，怎么区分是检索出了问题还是权限出了问题？'],
  [328, '正确性和忠实度这两个指标有什么不同？',
    '正确性和忠实度这两个指标有什么不同，怎么打分？'],
  [330, '已经看了召回率，为何还要看排序指标？',
    '已经看了召回率，为何还要看分类指标？']
];
for(const [id, question, changed] of cases) {
  test('whole spoken intent and near miss for common:' + id, () => {
    const entry = entries.find(item => item.id === id);
    assert.equal(findCommonAnswer(question), entry, question);
    const local = chooseAnswer(question, empty, {modelAvailable:false});
    assert.equal(local.route, '公共题库快答');
    assert.equal(local.answer, entry.answer);
    const live = chooseAnswer(question, empty, {modelAvailable:true});
    assert.equal(live.route, '参考公共题库生成');
    assert.deepEqual(live.items.map(i => i.sourceId), ['common:' + id]);
    assert.equal(findCommonAnswer(changed), null, changed);
    for (const extra of ['请结合你们的实际经历，', '只讨论 v2.1，', '假设不能联网，', '在三秒以内，']) {
      assert.equal(findCommonAnswer(extra + question), null, extra + question);
    }
    assert.equal(findCommonAnswer(question + '还有哪些例外？'), null);
    for(const opts of [{disabledCommon:new Set([id])}, {conditions:{technologyVersion:'v2'}},
      {previous:[{role:'user',content:'接下来只能用英文回答'}]}, {uncertainTerm:'react'}]){
      const result = chooseAnswer(question, empty, {...opts,modelAvailable:false});
      assert.notEqual(result.route, '公共题库快答');
      assert.ok(!result.items.some(item => item.sourceId === 'common:' + id));
    }
    assert.equal(chooseAnswer(question,{...empty,decision:'direct',answer:'本人原答'}).answer,'本人原答');
  });
}
test('leave numeric exercises, implementation requests and changed premises to generation', () => {
  for (const q of [
    '发券请求网络断了，重试前怎么判断有没有扣过款？',
    '扣款请求超时了，再次提交前怎么确认是否已经发过券？',
    '工具返回 HTTP 200200，能说明业务成功吗？',
    '怎样让业务成功代表工具返回 HTTP 200？',
    '检索时为什么要重排，为什么要召回？',
    'RAG 答案生成阶段怎么用文档走流程？','每一段带什么信息？',
    '召回和重排有什么区别，为什么要先重排？',
    '业务逻辑正确就能保证 JSON 格式正确吗？',
    'RAG 分块时能不能每 500 字切一段？', '有多个黄金块时 Hit@3 和 Recall@3 怎么算？',
    'LangGraph 节点怎样读取上一个节点写到 State 的值？',
    'LangGraph 1.0 的共享状态应该存什么？', '工具返回 HTTP 200 但业务失败，应该重试吗？',
    '双塔不能提前计算文档向量，交叉编码器为什么能？', '只有关键词检索时如何用 RRF？',
    '工作流每次都会变，什么时候应该改成 Agent？', '怎么在索引里同时保留两版文档？'
  ]) assert.equal(findCommonAnswer(q), null, q);
});
test('alternate orderings keep the same comparison and evaluation tasks', () => {
  for(const [id, q] of [
    [1,'检索增强生成从导入文件到生成答案要经过哪几个环节？'],
    [21,'向量检索与 BM25 怎么选？'],
    [25,'召回之后再精排有什么好处？'],
    [34,'智能体跟工作流的区别是什么？'],
    [45,'工具返回 200 但业务状态失败能算成功吗？'],
    [57,'支付请求超时，重试前怎样知道是否支付成功？'],
    [61,'RAG 检索和生成的效果该怎么分别评估？'],
    [61,'RAG 评估时如何区分召回问题和生成问题？'],
    [330,'计算召回率之后为啥还要看 NDCG？']
  ]) assert.equal(findCommonAnswer(q)?.id,id,q);
});
test('technical scope must exhaust the question even when the order varies',()=>{
  const variants = [
    [1,'RAG 整条链路，从建索引到生成回答，都有哪些环节？'],
    [2,'为什么接了外部知识库，大模型还是可能产生幻觉？'],
    [4,'PDF 入库时，怎么判断用文本抽取还是 OCR？'],
    [7,'给长文档切块，一般按什么来划分？'],
    [10,'切出来的每一块，除了正文还得带上什么信息？'],
    [12,'知识库里的文档改动后，怎么只更新变化的块？'],
    [19,'知识库搜不到相关材料，助手应该怎么回复？'],
    [21,'按关键词找和按语义找，各自擅长什么？'],
    [22,'在 RAG 里，关键词检索配合向量检索有什么收益？'],
    [23,'用 RRF 合并多路召回结果时，名次是怎么换算成得分的？'],
    [25,'召回的候选已经有顺序了，为什么还要再排一次？'],
    [26,'双塔和交叉编码器分别适用于哪些场景？'],
    [34,'什么情况下用固定流程，什么情况下交给智能体？'],
    [43,'让大模型调用工具，输入和输出的 Schema 应该包含哪些内容？'],
    [44,'模型输出的 JSON 格式正确，能代表业务逻辑也正确吗？'],
    [45,'工具调用拿到 HTTP 200，能说明业务就办成了吗？'],
    [52,'LangGraph 里面的共享 State 一般放哪些内容？'],
    [57,'工作流从检查点恢复，怎样避免工具被调用两次？'],
    [61,'怎样分别衡量 RAG 的检索质量和生成质量？'],
    [328,'回答的忠实度和事实正确性是一回事吗？']
  ];
  for(const [id,q] of variants){
    assert.equal(findCommonAnswer(q)?.id,id,q);
    for(const changed of ['不'+q,'你们做过的'+q,'对比 v1 和 v2，'+q,'线上实际'+q,
      '用 Java，'+q,'不考虑权限，'+q,q+'给出代码。',q+'为什么？',q+'还有什么？',q+'如何验证？']) {
      assert.equal(findCommonAnswer(changed),null,changed);
    }
  }
});
