// ============================================================================
// 《模了个型 · MODEL A MODEL》 — Catchy Original Web Audio BGM & Tactile SFX
// Zero-leak audio graph (auto-disconnect nodes, visibility pause, rate-limited)
// ============================================================================

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = localStorage.getItem('mam_muted') === '1';
    this.bgmRunning = false;
    this.bgmTimer = null;
    this.stepIdx = 0;
    this.tension = false;
    this.masterGain = null;
    this.lastPickMs = 0;
    this.pageHidden = false;

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        this.pageHidden = document.hidden;
        if (!this.ctx) return;
        if (document.hidden) {
          this.ctx.suspend().catch(() => {});
        } else if (!this.muted && this.bgmRunning) {
          this.ctx.resume().catch(() => {});
        }
      });
    }
  }

  ensureContext() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.72;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended' && !this.pageHidden) {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setMuted(muted) {
    this.muted = !!muted;
    localStorage.setItem('mam_muted', this.muted ? '1' : '0');
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.72, this.ctx.currentTime, 0.02);
    }
    if (!this.muted && this.bgmRunning && !this.bgmTimer) {
      this.scheduleNextBeat();
    }
  }

  toggleMute() {
    this.setMuted(!this.muted);
    if (!this.muted) {
      this.ensureContext();
      this.playPick();
    }
    return this.muted;
  }

  setTension(isHigh) {
    this.tension = !!isHigh;
  }

  startBgm() {
    if (this.bgmRunning) return;
    this.bgmRunning = true;
    this.ensureContext();
    this.scheduleNextBeat();
  }

  stopBgm() {
    this.bgmRunning = false;
    if (this.bgmTimer) {
      clearTimeout(this.bgmTimer);
      this.bgmTimer = null;
    }
  }

  scheduleNextBeat() {
    if (!this.bgmRunning) return;
    const stepMs = this.tension ? 215 : 242;
    this.bgmTimer = setTimeout(() => {
      this.bgmTimer = null;
      if (!this.bgmRunning) return;
      if (!this.muted && !this.pageHidden && this.ctx && this.ctx.state === 'running') {
        this.playBgmStep(this.stepIdx);
      }
      this.stepIdx = (this.stepIdx + 1) % 32;
      this.scheduleNextBeat();
    }, stepMs);
  }

  playBgmStep(step) {
    const t = this.ctx.currentTime;
    const melody = [
      72, 0, 76, 79, 81, 0, 79, 76,
      74, 0, 76, 74, 72, 0, 69, 0,
      72, 0, 76, 79, 84, 0, 81, 79,
      76, 79, 74, 72, 74, 0, 0, 0,
    ];
    const bass = [
      48, 0, 55, 0, 52, 0, 55, 0,
      50, 0, 57, 0, 48, 0, 55, 0,
      53, 0, 57, 0, 52, 0, 55, 0,
      50, 0, 55, 0, 48, 0, 55, 0,
    ];

    const mNote = melody[step];
    if (mNote) {
      const freq = 440 * Math.pow(2, (mNote - 69) / 12);
      this.tone(freq, 'triangle', t, 0.14, 0.085, freq * 1.003);
      this.tone(freq * 2, 'sine', t, 0.055, 0.025);
    }

    const bNote = bass[step];
    if (bNote) {
      const freq = 440 * Math.pow(2, (bNote - 69) / 12);
      this.tone(freq, 'sine', t, 0.17, 0.075);
    }

    if (step % 2 === 1) {
      this.tone(step % 4 === 3 ? 1120 : 880, 'sine', t, 0.025, 0.018);
    }
  }

  tone(freq, type, startTime, dur, gainPeak, endFreq = null) {
    if (!this.ctx || !this.masterGain || this.pageHidden) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + dur);
    }
    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.linearRampToValueAtTime(gainPeak, startTime + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.onended = () => {
      try {
        osc.disconnect();
        g.disconnect();
      } catch {
        // already disconnected
      }
    };
    osc.start(startTime);
    osc.stop(startTime + dur + 0.02);
  }

  playPick() {
    if (this.muted || this.pageHidden) return;
    const now = performance.now();
    if (now - this.lastPickMs < 35) return; // debounce audio overlap during ultra-fast taps
    this.lastPickMs = now;

    const ctx = this.ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(520, 'triangle', t, 0.065, 0.22, 820);
    this.tone(1280, 'sine', t, 0.032, 0.09, 900);
  }

  playMatch(combo = 1) {
    if (this.muted || this.pageHidden) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    const semitoneBoost = Math.min(combo - 1, 7) * 1.5;
    const mult = Math.pow(2, semitoneBoost / 12);
    const notes = [523.25 * mult, 659.25 * mult, 783.99 * mult, 1046.5 * mult];
    notes.forEach((f, idx) => {
      this.tone(f, 'triangle', t + idx * 0.045, 0.16, 0.18);
      this.tone(f * 2, 'sine', t + idx * 0.045, 0.08, 0.05);
    });
  }

  playTool() {
    if (this.muted || this.pageHidden) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(440, 'sine', t, 0.12, 0.16, 880);
    this.tone(660, 'triangle', t + 0.05, 0.14, 0.14, 1320);
  }

  playShuffle() {
    if (this.muted || this.pageHidden) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    for (let i = 0; i < 6; i++) {
      this.tone(360 + i * 95, 'triangle', t + i * 0.04, 0.05, 0.12, 540 + i * 90);
    }
  }

  playDanger() {
    if (this.muted || this.pageHidden) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(190, 'sawtooth', t, 0.09, 0.09, 120);
    this.tone(175, 'sawtooth', t + 0.11, 0.09, 0.08, 105);
  }

  playWin() {
    if (this.muted || this.pageHidden) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    const seq = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    seq.forEach((f, i) => {
      this.tone(f, 'triangle', t + i * 0.085, 0.28, 0.2);
      this.tone(f * 1.5, 'sine', t + i * 0.085, 0.18, 0.07);
    });
  }

  playLose() {
    if (this.muted || this.pageHidden) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    this.tone(392, 'sawtooth', t, 0.18, 0.12, 349);
    this.tone(330, 'sawtooth', t + 0.19, 0.18, 0.12, 293);
    this.tone(262, 'sawtooth', t + 0.38, 0.42, 0.14, 155);
  }
}

export const sound = new SoundEngine();
