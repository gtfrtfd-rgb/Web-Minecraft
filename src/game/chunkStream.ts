// Streaming around the player: unloads far chunks, generates missing ones in
// workers (or synchronously as a fallback) and asks the renderer to remesh.

import { CHUNK_SIZE, chunkKey } from '../world/chunk.ts';
import type { World } from '../world/world.ts';

export interface ChunkMeshTarget {
  requestWithNeighbors(cx: number, cz: number): void;
  dispose(cx: number, cz: number): void;
}

export interface ChunkGenerator {
  generate(cx: number, cz: number): Promise<Uint16Array>;
}

export interface ChunkStreamerOptions {
  world: World;
  renderer: ChunkMeshTarget;
  radius: number;
  generator?: ChunkGenerator | null;
  batchSize?: number;
  interval?: number;
  onReady?: (cx: number, cz: number) => void;
}

export interface ChunkOrderEntry {
  cx: number;
  cz: number;
  dist: number;
}

export function chunkOrder(centerCx: number, centerCz: number, radius: number): ChunkOrderEntry[] {
  const list: ChunkOrderEntry[] = [];
  for (let dz = -radius; dz <= radius; dz += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      list.push({ cx: centerCx + dx, cz: centerCz + dz, dist: dx * dx + dz * dz });
    }
  }
  list.sort((a, b) => a.dist - b.dist);
  return list;
}

export class ChunkStreamer {
  readonly world: World;
  readonly renderer: ChunkMeshTarget;
  radius: number;
  readonly generator: ChunkGenerator | null;
  readonly batchSize: number;
  readonly interval: number;
  readonly onReady: ((cx: number, cz: number) => void) | null;
  readonly pending: Set<string>;
  timer: number;
  centerCx: number;
  centerCz: number;

  constructor(options: ChunkStreamerOptions) {
    this.world = options.world;
    this.renderer = options.renderer;
    this.radius = options.radius;
    this.generator = options.generator ?? null;
    this.batchSize = Math.max(1, options.batchSize ?? (this.generator ? 4 : 2));
    this.interval = options.interval ?? 0.35;
    this.onReady = options.onReady ?? null;
    this.pending = new Set();
    this.timer = 0;
    this.centerCx = 0;
    this.centerCz = 0;
  }

  setRadius(radius: number): void {
    this.radius = Math.max(1, Math.floor(radius));
  }

  update(dt: number, playerX: number, playerZ: number): void {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = this.interval;

    const pcx = Math.floor(playerX / CHUNK_SIZE);
    const pcz = Math.floor(playerZ / CHUNK_SIZE);
    this.centerCx = pcx;
    this.centerCz = pcz;
    const keepRadius = this.radius + 2;

    for (const key of [...this.world.chunks.keys()]) {
      const [cx, cz] = key.split(',').map(Number);
      if (Math.abs(cx - pcx) > keepRadius || Math.abs(cz - pcz) > keepRadius) {
        this.renderer.dispose(cx, cz);
        const relit = this.world.unloadChunk(cx, cz);
        // Torches in the unloaded chunk may have lit its loaded neighbours.
        if (relit) this.renderer.requestWithNeighbors(cx, cz);
      }
    }

    const missing: ChunkOrderEntry[] = [];
    for (let dz = -this.radius; dz <= this.radius; dz += 1) {
      for (let dx = -this.radius; dx <= this.radius; dx += 1) {
        const cx = pcx + dx;
        const cz = pcz + dz;
        if (this.world.hasChunk(cx, cz) || this.pending.has(chunkKey(cx, cz))) continue;
        missing.push({ cx, cz, dist: dx * dx + dz * dz });
      }
    }
    missing.sort((a, b) => a.dist - b.dist);
    const batch = missing.slice(0, this.batchSize);

    if (!this.generator) {
      for (const { cx, cz } of batch) {
        this.world.ensureChunk(cx, cz);
        this.renderer.requestWithNeighbors(cx, cz);
        this.onReady?.(cx, cz);
      }
      return;
    }

    for (const { cx, cz } of batch) {
      void this.generateOne(cx, cz);
    }
  }

  private withinKeepRadius(cx: number, cz: number): boolean {
    const keepRadius = this.radius + 2;
    return Math.abs(cx - this.centerCx) <= keepRadius
      && Math.abs(cz - this.centerCz) <= keepRadius;
  }

  private async generateOne(cx: number, cz: number): Promise<void> {
    const key = chunkKey(cx, cz);
    const generator = this.generator;
    if (!generator) return;
    this.pending.add(key);
    try {
      const data = await generator.generate(cx, cz);
      if (!this.withinKeepRadius(cx, cz) || this.world.hasChunk(cx, cz)) return;
      this.world.insertGeneratedChunk(cx, cz, data);
      this.renderer.requestWithNeighbors(cx, cz);
      this.onReady?.(cx, cz);
    } catch (error) {
      console.warn('Chunk generation worker failed, falling back to main thread', error);
      if (!this.withinKeepRadius(cx, cz) || this.world.hasChunk(cx, cz)) return;
      this.world.ensureChunk(cx, cz);
      this.renderer.requestWithNeighbors(cx, cz);
      this.onReady?.(cx, cz);
    } finally {
      this.pending.delete(key);
    }
  }
}
