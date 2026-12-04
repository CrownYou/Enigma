(function () {
  'use strict';

  const C = window.EnigmaCore;
  const MAX_CABLES = 13;
  const CABLE_COLORS = [
    '#d45a4c', '#d9a441', '#5ba6b8', '#9b6fb4', '#76a85a', '#d77b3b',
    '#b94b5e', '#5d8fc2', '#b7bd55', '#c9a25a', '#8d7b5c', '#c76f8e', '#58a394'
  ];
  const ROTOR_NAMES = ['左转子', '中转子', '右转子'];
  const ROTOR_ROMAN = ['I', 'II', 'III'];
  const KEY_ROWS = [
    'QWERTYUIOP'.split(''),
    'ASDFGHJKL'.split(''),
    'ZXCVBNM'.split(''),
    '1234567890'.split(''),
    ['.', ',', '?', '!', '-', '/', ':', ';', "'", '"'],
    ['(', ')', '@', '#', '$', '%', '&', '*', '+', ' ']
  ];

  const $ = (id) => document.getElementById(id);

  const els = {};
  let engine = null;
  let player = null;
  let reelHeight = 84;
  let toastTimer = null;
  let statusTimer = null;
  let machineTimer = null;

  const rotorEls = [];
  const lampEls = new Map();
  const keyEls = new Map();
  const socketEls = [];
  const stepTimers = [0, 0, 0];

  const state = {
    rotors: [],
    reflector: null,
    plugboardPairs: [],
    selectedSocket: null,
    startPositions: [0, 0, 0],
    startRings: [0, 0, 0],
    renderedPositions: [-1, -1, -1],
    gearAngles: [0, 0, 0],
    lastInputNorm: '',
    currentCipher: null,
    soundEnabled: true,
    volume: 0.55,
    actionQueue: [],
    actionBusy: false,
    actionPaced: false,
    actionToken: 0,
    wheelAccumulators: [0, 0, 0],
    undoStack: []
  };

  const GEAR_STEP = 20; // 18-tooth gear advances one tooth per rotor symbol

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function symbolLabel(symbol) {
    return symbol === ' ' ? '␣' : symbol;
  }

  function esc(value) {
    return String(value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function formatMorse(code) {
    if (!code) return '（词间间隔）';
    return code.split('').map((c) => (c === '.' ? '·' : '−')).join(' ');
  }

  function gearSvg(teeth, color) {
    const toothMarks = Array.from({ length: teeth }, (_, index) => {
      const angle = (index * 360) / teeth;
      return `<rect x="46" y="1" width="8" height="14" rx="2" transform="rotate(${angle.toFixed(3)} 50 50)" fill="${color}"/>`;
    }).join('');
    const holes = [0, 72, 144, 216, 288].map((angle) =>
      `<circle cx="50" cy="19" r="3" fill="#080605" opacity="0.9" transform="rotate(${angle} 50 50)"/>`
    ).join('');
    return `<svg viewBox="0 0 100 100" aria-hidden="true">
      ${toothMarks}
      <circle cx="50" cy="50" r="39" fill="#292218" stroke="${color}" stroke-width="3"/>
      <circle cx="50" cy="50" r="30" fill="#12100c" stroke="#7b6031" stroke-width="2"/>
      <circle cx="50" cy="50" r="7" fill="${color}" stroke="#39280f" stroke-width="2"/>
      ${holes}
    </svg>`;
  }

  function readReelHeight() {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--reel-h');
    const value = parseFloat(raw);
    if (Number.isFinite(value) && value > 0) reelHeight = value;
  }

  function setStatus(text, mode = 'ready', autoReadyMs = 0) {
    if (!els.statusText) return;
    if (statusTimer) {
      clearTimeout(statusTimer);
      statusTimer = null;
    }
    els.statusText.textContent = text;
    els.statusLed.className = `led ${mode}`;
    if (autoReadyMs > 0) {
      statusTimer = setTimeout(() => {
        statusTimer = null;
        els.statusText.textContent = '待机 / READY';
        els.statusLed.className = 'led ready';
      }, autoReadyMs);
    }
  }

  function toast(message, type = '') {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.className = `toast show${type === 'error' ? ' error' : ''}`;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.className = 'toast';
      toastTimer = null;
    }, 3400);
  }

  function updateFooter() {
    if (!engine) return;
    const positions = engine.positions();
    els.footerPositions.textContent =
      `转子位置 ${positions.map((p) => symbolLabel(C.SYMBOLS[p])).join(' · ')}`;
    els.footerConfig.textContent =
      `配置 enigma-m56 · v1 · ${engine.plugboardPairs.length} 根插线`;
  }

  function updateCharCount() {
    const count = Array.from(els.plainInput.value).length;
    const pending = state.actionQueue.length + (state.actionBusy ? 1 : 0);
    els.charCount.textContent = pending > 0
      ? `${count} 字符 · 队列 ${pending}`
      : `${count} 字符`;
  }

  function clearUndoHistory() {
    state.undoStack = [];
  }

  function updatePlugStatus() {
    const count = engine ? engine.plugboardPairs.length : 0;
    els.plugCount.textContent = `${count} / ${MAX_CABLES}`;
    if (state.selectedSocket !== null) {
      const symbol = C.SYMBOLS[state.selectedSocket];
      els.plugHint.textContent = `已选 ${symbolLabel(symbol)} · 点击另一个插孔完成连接`;
    } else {
      els.plugHint.textContent = `${count} 根线缆 · 双击插孔可断开`;
    }
    updateFooter();
  }

  /* ---------------------------------------------------------------- */
  /* Machine construction                                              */
  /* ---------------------------------------------------------------- */

  function buildRotorBank() {
    const bank = els.rotorBank;
    bank.innerHTML = '';
    rotorEls.length = 0;

    for (let i = 0; i < 3; i++) {
      const card = document.createElement('article');
      card.className = 'rotor';
      card.dataset.index = String(i);
      const reelHtml = C.SYMBOLS
        .map((s) => `<div class="reel-item">${esc(symbolLabel(s))}</div>`)
        .join('');
      card.innerHTML = `
        <div class="rotor-top">
          <span class="rotor-name">WALZE <b>${ROTOR_ROMAN[i]}</b> · ${ROTOR_NAMES[i]}</span>
          <span class="notch-badge" data-notch>
            <span class="notch-led"></span><span data-notch-text>缺口</span>
          </span>
        </div>
        <div class="rotor-window">
          <div class="reel" data-reel>${reelHtml}</div>
          <div class="gear-train" aria-hidden="true">
            <div class="gear gear-large" data-gear-main>${gearSvg(18, '#c9a25a')}</div>
            <div class="gear gear-small" data-gear-small>${gearSvg(9, '#a58a56')}</div>
          </div>
          <div class="window-glass"></div>
          <div class="window-index" data-index>01</div>
        </div>
        <div class="rotor-controls">
          <label class="seed-row">
            <span>种子</span>
            <input class="seed-input" data-seed type="text" inputmode="numeric"
              spellcheck="false" autocomplete="off" title="输入随机数，生成这个转子的内部接线与缺口">
            <button class="dice-btn" data-dice type="button" title="随机生成一个种子">↻</button>
          </label>
          <div class="rotor-selects">
            <label class="mini-field"><span>环 RING</span><select class="mini-select" data-ring title="Ringstellung：旋转字母环，改变窗口字符与内部接线的偏移"></select></label>
            <label class="mini-field"><span>位置 POS</span><select class="mini-select" data-pos title="转子的当前起始位置"></select></label>
          </div>
          <button class="wiring-btn" data-wiring type="button">查看内部接线表</button>
        </div>`;

      const refs = {
        card,
        windowEl: card.querySelector('.rotor-window'),
        reel: card.querySelector('[data-reel]'),
        gearMain: card.querySelector('[data-gear-main]'),
        gearSmall: card.querySelector('[data-gear-small]'),
        seed: card.querySelector('[data-seed]'),
        dice: card.querySelector('[data-dice]'),
        ring: card.querySelector('[data-ring]'),
        pos: card.querySelector('[data-pos]'),
        notch: card.querySelector('[data-notch]'),
        notchText: card.querySelector('[data-notch-text]'),
        index: card.querySelector('[data-index]'),
        wiring: card.querySelector('[data-wiring]')
      };

      fillSymbolSelect(refs.ring);
      fillSymbolSelect(refs.pos);
      refs.seed.value = '';
      refs.seed.placeholder = '随机数';

      refs.windowEl.title = '鼠标滚轮可转动这个转子';
      refs.windowEl.addEventListener('wheel', (event) => onRotorWheel(i, event), { passive: false });
      refs.dice.addEventListener('click', () => randomizeRotorSeed(i));
      refs.seed.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          applyRotorSeed(i);
          refs.seed.blur();
        }
      });
      refs.seed.addEventListener('change', () => applyRotorSeed(i));
      refs.ring.addEventListener('change', () => {
        const ring = Number(refs.ring.value);
        engine.setRotor(i, { ring });
        state.rotors[i].ring = ring;
        state.startRings[i] = ring;
        clearUndoHistory();
        updateFooter();
      });
      refs.pos.addEventListener('change', () => {
        const position = Number(refs.pos.value);
        engine.setRotor(i, { position });
        state.rotors[i].position = position;
        state.startPositions[i] = position;
        clearUndoHistory();
        renderRotor(i, true);
        updateFooter();
      });
      refs.wiring.addEventListener('click', () => openRotorWiring(i));

      rotorEls.push(refs);
      bank.appendChild(card);
    }

    const refl = document.createElement('article');
    refl.className = 'reflector';
    refl.innerHTML = `
      <div class="rotor-top">
        <span class="rotor-name" title="UKW = Umkehrwalze（折返转子 / 反射器）">UKW · 反射器</span>
        <span class="notch-badge"><span class="notch-led"></span>固定</span>
      </div>
      <div class="reflector-emblem">UKW</div>
      <div class="rotor-controls">
        <label class="seed-row">
          <span>种子</span>
          <input class="seed-input" data-rseed type="text" inputmode="numeric"
            spellcheck="false" autocomplete="off" title="输入随机数，生成反射器的 28 组配对">
          <button class="dice-btn" data-rdice type="button" title="随机生成一个种子">↻</button>
        </label>
        <div class="reflector-label">无固定点 · 28 组线对</div>
        <button class="wiring-btn" data-rwiring type="button">查看反射器接线表</button>
      </div>`;
    bank.appendChild(refl);

    const rSeed = refl.querySelector('[data-rseed]');
    const rDice = refl.querySelector('[data-rdice]');
    const rWiring = refl.querySelector('[data-rwiring]');
    rDice.addEventListener('click', () => {
      const seed = String(Math.floor(100000 + Math.random() * 900000));
      rSeed.value = seed;
      applyReflectorSeed(seed);
    });
    rSeed.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        applyReflectorSeed(rSeed.value);
        rSeed.blur();
      }
    });
    rSeed.addEventListener('change', () => applyReflectorSeed(rSeed.value));
    rWiring.addEventListener('click', openReflectorWiring);
    rotorEls.reflectorSeed = rSeed;
  }

  function fillSymbolSelect(select) {
    const frag = document.createDocumentFragment();
    C.SYMBOLS.forEach((symbol, index) => {
      const option = document.createElement('option');
      option.value = String(index);
      option.textContent = `${pad2(index + 1)} · ${symbolLabel(symbol)}`;
      frag.appendChild(option);
    });
    select.appendChild(frag);
  }

  function buildLampboard() {
    els.lampboard.innerHTML = '';
    C.SYMBOLS.forEach((symbol, index) => {
      const lamp = document.createElement('div');
      lamp.className = 'lamp';
      lamp.dataset.index = String(index);
      lamp.title = `${symbol === ' ' ? '空格' : symbol} · 第 ${index + 1} 位`;
      lamp.textContent = symbolLabel(symbol);
      els.lampboard.appendChild(lamp);
      lampEls.set(index, lamp);
    });
  }

  function buildKeyboard() {
    els.keyboard.innerHTML = '';
    KEY_ROWS.forEach((row, rowIndex) => {
      const rowEl = document.createElement('div');
      rowEl.className = 'key-row';
      row.forEach((symbol) => {
        const key = document.createElement('button');
        key.type = 'button';
        key.className = 'key';
        key.dataset.symbol = symbol;
        if (symbol === ' ') {
          key.classList.add('space-key');
          key.textContent = 'SPACE · 空格';
          key.dataset.symbol = ' ';
        } else {
          key.textContent = symbol;
          const sub = document.createElement('span');
          sub.className = 'key-sub';
          sub.textContent = pad2(C.SYMBOL_INDEX.get(symbol) + 1);
          key.appendChild(sub);
        }
        key.title = symbol === ' ' ? '空格' : `${symbol} · 第 ${C.SYMBOL_INDEX.get(symbol) + 1} 位`;
        key.addEventListener('click', (event) => {
          event.preventDefault();
          const normalized = C.normalizeChar(symbol);
          appendPlaintext(normalized);
          enqueueInputSymbols([normalized], { paced: false, source: 'keyboard' });
          key.blur();
        });
        keyEls.set(symbol, key);
        rowEl.appendChild(key);
      });
      els.keyboard.appendChild(rowEl);
    });
  }

  function buildPlugboard() {
    els.plugboard.innerHTML = '';
    socketEls.length = 0;
    C.SYMBOLS.forEach((symbol, index) => {
      const socket = document.createElement('button');
      socket.type = 'button';
      socket.className = 'plug-socket';
      socket.dataset.index = String(index);
      socket.textContent = symbolLabel(symbol);
      socket.title = `${symbol === ' ' ? '空格' : symbol} · 插孔 ${index + 1}（双击断开）`;
      socket.addEventListener('click', () => onSocketClick(index));
      socket.addEventListener('dblclick', (event) => {
        event.preventDefault();
        removePairContaining(index);
        state.selectedSocket = null;
        renderPlugboard();
      });
      socketEls.push(socket);
      els.plugboard.appendChild(socket);
    });
    renderPlugboard();
  }

  /* ---------------------------------------------------------------- */
  /* Rotor rendering                                                  */
  /* ---------------------------------------------------------------- */

  function renderRotor(index, animate = true) {
    const rotor = engine.rotors[index];
    const refs = rotorEls[index];
    if (!refs) return;
    const pos = rotor.position;
    const oldPos = state.renderedPositions[index];
    const wrap = (oldPos === 55 && pos === 0) || (oldPos === 0 && pos === 55) || oldPos < 0;
    const shouldAnimate = animate && !wrap && oldPos >= 0;

    if (!shouldAnimate) refs.reel.style.transition = 'none';
    refs.reel.style.transform = `translateY(${-pos * reelHeight}px)`;
    if (!shouldAnimate) {
      // Force a style flush so the snap does not animate backwards.
      void refs.reel.offsetHeight;
      refs.reel.style.transition = '';
    }

    // The gear is rigidly attached to the rotor: every symbol step advances
    // one tooth (20° on this 18-tooth wheel). The small wheel meshes at 2:1.
    let gearDelta = 0;
    if (oldPos < 0) {
      state.gearAngles[index] = pos * GEAR_STEP;
    } else if (pos !== oldPos) {
      gearDelta = pos - oldPos;
      if (gearDelta < -C.N / 2) gearDelta += C.N;
      else if (gearDelta > C.N / 2) gearDelta -= C.N;
      state.gearAngles[index] += gearDelta * GEAR_STEP;
    }
    const gearAngle = state.gearAngles[index];
    if (!animate) {
      refs.gearMain.style.transition = 'none';
      refs.gearSmall.style.transition = 'none';
    }
    refs.gearMain.style.transform = `rotate(${gearAngle}deg)`;
    refs.gearSmall.style.transform = `rotate(${-gearAngle * 2}deg)`;
    if (!animate) {
      void refs.gearMain.offsetHeight;
      refs.gearMain.style.transition = '';
      refs.gearSmall.style.transition = '';
    }

    refs.index.textContent = pad2(pos + 1);
    refs.pos.value = String(pos);
    refs.ring.value = String(rotor.ring);
    const atNotch = pos === rotor.notch;
    refs.notch.classList.toggle('at-notch', atNotch);
    refs.notchText.textContent = `缺口 ${symbolLabel(C.SYMBOLS[rotor.notch])}`;
    refs.seed.value = state.rotors[index].seed;
    refs.seed.placeholder = state.rotors[index].seed ? '随机数' : '自定义接线';
    state.renderedPositions[index] = pos;
  }

  function renderAllRotors(animate = true) {
    for (let i = 0; i < 3; i++) renderRotor(i, animate);
  }

  function onRotorWheel(index, event) {
    if (!engine) return;
    event.preventDefault();
    const modeFactor = event.deltaMode === 1 ? 24 : event.deltaMode === 2 ? 240 : 1;
    const delta = event.deltaY * modeFactor;
    if (!delta) return;
    state.wheelAccumulators[index] += delta;
    if (Math.abs(state.wheelAccumulators[index]) < 28) return;
    const direction = state.wheelAccumulators[index] > 0 ? -1 : 1;
    state.wheelAccumulators[index] = 0;
    const position = C.mod(engine.rotors[index].position + direction, C.N);
    engine.setRotor(index, { position });
    state.rotors[index].position = position;
    state.startPositions[index] = position;
    clearUndoHistory();
    renderRotor(index, true);
    updateFooter();
    setStatus(`转子 ${ROTOR_ROMAN[index]} 手动转动 / MANUAL`, 'ready', 700);
  }

  function refreshReflectorUI() {
    const seed = state.reflector.seed;
    rotorEls.reflectorSeed.value = seed;
    rotorEls.reflectorSeed.placeholder = seed ? '随机数' : '自定义接线';
  }

  function pulseRotor(index) {
    const card = rotorEls[index].card;
    card.classList.add('stepping');
    if (stepTimers[index]) clearTimeout(stepTimers[index]);
    stepTimers[index] = setTimeout(() => {
      card.classList.remove('stepping');
      stepTimers[index] = 0;
    }, 230);
  }

  function applyRotorSeed(index) {
    const input = rotorEls[index].seed;
    const seed = input.value.trim();
    if (!seed) {
      toast('种子不能为空；请输入一个随机数。', 'error');
      input.value = state.rotors[index].seed;
      return;
    }
    const generated = C.generateRotor(seed);
    engine.setRotor(index, { wiring: generated.wiring, notch: generated.notch });
    state.rotors[index].seed = seed;
    state.rotors[index].wiring = generated.wiring.slice();
    state.rotors[index].notch = generated.notch;
    clearUndoHistory();
    renderRotor(index, false);
    setStatus('接线已更新 / REWIRED', 'busy', 900);
    toast(`转子 ${ROTOR_ROMAN[index]} 已由种子 ${seed} 生成 · 缺口 ${symbolLabel(C.SYMBOLS[generated.notch])}`);
  }

  function randomizeRotorSeed(index) {
    const seed = String(Math.floor(100000 + Math.random() * 900000));
    rotorEls[index].seed.value = seed;
    applyRotorSeed(index);
  }

  function randomizeRotorStates() {
    cancelInputQueue();
    for (let i = 0; i < 3; i++) {
      const ring = Math.floor(Math.random() * C.N);
      const position = Math.floor(Math.random() * C.N);
      engine.setRotor(i, { ring, position });
      state.rotors[i].ring = ring;
      state.rotors[i].position = position;
    }
    state.startPositions = engine.positions();
    state.startRings = engine.rotors.map((rotor) => rotor.ring);
    clearUndoHistory();
    renderAllRotors(true);
    updateFooter();
    setStatus('随机转子状态 / RANDOM', 'ready', 1300);
    toast('三个转子的环设置与位置已随机，并设为新的起始位置');
  }

  function applyReflectorSeed(rawSeed) {
    const seed = String(rawSeed || '').trim();
    if (!seed) {
      toast('反射器种子不能为空。', 'error');
      rotorEls.reflectorSeed.value = state.reflector.seed;
      return;
    }
    const wiring = C.generateReflector(seed);
    engine.setReflector(wiring);
    state.reflector = { seed, wiring: wiring.slice() };
    clearUndoHistory();
    refreshReflectorUI();
    setStatus('反射器已更新 / REWIRED', 'busy', 900);
    toast(`反射器已由种子 ${seed} 重新生成`);
  }

  /* ---------------------------------------------------------------- */
  /* Plugboard                                                        */
  /* ---------------------------------------------------------------- */

  function onSocketClick(index) {
    if (state.selectedSocket === null) {
      state.selectedSocket = index;
      renderPlugboard();
      return;
    }
    if (state.selectedSocket === index) {
      state.selectedSocket = null;
      renderPlugboard();
      return;
    }
    const first = state.selectedSocket;
    state.selectedSocket = null;
    connectSockets(first, index);
  }

  function connectSockets(a, b) {
    if (a === b) return;
    let pairs = engine.plugboardPairs.map((pair) => pair.slice());
    pairs = pairs.filter((pair) => !pair.includes(a) && !pair.includes(b));
    if (pairs.length >= MAX_CABLES) {
      toast(`接线板最多只能接 ${MAX_CABLES} 根线缆。`, 'error');
      renderPlugboard();
      return;
    }
    pairs.push([Math.min(a, b), Math.max(a, b)]);
    engine.setPlugboard(pairs);
    clearUndoHistory();
    state.plugboardPairs = engine.plugboardPairs.map((pair) => pair.slice());
    renderPlugboard();
    setStatus('接线板已改动 / PATCHED', 'busy', 900);
    toast(`${symbolLabel(C.SYMBOLS[a])} ↔ ${symbolLabel(C.SYMBOLS[b])} 已接通`);
  }

  function removePairContaining(index) {
    const before = engine.plugboardPairs.length;
    const pairs = engine.plugboardPairs
      .filter((pair) => !pair.includes(index))
      .map((pair) => pair.slice());
    if (pairs.length === before) return;
    engine.setPlugboard(pairs);
    clearUndoHistory();
    state.plugboardPairs = engine.plugboardPairs.map((pair) => pair.slice());
    renderPlugboard();
    toast(`插孔 ${symbolLabel(C.SYMBOLS[index])} 的线缆已断开`);
  }

  function clearPlugboard() {
    if (!engine.plugboardPairs.length) {
      toast('接线板已经是空的。');
      return;
    }
    engine.setPlugboard([]);
    clearUndoHistory();
    state.plugboardPairs = [];
    state.selectedSocket = null;
    renderPlugboard();
    toast('接线板已清空');
  }

  function randomizePlugboard() {
    cancelInputQueue();
    const desired = 6 + Math.floor(Math.random() * 8); // 6–13 cables
    const pool = Array.from({ length: C.N }, (_, index) => index);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const pairs = [];
    for (let i = 0; i < desired * 2; i += 2) {
      pairs.push([Math.min(pool[i], pool[i + 1]), Math.max(pool[i], pool[i + 1])]);
    }
    engine.setPlugboard(pairs);
    clearUndoHistory();
    state.plugboardPairs = engine.plugboardPairs.map((pair) => pair.slice());
    state.selectedSocket = null;
    renderPlugboard();
    setStatus('随机接线 / RANDOM PATCH', 'ready', 1300);
    toast(`接线板已随机接入 ${pairs.length} 根线缆`);
  }

  function renderPlugboard() {
    if (!engine) {
      if (els.plugCount) els.plugCount.textContent = `0 / ${MAX_CABLES}`;
      return;
    }
    const pairFor = new Map();
    engine.plugboardPairs.forEach((pair, pairIndex) => {
      pairFor.set(pair[0], pairIndex);
      pairFor.set(pair[1], pairIndex);
    });

    socketEls.forEach((socket, index) => {
      const pairIndex = pairFor.has(index) ? pairFor.get(index) : -1;
      socket.classList.toggle('paired', pairIndex >= 0);
      socket.classList.toggle('selected', state.selectedSocket === index);
      if (pairIndex >= 0) {
        socket.style.setProperty('--cable', CABLE_COLORS[pairIndex % CABLE_COLORS.length]);
      } else {
        socket.style.removeProperty('--cable');
      }
    });
    updatePlugStatus();
    requestAnimationFrame(drawCables);
  }

  function drawCables() {
    const svg = els.cableLayer;
    const wrap = els.plugboardWrap;
    if (!svg || !wrap || !engine) return;
    const wrapRect = wrap.getBoundingClientRect();
    if (wrapRect.width < 2 || wrapRect.height < 2) return;
    svg.setAttribute('viewBox', `0 0 ${wrapRect.width} ${wrapRect.height}`);
    svg.setAttribute('width', String(wrapRect.width));
    svg.setAttribute('height', String(wrapRect.height));
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    engine.plugboardPairs.forEach((pair, pairIndex) => {
      const a = socketEls[pair[0]];
      const b = socketEls[pair[1]];
      if (!a || !b) return;
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      const x1 = ra.left + ra.width / 2 - wrapRect.left;
      const y1 = ra.top + ra.height / 2 - wrapRect.top;
      const x2 = rb.left + rb.width / 2 - wrapRect.left;
      const y2 = rb.top + rb.height / 2 - wrapRect.top;
      const dx = x2 - x1;
      const dy = y2 - y1;
      const dist = Math.hypot(dx, dy) || 1;
      const bend = Math.min(56, 16 + dist * 0.2) * (pairIndex % 2 === 0 ? 1 : -1);
      const nx = -dy / dist;
      const ny = dx / dist;
      const c1x = x1 + nx * bend;
      const c1y = y1 + ny * bend;
      const c2x = x2 + nx * bend;
      const c2y = y2 + ny * bend;
      const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      const color = CABLE_COLORS[pairIndex % CABLE_COLORS.length];

      const shadow = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      shadow.setAttribute('d', d);
      shadow.setAttribute('fill', 'none');
      shadow.setAttribute('stroke', 'rgba(0,0,0,0.55)');
      shadow.setAttribute('stroke-width', '4.6');
      shadow.setAttribute('stroke-linecap', 'round');
      svg.appendChild(shadow);

      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', d);
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', color);
      path.setAttribute('stroke-width', '2.5');
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('opacity', '0.92');
      svg.appendChild(path);

      for (const [x, y] of [[x1, y1], [x2, y2]]) {
        const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        dot.setAttribute('cx', x.toFixed(1));
        dot.setAttribute('cy', y.toFixed(1));
        dot.setAttribute('r', '3.4');
        dot.setAttribute('fill', color);
        dot.setAttribute('stroke', '#1a130a');
        dot.setAttribute('stroke-width', '1.4');
        svg.appendChild(dot);
      }
    });
  }

  /* ---------------------------------------------------------------- */
  /* Encryption                                                       */
  /* ---------------------------------------------------------------- */

  function appendPlaintext(symbol) {
    const text = symbol === ' ' ? ' ' : symbol;
    els.plainInput.value += text;
    els.plainInput.scrollTop = els.plainInput.scrollHeight;
    state.lastInputNorm = C.normalizeText(els.plainInput.value);
    updateCharCount();
  }

  function animateKey(symbol) {
    const key = keyEls.get(symbol);
    if (!key) return;
    key.classList.add('pressed');
    setTimeout(() => key.classList.remove('pressed'), 130);
  }

  function lightLamp(symbol) {
    const index = C.SYMBOL_INDEX.get(symbol);
    lampEls.forEach((lamp, lampIndex) => lamp.classList.toggle('active', lampIndex === index));
    els.lampReadout.textContent = symbolLabel(symbol);
    updateMachineTape();
    state.currentCipher = symbol;
  }

  function updateMachineTape() {
    const tail = Array.from(els.cipherOutput.value).slice(-44)
      .map((ch) => (ch === ' ' ? '␣' : ch))
      .join('');
    els.machineTape.textContent = tail;
  }

  function showMorse(symbol) {
    els.morseSymbol.textContent = symbolLabel(symbol);
    els.morseCode.textContent = formatMorse(C.encodeMorse(symbol));
    if (!state.soundEnabled) {
      els.morseStatus.textContent = '电报静音';
      return;
    }
    if (symbol === ' ') {
      els.morseStatus.textContent = '词间间隔';
    } else {
      els.morseStatus.textContent = '发报中…';
    }
    player.queueSymbol(symbol);
  }

  function pressSymbol(symbol, options = {}) {
    if (!engine) return null;
    const normalized = C.normalizeChar(symbol);
    if (!C.SYMBOL_INDEX.has(normalized)) return null;

    const before = engine.positions();
    if (options.recordHistory !== false) {
      state.undoStack.push(before.slice());
      if (state.undoStack.length > 4000) state.undoStack.shift();
    }
    if (options.appendInput !== false) appendPlaintext(normalized);

    const cipher = engine.encryptSymbol(normalized);
    const after = engine.positions();

    els.cipherOutput.value += cipher;
    els.cipherOutput.scrollTop = els.cipherOutput.scrollHeight;
    lightLamp(cipher);
    animateKey(normalized);
    renderAllRotors(true);
    for (let i = 0; i < 3; i++) {
      if (before[i] !== after[i]) pulseRotor(i);
    }

    els.machine.classList.remove('working');
    void els.machine.offsetWidth;
    els.machine.classList.add('working');
    if (machineTimer) clearTimeout(machineTimer);
    machineTimer = setTimeout(() => {
      els.machine.classList.remove('working');
      machineTimer = null;
    }, 150);

    showMorse(cipher);
    setStatus('加密中 / CIPHERING', 'busy', 800);
    updateFooter();
    return cipher;
  }

  function enqueueInputSymbols(symbols, options = {}) {
    const list = Array.from(symbols || []).filter((symbol) => C.SYMBOL_INDEX.has(C.normalizeChar(symbol)));
    if (!list.length) {
      updateCharCount();
      return;
    }
    if (options.paced) state.actionPaced = true;
    for (const symbol of list) {
      state.actionQueue.push({ symbol: C.normalizeChar(symbol), source: options.source || 'queue' });
    }
    updateCharCount();
    if (state.actionBusy) {
      if (state.actionPaced) setStatus('逐字处理 / STEPPING', 'busy', 0);
      return;
    }
    drainInputQueue();
  }

  async function drainInputQueue() {
    if (state.actionBusy) return;
    state.actionBusy = true;
    const token = state.actionToken;

    while (state.actionQueue.length && token === state.actionToken) {
      const item = state.actionQueue.shift();
      updateCharCount();
      const cipher = pressSymbol(item.symbol, { appendInput: false, source: item.source });
      if (!cipher) continue;

      if (state.actionPaced || state.actionQueue.length > 0) {
        setStatus('逐字处理 / STEPPING', 'busy', 0);
        await waitForCharacterPace(cipher);
      }
    }

    if (token !== state.actionToken) return;
    state.actionBusy = false;
    state.actionPaced = false;
    updateCharCount();
    setStatus('待机 / READY', 'ready');
  }

  async function waitForCharacterPace(cipher) {
    if (!player) {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return;
    }
    if (state.soundEnabled) {
      // Resolve only after this output character's Morse has finished, so the
      // next rotor step happens exactly on the next telegraph character.
      await player.waitUntilIdle(player.durationFor(cipher) + 5000);
    } else {
      const duration = Math.min(1800, Math.max(140, player.durationFor(cipher)));
      await new Promise((resolve) => setTimeout(resolve, duration));
    }
  }

  function cancelInputQueue() {
    state.actionToken++;
    state.actionQueue = [];
    state.actionBusy = false;
    state.actionPaced = false;
    if (player) player.stop();
    updateCharCount();
    setStatus('待机 / READY', 'ready');
  }

  function handlePlainInput(event) {
    if (event && event.isComposing) return;
    const next = C.normalizeText(els.plainInput.value);
    const previous = state.lastInputNorm;
    const added = diffAdded(previous, next);
    state.lastInputNorm = next;
    updateCharCount();
    if (added) {
      enqueueInputSymbols(added, { paced: added.length > 1, source: 'text' });
    }
  }

  function removeLastInputChar() {
    const chars = Array.from(els.plainInput.value);
    if (!chars.length) return false;
    chars.pop();
    els.plainInput.value = chars.join('');
    state.lastInputNorm = C.normalizeText(els.plainInput.value);
    updateCharCount();
    return true;
  }

  function syncLampToOutput() {
    const output = Array.from(els.cipherOutput.value);
    if (!output.length) {
      state.currentCipher = null;
      els.lampReadout.textContent = '–';
      els.machineTape.textContent = '';
      els.morseSymbol.textContent = '–';
      els.morseCode.textContent = '· − ·';
      lampEls.forEach((lamp) => lamp.classList.remove('active'));
      return;
    }
    const last = output[output.length - 1];
    lightLamp(last);
    els.morseSymbol.textContent = symbolLabel(last);
    els.morseCode.textContent = formatMorse(C.encodeMorse(last));
  }

  function handleBackspaceAtEnd() {
    if (!els.plainInput.value) return;

    // If the tail character has not been processed yet, remove it from the
    // pending queue without touching the rotor.
    if (state.actionQueue.length > 0) {
      state.actionQueue.pop();
      removeLastInputChar();
      setStatus('退格 / BACKSTEP', 'ready', 500);
      return;
    }

    if (state.actionBusy) cancelInputQueue();
    else if (player) player.stop();

    if (!removeLastInputChar()) return;
    const entry = state.undoStack.pop();
    if (!entry) {
      setStatus('退格 / BACKSTEP', 'ready', 500);
      return;
    }

    for (let i = 0; i < 3; i++) {
      engine.setRotor(i, { position: entry[i] });
      state.rotors[i].position = entry[i];
    }
    renderAllRotors(true);

    const output = Array.from(els.cipherOutput.value);
    if (output.length) {
      output.pop();
      els.cipherOutput.value = output.join('');
    }
    syncLampToOutput();
    updateFooter();
    setStatus('退格 / BACKSTEP', 'ready', 550);
  }

  function diffAdded(previous, next) {
    let start = 0;
    const maxStart = Math.min(previous.length, next.length);
    while (start < maxStart && previous[start] === next[start]) start++;
    let oldEnd = previous.length;
    let newEnd = next.length;
    while (oldEnd > start && newEnd > start && previous[oldEnd - 1] === next[newEnd - 1]) {
      oldEnd--;
      newEnd--;
    }
    return next.slice(start, newEnd);
  }

  function clearMessages() {
    cancelInputQueue();
    clearUndoHistory();
    els.plainInput.value = '';
    els.cipherOutput.value = '';
    state.lastInputNorm = '';
    state.currentCipher = null;
    els.lampReadout.textContent = '–';
    els.machineTape.textContent = '';
    lampEls.forEach((lamp) => lamp.classList.remove('active'));
    updateCharCount();
    els.morseSymbol.textContent = '–';
    els.morseCode.textContent = '· − ·';
    els.morseStatus.textContent = state.soundEnabled ? '电报待机' : '电报静音';
  }

  function resetRotors() {
    cancelInputQueue();
    clearUndoHistory();
    engine.resetPositions(state.startPositions);
    for (let i = 0; i < 3; i++) {
      engine.setRotor(i, { ring: state.startRings[i] || 0 });
      state.rotors[i].ring = state.startRings[i] || 0;
      state.rotors[i].position = state.startPositions[i];
    }
    renderAllRotors(true);
    updateFooter();
    setStatus('转子已复位 / RESET', 'ready', 900);
    toast(`转子回到起始状态 ${state.startPositions.map((p) => symbolLabel(C.SYMBOLS[p])).join(' · ')}`);
  }

  /* ---------------------------------------------------------------- */
  /* Wiring modal                                                     */
  /* ---------------------------------------------------------------- */

  function openModal(title, bodyBuilder) {
    els.modalTitle.textContent = title;
    els.modalBody.innerHTML = '';
    bodyBuilder(els.modalBody);
    els.modal.hidden = false;
    els.modalClose.focus();
  }

  function closeModal() {
    els.modal.hidden = true;
  }

  function addWiringGrid(container, wiring, note) {
    const intro = document.createElement('p');
    intro.className = 'modal-intro';
    intro.textContent = note;
    container.appendChild(intro);

    const grid = document.createElement('div');
    grid.className = 'wiring-grid';
    C.SYMBOLS.forEach((symbol, index) => {
      const cell = document.createElement('div');
      cell.className = 'wire-cell';
      const from = document.createElement('span');
      from.className = 'from';
      from.textContent = symbolLabel(symbol);
      const arrow = document.createElement('span');
      arrow.className = 'arrow';
      arrow.textContent = '→';
      const to = document.createElement('span');
      to.className = 'to';
      to.textContent = symbolLabel(C.SYMBOLS[wiring[index]]);
      cell.append(from, arrow, to);
      grid.appendChild(cell);
    });
    container.appendChild(grid);

    const footer = document.createElement('p');
    footer.className = 'modal-note';
    footer.textContent = '转子接线是一个 56 项排列：进入触点的信号从内部导线走到另一触点。反射器则把 56 个触点两两成对连接，且绝不把触点连回自身。';
    container.appendChild(footer);
  }

  function openRotorWiring(index) {
    const rotor = engine.rotors[index];
    const note = `转子 ${ROTOR_ROMAN[index]}（${ROTOR_NAMES[index]}） · 种子 “${state.rotors[index].seed || '自定义'}” · 缺口 ${symbolLabel(C.SYMBOLS[rotor.notch])}（第 ${rotor.notch + 1} 位） · 环设置 ${pad2(rotor.ring + 1)}。下表是当前实际使用的内部接线。`;
    openModal(`WALZE ${ROTOR_ROMAN[index]} · 内部接线`, (body) => addWiringGrid(body, rotor.wiring, note));
  }

  function openReflectorWiring() {
    const note = `UKW 反射器 · 种子 “${state.reflector.seed || '自定义'}” · 28 组无固定点配对。信号进入反射器后沿同一组导线返回，因此同一触点绝不会映射到自身。`;
    openModal('UKW · 反射器接线', (body) => addWiringGrid(body, engine.reflector, note));
  }

  function showHelpModal() {
    openModal('使用说明 · 加密与解密', (body) => {
      body.innerHTML = `
        <p class="modal-intro">
          恩尼格玛加密和解密使用同一套机械结构。只要配置相同，输入密文就会输出明文；
          但“配置相同”不只是接线板相同，<b>三个转子的起始位置也必须完全一致</b>。
        </p>
        <div class="help-callout">
          <b>最关键的一点：</b>解密开始时三个转子窗口的字符，必须和加密开始时一模一样。
          例如加密从 <b>A · A · A</b> 开始，解密前也必须复位到 <b>A · A · A</b>，
          不能是 A · A · B。
        </div>
        <div class="help-steps">
          <div class="help-step"><span class="help-num">1</span><div>
            <b>加密前设置并记下起始状态</b>
            <p>设置三个转子的种子、环 RING、起始位置 POS、UKW 反射器和接线板。
            三个窗口显示的字符就是本次消息的起始位置。建议先点“导出配置”保存一份。</p>
          </div></div>
          <div class="help-step"><span class="help-num">2</span><div>
            <b>输入明文，得到密文</b>
            <p>每输入一个字符，转子都会向前步进。因此一条消息处理完后，
            当前位置已经不再是起点，不能直接拿当前状态去解密。</p>
          </div></div>
          <div class="help-step"><span class="help-num">3</span><div>
            <b>解密前恢复相同的起始状态</b>
            <p>点“复位转子”让三个转子回到本消息的复位基准；同时确认转子种子/接线、
            环、反射器和接线板与加密时完全一致。用加密前导出的配置导入最稳妥。</p>
          </div></div>
          <div class="help-step"><span class="help-num">4</span><div>
            <b>把密文粘贴到输入框</b>
            <p>输出框会逐步给出明文。加密和解密的方向由输入内容决定：
            输入明文得到密文，输入密文得到明文。</p>
          </div></div>
        </div>
        <div class="help-two-col">
          <div class="help-card"><h4>加密 · ENCRYPT</h4><p>设置起始状态 → 输入明文 → 输出框得到密文。</p></div>
          <div class="help-card"><h4>解密 · DECRYPT</h4><p>恢复相同起始状态 → 输入密文 → 输出框得到明文。</p></div>
        </div>
        <p class="help-example">
          记忆口诀：<br>
          同一天、同一台机器、同一组转子、同一组环、同一组插线、同一个起始位置，
          才能把密文变回明文。
        </p>
        <div class="modal-actions">
          <button class="btn brass" id="helpCloseBtn" type="button">知道了</button>
        </div>`;
      const closeBtn = body.querySelector('#helpCloseBtn');
      if (closeBtn) closeBtn.addEventListener('click', closeModal);
    });
  }

  /* ---------------------------------------------------------------- */
  /* Configuration export / import                                    */
  /* ---------------------------------------------------------------- */

  function currentConfigObject() {
    return {
      format: 'enigma-m56',
      version: 1,
      exportedAt: new Date().toISOString(),
      machine: 'Enigma M56',
      alphabet: C.SYMBOLS.join(''),
      rotors: engine.rotors.map((rotor, index) => ({
        seed: state.rotors[index].seed,
        wiring: rotor.wiring.slice(),
        notch: rotor.notch,
        ring: rotor.ring,
        position: rotor.position
      })),
      reflector: {
        seed: state.reflector.seed,
        wiring: engine.reflector.slice()
      },
      plugboard: engine.plugboardPairs.map((pair) => pair.slice()),
      preferences: {
        soundEnabled: state.soundEnabled,
        volume: Math.round(state.volume * 100)
      }
    };
  }

  function timestamp() {
    const d = new Date();
    return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
  }

  async function exportConfig() {
    try {
      const configText = C.encodeConfigText(currentConfigObject());
      const defaultName = `EnigmaM56-config-${timestamp()}-base64.txt`;
      if (window.enigmaAPI && window.enigmaAPI.saveConfig) {
        const result = await window.enigmaAPI.saveConfig(configText, defaultName);
        if (!result || !result.saved) {
          toast('已取消导出');
          return;
        }
        toast(`Base64 配置文本已导出：${result.path}`);
      } else {
        const blob = new Blob([configText], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = defaultName;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast('Base64 配置文本已下载');
      }
      setStatus('配置已导出 / EXPORTED', 'ready', 1200);
    } catch (error) {
      console.error(error);
      toast(`导出失败：${error.message}`, 'error');
      setStatus('导出失败 / ERROR', 'error', 1800);
    }
  }

  async function copyTextToClipboard(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (error) {
      const helper = document.createElement('textarea');
      helper.value = text;
      helper.style.position = 'fixed';
      helper.style.left = '-9999px';
      document.body.appendChild(helper);
      helper.select();
      let copied = false;
      try {
        copied = document.execCommand('copy');
      } catch (fallbackError) {
        copied = false;
      }
      helper.remove();
      return copied;
    }
  }

  function closeMenus() {
    for (const menu of [els.exportMenu, els.importMenu]) {
      if (menu) menu.hidden = true;
    }
    if (els.exportBtn) els.exportBtn.setAttribute('aria-expanded', 'false');
    if (els.importBtn) els.importBtn.setAttribute('aria-expanded', 'false');
  }

  function toggleMenu(menu, button) {
    const shouldOpen = menu.hidden;
    closeMenus();
    if (shouldOpen) {
      menu.hidden = false;
      button.setAttribute('aria-expanded', 'true');
    }
  }

  function showExportTextModal() {
    const text = C.encodeConfigText(currentConfigObject());
    openModal('导出配置文本 · Base64', (body) => {
      const hint = document.createElement('p');
      hint.className = 'config-hint';
      hint.textContent = '下面是当前完整配置的纯 Base64 文本，可直接复制发送。也可以选择「导出为 TXT 文件」保存成文件。';

      const textarea = document.createElement('textarea');
      textarea.className = 'config-text';
      textarea.readOnly = true;
      textarea.spellcheck = false;
      textarea.value = text;

      const actions = document.createElement('div');
      actions.className = 'modal-actions';

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn brass';
      copyBtn.textContent = '复制文本';
      copyBtn.addEventListener('click', async () => {
        const copied = await copyTextToClipboard(text);
        if (copied) toast(`Base64 配置文本已复制（${text.length} 字符）`);
        else {
          textarea.focus();
          textarea.select();
          toast('自动复制失败，请按 Ctrl+C 手动复制。', 'error');
        }
      });

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'btn dark';
      closeBtn.textContent = '关闭';
      closeBtn.addEventListener('click', closeModal);

      actions.append(copyBtn, closeBtn);
      body.append(hint, textarea, actions);
      requestAnimationFrame(() => {
        textarea.focus();
        textarea.select();
      });
    });
  }

  function showImportTextModal() {
    openModal('从文本导入配置', (body) => {
      const hint = document.createElement('p');
      hint.className = 'config-hint';
      hint.textContent = '把 Base64 配置文本粘贴到下面（也兼容旧版 JSON 文本），然后点「导入」。换行和空格会自动忽略。';

      const textarea = document.createElement('textarea');
      textarea.className = 'config-text';
      textarea.spellcheck = false;
      textarea.placeholder = '在此粘贴 Base64 配置文本…';

      const error = document.createElement('div');
      error.className = 'config-error';

      const actions = document.createElement('div');
      actions.className = 'modal-actions';

      const pasteBtn = document.createElement('button');
      pasteBtn.type = 'button';
      pasteBtn.className = 'btn dark';
      pasteBtn.textContent = '从剪贴板粘贴';
      pasteBtn.addEventListener('click', async () => {
        try {
          const clipboard = await navigator.clipboard.readText();
          if (clipboard) {
            textarea.value = clipboard;
            error.textContent = '';
            textarea.focus();
          } else {
            toast('剪贴板中没有文本。');
          }
        } catch (clipboardError) {
          toast('无法读取剪贴板，请手动按 Ctrl+V 粘贴。', 'error');
          textarea.focus();
        }
      });

      const importBtn = document.createElement('button');
      importBtn.type = 'button';
      importBtn.className = 'btn brass';
      importBtn.textContent = '导入';
      importBtn.addEventListener('click', () => {
        const raw = textarea.value.trim();
        if (!raw) {
          error.textContent = '请先粘贴配置文本。';
          textarea.focus();
          return;
        }
        try {
          loadConfigText(raw, '粘贴的配置文本');
          closeModal();
        } catch (importError) {
          error.textContent = importError.message;
          textarea.focus();
        }
      });

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn dark';
      cancelBtn.textContent = '取消';
      cancelBtn.addEventListener('click', closeModal);

      actions.append(pasteBtn, importBtn, cancelBtn);
      body.append(hint, textarea, error, actions);
      requestAnimationFrame(() => textarea.focus());
    });
  }

  async function importConfig() {
    try {
      let content = null;
      let sourceName = '';
      if (window.enigmaAPI && window.enigmaAPI.loadConfig) {
        const result = await window.enigmaAPI.loadConfig();
        if (!result || !result.loaded) return;
        content = result.content;
        sourceName = result.path || result.name || '';
      } else {
        els.importFile.value = '';
        els.importFile.click();
        return;
      }
      loadConfigText(content, sourceName);
    } catch (error) {
      console.error(error);
      toast(`导入失败：${error.message}`, 'error');
      setStatus('导入失败 / ERROR', 'error', 2200);
    }
  }

  function loadConfigText(text, sourceName = '') {
    let parsed;
    try {
      parsed = C.decodeConfigText(text);
    } catch (error) {
      throw new Error(error.message || '配置文本解析失败，文件可能已损坏。');
    }
    applyConfig(parsed);
    const shortName = sourceName ? sourceName.split(/[\\/]/).pop() : '配置文件';
    toast(`已导入 ${shortName} · 3 转子 · ${engine.plugboardPairs.length} 根插线`);
    setStatus('配置已导入 / LOADED', 'ready', 1500);
  }

  function applyConfig(raw, options = {}) {
    const checked = C.validateConfig(raw);
    if (!checked.ok) {
      throw new Error(checked.errors[0] || '配置无效。');
    }
    const config = checked.config;
    engine = new C.Enigma({
      rotors: config.rotors,
      reflector: config.reflector,
      plugboard: config.plugboard
    });
    state.rotors = config.rotors.map((rotor) => ({
      seed: rotor.seed,
      wiring: rotor.wiring.slice(),
      notch: rotor.notch,
      ring: rotor.ring,
      position: rotor.position
    }));
    state.reflector = {
      seed: config.reflector.seed,
      wiring: config.reflector.wiring.slice()
    };
    state.plugboardPairs = engine.plugboardPairs.map((pair) => pair.slice());
    state.selectedSocket = null;
    state.startPositions = engine.positions();
    state.startRings = engine.rotors.map((rotor) => rotor.ring);
    state.renderedPositions = [-1, -1, -1];

    if (options.clearMessage !== false) clearMessages();
    renderAllRotors(false);
    refreshReflectorUI();
    renderPlugboard();

    if (raw && raw.preferences) {
      if (typeof raw.preferences.soundEnabled === 'boolean') {
        setSoundEnabled(raw.preferences.soundEnabled, { announce: false });
      }
      if (Number.isFinite(Number(raw.preferences.volume))) {
        setVolume(Number(raw.preferences.volume));
      }
    }
    updateFooter();

    if (options.announce !== false) {
      setStatus('配置已载入 / READY', 'ready');
    }
  }

  function restoreDefaults() {
    if (!window.confirm('恢复默认配置会重置转子、反射器和接线板，并清空当前报文。继续吗？')) return;
    applyConfig(C.makeDefaultConfig(), { clearMessage: true, announce: false });
    toast('已恢复出厂默认配置');
    setStatus('默认配置 / READY', 'ready', 1200);
  }

  /* ---------------------------------------------------------------- */
  /* Sound                                                            */
  /* ---------------------------------------------------------------- */

  function setSoundEnabled(enabled, options = {}) {
    state.soundEnabled = !!enabled;
    els.soundBtn.classList.toggle('off', !state.soundEnabled);
    els.soundLabel.textContent = state.soundEnabled ? '电报音 开' : '电报音 关';
    els.soundIcon.textContent = state.soundEnabled ? '♪' : '♪';
    if (player) player.setEnabled(state.soundEnabled);
    if (!state.soundEnabled) {
      els.speakerBars.classList.remove('on');
      els.morseStatus.textContent = '电报静音';
    } else {
      els.morseStatus.textContent = '电报待机';
    }
    if (options.announce) {
      toast(state.soundEnabled ? '电报音已开启' : '电报音已关闭');
    }
  }

  function setVolume(value) {
    const v = Math.max(0, Math.min(100, Number(value) || 0));
    state.volume = v / 100;
    els.volume.value = String(v);
    els.volumeValue.textContent = String(Math.round(v));
    if (player) player.setVolume(state.volume);
  }

  /* ---------------------------------------------------------------- */
  /* Event wiring                                                     */
  /* ---------------------------------------------------------------- */

  function setupEvents() {
    els.exportBtn.addEventListener('click', () => toggleMenu(els.exportMenu, els.exportBtn));
    els.importBtn.addEventListener('click', () => toggleMenu(els.importMenu, els.importBtn));
    els.exportFileItem.addEventListener('click', () => {
      closeMenus();
      exportConfig();
    });
    els.exportTextItem.addEventListener('click', () => {
      closeMenus();
      showExportTextModal();
    });
    els.importFileItem.addEventListener('click', () => {
      closeMenus();
      importConfig();
    });
    els.importTextItem.addEventListener('click', () => {
      closeMenus();
      showImportTextModal();
    });
    document.addEventListener('click', (event) => {
      if (!event.target.closest || !event.target.closest('.menu-wrap')) closeMenus();
    });

    els.importFile.addEventListener('change', () => {
      const file = els.importFile.files && els.importFile.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          loadConfigText(String(reader.result || ''), file.name);
        } catch (error) {
          toast(`导入失败：${error.message}`, 'error');
          setStatus('导入失败 / ERROR', 'error', 2200);
        }
      };
      reader.onerror = () => toast('读取文件失败。', 'error');
      reader.readAsText(file, 'utf-8');
    });

    els.soundBtn.addEventListener('click', () => {
      setSoundEnabled(!state.soundEnabled, { announce: true });
    });
    els.volume.addEventListener('input', () => setVolume(els.volume.value));

    els.plainInput.addEventListener('input', handlePlainInput);
    els.plainInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Backspace' || event.isComposing) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const start = els.plainInput.selectionStart;
      const end = els.plainInput.selectionEnd;
      if (start !== end || start !== els.plainInput.value.length) return;
      if (!els.plainInput.value) return;
      event.preventDefault();
      handleBackspaceAtEnd();
    });

    els.clearInput.addEventListener('click', () => {
      cancelInputQueue();
      clearUndoHistory();
      els.plainInput.value = '';
      state.lastInputNorm = '';
      updateCharCount();
      els.plainInput.focus();
    });
    els.clearOutput.addEventListener('click', () => {
      cancelInputQueue();
      clearUndoHistory();
      els.cipherOutput.value = '';
      state.currentCipher = null;
      els.lampReadout.textContent = '–';
      els.machineTape.textContent = '';
      lampEls.forEach((lamp) => lamp.classList.remove('active'));
      els.morseSymbol.textContent = '–';
      els.morseCode.textContent = '· − ·';
      els.morseStatus.textContent = state.soundEnabled ? '电报待机' : '电报静音';
    });
    els.resetRotors.addEventListener('click', resetRotors);
    if (els.restoreDefault) els.restoreDefault.addEventListener('click', restoreDefaults);

    els.copyBtn.addEventListener('click', async (event) => {
      event.preventDefault();
      const text = els.cipherOutput.value;
      if (!text) {
        toast('没有可复制的输出内容。');
        return;
      }
      try {
        await navigator.clipboard.writeText(text);
        toast('输出内容已复制到剪贴板');
      } catch (error) {
        els.cipherOutput.focus();
        els.cipherOutput.select();
        try {
          document.execCommand('copy');
          toast('输出内容已复制到剪贴板');
        } catch (fallbackError) {
          toast('复制失败，请手动选择输出内容。', 'error');
        }
      }
    });

    els.clearPlug.addEventListener('click', clearPlugboard);
    els.randomPlug.addEventListener('click', randomizePlugboard);
    els.randomRotorState.addEventListener('click', randomizeRotorStates);
    els.helpBtn.addEventListener('click', showHelpModal);

    els.modalClose.addEventListener('click', closeModal);
    els.modal.addEventListener('click', (event) => {
      if (event.target.dataset.closeModal === 'true') closeModal();
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        closeMenus();
        if (!els.modal.hidden) closeModal();
        if (state.selectedSocket !== null) {
          state.selectedSocket = null;
          renderPlugboard();
        }
        return;
      }
      if (!els.modal.hidden) return;
      const target = event.target;
      if (target && target.closest && target.closest('input, textarea, select, [contenteditable="true"]')) {
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const symbol = eventToSymbol(event);
      if (!symbol || !engine) return;
      event.preventDefault();
      appendPlaintext(symbol);
      enqueueInputSymbols([symbol], { paced: false, source: 'physical' });
    });

    window.addEventListener('resize', () => {
      readReelHeight();
      for (let i = 0; i < 3; i++) renderRotor(i, false);
      drawCables();
    });

    if (window.ResizeObserver) {
      const observer = new ResizeObserver(() => drawCables());
      observer.observe(els.plugboardWrap);
    }
  }

  function eventToSymbol(event) {
    if (event.key === ' ') return ' ';
    if (typeof event.key !== 'string' || event.key.length !== 1) return null;
    const code = event.key.charCodeAt(0);
    if (code < 0x20 || code > 0x7e) return null;
    const upper = event.key.toUpperCase();
    return C.SYMBOL_INDEX.has(upper) ? upper : null;
  }

  /* ---------------------------------------------------------------- */
  /* Boot                                                             */
  /* ---------------------------------------------------------------- */

  function init() {
    els.app = document.querySelector('.app');
    els.machine = document.querySelector('.machine');
    els.statusLed = $('statusLed');
    els.statusText = $('statusText');
    els.exportBtn = $('exportBtn');
    els.exportMenu = $('exportMenu');
    els.exportFileItem = $('exportFileItem');
    els.exportTextItem = $('exportTextItem');
    els.importBtn = $('importBtn');
    els.importMenu = $('importMenu');
    els.importFileItem = $('importFileItem');
    els.importTextItem = $('importTextItem');
    els.importFile = $('importFile');
    els.soundBtn = $('soundBtn');
    els.soundLabel = $('soundLabel');
    els.soundIcon = $('soundIcon');
    els.rotorBank = $('rotorBank');
    els.lampboard = $('lampboard');
    els.lampReadout = $('lampReadout');
    els.machineTape = $('machineTape');
    els.keyboard = $('keyboard');
    els.plugboardWrap = $('plugboardWrap');
    els.plugboard = $('plugboard');
    els.cableLayer = $('cableLayer');
    els.plugCount = $('plugCount');
    els.plugHint = $('plugHint');
    els.clearPlug = $('clearPlug');
    els.randomPlug = $('randomPlug');
    els.randomRotorState = $('randomRotorState');
    els.plainInput = $('plainInput');
    els.cipherOutput = $('cipherOutput');
    els.charCount = $('charCount');
    els.helpBtn = $('helpBtn');
    els.copyBtn = $('copyBtn');
    els.clearInput = $('clearInput');
    els.clearOutput = $('clearOutput');
    els.resetRotors = $('resetRotors');
    els.restoreDefault = $('restoreDefault');
    els.volume = $('volume');
    els.volumeValue = $('volumeValue');
    els.morseSymbol = $('morseSymbol');
    els.morseCode = $('morseCode');
    els.morseStatus = $('morseStatus');
    els.speakerBars = $('speakerBars');
    els.queueStatus = $('queueStatus');
    els.modal = $('modal');
    els.modalTitle = $('modalTitle');
    els.modalBody = $('modalBody');
    els.modalClose = $('modalClose');
    els.toast = $('toast');
    els.footerConfig = $('footerConfig');
    els.footerPositions = $('footerPositions');
    els.footerVersion = $('footerVersion');

    readReelHeight();
    buildRotorBank();
    buildLampboard();
    buildKeyboard();
    buildPlugboard();

    player = new window.MorsePlayer({
      unit: 0.058,
      frequency: 680,
      volume: state.volume,
      enabled: state.soundEnabled,
      onTone(active) {
        els.speakerBars.classList.toggle('on', !!active);
        els.morseSymbol.classList.toggle('sounding', !!active);
        if (active) {
          els.morseStatus.textContent = '发报中…';
        } else if (state.soundEnabled) {
          els.morseStatus.textContent = player.queue.length ? '发报中…' : '电报待机';
        }
      },
      onCharacter(symbol, code) {
        els.morseSymbol.textContent = symbolLabel(symbol);
        els.morseCode.textContent = formatMorse(code);
        els.morseStatus.textContent = symbol === ' ' ? '词间间隔' : '发报中…';
      },
      onQueue(length) {
        els.queueStatus.textContent = `队列 ${length}`;
      },
      onIdle() {
        els.speakerBars.classList.remove('on');
        els.morseSymbol.classList.remove('sounding');
        if (state.soundEnabled) els.morseStatus.textContent = '电报待机';
        els.queueStatus.textContent = '队列 0';
      }
    });

    setVolume(55);
    setSoundEnabled(true, { announce: false });

    const defaults = C.makeDefaultConfig();
    applyConfig(defaults, { clearMessage: true, announce: false });
    setupEvents();
    updateFooter();
    setStatus('待机 / READY', 'ready');

    if (window.enigmaAPI && window.enigmaAPI.getVersion) {
      window.enigmaAPI.getVersion().then((version) => {
        if (version) els.footerVersion.textContent = `Enigma M56 · v${version}`;
      }).catch(() => {});
    } else {
      els.footerVersion.textContent = 'Enigma M56 · v1.0.0';
    }

    window.__enigmaTest = {
      press: (symbol) => pressSymbol(symbol, { source: 'test' }),
      typeText: (text) => {
        els.plainInput.value = String(text);
        handlePlainInput(null);
      },
      getState: () => ({
        positions: engine.positions(),
        ciphertext: els.cipherOutput.value,
        plaintext: els.plainInput.value,
        plugboard: engine.plugboardPairs.map((pair) => pair.slice()),
        rotors: engine.rotors.map((rotor) => ({
          seed: state.rotors[engine.rotors.indexOf(rotor)].seed,
          wiring: rotor.wiring.slice(),
          notch: rotor.notch,
          ring: rotor.ring,
          position: rotor.position
        })),
        reflector: { seed: state.reflector.seed, wiring: engine.reflector.slice() },
        activeLamp: state.currentCipher
      }),
      exportJSON: () => JSON.stringify(currentConfigObject(), null, 2),
      importJSON: (json) => applyConfig(JSON.parse(json), { clearMessage: true, announce: false }),
      exportNative: exportConfig,
      importNative: importConfig,
      connect: (a, b) => connectSockets(a, b),
      clear: clearMessages
    };

    window.__enigmaConfigTest = async function configTest() {
      applyConfig(C.makeDefaultConfig(), { clearMessage: true, announce: false });
      connectSockets(0, 12);
      connectSockets(1, 25);
      rotorEls[0].seed.value = '987654';
      applyRotorSeed(0);
      rotorEls[2].ring.value = '7';
      rotorEls[2].ring.dispatchEvent(new Event('change', { bubbles: true }));
      rotorEls[2].pos.value = '33';
      rotorEls[2].pos.dispatchEvent(new Event('change', { bubbles: true }));
      pressSymbol('A');
      pressSymbol('B');

      const expected = currentConfigObject();
      const waitFor = async (predicate, timeout = 5000) => {
        const start = Date.now();
        while (Date.now() - start < timeout) {
          if (predicate()) return true;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        return false;
      };

      els.toast.className = 'toast';
      els.toast.textContent = '';
      els.exportBtn.click();
      els.exportFileItem.click();
      const exported = await waitFor(() => els.toast.textContent.includes('配置文本已导出'));
      if (!exported) throw new Error('导出配置按钮没有完成导出。');

      applyConfig(C.makeDefaultConfig(), { clearMessage: true, announce: false });
      const changedBeforeImport = JSON.stringify(currentConfigObject().rotors) !== JSON.stringify(expected.rotors);
      els.toast.className = 'toast';
      els.toast.textContent = '';
      els.importBtn.click();
      els.importFileItem.click();
      const imported = await waitFor(() => els.toast.textContent.startsWith('已导入'));
      if (!imported) throw new Error('导入配置按钮没有完成导入。');
      const after = currentConfigObject();

      const comparable = (cfg) => JSON.stringify({
        rotors: cfg.rotors.map((r) => ({
          seed: r.seed, wiring: r.wiring, notch: r.notch, ring: r.ring, position: r.position
        })),
        reflector: cfg.reflector,
        plugboard: cfg.plugboard
      });
      const ok = changedBeforeImport
        && comparable(expected) === comparable(after)
        && els.cipherOutput.value === ''
        && !!window.enigmaAPI;
      return {
        ok,
        changedBeforeImport,
        bridge: !!window.enigmaAPI,
        expected: {
          plugboard: expected.plugboard,
          rotors: expected.rotors.map((r) => ({
            seed: r.seed, notch: r.notch, ring: r.ring, position: r.position
          })),
          reflectorSeed: expected.reflector.seed
        },
        after: {
          plugboard: after.plugboard,
          rotors: after.rotors.map((r) => ({
            seed: r.seed, notch: r.notch, ring: r.ring, position: r.position
          })),
          reflectorSeed: after.reflector.seed
        }
      };
    };

    window.__enigmaSelfTest = async function selfTest() {
      const checks = [];
      const check = (name, ok, detail = '') => checks.push({ name, ok: !!ok, detail });
      const count = (selector) => document.querySelectorAll(selector).length;

      applyConfig(C.makeDefaultConfig(), { clearMessage: true, announce: false });
      setSoundEnabled(true, { announce: false });
      setVolume(55);

      check('56 keys rendered', count('.key') === 56, String(count('.key')));
      check('56 lamps rendered', count('.lamp') === 56, String(count('.lamp')));
      check('56 plugboard sockets rendered', count('.plug-socket') === 56, String(count('.plug-socket')));
      check('all symbols have Morse patterns', C.SYMBOLS.every((s) => s === ' ' || C.MORSE[s]), '');
      check('preload bridge available', !!window.enigmaAPI && typeof window.enigmaAPI.saveConfig === 'function', '');

      const waitFor = async (predicate, timeout = 2500) => {
        const start = Date.now();
        while (Date.now() - start < timeout) {
          if (predicate()) return true;
          await new Promise((resolve) => setTimeout(resolve, 40));
        }
        return false;
      };

      // Every interaction below goes through the real DOM event listeners.
      // This guards against forgetting to wire up setupEvents().
      clearMessages();
      els.plainInput.value = 'H';
      els.plainInput.dispatchEvent(new Event('input', { bubbles: true }));
      check('typing in the input box produces output', els.cipherOutput.value.length === 1,
        `output=${els.cipherOutput.value}`);
      const firstCipher = els.cipherOutput.value;

      keyEls.get('Z').click();
      check('clicking an Enigma key appends one output char', els.cipherOutput.value.length === 2,
        `output=${els.cipherOutput.value}`);
      check('clicking an Enigma key also appends to the input box', els.plainInput.value.endsWith('Z'), els.plainInput.value);

      els.plainInput.value = 'HZX';
      els.plainInput.dispatchEvent(new Event('input', { bubbles: true }));
      check('editing the input box processes only the added char', els.cipherOutput.value.length === 3,
        `output=${els.cipherOutput.value}`);
      check('output changes while typing', firstCipher !== els.cipherOutput.value, '');

      const pacedGearStart = state.gearAngles[2];
      clearMessages();
      els.plainInput.value = 'ABC';
      els.plainInput.dispatchEvent(new Event('input', { bubbles: true }));
      check('pasted text starts with only the first machine step', els.cipherOutput.value.length === 1,
        `output=${els.cipherOutput.value}`);
      const pasteFinished = await waitFor(
        () => els.cipherOutput.value.length === 3 && !state.actionBusy && state.actionQueue.length === 0,
        9000
      );
      check('pasted text runs step by step', pasteFinished, `output=${els.cipherOutput.value}`);
      check('paste queue drains after the last character', !state.actionBusy && state.actionQueue.length === 0,
        `busy=${state.actionBusy}, queue=${state.actionQueue.length}`);
      check('rotor gear advances while text is processed', state.gearAngles[2] !== pacedGearStart,
        `${pacedGearStart} -> ${state.gearAngles[2]}`);

      els.toast.className = 'toast';
      els.toast.textContent = '';
      els.copyBtn.click();
      const copied = await waitFor(() => els.toast.textContent.includes('已复制'));
      check('copy output button works', copied, els.toast.textContent);

      const configText = C.encodeConfigText(currentConfigObject());
      check('config text is pure Base64',
        /^[A-Za-z0-9+/]+={0,2}$/.test(configText) && !configText.includes('{'), `${configText.length} chars`);

      els.exportBtn.click();
      check('export dropdown opens', !els.exportMenu.hidden, '');
      els.exportTextItem.click();
      const exportTextarea = els.modalBody.querySelector('.config-text');
      check('export text modal shows Base64',
        !els.modal.hidden && !!exportTextarea
          && /^[A-Za-z0-9+/]+={0,2}$/.test(exportTextarea.value)
          && exportTextarea.value.length > 100,
        exportTextarea ? `${exportTextarea.value.length} chars` : 'no textarea');
      const modalCopy = Array.from(els.modalBody.querySelectorAll('button'))
        .find((button) => button.textContent === '复制文本');
      els.toast.className = 'toast';
      els.toast.textContent = '';
      modalCopy.click();
      const modalCopied = await waitFor(() => els.toast.textContent.includes('已复制'));
      check('copy from export text modal works', modalCopied, els.toast.textContent);
      els.modalClose.click();
      check('export text modal closes', els.modal.hidden, '');

      els.importBtn.click();
      check('import dropdown opens', !els.importMenu.hidden, '');
      els.importTextItem.click();
      const importTextarea = els.modalBody.querySelector('.config-text');
      check('import text modal opens', !els.modal.hidden && !!importTextarea, '');
      importTextarea.value = configText;
      const applyImport = Array.from(els.modalBody.querySelectorAll('button'))
        .find((button) => button.textContent === '导入');
      applyImport.click();
      check('text import applies the configuration', els.modal.hidden && !!engine,
        els.modal.hidden ? 'applied' : 'modal still open');

      applyConfig(C.makeDefaultConfig(), { clearMessage: true, announce: false });
      for (const letter of ['A', 'B', 'C']) {
        els.plainInput.value += letter;
        els.plainInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      const gearBeforeBackspace = state.gearAngles[2];
      const positionBeforeBackspace = engine.positions()[2];
      const pressBackspace = () => {
        els.plainInput.focus();
        const end = els.plainInput.value.length;
        els.plainInput.setSelectionRange(end, end);
        els.plainInput.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Backspace', bubbles: true, cancelable: true
        }));
      };
      pressBackspace();
      check('backspace removes the last input character', els.plainInput.value === 'AB', els.plainInput.value);
      check('backspace removes the last output character', els.cipherOutput.value.length === 2, els.cipherOutput.value);
      check('backspace backs the rotor up one step', engine.positions()[2] === C.mod(positionBeforeBackspace - 1),
        `${positionBeforeBackspace} -> ${engine.positions()[2]}`);
      check('backspace turns the gear backwards', state.gearAngles[2] === gearBeforeBackspace - GEAR_STEP,
        `${gearBeforeBackspace} -> ${state.gearAngles[2]}`);
      pressBackspace();
      pressBackspace();
      check('backspace can restore the initial rotor state',
        els.plainInput.value === '' && els.cipherOutput.value === ''
          && engine.positions().join(',') === state.startPositions.join(','),
        `${els.plainInput.value}/${els.cipherOutput.value}/${engine.positions().join(',')}`);

      clearMessages();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'B', bubbles: true }));
      check('physical keyboard key is processed', els.cipherOutput.value.length === 1, els.cipherOutput.value);
      check('physical keyboard key appears in the input box', els.plainInput.value.endsWith('B'), els.plainInput.value);

      els.clearOutput.click();
      check('clear output button works', els.cipherOutput.value === '' && els.lampReadout.textContent === '–', els.cipherOutput.value);
      els.clearInput.click();
      check('clear input button works', els.plainInput.value === '', els.plainInput.value);

      els.volume.value = '33';
      els.volume.dispatchEvent(new Event('input', { bubbles: true }));
      check('volume slider is wired', els.volumeValue.textContent === '33' && Math.abs(player.volume - 0.33) < 0.001,
        `${els.volumeValue.textContent}/${player.volume}`);
      setVolume(55);

      applyConfig(C.makeDefaultConfig(), { clearMessage: true, announce: false });
      const wheelBefore = engine.positions()[0];
      const wheelAngleBefore = state.gearAngles[0];
      rotorEls[0].windowEl.dispatchEvent(new WheelEvent('wheel', {
        deltaY: -100, bubbles: true, cancelable: true
      }));
      check('mouse wheel turns the rotor', engine.positions()[0] === C.mod(wheelBefore + 1),
        `${wheelBefore} -> ${engine.positions()[0]}`);
      check('mouse wheel also turns the gear', state.gearAngles[0] !== wheelAngleBefore,
        `${wheelAngleBefore} -> ${state.gearAngles[0]}`);
      els.resetRotors.click();
      check('reset returns to the wheel-adjusted position', engine.positions()[0] === C.mod(wheelBefore + 1),
        `${wheelBefore} -> ${engine.positions()[0]}`);

      applyConfig(C.makeDefaultConfig(), { clearMessage: true, announce: false });
      const stateBeforeRandom = JSON.stringify({
        rings: engine.rotors.map((rotor) => rotor.ring),
        positions: engine.positions()
      });
      els.randomRotorState.click();
      const stateAfterRandom = JSON.stringify({
        rings: engine.rotors.map((rotor) => rotor.ring),
        positions: engine.positions()
      });
      check('random rotor state button changes rings/positions', stateBeforeRandom !== stateAfterRandom, stateAfterRandom);
      check('random rotor state becomes the new start state',
        engine.positions().join(',') === state.startPositions.join(',')
          && engine.rotors.map((rotor) => rotor.ring).join(',') === state.startRings.join(','),
        `${state.startPositions.join(',')} / ${state.startRings.join(',')}`);

      applyConfig(C.makeDefaultConfig(), { clearMessage: true, announce: false });
      connectSockets(0, 12);
      check('manual plugboard pair created', engine.plugboardPairs.some((p) => p[0] === 0 && p[1] === 12),
        JSON.stringify(engine.plugboardPairs));
      els.clearPlug.click();
      check('clear plugboard button works', engine.plugboardPairs.length === 0, String(engine.plugboardPairs.length));
      els.randomPlug.click();
      const randomPairs = engine.plugboardPairs;
      const randomSocketIds = randomPairs.flat();
      check('random plugboard button adds 6-13 valid cables',
        randomPairs.length >= 6 && randomPairs.length <= 13
          && new Set(randomSocketIds).size === randomSocketIds.length
          && randomSocketIds.every((id) => id >= 0 && id < C.N),
        `${randomPairs.length} cables`);
      els.clearPlug.click();
      connectSockets(0, 12);

      rotorEls[2].pos.value = '20';
      rotorEls[2].pos.dispatchEvent(new Event('change', { bubbles: true }));
      rotorEls[2].ring.value = '30';
      rotorEls[2].ring.dispatchEvent(new Event('change', { bubbles: true }));
      keyEls.get('A').click();
      const advancedPosition = engine.rotors[2].position;
      els.resetRotors.click();
      check('reset returns to the manually set rotor baseline',
        advancedPosition === 21
          && engine.positions()[2] === 20
          && engine.rotors[2].ring === 30
          && engine.positions().join(',') === state.startPositions.join(',')
          && engine.rotors[2].ring === state.startRings[2],
        `${advancedPosition} -> ${engine.positions().join(',')}/${engine.rotors[2].ring}`);

      const generated = C.generateRotor('424242');
      rotorEls[0].seed.value = '424242';
      applyRotorSeed(0);
      check('seed regenerates rotor wiring', JSON.stringify(engine.rotors[0].wiring) === JSON.stringify(generated.wiring), '');
      check('seed regenerates rotor notch', engine.rotors[0].notch === generated.notch, String(engine.rotors[0].notch));

      rotorEls[0].ring.value = '10';
      rotorEls[0].ring.dispatchEvent(new Event('change', { bubbles: true }));
      rotorEls[0].pos.value = '20';
      rotorEls[0].pos.dispatchEvent(new Event('change', { bubbles: true }));
      check('ring setting applies', engine.rotors[0].ring === 10, String(engine.rotors[0].ring));
      check('rotor position applies', engine.rotors[0].position === 20, String(engine.rotors[0].position));

      const cfg = currentConfigObject();
      const beforePositions = engine.positions();
      const beforeWiring = engine.rotors[0].wiring.slice();
      const json = JSON.stringify(cfg);
      const validation = C.validateConfig(JSON.parse(json));
      check('exported config validates', validation.ok, validation.errors.join('; '));
      window.__enigmaTest.importJSON(json);
      check('config import restores positions', JSON.stringify(engine.positions()) === JSON.stringify(beforePositions), '');
      check('config import restores wiring', JSON.stringify(engine.rotors[0].wiring) === JSON.stringify(beforeWiring), '');
      check('config import restores plugboard', engine.plugboardPairs.length === 1, String(engine.plugboardPairs.length));
      check('config export contains preferences', !!cfg.preferences && typeof cfg.preferences.soundEnabled === 'boolean', '');

      openRotorWiring(1);
      check('rotor wiring table opens with 56 mappings',
        !els.modal.hidden && count('.wire-cell') === 56, String(count('.wire-cell')));
      els.modalClose.click();
      check('modal close button works', els.modal.hidden, '');
      openReflectorWiring();
      check('reflector wiring table opens with 56 mappings',
        !els.modal.hidden && count('.wire-cell') === 56, String(count('.wire-cell')));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      check('Escape closes the wiring modal', els.modal.hidden, '');

      els.helpBtn.click();
      check('help button opens the usage guide',
        !els.modal.hidden
          && els.modalTitle.textContent.includes('使用说明')
          && els.modalBody.textContent.includes('必须完全一致'),
        els.modalTitle.textContent);
      const helpClose = document.getElementById('helpCloseBtn');
      helpClose.click();
      check('usage guide closes with its button', els.modal.hidden, '');

      els.soundBtn.click();
      check('sound toggle button turns sound off', els.soundLabel.textContent === '电报音 关', els.soundLabel.textContent);
      els.soundBtn.click();
      check('sound toggle button turns sound on', els.soundLabel.textContent === '电报音 开', els.soundLabel.textContent);

      try {
        const version = window.enigmaAPI && window.enigmaAPI.getVersion
          ? await window.enigmaAPI.getVersion()
          : 'n/a';
        check('app version bridge responds', version === '1.0.0', String(version));
      } catch (error) {
        check('app version bridge responds', false, String(error.message));
      }

      applyConfig(C.makeDefaultConfig(), { clearMessage: true, announce: false });
      setSoundEnabled(true, { announce: false });
      setVolume(55);

      return {
        passed: checks.filter((c) => c.ok).length,
        total: checks.length,
        checks
      };
    };

    window.__enigmaSmoke = async function smoke() {
      const selfTest = await window.__enigmaSelfTest();
      clearMessages();
      connectSockets(0, 12);
      connectSockets(1, 32);
      connectSockets(5, 47);
      const demoText = 'HALLO WELT 1930?';
      els.plainInput.value = demoText;
      state.lastInputNorm = C.normalizeText(demoText);
      // Populate the screenshot in one go; the visible sequential paste
      // behaviour is covered by the self-test above.
      for (const symbol of demoText) {
        pressSymbol(symbol, { appendInput: false, source: 'smoke' });
      }
      updateCharCount();
      await new Promise((resolve) => setTimeout(resolve, 500));
      const stateSnapshot = window.__enigmaTest.getState();
      const json = window.__enigmaTest.exportJSON();
      const roundTrip = JSON.parse(json);
      const validation = C.validateConfig(roundTrip);
      return {
        errors: window.__errors || [],
        selfTest,
        positions: stateSnapshot.positions,
        ciphertext: stateSnapshot.ciphertext,
        activeLamp: stateSnapshot.activeLamp,
        plugboard: stateSnapshot.plugboard,
        configValid: validation.ok,
        configErrors: validation.errors,
        queue: player ? player.queue.length : 0,
        audioState: player && player._ctx ? player._ctx.state : 'not-created',
        debug: {
          reelHeight,
          cssReelHeight: getComputedStyle(document.documentElement).getPropertyValue('--reel-h'),
          transforms: rotorEls.slice(0, 3).map((r) => r.reel.style.transform),
          reelItemHeights: rotorEls.slice(0, 3).map((r) => {
            const item = r.reel.querySelector('.reel-item');
            return item ? item.getBoundingClientRect().height : null;
          }),
          windowHeights: rotorEls.slice(0, 3).map((r) => r.card.querySelector('.rotor-window').getBoundingClientRect().height),
          renderedPositions: state.renderedPositions.slice()
        }
      };
    };
  }

  window.__errors = [];
  window.addEventListener('error', (event) => {
    window.__errors.push(String(event.message || event.error || 'unknown error'));
  });
  window.addEventListener('unhandledrejection', (event) => {
    window.__errors.push(String(event.reason && event.reason.message ? event.reason.message : event.reason));
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
