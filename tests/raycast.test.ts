import test from 'node:test';
import assert from 'node:assert/strict';

import { ID } from '../src/world/blocks.ts';
import { raycast } from '../src/player/raycast.ts';

class MapWorld {
  readonly blocks: Map<string, number>;

  constructor(blocks: Record<string, number> = {}) {
    this.blocks = new Map(Object.entries(blocks));
  }

  getBlockFast(x: number, y: number, z: number): number {
    return this.blocks.get(`${x},${y},${z}`) ?? 0;
  }
}

const vec = (x: number, y: number, z: number): { x: number; y: number; z: number } => ({ x, y, z });

test('ray pointing down hits the block top face', () => {
  const world = new MapWorld({ '0,10,0': ID.stone });
  const hit = raycast(world, vec(0.5, 12.5, 0.5), vec(0, -1, 0), 6);
  assert.ok(hit);
  assert.deepEqual([hit.x, hit.y, hit.z], [0, 10, 0]);
  assert.equal(hit.id, ID.stone);
  assert.deepEqual(hit.normal, [0, 1, 0]);
  assert.ok(Math.abs(hit.distance - 1.5) < 1e-9);
});

test('ray pointing sideways hits the expected face', () => {
  const world = new MapWorld({ '5,10,0': ID.bricks });
  const hit = raycast(world, vec(2.5, 10.5, 0.5), vec(1, 0, 0), 16);
  assert.ok(hit);
  assert.deepEqual([hit.x, hit.y, hit.z], [5, 10, 0]);
  assert.deepEqual(hit.normal, [-1, 0, 0]);
});

test('ray misses when nothing is in the way', () => {
  const world = new MapWorld();
  assert.equal(raycast(world, vec(0.5, 20, 0.5), vec(0, -1, 0), 6), null);
  assert.equal(raycast(world, vec(0.5, 20, 0.5), vec(0, 1, 0), 6), null);
});

test('max distance limits the reach', () => {
  const world = new MapWorld({ '0,0,0': ID.stone });
  assert.equal(raycast(world, vec(0.5, 12.5, 0.5), vec(0, -1, 0), 5), null);
  assert.ok(raycast(world, vec(0.5, 12.5, 0.5), vec(0, -1, 0), 20));
});

test('water is skipped as a non-targetable block', () => {
  const world = new MapWorld({ '0,5,0': ID.water, '0,4,0': ID.sand });
  const hit = raycast(world, vec(0.5, 8.5, 0.5), vec(0, -1, 0), 8);
  assert.ok(hit);
  assert.equal(hit.id, ID.sand);
  assert.deepEqual([hit.x, hit.y, hit.z], [0, 4, 0]);
});

test('starting inside a block returns it immediately', () => {
  const world = new MapWorld({ '3,7,3': ID.oak_planks });
  const hit = raycast(world, vec(3.5, 7.5, 3.5), vec(0, -1, 0), 6);
  assert.ok(hit);
  assert.deepEqual([hit.x, hit.y, hit.z], [3, 7, 3]);
  assert.deepEqual(hit.normal, [0, 0, 0]);
  assert.equal(hit.distance, 0);
});

test('diagonal ray steps through voxels correctly', () => {
  const world = new MapWorld({ '4,4,4': ID.stone });
  const length = Math.hypot(4, 4, 4);
  const dir = vec(4 / length, 4 / length, 4 / length);
  const hit = raycast(world, vec(0.5, 0.5, 0.5), dir, 20);
  assert.ok(hit);
  assert.deepEqual([hit.x, hit.y, hit.z], [4, 4, 4]);
  assert.deepEqual(hit.normal, [-1, 0, 0]);
});
