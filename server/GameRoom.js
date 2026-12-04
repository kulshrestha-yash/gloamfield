// Authoritative 30 Hz simulation room for GLOAMFIELD.
// Handles movement, spells, gloam grid, stormfront, projectiles, wards, scoring, and 20 Hz snapshots.

import { CONFIG } from '../shared/config.js';
import { SeededRNG } from '../shared/rng.js';
import { getTerrainHeight } from '../shared/heightmap.js';
import { generateWorld } from '../shared/worldGen.js';
import {
  clamp,
  stepPlayerMovement,
  sweptSphereVsCapsule,
  traceSegmentWorld,
  hasLineOfSight,
} from '../shared/physics.js';
import { MSG, GAME_EVENT } from '../shared/protocol.js';
import { GloamGrid } from './GloamGrid.js';

export class GameRoom {
  constructor(code, hostId, killTarget = CONFIG.network.defaultKillTarget, debugMode = false) {
    this.code = code;
    this.hostId = hostId;
    this.killTarget = clamp(killTarget, CONFIG.network.minKillTarget, CONFIG.network.maxKillTarget);
    this.debugMode = debugMode;

    this.state = 'lobby'; // 'lobby' | 'playing' | 'ended'
    this.seed = CONFIG.world.defaultSeed;
    this.rng = new SeededRNG(this.seed);
    this.world = generateWorld(this.seed);
    this.gloamGrid = new GloamGrid(this.world);

    this.players = new Map(); // id -> player obj
    this.sockets = new Map(); // id -> ws
    this.colorPool = [...CONFIG.player.wizardColors];

    this.projectiles = [];
    this.fireZones = [];
    this.wards = [];
    this.cataclysms = [];
    this.destroyedProps = new Map(); // propId -> restoreTimestamp (matchTime)
    this.nextEntityId = 1;

    this.matchTime = 0;
    this.winnerId = null;
    this.leaderId = null;

    // Stretch: roaming Stormfront
    this.stormfront = {
      active: CONFIG.stormfront.enabled,
      x: 45,
      z: -35,
      vx: 3.1,
      vz: 2.6,
      radius: CONFIG.stormfront.radius,
      lightningTimer: CONFIG.stormfront.lightningInterval,
      pendingStrike: null,
    };

    this.simTimer = null;
    this.snapAccum = 0;
    this.gloamAccum = 0;
    this.onEmpty = null;
  }

  allocateColor() {
    const used = new Set([...this.players.values()].map((p) => p.color));
    for (const c of this.colorPool) {
      if (!used.has(c)) return c;
    }
    return this.colorPool[this.players.size % this.colorPool.length];
  }

  addPlayer(id, name, ws) {
    const cleanName = String(name || 'Wizard').trim().slice(0, 16) || 'Wizard';
    const color = this.allocateColor();
    const spawn = this.pickBestSpawn(id);

    const player = {
      id,
      name: cleanName,
      color,
      isDummy: false,
      x: spawn.x,
      y: spawn.y,
      z: spawn.z,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      pitch: 0,
      shoulder: 1,
      hp: CONFIG.player.maxHp,
      gloam: CONFIG.player.respawnGloam,
      alive: true,
      crouching: false,
      attuning: false,
      grounded: true,
      dashTimer: 0,
      dashVx: 0,
      dashVz: 0,
      shieldTimer: CONFIG.player.spawnShieldDuration,
      respawnTimer: 0,
      killedById: null,
      lastDamageTime: -999,
      kills: 0,
      deaths: 0,
      cooldowns: {
        sparkBolt: 0,
        emberLob: 0,
        windstep: 0,
        stoneWard: 0,
        cataclysm: 0,
      },
      lastInputSeq: 0,
      inputQueue: [],
      latestInput: {
        moveF: 0,
        moveR: 0,
        yaw: 0,
        pitch: 0,
        jump: false,
        sprint: false,
        crouch: false,
        attune: false,
        shoulder: 1,
      },
    };

    this.players.set(id, player);
    if (ws) this.sockets.set(id, ws);

    if (!this.hostId) this.hostId = id;

    this.sendTo(id, {
      type: MSG.ROOM_JOINED,
      code: this.code,
      playerId: id,
      hostId: this.hostId,
      killTarget: this.killTarget,
      seed: this.seed,
      state: this.state,
      debugMode: this.debugMode,
    });

    this.broadcastRoomState();

    // Late joiners enter mid-match immediately
    if (this.state === 'playing') {
      this.sendMatchInitTo(id);
    }

    return player;
  }

  removePlayer(id) {
    this.players.delete(id);
    this.sockets.delete(id);

    if (this.hostId === id) {
      const next = [...this.players.values()].find((p) => !p.isDummy);
      this.hostId = next ? next.id : null;
    }

    const humanCount = [...this.players.values()].filter((p) => !p.isDummy).length;
    if (humanCount === 0) {
      this.stopLoops();
      if (this.onEmpty) this.onEmpty(this.code);
      return;
    }

    this.recomputeLeader();
    this.broadcastRoomState();
  }

  spawnDebugDummies() {
    const well = this.world.wells[0] || { x: 0, z: 0 };
    const dummies = [
      { id: 'dummy_1', name: 'Oak Target', x: well.x + 9, z: well.z - 6, strafe: false },
      { id: 'dummy_2', name: 'Wisp Runner', x: well.x - 10, z: well.z + 8, strafe: true },
    ];
    for (const d of dummies) {
      const y = getTerrainHeight(d.x, d.z, this.seed);
      this.players.set(d.id, {
        id: d.id,
        name: d.name,
        color: d.strafe ? '#b57bee' : '#f5b041',
        isDummy: true,
        strafe: d.strafe,
        anchorX: d.x,
        anchorZ: d.z,
        x: d.x,
        y,
        z: d.z,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: 0,
        pitch: 0,
        shoulder: 1,
        hp: CONFIG.player.maxHp,
        gloam: 60,
        alive: true,
        crouching: false,
        attuning: false,
        grounded: true,
        dashTimer: 0,
        dashVx: 0,
        dashVz: 0,
        shieldTimer: 0,
        respawnTimer: 0,
        killedById: null,
        lastDamageTime: -999,
        kills: 0,
        deaths: 0,
        cooldowns: { sparkBolt: 0, emberLob: 0, windstep: 0, stoneWard: 0, cataclysm: 0 },
        lastInputSeq: 0,
        inputQueue: [],
        latestInput: { moveF: 0, moveR: 0, yaw: 0, pitch: 0, jump: false, sprint: false, crouch: false, attune: false, shoulder: 1 },
      });
    }
  }

