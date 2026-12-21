'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {findCommonAnswer}=require('./common-bank.cjs');
const {similarStudyQuestions}=require('./preparation.js');
const {catalog}=require('./common-bank.cjs');
const {html}=require('./planning/interview-bank/export-practice.cjs');
test('the full browser edition embeds every reviewed item and its current version',()=>{
 const d=JSON.parse(html.match(/<script[^>]+type="application\/json"[^>]*>(.*?)<\/script>/s)[1]);
 assert.equal(Object.keys(d.items).length,catalog.length);
 for(const q of catalog){assert.equal(d.items[q.id].answer,q.answer);assert.deepEqual(d.items[q.id].followups,q.followups)}
 assert.ok(html.includes('离线练习 · '+require('./package.json').version));
});
for(const [key,min,hits] of [['019',19,16],['020',17,17],['020-short',3,19]]){
 test('口语回归 '+key+' 保留原意、个人事实和附加条件边界',()=>{
  const set=require('./planning/interview-bank/application-phrasing-'+key+'.json');
  let direct=0,top5=0;
  for(const {id,positive,negative} of set){
   const card=findCommonAnswer(positive);
   if(card){assert.equal(card.id,id,positive);direct++}
   assert.equal(findCommonAnswer(negative)??null,null,negative);
   if(similarStudyQuestions(positive,catalog).slice(0,5).some(x=>x.id===id))top5++;
  }
  assert.ok(direct>=min,direct+' correct');assert.ok(top5>=hits,top5+' review candidates');
 });
}
