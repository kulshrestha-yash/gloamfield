// Procedural PBR texture & arcane sigil generator (zero external assets).
// Produces crisp tiled CanvasTextures for terrain, stone masonry, cottage plaster,
// terracotta roof shingles, wood, bark, foliage, woven cloth, and glowing spell circles.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return c;
}

function toTexture(canvas, repeatX = 1, repeatY = 1, srgb = true) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Deterministic fast PRNG for texture generation
function mkRng(seed = 1337) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createProceduralTextures(onProgress) {
  const pack = {};
  const report = (pct, label) => {
    if (onProgress) onProgress(pct, label);
  };

  // 1. Sunlit Meadow Turf + Soil Texture
  report(0.15, 'Weaving meadow turf...');
  {
    const size = 256;
    const c = makeCanvas(size);
    const ctx = c.getContext('2d');
    const bumpC = makeCanvas(size);
    const bCtx = bumpC.getContext('2d');
    const rand = mkRng(101);

    ctx.fillStyle = '#53863b';
    ctx.fillRect(0, 0, size, size);
    bCtx.fillStyle = '#7a7a7a';
    bCtx.fillRect(0, 0, size, size);

    // Organic clover & sunlit patches
    for (let i = 0; i < 650; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 3 + rand() * 14;
      const g = Math.floor(115 + rand() * 55);
      const red = Math.floor(68 + rand() * 44);
      const b = Math.floor(42 + rand() * 28);
      ctx.fillStyle = `rgba(${red},${g},${b},0.34)`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();

      const bv = Math.floor(95 + rand() * 90);
      bCtx.fillStyle = `rgba(${bv},${bv},${bv},0.35)`;
      bCtx.beginPath();
      bCtx.arc(x, y, r * 0.7, 0, Math.PI * 2);
      bCtx.fill();
    }

    // Crisp grass tufts
    for (let i = 0; i < 900; i++) {
      const x = rand() * size;
      const y = rand() * size;
      ctx.strokeStyle = rand() > 0.5 ? 'rgba(136,188,76,0.45)' : 'rgba(54,94,38,0.45)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (rand() - 0.5) * 5, y - 4 - rand() * 5);
      ctx.stroke();
    }

    pack.meadowMap = toTexture(c, 34, 34, true);
    pack.meadowBump = toTexture(bumpC, 34, 34, false);
  }

  // 2. Weathered Stone Masonry (Wells, Walls, Rocks, Stone Ward)
  report(0.32, 'Carving ancient stone...');
  {
    const size = 256;
    const c = makeCanvas(size);
    const ctx = c.getContext('2d');
    const bumpC = makeCanvas(size);
    const bCtx = bumpC.getContext('2d');
    const rand = mkRng(202);

    ctx.fillStyle = '#5c5852';
    ctx.fillRect(0, 0, size, size);
    bCtx.fillStyle = '#303030';
    bCtx.fillRect(0, 0, size, size);

    const rows = 6;
    const rowH = size / rows;
    for (let r = 0; r < rows; r++) {
      const cols = 4;
      const offset = (r % 2) * (size / cols / 2);
      for (let col = -1; col <= cols; col++) {
        const bx = col * (size / cols) + offset + 3;
        const by = r * rowH + 3;
        const bw = size / cols - 6;
        const bh = rowH - 6;
        const shade = Math.floor(118 + rand() * 44);
        const warm = Math.floor(shade + 8);
        ctx.fillStyle = `rgb(${warm}, ${shade + 3}, ${shade - 4})`;
        ctx.fillRect(bx, by, bw, bh);

        const bShade = Math.floor(175 + rand() * 60);
        bCtx.fillStyle = `rgb(${bShade}, ${bShade}, ${bShade})`;
        bCtx.fillRect(bx + 1, by + 1, bw - 2, bh - 2);
      }
    }

    // Weathering speckles & moss flecks
    for (let i = 0; i < 450; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const s = 1 + rand() * 3.5;
      ctx.fillStyle = rand() > 0.84 ? 'rgba(84,124,62,0.45)' : 'rgba(40,36,34,0.22)';
      ctx.fillRect(x, y, s, s);
    }

    pack.stoneMap = toTexture(c, 2, 2, true);
    pack.stoneBump = toTexture(bumpC, 2, 2, false);
  }

  // 3. Cottage Plaster + Timber Wood
  report(0.48, 'Building village cottages...');
  {
    const size = 256;
    const c = makeCanvas(size);
    const ctx = c.getContext('2d');
    const rand = mkRng(303);

    ctx.fillStyle = '#e7dac2';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 600; i++) {
      const v = Math.floor(205 + rand() * 35);
      ctx.fillStyle = `rgba(${v}, ${v - 14}, ${v - 34}, 0.35)`;
      ctx.beginPath();
      ctx.arc(rand() * size, rand() * size, 2 + rand() * 10, 0, Math.PI * 2);
      ctx.fill();
    }
    // Subtle plaster cracks
    ctx.strokeStyle = 'rgba(130, 112, 92, 0.32)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 16; i++) {
      let x = rand() * size;
      let y = rand() * size;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let s = 0; s < 5; s++) {
        x += (rand() - 0.5) * 26;
        y += (rand() - 0.5) * 26;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    pack.plasterMap = toTexture(c, 2, 2, true);

    // Timber Wood
    const wc = makeCanvas(size);
    const wCtx = wc.getContext('2d');
    wCtx.fillStyle = '#6c472c';
    wCtx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 2) {
      const shade = Math.floor(78 + rand() * 42);
      wCtx.fillStyle = `rgba(${shade + 28}, ${shade}, ${Math.floor(shade * 0.62)}, 0.45)`;
      wCtx.fillRect(0, y, size, 2);
    }
    pack.woodMap = toTexture(wc, 1, 2, true);
  }

  // 4. Terracotta Shingle Roof
  report(0.62, 'Laying cottage roofs...');
  {
    const size = 256;
    const c = makeCanvas(size);
    const ctx = c.getContext('2d');
    const bumpC = makeCanvas(size);
    const bCtx = bumpC.getContext('2d');
    const rand = mkRng(404);

    ctx.fillStyle = '#9e4731';
    ctx.fillRect(0, 0, size, size);
    bCtx.fillStyle = '#606060';
    bCtx.fillRect(0, 0, size, size);

    const rows = 8;
    const cols = 8;
    const rw = size / cols;
    const rh = size / rows;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * (rw * 0.5);
      for (let col = -1; col <= cols; col++) {
        const x = col * rw + off;
        const y = r * rh;
        const red = Math.floor(148 + rand() * 44);
        const green = Math.floor(64 + rand() * 26);
        const blue = Math.floor(42 + rand() * 18);
        ctx.fillStyle = `rgb(${red},${green},${blue})`;
        ctx.fillRect(x + 1, y + 1, rw - 2, rh - 3);
        ctx.fillStyle = 'rgba(40,14,10,0.38)';
        ctx.fillRect(x, y + rh - 3, rw, 3);

        const bv = Math.floor(155 + rand() * 75);
        bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
        bCtx.fillRect(x + 1, y + 1, rw - 2, rh - 3);
      }
    }

    pack.roofMap = toTexture(c, 3, 2, true);
    pack.roofBump = toTexture(bumpC, 3, 2, false);
  }

  // 5. Tree Bark & Foliage
  report(0.78, 'Growing sunlit groves...');
  {
    const size = 256;
    const c = makeCanvas(size);
    const ctx = c.getContext('2d');
    const rand = mkRng(505);

    ctx.fillStyle = '#5f432e';
    ctx.fillRect(0, 0, size, size);
    for (let x = 0; x < size; x += 3) {
      const v = Math.floor(62 + rand() * 46);
      ctx.fillStyle = `rgba(${v + 26}, ${v + 8}, ${v - 10}, 0.55)`;
      ctx.fillRect(x, 0, 2 + rand() * 2, size);
    }
    pack.barkMap = toTexture(c, 2, 2, true);

    const fc = makeCanvas(size);
    const fCtx = fc.getContext('2d');
    fCtx.fillStyle = '#477c38';
    fCtx.fillRect(0, 0, size, size);
    for (let i = 0; i < 420; i++) {
      const g = Math.floor(105 + rand() * 78);
      const r = Math.floor(54 + rand() * 52);
      const b = Math.floor(34 + rand() * 26);
      fCtx.fillStyle = `rgba(${r},${g},${b},0.6)`;
      fCtx.beginPath();
      fCtx.arc(rand() * size, rand() * size, 4 + rand() * 11, 0, Math.PI * 2);
      fCtx.fill();
    }
    pack.foliageMap = toTexture(fc, 2, 2, true);
  }

  // 6. Woven Cloth & Arcane Spell Sigil Ring (alpha)
  report(0.95, 'Inscribing spell sigils...');
  {
    const size = 256;
    const cc = makeCanvas(size);
    const cCtx = cc.getContext('2d');
    cCtx.fillStyle = '#ffffff';
    cCtx.fillRect(0, 0, size, size);
    cCtx.strokeStyle = 'rgba(0,0,0,0.12)';
    for (let i = 0; i < size; i += 4) {
      cCtx.beginPath();
      cCtx.moveTo(i, 0);
      cCtx.lineTo(i, size);
      cCtx.moveTo(0, i);
      cCtx.lineTo(size, i);
      cCtx.stroke();
    }
    pack.clothMap = toTexture(cc, 4, 4, true);

    // Crisp Arcane Magic Circle texture
    const sc = makeCanvas(size);
    const sCtx = sc.getContext('2d');
    const cx = size / 2;
    const cy = size / 2;
    sCtx.clearRect(0, 0, size, size);

    const grad = sCtx.createRadialGradient(cx, cy, 12, cx, cy, 120);
    grad.addColorStop(0, 'rgba(255,255,255,0.45)');
    grad.addColorStop(0.7, 'rgba(255,255,255,0.12)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    sCtx.fillStyle = grad;
    sCtx.beginPath();
    sCtx.arc(cx, cy, 120, 0, Math.PI * 2);
    sCtx.fill();

    sCtx.strokeStyle = 'rgba(255,255,255,0.95)';
    sCtx.lineWidth = 4;
    sCtx.beginPath();
    sCtx.arc(cx, cy, 108, 0, Math.PI * 2);
    sCtx.stroke();

    sCtx.lineWidth = 2.5;
    sCtx.beginPath();
    sCtx.arc(cx, cy, 86, 0, Math.PI * 2);
    sCtx.stroke();

    // Inner 6-pointed arcane star
    for (let rot = 0; rot < 2; rot++) {
      sCtx.beginPath();
      for (let i = 0; i <= 3; i++) {
        const a = (i / 3) * Math.PI * 2 + rot * (Math.PI / 3);
        const px = cx + Math.cos(a) * 84;
        const py = cy + Math.sin(a) * 84;
        if (i === 0) sCtx.moveTo(px, py);
        else sCtx.lineTo(px, py);
      }
      sCtx.stroke();
    }

    // Outer rune ticks
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      sCtx.beginPath();
      sCtx.moveTo(cx + Math.cos(a) * 90, cy + Math.sin(a) * 90);
      sCtx.lineTo(cx + Math.cos(a) * 104, cy + Math.sin(a) * 104);
      sCtx.stroke();
    }

    const sigilTex = new THREE.CanvasTexture(sc);
    sigilTex.colorSpace = THREE.SRGBColorSpace;
    sigilTex.needsUpdate = true;
    pack.sigilTex = sigilTex;
  }

  report(1.0, 'Meadow ready!');
  pack.models = {};
  return pack;
}

