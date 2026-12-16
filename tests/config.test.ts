import test from 'node:test';
import assert from 'node:assert/strict';

import { BLOCK_BY_ID, ID } from '../src/world/blocks.ts';
import { DEFAULT_HOTBAR, findSpawnArea, fogRange, normalizeHotbar } from '../src/game/config.ts';
import { SEA_LEVEL, Terrain } from '../src/world/terrain.ts';

test('normalizeHotbar fills gaps, replaces unknown ids and clamps selection', () => {
  const saved = [ID.stone, 99999];
  const state = normalizeHotbar(saved, 12);
  assert.equal(state.ids.length, 9);
  assert.equal(state.ids[0], ID.stone);
  assert.equal(state.ids[1], DEFAULT_HOTBAR[1]);
  for (const id of state.ids) assert.ok(BLOCK_BY_ID[id]);
  assert.equal(state.selected, 8);
  assert.deepEqual(saved, [ID.stone, 99999]);

  const defaults = normalizeHotbar(undefined, undefined);
  assert.deepEqual(defaults.ids, DEFAULT_HOTBAR);
  assert.equal(defaults.selected, 0);

  const negative = normalizeHotbar([ID.dirt], -4);
  assert.equal(negative.selected, 0);
  assert.equal(normalizeHotbar([], 4.5).selected, 0);
});

test('findSpawnArea is deterministic and lands above sea level', () => {
  const terrain = new Terrain(1337);
  const first = findSpawnArea(terrain);
  const second = findSpawnArea(terrain);
  assert.deepEqual(first, second);
  const h = terrain.height(first.x, first.z);
  assert.ok(h > SEA_LEVEL + 2);
  const biome = terrain.biomeAt(first.x, first.z, h);
  assert.ok(biome === 'plains' || biome === 'forest');
});

test('fog range always has near before far, including short mobile radii', () => {
  for (const radius of [2, 3, 4, 5, 6, 8]) {
    const { near, far } = fogRange(radius);
    assert.ok(far > 0);
    assert.ok(near > 0);
    assert.ok(near < far, `radius ${radius}: near ${near} must be below far ${far}`);
  }
  const mobile = fogRange(4);
  assert.equal(mobile.far, 58);
  assert.equal(mobile.near, 32);
  const desktop = fogRange(6);
  assert.equal(desktop.far, 90);
  assert.equal(desktop.near, 64);
});
