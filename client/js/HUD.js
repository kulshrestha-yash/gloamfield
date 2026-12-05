// HUD controller: compass strip, HP/Gloam bars with notches, Auto-Aim lock diamond,
// desktop & mobile touch cooldowns, compact mobile kill feed, hit markers, damage arcs, and scoreboard.

import { CONFIG, getSlotFromSpell, getSpellSpec } from '/shared/config.js';

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

const CARDINALS = [
  { label: 'N', angle: 0 },
  { label: 'NE', angle: Math.PI * 0.25 },
  { label: 'E', angle: Math.PI * 0.5 },
  { label: 'SE', angle: Math.PI * 0.75 },
  { label: 'S', angle: Math.PI },
  { label: 'SW', angle: -Math.PI * 0.75 },
  { label: 'W', angle: -Math.PI * 0.5 },
  { label: 'NW', angle: -Math.PI * 0.25 },
];

export class HUD {
  constructor() {
    this.hudEl = document.getElementById('hud');
    this.touchControlsEl = document.getElementById('touch-controls');
    this.compassStrip = document.getElementById('compass-strip');
    this.scoreEl = document.getElementById('hud-score');
    this.leaderEl = document.getElementById('hud-leader');
    this.roomCodeEl = document.getElementById('hud-room-code');
    this.pingEl = document.getElementById('hud-ping');
    this.fpsEl = document.getElementById('hud-fps');
    this.stormBanner = document.getElementById('storm-banner');
    this.killFeedEl = document.getElementById('kill-feed');
    this.crosshairEl = document.getElementById('crosshair');
    this.reticleStatusEl = document.getElementById('reticle-status');
    this.lockDiamondEl = document.getElementById('target-lock-diamond');
    this.hitMarkerEl = document.getElementById('hit-marker');
    this.damageArcsEl = document.getElementById('damage-arcs');
    this.lockPromptEl = document.getElementById('lock-prompt');
    this.shieldBannerEl = document.getElementById('shield-banner');
    this.attuneBannerEl = document.getElementById('attune-banner');
    this.netBannerEl = document.getElementById('net-banner');
    this.ctxLostBannerEl = document.getElementById('context-lost-banner');
    this.hpBoxEl = document.getElementById('hp-box');
    this.hpLabelEl = document.getElementById('hp-label');
    this.hpShieldBadgeEl = document.getElementById('hp-shield-badge');
    this.hpValEl = document.getElementById('hp-val');
    this.hpFillEl = document.getElementById('hp-fill');
    this.statusPillsEl = document.getElementById('status-pills');
    this.barsRowEl = document.querySelector('.bars-row');
    this.gloamBoxEl = document.getElementById('gloam-box');
    this.gloamValEl = document.getElementById('gloam-val');
    this.gloamFillEl = document.getElementById('gloam-fill');
    this.spellBarEl = document.getElementById('spell-bar');
    this.tbtnCataEl = document.getElementById('tbtn-cata');
    this.lowHpVignette = document.getElementById('low-hp-vignette');

    this.modeStatusPillEl = document.getElementById('mode-status-pill');
    this.radarPillEl = document.getElementById('prophunt-radar');
    this.radarLabelEl = document.getElementById('radar-label');
    this.morphPromptEl = document.getElementById('morph-prompt');
    this.revivePromptEl = document.getElementById('revive-prompt');
    this.revivePromptTextEl = document.getElementById('revive-prompt-text');
    this.reviveFillEl = document.getElementById('revive-fill');
    this.downedBannerEl = document.getElementById('downed-banner');
    this.downedTimerEl = document.getElementById('downed-timer');
    this.proposePromptEl = document.getElementById('propose-prompt');
    this.proposalBannerEl = document.getElementById('proposal-banner');
    this.treeFadeEl = document.getElementById('tree-cottage-fade');
    this.blindfoldOverlayEl = document.getElementById('blindfold-overlay');
    this.blindfoldTimerEl = document.getElementById('blindfold-timer');
    this.tbtnAttuneEl = document.getElementById('tbtn-attune');
    this.tbtnMorphEl = document.getElementById('tbtn-morph');
    this.tbtnProposeEl = document.getElementById('tbtn-propose');

    this.menuRoomInfoEl = document.getElementById('menu-room-info');
    this.menuPingInfoEl = document.getElementById('menu-ping-info');
    this.menuFpsInfoEl = document.getElementById('menu-fps-info');

    this.deathOverlay = document.getElementById('death-overlay');
    this.deathRecapEl = document.getElementById('death-recap');
    this.respawnCdEl = document.getElementById('respawn-countdown');
    this.respawnElementBox = document.getElementById('respawn-element-box');

    this.scoreboardOverlay = document.getElementById('scoreboard-overlay');
    this.scoreboardBody = document.getElementById('scoreboard-body');

    this.resultsOverlay = document.getElementById('results-overlay');
    this.winnerBanner = document.getElementById('winner-banner');
    this.resultsBody = document.getElementById('results-body');
    this.btnRematch = document.getElementById('btn-rematch');
    this.rematchWait = document.getElementById('rematch-wait');

    this.spellSlots = [...document.querySelectorAll('.spell-slot')];
    this.touchSpellBtns = [...document.querySelectorAll('.touch-btn[data-spell]')];
    this.hitTimer = 0;
    this.pulseTimer = 0;
    this.reticleAlert = null;
    this.damageArcs = [];
    this.killFeedItems = [];

    this.compassNodes = [];
    this.compassReadyForSeed = null;
  }

