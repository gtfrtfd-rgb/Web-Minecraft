import test from 'node:test';
import assert from 'node:assert/strict';

import { ID } from '../src/world/blocks.ts';
import { CHUNK_SIZE, Chunk, chunkKey } from '../src/world/chunk.ts';
import { World } from '../src/world/world.ts';
import type { TerrainLike } from '../src/world/world.ts';
import { ChunkStreamer, chunkOrder } from '../src/game/chunkStream.ts';
import type { ChunkMeshTarget } from '../src/game/chunkStream.ts';
import { loadInitialWorld } from '../src/game/initialWorld.ts';
import type { InitialGenerator } from '../src/game/initialWorld.ts';

class FlatTerrain implements TerrainLike {
  generate(chunk: Chunk): void {
    for (let z = 0; z < CHUNK_SIZE; z += 1) {
      for (let x = 0; x < CHUNK_SIZE; x += 1) {
        chunk.set(x, 0, z, ID.bedrock);
        chunk.set(x, 4, z, ID.grass_block);
      }
    }
  }
}

interface RendererLog {
  requests: string[];
  disposed: string[];
  asyncBuilds: string[];
  syncBuilds: string[];
}

interface MockRenderer extends ChunkMeshTarget, RendererLog {
  buildAsync(cx: number, cz: number): Promise<void>;
  buildNow(cx: number, cz: number): void;
}

function mockRenderer(): MockRenderer {
  const renderer: MockRenderer = {
    requests: [],
    disposed: [],
    asyncBuilds: [],
    syncBuilds: [],
    requestWithNeighbors(cx, cz) {
      renderer.requests.push(chunkKey(cx, cz));
    },
    dispose(cx, cz) {
      renderer.disposed.push(chunkKey(cx, cz));
    },
    async buildAsync(cx, cz) {
      renderer.asyncBuilds.push(chunkKey(cx, cz));
    },
    buildNow(cx, cz) {
      renderer.syncBuilds.push(chunkKey(cx, cz));
    },
  };
  return renderer;
}

function fillChunkData(marker: number): Uint16Array {
  const chunk = new Chunk(0, 0);
  for (let z = 0; z < CHUNK_SIZE; z += 1) {
    for (let x = 0; x < CHUNK_SIZE; x += 1) {
      chunk.set(x, 0, z, ID.bedrock);
      chunk.set(x, 4, z, ID.grass_block);
    }
  }
  chunk.set(0, 5, 0, marker);
  return chunk.data;
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
};

test('chunkOrder returns a square sorted from the centre outward', () => {
  const entries = chunkOrder(2, -3, 2);
  assert.equal(entries.length, 25);
  assert.deepEqual(entries[0], { cx: 2, cz: -3, dist: 0 });
  for (let i = 1; i < entries.length; i += 1) {
    assert.ok(entries[i].dist >= entries[i - 1].dist);
  }
  assert.equal(new Set(entries.map((e) => `${e.cx},${e.cz}`)).size, 25);
  assert.equal(chunkOrder(0, 0, 0).length, 1);
});

test('sync streamer loads nearest chunks in batches and disposes far ones', () => {
  const world = new World(1, new FlatTerrain());
  const renderer = mockRenderer();
  world.ensureChunk(10, 10);
  const streamer = new ChunkStreamer({
    world,
    renderer,
    radius: 1,
    batchSize: 2,
    interval: 0.5,
  });
  assert.equal(streamer.pending.size, 0);

  streamer.update(0.1, 0.5, 0.5);
  assert.equal(world.chunks.size, 2); // far chunk unloaded, two nearest loaded
  assert.equal(world.hasChunk(10, 10), false);
  assert.deepEqual(renderer.disposed, ['10,10']);
  assert.equal(renderer.requests.length, 2);
  assert.ok(world.hasChunk(0, 0));

  for (let i = 0; i < 5; i += 1) streamer.update(1, 0.5, 0.5);
  for (let dz = -1; dz <= 1; dz += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      assert.equal(world.hasChunk(dx, dz), true, `missing ${dx},${dz}`);
    }
  }
  const unique = new Set(renderer.requests);
  assert.equal(unique.size, 9);
});

