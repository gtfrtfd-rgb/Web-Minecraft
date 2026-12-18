import test from 'node:test';
import assert from 'node:assert/strict';

import { ID } from '../src/world/blocks.ts';
import { CHUNK_SIZE, WORLD_HEIGHT } from '../src/world/chunk.ts';
import {
  CHUNK_VOLUME, PADDED_COLUMN, PADDED_SIZE, PADDED_VOLUME,
  buildChunkGeometry, compileRenderTable, createRenderTable, lightBrightness,
  linearColor, packChunkBlocks, packChunkLight,
} from '../src/render/mesherCore.ts';
import type {
  ChunkGeometryData, ChunkMeshInput, FaceTemplate, Point3, RenderTable,
} from '../src/render/mesherCore.ts';

const WATER_RECT = { u0: 0.25, v0: 0.5, u1: 0.375, v1: 0.625 };

function face(
  corners: number[][], normal: Point3, cull: Point3 | null, tint: number | null = null,
): FaceTemplate {
  return {
    positions: new Float32Array(corners.flat()),
    uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    rect: { u0: 0, v0: 0, u1: 1, v1: 1 },
    normal,
    cull,
    tint,
    ao: true,
    shade: 1,
  };
}

function cubeFaces(): FaceTemplate[] {
  return [
    face([[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], [0, -1, 0], [0, -1, 0]),
    face([[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]], [0, 1, 0], [0, 1, 0]),
    face([[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]], [0, 0, -1], [0, 0, -1]),
    face([[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], [0, 0, 1], [0, 0, 1]),
    face([[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], [-1, 0, 0], [-1, 0, 0]),
    face([[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]], [1, 0, 0], [1, 0, 0]),
  ];
}

function makeTable(extra: Array<[number, FaceTemplate[]]> = []): RenderTable {
  const faces = new Map<number, FaceTemplate[]>([
    [ID.stone, cubeFaces()],
    [ID.dirt, cubeFaces()],
    [ID.glass, cubeFaces()],
    [ID.sand, cubeFaces()],
    [ID.bricks, cubeFaces()],
    ...extra,
  ]);
  return createRenderTable(faces, WATER_RECT);
}

function padSet(blocks: Uint16Array | Uint8Array, x: number, y: number, z: number, id: number): void {
  blocks[y * PADDED_COLUMN + (z + 1) * PADDED_SIZE + (x + 1)] = id;
}

function paddedInput(blocks: Uint16Array): ChunkMeshInput {
  return { blocks, neighborMask: 1 << 4 };
}

function chunkBlock(data: Uint16Array, x: number, y: number, z: number, id: number): void {
  data[(y << 8) | (z << 4) | x] = id;
}

function quadCount(geometry: { indices: Uint32Array } | null): number {
  return geometry ? geometry.indices.length / 6 : 0;
}

test('packChunkBlocks copies loaded borders and tracks neighbor presence', () => {
  const center = new Uint16Array(CHUNK_VOLUME);
  chunkBlock(center, 2, 20, 4, ID.stone);

  const makeNeighbor = (x: number, y: number, z: number, id: number): Uint16Array => {
    const data = new Uint16Array(CHUNK_VOLUME);
    chunkBlock(data, x, y, z, id);
    return data;
  };
  const east = makeNeighbor(0, 10, 3, ID.dirt);
  const west = makeNeighbor(15, 10, 5, ID.stone);
  const north = makeNeighbor(2, 10, 15, ID.glass);
  const south = makeNeighbor(7, 10, 0, ID.sand);
  const northWest = makeNeighbor(15, 10, 15, ID.bricks);
  const southEast = makeNeighbor(0, 10, 0, ID.gravel);
  const wrongSize = new Uint16Array(5);
  const neighbors: Record<string, Uint16Array | null> = {
    '1,0': east,
    '-1,0': west,
    '0,-1': north,
    '0,1': south,
    '-1,-1': northWest,
    '1,1': southEast,
    '1,-1': wrongSize,
  };

  const packed = packChunkBlocks(center, (dx, dz) => neighbors[`${dx},${dz}`] ?? null);
  const at = (x: number, y: number, z: number): number =>
    packed.blocks[y * PADDED_COLUMN + (z + 1) * PADDED_SIZE + (x + 1)];

  assert.equal(packed.blocks.length, PADDED_VOLUME);
  assert.equal(at(2, 20, 4), ID.stone);
  assert.equal(at(CHUNK_SIZE, 10, 3), ID.dirt);
  assert.equal(at(-1, 10, 5), ID.stone);
  assert.equal(at(2, 10, -1), ID.glass);
  assert.equal(at(7, 10, CHUNK_SIZE), ID.sand);
  assert.equal(at(-1, 10, -1), ID.bricks);
  assert.equal(at(CHUNK_SIZE, 10, CHUNK_SIZE), ID.gravel);

  // Neighbors present: NW, N, W, center, E, S, SE. The wrong-sized NE stays missing.
  const expectedMask = (1 << 0) | (1 << 1) | (1 << 3) | (1 << 4)
    | (1 << 5) | (1 << 7) | (1 << 8);
  assert.equal(packed.neighborMask, expectedMask);
  assert.equal(at(CHUNK_SIZE, 10, -1), 0);
  assert.throws(() => packChunkBlocks(new Uint16Array(3), () => null));
});

test('a single cube emits six wound quads with finite vertex data', () => {
  const table = compileRenderTable(makeTable());
  const blocks = new Uint16Array(PADDED_VOLUME);
  padSet(blocks, 5, 10, 5, ID.stone);
  const geometry = buildChunkGeometry(paddedInput(blocks), table);

  assert.equal(geometry.cutout, null);
  assert.equal(geometry.water, null);
  const solid = geometry.solid;
  assert.ok(solid);
  assert.equal(quadCount(solid), 6);
  assert.equal(solid.positions.length, 24 * 3);
  assert.equal(solid.normals.length, 24 * 3);
  assert.equal(solid.uvs.length, 24 * 2);
  assert.equal(solid.colors.length, 24 * 3);
  assert.equal(solid.indices.length, 36);

  for (const index of solid.indices) assert.ok(index < 24);
  for (let i = 0; i < solid.indices.length; i += 3) {
    const i0 = solid.indices[i] * 3;
    const i1 = solid.indices[i + 1] * 3;
    const i2 = solid.indices[i + 2] * 3;
    const ax: number = solid.positions[i1] - solid.positions[i0];
    const ay: number = solid.positions[i1 + 1] - solid.positions[i0 + 1];
    const az: number = solid.positions[i1 + 2] - solid.positions[i0 + 2];
    const bx: number = solid.positions[i2] - solid.positions[i0];
    const by: number = solid.positions[i2 + 1] - solid.positions[i0 + 1];
    const bz: number = solid.positions[i2 + 2] - solid.positions[i0 + 2];
    const cx: number = ay * bz - az * by;
    const cy: number = az * bx - ax * bz;
    const cz: number = ax * by - ay * bx;
    const dot: number = cx * solid.normals[i0] + cy * solid.normals[i0 + 1] + cz * solid.normals[i0 + 2];
    assert.ok(dot > 0, `triangle ${i / 3} faces away from its normal`);
  }

  for (let i = 0; i < solid.positions.length; i += 3) {
    assert.ok(solid.positions[i] >= 5 && solid.positions[i] <= 6);
    assert.ok(solid.positions[i + 1] >= 10 && solid.positions[i + 1] <= 11);
    assert.ok(solid.positions[i + 2] >= 5 && solid.positions[i + 2] <= 6);
  }
  for (let i = 0; i < solid.colors.length; i += 3) {
    assert.ok(solid.colors[i] > 0 && solid.colors[i] <= 1);
    assert.equal(solid.colors[i], solid.colors[i + 1]);
    assert.equal(solid.colors[i], solid.colors[i + 2]);
  }
});

test('hidden faces and repeated glass faces are culled into the right layers', () => {
  const table = compileRenderTable(makeTable());
  const blocks = new Uint16Array(PADDED_VOLUME);
  padSet(blocks, 5, 10, 5, ID.stone);
  padSet(blocks, 6, 10, 5, ID.stone);
  padSet(blocks, 9, 11, 9, ID.glass);
  padSet(blocks, 10, 11, 9, ID.glass);
  const geometry = buildChunkGeometry(paddedInput(blocks), table);

  assert.ok(geometry.solid);
  assert.ok(geometry.cutout);
  // Two cubes share one face (12 - 2 = 10). Greedy meshing then folds each
  // pair of coplanar top and bottom faces into one quad, so 8 remain.
  assert.equal(quadCount(geometry.solid), 8);
  // Glass is not opaque, so all of its faces see full sky and merge into the
  // six faces of the combined 2x1x1 box.
  assert.equal(quadCount(geometry.cutout), 6);
  assert.equal(geometry.water, null);
});

test('water emits a tinted surface with the lowered top and atlas UVs', () => {
  const table = compileRenderTable(makeTable());
  const blocks = new Uint16Array(PADDED_VOLUME);
  padSet(blocks, 3, 4, 3, ID.stone);
  padSet(blocks, 3, 5, 3, ID.water);
  const geometry = buildChunkGeometry(paddedInput(blocks), table);

  assert.ok(geometry.water);
  assert.ok(geometry.solid);
  // Bottom is hidden by stone; top plus four sides remain.
  assert.equal(quadCount(geometry.water), 5);
  let maxY = -Infinity;
  let minY = Infinity;
  for (let i = 0; i < geometry.water.positions.length; i += 3) {
    maxY = Math.max(maxY, geometry.water.positions[i + 1]);
    minY = Math.min(minY, geometry.water.positions[i + 1]);
  }
  assert.ok(Math.abs(maxY - 5.9) < 1e-5);
  assert.ok(Math.abs(minY - 5) < 1e-5);

  const expected = linearColor(0x3f76e4);
  for (let i = 0; i < geometry.water.colors.length; i += 3) {
    const scale: number = geometry.water.colors[i] / expected[0];
    assert.ok(scale > 0 && scale <= 1.0001);
    assert.ok(Math.abs(geometry.water.colors[i + 1] - expected[1] * scale) < 1e-5);
    assert.ok(Math.abs(geometry.water.colors[i + 2] - expected[2] * scale) < 1e-5);
  }
  for (let i = 0; i < geometry.water.uvs.length; i += 2) {
    const u: number = geometry.water.uvs[i];
    const v: number = geometry.water.uvs[i + 1];
    // Water UVs are tile-local (0..1); the shader maps them through waterRect.
    assert.ok(Math.abs(u) < 1e-6 || Math.abs(u - 1) < 1e-6);
    assert.ok(Math.abs(v) < 1e-6 || Math.abs(v - 1) < 1e-6);
  }
});

test('water side faces keep sky light aligned with their vertical corners', () => {
  const table = compileRenderTable(makeTable());
  const blocks = new Uint16Array(PADDED_VOLUME);
  padSet(blocks, 5, 4, 5, ID.stone);
  padSet(blocks, 5, 5, 5, ID.water);
  padSet(blocks, 5, 9, 5, ID.stone); // roof at y=9 shapes the sky gradient
  const geometry = buildChunkGeometry(paddedInput(blocks), table);
  assert.ok(geometry.water);
  const { positions, normals, lights } = geometry.water;
  let sideQuads = 0;
  for (let v = 0; v < positions.length / 3; v += 4) {
    if (Math.abs(normals[v * 3 + 1]) > 0.5) continue;
    sideQuads += 1;
    const top: number[] = [];
    const bottom: number[] = [];
    for (let k = 0; k < 4; k += 1) {
      const y = positions[(v + k) * 3 + 1];
      const sky = lights[(v + k) * 2];
      if (y > 5.45) top.push(sky);
      else bottom.push(sky);
    }
    assert.equal(top.length, 2);
    assert.equal(bottom.length, 2);
    assert.ok(Math.min(...top) > Math.max(...bottom));
  }
  assert.equal(sideQuads, 4);
});

test('render table mirrors block flags, water rect and linear tint colors', () => {
  const table = makeTable();
  assert.equal(table.waterId, ID.water);
  assert.deepEqual(table.waterRect, WATER_RECT);
  assert.equal(table.opaque[ID.stone], 1);
  assert.equal(table.opaque[ID.glass], 0);
  assert.equal(table.cutout[ID.glass], 1);
  assert.equal(table.cullSame[ID.glass], 1);
  assert.ok(table.faces[ID.stone]);

  const water = linearColor(0x3f76e4);
  assert.deepEqual(table.waterColor, water);
  const grass = linearColor(0x91bd59);
  assert.ok(Math.abs(table.colors[ID.grass_block * 3] - grass[0]) < 1e-6);
  assert.ok(Math.abs(table.colors[ID.grass_block * 3 + 1] - grass[1]) < 1e-6);
  assert.ok(Math.abs(table.colors[ID.grass_block * 3 + 2] - grass[2]) < 1e-6);
  assert.deepEqual(linearColor(0xffffff), [1, 1, 1]);
  assert.deepEqual(linearColor(0x000000), [0, 0, 0]);

  const compiled = compileRenderTable(table);
  assert.equal(compiled.faces[ID.stone]?.length, 6);
  assert.equal(compiled.faces[ID.stone]?.[0].flip, false);
  assert.ok(compiled.faces[ID.stone]?.[0].aoOffsets);
  assert.equal(compiled.faces[ID.stone]?.[0].aoOffsets?.length, 36);
});

test('geometry layer builder grows beyond its initial quad capacity', () => {
  const table = compileRenderTable(makeTable());
  const blocks = new Uint16Array(PADDED_VOLUME);
  // 14x14x14 spaced-out cubes would be too many; 6x6x6 with gaps gives each
  // cube all six faces and forces the solid layer to grow past 512 quads.
  const coords: number[] = [];
  for (let y = 1; y < WORLD_HEIGHT - 1; y += 2) {
    for (let z = 0; z < CHUNK_SIZE; z += 2) {
      for (let x = 0; x < CHUNK_SIZE; x += 2) {
        padSet(blocks, x, y, z, ID.stone);
        coords.push(x, y, z);
      }
    }
  }
  const cubes = coords.length / 3;
  assert.ok(cubes * 6 > 512);
  const geometry: ChunkGeometryData = buildChunkGeometry(paddedInput(blocks), table);
  assert.ok(geometry.solid);
  assert.equal(quadCount(geometry.solid), cubes * 6);
  assert.equal(geometry.solid.positions.length, cubes * 6 * 4 * 3);
});

test('greedy meshing merges flat coplanar faces into rectangles', () => {
  const table = compileRenderTable(makeTable());
  const blocks = new Uint16Array(PADDED_VOLUME);
  for (let z = 0; z < 4; z += 1) {
    for (let x = 0; x < 4; x += 1) padSet(blocks, x, 10, z, ID.stone);
  }
  const geometry = buildChunkGeometry(paddedInput(blocks), table);
  const solid = geometry.solid;
  assert.ok(solid);

  // The 16 top and 16 bottom faces each collapse to one rectangle; the 16
  // perimeter side faces keep their per-block vertical sky gradient.
  assert.equal(quadCount(solid), 18);

  let topQuads = 0;
  let bottomQuads = 0;
  for (let v = 0; v < solid.positions.length / 3; v += 4) {
    const ny: number = solid.normals[v * 3 + 1];
    if (ny > 0.99) topQuads += 1;
    else if (ny < -0.99) bottomQuads += 1;
  }
  assert.equal(topQuads, 1);
  assert.equal(bottomQuads, 1);
  assert.equal(solid.rect.length, (solid.positions.length / 3) * 4);
});

test('tint applies only to faces marked with tintindex', () => {
  const grassFaces = cubeFaces();
  grassFaces[1] = face(
    [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]], [0, 1, 0], [0, 1, 0], 0x91bd59,
  );
  const table = compileRenderTable(makeTable([[ID.grass_block, grassFaces]]));
  const blocks = new Uint16Array(PADDED_VOLUME);
  padSet(blocks, 5, 10, 5, ID.grass_block);
  const geometry = buildChunkGeometry(paddedInput(blocks), table);
  // grass_block is a cutout block, so its faces land in the cutout layer.
  const layer = geometry.cutout;
  assert.ok(layer);

  let sawTintedTop = false;
  let sawPlainSide = false;
  for (let v = 0; v < layer.positions.length / 3; v += 4) {
    const ny: number = layer.normals[v * 3 + 1];
    const r: number = layer.colors[v * 3];
    const g: number = layer.colors[v * 3 + 1];
    const b: number = layer.colors[v * 3 + 2];
    if (ny > 0.99) {
      // Grass top is tinted green, so green outshines red.
      assert.ok(g > r);
      sawTintedTop = true;
    } else if (Math.abs(ny) < 0.5) {
      // Dirt sides and bottom stay neutral: no green cast on untinted faces.
      assert.ok(Math.abs(r - g) < 1e-9);
      assert.ok(Math.abs(g - b) < 1e-9);
      sawPlainSide = true;
    }
  }
  assert.ok(sawTintedTop);
  assert.ok(sawPlainSide);
});

test('packChunkLight copies the center and loaded neighbor borders', () => {
  const center = new Uint8Array(CHUNK_VOLUME);
  center[(5 << 8) | (4 << 4) | 3] = 14;
  const makeNeighbor = (x: number, y: number, z: number, level: number): Uint8Array => {
    const data = new Uint8Array(CHUNK_VOLUME);
    data[(y << 8) | (z << 4) | x] = level;
    return data;
  };
  const east = makeNeighbor(0, 10, 3, 13);
  const west = makeNeighbor(15, 7, 2, 12);
  const north = makeNeighbor(4, 6, 15, 11);
  const south = makeNeighbor(9, 8, 0, 10);
  const neighbors: Record<string, Uint8Array | null> = {
    '1,0': east, '-1,0': west, '0,-1': north, '0,1': south, '1,1': new Uint8Array(4),
  };
  const packed = packChunkLight(center, (dx, dz) => neighbors[`${dx},${dz}`] ?? null);
  const at = (x: number, y: number, z: number): number =>
    packed[y * PADDED_COLUMN + (z + 1) * PADDED_SIZE + (x + 1)];

  assert.equal(packed.length, PADDED_VOLUME);
  assert.equal(at(3, 5, 4), 14);
  assert.equal(at(16, 10, 3), 13);
  assert.equal(at(-1, 7, 2), 12);
  assert.equal(at(4, 6, -1), 11);
  assert.equal(at(9, 8, 16), 10);
  assert.equal(at(16, 0, 16), 0);
  assert.throws(() => packChunkLight(new Uint8Array(3), () => null));
});

test('vertex block light is smooth and kept separate from sky light and tint', () => {
  const table = compileRenderTable(makeTable());
  const blocks = new Uint16Array(PADDED_VOLUME);
  padSet(blocks, 5, 10, 5, ID.stone);
  padSet(blocks, 6, 10, 5, ID.stone);
  padSet(blocks, 9, 10, 5, ID.stone);
  const light = new Uint8Array(PADDED_VOLUME);
  for (let z = 0; z < CHUNK_SIZE; z += 1) {
    for (let x = 0; x < CHUNK_SIZE; x += 1) {
      padSet(light, x, 11, z, Math.max(1, 14 - Math.abs(x - 5) - Math.abs(z - 5)));
    }
  }
  const geometry = buildChunkGeometry({ blocks, neighborMask: 1 << 4, light }, table);
  const solid = geometry.solid;
  assert.ok(solid);
  assert.equal(solid.lights.length, (solid.positions.length / 3) * 2);
  assert.equal(lightBrightness(0), 0);
  assert.ok(lightBrightness(14) > lightBrightness(10));
  assert.ok(lightBrightness(14) < 1);

  let maxNear = 0;
  let maxFar = 0;
  for (let v = 0; v < solid.positions.length / 3; v += 1) {
    const ny: number = solid.normals[v * 3 + 1];
    const sky: number = solid.lights[v * 2];
    const block: number = solid.lights[v * 2 + 1];
    assert.ok(sky > 0 && sky <= 1.06);
    assert.ok(block >= 0 && block <= 1);
    // Stone has no tint, so vertex color stays neutral.
    assert.deepEqual(
      [solid.colors[v * 3], solid.colors[v * 3 + 1], solid.colors[v * 3 + 2]],
      [1, 1, 1],
    );
    if (ny < -0.99) assert.equal(block, 0);
    if (ny > 0.99) {
      const x = solid.positions[v * 3];
      if (x >= 5 && x <= 7) maxNear = Math.max(maxNear, block);
      if (x >= 9 && x <= 10) maxFar = Math.max(maxFar, block);
    }
  }
  assert.ok(maxNear > 0.7, `expected bright light near the torch, got ${maxNear}`);
  assert.ok(maxFar > 0.3 && maxFar < maxNear, `far block should be dimmer: ${maxFar}`);
});

test('without a light volume the mesher emits zero block light', () => {
  const table = compileRenderTable(makeTable());
  const blocks = new Uint16Array(PADDED_VOLUME);
  padSet(blocks, 5, 10, 5, ID.stone);
  const geometry = buildChunkGeometry(paddedInput(blocks), table);
  assert.ok(geometry.solid);
  for (let i = 1; i < geometry.solid.lights.length; i += 2) {
    assert.equal(geometry.solid.lights[i], 0);
  }
  assert.throws(() => buildChunkGeometry(
    { ...paddedInput(blocks), light: new Uint8Array(5) }, table,
  ));
});
