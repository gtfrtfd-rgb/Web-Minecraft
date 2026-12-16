// Per-chunk block light (torches, glowstone) with flood-fill propagation.
// Light leaves a source at its emission level 14/15 and loses one level per
// step through any non-opaque block. Only loaded chunks store light.

import { isOpaque, lightEmission } from './blocks.ts';
import { CHUNK_SIZE, Chunk, WORLD_HEIGHT } from './chunk.ts';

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

function chunkKeyNumber(cx: number, cz: number): number {
  return (cx + CHUNK_KEY_OFFSET) * CHUNK_KEY_STRIDE + (cz + CHUNK_KEY_OFFSET);
}

function cellIndex(x: number, y: number, z: number): number {
  return (y << 8) | ((z & 15) << 4) | (x & 15);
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
    const x0 = cx * CHUNK_SIZE;
    const z0 = cz * CHUNK_SIZE;

    const west = this.array(cx - 1, cz);
    if (west) {
      for (let y = 0; y < WORLD_HEIGHT; y += 1) {
        for (let z = 0; z < CHUNK_SIZE; z += 1) {
          const level = west[(y << 8) | (z << 4) | (CHUNK_SIZE - 1)] ?? 0;
          if (level > 1) this.seedInto(buckets, x0, y, z0 + z, level - 1);
        }
      }
    }
    const east = this.array(cx + 1, cz);
    if (east) {
      for (let y = 0; y < WORLD_HEIGHT; y += 1) {
        for (let z = 0; z < CHUNK_SIZE; z += 1) {
          const level = east[(y << 8) | (z << 4)] ?? 0;
          if (level > 1) this.seedInto(buckets, x0 + CHUNK_SIZE - 1, y, z0 + z, level - 1);
        }
      }
    }
    const north = this.array(cx, cz - 1);
    if (north) {
      for (let y = 0; y < WORLD_HEIGHT; y += 1) {
        for (let x = 0; x < CHUNK_SIZE; x += 1) {
          const level = north[(y << 8) | ((CHUNK_SIZE - 1) << 4) | x] ?? 0;
          if (level > 1) this.seedInto(buckets, x0 + x, y, z0, level - 1);
        }
      }
    }
    const south = this.array(cx, cz + 1);
    if (south) {
      for (let y = 0; y < WORLD_HEIGHT; y += 1) {
        for (let x = 0; x < CHUNK_SIZE; x += 1) {
          const level = south[(y << 8) | x] ?? 0;
          if (level > 1) this.seedInto(buckets, x0 + x, y, z0 + CHUNK_SIZE - 1, level - 1);
        }
      }
    }
    this.propagate(buckets);
  }

  // Removes a chunk and recomputes the ring around it, because its torches
  // may have been the only reason neighbouring cells were lit.
  chunkUnloaded(cx: number, cz: number): void {
    this.levels.delete(chunkKeyNumber(cx, cz));
    this.relightRegion(cx, cz);
  }

  // Only opacity and emission changes can alter the light field.
  blockChanged(x: number, y: number, z: number, oldId: number, newId: number): void {
    if (oldId === newId) return;
    if (lightEmission(oldId) === lightEmission(newId) && isOpaque(oldId) === isOpaque(newId)) {
      return;
    }
    const cx = x >> 4;
    const cz = z >> 4;
    if (!this.levels.has(chunkKeyNumber(cx, cz))) return;
    this.relightRegion(cx, cz);
  }

  private setMax(buckets: Buckets, x: number, y: number, z: number, level: number): void {
    if (level < 1 || y < 0 || y >= WORLD_HEIGHT) return;
    const cx = x >> 4;
    const cz = z >> 4;
    const data = this.array(cx, cz);
    if (!data) return;
    const index = cellIndex(x, y, z);
    if ((data[index] ?? 0) >= level) return;
    data[index] = level;
    buckets[level].push(x, y, z);
  }

  private seedInto(buckets: Buckets, x: number, y: number, z: number, level: number): void {
    if (level < 1 || y < 0 || y >= WORLD_HEIGHT) return;
    const chunk = this.source.getChunk(x >> 4, z >> 4);
    if (!chunk) return;
    if (isOpaque(chunk.data[cellIndex(x, y, z)] ?? 0)) return;
    this.setMax(buckets, x, y, z, level);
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

    const H = CHUNK_SIZE;
    for (const { chunk, dx, dz } of region) {
      const x0 = chunk.cx * H;
      const z0 = chunk.cz * H;
      if (dx === -1) {
        const west = this.array(chunk.cx - 1, chunk.cz);
        if (west) {
          for (let y = 0; y < WORLD_HEIGHT; y += 1) {
            for (let z = 0; z < H; z += 1) {
              const level = west[(y << 8) | (z << 4) | (H - 1)] ?? 0;
              if (level > 1) this.seedInto(buckets, x0, y, z0 + z, level - 1);
            }
          }
        }
      }
      if (dx === 1) {
        const east = this.array(chunk.cx + 1, chunk.cz);
        if (east) {
          for (let y = 0; y < WORLD_HEIGHT; y += 1) {
            for (let z = 0; z < H; z += 1) {
              const level = east[(y << 8) | (z << 4)] ?? 0;
              if (level > 1) this.seedInto(buckets, x0 + H - 1, y, z0 + z, level - 1);
            }
          }
        }
      }
      if (dz === -1) {
        const north = this.array(chunk.cx, chunk.cz - 1);
        if (north) {
          for (let y = 0; y < WORLD_HEIGHT; y += 1) {
            for (let x = 0; x < H; x += 1) {
              const level = north[(y << 8) | ((H - 1) << 4) | x] ?? 0;
              if (level > 1) this.seedInto(buckets, x0 + x, y, z0, level - 1);
            }
          }
        }
      }
      if (dz === 1) {
        const south = this.array(chunk.cx, chunk.cz + 1);
        if (south) {
          for (let y = 0; y < WORLD_HEIGHT; y += 1) {
            for (let x = 0; x < H; x += 1) {
              const level = south[(y << 8) | x] ?? 0;
              if (level > 1) this.seedInto(buckets, x0 + x, y, z0 + H - 1, level - 1);
            }
          }
        }
      }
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
          this.visit(buckets, x + ox, y + oy, z + oz, next);
        }
      }
    }
  }

  private visit(buckets: Buckets, x: number, y: number, z: number, level: number): void {
    if (level < 1 || y < 0 || y >= WORLD_HEIGHT) return;
    const cx = x >> 4;
    const cz = z >> 4;
    const chunk = this.source.getChunk(cx, cz);
    if (!chunk) return;
    const data = this.array(cx, cz);
    if (!data) return;
    const index = cellIndex(x, y, z);
    if ((data[index] ?? 0) >= level) return;
    if (isOpaque(chunk.data[index] ?? 0)) return;
    data[index] = level;
    buckets[level].push(x, y, z);
  }
}
