/*
 * Enigma M56 core
 * A 56-symbol, three-rotor Enigma with seeded rotor wiring, a seeded
 * reflector and a hand-wired plugboard.
 *
 * Works in the browser (window.EnigmaCore) and in Node (module.exports).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.EnigmaCore = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // 26 letters + 10 digits + 19 punctuation marks + space = 56 symbols.
  // 56 is even, which is required for a fixed-point-free reflector.
  const SYMBOLS = Object.freeze([
    ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''),
    ...'0123456789'.split(''),
    ' ',
    '.', ',', '?', '!', '-', '/', ':', ';', "'", '"',
    '(', ')', '@', '#', '$', '%', '&', '*', '+'
  ]);

  const N = SYMBOLS.length;
  const SYMBOL_INDEX = new Map(SYMBOLS.map((s, i) => [s, i]));

  const MORSE = Object.freeze({
    A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.',
    G: '--.', H: '....', I: '..', J: '.---', K: '-.-', L: '.-..',
    M: '--', N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.',
    S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-',
    Y: '-.--', Z: '--..',
    '0': '-----', '1': '.----', '2': '..---', '3': '...--', '4': '....-',
    '5': '.....', '6': '-....', '7': '--...', '8': '---..', '9': '----.',
    ' ': '',
    '.': '.-.-.-', ',': '--..--', '?': '..--..', '!': '-.-.--',
    '-': '-....-', '/': '-..-.', ':': '---...', ';': '-.-.-.',
    "'": '.----.', '"': '.-..-.', '(': '-.--.', ')': '-.--.-',
    '@': '.--.-.', '#': '....--', '$': '...-..-', '%': '-..--.',
    '&': '.-...', '*': '...-.-', '+': '.-.-.'
  });

  const FULLWIDTH_PUNCT = Object.freeze({
    '，': ',', '。': '.', '？': '?', '！': '!', '；': ';', '：': ':',
    '（': '(', '）': ')', '“': '"', '”': '"', '‘': "'", '’': "'",
    '、': ',', '…': '.', '—': '-', '－': '-', '／': '/', '＠': '@',
    '＃': '#', '＄': '$', '％': '%', '＆': '&', '＊': '*', '＋': '+',
    '　': ' '
  });

  const mod = (n, m = N) => ((n % m) + m) % m;

  function hashSeed(seed) {
    const str = String(seed);
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    h ^= h >>> 16;
    h = Math.imul(h, 2246822507);
    h ^= h >>> 13;
    h = Math.imul(h, 3266489909);
    h ^= h >>> 16;
    return h >>> 0;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffle(list, rng) {
    const out = list.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  function range(n) {
    return Array.from({ length: n }, (_, i) => i);
  }

  function generateRotor(seed) {
    const rng = mulberry32(hashSeed('rotor|' + String(seed)));
    const wiring = shuffle(range(N), rng);
    const notch = Math.floor(rng() * N);
    return { wiring, notch };
  }

  function generateReflector(seed) {
    const rng = mulberry32(hashSeed('reflector|' + String(seed)));
    const wiring = new Array(N);
    let guard = 0;
    do {
      const pool = shuffle(range(N), rng);
      for (let i = 0; i < N; i += 2) {
        wiring[pool[i]] = pool[i + 1];
        wiring[pool[i + 1]] = pool[i];
      }
      guard++;
    } while (wiring.some((v, i) => v === i) && guard < 100);
    // A 56-symbol pool can always be paired without fixed points. If the
    // (astronomically unlikely) guard fired, build a guaranteed involution:
    // pair each socket with the one 28 places away.
    if (wiring.some((v, i) => v === i)) {
      for (let i = 0; i < N / 2; i++) {
        wiring[i] = i + N / 2;
        wiring[i + N / 2] = i;
      }
    }
    return wiring;
  }

  function invertWiring(wiring) {
    const inv = new Array(N);
    for (let i = 0; i < N; i++) inv[wiring[i]] = i;
    return inv;
  }

  function isPermutation(wiring) {
    if (!Array.isArray(wiring) || wiring.length !== N) return false;
    const seen = new Uint8Array(N);
    for (const v of wiring) {
      if (!Number.isInteger(v) || v < 0 || v >= N || seen[v]) return false;
      seen[v] = 1;
    }
    return true;
  }

  function isInvolution(wiring) {
    if (!isPermutation(wiring)) return false;
    for (let i = 0; i < N; i++) {
      if (wiring[i] === i || wiring[wiring[i]] !== i) return false;
    }
    return true;
  }

  function displaySymbol(symbol) {
    if (symbol === ' ') return '␣';
    return symbol;
  }

  function normalizeChar(ch) {
    if (ch === undefined || ch === null) return '?';
    let c = String(ch).toUpperCase();
    if (SYMBOL_INDEX.has(c)) return c;
    if (/^\s$/.test(c)) return ' ';
    if (Object.prototype.hasOwnProperty.call(FULLWIDTH_PUNCT, c)) return FULLWIDTH_PUNCT[c];
    return '?';
  }

  function normalizeText(text) {
    return Array.from(String(text == null ? '' : text))
      .map(normalizeChar)
      .join('');
  }

  function encodeMorse(symbol) {
    return MORSE[symbol] === undefined ? '' : MORSE[symbol];
  }

  class Enigma {
    constructor(config) {
      config = config || {};
      const rotorConfigs = config.rotors || [];
      if (rotorConfigs.length !== 3) {
        throw new Error('Enigma requires exactly three rotors.');
      }
      this.rotors = rotorConfigs.map((r) => {
        if (!isPermutation(r.wiring)) throw new Error('Invalid rotor wiring.');
        return {
          wiring: r.wiring.slice(),
          inverse: invertWiring(r.wiring),
          notch: mod(Number(r.notch) || 0),
          position: mod(Number(r.position) || 0),
          ring: mod(Number(r.ring) || 0)
        };
      });
      const refl = config.reflector && config.reflector.wiring
        ? config.reflector.wiring
        : config.reflector;
      if (!isInvolution(refl)) throw new Error('Reflector must be a fixed-point-free involution.');
      this.reflector = refl.slice();
      this.plugboard = range(N);
      this.plugboardPairs = [];
      this.setPlugboard(config.plugboard || []);
    }

    setPlugboard(pairs) {
      const map = range(N);
      const used = new Set();
      const clean = [];
      for (const pair of pairs || []) {
        if (!Array.isArray(pair) || pair.length !== 2) continue;
        const a = mod(Number(pair[0]));
        const b = mod(Number(pair[1]));
        if (a === b || used.has(a) || used.has(b)) continue;
        used.add(a);
        used.add(b);
        map[a] = b;
        map[b] = a;
        clean.push([a, b]);
      }
      this.plugboard = map;
      this.plugboardPairs = clean;
      return clean;
    }

    setRotor(index, patch) {
      const rotor = this.rotors[index];
      if (!rotor) return;
      if (patch.wiring) {
        if (!isPermutation(patch.wiring)) throw new Error('Invalid rotor wiring.');
        rotor.wiring = patch.wiring.slice();
        rotor.inverse = invertWiring(patch.wiring);
      }
      if (patch.notch !== undefined) rotor.notch = mod(Number(patch.notch));
      if (patch.position !== undefined) rotor.position = mod(Number(patch.position));
      if (patch.ring !== undefined) rotor.ring = mod(Number(patch.ring));
    }

    setReflector(wiring) {
      if (!isInvolution(wiring)) throw new Error('Reflector must be a fixed-point-free involution.');
      this.reflector = wiring.slice();
    }

    positions() {
      return this.rotors.map((r) => r.position);
    }

    resetPositions(positions) {
      if (!Array.isArray(positions)) return;
      for (let i = 0; i < 3; i++) {
        if (positions[i] !== undefined) this.rotors[i].position = mod(Number(positions[i]));
      }
    }

    step() {
      const [left, middle, right] = this.rotors;
      // The middle rotor double-steps when it sits on its own notch, and
      // also steps when the right rotor is on its notch before this key.
      if (middle.position === middle.notch) {
        middle.position = mod(middle.position + 1);
        left.position = mod(left.position + 1);
      }
      if (right.position === right.notch) {
        middle.position = mod(middle.position + 1);
      }
      right.position = mod(right.position + 1);
    }

    _forward(rotor, index) {
      const entry = mod(index + rotor.position - rotor.ring);
      const exit = rotor.wiring[entry];
      return mod(exit - rotor.position + rotor.ring);
    }

    _backward(rotor, index) {
      const entry = mod(index + rotor.position - rotor.ring);
      const exit = rotor.inverse[entry];
      return mod(exit - rotor.position + rotor.ring);
    }

    encryptIndex(index) {
      if (!Number.isInteger(index) || index < 0 || index >= N) {
        throw new Error('Symbol index out of range.');
      }
      this.step();
      let i = this.plugboard[index];
      i = this._forward(this.rotors[2], i);
      i = this._forward(this.rotors[1], i);
      i = this._forward(this.rotors[0], i);
      i = this.reflector[i];
      i = this._backward(this.rotors[0], i);
      i = this._backward(this.rotors[1], i);
      i = this._backward(this.rotors[2], i);
      return this.plugboard[i];
    }

    encryptSymbol(symbol) {
      const normalized = normalizeChar(symbol);
      const index = SYMBOL_INDEX.get(normalized);
      return SYMBOLS[this.encryptIndex(index)];
    }

    encryptText(text) {
      const normalized = normalizeText(text);
      let out = '';
      for (const ch of normalized) out += this.encryptSymbol(ch);
      return out;
    }
  }

  function makeRotorConfig(seed, ring, position) {
    const generated = generateRotor(seed);
    return {
      seed: String(seed),
      wiring: generated.wiring,
      notch: generated.notch,
      ring: mod(Number(ring) || 0),
      position: mod(Number(position) || 0)
    };
  }

  function makeDefaultConfig() {
    const seeds = ['1930', '1943', '1969'];
    return {
      rotors: seeds.map((seed) => makeRotorConfig(seed, 0, 0)),
      reflector: { seed: 'UKW-1930', wiring: generateReflector('UKW-1930') },
      plugboard: []
    };
  }

  function encodeBase64Utf8(text) {
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(String(text), 'utf8').toString('base64');
    }
    const bytes = new TextEncoder().encode(String(text));
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  }

  function decodeBase64Utf8(text) {
    const normalized = String(text).replace(/\s+/g, '');
    if (!normalized) throw new Error('配置文本为空。');
    if (normalized.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) {
      throw new Error('配置文本不是有效的 Base64。');
    }
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(normalized, 'base64').toString('utf8');
    }
    const binary = atob(normalized);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }

  /** Encode the complete config as a single pure-Base64 text string. */
  function encodeConfigText(config) {
    return encodeBase64Utf8(JSON.stringify(config));
  }

  /**
   * Decode exported Base64 text. Legacy pretty-printed JSON files are still
   * accepted so configurations exported by earlier versions keep working.
   */
  function decodeConfigText(text) {
    const raw = String(text == null ? '' : text).replace(/^\uFEFF/, '').trim();
    if (!raw) throw new Error('配置文本为空。');
    if (raw.startsWith('{') || raw.startsWith('[')) {
      try {
        return JSON.parse(raw);
      } catch (error) {
        throw new Error('配置 JSON 解析失败。');
      }
    }
    let decoded;
    try {
      decoded = decodeBase64Utf8(raw);
    } catch (error) {
      throw new Error(error.message || 'Base64 解码失败。');
    }
    try {
      return JSON.parse(decoded);
    } catch (error) {
      throw new Error('Base64 解码后不是有效的配置 JSON。');
    }
  }

  function validateConfig(input) {
    const errors = [];
    if (!input || typeof input !== 'object') {
      return { ok: false, errors: ['配置不是有效的 JSON 对象。'] };
    }
    if (input.format && input.format !== 'enigma-m56') {
      errors.push('配置文件格式不是 enigma-m56。');
    }
    const rotors = [];
    if (!Array.isArray(input.rotors) || input.rotors.length !== 3) {
      errors.push('配置必须包含 3 个转子。');
    } else {
      input.rotors.forEach((r, i) => {
        if (!r || typeof r !== 'object') {
          errors.push(`转子 ${i + 1} 数据无效。`);
          return;
        }
        if (!isPermutation(r.wiring)) {
          errors.push(`转子 ${i + 1} 的接线不是 1–${N} 的排列。`);
          return;
        }
        const notch = Number(r.notch);
        const ring = Number(r.ring);
        const position = Number(r.position);
        if (!Number.isInteger(notch) || notch < 0 || notch >= N) {
          errors.push(`转子 ${i + 1} 的缺口位置无效。`);
          return;
        }
        if (!Number.isInteger(ring) || ring < 0 || ring >= N) {
          errors.push(`转子 ${i + 1} 的环设置无效。`);
          return;
        }
        if (!Number.isInteger(position) || position < 0 || position >= N) {
          errors.push(`转子 ${i + 1} 的起始位置无效。`);
          return;
        }
        rotors.push({
          seed: r.seed === undefined ? '' : String(r.seed),
          wiring: r.wiring.slice(),
          notch,
          ring,
          position
        });
      });
    }

    let reflector = null;
    const rawRefl = input.reflector && input.reflector.wiring ? input.reflector.wiring : input.reflector;
    if (!isInvolution(rawRefl)) {
      errors.push(`反射器接线必须是 1–${N} 的无固定点对合排列。`);
    } else {
      reflector = {
        seed: input.reflector && input.reflector.seed !== undefined
          ? String(input.reflector.seed)
          : '',
        wiring: rawRefl.slice()
      };
    }

    const plugboard = [];
    const used = new Set();
    if (!Array.isArray(input.plugboard)) {
      errors.push('接线板数据必须是数组。');
    } else {
      for (const pair of input.plugboard) {
        if (!Array.isArray(pair) || pair.length !== 2) {
          errors.push('接线板中存在无效线缆。');
          break;
        }
        const a = Number(pair[0]);
        const b = Number(pair[1]);
        if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || a >= N || b < 0 || b >= N || a === b) {
          errors.push('接线板线缆的插孔编号无效。');
          break;
        }
        if (used.has(a) || used.has(b)) {
          errors.push('接线板中同一插孔被重复使用。');
          break;
        }
        used.add(a);
        used.add(b);
        plugboard.push([a, b]);
      }
    }

    if (errors.length) return { ok: false, errors };
    return {
      ok: true,
      errors: [],
      config: { rotors, reflector, plugboard }
    };
  }

  return {
    SYMBOLS,
    N,
    SYMBOL_INDEX,
    MORSE,
    mod,
    hashSeed,
    mulberry32,
    shuffle,
    generateRotor,
    generateReflector,
    invertWiring,
    isPermutation,
    isInvolution,
    displaySymbol,
    normalizeChar,
    normalizeText,
    encodeMorse,
    encodeBase64Utf8,
    decodeBase64Utf8,
    encodeConfigText,
    decodeConfigText,
    Enigma,
    makeRotorConfig,
    makeDefaultConfig,
    validateConfig
  };
});
