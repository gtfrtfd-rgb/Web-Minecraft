import test from 'node:test';
import assert from 'node:assert/strict';

import { ID, isSolid } from '../src/world/blocks.ts';
import { CHUNK_SIZE, Chunk, WORLD_HEIGHT } from '../src/world/chunk.ts';
import { SEA_LEVEL, Terrain } from '../src/world/terrain.ts';
import type { Tree } from '../src/world/terrain.ts';

function generate(seed: number, cx = 0, cz = 0): { terrain: Terrain; chunk: Chunk } {
  const terrain = new Terrain(seed);
  const chunk = new Chunk(cx, cz);
  terrain.generate(chunk);
  return { terrain, chunk };
}

test('terrain generation is deterministic per seed', () => {
  const a = generate(4242, 0, 0).chunk;
  const b = generate(4242, 0, 0).chunk;
  assert.deepEqual(Array.from(a.data), Array.from(b.data));
  assert.equal(a.generated, true);

  const other = generate(4243, 0, 0).chunk;
  assert.notDeepEqual(Array.from(a.data), Array.from(other.data));
});

test('height stays inside world bounds', () => {
  const terrain = new Terrain(777);
  for (let x = -40; x <= 40; x += 7) {
    for (let z = -40; z <= 40; z += 7) {
      const h = terrain.height(x, z);
      assert.ok(h >= 5 && h <= WORLD_HEIGHT - 18, `height ${h} at ${x},${z}`);
      assert.equal(terrain.height(x, z), terrain.height(x, z));
    }
  }
});

test('biomes are one of the known kinds', () => {
  const terrain = new Terrain(31337);
  const known = new Set(['plains', 'forest', 'desert', 'snow', 'mountain']);
  for (let x = -60; x <= 60; x += 11) {
    for (let z = -60; z <= 60; z += 11) {
      const biome = terrain.biomeAt(x, z);
      assert.ok(known.has(biome), `unknown biome ${biome}`);
    }
  }
});

test('generated columns have solid ground and water fill', () => {
  const { terrain, chunk } = generate(9001, 0, 0);
  for (let z = 0; z < CHUNK_SIZE; z += 1) {
    for (let x = 0; x < CHUNK_SIZE; x += 1) {
      const h = terrain.height(x, z);
      assert.equal(chunk.get(x, 0, z), ID.bedrock);
      for (let y = 0; y <= h; y += 1) {
        const id = chunk.get(x, y, z);
        assert.notEqual(id, 0, `air below surface at ${x},${y},${z}`);
        assert.equal(isSolid(id), true, `non-solid below surface at ${x},${y},${z}`);
      }
      assert.notEqual(chunk.get(x, h, z), 0);
      for (let y = h + 1; y <= SEA_LEVEL; y += 1) {
        assert.equal(chunk.get(x, y, z), ID.water, `missing water at ${x},${y},${z}`);
      }
    }
  }
});

test('writeTree places a trunk and leaves', () => {
  const terrain = new Terrain(1);
  const chunk = new Chunk(0, 0);
  const tree = { x: 8, y: 20, z: 8, type: 'oak' as const, trunk: 5, seed: 99 };
  terrain.writeTree(chunk, tree);

  for (let y = 20; y < 25; y += 1) {
    assert.equal(chunk.get(8, y, 8), ID.oak_log);
  }
  let leaves = 0;
  for (let y = 18; y < 28; y += 1) {
    for (let z = 4; z <= 12; z += 1) {
      for (let x = 4; x <= 12; x += 1) {
        const id = chunk.get(x, y, z);
        if (id === ID.oak_leaves) leaves += 1;
        if (id === ID.oak_log) assert.equal(x, 8);
      }
    }
  }
  assert.ok(leaves > 10, `expected leaves, found ${leaves}`);
});

test('spruce tree grows a narrower layered crown', () => {
  const terrain = new Terrain(2);
  const chunk = new Chunk(0, 0);
  terrain.writeTree(chunk, { x: 8, y: 20, z: 8, type: 'spruce', trunk: 7, seed: 5 });
  for (let y = 20; y < 27; y += 1) {
    assert.equal(chunk.get(8, y, 8), ID.spruce_log);
  }
  const topLeaf = chunk.get(8, 27, 8);
  assert.ok(topLeaf === ID.spruce_leaves || topLeaf === ID.spruce_log);
});

