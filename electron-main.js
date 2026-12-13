const { app, BrowserWindow, dialog, ipcMain, shell, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const { startServer, setDownloadsDir, getDownloadsDir } = require('./server');

let mainWindow = null;
let serverInstance = null;

function getConfigPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function loadSavedFolder() {
  try {
    const cfgPath = getConfigPath();
    if (fs.existsSync(cfgPath)) {
      const data = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (data.downloadFolder && fs.existsSync(data.downloadFolder)) {
        return data.downloadFolder;
      }
    }
  } catch {}
  return app.getPath('music') || app.getPath('downloads');
}

function saveFolder(folderPath) {
  try {
    const cfgPath = getConfigPath();
    fs.writeFileSync(cfgPath, JSON.stringify({ downloadFolder: folderPath }, null, 2), 'utf8');
  } catch (err) {
    console.error('Erro ao salvar config:', err);
  }
}

async function createWindow() {
  const initialFolder = loadSavedFolder();
  setDownloadsDir(initialFolder);

  const { server, port } = await startServer(0);
  serverInstance = server;

  mainWindow = new BrowserWindow({
    width: 920,
    height: 760,
    minWidth: 640,
    minHeight: 540,
    title: 'MP3 Catcher — Downloader YouTube MP3',
    backgroundColor: '#0f1117',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadURL(`http://127.0.0.1:${port}`);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.handle('get-folder', () => {
  return getDownloadsDir();
});

ipcMain.handle('select-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Escolher pasta para salvar os MP3s',
    defaultPath: getDownloadsDir(),
    properties: ['openDirectory', 'createDirectory'],
  });

  if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
    return null;
  }

  const chosen = result.filePaths[0];
  setDownloadsDir(chosen);
  saveFolder(chosen);
  return chosen;
});

ipcMain.handle('open-folder', async () => {
  const folder = getDownloadsDir();
  if (folder && fs.existsSync(folder)) {
    await shell.openPath(folder);
  }
  return folder;
});

ipcMain.handle('read-clipboard', () => {
  return clipboard.readText() || '';
});

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (serverInstance) {
    serverInstance.close();
  }
  app.quit();
});