  show(isTouch) {
    this.hudEl.classList.remove('hidden');
    if (this.touchControlsEl) {
      this.touchControlsEl.classList.toggle('hidden', !isTouch);
    }
  }

  hide() {
    this.hudEl.classList.remove('proposal-cinematic');
    if (this.treeFadeEl) this.treeFadeEl.style.opacity = '0';
    this.hudEl.classList.add('hidden');
    if (this.touchControlsEl) {
      this.touchControlsEl.classList.add('hidden');
    }
  }

  setNetDisconnected(lost) {
    if (this.netBannerEl) {
      this.netBannerEl.classList.toggle('hidden', !lost);
    }
  }

  setContextLost(lost) {
    if (this.ctxLostBannerEl) {
      this.ctxLostBannerEl.classList.toggle('hidden', !lost);
    }
  }

  initCompass(world) {
    if (this.compassReadyForSeed === world.seed) return;
    this.compassReadyForSeed = world.seed;
    this.compassStrip.innerHTML = '';
    this.compassNodes = [];

    for (const c of CARDINALS) {
      const el = document.createElement('div');
      el.className = 'compass-tick';
      el.textContent = c.label;
      this.compassStrip.appendChild(el);
      this.compassNodes.push({ type: 'cardinal', angle: c.angle, el });
    }

    for (const w of world.wells) {
      const el = document.createElement('div');
      el.className = 'compass-tick well';
      el.textContent = `\u25c6 W${w.index + 1}`;
      this.compassStrip.appendChild(el);
      this.compassNodes.push({ type: 'well', x: w.x, z: w.z, el });
    }
  }

  updateCompass(playerState) {
    const playerBearing = Math.atan2(-Math.sin(playerState.yaw), Math.cos(playerState.yaw));
    const halfFov = Math.PI * 0.55;

    for (const node of this.compassNodes) {
      let targetAngle = node.angle;
      if (node.type === 'well') {
        const dx = node.x - playerState.x;
        const dz = node.z - playerState.z;
        targetAngle = Math.atan2(dx, -dz);
      }
      const delta = wrapAngle(targetAngle - playerBearing);
      if (Math.abs(delta) > halfFov) {
        node.el.style.display = 'none';
      } else {
        node.el.style.display = 'block';
        const pct = 50 + (delta / halfFov) * 50;
        node.el.style.left = `${pct}%`;
      }
    }
  }

  updateAimLock(lock) {
    if (this.crosshairEl) {
      this.crosshairEl.classList.toggle('locked-on', !!lock);
    }
    if (!this.lockDiamondEl) return;
    if (lock && lock.onScreen) {
      this.lockDiamondEl.classList.remove('hidden');
      this.lockDiamondEl.style.left = `${lock.screenX}px`;
      this.lockDiamondEl.style.top = `${lock.screenY}px`;
    } else {
      this.lockDiamondEl.classList.add('hidden');
    }
  }

  triggerHitMarker(hitType = 'normal') {
    this.hitTimer = hitType === 'kill' ? 0.24 : 0.15;
    this.hitMarkerEl.classList.remove('hidden', 'normal', 'shield', 'kill');
    this.hitMarkerEl.classList.add(hitType || 'normal');
  }

