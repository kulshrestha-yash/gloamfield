// Procedural deterministic world generator for GLOAMFIELD.
// Uses SeededRNG only — identical output on server and every client.

import { CONFIG, getWorldBounds } from './config.js';
import { SeededRNG } from './rng.js';
import { getTerrainHeight } from './heightmap.js';

function dist2D(ax, az, bx, bz) {
  return Math.hypot(ax - bx, az - bz);
}

function createOBB(id, x, z, baseY, width, thickness, height, rotY, kind, propId = null, destructible = false) {
  return {
    id,
    kind,
    propId,
    destructible: !!destructible,
    type: 'box',
    x,
    z,
    baseY,
    topY: baseY + height,
    halfW: width * 0.5,
    halfD: thickness * 0.5,
    height,
    rotY,
    cos: Math.cos(rotY),
    sin: Math.sin(rotY),
  };
}

function addTreeCottageToWorld({ cx, cz, rotY, seed, mode, nextId, colliders, cottages }) {
  const cfg = CONFIG.treeCottage;
  const cy = getTerrainHeight(cx, cz, seed, mode);
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const localToWorld = (lx, lz) => ({
    x: cx + lx * cos - lz * sin,
    z: cz + lx * sin + lz * cos,
  });

  const cid = nextId('tree_cottage');
  const R = 4.2;
  const thick = 0.95;
  const wallH = cfg.wallH;
  const doorW = 2.6;
  const doorH = cfg.doorH;

  const addSeg = (lx, lz, segW, segD, baseOffsetY, segH, localRot = 0, kind = 'tree_cottage') => {
    const p = localToWorld(lx, lz);
    const obb = createOBB(nextId('tcseg'), p.x, p.z, cy + baseOffsetY, segW, segD, segH, rotY + localRot, kind, cid, false);
    colliders.push(obb);
  };

  // Hollow octagonal trunk walls (all indestructible)
  // Back (-Z), Left (-X), Right (+X)
  addSeg(0, -R, 3.8, thick, -1.5, wallH + 1.8);
  addSeg(-R, 0, thick, 3.8, -1.5, wallH + 1.8);
  addSeg(R, 0, thick, 3.8, -1.5, wallH + 1.8);

  // 4 diagonal corners
  const diag = R * Math.SQRT1_2;
  addSeg(diag, diag, 3.45, thick, -1.5, wallH + 1.8, -Math.PI / 4);
  addSeg(diag, -diag, 3.45, thick, -1.5, wallH + 1.8, Math.PI / 4);
  addSeg(-diag, -diag, 3.45, thick, -1.5, wallH + 1.8, -Math.PI / 4);
  addSeg(-diag, diag, 3.45, thick, -1.5, wallH + 1.8, Math.PI / 4);

  // Front (+Z) doorway jambs + overhead lintel
  addSeg(-(doorW * 0.5 + 0.55), R, 1.1, thick, -1.5, wallH + 1.8);
  addSeg(doorW * 0.5 + 0.55, R, 1.1, thick, -1.5, wallH + 1.8);
  addSeg(0, R, doorW, thick, doorH, wallH - doorH + 0.3);

  const treeCottage = {
    id: cid,
    isTreeCottage: true,
    destructible: false,
    x: cx,
    z: cz,
    y: cy,
    rotY,
    cos,
    sin,
    width: cfg.width,
    depth: cfg.depth,
    innerRadius: cfg.innerRadius,
    outerRadius: cfg.outerRadius,
    wallH,
    thick,
    doorW,
    doorH,
    ringRadius: R,
    hasRoof: true,
  };
  cottages.push(treeCottage);
  return treeCottage;
}

