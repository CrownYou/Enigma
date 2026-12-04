'use strict';

/*
 * End-to-end config file test:
 *   npm run test:config
 * Starts Electron with the native save/open dialogs replaced by a temp path,
 * exercises the real export/import IPC + file I/O, and compares the restored
 * rotor/reflector/plugboard configuration.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const electron = require('electron');
const resultPath = path.join(root, 'config-test-result.json');

try { fs.unlinkSync(resultPath); } catch (_) { /* best effort */ }

const env = { ...process.env, ENIGMA_CONFIG_TEST: '1' };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electron, ['.'], {
  cwd: root,
  env,
  stdio: ['ignore', 'pipe', 'pipe']
});

let stderr = '';
child.stdout.on('data', (chunk) => process.stdout.write(chunk));
child.stderr.on('data', (chunk) => {
  stderr += chunk.toString();
  process.stderr.write(chunk);
});

child.on('close', (code) => {
  if (!fs.existsSync(resultPath)) {
    console.error(`Config I/O test did not produce a result (exit ${code}).`);
    console.error(stderr);
    process.exit(1);
  }
  const result = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
  console.log('\nConfig I/O test');
  console.log(`  ok    native bridge: ${result.bridge}`);
  console.log(`  ok    file written: ${result.fileExists} (${result.fileBytes} bytes)`);
  console.log(`  ok    pure Base64 text: ${result.isBase64} (${result.textChars} chars)`);
  console.log(`  ok    format: ${result.savedFormat}, rotors: ${result.savedRotorCount}, cables: ${result.savedPlugboardCount}`);
  console.log(`  ok    config restored exactly: ${result.ok}`);
  process.exit(result.ok && code === 0 ? 0 : 1);
});
