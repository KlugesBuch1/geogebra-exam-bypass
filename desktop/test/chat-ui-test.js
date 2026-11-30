'use strict';

// Launches the real chat window with a mock bridge, checks layout/state, and
// writes screenshots for visual review. Run with:
//   desktop/node_modules/.bin/electron desktop/test/chat-ui-test.js

const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

app.disableHardwareAcceleration();
app.on('window-all-closed', () => {
  // Keep the harness alive between windows; main() exits explicitly.
});

const OUT_DIR = path.join(__dirname, '..', '..', '.pandacode', 'progress-shots');
const CHAT_PAGE = path.join(__dirname, '..', 'chat.html');
const MOCK_PRELOAD = path.join(__dirname, 'chat-preload-mock.js');
const errors = [];

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function noteError(label, message) {
  errors.push(`${label}: ${message}`);
  console.error(`[chat-ui-test] ${label}: ${message}`);
}

function watchWindow(win, label) {
  win.webContents.on('console-message', (event) => {
    const text = (event && event.message) || '';
    const severity = event && event.level;
    if (severity === 'error' || severity === 3) {
      noteError(`${label} console`, text);
    }
  });
  win.webContents.on('did-fail-load', (_event, code, description) => {
    noteError(`${label} load`, `${code} ${description}`);
  });
  win.webContents.on('preload-error', (_event, preloadPath, error) => {
    noteError(`${label} preload`, `${preloadPath}: ${error && error.stack ? error.stack : error}`);
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    noteError(`${label} renderer`, JSON.stringify(details));
  });
}

process.on('uncaughtException', (error) => {
  console.error('[chat-ui-test] uncaught exception', error);
  app.exit(1);
});

process.on('unhandledRejection', (error) => {
  console.error('[chat-ui-test] unhandled rejection', error);
  app.exit(1);
});

async function createChatWindow(width, height, scenario) {
  const win = new BrowserWindow({
    width,
    height,
    show: true,
    backgroundColor: '#f5f2e9',
    webPreferences: {
      preload: MOCK_PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      additionalArguments: [`--mock-scenario=${scenario}`],
    },
  });
  watchWindow(win, `scenario ${scenario}`);
  await win.loadFile(CHAT_PAGE);
  win.webContents.debugger.attach('1.3');
  await win.webContents.debugger.sendCommand('Page.enable');
  await wait(650);
  return win;
}

async function capture(win, name) {
  const { data } = await win.webContents.debugger.sendCommand('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: false,
  });
  const buffer = Buffer.from(data, 'base64');
  if (buffer.length === 0) {
    throw new Error(`Page.captureScreenshot returned an empty image for ${name}`);
  }
  const file = path.join(OUT_DIR, name);
  fs.writeFileSync(file, buffer);
  console.log(`[chat-ui-test] captured ${name} (${buffer.length} bytes)`);
}

async function metrics(win, label) {
  const values = await win.webContents.executeJavaScript(`({
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    pageScrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body.scrollWidth,
    messagesScrollWidth: document.getElementById('messages').scrollWidth,
    messagesClientWidth: document.getElementById('messages').clientWidth,
    threadWidth: document.getElementById('thread').getBoundingClientRect().width
  })`);
  if (values.pageScrollWidth > values.innerWidth + 1
      || values.bodyScrollWidth > values.innerWidth + 1
      || values.messagesScrollWidth > values.messagesClientWidth + 1) {
    noteError(label, `horizontal overflow ${JSON.stringify(values)}`);
  }
  console.log(`[chat-ui-test] ${label} metrics`, values);
  return values;
}