test('trees keep spacing and only grow on grass or snow', () => {
  const seed = 555936649;
  const terrain = new Terrain(seed);
  const trees: Tree[] = [];
  for (let cx = -2; cx <= 2; cx += 1) {
    for (let cz = -2; cz <= 2; cz += 1) {
      trees.push(...terrain.treesInChunk(cx, cz));
    }
  }

  assert.ok(trees.length > 20, `expected trees, found ${trees.length}`);
  for (const tree of trees) {
    const surface = terrain.surfaceAt(tree.x, tree.z);
    assert.ok(
      surface === ID.grass_block || surface === ID.snow_block,
      `tree at ${tree.x},${tree.z} stands on ${surface}`,
    );
  }
  for (let i = 0; i < trees.length; i += 1) {
    for (let j = i + 1; j < trees.length; j += 1) {
      const dx = trees[i].x - trees[j].x;
      const dz = trees[i].z - trees[j].z;
      const distance = Math.sqrt(dx * dx + dz * dz);
      assert.ok(distance >= 4, `trees ${distance.toFixed(2)} apart at ${trees[i].x},${trees[i].z}`);
    }
  }
});

test('tree spacing ignores candidates rejected by the surface check', () => {
  class GhostTerrain extends Terrain {
    override rawTreesInChunk(cx: number, cz: number): Tree[] {
      if (cx !== 0 || cz !== 0) return [];
      return [
        { cx: 0, cz: 0, index: 0, x: 5, y: 60, z: 5, type: 'oak', trunk: 4, seed: 1 },
        { cx: 0, cz: 0, index: 1, x: 7, y: 60, z: 5, type: 'oak', trunk: 4, seed: 2 },
      ];
    }

    override surfaceAt(wx: number, wz: number): number {
      return wx === 5 && wz === 5 ? ID.sand : ID.grass_block;
    }
  }
  const terrain = new GhostTerrain(1);
  assert.deepEqual(terrain.siteTreesInChunk(0, 0).map((tree) => tree.x), [7]);
  const kept = terrain.treesInChunk(0, 0);
  assert.equal(kept.length, 1);
  assert.equal(kept[0].x, 7);
});

test('spruce trees only grow in snow biomes', () => {
  let forestTrees = 0;
  let snowTrees = 0;
  let spruces = 0;

  for (const seed of [2, 3, 123456, 555936649]) {
    const terrain = new Terrain(seed);
    for (let cx = -10; cx <= 10; cx += 1) {
      for (let cz = -10; cz <= 10; cz += 1) {
        for (const tree of terrain.rawTreesInChunk(cx, cz)) {
          const biome = terrain.biomeAt(tree.x, tree.z);
          if (biome === 'forest') {
            forestTrees += 1;
            assert.notEqual(tree.type, 'spruce', `spruce in forest at ${tree.x},${tree.z}`);
          }
          if (biome === 'snow') {
            snowTrees += 1;
            assert.equal(tree.type, 'spruce', `non-spruce in snow at ${tree.x},${tree.z}`);
          }
          if (tree.type === 'spruce') {
            spruces += 1;
            assert.equal(biome, 'snow', `spruce outside snow at ${tree.x},${tree.z}`);
          }
        }
      }
    }
  }

  assert.ok(forestTrees > 0, 'sample must contain forest trees');
  assert.ok(snowTrees > 0, 'sample must contain snow trees');
  assert.ok(spruces > 0, 'sample must contain spruce trees');
});

