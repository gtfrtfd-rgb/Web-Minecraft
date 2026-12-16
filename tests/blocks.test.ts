import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AIR, BLOCK_BY_ID, BLOCK_COUNT, BLOCKS, BY_NAME, ID,
  collisionBox, isAir, isLiquid, isOpaque, isSolid,
} from '../src/world/blocks.ts';

test('block ids are unique and start at one', () => {
  const ids = new Set();
  for (const block of BLOCKS) {
    assert.ok(block.id >= 1);
    assert.ok(!ids.has(block.id), `duplicate id ${block.id}`);
    ids.add(block.id);
    assert.equal(BLOCK_BY_ID[block.id], block);
  }
  assert.equal(AIR, 0);
  assert.equal(BLOCK_BY_ID[AIR], null);
  assert.equal(BLOCK_COUNT, BLOCKS.length);
});

test('block names are unique and BY_NAME maps to the same objects', () => {
  const names = new Set();
  for (const block of BLOCKS) {
    assert.ok(!names.has(block.name), `duplicate name ${block.name}`);
    names.add(block.name);
    assert.equal(BY_NAME.get(block.name), block);
    assert.equal(ID[block.name], block.id);
  }
  assert.equal(Object.keys(ID).length, BLOCKS.length);
  assert.ok(Object.isFrozen(ID));
});

test('visual flags match the block definitions', () => {
  const grass = BY_NAME.get('grass_block')!;
  assert.equal(grass.tint, 0x91bd59);
  assert.equal(grass.opaque, true);
  assert.equal(grass.cutout, true);

  const glass = BY_NAME.get('glass')!;
  assert.equal(glass.opaque, false);
  assert.equal(glass.cullSame, true);

  const leaves = BY_NAME.get('oak_leaves')!;
  assert.equal(leaves.opaque, false);
  assert.equal(leaves.cutout, true);

  const torch = BY_NAME.get('torch')!;
  assert.equal(torch.solid, false);
  assert.equal(torch.cutout, true);
  assert.equal(torch.emission, 14);
  assert.equal(BY_NAME.get('glowstone')!.emission, 15);
  assert.equal(BY_NAME.get('stone')!.emission, 0);

  const water = BY_NAME.get('water')!;
  assert.equal(water.liquid, true);
  assert.equal(water.solid, false);
  assert.equal(water.targetable, false);
  assert.equal(water.replaceable, true);

  const bedrock = BY_NAME.get('bedrock')!;
  assert.equal(bedrock.unbreakable, true);
});

test('fast flag lookups agree with block data', () => {
  assert.equal(isAir(AIR), true);
  assert.equal(isAir(ID.stone), false);
  assert.equal(isOpaque(ID.stone), true);
  assert.equal(isOpaque(ID.glass), false);
  assert.equal(isSolid(ID.stone), true);
  assert.equal(isSolid(ID.torch), false);
  assert.equal(isLiquid(ID.water), true);
  assert.equal(isLiquid(ID.stone), false);
});

test('wooden slab collision box is half height, other solids stay full cubes', () => {
  const slab = collisionBox(ID.oak_slab);
  assert.ok(slab);
  assert.equal(slab.minY, 0);
  assert.equal(slab.maxY, 0.5);
  assert.equal(slab.maxX, 1);
  assert.equal(slab.maxZ, 1);

  const stone = collisionBox(ID.stone);
  assert.ok(stone);
  assert.equal(stone.minY, 0);
  assert.equal(stone.maxY, 1);

  assert.equal(collisionBox(ID.torch), null);
  assert.equal(collisionBox(AIR), null);
});
