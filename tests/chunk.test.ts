import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CHUNK_SIZE, WORLD_HEIGHT, Chunk, blockIndex, chunkKey,
} from '../src/world/chunk.ts';

test('blockIndex packs x, z and y without collisions', () => {
  assert.equal(blockIndex(0, 0, 0), 0);
  assert.equal(blockIndex(15, 0, 0), 15);
  assert.equal(blockIndex(0, 0, 1), 16);
  assert.equal(blockIndex(0, 1, 0), 256);
  const seen = new Set();
  for (let y = 0; y < WORLD_HEIGHT; y += 1) {
    for (let z = 0; z < CHUNK_SIZE; z += 1) {
      for (let x = 0; x < CHUNK_SIZE; x += 1) {
        const index = blockIndex(x, y, z);
        assert.ok(index >= 0 && index < CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT);
        assert.ok(!seen.has(index));
        seen.add(index);
      }
    }
  }
  assert.equal(seen.size, CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT);
});

test('chunkKey is stable per chunk coordinate', () => {
  assert.equal(chunkKey(0, 0), '0,0');
  assert.equal(chunkKey(-2, 5), '-2,5');
  assert.equal(chunkKey(3, -1), '3,-1');
});

test('Chunk stores and returns blocks in bounds', () => {
  const chunk = new Chunk(2, -3);
  assert.equal(chunk.get(1, 2, 3), 0);
  assert.equal(chunk.set(1, 2, 3, 17), true);
  assert.equal(chunk.get(1, 2, 3), 17);
  assert.equal(chunk.set(0, 0, 0, 5), true);
  assert.equal(chunk.get(0, 0, 0), 5);
  assert.equal(chunk.get(0, 0, 0), chunk.data[blockIndex(0, 0, 0)]);
});

test('Chunk rejects out-of-bounds access', () => {
  const chunk = new Chunk(0, 0);
  for (const [x, y, z] of [[-1, 0, 0], [16, 0, 0], [0, -1, 0], [0, WORLD_HEIGHT, 0], [0, 0, -1], [0, 0, 16]]) {
    assert.equal(chunk.get(x, y, z), 0);
    assert.equal(chunk.set(x, y, z, 9), false);
  }
  assert.equal(chunk.data.every((value) => value === 0), true);
});

test('Chunk starts empty and ungenerated', () => {
  const chunk = new Chunk(-1, -1);
  assert.equal(chunk.cx, -1);
  assert.equal(chunk.cz, -1);
  assert.equal(chunk.generated, false);
  assert.equal(chunk.data.length, CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT);
});