  triggerCrosshairPulse() {
    this.pulseTimer = 0.14;
    if (this.crosshairEl) {
      this.crosshairEl.classList.add('cast-pulse');
    }
  }

  triggerReticleAlert(kind, label) {
    this.reticleAlert = { kind, label, ttl: 0.85 };
  }

  triggerDamageDirection(srcX, srcZ, playerState) {
    if (srcX === undefined || srcZ === undefined) return;
    const playerBearing = Math.atan2(-Math.sin(playerState.yaw), Math.cos(playerState.yaw));
    const atkBearing = Math.atan2(srcX - playerState.x, -(srcZ - playerState.z));
    const delta = wrapAngle(atkBearing - playerBearing);

    const el = document.createElement('div');
    el.className = 'dmg-arc';
    el.style.transform = `rotate(${delta}rad)`;
    this.damageArcsEl.appendChild(el);
    this.damageArcs.push({ el, ttl: 0.75 });
  }

  addKillFeed(data, isTouch = false) {
    const el = document.createElement('div');
    el.className = 'kill-item';
    const bountyText = !isTouch && data.bounty > 0 ? ` (+${data.bounty})` : '';
    el.innerHTML = `<span style="color:${data.killerColor}">${this.escape(data.killerName)}</span> <span class="muted">[${this.escape(data.spell)}]</span> <span style="color:${data.victimColor}">${this.escape(data.victimName)}</span><span class="muted">${bountyText}</span>`;
    this.killFeedEl.prepend(el);
    this.killFeedItems.unshift({ el, ttl: isTouch ? 4.0 : 6.5 });
    const maxItems = isTouch ? 2 : 5;
    while (this.killFeedItems.length > maxItems) {
      const old = this.killFeedItems.pop();
      old.el.remove();
    }
  }

