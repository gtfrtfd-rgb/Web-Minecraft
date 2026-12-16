// Main-thread adapter around the pure chunk mesher: snapshots chunks, turns
// plain geometry buffers into three.js BufferGeometry and keeps the table
// that is shared with mesh workers.

import * as THREE from 'three';
import type { ModelRepository } from './models.ts';
import type { TextureAtlas } from './atlas.ts';
import type { World } from '../world/world.ts';
import type { Chunk } from '../world/chunk.ts';
import {
  buildChunkGeometry,
  compileRenderTable,
  createRenderTable,
  packChunkBlocks,
  packChunkLight,
} from './mesherCore.ts';
import type {
  ChunkGeometryData,
  ChunkMeshInput,
  CompiledRenderTable,
  GeometryData,
  RenderTable,
} from './mesherCore.ts';

export interface ChunkGeometry {
  solid: THREE.BufferGeometry | null;
  cutout: THREE.BufferGeometry | null;
  water: THREE.BufferGeometry | null;
}

export function geometryFromData(data: GeometryData | null): THREE.BufferGeometry | null {
  if (!data) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2));
  geometry.setAttribute('atlasRect', new THREE.BufferAttribute(data.rect, 4));
  geometry.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
  geometry.setAttribute('light', new THREE.BufferAttribute(data.lights, 2));
  geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

export class ChunkMesher {
  readonly world: World;
  readonly repository: ModelRepository;
  readonly atlas: TextureAtlas;
  readonly table: RenderTable;
  readonly compiled: CompiledRenderTable;

  constructor(world: World, repository: ModelRepository, atlas: TextureAtlas) {
    this.world = world;
    this.repository = repository;
    this.atlas = atlas;
    this.table = createRenderTable(repository.faces, atlas.rect('block/water_still'));
    this.compiled = compileRenderTable(this.table);
  }

  // Packs the chunk plus the one-block border of each loaded neighbor.
  snapshot(chunk: Chunk): ChunkMeshInput {
    const { cx, cz } = chunk;
    const blocks = packChunkBlocks(
      chunk.data,
      (dx, dz) => this.world.getChunk(cx + dx, cz + dz)?.data ?? null,
    );
    const centerLight = this.world.getChunkLight(cx, cz) ?? new Uint8Array(chunk.data.length);
    const light = packChunkLight(
      centerLight,
      (dx, dz) => {
        const neighbor = this.world.getChunk(cx + dx, cz + dz);
        return neighbor ? this.world.getChunkLight(neighbor.cx, neighbor.cz) : null;
      },
    );
    return { ...blocks, light };
  }

  buildData(chunk: Chunk): ChunkGeometryData {
    return buildChunkGeometry(this.snapshot(chunk), this.compiled);
  }

  build(chunk: Chunk): ChunkGeometry {
    return this.toGeometry(this.buildData(chunk));
  }

  toGeometry(data: ChunkGeometryData): ChunkGeometry {
    return {
      solid: geometryFromData(data.solid),
      cutout: geometryFromData(data.cutout),
      water: geometryFromData(data.water),
    };
  }
}

export type { ChunkGeometryData, ChunkMeshInput, FaceTemplate, RenderTable } from './mesherCore.ts';
