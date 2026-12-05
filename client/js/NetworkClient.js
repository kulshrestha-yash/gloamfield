// WebSocket client with ~100 ms snapshot interpolation, ping measurement,
// and automatic reconnection on slow/dropped mobile or Wi-Fi connections.

import { CONFIG } from '/shared/config.js';
import { MSG } from '/shared/protocol.js';

export class NetworkClient {
  constructor(handlers) {
    this.handlers = handlers;
    this.ws = null;
    this.connected = false;
    this.pingMs = 0;
    this.snapshots = [];
    this.pingInterval = null;
    this.manualClose = false;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${location.host}`);
      this.ws = ws;
      this.manualClose = false;

      let settled = false;
      ws.onopen = () => {
        this.connected = true;
        this.startPingLoop();
        if (this.handlers.onReconnect && settled) {
          this.handlers.onReconnect();
        }
        settled = true;
        resolve();
      };

      ws.onerror = (err) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      };

      ws.onclose = () => {
        this.connected = false;
        if (this.handlers.onDisconnect) this.handlers.onDisconnect();
        if (!this.manualClose) {
          setTimeout(() => {
            if (!this.connected && !this.manualClose) {
              this.connect().catch(() => {});
            }
          }, 2200);
        }
      };

      ws.onmessage = (ev) => {
        let msg;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (msg.type === MSG.PONG) {
          this.pingMs = Math.max(0, Math.round(performance.now() - msg.t));
          return;
        }
        if (msg.type === MSG.SNAPSHOT) {
          this.pushSnapshot(msg);
        }
        if (this.handlers.onMessage) {
          this.handlers.onMessage(msg);
        }
      };
    });
  }

  startPingLoop() {
    if (this.pingInterval) clearInterval(this.pingInterval);
    this.pingInterval = setInterval(() => {
      if (this.connected) {
        this.send({ type: MSG.PING, t: performance.now() });
      }
    }, 2000);
  }

  send(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
    }
  }

  pushSnapshot(snap) {
    snap.recvTime = performance.now();
    this.snapshots.push(snap);
    if (this.snapshots.length > 20) {
      this.snapshots.shift();
    }
  }

  getInterpolatedState(localId) {
    if (this.snapshots.length === 0) return null;
    const renderTime = performance.now() - CONFIG.network.interpDelayMs;

    let a = this.snapshots[0];
    let b = this.snapshots[this.snapshots.length - 1];

    for (let i = 0; i < this.snapshots.length - 1; i++) {
      if (this.snapshots[i].recvTime <= renderTime && this.snapshots[i + 1].recvTime >= renderTime) {
        a = this.snapshots[i];
        b = this.snapshots[i + 1];
        break;
      }
    }

    const span = b.recvTime - a.recvTime;
    const t = span > 1 ? Math.min(1, Math.max(0, (renderTime - a.recvTime) / span)) : 1;

    const mapA = new Map(a.players.map((p) => [p.id, p]));
    const players = new Map();

    for (const pb of b.players) {
      if (pb.id === localId) {
        players.set(pb.id, pb);
        continue;
      }
      const pa = mapA.get(pb.id);
      if (!pa || !pa.alive || !pb.alive || Math.hypot(pb.x - pa.x, pb.z - pa.z) > 12) {
        players.set(pb.id, pb);
        continue;
      }
      let dyaw = pb.yaw - pa.yaw;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;

      players.set(pb.id, {
        ...pb,
        x: pa.x + (pb.x - pa.x) * t,
        y: pa.y + (pb.y - pa.y) * t,
        z: pa.z + (pb.z - pa.z) * t,
        yaw: pa.yaw + dyaw * t,
      });
    }

    const enemies = [];
    if (Array.isArray(b.enemies) && b.enemies.length > 0) {
      const enemyA = new Map((a.enemies || []).map((e) => [e.id, e]));
      for (const eb of b.enemies) {
        const ea = enemyA.get(eb.id);
        if (!ea || Math.hypot(eb.x - ea.x, eb.z - ea.z) > 10) {
          enemies.push(eb);
          continue;
        }
        enemies.push({
          ...eb,
          x: ea.x + (eb.x - ea.x) * t,
          y: ea.y + (eb.y - ea.y) * t,
          z: ea.z + (eb.z - ea.z) * t,
        });
      }
    }

    return {
      latest: b,
      players,
      enemies,
    };
  }
}