export function generateWorld(seed = CONFIG.world.defaultSeed, mode = 'pvp') {
  const rng = new SeededRNG(seed);
  const isPropHunt = mode === 'prophunt';
  const isShrutiMode = CONFIG.shrutiModes.includes(mode);
  const half = getWorldBounds(mode).halfSize;

  const wells = [];
  const cottages = [];
  const walls = [];
  const trees = [];
  const rocks = [];
  const colliders = [];
  const propsById = new Map();
  let treeCottage = null;

  let propCounter = 1;
  const nextId = (prefix) => `${prefix}_${propCounter++}`;

  if (mode === 'knockback') {
    const wx = 0;
    const wz = 0;
    const wy = getTerrainHeight(wx, wz, seed, mode);
    const ringRadius = 6.4;
    const pillarCount = 6;
    const pillarOffset = rng.range(0, Math.PI * 2);
    const pillars = [];

    for (let p = 0; p < pillarCount; p++) {
      const pa = pillarOffset + (p / pillarCount) * Math.PI * 2;
      const px = wx + Math.cos(pa) * ringRadius;
      const pz = wz + Math.sin(pa) * ringRadius;
      const py = getTerrainHeight(px, pz, seed, mode);
      const pr = 0.72;
      const ph = 3.4;
      const pid = nextId('well_pillar');
      const pillar = { id: pid, x: px, z: pz, y: py, radius: pr, height: ph, rotY: pa };
      pillars.push(pillar);
      colliders.push({
        id: pid,
        kind: 'well_pillar',
        type: 'circle',
        x: px,
        z: pz,
        baseY: py - 0.5,
        topY: py + ph,
        radius: pr,
        destructible: false,
      });
    }

    wells.push({ id: nextId('well'), index: 0, x: wx, z: wz, y: wy, radius: ringRadius, pillars });

    // Exclusive For-Shruti Easter Egg: Indestructible Tree-Cottage tucked on the north rim of the arena plateau
    treeCottage = addTreeCottageToWorld({
      cx: 0,
      cz: -11.2,
      rotY: 0,
      seed,
      mode,
      nextId,
      colliders,
      cottages,
    });

    // Light tactical boulders along the plateau mid-ring (r ~ 14.5m)
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.35;
      const r = 14.5 + (i % 2) * 2.2;
      const rx = Math.cos(a) * r;
      const rz = Math.sin(a) * r;
      if (dist2D(rx, rz, treeCottage.x, treeCottage.z) < 6.4) continue;
      const ry = getTerrainHeight(rx, rz, seed, mode);
      const radius = 1.25;
      const height = 1.5;
      const rid = nextId('rock');
      const rock = { id: rid, kind: 'rock', destructible: false, x: rx, z: rz, y: ry, radius, height, rotY: a, variant: i % 4 };
      rocks.push(rock);
      propsById.set(rid, rock);
      colliders.push({
        id: rid,
        propId: rid,
        kind: 'rock',
        type: 'circle',
        x: rx,
        z: rz,
        baseY: ry - 0.5,
        topY: ry + height * 0.9,
        radius: radius * 0.85,
        destructible: false,
      });
    }

    const spawns = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const sx = Math.cos(a) * 18.0;
      const sz = Math.sin(a) * 18.0;
      if (dist2D(sx, sz, treeCottage.x, treeCottage.z) < 6.0) continue;
      spawns.push({ x: sx, z: sz, y: getTerrainHeight(sx, sz, seed, mode) });
    }

    return {
      seed,
      mode,
      wells,
      cottages,
      treeCottage,
      walls,
      trees,
      rocks,
      colliders,
      propsById,
      spawns,
    };
  }

  // 1. Standing Stone Circles ("Wells"): 1 near center, outer wells scaled to map size
  const wellTargets = [
    { x: rng.range(-5, 5), z: rng.range(-5, 5) }, // Central Well
  ];
  const wellCount = isPropHunt ? 3 : CONFIG.world.wellCount;
  const baseAngle = rng.range(0, Math.PI * 2);
  for (let i = 1; i < wellCount; i++) {
    const a = baseAngle + ((i - 1) / (wellCount - 1)) * Math.PI * 2 + rng.range(-0.25, 0.25);
    const r = isPropHunt ? rng.range(24, 34) : rng.range(48, 74);
    wellTargets.push({ x: Math.cos(a) * r, z: Math.sin(a) * r });
  }

  for (let i = 0; i < wellTargets.length; i++) {
    const wx = wellTargets[i].x;
    const wz = wellTargets[i].z;
    const wy = getTerrainHeight(wx, wz, seed, mode);
    const ringRadius = rng.range(6.2, 7.4);
    const pillarCount = 6;
    const pillarOffset = rng.range(0, Math.PI * 2);
    const pillars = [];

    for (let p = 0; p < pillarCount; p++) {
      const pa = pillarOffset + (p / pillarCount) * Math.PI * 2;
      const px = wx + Math.cos(pa) * ringRadius;
      const pz = wz + Math.sin(pa) * ringRadius;
      const py = getTerrainHeight(px, pz, seed, mode);
      const pr = rng.range(0.68, 0.92);
      const ph = rng.range(3.6, 5.2);
      const pid = nextId('well_pillar');
      const pillar = {
        id: pid,
        x: px,
        z: pz,
        y: py,
        radius: pr,
        height: ph,
        rotY: pa + rng.range(-0.2, 0.2),
      };
      pillars.push(pillar);
      colliders.push({
        id: pid,
        kind: 'well_pillar',
        type: 'circle',
        x: px,
        z: pz,
        baseY: py - 0.5,
        topY: py + ph,
        radius: pr,
        destructible: false,
      });
    }

    wells.push({
      id: nextId('well'),
      index: i,
      x: wx,
      z: wz,
      y: wy,
      radius: ringRadius,
      pillars,
    });
  }

  const nearWell = (x, z, pad = 12) =>
    wells.some((w) => dist2D(x, z, w.x, w.z) < w.radius + pad);

  // 2. Cottages (~8 standard, ~5 compact Prop Hunt)
  // In "For Shruti" modes, replace the central-most cottage with the Indestructible Tree-Cottage.
  const villageCenter = isPropHunt ? { x: -22, z: -18 } : { x: -42, z: -34 };
  const targetCottages = isPropHunt ? 5 : CONFIG.world.cottageCount;
  const cottageSpots = [];
  const centralWell = wells[0] || { x: 0, z: 0, radius: 7 };

  if (isShrutiMode) {
    let bestSpot = null;
    for (let attempt = 0; attempt < 24; attempt++) {
      const a = rng.range(0, Math.PI * 2);
      const r = centralWell.radius + rng.range(9.5, 13.5);
      const cx = centralWell.x + Math.cos(a) * r;
      const cz = centralWell.z + Math.sin(a) * r;
      if (nearWell(cx, cz, 8.5)) continue;
      if (Math.abs(cx) > half - 14 || Math.abs(cz) > half - 14) continue;
      const rotY = Math.atan2(-(centralWell.x - cx), centralWell.z - cz);
      bestSpot = { x: cx, z: cz, rotY, isTreeCottage: true };
      break;
    }
    if (!bestSpot) {
      const cx = centralWell.x;
      const cz = centralWell.z - (centralWell.radius + 10.5);
      bestSpot = { x: cx, z: cz, rotY: 0, isTreeCottage: true };
    }
    cottageSpots.push(bestSpot);
  }

  for (let i = cottageSpots.length; i < targetCottages; i++) {
    for (let attempt = 0; attempt < 40; attempt++) {
      let cx, cz;
      if (i < (isPropHunt ? 2 : 4)) {
        // Ruined village cluster
        const a = rng.range(0, Math.PI * 2);
        const r = isPropHunt ? rng.range(8, 16) : rng.range(9, 28);
        cx = villageCenter.x + Math.cos(a) * r;
        cz = villageCenter.z + Math.sin(a) * r;
      } else {
        const pad = isPropHunt ? 14 : 20;
        cx = rng.range(-half + pad, half - pad);
        cz = rng.range(-half + pad, half - pad);
      }
      if (nearWell(cx, cz, 11)) continue;
      if (cottageSpots.some((c) => dist2D(cx, cz, c.x, c.z) < 14)) continue;
      cottageSpots.push({ x: cx, z: cz, isTreeCottage: false });
      break;
    }
  }

  for (const spot of cottageSpots) {
    if (spot.isTreeCottage) {
      treeCottage = addTreeCottageToWorld({
        cx: spot.x,
        cz: spot.z,
        rotY: spot.rotY,
        seed,
        mode,
        nextId,
        colliders,
        cottages,
      });
      continue;
    }
    const cid = nextId('cottage');
    const cx = spot.x;
    const cz = spot.z;
    const cy = getTerrainHeight(cx, cz, seed, mode);
    const rotY = rng.range(0, Math.PI * 2);
    const width = rng.range(6.4, 7.6);
    const depth = rng.range(5.6, 6.8);
    const wallH = 3.1;
    const thick = 0.48;
    const doorW = 1.9;
    const winW = 1.6;
    const sillH = 1.05;
    const lintelBottom = 2.25;
    const hasRoof = rng.chance(0.7); // Some ruined cottages are roofless

    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    const localToWorld = (lx, lz) => ({
      x: cx + lx * cos - lz * sin,
      z: cz + lx * sin + lz * cos,
    });

    const segments = [];
    const addSegment = (lx, lz, segW, segD, baseOffsetY, segH, kind = 'cottage_wall') => {
      const p = localToWorld(lx, lz);
      const obb = createOBB(nextId('cseg'), p.x, p.z, cy + baseOffsetY, segW, segD, segH, rotY, kind);
      segments.push(obb);
      colliders.push(obb);
    };

    const hw = width * 0.5;
    const hd = depth * 0.5;

    // Front wall (+Z local): doorway in center
    const frontSideW = (width - doorW) * 0.5;
    addSegment(-(doorW * 0.5 + frontSideW * 0.5), hd, frontSideW, thick, -0.8, wallH + 0.8);
    addSegment(doorW * 0.5 + frontSideW * 0.5, hd, frontSideW, thick, -0.8, wallH + 0.8);
    // Door lintel above doorway
    addSegment(0, hd, doorW, thick, 2.35, wallH - 2.35);

    // Back wall (-Z local): window gap in center
    const backSideW = (width - winW) * 0.5;
    addSegment(-(winW * 0.5 + backSideW * 0.5), -hd, backSideW, thick, -0.8, wallH + 0.8);
    addSegment(winW * 0.5 + backSideW * 0.5, -hd, backSideW, thick, -0.8, wallH + 0.8);
    addSegment(0, -hd, winW, thick, -0.8, sillH + 0.8, 'cottage_sill');
    addSegment(0, -hd, winW, thick, lintelBottom, wallH - lintelBottom);

    // Side walls (+/-X local): window gaps
    const sideSegD = (depth - winW) * 0.5;
    for (const side of [-1, 1]) {
      const sx = side * hw;
      addSegment(sx, -(winW * 0.5 + sideSegD * 0.5), thick, sideSegD, -0.8, wallH + 0.8);
      addSegment(sx, winW * 0.5 + sideSegD * 0.5, thick, sideSegD, -0.8, wallH + 0.8);
      addSegment(sx, 0, thick, winW, -0.8, sillH + 0.8, 'cottage_sill');
      addSegment(sx, 0, thick, winW, lintelBottom, wallH - lintelBottom);
    }

    cottages.push({
      id: cid,
      x: cx,
      z: cz,
      y: cy,
      rotY,
      width,
      depth,
      wallH,
      thick,
      doorW,
      winW,
      sillH,
      lintelBottom,
      hasRoof,
    });
  }

  const nearCottage = (x, z, pad = 6.5) =>
    cottages.some((c) => dist2D(x, z, c.x, c.z) < Math.max(c.width, c.depth) * 0.7 + pad);

  // 3. Broken stone walls
  const targetWalls = isPropHunt ? 11 : CONFIG.world.wallCount;
  for (let i = 0; i < targetWalls; i++) {
    for (let attempt = 0; attempt < 25; attempt++) {
      let wx, wz;
      if (i < (isPropHunt ? 4 : 9)) {
        const a = rng.range(0, Math.PI * 2);
        const r = isPropHunt ? rng.range(8, 22) : rng.range(8, 34);
        wx = villageCenter.x + Math.cos(a) * r;
        wz = villageCenter.z + Math.sin(a) * r;
      } else {
        const wPad = isPropHunt ? 10 : 16;
        wx = rng.range(-half + wPad, half - wPad);
        wz = rng.range(-half + wPad, half - wPad);
      }
      if (nearWell(wx, wz, 8) || nearCottage(wx, wz, 4.5)) continue;
      if (walls.some((w) => dist2D(wx, wz, w.x, w.z) < 6.5)) continue;

      const wy = getTerrainHeight(wx, wz, seed, mode);
      const length = rng.range(4.2, 8.2);
      const thickness = rng.range(0.55, 0.85);
      const height = rng.range(1.4, 2.5);
      const rotY = rng.range(0, Math.PI * 2);
      const wid = nextId('wall');

      const obb = createOBB(wid, wx, wz, wy - 0.6, length, thickness, height + 0.6, rotY, 'ruin_wall');
      colliders.push(obb);
      walls.push({
        id: wid,
        x: wx,
        z: wz,
        y: wy,
        length,
        thickness,
        height,
        rotY,
      });
      break;
    }
  }

  // 4. Grove centers for uneven density (dense forests vs open meadow)
  const groves = isPropHunt
    ? [
        { x: 24, z: -24, radius: 18, weight: 0.92 },
        { x: -26, z: 22, radius: 18, weight: 0.92 },
        { x: 22, z: 26, radius: 16, weight: 0.85 },
        { x: -4, z: 32, radius: 15, weight: 0.78 },
      ]
    : [
        { x: 52, z: -48, radius: 32, weight: 0.92 },
        { x: -58, z: 46, radius: 34, weight: 0.92 },
        { x: 44, z: 54, radius: 28, weight: 0.85 },
        { x: -8, z: 68, radius: 24, weight: 0.78 },
      ];

  const groveDensityAt = (x, z) => {
    let d = 0.08; // sparse open meadow baseline
    for (const g of groves) {
      const dist = dist2D(x, z, g.x, g.z);
      if (dist < g.radius) {
        const t = 1 - dist / g.radius;
        d = Math.max(d, g.weight * t);
      }
    }
    return d;
  };

  // 5. Trees (destructible by Cataclysm, return after 90s)
  const targetTrees = isPropHunt ? 68 : CONFIG.world.treeCount;
  const edgePad = isPropHunt ? 7 : 12;
  for (let i = 0; i < targetTrees; i++) {
    for (let attempt = 0; attempt < 30; attempt++) {
      let tx, tz;
      if (rng.chance(0.76)) {
        const g = rng.pick(groves);
        const a = rng.range(0, Math.PI * 2);
        const r = Math.sqrt(rng.next()) * g.radius;
        tx = g.x + Math.cos(a) * r;
        tz = g.z + Math.sin(a) * r;
      } else {
        tx = rng.range(-half + edgePad, half - edgePad);
        tz = rng.range(-half + edgePad, half - edgePad);
        if (!rng.chance(groveDensityAt(tx, tz) + 0.14)) continue;
      }

      if (Math.abs(tx) > half - edgePad || Math.abs(tz) > half - edgePad) continue;
      if (nearWell(tx, tz, 6.5) || nearCottage(tx, tz, 4.5)) continue;
      if (trees.some((t) => dist2D(tx, tz, t.x, t.z) < 4.2)) continue;

      const ty = getTerrainHeight(tx, tz, seed, mode);
      const scale = rng.range(0.82, 1.42);
      const trunkRadius = 0.42 * scale;
      const trunkHeight = 3.8 * scale;
      const canopyRadius = 2.6 * scale;
      const canopyHeight = 4.4 * scale;
      const tid = nextId('tree');

      const tree = {
        id: tid,
        kind: 'tree',
        destructible: true,
        x: tx,
        z: tz,
        y: ty,
        scale,
        trunkRadius,
        trunkHeight,
        canopyRadius,
        canopyHeight,
        rotY: rng.range(0, Math.PI * 2),
        variant: rng.int(0, 2),
      };
      trees.push(tree);
      propsById.set(tid, tree);
      // Only the trunk blocks spells & movement; canopy only blocks sight
      colliders.push({
        id: tid,
        propId: tid,
        kind: 'tree_trunk',
        type: 'circle',
        x: tx,
        z: tz,
        baseY: ty - 0.4,
        topY: ty + trunkHeight,
        radius: trunkRadius,
        destructible: true,
      });
      break;
    }
  }

  // 6. Rock clusters in several sizes (destructible by Cataclysm, return after 90s)
  const clusterCount = isPropHunt ? 14 : 26;
  const clusterCenters = [];
  for (let c = 0; c < clusterCount; c++) {
    const pad = isPropHunt ? 9 : 18;
    const cx = rng.range(-half + pad, half - pad);
    const cz = rng.range(-half + pad, half - pad);
    if (!nearWell(cx, cz, 7) && !nearCottage(cx, cz, 5)) {
      clusterCenters.push({ x: cx, z: cz });
    }
  }

  const targetRocks = isPropHunt ? 48 : CONFIG.world.rockCount;
  const rockPad = isPropHunt ? 7 : 12;
  for (let i = 0; i < targetRocks; i++) {
    for (let attempt = 0; attempt < 25; attempt++) {
      let rx, rz;
      if (clusterCenters.length > 0 && rng.chance(0.74)) {
        const cl = rng.pick(clusterCenters);
        const a = rng.range(0, Math.PI * 2);
        const r = rng.range(0.8, 7.5);
        rx = cl.x + Math.cos(a) * r;
        rz = cl.z + Math.sin(a) * r;
      } else {
        rx = rng.range(-half + rockPad, half - rockPad);
        rz = rng.range(-half + rockPad, half - rockPad);
      }

      if (Math.abs(rx) > half - rockPad || Math.abs(rz) > half - rockPad) continue;
      if (nearWell(rx, rz, 5.5) || nearCottage(rx, rz, 4.0)) continue;
      if (trees.some((t) => dist2D(rx, rz, t.x, t.z) < 2.2)) continue;
      if (rocks.some((r) => dist2D(rx, rz, r.x, r.z) < r.radius + 1.2)) continue;

      const sizeRoll = rng.next();
      const radius = sizeRoll < 0.45 ? rng.range(0.75, 1.3) : sizeRoll < 0.85 ? rng.range(1.4, 2.3) : rng.range(2.4, 3.3);
      const height = radius * rng.range(0.95, 1.45);
      const ry = getTerrainHeight(rx, rz, seed, mode);
      const rid = nextId('rock');

      const rock = {
        id: rid,
        kind: 'rock',
        destructible: true,
        x: rx,
        z: rz,
        y: ry,
        radius,
        height,
        rotY: rng.range(0, Math.PI * 2),
        variant: rng.int(0, 3),
      };
      rocks.push(rock);
      propsById.set(rid, rock);
      colliders.push({
        id: rid,
        propId: rid,
        kind: 'rock',
        type: 'circle',
        x: rx,
        z: rz,
        baseY: ry - 0.5,
        topY: ry + height * 0.92,
        radius: radius * 0.88,
        destructible: true,
      });
      break;
    }
  }

  // 7. Spawn points (16 spread across the meadow, clear of colliders)
  const spawns = [];
  for (let i = 0; i < 16; i++) {
    const angle = (i / 16) * Math.PI * 2 + rng.range(-0.15, 0.15);
    const radius = isPropHunt
      ? (i % 2 === 0 ? rng.range(14, 26) : rng.range(28, 41))
      : (i % 2 === 0 ? rng.range(28, 52) : rng.range(58, 84));
    for (let attempt = 0; attempt < 20; attempt++) {
      const sx = Math.cos(angle) * radius + rng.range(-4, 4);
      const sz = Math.sin(angle) * radius + rng.range(-4, 4);
      const blocked = colliders.some((c) => {
        if (c.type === 'circle') return dist2D(sx, sz, c.x, c.z) < c.radius + 1.6;
        return dist2D(sx, sz, c.x, c.z) < Math.max(c.halfW, c.halfD) + 1.8;
      });
      if (!blocked) {
        spawns.push({ x: sx, z: sz, y: getTerrainHeight(sx, sz, seed, mode) });
        break;
      }
    }
  }
  if (spawns.length === 0) {
    spawns.push({ x: 14, z: 14, y: getTerrainHeight(14, 14, seed, mode) });
  }

  return {
    seed,
    mode,
    wells,
    cottages,
    treeCottage,
    walls,
    trees,
    rocks,
    colliders,
    propsById,
    spawns,
  };
}
