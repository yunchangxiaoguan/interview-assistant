'use strict';
// Windows Electron check. Inject only synthetic ASR finals into a fresh self-test profile.
const assert = require('node:assert/strict');
const {setTimeout: sleep} = require('node:timers/promises');
process.argv.push('--self-test');
process.env.DEEPSEEK_API_KEY = 'synthetic-test-key';
require('./providers.cjs').streamAnswer = async () => { throw Error('Unexpected model call for a standalone Harness question'); };
require('./smoke.cjs').run = async ({app, win, store}) => {
  const js = code => win.webContents.executeJavaScript(code, true);
  async function wait(condition, label) {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (await condition()) return;
      await sleep(40);
    }
    throw Error('Timed out: ' + label);
  }
  try {
    await wait(() => js("document.body.dataset.ready==='true'"), 'preparation screen');
    await js(`import('./capture-session.js').then(({CaptureSession})=>{
      CaptureSession.prototype.start=async function(){
        this.sessionId='synthetic-harness'; this.generation=1; this.state='capturing'; this._status('合成定稿');
      };
    })`);
    await js("document.getElementById('enter-meeting').click()");
    await js("document.getElementById('audio-start').click()");
    await wait(() => js("document.body.dataset.sessionState==='running'"), 'interview');
    const profile = store.listProfiles()[0].id;
    const mentioned = '我想想啊。你这里边提到了Hannes，你能给我解释一下Hannes是什么吗。';
    const english = 'What does an agent Harness do with tools?';
    const cases = [
      [mentioned, mentioned, /^如果您说的是 Agent Harness/],
      ['你听说过 Hannes 吗？','你听说过 Hannes 吗？',/^如果您说的是 Agent Harness/],
      [english.replace('Harness','earnest'),english,/^An agent harness checks/],
      [mentioned,mentioned.replaceAll('Hannes','Harness'),/^Agent Harness/],
      [english.replace('Harness','Ernest'),english,/^An agent harness checks/]
    ];
    for (const [index, [raw,expected,firstSentence]] of cases.entries()) {
      win.webContents.send('asr:transcript',{sessionId:'synthetic-harness', generation:1, source:'system',
        segmentId:'s'+index, revision:1, isFinal:true, text:raw});
      await wait(() => store.listHistory(profile).length===index+1, 'saved answer for '+raw);
      const row = store.listHistory(profile)[0];
      assert.equal(row.submission.kind,'voice-auto');
      assert.equal(row.submission.segments[0].text,raw);
      assert.equal(row.question,expected);
      assert.match(row.answer,firstSentence);
      await wait(() => js("document.getElementById('answer').textContent.includes("+JSON.stringify(row.answer)+")"), 'visible answer for '+raw);
    }
    console.log('PASS: five synthetic finals auto-answered through Electron, original spellings retained in SQLite.');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
};
require('./main.cjs');
