// Chunk mesher: turns block models into merged vertex data with baked
// ambient occlusion, sky exposure and block tinting.

import * as THREE from 'three';
import { AIR, BLOCK_BY_ID, ID, isOpaque } from '../world/blocks.ts';
import { CHUNK_SIZE, WORLD_HEIGHT } from '../world/chunk.ts';
import type { Chunk } from '../world/chunk.ts';
import type { FaceTemplate, ModelRepository } from './models.ts';
import type { TextureAtlas } from './atlas.ts';
import type { World } from '../world/world.ts';

const AO_LEVELS = [1, 0.8, 0.62, 0.45];

type Point3 = [number, number, number];
type Point2 = [number, number];

interface Layer {
  positions: number[];
  normals: number[];
  uvs: number[];
  colors: number[];
  indices: number[];
}

export interface ChunkGeometry {
  solid: THREE.BufferGeometry | null;
  cutout: THREE.BufferGeometry | null;
  water: THREE.BufferGeometry | null;
}

function pushQuad(
  layer: Layer,
  corners: Point3[],
  normal: Point3,
  uvs: Point2[],
  color: THREE.Color,
  shade: number,
  suns: number[],
  ao: number[],
): void {
  const [p0, p1, p2] = corners;
  const e1x = p1[0] - p0[0];
  const e1y = p1[1] - p0[1];
  const e1z = p1[2] - p0[2];
  const e2x = p2[0] - p0[0];
  const e2y = p2[1] - p0[1];
  const e2z = p2[2] - p0[2];
  const cx = e1y * e2z - e1z * e2y;
  const cy = e1z * e2x - e1x * e2z;
  const cz = e1x * e2y - e1y * e2x;
  const flip = cx * normal[0] + cy * normal[1] + cz * normal[2] < 0;

  const order = flip ? [0, 3, 2, 1] : [0, 1, 2, 3];
  const start = layer.positions.length / 3;
  for (const i of order) {
    layer.positions.push(corners[i][0], corners[i][1], corners[i][2]);
    layer.normals.push(normal[0], normal[1], normal[2]);
    layer.uvs.push(uvs[i][0], uvs[i][1]);
    const light = shade * suns[i] * ao[i];
    layer.colors.push(color.r * light, color.g * light, color.b * light);
  }
  layer.indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
}

export class ChunkMesher {
  readonly world: World;
  readonly repository: ModelRepository;
  readonly atlas: TextureAtlas;
  readonly white: THREE.Color;
  readonly waterColor: THREE.Color;
  readonly tintCache: Map<number, THREE.Color>;

  constructor(world: World, repository: ModelRepository, atlas: TextureAtlas) {
    this.world = world;
    this.repository = repository;
    this.atlas = atlas;
    this.white = new THREE.Color(0xffffff);
    this.waterColor = new THREE.Color(0x3f76e4);
    this.tintCache = new Map();
  }

  tintColor(value: number | null | undefined): THREE.Color {
    if (value === null || value === undefined) return this.white;
    let color = this.tintCache.get(value);
    if (!color) {
      color = new THREE.Color(value);
      this.tintCache.set(value, color);
    }
    return color;
  }

