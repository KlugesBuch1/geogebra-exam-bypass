// GeoGebra Classic 6 desktop shell.
//
// The GeoGebra 6 apps are a GWT-compiled bundle that expects to be served over
// HTTP (it loads module files, locale properties and assets with relative paths).
// file:// breaks that, so this shell runs a loopback static server over the
// compiled `war/` directory and points a BrowserWindow at classic.html.

const { app, BrowserWindow, Menu, ipcMain, screen, shell } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');
const aiChat = require('./ai-chat');

const WEB_ROOT = path.join(__dirname, 'war');
const ENTRY = 'classic.html';
const WINDOW_TITLE = 'GeoGebra Classic';
const CHAT_TITLE = 'DeepSeek V4.1 Flash';
const CHAT_PAGE = path.join(__dirname, 'chat.html');
const CHAT_PRELOAD = path.join(__dirname, 'chat-preload.js');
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

let chatWin = null;
const activeChatRequests = new Map();

function isChatSender(event) {
  return Boolean(chatWin && !chatWin.isDestroyed() && event.sender === chatWin.webContents);
}

function sendChatEvent(sender, payload) {
  if (!sender.isDestroyed()) {
    sender.send('ai-chat:event', payload);
  }
}

function isCtrl3(input) {
  return input.type === 'keyDown'
    && (input.control || input.meta)
    && !input.alt
    && !input.shift
    && !input.isAutoRepeat
    && (input.key === '3' || input.code === 'Digit3' || input.code === 'Numpad3');
}

function openChatWindow(parentWindow) {
  if (chatWin && !chatWin.isDestroyed()) {
    if (chatWin.isMinimized()) {
      chatWin.restore();
    }
    chatWin.show();
    chatWin.focus();
    return;
  }

  const parent = parentWindow && !parentWindow.isDestroyed() ? parentWindow : null;
  const display = parent
    ? screen.getDisplayMatching(parent.getBounds())
    : screen.getPrimaryDisplay();
  const area = display.workArea;
  const width = Math.min(500, Math.max(360, area.width - 24));
  const height = Math.min(760, Math.max(480, area.height - 24));
  const parentBounds = parent ? parent.getBounds() : null;
  const x = parentBounds
    ? Math.min(area.x + area.width - width - 16, parentBounds.x + parentBounds.width - width - 16)
    : Math.round(area.x + (area.width - width) / 2);
  const y = parentBounds
    ? Math.min(area.y + area.height - height - 16, Math.max(area.y + 16, parentBounds.y + 48))
    : Math.round(area.y + (area.height - height) / 2);

  chatWin = new BrowserWindow({
    x: Math.round(x),
    y: Math.round(y),
    width,
    height,
    minWidth: 360,
    minHeight: 480,
    parent: parent || undefined,
    title: CHAT_TITLE,
    backgroundColor: '#f5f2e9',
    show: false,
    autoHideMenuBar: true,
    fullscreenable: false,
    webPreferences: {
      preload: CHAT_PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  chatWin.setMenuBarVisibility(false);
  chatWin.on('page-title-updated', (event) => event.preventDefault());
  chatWin.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });
  chatWin.webContents.on('will-navigate', (event) => event.preventDefault());
  chatWin.webContents.on('before-input-event', (event, input) => {
    if (isCtrl3(input)) {
      event.preventDefault();
      openChatWindow(parent);
    }
  });
  chatWin.once('ready-to-show', () => {
    if (chatWin && !chatWin.isDestroyed()) {
      chatWin.show();
    }
  });
  chatWin.on('closed', () => {
    for (const controller of activeChatRequests.values()) {
      controller.abort();
    }
    activeChatRequests.clear();
    chatWin = null;
  });
  chatWin.loadFile(CHAT_PAGE);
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

  const controller = new AbortController();
  activeChatRequests.set(id, controller);
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, CHAT_TIMEOUT_MS);

  sendChatEvent(sender, { id, type: 'start' });
  aiChat.streamChatCompletion({
    messages: payload.messages,
    effort: payload.effort,
    apiKey: aiChat.readApiKey(),
    apiBase: aiChat.readApiBase(),
    signal: controller.signal,
    onEvent: (chatEvent) => sendChatEvent(sender, { id, ...chatEvent }),
  }).then(() => {
    sendChatEvent(sender, { id, type: 'done' });
  }).catch((error) => {
    if (error && error.name === 'AbortError') {
      if (timedOut) {
        sendChatEvent(sender, {
          id,
          type: 'error',
          message: 'The response timed out after 10 minutes.',
        });
      } else {
        sendChatEvent(sender, { id, type: 'aborted' });
      }
    } else {
      sendChatEvent(sender, {
        id,
        type: 'error',
        message: error && error.message ? error.message : 'The request failed.',
      });
    }
  }).finally(() => {
    clearTimeout(timeout);
    activeChatRequests.delete(id);
  });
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
  ipcMain.on('ai-chat:start', handleChatStart);
  ipcMain.on('ai-chat:abort', handleChatAbort);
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
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    // The page sets its own document.title; keep the window labelled as the
    // desktop app rather than "Classic - GeoGebra".
    win.on('page-title-updated', (e) => e.preventDefault());

    // Ctrl+3 opens the AI sidekick; it stays available inside and outside exam mode.
    win.webContents.on('before-input-event', (event, input) => {
      if (isCtrl3(input)) {
        event.preventDefault();
        openChatWindow(win);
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
    win.on('closed', () => {
      win = null;
    });

    await win.loadURL(`http://127.0.0.1:${port}/${ENTRY}`);
  });

  app.on('window-all-closed', () => {
    if (server) server.close();
    app.quit();
  });
}
