// Owns chunk meshes and rebuilds dirty chunks within a per-frame budget.

import * as THREE from 'three';
import { chunkKey } from '../world/chunk.ts';
import type { TextureAtlas } from './atlas.ts';
import type { ChunkMesher } from './mesher.ts';
import type { World } from '../world/world.ts';

interface ChunkGroup {
  solid?: THREE.Mesh;
  cutout?: THREE.Mesh;
  water?: THREE.Mesh;
}

export class ChunkRenderer {
  readonly scene: THREE.Scene;
  readonly world: World;
  readonly mesher: ChunkMesher;
  readonly atlas: TextureAtlas;
  readonly meshes: Map<string, ChunkGroup>;
  readonly dirty: Set<string>;
  light: number;
  readonly solidMaterial: THREE.MeshBasicMaterial;
  readonly cutoutMaterial: THREE.MeshBasicMaterial;
  readonly waterMaterial: THREE.MeshBasicMaterial;

  constructor(scene: THREE.Scene, world: World, mesher: ChunkMesher, atlas: TextureAtlas) {
    this.scene = scene;
    this.world = world;
    this.mesher = mesher;
    this.atlas = atlas;
    this.meshes = new Map();
    this.dirty = new Set();
    this.light = 1;

    this.solidMaterial = new THREE.MeshBasicMaterial({
      map: atlas.texture,
      vertexColors: true,
      fog: true,
    });
    this.cutoutMaterial = new THREE.MeshBasicMaterial({
      map: atlas.texture,
      vertexColors: true,
      fog: true,
      alphaTest: 0.5,
      side: THREE.FrontSide,
    });
    this.waterMaterial = new THREE.MeshBasicMaterial({
      map: atlas.texture,
      vertexColors: true,
      fog: true,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
  }

  request(cx: number, cz: number): void {
    this.dirty.add(chunkKey(cx, cz));
  }

  requestWithNeighbors(cx: number, cz: number): void {
    this.request(cx, cz);
    this.request(cx + 1, cz);
    this.request(cx - 1, cz);
    this.request(cx, cz + 1);
    this.request(cx, cz - 1);
  }

  buildNow(cx: number, cz: number): void {
    const key = chunkKey(cx, cz);
    const chunk = this.world.getChunk(cx, cz);
    if (!chunk) {
      this.dirty.delete(key);
      return;
    }

    this.dispose(cx, cz);
    const geometries = this.mesher.build(chunk);
    const group: ChunkGroup = {};
    const add = (
      name: keyof ChunkGroup,
      geometry: THREE.BufferGeometry | null,
      material: THREE.Material,
      order: number,
    ): void => {
      if (!geometry) return;
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(cx * 16, 0, cz * 16);
      mesh.renderOrder = order;
      mesh.updateMatrix();
      mesh.matrixAutoUpdate = false;
      this.scene.add(mesh);
      group[name] = mesh;
    };
    add('solid', geometries.solid, this.solidMaterial, 0);
    add('cutout', geometries.cutout, this.cutoutMaterial, 1);
    add('water', geometries.water, this.waterMaterial, 2);
    this.meshes.set(key, group);
    this.dirty.delete(key);
  }

  dispose(cx: number, cz: number): void {
    const key = chunkKey(cx, cz);
    const group = this.meshes.get(key);
    if (!group) return;
    for (const mesh of Object.values(group)) {
      if (!mesh) continue;
      this.scene.remove(mesh);
      mesh.geometry.dispose();
    }
    this.meshes.delete(key);
  }

  process(centerX: number, centerZ: number, budgetMs = 6): number {
    if (!this.dirty.size) return 0;
    const list = [...this.dirty];
    list.sort((a, b) => {
      const [ax, az] = a.split(',').map(Number);
      const [bx, bz] = b.split(',').map(Number);
      const da = (ax - centerX) ** 2 + (az - centerZ) ** 2;
      const db = (bx - centerX) ** 2 + (bz - centerZ) ** 2;
      return da - db;
    });
    const start = performance.now();
    let built = 0;
    for (const key of list) {
      if (performance.now() - start > budgetMs) break;
      const [cx, cz] = key.split(',').map(Number);
      this.buildNow(cx, cz);
      built += 1;
    }
    return built;
  }

  setLight(light: number): void {
    this.light = light;
    this.solidMaterial.color.setScalar(light);
    this.cutoutMaterial.color.setScalar(light);
    this.waterMaterial.color.setScalar(light);
  }

  disposeAll(): void {
    for (const key of [...this.meshes.keys()]) {
      const [cx, cz] = key.split(',').map(Number);
      this.dispose(cx, cz);
    }
  }

  count(): number {
    return this.meshes.size;
  }
}
