// Enhanced Spell VFX & 3D Physics Destruction System:
// - Arcane Lance Spark Bolt skins with oriented energy spearhead & swirling rings
// - Molten Fireball Ember Lob skins with flame shell & scorched crater rings
// - Runic Barrier Stone Ward with stone pillars + glowing sigil field + shattering stone chunks
// - Shattered 3D tree logs/foliage & bouncing boulder debris + charred stumps
// - Cataclysm Doom Meteor with triple-ring summoning sigil & plasma pillar

import * as THREE from 'three';
import { CONFIG } from '/shared/config.js';
import { getTerrainHeight } from '/shared/heightmap.js';

export class VFXManager {
  constructor(scene, world, textures = null) {
    this.scene = scene;
    this.world = world;
    this.textures = textures;
    this.group = new THREE.Group();
    this.scene.add(this.group);

    this.disposables = [];
    this.initParticlePool();

    this.cosmeticBolts = [];
    this.serverProjMeshes = new Map();
    this.wardMeshes = new Map();
    this.zoneMeshes = new Map();
    this.seismicWaves = [];
    this.fireZones = [];
    this.cataclysms = [];
    this.shockwaves = [];
    this.lightningEffects = [];
    this.afterimages = [];
    this.debrisChunks = [];
    this.craters = [];
    this.stumps = new Map();

    this.buildStormfrontMesh();
  }

  track(obj) {
    this.disposables.push(obj);
    return obj;
  }