  setKillTarget(playerId, target) {
    if (playerId !== this.hostId || this.state !== 'lobby') return;
    this.killTarget = clamp(Math.round(Number(target) || 15), CONFIG.network.minKillTarget, CONFIG.network.maxKillTarget);
    this.broadcastRoomState();
  }

  startMatch(requesterId) {
    if (requesterId !== this.hostId && !this.debugMode) return;
    if (this.state === 'playing') return;

    this.resetWorldForMatch();
    this.state = 'playing';

    if (this.debugMode) {
      this.spawnDebugDummies();
    }

    this.broadcast({
      type: MSG.MATCH_START,
      seed: this.seed,
      killTarget: this.killTarget,
      hostId: this.hostId,
    });

    for (const id of this.sockets.keys()) {
      this.sendMatchInitTo(id);
    }

    this.startLoops();
    this.broadcastRoomState();
  }

  rematch(requesterId) {
    if (requesterId !== this.hostId) return;
    if (this.state !== 'ended') return;
    this.stopLoops();
    this.state = 'lobby';
    this.startMatch(requesterId);
  }

  resetWorldForMatch() {
    // Generate a fresh seed for each rematch so maps stay exciting
    this.seed = (this.seed + 1337 + Math.floor(Date.now() % 100000)) >>> 0;
    this.rng = new SeededRNG(this.seed);
    this.world = generateWorld(this.seed);
    this.gloamGrid = new GloamGrid(this.world);

    this.projectiles = [];
    this.fireZones = [];
    this.wards = [];
    this.cataclysms = [];
    this.destroyedProps.clear();
    this.matchTime = 0;
    this.winnerId = null;
    this.leaderId = null;

    this.stormfront = {
      active: CONFIG.stormfront.enabled,
      x: this.rng.range(-50, 50),
      z: this.rng.range(-50, 50),
      vx: this.rng.range(-4, 4) || 2.8,
      vz: this.rng.range(-4, 4) || -2.4,
      radius: CONFIG.stormfront.radius,
      lightningTimer: CONFIG.stormfront.lightningInterval,
      pendingStrike: null,
    };

    for (const p of this.players.values()) {
      if (p.isDummy) {
        this.players.delete(p.id);
        continue;
      }
      const sp = this.pickBestSpawn(p.id);
      p.x = sp.x;
      p.y = sp.y;
      p.z = sp.z;
      p.vx = 0;
      p.vy = 0;
      p.vz = 0;
      p.hp = CONFIG.player.maxHp;
      p.gloam = CONFIG.player.respawnGloam;
      p.alive = true;
      p.crouching = false;
      p.attuning = false;
      p.dashTimer = 0;
      p.shieldTimer = CONFIG.player.spawnShieldDuration;
      p.respawnTimer = 0;
      p.killedById = null;
      p.lastDamageTime = -999;
      p.kills = 0;
      p.deaths = 0;
      p.inputQueue = [];
      for (const k of Object.keys(p.cooldowns)) p.cooldowns[k] = 0;
    }
  }

  sendMatchInitTo(playerId) {
    this.sendTo(playerId, {
      type: MSG.GLOAM_FULL,
      dim: this.gloamGrid.dim,
      data: this.gloamGrid.getFullBase64(),
      destroyedProps: [...this.destroyedProps.keys()],
      wards: this.wards.map((w) => ({
        id: w.id,
        x: w.x,
        z: w.z,
        baseY: w.baseY,
        rotY: w.rotY,
        hp: w.hp,
        maxHp: w.maxHp,
      })),
    });
  }

  startLoops() {
    this.stopLoops();
    const simMs = 1000 / CONFIG.network.simHz;
    let lastTime = performance.now();

    this.simTimer = setInterval(() => {
      const now = performance.now();
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;

      if (this.state === 'playing') {
        this.tick(dt);
        this.snapAccum += dt;
        this.gloamAccum += dt;

        if (this.snapAccum >= 1 / CONFIG.network.snapshotHz) {
          this.snapAccum = 0;
          this.broadcastSnapshot();
        }
        if (this.gloamAccum >= 1 / CONFIG.network.gloamSyncHz) {
          this.gloamAccum = 0;
          const pairs = this.gloamGrid.consumeDirtyPairs();
          if (pairs) {
            this.broadcast({ type: MSG.GLOAM_DELTA, pairs });
          }
        }
      }
    }, simMs);
  }

  stopLoops() {
    if (this.simTimer) {
      clearInterval(this.simTimer);
      this.simTimer = null;
    }
  }

  handleInput(playerId, msg) {
    const p = this.players.get(playerId);
    if (!p || this.state !== 'playing') return;

    const seq = Number(msg.seq) || 0;
    if (seq <= p.lastInputSeq) return;

    const clean = {
      seq,
      moveF: clamp(Number(msg.moveF) || 0, -1, 1),
      moveR: clamp(Number(msg.moveR) || 0, -1, 1),
      yaw: Number.isFinite(msg.yaw) ? msg.yaw : p.yaw,
      pitch: clamp(Number(msg.pitch) || 0, CONFIG.camera.minPitch, CONFIG.camera.maxPitch),
      jump: !!msg.jump,
      sprint: !!msg.sprint,
      crouch: !!msg.crouch,
      attune: !!msg.attune,
      shoulder: msg.shoulder === -1 ? -1 : 1,
    };

    if (p.inputQueue.length < CONFIG.network.inputBufferMax) {
      p.inputQueue.push(clean);
    }
    p.latestInput = clean;
  }

