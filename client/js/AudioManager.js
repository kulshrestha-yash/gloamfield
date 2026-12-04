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

    if (spell === 'sparkBolt') {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(760, now);
      osc.frequency.exponentialRampToValueAtTime(220, now + 0.11);
      g.gain.setValueAtTime(0.24 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.13);
    } else if (spell === 'emberLob') {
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
    } else if (spell === 'windstep') {
      this.playNoise(0.28, 1200, 0.38 * vol, 'highpass');
    } else if (spell === 'stoneWard') {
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

  playHitMarker() {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1150, now);
    osc.frequency.exponentialRampToValueAtTime(680, now + 0.06);
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.08);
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
