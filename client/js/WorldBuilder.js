// Procedural 3D world builder for GLOAMFIELD (Afternoon sunlit edition).
// Uses ProceduralTextures for rich PBR surfaces, multi-part detailed cottages,
// sculpted branched trees, stone-masonry ruins/Wells, and lush sunlit grass + wildflowers.

import * as THREE from 'three';
import { CONFIG, getWorldBounds } from '/shared/config.js';
import { hash2D } from '/shared/rng.js';
import { getTerrainHeight } from '/shared/heightmap.js';
import { createCarvedBarkTextures, createLoveBoardTextures } from './ProceduralTextures.js';

function mergeGeometriesSimple(geos) {
  let totalVerts = 0;
  let totalIdx = 0;
  for (const g of geos) {
    totalVerts += g.attributes.position.count;
    totalIdx += g.index ? g.index.count : g.attributes.position.count;
  }
  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const idx = new Uint32Array(totalIdx);

  let vOff = 0;
  let iOff = 0;
  for (const g of geos) {
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const u = g.attributes.uv;
    pos.set(p.array, vOff * 3);
    if (n) norm.set(n.array, vOff * 3);
    if (u) uv.set(u.array, vOff * 2);

    if (g.index) {
      const gi = g.index.array;
      for (let k = 0; k < gi.length; k++) {
        idx[iOff + k] = gi[k] + vOff;
      }
      iOff += gi.length;
    } else {
      for (let k = 0; k < p.count; k++) {
        idx[iOff + k] = k + vOff;
      }
      iOff += p.count;
    }
    vOff += p.count;
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

export class WorldBuilder {
  constructor(scene, world, textures, isMobile = false) {
    this.scene = scene;
    this.world = world;
    this.textures = textures;
    this.isMobile = isMobile;

    this.group = new THREE.Group();
    this.scene.add(this.group);

    this.disposables = [];
    this.propMatrices = new Map();
    this.treeTrunkMesh = null;
    this.treeCanopyMesh = null;
    this.rockMesh = null;

    this.gloamDim = CONFIG.gloam.gridDim;
    this.gloamData = new Uint8Array(this.gloamDim * this.gloamDim);
    this.gloamData.fill(90);
    this.gloamTex = new THREE.DataTexture(
      this.gloamData,
      this.gloamDim,
      this.gloamDim,
      THREE.RedFormat,
      THREE.UnsignedByteType
    );
    this.gloamTex.unpackAlignment = 1;
    this.gloamTex.minFilter = THREE.LinearFilter;
    this.gloamTex.magFilter = THREE.LinearFilter;
    this.gloamTex.needsUpdate = true;

    this.grassChunks = new Map();
    this.grassPool = [];
    this.grassMat = null;
    this.lastCamChunkX = 99999;
    this.lastCamChunkZ = 99999;

    this.wellSigils = [];
    this.wellCrystals = [];
    this.treeCandles = [];
    this.treeCanopyPetals = [];
    this.treeInteriorLights = [];
    this.lastUpdateTime = 0;
    this.arenaRingMesh = null;
    this.proposalCelebrate = 0;
    this.terrainShader = null;

    this.buildTerrain();
    if (this.world.mode !== 'knockback') {
      this.buildBoundaryMarkers();
    } else {
      this.buildKnockbackArenaVisuals();
    }
    this.buildWells();
    this.buildWalls();
    this.buildCottages();
    this.buildInstancedTrees();
    this.buildInstancedRocks();
    if (CONFIG.shrutiModes.includes(this.world.mode)) {
      this.buildShrutiDecorProps();
    }
    this.initGrassSystem();
  }

  track(obj) {
    this.disposables.push(obj);
    return obj;
  }

  buildTerrain() {
    const mode = this.world.mode || 'pvp';
    const bounds = getWorldBounds(mode);
    const size = bounds.halfSize * 2 + 44;
    const segs = this.isMobile ? 120 : 160;
    const geo = this.track(new THREE.PlaneGeometry(size, size, segs, segs));
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const cMeadow = new THREE.Color('#70a84b');
    const cRidge = new THREE.Color('#86ad54');
    const cWell = new THREE.Color('#5fb89c');
    const tmp = new THREE.Color();

    const isShrutiMode = CONFIG.shrutiModes.includes(mode);

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const y = getTerrainHeight(x, z, this.world.seed, mode);
      pos.setY(i, y);

      const t = Math.min(1, Math.max(0, (y + 2) / 9));
      tmp.copy(cMeadow).lerp(cRidge, t);
      if (mode === 'knockback' && Math.hypot(x, z) > CONFIG.knockback.plateauRadius - 1.5) {
        tmp.set('#625b6e');
      }

      for (const w of this.world.wells) {
        const d = Math.hypot(x - w.x, z - w.z);
        if (d < 11) {
          tmp.lerp(cWell, (1 - d / 11) * 0.7);
        }
      }
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const useCobble = mode === 'knockback' && this.textures.pbrCobbleDiff;
    const usePbrMeadow = isShrutiMode && !useCobble && this.textures.pbrMeadowDiff;
    const mat = this.track(new THREE.MeshStandardMaterial({
      map: useCobble ? this.textures.pbrCobbleDiff : usePbrMeadow ? this.textures.pbrMeadowDiff : this.textures.meadowMap,
      normalMap: useCobble ? this.textures.pbrCobbleNor : usePbrMeadow ? this.textures.pbrMeadowNor : null,
      bumpMap: !useCobble && !usePbrMeadow ? this.textures.meadowBump : null,
      bumpScale: 0.14,
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.02,
    }));

    const halfSpan = (CONFIG.gloam.gridDim * CONFIG.gloam.cellSize) * 0.5;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uGloamTex = { value: this.gloamTex };
      shader.uniforms.uGridHalfSpan = { value: halfSpan };
      shader.uniforms.uProposalCelebrate = { value: this.proposalCelebrate };
      this.terrainShader = shader;

      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nvarying vec2 vTerrainXZ;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\nvec4 wpT = modelMatrix * vec4(transformed, 1.0);\nvTerrainXZ = wpT.xz;`);

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>\nuniform sampler2D uGloamTex;\nuniform float uGridHalfSpan;\nuniform float uProposalCelebrate;\nvarying vec2 vTerrainXZ;`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           vec2 gUv = (vTerrainXZ + uGridHalfSpan) / (uGridHalfSpan * 2.0);
           float gRaw = texture2D(uGloamTex, clamp(gUv, 0.0, 1.0)).r;
           float scorch = 1.0 - smoothstep(0.0, 0.006, gRaw);
           float glow = smoothstep(0.01, 1.0, gRaw);
           diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.14, 0.11, 0.10), scorch * 0.85);
           diffuseColor.rgb += vec3(0.05, 0.22, 0.18) * glow * 0.55;
           diffuseColor.rgb += vec3(0.45, 0.22, 0.34) * uProposalCelebrate * 0.65;`
        );
    };

    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  buildBoundaryMarkers() {
    const mode = this.world.mode || 'pvp';
    const r = getWorldBounds(mode).softBoundaryStart + 4;
    const count = 40;
    const geo = this.track(new THREE.CylinderGeometry(0.16, 0.28, 3.0, 6));
    const mat = this.track(new THREE.MeshStandardMaterial({
      map: this.textures.stoneMap,
      color: '#b8b2a8',
      emissive: '#3dd4bf',
      emissiveIntensity: 0.22,
      roughness: 0.85,
    }));
    const inst = new THREE.InstancedMesh(geo, mat, count);
    const m = new THREE.Matrix4();
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const y = getTerrainHeight(x, z, this.world.seed, this.world.mode || 'pvp');
      m.makeTranslation(x, y + 1.3, z);
      inst.setMatrixAt(i, m);
    }
    this.group.add(inst);
  }

  buildKnockbackArenaVisuals() {
    const r = CONFIG.knockback.plateauRadius;
    const h = CONFIG.knockback.plateauHeight;

    // Carved cobblestone perimeter ledge around the plateau
    const rimGeo = this.track(new THREE.TorusGeometry(r - 0.35, 0.48, 8, 48));
    rimGeo.rotateX(Math.PI / 2);
    const rimMat = this.track(new THREE.MeshStandardMaterial({
      map: this.textures.pbrCobbleDiff || this.textures.stoneMap,
      normalMap: this.textures.pbrCobbleNor || null,
      color: '#f0cad8',
      roughness: 0.72,
    }));
    const rimMesh = new THREE.Mesh(rimGeo, rimMat);
    rimMesh.position.y = h - 0.12;
    rimMesh.receiveShadow = true;
    this.group.add(rimMesh);

    // Lethal closing storm ring wall around plateau
    const stormGeo = this.track(new THREE.CylinderGeometry(1, 1, 22, 48, 1, true));
    const stormMat = this.track(new THREE.MeshBasicMaterial({
      color: '#ff4f86',
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false,
    }));
    this.arenaRingMesh = new THREE.Mesh(stormGeo, stormMat);
    this.arenaRingMesh.position.y = h + 6;
    const startR = CONFIG.knockback.ringStartRadius;
    this.arenaRingMesh.scale.set(startR, 1, startR);
    this.group.add(this.arenaRingMesh);
  }

  buildShrutiDecorProps() {
    const models = this.textures && this.textures.models ? this.textures.models : {};
    const mode = this.world.mode || 'pvp';
    const well = this.world.wells[0] || { x: 0, z: 0 };

    // Scatter flowers near Central Well & cottages
    const flowerTemplate = models.gazania || models.flower;
    if (flowerTemplate) {
      const count = mode === 'knockback' ? 18 : 26;
      const maxR = mode === 'knockback' ? CONFIG.knockback.plateauRadius - 2.5 : 46;
      for (let i = 0; i < count; i++) {
        const a = hash2D(i, 71, this.world.seed) * Math.PI * 2;
        const r = 6.5 + hash2D(i, 93, this.world.seed) * (maxR - 7);
        const fx = well.x + Math.cos(a) * r;
        const fz = well.z + Math.sin(a) * r;
        const fy = getTerrainHeight(fx, fz, this.world.seed, mode);
        const f = flowerTemplate.clone();
        f.position.set(fx, fy - 0.03, fz);
        f.rotation.y = a;
        f.scale.setScalar(0.85 + hash2D(i, 12, this.world.seed) * 0.55);
        this.group.add(f);
      }
    }

    // Place warm brass lanterns around the Central Well courtyard
    if (models.lantern) {
      const lanternCount = 4;
      for (let i = 0; i < lanternCount; i++) {
        const a = (i / lanternCount) * Math.PI * 2 + 0.4;
        const lx = well.x + Math.cos(a) * 6.2;
        const lz = well.z + Math.sin(a) * 6.2;
        const ly = getTerrainHeight(lx, lz, this.world.seed, mode);
        const l = models.lantern.clone();
        l.position.set(lx, ly, lz);
        l.rotation.y = -a;
        this.group.add(l);
      }
    }
  }

  buildWells() {
    const stoneMat = this.track(new THREE.MeshStandardMaterial({
      map: this.textures.stoneMap,
      bumpMap: this.textures.stoneBump,
      bumpScale: 0.22,
      color: '#b8b6ae',
      roughness: 0.86,
    }));
    const runeMat = this.track(new THREE.MeshStandardMaterial({
      color: '#4ef5d6',
      emissive: '#22d9b8',
      emissiveIntensity: 1.6,
      roughness: 0.2,
    }));
    const sigilMat = this.track(new THREE.MeshBasicMaterial({
      map: this.textures.sigilTex,
      color: '#52ffe0',
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
      depthWrite: false,
    }));

    const pillarGeo = this.track(new THREE.CylinderGeometry(0.72, 0.94, 1.0, 6));
    const capGeo = this.track(new THREE.ConeGeometry(0.74, 0.7, 6));
    const crystalGeo = this.track(new THREE.OctahedronGeometry(0.65, 0));

    for (const well of this.world.wells) {
      // Arcane magic circle on ground
      const sigilGeo = this.track(new THREE.PlaneGeometry(well.radius * 2.0, well.radius * 2.0));
      sigilGeo.rotateX(-Math.PI / 2);
      const sigil = new THREE.Mesh(sigilGeo, sigilMat);
      sigil.position.set(well.x, well.y + 0.14, well.z);
      this.group.add(sigil);
      this.wellSigils.push(sigil);

      // Stepped stone basin at center
      const baseStep = new THREE.Mesh(this.track(new THREE.CylinderGeometry(2.1, 2.5, 0.45, 8)), stoneMat);
      baseStep.position.set(well.x, well.y + 0.16, well.z);
      baseStep.castShadow = true;
      baseStep.receiveShadow = true;
      this.group.add(baseStep);

      const basin = new THREE.Mesh(this.track(new THREE.CylinderGeometry(1.15, 1.35, 0.7, 8)), stoneMat);
      basin.position.set(well.x, well.y + 0.65, well.z);
      basin.castShadow = true;
      this.group.add(basin);

      // Levitating central Gloam crystal
      const crystal = new THREE.Mesh(crystalGeo, runeMat);
      crystal.position.set(well.x, well.y + 2.25, well.z);
      this.group.add(crystal);
      this.wellCrystals.push({ mesh: crystal, baseY: well.y + 2.25, phase: well.index * 1.3 });

      // Carved stone monolith pillars
      for (const p of well.pillars) {
        const pillar = new THREE.Mesh(pillarGeo, stoneMat);
        pillar.scale.set(p.radius, p.height, p.radius);
        pillar.position.set(p.x, p.y + p.height * 0.5 - 0.2, p.z);
        pillar.rotation.y = p.rotY;
        pillar.castShadow = true;
        pillar.receiveShadow = true;
        this.group.add(pillar);

        const cap = new THREE.Mesh(capGeo, stoneMat);
        cap.scale.set(p.radius, 1, p.radius);
        cap.position.set(p.x, p.y + p.height + 0.12, p.z);
        cap.rotation.y = p.rotY;
        cap.castShadow = true;
        this.group.add(cap);

        const band = new THREE.Mesh(this.track(new THREE.CylinderGeometry(p.radius * 0.86, p.radius * 0.88, 0.24, 6)), runeMat);
        band.position.set(p.x, p.y + p.height * 0.65, p.z);
        band.rotation.y = p.rotY;
        this.group.add(band);
      }
    }
  }

  buildWalls() {
    const stoneMat = this.track(new THREE.MeshStandardMaterial({
      map: this.textures.stoneMap,
      bumpMap: this.textures.stoneBump,
      bumpScale: 0.2,
      color: '#b6b0a6',
      roughness: 0.88,
    }));

    for (const w of this.world.walls) {
      const grp = new THREE.Group();
      grp.position.set(w.x, w.y, w.z);
      grp.rotation.y = -w.rotY;

      const main = new THREE.Mesh(this.track(new THREE.BoxGeometry(w.length, w.height, w.thickness)), stoneMat);
      main.position.y = w.height * 0.5 - 0.25;
      main.castShadow = true;
      main.receiveShadow = true;
      grp.add(main);

      // End stone pillar caps for ruined silhouette
      for (const side of [-1, 1]) {
        const post = new THREE.Mesh(
          this.track(new THREE.BoxGeometry(w.thickness * 1.25, w.height * 1.18, w.thickness * 1.25)),
          stoneMat
        );
        post.position.set(side * (w.length * 0.45), w.height * 0.55 - 0.2, 0);
        post.castShadow = true;
        grp.add(post);
      }
      this.group.add(grp);
    }
  }

  buildCottages() {
    const plasterMat = this.track(new THREE.MeshStandardMaterial({
      map: this.textures.plasterMap,
      roughness: 0.88,
    }));
    const timberMat = this.track(new THREE.MeshStandardMaterial({
      map: this.textures.woodMap,
      roughness: 0.85,
    }));
    const stoneMat = this.track(new THREE.MeshStandardMaterial({
      map: this.textures.stoneMap,
      bumpMap: this.textures.stoneBump,
      bumpScale: 0.18,
      color: '#aaa296',
      roughness: 0.9,
    }));
    const roofMat = this.track(new THREE.MeshStandardMaterial({
      map: this.textures.roofMap,
      bumpMap: this.textures.roofBump,
      bumpScale: 0.2,
      roughness: 0.82,
    }));
    const lanternMat = this.track(new THREE.MeshStandardMaterial({
      color: '#ffdf88',
      emissive: '#ffaa33',
      emissiveIntensity: 1.4,
    }));

    for (const c of this.world.cottages) {
      if (c.isTreeCottage) {
        this.buildTreeCottage(c);
        continue;
      }
      const cg = new THREE.Group();
      cg.position.set(c.x, c.y, c.z);
      cg.rotation.y = -c.rotY;

      // Stone foundation plinth + plank floor
      const plinth = new THREE.Mesh(this.track(new THREE.BoxGeometry(c.width + 0.5, 0.55, c.depth + 0.5)), stoneMat);
      plinth.position.y = -0.18;
      plinth.receiveShadow = true;
      cg.add(plinth);

      const hw = c.width * 0.5;
      const hd = c.depth * 0.5;
      const addPart = (lx, ly, lz, w, h, d, mat = plasterMat) => {
        const m = new THREE.Mesh(this.track(new THREE.BoxGeometry(w, h, d)), mat);
        m.position.set(lx, ly, lz);
        m.castShadow = true;
        m.receiveShadow = true;
        cg.add(m);
      };

      // Corner timber posts
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addPart(sx * hw, c.wallH * 0.5, sz * hd, c.thick * 1.28, c.wallH + 0.1, c.thick * 1.28, timberMat);
        }
      }

      // Front wall (+Z) with framed doorway + porch lantern
      const frontSideW = (c.width - c.doorW) * 0.5;
      addPart(-(c.doorW * 0.5 + frontSideW * 0.5), c.wallH * 0.5, hd, frontSideW, c.wallH, c.thick);
      addPart(c.doorW * 0.5 + frontSideW * 0.5, c.wallH * 0.5, hd, frontSideW, c.wallH, c.thick);
      addPart(0, (2.35 + c.wallH) * 0.5, hd, c.doorW, c.wallH - 2.35, c.thick, plasterMat);
      // Timber door frame
      addPart(-c.doorW * 0.5, 1.2, hd, 0.14, 2.4, c.thick + 0.1, timberMat);
      addPart(c.doorW * 0.5, 1.2, hd, 0.14, 2.4, c.thick + 0.1, timberMat);
      addPart(0, 2.38, hd, c.doorW + 0.24, 0.16, c.thick + 0.12, timberMat);

      // Stone doorstep + Hanging brass/amber lantern by door
      addPart(0, 0.14, hd + 0.55, c.doorW + 0.4, 0.24, 0.7, stoneMat);
      const lantern = new THREE.Mesh(this.track(new THREE.OctahedronGeometry(0.16, 0)), lanternMat);
      lantern.position.set(c.doorW * 0.5 + 0.35, 2.1, hd + 0.42);
      cg.add(lantern);

      // Back wall (-Z) with framed window + shutters
      const backSideW = (c.width - c.winW) * 0.5;
      addPart(-(c.winW * 0.5 + backSideW * 0.5), c.wallH * 0.5, -hd, backSideW, c.wallH, c.thick);
      addPart(c.winW * 0.5 + backSideW * 0.5, c.wallH * 0.5, -hd, backSideW, c.wallH, c.thick);
      addPart(0, c.sillH * 0.5, -hd, c.winW, c.sillH, c.thick, stoneMat);
      addPart(0, (c.lintelBottom + c.wallH) * 0.5, -hd, c.winW, c.wallH - c.lintelBottom, c.thick);
      addPart(0, c.sillH + 0.04, -hd, c.winW + 0.16, 0.1, c.thick + 0.14, timberMat);
      addPart(-c.winW * 0.5 - 0.18, (c.sillH + c.lintelBottom) * 0.5, -hd - c.thick * 0.55, 0.28, c.lintelBottom - c.sillH, 0.08, timberMat);
      addPart(c.winW * 0.5 + 0.18, (c.sillH + c.lintelBottom) * 0.5, -hd - c.thick * 0.55, 0.28, c.lintelBottom - c.sillH, 0.08, timberMat);

      // Side walls with framed windows
      const sideSegD = (c.depth - c.winW) * 0.5;
      for (const side of [-1, 1]) {
        const sx = side * hw;
        addPart(sx, c.wallH * 0.5, -(c.winW * 0.5 + sideSegD * 0.5), c.thick, c.wallH, sideSegD);
        addPart(sx, c.wallH * 0.5, c.winW * 0.5 + sideSegD * 0.5, c.thick, c.wallH, sideSegD);
        addPart(sx, c.sillH * 0.5, 0, c.thick, c.sillH, c.winW, stoneMat);
        addPart(sx, (c.lintelBottom + c.wallH) * 0.5, 0, c.thick, c.wallH - c.lintelBottom, c.winW);
        addPart(sx, c.sillH + 0.04, 0, c.thick + 0.14, 0.1, c.winW + 0.16, timberMat);
      }

      // Top timber wall-plate beam
      addPart(0, c.wallH, hd, c.width + 0.2, 0.18, c.thick + 0.12, timberMat);
      addPart(0, c.wallH, -hd, c.width + 0.2, 0.18, c.thick + 0.12, timberMat);

      if (c.hasRoof) {
        // Pitched gable roof with eaves + stone chimney
        const roofH = 2.15;
        const slopeLen = Math.hypot(c.depth * 0.5 + 0.65, roofH);
        const slopeAngle = Math.atan2(roofH, c.depth * 0.5 + 0.65);

        for (const side of [-1, 1]) {
          const panel = new THREE.Mesh(
            this.track(new THREE.BoxGeometry(c.width + 0.9, 0.18, slopeLen)),
            roofMat
          );
          panel.position.set(0, c.wallH + roofH * 0.5 - 0.05, side * (c.depth * 0.25 + 0.2));
          panel.rotation.x = side * slopeAngle;
          panel.castShadow = true;
          panel.receiveShadow = true;
          cg.add(panel);
        }

        // Ridge beam + gable end triangles
        addPart(0, c.wallH + roofH - 0.02, 0, c.width + 0.96, 0.2, 0.22, timberMat);

        const chimney = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.85, 2.4, 0.85)), stoneMat);
        chimney.position.set(c.width * 0.28, c.wallH + 1.5, -c.depth * 0.18);
        chimney.castShadow = true;
        cg.add(chimney);
      }

      this.group.add(cg);
    }
  }

  buildTreeCottage(c) {
    const cg = new THREE.Group();
    cg.position.set(c.x, c.y, c.z);
    cg.rotation.y = -c.rotY;

    const cos = Math.cos(c.rotY);
    const sin = Math.sin(c.rotY);
    const mode = this.world.mode || 'pvp';
    const localYOffset = (lx, lz) =>
      getTerrainHeight(c.x + lx * cos - lz * sin, c.z + lx * sin + lz * cos, this.world.seed, mode) - c.y;

    const barkMat = this.track(new THREE.MeshStandardMaterial({
      map: this.textures.barkMap,
      color: '#6e5038',
      roughness: 0.92,
    }));
    const darkBarkMat = this.track(new THREE.MeshStandardMaterial({
      map: this.textures.barkMap,
      color: '#4c3423',
      roughness: 0.94,
    }));
    const interiorWoodMat = this.track(new THREE.MeshStandardMaterial({
      map: this.textures.woodMap,
      color: '#8e5a3b',
      roughness: 0.78,
    }));
    const roseGoldMat = this.track(new THREE.MeshStandardMaterial({
      color: '#f4be86',
      emissive: '#8f4b4a',
      emissiveIntensity: 0.35,
      metalness: 0.48,
      roughness: 0.3,
    }));
    const windowGlowMat = this.track(new THREE.MeshStandardMaterial({
      color: '#ffe2ad',
      emissive: '#ffaa5e',
      emissiveIntensity: 1.5,
      roughness: 0.25,
    }));

    const addPart = (lx, ly, lz, w, h, d, mat = barkMat, rotY = 0, rotX = 0, rotZ = 0) => {
      const m = new THREE.Mesh(this.track(new THREE.BoxGeometry(w, h, d)), mat);
      m.position.set(lx, ly, lz);
      m.rotation.set(rotX, rotY, rotZ);
      m.castShadow = true;
      m.receiveShadow = true;
      cg.add(m);
      return m;
    };

    const R = c.ringRadius || 4.2;
    const thick = c.thick || 0.95;
    const wallH = c.wallH || 4.5;
    const doorW = c.doorW || 2.6;
    const doorH = c.doorH || 2.9;

    // 1. Hollow octagonal gnarled trunk walls matching shared physics colliders
    // Back wall (-Z) with warm glowing window niche outside
    addPart(0, wallH * 0.5 - 0.3, -R, 3.85, wallH + 0.8, thick, barkMat);
    // Left & Right walls with cozy glowing cottage windows
    for (const side of [-1, 1]) {
      const sx = side * R;
      addPart(sx, wallH * 0.5 - 0.3, 0, thick, wallH + 0.8, 3.85, barkMat);
      // Warm arched window frame & glowing amber pane
      addPart(sx + side * 0.46, 1.85, 0, 0.14, 1.1, 1.15, windowGlowMat);
      addPart(sx + side * 0.48, 1.28, 0, 0.18, 0.12, 1.32, interiorWoodMat);
      addPart(sx + side * 0.48, 2.42, 0, 0.18, 0.12, 1.32, interiorWoodMat);
    }

    // 4 diagonal trunk segments + gnarled exterior bark buttress ribs
    const diag = R * Math.SQRT1_2;
    const diagDefs = [
      { lx: diag, lz: diag, rot: -Math.PI / 4 },
      { lx: diag, lz: -diag, rot: Math.PI / 4 },
      { lx: -diag, lz: -diag, rot: -Math.PI / 4 },
      { lx: -diag, lz: diag, rot: Math.PI / 4 },
    ];
    for (const dd of diagDefs) {
      addPart(dd.lx, wallH * 0.5 - 0.3, dd.lz, 3.55, wallH + 0.8, thick, barkMat, -dd.rot);
    }

    // Gnarled buttress roots flaring out into the meadow at all 8 corners
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      // Leave doorway clear at +Z
      if (Math.sin(a) > 0.72 && Math.abs(Math.cos(a)) < 0.55) continue;
      const rx = Math.cos(a) * (R + 0.55);
      const rz = Math.sin(a) * (R + 0.55);
      const rootY = localYOffset(rx, rz);
      const rib = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.28, 0.52, 4.7, 7)), darkBarkMat);
      rib.position.set(rx, rootY + 2.1, rz);
      rib.rotation.y = -a;
      rib.rotation.z = 0.09;
      rib.castShadow = true;
      rib.receiveShadow = true;
      cg.add(rib);

      // Ground-hugging twisted root flare
      const flare = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.18, 0.42, 2.5, 6)), darkBarkMat);
      flare.position.set(Math.cos(a) * (R + 1.35), rootY + 0.35, Math.sin(a) * (R + 1.35));
      flare.rotation.z = Math.PI * 0.36;
      flare.rotation.y = -a;
      flare.castShadow = true;
      flare.receiveShadow = true;
      cg.add(flare);
    }

    // Front (+Z) doorway jambs, overhead lintel, timber arch & lanterns
    addPart(-(doorW * 0.5 + 0.55), wallH * 0.5 - 0.3, R, 1.15, wallH + 0.8, thick, barkMat);
    addPart(doorW * 0.5 + 0.55, wallH * 0.5 - 0.3, R, 1.15, wallH + 0.8, thick, barkMat);
    addPart(0, (doorH + wallH) * 0.5 + 0.05, R, doorW + 0.4, wallH - doorH + 0.35, thick, barkMat);

    // Carved timber doorway arch framing the entrance
    const doorBaseY = localYOffset(0, R);
    addPart(-doorW * 0.5 - 0.05, doorBaseY + doorH * 0.5, R + 0.05, 0.22, doorH + 0.15, thick + 0.16, interiorWoodMat);
    addPart(doorW * 0.5 + 0.05, doorBaseY + doorH * 0.5, R + 0.05, 0.22, doorH + 0.15, thick + 0.16, interiorWoodMat);
    addPart(0, doorBaseY + doorH + 0.08, R + 0.05, doorW + 0.44, 0.26, thick + 0.22, interiorWoodMat);

    // Warm mossy stone threshold step + flanking porch lanterns
    const stepMat = this.track(new THREE.MeshStandardMaterial({
      map: this.textures.stoneMap,
      color: '#a3978a',
      roughness: 0.88,
    }));
    addPart(0, localYOffset(0, R + 0.72) + 0.06, R + 0.72, doorW + 0.7, 0.16, 0.9, stepMat);
    for (const side of [-1, 1]) {
      const lx = side * (doorW * 0.5 + 0.42);
      const lantern = new THREE.Mesh(this.track(new THREE.OctahedronGeometry(0.18, 0)), windowGlowMat);
      lantern.position.set(lx, doorBaseY + 2.38, R + 0.62);
      cg.add(lantern);
    }

    // 2. Carved Bark beside doorway: "Y ♥ S" softly glowing in warm gold
    const barkTex = createCarvedBarkTextures();
    this.track(barkTex.map);
    this.track(barkTex.emissiveMap);
    const carvedMat = this.track(new THREE.MeshStandardMaterial({
      map: barkTex.map,
      emissive: '#ffffff',
      emissiveMap: barkTex.emissiveMap,
      emissiveIntensity: 1.55,
      roughness: 0.82,
    }));
    const carvedBark = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.12, 0.56, 0.08)), carvedMat);
    carvedBark.position.set(doorW * 0.5 + 0.64, doorBaseY + 1.62, R + 0.5);
    carvedBark.rotation.y = 0.14;
    cg.add(carvedBark);

    const barkGlow = new THREE.PointLight('#ffd070', 1.15, 4.5, 1.5);
    barkGlow.position.set(doorW * 0.5 + 0.72, doorBaseY + 1.62, R + 0.85);
    cg.add(barkGlow);

    // 3. Conformal Cozy Wooden Interior Floor + Rose-Gold Rug (follows terrain height cleanly)
    const floorGeo = this.track(new THREE.PlaneGeometry(7.9, 7.9, 10, 10));
    floorGeo.rotateX(-Math.PI / 2);
    const fPos = floorGeo.attributes.position;
    for (let i = 0; i < fPos.count; i++) {
      let fx = fPos.getX(i);
      let fz = fPos.getZ(i);
      const r = Math.hypot(fx, fz);
      if (r > 3.92) {
        fx = (fx / r) * 3.92;
        fz = (fz / r) * 3.92;
      }
      fPos.setXYZ(i, fx, localYOffset(fx, fz) + 0.035, fz);
    }
    floorGeo.computeVertexNormals();
    const floorMesh = new THREE.Mesh(floorGeo, interiorWoodMat);
    floorMesh.receiveShadow = true;
    cg.add(floorMesh);

    const rugGeo = this.track(new THREE.PlaneGeometry(4.6, 4.6, 8, 8));
    rugGeo.rotateX(-Math.PI / 2);
    const rPos = rugGeo.attributes.position;
    for (let i = 0; i < rPos.count; i++) {
      let rx = rPos.getX(i);
      let rz = rPos.getZ(i);
      const r = Math.hypot(rx, rz);
      if (r > 2.28) {
        rx = (rx / r) * 2.28;
        rz = (rz / r) * 2.28;
      }
      rPos.setXYZ(i, rx, localYOffset(rx, rz) + 0.06, rz);
    }
    rugGeo.computeVertexNormals();
    const rugMat = this.track(new THREE.MeshStandardMaterial({
      map: this.textures.clothMap,
      color: '#a8446b',
      emissive: '#4d162c',
      emissiveIntensity: 0.35,
      roughness: 0.86,
    }));
    const rugMesh = new THREE.Mesh(rugGeo, rugMat);
    rugMesh.receiveShadow = true;
    cg.add(rugMesh);

    // 4. Scattered Rose Petals across the interior floor & entrance threshold
    const petalGeo = this.track(new THREE.CircleGeometry(0.11, 5));
    petalGeo.scale(1.35, 0.8, 1);
    const petalColors = ['#ff5f94', '#ff8fb8', '#ffd4a3', '#e83e77', '#ffb5cf'];
    const petalMats = petalColors.map((col) =>
      this.track(new THREE.MeshStandardMaterial({
        color: col,
        emissive: col,
        emissiveIntensity: 0.48,
        roughness: 0.45,
        side: THREE.DoubleSide,
      }))
    );
    for (let i = 0; i < 56; i++) {
      let px, pz;
      if (i < 12) {
        // Trail leading through the doorway
        px = (hash2D(i, 31, this.world.seed) - 0.5) * 1.9;
        pz = 1.6 + hash2D(i, 47, this.world.seed) * 3.1;
      } else {
        const a = hash2D(i, 17, this.world.seed) * Math.PI * 2;
        const rad = 0.4 + Math.sqrt(hash2D(i, 29, this.world.seed)) * 3.15;
        px = Math.cos(a) * rad;
        pz = Math.sin(a) * rad;
      }
      const py = localYOffset(px, pz) + 0.08;
      const petal = new THREE.Mesh(petalGeo, petalMats[i % petalMats.length]);
      petal.position.set(px, py, pz);
      petal.rotation.set(
        -Math.PI * 0.48 + (hash2D(i, 59, this.world.seed) - 0.5) * 0.25,
        hash2D(i, 61, this.world.seed) * Math.PI * 2,
        0
      );
      petal.scale.setScalar(0.8 + hash2D(i, 73, this.world.seed) * 0.7);
      cg.add(petal);
    }

    // 5. "I Love You Shruti" Glowing Wooden Board directly facing the entrance (+Z)
    const boardZ = -3.02;
    const boardBaseY = localYOffset(0, boardZ);
    // Ornate carved wooden easel posts & frame
    addPart(-1.35, boardBaseY + 1.25, boardZ - 0.08, 0.16, 2.55, 0.16, interiorWoodMat);
    addPart(1.35, boardBaseY + 1.25, boardZ - 0.08, 0.16, 2.55, 0.16, interiorWoodMat);
    addPart(0, boardBaseY + 1.72, boardZ - 0.06, 3.24, 1.68, 0.12, interiorWoodMat);
    addPart(0, boardBaseY + 2.58, boardZ - 0.04, 3.36, 0.12, 0.16, roseGoldMat);
    addPart(0, boardBaseY + 0.86, boardZ - 0.04, 3.36, 0.12, 0.16, roseGoldMat);

    const boardTex = createLoveBoardTextures();
    this.track(boardTex.map);
    this.track(boardTex.emissiveMap);
    const boardFaceMat = this.track(new THREE.MeshStandardMaterial({
      map: boardTex.map,
      emissive: '#ffffff',
      emissiveMap: boardTex.emissiveMap,
      emissiveIntensity: 1.2,
      roughness: 0.42,
    }));
    const boardFace = new THREE.Mesh(this.track(new THREE.PlaneGeometry(3.06, 1.53)), boardFaceMat);
    boardFace.position.set(0, boardBaseY + 1.72, boardZ + 0.015);
    cg.add(boardFace);

    // 6. Soft Golden-Rose Ambient Interior Lighting + Floating Candles
    const roomLight = new THREE.PointLight('#ff9c78', 3.4, 12.5, 1.35);
    roomLight.position.set(0, 2.85, 0.2);
    cg.add(roomLight);
    this.treeInteriorLights.push({ light: roomLight, baseIntensity: 3.4, phase: 0.3 });

    const boardLight = new THREE.PointLight('#ffd08e', 2.6, 8.0, 1.4);
    boardLight.position.set(0, boardBaseY + 2.45, boardZ + 1.25);
    cg.add(boardLight);
    this.treeInteriorLights.push({ light: boardLight, baseIntensity: 2.6, phase: 1.9 });

    const waxGeo = this.track(new THREE.CylinderGeometry(0.055, 0.062, 0.32, 7));
    const waxMat = this.track(new THREE.MeshStandardMaterial({
      color: '#fff4df',
      emissive: '#ffcf91',
      emissiveIntensity: 0.35,
      roughness: 0.65,
    }));
    const flameGeo = this.track(new THREE.OctahedronGeometry(0.052, 0));
    flameGeo.scale(0.65, 1.55, 0.65);
    const flameMat = this.track(new THREE.MeshBasicMaterial({ color: '#ffe588' }));
    const haloGeo = this.track(new THREE.SphereGeometry(0.16, 8, 8));
    const haloMat = this.track(new THREE.MeshBasicMaterial({
      color: '#ffaa5e',
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    }));

    const candleSpots = [
      { x: -1.9, y: 1.95, z: -2.5 },
      { x: 1.9, y: 1.95, z: -2.5 },
      { x: -2.95, y: 2.35, z: -1.4 },
      { x: 2.95, y: 2.35, z: -1.4 },
      { x: -3.1, y: 1.85, z: 0.1 },
      { x: 3.1, y: 1.85, z: 0.1 },
      { x: -2.75, y: 2.55, z: 1.6 },
      { x: 2.75, y: 2.55, z: 1.6 },
      { x: -1.75, y: 2.85, z: 2.65 },
      { x: 1.75, y: 2.85, z: 2.65 },
      { x: -0.95, y: 3.35, z: -1.65 },
      { x: 0.95, y: 3.35, z: -1.65 },
      { x: -1.1, y: 3.2, z: 0.55 },
      { x: 1.1, y: 3.2, z: 0.55 },
    ];
    for (let i = 0; i < candleSpots.length; i++) {
      const cs = candleSpots[i];
      const candleGrp = new THREE.Group();
      const baseY = localYOffset(cs.x, cs.z) + cs.y;
      candleGrp.position.set(cs.x, baseY, cs.z);

      const wax = new THREE.Mesh(waxGeo, waxMat);
      const flame = new THREE.Mesh(flameGeo, flameMat);
      flame.position.y = 0.23;
      const halo = new THREE.Mesh(haloGeo, haloMat);
      halo.position.y = 0.23;
      candleGrp.add(wax, flame, halo);
      cg.add(candleGrp);

      this.treeCandles.push({
        group: candleGrp,
        flame,
        halo,
        baseY,
        phase: i * 0.9 + hash2D(i, 101, this.world.seed) * 3.0,
      });
    }

    // 7. Ancient Hollowed Ceiling, Twisted Boughs & Lush Blossom Canopy
    // Interior timber ceiling ring so looking up inside feels like a cozy hollowed trunk
    const roofRimMat = this.track(new THREE.MeshStandardMaterial({
      map: this.textures.barkMap,
      color: '#4e3524',
      roughness: 0.9,
      side: THREE.DoubleSide,
    }));
    const ceilingCone = new THREE.Mesh(this.track(new THREE.ConeGeometry(4.85, 2.2, 8)), roofRimMat);
    ceilingCone.position.set(0, wallH + 0.9, 0);
    ceilingCone.castShadow = true;
    ceilingCone.receiveShadow = true;
    cg.add(ceilingCone);

    // Gnarled upper limbs radiating from trunk crown
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.25;
      const limb = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.22, 0.44, 3.8, 6)), darkBarkMat);
      limb.position.set(Math.cos(a) * 2.5, wallH + 1.85, Math.sin(a) * 2.5);
      limb.rotation.y = -a;
      limb.rotation.z = -0.78;
      limb.castShadow = true;
      cg.add(limb);
    }

    // Multi-cluster lush ancient foliage + rose-blossom canopy
    const emeraldLeafMat = this.track(new THREE.MeshStandardMaterial({
      map: this.textures.foliageMap,
      color: '#5fa04a',
      roughness: 0.8,
    }));
    const blossomMat = this.track(new THREE.MeshStandardMaterial({
      map: this.textures.foliageMap,
      color: '#f7a3c4',
      emissive: '#b8426f',
      emissiveIntensity: 0.28,
      roughness: 0.72,
    }));
    const crownClusters = [
      { x: 0, y: wallH + 4.3, z: 0, r: 4.1, blossom: false },
      { x: -2.8, y: wallH + 3.0, z: 1.6, r: 2.85, blossom: true },
      { x: 2.9, y: wallH + 3.1, z: 1.5, r: 2.75, blossom: false },
      { x: -2.4, y: wallH + 3.2, z: -2.2, r: 2.9, blossom: false },
      { x: 2.5, y: wallH + 3.0, z: -2.1, r: 2.8, blossom: true },
      { x: 0, y: wallH + 3.4, z: 3.1, r: 2.55, blossom: true },
      { x: 0, y: wallH + 3.5, z: -3.0, r: 2.65, blossom: false },
      { x: 0.3, y: wallH + 5.7, z: -0.2, r: 2.6, blossom: true },
    ];
    for (const cl of crownClusters) {
      const m = new THREE.Mesh(this.track(new THREE.IcosahedronGeometry(cl.r, 1)), cl.blossom ? blossomMat : emeraldLeafMat);
      m.position.set(cl.x, cl.y, cl.z);
      m.castShadow = true;
      m.receiveShadow = true;
      cg.add(m);
    }

    // 8. Gently drifting glowing rose petals falling from the canopy
    const canopyPetalMat = this.track(new THREE.MeshBasicMaterial({
      color: '#ff9ec4',
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
    }));
    for (let i = 0; i < 28; i++) {
      const pm = new THREE.Mesh(petalGeo, canopyPetalMat);
      const a = hash2D(i, 121, this.world.seed) * Math.PI * 2;
      const rad = 1.2 + hash2D(i, 137, this.world.seed) * 4.6;
      const lx = Math.cos(a) * rad;
      const lz = Math.sin(a) * rad;
      const startY = wallH + 1.8 + hash2D(i, 149, this.world.seed) * 4.2;
      pm.position.set(lx, startY, lz);
      pm.scale.setScalar(1.1 + hash2D(i, 163, this.world.seed) * 0.7);
      cg.add(pm);
      this.treeCanopyPetals.push({
        mesh: pm,
        baseX: lx,
        baseZ: lz,
        topY: wallH + 4.8,
        minY: localYOffset(lx, lz) + 0.25,
        speed: 0.55 + hash2D(i, 179, this.world.seed) * 0.45,
        phase: hash2D(i, 191, this.world.seed) * 12.0,
      });
    }

    this.group.add(cg);
  }

  buildInstancedTrees() {
    const trees = this.world.trees;
    if (trees.length === 0) return;

    // Tapered trunk + 2 upper limbs merged into one geometry
    const trunkMain = new THREE.CylinderGeometry(0.24, 0.46, 3.8, 7);
    trunkMain.translate(0, 1.9, 0);
    const branchA = new THREE.CylinderGeometry(0.11, 0.18, 1.8, 5);
    branchA.rotateZ(0.55);
    branchA.translate(-0.65, 3.3, 0.1);
    const branchB = new THREE.CylinderGeometry(0.1, 0.17, 1.7, 5);
    branchB.rotateZ(-0.5);
    branchB.rotateY(1.2);
    branchB.translate(0.55, 3.2, -0.35);

    const trunkGeo = this.track(mergeGeometriesSimple([trunkMain, branchA, branchB]));
    const trunkMat = this.track(new THREE.MeshStandardMaterial({
      map: this.textures.barkMap,
      roughness: 0.92,
    }));

    // Multi-cluster leafy crown merged into one rich silhouette
    const c1 = new THREE.IcosahedronGeometry(2.05, 1);
    c1.translate(0, 4.9, 0);
    const c2 = new THREE.IcosahedronGeometry(1.45, 1);
    c2.translate(-1.15, 4.1, 0.55);
    const c3 = new THREE.IcosahedronGeometry(1.4, 1);
    c3.translate(1.1, 4.2, -0.5);
    const c4 = new THREE.IcosahedronGeometry(1.25, 1);
    c4.translate(0.1, 6.2, 0.15);

    const canopyGeo = this.track(mergeGeometriesSimple([c1, c2, c3, c4]));
    const canopyMat = this.track(new THREE.MeshStandardMaterial({
      map: this.textures.foliageMap,
      roughness: 0.82,
    }));

    this.treeTrunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, trees.length);
    this.treeCanopyMesh = new THREE.InstancedMesh(canopyGeo, canopyMat, trees.length);
    this.treeTrunkMesh.castShadow = true;
    this.treeTrunkMesh.receiveShadow = true;
    this.treeCanopyMesh.castShadow = true;
    this.treeCanopyMesh.receiveShadow = true;

    const dummy = new THREE.Object3D();
    const tint = new THREE.Color();

    for (let i = 0; i < trees.length; i++) {
      const t = trees[i];
      dummy.position.set(t.x, t.y - 0.15, t.z);
      dummy.rotation.set(0, t.rotY, 0);
      dummy.scale.setScalar(t.scale);
      dummy.updateMatrix();

      this.treeTrunkMesh.setMatrixAt(i, dummy.matrix);
      this.treeCanopyMesh.setMatrixAt(i, dummy.matrix);

      // Sunlit afternoon foliage hues (emerald, warm olive, sunlit spring green)
      tint.setHSL(0.28 - t.variant * 0.035, 0.45, 0.58 + t.variant * 0.06);
      this.treeCanopyMesh.setColorAt(i, tint);

      this.propMatrices.set(t.id, {
        kind: 'tree',
        index: i,
        matrix: dummy.matrix.clone(),
      });
    }

    this.group.add(this.treeTrunkMesh);
    this.group.add(this.treeCanopyMesh);
  }

  buildInstancedRocks() {
    const rocks = this.world.rocks;
    if (rocks.length === 0) return;

    const r1 = new THREE.DodecahedronGeometry(1.0, 1);
    const r2 = new THREE.DodecahedronGeometry(0.55, 0);
    r2.translate(0.65, -0.25, 0.35);
    const rockGeo = this.track(mergeGeometriesSimple([r1, r2]));
    const rockMat = this.track(new THREE.MeshStandardMaterial({
      map: this.textures.stoneMap,
      bumpMap: this.textures.stoneBump,
      bumpScale: 0.25,
      color: '#b4b2aa',
      roughness: 0.88,
      flatShading: true,
    }));

    this.rockMesh = new THREE.InstancedMesh(rockGeo, rockMat, rocks.length);
    this.rockMesh.castShadow = true;
    this.rockMesh.receiveShadow = true;

    const dummy = new THREE.Object3D();
    const tint = new THREE.Color();

    for (let i = 0; i < rocks.length; i++) {
      const r = rocks[i];
      dummy.position.set(r.x, r.y + r.height * 0.28, r.z);
      dummy.rotation.set(r.variant * 0.28, r.rotY, r.variant * 0.18);
      dummy.scale.set(r.radius, r.height * 0.7, r.radius * 0.9);
      dummy.updateMatrix();

      this.rockMesh.setMatrixAt(i, dummy.matrix);
      tint.setHSL(0.1, 0.08, 0.72 + (r.variant % 3) * 0.07);
      this.rockMesh.setColorAt(i, tint);

      this.propMatrices.set(r.id, {
        kind: 'rock',
        index: i,
        matrix: dummy.matrix.clone(),
      });
    }

    this.group.add(this.rockMesh);
  }

  setPropDestroyed(propId, destroyed) {
    const entry = this.propMatrices.get(propId);
    if (!entry) return;

    const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
    const mat = destroyed ? zeroMat : entry.matrix;

    if (entry.kind === 'tree') {
      this.treeTrunkMesh.setMatrixAt(entry.index, mat);
      this.treeCanopyMesh.setMatrixAt(entry.index, mat);
      this.treeTrunkMesh.instanceMatrix.needsUpdate = true;
      this.treeCanopyMesh.instanceMatrix.needsUpdate = true;
    } else if (entry.kind === 'rock') {
      this.rockMesh.setMatrixAt(entry.index, mat);
      this.rockMesh.instanceMatrix.needsUpdate = true;
    }
  }

  initGrassSystem() {
    // 3-blade curved grass tuft geometry for lush meadow volume
    const positions = new Float32Array([
      // Center tall blade
      -0.07, 0.0, 0.0,
       0.07, 0.0, 0.0,
      -0.04, 0.45, 0.03,
       0.04, 0.45, 0.03,
       0.0, 0.92, 0.09,
      // Side angled blade left
      -0.12, 0.0, 0.04,
      -0.02, 0.0, 0.06,
      -0.18, 0.62, 0.14,
      // Side angled blade right
       0.02, 0.0, -0.04,
       0.12, 0.0, -0.02,
       0.18, 0.58, -0.12,
    ]);
    const uvs = new Float32Array([
      0, 0,  1, 0,  0, 0.5,  1, 0.5,  0.5, 1.0,
      0, 0,  1, 0,  0.5, 0.85,
      0, 0,  1, 0,  0.5, 0.85,
    ]);
    const indices = [0, 1, 2, 1, 3, 2, 2, 3, 4, 5, 6, 7, 8, 9, 10];

    this.bladeGeo = this.track(new THREE.BufferGeometry());
    this.bladeGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.bladeGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    this.bladeGeo.setIndex(indices);
    this.bladeGeo.computeVertexNormals();

    const halfSpan = (CONFIG.gloam.gridDim * CONFIG.gloam.cellSize) * 0.5;
    this.grassMat = this.track(new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uGloamTex: { value: this.gloamTex },
        uGridHalfSpan: { value: halfSpan },
        uFogColor: { value: new THREE.Color('#c7dff0') },
        uFogNear: { value: CONFIG.world.fogNear },
        uFogFar: { value: CONFIG.world.fogFar },
        uProposalCelebrate: { value: 0 },
      },
      vertexShader: `
        uniform float uTime;
        uniform sampler2D uGloamTex;
        uniform float uGridHalfSpan;
        varying float vHeightT;
        varying float vGloamRaw;
        varying float vCamDist;
        varying float vFlower;

        void main() {
          vHeightT = uv.y;
          vec4 worldPos = vec4(position, 1.0);
          #ifdef USE_INSTANCING
            worldPos = instanceMatrix * worldPos;
          #endif

          vFlower = fract(sin(dot(floor(worldPos.xz * 2.0), vec2(12.9898, 78.233))) * 43758.5453);

          vec2 gUv = (worldPos.xz + uGridHalfSpan) / (uGridHalfSpan * 2.0);
          vGloamRaw = texture2D(uGloamTex, clamp(gUv, 0.0, 1.0)).r;

          float scorch = 1.0 - smoothstep(0.0, 0.006, vGloamRaw);
          worldPos.y -= scorch * 0.42 * vHeightT;

          float sway = sin(uTime * 2.3 + worldPos.x * 0.28 + worldPos.z * 0.21)
                     + cos(uTime * 1.5 + worldPos.z * 0.35) * 0.5;
          float bend = vHeightT * vHeightT * (1.0 - scorch * 0.7);
          worldPos.x += sway * 0.13 * bend;
          worldPos.z += sway * 0.08 * bend;

          vec4 mvPos = viewMatrix * worldPos;
          vCamDist = -mvPos.z;
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uFogColor;
        uniform float uFogNear;
        uniform float uFogFar;
        uniform float uProposalCelebrate;
        varying float vHeightT;
        varying float vGloamRaw;
        varying float vCamDist;
        varying float vFlower;

        void main() {
          float scorch = 1.0 - smoothstep(0.0, 0.006, vGloamRaw);
          float depleted = (1.0 - smoothstep(0.006, 0.015, vGloamRaw)) * (1.0 - scorch);
          float glow = smoothstep(0.015, 1.0, vGloamRaw);

          // Sunlit afternoon meadow greens
          vec3 baseCol = vec3(0.18, 0.34, 0.15);
          vec3 tipCol = vec3(0.49, 0.72, 0.25);

          // Occasional wildflower tips (buttercup yellow / soft sky lavender)
          if (vFlower > 0.93 && vHeightT > 0.78) {
            tipCol = vFlower > 0.965 ? vec3(0.98, 0.85, 0.32) : vec3(0.84, 0.74, 0.98);
          }

          // Gloam bioluminescent teal shimmer at tips (stronger around Wells)
          float pulse = 0.88 + 0.12 * sin(uTime * 2.8);
          vec3 gloamCol = mix(vec3(0.32, 0.86, 0.72), vec3(0.42, 0.98, 0.86), glow);
          tipCol = mix(tipCol, gloamCol * pulse, clamp(glow * 0.85, 0.0, 0.9));

          // Depleted grass looks dry olive
          tipCol = mix(tipCol, vec3(0.46, 0.48, 0.28), depleted * 0.85);

          vec3 col = mix(baseCol, tipCol, vHeightT);
          vec3 scorchCol = mix(vec3(0.08, 0.06, 0.05), vec3(0.20, 0.10, 0.07), vHeightT);
          col = mix(col, scorchCol, scorch);

          // Celebratory pink-and-gold meadow luminescence on Proposal Accept
          vec3 celebrateCol = mix(vec3(0.95, 0.48, 0.68), vec3(1.0, 0.84, 0.46), vHeightT);
          col = mix(col, celebrateCol * (0.9 + 0.18 * sin(uTime * 3.8 + vFlower * 6.0)), uProposalCelebrate * (0.55 + 0.45 * vHeightT));

          float fogFactor = smoothstep(uFogNear, uFogFar, vCamDist);
          col = mix(col, uFogColor, fogFactor);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    }));

    const bladesPerChunk = this.isMobile ? 1050 : CONFIG.render.bladesPerChunk;
    this.bladesPerChunk = bladesPerChunk;
    for (let i = 0; i < 25; i++) {
      const mesh = new THREE.InstancedMesh(this.bladeGeo, this.grassMat, bladesPerChunk);
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.group.add(mesh);
      this.grassPool.push(mesh);
    }

    // Floating sunlit meadow pollen / gloam motes (1 draw call)
    const moteCount = this.isMobile ? 90 : 180;
    const motePos = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      motePos[i * 3] = (hash2D(i, 1, this.world.seed) - 0.5) * 60;
      motePos[i * 3 + 1] = 0.6 + hash2D(i, 2, this.world.seed) * 6.5;
      motePos[i * 3 + 2] = (hash2D(i, 3, this.world.seed) - 0.5) * 60;
    }
    const moteGeo = this.track(new THREE.BufferGeometry());
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
    const moteMat = this.track(new THREE.PointsMaterial({
      color: '#fff4b8',
      size: 0.22,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    }));
    this.pollenPoints = new THREE.Points(moteGeo, moteMat);
    this.group.add(this.pollenPoints);
  }

  populateGrassChunk(mesh, cx, cz) {
    const chunkSize = CONFIG.render.grassChunkSize;
    const count = this.bladesPerChunk;
    const minX = cx * chunkSize;
    const minZ = cz * chunkSize;
    const dummy = new THREE.Object3D();
    const halfWorld = getWorldBounds(this.world.mode || 'pvp').halfSize + 6;
    let placed = 0;

    for (let i = 0; i < count; i++) {
      const rx = hash2D(cx * 97 + i, cz * 53 + i * 3, this.world.seed);
      const rz = hash2D(cx * 41 + i * 7, cz * 89 + i, this.world.seed + 19);
      const wx = minX + rx * chunkSize;
      const wz = minZ + rz * chunkSize;

      if (Math.abs(wx) > halfWorld || Math.abs(wz) > halfWorld) continue;
      if (this.world.mode === 'knockback' && Math.hypot(wx, wz) > CONFIG.knockback.plateauRadius - 1.2) continue;

      const wy = getTerrainHeight(wx, wz, this.world.seed, this.world.mode || 'pvp');
      const rot = hash2D(i, cx + cz * 31, this.world.seed + 71) * Math.PI * 2;
      const hScale = 0.7 + hash2D(cx + i, cz - i, this.world.seed + 109) * 0.75;

      dummy.position.set(wx, wy - 0.04, wz);
      dummy.rotation.set(0, rot, 0);
      dummy.scale.set(1.05, hScale, 1.05);
      dummy.updateMatrix();
      mesh.setMatrixAt(placed++, dummy.matrix);
    }

    mesh.count = placed;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.visible = placed > 0;
  }

  setProposalAtmosphere(celebrateMix, twilightFogColor = null) {
    this.proposalCelebrate = celebrateMix;
    if (this.terrainShader && this.terrainShader.uniforms.uProposalCelebrate) {
      this.terrainShader.uniforms.uProposalCelebrate.value = celebrateMix;
    }
    if (this.grassMat) {
      this.grassMat.uniforms.uProposalCelebrate.value = celebrateMix;
      if (twilightFogColor) {
        this.grassMat.uniforms.uFogColor.value.copy(twilightFogColor);
      }
    }
  }

  setKnockbackRingRadius(radius) {
    if (this.arenaRingMesh && Number.isFinite(radius)) {
      this.arenaRingMesh.scale.set(radius, 1, radius);
    }
  }

  update(time, camPos) {
    const dt = this.lastUpdateTime ? Math.max(0.001, Math.min(0.1, time - this.lastUpdateTime)) : 0.016;
    this.lastUpdateTime = time;

    if (this.grassMat) {
      this.grassMat.uniforms.uTime.value = time;
    }
    if (this.pollenPoints) {
      this.pollenPoints.position.set(
        camPos.x + Math.sin(time * 0.4) * 1.2,
        getTerrainHeight(camPos.x, camPos.z, this.world.seed, this.world.mode || 'pvp') + Math.sin(time * 0.7) * 0.3,
        camPos.z + Math.cos(time * 0.35) * 1.2
      );
    }

    for (let i = 0; i < this.wellSigils.length; i++) {
      this.wellSigils[i].rotation.z = time * 0.25 * (i % 2 === 0 ? 1 : -1);
    }
    for (const c of this.wellCrystals) {
      c.mesh.position.y = c.baseY + Math.sin(time * 2.1 + c.phase) * 0.24;
      c.mesh.rotation.y = time * 1.1 + c.phase;
    }

    // Tree-Cottage floating candles, golden-rose glow, & drifting canopy rose petals
    for (const cd of this.treeCandles) {
      cd.group.position.y = cd.baseY + Math.sin(time * 1.45 + cd.phase) * 0.085;
      const flicker = 0.92 + Math.sin(time * 9.0 + cd.phase * 2.3) * 0.1 + Math.cos(time * 14.3 + cd.phase) * 0.06;
      cd.flame.scale.set(flicker, 0.95 + flicker * 0.14, flicker);
      cd.halo.scale.setScalar(0.9 + flicker * 0.18);
    }
    for (const il of this.treeInteriorLights) {
      il.light.intensity = il.baseIntensity * (0.94 + Math.sin(time * 4.2 + il.phase) * 0.06);
    }
    for (const cp of this.treeCanopyPetals) {
      cp.mesh.position.y -= cp.speed * dt;
      if (cp.mesh.position.y < cp.minY) {
        cp.mesh.position.y = cp.topY;
      }
      cp.mesh.position.x = cp.baseX + Math.sin(time * 0.9 + cp.phase) * 0.55;
      cp.mesh.position.z = cp.baseZ + Math.cos(time * 0.75 + cp.phase) * 0.55;
      cp.mesh.rotation.set(time * 1.1 + cp.phase, time * 0.8 + cp.phase, time * 1.3);
    }

    const cs = CONFIG.render.grassChunkSize;
    const ccx = Math.floor(camPos.x / cs);
    const ccz = Math.floor(camPos.z / cs);
    if (ccx !== this.lastCamChunkX || ccz !== this.lastCamChunkZ) {
      this.lastCamChunkX = ccx;
      this.lastCamChunkZ = ccz;

      const needed = new Set();
      for (let dz = -2; dz <= 2; dz++) {
        for (let dx = -2; dx <= 2; dx++) {
          needed.add(`${ccx + dx},${ccz + dz}`);
        }
      }

      const freeMeshes = [];
      for (const [key, mesh] of this.grassChunks.entries()) {
        if (!needed.has(key)) {
          this.grassChunks.delete(key);
          mesh.visible = false;
          freeMeshes.push(mesh);
        }
      }
      for (const mesh of this.grassPool) {
        if (!mesh.visible && !freeMeshes.includes(mesh)) {
          freeMeshes.push(mesh);
        }
      }

      for (const key of needed) {
        if (!this.grassChunks.has(key) && freeMeshes.length > 0) {
          const [kx, kz] = key.split(',').map(Number);
          const mesh = freeMeshes.pop();
          this.populateGrassChunk(mesh, kx, kz);
          this.grassChunks.set(key, mesh);
        }
      }
    }
  }

  applyFullGloam(base64) {
    const bin = atob(base64);
    for (let i = 0; i < this.gloamData.length && i < bin.length; i++) {
      this.gloamData[i] = bin.charCodeAt(i);
    }
    this.gloamTex.needsUpdate = true;
  }

  applyGloamDelta(pairs) {
    for (let i = 0; i < pairs.length; i += 2) {
      const idx = pairs[i];
      const val = pairs[i + 1];
      if (idx >= 0 && idx < this.gloamData.length) {
        this.gloamData[idx] = val;
      }
    }
    this.gloamTex.needsUpdate = true;
  }

  dispose() {
    this.scene.remove(this.group);
    this.gloamTex.dispose();
    for (const d of this.disposables) {
      if (d && typeof d.dispose === 'function') d.dispose();
    }
    this.disposables = [];
  }
}
