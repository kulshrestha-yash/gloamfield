// Single-port HTTP + WebSocket server for GLOAMFIELD.
// Serves client/, shared/, and Three.js ESM files, plus prints the LAN URL.

import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { MSG } from '../shared/protocol.js';
import { RoomManager } from './RoomManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const PORT = Number(process.env.PORT) || 3000;
const app = express();

app.use('/shared', express.static(path.join(ROOT_DIR, 'shared')));
app.use('/vendor/three', express.static(path.join(ROOT_DIR, 'node_modules/three/build')));
app.use('/', express.static(path.join(ROOT_DIR, 'client')));

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server });
const roomManager = new RoomManager();

let nextClientNum = 1;

wss.on('connection', (ws) => {
  const playerId = `p_${nextClientNum++}`;

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    switch (msg.type) {
      case MSG.CREATE_ROOM:
        roomManager.createRoom(playerId, msg.name, ws, msg.killTarget, !!msg.debug);
        break;
      case MSG.JOIN_ROOM:
        roomManager.joinRoom(msg.code, playerId, msg.name, ws);
        break;
      case MSG.SET_KILL_TARGET: {
        const room = roomManager.getRoom(playerId);
        if (room) room.setKillTarget(playerId, msg.killTarget);
        break;
      }
      case MSG.START_MATCH: {
        const room = roomManager.getRoom(playerId);
        if (room) room.startMatch(playerId);
        break;
      }
      case MSG.REMATCH: {
        const room = roomManager.getRoom(playerId);
        if (room) room.rematch(playerId);
        break;
      }
      case MSG.INPUT: {
        const room = roomManager.getRoom(playerId);
        if (room) room.handleInput(playerId, msg);
        break;
      }
      case MSG.CAST_SPELL: {
        const room = roomManager.getRoom(playerId);
        if (room) room.handleCast(playerId, msg);
        break;
      }
      case MSG.PING:
        if (ws.readyState === 1) {
          ws.send(JSON.stringify({ type: MSG.PONG, t: msg.t }));
        }
        break;
    }
  });

  ws.on('close', () => {
    roomManager.leaveCurrent(playerId);
  });
});

function getLanUrls(port) {
  const urls = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        urls.push(`http://${net.address}:${port}`);
      }
    }
  }
  return urls;
}

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n=== GLOAMFIELD Server Running ===');
  console.log(`Local:   http://localhost:${PORT}`);
  console.log(`Debug:   http://localhost:${PORT}/?debug`);
  const lanUrls = getLanUrls(PORT);
  if (lanUrls.length > 0) {
    for (const u of lanUrls) {
      console.log(`LAN:     ${u}`);
    }
  }
  console.log('=================================\n');
});