async function submitPrompt(win, prompt) {
  await win.webContents.executeJavaScript(`
    (() => {
      const prompt = document.getElementById('prompt');
      prompt.value = ${JSON.stringify(prompt)};
      prompt.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('composer').requestSubmit();
      return true;
    })()
  `);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const watchdog = setTimeout(() => {
    console.error('[chat-ui-test] watchdog expired; forcing exit');
    app.exit(2);
  }, 60000);

  console.log('[chat-ui-test] step 1: create empty window');
  const ok = await createChatWindow(500, 760, 'ok');
  console.log('[chat-ui-test] step 2: capture empty state');
  await capture(ok, 'chat-empty-500.png');
  await metrics(ok, 'empty 500');

  console.log('[chat-ui-test] step 2b: cycle the reasoning button');
  const reasoningStates = await ok.webContents.executeJavaScript(`
    (() => {
      const button = document.getElementById('reasoning');
      for (let i = 0; i < 4; i += 1) {
        if (document.getElementById('reasoning-value').textContent === 'High') break;
        button.click();
      }
      const states = [];
      for (let i = 0; i < 4; i += 1) {
        states.push({
          value: document.getElementById('reasoning-value').textContent,
          bars: document.querySelectorAll('.reasoning-bars i.on').length,
          effort: button.dataset.effort,
          aria: button.getAttribute('aria-label')
        });
        button.click();
      }
      return states;
    })()
  `);
  console.log('[chat-ui-test] reasoning states', reasoningStates);
  const expectedReasoning = [
    { value: 'High', bars: 2, effort: 'high' },
    { value: 'Max', bars: 3, effort: 'max' },
    { value: 'Off', bars: 0, effort: 'off' },
    { value: 'Low', bars: 1, effort: 'low' },
  ];
  for (let i = 0; i < expectedReasoning.length; i += 1) {
    const state = reasoningStates[i];
    const expected = expectedReasoning[i];
    if (!state || state.value !== expected.value || state.bars !== expected.bars
        || state.effort !== expected.effort) {
      noteError('reasoning button', `state ${i} was ${JSON.stringify(state)}`);
    }
  }
  if (!reasoningStates[0].aria.includes('Reasoning effort: High')) {
    noteError('reasoning button', 'aria-label does not describe the current effort');
  }

  console.log('[chat-ui-test] step 2c: exercise the drawing switch');
  const drawingSwitch = await ok.webContents.executeJavaScript(`
    (() => {
      const toggle = document.getElementById('drawing-toggle');
      const bar = document.getElementById('canvas-bar');
      const hint = document.getElementById('drawing-hint');
      const snapshot = () => ({
        checked: toggle.checked,
        ariaChecked: toggle.getAttribute('aria-checked'),
        on: bar.dataset.on,
        stored: localStorage.getItem('deepseek-drawing'),
        hint: hint.textContent
      });
      const before = snapshot();
      toggle.click();
      const off = snapshot();
      toggle.click();
      const on = snapshot();
      return { before, off, on };
    })()
  `);
  console.log('[chat-ui-test] drawing switch', drawingSwitch);
  if (!drawingSwitch.before.checked || drawingSwitch.before.on !== 'true'
      || drawingSwitch.before.ariaChecked !== 'true') {
    noteError('drawing switch', 'switch was not on by default');
  }
  if (drawingSwitch.off.checked || drawingSwitch.off.on !== 'false'
      || drawingSwitch.off.ariaChecked !== 'false'
      || drawingSwitch.off.stored !== 'off'
      || !/Drawing is off/.test(drawingSwitch.off.hint)) {
    noteError('drawing switch', 'switch did not turn off cleanly');
  }
  if (!drawingSwitch.on.checked || drawingSwitch.on.on !== 'true'
      || drawingSwitch.on.stored !== 'on'
      || !/construct points/.test(drawingSwitch.on.hint)) {
    noteError('drawing switch', 'switch did not turn back on cleanly');
  }

  console.log('[chat-ui-test] step 2d: exercise the transparency slider');
  const transparency = await ok.webContents.executeJavaScript(`
    (() => {
      const slider = document.getElementById('transparency');
      const label = document.getElementById('transparency-value');
      const bar = document.querySelector('.opacity-bar');
      const snapshot = () => ({
        value: slider.value,
        label: label.textContent,
        fill: slider.style.getPropertyValue('--fill'),
        on: bar.dataset.on,
        stored: localStorage.getItem('deepseek-transparency'),
        calls: window.aiChat.getOpacityCalls()
      });
      const before = snapshot();
      slider.value = '40';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      const changed = snapshot();
      slider.dispatchEvent(new Event('change', { bubbles: true }));
      slider.value = '0';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      return { before, changed, reset: snapshot() };
    })()
  `);
  console.log('[chat-ui-test] transparency slider', transparency);
  if (transparency.before.value !== '0' || transparency.before.label !== '0%'
      || transparency.before.on !== 'false'
      || Math.abs(transparency.before.calls.at(-1) - 1) > 1e-9) {
    noteError('transparency slider', 'slider did not start opaque');
  }
  if (transparency.changed.value !== '40' || transparency.changed.label !== '40%'
      || transparency.changed.fill !== '50%' || transparency.changed.on !== 'true'
      || transparency.changed.stored !== '40'
      || Math.abs(transparency.changed.calls.at(-1) - 0.6) > 1e-9) {
    noteError('transparency slider', 'slider did not apply 40% transparency');
  }
  if (transparency.reset.value !== '0' || transparency.reset.label !== '0%'
      || transparency.reset.on !== 'false'
      || Math.abs(transparency.reset.calls.at(-1) - 1) > 1e-9) {
    noteError('transparency slider', 'slider did not return to opaque');
  }

  console.log('[chat-ui-test] step 3: submit prompt');
  await submitPrompt(ok, 'Why is the sum of one and one two?');
  console.log('[chat-ui-test] step 4: wait for streamed answer');
  await wait(2100);
  console.log('[chat-ui-test] step 5: inspect populated state');

  const answer = await ok.webContents.executeJavaScript(`
    (() => {
      const assistant = document.querySelector('.message-assistant');
      return {
        assistantCount: document.querySelectorAll('.message-assistant').length,
        userCount: document.querySelectorAll('.message-user').length,
        answer: assistant ? assistant.querySelector('.answer').innerText : '',
        reasoning: assistant ? assistant.querySelector('.reasoning-text').textContent : '',
        emptyHidden: document.getElementById('empty-state').hidden,
        sendDisabled: document.getElementById('send').disabled
      };
    })()
  `);
  console.log('[chat-ui-test] populated state', answer);
  if (answer.assistantCount !== 1 || answer.userCount !== 1) {
    noteError('populated', 'expected one user and one assistant message');
  }
  if (!answer.answer.includes('1 + 1 = 2')) {
    noteError('populated', 'answer text was not rendered');
  }
  if (!answer.reasoning.includes('sum of one and one')) {
    noteError('populated', 'reasoning text was not rendered');
  }
  if (answer.emptyHidden !== true) {
    noteError('populated', 'empty state is still visible');
  }
  if (answer.sendDisabled !== true) {
    noteError('populated', 'send button should be disabled with an empty composer');
  }

  await ok.webContents.executeJavaScript("document.querySelector('.reasoning-block').open = true; true;");
  await wait(250);
  await capture(ok, 'chat-reasoning-500.png');

  ok.setContentSize(390, 760);
  await wait(450);
  await metrics(ok, 'populated 390');
  await capture(ok, 'chat-mobile-390.png');

  ok.setContentSize(900, 800);
  await wait(350);
  await metrics(ok, 'populated 900');
  await capture(ok, 'chat-wide-900.png');

  ok.setContentSize(500, 760);
  await wait(350);
  await ok.webContents.executeJavaScript("document.getElementById('new-chat').click(); true;");
  await ok.webContents.executeJavaScript("window.aiChat.setMockScenario('error'); true;");
  await submitPrompt(ok, 'Check my algebra');
  await wait(500);
  const errorState = await ok.webContents.executeJavaScript(`({
    errorBoxVisible: !document.querySelector('.error-box').hidden,
    errorText: document.querySelector('.error-box').innerText,
    streaming: document.querySelector('.message-assistant').dataset.streaming || '',
    stopButton: document.getElementById('send').classList.contains('is-stop')
  })`);
  console.log('[chat-ui-test] error state', errorState);
  if (!errorState.errorBoxVisible || !/rejected the API key/.test(errorState.errorText)) {
    noteError('error state', 'error card was not rendered');
  }
  if (errorState.streaming === 'true' || errorState.stopButton) {
    noteError('error state', 'streaming UI did not reset after an error');
  }
  await capture(ok, 'chat-error-500.png');

  await ok.webContents.executeJavaScript("document.getElementById('new-chat').click(); true;");
  await ok.webContents.executeJavaScript("window.aiChat.setMockScenario('slow'); true;");
  await submitPrompt(ok, 'Keep going');
  await wait(280);
  await ok.webContents.executeJavaScript("document.getElementById('send').click(); true;");
  await wait(350);
  const stoppedState = await ok.webContents.executeJavaScript(`(() => {
    const list = Array.from(document.querySelectorAll('.message-assistant'));
    const last = list[list.length - 1];
    return {
      streaming: last.dataset.streaming || '',
      meta: last.querySelector('.message-meta').textContent,
      answer: last.querySelector('.answer').innerText,
      stopButton: document.getElementById('send').classList.contains('is-stop')
    };
  })()`);
  console.log('[chat-ui-test] stopped state', stoppedState);
  if (stoppedState.streaming === 'true' || stoppedState.stopButton) {
    noteError('stop button', 'streaming UI did not reset after stopping');
  }
  if (stoppedState.meta !== 'High reasoning · stopped') {
    noteError('stop button', `unexpected meta: ${stoppedState.meta}`);
  }
  if (!stoppedState.answer.includes('still arriving')) {
    noteError('stop button', 'partial answer was not kept');
  }
  await capture(ok, 'chat-stopped-500.png');

  console.log('[chat-ui-test] step 6: automatic drawing');
  await ok.webContents.executeJavaScript("document.getElementById('new-chat').click(); true;");
  await ok.webContents.executeJavaScript("window.aiChat.setMockScenario('draw'); true;");
  await ok.webContents.executeJavaScript(`
    (() => {
      const toggle = document.getElementById('drawing-toggle');
      if (!toggle.checked) toggle.click();
      return true;
    })()
  `);
  await submitPrompt(ok, 'Draw a triangle with base four and height three.');
  await wait(1500);
  const autoDraw = await ok.webContents.executeJavaScript(`(() => {
    const block = document.querySelector('.draw-block');
    const calls = window.aiChat.getDrawCalls();
    const last = window.aiChat.getLastRequest();
    return {
      checked: document.getElementById('drawing-toggle').checked,
      status: block ? block.querySelector('.draw-status').textContent : '',
      state: block ? block.dataset.state : '',
      action: block ? block.querySelector('.draw-action').textContent : '',
      actionHidden: block ? block.querySelector('.draw-action').hidden : null,
      calls: calls.map((call) => call.commands),
      drawingFlag: last ? last.drawing : null,
      meta: document.getElementById('model-note').textContent
    };
  })()`);
  console.log('[chat-ui-test] automatic drawing state', autoDraw);
  if (autoDraw.calls.length !== 1) {
    noteError('automatic drawing', `expected one drawing call, got ${autoDraw.calls.length}`);
  }
  if (!autoDraw.calls[0] || autoDraw.calls[0].length !== 4) {
    noteError('automatic drawing', 'unexpected commands reached the bridge');
  }
  if (autoDraw.state !== 'done' || !/Drew A, B, C/.test(autoDraw.status)) {
    noteError('automatic drawing', `unexpected result: ${JSON.stringify(autoDraw)}`);
  }
  if (autoDraw.actionHidden !== false || autoDraw.action !== 'Draw again') {
    noteError('automatic drawing', 'redraw action was not offered');
  }
  if (autoDraw.drawingFlag !== true || !/canvas on/.test(autoDraw.meta)) {
    noteError('automatic drawing', 'the request did not advertise drawing');
  }
  await capture(ok, 'chat-draw-500.png');

  console.log('[chat-ui-test] step 7: switch off and manual draw');
  await ok.webContents.executeJavaScript("document.getElementById('new-chat').click(); true;");
  await ok.webContents.executeJavaScript("window.aiChat.setMockScenario('draw'); true;");
  await ok.webContents.executeJavaScript("document.getElementById('drawing-toggle').click(); true;");
  await submitPrompt(ok, 'Draw another triangle.');
  await wait(1400);
  const offDraw = await ok.webContents.executeJavaScript(`(() => {
    const block = document.querySelector('.draw-block');
    const calls = window.aiChat.getDrawCalls();
    const last = window.aiChat.getLastRequest();
    return {
      checked: document.getElementById('drawing-toggle').checked,
      status: block ? block.querySelector('.draw-status').textContent : '',
      state: block ? block.dataset.state : '',
      action: block ? block.querySelector('.draw-action').textContent : '',
      callCount: calls.length,
      drawingFlag: last ? last.drawing : null
    };
  })()`);
  console.log('[chat-ui-test] drawing off state', offDraw);
  if (offDraw.checked || offDraw.drawingFlag !== false) {
    noteError('drawing off', 'the request still advertised drawing');
  }
  if (offDraw.callCount !== 1) {
    noteError('drawing off', 'commands were drawn while the switch was off');
  }
  if (offDraw.state !== 'off' || offDraw.status !== 'Drawing is off.'
      || offDraw.action !== 'Turn on & draw') {
    noteError('drawing off', `unexpected block state: ${JSON.stringify(offDraw)}`);
  }

  await ok.webContents.executeJavaScript("document.querySelector('.draw-action').click(); true;");
  await wait(500);
  const manualDraw = await ok.webContents.executeJavaScript(`(() => {
    const block = document.querySelector('.draw-block');
    const calls = window.aiChat.getDrawCalls();
    return {
      checked: document.getElementById('drawing-toggle').checked,
      status: block ? block.querySelector('.draw-status').textContent : '',
      state: block ? block.dataset.state : '',
      callCount: calls.length
    };
  })()`);
  console.log('[chat-ui-test] manual drawing state', manualDraw);
  if (!manualDraw.checked || manualDraw.callCount !== 2) {
    noteError('manual drawing', 'turning on the switch did not draw the block');
  }
  if (manualDraw.state !== 'done' || !/Drew A, B, C/.test(manualDraw.status)) {
    noteError('manual drawing', `unexpected result: ${JSON.stringify(manualDraw)}`);
  }

  console.log('[chat-ui-test] step 8: drawing failure state');
  await ok.webContents.executeJavaScript("document.getElementById('new-chat').click(); true;");
  await ok.webContents.executeJavaScript("window.aiChat.setMockScenario('draw-fail'); true;");
  await submitPrompt(ok, 'Draw a triangle again.');
  await wait(1400);
  const failedDraw = await ok.webContents.executeJavaScript(`(() => {
    const block = document.querySelector('.draw-block');
    return {
      status: block ? block.querySelector('.draw-status').textContent : '',
      state: block ? block.dataset.state : '',
      action: block ? block.querySelector('.draw-action').textContent : ''
    };
  })()`);
  console.log('[chat-ui-test] failed drawing state', failedDraw);
  if (failedDraw.state !== 'error' || failedDraw.action !== 'Retry'
      || !/rejected the drawing/.test(failedDraw.status)) {
    noteError('failed drawing', `unexpected failure state: ${JSON.stringify(failedDraw)}`);
  }

  ok.destroy();

  const missing = await createChatWindow(500, 620, 'missing');
  const missingState = await missing.webContents.executeJavaScript(`({
    bannerVisible: !document.getElementById('config-banner').hidden,
    bannerText: document.getElementById('config-banner').innerText,
    sendDisabled: document.getElementById('send').disabled,
    placeholder: document.getElementById('prompt').placeholder
  })`);
  console.log('[chat-ui-test] missing key state', missingState);
  if (!missingState.bannerVisible || !/DS-API-KEY/.test(missingState.bannerText)) {
    noteError('missing key', 'configuration banner was not rendered');
  }
  if (missingState.sendDisabled !== true) {
    noteError('missing key', 'send button should be disabled without a key');
  }
  await capture(missing, 'chat-missing-key-500.png');
  await metrics(missing, 'missing key 500');
  missing.destroy();

  if (errors.length > 0) {
    console.error(`[chat-ui-test] ${errors.length} problem(s) found`);
    process.exitCode = 1;
  } else {
    console.log('[chat-ui-test] all UI checks passed');
  }
}

app.whenReady().then(main).catch((error) => {
  console.error('[chat-ui-test] fatal', error);
  process.exitCode = 1;
}).finally(() => {
  app.quit();
});
