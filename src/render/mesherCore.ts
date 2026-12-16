// Pure chunk geometry builder shared by the main thread and workers.
// It reads a padded 18x18x128 volume and never touches World or three.js.

import { BLOCKS, ID } from '../world/blocks.ts';
import { CHUNK_SIZE, WORLD_HEIGHT } from '../world/chunk.ts';

export type Point3 = [number, number, number];

export interface AtlasRectLike {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export interface FaceTemplate {
  positions: Float32Array;
  // Normalised UVs inside the block's atlas tile (0..1), not atlas pixels.
  uvs: Float32Array;
  rect: AtlasRectLike;
  normal: Point3;
  cull: Point3 | null;
  tint: number | null;
  ao: boolean;
  shade: number;
}

export interface CompiledFace extends FaceTemplate {
  flip: boolean;
  aoOffsets: Int8Array | null;
  // Per-face tint. Faces without tintindex stay white even on tinted blocks
  // such as grass, where the dirt sides must not turn green.
  color: Point3;
}

export interface RenderTable {
  faces: Array<FaceTemplate[] | null>;
  opaque: Uint8Array;
  cutout: Uint8Array;
  cullSame: Uint8Array;
  colors: Float32Array;
  waterColor: Point3;
  waterRect: AtlasRectLike;
  waterId: number;
}

export interface CompiledRenderTable {
  faces: Array<CompiledFace[] | null>;
  opaque: Uint8Array;
  cutout: Uint8Array;
  cullSame: Uint8Array;
  colors: Float32Array;
  waterColor: Point3;
  waterRect: AtlasRectLike;
  waterId: number;
}

export interface ChunkMeshInput {
  blocks: Uint16Array;
  neighborMask: number;
  // Padded block light levels (0..15); omitted means an unlit chunk.
  light?: Uint8Array;
}

export interface GeometryData {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  // Per-vertex atlas rect: u0, v0, u1, v1. Greedy quads repeat this tile.
  rect: Float32Array;
  colors: Float32Array;
  // Per-vertex light: x = sky * shade * AO, y = block * shade * AO.
  lights: Float32Array;
  indices: Uint32Array;
}

export interface ChunkGeometryData {
  solid: GeometryData | null;
  cutout: GeometryData | null;
  water: GeometryData | null;
}

export const PADDED_SIZE = CHUNK_SIZE + 2;
export const PADDED_COLUMN = PADDED_SIZE * PADDED_SIZE;
export const PADDED_VOLUME = PADDED_COLUMN * WORLD_HEIGHT;
export const CHUNK_VOLUME = CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT;
const WATER_TINT = 0x3f76e4;
const AO_LEVELS = [1, 0.8, 0.62, 0.45];
const ORDER_NORMAL = [0, 1, 2, 3];
const ORDER_FLIP = [0, 3, 2, 1];

// Block light 0..15 -> warm contribution 0..1 with a soft falloff so a torch
// lights the blocks right next to it strongly and fades gently to its edge.
export function lightBrightness(level: number): number {
  if (level <= 0) return 0;
  const t = Math.min(1, level / 15);
  return Math.pow(t, 1.4);
}

function linearChannel(channel: number): number {
  return channel < 0.04045
    ? channel * 0.0773993808
    : Math.pow(channel * 0.9478672986 + 0.0521327014, 2.4);
}

// three.js converts hex colors from sRGB to linear working space; mirror it
// here so vertex colors match the renderer without importing three.
export function linearColor(hex: number): Point3 {
  return [
    linearChannel(((hex >> 16) & 255) / 255),
    linearChannel(((hex >> 8) & 255) / 255),
    linearChannel((hex & 255) / 255),
  ];
}

function quadFlip(
  p0x: number, p0y: number, p0z: number,
  p1x: number, p1y: number, p1z: number,
  p2x: number, p2y: number, p2z: number,
  nx: number, ny: number, nz: number,
): boolean {
  const e1x = p1x - p0x;
  const e1y = p1y - p0y;
  const e1z = p1z - p0z;
  const e2x = p2x - p0x;
  const e2y = p2y - p0y;
  const e2z = p2z - p0z;
  const cx = e1y * e2z - e1z * e2y;
  const cy = e1z * e2x - e1x * e2z;
  const cz = e1x * e2y - e1y * e2x;
  return cx * nx + cy * ny + cz * nz < 0;
}

function compileFace(template: FaceTemplate): CompiledFace {
  const p = template.positions;
  const n = template.normal;
  const flip = quadFlip(
    p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7], p[8], n[0], n[1], n[2],
  );

