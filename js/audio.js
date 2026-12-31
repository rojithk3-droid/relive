// The sound of the island, all synthesised with WebAudio (nothing to download): wind that rises with
// altitude and storms, surf near the coast, rain and thunder, birdsong by day, crickets by night, the
// town fountain, and footsteps that change with what you're walking on.
import * as THREE from 'three';
import { SEA } from './config.js';
import { ITEMS } from './catalog.js';

const WOOD = /wood|floor|parquet|laminate|weathered|bluewood|plank/;
const STONE = /stone|tile|marble|concrete|paver|cobble|asphalt|granite|terrazzo|brick|patterned/;

export class Sound {
  constructor(game) {
    this.g = game;
    this.ctx = null;
    this.stepDist = 0;
    this.birdTimer = 2;
    this.lastPos = new THREE.Vector3();
    this.envTimer = 0;
    this.near = { water: 0, trees: 0, fountain: 0 };
  }

  // browsers only allow audio after a click or key press
  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try { this.ctx = new AudioContext(); } catch { return; }
    const c = this.ctx;
    this.master = c.createGain();
    this.master.connect(c.destination);
    this.setVolume();
    // shared noise buffers
    const len = c.sampleRate * 4;
    const white = c.createBuffer(1, len, c.sampleRate), brown = c.createBuffer(1, len, c.sampleRate);
    const w = white.getChannelData(0), b = brown.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { const r = Math.random() * 2 - 1; w[i] = r; last = (last + 0.02 * r) / 1.02; b[i] = last * 3.5; }
    this.white = white; this.brown = brown;
    const loop = (buf, filters, gain0 = 0) => {
      const src = c.createBufferSource(); src.buffer = buf; src.loop = true;
      src.loopStart = Math.random(); src.start(0, Math.random() * 3);
      let node = src;
      for (const f of filters) { const fl = c.createBiquadFilter(); Object.assign(fl, { type: f[0] }); fl.frequency.value = f[1]; fl.Q.value = f[2] ?? 0.7; node.connect(fl); node = fl; }
      const g = c.createGain(); g.gain.value = gain0; node.connect(g); g.connect(this.master);
      return g;
    };
    this.wind = loop(brown, [['lowpass', 420, 0.6]]);
    this.ocean = loop(white, [['lowpass', 650, 0.5], ['highpass', 90, 0.5]]);
    this.rain = loop(white, [['highpass', 1100, 0.4], ['lowpass', 7000, 0.4]]);
    this.fountain = loop(white, [['bandpass', 1600, 0.6]]);
    // crickets: a high tone chopped into pulses
    const osc = c.createOscillator(); osc.frequency.value = 4300;
    const chop = c.createGain(); chop.gain.value = 0;
    const lfo = c.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 27;
    const lfoAmt = c.createGain(); lfoAmt.gain.value = 0.5;
    lfo.connect(lfoAmt); lfoAmt.connect(chop.gain);
    osc.connect(chop);
    this.crickets = c.createGain(); this.crickets.gain.value = 0;
    chop.connect(this.crickets); this.crickets.connect(this.master);
    osc.start(); lfo.start();
    // indoors / underwater muffling for the weather beds
    this.lastPos.copy(this.g.player.pos);
  }

  setVolume() {
    if (!this.master) return;
    const s = this.g.settings;
    this.master.gain.value = s.sound === false ? 0 : (s.volume ?? 0.7);
  }

  // ---------------------------------------------------------------- one-shots
  noiseBurst(dur, filters, gain, pan = 0, when = 0) {
    const c = this.ctx, t = c.currentTime + when;
    const src = c.createBufferSource(); src.buffer = this.white;
    let node = src;
    for (const f of filters) { const fl = c.createBiquadFilter(); fl.type = f[0]; fl.frequency.value = f[1]; fl.Q.value = f[2] ?? 0.8; node.connect(fl); node = fl; }
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.01, dur / 4)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = c.createStereoPanner(); p.pan.value = pan;
    node.connect(g); g.connect(p); p.connect(this.master);
    src.start(t, Math.random() * 3, dur + 0.05);
  }
  tone(freq, dur, gain, type = 'sine', when = 0, slideTo = null, pan = 0) {
    const c = this.ctx, t = c.currentTime + when;
    const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = c.createStereoPanner(); p.pan.value = pan;
    o.connect(g); g.connect(p); p.connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  step(surface, run) {
    if (!this.ctx) return;
    const v = run ? 1.3 : 1, j = 0.85 + Math.random() * 0.3;
    switch (surface) {
      case 'grass': this.noiseBurst(0.09, [['bandpass', 1300 * j, 0.7], ['lowpass', 3500]], 0.05 * v); break;
      case 'sand': this.noiseBurst(0.12, [['bandpass', 2600 * j, 0.5]], 0.045 * v); break;
      case 'snow': this.noiseBurst(0.14, [['lowpass', 1400 * j, 1.2]], 0.07 * v); this.noiseBurst(0.06, [['highpass', 3000]], 0.015, 0, 0.03); break;
      case 'stone': this.noiseBurst(0.04, [['highpass', 1800 * j]], 0.05 * v); this.tone(140 * j, 0.05, 0.05 * v, 'sine'); break;
      case 'wood': this.tone(95 * j, 0.09, 0.09 * v, 'sine', 0, 70); this.noiseBurst(0.05, [['bandpass', 700 * j, 1.5]], 0.04 * v); break;
      case 'metal': this.tone(520 * j, 0.12, 0.025 * v, 'triangle', 0, 480); this.noiseBurst(0.04, [['highpass', 2500]], 0.03 * v); break;
      case 'water': this.noiseBurst(0.25, [['bandpass', 650 * j, 0.6]], 0.08 * v); break;
    }
  }

  // a little songbird: 2-6 quick swept notes, somewhere to the left or right
  chirp() {
    const pan = Math.random() * 1.6 - 0.8, base = 2400 + Math.random() * 2200, kind = Math.random();
    const n = 2 + Math.floor(Math.random() * 5);
    for (let i = 0; i < n; i++) {
      const f = base * (kind < 0.5 ? 1 + i * 0.06 : 1.3 - i * 0.05);
      this.tone(f, 0.07 + Math.random() * 0.05, 0.012 + Math.random() * 0.012, 'sine', i * (0.09 + Math.random() * 0.05), f * (kind < 0.3 ? 1.4 : 0.75), pan);
    }
  }

  thunder(strength = 1, delay = 1) {
    if (!this.ctx) return;
    this.noiseBurst(2.8 + strength, [['lowpass', 260, 0.7]], 0.35 * strength, 0, delay);
    this.noiseBurst(0.5, [['lowpass', 900, 0.6]], 0.18 * strength, 0, delay);
  }
  splash() { if (this.ctx) this.noiseBurst(0.4, [['bandpass', 900, 0.5]], 0.12); }
  thud(k) { if (!this.ctx) return; this.noiseBurst(0.3, [['lowpass', 400, 0.8]], 0.25 * Math.min(1, k + 0.3)); this.tone(70, 0.25, 0.12 * Math.min(1, k + 0.3), 'sine'); }

  // Engine note while driving: a sawtooth through a low-pass, pitch and brightness rising with speed;
  // the boat adds water rush, the bicycle only freewheel ticks. kind null = engine off.
  engine(kind, level) {
    if (!this.ctx) return;
    const c = this.ctx;
    if (!this.eng) {
      const o = c.createOscillator(); o.type = 'sawtooth';
      const o2 = c.createOscillator(); o2.type = 'square';
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 2;
      const g = c.createGain(); g.gain.value = 0;
      o.connect(f); o2.connect(f); f.connect(g); g.connect(this.master);
      o.start(); o2.start();
      const wsrc = c.createBufferSource(); wsrc.buffer = this.white; wsrc.loop = true; wsrc.start();
      const wf = c.createBiquadFilter(); wf.type = 'bandpass'; wf.frequency.value = 700; wf.Q.value = 0.5;
      const wg = c.createGain(); wg.gain.value = 0;
      wsrc.connect(wf); wf.connect(wg); wg.connect(this.master);
      this.eng = { o, o2, f, g, wg };
    }
    const e = this.eng, t = c.currentTime;
    const motor = kind === 'car' || kind === 'boat';
    const target = motor ? (kind === 'car' ? 0.05 + level * 0.07 : 0.04 + level * 0.05) : 0;
    e.g.gain.setTargetAtTime(target, t, 0.08);
    const base = kind === 'boat' ? 38 : 46;
    e.o.frequency.setTargetAtTime(base + level * (kind === 'boat' ? 70 : 150), t, 0.1);
    e.o2.frequency.setTargetAtTime((base + level * (kind === 'boat' ? 70 : 150)) * 0.5, t, 0.1);
    e.f.frequency.setTargetAtTime(300 + level * 1600, t, 0.1);
    e.wg.gain.setTargetAtTime(kind === 'boat' ? 0.04 + level * 0.1 : kind === 'bike' ? level * 0.03 : 0, t, 0.15);
    // freewheel clicks for the bike
    if (kind === 'bike' && level > 0.05) {
      this.tickT = (this.tickT || 0) - 1 / 60;
      if (this.tickT <= 0) { this.tickT = 0.25 - level * 0.18; this.noiseBurst(0.012, [['highpass', 5000]], 0.01); }
    }
  }
  // ---------------------------------------------------------------- region sound beds
  // snd: { howl, city, crowd, gulls, jungle, bells, drums } levels 0..1 from the area you're in
  beds(snd, dt) {
    const c = this.ctx;
    if (!this.bed) {
      const loop = (buf, filters, lfo) => {
        const src = c.createBufferSource(); src.buffer = buf; src.loop = true; src.start(0, Math.random() * 3);
        let node = src;
        const fls = [];
        for (const f of filters) { const fl = c.createBiquadFilter(); fl.type = f[0]; fl.frequency.value = f[1]; fl.Q.value = f[2] ?? 0.7; node.connect(fl); node = fl; fls.push(fl); }
        const g = c.createGain(); g.gain.value = 0; node.connect(g); g.connect(this.master);
        if (lfo) { const o = c.createOscillator(); o.frequency.value = lfo[0]; const a = c.createGain(); a.gain.value = lfo[1]; o.connect(a); a.connect(fls[0].frequency); o.start(); }
        return g;
      };
      this.bed = {
        howl: loop(this.brown, [['bandpass', 520, 6], ['lowpass', 1400]], [0.13, 260]),
        city: loop(this.brown, [['lowpass', 180, 0.7]]),
        crowd: loop(this.white, [['bandpass', 750, 1.4], ['lowpass', 2200]], [3.3, 180]),
        jungle: loop(this.white, [['bandpass', 6200, 8]], [17, 900]),
      };
      this.bedT = { gulls: 3, bells: 8, horn: 6, birds: 2, drums: 1 };
    }
    const k = 1 - Math.exp(-dt * 1.5), b = this.bed;
    const ease = (gn, v) => { gn.gain.value += (v - gn.gain.value) * k; };
    const shelter = this.indoors ? 0.4 : 1;
    ease(b.howl, (snd.howl || 0) * 0.11 * shelter);
    ease(b.city, (snd.city || 0) * 0.12);
    ease(b.crowd, (snd.crowd || 0) * 0.05 * shelter);
    ease(b.jungle, (snd.jungle || 0) * 0.012 * this.g.env.daylight);
    const T = this.bedT;
    for (const key in T) T[key] -= dt;
    if (snd.gulls && T.gulls <= 0) { T.gulls = 2 + Math.random() * 6 / snd.gulls; this.gull(); }
    if (snd.bells && T.bells <= 0) { T.bells = 14 + Math.random() * 30 / snd.bells; this.bell(snd.bellPitch || 220); }
    if (snd.city && T.horn <= 0) { T.horn = 4 + Math.random() * 14 / snd.city; this.horn(); }
    if (snd.jungle && T.birds <= 0) { T.birds = 1 + Math.random() * 4; if (this.g.env.daylight > 0.4) this.jungleCall(); }
    if (snd.drums && T.drums <= 0) { T.drums = 0.5; this.drumBeat(snd.drums); }
    // bagpipes: a steady drone and a wandering pentatonic chanter (an original little air)
    if (!this.pipeDrone && snd.pipes) {
      const g = c.createGain(); g.gain.value = 0; g.connect(this.master);
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1400; f.connect(g);
      for (const hz of [110, 110.4, 220]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = hz; o.connect(f); o.start(); }
      this.pipeDrone = g; this.pipeStep = 0;
    }
    if (this.pipeDrone) {
      ease(this.pipeDrone, (snd.pipes || 0) * 0.012);
      if (T.chanter === undefined) T.chanter = 0;
      if (snd.pipes && T.chanter <= 0) {
        const air = [0, 2, 4, 7, 4, 2, 0, -3, 0, 4, 7, 9, 7, 4, 2, 0];
        const n = air[this.pipeStep++ % air.length];
        T.chanter = this.pipeStep % 4 === 0 ? 0.6 : 0.3;
        this.tone(440 * Math.pow(2, n / 12), T.chanter * 0.95, 0.018 * snd.pipes, 'sawtooth');
      }
    }
  }
  gull() {
    const pan = Math.random() * 1.6 - 0.8, n = 1 + Math.floor(Math.random() * 3), f = 1300 + Math.random() * 500;
    for (let i = 0; i < n; i++) this.tone(f, 0.22, 0.015, 'sawtooth', i * 0.28, f * 0.62, pan);
  }
  bell(f0) {
    // a struck bell: a few inharmonic partials with long decays
    for (const [m, g, d] of [[0.5, 0.05, 5], [1, 0.06, 4], [1.19, 0.03, 3], [1.56, 0.025, 2.5], [2.0, 0.02, 2], [2.74, 0.012, 1.4]]) this.tone(f0 * m, d, g, 'sine');
  }
  horn() {
    const f = 330 + Math.random() * 120, pan = Math.random() * 1.4 - 0.7;
    this.tone(f, 0.35, 0.008, 'sawtooth', 0, f, pan); this.tone(f * 1.26, 0.35, 0.006, 'sawtooth', 0, f * 1.26, pan);
  }
  jungleCall() {
    const pan = Math.random() * 1.6 - 0.8, f = 900 + Math.random() * 1400;
    this.tone(f, 0.18, 0.02, 'sine', 0, f * 1.5, pan); this.tone(f * 1.5, 0.25, 0.02, 'sine', 0.2, f * 0.8, pan);
  }
  drumBeat(level) {
    this.beat = ((this.beat || 0) + 1) % 8;
    const accent = [1, 0, 0.5, 0, 0.8, 0.4, 0.5, 0][this.beat];
    if (accent) { this.tone(70, 0.3, 0.06 * accent * level, 'sine', 0, 45); this.noiseBurst(0.05, [['lowpass', 900]], 0.03 * accent * level); }
  }
  // the long low blast of a war horn (once: rangers home, twice: wildlings, three times: White Walkers)
  warHorn(times = 1) {
    if (!this.ctx) return;
    for (let i = 0; i < times; i++) { this.tone(98, 2.2, 0.09, 'sawtooth', i * 2.6, 92); this.tone(147, 2.2, 0.04, 'sawtooth', i * 2.6, 140); }
  }
  // a whoosh, a zap or a boom for superpowers (k picks the colour of the sound)
  power(k, gain = 1) {
    if (!this.ctx) return;
    switch (k) {
      case 'beam': this.tone(880, 0.5, 0.05 * gain, 'sawtooth', 0, 220); this.noiseBurst(0.4, [['bandpass', 3000, 2]], 0.05 * gain); break;
      case 'blast': this.tone(520, 0.25, 0.06 * gain, 'square', 0, 140); this.noiseBurst(0.3, [['bandpass', 1800, 1]], 0.08 * gain); break;
      case 'boom': this.noiseBurst(1.4, [['lowpass', 300, 0.8]], 0.4 * gain); this.tone(55, 0.9, 0.2 * gain, 'sine', 0, 30); break;
      case 'whoosh': this.noiseBurst(0.6, [['bandpass', 900, 0.8]], 0.08 * gain); break;
      case 'zap': this.tone(1600, 0.12, 0.05 * gain, 'square', 0, 400); this.noiseBurst(0.15, [['highpass', 4000]], 0.06 * gain); break;
      case 'magic': for (let i = 0; i < 5; i++) this.tone(660 * (1 + i * 0.25), 0.4, 0.02 * gain, 'sine', i * 0.06, 1320 * (1 + i * 0.2)); break;
      case 'fire': this.noiseBurst(1.1, [['lowpass', 1200, 0.5]], 0.18 * gain); this.noiseBurst(0.9, [['bandpass', 400, 1]], 0.1 * gain, 0, 0.1); break;
      case 'ice': this.tone(2400, 0.4, 0.03 * gain, 'sine', 0, 3600); this.noiseBurst(0.5, [['highpass', 5000]], 0.06 * gain); break;
      case 'snap': this.noiseBurst(0.06, [['highpass', 2500]], 0.2 * gain); this.tone(180, 1.5, 0.04 * gain, 'sine', 0.1, 60); break;
      case 'transform': for (let i = 0; i < 6; i++) this.tone(300 + i * 140, 0.25, 0.035 * gain, 'triangle', i * 0.05, 600 + i * 200); this.noiseBurst(0.5, [['bandpass', 2500, 0.8]], 0.06 * gain, 0, 0.2); break;
      case 'laugh': for (let i = 0; i < 6; i++) this.tone(320 + (i % 2) * 60, 0.12, 0.04 * gain, 'triangle', i * 0.14, 260); break;
      // the heroes' own sounds
      case 'repulsor': this.tone(1400, 0.18, 0.05 * gain, 'sawtooth', 0, 380); this.tone(2600, 0.1, 0.025 * gain, 'sine', 0, 900); this.noiseBurst(0.22, [['bandpass', 2400, 1.5]], 0.07 * gain); break;
      case 'heat': this.tone(160, 0.9, 0.04 * gain, 'sawtooth', 0, 150); this.noiseBurst(0.9, [['highpass', 3500], ['lowpass', 7000]], 0.05 * gain); break;
      case 'unibeam': this.tone(110, 1.2, 0.08 * gain, 'sawtooth', 0, 90); this.tone(880, 0.5, 0.03 * gain, 'sine', 0, 1760); this.noiseBurst(1.2, [['bandpass', 1200, 0.6]], 0.08 * gain); break;
      case 'charge': for (let i = 0; i < 8; i++) this.tone(200 + i * 60, 0.3, 0.025 * gain, 'triangle', i * 0.15, 260 + i * 70); this.noiseBurst(1.4, [['bandpass', 600, 2]], 0.05 * gain); break;
      case 'web': this.noiseBurst(0.12, [['bandpass', 4200, 3]], 0.12 * gain); this.tone(2200, 0.08, 0.02 * gain, 'square', 0, 700); break;
      case 'bow': this.tone(180, 0.15, 0.06 * gain, 'triangle', 0, 120); this.noiseBurst(0.25, [['bandpass', 1500, 1]], 0.05 * gain, 0, 0.02); break;
      case 'clang': this.tone(1240, 0.6, 0.05 * gain, 'triangle', 0, 1180); this.tone(1870, 0.4, 0.03 * gain, 'sine'); this.noiseBurst(0.08, [['highpass', 3000]], 0.1 * gain); break;
      case 'slash': this.noiseBurst(0.18, [['highpass', 2500], ['lowpass', 9000]], 0.12 * gain); this.tone(3200, 0.12, 0.015 * gain, 'sine', 0.02, 5200); break;
      case 'punch': this.noiseBurst(0.25, [['lowpass', 500, 1]], 0.35 * gain); this.tone(90, 0.3, 0.15 * gain, 'sine', 0, 40); this.noiseBurst(0.5, [['bandpass', 800, 0.6]], 0.08 * gain, 0, 0.05); break;
      case 'clap': this.noiseBurst(0.12, [['bandpass', 1800, 0.8]], 0.4 * gain); this.noiseBurst(1.2, [['lowpass', 250, 0.7]], 0.3 * gain, 0, 0.05); break;
      case 'whip': this.noiseBurst(0.3, [['bandpass', 1200, 1.2]], 0.08 * gain); this.noiseBurst(0.06, [['highpass', 4000]], 0.15 * gain, 0, 0.25); break;
      case 'grapple': this.tone(900, 0.25, 0.04 * gain, 'square', 0, 300); this.noiseBurst(0.3, [['bandpass', 2000, 2]], 0.06 * gain); break;
      case 'portal': this.noiseBurst(0.9, [['bandpass', 700, 3]], 0.08 * gain); for (let i = 0; i < 4; i++) this.tone(440 * (1 + i * 0.5), 0.6, 0.015 * gain, 'sine', i * 0.05, 330); break;
      case 'zip': this.tone(300, 0.15, 0.05 * gain, 'sine', 0, 2400); this.noiseBurst(0.1, [['highpass', 5000]], 0.06 * gain); break;
      case 'force': this.tone(60, 1.2, 0.08 * gain, 'sine', 0, 45); this.noiseBurst(1.2, [['lowpass', 400, 2]], 0.08 * gain); break;
      case 'roar': this.noiseBurst(1.1, [['bandpass', 220, 1.2]], 0.3 * gain); this.tone(95, 1.0, 0.08 * gain, 'sawtooth', 0, 70); break;
      case 'powerup': this.tone(80, 1.6, 0.1 * gain, 'sawtooth', 0, 320); this.noiseBurst(1.6, [['bandpass', 900, 0.7]], 0.12 * gain); this.noiseBurst(0.6, [['lowpass', 300]], 0.3 * gain, 0, 0.9); break;
      case 'sonicboom': this.noiseBurst(0.08, [['lowpass', 1200]], 0.5 * gain); this.noiseBurst(1.6, [['lowpass', 180, 0.7]], 0.45 * gain, 0, 0.04); this.tone(42, 1.2, 0.2 * gain, 'sine', 0, 30); break;
      case 'jet': this.noiseBurst(1.0, [['bandpass', 1600, 0.5]], 0.12 * gain); this.tone(240, 0.8, 0.03 * gain, 'sawtooth', 0, 520); break;
    }
  }
  click() { if (this.ctx) this.tone(1800, 0.03, 0.04, 'square'); }
  door(open) { if (!this.ctx) return; this.tone(open ? 180 : 140, 0.25, 0.06, 'sawtooth', 0, open ? 120 : 90); this.noiseBurst(0.08, [['bandpass', 500, 1]], 0.05, 0, open ? 0.18 : 0.05); }
  harvest() { if (!this.ctx) return; this.tone(660, 0.1, 0.05, 'sine'); this.tone(990, 0.15, 0.05, 'sine', 0.08); }

  // ---------------------------------------------------------------- per frame
  surfaceUnder() {
    const p = this.g.player;
    if (p.mode === 'swim') return 'water';
    const pos = p.pos, t = this.g.terrain;
    const ground = t.heightAt(pos.x, pos.z);
    if (pos.y > ground + 0.08) {
      for (const { rec, col } of this.g.objects.colliders(pos.x, pos.z, 1)) {
        const top = p.surfaceTop(rec, col, pos.x, pos.z, 0.1);
        if (top !== null && Math.abs(top - pos.y) < 0.12) {
          const key = rec.m || ITEMS[rec.t]?.mat || '';
          return WOOD.test(key) ? 'wood' : /metal|rust|corrugated/.test(key) ? 'metal' : STONE.test(key) ? 'stone' : 'wood';
        }
      }
    }
    if (pos.y > 84 || (this.g.ambience?.climate?.cold || 0) > 0.55) return 'snow';
    const sand = t.layerWeight(pos.x, pos.z, 3), rock = t.layerWeight(pos.x, pos.z, 2);
    return sand > 0.5 ? 'sand' : rock > 0.55 || t.normalAt(pos.x, pos.z).y < 0.8 ? 'stone' : 'grass';
  }

  update(dt) {
    if (!this.ctx) return;
    const g = this.g, p = g.player, pos = p.pos, cam = g.camera.position;
    // footsteps from distance covered on the ground
    const moved = Math.hypot(pos.x - this.lastPos.x, pos.z - this.lastPos.z);
    this.lastPos.copy(pos);
    if ((p.onGround || p.mode === 'swim') && moved < 2 && !p.freeCam && p.mode !== 'sit') {
      this.stepDist += moved;
      const stride = p.mode === 'swim' ? 1.6 : p.speed > 4 ? 1.05 : 0.72;
      if (this.stepDist > stride) { this.stepDist = 0; this.step(this.surfaceUnder(), p.speed > 4); }
    }
    // sample the surroundings twice a second: water, trees, the fountain
    this.envTimer -= dt;
    if (this.envTimer <= 0) {
      this.envTimer = 0.5;
      let water = 0, n = 0;
      for (const r of [25, 70]) for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        if (g.terrain.heightAt(cam.x + Math.cos(a) * r, cam.z + Math.sin(a) * r) < SEA) water++;
        n++;
      }
      this.near.water = water / n;
      this.near.trees = Math.min(1, g.trees.near(cam.x, cam.z, 40).length / 25);
      this.near.fountain = g.town ? g.town.fountainNear(cam) : 0;
      this.indoors = g.weather ? g.weather.indoors : false;
    }
    const w = g.weather || { rain: 0, wind: 0.2, storm: 0 };
    const day = g.env.daylight;
    const alt = Math.max(0, cam.y - 20) / 120;
    const k = 1 - Math.exp(-dt * 2);
    const ease = (gain, v) => { gain.gain.value += (v - gain.gain.value) * k; };
    const shelter = this.indoors ? 0.35 : 1;
    ease(this.wind, (0.02 + alt * 0.25 + w.wind * 0.18 + w.storm * 0.15) * shelter);
    ease(this.ocean, this.near.water * 0.16 * (0.7 + 0.3 * Math.sin(performance.now() / 1900)) * shelter);
    // falling snow is nearly silent; the wind carries it instead
    const snowing = w.snowing ? 1 : 0;
    ease(this.rain, w.rain * 0.13 * (this.indoors ? 0.45 : 1) * (1 - snowing * 0.9));
    ease(this.fountain, this.near.fountain * 0.07);
    ease(this.crickets, (1 - day) * (1 - w.rain) * (1 - this.near.water * 0.8) * 0.0045 * shelter);
    // birds sing in the daytime near trees, and not in the rain
    this.birdTimer -= dt;
    if (this.birdTimer <= 0) {
      const busy = day * (0.25 + this.near.trees) * (1 - w.rain) * (this.indoors ? 0.3 : 1);
      this.birdTimer = 0.8 + Math.random() * 3.5 / Math.max(0.15, busy);
      if (busy > 0.12 && Math.random() < busy) this.chirp();
    }
  }
}
