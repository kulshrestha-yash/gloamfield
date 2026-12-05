// 3D Enemy Renderer for Co-op Horde — Hold the Meadow:
// - Shadow Wisp (fast floating violet shadow flame)
// - Dark Acolyte (medium crimson-hooded bolt caster)
// - Stone Golem (hulking colossus with magma fissures & heavy slam)

import * as THREE from 'three';

export class EnemyMeshManager {
  constructor(scene, textures = null) {
    this.scene = scene;
    this.textures = textures;
    this.enemies = new Map();
    this.group = new THREE.Group();
    this.scene.add(this.group);
  }

  createEnemyMesh(kind, colorHex) {
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const col = new THREE.Color(colorHex || '#8f5cff');

    if (kind === 'wisp') {
      const coreMat = new THREE.MeshStandardMaterial({
        color: '#231338',
        emissive: col,
        emissiveIntensity: 0.9,
        roughness: 0.4,
      });
      const cloakMat = new THREE.MeshBasicMaterial({
        color: '#462670',
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
      });
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.35, 7), cloakMat);
      cone.position.y = 0.85;
      cone.rotation.x = Math.PI;
      body.add(cone);

      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 1), coreMat);
      core.position.y = 1.1;
      body.add(core);

      const eyeMat = new THREE.MeshBasicMaterial({ color: '#e5b8ff' });
      for (const sx of [-0.1, 0.1]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 6), eyeMat);
        eye.position.set(sx, 1.15, -0.26);
        body.add(eye);
      }
      root.userData.core = core;
    } else if (kind === 'acolyte') {
      const clothMat = new THREE.MeshStandardMaterial({
        map: this.textures ? this.textures.clothMap : null,
        color: '#201324',
        roughness: 0.78,
      });
      const trimMat = new THREE.MeshStandardMaterial({
        color: col,
        emissive: col,
        emissiveIntensity: 0.42,
        roughness: 0.5,
      });
      const robe = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.44, 1.32, 8), clothMat);
      robe.position.y = 0.66;
      robe.castShadow = true;
      body.add(robe);

      const mantle = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.36, 0.34, 8), trimMat);
      mantle.position.y = 1.24;
      body.add(mantle);

      const hood = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.5, 8), clothMat);
      hood.position.set(0, 1.66, 0.04);
      hood.rotation.x = 0.25;
      body.add(hood);

      const eyeMat = new THREE.MeshBasicMaterial({ color: '#ff4f8b' });
      for (const sx of [-0.07, 0.07]) {
        const eye = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.03, 0.04), eyeMat);
        eye.position.set(sx, 1.5, -0.19);
        body.add(eye);
      }

      const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 1.65, 6), clothMat);
      staff.position.set(0.38, 0.9, -0.15);
      body.add(staff);

      const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), new THREE.MeshBasicMaterial({ color: '#ff4f8b' }));
      orb.position.set(0.38, 1.78, -0.15);
      body.add(orb);
      root.userData.orb = orb;
    } else {
      // Stone Golem
      const stoneMat = new THREE.MeshStandardMaterial({
        map: this.textures ? this.textures.stoneMap : null,
        bumpMap: this.textures ? this.textures.stoneBump : null,
        bumpScale: 0.25,
        color: '#6b6762',
        roughness: 0.9,
        flatShading: true,
      });
      const magmaMat = new THREE.MeshStandardMaterial({
        color: '#ff7b3b',
        emissive: '#ff4e14',
        emissiveIntensity: 1.4,
      });

      const torso = new THREE.Mesh(new THREE.DodecahedronGeometry(0.82, 0), stoneMat);
      torso.position.y = 1.55;
      torso.scale.set(1.15, 1.15, 0.85);
      torso.castShadow = true;
      body.add(torso);

      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.36, 0), magmaMat);
      core.position.set(0, 1.55, -0.48);
      body.add(core);

      const head = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.48, 0.5), stoneMat);
      head.position.set(0, 2.38, -0.08);
      head.castShadow = true;
      body.add(head);

      const eyes = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.08, 0.08), new THREE.MeshBasicMaterial({ color: '#ffad42' }));
      eyes.position.set(0, 2.4, -0.32);
      body.add(eyes);

      for (const sx of [-1.05, 1.05]) {
        const arm = new THREE.Mesh(new THREE.DodecahedronGeometry(0.42, 0), stoneMat);
        arm.position.set(sx, 1.35, -0.12);
        arm.scale.set(0.85, 1.65, 0.85);
        arm.castShadow = true;
        body.add(arm);
      }
      for (const sx of [-0.42, 0.42]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.85, 0.46), stoneMat);
        leg.position.set(sx, 0.42, 0);
        leg.castShadow = true;
        body.add(leg);
      }
      root.userData.core = core;
    }

    // Floating HP bar sprite
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 20;
    const ctx = canvas.getContext('2d');
    const tex = new THREE.CanvasTexture(canvas);
    const hpMat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true });
    const hpSprite = new THREE.Sprite(hpMat);
    hpSprite.position.y = kind === 'golem' ? 3.15 : kind === 'acolyte' ? 2.25 : 1.9;
    hpSprite.scale.set(kind === 'golem' ? 1.8 : 1.25, 0.22, 1);
    root.add(hpSprite);

    this.group.add(root);
    return { root, body, hpSprite, hpCanvas: canvas, hpCtx: ctx, hpTex: tex, lastHpPct: -1, kind };
  }

  sync(enemiesList, time, dt) {
    const activeIds = new Set();
    const list = enemiesList || [];

    for (const e of list) {
      activeIds.add(e.id);
      let entry = this.enemies.get(e.id);
      if (!entry) {
        entry = this.createEnemyMesh(e.kind, e.color);
        this.enemies.set(e.id, entry);
      }

      entry.root.position.set(e.x, e.y, e.z);
      entry.body.rotation.y = e.yaw || 0;

      if (e.kind === 'wisp') {
        entry.body.position.y = Math.sin(time * 4.5 + e.x) * 0.16;
        if (entry.root.userData.core) {
          entry.root.userData.core.rotation.y += dt * 3.5;
        }
      } else if (e.kind === 'acolyte') {
        if (entry.root.userData.orb) {
          entry.root.userData.orb.rotation.y += dt * 4.0;
        }
      } else if (e.kind === 'golem') {
        const spd = Math.hypot(e.vx || 0, e.vz || 0);
        entry.body.position.y = spd > 0.3 ? Math.abs(Math.sin(time * 5.2)) * 0.1 : 0;
        entry.body.rotation.z = spd > 0.3 ? Math.sin(time * 5.2) * 0.05 : 0;
      }

      const pct = Math.max(0, Math.min(1, (e.hp || 0) / Math.max(1, e.maxHp || 1)));
      if (Math.abs(pct - entry.lastHpPct) > 0.02) {
        entry.lastHpPct = pct;
        const ctx = entry.hpCtx;
        ctx.clearRect(0, 0, 128, 20);
        ctx.fillStyle = 'rgba(12, 14, 22, 0.8)';
        ctx.fillRect(4, 4, 120, 12);
        ctx.fillStyle = e.kind === 'golem' ? '#ff8438' : e.kind === 'acolyte' ? '#ff4f8b' : '#a970ff';
        ctx.fillRect(6, 6, Math.round(116 * pct), 8);
        entry.hpTex.needsUpdate = true;
      }
      entry.hpSprite.visible = pct < 0.999;
    }

    for (const [id, entry] of this.enemies.entries()) {
      if (!activeIds.has(id)) {
        this.group.remove(entry.root);
        entry.hpTex.dispose();
        this.enemies.delete(id);
      }
    }
  }

  dispose() {
    this.scene.remove(this.group);
    for (const entry of this.enemies.values()) {
      entry.hpTex.dispose();
    }
    this.enemies.clear();
  }
}