  let aoOffsets: Int8Array | null = null;
  if (template.ao) {
    const na = Math.abs(n[0]) > 0.5 ? 0 : Math.abs(n[1]) > 0.5 ? 1 : 2;
    const t1 = (na + 1) % 3;
    const t2 = (na + 2) % 3;
    const nd = [0, 0, 0];
    nd[na] = Math.sign(n[na]) || 1;
    aoOffsets = new Int8Array(4 * 9);
    for (let vi = 0; vi < 4; vi += 1) {
      const local = [p[vi * 3], p[vi * 3 + 1], p[vi * 3 + 2]];
      const signs = [0, 0, 0];
      signs[t1] = local[t1] > 0.5 ? 1 : -1;
      signs[t2] = local[t2] > 0.5 ? 1 : -1;
      const o1 = [nd[0], nd[1], nd[2]];
      o1[t1] += signs[t1];
      const o2 = [nd[0], nd[1], nd[2]];
      o2[t2] += signs[t2];
      const oc = [nd[0], nd[1], nd[2]];
      oc[t1] += signs[t1];
      oc[t2] += signs[t2];
      const base = vi * 9;
      aoOffsets[base] = o1[0];
      aoOffsets[base + 1] = o1[1];
      aoOffsets[base + 2] = o1[2];
      aoOffsets[base + 3] = o2[0];
      aoOffsets[base + 4] = o2[1];
      aoOffsets[base + 5] = o2[2];
      aoOffsets[base + 6] = oc[0];
      aoOffsets[base + 7] = oc[1];
      aoOffsets[base + 8] = oc[2];
    }
  }
  const tint = template.tint;
  return {
    ...template,
    flip,
    aoOffsets,
    color: tint === null ? [1, 1, 1] : linearColor(tint),
  };
}

export function compileRenderTable(table: RenderTable): CompiledRenderTable {
  const faces = new Array<CompiledFace[] | null>(table.faces.length);
  for (let id = 0; id < table.faces.length; id += 1) {
    const list = table.faces[id];
    faces[id] = list ? list.map(compileFace) : null;
  }
  return {
    faces,
    opaque: table.opaque,
    cutout: table.cutout,
    cullSame: table.cullSame,
    colors: table.colors,
    waterColor: table.waterColor,
    waterRect: table.waterRect,
    waterId: table.waterId,
  };
}

// Serialisable table sent once to each worker.
export function createRenderTable(
  facesByBlock: ReadonlyMap<number, FaceTemplate[]>,
  waterRect: AtlasRectLike,
): RenderTable {
  let maxId = ID.water;
  for (const block of BLOCKS) if (block.id > maxId) maxId = block.id;
  const size = maxId + 1;
  const faces = new Array<FaceTemplate[] | null>(size).fill(null);
  const opaque = new Uint8Array(size);
  const cutout = new Uint8Array(size);
  const cullSame = new Uint8Array(size);
  const colors = new Float32Array(size * 3);
  colors[0] = 1;
  colors[1] = 1;
  colors[2] = 1;
  for (const block of BLOCKS) {
    const templates = facesByBlock.get(block.id);
    faces[block.id] = templates && templates.length ? templates.slice() : [];
    opaque[block.id] = block.opaque ? 1 : 0;
    cutout[block.id] = block.cutout ? 1 : 0;
    cullSame[block.id] = block.cullSame ? 1 : 0;
    const rgb = block.tint === null ? [1, 1, 1] as Point3 : linearColor(block.tint);
    colors[block.id * 3] = rgb[0];
    colors[block.id * 3 + 1] = rgb[1];
    colors[block.id * 3 + 2] = rgb[2];
  }
  return {
    faces,
    opaque,
    cutout,
    cullSame,
    colors,
    waterColor: linearColor(WATER_TINT),
    waterRect: { ...waterRect },
    waterId: ID.water,
  };
}

// Copies the center chunk and the one-block border of its eight neighbors into
// a padded volume. Missing neighbors stay air and clear their mask bit.
export function packChunkBlocks(
  center: Uint16Array,
  neighbor: (dx: number, dz: number) => Uint16Array | null,
): ChunkMeshInput {
  if (center.length !== CHUNK_VOLUME) {
    throw new Error(`Center chunk has ${center.length} cells, expected ${CHUNK_VOLUME}`);
  }
  const arrays: Array<Uint16Array | null> = new Array(9).fill(null);
  arrays[4] = center;
  let neighborMask = 1 << 4;
  for (let dz = -1; dz <= 1; dz += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if (dx === 0 && dz === 0) continue;
      const data = neighbor(dx, dz);
      if (data && data.length === CHUNK_VOLUME) {
        arrays[(dz + 1) * 3 + (dx + 1)] = data;
        neighborMask |= 1 << ((dz + 1) * 3 + (dx + 1));
      }
    }
  }

  const blocks = new Uint16Array(PADDED_VOLUME);
  for (let y = 0; y < WORLD_HEIGHT; y += 1) {
    const srcY = y << 8;
    const dstY = y * PADDED_COLUMN;
    for (let z = 0; z < CHUNK_SIZE; z += 1) {
      blocks.set(
        center.subarray(srcY + (z << 4), srcY + (z << 4) + CHUNK_SIZE),
        dstY + (z + 1) * PADDED_SIZE + 1,
      );
    }
    for (let gz = 0; gz < PADDED_SIZE; gz += 1) {
      for (let gx = 0; gx < PADDED_SIZE; gx += 1) {
        if (gx > 0 && gx < PADDED_SIZE - 1 && gz > 0 && gz < PADDED_SIZE - 1) continue;
        const lx = gx - 1;
        const lz = gz - 1;
        const dx = lx < 0 ? -1 : lx >= CHUNK_SIZE ? 1 : 0;
        const dz = lz < 0 ? -1 : lz >= CHUNK_SIZE ? 1 : 0;
        const data = arrays[(dz + 1) * 3 + (dx + 1)];
        if (!data) continue;
        const nx = lx - dx * CHUNK_SIZE;
        const nz = lz - dz * CHUNK_SIZE;
        blocks[dstY + gz * PADDED_SIZE + gx] = data[(y << 8) | (nz << 4) | nx];
      }
    }
  }
  return { blocks, neighborMask };
}