test('beaches are sand and dry land has no stray clay or gravel', () => {
  for (const seed of [1, 555936649]) {
    const terrain = new Terrain(seed);
    let beachColumns = 0;

    for (let cx = -2; cx <= 2; cx += 1) {
      for (let cz = -2; cz <= 2; cz += 1) {
        const chunk = new Chunk(cx, cz);
        terrain.generate(chunk);
        for (let z = 0; z < CHUNK_SIZE; z += 1) {
          for (let x = 0; x < CHUNK_SIZE; x += 1) {
            const wx = cx * CHUNK_SIZE + x;
            const wz = cz * CHUNK_SIZE + z;
            const profile = terrain.columnProfile(wx, wz);
            if (profile.height >= SEA_LEVEL - 2 && profile.height <= SEA_LEVEL + 2) {
              beachColumns += 1;
              assert.equal(profile.surface, ID.sand, `beach column ${wx},${wz} is not sand`);
            }
            const top = chunk.get(x, profile.height, z);
            if (profile.height > SEA_LEVEL) {
              assert.notEqual(top, ID.clay, `clay on dry land at ${wx},${profile.height},${wz}`);
              assert.notEqual(top, ID.gravel, `gravel on dry land at ${wx},${profile.height},${wz}`);
            }
          }
        }
      }
    }

    if (seed === 1) assert.ok(beachColumns > 0, 'sample must contain beach columns');
  }
});

test('desert chunks grow cacti on sand in vertical stacks', () => {
  let desertColumns = 0;
  let cactusBlocks = 0;

  for (const seed of [2, 3, 123456]) {
    for (let cx = -4; cx <= 4; cx += 1) {
      for (let cz = -4; cz <= 4; cz += 1) {
        const { terrain, chunk } = generate(seed, cx, cz);
        for (let z = 0; z < CHUNK_SIZE; z += 1) {
          for (let x = 0; x < CHUNK_SIZE; x += 1) {
            const wx = cx * CHUNK_SIZE + x;
            const wz = cz * CHUNK_SIZE + z;
            if (terrain.biomeAt(wx, wz) === 'desert') desertColumns += 1;
            for (let y = 1; y < WORLD_HEIGHT; y += 1) {
              if (chunk.get(x, y, z) !== ID.cactus) continue;
              cactusBlocks += 1;
              const below = chunk.get(x, y - 1, z);
              assert.ok(
                below === ID.cactus || below === ID.sand,
                `cactus at ${wx},${y},${wz} sits on ${below}`,
              );
              assert.equal(terrain.biomeAt(wx, wz), 'desert');
            }
          }
        }
      }
    }
  }

  assert.ok(desertColumns > 0, 'sample must contain desert columns');
  assert.ok(cactusBlocks > 0, 'desert must grow cacti');
});

test('plant density stays low after the color pass', () => {
  const seed = 9001;
  const flowers = new Set([
    ID.dandelion, ID.poppy, ID.cornflower,
    ID.azure_bluet, ID.oxeye_daisy, ID.allium,
  ]);
  let grassColumns = 0;
  let flowerCount = 0;
  let shortGrass = 0;
  let totalPlants = 0;
  let coarseDirt = 0;

  for (let cx = 0; cx < 5; cx += 1) {
    for (let cz = 0; cz < 5; cz += 1) {
      const { chunk } = generate(seed, cx, cz);
      for (let z = 0; z < CHUNK_SIZE; z += 1) {
        for (let x = 0; x < CHUNK_SIZE; x += 1) {
          let height = WORLD_HEIGHT - 1;
          for (let y = WORLD_HEIGHT - 1; y >= 0; y -= 1) {
            const id = chunk.get(x, y, z);
            if (id !== 0) { height = y; break; }
          }
          for (let y = 0; y <= height; y += 1) {
            const id = chunk.get(x, y, z);
            if (id === ID.coarse_dirt) coarseDirt += 1;
            if (flowers.has(id)) { flowerCount += 1; totalPlants += 1; }
            else if (id === ID.short_grass) { shortGrass += 1; totalPlants += 1; }
            else if (id === ID.fern) { totalPlants += 1; }
          }
          if (chunk.get(x, height, z) === ID.grass_block) grassColumns += 1;
        }
      }
    }
  }

  assert.ok(grassColumns > 0, 'sample must contain grass');
  assert.ok(shortGrass > 0, 'sample must contain short grass');
  assert.ok(totalPlants > 0, 'sample must contain plants');
  assert.equal(coarseDirt, 0, 'terrain must not scatter dirt patches on grass');
  assert.ok(flowerCount / grassColumns < 0.03, `flower ratio too high: ${flowerCount}/${grassColumns}`);
  assert.ok(flowerCount > 0, 'sample must contain some flowers');
  assert.ok(totalPlants / grassColumns < 0.25, `plant ratio too high: ${totalPlants}/${grassColumns}`);
});