function normalizeModelOnGround(root, targetHeight) {
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);
  const maxDim = Math.max(0.001, size.y || size.x || size.z);
  const scale = targetHeight / maxDim;
  root.scale.setScalar(scale);
  root.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
  root.traverse((obj) => {
    if (obj.isMesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });
  const wrapper = new THREE.Group();
  wrapper.add(root);
  return wrapper;
}

export async function loadOnlineAssetPack(pack, onProgress) {
  const texLoader = new THREE.TextureLoader();
  const gltfLoader = new GLTFLoader();

  const loadTex = (url, repX, repY, srgb) =>
    new Promise((resolve) => {
      texLoader.load(
        url,
        (t) => {
          t.wrapS = THREE.RepeatWrapping;
          t.wrapT = THREE.RepeatWrapping;
          t.repeat.set(repX, repY);
          if (srgb) t.colorSpace = THREE.SRGBColorSpace;
          resolve(t);
        },
        undefined,
        () => resolve(null)
      );
    });

  const loadGltf = (url, targetHeight) =>
    new Promise((resolve) => {
      gltfLoader.load(
        url,
        (gltf) => resolve(normalizeModelOnGround(gltf.scene, targetHeight)),
        undefined,
        () => resolve(null)
      );
    });

  const work = (async () => {
    if (onProgress) onProgress(0.84, 'Loading PBR meadow & cobblestone packs...');
    const [mDiff, mNor, cDiff, cNor, flower, gazania, lantern] = await Promise.all([
      loadTex('/assets/textures/meadow_diff_1k.jpg', 34, 34, true),
      loadTex('/assets/textures/meadow_nor_1k.jpg', 34, 34, false),
      loadTex('/assets/textures/cobble_diff_1k.jpg', 10, 10, true),
      loadTex('/assets/textures/cobble_nor_1k.jpg', 10, 10, false),
      loadGltf('/assets/models/Flower.glb', 0.65),
      loadGltf('/assets/models/flower_gazania/flower_gazania_1k.gltf', 0.45),
      loadGltf('/assets/models/lantern/Lantern_01_1k.gltf', 0.72),
    ]);
    if (mDiff) pack.pbrMeadowDiff = mDiff;
    if (mNor) pack.pbrMeadowNor = mNor;
    if (cDiff) pack.pbrCobbleDiff = cDiff;
    if (cNor) pack.pbrCobbleNor = cNor;
    pack.models = { flower, gazania, lantern };
    if (onProgress) onProgress(1.0, 'Sunlit & Twilight packs ready!');
  })();

  // Non-blocking safety timeout on slow connections
  const timeout = new Promise((resolve) => setTimeout(resolve, 6000));
  await Promise.race([work, timeout]);
  return pack;
}

