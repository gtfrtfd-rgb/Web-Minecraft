import test from 'node:test';
import assert from 'node:assert/strict';

import { AIR, BLOCK_COUNT, ID } from '../src/world/blocks.ts';
import { CHUNK_SIZE, Chunk, WORLD_HEIGHT } from '../src/world/chunk.ts';
import { World } from '../src/world/world.ts';
import type { BlockEdits } from '../src/world/world.ts';

const GROUND = 4;

class FlatTerrain {
  readonly seed: number;

  constructor(seed = 1) {
    this.seed = seed;
  }

  generate(chunk: Chunk): void {
    for (let z = 0; z < CHUNK_SIZE; z += 1) {
      for (let x = 0; x < CHUNK_SIZE; x += 1) {
        chunk.set(x, 0, z, ID.bedrock);
        for (let y = 1; y < GROUND; y += 1) chunk.set(x, y, z, ID.dirt);
        chunk.set(x, GROUND, z, ID.grass_block);
      }
    }
    chunk.generated = true;
  }
}

const makeWorld = (seed = 1, edits: BlockEdits = {}): World =>
  new World(seed, new FlatTerrain(seed), edits);

test('lazy chunks load only on demand', () => {
  const world = makeWorld();
  assert.equal(world.hasChunk(0, 0), false);
  assert.equal(world.getBlock(0, GROUND, 0), AIR);
  assert.equal(world.getBlockFast(0, GROUND, 0), AIR);
  assert.equal(world.ensureChunk(0, 0).generated, true);
  assert.equal(world.hasChunk(0, 0), true);
  assert.equal(world.getBlock(0, GROUND, 0), ID.grass_block);
  assert.equal(world.getBlock(0, GROUND + 1, 0), AIR);
  assert.equal(world.getBlock(0, -1, 0), AIR);
  assert.equal(world.getBlock(0, WORLD_HEIGHT, 0), AIR);
});

test('ensureChunk returns the cached chunk', () => {
  const world = makeWorld();
  const chunk = world.ensureChunk(0, 0);
  assert.equal(world.ensureChunk(0, 0), chunk);
  assert.equal(world.getChunk(0, 0), chunk);
  assert.equal(world.getChunk(3, 3), null);
});

test('setBlock writes loaded chunks and rejects invalid targets', () => {
  const world = makeWorld();
  assert.equal(world.setBlock(0, GROUND, 0, ID.stone), false);
  world.ensureChunk(0, 0);
  assert.equal(world.setBlock(0, GROUND, 0, ID.stone), true);
  assert.equal(world.getBlock(0, GROUND, 0), ID.stone);
  assert.equal(world.setBlock(0, 0, 0, ID.stone), false);
  assert.equal(world.setBlock(0, WORLD_HEIGHT, 0, ID.stone), false);
  assert.equal(world.setBlock(100, GROUND, 100, ID.stone), false);
});

test('edits survive unload and chunk regeneration', () => {
  const world = makeWorld();
  world.ensureChunk(0, 0);
  world.setBlock(3, GROUND, 4, ID.glass);
  world.setBlock(3, GROUND + 1, 4, ID.torch);
  world.unloadChunk(0, 0);
  assert.equal(world.getBlock(3, GROUND, 4), AIR);
  assert.equal(world.getBlock(3, GROUND + 1, 4), AIR);
  world.ensureChunk(0, 0);
  assert.equal(world.getBlock(3, GROUND, 4), ID.glass);
  assert.equal(world.getBlock(3, GROUND + 1, 4), ID.torch);
});

test('exported edits round-trip, including removals and negative coordinates', () => {
  const world = makeWorld();
  world.ensureChunk(0, 0);
  world.ensureChunk(-1, -1);
  world.ensureChunk(-2, -2);
  world.setBlock(1, GROUND, 1, ID.bricks);
  world.setBlock(1, GROUND, 1, AIR);
  world.setBlock(-1, GROUND, -2, ID.glass);
  world.setBlock(-17, GROUND, -17, ID.stone);

  const edits = world.exportEdits();
  assert.equal(edits['1,4,1'], AIR);
  assert.equal(edits['-1,4,-2'], ID.glass);
  assert.equal(edits['-17,4,-17'], ID.stone);

  const restored = makeWorld(1, edits);
  restored.ensureChunk(0, 0);
  restored.ensureChunk(-1, -1);
  restored.ensureChunk(-2, -2);
  assert.equal(restored.getBlock(1, GROUND, 1), AIR);
  assert.equal(restored.getBlock(-1, GROUND, -2), ID.glass);
  assert.equal(restored.getBlock(-17, GROUND, -17), ID.stone);
  assert.equal(restored.getBlock(0, GROUND, 0), ID.grass_block);
});

