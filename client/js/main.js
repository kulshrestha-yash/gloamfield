// Main client entry point for GLOAMFIELD.
// Wires procedural textures + loading bar, afternoon renderer, world builder,
// Free Fire auto-aim, 3D debris destruction, desktop/mobile multi-touch input,
// consolidated burger menu, fullscreen toggle, visibility recovery, VFX, audio, and HUD.

import * as THREE from 'three';
import { CONFIG } from '/shared/config.js';
import { generateWorld } from '/shared/worldGen.js';
import { traceSegmentWorld } from '/shared/physics.js';
import { MSG, GAME_EVENT } from '/shared/protocol.js';

import { createProceduralTextures } from './ProceduralTextures.js';
import { GameRenderer } from './Renderer.js';
import { WorldBuilder } from './WorldBuilder.js';
import { PlayerMesh } from './PlayerMesh.js';
import { InputController } from './InputController.js';
import { ClientPrediction } from './Prediction.js';
import { NetworkClient } from './NetworkClient.js';
import { VFXManager } from './VFXManager.js';
import { AudioManager } from './AudioManager.js';
import { HUD } from './HUD.js';
import { AimAssist } from './AimAssist.js';

class GloamfieldClient {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.hud = new HUD();
    this.audio = new AudioManager();
    this.prediction = new ClientPrediction();
    this.aimAssist = new AimAssist();

    this.renderer = new GameRenderer(this.canvas, (lost) => {
      this.hud.setContextLost(lost);
    });

    this.network = new NetworkClient({
      onMessage: (msg) => this.handleServerMessage(msg),
      onDisconnect: () => this.handleDisconnect(),
      onReconnect: () => this.handleReconnect(),
    });

    this.input = new InputController(
      this.canvas,
      (spell) => this.handleLocalCast(spell),
      (show) => this.handleScoreboardToggle(show),
      () => this.togglePauseMenu()
    );

    this.textures = null;
    this.world = null;
    this.worldBuilder = null;
    this.vfx = null;
    this.playerMeshes = new Map();
    this.destroyedProps = new Set();
    this.wards = [];

    this.roomCode = null;
    this.playerId = null;
    this.hostId = null;
    this.killTarget = Number(localStorage.getItem('gloam_kill_target')) || CONFIG.network.defaultKillTarget;
    this.gameState = 'lobby';
    this.leaderId = null;
    this.lastDeathRecap = { killerName: 'Unknown', spell: 'Spell' };
    this.latestPlayersList = [];
    this.latestStorm = null;

    this.portraitAllowed = false;
    this.pauseOpen = false;
    this.resetFrameClock = false;

    this.inputSeq = 0;
    this.inputSendAccum = 0;
    this.localCooldowns = {};

    this.fps = 60;
    this.fpsAccum = 0;
    this.fpsFrames = 0;