// Sculpted glowing 3D Proposal Rose (stem, leaves, calyx, spiral crimson/rose-gold petals)
export function createProposalRose() {
  const grp = new THREE.Group();

  const stemMat = new THREE.MeshStandardMaterial({ color: '#2b6b3a', roughness: 0.72 });
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.022, 0.52, 7), stemMat);
  stem.position.y = 0.25;
  grp.add(stem);

  const leafGeo = new THREE.ConeGeometry(0.055, 0.14, 5);
  leafGeo.scale(1.0, 1.0, 0.28);
  for (let i = 0; i < 2; i++) {
    const leaf = new THREE.Mesh(leafGeo, stemMat);
    leaf.position.set(i === 0 ? 0.05 : -0.05, 0.24 + i * 0.09, 0);
    leaf.rotation.z = i === 0 ? -0.95 : 0.95;
    leaf.rotation.x = 0.35;
    grp.add(leaf);
  }

  const petalMat = new THREE.MeshStandardMaterial({
    color: '#ff4f7d',
    emissive: '#ff6ba0',
    emissiveIntensity: 0.75,
    roughness: 0.28,
    side: THREE.DoubleSide,
  });
  const innerMat = new THREE.MeshStandardMaterial({
    color: '#ff96b8',
    emissive: '#ffd59e',
    emissiveIntensity: 1.05,
    roughness: 0.2,
    side: THREE.DoubleSide,
  });

  const head = new THREE.Group();
  head.position.y = 0.53;
  grp.add(head);

  const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.045, 0), innerMat);
  head.add(core);

  const petalGeo = new THREE.SphereGeometry(0.075, 7, 5, 0, Math.PI * 1.15, 0, Math.PI * 0.75);
  for (let ring = 0; ring < 2; ring++) {
    const count = ring === 0 ? 5 : 7;
    const radius = ring === 0 ? 0.042 : 0.075;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + ring * 0.4;
      const petal = new THREE.Mesh(petalGeo, ring === 0 ? innerMat : petalMat);
      petal.position.set(Math.cos(a) * radius, ring * 0.01 - 0.01, Math.sin(a) * radius);
      petal.rotation.y = -a + Math.PI * 0.5;
      petal.rotation.x = ring === 0 ? 0.28 : 0.58;
      petal.scale.set(0.95 + ring * 0.2, 1.1, 0.85);
      head.add(petal);
    }
  }

  const glow = new THREE.PointLight('#ff9ac2', 1.4, 5.5, 1.5);
  glow.position.y = 0.56;
  grp.add(glow);

  return grp;
}

