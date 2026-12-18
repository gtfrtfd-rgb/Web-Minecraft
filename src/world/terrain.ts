// Terrain generation: height field, biomes, ores, trees and plants.

import { AIR, ID } from './blocks.ts';
import { CHUNK_SIZE, WORLD_HEIGHT, chunkKey } from './chunk.ts';
import { clamp, fbm2, hash2i, mulberry32, smoothstep } from '../util/noise.ts';

export const SEA_LEVEL = 46;
const BEDROCK_LEVEL = 0;
const MIN_TREE_DISTANCE = 4;

export type Biome = 'mountain' | 'desert' | 'plains' | 'snow' | 'forest';
export type TreeType = 'oak' | 'birch' | 'spruce';

export interface Tree {
  cx: number;
  cz: number;
  index: number;
  x: number;
  y: number;
  z: number;
  type: TreeType;
  trunk: number;
  seed: number;
}

export interface ColumnProfile {
  height: number;
  biome: Biome;
  surface: number;
  filler: number;
  fillerDepth: number;
  beach: boolean;
  desert: boolean;
  snow: boolean;
  mountain: boolean;
}

interface ChunkLike {
  cx: number;
  cz: number;
  generated?: boolean;
  get(x: number, y: number, z: number): number;
  set(x: number, y: number, z: number, id: number): boolean;
}

const LEAF_IDS = new Set([ID.oak_leaves, ID.birch_leaves, ID.spruce_leaves]);
const TREE_CACHE_LIMIT = 4096;

