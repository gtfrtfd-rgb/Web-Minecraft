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
  uvs: Float32Array;
  normal: Point3;
  cull: Point3 | null;
  tint: number | null;
  ao: boolean;
  shade: number;
}

export interface CompiledFace extends FaceTemplate {
  flip: boolean;
  aoOffsets: Int8Array | null;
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
}

export interface GeometryData {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  colors: Float32Array;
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
  return { ...template, flip, aoOffsets };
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

class LayerBuilder {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  vertexCount: number;
  indexCount: number;
  private capacity: number;

  constructor(initialQuads = 512) {
    this.capacity = Math.max(1, initialQuads);
    this.positions = new Float32Array(this.capacity * 4 * 3);
    this.normals = new Float32Array(this.capacity * 4 * 3);
    this.uvs = new Float32Array(this.capacity * 4 * 2);
    this.colors = new Float32Array(this.capacity * 4 * 3);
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
    const colors = new Float32Array(next * 4 * 3);
    const indices = new Uint32Array(next * 6);
    positions.set(this.positions);
    normals.set(this.normals);
    uvs.set(this.uvs);
    colors.set(this.colors);
    indices.set(this.indices);
    this.positions = positions;
    this.normals = normals;
    this.uvs = uvs;
    this.colors = colors;
    this.indices = indices;
    this.capacity = next;
  }

  pushVertex(
    px: number, py: number, pz: number,
    nx: number, ny: number, nz: number,
    u: number, v: number,
    r: number, g: number, b: number,
  ): number {
    const index = this.vertexCount;
    const p3 = index * 3;
    const p2 = index * 2;
    this.positions[p3] = px;
    this.positions[p3 + 1] = py;
    this.positions[p3 + 2] = pz;
    this.normals[p3] = nx;
    this.normals[p3 + 1] = ny;
    this.normals[p3 + 2] = nz;
    this.uvs[p2] = u;
    this.uvs[p2 + 1] = v;
    this.colors[p3] = r;
    this.colors[p3 + 1] = g;
    this.colors[p3 + 2] = b;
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
      colors: this.colors.slice(0, this.vertexCount * 3),
      indices: this.indices.slice(0, this.indexCount),
    };
  }
}

function pushTemplateQuad(
  layer: LayerBuilder,
  face: CompiledFace,
  ox: number, oy: number, oz: number,
  cr: number, cg: number, cb: number,
  suns: Float32Array,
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
    const light = face.shade * suns[i] * aos[i];
    layer.pushVertex(
      ox + p[i * 3], oy + p[i * 3 + 1], oz + p[i * 3 + 2],
      n[0], n[1], n[2],
      t[i * 2], t[i * 2 + 1],
      cr * light, cg * light, cb * light,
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
  aos: Float32Array,
  flip: boolean,
): void {
  layer.ensureQuad();
  const order = flip ? ORDER_FLIP : ORDER_NORMAL;
  const start = layer.vertexCount;
  for (let k = 0; k < 4; k += 1) {
    const i = order[k];
    const light = shade * suns[i] * aos[i];
    layer.pushVertex(
      corners[i * 3], corners[i * 3 + 1], corners[i * 3 + 2],
      nx, ny, nz,
      uvs[i * 2], uvs[i * 2 + 1],
      cr * light, cg * light, cb * light,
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

  const sample = (lx: number, ly: number, lz: number): number => {
    if (ly < 0 || ly >= WORLD_HEIGHT || lx < -1 || lx > CHUNK_SIZE || lz < -1 || lz > CHUNK_SIZE) {
      return 0;
    }
    return blocks[ly * PADDED_COLUMN + (lz + 1) * PADDED_SIZE + (lx + 1)];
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
  const suns = new Float32Array(4);
  const aos = new Float32Array(4);
  const waterCorners = new Float32Array(12);
  const waterUvs = new Float32Array(8);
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
    const rect = table.waterRect;
    waterUvs[0] = rect.u0;
    waterUvs[1] = rect.v0;
    waterUvs[2] = rect.u1;
    waterUvs[3] = rect.v0;
    waterUvs[4] = rect.u1;
    waterUvs[5] = rect.v1;
    waterUvs[6] = rect.u0;
    waterUvs[7] = rect.v1;
    const skyBottom = skyAt(top, y);
    const skyTop = skyAt(top, y + topY);

    const fill = (key: keyof typeof WATER_CORNERS): void => {
      const c = WATER_CORNERS[key];
      for (let i = 0; i < 4; i += 1) {
        waterCorners[i * 3] = x + c[i * 3];
        waterCorners[i * 3 + 1] = y + c[i * 3 + 1] * topY;
        waterCorners[i * 3 + 2] = z + c[i * 3 + 2];
      }
    };

    if (above !== waterId) {
      fill('top');
      suns[0] = skyTop;
      suns[1] = skyTop;
      suns[2] = skyTop;
      suns[3] = skyTop;
      pushRawQuad(
        layers.water, waterCorners, waterUvs, 0, 1, 0,
        color[0], color[1], color[2], 1, suns, waterOne, WATER_FLIPS.top,
      );
    }
    const below = sample(x, y - 1, z);
    if (!opaque[below] && below !== waterId) {
      fill('bottom');
      suns[0] = skyBottom;
      suns[1] = skyBottom;
      suns[2] = skyBottom;
      suns[3] = skyBottom;
      pushRawQuad(
        layers.water, waterCorners, waterUvs, 0, -1, 0,
        color[0], color[1], color[2], 0.62, suns, waterOne, WATER_FLIPS.bottom,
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
      fill(key);
      pushRawQuad(
        layers.water, waterCorners, waterUvs, n[0], n[1], n[2],
        color[0], color[1], color[2], 0.78, suns, waterOne, WATER_FLIPS[key],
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
        const colorBase = id * 3;
        const cr = table.colors[colorBase];
        const cg = table.colors[colorBase + 1];
        const cb = table.colors[colorBase + 2];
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
            }
          } else {
            const sky = skyAt(top, y + 0.5);
            suns[0] = sky;
            suns[1] = sky;
            suns[2] = sky;
            suns[3] = sky;
            aos[0] = 1;
            aos[1] = 1;
            aos[2] = 1;
            aos[3] = 1;
          }
          pushTemplateQuad(layer, face, x, y, z, cr, cg, cb, suns, aos);
        }
      }
    }
  }

  return {
    solid: layers.solid.finish(),
    cutout: layers.cutout.finish(),
    water: layers.water.finish(),
  };
}