// Carved gnarled bark plaque etched with glowing warm-gold "Y ♥ S"
export function createCarvedBarkTextures() {
  const w = 512;
  const h = 256;
  const colC = makeCanvas(w);
  colC.height = h;
  const ctx = colC.getContext('2d');

  const emC = makeCanvas(w);
  emC.height = h;
  const eCtx = emC.getContext('2d');

  // Rich gnarled bark backdrop
  ctx.fillStyle = '#4a3221';
  ctx.fillRect(0, 0, w, h);
  const rand = mkRng(808);
  for (let x = 0; x < w; x += 4) {
    const v = Math.floor(42 + rand() * 38);
    ctx.fillStyle = `rgba(${v + 26}, ${v + 8}, ${v - 8}, 0.55)`;
    ctx.fillRect(x, 0, 2 + rand() * 3, h);
  }
  // Subtle wood grain crevices
  ctx.strokeStyle = 'rgba(22, 12, 6, 0.5)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 28; i++) {
    const x = rand() * w;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.bezierCurveTo(x + (rand() - 0.5) * 20, h * 0.33, x + (rand() - 0.5) * 20, h * 0.66, x + (rand() - 0.5) * 14, h);
    ctx.stroke();
  }

  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, w, h);

  // Subtle carved heart outline framing "Y ♥ S"
  const drawEtch = (targetCtx, isEmissive) => {
    targetCtx.save();
    targetCtx.textAlign = 'center';
    targetCtx.textBaseline = 'middle';
    targetCtx.font = 'bold 88px Georgia, "Times New Roman", serif';

    if (isEmissive) {
      targetCtx.shadowColor = '#ffb84d';
      targetCtx.shadowBlur = 22;
      targetCtx.fillStyle = '#ffe28a';
      targetCtx.strokeStyle = '#ffae38';
      targetCtx.lineWidth = 3;
    } else {
      // Deeply carved bevel shadow
      targetCtx.fillStyle = '#241308';
      targetCtx.fillText('Y  ♥  S', w * 0.5 + 3, h * 0.53 + 3);
      targetCtx.fillStyle = '#ffd778';
      targetCtx.strokeStyle = '#9c5a18';
      targetCtx.lineWidth = 3;
    }
    targetCtx.strokeText('Y  ♥  S', w * 0.5, h * 0.53);
    targetCtx.fillText('Y  ♥  S', w * 0.5, h * 0.53);

    // Carved oval/heart flourish around etching
    targetCtx.beginPath();
    targetCtx.lineWidth = 3;
    targetCtx.strokeStyle = isEmissive ? 'rgba(255, 200, 95, 0.65)' : 'rgba(255, 195, 90, 0.55)';
    targetCtx.ellipse(w * 0.5, h * 0.52, 205, 86, 0, 0, Math.PI * 2);
    targetCtx.stroke();
    targetCtx.restore();
  };

  drawEtch(ctx, false);
  drawEtch(eCtx, true);

  const map = new THREE.CanvasTexture(colC);
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;

  const emissiveMap = new THREE.CanvasTexture(emC);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.needsUpdate = true;

  return { map, emissiveMap };
}

