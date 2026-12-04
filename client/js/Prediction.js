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
      alive: true,
      hp: CONFIG.player.maxHp,
      gloam: CONFIG.player.respawnGloam,
      shield: false,
      kills: 0,
      deaths: 0,
      cooldowns: {},
    };
  }

  applyLocalInput(input, dt, world, destroyedProps, wards) {
    if (!this.state.alive || !world) return;
    this.pendingInputs.push({ input, dt });
    if (this.pendingInputs.length > 90) {
      this.pendingInputs.shift();
    }
    stepPlayerMovement(this.state, input, dt, world, destroyedProps, wards);
  }

  reconcile(serverPlayer, world, destroyedProps, wards) {
    if (!serverPlayer || !world) return;

    const prevX = this.state.x;
    const prevY = this.state.y;
    const prevZ = this.state.z;

    this.state.hp = serverPlayer.hp;
    this.state.gloam = serverPlayer.gloam;
    this.state.alive = serverPlayer.alive;
    this.state.shield = serverPlayer.shield;
    this.state.kills = serverPlayer.kills;
    this.state.deaths = serverPlayer.deaths;
    this.state.cooldowns = serverPlayer.cd || {};

    if (!serverPlayer.alive) {
      this.pendingInputs = [];
      this.state.x = serverPlayer.x;
      this.state.y = serverPlayer.y;
      this.state.z = serverPlayer.z;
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
      grounded: Math.abs(serverPlayer.vy) < 0.05,
      dashTimer: 0,
      dashVx: 0,
      dashVz: 0,
    };

    const ackSeq = serverPlayer.seq || 0;
    this.pendingInputs = this.pendingInputs.filter((item) => item.input.seq > ackSeq);

    for (const item of this.pendingInputs) {
      stepPlayerMovement(authState, item.input, item.dt, world, destroyedProps, wards);
    }

    // Smoothly absorb minor reconciliation error; snap if large (e.g. Windstep dash or respawn)
    const err = Math.hypot(authState.x - prevX, authState.y - prevY, authState.z - prevZ);
    if (err > 2.2) {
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
    this.state.grounded = authState.grounded;
    this.state.crouching = authState.crouching;
    this.state.attuning = authState.attuning;
  }
}
