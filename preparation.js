// Suggestions copy the source text. Saving one requires a separate student action.
export function resumeDrafts(doc) {
  const body = doc.text;
  const headings = [...body.matchAll(/(?:^|[\r\n。；，,])\s*(?:#{1,5}\s*)?(?:第\s*([一二三四五六七八九十\d]+)\s*(?:个|项|段)?项目|项目\s*([一二三四五六七八九十\d]+)|项目名称)\s*(?:[：:、]|(?:叫做|叫|是|为))\s*([^\n\r，,。；;｜|]{1,64})/gu)];
  const headingStart = heading => heading ? heading.index + (/^[\r\n。；，,]/u.test(heading[0]) ? 1 : 0) : body.length;
  const summary = body.slice(0, headingStart(headings[0])).trim().slice(0,1800);
  const result = [{title:'已确认个人摘要', text:summary}];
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
