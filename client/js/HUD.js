// HUD controller: compass strip, HP/Gloam bars with notches, Auto-Aim lock diamond,
// desktop & mobile touch cooldowns, compact mobile kill feed, hit markers, damage arcs, and scoreboard.

import { CONFIG } from '/shared/config.js';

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
    this.lockDiamondEl = document.getElementById('target-lock-diamond');
    this.hitMarkerEl = document.getElementById('hit-marker');
    this.damageArcsEl = document.getElementById('damage-arcs');
    this.lockPromptEl = document.getElementById('lock-prompt');
    this.shieldBannerEl = document.getElementById('shield-banner');
    this.attuneBannerEl = document.getElementById('attune-banner');
    this.netBannerEl = document.getElementById('net-banner');
    this.ctxLostBannerEl = document.getElementById('context-lost-banner');
    this.hpValEl = document.getElementById('hp-val');
    this.hpFillEl = document.getElementById('hp-fill');
    this.gloamValEl = document.getElementById('gloam-val');
    this.gloamFillEl = document.getElementById('gloam-fill');
    this.lowHpVignette = document.getElementById('low-hp-vignette');

    this.menuRoomInfoEl = document.getElementById('menu-room-info');
    this.menuPingInfoEl = document.getElementById('menu-ping-info');
    this.menuFpsInfoEl = document.getElementById('menu-fps-info');

    this.deathOverlay = document.getElementById('death-overlay');
    this.deathRecapEl = document.getElementById('death-recap');
    this.respawnCdEl = document.getElementById('respawn-countdown');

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

  triggerHitMarker() {
    this.hitTimer = 0.14;
    this.hitMarkerEl.classList.remove('hidden');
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

  showDeathRecap(killerName, spellName, respawnTimer) {
    this.deathOverlay.classList.remove('hidden');
    this.deathRecapEl.textContent = `Killed by ${killerName} with ${spellName}`;
    this.respawnCdEl.textContent = `Respawning in ${respawnTimer.toFixed(1)}s...`;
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
    this.winnerBanner.textContent = `${data.winnerName} Claims the Meadow!`;
    this.winnerBanner.style.color = data.winnerColor || '#f7c75c';
    this.renderScoreTable(this.resultsBody, data.scoreboard, data.winnerId);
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

  update(dt, localState, killTarget, roomCode, pingMs, fps, locked, inStorm, isLeader, isTouch) {
    this.updateCompass(localState);

    this.scoreEl.textContent = `${localState.kills || 0} / ${killTarget}`;
    this.leaderEl.classList.toggle('hidden', !isLeader);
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
    this.shieldBannerEl.classList.toggle('hidden', !localState.shield);
    this.attuneBannerEl.classList.toggle('hidden', !localState.attuning);

    const hp = Math.max(0, Math.round(localState.hp));
    const gloam = Math.max(0, Math.round(localState.gloam));
    this.hpValEl.textContent = hp;
    this.hpFillEl.style.width = `${(hp / CONFIG.player.maxHp) * 100}%`;
    this.gloamValEl.textContent = gloam;
    this.gloamFillEl.style.width = `${(gloam / CONFIG.gloam.maxGloam) * 100}%`;

    if (localState.alive && hp <= 32) {
      const alpha = (1 - hp / 32) * 0.65;
      this.lowHpVignette.style.boxShadow = `inset 0 0 110px rgba(220, 38, 28, ${alpha.toFixed(2)})`;
    } else {
      this.lowHpVignette.style.boxShadow = 'inset 0 0 110px rgba(220, 40, 30, 0)';
    }

    for (const slot of this.spellSlots) {
      const id = slot.dataset.spell;
      const spec = CONFIG.spells[id];
      const cd = (localState.cooldowns && localState.cooldowns[id]) || 0;
      const canAfford = gloam >= spec.cost;

      slot.classList.toggle('affordable', canAfford && cd <= 0);
      slot.classList.toggle('unaffordable', !canAfford);
      slot.classList.toggle('on-cooldown', cd > 0.05);
      const cdEl = slot.querySelector('.spell-cd');
      if (cdEl) cdEl.textContent = cd > 0.05 ? cd.toFixed(1) : '';
    }

    for (const btn of this.touchSpellBtns) {
      const id = btn.dataset.spell;
      const spec = CONFIG.spells[id];
      const cd = (localState.cooldowns && localState.cooldowns[id]) || 0;
      const canAfford = gloam >= spec.cost;

      btn.classList.toggle('affordable', canAfford && cd <= 0);
      btn.classList.toggle('unaffordable', !canAfford);
      btn.classList.toggle('on-cooldown', cd > 0.05);
      const cdEl = btn.querySelector('.tb-cd');
      if (cdEl) cdEl.textContent = cd > 0.05 ? cd.toFixed(1) : '';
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