// Packs a padded block-light volume the same way as packChunkBlocks.
// Missing neighbors contribute zero light.
export function packChunkLight(
  center: Uint8Array,
  neighbor: (dx: number, dz: number) => Uint8Array | null,
): Uint8Array {
  if (center.length !== CHUNK_VOLUME) {
    throw new Error(`Center chunk light has ${center.length} cells, expected ${CHUNK_VOLUME}`);
  }
  const arrays: Array<Uint8Array | null> = new Array(9).fill(null);
  arrays[4] = center;
  for (let dz = -1; dz <= 1; dz += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if (dx === 0 && dz === 0) continue;
      const data = neighbor(dx, dz);
      if (data && data.length === CHUNK_VOLUME) arrays[(dz + 1) * 3 + (dx + 1)] = data;
    }
  }
  const light = new Uint8Array(PADDED_VOLUME);
  for (let y = 0; y < WORLD_HEIGHT; y += 1) {
    const srcY = y << 8;
    const dstY = y * PADDED_COLUMN;
    for (let z = 0; z < CHUNK_SIZE; z += 1) {
      light.set(
        center.subarray(srcY + (z << 4), srcY + (z << 4) + CHUNK_SIZE),
        dstY + (z + 1) * PADDED_SIZE + 1,
      );
    }
    for (let gz = 0; gz < PADDED_SIZE; gz += 1) {
      for (let gx = 0; gx < PADDED_SIZE; gx += 1) {
        if (gx > 0 && gx < PADDED_SIZE - 1 && gz > 0 && gz < PADDED_SIZE - 1) continue;
        const lx = gx - 1;
        const lz = gz - 1;
        const dx = lx < 0 ? -1 : lx >= CHUNK_SIZE ? 1 : 0;
        const dz = lz < 0 ? -1 : lz >= CHUNK_SIZE ? 1 : 0;
        const data = arrays[(dz + 1) * 3 + (dx + 1)];
        if (!data) continue;
        const nx = lx - dx * CHUNK_SIZE;
        const nz = lz - dz * CHUNK_SIZE;
        light[dstY + gz * PADDED_SIZE + gx] = data[(y << 8) | (nz << 4) | nx] ?? 0;
      }
    }
  }
  return light;
}

class LayerBuilder {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  rects: Float32Array;
  colors: Float32Array;
  lights: Float32Array;
  indices: Uint32Array;
  vertexCount: number;
  indexCount: number;
  private capacity: number;

  constructor(initialQuads = 512) {
    this.capacity = Math.max(1, initialQuads);
    this.positions = new Float32Array(this.capacity * 4 * 3);
    this.normals = new Float32Array(this.capacity * 4 * 3);
    this.uvs = new Float32Array(this.capacity * 4 * 2);
    this.rects = new Float32Array(this.capacity * 4 * 4);
    this.colors = new Float32Array(this.capacity * 4 * 3);
    this.lights = new Float32Array(this.capacity * 4 * 2);
    this.indices = new Uint32Array(this.capacity * 6);
    this.vertexCount = 0;
    this.indexCount = 0;
  }

  ensureQuad(): void {
    if (this.vertexCount + 4 <= this.capacity * 4) return;
    let next = this.capacity * 2;
    while (next * 4 < this.vertexCount + 4) next *= 2;
    const positions = new Float32Array(next * 4 * 3);
    const normals = new Float32Array(next * 4 * 3);
    const uvs = new Float32Array(next * 4 * 2);
    const rects = new Float32Array(next * 4 * 4);
    const colors = new Float32Array(next * 4 * 3);
    const lights = new Float32Array(next * 4 * 2);
    const indices = new Uint32Array(next * 6);
    positions.set(this.positions);
    normals.set(this.normals);
    uvs.set(this.uvs);
    rects.set(this.rects);
    colors.set(this.colors);
    lights.set(this.lights);
    indices.set(this.indices);
    this.positions = positions;
    this.normals = normals;
    this.uvs = uvs;
    this.rects = rects;
    this.colors = colors;
    this.lights = lights;
    this.indices = indices;
    this.capacity = next;
  }

