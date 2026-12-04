// Shared 2.5D physics, movement step, collision resolution, and ray/swept-sphere hits.
// Used identically by server authoritative tick and client prediction.

import { CONFIG } from './config.js';
import { getTerrainHeight } from './heightmap.js';

export function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function isColliderActive(c, destroyedProps) {
  if (c.destructible && c.propId && destroyedProps && destroyedProps.has(c.propId)) {
    return false;
  }
  return true;
}

// Resolve XZ circle vs 2D OBB push-out
function pushCircleOutOfBox(pos, radius, playerBottom, playerTop, box) {
  if (playerTop <= box.baseY || playerBottom >= box.topY) return;

  const dx = pos.x - box.x;
  const dz = pos.z - box.z;

  // Transform into box local coordinates
  const lx = dx * box.cos + dz * box.sin;
  const lz = -dx * box.sin + dz * box.cos;

  const cx = clamp(lx, -box.halfW, box.halfW);
  const cz = clamp(lz, -box.halfD, box.halfD);

  const distX = lx - cx;
  const distZ = lz - cz;
  const distSq = distX * distX + distZ * distZ;

  if (distSq >= radius * radius) return;

  let pushLX = 0;
  let pushLZ = 0;
  if (distSq > 1e-6) {
    const dist = Math.sqrt(distSq);
    const pen = radius - dist;
    pushLX = (distX / dist) * pen;
    pushLZ = (distZ / dist) * pen;
  } else {
    // Center is inside box; push out via nearest face
    const ox = box.halfW - Math.abs(lx);
    const oz = box.halfD - Math.abs(lz);
    if (ox < oz) {
      pushLX = (lx >= 0 ? 1 : -1) * (ox + radius);
    } else {
      pushLZ = (lz >= 0 ? 1 : -1) * (oz + radius);
    }
  }

  // Transform push back to world XZ
  pos.x += pushLX * box.cos - pushLZ * box.sin;
  pos.z += pushLX * box.sin + pushLZ * box.cos;
}

function pushCircleOutOfCircle(pos, radius, playerBottom, playerTop, c) {
  if (playerTop <= c.baseY || playerBottom >= c.topY) return;
  const dx = pos.x - c.x;
  const dz = pos.z - c.z;
  const minDist = radius + c.radius;
  const dSq = dx * dx + dz * dz;
  if (dSq >= minDist * minDist) return;
  const d = Math.sqrt(dSq);
  if (d > 1e-5) {
    const pen = minDist - d;
    pos.x += (dx / d) * pen;
    pos.z += (dz / d) * pen;
  } else {
    pos.x += minDist;
  }
}

export function resolvePlayerCollisions(pos, radius, height, world, destroyedProps, wards) {
  const bottom = pos.y;
  const top = pos.y + height;

  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < world.colliders.length; i++) {
      const c = world.colliders[i];
      if (!isColliderActive(c, destroyedProps)) continue;
      // Quick broadphase reject
      const maxR = c.type === 'circle' ? c.radius : Math.max(c.halfW, c.halfD) + 1.0;
      if (Math.abs(pos.x - c.x) > maxR + radius || Math.abs(pos.z - c.z) > maxR + radius) continue;

      if (c.type === 'circle') {
        pushCircleOutOfCircle(pos, radius, bottom, top, c);
      } else {
        pushCircleOutOfBox(pos, radius, bottom, top, c);
      }
    }

    if (wards) {
      for (let i = 0; i < wards.length; i++) {
        const w = wards[i];
        if (w.hp <= 0) continue;
        pushCircleOutOfBox(pos, radius, bottom, top, w);
      }
    }
  }
}

