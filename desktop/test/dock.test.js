'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { MIN_DOCK_HEIGHT, dockBounds } = require('../dock');

const CONTENT = { width: 1266, height: 763 };

test('the dock fills the area below the algebra input', () => {
  const bounds = dockBounds(
    { x: 0, y: 247.4, width: 380, height: 515.6 },
    CONTENT
  );
  assert.deepEqual(bounds, { x: 0, y: 247, width: 380, height: 516 });
});

test('the dock is rounded to whole pixels and clamped to the window', () => {
  assert.deepEqual(
    dockBounds({ x: 12.4, y: 80.6, width: 100.2, height: 60.5 }, CONTENT),
    { x: 12, y: 81, width: 101, height: 60 }
  );
  assert.deepEqual(
    dockBounds({ x: -8, y: -4, width: 2000, height: 2000 }, CONTENT),
    { x: 0, y: 0, width: 1266, height: 763 }
  );
  assert.deepEqual(
    dockBounds({ x: 1200, y: 700, width: 300, height: 200 }, CONTENT),
    { x: 1200, y: 700, width: 66, height: 63 }
  );
});

test('invalid anchors do not produce a dock', () => {
  assert.equal(dockBounds(null, CONTENT), null);
  assert.equal(dockBounds({ x: 0, y: 0, width: 0, height: 100 }, CONTENT), null);
  assert.equal(dockBounds({ x: 0, y: 0, width: 100, height: 0 }, CONTENT), null);
  assert.equal(dockBounds({ x: 0, y: 0, width: 100, height: 100 }, null), null);
  assert.equal(dockBounds({ x: 'a', y: 0, width: 100, height: 100 }, CONTENT), null);
  assert.equal(dockBounds({ x: 0, y: 0, width: 100, height: 100 }, { width: 0, height: 0 }), null);
});

test('the minimum dock height leaves room for the chat', () => {
  assert.equal(MIN_DOCK_HEIGHT, 120);
  assert.ok(dockBounds({ x: 0, y: 600, width: 380, height: 119 }, CONTENT).height
    < MIN_DOCK_HEIGHT);
  assert.ok(dockBounds({ x: 0, y: 600, width: 380, height: 120 }, CONTENT).height
    >= MIN_DOCK_HEIGHT);
});
