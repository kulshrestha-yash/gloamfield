// Spell Aiming System Overhaul:
// - Live dotted trajectory arc + landing blast-radius ring for arcing spells
// - Terrain-height & normal-snapped ground target rings & wall/ward outlines
// - Wave/slam ground lane preview and Chain Lightning bounce radius preview
// - True Crosshair-to-World convergence computation

import * as THREE from 'three';
import { CONFIG, getSpellSpec } from '/shared/config.js';
import { getTerrainHeight, getTerrainNormal } from '/shared/heightmap.js';
import {
  computeCameraPose,
  computeCrosshairWorldHit,
  computeArcLaunchVelocity,
  resolveGroundTarget,
  traceSegmentWorld,
} from '/shared/physics.js';

const UP = new THREE.Vector3(0, 1, 0);

export class AimSystem {
  constructor(scene, textures = null) {
    this.scene = scene;
    this.textures = textures;
    this.group = new THREE.Group();
    this.scene.add(this.group);

    this.disposables = [];
    this.tmpNormal = { x: 0, y: 1, z: 0 };
    this.tmpVecNormal = new THREE.Vector3(0, 1, 0);
    this.tmpQuat = new THREE.Quaternion();

    this.buildPreviewMeshes();
    this.hideAll();
  }

  track(obj) {
    this.disposables.push(obj);
    return obj;
  }

