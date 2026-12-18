// Per-chunk block light (torches, glowstone) with flood-fill propagation.
// Light leaves a source at its emission level 14/15 and loses one level per
// step through any non-opaque block. Only loaded chunks store light.

import { isOpaque, lightEmission } from './blocks.ts';
import { CHUNK_SIZE, Chunk, WORLD_HEIGHT, blockIndex } from './chunk.ts';

export interface LightChunkSource {
  getChunk(cx: number, cz: number): Chunk | null;
}

export const MAX_LIGHT = 15;
export const CHUNK_VOLUME = CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT;
const CHUNK_KEY_OFFSET = 1 << 20;
const CHUNK_KEY_STRIDE = 1 << 22;
const NEIGHBORS = [
  [1, 0, 0], [-1, 0, 0],
  [0, 1, 0], [0, -1, 0],
  [0, 0, 1], [0, 0, -1],
] as const;
const BORDER_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;

function chunkKeyNumber(cx: number, cz: number): number {
  return (cx + CHUNK_KEY_OFFSET) * CHUNK_KEY_STRIDE + (cz + CHUNK_KEY_OFFSET);
}

function cellIndex(x: number, y: number, z: number): number {
  return blockIndex(x & 15, y, z & 15);
}

// Level -> brightness buckets. Processing 15..1 means each cell is first
// reached at its brightest possible level, so no priority queue is needed.
type Buckets = number[][];

function makeBuckets(): Buckets {
  const buckets: number[][] = new Array(MAX_LIGHT + 1);
  for (let level = 0; level <= MAX_LIGHT; level += 1) buckets[level] = [];
  return buckets;
}

export class BlockLight {
  readonly source: LightChunkSource;
  private readonly levels: Map<number, Uint8Array>;

  constructor(source: LightChunkSource) {
    this.source = source;
    this.levels = new Map();
  }

  private array(cx: number, cz: number): Uint8Array | null {
    return this.levels.get(chunkKeyNumber(cx, cz)) ?? null;
  }

  dataFor(cx: number, cz: number): Uint8Array | null {
    return this.array(cx, cz);
  }

  get(x: number, y: number, z: number): number {
    if (y < 0 || y >= WORLD_HEIGHT) return 0;
    const data = this.array(x >> 4, z >> 4);
    return data ? (data[cellIndex(x, y, z)] ?? 0) : 0;
  }

  // Adds a freshly loaded chunk and lets existing neighbour light spill in.
  // New sources inside the chunk propagate back out to loaded neighbours.
  chunkLoaded(cx: number, cz: number): void {
    const key = chunkKeyNumber(cx, cz);
    if (this.levels.has(key) && this.source.getChunk(cx, cz)) return;
    const data = new Uint8Array(CHUNK_VOLUME);
    this.levels.set(key, data);
    const chunk = this.source.getChunk(cx, cz);
    if (!chunk) {
      this.levels.delete(key);
      return;
    }

    const buckets = makeBuckets();
    this.seedEmitters(buckets, chunk);
    for (const [dx, dz] of BORDER_DIRS) this.seedBorder(buckets, cx, cz, dx, dz);
    this.propagate(buckets);
  }

  // Copies light from the shared border of one loaded neighbour into (cx, cz).
  // (dirX, dirZ) points from the target chunk towards that neighbour.
  private seedBorder(
    buckets: Buckets, cx: number, cz: number, dirX: number, dirZ: number,
  ): void {
    const neighbor = this.array(cx + dirX, cz + dirZ);
    if (!neighbor) return;
    const alongX = dirX !== 0;
    const neighborBorder = dirX === -1 || dirZ === -1 ? CHUNK_SIZE - 1 : 0;
    const targetBorder = dirX === 1 || dirZ === 1 ? CHUNK_SIZE - 1 : 0;
    const x0 = cx * CHUNK_SIZE;
    const z0 = cz * CHUNK_SIZE;
    for (let y = 0; y < WORLD_HEIGHT; y += 1) {
      const yBase = y << 8;
      for (let i = 0; i < CHUNK_SIZE; i += 1) {
        const index = alongX
          ? yBase | (i << 4) | neighborBorder
          : yBase | (neighborBorder << 4) | i;
        const level = neighbor[index];
        if (level <= 1) continue;
        const x = x0 + (alongX ? targetBorder : i);
        const z = z0 + (alongX ? i : targetBorder);
        this.seedInto(buckets, x, y, z, level - 1);
      }
    }
  }