  pushVertex(
    px: number, py: number, pz: number,
    nx: number, ny: number, nz: number,
    u: number, v: number,
    rect: AtlasRectLike,
    r: number, g: number, b: number,
    skyLight: number, blockLight: number,
  ): number {
    const index = this.vertexCount;
    const p3 = index * 3;
    const p2 = index * 2;
    const p4 = index * 4;
    this.positions[p3] = px;
    this.positions[p3 + 1] = py;
    this.positions[p3 + 2] = pz;
    this.normals[p3] = nx;
    this.normals[p3 + 1] = ny;
    this.normals[p3 + 2] = nz;
    this.uvs[p2] = u;
    this.uvs[p2 + 1] = v;
    this.rects[p4] = rect.u0;
    this.rects[p4 + 1] = rect.v0;
    this.rects[p4 + 2] = rect.u1;
    this.rects[p4 + 3] = rect.v1;
    this.colors[p3] = r;
    this.colors[p3 + 1] = g;
    this.colors[p3 + 2] = b;
    this.lights[p2] = skyLight;
    this.lights[p2 + 1] = blockLight;
    this.vertexCount += 1;
    return index;
  }

  pushIndices(start: number): void {
    const i = this.indexCount;
    this.indices[i] = start;
    this.indices[i + 1] = start + 1;
    this.indices[i + 2] = start + 2;
    this.indices[i + 3] = start;
    this.indices[i + 4] = start + 2;
    this.indices[i + 5] = start + 3;
    this.indexCount += 6;
  }

  finish(): GeometryData | null {
    if (this.indexCount === 0) return null;
    return {
      positions: this.positions.slice(0, this.vertexCount * 3),
      normals: this.normals.slice(0, this.vertexCount * 3),
      uvs: this.uvs.slice(0, this.vertexCount * 2),
      rect: this.rects.slice(0, this.vertexCount * 4),
      colors: this.colors.slice(0, this.vertexCount * 3),
      lights: this.lights.slice(0, this.vertexCount * 2),
      indices: this.indices.slice(0, this.indexCount),
    };
  }
}

interface GreedyFaceInfo {
  axis: number;
  t1: number;
  t2: number;
  planeLocal: number;
}

interface GreedyUvInfo {
  baseU: number;
  baseV: number;
  du1: number;
  dv1: number;
  du2: number;
  dv2: number;
}

interface GreedyCell {
  // Already include face shade and AO.
  sky: number;
  block: number;
}

interface GreedyBucket {
  layer: LayerBuilder;
  face: CompiledFace;
  info: GreedyFaceInfo;
  uv: GreedyUvInfo;
  plane: number;
  cells: Map<number, GreedyCell>;
}

// Only full cube faces sitting on a block boundary can grow into rectangles.
// Partial model faces (torches, plants, slabs) keep the regular quad path.
function greedyFaceInfo(face: CompiledFace): GreedyFaceInfo | null {
  const n = face.normal;
  const axis = Math.abs(n[0]) > 0.99 ? 0 : Math.abs(n[1]) > 0.99 ? 1 : Math.abs(n[2]) > 0.99 ? 2 : -1;
  if (axis < 0) return null;
  const p = face.positions;
  const planeLocal = p[axis];
  if (Math.abs(planeLocal) > 1e-4 && Math.abs(planeLocal - 1) > 1e-4) return null;
  for (let i = 0; i < 4; i += 1) {
    if (Math.abs(p[i * 3 + axis] - planeLocal) > 1e-4) return null;
  }
  const t1 = (axis + 1) % 3;
  const t2 = (axis + 2) % 3;
  let min1 = Infinity;
  let max1 = -Infinity;
  let min2 = Infinity;
  let max2 = -Infinity;
  for (let i = 0; i < 4; i += 1) {
    const a = p[i * 3 + t1];
    const b = p[i * 3 + t2];
    min1 = Math.min(min1, a);
    max1 = Math.max(max1, a);
    min2 = Math.min(min2, b);
    max2 = Math.max(max2, b);
  }
  if (Math.abs(min1) > 1e-4 || Math.abs(max1 - 1) > 1e-4) return null;
  if (Math.abs(min2) > 1e-4 || Math.abs(max2 - 1) > 1e-4) return null;
  return { axis, t1, t2, planeLocal };
}