  buildPreviewMeshes() {
    // 1. Dotted Trajectory Arc (28 glowing dots)
    this.arcDotCount = 28;
    const dotGeo = this.track(new THREE.SphereGeometry(0.11, 8, 6));
    const dotMat = this.track(new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    }));
    this.arcDots = new THREE.InstancedMesh(dotGeo, dotMat, this.arcDotCount);
    this.arcDots.frustumCulled = false;
    this.group.add(this.arcDots);

    // 2. Ground Target Ring + Inner Fill (unit radius = 1, scaled dynamically)
    const outerGeo = this.track(new THREE.RingGeometry(0.92, 1.0, 48));
    outerGeo.rotateX(-Math.PI / 2);
    this.groundRingMat = this.track(new THREE.MeshBasicMaterial({
      color: '#ff6d2d',
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    }));
    this.groundRing = new THREE.Mesh(outerGeo, this.groundRingMat);
    this.group.add(this.groundRing);

    const innerGeo = this.track(new THREE.CircleGeometry(0.92, 48));
    innerGeo.rotateX(-Math.PI / 2);
    this.groundFillMat = this.track(new THREE.MeshBasicMaterial({
      color: '#ff6d2d',
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
    }));
    this.groundFill = new THREE.Mesh(innerGeo, this.groundFillMat);
    this.groundRing.add(this.groundFill);

    // Secondary inner ring (e.g. fire burn zone inside blast ring, or chain radius)
    const subGeo = this.track(new THREE.RingGeometry(0.95, 1.0, 40));
    subGeo.rotateX(-Math.PI / 2);
    this.subRingMat = this.track(new THREE.MeshBasicMaterial({
      color: '#ffd257',
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    }));
    this.subRing = new THREE.Mesh(subGeo, this.subRingMat);
    this.group.add(this.subRing);

    // 3. Wall / Stone Ward Ghost Silhouette + Ground Outline
    this.wallPreviewGroup = new THREE.Group();
    const wallBoxGeo = this.track(new THREE.BoxGeometry(1, 1, 1));
    this.wallBoxMat = this.track(new THREE.MeshBasicMaterial({
      color: '#ff8a3d',
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    }));
    this.wallBox = new THREE.Mesh(wallBoxGeo, this.wallBoxMat);
    this.wallBox.position.y = 0.5;
    this.wallPreviewGroup.add(this.wallBox);

    const wallEdgesGeo = this.track(new THREE.EdgesGeometry(wallBoxGeo));
    this.wallLineMat = this.track(new THREE.LineBasicMaterial({
      color: '#ffd257',
      transparent: true,
      opacity: 0.92,
    }));
    this.wallEdges = new THREE.LineSegments(wallEdgesGeo, this.wallLineMat);
    this.wallEdges.position.y = 0.5;
    this.wallPreviewGroup.add(this.wallEdges);
    this.group.add(this.wallPreviewGroup);

    // 4. Targeting Beam (for Chain Lightning preview)
    const beamGeo = this.track(new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(0, 0, -1),
    ]));
    this.beamMat = this.track(new THREE.LineBasicMaterial({
      color: '#46ecff',
      transparent: true,
      opacity: 0.72,
    }));
    this.aimBeam = new THREE.Line(beamGeo, this.beamMat);
    this.group.add(this.aimBeam);
  }

  hideAll() {
    this.arcDots.visible = false;
    this.groundRing.visible = false;
    this.subRing.visible = false;
    this.wallPreviewGroup.visible = false;
    this.aimBeam.visible = false;
  }

  snapObjectToTerrain(obj, x, z, yOffset = 0.14, world, tiltToNormal = true) {
    const mode = world.mode || 'pvp';
    const gy = getTerrainHeight(x, z, world.seed, mode);
    obj.position.set(x, gy + yOffset, z);
    if (tiltToNormal) {
      getTerrainNormal(x, z, world.seed, this.tmpNormal, mode);
      this.tmpVecNormal.set(this.tmpNormal.x, this.tmpNormal.y, this.tmpNormal.z).normalize();
      this.tmpQuat.setFromUnitVectors(UP, this.tmpVecNormal);
      obj.quaternion.copy(this.tmpQuat);
    } else {
      obj.rotation.set(0, 0, 0);
    }
  }

  update(heldSlot, localState, shoulderFloat, world, destroyedProps, wards, playersMap, enemiesList, localId, mode = 'pvp') {
    this.hideAll();
    if (!localState || !localState.alive || localState.downed || !world) {
      return { outOfRange: false, convergence: null };
    }

    const pose = computeCameraPose(localState, shoulderFloat, world, destroyedProps, wards);
    const targets = mode === 'horde' ? (enemiesList || []) : [...(playersMap ? playersMap.values() : [])];
    const convergence = computeCrosshairWorldHit(pose, 110, world, destroyedProps, wards, targets, localId);

    if (!heldSlot) {
      return { outOfRange: false, convergence, pose };
    }

    const spec = getSpellSpec(localState.element, heldSlot, mode);
    if (!spec) {
      return { outOfRange: false, convergence, pose };
    }

    const elCfg = mode === 'pvp' ? (CONFIG.elements[localState.element] || CONFIG.elements.fire) : null;
    const baseColor = elCfg ? elCfg.color : '#ff7b3b';
    const secColor = elCfg ? elCfg.secondaryColor : '#ffd257';

    let outOfRange = false;

    if (spec.aimType === 'arc' || spec.id === 'emberLob') {
      // Live dotted trajectory arc + landing blast-radius ring
      const vel = computeArcLaunchVelocity(convergence.shotDir, spec.speed, spec.upBoost || 4.2);
      const dtStep = 0.055;
      const g = spec.gravity || 16.0;
      let px = convergence.spawnOrigin.x;
      let py = convergence.spawnOrigin.y;
      let pz = convergence.spawnOrigin.z;
      let vx = vel.vx;
      let vy = vel.vy;
      let vz = vel.vz;

      let landX = px;
      let landZ = pz;
      const dummy = new THREE.Object3D();
      const zero = new THREE.Matrix4().makeScale(0, 0, 0);
      let hitFound = false;

      this.arcDots.visible = true;
      this.arcDots.material.color.set(secColor);

      for (let i = 0; i < this.arcDotCount; i++) {
        if (hitFound) {
          this.arcDots.setMatrixAt(i, zero);
          continue;
        }
        const p0 = { x: px, y: py, z: pz };
        vy -= g * dtStep;
        const p1 = { x: px + vx * dtStep, y: py + vy * dtStep, z: pz + vz * dtStep };
        const hit = traceSegmentWorld(p0, p1, spec.radius || 0.34, world, destroyedProps, wards);
        if (hit) {
          landX = hit.x;
          landZ = hit.z;
          hitFound = true;
          dummy.position.set(hit.x, hit.y, hit.z);
          dummy.scale.setScalar(0.8);
          dummy.updateMatrix();
          this.arcDots.setMatrixAt(i, dummy.matrix);
        } else {
          px = p1.x;
          py = p1.y;
          pz = p1.z;
          landX = px;
          landZ = pz;
          const fade = 1 - (i / this.arcDotCount) * 0.45;
          dummy.position.set(px, py, pz);
          dummy.scale.setScalar(fade);
          dummy.updateMatrix();
          this.arcDots.setMatrixAt(i, dummy.matrix);
        }
      }
      this.arcDots.instanceMatrix.needsUpdate = true;

      const blastR = spec.blastRadius || 4.0;
      this.groundRing.visible = true;
      this.groundRing.scale.setScalar(blastR);
      this.groundRingMat.color.set(baseColor);
      this.groundFillMat.color.set(baseColor);
      this.snapObjectToTerrain(this.groundRing, landX, landZ, 0.14, world, true);

      if (spec.fireRadius) {
        this.subRing.visible = true;
        this.subRing.scale.setScalar(spec.fireRadius);
        this.subRingMat.color.set(secColor);
        this.snapObjectToTerrain(this.subRing, landX, landZ, 0.16, world, true);
      }
    } else if (spec.aimType === 'ground') {
      const target = resolveGroundTarget(
        localState,
        pose,
        spec.maxRange || 55,
        spec.defaultDistance || 14,
        world,
        destroyedProps,
        wards
      );
      outOfRange = target.outOfRange;
      const ringColor = outOfRange ? '#ff4f45' : baseColor;
      this.groundRing.visible = true;
      this.groundRing.scale.setScalar(spec.radius || 5.0);
      this.groundRingMat.color.set(ringColor);
      this.groundFillMat.color.set(ringColor);
      this.snapObjectToTerrain(this.groundRing, target.x, target.z, 0.15, world, true);

      if (spec.fireRadius || spec.strikeRadius) {
        this.subRing.visible = true;
        this.subRing.scale.setScalar(spec.fireRadius || spec.strikeRadius);
        this.subRingMat.color.set(outOfRange ? '#ff8b78' : secColor);
        this.snapObjectToTerrain(this.subRing, target.x, target.z, 0.17, world, true);
      }
    } else if (spec.aimType === 'wall') {
      const target = resolveGroundTarget(
        localState,
        pose,
        spec.maxRange || 14,
        spec.defaultDistance || spec.placeDistance || 3.2,
        world,
        destroyedProps,
        wards
      );
      outOfRange = target.outOfRange;
      const rotY = Math.atan2(-(target.x - localState.x), -(target.z - localState.z));
      this.wallPreviewGroup.visible = true;
      this.wallPreviewGroup.position.set(target.x, target.y, target.z);
      this.wallPreviewGroup.rotation.set(0, -rotY, 0);
      this.wallPreviewGroup.scale.set(spec.width || 3.6, spec.height || 2.7, spec.thickness || 0.7);
      const wallCol = outOfRange ? '#ff4f45' : baseColor;
      this.wallBoxMat.color.set(wallCol);
      this.wallLineMat.color.set(outOfRange ? '#ff8b78' : secColor);
    } else if (spec.aimType === 'wave' || spec.aimType === 'slam') {
      const hLen = Math.hypot(pose.lookDir.x, pose.lookDir.z) || 1;
      const dx = pose.lookDir.x / hLen;
      const dz = pose.lookDir.z / hLen;
      const range = spec.maxRange || 20;
      const dummy = new THREE.Object3D();
      const zero = new THREE.Matrix4().makeScale(0, 0, 0);
      this.arcDots.visible = true;
      this.arcDots.material.color.set(baseColor);

      const dotSteps = 14;
      for (let i = 0; i < this.arcDotCount; i++) {
        if (i >= dotSteps) {
          this.arcDots.setMatrixAt(i, zero);
          continue;
        }
        const d = ((i + 1) / dotSteps) * range;
        const px = localState.x + dx * d;
        const pz = localState.z + dz * d;
        const py = getTerrainHeight(px, pz, world.seed, mode) + 0.35;
        dummy.position.set(px, py, pz);
        dummy.scale.setScalar(1.3);
        dummy.updateMatrix();
        this.arcDots.setMatrixAt(i, dummy.matrix);
      }
      this.arcDots.instanceMatrix.needsUpdate = true;

      const endX = localState.x + dx * range;
      const endZ = localState.z + dz * range;
      this.groundRing.visible = true;
      this.groundRing.scale.setScalar(spec.radius || 2.4);
      this.groundRingMat.color.set(baseColor);
      this.groundFillMat.color.set(baseColor);
      this.snapObjectToTerrain(this.groundRing, endX, endZ, 0.15, world, true);
    } else if (spec.aimType === 'chain') {
      const dist = Math.hypot(
        convergence.point.x - convergence.spawnOrigin.x,
        convergence.point.y - convergence.spawnOrigin.y,
        convergence.point.z - convergence.spawnOrigin.z
      );
      outOfRange = dist > (spec.maxRange || 80);
      this.aimBeam.visible = true;
      const posAttr = this.aimBeam.geometry.attributes.position;
      posAttr.setXYZ(0, convergence.spawnOrigin.x, convergence.spawnOrigin.y, convergence.spawnOrigin.z);
      posAttr.setXYZ(1, convergence.point.x, convergence.point.y, convergence.point.z);
      posAttr.needsUpdate = true;
      this.beamMat.color.set(outOfRange ? '#ff5c4a' : baseColor);

      if (convergence.hitKind === 'target' || convergence.hitKind === 'well_pillar') {
        this.groundRing.visible = true;
        this.groundRing.scale.setScalar(spec.chainRadius || 8.0);
        this.groundRingMat.color.set(baseColor);
        this.groundFillMat.color.set(baseColor);
        this.snapObjectToTerrain(this.groundRing, convergence.point.x, convergence.point.z, 0.16, world, true);
      }
    }

    return { outOfRange, convergence, pose };
  }

  dispose() {
    this.scene.remove(this.group);
    for (const d of this.disposables) {
      if (d && typeof d.dispose === 'function') d.dispose();
    }
    this.disposables = [];
  }
}
