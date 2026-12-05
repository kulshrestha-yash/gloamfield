// Pure WebAudio procedural synthesizer with mute toggle, first-tap unlock,
// and automatic suspension/recovery across background tab or phone lock interruptions.

export class AudioManager {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.humOsc = null;
    this.humGain = null;
    this.heartbeatAccum = 0;
    this.muted = localStorage.getItem('gloam_muted') === '1';

    // Unlock on first user tap anywhere (iOS Safari / Android Chrome friendly)
    const firstTap = () => {
      this.unlock();
      window.removeEventListener('pointerdown', firstTap);
      window.removeEventListener('touchstart', firstTap);
    };
    window.addEventListener('pointerdown', firstTap, { passive: true });
    window.addEventListener('touchstart', firstTap, { passive: true });
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.36;
      this.master.connect(this.ctx.destination);
      this.setupGloamHum();
    }
    if (this.ctx && this.ctx.state === 'suspended' && !this.muted) {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(muted) {
    this.muted = !!muted;
    localStorage.setItem('gloam_muted', this.muted ? '1' : '0');
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.36, this.ctx.currentTime, 0.03);
    }
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  onBackgrounded() {
    if (this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  onForegrounded() {
    if (this.ctx && this.ctx.state === 'suspended' && !this.muted) {
      this.ctx.resume().catch(() => {});
    }
  }

  setupGloamHum() {
    this.humOsc = this.ctx.createOscillator();
    this.humOsc.type = 'sine';
    this.humOsc.frequency.value = 110;
    this.humGain = this.ctx.createGain();
    this.humGain.gain.value = 0.0;
    this.humOsc.connect(this.humGain);
    this.humGain.connect(this.master);
    this.humOsc.start();
  }

  updateContinuous(gloam, hp, alive, attuning, dt) {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) return;
    const now = this.ctx.currentTime;

    const gFrac = alive ? Math.min(1, Math.max(0, gloam / 100)) : 0;
    const targetFreq = 95 + gFrac * 180 + (attuning ? 60 : 0);
    const targetGain = alive ? (attuning ? 0.14 : gFrac * 0.06) : 0;
    this.humOsc.frequency.setTargetAtTime(targetFreq, now, 0.08);
    this.humGain.gain.setTargetAtTime(targetGain, now, 0.08);

    if (alive && hp > 0 && hp <= 32) {
      const interval = 0.55 + (hp / 32) * 0.45;
      this.heartbeatAccum += dt;
      if (this.heartbeatAccum >= interval) {
        this.heartbeatAccum = 0;
        this.playHeartbeat();
      }
    } else {
      this.heartbeatAccum = 0;
    }
  }

  playHeartbeat() {
    if (this.muted) return;
    const now = this.ctx.currentTime;
    for (const offset of [0, 0.16]) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(62, now + offset);
      osc.frequency.exponentialRampToValueAtTime(34, now + offset + 0.14);
      g.gain.setValueAtTime(0.28, now + offset);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.15);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now + offset);
      osc.stop(now + offset + 0.16);
    }
  }

  distanceGain(dist) {
    if (dist === undefined || dist === null) return 1;
    return Math.max(0.06, Math.min(1, 1 - dist / 95));
  }

  playCast(spell, dist = 0) {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) return;
    const vol = this.distanceGain(dist);
    const now = this.ctx.currentTime;

    if (spell === 'sparkBolt' || spell === 'cinderBolt') {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = spell === 'cinderBolt' ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(spell === 'cinderBolt' ? 520 : 760, now);
      osc.frequency.exponentialRampToValueAtTime(190, now + 0.12);
      g.gain.setValueAtTime(0.22 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.14);
    } else if (spell === 'aquaLance') {
      this.playNoise(0.11, 1600, 0.22 * vol, 'bandpass');
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.exponentialRampToValueAtTime(340, now + 0.1);
      g.gain.setValueAtTime(0.18 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.12);
    } else if (spell === 'stoneShard') {
      this.playNoise(0.14, 340, 0.28 * vol, 'lowpass');
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(70, now + 0.14);
      g.gain.setValueAtTime(0.18 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.16);
    } else if (spell === 'arcBolt' || spell === 'chainLightning') {
      const isChain = spell === 'chainLightning';
      this.playNoise(isChain ? 0.2 : 0.08, 2800, (isChain ? 0.35 : 0.2) * vol, 'highpass');
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(isChain ? 1400 : 1200, now);
      osc.frequency.exponentialRampToValueAtTime(420, now + (isChain ? 0.18 : 0.08));
      g.gain.setValueAtTime((isChain ? 0.24 : 0.16) * vol, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + (isChain ? 0.19 : 0.09));
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.2);
    } else if (spell === 'emberLob' || spell === 'fireEmberLob' || spell === 'firewall') {
      this.playNoise(0.26, 520, 0.35 * vol, 'bandpass');
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(210, now);
      osc.frequency.exponentialRampToValueAtTime(85, now + 0.24);
      g.gain.setValueAtTime(0.22 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.26);
    } else if (spell === 'tidalSurge' || spell === 'healingSpring' || spell === 'mistStep') {
      this.playNoise(0.28, 950, 0.34 * vol, 'bandpass');
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(spell === 'healingSpring' ? 520 : 320, now);
      osc.frequency.exponentialRampToValueAtTime(spell === 'healingSpring' ? 780 : 180, now + 0.25);
      g.gain.setValueAtTime(0.18 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.27);
    } else if (spell === 'windstep' || spell === 'flameDash' || spell === 'voltBlink') {
      this.playNoise(0.24, spell === 'voltBlink' ? 2400 : 1200, 0.36 * vol, 'highpass');
    } else if (spell === 'stoneWard' || spell === 'seismicSlam' || spell === 'earthenSurge') {
      this.playNoise(0.22, 280, 0.36 * vol, 'lowpass');
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(115, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.28);
      g.gain.setValueAtTime(0.25 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.31);
    } else if (spell === 'staticField') {
      this.playNoise(0.2, 2000, 0.28 * vol, 'bandpass');
    }
  }

  playExplosion(dist = 0, big = false) {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) return;
    const vol = this.distanceGain(dist);
    const dur = big ? 0.95 : 0.45;
    this.playNoise(dur, big ? 260 : 420, (big ? 0.75 : 0.48) * vol, 'lowpass');

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(big ? 110 : 140, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + dur);
    g.gain.setValueAtTime((big ? 0.65 : 0.4) * vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  playCataclysmWarning() {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 1.4);
    g.gain.setValueAtTime(0.05, now);
    g.gain.linearRampToValueAtTime(0.28, now + 1.3);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.48);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 1.5);
  }

  playHitMarker(hitType = 'normal') {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = hitType === 'shield' ? 'triangle' : 'sine';
    const fStart = hitType === 'kill' ? 1480 : hitType === 'shield' ? 920 : 1150;
    const fEnd = hitType === 'kill' ? 880 : hitType === 'shield' ? 1240 : 680;
    osc.frequency.setValueAtTime(fStart, now);
    osc.frequency.exponentialRampToValueAtTime(fEnd, now + 0.07);
    g.gain.setValueAtTime(hitType === 'kill' ? 0.3 : 0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  playKillChime() {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) return;
    const now = this.ctx.currentTime;
    for (const [i, freq] of [523.25, 659.25, 783.99].entries()) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      g.gain.setValueAtTime(0.2, now + i * 0.07);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.07 + 0.25);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now + i * 0.07);
      osc.stop(now + i * 0.07 + 0.26);
    }
  }

  playProposalChime() {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [392.0, 493.88, 587.33, 739.99, 987.77, 1174.66];
    notes.forEach((freq, i) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const t = now + i * 0.14;
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.18, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, t + 1.45);
      osc.connect(g);
      g.connect(this.master);
      osc.start(t);
      osc.stop(t + 1.5);
    });
  }

  playTreeCottageMelody() {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) return;
    const now = this.ctx.currentTime;
    // Soft romantic celesta/harp chime progression over ~6.8 seconds
    const melody = [
      { f: 523.25, t: 0.0, d: 1.4, v: 0.14 },   // C5
      { f: 659.25, t: 0.42, d: 1.4, v: 0.14 },  // E5
      { f: 783.99, t: 0.84, d: 1.6, v: 0.15 },  // G5
      { f: 987.77, t: 1.32, d: 1.8, v: 0.14 },  // B5
      { f: 880.0, t: 1.95, d: 1.5, v: 0.14 },   // A5
      { f: 783.99, t: 2.5, d: 1.6, v: 0.14 },   // G5
      { f: 659.25, t: 3.1, d: 1.5, v: 0.13 },   // E5
      { f: 587.33, t: 3.7, d: 1.4, v: 0.13 },   // D5
      { f: 659.25, t: 4.25, d: 1.5, v: 0.14 },  // E5
      { f: 783.99, t: 4.8, d: 1.7, v: 0.15 },   // G5
      { f: 1046.5, t: 5.45, d: 2.4, v: 0.16 },  // C6
      { f: 523.25, t: 5.45, d: 2.4, v: 0.09 },  // Warm C5 octave pad
    ];

    for (const note of melody) {
      const osc = this.ctx.createOscillator();
      const shimmer = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = note.f;
      shimmer.type = 'triangle';
      shimmer.frequency.value = note.f * 2;

      const sg = this.ctx.createGain();
      sg.gain.value = 0.16;

      const t = now + note.t;
      g.gain.setValueAtTime(0.0008, t);
      g.gain.linearRampToValueAtTime(note.v, t + 0.045);
      g.gain.exponentialRampToValueAtTime(0.0008, t + note.d);

      osc.connect(g);
      shimmer.connect(sg);
      sg.connect(g);
      g.connect(this.master);

      osc.start(t);
      shimmer.start(t);
      osc.stop(t + note.d + 0.05);
      shimmer.stop(t + note.d + 0.05);
    }
  }

  playFirework() {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) return;
    this.playNoise(0.32, 1800, 0.34, 'bandpass');
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(65, now + 0.22);
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.26);
  }

  playRibbit() {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) return;
    const now = this.ctx.currentTime;
    for (const [i, base] of [190, 235].entries()) {
      const t = now + i * 0.16;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(base, t);
      osc.frequency.exponentialRampToValueAtTime(base * 1.65, t + 0.09);
      g.gain.setValueAtTime(0.22, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
      osc.connect(g);
      g.connect(this.master);
      osc.start(t);
      osc.stop(t + 0.13);
    }
  }

  playMorphPoof() {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) return;
    this.playNoise(0.2, 950, 0.28, 'bandpass');
  }

  playRoundHorn() {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(329.63, now);
    osc.frequency.exponentialRampToValueAtTime(440.0, now + 0.25);
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.46);
  }

  playMeleeSwing(heavy = false, dist = 0) {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) return;
    const vol = this.distanceGain(dist);
    this.playNoise(heavy ? 0.26 : 0.14, heavy ? 700 : 1400, (heavy ? 0.45 : 0.3) * vol, 'bandpass');
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(heavy ? 240 : 420, now);
    osc.frequency.exponentialRampToValueAtTime(heavy ? 90 : 180, now + (heavy ? 0.22 : 0.12));
    g.gain.setValueAtTime((heavy ? 0.24 : 0.16) * vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.24 : 0.13));
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + (heavy ? 0.25 : 0.14));
  }

  playNoise(duration, filterFreq, volume, filterType = 'lowpass') {
    const sampleRate = this.ctx.sampleRate;
    const length = Math.floor(sampleRate * duration);
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = filterFreq;

    const g = this.ctx.createGain();
    const now = this.ctx.currentTime;
    g.gain.setValueAtTime(volume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start(now);
  }
}