export function stepPlayerMovement(state, input, dt, world, destroyedProps, wards) {
  const cfg = CONFIG.player;
  const boundaryStart = CONFIG.world.softBoundaryStart;
  const maxHalf = CONFIG.world.halfSize;

  // Attuning roots the player
  const isAttuning = !!input.attune && state.grounded;
  const isCrouching = !!input.crouch && !isAttuning;
  const isSprinting = !!input.sprint && !isCrouching && !isAttuning && (input.moveF > 0.1 || Math.abs(input.moveR) > 0.1);

  state.crouching = isCrouching;
  state.attuning = isAttuning;

  // Windstep active dash overrides normal horizontal velocity
  if (state.dashTimer > 0) {
    state.dashTimer = Math.max(0, state.dashTimer - dt);
    state.vx = state.dashVx;
    state.vz = state.dashVz;
  } else {
    const speed = isAttuning
      ? 0
      : isCrouching
      ? cfg.crouchSpeed
      : isSprinting
      ? cfg.sprintSpeed
      : cfg.walkSpeed;

    // Input direction relative to yaw (yaw=0 looks along -Z)
    const sinY = Math.sin(input.yaw);
    const cosY = Math.cos(input.yaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    let wishX = fwdX * input.moveF + rightX * input.moveR;
    let wishZ = fwdZ * input.moveF + rightZ * input.moveR;
    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 1e-4) {
      wishX /= wishLen;
      wishZ /= wishLen;
    }

    const targetVx = wishX * speed;
    const targetVz = wishZ * speed;
    const accel = state.grounded ? cfg.groundAccel : cfg.airAccel;
    const blend = Math.min(1, accel * dt);

    state.vx += (targetVx - state.vx) * blend;
    state.vz += (targetVz - state.vz) * blend;

    // Soft boundary pushback beyond 184 m
    if (Math.abs(state.x) > boundaryStart) {
      const sign = state.x > 0 ? -1 : 1;
      const t = clamp((Math.abs(state.x) - boundaryStart) / (maxHalf - boundaryStart), 0, 1.5);
      state.vx += sign * CONFIG.world.softBoundaryMaxPush * t * dt * 2.5;
    }
    if (Math.abs(state.z) > boundaryStart) {
      const sign = state.z > 0 ? -1 : 1;
      const t = clamp((Math.abs(state.z) - boundaryStart) / (maxHalf - boundaryStart), 0, 1.5);
      state.vz += sign * CONFIG.world.softBoundaryMaxPush * t * dt * 2.5;
    }
  }

  // Jump
  if (input.jump && state.grounded && !isAttuning) {
    state.vy = cfg.jumpSpeed;
    state.grounded = false;
  }

  // Gravity
  state.vy -= cfg.gravity * dt;

  // Integrate
  const pos = { x: state.x + state.vx * dt, y: state.y + state.vy * dt, z: state.z + state.vz * dt };

  // Hard world cap
  pos.x = clamp(pos.x, -maxHalf + 1, maxHalf - 1);
  pos.z = clamp(pos.z, -maxHalf + 1, maxHalf - 1);

  const height = isCrouching ? cfg.crouchHeight : cfg.standHeight;
  resolvePlayerCollisions(pos, cfg.radius, height, world, destroyedProps, wards);

  // Terrain ground clamp
  const groundY = getTerrainHeight(pos.x, pos.z, world.seed);
  if (pos.y <= groundY) {
    pos.y = groundY;
    state.vy = 0;
    state.grounded = true;
  } else {
    state.grounded = false;
  }

  state.x = pos.x;
  state.y = pos.y;
  state.z = pos.z;
  state.yaw = input.yaw;
  state.pitch = input.pitch;
}

// Segment vs 3D AABB/OBB (with height) intersection, returns t in [0, 1] or null
function segmentVsOBB(p0, p1, radius, box) {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const dz = p1.z - p0.z;

  // Transform p0 and dir to box local XZ
  const rx0 = p0.x - box.x;
  const rz0 = p0.z - box.z;
  const lx0 = rx0 * box.cos + rz0 * box.sin;
  const lz0 = -rx0 * box.sin + rz0 * box.cos;

  const ldx = dx * box.cos + dz * box.sin;
  const ldz = -dx * box.sin + dz * box.cos;

  const minX = -box.halfW - radius;
  const maxX = box.halfW + radius;
  const minY = box.baseY - radius;
  const maxY = box.topY + radius;
  const minZ = -box.halfD - radius;
  const maxZ = box.halfD + radius;

  let tMin = 0;
  let tMax = 1;

  const axes = [
    [lx0, ldx, minX, maxX],
    [p0.y, dy, minY, maxY],
    [lz0, ldz, minZ, maxZ],
  ];

  for (let i = 0; i < 3; i++) {
    const [o, d, bMin, bMax] = axes[i];
    if (Math.abs(d) < 1e-7) {
      if (o < bMin || o > bMax) return null;
    } else {
      let t1 = (bMin - o) / d;
      let t2 = (bMax - o) / d;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) return null;
    }
  }
  return tMin;
}

// Segment vs vertical cylinder (circle in XZ + baseY..topY)
function segmentVsCylinder(p0, p1, radius, cyl) {
  const rSum = cyl.radius + radius;
  const dx = p1.x - p0.x;
  const dz = p1.z - p0.z;
  const fx = p0.x - cyl.x;
  const fz = p0.z - cyl.z;

  const a = dx * dx + dz * dz;
  let t = null;
  if (a < 1e-7) {
    if (fx * fx + fz * fz <= rSum * rSum) {
      t = 0;
    }
  } else {
    const b = 2 * (fx * dx + fz * dz);
    const c = fx * fx + fz * fz - rSum * rSum;
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      const t0 = (-b - sq) / (2 * a);
      const t1 = (-b + sq) / (2 * a);
      if (t1 >= 0 && t0 <= 1) {
        t = clamp(t0, 0, 1);
      }
    }
  }
  if (t === null) return null;
  const hitY = p0.y + (p1.y - p0.y) * t;
  if (hitY < cyl.baseY - radius || hitY > cyl.topY + radius) return null;
  return t;
}