// A greedy quad repeats the tile once per block, so the UVs must cover exactly
// one full tile. Partial subrects would wrap into the wrong part after fract.
function greedyUvInfo(face: CompiledFace, info: GreedyFaceInfo): GreedyUvInfo | null {
  const p = face.positions;
  const t = face.uvs;
  const corners = new Map<string, number>();
  for (let i = 0; i < 4; i += 1) {
    const u = t[i * 2];
    const v = t[i * 2 + 1];
    if (Math.abs(u) > 1e-4 && Math.abs(u - 1) > 1e-4) return null;
    if (Math.abs(v) > 1e-4 && Math.abs(v - 1) > 1e-4) return null;
    const f1 = Math.round(p[i * 3 + info.t1]);
    const f2 = Math.round(p[i * 3 + info.t2]);
    corners.set(`${f1},${f2}`, i);
  }
  const i00 = corners.get('0,0');
  const i10 = corners.get('1,0');
  const i01 = corners.get('0,1');
  if (i00 === undefined || i10 === undefined || i01 === undefined) return null;
  const baseU = t[i00 * 2];
  const baseV = t[i00 * 2 + 1];
  return {
    baseU,
    baseV,
    du1: t[i10 * 2] - baseU,
    dv1: t[i10 * 2 + 1] - baseV,
    du2: t[i01 * 2] - baseU,
    dv2: t[i01 * 2 + 1] - baseV,
  };
}

const greedyPlans = new WeakMap<CompiledFace, {
  info: GreedyFaceInfo;
  uv: GreedyUvInfo;
} | null>();

function greedyPlan(face: CompiledFace): { info: GreedyFaceInfo; uv: GreedyUvInfo } | null {
  const cached = greedyPlans.get(face);
  if (cached !== undefined) return cached;
  const info = greedyFaceInfo(face);
  const uv = info ? greedyUvInfo(face, info) : null;
  const plan = info && uv ? { info, uv } : null;
  greedyPlans.set(face, plan);
  return plan;
}

function greedyCellKey(a: number, b: number): number {
  return a * 256 + b;
}

// Merges adjacent cells that share a face and one flat light value. Uniform
// light keeps the bilinear interpolation identical to per-block quads, so a
// greedy rectangle never shifts shading across block borders.
function flushGreedy(bucket: GreedyBucket): void {
  const { layer, face, info, uv, plane, cells } = bucket;
  const keys = [...cells.keys()].sort((a, b) => a - b);
  const used = new Set<number>();
  const p = face.positions;
  const n = face.normal;
  const order = face.flip ? ORDER_FLIP : ORDER_NORMAL;
  for (const key of keys) {
    if (used.has(key)) continue;
    const start = cells.get(key)!;
    const startA = Math.floor(key / 256);
    const startB = key % 256;
    let spanB = 1;
    while (true) {
      const next = cells.get(key + spanB);
      if (!next || used.has(key + spanB) || next.sky !== start.sky || next.block !== start.block) {
        break;
      }
      spanB += 1;
    }
    let spanA = 1;
    outer: while (true) {
      for (let b = 0; b < spanB; b += 1) {
        const cellKey = key + spanA * 256 + b;
        const next = cells.get(cellKey);
        if (!next || used.has(cellKey) || next.sky !== start.sky || next.block !== start.block) {
          break outer;
        }
      }
      spanA += 1;
    }
    for (let a = 0; a < spanA; a += 1) {
      for (let b = 0; b < spanB; b += 1) used.add(key + a * 256 + b);
    }

    layer.ensureQuad();
    const vertexStart = layer.vertexCount;
    const color = face.color;
    for (let k = 0; k < 4; k += 1) {
      const i = order[k];
      const f1 = Math.round(p[i * 3 + info.t1]);
      const f2 = Math.round(p[i * 3 + info.t2]);
      const tc1 = startA + f1 * spanA;
      const tc2 = startB + f2 * spanB;
      let x: number;
      let y: number;
      let z: number;
      if (info.axis === 0) {
        x = plane;
        y = tc1;
        z = tc2;
      } else if (info.axis === 1) {
        x = tc2;
        y = plane;
        z = tc1;
      } else {
        x = tc1;
        y = tc2;
        z = plane;
      }
      const u = uv.baseU + uv.du1 * (f1 * spanA) + uv.du2 * (f2 * spanB);
      const v = uv.baseV + uv.dv1 * (f1 * spanA) + uv.dv2 * (f2 * spanB);
      layer.pushVertex(
        x, y, z,
        n[0], n[1], n[2],
        u, v,
        face.rect,
        color[0], color[1], color[2],
        start.sky, start.block,
      );
    }
    layer.pushIndices(vertexStart);
  }
}

function pushTemplateQuad(
  layer: LayerBuilder,
  face: CompiledFace,
  ox: number, oy: number, oz: number,
  cr: number, cg: number, cb: number,
  suns: Float32Array,
  blocks: Float32Array,
  aos: Float32Array,
): void {
  layer.ensureQuad();
  const p = face.positions;
  const t = face.uvs;
  const n = face.normal;
  const order = face.flip ? ORDER_FLIP : ORDER_NORMAL;
  const start = layer.vertexCount;
  for (let k = 0; k < 4; k += 1) {
    const i = order[k];
    const attenuation = face.shade * aos[i];
    layer.pushVertex(
      ox + p[i * 3], oy + p[i * 3 + 1], oz + p[i * 3 + 2],
      n[0], n[1], n[2],
      t[i * 2], t[i * 2 + 1],
      face.rect,
      cr, cg, cb,
      attenuation * suns[i], attenuation * blocks[i],
    );
  }
  layer.pushIndices(start);
}