  build(chunk: Chunk): ChunkGeometry {
    const world = this.world;
    const repo = this.repository;
    const baseX = chunk.cx * CHUNK_SIZE;
    const baseZ = chunk.cz * CHUNK_SIZE;
    const data = chunk.data;

    const heights = new Int16Array(18 * 18);
    for (let hz = -1; hz <= 16; hz += 1) {
      for (let hx = -1; hx <= 16; hx += 1) {
        const wx = baseX + hx;
        const wz = baseZ + hz;
        let top = WORLD_HEIGHT;
        const inside = hx >= 0 && hx < 16 && hz >= 0 && hz < 16;
        if (inside) {
          top = 0;
          for (let y = WORLD_HEIGHT - 1; y >= 0; y -= 1) {
            if (isOpaque(data[(y << 8) | (hz << 4) | hx])) {
              top = y + 1;
              break;
            }
          }
        } else if (world.hasChunk(Math.floor(wx / 16), Math.floor(wz / 16))) {
          top = 0;
          for (let y = WORLD_HEIGHT - 1; y >= 0; y -= 1) {
            if (isOpaque(world.getBlockFast(wx, y, wz))) {
              top = y + 1;
              break;
            }
          }
        }
        heights[(hz + 1) * 18 + (hx + 1)] = top;
      }
    }

    const topAt = (x: number, z: number): number => heights[(z + 1) * 18 + (x + 1)];
    const sample = (lx: number, ly: number, lz: number): number => {
      if (ly < 0 || ly >= WORLD_HEIGHT) return AIR;
      if (lx >= 0 && lx < 16 && lz >= 0 && lz < 16) return data[(ly << 8) | (lz << 4) | lx];
      return world.getBlockFast(baseX + lx, ly, baseZ + lz);
    };
    const sampleOpaque = (lx: number, ly: number, lz: number): number =>
      (isOpaque(sample(lx, ly, lz)) ? 1 : 0);
    const skyAt = (top: number, worldY: number): number =>
      0.42 + 0.58 * Math.min(1, Math.max(0, (worldY - (top - 6)) / 6));

    const layers: Record<'solid' | 'cutout' | 'water', Layer> = {
      solid: this.createLayer(),
      cutout: this.createLayer(),
      water: this.createLayer(),
    };

    for (let y = 0; y < WORLD_HEIGHT; y += 1) {
      for (let z = 0; z < CHUNK_SIZE; z += 1) {
        for (let x = 0; x < CHUNK_SIZE; x += 1) {
          const id = data[(y << 8) | (z << 4) | x];
          if (id === AIR) continue;
          if (id === ID.water) {
            this.emitWater(layers.water, x, y, z, sample, topAt, skyAt);
            continue;
          }

          const block = BLOCK_BY_ID[id];
          if (!block) continue;

          if (block.opaque
            && sampleOpaque(x + 1, y, z) && sampleOpaque(x - 1, y, z)
            && sampleOpaque(x, y + 1, z) && sampleOpaque(x, y - 1, z)
            && sampleOpaque(x, y, z + 1) && sampleOpaque(x, y, z - 1)) {
            continue;
          }

          const templates = repo.facesFor(id);
          if (!templates.length) continue;
          const layer = layers[block.cutout ? 'cutout' : 'solid'];
          const top = topAt(x, z);

          for (const template of templates) {
            const color = this.tintColor(template.tint);
            if (template.cull) {
              const [nx, ny, nz] = template.cull;
              const neighbor = sample(x + nx, y + ny, z + nz);
              if (isOpaque(neighbor)) continue;
              if (block.cullSame && neighbor === id) continue;
            }

            const p = template.positions;
            const corners: Point3[] = [
              [x + p[0], y + p[1], z + p[2]],
              [x + p[3], y + p[4], z + p[5]],
              [x + p[6], y + p[7], z + p[8]],
              [x + p[9], y + p[10], z + p[11]],
            ];
            const uvs: Point2[] = [
              [template.uvs[0], template.uvs[1]],
              [template.uvs[2], template.uvs[3]],
              [template.uvs[4], template.uvs[5]],
              [template.uvs[6], template.uvs[7]],
            ];

            const n = template.normal;
            const ao = [1, 1, 1, 1];
            const suns = [0, 0, 0, 0];

            if (template.ao) {
              const na = Math.abs(n[0]) > 0.5 ? 0 : Math.abs(n[1]) > 0.5 ? 1 : 2;
              const t1 = (na + 1) % 3;
              const t2 = (na + 2) % 3;
              const nd: Point3 = [0, 0, 0];
              nd[na] = Math.sign(n[na]) || 1;

              for (let vi = 0; vi < 4; vi += 1) {
                const local: Point3 = [p[vi * 3], p[vi * 3 + 1], p[vi * 3 + 2]];
                const signs: Point3 = [0, 0, 0];
                signs[t1] = local[t1] > 0.5 ? 1 : -1;
                signs[t2] = local[t2] > 0.5 ? 1 : -1;

                const o1: Point3 = [nd[0], nd[1], nd[2]];
                o1[t1] += signs[t1];
                const o2: Point3 = [nd[0], nd[1], nd[2]];
                o2[t2] += signs[t2];
                const oc: Point3 = [nd[0], nd[1], nd[2]];
                oc[t1] += signs[t1];
                oc[t2] += signs[t2];

                const s1 = sampleOpaque(x + o1[0], y + o1[1], z + o1[2]);
                const s2 = sampleOpaque(x + o2[0], y + o2[1], z + o2[2]);
                const corner = sampleOpaque(x + oc[0], y + oc[1], z + oc[2]);
                const occlusion = s1 && s2 ? 3 : s1 + s2 + corner;
                ao[vi] = AO_LEVELS[occlusion];
                suns[vi] = skyAt(top, y + local[1]);
              }
            } else {
              const sky = skyAt(top, y + 0.5);
              suns[0] = sky;
              suns[1] = sky;
              suns[2] = sky;
              suns[3] = sky;
            }

            pushQuad(layer, corners, n as Point3, uvs, color, template.shade, suns, ao);
          }
        }
      }
    }

    return {
      solid: this.finishLayer(layers.solid),
      cutout: this.finishLayer(layers.cutout),
      water: this.finishLayer(layers.water),
    };
  }

