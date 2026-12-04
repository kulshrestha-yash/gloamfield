// WebSocket protocol message constants shared between client and server.

export const MSG = {
  // Client -> Server
  CREATE_ROOM: 'create_room',
  JOIN_ROOM: 'join_room',
  START_MATCH: 'start_match',
  SET_KILL_TARGET: 'set_kill_target',
  REMATCH: 'rematch',
  INPUT: 'input',
  CAST_SPELL: 'cast_spell',
  PING: 'ping',

  // Server -> Client
  ROOM_JOINED: 'room_joined',
  ROOM_STATE: 'room_state',
  ROOM_ERROR: 'room_error',
  MATCH_START: 'match_start',
  SNAPSHOT: 'snapshot',
  GLOAM_FULL: 'gloam_full',
  GLOAM_DELTA: 'gloam_delta',
  EVENT: 'event',
  PONG: 'pong',
};

export const GAME_EVENT = {
  SPELL_CAST: 'spell_cast',
  PROJECTILE_HIT: 'projectile_hit',
  EXPLOSION: 'explosion',
  DAMAGE: 'damage',
  KILL: 'kill',
  MATCH_OVER: 'match_over',
  PROP_DESTROYED: 'prop_destroyed',
  PROP_RESTORED: 'prop_restored',
  WARD_SPAWNED: 'ward_spawned',
  WARD_DESTROYED: 'ward_destroyed',
  CATACLYSM_WARNING: 'cataclysm_warning',
  CATACLYSM_STRIKE: 'cataclysm_strike',
  LIGHTNING_WARNING: 'lightning_warning',
  LIGHTNING_STRIKE: 'lightning_strike',
};