// Luminous wooden plaque reading "I Love You Shruti"
export function createLoveBoardTextures() {
  const w = 1024;
  const h = 512;
  const colC = makeCanvas(w);
  colC.height = h;
  const ctx = colC.getContext('2d');

  const emC = makeCanvas(w);
  emC.height = h;
  const eCtx = emC.getContext('2d');

  // Warm polished dark heartwood background
  const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.5, 40, w * 0.5, h * 0.5, w * 0.62);
  bgGrad.addColorStop(0, '#5a2b24');
  bgGrad.addColorStop(0.55, '#3b1c19');
  bgGrad.addColorStop(1, '#241012');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, w, h);

  const rand = mkRng(909);
  for (let y = 0; y < h; y += 3) {
    const alpha = 0.04 + rand() * 0.06;
    ctx.fillStyle = `rgba(255, 196, 150, ${alpha})`;
    ctx.fillRect(0, y, w, 1.5);
  }

  eCtx.fillStyle = '#080204';
  eCtx.fillRect(0, 0, w, h);
  const emGlow = eCtx.createRadialGradient(w * 0.5, h * 0.5, 30, w * 0.5, h * 0.5, w * 0.52);
  emGlow.addColorStop(0, 'rgba(95, 35, 42, 0.65)');
  emGlow.addColorStop(1, 'rgba(10, 2, 4, 0)');
  eCtx.fillStyle = emGlow;
  eCtx.fillRect(0, 0, w, h);

  const drawBoardArt = (targetCtx, isEmissive) => {
    targetCtx.save();

    // Ornate double rose-gold border
    targetCtx.strokeStyle = isEmissive ? '#ffb974' : '#f4bf7a';
    targetCtx.lineWidth = 8;
    targetCtx.strokeRect(26, 26, w - 52, h - 52);

    targetCtx.strokeStyle = isEmissive ? '#ff8cb8' : '#f28bb2';
    targetCtx.lineWidth = 3;
    targetCtx.strokeRect(42, 42, w - 84, h - 84);

    // Top decorative heart & sparkles
    targetCtx.textAlign = 'center';
    targetCtx.textBaseline = 'middle';
    targetCtx.font = '36px Georgia, serif';
    targetCtx.fillStyle = isEmissive ? '#ff8ebb' : '#ffa8ca';
    if (isEmissive) {
      targetCtx.shadowColor = '#ff72a8';
      targetCtx.shadowBlur = 18;
    }
    targetCtx.fillText('✦   ♥   ✦', w * 0.5, 108);

    // Main luminous inscription: "I Love You Shruti"
    targetCtx.font = 'bold 88px Georgia, "Palatino Linotype", "Times New Roman", serif';
    if (isEmissive) {
      targetCtx.shadowColor = '#ffbe78';
      targetCtx.shadowBlur = 28;
      targetCtx.fillStyle = '#fff1d6';
    } else {
      targetCtx.fillStyle = '#240b0e';
      targetCtx.fillText('I Love You Shruti', w * 0.5 + 3, h * 0.53 + 4);
      targetCtx.fillStyle = '#fff0d4';
    }
    targetCtx.fillText('I Love You Shruti', w * 0.5, h * 0.53);

    // Bottom flourish
    targetCtx.font = 'italic 32px Georgia, serif';
    targetCtx.fillStyle = isEmissive ? '#ffd4a3' : '#f5c794';
    if (isEmissive) {
      targetCtx.shadowColor = '#ff98be';
      targetCtx.shadowBlur = 14;
    }
    targetCtx.fillText('Forever & Always  •  Y ♥ S', w * 0.5, h - 102);
    targetCtx.restore();
  };

  drawBoardArt(ctx, false);
  drawBoardArt(eCtx, true);

  const map = new THREE.CanvasTexture(colC);
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;

  const emissiveMap = new THREE.CanvasTexture(emC);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.needsUpdate = true;

  return { map, emissiveMap };
}
