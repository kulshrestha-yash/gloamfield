// Articulated Battle-Mage wizard character rig with rich skins:
// golden filigree robe trim, shoulder pauldrons, hip mana vial, split rune cloak,
// off-hand floating spell orb, crescent rune staff with dual orbiting rings,
// and spell-specific cast animations.

import * as THREE from 'three';
import { CONFIG } from '/shared/config.js';

export class PlayerMesh {
  constructor(scene, id, name, colorHex, isLocal = false, textures = null) {
    this.scene = scene;
    this.id = id;
    this.name = name;
    this.isLocal = isLocal;
    this.textures = textures;
    this.color = new THREE.Color(colorHex || '#e84a3c');

    this.disposables = [];
    this.root = new THREE.Group();
    this.bodyGroup = new THREE.Group();
    this.root.add(this.bodyGroup);

    this.castAnim = null;
    this.walkPhase = 0;

    this.buildWizard();
    this.scene.add(this.root);
  }

  track(obj) {
    this.disposables.push(obj);
    return obj;
  }

  buildWizard() {
    const clothMap = this.textures ? this.textures.clothMap : null;
    const woodMap = this.textures ? this.textures.woodMap : null;
    const sigilTex = this.textures ? this.textures.sigilTex : null;

    // Deep slate-indigo battle cloth + player's vibrant signature color + polished gold trim
    const robeMat = this.track(new THREE.MeshStandardMaterial({
      map: clothMap,
      color: '#252338',
      roughness: 0.72,
    }));
    const trimMat = this.track(new THREE.MeshStandardMaterial({
      map: clothMap,
      color: this.color,
      emissive: this.color,
      emissiveIntensity: 0.24,
      roughness: 0.52,
    }));
    const goldMat = this.track(new THREE.MeshStandardMaterial({
      color: '#f5c542',
      emissive: '#6e4c10',
      emissiveIntensity: 0.25,
      metalness: 0.72,
      roughness: 0.28,
    }));
    const faceMat = this.track(new THREE.MeshStandardMaterial({
      color: '#181422',
      roughness: 0.85,
    }));
    const woodMat = this.track(new THREE.MeshStandardMaterial({
      map: woodMap,
      color: '#6e472a',
      roughness: 0.78,
    }));

    // Pleated Battle Robe Skirt + Double Gold/Color Hem + Front Tabard
    const skirt = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.24, 0.46, 0.8, 10)), robeMat);
    skirt.position.y = 0.41;
    skirt.castShadow = true;
    this.bodyGroup.add(skirt);

    const hem = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.44, 0.48, 0.11, 10)), trimMat);
    hem.position.y = 0.06;
    this.bodyGroup.add(hem);

    const goldHem = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.42, 0.44, 0.04, 10)), goldMat);
    goldHem.position.y = 0.13;
    this.bodyGroup.add(goldHem);

    // Front battle tabard strip (-Z)
    const tabard = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.2, 0.68, 0.06)), trimMat);
    tabard.position.set(0, 0.42, -0.34);
    tabard.rotation.x = -0.22;
    this.bodyGroup.add(tabard);

    // Upper Torso + Ornate Belt + Hip Mana Vial
    this.torsoGroup = new THREE.Group();
    this.torsoGroup.position.y = 0.78;
    this.bodyGroup.add(this.torsoGroup);

    const torso = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.28, 0.24, 0.54, 10)), trimMat);
    torso.position.y = 0.23;
    torso.castShadow = true;
    this.torsoGroup.add(torso);

    const chestPlate = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.32, 0.24, 0.32)), robeMat);
    chestPlate.position.set(0, 0.3, -0.05);
    this.torsoGroup.add(chestPlate);

    const belt = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.26, 0.27, 0.1, 10)), faceMat);
    belt.position.y = 0.02;
    this.torsoGroup.add(belt);

    const buckle = new THREE.Mesh(this.track(new THREE.OctahedronGeometry(0.08, 0)), goldMat);
    buckle.position.set(0, 0.02, -0.26);
    this.torsoGroup.add(buckle);

    // Glowing hip mana potion flask
    const flaskMat = this.track(new THREE.MeshStandardMaterial({
      color: '#5ef2d6',
      emissive: '#22e6c8',
      emissiveIntensity: 0.9,
      roughness: 0.2,
    }));
    const flask = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.075, 8, 8)), flaskMat);
    flask.position.set(-0.27, -0.02, -0.08);
    this.torsoGroup.add(flask);

    // Armored Mantle & Gold-Trimmed Pauldrons
    const mantle = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.25, 0.4, 0.22, 10)), robeMat);
    mantle.position.y = 0.44;
    mantle.castShadow = true;
    this.torsoGroup.add(mantle);

    for (const sx of [-0.33, 0.33]) {
      const pauldron = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.14, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.6)), goldMat);
      pauldron.position.set(sx, 0.42, 0);
      pauldron.rotation.z = sx < 0 ? 0.35 : -0.35;
      pauldron.castShadow = true;
      this.torsoGroup.add(pauldron);
    }

    // Articulated Flowing Rune Cloak (+Z back)
    this.capeGroup = new THREE.Group();
    this.capeGroup.position.set(0, 0.46, 0.22);
    this.torsoGroup.add(this.capeGroup);

    const capePanel = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.58, 0.98, 0.045)), trimMat);
    capePanel.position.set(0, -0.48, 0.06);
    capePanel.rotation.x = 0.16;
    capePanel.castShadow = true;
    this.capeGroup.add(capePanel);

    const capeGoldTrim = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.12, 0.86, 0.055)), goldMat);
    capeGoldTrim.position.set(0, -0.46, 0.065);
    capeGoldTrim.rotation.x = 0.16;
    this.capeGroup.add(capeGoldTrim);

    // Head + Glowing Eyes + Rune-Crested Hat
    this.headGroup = new THREE.Group();
    this.headGroup.position.y = 0.7;
    this.torsoGroup.add(this.headGroup);

    const head = new THREE.Mesh(this.track(new THREE.IcosahedronGeometry(0.21, 1)), faceMat);
    head.castShadow = true;
    this.headGroup.add(head);

    const eyeMat = this.track(new THREE.MeshBasicMaterial({ color: '#9effef' }));
    for (const sx of [-0.075, 0.075]) {
      const eye = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.055, 0.032, 0.04)), eyeMat);
      eye.position.set(sx, 0.02, -0.19);
      this.headGroup.add(eye);
    }

    const brim = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.48, 0.5, 0.05, 12)), robeMat);
    brim.position.y = 0.15;
    brim.rotation.x = -0.08;
    brim.castShadow = true;
    this.headGroup.add(brim);

    const brimGold = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.48, 0.02, 6, 16)), goldMat);
    brimGold.rotation.x = Math.PI / 2 - 0.08;
    brimGold.position.y = 0.15;
    this.headGroup.add(brimGold);

    const band = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.24, 0.26, 0.09, 10)), trimMat);
    band.position.y = 0.21;
    this.headGroup.add(band);

    const hatGem = new THREE.Mesh(this.track(new THREE.OctahedronGeometry(0.065, 0)), goldMat);
    hatGem.position.set(0, 0.22, -0.26);
    this.headGroup.add(hatGem);

    const hatBase = new THREE.Mesh(this.track(new THREE.ConeGeometry(0.24, 0.42, 9)), robeMat);
    hatBase.position.set(0, 0.42, 0.02);
    hatBase.rotation.x = 0.18;
    hatBase.castShadow = true;
    this.headGroup.add(hatBase);

    const hatTip = new THREE.Mesh(this.track(new THREE.ConeGeometry(0.11, 0.36, 8)), robeMat);
    hatTip.position.set(0.05, 0.63, 0.14);
    hatTip.rotation.x = 0.58;
    hatTip.rotation.z = -0.24;
    this.headGroup.add(hatTip);

    // Left Arm + Floating Off-Hand Spell Sphere
    this.leftArm = new THREE.Group();
    this.leftArm.position.set(-0.36, 0.38, 0);
    this.torsoGroup.add(this.leftArm);

    const lSleeve = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.075, 0.12, 0.46, 7)), robeMat);
    lSleeve.position.y = -0.2;
    lSleeve.castShadow = true;
    this.leftArm.add(lSleeve);

    const lCuff = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.125, 0.125, 0.06, 7)), goldMat);
    lCuff.position.y = -0.4;
    this.leftArm.add(lCuff);

    const lHand = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.065, 6, 6)), faceMat);
    lHand.position.y = -0.46;
    this.leftArm.add(lHand);

    this.offhandMat = this.track(new THREE.MeshBasicMaterial({ color: this.color, transparent: true, opacity: 0.78 }));
    this.offhandOrb = new THREE.Mesh(this.track(new THREE.OctahedronGeometry(0.085, 0)), this.offhandMat);
    this.offhandOrb.position.set(-0.04, -0.56, -0.14);
    this.leftArm.add(this.offhandOrb);

    // Right Arm + Ornate Crescent Staff with Dual Orbiting Rings
    this.rightArm = new THREE.Group();
    this.rightArm.position.set(0.36, 0.38, -0.06);
    this.torsoGroup.add(this.rightArm);

    const rSleeve = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.075, 0.12, 0.46, 7)), robeMat);
    rSleeve.position.y = -0.2;
    rSleeve.castShadow = true;
    this.rightArm.add(rSleeve);

    const rCuff = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.125, 0.125, 0.06, 7)), goldMat);
    rCuff.position.y = -0.4;
    this.rightArm.add(rCuff);

    this.staffGroup = new THREE.Group();
    this.staffGroup.position.set(0.04, -0.38, -0.14);
    this.staffGroup.rotation.x = 0.24;
    this.rightArm.add(this.staffGroup);

    const shaft = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.032, 0.044, 1.76, 7)), woodMat);
    shaft.position.y = 0.22;
    shaft.castShadow = true;
    this.staffGroup.add(shaft);

    const staffCradle = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.17, 0.026, 6, 14, Math.PI * 1.45)), goldMat);
    staffCradle.position.y = 1.14;
    staffCradle.rotation.z = -0.7;
    this.staffGroup.add(staffCradle);

    this.staffRing1 = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.14, 0.014, 5, 16)), goldMat);
    this.staffRing1.position.y = 1.16;
    this.staffGroup.add(this.staffRing1);

    this.staffRing2 = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.19, 0.012, 5, 16)), goldMat);
    this.staffRing2.position.y = 1.16;
    this.staffGroup.add(this.staffRing2);

    this.staffOrbMat = this.track(new THREE.MeshStandardMaterial({
      color: '#8fffe8',
      emissive: '#3ef5d2',
      emissiveIntensity: 1.1,
      roughness: 0.12,
    }));
    this.staffOrb = new THREE.Mesh(this.track(new THREE.OctahedronGeometry(0.1, 0)), this.staffOrbMat);
    this.staffOrb.position.y = 1.16;
    this.staffGroup.add(this.staffOrb);

    if (this.isLocal) {
      this.staffLight = new THREE.PointLight('#4ef5d6', 0.9, 14, 1.5);
      this.staffLight.position.y = 1.16;
      this.staffGroup.add(this.staffLight);
    }

    // Soft ground contact shadow under wizard feet
    const shadowGeo = this.track(new THREE.CircleGeometry(0.58, 16));
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = this.track(new THREE.MeshBasicMaterial({
      color: '#0e1612',
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    }));
    const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
    contactShadow.position.y = 0.04;
    this.root.add(contactShadow);

    // Staff-tip cast spell sigil flash
    this.castSigilMat = this.track(new THREE.MeshBasicMaterial({
      map: sigilTex,
      color: this.color,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    }));
    this.castSigil = new THREE.Mesh(this.track(new THREE.PlaneGeometry(1.3, 1.3)), this.castSigilMat);
    this.castSigil.position.y = 1.22;
    this.staffGroup.add(this.castSigil);

    // Ground aura & Attune sigil circle
    this.auraMat = this.track(new THREE.MeshBasicMaterial({
      map: sigilTex,
      color: '#4ef5d6',
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    }));
    this.auraRing = new THREE.Mesh(this.track(new THREE.PlaneGeometry(2.2, 2.2)), this.auraMat);
    this.auraRing.rotation.x = -Math.PI / 2;
    this.auraRing.position.y = 0.08;
    this.root.add(this.auraRing);

    // Light column scaling with gloam charge
    this.columnMat = this.track(new THREE.MeshBasicMaterial({
      color: '#5ef2d6',
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    }));
    this.lightColumn = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.16, 0.58, 22, 10, 1, true)), this.columnMat);
    this.lightColumn.position.y = 11.0;
    this.root.add(this.lightColumn);

    // Attune spiraling motes
    this.attuneGroup = new THREE.Group();
    this.attuneMotes = [];
    const moteGeo = this.track(new THREE.OctahedronGeometry(0.085, 0));
    const moteMat = this.track(new THREE.MeshBasicMaterial({ color: '#7efce2' }));
    for (let i = 0; i < 12; i++) {
      const m = new THREE.Mesh(moteGeo, moteMat);
      this.attuneGroup.add(m);
      this.attuneMotes.push(m);
    }
    this.attuneGroup.visible = false;
    this.root.add(this.attuneGroup);

    // Kill Leader golden crown ring
    const crownMat = this.track(new THREE.MeshBasicMaterial({
      color: '#ffd94a',
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
    }));
    this.leaderMark = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.3, 0.045, 6, 16)), crownMat);
    this.leaderMark.rotation.x = Math.PI / 2;
    this.leaderMark.position.y = 2.52;
    this.leaderMark.visible = false;
    this.root.add(this.leaderMark);

    // Spawn spell-shield bubble
    this.shieldMat = this.track(new THREE.MeshBasicMaterial({
      color: '#4ef5d6',
      wireframe: true,
      transparent: true,
      opacity: 0.5,
    }));
    this.shieldMesh = new THREE.Mesh(this.track(new THREE.IcosahedronGeometry(1.02, 1)), this.shieldMat);
    this.shieldMesh.position.y = 1.05;
    this.shieldMesh.visible = false;
    this.root.add(this.shieldMesh);

    if (!this.isLocal) {
      this.nameSprite = this.makeNameSprite(this.name, '#' + this.color.getHexString());
      this.nameSprite.position.y = 2.72;
      this.root.add(this.nameSprite);
    }
  }

  makeNameSprite(text, colorCss) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.font = 'bold 26px Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(18, 22, 34, 0.78)';
    ctx.beginPath();
    ctx.roundRect(22, 12, 212, 40, 12);
    ctx.fill();
    ctx.fillStyle = colorCss;
    ctx.fillText(text, 128, 41);

    const tex = this.track(new THREE.CanvasTexture(canvas));
    const mat = this.track(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true }));
    const spr = new THREE.Sprite(mat);
    spr.scale.set(2.3, 0.58, 1);
    return spr;
  }

  triggerCastAnimation(spell) {
    const durations = {
      sparkBolt: 0.28,
      emberLob: 0.48,
      windstep: 0.34,
      stoneWard: 0.52,
      cataclysm: 0.75,
    };
    this.castAnim = {
      spell,
      timer: 0,
      duration: durations[spell] || 0.35,
    };
  }

  updateFromState(state, dt, time, isLeader, localPos) {
    this.root.visible = !!state.alive;
    if (!state.alive) return;

    this.root.position.set(state.x, state.y, state.z);
    this.bodyGroup.rotation.y = state.yaw;

    const targetScaleY = state.crouching ? 0.64 : 1.0;
    this.bodyGroup.scale.y += (targetScaleY - this.bodyGroup.scale.y) * Math.min(1, dt * 15);

    const horizSpeed = Math.hypot(state.vx || 0, state.vz || 0);
    if (horizSpeed > 0.5) {
      this.walkPhase += dt * horizSpeed * 1.45;
      this.bodyGroup.position.y = Math.abs(Math.sin(this.walkPhase)) * 0.065;
    } else {
      this.bodyGroup.position.y *= 0.85;
    }

    const stride = Math.min(1, horizSpeed / 10);
    this.capeGroup.rotation.x = 0.1 + stride * 0.58 + Math.sin(time * 4.5 + this.walkPhase) * (0.06 + stride * 0.14);
    this.torsoGroup.rotation.x = -stride * 0.12;

    // Spin ornate staff rings & offhand orb
    this.staffRing1.rotation.x = time * 2.4;
    this.staffRing1.rotation.y = time * 1.7;
    this.staffRing2.rotation.y = -time * 2.1;
    this.staffRing2.rotation.z = time * 1.5;
    this.offhandOrb.rotation.y = time * 3.0;
    this.offhandOrb.position.y = -0.56 + Math.sin(time * 4.0) * 0.03;

    let rArmX = 0.18 + Math.sin(this.walkPhase) * stride * 0.35;
    let rArmZ = -0.08;
    let lArmX = -Math.sin(this.walkPhase) * stride * 0.45;
    let lArmZ = 0.15;
    let sigilOp = 0;
    let sigilScale = 0.6;

    if (this.castAnim) {
      this.castAnim.timer += dt;
      const p = Math.min(1, this.castAnim.timer / this.castAnim.duration);
      const bell = Math.sin(p * Math.PI);

      if (this.castAnim.spell === 'sparkBolt') {
        rArmX = 0.18 + bell * 1.25;
        lArmX = -bell * 0.5;
        sigilOp = bell * 0.95;
        sigilScale = 0.55 + p * 0.9;
      } else if (this.castAnim.spell === 'emberLob') {
        rArmX = p < 0.4 ? -1.45 * (p / 0.4) : -1.45 + 2.65 * ((p - 0.4) / 0.6);
        lArmX = rArmX * 0.75;
        sigilOp = bell * 0.92;
        sigilScale = 0.85 + p * 1.15;
      } else if (this.castAnim.spell === 'windstep') {
        this.torsoGroup.rotation.y = p * Math.PI * 2;
        this.capeGroup.rotation.x = 0.98;
      } else if (this.castAnim.spell === 'stoneWard') {
        rArmX = p < 0.35 ? -1.15 * (p / 0.35) : -1.15 + 1.95 * ((p - 0.35) / 0.65);
        lArmX = rArmX;
        sigilOp = bell;
        sigilScale = 1.0 + p * 0.85;
      } else if (this.castAnim.spell === 'cataclysm') {
        rArmX = -1.65 * bell;
        lArmX = -1.45 * bell;
        sigilOp = bell;
        sigilScale = 1.25 + p * 1.6;
      }

      if (p >= 1) {
        this.castAnim = null;
        this.torsoGroup.rotation.y = 0;
      }
    } else if (state.attuning) {
      rArmX = -0.65 + Math.sin(time * 4) * 0.08;
      lArmX = -0.85 + Math.cos(time * 4) * 0.08;
      lArmZ = 0.45;
    }

    this.rightArm.rotation.x += (rArmX - this.rightArm.rotation.x) * Math.min(1, dt * 18);
    this.rightArm.rotation.z += (rArmZ - this.rightArm.rotation.z) * Math.min(1, dt * 18);
    this.leftArm.rotation.x += (lArmX - this.leftArm.rotation.x) * Math.min(1, dt * 18);
    this.leftArm.rotation.z += (lArmZ - this.leftArm.rotation.z) * Math.min(1, dt * 18);

    this.castSigilMat.opacity = sigilOp;
    this.castSigil.scale.setScalar(sigilScale);
    this.castSigil.rotation.z = time * 6.5;

    const gloamFrac = Math.min(1, Math.max(0, (state.gloam || 0) / CONFIG.gloam.maxGloam));
    const isBeacon = (state.gloam || 0) >= CONFIG.gloam.beaconThreshold;
    const pulse = isBeacon ? 0.72 + 0.28 * Math.sin(time * 6.5) : 1.0;

    this.staffOrbMat.emissiveIntensity = (0.7 + gloamFrac * 2.5 + (state.attuning ? 1.8 : 0)) * pulse;
    if (this.staffLight) {
      this.staffLight.intensity = (0.35 + gloamFrac * 1.65 + (this.castAnim ? 1.4 : 0)) * pulse;
    }
    this.staffOrb.rotation.y += dt * (1.6 + gloamFrac * 4.4);

    this.auraMat.opacity = (state.attuning ? 0.85 : gloamFrac * 0.45) * pulse;
    this.auraRing.rotation.z = time * (state.attuning ? 1.8 : 0.4);
    this.auraRing.scale.setScalar((state.attuning ? 1.45 : 0.85) + gloamFrac * 0.55);

    this.columnMat.opacity = (gloamFrac > 0.15 ? gloamFrac * 0.16 : 0) * (isBeacon ? 1.85 * pulse : 1.0);
    this.lightColumn.scale.set(1 + gloamFrac * 0.4, 0.4 + gloamFrac * 0.85, 1 + gloamFrac * 0.4);

    if (state.attuning) {
      this.attuneGroup.visible = true;
      for (let i = 0; i < this.attuneMotes.length; i++) {
        const m = this.attuneMotes[i];
        const phase = (time * 1.45 + i * 0.083) % 1;
        const r = (1 - phase) * 2.8 + 0.35;
        const a = time * 4.8 + i * 0.52 + phase * 4.2;
        m.position.set(Math.cos(a) * r, 0.15 + phase * 1.65, Math.sin(a) * r);
        m.scale.setScalar(0.6 + (1 - phase) * 0.7);
      }
    } else {
      this.attuneGroup.visible = false;
    }

    this.leaderMark.visible = !!isLeader;
    if (isLeader) {
      this.leaderMark.position.y = (state.crouching ? 1.75 : 2.52) + Math.sin(time * 3.0) * 0.06;
      this.leaderMark.rotation.z = time * 1.3;
    }

    this.shieldMesh.visible = !!state.shield;
    if (state.shield) {
      this.shieldMesh.rotation.y += dt * 1.5;
      this.shieldMesh.rotation.x += dt * 0.8;
    }

    if (this.nameSprite && localPos) {
      const dist = Math.hypot(state.x - localPos.x, state.z - localPos.z);
      const hiddenByGrass = state.crouching && gloamFrac < 0.55 && dist > 16;
      this.nameSprite.visible = !hiddenByGrass && dist < 85;
    }
  }

  dispose() {
    this.scene.remove(this.root);
    for (const d of this.disposables) {
      if (d && typeof d.dispose === 'function') d.dispose();
    }
    this.disposables = [];
  }
}
