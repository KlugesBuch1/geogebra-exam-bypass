'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const shortcuts = require('../shortcuts');

function key(overrides = {}) {
  return {
    type: 'keyDown',
    key: '',
    code: '',
    control: false,
    meta: false,
    alt: false,
    shift: false,
    isAutoRepeat: false,
    ...overrides,
  };
}

test('Alt+Shift+0 is recognised by physical key and by typed character', () => {
  assert.equal(
    shortcuts.isToggleShortcut(key({ alt: true, shift: true, code: 'Digit0', key: ')' })),
    true
  );
  assert.equal(
    shortcuts.isToggleShortcut(key({ alt: true, shift: true, code: 'Numpad0', key: 'Insert' })),
    true
  );
  // Synthetic events may only carry the character.
  assert.equal(shortcuts.isToggleShortcut(key({ alt: true, shift: true, key: ')' })), true);
  assert.equal(shortcuts.isToggleShortcut(key({ alt: true, shift: true, key: '0' })), true);
});

test('the toggle needs exactly Alt and Shift on a fresh key down', () => {
  assert.equal(shortcuts.isToggleShortcut(key({ code: 'Digit0', key: '0' })), false);
  assert.equal(shortcuts.isToggleShortcut(key({ alt: true, code: 'Digit0', key: '0' })), false);
  assert.equal(shortcuts.isToggleShortcut(key({ shift: true, code: 'Digit0', key: ')' })), false);
  assert.equal(
    shortcuts.isToggleShortcut(key({ control: true, alt: true, shift: true, code: 'Digit0' })),
    false
  );
  assert.equal(
    shortcuts.isToggleShortcut(key({ alt: true, shift: true, code: 'Digit0', isAutoRepeat: true })),
    false
  );
  assert.equal(
    shortcuts.isToggleShortcut(key({ type: 'keyUp', alt: true, shift: true, code: 'Digit0' })),
    false
  );
  assert.equal(shortcuts.isToggleShortcut(key({ alt: true, shift: true, code: 'Digit4' })), false);
});

test('Ctrl+3 opens the assistant only while shortcuts are enabled', () => {
  const ctrl3 = key({ control: true, code: 'Digit3', key: '3' });
  assert.equal(shortcuts.classifyInput(ctrl3, true), 'assistant');
  assert.equal(shortcuts.classifyInput(ctrl3, false), 'blocked');
  assert.equal(shortcuts.isCtrl3(key({ meta: true, code: 'Numpad3', key: '3' })), true);
});

test('Ctrl+1 and Ctrl+2 stay with GeoGebra unless shortcuts are off', () => {
  for (const digit of ['1', '2']) {
    const ctrlDigit = key({ control: true, code: `Digit${digit}`, key: digit });
    assert.equal(shortcuts.isAppShortcut(ctrlDigit), true);
    assert.equal(shortcuts.classifyInput(ctrlDigit, true), null);
    assert.equal(shortcuts.classifyInput(ctrlDigit, false), 'blocked');
  }
});

test('the master toggle still fires while shortcuts are disabled', () => {
  const toggle = key({ alt: true, shift: true, code: 'Digit0', key: ')' });
  assert.equal(shortcuts.classifyInput(toggle, true), 'toggle');
  assert.equal(shortcuts.classifyInput(toggle, false), 'toggle');
});

test('unrelated keys are left alone', () => {
  assert.equal(shortcuts.classifyInput(key({ code: 'KeyA', key: 'a' }), false), null);
  assert.equal(shortcuts.classifyInput(key({ control: true, code: 'Digit4', key: '4' }), false), null);
  // Ctrl+Shift+1 is not one of our shortcuts.
  assert.equal(
    shortcuts.classifyInput(
      key({ control: true, shift: true, code: 'Digit1', key: '!' }),
      false
    ),
    null
  );
});
