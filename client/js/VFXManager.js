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

  // Sleek Arcane Crystal Spearhead projectile skin
  createSparkBoltMesh(colorHex) {
    const grp = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.ConeGeometry(0.14, 0.75, 6),
      new THREE.MeshBasicMaterial({ color: '#ffffff' })
    );
    core.rotation.x = Math.PI / 2;
    const shroud = new THREE.Mesh(
      new THREE.ConeGeometry(0.24, 0.95, 6),
      new THREE.MeshBasicMaterial({ color: colorHex || '#4ef5d6', transparent: true, opacity: 0.68 })
    );
    shroud.rotation.x = Math.PI / 2;
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.24, 0.035, 5, 12),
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

  spawnCosmeticCast(spell, pos, dir, colorHex) {
    const sigilTex = this.textures ? this.textures.sigilTex : null;

    if (spell === 'sparkBolt') {
      const grp = this.createSparkBoltMesh(colorHex);
      grp.position.set(pos.x, pos.y, pos.z);
      grp.lookAt(pos.x + dir.x, pos.y + dir.y, pos.z + dir.z);
      this.group.add(grp);

      this.cosmeticBolts.push({
        mesh: grp,
        vx: dir.x * CONFIG.spells.sparkBolt.speed,
        vy: dir.y * CONFIG.spells.sparkBolt.speed,
        vz: dir.z * CONFIG.spells.sparkBolt.speed,
        life: 0.22,
      });
      this.spawnBurst(pos.x, pos.y, pos.z, 10, 6, 0.24, 0.85, colorHex || '#7efce2', 0);
    } else if (spell === 'emberLob') {
      this.spawnBurst(pos.x, pos.y, pos.z, 16, 7, 0.35, 1.2, '#ff7733', 2);
      if (sigilTex) this.addGroundSigilFlash(pos.x, pos.y, pos.z, 1.5, '#ff7733', 0.35);
    } else if (spell === 'windstep') {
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
    this.addGroundCrater(x, getTerrainHeight(x, z, this.world.seed), z, radius * 0.78);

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

  // Runic Monolith Barrier Stone Ward
  spawnWard(w) {
    if (this.wardMeshes.has(w.id)) return;
    const spec = CONFIG.spells.stoneWard;
    const group = new THREE.Group();
    const stoneMat = new THREE.MeshStandardMaterial({
      map: this.textures ? this.textures.stoneMap : null,
      bumpMap: this.textures ? this.textures.stoneBump : null,
      bumpScale: 0.25,
      color: '#b8b5ad',
      roughness: 0.85,
    });
    const shieldMat = new THREE.MeshBasicMaterial({
      map: this.textures ? this.textures.sigilTex : null,
      color: '#4ef5d6',
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
    });

    // Core stone wall
    const box = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.88, spec.height * 0.92, spec.thickness), stoneMat);
    box.position.y = spec.height * 0.46;
    box.castShadow = true;
    box.receiveShadow = true;
    group.add(box);

    // Flanked beveled rune pillars
    for (const sx of [-spec.width * 0.46, spec.width * 0.46]) {
      const pil = new THREE.Mesh(new THREE.BoxGeometry(0.44, spec.height * 1.06, spec.thickness * 1.25), stoneMat);
      pil.position.set(sx, spec.height * 0.52, 0);
      pil.castShadow = true;
      group.add(pil);
    }

    // Glowing arcane barrier sigil across face
    const runeFace = new THREE.Mesh(new THREE.PlaneGeometry(spec.width * 0.72, spec.height * 0.72), shieldMat);
    runeFace.position.set(0, spec.height * 0.5, spec.thickness * 0.52);
    group.add(runeFace);

    const runeBack = runeFace.clone();
    runeBack.position.z = -spec.thickness * 0.52;
    group.add(runeBack);

    group.position.set(w.x, w.baseY, w.z);
    group.rotation.y = -w.rotY;
    this.group.add(group);
    this.wardMeshes.set(w.id, { group, box, targetY: w.baseY + 0.5, curY: w.baseY - 1.8 });
    this.spawnDebrisBurst(w.x, w.baseY + 0.6, w.z, 'rock', 4);
    this.addGroundSigilFlash(w.x, w.baseY + 0.4, w.z, 2.4, '#52ffe0', 0.48);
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
    const grp = new THREE.Group();
    grp.position.set(data.x, data.y + 0.16, data.z);

    const outerGeo = new THREE.RingGeometry(data.radius - 0.6, data.radius, 44);
    outerGeo.rotateX(-Math.PI / 2);
    const outer = new THREE.Mesh(
      outerGeo,
      new THREE.MeshBasicMaterial({ color: '#ff3628', transparent: true, opacity: 0.94, side: THREE.DoubleSide, depthWrite: false })
    );
    grp.add(outer);

    const innerGeo = new THREE.PlaneGeometry(data.radius * 2, data.radius * 2);
    innerGeo.rotateX(-Math.PI / 2);
    const inner = new THREE.Mesh(
      innerGeo,
      new THREE.MeshBasicMaterial({
        map: this.textures ? this.textures.sigilTex : null,
        color: '#ff852e',
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    inner.scale.setScalar(0.1);
    grp.add(inner);

    // Tall warning beacon pillar visible across the entire meadow
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(data.radius * 0.14, data.radius * 0.35, 48, 12, 1, true),
      new THREE.MeshBasicMaterial({ color: '#ff4d2e', transparent: true, opacity: 0.24, side: THREE.DoubleSide, depthWrite: false })
    );
    beam.position.y = 24;
    grp.add(beam);

    // Doom Meteor with fiery comet tail
    const meteorGrp = new THREE.Group();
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

    this.group.add(grp);
    this.cataclysms.push({
      id: data.id,
      grp,
      inner,
      meteor: meteorGrp,
      elapsed: 0,
      duration: data.duration,
      x: data.x,
      y: data.y,
      z: data.z,
    });
  }

  triggerCataclysmStrike(data) {
    const idx = this.cataclysms.findIndex((c) => c.id === data.id);
    if (idx !== -1) {
      this.group.remove(this.cataclysms[idx].grp);
      this.cataclysms.splice(idx, 1);
    }

    // Massive sky plasma pillar + dual shockwaves + crater + 3D debris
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
  }

  syncServerProjectiles(list) {
    const activeIds = new Set();
    for (const pr of list) {
      activeIds.add(pr.id);
      let grp = this.serverProjMeshes.get(pr.id);
      if (!grp) {
        grp = pr.kind === 'emberLob' ? this.createEmberLobMesh() : this.createSparkBoltMesh(pr.color);
        this.group.add(grp);
        this.serverProjMeshes.set(pr.id, grp);
      }
      grp.position.set(pr.x, pr.y, pr.z);
      if (pr.kind === 'sparkBolt') {
        grp.lookAt(pr.x + (pr.vx || 0), pr.y + (pr.vy || 0), pr.z + (pr.vz || 0));
        grp.children[2].rotation.z += 0.3;
        this.spawnParticle(pr.x, pr.y, pr.z, (Math.random() - 0.5) * 0.9, (Math.random() - 0.5) * 0.9, (Math.random() - 0.5) * 0.9, 0.16, 0.62, pr.color || '#7efce2', 0);
      } else {
        grp.children[1].rotation.x += 0.24;
        grp.children[1].rotation.y += 0.3;
        this.spawnParticle(pr.x, pr.y, pr.z, (Math.random() - 0.5) * 2.8, 1.8, (Math.random() - 0.5) * 2.8, 0.32, 1.35, '#ff6d2d', -2);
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
      const y = getTerrainHeight(storm.x, storm.z, this.world.seed);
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

      const gy = getTerrainHeight(d.mesh.position.x, d.mesh.position.z, this.world.seed);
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
        const fy = getTerrainHeight(fx, fz, this.world.seed);
        this.spawnParticle(fx, fy + 0.2, fz, 0, 3.6 + Math.random() * 2, 0, 0.36, 1.3, '#ff6a26', -1);
      }
    }

    for (const c of this.cataclysms) {
      c.elapsed += dt;
      const t = Math.min(1, c.elapsed / c.duration);
      c.inner.scale.setScalar(Math.max(0.1, t));
      c.inner.rotation.z += dt * 2.1;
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

  dispose() {
    this.scene.remove(this.group);
    for (const d of this.disposables) {
      if (d && typeof d.dispose === 'function') d.dispose();
    }
    this.disposables = [];
  }
}
