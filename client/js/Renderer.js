// Three.js scene with bright Afternoon sky/clouds/lighting, crisp visibility,
// adaptive mobile quality, WebGL context recovery, and over-the-shoulder camera collision.

import * as THREE from 'three';
import { CONFIG } from '/shared/config.js';
import { clamp, computeCameraPose, computeCrosshairWorldHit } from '/shared/physics.js';
import { getTerrainHeight } from '/shared/heightmap.js';

export class GameRenderer {
  constructor(canvas, onContextStatus) {
    this.canvas = canvas;
    this.onContextStatus = onContextStatus;
    this.isTouch = ('ontouchstart' in window) || navigator.maxTouchPoints > 0;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !this.isTouch || window.devicePixelRatio <= 2,
      powerPreference: 'high-performance',
    });
    const maxDpr = this.isTouch ? 1.75 : 2;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;

    this.scene = new THREE.Scene();
    // Bright sunlit afternoon atmospheric mist (shifts toward rose-twilight during Proposal)
    this.dayFogColor = new THREE.Color('#c7dff0');
    this.twilightFogColor = new THREE.Color('#3d2240');
    this.fogColor = this.dayFogColor.clone();
    this.scene.fog = new THREE.Fog(this.fogColor, CONFIG.world.fogNear, CONFIG.world.fogFar);
    this.scene.background = this.fogColor;
    this.proposalTwilight = 0;

    this.camera = new THREE.PerspectiveCamera(
      CONFIG.camera.fov,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.1,
      280
    );

    this.setupSkyAndLights();

    this.currentShoulder = 1;
    this.smoothCamPos = new THREE.Vector3(0, 5, 10);
    this.smoothLookAt = new THREE.Vector3(0, 2, 0);
    this.shakeTimer = 0;
    this.shakeIntensity = 0;
    this.contextLost = false;

    window.addEventListener('resize', () => this.onResize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.onResize(), 80));
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', () => this.onResize());
    }

    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      if (this.onContextStatus) this.onContextStatus(true);
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      if (this.onContextStatus) this.onContextStatus(false);
    });
  }

  setupSkyAndLights() {
    // Bright sunlit afternoon sky dome with procedural drifting clouds
    const skyGeo = new THREE.SphereGeometry(250, 32, 20);
    const sunDir = new THREE.Vector3(-0.55, 0.62, -0.56).normalize(); // High afternoon sun
    this.sunDir = sunDir;

    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uSunDir: { value: sunDir },
        uTime: { value: 0 },
        uProposalMix: { value: 0 },
      },
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        uniform float uTime;
        uniform float uProposalMix;
        varying vec3 vWorldDir;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash(i);
          float b = hash(i + vec2(1.0, 0.0));
          float c = hash(i + vec2(0.0, 1.0));
          float d = hash(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += a * noise(p);
            p *= 2.04;
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec3 d = normalize(vWorldDir);
          float h = clamp(d.y, 0.0, 1.0);
          vec3 horizon = vec3(0.79, 0.88, 0.95);
          vec3 midSky = vec3(0.45, 0.72, 0.96);
          vec3 zenith = vec3(0.22, 0.50, 0.87);

          vec3 col = mix(horizon, midSky, smoothstep(0.0, 0.28, h));
          col = mix(col, zenith, smoothstep(0.26, 0.85, h));

          // Distant sunlit valley mountain silhouettes
          float ang = atan(d.z, d.x);
          float mtnH = 0.035 + 0.055 * noise(vec2(ang * 4.5, 1.3)) + 0.025 * noise(vec2(ang * 11.0, 4.7));
          if (d.y < mtnH && d.y > -0.15) {
            float ridgeShade = smoothstep(-0.02, mtnH, d.y);
            vec3 mtnCol = mix(vec3(0.55, 0.70, 0.84), vec3(0.36, 0.52, 0.68), ridgeShade);
            col = mix(col, mtnCol, 0.85);
          }

          // Fluffy afternoon clouds
          if (d.y > 0.04) {
            vec2 cloudUv = d.xz / (d.y + 0.18) * 1.45 + vec2(uTime * 0.012, uTime * 0.006);
            float c = fbm(cloudUv);
            float cloudMask = smoothstep(0.50, 0.75, c) * smoothstep(0.04, 0.22, d.y);
            col = mix(col, vec3(0.99, 0.98, 0.96), cloudMask * 0.82);
          }

          float sunDot = max(dot(d, uSunDir), 0.0);
          col += vec3(1.0, 0.92, 0.75) * pow(sunDot, 16.0) * 0.35;
          col += vec3(1.0, 0.98, 0.88) * smoothstep(0.997, 0.9993, sunDot) * 1.5;

          if (uProposalMix > 0.001) {
            vec3 twHorizon = vec3(0.92, 0.56, 0.48);
            vec3 twMid = vec3(0.48, 0.20, 0.42);
            vec3 twZenith = vec3(0.08, 0.06, 0.18);
            vec3 twCol = mix(twHorizon, twMid, smoothstep(0.0, 0.25, h));
            twCol = mix(twCol, twZenith, smoothstep(0.24, 0.78, h));

            // Procedural twinkling twilight stars
            if (d.y > 0.08) {
              vec2 starGrid = floor((d.xz / (d.y + 0.35)) * 120.0);
              float st = hash(starGrid);
              if (st > 0.986) {
                float tw = 0.55 + 0.45 * sin(uTime * 3.5 + st * 90.0);
                twCol += vec3(1.0, 0.92, 0.82) * tw * smoothstep(0.08, 0.35, d.y);
              }
            }
            col = mix(col, twCol, uProposalMix);
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyMesh = new THREE.Mesh(skyGeo, this.skyMat);
    this.scene.add(this.skyMesh);

    // Bright afternoon sky + bounce fill so everything is clearly readable
    const hemi = new THREE.HemisphereLight('#b8e2ff', '#5e7a42', 1.2);
    this.hemiLight = hemi;
    this.scene.add(hemi);

    // Cool sky rim light opposite the sun for crisp 3D depth on silhouettes
    const rim = new THREE.DirectionalLight('#9ad5ff', 0.58);
    rim.position.set(-sunDir.x * 100, 45, -sunDir.z * 100);
    this.scene.add(rim);

    // Warm crisp afternoon sun
    const sun = new THREE.DirectionalLight('#fff2d6', 2.4);
    sun.position.copy(sunDir).multiplyScalar(130);
    sun.castShadow = true;
    const shadowRes = this.isTouch ? 1024 : 2048;
    sun.shadow.mapSize.set(shadowRes, shadowRes);
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 260;
    const d = 82;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0005;
    this.sunLight = sun;
    this.scene.add(sun);
    this.scene.add(sun.target);
  }

  setProposalTwilight(targetMix, dt) {
    this.proposalTwilight += (targetMix - this.proposalTwilight) * Math.min(1, dt * 2.2);
    const m = this.proposalTwilight;
    if (this.skyMat) {
      this.skyMat.uniforms.uProposalMix.value = m;
    }
    this.fogColor.copy(this.dayFogColor).lerp(this.twilightFogColor, m);
    if (this.hemiLight) {
      this.hemiLight.intensity = 1.2 - m * 0.45;
    }
    if (this.sunLight) {
      this.sunLight.intensity = 2.4 - m * 1.1;
    }
    return this.fogColor;
  }

  updateProposalCamera(yashState, partnerState, timeSec, dt, proposalElapsed = 0, choice = null) {
    if (this.skyMat) {
      this.skyMat.uniforms.uTime.value = timeSec;
    }
    if (!yashState || !partnerState) return;
    if (this.proposalTwilight < 0.02) {
      this.smoothCamPos.copy(this.camera.position);
      this.smoothLookAt.set(yashState.x, yashState.y + 1.0, yashState.z);
    }

    const dx = partnerState.x - yashState.x;
    const dz = partnerState.z - yashState.z;
    const len = Math.hypot(dx, dz) || 1;
    const fx = dx / len;
    const fz = dz / len;
    // Perpendicular side offset so Shruti doesn't block Yash in her own closeup view
    const sx = -fz;
    const sz = fx;

    const u = Math.min(1, Math.max(0, proposalElapsed / 3.0));
    const ease = u * u * (3 - 2 * u);

    let desired;
    let lookAtTarget;
    if (choice === 'accept') {
      const midX = (yashState.x + partnerState.x) * 0.5;
      const midY = (yashState.y + partnerState.y) * 0.5 + 1.35;
      const midZ = (yashState.z + partnerState.z) * 0.5;
      const orbitA = Math.atan2(fz, fx) + Math.PI * 0.42 + Math.sin(timeSec * 0.4) * 0.14;
      desired = new THREE.Vector3(midX + Math.cos(orbitA) * 3.7, midY + 0.55, midZ + Math.sin(orbitA) * 3.7);
      lookAtTarget = new THREE.Vector3(midX, midY, midZ);
    } else {
      // Intimate 3/4 closeup from Shruti's side showing Yash kneeling slowly and offering the glowing rose
      const camFwd = 2.65 - ease * 0.55;
      const camSide = 1.25 - ease * 0.25;
      const camH = yashState.y + 1.48 - ease * 0.28;
      desired = new THREE.Vector3(
        yashState.x + fx * camFwd + sx * camSide,
        camH,
        yashState.z + fz * camFwd + sz * camSide
      );
      // Look between Yash's kneeling torso/face and his outstretched rose (positioned cleanly above bottom edge UI)
      lookAtTarget = new THREE.Vector3(
        yashState.x + fx * (0.2 + ease * 0.26),
        yashState.y + 0.72 - ease * 0.08,
        yashState.z + fz * (0.2 + ease * 0.26)
      );
    }

    this.smoothCamPos.lerp(desired, Math.min(1, dt * 2.8));
    this.smoothLookAt.lerp(lookAtTarget, Math.min(1, dt * 3.2));
    this.camera.position.copy(this.smoothCamPos);
    this.camera.lookAt(this.smoothLookAt);
    this.skyMesh.position.copy(this.camera.position);
  }

  updateTreeCottageCamera(tc, elapsed, dt, timeSec, world, leftPos, rightPos, targetState = null) {
    if (this.skyMat) {
      this.skyMat.uniforms.uTime.value = timeSec;
    }
    if (!tc) return;

    if (elapsed < 0.08) {
      this.smoothCamPos.copy(this.camera.position);
      const midX = leftPos && rightPos ? (leftPos.x + rightPos.x) * 0.5 : tc.x;
      const midY = leftPos && rightPos ? (leftPos.y + rightPos.y) * 0.5 + 1.2 : tc.y + 1.2;
      const midZ = leftPos && rightPos ? (leftPos.z + rightPos.z) * 0.5 : tc.z;
      this.smoothLookAt.set(midX, midY, midZ);
    }

    const toWorld = (lx, lyOff, lz) => {
      const wx = tc.x + lx * tc.cos - lz * tc.sin;
      const wz = tc.z + lx * tc.sin + lz * tc.cos;
      const gy = world ? getTerrainHeight(wx, wz, world.seed, world.mode || 'pvp') : tc.y;
      return new THREE.Vector3(wx, gy + lyOff, wz);
    };
    const smoothstep = (a, b, x) => {
      const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return u * u * (3 - 2 * u);
    };

    const boardFocus = toWorld(0, 1.72, -3.02);
    let desired;
    let lookTarget;

    if (elapsed < 3.6) {
      // Stage 1: Warm interior 3/4 doorway angle watching staffs lower, hands clasp, and walking inside
      const p = smoothstep(0.0, 3.6, elapsed);
      desired = toWorld(1.95 - p * 0.2, 1.65, 0.55 - p * 0.3);
      if (leftPos && rightPos) {
        lookTarget = new THREE.Vector3(
          (leftPos.x + rightPos.x) * 0.5,
          (leftPos.y + rightPos.y) * 0.5 + 1.18,
          (leftPos.z + rightPos.z) * 0.5
        );
      } else {
        lookTarget = toWorld(0, 1.22, 3.8 - p * 2.2);
      }
    } else if (elapsed < 5.5) {
      // Stage 2: Smooth pan past the hand-holding couple toward the glowing "I Love You Shruti" board
      const p = smoothstep(3.6, 5.5, elapsed);
      desired = toWorld(1.75 - p * 1.2, 1.65 + p * 0.07, 0.25 + p * 1.1);
      const midCouple = leftPos && rightPos
        ? new THREE.Vector3(
            (leftPos.x + rightPos.x) * 0.5,
            (leftPos.y + rightPos.y) * 0.5 + 1.25,
            (leftPos.z + rightPos.z) * 0.5
          )
        : toWorld(0, 1.3, -0.3);
      lookTarget = midCouple.clone().lerp(boardFocus, p);
    } else if (elapsed < 9.5) {
      // Stage 3 & 4: Pan & zoom into a warm close-up of the glowing "I Love You Shruti" board and hold
      const p = smoothstep(5.5, 7.9, elapsed);
      desired = toWorld(0.55 * (1 - p), 1.72 + p * 0.04, 1.35 - p * 2.45);
      lookTarget = boardFocus;
    } else {
      // Stage 5: Smoothly ease back toward normal gameplay camera angle
      const p = smoothstep(9.5, 10.6, elapsed);
      const closePos = toWorld(0, 1.76, -1.1);
      if (targetState) {
        const camCfg = CONFIG.camera;
        const sinY = Math.sin(targetState.yaw);
        const cosY = Math.cos(targetState.yaw);
        const cosP = Math.cos(targetState.pitch);
        const sinP = Math.sin(targetState.pitch);
        const lookDir = { x: -sinY * cosP, y: sinP, z: -cosY * cosP };
        const right = { x: cosY, y: 0, z: -sinY };
        const gameplayPos = new THREE.Vector3(
          targetState.x - lookDir.x * camCfg.distance + right.x * camCfg.shoulderOffset * this.currentShoulder,
          targetState.y + camCfg.heightStanding - lookDir.y * camCfg.distance + 0.15,
          targetState.z - lookDir.z * camCfg.distance + right.z * camCfg.shoulderOffset * this.currentShoulder
        );
        const gameplayLook = new THREE.Vector3(
          gameplayPos.x + lookDir.x * 24,
          gameplayPos.y + lookDir.y * 24,
          gameplayPos.z + lookDir.z * 24
        );
        desired = closePos.lerp(gameplayPos, p);
        lookTarget = boardFocus.clone().lerp(gameplayLook, p);
      } else {
        desired = closePos;
        lookTarget = boardFocus;
      }
    }

    this.smoothCamPos.lerp(desired, Math.min(1, dt * 3.4));
    this.smoothLookAt.lerp(lookTarget, Math.min(1, dt * 3.8));
    this.camera.position.copy(this.smoothCamPos);
    this.camera.lookAt(this.smoothLookAt);
    this.skyMesh.position.copy(this.camera.position);
  }

  triggerShake(intensity, duration) {
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    this.shakeTimer = Math.max(this.shakeTimer, duration);
  }

  updateCamera(
    targetState,
    dt,
    world,
    destroyedProps,
    wards,
    deathCamTarget = null,
    timeSec = 0,
    input = null,
    targets = null,
    localId = null
  ) {
    if (this.skyMat) {
      this.skyMat.uniforms.uTime.value = timeSec;
    }

    const camCfg = CONFIG.camera;
    const centerX = targetState ? targetState.x : 0;
    const centerZ = targetState ? targetState.z : 0;
    this.sunLight.position.set(
      centerX + this.sunDir.x * 105,
      this.sunDir.y * 105 + 15,
      centerZ + this.sunDir.z * 105
    );
    this.sunLight.target.position.set(centerX, 0, centerZ);
    this.sunLight.target.updateMatrixWorld();

    if (deathCamTarget) {
      const angle = performance.now() * 0.0006;
      const dist = 5.5;
      const desired = {
        x: deathCamTarget.x + Math.cos(angle) * dist,
        y: deathCamTarget.y + 3.0,
        z: deathCamTarget.z + Math.sin(angle) * dist,
      };
      this.smoothCamPos.lerp(new THREE.Vector3(desired.x, desired.y, desired.z), Math.min(1, dt * 8));
      this.smoothLookAt.lerp(new THREE.Vector3(deathCamTarget.x, deathCamTarget.y + 1.3, deathCamTarget.z), Math.min(1, dt * 10));
      this.camera.position.copy(this.smoothCamPos);
      this.camera.lookAt(this.smoothLookAt);
      this.skyMesh.position.copy(this.camera.position);
      return;
    }

    if (!targetState) return;

    const prevShoulder = this.currentShoulder;
    this.currentShoulder += (targetState.shoulder - this.currentShoulder) * Math.min(1, dt * 14);

    // Smooth Shoulder-Swap Compensation: keep crosshair locked on the exact 3D world point with zero drift
    if (Math.abs(this.currentShoulder - prevShoulder) > 1e-4 && world) {
      const oldPose = computeCameraPose(targetState, prevShoulder, world, destroyedProps, wards);
      const hit = computeCrosshairWorldHit(oldPose, 90, world, destroyedProps, wards, targets, localId);
      const lockDist = clamp(hit.dist, 4.0, 85.0);
      const anchor = {
        x: oldPose.camPos.x + oldPose.lookDir.x * lockDist,
        y: oldPose.camPos.y + oldPose.lookDir.y * lockDist,
        z: oldPose.camPos.z + oldPose.lookDir.z * lockDist,
      };
      const newPose = computeCameraPose(targetState, this.currentShoulder, world, destroyedProps, wards);
      const dx = anchor.x - newPose.camPos.x;
      const dy = anchor.y - newPose.camPos.y;
      const dz = anchor.z - newPose.camPos.z;
      const len = Math.hypot(dx, dy, dz) || 1;
      const compYaw = Math.atan2(-dx, -dz);
      const compPitch = clamp(Math.asin(clamp(dy / len, -0.95, 0.95)), camCfg.minPitch, camCfg.maxPitch);
      targetState.yaw = compYaw;
      targetState.pitch = compPitch;
      if (input) {
        input.yaw = compYaw;
        input.pitch = compPitch;
      }
    }

    const pose = computeCameraPose(targetState, this.currentShoulder, world, destroyedProps, wards);
    const finalCam = pose.camPos;
    const lookDir = pose.lookDir;

    this.camera.position.set(finalCam.x, finalCam.y, finalCam.z);

    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
      const mag = this.shakeIntensity * (this.shakeTimer / 0.45);
      this.camera.position.x += (Math.random() - 0.5) * mag;
      this.camera.position.y += (Math.random() - 0.5) * mag;
      if (this.shakeTimer === 0) this.shakeIntensity = 0;
    }

    this.camera.lookAt(
      this.camera.position.x + lookDir.x * 24,
      this.camera.position.y + lookDir.y * 24,
      this.camera.position.z + lookDir.z * 24
    );

    this.skyMesh.position.copy(this.camera.position);
  }

  onResize() {
    const w = window.visualViewport ? window.visualViewport.width : window.innerWidth;
    const h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  render() {
    if (this.contextLost) return;
    this.renderer.render(this.scene, this.camera);
  }
}
