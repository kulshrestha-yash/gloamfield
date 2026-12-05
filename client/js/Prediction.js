// Client-side movement prediction and server reconciliation buffer.
// Replays unacknowledged inputs on top of authoritative server snapshots using shared physics.

import { stepPlayerMovement } from '/shared/physics.js';
import { CONFIG } from '/shared/config.js';

export class ClientPrediction {
  constructor() {
    this.pendingInputs = [];
    this.state = {
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      pitch: 0,
      shoulder: 1,
      crouching: false,
      attuning: false,
      grounded: true,
      dashTimer: 0,
      dashVx: 0,
      dashVz: 0,
      knockbackTimer: 0,
      alive: true,
      hp: CONFIG.player.maxHp,
      gloam: CONFIG.player.respawnGloam,
      shield: false,
      stoneShieldHp: 0,
      burn: false,
      slow: false,
      speedBoost: false,
      dmgReduct: false,
      speedMult: 1.0,
      downed: false,
      downedTimer: 0,
      reviveProgress: 0,
      knockbackPct: 0,
      roundWins: 0,
      wardBraced: false,
      role: 'none',
      disguise: null,
      frog: false,
      skin: 'default',
      element: 'fire',
      pendingElement: null,
      kills: 0,
      deaths: 0,
      cooldowns: {},
    };
  }

  applyLocalInput(input, dt, world, destroyedProps, wards, frozen = false) {
    if (!this.state.alive || this.state.downed || frozen || !world) return;
    this.pendingInputs.push({ input, dt });
    if (this.pendingInputs.length > 90) {
      this.pendingInputs.shift();
    }
    stepPlayerMovement(this.state, input, dt, world, destroyedProps, wards);
  }

  reconcile(serverPlayer, world, destroyedProps, wards, frozen = false) {
    if (!serverPlayer || !world) return;

    const prevX = this.state.x;
    const prevY = this.state.y;
    const prevZ = this.state.z;

    this.state.hp = serverPlayer.hp;
    this.state.gloam = serverPlayer.gloam;
    this.state.alive = serverPlayer.alive;
    this.state.shield = serverPlayer.shield;
    this.state.stoneShieldHp = serverPlayer.stoneShieldHp || 0;
    this.state.burn = !!serverPlayer.burn;
    this.state.slow = !!serverPlayer.slow;
    this.state.speedBoost = !!serverPlayer.speedBoost;
    this.state.dmgReduct = !!serverPlayer.dmgReduct;
    this.state.speedMult = serverPlayer.speedMult || 1.0;
    this.state.downed = !!serverPlayer.downed;
    this.state.downedTimer = serverPlayer.downedTimer || 0;
    this.state.reviveProgress = serverPlayer.reviveProgress || 0;
    this.state.knockbackPct = serverPlayer.knockbackPct || 0;
    this.state.knockbackTimer = serverPlayer.kbTimer || 0;
    this.state.roundWins = serverPlayer.roundWins || 0;
    this.state.wardBraced = !!serverPlayer.wardBraced;
    this.state.role = serverPlayer.role || 'none';
    this.state.disguise = serverPlayer.disguise || null;
    this.state.frog = !!serverPlayer.frog;
    this.state.skin = serverPlayer.skin || 'default';
    this.state.element = serverPlayer.element || 'fire';
    this.state.pendingElement = serverPlayer.pendingElement || null;
    this.state.kills = serverPlayer.kills;
    this.state.deaths = serverPlayer.deaths;
    this.state.cooldowns = serverPlayer.cd || {};

    if (!serverPlayer.alive || serverPlayer.downed || frozen) {
      this.pendingInputs = [];
      this.state.x = serverPlayer.x;
      this.state.y = serverPlayer.y;
      this.state.z = serverPlayer.z;
      this.state.vx = serverPlayer.vx;
      this.state.vy = serverPlayer.vy;
      this.state.vz = serverPlayer.vz;
      return;
    }

    // Snap authoritative position + replay unacknowledged inputs
    const authState = {
      x: serverPlayer.x,
      y: serverPlayer.y,
      z: serverPlayer.z,
      vx: serverPlayer.vx,
      vy: serverPlayer.vy,
      vz: serverPlayer.vz,
      yaw: serverPlayer.yaw,
      pitch: serverPlayer.pitch,
      shoulder: serverPlayer.shoulder,
      crouching: serverPlayer.crouching,
      attuning: serverPlayer.attuning,
      grounded: Math.abs(serverPlayer.vy) < 0.05 && (serverPlayer.kbTimer || 0) <= 0,
      dashTimer: 0,
      dashVx: 0,
      dashVz: 0,
      knockbackTimer: serverPlayer.kbTimer || 0,
      speedMult: this.state.speedMult || 1.0,
    };

    const ackSeq = serverPlayer.seq || 0;
    this.pendingInputs = this.pendingInputs.filter((item) => item.input.seq > ackSeq);

    for (const item of this.pendingInputs) {
      stepPlayerMovement(authState, item.input, item.dt, world, destroyedProps, wards);
    }

    // Smoothly absorb minor reconciliation error; snap if large (e.g. Windstep dash, Knockback launch, or respawn)
    const err = Math.hypot(authState.x - prevX, authState.y - prevY, authState.z - prevZ);
    const snapThreshold = world.mode === 'knockback' ? 1.35 : 2.2;
    if (err > snapThreshold) {
      this.state.x = authState.x;
      this.state.y = authState.y;
      this.state.z = authState.z;
    } else {
      this.state.x = prevX + (authState.x - prevX) * 0.4;
      this.state.y = prevY + (authState.y - prevY) * 0.4;
      this.state.z = prevZ + (authState.z - prevZ) * 0.4;
    }
    this.state.vx = authState.vx;
    this.state.vy = authState.vy;
    this.state.vz = authState.vz;
    this.state.knockbackTimer = authState.knockbackTimer;
    this.state.grounded = authState.grounded;
    this.state.crouching = authState.crouching;
    this.state.attuning = authState.attuning;
  }
}
