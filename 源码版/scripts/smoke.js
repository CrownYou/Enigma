'use strict';

/*
 * Headless-ish smoke test:
 *   npm run smoke
 * Launches the real Electron app, runs the renderer self-test, types a demo
 * message, captures smoke.png and prints the result. Requires a graphical
 * Windows/macOS/Linux session (the window is shown briefly).
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const electron = require('electron');
const resultPath = path.join(root, 'smoke-result.json');
const screenshotPath = path.join(root, 'smoke.png');

for (const file of [resultPath, screenshotPath]) {
  try { fs.unlinkSync(file); } catch (_) { /* nothing to clean */ }
}

const env = { ...process.env, ENIGMA_SMOKE: '1', ENIGMA_SMOKE_PATH: screenshotPath };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electron, ['.'], {
  cwd: root,
  env,
  stdio: ['ignore', 'pipe', 'pipe']
});

let stdout = '';
let stderr = '';
child.stdout.on('data', (chunk) => {
  stdout += chunk.toString();
  process.stdout.write(chunk);
});
child.stderr.on('data', (chunk) => {
  stderr += chunk.toString();
  process.stderr.write(chunk);
});

child.on('close', (code) => {
  if (!fs.existsSync(resultPath)) {
    console.error(`\nSmoke test did not produce a result (exit ${code}).`);
    console.error(stderr);
    process.exit(1);
  }
  const result = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
  const selfTest = result.selfTest || { passed: 0, total: 0, checks: [] };
  console.log(`\nRenderer self-test: ${selfTest.passed}/${selfTest.total} passed`);
  for (const check of selfTest.checks) {
    console.log(`  ${check.ok ? 'ok  ' : 'FAIL'} ${check.name}${check.detail ? ` (${check.detail})` : ''}`);
  }
  console.log(`Ciphertext: ${result.ciphertext}`);
  console.log(`Screenshot: ${screenshotPath}`);
  if (result.errors && result.errors.length) {
    console.error('Renderer errors:', result.errors);
  }
  const failed = selfTest.passed !== selfTest.total || (result.errors && result.errors.length) || code !== 0;
  process.exit(failed ? 1 : 0);
});
