const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

export class HorrorAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.ambientGain = null;
    this.windFilter = null;
    this.started = false;
    this.muted = false;
    this.tension = 0;
    this.heartTimer = 0;
    this.stepTimer = 0;
    this._wind = null;
    this._drone = null;
  }

  init() {
    if (this.ctx) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.72;

    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 18;
    comp.ratio.value = 5;
    comp.attack.value = 0.004;
    comp.release.value = 0.3;

    this.master.connect(comp);
    comp.connect(this.ctx.destination);
    this._whiteNoise = this.makeNoise(2, 'white');
  }

  async resume() {
    this.init();
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      try { await this.ctx.resume(); } catch { /* ignored */ }
    }
    if (!this.started) this.startAmbience();
  }

  startAmbience() {
    if (!this.ctx || this.started) return;
    this.started = true;
    const ctx = this.ctx;

    this.ambientGain = ctx.createGain();
    this.ambientGain.gain.value = 0;
    this.ambientGain.connect(this.master);
    this.ambientGain.gain.setTargetAtTime(0.75, ctx.currentTime, 2.2);

    // Layered wind / forest hiss.
    const noise = this.makeNoise(6, 'pink');
    const wind = ctx.createBufferSource();
    wind.buffer = noise;
    wind.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 390;
    this.windFilter.Q.value = 1.1;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.07;
    wind.connect(this.windFilter);
    this.windFilter.connect(windGain);
    windGain.connect(this.ambientGain);
    wind.start();
    this._wind = wind;

    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.value = 0.07;
    lfoGain.gain.value = 170;
    lfo.connect(lfoGain);
    lfoGain.connect(this.windFilter.frequency);
    lfo.start();

    // Sub drone: the forest breathing.
    const droneGain = ctx.createGain();
    droneGain.gain.value = 0.035;
    droneGain.connect(this.ambientGain);
    const droneA = ctx.createOscillator();
    droneA.type = 'sine';
    droneA.frequency.value = 38;
    const droneB = ctx.createOscillator();
    droneB.type = 'triangle';
    droneB.frequency.value = 57.4;
    const droneBFilter = ctx.createBiquadFilter();
    droneBFilter.type = 'lowpass';
    droneBFilter.frequency.value = 120;
    const droneBGain = ctx.createGain();
    droneBGain.gain.value = 0.35;
    droneA.connect(droneGain);
    droneB.connect(droneBFilter);
    droneBFilter.connect(droneBGain);
    droneBGain.connect(droneGain);
    droneA.start();
    droneB.start();
    this._drone = [droneA, droneB];

    // A barely-there high whine that drifts in and out.
    const whine = ctx.createOscillator();
    whine.type = 'sine';
    whine.frequency.value = 1410;
    const whineGain = ctx.createGain();
    whineGain.gain.value = 0.0015;
    const whineLfo = ctx.createOscillator();
    const whineLfoGain = ctx.createGain();
    whineLfo.frequency.value = 0.037;
    whineLfoGain.gain.value = 0.0013;
    whineLfo.connect(whineLfoGain);
    whineLfoGain.connect(whineGain.gain);
    whine.connect(whineGain);
    whineGain.connect(this.ambientGain);
    whine.start();
    whineLfo.start();
  }

  makeNoise(seconds = 1, flavor = 'white') {
    const ctx = this.ctx;
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    if (flavor === 'pink') {
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.969 * b2 + white * 0.153852;
        b3 = 0.8665 * b3 + white * 0.3104856;
        b4 = 0.55 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.016898;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
      }
    } else {
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  setMuted(value) {
    this.muted = value;
    if (!this.master || !this.ctx) return;
    this.master.gain.setTargetAtTime(value ? 0 : 0.72, this.ctx.currentTime, 0.12);
  }

  setTension(value) {
    this.tension = clamp(value, 0, 1);
  }

  update(dt) {
    if (!this.ctx || !this.started || this.ctx.state !== 'running') return;
    this.heartTimer -= dt;
    if (this.tension > 0.08 && this.heartTimer <= 0) {
      this.heartbeat(this.tension);
      this.heartTimer = lerp(1.45, 0.42, this.tension) * (0.92 + Math.random() * 0.16);
    }
    if (this.windFilter) {
      const target = 330 + this.tension * 360 + Math.sin(performance.now() * 0.00012) * 50;
      this.windFilter.frequency.setTargetAtTime(target, this.ctx.currentTime, 0.5);
    }
  }

  tone({ freq = 220, endFreq = freq, type = 'sine', duration = 0.4, gain = 0.1, delay = 0, filter = 0 }) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freq), t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + duration);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    if (filter) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = filter;
      osc.connect(f);
      f.connect(g);
    } else {
      osc.connect(g);
    }
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + duration + 0.05);
  }

  noiseHit({ duration = 0.2, gain = 0.12, lowpass = 900, highpass = 30, delay = 0, q = 0.7 }) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this._whiteNoise || this.makeNoise(2, 'white');
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = lowpass;
    lp.Q.value = q;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = highpass;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    src.connect(hp);
    hp.connect(lp);
    lp.connect(g);
    g.connect(this.master);
    src.start(t);
    src.stop(t + duration + 0.06);
  }

  heartbeat(intensity) {
    const base = 48 + intensity * 12;
    this.tone({ freq: base, endFreq: base * 0.72, type: 'sine', duration: 0.16, gain: 0.12 + intensity * 0.16 });
    this.tone({ freq: base * 0.9, endFreq: base * 0.6, type: 'sine', duration: 0.22, gain: 0.08 + intensity * 0.12, delay: 0.16 });
    this.noiseHit({ duration: 0.07, gain: 0.02 + intensity * 0.03, lowpass: 160 });
  }

  footstep(running = false) {
    if (!this.ctx) return;
    const delay = 0;
    const volume = running ? 0.095 : 0.06;
    this.noiseHit({ duration: 0.11, gain: volume, lowpass: 420, highpass: 40, delay });
    this.tone({ freq: running ? 74 : 62, endFreq: 38, type: 'sine', duration: 0.13, gain: running ? 0.055 : 0.032, delay });
  }

  pickup() {
    if (!this.ctx) return;
    this.tone({ freq: 440, endFreq: 880, type: 'sine', duration: 0.5, gain: 0.11 });
    this.tone({ freq: 659, endFreq: 1318, type: 'triangle', duration: 0.75, gain: 0.055, delay: 0.05 });
    this.tone({ freq: 110, endFreq: 55, type: 'sine', duration: 1.4, gain: 0.14, delay: 0.02 });
    this.noiseHit({ duration: 0.55, gain: 0.035, lowpass: 2600, highpass: 600 });
  }

  whisper() {
    if (!this.ctx) return;
    this.noiseHit({ duration: 1.6, gain: 0.045, lowpass: 1800, highpass: 420, q: 4 });
    this.tone({ freq: 260, endFreq: 190, type: 'sine', duration: 1.2, gain: 0.025, filter: 500 });
  }

  roar() {
    if (!this.ctx) return;
    this.tone({ freq: 92, endFreq: 31, type: 'sawtooth', duration: 1.8, gain: 0.16, filter: 260 });
    this.tone({ freq: 137, endFreq: 42, type: 'square', duration: 1.6, gain: 0.05, filter: 190 });
    this.noiseHit({ duration: 1.7, gain: 0.14, lowpass: 620, highpass: 35 });
    this.tone({ freq: 38, endFreq: 27, type: 'sine', duration: 2.1, gain: 0.2 });
  }

  stinger() {
    if (!this.ctx) return;
    [1174, 1244, 1318, 1864].forEach((f, i) => {
      this.tone({ freq: f, endFreq: f * 0.94, type: 'sawtooth', duration: 0.7 + i * 0.05, gain: 0.035, delay: i * 0.012 });
    });
    this.noiseHit({ duration: 0.75, gain: 0.18, lowpass: 7200, highpass: 900 });
    this.tone({ freq: 56, endFreq: 26, type: 'sine', duration: 1.2, gain: 0.24 });
  }

  win() {
    if (!this.ctx) return;
    [220, 277.18, 329.63, 440, 554.37].forEach((f, i) => {
      this.tone({ freq: f, endFreq: f, type: 'sine', duration: 4.2, gain: 0.055, delay: i * 0.09 });
    });
    this.noiseHit({ duration: 3.5, gain: 0.03, lowpass: 1400, highpass: 100 });
  }

  click() {
    this.tone({ freq: 880, endFreq: 520, type: 'triangle', duration: 0.08, gain: 0.035 });
  }

  deny() {
    this.tone({ freq: 130, endFreq: 85, type: 'square', duration: 0.22, gain: 0.06, filter: 420 });
  }
}