test('importEdits drops malformed keys and out-of-range ids', () => {
  const edits = {
    '0,4,0': ID.bricks,
    '2,4,3': ID.glass,
    '1.5,4,1': ID.glass,
    '2,4': ID.glass,
    '3,,4': ID.glass,
    '4,abc,4': ID.glass,
    '5,128,5': ID.glass,
    '6,-1,6': ID.glass,
    '7,4,7': BLOCK_COUNT + 1,
    '8,4,8': -1,
    '9,4,9': 1.5,
    '10,4,10': '3',
  } as unknown as BlockEdits;
  const world = makeWorld(1, edits);
  world.ensureChunk(0, 0);
  assert.equal(world.getBlock(0, 4, 0), ID.bricks);
  assert.equal(world.getBlock(2, 4, 3), ID.glass);
  for (const [x, z] of [[1, 1], [3, 4], [4, 4], [7, 7], [8, 8], [9, 9], [10, 10]]) {
    assert.equal(world.getBlock(x, 4, z), ID.grass_block, `bad edit leaked into ${x},4,${z}`);
  }
  assert.equal(world.getBlock(5, 128, 5), AIR);
  assert.equal(world.getBlock(6, -1, 6), AIR);
  assert.deepEqual(world.exportEdits(), { '0,4,0': ID.bricks, '2,4,3': ID.glass });
});

test('highestOpaqueY reports the surface of loaded chunks', () => {
  const world = makeWorld();
  assert.equal(world.highestOpaqueY(0, 0), WORLD_HEIGHT);
  world.ensureChunk(0, 0);
  assert.equal(world.highestOpaqueY(0, 0), GROUND + 1);
  world.setBlock(0, GROUND + 2, 0, ID.stone);
  assert.equal(world.highestOpaqueY(0, 0), GROUND + 3);
});

test('findSpawn picks flat grass with headroom', () => {
  const world = makeWorld();
  world.ensureChunk(0, 0);
  const spawn = world.findSpawn(0, 0);
  assert.deepEqual(spawn, { x: 0.5, y: GROUND + 1, z: 0.5 });
});

test('findSpawn skips columns blocked by a canopy and falls back when empty', () => {
  class CanopyTerrain extends FlatTerrain {
    override generate(chunk: Chunk): void {
      super.generate(chunk);
      chunk.set(0, GROUND + 2, 0, ID.oak_leaves);
    }
  }
  const world = new World(1, new CanopyTerrain(1));
  world.ensureChunk(0, 0);
  const spawn = world.findSpawn(0, 0);
  assert.equal(spawn.y, GROUND + 1);
  assert.notDeepEqual([spawn.x, spawn.z], [0.5, 0.5]);

  const empty = makeWorld();
  assert.deepEqual(empty.findSpawn(), { x: 8.5, y: 80, z: 8.5 });
});

test('insertGeneratedChunk stores worker data and replays edits', () => {
  const world = makeWorld(1, { '0,4,0': ID.bricks, '-1,4,-1': ID.glass });
  const data = new Uint16Array(CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT);
  data[(2 << 8) | (3 << 4) | 4] = ID.stone;
  const chunk = world.insertGeneratedChunk(0, 0, data);
  assert.equal(chunk.generated, true);
  assert.equal(world.getBlock(4, 2, 3), ID.stone);
  assert.equal(world.getBlock(0, 4, 0), ID.bricks);
  // Insertion is a no-op for a chunk that already exists.
  const duplicate = new Uint16Array(data.length).fill(ID.dirt);
  assert.equal(world.insertGeneratedChunk(0, 0, duplicate), chunk);
  assert.equal(world.getBlock(4, 2, 3), ID.stone);
  assert.throws(() => world.insertGeneratedChunk(1, 0, new Uint16Array(5)));

  const negative = new Uint16Array(data.length);
  negative[(2 << 8) | ((15) << 4) | 15] = ID.gold_ore;
  world.insertGeneratedChunk(-1, -1, negative);
  assert.equal(world.getBlock(-1, 2, -1), ID.gold_ore);
  assert.equal(world.getBlock(-1, 4, -1), ID.glass);
});

test('block lookup keeps negative coordinates inside their chunk', () => {
  const world = makeWorld();
  world.ensureChunk(-1, -2);
  assert.equal(world.setBlock(-1, GROUND, -17, ID.bricks), true);
  assert.equal(world.getBlockFast(-1, GROUND, -17), ID.bricks);
  assert.equal(world.getBlock(-1, GROUND, -17), ID.bricks);
  assert.equal(world.getBlock(-2, GROUND, -17), ID.grass_block);
  assert.equal(world.getBlock(-16, GROUND, -17), ID.grass_block);
  assert.equal(world.highestOpaqueY(-1, -17), GROUND + 1);
});