  // Removes a chunk and recomputes the ring around it, because its torches
  // may have been the only reason neighbouring cells were lit.
  chunkUnloaded(cx: number, cz: number): void {
    this.levels.delete(chunkKeyNumber(cx, cz));
    this.relightRegion(cx, cz);
  }

  // Only opacity and emission changes can alter the light field.
  blockChanged(x: number, z: number, oldId: number, newId: number): void {
    if (oldId === newId) return;
    if (lightEmission(oldId) === lightEmission(newId) && isOpaque(oldId) === isOpaque(newId)) {
      return;
    }
    const cx = x >> 4;
    const cz = z >> 4;
    if (!this.levels.has(chunkKeyNumber(cx, cz))) return;
    this.relightRegion(cx, cz);
  }

  private writeLight(
    buckets: Buckets, x: number, y: number, z: number, level: number, allowOpaque: boolean,
  ): void {
    if (level < 1 || y < 0 || y >= WORLD_HEIGHT) return;
    const cx = x >> 4;
    const cz = z >> 4;
    const chunk = this.source.getChunk(cx, cz);
    if (!chunk) return;
    const data = this.array(cx, cz);
    if (!data) return;
    const index = cellIndex(x, y, z);
    if ((data[index] ?? 0) >= level) return;
    if (!allowOpaque && isOpaque(chunk.data[index] ?? 0)) return;
    data[index] = level;
    buckets[level].push(x, y, z);
  }

  // Emitter seeding ignores opacity: glowstone itself is an opaque emitter.
  private setMax(buckets: Buckets, x: number, y: number, z: number, level: number): void {
    this.writeLight(buckets, x, y, z, level, true);
  }

  private seedInto(buckets: Buckets, x: number, y: number, z: number, level: number): void {
    this.writeLight(buckets, x, y, z, level, false);
  }

  private seedEmitters(buckets: Buckets, chunk: Chunk): void {
    const data = chunk.data;
    const x0 = chunk.cx * CHUNK_SIZE;
    const z0 = chunk.cz * CHUNK_SIZE;
    for (let y = 0; y < WORLD_HEIGHT; y += 1) {
      const yBase = y << 8;
      for (let z = 0; z < CHUNK_SIZE; z += 1) {
        const row = yBase | (z << 4);
        for (let x = 0; x < CHUNK_SIZE; x += 1) {
          const emission = lightEmission(data[row | x] ?? 0);
          if (emission > 0) this.setMax(buckets, x0 + x, y, z0 + z, emission);
        }
      }
    }
  }

  // Clears a 3x3 chunk region around (cx, cz) and recomputes it from emitters
  // inside the region plus already valid light just outside its border. Since
  // light reaches at most 15 blocks, an edit can only affect this 3x3 area.
  private relightRegion(cx: number, cz: number): void {
    const buckets = makeBuckets();
    const region: Array<{ chunk: Chunk; dx: number; dz: number }> = [];
    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const ccx = cx + dx;
        const ccz = cz + dz;
        const chunk = this.source.getChunk(ccx, ccz);
        if (!chunk) continue;
        const key = chunkKeyNumber(ccx, ccz);
        let data = this.levels.get(key);
        if (!data) {
          data = new Uint8Array(CHUNK_VOLUME);
          this.levels.set(key, data);
        }
        data.fill(0);
        region.push({ chunk, dx, dz });
      }
    }
    for (const entry of region) this.seedEmitters(buckets, entry.chunk);

    // Only edges of the region border an untouched chunk. Inner shared borders
    // are already covered by emitters and propagation across the region.
    for (const { chunk, dx, dz } of region) {
      if (dx === -1) this.seedBorder(buckets, chunk.cx, chunk.cz, -1, 0);
      if (dx === 1) this.seedBorder(buckets, chunk.cx, chunk.cz, 1, 0);
      if (dz === -1) this.seedBorder(buckets, chunk.cx, chunk.cz, 0, -1);
      if (dz === 1) this.seedBorder(buckets, chunk.cx, chunk.cz, 0, 1);
    }
    this.propagate(buckets);
  }

  private propagate(buckets: Buckets): void {
    for (let level = MAX_LIGHT; level > 1; level -= 1) {
      const queue = buckets[level];
      for (let i = 0; i < queue.length; i += 3) {
        const x = queue[i];
        const y = queue[i + 1];
        const z = queue[i + 2];
        if (this.get(x, y, z) !== level) continue;
        const next = level - 1;
        for (const [ox, oy, oz] of NEIGHBORS) {
          this.seedInto(buckets, x + ox, y + oy, z + oz, next);
        }
      }
    }
  }
}
