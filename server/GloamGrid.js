// Authoritative 6m x 6m Gloam cell grid with Well hotspots, depletion recovery,
// explosion scorching, and 1-byte dirty-cell delta encoding for 5 Hz network sync.

import { CONFIG } from '../shared/config.js';

export class GloamGrid {
  constructor(world) {
    this.cellSize = CONFIG.gloam.cellSize;
    this.dim = CONFIG.gloam.gridDim;
    this.halfSpan = (this.dim * this.cellSize) * 0.5;
    this.totalCells = this.dim * this.dim;

    this.gloam = new Float32Array(this.totalCells);
    this.capacity = new Float32Array(this.totalCells);
    this.regrow = new Float32Array(this.totalCells);
    this.scorchTimer = new Float32Array(this.totalCells);
    this.recoverTimer = new Float32Array(this.totalCells);
    this.encoded = new Uint8Array(this.totalCells);
    this.dirty = new Set();

    this.init(world);
  }

  init(world) {
    const wellR = CONFIG.gloam.wellRadius;
    for (let gz = 0; gz < this.dim; gz++) {
      const wz = -this.halfSpan + (gz + 0.5) * this.cellSize;
      for (let gx = 0; gx < this.dim; gx++) {
        const wx = -this.halfSpan + (gx + 0.5) * this.cellSize;
        const idx = gz * this.dim + gx;

        let isWell = false;
        for (let i = 0; i < world.wells.length; i++) {
          const w = world.wells[i];
          if (Math.hypot(wx - w.x, wz - w.z) <= wellR) {
            isWell = true;
            break;
          }
        }

        const cap = isWell ? CONFIG.gloam.wellCapacity : CONFIG.gloam.normalCapacity;
        const reg = isWell ? CONFIG.gloam.wellRegrow : CONFIG.gloam.normalRegrow;
        this.capacity[idx] = cap;
        this.regrow[idx] = reg;
        this.gloam[idx] = cap;
        this.scorchTimer[idx] = 0;
        this.recoverTimer[idx] = 0;
        this.encoded[idx] = this.encodeCell(idx);
      }
    }
    this.dirty.clear();
  }

  encodeCell(idx) {
    if (this.scorchTimer[idx] > 0) return 0;
    const g = this.gloam[idx];
    if (g <= 0.25) return 1; // depleted/dull
    const norm = Math.min(1, g / CONFIG.gloam.wellCapacity);
    return Math.max(2, Math.min(255, Math.round(2 + norm * 253)));
  }

  worldToCell(x, z) {
    const gx = Math.floor((x + this.halfSpan) / this.cellSize);
    const gz = Math.floor((z + this.halfSpan) / this.cellSize);
    if (gx < 0 || gx >= this.dim || gz < 0 || gz >= this.dim) return -1;
    return gz * this.dim + gx;
  }

  cellCenter(idx) {
    const gx = idx % this.dim;
    const gz = (idx / this.dim) | 0;
    return {
      x: -this.halfSpan + (gx + 0.5) * this.cellSize,
      z: -this.halfSpan + (gz + 0.5) * this.cellSize,
    };
  }

  markIfChanged(idx) {
    const nextByte = this.encodeCell(idx);
    if (nextByte !== this.encoded[idx]) {
      this.encoded[idx] = nextByte;
      this.dirty.add(idx);
    }
  }

  drawFromCell(idx, amount) {
    if (idx < 0 || idx >= this.totalCells) return 0;
    if (this.scorchTimer[idx] > 0 || this.gloam[idx] <= 0) return 0;

    const taken = Math.min(this.gloam[idx], amount);
    this.gloam[idx] -= taken;
    if (this.gloam[idx] <= 0.05) {
      this.gloam[idx] = 0;
      this.recoverTimer[idx] = CONFIG.gloam.depleteRecovery;
    }
    this.markIfChanged(idx);
    return taken;
  }