    this.initWithLoading();
  }

  initWithLoading() {
    const loadOverlay = document.getElementById('loading-overlay');
    const loadBar = document.getElementById('loading-bar');
    const loadLabel = document.getElementById('loading-label');

    requestAnimationFrame(() => {
      this.textures = createProceduralTextures((pct, label) => {
        if (loadBar) loadBar.style.width = `${Math.round(pct * 100)}%`;
        if (loadLabel) loadLabel.textContent = label;
      });

      this.setupLobbyUI();
      this.setupPauseAndMobileUI();
      this.setupVisibilityHandlers();
      this.buildClientWorld(CONFIG.world.defaultSeed);

      if (loadOverlay) loadOverlay.classList.add('hidden');
      document.getElementById('lobby-overlay').classList.remove('hidden');

      this.connectAndCheckQueryParams();
      this.startLoop();
    });
  }

  buildClientWorld(seed) {
    if (this.worldBuilder) this.worldBuilder.dispose();
    if (this.vfx) this.vfx.dispose();
    for (const pm of this.playerMeshes.values()) pm.dispose();
    this.playerMeshes.clear();
    this.destroyedProps.clear();
    this.wards = [];

    this.world = generateWorld(seed);
    this.worldBuilder = new WorldBuilder(this.renderer.scene, this.world, this.textures, this.input.isTouch);
    this.vfx = new VFXManager(this.renderer.scene, this.world, this.textures);
    this.hud.initCompass(this.world);
  }

  setupLobbyUI() {
    this.lobbyOverlay = document.getElementById('lobby-overlay');
    this.lobbyHome = document.getElementById('lobby-home');
    this.lobbyRoom = document.getElementById('lobby-room');
    this.lobbyError = document.getElementById('lobby-error');

    this.nameInput = document.getElementById('player-name');
    this.killTargetRange = document.getElementById('kill-target');
    this.killTargetVal = document.getElementById('kill-target-val');
    this.roomCodeInput = document.getElementById('room-code-input');

    this.roomCodeDisplay = document.getElementById('room-code-display');
    this.roomKillTarget = document.getElementById('room-kill-target');
    this.roomKillTargetVal = document.getElementById('room-kill-target-val');
    this.roomPlayerList = document.getElementById('room-player-list');
    this.btnStartMatch = document.getElementById('btn-start-match');
    this.waitingHostMsg = document.getElementById('waiting-host-msg');

    const savedName = localStorage.getItem('gloam_name') || `Wizard${Math.floor(10 + Math.random() * 89)}`;
    this.nameInput.value = savedName;

    this.killTargetRange.value = String(this.killTarget);
    this.killTargetVal.textContent = String(this.killTarget);

    this.killTargetRange.addEventListener('input', () => {
      this.killTargetVal.textContent = this.killTargetRange.value;
      localStorage.setItem('gloam_kill_target', this.killTargetRange.value);
    });

    this.roomKillTarget.addEventListener('input', () => {
      this.roomKillTargetVal.textContent = this.roomKillTarget.value;
      this.network.send({ type: MSG.SET_KILL_TARGET, killTarget: Number(this.roomKillTarget.value) });
    });

    document.getElementById('btn-create').addEventListener('click', () => {
      this.audio.unlock();
      const name = this.saveName();
      this.lobbyError.textContent = '';
      this.network.send({
        type: MSG.CREATE_ROOM,
        name,
        killTarget: Number(this.killTargetRange.value),
      });
    });

    document.getElementById('btn-join').addEventListener('click', () => {
      this.audio.unlock();
      const name = this.saveName();
      const code = this.roomCodeInput.value.trim().toUpperCase();
      if (code.length !== 4) {
        this.lobbyError.textContent = 'Enter a 4-letter room code.';
        return;
      }
      this.lobbyError.textContent = '';
      this.network.send({ type: MSG.JOIN_ROOM, code, name });
    });

    document.getElementById('btn-debug-solo').addEventListener('click', () => {
      this.audio.unlock();
      const name = this.saveName();
      this.network.send({ type: MSG.CREATE_ROOM, name, debug: true });
    });

    document.getElementById('btn-copy-link').addEventListener('click', () => {
      const url = `${location.origin}/?room=${this.roomCode}`;
      navigator.clipboard?.writeText(url);
      const btn = document.getElementById('btn-copy-link');
      btn.textContent = 'Copied!';
      setTimeout(() => (btn.textContent = 'Copy Invite Link'), 1500);
    });

    this.btnStartMatch.addEventListener('click', () => {
      this.audio.unlock();
      this.network.send({ type: MSG.START_MATCH });
    });

    document.getElementById('btn-rematch').addEventListener('click', () => {
      this.audio.unlock();
      this.network.send({ type: MSG.REMATCH });
    });
  }

  toggleFullscreen() {
    const doc = document;
    const root = doc.documentElement;
    const fsEl = doc.fullscreenElement || doc.webkitFullscreenElement;
    if (!fsEl) {
      const req = root.requestFullscreen || root.webkitRequestFullscreen;
      if (req) {
        Promise.resolve(req.call(root)).catch(() => {});
      }
    } else {
      const exit = doc.exitFullscreen || doc.webkitExitFullscreen;
      if (exit) {
        Promise.resolve(exit.call(doc)).catch(() => {});
      }
    }
  }

  setupPauseAndMobileUI() {
    this.pauseOverlay = document.getElementById('pause-overlay');
    this.rotateOverlay = document.getElementById('rotate-overlay');
    const btnMuteHud = document.getElementById('btn-hud-mute');
    const btnMuteSettings = document.getElementById('btn-settings-mute');
    const btnAutoAim = document.getElementById('btn-settings-autoaim');
    const btnCrouchMenu = document.getElementById('btn-menu-crouch');
    const btnFsHud = document.getElementById('btn-hud-fullscreen');
    const btnFsMenu = document.getElementById('btn-menu-fullscreen');
    const sensSlider = document.getElementById('opt-sensitivity');
    const sensVal = document.getElementById('opt-sens-val');
    const summaryEl = document.getElementById('pause-controls-summary');

    const canFullscreen = !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);
    if (!canFullscreen) {
      btnFsHud?.classList.add('hidden');
      btnFsMenu?.classList.add('hidden');
    }

    const syncSettingsUI = () => {
      const muted = this.audio.muted;
      if (btnMuteHud) btnMuteHud.textContent = muted ? '🔇' : '🔊';
      if (btnMuteSettings) btnMuteSettings.textContent = muted ? 'Sound: OFF' : 'Sound: ON';
      if (btnAutoAim) btnAutoAim.textContent = this.aimAssist.enabled ? 'Auto-Aim: ON' : 'Auto-Aim: OFF';
      if (btnCrouchMenu) btnCrouchMenu.textContent = this.input.touchCrouch ? 'Crouch: ON' : 'Crouch: OFF';
    };
    syncSettingsUI();

    if (sensSlider && sensVal) {
      sensSlider.value = String(this.input.sensitivityScale);
      sensVal.textContent = this.input.sensitivityScale.toFixed(1);
      sensSlider.addEventListener('input', () => {
        const v = Number(sensSlider.value);
        sensVal.textContent = v.toFixed(1);
        this.input.setSensitivityScale(v);
      });
    }

    if (summaryEl) {
      summaryEl.textContent = this.input.isTouch
        ? 'Touch: Left thumb floats to move (drag edge to sprint) • Drag right side to aim • Tap FIRE/Spells to cast with Auto-Aim.'
        : 'Desktop: WASD move • Shift sprint • C crouch • F attune • X swap shoulder • LMB/RMB/E/Q/R spells.';
    }

    document.getElementById('btn-hud-menu')?.addEventListener('click', () => this.togglePauseMenu(true));
    btnFsHud?.addEventListener('click', () => this.toggleFullscreen());
    btnFsMenu?.addEventListener('click', () => this.toggleFullscreen());

    btnMuteHud?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.toggleMute();
      syncSettingsUI();
    });
    btnMuteSettings?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.toggleMute();
      syncSettingsUI();
    });
    btnAutoAim?.addEventListener('click', () => {
      this.aimAssist.setEnabled(!this.aimAssist.enabled);
      syncSettingsUI();
    });

    document.getElementById('btn-menu-swap')?.addEventListener('click', () => {
      this.input.shoulder = this.input.shoulder === 1 ? -1 : 1;
    });
    btnCrouchMenu?.addEventListener('click', () => {
      this.input.touchCrouch = !this.input.touchCrouch;
      syncSettingsUI();
    });
    document.getElementById('btn-menu-board')?.addEventListener('click', () => {
      this.togglePauseMenu(false);
      this.hud.setScoreboardVisible(true, this.latestPlayersList, this.leaderId);
    });

    document.getElementById('btn-resume')?.addEventListener('click', () => this.togglePauseMenu(false));
    document.getElementById('btn-leave-match')?.addEventListener('click', () => {
      this.togglePauseMenu(false);
      location.href = location.pathname;
    });

    document.getElementById('btn-close-board')?.addEventListener('click', () => {
      this.hud.setScoreboardVisible(false);
    });

    document.getElementById('btn-portrait-anyway')?.addEventListener('click', () => {
      this.portraitAllowed = true;
      this.updateOrientationPrompt();
    });

    window.addEventListener('resize', () => this.updateOrientationPrompt());
    window.addEventListener('orientationchange', () => setTimeout(() => this.updateOrientationPrompt(), 80));
  }

  updateOrientationPrompt() {
    if (!this.rotateOverlay) return;
    const isPortrait = window.innerHeight > window.innerWidth;
    const shouldShow = this.gameState === 'playing' && this.input.isTouch && isPortrait && !this.portraitAllowed;
    this.rotateOverlay.classList.toggle('hidden', !shouldShow);
  }

  togglePauseMenu(forceOpen) {
    if (this.gameState !== 'playing') return;
    this.pauseOpen = forceOpen !== undefined ? forceOpen : !this.pauseOpen;
    this.input.paused = this.pauseOpen;
    this.pauseOverlay.classList.toggle('hidden', !this.pauseOpen);
    if (this.pauseOpen) {
      this.input.clearAllInputs();
      this.input.exitLock();
    }
  }

  setupVisibilityHandlers() {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.input.clearAllInputs();
        this.audio.onBackgrounded();
      } else {
        this.resetFrameClock = true;
        this.audio.onForegrounded();
      }
    });
    window.addEventListener('pagehide', () => {
      this.input.clearAllInputs();
      this.audio.onBackgrounded();
    });
  }

  saveName() {
    const name = this.nameInput.value.trim() || 'Wizard';
    localStorage.setItem('gloam_name', name);
    return name;
  }

  async connectAndCheckQueryParams() {
    try {
      await this.network.connect();
    } catch {
      this.lobbyError.textContent = 'Unable to connect to GLOAMFIELD server.';
      return;
    }

    const params = new URLSearchParams(location.search);
    if (params.has('debug')) {
      const name = this.saveName();
      this.network.send({ type: MSG.CREATE_ROOM, name, debug: true });
    } else if (params.get('room')) {
      const code = params.get('room').toUpperCase();
      this.roomCodeInput.value = code;
    }
  }

  handleDisconnect() {
    this.input.clearAllInputs();
    this.hud.setNetDisconnected(this.gameState === 'playing');
    if (this.gameState === 'lobby') {
      this.lobbyError.textContent = 'Connection lost — attempting to reconnect...';
    }
  }

  handleReconnect() {
    this.hud.setNetDisconnected(false);
    this.lobbyError.textContent = '';
    if (this.gameState === 'playing' && this.roomCode) {
      this.network.send({ type: MSG.JOIN_ROOM, code: this.roomCode, name: this.saveName() });
    }
  }

  handleServerMessage(msg) {
    switch (msg.type) {
      case MSG.ROOM_ERROR:
        this.lobbyError.textContent = msg.message;
        break;

      case MSG.ROOM_JOINED:
        this.roomCode = msg.code;
        this.playerId = msg.playerId;
        this.hostId = msg.hostId;
        this.killTarget = msg.killTarget;
        this.lobbyHome.classList.add('hidden');
        this.lobbyRoom.classList.remove('hidden');
        this.roomCodeDisplay.textContent = msg.code;
        this.roomKillTarget.value = msg.killTarget;
        this.roomKillTargetVal.textContent = msg.killTarget;
        if (msg.state === 'playing') {
          this.enterMatch(msg.seed, msg.killTarget);
        }
        break;

      case MSG.ROOM_STATE:
        this.hostId = msg.hostId;
        this.killTarget = msg.killTarget;
        this.latestPlayersList = msg.players;
        this.renderLobbyRoom(msg);
        break;

      case MSG.MATCH_START:
        this.hostId = msg.hostId;
        this.enterMatch(msg.seed, msg.killTarget);
        break;

      case MSG.GLOAM_FULL:
        if (this.worldBuilder) {
          this.worldBuilder.applyFullGloam(msg.data);
          for (const pid of msg.destroyedProps || []) {
            this.destroyedProps.add(pid);
            this.worldBuilder.setPropDestroyed(pid, true);
          }
          for (const w of msg.wards || []) {
            this.addWardFromServer(w);
          }
        }
        break;

      case MSG.GLOAM_DELTA:
        if (this.worldBuilder) {
          this.worldBuilder.applyGloamDelta(msg.pairs);
        }
        break;

      case MSG.SNAPSHOT:
        this.onSnapshot(msg);
        break;

      case MSG.EVENT:
        this.onGameEvent(msg.event, msg.data);
        break;
    }
  }

  renderLobbyRoom(msg) {
    const isHost = this.playerId === msg.hostId;
    this.btnStartMatch.classList.toggle('hidden', !isHost);
    this.waitingHostMsg.classList.toggle('hidden', isHost);
    document.getElementById('host-target-box').style.opacity = isHost ? '1' : '0.5';
    this.roomKillTarget.disabled = !isHost;
    this.roomKillTarget.value = msg.killTarget;
    this.roomKillTargetVal.textContent = msg.killTarget;

    this.roomPlayerList.innerHTML = '';
    for (const p of msg.players) {
      if (p.isDummy) continue;
      const chip = document.createElement('div');
      chip.className = 'player-chip';
      const crown = p.id === msg.hostId ? ' (Host)' : '';
      chip.innerHTML = `<span class="swatch" style="background:${p.color};color:${p.color}"></span><span>${this.hud.escape(p.name)}${crown}</span>`;
      this.roomPlayerList.appendChild(chip);
    }
  }

  enterMatch(seed, killTarget) {
    this.killTarget = killTarget;
    this.gameState = 'playing';
    this.localCooldowns = {};
    this.pauseOpen = false;
    this.input.paused = false;
    this.pauseOverlay?.classList.add('hidden');

    this.buildClientWorld(seed);

    this.lobbyOverlay.classList.add('hidden');
    this.hud.hideResults();
    this.hud.hideDeathRecap();
    this.hud.show(this.input.isTouch);
    this.updateOrientationPrompt();

    this.input.enabled = true;
  }

  onSnapshot(snap) {
    if (this.gameState !== 'playing') return;
    this.leaderId = snap.leaderId;
    this.latestStorm = snap.storm;
    this.latestPlayersList = snap.players;

    const me = snap.players.find((p) => p.id === this.playerId);
    if (me) {
      this.prediction.reconcile(me, this.world, this.destroyedProps, this.wards);
      if (!me.alive) {
        this.hud.showDeathRecap(
          this.lastDeathRecap.killerName,
          this.lastDeathRecap.spell,
          me.respawnTimer
        );
      } else {
        this.hud.hideDeathRecap();
      }
    }

    this.vfx.syncServerProjectiles(snap.projectiles || []);
  }

  addWardFromServer(w) {
    const spec = CONFIG.spells.stoneWard;
    this.wards.push({
      id: w.id,
      type: 'box',
      kind: 'ward',
      x: w.x,
      z: w.z,
      baseY: w.baseY,
      topY: w.baseY + spec.height + 0.5,
      halfW: spec.width * 0.5,
      halfD: spec.thickness * 0.5,
      rotY: w.rotY,
      cos: Math.cos(w.rotY),
      sin: Math.sin(w.rotY),
      hp: w.hp,
    });
    if (this.vfx) this.vfx.spawnWard(w);
  }

  onGameEvent(event, data) {
    const localPos = this.prediction.state;
    const dist = data.x !== undefined ? Math.hypot(data.x - localPos.x, data.z - localPos.z) : 0;

    switch (event) {
      case GAME_EVENT.SPELL_CAST:
        if (data.ownerId !== this.playerId) {
          this.audio.playCast(data.spell, dist);
          const casterMesh = this.playerMeshes.get(data.ownerId);
          if (casterMesh) casterMesh.triggerCastAnimation(data.spell);
          if (data.spell === 'windstep') {
            this.vfx.spawnWindstepBurst(data.x, data.y, data.z, data.color);
          }
        }
        break;

      case GAME_EVENT.PROJECTILE_HIT:
        this.vfx.spawnImpactFlash(data.x, data.y, data.z, data.color || '#7efce2');
        break;

      case GAME_EVENT.EXPLOSION:
        this.vfx.spawnExplosion(data.x, data.y, data.z, data.radius, data.fireDuration, data.fireRadius);
        this.audio.playExplosion(dist, false);
        if (dist < 18) this.renderer.triggerShake((1 - dist / 18) * 0.35, 0.25);
        break;

      case GAME_EVENT.DAMAGE:
        if (data.hitConfirm) {
          this.hud.triggerHitMarker();
          this.audio.playHitMarker();
        } else if (data.victimId === this.playerId) {
          this.hud.triggerDamageDirection(data.srcX, data.srcZ, localPos);
          this.renderer.triggerShake(0.22, 0.16);
        }
        break;

      case GAME_EVENT.KILL:
        this.hud.addKillFeed(data, this.input.isTouch);
        this.vfx.spawnBurst(data.x, data.y + 1, data.z, 34, 12, 0.78, 1.4, data.victimColor || '#ff8866', 10);
        if (data.killerId === this.playerId) {
          this.audio.playKillChime();
        }
        if (data.victimId === this.playerId) {
          this.lastDeathRecap = { killerName: data.killerName, spell: data.spell };
        }
        break;

      case GAME_EVENT.WARD_SPAWNED:
        this.addWardFromServer(data);
        if (data.ownerId !== this.playerId) {
          this.audio.playCast('stoneWard', dist);
          const casterMesh = this.playerMeshes.get(data.ownerId);
          if (casterMesh) casterMesh.triggerCastAnimation('stoneWard');
        }
        break;

      case GAME_EVENT.WARD_DESTROYED:
        this.wards = this.wards.filter((w) => w.id !== data.id);
        this.vfx.destroyWard(data.id, data.x, data.y, data.z);
        break;

      case GAME_EVENT.CATACLYSM_WARNING: {
        this.vfx.spawnCataclysmWarning(data);
        this.audio.playCataclysmWarning();
        const casterMesh = this.playerMeshes.get(data.ownerId);
        if (casterMesh) casterMesh.triggerCastAnimation('cataclysm');
        break;
      }

      case GAME_EVENT.CATACLYSM_STRIKE:
        this.vfx.triggerCataclysmStrike(data);
        this.audio.playExplosion(dist, true);
        if (dist < 42) this.renderer.triggerShake((1 - dist / 42) * 0.9, 0.45);
        if (data.shattered) {
          for (const s of data.shattered) {
            this.destroyedProps.add(s.propId);
            this.worldBuilder.setPropDestroyed(s.propId, true);
          }
        }
        break;

      case GAME_EVENT.PROP_DESTROYED:
        this.destroyedProps.add(data.propId);
        this.worldBuilder.setPropDestroyed(data.propId, true);
        this.vfx.onPropDestroyed(data.propId, data.x, data.y, data.z, data.kind);
        break;

      case GAME_EVENT.PROP_RESTORED:
        this.destroyedProps.delete(data.propId);
        this.worldBuilder.setPropDestroyed(data.propId, false);
        this.vfx.onPropRestored(data.propId);
        break;

      case GAME_EVENT.LIGHTNING_WARNING:
        this.vfx.spawnLightningWarning(data);
        break;

      case GAME_EVENT.LIGHTNING_STRIKE:
        this.vfx.spawnLightningStrike(data);
        this.audio.playExplosion(dist, false);
        break;

      case GAME_EVENT.MATCH_OVER:
        this.gameState = 'ended';
        this.input.enabled = false;
        this.input.clearAllInputs();
        this.input.exitLock();
        this.pauseOverlay?.classList.add('hidden');
        this.rotateOverlay?.classList.add('hidden');
        this.hud.setScoreboardVisible(false);
        this.hud.updateAimLock(null);
        this.hud.showResults(data, this.playerId === this.hostId);
        break;
    }
  }

  handleLocalCast(spell) {
    if (this.gameState !== 'playing' || this.pauseOpen) return;
    const st = this.prediction.state;
    if (!st.alive || st.attuning) return;

    const spec = CONFIG.spells[spell];
    if (!spec) return;
    const cd = Math.max(this.localCooldowns[spell] || 0, (st.cooldowns && st.cooldowns[spell]) || 0);
    if (cd > 0.05) return;
    if (st.gloam < spec.cost) return;

    this.audio.unlock();
    this.localCooldowns[spell] = spec.cooldown;

    // Free Fire Auto-Aim snap on offensive casts if a visible enemy is locked
    let castYaw = this.input.yaw;
    let castPitch = this.input.pitch;
    let lockTargetId = null;
    let assistedTargetPoint = null;
    if (
      this.aimAssist.enabled &&
      this.aimAssist.currentLock &&
      (spell === 'sparkBolt' || spell === 'emberLob' || spell === 'cataclysm')
    ) {
      const assisted = this.aimAssist.getAimAnglesForTarget(this.renderer.camera, this.aimAssist.currentLock, spell);
      if (assisted) {
        castYaw = assisted.yaw;
        castPitch = assisted.pitch;
        this.input.yaw = assisted.yaw;
        this.input.pitch = assisted.pitch;
        lockTargetId = this.aimAssist.currentLock.player.id;
        assistedTargetPoint = assisted.targetPoint;
      }
    }

    const myMesh = this.playerMeshes.get(this.playerId);
    if (myMesh) myMesh.triggerCastAnimation(spell);

    this.network.send({
      type: MSG.CAST_SPELL,
      spell,
      yaw: castYaw,
      pitch: castPitch,
      shoulder: this.input.shoulder,
      lockTargetId,
    });

    const sinY = Math.sin(castYaw);
    const cosY = Math.cos(castYaw);
    const rightX = cosY;
    const rightZ = -sinY;
    const muzzle = {
      x: st.x + rightX * 0.42 * this.input.shoulder - sinY * 0.55,
      y: st.y + (st.crouching ? 0.95 : 1.42),
      z: st.z + rightZ * 0.42 * this.input.shoulder - cosY * 0.55,
    };

    let target = assistedTargetPoint;
    if (!target) {
      const cam = this.renderer.camera;
      const lookDir = {
        x: -sinY * Math.cos(castPitch),
        y: Math.sin(castPitch),
        z: -cosY * Math.cos(castPitch),
      };
      const camPos = { x: cam.position.x, y: cam.position.y, z: cam.position.z };
      const farEnd = {
        x: camPos.x + lookDir.x * 95,
        y: camPos.y + lookDir.y * 95,
        z: camPos.z + lookDir.z * 95,
      };
      const hit = traceSegmentWorld(camPos, farEnd, 0.08, this.world, this.destroyedProps, this.wards);
      target = hit || farEnd;
    }
    const dx = target.x - muzzle.x;
    const dy = target.y - muzzle.y;
    const dz = target.z - muzzle.z;
    const len = Math.hypot(dx, dy, dz) || 1;

    const myColor = (this.latestPlayersList.find((p) => p.id === this.playerId) || {}).color || '#52ffe0';
    this.vfx.spawnCosmeticCast(spell, muzzle, { x: dx / len, y: dy / len, z: dz / len }, myColor);
    this.audio.playCast(spell, 0);
  }

  handleScoreboardToggle(show) {
    if (this.gameState !== 'playing') return;
    this.hud.setScoreboardVisible(show, this.latestPlayersList, this.leaderId);
  }

  startLoop() {
    let prevTime = performance.now();
    const tick = (now) => {
      requestAnimationFrame(tick);
      if (this.resetFrameClock) {
        prevTime = now;
        this.resetFrameClock = false;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
      prevTime = now;
      const elapsedSec = now * 0.001;

      this.fpsFrames++;
      this.fpsAccum += dt;
      if (this.fpsAccum >= 0.5) {
        this.fps = Math.round(this.fpsFrames / this.fpsAccum);
        this.fpsFrames = 0;
        this.fpsAccum = 0;
      }

      if (this.gameState === 'playing' && this.world) {
        for (const k of Object.keys(this.localCooldowns)) {
          if (this.localCooldowns[k] > 0) this.localCooldowns[k] = Math.max(0, this.localCooldowns[k] - dt);
        }

        const interp = this.network.getInterpolatedState(this.playerId);
        const playersMap = interp ? interp.players : new Map();

        // Update Auto-Aim target lock & camera magnetism
        const lock = this.aimAssist.update(
          this.prediction.state,
          this.renderer.camera,
          playersMap,
          this.playerId,
          this.world,
          this.destroyedProps,
          this.wards,
          this.input.isTouch
        );
        this.aimAssist.applyCameraMagnetism(
          this.input,
          this.renderer.camera,
          dt,
          this.input.sparkHold,
          this.input.isTouch
        );
        this.hud.updateAimLock(lock);

        this.input.tickAutoFire(dt);
        const seq = ++this.inputSeq;
        const inp = this.input.sampleInput(seq);
        this.prediction.applyLocalInput(inp, dt, this.world, this.destroyedProps, this.wards);

        this.inputSendAccum += dt;
        if (this.inputSendAccum >= 1 / 30) {
          this.inputSendAccum = 0;
          this.network.send({ type: MSG.INPUT, ...inp });
        }

        const activeIds = new Set();
        for (const [id, pState] of playersMap.entries()) {
          activeIds.add(id);
          let pm = this.playerMeshes.get(id);
          if (!pm) {
            pm = new PlayerMesh(this.renderer.scene, id, pState.name, pState.color, id === this.playerId, this.textures);
            this.playerMeshes.set(id, pm);
          }

          const renderState = id === this.playerId ? this.prediction.state : pState;
          pm.updateFromState(renderState, dt, elapsedSec, id === this.leaderId, this.prediction.state);
        }

        for (const [id, pm] of this.playerMeshes.entries()) {
          if (!activeIds.has(id)) {
            pm.dispose();
            this.playerMeshes.delete(id);
          }
        }

        let deathTarget = null;
        const meServer = playersMap.get(this.playerId);
        if (meServer && !meServer.alive && meServer.killedById) {
          deathTarget = playersMap.get(meServer.killedById) || null;
        }

        this.renderer.updateCamera(
          this.prediction.state,
          dt,
          this.world,
          this.destroyedProps,
          this.wards,
          deathTarget,
          elapsedSec
        );

        this.vfx.update(dt, this.latestStorm);
        this.worldBuilder.update(elapsedSec, this.renderer.camera.position);

        const inStorm =
          this.latestStorm &&
          Math.hypot(this.prediction.state.x - this.latestStorm.x, this.prediction.state.z - this.latestStorm.z) <=
            this.latestStorm.r;

        this.audio.updateContinuous(
          this.prediction.state.gloam,
          this.prediction.state.hp,
          this.prediction.state.alive,
          this.prediction.state.attuning,
          dt
        );

        this.hud.update(
          dt,
          this.prediction.state,
          this.killTarget,
          this.roomCode,
          this.network.pingMs,
          this.fps,
          this.input.locked,
          inStorm,
          this.playerId === this.leaderId,
          this.input.isTouch
        );
      } else {
        const a = elapsedSec * 0.08;
        if (this.renderer.skyMat) this.renderer.skyMat.uniforms.uTime.value = elapsedSec;
        this.renderer.camera.position.set(Math.cos(a) * 38, 15, Math.sin(a) * 38);
        this.renderer.camera.lookAt(0, 3, 0);
        this.renderer.skyMesh.position.copy(this.renderer.camera.position);
        if (this.worldBuilder) {
          this.worldBuilder.update(elapsedSec, this.renderer.camera.position);
        }
      }

      this.renderer.render();
    };
    requestAnimationFrame(tick);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new GloamfieldClient();
});
