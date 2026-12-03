'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { generateCases, verifiedConfig, MODEL } = require('./vision-suite.cjs');

exports.run = async ({ app, win, store, dataPath }) => {
  const out = path.join(__dirname, 'artifacts', 'vision-suite-v03');
  fs.mkdirSync(out, { recursive: true });
  const report = { date: new Date().toISOString(), model: MODEL, passed: false,
    scope: 'Actual Electron UI/IPC and real cloud recognition/answer using two generated images; no desktop/audio capture',
    desktopCaptured: false, testDataPath: dataPath, checks: [], events: [] };
  const js = code => win.webContents.executeJavaScript(code, true);
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function until(fn, label, timeout = 15000) {
    const deadline = performance.now() + timeout;
    while (performance.now() < deadline) { const value = await fn(); if (value) return value; await pause(50); }
    throw new Error(`Timed out: ${label}`);
  }
  const originalSend = win.webContents.send.bind(win.webContents);
  let phaseStart = null;
  win.webContents.send = (channel, value) => {
    if (channel === 'answer:event') report.events.push({ mode: value.mode, status: value.status,
      relativeMs: phaseStart === null ? null : Math.round(performance.now() - phaseStart),
      ...(value.status === 'error' ? { message: value.message } : {}) });
    return originalSend(channel, value);
  };
  try {
    verifiedConfig(); // Reject unexpected host before any UI action can call the cloud.
    const sample = generateCases(out).find(item => item.id === 'two-pages-order');
    await until(() => js('document.body.dataset.ready === "true"'), 'renderer ready');
    await js("document.getElementById('session-manual').click();document.getElementById('enter-meeting').click()");
    await until(() => js("document.body.dataset.sessionState==='ready'"), 'meeting prepared');
    await js("document.getElementById('audio-start').click()");
    await until(() => js("document.body.dataset.sessionState==='running'"), 'manual meeting started');
    assert.equal(await js('document.getElementById("vision-model").value'), MODEL);
    const profileId = await js('document.getElementById("profile").value');
    assert.equal(store.listHistory(profileId).length, 0);
    sample.images.forEach((dataUrl, imageIndex) => originalSend('capture:result', {
      requestId: randomUUID(), imageIndex, mime: 'image/png', width: 1200, height: 820,
      dataUrl, displayId: 'synthetic-only', pixelRect: { x: 0, y: 0, width: 1200, height: 820 }, capturedAt: new Date().toISOString()
    }));
    await until(() => js('document.querySelectorAll("#images .image-item").length === 2'), 'two local previews');
    const imageSources = () => js('Array.from(document.querySelectorAll("#images img"), img => img.src)');
    assert.deepEqual(await imageSources(), sample.images);
    assert.equal(report.events.length, 0);
    report.checks.push('Two ordered synthetic previews appear without generating a model request');
    await js('document.querySelectorAll("#images .image-tools")[0].querySelectorAll("button")[1].click()');
    assert.deepEqual(await imageSources(), [...sample.images].reverse());
    await js('document.querySelectorAll("#images .image-tools")[0].querySelectorAll("button")[1].click()');
    assert.deepEqual(await imageSources(), sample.images);
    assert.equal(await js('document.querySelectorAll("#images .image-tools")[0].querySelectorAll("button")[0].disabled'), true);
    assert.equal(await js('document.querySelectorAll("#images .image-tools")[1].querySelectorAll("button")[1].disabled'), true);
    report.checks.push('Reordering swaps actual image payloads; restore preserves page 1 then page 2');
    await js('document.querySelector("#images img").click()');
    assert.equal(await js('document.getElementById("image-dialog").open'), true);
    assert.equal(await js('document.getElementById("image-preview").src'), sample.images[0]);
    await js('document.getElementById("image-close").click()');
    assert.equal(await js('document.getElementById("image-preview").hasAttribute("src")'), false);
    report.checks.push('Preview dialog opens the intended image and releases its src on close');

    phaseStart = performance.now();
    await js(`(()=>{const el=document.getElementById('recognize-images'),panel=el.closest('details');if(panel&&!panel.open)panel.querySelector('summary').click();if(!el.checkVisibility()||el.disabled)throw Error('Recognition button inaccessible');el.click()})()`);
    await until(() => js('document.getElementById("answer-kind").textContent === "题干已识别"'), 'recognition completed', 70000);
    report.recognitionMs = Math.round(performance.now() - phaseStart);
    report.recognizedText = await js('document.getElementById("question").value');
    assert.match(report.recognizedText, /\b5\b/);
    assert.match(report.recognizedText, /\b4\b/);
    assert.match(report.recognizedText, /\b3\b/);
    assert(!/\b27\b/.test(report.recognizedText), 'Recognition should transcribe the task, not solve it');
    assert.equal(store.listHistory(profileId).length, 0);
    assert.equal(await js('document.getElementById("question").readOnly'), false);
    report.checks.push('Real vision recognition fills editable question without answering or saving history');
    const edited = report.recognizedText + '\n\n补充要求：请基于上方题干，严格按第1张到第2张的顺序计算，只回答最终数值，不复述过程。';
    await js(`document.getElementById('question').value=${JSON.stringify(edited)};document.getElementById('followup').checked=false`);
    const oldViewText = await js('document.getElementById("answer").textContent');
    phaseStart = performance.now();
    await js('document.getElementById("ask").click()');
    await until(() => js('document.getElementById("answer-position").textContent === "2 / 2"'), 'answer view created');
    await js('document.getElementById("answer-prev").click()');
    assert.equal(await js('document.getElementById("answer").textContent'), oldViewText);
    await until(() => store.listHistory(profileId).length === 1, 'answer stored', 70000);
    report.answerMs = Math.round(performance.now() - phaseStart);
    assert.equal(await js('document.getElementById("answer").textContent'), oldViewText);
    assert.equal(await js('document.getElementById("answer-kind").textContent'), '题干已识别');
    report.checks.push('Viewing the earlier OCR result stays stable while the new answer streams');
    await js('document.getElementById("answer-latest").click()');
    await until(() => js('document.getElementById("answer-kind").textContent === "回答完成"'), 'latest complete answer');
    report.answer = await js('document.getElementById("answer").textContent');
    assert.match(report.answer, /\b27\b/);
    const history = store.listHistory(profileId);
    assert.equal(history.length, 1); assert.equal(history[0].question, edited); assert.equal(history[0].answer, report.answer);
    assert.equal(history[0].source, 'image');
    assert.equal(report.events.filter(e => e.status === 'start').length, 2);
    report.checks.push('Edited question submitted; final 27 displayed; only completed answer saved once as image source');
    report.passed = true;
  } catch (error) {
    report.error = error.message;
    report.notice = await js('document.getElementById("notice")?.textContent').catch(() => 'window unavailable');
  } finally {
    fs.writeFileSync(path.join(out, 'ui-results.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length, error: report.error, recognitionMs: report.recognitionMs, answerMs: report.answerMs }));
    if (report.passed) app.quit(); else app.exit(1);
  }
};