function pushRawQuad(
  layer: LayerBuilder,
  corners: Float32Array,
  uvs: Float32Array,
  nx: number, ny: number, nz: number,
  cr: number, cg: number, cb: number,
  shade: number,
  suns: Float32Array,
  blocks: Float32Array,
  aos: Float32Array,
  flip: boolean,
  rect: AtlasRectLike,
): void {
  layer.ensureQuad();
  const order = flip ? ORDER_FLIP : ORDER_NORMAL;
  const start = layer.vertexCount;
  for (let k = 0; k < 4; k += 1) {
    const i = order[k];
    const attenuation = shade * aos[i];
    layer.pushVertex(
      corners[i * 3], corners[i * 3 + 1], corners[i * 3 + 2],
      nx, ny, nz,
      uvs[i * 2], uvs[i * 2 + 1],
      rect,
      cr, cg, cb,
      attenuation * suns[i], attenuation * blocks[i],
    );
  }
  layer.pushIndices(start);
}

// Y values are fractions of the water surface height (topY); z/x are 0 or 1.
const WATER_CORNERS = {
  top: [0, 1, 0, 0, 1, 1, 1, 1, 1, 1, 1, 0],
  bottom: [0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1],
  north: [0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 1, 0],
  south: [0, 1, 1, 1, 1, 1, 1, 0, 1, 0, 0, 1],
  west: [0, 1, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1],
  east: [1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 0, 0],
};

const WATER_NORMALS: Record<keyof typeof WATER_CORNERS, Point3> = {
  top: [0, 1, 0],
  bottom: [0, -1, 0],
  north: [0, 0, -1],
  south: [0, 0, 1],
  west: [-1, 0, 0],
  east: [1, 0, 0],
};

function waterFlip(key: keyof typeof WATER_CORNERS): boolean {
  const c = WATER_CORNERS[key];
  const n = WATER_NORMALS[key];
  return quadFlip(c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7], c[8], n[0], n[1], n[2]);
}

const WATER_FLIPS: Record<keyof typeof WATER_CORNERS, boolean> = {
  top: waterFlip('top'),
  bottom: waterFlip('bottom'),
  north: waterFlip('north'),
  south: waterFlip('south'),
  west: waterFlip('west'),
  east: waterFlip('east'),
};

