'use strict';

// Keyboard shortcuts used by the desktop shell.
//
// Alt+Shift+0 is the master switch for the app's own shortcuts (Ctrl+1, Ctrl+2
// and Ctrl+3). It stays live while the others are off, otherwise there would be
// no way to turn them back on.

const TOGGLE_SHORTCUT = 'Alt+Shift+0';

function isKeyDown(input) {
  return Boolean(input) && input.type === 'keyDown' && !input.isAutoRepeat;
}

// `code` is the physical key, so it survives Shift (Shift+0 reports ")") and
// layouts with a different digit row. Fall back to `key` for synthetic events
// that leave `code` empty.
function digitOf(input) {
  const code = typeof input.code === 'string' ? input.code : '';
  const fromCode = /^(?:Digit|Numpad)([0-9])$/.exec(code);
  if (fromCode) {
    return fromCode[1];
  }
  const key = typeof input.key === 'string' ? input.key : '';
  if (key === ')') {
    return '0';
  }
  return /^[0-9]$/.test(key) ? key : '';
}

function hasControl(input) {
  return Boolean(input.control || input.meta) && !input.alt && !input.shift;
}

function isCtrlDigit(input, digits) {
  return isKeyDown(input) && hasControl(input) && digits.includes(digitOf(input));
}

/**
 * @param {object} input Electron before-input-event input
 * @return {boolean} whether Alt+Shift+0 was pressed
 */
function isToggleShortcut(input) {
  return isKeyDown(input)
    && Boolean(input.alt)
    && Boolean(input.shift)
    && !input.control
    && !input.meta
    && digitOf(input) === '0';
}

/**
 * @param {object} input Electron before-input-event input
 * @return {boolean} whether Ctrl+3 was pressed
 */
function isCtrl3(input) {
  return isCtrlDigit(input, ['3']);
}

/**
 * @param {object} input Electron before-input-event input
 * @return {boolean} whether a shortcut owned by this app was pressed
 */
function isAppShortcut(input) {
  return isCtrlDigit(input, ['1', '2', '3']);
}

/**
 * Decide what the main process should do with a key event.
 *
 * `assistant` opens or closes the docked assistant. `blocked` swallows one of
 * our shortcuts while the master switch is off. `toggle` flips that switch.
 * `null` leaves the event to GeoGebra, including Ctrl+1/Ctrl+2, which the page
 * handles itself while the switch is on.
 *
 * @param {object} input Electron before-input-event input
 * @param {boolean} enabled whether the app's shortcuts are enabled
 * @return {'toggle'|'assistant'|'blocked'|null} action to take
 */
function classifyInput(input, enabled) {
  if (isToggleShortcut(input)) {
    return 'toggle';
  }
  if (!enabled && isAppShortcut(input)) {
    return 'blocked';
  }
  if (isCtrl3(input)) {
    return 'assistant';
  }
  return null;
}

module.exports = {
  TOGGLE_SHORTCUT,
  classifyInput,
  isAppShortcut,
  isCtrl3,
  isToggleShortcut,
};
