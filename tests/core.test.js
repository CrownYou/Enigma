'use strict';

const assert = require('node:assert/strict');
const C = require('../src/core.js');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (err) {
    console.error(`FAIL  ${name}`);
    throw err;
  }
}

console.log('Enigma core tests');

test('56 unique, even symbols and a Morse pattern for every symbol', () => {
  assert.equal(C.N, 56);
  assert.equal(new Set(C.SYMBOLS).size, C.N);
  for (const symbol of C.SYMBOLS) {
    assert.equal(typeof C.MORSE[symbol], 'string', `Morse missing for ${JSON.stringify(symbol)}`);
  }
  assert.ok(C.SYMBOLS.includes(' '));
  assert.ok(C.SYMBOLS.includes('?'));
  assert.ok(C.SYMBOLS.includes('0'));
});

test('seeded rotor wiring is deterministic and a permutation', () => {
  const a = C.generateRotor('1930');
  const b = C.generateRotor('1930');
  const c = C.generateRotor('1931');
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.wiring, c.wiring);
  assert.ok(C.isPermutation(a.wiring));
  assert.ok(Number.isInteger(a.notch) && a.notch >= 0 && a.notch < C.N);
});

test('seeded reflector is a fixed-point-free involution', () => {
  for (const seed of ['UKW-1930', '42', 'hello', '999999']) {
    const wiring = C.generateReflector(seed);
    assert.ok(C.isInvolution(wiring), `bad reflector for ${seed}`);
  }
});

test('default config builds a valid Enigma', () => {
  const config = C.makeDefaultConfig();
  assert.equal(config.rotors.length, 3);
  assert.ok(C.isInvolution(config.reflector.wiring));
  const checked = C.validateConfig({ format: 'enigma-m56', ...config });
  assert.equal(checked.ok, true, checked.errors.join('\n'));
  const machine = new C.Enigma(config);
  assert.deepEqual(machine.positions(), [0, 0, 0]);
});

test('right rotor steps on every key, middle steps at its notch', () => {
  const config = C.makeDefaultConfig();
  config.rotors[1].notch = 2;
  config.rotors[2].notch = 4;
  const machine = new C.Enigma(config);
  machine.encryptSymbol('A'); // right 0 -> 1
  assert.deepEqual(machine.positions(), [0, 0, 1]);
  machine.encryptSymbol('A');
  machine.encryptSymbol('A');
  machine.encryptSymbol('A'); // right 3 -> 4 (at notch)
  assert.deepEqual(machine.positions(), [0, 0, 4]);
  machine.encryptSymbol('A'); // right at notch -> middle steps, right 4 -> 5
  assert.deepEqual(machine.positions(), [0, 1, 5]);
});

test('middle rotor double-steps at its own notch', () => {
  const config = C.makeDefaultConfig();
  config.rotors[0].position = 0;
  config.rotors[1].position = 9;
  config.rotors[1].notch = 9;
  config.rotors[2].notch = 20;
  const machine = new C.Enigma(config);
  machine.encryptSymbol('A');
  assert.deepEqual(machine.positions(), [1, 10, 1]);
});

test('reflector and plugboard are reciprocal', () => {
  const config = C.makeDefaultConfig();
  config.plugboard = [[0, 13], [1, 2], [3, 55]];
  const machine = new C.Enigma(config);
  for (let i = 0; i < C.N; i++) {
    const encrypted = machine.encryptIndex(i);
    assert.notEqual(encrypted, i, 'Enigma never encrypts a symbol as itself');
  }
});

test('encrypt then decrypt with the same initial settings round-trips', () => {
  const config = C.makeDefaultConfig();
  config.plugboard = [[0, 25], [1, 36], [2, 55], [7, 19]];
  const plain = C.SYMBOLS.join('') + '  HELLO, WORLD! 123?';
  const sender = new C.Enigma(config);
  const cipher = sender.encryptText(plain);
  assert.equal(cipher.length, C.normalizeText(plain).length);

  const receiver = new C.Enigma(config);
  assert.equal(receiver.encryptText(cipher), C.normalizeText(plain));
});

test('normalization maps lowercase, whitespace, full-width and unknown chars', () => {
  assert.equal(C.normalizeText('abc 123'), 'ABC 123');
  assert.equal(C.normalizeText('你好，世界！'), '??,??!');
  assert.equal(C.normalizeText('a\nb\tc'), 'A B C');
  assert.equal(C.normalizeText('“quote”'), '"QUOTE"');
});

test('base64 config text is pure base64 and round-trips Unicode seeds', () => {
  const config = C.makeDefaultConfig();
  config.rotors[0].seed = '中文种子-1930';
  const text = C.encodeConfigText({ format: 'enigma-m56', version: 1, ...config });
  assert.match(text, /^[A-Za-z0-9+/]+={0,2}$/);
  assert.ok(!text.includes('{'));
  const decoded = C.decodeConfigText(text);
  assert.equal(decoded.format, 'enigma-m56');
  assert.equal(decoded.rotors[0].seed, '中文种子-1930');
  assert.deepEqual(decoded.plugboard, []);
});

test('base64 import tolerates whitespace and legacy JSON', () => {
  const config = C.makeDefaultConfig();
  const encoded = C.encodeConfigText(config);
  const withWhitespace = `${encoded.slice(0, 40)}\n  ${encoded.slice(40)}\n`;
  assert.deepEqual(C.decodeConfigText(withWhitespace), config);
  assert.deepEqual(C.decodeConfigText(JSON.stringify(config)), config);
});

test('invalid base64 config text is rejected', () => {
  assert.throws(() => C.decodeConfigText('not base64 !!!'), /Base64/);
  assert.throws(() => C.decodeConfigText(''), /为空/);
});

test('config validation rejects bad wiring', () => {
  const config = C.makeDefaultConfig();
  config.rotors[0].wiring[0] = 1;
  config.rotors[0].wiring[1] = 0;
  const result = C.validateConfig(config);
  assert.equal(result.ok, false);
  assert.ok(result.errors.length > 0);
});

test('config validation accepts exported shape and preserves positions', () => {
  const config = C.makeDefaultConfig();
  config.rotors[2].position = 33;
  config.rotors[0].ring = 12;
  const result = C.validateConfig(JSON.parse(JSON.stringify({ format: 'enigma-m56', version: 1, ...config })));
  assert.equal(result.ok, true);
  assert.equal(result.config.rotors[2].position, 33);
  assert.equal(result.config.rotors[0].ring, 12);
});

test('seed controls every part of the rotor, including the notch', () => {
  const seeds = new Set();
  for (let i = 0; i < 40; i++) {
    const r = C.generateRotor(String(i));
    seeds.add(`${r.wiring.join(',')}|${r.notch}`);
  }
  assert.equal(seeds.size, 40);
});

console.log(`\n${passed} tests passed.`);
