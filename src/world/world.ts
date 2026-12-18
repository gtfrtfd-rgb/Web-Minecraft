// World container: chunk lookup, generation, block edits and persistence.

import { AIR, BLOCK_COUNT, ID, isOpaque, isSolid } from './blocks.ts';
import { CHUNK_SIZE, Chunk, WORLD_HEIGHT, blockIndex, chunkKey } from './chunk.ts';
import { BlockLight } from './light.ts';
const CHUNK_CELLS = CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type BlockEdits = Record<string, number>;

// Anything that can fill a fresh chunk. World only calls generate, so tests
// and tools can supply a flat or scripted terrain without the full generator.
export interface TerrainLike {
  generate(chunk: Chunk): void;
}

export class World {
  readonly seed: number;
  readonly terrain: TerrainLike;
  readonly chunks: Map<string, Chunk>;
  // chunkKey -> Map<blockIndex, blockId>
  readonly edits: Map<string, Map<number, number>>;
  readonly light: BlockLight;

  constructor(seed: number, terrain: TerrainLike, edits: BlockEdits = {}) {
    this.seed = seed;
    this.terrain = terrain;
    this.chunks = new Map();
    this.edits = new Map();
    this.light = new BlockLight(this);
    this.importEdits(edits);
  }

  importEdits(edits: BlockEdits): void {
    for (const [key, rawId] of Object.entries(edits)) {
      const parts = key.split(',');
      if (parts.length !== 3 || parts.some((part) => part.trim() === '')) continue;
      const x = Number(parts[0]);
      const y = Number(parts[1]);
      const z = Number(parts[2]);
      if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || !Number.isSafeInteger(z)) continue;
      if (y < 0 || y >= WORLD_HEIGHT) continue;
      if (!Number.isSafeInteger(rawId) || rawId < AIR || rawId > BLOCK_COUNT) continue;
      const cx = Math.floor(x / CHUNK_SIZE);
      const cz = Math.floor(z / CHUNK_SIZE);
      const lx = x - cx * CHUNK_SIZE;
      const lz = z - cz * CHUNK_SIZE;
      const ck = chunkKey(cx, cz);
      let bucket = this.edits.get(ck);
      if (!bucket) {
        bucket = new Map();
        this.edits.set(ck, bucket);
      }
      bucket.set(blockIndex(lx, y, lz), rawId);
    }
  }

  exportEdits(): BlockEdits {
    const out: BlockEdits = {};
    for (const [ck, map] of this.edits) {
      const [cx, cz] = ck.split(',').map(Number);
      for (const [index, id] of map) {
        const x = cx * CHUNK_SIZE + (index & 15);
        const z = cz * CHUNK_SIZE + ((index >> 4) & 15);
        const y = index >> 8;
        out[`${x},${y},${z}`] = id;
      }
    }
    return out;
  }

  hasChunk(cx: number, cz: number): boolean {
    return this.chunks.has(chunkKey(cx, cz));
  }

  getChunk(cx: number, cz: number): Chunk | null {
    return this.chunks.get(chunkKey(cx, cz)) ?? null;
  }

  private applyEdits(key: string, chunk: Chunk): void {
    const edits = this.edits.get(key);
    if (!edits) return;
    for (const [index, id] of edits) chunk.data[index] = id;
  }

  private installChunk(cx: number, cz: number, key: string, chunk: Chunk): Chunk {
    this.applyEdits(key, chunk);
    chunk.generated = true;
    this.chunks.set(key, chunk);
    this.light.chunkLoaded(cx, cz);
    return chunk;
  }

  ensureChunk(cx: number, cz: number): Chunk {
    const key = chunkKey(cx, cz);
    const existing = this.chunks.get(key);
    if (existing) return existing;
    const chunk = new Chunk(cx, cz);
    this.terrain.generate(chunk);
    return this.installChunk(cx, cz, key, chunk);
  }

  // Stores a chunk produced elsewhere (for example in a terrain worker) and
  // replays saved edits on top of the generated data.
  insertGeneratedChunk(cx: number, cz: number, data: Uint16Array): Chunk {
    const key = chunkKey(cx, cz);
    const existing = this.chunks.get(key);
    if (existing) return existing;
    if (data.length !== CHUNK_CELLS) {
      throw new Error(`Chunk data has ${data.length} cells, expected ${CHUNK_CELLS}`);
    }
    const chunk = new Chunk(cx, cz, data);
    return this.installChunk(cx, cz, key, chunk);
  }

  // Returns true when the chunk was relit, meaning neighbors may need a remesh.
  unloadChunk(cx: number, cz: number): boolean {
    const key = chunkKey(cx, cz);
    const existing = this.chunks.get(key);
    if (!existing) return false;
    let hadLight = false;
    const light = this.light.dataFor(cx, cz);
    if (light) {
      for (let i = 0; i < light.length; i += 1) {
        if (light[i]) {
          hadLight = true;
          break;
        }
      }
    }
    this.chunks.delete(key);
    this.light.chunkUnloaded(cx, cz);
    return hadLight;
  }

  getChunkLight(cx: number, cz: number): Uint8Array | null {
    return this.light.dataFor(cx, cz);
  }

  getBlockLight(x: number, y: number, z: number): number {
    return this.light.get(x, y, z);
  }

  // Block coordinates are integers; shifts keep negative chunks correct.
  getBlockFast(x: number, y: number, z: number): number {
    if (y < 0 || y >= WORLD_HEIGHT) return AIR;
    const chunk = this.chunks.get(chunkKey(x >> 4, z >> 4));
    if (!chunk) return AIR;
    return chunk.data[blockIndex(x & 15, y, z & 15)];
  }

  getBlock(x: number, y: number, z: number): number {
    return this.getBlockFast(x, y, z);
  }

  setBlock(x: number, y: number, z: number, id: number): boolean {
    if (y < 1 || y >= WORLD_HEIGHT) return false;
    const cx = x >> 4;
    const cz = z >> 4;
    const key = chunkKey(cx, cz);
    const chunk = this.chunks.get(key);
    if (!chunk) return false;
    const index = blockIndex(x & 15, y, z & 15);
    const oldId = chunk.data[index];
    chunk.data[index] = id;

    let bucket = this.edits.get(key);
    if (!bucket) {
      bucket = new Map();
      this.edits.set(key, bucket);
    }
    bucket.set(index, id);
    this.light.blockChanged(x, z, oldId, id);
    return true;
  }

  highestOpaqueY(x: number, z: number): number {
    const cx = x >> 4;
    const cz = z >> 4;
    if (!this.chunks.has(chunkKey(cx, cz))) return WORLD_HEIGHT;
    for (let y = WORLD_HEIGHT - 1; y >= 0; y -= 1) {
      if (isOpaque(this.getBlockFast(x, y, z))) return y + 1;
    }
    return 0;
  }

  findSpawn(preferredX = 8, preferredZ = 8): Vec3 {
    let fallback: Vec3 | null = null;
    for (let radius = 0; radius <= 64; radius += 1) {
      for (let dz = -radius; dz <= radius; dz += 1) {
        for (let dx = -radius; dx <= radius; dx += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== radius) continue;
          const x = Math.floor(preferredX) + dx;
          const z = Math.floor(preferredZ) + dz;
          const cx = Math.floor(x / CHUNK_SIZE);
          const cz = Math.floor(z / CHUNK_SIZE);
          const chunk = this.getChunk(cx, cz);
          if (!chunk) continue;
          for (let y = WORLD_HEIGHT - 2; y > 2; y -= 1) {
            const id = this.getBlockFast(x, y, z);
            if (isSolid(id) && isOpaque(id)) {
              let clear = true;
              for (let dy = 1; dy <= 7; dy += 1) {
                const above = this.getBlockFast(x, y + dy, z);
                if (above !== AIR && isSolid(above)) {
                  clear = false;
                  break;
                }
              }
              if (!clear) break;
              let roomy = true;
              for (let ddz = -1; ddz <= 1 && roomy; ddz += 1) {
                for (let ddx = -1; ddx <= 1; ddx += 1) {
                  if (isSolid(this.getBlockFast(x + ddx, y + 1, z + ddz))
                    || isSolid(this.getBlockFast(x + ddx, y + 2, z + ddz))) {
                    roomy = false;
                    break;
                  }
                }
              }
              if (!roomy) break;
              const spot: Vec3 = { x: x + 0.5, y: y + 1, z: z + 0.5 };
              if (id === ID.grass_block) return spot;
              if (!fallback) fallback = spot;
              break;
            }
          }
        }
      }
    }
    return fallback ?? { x: 8.5, y: 80, z: 8.5 };
  }
}
