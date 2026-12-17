/* SRK Options Radar — Windows 11 desktop app (Electron) */
const { app, BrowserWindow, shell, Menu } = require('electron');
const path = require('path');
const { start } = require('../server');

app.setAppUserModelId('com.shazverse.srkoptionsradar'); // Windows notifications

let win;
async function createWindow() {
  const srv = await start(8642, '127.0.0.1');
  const { port } = srv.address();
  win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 420, minHeight: 600,
    title: 'SRK Options Radar', backgroundColor: '#0b1220',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  Menu.setApplicationMenu(null);
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.loadURL(`http://127.0.0.1:${port}/`);
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
