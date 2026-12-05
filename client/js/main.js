// Main client entry point for GLOAMFIELD.
// Wires procedural textures + loading bar, afternoon renderer, world builder,
// Free Fire auto-aim, 3D debris destruction, desktop/mobile multi-touch input,
// consolidated burger menu, fullscreen toggle, visibility recovery, VFX, audio, and HUD.

import * as THREE from 'three';
import { CONFIG, getSlotFromSpell, getSpellSpec, sanitizeElement } from '/shared/config.js';
import { generateWorld } from '/shared/worldGen.js';
import {
  traceSegmentWorld,
  findNearestMorphableProp,
  getTreeCottageActorPose,
  computeCameraPose,
  computeCrosshairWorldHit,
} from '/shared/physics.js';
import { MSG, GAME_EVENT } from '/shared/protocol.js';

import { createProceduralTextures, loadOnlineAssetPack } from './ProceduralTextures.js';
import { GameRenderer } from './Renderer.js';
import { WorldBuilder } from './WorldBuilder.js';
import { PlayerMesh } from './PlayerMesh.js';
import { EnemyMeshManager } from './EnemyMesh.js';
import { InputController } from './InputController.js';
import { ClientPrediction } from './Prediction.js';
import { NetworkClient } from './NetworkClient.js';
import { VFXManager } from './VFXManager.js';
import { AudioManager } from './AudioManager.js';
import { HUD } from './HUD.js';
import { AimAssist } from './AimAssist.js';
import { AimSystem } from './AimSystem.js';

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
      () => this.togglePauseMenu(),
      (action) => this.handleSpecialAction(action),
      (slot) => this.handleAimStart(slot),
      () => {
        this.heldAimSlot = null;
      }
    );

    this.textures = null;
    this.world = null;
    this.worldBuilder = null;
    this.vfx = null;
    this.aimSystem = null;
    this.enemyMeshes = null;
    this.playerMeshes = new Map();
    this.destroyedProps = new Set();
    this.wards = [];

    this.roomCode = null;
    this.playerId = null;
    this.hostId = null;
    this.killTarget = Number(localStorage.getItem('gloam_kill_target')) || CONFIG.network.defaultKillTarget;
    this.mode = 'pvp';
    this.homeTab = 'pvp';
    this.homeShrutiMode = 'horde';
    this.bestOf = CONFIG.knockback.defaultBestOf;
    this.hordeDifficulty = CONFIG.horde.defaultDifficulty;
    this.selectedSkin = localStorage.getItem('gloam_skin') === 'shruti' ? 'shruti' : 'default';
    this.selectedElement = sanitizeElement(localStorage.getItem('gloam_element') || 'fire');
    this.heldAimSlot = null;

    this.gameState = 'lobby';
    this.leaderId = null;
    this.lastDeathRecap = { killerName: 'Unknown', spell: 'Spell' };
    this.latestPlayersList = [];
    this.latestStorm = null;
    this.latestHorde = null;
    this.latestKnockback = null;
    this.latestProphunt = null;
    this.latestProposal = null;
    this.latestTreeCottage = null;
    this.latestEnemies = [];
    this.proposalCaption = '';
    this.proposalAnimElapsed = 0;
    this.treeCottageAnimElapsed = 0;
    this.wasTreeActor = false;
    this.proposalModalPending = false;
    this.fireworkAccum = 0;
    this.celebrateMix = 0;
    this.canProposeNow = false;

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

    requestAnimationFrame(async () => {
      this.textures = createProceduralTextures((pct, label) => {
        if (loadBar) loadBar.style.width = `${Math.round(pct * 75)}%`;
        if (loadLabel) loadLabel.textContent = label;
      });

      await loadOnlineAssetPack(this.textures, (pct, label) => {
        if (loadBar) loadBar.style.width = `${Math.round(pct * 100)}%`;
        if (loadLabel) loadLabel.textContent = label;
      });

      this.setupLobbyUI();
      this.setupPauseAndMobileUI();
      this.setupVisibilityHandlers();
      this.buildClientWorld(CONFIG.world.defaultSeed, 'pvp');

      if (loadOverlay) loadOverlay.classList.add('hidden');
      document.getElementById('lobby-overlay').classList.remove('hidden');

      this.connectAndCheckQueryParams();
      this.startLoop();
    });
  }

  buildClientWorld(seed, mode = 'pvp') {
    if (this.worldBuilder) this.worldBuilder.dispose();
    if (this.vfx) this.vfx.dispose();
    if (this.aimSystem) this.aimSystem.dispose();
    if (this.enemyMeshes) {
      this.enemyMeshes.dispose();
      this.enemyMeshes = null;
    }
    for (const pm of this.playerMeshes.values()) pm.dispose();
    this.playerMeshes.clear();
    this.destroyedProps.clear();
    this.wards = [];

    this.world = generateWorld(seed, mode);
    this.worldBuilder = new WorldBuilder(this.renderer.scene, this.world, this.textures, this.input.isTouch);
    this.vfx = new VFXManager(this.renderer.scene, this.world, this.textures);
    this.aimSystem = new AimSystem(this.renderer.scene, this.textures);
    if (mode === 'horde') {
      this.enemyMeshes = new EnemyMeshManager(this.renderer.scene, this.textures);
    }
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

    this.proposalModal = document.getElementById('proposal-modal');
    this.proposalQuestion = document.getElementById('proposal-question');
    document.getElementById('propose-prompt')?.addEventListener('click', () => this.handleSpecialAction('propose'));
    document.getElementById('btn-proposal-accept')?.addEventListener('click', () => {
      this.audio.unlock();
      this.network.send({ type: MSG.PROPOSAL_CHOICE, choice: 'accept' });
      this.proposalModal?.classList.add('hidden');
    });
    document.getElementById('btn-proposal-reject')?.addEventListener('click', () => {
      this.audio.unlock();
      this.network.send({ type: MSG.PROPOSAL_CHOICE, choice: 'reject' });
      this.proposalModal?.classList.add('hidden');
    });

    const homePvpTab = document.getElementById('tab-home-pvp');
    const homeShrutiTab = document.getElementById('tab-home-shruti');
    const homePvpOpts = document.getElementById('home-pvp-opts');
    const homeShrutiOpts = document.getElementById('home-shruti-opts');
    const homeBestOfRow = document.getElementById('home-bestof-row');
    const homeBestOfSel = document.getElementById('home-best-of');
    const homeDiffRow = document.getElementById('home-diff-row');
    const hostSummaryNote = document.getElementById('host-summary-note');

    const syncHomeLobbyUI = () => {
      const isShruti = this.homeTab === 'shruti';
      homePvpTab?.classList.toggle('active', !isShruti);
      homeShrutiTab?.classList.toggle('active', isShruti);
      homePvpOpts?.classList.toggle('hidden', isShruti);
      homeShrutiOpts?.classList.toggle('hidden', !isShruti);
      homeDiffRow?.classList.toggle('hidden', !isShruti || this.homeShrutiMode !== 'horde');
      homeBestOfRow?.classList.toggle('hidden', !isShruti || this.homeShrutiMode !== 'knockback');
      document.querySelectorAll('#home-mode-cards .mode-card').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.mode === this.homeShrutiMode);
      });
      document.querySelectorAll('#home-diff-btns .diff-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.diff === this.hordeDifficulty);
      });
      document.querySelectorAll('#home-skin-btns .skin-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.skin === this.selectedSkin);
      });
      if (hostSummaryNote) {
        hostSummaryNote.textContent = isShruti
          ? `${CONFIG.modes[this.homeShrutiMode]?.label || 'For Shruti Mode'}`
          : 'Classic sunlit PvP free-for-all.';
      }
    };

    homePvpTab?.addEventListener('click', () => { this.homeTab = 'pvp'; syncHomeLobbyUI(); });
    homeShrutiTab?.addEventListener('click', () => { this.homeTab = 'shruti'; syncHomeLobbyUI(); });
    document.querySelectorAll('#home-mode-cards .mode-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.homeShrutiMode = btn.dataset.mode;
        syncHomeLobbyUI();
      });
    });
    document.querySelectorAll('#home-diff-btns .diff-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.hordeDifficulty = btn.dataset.diff;
        syncHomeLobbyUI();
      });
    });
    homeBestOfSel?.addEventListener('change', () => {
      this.bestOf = Number(homeBestOfSel.value) || 5;
    });
    document.querySelectorAll('#home-skin-btns .skin-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedSkin = btn.dataset.skin === 'shruti' ? 'shruti' : 'default';
        localStorage.setItem('gloam_skin', this.selectedSkin);
        syncHomeLobbyUI();
      });
    });

    // Live room tabs & skin switcher
    document.getElementById('tab-room-pvp')?.addEventListener('click', () => {
      this.network.send({ type: MSG.SET_MODE, mode: 'pvp' });
    });
    document.getElementById('tab-room-shruti')?.addEventListener('click', () => {
      const targetMode = CONFIG.shrutiModes.includes(this.mode) ? this.mode : 'horde';
      this.network.send({ type: MSG.SET_MODE, mode: targetMode, bestOf: this.bestOf, difficulty: this.hordeDifficulty });
    });
    document.querySelectorAll('#room-mode-cards .mode-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.network.send({ type: MSG.SET_MODE, mode: btn.dataset.mode, bestOf: this.bestOf, difficulty: this.hordeDifficulty });
      });
    });
    document.querySelectorAll('#room-diff-btns .diff-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.hordeDifficulty = btn.dataset.diff;
        this.network.send({ type: MSG.SET_MODE, mode: this.mode, bestOf: this.bestOf, difficulty: this.hordeDifficulty });
      });
    });
    const roomBestOfSel = document.getElementById('room-best-of');
    roomBestOfSel?.addEventListener('change', () => {
      this.bestOf = Number(roomBestOfSel.value) || 5;
      this.network.send({ type: MSG.SET_MODE, mode: this.mode, bestOf: this.bestOf, difficulty: this.hordeDifficulty });
    });
    document.querySelectorAll('#room-skin-btns .skin-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedSkin = btn.dataset.skin === 'shruti' ? 'shruti' : 'default';
        localStorage.setItem('gloam_skin', this.selectedSkin);
        this.network.send({ type: MSG.SET_SKIN, skin: this.selectedSkin });
      });
    });

    const kitSummaryEl = document.getElementById('home-element-kit');
    const syncElementUI = () => {
      document.querySelectorAll('#home-element-cards .el-card').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.element === this.selectedElement);
      });
      if (kitSummaryEl) {
        const kit = CONFIG.elementSpells[this.selectedElement];
        if (kit) {
          kitSummaryEl.textContent = `LMB ${kit.lmb.name} • RMB ${kit.rmb.name} • E ${kit.e.name} • Q ${kit.q.name} • R ${kit.r.name}`;
        }
      }
    };
    document.querySelectorAll('#home-element-cards .el-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedElement = sanitizeElement(btn.dataset.element);
        localStorage.setItem('gloam_element', this.selectedElement);
        syncElementUI();
      });
    });
    document.querySelectorAll('#room-element-cards .el-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedElement = sanitizeElement(btn.dataset.element);
        localStorage.setItem('gloam_element', this.selectedElement);
        this.network.send({ type: MSG.SET_ELEMENT, element: this.selectedElement });
      });
    });
    document.querySelectorAll('#death-element-cards .el-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        const el = sanitizeElement(btn.dataset.element);
        this.selectedElement = el;
        localStorage.setItem('gloam_element', el);
        this.network.send({ type: MSG.SET_ELEMENT, element: el });
        document.querySelectorAll('#death-element-cards .el-card').forEach((b) => {
          b.classList.toggle('active', b.dataset.element === el);
        });
      });
    });

    const savedName = localStorage.getItem('gloam_name') || `Wizard${Math.floor(10 + Math.random() * 89)}`;
    this.nameInput.value = savedName;
    syncHomeLobbyUI();
    syncElementUI();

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
      const createMode = this.homeTab === 'shruti' ? this.homeShrutiMode : 'pvp';
      const skinToSend = this.homeTab === 'shruti' ? this.selectedSkin : 'default';
      this.network.send({
        type: MSG.CREATE_ROOM,
        name,
        killTarget: Number(this.killTargetRange.value),
        mode: createMode,
        bestOf: this.bestOf,
        difficulty: this.hordeDifficulty,
        skin: skinToSend,
        element: this.selectedElement,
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
      this.network.send({ type: MSG.JOIN_ROOM, code, name, skin: this.selectedSkin, element: this.selectedElement });
    });

    document.getElementById('btn-debug-solo').addEventListener('click', () => {
      this.audio.unlock();
      const name = this.saveName();
      this.network.send({ type: MSG.CREATE_ROOM, name, debug: true, element: this.selectedElement });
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
      this.network.send({ type: MSG.CREATE_ROOM, name, debug: true, element: this.selectedElement });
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
      this.network.send({
        type: MSG.JOIN_ROOM,
        code: this.roomCode,
        name: this.saveName(),
        skin: this.selectedSkin,
        element: this.selectedElement,
      });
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
        this.mode = msg.mode || 'pvp';
        this.bestOf = msg.bestOf || CONFIG.knockback.defaultBestOf;
        this.hordeDifficulty = msg.difficulty || CONFIG.horde.defaultDifficulty;
        this.lobbyHome.classList.add('hidden');
        this.lobbyRoom.classList.remove('hidden');
        this.roomCodeDisplay.textContent = msg.code;
        this.roomKillTarget.value = msg.killTarget;
        this.roomKillTargetVal.textContent = msg.killTarget;
        if (msg.state === 'playing') {
          this.enterMatch(msg.seed, msg.killTarget, msg.mode || 'pvp', msg.bestOf);
        }
        break;

      case MSG.ROOM_STATE:
        this.hostId = msg.hostId;
        this.killTarget = msg.killTarget;
        this.mode = msg.mode || 'pvp';
        this.bestOf = msg.bestOf || CONFIG.knockback.defaultBestOf;
        if (msg.difficulty) this.hordeDifficulty = msg.difficulty;
        this.latestPlayersList = msg.players;
        this.renderLobbyRoom(msg);
        break;

      case MSG.MATCH_START:
        this.hostId = msg.hostId;
        this.mode = msg.mode || 'pvp';
        this.bestOf = msg.bestOf || CONFIG.knockback.defaultBestOf;
        if (msg.difficulty) this.hordeDifficulty = msg.difficulty;
        this.enterMatch(msg.seed, msg.killTarget, this.mode, this.bestOf);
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
          for (const z of msg.zones || []) {
            this.vfx?.spawnZone(z);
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
    const mode = msg.mode || 'pvp';
    const isShruti = CONFIG.shrutiModes.includes(mode);

    this.btnStartMatch.classList.toggle('hidden', !isHost);
    this.waitingHostMsg.classList.toggle('hidden', isHost);

    const badge = document.getElementById('room-mode-summary');
    if (badge) {
      badge.textContent = CONFIG.modes[mode]?.label || 'Standard PvP';
      badge.classList.toggle('shruti', isShruti);
    }

    const rTabPvp = document.getElementById('tab-room-pvp');
    const rTabShruti = document.getElementById('tab-room-shruti');
    rTabPvp?.classList.toggle('active', !isShruti);
    rTabShruti?.classList.toggle('active', isShruti);
    if (rTabPvp) rTabPvp.disabled = !isHost;
    if (rTabShruti) rTabShruti.disabled = !isHost;

    document.getElementById('host-target-box')?.classList.toggle('hidden', isShruti);
    document.getElementById('room-shruti-box')?.classList.toggle('hidden', !isShruti);
    document.getElementById('room-diff-row')?.classList.toggle('hidden', mode !== 'horde');
    document.getElementById('room-bestof-row')?.classList.toggle('hidden', mode !== 'knockback');
    document.getElementById('room-skin-box')?.classList.toggle('hidden', !isShruti);
    document.getElementById('room-element-box')?.classList.toggle('hidden', isShruti);

    document.getElementById('host-target-box').style.opacity = isHost ? '1' : '0.5';
    this.roomKillTarget.disabled = !isHost;
    this.roomKillTarget.value = msg.killTarget;
    this.roomKillTargetVal.textContent = msg.killTarget;

    document.querySelectorAll('#room-mode-cards .mode-card').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === mode);
      btn.disabled = !isHost;
    });
    const roomDiff = msg.difficulty || this.hordeDifficulty;
    document.querySelectorAll('#room-diff-btns .diff-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.diff === roomDiff);
      btn.disabled = !isHost;
    });
    const roomBestOfSel = document.getElementById('room-best-of');
    if (roomBestOfSel) {
      roomBestOfSel.value = String(msg.bestOf || 5);
      roomBestOfSel.disabled = !isHost;
    }

    const me = msg.players.find((p) => p.id === this.playerId);
    const mySkin = me ? me.skin : this.selectedSkin;
    document.querySelectorAll('#room-skin-btns .skin-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.skin === mySkin);
    });
    const myEl = me && me.element ? me.element : this.selectedElement;
    document.querySelectorAll('#room-element-cards .el-card').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.element === myEl);
    });

    this.roomPlayerList.innerHTML = '';
    for (const p of msg.players) {
      if (p.isDummy) continue;
      const chip = document.createElement('div');
      chip.className = 'player-chip';
      const crown = p.id === msg.hostId ? ' (Host)' : '';
      const skinTag = p.skin === 'shruti' ? ' • ✿ Shruti Skin' : '';
      const elName = !isShruti && p.element && CONFIG.elements[p.element] ? ` • ${CONFIG.elements[p.element].name}` : '';
      chip.innerHTML = `<span class="swatch" style="background:${p.color};color:${p.color}"></span><span>${this.hud.escape(p.name)}${crown}${elName}${skinTag}</span>`;
      this.roomPlayerList.appendChild(chip);
    }
  }

  enterMatch(seed, killTarget, mode = 'pvp', bestOf = CONFIG.knockback.defaultBestOf) {
    this.killTarget = killTarget;
    this.mode = mode || 'pvp';
    this.bestOf = bestOf || CONFIG.knockback.defaultBestOf;
    this.gameState = 'playing';
    this.localCooldowns = {};
    this.pauseOpen = false;
    this.input.paused = false;
    this.pauseOverlay?.classList.add('hidden');
    this.proposalModal?.classList.add('hidden');
    this.latestHorde = null;
    this.latestKnockback = null;
    this.latestProphunt = null;
    this.latestProposal = null;
    this.latestTreeCottage = null;
    this.latestEnemies = [];
    this.proposalCaption = '';
    this.proposalAnimElapsed = 0;
    this.treeCottageAnimElapsed = 0;
    this.wasTreeActor = false;
    this.proposalModalPending = false;
    this.celebrateMix = 0;
    this.renderer.setProposalTwilight(0, 10);

    this.buildClientWorld(seed, this.mode);

    this.lobbyOverlay.classList.add('hidden');
    this.hud.hideResults();
    this.hud.hideDeathRecap();
    this.hud.show(this.input.isTouch);
    this.updateOrientationPrompt();

    this.input.enabled = true;
  }

  onSnapshot(snap) {
    if (this.gameState !== 'playing') return;
    if (snap.mode) this.mode = snap.mode;
    this.leaderId = snap.leaderId;
    this.latestStorm = snap.storm;
    this.latestPlayersList = snap.players;
    this.latestHorde = snap.horde || null;
    this.latestKnockback = snap.knockback || null;
    this.latestProphunt = snap.prophunt || null;
    this.latestProposal = snap.proposal || null;
    this.latestTreeCottage = snap.treeCottage || null;
    if (Array.isArray(snap.enemies)) {
      this.latestEnemies = snap.enemies;
    }

    const proposalActive = !!(this.latestProposal && this.latestProposal.active);
    const treeCinematicActive = !!(this.latestTreeCottage && this.latestTreeCottage.active);
    const blindfoldedSeeker =
      this.mode === 'prophunt' &&
      this.latestProphunt &&
      this.latestProphunt.blindfoldTimer > 0 &&
      this.prediction.state.role === 'seeker';

    const me = snap.players.find((p) => p.id === this.playerId);
    if (me) {
      this.prediction.reconcile(
        me,
        this.world,
        this.destroyedProps,
        this.wards,
        proposalActive || treeCinematicActive || blindfoldedSeeker
      );
      if (this.mode === 'pvp' && !me.alive) {
        this.hud.showDeathRecap(
          this.lastDeathRecap.killerName,
          this.lastDeathRecap.spell,
          me.respawnTimer,
          this.mode,
          me.element,
          me.pendingElement
        );
      } else {
        this.hud.hideDeathRecap();
      }
    }

    this.vfx.syncServerProjectiles(snap.projectiles || []);
  }

  addWardFromServer(w) {
    const spec = CONFIG.spells.stoneWard;
    const width = w.width || spec.width;
    const height = w.height || spec.height;
    const thickness = w.thickness || spec.thickness;
    this.wards.push({
      id: w.id,
      type: 'box',
      kind: 'ward',
      x: w.x,
      z: w.z,
      baseY: w.baseY,
      topY: w.baseY + height + 0.5,
      halfW: width * 0.5,
      halfD: thickness * 0.5,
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
          if (
            data.spell === 'windstep' ||
            data.spell === 'flameDash' ||
            data.spell === 'mistStep' ||
            data.spell === 'earthenSurge' ||
            data.spell === 'voltBlink'
          ) {
            this.vfx.spawnWindstepBurst(data.x, data.y, data.z, data.color);
            if (data.spell === 'voltBlink' && data.tx !== undefined) {
              this.vfx.spawnChainLightning([{ from: { x: data.x, y: data.y, z: data.z }, to: { x: data.tx, y: data.ty, z: data.tz } }], data.color);
            }
          }
        }
        break;

      case GAME_EVENT.ZONE_SPAWNED:
        this.vfx.spawnZone(data);
        break;

      case GAME_EVENT.ZONE_REMOVED:
        this.vfx.removeZone(data.id);
        break;

      case GAME_EVENT.CHAIN_LIGHTNING:
        this.vfx.spawnChainLightning(data.segments, data.color);
        break;

      case GAME_EVENT.SEISMIC_SLAM:
        this.vfx.spawnSeismicSlam(data);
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
          this.hud.triggerHitMarker(data.hitType || 'normal');
          this.audio.playHitMarker(data.hitType || 'normal');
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
        if (this.world && this.world.treeCottage) {
          const tc = this.world.treeCottage;
          if (Math.hypot(data.x - tc.x, data.z - tc.z) <= (data.radius || 9) + 6.5) {
            this.vfx.spawnTreeCanopyPetalCascade(tc.x, tc.y, tc.z, 38);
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

      case GAME_EVENT.PLAYER_DOWNED:
        this.hud.addInfoNotice(`${data.playerName} is downed! Hold [F] nearby to revive`, '#ff7494');
        this.audio.playRoundHorn();
        break;

      case GAME_EVENT.PLAYER_REVIVED:
        this.hud.addInfoNotice(`${data.reviverName} revived ${data.playerName}!`, '#f28bb2');
        this.vfx.spawnMorphPoof(data.x, data.y, data.z);
        this.audio.playProposalChime();
        break;

      case GAME_EVENT.WAVE_START:
        this.hud.addInfoNotice(`Wave ${data.wave} Begins (${data.enemyCount} foes)`, '#f7c75c');
        this.audio.playRoundHorn();
        break;

      case GAME_EVENT.WAVE_CLEAR:
        this.hud.addInfoNotice(`Wave ${data.wave} Cleared! ${data.breatherDuration}s breather`, '#3df5d4');
        this.audio.playKillChime();
        break;

      case GAME_EVENT.ENEMY_HIT:
        this.vfx.spawnImpactFlash(data.x, data.y, data.z, data.color || '#a970ff');
        if (data.killed) {
          this.vfx.spawnBurst(data.x, data.y, data.z, 24, 10, 0.55, 1.3, data.color || '#a970ff', 8);
        }
        break;

      case GAME_EVENT.RING_OUT:
        this.hud.addInfoNotice(`${data.victimName} RINGED OUT (${data.pct}%)!`, '#ff8854');
        this.vfx.spawnBurst(data.x, data.y + 0.5, data.z, 36, 14, 0.9, 1.7, data.victimColor || '#ff6644', 6);
        this.audio.playExplosion(dist, false);
        break;

      case GAME_EVENT.ROUND_END:
        this.hud.addInfoNotice(`Round ${data.round}: ${data.winnerName} Wins!`, data.winnerColor || '#f7c75c');
        this.audio.playKillChime();
        break;

      case GAME_EVENT.MELEE_SWING:
        if (data.ownerId !== this.playerId) {
          const isHeavy = data.kind === 'meleeHeavy';
          const casterMesh = this.playerMeshes.get(data.ownerId);
          if (casterMesh) casterMesh.triggerCastAnimation(data.kind);
          this.vfx.spawnMeleeSlash(data.x, data.y, data.z, data.yaw, isHeavy, data.color);
          this.audio.playMeleeSwing(isHeavy, dist);
        }
        break;

      case GAME_EVENT.PROP_MORPH: {
        const pm = this.latestPlayersList.find((p) => p.id === data.playerId);
        if (pm) this.vfx.spawnMorphPoof(pm.x, pm.y, pm.z);
        this.audio.playMorphPoof();
        break;
      }

      case GAME_EVENT.PROPOSAL_START:
        this.audio.playProposalChime();
        this.proposalAnimElapsed = 0;
        this.proposalCaption = `${data.proposerName} kneels under the twilight sky...`;
        this.proposalModalPending = data.partnerId === this.playerId;
        if (this.proposalModalPending) {
          this.input.exitLock();
          if (this.proposalQuestion) {
            this.proposalQuestion.textContent = `${data.partnerName}, will you accept ${data.proposerName}'s rose?`;
          }
          // Let Shruti watch the slow kneel & rose extension closeup before fading in Accept/Reject
          this.proposalModal?.classList.add('hidden');
        }
        break;

      case GAME_EVENT.PROPOSAL_RESOLVE:
        this.proposalModalPending = false;
        this.proposalModal?.classList.add('hidden');
        if (data.choice === 'accept') {
          this.celebrateMix = 1.0;
          this.proposalCaption = 'She said YES! ✦';
          this.audio.playProposalChime();
          const proposer = this.latestPlayersList.find((p) => p.id === data.proposerId);
          const cx = proposer ? proposer.x : 0;
          const cy = proposer ? proposer.y : 2;
          const cz = proposer ? proposer.z : 0;
          this.vfx.spawnFireworkBurst(cx - 4, cy + 12, cz - 3);
          this.vfx.spawnFireworkBurst(cx + 4, cy + 14, cz + 2);
          this.audio.playFirework();
        } else {
          this.proposalCaption = '*Ribbit...* 🐸';
          this.audio.playRibbit();
          const proposer = this.latestPlayersList.find((p) => p.id === data.proposerId);
          if (proposer) {
            this.vfx.spawnBurst(proposer.x, proposer.y + 0.8, proposer.z, 32, 9, 0.75, 1.3, '#74ff9a', 5);
          }
        }
        break;

      case GAME_EVENT.PROPOSAL_END:
        this.proposalModalPending = false;
        this.proposalModal?.classList.add('hidden');
        this.proposalAnimElapsed = 0;
        this.proposalCaption = '';
        this.celebrateMix = 0;
        break;

      case GAME_EVENT.TREE_COTTAGE_START:
        this.treeCottageAnimElapsed = 0;
        this.wasTreeActor = data.leftId === this.playerId || data.rightId === this.playerId;
        this.audio.unlock();
        this.audio.playTreeCottageMelody();
        break;

      case GAME_EVENT.TREE_COTTAGE_END:
        this.treeCottageAnimElapsed = 0;
        if (this.wasTreeActor && data && Number.isFinite(data.targetYaw)) {
          this.input.yaw = data.targetYaw;
          this.input.pitch = 0.04;
        }
        this.wasTreeActor = false;
        break;

      case GAME_EVENT.MATCH_OVER:
        this.proposalModalPending = false;
        this.proposalAnimElapsed = 0;
        this.treeCottageAnimElapsed = 0;
        this.wasTreeActor = false;
        this.gameState = 'ended';
        this.input.enabled = false;
        this.input.clearAllInputs();
        this.input.exitLock();
        this.pauseOverlay?.classList.add('hidden');
        this.rotateOverlay?.classList.add('hidden');
        this.proposalModal?.classList.add('hidden');
        this.hud.setScoreboardVisible(false);
        this.hud.updateAimLock(null);
        this.hud.showResults(data, this.playerId === this.hostId);
        break;
    }
  }

  handleSpecialAction(action) {
    if (this.gameState !== 'playing' || this.pauseOpen) return;
    if (this.latestProposal && this.latestProposal.active) return;
    if (this.latestTreeCottage && this.latestTreeCottage.active) return;

    if (action === 'morph') {
      const st = this.prediction.state;
      if (this.mode === 'prophunt' && st.alive && st.role === 'hider') {
        this.audio.unlock();
        this.network.send({ type: MSG.MORPH_PROP });
      }
    } else if (action === 'propose') {
      if (this.canProposeNow) {
        this.audio.unlock();
        this.network.send({ type: MSG.TRIGGER_PROPOSE });
      }
    }
  }

  handleAimStart(slotOrSpell) {
    if (this.gameState !== 'playing' || this.pauseOpen) return false;
    if (this.latestProposal && this.latestProposal.active) return false;
    if (this.latestTreeCottage && this.latestTreeCottage.active) return false;
    const st = this.prediction.state;
    if (!st.alive || st.downed || st.attuning) return false;
    if (this.mode === 'knockback') return false;
    const slot = getSlotFromSpell(slotOrSpell);
    if (!slot) return false;
    if (this.mode === 'prophunt') {
      if (st.role === 'seeker' && this.latestProphunt && this.latestProphunt.blindfoldTimer > 0) return false;
      if (st.role === 'hider' && slot !== 'e') return false;
    }

    const spec = getSpellSpec(st.element, slot, this.mode);
    if (!spec) return false;
    const cdKey = this.mode === 'pvp' ? slot : spec.id;
    const cd = Math.max(this.localCooldowns[slot] || 0, this.localCooldowns[cdKey] || 0, (st.cooldowns && st.cooldowns[cdKey]) || 0);
    if (cd > 0.05) return false;
    if (st.gloam < spec.cost) {
      this.hud.triggerReticleAlert('gloam', 'LOW GLOAM');
      return false;
    }

    if (slot === 'rmb' || slot === 'q' || slot === 'r') {
      this.heldAimSlot = slot;
      return true;
    }
    return false;
  }

  handleLocalCast(spellOrSlot) {
    this.heldAimSlot = null;
    if (this.gameState !== 'playing' || this.pauseOpen) return;
    if (this.latestProposal && this.latestProposal.active) return;
    if (this.latestTreeCottage && this.latestTreeCottage.active) return;
    const st = this.prediction.state;
    if (!st.alive || st.downed || st.attuning) return;

    const slot = getSlotFromSpell(spellOrSlot);
    if (this.mode === 'prophunt') {
      if (st.role === 'seeker' && this.latestProphunt && this.latestProphunt.blindfoldTimer > 0) return;
      if (st.role === 'hider' && slot !== 'e') return;
    }

    if (this.mode === 'knockback') {
      const kbCfg = CONFIG.knockback;
      const smashMap = {
        lmb: { id: 'meleeLight', cd: kbCfg.lightCooldown },
        rmb: { id: 'meleeHeavy', cd: kbCfg.heavyCooldown },
        e: { id: 'windstep', cd: kbCfg.windstepCooldown },
        q: { id: 'guardBrace', cd: kbCfg.guardBraceCooldown },
      };
      const mapped = smashMap[slot];
      if (!mapped) return;
      const cd = Math.max(this.localCooldowns[mapped.id] || 0, (st.cooldowns && st.cooldowns[mapped.id]) || 0);
      if (cd > 0.05) return;

      this.audio.unlock();
      this.localCooldowns[mapped.id] = mapped.cd;
      this.hud.triggerCrosshairPulse();

      const myMesh = this.playerMeshes.get(this.playerId);
      if (myMesh) myMesh.triggerCastAnimation(mapped.id);

      this.network.send({
        type: MSG.CAST_SPELL,
        spell: mapped.id,
        yaw: this.input.yaw,
        pitch: this.input.pitch,
        shoulder: this.renderer.currentShoulder,
      });

      const fx = -Math.sin(this.input.yaw);
      const fz = -Math.cos(this.input.yaw);
      const myColor = (this.latestPlayersList.find((p) => p.id === this.playerId) || {}).color || '#8ef7ff';
      if (mapped.id === 'meleeLight' || mapped.id === 'meleeHeavy') {
        const isHeavy = mapped.id === 'meleeHeavy';
        this.vfx.spawnMeleeSlash(st.x + fx * 1.1, st.y + 1.15, st.z + fz * 1.1, this.input.yaw, isHeavy, myColor);
        this.audio.playMeleeSwing(isHeavy, 0);
      } else if (mapped.id === 'windstep') {
        this.vfx.spawnWindstepBurst(st.x, st.y + 1, st.z, myColor);
        this.audio.playCast('windstep', 0);
      } else {
        this.audio.playCast('stoneWard', 0);
      }
      return;
    }

    const spec = getSpellSpec(st.element, slot || spellOrSlot, this.mode);
    if (!spec || !slot) return;
    const cdKey = this.mode === 'pvp' ? slot : spec.id;
    const cd = Math.max(this.localCooldowns[slot] || 0, this.localCooldowns[cdKey] || 0, (st.cooldowns && st.cooldowns[cdKey]) || 0);
    if (cd > 0.05) return;
    if (st.gloam < spec.cost) {
      this.hud.triggerReticleAlert('gloam', 'LOW GLOAM');
      return;
    }

    this.audio.unlock();
    this.localCooldowns[slot] = spec.cooldown;
    this.localCooldowns[cdKey] = spec.cooldown;
    this.hud.triggerCrosshairPulse();

    // Auto-Aim snap (only when enabled) on offensive casts if a visible enemy is locked
    let castYaw = this.input.yaw;
    let castPitch = this.input.pitch;
    let lockTargetId = null;
    let assistedTargetPoint = null;
    if (
      this.aimAssist.enabled &&
      this.aimAssist.currentLock &&
      (spec.aimType === 'projectile' || spec.aimType === 'arc' || spec.aimType === 'chain' || spec.aimType === 'ground' || spec.id === 'sparkBolt' || spec.id === 'emberLob' || spec.id === 'cataclysm')
    ) {
      const assisted = this.aimAssist.getAimAnglesForTarget(this.renderer.camera, this.aimAssist.currentLock, spec.id);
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
    if (myMesh) myMesh.triggerCastAnimation(spec.id);

    const shoulderFloat = this.renderer.currentShoulder;
    this.network.send({
      type: MSG.CAST_SPELL,
      spell: this.mode === 'pvp' ? slot : spec.id,
      yaw: castYaw,
      pitch: castPitch,
      shoulder: shoulderFloat,
      lockTargetId,
    });

    const poseState = { ...st, yaw: castYaw, pitch: castPitch };
    const pose = computeCameraPose(poseState, shoulderFloat, this.world, this.destroyedProps, this.wards);
    let spawnOrigin = pose.muzzle;
    let shotDir;
    if (assistedTargetPoint) {
      const dx = assistedTargetPoint.x - spawnOrigin.x;
      const dy = assistedTargetPoint.y - spawnOrigin.y;
      const dz = assistedTargetPoint.z - spawnOrigin.z;
      const len = Math.hypot(dx, dy, dz) || 1;
      shotDir = { x: dx / len, y: dy / len, z: dz / len };
    } else {
      const targets =
        this.mode === 'horde'
          ? this.latestInterpEnemies || this.latestEnemies
          : [...(this.latestInterpPlayers ? this.latestInterpPlayers.values() : [])];
      const conv = computeCrosshairWorldHit(pose, 110, this.world, this.destroyedProps, this.wards, targets, this.playerId);
      spawnOrigin = conv.spawnOrigin;
      shotDir = conv.shotDir;
    }

    const elColor =
      this.mode === 'pvp'
        ? CONFIG.elements[st.element]?.color
        : (this.latestPlayersList.find((p) => p.id === this.playerId) || {}).color || '#52ffe0';
    this.vfx.spawnCosmeticCast(spec.id, spawnOrigin, shotDir, elColor, spec.speed);
    this.audio.playCast(spec.id, 0);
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
        const enemiesList = interp && interp.enemies && interp.enemies.length > 0 ? interp.enemies : this.latestEnemies;
        this.latestInterpPlayers = playersMap;
        this.latestInterpEnemies = enemiesList;

        const lmbSpec = getSpellSpec(this.prediction.state.element, 'lmb', this.mode);
        this.input.lmbCooldown = lmbSpec ? lmbSpec.cooldown : CONFIG.spells.sparkBolt.cooldown;

        const proposalActive = !!(this.latestProposal && this.latestProposal.active);
        const treeCinematicActive = !!(this.latestTreeCottage && this.latestTreeCottage.active && this.world && this.world.treeCottage);
        if (proposalActive) {
          this.proposalAnimElapsed += dt;
          if (this.proposalModalPending && this.proposalAnimElapsed >= 2.1 && this.latestProposal.phase === 'kneeling') {
            this.proposalModalPending = false;
            this.proposalModal?.classList.remove('hidden');
          }
        } else {
          this.proposalAnimElapsed = 0;
          this.proposalModalPending = false;
        }
        if (treeCinematicActive) {
          this.treeCottageAnimElapsed += dt;
          if (Math.abs(this.treeCottageAnimElapsed - (this.latestTreeCottage.elapsed || 0)) > 0.35) {
            this.treeCottageAnimElapsed = this.latestTreeCottage.elapsed || 0;
          }
        } else {
          this.treeCottageAnimElapsed = 0;
        }

        const blindfoldedSeeker =
          this.mode === 'prophunt' &&
          this.latestProphunt &&
          this.latestProphunt.blindfoldTimer > 0 &&
          this.prediction.state.role === 'seeker';
        const isFrozen = proposalActive || treeCinematicActive || blindfoldedSeeker || !!this.prediction.state.downed;

        // Smooth sky twilight + pink-and-gold meadow celebrate transitions
        const targetTwilight = proposalActive ? 1.0 : treeCinematicActive ? 0.58 : 0.0;
        const twilightFog = this.renderer.setProposalTwilight(targetTwilight, dt);
        const targetCelebrate = proposalActive && this.latestProposal.choice === 'accept' ? 1.0 : 0.0;
        this.celebrateMix += (targetCelebrate - this.celebrateMix) * Math.min(1, dt * 2.5);
        this.worldBuilder.setProposalAtmosphere(this.celebrateMix, twilightFog);

        if (this.mode === 'knockback' && this.latestKnockback) {
          this.worldBuilder.setKnockbackRingRadius(this.latestKnockback.ringRadius);
        }

        // Update Auto-Aim target lock & camera magnetism
        const lock = isFrozen
          ? null
          : this.aimAssist.update(
              this.prediction.state,
              this.renderer.camera,
              playersMap,
              this.playerId,
              this.world,
              this.destroyedProps,
              this.wards,
              this.input.isTouch,
              enemiesList
            );
        if (!isFrozen && this.mode !== 'knockback') {
          this.aimAssist.applyCameraMagnetism(
            this.input,
            this.renderer.camera,
            dt,
            this.input.sparkHold,
            this.input.isTouch
          );
        }
        this.hud.updateAimLock(lock);

        this.input.tickAutoFire(dt, isFrozen);
        const seq = ++this.inputSeq;
        const inp = this.input.sampleInput(seq, isFrozen);
        this.prediction.applyLocalInput(inp, dt, this.world, this.destroyedProps, this.wards, isFrozen);

        this.inputSendAccum += dt;
        if (this.inputSendAccum >= 1 / 30) {
          this.inputSendAccum = 0;
          this.network.send({ type: MSG.INPUT, ...inp });
        }

        const treeCinState = treeCinematicActive
          ? { ...this.latestTreeCottage, elapsed: this.treeCottageAnimElapsed }
          : null;
        let treeLeftPos = null;
        let treeRightPos = null;

        const activeIds = new Set();
        for (const [id, pState] of playersMap.entries()) {
          activeIds.add(id);
          let pm = this.playerMeshes.get(id);
          if (!pm) {
            pm = new PlayerMesh(
              this.renderer.scene,
              id,
              pState.name,
              pState.color,
              id === this.playerId,
              this.textures,
              pState.skin,
              pState.element || 'fire',
              this.mode
            );
            this.playerMeshes.set(id, pm);
          }

          let renderState = id === this.playerId ? this.prediction.state : pState;
          if (treeCinState && (id === treeCinState.leftId || id === treeCinState.rightId)) {
            const isLeft = id === treeCinState.leftId;
            const startPos = isLeft ? treeCinState.leftStart : treeCinState.rightStart;
            const pose = getTreeCottageActorPose(this.world.treeCottage, isLeft, startPos, this.treeCottageAnimElapsed, this.world);
            if (pose) {
              renderState = { ...renderState, ...pose };
              if (isLeft) treeLeftPos = pose;
              else treeRightPos = pose;
            }
          }
          pm.updateFromState(
            renderState,
            dt,
            elapsedSec,
            id === this.leaderId,
            this.prediction.state,
            this.latestProposal,
            this.proposalAnimElapsed,
            this.mode,
            treeCinState
          );
          if (this.mode === 'pvp' && renderState.alive && !renderState.downed) {
            this.vfx.spawnElementTrail(renderState);
          }
        }

        for (const [id, pm] of this.playerMeshes.entries()) {
          if (!activeIds.has(id)) {
            pm.dispose();
            this.playerMeshes.delete(id);
          }
        }

        if (this.enemyMeshes) {
          this.enemyMeshes.sync(enemiesList, elapsedSec, dt);
        }

        if (treeCinematicActive) {
          this.fireworkAccum = 0;
          this.renderer.updateTreeCottageCamera(
            this.world.treeCottage,
            this.treeCottageAnimElapsed,
            dt,
            elapsedSec,
            this.world,
            treeLeftPos,
            treeRightPos,
            this.prediction.state
          );
          if (treeLeftPos && treeRightPos) {
            const mx = (treeLeftPos.x + treeRightPos.x) * 0.5;
            const my = (treeLeftPos.y + treeRightPos.y) * 0.5;
            const mz = (treeLeftPos.z + treeRightPos.z) * 0.5;
            if (this.treeCottageAnimElapsed < 6.0 && Math.random() < 0.45) {
              this.vfx.spawnProposalPetals(mx, my - 0.8, mz, 1);
            }
          }
        } else if (proposalActive) {
          const yashState =
            this.latestProposal.proposerId === this.playerId
              ? this.prediction.state
              : playersMap.get(this.latestProposal.proposerId);
          const partnerState =
            this.latestProposal.partnerId === this.playerId
              ? this.prediction.state
              : playersMap.get(this.latestProposal.partnerId);

          this.renderer.updateProposalCamera(
            yashState,
            partnerState,
            elapsedSec,
            dt,
            this.proposalAnimElapsed,
            this.latestProposal.choice
          );

          if (yashState && partnerState) {
            const mx = (yashState.x + partnerState.x) * 0.5;
            const my = (yashState.y + partnerState.y) * 0.5;
            const mz = (yashState.z + partnerState.z) * 0.5;
            this.vfx.spawnProposalPetals(mx, my, mz, 2);

            if (this.latestProposal.choice === 'accept') {
              this.fireworkAccum += dt;
              if (this.fireworkAccum >= 0.85) {
                this.fireworkAccum = 0;
                const a = Math.random() * Math.PI * 2;
                const r = 4 + Math.random() * 10;
                this.vfx.spawnFireworkBurst(mx + Math.cos(a) * r, my + 10 + Math.random() * 8, mz + Math.sin(a) * r);
                this.audio.playFirework();
              }
            }
          }
        } else {
          this.fireworkAccum = 0;
          let deathTarget = null;
          const meServer = playersMap.get(this.playerId);
          if (meServer && !meServer.alive && meServer.killedById && this.mode === 'pvp') {
            deathTarget = playersMap.get(meServer.killedById) || null;
          }

          const targets = this.mode === 'horde' ? enemiesList : [...playersMap.values()];
          this.renderer.updateCamera(
            this.prediction.state,
            dt,
            this.world,
            this.destroyedProps,
            this.wards,
            deathTarget,
            elapsedSec,
            this.input,
            targets,
            this.playerId
          );
        }

        const aimPreviewRes = this.aimSystem
          ? this.aimSystem.update(
              isFrozen || this.pauseOpen || this.mode === 'knockback' ? null : this.heldAimSlot,
              this.prediction.state,
              this.renderer.currentShoulder,
              this.world,
              this.destroyedProps,
              this.wards,
              playersMap,
              enemiesList,
              this.playerId,
              this.mode
            )
          : { outOfRange: false };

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

        // Compute contextual prompts (Revive, Prop Morph, Yash-only Propose)
        let reviveTarget = null;
        if (this.mode === 'horde' && this.prediction.state.alive && !this.prediction.state.downed) {
          for (const [id, p] of playersMap.entries()) {
            if (id === this.playerId || !p.downed) continue;
            const d = Math.hypot(p.x - this.prediction.state.x, p.y - this.prediction.state.y, p.z - this.prediction.state.z);
            if (d <= CONFIG.horde.reviveRadius) {
              reviveTarget = p;
              break;
            }
          }
        }

        let nearbyProp = null;
        if (this.mode === 'prophunt' && this.prediction.state.alive && this.prediction.state.role === 'hider') {
          nearbyProp = findNearestMorphableProp(
            this.world,
            this.prediction.state.x,
            this.prediction.state.z,
            this.destroyedProps,
            CONFIG.prophunt.morphRange
          );
        }

        let canPropose = false;
        if (
          !proposalActive &&
          !treeCinematicActive &&
          CONFIG.shrutiModes.includes(this.mode) &&
          this.playerId === this.hostId &&
          this.prediction.state.alive &&
          !this.prediction.state.downed
        ) {
          const meInfo = this.latestPlayersList.find((p) => p.id === this.playerId);
          if (meInfo && meInfo.name.trim().toLowerCase() === CONFIG.proposal.hostUsername) {
            for (const [id, p] of playersMap.entries()) {
              if (id === this.playerId || p.isDummy || !p.alive) continue;
              const d = Math.hypot(p.x - this.prediction.state.x, p.y - this.prediction.state.y, p.z - this.prediction.state.z);
              if (d <= CONFIG.proposal.maxDistance) {
                canPropose = true;
                break;
              }
            }
          }
        }
        this.canProposeNow = canPropose;

        let treeFadeOpacity = 0;
        if (treeCinematicActive) {
          const t = this.treeCottageAnimElapsed;
          if (t >= 9.35 && t <= 10.6) {
            treeFadeOpacity = t < 9.95 ? ((t - 9.35) / 0.6) * 0.55 : Math.max(0, (1 - (t - 9.95) / 0.65) * 0.55);
          }
        }
        const activeCaption = treeCinematicActive
          ? (this.treeCottageAnimElapsed < 5.2 ? 'Y ♥ S — Entering the Ancient Tree-Cottage' : '')
          : this.proposalCaption;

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
          this.input.isTouch,
          {
            mode: this.mode,
            horde: this.latestHorde,
            knockback: this.latestKnockback,
            prophunt: this.latestProphunt,
            proposalActive,
            treeCinematicActive,
            treeFadeOpacity,
            reviveTarget,
            nearbyProp,
            canPropose,
            proposalCaption: activeCaption,
            outOfRange: aimPreviewRes.outOfRange,
            heldSlot: this.heldAimSlot,
          }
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
