'use strict';

// End-to-end check for the real desktop shell:
// - launches desktop/main.js with DS-API-KEY and a local DeepSeek-compatible server
// - sends Ctrl+3 through the Chrome DevTools protocol
// - verifies the chat window, IPC streaming, auth header, and reasoning levels
//
// Run with: node desktop/test/integration-test.js

const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const DESKTOP = path.join(ROOT, 'desktop');
const ELECTRON = path.join(DESKTOP, 'node_modules', 'electron', 'dist', 'electron.exe');
const APP_EXE = process.env.GGB_APP_EXE || ELECTRON;
const APP_ARGS = process.env.GGB_APP_EXE ? [] : [DESKTOP];
const OUT_DIR = path.join(ROOT, '.pandacode', 'progress-shots');
const SCREENSHOT = path.join(OUT_DIR, 'chat-integration.png');
const APP_LOG = path.join(OUT_DIR, 'chat-integration-app.log');

const requests = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let drawingCount = 0;

function waitFor(label, check, timeoutMs = 12000, intervalMs = 150) {
  return (async () => {
    const deadline = Date.now() + timeoutMs;
    let lastError = null;
    while (Date.now() < deadline) {
      try {
        const result = await check();
        if (result) {
          return result;
        }
      } catch (error) {
        lastError = error;
      }
      await sleep(intervalMs);
    }
    throw new Error(`timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
  })();
}

function startMockServer() {
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/chat/completions') {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found');
      return;
    }
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        res.writeHead(400).end('bad json');
        return;
      }
      requests.push({ headers: req.headers, body });
      const withReasoning = body.thinking && body.thinking.type === 'enabled';
      const lastUser = [...body.messages].reverse()
        .find((message) => message && message.role === 'user');
      const wantsDrawing = Boolean(lastUser && /draw/i.test(lastUser.content));

      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      const send = (payload) => res.write(`data: ${JSON.stringify(payload)}\n\n`);

      if (wantsDrawing) {
        drawingCount += 1;
        const labels = drawingCount === 1 ? ['A', 'B', 'C'] : ['D', 'E', 'F'];
        const content = [
          'Here is the construction.',
          '',
          '```geogebra',
          `${labels[0]} = (1, 2)`,
          `${labels[1]} = (4, 2)`,
          `${labels[2]} = (2, 5)`,
          `Polygon(${labels[0]}, ${labels[1]}, ${labels[2]})`,
          '```',
          '',
        ].join('\n');
        setTimeout(() => send({
          choices: [{ delta: { content } }],
        }), 140);
        setTimeout(() => send({
          choices: [{ delta: {}, finish_reason: 'stop' }],
        }), 270);
        setTimeout(() => {
          res.write('data: [DONE]\n\n');
          res.end();
        }, 310);
        return;
      }

      if (withReasoning) {
        send({ choices: [{ delta: { reasoning_content: 'Two plus two is four. ' } }] });
        setTimeout(() => send({
          choices: [{ delta: { reasoning_content: 'The sum is a single number.' } }],
        }), 70);
      }
      setTimeout(() => send({
        choices: [{ delta: { content: '**2 + 2 = 4**' } }],
      }), 140);
      setTimeout(() => send({
        choices: [{ delta: { content: '\n\nThe result is `4`.' } }],
      }), 210);
      setTimeout(() => send({
        choices: [{ delta: {}, finish_reason: 'stop' }],
      }), 270);
      setTimeout(() => {
        res.write('data: [DONE]\n\n');
        res.end();
      }, 310);
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const pending = new Map();
    let nextId = 0;
    const timer = setTimeout(() => reject(new Error('CDP connect timed out')), 5000);

    ws.addEventListener('open', () => {
      clearTimeout(timer);
      resolve({
        send(method, params = {}) {
          return new Promise((res, rej) => {
            const id = ++nextId;
            pending.set(id, { res, rej });
            ws.send(JSON.stringify({ id, method, params }));
          });
        },
        close() {
          ws.close();
        },
      });
    });
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (!message.id || !pending.has(message.id)) {
        return;
      }
      const { res, rej } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) {
        rej(new Error(`${message.error.message} (${message.error.code})`));
      } else {
        res(message.result);
      }
    });
    ws.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('CDP websocket error'));
    });
  });
}