function rememberTrees(cache: Map<string, Tree[]>, key: string, value: Tree[]): void {
  if (!cache.has(key) && cache.size >= TREE_CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

function isEarlierTree(a: Tree, b: Tree): boolean {
  if (a.cx !== b.cx) return a.cx < b.cx;
  if (a.cz !== b.cz) return a.cz < b.cz;
  return a.index < b.index;
}

export class Terrain {
  readonly seed: number;
  readonly treeCache: Map<string, Tree[]>;
  readonly rawTreeCache: Map<string, Tree[]>;
  readonly siteTreeCache: Map<string, Tree[]>;

  constructor(seed: number) {
    this.seed = seed | 0;
    this.treeCache = new Map();
    this.rawTreeCache = new Map();
    this.siteTreeCache = new Map();
  }

  height(x: number, z: number): number {
    const sx = this.seed;
    const continent = fbm2(x * 0.0024, z * 0.0024, 4, sx + 11);
    const hills = fbm2(x * 0.013, z * 0.013, 3, sx + 71);
    const mountainMask = smoothstep(0.18, 0.72, fbm2(x * 0.0032, z * 0.0032, 3, sx + 303));
    const ridge = 1 - Math.abs(fbm2(x * 0.006, z * 0.006, 2, sx + 911));
    const h = 48 + continent * 15 + hills * 4.5 + mountainMask * (14 + ridge * 26);
    return clamp(Math.round(h), 5, WORLD_HEIGHT - 18);
  }

  temperature(x: number, z: number): number {
    return fbm2(x * 0.0021 + 400, z * 0.0021 + 400, 2, this.seed + 404);
  }

  moisture(x: number, z: number): number {
    return fbm2(x * 0.0019 - 700, z * 0.0019 - 700, 2, this.seed + 707);
  }

  forestDensity(x: number, z: number): number {
    return fbm2(x * 0.02 + 120, z * 0.02 + 120, 2, this.seed + 1201);
  }

  biomeAt(x: number, z: number, h: number = this.height(x, z)): Biome {
    if (h > 96) return 'mountain';
    if (h <= SEA_LEVEL + 2) return this.temperature(x, z) > 0.3 ? 'desert' : 'plains';
    const temp = this.temperature(x, z);
    const moisture = this.moisture(x, z);
    if (temp > 0.28 && moisture < 0.18) return 'desert';
    if (temp < -0.26) return 'snow';
    if (moisture > 0.04 || this.forestDensity(x, z) > 0.22) return 'forest';
    return 'plains';
  }

  generate(chunk: ChunkLike): void {
    const baseX = chunk.cx * CHUNK_SIZE;
    const baseZ = chunk.cz * CHUNK_SIZE;
    const heights = new Int16Array(CHUNK_SIZE * CHUNK_SIZE);

    for (let z = 0; z < CHUNK_SIZE; z += 1) {
      for (let x = 0; x < CHUNK_SIZE; x += 1) {
        const wx = baseX + x;
        const wz = baseZ + z;
        const profile = this.columnProfile(wx, wz);
        heights[z * CHUNK_SIZE + x] = profile.height;
        this.fillColumn(chunk, x, z, wx, wz, profile);
      }
    }

    this.generateOres(chunk, heights);
    this.generateTrees(chunk);
    this.generatePlants(chunk, heights);
    chunk.generated = true;
  }

  // Surface type for a world column, ignoring what has been built or grown on it.
  // Single source of truth for both meshing-time queries (tree placement) and fillColumn.
  columnProfile(wx: number, wz: number): ColumnProfile {
    const height = this.height(wx, wz);
    const biome = this.biomeAt(wx, wz, height);
    const top = height;
    const beach = height <= SEA_LEVEL + 2 && height >= SEA_LEVEL - 2;
    const desert = biome === 'desert';
    const snow = biome === 'snow';
    const mountain = biome === 'mountain';

    let surface = ID.grass_block;
    let filler = ID.dirt;
    let fillerDepth = 3;
    if (desert || beach) {
      surface = ID.sand;
      filler = desert ? ID.sandstone : ID.sand;
      fillerDepth = desert ? 4 : 2;
    } else if (snow) {
      surface = ID.snow_block;
      filler = ID.dirt;
    } else if (mountain) {
      surface = ID.stone;
      filler = ID.stone;
      if (height > 108) surface = ID.snow_block;
    }

    // Low grassy columns next to water become sandy shores.
    if (!mountain && !desert && !snow && top <= SEA_LEVEL + 2) {
      const shore = this.height(wx + 1, wz) <= SEA_LEVEL
        || this.height(wx - 1, wz) <= SEA_LEVEL
        || this.height(wx, wz + 1) <= SEA_LEVEL
        || this.height(wx, wz - 1) <= SEA_LEVEL;
      if (shore) surface = ID.sand;
    }

    return { height, biome, surface, filler, fillerDepth, beach, desert, snow, mountain };
  }

  surfaceAt(wx: number, wz: number): number {
    return this.columnProfile(wx, wz).surface;
  }

  fillColumn(
    chunk: ChunkLike, x: number, z: number, wx: number, wz: number, profile: ColumnProfile,
  ): void {
    const { height: top, surface, filler, fillerDepth } = profile;

    for (let y = 0; y <= top; y += 1) {
      let id = ID.stone;
      if (y === BEDROCK_LEVEL) {
        id = ID.bedrock;
      } else if (y === BEDROCK_LEVEL + 1 && hash2i(wx, wz * 3 + y, this.seed + 5) < 0.5) {
        id = ID.bedrock;
      } else if (y > top - 1 - fillerDepth) {
        id = y === top ? surface : filler;
      } else if (y < 26) {
        id = hash2i(wx, wz * 5 + y, this.seed + 31) < 0.65 ? ID.deepslate : ID.stone;
      }
      chunk.set(x, y, z, id);
    }

    for (let y = top + 1; y <= SEA_LEVEL; y += 1) {
      chunk.set(x, y, z, ID.water);
    }
  }

  generateOres(chunk: ChunkLike, _heights: Int16Array): void {
    const rand = mulberry32(this.seed ^ Math.imul(chunk.cx, 73856093) ^ Math.imul(chunk.cz, 19349663));
    const veins: Array<[number, number, number, number, number]> = [
      [ID.coal_ore, 10, 6, 72, 8],
      [ID.iron_ore, 8, 4, 56, 6],
      [ID.copper_ore, 6, 8, 48, 6],
      [ID.gold_ore, 3, 2, 32, 5],
      [ID.redstone_ore, 4, 1, 20, 5],
      [ID.lapis_ore, 2, 1, 30, 5],
      [ID.diamond_ore, 2, 1, 16, 4],
      [ID.emerald_ore, 1, 4, 40, 3],
    ];

    for (const [id, count, minY, maxY, size] of veins) {
      for (let n = 0; n < count; n += 1) {
        let x = Math.floor(rand() * CHUNK_SIZE);
        let z = Math.floor(rand() * CHUNK_SIZE);
        let y = minY + Math.floor(rand() * (maxY - minY));
        for (let step = 0; step < size; step += 1) {
          if (x >= 0 && x < CHUNK_SIZE && z >= 0 && z < CHUNK_SIZE && y > 1) {
            const current = chunk.get(x, y, z);
            if (current === ID.stone || current === ID.deepslate) chunk.set(x, y, z, id);
          }
          x += Math.floor(rand() * 3) - 1;
          z += Math.floor(rand() * 3) - 1;
          y += Math.floor(rand() * 3) - 1;
        }
      }
    }
  }

  generateTrees(chunk: ChunkLike): void {
    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const sourceCx = chunk.cx + dx;
        const sourceCz = chunk.cz + dz;
        for (const tree of this.treesInChunk(sourceCx, sourceCz)) {
          this.writeTree(chunk, tree);
        }
      }
    }
  }

  // Candidate trees from the per-chunk noise roll, before surface and spacing checks.
  // Pure function of (seed, cx, cz), so every caller sees the same list.
  rawTreesInChunk(cx: number, cz: number): Tree[] {
    const key = chunkKey(cx, cz);
    const cached = this.rawTreeCache.get(key);
    if (cached) return cached;
    const rand = mulberry32(this.seed ^ Math.imul(cx + 9137, 73856093) ^ Math.imul(cz + 4241, 19349663));
    const centerX = cx * CHUNK_SIZE + 8;
    const centerZ = cz * CHUNK_SIZE + 8;
    const biome = this.biomeAt(centerX, centerZ);
    const trees: Tree[] = [];

    let attempts = 1;
    if (biome === 'forest') attempts = 4 + Math.floor(rand() * 4);
    else if (biome === 'plains') attempts = rand() < 0.55 ? 1 : 0;
    else if (biome === 'snow') attempts = 2 + Math.floor(rand() * 3);
    else if (biome === 'mountain') attempts = rand() < 0.2 ? 1 : 0;
    if (biome === 'desert') attempts = 0;

    for (let i = 0; i < attempts; i += 1) {
      const wx = cx * CHUNK_SIZE + Math.floor(rand() * CHUNK_SIZE);
      const wz = cz * CHUNK_SIZE + Math.floor(rand() * CHUNK_SIZE);
      const h = this.height(wx, wz);
      if (h <= SEA_LEVEL + 1) continue;
      const localBiome = this.biomeAt(wx, wz, h);
      if (localBiome === 'desert' || localBiome === 'mountain') continue;
      let type: TreeType = localBiome === 'snow' ? 'spruce' : 'oak';
      if (localBiome === 'forest') {
        // Spruce is a snow-biome tree; forests keep oak and birch only.
        type = rand() < 0.62 ? 'oak' : 'birch';
      } else if (localBiome === 'plains') {
        type = rand() < 0.8 ? 'oak' : 'birch';
      }
      let trunk = 4 + Math.floor(rand() * 3);
      if (type === 'birch') trunk = 5 + Math.floor(rand() * 3);
      if (type === 'spruce') trunk = 6 + Math.floor(rand() * 4);
      trees.push({
        cx, cz, index: i, x: wx, y: h + 1, z: wz, type, trunk, seed: (rand() * 0xffffffff) | 0,
      });
    }

    rememberTrees(this.rawTreeCache, key, trees);
    return trees;
  }

  // Raw candidates that can actually grow a tree, after the surface check.
  // Spacing checks ignore candidates rejected here instead of letting a
  // "ghost" tree on sand or water block a valid neighbour.
  siteTreesInChunk(cx: number, cz: number): Tree[] {
    const key = chunkKey(cx, cz);
    const cached = this.siteTreeCache.get(key);
    if (cached) return cached;
    const valid: Tree[] = [];
    for (const tree of this.rawTreesInChunk(cx, cz)) {
      const surface = this.surfaceAt(tree.x, tree.z);
      if (surface === ID.grass_block || surface === ID.snow_block) valid.push(tree);
    }
    rememberTrees(this.siteTreeCache, key, valid);
    return valid;
  }

  treesInChunk(cx: number, cz: number): Tree[] {
    const key = chunkKey(cx, cz);
    const cached = this.treeCache.get(key);
    if (cached) return cached;
    const kept: Tree[] = [];
    for (const tree of this.siteTreesInChunk(cx, cz)) {
      let blocked = false;
      for (let dz = -1; dz <= 1 && !blocked; dz += 1) {
        for (let dx = -1; dx <= 1 && !blocked; dx += 1) {
          const neighbors = this.siteTreesInChunk(cx + dx, cz + dz);
          for (const other of neighbors) {
            if (!isEarlierTree(other, tree)) continue;
            const ox = other.x - tree.x;
            const oz = other.z - tree.z;
            if (ox * ox + oz * oz < MIN_TREE_DISTANCE * MIN_TREE_DISTANCE) {
              blocked = true;
              break;
            }
          }
        }
      }
      if (!blocked) kept.push(tree);
    }
    rememberTrees(this.treeCache, key, kept);
    return kept;
  }

  writeTree(chunk: ChunkLike, tree: Pick<Tree, 'x' | 'y' | 'z' | 'type' | 'trunk' | 'seed'>): void {
    const rand = mulberry32(tree.seed);
    const baseLocalX = tree.x - chunk.cx * CHUNK_SIZE;
    const baseLocalZ = tree.z - chunk.cz * CHUNK_SIZE;
    const trunkId = tree.type === 'oak' ? ID.oak_log : tree.type === 'birch' ? ID.birch_log : ID.spruce_log;
    const leafId = tree.type === 'oak' ? ID.oak_leaves : tree.type === 'birch' ? ID.birch_leaves : ID.spruce_leaves;
    const top = tree.y + tree.trunk - 1;

    for (let i = 0; i < tree.trunk; i += 1) {
      this.setWorldBlock(chunk, tree.x, tree.y + i, tree.z, trunkId, true);
    }

    const setLeaf = (lx: number, ly: number, lz: number): void => {
      if (ly < 0 || ly >= WORLD_HEIGHT) return;
      if (lx < 0 || lx > 15 || lz < 0 || lz > 15) return;
      const current = chunk.get(lx, ly, lz);
      if (current === AIR || LEAF_IDS.has(current)) chunk.set(lx, ly, lz, leafId);
    };

    if (tree.type === 'spruce') {
      for (let layer = 0; layer <= 6; layer += 1) {
        const ly = top - layer + 1;
        if (ly < tree.y + 2) continue;
        const radius = layer === 0 ? 0 : layer <= 2 ? 1 : layer <= 4 ? 2 : 3;
        for (let dz = -radius; dz <= radius; dz += 1) {
          for (let dx = -radius; dx <= radius; dx += 1) {
            if (radius > 1 && Math.abs(dx) === radius && Math.abs(dz) === radius) continue;
            if (radius > 0 && Math.abs(dx) === radius && rand() < 0.35) continue;
            setLeaf(baseLocalX + dx, ly, baseLocalZ + dz);
          }
        }
      }
      setLeaf(baseLocalX, top + 1, baseLocalZ);
    } else {
      const radius = 2;
      for (let dy = -2; dy <= 1; dy += 1) {
        const ly = top + dy;
        const r = dy === 1 ? 1 : radius;
        for (let dz = -r; dz <= r; dz += 1) {
          for (let dx = -r; dx <= r; dx += 1) {
            if (dx === 0 && dz === 0) continue;
            if (Math.abs(dx) === r && Math.abs(dz) === r) {
              if (rand() < 0.45) continue;
            }
            setLeaf(baseLocalX + dx, ly, baseLocalZ + dz);
          }
        }
      }
      setLeaf(baseLocalX, top + 2, baseLocalZ);
    }
  }

  setWorldBlock(
    chunk: ChunkLike, wx: number, wy: number, wz: number, id: number, onlyAir = false,
  ): void {
    const lx = wx - chunk.cx * CHUNK_SIZE;
    const lz = wz - chunk.cz * CHUNK_SIZE;
    if (lx < 0 || lx > 15 || lz < 0 || lz > 15 || wy < 0 || wy >= WORLD_HEIGHT) return;
    if (onlyAir && chunk.get(lx, wy, lz) !== AIR) return;
    chunk.set(lx, wy, lz, id);
  }

  generatePlants(chunk: ChunkLike, heights: Int16Array): void {
    const rand = mulberry32(this.seed ^ Math.imul(chunk.cx + 77, 83492791) ^ Math.imul(chunk.cz + 31, 32452843));
    const baseX = chunk.cx * CHUNK_SIZE;
    const baseZ = chunk.cz * CHUNK_SIZE;

    for (let z = 0; z < CHUNK_SIZE; z += 1) {
      for (let x = 0; x < CHUNK_SIZE; x += 1) {
        const y = heights[z * CHUNK_SIZE + x] + 1;
        if (y <= SEA_LEVEL || y >= WORLD_HEIGHT - 2) continue;
        const ground = chunk.get(x, y - 1, z);
        const wx = baseX + x;
        const wz = baseZ + z;
        const biome = this.biomeAt(wx, wz);

        if (biome === 'desert') {
          // Desert columns are sand, not grass, so cacti must be handled
          // before the grass-only gate below. Hash by column so cactus
          // placement does not shift the shared plant RNG sequence.
          if (ground !== ID.sand || chunk.get(x, y, z) !== AIR) continue;
          if (hash2i(wx, wz, this.seed + 97) >= 0.02) continue;
          let crowded = false;
          for (let dz = -1; dz <= 1 && !crowded; dz += 1) {
            for (let dx = -1; dx <= 1; dx += 1) {
              if (dx === 0 && dz === 0) continue;
              if (chunk.get(x + dx, y, z + dz) === ID.cactus) {
                crowded = true;
                break;
              }
            }
          }
          if (crowded) continue;
          const cactusHeight = 1 + Math.floor(hash2i(wx, wz, this.seed + 98) * 3);
          for (let i = 0; i < cactusHeight && y + i < WORLD_HEIGHT; i += 1) {
            chunk.set(x, y + i, z, ID.cactus);
          }
          continue;
        }

        if (ground !== ID.grass_block) continue;
        const roll = rand();
        if (chunk.get(x, y, z) !== AIR) continue;

        if (roll < 0.09) {
          chunk.set(x, y, z, ID.short_grass);
        } else if (roll < 0.1 && biome === 'forest') {
          chunk.set(x, y, z, ID.fern);
        } else if (roll < 0.107) {
          const flowers = [ID.dandelion, ID.poppy, ID.cornflower, ID.azure_bluet, ID.oxeye_daisy, ID.allium];
          chunk.set(x, y, z, flowers[Math.floor(rand() * flowers.length)]);
        }
      }
    }
  }
}
