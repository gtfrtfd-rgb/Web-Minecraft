// Owns chunk meshes and rebuilds dirty chunks. With a mesh dispatcher the
// heavy geometry work runs in workers; without one it falls back to meshing
// synchronously within a per-frame budget.

import * as THREE from 'three';
import { chunkKey } from '../world/chunk.ts';
import { geometryFromData } from './mesher.ts';
import type { ChunkMesher } from './mesher.ts';
import type { TextureAtlas } from './atlas.ts';
import type { World } from '../world/world.ts';
import type { ChunkGeometryData, ChunkMeshInput } from './mesherCore.ts';

interface ChunkGroup {
  solid?: THREE.Mesh;
  cutout?: THREE.Mesh;
  water?: THREE.Mesh;
}

export interface MeshDispatcher {
  readonly workerCount?: number;
  mesh(input: ChunkMeshInput): Promise<ChunkGeometryData>;
}

interface DirtyEntry {
  key: string;
  cx: number;
  cz: number;
  dist: number;
}

export class ChunkRenderer {
  readonly scene: THREE.Scene;
  readonly world: World;
  readonly mesher: ChunkMesher;
  readonly atlas: TextureAtlas;
  readonly meshes: Map<string, ChunkGroup>;
  readonly dirty: Set<string>;
  readonly dispatcher: MeshDispatcher | null;
  light: number;
  readonly solidMaterial: THREE.MeshBasicMaterial;
  readonly cutoutMaterial: THREE.MeshBasicMaterial;
  readonly waterMaterial: THREE.MeshBasicMaterial;
  readonly dayLightUniform: { value: number };
  readonly torchColorUniform: { value: THREE.Color };
  private readonly versions: Map<string, number>;
  private readonly inFlight: Map<string, number>;

  constructor(
    scene: THREE.Scene,
    world: World,
    mesher: ChunkMesher,
    atlas: TextureAtlas,
    dispatcher: MeshDispatcher | null = null,
  ) {
    this.scene = scene;
    this.world = world;
    this.mesher = mesher;
    this.atlas = atlas;
    this.dispatcher = dispatcher;
    this.meshes = new Map();
    this.dirty = new Set();
    this.versions = new Map();
    this.inFlight = new Map();
    this.light = 1;
    this.dayLightUniform = { value: this.light };
    // Linear RGB: a warm torch glow that keeps block textures readable.
    this.torchColorUniform = { value: new THREE.Color().setRGB(1.0, 0.76, 0.46) };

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
    this.patchMaterial(this.solidMaterial);
    this.patchMaterial(this.cutoutMaterial);
    this.patchMaterial(this.waterMaterial);
  }

