// Free Fire-style Auto-Aim / Target Lock & Camera Magnetism helper.
// Finds visible enemy wizards inside the aim cone, computes exact camera yaw/pitch
// (with slight Spark Bolt lead), and projects a screen-space lock indicator.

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
    const maxRange = 68;
    // Generous Free Fire cone on mobile touch, crisp assist cone on desktop
    const maxAngleDeg = isTouch ? 17 : 9.5;
    const minCos = Math.cos((maxAngleDeg * Math.PI) / 180);

    let best = null;
    let bestScore = Infinity;

    for (const [id, p] of playersMap.entries()) {
      if (id === localId || !p.alive) continue;

      const chestY = p.y + (p.crouching ? 0.68 : 1.12);
      const dx = p.x - camPos.x;
      const dy = chestY - camPos.y;
      const dz = p.z - camPos.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > maxRange || dist < 0.8) continue;

      const dot = (dx * this.camDir.x + dy * this.camDir.y + dz * this.camDir.z) / dist;
      // Slightly wider cone at close range (<18m)
      const effectiveMinCos = dist < 18 ? Math.cos(((maxAngleDeg + 6) * Math.PI) / 180) : minCos;
      if (dot < effectiveMinCos) continue;

      // Require clear line-of-sight (ignore canopies so foliage doesn't randomly block lock)
      const visible = hasLineOfSight(
        { x: camPos.x, y: camPos.y, z: camPos.z },
        { x: p.x, y: chestY, z: p.z },
        world,
        destroyedProps,
        wards,
        false
      );
      if (!visible) continue;

      const angleScore = (1 - dot) * 100 + dist * 0.12;
      if (angleScore < bestScore) {
        bestScore = angleScore;

        // Project to screen coordinates for lock diamond
        this.tmpVec.set(p.x, chestY, p.z).project(camera);
        const screenX = (this.tmpVec.x * 0.5 + 0.5) * window.innerWidth;
        const screenY = (-this.tmpVec.y * 0.5 + 0.5) * window.innerHeight;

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

  // Computes desired yaw/pitch to aim at locked target (with slight lead for moving enemies)
  getAimAnglesForTarget(camera, lock, spell = 'sparkBolt') {
    if (!lock) return null;
    const p = lock.player;
    const camPos = camera.position;

    let leadFactor = 0;
    if (spell === 'sparkBolt') {
      leadFactor = (lock.dist / CONFIG.spells.sparkBolt.speed) * 0.52;
    } else if (spell === 'emberLob') {
      leadFactor = (lock.dist / CONFIG.spells.emberLob.speed) * 0.35;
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
    return { yaw, pitch };
  }

  // Smoothly pulls camera toward locked target when firing or dragging near enemy
  applyCameraMagnetism(input, camera, dt, isFiring, isTouch) {
    if (!this.enabled || !this.currentLock) return;
    const angles = this.getAimAnglesForTarget(camera, this.currentLock, 'sparkBolt');
    if (!angles) return;

    const pullRate = isFiring ? (isTouch ? 18 : 13) : (isTouch ? 3.2 : 0);
    if (pullRate <= 0) return;

    const blend = Math.min(1, dt * pullRate);
    const dYaw = wrapAngle(angles.yaw - input.yaw);
    const dPitch = angles.pitch - input.pitch;

    input.yaw += dYaw * blend;
    input.pitch = clamp(input.pitch + dPitch * blend, CONFIG.camera.minPitch, CONFIG.camera.maxPitch);
  }
}
