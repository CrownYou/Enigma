'use strict';

/*
 * Capture README screenshots from the real app.
 * Run from the source folder:
 *   node_modules\electron\dist\electron.exe scripts\capture-readme.js
 */
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'docs');
app.commandLine.appendSwitch('force-device-scale-factor', '1');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runJS(win, code) {
  return win.webContents.executeJavaScript(code, true);
}

async function shot(win, name) {
  const image = await win.webContents.capturePage();
  fs.writeFileSync(path.join(OUT, name), image.toPNG());
  console.log('SHOT', name, image.getSize());
}

app.whenReady().then(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  ipcMain.handle('app:version', () => '1.0.0');
  const win = new BrowserWindow({
    width: 1600,
    height: 1000,
    useContentSize: true,
    frame: false,
    resizable: false,
    show: false,
    backgroundColor: '#0b0907',
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });
  await win.loadFile(path.join(ROOT, 'src', 'index.html'));
  win.show();
  win.focus();
  await sleep(1600);

  await runJS(win, `(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const click = (sel) => { const el = document.querySelector(sel); if (el) el.click(); };
    for (const [a, b] of [[0, 12], [1, 6], [2, 11]]) {
      click('.plug-socket[data-index="' + a + '"]');
      await sleep(80);
      click('.plug-socket[data-index="' + b + '"]');
      await sleep(160);
    }
    const input = document.getElementById('plainInput');
    input.value = 'HALLO WELT 1930?';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const output = document.getElementById('cipherOutput');
    for (let i = 0; i < 220 && output.value.length < 16; i++) await sleep(100);
    await sleep(1800);
  })()`);
  await shot(win, '01-main.png');

  await runJS(win, `document.getElementById('helpBtn').click()`);
  await sleep(500);
  await shot(win, '02-help.png');
  await runJS(win, `document.getElementById('helpCloseBtn').click()`);
  await sleep(350);

  await runJS(win, `document.getElementById('exportBtn').click()`);
  await sleep(350);
  await shot(win, '03-export-menu.png');
  await runJS(win, `document.getElementById('exportTextItem').click()`);
  await sleep(500);
  await shot(win, '04-export-text.png');
  await runJS(win, `document.getElementById('modalClose').click()`);
  await sleep(300);

  await runJS(win, `document.getElementById('importBtn').click()`);
  await sleep(350);
  await runJS(win, `document.getElementById('importTextItem').click()`);
  await sleep(500);
  await runJS(win, `(async () => {
    const text = window.EnigmaCore.encodeConfigText(JSON.parse(window.__enigmaTest.exportJSON()));
    const area = document.querySelector('#modalBody .config-text');
    if (area) area.value = text;
  })()`);
  await sleep(250);
  await shot(win, '05-import-text.png');
  await runJS(win, `document.getElementById('modalClose').click()`);
  await sleep(300);

  await runJS(win, `document.querySelector('.rotor[data-index="0"] .wiring-btn').click()`);
  await sleep(450);
  await shot(win, '06-wiring.png');
  await runJS(win, `document.getElementById('modalClose').click()`);
  await sleep(300);

  console.log('DONE');
  app.quit();
});
