'use strict';

// Test-only preload: mimics the production bridge and streams a canned answer so
// the chat window can be exercised without a DeepSeek key.

const { contextBridge } = require('electron');

const scenarioArg = process.argv.find((arg) => arg.startsWith('--mock-scenario='));
let scenario = scenarioArg ? scenarioArg.split('=')[1] : 'ok';
const listeners = new Set();
let timers = [];
let activeId = null;
let lastRequest = null;
const drawCalls = [];
const opacityCalls = [];

function emit(payload) {
  for (const listener of listeners) {
    listener(payload);
  }
}

function clearTimers() {
  for (const timer of timers) {
    clearTimeout(timer);
  }
  timers = [];
}

function schedule(delay, callback) {
  timers.push(setTimeout(callback, delay));
}

function streamAnswer(id) {
  const reasoning = [
    'The question asks for the sum of one and one. ',
    'Start with a single unit, then add one more unit. ',
    'That gives two units, so the result is two.',
  ];
  const answer = [
    '**1 + 1 = 2**\n\n',
    '- Start with one.\n',
    '- Add one more.\n\n',
    'So the result is `2`.',
  ];

  let delay = 20;
  schedule(delay, () => emit({ id, type: 'start' }));
  for (const text of reasoning) {
    delay += 55;
    schedule(delay, () => emit({ id, type: 'reasoning', text }));
  }
  for (const text of answer) {
    delay += 55;
    schedule(delay, () => emit({ id, type: 'content', text }));
  }
  delay += 40;
  schedule(delay, () => emit({ id, type: 'finish', reason: 'stop' }));
  delay += 20;
  schedule(delay, () => emit({ id, type: 'done' }));
}

function streamDrawAnswer(id) {
  const answer = [
    'Here is the triangle.\n\n',
    '```geogebra\nA = (0, 0)\nB = (4, 0)\nC = (2, 3)\nPolygon(A, B, C)\n```\n\n',
    'It has a 4-unit base and a height of 3.',
  ];

  let delay = 20;
  schedule(delay, () => emit({ id, type: 'start' }));
  delay += 55;
  schedule(delay, () => emit({
    id,
    type: 'reasoning',
    text: 'Place the three vertices, then connect them into a polygon. ',
  }));
  for (const text of answer) {
    delay += 55;
    schedule(delay, () => emit({ id, type: 'content', text }));
  }
  delay += 40;
  schedule(delay, () => emit({ id, type: 'finish', reason: 'stop' }));
  delay += 20;
  schedule(delay, () => emit({ id, type: 'done' }));
}

contextBridge.exposeInMainWorld('aiChat', {
  getStatus: async () => ({
    configured: scenario !== 'missing',
    model: 'deepseek-flash',
    efforts: ['off', 'low', 'high', 'max'],
  }),
  send: (request) => {
    activeId = request.id;
    lastRequest = request;
    clearTimers();
    if (scenario === 'error') {
      schedule(180, () => emit({
        id: request.id,
        type: 'error',
        message: 'DeepSeek rejected the API key. Check DS-API-KEY and restart GeoGebra.',
      }));
      return;
    }
    if (scenario === 'missing') {
      schedule(180, () => emit({
        id: request.id,
        type: 'error',
        message: 'DS-API-KEY is not set. Add it to your environment and restart GeoGebra.',
      }));
      return;
    }
    if (scenario === 'slow') {
      schedule(20, () => emit({ id: request.id, type: 'start' }));
      schedule(70, () => emit({
        id: request.id,
        type: 'content',
        text: 'This answer is still arriving',
      }));
      schedule(5000, () => emit({ id: request.id, type: 'done' }));
      return;
    }
    if (scenario === 'draw' || scenario === 'draw-fail') {
      streamDrawAnswer(request.id);
      return;
    }
    streamAnswer(request.id);
  },
  abort: (id) => {
    clearTimers();
    schedule(0, () => emit({ id: id || activeId, type: 'aborted' }));
  },
  draw: async (request) => {
    drawCalls.push(request);
    if (scenario === 'draw-fail') {
      return { ok: false, error: 'GeoGebra rejected the drawing.', results: [] };
    }
    const commands = Array.isArray(request && request.commands) ? request.commands : [];
    const results = commands.map((command) => {
      const label = /^([A-Za-z][A-Za-z0-9_]*)\s*=/.exec(command);
      return {
        command,
        ok: true,
        labels: label ? [label[1]] : [],
        error: '',
      };
    });
    return { ok: true, results };
  },
  getDrawCalls: () => drawCalls.map((call) => ({
    commands: Array.isArray(call && call.commands) ? call.commands.slice() : [],
  })),
  setOpacity: (value) => opacityCalls.push(value),
  getOpacityCalls: () => opacityCalls.slice(),
  getLastRequest: () => lastRequest,
  openExternal: () => {},
  onEvent: (callback) => {
    listeners.add(callback);
    return () => listeners.delete(callback);
  },
  setMockScenario: (value) => {
    scenario = value;
  },
});
