// Three.js scene with bright Afternoon sky/clouds/lighting, crisp visibility,
// adaptive mobile quality, WebGL context recovery, and over-the-shoulder camera collision.

import * as THREE from 'three';
import { CONFIG } from '/shared/config.js';
import { traceSegmentWorld } from '/shared/physics.js';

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
    // Bright sunlit afternoon atmospheric mist
    this.fogColor = new THREE.Color('#c7dff0');
    this.scene.fog = new THREE.Fog(this.fogColor, CONFIG.world.fogNear, CONFIG.world.fogFar);
    this.scene.background = this.fogColor;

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

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyMesh = new THREE.Mesh(skyGeo, this.skyMat);
    this.scene.add(this.skyMesh);

    // Bright afternoon sky + bounce fill so everything is clearly readable
    const hemi = new THREE.HemisphereLight('#b8e2ff', '#5e7a42', 1.2);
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

  triggerShake(intensity, duration) {
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    this.shakeTimer = Math.max(this.shakeTimer, duration);
  }

  updateCamera(targetState, dt, world, destroyedProps, wards, deathCamTarget = null, timeSec = 0) {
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

    this.currentShoulder += (targetState.shoulder - this.currentShoulder) * Math.min(1, dt * 14);

    const eyeH = targetState.crouching ? camCfg.heightCrouching : camCfg.heightStanding;
    const pivot = {
      x: targetState.x,
      y: targetState.y + eyeH,
      z: targetState.z,
    };

    const cosP = Math.cos(targetState.pitch);
    const sinP = Math.sin(targetState.pitch);
    const sinY = Math.sin(targetState.yaw);
    const cosY = Math.cos(targetState.yaw);

    const lookDir = {
      x: -sinY * cosP,
      y: sinP,
      z: -cosY * cosP,
    };
    const right = { x: cosY, y: 0, z: -sinY };

    const desired = {
      x: pivot.x - lookDir.x * camCfg.distance + right.x * camCfg.shoulderOffset * this.currentShoulder,
      y: pivot.y - lookDir.y * camCfg.distance + 0.15,
      z: pivot.z - lookDir.z * camCfg.distance + right.z * camCfg.shoulderOffset * this.currentShoulder,
    };

    let finalCam = desired;
    if (world) {
      const hit = traceSegmentWorld(pivot, desired, camCfg.collisionRadius, world, destroyedProps, wards);
      if (hit) {
        finalCam = {
          x: hit.x + lookDir.x * 0.16,
          y: Math.max(hit.y + 0.1, pivot.y - 0.5),
          z: hit.z + lookDir.z * 0.16,
        };
      }
    }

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