  handleCast(playerId, msg) {
    const p = this.players.get(playerId);
    if (!p || !p.alive || this.state !== 'playing') return;
    if (p.attuning || p.latestInput.attune) return;

    const spellId = msg.spell;
    const spec = CONFIG.spells[spellId];
    if (!spec) return;

    if ((p.cooldowns[spellId] || 0) > 0) return;
    if (p.gloam < spec.cost) return;

    // Validate & update look angle if included in cast packet for crisp responsiveness
    const yaw = Number.isFinite(msg.yaw) ? msg.yaw : p.yaw;
    const pitch = clamp(Number.isFinite(msg.pitch) ? msg.pitch : p.pitch, CONFIG.camera.minPitch, CONFIG.camera.maxPitch);
    const shoulder = msg.shoulder === -1 ? -1 : p.shoulder;
    p.yaw = yaw;
    p.pitch = pitch;
    p.shoulder = shoulder;

    // Casting cancels spawn shield early
    if (p.shieldTimer > 0) p.shieldTimer = 0;

    // Consume cost & trigger cooldown
    if (spec.drainsAll) {
      p.gloam = 0;
    } else {
      p.gloam = Math.max(0, p.gloam - spec.cost);
    }
    p.cooldowns[spellId] = spec.cooldown;

    const aimRay = this.computeCameraAim(p, spellId, msg.lockTargetId);

    if (spellId === 'sparkBolt') {
      this.castSparkBolt(p, aimRay);
    } else if (spellId === 'emberLob') {
      this.castEmberLob(p, aimRay);
    } else if (spellId === 'windstep') {
      this.castWindstep(p);
    } else if (spellId === 'stoneWard') {
      this.castStoneWard(p);
    } else if (spellId === 'cataclysm') {
      this.castCataclysm(p, aimRay);
    }
  }

  computeCameraAim(p, spellId = null, lockTargetId = null) {
    const camCfg = CONFIG.camera;
    const h = p.crouching ? camCfg.heightCrouching : camCfg.heightStanding;
    const pivot = { x: p.x, y: p.y + h, z: p.z };

    const cosP = Math.cos(p.pitch);
    const sinP = Math.sin(p.pitch);
    const sinY = Math.sin(p.yaw);
    const cosY = Math.cos(p.yaw);

    // Camera look direction (yaw=0 -> -Z)
    const dir = {
      x: -sinY * cosP,
      y: sinP,
      z: -cosY * cosP,
    };

    const right = { x: cosY, y: 0, z: -sinY };
    const camDesired = {
      x: pivot.x - dir.x * camCfg.distance + right.x * camCfg.shoulderOffset * p.shoulder,
      y: pivot.y - dir.y * camCfg.distance + 0.15,
      z: pivot.z - dir.z * camCfg.distance + right.z * camCfg.shoulderOffset * p.shoulder,
    };

    const camHit = traceSegmentWorld(pivot, camDesired, camCfg.collisionRadius, this.world, this.destroyedProps, this.wards);
    const camPos = camHit || camDesired;

    // Staff muzzle origin in front & slightly right of wizard chest
    const muzzle = {
      x: p.x + right.x * 0.42 * p.shoulder - sinY * 0.55,
      y: p.y + (p.crouching ? 0.95 : 1.42),
      z: p.z + right.z * 0.42 * p.shoulder - cosY * 0.55,
    };

    // Server-validated Auto-Aim lock (eliminates shoulder parallax & latency drift when visible inside cone)
    let target = null;
    if (lockTargetId && (spellId === 'sparkBolt' || spellId === 'emberLob' || spellId === 'cataclysm')) {
      const victim = this.players.get(lockTargetId);
      if (victim && victim.id !== p.id && victim.alive) {
        const chestY = victim.y + (victim.crouching ? 0.68 : 1.12);
        const dxC = victim.x - camPos.x;
        const dyC = chestY - camPos.y;
        const dzC = victim.z - camPos.z;
        const distC = Math.hypot(dxC, dyC, dzC);
        const dot = distC > 0.1 ? (dxC * dir.x + dyC * dir.y + dzC * dir.z) / distC : 0;
        if (distC <= 85 && dot >= 0.88) {
          const los =
            hasLineOfSight(camPos, { x: victim.x, y: chestY, z: victim.z }, this.world, this.destroyedProps, this.wards, false) ||
            hasLineOfSight(camPos, { x: victim.x, y: victim.y + 1.55, z: victim.z }, this.world, this.destroyedProps, this.wards, false);
          if (los) {
            const distM = Math.hypot(victim.x - muzzle.x, chestY - muzzle.y, victim.z - muzzle.z);
            const speed = spellId === 'sparkBolt' ? CONFIG.spells.sparkBolt.speed : CONFIG.spells.emberLob.speed;
            const lead = spellId === 'cataclysm' ? 0 : (distM / speed) * (spellId === 'sparkBolt' ? 0.95 : 0.6);
            target = {
              x: victim.x + (victim.vx || 0) * lead,
              y: chestY,
              z: victim.z + (victim.vz || 0) * lead,
            };
          }
        }
      }
    }

    let worldHit = null;
    if (!target) {
      const farEnd = {
        x: camPos.x + dir.x * 110,
        y: camPos.y + dir.y * 110,
        z: camPos.z + dir.z * 110,
      };
      worldHit = traceSegmentWorld(camPos, farEnd, 0.08, this.world, this.destroyedProps, this.wards);
      target = worldHit || farEnd;
    }

    const dx = target.x - muzzle.x;
    const dy = target.y - muzzle.y;
    const dz = target.z - muzzle.z;
    const len = Math.hypot(dx, dy, dz) || 1;

    return {
      camPos,
      dir,
      target,
      worldHit,
      muzzle,
      shotDir: { x: dx / len, y: dy / len, z: dz / len },
    };
  }

