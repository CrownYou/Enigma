'use strict';

const { app, BrowserWindow, Menu, dialog, ipcMain, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const APP_NAME = 'Enigma M56';
const isSmoke = process.env.ENIGMA_SMOKE === '1';
const isConfigTest = process.env.ENIGMA_CONFIG_TEST === '1';
const configTestPath = isConfigTest
  ? path.join(os.tmpdir(), `enigma-config-test-${process.pid}.txt`)
  : null;

app.setName(APP_NAME);

let mainWindow = null;

function createWindow() {
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.max(1120, Math.min(1520, workArea.width - 24));
  const height = Math.max(700, Math.min(1020, workArea.height - 24));

  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth: 1120,
    minHeight: 700,
    show: false,
    backgroundColor: '#0b0907',
    title: APP_NAME,
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
  });

  mainWindow.webContents.on('did-fail-load', (_event, code, description) => {
    console.error('Failed to load Enigma UI:', code, description);
  });

  if (isSmoke) {
    runSmokeTest(mainWindow);
  }
  if (isConfigTest) {
    runConfigIoTest(mainWindow, configTestPath);
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

async function runSmokeTest(win) {
  win.webContents.on('console-message', (event) => {
    const level = event && event.level !== undefined ? event.level : 'info';
    const message = event && event.message !== undefined ? event.message : '';
    console.log(`[renderer:${level}] ${message}`);
  });

  win.webContents.once('did-finish-load', async () => {
    try {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      const result = await win.webContents.executeJavaScript('window.__enigmaSmoke()');
      await new Promise((resolve) => setTimeout(resolve, 3600));
      const image = await win.webContents.capturePage();
      const outPath = process.env.ENIGMA_SMOKE_PATH
        || path.join(process.cwd(), 'smoke.png');
      fs.writeFileSync(outPath, image.toPNG());
      fs.writeFileSync(path.join(process.cwd(), 'smoke-result.json'), JSON.stringify(result, null, 2));
      console.log('SMOKE_RESULT ' + JSON.stringify(result));
      console.log('SMOKE_SCREENSHOT ' + outPath);
      setTimeout(() => app.quit(), 250);
    } catch (error) {
      console.error('SMOKE_FAILED', error && error.stack ? error.stack : error);
      app.exit(2);
    }
  });
}

async function runConfigIoTest(win, testPath) {
  win.webContents.once('did-finish-load', async () => {
    try {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const result = await win.webContents.executeJavaScript('window.__enigmaConfigTest()');
      const content = await fs.promises.readFile(testPath, 'utf8');
      const trimmed = content.trim();
      const isBase64 = /^[A-Za-z0-9+/=\s]+$/.test(trimmed) && !trimmed.startsWith('{');
      const saved = JSON.parse(Buffer.from(trimmed.replace(/\s+/g, ''), 'base64').toString('utf8'));
      const output = {
        ...result,
        fileExists: true,
        isBase64,
        textChars: content.length,
        savedFormat: saved.format,
        savedRotorCount: Array.isArray(saved.rotors) ? saved.rotors.length : 0,
        savedPlugboardCount: Array.isArray(saved.plugboard) ? saved.plugboard.length : 0,
        fileBytes: (await fs.promises.stat(testPath)).size
      };
      const ok = output.ok
        && output.fileExists
        && output.isBase64
        && output.savedFormat === 'enigma-m56'
        && output.savedRotorCount === 3
        && output.savedPlugboardCount === output.expected.plugboard.length;
      output.ok = ok;
      fs.writeFileSync(path.join(process.cwd(), 'config-test-result.json'), JSON.stringify(output, null, 2));
      console.log('CONFIG_TEST ' + JSON.stringify(output));
      try { fs.unlinkSync(testPath); } catch (_) { /* best effort */ }
      app.exit(ok ? 0 : 2);
    } catch (error) {
      console.error('CONFIG_TEST_FAILED', error && error.stack ? error.stack : error);
      app.exit(2);
    }
  });
}

function registerIpc() {
  ipcMain.handle('config:save', async (_event, payload) => {
    const content = payload && typeof payload.content === 'string' ? payload.content : '';
    const defaultName = payload && payload.defaultName
      ? String(payload.defaultName)
      : `EnigmaM56-config-${Date.now()}-base64.txt`;

    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出 Base64 配置文本',
      defaultPath: path.join(app.getPath('documents'), defaultName),
      filters: [
        { name: 'Base64 配置文本 (TXT)', extensions: ['txt'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    });
    if (result.canceled || !result.filePath) return { saved: false };
    await fs.promises.writeFile(result.filePath, content, 'utf8');
    return { saved: true, path: result.filePath };
  });

  ipcMain.handle('config:load', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '导入恩尼格玛配置（Base64 文本或 JSON）',
      properties: ['openFile'],
      filters: [
        { name: 'Base64 配置文本 (TXT)', extensions: ['txt', 'b64'] },
        { name: '旧版 Enigma 配置 (JSON)', extensions: ['json'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    });
    if (result.canceled || !result.filePaths.length) return { loaded: false };
    const filePath = result.filePaths[0];
    const stat = await fs.promises.stat(filePath);
    if (stat.size > 4 * 1024 * 1024) {
      throw new Error('配置文件过大（上限 4 MB）。');
    }
    const content = await fs.promises.readFile(filePath, 'utf8');
    return { loaded: true, path: filePath, content };
  });

  ipcMain.handle('app:version', () => app.getVersion());
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  if (isConfigTest) {
    // The config I/O test uses the real IPC handlers and real file I/O, but
    // replaces the two OS dialogs with a fixed temporary path.
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: configTestPath });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [configTestPath] });
  }
  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
