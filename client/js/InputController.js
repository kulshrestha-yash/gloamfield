// Unified Desktop (Pointer Lock + Keyboard/Mouse) and Mobile Multi-Touch (Pointer Events)
// input controller with dynamic floating virtual stick and safe pointercancel cleanup.

import { CONFIG } from '/shared/config.js';

export class InputController {
  constructor(canvas, onCast, onScoreboardToggle, onPauseToggle, onSpecialAction = null, onAimStart = null, onAimCancel = null) {
    this.canvas = canvas;
    this.onCast = onCast;
    this.onScoreboardToggle = onScoreboardToggle;
    this.onPauseToggle = onPauseToggle;
    this.onSpecialAction = onSpecialAction;
    this.onAimStart = onAimStart;
    this.onAimCancel = onAimCancel;

    this.heldAimSlot = null;
    this.lmbCooldown = CONFIG.spells.sparkBolt.cooldown;

    this.isTouch = ('ontouchstart' in window) || navigator.maxTouchPoints > 0;
    if (this.isTouch) {
      document.body.classList.add('is-touch');
    }

    this.keys = new Set();
    this.yaw = 0;
    this.pitch = -0.06;
    this.shoulder = 1;
    this.locked = false;
    this.enabled = false;
    this.paused = false;

    const savedSens = Number(localStorage.getItem('gloam_sens'));
    this.sensitivityScale = Number.isFinite(savedSens) && savedSens >= 0.4 && savedSens <= 2.2 ? savedSens : 1.0;

    // Touch state (dynamic floating left stick)
    this.stickPointerId = null;
    this.stickOrigin = { x: 0, y: 0 };
    this.stickVec = { x: 0, y: 0 };
    this.stickSprint = false;

    this.aimPointerId = null;
    this.aimLast = { x: 0, y: 0 };

    this.touchJump = false;
    this.touchCrouch = false;
    this.touchAttune = false;
    this.sparkHold = false;
    this.sparkHoldAccum = 0;
    if (this.heldAimSlot) {
      this.heldAimSlot = null;
      if (this.onAimCancel) this.onAimCancel();
    }

    this.bindDesktopEvents();
    this.bindTouchEvents();
  }

  setSensitivityScale(val) {
    this.sensitivityScale = val;
    localStorage.setItem('gloam_sens', String(val));
  }

  clearAllInputs() {
    this.keys.clear();
    this.stickPointerId = null;
    this.stickVec.x = 0;
    this.stickVec.y = 0;
    this.stickSprint = false;
    this.aimPointerId = null;
    this.touchJump = false;
    this.touchAttune = false;
    this.sparkHold = false;
    const stickZone = document.getElementById('touch-stick-zone');
    const stickBase = document.getElementById('touch-stick-base');
    const knob = document.getElementById('touch-stick-knob');
    if (stickZone) stickZone.classList.remove('active');
    if (stickBase) {
      stickBase.style.left = '';
      stickBase.style.bottom = '';
      stickBase.style.top = '';
    }
    if (knob) knob.style.transform = 'translate(-50%, -50%)';
    document.querySelectorAll('.touch-btn.active').forEach((b) => b.classList.remove('active'));
  }