  emitWater(
    layer: Layer,
    x: number,
    y: number,
    z: number,
    sample: (lx: number, ly: number, lz: number) => number,
    topAt: (x: number, z: number) => number,
    skyAt: (top: number, worldY: number) => number,
  ): void {
    const above = sample(x, y + 1, z);
    const topY = above === ID.water ? 1 : 0.9;
    const top = topAt(x, z);
    const color = this.waterColor;
    const rect = this.atlas.rect('block/water_still');
    const uvs: Point2[] = [
      [rect.u0, rect.v0], [rect.u1, rect.v0], [rect.u1, rect.v1], [rect.u0, rect.v1],
    ];
    const skyBottom = skyAt(top, y);
    const skyTop = skyAt(top, y + topY);
    const suns = [skyBottom, skyBottom, skyTop, skyTop];
    const ao = [1, 1, 1, 1];

    if (above !== ID.water) {
      pushQuad(
        layer,
        [[x, y + topY, z], [x, y + topY, z + 1], [x + 1, y + topY, z + 1], [x + 1, y + topY, z]],
        [0, 1, 0], uvs, color, 1, [skyTop, skyTop, skyTop, skyTop], ao,
      );
    }
    if (!isOpaque(sample(x, y - 1, z)) && sample(x, y - 1, z) !== ID.water) {
      pushQuad(
        layer,
        [[x, y, z], [x + 1, y, z], [x + 1, y, z + 1], [x, y, z + 1]],
        [0, -1, 0], uvs, color, 0.62, [skyBottom, skyBottom, skyBottom, skyBottom], ao,
      );
    }

    const sides: Array<{ n: Point3; a: Point3; b: Point3; c: Point3; d: Point3 }> = [
      {
        n: [0, 0, -1],
        a: [x, y + topY, z],
        b: [x, y, z],
        c: [x + 1, y, z],
        d: [x + 1, y + topY, z],
      },
      {
        n: [0, 0, 1],
        a: [x, y + topY, z + 1],
        b: [x + 1, y + topY, z + 1],
        c: [x + 1, y, z + 1],
        d: [x, y, z + 1],
      },
      {
        n: [-1, 0, 0],
        a: [x, y + topY, z + 1],
        b: [x, y + topY, z],
        c: [x, y, z],
        d: [x, y, z + 1],
      },
      {
        n: [1, 0, 0],
        a: [x + 1, y + topY, z],
        b: [x + 1, y + topY, z + 1],
        c: [x + 1, y, z + 1],
        d: [x + 1, y, z],
      },
    ];
    for (const side of sides) {
      const neighbor = sample(x + side.n[0], y, z + side.n[2]);
      if (neighbor === ID.water || isOpaque(neighbor)) continue;
      pushQuad(layer, [side.a, side.b, side.c, side.d], side.n, uvs, color, 0.78, suns, ao);
    }
  }

  createLayer(): Layer {
    return {
      positions: [], normals: [], uvs: [], colors: [], indices: [],
    };
  }

  finishLayer(layer: Layer): THREE.BufferGeometry | null {
    if (!layer.indices.length) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(layer.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(layer.normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(layer.uvs, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(layer.colors, 3));
    geometry.setIndex(layer.indices);
    geometry.computeBoundingSphere();
    return geometry;
  }
}

export type { FaceTemplate };
