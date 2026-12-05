// Articulated Battle-Mage wizard character rig with rich skins:
// golden filigree robe trim, shoulder pauldrons, hip mana vial, split rune cloak,
// off-hand floating spell orb, crescent rune staff with dual orbiting rings,
// and spell-specific cast animations.

import * as THREE from 'three';
import { CONFIG } from '/shared/config.js';
import { createProposalRose } from './ProceduralTextures.js';

export class PlayerMesh {
  constructor(scene, id, name, colorHex, isLocal = false, textures = null, skin = 'default', element = 'fire', mode = 'pvp') {
    this.scene = scene;
    this.id = id;
    this.name = name;
    this.isLocal = isLocal;
    this.textures = textures;
    this.skin = skin === 'shruti' ? 'shruti' : 'default';
    this.element = CONFIG.elements[element] ? element : 'fire';
    this.mode = mode;
    this.color = new THREE.Color(
      this.skin === 'shruti'
        ? '#f28bb2'
        : this.mode === 'pvp'
        ? (CONFIG.elements[this.element]?.color || colorHex || '#ff5d2e')
        : (colorHex || '#e84a3c')
    );

    this.disposables = [];
    this.root = new THREE.Group();
    this.bodyGroup = new THREE.Group();
    this.root.add(this.bodyGroup);

    this.petalOrbiters = [];
    this.elementOrbiters = [];
    this.disguiseKey = null;
    this.disguiseGroup = new THREE.Group();
    this.root.add(this.disguiseGroup);

    this.frogGroup = null;
    this.rosePropGroup = null;
    this.partnerRoseGroup = null;

    this.castAnim = null;
    this.walkPhase = 0;

    this.buildWizard();
    this.buildSharedExtras();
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

    const isShruti = this.skin === 'shruti';
    const isPvp = this.mode === 'pvp' && !isShruti;
    const elCfg = CONFIG.elements[this.element] || CONFIG.elements.fire;

    const robeColor = isShruti ? '#a83c6b' : isPvp ? elCfg.robeColor : '#252338';
    const trimColor = isShruti ? '#ffb6d2' : isPvp ? elCfg.trimColor : this.color;
    const goldColor = isShruti ? '#f6c1a8' : isPvp ? elCfg.goldColor : '#f5c542';
    const woodColor = isShruti ? '#cfa09c' : isPvp ? elCfg.staffColor : '#6e472a';

    const robeMat = this.track(new THREE.MeshStandardMaterial({
      map: clothMap,
      color: robeColor,
      roughness: isShruti ? 0.56 : 0.72,
    }));
    const trimMat = this.track(new THREE.MeshStandardMaterial({
      map: clothMap,
      color: trimColor,
      emissive: isShruti ? '#f272a5' : trimColor,
      emissiveIntensity: isShruti ? 0.34 : isPvp ? 0.36 : 0.24,
      roughness: 0.48,
    }));
    const goldMat = this.track(new THREE.MeshStandardMaterial({
      color: goldColor,
      emissive: isShruti ? '#8a4c42' : isPvp ? elCfg.color : '#6e4c10',
      emissiveIntensity: isPvp ? 0.22 : 0.28,
      metalness: 0.76,
      roughness: 0.24,
    }));
    const faceMat = this.track(new THREE.MeshStandardMaterial({
      color: isShruti ? '#2d1727' : '#181422',
      roughness: 0.85,
    }));
    const woodMat = this.track(new THREE.MeshStandardMaterial({
      map: woodMap,
      color: woodColor,
      roughness: isShruti ? 0.5 : 0.78,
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

    // Sculpted bent-knee pose helper shown only during Proposal kneel
    this.kneelLegGroup = new THREE.Group();
    const thighMat = this.track(new THREE.MeshStandardMaterial({
      map: clothMap,
      color: isShruti ? '#7a254d' : '#1b1a2b',
      roughness: 0.78,
    }));
    const frontThigh = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.11, 0.1, 0.44, 7)), thighMat);
    frontThigh.rotation.x = Math.PI * 0.45;
    frontThigh.position.set(-0.14, 0.36, -0.28);
    this.kneelLegGroup.add(frontThigh);
    const frontShin = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.095, 0.085, 0.38, 7)), thighMat);
    frontShin.position.set(-0.14, 0.19, -0.44);
    this.kneelLegGroup.add(frontShin);
    const frontBoot = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.14, 0.09, 0.22)), goldMat);
    frontBoot.position.set(-0.14, 0.04, -0.49);
    this.kneelLegGroup.add(frontBoot);
    this.kneelLegGroup.visible = false;
    this.bodyGroup.add(this.kneelLegGroup);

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

    const eyeMat = this.track(new THREE.MeshBasicMaterial({ color: isShruti ? '#ffd4ec' : '#9effef' }));
    for (const sx of [-0.075, 0.075]) {
      const eye = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.055, 0.032, 0.04)), eyeMat);
      eye.position.set(sx, 0.02, -0.19);
      this.headGroup.add(eye);
    }

    if (isShruti) {
      // Sculpted rose-gold hooded cowl for Shruti skin
      const hoodOuter = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.31, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.76)), robeMat);
      hoodOuter.position.set(0, 0.04, 0.04);
      hoodOuter.rotation.x = 0.24;
      hoodOuter.castShadow = true;
      this.headGroup.add(hoodOuter);

      const hoodTrim = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.27, 0.026, 6, 16)), goldMat);
      hoodTrim.position.set(0, 0.02, -0.16);
      hoodTrim.rotation.x = 0.2;
      this.headGroup.add(hoodTrim);

      const hoodPeak = new THREE.Mesh(this.track(new THREE.ConeGeometry(0.18, 0.36, 9)), trimMat);
      hoodPeak.position.set(0, 0.26, 0.19);
      hoodPeak.rotation.x = 0.95;
      this.headGroup.add(hoodPeak);

      const tiarasGem = new THREE.Mesh(this.track(new THREE.OctahedronGeometry(0.06, 0)), goldMat);
      tiarasGem.position.set(0, 0.25, -0.2);
      this.headGroup.add(tiarasGem);
    } else {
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
    }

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

    const rHand = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.065, 6, 6)), faceMat);
    rHand.position.y = -0.46;
    this.rightArm.add(rHand);

    this.staffGroup = new THREE.Group();
    this.staffGroup.position.set(0.04, -0.38, -0.14);
    this.staffGroup.rotation.x = 0.24;
    this.rightArm.add(this.staffGroup);

    const shaft = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.032, 0.044, 1.76, 7)), woodMat);
    shaft.position.y = 0.22;
    shaft.castShadow = true;
    this.staffGroup.add(shaft);

    const orbHex = isShruti ? '#ff69a8' : isPvp ? elCfg.orbColor : '#3ef5d2';
    const orbBaseHex = isShruti ? '#ffd4ec' : isPvp ? elCfg.secondaryColor : '#8fffe8';

    this.staffOrbMat = this.track(new THREE.MeshStandardMaterial({
      color: orbBaseHex,
      emissive: orbHex,
      emissiveIntensity: 1.35,
      roughness: 0.14,
    }));

    // Element-specific Staff Head & Tip
    if (!isPvp) {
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

      this.staffOrb = new THREE.Mesh(
        this.track(isShruti ? new THREE.OctahedronGeometry(0.13, 1) : new THREE.OctahedronGeometry(0.1, 0)),
        this.staffOrbMat
      );
      this.staffOrb.position.y = 1.16;
      this.staffGroup.add(this.staffOrb);
    } else if (this.element === 'fire') {
      // Ember-tipped staff: jagged flame prongs + glowing molten ember crystal
      for (const sx of [-0.09, 0.09]) {
        const prong = new THREE.Mesh(this.track(new THREE.ConeGeometry(0.036, 0.28, 5)), goldMat);
        prong.position.set(sx, 1.14, 0);
        prong.rotation.z = sx < 0 ? 0.35 : -0.35;
        this.staffGroup.add(prong);
      }
      this.staffRing1 = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.14, 0.015, 5, 16)), goldMat);
      this.staffRing1.position.y = 1.18;
      this.staffGroup.add(this.staffRing1);
      this.staffRing2 = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.19, 0.011, 5, 16)), trimMat);
      this.staffRing2.position.y = 1.18;
      this.staffGroup.add(this.staffRing2);
      this.staffOrb = new THREE.Mesh(this.track(new THREE.OctahedronGeometry(0.125, 0)), this.staffOrbMat);
      this.staffOrb.scale.set(0.85, 1.4, 0.85);
      this.staffOrb.position.y = 1.2;
      this.staffGroup.add(this.staffOrb);
    } else if (this.element === 'water') {
      // Floating water-orb staff: crescent silver cradle + smooth luminous water sphere
      const cradle = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.18, 0.022, 6, 16, Math.PI * 1.35)), goldMat);
      cradle.position.y = 1.12;
      cradle.rotation.z = -0.55;
      this.staffGroup.add(cradle);
      this.staffRing1 = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.16, 0.012, 6, 18)), goldMat);
      this.staffRing1.position.y = 1.18;
      this.staffGroup.add(this.staffRing1);
      this.staffRing2 = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.21, 0.01, 6, 18)), trimMat);
      this.staffRing2.position.y = 1.18;
      this.staffGroup.add(this.staffRing2);
      this.staffOrb = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.125, 12, 10)), this.staffOrbMat);
      this.staffOrb.position.y = 1.18;
      this.staffGroup.add(this.staffOrb);
    } else if (this.element === 'earth') {
      // Jagged crystal/stone staff: stone socket + clustered amber crystals
      const socket = new THREE.Mesh(this.track(new THREE.DodecahedronGeometry(0.11, 0)), woodMat);
      socket.position.y = 1.07;
      this.staffGroup.add(socket);
      this.staffRing1 = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.15, 0.018, 4, 8)), goldMat);
      this.staffRing1.position.y = 1.17;
      this.staffGroup.add(this.staffRing1);
      this.staffRing2 = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.2, 0.014, 4, 8)), trimMat);
      this.staffRing2.position.y = 1.17;
      this.staffGroup.add(this.staffRing2);
      this.staffOrb = new THREE.Mesh(this.track(new THREE.OctahedronGeometry(0.14, 0)), this.staffOrbMat);
      this.staffOrb.scale.set(0.9, 1.35, 0.9);
      this.staffOrb.position.y = 1.19;
      this.staffGroup.add(this.staffOrb);
      for (const sx of [-0.09, 0.09]) {
        const shard = new THREE.Mesh(this.track(new THREE.OctahedronGeometry(0.065, 0)), this.staffOrbMat);
        shard.scale.set(0.7, 1.6, 0.7);
        shard.position.set(sx, 1.15, 0);
        shard.rotation.z = sx < 0 ? 0.5 : -0.5;
        this.staffGroup.add(shard);
      }
    } else {
      // Crackling arc staff (Electricity): twin Tesla prongs + plasma core
      for (const sx of [-0.11, 0.11]) {
        const arcProng = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.014, 0.022, 0.34, 6)), goldMat);
        arcProng.position.set(sx, 1.14, 0);
        arcProng.rotation.z = sx < 0 ? -0.25 : 0.25;
        this.staffGroup.add(arcProng);
      }
      this.staffRing1 = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.15, 0.012, 5, 16)), goldMat);
      this.staffRing1.position.y = 1.18;
      this.staffGroup.add(this.staffRing1);
      this.staffRing2 = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.21, 0.01, 5, 16)), trimMat);
      this.staffRing2.position.y = 1.18;
      this.staffGroup.add(this.staffRing2);
      this.staffOrb = new THREE.Mesh(this.track(new THREE.IcosahedronGeometry(0.11, 0)), this.staffOrbMat);
      this.staffOrb.position.y = 1.19;
      this.staffGroup.add(this.staffOrb);
    }

    if (this.isLocal) {
      this.staffLight = new THREE.PointLight(orbHex, 0.95, 14, 1.5);
      this.staffLight.position.y = 1.18;
      this.staffGroup.add(this.staffLight);
    }

    // Glowing Runic Smash Sword + Gauntlet for Knockback Arena
    this.smashWeaponGroup = new THREE.Group();
    this.smashWeaponGroup.position.set(0.04, -0.42, -0.14);
    this.smashWeaponGroup.rotation.x = -Math.PI * 0.44;
    const hilt = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.036, 0.04, 0.34, 7)), goldMat);
    hilt.position.y = 0.08;
    const guard = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.42, 0.07, 0.12)), goldMat);
    guard.position.y = 0.27;
    const bladeMat = this.track(new THREE.MeshStandardMaterial({
      color: isShruti ? '#ff9ac6' : '#8ef7ff',
      emissive: isShruti ? '#ff4b96' : '#2fe8ff',
      emissiveIntensity: 1.05,
      metalness: 0.45,
      roughness: 0.2,
    }));
    const blade = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.14, 1.15, 0.045)), bladeMat);
    blade.position.y = 0.88;
    blade.castShadow = true;
    const tip = new THREE.Mesh(this.track(new THREE.ConeGeometry(0.095, 0.28, 4)), bladeMat);
    tip.position.y = 1.58;
    tip.rotation.y = Math.PI * 0.25;
    this.smashWeaponGroup.add(hilt, guard, blade, tip);
    this.smashWeaponGroup.visible = false;
    this.rightArm.add(this.smashWeaponGroup);

    this.smashGlove = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.22, 0.22, 0.24)), bladeMat);
    this.smashGlove.position.set(0, -0.47, -0.05);
    this.smashGlove.visible = false;
    this.leftArm.add(this.smashGlove);

    // Floating rose-petal aura exclusive to Shruti skin
    this.petalOrbiters = [];
    if (isShruti) {
      const petalGeo = this.track(new THREE.SphereGeometry(0.055, 6, 4));
      petalGeo.scale(1.3, 0.35, 0.9);
      const petalMat = this.track(new THREE.MeshBasicMaterial({
        color: '#ff9cc6',
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
      }));
      for (let i = 0; i < 8; i++) {
        const pm = new THREE.Mesh(petalGeo, petalMat);
        this.bodyGroup.add(pm);
        this.petalOrbiters.push(pm);
      }
    }

    // Elemental ambient aura orbiters for PvP classes
    this.elementOrbiters = [];
    if (isPvp) {
      let orbGeo;
      if (this.element === 'fire') {
        orbGeo = this.track(new THREE.OctahedronGeometry(0.048, 0));
      } else if (this.element === 'water') {
        orbGeo = this.track(new THREE.SphereGeometry(0.045, 6, 6));
      } else if (this.element === 'earth') {
        orbGeo = this.track(new THREE.DodecahedronGeometry(0.062, 0));
      } else {
        orbGeo = this.track(new THREE.BoxGeometry(0.035, 0.14, 0.035));
      }
      const orbMat = this.track(new THREE.MeshBasicMaterial({
        color: elCfg.auraColor,
        transparent: true,
        opacity: 0.82,
      }));
      for (let i = 0; i < 7; i++) {
        const em = new THREE.Mesh(orbGeo, orbMat);
        this.bodyGroup.add(em);
        this.elementOrbiters.push(em);
      }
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

    // Earth Earthen Surge Stone Shield armor plates
    this.stoneShieldMat = this.track(new THREE.MeshBasicMaterial({
      color: '#f0b143',
      wireframe: true,
      transparent: true,
      opacity: 0.65,
    }));
    this.stoneShieldMesh = new THREE.Mesh(this.track(new THREE.DodecahedronGeometry(0.95, 0)), this.stoneShieldMat);
    this.stoneShieldMesh.position.y = 1.05;
    this.stoneShieldMesh.visible = false;
    this.root.add(this.stoneShieldMesh);

    if (!this.isLocal) {
      this.nameSprite = this.makeNameSprite(this.name, '#' + this.color.getHexString());
      this.nameSprite.position.y = 2.72;
      this.root.add(this.nameSprite);
    }
  }

  buildSharedExtras() {
    // 3D Rose held by Proposer during synchronized Proposal
    this.rosePropGroup = createProposalRose();
    this.rosePropGroup.position.set(0.32, 0.85, -0.58);
    this.rosePropGroup.rotation.x = 0.55;
    this.rosePropGroup.visible = false;
    this.root.add(this.rosePropGroup);

    // Partner's received rose when accepted
    this.partnerRoseGroup = createProposalRose();
    this.partnerRoseGroup.position.set(-0.28, 0.92, -0.42);
    this.partnerRoseGroup.rotation.x = 0.25;
    this.partnerRoseGroup.visible = false;
    this.root.add(this.partnerRoseGroup);

    // Tiny glowing 3D Frog swap on Proposal Reject
    this.frogGroup = new THREE.Group();
    const frogMat = this.track(new THREE.MeshStandardMaterial({
      color: '#52f07c',
      emissive: '#38c768',
      emissiveIntensity: 0.75,
      roughness: 0.35,
    }));
    const bellyMat = this.track(new THREE.MeshStandardMaterial({ color: '#d9ff9e', roughness: 0.5 }));
    const eyeWhite = this.track(new THREE.MeshBasicMaterial({ color: '#ffea75' }));
    const pupilMat = this.track(new THREE.MeshBasicMaterial({ color: '#111111' }));

    const fBody = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.24, 10, 8)), frogMat);
    fBody.scale.set(1.1, 0.78, 1.25);
    fBody.position.y = 0.22;
    this.frogGroup.add(fBody);

    const fBelly = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.18, 8, 6)), bellyMat);
    fBelly.position.set(0, 0.16, -0.04);
    this.frogGroup.add(fBelly);

    for (const sx of [-0.11, 0.11]) {
      const eye = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.07, 8, 6)), eyeWhite);
      eye.position.set(sx, 0.38, -0.14);
      this.frogGroup.add(eye);
      const pup = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.035, 6, 6)), pupilMat);
      pup.position.set(sx, 0.39, -0.2);
      this.frogGroup.add(pup);
      const leg = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.11, 7, 6)), frogMat);
      leg.scale.set(0.8, 0.7, 1.45);
      leg.position.set(sx * 1.9, 0.11, 0.1);
      this.frogGroup.add(leg);
    }
    const frogGlow = new THREE.PointLight('#74ff9a', 1.1, 4.5, 1.5);
    frogGlow.position.y = 0.4;
    this.frogGroup.add(frogGlow);
    this.frogGroup.visible = false;
    this.root.add(this.frogGroup);

    // Downed SOS ring for Co-op Horde
    const downRingGeo = this.track(new THREE.RingGeometry(0.75, 1.05, 24));
    downRingGeo.rotateX(-Math.PI / 2);
    this.downedRingMat = this.track(new THREE.MeshBasicMaterial({
      color: '#ff4f79',
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
      depthWrite: false,
    }));
    this.downedRing = new THREE.Mesh(downRingGeo, this.downedRingMat);
    this.downedRing.position.y = 0.1;
    this.downedRing.visible = false;
    this.root.add(this.downedRing);
  }

  setAppearance(skin, element, mode) {
    const targetSkin = skin === 'shruti' ? 'shruti' : 'default';
    const targetElement = CONFIG.elements[element] ? element : 'fire';
    const targetMode = mode || this.mode;
    if (targetSkin === this.skin && targetElement === this.element && targetMode === this.mode) return;
    this.skin = targetSkin;
    this.element = targetElement;
    this.mode = targetMode;
    if (this.skin === 'shruti') {
      this.color.set('#f28bb2');
    } else if (this.mode === 'pvp') {
      this.color.set(CONFIG.elements[this.element]?.color || '#ff5d2e');
    }
    // Rebuild root cleanly
    while (this.bodyGroup.children.length > 0) {
      this.bodyGroup.remove(this.bodyGroup.children[0]);
    }
    if (this.nameSprite) {
      this.root.remove(this.nameSprite);
      this.nameSprite = null;
    }
    if (this.auraRing) this.root.remove(this.auraRing);
    if (this.lightColumn) this.root.remove(this.lightColumn);
    if (this.attuneGroup) this.root.remove(this.attuneGroup);
    if (this.leaderMark) this.root.remove(this.leaderMark);
    if (this.shieldMesh) this.root.remove(this.shieldMesh);
    if (this.stoneShieldMesh) this.root.remove(this.stoneShieldMesh);
    this.buildWizard();
  }

  getStaffTipWorldPos(outVec = new THREE.Vector3()) {
    if (this.staffOrb) {
      this.root.updateMatrixWorld(true);
      return this.staffOrb.getWorldPosition(outVec);
    }
    return outVec.set(this.root.position.x, this.root.position.y + 1.4, this.root.position.z);
  }

  syncDisguise(disguise) {
    const key = disguise ? `${disguise.kind}_${disguise.variant || 0}_${disguise.scale || 1}` : null;
    if (key === this.disguiseKey) return;
    this.disguiseKey = key;

    while (this.disguiseGroup.children.length > 0) {
      this.disguiseGroup.remove(this.disguiseGroup.children[0]);
    }
    if (!disguise) return;

    const sc = disguise.scale || 1;
    if (disguise.kind === 'rock') {
      const rockMat = new THREE.MeshStandardMaterial({
        map: this.textures ? this.textures.stoneMap : null,
        bumpMap: this.textures ? this.textures.stoneBump : null,
        bumpScale: 0.22,
        color: '#b4b2aa',
        roughness: 0.88,
        flatShading: true,
      });
      const r1 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.95 * sc, 1), rockMat);
      r1.position.y = 0.65 * sc;
      r1.castShadow = true;
      this.disguiseGroup.add(r1);
    } else if (disguise.kind === 'tree') {
      const barkMat = new THREE.MeshStandardMaterial({ map: this.textures ? this.textures.barkMap : null, roughness: 0.9 });
      const leafMat = new THREE.MeshStandardMaterial({ map: this.textures ? this.textures.foliageMap : null, color: '#5b9445', roughness: 0.82 });
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.2 * sc, 0.36 * sc, 2.5 * sc, 7), barkMat);
      trunk.position.y = 1.25 * sc;
      trunk.castShadow = true;
      this.disguiseGroup.add(trunk);
      const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(1.35 * sc, 1), leafMat);
      crown.position.y = 2.9 * sc;
      crown.castShadow = true;
      this.disguiseGroup.add(crown);
    } else if (disguise.kind === 'cottage') {
      const plasterMat = new THREE.MeshStandardMaterial({ map: this.textures ? this.textures.plasterMap : null, roughness: 0.88 });
      const roofMat = new THREE.MeshStandardMaterial({ map: this.textures ? this.textures.roofMap : null, roughness: 0.82 });
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.35, 1.6), plasterMat);
      body.position.y = 0.68;
      body.castShadow = true;
      this.disguiseGroup.add(body);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(1.32, 0.95, 4), roofMat);
      roof.position.y = 1.82;
      roof.rotation.y = Math.PI * 0.25;
      roof.castShadow = true;
      this.disguiseGroup.add(roof);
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
      cinderBolt: 0.28,
      aquaLance: 0.24,
      stoneShard: 0.34,
      arcBolt: 0.18,
      emberLob: 0.48,
      fireEmberLob: 0.48,
      tidalSurge: 0.46,
      seismicSlam: 0.48,
      chainLightning: 0.32,
      windstep: 0.34,
      flameDash: 0.34,
      mistStep: 0.34,
      earthenSurge: 0.34,
      voltBlink: 0.26,
      stoneWard: 0.52,
      firewall: 0.5,
      healingSpring: 0.5,
      staticField: 0.48,
      cataclysm: 0.75,
      maelstrom: 0.75,
      tectonicRupture: 0.75,
      thunderstrike: 0.65,
      meleeLight: 0.32,
      meleeHeavy: 0.58,
      guardBrace: 0.45,
    };
    this.castAnim = {
      spell,
      timer: 0,
      duration: durations[spell] || 0.35,
    };
  }

  updateFromState(state, dt, time, isLeader, localPos, proposalState = null, proposalElapsed = 0, mode = 'pvp', treeCinematic = null) {
    this.root.visible = !!state.alive;
    if (!state.alive) return;

    const nextSkin = state.skin || this.skin;
    const nextEl = state.element || this.element;
    if (nextSkin !== this.skin || nextEl !== this.element || mode !== this.mode) {
      this.setAppearance(nextSkin, nextEl, mode);
    }

    this.root.position.set(state.x, state.y, state.z);
    this.syncDisguise(state.disguise || null);

    const inTreeCinematic = !!(treeCinematic && treeCinematic.active);
    const isTreeLeft = inTreeCinematic && this.id === treeCinematic.leftId;
    const isTreeRight = inTreeCinematic && this.id === treeCinematic.rightId;
    const isTreeActor = isTreeLeft || isTreeRight;

    const isFrog = !isTreeActor && !!state.frog;
    const isDisguised = !isTreeActor && !!state.disguise && !isFrog;
    const inProposal = !inTreeCinematic && !!(proposalState && proposalState.active);
    const isProposer = inProposal && this.id === proposalState.proposerId;
    const isPartner = inProposal && this.id === proposalState.partnerId;
    const isSmash = mode === 'knockback';
    const isPropHunt = mode === 'prophunt';

    this.bodyGroup.visible = !isFrog && !isDisguised;
    this.disguiseGroup.visible = isDisguised;
    this.frogGroup.visible = isFrog;
    if (this.staffGroup) {
      if (isTreeActor) {
        const t = treeCinematic.elapsed || 0;
        const leftHide = isTreeLeft && t > 0.92;
        this.staffGroup.visible = !leftHide;
      } else {
        this.staffGroup.visible = !isProposer && !isSmash;
      }
    }
    if (this.offhandOrb) this.offhandOrb.visible = !isTreeActor && !isProposer && !isSmash;
    if (this.smashWeaponGroup) this.smashWeaponGroup.visible = !isTreeActor && !isProposer && isSmash;
    if (this.smashGlove) this.smashGlove.visible = !isTreeActor && !isProposer && isSmash;
    if (this.kneelLegGroup) this.kneelLegGroup.visible = false;

    if (isPropHunt && this.lightColumn) {
      this.lightColumn.visible = false;
      this.columnMat.opacity = 0;
    }

    if (isFrog) {
      this.frogGroup.rotation.y = state.yaw;
      this.frogGroup.position.y = Math.abs(Math.sin(time * 5.2)) * 0.22;
      this.rosePropGroup.visible = false;
      this.partnerRoseGroup.visible = false;
      if (this.nameSprite) this.nameSprite.visible = true;
      return;
    }

    if (isDisguised) {
      this.disguiseGroup.rotation.y = state.yaw * 0.25;
      const dist = localPos ? Math.hypot(state.x - localPos.x, state.z - localPos.z) : 99;
      const highGloam = (state.gloam || 0) >= CONFIG.prophunt.gloamLeakThreshold && dist < 14;
      this.auraMat.opacity = highGloam ? 0.2 + 0.1 * Math.sin(time * 4.0) : 0;
      if (this.lightColumn) this.lightColumn.visible = false;
      this.columnMat.opacity = 0;
      this.rosePropGroup.visible = false;
      this.partnerRoseGroup.visible = false;
      if (this.nameSprite && localPos) {
        this.nameSprite.visible = false;
      }
      return;
    }

    const smooth = (a, b, x) => {
      const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return u * u * (3 - 2 * u);
    };
    const kneelT = isProposer ? smooth(0.0, 1.65, proposalElapsed) : 0;
    const offerT = isProposer ? smooth(1.3, 3.1, proposalElapsed) : 0;
    const accepted = inProposal && proposalState.choice === 'accept';

    const displayYaw = isTreeActor
      ? treeCinematic.targetYaw
      : isProposer
      ? proposalState.yashYaw
      : isPartner
      ? proposalState.partnerYaw
      : state.yaw;
    this.bodyGroup.rotation.y = displayYaw;

    if (this.staffGroup) {
      if (isTreeActor) {
        const lowerT = smooth(0.1, 0.85, treeCinematic.elapsed || 0);
        this.staffGroup.rotation.x = 0.24 + lowerT * 1.24;
        this.staffGroup.position.y = -0.38 - lowerT * 0.08;
        const fadeScale = isTreeLeft ? Math.max(0.01, 1 - smooth(0.62, 0.92, treeCinematic.elapsed || 0)) : 1;
        this.staffGroup.scale.setScalar(fadeScale);
      } else {
        this.staffGroup.rotation.x = 0.24;
        this.staffGroup.position.y = -0.38;
        this.staffGroup.scale.setScalar(1);
      }
    }

    // Slow rose extension from chest outward toward Shruti
    this.rosePropGroup.visible = isProposer && !isFrog && !accepted && proposalElapsed > 0.45;
    this.rosePropGroup.rotation.y = displayYaw;
    if (this.rosePropGroup.visible) {
      const appearT = smooth(0.45, 1.4, proposalElapsed);
      const reachDist = 0.28 + offerT * 0.56;
      const sideRight = 0.22 - offerT * 0.04;
      const rx = -Math.sin(displayYaw) * reachDist + Math.cos(displayYaw) * sideRight;
      const rz = -Math.cos(displayYaw) * reachDist - Math.sin(displayYaw) * sideRight;
      const ry = 0.56 + offerT * 0.3 + Math.sin(time * 2.5) * 0.02;
      this.rosePropGroup.position.set(rx, ry, rz);
      this.rosePropGroup.rotation.x = 0.25 + offerT * 0.48;
      this.rosePropGroup.scale.setScalar(0.55 + appearT * 0.45 + offerT * 0.22);
    }
    this.partnerRoseGroup.visible = isPartner && accepted;
    if (this.partnerRoseGroup.visible) {
      const rx = -Math.sin(displayYaw) * 0.45;
      const rz = -Math.cos(displayYaw) * 0.45;
      this.partnerRoseGroup.position.set(rx, 1.05 + Math.sin(time * 2.5) * 0.03, rz);
      this.partnerRoseGroup.scale.setScalar(1.1);
    }

    const isDowned = !!state.downed;
    this.downedRing.visible = isDowned;
    if (isDowned) {
      this.downedRing.scale.setScalar(0.95 + Math.sin(time * 5.0) * 0.12);
    }

    const kneelFactor = accepted ? Math.max(0, 1 - smooth(0, 1.2, proposalElapsed - 3.2) * 0.8) : kneelT;
    if (this.kneelLegGroup) {
      this.kneelLegGroup.visible = isProposer && kneelT > 0.2 && !accepted;
    }

    const targetScaleY = isDowned ? 0.48 : isProposer ? 1.0 - kneelT * 0.16 : state.crouching ? 0.64 : 1.0;
    this.bodyGroup.scale.y += (targetScaleY - this.bodyGroup.scale.y) * Math.min(1, dt * 8);

    const treeElapsed = isTreeActor ? (treeCinematic.elapsed || 0) : 0;
    const isTreeWalking = isTreeActor && treeElapsed >= 1.55 && treeElapsed <= 5.05;
    const horizSpeed = isTreeWalking ? 2.1 : Math.hypot(state.vx || 0, state.vz || 0);
    if (isDowned) {
      this.bodyGroup.position.y = 0;
      this.bodyGroup.rotation.x = 0.45;
    } else if (isProposer) {
      const targetBodyY = accepted ? -0.05 : -0.34 * kneelT;
      this.bodyGroup.position.y += (targetBodyY - this.bodyGroup.position.y) * Math.min(1, dt * 6);
      this.bodyGroup.rotation.x = 0.08 * kneelT;
    } else {
      this.bodyGroup.rotation.x = 0;
      if (horizSpeed > 0.5) {
        this.walkPhase += dt * horizSpeed * 1.45;
        this.bodyGroup.position.y = Math.abs(Math.sin(this.walkPhase)) * 0.065;
      } else {
        this.bodyGroup.position.y *= 0.85;
      }
    }

    const stride = isProposer || isDowned ? 0 : Math.min(1, horizSpeed / 10);
    this.capeGroup.rotation.x = 0.1 + stride * 0.58 + Math.sin(time * 4.5 + this.walkPhase) * (0.06 + stride * 0.14);
    this.torsoGroup.rotation.x = isProposer ? -0.22 * kneelT : -stride * 0.12;
    this.headGroup.rotation.x = isProposer ? 0.24 * kneelT : isTreeActor ? 0.04 : 0;

    // Spin ornate staff rings & offhand orb
    this.staffRing1.rotation.x = time * 2.4;
    this.staffRing1.rotation.y = time * 1.7;
    this.staffRing2.rotation.y = -time * 2.1;
    this.staffRing2.rotation.z = time * 1.5;
    this.offhandOrb.rotation.y = time * 3.0;
    this.offhandOrb.position.y = -0.56 + Math.sin(time * 4.0) * 0.03;

    // Shruti skin floating petals
    for (let i = 0; i < this.petalOrbiters.length; i++) {
      const p = this.petalOrbiters[i];
      const a = time * 1.2 + (i / this.petalOrbiters.length) * Math.PI * 2;
      const rad = 0.72 + (i % 2) * 0.22;
      p.position.set(Math.cos(a) * rad, 0.65 + Math.sin(time * 2.1 + i) * 0.45, Math.sin(a) * rad);
      p.rotation.set(time * 1.5 + i, a, time * 0.8);
    }

    // Elemental aura orbiters (Fire rising ash/sparks, Water mist/droplets, Earth pebbles, Electricity static arcs)
    for (let i = 0; i < this.elementOrbiters.length; i++) {
      const em = this.elementOrbiters[i];
      const count = this.elementOrbiters.length;
      if (this.element === 'fire') {
        const phase = (time * 0.9 + i / count) % 1;
        const a = time * 1.6 + (i / count) * Math.PI * 2;
        const rad = 0.52 + (1 - phase) * 0.26;
        em.position.set(Math.cos(a) * rad, 0.25 + phase * 1.65, Math.sin(a) * rad);
        em.scale.setScalar(1.1 - phase * 0.6);
        em.rotation.set(time * 3 + i, time * 2, 0);
      } else if (this.element === 'water') {
        const a = time * 1.45 + (i / count) * Math.PI * 2;
        const rad = 0.68 + Math.sin(time * 2.2 + i) * 0.14;
        em.position.set(Math.cos(a) * rad, 0.72 + Math.sin(time * 2.6 + i * 1.1) * 0.38, Math.sin(a) * rad);
        em.scale.setScalar(0.85 + 0.25 * Math.sin(time * 3 + i));
      } else if (this.element === 'earth') {
        const a = time * 1.1 + (i / count) * Math.PI * 2;
        const rad = 0.74 + (i % 2) * 0.14;
        em.position.set(Math.cos(a) * rad, 0.65 + ((i % 3) - 1) * 0.22 + Math.sin(time * 1.8 + i) * 0.08, Math.sin(a) * rad);
        em.rotation.set(time * 1.4 + i, time * 1.9, i);
      } else {
        const snap = Math.floor(time * 14 + i * 3);
        const a = ((snap * 1.7 + i * 0.9) % (Math.PI * 2));
        const rad = 0.56 + (snap % 3) * 0.12;
        em.position.set(Math.cos(a) * rad, 0.45 + ((snap + i) % 5) * 0.28, Math.sin(a) * rad);
        em.rotation.set(snap * 0.8, a, snap * 1.3);
      }
    }

    let rArmX = 0.18 + Math.sin(this.walkPhase) * stride * 0.35;
    let rArmZ = -0.08;
    let lArmX = -Math.sin(this.walkPhase) * stride * 0.45;
    let lArmZ = 0.15;
    let sigilOp = 0;
    let sigilScale = 0.6;

    if (isTreeActor) {
      const holdT = smooth(0.85, 1.55, treeElapsed);
      const gentleSway = isTreeWalking ? Math.sin(this.walkPhase) * 0.04 : 0;
      if (isTreeLeft) {
        // Left wizard lowers staff, reaches right arm inward to hold Right wizard's left hand
        rArmX = 0.36 * holdT + gentleSway;
        rArmZ = 0.24 * holdT;
        lArmX = -Math.sin(this.walkPhase) * stride * 0.35;
        lArmZ = 0.16;
      } else {
        // Right wizard lowers staff at outer side, reaches left arm inward to hold Left wizard's right hand
        lArmX = 0.36 * holdT + gentleSway;
        lArmZ = -0.24 * holdT;
        rArmX = 0.08 - Math.sin(this.walkPhase) * stride * 0.22;
        rArmZ = -0.16;
      }
    } else if (isProposer) {
      // Slow kneel then smoothly extend arm forward holding out the glowing rose
      rArmX = 0.2 + kneelT * 0.25 + offerT * 1.02;
      rArmZ = 0.18 - offerT * 0.06;
      lArmX = 0.15 + kneelT * 0.35;
      lArmZ = 0.2;
    } else if (isPartner && accepted) {
      rArmX = 0.85;
      lArmX = 0.75;
    } else if (this.castAnim) {
      this.castAnim.timer += dt;
      const p = Math.min(1, this.castAnim.timer / this.castAnim.duration);
      const bell = Math.sin(p * Math.PI);

      const s = this.castAnim.spell;
      if (s === 'sparkBolt' || s === 'cinderBolt' || s === 'aquaLance' || s === 'stoneShard' || s === 'arcBolt' || s === 'chainLightning') {
        rArmX = 0.18 + bell * 1.25;
        lArmX = -bell * 0.5;
        sigilOp = bell * 0.95;
        sigilScale = 0.55 + p * 0.9;
      } else if (s === 'emberLob' || s === 'fireEmberLob' || s === 'tidalSurge' || s === 'seismicSlam') {
        rArmX = p < 0.4 ? -1.45 * (p / 0.4) : -1.45 + 2.65 * ((p - 0.4) / 0.6);
        lArmX = rArmX * 0.75;
        sigilOp = bell * 0.92;
        sigilScale = 0.85 + p * 1.15;
      } else if (s === 'windstep' || s === 'flameDash' || s === 'mistStep' || s === 'earthenSurge' || s === 'voltBlink') {
        this.torsoGroup.rotation.y = p * Math.PI * 2;
        this.capeGroup.rotation.x = 0.98;
      } else if (s === 'stoneWard' || s === 'firewall' || s === 'healingSpring' || s === 'staticField') {
        rArmX = p < 0.35 ? -1.15 * (p / 0.35) : -1.15 + 1.95 * ((p - 0.35) / 0.65);
        lArmX = rArmX;
        sigilOp = bell;
        sigilScale = 1.0 + p * 0.85;
      } else if (s === 'cataclysm' || s === 'maelstrom' || s === 'tectonicRupture' || s === 'thunderstrike') {
        rArmX = -1.65 * bell;
        lArmX = -1.45 * bell;
        sigilOp = bell;
        sigilScale = 1.25 + p * 1.6;
      } else if (s === 'meleeLight') {
        rArmX = p < 0.3 ? -1.1 * (p / 0.3) : -1.1 + 2.55 * ((p - 0.3) / 0.7);
        rArmZ = p < 0.5 ? -0.65 : 0.75;
        this.torsoGroup.rotation.y = (0.5 - p) * 1.1;
      } else if (s === 'meleeHeavy') {
        rArmX = p < 0.38 ? -2.0 * (p / 0.38) : -2.0 + 3.45 * ((p - 0.38) / 0.62);
        lArmX = rArmX * 0.65;
        rArmZ = 0.28;
        this.torsoGroup.rotation.y = (0.45 - p) * 1.5;
      } else if (s === 'guardBrace') {
        rArmX = 0.85;
        lArmX = 0.85;
        rArmZ = 0.55;
        lArmZ = -0.55;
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

    const armRate = (isProposer || isTreeActor) ? 6.5 : 18;
    this.rightArm.rotation.x += (rArmX - this.rightArm.rotation.x) * Math.min(1, dt * armRate);
    this.rightArm.rotation.z += (rArmZ - this.rightArm.rotation.z) * Math.min(1, dt * armRate);
    this.leftArm.rotation.x += (lArmX - this.leftArm.rotation.x) * Math.min(1, dt * armRate);
    this.leftArm.rotation.z += (lArmZ - this.leftArm.rotation.z) * Math.min(1, dt * armRate);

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

    this.auraMat.opacity = isPropHunt ? 0 : (state.attuning ? 0.85 : gloamFrac * 0.45) * pulse;
    this.auraRing.rotation.z = time * (state.attuning ? 1.8 : 0.4);
    this.auraRing.scale.setScalar((state.attuning ? 1.45 : 0.85) + gloamFrac * 0.55);

    // Hide sky light column completely in Hide & Seek so Hider is never exposed from across the map
    if (isPropHunt) {
      this.lightColumn.visible = false;
      this.columnMat.opacity = 0;
    } else {
      this.lightColumn.visible = true;
      this.columnMat.opacity = (gloamFrac > 0.15 ? gloamFrac * 0.16 : 0) * (isBeacon ? 1.85 * pulse : 1.0);
      this.lightColumn.scale.set(1 + gloamFrac * 0.4, 0.4 + gloamFrac * 0.85, 1 + gloamFrac * 0.4);
    }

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

    this.shieldMesh.visible = !!(state.shield || state.wardBraced || state.dmgReduct);
    if (this.shieldMesh.visible) {
      this.shieldMat.color.set(state.wardBraced ? '#ffd369' : state.dmgReduct ? '#66d8ff' : '#4ef5d6');
      this.shieldMesh.rotation.y += dt * 1.5;
      this.shieldMesh.rotation.x += dt * 0.8;
    }

    if (this.stoneShieldMesh) {
      this.stoneShieldMesh.visible = (state.stoneShieldHp || 0) > 0;
      if (this.stoneShieldMesh.visible) {
        this.stoneShieldMesh.rotation.y -= dt * 1.2;
        this.stoneShieldMesh.rotation.z += dt * 0.6;
      }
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
