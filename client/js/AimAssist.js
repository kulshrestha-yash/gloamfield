// Free Fire-style Auto-Aim / Target Lock & Camera Magnetism helper.
// Checks chest & head LOS, widens close-range cone, tracks moving targets with lead,
// and supplies screen-space lock + HP bar data for HUD feedback.

import * as THREE from 'three';
import { CONFIG } from '/shared/config.js';
import { hasLineOfSight, clamp } from '/shared/physics.js';

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export class AimAssist {
  constructor() {
    this.enabled = localStorage.getItem('gloam_autoaim') !== '0';
    this.currentLock = null;
    this.tmpVec = new THREE.Vector3();
    this.camDir = new THREE.Vector3();
  }

  setEnabled(val) {
    this.enabled = !!val;
    localStorage.setItem('gloam_autoaim', this.enabled ? '1' : '0');
    if (!this.enabled) this.currentLock = null;
  }

  update(localState, camera, playersMap, localId, world, destroyedProps, wards, isTouch) {
    if (!this.enabled || !localState || !localState.alive || !playersMap || !world) {
      this.currentLock = null;
      return null;
    }

    camera.getWorldDirection(this.camDir);
    const camPos = camera.position;
    const maxRange = 85;
    const maxAngleDeg = isTouch ? 21 : 13;
    const minCos = Math.cos((maxAngleDeg * Math.PI) / 180);

    let best = null;
    let bestScore = Infinity;

    for (const [id, p] of playersMap.entries()) {
      if (id === localId || !p.alive) continue;

      const chestY = p.y + (p.crouching ? 0.68 : 1.12);
      const headY = p.y + (p.crouching ? 0.98 : 1.56);
      const dx = p.x - camPos.x;
      const dy = chestY - camPos.y;
      const dz = p.z - camPos.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > maxRange || dist < 0.8) continue;

      const dot = (dx * this.camDir.x + dy * this.camDir.y + dz * this.camDir.z) / dist;
      const closeBonus = dist < 22 ? 6 : 0;
      const effectiveMinCos = Math.cos(((maxAngleDeg + closeBonus) * Math.PI) / 180);
      if (dot < effectiveMinCos) continue;

      // Sticky bonus if already locked onto this wizard
      const stickyBonus = this.currentLock && this.currentLock.player.id === id ? -2.5 : 0;

      const camOrigin = { x: camPos.x, y: camPos.y, z: camPos.z };
      const visible =
        hasLineOfSight(camOrigin, { x: p.x, y: chestY, z: p.z }, world, destroyedProps, wards, false) ||
        hasLineOfSight(camOrigin, { x: p.x, y: headY, z: p.z }, world, destroyedProps, wards, false);
      if (!visible) continue;

      const angleScore = (1 - dot) * 120 + dist * 0.08 + stickyBonus;
      if (angleScore < bestScore) {
        bestScore = angleScore;

        this.tmpVec.set(p.x, chestY, p.z).project(camera);
        const w = window.visualViewport ? window.visualViewport.width : window.innerWidth;
        const h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
        const screenX = (this.tmpVec.x * 0.5 + 0.5) * w;
        const screenY = (-this.tmpVec.y * 0.5 + 0.5) * h;

        best = {
          player: p,
          dist,
          targetPos: { x: p.x, y: chestY, z: p.z },
          screenX,
          screenY,
          onScreen: this.tmpVec.z < 1,
        };
      }
    }

    this.currentLock = best;
    return best;
  }

  getAimAnglesForTarget(camera, lock, spell = 'sparkBolt') {
    if (!lock) return null;
    const p = lock.player;
    const camPos = camera.position;

    let leadFactor = 0;
    if (spell === 'sparkBolt') {
      leadFactor = (lock.dist / CONFIG.spells.sparkBolt.speed) * 0.95;
    } else if (spell === 'emberLob') {
      leadFactor = (lock.dist / CONFIG.spells.emberLob.speed) * 0.6;
    }

    const tx = p.x + (p.vx || 0) * leadFactor;
    const ty = lock.targetPos.y + (spell === 'emberLob' ? 0.35 : 0);
    const tz = p.z + (p.vz || 0) * leadFactor;

    const dx = tx - camPos.x;
    const dy = ty - camPos.y;
    const dz = tz - camPos.z;
    const len = Math.hypot(dx, dy, dz) || 1;

    const pitch = clamp(Math.asin(clamp(dy / len, -0.95, 0.95)), CONFIG.camera.minPitch, CONFIG.camera.maxPitch);
    const yaw = Math.atan2(-dx, -dz);
    return { yaw, pitch, targetPoint: { x: tx, y: ty, z: tz } };
  }

  applyCameraMagnetism(input, camera, dt, isFiring, isTouch) {
    if (!this.enabled || !this.currentLock) return;
    const angles = this.getAimAnglesForTarget(camera, this.currentLock, 'sparkBolt');
    if (!angles) return;

    // Strong Free Fire-style snap when firing, gentle magnetic assist while tracking
    const pullRate = isFiring ? (isTouch ? 22 : 16) : (isTouch ? 5.2 : 2.2);
    const blend = Math.min(1, dt * pullRate);
    const dYaw = wrapAngle(angles.yaw - input.yaw);
    const dPitch = angles.pitch - input.pitch;

    input.yaw += dYaw * blend;
    input.pitch = clamp(input.pitch + dPitch * blend, CONFIG.camera.minPitch, CONFIG.camera.maxPitch);
  }
}
