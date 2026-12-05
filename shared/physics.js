// Shared 2.5D physics, movement step, collision resolution, and ray/swept-sphere hits.
// Used identically by server authoritative tick and client prediction.

import { CONFIG, getWorldBounds } from './config.js';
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
  const bounds = getWorldBounds(world.mode || 'pvp');
  const boundaryStart = bounds.softBoundaryStart;
  const maxHalf = bounds.halfSize;

  // Attuning roots the player
  const isAttuning = !!input.attune && state.grounded;
  const isCrouching = !!input.crouch && !isAttuning;
  const isSprinting = !!input.sprint && !isCrouching && !isAttuning && (input.moveF > 0.1 || Math.abs(input.moveR) > 0.1);

  state.crouching = isCrouching;
  state.attuning = isAttuning;

  if (state.knockbackTimer > 0) {
    state.knockbackTimer = Math.max(0, state.knockbackTimer - dt);
  }

  // Windstep active dash overrides normal horizontal velocity
  if (state.dashTimer > 0) {
    state.dashTimer = Math.max(0, state.dashTimer - dt);
    state.vx = state.dashVx;
    state.vz = state.dashVz;
  } else if (state.knockbackTimer > 0) {
    // Preserve horizontal Smash launch momentum cleanly with tiny DI air steer & minimal drag
    const drag = Math.max(0, 1 - 0.55 * dt);
    state.vx *= drag;
    state.vz *= drag;
    const sinY = Math.sin(input.yaw);
    const cosY = Math.cos(input.yaw);
    const diX = (-sinY * input.moveF + cosY * input.moveR) * 2.2 * dt;
    const diZ = (-cosY * input.moveF - sinY * input.moveR) * 2.2 * dt;
    state.vx += diX;
    state.vz += diZ;
  } else {
    const mult = clamp(state.speedMult || 1.0, 0.25, 2.2);
    const baseSpeed = isAttuning
      ? 0
      : isCrouching
      ? cfg.crouchSpeed
      : isSprinting
      ? cfg.sprintSpeed
      : cfg.walkSpeed;
    const speed = baseSpeed * mult;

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
  const groundY = getTerrainHeight(pos.x, pos.z, world.seed, world.mode || 'pvp');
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
export function segmentVsOBB(p0, p1, radius, box) {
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

// Swept sphere vs player capsule (exact minimum distance between segment p0..p1 and vertical segment capLow..capHigh)
export function sweptSphereVsCapsule(p0, p1, sphereR, playerPos, playerHeight, playerR) {
  const capLow = playerPos.y + playerR;
  const capHigh = Math.max(capLow, playerPos.y + playerHeight - playerR);
  const rSum = sphereR + playerR;
  const rSumSq = rSum * rSum;

  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const dz = p1.z - p0.z;

  // Test earliest t along segment using 4 samples + closest XZ analytical candidate
  const fx = p0.x - playerPos.x;
  const fz = p0.z - playerPos.z;
  const aXZ = dx * dx + dz * dz;

  const candidates = [0, 0.25, 0.5, 0.75, 1];
  if (aXZ > 1e-7) {
    const b = 2 * (fx * dx + fz * dz);
    const c = fx * fx + fz * fz - rSumSq;
    const disc = b * b - 4 * aXZ * c;
    if (disc < 0) return null;
    const sq = Math.sqrt(disc);
    const t0 = (-b - sq) / (2 * aXZ);
    const t1 = (-b + sq) / (2 * aXZ);
    if (t1 < 0 || t0 > 1) return null;
    const clamped0 = clamp(t0, 0, 1);
    const clamped1 = clamp(t1, 0, 1);
    candidates.unshift(clamped0, (clamped0 + clamped1) * 0.5, clamped1);
  } else {
    if (fx * fx + fz * fz > rSumSq) return null;
  }

  let bestT = null;
  for (let i = 0; i < candidates.length; i++) {
    const t = candidates[i];
    const px = p0.x + dx * t;
    const py = p0.y + dy * t;
    const pz = p0.z + dz * t;
    const capY = clamp(py, capLow, capHigh);
    const dSq = (px - playerPos.x) ** 2 + (py - capY) ** 2 + (pz - playerPos.z) ** 2;
    if (dSq <= rSumSq) {
      if (bestT === null || t < bestT) bestT = t;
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
  const worldMode = world.mode || 'pvp';
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const px = p0.x + (p1.x - p0.x) * t;
    const py = p0.y + (p1.y - p0.y) * t;
    const pz = p0.z + (p1.z - p0.z) * t;
    const gy = getTerrainHeight(px, pz, world.seed, worldMode);
    if (py <= gy + radius * 0.6) {
      // Binary refine
      let lo = (i - 1) / steps;
      let hi = t;
      for (let b = 0; b < 4; b++) {
        const mid = (lo + hi) * 0.5;
        const mx = p0.x + (p1.x - p0.x) * mid;
        const my = p0.y + (p1.y - p0.y) * mid;
        const mz = p0.z + (p1.z - p0.z) * mid;
        if (my <= getTerrainHeight(mx, mz, world.seed, worldMode) + radius * 0.6) hi = mid;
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

// Simple line-of-sight check between two 3D points (canopies and Firewalls can block sight)
export function hasLineOfSight(p0, p1, world, destroyedProps, wards, checkCanopies = true, sightWalls = null) {
  if (traceSegmentWorld(p0, p1, 0.05, world, destroyedProps, wards)) {
    return false;
  }
  if (sightWalls) {
    for (let i = 0; i < sightWalls.length; i++) {
      const fw = sightWalls[i];
      if (fw.kind === 'firewall' && fw.ttl > 0 && segmentVsOBB(p0, p1, 0.04, fw) !== null) {
        return false;
      }
    }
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

export function computeCameraPose(state, shoulderVal, world, destroyedProps, wards) {
  const camCfg = CONFIG.camera;
  const sh = clamp(Number.isFinite(shoulderVal) ? shoulderVal : (state.shoulder === -1 ? -1 : 1), -1, 1);
  const eyeH = state.crouching ? camCfg.heightCrouching : camCfg.heightStanding;
  const pivot = { x: state.x, y: state.y + eyeH, z: state.z };

  const cosP = Math.cos(state.pitch);
  const sinP = Math.sin(state.pitch);
  const sinY = Math.sin(state.yaw);
  const cosY = Math.cos(state.yaw);

  const lookDir = {
    x: -sinY * cosP,
    y: sinP,
    z: -cosY * cosP,
  };
  const right = { x: cosY, y: 0, z: -sinY };

  const desired = {
    x: pivot.x - lookDir.x * camCfg.distance + right.x * camCfg.shoulderOffset * sh,
    y: pivot.y - lookDir.y * camCfg.distance + 0.15,
    z: pivot.z - lookDir.z * camCfg.distance + right.z * camCfg.shoulderOffset * sh,
  };

  let camPos = desired;
  if (world) {
    const hit = traceSegmentWorld(pivot, desired, camCfg.collisionRadius, world, destroyedProps, wards);
    if (hit) {
      camPos = {
        x: hit.x + lookDir.x * 0.16,
        y: Math.max(hit.y + 0.1, pivot.y - 0.5),
        z: hit.z + lookDir.z * 0.16,
      };
    }
  }

  const muzzle = {
    x: state.x + right.x * 0.42 * sh - sinY * 0.55,
    y: state.y + (state.crouching ? 0.95 : 1.42),
    z: state.z + right.z * 0.42 * sh - cosY * 0.55,
  };

  return { pivot, camPos, lookDir, right, muzzle, shoulder: sh };
}

export function computeCrosshairWorldHit(
  pose,
  maxDist = 110,
  world,
  destroyedProps,
  wards,
  targets = null,
  ignoreId = null
) {
  const { pivot, camPos, lookDir, muzzle } = pose;
  const farEnd = {
    x: camPos.x + lookDir.x * maxDist,
    y: camPos.y + lookDir.y * maxDist,
    z: camPos.z + lookDir.z * maxDist,
  };

  const worldHit = world ? traceSegmentWorld(camPos, farEnd, 0.04, world, destroyedProps, wards) : null;
  let bestT = worldHit ? worldHit.t : 2;
  let hitKind = worldHit ? worldHit.kind : null;
  let hitId = worldHit ? worldHit.id : null;
  let hitTarget = null;

  if (targets) {
    for (let i = 0; i < targets.length; i++) {
      const tgt = targets[i];
      if (!tgt || tgt.id === ignoreId) continue;
      if (tgt.alive === false || tgt.downed) continue;
      if (tgt.hp !== undefined && tgt.hp <= 0) continue;

      const h = tgt.height !== undefined ? tgt.height : (tgt.crouching ? CONFIG.player.crouchHeight : CONFIG.player.standHeight);
      const r = tgt.radius !== undefined ? tgt.radius : CONFIG.player.radius;
      const t = sweptSphereVsCapsule(camPos, farEnd, 0.04, tgt, h, r);
      if (t !== null && t < bestT) {
        const px = camPos.x + (farEnd.x - camPos.x) * t;
        const py = camPos.y + (farEnd.y - camPos.y) * t;
        const pz = camPos.z + (farEnd.z - camPos.z) * t;
        // Only converge on targets in front of the player's eye pivot
        const fwdDot = (px - pivot.x) * lookDir.x + (py - pivot.y) * lookDir.y + (pz - pivot.z) * lookDir.z;
        if (fwdDot > 0.25) {
          bestT = t;
          hitKind = 'target';
          hitId = tgt.id;
          hitTarget = tgt;
        }
      }
    }
  }

  let point;
  let dist;
  if (bestT <= 1) {
    point = {
      x: camPos.x + (farEnd.x - camPos.x) * bestT,
      y: camPos.y + (farEnd.y - camPos.y) * bestT,
      z: camPos.z + (farEnd.z - camPos.z) * bestT,
    };
    dist = bestT * maxDist;
    // Prevent backward shot if geometry is closer to camera than the muzzle plane
    const muzzleFwd = (point.x - muzzle.x) * lookDir.x + (point.y - muzzle.y) * lookDir.y + (point.z - muzzle.z) * lookDir.z;
    if (muzzleFwd < 0.2) {
      // Shift spawn origin back toward eye pivot so point-blank shots travel forward cleanly along lookDir
      const dx = point.x - pivot.x;
      const dy = point.y - pivot.y;
      const dz = point.z - pivot.z;
      const dLen = Math.hypot(dx, dy, dz);
      if (dLen > 0.2) {
        return {
          point,
          dist,
          hitKind,
          hitId,
          hitTarget,
          spawnOrigin: { x: pivot.x, y: pivot.y - 0.12, z: pivot.z },
          shotDir: { x: dx / dLen, y: dy / dLen, z: dz / dLen },
        };
      }
    }
  } else {
    point = farEnd;
    dist = maxDist;
  }

  const dx = point.x - muzzle.x;
  const dy = point.y - muzzle.y;
  const dz = point.z - muzzle.z;
  const len = Math.hypot(dx, dy, dz) || 1;
  return {
    point,
    dist,
    hitKind,
    hitId,
    hitTarget,
    spawnOrigin: muzzle,
    shotDir: { x: dx / len, y: dy / len, z: dz / len },
  };
}

export function findNearestMorphableProp(world, x, z, destroyedProps, maxDist = CONFIG.prophunt.morphRange) {
  if (!world) return null;
  let best = null;
  let bestDist = maxDist;

  for (const r of world.rocks || []) {
    if (destroyedProps && destroyedProps.has(r.id)) continue;
    const d = Math.max(0, Math.hypot(r.x - x, r.z - z) - (r.radius || 1) * 0.5);
    if (d < bestDist) {
      bestDist = d;
      best = {
        id: r.id,
        kind: 'rock',
        label: 'Boulder',
        variant: r.variant || 0,
        scale: clamp(r.radius || 1.2, 0.7, 2.2),
        dist: d,
      };
    }
  }

  for (const t of world.trees || []) {
    if (destroyedProps && destroyedProps.has(t.id)) continue;
    const d = Math.hypot(t.x - x, t.z - z);
    if (d < bestDist) {
      bestDist = d;
      best = {
        id: t.id,
        kind: 'tree',
        label: 'Meadow Tree',
        variant: t.variant || 0,
        scale: clamp(t.scale || 1.0, 0.6, 1.3),
        dist: d,
      };
    }
  }

  for (const c of world.cottages || []) {
    if (c.isTreeCottage) continue;
    const footprintPad = Math.max(c.width || 6, c.depth || 6) * 0.5;
    const d = Math.max(0, Math.hypot(c.x - x, c.z - z) - footprintPad);
    if (d < bestDist) {
      bestDist = d;
      best = {
        id: c.id,
        kind: 'cottage',
        label: 'Cottage',
        variant: c.hasRoof ? 1 : 0,
        scale: 0.42,
        dist: d,
      };
    }
  }

  return best;
}

export function getTreeCottageActorPose(tc, isLeft, startPos, elapsed, world) {
  if (!tc) return null;
  const smooth = (a, b, x) => {
    const u = clamp((x - a) / (b - a), 0, 1);
    return u * u * (3 - 2 * u);
  };

  const lxTarget = isLeft ? -0.43 : 0.43;
  const lzStart = 4.35;
  const lzEnd = -0.45;

  const startWorldX = tc.x + lxTarget * tc.cos - lzStart * tc.sin;
  const startWorldZ = tc.z + lxTarget * tc.sin + lzStart * tc.cos;
  const endWorldX = tc.x + lxTarget * tc.cos - lzEnd * tc.sin;
  const endWorldZ = tc.z + lxTarget * tc.sin + lzEnd * tc.cos;

  let wx, wz;
  if (elapsed < 0.9 && startPos) {
    const t = smooth(0.0, 0.9, elapsed);
    wx = startPos.x + (startWorldX - startPos.x) * t;
    wz = startPos.z + (startWorldZ - startPos.z) * t;
  } else if (elapsed < 1.55) {
    wx = startWorldX;
    wz = startWorldZ;
  } else if (elapsed < 5.05) {
    const t = smooth(1.55, 5.05, elapsed);
    wx = startWorldX + (endWorldX - startWorldX) * t;
    wz = startWorldZ + (endWorldZ - startWorldZ) * t;
  } else {
    wx = endWorldX;
    wz = endWorldZ;
  }

  const wy = world ? getTerrainHeight(wx, wz, world.seed, world.mode || 'pvp') : tc.y;
  return {
    x: wx,
    y: wy,
    z: wz,
    yaw: -tc.rotY,
  };
}

export function resolveGroundTarget(state, pose, maxRange, defaultDist, world, destroyedProps, wards) {
  const { camPos, lookDir } = pose;
  const bounds = getWorldBounds(world.mode || 'pvp');
  const rayDist = Math.max(maxRange + 8, 65);
  const farEnd = {
    x: camPos.x + lookDir.x * rayDist,
    y: camPos.y + lookDir.y * rayDist,
    z: camPos.z + lookDir.z * rayDist,
  };
  const hit = traceSegmentWorld(camPos, farEnd, 0.08, world, destroyedProps, wards);
  let tx, tz;
  let outOfRange = false;

  if (hit) {
    tx = hit.x;
    tz = hit.z;
    const distFromCaster = Math.hypot(tx - state.x, tz - state.z);
    if (distFromCaster > maxRange) {
      outOfRange = true;
      const s = maxRange / distFromCaster;
      tx = state.x + (tx - state.x) * s;
      tz = state.z + (tz - state.z) * s;
    }
  } else {
    // Looking above horizon: project forward along lookDir XZ up to defaultDist or maxRange
    const hLen = Math.hypot(lookDir.x, lookDir.z);
    const fx = hLen > 0.01 ? lookDir.x / hLen : -Math.sin(state.yaw);
    const fz = hLen > 0.01 ? lookDir.z / hLen : -Math.cos(state.yaw);
    const dist = defaultDist ? Math.min(maxRange, Math.max(defaultDist, maxRange * 0.85)) : maxRange;
    outOfRange = lookDir.y > 0.05;
    tx = state.x + fx * dist;
    tz = state.z + fz * dist;
  }

  // Ensure placement is at least 1.4m from caster for wall/ward slabs unless Healing Spring
  if (defaultDist && defaultDist >= 2.8) {
    const dC = Math.hypot(tx - state.x, tz - state.z);
    if (dC < 1.6) {
      const sinY = Math.sin(state.yaw);
      const cosY = Math.cos(state.yaw);
      tx = state.x - sinY * defaultDist;
      tz = state.z - cosY * defaultDist;
    }
  }

  tx = clamp(tx, -bounds.halfSize + 4, bounds.halfSize - 4);
  tz = clamp(tz, -bounds.halfSize + 4, bounds.halfSize - 4);
  const ty = getTerrainHeight(tx, tz, world.seed, world.mode || 'pvp');
  return { x: tx, y: ty, z: tz, outOfRange };
}

export function computeArcLaunchVelocity(shotDir, speed, upBoost = 4.2) {
  return {
    vx: shotDir.x * speed,
    vy: shotDir.y * speed + upBoost,
    vz: shotDir.z * speed,
  };
}
