// Authoritative 30 Hz simulation room for GLOAMFIELD.
// Handles movement, spells, gloam grid, stormfront, projectiles, wards, scoring, and 20 Hz snapshots.

import { CONFIG, getSlotFromSpell, getSpellSpec, sanitizeElement } from '../shared/config.js';
import { SeededRNG } from '../shared/rng.js';
import { getTerrainHeight } from '../shared/heightmap.js';
import { generateWorld } from '../shared/worldGen.js';
import {
  clamp,
  stepPlayerMovement,
  sweptSphereVsCapsule,
  traceSegmentWorld,
  hasLineOfSight,
  findNearestMorphableProp,
  getTreeCottageActorPose,
  computeCameraPose,
  computeCrosshairWorldHit,
  segmentVsOBB,
  resolveGroundTarget,
  computeArcLaunchVelocity,
} from '../shared/physics.js';
import { MSG, GAME_EVENT } from '../shared/protocol.js';
import { GloamGrid } from './GloamGrid.js';

function sanitizeMode(mode) {
  return CONFIG.modes[mode] ? mode : 'pvp';
}

function sanitizeBestOf(bestOf) {
  const n = Math.round(Number(bestOf) || CONFIG.knockback.defaultBestOf);
  const clamped = clamp(n, CONFIG.knockback.minBestOf, CONFIG.knockback.maxBestOf);
  return clamped % 2 === 0 ? clamped + 1 : clamped;
}

function sanitizeDifficulty(diff) {
  return CONFIG.horde.difficulties[diff] ? diff : CONFIG.horde.defaultDifficulty;
}