async function listTargets(debugPort) {
  const response = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
  if (!response.ok) {
    throw new Error(`devtools list returned ${response.status}`);
  }
  return response.json();
}

async function waitForTarget(debugPort, predicate, label) {
  return waitFor(label, async () => {
    const targets = await listTargets(debugPort);
    return targets.find(predicate) || false;
  });
}

async function evaluate(cdp, expression) {
  const result = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails) {
    const details = result.exceptionDetails;
    const description = details.exception && details.exception.description;
    throw new Error(description || details.text || 'evaluation failed');
  }
  return result.result.value;
}

async function pressCtrl3(mainInspector) {
  // Synthetic CDP key events bypass Electron's before-input-event; sending the
  // key through webContents exercises the same path as a real Ctrl+3 press.
  await evaluate(mainInspector, `
    (() => {
      const { BrowserWindow } = process.mainModule.require('electron');
      const win = BrowserWindow.getAllWindows().find((candidate) =>
        candidate.webContents.getURL().includes('classic.html'));
      if (!win) throw new Error('GeoGebra window not found');
      win.focus();
      win.webContents.focus();
      win.webContents.sendInputEvent({
        type: 'keyDown',
        keyCode: '3',
        modifiers: ['control']
      });
      win.webContents.sendInputEvent({
        type: 'keyUp',
        keyCode: '3',
        modifiers: ['control']
      });
      return true;
    })()
  `);
}

async function sendPrompt(cdp, prompt) {
  await evaluate(cdp, `
    (() => {
      const input = document.getElementById('prompt');
      input.value = ${JSON.stringify(prompt)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('composer').requestSubmit();
      return true;
    })()
  `);
}

async function lastAssistant(cdp) {
  return evaluate(cdp, `
    (() => {
      const all = Array.from(document.querySelectorAll('.message-assistant'));
      const last = all[all.length - 1];
      if (!last) return { count: all.length };
      return {
        count: all.length,
        streaming: last.dataset.streaming === 'true',
        answer: last.querySelector('.answer').innerText,
        reasoning: last.querySelector('.reasoning-text').textContent,
        reasoningHidden: last.querySelector('.reasoning-block').hidden,
        meta: last.querySelector('.message-meta').textContent,
        error: last.querySelector('.error-box:not([hidden])')
          ? last.querySelector('.error-box').innerText
          : ''
      };
    })()
  `);
}

async function waitForAnswer(cdp, expected) {
  return waitFor(`answer containing ${expected}`, async () => {
    const state = await lastAssistant(cdp);
    if (state.error) {
      throw new Error(`chat error: ${state.error}`);
    }
    return state.answer && state.answer.includes(expected) && !state.streaming ? state : false;
  }, 15000);
}

async function drawBlockState(cdp) {
  return evaluate(cdp, `
    (() => {
      const blocks = document.querySelectorAll('.draw-block');
      const block = blocks[blocks.length - 1];
      if (!block) return null;
      return {
        state: block.dataset.state,
        status: block.querySelector('.draw-status').textContent,
        action: block.querySelector('.draw-action').textContent
      };
    })()
  `);
}

async function waitForDrawState(cdp, expected, label) {
  return waitFor(label, async () => {
    const state = await drawBlockState(cdp);
    return state && state.state === expected ? state : false;
  }, 12000);
}

async function ensureDrawingEnabled(cdp) {
  return evaluate(cdp, `
    (() => {
      const toggle = document.getElementById('drawing-toggle');
      if (!toggle.checked) toggle.click();
      return toggle.checked;
    })()
  `);
}