// Swept sphere vs player capsule (vertical segment from capBase to capTop)
export function sweptSphereVsCapsule(p0, p1, sphereR, playerPos, playerHeight, playerR) {
  // Approximate vertical capsule as cylinder with spherical caps check
  const capLow = playerPos.y + playerR;
  const capHigh = playerPos.y + playerHeight - playerR;
  const rSum = sphereR + playerR;

  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const dz = p1.z - p0.z;

  // First find closest t in XZ
  const fx = p0.x - playerPos.x;
  const fz = p0.z - playerPos.z;
  const aXZ = dx * dx + dz * dz;
  let bestT = null;

  if (aXZ < 1e-7) {
    if (fx * fx + fz * fz <= rSum * rSum) bestT = 0;
  } else {
    const b = 2 * (fx * dx + fz * dz);
    const c = fx * fx + fz * fz - rSum * rSum;
    const disc = b * b - 4 * aXZ * c;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      const t0 = (-b - sq) / (2 * aXZ);
      const t1 = (-b + sq) / (2 * aXZ);
      if (t1 >= 0 && t0 <= 1) {
        // Sample closest point on capsule vertical segment
        const tc = clamp((t0 + t1) * 0.5, 0, 1);
        const segPtY = p0.y + dy * tc;
        const clampedCapY = clamp(segPtY, capLow, capHigh);
        const px = p0.x + dx * clamp(t0, 0, 1);
        const py = p0.y + dy * clamp(t0, 0, 1);
        const pz = p0.z + dz * clamp(t0, 0, 1);
        const dSq = (px - playerPos.x) ** 2 + (py - clampedCapY) ** 2 + (pz - playerPos.z) ** 2;
        if (dSq <= rSum * rSum) {
          bestT = clamp(t0, 0, 1);
        } else {
          // Check mid-t in case sphere entered vertically
          const mx = p0.x + dx * tc;
          const my = p0.y + dy * tc;
          const mz = p0.z + dz * tc;
          const mCapY = clamp(my, capLow, capHigh);
          if ((mx - playerPos.x) ** 2 + (my - mCapY) ** 2 + (mz - playerPos.z) ** 2 <= rSum * rSum) {
            bestT = tc;
          }
        }
      }
    }
  }
  return bestT;
}

// Ray/segment trace against terrain + world colliders + stone wards
export function traceSegmentWorld(p0, p1, radius, world, destroyedProps, wards) {
  let bestT = 2;
  let hitKind = null;
  let hitId = null;

  // Terrain check via 6 sub-steps
  const steps = 6;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const px = p0.x + (p1.x - p0.x) * t;
    const py = p0.y + (p1.y - p0.y) * t;
    const pz = p0.z + (p1.z - p0.z) * t;
    const gy = getTerrainHeight(px, pz, world.seed);
    if (py <= gy + radius * 0.6) {
      // Binary refine
      let lo = (i - 1) / steps;
      let hi = t;
      for (let b = 0; b < 4; b++) {
        const mid = (lo + hi) * 0.5;
        const mx = p0.x + (p1.x - p0.x) * mid;
        const my = p0.y + (p1.y - p0.y) * mid;
        const mz = p0.z + (p1.z - p0.z) * mid;
        if (my <= getTerrainHeight(mx, mz, world.seed) + radius * 0.6) hi = mid;
        else lo = mid;
      }
      bestT = hi;
      hitKind = 'terrain';
      break;
    }
  }

  // World colliders
  for (let i = 0; i < world.colliders.length; i++) {
    const c = world.colliders[i];
    if (!isColliderActive(c, destroyedProps)) continue;
    const t = c.type === 'circle' ? segmentVsCylinder(p0, p1, radius, c) : segmentVsOBB(p0, p1, radius, c);
    if (t !== null && t < bestT) {
      bestT = t;
      hitKind = c.kind;
      hitId = c.id;
    }
  }

  // Dynamic Stone Wards
  if (wards) {
    for (let i = 0; i < wards.length; i++) {
      const w = wards[i];
      if (w.hp <= 0) continue;
      const t = segmentVsOBB(p0, p1, radius, w);
      if (t !== null && t < bestT) {
        bestT = t;
        hitKind = 'ward';
        hitId = w.id;
      }
    }
  }

  if (bestT <= 1) {
    return {
      t: bestT,
      kind: hitKind,
      id: hitId,
      x: p0.x + (p1.x - p0.x) * bestT,
      y: p0.y + (p1.y - p0.y) * bestT,
      z: p0.z + (p1.z - p0.z) * bestT,
    };
  }
  return null;
}

// Simple line-of-sight check between two 3D points (ignores tree canopies? Wait: prompt says "canopies only block sight"!)
export function hasLineOfSight(p0, p1, world, destroyedProps, wards, checkCanopies = true) {
  if (traceSegmentWorld(p0, p1, 0.05, world, destroyedProps, wards)) {
    return false;
  }
  if (checkCanopies) {
    for (let i = 0; i < world.trees.length; i++) {
      const tr = world.trees[i];
      if (destroyedProps && destroyedProps.has(tr.id)) continue;
      const cyl = {
        x: tr.x,
        z: tr.z,
        baseY: tr.y + tr.trunkHeight * 0.75,
        topY: tr.y + tr.trunkHeight + tr.canopyHeight,
        radius: tr.canopyRadius * 0.78,
      };
      if (segmentVsCylinder(p0, p1, 0.05, cyl) !== null) return false;
    }
  }
  return true;
}