  bindDesktopEvents() {
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) {
        this.keys.clear();
        this.sparkHold = false;
        if (this.heldAimSlot) {
          this.heldAimSlot = null;
          if (this.onAimCancel) this.onAimCancel();
        }
      }
    });

    window.addEventListener('blur', () => this.clearAllInputs());

    window.addEventListener('mousemove', (e) => {
      if (!this.locked || !this.enabled || this.paused) return;
      const s = 0.0022 * this.sensitivityScale;
      this.yaw -= e.movementX * s;
      this.pitch -= e.movementY * s;
      this.pitch = Math.max(CONFIG.camera.minPitch, Math.min(CONFIG.camera.maxPitch, this.pitch));
    });

    window.addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      if (e.code === 'Escape') {
        if (this.onPauseToggle) this.onPauseToggle();
        return;
      }
      if (e.code === 'KeyP' && !e.repeat) {
        if (this.onSpecialAction) this.onSpecialAction('propose');
        return;
      }
      if (this.paused) return;

      if (e.code === 'Tab') {
        e.preventDefault();
        if (this.onScoreboardToggle) this.onScoreboardToggle(true);
        return;
      }

      if (!e.repeat) {
        if (e.code === 'KeyX') {
          this.shoulder = this.shoulder === 1 ? -1 : 1;
        } else if (e.code === 'KeyG' && this.locked) {
          if (this.onSpecialAction) this.onSpecialAction('morph');
        } else if (e.code === 'KeyE' && this.locked) {
          this.onCast('e');
        } else if (e.code === 'KeyQ' && this.locked) {
          if (this.onAimStart && this.onAimStart('q')) {
            this.heldAimSlot = 'q';
          } else {
            this.onCast('q');
          }
        } else if (e.code === 'KeyR' && this.locked) {
          if (this.onAimStart && this.onAimStart('r')) {
            this.heldAimSlot = 'r';
          } else {
            this.onCast('r');
          }
        }
      }
      this.keys.add(e.code);
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Tab') {
        e.preventDefault();
        if (this.onScoreboardToggle) this.onScoreboardToggle(false);
        return;
      }
      if (e.code === 'KeyQ' && this.heldAimSlot === 'q') {
        this.heldAimSlot = null;
        if (this.locked && !this.paused && this.enabled) this.onCast('q');
        else if (this.onAimCancel) this.onAimCancel();
      } else if (e.code === 'KeyR' && this.heldAimSlot === 'r') {
        this.heldAimSlot = null;
        if (this.locked && !this.paused && this.enabled) this.onCast('r');
        else if (this.onAimCancel) this.onAimCancel();
      }
      this.keys.delete(e.code);
    });

    window.addEventListener('mousedown', (e) => {
      if (!this.enabled || this.paused || this.isTouch) return;
      if (e.target.closest('button') || e.target.closest('.overlay')) return;

      if (!this.locked) {
        if (e.target === this.canvas || e.target.closest('#hud')) {
          this.requestLock();
        }
        return;
      }

      if (e.button === 0) {
        // If holding an aim preview, LMB confirms? No, RMB/Q/R cast on release; LMB casts primary!
        this.sparkHold = true;
        this.onCast('lmb');
      } else if (e.button === 2) {
        if (this.onAimStart && this.onAimStart('rmb')) {
          this.heldAimSlot = 'rmb';
        } else {
          this.onCast('rmb');
        }
      } else if (e.button === 1) {
        e.preventDefault();
        this.shoulder = this.shoulder === 1 ? -1 : 1;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.sparkHold = false;
      if (e.button === 2 && this.heldAimSlot === 'rmb') {
        this.heldAimSlot = null;
        if (this.locked && !this.paused && this.enabled) this.onCast('rmb');
        else if (this.onAimCancel) this.onAimCancel();
      }
    });

    window.addEventListener('contextmenu', (e) => {
      if (this.enabled) e.preventDefault();
    });
  }

  bindTouchEvents() {
    const stickZone = document.getElementById('touch-stick-zone');
    const stickBase = document.getElementById('touch-stick-base');
    const knob = document.getElementById('touch-stick-knob');
    const aimZone = document.getElementById('touch-aim-zone');
    const maxRadius = 48;

    if (stickZone && stickBase && knob) {
      const resetStick = () => {
        this.stickPointerId = null;
        this.stickVec.x = 0;
        this.stickVec.y = 0;
        this.stickSprint = false;
        stickZone.classList.remove('active');
        stickBase.style.left = '';
        stickBase.style.bottom = '';
        stickBase.style.top = '';
        knob.style.transform = 'translate(-50%, -50%)';
      };

      const updateStick = (clientX, clientY) => {
        const dx = clientX - this.stickOrigin.x;
        const dy = clientY - this.stickOrigin.y;
        const dist = Math.hypot(dx, dy);
        const clamped = Math.min(maxRadius, dist);
        const nx = dist > 1 ? dx / dist : 0;
        const ny = dist > 1 ? dy / dist : 0;
        const mag = clamped / maxRadius;

        this.stickVec.x = nx * mag;
        this.stickVec.y = -ny * mag;
        this.stickSprint = dist >= maxRadius * 0.8;

        knob.style.transform = `translate(calc(-50% + ${nx * clamped}px), calc(-50% + ${ny * clamped}px))`;
      };

      stickZone.addEventListener('pointerdown', (e) => {
        if (!this.enabled || this.paused) return;
        e.preventDefault();
        this.isTouch = true;
        document.body.classList.add('is-touch');

        // Dynamic floating origin right under the user's thumb
        const zoneRect = stickZone.getBoundingClientRect();
        this.stickOrigin.x = e.clientX;
        this.stickOrigin.y = e.clientY;
        const localX = Math.max(56, Math.min(zoneRect.width - 56, e.clientX - zoneRect.left));
        const localY = Math.max(56, Math.min(zoneRect.height - 56, e.clientY - zoneRect.top));
        stickBase.style.left = `${localX - 56}px`;
        stickBase.style.top = `${localY - 56}px`;
        stickBase.style.bottom = 'auto';
        stickZone.classList.add('active');

        this.stickPointerId = e.pointerId;
        stickZone.setPointerCapture(e.pointerId);
        updateStick(e.clientX, e.clientY);
      });

      stickZone.addEventListener('pointermove', (e) => {
        if (e.pointerId !== this.stickPointerId) return;
        e.preventDefault();
        updateStick(e.clientX, e.clientY);
      });

      stickZone.addEventListener('pointerup', (e) => {
        if (e.pointerId === this.stickPointerId) resetStick();
      });
      stickZone.addEventListener('pointercancel', (e) => {
        if (e.pointerId === this.stickPointerId) resetStick();
      });
      stickZone.addEventListener('lostpointercapture', resetStick);
    }

    if (aimZone) {
      const resetAim = () => {
        this.aimPointerId = null;
      };

      aimZone.addEventListener('pointerdown', (e) => {
        if (!this.enabled || this.paused) return;
        if (e.target !== aimZone) return;
        e.preventDefault();
        this.isTouch = true;
        document.body.classList.add('is-touch');
        this.aimPointerId = e.pointerId;
        this.aimLast.x = e.clientX;
        this.aimLast.y = e.clientY;
        aimZone.setPointerCapture(e.pointerId);
      });

      aimZone.addEventListener('pointermove', (e) => {
        if (e.pointerId !== this.aimPointerId || this.paused) return;
        e.preventDefault();
        const dx = e.clientX - this.aimLast.x;
        const dy = e.clientY - this.aimLast.y;
        this.aimLast.x = e.clientX;
        this.aimLast.y = e.clientY;

        const sens = 0.0052 * this.sensitivityScale;
        this.yaw -= dx * sens;
        this.pitch -= dy * sens;
        this.pitch = Math.max(CONFIG.camera.minPitch, Math.min(CONFIG.camera.maxPitch, this.pitch));
      });

      aimZone.addEventListener('pointerup', (e) => {
        if (e.pointerId === this.aimPointerId) resetAim();
      });
      aimZone.addEventListener('pointercancel', (e) => {
        if (e.pointerId === this.aimPointerId) resetAim();
      });
      aimZone.addEventListener('lostpointercapture', resetAim);
    }

    const bindHoldBtn = (id, onDown, onUp) => {
      const btn = document.getElementById(id);
      if (!btn) return;
      let activePtr = null;
      const release = () => {
        if (activePtr !== null) {
          activePtr = null;
          btn.classList.remove('active');
          if (onUp) onUp();
        }
      };
      btn.addEventListener('pointerdown', (e) => {
        if (!this.enabled || this.paused) return;
        e.preventDefault();
        e.stopPropagation();
        activePtr = e.pointerId;
        btn.setPointerCapture(e.pointerId);
        btn.classList.add('active');
        onDown();
      });
      btn.addEventListener('pointerup', (e) => {
        if (e.pointerId === activePtr) release();
      });
      btn.addEventListener('pointercancel', (e) => {
        if (e.pointerId === activePtr) release();
      });
      btn.addEventListener('lostpointercapture', release);
    };

    bindHoldBtn('tbtn-spark', () => {
      this.sparkHold = true;
      this.onCast('lmb');
    }, () => {
      this.sparkHold = false;
    });
    bindHoldBtn('tbtn-ember', () => {
      if (this.onAimStart && this.onAimStart('rmb')) this.heldAimSlot = 'rmb';
      else this.onCast('rmb');
    }, () => {
      if (this.heldAimSlot === 'rmb') {
        this.heldAimSlot = null;
        this.onCast('rmb');
      }
    });
    bindHoldBtn('tbtn-wind', () => this.onCast('e'));
    bindHoldBtn('tbtn-ward', () => {
      if (this.onAimStart && this.onAimStart('q')) this.heldAimSlot = 'q';
      else this.onCast('q');
    }, () => {
      if (this.heldAimSlot === 'q') {
        this.heldAimSlot = null;
        this.onCast('q');
      }
    });
    bindHoldBtn('tbtn-cata', () => {
      if (this.onAimStart && this.onAimStart('r')) this.heldAimSlot = 'r';
      else this.onCast('r');
    }, () => {
      if (this.heldAimSlot === 'r') {
        this.heldAimSlot = null;
        this.onCast('r');
      }
    });
    bindHoldBtn('tbtn-jump', () => { this.touchJump = true; }, () => { this.touchJump = false; });
    bindHoldBtn('tbtn-attune', () => { this.touchAttune = true; }, () => { this.touchAttune = false; });
    bindHoldBtn('tbtn-morph', () => { if (this.onSpecialAction) this.onSpecialAction('morph'); });
    bindHoldBtn('tbtn-propose', () => { if (this.onSpecialAction) this.onSpecialAction('propose'); });
  }

  requestLock() {
    if (this.isTouch || this.paused) return;
    if (this.canvas.requestPointerLock) {
      this.canvas.requestPointerLock();
    }
  }

  exitLock() {
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
  }

  tickAutoFire(dt, frozen = false) {
    if (frozen) {
      this.sparkHoldAccum = 0;
      return;
    }
    if (this.sparkHold && this.enabled && !this.paused && (this.locked || this.isTouch)) {
      this.sparkHoldAccum += dt;
      if (this.sparkHoldAccum >= (this.lmbCooldown || CONFIG.spells.sparkBolt.cooldown) + 0.02) {
        this.sparkHoldAccum = 0;
        this.onCast('lmb');
      }
    } else {
      this.sparkHoldAccum = 0;
    }
  }

  sampleInput(seq, frozen = false) {
    if (this.paused || frozen) {
      return {
        seq,
        moveF: 0,
        moveR: 0,
        yaw: this.yaw,
        pitch: this.pitch,
        jump: false,
        sprint: false,
        crouch: false,
        attune: false,
        shoulder: this.shoulder,
      };
    }

    if (this.isTouch) {
      return {
        seq,
        moveF: this.stickVec.y,
        moveR: this.stickVec.x,
        yaw: this.yaw,
        pitch: this.pitch,
        jump: this.touchJump,
        sprint: this.stickSprint,
        crouch: this.touchCrouch,
        attune: this.touchAttune,
        shoulder: this.shoulder,
      };
    }

    const moveF = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
    const moveR = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);

    return {
      seq,
      moveF: this.locked ? moveF : 0,
      moveR: this.locked ? moveR : 0,
      yaw: this.yaw,
      pitch: this.pitch,
      jump: this.locked && this.keys.has('Space'),
      sprint: this.locked && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')),
      crouch: this.locked && this.keys.has('KeyC'),
      attune: this.locked && this.keys.has('KeyF'),
      shoulder: this.shoulder,
    };
  }
}
