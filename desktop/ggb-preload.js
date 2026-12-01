'use strict';

// The AI view is positioned from the GeoGebra page layout: the free area of the
// Algebra view below the input row. This preload only reports that rectangle to
// the main process; it exposes nothing to the page.

const { ipcRenderer } = require('electron');

const CHANNEL = 'ai-chat:dock-rect';
const RESERVED_HEIGHT = 240;
const MIN_RESERVED_HEIGHT = 120;
const SHORTCUT_TOAST_ID = 'ggb-shortcut-toast';

let scheduled = false;
let lastKey = '';
let dockOpen = false;
let reserved = 0;
let shortcutToast = null;
let shortcutToastTimer = null;

function panelElement() {
  return document.querySelector('.algebraPanel');
}

function treeElement() {
  return document.querySelector('.algebraView');
}

// Keep enough room below the last algebra row for the assistant. The padding is
// only added while the assistant is open and is removed again when it closes.
function applyReserve() {
  const panel = panelElement();
  const tree = treeElement();
  if (!panel || !tree) {
    return;
  }
  if (!dockOpen) {
    if (reserved !== 0) {
      reserved = 0;
      tree.style.paddingBottom = '';
    }
    return;
  }
  const maximum = Math.max(0, panel.clientHeight - 80);
  let next = Math.min(RESERVED_HEIGHT, maximum);
  if (next > 0 && next < MIN_RESERVED_HEIGHT) {
    next = Math.min(MIN_RESERVED_HEIGHT, maximum);
  }
  const styleValue = next > 0 ? `${next}px` : '';
  if (next !== reserved || tree.style.paddingBottom !== styleValue) {
    reserved = next;
    tree.style.paddingBottom = styleValue;
    if (dockOpen) {
      scrollReservedSpaceIntoView();
    }
  }
}

function measure() {
  applyReserve();
  const panel = panelElement();
  const input = document.querySelector('.avInputItem');
  if (!panel || !input) {
    return null;
  }
  const panelRect = panel.getBoundingClientRect();
  const inputRect = input.getBoundingClientRect();
  if (panelRect.width <= 0 || panelRect.height <= 0) {
    return null;
  }
  const bottom = panelRect.bottom;
  const reservedTop = reserved > 0 ? bottom - reserved : panelRect.top;
  const top = Math.max(panelRect.top, Math.min(inputRect.bottom, reservedTop));
  const height = bottom - top;
  if (height < 1) {
    return null;
  }
  return {
    x: panelRect.left,
    y: top,
    width: panelRect.width,
    height,
  };
}

function scrollReservedSpaceIntoView() {
  const panel = panelElement();
  if (panel && reserved > 0) {
    panel.scrollTop = panel.scrollHeight;
  }
  schedule();
}

function report() {
  scheduled = false;
  if (!dockOpen) {
    lastKey = '';
    return;
  }
  const anchor = measure();
  const key = anchor
    ? [anchor.x, anchor.y, anchor.width, anchor.height].map((value) => Math.round(value)).join('|')
    : 'none';
  if (key === lastKey) {
    return;
  }
  lastKey = key;
  ipcRenderer.send(CHANNEL, anchor);
}

function schedule() {
  if (scheduled) {
    return;
  }
  scheduled = true;
  requestAnimationFrame(report);
}

// Short confirmation for Alt+Shift+0. It is created from the preload, so the
// page bundle does not need to know about the master switch.
function showShortcutToast(payload) {
  if (!document.body) {
    return;
  }
  const enabled = !payload || payload.enabled !== false;
  const shortcut = payload && payload.shortcut ? payload.shortcut : 'Alt+Shift+0';

  if (!shortcutToast || !shortcutToast.isConnected) {
    shortcutToast = document.createElement('div');
    shortcutToast.id = SHORTCUT_TOAST_ID;
    shortcutToast.setAttribute('role', 'status');
    shortcutToast.setAttribute('aria-live', 'polite');
    Object.assign(shortcutToast.style, {
      position: 'fixed',
      right: '20px',
      bottom: '48px',
      zIndex: '2147483647',
      padding: '8px 12px',
      borderRadius: '4px',
      color: '#ffffff',
      font: '13px/1.4 Arial, Helvetica, sans-serif',
      boxShadow: '0 2px 10px rgba(0, 0, 0, 0.35)',
      pointerEvents: 'none',
      opacity: '0',
      transition: 'opacity 160ms ease',
    });
    document.body.appendChild(shortcutToast);
  }

  shortcutToast.textContent = enabled
    ? 'Shortcuts enabled'
    : `Shortcuts disabled — press ${shortcut} to restore`;
  shortcutToast.style.background = enabled
    ? 'rgba(24, 90, 157, 0.94)'
    : 'rgba(140, 32, 32, 0.94)';
  // Restart the fade even when the previous toast is still visible.
  void shortcutToast.offsetHeight;
  shortcutToast.style.opacity = '1';
  clearTimeout(shortcutToastTimer);
  shortcutToastTimer = setTimeout(() => {
    if (shortcutToast) {
      shortcutToast.style.opacity = '0';
    }
  }, 1800);
}

function start() {
  schedule();
  const observer = new ResizeObserver(schedule);
  for (const selector of ['.algebraPanel', '.algebraView']) {
    const element = document.querySelector(selector);
    if (element) {
      observer.observe(element);
    }
  }
  window.addEventListener('resize', schedule);
  document.addEventListener('scroll', schedule, true);
  // The input row moves down when algebra entries are added and the tree is
  // replaced when the perspective changes, so keep a slow fallback poll.
  setInterval(schedule, 1000);
}

ipcRenderer.on('ai-chat:dock-open', () => {
  dockOpen = true;
  applyReserve();
  scrollReservedSpaceIntoView();
});

ipcRenderer.on('ai-chat:dock-close', () => {
  dockOpen = false;
  applyReserve();
  schedule();
});

ipcRenderer.on('ai-chat:measure', schedule);

ipcRenderer.on('shortcuts:state', (_event, payload) => {
  if (document.body) {
    showShortcutToast(payload);
  } else {
    document.addEventListener(
      'DOMContentLoaded',
      () => showShortcutToast(payload),
      { once: true }
    );
  }
});

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', start, { once: true });
} else {
  start();
}