export function buildChunkGeometry(
  input: ChunkMeshInput,
  table: CompiledRenderTable,
): ChunkGeometryData {
  const blocks = input.blocks;
  if (blocks.length !== PADDED_VOLUME) {
    throw new Error(`Padded chunk has ${blocks.length} cells, expected ${PADDED_VOLUME}`);
  }
  const mask = input.neighborMask;
  const opaque = table.opaque;
  const waterId = table.waterId;
  const lightVolume = input.light ?? null;
  if (lightVolume && lightVolume.length !== PADDED_VOLUME) {
    throw new Error(`Padded chunk light has ${lightVolume.length} cells, expected ${PADDED_VOLUME}`);
  }

  const sample = (lx: number, ly: number, lz: number): number => {
    if (ly < 0 || ly >= WORLD_HEIGHT || lx < -1 || lx > CHUNK_SIZE || lz < -1 || lz > CHUNK_SIZE) {
      return 0;
    }
    return blocks[ly * PADDED_COLUMN + (lz + 1) * PADDED_SIZE + (lx + 1)];
  };

  const rawLightAt = (lx: number, ly: number, lz: number): number => {
    if (!lightVolume || ly < 0 || ly >= WORLD_HEIGHT
      || lx < -1 || lx > CHUNK_SIZE || lz < -1 || lz > CHUNK_SIZE) {
      return 0;
    }
    return lightVolume[ly * PADDED_COLUMN + (lz + 1) * PADDED_SIZE + (lx + 1)] ?? 0;
  };

  // Cell centers sit at +0.5. Sampling the point half a block in front of a
  // face therefore interpolates the four cells in the air plane outside it.
  const sampleLightAt = (px: number, py: number, pz: number): number => {
    if (!lightVolume) return 0;
    const cx = px - 0.5;
    const cy = py - 0.5;
    const cz = pz - 0.5;
    const x0 = Math.floor(cx);
    const y0 = Math.floor(cy);
    const z0 = Math.floor(cz);
    const fx = cx - x0;
    const fy = cy - y0;
    const fz = cz - z0;
    let total = 0;
    for (let dz = 0; dz <= 1; dz += 1) {
      const wz = dz ? fz : 1 - fz;
      if (wz === 0) continue;
      for (let dy = 0; dy <= 1; dy += 1) {
        const wy = dy ? fy : 1 - fy;
        if (wy === 0) continue;
        for (let dx = 0; dx <= 1; dx += 1) {
          const wx = dx ? fx : 1 - fx;
          if (wx === 0) continue;
          total += rawLightAt(x0 + dx, y0 + dy, z0 + dz) * wx * wy * wz;
        }
      }
    }
    return lightBrightness(total);
  };

  const heights = new Int16Array(PADDED_COLUMN);
  for (let hz = -1; hz <= CHUNK_SIZE; hz += 1) {
    for (let hx = -1; hx <= CHUNK_SIZE; hx += 1) {
      const dx = hx < 0 ? -1 : hx >= CHUNK_SIZE ? 1 : 0;
      const dz = hz < 0 ? -1 : hz >= CHUNK_SIZE ? 1 : 0;
      const bit = (dz + 1) * 3 + (dx + 1);
      let top: number;
      if ((dx === 0 && dz === 0) || (mask & (1 << bit))) {
        top = 0;
        const column = (hz + 1) * PADDED_SIZE + (hx + 1);
        for (let y = WORLD_HEIGHT - 1; y >= 0; y -= 1) {
          if (opaque[blocks[y * PADDED_COLUMN + column]]) {
            top = y + 1;
            break;
          }
        }
      } else {
        top = WORLD_HEIGHT;
      }
      heights[(hz + 1) * PADDED_SIZE + (hx + 1)] = top;
    }
  }

  const layers = {
    solid: new LayerBuilder(2048),
    cutout: new LayerBuilder(256),
    water: new LayerBuilder(512),
  };
  const greedyBuckets = new Map<CompiledFace, Map<number, GreedyBucket>>();
  const bucketList: GreedyBucket[] = [];
  const suns = new Float32Array(4);
  const blockLights = new Float32Array(4);
  const aos = new Float32Array(4);
  const waterCorners = new Float32Array(12);
  const waterUvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
  const waterOne = new Float32Array([1, 1, 1, 1]);

  const skyAt = (top: number, worldY: number): number => {
    const t = (worldY - (top - 6)) / 6;
    return 0.42 + 0.58 * (t < 0 ? 0 : t > 1 ? 1 : t);
  };

  const emitWater = (x: number, y: number, z: number): void => {
    const above = sample(x, y + 1, z);
    const topY = above === waterId ? 1 : 0.9;
    const top = heights[(z + 1) * PADDED_SIZE + (x + 1)];
    const color = table.waterColor;
    const skyBottom = skyAt(top, y);
    const skyTop = skyAt(top, y + topY);

    const fill = (
      key: keyof typeof WATER_CORNERS,
      nx: number, ny: number, nz: number,
    ): void => {
      const c = WATER_CORNERS[key];
      for (let i = 0; i < 4; i += 1) {
        waterCorners[i * 3] = x + c[i * 3];
        waterCorners[i * 3 + 1] = y + c[i * 3 + 1] * topY;
        waterCorners[i * 3 + 2] = z + c[i * 3 + 2];
        blockLights[i] = sampleLightAt(
          waterCorners[i * 3] + nx * 0.5,
          waterCorners[i * 3 + 1] + ny * 0.5,
          waterCorners[i * 3 + 2] + nz * 0.5,
        );
      }
    };

    if (above !== waterId) {
      fill('top', 0, 1, 0);
      suns[0] = skyTop;
      suns[1] = skyTop;
      suns[2] = skyTop;
      suns[3] = skyTop;
      pushRawQuad(
        layers.water, waterCorners, waterUvs, 0, 1, 0,
        color[0], color[1], color[2], 1, suns, blockLights, waterOne, WATER_FLIPS.top, table.waterRect,
      );
    }
    const below = sample(x, y - 1, z);
    if (!opaque[below] && below !== waterId) {
      fill('bottom', 0, -1, 0);
      suns[0] = skyBottom;
      suns[1] = skyBottom;
      suns[2] = skyBottom;
      suns[3] = skyBottom;
      pushRawQuad(
        layers.water, waterCorners, waterUvs, 0, -1, 0,
        color[0], color[1], color[2], 0.62, suns, blockLights, waterOne, WATER_FLIPS.bottom, table.waterRect,
      );
    }

    suns[0] = skyBottom;
    suns[1] = skyBottom;
    suns[2] = skyTop;
    suns[3] = skyTop;
    for (const key of ['north', 'south', 'west', 'east'] as const) {
      const n = WATER_NORMALS[key];
      const neighbor = sample(x + n[0], y, z + n[2]);
      if (neighbor === waterId || opaque[neighbor]) continue;
      fill(key, n[0], n[1], n[2]);
      pushRawQuad(
        layers.water, waterCorners, waterUvs, n[0], n[1], n[2],
        color[0], color[1], color[2], 0.78, suns, blockLights, waterOne, WATER_FLIPS[key], table.waterRect,
      );
    }
  };

  for (let y = 0; y < WORLD_HEIGHT; y += 1) {
    const yOffset = y * PADDED_COLUMN;
    for (let z = 0; z < CHUNK_SIZE; z += 1) {
      const rowOffset = yOffset + (z + 1) * PADDED_SIZE + 1;
      for (let x = 0; x < CHUNK_SIZE; x += 1) {
        const id = blocks[rowOffset + x];
        if (id === 0) continue;
        if (id === waterId) {
          emitWater(x, y, z);
          continue;
        }
        const opaqueFlag = opaque[id] === 1;
        if (opaqueFlag
          && opaque[sample(x + 1, y, z)] && opaque[sample(x - 1, y, z)]
          && opaque[sample(x, y + 1, z)] && opaque[sample(x, y - 1, z)]
          && opaque[sample(x, y, z + 1)] && opaque[sample(x, y, z - 1)]) {
          continue;
        }

        const faces = table.faces[id];
        if (!faces || !faces.length) continue;
        const layer = table.cutout[id] ? layers.cutout : layers.solid;
        const top = heights[(z + 1) * PADDED_SIZE + (x + 1)];

        for (let fi = 0; fi < faces.length; fi += 1) {
          const face = faces[fi];
          if (face.cull) {
            const cull = face.cull;
            const neighbor = sample(x + cull[0], y + cull[1], z + cull[2]);
            if (opaque[neighbor]) continue;
            if (table.cullSame[id] && neighbor === id) continue;
          }
          const p = face.positions;
          const n = face.normal;
          if (face.aoOffsets) {
            const off = face.aoOffsets;
            for (let vi = 0; vi < 4; vi += 1) {
              const base = vi * 9;
              const s1 = opaque[sample(x + off[base], y + off[base + 1], z + off[base + 2])];
              const s2 = opaque[sample(x + off[base + 3], y + off[base + 4], z + off[base + 5])];
              const corner = opaque[sample(x + off[base + 6], y + off[base + 7], z + off[base + 8])];
              const occlusion = s1 && s2 ? 3 : s1 + s2 + corner;
              aos[vi] = AO_LEVELS[occlusion];
              suns[vi] = skyAt(top, y + p[vi * 3 + 1]);
              blockLights[vi] = sampleLightAt(
                x + p[vi * 3] + n[0] * 0.5,
                y + p[vi * 3 + 1] + n[1] * 0.5,
                z + p[vi * 3 + 2] + n[2] * 0.5,
              );
            }
          } else {
            const sky = skyAt(top, y + 0.5);
            for (let vi = 0; vi < 4; vi += 1) {
              suns[vi] = sky;
              aos[vi] = 1;
              blockLights[vi] = sampleLightAt(
                x + p[vi * 3] + n[0] * 0.5,
                y + p[vi * 3 + 1] + n[1] * 0.5,
                z + p[vi * 3 + 2] + n[2] * 0.5,
              );
            }
          }
          const color = face.color;
          const plan = greedyPlan(face);
          let flatSky = -1;
          let flatBlock = -1;
          if (plan) {
            const sky0 = aos[0] * suns[0];
            const block0 = aos[0] * blockLights[0];
            let flat = true;
            for (let vi = 1; vi < 4; vi += 1) {
              if (Math.abs(aos[vi] * suns[vi] - sky0) > 1e-6
                || Math.abs(aos[vi] * blockLights[vi] - block0) > 1e-6) {
                flat = false;
                break;
              }
            }
            if (flat) {
              flatSky = face.shade * sky0;
              flatBlock = face.shade * block0;
            }
          }
          if (plan && flatSky >= 0) {
            const info = plan.info;
            const plane = (info.axis === 0 ? x : info.axis === 1 ? y : z) + info.planeLocal;
            const a = info.t1 === 0 ? x : info.t1 === 1 ? y : z;
            const b = info.t2 === 0 ? x : info.t2 === 1 ? y : z;
            let byPlane = greedyBuckets.get(face);
            if (!byPlane) {
              byPlane = new Map();
              greedyBuckets.set(face, byPlane);
            }
            let bucket = byPlane.get(plane);
            if (!bucket) {
              bucket = { layer, face, info, uv: plan.uv, plane, cells: new Map() };
              byPlane.set(plane, bucket);
              bucketList.push(bucket);
            }
            bucket.cells.set(
              greedyCellKey(a, b),
              { sky: flatSky, block: flatBlock },
            );
          } else {
            pushTemplateQuad(
              layer, face, x, y, z, color[0], color[1], color[2],
              suns, blockLights, aos,
            );
          }
        }
      }
    }
  }

  for (const bucket of bucketList) flushGreedy(bucket);

  return {
    solid: layers.solid.finish(),
    cutout: layers.cutout.finish(),
    water: layers.water.finish(),
  };
}
