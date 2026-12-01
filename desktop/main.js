// GeoGebra Classic 6 desktop shell.
//
// The GeoGebra 6 apps are a GWT-compiled bundle that expects to be served over
// HTTP (it loads module files, locale properties and assets with relative paths).
// file:// breaks that, so this shell runs a loopback static server over the
// compiled `war/` directory and points a BrowserWindow at classic.html.

const { app, BrowserWindow, Menu, WebContentsView, ipcMain, screen, shell } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');
const aiChat = require('./ai-chat');
const dock = require('./dock');
const drawing = require('./drawing');
const network = require('./network');
const shortcuts = require('./shortcuts');

const WEB_ROOT = path.join(__dirname, 'war');
const ENTRY = 'classic.html';
const WINDOW_TITLE = 'GeoGebra Classic';
const CHAT_PAGE = path.join(__dirname, 'chat.html');
const CHAT_PRELOAD = path.join(__dirname, 'chat-preload.js');
const GGB_PRELOAD = path.join(__dirname, 'ggb-preload.js');
const CHAT_TIMEOUT_MS = 10 * 60 * 1000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.pdf': 'application/pdf',
  '.ggb': 'application/octet-stream',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function startServer(root) {
  const server = http.createServer((req, res) => {
    let rel;
    try {
      rel = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    } catch {
      res.writeHead(400).end('bad request');
      return;
    }
    if (rel === '/' || rel === '') rel = '/' + ENTRY;

    // Resolve inside root and reject anything that escapes it.
    const file = path.resolve(root, '.' + rel);
    const rootWithSep = path.resolve(root) + path.sep;
    if (!file.startsWith(rootWithSep)) {
      res.writeHead(403).end('forbidden');
      return;
    }

    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found: ' + rel);
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Content-Length': stat.size,
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(file).pipe(res);
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

let chatView = null;
let chatOpen = false;
let chatFocusPending = false;
let chatDock = null;
let ggbWin = null;
// Set once the assistant has brought the network up, so closing the app does
// not put an untouched machine into airplane mode.
let chatNetworkUsed = false;
// Alt+Shift+0 flips this. While false, the app's own Ctrl+1/2/3 shortcuts are
// swallowed before GeoGebra sees them; the toggle itself stays active.
let shortcutsEnabled = true;
const activeChatRequests = new Map();

function isChatSender(event) {
  return Boolean(
    chatView
    && !chatView.webContents.isDestroyed()
    && event.sender === chatView.webContents
  );
}

function sendChatEvent(sender, payload) {
  if (!sender.isDestroyed()) {
    sender.send('ai-chat:event', payload);
  }
}

function notifyShortcutState() {
  const payload = {
    enabled: shortcutsEnabled,
    shortcut: shortcuts.TOGGLE_SHORTCUT,
  };
  for (const contents of [ggbWin && ggbWin.webContents, chatView && chatView.webContents]) {
    if (contents && !contents.isDestroyed()) {
      contents.send('shortcuts:state', payload);
    }
  }
}

function setShortcutsEnabled(enabled) {
  shortcutsEnabled = Boolean(enabled);
  notifyShortcutState();
}

// Shared by the GeoGebra page and the assistant view so the master switch works
// wherever keyboard focus happens to be.
function handleShortcutInput(event, input) {
  const action = shortcuts.classifyInput(input, shortcutsEnabled);
  if (action === 'toggle') {
    event.preventDefault();
    setShortcutsEnabled(!shortcutsEnabled);
  } else if (action === 'blocked') {
    event.preventDefault();
  } else if (action === 'assistant') {
    event.preventDefault();
    toggleChatView();
  }
}

async function readCanvasSnapshot() {
  if (!ggbWin || ggbWin.isDestroyed()) {
    return [];
  }
  try {
    const snapshot = await ggbWin.webContents.executeJavaScript(`(() => {
      const api = window.ggbApplet;
      if (!api || typeof api.getAllObjectNames !== 'function') {
        return [];
      }
      const names = api.getAllObjectNames();
      if (!Array.isArray(names)) {
        return [];
      }
      return names.slice(0, 80).map((name) => ({
        name: String(name),
        type: typeof api.getObjectType === 'function' ? String(api.getObjectType(name) || '') : ''
      }));
    })()`, true);
    return Array.isArray(snapshot) ? drawing.normalizeCanvas(snapshot) : [];
  } catch {
    return [];
  }
}

async function runDrawingCommands(commands) {
  if (!ggbWin || ggbWin.isDestroyed()) {
    return { ok: false, error: 'The GeoGebra window is not available.', results: [] };
  }

  // The commands are embedded as a JSON string literal, so quotes and newlines
  // in model output cannot break out of the script.
  const script = `(() => {
    const commands = ${JSON.stringify(commands)};
    const api = window.ggbApplet;
    if (!api || typeof api.evalCommand !== 'function') {
      return {
        ok: false,
        error: 'GeoGebra is still loading. Wait a moment and try again.',
        results: []
      };
    }
    if (typeof api.setUndoPoint === 'function') {
      try {
        api.setUndoPoint();
      } catch (error) {
        // Undo support is optional; drawing should still work without it.
      }
    }
    const results = [];
    for (const command of commands) {
      const before = typeof api.getAllObjectNames === 'function'
        ? api.getAllObjectNames()
        : [];
      const beforeSet = new Set(Array.isArray(before) ? before : []);
      let ok = false;
      let error = '';
      try {
        ok = Boolean(api.evalCommand(command));
      } catch (problem) {
        error = problem && problem.message
          ? String(problem.message)
          : 'GeoGebra rejected this command.';
      }
      const after = typeof api.getAllObjectNames === 'function'
        ? api.getAllObjectNames()
        : [];
      const labels = (Array.isArray(after) ? after : [])
        .filter((name) => !beforeSet.has(name));
      if (!ok && !error) {
        error = 'GeoGebra rejected this command.';
      }
      results.push({ command, ok, labels, error });
    }
    return {
      ok: results.length > 0 && results.every((result) => result.ok),
      results
    };
  })()`;

  try {
    const result = await ggbWin.webContents.executeJavaScript(script, true);
    if (!result || typeof result !== 'object') {
      return { ok: false, error: 'GeoGebra did not return a result.', results: [] };
    }
    return result;
  } catch {
    return { ok: false, error: 'Could not draw in the GeoGebra window.', results: [] };
  }
}

function contentSize() {
  if (!ggbWin || ggbWin.isDestroyed()) {
    return null;
  }
  const [width, height] = ggbWin.getContentSize();
  return { width, height };
}

function positionChatView() {
  if (!chatView || chatView.webContents.isDestroyed()) {
    return false;
  }
  const bounds = dock.dockBounds(chatDock, contentSize());
  if (!chatOpen || !bounds || bounds.height < dock.MIN_DOCK_HEIGHT) {
    chatView.setVisible(false);
    return false;
  }
  chatView.setBounds(bounds);
  chatView.setVisible(true);
  return true;
}

function presentChatView() {
  const visible = positionChatView();
  if (visible && chatFocusPending && chatView) {
    chatFocusPending = false;
    chatView.webContents.focus();
    chatView.webContents.send('ai-chat:focus');
  }
}

function createChatView() {
  if (chatView && !chatView.webContents.isDestroyed()) {
    return chatView;
  }
  if (!ggbWin || ggbWin.isDestroyed()) {
    return null;
  }

  chatView = new WebContentsView({
    webPreferences: {
      preload: CHAT_PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  chatView.setVisible(false);
  ggbWin.contentView.addChildView(chatView);

  chatView.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });
  chatView.webContents.on('will-navigate', (event) => event.preventDefault());
  chatView.webContents.on('before-input-event', handleShortcutInput);
  chatView.webContents.on('did-finish-load', presentChatView);
  chatView.webContents.loadFile(CHAT_PAGE);
  return chatView;
}

function openChatView() {
  if (!ggbWin || ggbWin.isDestroyed()) {
    return;
  }
  if (!chatView || chatView.webContents.isDestroyed()) {
    createChatView();
  }
  if (!chatView) {
    return;
  }
  chatOpen = true;
  chatFocusPending = true;
  chatNetworkUsed = true;
  network.enable();
  ggbWin.webContents.send('ai-chat:dock-open');
  ggbWin.webContents.send('ai-chat:measure');
  presentChatView();
}

function closeChatView() {
  chatOpen = false;
  chatFocusPending = false;
  chatDock = null;
  if (chatNetworkUsed) {
    network.disable();
  }
  if (chatView && !chatView.webContents.isDestroyed()) {
    chatView.setVisible(false);
  }
  if (ggbWin && !ggbWin.isDestroyed()) {
    ggbWin.webContents.send('ai-chat:dock-close');
    ggbWin.webContents.focus();
  }
}

function toggleChatView() {
  if (chatOpen) {
    closeChatView();
  } else {
    openChatView();
  }
}

function handleChatClose(event) {
  if (isChatSender(event)) {
    closeChatView();
  }
}

function handleDockRect(event, anchor) {
  if (!ggbWin || ggbWin.isDestroyed() || event.sender !== ggbWin.webContents) {
    return;
  }
  chatDock = anchor && typeof anchor === 'object' ? anchor : null;
  presentChatView();
}

function handleChatStart(event, payload) {
  if (!isChatSender(event)) {
    return;
  }
  const sender = event.sender;
  const id = payload && typeof payload.id === 'string' ? payload.id : '';
  if (!/^[A-Za-z0-9-]{8,64}$/.test(id) || activeChatRequests.has(id)) {
    return;
  }
  if (!aiChat.EFFORT_LEVELS.includes(payload.effort)) {
    sendChatEvent(sender, { id, type: 'error', message: 'Unknown reasoning level.' });
    return;
  }

  const drawingEnabled = payload.drawing === true;
  const controller = new AbortController();
  activeChatRequests.set(id, controller);
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, CHAT_TIMEOUT_MS);
  const send = (chatEvent) => sendChatEvent(sender, { id, ...chatEvent });

  (async () => {
    try {
      // The snapshot lets the model build on existing points without guessing
      // labels. It is only collected when the drawing feature is enabled.
      const canvas = drawingEnabled ? await readCanvasSnapshot() : [];
      if (!isChatSender(event)) {
        return;
      }
      send({ type: 'start' });
      await aiChat.streamChatCompletion({
        messages: payload.messages,
        effort: payload.effort,
        drawing: drawingEnabled,
        canvas,
        apiKey: aiChat.readApiKey(),
        apiBase: aiChat.readApiBase(),
        signal: controller.signal,
        onEvent: send,
      });
      send({ type: 'done' });
    } catch (error) {
      if (error && error.name === 'AbortError') {
        if (timedOut) {
          send({ type: 'error', message: 'The response timed out after 10 minutes.' });
        } else {
          send({ type: 'aborted' });
        }
      } else {
        send({
          type: 'error',
          message: error && error.message ? error.message : 'The request failed.',
        });
      }
    } finally {
      clearTimeout(timeout);
      activeChatRequests.delete(id);
    }
  })();
}

function handleChatAbort(event, id) {
  if (!isChatSender(event) || typeof id !== 'string') {
    return;
  }
  const controller = activeChatRequests.get(id);
  if (controller) {
    controller.abort();
  }
}

function registerChatIpc() {
  ipcMain.handle('ai-chat:status', (event) => {
    if (!isChatSender(event)) {
      return { configured: false, model: aiChat.MODEL };
    }
    return {
      configured: Boolean(aiChat.readApiKey()),
      model: aiChat.MODEL,
      efforts: aiChat.EFFORT_LEVELS,
    };
  });
  ipcMain.handle('ai-chat:draw', async (event, payload) => {
    if (!isChatSender(event)) {
      return { ok: false, error: 'This request did not come from the AI window.', results: [] };
    }
    let commands;
    try {
      commands = drawing.validateDrawRequest(payload);
    } catch (error) {
      return {
        ok: false,
        error: error && error.message ? error.message : 'The drawing is invalid.',
        results: [],
      };
    }
    return runDrawingCommands(commands);
  });
  ipcMain.on('ai-chat:start', handleChatStart);
  ipcMain.on('ai-chat:abort', handleChatAbort);
  ipcMain.on('ai-chat:close', handleChatClose);
  ipcMain.on('ai-chat:dock-rect', handleDockRect);
  ipcMain.on('ai-chat:open-external', (event, url) => {
    if (isChatSender(event) && typeof url === 'string' && /^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
  });
}

// Single instance: a second launch focuses the existing window instead of
// starting another server + browser process.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let server = null;
  let win = null;

  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(async () => {
    registerChatIpc();

    if (!fs.existsSync(path.join(WEB_ROOT, ENTRY))) {
      const { dialog } = require('electron');
      dialog.showErrorBox(
        'GeoGebra Classic',
        `Compiled web bundle not found:\n${path.join(WEB_ROOT, ENTRY)}\n\nRun tools\\build-web.ps1 first.`
      );
      app.quit();
      return;
    }

    server = await startServer(WEB_ROOT);
    const { port } = server.address();

    const iconPath = path.join(__dirname, '..', 'assets', 'geogebra.ico');

    // 1280x800 does not fit a 1366x768 laptop, so clamp the window to the usable
    // area of the primary display (both are in DIP, i.e. screen pixels after
    // Windows display scaling).
    const display = screen.getPrimaryDisplay();
    const width = Math.max(640, Math.min(1280, display.workAreaSize.width - 24));
    const height = Math.max(480, Math.min(800, display.workAreaSize.height - 24));

    win = new BrowserWindow({
      width,
      height,
      center: true,
      minWidth: Math.min(640, width),
      minHeight: Math.min(480, height),
      title: WINDOW_TITLE,
      backgroundColor: '#ffffff',
      show: false,
      ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
      webPreferences: {
        preload: GGB_PRELOAD,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    // The page sets its own document.title; keep the window labelled as the
    // desktop app rather than "Classic - GeoGebra".
    win.on('page-title-updated', (e) => e.preventDefault());

    // Ctrl+3 shows or hides the assistant docked below the Algebra input, and
    // Alt+Shift+0 turns all app shortcuts off or on. Both stay available inside
    // and outside exam mode.
    win.webContents.on('before-input-event', handleShortcutInput);
    win.on('resize', presentChatView);
    win.webContents.on('did-finish-load', () => {
      if (chatOpen) {
        win.webContents.send('ai-chat:dock-open');
        win.webContents.send('ai-chat:measure');
      }
    });

    // The app carries its own in-page menu bar; the Electron one is noise.
    Menu.setApplicationMenu(null);

    // GeoGebra registers a beforeunload handler to ask about unsaved changes.
    // Electron has no prompt for it, so the default behaviour is to cancel the
    // unload and silently leave the window open. Ignore the handler instead.
    win.webContents.on('will-prevent-unload', (event) => event.preventDefault());

    // External links open in the system browser, not inside the shell.
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });

    win.once('ready-to-show', () => win.show());
    ggbWin = win;
    win.on('closed', () => {
      for (const controller of activeChatRequests.values()) {
        controller.abort();
      }
      activeChatRequests.clear();
      if (chatNetworkUsed) {
        network.disableNow();
      }
      chatNetworkUsed = false;
      chatView = null;
      chatOpen = false;
      chatDock = null;
      win = null;
      ggbWin = null;
    });

    await win.loadURL(`http://127.0.0.1:${port}/${ENTRY}`);
  });

  app.on('window-all-closed', () => {
    if (server) server.close();
    app.quit();
  });
}