test('async streamer generates in workers, applies edits and ignores stale results', async () => {
  const world = new World(1, new FlatTerrain());
  world.importEdits({ '0,4,0': ID.bricks });
  const renderer = mockRenderer();
  const resolvers = new Map<string, (data: Uint16Array) => void>();
  const rejecters = new Map<string, (error: Error) => void>();
  const generated: string[] = [];
  const generator = {
    generate(cx: number, cz: number): Promise<Uint16Array> {
      const key = chunkKey(cx, cz);
      generated.push(key);
      return new Promise<Uint16Array>((resolve, reject) => {
        resolvers.set(key, resolve);
        rejecters.set(key, reject);
      });
    },
  };
  const ready: string[] = [];
  const streamer = new ChunkStreamer({
    world,
    renderer,
    radius: 1,
    batchSize: 1,
    interval: 0.25,
    generator,
    onReady: (cx, cz) => ready.push(chunkKey(cx, cz)),
  });

  streamer.update(0.01, 0.5, 0.5);
  assert.deepEqual(generated, ['0,0']);
  assert.equal(streamer.pending.has('0,0'), true);

  resolvers.get('0,0')!(fillChunkData(ID.glass));
  await flush();
  assert.equal(streamer.pending.has('0,0'), false);
  assert.equal(world.hasChunk(0, 0), true);
  // Generated data arrives from the worker, then the saved edit is replayed.
  assert.equal(world.getBlockFast(0, 5, 0), ID.glass);
  assert.equal(world.getBlockFast(0, 4, 0), ID.bricks);
  assert.deepEqual(ready, ['0,0']);
  assert.ok(renderer.requests.includes('0,0'));

  // Next batch picks another chunk; a failure falls back to main-thread terrain.
  streamer.update(1, 0.5, 0.5);
  assert.equal(generated.length, 2);
  const failedKey = generated[1];
  rejecters.get(failedKey)!(new Error('worker down'));
  await flush();
  const [failCx, failCz] = failedKey.split(',').map(Number);
  assert.equal(world.hasChunk(failCx, failCz), true);
  assert.equal(world.getBlockFast(failCx * 16, 4, failCz * 16), ID.grass_block);
  assert.equal(streamer.pending.size, 0);

  // A chunk that resolves after the player walked away is dropped.
  streamer.update(1, 0.5, 0.5);
  const staleKey = generated[generated.length - 1];
  streamer.update(10, 1000.5, 1000.5); // moves centre far away, unloads everything
  const stale = staleKey.split(',').map(Number);
  resolvers.get(staleKey)!(fillChunkData(ID.stone));
  await flush();
  assert.equal(world.hasChunk(stale[0], stale[1]), false);
});

test('loadInitialWorld uses workers for generation and meshing in distance order', async () => {
  const world = new World(5, new FlatTerrain());
  const renderer = mockRenderer();
  const reports: Array<{ text: string; progress: number }> = [];
  const seen = new Set<string>();
  const generator: InitialGenerator = {
    workerCount: 2,
    async generate(_seed, cx, cz) {
      const key = chunkKey(cx, cz);
      seen.add(key);
      return fillChunkData(ID.obsidian);
    },
  };
  await loadInitialWorld({
    world,
    seed: 5,
    centerCx: 0,
    centerCz: 0,
    radius: 1,
    renderer,
    generator,
    report: (text, progress) => reports.push({ text, progress }),
  });
  assert.equal(seen.size, 9);
  assert.equal(world.chunks.size, 9);
  assert.equal(world.getBlockFast(0, 5, 0), ID.obsidian);
  assert.equal(renderer.asyncBuilds.length, 9);
  assert.equal(renderer.asyncBuilds[0], '0,0');
  assert.equal(renderer.syncBuilds.length, 0);
  assert.ok(reports.length >= 2);
  for (let i = 1; i < reports.length; i += 1) {
    assert.ok(reports[i].progress >= reports[i - 1].progress);
  }
});

test('loadInitialWorld falls back to local terrain and yields frames without workers', async () => {
  const world = new World(5, new FlatTerrain());
  const renderer = mockRenderer();
  const reports: string[] = [];
  let frames = 0;
  const failing: InitialGenerator = {
    workerCount: 1,
    async generate(_seed, cx, cz) {
      if (cx === 0 && cz === 0) throw new Error('worker failed');
      return fillChunkData(ID.obsidian);
    },
  };
  await loadInitialWorld({
    world,
    seed: 5,
    centerCx: 0,
    centerCz: 0,
    radius: 1,
    renderer,
    generator: failing,
    report: (text) => reports.push(text),
    nextFrame: async () => { frames += 1; },
  });
  assert.equal(world.chunks.size, 9);
  assert.equal(world.getBlockFast(0, 4, 0), ID.grass_block);
  assert.equal(world.getBlockFast(16, 5, 0), ID.obsidian);
  assert.equal(renderer.asyncBuilds.length, 9);

  const syncWorld = new World(5, new FlatTerrain());
  const syncRenderer = mockRenderer();
  const syncProgress: number[] = [];
  await loadInitialWorld({
    world: syncWorld,
    seed: 5,
    centerCx: 0,
    centerCz: 0,
    radius: 2,
    renderer: syncRenderer,
    generator: null,
    report: (_text, progress) => syncProgress.push(progress),
    nextFrame: async () => { frames += 1; },
  });
  assert.equal(syncWorld.chunks.size, 25);
  assert.equal(syncRenderer.syncBuilds.length, 25);
  assert.equal(syncRenderer.syncBuilds[0], '0,0');
  assert.ok(frames > 0);
  assert.equal(syncProgress[0], 0.82);
  assert.equal(syncProgress[syncProgress.length - 1], 0.99);
  for (let i = 1; i < syncProgress.length; i += 1) {
    assert.ok(syncProgress[i] >= syncProgress[i - 1]);
  }
});
