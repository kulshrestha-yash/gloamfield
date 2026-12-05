// Manages 4-letter room codes, player-to-room routing, and cleanup.

import { CONFIG } from '../shared/config.js';
import { MSG } from '../shared/protocol.js';
import { GameRoom } from './GameRoom.js';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

export class RoomManager {
  constructor() {
    this.rooms = new Map();
    this.playerRoom = new Map();
  }

  generateCode() {
    for (let attempt = 0; attempt < 100; attempt++) {
      let code = '';
      for (let i = 0; i < 4; i++) {
        code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return 'GLOA';
  }

  createRoom(
    playerId,
    name,
    ws,
    killTarget,
    debugMode = false,
    mode = 'pvp',
    skin = 'default',
    bestOf = CONFIG.knockback.defaultBestOf,
    difficulty = CONFIG.horde.defaultDifficulty,
    element = 'fire'
  ) {
    this.leaveCurrent(playerId);
    const code = this.generateCode();
    const room = new GameRoom(code, playerId, killTarget, debugMode, mode, bestOf, difficulty);
    room.onEmpty = (emptyCode) => {
      this.rooms.delete(emptyCode);
    };
    this.rooms.set(code, room);
    this.playerRoom.set(playerId, room);
    room.addPlayer(playerId, name, ws, skin, element);

    if (debugMode) {
      room.startMatch(playerId);
    }
    return room;
  }

  joinRoom(codeRaw, playerId, name, ws, skin = 'default', element = 'fire') {
    const code = String(codeRaw || '').trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) {
      ws.send(JSON.stringify({ type: MSG.ROOM_ERROR, message: `Room "${code}" not found.` }));
      return null;
    }
    const humanCount = [...room.players.values()].filter((p) => !p.isDummy).length;
    if (humanCount >= CONFIG.network.maxPlayers) {
      ws.send(JSON.stringify({ type: MSG.ROOM_ERROR, message: `Room "${code}" is full (max ${CONFIG.network.maxPlayers}).` }));
      return null;
    }
    this.leaveCurrent(playerId);
    this.playerRoom.set(playerId, room);
    room.addPlayer(playerId, name, ws, skin, element);
    return room;
  }

  leaveCurrent(playerId) {
    const existing = this.playerRoom.get(playerId);
    if (existing) {
      existing.removePlayer(playerId);
      this.playerRoom.delete(playerId);
    }
  }

  getRoom(playerId) {
    return this.playerRoom.get(playerId) || null;
  }
}
