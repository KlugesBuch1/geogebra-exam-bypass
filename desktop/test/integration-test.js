'use strict';

// End-to-end check for the real desktop shell:
// - launches desktop/main.js with DS-API-KEY and a local DeepSeek-compatible server
// - sends Ctrl+3 through the Chrome DevTools protocol
// - verifies the docked assistant view, IPC streaming, auth header, and reasoning levels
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

async function pressShortcut(mainInspector, keyCode, modifiers) {
  // Synthetic CDP key events bypass Electron's before-input-event; sending the
  // key through webContents exercises the same path as a real key press.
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
        keyCode: ${JSON.stringify(keyCode)},
        modifiers: ${JSON.stringify(modifiers)}
      });
      win.webContents.sendInputEvent({
        type: 'keyUp',
        keyCode: ${JSON.stringify(keyCode)},
        modifiers: ${JSON.stringify(modifiers)}
      });
      return true;
    })()
  `);
}

async function pressCtrl3(mainInspector) {
  await pressShortcut(mainInspector, '3', ['control']);
}

async function chatViewState(mainInspector) {
  return evaluate(mainInspector, `
    (() => {
      const { BrowserWindow } = process.mainModule.require('electron');
      const windows = BrowserWindow.getAllWindows();
      const win = windows.find((candidate) =>
        candidate.webContents.getURL().includes('classic.html'));
      if (!win) return null;
      const view = win.contentView.children.find((candidate) =>
        candidate.webContents && candidate.webContents.getURL().includes('chat.html'));
      if (!view) return null;
      return {
        windowCount: windows.length,
        bounds: view.getBounds(),
        visible: typeof view.getVisible === 'function' ? view.getVisible() : true
      };
    })()
  `);
}

async function algebraDockAnchor(ggbCdp) {
  return evaluate(ggbCdp, `
    (() => {
      const panel = document.querySelector('.algebraPanel');
      const input = document.querySelector('.avInputItem');
      if (!panel || !input) return null;
      const p = panel.getBoundingClientRect();
      const i = input.getBoundingClientRect();
      return { x: p.x, y: i.bottom, width: p.width, height: p.bottom - i.bottom };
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
        // Ctrl+3 also switches the machine's radios; leave the real network
        // alone while the test drives the panel.
        GGB_DISABLE_NETWORK_TOGGLE: '1',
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

    const title = await waitFor('chat page title', async () => {
      const value = await evaluate(chatCdp, 'document.title');
      return value === 'AI Assistant' ? value : false;
    }, 6000);
    assert.equal(title, 'AI Assistant');
    await waitFor('chat page ready', async () => evaluate(chatCdp,
      "Boolean(document.getElementById('reasoning')"
      + " && document.getElementById('reasoning').dataset.effort)"), 6000);
    await waitFor('chat status', async () => evaluate(chatCdp,
      "document.getElementById('config-banner').hidden === true"), 6000);

    await waitFor('docked chat view', async () => {
      const state = await chatViewState(mainInspector);
      return state && state.visible && state.bounds.height > 0 ? state : false;
    }, 6000);
    const dockState = await chatViewState(mainInspector);
    const anchor = await algebraDockAnchor(ggbCdp);
    assert.equal(dockState.windowCount, 1, 'the assistant should not be a second window');
    assert.ok(dockState.bounds.width > 300, `unexpected dock width ${dockState.bounds.width}`);
    assert.ok(dockState.bounds.height > 100, `unexpected dock height ${dockState.bounds.height}`);
    assert.ok(Math.abs(dockState.bounds.x - anchor.x) <= 1, 'dock is not aligned with the algebra view');
    assert.ok(Math.abs(dockState.bounds.width - anchor.width) <= 1, 'dock width does not match the algebra view');
    assert.ok(Math.abs(dockState.bounds.y - anchor.y) <= 1, 'dock is not below the algebra input');
    assert.ok(Math.abs(dockState.bounds.height - anchor.height) <= 1, 'dock does not fill the algebra view');
    console.log('[integration] assistant docked below the algebra input', dockState.bounds);

    await clickReasoningUntil(chatCdp, 'High');
    const initialBars = await evaluate(chatCdp,
      "document.querySelectorAll('.reasoning-bars i.on').length");
    assert.equal(initialBars, 2);
    console.log('[integration] assistant opened, high reasoning selected');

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
    assert.match(highRequest.body.messages[0].content, /Exam Calculation Steps/);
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
    assert.match(noDrawRequest.body.messages[0].content, /Exam Calculation Steps/);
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

    const finalDock = await chatViewState(mainInspector);
    const finalAnchor = await algebraDockAnchor(ggbCdp);
    assert.equal(finalDock.visible, true, 'the dock should stay visible with a longer construction');
    assert.ok(finalDock.bounds.height >= 120, `dock shrank too far: ${finalDock.bounds.height}`);
    assert.ok(Math.abs(finalDock.bounds.y - finalAnchor.y) <= 2,
      'the dock should leave the algebra input visible');
    console.log('[integration] the dock keeps the algebra input visible', finalDock.bounds);

    console.log('[integration] Ctrl+3 hides and shows the docked assistant');
    await pressCtrl3(mainInspector);
    await sleep(500);
    const hiddenDock = await chatViewState(mainInspector);
    assert.equal(hiddenDock.windowCount, 1);
    assert.equal(hiddenDock.visible, false, 'Ctrl+3 should hide the docked assistant');
    await pressCtrl3(mainInspector);
    await sleep(500);
    const shownDock = await chatViewState(mainInspector);
    assert.equal(shownDock.windowCount, 1);
    assert.equal(shownDock.visible, true, 'Ctrl+3 should show the docked assistant again');
    const chatTargets = (await listTargets(debugPort))
      .filter((target) => target.type === 'page' && target.url.includes('chat.html'));
    assert.equal(chatTargets.length, 1, 'Ctrl+3 should reuse, not duplicate, the assistant view');
    console.log('[integration] one docked assistant view is reused after hiding');

    console.log('[integration] Alt+Shift+0 disables and re-enables all shortcuts');
    await pressShortcut(mainInspector, '0', ['alt', 'shift']);
    await sleep(300);
    const disabledToast = await evaluate(
      ggbCdp,
      "document.getElementById('ggb-shortcut-toast').textContent"
    );
    assert.match(disabledToast, /disabled/i);
    await pressCtrl3(mainInspector);
    await sleep(500);
    const gatedDock = await chatViewState(mainInspector);
    assert.equal(gatedDock.visible, true, 'Ctrl+3 should be ignored while shortcuts are off');

    await pressShortcut(mainInspector, '0', ['alt', 'shift']);
    await sleep(300);
    const enabledToast = await evaluate(
      ggbCdp,
      "document.getElementById('ggb-shortcut-toast').textContent"
    );
    assert.match(enabledToast, /enabled/i);
    await pressCtrl3(mainInspector);
    await sleep(500);
    const restoredDock = await chatViewState(mainInspector);
    assert.equal(restoredDock.visible, false, 'Ctrl+3 should work again after re-enabling');
    console.log('[integration] shortcut master switch verified');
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
