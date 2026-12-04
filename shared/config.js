// Shared configuration and all game tunables for GLOAMFIELD.
// Used identically by both the authoritative server and browser client.

export const CONFIG = {
  world: {
    size: 220, // Tighter 220 x 220 m meadow (-110 to +110) so players find fights fast
    halfSize: 110,
    softBoundaryStart: 98,
    softBoundaryMaxPush: 28,
    defaultSeed: 73915,
    fogNear: 75,
    fogFar: 215, // Afternoon visibility: clear across most of the meadow
    wellCount: 5,
    cottageCount: 8,
    wallCount: 20,
    treeCount: 160,
    rockCount: 110,
  },

  player: {
    maxHp: 100,
    radius: 0.52,
    standHeight: 1.85,
    crouchHeight: 1.12,
    walkSpeed: 7.8,
    sprintSpeed: 11.6,
    crouchSpeed: 4.5,
    jumpSpeed: 8.8,
    gravity: 22.0,
    groundAccel: 55.0,
    airAccel: 18.0,
    regenDelay: 5.0,
    regenRate: 0, // Auto-healing disabled
    respawnDelay: 3.0,
    spawnShieldDuration: 3.0,
    respawnGloam: 25,
    wizardColors: [
      '#e84a3c', // Crimson
      '#2d8cf0', // Sapphire
      '#27ae60', // Emerald
      '#9b59b6', // Amethyst
      '#f39c12', // Amber
      '#16a085', // Teal
      '#e86f9a', // Rose
      '#f1c40f', // Sun Gold
    ],
  },

  camera: {
    fov: 65,
    distance: 4.5,
    shoulderOffset: 0.85,
    heightStanding: 1.62,
    heightCrouching: 1.02,
    minPitch: -1.15,
    maxPitch: 1.15,
    collisionRadius: 0.22,
  },

  spells: {
    sparkBolt: {
      id: 'sparkBolt',
      name: 'Spark Bolt',
      key: 'LMB',
      cost: 0,
      cooldown: 0.4,
      speed: 56.0,
      radius: 0.25,
      damage: 12,
      maxRange: 100.0,
      maxLife: 1.85,
    },
    emberLob: {
      id: 'emberLob',
      name: 'Ember Lob',
      key: 'RMB',
      cost: 35,
      cooldown: 1.25,
      speed: 29.0,
      gravity: 16.0,
      radius: 0.34,
      blastRadius: 4.0,
      maxDamage: 45,
      minDamage: 14,
      fireDuration: 4.5,
      fireRadius: 3.6,
      fireDps: 9.0,
    },
    windstep: {
      id: 'windstep',
      name: 'Windstep',
      key: 'E',
      cost: 20,
      cooldown: 2.6,
      distance: 8.0,
      duration: 0.2,
    },
    stoneWard: {
      id: 'stoneWard',
      name: 'Stone Ward',
      key: 'Q',
      cost: 30,
      cooldown: 4.5,
      placeDistance: 3.0,
      width: 3.4,
      height: 2.6,
      thickness: 0.65,
      hp: 90,
      duration: 6.0,
    },
    cataclysm: {
      id: 'cataclysm',
      name: 'Cataclysm',
      key: 'R',
      cost: 100,
      drainsAll: true,
      cooldown: 8.0,
      maxRange: 60.0,
      warningDuration: 1.5,
      radius: 9.0,
      maxDamage: 80,
      minDamage: 24,
      regrowDelay: 90.0,
    },
  },

  gloam: {
    maxGloam: 100,
    cellSize: 6,
    gridDim: 38, // 38 * 6 = 228 m centered at 0 (-114..+114), covers 220x220 world
    normalCapacity: 40,
    normalRegrow: 1.0,
    wellCapacity: 120,
    wellRegrow: 3.0,
    wellRadius: 9.0,
    passiveDrawRate: 2.0,
    attuneDrawPerCell: 8.0,
    attuneRadius: 8.0,
    depleteRecovery: 40.0,
    scorchDuration: 40.0,
    killBountyFraction: 0.5,
    beaconThreshold: 95,
  },

  stormfront: {
    enabled: true,
    radius: 24,
    speed: 4.2,
    gloamMultiplier: 2.0,
    lightningInterval: 5.5,
    lightningWarning: 1.1,
    lightningRadius: 4.0,
    lightningDamage: 26,
  },

  network: {
    simHz: 30,
    snapshotHz: 20,
    gloamSyncHz: 5,
    interpDelayMs: 100,
    defaultKillTarget: 15,
    minKillTarget: 3,
    maxKillTarget: 50,
    maxPlayers: 8,
    inputBufferMax: 120,
  },

  render: {
    grassChunkSize: 28,
    grassViewRadius: 68,
    bladesPerChunk: 1900,
  },
};