export class GameRoom {
  constructor(
    code,
    hostId,
    killTarget = CONFIG.network.defaultKillTarget,
    debugMode = false,
    mode = 'pvp',
    bestOf = CONFIG.knockback.defaultBestOf,
    difficulty = CONFIG.horde.defaultDifficulty
  ) {
    this.code = code;
    this.hostId = hostId;
    this.killTarget = clamp(killTarget, CONFIG.network.minKillTarget, CONFIG.network.maxKillTarget);
    this.debugMode = debugMode;
    this.mode = sanitizeMode(mode);
    this.knockbackBestOf = sanitizeBestOf(bestOf);
    this.hordeDifficulty = sanitizeDifficulty(difficulty);
    this.bestWave = 0;

    this.state = 'lobby'; // 'lobby' | 'playing' | 'ended'
    this.seed = CONFIG.world.defaultSeed;
    this.rng = new SeededRNG(this.seed);
    this.world = generateWorld(this.seed, this.mode);
    this.gloamGrid = new GloamGrid(this.world);

    this.players = new Map(); // id -> player obj
    this.sockets = new Map(); // id -> ws
    this.colorPool = [...CONFIG.player.wizardColors];

    this.projectiles = [];
    this.fireZones = [];
    this.zones = []; // Firewall, Healing Spring, Static Field, Maelstrom
    this.seismicWaves = [];
    this.wards = [];
    this.cataclysms = [];
    this.enemies = [];
    this.destroyedProps = new Map(); // propId -> restoreTimestamp (matchTime)
    this.nextEntityId = 1;

    this.matchTime = 0;
    this.winnerId = null;
    this.leaderId = null;

    this.horde = null;
    this.knockback = null;
    this.prophunt = null;
    this.proposalState = null;
    this.treeCottageTriggered = false;
    this.treeCottageCinematic = null;
    this.treeCottageEntryTimes = new Map();

    // Stretch: roaming Stormfront
    this.stormfront = {
      active: CONFIG.stormfront.enabled && this.mode === 'pvp',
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

  sanitizeSkin(skin) {
    if (this.mode === 'pvp') return 'default';
    return skin === 'shruti' ? 'shruti' : 'default';
  }

  getPlayerPvpColor(element) {
    const el = sanitizeElement(element);
    return CONFIG.elements[el]?.color || '#ff5d2e';
  }

  addPlayer(id, name, ws, skin = 'default', element = 'fire') {
    const cleanName = String(name || 'Wizard').trim().slice(0, 16) || 'Wizard';
    const cleanSkin = this.sanitizeSkin(skin);
    const cleanElement = sanitizeElement(element);
    const color =
      this.mode === 'pvp'
        ? this.getPlayerPvpColor(cleanElement)
        : cleanSkin === 'shruti'
        ? '#f28bb2'
        : this.allocateColor();
    const spawn = this.pickBestSpawn(id);

    const player = {
      id,
      name: cleanName,
      color,
      skin: cleanSkin,
      element: cleanElement,
      pendingElement: null,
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
      stoneShieldHp: 0,
      stoneShieldTimer: 0,
      burnTimer: 0,
      burnDps: 0,
      burnOwnerId: null,
      slowTimer: 0,
      slowFactor: 1.0,
      speedBoostTimer: 0,
      speedBoostMult: 1.0,
      damageReductionTimer: 0,
      damageReductionFactor: 1.0,
      speedMult: 1.0,
      respawnTimer: 0,
      downed: false,
      downedTimer: 0,
      reviveProgress: 0,
      knockbackPct: 0,
      knockbackTimer: 0,
      roundWins: 0,
      wardBraceTimer: 0,
      lastHitById: null,
      role: 'none', // 'seeker' | 'hider' in prophunt
      disguise: null, // { kind, variant, scale, propId }
      frogUntil: 0,
      killedById: null,
      lastDamageTime: -999,
      kills: 0,
      deaths: 0,
      cooldowns: {
        lmb: 0,
        rmb: 0,
        e: 0,
        q: 0,
        r: 0,
        sparkBolt: 0,
        emberLob: 0,
        windstep: 0,
        stoneWard: 0,
        cataclysm: 0,
        meleeLight: 0,
        meleeHeavy: 0,
        guardBrace: 0,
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
      mode: this.mode,
      bestOf: this.knockbackBestOf,
      difficulty: this.hordeDifficulty,
      bestWave: this.bestWave,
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

    if (this.proposalState && this.proposalState.active && (this.proposalState.proposerId === id || this.proposalState.partnerId === id)) {
      this.proposalState = null;
      this.broadcastEvent(GAME_EVENT.PROPOSAL_END, {});
    }

    if (
      this.treeCottageCinematic &&
      this.treeCottageCinematic.active &&
      (this.treeCottageCinematic.leftId === id || this.treeCottageCinematic.rightId === id)
    ) {
      this.treeCottageCinematic = null;
      this.broadcastEvent(GAME_EVENT.TREE_COTTAGE_END, {});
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
      { id: 'dummy_1', name: 'Oak Target', x: well.x + 9, z: well.z - 6, strafe: false, element: 'earth' },
      { id: 'dummy_2', name: 'Wisp Runner', x: well.x - 10, z: well.z + 8, strafe: true, element: 'electricity' },
    ];
    for (const d of dummies) {
      const y = getTerrainHeight(d.x, d.z, this.seed);
      this.players.set(d.id, {
        id: d.id,
        name: d.name,
        color: this.getPlayerPvpColor(d.element),
        skin: 'default',
        element: d.element,
        pendingElement: null,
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
        stoneShieldHp: 0,
        stoneShieldTimer: 0,
        burnTimer: 0,
        burnDps: 0,
        burnOwnerId: null,
        slowTimer: 0,
        slowFactor: 1.0,
        speedBoostTimer: 0,
        speedBoostMult: 1.0,
        damageReductionTimer: 0,
        damageReductionFactor: 1.0,
        speedMult: 1.0,
        respawnTimer: 0,
        downed: false,
        downedTimer: 0,
        reviveProgress: 0,
        knockbackPct: 0,
        knockbackTimer: 0,
        roundWins: 0,
        wardBraceTimer: 0,
        lastHitById: null,
        role: 'none',
        disguise: null,
        frogUntil: 0,
        killedById: null,
        lastDamageTime: -999,
        kills: 0,
        deaths: 0,
        cooldowns: { lmb: 0, rmb: 0, e: 0, q: 0, r: 0, sparkBolt: 0, emberLob: 0, windstep: 0, stoneWard: 0, cataclysm: 0, meleeLight: 0, meleeHeavy: 0, guardBrace: 0 },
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

  setMode(playerId, mode, bestOf, difficulty) {
    if (playerId !== this.hostId || this.state !== 'lobby') return;
    this.mode = sanitizeMode(mode);
    if (bestOf !== undefined) {
      this.knockbackBestOf = sanitizeBestOf(bestOf);
    }
    if (difficulty !== undefined) {
      this.hordeDifficulty = sanitizeDifficulty(difficulty);
    }
    // Exclusive Shruti skin is only selectable in "For Shruti" modes
    if (this.mode === 'pvp') {
      for (const p of this.players.values()) {
        p.skin = 'default';
        p.color = this.getPlayerPvpColor(p.element);
      }
    } else {
      for (const p of this.players.values()) {
        p.color = p.skin === 'shruti' ? '#f28bb2' : this.allocateColor();
      }
    }
    this.stormfront.active = CONFIG.stormfront.enabled && this.mode === 'pvp';
    this.broadcastRoomState();
  }

  setSkin(playerId, skin) {
    if (this.state !== 'lobby') return;
    const p = this.players.get(playerId);
    if (!p) return;
    const clean = this.sanitizeSkin(skin);
    p.skin = clean;
    p.color =
      this.mode === 'pvp'
        ? this.getPlayerPvpColor(p.element)
        : clean === 'shruti'
        ? '#f28bb2'
        : this.allocateColor();
    this.broadcastRoomState();
  }

  setElement(playerId, element) {
    const p = this.players.get(playerId);
    if (!p) return;
    const clean = sanitizeElement(element);
    if (this.state === 'lobby') {
      p.element = clean;
      p.pendingElement = null;
      if (this.mode === 'pvp') {
        p.color = this.getPlayerPvpColor(clean);
      }
      this.broadcastRoomState();
    } else if (this.state === 'playing' && this.mode === 'pvp') {
      if (!p.alive || this.debugMode) {
        p.pendingElement = clean;
        if (this.debugMode && p.alive) {
          p.element = clean;
          p.pendingElement = null;
          p.color = this.getPlayerPvpColor(clean);
        }
      } else {
        p.pendingElement = clean;
      }
    }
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
      mode: this.mode,
      bestOf: this.knockbackBestOf,
      difficulty: this.hordeDifficulty,
      bestWave: this.bestWave,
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
    this.world = generateWorld(this.seed, this.mode);
    this.gloamGrid = new GloamGrid(this.world);

    this.projectiles = [];
    this.fireZones = [];
    this.zones = []; // Firewall, Healing Spring, Static Field, Maelstrom
    this.seismicWaves = [];
    this.wards = [];
    this.cataclysms = [];
    this.enemies = [];
    this.destroyedProps.clear();
    this.matchTime = 0;
    this.winnerId = null;
    this.leaderId = null;
    this.proposalState = null;
    this.treeCottageTriggered = false;
    this.treeCottageCinematic = null;
    this.treeCottageEntryTimes.clear();

    this.horde = null;
    this.knockback = null;
    this.prophunt = null;

    this.stormfront = {
      active: CONFIG.stormfront.enabled && this.mode === 'pvp',
      x: this.rng.range(-50, 50),
      z: this.rng.range(-50, 50),
      vx: this.rng.range(-4, 4) || 2.8,
      vz: this.rng.range(-4, 4) || -2.4,
      radius: CONFIG.stormfront.radius,
      lightningTimer: CONFIG.stormfront.lightningInterval,
      pendingStrike: null,
    };

    const humanPlayers = [...this.players.values()].filter((p) => !p.isDummy);
    if (this.mode === 'horde') {
      this.horde = {
        wave: 0,
        bestWave: this.bestWave,
        difficulty: this.hordeDifficulty,
        phase: 'intro', // 'intro' | 'active' | 'breather'
        timer: CONFIG.horde.introDuration,
        remaining: 0,
      };
    } else if (this.mode === 'knockback') {
      this.knockback = {
        bestOf: this.knockbackBestOf,
        targetWins: Math.ceil(this.knockbackBestOf / 2),
        round: 1,
        phase: 'playing', // 'playing' | 'round_end'
        phaseTimer: 0,
        ringRadius: CONFIG.knockback.ringStartRadius,
        roundWinnerId: null,
      };
    } else if (this.mode === 'prophunt') {
      const seeker = humanPlayers[0] || null;
      this.prophunt = {
        round: 1,
        timer: CONFIG.prophunt.roundDuration,
        blindfoldTimer: CONFIG.prophunt.blindfoldDuration,
        phase: 'playing', // 'playing' | 'round_end'
        phaseTimer: 0,
        seekerId: seeker ? seeker.id : null,
        roundWinnerRole: null,
        radarBand: 'cold',
        radarDist: 999,
      };
    }

    let pIdx = 0;
    for (const p of this.players.values()) {
      if (p.isDummy) {
        this.players.delete(p.id);
        continue;
      }
      this.resetPlayerForModeSpawn(p, pIdx++);
    }
  }

  resetPlayerForModeSpawn(p, idx = 0) {
    let sp;
    if (this.mode === 'knockback') {
      const total = Math.max(1, [...this.players.values()].filter((pl) => !pl.isDummy).length);
      const a = (idx / total) * Math.PI * 2;
      const sx = Math.cos(a) * 16.0;
      const sz = Math.sin(a) * 16.0;
      sp = { x: sx, z: sz, y: getTerrainHeight(sx, sz, this.seed, 'knockback') };
      p.yaw = Math.atan2(sx, sz); // face inward toward center well
    } else if (this.mode === 'horde') {
      const well = this.world.wells[0] || { x: 0, z: 0 };
      const a = idx * 2.2 + 0.5;
      const sx = well.x + Math.cos(a) * 4.5;
      const sz = well.z + Math.sin(a) * 4.5;
      sp = { x: sx, z: sz, y: getTerrainHeight(sx, sz, this.seed, 'horde') };
    } else if (this.mode === 'prophunt') {
      const isSeeker = this.prophunt && p.id === this.prophunt.seekerId;
      p.role = isSeeker ? 'seeker' : 'hider';
      p.disguise = null;
      if (isSeeker) {
        const well = this.world.wells[0] || { x: 0, z: 0 };
        sp = { x: well.x + 2, z: well.z + 2, y: getTerrainHeight(well.x + 2, well.z + 2, this.seed, 'prophunt') };
      } else {
        sp = this.pickBestSpawn(p.id);
      }
    } else {
      sp = this.pickBestSpawn(p.id);
    }

    p.x = sp.x;
    p.y = sp.y;
    p.z = sp.z;
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;
    p.hp = this.mode === 'prophunt' && p.role === 'hider' ? CONFIG.prophunt.hiderMaxHp : CONFIG.player.maxHp;
    p.gloam = this.mode === 'knockback' ? 60 : CONFIG.player.respawnGloam;
    p.alive = true;
    p.crouching = false;
    p.attuning = false;
    p.dashTimer = 0;
    p.shieldTimer = this.mode === 'pvp' ? CONFIG.player.spawnShieldDuration : 0;
    p.stoneShieldHp = 0;
    p.stoneShieldTimer = 0;
    p.burnTimer = 0;
    p.burnDps = 0;
    p.burnOwnerId = null;
    p.slowTimer = 0;
    p.slowFactor = 1.0;
    p.speedBoostTimer = 0;
    p.speedBoostMult = 1.0;
    p.damageReductionTimer = 0;
    p.damageReductionFactor = 1.0;
    p.speedMult = 1.0;
    p.pendingElement = null;
    if (this.mode === 'pvp') {
      p.color = this.getPlayerPvpColor(p.element);
    }
    p.respawnTimer = 0;
    p.downed = false;
    p.downedTimer = 0;
    p.reviveProgress = 0;
    p.knockbackPct = 0;
    p.knockbackTimer = 0;
    p.roundWins = 0;
    p.wardBraceTimer = 0;
    p.lastHitById = null;
    p.frogUntil = 0;
    if (this.mode !== 'prophunt') {
      p.role = 'none';
      p.disguise = null;
    }
    p.killedById = null;
    p.lastDamageTime = -999;
    p.kills = 0;
    p.deaths = 0;
    p.inputQueue = [];
    for (const k of Object.keys(p.cooldowns)) p.cooldowns[k] = 0;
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
        style: w.style || 'ward',
        width: w.halfW * 2,
        height: w.height,
        thickness: w.halfD * 2,
      })),
      zones: this.zones.map((z) => ({
        id: z.id,
        kind: z.kind,
        ownerId: z.ownerId,
        x: z.x,
        y: z.y !== undefined ? z.y : z.baseY,
        z: z.z,
        radius: z.radius,
        width: z.halfW ? z.halfW * 2 : undefined,
        height: z.height,
        thickness: z.halfD ? z.halfD * 2 : undefined,
        rotY: z.rotY || 0,
        ttl: z.ttl,
        maxTtl: z.maxTtl,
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

    // Freeze or restrict inputs during Proposal, Tree-Cottage Cinematic, Horde downed, or PropHunt Seeker blindfold
    const frozenByProposal = !!(this.proposalState && this.proposalState.active);
    const frozenByTreeCottage = !!(this.treeCottageCinematic && this.treeCottageCinematic.active);
    const frozenByBlindfold = this.mode === 'prophunt' && p.role === 'seeker' && this.prophunt && this.prophunt.blindfoldTimer > 0;
    const downedInHorde = this.mode === 'horde' && p.downed;
    const isInputFrozen = frozenByProposal || frozenByTreeCottage || frozenByBlindfold || downedInHorde;

    const clean = {
      seq,
      moveF: isInputFrozen ? 0 : clamp(Number(msg.moveF) || 0, -1, 1),
      moveR: isInputFrozen ? 0 : clamp(Number(msg.moveR) || 0, -1, 1),
      yaw: Number.isFinite(msg.yaw) ? msg.yaw : p.yaw,
      pitch: clamp(Number.isFinite(msg.pitch) ? msg.pitch : p.pitch, CONFIG.camera.minPitch, CONFIG.camera.maxPitch),
      jump: !isInputFrozen && !!msg.jump,
      sprint: !isInputFrozen && !!msg.sprint,
      crouch: !isInputFrozen && !!msg.crouch,
      attune: !isInputFrozen && !!msg.attune,
      shoulder: msg.shoulder === -1 ? -1 : 1,
    };

    if (p.inputQueue.length < CONFIG.network.inputBufferMax) {
      p.inputQueue.push(clean);
    }
    p.latestInput = clean;
  }

  handleMorphProp(playerId) {
    if (this.state !== 'playing' || this.mode !== 'prophunt') return;
    if (this.proposalState && this.proposalState.active) return;
    if (this.treeCottageCinematic && this.treeCottageCinematic.active) return;
    const p = this.players.get(playerId);
    if (!p || !p.alive || p.role !== 'hider') return;

    const prop = findNearestMorphableProp(this.world, p.x, p.z, this.destroyedProps, CONFIG.prophunt.morphRange);
    if (!prop) return;

    p.disguise = {
      kind: prop.kind,
      label: prop.label,
      variant: prop.variant,
      scale: prop.scale,
      propId: prop.id,
    };
    this.broadcastEvent(GAME_EVENT.PROP_MORPH, {
      playerId: p.id,
      disguise: p.disguise,
    });
  }

  handleTriggerPropose(playerId) {
    if (this.state !== 'playing') return;
    if (this.proposalState && this.proposalState.active) return;
    if (this.treeCottageCinematic && this.treeCottageCinematic.active) return;
    if (!CONFIG.shrutiModes.includes(this.mode)) return;
    if (playerId !== this.hostId) return;

    const proposer = this.players.get(playerId);
    if (!proposer || !proposer.alive || proposer.downed) return;
    if (proposer.name.trim().toLowerCase() !== CONFIG.proposal.hostUsername) return;

    // Find closest human partner within trigger distance
    let partner = null;
    let bestDist = Infinity;
    for (const p of this.players.values()) {
      if (p.id === playerId || p.isDummy || !p.alive) continue;
      const d = Math.hypot(p.x - proposer.x, p.y - proposer.y, p.z - proposer.z);
      if (d < bestDist) {
        bestDist = d;
        partner = p;
      }
    }
    if (!partner || bestDist > CONFIG.proposal.serverToleranceDist) return;

    // Freeze velocities immediately
    for (const p of this.players.values()) {
      p.vx = 0;
      p.vy = 0;
      p.vz = 0;
      p.dashTimer = 0;
      p.attuning = false;
      p.inputQueue = [];
    }

    const yashYaw = Math.atan2(-(partner.x - proposer.x), -(partner.z - proposer.z));
    const partnerYaw = Math.atan2(-(proposer.x - partner.x), -(proposer.z - partner.z));
    proposer.yaw = yashYaw;
    partner.yaw = partnerYaw;

    this.proposalState = {
      active: true,
      phase: 'kneeling', // 'kneeling' | 'resolved'
      proposerId: proposer.id,
      partnerId: partner.id,
      choice: null,
      timer: 0,
      yashYaw,
      partnerYaw,
    };

    this.broadcastEvent(GAME_EVENT.PROPOSAL_START, {
      proposerId: proposer.id,
      partnerId: partner.id,
      proposerName: proposer.name,
      partnerName: partner.name,
      yashPos: { x: proposer.x, y: proposer.y, z: proposer.z },
      partnerPos: { x: partner.x, y: partner.y, z: partner.z },
      yashYaw,
      partnerYaw,
    });
    this.broadcastSnapshot();
  }

  handleProposalChoice(playerId, choice) {
    if (!this.proposalState || !this.proposalState.active) return;
    if (this.proposalState.phase !== 'kneeling') return;
    if (playerId !== this.proposalState.partnerId) return;

    const cleanChoice = choice === 'accept' ? 'accept' : choice === 'reject' ? 'reject' : null;
    if (!cleanChoice) return;

    this.proposalState.phase = 'resolved';
    this.proposalState.choice = cleanChoice;
    this.proposalState.timer =
      cleanChoice === 'accept' ? CONFIG.proposal.acceptDuration : CONFIG.proposal.rejectDuration;

    if (cleanChoice === 'reject') {
      const proposer = this.players.get(this.proposalState.proposerId);
      if (proposer) {
        proposer.frogUntil = performance.now() + 3200;
      }
    }

    this.broadcastEvent(GAME_EVENT.PROPOSAL_RESOLVE, {
      choice: cleanChoice,
      proposerId: this.proposalState.proposerId,
      partnerId: this.proposalState.partnerId,
    });
    this.broadcastSnapshot();
  }

  handleCast(playerId, msg) {
    if (this.proposalState && this.proposalState.active) return;
    if (this.treeCottageCinematic && this.treeCottageCinematic.active) return;
    const p = this.players.get(playerId);
    if (!p || !p.alive || p.downed || this.state !== 'playing') return;
    if (p.attuning || p.latestInput.attune) return;

    const rawSpell = msg.spell;
    const yaw = Number.isFinite(msg.yaw) ? msg.yaw : p.yaw;
    const pitch = clamp(Number.isFinite(msg.pitch) ? msg.pitch : p.pitch, CONFIG.camera.minPitch, CONFIG.camera.maxPitch);
    const shoulderFloat = Number.isFinite(msg.shoulder) ? clamp(msg.shoulder, -1, 1) : p.shoulder;

    if (this.mode === 'knockback') {
      const kbCfg = CONFIG.knockback;
      if (!['meleeLight', 'meleeHeavy', 'windstep', 'guardBrace'].includes(rawSpell)) return;
      if ((p.cooldowns[rawSpell] || 0) > 0) return;

      p.yaw = yaw;
      p.pitch = pitch;
      p.shoulder = shoulderFloat >= 0 ? 1 : -1;
      if (p.shieldTimer > 0) p.shieldTimer = 0;

      if (rawSpell === 'meleeLight') {
        p.cooldowns.meleeLight = kbCfg.lightCooldown;
        this.castMelee(p, false);
      } else if (rawSpell === 'meleeHeavy') {
        p.cooldowns.meleeHeavy = kbCfg.heavyCooldown;
        this.castMelee(p, true);
      } else if (rawSpell === 'windstep') {
        p.cooldowns.windstep = kbCfg.windstepCooldown;
        this.castWindstep(p);
      } else if (rawSpell === 'guardBrace') {
        p.cooldowns.guardBrace = kbCfg.guardBraceCooldown;
        this.castGuardBrace(p);
      }
      return;
    }

    const slot = getSlotFromSpell(rawSpell);
    const spec = getSpellSpec(p.element, rawSpell, this.mode);
    if (!spec || !slot) return;

    if (this.mode === 'prophunt') {
      if (p.role === 'seeker' && this.prophunt && this.prophunt.blindfoldTimer > 0) return;
      if (p.role === 'hider' && slot !== 'e') return;
    }

    const cdKey = this.mode === 'pvp' ? slot : spec.id;
    if ((p.cooldowns[cdKey] || 0) > 0 || (p.cooldowns[slot] || 0) > 0) return;
    if (p.gloam < spec.cost) return;

    p.yaw = yaw;
    p.pitch = pitch;
    p.shoulder = shoulderFloat >= 0 ? 1 : -1;

    // Casting cancels spawn shield early
    if (p.shieldTimer > 0) p.shieldTimer = 0;

    // Check if caster is standing inside an enemy Electricity Static Field -> zap!
    if (this.mode === 'pvp') {
      for (const z of this.zones) {
        if (z.kind !== 'staticField' || z.ownerId === p.id) continue;
        if (Math.hypot(p.x - z.x, p.z - z.z) <= z.radius && Math.abs(p.y - z.y) < 3.2) {
          const lastZap = z.lastZapAt.get(p.id) || -99;
          if (this.matchTime - lastZap >= z.zapIcd) {
            z.lastZapAt.set(p.id, this.matchTime);
            this.applyDamage(p, z.zapDamage, z.ownerId, 'Static Field', z.x, z.z);
            this.broadcastEvent(GAME_EVENT.CHAIN_LIGHTNING, {
              ownerId: z.ownerId,
              color: CONFIG.elements.electricity.color,
              segments: [
                {
                  from: { x: z.x, y: z.y + 1.5, z: z.z },
                  to: { x: p.x, y: p.y + 1.15, z: p.z },
                },
              ],
            });
          }
        }
      }
    }

    if (!p.alive) return; // In case Static Field zap killed them

    // Consume cost & trigger cooldown
    if (spec.drainsAll) {
      p.gloam = 0;
    } else {
      p.gloam = Math.max(0, p.gloam - spec.cost);
    }
    p.cooldowns[slot] = spec.cooldown;
    if (cdKey !== slot) p.cooldowns[cdKey] = spec.cooldown;

    const aimRay = this.computeCameraAim(p, spec, msg.lockTargetId, shoulderFloat);

    if (this.mode !== 'pvp') {
      if (spec.id === 'sparkBolt') this.castSparkBolt(p, aimRay);
      else if (spec.id === 'emberLob') this.castEmberLob(p, aimRay);
      else if (spec.id === 'windstep') this.castWindstep(p);
      else if (spec.id === 'stoneWard') this.castStoneWard(p, aimRay, spec);
      else if (spec.id === 'cataclysm') this.castCataclysm(p, aimRay, spec);
      return;
    }

    // Standard PvP: 4 Elemental Wizard kits
    switch (spec.id) {
      // Fire
      case 'cinderBolt':
        this.castElementBolt(p, aimRay, spec, 'cinderBolt', CONFIG.elements.fire.color);
        break;
      case 'fireEmberLob':
        this.castEmberLob(p, aimRay, spec);
        break;
      case 'flameDash':
        this.castFlameDash(p, spec);
        break;
      case 'firewall':
        this.castFirewall(p, aimRay, spec);
        break;
      case 'cataclysm':
        this.castCataclysm(p, aimRay, spec);
        break;

      // Water
      case 'aquaLance':
        this.castElementBolt(p, aimRay, spec, 'aquaLance', CONFIG.elements.water.color);
        break;
      case 'tidalSurge':
        this.castTidalSurge(p, aimRay, spec);
        break;
      case 'mistStep':
        this.castMistStep(p, spec);
        break;
      case 'healingSpring':
        this.castHealingSpring(p, aimRay, spec);
        break;
      case 'maelstrom':
        this.castMaelstrom(p, aimRay, spec);
        break;

      // Earth
      case 'stoneShard':
        this.castElementBolt(p, aimRay, spec, 'stoneShard', CONFIG.elements.earth.color);
        break;
      case 'seismicSlam':
        this.castSeismicSlam(p, aimRay, spec);
        break;
      case 'earthenSurge':
        this.castEarthenSurge(p, spec);
        break;
      case 'stoneWard':
        this.castStoneWard(p, aimRay, spec);
        break;
      case 'tectonicRupture':
        this.castTectonicRupture(p, aimRay, spec);
        break;

      // Electricity
      case 'arcBolt':
        this.castElementBolt(p, aimRay, spec, 'arcBolt', CONFIG.elements.electricity.color);
        break;
      case 'chainLightning':
        this.castChainLightning(p, aimRay, spec);
        break;
      case 'voltBlink':
        this.castVoltBlink(p, spec);
        break;
      case 'staticField':
        this.castStaticField(p, aimRay, spec);
        break;
      case 'thunderstrike':
        this.castThunderstrike(p, aimRay, spec);
        break;
    }
  }

  castMelee(p, isHeavy) {
    const cfg = CONFIG.knockback;
    const range = isHeavy ? cfg.heavyRange : cfg.lightRange;
    const fx = -Math.sin(p.yaw);
    const fz = -Math.cos(p.yaw);

    this.broadcastEvent(GAME_EVENT.MELEE_SWING, {
      ownerId: p.id,
      kind: isHeavy ? 'meleeHeavy' : 'meleeLight',
      color: p.color,
      x: p.x + fx * 1.1,
      y: p.y + 1.15,
      z: p.z + fz * 1.1,
      yaw: p.yaw,
    });

    for (const v of this.players.values()) {
      if (v.id === p.id || !v.alive) continue;
      const dx = v.x - p.x;
      const dz = v.z - p.z;
      const dist = Math.hypot(dx, dz);
      if (dist > range || Math.abs(v.y - p.y) > 2.4) continue;
      const dot = dist > 0.15 ? (dx * fx + dz * fz) / dist : 1.0;
      if (dot < 0.15) continue;

      this.applyDamage(v, 0, p.id, isHeavy ? 'Smash Slam' : 'Smash Slash', p.x, p.z);
      this.broadcastEvent(GAME_EVENT.PROJECTILE_HIT, {
        kind: isHeavy ? 'emberLob' : 'sparkBolt',
        ownerId: p.id,
        hitPlayerId: v.id,
        color: isHeavy ? '#ffd369' : p.color,
        x: v.x,
        y: v.y + 1.15,
        z: v.z,
      });
    }
  }

  castGuardBrace(p) {
    p.wardBraceTimer = CONFIG.knockback.guardBraceDuration;
    p.vx *= 0.25;
    p.vz *= 0.25;
    this.broadcastEvent(GAME_EVENT.SPELL_CAST, {
      spell: 'guardBrace',
      ownerId: p.id,
      color: '#ffd369',
      x: p.x,
      y: p.y + 1.0,
      z: p.z,
      dx: 0,
      dy: 0,
      dz: 0,
    });
  }

  computeCameraAim(p, spec = null, lockTargetId = null, shoulderFloat = null) {
    const sh = shoulderFloat !== null ? shoulderFloat : p.shoulder;
    const pose = computeCameraPose(p, sh, this.world, this.destroyedProps, this.wards);
    const { camPos, lookDir, muzzle } = pose;

    // Auto-aim lock check (when client sends a validated lockTargetId)
    let lockedTargetPoint = null;
    if (lockTargetId && spec && (spec.aimType === 'projectile' || spec.aimType === 'arc' || spec.aimType === 'chain' || spec.aimType === 'ground')) {
      let victim = this.players.get(lockTargetId);
      let victimAlive = victim && victim.id !== p.id && victim.alive && !victim.downed;
      let victimH = victim ? (victim.crouching ? 0.68 : 1.12) : 1.0;

      if (this.mode === 'horde') {
        if (victim) victimAlive = false;
        const enemy = this.enemies.find((e) => e.id === lockTargetId && e.hp > 0);
        if (enemy) {
          victim = enemy;
          victimAlive = true;
          victimH = enemy.height * 0.58;
        }
      }

      if (victim && victimAlive) {
        const chestY = victim.y + victimH;
        const dxC = victim.x - camPos.x;
        const dyC = chestY - camPos.y;
        const dzC = victim.z - camPos.z;
        const distC = Math.hypot(dxC, dyC, dzC);
        const dot = distC > 0.1 ? (dxC * lookDir.x + dyC * lookDir.y + dzC * lookDir.z) / distC : 0;
        if (distC <= 85 && dot >= 0.88) {
          const los =
            hasLineOfSight(camPos, { x: victim.x, y: chestY, z: victim.z }, this.world, this.destroyedProps, this.wards, false, this.zones) ||
            hasLineOfSight(camPos, { x: victim.x, y: victim.y + victimH + 0.35, z: victim.z }, this.world, this.destroyedProps, this.wards, false, this.zones);
          if (los) {
            const distM = Math.hypot(victim.x - muzzle.x, chestY - muzzle.y, victim.z - muzzle.z);
            const spd = spec.speed || 56;
            const lead = spec.aimType === 'ground' ? 0 : (distM / spd) * (spec.aimType === 'arc' ? 0.6 : 0.95);
            lockedTargetPoint = {
              x: victim.x + (victim.vx || 0) * lead,
              y: chestY,
              z: victim.z + (victim.vz || 0) * lead,
            };
          }
        }
      }
    }

    if (lockedTargetPoint) {
      const dx = lockedTargetPoint.x - muzzle.x;
      const dy = lockedTargetPoint.y - muzzle.y;
      const dz = lockedTargetPoint.z - muzzle.z;
      const len = Math.hypot(dx, dy, dz) || 1;
      return {
        pose,
        camPos,
        dir: lookDir,
        target: lockedTargetPoint,
        worldHit: lockedTargetPoint,
        muzzle,
        spawnOrigin: muzzle,
        shotDir: { x: dx / len, y: dy / len, z: dz / len },
      };
    }

    // True Crosshair-to-World Convergence against terrain, props, wards, AND enemy capsules
    const targets = this.mode === 'horde' ? this.enemies : [...this.players.values()];
    const conv = computeCrosshairWorldHit(pose, 110, this.world, this.destroyedProps, this.wards, targets, p.id);

    return {
      pose,
      camPos,
      dir: lookDir,
      target: conv.point,
      worldHit: conv.hitKind ? conv.point : null,
      muzzle: conv.spawnOrigin,
      spawnOrigin: conv.spawnOrigin,
      shotDir: conv.shotDir,
    };
  }

  getDashVector(p) {
    const inp = p.latestInput;
    const sinY = Math.sin(p.yaw);
    const cosY = Math.cos(p.yaw);
    let dx = -sinY * inp.moveF + cosY * inp.moveR;
    let dz = -cosY * inp.moveF - sinY * inp.moveR;
    const len = Math.hypot(dx, dz);
    if (len > 0.1) {
      return { dx: dx / len, dz: dz / len };
    }
    return { dx: -sinY, dz: -cosY };
  }

  castSparkBolt(p, aim) {
    const spec = CONFIG.spells.sparkBolt;
    const id = this.nextEntityId++;
    this.projectiles.push({
      id,
      kind: 'sparkBolt',
      spellName: spec.name,
      ownerId: p.id,
      color: p.color,
      x: aim.muzzle.x,
      y: aim.muzzle.y,
      z: aim.muzzle.z,
      vx: aim.shotDir.x * spec.speed,
      vy: aim.shotDir.y * spec.speed,
      vz: aim.shotDir.z * spec.speed,
      radius: spec.radius,
      damage: spec.damage,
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

  castElementBolt(p, aim, spec, kind, color) {
    const id = this.nextEntityId++;
    this.projectiles.push({
      id,
      kind,
      spellName: spec.name,
      ownerId: p.id,
      color,
      x: aim.muzzle.x,
      y: aim.muzzle.y,
      z: aim.muzzle.z,
      vx: aim.shotDir.x * spec.speed,
      vy: aim.shotDir.y * spec.speed,
      vz: aim.shotDir.z * spec.speed,
      radius: spec.radius,
      damage: spec.damage,
      burnDuration: spec.burnDuration || 0,
      burnDps: spec.burnDps || 0,
      knockbackHoriz: spec.knockbackHoriz || 0,
      knockbackUp: spec.knockbackUp || 0,
      shieldMult: spec.shieldMult || 1.0,
      gravity: 0,
      life: spec.maxLife,
    });

    this.broadcastEvent(GAME_EVENT.SPELL_CAST, {
      spell: kind,
      ownerId: p.id,
      color,
      x: aim.muzzle.x,
      y: aim.muzzle.y,
      z: aim.muzzle.z,
      dx: aim.shotDir.x,
      dy: aim.shotDir.y,
      dz: aim.shotDir.z,
    });
  }

  castEmberLob(p, aim, spec = CONFIG.spells.emberLob) {
    const id = this.nextEntityId++;
    const vel = computeArcLaunchVelocity(aim.shotDir, spec.speed, spec.upBoost || 4.2);

    this.projectiles.push({
      id,
      kind: 'emberLob',
      spellName: spec.name,
      ownerId: p.id,
      color: '#ff6d2d',
      x: aim.muzzle.x,
      y: aim.muzzle.y,
      z: aim.muzzle.z,
      vx: vel.vx,
      vy: vel.vy,
      vz: vel.vz,
      radius: spec.radius,
      gravity: spec.gravity,
      blastRadius: spec.blastRadius,
      maxDamage: spec.maxDamage,
      minDamage: spec.minDamage,
      fireDuration: spec.fireDuration,
      fireRadius: spec.fireRadius,
      fireDps: spec.fireDps,
      life: 4.5,
    });

    this.broadcastEvent(GAME_EVENT.SPELL_CAST, {
      spell: spec.id,
      ownerId: p.id,
      color: '#ff6d2d',
      x: aim.muzzle.x,
      y: aim.muzzle.y,
      z: aim.muzzle.z,
      dx: vel.vx,
      dy: vel.vy,
      dz: vel.vz,
    });
  }

  castWindstep(p) {
    const spec = CONFIG.spells.windstep;
    const { dx, dz } = this.getDashVector(p);
    const dashSpeed = spec.distance / spec.duration;
    p.dashTimer = spec.duration;
    p.dashVx = dx * dashSpeed;
    p.dashVz = dz * dashSpeed;
    if (this.mode === 'knockback' && !p.grounded) {
      p.vy = Math.max(p.vy, CONFIG.knockback.windstepAirVy);
    }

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

  // FIRE: E - Flame Dash (fast dash leaving burning trail behind)
  castFlameDash(p, spec) {
    const { dx, dz } = this.getDashVector(p);
    const startX = p.x;
    const startZ = p.z;
    const dashSpeed = spec.distance / spec.duration;
    p.dashTimer = spec.duration;
    p.dashVx = dx * dashSpeed;
    p.dashVz = dz * dashSpeed;

    // Leave 3 burning trail patches behind along the dash vector
    for (let i = 0; i < 3; i++) {
      const d = 1.2 + i * 2.4;
      const fx = clamp(startX + dx * d, -CONFIG.world.halfSize + 3, CONFIG.world.halfSize - 3);
      const fz = clamp(startZ + dz * d, -CONFIG.world.halfSize + 3, CONFIG.world.halfSize - 3);
      const fy = getTerrainHeight(fx, fz, this.seed, this.mode);
      this.fireZones.push({
        id: `fire_${this.nextEntityId++}`,
        ownerId: p.id,
        ignoreOwner: true,
        x: fx,
        y: fy,
        z: fz,
        radius: spec.trailRadius,
        ttl: spec.trailDuration,
        dps: spec.trailDps,
      });
    }

    this.broadcastEvent(GAME_EVENT.SPELL_CAST, {
      spell: 'flameDash',
      ownerId: p.id,
      color: CONFIG.elements.fire.color,
      x: p.x,
      y: p.y + 0.6,
      z: p.z,
      dx,
      dy: 0,
      dz,
      trailRadius: spec.trailRadius,
      trailDuration: spec.trailDuration,
      distance: spec.distance,
    });
  }

  // FIRE: Q - Firewall (tall curtain of fire blocking sightlines & igniting enemies/projectiles)
  castFirewall(p, aim, spec) {
    const pos = resolveGroundTarget(p, aim.pose, spec.maxRange, spec.defaultDistance, this.world, this.destroyedProps, this.wards);
    const rotY = Math.atan2(-(pos.x - p.x), -(pos.z - p.z));
    const zone = {
      id: `zone_${this.nextEntityId++}`,
      kind: 'firewall',
      ownerId: p.id,
      type: 'box',
      x: pos.x,
      y: pos.y,
      z: pos.z,
      baseY: pos.y - 0.3,
      topY: pos.y + spec.height,
      halfW: spec.width * 0.5,
      halfD: spec.thickness * 0.5,
      height: spec.height,
      rotY,
      cos: Math.cos(rotY),
      sin: Math.sin(rotY),
      ttl: spec.duration,
      maxTtl: spec.duration,
      dps: spec.dps,
      burnDuration: spec.burnDuration,
      burnDps: spec.burnDps,
      projBonusDmg: spec.projBonusDmg,
      ignitedProjIds: new Set(),
      contactMap: new Map(),
    };
    this.zones.push(zone);

    this.broadcastEvent(GAME_EVENT.ZONE_SPAWNED, {
      id: zone.id,
      kind: 'firewall',
      ownerId: p.id,
      x: zone.x,
      y: zone.y,
      z: zone.z,
      width: spec.width,
      height: spec.height,
      thickness: spec.thickness,
      rotY,
      ttl: spec.duration,
      maxTtl: spec.duration,
    });
    this.broadcastEvent(GAME_EVENT.SPELL_CAST, {
      spell: 'firewall',
      ownerId: p.id,
      color: CONFIG.elements.fire.color,
      x: pos.x,
      y: pos.y,
      z: pos.z,
    });
  }

  // WATER: RMB - Tidal Surge (wide rolling wave pushing enemies back, extinguishing fire, slowing targets)
  castTidalSurge(p, aim, spec) {
    const hLen = Math.hypot(aim.dir.x, aim.dir.z) || 1;
    const dx = aim.dir.x / hLen;
    const dz = aim.dir.z / hLen;
    const id = this.nextEntityId++;
    const startX = p.x + dx * 0.9;
    const startZ = p.z + dz * 0.9;
    const startY = getTerrainHeight(startX, startZ, this.seed, this.mode) + 0.65;

    this.projectiles.push({
      id,
      kind: 'tidalSurge',
      spellName: spec.name,
      ownerId: p.id,
      color: CONFIG.elements.water.color,
      x: startX,
      y: startY,
      z: startZ,
      vx: dx * spec.speed,
      vy: 0,
      vz: dz * spec.speed,
      dirX: dx,
      dirZ: dz,
      speed: spec.speed,
      radius: spec.radius,
      damage: spec.damage,
      knockbackHoriz: spec.knockbackHoriz,
      knockbackUp: spec.knockbackUp,
      slowDuration: spec.slowDuration,
      slowFactor: spec.slowFactor,
      hitIds: new Set(),
      terrainHugging: true,
      gravity: 0,
      life: spec.maxLife,
    });

    this.broadcastEvent(GAME_EVENT.SPELL_CAST, {
      spell: 'tidalSurge',
      ownerId: p.id,
      color: CONFIG.elements.water.color,
      x: startX,
      y: startY,
      z: startZ,
      dx,
      dy: 0,
      dz,
    });
  }

  // WATER: E - Mist Step (quick watery blink with DR + cleanses burn/slow)
  castMistStep(p, spec) {
    const { dx, dz } = this.getDashVector(p);
    const dashSpeed = spec.distance / spec.duration;
    p.dashTimer = spec.duration;
    p.dashVx = dx * dashSpeed;
    p.dashVz = dz * dashSpeed;
    p.damageReductionTimer = spec.drDuration;
    p.damageReductionFactor = spec.drFactor;
    // Cleanse burn and slow immediately
    p.burnTimer = 0;
    p.burnDps = 0;
    p.slowTimer = 0;
    p.slowFactor = 1.0;

    this.broadcastEvent(GAME_EVENT.SPELL_CAST, {
      spell: 'mistStep',
      ownerId: p.id,
      color: CONFIG.elements.water.color,
      x: p.x,
      y: p.y + 1.0,
      z: p.z,
      dx,
      dy: 0,
      dz,
    });
  }

  // WATER: Q - Healing Spring (glowing 5s pool that heals you and accelerates Gloam draw)
  castHealingSpring(p, aim, spec) {
    const pos = resolveGroundTarget(p, aim.pose, spec.maxRange, spec.defaultDistance, this.world, this.destroyedProps, this.wards);
    const zone = {
      id: `zone_${this.nextEntityId++}`,
      kind: 'healingSpring',
      ownerId: p.id,
      x: pos.x,
      y: pos.y,
      z: pos.z,
      radius: spec.radius,
      ttl: spec.duration,
      maxTtl: spec.duration,
      healPerSec: spec.healPerSec,
      gloamPerSec: spec.gloamPerSec,
    };
    this.zones.push(zone);

    // Immediately extinguish any fire zones inside the spring
    for (let i = this.fireZones.length - 1; i >= 0; i--) {
      const f = this.fireZones[i];
      if (Math.hypot(f.x - pos.x, f.z - pos.z) <= spec.radius + f.radius) {
        this.fireZones.splice(i, 1);
      }
    }

    this.broadcastEvent(GAME_EVENT.ZONE_SPAWNED, {
      id: zone.id,
      kind: 'healingSpring',
      ownerId: p.id,
      x: zone.x,
      y: zone.y,
      z: zone.z,
      radius: spec.radius,
      ttl: spec.duration,
      maxTtl: spec.duration,
    });
    this.broadcastEvent(GAME_EVENT.SPELL_CAST, {
      spell: 'healingSpring',
      ownerId: p.id,
      color: CONFIG.elements.water.color,
      x: pos.x,
      y: pos.y,
      z: pos.z,
    });
  }

  // WATER: R - Maelstrom (1.5s warning -> swirling vortex pulling enemies & dealing continuous damage)
  castMaelstrom(p, aim, spec) {
    const pos = resolveGroundTarget(p, aim.pose, spec.maxRange, 22, this.world, this.destroyedProps, this.wards);
    const id = `cat_${this.nextEntityId++}`;
    this.cataclysms.push({
      id,
      kind: 'maelstrom',
      ownerId: p.id,
      x: pos.x,
      y: pos.y,
      z: pos.z,
      radius: spec.radius,
      timer: spec.warningDuration,
      spec,
    });

    this.broadcastEvent(GAME_EVENT.CATACLYSM_WARNING, {
      id,
      kind: 'maelstrom',
      ownerId: p.id,
      color: CONFIG.elements.water.color,
      x: pos.x,
      y: pos.y,
      z: pos.z,
      radius: spec.radius,
      duration: spec.warningDuration,
    });
  }

  // EARTH: RMB - Seismic Slam (ground shockwave traveling along terrain, knocking up & shattering cover)
  castSeismicSlam(p, aim, spec) {
    const hLen = Math.hypot(aim.dir.x, aim.dir.z) || 1;
    const dx = aim.dir.x / hLen;
    const dz = aim.dir.z / hLen;
    const sx = p.x + dx * 0.9;
    const sz = p.z + dz * 0.9;
    const sy = getTerrainHeight(sx, sz, this.seed, this.mode);

    this.seismicWaves.push({
      id: `seis_${this.nextEntityId++}`,
      ownerId: p.id,
      x: sx,
      z: sz,
      dirX: dx,
      dirZ: dz,
      speed: spec.speed,
      radius: spec.radius,
      traveled: 0,
      maxRange: spec.maxRange,
      damage: spec.damage,
      knockupVy: spec.knockupVy,
      knockbackHoriz: spec.knockbackHoriz,
      hitPlayerIds: new Set(),
      hitWardIds: new Set(),
    });

    this.broadcastEvent(GAME_EVENT.SEISMIC_SLAM, {
      ownerId: p.id,
      x: sx,
      y: sy,
      z: sz,
      dx,
      dz,
      speed: spec.speed,
      maxRange: spec.maxRange,
      radius: spec.radius,
      color: CONFIG.elements.earth.color,
    });
    this.broadcastEvent(GAME_EVENT.SPELL_CAST, {
      spell: 'seismicSlam',
      ownerId: p.id,
      color: CONFIG.elements.earth.color,
      x: sx,
      y: sy,
      z: sz,
      dx,
      dy: 0,
      dz,
    });
  }

  // EARTH: E - Earthen Surge (short armored lunge + temporary 35 HP stone shield for 3s)
  castEarthenSurge(p, spec) {
    const { dx, dz } = this.getDashVector(p);
    const dashSpeed = spec.distance / spec.duration;
    p.dashTimer = spec.duration;
    p.dashVx = dx * dashSpeed;
    p.dashVz = dz * dashSpeed;
    p.stoneShieldHp = spec.shieldHp;
    p.stoneShieldTimer = spec.shieldDuration;

    this.broadcastEvent(GAME_EVENT.SPELL_CAST, {
      spell: 'earthenSurge',
      ownerId: p.id,
      color: CONFIG.elements.earth.color,
      x: p.x,
      y: p.y + 1.0,
      z: p.z,
      dx,
      dy: 0,
      dz,
    });
  }

  // EARTH (and legacy): Q - Stone Ward
  castStoneWard(p, aim = null, spec = CONFIG.spells.stoneWard) {
    let wx, wz, wy, rotY;
    if (aim && this.mode === 'pvp') {
      const pos = resolveGroundTarget(p, aim.pose, spec.maxRange || 10.0, spec.defaultDistance || spec.placeDistance, this.world, this.destroyedProps, this.wards);
      wx = pos.x;
      wz = pos.z;
      wy = pos.y;
      rotY = Math.atan2(-(wx - p.x), -(wz - p.z));
    } else {
      const sinY = Math.sin(p.yaw);
      const cosY = Math.cos(p.yaw);
      const dist = spec.placeDistance || 3.0;
      wx = clamp(p.x - sinY * dist, -CONFIG.world.halfSize + 4, CONFIG.world.halfSize - 4);
      wz = clamp(p.z - cosY * dist, -CONFIG.world.halfSize + 4, CONFIG.world.halfSize - 4);
      wy = getTerrainHeight(wx, wz, this.seed, this.mode);
      rotY = p.yaw;
    }

    if (this.mode === 'knockback') {
      p.wardBraceTimer = CONFIG.knockback.stoneWardBraceDuration;
      p.vx *= 0.2;
      p.vz *= 0.2;
    }

    const ward = {
      id: `ward_${this.nextEntityId++}`,
      ownerId: p.id,
      type: 'box',
      kind: 'ward',
      style: 'ward',
      x: wx,
      z: wz,
      baseY: wy - 0.5,
      topY: wy + spec.height,
      halfW: spec.width * 0.5,
      halfD: spec.thickness * 0.5,
      height: spec.height,
      rotY,
      cos: Math.cos(rotY),
      sin: Math.sin(rotY),
      hp: spec.hp,
      maxHp: spec.hp,
      ttl: spec.duration,
    };
    this.wards.push(ward);

    this.broadcastEvent(GAME_EVENT.WARD_SPAWNED, {
      id: ward.id,
      ownerId: p.id,
      style: 'ward',
      x: ward.x,
      z: ward.z,
      baseY: ward.baseY,
      rotY: ward.rotY,
      width: spec.width,
      height: spec.height,
      thickness: spec.thickness,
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

  // EARTH: R - Tectonic Rupture (1.5s warning -> jagged stone spires + rocky terrain cover)
  castTectonicRupture(p, aim, spec) {
    const pos = resolveGroundTarget(p, aim.pose, spec.maxRange, 22, this.world, this.destroyedProps, this.wards);
    const id = `cat_${this.nextEntityId++}`;
    this.cataclysms.push({
      id,
      kind: 'tectonicRupture',
      ownerId: p.id,
      x: pos.x,
      y: pos.y,
      z: pos.z,
      radius: spec.radius,
      timer: spec.warningDuration,
      spec,
    });

    this.broadcastEvent(GAME_EVENT.CATACLYSM_WARNING, {
      id,
      kind: 'tectonicRupture',
      ownerId: p.id,
      color: CONFIG.elements.earth.color,
      x: pos.x,
      y: pos.y,
      z: pos.z,
      radius: spec.radius,
      duration: spec.warningDuration,
    });
  }

  // ELECTRICITY: RMB - Chain Lightning (fast bolt arcing to up to 2 nearby enemies or off Standing Stone Wells)
  castChainLightning(p, aim, spec) {
    const id = this.nextEntityId++;
    this.projectiles.push({
      id,
      kind: 'chainLightning',
      spellName: spec.name,
      ownerId: p.id,
      color: CONFIG.elements.electricity.color,
      x: aim.muzzle.x,
      y: aim.muzzle.y,
      z: aim.muzzle.z,
      vx: aim.shotDir.x * spec.speed,
      vy: aim.shotDir.y * spec.speed,
      vz: aim.shotDir.z * spec.speed,
      radius: spec.radius,
      damage: spec.damage,
      chainDamage1: spec.chainDamage1,
      chainDamage2: spec.chainDamage2,
      chainRadius: spec.chainRadius,
      maxChains: spec.maxChains,
      gravity: 0,
      life: spec.maxLife,
    });

    this.broadcastEvent(GAME_EVENT.SPELL_CAST, {
      spell: 'chainLightning',
      ownerId: p.id,
      color: CONFIG.elements.electricity.color,
      x: aim.muzzle.x,
      y: aim.muzzle.y,
      z: aim.muzzle.z,
      dx: aim.shotDir.x,
      dy: aim.shotDir.y,
      dz: aim.shotDir.z,
    });
  }

  // ELECTRICITY: E - Volt Blink (instant zero-travel teleport-dash + speed boost)
  castVoltBlink(p, spec) {
    const { dx, dz } = this.getDashVector(p);
    const oldX = p.x;
    const oldY = p.y;
    const oldZ = p.z;

    // Step along blink path to stop cleanly before walls/rocks/wards
    const steps = 8;
    let bestX = p.x;
    let bestZ = p.z;
    const maxHalf = CONFIG.world.halfSize - 1.5;
    for (let i = 1; i <= steps; i++) {
      const dist = (spec.distance * i) / steps;
      const nx = clamp(oldX + dx * dist, -maxHalf, maxHalf);
      const nz = clamp(oldZ + dz * dist, -maxHalf, maxHalf);
      const ny = getTerrainHeight(nx, nz, this.seed, this.mode);
      const hit = traceSegmentWorld(
        { x: bestX, y: getTerrainHeight(bestX, bestZ, this.seed, this.mode) + 0.9, z: bestZ },
        { x: nx, y: ny + 0.9, z: nz },
        CONFIG.player.radius * 0.85,
        this.world,
        this.destroyedProps,
        this.wards
      );
      if (hit) {
        break;
      }
      bestX = nx;
      bestZ = nz;
    }

    p.x = bestX;
    p.z = bestZ;
    p.y = getTerrainHeight(bestX, bestZ, this.seed, this.mode);
    p.vx = dx * 9.0;
    p.vz = dz * 9.0;
    p.dashTimer = 0;
    p.speedBoostTimer = spec.speedBoostDuration;
    p.speedBoostMult = spec.speedBoostMult;

    this.broadcastEvent(GAME_EVENT.SPELL_CAST, {
      spell: 'voltBlink',
      ownerId: p.id,
      color: CONFIG.elements.electricity.color,
      x: oldX,
      y: oldY + 1.0,
      z: oldZ,
      tx: p.x,
      ty: p.y + 1.0,
      tz: p.z,
      dx,
      dy: 0,
      dz,
    });
  }

  // ELECTRICITY: Q - Static Field (pylon that slows enemies & zaps them on spell cast)
  castStaticField(p, aim, spec) {
    const pos = resolveGroundTarget(p, aim.pose, spec.maxRange, spec.defaultDistance, this.world, this.destroyedProps, this.wards);
    const zone = {
      id: `zone_${this.nextEntityId++}`,
      kind: 'staticField',
      ownerId: p.id,
      x: pos.x,
      y: pos.y,
      z: pos.z,
      radius: spec.radius,
      ttl: spec.duration,
      maxTtl: spec.duration,
      slowFactor: spec.slowFactor,
      zapDamage: spec.zapDamage,
      zapIcd: spec.zapIcd,
      lastZapAt: new Map(),
    };
    this.zones.push(zone);

    this.broadcastEvent(GAME_EVENT.ZONE_SPAWNED, {
      id: zone.id,
      kind: 'staticField',
      ownerId: p.id,
      x: zone.x,
      y: zone.y,
      z: zone.z,
      radius: spec.radius,
      ttl: spec.duration,
      maxTtl: spec.duration,
    });
    this.broadcastEvent(GAME_EVENT.SPELL_CAST, {
      spell: 'staticField',
      ownerId: p.id,
      color: CONFIG.elements.electricity.color,
      x: pos.x,
      y: pos.y,
      z: pos.z,
    });
  }

  // ELECTRICITY: R - Thunderstrike (brief warning -> 3 rapid high-precision lightning strikes)
  castThunderstrike(p, aim, spec) {
    const pos = resolveGroundTarget(p, aim.pose, spec.maxRange, 22, this.world, this.destroyedProps, this.wards);
    const id = `cat_${this.nextEntityId++}`;
    this.cataclysms.push({
      id,
      kind: 'thunderstrike',
      ownerId: p.id,
      x: pos.x,
      y: pos.y,
      z: pos.z,
      radius: spec.radius,
      timer: spec.warningDuration,
      strikesLeft: spec.strikeCount,
      spec,
    });

    this.broadcastEvent(GAME_EVENT.CATACLYSM_WARNING, {
      id,
      kind: 'thunderstrike',
      ownerId: p.id,
      color: CONFIG.elements.electricity.color,
      x: pos.x,
      y: pos.y,
      z: pos.z,
      radius: spec.radius,
      duration: spec.warningDuration,
    });
  }

  castCataclysm(p, aim, spec = CONFIG.spells.cataclysm) {
    const pos = resolveGroundTarget(p, aim.pose, spec.maxRange, 24, this.world, this.destroyedProps, this.wards);
    const id = `cat_${this.nextEntityId++}`;
    this.cataclysms.push({
      id,
      kind: 'cataclysm',
      ownerId: p.id,
      x: pos.x,
      y: pos.y,
      z: pos.z,
      radius: spec.radius,
      timer: spec.warningDuration,
      spec,
    });

    this.broadcastEvent(GAME_EVENT.CATACLYSM_WARNING, {
      id,
      kind: 'cataclysm',
      ownerId: p.id,
      color: CONFIG.elements.fire.color,
      x: pos.x,
      y: pos.y,
      z: pos.z,
      radius: spec.radius,
      duration: spec.warningDuration,
    });
  }

  tick(dt) {
    // World Freeze during Synchronized Tree-Cottage "Holding Hands" sequence
    if (this.treeCottageCinematic && this.treeCottageCinematic.active) {
      const tc = this.world.treeCottage;
      this.treeCottageCinematic.elapsed += dt;
      const leftPlayer = this.players.get(this.treeCottageCinematic.leftId);
      const rightPlayer = this.players.get(this.treeCottageCinematic.rightId);
      if (tc && leftPlayer && rightPlayer) {
        const lPose = getTreeCottageActorPose(tc, true, this.treeCottageCinematic.leftStart, this.treeCottageCinematic.elapsed, this.world);
        const rPose = getTreeCottageActorPose(tc, false, this.treeCottageCinematic.rightStart, this.treeCottageCinematic.elapsed, this.world);
        if (lPose) {
          leftPlayer.x = lPose.x;
          leftPlayer.y = lPose.y;
          leftPlayer.z = lPose.z;
          leftPlayer.yaw = lPose.yaw;
        }
        if (rPose) {
          rightPlayer.x = rPose.x;
          rightPlayer.y = rPose.y;
          rightPlayer.z = rPose.z;
          rightPlayer.yaw = rPose.yaw;
        }
      }
      if (this.treeCottageCinematic.elapsed >= this.treeCottageCinematic.duration) {
        this.treeCottageCinematic = null;
        this.broadcastEvent(GAME_EVENT.TREE_COTTAGE_END, {
          targetYaw: tc ? -tc.rotY : 0,
        });
        this.broadcastSnapshot();
      }
      return;
    }

    // World Freeze during Synchronized Proposal sequence
    if (this.proposalState && this.proposalState.active) {
      if (this.proposalState.phase === 'resolved') {
        this.proposalState.timer -= dt;
        if (this.proposalState.timer <= 0) {
          this.proposalState = null;
          for (const p of this.players.values()) p.frogUntil = 0;
          this.broadcastEvent(GAME_EVENT.PROPOSAL_END, {});
          this.broadcastSnapshot();
        }
      }
      return;
    }

    this.matchTime += dt;

    // Restore shattered trees/rocks after 90s
    for (const [propId, restoreAt] of this.destroyedProps.entries()) {
      if (this.matchTime >= restoreAt) {
        this.destroyedProps.delete(propId);
        this.broadcastEvent(GAME_EVENT.PROP_RESTORED, { propId });
      }
    }

    // Update roaming Stormfront (standard PvP only)
    this.tickStormfront(dt);

    // Update players
    for (const p of this.players.values()) {
      for (const k of Object.keys(p.cooldowns)) {
        if (p.cooldowns[k] > 0) p.cooldowns[k] = Math.max(0, p.cooldowns[k] - dt);
      }

      if (p.wardBraceTimer > 0) {
        p.wardBraceTimer = Math.max(0, p.wardBraceTimer - dt);
      }

      if (this.mode === 'horde' && p.downed) {
        continue;
      }

      if (!p.alive) {
        if (this.mode === 'pvp') {
          p.respawnTimer -= dt;
          if (p.respawnTimer <= 0) {
            this.respawnPlayer(p);
          }
        }
        continue;
      }

      if (p.shieldTimer > 0) {
        p.shieldTimer = Math.max(0, p.shieldTimer - dt);
      }
      if (p.stoneShieldTimer > 0) {
        p.stoneShieldTimer = Math.max(0, p.stoneShieldTimer - dt);
        if (p.stoneShieldTimer <= 0) p.stoneShieldHp = 0;
      }
      if (p.damageReductionTimer > 0) {
        p.damageReductionTimer = Math.max(0, p.damageReductionTimer - dt);
        if (p.damageReductionTimer <= 0) p.damageReductionFactor = 1.0;
      }
      if (p.speedBoostTimer > 0) {
        p.speedBoostTimer = Math.max(0, p.speedBoostTimer - dt);
        if (p.speedBoostTimer <= 0) p.speedBoostMult = 1.0;
      }
      if (p.slowTimer > 0) {
        p.slowTimer = Math.max(0, p.slowTimer - dt);
        if (p.slowTimer <= 0) p.slowFactor = 1.0;
      }
      if (p.burnTimer > 0) {
        p.burnTimer = Math.max(0, p.burnTimer - dt);
        this.applyDamage(p, (p.burnDps || 3.0) * dt, p.burnOwnerId, 'Burn', p.x, p.z, true);
        if (!p.alive) continue;
      }

      // Compute combined movement multiplier (slows + speed boost + zone slows)
      let speedMult = (p.slowTimer > 0 ? p.slowFactor : 1.0) * (p.speedBoostTimer > 0 ? p.speedBoostMult : 1.0);
      for (const z of this.zones) {
        if ((z.kind === 'staticField' || z.kind === 'maelstrom') && z.ownerId !== p.id) {
          if (Math.hypot(p.x - z.x, p.z - z.z) <= z.radius && Math.abs(p.y - z.y) < 3.5) {
            speedMult *= z.slowFactor || 0.65;
          }
        }
      }
      p.speedMult = clamp(speedMult, 0.3, 1.8);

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

      // Gloam drawing + mode-tuned ambient gloam recharge
      this.tickPlayerGloam(p, dt);
    }

    if (this.mode === 'horde') {
      this.tickHorde(dt);
    } else if (this.mode === 'knockback') {
      this.tickKnockback(dt);
    } else if (this.mode === 'prophunt') {
      this.tickPropHunt(dt);
    }

    // Update projectiles
    this.tickProjectiles(dt);

    // Update ignited grass zones
    this.tickFireZones(dt);

    // Update persistent elemental zones (Firewall, Healing Spring, Static Field, Maelstrom)
    this.tickZones(dt);

    // Update traveling Earth Seismic Slam shockwaves
    this.tickSeismicWaves(dt);

    // Update Stone Wards
    for (let i = this.wards.length - 1; i >= 0; i--) {
      const w = this.wards[i];
      w.ttl -= dt;
      if (w.ttl <= 0 || w.hp <= 0) {
        this.wards.splice(i, 1);
        this.broadcastEvent(GAME_EVENT.WARD_DESTROYED, { id: w.id, x: w.x, y: w.baseY + 1, z: w.z, style: w.style || 'ward' });
      }
    }

    // Update Delayed Ultimates (Cataclysm, Maelstrom, Tectonic Rupture, Thunderstrike)
    for (let i = this.cataclysms.length - 1; i >= 0; i--) {
      const c = this.cataclysms[i];
      c.timer -= dt;
      if (c.timer <= 0) {
        if (c.kind === 'thunderstrike') {
          this.triggerThunderstrikeBolt(c);
          c.strikesLeft -= 1;
          if (c.strikesLeft <= 0) {
            this.cataclysms.splice(i, 1);
          } else {
            c.timer = c.spec.strikeInterval;
          }
        } else {
          this.cataclysms.splice(i, 1);
          if (c.kind === 'maelstrom') {
            this.detonateMaelstrom(c);
          } else if (c.kind === 'tectonicRupture') {
            this.detonateTectonicRupture(c);
          } else {
            this.detonateCataclysm(c);
          }
        }
      }
    }

    // Update Gloam grid regrowth & recovery
    this.gloamGrid.tick(dt, this.stormfront);

    // Check exclusive "For Shruti" Tree-Cottage dual-entry romantic Easter egg
    this.checkTreeCottageTrigger();
  }

  checkTreeCottageTrigger() {
    if (this.state !== 'playing') return;
    const tc = this.world.treeCottage;
    if (!tc || this.treeCottageTriggered) return;
    if (this.proposalState && this.proposalState.active) return;
    if (!CONFIG.shrutiModes.includes(this.mode)) return;
    if (this.mode === 'prophunt' && this.prophunt && (this.prophunt.blindfoldTimer > 0 || this.prophunt.phase !== 'playing')) return;
    if (this.mode === 'knockback' && this.knockback && this.knockback.phase !== 'playing') return;

    const humans = [...this.players.values()].filter((p) => !p.isDummy && p.alive && !p.downed);
    if (humans.length < 2) return;

    const inZone = [];
    const nearRecent = [];
    for (const p of humans) {
      const dx = p.x - tc.x;
      const dz = p.z - tc.z;
      const lx = dx * tc.cos + dz * tc.sin;
      const lz = -dx * tc.sin + dz * tc.cos;
      const inInterior = Math.hypot(lx, lz) <= 3.75;
      const atThreshold = Math.abs(lx) <= 2.35 && lz >= 1.7 && lz <= 5.4;
      if (inInterior || atThreshold) {
        this.treeCottageEntryTimes.set(p.id, this.matchTime);
        inZone.push({ player: p, lx });
      } else if (Math.hypot(lx, lz) <= 6.8) {
        const lastEntered = this.treeCottageEntryTimes.get(p.id);
        if (lastEntered !== undefined && this.matchTime - lastEntered <= CONFIG.treeCottage.triggerDelayWindow) {
          nearRecent.push({ player: p, lx });
        }
      }
    }

    let pair = null;
    if (inZone.length >= 2) {
      pair = [inZone[0], inZone[1]];
    } else if (inZone.length === 1 && nearRecent.length >= 1) {
      pair = [inZone[0], nearRecent[0]];
    }
    if (!pair) return;

    // Order left/right naturally by local X so they don't cross paths
    pair.sort((a, b) => a.lx - b.lx);
    const leftPlayer = pair[0].player;
    const rightPlayer = pair[1].player;

    for (const p of this.players.values()) {
      p.vx = 0;
      p.vy = 0;
      p.vz = 0;
      p.dashTimer = 0;
      p.attuning = false;
      p.inputQueue = [];
    }

    this.treeCottageTriggered = true;
    this.treeCottageCinematic = {
      active: true,
      elapsed: 0,
      duration: CONFIG.treeCottage.cinematicDuration,
      leftId: leftPlayer.id,
      rightId: rightPlayer.id,
      leftName: leftPlayer.name,
      rightName: rightPlayer.name,
      leftStart: { x: leftPlayer.x, y: leftPlayer.y, z: leftPlayer.z },
      rightStart: { x: rightPlayer.x, y: rightPlayer.y, z: rightPlayer.z },
      targetYaw: -tc.rotY,
    };

    this.broadcastEvent(GAME_EVENT.TREE_COTTAGE_START, {
      leftId: leftPlayer.id,
      rightId: rightPlayer.id,
      leftName: leftPlayer.name,
      rightName: rightPlayer.name,
      duration: CONFIG.treeCottage.cinematicDuration,
    });
    this.broadcastSnapshot();
  }

  tickHorde(dt) {
    const cfg = CONFIG.horde;
    const diff = cfg.difficulties[this.hordeDifficulty] || cfg.difficulties.medium;
    const humans = [...this.players.values()].filter((p) => !p.isDummy);

    // Handle downed bleedout & hold-F teammate revive
    for (const p of humans) {
      if (!p.downed) continue;
      p.downedTimer = Math.max(0, p.downedTimer - dt);

      let someoneReviving = false;
      for (const ally of humans) {
        if (ally.id === p.id || !ally.alive || ally.downed) continue;
        const dist = Math.hypot(ally.x - p.x, ally.y - p.y, ally.z - p.z);
        if (dist <= cfg.reviveRadius && (ally.attuning || ally.latestInput.attune)) {
          someoneReviving = true;
          p.reviveProgress = Math.min(cfg.reviveDuration, p.reviveProgress + dt);
          if (p.reviveProgress >= cfg.reviveDuration) {
            p.downed = false;
            p.downedTimer = 0;
            p.reviveProgress = 0;
            p.alive = true;
            p.hp = Math.round(CONFIG.player.maxHp * cfg.reviveHpFraction);
            p.shieldTimer = 2.0;
            this.broadcastEvent(GAME_EVENT.PLAYER_REVIVED, {
              playerId: p.id,
              playerName: p.name,
              reviverId: ally.id,
              reviverName: ally.name,
              x: p.x,
              y: p.y,
              z: p.z,
            });
          }
          break;
        }
      }

      if (!someoneReviving && p.reviveProgress > 0) {
        p.reviveProgress = Math.max(0, p.reviveProgress - dt * 0.75);
      }

      if (p.downed && p.downedTimer <= 0) {
        p.downed = false;
        p.alive = false;
        p.reviveProgress = 0;
      }
    }

    // End Horde match if zero players are standing (all down/dead)
    const standing = humans.filter((p) => p.alive && !p.downed);
    if (humans.length > 0 && standing.length === 0) {
      this.bestWave = Math.max(this.bestWave, this.horde.wave);
      this.horde.bestWave = this.bestWave;
      this.endHordeMatch();
      return;
    }

    if (this.horde.phase === 'intro' || this.horde.phase === 'breather') {
      this.horde.timer -= dt;
      if (this.horde.timer <= 0) {
        this.spawnNextHordeWave();
      }
      return;
    }

    // Tick AI enemies
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.hp <= 0) {
        this.enemies.splice(i, 1);
        continue;
      }
      if (e.atkCd > 0) e.atkCd = Math.max(0, e.atkCd - dt);

      // Find nearest standing player
      let target = null;
      let bestDist = Infinity;
      for (const p of standing) {
        const d = Math.hypot(p.x - e.x, p.z - e.z);
        if (d < bestDist) {
          bestDist = d;
          target = p;
        }
      }
      if (!target) continue;

      const dx = target.x - e.x;
      const dz = target.z - e.z;
      const dist = Math.hypot(dx, dz) || 1;
      const nx = dx / dist;
      const nz = dz / dist;
      e.yaw = Math.atan2(-nx, -nz);

      let moveSpeed = e.speed;
      if (e.kind === 'acolyte') {
        const spec = cfg.enemies.acolyte;
        if (dist < spec.preferredMinDist) moveSpeed = -e.speed * 0.65;
        else if (dist <= spec.preferredMaxDist) moveSpeed = 0;

        if (e.atkCd <= 0 && dist <= 52) {
          e.atkCd = spec.attackCooldown;
          const aimY = target.y + 1.05;
          const startY = e.y + 1.35;
          const bdx = target.x - e.x;
          const bdy = aimY - startY;
          const bdz = target.z - e.z;
          const blen = Math.hypot(bdx, bdy, bdz) || 1;
          this.projectiles.push({
            id: this.nextEntityId++,
            kind: 'sparkBolt',
            isEnemy: true,
            ownerId: e.id,
            color: spec.color,
            damage: Math.max(4, Math.round(spec.boltDamage * diff.damageMult)),
            x: e.x + (bdx / blen) * 0.7,
            y: startY,
            z: e.z + (bdz / blen) * 0.7,
            vx: (bdx / blen) * spec.boltSpeed,
            vy: (bdy / blen) * spec.boltSpeed,
            vz: (bdz / blen) * spec.boltSpeed,
            radius: 0.28,
            gravity: 0,
            life: 2.2,
          });
          this.broadcastEvent(GAME_EVENT.SPELL_CAST, {
            spell: 'sparkBolt',
            ownerId: e.id,
            color: spec.color,
            x: e.x,
            y: startY,
            z: e.z,
            dx: bdx / blen,
            dy: bdy / blen,
            dz: bdz / blen,
          });
        }
      } else if (e.kind === 'wisp') {
        const spec = cfg.enemies.wisp;
        // Subtle eerie weave while rushing
        const perpX = -nz * Math.sin(this.matchTime * 5 + e.phase) * 0.35;
        const perpZ = nx * Math.sin(this.matchTime * 5 + e.phase) * 0.35;
        e.vx = (nx + perpX) * moveSpeed;
        e.vz = (nz + perpZ) * moveSpeed;
        if (dist <= spec.attackRange && e.atkCd <= 0) {
          e.atkCd = spec.attackCooldown;
          this.applyDamage(target, Math.max(4, Math.round(spec.damage * diff.damageMult)), e.id, 'Shadow Wisp', e.x, e.z);
        }
      } else if (e.kind === 'golem') {
        const spec = cfg.enemies.golem;
        if (dist <= spec.slamRadius - 0.6) moveSpeed = 0;
        if (dist <= spec.slamRadius && e.atkCd <= 0) {
          e.atkCd = spec.attackCooldown;
          this.broadcastEvent(GAME_EVENT.EXPLOSION, {
            kind: 'golemSlam',
            ownerId: e.id,
            x: e.x,
            y: e.y + 0.3,
            z: e.z,
            radius: spec.slamRadius,
          });
          for (const pl of standing) {
            const pd = Math.hypot(pl.x - e.x, pl.z - e.z);
            if (pd <= spec.slamRadius) {
              const px = (pl.x - e.x) / Math.max(0.4, pd);
              const pz = (pl.z - e.z) / Math.max(0.4, pd);
              pl.vx += px * spec.knockbackSpeed;
              pl.vz += pz * spec.knockbackSpeed;
              pl.vy = Math.max(pl.vy, 7.2);
              pl.y += 0.12;
              pl.grounded = false;
              this.applyDamage(pl, Math.max(8, Math.round(spec.damage * diff.damageMult)), e.id, 'Golem Slam', e.x, e.z);
            }
          }
        }
      }

      if (e.kind !== 'wisp') {
        e.vx = nx * moveSpeed;
        e.vz = nz * moveSpeed;
      }

      const nextPos = { x: e.x + e.vx * dt, y: e.y, z: e.z + e.vz * dt };
      nextPos.x = clamp(nextPos.x, -CONFIG.world.halfSize + 3, CONFIG.world.halfSize - 3);
      nextPos.z = clamp(nextPos.z, -CONFIG.world.halfSize + 3, CONFIG.world.halfSize - 3);
      nextPos.y = getTerrainHeight(nextPos.x, nextPos.z, this.seed, this.mode);
      e.x = nextPos.x;
      e.y = nextPos.y;
      e.z = nextPos.z;
    }

    this.horde.remaining = this.enemies.length;
    if (this.horde.phase === 'active' && this.enemies.length === 0) {
      this.bestWave = Math.max(this.bestWave, this.horde.wave);
      this.horde.bestWave = this.bestWave;
      this.horde.phase = 'breather';
      this.horde.timer = cfg.breatherDuration;
      // Restore incapacitated teammates at 50% HP and give standing defenders a wave-clear breather heal
      for (const p of humans) {
        if (!p.alive || p.downed) {
          p.alive = true;
          p.downed = false;
          p.downedTimer = 0;
          p.reviveProgress = 0;
          p.hp = Math.round(CONFIG.player.maxHp * cfg.reviveHpFraction);
        } else if (diff.waveClearHeal > 0) {
          p.hp = Math.min(CONFIG.player.maxHp, p.hp + diff.waveClearHeal);
        }
      }
      this.broadcastEvent(GAME_EVENT.WAVE_CLEAR, {
        wave: this.horde.wave,
        bestWave: this.bestWave,
        breatherDuration: cfg.breatherDuration,
      });
    }
  }

  spawnNextHordeWave() {
    const cfg = CONFIG.horde;
    const diff = cfg.difficulties[this.hordeDifficulty] || cfg.difficulties.medium;
    this.horde.wave += 1;
    const wave = this.horde.wave;
    this.horde.phase = 'active';
    this.horde.timer = 0;

    const humans = [...this.players.values()].filter((p) => !p.isDummy && p.alive && !p.downed);
    const center = humans.length > 0
      ? {
          x: humans.reduce((s, p) => s + p.x, 0) / humans.length,
          z: humans.reduce((s, p) => s + p.z, 0) / humans.length,
        }
      : { x: 0, z: 0 };

    const wispCount = Math.max(2, Math.round(Math.min(10, 2 + wave) * diff.countMult));
    const acolyteCount = wave >= 2 ? Math.max(1, Math.round(Math.min(5, Math.floor((wave + 1) / 2)) * diff.countMult)) : 0;
    const golemCount = wave >= 3 ? Math.max(1, Math.round(Math.min(3, Math.floor(wave / 3)) * diff.countMult)) : 0;

    const queue = [
      ...Array(wispCount).fill('wisp'),
      ...Array(acolyteCount).fill('acolyte'),
      ...Array(golemCount).fill('golem'),
    ];

    for (let i = 0; i < queue.length; i++) {
      const kind = queue[i];
      const spec = cfg.enemies[kind];
      const a = (i / queue.length) * Math.PI * 2 + this.rng.range(-0.25, 0.25);
      const r = this.rng.range(cfg.spawnMinRadius, cfg.spawnMaxRadius);
      const ex = clamp(center.x + Math.cos(a) * r, -CONFIG.world.halfSize + 6, CONFIG.world.halfSize - 6);
      const ez = clamp(center.z + Math.sin(a) * r, -CONFIG.world.halfSize + 6, CONFIG.world.halfSize - 6);
      const ey = getTerrainHeight(ex, ez, this.seed, this.mode);
      const maxHp = Math.max(10, Math.round((spec.hp + (wave - 1) * spec.hpScale) * diff.hpMult));

      this.enemies.push({
        id: `enemy_${this.nextEntityId++}`,
        kind,
        name: spec.name,
        x: ex,
        y: ey,
        z: ez,
        vx: 0,
        vz: 0,
        yaw: 0,
        hp: maxHp,
        maxHp,
        speed: spec.speed * diff.speedMult,
        radius: spec.radius,
        height: spec.height,
        color: spec.color,
        atkCd: this.rng.range(0.6, 1.8),
        phase: this.rng.range(0, Math.PI * 2),
      });
    }

    this.horde.remaining = this.enemies.length;
    this.broadcastEvent(GAME_EVENT.WAVE_START, {
      wave,
      bestWave: Math.max(this.bestWave, wave),
      enemyCount: this.enemies.length,
    });
  }

  endHordeMatch() {
    this.state = 'ended';
    this.stopLoops();
    const humans = [...this.players.values()].filter((p) => !p.isDummy);
    const scoreboard = humans
      .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)
      .map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        kills: p.kills,
        deaths: p.deaths,
      }));
    this.broadcastEvent(GAME_EVENT.MATCH_OVER, {
      mode: 'horde',
      waveReached: this.horde ? this.horde.wave : 0,
      bestWave: this.bestWave,
      winnerId: null,
      winnerName: `Wave ${this.horde ? this.horde.wave : 1} Fallen`,
      winnerColor: '#f28bb2',
      scoreboard,
    });
    this.broadcastRoomState();
  }

  tickKnockback(dt) {
    const cfg = CONFIG.knockback;
    const humans = [...this.players.values()].filter((p) => !p.isDummy);
    if (this.knockback.phase === 'round_end') {
      this.knockback.phaseTimer -= dt;
      if (this.knockback.phaseTimer <= 0) {
        this.knockback.round += 1;
        this.knockback.phase = 'playing';
        this.knockback.ringRadius = cfg.ringStartRadius;
        this.knockback.roundWinnerId = null;
        this.projectiles = [];
        this.wards = [];
        this.fireZones = [];
        this.cataclysms = [];
        let idx = 0;
        for (const p of humans) {
          const total = Math.max(1, humans.length);
          const a = (idx++ / total) * Math.PI * 2;
          p.x = Math.cos(a) * 16.0;
          p.z = Math.sin(a) * 16.0;
          p.y = getTerrainHeight(p.x, p.z, this.seed, 'knockback');
          p.vx = 0;
          p.vy = 0;
          p.vz = 0;
          p.yaw = Math.atan2(p.x, p.z);
          p.alive = true;
          p.hp = CONFIG.player.maxHp;
          p.gloam = 60;
          p.knockbackPct = 0;
          p.knockbackTimer = 0;
          p.wardBraceTimer = 0;
          p.lastHitById = null;
          p.dashTimer = 0;
          for (const k of Object.keys(p.cooldowns)) p.cooldowns[k] = 0;
        }
      }
      return;
    }

    this.knockback.ringRadius = Math.max(cfg.ringMinRadius, this.knockback.ringRadius - cfg.ringShrinkPerSec * dt);

    for (const p of humans) {
      if (!p.alive) continue;
      const dist = Math.hypot(p.x, p.z);
      if (p.y < cfg.ringOutY || dist > this.knockback.ringRadius) {
        p.alive = false;
        p.deaths += 1;
        this.broadcastEvent(GAME_EVENT.RING_OUT, {
          victimId: p.id,
          victimName: p.name,
          victimColor: p.color,
          x: p.x,
          y: p.y,
          z: p.z,
          pct: Math.round(p.knockbackPct),
        });

        const aliveHumans = humans.filter((pl) => pl.alive);
        let roundWinner = aliveHumans.length === 1 ? aliveHumans[0] : humans.find((pl) => pl.id === p.lastHitById && pl.id !== p.id) || aliveHumans[0] || null;
        if (roundWinner && (humans.length <= 2 || aliveHumans.length <= 1)) {
          roundWinner.roundWins += 1;
          roundWinner.kills = roundWinner.roundWins;
          this.knockback.roundWinnerId = roundWinner.id;
          this.broadcastEvent(GAME_EVENT.ROUND_END, {
            mode: 'knockback',
            round: this.knockback.round,
            winnerId: roundWinner.id,
            winnerName: roundWinner.name,
            winnerColor: roundWinner.color,
          });
          if (roundWinner.roundWins >= this.knockback.targetWins) {
            this.endMatch(roundWinner);
            return;
          }
          this.knockback.phase = 'round_end';
          this.knockback.phaseTimer = cfg.roundResetDelay;
          return;
        }
      }
    }
  }

  tickPropHunt(dt) {
    const cfg = CONFIG.prophunt;
    const humans = [...this.players.values()].filter((p) => !p.isDummy);
    if (this.prophunt.phase === 'round_end') {
      this.prophunt.phaseTimer -= dt;
      if (this.prophunt.phaseTimer <= 0) {
        // Swap Seeker <-> Hider roles automatically
        const idx = humans.findIndex((p) => p.id === this.prophunt.seekerId);
        const nextSeeker = humans.length > 1 ? humans[(idx + 1) % humans.length] : humans[0] || null;
        this.prophunt.seekerId = nextSeeker ? nextSeeker.id : null;
        this.prophunt.round += 1;
        this.prophunt.timer = cfg.roundDuration;
        this.prophunt.blindfoldTimer = cfg.blindfoldDuration;
        this.prophunt.phase = 'playing';
        this.prophunt.roundWinnerRole = null;
        this.projectiles = [];
        this.wards = [];
        this.fireZones = [];
        this.cataclysms = [];
        for (const p of humans) {
          const keepsKills = p.kills;
          const keepsDeaths = p.deaths;
          const keepsSkin = p.skin;
          const keepsColor = p.color;
          this.resetPlayerForModeSpawn(p);
          p.kills = keepsKills;
          p.deaths = keepsDeaths;
          p.skin = keepsSkin;
          p.color = keepsColor;
        }
      }
      return;
    }

    if (this.prophunt.blindfoldTimer > 0) {
      this.prophunt.blindfoldTimer = Math.max(0, this.prophunt.blindfoldTimer - dt);
    } else {
      this.prophunt.timer = Math.max(0, this.prophunt.timer - dt);
    }

    const seeker = humans.find((p) => p.id === this.prophunt.seekerId);
    const aliveHiders = humans.filter((p) => p.id !== this.prophunt.seekerId && p.alive);

    if (seeker && aliveHiders.length > 0) {
      let minDist = Infinity;
      for (const h of aliveHiders) {
        const d = Math.hypot(h.x - seeker.x, h.z - seeker.z);
        if (d < minDist) minDist = d;
      }
      this.prophunt.radarDist = Math.round(minDist * 10) / 10;
      this.prophunt.radarBand =
        minDist <= cfg.radarHotDist ? 'hot' : minDist <= cfg.radarWarmDist ? 'warm' : 'cold';
    } else {
      this.prophunt.radarDist = 999;
      this.prophunt.radarBand = 'cold';
    }

    // Hider caught -> Seeker wins round; Timer expires -> Hider wins round
    if (humans.length >= 2 && aliveHiders.length === 0) {
      if (seeker) seeker.kills += 1;
      this.prophunt.phase = 'round_end';
      this.prophunt.phaseTimer = cfg.roundEndDelay;
      this.prophunt.roundWinnerRole = 'seeker';
      this.broadcastEvent(GAME_EVENT.ROUND_END, {
        mode: 'prophunt',
        round: this.prophunt.round,
        winnerRole: 'seeker',
        winnerId: seeker ? seeker.id : null,
        winnerName: seeker ? seeker.name : 'Seeker',
        winnerColor: seeker ? seeker.color : '#f7c75c',
      });
    } else if (this.prophunt.blindfoldTimer <= 0 && this.prophunt.timer <= 0) {
      for (const h of aliveHiders) h.kills += 1;
      const firstHider = aliveHiders[0] || null;
      this.prophunt.phase = 'round_end';
      this.prophunt.phaseTimer = cfg.roundEndDelay;
      this.prophunt.roundWinnerRole = 'hider';
      this.broadcastEvent(GAME_EVENT.ROUND_END, {
        mode: 'prophunt',
        round: this.prophunt.round,
        winnerRole: 'hider',
        winnerId: firstHider ? firstHider.id : null,
        winnerName: firstHider ? firstHider.name : 'Hider',
        winnerColor: firstHider ? firstHider.color : '#f28bb2',
      });
    }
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
    if (this.mode === 'knockback') {
      p.gloam = Math.min(CONFIG.gloam.maxGloam, p.gloam + CONFIG.knockback.gloamRegenPerSec * dt);
    } else if (this.mode === 'horde') {
      const diff = CONFIG.horde.difficulties[this.hordeDifficulty] || CONFIG.horde.difficulties.medium;
      p.gloam = Math.min(CONFIG.gloam.maxGloam, p.gloam + diff.gloamRegenPerSec * dt);
    } else if (this.mode === 'prophunt') {
      const rate = p.role === 'seeker' ? CONFIG.prophunt.seekerGloamRegen : CONFIG.prophunt.hiderGloamRegen;
      p.gloam = Math.min(CONFIG.gloam.maxGloam, p.gloam + rate * dt);
    }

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

      if (pr.terrainHugging) {
        p1.y = getTerrainHeight(p1.x, p1.z, this.seed, this.mode) + 0.65;
        // Extinguish any burning grass along Tidal Surge's path
        for (let fIdx = this.fireZones.length - 1; fIdx >= 0; fIdx--) {
          const f = this.fireZones[fIdx];
          if (Math.hypot(f.x - p1.x, f.z - p1.z) <= pr.radius + f.radius) {
            this.fireZones.splice(fIdx, 1);
          }
        }
      }

      // Check Firewall projectile ignition (any projectile passing through a Firewall gets ignited!)
      for (const z of this.zones) {
        if (z.kind !== 'firewall' || z.ignitedProjIds.has(pr.id)) continue;
        if (segmentVsOBB(p0, p1, pr.radius, z) !== null) {
          z.ignitedProjIds.add(pr.id);
          pr.ignited = true;
          pr.damage = (pr.damage || 12) + z.projBonusDmg;
          pr.burnDuration = Math.max(pr.burnDuration || 0, 1.5);
          pr.burnDps = Math.max(pr.burnDps || 0, 3.5);
          pr.color = '#ff7a29';
        }
      }

      // Check world & ward collision
      const worldHit = traceSegmentWorld(
        p0,
        p1,
        pr.terrainHugging ? 0.35 : pr.radius,
        this.world,
        this.destroyedProps,
        this.wards
      );
      // Terrain-hugging wave ignores gentle terrain slope hits
      const solidWorldHit =
        pr.terrainHugging && worldHit && worldHit.kind === 'terrain' ? null : worldHit;
      let bestT = solidWorldHit ? solidWorldHit.t : 2;
      let hitPlayer = null;
      let hitWardId = solidWorldHit && solidWorldHit.kind === 'ward' ? solidWorldHit.id : null;
      let hitWellPillar = solidWorldHit && solidWorldHit.kind === 'well_pillar' ? solidWorldHit : null;

      // Tidal Surge hits multiple enemies as it rolls forward without disappearing on first player hit
      if (pr.terrainHugging) {
        for (const p of this.players.values()) {
          if (!p.alive || p.downed || p.id === pr.ownerId || pr.hitIds.has(p.id)) continue;
          const h = p.crouching ? CONFIG.player.crouchHeight : CONFIG.player.standHeight;
          const t = sweptSphereVsCapsule(p0, p1, pr.radius, p, h, CONFIG.player.radius);
          if (t !== null && t < bestT) {
            pr.hitIds.add(p.id);
            this.applyDamage(p, pr.damage, pr.ownerId, pr.spellName || 'Tidal Surge', pr.x, pr.z);
            // Push back + brief slow + cleanse burn
            p.vx += pr.dirX * pr.knockbackHoriz;
            p.vz += pr.dirZ * pr.knockbackHoriz;
            p.vy = Math.max(p.vy, pr.knockbackUp);
            p.y += 0.12;
            p.grounded = false;
            p.slowTimer = Math.max(p.slowTimer || 0, pr.slowDuration);
            p.slowFactor = Math.min(p.slowFactor || 1.0, pr.slowFactor);
            p.burnTimer = 0;
            this.broadcastEvent(GAME_EVENT.PROJECTILE_HIT, {
              kind: 'tidalSurge',
              ownerId: pr.ownerId,
              hitPlayerId: p.id,
              color: pr.color,
              x: p.x,
              y: p.y + 1.0,
              z: p.z,
            });
          }
        }
        if (solidWorldHit && bestT <= 1) {
          if (hitWardId) this.damageWard(hitWardId, pr.damage);
          this.projectiles.splice(i, 1);
          this.broadcastEvent(GAME_EVENT.PROJECTILE_HIT, {
            kind: 'tidalSurge',
            ownerId: pr.ownerId,
            color: pr.color,
            x: solidWorldHit.x,
            y: solidWorldHit.y,
            z: solidWorldHit.z,
          });
        } else {
          pr.x = p1.x;
          pr.y = p1.y;
          pr.z = p1.z;
        }
        continue;
      }

      // Swept sphere vs alive targets (players or Horde enemies)
      let hitEnemy = null;
      if (this.mode !== 'horde' || pr.isEnemy) {
        for (const p of this.players.values()) {
          if (!p.alive || p.downed || p.id === pr.ownerId) continue;
          const h = p.crouching ? CONFIG.player.crouchHeight : CONFIG.player.standHeight;
          const t = sweptSphereVsCapsule(p0, p1, pr.radius, p, h, CONFIG.player.radius);
          if (t !== null && t < bestT) {
            bestT = t;
            hitPlayer = p;
            hitWardId = null;
            hitWellPillar = null;
          }
        }
      }
      if (this.mode === 'horde' && !pr.isEnemy) {
        for (const e of this.enemies) {
          if (e.hp <= 0) continue;
          const t = sweptSphereVsCapsule(p0, p1, pr.radius, e, e.height, e.radius);
          if (t !== null && t < bestT) {
            bestT = t;
            hitEnemy = e;
            hitPlayer = null;
            hitWardId = null;
            hitWellPillar = null;
          }
        }
      }

      if (bestT <= 1) {
        const hx = p0.x + (p1.x - p0.x) * bestT;
        const hy = p0.y + (p1.y - p0.y) * bestT;
        const hz = p0.z + (p1.z - p0.z) * bestT;
        this.projectiles.splice(i, 1);

        if (pr.kind === 'emberLob') {
          this.detonateEmberLob(pr, hx, hy, hz);
        } else if (pr.kind === 'chainLightning') {
          this.handleChainLightningHit(pr, hx, hy, hz, hitPlayer, hitEnemy, hitWardId, hitWellPillar);
        } else {
          const dmg = pr.damage || CONFIG.spells.sparkBolt.damage;
          const spellLabel = pr.spellName || 'Spark Bolt';
          const shieldMult = pr.shieldMult || 1.0;

          if (hitEnemy) {
            this.damageEnemy(hitEnemy, dmg, pr.ownerId, spellLabel);
          } else if (hitPlayer) {
            this.applyDamage(hitPlayer, dmg, pr.ownerId, spellLabel, p0.x, p0.z, false, shieldMult);
            if (hitPlayer.alive) {
              if (pr.burnDuration > 0 && hitPlayer.shieldTimer <= 0) {
                hitPlayer.burnTimer = Math.max(hitPlayer.burnTimer, pr.burnDuration);
                hitPlayer.burnDps = Math.max(hitPlayer.burnDps, pr.burnDps || 3.0);
                hitPlayer.burnOwnerId = pr.ownerId;
              }
              if (pr.knockbackHoriz > 0 && hitPlayer.shieldTimer <= 0) {
                const kLen = Math.hypot(pr.vx, pr.vz) || 1;
                hitPlayer.vx += (pr.vx / kLen) * pr.knockbackHoriz;
                hitPlayer.vz += (pr.vz / kLen) * pr.knockbackHoriz;
                hitPlayer.vy = Math.max(hitPlayer.vy, pr.knockbackUp || 1.5);
                hitPlayer.y += 0.08;
                hitPlayer.grounded = false;
              }
            }
          } else if (hitWardId) {
            this.damageWard(hitWardId, dmg * shieldMult);
            if (pr.ownerId) {
              this.sendTo(pr.ownerId, {
                type: MSG.EVENT,
                event: GAME_EVENT.DAMAGE,
                data: { victimId: hitWardId, attackerId: pr.ownerId, amount: dmg * shieldMult, spell: spellLabel, hitConfirm: true, hitType: 'shield' },
              });
            }
          }
          this.broadcastEvent(GAME_EVENT.PROJECTILE_HIT, {
            kind: pr.kind,
            ownerId: pr.ownerId,
            hitPlayerId: hitPlayer ? hitPlayer.id : hitEnemy ? hitEnemy.id : null,
            color: pr.color,
            x: hx,
            y: hy,
            z: hz,
          });
        }
      } else {
        pr.x = p1.x;
        pr.y = p1.y;
        pr.z = p1.z;
      }
    }
  }

  handleChainLightningHit(pr, hx, hy, hz, hitPlayer, hitEnemy, hitWardId, hitWellPillar) {
    const chainR = pr.chainRadius || 8.0;
    const hitSet = new Set();
    const segments = [];
    let currentOrigin = { x: hx, y: hy, z: hz };
    let bouncesLeft = pr.maxChains || 2;
    const chainDamages = [pr.chainDamage1 || 22, pr.chainDamage2 || 16];
    let bounceIdx = 0;

    if (hitPlayer) {
      hitSet.add(hitPlayer.id);
      this.applyDamage(hitPlayer, pr.damage, pr.ownerId, pr.spellName || 'Chain Lightning', hx, hz);
      currentOrigin = { x: hitPlayer.x, y: hitPlayer.y + 1.15, z: hitPlayer.z };
    } else if (hitEnemy) {
      hitSet.add(hitEnemy.id);
      this.damageEnemy(hitEnemy, pr.damage, pr.ownerId, pr.spellName || 'Chain Lightning');
      currentOrigin = { x: hitEnemy.x, y: hitEnemy.y + hitEnemy.height * 0.5, z: hitEnemy.z };
    } else if (hitWardId) {
      this.damageWard(hitWardId, pr.damage);
      if (pr.ownerId) {
        this.sendTo(pr.ownerId, {
          type: MSG.EVENT,
          event: GAME_EVENT.DAMAGE,
          data: { victimId: hitWardId, attackerId: pr.ownerId, amount: pr.damage, spell: 'Chain Lightning', hitConfirm: true, hitType: 'shield' },
        });
      }
    } else if (hitWellPillar) {
      // Hitting a Standing Stone Well pillar turns the Well into a conductor!
      currentOrigin = { x: hx, y: hy, z: hz };
    }

    // Arc to nearby enemies OR bounce off Standing Stone Wells within 8m
    if (hitPlayer || hitEnemy || hitWellPillar) {
      const candidates =
        this.mode === 'horde'
          ? this.enemies.filter((e) => e.hp > 0)
          : [...this.players.values()].filter((p) => p.alive && !p.downed && p.id !== pr.ownerId);

      // Helper to find nearest unhit candidate within chainR of a 3D point
      const findNearestTarget = (pt) => {
        let best = null;
        let bestD = chainR;
        for (const c of candidates) {
          if (hitSet.has(c.id)) continue;
          const d = Math.hypot(c.x - pt.x, c.z - pt.z);
          if (d <= bestD) {
            bestD = d;
            best = c;
          }
        }
        return best;
      };

      // First try direct bounce; if none in 8m and we didn't already bounce off a well, check nearby Well pillars/centers as relay!
      let usedWellRelay = !!hitWellPillar;
      while (bouncesLeft > 0) {
        let next = findNearestTarget(currentOrigin);
        if (!next && !usedWellRelay) {
          // Check if a Standing Stone Well (or pillar) is within chainR of currentOrigin and has an enemy within chainR of the well
          for (const w of this.world.wells) {
            const wellPts = [{ x: w.x, y: w.y + 1.8, z: w.z }, ...(w.pillars || []).map((pil) => ({ x: pil.x, y: pil.y + pil.height * 0.65, z: pil.z }))];
            let relayPt = null;
            for (const wp of wellPts) {
              if (Math.hypot(wp.x - currentOrigin.x, wp.z - currentOrigin.z) <= chainR) {
                relayPt = wp;
                break;
              }
            }
            if (relayPt) {
              const fromWell = findNearestTarget(relayPt);
              if (fromWell) {
                usedWellRelay = true;
                segments.push({ from: currentOrigin, to: relayPt });
                currentOrigin = relayPt;
                next = fromWell;
                break;
              }
            }
          }
        }

        if (!next) break;
        hitSet.add(next.id);
        const dmg = chainDamages[Math.min(bounceIdx, chainDamages.length - 1)];
        const nextPt = { x: next.x, y: next.y + (next.height ? next.height * 0.5 : 1.15), z: next.z };
        segments.push({ from: currentOrigin, to: nextPt });

        if (this.mode === 'horde') {
          this.damageEnemy(next, dmg, pr.ownerId, 'Chain Lightning');
        } else {
          this.applyDamage(next, dmg, pr.ownerId, 'Chain Lightning', currentOrigin.x, currentOrigin.z);
        }

        currentOrigin = nextPt;
        bouncesLeft -= 1;
        bounceIdx += 1;
      }
    }

    this.broadcastEvent(GAME_EVENT.PROJECTILE_HIT, {
      kind: 'chainLightning',
      ownerId: pr.ownerId,
      hitPlayerId: hitPlayer ? hitPlayer.id : hitEnemy ? hitEnemy.id : null,
      color: pr.color,
      x: hx,
      y: hy,
      z: hz,
    });

    if (segments.length > 0) {
      this.broadcastEvent(GAME_EVENT.CHAIN_LIGHTNING, {
        ownerId: pr.ownerId,
        color: pr.color,
        segments,
      });
    }
  }

  damageEnemy(enemy, amount, attackerId, spellName) {
    if (!enemy || enemy.hp <= 0) return;
    enemy.hp = Math.max(0, enemy.hp - amount);
    if (attackerId) {
      this.sendTo(attackerId, {
        type: MSG.EVENT,
        event: GAME_EVENT.DAMAGE,
        data: { victimId: enemy.id, attackerId, amount, spell: spellName, hitConfirm: true, hitType: enemy.hp <= 0 ? 'kill' : 'normal' },
      });
    }
    this.broadcastEvent(GAME_EVENT.ENEMY_HIT, {
      id: enemy.id,
      kind: enemy.kind,
      killed: enemy.hp <= 0,
      x: enemy.x,
      y: enemy.y + enemy.height * 0.5,
      z: enemy.z,
      color: enemy.color,
    });
    if (enemy.hp <= 0) {
      const killer = attackerId ? this.players.get(attackerId) : null;
      if (killer) {
        killer.kills += 1;
        killer.gloam = Math.min(CONFIG.gloam.maxGloam, killer.gloam + 8);
      }
    }
  }

  detonateEmberLob(pr, x, y, z) {
    const ownerId = pr.ownerId;
    const spec = CONFIG.spells.emberLob;
    const blastRadius = pr.blastRadius || spec.blastRadius;
    const maxDamage = pr.maxDamage || spec.maxDamage;
    const minDamage = pr.minDamage || spec.minDamage;
    const fireDuration = pr.fireDuration || spec.fireDuration;
    const fireRadius = pr.fireRadius || spec.fireRadius;
    const fireDps = pr.fireDps || spec.fireDps;
    const gy = getTerrainHeight(x, z, this.seed, this.mode);
    const exY = Math.max(y, gy + 0.15);

    this.gloamGrid.scorchRadius(x, z, blastRadius);

    // Damage opposing players (or Horde enemies) in blast radius
    if (this.mode !== 'horde') {
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        const dist = Math.hypot(p.x - x, p.y + 0.9 - exY, p.z - z);
        if (dist <= blastRadius) {
          const t = 1 - dist / blastRadius;
          const dmg = minDamage + (maxDamage - minDamage) * t;
          this.applyDamage(p, dmg, ownerId, 'Ember Lob', x, z);
          if (p.alive && p.shieldTimer <= 0) {
            p.burnTimer = Math.max(p.burnTimer, 1.5);
            p.burnDps = Math.max(p.burnDps, 3.0);
            p.burnOwnerId = ownerId;
          }
        }
      }
    } else {
      for (const e of this.enemies) {
        if (e.hp <= 0) continue;
        const dist = Math.hypot(e.x - x, e.y + e.height * 0.45 - exY, e.z - z);
        if (dist <= blastRadius) {
          const t = 1 - dist / blastRadius;
          const dmg = minDamage + (maxDamage - minDamage) * t;
          this.damageEnemy(e, dmg, ownerId, 'Ember Lob');
        }
      }
    }

    // Damage Stone Wards in blast
    for (const w of this.wards) {
      if (Math.hypot(w.x - x, w.z - z) <= blastRadius + w.halfW) {
        this.damageWard(w.id, maxDamage);
      }
    }

    // Ignite grass patch
    this.fireZones.push({
      id: `fire_${this.nextEntityId++}`,
      ownerId,
      x,
      y: gy,
      z,
      radius: fireRadius,
      ttl: fireDuration,
      dps: fireDps,
    });

    this.broadcastEvent(GAME_EVENT.EXPLOSION, {
      kind: 'emberLob',
      ownerId,
      x,
      y: exY,
      z,
      radius: blastRadius,
      fireDuration,
      fireRadius,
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
        if (f.ignoreOwner && p.id === f.ownerId) continue;
        if (Math.hypot(p.x - f.x, p.z - f.z) <= f.radius && Math.abs(p.y - f.y) < 2.2) {
          this.applyDamage(p, f.dps * dt, f.ownerId, 'Ember Fire', f.x, f.z, true);
        }
      }
    }
  }

  tickZones(dt) {
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const z = this.zones[i];
      z.ttl -= dt;
      if (z.ttl <= 0) {
        this.zones.splice(i, 1);
        this.broadcastEvent(GAME_EVENT.ZONE_REMOVED, { id: z.id, kind: z.kind });
        continue;
      }

      if (z.kind === 'firewall') {
        for (const p of this.players.values()) {
          if (!p.alive || p.downed || p.id === z.ownerId || p.shieldTimer > 0) continue;
          const dx = p.x - z.x;
          const dz = p.z - z.z;
          const lx = dx * z.cos + dz * z.sin;
          const lz = -dx * z.sin + dz * z.cos;
          if (Math.abs(lx) <= z.halfW + 0.45 && Math.abs(lz) <= z.halfD + 0.55 && p.y >= z.baseY - 0.5 && p.y <= z.topY) {
            this.applyDamage(p, z.dps * dt, z.ownerId, 'Firewall', z.x, z.z, true);
            p.burnTimer = Math.max(p.burnTimer, z.burnDuration);
            p.burnDps = Math.max(p.burnDps, z.burnDps);
            p.burnOwnerId = z.ownerId;
          }
        }
      } else if (z.kind === 'healingSpring') {
        const owner = this.players.get(z.ownerId);
        if (owner && owner.alive && !owner.downed) {
          if (Math.hypot(owner.x - z.x, owner.z - z.z) <= z.radius && Math.abs(owner.y - z.y) < 2.6) {
            owner.hp = Math.min(CONFIG.player.maxHp, owner.hp + z.healPerSec * dt);
            owner.gloam = Math.min(CONFIG.gloam.maxGloam, owner.gloam + z.gloamPerSec * dt);
            owner.burnTimer = 0;
          }
        }
      } else if (z.kind === 'maelstrom') {
        for (const p of this.players.values()) {
          if (!p.alive || p.downed || p.id === z.ownerId) continue;
          const dx = z.x - p.x;
          const dz = z.z - p.z;
          const dist = Math.hypot(dx, dz);
          if (dist <= z.radius && Math.abs(p.y - z.y) < 5.0) {
            if (dist > 0.6) {
              const nx = dx / dist;
              const nz = dz / dist;
              p.vx += nx * z.pullForce * dt;
              p.vz += nz * z.pullForce * dt;
            }
            this.applyDamage(p, z.dps * dt, z.ownerId, 'Maelstrom', z.x, z.z, true);
          }
        }
      }
    }
  }

  tickSeismicWaves(dt) {
    for (let i = this.seismicWaves.length - 1; i >= 0; i--) {
      const w = this.seismicWaves[i];
      const step = w.speed * dt;
      const nx = w.x + w.dirX * step;
      const nz = w.z + w.dirZ * step;
      w.traveled += step;

      const ny = getTerrainHeight(nx, nz, this.seed, this.mode);
      const oy = getTerrainHeight(w.x, w.z, this.seed, this.mode);

      // Check solid indestructible walls/cottages
      const solidHit = traceSegmentWorld(
        { x: w.x, y: oy + 1.0, z: w.z },
        { x: nx, y: ny + 1.0, z: nz },
        0.35,
        this.world,
        this.destroyedProps,
        null
      );
      if (solidHit && solidHit.kind !== 'terrain' && solidHit.kind !== 'tree_trunk' && solidHit.kind !== 'rock') {
        this.seismicWaves.splice(i, 1);
        continue;
      }

      w.x = nx;
      w.z = nz;

      // Shatter Stone Wards in path
      for (const ward of this.wards) {
        if (ward.hp > 0 && !w.hitWardIds.has(ward.id) && Math.hypot(ward.x - w.x, ward.z - w.z) <= w.radius + ward.halfW) {
          w.hitWardIds.add(ward.id);
          ward.hp = 0;
        }
      }

      // Shatter destructible trees and rocks in path
      for (const t of this.world.trees) {
        if (this.destroyedProps.has(t.id)) continue;
        if (Math.hypot(t.x - w.x, t.z - w.z) <= w.radius + 0.5) {
          this.destroyedProps.set(t.id, this.matchTime + CONFIG.spells.cataclysm.regrowDelay);
          this.broadcastEvent(GAME_EVENT.PROP_DESTROYED, { propId: t.id, x: t.x, y: t.y, z: t.z, kind: 'tree' });
        }
      }
      for (const r of this.world.rocks) {
        if (this.destroyedProps.has(r.id)) continue;
        if (Math.hypot(r.x - w.x, r.z - w.z) <= w.radius + r.radius * 0.5) {
          this.destroyedProps.set(r.id, this.matchTime + CONFIG.spells.cataclysm.regrowDelay);
          this.broadcastEvent(GAME_EVENT.PROP_DESTROYED, { propId: r.id, x: r.x, y: r.y, z: r.z, kind: 'rock' });
        }
      }

      // Knock up & damage enemies in path
      for (const p of this.players.values()) {
        if (!p.alive || p.downed || p.id === w.ownerId || w.hitPlayerIds.has(p.id)) continue;
        if (Math.hypot(p.x - w.x, p.z - w.z) <= w.radius + 0.5 && Math.abs(p.y - ny) < 2.8) {
          w.hitPlayerIds.add(p.id);
          this.applyDamage(p, w.damage, w.ownerId, 'Seismic Slam', w.x, w.z);
          if (p.alive && p.shieldTimer <= 0) {
            p.vy = Math.max(p.vy, w.knockupVy);
            p.vx += w.dirX * w.knockbackHoriz;
            p.vz += w.dirZ * w.knockbackHoriz;
            p.y += 0.14;
            p.grounded = false;
          }
        }
      }

      if (w.traveled >= w.maxRange) {
        this.seismicWaves.splice(i, 1);
      }
    }
  }

  detonateMaelstrom(cat) {
    const spec = cat.spec;
    const zone = {
      id: `zone_${this.nextEntityId++}`,
      kind: 'maelstrom',
      ownerId: cat.ownerId,
      x: cat.x,
      y: cat.y,
      z: cat.z,
      radius: cat.radius,
      ttl: spec.duration,
      maxTtl: spec.duration,
      dps: spec.dps,
      pullForce: spec.pullForce,
      slowFactor: spec.slowFactor,
    };
    this.zones.push(zone);

    // Extinguish fire zones inside Maelstrom
    for (let i = this.fireZones.length - 1; i >= 0; i--) {
      const f = this.fireZones[i];
      if (Math.hypot(f.x - cat.x, f.z - cat.z) <= cat.radius + f.radius) {
        this.fireZones.splice(i, 1);
      }
    }

    for (const p of this.players.values()) {
      if (!p.alive || p.downed || p.id === cat.ownerId) continue;
      if (Math.hypot(p.x - cat.x, p.z - cat.z) <= cat.radius) {
        this.applyDamage(p, spec.eruptDamage, cat.ownerId, 'Maelstrom', cat.x, cat.z);
      }
    }

    this.broadcastEvent(GAME_EVENT.ZONE_SPAWNED, {
      id: zone.id,
      kind: 'maelstrom',
      ownerId: cat.ownerId,
      x: cat.x,
      y: cat.y,
      z: cat.z,
      radius: cat.radius,
      ttl: spec.duration,
      maxTtl: spec.duration,
    });
    this.broadcastEvent(GAME_EVENT.CATACLYSM_STRIKE, {
      id: cat.id,
      kind: 'maelstrom',
      ownerId: cat.ownerId,
      x: cat.x,
      y: cat.y,
      z: cat.z,
      radius: cat.radius,
      shattered: [],
    });
  }

  detonateTectonicRupture(cat) {
    const spec = cat.spec;
    for (const p of this.players.values()) {
      if (!p.alive || p.downed || p.id === cat.ownerId) continue;
      const dist = Math.hypot(p.x - cat.x, p.z - cat.z);
      if (dist <= cat.radius) {
        const t = 1 - dist / cat.radius;
        const dmg = spec.minDamage + (spec.maxDamage - spec.minDamage) * t;
        this.applyDamage(p, dmg, cat.ownerId, 'Tectonic Rupture', cat.x, cat.z);
        if (p.alive && p.shieldTimer <= 0) {
          p.vy = Math.max(p.vy, spec.knockupVy);
          p.y += 0.16;
          p.grounded = false;
        }
      }
    }

    // Spawn temporary jagged rocky terrain cover spires around the zone
    const spireCount = spec.spireCount || 5;
    for (let i = 0; i < spireCount; i++) {
      const a = (i / spireCount) * Math.PI * 2 + 0.3;
      const r = cat.radius * 0.52;
      const sx = clamp(cat.x + Math.cos(a) * r, -CONFIG.world.halfSize + 4, CONFIG.world.halfSize - 4);
      const sz = clamp(cat.z + Math.sin(a) * r, -CONFIG.world.halfSize + 4, CONFIG.world.halfSize - 4);
      const sy = getTerrainHeight(sx, sz, this.seed, this.mode);
      const width = 1.9;
      const thickness = 1.4;
      const height = 2.9;
      const rotY = a + Math.PI * 0.5;
      const ward = {
        id: `ward_${this.nextEntityId++}`,
        ownerId: cat.ownerId,
        type: 'box',
        kind: 'ward',
        style: 'spire',
        x: sx,
        z: sz,
        baseY: sy - 0.5,
        topY: sy + height,
        halfW: width * 0.5,
        halfD: thickness * 0.5,
        height,
        rotY,
        cos: Math.cos(rotY),
        sin: Math.sin(rotY),
        hp: spec.spireHp,
        maxHp: spec.spireHp,
        ttl: spec.spireDuration,
      };
      this.wards.push(ward);
      this.broadcastEvent(GAME_EVENT.WARD_SPAWNED, {
        id: ward.id,
        ownerId: cat.ownerId,
        style: 'spire',
        x: ward.x,
        z: ward.z,
        baseY: ward.baseY,
        rotY: ward.rotY,
        width,
        height,
        thickness,
        hp: ward.hp,
        maxHp: ward.maxHp,
      });
    }

    this.broadcastEvent(GAME_EVENT.CATACLYSM_STRIKE, {
      id: cat.id,
      kind: 'tectonicRupture',
      ownerId: cat.ownerId,
      x: cat.x,
      y: cat.y,
      z: cat.z,
      radius: cat.radius,
      shattered: [],
    });
  }

  triggerThunderstrikeBolt(cat) {
    const spec = cat.spec;
    const strikeIdx = spec.strikeCount - cat.strikesLeft;
    // First strike hits targeted center; subsequent strikes track nearby enemy in zone or tight pattern
    let sx = cat.x;
    let sz = cat.z;
    if (strikeIdx > 0) {
      let tracked = null;
      let bestD = cat.radius;
      for (const p of this.players.values()) {
        if (!p.alive || p.downed || p.id === cat.ownerId) continue;
        const d = Math.hypot(p.x - cat.x, p.z - cat.z);
        if (d <= bestD) {
          bestD = d;
          tracked = p;
        }
      }
      if (tracked) {
        sx = tracked.x;
        sz = tracked.z;
      } else {
        const a = strikeIdx * 2.1;
        sx = cat.x + Math.cos(a) * 2.2;
        sz = cat.z + Math.sin(a) * 2.2;
      }
    }
    const sy = getTerrainHeight(sx, sz, this.seed, this.mode);
    const strikeR = spec.strikeRadius || 4.4;

    for (const w of this.wards) {
      if (Math.hypot(w.x - sx, w.z - sz) <= strikeR + 1.0) {
        this.damageWard(w.id, 45);
      }
    }

    for (const p of this.players.values()) {
      if (!p.alive || p.downed || p.id === cat.ownerId) continue;
      if (Math.hypot(p.x - sx, p.z - sz) <= strikeR) {
        this.applyDamage(p, spec.damagePerStrike, cat.ownerId, 'Thunderstrike', sx, sz);
      }
    }

    this.broadcastEvent(GAME_EVENT.LIGHTNING_STRIKE, {
      kind: 'thunderstrike',
      x: sx,
      y: sy,
      z: sz,
      radius: strikeR,
      strikeIdx,
      catId: cat.id,
    });
    if (strikeIdx === 0) {
      // Remove initial warning dome
      this.broadcastEvent(GAME_EVENT.CATACLYSM_STRIKE, {
        id: cat.id,
        kind: 'thunderstrike',
        ownerId: cat.ownerId,
        x: sx,
        y: sy,
        z: sz,
        radius: strikeR,
        shattered: [],
      });
    }
  }

  detonateCataclysm(cat) {
    const spec = cat.spec || CONFIG.spells.cataclysm;
    this.gloamGrid.scorchRadius(cat.x, cat.z, cat.radius);

    // Shatter trees & rocks inside the 9m radius (return after 90s)
    const shattered = [];
    for (const t of this.world.trees) {
      if (this.destroyedProps.has(t.id)) continue;
      if (Math.hypot(t.x - cat.x, t.z - cat.z) <= cat.radius) {
        this.destroyedProps.set(t.id, this.matchTime + (spec.regrowDelay || 90));
        shattered.push({ propId: t.id, x: t.x, y: t.y, z: t.z, kind: 'tree' });
      }
    }
    for (const r of this.world.rocks) {
      if (this.destroyedProps.has(r.id)) continue;
      if (Math.hypot(r.x - cat.x, r.z - cat.z) <= cat.radius) {
        this.destroyedProps.set(r.id, this.matchTime + (spec.regrowDelay || 90));
        shattered.push({ propId: r.id, x: r.x, y: r.y, z: r.z, kind: 'rock' });
      }
    }

    // Destroy wards in zone
    for (const w of this.wards) {
      if (Math.hypot(w.x - cat.x, w.z - cat.z) <= cat.radius + 1.5) {
        w.hp = 0;
      }
    }

    // Scorch ground with fire if Fire Cataclysm
    if (spec.fireDuration && spec.fireRadius) {
      this.fireZones.push({
        id: `fire_${this.nextEntityId++}`,
        ownerId: cat.ownerId,
        x: cat.x,
        y: cat.y,
        z: cat.z,
        radius: spec.fireRadius,
        ttl: spec.fireDuration,
        dps: spec.fireDps || 8.0,
      });
    }

    // Blast damage to opposing players (or Horde enemies)
    if (this.mode !== 'horde') {
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        const dist = Math.hypot(p.x - cat.x, p.z - cat.z);
        if (dist <= cat.radius) {
          const t = 1 - dist / cat.radius;
          const dmg = spec.minDamage + (spec.maxDamage - spec.minDamage) * t;
          this.applyDamage(p, dmg, cat.ownerId, 'Cataclysm', cat.x, cat.z);
        }
      }
    } else {
      for (const e of this.enemies) {
        if (e.hp <= 0) continue;
        const dist = Math.hypot(e.x - cat.x, e.z - cat.z);
        if (dist <= cat.radius) {
          const t = 1 - dist / cat.radius;
          const dmg = spec.minDamage + (spec.maxDamage - spec.minDamage) * t;
          this.damageEnemy(e, dmg, cat.ownerId, 'Cataclysm');
        }
      }
    }

    this.broadcastEvent(GAME_EVENT.CATACLYSM_STRIKE, {
      id: cat.id,
      kind: 'cataclysm',
      ownerId: cat.ownerId,
      x: cat.x,
      y: cat.y,
      z: cat.z,
      radius: cat.radius,
      fireDuration: spec.fireDuration || 0,
      fireRadius: spec.fireRadius || 0,
      shattered,
    });
  }

  damageWard(wardId, amount) {
    const w = this.wards.find((item) => item.id === wardId);
    if (w) w.hp = Math.max(0, w.hp - amount);
  }

  applyDamage(victim, amount, attackerId, spellName, srcX, srcZ, silentTick = false, shieldMult = 1.0) {
    if (!victim.alive || victim.downed) return;

    // Spawn shield blocks damage but still gives shooter clear shield hit-confirm feedback
    if (victim.shieldTimer > 0) {
      if (attackerId && attackerId !== victim.id && !silentTick) {
        this.sendTo(attackerId, {
          type: MSG.EVENT,
          event: GAME_EVENT.DAMAGE,
          data: { victimId: victim.id, attackerId, amount: 0, spell: spellName, hitConfirm: true, hitType: 'shield' },
        });
      }
      return;
    }

    // Co-op Horde friendly fire protection
    if (this.mode === 'horde' && attackerId && this.players.has(attackerId)) {
      return;
    }

    // Knockback Arena (Wizard Smash): melee weapon hits build Knockback % & deliver true horizontal flight!
    if (this.mode === 'knockback') {
      if (spellName === 'Ember Fire') return;
      const cfg = CONFIG.knockback;
      const isHeavy = spellName === 'Smash Slam' || spellName === 'Ember Lob' || spellName === 'Cataclysm';
      const addPct = isHeavy ? cfg.heavyPctAdd : cfg.lightPctAdd;
      const horizBase = isHeavy ? cfg.heavyHorizBase : cfg.lightHorizBase;
      const upBase = isHeavy ? cfg.heavyUpBase : cfg.lightUpBase;
      const pctScale = isHeavy ? cfg.heavyPctScale : cfg.lightPctScale;

      victim.knockbackPct = Math.min(999, victim.knockbackPct + addPct);
      if (attackerId && attackerId !== victim.id) victim.lastHitById = attackerId;

      const braced = victim.wardBraceTimer > 0;
      const mult = (1 + victim.knockbackPct * pctScale) * (braced ? cfg.guardKnockbackMult : 1.0);

      let dx = victim.x - (srcX !== undefined ? srcX : victim.x);
      let dz = victim.z - (srcZ !== undefined ? srcZ : victim.z);
      const len = Math.hypot(dx, dz);
      if (len > 0.05) {
        dx /= len;
        dz /= len;
      } else if (attackerId && this.players.get(attackerId)) {
        const atk = this.players.get(attackerId);
        dx = -Math.sin(atk.yaw);
        dz = -Math.cos(atk.yaw);
      } else {
        dx = -Math.sin(victim.yaw);
        dz = -Math.cos(victim.yaw);
      }

      victim.dashTimer = 0;
      victim.knockbackTimer = braced
        ? 0.2
        : clamp(cfg.baseHitstun + victim.knockbackPct * 0.004, cfg.baseHitstun, cfg.maxHitstun);
      victim.vx = dx * horizBase * mult;
      victim.vz = dz * horizBase * mult;
      victim.vy = Math.max(victim.vy, upBase * (0.9 + victim.knockbackPct * 0.0025) * (braced ? 0.35 : 1));
      victim.y += 0.14;
      victim.grounded = false;

      if (!silentTick) {
        this.sendTo(victim.id, {
          type: MSG.EVENT,
          event: GAME_EVENT.DAMAGE,
          data: { victimId: victim.id, attackerId, amount: addPct, spell: spellName, srcX, srcZ, knockbackPct: victim.knockbackPct },
        });
        if (attackerId && attackerId !== victim.id) {
          this.sendTo(attackerId, {
            type: MSG.EVENT,
            event: GAME_EVENT.DAMAGE,
            data: { victimId: victim.id, attackerId, amount: addPct, spell: spellName, hitConfirm: true, hitType: braced ? 'shield' : 'normal' },
          });
        }
      }
      return;
    }

    // Apply Water Mist Step Damage Reduction
    let effAmount = amount * (victim.damageReductionTimer > 0 ? victim.damageReductionFactor : 1.0);
    let hitType = 'normal';

    // Apply Earth Earthen Surge Stone Shield absorption (with Stone Shard bonus damage vs shields!)
    if (victim.stoneShieldHp > 0 && effAmount > 0) {
      hitType = 'shield';
      const shieldDmg = effAmount * shieldMult;
      if (shieldDmg <= victim.stoneShieldHp) {
        victim.stoneShieldHp -= shieldDmg;
        effAmount = 0;
      } else {
        const absorbedFrac = victim.stoneShieldHp / shieldDmg;
        victim.stoneShieldHp = 0;
        victim.stoneShieldTimer = 0;
        effAmount = effAmount * (1 - absorbedFrac);
      }
    }

    victim.hp = Math.max(0, victim.hp - effAmount);
    victim.lastDamageTime = this.matchTime;

    if (victim.hp <= 0) {
      hitType = 'kill';
    }

    if (!silentTick || Math.random() < 0.25) {
      this.sendTo(victim.id, {
        type: MSG.EVENT,
        event: GAME_EVENT.DAMAGE,
        data: {
          victimId: victim.id,
          attackerId,
          amount: effAmount,
          spell: spellName,
          srcX,
          srcZ,
        },
      });
    }
    if (attackerId && attackerId !== victim.id && (!silentTick || hitType === 'kill')) {
      this.sendTo(attackerId, {
        type: MSG.EVENT,
        event: GAME_EVENT.DAMAGE,
        data: {
          victimId: victim.id,
          attackerId,
          amount: effAmount,
          spell: spellName,
          hitConfirm: true,
          hitType,
        },
      });
    }

    if (victim.hp <= 0) {
      if (this.mode === 'horde') {
        this.handleHordeDowned(victim, spellName);
      } else {
        this.handleKill(victim, attackerId, spellName);
      }
    }
  }

  handleHordeDowned(victim, spellName) {
    victim.hp = 0;
    victim.downed = true;
    victim.downedTimer = CONFIG.horde.downedDuration;
    victim.reviveProgress = 0;
    victim.attuning = false;
    victim.dashTimer = 0;
    victim.deaths += 1;
    this.broadcastEvent(GAME_EVENT.PLAYER_DOWNED, {
      playerId: victim.id,
      playerName: victim.name,
      spell: spellName,
      x: victim.x,
      y: victim.y,
      z: victim.z,
    });
  }

  handleKill(victim, attackerId, spellName) {
    victim.alive = false;
    victim.hp = 0;
    victim.deaths += 1;
    victim.respawnTimer = this.mode === 'pvp' ? CONFIG.player.respawnDelay : 999;
    victim.killedById = attackerId || victim.id;
    victim.attuning = false;
    victim.dashTimer = 0;

    if (this.mode === 'prophunt') {
      this.broadcastEvent(GAME_EVENT.KILL, {
        killerId: attackerId || null,
        killerName: (attackerId && this.players.get(attackerId)?.name) || 'Seeker',
        killerColor: (attackerId && this.players.get(attackerId)?.color) || '#f7c75c',
        victimId: victim.id,
        victimName: victim.name,
        victimColor: victim.color,
        spell: spellName,
        bounty: 0,
        x: victim.x,
        y: victim.y,
        z: victim.z,
      });
      return;
    }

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
    if (this.mode === 'pvp' && p.pendingElement) {
      p.element = sanitizeElement(p.pendingElement);
      p.pendingElement = null;
      p.color = this.getPlayerPvpColor(p.element);
    }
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
    p.stoneShieldHp = 0;
    p.stoneShieldTimer = 0;
    p.burnTimer = 0;
    p.burnDps = 0;
    p.slowTimer = 0;
    p.slowFactor = 1.0;
    p.speedBoostTimer = 0;
    p.speedBoostMult = 1.0;
    p.damageReductionTimer = 0;
    p.damageReductionFactor = 1.0;
    p.speedMult = 1.0;
    p.respawnTimer = 0;
    p.killedById = null;
    p.lastDamageTime = this.matchTime;
    for (const k of Object.keys(p.cooldowns)) p.cooldowns[k] = 0;
  }

  broadcastRoomState() {
    this.broadcast({
      type: MSG.ROOM_STATE,
      code: this.code,
      state: this.state,
      hostId: this.hostId,
      killTarget: this.killTarget,
      mode: this.mode,
      bestOf: this.knockbackBestOf,
      difficulty: this.hordeDifficulty,
      bestWave: this.bestWave,
      seed: this.seed,
      players: [...this.players.values()].map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        skin: p.skin,
        element: p.element,
        kills: p.kills,
        deaths: p.deaths,
        isDummy: p.isDummy,
      })),
    });
  }

  broadcastSnapshot() {
    const now = performance.now();
    const players = [];
    for (const p of this.players.values()) {
      players.push({
        id: p.id,
        name: p.name,
        color: p.color,
        skin: p.skin,
        element: p.element,
        pendingElement: p.pendingElement,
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
        stoneShieldHp: Math.round(p.stoneShieldHp || 0),
        burn: p.burnTimer > 0,
        slow: p.slowTimer > 0 || p.speedMult < 0.95,
        speedBoost: p.speedBoostTimer > 0,
        dmgReduct: p.damageReductionTimer > 0,
        speedMult: Math.round((p.speedMult || 1.0) * 100) / 100,
        downed: !!p.downed,
        downedTimer: Math.max(0, Math.round(p.downedTimer * 10) / 10),
        reviveProgress: Math.round(p.reviveProgress * 100) / 100,
        knockbackPct: Math.round(p.knockbackPct),
        kbTimer: Math.round((p.knockbackTimer || 0) * 100) / 100,
        roundWins: p.roundWins,
        wardBraced: p.wardBraceTimer > 0,
        role: p.role,
        disguise: p.disguise,
        frog: p.frogUntil > now,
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
      isEnemy: !!pr.isEnemy,
      color: pr.color,
      x: Math.round(pr.x * 100) / 100,
      y: Math.round(pr.y * 100) / 100,
      z: Math.round(pr.z * 100) / 100,
      vx: Math.round(pr.vx * 100) / 100,
      vy: Math.round(pr.vy * 100) / 100,
      vz: Math.round(pr.vz * 100) / 100,
    }));

    const enemies =
      this.mode === 'horde'
        ? this.enemies.map((e) => ({
            id: e.id,
            kind: e.kind,
            x: Math.round(e.x * 100) / 100,
            y: Math.round(e.y * 100) / 100,
            z: Math.round(e.z * 100) / 100,
            vx: Math.round(e.vx * 100) / 100,
            vz: Math.round(e.vz * 100) / 100,
            yaw: Math.round(e.yaw * 1000) / 1000,
            hp: Math.round(e.hp * 10) / 10,
            maxHp: e.maxHp,
            color: e.color,
          }))
        : undefined;

    this.broadcast({
      type: MSG.SNAPSHOT,
      t: Date.now(),
      mode: this.mode,
      matchTime: Math.round(this.matchTime * 100) / 100,
      leaderId: this.leaderId,
      players,
      projectiles,
      enemies,
      horde: this.horde,
      knockback: this.knockback
        ? {
            ...this.knockback,
            ringRadius: Math.round(this.knockback.ringRadius * 10) / 10,
          }
        : null,
      prophunt: this.prophunt
        ? {
            round: this.prophunt.round,
            timer: Math.round(this.prophunt.timer * 10) / 10,
            blindfoldTimer: Math.round(this.prophunt.blindfoldTimer * 10) / 10,
            phase: this.prophunt.phase,
            seekerId: this.prophunt.seekerId,
            radarBand: this.prophunt.radarBand,
            radarDist: this.prophunt.radarDist,
          }
        : null,
      proposal: this.proposalState,
      treeCottage: this.treeCottageCinematic,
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
