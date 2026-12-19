const { app, BrowserWindow, dialog, ipcMain, session } = require('electron');
const fs = require('fs');
const http = require('http');
const path = require('path');

const root = path.resolve(__dirname, '..');
const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.gz': 'application/gzip',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm'
};
let server;
let mainWindow;

function fileForRequest(requestUrl) {
  const pathname = decodeURIComponent(new URL(requestUrl, 'http://127.0.0.1').pathname);
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = path.resolve(root, relative);
  return file === root || file.startsWith(root + path.sep) ? file : null;
}

function startServer() {
  return new Promise((resolve, reject) => {
    server = http.createServer((request, response) => {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        response.writeHead(405);
        response.end();
        return;
      }
      const file = fileForRequest(request.url);
      if (!file) {
        response.writeHead(403);
        response.end();
        return;
      }
      fs.stat(file, (error, stat) => {
        if (error || !stat.isFile()) {
          response.writeHead(404);
          response.end();
          return;
        }
        response.writeHead(200, {
          'Content-Type': mimeTypes[path.extname(file)] || 'application/octet-stream',
          'Content-Length': stat.size,
          'Cache-Control': 'no-cache'
        });
        if (request.method === 'HEAD') response.end();
        else fs.createReadStream(file).pipe(response);
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

app.whenReady().then(async () => {
  const port = await startServer();
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 900,
    minWidth: 850,
    minHeight: 650,
    backgroundColor: '#0f1512',
    title: 'متن‌کاو آفلاین',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    try {
      const url = new URL(details.url);
      const local = url.hostname === '127.0.0.1' || ['blob:', 'data:', 'file:'].includes(url.protocol);
      callback(local ? {} : { cancel: true });
    } catch (error) {
      callback({ cancel: true });
    }
  });
  await mainWindow.loadURL(`http://127.0.0.1:${port}/index.html`);
}).catch(error => {
  console.error(error);
  app.quit();
});

ipcMain.handle('app:save-text', async (event, { name, content }) => {
  const safeName = path.basename(String(name || 'result.txt')).replace(/[<>:"/\\|?*]/g, '_');
  const result = await dialog.showSaveDialog(mainWindow, {
    defaultPath: safeName,
    filters: [
      { name: 'Text and Word', extensions: ['txt', 'doc'] },
      { name: 'All files', extensions: ['*'] }
    ]
  });
  if (result.canceled) return { canceled: true };
  await fs.promises.writeFile(result.filePath, String(content), 'utf8');
  return { canceled: false, filePath: result.filePath };
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && server) {
    mainWindow = new BrowserWindow({ width: 1280, height: 900 });
    mainWindow.loadURL(`http://127.0.0.1:${server.address().port}/index.html`);
  }
});

app.on('will-quit', () => {
  if (server) server.close();
});
