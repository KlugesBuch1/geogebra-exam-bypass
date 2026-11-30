'use strict';

// Network side effects of the assistant panel: while it is open the machine
// needs Wi-Fi, and while it is closed the machine goes back to airplane mode.
// The actual Windows calls live in network-toggle.ps1; this module only keeps
// the requests ordered and limits how many times the helper is started.

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SOURCE_HELPER = path.join(__dirname, 'network-toggle.ps1');
// Packaged builds keep the script inside app.asar, which PowerShell cannot
// open. Read it through Electron's patched fs and run a real file from temp.
const HELPER = stageHelper();
const POWERSHELL = process.env.GGB_POWERSHELL || path.join(
  process.env.SystemRoot || 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe'
);
const TIMEOUT_MS = 30000;

let queue = [];
let active = null;
let activeChild = null;

function stageHelper() {
  try {
    const source = fs.readFileSync(SOURCE_HELPER);
    const target = path.join(os.tmpdir(), 'geogebra-classic-network-toggle.ps1');
    try {
      let current = null;
      try {
        current = fs.readFileSync(target);
      } catch {
        // The first run has nothing to compare against.
      }
      if (!current || !current.equals(source)) {
        fs.writeFileSync(target, source);
      }
      return target;
    } catch {
      // A scanner may hold the shared file; use a process-specific copy.
      const fallback = path.join(
        os.tmpdir(),
        `geogebra-classic-network-toggle-${process.pid}.ps1`
      );
      fs.writeFileSync(fallback, source);
      return fallback;
    }
  } catch (error) {
    console.warn(`[network] could not stage the helper: ${error.message}`);
    return SOURCE_HELPER;
  }
}

function isDisabled() {
  return process.env.GGB_DISABLE_NETWORK_TOGGLE === '1';
}

function argumentList(mode) {
  return [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-WindowStyle',
    'Hidden',
    '-File',
    HELPER,
    '-Mode',
    mode,
  ];
}

function parseResult(stdout) {
  const lines = String(stdout || '').trim().split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try {
      const parsed = JSON.parse(lines[i]);
      if (parsed && typeof parsed === 'object') {
        return parsed;
      }
    } catch {
      // The helper prints one JSON line, but ignore anything before it.
    }
  }
  return null;
}

function warn(result) {
  if (result && result.ok) {
    return;
  }
  const detail = result && result.error ? result.error : 'unknown error';
  console.warn(`[network] ${result && result.mode ? result.mode : 'switch'} failed: ${detail}`);
}

function run(mode) {
  return new Promise((resolve) => {
    let settled = false;
    let stdout = '';
    let stderr = '';
    let timer = null;
    let child;

    const finish = (result) => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer) {
        clearTimeout(timer);
      }
      if (activeChild === child) {
        activeChild = null;
      }
      if (!result.ok) {
        warn(result);
      }
      resolve(result);
    };

    try {
      child = spawn(POWERSHELL, argumentList(mode), {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      finish({ ok: false, mode, error: error.message });
      return;
    }
    activeChild = child;

    timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // The process may already be gone.
      }
      finish({ ok: false, mode, error: 'The network switch timed out.' });
    }, TIMEOUT_MS);

    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (error) => {
      finish({ ok: false, mode, error: error.message });
    });
    child.on('close', (code) => {
      const parsed = parseResult(stdout);
      if (parsed) {
        finish(parsed);
        return;
      }
      const detail = stderr.trim() || `The network helper exited with code ${code}.`;
      finish({ ok: false, mode, error: detail.slice(0, 500) });
    });
  });
}

async function drain() {
  let last = { ok: true };
  try {
    while (queue.length > 0) {
      const mode = queue.shift();
      last = await run(mode);
    }
  } finally {
    active = null;
  }
  return last;
}

function request(mode) {
  if (isDisabled()) {
    return Promise.resolve({ ok: true, skipped: true, mode });
  }
  if (queue.length > 0 && queue[queue.length - 1] === mode) {
    return active || Promise.resolve({ ok: true, mode });
  }
  queue.push(mode);
  if (!active) {
    active = drain();
  }
  return active;
}

function requestNow(mode) {
  if (isDisabled()) {
    return { ok: true, skipped: true, mode };
  }
  // A pending "on" would otherwise be able to finish after this forced "off"
  // and leave the radios on during shutdown.
  if (activeChild) {
    try {
      activeChild.kill();
    } catch {
      // The process may already be gone.
    }
    activeChild = null;
  }
  queue = [];
  try {
    const result = spawnSync(POWERSHELL, argumentList(mode), {
      windowsHide: true,
      encoding: 'utf8',
      timeout: TIMEOUT_MS,
    });
    const parsed = parseResult(result.stdout);
    if (parsed) {
      if (!parsed.ok) {
        warn(parsed);
      }
      return parsed;
    }
    const detail = String(result.stderr || '').trim()
      || `The network helper exited with code ${result.status}.`;
    const failure = { ok: false, mode, error: detail.slice(0, 500) };
    warn(failure);
    return failure;
  } catch (error) {
    const failure = { ok: false, mode, error: error.message };
    warn(failure);
    return failure;
  }
}

function enable() {
  return request('on');
}

function disable() {
  return request('off');
}

// Used while the app window is closing, when there is no event loop left to
// await an asynchronous child process.
function disableNow() {
  return requestNow('off');
}

module.exports = { enable, disable, disableNow };
