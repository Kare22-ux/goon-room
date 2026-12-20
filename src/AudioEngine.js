import { clamp } from './utils/math.js';

/**
 * All room sounds are synthesized with the Web Audio API — no audio files are loaded.
 * The AudioContext is created lazily on the first user gesture, then reused.
 */
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.desired = { fan: false, radio: false };
    this._noise = null;
    this._brown = null;
    this._fan = null;
    this._radio = null;
    this._disposed = false;
  }

  get ready() {
    return Boolean(this.ctx) && this.ctx.state === 'running';
  }

  ensure() {
    if (this._disposed) return null;
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return this.ctx;
    }
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.ctx.destination);
    } catch {
      this.ctx = null;
      return null;
    }
    return this.ctx;
  }

  /** Call from a real user gesture (pointerdown/keydown) to unlock audio playback. */
  unlock() {
    const ctx = this.ensure();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    this._syncLoops();
  }

  _syncLoops() {
    if (!this.ctx) return;
    if (this.desired.fan) {
      this._ensureFanLoop();
      this._ramp(this._fan.gain.gain, 0.22, 0.35);
    } else if (this._fan) {
      this._ramp(this._fan.gain.gain, 0.0001, 0.25);
    }
    if (this.desired.radio) {
      this._ensureRadioLoop();
      this._ramp(this._radio.gain.gain, 0.55, 0.4);
    } else if (this._radio) {
      this._ramp(this._radio.gain.gain, 0.0001, 0.3);
    }
  }

  _ramp(param, value, duration = 0.2) {
    const now = this.ctx.currentTime;
    param.cancelScheduledValues(now);
    param.setTargetAtTime(value, now, Math.max(0.01, duration / 3));
  }

  _makeNoise(seconds = 2, brown = false) {
    const ctx = this.ctx;
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      if (brown) {
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.2;
      } else {
        data[i] = white;
      }
    }
    return buffer;
  }

  _buffers() {
    if (!this._noise) this._noise = this._makeNoise(2.4, false);
    if (!this._brown) this._brown = this._makeNoise(3.2, true);
    return { noise: this._noise, brown: this._brown };
  }

  /** Soft filtered-noise inhale that rises and falls away. */
  playInhale(volume = 0.65) {
    if (this._disposed) return;
    const ctx = this.ensure();
    if (!ctx) return;
    ctx.resume().catch(() => {});
    if (ctx.state !== 'running') return;
    const v = clamp(Number(volume), 0, 1);
    if (v <= 0.001) return;
    const { noise } = this._buffers();
    const t = ctx.currentTime + 0.02;

    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.1;
    filter.frequency.setValueAtTime(360, t);
    filter.frequency.exponentialRampToValueAtTime(1350, t + 0.62);
    filter.frequency.exponentialRampToValueAtTime(520, t + 1.55);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.16 * v + 0.0001, t + 0.5);
    gain.gain.exponentialRampToValueAtTime(0.12 * v + 0.0001, t + 1.08);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.68);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t);
    src.stop(t + 1.75);

    // Gentle low body tone so the inhale feels warm rather than hissy.
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(128, t);
    osc.frequency.exponentialRampToValueAtTime(186, t + 0.7);
    osc.frequency.exponentialRampToValueAtTime(118, t + 1.6);
    const oscGain = ctx.createGain();
    oscGain.gain.setValueAtTime(0.0001, t);
    oscGain.gain.exponentialRampToValueAtTime(0.045 * v + 0.0001, t + 0.55);
    oscGain.gain.exponentialRampToValueAtTime(0.0001, t + 1.65);
    osc.connect(oscGain).connect(this.master);
    osc.start(t);
    osc.stop(t + 1.7);
  }

  /** Short, soft mechanical click used by switches and radio knobs. */
  playClick(volume = 0.45) {
    if (this._disposed) return;
    const ctx = this.ensure();
    if (!ctx) return;
    ctx.resume().catch(() => {});
    if (ctx.state !== 'running') return;
    const { noise } = this._buffers();
    const t = ctx.currentTime + 0.01;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1400;
    filter.Q.value = 1.3;
    const gain = ctx.createGain();
    const v = clamp(volume, 0, 1);
    gain.gain.setValueAtTime(0.22 * v, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.055);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t, Math.random(), 0.08);

    const ping = ctx.createOscillator();
    ping.type = 'triangle';
    ping.frequency.setValueAtTime(760, t);
    ping.frequency.exponentialRampToValueAtTime(430, t + 0.05);
    const pingGain = ctx.createGain();
    pingGain.gain.setValueAtTime(0.045 * v, t);
    pingGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    ping.connect(pingGain).connect(this.master);
    ping.start(t);
    ping.stop(t + 0.08);
  }

  playRelay(on) {
    this.playClick(0.55);
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + 0.07;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(on ? 170 : 130, t);
    osc.frequency.exponentialRampToValueAtTime(on ? 110 : 82, t + 0.09);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.08, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
    osc.connect(gain).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.16);
  }

  /** Soft blind slat rattle with a short motor-like sweep. */
  playBlind(opening) {
    if (this._disposed) return;
    const ctx = this.ensure();
    if (!ctx) return;
    ctx.resume().catch(() => {});
    if (ctx.state !== 'running') return;
    const { noise } = this._buffers();
    const t = ctx.currentTime + 0.02;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 2.2;
    filter.frequency.setValueAtTime(opening ? 520 : 900, t);
    filter.frequency.linearRampToValueAtTime(opening ? 900 : 480, t + 0.52);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.075, t + 0.06);
    gain.gain.setValueAtTime(0.065, t + 0.38);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.62);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t);
    src.stop(t + 0.66);

    const tickTimes = [0.06, 0.18, 0.3, 0.42];
    tickTimes.forEach((offset, i) => {
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.value = 420 + i * 32;
      const tickGain = ctx.createGain();
      tickGain.gain.setValueAtTime(0.0001, t + offset);
      tickGain.gain.exponentialRampToValueAtTime(0.018, t + offset + 0.008);
      tickGain.gain.exponentialRampToValueAtTime(0.0001, t + offset + 0.045);
      const tickFilter = ctx.createBiquadFilter();
      tickFilter.type = 'lowpass';
      tickFilter.frequency.value = 1500;
      osc.connect(tickFilter).connect(tickGain).connect(this.master);
      osc.start(t + offset);
      osc.stop(t + offset + 0.06);
    });
  }

  setFan(on) {
    this.desired.fan = Boolean(on);
    this._syncLoops();
  }

  setRadio(on) {
    this.desired.radio = Boolean(on);
    this._syncLoops();
  }

  _ensureFanLoop() {
    if (this._fan || !this.ctx) return;
    const ctx = this.ctx;
    const { brown } = this._buffers();
    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    gain.connect(this.master);

    const noise = ctx.createBufferSource();
    noise.buffer = brown;
    noise.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 190;
    lp.Q.value = 0.4;
    noise.connect(lp).connect(gain);
    noise.start();

    const hum = ctx.createOscillator();
    hum.type = 'sine';
    hum.frequency.value = 54;
    const humGain = ctx.createGain();
    humGain.gain.value = 0.2;
    hum.connect(humGain).connect(gain);
    hum.start();

    const wobble = ctx.createOscillator();
    wobble.frequency.value = 0.19;
    const wobbleGain = ctx.createGain();
    wobbleGain.gain.value = 45;
    wobble.connect(wobbleGain).connect(lp.frequency);
    wobble.start();

    this._fan = { gain, nodes: [noise, hum, wobble] };
  }

  _ensureRadioLoop() {
    if (this._radio || !this.ctx) return;
    const ctx = this.ctx;
    const { noise } = this._buffers();

    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    gain.connect(this.master);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1450;
    filter.Q.value = 0.5;
    filter.connect(gain);

    const mix = ctx.createGain();
    mix.gain.value = 1;
    mix.connect(filter);

    const nodes = [];

    // Slow filter drift so the pad breathes gently.
    const filterLfo = ctx.createOscillator();
    filterLfo.frequency.value = 0.06;
    const filterLfoGain = ctx.createGain();
    filterLfoGain.gain.value = 280;
    filterLfo.connect(filterLfoGain).connect(filter.frequency);
    filterLfo.start();
    nodes.push(filterLfo);

    // Warm, slowly swelling chord (original voicing in A minor 9).
    const voices = [
      [110.0, 0.05, 'sine', 0.047],
      [164.81, 0.04, 'sine', 0.061],
      [220.0, 0.032, 'sine', 0.073],
      [246.94, 0.03, 'triangle', 0.089],
      [329.63, 0.02, 'sine', 0.103],
      [440.0, 0.012, 'sine', 0.057],
    ];
    voices.forEach(([freq, level, type, lfoRate]) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      osc.detune.value = (Math.random() - 0.5) * 7;
      const noteGain = ctx.createGain();
      noteGain.gain.value = level * 0.55;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = lfoRate;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = level * 0.45;
      lfo.connect(lfoGain).connect(noteGain.gain);
      osc.connect(noteGain).connect(mix);
      osc.start();
      lfo.start();
      nodes.push(osc, lfo);
    });

    // Airy band-limited noise for a between-stations warmth.
    const air = ctx.createBufferSource();
    air.buffer = noise;
    air.loop = true;
    const airFilter = ctx.createBiquadFilter();
    airFilter.type = 'bandpass';
    airFilter.frequency.value = 1900;
    airFilter.Q.value = 0.7;
    const airGain = ctx.createGain();
    airGain.gain.value = 0.028;
    air.connect(airFilter).connect(airGain).connect(mix);
    air.start();
    nodes.push(air);

    const airLfo = ctx.createOscillator();
    airLfo.frequency.value = 0.13;
    const airLfoGain = ctx.createGain();
    airLfoGain.gain.value = 420;
    airLfo.connect(airLfoGain).connect(airFilter.frequency);
    airLfo.start();
    nodes.push(airLfo);

    // Lush feedback delay for a small-room ambience.
    const delay = ctx.createDelay(1.2);
    delay.delayTime.value = 0.43;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.3;
    const delayTone = ctx.createBiquadFilter();
    delayTone.type = 'lowpass';
    delayTone.frequency.value = 1100;
    const wet = ctx.createGain();
    wet.gain.value = 0.35;
    mix.connect(delay).connect(delayTone).connect(feedback).connect(delay);
    delayTone.connect(wet).connect(gain);

    this._radio = { gain, filter, nodes };
  }

  dispose() {
    this._disposed = true;
    if (this._fan) this._fan.nodes.forEach((node) => { try { node.stop(); } catch { /* already stopped */ } });
    if (this._radio) this._radio.nodes.forEach((node) => { try { node.stop(); } catch { /* already stopped */ } });
    this._fan = null;
    this._radio = null;
    if (this.ctx) {
      try { this.ctx.close(); } catch { /* ignore */ }
      this.ctx = null;
    }
  }
}
