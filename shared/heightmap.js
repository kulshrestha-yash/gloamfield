// Shared procedural heightmap function used identically by server and client.
// Smooth rolling hills with flatter central meadow and gentle ridges.

import { hash2D } from './rng.js';

function smoothstep(t) {
  return t * t * (3 - 2 * t);
}

function valueNoise2D(x, z, seed) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = smoothstep(x - ix);
  const fz = smoothstep(z - iz);

  const a = hash2D(ix, iz, seed);
  const b = hash2D(ix + 1, iz, seed);
  const c = hash2D(ix, iz + 1, seed);
  const d = hash2D(ix + 1, iz + 1, seed);

  const ab = a + (b - a) * fx;
  const cd = c + (d - c) * fx;
  return ab + (cd - ab) * fz;
}

export function fbm2D(x, z, seed, octaves = 4) {
  let value = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    value += amp * (valueNoise2D(x * freq, z * freq, seed + i * 1013) * 2 - 1);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return value / norm;
}

export function getTerrainHeight(x, z, seed, mode = 'pvp') {
  if (mode === 'knockback') {
    const dist = Math.hypot(x, z);
    const plateauR = 26.8;
    const dropSpan = 2.6;
    const topY = 6.0;
    const chasmY = -2.8;
    const micro = Math.sin(x * 0.25) * Math.cos(z * 0.25) * 0.08;
    if (dist <= plateauR) {
      return topY + (dist > 7.5 ? micro : 0);
    }
    if (dist >= plateauR + dropSpan) {
      return chasmY;
    }
    const t = smoothstep((dist - plateauR) / dropSpan);
    return topY + (chasmY - topY) * t;
  }

  // Broad rolling hills + subtle medium undulation
  const broad = fbm2D(x * 0.011, z * 0.011, seed, 3) * 5.6;
  const medium = fbm2D(x * 0.028, z * 0.028, seed + 77, 2) * 1.2;
  // Gentle bowl rise near the outer edges (>86m standard, >45m compact prophunt)
  const dist = Math.hypot(x, z);
  const rimStart = mode === 'prophunt' ? 45 : 86;
  const rimSlope = mode === 'prophunt' ? 0.28 : 0.16;
  const rim = dist > rimStart ? ((dist - rimStart) * rimSlope) : 0;
  // Flatten slightly near the very center (0,0) for the central Well arena
  const centerFlatten = Math.min(1, Math.max(0.25, dist / 20));
  return (broad + medium) * centerFlatten + rim;
}

export function getTerrainNormal(x, z, seed, out = { x: 0, y: 1, z: 0 }, mode = 'pvp') {
  const eps = 0.4;
  const hL = getTerrainHeight(x - eps, z, seed, mode);
  const hR = getTerrainHeight(x + eps, z, seed, mode);
  const hD = getTerrainHeight(x, z - eps, seed, mode);
  const hU = getTerrainHeight(x, z + eps, seed, mode);

  const nx = hL - hR;
  const ny = 2 * eps;
  const nz = hD - hU;
  const len = Math.hypot(nx, ny, nz) || 1;
  out.x = nx / len;
  out.y = ny / len;
  out.z = nz / len;
  return out;
}
