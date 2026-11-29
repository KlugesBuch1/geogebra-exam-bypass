// GeoGebra Classic 6 desktop shell.
//
// The GeoGebra 6 apps are a GWT-compiled bundle that expects to be served over
// HTTP (it loads module files, locale properties and assets with relative paths).
// file:// breaks that, so this shell runs a loopback static server over the
// compiled `war/` directory and points a BrowserWindow at classic.html.

const { app, BrowserWindow, Menu, screen, shell } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');

const WEB_ROOT = path.join(__dirname, 'war');
const ENTRY = 'classic.html';
const WINDOW_TITLE = 'GeoGebra Classic';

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