  showDeathRecap(killerName, spellName, respawnTimer, mode = 'pvp', currentElement = 'fire', pendingElement = null) {
    this.deathOverlay.classList.remove('hidden');
    this.deathRecapEl.textContent = `Killed by ${killerName} with ${spellName}`;
    this.respawnCdEl.textContent = `Respawning in ${respawnTimer.toFixed(1)}s...`;
    if (this.respawnElementBox) {
      this.respawnElementBox.classList.toggle('hidden', mode !== 'pvp');
      const active = pendingElement || currentElement || 'fire';
      this.respawnElementBox.querySelectorAll('.el-card').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.element === active);
      });
    }
  }

  hideDeathRecap() {
    this.deathOverlay.classList.add('hidden');
  }

  setScoreboardVisible(visible, players, leaderId) {
    if (!visible) {
      this.scoreboardOverlay.classList.add('hidden');
      return;
    }
    this.scoreboardOverlay.classList.remove('hidden');
    this.renderScoreTable(this.scoreboardBody, players, leaderId);
  }

  showResults(data, isHost) {
    this.resultsOverlay.classList.remove('hidden');
    if (data.mode === 'horde') {
      this.winnerBanner.textContent = `Wave ${data.waveReached || 1} Reached • Best Wave: ${data.bestWave || 1}`;
    } else if (data.winnerName) {
      this.winnerBanner.textContent = `${data.winnerName} Claims the Meadow!`;
    } else {
      this.winnerBanner.textContent = 'Match Complete!';
    }
    this.winnerBanner.style.color = data.winnerColor || '#f7c75c';
    this.renderScoreTable(this.resultsBody, data.scoreboard || [], data.winnerId);
    this.btnRematch.classList.toggle('hidden', !isHost);
    this.rematchWait.classList.toggle('hidden', isHost);
  }

  hideResults() {
    this.resultsOverlay.classList.add('hidden');
  }

  renderScoreTable(tbody, players, leaderId) {
    const sorted = [...players].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    tbody.innerHTML = '';
    for (const p of sorted) {
      const tr = document.createElement('tr');
      const kd = p.deaths === 0 ? p.kills.toFixed(1) : (p.kills / p.deaths).toFixed(2);
      const star = p.id === leaderId ? ' ★' : '';
      tr.innerHTML = `
        <td><div class="name-with-swatch"><span class="swatch" style="background:${p.color};color:${p.color}"></span>${this.escape(p.name)}${star}</div></td>
        <td>${p.kills}</td>
        <td>${p.deaths}</td>
        <td>${kd}</td>
      `;
      tbody.appendChild(tr);
    }
  }

  formatTime(sec) {
    const s = Math.max(0, Math.ceil(sec || 0));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${String(rem).padStart(2, '0')}`;
  }

  addInfoNotice(text, color = '#f28bb2') {
    if (!this.killFeedEl) return;
    const el = document.createElement('div');
    el.className = 'kill-item';
    el.style.borderLeftColor = color;
    el.innerHTML = `<span style="color:${color}">${this.escape(text)}</span>`;
    this.killFeedEl.prepend(el);
    this.killFeedItems.unshift({ el, ttl: 4.5 });
    while (this.killFeedItems.length > 4) {
      const old = this.killFeedItems.pop();
      old.el.remove();
    }
  }

  update(dt, localState, killTarget, roomCode, pingMs, fps, locked, inStorm, isLeader, isTouch, modeCtx = {}) {
    this.hudEl.classList.toggle('proposal-cinematic', !!(modeCtx.proposalActive || modeCtx.treeCinematicActive));
    if (this.treeFadeEl) {
      this.treeFadeEl.style.opacity = String(modeCtx.treeFadeOpacity || 0);
    }
    this.updateCompass(localState);

    const mode = modeCtx.mode || 'pvp';
    const horde = modeCtx.horde;
    const kb = modeCtx.knockback;
    const ph = modeCtx.prophunt;

    if (mode === 'horde' && horde) {
      const diffLabel = CONFIG.horde.difficulties[horde.difficulty]?.label || 'Medium';
      this.scoreEl.textContent = `Wave ${horde.wave || 1} (${diffLabel}) • Best ${horde.bestWave || horde.wave || 0}`;
      this.modeStatusPillEl?.classList.remove('hidden');
      if (this.modeStatusPillEl) {
        this.modeStatusPillEl.textContent =
          horde.phase === 'breather'
            ? `Next Wave in ${Math.ceil(horde.timer || 0)}s`
            : horde.phase === 'intro'
            ? 'Prepare for Wave 1...'
            : `Enemies Left: ${horde.remaining || 0}`;
      }
    } else if (mode === 'knockback' && kb) {
      this.scoreEl.textContent = `${localState.roundWins || 0} / ${kb.targetWins} Wins`;
      this.modeStatusPillEl?.classList.remove('hidden');
      if (this.modeStatusPillEl) {
        this.modeStatusPillEl.textContent = `Round ${kb.round} • Best of ${kb.bestOf} • Ring ${kb.ringRadius}m`;
      }
    } else if (mode === 'prophunt' && ph) {
      this.scoreEl.textContent = `Round ${ph.round} • ${this.formatTime(ph.timer)}`;
      this.modeStatusPillEl?.classList.remove('hidden');
      if (this.modeStatusPillEl) {
        this.modeStatusPillEl.textContent = localState.role === 'seeker' ? 'Role: SEEKER' : 'Role: HIDER';
      }
    } else {
      this.scoreEl.textContent = `${localState.kills || 0} / ${killTarget}`;
      this.modeStatusPillEl?.classList.add('hidden');
    }

    this.leaderEl.classList.toggle('hidden', mode !== 'pvp' || !isLeader);
    if (this.roomCodeEl) this.roomCodeEl.textContent = roomCode || 'LOCAL';
    if (this.pingEl) this.pingEl.textContent = `${pingMs} ms`;
    if (this.fpsEl) this.fpsEl.textContent = `${fps} fps`;
    if (this.menuRoomInfoEl) this.menuRoomInfoEl.textContent = `Room: ${roomCode || 'LOCAL'}`;
    if (this.menuPingInfoEl) this.menuPingInfoEl.textContent = `${pingMs} ms`;
    if (this.menuFpsInfoEl) this.menuFpsInfoEl.textContent = `${fps} fps`;

    this.stormBanner.classList.toggle('hidden', !inStorm);

    this.lockPromptEl.classList.toggle('hidden', locked || isTouch);
    if (this.touchControlsEl) {
      this.touchControlsEl.classList.toggle('hidden', !isTouch);
    }
    this.shieldBannerEl.classList.toggle('hidden', !localState.shield && !(mode === 'knockback' && localState.wardBraced));
    if (this.shieldBannerEl) {
      this.shieldBannerEl.textContent =
        mode === 'knockback' && localState.wardBraced ? 'GUARD BRACE ACTIVE' : 'SPELL SHIELD ACTIVE';
    }
    this.attuneBannerEl.classList.toggle('hidden', !localState.attuning || !!modeCtx.reviveTarget);

    // Horde downed & Hold-F revive UI
    if (this.downedBannerEl) {
      const isDowned = mode === 'horde' && !!localState.downed;
      this.downedBannerEl.classList.toggle('hidden', !isDowned);
      if (isDowned && this.downedTimerEl) {
        this.downedTimerEl.textContent = (localState.downedTimer || 0).toFixed(1);
      }
    }
    if (this.revivePromptEl) {
      const rev = modeCtx.reviveTarget;
      this.revivePromptEl.classList.toggle('hidden', !rev);
      if (rev) {
        if (this.revivePromptTextEl) {
          this.revivePromptTextEl.textContent = isTouch
            ? `Hold REVIVE for ${rev.name}`
            : `Hold [F] to Revive ${rev.name}`;
        }
        if (this.reviveFillEl) {
          const pct = Math.min(100, ((rev.reviveProgress || 0) / CONFIG.horde.reviveDuration) * 100);
          this.reviveFillEl.style.width = `${pct}%`;
        }
      }
    }
    if (this.tbtnAttuneEl) {
      this.tbtnAttuneEl.textContent = modeCtx.reviveTarget ? 'REVIVE' : 'ATTUNE';
    }

    // Prop Hunt Radar, Blindfold & Hider Morph UI
    const isBlindfolded = mode === 'prophunt' && localState.role === 'seeker' && ph && ph.blindfoldTimer > 0;
    if (this.blindfoldOverlayEl) {
      this.blindfoldOverlayEl.classList.toggle('hidden', !isBlindfolded);
      if (isBlindfolded && this.blindfoldTimerEl) {
        this.blindfoldTimerEl.textContent = `${ph.blindfoldTimer.toFixed(1)}s`;
      }
    }
    if (this.radarPillEl) {
      const showRadar = mode === 'prophunt' && localState.role === 'seeker' && ph && !isBlindfolded;
      this.radarPillEl.classList.toggle('hidden', !showRadar);
      if (showRadar) {
        this.radarPillEl.classList.remove('cold', 'warm', 'hot');
        const band = ph.radarBand || 'cold';
        this.radarPillEl.classList.add(band);
        if (this.radarLabelEl) {
          this.radarLabelEl.textContent = `${band.toUpperCase()} (${Math.round(ph.radarDist || 0)}m)`;
        }
      }
    }
    const nearbyProp = mode === 'prophunt' && localState.role === 'hider' ? modeCtx.nearbyProp : null;
    if (this.morphPromptEl) {
      this.morphPromptEl.classList.toggle('hidden', !nearbyProp || isTouch);
      if (nearbyProp) {
        this.morphPromptEl.textContent = `[G] Disguise as ${nearbyProp.label}`;
      }
    }
    if (this.tbtnMorphEl) {
      this.tbtnMorphEl.classList.toggle('hidden', !nearbyProp);
    }

    // Yash-only Proposal trigger prompt
    const canPropose = !!modeCtx.canPropose;
    if (this.proposePromptEl) {
      this.proposePromptEl.classList.toggle('hidden', !canPropose || isTouch);
    }
    if (this.tbtnProposeEl) {
      this.tbtnProposeEl.classList.toggle('hidden', !canPropose);
    }
    if (this.proposalBannerEl) {
      this.proposalBannerEl.classList.toggle('hidden', !modeCtx.proposalCaption);
      if (modeCtx.proposalCaption) {
        this.proposalBannerEl.textContent = modeCtx.proposalCaption;
      }
    }

    // Health bar OR Knockback Percentage bar
    const hp = Math.max(0, Math.round(localState.hp));
    const gloam = Math.max(0, Math.round(localState.gloam));
    if (mode === 'knockback') {
      const kbPct = Math.round(localState.knockbackPct || 0);
      this.hpBoxEl?.classList.add('kb-mode');
      if (this.hpLabelEl) this.hpLabelEl.textContent = 'KNOCKBACK';
      if (this.hpShieldBadgeEl) this.hpShieldBadgeEl.classList.add('hidden');
      this.hpValEl.textContent = `${kbPct}%`;
      this.hpFillEl.style.width = `${Math.min(100, (kbPct / 160) * 100)}%`;
      this.lowHpVignette.style.boxShadow = 'inset 0 0 110px rgba(220, 40, 30, 0)';
    } else {
      this.hpBoxEl?.classList.remove('kb-mode');
      if (this.hpLabelEl) this.hpLabelEl.textContent = 'HP';
      const shieldHp = Math.round(localState.stoneShieldHp || 0);
      if (this.hpShieldBadgeEl) {
        this.hpShieldBadgeEl.classList.toggle('hidden', shieldHp <= 0);
        if (shieldHp > 0) this.hpShieldBadgeEl.textContent = `+${shieldHp}`;
      }
      this.hpValEl.textContent = hp;
      const maxHp = mode === 'prophunt' && localState.role === 'hider' ? CONFIG.prophunt.hiderMaxHp : CONFIG.player.maxHp;
      this.hpFillEl.style.width = `${Math.min(100, (hp / maxHp) * 100)}%`;
      if (localState.alive && !localState.downed && hp <= 32) {
        const alpha = (1 - hp / 32) * 0.65;
        this.lowHpVignette.style.boxShadow = `inset 0 0 110px rgba(220, 38, 28, ${alpha.toFixed(2)})`;
      } else {
        this.lowHpVignette.style.boxShadow = 'inset 0 0 110px rgba(220, 40, 30, 0)';
      }
    }

    // Active status pills (Burn, Slow, Volt Speed, Mist DR, Stone Shield)
    if (this.statusPillsEl) {
      const pills = [];
      if ((localState.stoneShieldHp || 0) > 0) pills.push(`<span class="status-pill shield">STONE SHIELD ${Math.round(localState.stoneShieldHp)}</span>`);
      if (localState.dmgReduct) pills.push(`<span class="status-pill dr">MIST DR 50%</span>`);
      if (localState.speedBoost) pills.push(`<span class="status-pill boost">VOLT SPEED</span>`);
      if (localState.burn) pills.push(`<span class="status-pill burn">BURNING</span>`);
      if (localState.slow) pills.push(`<span class="status-pill slow">SLOWED</span>`);
      this.statusPillsEl.innerHTML = pills.join('');
    }

    this.gloamValEl.textContent = gloam;
    this.gloamFillEl.style.width = `${(gloam / CONFIG.gloam.maxGloam) * 100}%`;

    const isSmash = mode === 'knockback';
    this.gloamBoxEl?.classList.toggle('hidden', isSmash);
    this.barsRowEl?.classList.toggle('kb-single', isSmash);
    this.spellBarEl?.classList.toggle('kb-bar', isSmash);
    if (this.tbtnCataEl) this.tbtnCataEl.classList.toggle('hidden', isSmash);

    const hiderBlocked = mode === 'prophunt' && localState.role === 'hider';
    const smashSlotMap = {
      lmb: { id: 'meleeLight', name: 'Slash', cost: 'Sword', touchTitle: 'SLASH' },
      rmb: { id: 'meleeHeavy', name: 'Heavy Smash', cost: 'Sword', touchTitle: 'SMASH' },
      e: { id: 'windstep', name: 'Recover Dash', cost: 'Free', touchTitle: 'DASH' },
      q: { id: 'guardBrace', name: 'Guard Brace', cost: 'Block', touchTitle: 'GUARD' },
    };

    const heldSlot = modeCtx.heldSlot || null;

    for (const slotEl of this.spellSlots) {
      const slot = slotEl.dataset.slot || getSlotFromSpell(slotEl.dataset.spell);
      if (isSmash && slot === 'r') {
        slotEl.classList.add('hidden');
        continue;
      }
      slotEl.classList.remove('hidden');

      const spec = !isSmash ? getSpellSpec(localState.element, slot, mode) : null;
      const effectiveId = isSmash ? smashSlotMap[slot].id : mode === 'pvp' ? slot : spec.id;
      const cd = Math.max(
        (localState.cooldowns && localState.cooldowns[effectiveId]) || 0,
        (localState.cooldowns && localState.cooldowns[slot]) || 0
      );
      const blocked = hiderBlocked && slot !== 'e';
      const costNum = isSmash ? 0 : spec.cost;
      const canAfford = isSmash ? true : !blocked && gloam >= costNum;

      const labelName = isSmash ? smashSlotMap[slot].name : spec.name;
      const labelCost = isSmash ? smashSlotMap[slot].cost : costNum === 0 ? 'Free' : String(costNum);
      const nameEl = slotEl.querySelector('.spell-name');
      const costEl = slotEl.querySelector('.spell-cost');
      if (nameEl) nameEl.textContent = labelName;
      if (costEl) costEl.textContent = labelCost;

      slotEl.classList.toggle('affordable', canAfford && cd <= 0);
      slotEl.classList.toggle('unaffordable', !canAfford || blocked);
      slotEl.classList.toggle('on-cooldown', cd > 0.05);
      slotEl.classList.toggle('aiming', heldSlot === slot);
      const cdEl = slotEl.querySelector('.spell-cd');
      if (cdEl) cdEl.textContent = cd > 0.05 ? cd.toFixed(1) : '';
    }

    for (const btn of this.touchSpellBtns) {
      const slot = getSlotFromSpell(btn.dataset.spell);
      if (isSmash && slot === 'r') continue;
      const spec = !isSmash ? getSpellSpec(localState.element, slot, mode) : null;
      const effectiveId = isSmash ? smashSlotMap[slot].id : mode === 'pvp' ? slot : spec.id;
      const cd = Math.max(
        (localState.cooldowns && localState.cooldowns[effectiveId]) || 0,
        (localState.cooldowns && localState.cooldowns[slot]) || 0
      );
      const blocked = hiderBlocked && slot !== 'e';
      const costNum = isSmash ? 0 : spec.cost;
      const canAfford = isSmash ? true : !blocked && gloam >= costNum;

      const touchTitle = isSmash ? smashSlotMap[slot].touchTitle : spec.touchTitle || spec.name.toUpperCase();
      const titleEl = btn.querySelector('.tb-title');
      const costEl = btn.querySelector('.tb-cost');
      if (titleEl) titleEl.textContent = touchTitle;
      if (costEl) costEl.textContent = isSmash ? '' : costNum > 0 ? costNum : '';

      btn.classList.toggle('affordable', canAfford && cd <= 0);
      btn.classList.toggle('unaffordable', !canAfford || blocked);
      btn.classList.toggle('on-cooldown', cd > 0.05);
      const cdEl = btn.querySelector('.tb-cd');
      if (cdEl) cdEl.textContent = cd > 0.05 ? cd.toFixed(1) : '';
    }

    if (this.pulseTimer > 0) {
      this.pulseTimer -= dt;
      if (this.pulseTimer <= 0 && this.crosshairEl) {
        this.crosshairEl.classList.remove('cast-pulse');
      }
    }

    if (this.reticleAlert) {
      this.reticleAlert.ttl -= dt;
      if (this.reticleAlert.ttl <= 0) this.reticleAlert = null;
    }

    if (this.crosshairEl && this.reticleStatusEl) {
      const outOfRange = !!modeCtx.outOfRange;
      const showGloamAlert = this.reticleAlert && this.reticleAlert.kind === 'gloam';
      this.crosshairEl.classList.toggle('out-of-range', outOfRange && !showGloamAlert);
      this.crosshairEl.classList.toggle('low-gloam', !!showGloamAlert);

      if (showGloamAlert) {
        this.reticleStatusEl.className = 'gloam';
        this.reticleStatusEl.textContent = this.reticleAlert.label;
      } else if (outOfRange) {
        this.reticleStatusEl.className = 'range';
        this.reticleStatusEl.textContent = 'MAX RANGE';
      } else {
        this.reticleStatusEl.className = 'hidden';
      }
    }

    if (this.hitTimer > 0) {
      this.hitTimer -= dt;
      if (this.hitTimer <= 0) this.hitMarkerEl.classList.add('hidden');
    }

    for (let i = this.damageArcs.length - 1; i >= 0; i--) {
      const d = this.damageArcs[i];
      d.ttl -= dt;
      d.el.style.opacity = Math.max(0, d.ttl / 0.75);
      if (d.ttl <= 0) {
        d.el.remove();
        this.damageArcs.splice(i, 1);
      }
    }

    for (let i = this.killFeedItems.length - 1; i >= 0; i--) {
      const k = this.killFeedItems[i];
      k.ttl -= dt;
      if (k.ttl <= 0) {
        k.el.remove();
        this.killFeedItems.splice(i, 1);
      }
    }
  }

  escape(str) {
    return String(str)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');
  }
}
