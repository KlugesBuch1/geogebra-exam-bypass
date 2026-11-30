'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const WINDOWS = process.platform === 'win32';
const HELPER = path.join(__dirname, '..', 'network-toggle.ps1');
const POWERSHELL = process.env.GGB_POWERSHELL || path.join(
  process.env.SystemRoot || 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe'
);

function runHelper(mode) {
  return spawnSync(POWERSHELL, [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    HELPER,
    '-Mode',
    mode,
  ], {
    encoding: 'utf8',
    timeout: 30000,
    windowsHide: true,
  });
}

test('the helper reports the radio state without changing it', { skip: !WINDOWS }, () => {
  const run = runHelper('status');
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const lines = run.stdout.trim().split(/\r?\n/);
  const state = JSON.parse(lines[lines.length - 1]);
  assert.equal(state.ok, true);
  assert.equal(state.mode, 'status');
  assert.ok(Array.isArray(state.wifi));
  for (const value of state.wifi) {
    assert.ok(value === 'On' || value === 'Off', `unexpected Wi-Fi state ${value}`);
  }
  assert.equal(typeof state.airplane, 'boolean');
});

test('the controller can be disabled for tests and CI', { skip: !WINDOWS }, async () => {
  process.env.GGB_DISABLE_NETWORK_TOGGLE = '1';
  try {
    const network = require('../network');
    assert.deepEqual(await network.enable(), { ok: true, skipped: true, mode: 'on' });
    assert.deepEqual(await network.disable(), { ok: true, skipped: true, mode: 'off' });
    assert.deepEqual(network.disableNow(), { ok: true, skipped: true, mode: 'off' });
  } finally {
    delete process.env.GGB_DISABLE_NETWORK_TOGGLE;
  }
});
