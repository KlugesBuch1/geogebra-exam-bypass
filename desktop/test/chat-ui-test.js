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