async function clickReasoningUntil(cdp, label) {
  for (let i = 0; i < 4; i += 1) {
    const value = await evaluate(cdp, "document.getElementById('reasoning-value').textContent");
    if (value === label) {
      return value;
    }
    await evaluate(cdp, "document.getElementById('reasoning').click(); true");
    await sleep(80);
  }
  return evaluate(cdp, "document.getElementById('reasoning-value').textContent");
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  if (!fs.existsSync(APP_EXE)) {
    throw new Error(`Electron runtime missing: ${APP_EXE}`);
  }

  const { server, port: apiPort } = await startMockServer();
  const debugPort = 9300 + Math.floor(Math.random() * 300);
  const inspectPort = 9600 + Math.floor(Math.random() * 300);
  const logFd = fs.openSync(APP_LOG, 'w');
  let child = null;
  let mainInspector = null;
  let chatCdp = null;
  let ggbCdp = null;
  // An isolated profile avoids the single-instance lock of an already running
  // packaged GeoGebra and keeps the test's cache out of the user profile.
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ggb-integration-'));

  try {
    console.log(`[integration] mock DeepSeek on http://127.0.0.1:${apiPort}`);
    child = spawn(APP_EXE, [
      `--inspect=${inspectPort}`,
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userDataDir}`,
      ...APP_ARGS,
    ], {
      env: {
        ...process.env,
        'DS-API-KEY': 'test-key-from-env',
        DS_API_BASE: `http://127.0.0.1:${apiPort}`,
      },
      stdio: ['ignore', logFd, logFd],
      windowsHide: false,
    });

    await waitFor('Electron devtools endpoint', async () => {
      if (child.exitCode !== null) {
        throw new Error(`Electron exited with code ${child.exitCode}`);
      }
      try {
        const response = await fetch(`http://127.0.0.1:${debugPort}/json/version`);
        return response.ok;
      } catch {
        return false;
      }
    }, 20000);

    const ggbTarget = await waitForTarget(
      debugPort,
      (target) => target.type === 'page' && target.url.includes('classic.html'),
      'GeoGebra main window'
    );
    ggbCdp = await connectCdp(ggbTarget.webSocketDebuggerUrl);
    await ggbCdp.send('Runtime.enable');
    await waitFor('GeoGebra applet', () => evaluate(
      ggbCdp,
      'Boolean(window.ggbApplet && window.ggbApplet.evalCommand)'
    ), 30000, 250);
    const inspectorTarget = await waitFor('main process inspector', async () => {
      const response = await fetch(`http://127.0.0.1:${inspectPort}/json/list`);
      if (!response.ok) {
        return false;
      }
      const targets = await response.json();
      return targets[0] || false;
    }, 10000);
    mainInspector = await connectCdp(inspectorTarget.webSocketDebuggerUrl);
    await sleep(800);

    console.log('[integration] pressing Ctrl+3');
    await pressCtrl3(mainInspector);

    const chatTarget = await waitForTarget(
      debugPort,
      (target) => target.type === 'page' && target.url.includes('chat.html'),
      'AI chat window'
    );
    chatCdp = await connectCdp(chatTarget.webSocketDebuggerUrl);
    await chatCdp.send('Runtime.enable');
    await chatCdp.send('Page.enable');

    const title = await evaluate(chatCdp, 'document.title');
    assert.equal(title, 'DeepSeek V4.1 Flash');
    await waitFor('chat status', async () => evaluate(chatCdp,
      "document.getElementById('config-banner').hidden === true"), 6000);

    await clickReasoningUntil(chatCdp, 'High');
    const initialBars = await evaluate(chatCdp,
      "document.querySelectorAll('.reasoning-bars i.on').length");
    assert.equal(initialBars, 2);
    console.log('[integration] chat window opened, high reasoning selected');

    console.log('[integration] transparency slider');
    await evaluate(chatCdp, `
      (() => {
        const slider = document.getElementById('transparency');
        slider.value = '50';
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()
    `);
    await sleep(150);
    const fadedOpacity = await evaluate(mainInspector, `
      (() => {
        const { BrowserWindow } = process.mainModule.require('electron');
        const win = BrowserWindow.getAllWindows().find((candidate) =>
          candidate.webContents.getURL().includes('chat.html'));
        return win ? win.getOpacity() : null;
      })()
    `);
    assert.ok(Math.abs(fadedOpacity - 0.5) < 0.01, `expected 0.5 opacity, got ${fadedOpacity}`);
    assert.equal(
      await evaluate(chatCdp, "localStorage.getItem('deepseek-transparency')"),
      '50'
    );
    assert.equal(
      await evaluate(chatCdp, "document.getElementById('transparency-value').textContent"),
      '50%'
    );

    await evaluate(chatCdp, `
      (() => {
        const slider = document.getElementById('transparency');
        slider.value = '0';
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()
    `);
    await sleep(150);
    const opaqueOpacity = await evaluate(mainInspector, `
      (() => {
        const { BrowserWindow } = process.mainModule.require('electron');
        const win = BrowserWindow.getAllWindows().find((candidate) =>
          candidate.webContents.getURL().includes('chat.html'));
        return win ? win.getOpacity() : null;
      })()
    `);
    assert.ok(Math.abs(opaqueOpacity - 1) < 0.01, `expected opaque window, got ${opaqueOpacity}`);
    console.log('[integration] transparency applied and remembered');

    await sendPrompt(chatCdp, 'What is 2 + 2?');
    const highAnswer = await waitForAnswer(chatCdp, '2 + 2 = 4');
    assert.match(highAnswer.meta, /High reasoning/);
    assert.match(highAnswer.reasoning, /Two plus two is four/);
    assert.equal(highAnswer.reasoningHidden, false);

    await waitFor('first DeepSeek request', () => requests.length === 1);
    const highRequest = requests[0];
    assert.equal(highRequest.headers.authorization, 'Bearer test-key-from-env');
    assert.equal(highRequest.body.model, 'deepseek-flash');
    assert.deepEqual(highRequest.body.thinking, { type: 'enabled' });
    assert.equal(highRequest.body.reasoning_effort, 'high');
    assert.equal(highRequest.body.stream, true);
    assert.equal(highRequest.body.messages[0].role, 'system');
    assert.match(highRequest.body.messages[0].content, /Probability Calculator/);
    assert.match(highRequest.body.messages[0].content, /```geogebra/);
    assert.equal(highRequest.body.messages.at(-1).content, 'What is 2 + 2?');

    const { data } = await chatCdp.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
    });
    fs.writeFileSync(SCREENSHOT, Buffer.from(data, 'base64'));
    console.log(`[integration] screenshot saved to ${SCREENSHOT}`);

    await evaluate(chatCdp, "document.getElementById('reasoning').click(); true");
    await sleep(100);
    const maxValue = await evaluate(chatCdp, "document.getElementById('reasoning-value').textContent");
    assert.equal(maxValue, 'Max');
    await sendPrompt(chatCdp, 'Now explain the same sum.');
    await waitForAnswer(chatCdp, '2 + 2 = 4');
    await waitFor('second DeepSeek request', () => requests.length === 2);
    const maxRequest = requests[1];
    assert.equal(maxRequest.body.reasoning_effort, 'max');
    assert.deepEqual(maxRequest.body.thinking, { type: 'enabled' });

    await evaluate(chatCdp, "document.getElementById('reasoning').click(); true");
    await sleep(100);
    const offValue = await evaluate(chatCdp, "document.getElementById('reasoning-value').textContent");
    const offBars = await evaluate(chatCdp,
      "document.querySelectorAll('.reasoning-bars i.on').length");
    assert.equal(offValue, 'Off');
    assert.equal(offBars, 0);

    await sendPrompt(chatCdp, 'Just the number, please.');
    const offAnswer = await waitForAnswer(chatCdp, '2 + 2 = 4');
    assert.equal(offAnswer.reasoningHidden, true);
    assert.match(offAnswer.meta, /No reasoning/);
    await waitFor('third DeepSeek request', () => requests.length === 3);
    const offRequest = requests[2];
    assert.deepEqual(offRequest.body.thinking, { type: 'disabled' });
    assert.equal('reasoning_effort' in offRequest.body, false);

    console.log('[integration] drawing on the real GeoGebra canvas');
    const drawingEnabled = await ensureDrawingEnabled(chatCdp);
    assert.equal(drawingEnabled, true);
    await sendPrompt(chatCdp, 'Draw a triangle with vertices A, B and C.');
    const drawAnswer = await waitForAnswer(chatCdp, 'Here is the construction.');
    assert.match(drawAnswer.answer, /A = \(1, 2\)/);

    const drawState = await waitForDrawState(chatCdp, 'done', 'completed drawing');
    assert.match(drawState.status, /Drew A, B, C/);
    await waitFor('drawn triangle objects', async () => {
      const names = await evaluate(ggbCdp, 'window.ggbApplet.getAllObjectNames()');
      return ['A', 'B', 'C'].every((name) => names.includes(name)) ? names : false;
    }, 10000);

    await waitFor('fourth DeepSeek request', () => requests.length === 4);
    const drawRequest = requests[3];
    assert.equal(drawRequest.body.messages[0].role, 'system');
    assert.match(drawRequest.body.messages[0].content, /Probability Calculator/);
    assert.match(drawRequest.body.messages[0].content, /```geogebra/);
    assert.equal(
      drawRequest.body.messages.at(-1).content,
      'Draw a triangle with vertices A, B and C.'
    );

    await evaluate(chatCdp, "document.getElementById('drawing-toggle').click(); true");
    assert.equal(
      await evaluate(chatCdp, "document.getElementById('drawing-toggle').checked"),
      false
    );
    await sendPrompt(chatCdp, 'Draw a square.');
    await waitForAnswer(chatCdp, 'Here is the construction.');
    const offDrawState = await waitForDrawState(chatCdp, 'off', 'drawing off state');
    assert.equal(offDrawState.status, 'Drawing is off.');
    const namesWhileOff = await evaluate(ggbCdp, 'window.ggbApplet.getAllObjectNames()');
    for (const name of ['D', 'E', 'F']) {
      assert.equal(namesWhileOff.includes(name), false, `${name} should not be drawn while off`);
    }

    await waitFor('fifth DeepSeek request', () => requests.length === 5);
    const noDrawRequest = requests[4];
    assert.equal(noDrawRequest.body.messages[0].role, 'system');
    assert.match(noDrawRequest.body.messages[0].content, /Probability Calculator/);
    assert.doesNotMatch(noDrawRequest.body.messages[0].content, /```geogebra/);
    assert.equal(
      noDrawRequest.body.messages.at(-1).content,
      'Draw a square.'
    );

    await evaluate(chatCdp, `
      (() => {
        const blocks = document.querySelectorAll('.draw-block');
        const block = blocks[blocks.length - 1];
        block.querySelector('.draw-action').click();
        return true;
      })()
    `);
    const manualState = await waitForDrawState(chatCdp, 'done', 'manual draw completion');
    assert.match(manualState.status, /Drew D, E, F/);
    assert.equal(
      await evaluate(chatCdp, "document.getElementById('drawing-toggle').checked"),
      true
    );
    await waitFor('manually drawn square objects', async () => {
      const names = await evaluate(ggbCdp, 'window.ggbApplet.getAllObjectNames()');
      return ['D', 'E', 'F'].every((name) => names.includes(name)) ? names : false;
    }, 10000);
    console.log('[integration] drawing, disabled drawing and manual draw verified');

    console.log('[integration] Ctrl+3 and reasoning levels verified');
    await pressCtrl3(mainInspector);
    await sleep(500);
    const chatTargets = (await listTargets(debugPort))
      .filter((target) => target.type === 'page' && target.url.includes('chat.html'));
    assert.equal(chatTargets.length, 1, 'Ctrl+3 should focus, not duplicate, the chat window');
    console.log('[integration] second Ctrl+3 focuses the existing chat window');
  } finally {
    if (chatCdp) {
      chatCdp.close();
    }
    if (ggbCdp) {
      ggbCdp.close();
    }
    if (mainInspector) {
      mainInspector.close();
    }
    if (child && child.exitCode === null) {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    }
    fs.closeSync(logFd);
    server.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // Windows can keep a profile handle briefly after the process exits.
    }
  }

  assert.equal(requests.length, 5);
  console.log('[integration] all integration checks passed');
}

main().catch((error) => {
  console.error('[integration] failed:', error);
  try {
    if (fs.existsSync(APP_LOG)) {
      console.error('[integration] app log (tail):');
      console.error(fs.readFileSync(APP_LOG, 'utf8').split('\n').slice(-30).join('\n'));
    }
  } catch {
    // Ignore log read failures.
  }
  process.exitCode = 1;
});
