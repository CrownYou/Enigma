/*
 * Morse telegraph player for Enigma M56.
 * Queues the ciphertext and plays each symbol as a clean 680 Hz tone while
 * reporting tone/character events for the on-screen telegraph display.
 */
(function () {
  'use strict';

  class MorsePlayer {
    constructor(options = {}) {
      this.unit = options.unit || 0.058;
      this.frequency = options.frequency || 680;
      this.volume = options.volume === undefined ? 0.55 : options.volume;
      this.enabled = options.enabled !== false;
      this.onTone = options.onTone || null;
      this.onCharacter = options.onCharacter || null;
      this.onQueue = options.onQueue || null;
      this.onIdle = options.onIdle || null;

      this.queue = [];
      this.playing = false;
      this._token = 0;
      this._ctx = null;
      this._master = null;
      this._timer = null;
      this._sleepResolve = null;
      this._idleWaiters = [];
      this.maxQueue = 160;
    }

    setEnabled(enabled) {
      this.enabled = !!enabled;
      if (!this.enabled) this.stop();
    }

    setVolume(volume) {
      this.volume = Math.max(0, Math.min(1, Number(volume) || 0));
      if (this._master && this._ctx) {
        this._master.gain.setTargetAtTime(this.volume * 0.7, this._ctx.currentTime, 0.02);
      }
    }

    codeFor(symbol) {
      const core = window.EnigmaCore;
      return core && core.MORSE ? (core.MORSE[symbol] || '') : '';
    }

    queueText(text) {
      for (const symbol of String(text || '')) {
        this.queue.push(symbol);
      }
      if (this.queue.length > this.maxQueue) {
        this.queue.splice(0, this.queue.length - this.maxQueue);
      }
      this._notifyQueue();
      if (this.enabled && !this.playing) this._pump();
    }

    queueSymbol(symbol) {
      this.queueText(symbol);
    }

    /** Approximate time this player needs for one symbol, in milliseconds. */
    durationFor(symbol) {
      if (symbol === ' ') return this.unit * 7 * 1000;
      const code = this.codeFor(symbol);
      if (!code) return this.unit * 1000;
      let units = 2; // extra units completing the inter-character gap
      for (const tone of code) {
        units += (tone === '-' ? 3 : 1) + 1;
      }
      return units * this.unit * 1000;
    }

    /**
     * Resolves when the current playback queue has drained (or after a timeout).
     * Used by the machine's paced paste mode so every rotor step starts after
     * the previous output character has finished sounding.
     */
    waitUntilIdle(timeoutMs = 6000) {
      if (!this.playing && this.queue.length === 0) return Promise.resolve();
      return new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          this._idleWaiters = this._idleWaiters.filter((waiter) => waiter !== finish);
          resolve();
        };
        const timer = setTimeout(finish, timeoutMs);
        this._idleWaiters.push(finish);
      });
    }

    _finishIdle() {
      if (this.onIdle) this.onIdle();
      const waiters = this._idleWaiters.slice();
      this._idleWaiters = [];
      for (const waiter of waiters) waiter();
    }

    stop() {
      this._token++;
      this.queue = [];
      this.playing = false;
      if (this._timer) {
        clearTimeout(this._timer);
        this._timer = null;
      }
      if (this._sleepResolve) {
        const resolve = this._sleepResolve;
        this._sleepResolve = null;
        resolve();
      }
      if (this.onTone) this.onTone(false, null, '');
      this._notifyQueue();
      this._finishIdle();
    }

    _notifyQueue() {
      if (this.onQueue) this.onQueue(this.queue.length, this.playing);
    }

    _ensureContext() {
      if (this._ctx) return this._ctx;
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      try {
        this._ctx = new Ctx();
        this._master = this._ctx.createGain();
        this._master.gain.value = this.volume * 0.7;
        this._master.connect(this._ctx.destination);
        return this._ctx;
      } catch (error) {
        this._ctx = null;
        return null;
      }
    }

    _sleep(ms) {
      return new Promise((resolve) => {
        this._sleepResolve = resolve;
        this._timer = setTimeout(() => {
          this._timer = null;
          this._sleepResolve = null;
          resolve();
        }, ms);
      });
    }

    _beep(duration) {
      const ctx = this._ensureContext();
      if (!ctx || !this._master) return;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      const now = ctx.currentTime + 0.005;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const filter = ctx.createBiquadFilter();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(this.frequency, now);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2600, now);
      filter.Q.setValueAtTime(0.7, now);

      const peak = 0.95;
      const end = now + Math.max(0.035, duration);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(peak, now + 0.006);
      gain.gain.setValueAtTime(peak, Math.max(now + 0.007, end - 0.012));
      gain.gain.exponentialRampToValueAtTime(0.0001, end);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this._master);
      osc.start(now);
      osc.stop(end + 0.025);
    }

    async _pump() {
      if (!this.enabled) {
        this._notifyQueue();
        return;
      }
      const token = ++this._token;
      this.playing = true;
      this._notifyQueue();

      while (this.queue.length && token === this._token && this.enabled) {
        const symbol = this.queue.shift();
        this._notifyQueue();

        if (symbol === ' ') {
          if (this.onCharacter) this.onCharacter(symbol, '');
          if (this.onTone) this.onTone(false, symbol, '');
          await this._sleep(this.unit * 7 * 1000);
          continue;
        }

        const code = this.codeFor(symbol);
        if (this.onCharacter) this.onCharacter(symbol, code);

        for (let i = 0; i < code.length; i++) {
          if (token !== this._token || !this.enabled) return;
          const dash = code[i] === '-';
          const toneSeconds = this.unit * (dash ? 3 : 1);
          if (this.onTone) this.onTone(true, symbol, code);
          this._beep(toneSeconds);
          await this._sleep(toneSeconds * 1000);
          if (token !== this._token) return;
          if (this.onTone) this.onTone(false, symbol, code);
          await this._sleep(this.unit * 1000);
        }
        // Two extra units complete the three-unit gap between characters.
        await this._sleep(this.unit * 2 * 1000);
      }

      if (token === this._token) {
        this.playing = false;
        this._notifyQueue();
        this._finishIdle();
      }
    }
  }

  window.MorsePlayer = MorsePlayer;
})();