  initParticlePool() {
    this.poolSize = 1000;
    const geo = this.track(new THREE.OctahedronGeometry(0.15, 0));
    const mat = this.track(new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    this.particleMesh = new THREE.InstancedMesh(geo, mat, this.poolSize);
    this.particleMesh.frustumCulled = false;

    this.particles = [];
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const white = new THREE.Color('#ffffff');
    for (let i = 0; i < this.poolSize; i++) {
      this.particles.push({
        active: false,
        x: 0, y: 0, z: 0,
        vx: 0, vy: 0, vz: 0,
        life: 0, maxLife: 1,
        scale: 1, gravity: 0,
      });
      this.particleMesh.setMatrixAt(i, zero);
      this.particleMesh.setColorAt(i, white);
    }
    this.particleCursor = 0;
    this.group.add(this.particleMesh);
  }

  spawnParticle(x, y, z, vx, vy, vz, life, scale, colorHex, gravity = 0) {
    const idx = this.particleCursor;
    this.particleCursor = (this.particleCursor + 1) % this.poolSize;
    const p = this.particles[idx];
    p.active = true;
    p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.life = life; p.maxLife = life;
    p.scale = scale; p.gravity = gravity;
    this.particleMesh.setColorAt(idx, new THREE.Color(colorHex));
    if (this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.needsUpdate = true;
    }
  }

  spawnBurst(x, y, z, count, speed, life, scale, colorHex, gravity = 8) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const up = (Math.random() - 0.15) * speed;
      const spd = (0.3 + Math.random() * 0.7) * speed;
      this.spawnParticle(
        x, y, z,
        Math.cos(a) * spd, up, Math.sin(a) * spd,
        life * (0.6 + Math.random() * 0.6),
        scale * (0.6 + Math.random() * 0.8),
        colorHex, gravity
      );
    }
  }

  buildStormfrontMesh() {
    const r = CONFIG.stormfront.radius;
    const geo = this.track(new THREE.CylinderGeometry(r, r, 46, 32, 1, true));
    const mat = this.track(new THREE.MeshBasicMaterial({
      color: '#46588c',
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    }));
    this.stormMesh = new THREE.Mesh(geo, mat);
    this.stormMesh.visible = false;
    this.group.add(this.stormMesh);
  }

  // Sleek Arcane Crystal Spearhead / Elemental Bolt projectile skin
  createSparkBoltMesh(colorHex, kind = 'sparkBolt') {
    const grp = new THREE.Group();
    if (kind === 'stoneShard') {
      const rock = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.28, 0),
        new THREE.MeshStandardMaterial({
          map: this.textures ? this.textures.stoneMap : null,
          color: '#b89456',
          emissive: '#d99834',
          emissiveIntensity: 0.35,
          roughness: 0.78,
        })
      );
      const shardRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.28, 0.03, 4, 8),
        new THREE.MeshBasicMaterial({ color: '#f0b143' })
      );
      grp.add(rock, shardRing, shardRing.clone());
      return grp;
    }
    if (kind === 'tidalSurge') {
      const waveGeo = new THREE.CylinderGeometry(1.1, 1.35, 4.4, 10, 1, false, 0, Math.PI * 0.9);
      waveGeo.rotateZ(Math.PI / 2);
      waveGeo.rotateY(Math.PI);
      const waveMat = new THREE.MeshBasicMaterial({
        color: '#2ca8e8',
        transparent: true,
        opacity: 0.68,
        side: THREE.DoubleSide,
      });
      const wave = new THREE.Mesh(waveGeo, waveMat);
      const crest = new THREE.Mesh(
        new THREE.BoxGeometry(4.4, 0.4, 0.55),
        new THREE.MeshBasicMaterial({ color: '#d6f5ff', transparent: true, opacity: 0.85 })
      );
      crest.position.set(0, 0.75, 0.2);
      grp.add(wave, crest, crest.clone());
      return grp;
    }

    const core = new THREE.Mesh(
      new THREE.ConeGeometry(kind === 'arcBolt' || kind === 'chainLightning' ? 0.11 : 0.14, kind === 'arcBolt' ? 0.95 : 0.75, 6),
      new THREE.MeshBasicMaterial({ color: '#ffffff' })
    );
    core.rotation.x = Math.PI / 2;
    const shroud = new THREE.Mesh(
      new THREE.ConeGeometry(kind === 'aquaLance' ? 0.2 : 0.24, kind === 'aquaLance' ? 1.15 : 0.95, 6),
      new THREE.MeshBasicMaterial({ color: colorHex || '#4ef5d6', transparent: true, opacity: 0.72 })
    );
    shroud.rotation.x = Math.PI / 2;
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.22, 0.032, 5, 12),
      new THREE.MeshBasicMaterial({ color: colorHex || '#4ef5d6' })
    );
    ring.position.z = -0.15;
    grp.add(core, shroud, ring);
    return grp;
  }

  // Molten Fireball skin with blazing flame shell
  createEmberLobMesh() {
    const grp = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.28, 1),
      new THREE.MeshBasicMaterial({ color: '#fff3a8' })
    );
    const flames = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.45, 0),
      new THREE.MeshBasicMaterial({ color: '#ff5e1a', transparent: true, opacity: 0.75, wireframe: true })
    );
    const halo = new THREE.Mesh(
      new THREE.SphereGeometry(0.52, 8, 8),
      new THREE.MeshBasicMaterial({ color: '#ff8a24', transparent: true, opacity: 0.34 })
    );
    grp.add(core, flames, halo);
    return grp;
  }

  spawnCosmeticCast(spell, pos, dir, colorHex, speedOverride = null) {
    const sigilTex = this.textures ? this.textures.sigilTex : null;

    if (
      spell === 'sparkBolt' ||
      spell === 'cinderBolt' ||
      spell === 'aquaLance' ||
      spell === 'stoneShard' ||
      spell === 'arcBolt' ||
      spell === 'chainLightning'
    ) {
      const grp = this.createSparkBoltMesh(colorHex, spell);
      grp.position.set(pos.x, pos.y, pos.z);
      grp.lookAt(pos.x + dir.x, pos.y + dir.y, pos.z + dir.z);
      this.group.add(grp);

      const spd = speedOverride || (spell === 'arcBolt' ? 96 : spell === 'aquaLance' ? 68 : spell === 'stoneShard' ? 40 : 52);
      this.cosmeticBolts.push({
        mesh: grp,
        vx: dir.x * spd,
        vy: dir.y * spd,
        vz: dir.z * spd,
        life: spell === 'arcBolt' || spell === 'chainLightning' ? 0.14 : 0.22,
      });
      this.spawnBurst(pos.x, pos.y, pos.z, 10, 6, 0.24, 0.85, colorHex || '#7efce2', 0);
    } else if (spell === 'emberLob' || spell === 'fireEmberLob') {
      this.spawnBurst(pos.x, pos.y, pos.z, 16, 7, 0.35, 1.2, '#ff7733', 2);
      if (sigilTex) this.addGroundSigilFlash(pos.x, pos.y, pos.z, 1.5, '#ff7733', 0.35);
    } else if (spell === 'windstep' || spell === 'flameDash' || spell === 'mistStep' || spell === 'earthenSurge' || spell === 'voltBlink') {
      this.spawnWindstepBurst(pos.x, pos.y, pos.z, colorHex);
    }
  }

  spawnWindstepBurst(x, y, z, colorHex = '#8ff7ff') {
    this.spawnBurst(x, y, z, 26, 10, 0.48, 1.0, colorHex, -1);
    this.addShockwave(x, y, z, 3.0, '#8ff7ff', 0.3);
    for (let i = 0; i < 2; i++) {
      const ghostMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.42 - i * 0.14,
        wireframe: true,
      });
      const ghost = new THREE.Mesh(new THREE.ConeGeometry(0.46, 1.75, 7), ghostMat);
      ghost.position.set(x, y + 0.1 + i * 0.15, z);
      this.group.add(ghost);
      this.afterimages.push({ mesh: ghost, life: 0.34, maxLife: 0.34 });
    }
  }

  addGroundSigilFlash(x, y, z, radius, colorHex, duration) {
    if (!this.textures || !this.textures.sigilTex) return;
    const geo = new THREE.PlaneGeometry(radius * 2, radius * 2);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: this.textures.sigilTex,
      color: colorHex,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y + 0.12, z);
    this.group.add(mesh);
    this.shockwaves.push({ mesh, maxRadius: 1.35, life: duration, maxLife: duration, isPlane: true });
  }

  addGroundCrater(x, y, z, radius) {
    const geo = new THREE.RingGeometry(0.1, radius, 24);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: '#1b1411',
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y + 0.08, z);
    this.group.add(mesh);
    this.craters.push({ mesh, ttl: 24, maxTtl: 24 });
  }

  // Launch tumbling 3D debris chunks (logs, leaves, boulders, stone blocks)
  spawnDebrisBurst(x, y, z, kind, count = 8) {
    const stoneMat = new THREE.MeshStandardMaterial({
      map: this.textures ? this.textures.stoneMap : null,
      color: '#9c988e',
      roughness: 0.9,
    });
    const barkMat = new THREE.MeshStandardMaterial({
      map: this.textures ? this.textures.barkMap : null,
      color: '#6e492e',
      roughness: 0.9,
    });
    const leafMat = new THREE.MeshStandardMaterial({
      map: this.textures ? this.textures.foliageMap : null,
      color: '#4e8a3c',
      roughness: 0.85,
    });

    for (let i = 0; i < count; i++) {
      let mesh;
      if (kind === 'tree') {
        const isLog = i < Math.ceil(count * 0.45);
        mesh = isLog
          ? new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 1.35, 6), barkMat)
          : new THREE.Mesh(new THREE.DodecahedronGeometry(0.55, 0), leafMat);
      } else {
        mesh = new THREE.Mesh(
          new THREE.DodecahedronGeometry(0.35 + Math.random() * 0.35, 0),
          stoneMat
        );
      }
      mesh.position.set(x + (Math.random() - 0.5) * 1.2, y + 1.0 + Math.random() * 1.5, z + (Math.random() - 0.5) * 1.2);
      mesh.castShadow = true;
      this.group.add(mesh);

      const a = Math.random() * Math.PI * 2;
      const spd = 5 + Math.random() * 11;
      this.debrisChunks.push({
        mesh,
        vx: Math.cos(a) * spd,
        vy: 7 + Math.random() * 9,
        vz: Math.sin(a) * spd,
        rx: (Math.random() - 0.5) * 8,
        ry: (Math.random() - 0.5) * 8,
        rz: (Math.random() - 0.5) * 8,
        ttl: 3.4 + Math.random() * 1.2,
        maxTtl: 4.5,
      });
    }
  }

  onPropDestroyed(propId, x, y, z, kind) {
    this.spawnDebrisBurst(x, y, z, kind, kind === 'tree' ? 9 : 7);
    this.spawnBurst(x, y + 1.2, z, 24, 11, 0.75, 1.65, kind === 'tree' ? '#704d30' : '#9c9990', 16);
    if (kind === 'tree' && !this.stumps.has(propId)) {
      const stumpMat = new THREE.MeshStandardMaterial({
        map: this.textures ? this.textures.barkMap : null,
        color: '#3c291b',
        roughness: 0.95,
      });
      const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.52, 0.65, 7), stumpMat);
      stump.position.set(x, y + 0.25, z);
      stump.castShadow = true;
      this.group.add(stump);
      this.stumps.set(propId, stump);
    }
  }

  onPropRestored(propId) {
    const stump = this.stumps.get(propId);
    if (stump) {
      this.group.remove(stump);
      stump.geometry.dispose();
      stump.material.dispose();
      this.stumps.delete(propId);
    }
  }

  spawnImpactFlash(x, y, z, colorHex = '#7efce2') {
    this.spawnBurst(x, y, z, 18, 9, 0.34, 1.05, colorHex, 5);
    this.addShockwave(x, y, z, 1.45, colorHex, 0.22);
  }

  spawnExplosion(x, y, z, radius, fireDuration, fireRadius) {
    this.spawnBurst(x, y + 0.4, z, 48, 15, 0.7, 1.95, '#ff6d2d', 12);
    this.spawnBurst(x, y + 0.4, z, 26, 9, 0.6, 1.55, '#ffd369', 6);
    this.spawnDebrisBurst(x, y, z, 'rock', 5);
    this.addShockwave(x, y + 0.15, z, radius, '#ff6d2d', 0.4);
    this.addGroundSigilFlash(x, y, z, radius * 0.9, '#ff7733', 0.5);
    this.addGroundCrater(x, getTerrainHeight(x, z, this.world.seed, this.world.mode || 'pvp'), z, radius * 0.78);

    if (fireDuration && fireRadius) {
      const ringGeo = new THREE.RingGeometry(0.25, fireRadius, 24);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: '#ff551a',
        transparent: true,
        opacity: 0.48,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(ringGeo, ringMat);
      mesh.position.set(x, y + 0.12, z);
      this.group.add(mesh);
      this.fireZones.push({ mesh, x, y, z, radius: fireRadius, ttl: fireDuration, maxTtl: fireDuration });
    }
  }

  addShockwave(x, y, z, maxRadius, colorHex, duration) {
    const geo = new THREE.SphereGeometry(1, 16, 12);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.65,
      wireframe: true,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    this.group.add(mesh);
    this.shockwaves.push({ mesh, maxRadius, life: duration, maxLife: duration, isPlane: false });
  }

  // Runic Monolith Barrier Stone Ward & Tectonic Spire
  spawnWard(w) {
    if (this.wardMeshes.has(w.id)) return;
    const spec = CONFIG.spells.stoneWard;
    const width = w.width || spec.width;
    const height = w.height || spec.height;
    const thickness = w.thickness || spec.thickness;
    const isSpire = w.style === 'spire';
    const group = new THREE.Group();
    const stoneMat = new THREE.MeshStandardMaterial({
      map: this.textures ? this.textures.stoneMap : null,
      bumpMap: this.textures ? this.textures.stoneBump : null,
      bumpScale: 0.25,
      color: isSpire ? '#8e8474' : '#b8b5ad',
      roughness: 0.86,
    });

    if (isSpire) {
      const spire = new THREE.Mesh(new THREE.ConeGeometry(width * 0.56, height * 1.15, 6), stoneMat);
      spire.position.y = height * 0.55;
      spire.castShadow = true;
      spire.receiveShadow = true;
      group.add(spire);
      const amberVein = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.45, 0),
        new THREE.MeshBasicMaterial({ color: '#f0b143', transparent: true, opacity: 0.72 })
      );
      amberVein.position.y = height * 0.6;
      group.add(amberVein);
    } else {
      const shieldMat = new THREE.MeshBasicMaterial({
        map: this.textures ? this.textures.sigilTex : null,
        color: '#f0b143',
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
      });

      const box = new THREE.Mesh(new THREE.BoxGeometry(width * 0.88, height * 0.92, thickness), stoneMat);
      box.position.y = height * 0.46;
      box.castShadow = true;
      box.receiveShadow = true;
      group.add(box);

      for (const sx of [-width * 0.46, width * 0.46]) {
        const pil = new THREE.Mesh(new THREE.BoxGeometry(0.44, height * 1.06, thickness * 1.25), stoneMat);
        pil.position.set(sx, height * 0.52, 0);
        pil.castShadow = true;
        group.add(pil);
      }

      const runeFace = new THREE.Mesh(new THREE.PlaneGeometry(width * 0.72, height * 0.72), shieldMat);
      runeFace.position.set(0, height * 0.5, thickness * 0.52);
      group.add(runeFace);

      const runeBack = runeFace.clone();
      runeBack.position.z = -thickness * 0.52;
      group.add(runeBack);
    }

    group.position.set(w.x, w.baseY, w.z);
    group.rotation.y = -w.rotY;
    this.group.add(group);
    this.wardMeshes.set(w.id, { group, targetY: w.baseY + 0.5, curY: w.baseY - 1.8 });
    this.spawnDebrisBurst(w.x, w.baseY + 0.6, w.z, 'rock', 4);
    this.addGroundSigilFlash(w.x, w.baseY + 0.4, w.z, 2.2, isSpire ? '#d99834' : '#52ffe0', 0.45);
  }

  destroyWard(id, x, y, z) {
    const entry = this.wardMeshes.get(id);
    if (entry) {
      this.group.remove(entry.group);
      this.wardMeshes.delete(id);
    }
    this.spawnDebrisBurst(x, y, z, 'rock', 9);
    this.spawnBurst(x, y, z, 28, 12, 0.7, 1.7, '#9a968e', 18);
  }

  spawnCataclysmWarning(data) {
    const kind = data.kind || 'cataclysm';
    const col =
      data.color ||
      (kind === 'maelstrom'
        ? '#34b8ff'
        : kind === 'tectonicRupture'
        ? '#d99834'
        : kind === 'thunderstrike'
        ? '#46ecff'
        : '#ff3628');

    const grp = new THREE.Group();
    grp.position.set(data.x, data.y + 0.16, data.z);

    const outerGeo = new THREE.RingGeometry(data.radius - 0.55, data.radius, 44);
    outerGeo.rotateX(-Math.PI / 2);
    const outer = new THREE.Mesh(
      outerGeo,
      new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.94, side: THREE.DoubleSide, depthWrite: false })
    );
    grp.add(outer);

    const innerGeo = new THREE.PlaneGeometry(data.radius * 2, data.radius * 2);
    innerGeo.rotateX(-Math.PI / 2);
    const inner = new THREE.Mesh(
      innerGeo,
      new THREE.MeshBasicMaterial({
        map: this.textures ? this.textures.sigilTex : null,
        color: col,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    inner.scale.setScalar(0.1);
    grp.add(inner);

    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(data.radius * 0.12, data.radius * 0.32, 42, 12, 1, true),
      new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false })
    );
    beam.position.y = 21;
    grp.add(beam);

    let meteorGrp = null;
    if (kind === 'cataclysm') {
      meteorGrp = new THREE.Group();
      const meteorCore = new THREE.Mesh(
        new THREE.DodecahedronGeometry(2.3, 1),
        new THREE.MeshStandardMaterial({
          map: this.textures ? this.textures.stoneMap : null,
          color: '#3a1b12',
          emissive: '#ff5114',
          emissiveIntensity: 2.2,
        })
      );
      const meteorTail = new THREE.Mesh(
        new THREE.ConeGeometry(2.9, 12.0, 9),
        new THREE.MeshBasicMaterial({ color: '#ffaa33', transparent: true, opacity: 0.52 })
      );
      meteorTail.position.y = 6.0;
      meteorGrp.add(meteorCore, meteorTail);
      meteorGrp.position.set(0, 56, 0);
      grp.add(meteorGrp);
    }

    this.group.add(grp);
    this.cataclysms.push({
      id: data.id,
      kind,
      color: col,
      grp,
      inner,
      meteor: meteorGrp,
      elapsed: 0,
      duration: data.duration,
      x: data.x,
      y: data.y,
      z: data.z,
      radius: data.radius,
    });
  }

  triggerCataclysmStrike(data) {
    const idx = this.cataclysms.findIndex((c) => c.id === data.id);
    if (idx !== -1) {
      this.group.remove(this.cataclysms[idx].grp);
      this.cataclysms.splice(idx, 1);
    }

    const kind = data.kind || 'cataclysm';
    if (kind === 'thunderstrike') {
      return; // handled by spawnLightningStrike per bolt
    }
    if (kind === 'maelstrom') {
      this.spawnBurst(data.x, data.y + 1.0, data.z, 55, 18, 0.85, 1.8, '#4ee6ff', 4);
      this.addShockwave(data.x, data.y + 0.4, data.z, data.radius, '#34b8ff', 0.55);
      return;
    }
    if (kind === 'tectonicRupture') {
      this.spawnBurst(data.x, data.y + 1.0, data.z, 65, 22, 0.9, 2.0, '#d99834', 18);
      this.spawnDebrisBurst(data.x, data.y + 0.5, data.z, 'rock', 12);
      this.addShockwave(data.x, data.y + 0.4, data.z, data.radius * 1.15, '#f0b143', 0.6);
      this.addGroundCrater(data.x, data.y, data.z, data.radius * 0.85);
      return;
    }

    // Fire Cataclysm meteor strike
    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(1.5, data.radius * 0.55, 34, 14, 1, true),
      new THREE.MeshBasicMaterial({ color: '#ff6622', transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false })
    );
    pillar.position.set(data.x, data.y + 17, data.z);
    this.group.add(pillar);
    this.afterimages.push({ mesh: pillar, life: 0.55, maxLife: 0.55 });

    this.spawnBurst(data.x, data.y + 1.2, data.z, 95, 26, 1.15, 2.8, '#ff5926', 14);
    this.spawnBurst(data.x, data.y + 1.4, data.z, 45, 20, 0.95, 2.3, '#ffd966', 10);
    this.addShockwave(data.x, data.y + 0.5, data.z, data.radius * 1.28, '#ff6d2d', 0.7);
    this.addShockwave(data.x, data.y + 0.5, data.z, data.radius * 0.85, '#ffd966', 0.45);
    this.addGroundCrater(data.x, data.y, data.z, data.radius * 0.92);

    if (data.fireDuration && data.fireRadius) {
      const ringGeo = new THREE.RingGeometry(0.25, data.fireRadius, 24);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: '#ff551a',
        transparent: true,
        opacity: 0.46,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(ringGeo, ringMat);
      mesh.position.set(data.x, data.y + 0.12, data.z);
      this.group.add(mesh);
      this.fireZones.push({ mesh, x: data.x, y: data.y, z: data.z, radius: data.fireRadius, ttl: data.fireDuration, maxTtl: data.fireDuration });
    }

    if (data.shattered) {
      for (const s of data.shattered) {
        this.onPropDestroyed(s.propId, s.x, s.y, s.z, s.kind);
      }
    }
  }

  spawnLightningWarning(data) {
    const ringGeo = new THREE.RingGeometry(data.radius - 0.35, data.radius, 28);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#6ecbff',
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(ringGeo, ringMat);
    mesh.position.set(data.x, data.y + 0.14, data.z);
    this.group.add(mesh);
    this.lightningEffects.push({ mesh, type: 'warn', ttl: data.duration });
  }

  spawnLightningStrike(data) {
    const boltGeo = new THREE.CylinderGeometry(0.24, 0.5, 55, 6);
    const boltMat = new THREE.MeshBasicMaterial({ color: '#c4f0ff', transparent: true, opacity: 0.95 });
    const bolt = new THREE.Mesh(boltGeo, boltMat);
    bolt.position.set(data.x, data.y + 27, data.z);
    this.group.add(bolt);
    this.lightningEffects.push({ mesh: bolt, type: 'bolt', ttl: 0.25 });
    this.spawnBurst(data.x, data.y + 0.6, data.z, 32, 13, 0.55, 1.5, '#a8e6ff', 10);
    if (data.radius) {
      this.addShockwave(data.x, data.y + 0.3, data.z, data.radius, '#46ecff', 0.35);
    }
  }

  syncServerProjectiles(list) {
    const activeIds = new Set();
    for (const pr of list) {
      activeIds.add(pr.id);
      let grp = this.serverProjMeshes.get(pr.id);
      if (!grp) {
        grp = pr.kind === 'emberLob' ? this.createEmberLobMesh() : this.createSparkBoltMesh(pr.color, pr.kind);
        this.group.add(grp);
        this.serverProjMeshes.set(pr.id, grp);
      }
      grp.position.set(pr.x, pr.y, pr.z);
      if (pr.kind === 'emberLob') {
        grp.children[1].rotation.x += 0.24;
        grp.children[1].rotation.y += 0.3;
        this.spawnParticle(pr.x, pr.y, pr.z, (Math.random() - 0.5) * 2.8, 1.8, (Math.random() - 0.5) * 2.8, 0.32, 1.35, '#ff6d2d', -2);
      } else if (pr.kind === 'tidalSurge') {
        grp.lookAt(pr.x + (pr.vx || 0), pr.y, pr.z + (pr.vz || 0));
        this.spawnParticle(pr.x + (Math.random() - 0.5) * 3.0, pr.y + 0.4, pr.z + (Math.random() - 0.5) * 3.0, (Math.random() - 0.5) * 3, 2.5, (Math.random() - 0.5) * 3, 0.32, 1.1, '#bfefff', 6);
      } else if (pr.kind === 'stoneShard') {
        grp.rotation.x += 0.35;
        grp.rotation.y += 0.42;
        this.spawnParticle(pr.x, pr.y, pr.z, (Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 1.4, 0.2, 0.72, pr.color || '#d99834', 4);
      } else {
        grp.lookAt(pr.x + (pr.vx || 0), pr.y + (pr.vy || 0), pr.z + (pr.vz || 0));
        if (grp.children[2]) grp.children[2].rotation.z += 0.3;
        this.spawnParticle(pr.x, pr.y, pr.z, (Math.random() - 0.5) * 0.9, (Math.random() - 0.5) * 0.9, (Math.random() - 0.5) * 0.9, 0.16, 0.62, pr.color || '#7efce2', 0);
      }
    }

    for (const [id, mesh] of this.serverProjMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.group.remove(mesh);
        this.serverProjMeshes.delete(id);
      }
    }
  }

  update(dt, storm) {
    if (storm) {
      this.stormMesh.visible = true;
      const y = getTerrainHeight(storm.x, storm.z, this.world.seed, this.world.mode || 'pvp');
      this.stormMesh.position.set(storm.x, y + 18, storm.z);
    } else {
      this.stormMesh.visible = false;
    }

    for (let i = this.cosmeticBolts.length - 1; i >= 0; i--) {
      const b = this.cosmeticBolts[i];
      b.life -= dt;
      b.mesh.position.x += b.vx * dt;
      b.mesh.position.y += b.vy * dt;
      b.mesh.position.z += b.vz * dt;
      b.mesh.children[2].rotation.z += dt * 16;
      if (b.life <= 0) {
        this.group.remove(b.mesh);
        this.cosmeticBolts.splice(i, 1);
      }
    }

    for (let i = this.afterimages.length - 1; i >= 0; i--) {
      const a = this.afterimages[i];
      a.life -= dt;
      a.mesh.material.opacity = Math.max(0, (a.life / a.maxLife) * 0.55);
      if (a.life <= 0) {
        this.group.remove(a.mesh);
        this.afterimages.splice(i, 1);
      }
    }

    // Tumbling 3D destruction debris physics with terrain bounce
    for (let i = this.debrisChunks.length - 1; i >= 0; i--) {
      const d = this.debrisChunks[i];
      d.ttl -= dt;
      if (d.ttl <= 0) {
        this.group.remove(d.mesh);
        d.mesh.geometry.dispose();
        this.debrisChunks.splice(i, 1);
        continue;
      }
      d.vy -= 22 * dt;
      d.mesh.position.x += d.vx * dt;
      d.mesh.position.y += d.vy * dt;
      d.mesh.position.z += d.vz * dt;
      d.mesh.rotation.x += d.rx * dt;
      d.mesh.rotation.y += d.ry * dt;
      d.mesh.rotation.z += d.rz * dt;

      const gy = getTerrainHeight(d.mesh.position.x, d.mesh.position.z, this.world.seed, this.world.mode || 'pvp');
      if (d.mesh.position.y < gy + 0.25) {
        d.mesh.position.y = gy + 0.25;
        d.vy = Math.abs(d.vy) * 0.38;
        d.vx *= 0.65;
        d.vz *= 0.65;
      }
      if (d.ttl < 0.8) {
        d.mesh.scale.setScalar(Math.max(0.05, d.ttl / 0.8));
      }
    }

    for (let i = this.craters.length - 1; i >= 0; i--) {
      const c = this.craters[i];
      c.ttl -= dt;
      if (c.ttl <= 0) {
        this.group.remove(c.mesh);
        c.mesh.geometry.dispose();
        c.mesh.material.dispose();
        this.craters.splice(i, 1);
      } else if (c.ttl < 4) {
        c.mesh.material.opacity = (c.ttl / 4) * 0.65;
      }
    }

    for (const w of this.wardMeshes.values()) {
      w.curY += (w.targetY - w.curY) * Math.min(1, dt * 16);
      w.group.position.y = w.curY;
    }

    for (let i = this.fireZones.length - 1; i >= 0; i--) {
      const f = this.fireZones[i];
      f.ttl -= dt;
      if (f.ttl <= 0) {
        this.group.remove(f.mesh);
        this.fireZones.splice(i, 1);
        continue;
      }
      f.mesh.material.opacity = 0.45 * (f.ttl / f.maxTtl);
      if (Math.random() < 0.75) {
        const a = Math.random() * Math.PI * 2;
        const r = Math.random() * f.radius * 0.9;
        const fx = f.x + Math.cos(a) * r;
        const fz = f.z + Math.sin(a) * r;
        const fy = getTerrainHeight(fx, fz, this.world.seed, this.world.mode || 'pvp');
        this.spawnParticle(fx, fy + 0.2, fz, 0, 3.6 + Math.random() * 2, 0, 0.36, 1.3, '#ff6a26', -1);
      }
    }

    for (const c of this.cataclysms) {
      c.elapsed += dt;
      const t = Math.min(1, c.elapsed / c.duration);
      c.inner.scale.setScalar(Math.max(0.1, t));
      c.inner.rotation.z += dt * (c.kind === 'maelstrom' ? 5.5 : 2.1);
      if (c.meteor) {
        c.meteor.position.y = (1 - t) * 56 + 1.5;
        c.meteor.rotation.y += dt * 4.5;
        if (Math.random() < 0.85) {
          this.spawnParticle(
            c.x + (Math.random() - 0.5) * 2.2,
            c.y + c.meteor.position.y + 1,
            c.z + (Math.random() - 0.5) * 2.2,
            (Math.random() - 0.5) * 4,
            4.5,
            (Math.random() - 0.5) * 4,
            0.38,
            1.8,
            '#ff7722',
            0
          );
        }
      } else if (Math.random() < 0.65) {
        const a = Math.random() * Math.PI * 2;
        const r = Math.random() * (c.radius || 6) * 0.85;
        this.spawnParticle(
          c.x + Math.cos(a) * r,
          c.y + 0.3,
          c.z + Math.sin(a) * r,
          0,
          c.kind === 'maelstrom' ? 3.5 : 2.2,
          0,
          0.35,
          1.2,
          c.color || '#46ecff',
          0
        );
      }
    }

    // Update persistent elemental zones
    for (const [id, z] of this.zoneMeshes.entries()) {
      z.ttl -= dt;
      if (z.ttl <= 0) {
        this.group.remove(z.group);
        this.zoneMeshes.delete(id);
        continue;
      }
      if (z.kind === 'firewall') {
        if (Math.random() < 0.9) {
          const lx = (Math.random() - 0.5) * z.width * 0.92;
          const wx = z.x + lx * Math.cos(z.rotY);
          const wz = z.z + lx * Math.sin(z.rotY);
          this.spawnParticle(wx, z.y + Math.random() * 1.4, wz, 0, 3.6 + Math.random() * 2.5, 0, 0.45, 1.45, Math.random() < 0.5 ? '#ff5d2e' : '#ffd257', -1);
        }
      } else if (z.kind === 'healingSpring') {
        z.ring.rotation.z += dt * 1.2;
        if (Math.random() < 0.6) {
          const a = Math.random() * Math.PI * 2;
          const r = Math.random() * z.radius * 0.85;
          this.spawnParticle(z.x + Math.cos(a) * r, z.y + 0.15, z.z + Math.sin(a) * r, 0, 2.2 + Math.random(), 0, 0.55, 0.9, '#8ae8ff', -0.5);
        }
      } else if (z.kind === 'staticField') {
        z.pylon.rotation.y += dt * 3.5;
        if (Math.random() < 0.55) {
          const a = Math.random() * Math.PI * 2;
          const r = Math.random() * z.radius * 0.9;
          this.spawnParticle(z.x + Math.cos(a) * r, z.y + 0.3 + Math.random() * 1.1, z.z + Math.sin(a) * r, (Math.random() - 0.5) * 3, 1.5, (Math.random() - 0.5) * 3, 0.2, 0.85, '#66f7ff', 0);
        }
      } else if (z.kind === 'maelstrom') {
        z.vortex.rotation.y += dt * 6.0;
        for (let k = 0; k < 2; k++) {
          const a = Math.random() * Math.PI * 2;
          const r = (0.3 + Math.random() * 0.7) * z.radius;
          const px = z.x + Math.cos(a) * r;
          const pz = z.z + Math.sin(a) * r;
          const tangX = -Math.sin(a) * 9 - Math.cos(a) * 4;
          const tangZ = Math.cos(a) * 9 - Math.sin(a) * 4;
          this.spawnParticle(px, z.y + 0.4 + Math.random() * 4.5, pz, tangX, 2.5, tangZ, 0.45, 1.35, Math.random() < 0.5 ? '#34b8ff' : '#d6f5ff', 0);
        }
      }
    }

    // Update Earth Seismic Slam traveling ground fissures
    for (let i = this.seismicWaves.length - 1; i >= 0; i--) {
      const sw = this.seismicWaves[i];
      const step = sw.speed * dt;
      sw.traveled += step;
      sw.x += sw.dx * step;
      sw.z += sw.dz * step;
      sw.stepAccum += step;
      if (sw.stepAccum >= 1.35) {
        sw.stepAccum = 0;
        const gy = getTerrainHeight(sw.x, sw.z, this.world.seed, this.world.mode || 'pvp');
        this.spawnBurst(sw.x, gy + 0.4, sw.z, 12, 7, 0.4, 1.3, '#d99834', 18);
        this.addShockwave(sw.x, gy + 0.2, sw.z, sw.radius * 0.85, '#d99834', 0.25);
      }
      if (sw.traveled >= sw.maxRange) {
        this.seismicWaves.splice(i, 1);
      }
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const s = this.shockwaves[i];
      s.life -= dt;
      if (s.life <= 0) {
        this.group.remove(s.mesh);
        this.shockwaves.splice(i, 1);
        continue;
      }
      const p = 1 - s.life / s.maxLife;
      if (s.isPlane) {
        s.mesh.scale.setScalar(0.6 + p * 0.7);
        s.mesh.rotation.z += dt * 3;
        s.mesh.material.opacity = 0.88 * (1 - p);
      } else {
        s.mesh.scale.setScalar(Math.max(0.1, p * s.maxRadius));
        s.mesh.material.opacity = 0.65 * (1 - p);
      }
    }

    for (let i = this.lightningEffects.length - 1; i >= 0; i--) {
      const l = this.lightningEffects[i];
      l.ttl -= dt;
      if (l.ttl <= 0) {
        this.group.remove(l.mesh);
        this.lightningEffects.splice(i, 1);
      }
    }

    const dummy = new THREE.Object3D();
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    let anyActive = false;

    for (let i = 0; i < this.poolSize; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      anyActive = true;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this.particleMesh.setMatrixAt(i, zero);
        continue;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const s = p.scale * (p.life / p.maxLife);
      dummy.position.set(p.x, p.y, p.z);
      dummy.scale.setScalar(Math.max(0.01, s));
      dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, dummy.matrix);
    }
    if (anyActive) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
    }
  }

  spawnProposalPetals(cx, cy, cz, count = 4) {
    const colors = ['#ff85b3', '#ffd4e6', '#ffcb77', '#ff5e96'];
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 5.2;
      const col = colors[Math.floor(Math.random() * colors.length)];
      this.spawnParticle(
        cx + Math.cos(a) * r,
        cy + 2.8 + Math.random() * 2.5,
        cz + Math.sin(a) * r,
        (Math.random() - 0.5) * 0.85,
        -0.55 - Math.random() * 0.4,
        (Math.random() - 0.5) * 0.85,
        2.6,
        1.15,
        col,
        0
      );
    }
  }

  spawnTreeCanopyPetalCascade(cx, cy, cz, count = 34) {
    const colors = ['#ff85b3', '#ffd4e6', '#ffcb77', '#ff5e96'];
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 1.0 + Math.random() * 5.0;
      const col = colors[Math.floor(Math.random() * colors.length)];
      this.spawnParticle(
        cx + Math.cos(a) * r,
        cy + 5.8 + Math.random() * 3.4,
        cz + Math.sin(a) * r,
        (Math.random() - 0.5) * 1.6,
        -0.85 - Math.random() * 0.65,
        (Math.random() - 0.5) * 1.6,
        3.2,
        1.45,
        col,
        0.18
      );
    }
  }

  spawnFireworkBurst(x, y, z) {
    const palette = ['#ff6ca8', '#ffd966', '#72f7e0', '#ffb3d1', '#ffffff'];
    const colA = palette[Math.floor(Math.random() * palette.length)];
    const colB = palette[Math.floor(Math.random() * palette.length)];
    this.spawnBurst(x, y, z, 42, 13, 1.35, 1.8, colA, 3.2);
    this.spawnBurst(x, y, z, 24, 8, 1.15, 1.35, colB, 2.6);
    this.addShockwave(x, y, z, 4.5, colA, 0.55);
  }

  spawnMorphPoof(x, y, z) {
    this.spawnBurst(x, y + 0.9, z, 22, 6, 0.45, 1.25, '#f28bb2', 2);
    this.addShockwave(x, y + 0.5, z, 2.0, '#ffd369', 0.3);
  }

  spawnMeleeSlash(x, y, z, yaw, heavy = false, colorHex = '#8ef7ff') {
    const geo = new THREE.RingGeometry(heavy ? 1.15 : 0.85, heavy ? 2.45 : 1.85, 18, 1, -0.35, Math.PI * 1.15);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: heavy ? '#ffd369' : colorHex || '#8ef7ff',
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.rotation.y = yaw;
    this.group.add(mesh);
    this.afterimages.push({ mesh, life: heavy ? 0.28 : 0.18, maxLife: heavy ? 0.28 : 0.18 });
    this.spawnBurst(x, y, z, heavy ? 24 : 12, heavy ? 11 : 7, 0.28, heavy ? 1.35 : 0.9, heavy ? '#ffd369' : colorHex, 2);
  }

  spawnZone(data) {
    if (this.zoneMeshes.has(data.id)) return;
    const grp = new THREE.Group();
    const entry = {
      group: grp,
      kind: data.kind,
      x: data.x,
      y: data.y,
      z: data.z,
      radius: data.radius || 4,
      width: data.width || 6,
      rotY: data.rotY || 0,
      ttl: data.ttl || 5,
    };

    if (data.kind === 'firewall') {
      const w = data.width || 6.2;
      const h = data.height || 3.1;
      const d = data.thickness || 0.85;
      const wall = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, d),
        new THREE.MeshBasicMaterial({
          color: '#ff4f1f',
          transparent: true,
          opacity: 0.48,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      wall.position.y = h * 0.5;
      const core = new THREE.Mesh(
        new THREE.BoxGeometry(w * 0.96, h * 0.86, d * 0.4),
        new THREE.MeshBasicMaterial({
          color: '#ffd257',
          transparent: true,
          opacity: 0.42,
          depthWrite: false,
        })
      );
      core.position.y = h * 0.45;
      grp.add(wall, core);
      grp.position.set(data.x, data.y, data.z);
      grp.rotation.y = -(data.rotY || 0);
    } else if (data.kind === 'healingSpring') {
      const r = data.radius || 3.8;
      const poolGeo = new THREE.CircleGeometry(r, 36);
      poolGeo.rotateX(-Math.PI / 2);
      const pool = new THREE.Mesh(
        poolGeo,
        new THREE.MeshBasicMaterial({ color: '#2ea8ff', transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false })
      );
      const ringGeo = new THREE.RingGeometry(r - 0.28, r, 36);
      ringGeo.rotateX(-Math.PI / 2);
      const ring = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({ map: this.textures ? this.textures.sigilTex : null, color: '#9ef5ff', transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false })
      );
      ring.position.y = 0.04;
      grp.add(pool, ring);
      grp.position.set(data.x, data.y + 0.1, data.z);
      entry.ring = ring;
    } else if (data.kind === 'staticField') {
      const r = data.radius || 5.0;
      const ringGeo = new THREE.RingGeometry(r - 0.25, r, 36);
      ringGeo.rotateX(-Math.PI / 2);
      const ring = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({ color: '#46ecff', transparent: true, opacity: 0.82, side: THREE.DoubleSide, depthWrite: false })
      );
      const fillGeo = new THREE.CircleGeometry(r, 32);
      fillGeo.rotateX(-Math.PI / 2);
      const fill = new THREE.Mesh(
        fillGeo,
        new THREE.MeshBasicMaterial({ color: '#23c2f0', transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false })
      );
      const pylon = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.38, 0),
        new THREE.MeshBasicMaterial({ color: '#a8fbff', wireframe: false })
      );
      pylon.scale.set(0.7, 2.6, 0.7);
      pylon.position.y = 1.25;
      grp.add(ring, fill, pylon);
      grp.position.set(data.x, data.y + 0.12, data.z);
      entry.pylon = pylon;
    } else if (data.kind === 'maelstrom') {
      const r = data.radius || 8.5;
      const vortex = new THREE.Group();
      const cone = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 0.92, r * 0.35, 9.0, 20, 1, true),
        new THREE.MeshBasicMaterial({ color: '#34b8ff', transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false })
      );
      cone.position.y = 4.5;
      const ringGeo = new THREE.RingGeometry(r - 0.45, r, 40);
      ringGeo.rotateX(-Math.PI / 2);
      const ring = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({ color: '#9ef0ff', transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false })
      );
      vortex.add(cone, ring);
      grp.add(vortex);
      grp.position.set(data.x, data.y + 0.12, data.z);
      entry.vortex = vortex;
    }

    this.group.add(grp);
    this.zoneMeshes.set(data.id, entry);
  }

  removeZone(id) {
    const entry = this.zoneMeshes.get(id);
    if (entry) {
      this.group.remove(entry.group);
      this.zoneMeshes.delete(id);
    }
  }

  spawnChainLightning(segments, colorHex = '#66f7ff') {
    for (const seg of segments || []) {
      const pts = [];
      const steps = 6;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const j = i === 0 || i === steps ? 0 : 0.45;
        pts.push(
          new THREE.Vector3(
            seg.from.x + (seg.to.x - seg.from.x) * t + (Math.random() - 0.5) * j,
            seg.from.y + (seg.to.y - seg.from.y) * t + (Math.random() - 0.5) * j,
            seg.from.z + (seg.to.z - seg.from.z) * t + (Math.random() - 0.5) * j
          )
        );
      }
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.95 });
      const line = new THREE.Line(geo, mat);
      this.group.add(line);
      this.lightningEffects.push({ mesh: line, type: 'arc', ttl: 0.24 });
      this.spawnBurst(seg.to.x, seg.to.y, seg.to.z, 14, 8, 0.28, 1.0, colorHex, 2);
    }
  }

  spawnSeismicSlam(data) {
    this.seismicWaves.push({
      x: data.x,
      z: data.z,
      dx: data.dx,
      dz: data.dz,
      speed: data.speed || 24,
      maxRange: data.maxRange || 18,
      radius: data.radius || 2.4,
      traveled: 0,
      stepAccum: 1.5,
    });
  }

  spawnElementTrail(state) {
    if (!state || !state.alive || state.downed) return;
    const speed = Math.hypot(state.vx || 0, state.vz || 0);
    const prob = speed > 1.2 ? 0.55 : 0.16;
    if (Math.random() > prob) return;
    const el = state.element || 'fire';
    if (el === 'fire') {
      this.spawnParticle(
        state.x + (Math.random() - 0.5) * 0.6,
        state.y + 0.2 + Math.random() * 0.9,
        state.z + (Math.random() - 0.5) * 0.6,
        (Math.random() - 0.5) * 0.8,
        1.6 + Math.random() * 1.4,
        (Math.random() - 0.5) * 0.8,
        0.55,
        0.75,
        Math.random() < 0.65 ? '#ff7a29' : '#4a3530',
        -0.5
      );
    } else if (el === 'water') {
      this.spawnParticle(
        state.x + (Math.random() - 0.5) * 0.7,
        state.y + 0.25 + Math.random() * 0.8,
        state.z + (Math.random() - 0.5) * 0.7,
        (Math.random() - 0.5) * 0.7,
        0.4 + Math.random() * 0.5,
        (Math.random() - 0.5) * 0.7,
        0.6,
        0.7,
        '#9eeeff',
        2.5
      );
    } else if (el === 'earth') {
      this.spawnParticle(
        state.x + (Math.random() - 0.5) * 0.7,
        state.y + 0.15 + Math.random() * 0.5,
        state.z + (Math.random() - 0.5) * 0.7,
        (Math.random() - 0.5) * 1.1,
        1.1 + Math.random(),
        (Math.random() - 0.5) * 1.1,
        0.45,
        0.78,
        Math.random() < 0.5 ? '#a88454' : '#e8aa42',
        9.0
      );
    } else {
      this.spawnParticle(
        state.x + (Math.random() - 0.5) * 0.65,
        state.y + 0.35 + Math.random() * 1.1,
        state.z + (Math.random() - 0.5) * 0.65,
        (Math.random() - 0.5) * 2.2,
        (Math.random() - 0.5) * 1.5,
        (Math.random() - 0.5) * 2.2,
        0.22,
        0.65,
        '#7df9ff',
        0
      );
    }
  }

  dispose() {
    this.scene.remove(this.group);
    for (const d of this.disposables) {
      if (d && typeof d.dispose === 'function') d.dispose();
    }
    this.disposables = [];
  }
}