  castSparkBolt(p, aim) {
    const spec = CONFIG.spells.sparkBolt;
    const id = this.nextEntityId++;
    this.projectiles.push({
      id,
      kind: 'sparkBolt',
      ownerId: p.id,
      color: p.color,
      x: aim.muzzle.x,
      y: aim.muzzle.y,
      z: aim.muzzle.z,
      vx: aim.shotDir.x * spec.speed,
      vy: aim.shotDir.y * spec.speed,
      vz: aim.shotDir.z * spec.speed,
      radius: spec.radius,
      gravity: 0,
      life: spec.maxLife,
    });

    this.broadcastEvent(GAME_EVENT.SPELL_CAST, {
      spell: 'sparkBolt',
      ownerId: p.id,
      color: p.color,
      x: aim.muzzle.x,
      y: aim.muzzle.y,
      z: aim.muzzle.z,
      dx: aim.shotDir.x,
      dy: aim.shotDir.y,
      dz: aim.shotDir.z,
    });
  }

  castEmberLob(p, aim) {
    const spec = CONFIG.spells.emberLob;
    const id = this.nextEntityId++;
    // Slight upward arc compensation so crosshair stays intuitive
    const vx = aim.shotDir.x * spec.speed;
    const vy = aim.shotDir.y * spec.speed + 4.2;
    const vz = aim.shotDir.z * spec.speed;

    this.projectiles.push({
      id,
      kind: 'emberLob',
      ownerId: p.id,
      color: '#ff6d2d',
      x: aim.muzzle.x,
      y: aim.muzzle.y,
      z: aim.muzzle.z,
      vx,
      vy,
      vz,
      radius: spec.radius,
      gravity: spec.gravity,
      life: 4.5,
    });

    this.broadcastEvent(GAME_EVENT.SPELL_CAST, {
      spell: 'emberLob',
      ownerId: p.id,
      color: '#ff6d2d',
      x: aim.muzzle.x,
      y: aim.muzzle.y,
      z: aim.muzzle.z,
      dx: vx,
      dy: vy,
      dz: vz,
    });
  }

  castWindstep(p) {
    const spec = CONFIG.spells.windstep;
    const inp = p.latestInput;
    const sinY = Math.sin(p.yaw);
    const cosY = Math.cos(p.yaw);
    let dx = -sinY * inp.moveF + cosY * inp.moveR;
    let dz = -cosY * inp.moveF - sinY * inp.moveR;
    const len = Math.hypot(dx, dz);
    if (len > 0.1) {
      dx /= len;
      dz /= len;
    } else {
      // Dash forward if no directional key held
      dx = -sinY;
      dz = -cosY;
    }
    const dashSpeed = spec.distance / spec.duration;
    p.dashTimer = spec.duration;
    p.dashVx = dx * dashSpeed;
    p.dashVz = dz * dashSpeed;

    this.broadcastEvent(GAME_EVENT.SPELL_CAST, {
      spell: 'windstep',
      ownerId: p.id,
      color: p.color,
      x: p.x,
      y: p.y + 1.0,
      z: p.z,
      dx,
      dy: 0,
      dz,
    });
  }

  castStoneWard(p) {
    const spec = CONFIG.spells.stoneWard;
    const sinY = Math.sin(p.yaw);
    const cosY = Math.cos(p.yaw);
    const wx = clamp(p.x - sinY * spec.placeDistance, -CONFIG.world.halfSize + 4, CONFIG.world.halfSize - 4);
    const wz = clamp(p.z - cosY * spec.placeDistance, -CONFIG.world.halfSize + 4, CONFIG.world.halfSize - 4);
    const wy = getTerrainHeight(wx, wz, this.seed);

    const ward = {
      id: `ward_${this.nextEntityId++}`,
      ownerId: p.id,
      type: 'box',
      kind: 'ward',
      x: wx,
      z: wz,
      baseY: wy - 0.5,
      topY: wy + spec.height,
      halfW: spec.width * 0.5,
      halfD: spec.thickness * 0.5,
      height: spec.height,
      rotY: p.yaw,
      cos: Math.cos(p.yaw),
      sin: Math.sin(p.yaw),
      hp: spec.hp,
      maxHp: spec.hp,
      ttl: spec.duration,
    };
    this.wards.push(ward);

    this.broadcastEvent(GAME_EVENT.WARD_SPAWNED, {
      id: ward.id,
      ownerId: p.id,
      x: ward.x,
      z: ward.z,
      baseY: ward.baseY,
      rotY: ward.rotY,
      hp: ward.hp,
      maxHp: ward.maxHp,
    });
    this.broadcastEvent(GAME_EVENT.SPELL_CAST, {
      spell: 'stoneWard',
      ownerId: p.id,
      x: wx,
      y: wy,
      z: wz,
    });
  }

  castCataclysm(p, aim) {
    const spec = CONFIG.spells.cataclysm;
    const maxEnd = {
      x: aim.camPos.x + aim.dir.x * spec.maxRange,
      y: aim.camPos.y + aim.dir.y * spec.maxRange,
      z: aim.camPos.z + aim.dir.z * spec.maxRange,
    };
    const hit = traceSegmentWorld(aim.camPos, maxEnd, 0.1, this.world, this.destroyedProps, this.wards);
    let tx = hit ? hit.x : maxEnd.x;
    let tz = hit ? hit.z : maxEnd.z;

    // Clamp to max 60m horizontal from caster
    const dToCaster = Math.hypot(tx - p.x, tz - p.z);
    if (dToCaster > spec.maxRange) {
      const s = spec.maxRange / dToCaster;
      tx = p.x + (tx - p.x) * s;
      tz = p.z + (tz - p.z) * s;
    }
    tx = clamp(tx, -CONFIG.world.halfSize + 4, CONFIG.world.halfSize - 4);
    tz = clamp(tz, -CONFIG.world.halfSize + 4, CONFIG.world.halfSize - 4);
    const ty = getTerrainHeight(tx, tz, this.seed);

    const id = `cat_${this.nextEntityId++}`;
    this.cataclysms.push({
      id,
      ownerId: p.id,
      x: tx,
      y: ty,
      z: tz,
      radius: spec.radius,
      timer: spec.warningDuration,
    });

    this.broadcastEvent(GAME_EVENT.CATACLYSM_WARNING, {
      id,
      ownerId: p.id,
      x: tx,
      y: ty,
      z: tz,
      radius: spec.radius,
      duration: spec.warningDuration,
    });
  }

