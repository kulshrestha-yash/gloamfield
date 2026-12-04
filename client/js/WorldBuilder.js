// Procedural 3D world builder for GLOAMFIELD (Afternoon sunlit edition).
// Uses ProceduralTextures for rich PBR surfaces, multi-part detailed cottages,
// sculpted branched trees, stone-masonry ruins/Wells, and lush sunlit grass + wildflowers.

import * as THREE from 'three';
import { CONFIG } from '/shared/config.js';
import { hash2D } from '/shared/rng.js';
import { getTerrainHeight } from '/shared/heightmap.js';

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

    this.buildTerrain();
    this.buildBoundaryMarkers();
    this.buildWells();
    this.buildWalls();
    this.buildCottages();
    this.buildInstancedTrees();
    this.buildInstancedRocks();
    this.initGrassSystem();
  }

  track(obj) {
    this.disposables.push(obj);
    return obj;
  }

  buildTerrain() {
    const size = CONFIG.world.size + 44;
    const segs = this.isMobile ? 120 : 160;
    const geo = this.track(new THREE.PlaneGeometry(size, size, segs, segs));
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const cMeadow = new THREE.Color('#70a84b');
    const cRidge = new THREE.Color('#86ad54');
    const cWell = new THREE.Color('#5fb89c');
    const tmp = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const y = getTerrainHeight(x, z, this.world.seed);
      pos.setY(i, y);

      const t = Math.min(1, Math.max(0, (y + 2) / 9));
      tmp.copy(cMeadow).lerp(cRidge, t);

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

    const mat = this.track(new THREE.MeshStandardMaterial({
      map: this.textures.meadowMap,
      bumpMap: this.textures.meadowBump,
      bumpScale: 0.14,
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.02,
    }));

    const halfSpan = (CONFIG.gloam.gridDim * CONFIG.gloam.cellSize) * 0.5;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uGloamTex = { value: this.gloamTex };
      shader.uniforms.uGridHalfSpan = { value: halfSpan };

      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nvarying vec2 vTerrainXZ;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\nvec4 wpT = modelMatrix * vec4(transformed, 1.0);\nvTerrainXZ = wpT.xz;`);

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>\nuniform sampler2D uGloamTex;\nuniform float uGridHalfSpan;\nvarying vec2 vTerrainXZ;`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           vec2 gUv = (vTerrainXZ + uGridHalfSpan) / (uGridHalfSpan * 2.0);
           float gRaw = texture2D(uGloamTex, clamp(gUv, 0.0, 1.0)).r;
           float scorch = 1.0 - smoothstep(0.0, 0.006, gRaw);
           float glow = smoothstep(0.01, 1.0, gRaw);
           diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.14, 0.11, 0.10), scorch * 0.85);
           diffuseColor.rgb += vec3(0.05, 0.22, 0.18) * glow * 0.55;`
        );
    };

    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  buildBoundaryMarkers() {
    const r = CONFIG.world.softBoundaryStart + 4;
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
      const y = getTerrainHeight(x, z, this.world.seed);
      m.makeTranslation(x, y + 1.3, z);
      inst.setMatrixAt(i, m);
    }
    this.group.add(inst);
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
    const halfWorld = CONFIG.world.halfSize + 6;
    let placed = 0;

    for (let i = 0; i < count; i++) {
      const rx = hash2D(cx * 97 + i, cz * 53 + i * 3, this.world.seed);
      const rz = hash2D(cx * 41 + i * 7, cz * 89 + i, this.world.seed + 19);
      const wx = minX + rx * chunkSize;
      const wz = minZ + rz * chunkSize;

      if (Math.abs(wx) > halfWorld || Math.abs(wz) > halfWorld) continue;

      const wy = getTerrainHeight(wx, wz, this.world.seed);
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

  update(time, camPos) {
    if (this.grassMat) {
      this.grassMat.uniforms.uTime.value = time;
    }
    if (this.pollenPoints) {
      this.pollenPoints.position.set(
        camPos.x + Math.sin(time * 0.4) * 1.2,
        getTerrainHeight(camPos.x, camPos.z, this.world.seed) + Math.sin(time * 0.7) * 0.3,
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
