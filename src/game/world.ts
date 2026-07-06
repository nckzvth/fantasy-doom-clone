export type Tile = 0 | 1 | 2 | 3;
export type EnemyKind = 'imp' | 'zombie' | 'skeleton' | 'death_speaker';

export const TILE_SIZE = 4;

interface Room {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
}

export interface EnemyDefinition {
  id: string;
  kind: EnemyKind;
  x: number;
  z: number;
  health: number;
  speed: number;
  damage: number;
}

interface GeneratedDungeon {
  map: Tile[][];
  rooms: Room[];
  startPosition: { x: number; z: number };
  startYaw: number;
  enemies: EnemyDefinition[];
  sealCount: number;
}

const WIDTH = 27;
const HEIGHT = 21;
const TARGET_ROOMS = 11;
const TARGET_SEALS = 4;

function mulberry32(seed: number): () => number {
  let state = seed;

  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function randomInt(random: () => number, min: number, max: number): number {
  return Math.floor(random() * (max - min + 1)) + min;
}

function makeOdd(value: number): number {
  return value % 2 === 0 ? value + 1 : value;
}

function intersects(a: Room, b: Room): boolean {
  return (
    a.x - 1 < b.x + b.w + 1 &&
    a.x + a.w + 1 > b.x - 1 &&
    a.y - 1 < b.y + b.h + 1 &&
    a.y + a.h + 1 > b.y - 1
  );
}

function carveRoom(map: Tile[][], room: Room): void {
  for (let y = room.y; y < room.y + room.h; y += 1) {
    for (let x = room.x; x < room.x + room.w; x += 1) {
      map[y][x] = 0;
    }
  }
}

function carveHorizontal(map: Tile[][], x1: number, x2: number, y: number): void {
  const [start, end] = x1 < x2 ? [x1, x2] : [x2, x1];

  for (let x = start; x <= end; x += 1) {
    map[y][x] = 0;
  }
}

function carveVertical(map: Tile[][], y1: number, y2: number, x: number): void {
  const [start, end] = y1 < y2 ? [y1, y2] : [y2, y1];

  for (let y = start; y <= end; y += 1) {
    map[y][x] = 0;
  }
}

function worldCenter(tile: number): number {
  return (tile + 0.5) * TILE_SIZE;
}

function placeSeals(map: Tile[][], start: Room, random: () => number): number {
  const candidates: Array<{ x: number; y: number; score: number }> = [];

  for (let y = 2; y < HEIGHT - 2; y += 1) {
    for (let x = 2; x < WIDTH - 2; x += 1) {
      if (map[y][x] !== 0) {
        continue;
      }

      const horizontalPassage = map[y][x - 1] === 0 && map[y][x + 1] === 0 && map[y - 1][x] !== 0 && map[y + 1][x] !== 0;
      const verticalPassage = map[y - 1][x] === 0 && map[y + 1][x] === 0 && map[y][x - 1] !== 0 && map[y][x + 1] !== 0;
      const distanceFromStart = Math.abs(x - start.cx) + Math.abs(y - start.cy);

      if ((horizontalPassage || verticalPassage) && distanceFromStart > 5) {
        candidates.push({ x, y, score: distanceFromStart + random() });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  let placed = 0;
  for (const candidate of candidates) {
    if (placed >= TARGET_SEALS) {
      break;
    }

    const tooClose = candidates.some((other) => map[other.y][other.x] === 2 && Math.abs(other.x - candidate.x) + Math.abs(other.y - candidate.y) < 5);

    if (!tooClose) {
      map[candidate.y][candidate.x] = 2;
      placed += 1;
    }
  }

  return placed;
}

function placeRockOutcrops(map: Tile[][], start: Room, random: () => number): void {
  for (let y = 2; y < HEIGHT - 2; y += 1) {
    for (let x = 2; x < WIDTH - 2; x += 1) {
      const nearStart = Math.abs(x - start.cx) + Math.abs(y - start.cy) < 6;

      if (map[y][x] === 1 && !nearStart && random() > 0.87) {
        map[y][x] = 3;
      }
    }
  }
}

function createEnemies(rooms: Room[]): EnemyDefinition[] {
  const enemyKinds: Array<Pick<EnemyDefinition, 'kind' | 'health' | 'speed' | 'damage'>> = [
    { kind: 'imp', health: 45, speed: 1.15, damage: 8 },
    { kind: 'zombie', health: 70, speed: 0.75, damage: 12 },
    { kind: 'skeleton', health: 55, speed: 0.95, damage: 10 },
    { kind: 'death_speaker', health: 95, speed: 0.65, damage: 16 },
    { kind: 'imp', health: 45, speed: 1.15, damage: 8 },
    { kind: 'skeleton', health: 55, speed: 0.95, damage: 10 }
  ];

  return rooms.slice(2, 2 + enemyKinds.length).map((room, index) => ({
    id: `${enemyKinds[index].kind}-${index + 1}`,
    ...enemyKinds[index],
    x: worldCenter(room.cx),
    z: worldCenter(room.cy)
  }));
}

function generateDungeon(seed = 0x515049): GeneratedDungeon {
  const random = mulberry32(seed);
  const map: Tile[][] = Array.from({ length: HEIGHT }, () => Array.from({ length: WIDTH }, () => 1 as Tile));
  const rooms: Room[] = [];

  for (let attempt = 0; attempt < 160 && rooms.length < TARGET_ROOMS; attempt += 1) {
    const w = makeOdd(randomInt(random, 3, 7));
    const h = makeOdd(randomInt(random, 3, 7));
    const x = randomInt(random, 1, WIDTH - w - 2);
    const y = randomInt(random, 1, HEIGHT - h - 2);
    const room: Room = { x, y, w, h, cx: Math.floor(x + w / 2), cy: Math.floor(y + h / 2) };

    if (rooms.every((other) => !intersects(room, other))) {
      rooms.push(room);
      carveRoom(map, room);
    }
  }

  rooms.sort((a, b) => a.cx - b.cx || a.cy - b.cy);

  for (let i = 1; i < rooms.length; i += 1) {
    const previous = rooms[i - 1];
    const current = rooms[i];

    if (i % 2 === 0) {
      carveHorizontal(map, previous.cx, current.cx, previous.cy);
      carveVertical(map, previous.cy, current.cy, current.cx);
    } else {
      carveVertical(map, previous.cy, current.cy, previous.cx);
      carveHorizontal(map, previous.cx, current.cx, current.cy);
    }
  }

  const start = rooms[0];
  const sealCount = placeSeals(map, start, random);
  placeRockOutcrops(map, start, random);

  return {
    map,
    rooms,
    startPosition: { x: worldCenter(start.cx), z: worldCenter(start.cy) },
    startYaw: -Math.PI / 2,
    enemies: createEnemies(rooms),
    sealCount
  };
}

const DUNGEON = generateDungeon();

export const WORLD_MAP = DUNGEON.map;
export const ROOMS = DUNGEON.rooms;
export const START_POSITION = DUNGEON.startPosition;
export const START_YAW = DUNGEON.startYaw;
export const ENEMIES = DUNGEON.enemies;
export const SEAL_COUNT = DUNGEON.sealCount;

export function tileAtWorld(x: number, z: number): Tile {
  const col = Math.floor(x / TILE_SIZE);
  const row = Math.floor(z / TILE_SIZE);

  if (row < 0 || row >= WORLD_MAP.length || col < 0 || col >= WORLD_MAP[row].length) {
    return 1;
  }

  return WORLD_MAP[row][col];
}

export function isSolidTile(tile: Tile): boolean {
  return tile === 1 || tile === 2 || tile === 3;
}

export function isBlocked(x: number, z: number, radius = 0.5): boolean {
  return (
    isSolidTile(tileAtWorld(x - radius, z - radius)) ||
    isSolidTile(tileAtWorld(x + radius, z - radius)) ||
    isSolidTile(tileAtWorld(x - radius, z + radius)) ||
    isSolidTile(tileAtWorld(x + radius, z + radius))
  );
}

export function carveDoorNear(x: number, z: number, forwardX: number, forwardZ: number): boolean {
  for (let distance = 1; distance <= TILE_SIZE * 1.4; distance += 0.4) {
    const col = Math.floor((x + forwardX * distance) / TILE_SIZE);
    const row = Math.floor((z + forwardZ * distance) / TILE_SIZE);

    if (WORLD_MAP[row]?.[col] === 2) {
      WORLD_MAP[row][col] = 0;
      return true;
    }
  }

  return false;
}