  tick(dt) {
    this.matchTime += dt;

    // Restore shattered trees/rocks after 90s
    for (const [propId, restoreAt] of this.destroyedProps.entries()) {
      if (this.matchTime >= restoreAt) {
        this.destroyedProps.delete(propId);
        this.broadcastEvent(GAME_EVENT.PROP_RESTORED, { propId });
      }
    }

    // Update roaming Stormfront (stretch mechanic)
    this.tickStormfront(dt);

    // Update players
    for (const p of this.players.values()) {
      for (const k of Object.keys(p.cooldowns)) {
        if (p.cooldowns[k] > 0) p.cooldowns[k] = Math.max(0, p.cooldowns[k] - dt);
      }

      if (!p.alive) {
        p.respawnTimer -= dt;
        if (p.respawnTimer <= 0) {
          this.respawnPlayer(p);
        }
        continue;
      }

      if (p.shieldTimer > 0) {
        p.shieldTimer = Math.max(0, p.shieldTimer - dt);
      }

      if (p.isDummy) {
        this.tickDummy(p, dt);
      } else {
        // Consume queued inputs or repeat latest input
        if (p.inputQueue.length > 0) {
          const steps = p.inputQueue.splice(0, 3);
          const subDt = dt / steps.length;
          for (const inp of steps) {
            stepPlayerMovement(p, inp, subDt, this.world, this.destroyedProps, this.wards);
            p.lastInputSeq = inp.seq;
            p.shoulder = inp.shoulder;
          }
        } else {
          stepPlayerMovement(p, p.latestInput, dt, this.world, this.destroyedProps, this.wards);
        }
      }

      // Passive HP regeneration (disabled when regenRate <= 0)
      if (CONFIG.player.regenRate > 0 && p.hp < CONFIG.player.maxHp && this.matchTime - p.lastDamageTime >= CONFIG.player.regenDelay) {
        p.hp = Math.min(CONFIG.player.maxHp, p.hp + CONFIG.player.regenRate * dt);
      }

      // Gloam drawing (passive while moving over glowing grass OR active Attune with F)
      this.tickPlayerGloam(p, dt);
    }

    // Update projectiles
    this.tickProjectiles(dt);

    // Update ignited grass zones
    this.tickFireZones(dt);

    // Update Stone Wards
    for (let i = this.wards.length - 1; i >= 0; i--) {
      const w = this.wards[i];
      w.ttl -= dt;
      if (w.ttl <= 0 || w.hp <= 0) {
        this.wards.splice(i, 1);
        this.broadcastEvent(GAME_EVENT.WARD_DESTROYED, { id: w.id, x: w.x, y: w.baseY + 1, z: w.z });
      }
    }

    // Update Cataclysm strikes
    for (let i = this.cataclysms.length - 1; i >= 0; i--) {
      const c = this.cataclysms[i];
      c.timer -= dt;
      if (c.timer <= 0) {
        this.cataclysms.splice(i, 1);
        this.detonateCataclysm(c);
      }
    }

    // Update Gloam grid regrowth & recovery
    this.gloamGrid.tick(dt, this.stormfront);
  }

  tickDummy(d, dt) {
    if (d.strafe) {
      const targetX = d.anchorX + Math.sin(this.matchTime * 1.45) * 6.5;
      const targetZ = d.anchorZ + Math.cos(this.matchTime * 0.9) * 3.5;
      d.vx = (targetX - d.x) / Math.max(dt, 0.016);
      d.vz = (targetZ - d.z) / Math.max(dt, 0.016);
      d.x = targetX;
      d.z = targetZ;
      d.y = getTerrainHeight(d.x, d.z, this.seed);
      d.yaw = Math.atan2(-d.vx, -d.vz);
    } else {
      d.y = getTerrainHeight(d.x, d.z, this.seed);
    }
  }

  tickPlayerGloam(p, dt) {
    if (p.gloam >= CONFIG.gloam.maxGloam) return;
    const inStorm =
      this.stormfront.active &&
      (p.x - this.stormfront.x) ** 2 + (p.z - this.stormfront.z) ** 2 <= this.stormfront.radius ** 2;
    const mult = inStorm ? CONFIG.stormfront.gloamMultiplier : 1.0;

    if (p.attuning) {
      const pulled = this.gloamGrid.drawInRadius(
        p.x,
        p.z,
        CONFIG.gloam.attuneRadius,
        CONFIG.gloam.attuneDrawPerCell * mult,
        dt
      );
      p.gloam = Math.min(CONFIG.gloam.maxGloam, p.gloam + pulled);
    } else {
      const speed = Math.hypot(p.vx, p.vz);
      if (speed > 0.6 && p.grounded) {
        const idx = this.gloamGrid.worldToCell(p.x, p.z);
        if (idx >= 0) {
          const pulled = this.gloamGrid.drawFromCell(idx, CONFIG.gloam.passiveDrawRate * mult * dt);
          p.gloam = Math.min(CONFIG.gloam.maxGloam, p.gloam + pulled);
        }
      }
    }
  }