  // Pull gloam from every cell within radius (used by Attune)
  drawInRadius(x, z, radius, ratePerCell, dt) {
    const minGx = Math.max(0, Math.floor((x - radius + this.halfSpan) / this.cellSize));
    const maxGx = Math.min(this.dim - 1, Math.floor((x + radius + this.halfSpan) / this.cellSize));
    const minGz = Math.max(0, Math.floor((z - radius + this.halfSpan) / this.cellSize));
    const maxGz = Math.min(this.dim - 1, Math.floor((z + radius + this.halfSpan) / this.cellSize));

    let total = 0;
    const rSq = radius * radius;
    const stepAmt = ratePerCell * dt;
    for (let gz = minGz; gz <= maxGz; gz++) {
      const cz = -this.halfSpan + (gz + 0.5) * this.cellSize;
      for (let gx = minGx; gx <= maxGx; gx++) {
        const cx = -this.halfSpan + (gx + 0.5) * this.cellSize;
        if ((cx - x) ** 2 + (cz - z) ** 2 <= rSq) {
          total += this.drawFromCell(gz * this.dim + gx, stepAmt);
        }
      }
    }
    return total;
  }

  scorchRadius(x, z, radius) {
    const minGx = Math.max(0, Math.floor((x - radius + this.halfSpan) / this.cellSize));
    const maxGx = Math.min(this.dim - 1, Math.floor((x + radius + this.halfSpan) / this.cellSize));
    const minGz = Math.max(0, Math.floor((z - radius + this.halfSpan) / this.cellSize));
    const maxGz = Math.min(this.dim - 1, Math.floor((z + radius + this.halfSpan) / this.cellSize));

    const rSq = radius * radius;
    for (let gz = minGz; gz <= maxGz; gz++) {
      const cz = -this.halfSpan + (gz + 0.5) * this.cellSize;
      for (let gx = minGx; gx <= maxGx; gx++) {
        const cx = -this.halfSpan + (gx + 0.5) * this.cellSize;
        if ((cx - x) ** 2 + (cz - z) ** 2 <= rSq) {
          const idx = gz * this.dim + gx;
          this.gloam[idx] = 0;
          this.scorchTimer[idx] = CONFIG.gloam.scorchDuration;
          this.recoverTimer[idx] = CONFIG.gloam.scorchDuration;
          this.markIfChanged(idx);
        }
      }
    }
  }

  deposit(x, z, amount) {
    if (amount <= 0) return;
    const idx = this.worldToCell(x, z);
    if (idx < 0) return;
    if (this.scorchTimer[idx] > 0) return;
    this.gloam[idx] = Math.min(this.capacity[idx], this.gloam[idx] + amount);
    this.recoverTimer[idx] = 0;
    this.markIfChanged(idx);
  }

  tick(dt, stormfront) {
    const stormActive = stormfront && stormfront.active;
    const stormRSq = stormActive ? stormfront.radius * stormfront.radius : 0;

    for (let idx = 0; idx < this.totalCells; idx++) {
      if (this.scorchTimer[idx] > 0) {
        this.scorchTimer[idx] = Math.max(0, this.scorchTimer[idx] - dt);
        if (this.scorchTimer[idx] === 0) {
          this.markIfChanged(idx);
        }
        continue;
      }

      if (this.recoverTimer[idx] > 0) {
        this.recoverTimer[idx] = Math.max(0, this.recoverTimer[idx] - dt);
        continue;
      }

      const cap = this.capacity[idx];
      if (this.gloam[idx] < cap) {
        let rate = this.regrow[idx];
        if (stormActive) {
          const c = this.cellCenter(idx);
          if ((c.x - stormfront.x) ** 2 + (c.z - stormfront.z) ** 2 <= stormRSq) {
            rate *= CONFIG.stormfront.gloamMultiplier;
          }
        }
        this.gloam[idx] = Math.min(cap, this.gloam[idx] + rate * dt);
        this.markIfChanged(idx);
      }
    }
  }

  consumeDirtyPairs() {
    if (this.dirty.size === 0) return null;
    const pairs = [];
    for (const idx of this.dirty) {
      pairs.push(idx, this.encoded[idx]);
    }
    this.dirty.clear();
    return pairs;
  }

  getFullBase64() {
    return Buffer.from(this.encoded).toString('base64');
  }
}