  // Greedy quads repeat one atlas tile across several blocks. The shader wraps
  // tile-local UVs inside the per-vertex atlas rect instead of stretching it.
  // Vertex color holds only block tint; the vec2 `light` attribute separates
  // sky light (scaled by day/night) from warm block light (constant).
  private patchMaterial(material: THREE.MeshBasicMaterial): void {
    const dayLight = this.dayLightUniform;
    const torchColor = this.torchColorUniform;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uDayLight = dayLight;
      shader.uniforms.uTorchColor = torchColor;
      shader.vertexShader = `attribute vec4 atlasRect;
attribute vec2 light;
varying vec4 vAtlasRect;
varying vec2 vLight;
${shader.vertexShader}`;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <uv_vertex>',
        'vAtlasRect = atlasRect;\nvLight = light;\n#include <uv_vertex>',
      );
      shader.fragmentShader = `uniform float uDayLight;
uniform vec3 uTorchColor;
varying vec4 vAtlasRect;
varying vec2 vLight;
${shader.fragmentShader}`;
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec2 atlasUv = mix(vAtlasRect.xy, vAtlasRect.zw, fract(vMapUv));
          vec4 sampledDiffuseColor = texture2D( map, atlasUv );
          diffuseColor *= sampledDiffuseColor;
        #endif`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float skyLight = uDayLight * vLight.x;
        float torchWeight = 1.0 - clamp(skyLight, 0.0, 1.0);
        diffuseColor.rgb *= skyLight + uTorchColor * vLight.y * torchWeight;`,
      );
    };
    material.customProgramCacheKey = () => 'atlas-tile-repeat';
  }

  private version(key: string): number {
    return this.versions.get(key) ?? 0;
  }

  private bump(key: string): number {
    const next = this.version(key) + 1;
    this.versions.set(key, next);
    return next;
  }

  request(cx: number, cz: number): void {
    const key = chunkKey(cx, cz);
    this.bump(key);
    this.dirty.add(key);
  }

  requestWithNeighbors(cx: number, cz: number): void {
    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dx = -1; dx <= 1; dx += 1) this.request(cx + dx, cz + dz);
    }
  }

  private removeMeshes(cx: number, cz: number): void {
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

  private attach(cx: number, cz: number, data: ChunkGeometryData): void {
    const key = chunkKey(cx, cz);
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
    add('solid', geometryFromData(data.solid), this.solidMaterial, 0);
    add('cutout', geometryFromData(data.cutout), this.cutoutMaterial, 1);
    add('water', geometryFromData(data.water), this.waterMaterial, 2);
    this.meshes.set(key, group);
  }

  // Synchronous rebuild, used as a fallback and by tooling.
  buildNow(cx: number, cz: number): void {
    const key = chunkKey(cx, cz);
    this.bump(key);
    this.inFlight.delete(key);
    this.dirty.delete(key);
    const chunk = this.world.getChunk(cx, cz);
    if (!chunk) return;
    const data = this.mesher.buildData(chunk);
    this.removeMeshes(cx, cz);
    this.attach(cx, cz, data);
  }

  // Awaited rebuild through the dispatcher; falls back to synchronous meshing
  // when workers are absent or a worker call fails.
  async buildAsync(cx: number, cz: number): Promise<void> {
    const dispatcher = this.dispatcher;
    if (!dispatcher) {
      this.buildNow(cx, cz);
      return;
    }
    const key = chunkKey(cx, cz);
    const version = this.bump(key);
    this.dirty.delete(key);
    const chunk = this.world.getChunk(cx, cz);
    if (!chunk) return;
    this.inFlight.set(key, version);
    try {
      const data = await dispatcher.mesh(this.mesher.snapshot(chunk));
      if (this.version(key) !== version || !this.world.getChunk(cx, cz)) return;
      this.removeMeshes(cx, cz);
      this.attach(cx, cz, data);
    } catch (error) {
      if (this.version(key) !== version) return;
      console.warn('Chunk mesh worker failed, rebuilding on main thread', error);
      const current = this.world.getChunk(cx, cz);
      if (!current) return;
      const data = this.mesher.buildData(current);
      this.removeMeshes(cx, cz);
      this.attach(cx, cz, data);
    } finally {
      if (this.inFlight.get(key) === version) this.inFlight.delete(key);
    }
  }

  dispose(cx: number, cz: number): void {
    const key = chunkKey(cx, cz);
    this.bump(key);
    this.dirty.delete(key);
    this.removeMeshes(cx, cz);
  }

  private schedule(cx: number, cz: number): void {
    const dispatcher = this.dispatcher;
    if (!dispatcher) return;
    const key = chunkKey(cx, cz);
    const chunk = this.world.getChunk(cx, cz);
    if (!chunk) {
      this.dirty.delete(key);
      return;
    }
    const version = this.bump(key);
    this.dirty.delete(key);
    this.inFlight.set(key, version);
    void (async () => {
      try {
        const data = await dispatcher.mesh(this.mesher.snapshot(chunk));
        if (this.version(key) !== version || !this.world.getChunk(cx, cz)) return;
        this.removeMeshes(cx, cz);
        this.attach(cx, cz, data);
      } catch (error) {
        if (this.version(key) !== version) return;
        console.warn('Chunk mesh worker failed, rebuilding on main thread', error);
        const current = this.world.getChunk(cx, cz);
        if (!current) return;
        const data = this.mesher.buildData(current);
        this.removeMeshes(cx, cz);
        this.attach(cx, cz, data);
      } finally {
        if (this.inFlight.get(key) === version) this.inFlight.delete(key);
      }
    })();
  }

  process(centerX: number, centerZ: number, budgetMs = 6): number {
    if (!this.dirty.size) return 0;
    const entries: DirtyEntry[] = [];
    for (const key of this.dirty) {
      const comma = key.indexOf(',');
      const cx = Number(key.slice(0, comma));
      const cz = Number(key.slice(comma + 1));
      entries.push({ key, cx, cz, dist: (cx - centerX) ** 2 + (cz - centerZ) ** 2 });
    }
    entries.sort((a, b) => a.dist - b.dist);

    if (this.dispatcher) {
      const capacity = Math.max(1, this.dispatcher.workerCount ?? 1);
      let scheduled = 0;
      for (const entry of entries) {
        if (this.inFlight.size >= capacity) break;
        if (this.inFlight.has(entry.key)) continue;
        if (!this.world.hasChunk(entry.cx, entry.cz)) {
          this.dirty.delete(entry.key);
          continue;
        }
        this.schedule(entry.cx, entry.cz);
        scheduled += 1;
      }
      return scheduled;
    }

    const start = performance.now();
    let built = 0;
    for (const entry of entries) {
      if (performance.now() - start > budgetMs) break;
      this.buildNow(entry.cx, entry.cz);
      built += 1;
    }
    return built;
  }

  setLight(light: number): void {
    this.light = light;
    this.dayLightUniform.value = light;
  }

  disposeAll(): void {
    for (const key of this.meshes.keys()) {
      const comma = key.indexOf(',');
      const cx = Number(key.slice(0, comma));
      const cz = Number(key.slice(comma + 1));
      this.removeMeshes(cx, cz);
    }
    for (const key of this.inFlight.keys()) this.bump(key);
    this.inFlight.clear();
    this.dirty.clear();
  }

  count(): number {
    return this.meshes.size;
  }

  pendingCount(): number {
    return this.inFlight.size;
  }
}