  tickStormfront(dt) {
    const sf = this.stormfront;
    if (!sf.active) return;

    sf.x += sf.vx * dt;
    sf.z += sf.vz * dt;
    const bound = CONFIG.world.halfSize - 38;
    if (sf.x > bound || sf.x < -bound) sf.vx *= -1;
    if (sf.z > bound || sf.z < -bound) sf.vz *= -1;

    if (sf.pendingStrike) {
      sf.pendingStrike.timer -= dt;
      if (sf.pendingStrike.timer <= 0) {
        const s = sf.pendingStrike;
        sf.pendingStrike = null;
        this.broadcastEvent(GAME_EVENT.LIGHTNING_STRIKE, { x: s.x, y: s.y, z: s.z, radius: CONFIG.stormfront.lightningRadius });
        // Lightning strikes trees in radius & damages players near tree/strike (stone cover is safe!)
        for (const t of this.world.trees) {
          if (this.destroyedProps.has(t.id)) continue;
          if (Math.hypot(t.x - s.x, t.z - s.z) <= CONFIG.stormfront.lightningRadius + 1.5) {
            this.destroyedProps.set(t.id, this.matchTime + CONFIG.spells.cataclysm.regrowDelay);
            this.broadcastEvent(GAME_EVENT.PROP_DESTROYED, { propId: t.id, x: t.x, y: t.y, z: t.z, kind: 'tree' });
          }
        }
        for (const p of this.players.values()) {
          if (!p.alive || p.shieldTimer > 0) continue;
          const d = Math.hypot(p.x - s.x, p.z - s.z);
          if (d <= CONFIG.stormfront.lightningRadius) {
            this.applyDamage(p, CONFIG.stormfront.lightningDamage, null, 'Storm Lightning', s.x, s.z);
          }
        }
      }
    } else {
      sf.lightningTimer -= dt;
      if (sf.lightningTimer <= 0) {
        sf.lightningTimer = CONFIG.stormfront.lightningInterval;
        // Prefer striking a tree inside the stormfront!
        const nearbyTrees = this.world.trees.filter(
          (t) => !this.destroyedProps.has(t.id) && (t.x - sf.x) ** 2 + (t.z - sf.z) ** 2 <= sf.radius ** 2
        );
        let lx, lz;
        if (nearbyTrees.length > 0) {
          const tree = this.rng.pick(nearbyTrees);
          lx = tree.x;
          lz = tree.z;
        } else {
          const a = this.rng.range(0, Math.PI * 2);
          const r = this.rng.range(4, sf.radius * 0.75);
          lx = sf.x + Math.cos(a) * r;
          lz = sf.z + Math.sin(a) * r;
        }
        const ly = getTerrainHeight(lx, lz, this.seed);
        sf.pendingStrike = { x: lx, y: ly, z: lz, timer: CONFIG.stormfront.lightningWarning };
        this.broadcastEvent(GAME_EVENT.LIGHTNING_WARNING, {
          x: lx,
          y: ly,
          z: lz,
          radius: CONFIG.stormfront.lightningRadius,
          duration: CONFIG.stormfront.lightningWarning,
        });
      }
    }
  }

  tickProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.life -= dt;
      if (pr.life <= 0) {
        this.projectiles.splice(i, 1);
        continue;
      }

      const p0 = { x: pr.x, y: pr.y, z: pr.z };
      pr.vy -= pr.gravity * dt;
      const p1 = {
        x: pr.x + pr.vx * dt,
        y: pr.y + pr.vy * dt,
        z: pr.z + pr.vz * dt,
      };

      // Check world & ward collision
      const worldHit = traceSegmentWorld(p0, p1, pr.radius, this.world, this.destroyedProps, this.wards);
      let bestT = worldHit ? worldHit.t : 2;
      let hitPlayer = null;
      let hitWardId = worldHit && worldHit.kind === 'ward' ? worldHit.id : null;

      // Swept sphere vs every alive player capsule
      for (const p of this.players.values()) {
        if (!p.alive || p.id === pr.ownerId) continue;
        const h = p.crouching ? CONFIG.player.crouchHeight : CONFIG.player.standHeight;
        const t = sweptSphereVsCapsule(p0, p1, pr.radius, p, h, CONFIG.player.radius);
        if (t !== null && t < bestT) {
          bestT = t;
          hitPlayer = p;
          hitWardId = null;
        }
      }

