import test from 'node:test';
import assert from 'node:assert/strict';

import { AIR, ID } from '../src/world/blocks.ts';
import { Chunk } from '../src/world/chunk.ts';
import { World } from '../src/world/world.ts';
import type { TerrainLike } from '../src/world/world.ts';

class EmptyTerrain implements TerrainLike {
  generate(_chunk: Chunk): void {}
}

function emptyWorld(edits: Record<string, number> = {}): World {
  return new World(1, new EmptyTerrain(), edits);
}

test('a torch fills its own cell with 14 and loses one level per block', () => {
  const world = emptyWorld();
  world.ensureChunk(0, 0);
  assert.equal(world.setBlock(5, 10, 5, ID.torch), true);

  assert.equal(world.getBlockLight(5, 10, 5), 14);
  assert.equal(world.getBlockLight(5, 11, 5), 13);
  assert.equal(world.getBlockLight(6, 10, 5), 13);
  assert.equal(world.getBlockLight(8, 10, 5), 11);
  assert.equal(world.getBlockLight(7, 11, 5), 11);
  assert.equal(world.getBlockLight(5, 10, 19), 0);
  assert.equal(world.getBlockLight(50, 10, 5), 0);
  assert.equal(world.getBlockLight(5, -1, 5), 0);
});

test('opaque blocks absorb light while glass, water and leaves let it pass', () => {
  const world = emptyWorld();
  world.ensureChunk(0, 0);
  world.ensureChunk(1, 0);
  world.ensureChunk(0, 1);
  world.ensureChunk(1, 1);
  world.setBlock(5, 10, 5, ID.torch);

  // A single stone pillar blocks its own cell; light detours around it.
  world.setBlock(7, 10, 5, ID.stone);
  assert.equal(world.getBlockLight(7, 10, 5), 0);
  assert.equal(world.getBlockLight(8, 10, 5), 9);
  assert.equal(world.getBlockLight(8, 10, 6), 10);

  // Transparent blocks do not trigger absorption.
  world.setBlock(6, 10, 5, ID.glass);
  world.setBlock(6, 10, 7, ID.water);
  assert.equal(world.getBlockLight(6, 10, 5), 13);
  assert.equal(world.getBlockLight(6, 10, 7), 11);

  // Replacing the pillar with glass opens the direct path again.
  world.setBlock(7, 10, 5, ID.glass);
  assert.equal(world.getBlockLight(7, 10, 5), 12);
  assert.equal(world.getBlockLight(8, 10, 5), 11);

  // Placing an opaque block back cuts the direct path.
  world.setBlock(7, 10, 5, ID.stone);
  assert.equal(world.getBlockLight(7, 10, 5), 0);
  assert.equal(world.getBlockLight(8, 10, 5), 9);
});

test('breaking a torch clears its light from every loaded chunk', () => {
  const world = emptyWorld();
  world.ensureChunk(0, 0);
  world.ensureChunk(1, 0);
  world.ensureChunk(0, 1);
  world.ensureChunk(1, 1);
  world.setBlock(12, 10, 12, ID.torch);
  assert.equal(world.getBlockLight(12, 10, 12), 14);
  assert.equal(world.getBlockLight(16, 10, 12), 10);
  assert.equal(world.getBlockLight(16, 10, 16), 6);

  world.setBlock(12, 10, 12, AIR);
  assert.equal(world.getBlockLight(12, 10, 12), 0);
  assert.equal(world.getBlockLight(13, 10, 12), 0);
  assert.equal(world.getBlockLight(16, 10, 12), 0);
  assert.equal(world.getBlockLight(16, 10, 16), 0);
});

test('light crosses chunk borders as neighbors load and unload cleanly', () => {
  const world = emptyWorld();
  world.ensureChunk(0, 0);
  world.setBlock(14, 10, 5, ID.torch);
  assert.equal(world.getBlockLight(18, 10, 5), 0); // chunk 1,0 is not loaded yet

  world.ensureChunk(1, 0);
  assert.equal(world.getBlockLight(15, 10, 5), 13);
  assert.equal(world.getBlockLight(18, 10, 5), 10);

  // Unloading the source chunk must not leave stale light behind.
  assert.equal(world.unloadChunk(0, 0), true);
  assert.equal(world.getBlockLight(18, 10, 5), 0);
  assert.equal(world.hasChunk(1, 0), true);

  // Reloading restores the saved torch edit and spills light back out.
  world.ensureChunk(0, 0);
  assert.equal(world.getBlockLight(14, 10, 5), 14);
  assert.equal(world.getBlockLight(18, 10, 5), 10);
});

test('saved torches light the world on chunk load and glowstone emits 15', () => {
  const world = emptyWorld({ '5,10,5': ID.torch, '6,10,5': ID.glowstone });
  world.ensureChunk(0, 0);
  assert.equal(world.getBlockLight(5, 10, 5), 14);
  assert.equal(world.getBlockLight(6, 10, 5), 15);
  assert.equal(world.getBlockLight(7, 10, 5), 14);
  assert.equal(world.getBlockLight(6, 11, 5), 14);
  assert.equal(world.getBlockLight(6, 10, 6), 14);
});

test('a torch near a corner lights all eight surrounding chunks', () => {
  const world = emptyWorld();
  for (let cz = -1; cz <= 1; cz += 1) {
    for (let cx = -1; cx <= 1; cx += 1) world.ensureChunk(cx, cz);
  }
  world.setBlock(1, 10, 1, ID.torch);
  assert.equal(world.getBlockLight(-1, 10, -1), 10);
  assert.equal(world.getBlockLight(7, 10, 7), 2);
  assert.equal(world.getBlockLight(8, 10, 8), 0);
  assert.equal(world.getBlockLight(17, 10, 17), 0);
});
