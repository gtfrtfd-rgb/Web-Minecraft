import test from 'node:test';
import assert from 'node:assert/strict';

import { AIR, ID } from '../src/world/blocks.ts';
import { CHUNK_SIZE, Chunk } from '../src/world/chunk.ts';
import { World } from '../src/world/world.ts';
import type { TerrainLike } from '../src/world/world.ts';
import { BlockInteractions } from '../src/game/interactions.ts';
import type { InteractionHud, InteractionPlayer } from '../src/game/interactions.ts';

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

function setup(options: { selected?: number; placeId?: number; blocked?: boolean } = {}) {
  const world = new World(1, new FlatTerrain());
  world.ensureChunk(0, 0);
  const edits: Array<[number, number, number]> = [];
  let saves = 0;
  let canAct = true;
  let blocked = options.blocked ?? false;
  const slots = new Map<number, number>();
  const player: InteractionPlayer = {
    position: { x: 0.5, y: 5, z: 0.5 },
    yaw: 0,
    pitch: -Math.PI / 2,
    intersectsBlock: () => blocked,
  };
  const hud: InteractionHud = {
    selected: options.selected ?? 0,
    currentBlock: () => ('placeId' in options ? options.placeId as number : ID.stone),
    setSlotBlock(index, id) {
      slots.set(index, id);
    },
  };
  const interactions = new BlockInteractions({
    world,
    player,
    hud,
    canAct: () => canAct,
    onEdit: (x, y, z) => edits.push([x, y, z]),
    onSave: () => { saves += 1; },
  });
  return {
    world, interactions, player, edits, slots,
    saves: () => saves,
    setAct: (value: boolean) => { canAct = value; },
    setBlocked: (value: boolean) => { blocked = value; },
  };
}

test('looking straight down targets the block under the player', () => {
  const { interactions } = setup();
  const hit = interactions.target();
  assert.ok(hit);
  assert.equal(hit.x, 0);
  assert.equal(hit.y, 4);
  assert.equal(hit.z, 0);
  assert.equal(hit.id, ID.grass_block);
  assert.deepEqual(hit.normal, [0, 1, 0]);
});

test('breakBlock removes a breakable block once and reports the edit', () => {
  const ctx = setup();
  assert.equal(ctx.interactions.breakBlock(), true);
  assert.equal(ctx.world.getBlockFast(0, 4, 0), AIR);
  assert.deepEqual(ctx.edits, [[0, 4, 0]]);
  assert.equal(ctx.saves(), 1);

  ctx.setAct(false);
  assert.equal(ctx.interactions.breakBlock(), false);
  assert.equal(ctx.saves(), 1);
});

test('breakBlock rejects the unbreakable bottom layer', () => {
  const { interactions, world, edits } = setup();
  // Remove the grass and dirt columns? Instead aim at bedrock by digging down.
  world.setBlock(0, 4, 0, AIR);
  world.setBlock(0, 3, 0, AIR);
  world.setBlock(0, 2, 0, AIR);
  world.setBlock(0, 1, 0, AIR);
  interactions.player.position.y = 1;
  assert.equal(interactions.breakBlock(), false);
  assert.equal(world.getBlockFast(0, 0, 0), ID.bedrock);
  assert.equal(edits.length, 0);
});

test('placeBlock writes onto the hit face and respects restrictions', () => {
  const ctx = setup({ placeId: ID.stone });
  assert.equal(ctx.interactions.placeBlock(), true);
  assert.equal(ctx.world.getBlockFast(0, 5, 0), ID.stone);
  assert.deepEqual(ctx.edits, [[0, 5, 0]]);
  assert.equal(ctx.saves(), 1);

  // The stone is now the target; placing again stacks on top of it.
  assert.equal(ctx.interactions.placeBlock(), true);
  assert.equal(ctx.world.getBlockFast(0, 6, 0), ID.stone);

  ctx.setBlocked(true);
  assert.equal(ctx.interactions.placeBlock(), false);
  ctx.setBlocked(false);
  ctx.setAct(false);
  assert.equal(ctx.interactions.placeBlock(), false);
});

test('torches require a solid block underneath and empty selections place nothing', () => {
  const torch = setup({ placeId: ID.torch });
  assert.equal(torch.interactions.placeBlock(), true);
  assert.equal(torch.world.getBlockFast(0, 5, 0), ID.torch);
  // The torch is the new target; stacking a torch on a torch fails.
  assert.equal(torch.interactions.placeBlock(), false);
  assert.equal(torch.world.getBlockFast(0, 6, 0), AIR);

  const empty = setup({ placeId: AIR });
  assert.equal(empty.interactions.placeBlock(), false);
  assert.equal(empty.saves(), 0);
});

test('pickBlock copies the targeted id into the selected slot', () => {
  const ctx = setup({ selected: 3 });
  assert.equal(ctx.interactions.pickBlock(), true);
  assert.equal(ctx.slots.get(3), ID.grass_block);
  assert.equal(ctx.saves(), 1);
  ctx.setAct(false);
  assert.equal(ctx.interactions.pickBlock(), false);
});