      if (bestT <= 1) {
        const hx = p0.x + (p1.x - p0.x) * bestT;
        const hy = p0.y + (p1.y - p0.y) * bestT;
        const hz = p0.z + (p1.z - p0.z) * bestT;
        this.projectiles.splice(i, 1);

        if (pr.kind === 'sparkBolt') {
          if (hitPlayer) {
            this.applyDamage(hitPlayer, CONFIG.spells.sparkBolt.damage, pr.ownerId, 'Spark Bolt', p0.x, p0.z);
          } else if (hitWardId) {
            this.damageWard(hitWardId, CONFIG.spells.sparkBolt.damage);
          }
          this.broadcastEvent(GAME_EVENT.PROJECTILE_HIT, {
            kind: 'sparkBolt',
            ownerId: pr.ownerId,
            hitPlayerId: hitPlayer ? hitPlayer.id : null,
            color: pr.color,
            x: hx,
            y: hy,
            z: hz,
          });
        } else if (pr.kind === 'emberLob') {
          this.detonateEmberLob(pr.ownerId, hx, hy, hz);
        }
      } else {
        pr.x = p1.x;
        pr.y = p1.y;
        pr.z = p1.z;
      }
    }
  }

  detonateEmberLob(ownerId, x, y, z) {
    const spec = CONFIG.spells.emberLob;
    const gy = getTerrainHeight(x, z, this.seed);
    const exY = Math.max(y, gy + 0.15);

    this.gloamGrid.scorchRadius(x, z, spec.blastRadius);

    // Damage players in blast radius with falloff
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      const dist = Math.hypot(p.x - x, p.y + 0.9 - exY, p.z - z);
      if (dist <= spec.blastRadius) {
        const t = 1 - dist / spec.blastRadius;
        const dmg = spec.minDamage + (spec.maxDamage - spec.minDamage) * t;
        this.applyDamage(p, dmg, ownerId, 'Ember Lob', x, z);
      }
    }

    // Damage Stone Wards in blast
    for (const w of this.wards) {
      if (Math.hypot(w.x - x, w.z - z) <= spec.blastRadius + w.halfW) {
        this.damageWard(w.id, spec.maxDamage);
      }
    }

    // Ignite grass patch
    this.fireZones.push({
      id: `fire_${this.nextEntityId++}`,
      ownerId,
      x,
      y: gy,
      z,
      radius: spec.fireRadius,
      ttl: spec.fireDuration,
      dps: spec.fireDps,
    });

    this.broadcastEvent(GAME_EVENT.EXPLOSION, {
      kind: 'emberLob',
      ownerId,
      x,
      y: exY,
      z,
      radius: spec.blastRadius,
      fireDuration: spec.fireDuration,
      fireRadius: spec.fireRadius,
    });
  }

  tickFireZones(dt) {
    for (let i = this.fireZones.length - 1; i >= 0; i--) {
      const f = this.fireZones[i];
      f.ttl -= dt;
      if (f.ttl <= 0) {
        this.fireZones.splice(i, 1);
        continue;
      }
      for (const p of this.players.values()) {
        if (!p.alive || p.shieldTimer > 0) continue;
        if (Math.hypot(p.x - f.x, p.z - f.z) <= f.radius && Math.abs(p.y - f.y) < 2.2) {
          this.applyDamage(p, f.dps * dt, f.ownerId, 'Ember Fire', f.x, f.z, true);
        }
      }
    }
  }

  detonateCataclysm(cat) {
    const spec = CONFIG.spells.cataclysm;
    this.gloamGrid.scorchRadius(cat.x, cat.z, cat.radius);

    // Shatter trees & rocks inside the 9m radius (return after 90s)
    const shattered = [];
    for (const t of this.world.trees) {
      if (this.destroyedProps.has(t.id)) continue;
      if (Math.hypot(t.x - cat.x, t.z - cat.z) <= cat.radius) {
        this.destroyedProps.set(t.id, this.matchTime + spec.regrowDelay);
        shattered.push({ propId: t.id, x: t.x, y: t.y, z: t.z, kind: 'tree' });
      }
    }
    for (const r of this.world.rocks) {
      if (this.destroyedProps.has(r.id)) continue;
      if (Math.hypot(r.x - cat.x, r.z - cat.z) <= cat.radius) {
        this.destroyedProps.set(r.id, this.matchTime + spec.regrowDelay);
        shattered.push({ propId: r.id, x: r.x, y: r.y, z: r.z, kind: 'rock' });
      }
    }

    // Destroy wards in zone
    for (const w of this.wards) {
      if (Math.hypot(w.x - cat.x, w.z - cat.z) <= cat.radius + 1.5) {
        w.hp = 0;
      }
    }

    // Blast damage to players
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      const dist = Math.hypot(p.x - cat.x, p.z - cat.z);
      if (dist <= cat.radius) {
        const t = 1 - dist / cat.radius;
        const dmg = spec.minDamage + (spec.maxDamage - spec.minDamage) * t;
        this.applyDamage(p, dmg, cat.ownerId, 'Cataclysm', cat.x, cat.z);
      }
    }

    this.broadcastEvent(GAME_EVENT.CATACLYSM_STRIKE, {
      id: cat.id,
      ownerId: cat.ownerId,
      x: cat.x,
      y: cat.y,
      z: cat.z,
      radius: cat.radius,
      shattered,
    });
  }

  damageWard(wardId, amount) {
    const w = this.wards.find((item) => item.id === wardId);
    if (w) w.hp = Math.max(0, w.hp - amount);
  }

  applyDamage(victim, amount, attackerId, spellName, srcX, srcZ, silentTick = false) {
    if (!victim.alive || victim.shieldTimer > 0) return;

    victim.hp = Math.max(0, victim.hp - amount);
    victim.lastDamageTime = this.matchTime;

    if (!silentTick || Math.random() < 0.25) {
      this.sendTo(victim.id, {
        type: MSG.EVENT,
        event: GAME_EVENT.DAMAGE,
        data: {
          victimId: victim.id,
          attackerId,
          amount,
          spell: spellName,
          srcX,
          srcZ,
        },
      });
    }
    if (attackerId && attackerId !== victim.id && !silentTick) {
      this.sendTo(attackerId, {
        type: MSG.EVENT,
        event: GAME_EVENT.DAMAGE,
        data: {
          victimId: victim.id,
          attackerId,
          amount,
          spell: spellName,
          hitConfirm: true,
        },
      });
    }

    if (victim.hp <= 0) {
      this.handleKill(victim, attackerId, spellName);
    }
  }

  handleKill(victim, attackerId, spellName) {
    victim.alive = false;
    victim.hp = 0;
    victim.deaths += 1;
    victim.respawnTimer = CONFIG.player.respawnDelay;
    victim.killedById = attackerId || victim.id;
    victim.attuning = false;
    victim.dashTimer = 0;

    // Bounty: 50% of victim's stored gloam to killer (capped at 100), rest seeps into ground
    const victimGloam = victim.gloam;
    victim.gloam = 0;
    const toKiller = victimGloam * CONFIG.gloam.killBountyFraction;
    const toGround = victimGloam - toKiller;

    this.gloamGrid.deposit(victim.x, victim.z, toGround);

    const killer = attackerId ? this.players.get(attackerId) : null;
    if (killer && killer.id !== victim.id) {
      killer.kills += 1;
      killer.gloam = Math.min(CONFIG.gloam.maxGloam, killer.gloam + toKiller);
    }

    this.recomputeLeader();

    this.broadcastEvent(GAME_EVENT.KILL, {
      killerId: killer ? killer.id : null,
      killerName: killer ? killer.name : 'The Meadow',
      killerColor: killer ? killer.color : '#f5b041',
      victimId: victim.id,
      victimName: victim.name,
      victimColor: victim.color,
      spell: spellName,
      bounty: Math.round(toKiller),
      x: victim.x,
      y: victim.y,
      z: victim.z,
    });

    if (killer && killer.id !== victim.id && !killer.isDummy && !this.debugMode && killer.kills >= this.killTarget) {
      this.endMatch(killer);
    }
  }

  recomputeLeader() {
    let best = null;
    for (const p of this.players.values()) {
      if (p.kills > 0 && (!best || p.kills > best.kills)) {
        best = p;
      }
    }
    this.leaderId = best ? best.id : null;
  }

  endMatch(winner) {
    this.state = 'ended';
    this.winnerId = winner.id;
    this.stopLoops();

    const scoreboard = [...this.players.values()]
      .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)
      .map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        kills: p.kills,
        deaths: p.deaths,
      }));

    this.broadcastEvent(GAME_EVENT.MATCH_OVER, {
      winnerId: winner.id,
      winnerName: winner.name,
      winnerColor: winner.color,
      scoreboard,
    });
    this.broadcastRoomState();
  }

  pickBestSpawn(forPlayerId) {
    const enemies = [...this.players.values()].filter((p) => p.id !== forPlayerId && p.alive);
    const spawns = this.world.spawns;
    if (enemies.length === 0) {
      return spawns[this.rng.int(0, spawns.length - 1)];
    }

    let bestSpawn = spawns[0];
    let bestScore = -Infinity;

    for (const sp of spawns) {
      let minDist = Infinity;
      let visibleCount = 0;
      const spEye = { x: sp.x, y: sp.y + 1.6, z: sp.z };

      for (const e of enemies) {
        const d = Math.hypot(sp.x - e.x, sp.z - e.z);
        if (d < minDist) minDist = d;
        const eEye = { x: e.x, y: e.y + 1.6, z: e.z };
        if (hasLineOfSight(spEye, eEye, this.world, this.destroyedProps, this.wards, true)) {
          visibleCount += 1;
        }
      }

      const score = minDist - visibleCount * 90;
      if (score > bestScore) {
        bestScore = score;
        bestSpawn = sp;
      }
    }
    return bestSpawn;
  }

  respawnPlayer(p) {
    const sp = p.isDummy ? { x: p.anchorX, z: p.anchorZ, y: getTerrainHeight(p.anchorX, p.anchorZ, this.seed) } : this.pickBestSpawn(p.id);
    p.x = sp.x;
    p.y = sp.y;
    p.z = sp.z;
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;
    p.hp = CONFIG.player.maxHp;
    p.gloam = p.isDummy ? 60 : CONFIG.player.respawnGloam;
    p.alive = true;
    p.crouching = false;
    p.attuning = false;
    p.dashTimer = 0;
    p.shieldTimer = p.isDummy ? 0 : CONFIG.player.spawnShieldDuration;
    p.respawnTimer = 0;
    p.killedById = null;
    p.lastDamageTime = this.matchTime;
  }

  broadcastRoomState() {
    this.broadcast({
      type: MSG.ROOM_STATE,
      code: this.code,
      state: this.state,
      hostId: this.hostId,
      killTarget: this.killTarget,
      seed: this.seed,
      players: [...this.players.values()].map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        kills: p.kills,
        deaths: p.deaths,
        isDummy: p.isDummy,
      })),
    });
  }

  broadcastSnapshot() {
    const players = [];
    for (const p of this.players.values()) {
      players.push({
        id: p.id,
        name: p.name,
        color: p.color,
        isDummy: p.isDummy,
        x: Math.round(p.x * 100) / 100,
        y: Math.round(p.y * 100) / 100,
        z: Math.round(p.z * 100) / 100,
        vx: Math.round(p.vx * 100) / 100,
        vy: Math.round(p.vy * 100) / 100,
        vz: Math.round(p.vz * 100) / 100,
        yaw: Math.round(p.yaw * 1000) / 1000,
        pitch: Math.round(p.pitch * 1000) / 1000,
        shoulder: p.shoulder,
        hp: Math.round(p.hp * 10) / 10,
        gloam: Math.round(p.gloam * 10) / 10,
        alive: p.alive,
        crouching: p.crouching,
        attuning: p.attuning,
        shield: p.shieldTimer > 0,
        respawnTimer: Math.max(0, Math.round(p.respawnTimer * 10) / 10),
        killedById: p.killedById,
        kills: p.kills,
        deaths: p.deaths,
        seq: p.lastInputSeq,
        cd: p.cooldowns,
      });
    }

    const projectiles = this.projectiles.map((pr) => ({
      id: pr.id,
      kind: pr.kind,
      color: pr.color,
      x: Math.round(pr.x * 100) / 100,
      y: Math.round(pr.y * 100) / 100,
      z: Math.round(pr.z * 100) / 100,
      vx: Math.round(pr.vx * 100) / 100,
      vy: Math.round(pr.vy * 100) / 100,
      vz: Math.round(pr.vz * 100) / 100,
    }));

    this.broadcast({
      type: MSG.SNAPSHOT,
      t: Date.now(),
      matchTime: Math.round(this.matchTime * 100) / 100,
      leaderId: this.leaderId,
      players,
      projectiles,
      storm: this.stormfront.active
        ? {
            x: Math.round(this.stormfront.x * 10) / 10,
            z: Math.round(this.stormfront.z * 10) / 10,
            r: this.stormfront.radius,
          }
        : null,
    });
  }

  broadcastEvent(event, data) {
    this.broadcast({ type: MSG.EVENT, event, data });
  }

  sendTo(playerId, payload) {
    const ws = this.sockets.get(playerId);
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify(payload));
    }
  }

  broadcast(payload) {
    const raw = JSON.stringify(payload);
    for (const ws of this.sockets.values()) {
      if (ws.readyState === 1) {
        ws.send(raw);
      }
    }
  }
}
